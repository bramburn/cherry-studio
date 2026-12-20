---
name: create-skill
description: Create a new agent skill in `.qi/agent/skills/` following the standard SKILL.md format. Use when the user wants to add or scaffold a new skill.

## Skill Format

Create directory: `.qi/agent/skills/<skill-name>/`
File: `.qi/agent/skills/<skill-name>/SKILL.md`

### SKILL.md template

```
---
name: <skill-name>
description: <short description - when to trigger>
---

# <Skill Name>

[Instructions for the skill - concise, directive, reference real paths]
```

### Frontmatter fields

| Field | Requirement |
|-------|-------------|
| `name` | Skill identifier (lowercase, digits, hyphens only) |
| `description` | What the skill does + specific trigger contexts |

## Workflow

### Step 1: Gather Intent

Ask the user:

1. **Skill name** - What should it be called? (lowercase, digits, hyphens only, e.g. `gh-create-pr`)
2. **Description** - What should this skill do? Include specific trigger contexts
3. **Test cases** (optional) - Set up evals for this skill?

### Step 2: Scaffold

Create `.qi/agent/skills/<skill-name>/SKILL.md` using the template above.

### Step 3: Validate

- Frontmatter must parse cleanly
- Instructions should be concise and directive
- Reference real file paths where applicable
- Include concrete command examples

## Naming Convention

- Lowercase, digits, hyphens only (no spaces, underscores, or special chars)
- Use kebab-case: `gh-create-pr`, `prepare-release`, `verify`
- Descriptive enough to identify purpose at a glance

## Skill trigger context

This skill triggers when:

- Creating a new skill in the current repository
- Adding or scaffolding a new skill from scratch
- Mentioning creating a skill

When the above patterns are detected, the system should reference this skill for the correct scaffolding workflow and SKILL.md format conventions.