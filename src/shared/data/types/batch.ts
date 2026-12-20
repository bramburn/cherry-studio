/**
 * Batch conversation runtime domain types.
 *
 * Batch turns are asynchronous: the user message and assistant placeholder are
 * persisted locally, an OpenAI-compatible Batch API request is submitted, and a
 * durable poller settles the placeholder once the remote batch finishes. Usage
 * for a batch turn lives on `batch_session_message.stats`; only compaction uses
 * the normal one-shot AI pipeline and its `ai_usage_record` rows.
 */

import * as z from 'zod'

import type { MessageStats } from './message'
import { MessageStatsSchema } from './message'

// ============================================================================
// Constants
// ============================================================================

export const BATCH_MESSAGE_ROLES = ['user', 'assistant', 'system'] as const
export const BatchMessageRoleSchema = z.enum(BATCH_MESSAGE_ROLES)
export type BatchMessageRole = z.infer<typeof BatchMessageRoleSchema>

export const BATCH_MESSAGE_STATUSES = ['pending', 'success', 'error', 'paused'] as const
export const BatchMessageStatusSchema = z.enum(BATCH_MESSAGE_STATUSES)
export type BatchMessageStatus = z.infer<typeof BatchMessageStatusSchema>

export const BATCH_REQUEST_STATUSES = [
  'draft',
  'uploading',
  'submitting',
  'validating',
  'in_progress',
  'finalizing',
  'downloading',
  'completed',
  'failed',
  'expired',
  'cancelling',
  'cancelled'
] as const
export const BatchRequestStatusSchema = z.enum(BATCH_REQUEST_STATUSES)
export type BatchRequestStatus = z.infer<typeof BatchRequestStatusSchema>

export const TERMINAL_BATCH_REQUEST_STATUSES = [
  'completed',
  'failed',
  'expired',
  'cancelled'
] as const satisfies readonly BatchRequestStatus[]
export type TerminalBatchRequestStatus = (typeof TERMINAL_BATCH_REQUEST_STATUSES)[number]

export function isTerminalBatchRequestStatus(status: BatchRequestStatus): status is TerminalBatchRequestStatus {
  return (TERMINAL_BATCH_REQUEST_STATUSES as readonly BatchRequestStatus[]).includes(status)
}

export const BATCH_REQUEST_FILE_ROLES = ['input', 'output', 'error'] as const
export const BatchRequestFileRoleSchema = z.enum(BATCH_REQUEST_FILE_ROLES)
export type BatchRequestFileRole = z.infer<typeof BatchRequestFileRoleSchema>

export const BATCH_SESSION_MESSAGE_FILE_REF_ROLES = ['attachment'] as const

export const BATCH_POLL_MIN_INTERVAL_MS = 15_000
export const BATCH_POLL_MAX_INTERVAL_MS = 24 * 60 * 60 * 1000
export const BATCH_DEFAULT_POLL_INTERVAL_MS = 60_000
export const BATCH_POLL_BACKOFF_BASE_MS = 15_000
export const BATCH_POLL_BACKOFF_MAX_MS = 5 * 60 * 1000

export const BATCH_DEFAULT_COMPLETION_WINDOW = '24h' as const
export const BATCH_DEFAULT_ENDPOINT = '/v1/chat/completions' as const

/** Conservative placeholder token estimate used only when a file yields no text. */
export const BATCH_ESTIMATED_TOKENS_PER_IMAGE = 2_000

export const BATCH_COMPACTION_DEFAULTS = {
  enabled: true,
  threshold: 0.8,
  keepRecentTurns: 2
} as const

// ============================================================================
// Session settings
// ============================================================================

export const BatchSessionSettingsSchema = z
  .object({
    systemPrompt: z.string().optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().positive().optional()
  })
  .catchall(z.unknown())
export type BatchSessionSettings = z.infer<typeof BatchSessionSettingsSchema>

export const BatchCompactionSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    threshold: z.number().min(0).max(1).optional(),
    keepRecentTurns: z.number().int().nonnegative().optional(),
    quickModelId: z.string().optional(),
    maxTokens: z.number().int().positive().optional()
  })
  .catchall(z.unknown())
export type BatchCompactionSettings = z.infer<typeof BatchCompactionSettingsSchema>

