import type { BatchProvider } from '@shared/data/types/batchProvider'
import type { ErrorCategory } from '@shared/utils/errorCategory'

export interface BatchTransportContext {
  provider: BatchProvider
  apiKey: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export interface RemoteBatch {
  id: string
  status: string
  inputFileId?: string
  outputFileId?: string
  errorFileId?: string
  endpoint?: string
  completionWindow?: string
  createdAt?: number
  expiresAt?: number
  requestCounts?: {
    total?: number
    completed?: number
    failed?: number
  }
  metadata?: Record<string, unknown>
  errors?: Array<{ code?: string; message?: string; line?: number; param?: string }>
  raw: Record<string, unknown>
}

export interface UploadInputFileInput {
  filename: string
  bytes: Uint8Array
}

export interface UploadInputFileResult {
  id: string
  raw: Record<string, unknown>
}

export interface CreateBatchInput {
  inputFileId: string
  endpoint: string
  completionWindow: string
  metadata?: Record<string, string>
}

export interface DownloadFileResult {
  bytes: Uint8Array
  text: string
  contentType: string | null
}

export class BatchTransportError extends Error {
  readonly code: string
  readonly category: ErrorCategory
  readonly status?: number
  readonly responseBody: string
  readonly retryable: boolean

  constructor(params: {
    message: string
    code?: string
    category: ErrorCategory
    status?: number
    responseBody?: string
    retryable?: boolean
    cause?: unknown
  }) {
    super(params.message, params.cause !== undefined ? { cause: params.cause } : undefined)
    this.name = 'BatchTransportError'
    this.code = params.code ?? 'batch_transport_error'
    this.category = params.category
    this.status = params.status
    this.responseBody = params.responseBody ?? ''
    this.retryable = params.retryable ?? (params.status == null || params.status === 429 || params.status >= 500)
  }
}

export interface BatchTransport {
  readonly id: string
  uploadInputFile(ctx: BatchTransportContext, input: UploadInputFileInput): Promise<UploadInputFileResult>
  createBatch(ctx: BatchTransportContext, input: CreateBatchInput): Promise<RemoteBatch>
  retrieveBatch(ctx: BatchTransportContext, remoteBatchId: string): Promise<RemoteBatch>
  cancelBatch(ctx: BatchTransportContext, remoteBatchId: string): Promise<RemoteBatch>
  downloadFileContent(ctx: BatchTransportContext, fileId: string): Promise<DownloadFileResult>
}
