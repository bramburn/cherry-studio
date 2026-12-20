import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@cherrystudio/ui'
import { useBatchProvider } from '@renderer/hooks/useBatchProvider'
import {
  drawerClasses,
  fieldClasses,
  ProviderField,
  ProviderSection,
  sectionHeadingClasses
} from '@renderer/pages/settings/ProviderSettings'
import { toast } from '@renderer/services/toast'
import { formatErrorMessage } from '@renderer/utils/error'
import { cn } from '@renderer/utils/style'
import type { UpdateBatchProviderDto } from '@shared/data/api/schemas/batchProviders'
import {
  BATCH_COMPLETION_WINDOW,
  BatchProviderBaseUrlSchema,
  type BatchProvider,
  type BatchProviderSettings
} from '@shared/data/types/batchProvider'

import BatchProviderApiKeys from './BatchProviderApiKeys'

interface BatchProviderEditorProps {
  providerId: string
}

type SettingsPatch = NonNullable<UpdateBatchProviderDto['settings']>

function parsePositiveInt(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value <= 0) return 'invalid'
  return value
}

export default function BatchProviderEditor({ providerId }: BatchProviderEditorProps) {
  const { provider, updateProvider, isUpdating } = useBatchProvider(providerId)

  if (!provider) return null
  return (
    <BatchProviderEditorForm
      key={provider.id}
      provider={provider}
      updateProvider={updateProvider}
      isUpdating={isUpdating}
    />
  )
}

