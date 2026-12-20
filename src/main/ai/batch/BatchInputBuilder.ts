import { batchSessionService } from '@data/services/BatchSessionService'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { BatchSession } from '@shared/data/types/batch'
import { parseUniqueModelId, UniqueModelIdSchema } from '@shared/data/types/model'

import type { BatchChatMessage } from './BatchAttachmentMaterializer'
import { batchHistoryBuilder, resolveSessionModel } from './BatchHistoryBuilder'

export interface BatchJsonlRequestLine {
  custom_id: string
  method: 'POST'
  url: string
  body: {
    model: string
    messages: BatchChatMessage[]
    stream: false
    temperature?: number
    max_tokens?: number
  }
}

export interface BuiltBatchInput {
  requestLine: BatchJsonlRequestLine
  jsonl: string
}

export function resolveRequestModelId(session: BatchSession): string {
  if (session.model) {
    const parsed = UniqueModelIdSchema.safeParse(session.model)
    if (parsed.success) return parseUniqueModelId(parsed.data).modelId
  }
  if (session.modelId?.trim()) return session.modelId.trim()
  throw DataApiErrorFactory.validation({ model: ['A model is required before submitting a batch turn'] })
}

export function buildBatchRequestLine(params: {
  requestId: string
  session: BatchSession
  messages: BatchChatMessage[]
}): BatchJsonlRequestLine {
  const { requestId, session, messages } = params
  const body: BatchJsonlRequestLine['body'] = {
    model: resolveRequestModelId(session),
    messages,
    stream: false
  }
  if (session.settings.temperature != null) body.temperature = session.settings.temperature
  if (session.settings.maxOutputTokens != null) body.max_tokens = session.settings.maxOutputTokens
  return {
    custom_id: requestId,
    method: 'POST',
    url: session.endpoint,
    body
  }
}

export function serializeBatchJsonl(lines: BatchJsonlRequestLine[]): string {
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n'
}

export class BatchInputBuilder {
  async build(params: { sessionId: string; userMessageId: string; requestId: string }): Promise<BuiltBatchInput> {
    const session = batchSessionService.get(params.sessionId)
    const model = resolveSessionModel(session)
    const messages = await batchHistoryBuilder.buildForCurrentTurn(params.sessionId, params.userMessageId, { model })
    const requestLine = buildBatchRequestLine({ requestId: params.requestId, session, messages })
    return { requestLine, jsonl: serializeBatchJsonl([requestLine]) }
  }
}

export const batchInputBuilder = new BatchInputBuilder()
