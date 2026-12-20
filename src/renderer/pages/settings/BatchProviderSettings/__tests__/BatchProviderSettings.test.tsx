import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { settingsMenu } from '@renderer/components/settingsMenu'
import { getSettingDomId } from '@renderer/pages/settings/settingsSearch/types'
import type { BatchProvider } from '@shared/data/types/batchProvider'

import { entries as searchEntries, route as searchRoute } from '../batchProvider.search'
import BatchProviderSettingsPage from '../BatchProviderSettingsPage'
import BatchProviderCreateDrawer from '../components/BatchProviderCreateDrawer'
import BatchProviderEditor from '../components/BatchProviderEditor'
import BatchProviderList from '../components/BatchProviderList'

vi.mock('react-i18next', async () => {
  const en = (await import('@renderer/i18n/locales/en-us.json')).default as Record<string, string>
  return {
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        let text = en[key] ?? key
        if (options) {
          for (const [k, v] of Object.entries(options)) text = text.replaceAll(`{{${k}}}`, String(v))
        }
        return text
      }
    })
  }
})

vi.mock('@renderer/pages/settings/ProviderSettings/primitives/ProviderSettingsDrawer', async () => {
  const React = await import('react')
  return {
    default: (props: { open: boolean; title?: ReactNode; footer?: ReactNode; children?: ReactNode }) =>
      props.open
        ? React.createElement(
            'div',
            { 'data-testid': 'batch-provider-create-drawer' },
            props.title,
            props.children,
            props.footer
          )
        : null
  }
})

const mocks = vi.hoisted(() => ({
  useBatchProviders: vi.fn(),
  useBatchProvider: vi.fn(),
  useBatchProviderMutations: vi.fn(),
  useBatchProviderActions: vi.fn(),
  confirmShow: vi.fn(async (options?: { action?: () => unknown }) => {
    await options?.action?.()
    return true
  })
}))

vi.mock('@renderer/hooks/useBatchProvider', () => ({
  useBatchProviders: (...args: any[]) => mocks.useBatchProviders(...args),
  useBatchProvider: (...args: any[]) => mocks.useBatchProvider(...args),
  useBatchProviderMutations: (...args: any[]) => mocks.useBatchProviderMutations(...args),
  useBatchProviderActions: (...args: any[]) => mocks.useBatchProviderActions(...args)
}))

vi.mock('@renderer/components/popups/ConfirmActionPopup', () => ({
  default: { show: mocks.confirmShow }
}))

