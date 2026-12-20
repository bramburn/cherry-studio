/**
 * Batch Request Service — lifecycle transitions, durable polling, cancel/resume,
 * output download and assistant-placeholder settlement.
 *
 * All remote calls happen outside SQLite transactions. Every state change is
 * persisted atomically with its assistant message projection and batch file refs.
 */

import { and, desc, eq, isNotNull, lte, notInArray } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'

import { application } from '@application'
import { notifyDataApiDataChange } from '@data/dataApiDataChange'
import {
  batchRequestFileTable,
  batchRequestTable,
  batchSessionMessageTable,
  batchSessionTable,
  type BatchRequestRow
} from '@data/db/schemas/batch'
import type { DbOrTx } from '@data/db/types'
import { batchProviderService } from '@data/services/BatchProviderService'
import { jobService } from '@data/services/JobService'
import { loggerService } from '@logger'
import {
  BatchOutputParseError,
  broadcastBatchEvent,
  extractBatchResultFromJsonl,
  getBatchTransport,
  mapRemoteStatus,
  toBatchMessageStats,
  type BatchTransportContext,
  type ParsedBatchResult,
  type RemoteBatch
} from '@main/services/batch'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { ListBatchRequestsQuery, UpdateBatchRequestDto } from '@shared/data/api/schemas/batch'
import {
  BATCH_POLL_BACKOFF_BASE_MS,
  BATCH_POLL_MIN_INTERVAL_MS,
  BatchMessageDataSchema,
  BatchRequestCountsSchema,
  BatchRequestFileSchema,
  BatchRequestSchema,
  BatchRequestUsageSchema,
  TERMINAL_BATCH_REQUEST_STATUSES,
  isTerminalBatchRequestStatus,
  type BatchMessageData,
  type BatchRequest,
  type BatchRequestCounts,
  type BatchRequestError,
  type BatchRequestFile,
  type BatchRequestStatus,
  type BatchRequestUsage,
  type BatchSessionMessage
} from '@shared/data/types/batch'
import type { BatchProvider } from '@shared/data/types/batchProvider'

import { batchSessionMessageRowToEntity } from './BatchSessionService'
import { timestampToISO } from './utils/rowMappers'

declare module '@main/core/job/jobRegistry' {
  interface JobRegistry {
    'batch.poll': { requestId: string }
  }
}

const logger = loggerService.withContext('DataApi:BatchRequestService')

const TERMINAL_LIST = [...TERMINAL_BATCH_REQUEST_STATUSES]

function nullableISO(value: number | null | undefined): string | null {
  return value == null ? null : timestampToISO(value)
}

function stringOrNull(value: string | null | undefined): string | null {
  return value ?? null
}

function pickApiKey(provider: BatchProvider): string {
  const key = provider.apiKeys.find((entry) => entry.isEnabled && entry.key.trim())?.key
  if (!key) {
    throw DataApiErrorFactory.invalidOperation(
      `use batch provider ${provider.id}`,
      'The batch provider has no enabled API key'
    )
  }
  return key
}

function requestCountsFromRemote(remote: RemoteBatch): BatchRequestCounts | null {
  if (!remote.requestCounts) return null
  const total = remote.requestCounts.total ?? 0
  const completed = remote.requestCounts.completed ?? 0
  const failed = remote.requestCounts.failed ?? 0
  if (![total, completed, failed].every((value) => Number.isFinite(value) && value >= 0)) return null
  return { total, completed, failed }
}

function usageFromParsed(parsed: ParsedBatchResult | null): BatchRequestUsage | null {
  if (!parsed?.usage) return null
  const usage: BatchRequestUsage = {}
  if (parsed.usage.inputTokens != null) usage.input_tokens = parsed.usage.inputTokens
  if (parsed.usage.outputTokens != null) usage.output_tokens = parsed.usage.outputTokens
  if (parsed.usage.totalTokens != null) usage.total_tokens = parsed.usage.totalTokens
  return Object.keys(usage).length ? usage : null
}

function toTransportError(error: unknown): BatchRequestError {
  if (error instanceof Error && 'category' in error && 'message' in error) {
    const candidate = error as Error & {
      code?: string
      category?: string
      status?: number
      responseBody?: string
      retryable?: boolean
    }
    return {
      ...(candidate.code ? { code: candidate.code } : {}),
      message: candidate.message,
      ...(candidate.category ? { category: candidate.category } : {}),
      ...(candidate.retryable !== undefined ? { retryable: candidate.retryable } : {}),
      ...(candidate.status != null ? { httpStatus: candidate.status } : {}),
      ...(candidate.responseBody ? { responseBody: candidate.responseBody } : {})
    }
  }
  return {
    code: 'batch_error',
    message: error instanceof Error ? error.message : String(error),
    category: 'unknown',
    retryable: false
  }
}

