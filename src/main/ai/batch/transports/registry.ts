import type { BatchProviderType } from '@shared/data/types/batchProvider'

import { openaiBatchTransport } from './openaiBatchTransport'
import type { BatchTransport } from './types'

const transports: Record<BatchProviderType, BatchTransport> = {
  openai: openaiBatchTransport,
  custom: openaiBatchTransport
}

export function getBatchTransport(type: BatchProviderType): BatchTransport {
  return transports[type]
}

export { openaiBatchTransport }
export type {
  BatchTransport,
  BatchTransportContext,
  CreateBatchInput,
  DownloadFileResult,
  RemoteBatch,
  UploadInputFileInput,
  UploadInputFileResult
} from './types'
export { BatchTransportError } from './types'