function makeProvider(overrides: Partial<BatchProvider> = {}): BatchProvider {
  return {
    id: 'builtin',
    type: 'openai',
    name: 'OpenAI',
    apiKeys: [],
    settings: { baseUrl: 'https://api.openai.com/v1', batchesPath: '/batches' },
    isEnabled: false,
    isBuiltin: true,
    orderKey: 'a0',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

const builtin = makeProvider()
const custom = makeProvider({
  id: 'custom',
  type: 'custom',
  name: 'Acme Batch',
  isBuiltin: false,
  settings: {
    baseUrl: 'https://acme.test/v1',
    batchesPath: '/batches',
    extraHeaders: { A: '1', B: '2' }
  }
})

describe('BatchProvider settings UI', () => {
  let providers: BatchProvider[]

  beforeEach(() => {
    vi.clearAllMocks()
    providers = [builtin, custom]
    mocks.useBatchProviders.mockImplementation(() => ({
      providers,
      hasLoaded: true,
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      createProvider: vi.fn(),
      isCreating: false,
      createError: undefined
    }))
    mocks.useBatchProvider.mockImplementation((id: string) => ({
      provider: providers.find((p) => p.id === id),
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      updateProvider: vi.fn().mockResolvedValue(undefined),
      isUpdating: false
    }))
    const keyMutations = {
      addApiKey: vi.fn().mockResolvedValue(undefined),
      deleteApiKey: vi.fn().mockResolvedValue(undefined),
      isAddingApiKey: false,
      isDeletingApiKey: false
    }
    mocks.useBatchProviderMutations.mockReturnValue(keyMutations)
    mocks.useBatchProviderActions.mockReturnValue({
      updateProviderById: vi.fn().mockResolvedValue(undefined),
      deleteProviderById: vi.fn().mockResolvedValue(undefined)
    })
  })

  it('renders built-in badge and hides delete for built-in rows while allowing custom delete', async () => {
    const deleteProviderById = vi.fn().mockResolvedValue(undefined)
    mocks.useBatchProviderActions.mockReturnValue({
      updateProviderById: vi.fn().mockResolvedValue(undefined),
      deleteProviderById
    })
    const onDeleted = vi.fn()

    render(
      <BatchProviderList
        providers={providers}
        selectedProviderId="builtin"
        onSelectProvider={vi.fn()}
        onAdd={vi.fn()}
        onDeleted={onDeleted}
      />
    )

    expect(screen.getByTestId('batch-provider-builtin-badge-builtin')).toBeTruthy()
    expect(screen.queryByTestId('batch-provider-delete-builtin')).toBeNull()
    expect(screen.getByTestId('batch-provider-delete-custom')).toBeTruthy()

    fireEvent.click(screen.getByTestId('batch-provider-delete-custom'))
    await waitFor(() => expect(deleteProviderById).toHaveBeenCalledWith('custom'))
    expect(onDeleted).toHaveBeenCalledWith('custom')
  })

  it('toggles a provider and disables its switch while the PATCH is in flight', async () => {
    let resolvePatch: (() => void) | undefined
    const updateProviderById = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePatch = resolve
        })
    )
    mocks.useBatchProviderActions.mockReturnValue({
      updateProviderById,
      deleteProviderById: vi.fn()
    })

    render(
      <BatchProviderList
        providers={providers}
        selectedProviderId="builtin"
        onSelectProvider={vi.fn()}
        onAdd={vi.fn()}
        onDeleted={vi.fn()}
      />
    )

    const toggle = within(screen.getByTestId('batch-provider-row-builtin')).getByRole<HTMLInputElement>('switch')
    fireEvent.click(toggle)

    expect(updateProviderById).toHaveBeenCalledWith('builtin', { isEnabled: true })
    await waitFor(() => expect(toggle.disabled).toBe(true))

    await act(async () => {
      resolvePatch?.()
    })
    await waitFor(() => expect(toggle.disabled).toBe(false))
  })

  it('saves base URL on blur and rejects an invalid URL without a PATCH', async () => {
    const updateProvider = vi.fn().mockResolvedValue(undefined)
    mocks.useBatchProvider.mockReturnValue({
      provider: custom,
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      updateProvider,
      isUpdating: false
    })

    render(<BatchProviderEditor providerId="custom" />)

    const input = screen.getByTestId<HTMLInputElement>('batch-provider-base-url-input')
    fireEvent.change(input, { target: { value: 'not-a-url' } })
    fireEvent.blur(input)
    expect(await screen.findByText('Enter a valid http(s) URL.')).toBeTruthy()
    expect(updateProvider).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'https://new.test/v1' } })
    fireEvent.blur(input)
    await waitFor(() => expect(updateProvider).toHaveBeenCalledWith({ settings: { baseUrl: 'https://new.test/v1' } }))
  })

  it('keeps advanced fields collapsed by default and sends merge patch removals for headers', async () => {
    const updateProvider = vi.fn().mockResolvedValue(undefined)
    mocks.useBatchProvider.mockReturnValue({
      provider: custom,
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      updateProvider,
      isUpdating: false
    })

    render(<BatchProviderEditor providerId="custom" />)

    const toggle = screen.getByTestId('batch-provider-advanced-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const advancedSection = screen.getByTestId('batch-provider-timeout-input').closest<HTMLElement>('.hidden')
    expect(advancedSection).not.toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    const headersInput = screen.getByTestId<HTMLTextAreaElement>('batch-provider-extra-headers-input')
    fireEvent.change(headersInput, { target: { value: '{"A":"1","C":"3"}' } })
    fireEvent.blur(headersInput)

    await waitFor(() =>
      expect(updateProvider).toHaveBeenCalledWith({
        settings: { extraHeaders: { A: '1', C: '3', B: null } }
      })
    )
  })

  it('validates the create form before calling the create mutation', async () => {
    const createProvider = vi.fn().mockResolvedValue(custom)
    mocks.useBatchProviders.mockReturnValue({
      providers,
      hasLoaded: true,
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      createProvider,
      isCreating: false,
      createError: undefined
    })
    const onCreated = vi.fn()

    render(<BatchProviderCreateDrawer open onClose={vi.fn()} onCreated={onCreated} />)

    fireEvent.change(screen.getByTestId('batch-provider-create-name'), { target: { value: 'New Batch' } })
    fireEvent.change(screen.getByTestId('batch-provider-create-base-url'), { target: { value: 'bad url' } })
    fireEvent.click(screen.getByTestId('batch-provider-create-submit'))

    expect(await screen.findByText('Enter a valid http(s) URL.')).toBeTruthy()
    expect(createProvider).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('batch-provider-create-base-url'), {
      target: { value: 'https://new-batch.test/v1' }
    })
    fireEvent.click(screen.getByTestId('batch-provider-create-submit'))

    await waitFor(() =>
      expect(createProvider).toHaveBeenCalledWith({
        type: 'custom',
        name: 'New Batch',
        settings: { baseUrl: 'https://new-batch.test/v1' }
      })
    )
    expect(onCreated).toHaveBeenCalledWith(custom)
  })

  it('places Batch Provider immediately after Model Provider in the settings menu', () => {
    const routes = settingsMenu.map((item) => item.route)
    const providerIndex = routes.indexOf('/settings/provider')
    expect(providerIndex).toBeGreaterThanOrEqual(0)
    expect(routes[providerIndex + 1]).toBe('/settings/batch-provider')
    expect(settingsMenu[providerIndex + 1].titleKey).toBe('settings.batch_provider.title')
  })

  it('indexes search entries whose DOM anchors exist in the settings TSX', () => {
    expect(searchRoute).toBe('/settings/batch-provider')
    expect(searchEntries.length).toBeGreaterThan(0)

    const sources = [
      'src/renderer/pages/settings/BatchProviderSettings/components/BatchProviderEditor.tsx',
      'src/renderer/pages/settings/BatchProviderSettings/components/BatchProviderList.tsx',
      'src/renderer/pages/settings/BatchProviderSettings/BatchProviderSettingsPage.tsx'
    ]
      .map((file) => readFileSync(resolve(file), 'utf8'))
      .join('\n')

    for (const entry of searchEntries) {
      const domId = getSettingDomId(searchRoute, entry.anchorId)
      expect(sources, `missing anchor ${domId}`).toContain(`id="${domId}"`)
    }
  })

  it('renders the settings page with the selected provider editor', () => {
    render(<BatchProviderSettingsPage />)
    expect(screen.getByTestId('batch-provider-add')).toBeTruthy()
    expect(screen.getByTestId('batch-provider-base-url-input')).toBeTruthy()
  })
})
