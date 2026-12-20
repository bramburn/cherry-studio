import { application } from '@application'
import { batchRequestService } from '@data/services/BatchRequestService'
import { batchSubmitService } from '@data/services/BatchSubmitService'
import { batchCompactionService } from '@main/services/batch'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { BatchRequestSchemas } from '@shared/ipc/schemas/batch'
import type { IpcHandlersFor } from '@shared/ipc/types'

export const batchHandlers: IpcHandlersFor<BatchRequestSchemas> = {
  'batch.submit': ({ sessionId, userMessageId, forceCompaction }) =>
    batchSubmitService.submit(sessionId, userMessageId, { forceCompaction }),

  'batch.poll_now': ({ requestId }) => batchRequestService.pollNow(requestId),

  'batch.set_poll_interval': ({ requestId, pollIntervalMs }) =>
    batchRequestService.setPollInterval(requestId, { pollIntervalMs }),

  'batch.cancel': ({ requestId }) => batchRequestService.cancel(requestId),

  'batch.resume_polling': ({ requestId }) => batchRequestService.resumePolling(requestId),

  'batch.compact': ({ sessionId, force }) => batchCompactionService.compact(sessionId, { force }),

  'batch.download_artifact': async ({ requestId, role }) => {
    const files = batchRequestService.listFiles(requestId)
    const file = files.find((entry) => entry.role === (role ?? 'output'))
    if (!file) throw DataApiErrorFactory.notFound('BatchRequestFile', role ?? 'output')
    const fileManager = application.get('FileManager')
    const entry = await fileManager.getById(file.fileEntryId)
    return {
      fileEntryId: file.fileEntryId,
      role: file.role,
      name: entry.name,
      ext: entry.ext,
      path: fileManager.getPhysicalPath(file.fileEntryId)
    }
  },

  'batch.estimate_context': ({ sessionId, userMessageId }) =>
    batchSubmitService.estimateContext(sessionId, userMessageId)
}
