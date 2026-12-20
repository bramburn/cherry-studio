# Batch conversation runtime

Main-process runtime for OpenAI-compatible Batch API conversations.

- `transports/` contains the provider transport contract, OpenAI-compatible HTTP transport, and registry. Transport calls are the only network boundary for batch jobs.
- `BatchHistoryBuilder.ts` builds same-session history from prior successful pairs plus the newest compaction summary; failed turns are excluded.
- `BatchInputBuilder.ts` resolves the turn model and serializes the one-line Chat Completions JSONL body.
- `BatchAttachmentMaterializer.ts` converts text/file/image parts into compatible content and records omitted-attachment notes.
- `BatchOutputParser.ts` parses downloaded JSONL and selects only the matching `custom_id`.
- `BatchCompactionService.ts` summarizes earlier turns with the configured quick model through the normal one-shot `AiService.generateText` path; it is the only batch runtime code allowed to touch `ai_usage_record`.
- `BatchPollService.ts` registers the durable `batch.poll` JobManager handler and re-arms pending requests on startup.

Services that own persistence and state transitions live in `src/main/data/services/Batch{Session,Submit,Request}Service.ts`. Batch turn usage is stored on `batch_session_message.stats`, never written directly to `ai_usage_record`. Keep batch transport tests mocked; do not add live network calls.
