/**
 * Batch Session Service — CRUD for batch conversations, messages and attachments.
 *
 * Sessions are orderable conversation containers. Messages are immutable-ish
 * turn rows; the submit pipeline owns assistant placeholders and request rows,
 * while this service exposes the DataApi CRUD surface used by the renderer.
 */

import { and, asc, desc, eq, gt, inArray, lt, max, or, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'

import { application } from '@application'
import { notifyDataApiDataChange } from '@data/dataApiDataChange'
import {
  batchRequestTable,
  batchSessionMessageFileRefTable,
  batchSessionMessageTable,
  batchSessionTable,
  type BatchSessionMessageRow,
  type BatchSessionRow
} from '@data/db/schemas/batch'
import { batchProviderTable } from '@data/db/schemas/batchProvider'
import { defaultHandlersFor, withSqliteErrors } from '@data/db/sqliteErrors'
import type { DbOrTx } from '@data/db/types'
import { loggerService } from '@logger'
import { broadcastBatchEvent } from '@main/services/batch'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { OrderBatchRequest, OrderRequest } from '@shared/data/api/schemas/_endpointHelpers'
import type {
  AttachBatchSessionMessageFileDto,
  CreateBatchSessionDto,
  CreateBatchSessionMessageDto,
  ListBatchSessionMessagesQuery,
  ListBatchSessionsQuery,
  UpdateBatchSessionDto,
  UpdateBatchSessionMessageDto
} from '@shared/data/api/schemas/batch'
import {
  BatchCompactionSettingsSchema,
  BatchMessageDataSchema,
  BatchMessageStatsSchema,
  BatchSessionMessageSchema,
  BatchSessionSchema,
  BatchSessionSettingsSchema,
  deriveSearchableText,
  type BatchMessageData,
  type BatchSession,
  type BatchSessionMessage
} from '@shared/data/types/batch'

import { applyMoves, insertWithOrderKey } from './utils/orderKey'
import { timestampToISO } from './utils/rowMappers'

const logger = loggerService.withContext('DataApi:BatchSessionService')

export function batchSessionRowToEntity(row: BatchSessionRow): BatchSession {
  return BatchSessionSchema.parse({
    id: row.id,
    name: row.name,
    isNameManuallyEdited: row.isNameManuallyEdited,
    description: row.description,
    batchProviderId: row.batchProviderId,
    model: row.model ?? null,
    modelId: row.modelId ?? null,
    endpoint: row.endpoint,
    settings: BatchSessionSettingsSchema.parse(row.settings ?? {}),
    compaction: BatchCompactionSettingsSchema.parse(row.compaction ?? {}),
    orderKey: row.orderKey,
    lastActivityAt: timestampToISO(row.lastActivityAt),
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt)
  })
}

export function batchSessionMessageRowToEntity(row: BatchSessionMessageRow): BatchSessionMessage {
  return BatchSessionMessageSchema.parse({
    id: row.id,
    sessionId: row.sessionId,
    turnIndex: row.turnIndex,
    role: row.role,
    data: BatchMessageDataSchema.parse(row.data),
    searchableText: row.searchableText,
    status: row.status,
    requestId: row.requestId ?? null,
    modelId: row.modelId ?? null,
    modelLabel: row.modelLabel ?? null,
    stats: row.stats ? BatchMessageStatsSchema.parse(row.stats) : null,
    compactionSummary: row.compactionSummary ?? null,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt)
  })
}

function extraFileIdsFromParts(data: BatchMessageData): string[] {
  const ids: string[] = []
  for (const part of data.parts) {
    if (part.type === 'file' || part.type === 'image') ids.push(part.fileEntryId)
  }
  return ids
}

export class BatchSessionService {
  private get db() {
    return application.get('DbService').getDb()
  }