function isRetryableError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const retryable = (error as { retryable?: unknown }).retryable
    if (typeof retryable === 'boolean') return retryable
    const status = (error as { status?: unknown }).status
    if (typeof status === 'number') return status === 429 || status >= 500
    if (error instanceof Error && (error.name === 'TypeError' || error.name === 'AbortError')) return true
  }
  return false
}

function computeNextPollAtAt(pollIntervalMs: number, attempt: number): string {
  const delay = Math.max(
    BATCH_POLL_MIN_INTERVAL_MS,
    Math.min(pollIntervalMs, BATCH_POLL_BACKOFF_BASE_MS * 2 ** Math.min(Math.max(attempt, 0), 8))
  )
  return timestampToISO(Date.now() + delay)
}

function computeNormalNextPollAt(pollIntervalMs: number): string {
  return timestampToISO(Date.now() + Math.max(BATCH_POLL_MIN_INTERVAL_MS, pollIntervalMs))
}

export function batchRequestRowToEntity(row: BatchRequestRow): BatchRequest {
  return BatchRequestSchema.parse({
    id: row.id,
    sessionId: row.sessionId,
    userMessageId: row.userMessageId,
    assistantMessageId: row.assistantMessageId ?? null,
    batchProviderId: row.batchProviderId,
    transport: row.transport,
    remoteBatchId: row.remoteBatchId ?? null,
    status: row.status,
    remoteStatus: row.remoteStatus ?? null,
    endpoint: row.endpoint,
    completionWindow: row.completionWindow,
    pollIntervalMs: row.pollIntervalMs,
    nextPollAt: nullableISO(row.nextPollAt),
    lastPolledAt: nullableISO(row.lastPolledAt),
    pollAttempts: row.pollAttempts,
    inputFileId: row.inputFileId ?? null,
    outputFileId: row.outputFileId ?? null,
    errorFileId: row.errorFileId ?? null,
    requestCounts: row.requestCounts ? BatchRequestCountsSchema.parse(row.requestCounts) : null,
    usage: row.usage ? BatchRequestUsageSchema.parse(row.usage) : null,
    error: row.error ?? null,
    idempotencyKey: stringOrNull(row.idempotencyKey),
    metadata: row.metadata ?? {},
    submittedAt: nullableISO(row.submittedAt),
    completedAt: nullableISO(row.completedAt),
    expiresAt: nullableISO(row.expiresAt),
    cancelRequested: row.cancelRequested,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt)
  })
}

function requestFileRowToEntity(row: typeof batchRequestFileTable.$inferSelect): BatchRequestFile {
  return BatchRequestFileSchema.parse({
    id: row.id,
    requestId: row.requestId,
    fileEntryId: row.fileEntryId,
    role: row.role,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt)
  })
}

function replaceStatusPart(
  data: BatchMessageData,
  requestId: string,
  replacement: { type: 'batch-status' | 'batch-result'; [key: string]: unknown }
): BatchMessageData {
  const parts = data.parts as Array<Record<string, unknown>>
  let replaced = false
  const next: Array<Record<string, unknown>> = []
  for (const part of parts) {
    const isRequestStatus =
      (part.type === 'batch-status' || part.type === 'batch-result') && part.requestId === requestId
    if (isRequestStatus) {
      if (!replaced) {
        next.push({ ...replacement, requestId })
        replaced = true
      }
      continue
    }
    next.push(part)
  }
  if (!replaced) next.push({ ...replacement, requestId })
  return BatchMessageDataSchema.parse({ parts: next })
}

function updateStatusPart(
  data: BatchMessageData,
  requestId: string,
  update: Partial<Record<string, unknown>>
): BatchMessageData {
  let found = false
  const parts = data.parts.map((part) => {
    if (part.type === 'batch-status' && part.requestId === requestId) {
      found = true
      return { ...part, ...update }
    }
    return part
  })
  if (!found) {
    parts.push({
      type: 'batch-status',
      requestId,
      status: 'validating',
      pollIntervalMs: BATCH_POLL_MIN_INTERVAL_MS,
      ...update
    })
  }
  return BatchMessageDataSchema.parse({ parts })
}

export class BatchRequestService {
  private readonly inFlight = new Map<string, Promise<BatchRequest>>()

  private get db() {
    return application.get('DbService').getDb()
  }

  getRow(id: string): BatchRequestRow {
    const [row] = this.db.select().from(batchRequestTable).where(eq(batchRequestTable.id, id)).limit(1).all()
    if (!row) throw DataApiErrorFactory.notFound('BatchRequest', id)
    return row
  }

  get(id: string): BatchRequest {
    return batchRequestRowToEntity(this.getRow(id))
  }

