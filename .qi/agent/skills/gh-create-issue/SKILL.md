---
name: gh-create-issue
description: Use when user wants to create a GitHub issue for the current repository. Follow the repository's issue template format and classification rules.

## When to Apply

Use this skill when the user requests to create a GitHub issue. Must read and follow the repository's issue template format.

## Workflow

### Step 1: Determine Template Type

Analyze the user's request to determine the issue type:
- If the user describes a problem, error, crash, or something not working -> Bug Report
- If the user requests a new feature, enhancement, or additional support -> Feature Request
- If the user is asking a question or needs help with something -> Questions & Discussion
- If the user describes engineering work with no user-facing behavior change -> Engineering Task
- Otherwise -> Others

**If unclear**, ask the user which template to use. Do not default to "Others" on your own.

### Step 2: Search for Existing Reports

Search pinned, open, and closed issues and discussions before collecting information:

```bash
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
gh issue list --state all --search "<keywords>" --limit 10 --json number,title,state,stateReason,url
gh discussion list --state all --search "<keywords>" --limit 10 --json number,title,closed,url
```

When a result covers the same thing:
- **Open issue or discussion**: show it to the user and recommend a comment there. File only if the user decides the new report is distinct.
- **Closed issue**: its `stateReason` decides. `COMPLETED` means it was fixed, so a recurrence is a regression. `NOT_PLANNED` means the direction was declined.

### Step 3: Read the Selected Template

Read the corresponding template file from `.github/ISSUE_TEMPLATE/` directory. Identify required fields (`validations.required: true`), title prefix (`title`), labels (`labels`, if present), and issue type (`type`, if present).

### Step 4: Collect Information

Based on the selected template, ask the user for required information only. Follow the template's required fields and option constraints (e.g., Platform and Priority choices).

### Step 5: Build and Preview Issue Content

Write the issue body to a unique temp file. Use the exact title prefix from the selected template. Fill content following the template body structure and section order. Apply labels exactly as defined. Keep all labels when there are multiple. If template has no labels, do not add custom labels.

Preview the temp file content and ask for confirmation before creating. **Skip this step if the user explicitly indicates no preview/confirmation is needed**.

### Step 6: Create Issue

Create the issue with `gh issue create`, using values from the selected template:

```bash
gh issue create --title "<title_with_template_prefix>" --body-file "$issue_body_file"
```

If the selected template includes labels, append one `--label` per label:

```bash
gh issue create --title "<title_with_template_prefix>" --body-file "$issue_body_file" --label "<label_1>" --label "<label_2>"
```

If the selected template has a `type`, pass it as well:

```bash
gh issue create --title "<title_with_template_prefix>" --body-file "$issue_body_file" --type "<type_from_template>"
```

## Constraints

- Must read template files under `.github/ISSUE_TEMPLATE/` to ensure following the correct format.
- Treat template files as the only source of truth. Do not hardcode title prefixes, labels, or issue types.
- Title must be clear and concise, avoid vague terms.
- Provide as much detail as possible to help developers understand and resolve the issue.

## Skill trigger context

This skill triggers when:

- The user requests to create a new GitHub issue
- The user needs help determining issue type or template
- The user asks to search for existing reports

When the above patterns are detected, the system should reference this skill for the correct issue creation workflow and template compliance.

---

## Version History

| Version | Date | Change |
|---------|------|--------|
| 1.0.0 | YYYY-MM-DD | Initial opinionated structure for gh-create-issue |