import { createFileRoute } from '@tanstack/react-router'

import BatchChatPage from '@renderer/pages/batchChat/BatchChatPage'

export const Route = createFileRoute('/app/batch-chat')({
  component: BatchChatPage
})