  list(query: ListBatchSessionsQuery = {}): BatchSession[] {
    const conditions = [] as ReturnType<typeof eq>[]
    if (query.providerId) conditions.push(eq(batchSessionTable.batchProviderId, query.providerId))

    let rows: BatchSessionRow[]
    if (query.enabled !== undefined) {
      rows = this.db
        .select({ session: batchSessionTable })
        .from(batchSessionTable)
        .innerJoin(batchProviderTable, eq(batchSessionTable.batchProviderId, batchProviderTable.id))
        .where(and(...(conditions.length ? conditions : [sql`1 = 1`]), eq(batchProviderTable.isEnabled, query.enabled)))
        .orderBy(asc(batchSessionTable.orderKey))
        .all()
        .map((row) => row.session)
    } else {
      rows = this.db
        .select()
        .from(batchSessionTable)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(asc(batchSessionTable.orderKey))
        .all()
    }
    return rows.map(batchSessionRowToEntity)
  }

  getRow(id: string): BatchSessionRow {
    const [row] = this.db.select().from(batchSessionTable).where(eq(batchSessionTable.id, id)).limit(1).all()
    if (!row) throw DataApiErrorFactory.notFound('BatchSession', id)
    return row
  }

  get(id: string): BatchSession {
    return batchSessionRowToEntity(this.getRow(id))
  }