export const BATCH_QUICK_MODEL_SETTING_KEY = 'feature.quick_assistant.model_id' as const

// ============================================================================
// Message parts
// ============================================================================

export const BatchTextPartSchema = z.strictObject({
  type: z.literal('text'),
  text: z.string()
})
export type BatchTextPart = z.infer<typeof BatchTextPartSchema>

export const BatchFilePartSchema = z.strictObject({
  type: z.literal('file'),
  fileEntryId: z.uuid(),
  filename: z.string().min(1),
  mediaType: z.string().optional()
})
export type BatchFilePart = z.infer<typeof BatchFilePartSchema>

export const BatchImagePartSchema = z.strictObject({
  type: z.literal('image'),
  fileEntryId: z.uuid(),
  filename: z.string().min(1),
  mediaType: z.string().min(1)
})
export type BatchImagePart = z.infer<typeof BatchImagePartSchema>

export const BatchStatusPartSchema = z.strictObject({
  type: z.literal('batch-status'),
  requestId: z.string().min(1),
  status: BatchRequestStatusSchema,
  remoteStatus: z.string().nullable().optional(),
  pollIntervalMs: z.number().int().positive(),
  nextPollAt: z.iso.datetime().nullable().optional(),
  errorMessage: z.string().nullable().optional()
})
export type BatchStatusPart = z.infer<typeof BatchStatusPartSchema>

export const BatchResultPartSchema = z.strictObject({
  type: z.literal('batch-result'),
  requestId: z.string().min(1),
  status: BatchRequestStatusSchema,
  content: z.string().optional(),
  errorMessage: z.string().nullable().optional()
})
export type BatchResultPart = z.infer<typeof BatchResultPartSchema>

export const BatchCompactionPartSchema = z.strictObject({
  type: z.literal('compaction'),
  summary: z.string(),
  coveredThroughTurnIndex: z.number().int().optional()
})
export type BatchCompactionPart = z.infer<typeof BatchCompactionPartSchema>

export const BatchMessagePartSchema = z.discriminatedUnion('type', [
  BatchTextPartSchema,
  BatchFilePartSchema,
  BatchImagePartSchema,
  BatchStatusPartSchema,
  BatchResultPartSchema,
  BatchCompactionPartSchema
])
export type BatchMessagePart = z.infer<typeof BatchMessagePartSchema>

export const BatchMessageDataSchema = z.strictObject({
  parts: z.array(BatchMessagePartSchema)
})
export type BatchMessageData = z.infer<typeof BatchMessageDataSchema>

/** Stats stored on a batch assistant message — projected from the remote batch result, not ai_usage_record. */
export const BatchMessageStatsSchema = MessageStatsSchema.pick({
  inputTokens: true,
  outputTokens: true,
  totalTokens: true
})
export type BatchMessageStats = z.infer<typeof BatchMessageStatsSchema>

// ============================================================================
// Batch API result item
// ============================================================================

export const BatchResultUsageSchema = z
  .object({
    input_tokens: z.number().int().nullable().optional(),
    output_tokens: z.number().int().nullable().optional(),
    total_tokens: z.number().int().nullable().optional()
  })
  .catchall(z.unknown())
export type BatchResultUsage = z.infer<typeof BatchResultUsageSchema>

export const BatchResultItemSchema = z
  .object({
    id: z.string().optional(),
    custom_id: z.string().min(1),
    response: z
      .object({
        status_code: z.number().int(),
        request_id: z.string().optional(),
        body: z.unknown()
      })
      .nullable()
      .optional(),
    error: z
      .object({
        code: z.string().nullable().optional(),
        message: z.string().nullable().optional()
      })
      .nullable()
      .optional(),
    usage: BatchResultUsageSchema.nullable().optional()
  })
  .catchall(z.unknown())
export type BatchResultItem = z.infer<typeof BatchResultItemSchema>

export const BatchResultLineSchema = BatchResultItemSchema
export type BatchResultLine = z.infer<typeof BatchResultLineSchema>

export const BatchRequestCountsSchema = z
  .object({
    total: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative()
  })
  .catchall(z.unknown())
export type BatchRequestCounts = z.infer<typeof BatchRequestCountsSchema>

