import { eq } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'

import { application } from '@application'
import { notifyDataApiDataChange } from '@data/dataApiDataChange'
import { batchSessionMessageTable, batchSessionTable } from '@data/db/schemas/batch'
import { batchSessionMessageRowToEntity, batchSessionService } from '@data/services/BatchSessionService'
import { loggerService } from '@logger'
import { broadcastBatchEvent } from '@main/ai/batch/batchEvents'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import {
  BATCH_QUICK_MODEL_SETTING_KEY,
  deriveSearchableText,
  normalizeBatchCompactionSettings,
  type BatchCompactionPart,
  type BatchSessionMessage
} from '@shared/data/types/batch'
import { UniqueModelIdSchema, type UniqueModelId } from '@shared/data/types/model'

import { estimateChatMessageTokens } from './BatchAttachmentMaterializer'
import { batchHistoryBuilder, resolveModelFromUniqueId, type SuccessfulBatchPair } from './BatchHistoryBuilder'

const logger = loggerService.withContext('BatchCompactionService')

const COMPACTION_SYSTEM_PROMPT = [
  'You summarize a conversation so later turns can continue without the full transcript.',
  'Preserve user goals, decisions, constraints, important facts, names, numbers, and file names.',
  'Keep the summary concise and factual. Return only the summary.'
].join(' ')

export interface BatchCompactionResult {
  compacted: boolean
  reason?: string
  summary?: string
  messageId?: string
  coveredThroughTurnIndex?: number
}

export interface BatchContextEstimate {
  estimatedTokens: number
  contextWindow: number | null
  threshold: number
  shouldCompact: boolean
  messageCount: number
}

