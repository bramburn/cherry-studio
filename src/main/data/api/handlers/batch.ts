import { batchRequestService } from '@data/services/BatchRequestService'
import { batchSessionService } from '@data/services/BatchSessionService'
import { OrderBatchRequestSchema, OrderRequestSchema } from '@shared/data/api/schemas/_endpointHelpers'
import {
  AttachBatchSessionMessageFileSchema,
  CreateBatchSessionMessageSchema,
  CreateBatchSessionSchema,
  ListBatchRequestsQuerySchema,
  ListBatchSessionMessagesQuerySchema,
  ListBatchSessionsQuerySchema,
  UpdateBatchRequestSchema,
  UpdateBatchSessionMessageSchema,
  UpdateBatchSessionSchema,
  type BatchSchemas
} from '@shared/data/api/schemas/batch'
import type { HandlersFor } from '@shared/data/api/types'

export const batchHandlers: HandlersFor<BatchSchemas> = {
  '/batch-sessions': {
    GET: async ({ query }) => batchSessionService.list(ListBatchSessionsQuerySchema.parse(query ?? {})),
    POST: async ({ body }) => batchSessionService.create(CreateBatchSessionSchema.parse(body))
  },
  '/batch-sessions/:id': {
    GET: async ({ params }) => batchSessionService.get(params.id),
    PATCH: async ({ params, body }) => batchSessionService.update(params.id, UpdateBatchSessionSchema.parse(body)),
    DELETE: async ({ params }) => {
      batchSessionService.remove(params.id)
      return undefined
    }
  },
  '/batch-sessions/:id/messages': {
    GET: async ({ params, query }) =>
      batchSessionService.listMessages(params.id, ListBatchSessionMessagesQuerySchema.parse(query ?? {})),
    POST: async ({ params, body }) =>
      batchSessionService.createMessage(params.id, CreateBatchSessionMessageSchema.parse(body))
  },
  '/batch-sessions/:id/messages/:messageId': {
    PATCH: async ({ params, body }) =>
      batchSessionService.updateMessage(params.id, params.messageId, UpdateBatchSessionMessageSchema.parse(body)),
    DELETE: async ({ params }) => {
      batchSessionService.removeMessage(params.id, params.messageId)
      return undefined
    }
  },
  '/batch-sessions/:id/messages/:messageId/files': {
    POST: async ({ params, body }) =>
      batchSessionService.attachFile(params.id, params.messageId, AttachBatchSessionMessageFileSchema.parse(body)),
    DELETE: async ({ params, body }) =>
      batchSessionService.detachFile(params.id, params.messageId, AttachBatchSessionMessageFileSchema.parse(body))
  },
  '/batch-requests': {
    GET: async ({ query }) => batchRequestService.list(ListBatchRequestsQuerySchema.parse(query ?? {}))
  },
  '/batch-requests/:id': {
    GET: async ({ params }) => batchRequestService.get(params.id),
    PATCH: async ({ params, body }) =>
      batchRequestService.setPollInterval(params.id, UpdateBatchRequestSchema.parse(body))
  },
  '/batch-requests/:id/files': {
    GET: async ({ params }) => batchRequestService.listFiles(params.id)
  },
  '/batch-sessions/:id/order': {
    PATCH: async ({ params, body }) => {
      batchSessionService.move(params.id, OrderRequestSchema.parse(body))
      return undefined
    }
  },
  '/batch-sessions/order:batch': {
    PATCH: async ({ body }) => {
      batchSessionService.reorder(OrderBatchRequestSchema.parse(body).moves)
      return undefined
    }
  }
}
