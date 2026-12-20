/**
 * Batch Provider API Handlers
 *
 * Implements CRUD, API-key management, and ordering for Batch API targets.
 */

import { batchProviderService } from '@data/services/BatchProviderService'
import { OrderBatchRequestSchema, OrderRequestSchema } from '@shared/data/api/schemas/_endpointHelpers'
import {
  AddBatchProviderApiKeySchema,
  CreateBatchProviderSchema,
  ListBatchProviderApiKeysQuerySchema,
  ListBatchProvidersQuerySchema,
  ReplaceBatchProviderApiKeysSchema,
  UpdateBatchProviderApiKeySchema,
  UpdateBatchProviderSchema,
  type BatchProviderSchemas
} from '@shared/data/api/schemas/batchProviders'
import type { HandlersFor } from '@shared/data/api/types'

export const batchProviderHandlers: HandlersFor<BatchProviderSchemas> = {
  '/batch-providers': {
    GET: async ({ query }) => {
      const parsed = ListBatchProvidersQuerySchema.parse(query ?? {})
      return batchProviderService.list(parsed)
    },

    POST: async ({ body }) => {
      const parsed = CreateBatchProviderSchema.parse(body)
      return batchProviderService.create(parsed)
    }
  },

  '/batch-providers/:id': {
    GET: async ({ params }) => {
      return batchProviderService.get(params.id)
    },

    PATCH: async ({ params, body }) => {
      const parsed = UpdateBatchProviderSchema.parse(body)
      return batchProviderService.update(params.id, parsed)
    },

    DELETE: async ({ params }) => {
      batchProviderService.remove(params.id)
      return undefined
    }
  },

  '/batch-providers/:id/api-keys': {
    GET: async ({ params, query }) => {
      const parsed = ListBatchProviderApiKeysQuerySchema.parse(query ?? {})
      const keys = batchProviderService.getApiKeys(params.id, parsed)
      return { keys }
    },

    POST: async ({ params, body }) => {
      const parsed = AddBatchProviderApiKeySchema.parse(body)
      return batchProviderService.addApiKey(params.id, parsed.key, parsed.label)
    },

    PUT: async ({ params, body }) => {
      const parsed = ReplaceBatchProviderApiKeysSchema.parse(body)
      return batchProviderService.replaceApiKeys(params.id, parsed.keys)
    }
  },

  '/batch-providers/:id/api-keys/:keyId': {
    PATCH: async ({ params, body }) => {
      const parsed = UpdateBatchProviderApiKeySchema.parse(body)
      return batchProviderService.updateApiKey(params.id, params.keyId, parsed)
    },

    DELETE: async ({ params }) => {
      return batchProviderService.deleteApiKey(params.id, params.keyId)
    }
  },

  '/batch-providers/:id/order': {
    PATCH: async ({ params, body }) => {
      const parsed = OrderRequestSchema.parse(body)
      batchProviderService.move(params.id, parsed)
      return undefined
    }
  },

  '/batch-providers/order:batch': {
    PATCH: async ({ body }) => {
      const parsed = OrderBatchRequestSchema.parse(body)
      batchProviderService.reorder(parsed.moves)
      return undefined
    }
  }
}
