import type { BatchRequestStatus } from '@shared/data/types/batch'
import { classifyErrorCategory } from '@shared/utils/errorCategory'

import {
  BatchTransportError,
  type BatchTransport,
  type BatchTransportContext,
  type CreateBatchInput,
  type DownloadFileResult,
  type RemoteBatch,
  type UploadInputFileInput,
  type UploadInputFileResult
} from './types'

const DEFAULT_TIMEOUT_MS = 60_000
const MAX_ERROR_BODY = 800

function joinUrl(baseUrl: string, endpointPath: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${endpointPath.replace(/^\/+/, '')}`
}

function batchesUrl(ctx: BatchTransportContext): string {
  return joinUrl(ctx.provider.settings.baseUrl, ctx.provider.settings.batchesPath ?? '/batches')
}

function filesUrl(ctx: BatchTransportContext): string {
  return joinUrl(ctx.provider.settings.baseUrl, ctx.provider.settings.filesPath ?? '/files')
}

function headers(ctx: BatchTransportContext, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${ctx.apiKey}`,
    ...ctx.provider.settings.extraHeaders,
    ...extra
  }
}

function fetchSignal(ctx: BatchTransportContext): AbortSignal | undefined {
  const timeoutMs = ctx.provider.settings.timeout ?? DEFAULT_TIMEOUT_MS
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!ctx.signal) return timeout
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([ctx.signal, timeout])
  return timeout
}

function truncateBody(text: string): string {
  return text.length > MAX_ERROR_BODY ? `${text.slice(0, MAX_ERROR_BODY)}…` : text
}

async function request(ctx: BatchTransportContext, url: string, init: RequestInit): Promise<Response> {
  const fetchImpl = ctx.fetchImpl ?? globalThis.fetch
  try {
    return await fetchImpl(url, { ...init, signal: fetchSignal(ctx) })
  } catch (error) {
    if (ctx.signal?.aborted) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new BatchTransportError({
      message: `Batch transport network error: ${message}`,
      code: 'network_error',
      category: 'network',
      retryable: true,
      cause: error
    })
  }
}

async function readError(response: Response): Promise<BatchTransportError> {
  let text = ''
  try {
    text = truncateBody(await response.text())
  } catch {
    text = ''
  }
  let providerMessage = text
  let code = `http_${response.status}`
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string; type?: string } }
    providerMessage = parsed.error?.message ?? text
    code = parsed.error?.code ?? parsed.error?.type ?? code
  } catch {
    // Non-JSON upstream errors keep the truncated body as the message.
  }
  return new BatchTransportError({
    message: providerMessage || `Batch request failed with HTTP ${response.status}`,
    code,
    category: classifyErrorCategory({ text, codes: code, status: response.status }),
    status: response.status,
    responseBody: text,
    retryable: response.status === 429 || response.status >= 500
  })
}

async function parseJsonObject(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw await readError(response)
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // fall through
  }
  throw new BatchTransportError({
    message: 'Batch API returned invalid JSON',
    code: 'invalid_response',
    category: 'parse',
    status: response.status,
    responseBody: truncateBody(text),
    retryable: false
  })
}

