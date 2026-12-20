---
name: ai-request-pipeline
description: Add or edit AI request/completion code in Cherry Studio — sending model requests (chat streams, one-shot text, embeddings, images, translation) and processing completions (streams, deltas, listeners, persistence). Use when adding a new model call, a new `ai.*` IpcApi route, changing stream dispatch or completion listeners, or when asked where request/response code lives and which design pattern it follows.
---

# AI Request / Completion Pipeline

The opinionated map of Cherry Studio's request/completion code: where requests
are sent, where completions are processed, which design pattern each layer
uses, and the checklists for adding or editing code in it. Read this before
touching `src/main/ai/`, `src/shared/ipc/schemas/ai.ts`, `src/main/ipc/handlers/ai.ts`,
or `src/renderer/services/aiTransport/`.

## Step 0 — Pick the request path first

Every model call belongs to exactly one path. Do not invent a new transport.

| Need | Path | Route(s) | Owner |
|---|---|---|---|
| Chat / agent turn with a UI topic (streaming, tools, approvals) | Stream dispatch | `ai.stream.open` / `ai.stream.attach` / `ai.stream.detach` / `ai.stream.abort` | `AiStreamManager` |
| One-shot text from the renderer (no topic) | One-shot | `ai.text.generate` (add `requestId` + `streamDeltas` for cancellable/progressive), `ai.text.abort` | `AiService.generateText` |
| Embeddings | One-shot | `ai.embedding.embed_many` | `AiService.embedMany` |
| Image generation | One-shot | `ai.image.generate` / `ai.image.abort` | `AiService.runImageRequest` |
| Streaming translation (no topic) | Micro-domain stream | `translate.open` — `streamId` must be `translate:`-prefixed; chunks ride the shared `ai.stream_*` events keyed by streamId | `translateService` |
| Model catalog / reachability probe | One-shot | `ai.provider.model.list` / `ai.provider.model.check` | `AiService.listModels` / `checkModel` |
| Headless main-initiated turn (IM channel, scheduled job) | Stream dispatch, no IPC | call `AiStreamManager.dispatchCommand` directly with `headless: true` | `ChannelAdapterListener` / job handlers |

If the answer is "a chat-like turn with a topic", it is the stream dispatch
path even when you only need a single reply. If the answer is "a utility call
with no topic and no tools", it is a one-shot.

## The three layers

```text
SEND        renderer command hook → StreamDispatchService / ipcApi.request
            → src/renderer/ipc/ipcApi.ts (typed facade, zod types only)
            → src/preload/ipc.ts (generic bridge — single ipc-api:request channel)
            → src/main/ipc/IpcApiService.ts → IpcRouter.ts (route lookup + zod input parse)
            → src/main/ipc/handlers/ai.ts (THIN: senderId→WebContents, error translation, delegate)

EXECUTE     AiStreamManager.dispatchCommand (stream) / AiService (one-shot)
            → admission gate → ChatContextProvider chain (persistent / temporary / agent-session)
            → AiService.streamText → buildAgentParamsFor (params pipeline + RequestFeature[])
            → new Agent(...) → agent.stream(messages, signal) → UIMessageChunk stream
            (agent-session runtimes: AgentSessionRuntimeService.openTurnStream instead)

PROCESS     AiStreamSource = chunks | messages
            → pipeStreamLoop (TEE: broadcast branch + accumulator → CherryUIMessage)
              or pipeMessageStream (native runtimes)
            → StreamListener fan-out: WebContentsListener (→ ai.stream.chunk/done/error),
              PersistenceListener (SQLite on terminal), SseListener, ChannelAdapterListener
            → renderer: MessageProjectionService overlay + useQuery DB revalidation
```

### File map (the only places to look)

