import { asc, desc, sql } from 'drizzle-orm'
import { type AnySQLiteColumn, check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

import {
  BATCH_MESSAGE_ROLES,
  BATCH_MESSAGE_STATUSES,
  BATCH_REQUEST_FILE_ROLES,
  BATCH_REQUEST_STATUSES,
  BATCH_SESSION_MESSAGE_FILE_REF_ROLES,
  type BatchCompactionSettings,
  type BatchMessageData,
  type BatchMessageStats,
  type BatchRequestCounts,
  type BatchRequestError,
  type BatchRequestUsage,
  type BatchSessionSettings
} from '@shared/data/types/batch'

import {
  createUpdateTimestamps,
  orderKeyColumns,
  orderKeyIndex,
  uuidPrimaryKey,
  uuidPrimaryKeyOrdered
} from './_columnHelpers'
import { batchProviderTable } from './batchProvider'
import { fileEntryTable } from './file'
import { userModelTable } from './userModel'

function sqlStringList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', '))
}

function enumCheck(column: AnySQLiteColumn, values: readonly string[]) {
  return sql`${column} IN (${sqlStringList(values)})`
}

const TERMINAL_BATCH_STATUSES = ['completed', 'failed', 'expired', 'cancelled'] as const

export const batchSessionTable = sqliteTable(
  'batch_session',
  {
    id: uuidPrimaryKey(),
    name: text().notNull(),
    isNameManuallyEdited: integer({ mode: 'boolean' }).notNull().default(false),
    description: text().notNull().default(''),
    batchProviderId: text()
      .notNull()
      .references(() => batchProviderTable.id, { onDelete: 'restrict' }),
    model: text().references(() => userModelTable.id, { onDelete: 'set null' }),
    modelId: text(),
    endpoint: text().notNull(),
    settings: text({ mode: 'json' })
      .$type<BatchSessionSettings>()
      .notNull()
      .default(sql`'{}'`),
    compaction: text({ mode: 'json' })
      .$type<BatchCompactionSettings>()
      .notNull()
      .default(sql`'{}'`),
    ...orderKeyColumns,
    lastActivityAt: integer().notNull().$defaultFn(Date.now),
    ...createUpdateTimestamps
  },
  (t) => [
    orderKeyIndex('batch_session')(t),
    index('batch_session_provider_idx').on(t.batchProviderId),
    index('batch_session_model_idx').on(t.model),
    index('batch_session_last_activity_at_id_idx').on(desc(t.lastActivityAt), asc(t.id)),
    check('batch_session_name_nonempty_check', sql`length(trim(${t.name})) > 0`),
    check('batch_session_endpoint_check', sql`length(trim(${t.endpoint})) > 0 AND ${t.endpoint} LIKE '/%'`),
    check('batch_session_model_nonempty_check', sql`${t.modelId} IS NULL OR length(trim(${t.modelId})) > 0`)
  ]
)

export const batchSessionMessageTable = sqliteTable(
  'batch_session_message',
  {
    id: uuidPrimaryKeyOrdered(),
    sessionId: text()
      .notNull()
      .references(() => batchSessionTable.id, { onDelete: 'cascade' }),
    turnIndex: integer().notNull(),
    role: text().$type<(typeof BATCH_MESSAGE_ROLES)[number]>().notNull(),
    data: text({ mode: 'json' }).$type<BatchMessageData>().notNull(),
    searchableText: text().notNull().default(''),
    status: text().$type<(typeof BATCH_MESSAGE_STATUSES)[number]>().notNull(),
    requestId: text().references((): AnySQLiteColumn => batchRequestTable.id, { onDelete: 'set null' }),
    modelId: text().references(() => userModelTable.id, { onDelete: 'set null' }),
    modelLabel: text(),
    stats: text({ mode: 'json' }).$type<BatchMessageStats>(),
    compactionSummary: text(),
    ...createUpdateTimestamps
  },
  (t) => [
    uniqueIndex('batch_session_message_session_turn_idx').on(t.sessionId, t.turnIndex),
    index('batch_session_message_session_created_id_idx').on(t.sessionId, t.createdAt, t.id),
    index('batch_session_message_request_idx').on(t.requestId),
    index('batch_session_message_model_idx').on(t.modelId),
    index('batch_session_message_status_idx').on(t.status),
    check('batch_session_message_role_check', enumCheck(t.role, BATCH_MESSAGE_ROLES)),
    check('batch_session_message_status_check', enumCheck(t.status, BATCH_MESSAGE_STATUSES)),
    check('batch_session_message_turn_role_check', sql`${t.role} = 'system' OR ${t.turnIndex} >= 0`)
  ]
)

