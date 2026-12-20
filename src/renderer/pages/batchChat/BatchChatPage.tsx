import { Paperclip, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePreference } from '@data/hooks/usePreference'
import NarrowLayout from '@renderer/components/chat/layout/NarrowLayout'
import { ResourceList } from '@renderer/components/chat/resourceList/base'
import { ConversationNavigationPane } from '@renderer/components/chat/shell/ConversationNavigationPane'
import ConversationShell from '@renderer/components/chat/shell/ConversationShell'
import { ConversationSidebarToggleButton } from '@renderer/components/chat/shell/ConversationSidebarToggleButton'
import ConversationStageCenter from '@renderer/components/chat/shell/ConversationStageCenter'
import { ComposerTextInput } from '@renderer/components/composer/ComposerSurfaceFrame'
import SendMessageButton from '@renderer/components/SendMessageButton'
import { useBatchProviders } from '@renderer/hooks/useBatchProvider'
import {
  useBatchRequests,
  useBatchRuntimeActions,
  useBatchSessionMessages,
  useBatchSessions
} from '@renderer/hooks/useBatchSession'
import { useConversationShellPaneState } from '@renderer/hooks/useConversationShellPaneState'
import { useDefaultModel, useModels } from '@renderer/hooks/useModel'
import { ipcApi } from '@renderer/ipc'
import { openSettingsTab } from '@renderer/services/mainWindowNavigation'
import { getComposerShortcutLabel, resolveSendShortcut } from '@renderer/utils/input'
import type { BatchMessagePart, BatchSession } from '@shared/data/types/batch'
import { parseUniqueModelId } from '@shared/data/types/model'

import BatchMessageList from './components/BatchMessageList'

interface PendingAttachment {
  key: string
  file: File
}

function extensionOf(name: string): string | null {
  const index = name.lastIndexOf('.')
  return index > 0 && index < name.length - 1 ? name.slice(index + 1) : null
}

function modelApiId(model: { id: string; apiModelId?: string }): string | null {
  if (model.apiModelId) return model.apiModelId
  try {
    return parseUniqueModelId(model.id as never).modelId
  } catch {
    return null
  }
}

