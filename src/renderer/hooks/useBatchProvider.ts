import { useCallback } from 'react'
import type { SWRConfiguration } from 'swr'

import { useMutation, useQuery } from '@data/hooks/useDataApi'
import { useDataChange } from '@data/hooks/useDataChange'
import { loggerService } from '@logger'
import type {
  AddBatchProviderApiKeyDto,
  CreateBatchProviderDto,
  UpdateBatchProviderApiKeyDto,
  UpdateBatchProviderDto
} from '@shared/data/api/schemas/batchProviders'
import type { ConcreteApiPaths } from '@shared/data/api/types'
import type { ApiKeyEntry, BatchProvider } from '@shared/data/types/batchProvider'

const EMPTY_PROVIDERS: BatchProvider[] = []
const logger = loggerService.withContext('useBatchProviders')

function getErrorType(error: unknown) {
  return error instanceof Error ? error.name : typeof error
}

function batchProviderRefreshPaths(providerId: string): ConcreteApiPaths[] {
  return ['/batch-providers', `/batch-providers/${providerId}`, `/batch-providers/${providerId}/*`]
}

// ─── Layer 1: List + Create ────────────────────────────────────────────
export function useBatchProviders(options?: { enabled?: boolean; swrOptions?: SWRConfiguration }) {
  const queryOptions =
    options?.enabled === false || options?.swrOptions
      ? {
          ...(options?.enabled === false && { enabled: false }),
          ...(options?.swrOptions && { swrOptions: options.swrOptions })
        }
      : undefined

  const { data, isLoading, error, refetch } = useQuery('/batch-providers', queryOptions)
  const {
    trigger: createTrigger,
    isLoading: isCreating,
    error: createError
  } = useMutation('POST', '/batch-providers', { refresh: ['/batch-providers'] })

  const createProvider = useCallback(
    async (dto: CreateBatchProviderDto) => {
      try {
        return await createTrigger({ body: dto })
      } catch (error) {
        logger.error('Failed to create batch provider', { name: dto.name, errorType: getErrorType(error) })
        throw error
      }
    },
    [createTrigger]
  )

  return {
    providers: data ?? EMPTY_PROVIDERS,
    hasLoaded: data !== undefined,
    isLoading,
    error,
    createProvider,
    isCreating,
    createError,
    refetch
  }
}

// ─── Layer 2: Single read + write + delete ────────────────────────────
export function useBatchProvider(providerId: string | null | undefined) {
  const resolvedProviderId = providerId ?? ''
  const { data, isLoading, error, refetch } = useQuery('/batch-providers/:id', {
    params: { id: resolvedProviderId },
    enabled: !!providerId,
    swrOptions: { keepPreviousData: false }
  })
  useDataChange(['/batch-providers', '/batch-providers/:id'], () => void refetch(), {
    routeParams: { id: resolvedProviderId }
  })
  const mutations = useBatchProviderMutations(resolvedProviderId)
  return { provider: data, isLoading, error, refetch, ...mutations }
}

