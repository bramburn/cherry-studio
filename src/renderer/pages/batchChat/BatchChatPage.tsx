import { Plus } from 'lucide-react'
import { useState } from 'react'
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
import { useConversationShellPaneState } from '@renderer/hooks/useConversationShellPaneState'
import { openSettingsTab } from '@renderer/services/mainWindowNavigation'
import { getComposerShortcutLabel, resolveSendShortcut } from '@renderer/utils/input'

export default function BatchChatPage() {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const [preferredSendMessageShortcut] = usePreference('chat.input.send_message_shortcut')
  const sendMessageShortcut = resolveSendShortcut(preferredSendMessageShortcut)
  const [paneOpen, setPaneOpen] = useState(true)
  const shell = useConversationShellPaneState({
    persistedPaneOpen: paneOpen,
    setPersistedPaneOpen: setPaneOpen
  })

  // Left chat list placeholder. Batch chat rows will move here once the batch chat
  // data source exists; until then the list stays empty instead of loading legacy topics.
  const pane = (
    <ConversationNavigationPane className="border-r-[0.5px] border-border p-[3px] text-foreground">
      <ResourceList.Header className="px-[3px] pt-[3px]">
        <ResourceList.HeaderItem icon={<Plus />} label={t('batchChat.new_chat')} onClick={() => setDraft('')} />
      </ResourceList.Header>
      <div className="min-h-0 flex-1 overflow-y-auto px-[3px] pt-px pb-3">
        <div
          data-ui="batch-chat.chat-list-empty"
          className="rounded-lg border border-border-subtle border-dashed px-4 py-6 text-center text-foreground-tertiary text-xs">
          {t('batchChat.chat_list_empty')}
        </div>
      </div>
    </ConversationNavigationPane>
  )

  const topBar = (
    <div className="flex min-h-(--navbar-height) flex-wrap items-center gap-2 px-3 py-1.5">
      <ConversationSidebarToggleButton sidebarOpen={shell.shellPaneOpen} onSidebarToggle={shell.toggleShellPane} />
      <h1 className="min-w-0 flex-1 truncate font-medium text-sm">{t('batchChat.title')}</h1>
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
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div data-ui="batch-chat.placeholder" className="flex max-w-md flex-col items-center gap-2 text-center">
          <h2 className="font-medium text-foreground">{t('batchChat.title')}</h2>
          <p className="text-foreground-tertiary text-sm">{t('batchChat.placeholder')}</p>
        </div>
      </div>
    </div>
  )

  const composer = (
    <NarrowLayout narrowMode withSidePadding className="pointer-events-none">
      <div className="pointer-events-auto w-full">
        <div className="inputbar relative z-2 flex flex-col pt-0">
          <div
            data-ui="batch-chat.composer"
            className="inputbar-container group/composer relative mb-3 rounded-2xl border border-border bg-composer-surface pt-2 focus-within:border-foreground/30">
            <ComposerTextInput
              fontSize={14}
              aria-label={t('batchChat.composer.placeholder')}
              placeholder={t('batchChat.composer.placeholder')}
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <div className="relative z-2 flex h-10 shrink-0 items-center justify-end gap-4 px-2 py-1.25">
              <SendMessageButton
                disabled
                sendMessage={() => undefined}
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
