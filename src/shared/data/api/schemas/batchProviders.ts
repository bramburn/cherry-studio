/**
 * Batch Provider API Schema definitions.
 *
 * CRUD + API-key management for OpenAI-compatible Batch API targets.
 * Mirrors `providers.ts` conventions: key sub-resources return the parent
 * entity so the renderer refreshes in one round trip.
 */

import * as z from 'zod'

import type { BatchProvider, BatchProviderSettings } from '../../types/batchProvider'
import { BatchProviderSettingsSchema, BatchProviderTypeSchema } from '../../types/batchProvider'
import type { ApiKeyEntry } from '../../types/provider'
import { ApiKeyEntrySchema } from '../../types/provider'
import type { OrderEndpoints } from './_endpointHelpers'

// ============================================================================
// Field atoms
// ============================================================================

/** Settings accepted while creating a provider: `baseUrl` required, rest optional. */
const BatchProviderSettingsCreateSchema = BatchProviderSettingsSchema

/** RFC 7396 merge patch accepted while updating. Keep default-free (see providers.ts). */
const BatchProviderSettingsMergePatchSchema = z.object({
  baseUrl: BatchProviderSettingsSchema.shape.baseUrl.optional(),
  batchesPath: BatchProviderSettingsSchema.shape.batchesPath.nullable().optional(),
  filesPath: BatchProviderSettingsSchema.shape.filesPath.nullable().optional(),
  defaultCompletionWindow: BatchProviderSettingsSchema.shape.defaultCompletionWindow.nullable().optional(),
  timeout: BatchProviderSettingsSchema.shape.timeout.nullable().optional(),
  pollIntervalMs: BatchProviderSettingsSchema.shape.pollIntervalMs.nullable().optional(),
  extraHeaders: z.record(z.string(), z.string().nullable()).nullable().optional(),
  notes: BatchProviderSettingsSchema.shape.notes.nullable().optional()
})

// ============================================================================
// DTOs
// ============================================================================

export const CreateBatchProviderSchema = z.strictObject({
  /** Optional client-supplied id; generated when omitted. */
  id: z.string().min(1).optional(),
  type: BatchProviderTypeSchema.optional(),
  name: z.string().trim().min(1),
  settings: BatchProviderSettingsCreateSchema,
  apiKeys: z.array(ApiKeyEntrySchema).optional(),
  isEnabled: z.boolean().optional()
})
export type CreateBatchProviderDto = z.infer<typeof CreateBatchProviderSchema>

export const UpdateBatchProviderSchema = z.strictObject({
  name: z.string().trim().min(1).optional(),
  /** RFC 7396 merge patch; `null` removes a stored setting. */
  settings: BatchProviderSettingsMergePatchSchema.optional(),
  apiKeys: z.array(ApiKeyEntrySchema).optional(),
  isEnabled: z.boolean().optional()
  // `type` and `isBuiltin` are immutable: changing the provider kind is a new row.
})
export type UpdateBatchProviderDto = z.infer<typeof UpdateBatchProviderSchema>

export const ListBatchProvidersQuerySchema = z.strictObject({
  enabled: z.boolean().optional()
})
export type ListBatchProvidersQuery = z.infer<typeof ListBatchProvidersQuerySchema>

export const ListBatchProviderApiKeysQuerySchema = z.strictObject({
  /** When `true`, only enabled keys are returned. */
  enabled: z.boolean().optional()
})
export type ListBatchProviderApiKeysQuery = z.infer<typeof ListBatchProviderApiKeysQuerySchema>

export const AddBatchProviderApiKeySchema = z.strictObject({
  key: z.string().trim().min(1),
  label: z.string().optional()
})
export type AddBatchProviderApiKeyDto = z.infer<typeof AddBatchProviderApiKeySchema>

export const ReplaceBatchProviderApiKeysSchema = z.strictObject({
  keys: z.array(ApiKeyEntrySchema)
})
export type ReplaceBatchProviderApiKeysDto = z.infer<typeof ReplaceBatchProviderApiKeysSchema>

export const UpdateBatchProviderApiKeySchema = z.strictObject({
  key: z.string().trim().min(1).optional(),
  label: z.string().optional(),
  isEnabled: z.boolean().optional()
})
export type UpdateBatchProviderApiKeyDto = z.infer<typeof UpdateBatchProviderApiKeySchema>

// Re-exported for handler/UI reuse
export type { BatchProvider, BatchProviderSettings, ApiKeyEntry }

// ============================================================================
// Route map
// ============================================================================

export type BatchProviderSchemas = {
  '/batch-providers': {
    GET: { query?: ListBatchProvidersQuery; response: BatchProvider[] }
    POST: { body: CreateBatchProviderDto; response: BatchProvider }
  }
  '/batch-providers/:id': {
    GET: { params: { id: string }; response: BatchProvider }
    PATCH: { params: { id: string }; body: UpdateBatchProviderDto; response: BatchProvider }
    /** Rejects built-in rows; the OpenAI default is disabled, never deleted. */
    DELETE: { params: { id: string }; response: void }
  }
  '/batch-providers/:id/api-keys': {
    GET: { params: { id: string }; query?: ListBatchProviderApiKeysQuery; response: { keys: ApiKeyEntry[] } }
    POST: { params: { id: string }; body: AddBatchProviderApiKeyDto; response: BatchProvider }
    PUT: { params: { id: string }; body: ReplaceBatchProviderApiKeysDto; response: BatchProvider }
  }
  '/batch-providers/:id/api-keys/:keyId': {
    PATCH: { params: { id: string; keyId: string }; body: UpdateBatchProviderApiKeyDto; response: BatchProvider }
    DELETE: { params: { id: string; keyId: string }; response: BatchProvider }
  }
} & OrderEndpoints<'/batch-providers'>