| Concern | File |
|---|---|
| Route contracts (single source of truth for request/response shapes) | `src/shared/ipc/schemas/ai.ts` (`aiRequestSchemas`, `AiEventSchemas`), `src/shared/ipc/define.ts` (`defineRoute`) |
| Shared transport payloads | `src/shared/ai/transport/stream.ts` (`AiStreamOpenRequest`, `StreamChunkPayload`, `AiStreamAttachResponse`, …) |
| Thin IPC handlers | `src/main/ipc/handlers/ai.ts` (registration: `handlers/ipcHandlers.ts`) |
| Renderer dispatch / observation | `src/renderer/services/aiTransport/StreamDispatchService.ts`, `MessageProjectionService.ts`; command hooks in `src/renderer/hooks/` |
| Stream registry & dispatch | `src/main/ai/streamManager/AiStreamManager.ts`, `admission.ts`, `context/dispatch.ts` |
| Request building & provider call | `src/main/ai/AiService.ts` (`streamText`, `generateText`, `runTextRequest`, `embedMany`, `runImageRequest`) |
| Agent loop / hooks | `src/main/ai/runtime/aiSdk/Agent.ts`, `params/buildAgentParams.ts`, `params/features/` |
| Provider adapter selection | `src/main/ai/provider/endpoint.ts` (`adapterFamily` per endpoint) |
| Completion consumers | `src/main/ai/streamManager/listeners/` (implement `StreamListener` from `streamManager/types.ts`) |
| Stream piping | `src/main/ai/streamManager/pipeStreamLoop.ts` (chunks), `pipeMessageStream.ts` (native) |

## Design patterns (why the code looks like this)

1. **Typed RPC facade over one IPC channel** — a route is a
 `{input, output}` zod pair via `defineRoute`; the single `ipc-api:request`
 channel is demuxed by route key; input validation is always on; results ride
 an `IpcResult` envelope; failures are typed `IpcError`s with domain codes.
 Adding a route changes **2 files** (schema + handler) — preload and the
 channel enum never change.
2. **Thin handler / service delegation** — handlers only adapt transport
 concerns (`senderId` → `WebContents`, domain error → `IpcError` via
 `exposeAiError` / `exposeAiStreamAdmission`) and delegate through
 `application.get('XxxService')`. Business logic never lives in a handler.
3. **Command pattern (discriminated union)** — stream requests are one
 command object discriminated by `trigger`: `submit-message`,
 `regenerate-message`, `edit-agent-message`, plus main-only
 `continue-conversation` and `steer-continuation`
 (`MainDispatchRequest` in `streamManager/context/dispatch.ts`).
4. **Registry + admission gate + per-topic mutex** — `AiStreamManager`
 owns the `topicId → ActiveStream` map; `admission.ts` rejects conflicting
 dispatches (`TOPIC_BUSY`, `SINGLE_MODEL_REQUIRED`, …); `prepareDispatch →
 send` is serialized per topic so two opens cannot both see "no live stream".
5. **Context-provider chain** — the first `ChatContextProvider` whose
 `canHandle(topicId)` matches owns persistence and listener setup
 (persistent chat / temporary chat / agent session).
6. **Observer fan-out with replay** — `StreamListener`
 (`onChunk`/`onDone`/`onPaused`/`onError`/`isAlive`) fans one execution out
 to windows, persistence, SSE, and channels. `ai.stream.attach` returns
 buffered chunks + replay watermarks so late joiners miss nothing;
 finished streams linger for a grace period before eviction.
7. **Tee (dual-branch streaming)** — `pipeStreamLoop` tees the provider
 stream: one branch broadcasts chunks to listeners, one accumulates the final
 `CherryUIMessage` via `readUIMessageStream`. Upstream failure closes the
 input boundary so queued content still drains.
8. **Provider adapter** — `adapterFamily` is read from the endpoint config
 (not provider-id heuristics) to pick the `@ai-sdk/*` package per request.
9. **Feature/hook composition** — per-request behavior (Anthropic cache,
 retry, usage capture, reasoning extraction) is a `RequestFeature[]` folded
 by `composeHooks` with deterministic ordering. Never mutate `RequestScope`.
10. **`wrapModel` retry/fallback** — model-level retry and fallback models
 wrap the model below the Agent loop; the loop itself never retries.
11. **Abort registry** — cancellable one-shots pair `requestId` with
 `AiService.abortRequest(requestId)` (`runWithAbort`).
