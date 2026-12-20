/**
 * Public runtime bridge between the data-layer batch services and the AI batch modules.
 *
 * Data services may not import `src/main/ai` directly; they consume this curated
 * barrel instead. AI modules keep their original paths so callers and tests can
 * import them directly or mock them without reaching into data internals.
 */

export {
  estimateChatMessageTokens,
  materializeParts,
  materializeUserMessage,
  resultContentFromData
} from '@main/ai/batch/BatchAttachmentMaterializer'
export type { BatchChatContentPart, BatchChatMessage } from '@main/ai/batch/BatchAttachmentMaterializer'

export { batchCompactionService, BatchCompactionService } from '@main/ai/batch/BatchCompactionService'
export type { BatchCompactionResult, BatchContextEstimate } from '@main/ai/batch/BatchCompactionService'

export {
  batchHistoryBuilder,
  BatchHistoryBuilder,
  resolveModelFromUniqueId,
  resolveSessionModel
} from '@main/ai/batch/BatchHistoryBuilder'
export type { BatchCompactionState, SuccessfulBatchPair } from '@main/ai/batch/BatchHistoryBuilder'

export {
  batchInputBuilder,
  BatchInputBuilder,
  buildBatchRequestLine,
  resolveRequestModelId,
  serializeBatchJsonl
} from '@main/ai/batch/BatchInputBuilder'
export type { BatchJsonlRequestLine, BuiltBatchInput } from '@main/ai/batch/BatchInputBuilder'

export {
  BatchOutputParseError,
  extractBatchResultFromJsonl,
  parseBatchOutputJsonl,
  parseBatchOutputLine,
  parseBatchResult,
  toBatchMessageStats
} from '@main/ai/batch/BatchOutputParser'
export type { ParsedBatchResult, ParsedBatchUsage } from '@main/ai/batch/BatchOutputParser'

export { broadcastBatchEvent } from '@main/ai/batch/batchEvents'

export { BatchPollService } from '@main/ai/batch/BatchPollService'

export { getBatchTransport, openaiBatchTransport } from '@main/ai/batch/transports/registry'
export { mapRemoteStatus, mapTelemetryStatus, remoteBatchToModel } from '@main/ai/batch/transports/openaiBatchTransport'
export { BatchTransportError } from '@main/ai/batch/transports/types'
export type {
  BatchTransport,
  BatchTransportContext,
  CreateBatchInput,
  DownloadFileResult,
  RemoteBatch,
  UploadInputFileInput,
  UploadInputFileResult
} from '@main/ai/batch/transports/types'
