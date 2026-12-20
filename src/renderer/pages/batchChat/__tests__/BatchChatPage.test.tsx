import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ openSettingsTab: vi.fn() }))

vi.mock('react-i18next', async () => {
  const en = (await import('@renderer/i18n/locales/en-us.json')).default as Record<string, string>
  return {
    useTranslation: () => ({
      t: (key: string) => en[key] ?? key
    })
  }
})

vi.mock('@renderer/services/mainWindowNavigation', () => ({
  openSettingsTab: mocks.openSettingsTab
}))

vi.mock('@data/hooks/usePreference', () => ({
  usePreference: () => ['Enter', vi.fn()]
}))

vi.mock('@renderer/hooks/useConversationShellPaneState', () => ({
  useConversationShellPaneState: ({ setPersistedPaneOpen }: { setPersistedPaneOpen: (open: boolean) => void }) => ({
    shellPaneOpen: true,
    toggleShellPane: () => setPersistedPaneOpen(false),
    setShellPaneOpenManually: vi.fn(),
    handlePaneAutoCollapseChange: vi.fn(),
    paneManualToggle: vi.fn()
  })
}))

vi.mock('@renderer/components/chat/layout/NarrowLayout', async () => {
  const React = await import('react')
  return { default: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }
})

vi.mock('@renderer/components/chat/resourceList/base', async () => {
  const React = await import('react')
  return {
    ResourceList: {
      Header: ({ label }: { label: string }) => React.createElement('div', null, label),
      HeaderItem: ({ label }: { label: string }) => React.createElement('div', null, label)
    }
  }
})

vi.mock('@renderer/components/chat/shell/ConversationNavigationPane', async () => {
  const React = await import('react')
  return {
    ConversationNavigationPane: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', null, children)
  }
})

vi.mock('@renderer/components/chat/shell/ConversationShell', async () => {
  const React = await import('react')
  return {
    default: ({ topBar, center }: { topBar: React.ReactNode; center: React.ReactNode }) =>
      React.createElement('div', null, topBar, center)
  }
})

vi.mock('@renderer/components/chat/shell/ConversationSidebarToggleButton', async () => {
  const React = await import('react')
  return { ConversationSidebarToggleButton: () => React.createElement('button', { type: 'button' }, 'toggle') }
})

vi.mock('@renderer/components/chat/shell/ConversationStageCenter', async () => {
  const React = await import('react')
  return {
    default: ({ main, composer }: { main: React.ReactNode; composer: React.ReactNode }) =>
      React.createElement('div', null, main, composer)
  }
})

vi.mock('@renderer/components/composer/ComposerSurfaceFrame', async () => {
  const React = await import('react')
  return { ComposerTextInput: (props: Record<string, unknown>) => React.createElement('textarea', props) }
})

vi.mock('@renderer/components/SendMessageButton', async () => {
  const React = await import('react')
  return { default: () => React.createElement('button', { type: 'button', disabled: true }) }
})

import BatchChatPage from '../BatchChatPage'

describe('BatchChatPage', () => {
  beforeEach(() => {
    mocks.openSettingsTab.mockClear()
  })

  it('opens the Batch Provider settings from the Configure providers action', () => {
    render(<BatchChatPage />)

    const button = screen.getByTestId('batch-chat-configure-providers')
    expect(button.textContent).toBe('Configure providers')
    fireEvent.click(button)

    expect(mocks.openSettingsTab).toHaveBeenCalledWith('/settings/batch-provider')
  })
})
