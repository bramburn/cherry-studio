import { useCallback } from 'react'
import type { SWRConfiguration } from 'swr'

import { useMutation, useQuery } from '@data/hooks/useDataApi'
import { useDataChange } from '@data/hooks/useDataChange'
import { loggerService } from '@logger'
import { ipcApi, useIpcOn } from '@renderer/ipc'
import type {
  AttachBatchSessionMessageFileDto,
  CreateBatchSessionDto,
  CreateBatchSessionMessageDto,
  UpdateBatchSessionDto,
  UpdateBatchSessionMessageDto
} from '@shared/data/api/schemas/batch'
import type { ConcreteApiPaths } from '@shared/data/api/types'
import type { BatchRequest, BatchRequestFileRole, BatchSession, BatchSessionMessage } from '@shared/data/types/batch'

const logger = loggerService.withContext('useBatchSession')

const EMPTY_SESSIONS: BatchSession[] = []
const EMPTY_MESSAGES: BatchSessionMessage[] = []
const EMPTY_REQUESTS: BatchRequest[] = []

export function useBatchSessions(options?: { swrOptions?: SWRConfiguration }) {
  const { data, isLoading, error, refetch } = useQuery(
    '/batch-sessions',
    options?.swrOptions ? { swrOptions: options.swrOptions } : undefined
  )
  useDataChange('/batch-sessions', () => void refetch())
  useIpcOn('batch.session.updated', () => void refetch())

  const {
    trigger: createTrigger,
    isLoading: isCreating,
    error: createError
  } = useMutation('POST', '/batch-sessions', {
    refresh: ['/batch-sessions']
  })
  const { trigger: updateTrigger } = useMutation('PATCH', '/batch-sessions/:id', {
    refresh: ['/batch-sessions', '/batch-sessions/:id']
  })
  const { trigger: deleteTrigger } = useMutation('DELETE', '/batch-sessions/:id', {
    refresh: ['/batch-sessions']
  })

  const createSession = useCallback(
    async (dto: CreateBatchSessionDto) => {
      try {
        return await createTrigger({ body: dto })
      } catch (error) {
        logger.error('Failed to create batch session', {
          errorType: error instanceof Error ? error.name : typeof error
        })
        throw error
      }
    },
    [createTrigger]
  )

  const updateSession = useCallback(
    (id: string, dto: UpdateBatchSessionDto) => updateTrigger({ params: { id }, body: dto }),
    [updateTrigger]
  )

  const deleteSession = useCallback((id: string) => deleteTrigger({ params: { id } }), [deleteTrigger])

  return {
    sessions: Array.isArray(data) ? data : EMPTY_SESSIONS,
    hasLoaded: data !== undefined,
    isLoading,
    error,
    createSession,
    isCreating,
    createError,
    updateSession,
    deleteSession,
    refetch
  }
}

export function useBatchSession(sessionId: string | null | undefined) {
  const resolvedSessionId = sessionId ?? ''
  const { data, isLoading, error, refetch } = useQuery('/batch-sessions/:id', {
    params: { id: resolvedSessionId },
    enabled: !!sessionId,
    swrOptions: { keepPreviousData: false }
  })
  useDataChange(['/batch-sessions', '/batch-sessions/:id'], () => void refetch(), {
    routeParams: { id: resolvedSessionId }
  })
  useIpcOn('batch.session.updated', ({ session }) => {
    if (session.id === resolvedSessionId) void refetch()
  })
  return { session: data, isLoading, error, refetch }
}