export const BatchRequestUsageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative().optional(),
    output_tokens: z.number().int().nonnegative().optional(),
    total_tokens: z.number().int().nonnegative().optional()
  })
  .catchall(z.unknown())
export type BatchRequestUsage = z.infer<typeof BatchRequestUsageSchema>

// ============================================================================
// Entity schemas (API uses ISO timestamps)
// ============================================================================

export const BatchSessionSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  isNameManuallyEdited: z.boolean(),
  description: z.string(),
  batchProviderId: z.string().min(1),
  model: z.string().nullable(),
  modelId: z.string().nullable(),
  endpoint: z.string().min(1),
  settings: BatchSessionSettingsSchema,
  compaction: BatchCompactionSettingsSchema,
  orderKey: z.string(),
  lastActivityAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})
export type BatchSession = z.infer<typeof BatchSessionSchema>

export const BatchSessionMessageSchema = z.strictObject({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  turnIndex: z.number().int(),
  role: BatchMessageRoleSchema,
  data: BatchMessageDataSchema,
  searchableText: z.string(),
  status: BatchMessageStatusSchema,
  requestId: z.string().nullable().optional(),
  modelId: z.string().nullable().optional(),
  modelLabel: z.string().nullable().optional(),
  stats: BatchMessageStatsSchema.nullable().optional(),
  compactionSummary: z.string().nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})
export type BatchSessionMessage = z.infer<typeof BatchSessionMessageSchema>

export const BatchRequestErrorSchema = z
  .object({
    code: z.string().optional(),
    message: z.string(),
    category: z.string().optional(),
    retryable: z.boolean().optional(),
    httpStatus: z.number().int().optional(),
    responseBody: z.string().optional()
  })
  .strict()
export type BatchRequestError = z.infer<typeof BatchRequestErrorSchema>

export const BatchRequestSchema = z.strictObject({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().nullable(),
  batchProviderId: z.string().min(1),
  transport: z.string().min(1),
  remoteBatchId: z.string().nullable(),
  status: BatchRequestStatusSchema,
  remoteStatus: z.string().nullable(),
  endpoint: z.string().min(1),
  completionWindow: z.string().min(1),
  pollIntervalMs: z.number().int().positive(),
  nextPollAt: z.iso.datetime().nullable(),
  lastPolledAt: z.iso.datetime().nullable(),
  pollAttempts: z.number().int().nonnegative(),
  inputFileId: z.string().nullable(),
  outputFileId: z.string().nullable(),
  errorFileId: z.string().nullable(),
  requestCounts: BatchRequestCountsSchema.nullable(),
  usage: BatchRequestUsageSchema.nullable(),
  error: BatchRequestErrorSchema.nullable(),
  idempotencyKey: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  submittedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  cancelRequested: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})
export type BatchRequest = z.infer<typeof BatchRequestSchema>

export const BatchRequestFileSchema = z.strictObject({
  id: z.string().min(1),
  requestId: z.string().min(1),
  fileEntryId: z.uuid(),
  role: BatchRequestFileRoleSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})
export type BatchRequestFile = z.infer<typeof BatchRequestFileSchema>

export const BatchSessionMessageFileRefSchema = z.strictObject({
  id: z.string().min(1),
  fileEntryId: z.uuid(),
  sourceId: z.string().min(1),
  role: z.literal('attachment'),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})
export type BatchSessionMessageFileRef = z.infer<typeof BatchSessionMessageFileRefSchema>

// ============================================================================
// Helpers
// ============================================================================

export function deriveSearchableText(data: BatchMessageData): string {
  return data.parts
    .filter((part): part is BatchTextPart => part.type === 'text')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join('\n\n')
}

export function normalizeBatchCompactionSettings(
  settings: BatchCompactionSettings | null | undefined
): Required<Pick<BatchCompactionSettings, 'enabled' | 'threshold' | 'keepRecentTurns'>> & BatchCompactionSettings {
  return {
    ...settings,
    enabled: settings?.enabled ?? BATCH_COMPACTION_DEFAULTS.enabled,
    threshold: settings?.threshold ?? BATCH_COMPACTION_DEFAULTS.threshold,
    keepRecentTurns: settings?.keepRecentTurns ?? BATCH_COMPACTION_DEFAULTS.keepRecentTurns
  }
}

export type { MessageStats }
