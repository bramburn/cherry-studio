import { asc, eq } from 'drizzle-orm'

import { application } from '@application'
import { batchRequestTable, batchSessionMessageTable } from '@data/db/schemas/batch'
import type { BatchRequestRow, BatchSessionMessageRow } from '@data/db/schemas/batch'
import { batchSessionService, batchSessionRowToEntity } from '@data/services/BatchSessionService'
import { modelService } from '@data/services/ModelService'
import {
  BatchMessageDataSchema,
  type BatchCompactionPart,
  type BatchSession,
  type BatchSessionMessage
} from '@shared/data/types/batch'
import type { Model } from '@shared/data/types/model'
import { parseUniqueModelId, UniqueModelIdSchema } from '@shared/data/types/model'

import { materializeUserMessage, resultContentFromData, type BatchChatMessage } from './BatchAttachmentMaterializer'

export interface SuccessfulBatchPair {
  user: BatchSessionMessage
  assistant: BatchSessionMessage
  request: BatchRequestRow
}

export interface BatchCompactionState {
  summary: string
  coveredThroughTurnIndex: number | null
  row: BatchSessionMessageRow
}

export function resolveModelFromUniqueId(uniqueModelId: string | null | undefined): Model | null {
  if (!uniqueModelId) return null
  const parsed = UniqueModelIdSchema.safeParse(uniqueModelId)
  if (!parsed.success) return null
  try {
    const { providerId, modelId } = parseUniqueModelId(parsed.data)
    return modelService.getByKey(providerId, modelId)
  } catch {
    return null
  }
}

export function resolveSessionModel(session: Pick<BatchSession, 'model' | 'modelId'>): Model | null {
  return resolveModelFromUniqueId(session.model)
}

function storedData(row: BatchSessionMessageRow) {
  return BatchMessageDataSchema.parse(row.data)
}

function toMessage(row: BatchSessionMessageRow): BatchSessionMessage {
  const data = storedData(row)
  return {
    id: row.id,
    sessionId: row.sessionId,
    turnIndex: row.turnIndex,
    role: row.role,
    data,
    searchableText: row.searchableText,
    status: row.status,
    requestId: row.requestId,
    modelId: row.modelId,
    modelLabel: row.modelLabel,
    stats: row.stats ?? null,
    compactionSummary: row.compactionSummary,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString()
  }
}

export class BatchHistoryBuilder {
  private get db() {
    return application.get('DbService').getDb()
  }

  private loadMessages(sessionId: string): BatchSessionMessageRow[] {
    return this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.sessionId, sessionId))
      .orderBy(
        asc(batchSessionMessageTable.turnIndex),
        asc(batchSessionMessageTable.createdAt),
        asc(batchSessionMessageTable.id)
      )
      .all()
  }

  async listSuccessfulPairs(sessionId: string): Promise<SuccessfulBatchPair[]> {
    const rows = this.loadMessages(sessionId)
    const requests = this.db.select().from(batchRequestTable).where(eq(batchRequestTable.sessionId, sessionId)).all()
    const requestsById = new Map(requests.map((request) => [request.id, request]))
    const messagesById = new Map(rows.map((row) => [row.id, row]))

    const pairs: SuccessfulBatchPair[] = []
    const seenRequests = new Set<string>()
    for (const row of rows) {
      if (row.role !== 'assistant' || row.status !== 'success' || !row.requestId) continue
      if (seenRequests.has(row.requestId)) continue
      const request = requestsById.get(row.requestId)
      if (!request) continue
      if (request.assistantMessageId && request.assistantMessageId !== row.id) continue
      const userRow = messagesById.get(request.userMessageId)
      if (!userRow || userRow.role !== 'user') continue
      seenRequests.add(row.requestId)
      pairs.push({ user: toMessage(userRow), assistant: toMessage(row), request })
    }
    pairs.sort((a, b) => a.user.turnIndex - b.user.turnIndex)
    return pairs
  }

  findNewestCompaction(sessionId: string): BatchCompactionState | null {
    const rows = this.loadMessages(sessionId)
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]
      if (row.role !== 'system') continue
      const data = storedData(row)
      const part = [...data.parts]
        .reverse()
        .find((candidate): candidate is BatchCompactionPart => candidate.type === 'compaction')
      const summary = part?.summary ?? row.compactionSummary
      if (!summary) continue
      let coveredThroughTurnIndex = part?.coveredThroughTurnIndex ?? null
      if (coveredThroughTurnIndex == null) {
        const earlierTurns = rows
          .filter((candidate) => candidate.role !== 'system' && candidate.createdAt <= row.createdAt)
          .map((candidate) => candidate.turnIndex)
        coveredThroughTurnIndex = earlierTurns.length ? Math.max(...earlierTurns) : null
      }
      return { summary, coveredThroughTurnIndex, row }
    }
    return null
  }

  async buildHistory(
    sessionId: string,
    opts: {
      model?: Model | null
      excludeMessageIds?: Iterable<string>
      includeCurrentUserMessageId?: string | null
    } = {}
  ): Promise<BatchChatMessage[]> {
    const session = batchSessionService.get(sessionId)
    const model = opts.model !== undefined ? opts.model : resolveSessionModel(session)
    const excluded = new Set(opts.excludeMessageIds ?? [])
    const pairs = await this.listSuccessfulPairs(sessionId)
    const compaction = this.findNewestCompaction(sessionId)

    const result: BatchChatMessage[] = []
    if (session.settings.systemPrompt?.trim()) {
      result.push({ role: 'system', content: session.settings.systemPrompt.trim() })
    }
    if (compaction) {
      result.push({
        role: 'system',
        content: `Conversation summary of earlier turns:\n${compaction.summary}`
      })
    }

    for (const pair of pairs) {
      if (excluded.has(pair.user.id) || excluded.has(pair.assistant.id)) continue
      if (
        compaction?.coveredThroughTurnIndex != null &&
        (pair.assistant.turnIndex <= compaction.coveredThroughTurnIndex ||
          pair.user.turnIndex <= compaction.coveredThroughTurnIndex)
      ) {
        continue
      }
      result.push(await materializeUserMessage(pair.user.data, model))
      const content = resultContentFromData(pair.assistant.data)
      result.push({ role: 'assistant', content })
    }

    if (opts.includeCurrentUserMessageId) {
      const [current] = this.db
        .select()
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.id, opts.includeCurrentUserMessageId))
        .limit(1)
        .all()
      if (current && current.sessionId === sessionId && current.role === 'user') {
        result.push(await materializeUserMessage(toMessage(current).data, model))
      }
    }

    return result
  }

  async buildForCurrentTurn(
    sessionId: string,
    currentUserMessageId: string,
    opts: { model?: Model | null; excludeMessageIds?: Iterable<string> } = {}
  ): Promise<BatchChatMessage[]> {
    const session = batchSessionRowToEntity(batchSessionService.getRow(sessionId))
    const model = opts.model !== undefined ? opts.model : resolveSessionModel(session)
    const messages = await this.listSuccessfulPairs(sessionId)
    const exclude = new Set(opts.excludeMessageIds ?? [])
    for (const pair of messages) {
      if (pair.user.id === currentUserMessageId) {
        exclude.add(pair.user.id)
        exclude.add(pair.assistant.id)
      }
    }
    return this.buildHistory(sessionId, {
      model,
      excludeMessageIds: exclude,
      includeCurrentUserMessageId: currentUserMessageId
    })
  }
}

export const batchHistoryBuilder = new BatchHistoryBuilder()
