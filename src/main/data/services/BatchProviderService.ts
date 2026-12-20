/**
 * Batch Provider Service - CRUD + API-key management for Batch API targets.
 *
 * Built-in OpenAI rows are lazily seeded (`ensureBuiltin`) and protected from
 * deletion; custom rows are user-managed. Mirrors ProviderService conventions:
 * writes serialize through `withWriteTx`, API-key mutations return the parent
 * entity, and list order is the fractional `order_key`.
 */

import { asc, eq, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'

import { application } from '@application'
import { notifyDataApiDataChange } from '@data/dataApiDataChange'
import { batchProviderTable, type BatchProviderRow, type InsertBatchProviderRow } from '@data/db/schemas/batchProvider'
import { defaultHandlersFor, withSqliteErrors } from '@data/db/sqliteErrors'
import type { DbOrTx } from '@data/db/types'
import { loggerService } from '@logger'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { OrderBatchRequest, OrderRequest } from '@shared/data/api/schemas/_endpointHelpers'
import type {
  CreateBatchProviderDto,
  ListBatchProvidersQuery,
  UpdateBatchProviderApiKeyDto,
  UpdateBatchProviderDto
} from '@shared/data/api/schemas/batchProviders'
import {
  BatchProviderSettingsSchema,
  type BatchProvider,
  type BatchProviderType
} from '@shared/data/types/batchProvider'
import type { ApiKeyEntry } from '@shared/data/types/provider'

import { applyMoves, insertWithOrderKey } from './utils/orderKey'
import { timestampToISO } from './utils/rowMappers'

const logger = loggerService.withContext('DataApi:BatchProviderService')

const BUILTIN_BASE_URL = 'https://api.openai.com/v1'

const BUILTIN_SETTINGS = {
  baseUrl: BUILTIN_BASE_URL,
  batchesPath: '/batches',
  filesPath: '/files',
  defaultCompletionWindow: '24h'
} as const

function applyJsonMergePatch(target: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch

  const result: Record<string, unknown> =
    target !== null && typeof target === 'object' && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {}

  for (const [key, value] of Object.entries(patch)) {
    if (value == null) {
      delete result[key]
    } else {
      result[key] = applyJsonMergePatch(result[key], value)
    }
  }
  return result
}

function normalizeApiKeyEntry(entry: ApiKeyEntry): ApiKeyEntry {
  const key = entry.key.trim()
  if (!key) {
    throw DataApiErrorFactory.validation({ key: ['API key cannot be empty'] })
  }

  return {
    id: entry.id,
    key,
    ...(entry.label ? { label: entry.label } : {}),
    isEnabled: entry.isEnabled
  }
}

function normalizeApiKeyEntries(apiKeys: ApiKeyEntry[]): ApiKeyEntry[] {
  const seenKeys = new Set<string>()
  const seenIds = new Set<string>()
  return apiKeys.map((entry) => {
    const normalized = normalizeApiKeyEntry(entry)
    if (seenKeys.has(normalized.key)) {
      throw DataApiErrorFactory.conflict('API key already exists', 'API key')
    }
    if (seenIds.has(normalized.id)) {
      throw DataApiErrorFactory.conflict('API key id already exists', 'API key')
    }
    seenKeys.add(normalized.key)
    seenIds.add(normalized.id)
    return normalized
  })
}

function rowToBatchProvider(row: BatchProviderRow): BatchProvider {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    apiKeys: row.apiKeys ?? [],
    settings: BatchProviderSettingsSchema.parse(row.settings),
    isEnabled: row.isEnabled,
    isBuiltin: row.isBuiltin,
    orderKey: row.orderKey,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt)
  }
}

function nameConflict(resource = 'BatchProvider'): Error {
  return DataApiErrorFactory.conflict('A batch provider with this name already exists', resource)
}

export class BatchProviderService {
  private get db() {
    return application.get('DbService').getDb()
  }

