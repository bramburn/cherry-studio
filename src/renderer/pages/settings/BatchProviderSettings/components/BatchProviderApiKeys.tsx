import { KeyRound, Plus, Trash2 } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Input } from '@cherrystudio/ui'
import { useBatchProviderMutations } from '@renderer/hooks/useBatchProvider'
import { ProviderField } from '@renderer/pages/settings/ProviderSettings'
import { toast } from '@renderer/services/toast'
import { maskApiKey } from '@renderer/utils/api'
import { formatErrorMessage } from '@renderer/utils/error'
import type { ApiKeyEntry } from '@shared/data/types/provider'

interface BatchProviderApiKeysProps {
  providerId: string
  apiKeys: ApiKeyEntry[]
}

export default function BatchProviderApiKeys({ providerId, apiKeys }: BatchProviderApiKeysProps) {
  const { t } = useTranslation()
  const { addApiKey, deleteApiKey, isAddingApiKey, isDeletingApiKey } = useBatchProviderMutations(providerId)
  const [draft, setDraft] = useState('')

  const handleAdd = useCallback(async () => {
    const key = draft.trim()
    if (!key) return
    try {
      await addApiKey(key)
      setDraft('')
    } catch (error) {
      toast.error({ title: t('settings.batch_provider.save_failed'), description: formatErrorMessage(error) })
    }
  }, [addApiKey, draft, t])

  const handleDelete = useCallback(
    async (keyId: string) => {
      try {
        await deleteApiKey(keyId)
      } catch (error) {
        toast.error({ title: t('settings.batch_provider.save_failed'), description: formatErrorMessage(error) })
      }
    },
    [deleteApiKey, t]
  )

  return (
    <ProviderField title={t('settings.batch_provider.api_keys')}>
      <div className="space-y-2">
        {apiKeys.length === 0 ? (
          <div className="text-muted-foreground text-xs">{t('settings.batch_provider.no_keys')}</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border-subtle">
            {apiKeys.map((entry) => (
              <div
                key={entry.id}
                data-testid={`batch-provider-api-key-${entry.id}`}
                className="flex items-center gap-2 border-border-subtle border-b px-3 py-2 last:border-b-0">
                <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {maskApiKey(entry.key) === entry.key ? '••••••••' : maskApiKey(entry.key)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('settings.batch_provider.delete_key')}
                  disabled={isDeletingApiKey}
                  onClick={() => void handleDelete(entry.id)}>
                  <Trash2 className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <Input
            data-testid="batch-provider-api-key-input"
            value={draft}
            aria-label={t('settings.batch_provider.api_keys')}
            placeholder={t('settings.batch_provider.key_placeholder')}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            data-testid="batch-provider-api-key-add"
            disabled={isAddingApiKey || draft.trim() === ''}
            onClick={() => void handleAdd()}>
            <Plus className="size-3.5" />
            {t('settings.batch_provider.add_key')}
          </Button>
        </div>
      </div>
    </ProviderField>
  )
}