function transcriptForPairs(pairs: SuccessfulBatchPair[], previousSummary?: string): string {
  const lines: string[] = []
  if (previousSummary) lines.push(`Existing summary of earlier turns:\n${previousSummary}\n`)
  for (const pair of pairs) {
    const userText = pair.user.data.parts
      .map((part) => {
        if (part.type === 'text') return part.text
        if (part.type === 'file' || part.type === 'image') return `[Attachment: ${part.filename}]`
        return ''
      })
      .filter(Boolean)
      .join('\n')
    const assistantText = pair.assistant.data.parts
      .map((part) => (part.type === 'batch-result' ? (part.content ?? '') : part.type === 'text' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
    lines.push(`User:\n${userText}\nAssistant:\n${assistantText}\n`)
  }
  return lines.join('\n')
}

export class BatchCompactionService {
  private get db() {
    return application.get('DbService').getDb()
  }

  private resolveUsableModelId(sessionId: string, explicit?: string): UniqueModelId {
    const preferenceService = application.get('PreferenceService')
    const candidates = [
      explicit,
      preferenceService.get(BATCH_QUICK_MODEL_SETTING_KEY),
      preferenceService.get('chat.default_model_id')
    ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)

    for (const candidate of candidates) {
      const parsed = UniqueModelIdSchema.safeParse(candidate)
      if (!parsed.success) continue
      const model = resolveModelFromUniqueId(parsed.data)
      if (model) return parsed.data
    }
    throw DataApiErrorFactory.invalidOperation(
      `compact batch session ${sessionId}`,
      'No usable quick model is configured'
    )
  }

  async compact(sessionId: string, opts: { force?: boolean } = {}): Promise<BatchCompactionResult> {
    const session = batchSessionService.get(sessionId)
    const settings = normalizeBatchCompactionSettings(session.compaction)
    const pairs = await batchHistoryBuilder.listSuccessfulPairs(sessionId)
    const existing = batchHistoryBuilder.findNewestCompaction(sessionId)
    const covered = existing?.coveredThroughTurnIndex ?? -1
    const eligible = pairs.filter((pair) => pair.assistant.turnIndex > covered && pair.user.turnIndex > covered)
    if (eligible.length === 0) {
      return { compacted: false, reason: 'nothing_to_compact' }
    }

    const keepRecent = opts.force ? 0 : settings.keepRecentTurns
    const compactCount = eligible.length - keepRecent
    if (compactCount <= 0) {
      return { compacted: false, reason: keepRecent > 0 ? 'within_recent_turns' : 'nothing_to_compact' }
    }
    const toCompact = eligible.slice(0, compactCount)
    const coveredThroughTurnIndex = toCompact[toCompact.length - 1].assistant.turnIndex

    const modelId = this.resolveUsableModelId(sessionId, settings.quickModelId)
    const transcript = transcriptForPairs(toCompact, existing?.summary)
    const prompt = [
      'Summarize the following conversation history for future turns.',
      'Return only the summary.',
      '',
      transcript
    ].join('\n')

    const { text } = await application.get('AiService').generateText({
      uniqueModelId: modelId,
      utilityTask: true,
      disableTools: true,
      reasoningEffort: 'none',
      conversation: { id: sessionId, topicId: sessionId },
      system: COMPACTION_SYSTEM_PROMPT,
      prompt
    })
    const summary = text.trim()
    if (!summary) throw new Error('Compaction returned an empty summary')

    const now = Date.now()
    const part: BatchCompactionPart = {
      type: 'compaction',
      summary,
      coveredThroughTurnIndex
    }
    const data = { parts: [part] }

    let messageId: string
    application.get('DbService').withWriteTx((tx) => {
      const [existingRow] = tx
        .select()
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.id, existing?.row.id ?? ''))
        .limit(1)
        .all()

      if (existing && existingRow) {
        tx.update(batchSessionMessageTable)
          .set({
            data,
            searchableText: deriveSearchableText(data),
            compactionSummary: summary,
            status: 'success',
            updatedAt: now
          })
          .where(eq(batchSessionMessageTable.id, existingRow.id))
          .run()
        messageId = existingRow.id
      } else {
        messageId = uuidv4()
        const inserted = tx
          .insert(batchSessionMessageTable)
          .values({
            id: messageId,
            sessionId,
            turnIndex: -1,
            role: 'system',
            data,
            searchableText: deriveSearchableText(data),
            status: 'success',
            compactionSummary: summary,
            createdAt: now,
            updatedAt: now
          })
          .returning()
          .get()
        messageId = inserted.id
      }
      tx.update(batchSessionTable).set({ updatedAt: now }).where(eq(batchSessionTable.id, sessionId)).run()
    })

    notifyDataApiDataChange([
      { endpoint: '/batch-sessions/:id/messages', kind: 'membership', entityIds: [messageId!] },
      { endpoint: '/batch-sessions', kind: 'projection', entityIds: [sessionId] }
    ])
    const [compactRow] = this.db
      .select()
      .from(batchSessionMessageTable)
      .where(eq(batchSessionMessageTable.id, messageId!))
      .limit(1)
      .all()
    if (compactRow)
      broadcastBatchEvent('batch.message.updated', { message: batchSessionMessageRowToEntity(compactRow) })
    logger.info('Compacted batch session history', {
      sessionId,
      coveredThroughTurnIndex,
      compactedPairs: toCompact.length
    })
    return { compacted: true, summary, messageId: messageId!, coveredThroughTurnIndex }
  }

  async estimateContext(sessionId: string, currentUserMessageId?: string): Promise<BatchContextEstimate> {
    const session = batchSessionService.get(sessionId)
    let messageId = currentUserMessageId
    if (!messageId) {
      const [latest] = this.db
        .select({ id: batchSessionMessageTable.id })
        .from(batchSessionMessageTable)
        .where(eq(batchSessionMessageTable.sessionId, sessionId))
        .orderBy(batchSessionMessageTable.turnIndex)
        .all()
        .reverse()
      messageId = latest?.id
    }
    const messages = messageId
      ? await batchHistoryBuilder.buildForCurrentTurn(sessionId, messageId, { model: resolveSessionModelFor(session) })
      : await batchHistoryBuilder.buildHistory(sessionId)
    const estimatedTokens = messages.reduce((sum, message) => sum + estimateChatMessageTokens(message), 0)
    const model = resolveSessionModelFor(session)
    const contextWindow = model?.contextWindow ?? null
    const threshold = normalizeBatchCompactionSettings(session.compaction).threshold
    return {
      estimatedTokens,
      contextWindow,
      threshold,
      shouldCompact: contextWindow != null && estimatedTokens >= contextWindow * threshold,
      messageCount: messages.length
    }
  }
}

function resolveSessionModelFor(session: ReturnType<typeof batchSessionService.get>) {
  try {
    return resolveModelFromUniqueId(session.model)
  } catch {
    return null
  }
}

export const batchCompactionService = new BatchCompactionService()

export type { BatchSessionMessage }
