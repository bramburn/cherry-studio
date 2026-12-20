import * as z from 'zod'

import type { BatchSessionMessageSchema, BatchSessionSchema } from '@shared/data/types/batch'
import {
  BATCH_POLL_MAX_INTERVAL_MS,
  BATCH_POLL_MIN_INTERVAL_MS,
  BatchRequestFileRoleSchema,
  BatchRequestSchema
} from '@shared/data/types/batch'

import { defineRoute } from '../define'

export const BatchCompactionResultSchema = z.strictObject({
  compacted: z.boolean(),
  reason: z.string().optional(),
  summary: z.string().optional(),
  messageId: z.string().optional(),
  coveredThroughTurnIndex: z.number().int().optional()
})

export const BatchContextEstimateSchema = z.strictObject({
  estimatedTokens: z.number().int().nonnegative(),
  contextWindow: z.number().int().nullable(),
  threshold: z.number(),
  shouldCompact: z.boolean(),
  messageCount: z.number().int().nonnegative()
})

export const BatchArtifactSchema = z.strictObject({
  fileEntryId: z.uuid(),
  role: BatchRequestFileRoleSchema,
  name: z.string(),
  ext: z.string().nullable(),
  path: z.string()
})

export const batchRequestSchemas = {
  'batch.submit': defineRoute({
    input: z.strictObject({
      sessionId: z.string().min(1),
      userMessageId: z.string().min(1),
      forceCompaction: z.boolean().optional()
    }),
    output: BatchRequestSchema
  }),
  'batch.poll_now': defineRoute({
    input: z.strictObject({ requestId: z.string().min(1) }),
    output: BatchRequestSchema
  }),
  'batch.set_poll_interval': defineRoute({
    input: z.strictObject({
      requestId: z.string().min(1),
      pollIntervalMs: z.number().int().min(BATCH_POLL_MIN_INTERVAL_MS).max(BATCH_POLL_MAX_INTERVAL_MS)
    }),
    output: BatchRequestSchema
  }),
  'batch.cancel': defineRoute({
    input: z.strictObject({ requestId: z.string().min(1) }),
    output: BatchRequestSchema
  }),
  'batch.resume_polling': defineRoute({
    input: z.strictObject({ requestId: z.string().min(1) }),
    output: BatchRequestSchema
  }),
  'batch.compact': defineRoute({
    input: z.strictObject({ sessionId: z.string().min(1), force: z.boolean().optional() }),
    output: BatchCompactionResultSchema
  }),
  'batch.download_artifact': defineRoute({
    input: z.strictObject({
      requestId: z.string().min(1),
      role: BatchRequestFileRoleSchema.optional()
    }),
    output: BatchArtifactSchema
  }),
  'batch.estimate_context': defineRoute({
    input: z.strictObject({ sessionId: z.string().min(1), userMessageId: z.string().min(1).optional() }),
    output: BatchContextEstimateSchema
  })
} as const

export type BatchRequestSchemas = typeof batchRequestSchemas

export type BatchEventSchemas = {
  'batch.request.updated': { request: z.infer<typeof BatchRequestSchema> }
  'batch.session.updated': { session: z.infer<typeof BatchSessionSchema> }
  'batch.message.updated': { message: z.infer<typeof BatchSessionMessageSchema> }
  'batch.message.removed': { sessionId: string; messageId: string }
}
