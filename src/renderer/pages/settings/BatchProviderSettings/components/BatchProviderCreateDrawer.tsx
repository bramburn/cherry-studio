import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Input } from '@cherrystudio/ui'
import { useBatchProviders } from '@renderer/hooks/useBatchProvider'
import { ProviderField, ProviderSettingsDrawer } from '@renderer/pages/settings/ProviderSettings'
import { formatErrorMessage } from '@renderer/utils/error'
import { BatchProviderBaseUrlSchema, type BatchProvider } from '@shared/data/types/batchProvider'

interface BatchProviderCreateDrawerProps {
  open: boolean
  onClose: () => void
  onCreated: (provider: BatchProvider) => void
}

export default function BatchProviderCreateDrawer({ open, onClose, onCreated }: BatchProviderCreateDrawerProps) {
  const { t } = useTranslation()
  const { createProvider, isCreating } = useBatchProviders()
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleClose = useCallback(() => {
    if (isCreating) return
    setError(null)
    onClose()
  }, [isCreating, onClose])

  const handleSubmit = useCallback(async () => {
    const trimmedName = name.trim()
    const trimmedBaseUrl = baseUrl.trim()
    if (!trimmedName) {
      setError(t('settings.batch_provider.name_required'))
      return
    }
    const parsed = BatchProviderBaseUrlSchema.safeParse(trimmedBaseUrl)
    if (!parsed.success) {
      setError(t('settings.batch_provider.base_url_invalid'))
      return
    }
    setError(null)
    try {
      const provider = await createProvider({
        type: 'custom',
        name: trimmedName,
        settings: { baseUrl: trimmedBaseUrl }
      })
      setName('')
      setBaseUrl('')
      onCreated(provider)
      onClose()
    } catch (createError) {
      setError(formatErrorMessage(createError))
    }
  }, [baseUrl, createProvider, name, onClose, onCreated, t])

  return (
    <ProviderSettingsDrawer
      open={open}
      onClose={handleClose}
      title={t('settings.batch_provider.create_title')}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={handleClose} disabled={isCreating}>
            {t('common.cancel')}
          </Button>
          <Button data-testid="batch-provider-create-submit" loading={isCreating} onClick={() => void handleSubmit()}>
            {t('settings.batch_provider.add')}
          </Button>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <ProviderField title={t('settings.batch_provider.name')}>
          <Input
            data-testid="batch-provider-create-name"
            value={name}
            placeholder={t('settings.batch_provider.name_placeholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </ProviderField>
        <ProviderField title={t('settings.batch_provider.base_url')} help={t('settings.batch_provider.base_url_help')}>
          <Input
            data-testid="batch-provider-create-base-url"
            value={baseUrl}
            placeholder={t('settings.batch_provider.base_url_placeholder')}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </ProviderField>
        {error ? (
          <div role="alert" className="text-error text-xs">
            {error}
          </div>
        ) : null}
      </div>
    </ProviderSettingsDrawer>
  )
}
