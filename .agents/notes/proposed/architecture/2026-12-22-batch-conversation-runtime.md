# Agent Note: Batch conversation runtime

Status: proposed

English | [中文](2026-12-22-batch-conversation-runtime.zh.md)

## Problem

Batch Chat has providers (`batch_provider`) but no way to send a turn, carry prior context, persist the exchange, or watch a remote Batch API job. The first runtime iteration must turn the existing conversation shell into a durable batch conversation surface while staying inside the repository's data, IPC, file, AI, and job-runner contracts.

Batch turns differ from chat turns: they are one non-streaming JSONL line per turn, the request returns a remote batch id immediately, and the visible result arrives only after polling and downloading output files. Restarting the app must not lose a job or duplicate a poll. Every new turn must submit the same-session history, not just the last message.

This note covers the conversation runtime only. Streaming chat inside Batch Chat, fork-on-new-chat sessions, chat-provider eligibility/pricing, usage/cost attribution to `ai_usage_record`, and live provider connection testing are non-goals. Batch turn usage stays on `batch_session_message.stats`; only compaction may call the normal one-shot AI pipeline (and therefore touch `ai_usage_record`).

## Proposal

### Persist five additive batch tables

Add migration `0065_chief_odin` with `batch_session`, `batch_session_message`, `batch_request`, `batch_request_file`, and `batch_session_message_file_ref`. Sessions store provider, optional model/model-id, endpoint, JSON settings, JSON compaction settings, order key, and last activity. Messages store `(session_id, turn_index)` unique ordering, role, JSON message data, derived searchable text, status, request/model/stat/compaction columns, and timestamps.

`batch_request` stores one durable remote submission: status draft through terminal (`completed`, `failed`, `expired`, `cancelled`), remote ids, file ids, poll schedule, counts, usage, error, idempotency key, and cancel intent. `batch_request_file` records input/output/error `FileEntry` rows by role. A partial unique index prevents duplicate active polls per `idempotency_key`; CHECK constraints enforce terminal states clearing `next_poll_at`, remote ids outside pre-submit states, and a minimum 15 s poll interval. File references register through the existing persistent file-ref system so attachments and artifacts participate in cleanup.

Turn indices are deterministic: user turns start at 0, assistant placeholders occupy the next index, and the compaction summary is a single system row at `turn_index=-1`. Session mode A is used: every new turn submits the complete prior successful history of the same session; no fork-on-new-chat or `forked_from_session_id` exists.

### Build and submit one JSONL request per turn

`BatchSubmitService` validates the active request, session, provider, and endpoint, checks for a duplicate active submission in the same serialized write transaction, optionally runs auto-compaction, then inserts the user and assistant rows plus one input JSONL `FileEntry`. The JSONL line is `{ custom_id: <request id>, method: "POST", url: <session endpoint>, body: { model, messages, stream:false, max_tokens? } }`.

`BatchHistoryBuilder` combines the session system prompt, the newest compaction summary, and only prior successful user/assistant pairs; failed turns are excluded. `BatchAttachmentMaterializer` converts text, file, and image parts to OpenAI-compatible content, extracts document text when possible, and marks omitted unsupported images without dropping the turn. `BatchInputBuilder` resolves the model and estimates context before transport upload.

The OpenAI-compatible transport (`src/main/ai/batch/transports`) uploads multipart JSONL with `purpose=batch`, creates/retrieves/cancels batches, and downloads output/error files using bearer auth plus provider extra headers. Remote statuses map directly; unknown statuses keep the previous local status. Transport errors carry status/code/category/retryable/truncated body and are never logged with secrets.

### Poll durably with JobManager recovery

`BatchRequestService` owns request transitions, one forced poll per job, backoff, settlement, and terminal no-ops. Transient network/5xx/429 failures increment `poll_attempts`, set a bounded exponential backoff, keep the request non-terminal, and reschedule. Non-retryable failures mark the request failed and replace the assistant placeholder with an error result. Completed batches parse only the matching `custom_id`, download output/error into local file entries, settle request counts/usage/completed-at, and replace the assistant `batch-status` part with `batch-result`.

The `BatchPollService` handler type `batch.poll` runs on the existing JobManager queue `batch.poll` with idempotency key `batch-poll:<requestId>`. The handler performs exactly one forced poll and `onSettled` re-enqueues the next delayed poll for non-terminal requests. On startup, `resumePendingPolls` sweeps non-terminal requests, skips terminal and cancel-failed requests, and re-arms `next_poll_at`. Manual poll, cancel, interval changes, and resume are idempotent against in-flight maps and terminal states. Cancel before upload settles locally; cancel after upload calls the transport and tolerates failure by keeping the request polling.

### Compact with the quick model, once per covered history