export function mapTelemetryStatus(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function remoteBatchToModel(obj: Record<string, unknown>): RemoteBatch {
  const id = typeof obj.id === 'string' ? obj.id : ''
  if (!id) {
    throw new BatchTransportError({
      message: 'Batch API response is missing id',
      code: 'invalid_response',
      category: 'parse',
      retryable: false
    })
  }
  const counts = obj.request_counts ?? obj.requestCounts
  const requestCounts =
    counts && typeof counts === 'object' && !Array.isArray(counts)
      ? {
          total: numericOrUndefined((counts as Record<string, unknown>).total),
          completed: numericOrUndefined((counts as Record<string, unknown>).completed),
          failed: numericOrUndefined((counts as Record<string, unknown>).failed)
        }
      : undefined
  return {
    id,
    status: typeof obj.status === 'string' ? obj.status : 'in_progress',
    inputFileId: stringOrUndefined(obj.input_file_id ?? obj.inputFileId),
    outputFileId: stringOrUndefined(obj.output_file_id ?? obj.outputFileId),
    errorFileId: stringOrUndefined(obj.error_file_id ?? obj.errorFileId),
    endpoint: stringOrUndefined(obj.endpoint),
    completionWindow: stringOrUndefined(obj.completion_window ?? obj.completionWindow),
    createdAt: numberOrUndefined(obj.created_at ?? obj.createdAt),
    expiresAt: numberOrUndefined(obj.expires_at ?? obj.expiresAt),
    requestCounts,
    metadata:
      obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
        ? (obj.metadata as Record<string, unknown>)
        : undefined,
    errors: Array.isArray(obj.errors)
      ? (obj.errors as Array<{ code?: string; message?: string; line?: number; param?: string }>)
      : undefined,
    raw: obj
  }
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function numericOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Map a remote OpenAI-compatible batch status to our local polling status.
 * Unknown values preserve the last known local status instead of inventing one.
 */
export function mapRemoteStatus(
  raw: string | null | undefined,
  previous: BatchRequestStatus = 'validating'
): BatchRequestStatus {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'validating':
      return 'validating'
    case 'in_progress':
    case 'in-progress':
    case 'running':
      return 'in_progress'
    case 'finalizing':
      return 'finalizing'
    case 'completed':
      return 'completed'
    case 'expired':
      return 'expired'
    case 'failed':
      return 'failed'
    case 'cancelling':
      return 'cancelling'
    case 'cancelled':
    case 'canceled':
      return 'cancelled'
    default:
      return previous
  }
}

export const openaiBatchTransport: BatchTransport = {
  id: 'openai',

  async uploadInputFile(ctx, input: UploadInputFileInput): Promise<UploadInputFileResult> {
    const form = new FormData()
    form.append('purpose', 'batch')
    form.append('file', new Blob([new Uint8Array(input.bytes).buffer], { type: 'application/jsonl' }), input.filename)
    const response = await request(ctx, filesUrl(ctx), {
      method: 'POST',
      headers: headers(ctx),
      body: form
    })
    const obj = await parseJsonObject(response)
    const id = typeof obj.id === 'string' ? obj.id : ''
    if (!id) {
      throw new BatchTransportError({
        message: 'File upload response is missing id',
        code: 'invalid_response',
        category: 'parse',
        retryable: false
      })
    }
    return { id, raw: obj }
  },

  async createBatch(ctx, input: CreateBatchInput): Promise<RemoteBatch> {
    const response = await request(ctx, batchesUrl(ctx), {
      method: 'POST',
      headers: headers(ctx, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        input_file_id: input.inputFileId,
        endpoint: input.endpoint,
        completion_window: input.completionWindow,
        ...(input.metadata ? { metadata: input.metadata } : {})
      })
    })
    return remoteBatchToModel(await parseJsonObject(response))
  },

  async retrieveBatch(ctx, remoteBatchId: string): Promise<RemoteBatch> {
    const response = await request(ctx, `${batchesUrl(ctx)}/${encodeURIComponent(remoteBatchId)}`, {
      method: 'GET',
      headers: headers(ctx)
    })
    return remoteBatchToModel(await parseJsonObject(response))
  },

  async cancelBatch(ctx, remoteBatchId: string): Promise<RemoteBatch> {
    const response = await request(ctx, `${batchesUrl(ctx)}/${encodeURIComponent(remoteBatchId)}/cancel`, {
      method: 'POST',
      headers: headers(ctx)
    })
    return remoteBatchToModel(await parseJsonObject(response))
  },

  async downloadFileContent(ctx, fileId: string): Promise<DownloadFileResult> {
    const response = await request(ctx, `${filesUrl(ctx)}/${encodeURIComponent(fileId)}/content`, {
      method: 'GET',
      headers: headers(ctx)
    })
    if (!response.ok) throw await readError(response)
    const buffer = await response.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    return {
      bytes,
      text: new TextDecoder().decode(bytes),
      contentType: response.headers.get('content-type')
    }
  }
}