  /**
   * Lazily seed the built-in OpenAI default. Idempotent: the existence check is
   * repeated inside the serialized write transaction so concurrent callers
   * cannot insert two built-in rows.
   */
  ensureBuiltin(): void {
    const [existing] = this.db
      .select({ id: batchProviderTable.id })
      .from(batchProviderTable)
      .where(eq(batchProviderTable.isBuiltin, true))
      .limit(1)
      .all()
    if (existing) return

    application.get('DbService').withWriteTx((tx) => {
      const [again] = tx
        .select({ id: batchProviderTable.id })
        .from(batchProviderTable)
        .where(eq(batchProviderTable.isBuiltin, true))
        .limit(1)
        .all()
      if (again) return

      insertWithOrderKey(
        tx,
        batchProviderTable,
        {
          id: uuidv4(),
          type: 'openai',
          name: 'OpenAI',
          apiKeys: [],
          settings: {
            ...BUILTIN_SETTINGS,
            baseUrl: BUILTIN_BASE_URL
          },
          isEnabled: false,
          isBuiltin: true
        },
        { pkColumn: batchProviderTable.id, position: 'first' }
      )
    })
  }

  private assertNameAvailableTx(tx: DbOrTx, name: string, excludeId?: string): void {
    const existing = tx
      .select({ id: batchProviderTable.id })
      .from(batchProviderTable)
      .where(sql`lower(${batchProviderTable.name}) = lower(${name})`)
      .all() as Array<{ id: string }>
    if (existing.some((row) => row.id !== excludeId)) {
      throw nameConflict()
    }
  }

  list(query: ListBatchProvidersQuery = {}): BatchProvider[] {
    this.ensureBuiltin()
    const where = query.enabled !== undefined ? eq(batchProviderTable.isEnabled, query.enabled) : undefined
    const rows = this.db.select().from(batchProviderTable).where(where).orderBy(asc(batchProviderTable.orderKey)).all()
    return rows.map(rowToBatchProvider)
  }

  get(id: string): BatchProvider {
    this.ensureBuiltin()
    const [row] = this.db.select().from(batchProviderTable).where(eq(batchProviderTable.id, id)).limit(1).all()
    if (!row) throw DataApiErrorFactory.notFound('BatchProvider', id)
    return rowToBatchProvider(row)
  }