  list(query: ListBatchRequestsQuery = {}): BatchRequest[] {
    const conditions = [] as ReturnType<typeof eq>[]
    if (query.sessionId) conditions.push(eq(batchRequestTable.sessionId, query.sessionId))
    if (query.status) conditions.push(eq(batchRequestTable.status, query.status))
    if (query.due) {
      conditions.push(notInArray(batchRequestTable.status, TERMINAL_LIST))
      conditions.push(isNotNull(batchRequestTable.nextPollAt))
      conditions.push(lte(batchRequestTable.nextPollAt, Date.now()))
    }
    const rows = this.db
      .select()
      .from(batchRequestTable)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(batchRequestTable.createdAt))
      .all()
    return rows.map(batchRequestRowToEntity)
  }

  listAllNonTerminalRows(): BatchRequestRow[] {
    return this.db.select().from(batchRequestTable).where(notInArray(batchRequestTable.status, TERMINAL_LIST)).all()
  }

  listFiles(requestId: string): BatchRequestFile[] {
    this.getRow(requestId)
    return this.db
      .select()
      .from(batchRequestFileTable)
      .where(eq(batchRequestFileTable.requestId, requestId))
      .orderBy(batchRequestFileTable.createdAt)
      .all()
      .map(requestFileRowToEntity)
  }

  /** Generic single-row transition with the terminal `next_poll_at` invariant enforced. */
  transition(
    id: string,
    updates: Partial<typeof batchRequestTable.$inferInsert>,
    opts: { notify?: boolean; touchMessage?: boolean } = {}
  ): BatchRequest {
    const now = Date.now()
    const row = application.get('DbService').withWriteTx((tx) => {
      const [current] = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, id)).limit(1).all()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', id)
      const nextStatus = updates.status ?? current.status
      const patch: Partial<typeof batchRequestTable.$inferInsert> = {
        ...updates,
        updatedAt: now
      }
      if (isTerminalBatchRequestStatus(nextStatus)) {
        patch.nextPollAt = null
        if (updates.completedAt === undefined && current.completedAt == null) patch.completedAt = now
      }
      return tx.update(batchRequestTable).set(patch).where(eq(batchRequestTable.id, id)).returning().get()
    })

    if (opts.touchMessage && row.assistantMessageId) {
      const [msg] = this.db
        .select()
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.id, row.assistantMessageId))
        .limit(1)
        .all()
      if (msg) {
        const data = BatchMessageDataSchema.parse(msg.data)
        const statusPart = data.parts.find((part) => part.type === 'batch-status' && part.requestId === id)
        if (statusPart) {
          const updated = updateStatusPart(data, id, {
            status: row.status,
            remoteStatus: row.remoteStatus ?? null,
            nextPollAt: nullableISO(row.nextPollAt),
            errorMessage: row.error?.message ?? null
          })
          application.get('DbService').withWriteTx((tx) => {
            tx.update(batchSessionMessageTable)
              .set({ data: updated, updatedAt: now })
              .where(eq(batchSessionMessageTable.id, msg.id))
              .run()
          })
        }
      }
    }

    if (opts.notify !== false) {
      const effects: Parameters<typeof notifyDataApiDataChange>[0] = [
        { endpoint: '/batch-requests', kind: 'projection', entityIds: [id] }
      ]
      if (row.assistantMessageId) {
        effects.push({
          endpoint: '/batch-sessions/:id/messages',
          kind: 'projection',
          entityIds: [row.assistantMessageId]
        })
      }
      effects.push({ endpoint: '/batch-sessions', kind: 'projection', entityIds: [row.sessionId] })
      notifyDataApiDataChange(effects)
    }
    this.broadcastRequest(row)
    return batchRequestRowToEntity(row)
  }

  scheduleNextPoll(id: string): void {
    try {
      const [row] = this.db.select().from(batchRequestTable).where(eq(batchRequestTable.id, id)).limit(1).all()
      if (!row || isTerminalBatchRequestStatus(row.status)) return
      const scheduledAt = row.nextPollAt ?? Date.now()
      const jobManager = application.get('JobManager')
      jobManager.enqueue(
        'batch.poll',
        { requestId: id },
        {
          queue: 'batch.poll',
          idempotencyKey: `batch-poll:${id}`,
          scheduledAt,
          maxAttempts: 1
        }
      )
    } catch (error) {
      logger.warn('Failed to schedule batch poll job', error as Error)
    }
  }

  async reschedulePollJob(id: string): Promise<void> {
    const key = `batch-poll:${id}`
    const existing = jobService.findActiveByIdempotencyKey(key)
    if (existing) {
      try {
        await application.get('JobManager').cancel(existing.id, 'batch poll rescheduled')
      } catch (error) {
        logger.warn('Failed to cancel previous batch poll job', error as Error)
      }
    }
    this.scheduleNextPoll(id)
  }

  resumePendingPolls(): void {
    for (const row of this.listAllNonTerminalRows()) {
      if (row.nextPollAt == null) {
        application.get('DbService').withWriteTx((tx) => {
          tx.update(batchRequestTable).set({ nextPollAt: Date.now() }).where(eq(batchRequestTable.id, row.id)).run()
        })
      }
      this.scheduleNextPoll(row.id)
    }
  }

  private buildTransport(row: BatchRequestRow): { ctx: BatchTransportContext; provider: BatchProvider } {
    const provider = batchProviderService.get(row.batchProviderId)
    const apiKey = pickApiKey(provider)
    return { provider, ctx: { provider, apiKey } }
  }

  private settleMessageInTx(
    tx: DbOrTx,
    row: BatchRequestRow,
    now: number,
    result: {
      status: BatchSessionMessage['status']
      partStatus: BatchRequestStatus
      content?: string
      errorMessage?: string | null
      stats?: BatchSessionMessage['stats']
    }
  ): { messageId?: string; data?: BatchMessageData } {
    if (!row.assistantMessageId) return {}
    const message = tx
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, row.assistantMessageId))
      .limit(1)
      .get()
    if (!message) return {}
    const data = BatchMessageDataSchema.parse(message.data)
    const nextData = replaceStatusPart(data, row.id, {
      type: 'batch-result',
      status: result.partStatus,
      ...(result.content !== undefined ? { content: result.content } : {}),
      ...(result.errorMessage !== undefined ? { errorMessage: result.errorMessage } : {})
    })
    tx.update(batchSessionMessageTable)
      .set({
        data: nextData,
        status: result.status,
        stats: result.stats ?? null,
        requestId: row.id,
        updatedAt: now
      })
      .where(eq(batchSessionMessageTable.id, message.id))
      .run()
    tx.update(batchSessionTable).set({ lastActivityAt: now }).where(eq(batchSessionTable.id, row.sessionId)).run()
    return { messageId: message.id, data: nextData }
  }

  private notifySettled(row: BatchRequestRow, messageId?: string): void {
    const effects: Parameters<typeof notifyDataApiDataChange>[0] = [
      { endpoint: '/batch-requests', kind: 'projection', entityIds: [row.id] },
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [row.sessionId] }
    ]
    if (messageId) {
      effects.push({ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [messageId] })
    }
    notifyDataApiDataChange(effects)
    this.broadcastRequest(row)
    this.broadcastMessage(messageId)
  }

  private broadcastRequest(row: BatchRequestRow): void {
    broadcastBatchEvent('batch.request.updated', { request: batchRequestRowToEntity(row) })
  }

  private broadcastMessage(messageId: string | undefined): void {
    if (!messageId) return
    const [row] = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, messageId))
      .limit(1)
      .all()
    if (row) broadcastBatchEvent('batch.message.updated', { message: batchSessionMessageRowToEntity(row) })
  }

  private finalizeFailed(
    requestId: string,
    params: {
      status: 'failed' | 'expired'
      error: BatchRequestError
      remote?: RemoteBatch | null
      usage?: ParsedBatchResult | null
      preserveStats?: boolean
    }
  ): BatchRequest {
    const now = Date.now()
    const settled = application.get('DbService').withWriteTx((tx) => {
      const row = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, requestId)).limit(1).get()
      if (!row) throw DataApiErrorFactory.notFound('BatchRequest', requestId)
      if (isTerminalBatchRequestStatus(row.status)) return { row, messageId: undefined as string | undefined }

      const stats = params.usage ? toBatchMessageStats(params.usage.usage) : undefined
      const msg = this.settleMessageInTx(tx, row, now, {
        status: 'error',
        partStatus: params.status,
        errorMessage: params.error.message,
        stats
      })
      const updated = tx
        .update(batchRequestTable)
        .set({
          status: params.status,
          remoteStatus: params.remote?.status ?? row.remoteStatus,
          outputFileId: params.remote?.outputFileId ?? row.outputFileId,
          errorFileId: params.remote?.errorFileId ?? row.errorFileId,
          requestCounts: params.remote
            ? (requestCountsFromRemote(params.remote) ?? row.requestCounts)
            : row.requestCounts,
          usage: usageFromParsed(params.usage ?? null) ?? row.usage,
          error: params.error,
          nextPollAt: null,
          lastPolledAt: now,
          pollAttempts: row.pollAttempts + 1,
          completedAt: now,
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, requestId))
        .returning()
        .get()
      return { row: updated, messageId: msg.messageId }
    })
    this.notifySettled(settled.row, settled.messageId)
    return batchRequestRowToEntity(settled.row)
  }

  private finalizeCancelled(requestId: string, remote?: RemoteBatch | null): BatchRequest {
    const now = Date.now()
    const settled = application.get('DbService').withWriteTx((tx) => {
      const row = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, requestId)).limit(1).get()
      if (!row) throw DataApiErrorFactory.notFound('BatchRequest', requestId)
      if (isTerminalBatchRequestStatus(row.status)) return { row, messageId: undefined as string | undefined }

      const msg = this.settleMessageInTx(tx, row, now, {
        status: 'paused',
        partStatus: 'cancelled',
        errorMessage: 'Cancelled'
      })
      const updated = tx
        .update(batchRequestTable)
        .set({
          status: 'cancelled',
          remoteStatus: remote?.status ?? row.remoteStatus,
          error: null,
          nextPollAt: null,
          lastPolledAt: now,
          pollAttempts: row.pollAttempts + 1,
          completedAt: now,
          cancelRequested: true,
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, requestId))
        .returning()
        .get()
      return { row: updated, messageId: msg.messageId }
    })
    this.notifySettled(settled.row, settled.messageId)
    return batchRequestRowToEntity(settled.row)
  }

  private async ensureLocalFileEntry(params: { bytes: Uint8Array; name: string; ext: string }): Promise<string> {
    const entry = await application.get('FileManager').createInternalEntry({
      source: 'bytes',
      data: params.bytes,
      name: params.name,
      ext: params.ext,
      cleanupPolicy: 'delete_when_unreferenced'
    })
    return entry.id
  }

  private insertRequestFileIfMissing(requestId: string, fileEntryId: string, role: 'input' | 'output' | 'error'): void {
    application.get('DbService').withWriteTx((tx) => {
      const [existing] = tx
        .select({ id: batchRequestFileTable.id })
        .from(batchRequestFileTable)
        .where(and(eq(batchRequestFileTable.requestId, requestId), eq(batchRequestFileTable.role, role)))
        .limit(1)
        .all()
      if (existing) return
      tx.insert(batchRequestFileTable).values({ id: uuidv4(), requestId, fileEntryId, role }).run()
    })
  }

  private existingRequestFile(requestId: string, role: 'input' | 'output' | 'error') {
    return this.db
      .select()
      .from(batchRequestFileTable)
      .where(and(eq(batchRequestFileTable.requestId, requestId), eq(batchRequestFileTable.role, role)))
      .limit(1)
      .get()
  }

  private async finalizeCompletion(
    row: BatchRequestRow,
    remote: RemoteBatch,
    transportCtx: BatchTransportContext
  ): Promise<BatchRequest> {
    const transport = getBatchTransport((await this.providerFor(row)).type)
    const outputRemoteId = remote.outputFileId ?? row.outputFileId
    if (!outputRemoteId) {
      return this.finalizeFailed(row.id, {
        status: 'failed',
        error: { code: 'missing_output_file', message: 'Completed batch has no output_file_id', category: 'parse' },
        remote
      })
    }

    let outputText: string
    const existingOutput = this.existingRequestFile(row.id, 'output')
    if (existingOutput) {
      try {
        const result = await application.get('FileManager').read(existingOutput.fileEntryId, { encoding: 'text' })
        outputText = result.content
      } catch (error) {
        return this.finalizeFailed(row.id, {
          status: 'failed',
          error: {
            code: 'output_read_failed',
            message: error instanceof Error ? error.message : String(error),
            category: 'parse'
          },
          remote
        })
      }
    } else {
      let downloaded
      try {
        downloaded = await transport.downloadFileContent(transportCtx, outputRemoteId)
      } catch (error) {
        if (isRetryableError(error)) return this.handlePollError(row.id, error)
        return this.finalizeFailed(row.id, {
          status: 'failed',
          error: toTransportError(error),
          remote
        })
      }
      outputText = downloaded.text
      const entryId = await this.ensureLocalFileEntry({
        bytes: downloaded.bytes,
        name: `batch-${row.id}-output`,
        ext: 'jsonl'
      })
      this.insertRequestFileIfMissing(row.id, entryId, 'output')
    }

    if (remote.errorFileId && !this.existingRequestFile(row.id, 'error')) {
      try {
        const errDownload = await transport.downloadFileContent(transportCtx, remote.errorFileId)
        const entryId = await this.ensureLocalFileEntry({
          bytes: errDownload.bytes,
          name: `batch-${row.id}-error`,
          ext: 'jsonl'
        })
        this.insertRequestFileIfMissing(row.id, entryId, 'error')
      } catch (error) {
        logger.warn('Failed to download batch error file', error as Error)
      }
    }

    let parsed: ParsedBatchResult
    try {
      parsed = extractBatchResultFromJsonl(outputText, row.id)
    } catch (error) {
      const message =
        error instanceof BatchOutputParseError ? error.message : error instanceof Error ? error.message : String(error)
      return this.finalizeFailed(row.id, {
        status: 'failed',
        error: { code: 'output_parse_error', message, category: 'parse' },
        remote
      })
    }

    if (!parsed.ok) {
      return this.finalizeFailed(row.id, {
        status: 'failed',
        error: {
          code: 'batch_result_error',
          message: parsed.errorMessage ?? 'Batch request failed',
          category: 'server'
        },
        remote,
        usage: parsed
      })
    }

    const now = Date.now()
    const usage = usageFromParsed(parsed)
    const stats = toBatchMessageStats(parsed.usage) ?? null
    const settled = application.get('DbService').withWriteTx((tx) => {
      const current = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, row.id)).limit(1).get()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', row.id)
      if (isTerminalBatchRequestStatus(current.status)) {
        return { row: current, messageId: undefined as string | undefined }
      }
      const msg = this.settleMessageInTx(tx, current, now, {
        status: 'success',
        partStatus: 'completed',
        content: parsed.content ?? '',
        errorMessage: null,
        stats
      })
      const updated = tx
        .update(batchRequestTable)
        .set({
          status: 'completed',
          remoteStatus: remote.status,
          inputFileId: remote.inputFileId ?? current.inputFileId,
          outputFileId: remote.outputFileId ?? current.outputFileId,
          errorFileId: remote.errorFileId ?? current.errorFileId,
          requestCounts: requestCountsFromRemote(remote) ?? current.requestCounts,
          usage: usage ?? current.usage,
          error: null,
          nextPollAt: null,
          lastPolledAt: now,
          pollAttempts: current.pollAttempts + 1,
          expiresAt: remote.expiresAt ?? current.expiresAt,
          completedAt: now,
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, row.id))
        .returning()
        .get()
      return { row: updated, messageId: msg.messageId }
    })
    this.notifySettled(settled.row, settled.messageId)
    return batchRequestRowToEntity(settled.row)
  }

  private async providerFor(row: BatchRequestRow): Promise<BatchProvider> {
    return batchProviderService.get(row.batchProviderId)
  }

  private updateNonTerminal(
    row: BatchRequestRow,
    params: {
      status: BatchRequestStatus
      remote: RemoteBatch | null
      nextPollAt: string
      pollAttempts: number
      error?: BatchRequestError | null
    }
  ): BatchRequest {
    const now = Date.now()
    const settled = application.get('DbService').withWriteTx((tx) => {
      const current = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, row.id)).limit(1).get()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', row.id)
      if (isTerminalBatchRequestStatus(current.status)) {
        return { row: current, messageId: undefined as string | undefined }
      }
      const msgRow = current.assistantMessageId
        ? tx
            .select()
            .from(batchSessionMessageTable)
            .where(eq(batchSessionMessageTable.id, current.assistantMessageId))
            .limit(1)
            .get()
        : null
      let messageId: string | undefined
      if (msgRow) {
        const data = BatchMessageDataSchema.parse(msgRow.data)
        const nextData = updateStatusPart(data, current.id, {
          status: params.status,
          remoteStatus: params.remote?.status ?? current.remoteStatus ?? null,
          pollIntervalMs: current.pollIntervalMs,
          nextPollAt: params.nextPollAt,
          ...(params.error !== undefined ? { errorMessage: params.error?.message ?? null } : {})
        })
        tx.update(batchSessionMessageTable)
          .set({ data: nextData, status: 'pending', updatedAt: now })
          .where(eq(batchSessionMessageTable.id, msgRow.id))
          .run()
        messageId = msgRow.id
      }
      const nextRemoteStatus = params.remote?.status ?? current.remoteStatus ?? null
      const updated = tx
        .update(batchRequestTable)
        .set({
          status: params.status,
          remoteStatus: nextRemoteStatus,
          inputFileId: params.remote?.inputFileId ?? current.inputFileId,
          outputFileId: params.remote?.outputFileId ?? current.outputFileId,
          errorFileId: params.remote?.errorFileId ?? current.errorFileId,
          requestCounts: params.remote
            ? (requestCountsFromRemote(params.remote) ?? current.requestCounts)
            : current.requestCounts,
          error: params.error !== undefined ? params.error : current.error,
          lastPolledAt: now,
          pollAttempts: params.pollAttempts,
          nextPollAt: Date.parse(params.nextPollAt),
          expiresAt: params.remote?.expiresAt ?? current.expiresAt,
          submittedAt: current.submittedAt ?? now,
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, current.id))
        .returning()
        .get()
      return { row: updated, messageId }
    })
    const effects: Parameters<typeof notifyDataApiDataChange>[0] = [
      { endpoint: '/batch-requests', kind: 'projection', entityIds: [row.id] }
    ]
    if (settled.messageId) {
      effects.push({ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [settled.messageId] })
    }
    effects.push({ endpoint: '/batch-sessions', kind: 'projection', entityIds: [row.sessionId] })
    notifyDataApiDataChange(effects)
    this.broadcastRequest(settled.row)
    this.broadcastMessage(settled.messageId)
    return batchRequestRowToEntity(settled.row)
  }

  private handlePollError(requestId: string, error: unknown): BatchRequest {
    const row = this.getRow(requestId)
    if (isTerminalBatchRequestStatus(row.status)) return batchRequestRowToEntity(row)
    const requestError = toTransportError(error)
    const retryable = isRetryableError(error) || row.cancelRequested
    if (!retryable) {
      return this.finalizeFailed(requestId, { status: 'failed', error: requestError })
    }
    const pollAttempts = row.pollAttempts + 1
    const nextPollAt = computeNextPollAtAt(row.pollIntervalMs, pollAttempts)
    return this.updateNonTerminal(row, {
      status: row.status,
      remote: null,
      nextPollAt,
      pollAttempts,
      error: requestError
    })
  }

  async poll(id: string, opts: { force?: boolean } = {}): Promise<BatchRequest> {
    const running = this.inFlight.get(id)
    if (running) return running
    const promise = this.doPoll(id, opts)
    this.inFlight.set(id, promise)
    try {
      return await promise
    } finally {
      if (this.inFlight.get(id) === promise) this.inFlight.delete(id)
    }
  }

  async pollNow(id: string): Promise<BatchRequest> {
    const result = await this.poll(id, { force: true })
    await this.reschedulePollJob(id)
    return result
  }

  private async doPoll(id: string, opts: { force?: boolean }): Promise<BatchRequest> {
    const row = this.getRow(id)
    if (isTerminalBatchRequestStatus(row.status)) return batchRequestRowToEntity(row)
    if (!opts.force && row.nextPollAt != null && row.nextPollAt > Date.now()) {
      return batchRequestRowToEntity(row)
    }

    if (!row.remoteBatchId) {
      if (row.cancelRequested) return this.finalizeCancelled(id, null)
      return this.finalizeFailed(id, {
        status: 'failed',
        error: { code: 'missing_remote_batch', message: 'Batch request has no remote batch id', category: 'parse' }
      })
    }

    let provider: BatchProvider
    let transportCtx: BatchTransportContext
    try {
      const built = this.buildTransport(row)
      provider = built.provider
      transportCtx = built.ctx
    } catch (error) {
      return this.finalizeFailed(id, { status: 'failed', error: toTransportError(error) })
    }

    const transport = getBatchTransport(provider.type)
    let remote: RemoteBatch
    try {
      if (row.cancelRequested && row.status !== 'cancelling') {
        remote = await transport.cancelBatch(transportCtx, row.remoteBatchId)
      } else {
        remote = await transport.retrieveBatch(transportCtx, row.remoteBatchId)
      }
    } catch (error) {
      return this.handlePollError(id, error)
    }

    const mapped = mapRemoteStatus(remote.status, row.status === 'downloading' ? 'in_progress' : row.status)

    if (mapped === 'completed') {
      return this.finalizeCompletion(row, remote, transportCtx)
    }
    if (mapped === 'cancelled') {
      return this.finalizeCancelled(id, remote)
    }
    if (mapped === 'failed' || mapped === 'expired') {
      const errorFromRemote = remote.errors?.[0]?.message
      return this.finalizeFailed(id, {
        status: mapped,
        remote,
        error: {
          code: remote.errors?.[0]?.code ?? `batch_${mapped}`,
          message: errorFromRemote ?? `Batch ${mapped}`,
          category: 'server'
        }
      })
    }
    if (row.status === 'finalizing' && remote.outputFileId) {
      // Output is downloadable even if the remote status says finalizing.
      return this.finalizeCompletion(row, remote, transportCtx)
    }

    const nextStatus: BatchRequestStatus = row.cancelRequested ? 'cancelling' : mapped
    const pollAttempts = row.pollAttempts + 1
    return this.updateNonTerminal(row, {
      status: nextStatus,
      remote,
      nextPollAt: computeNormalNextPollAt(row.pollIntervalMs),
      pollAttempts,
      error: null
    })
  }

  async cancel(id: string): Promise<BatchRequest> {
    const row = this.getRow(id)
    if (isTerminalBatchRequestStatus(row.status)) return batchRequestRowToEntity(row)

    if (!row.remoteBatchId || row.status === 'draft' || row.status === 'uploading' || row.status === 'submitting') {
      return this.finalizeCancelled(id, null)
    }

    let provider: BatchProvider
    let transportCtx: BatchTransportContext
    try {
      const built = this.buildTransport(row)
      provider = built.provider
      transportCtx = built.ctx
    } catch (error) {
      const pollAttempts = row.pollAttempts + 1
      this.updateNonTerminal(row, {
        status: row.status,
        remote: null,
        nextPollAt: computeNextPollAtAt(row.pollIntervalMs, pollAttempts),
        pollAttempts,
        error: toTransportError(error)
      })
      application.get('DbService').withWriteTx((tx) => {
        tx.update(batchRequestTable).set({ cancelRequested: true }).where(eq(batchRequestTable.id, id)).run()
      })
      await this.reschedulePollJob(id)
      return this.get(id)
    }

    const transport = getBatchTransport(provider.type)
    try {
      const remote = await transport.cancelBatch(transportCtx, row.remoteBatchId)
      const mapped = mapRemoteStatus(remote.status, 'cancelling')
      if (mapped === 'cancelled') return this.finalizeCancelled(id, remote)
      if (mapped === 'failed' || mapped === 'expired') {
        return this.finalizeFailed(id, {
          status: mapped,
          remote,
          error: {
            code: remote.errors?.[0]?.code ?? `batch_${mapped}`,
            message: remote.errors?.[0]?.message ?? `Batch ${mapped}`,
            category: 'server'
          }
        })
      }
      this.updateNonTerminal(row, {
        status: 'cancelling',
        remote,
        nextPollAt: computeNormalNextPollAt(row.pollIntervalMs),
        pollAttempts: row.pollAttempts,
        error: null
      })
      const now = Date.now()
      application.get('DbService').withWriteTx((tx) => {
        tx.update(batchRequestTable)
          .set({ cancelRequested: true, updatedAt: now })
          .where(eq(batchRequestTable.id, id))
          .run()
      })
      await this.reschedulePollJob(id)
      return this.get(id)
    } catch (error) {
      const pollAttempts = row.pollAttempts + 1
      const nextPollAt = computeNextPollAtAt(row.pollIntervalMs, pollAttempts)
      this.updateNonTerminal(row, {
        status: row.status,
        remote: null,
        nextPollAt,
        pollAttempts,
        error: toTransportError(error)
      })
      application.get('DbService').withWriteTx((tx) => {
        tx.update(batchRequestTable).set({ cancelRequested: true }).where(eq(batchRequestTable.id, id)).run()
      })
      await this.reschedulePollJob(id)
      return this.get(id)
    }
  }

  async resumePolling(id: string): Promise<BatchRequest> {
    const row = this.getRow(id)
    if (isTerminalBatchRequestStatus(row.status)) return batchRequestRowToEntity(row)
    const now = Date.now()
    const nextPollAt = timestampToISO(now)
    const updated = this.updateNonTerminal(row, {
      status: row.status === 'draft' ? 'validating' : row.status,
      remote: null,
      nextPollAt,
      pollAttempts: row.pollAttempts,
      error: null
    })
    await this.reschedulePollJob(id)
    return updated
  }

  async setPollInterval(id: string, dto: UpdateBatchRequestDto): Promise<BatchRequest> {
    if (dto.pollIntervalMs == null) return this.get(id)
    const row = this.getRow(id)
    if (isTerminalBatchRequestStatus(row.status)) {
      throw DataApiErrorFactory.invalidOperation('set poll interval', 'The batch request is already terminal')
    }
    const now = Date.now()
    const nextPollAt = timestampToISO(now + Math.max(BATCH_POLL_MIN_INTERVAL_MS, dto.pollIntervalMs))
    const settled = application.get('DbService').withWriteTx((tx) => {
      const current = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, id)).limit(1).get()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', id)
      const msgRow = current.assistantMessageId
        ? tx
            .select()
            .from(batchSessionMessageTable)
            .where(eq(batchSessionMessageTable.id, current.assistantMessageId))
            .limit(1)
            .get()
        : null
      let messageId: string | undefined
      if (msgRow) {
        const data = BatchMessageDataSchema.parse(msgRow.data)
        const nextData = updateStatusPart(data, id, {
          pollIntervalMs: dto.pollIntervalMs,
          nextPollAt
        })
        tx.update(batchSessionMessageTable)
          .set({ data: nextData, updatedAt: now })
          .where(eq(batchSessionMessageTable.id, msgRow.id))
          .run()
        messageId = msgRow.id
      }
      const updated = tx
        .update(batchRequestTable)
        .set({
          pollIntervalMs: dto.pollIntervalMs,
          nextPollAt: Date.parse(nextPollAt),
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, id))
        .returning()
        .get()
      return { row: updated, messageId }
    })
    const effects: Parameters<typeof notifyDataApiDataChange>[0] = [
      { endpoint: '/batch-requests', kind: 'projection', entityIds: [id] }
    ]
    if (settled.messageId) {
      effects.push({ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [settled.messageId] })
    }
    notifyDataApiDataChange(effects)
    this.broadcastRequest(settled.row)
    this.broadcastMessage(settled.messageId)
    await this.reschedulePollJob(id)
    return batchRequestRowToEntity(settled.row)
  }
}

export const batchRequestService = new BatchRequestService()