  create(dto: CreateBatchSessionDto): BatchSession {
    const id = dto.id ?? uuidv4()
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [provider] = tx
            .select({ id: batchProviderTable.id })
            .from(batchProviderTable)
            .where(eq(batchProviderTable.id, dto.batchProviderId))
            .limit(1)
            .all()
          if (!provider) throw DataApiErrorFactory.notFound('BatchProvider', dto.batchProviderId)

          const settings = BatchSessionSettingsSchema.parse(dto.settings ?? {})
          const compaction = BatchCompactionSettingsSchema.parse(dto.compaction ?? {})
          return insertWithOrderKey(
            tx,
            batchSessionTable,
            {
              id,
              name: dto.name ?? 'New Batch Chat',
              isNameManuallyEdited: dto.name !== undefined,
              description: dto.description ?? '',
              batchProviderId: dto.batchProviderId,
              model: dto.model ?? null,
              modelId: dto.modelId ?? null,
              endpoint: dto.endpoint ?? '/v1/chat/completions',
              settings,
              compaction,
              lastActivityAt: Date.now()
            },
            { pkColumn: batchSessionTable.id }
          ) as BatchSessionRow
        }),
      defaultHandlersFor('BatchSession', dto.name ?? id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-sessions', kind: 'membership', entityIds: [row.id] }])
    broadcastBatchEvent('batch.session.updated', { session: batchSessionRowToEntity(row) })
    logger.info('Created batch session', { id: row.id })
    return batchSessionRowToEntity(row)
  }

  update(id: string, dto: UpdateBatchSessionDto): BatchSession {
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx.select().from(batchSessionTable).where(eq(batchSessionTable.id, id)).limit(1).all()
          if (!current) throw DataApiErrorFactory.notFound('BatchSession', id)

          const updates: Partial<typeof batchSessionTable.$inferInsert> = {}
          if (dto.name !== undefined) updates.name = dto.name
          if (dto.isNameManuallyEdited !== undefined) {
            updates.isNameManuallyEdited = dto.isNameManuallyEdited
          } else if (dto.name !== undefined) {
            updates.isNameManuallyEdited = true
          }
          if (dto.description !== undefined) updates.description = dto.description
          if (dto.batchProviderId !== undefined) {
            const [provider] = tx
              .select({ id: batchProviderTable.id })
              .from(batchProviderTable)
              .where(eq(batchProviderTable.id, dto.batchProviderId))
              .limit(1)
              .all()
            if (!provider) throw DataApiErrorFactory.notFound('BatchProvider', dto.batchProviderId)
            updates.batchProviderId = dto.batchProviderId
          }
          if (dto.model !== undefined) updates.model = dto.model
          if (dto.modelId !== undefined) updates.modelId = dto.modelId
          if (dto.endpoint !== undefined) updates.endpoint = dto.endpoint
          if (dto.settings !== undefined) updates.settings = BatchSessionSettingsSchema.parse(dto.settings)
          if (dto.compaction !== undefined) updates.compaction = BatchCompactionSettingsSchema.parse(dto.compaction)

          if (Object.keys(updates).length === 0) return current
          return tx.update(batchSessionTable).set(updates).where(eq(batchSessionTable.id, id)).returning().get()
        }),
      defaultHandlersFor('BatchSession', id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-sessions', kind: 'projection', entityIds: [id] }])
    const entity = batchSessionRowToEntity(row)
    broadcastBatchEvent('batch.session.updated', { session: entity })
    return entity
  }

  remove(id: string): void {
    application.get('DbService').withWriteTx((tx) => {
      const result = tx.delete(batchSessionTable).where(eq(batchSessionTable.id, id)).run()
      if (!result.changes) throw DataApiErrorFactory.notFound('BatchSession', id)
    })
    notifyDataApiDataChange([{ endpoint: '/batch-sessions', kind: 'membership', entityIds: [id] }])
  }

  move(id: string, order: OrderRequest): void {
    application.get('DbService').withWriteTx((tx) => {
      const [row] = tx
        .select({ id: batchSessionTable.id })
        .from(batchSessionTable)
        .where(eq(batchSessionTable.id, id))
        .limit(1)
        .all()
      if (!row) throw DataApiErrorFactory.notFound('BatchSession', id)
      applyMoves(tx, batchSessionTable, [{ id, anchor: order }], { pkColumn: batchSessionTable.id })
    })
    notifyDataApiDataChange([{ endpoint: '/batch-sessions', kind: 'order', dimension: 'orderKey' }])
  }

  reorder(moves: OrderBatchRequest['moves']): void {
    if (!moves.length) return
    application.get('DbService').withWriteTx((tx) => {
      const ids = moves.map((move) => move.id)
      const existing = tx
        .select({ id: batchSessionTable.id })
        .from(batchSessionTable)
        .where(inArray(batchSessionTable.id, ids))
        .all()
      if (existing.length !== new Set(ids).size) {
        throw DataApiErrorFactory.validation({ moves: ['One or more sessions were not found'] })
      }
      applyMoves(tx, batchSessionTable, moves, { pkColumn: batchSessionTable.id })
    })
    notifyDataApiDataChange([{ endpoint: '/batch-sessions', kind: 'order', dimension: 'orderKey' }])
  }

  private ensureSessionTx(tx: DbOrTx, sessionId: string): BatchSessionRow {
    const [session] = tx.select().from(batchSessionTable).where(eq(batchSessionTable.id, sessionId)).limit(1).all()
    if (!session) throw DataApiErrorFactory.notFound('BatchSession', sessionId)
    return session
  }

  private nextTurnIndexTx(tx: DbOrTx, sessionId: string): number {
    const row = tx
      .select({ value: max(batchSessionMessageTable.turnIndex) })
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.sessionId, sessionId))
      .get()
    return (row?.value ?? -1) + 1
  }

  private assertMessageTx(tx: DbOrTx, sessionId: string, messageId: string): BatchSessionMessageRow {
    const [row] = tx
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, messageId))
      .limit(1)
      .all()
    if (!row || row.sessionId !== sessionId) throw DataApiErrorFactory.notFound('BatchSessionMessage', messageId)
    return row
  }

  listMessages(sessionId: string, query: ListBatchSessionMessagesQuery = {}): BatchSessionMessage[] {
    this.getRow(sessionId)
    const limit = query.limit ?? 50
    let cursorCreatedAt: number | null = null
    let cursorId: string | null = null

    if (query.before || query.after) {
      const cursorIdValue = query.before ?? query.after!
      const [cursor] = this.db
        .select({ createdAt: batchSessionMessageTable.createdAt, id: batchSessionMessageTable.id })
        .from(batchSessionMessageTable)
        .where(and(eq(batchSessionMessageTable.id, cursorIdValue), eq(batchSessionMessageTable.sessionId, sessionId)))
        .limit(1)
        .all()
      if (!cursor) throw DataApiErrorFactory.notFound('BatchSessionMessage', cursorIdValue)
      cursorCreatedAt = cursor.createdAt
      cursorId = cursor.id
    }

    const conditions = [eq(batchSessionMessageTable.sessionId, sessionId)] as ReturnType<typeof eq>[]
    if (cursorCreatedAt != null && cursorId) {
      if (query.before) {
        conditions.push(
          or(
            lt(batchSessionMessageTable.createdAt, cursorCreatedAt),
            and(eq(batchSessionMessageTable.createdAt, cursorCreatedAt), lt(batchSessionMessageTable.id, cursorId))
          )!
        )
      } else if (query.after) {
        conditions.push(
          or(
            gt(batchSessionMessageTable.createdAt, cursorCreatedAt),
            and(eq(batchSessionMessageTable.createdAt, cursorCreatedAt), gt(batchSessionMessageTable.id, cursorId))
          )!
        )
      }
    }

    const rows = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(and(...conditions))
      .orderBy(desc(batchSessionMessageTable.createdAt), asc(batchSessionMessageTable.id))
      .limit(limit)
      .all()
    return rows.map(batchSessionMessageRowToEntity)
  }

  getMessage(sessionId: string, messageId: string): BatchSessionMessage {
    return batchSessionMessageRowToEntity(this.assertMessageTx(this.db, sessionId, messageId))
  }

  createMessage(sessionId: string, dto: CreateBatchSessionMessageDto): BatchSessionMessage {
    const data = BatchMessageDataSchema.parse({ parts: dto.parts })
    const now = Date.now()
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          this.ensureSessionTx(tx, sessionId)
          const turnIndex = this.nextTurnIndexTx(tx, sessionId)
          const inserted = tx
            .insert(batchSessionMessageTable)
            .values({
              id: dto.id ?? uuidv4(),
              sessionId,
              turnIndex,
              role: 'user',
              data,
              searchableText: deriveSearchableText(data),
              status: 'success',
              createdAt: now,
              updatedAt: now
            })
            .returning()
            .get()

          const fileIds = [...new Set([...(dto.fileEntryIds ?? []), ...extraFileIdsFromParts(data)])]
          for (const fileEntryId of fileIds) {
            tx.insert(batchSessionMessageFileRefTable)
              .values({ id: uuidv4(), fileEntryId, sourceId: inserted.id, role: 'attachment' })
              .run()
          }
          tx.update(batchSessionTable).set({ lastActivityAt: now }).where(eq(batchSessionTable.id, sessionId)).run()
          return inserted
        }),
      defaultHandlersFor('BatchSessionMessage', dto.id ?? '')
    )

    notifyDataApiDataChange([
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [sessionId] },
      { endpoint: '/batch-sessions/:id/messages', kind: 'membership', entityIds: [row.id] }
    ])
    const entity = batchSessionMessageRowToEntity(row)
    broadcastBatchEvent('batch.message.updated', { message: entity })
    return entity
  }

  updateMessage(sessionId: string, messageId: string, dto: UpdateBatchSessionMessageDto): BatchSessionMessage {
    const data = BatchMessageDataSchema.parse({ parts: dto.parts })
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const current = this.assertMessageTx(tx, sessionId, messageId)
          const updated = tx
            .update(batchSessionMessageTable)
            .set({ data, searchableText: deriveSearchableText(data) })
            .where(eq(batchSessionMessageTable.id, current.id))
            .returning()
            .get()
          tx.update(batchSessionTable)
            .set({ lastActivityAt: Date.now() })
            .where(eq(batchSessionTable.id, sessionId))
            .run()
          return updated
        }),
      defaultHandlersFor('BatchSessionMessage', messageId)
    )
    notifyDataApiDataChange([
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [sessionId] },
      { endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [messageId] }
    ])
    const entity = batchSessionMessageRowToEntity(row)
    broadcastBatchEvent('batch.message.updated', { message: entity })
    return entity
  }

  removeMessage(sessionId: string, messageId: string): void {
    application.get('DbService').withWriteTx((tx) => {
      this.assertMessageTx(tx, sessionId, messageId)
      tx.delete(batchSessionMessageTable).where(eq(batchSessionMessageTable.id, messageId)).run()
    })
    notifyDataApiDataChange([
      { endpoint: '/batch-sessions/:id/messages', kind: 'membership', entityIds: [messageId] },
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [sessionId] }
    ])
    broadcastBatchEvent('batch.message.removed', { sessionId, messageId })
  }

  attachFile(sessionId: string, messageId: string, dto: AttachBatchSessionMessageFileDto): BatchSessionMessage {
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const current = this.assertMessageTx(tx, sessionId, messageId)
          const [existing] = tx
            .select({ id: batchSessionMessageFileRefTable.id })
            .from(batchSessionMessageFileRefTable)
            .where(
              and(
                eq(batchSessionMessageFileRefTable.sourceId, messageId),
                eq(batchSessionMessageFileRefTable.fileEntryId, dto.fileEntryId),
                eq(batchSessionMessageFileRefTable.role, 'attachment')
              )
            )
            .limit(1)
            .all()
          if (!existing) {
            tx.insert(batchSessionMessageFileRefTable)
              .values({ id: uuidv4(), fileEntryId: dto.fileEntryId, sourceId: messageId, role: 'attachment' })
              .run()
          }
          return current
        }),
      defaultHandlersFor('BatchSessionMessage', messageId)
    )
    notifyDataApiDataChange([{ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [messageId] }])
    const entity = batchSessionMessageRowToEntity(row)
    broadcastBatchEvent('batch.message.updated', { message: entity })
    return entity
  }

  detachFile(sessionId: string, messageId: string, dto: AttachBatchSessionMessageFileDto): BatchSessionMessage {
    const row = application.get('DbService').withWriteTx((tx) => {
      const current = this.assertMessageTx(tx, sessionId, messageId)
      tx.delete(batchSessionMessageFileRefTable)
        .where(
          and(
            eq(batchSessionMessageFileRefTable.sourceId, messageId),
            eq(batchSessionMessageFileRefTable.fileEntryId, dto.fileEntryId),
            eq(batchSessionMessageFileRefTable.role, 'attachment')
          )
        )
        .run()
      return current
    })
    notifyDataApiDataChange([{ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [messageId] }])
    const entity = batchSessionMessageRowToEntity(row)
    broadcastBatchEvent('batch.message.updated', { message: entity })
    return entity
  }

  listMessageFileIds(messageId: string): string[] {
    return this.db
      .select({ fileEntryId: batchSessionMessageFileRefTable.fileEntryId })
      .from(batchSessionMessageFileRefTable)
      .where(eq(batchSessionMessageFileRefTable.sourceId, messageId))
      .all()
      .map((row) => row.fileEntryId)
  }

  touchActivity(sessionId: string, at = Date.now()): void {
    this.db.update(batchSessionTable).set({ lastActivityAt: at }).where(eq(batchSessionTable.id, sessionId)).run()
  }

  /** Find the current user message paired with an assistant placeholder, for submit/history tests. */
  findActiveRequestForUserMessage(sessionId: string, userMessageId: string) {
    return this.db
      .select()
      .from(batchRequestTable)
      .where(and(eq(batchRequestTable.sessionId, sessionId), eq(batchRequestTable.userMessageId, userMessageId)))
      .orderBy(desc(batchRequestTable.createdAt))
      .limit(1)
      .get()
  }
}

export const batchSessionService = new BatchSessionService()
