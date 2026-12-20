/**
 * Batch Submit Service — turns a persisted user message into an asynchronous
 * OpenAI-compatible batch request.
 *
 * It owns compaction gating, JSONL construction, local input artifact
 * persistence, remote upload/create calls, assistant placeholder creation and
 * scheduling the durable poll job. The submit pipeline never streams.
 */

import { and, eq, notInArray } from 'drizzle-orm'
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
import { batchProviderService } from '@data/services/BatchProviderService'
import { batchSessionMessageRowToEntity, batchSessionService } from '@data/services/BatchSessionService'
import { loggerService } from '@logger'
import type { BatchCompactionService } from '@main/services/batch'
import {
  batchCompactionService,
  batchInputBuilder,
  broadcastBatchEvent,
  getBatchTransport,
  mapRemoteStatus,
  resolveRequestModelId,
  resolveSessionModel,
  type BatchTransportContext,
  type RemoteBatch
} from '@main/services/batch'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import {
  BATCH_DEFAULT_COMPLETION_WINDOW,
  BATCH_DEFAULT_POLL_INTERVAL_MS,
  BATCH_POLL_MIN_INTERVAL_MS,
  TERMINAL_BATCH_REQUEST_STATUSES,
  normalizeBatchCompactionSettings,
  type BatchMessageData,
  type BatchRequest,
  type BatchRequestError,
  type BatchRequestStatus
} from '@shared/data/types/batch'
import type { BatchProvider } from '@shared/data/types/batchProvider'

import { batchRequestRowToEntity, batchRequestService } from './BatchRequestService'
import { timestampToISO } from './utils/rowMappers'

const logger = loggerService.withContext('DataApi:BatchSubmitService')

function pickEnabledApiKey(provider: BatchProvider): string {
  const key = provider.apiKeys.find((entry) => entry.isEnabled && entry.key.trim())?.key
  if (!key) {
    throw DataApiErrorFactory.invalidOperation(
      `submit batch request on provider ${provider.id}`,
      'The batch provider has no enabled API key'
    )
  }
  return key
}

function errorFromUnknown(error: unknown): BatchRequestError {
  if (error && typeof error === 'object') {
    const candidate = error as {
      message?: string
      code?: string
      category?: string
      status?: number
      responseBody?: string
      retryable?: boolean
    }
    return {
      ...(candidate.code ? { code: candidate.code } : {}),
      message: candidate.message ?? String(error),
      ...(candidate.category ? { category: candidate.category } : {}),
      ...(candidate.retryable !== undefined ? { retryable: candidate.retryable } : {}),
      ...(candidate.status != null ? { httpStatus: candidate.status } : {}),
      ...(candidate.responseBody ? { responseBody: candidate.responseBody } : {})
    }
  }
  return { code: 'batch_submit_error', message: String(error), category: 'unknown', retryable: false }
}

export class BatchSubmitService {
  constructor(private readonly compaction: BatchCompactionService = batchCompactionService) {}

  private get db() {
    return application.get('DbService').getDb()
  }

  private findActiveForUser(sessionId: string, userMessageId: string): BatchRequestRow | null {
    const row = this.db
      .select()
      .from(batchRequestTable)
      .where(
        and(
          eq(batchRequestTable.sessionId, sessionId),
          eq(batchRequestTable.userMessageId, userMessageId),
          notInArray(batchRequestTable.status, [...TERMINAL_BATCH_REQUEST_STATUSES])
        )
      )
      .limit(1)
      .get()
    return row ?? null
  }

