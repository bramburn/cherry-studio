import { Download, FileText, Image as ImageIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { BatchRequest, BatchSessionMessage } from '@shared/data/types/batch'

import BatchPollingCard from './BatchPollingCard'

export interface BatchMessageListProps {
  messages: BatchSessionMessage[]
  requests: BatchRequest[]
  busyRequestId?: string | null
  onPollNow?: (requestId: string) => void
  onCancel?: (requestId: string) => void
  onResume?: (requestId: string) => void
  onSetPollInterval?: (requestId: string, intervalMs: number) => void
  onDownloadArtifact?: (requestId: string, role?: 'output' | 'error') => void
}

function messageOrder(left: BatchSessionMessage, right: BatchSessionMessage): number {
  if (left.turnIndex !== right.turnIndex) return left.turnIndex - right.turnIndex
  return left.createdAt.localeCompare(right.createdAt)
}

const BATCH_STATUS_KEYS: Record<string, string> = {
  draft: 'batchChat.status.draft',
  uploading: 'batchChat.status.uploading',
  submitting: 'batchChat.status.submitting',
  validating: 'batchChat.status.validating',
  in_progress: 'batchChat.status.in_progress',
  finalizing: 'batchChat.status.finalizing',
  downloading: 'batchChat.status.downloading',
  completed: 'batchChat.status.completed',
  failed: 'batchChat.status.failed',
  expired: 'batchChat.status.expired',
  cancelling: 'batchChat.status.cancelling',
  cancelled: 'batchChat.status.cancelled'
}

export default function BatchMessageList({
  messages,
  requests,
  busyRequestId,
  onPollNow,
  onCancel,
  onResume,
  onSetPollInterval,
  onDownloadArtifact
}: BatchMessageListProps) {
  const { t } = useTranslation()
  const requestsById = new Map(requests.map((request) => [request.id, request]))
  const ordered = [...messages].sort(messageOrder)

  return (
    <div data-ui="batch-chat.messages" className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-6">
      {ordered.map((message) => {
        if (message.role === 'system') {
          const compaction = message.data.parts.find((part) => part.type === 'compaction')
          if (!compaction || compaction.type !== 'compaction') return null
          return (
            <details
              key={message.id}
              data-testid={`batch-message-system-${message.id}`}
              data-ui="batch-chat.compaction"
              className="rounded-lg border border-border-subtle bg-muted/30 px-3 py-2 text-xs">
              <summary className="cursor-pointer text-foreground-secondary">{t('batchChat.compacted_context')}</summary>
              <p className="mt-2 whitespace-pre-wrap text-foreground-secondary">{compaction.summary}</p>
            </details>
          )
        }

        if (message.role === 'user') {
          return (
            <div
              key={message.id}
              data-testid={`batch-message-user-${message.id}`}
              data-ui="batch-chat.message.user"
              className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl bg-primary/10 px-3 py-2 text-sm">
                <div className="flex flex-col gap-1 whitespace-pre-wrap break-words">
                  {message.data.parts.map((part, index) => {
                    if (part.type === 'text') return <span key={`${message.id}-text-${index}`}>{part.text}</span>
                    if (part.type === 'file' || part.type === 'image') {
                      return (
                        <span
                          key={`${message.id}-file-${part.fileEntryId}-${index}`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-background/60 px-2 py-0.5 text-xs">
                          {part.type === 'image' ? <ImageIcon className="size-3" /> : <FileText className="size-3" />}
                          {part.filename}
                        </span>
                      )
                    }
                    return null
                  })}
                </div>
              </div>
            </div>
          )
        }

        const statusPart = message.data.parts.find((part) => part.type === 'batch-status')
        const resultPart = [...message.data.parts]
          .reverse()
          .find((part) => part.type === 'batch-result' && part.status !== 'completed')

        if (statusPart && statusPart.type === 'batch-status') {
          return (
            <div
              key={message.id}
              data-testid={`batch-message-assistant-${message.id}`}
              data-ui="batch-chat.message.assistant"
              className="flex justify-start">
              <BatchPollingCard
                part={statusPart}
                request={requestsById.get(statusPart.requestId)}
                busy={busyRequestId === statusPart.requestId}
                onPollNow={onPollNow}
                onCancel={onCancel}
                onResume={onResume}
                onSetPollInterval={onSetPollInterval}
              />
            </div>
          )
        }

        const completedResult = [...message.data.parts]
          .reverse()
          .find((part) => part.type === 'batch-result' && part.status === 'completed')
        if (completedResult && completedResult.type === 'batch-result') {
          return (
            <div
              key={message.id}
              data-testid={`batch-message-assistant-${message.id}`}
              data-ui="batch-chat.message.assistant"
              className="flex justify-start">
              <div className="w-full max-w-xl rounded-2xl border border-border bg-card px-3 py-2 text-sm">
                <div className="whitespace-pre-wrap break-words">{completedResult.content ?? ''}</div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-foreground-tertiary text-xs">
                  <span>{t('batchChat.status.completed')}</span>
                  {message.stats?.totalTokens != null && (
                    <span>{t('batchChat.result.tokens', { total: message.stats.totalTokens })}</span>
                  )}
                  {onDownloadArtifact && (
                    <button
                      type="button"
                      data-testid={`batch-download-output-${completedResult.requestId}`}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-accent/40"
                      onClick={() => onDownloadArtifact(completedResult.requestId, 'output')}>
                      <Download className="size-3" />
                      {t('batchChat.result.download')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        }

        return (
          <div
            key={message.id}
            data-testid={`batch-message-assistant-${message.id}`}
            data-ui="batch-chat.message.assistant"
            className="flex justify-start">
            <div className="w-full max-w-xl rounded-2xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive text-sm">
              {resultPart && resultPart.type === 'batch-result' ? (
                <>
                  <div className="font-medium">
                    {t(BATCH_STATUS_KEYS[resultPart.status] ?? 'batchChat.status.failed')}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap break-words text-xs">
                    {resultPart.errorMessage || t('batchChat.result.failed')}
                  </div>
                </>
              ) : (
                <div className="text-xs">{t('batchChat.result.failed')}</div>
              )}
              {resultPart && resultPart.type === 'batch-result' && onResume && (
                <button
                  type="button"
                  data-testid={`batch-resume-request-${resultPart.requestId}`}
                  className="mt-2 h-7 rounded-md border border-border px-2 text-foreground text-xs hover:bg-accent/40"
                  onClick={() => onResume(resultPart.requestId)}>
                  {t('batchChat.polling.resume')}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
