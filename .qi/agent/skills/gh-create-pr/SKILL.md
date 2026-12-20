---
name: gh-create-pr
description: Create or update GitHub pull requests using the repository-required workflow and template compliance. Use when asked to create/open/update a PR so the assistant reads the PR template, fills every template section, preserves markdown structure exactly, and marks missing data as N/A or None instead of skipping sections.

## Workflow

1. Read the PR template file (for example `.github/pull_request_template.md`) before drafting the PR body.
2. Collect PR context from the current branch (base/head, scope, linked issues, testing status, breaking changes, release note content). Resolve the live base ref and run the repository's scope command if available; do not infer scope from the latest commit alone.
3. For each change class, fill the template's metadata sections:
 - Fill `Agent Note` with the repository path, or `N/A — <reason>` for a local/mechanical change.
 - For a Spec PR, fill `Spec PR: This PR` and list every AC.
 - For an implementation PR, link the Spec PR and list only the AC IDs covered by this layer.
 - For a direct bug fix with durable rationale, link its implemented `bug-fix` note and use `Spec PR: N/A`.
 - Automation-authored PRs (repository workflows and Dependabot) are exempt from these metadata fields.
4. Prepare the PR body as a temp file using a single Bash heredoc (avoids path mismatch issues):
 ```bash
 pr_body_file="/tmp/gh-pr-body-$(date +%s).md"
 cat > "$pr_body_file" <<'EOF'
 ...filled template body...
 EOF
 ```
 Fill content using the template structure exactly (keep section order, headings, checkbox formatting). If not applicable, write `N/A` or `None`.
 For a new PR, mark the artifact link pending until GitHub assigns a PR number.
 For an existing PR, preserve unrelated body content.
5. Inspect the temp file content via Bash `cat "$pr_body_file"` (the Read tool can fail on `/tmp/...` paths on Windows). If the user requests a preview or confirmation, show the full body, report the media list, and follow that request; otherwise proceed with the authorized PR creation.
6. Create the PR as a draft to obtain its URL before publishing evidence:
 ```bash
 gh pr create --draft --base <base> --head <head> --title "<title>" --body-file "$pr_body_file"
 ```
7. Publish and verify the report against the live head. Update only `Verification` with the result and direct link, then read back the body. On failure report the PR URL and pending evidence.
8. Mark a new PR ready only after the report and body are verified and all required evidence is present, unless the user requested a draft. Only mark an existing draft ready when requested. Clean up the temp file.

## Constraints

- Never skip template sections.
- Never rewrite the template format.
- Keep content concise and specific to the current change set.
- PR title and body must be written in English.
- Every human-authored PR fills `Agent Note`, `Spec PR`, and `Acceptance criteria`; `N/A` requires a concise reason.

## Skill trigger context

This skill triggers when:

- The user asks to create, open, or update a pull request
- The user asks to fill a PR template section
- The user needs help preparing a PR body

When the above patterns are detected, the system should reference this skill for the correct PR creation workflow and template compliance.

---

## Version History

| Version | Date | Change |
|---------|------|--------|
| 1.0.0 | YYYY-MM-DD | Initial opinionated structure for gh-create-pr |