export const batchRequestTable = sqliteTable(
  'batch_request',
  {
    id: uuidPrimaryKey(),
    sessionId: text()
      .notNull()
      .references(() => batchSessionTable.id, { onDelete: 'cascade' }),
    userMessageId: text()
      .notNull()
      .references(() => batchSessionMessageTable.id, { onDelete: 'cascade' }),
    assistantMessageId: text().references((): AnySQLiteColumn => batchSessionMessageTable.id, {
      onDelete: 'set null'
    }),
    batchProviderId: text()
      .notNull()
      .references(() => batchProviderTable.id, { onDelete: 'restrict' }),
    transport: text().notNull().default('openai'),
    remoteBatchId: text(),
    status: text().$type<(typeof BATCH_REQUEST_STATUSES)[number]>().notNull().default('draft'),
    remoteStatus: text(),
    endpoint: text().notNull(),
    completionWindow: text().notNull().default('24h'),
    pollIntervalMs: integer().notNull().default(60_000),
    nextPollAt: integer(),
    lastPolledAt: integer(),
    pollAttempts: integer().notNull().default(0),
    inputFileId: text(),
    outputFileId: text(),
    errorFileId: text(),
    requestCounts: text({ mode: 'json' }).$type<BatchRequestCounts>(),
    usage: text({ mode: 'json' }).$type<BatchRequestUsage>(),
    error: text({ mode: 'json' }).$type<BatchRequestError>(),
    idempotencyKey: text(),
    metadata: text({ mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    submittedAt: integer(),
    completedAt: integer(),
    expiresAt: integer(),
    cancelRequested: integer({ mode: 'boolean' }).notNull().default(false),
    ...createUpdateTimestamps
  },
  (t) => [
    index('batch_request_session_idx').on(t.sessionId),
    index('batch_request_provider_idx').on(t.batchProviderId),
    index('batch_request_user_message_idx').on(t.userMessageId),
    index('batch_request_assistant_message_idx').on(t.assistantMessageId),
    index('batch_request_status_next_poll_idx').on(t.status, t.nextPollAt),
    uniqueIndex('batch_request_idempotency_uq')
      .on(t.idempotencyKey)
      .where(
        sql`${t.idempotencyKey} IS NOT NULL AND ${t.status} NOT IN ('completed', 'failed', 'expired', 'cancelled')`
      ),
    check('batch_request_status_check', enumCheck(t.status, BATCH_REQUEST_STATUSES)),
    check(
      'batch_request_terminal_next_poll_check',
      sql`(${t.status} IN (${sqlStringList(TERMINAL_BATCH_STATUSES)}) AND ${t.nextPollAt} IS NULL) OR (${t.status} NOT IN (${sqlStringList(TERMINAL_BATCH_STATUSES)}))`
    ),
    check(
      'batch_request_remote_id_check',
      sql`${t.remoteBatchId} IS NOT NULL OR ${t.status} IN ('draft', 'uploading', 'submitting', 'failed')`
    ),
    check('batch_request_poll_interval_check', sql`${t.pollIntervalMs} >= 15000`),
    check(
      'batch_request_request_counts_nonneg_check',
      sql`${t.requestCounts} IS NULL OR (json_valid(${t.requestCounts}) AND COALESCE(json_extract(${t.requestCounts}, '$.total'), 0) >= 0 AND COALESCE(json_extract(${t.requestCounts}, '$.completed'), 0) >= 0 AND COALESCE(json_extract(${t.requestCounts}, '$.failed'), 0) >= 0)`
    )
  ]
)

export const batchRequestFileTable = sqliteTable(
  'batch_request_file',
  {
    id: uuidPrimaryKey(),
    requestId: text()
      .notNull()
      .references(() => batchRequestTable.id, { onDelete: 'cascade' }),
    fileEntryId: text()
      .notNull()
      .references(() => fileEntryTable.id, { onDelete: 'cascade' }),
    role: text().$type<(typeof BATCH_REQUEST_FILE_ROLES)[number]>().notNull(),
    ...createUpdateTimestamps
  },
  (t) => [
    uniqueIndex('batch_request_file_request_entry_role_idx').on(t.requestId, t.fileEntryId, t.role),
    index('batch_request_file_request_idx').on(t.requestId),
    index('batch_request_file_entry_idx').on(t.fileEntryId),
    check('batch_request_file_role_check', enumCheck(t.role, BATCH_REQUEST_FILE_ROLES))
  ]
)

export const batchSessionMessageFileRefTable = sqliteTable(
  'batch_session_message_file_ref',
  {
    id: uuidPrimaryKey(),
    fileEntryId: text()
      .notNull()
      .references(() => fileEntryTable.id, { onDelete: 'cascade' }),
    sourceId: text()
      .notNull()
      .references(() => batchSessionMessageTable.id, { onDelete: 'cascade' }),
    role: text().$type<(typeof BATCH_SESSION_MESSAGE_FILE_REF_ROLES)[number]>().notNull().default('attachment'),
    ...createUpdateTimestamps
  },
  (t) => [
    index('bsmfr_entry_id_idx').on(t.fileEntryId),
    index('bsmfr_source_id_idx').on(t.sourceId),
    uniqueIndex('bsmfr_unique_idx').on(t.fileEntryId, t.sourceId, t.role),
    check('bsmfr_role_check', enumCheck(t.role, BATCH_SESSION_MESSAGE_FILE_REF_ROLES))
  ]
)

export type BatchSessionRow = typeof batchSessionTable.$inferSelect
export type InsertBatchSessionRow = typeof batchSessionTable.$inferInsert
export type BatchSessionMessageRow = typeof batchSessionMessageTable.$inferSelect
export type InsertBatchSessionMessageRow = typeof batchSessionMessageTable.$inferInsert
export type BatchRequestRow = typeof batchRequestTable.$inferSelect
export type InsertBatchRequestRow = typeof batchRequestTable.$inferInsert
export type BatchRequestFileRow = typeof batchRequestFileTable.$inferSelect
export type InsertBatchRequestFileRow = typeof batchRequestFileTable.$inferInsert
export type BatchSessionMessageFileRefRow = typeof batchSessionMessageFileRefTable.$inferSelect
export type InsertBatchSessionMessageFileRefRow = typeof batchSessionMessageFileRefTable.$inferInsert
