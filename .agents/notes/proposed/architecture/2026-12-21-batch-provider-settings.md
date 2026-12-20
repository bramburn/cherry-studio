# Agent Note: Batch Provider configuration settings

Status: proposed

English | [中文](2026-12-21-batch-provider-settings.zh.md)

## Problem

Batch Chat has a placeholder page and no configured Batch API targets. Batch jobs have a different shape from chat providers: they need a base URL, separate batches and files endpoints, a completion window, long request timeouts, a poll interval, extra headers, and notes. Reusing `user_provider` rows would carry chat-only fields and lifecycle assumptions into the batch pipeline, while storing this configuration outside SQLite would make migrations, ordering, and renderer cache convergence harder.

This note covers only the provider configuration layer. Batch job creation, polling, file upload/JSONL handling, conversation wiring, per-model eligibility/pricing, live connection tests, and usage/cost attribution are explicit non-goals.

## Proposal

### Store batch providers in a dedicated table

Add a `batch_provider` SQLite table through an additive migration (`0064`). Each row holds `id`, `type` (`openai` built-in or `custom`), `name`, JSON `api_keys`, JSON `settings`, `is_enabled`, `is_builtin`, fractional `order_key`, and timestamps. Case-insensitive unique names prevent confusing duplicates; CHECK constraints validate the type, non-empty name, and non-empty `settings.baseUrl`.

`settings` is stored as JSON with `baseUrl` required and optional `batchesPath`, `filesPath`, `defaultCompletionWindow`, `timeout`, `pollIntervalMs`, `extraHeaders`, and `notes`. PATCH applies RFC 7396 merge-patch semantics: omitted keys survive, `null` removes optional keys, and `baseUrl` cannot be removed. Reads validate the merged settings against the strict schema.

### Lazily seed and protect the built-in OpenAI provider

`BatchProviderService.ensureBuiltin()` seeds one disabled OpenAI row inside the serialized write transaction when no built-in row exists. It is idempotent and runs on the first read/write path that needs it. The built-in row can be edited, reconfigured with a proxy base URL, and enabled or disabled, but deletion is rejected with a typed `INVALID_OPERATION` error. Custom rows are deletable. Callers cannot create another `openai` provider.

The service uses the repository's named-singleton pattern, `withWriteTx`, order-key helpers, typed `DataApiErrorFactory` errors, and post-commit data-change notifications. API-key sub-resources return the parent `BatchProvider` so renderer state refreshes in one round trip.

### Configure providers from a dedicated settings section

Register "Batch Provider" immediately below "Model Provider" in the settings menu. The page lists providers with a built-in badge, enable switch, and custom-only delete action, plus an "Add Batch Provider" create drawer. The editor auto-saves fields on blur; advanced fields (timeout, poll interval, extra headers, notes) are collapsed by default. Validation rejects invalid http(s) URLs, blank names, non-positive timers, and malformed header JSON before issuing a PATCH. The in-flight switch is disabled until its PATCH settles.

Batch Chat links to this page with a "Configure providers" action. Settings search indexes the page fields and each indexed anchor exists in the rendered TSX. User-visible strings are translated in every renderer locale without placeholder values.

### Keep the layer network-free

This iteration performs no request to `/v1/batches`, `/v1/files`, or any upload endpoint. It only persists and edits configuration. Connection testing and batch lifecycle execution arrive in later iterations and should consume the stored provider records rather than duplicating settings.

## Alternatives considered

- Reuse `user_provider` rows with extra fields: rejected because chat endpoints, model catalogs, and provider presets do not fit Batch API configuration and would couple independent lifecycles.
- Store batch providers in preferences or flat files: rejected because lists need ordering, constraints, and SQLite migration behavior shared with other business data.
- Seed the built-in provider eagerly at app startup: rejected to avoid touching databases that never use Batch features; lazy seeding is idempotent and keeps startup cheap.
- Make the built-in OpenAI row undeletable by convention only: rejected because the API must return a typed error and tests should pin the protection.

## Acceptance criteria

- AC1 — Settings navigation shows "Batch Provider" immediately below "Model Provider", pinned by an ordering test. (verification: renderer — settings menu test)
- AC2 — Migration `0064` creates `batch_provider` additively with type, name, and base-URL checks while preserving pre-existing rows. (verification: unit — migration upgrade test)
- AC3 — The built-in OpenAI provider is seeded lazily once, disabled by default, editable and disableable, and deletion is rejected with `INVALID_OPERATION`. (verification: unit — service tests)
- AC4 — Custom providers support create/read/update/delete and ordering; duplicate names conflict case-insensitively and caller-created `openai` providers are rejected. (verification: unit — service tests)
- AC5 — Settings PATCH uses merge-patch semantics, preserves omitted keys, removes keys on `null`, and rejects blank or non-http(s) base URLs. (verification: unit — service tests)
- AC6 — API-key sub-resources add/list/update/replace/delete keys and return the updated parent provider. (verification: unit — service tests)
- AC7 — The renderer list shows the built-in badge, hides delete for built-ins, disables the switch in flight, and the editor auto-saves with validation and collapsed advanced fields. (verification: renderer — component tests)
- AC8 — The configuration layer issues no network request to batch, file, or upload endpoints. (verification: unit — static source assertion)
- AC9 — Settings search entries for the page resolve to existing DOM anchors and all new locale keys are translated without `[to be translated]` placeholders. (verification: renderer — search index tests and locale checks)
- AC10 — Batch Chat's "Configure providers" action opens the Batch Provider settings route. (verification: renderer — route/menu test and manual check)

## Risks

The schema is intentionally small and may need additive fields when the batch execution pipeline lands; migrations should remain additive and preserve existing rows. The `settings` JSON column relies on service-level validation plus a base-URL CHECK constraint, so direct SQL writes can still create syntactically valid but semantically odd payloads. The OpenAI built-in assumes `https://api.openai.com/v1` with `/batches` and `/files`; providers requiring different authentication (for example Azure-style query parameters) may need future headers or auth fields. No network behavior exists yet, so verification cannot prove live compatibility with a real Batch API.
