import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { BatchRequest, BatchStatusPart } from '@shared/data/types/batch'
import { isTerminalBatchRequestStatus } from '@shared/data/types/batch'

const INTERVAL_PRESETS = [15_000, 60_000, 300_000, 900_000]

export interface BatchPollingCardProps {
  part: BatchStatusPart
  request?: BatchRequest
  busy?: boolean
  onPollNow?: (requestId: string) => void
  onCancel?: (requestId: string) => void
  onResume?: (requestId: string) => void
  onSetPollInterval?: (requestId: string, intervalMs: number) => void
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

const INTERVAL_KEYS: Record<number, string> = {
  15000: 'batchChat.polling.interval_15000',
  60000: 'batchChat.polling.interval_60000',
  300000: 'batchChat.polling.interval_300000',
  900000: 'batchChat.polling.interval_900000'
}

export default function BatchPollingCard({
  part,
  request,
  busy,
  onPollNow,
  onCancel,
  onResume,
  onSetPollInterval
}: BatchPollingCardProps) {
  const { t } = useTranslation()
  const nextPollAt = part.nextPollAt ?? request?.nextPollAt ?? null
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!nextPollAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [nextPollAt])

  const remainingSeconds = useMemo(() => {
    if (!nextPollAt) return null
    return Math.max(0, Math.ceil((Date.parse(nextPollAt) - now) / 1000))
  }, [nextPollAt, now])

  const terminal = isTerminalBatchRequestStatus(part.status)
  const statusLabel = t(BATCH_STATUS_KEYS[part.status] ?? 'batchChat.status.failed')
  const intervalValue = part.pollIntervalMs || request?.pollIntervalMs || 60_000
  const intervalOptions = INTERVAL_PRESETS.includes(intervalValue)
    ? INTERVAL_PRESETS
    : [...INTERVAL_PRESETS, intervalValue].sort((a, b) => a - b)

  return (
    <div
      data-testid="batch-polling-card"
      data-ui="batch-chat.polling-card"
      className="w-full max-w-xl rounded-xl border border-border bg-card p-3 text-sm shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-block size-2 animate-pulse rounded-full bg-primary" />
          <span data-testid="batch-polling-status" className="font-medium">
            {t('batchChat.polling.title')} · {statusLabel}
          </span>
        </div>
        {request?.remoteBatchId && (
          <span className="max-w-[180px] truncate font-mono text-foreground-tertiary text-xs">
            {t('batchChat.polling.remote_id', { id: request.remoteBatchId })}
          </span>
        )}
      </div>

      <div className="mt-2 text-foreground-secondary text-xs">
        {remainingSeconds == null || remainingSeconds <= 0 ? (
          <span data-testid="batch-polling-countdown">{t('batchChat.polling.due')}</span>
        ) : (
          <span data-testid="batch-polling-countdown">
            {t('batchChat.polling.countdown', { seconds: remainingSeconds })}
          </span>
        )}
      </div>

      {request?.requestCounts && (
        <div className="mt-2 text-foreground-tertiary text-xs">
          {t('batchChat.polling.counts', {
            completed: request.requestCounts.completed,
            failed: request.requestCounts.failed,
            total: request.requestCounts.total
          })}
        </div>
      )}

      {(part.errorMessage || request?.error?.message) && (
        <div className="mt-2 text-destructive text-xs">{part.errorMessage || request?.error?.message}</div>
      )}

      {!terminal && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {onPollNow && (
            <button
              type="button"
              data-testid="batch-polling-poll-now"
              disabled={busy}
              className="h-7 rounded-md border border-border px-2 text-xs hover:bg-accent/40 disabled:opacity-50"
              onClick={() => onPollNow(part.requestId)}>
              {t('batchChat.polling.poll_now')}
            </button>
          )}
          {onCancel && !request?.cancelRequested && (
            <button
              type="button"
              data-testid="batch-polling-cancel"
              disabled={busy}
              className="h-7 rounded-md border border-border px-2 text-xs hover:bg-accent/40 disabled:opacity-50"
              onClick={() => onCancel(part.requestId)}>
              {t('batchChat.polling.cancel')}
            </button>
          )}
          {onResume && (
            <button
              type="button"
              data-testid="batch-polling-resume"
              disabled={busy}
              className="h-7 rounded-md border border-border px-2 text-xs hover:bg-accent/40 disabled:opacity-50"
              onClick={() => onResume(part.requestId)}>
              {t('batchChat.polling.resume')}
            </button>
          )}
          {onSetPollInterval && (
            <label className="flex items-center gap-1 text-foreground-secondary text-xs">
              {t('batchChat.polling.interval')}
              <select
                data-testid="batch-polling-interval"
                value={intervalValue}
                disabled={busy}
                className="h-7 rounded-md border border-border bg-background px-1 text-xs"
                onChange={(event) => onSetPollInterval(part.requestId, Number(event.currentTarget.value))}>
                {intervalOptions.map((option) => (
                  <option key={option} value={option}>
                    {t(INTERVAL_KEYS[option] ?? 'batchChat.polling.interval_60000')}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  )
}