// ─── Layer 3: Pure mutations ──────────────────────────────────────────
export function useBatchProviderMutations(providerId: string) {
  const refresh = batchProviderRefreshPaths(providerId)

  const {
    trigger: patchTrigger,
    isLoading: isUpdating,
    error: updateError
  } = useMutation('PATCH', '/batch-providers/:id', { refresh })

  const {
    trigger: deleteTrigger,
    isLoading: isDeleting,
    error: deleteError
  } = useMutation('DELETE', '/batch-providers/:id', { refresh })

  const {
    trigger: addApiKeyTrigger,
    isLoading: isAddingApiKey,
    error: addApiKeyError
  } = useMutation('POST', '/batch-providers/:id/api-keys', { refresh })

  const {
    trigger: deleteApiKeyTrigger,
    isLoading: isDeletingApiKey,
    error: deleteApiKeyError
  } = useMutation('DELETE', '/batch-providers/:id/api-keys/:keyId', { refresh })

  const {
    trigger: updateApiKeyTrigger,
    isLoading: isUpdatingApiKey,
    error: updateApiKeyError
  } = useMutation('PATCH', '/batch-providers/:id/api-keys/:keyId', { refresh })

  const { trigger: replaceApiKeysTrigger } = useMutation('PUT', '/batch-providers/:id/api-keys', { refresh })

  const updateProvider = useCallback(
    async (updates: UpdateBatchProviderDto) => {
      try {
        return await patchTrigger({ params: { id: providerId }, body: updates })
      } catch (error) {
        logger.error('Failed to update batch provider', { providerId, errorType: getErrorType(error) })
        throw error
      }
    },
    [patchTrigger, providerId]
  )

  const deleteProvider = useCallback(async () => {
    try {
      return await deleteTrigger({ params: { id: providerId } })
    } catch (error) {
      logger.error('Failed to delete batch provider', { providerId, errorType: getErrorType(error) })
      throw error
    }
  }, [deleteTrigger, providerId])

  const addApiKey = useCallback(
    async (key: string, label?: string) => {
      try {
        return await addApiKeyTrigger({ params: { id: providerId }, body: { key, label } })
      } catch (error) {
        logger.error('Failed to add batch provider API key', { providerId, errorType: getErrorType(error) })
        throw error
      }
    },
    [addApiKeyTrigger, providerId]
  )

  const updateApiKey = useCallback(
    async (keyId: string, updates: UpdateBatchProviderApiKeyDto) => {
      try {
        return await updateApiKeyTrigger({ params: { id: providerId, keyId }, body: updates })
      } catch (error) {
        logger.error('Failed to update batch provider API key', { providerId, keyId, errorType: getErrorType(error) })
        throw error
      }
    },
    [updateApiKeyTrigger, providerId]
  )

  const deleteApiKey = useCallback(
    async (keyId: string) => {
      try {
        return await deleteApiKeyTrigger({ params: { id: providerId, keyId } })
      } catch (error) {
        logger.error('Failed to delete batch provider API key', { providerId, keyId, errorType: getErrorType(error) })
        throw error
      }
    },
    [deleteApiKeyTrigger, providerId]
  )

  const updateApiKeys = useCallback(
    async (apiKeys: ApiKeyEntry[]) => {
      try {
        return await replaceApiKeysTrigger({ params: { id: providerId }, body: { keys: apiKeys } })
      } catch (error) {
        logger.error('Failed to replace batch provider API keys', { providerId, errorType: getErrorType(error) })
        throw error
      }
    },
    [providerId, replaceApiKeysTrigger]
  )

  return {
    updateProvider,
    isUpdating,
    updateError,
    deleteProvider,
    isDeleting,
    deleteError,
    addApiKey,
    isAddingApiKey,
    addApiKeyError,
    updateApiKey,
    isUpdatingApiKey,
    updateApiKeyError,
    deleteApiKey,
    isDeletingApiKey,
    deleteApiKeyError,
    updateApiKeys
  }
}

// ─── Dynamic ID operations (list rows) ────────────────────────────────
export function useBatchProviderActions() {
  const { trigger: updateTrigger } = useMutation('PATCH', '/batch-providers/:id', {
    refresh: ({ args }) => batchProviderRefreshPaths(args!.params.id)
  })

  const { trigger: deleteTrigger } = useMutation('DELETE', '/batch-providers/:id', {
    refresh: ({ args }) => batchProviderRefreshPaths(args!.params.id)
  })

  const updateProviderById = useCallback(
    async (id: string, updates: UpdateBatchProviderDto) => {
      try {
        return await updateTrigger({ params: { id }, body: updates })
      } catch (error) {
        logger.error('Failed to update batch provider', { providerId: id, errorType: getErrorType(error) })
        throw error
      }
    },
    [updateTrigger]
  )

  const deleteProviderById = useCallback(
    async (id: string) => {
      try {
        return await deleteTrigger({ params: { id } })
      } catch (error) {
        logger.error('Failed to delete batch provider', { providerId: id, errorType: getErrorType(error) })
        throw error
      }
    },
    [deleteTrigger]
  )

  return { updateProviderById, deleteProviderById }
}

export type { AddBatchProviderApiKeyDto }
