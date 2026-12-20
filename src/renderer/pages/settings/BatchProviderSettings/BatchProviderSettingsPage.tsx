import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, Button, Spinner } from '@cherrystudio/ui'
import { useBatchProviders } from '@renderer/hooks/useBatchProvider'
import type { BatchProvider } from '@shared/data/types/batchProvider'

import BatchProviderCreateDrawer from './components/BatchProviderCreateDrawer'
import BatchProviderEditor from './components/BatchProviderEditor'
import BatchProviderList from './components/BatchProviderList'

export default function BatchProviderSettingsPage() {
  const { t } = useTranslation()
  const { providers, hasLoaded, isLoading, error, refetch } = useBatchProviders()
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    if (providers.length === 0) return
    if (!selectedProviderId || !providers.some((provider) => provider.id === selectedProviderId)) {
      setSelectedProviderId(providers[0].id)
    }
  }, [providers, selectedProviderId])

  const handleCreated = useCallback((provider: BatchProvider) => {
    setSelectedProviderId(provider.id)
  }, [])

  const handleDeleted = useCallback((id: string) => {
    setSelectedProviderId((current) => (current === id ? null : current))
  }, [])

  if (error && !hasLoaded) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <Alert
          type="error"
          showIcon
          message={t('common.error')}
          description={error.message}
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t('common.retry')}
            </Button>
          }
          className="max-w-lg rounded-md px-4 py-3 shadow-none"
        />
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <Spinner text={t('common.loading')} />
      </div>
    )
  }

  return (
    <div data-ui="batch-provider.view" className="flex h-full min-h-0 w-full min-w-0 overflow-hidden">
      <BatchProviderList
        providers={providers}
        selectedProviderId={selectedProviderId}
        onSelectProvider={setSelectedProviderId}
        onAdd={() => setCreateOpen(true)}
        onDeleted={handleDeleted}
      />
      {selectedProviderId ? (
        <BatchProviderEditor key={selectedProviderId} providerId={selectedProviderId} />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
          {t('settings.batch_provider.select_hint')}
        </div>
      )}
      <BatchProviderCreateDrawer open={createOpen} onClose={() => setCreateOpen(false)} onCreated={handleCreated} />
    </div>
  )
}
