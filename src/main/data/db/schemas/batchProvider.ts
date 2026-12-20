/**
 * Batch Provider table schema
 *
 * Standalone OpenAI-compatible Batch API configuration. Built-in rows (the
 * OpenAI default) are lazily seeded by BatchProviderService.ensureBuiltin and
 * cannot be deleted; custom rows are user-managed.
 */

import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

import type { BatchProviderSettings, BatchProviderType } from '@shared/data/types/batchProvider'
import type { ApiKeyEntry } from '@shared/data/types/provider'

import { createUpdateTimestamps, orderKeyColumns, orderKeyIndex, uuidPrimaryKey } from './_columnHelpers'

export const batchProviderTable = sqliteTable(
  'batch_provider',
  {
    id: uuidPrimaryKey(),
    type: text().$type<BatchProviderType>().notNull(),
    name: text().notNull(),
    apiKeys: text('api_keys', { mode: 'json' }).$type<ApiKeyEntry[]>().notNull().default([]),
    settings: text({ mode: 'json' })
      .$type<BatchProviderSettings>()
      .notNull()
      .default(sql`'{}'`),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(false),
    isBuiltin: integer('is_builtin', { mode: 'boolean' }).notNull().default(false),
    ...orderKeyColumns,
    ...createUpdateTimestamps
  },
  (t) => [
    index('batch_provider_enabled_idx').on(t.isEnabled),
    orderKeyIndex('batch_provider')(t),
    uniqueIndex('batch_provider_name_uq').on(sql`lower(${t.name})`),
    check('batch_provider_type_check', sql`${t.type} IN ('openai', 'custom')`),
    check('batch_provider_name_nonempty_check', sql`length(trim(${t.name})) > 0`),
    check(
      'batch_provider_settings_base_url_check',
      sql`json_valid(${t.settings}) AND length(trim(json_extract(${t.settings}, '$.baseUrl'))) > 0`
    )
  ]
)

export type BatchProviderRow = typeof batchProviderTable.$inferSelect
export type InsertBatchProviderRow = typeof batchProviderTable.$inferInsert
