import { createFileRoute } from '@tanstack/react-router'

import { BatchProviderSettingsPage } from '@renderer/pages/settings/BatchProviderSettings'

export const Route = createFileRoute('/settings/batch-provider')({
  component: BatchProviderSettingsPage
})