Auto-compaction runs before submit when estimated tokens exceed the configured share of the model context window. Compaction resolves the session quick model, then `feature.quick_assistant.model_id`, then `chat.default_model_id`; no usable model is an explicit `INVALID_OPERATION`. The quick model runs through `AiService.generateText` with a utility task, no tools, and no streaming. The newest system compaction row is updated in place with the summary and covered turn index; original turns are never deleted. History built after compaction skips pairs covered by that summary. Compaction failure aborts submit before any provider batch call.

### Surface the conversation with a polling card

`BatchChatPage` uses real session/message/request/provider/model data: session list and new chat, model selector, text/file/image composer with internal file entries (`delete_when_unreferenced`), send gating, event-driven refetch on `batch.*` broadcasts, and translated errors. `BatchMessageList` renders system compaction summaries, user attachments, assistant polling cards, completed results with token counts and artifact download, and failed/cancelled results with resume. `BatchPollingCard` shows live status, counts, remote id, error, a countdown anchored to `nextPoll_at`, poll-now/cancel/resume actions, and interval presets. There is no streaming UI.

### Notifications and error taxonomy

Post-commit `notifyDataApiDataChange` and typed `batch.*` IPC broadcasts keep DataApi caches and the conversation shell current. `classifyErrorCategory` drives retryable vs fatal classification. Session/message/file ownership stays in `BatchSessionService`, request/poll ownership in `BatchRequestService`, submit orchestration in `BatchSubmitService`, and compaction in `BatchCompactionService`.

## Alternatives considered

- Reuse chat `message`/`request` tables with a batch flag: rejected because turn pairs, remote status polling, JSONL input, request files, and terminal state rules have different invariants from chat messages.
- Fork a new session per send: rejected because session mode A explicitly requires same-session continuation and full prior successful history.
- A renderer timer polling directly: rejected because restart recovery, idempotency, and backoff belong in the main process durable JobManager.
- Write batch usage to `ai_usage_record` during submit/poll: rejected because batch tokens are recorded on `batch_session_message.stats`; only the normal one-shot compaction path may write usage records.
- Stream deltas from a fake local stream: rejected because the Batch API has no streaming; the assistant placeholder receives one settled result.

## Acceptance criteria

- AC1 — Migration `0065` additively creates the five batch tables, constraints, indexes, and file-ref registrations while preserving existing rows. (verification: unit — migration upgrade test)
- AC2 — Session CRUD, message turn ordering, attachment refs, and DataApi notifications are covered without touching `ai_usage_record` for batch turns. (verification: unit — BatchSessionService tests)
- AC3 — Submit persists one active request idempotently, uploads JSONL with full prior successful history, creates input/output file roles, and enqueues a delayed `batch.poll` job. (verification: unit — BatchSubmitService tests)
- AC4 — Polling maps remote statuses, honors `next_poll_at` unless forced, backs off transient failures without terminal state changes, and treats terminal requests as no-ops without extra network calls. (verification: unit — BatchRequestService tests)
- AC5 — Completion parses only the matching `custom_id`, fails on malformed or unmatched output, settles counts/usage/assistant result, and downloads artifacts as local files. (verification: unit — BatchRequestService tests)
- AC6 — Cancel before submit is local; after submit it calls the transport; cancel failures keep the request non-terminal and rescheduled; resume and interval changes are validated. (verification: unit — BatchRequestService tests)
- AC7 — Transport multipart upload, bearer auth, extra headers, unknown-status preservation, and truncated non-retryable error bodies are covered with mocked fetch only. (verification: unit — transport tests)
- AC8 — Auto-compaction uses the quick-model resolution chain, writes one system row per session, preserves original turns, skips covered history, and aborts submit on failure. (verification: unit — compaction/history tests)
- AC9 — The renderer page and polling card expose stable test ids, countdown/actions, event-driven refetch, attachments, model selection, results, and no streaming UI. (verification: renderer — component/page tests)
- AC10 — All new user-visible strings are translated in every locale with no `[to be translated]` placeholders. (verification: locale audit)
- AC11 — Batch turn usage remains on `batch_session_message.stats`; no batch transport path writes `ai_usage_record`. (verification: unit — compaction usage assertion and source review)
- AC12 — No network call occurs outside explicit batch transport/compaction paths in tests and default mocks. (verification: unit — mocked-fetch tests)

## Risks

Remote Batch APIs may evolve field names; the transport isolates that in one module, and unknown statuses deliberately preserve local state. A malformed output file can terminate a request as failed even when the remote batch completed, so the error result and artifact download are the recovery surface. Compaction quality depends on quick-model availability and context estimation; forcing compaction is explicit and failure aborts before provider submission. Attachment extraction is best-effort by design and records omission notes rather than failing turns. Long-running jobs rely on JobManager persistence; startup sweeps can only re-arm what is persisted as non-terminal, so external deletes of request rows would orphan messages by design of the migration constraints.
