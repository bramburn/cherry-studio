---
name: agent-notes
description: Preserve revisitable decisions via Agent Notes for PRs, Spec reviews, and lifecycle transitions in Cherry Studio.
---

# Agent Notes

Read [the Agent Note rules](../../notes/README.md) before acting. Agent Notes preserve revisitable decisions; they do not replace current code, reference docs, issues, or PR discussion.

## Classify the change

Every human-authored PR declares an Agent Note or an explicit `N/A` reason. Automation-authored PRs (repository workflows and Dependabot) are exempt from this metadata requirement, not from normal validation.

Choose the initial lifecycle from whether the target needs a Spec and whether the decision has already shipped:

- Use `N/A` for a local or mechanical edit that restores an existing contract without a durable tradeoff.
- Write an implemented `bug-fix` note in the same PR when the repair changes failure, compatibility, security, concurrency, atomicity, lifecycle, or another choice likely to be reversed without its root cause.
- A small testing or other durable decision may enter as implemented if it meets the Spec-first threshold.
- Start substantial feature, architecture, process, and simplification work with a proposed Spec.
- Start any class as proposed when behavior, ownership, ACs, alternatives, or risks need review.

## Check the active tree first

Search by domain terms, mechanism names, paths, and rejected alternatives. Classify the result as new, same owner, partial supersession, or full supersession. Update the existing owner when possible. Partial supersessions stay active and cross-linked. Full supersession must preserve every unique rationale, alternative, consequence, and verification fact; deleting an old note requires explicit human approval.

There is no `archived/` lifecycle yet. Do not archive by age, merge status, moved code, or stale wording. Keep current owners factual; keep fully superseded notes active and cross-linked until a separately approved archive design provides active-first search, successor discovery, and matching gates.

## Rejection

Only an explicit human decision moves a proposed note to rejected. Discussion, silence, and `CHANGES_REQUESTED` do not. Preserve a rejected note only when its evidence prevents a plausible repeated mistake; otherwise close the unmerged exploration without adding repository noise. Stop and close any implementation layers after rejection.

## Validation

For a lifecycle move, run `pnpm agent-notes:check-transition --base <verified-spec-ref>` in addition to `pnpm docs:check-notes`, the scoped pairing write/check, `pnpm docs:check`, and `git diff --check`. The transition checker validates the declared direction and AC mapping; it never decides rejection or stack completion. Report only evidence actually run.

## Skill trigger context

This skill triggers when:

- Creating or updating an Agent Note for a PR
- Moving a note between proposed/implemented/rejected states
- Reviewing Spec lifecycle transitions
- Resolving classification of a changed file/directory

When the above patterns are detected, the system should reference this skill for note creation, classification, and transition validation.

---

## Version History

| Version | Date | Change |
|---------|------|--------|
| 1.0.0 | YYYY-MM-DD | Initial opinionated structure for agent-notes |