12. **Main-as-writer + renderer overlay** — main owns persistence and
 approval state; the renderer keeps an optimistic overlay
 (`MessageProjectionService`) reconciled by `useQuery`, never authoritative.

## How to add / edit

### A. New AI capability exposed to the renderer (one-shot)

1. Declare the route in `src/shared/ipc/schemas/ai.ts` with `defineRoute`
 (input `z.strictObject`, explicit output). Register in
 `src/shared/ipc/schemas/ipcSchemas.ts`. Route names are dot snake_case
 (`ai.<resource>.<verb>`); payload fields stay camelCase.
2. Implement the thin handler in `src/main/ipc/handlers/ai.ts`:
 resolve `senderId` → WebContents only if streaming back to the caller;
 wrap the service call in `exposeAiError`; delegate to
 `application.get('AiService')` or the owning service. Register in
 `handlers/ipcHandlers.ts` (miss a route → compile error).
3. Renderer: `ipcApi.request('ai.…')`. For progressive results add
 `requestId` + `streamDeltas` to the request, emit `IpcApiService.send(senderId, 'ai.text.delta', …)` from the handler, and subscribe with
 `useIpcOn`. Pair every cancellable call with an `ai.*.abort` route.
4. Domain failures: throw `IpcError` with codes from
 `src/shared/ipc/errors/ai.ts` (never framework codes — the router owns
 those). Tests target the handler, not the schema
 (see `docs/dev/references/ipc/ipc-usage.md`).

### B. New one-shot operation in `AiService`

Add a method next to its siblings (`generateText` / `runTextRequest` /
`embedMany` / `runImageRequest`): request + result interfaces near the top of
the file, `runWithAbort` for cancellation, `buildAgentParamsFor` for params,
an `AiPlugin` for usage capture, and register the operation in
`BILLABLE_AI_OPERATIONS` (`src/main/ai/hooks/billingHook.ts`) if it is billed.

### C. New chat-stream behavior (params, features, tools)

1. Per-request behavior → a `RequestFeature` under
 `src/main/ai/runtime/aiSdk/params/features/`, contributed from
 `buildAgentParams`; hooks fold through `composeHooks`. Read
 `docs/dev/references/ai/params-pipeline.md` first.
2. Tools → `src/main/ai/tools/` (registry + adapters); approval-gated tools
 declare `needsApproval`.
3. Never inject mid-stream into `Agent.stream` — steering is queue + clean
 yield + chained continuation (see `docs/dev/references/ai/agent-loop.md`).
4. Provider quirks → endpoint config / `adapterFamily`, never request-time
 provider-id branches.

### D. New completion consumer (listen to a running stream)

Implement `StreamListener` in `src/main/ai/streamManager/listeners/` and
register it where listeners are built (`prepareDispatch` / lifecycle). Rules:
`isAlive()` must reflect real liveness (returning `false` removes the
listener); use `terminalPhase` to order persistence before notifications;
high-frequency chunks go to a **directed** `send(windowId, …)` per attached
window — never `broadcast` (O(windows × frequency) fan-out).

### E. Renderer observation

Subscribe before dispatching: `ai.stream.attach` first (returns buffered
chunks + replay watermark), then `useIpcOn('ai.stream.chunk' |
'ai.stream.done' | 'ai.stream.error')` → `MessageProjectionService` overlay →
DB revalidation via `useQuery('/topics/:topicId/messages')`. Topic-level
status rides the shared cache key `topic.stream.statuses.<topicId>`.

### F. New left-menu feature entry (sidebar app) — worked example: Batch Chat

A new feature that lives in the left menu next to Chat and Scheduled tasks is a
sidebar app. All registration points (Batch Chat = id `batch_chat`, route
`/app/batch-chat`, inserted between `assistants` and `scheduled_tasks`):

1. **Identity union** — add the id to `SIDEBAR_FAVORITES` in
   `src/shared/data/preference/preferenceTypes.ts`.
