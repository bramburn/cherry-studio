---
name: gh-attach
description: Attach local images/videos to GitHub issues/comments using `gh --attach` before posting. Files must be in repo (e.g. `.context/verification/`), paired with body references, and reviewed for sensitive content first.

## Pre-flight Checks

1. **Review files** - Check for user names, paths, keys, emails in screenshots/GIFs
2. **Place files in repo** - Keep in `.context/verification/` or similar; never attach external files
3. **Pair with body** - Reference file path in body text (e.g. `![Caption](.context/verification/path.png)`)

## Command Flow

```bash
# 1. Create body file with file references
cat > /tmp/issue-body.md <<'EOF'
![Error screenshot](.context/verification/error.png)
EOF

# 2. Create issue with attachments
gh issue create \
  --title "Issue title" \
  --body-file /tmp/issue-body.md \
  --attach ".context/verification/error.png" \
  --attach ".context/verification/another-file.png"
```

## Critical Rules

- **Files cannot be removed** - Once uploaded, they're public at permanent URLs
- **Body references must match file paths** - Paths must resolve from gh's working directory
- **No post-upload editing** - Editing body doesn't remove attachments
- **Video requires standalone paragraph** - Won't play in tables/cells

## Failure Cases

| Error | Meaning | Action |
|-------|---------|--------|
| `unknown flag: --attach` | gh < 2.99 | Upgrade gh or skip attachments |
| `attaching files requires write access` | No repo write perms | Post without attachments, tell user to add manually |
| Non-zero exit, no URL | Upload failed | Fix issue and retry all files |
| Non-zero exit, URL printed | Partial upload | Repair existing references, don't re-upload |

## Best Practices

- Crop screenshots to show ONLY relevant UI
- Use ffmpeg to extract frames from videos
- Keep file paths short and descriptive
- Test file references in body before uploading

## Skill trigger context

This skill triggers when:

- The user requests to attach images/videos to GitHub issues or comments
- Before any `gh issue create|edit|comment` that carries a screenshot or recording
- When reviewing files for sensitive content (user names, paths, keys, emails)

When the above patterns are detected, the system should reference this skill for the correct pre-flight checks, command flow, and failure case procedures.