export function useBatchSessionMessages(sessionId: string | null | undefined) {
  const resolvedSessionId = sessionId ?? ''
  const { data, isLoading, error, refetch, mutate } = useQuery('/batch-sessions/:id/messages', {
    params: { id: resolvedSessionId },
    query: { limit: 200 },
    enabled: !!sessionId,
    swrOptions: { keepPreviousData: false }
  })
  useDataChange(['/batch-sessions/:id/messages'], () => void refetch(), {
    routeParams: { id: resolvedSessionId }
  })
  useIpcOn('batch.message.updated', ({ message }) => {
    if (message.sessionId === resolvedSessionId) void refetch()
  })
  useIpcOn('batch.message.removed', ({ sessionId: eventSessionId }) => {
    if (eventSessionId === resolvedSessionId) void refetch()
  })

  const {
    trigger: createTrigger,
    isLoading: isCreating,
    error: createError
  } = useMutation('POST', '/batch-sessions/:id/messages', {
    refresh: ['/batch-sessions', `/batch-sessions/${resolvedSessionId}/messages` as ConcreteApiPaths]
  })
  const { trigger: updateTrigger } = useMutation('PATCH', '/batch-sessions/:id/messages/:messageId', {
    refresh: [`/batch-sessions/${resolvedSessionId}/messages` as ConcreteApiPaths]
  })
  const { trigger: deleteTrigger } = useMutation('DELETE', '/batch-sessions/:id/messages/:messageId', {
    refresh: [`/batch-sessions/${resolvedSessionId}/messages` as ConcreteApiPaths]
  })
  const { trigger: attachTrigger } = useMutation('POST', '/batch-sessions/:id/messages/:messageId/files', {
    refresh: [`/batch-sessions/${resolvedSessionId}/messages` as ConcreteApiPaths]
  })
  const { trigger: detachTrigger } = useMutation('DELETE', '/batch-sessions/:id/messages/:messageId/files', {
    refresh: [`/batch-sessions/${resolvedSessionId}/messages` as ConcreteApiPaths]
  })

  const createMessage = useCallback(
    async (dto: CreateBatchSessionMessageDto) => {
      try {
        return await createTrigger({ params: { id: resolvedSessionId }, body: dto })
      } catch (error) {
        logger.error('Failed to create batch message', { sessionId: resolvedSessionId })
        throw error
      }
    },
    [createTrigger, resolvedSessionId]
  )

  const updateMessage = useCallback(
    (messageId: string, dto: UpdateBatchSessionMessageDto) =>
      updateTrigger({ params: { id: resolvedSessionId, messageId }, body: dto }),
    [resolvedSessionId, updateTrigger]
  )
  const deleteMessage = useCallback(
    (messageId: string) => deleteTrigger({ params: { id: resolvedSessionId, messageId } }),
    [deleteTrigger, resolvedSessionId]
  )
  const attachFile = useCallback(
    (messageId: string, dto: AttachBatchSessionMessageFileDto) =>
      attachTrigger({ params: { id: resolvedSessionId, messageId }, body: dto }),
    [attachTrigger, resolvedSessionId]
  )
  const detachFile = useCallback(
    (messageId: string, dto: AttachBatchSessionMessageFileDto) =>
      detachTrigger({ params: { id: resolvedSessionId, messageId }, body: dto }),
    [detachTrigger, resolvedSessionId]
  )

  return {
    messages: Array.isArray(data) ? data : EMPTY_MESSAGES,
    hasLoaded: data !== undefined,
    isLoading,
    error,
    refetch,
    mutate,
    createMessage,
    isCreating,
    createError,
    updateMessage,
    deleteMessage,
    attachFile,
    detachFile
  }
}

export function useBatchRequests(sessionId: string | null | undefined) {
  const resolvedSessionId = sessionId ?? ''
  const { data, isLoading, error, refetch } = useQuery('/batch-requests', {
    query: resolvedSessionId ? { sessionId: resolvedSessionId } : undefined,
    enabled: !!sessionId,
    swrOptions: { keepPreviousData: false }
  })
  useDataChange('/batch-requests', () => void refetch())
  useIpcOn('batch.request.updated', ({ request }) => {
    if (request.sessionId === resolvedSessionId) void refetch()
  })
  return { requests: Array.isArray(data) ? data : EMPTY_REQUESTS, isLoading, error, refetch }
}

export function useBatchRuntimeActions() {
  const submitTurn = useCallback(
    (sessionId: string, userMessageId: string, forceCompaction?: boolean) =>
      ipcApi.request('batch.submit', { sessionId, userMessageId, forceCompaction }),
    []
  )
  const pollNow = useCallback((requestId: string) => ipcApi.request('batch.poll_now', { requestId }), [])
  const cancelRequest = useCallback((requestId: string) => ipcApi.request('batch.cancel', { requestId }), [])
  const setPollInterval = useCallback(
    (requestId: string, pollIntervalMs: number) =>
      ipcApi.request('batch.set_poll_interval', { requestId, pollIntervalMs }),
    []
  )
  const resumePolling = useCallback((requestId: string) => ipcApi.request('batch.resume_polling', { requestId }), [])
  const compactSession = useCallback(
    (sessionId: string, force?: boolean) => ipcApi.request('batch.compact', { sessionId, force }),
    []
  )
  const estimateContext = useCallback(
    (sessionId: string, userMessageId?: string) =>
      ipcApi.request('batch.estimate_context', { sessionId, userMessageId }),
    []
  )
  const downloadArtifact = useCallback(
    (requestId: string, role?: BatchRequestFileRole) => ipcApi.request('batch.download_artifact', { requestId, role }),
    []
  )
  return {
    submitTurn,
    pollNow,
    cancelRequest,
    setPollInterval,
    resumePolling,
    compactSession,
    estimateContext,
    downloadArtifact
  }
}