export default function BatchChatPage() {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([])
  const [isSending, setIsSending] = useState(false)
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [preferredSendMessageShortcut] = usePreference('chat.input.send_message_shortcut')
  const sendMessageShortcut = resolveSendShortcut(preferredSendMessageShortcut)
  const [paneOpen, setPaneOpen] = useState(true)
  const shell = useConversationShellPaneState({
    persistedPaneOpen: paneOpen,
    setPersistedPaneOpen: setPaneOpen
  })

  const { providers: batchProvidersResult } = useBatchProviders()
  const batchProviders = Array.isArray(batchProvidersResult) ? batchProvidersResult : []
  const { sessions, createSession, updateSession } = useBatchSessions()
  const effectiveSessionId = selectedSessionId ?? sessions[0]?.id ?? null
  const { messages, createMessage, refetch: refetchMessages } = useBatchSessionMessages(effectiveSessionId)
  const { requests, refetch: refetchRequests } = useBatchRequests(effectiveSessionId)
  const { models: modelsResult } = useModels({ enabled: true })
  const models = Array.isArray(modelsResult) ? modelsResult : []
  const { defaultModel } = useDefaultModel()
  const { submitTurn, pollNow, cancelRequest, resumePolling, setPollInterval, downloadArtifact } =
    useBatchRuntimeActions()

  useEffect(() => {
    if (!selectedSessionId) return
    if (sessions.some((session) => session.id === selectedSessionId)) return
    if (sessions.length > 0) setSelectedSessionId(sessions[0].id)
  }, [sessions, selectedSessionId])

  const currentSession = useMemo(
    () => sessions.find((session) => session.id === effectiveSessionId) ?? null,
    [effectiveSessionId, sessions]
  )

  const enabledProvider = batchProviders.find((provider) => provider.isEnabled)

  const createNewSession = async (): Promise<BatchSession> => {
    const provider = enabledProvider ?? batchProviders[0]
    if (!provider || !provider.isEnabled) {
      openSettingsTab('/settings/batch-provider')
      throw new Error(t('batchChat.no_providers'))
    }
    const chosenModel = defaultModel ?? models[0] ?? null
    const created = await createSession({
      batchProviderId: provider.id,
      name: t('batchChat.new_chat'),
      model: chosenModel?.id ?? null,
      modelId: chosenModel ? modelApiId(chosenModel) : null
    })
    setSelectedSessionId(created.id)
    return created
  }

  const handleNewChat = async () => {
    setSendError(null)
    try {
      await createNewSession()
      setDraft('')
      setPendingFiles([])
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleAddFiles = (fileList: FileList | null) => {
    if (!fileList?.length) return
    const additions = Array.from(fileList).map((file, index) => ({
      key: `${file.name}-${file.size}-${Date.now()}-${index}`,
      file
    }))
    setPendingFiles((current) => [...current, ...additions])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleRemoveFile = (key: string) => {
    setPendingFiles((current) => current.filter((entry) => entry.key !== key))
  }

  const buildParts = async (): Promise<{ parts: BatchMessagePart[]; fileEntryIds: string[] }> => {
    const parts: BatchMessagePart[] = []
    const fileEntryIds: string[] = []
    if (draft.trim()) parts.push({ type: 'text', text: draft })
    for (const entry of pendingFiles) {
      const data = new Uint8Array(await entry.file.arrayBuffer())
      const created = await ipcApi.request('file.create_internal_entry', {
        source: 'bytes',
        data,
        name: entry.file.name,
        ext: extensionOf(entry.file.name),
        cleanupPolicy: 'delete_when_unreferenced'
      })
      fileEntryIds.push(created.id)
      const isImage = entry.file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(entry.file.name)
      const mediaType = entry.file.type || (isImage ? 'image/png' : 'application/octet-stream')
      if (isImage) {
        parts.push({ type: 'image', fileEntryId: created.id, filename: entry.file.name, mediaType })
      } else {
        parts.push({ type: 'file', fileEntryId: created.id, filename: entry.file.name, mediaType })
      }
    }
    return { parts, fileEntryIds }
  }

  const handleSend = async () => {
    if (isSending) return
    if (!draft.trim() && pendingFiles.length === 0) return
    setIsSending(true)
    setSendError(null)
    try {
      let sessionId = effectiveSessionId
      if (!sessionId) {
        const created = await createNewSession()
        sessionId = created.id
      }
      const { parts, fileEntryIds } = await buildParts()
      if (parts.length === 0) return
      const userMessage = await createMessage({ parts, fileEntryIds })
      setDraft('')
      setPendingFiles([])
      await submitTurn(sessionId, userMessage.id)
      await Promise.all([refetchMessages(), refetchRequests()])
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsSending(false)
    }
  }

  const runRequestAction = async (requestId: string, action: () => Promise<unknown>) => {
    setBusyRequestId(requestId)
    setSendError(null)
    try {
      await action()
      await Promise.all([refetchRequests(), refetchMessages()])
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyRequestId(null)
    }
  }

  const handleModelChange = async (value: string) => {
    if (!effectiveSessionId) return
    const model = models.find((candidate) => candidate.id === value) ?? null
    try {
      await updateSession(effectiveSessionId, {
        model: value || null,
        modelId: model ? modelApiId(model) : null
      })
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    }
  }

  const pane = (
    <ConversationNavigationPane className="border-r-[0.5px] border-border p-[3px] text-foreground">
      <ResourceList.Header className="px-[3px] pt-[3px]">
        <ResourceList.HeaderItem icon={<Plus />} label={t('batchChat.new_chat')} onClick={() => void handleNewChat()} />
      </ResourceList.Header>
      <div className="min-h-0 flex-1 overflow-y-auto px-[3px] pt-px pb-3">
        {sessions.length === 0 ? (
          <div
            data-ui="batch-chat.chat-list-empty"
            className="rounded-lg border border-border-subtle border-dashed px-4 py-6 text-center text-foreground-tertiary text-xs">
            {t('batchChat.chat_list_empty')}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                data-testid={`batch-session-row-${session.id}`}
                className={`truncate rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent/40 ${
                  session.id === effectiveSessionId ? 'bg-accent/60 font-medium' : ''
                }`}
                onClick={() => {
                  setSelectedSessionId(session.id)
                  setSendError(null)
                }}>
                {session.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </ConversationNavigationPane>
  )

  const topBar = (
    <div className="flex min-h-(--navbar-height) flex-wrap items-center gap-2 px-3 py-1.5">
      <ConversationSidebarToggleButton sidebarOpen={shell.shellPaneOpen} onSidebarToggle={shell.toggleShellPane} />
      <h1 className="min-w-0 flex-1 truncate font-medium text-sm">{currentSession?.name ?? t('batchChat.title')}</h1>
      <select
        aria-label={t('batchChat.model_label')}
        data-testid="batch-chat-model-select"
        className="h-7 max-w-[220px] rounded-md border border-border bg-background px-2 text-xs"
        value={currentSession?.model ?? ''}
        disabled={!effectiveSessionId}
        onChange={(event) => void handleModelChange(event.currentTarget.value)}>
        <option value="">{t('batchChat.model_placeholder')}</option>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        data-testid="batch-chat-configure-providers"
        className="h-7 shrink-0 rounded-md border border-border px-2 text-xs text-foreground shadow-none transition-colors hover:bg-accent/40"
        onClick={() => openSettingsTab('/settings/batch-provider')}>
        {t('batchChat.configure_providers')}
      </button>
    </div>
  )

  const conversation = (
    <div data-ui="batch-chat.conversation" className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {messages.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div data-ui="batch-chat.placeholder" className="flex max-w-md flex-col items-center gap-2 text-center">
            <h2 className="font-medium text-foreground">{t('batchChat.title')}</h2>
            <p className="text-foreground-tertiary text-sm">
              {enabledProvider ? t('batchChat.placeholder') : t('batchChat.no_providers')}
            </p>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
          <BatchMessageList
            messages={messages}
            requests={requests}
            busyRequestId={busyRequestId}
            onPollNow={(requestId) => void runRequestAction(requestId, () => pollNow(requestId))}
            onCancel={(requestId) => void runRequestAction(requestId, () => cancelRequest(requestId))}
            onResume={(requestId) => void runRequestAction(requestId, () => resumePolling(requestId))}
            onSetPollInterval={(requestId, intervalMs) =>
              void runRequestAction(requestId, () => setPollInterval(requestId, intervalMs))
            }
            onDownloadArtifact={(requestId, role) =>
              void runRequestAction(requestId, () => downloadArtifact(requestId, role))
            }
          />
        </div>
      )}
    </div>
  )

  const composer = (
    <NarrowLayout narrowMode withSidePadding className="pointer-events-none">
      <div className="pointer-events-auto w-full">
        {sendError && (
          <div
            role="alert"
            data-testid="batch-chat-error"
            className="mb-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-1.5 text-destructive text-xs">
            {sendError}
          </div>
        )}
        <div className="inputbar relative z-2 flex flex-col pt-0">
          <div
            data-ui="batch-chat.composer"
            className="inputbar-container group/composer relative mb-3 rounded-2xl border border-border bg-composer-surface pt-2 focus-within:border-foreground/30">
            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-1 px-3 pb-1">
                {pendingFiles.map((entry) => (
                  <span
                    key={entry.key}
                    data-testid={`batch-chat-attachment-${entry.key}`}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-xs">
                    {entry.file.name}
                    <button
                      type="button"
                      aria-label={t('batchChat.remove_attachment')}
                      className="rounded p-0.5 hover:bg-accent/50"
                      onClick={() => handleRemoveFile(entry.key)}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <ComposerTextInput
              fontSize={14}
              aria-label={t('batchChat.composer.placeholder')}
              placeholder={t('batchChat.composer.placeholder')}
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <div className="relative z-2 flex h-10 shrink-0 items-center justify-between gap-4 px-2 py-1.25">
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  data-testid="batch-chat-file-input"
                  className="hidden"
                  onChange={(event) => handleAddFiles(event.currentTarget.files)}
                />
                <button
                  type="button"
                  aria-label={t('batchChat.attach_files')}
                  data-testid="batch-chat-attach-files"
                  className="inline-flex size-8 items-center justify-center rounded-md text-foreground-secondary hover:bg-accent/40"
                  onClick={() => fileInputRef.current?.click()}>
                  <Paperclip className="size-4" />
                </button>
              </div>
              <SendMessageButton
                disabled={isSending || (!draft.trim() && pendingFiles.length === 0)}
                sendMessage={() => void handleSend()}
                shortcutLabel={getComposerShortcutLabel(sendMessageShortcut)}
              />
            </div>
          </div>
        </div>
      </div>
    </NarrowLayout>
  )

  return (
    <div data-ui="batch-chat.view" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ConversationShell
        pane={pane}
        paneOpen={shell.shellPaneOpen}
        panePosition="left"
        onPaneCollapse={() => shell.setShellPaneOpenManually(false)}
        onPaneAutoCollapseChange={shell.handlePaneAutoCollapseChange}
        paneManualToggle={shell.paneManualToggle}
        topBar={topBar}
        center={<ConversationStageCenter placement="docked" main={conversation} composer={composer} />}
      />
    </div>
  )
}