  private async markSubmitFailed(row: BatchRequestRow, error: BatchRequestError): Promise<BatchRequest> {
    const now = Date.now()
    const settled = application.get('DbService').withWriteTx((tx) => {
      const current = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, row.id)).limit(1).get()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', row.id)
      let messageId: string | undefined
      if (current.assistantMessageId) {
        const message = tx
          .select()
          .from(batchSessionMessageTable)
          .where(eq(batchSessionMessageTable.id, current.assistantMessageId))
          .limit(1)
          .get()
        if (message) {
          const data = message.data
          const nextParts = data.parts.map((part) =>
            part.type === 'batch-status' && part.requestId === current.id
              ? {
                  type: 'batch-result' as const,
                  requestId: current.id,
                  status: 'failed' as const,
                  errorMessage: error.message
                }
              : part
          )
          tx.update(batchSessionMessageTable)
            .set({
              data: { parts: nextParts },
              status: 'error',
              requestId: current.id,
              updatedAt: now
            })
            .where(eq(batchSessionMessageTable.id, message.id))
            .run()
          messageId = message.id
        }
      }
      const updated = tx
        .update(batchRequestTable)
        .set({
          status: 'failed',
          error,
          nextPollAt: null,
          lastPolledAt: now,
          completedAt: now,
          updatedAt: now
        })
        .where(eq(batchRequestTable.id, current.id))
        .returning()
        .get()
      tx.update(batchSessionTable).set({ lastActivityAt: now }).where(eq(batchSessionTable.id, current.sessionId)).run()
      return { row: updated, messageId }
    })
    const effects: Parameters<typeof notifyDataApiDataChange>[0] = [
      { endpoint: '/batch-requests', kind: 'membership', entityIds: [row.id] },
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [row.sessionId] }
    ]
    if (settled.messageId) {
      effects.push({ endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [settled.messageId] })
    }
    notifyDataApiDataChange(effects)
    broadcastBatchEvent('batch.request.updated', { request: batchRequestRowToEntity(settled.row) })
    if (settled.messageId) {
      const [messageRow] = this.db
        .select()
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.id, settled.messageId))
        .limit(1)
        .all()
      if (messageRow)
        broadcastBatchEvent('batch.message.updated', { message: batchSessionMessageRowToEntity(messageRow) })
    }
    return batchRequestRowToEntity(settled.row)
  }

  private updateAssistantStatusPart(requestId: string, patch: Record<string, unknown>): void {
    const [row] = this.db.select().from(batchRequestTable).where(eq(batchRequestTable.id, requestId)).limit(1).all()
    if (!row?.assistantMessageId) return
    const [message] = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, row.assistantMessageId))
      .limit(1)
      .all()
    if (!message) return
    const data = message.data
    const next = {
      parts: data.parts.map((part) =>
        part.type === 'batch-status' && part.requestId === requestId ? { ...part, ...patch } : part
      )
    }
    application.get('DbService').withWriteTx((tx) => {
      tx.update(batchSessionMessageTable)
        .set({ data: next, updatedAt: Date.now() })
        .where(eq(batchSessionMessageTable.id, message.id))
        .run()
    })
    const [updatedRow] = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, message.id))
      .limit(1)
      .all()
    if (updatedRow)
      broadcastBatchEvent('batch.message.updated', { message: batchSessionMessageRowToEntity(updatedRow) })
  }

  async submit(
    sessionId: string,
    userMessageId: string,
    options: { forceCompaction?: boolean } = {}
  ): Promise<BatchRequest> {
    const session = batchSessionService.get(sessionId)
    const userRow = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, userMessageId))
      .limit(1)
      .get()
    if (!userRow || userRow.sessionId !== sessionId) {
      throw DataApiErrorFactory.notFound('BatchSessionMessage', userMessageId)
    }
    if (userRow.role !== 'user') {
      throw DataApiErrorFactory.invalidOperation('submit batch turn', 'Only a user message can be submitted')
    }

    const existing = this.findActiveForUser(sessionId, userMessageId)
    if (existing) return batchRequestRowToEntity(existing)

    const provider = batchProviderService.get(session.batchProviderId)
    if (!provider.isEnabled) {
      throw DataApiErrorFactory.invalidOperation(
        `submit batch request on provider ${provider.id}`,
        'The batch provider is disabled'
      )
    }
    const apiKey = pickEnabledApiKey(provider)
    // Validate a usable model id before potentially running compaction.
    resolveRequestModelId(session)
    const model = resolveSessionModel(session)

    const compactionSettings = normalizeBatchCompactionSettings(session.compaction)
    const estimate = await this.compaction.estimateContext(sessionId, userMessageId)
    if (options.forceCompaction || (compactionSettings.enabled && estimate.shouldCompact)) {
      await this.compaction.compact(sessionId, { force: true })
    }

    const requestId = uuidv4()
    const idempotencyKey = `${sessionId}:${userMessageId}`
    const now = Date.now()
    const pollIntervalMs = Math.max(
      BATCH_POLL_MIN_INTERVAL_MS,
      provider.settings.pollIntervalMs ?? BATCH_DEFAULT_POLL_INTERVAL_MS
    )
    const completionWindow = provider.settings.defaultCompletionWindow ?? BATCH_DEFAULT_COMPLETION_WINDOW
    const modelLabel = model?.name ?? model?.id ?? session.model ?? session.modelId ?? null

    const created = application.get('DbService').withWriteTx((tx) => {
      const again = tx
        .select()
        .from(batchRequestTable)
        .where(
          and(
            eq(batchRequestTable.sessionId, sessionId),
            eq(batchRequestTable.userMessageId, userMessageId),
            notInArray(batchRequestTable.status, [...TERMINAL_BATCH_REQUEST_STATUSES])
          )
        )
        .limit(1)
        .get()
      if (again) return { row: again, assistantMessageId: again.assistantMessageId, alreadyActive: true }

      tx.insert(batchRequestTable)
        .values({
          id: requestId,
          sessionId,
          userMessageId,
          assistantMessageId: null,
          batchProviderId: provider.id,
          transport: 'openai',
          status: 'draft',
          endpoint: session.endpoint,
          completionWindow,
          pollIntervalMs,
          pollAttempts: 0,
          idempotencyKey,
          metadata: {},
          cancelRequested: false,
          createdAt: now,
          updatedAt: now
        })
        .run()

      const turnRow = tx
        .select({ maxTurn: batchSessionMessageTable.turnIndex })
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.sessionId, sessionId))
        .all()
        .reduce((max, row) => Math.max(max, row.maxTurn ?? -1), -1)
      const assistantMessageId = uuidv4()
      const data: BatchMessageData = {
        parts: [
          {
            type: 'batch-status',
            requestId,
            status: 'draft',
            pollIntervalMs,
            nextPollAt: null,
            errorMessage: null
          }
        ]
      }
      tx.insert(batchSessionMessageTable)
        .values({
          id: assistantMessageId,
          sessionId,
          turnIndex: turnRow + 1,
          role: 'assistant',
          data,
          searchableText: '',
          status: 'pending',
          requestId,
          modelId: session.model,
          modelLabel,
          createdAt: now,
          updatedAt: now
        })
        .run()
      const updated = tx
        .update(batchRequestTable)
        .set({ assistantMessageId, updatedAt: now })
        .where(eq(batchRequestTable.id, requestId))
        .returning()
        .get()
      tx.update(batchSessionTable).set({ lastActivityAt: now }).where(eq(batchSessionTable.id, sessionId)).run()
      return { row: updated, assistantMessageId, alreadyActive: false }
    })

    if (created.alreadyActive || !created.assistantMessageId) {
      return batchRequestRowToEntity(created.row)
    }

    notifyDataApiDataChange([
      { endpoint: '/batch-requests', kind: 'membership', entityIds: [requestId] },
      { endpoint: '/batch-sessions/:id/messages', kind: 'membership', entityIds: [created.assistantMessageId] },
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [sessionId] }
    ])

    const row = created.row
    let inputBytes: Uint8Array
    try {
      const built = await batchInputBuilder.build({ sessionId, userMessageId, requestId })
      inputBytes = new TextEncoder().encode(built.jsonl)
      const inputEntry = await application.get('FileManager').createInternalEntry({
        source: 'bytes',
        data: inputBytes,
        name: `batch-${requestId}-input`,
        ext: 'jsonl',
        cleanupPolicy: 'delete_when_unreferenced'
      })
      application.get('DbService').withWriteTx((tx) => {
        tx.insert(batchRequestFileTable)
          .values({ id: uuidv4(), requestId, fileEntryId: inputEntry.id, role: 'input' })
          .run()
      })
    } catch (error) {
      return this.markSubmitFailed(row, errorFromUnknown(error))
    }

    const transportCtx: BatchTransportContext = { provider, apiKey }
    const transport = getBatchTransport(provider.type)

    batchRequestService.transition(
      requestId,
      { status: 'uploading', nextPollAt: null, lastPolledAt: null },
      { notify: false }
    )
    this.updateAssistantStatusPart(requestId, { status: 'uploading' })
    notifyDataApiDataChange([{ endpoint: '/batch-requests', kind: 'projection', entityIds: [requestId] }])

    let uploadedFileId: string
    try {
      const uploaded = await transport.uploadInputFile(transportCtx, {
        filename: `batch-${requestId}.jsonl`,
        bytes: inputBytes
      })
      uploadedFileId = uploaded.id
    } catch (error) {
      return this.markSubmitFailed(this.getRowFresh(requestId), errorFromUnknown(error))
    }

    batchRequestService.transition(requestId, { status: 'submitting', inputFileId: uploadedFileId }, { notify: false })
    this.updateAssistantStatusPart(requestId, { status: 'submitting' })
    notifyDataApiDataChange([{ endpoint: '/batch-requests', kind: 'projection', entityIds: [requestId] }])

    let remote: RemoteBatch
    try {
      remote = await transport.createBatch(transportCtx, {
        inputFileId: uploadedFileId,
        endpoint: session.endpoint,
        completionWindow,
        metadata: { batchRequestId: requestId, sessionId }
      })
    } catch (error) {
      return this.markSubmitFailed(this.getRowFresh(requestId), errorFromUnknown(error))
    }

    const mapped = mapRemoteStatus(remote.status, 'validating')
    const localStatus: BatchRequestStatus = mapped === 'completed' ? 'finalizing' : mapped
    const submittedAt = Date.now()
    const nextPollAt =
      mapped === 'completed' ? timestampToISO(submittedAt) : timestampToISO(submittedAt + pollIntervalMs)
    const expiresAt = remote.expiresAt ?? submittedAt + 24 * 60 * 60 * 1000
    const rowBefore = this.getRowFresh(requestId)
    const counts = remote.requestCounts
      ? {
          total: remote.requestCounts.total ?? 0,
          completed: remote.requestCounts.completed ?? 0,
          failed: remote.requestCounts.failed ?? 0
        }
      : rowBefore.requestCounts
    const updated = application.get('DbService').withWriteTx((tx) => {
      const current = tx.select().from(batchRequestTable).where(eq(batchRequestTable.id, requestId)).limit(1).get()
      if (!current) throw DataApiErrorFactory.notFound('BatchRequest', requestId)
      const msgMessage = current.assistantMessageId
        ? tx
            .select()
            .from(batchSessionMessageTable)
            .where(eq(batchSessionMessageTable.id, current.assistantMessageId))
            .limit(1)
            .get()
        : null
      if (msgMessage) {
        const data = msgMessage.data
        const next = {
          parts: data.parts.map((part) =>
            part.type === 'batch-status' && part.requestId === requestId
              ? {
                  ...part,
                  status: localStatus,
                  remoteStatus: remote.status,
                  pollIntervalMs,
                  nextPollAt,
                  errorMessage: null
                }
              : part
          )
        }
        tx.update(batchSessionMessageTable)
          .set({ data: next, updatedAt: submittedAt })
          .where(eq(batchSessionMessageTable.id, msgMessage.id))
          .run()
      }
      return tx
        .update(batchRequestTable)
        .set({
          status: localStatus,
          remoteBatchId: remote.id,
          remoteStatus: remote.status,
          inputFileId: remote.inputFileId ?? uploadedFileId,
          outputFileId: remote.outputFileId ?? null,
          errorFileId: remote.errorFileId ?? null,
          requestCounts: counts,
          nextPollAt: Date.parse(nextPollAt),
          submittedAt,
          expiresAt,
          updatedAt: submittedAt
        })
        .where(eq(batchRequestTable.id, requestId))
        .returning()
        .get()
    })

    notifyDataApiDataChange([
      { endpoint: '/batch-requests', kind: 'projection', entityIds: [requestId] },
      { endpoint: '/batch-sessions/:id/messages', kind: 'projection', entityIds: [row.assistantMessageId ?? ''] }
    ])
    broadcastBatchEvent('batch.request.updated', { request: batchRequestRowToEntity(updated) })
    if (row.assistantMessageId) {
      const [messageRow] = this.db
        .select()
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.id, row.assistantMessageId))
        .limit(1)
        .all()
      if (messageRow)
        broadcastBatchEvent('batch.message.updated', { message: batchSessionMessageRowToEntity(messageRow) })
    }
    batchRequestService.scheduleNextPoll(requestId)
    logger.info('Submitted batch request', { requestId, sessionId, providerId: provider.id, remoteBatchId: remote.id })
    return batchRequestRowToEntity(updated)
  }

  private getRowFresh(requestId: string): BatchRequestRow {
    const [row] = this.db.select().from(batchRequestTable).where(eq(batchRequestTable.id, requestId)).limit(1).all()
    if (!row) throw DataApiErrorFactory.notFound('BatchRequest', requestId)
    return row
  }

  estimateContext(sessionId: string, currentUserMessageId?: string) {
    return this.compaction.estimateContext(sessionId, currentUserMessageId)
  }
}

export const batchSubmitService = new BatchSubmitService()