  create(dto: CreateBatchProviderDto): BatchProvider {
    this.ensureBuiltin()

    const type: BatchProviderType = dto.type ?? 'custom'
    if (type === 'openai') {
      throw DataApiErrorFactory.invalidOperation(
        'create batch provider',
        'the built-in OpenAI batch provider is created automatically and cannot be duplicated'
      )
    }

    const settings = BatchProviderSettingsSchema.parse(dto.settings)
    const apiKeys = normalizeApiKeyEntries(dto.apiKeys ?? [])
    const id = dto.id ?? uuidv4()

    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          this.assertNameAvailableTx(tx, dto.name)
          return insertWithOrderKey(
            tx,
            batchProviderTable,
            {
              id,
              type,
              name: dto.name,
              apiKeys,
              settings,
              isEnabled: dto.isEnabled ?? false,
              isBuiltin: false
            },
            { pkColumn: batchProviderTable.id }
          ) as BatchProviderRow
        }),
      defaultHandlersFor('BatchProvider', dto.name)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'membership', entityIds: [row.id] }])
    logger.info('Created batch provider', { id: row.id, type })
    return rowToBatchProvider(row)
  }

  update(id: string, dto: UpdateBatchProviderDto): BatchProvider {
    this.ensureBuiltin()

    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx.select().from(batchProviderTable).where(eq(batchProviderTable.id, id)).limit(1).all()
          if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)

          const updates: Partial<InsertBatchProviderRow> = {}

          if (dto.name !== undefined) {
            this.assertNameAvailableTx(tx, dto.name, id)
            updates.name = dto.name
          }
          if (dto.isEnabled !== undefined) updates.isEnabled = dto.isEnabled
          if (dto.apiKeys !== undefined) updates.apiKeys = normalizeApiKeyEntries(dto.apiKeys)
          if (dto.settings !== undefined) {
            // Read + merge + write the settings JSON in one serialized transaction so
            // concurrent patches cannot clobber each other's keys.
            const merged = applyJsonMergePatch(current.settings, dto.settings)
            updates.settings = BatchProviderSettingsSchema.parse(merged)
          }

          if (Object.keys(updates).length === 0) {
            return current
          }

          const [updated] = tx
            .update(batchProviderTable)
            .set(updates)
            .where(eq(batchProviderTable.id, id))
            .returning()
            .all()
          if (!updated) throw DataApiErrorFactory.notFound('BatchProvider', id)
          return updated
        }),
      defaultHandlersFor('BatchProvider', id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'projection', entityIds: [id] }])
    logger.info('Updated batch provider', { id, changes: Object.keys(dto) })
    return rowToBatchProvider(row)
  }

  remove(id: string): void {
    application.get('DbService').withWriteTx((tx) => {
      const [current] = tx
        .select({ id: batchProviderTable.id, isBuiltin: batchProviderTable.isBuiltin })
        .from(batchProviderTable)
        .where(eq(batchProviderTable.id, id))
        .limit(1)
        .all()
      if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)
      if (current.isBuiltin) {
        throw DataApiErrorFactory.invalidOperation(
          `delete batch provider ${id}`,
          'the built-in OpenAI batch provider cannot be deleted; disable it instead'
        )
      }
      tx.delete(batchProviderTable).where(eq(batchProviderTable.id, id)).run()
    })

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'membership', entityIds: [id] }])
    logger.info('Deleted batch provider', { id })
  }

  getApiKeys(id: string, options: { enabled?: boolean } = {}): ApiKeyEntry[] {
    const row = this.get(id)
    return options.enabled ? row.apiKeys.filter((key) => key.isEnabled) : row.apiKeys
  }

  addApiKey(id: string, key: string, label?: string): BatchProvider {
    const normalizedKey = key.trim()
    if (!normalizedKey) {
      throw DataApiErrorFactory.validation({ key: ['API key cannot be empty'] })
    }

    let changed = false
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx.select().from(batchProviderTable).where(eq(batchProviderTable.id, id)).limit(1).all()
          if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)

          const existingKeys = current.apiKeys ?? []
          if (existingKeys.some((entry) => entry.key === normalizedKey)) {
            return current
          }

          const newEntry: ApiKeyEntry = {
            id: uuidv4(),
            key: normalizedKey,
            ...(label ? { label } : {}),
            isEnabled: true
          }
          changed = true
          const [updated] = tx
            .update(batchProviderTable)
            .set({ apiKeys: [...existingKeys, newEntry] })
            .where(eq(batchProviderTable.id, id))
            .returning()
            .all()
          return updated
        }),
      defaultHandlersFor('BatchProvider', id)
    )

    if (changed) {
      notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'projection', entityIds: [id] }])
      logger.info('Added API key to batch provider', { id })
    }
    return rowToBatchProvider(row)
  }

  replaceApiKeys(id: string, apiKeys: ApiKeyEntry[]): BatchProvider {
    const normalized = normalizeApiKeyEntries(apiKeys)
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx
            .select({ id: batchProviderTable.id })
            .from(batchProviderTable)
            .where(eq(batchProviderTable.id, id))
            .limit(1)
            .all()
          if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)
          const [updated] = tx
            .update(batchProviderTable)
            .set({ apiKeys: normalized })
            .where(eq(batchProviderTable.id, id))
            .returning()
            .all()
          return updated
        }),
      defaultHandlersFor('BatchProvider', id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'projection', entityIds: [id] }])
    logger.info('Replaced batch provider API keys', { id, count: normalized.length })
    return rowToBatchProvider(row)
  }

  updateApiKey(id: string, keyId: string, updates: UpdateBatchProviderApiKeyDto): BatchProvider {
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx.select().from(batchProviderTable).where(eq(batchProviderTable.id, id)).limit(1).all()
          if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)

          const existingKeys = current.apiKeys ?? []
          const keyIndex = existingKeys.findIndex((entry) => entry.id === keyId)
          if (keyIndex === -1) throw DataApiErrorFactory.notFound('API key', keyId)

          const nextKeyValue = updates.key?.trim()
          if (updates.key !== undefined && !nextKeyValue) {
            throw DataApiErrorFactory.validation({ key: ['API key cannot be empty'] })
          }
          if (nextKeyValue && existingKeys.some((entry, index) => index !== keyIndex && entry.key === nextKeyValue)) {
            throw DataApiErrorFactory.conflict('API key already exists', 'API key')
          }

          const updatedKeys = existingKeys.map((entry, index) => {
            if (index !== keyIndex) return entry
            const updatedEntry: ApiKeyEntry = {
              ...entry,
              ...(updates.isEnabled !== undefined ? { isEnabled: updates.isEnabled } : {}),
              ...(nextKeyValue ? { key: nextKeyValue } : {})
            }
            if (updates.label !== undefined) {
              if (updates.label) updatedEntry.label = updates.label
              else delete updatedEntry.label
            }
            return updatedEntry
          })

          const [updated] = tx
            .update(batchProviderTable)
            .set({ apiKeys: updatedKeys })
            .where(eq(batchProviderTable.id, id))
            .returning()
            .all()
          return updated
        }),
      defaultHandlersFor('BatchProvider', id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'projection', entityIds: [id] }])
    logger.info('Updated batch provider API key', { id, keyId, changes: Object.keys(updates) })
    return rowToBatchProvider(row)
  }

  deleteApiKey(id: string, keyId: string): BatchProvider {
    const row = withSqliteErrors(
      () =>
        application.get('DbService').withWriteTx((tx) => {
          const [current] = tx.select().from(batchProviderTable).where(eq(batchProviderTable.id, id)).limit(1).all()
          if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)

          const existingKeys = current.apiKeys ?? []
          const updatedKeys = existingKeys.filter((entry) => entry.id !== keyId)
          if (updatedKeys.length === existingKeys.length) {
            throw DataApiErrorFactory.notFound('API key', keyId)
          }

          const [updated] = tx
            .update(batchProviderTable)
            .set({ apiKeys: updatedKeys })
            .where(eq(batchProviderTable.id, id))
            .returning()
            .all()
          return updated
        }),
      defaultHandlersFor('BatchProvider', id)
    )

    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'projection', entityIds: [id] }])
    logger.info('Deleted batch provider API key', { id, keyId })
    return rowToBatchProvider(row)
  }

  move(id: string, anchor: OrderRequest): void {
    application.get('DbService').withWriteTx((tx) => {
      const [current] = tx
        .select({ id: batchProviderTable.id })
        .from(batchProviderTable)
        .where(eq(batchProviderTable.id, id))
        .limit(1)
        .all()
      if (!current) throw DataApiErrorFactory.notFound('BatchProvider', id)
      applyMoves(tx, batchProviderTable, [{ id, anchor }], { pkColumn: batchProviderTable.id })
    })
    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'order', dimension: 'orderKey' }])
    logger.info('Moved batch provider', { id, anchor })
  }

  reorder(moves: OrderBatchRequest['moves']): void {
    if (moves.length === 0) return
    application.get('DbService').withWriteTx((tx) => {
      applyMoves(tx, batchProviderTable, moves, { pkColumn: batchProviderTable.id })
    })
    notifyDataApiDataChange([{ endpoint: '/batch-providers', kind: 'order', dimension: 'orderKey' }])
    logger.info('Reordered batch providers', { count: moves.length })
  }
}

export const batchProviderService = new BatchProviderService()
