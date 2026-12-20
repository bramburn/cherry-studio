# Settings Page Conventions

This file defines the conventions for creating, editing, and deleting settings pages in Cherry Studio.

## Frontend (React) Conventions

### Page Structure
- **Location**: `src/renderer/pages/settings/<Name>/`
- **Files**:
  - `index.ts`: Route definition using `createFileRoute`
  - `<Name>.tsx`: Main page component
  - `<Name>.search.ts`: Optional search/autocomplete
  - `components/`: Reusable UI components (optional)
  - `__tests__/`: Page-level tests

### Key Imports
- `@tanstack/react-router` for routing
- `@cherrystudio/ui` for UI components and utilities
- `@data/hooks/usePreference` for preference management
- `@renderer/components/SettingsPrimitives` for UI primitives
- `@cherrystudio/ui/lib/utils` for `cn()` utility
- `@renderer/i18n` for translations
- `@renderer/ipc` for main process communication

### Key Patterns
- Use `createFileRoute` for route definitions
- All user-visible strings via `useTranslation`
- UI components from `@cherrystudio/ui`
- Preference hooks: `usePreference(key)` or `useMultiplePreferences([keys])`
- Layout: `SettingsContentColumn` with `Flex` containers

### Key Naming Convention
- All preference keys: `namespace.sub.key_name`
- Lowercase letters, numbers, underscores only
- At least 2 segments separated by dots (e.g., `app.user.avatar`)

## Backend (Main Process) Conventions

### Preference Storage
- Stored in SQLite via `preferenceTable` in `src/main/data/db/schemas/preference.ts`
- Key naming must match frontend convention
- Auto-generated from `classification.json` via `pnpm data:generate`

### Preference Service
- `src/main/data/PreferenceService.ts` handles IPC and preference operations
- Most settings use default hooks; custom logic in `settingsBuilder.ts` if needed

## Key Naming Convention

All preference keys MUST follow:
- `namespace.sub.key_name`
- At least 2 dot-separated segments
- Lowercase letters, numbers, underscores only
- Pattern: `/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/`

## Key Naming Examples

✅ Valid:
- `app.user.avatar`
- `chat.multi_select_mode`
- `settings.my_new_setting`

❌ Invalid:
- `userAvatar` (missing dot separator)
- `App.user` (uppercase not allowed)
- `app.name` (only 1 segment)

## Testing & Verification

- Page-level tests in `__tests__/`
- Preference hook tests in `@data/tests`
- Run `pnpm dev` to verify UI
- Verify SQLite values via `pnpm db:studio` if needed

## Related Skills

- `settings-management` skill (repo-local)
- `settings-management` skill (global/qi skills)

Last updated: 2026-12-19