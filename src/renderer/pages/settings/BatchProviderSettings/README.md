# Batch Provider Settings

Configuration UI for OpenAI-compatible Batch API targets.

- `BatchProviderSettingsPage.tsx` owns the list/editor split and selection.
- `components/BatchProviderList.tsx` renders the provider list, enable switch, built-in badge, and custom-only delete action.
- `components/BatchProviderEditor.tsx` auto-saves provider fields on blur; advanced fields are collapsed by default.
- `components/BatchProviderCreateDrawer.tsx` validates and creates custom providers.
- `components/BatchProviderApiKeys.tsx` manages per-provider API keys.
- `batchProvider.search.ts` registers settings search entries; its anchors are literal `setting-batch-provider-*` ids in the editor TSX.

This layer only persists configuration through the DataApi. Do not add network calls to `/v1/batches`, `/v1/files`, or upload endpoints here; batch execution lives outside this iteration. Keep new user-visible strings in every renderer locale catalog via `pnpm i18n:sync` and real translations.
