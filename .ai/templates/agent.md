# Agent Template

Copy to `.ai/agents/<role>.md` and list it in `.ai/README.md`. Keep the
frontmatter to `name` and `description` (on one line) so every tool that reads
agent files accepts it; add no tool-specific fields.

```md
---
name: <role>
description: Use when <role applies>. One or two sentences.
---

# <Role>

## Responsibilities

## Boundaries

<!-- what this role must not do -->

## Applicable skills

## When invoked and handoff

## Expected outputs

## References

<!-- docs/, decisions/, memories — link, never duplicate -->
```
