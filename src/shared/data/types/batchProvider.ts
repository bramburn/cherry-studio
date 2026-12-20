/**
 * Batch Provider domain types.
 *
 * A Batch Provider is a standalone OpenAI-compatible Batch API target. It is
 * deliberately NOT a `user_provider` row: batch endpoints, completion windows
 * and file handling differ enough that inheriting chat-provider config would
 * leak chat assumptions into the batch pipeline.
 */

import * as z from 'zod'

import type { ApiKeyEntry } from './provider'
import { ApiKeyEntrySchema } from './provider'

export const BATCH_PROVIDER_TYPE = {
  OPENAI: 'openai',
  CUSTOM: 'custom'
} as const
export type BatchProviderType = (typeof BATCH_PROVIDER_TYPE)[keyof typeof BATCH_PROVIDER_TYPE]
export const BatchProviderTypeSchema = z.enum([BATCH_PROVIDER_TYPE.OPENAI, BATCH_PROVIDER_TYPE.CUSTOM])

/** OpenAI only publishes `24h` today; keep the union so a new window is additive. */
export const BATCH_COMPLETION_WINDOW = {
  TWENTY_FOUR_HOURS: '24h'
} as const
export type BatchCompletionWindow = (typeof BATCH_COMPLETION_WINDOW)[keyof typeof BATCH_COMPLETION_WINDOW]
export const BatchCompletionWindowSchema = z.enum([BATCH_COMPLETION_WINDOW.TWENTY_FOUR_HOURS])

/** http(s) URL validator matching the renderer's base-url rule. */
export const BatchProviderBaseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
      } catch {
        return false
      }
    },
    { message: 'Enter a valid http(s) URL' }
  )

export const BatchProviderSettingsSchema = z.strictObject({
  /** Base URL of the OpenAI-compatible REST API, e.g. `https://api.openai.com/v1`. */
  baseUrl: BatchProviderBaseUrlSchema,
  /** Batch endpoint path appended to `baseUrl`. Defaults to `/batches`. */
  batchesPath: z.string().trim().min(1).optional(),
  /** Files endpoint path appended to `baseUrl`. Defaults to `/files`. */
  filesPath: z.string().trim().min(1).optional(),
  defaultCompletionWindow: BatchCompletionWindowSchema.optional(),
  /** Request timeout in milliseconds. */
  timeout: z.number().int().positive().optional(),
  /** Poll interval in milliseconds. Stored here; consumed by the batch poller. */
  pollIntervalMs: z.number().int().positive().optional(),
  extraHeaders: z.record(z.string(), z.string()).optional(),
  notes: z.string().optional()
})
export type BatchProviderSettings = z.infer<typeof BatchProviderSettingsSchema>

export const BatchProviderSchema = z.strictObject({
  id: z.string().min(1),
  type: BatchProviderTypeSchema,
  name: z.string().min(1),
  apiKeys: z.array(ApiKeyEntrySchema),
  settings: BatchProviderSettingsSchema,
  isEnabled: z.boolean(),
  /** Built-in rows (the OpenAI default) can be disabled and edited but never deleted. */
  isBuiltin: z.boolean(),
  orderKey: z.string(),
  /** Creation timestamp (ISO string) */
  createdAt: z.iso.datetime(),
  /** Last update timestamp (ISO string) */
  updatedAt: z.iso.datetime()
})
export type BatchProvider = z.infer<typeof BatchProviderSchema>
export type { ApiKeyEntry }
