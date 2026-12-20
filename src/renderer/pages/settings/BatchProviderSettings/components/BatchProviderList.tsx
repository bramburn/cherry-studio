import { Plus, Trash2 } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, Button, Switch } from '@cherrystudio/ui'
import ConfirmActionPopup from '@renderer/components/popups/ConfirmActionPopup'
import { useBatchProviderActions } from '@renderer/hooks/useBatchProvider'
import { providerListClasses } from '@renderer/pages/settings/ProviderSettings'
import { toast } from '@renderer/services/toast'
import { formatErrorMessage } from '@renderer/utils/error'
import { cn } from '@renderer/utils/style'
import type { BatchProvider } from '@shared/data/types/batchProvider'

interface BatchProviderListProps {
  providers: BatchProvider[]
  selectedProviderId: string | null
  onSelectProvider: (id: string) => void
  onAdd: () => void
  onDeleted: (id: string) => void
}

export default function BatchProviderList({
  providers,
  selectedProviderId,
  onSelectProvider,
  onAdd,
  onDeleted
}: BatchProviderListProps) {
  const { t } = useTranslation()
  const { updateProviderById, deleteProviderById } = useBatchProviderActions()
  const [pendingSwitchIds, setPendingSwitchIds] = useState<ReadonlySet<string>>(new Set())

  const handleToggle = useCallback(
    async (provider: BatchProvider, isEnabled: boolean) => {
      setPendingSwitchIds((prev) => new Set(prev).add(provider.id))
      try {
        await updateProviderById(provider.id, { isEnabled })
      } catch (error) {
        toast.error({ title: t('settings.batch_provider.save_failed'), description: formatErrorMessage(error) })
      } finally {
        setPendingSwitchIds((prev) => {
          const next = new Set(prev)
          next.delete(provider.id)
          return next
        })
      }
    },
    [t, updateProviderById]
  )

  const handleDelete = useCallback(
    async (provider: BatchProvider) => {
      await ConfirmActionPopup.show({
        title: t('settings.batch_provider.delete_confirm_title'),
        content: t('settings.batch_provider.delete_confirm_content', { name: provider.name }),
        danger: true,
        action: async () => {
          await deleteProviderById(provider.id)
          onDeleted(provider.id)
        }
      })
    },
    [deleteProviderById, onDeleted, t]
  )

  return (
    <aside data-ui="batch-provider.list" className={providerListClasses.shell}>
      <div className="flex h-(--navbar-height) shrink-0 items-center justify-between px-3">
        <span className="truncate text-sm font-semibold">{t('settings.batch_provider.title')}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pt-1 pb-2">
        {providers.length === 0 ? (
          <div className={providerListClasses.emptyState}>{t('settings.batch_provider.empty')}</div>
        ) : (
          <div className={providerListClasses.sectionStack}>
            {providers.map((provider) => {
              const selected = provider.id === selectedProviderId
              const switchPending = pendingSwitchIds.has(provider.id)
              return (
                <div
                  key={provider.id}
                  data-testid={`batch-provider-row-${provider.id}`}
                  data-selected={selected}
                  className={cn(
                    providerListClasses.item,
                    'group/row gap-1',
                    selected ? providerListClasses.itemSelected : providerListClasses.itemIdle
                  )}>
                  <button
                    type="button"
                    className={providerListClasses.itemMain}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelectProvider(provider.id)}>
                    <span className={providerListClasses.itemIdentity}>
                      <span className={providerListClasses.itemLabel}>{provider.name}</span>
                      {provider.isBuiltin ? (
                        <span data-testid={`batch-provider-builtin-badge-${provider.id}`}>
                          <Badge variant="secondary">{t('settings.batch_provider.builtin_badge')}</Badge>
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      data-testid={`batch-provider-switch-${provider.id}`}
                      aria-label={t('settings.batch_provider.toggle', { name: provider.name })}
                      checked={provider.isEnabled}
                      disabled={switchPending}
                      onCheckedChange={(checked) => void handleToggle(provider, checked)}
                    />
                    {!provider.isBuiltin ? (
                      <button
                        type="button"
                        data-testid={`batch-provider-delete-${provider.id}`}
                        aria-label={t('settings.batch_provider.delete')}
                        className={providerListClasses.itemMoreActions}
                        onClick={() => void handleDelete(provider)}>
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <div className={providerListClasses.addFooter}>
        <Button
          type="button"
          data-testid="batch-provider-add"
          variant="outline"
          className={providerListClasses.addButton}
          onClick={onAdd}>
          <Plus className="size-3.5" />
          {t('settings.batch_provider.add')}
        </Button>
      </div>
    </aside>
  )
}
