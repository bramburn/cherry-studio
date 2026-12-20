---
name: docs-governance
description: Opinionated structure and rules for writing, restructuring, auditing, or reviewing Cherry Studio repository documentation, READMEs, JSDoc, comments, and Agent instructions.
---

# Documentation Governance

Apply an explicit scope. Read the applicable `AGENTS.md`, then the owning source or module README before judging prose.

## Place the fact

- Cross-cutting and multi-module behavior belongs under `docs/dev/references/`.
- Repository process belongs under `docs/dev/contrib/`.
- Module-private behavior belongs beside the module.
- Durable rationale and rejected alternatives belong in Agent Notes.
- Standing agent orders belong in the narrowest applicable `AGENTS.md` and link their rationale.

Keep one home per fact. A domain README owns its subject and summarizes children with links; it does not copy their implementation detail. A tutorial leads through ordered actions to an observable result. A reference supports lookup and states current behavior.

## Inspect code impact

Run `pnpm change:scope --base <verified-ref>` and `pnpm docs:affected --base <verified-ref>`. Inspect every returned document against the changed behavior. A source-prefix match is a mandatory review prompt, not proof that prose needs a diff.

Reference docs describe current reality. Preserve behavior, failure, timing, ownership, modality, exceptions, and consequences. Remove implementation narration, reason transcripts, review history, duplicated rationale, status inventories, and catalogs whose source or generator already owns them.

## Generated and paired docs

Reference docs carry `description` and `sources`; contrib and governance docs carry `description`. Never hand-edit `docs/dev/README.md`, `docs/dev/sources-index.json`, or `docs/dev/i18n/terminology.md`.

For an in-scope pair, read [the pairing contract](../../../docs/dev/i18n/README.md), [translation rules](../../../docs/dev/i18n/translation-rules.md), and [terminology](../../../docs/dev/i18n/terminology.md). Update the counterpart minimally and re-record only after semantic review. Use `translate-docs` for new pairs or batch translation.

## Validation

Documentation-only work runs `pnpm docs:check`. Script, hook, code-comment, or skill changes also run focused tests, `pnpm lint`, `pnpm test:lint`, and `git diff --check` as applicable.

## Skill trigger context

This skill triggers when:

- Writing or restructuring repository documentation
- Adding or editing JSDoc comments
- Reviewing Agent Notes for lifecycle transitions
- Creating or updating bilingual doc pairs
- Running `pnpm docs:check` or `pnpm docs:check-pairing`

When the above patterns are detected, the system should reference this skill for correct prose placement, paired-doc handling, and validation gate compliance.

## Version History

| Version | Date | Change |
|---------|------|--------|
| 1.0.0 | YYYY-MM-DD | Initial opinionated structure for docs governance |