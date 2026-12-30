---
name: write-entry
description: Use when creating a new handbook entry or substantially extending one — scoping it, researching it, outlining it, or drafting it. Runs one stage of the entry pipeline at a time; never invents facts and never marks an entry reviewed.
---

# write-entry

## Prerequisites

- The contract — entry types, sections, style, sources, status, and the pipeline
  — is [`docs/authoring.md`](../../../docs/authoring.md). Read it first; this
  skill implements it and never overrides it.
- Figures follow [`docs/figures.md`](../../../docs/figures.md).
- Working material lives in `.ai/workspace/<slug>/` (gitignored): `scope.md`,
  `research.md`, `outline.md`.

## Workflow

1. Find the stage: read `.ai/workspace/<slug>/` and the entry, if it exists.
   Confirm the previous stage's gate in
   [the pipeline](../../../docs/authoring.md#pipeline) is met. If it is not,
   stop and say what is missing.
2. Load the prompt for the stage and follow it exactly:
   - Scope → [`stages/scope.md`](./stages/scope.md)
   - Research → [`stages/research.md`](./stages/research.md)
   - Outline → [`stages/outline.md`](./stages/outline.md)
   - Draft → [`stages/draft.md`](./stages/draft.md)
3. Write only the artifact named in that stage's output contract.
4. Report what was produced and what the author must decide next. **Stop at
   every gate that names the author.**

After the draft, a **fresh agent** runs [verify-entry](../verify-entry/SKILL.md).
Start it yourself, and hand over only the file and the research pack. The draft
is not finished before its report.

Review is the [review-entry](../review-entry/SKILL.md) skill. Accepting an entry
(`status: reviewed`) belongs to the author; there is no prompt for it.

Every stage prompt declares **Role**, **Inputs**, **Instructions**, **Output
contract**, and **Guardrails**.

## Constraints

- One entry is one concept. If the scope needs two titles, propose two entries.
- Never fill a gap from memory. No source, no claim.
- Never copy or closely paraphrase another handbook, course, or article.
- A new entry is `status: draft`. Never write `reviewed`.
- Do not add sections the entry type does not define.

## Useful commands

```sh
pnpm check:content   # the entry, figure, and link contracts
pnpm dev             # preview the entry at http://localhost:4321
```

## Expected output

The single stage artifact (`scope.md`, `research.md`, `outline.md`, or the entry
and its index link) and a short hand-off note.

## References

- [`docs/authoring.md`](../../../docs/authoring.md),
  [ADR-004](../../../decisions/ADR-004-entry-contract.md),
  [researcher](../../agents/researcher.md), [writer](../../agents/writer.md)
