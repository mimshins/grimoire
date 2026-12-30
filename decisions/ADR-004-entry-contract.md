# ADR-004 — The Entry Contract and Figures as Text

- **Status:** Accepted; sections and figure rules amended by
  [ADR-005](./ADR-005-worked-examples-and-interactive-figures.md), entry types
  by [ADR-006](./ADR-006-handbook-map-and-technology-entries.md), frontmatter by
  [ADR-007](./ADR-007-cross-references.md), the pipeline by
  [ADR-017](./ADR-017-verification-stage.md)
- **Date:** 2026-11-19
- **Topic:** content

## Context

Entries are used two ways — learned once, then reviewed many times before an
interview or a decision — and are drafted with AI agents, which write fluently
and are sometimes wrong. Hundreds of entries written over years need one shape,
a way to tell trusted entries from working notes, and figures that can be
reviewed and versioned like prose.

## Decision

1. **One concept per file**, GitHub-flavored Markdown with a small frontmatter:
   `title`, `summary`, `type`, `status`, `tags`, `last-verified`.
2. **Entry types fix the sections.** A type is an ordered list of `##` headings;
   no others are allowed. The first type, `concept`, is: TL;DR, Why it matters,
   How it works, Trade-offs, Failure modes, In practice, In an interview,
   Self-check, Related, Sources. New types (pattern, technology, problem) are
   added by ADR when their sections open.
3. **Sources are footnotes.** Claims cite `[^key]`; `## Sources` defines every
   key; every source is cited and every citation defined. Primary sources are
   preferred, and numbers come from a cited source or a committed script in
   `scripts/experiments/`.
4. **Two statuses.** `draft` is a working note; `reviewed` is checked against
   its sources and accepted. Only the author grants `reviewed`.
5. **Figures are fenced text** — `mermaid`, `chart`, `figure` — each followed by
   a `_Figure: …_` caption and carrying a text alternative.
6. **Original writing.** Other handbooks may inform which topics matter and may
   be cited; their text, structure, examples, and figures are not copied.
7. **A six-stage pipeline** — scope, research, outline, draft, review, accept —
   with one output and one gate per stage.
8. **The contract is enforced.** `docs/authoring.md` and `docs/figures.md` state
   it; `scripts/lib/contract.mjs` and `pnpm check:content` enforce it.

## Options considered

- **Free-form entries.** Faster to write, but a reader reviewing fifty entries
  cannot find "the trade-offs" in each, and agents drift without a fixed shape.
- **A Sources list with manual numbered citations.** Rejected: footnotes are
  numbered, linked both ways, rendered by GitHub, and checkable.
- **Images for figures.** Rejected as the default: they do not diff, do not
  theme, and cannot be corrected by editing text. Images remain allowed where
  nothing else fits.
- **More statuses** (stub, verified, stale). Rejected: planned entries are rows
  in an index, and staleness is computed from `last-verified`.

## Rationale

A fixed shape makes review fast and gaps visible. Footnoted sources and an
author-only `reviewed` status put a human and a primary source behind every
trusted claim. Figures as text keep the handbook correctable.

## Consequences

- Entries that do not fit the `concept` shape wait for their type.
- Every factual sentence costs a source; drafts are slower and more reliable.
- Changing the section list is a migration of every entry of that type.
- The check must be kept in step with the contract documents.
