# Changelog

Fork-specific build and packaging changes. Append a brief summary when modifying build config.

## 2026-12-22 — Add Batch Chat conversation runtime

- New additive migration `0065_chief_odin` creates `batch_session`, `batch_session_message`, `batch_request`, `batch_request_file`, and `batch_session_message_file_ref`, and registers batch file-ref sources; existing data is preserved.
- New DataApi routes for batch sessions/messages/requests and IPC routes `batch.submit`, `batch.poll_now`, `batch.set_poll_interval`, `batch.cancel`, `batch.resume_polling`, `batch.compact`, `batch.download_artifact`, and `batch.estimate_context`; typed `batch.*` broadcasts keep renderer queries current.
- OpenAI-compatible Batch API transport uploads JSONL input, creates/retrieves/cancels batches, and downloads output/error files. `BatchSubmitService` submits full same-session prior successful history; `BatchRequestService` settles results and retries transient failures with backoff; durable `batch.poll` JobManager jobs re-arm on restart.
- Quick-model compaction summarizes earlier turns into one system row through the normal one-shot AI pipeline; batch turn usage stays on message stats and is not written to `ai_usage_record`.
- Batch Chat page now has real session/model selection, text/file/image composer with internal attachments, polling card with countdown/actions/interval presets, settled result/download, and error recovery. No streaming UI.
- Added translations for `batchChat.*` across all 18 renderer locales without placeholders, proposed architecture Agent Note, folder READMEs, and runtime/migration/transport/compaction/renderer tests.

## 2026-12-21 — Add Batch Provider settings configuration

- New `batch_provider` table + additive migration `0064_lovely_cammi` storing JSON settings, API keys, enabled/builtin flags, and order keys; built-in OpenAI row is lazily seeded and cannot be deleted.
- New DataApi endpoints `/batch-providers` CRUD, ordering, and API-key sub-resources backed by `BatchProviderService`; shared types/schemas and renderer `useBatchProvider` hooks.
- New "Batch Provider" settings section immediately below "Model Provider" with provider list, built-in badge, in-flight-safe enable switch, auto-saving editor with validation and collapsed advanced fields, create drawer, and settings search entries; Batch Chat adds a "Configure providers" deep link.
- Added `settings.batch_provider.*` and `batchChat.configure_providers` translations across all renderer locales, proposed architecture Agent Note, and service/migration/renderer tests. No batch/file network calls are made in this iteration.

## 2026-12-20 — Rebrand all app icon variations to the new fork mark