2. **Canonical sidebar order** — add `{ id, routePrefix }` to
   `SIDEBAR_APP_DEFINITIONS` in `src/renderer/utils/sidebar.ts` (this array is
   the sidebar order and preference default source). If the entry must pin
   below Chat, add it to `SHORTCUT_ANCHOR_IDS` in the same file.
3. **Icons** — `SIDEBAR_ICON_COMPONENTS` in
   `src/renderer/components/app/sidebarIcons.tsx` is keyed by `SidebarAppId`
   (compile error if missing); add `ROUTE_ICONS` in
   `src/renderer/components/layout/tabIcons.ts`; add an asset under
   `src/renderer/assets/images/apps/launchpad-<id>.svg` and register it in
   `APP_ICON_SOURCES` of `src/renderer/pages/launchpad/LaunchpadPage.tsx`.
4. **Labels and routes** — add the id → i18n key to both maps in
   `src/renderer/i18n/label.ts` (e.g. `title.batch_chat`), add the key to
   `src/renderer/i18n/locales/en-us.json` and run `pnpm i18n:sync`; add the
   route to `routeTitleKeys` in `src/renderer/utils/routeTitle.ts`,
   `ROUTE_LABELS` in `src/renderer/components/chat/messages/tools/NavigateTool.tsx`,
   and `KNOWN_NAVIGATION_ROUTES` in `src/shared/utils/navigationPath.ts`.
5. **Route + page** — create `src/renderer/routes/app/<kebab>.tsx` with
   `createFileRoute('/app/<kebab>')` and a page under
   `src/renderer/pages/<feature>/`; regenerate `src/renderer/routeTree.gen.ts`
   (the `tanstackRouter` vite plugin does this on dev/build; a one-off
   `@tanstack/router-generator` run works too).
6. **Default shortcut + existing users** — add the default shortcut entry to
   `ui.sidebar_shortcut` in `scripts/data-classify/data/target-key-definitions.json`
   and run `pnpm data:generate`; add an `ISeeder` under
   `src/main/data/db/seeding/seeders/` (mirror `batchChatShortcutSeeder.ts`) to
   insert it once into existing users' `ui.sidebar_shortcut` without reordering,
   and register it in `seederRegistry.ts`; update the expected default list in
   `src/shared/data/preference/__tests__/preferenceSchemas.test.ts` and add a
   seeder test.

**Batch-call execution (placing the runner behind the entry).** For an
ephemeral UI-driven batch, let the renderer fan out one-shot calls:
`ipcApi.request('ai.text.generate', { requestId, streamDeltas: true, ... })` with
bounded concurrency, `useIpcOn('ai.text.delta')` for progressive text, and
`ai.text.abort` per `requestId`. If the batch must survive window close or be
scheduled, promote it to a main-process lifecycle service that calls
`AiService.runTextRequest` / `AiService.streamText`, persists rows through
DataApi (new migration), and pushes progress with directed
`IpcApiService.send(windowId, …)` — main owns persistence, the renderer keeps
only an optimistic overlay.

## Invariants (do not break)

- Route input validation is always on; there is no skip-validation knob.
- One `ActiveStream` per `topicId`; subscribers are equal — no "owner" window.
- Main owns persistence and approval state; the renderer never writes
 `approved`/`denied` parts or final messages.
- Adapter family comes from the endpoint config, not provider heuristics.
- Features must not mutate `RequestScope`; `tools/applies` predicates stay pure.
- `Agent.stream` is single-pass: no mid-flight message injection.

## Deep references

- `docs/dev/references/ai/README.md` — entry point, code map, turn flow
- `docs/dev/references/ai/core-architecture.md` — end-to-end chat turn
- `docs/dev/references/ai/stream-manager.md` — registry, listeners, steering, replay
- `docs/dev/references/ai/agent-loop.md` — `Agent.stream`, hooks, error semantics
- `docs/dev/references/ai/params-pipeline.md` — `RequestFeature` composition
- `docs/dev/references/ai/ipc-transport.md` — renderer commands and projection
- `docs/dev/references/ipc/README.md` + `ipc-usage.md` — IpcApi framework and add-a-route how-to
