import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async () => {
  const en = (await import('@renderer/i18n/locales/en-us.json')).default as Record<string, string>
  return {
    useTranslation: () => ({
      t: (key: string, vars?: Record<string, unknown>) => {
        let value = en[key] ?? key
        if (vars) {
          for (const [name, replacement] of Object.entries(vars)) {
            value = value.replaceAll(`{{${name}}}`, String(replacement))
          }
        }
        return value
      }
    })
  }
})

import BatchMessageList from '../components/BatchMessageList'
import BatchPollingCard from '../components/BatchPollingCard'

describe('BatchPollingCard', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('shows a countdown anchored to nextPollAt and triggers request actions', () => {
    const onPollNow = vi.fn()
    const onCancel = vi.fn()
    const onSetPollInterval = vi.fn()
    render(
      <BatchPollingCard
        part={{
          type: 'batch-status',
          requestId: 'request-1',
          status: 'in_progress',
          remoteStatus: 'in_progress',
          pollIntervalMs: 60_000,
          nextPollAt: new Date(Date.now() + 30_000).toISOString()
        }}
        request={
          {
            id: 'request-1',
            nextPollAt: new Date(Date.now() + 30_000).toISOString(),
            remoteBatchId: 'batch-abc',
            pollIntervalMs: 60_000,
            requestCounts: { total: 2, completed: 1, failed: 0 }
          } as never
        }
        onPollNow={onPollNow}
        onCancel={onCancel}
        onSetPollInterval={onSetPollInterval}
      />
    )

    expect(screen.getByTestId('batch-polling-status').textContent).toContain('In progress')
    expect(screen.getByTestId('batch-polling-countdown').textContent).toMatch(/Next poll in \d+s/)
    expect(screen.getByTestId('batch-polling-card').textContent).toContain('batch-abc')

    fireEvent.click(screen.getByTestId('batch-polling-poll-now'))
    fireEvent.click(screen.getByTestId('batch-polling-cancel'))
    fireEvent.change(screen.getByTestId('batch-polling-interval'), { target: { value: '300000' } })

    expect(onPollNow).toHaveBeenCalledWith('request-1')
    expect(onCancel).toHaveBeenCalledWith('request-1')
    expect(onSetPollInterval).toHaveBeenCalledWith('request-1', 300_000)
  })

  it('replaces the polling card with the settled result part', () => {
    const message = {
      id: 'assistant-1',
      sessionId: 'session-1',
      turnIndex: 1,
      role: 'assistant',
      status: 'success',
      searchableText: '',
      data: {
        parts: [
          {
            type: 'batch-result',
            requestId: 'request-1',
            status: 'completed',
            content: 'final answer'
          }
        ]
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as never
    render(<BatchMessageList messages={[message]} requests={[]} onDownloadArtifact={vi.fn()} />)
    expect(screen.queryByTestId('batch-polling-card')).toBeNull()
    expect(screen.getByTestId('batch-message-assistant-assistant-1').textContent).toContain('final answer')
    expect(screen.getByTestId('batch-download-output-request-1')).toBeTruthy()
  })
})
