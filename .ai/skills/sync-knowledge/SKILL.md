---
name: sync-knowledge
description: Use before handing off any non-trivial change. Reconciles entries, indexes, contracts, checks, decisions, and agent memories so nothing is left stale.
---

# sync-knowledge

## Prerequisites

- The change under review: `git status` and `git diff` (working tree), or
  `git diff main...HEAD` (branch).

## Workflow

1. List what changed: entries, indexes, a contract in `docs/`, the engine or
   styles in `site/`, a check in `scripts/`, the agent layer.
2. For each, find its row in the knowledge-maintenance table in
   [`AGENTS.md`](../../../AGENTS.md#knowledge-maintenance) and compare:
   - a new or renamed entry → its directory's `README.md` lists it in reading
     order, its "Planned" row is gone, and every link to the old slug is
     updated;
   - a contract changed → `scripts/lib/contract.ts`, the template in
     `docs/templates/`, and existing entries all agree with it;
   - a component or token changed → `docs/design.md` or `docs/figures.md`
     describes it;
   - a check changed → the contract document says the same thing.
3. Decisions: a hard-to-reverse choice has an ADR and a row in
   [`decisions/README.md`](../../../decisions/README.md) — a new entry type, a
   dependency that ships to readers, an identity change, a hosting choice.
4. Entries: a fresh agent ran [verify-entry](../verify-entry/SKILL.md) on every
   new or substantively changed page. `last-verified` moved only where every
   source was opened. Every page that repeats a changed fact agrees with it.
5. Memories: fix or delete stale statements in `.ai/memories/`, and update
   `last-verified` on each one re-checked. Memories state the present and link
   out.
6. Resolve working memories in `.ai/memories/working/` tied to this change:
   promote the durable parts, then delete the file.
7. Run `pnpm check`; every relative link and anchor resolves.
8. Report what was synchronized, or state "no drift" with the evidence.

## Constraints

- Follow the precedence order in [`AGENTS.md`](../../../AGENTS.md#precedence).
  When two sources disagree and the intent is unclear, ask — do not guess.
- Fix the lower-precedence source or flag it; never silently pick one.
- Do not stage or commit.

## Useful commands

```sh
git status --short
pnpm check
pnpm build
```

## Expected output

A drift report plus the fixes, in the same change.

## References

- [`.ai/README.md`](../../README.md) (placement rules),
  [reviewer](../../agents/reviewer.md),
  [ADR-001](../../../decisions/ADR-001-knowledge-layout-and-agent-layer.md)
