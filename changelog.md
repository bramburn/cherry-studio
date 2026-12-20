# Changelog

Fork-specific build and packaging changes. Append a brief summary when modifying build config.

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
