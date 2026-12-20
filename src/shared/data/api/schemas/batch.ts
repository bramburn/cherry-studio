/**
 * Batch conversation runtime DataApi schema definitions.
 */

import * as z from 'zod'

import type { BatchRequestSchema, BatchSessionSchema } from '../../types/batch'
import {
  BATCH_DEFAULT_ENDPOINT,
  BATCH_DEFAULT_POLL_INTERVAL_MS,
  BATCH_POLL_MAX_INTERVAL_MS,
  BATCH_POLL_MIN_INTERVAL_MS,
  BatchCompactionSettingsSchema,
  BatchMessageDataSchema,
  BatchMessagePartSchema,
  BatchRequestFileSchema,
  BatchRequestStatusSchema,
  BatchSessionMessageFileRefSchema,
  BatchSessionMessageSchema,
  BatchSessionSettingsSchema,
  type BatchRequest,
  type BatchRequestFile,
  type BatchSession,
  type BatchSessionMessage
} from '../../types/batch'
import type { OrderEndpoints } from './_endpointHelpers'

export const BatchEndpointSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => value.startsWith('/'), { message: 'Endpoint must start with /' })

export const BatchSessionNameSchema = z.string().trim().min(1).max(255)

const positiveOptionalModel = z.string().trim().min(1)

export const CreateBatchSessionSchema = z.strictObject({
  id: z.string().min(1).optional(),
  name: BatchSessionNameSchema.optional(),
  description: z.string().optional(),
  batchProviderId: z.string().min(1),
  model: z.string().nullable().optional(),
  modelId: positiveOptionalModel.nullable().optional(),
  endpoint: BatchEndpointSchema.optional(),
  settings: BatchSessionSettingsSchema.optional(),
  compaction: BatchCompactionSettingsSchema.optional()
})
export type CreateBatchSessionDto = z.infer<typeof CreateBatchSessionSchema>

export const UpdateBatchSessionSchema = z.strictObject({
  name: BatchSessionNameSchema.optional(),
  isNameManuallyEdited: z.boolean().optional(),
  description: z.string().optional(),
  batchProviderId: z.string().min(1).optional(),
  model: z.string().nullable().optional(),
  modelId: positiveOptionalModel.nullable().optional(),
  endpoint: BatchEndpointSchema.optional(),
  settings: BatchSessionSettingsSchema.optional(),
  compaction: BatchCompactionSettingsSchema.optional()
})
export type UpdateBatchSessionDto = z.infer<typeof UpdateBatchSessionSchema>

export const ListBatchSessionsQuerySchema = z.strictObject({
  providerId: z.string().min(1).optional(),
  enabled: z.boolean().optional()
})
export type ListBatchSessionsQuery = z.infer<typeof ListBatchSessionsQuerySchema>

export const ListBatchSessionMessagesQuerySchema = z.strictObject({
  before: z.string().min(1).optional(),
  after: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(200).optional()
})
export type ListBatchSessionMessagesQuery = z.infer<typeof ListBatchSessionMessagesQuerySchema>

export const CreateBatchSessionMessageSchema = z.strictObject({
  id: z.string().min(1).optional(),
  parts: z.array(BatchMessagePartSchema).min(1),
  fileEntryIds: z.array(z.uuid()).optional()
})
export type CreateBatchSessionMessageDto = z.infer<typeof CreateBatchSessionMessageSchema>

export const UpdateBatchSessionMessageSchema = z.strictObject({
  parts: z.array(BatchMessagePartSchema).min(1)
})
export type UpdateBatchSessionMessageDto = z.infer<typeof UpdateBatchSessionMessageSchema>

export const AttachBatchSessionMessageFileSchema = z.strictObject({
  fileEntryId: z.uuid()
})
export type AttachBatchSessionMessageFileDto = z.infer<typeof AttachBatchSessionMessageFileSchema>

export const ListBatchRequestsQuerySchema = z.strictObject({
  sessionId: z.string().min(1).optional(),
  status: BatchRequestStatusSchema.optional(),
  due: z.boolean().optional()
})
export type ListBatchRequestsQuery = z.infer<typeof ListBatchRequestsQuerySchema>

export const UpdateBatchRequestSchema = z.strictObject({
  pollIntervalMs: z.number().int().min(BATCH_POLL_MIN_INTERVAL_MS).max(BATCH_POLL_MAX_INTERVAL_MS).optional()
})
export type UpdateBatchRequestDto = z.infer<typeof UpdateBatchRequestSchema>

export const BatchSessionMessagePageSchema = z.strictObject({
  messages: z.array(BatchSessionMessageSchema)
})
export type BatchSessionMessagePage = z.infer<typeof BatchSessionMessagePageSchema>

export { BatchMessageDataSchema, BatchRequestFileSchema, BatchSessionMessageFileRefSchema }
export const DEFAULT_BATCH_ENDPOINT = BATCH_DEFAULT_ENDPOINT
export const DEFAULT_BATCH_POLL_INTERVAL_MS = BATCH_DEFAULT_POLL_INTERVAL_MS

export type BatchSchemas = {
  '/batch-sessions': {
    GET: { query?: ListBatchSessionsQuery; response: z.infer<typeof BatchSessionSchema>[] }
    POST: { body: CreateBatchSessionDto; response: z.infer<typeof BatchSessionSchema> }
  }
  '/batch-sessions/:id': {
    GET: { params: { id: string }; response: z.infer<typeof BatchSessionSchema> }
    PATCH: { params: { id: string }; body: UpdateBatchSessionDto; response: z.infer<typeof BatchSessionSchema> }
    DELETE: { params: { id: string }; response: void }
  }
  '/batch-sessions/:id/messages': {
    GET: {
      params: { id: string }
      query?: ListBatchSessionMessagesQuery
      response: z.infer<typeof BatchSessionMessageSchema>[]
    }
    POST: {
      params: { id: string }
      body: CreateBatchSessionMessageDto
      response: z.infer<typeof BatchSessionMessageSchema>
    }
  }
  '/batch-sessions/:id/messages/:messageId': {
    PATCH: {
      params: { id: string; messageId: string }
      body: UpdateBatchSessionMessageDto
      response: z.infer<typeof BatchSessionMessageSchema>
    }
    DELETE: { params: { id: string; messageId: string }; response: void }
  }
  '/batch-sessions/:id/messages/:messageId/files': {
    POST: {
      params: { id: string; messageId: string }
      body: AttachBatchSessionMessageFileDto
      response: z.infer<typeof BatchSessionMessageSchema>
    }
    DELETE: {
      params: { id: string; messageId: string }
      body: AttachBatchSessionMessageFileDto
      response: z.infer<typeof BatchSessionMessageSchema>
    }
  }
  '/batch-requests': {
    GET: { query?: ListBatchRequestsQuery; response: z.infer<typeof BatchRequestSchema>[] }
  }
  '/batch-requests/:id': {
    GET: { params: { id: string }; response: z.infer<typeof BatchRequestSchema> }
    PATCH: { params: { id: string }; body: UpdateBatchRequestDto; response: z.infer<typeof BatchRequestSchema> }
  }
  '/batch-requests/:id/files': {
    GET: { params: { id: string }; response: z.infer<typeof BatchRequestFileSchema>[] }
  }
} & OrderEndpoints<'/batch-sessions'>

export type { BatchRequest, BatchRequestFile, BatchSession, BatchSessionMessage }
