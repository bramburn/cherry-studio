# Batch Chat

Conversation shell for Batch API sessions.

- `BatchChatPage.tsx` owns session selection, model selection, composer text/file/image intake, message/request queries, and runtime actions.
- `components/BatchMessageList.tsx` renders system compaction summaries, user attachments, assistant polling cards, settled results/artifacts, and failed/cancelled recovery.
- `components/BatchPollingCard.tsx` shows live status, request counts, remote id, countdown to `nextPollAt`, poll-now/cancel/resume actions, and interval presets.
- `src/renderer/hooks/useBatchSession.ts` wraps DataApi queries/mutations and IPC events (`batch.session.updated`, `batch.message.updated`, `batch.message.removed`, `batch.request.updated`).

Batch turns are not streamed; the UI updates on broadcasts and refetches. Attachments create internal file entries with `delete_when_unreferenced`. Every user-visible string must be translated in every renderer locale; keep stable `batch-*` test ids when changing markup.