function BatchProviderEditorForm({
  provider,
  updateProvider,
  isUpdating
}: {
  provider: BatchProvider
  updateProvider: (updates: UpdateBatchProviderDto) => Promise<BatchProvider>
  isUpdating: boolean
}) {
  const { t } = useTranslation()
  const settings = provider.settings

  const [name, setName] = useState(provider.name)
  const [nameError, setNameError] = useState<string | null>(null)
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl)
  const [baseUrlError, setBaseUrlError] = useState<string | null>(null)
  const [batchesPath, setBatchesPath] = useState(settings.batchesPath ?? '')
  const [filesPath, setFilesPath] = useState(settings.filesPath ?? '')
  const [timeoutValue, setTimeoutValue] = useState(settings.timeout ? String(settings.timeout) : '')
  const [pollIntervalValue, setPollIntervalValue] = useState(
    settings.pollIntervalMs ? String(settings.pollIntervalMs) : ''
  )
  const [headersDraft, setHeadersDraft] = useState(() => JSON.stringify(settings.extraHeaders ?? {}, null, 2))
  const [headersError, setHeadersError] = useState<string | null>(null)
  const [timeoutError, setTimeoutError] = useState<string | null>(null)
  const [pollIntervalError, setPollIntervalError] = useState<string | null>(null)
  const [notes, setNotes] = useState(settings.notes ?? '')
  const [advancedOpen, setAdvancedOpen] = useState(false)

  // Re-sync local drafts when the persisted row changes (e.g. cross-window update).
  useEffect(() => {
    setName(provider.name)
    setBaseUrl(settings.baseUrl)
    setBatchesPath(settings.batchesPath ?? '')
    setFilesPath(settings.filesPath ?? '')
    setTimeoutValue(settings.timeout ? String(settings.timeout) : '')
    setPollIntervalValue(settings.pollIntervalMs ? String(settings.pollIntervalMs) : '')
    setHeadersDraft(JSON.stringify(settings.extraHeaders ?? {}, null, 2))
    setNotes(settings.notes ?? '')
  }, [
    provider.name,
    settings.baseUrl,
    settings.batchesPath,
    settings.filesPath,
    settings.timeout,
    settings.pollIntervalMs,
    settings.extraHeaders,
    settings.notes
  ])

  const save = useCallback(
    async (updates: UpdateBatchProviderDto) => {
      try {
        await updateProvider(updates)
        return true
      } catch (error) {
        toast.error({ title: t('settings.batch_provider.save_failed'), description: formatErrorMessage(error) })
        return false
      }
    },
    [t, updateProvider]
  )

  const saveSettings = useCallback((patch: SettingsPatch) => save({ settings: patch }), [save])

  const handleNameBlur = useCallback(async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError(t('settings.batch_provider.name_required'))
      setName(provider.name)
      return
    }
    setNameError(null)
    if (trimmed !== provider.name) {
      await save({ name: trimmed })
    }
  }, [name, provider.name, save, t])

  const handleBaseUrlBlur = useCallback(async () => {
    const trimmed = baseUrl.trim()
    const parsed = BatchProviderBaseUrlSchema.safeParse(trimmed)
    if (!parsed.success) {
      setBaseUrlError(t('settings.batch_provider.base_url_invalid'))
      return
    }
    setBaseUrlError(null)
    if (trimmed !== settings.baseUrl) {
      await saveSettings({ baseUrl: trimmed })
    }
  }, [baseUrl, saveSettings, settings.baseUrl, t])

  const handlePathBlur = useCallback(
    async (key: 'batchesPath' | 'filesPath', raw: string) => {
      const trimmed = raw.trim()
      const next = trimmed === '' ? null : trimmed
      const current = settings[key] ?? null
      if (next === current) return
      await saveSettings({ [key]: next })
    },
    [saveSettings, settings]
  )

  const handleTimeoutBlur = useCallback(async () => {
    const parsed = parsePositiveInt(timeoutValue)
    if (parsed === 'invalid') {
      setTimeoutError(t('settings.batch_provider.timeout_invalid'))
      return
    }
    setTimeoutError(null)
    const current = settings.timeout ?? null
    if (parsed === current) return
    await saveSettings({ timeout: parsed })
  }, [saveSettings, settings.timeout, timeoutValue, t])

  const handlePollIntervalBlur = useCallback(async () => {
    const parsed = parsePositiveInt(pollIntervalValue)
    if (parsed === 'invalid') {
      setPollIntervalError(t('settings.batch_provider.poll_interval_invalid'))
      return
    }
    setPollIntervalError(null)
    const current = settings.pollIntervalMs ?? null
    if (parsed === current) return
    await saveSettings({ pollIntervalMs: parsed })
  }, [pollIntervalValue, saveSettings, settings.pollIntervalMs, t])

  const handleHeadersBlur = useCallback(async () => {
    const raw = headersDraft.trim()
    let next: Record<string, string>
    try {
      const parsed: unknown = raw === '' ? {} : JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object')
      }
      const entries = Object.entries(parsed as Record<string, unknown>)
      if (entries.some(([, value]) => typeof value !== 'string')) {
        throw new Error('non-string value')
      }
      next = Object.fromEntries(entries.map(([key, value]) => [key.trim(), value as string]).filter(([key]) => key))
    } catch {
      setHeadersError(t('settings.batch_provider.extra_headers_invalid'))
      return
    }
    setHeadersError(null)
    const previous = settings.extraHeaders ?? {}
    if (JSON.stringify(previous) === JSON.stringify(next)) return
    // JSON Merge Patch replaces keys present in the patch; removals must be explicit nulls.
    const patch: Record<string, string | null> = { ...next }
    for (const key of Object.keys(previous)) {
      if (!Object.hasOwn(next, key)) patch[key] = null
    }
    await saveSettings({ extraHeaders: patch })
  }, [headersDraft, saveSettings, settings.extraHeaders, t])

  const handleNotesBlur = useCallback(async () => {
    if (notes === (settings.notes ?? '')) return
    await saveSettings({ notes })
  }, [notes, saveSettings, settings.notes])

  const handleCompletionWindowChange = useCallback(
    async (value: string) => {
      if (value === (settings.defaultCompletionWindow ?? BATCH_COMPLETION_WINDOW.TWENTY_FOUR_HOURS)) return
      await saveSettings({
        defaultCompletionWindow: value as BatchProviderSettings['defaultCompletionWindow']
      })
    },
    [saveSettings, settings.defaultCompletionWindow]
  )

  const timeoutHint = useMemo(
    () => (timeoutError ? <span className="text-error text-xs">{timeoutError}</span> : undefined),
    [timeoutError]
  )

  return (
    <div data-ui="batch-provider.editor" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-2 border-border border-b-[0.5px] px-4 py-3">
        <h2 className={sectionHeadingClasses}>{provider.name}</h2>
        {provider.isBuiltin ? <Badge variant="secondary">{t('settings.batch_provider.builtin_badge')}</Badge> : null}
        {isUpdating ? (
          <span className="text-foreground-tertiary text-xs">{t('settings.batch_provider.saving')}</span>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="flex max-w-2xl flex-col gap-5">
          <ProviderSection id="setting-batch-provider-name">
            <ProviderField title={t('settings.batch_provider.name')} help={nameError ?? undefined}>
              <Input
                data-testid="batch-provider-name-input"
                value={name}
                aria-label={t('settings.batch_provider.name')}
                placeholder={t('settings.batch_provider.name_placeholder')}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => void handleNameBlur()}
              />
            </ProviderField>
          </ProviderSection>

          <ProviderSection id="setting-batch-provider-base-url">
            <ProviderField
              title={t('settings.batch_provider.base_url')}
              help={baseUrlError ?? t('settings.batch_provider.base_url_help')}>
              <Input
                data-testid="batch-provider-base-url-input"
                value={baseUrl}
                aria-label={t('settings.batch_provider.base_url')}
                placeholder={t('settings.batch_provider.base_url_placeholder')}
                onChange={(event) => setBaseUrl(event.target.value)}
                onBlur={() => void handleBaseUrlBlur()}
              />
            </ProviderField>
          </ProviderSection>

          <ProviderSection id="setting-batch-provider-batches-path">
            <ProviderField
              title={t('settings.batch_provider.batches_path')}
              help={t('settings.batch_provider.batches_path_help')}>
              <Input
                data-testid="batch-provider-batches-path-input"
                value={batchesPath}
                aria-label={t('settings.batch_provider.batches_path')}
                placeholder="/batches"
                onChange={(event) => setBatchesPath(event.target.value)}
                onBlur={() => void handlePathBlur('batchesPath', batchesPath)}
              />
            </ProviderField>
          </ProviderSection>

          <ProviderSection id="setting-batch-provider-files-path">
            <ProviderField
              title={t('settings.batch_provider.files_path')}
              help={t('settings.batch_provider.files_path_help')}>
              <Input
                data-testid="batch-provider-files-path-input"
                value={filesPath}
                aria-label={t('settings.batch_provider.files_path')}
                placeholder="/files"
                onChange={(event) => setFilesPath(event.target.value)}
                onBlur={() => void handlePathBlur('filesPath', filesPath)}
              />
            </ProviderField>
          </ProviderSection>

          <ProviderSection id="setting-batch-provider-default-completion-window">
            <ProviderField
              title={t('settings.batch_provider.completion_window')}
              help={t('settings.batch_provider.completion_window_help')}>
              <Select
                value={settings.defaultCompletionWindow ?? BATCH_COMPLETION_WINDOW.TWENTY_FOUR_HOURS}
                onValueChange={(value) => void handleCompletionWindowChange(value)}>
                <SelectTrigger
                  data-testid="batch-provider-completion-window-select"
                  aria-label={t('settings.batch_provider.completion_window')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={BATCH_COMPLETION_WINDOW.TWENTY_FOUR_HOURS}>24h</SelectItem>
                </SelectContent>
              </Select>
            </ProviderField>
          </ProviderSection>

          <ProviderSection id="setting-batch-provider-api-keys">
            <BatchProviderApiKeys providerId={provider.id} apiKeys={provider.apiKeys} />
          </ProviderSection>

          <div>
            <button
              type="button"
              data-testid="batch-provider-advanced-toggle"
              aria-expanded={advancedOpen}
              className={cn(drawerClasses.toggleButton, 'flex items-center gap-1')}
              onClick={() => setAdvancedOpen((open) => !open)}>
              <ChevronRight className={cn('size-3.5 transition-transform', advancedOpen && 'rotate-90')} />
              {t('settings.batch_provider.advanced')}
            </button>
          </div>

          <div className={cn('flex flex-col gap-5', !advancedOpen && 'hidden')}>
            <ProviderSection id="setting-batch-provider-timeout">
              <ProviderField
                title={t('settings.batch_provider.timeout')}
                help={timeoutHint ?? t('settings.batch_provider.timeout_help')}>
                <Input
                  data-testid="batch-provider-timeout-input"
                  type="number"
                  min={1}
                  value={timeoutValue}
                  aria-label={t('settings.batch_provider.timeout')}
                  placeholder="60000"
                  onChange={(event) => setTimeoutValue(event.target.value)}
                  onBlur={() => void handleTimeoutBlur()}
                />
              </ProviderField>
            </ProviderSection>

            <ProviderSection id="setting-batch-provider-poll-interval">
              <ProviderField
                title={t('settings.batch_provider.poll_interval')}
                help={pollIntervalError ?? t('settings.batch_provider.poll_interval_help')}>
                <Input
                  data-testid="batch-provider-poll-interval-input"
                  type="number"
                  min={1}
                  value={pollIntervalValue}
                  aria-label={t('settings.batch_provider.poll_interval')}
                  placeholder="5000"
                  onChange={(event) => setPollIntervalValue(event.target.value)}
                  onBlur={() => void handlePollIntervalBlur()}
                />
              </ProviderField>
            </ProviderSection>

            <ProviderSection id="setting-batch-provider-extra-headers">
              <ProviderField
                title={t('settings.batch_provider.extra_headers')}
                help={headersError ?? t('settings.batch_provider.extra_headers_help')}>
                <textarea
                  data-testid="batch-provider-extra-headers-input"
                  value={headersDraft}
                  aria-label={t('settings.batch_provider.extra_headers')}
                  spellCheck={false}
                  rows={4}
                  className={cn(fieldClasses.inputGroupBlock, 'min-h-20 resize-y py-2 font-mono text-xs')}
                  placeholder={t('settings.batch_provider.extra_headers_placeholder')}
                  onChange={(event) => setHeadersDraft(event.target.value)}
                  onBlur={() => void handleHeadersBlur()}
                />
              </ProviderField>
            </ProviderSection>

            <ProviderSection id="setting-batch-provider-notes">
              <ProviderField title={t('settings.batch_provider.notes')}>
                <textarea
                  data-testid="batch-provider-notes-input"
                  value={notes}
                  aria-label={t('settings.batch_provider.notes')}
                  rows={3}
                  className={cn(fieldClasses.inputGroupBlock, 'min-h-16 resize-y py-2 text-sm')}
                  placeholder={t('settings.batch_provider.notes_placeholder')}
                  onChange={(event) => setNotes(event.target.value)}
                  onBlur={() => void handleNotesBlur()}
                />
              </ProviderField>
            </ProviderSection>
          </div>
        </div>
      </div>
    </div>
  )
}