- New source art: `scripts/app-icon-source.png` (1024×1024 dark squircle with the purple heart/swirl mark, transparent corners), new generator `scripts/generate-app-icons.mjs` (node + sharp). Regenerate everything with `node scripts/generate-app-icons.mjs`; documented in AGENTS.md fork notes.
- Regenerated at their existing paths so no import/reference changes were needed: `build/icon.png` (BrowserWindow/SubWindow window icon), `build/logo.png`, `build/icons/{16,24,32,48,64,128,256,512,1024}.png` (linux), `build/icon.ico` (windows exe/window icon, 16–256 PNG-compressed entries — the previous ICO only carried 16/32/48/256), `build/icon.icns` (macOS, PNG entries ic11/ic12/ic13/ic14 + ic07/ic08/ic09/ic10; upstream's raw ARGB ic04/ic05 entries are dropped, ic11/ic12 cover those sizes), `build/tray_icon.png` (66×66 colour tray for windows/linux), `build/tray_icon_light.png` / `build/tray_icon_dark.png` (macOS menu-bar template silhouettes, white/black, derived by a saturation+luminance mask since the art is a bright mark on a near-black square), and `src/renderer/assets/images/logo.png` (renderer logo: startup splash, about, help menu, selection toolbar, extensions page).
- Not touched: `cherry-text-logo.svg` wordmark and the "Cherry Studio" strings (tray tooltip, protocol scheme, appId) — icon-only change.

## 2026-12-20 — Add the Batch Chat sidebar entry

- New sidebar app `batch_chat` ("/app/batch-chat") placed between Chat (`assistants`) and Scheduled tasks (`scheduled_tasks`): `SIDEBAR_FAVORITES` in `preferenceTypes.ts`, `SIDEBAR_APP_DEFINITIONS` + pin-anchor map in `src/renderer/utils/sidebar.ts`, `SIDEBAR_ICON_COMPONENTS` / `ROUTE_ICONS` / launchpad icon (`launchpad-batch-chat.svg`), `label.ts` + `title.batch_chat` i18n, `routeTitle.ts`, `NavigateTool.tsx`, `KNOWN_NAVIGATION_ROUTES`.
- New placeholder page `src/renderer/pages/batchChat/BatchChatPage.tsx` and route `src/renderer/routes/app/batch-chat.tsx`; route tree regenerated with the TanStack generator. The page reuses the chat shell layout: left chat-list pane (`ConversationNavigationPane`, currently an empty list placeholder) and right conversation stage (`ConversationStageCenter`) with an unwired composer box; previous-chat loading is intentionally left out until a batch chat data source exists.
- Default `ui.sidebar_shortcut` updated in `scripts/data-classify/data/target-key-definitions.json` and `preferenceSchemas.ts` regenerated; new `BatchChatShortcutSeeder` inserts the shortcut once for existing users without reordering their sidebar (registered in `seederRegistry.ts`, covered by a seeder test).
- Extended `.agents/skills/ai-request-pipeline/SKILL.md` with the sidebar-app registration checklist and the batch-call execution guidance.

## 2026-12-20 — Document AI request/completion pipeline as an agent skill

- Added `.agents/skills/ai-request-pipeline/SKILL.md` (public, synced to `.claude/skills/`): the opinionated map of request/completion code — decision tree for the six request paths (stream dispatch, one-shot text/embeddings/image, translation micro-domain, model catalog, headless channel/job turns), three-layer file map (SEND: renderer facade → preload → IpcRouter → thin handlers; EXECUTE: AiStreamManager → context providers → AiService → Agent; PROCESS: pipeStreamLoop tee → StreamListener fan-out → renderer overlay), the twelve design patterns in use, and add/edit checklists (new `ai.*` IpcApi route, new AiService one-shot, new RequestFeature/tool, new completion consumer, renderer observation) plus the pipeline invariants.
- Root `AGENTS.md`: added an `AI request/completion code` row to the architecture table pointing at the skill and the AI Reference.

## 2026-12-20 — Rename build artifacts to Plum Studio

- `electron-builder.yml`: `productName: Cherry Studio` → `Plum Studio`. That one key drives the Windows artifact filenames, the NSIS install directory, the Start Menu shortcut (`nsis.shortcutName`) and the Add/Remove Programs entry (`nsis.uninstallDisplayName`), because all of them expand `${productName}`.
- Unchanged on purpose: `win.executableName: plumstudio` (inner binary), `appId`, `nsis.guid` (in-place upgrade identity) and the `cherrystudio://` protocol scheme.
- Result of `pnpm build:win:x64`: `dist/Plum-Studio-2.2.8-win-x64-setup.exe` and `dist/Plum-Studio-2.2.8-win-x64-portable.exe` (previously `Cherry-Studio-…`); `dist/win-unpacked/plumstudio.exe` is unaffected.
- Naming chain for any future rename: `productName` → `artifactName` macro (leaves the space, e.g. `Plum Studio-2.2.8-x64-portable.exe`) → `artifactBuildCompleted` hook (`scripts/packaging/artifact-build-completed.js`), which converts spaces to dashes and inserts the `win`/`mac`/`linux` segment to produce the final `Plum-Studio-2.2.8-win-x64-portable.exe`.
- Still reads "Cherry" (not in scope of this change): packaged `package.json` `name`, so `app.getName()` still returns `CherryStudio` for window titles/menus; `linux.desktop.entry.Name`; the `mac.extendInfo` permission strings; `protocols[].name`; and the hardcoded `productName: 'Cherry Studio'` in `scripts/release/select-release-upload.js` and `scripts/release/merge-mac-manifests.js`, which would mis-compute expected release asset names if the upstream release flow is ever run.

## 2026-12-19 — Remove native system-speech helper from all builds

- Removed the `native/system-speech` workspace package (Swift + C++ speech helper, `SystemSpeechNativeClient`, tests, build scripts) and its workspace entry in `pnpm-workspace.yaml`, dependency in `package.json`, vitest project, oxlint ignore, and `build/entitlements.system-speech.plist`.
- Removed `prepareSystemSpeechHelper` (and its `before-pack` invocation) from `scripts/packaging/before-pack.js`; the Windows x64 helper exe is no longer compiled or shipped as an extra resource, and the macOS helper is no longer copied into `Contents/Helpers`.
- Removed the `system-speech` extraResources/extraFiles entries from `electron-builder.yml` (kept `mac.entitlementsInherit`) and the helper-signing branches from `scripts/packaging/mac-sign.js` (now a passthrough wrapper around the original `optionsForFile`).
- Removed `system-speech` from validation planning (`scripts/validation/plan.mjs`, `run.mjs`, `postinstall.mjs`) and lint barrel/import-boundary file globs.
- Removed the Apple/Windows system voice adapters (`src/main/ai/voice/localAdapters/{apple,windows,systemSpeech}.ts`), their registration in `localAdapters.ts`, the `APPLE_*`/`WINDOWS_*` model ids and `DEFAULT_*_LOCALE` constants in `src/shared/ai/localVoice.ts`, the apple/windows default branches in `voicePlatform.ts`, the corresponding IPC enums in `src/shared/ipc/schemas/voice.ts`, the VoiceSettings model labels, the `feature.voice.helper_file` path registry entry, and the `settings.voice.model.{apple,windows}_*` i18n keys (all locales re-synced via `pnpm i18n:sync`).
- Motivation: the Windows helper requires the VS 2022 C++ x64 + ATL toolchain, which is unavailable on this build host, blocking `pnpm build:win:x64`. Local OS speech (Windows SAPI / Apple system ASR/TTS) is disabled as a result; FunASR, Qwen3 ASR/TTS and Kokoro local voice models, plus cloud voice adapters, are unaffected.

## 2026-12-20 — First successful Windows x64 build on this host

- `pnpm build:win:x64` completed end-to-end and produced `dist/Cherry-Studio-2.2.8-win-x64-setup.exe` (NSIS installer), `dist/Cherry-Studio-2.2.8-win-x64-portable.exe`, and the setup blockmap; `dist/win-unpacked/plumstudio.exe` keeps the fork executable name.
- Host toolchain prerequisites for Windows native builds (verified working):
  - VS 2022 Build Tools at `C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools` with `VC.Tools.x86.x64` (v143).
  - Windows 11 SDK component `Microsoft.VisualStudio.Component.Windows11SDK.26100` (restored headers/libs under `Windows Kits\10\Include|Lib\10.0.26100.0`; node-gyp requires the versioned SDK package id in the VS instance, so a standalone SDK install is not enough).
  - Spectre-mitigated libraries component `Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre` (node-pty's gyp sets `SpectreMitigation: Spectre`; without it node-gyp fails with MSB8040 during electron-builder's native rebuild).
  - Both installed via `"...\Microsoft Visual Studio\Installer\setup.exe" modify --installPath <path> --add <component> --quiet --norestart` from an elevated shell.
- `better-sqlite3` is not compiled from source on hosts without a full toolchain: seed `CHERRY_ELECTRON_NATIVE_CACHE` with a `better-sqlite3-<platform>-<arch>-e<electronVersion>-<key>.node` file (key = first 12 hex chars of sha256 of `platform\0arch\0electronVersion\0<package.json bytes>\0<binding.gyp bytes>` as computed in `scripts/packaging/before-pack.js`); the official N-API prebuild ships in the package and is Electron-compatible (no repo patch applies to better-sqlite3).
- `before-pack` rebuilt `external-app.node` and `terminal-scope.exe` from source into `resources/binaries/win32-x64/` with the restored toolchain; bundled third-party binaries (mise/bun/uv/rg/mingit) were downloaded and verified.
- Added `.cache/` to `.gitignore` so the local electron-native cache does not pollute `git status`.
