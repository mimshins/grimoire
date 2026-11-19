---
description:
  What Grimoire is, its shape, and where every kind of knowledge lives. Read
  first on any task.
last-verified: 2026-11-19
---

# Overview

Grimoire is the author's handbook of system design and software engineering:
Markdown entries in `content/`, published as a static site built by `site/`. It
is private for now and meant to become a free public handbook. The author uses
it to learn concepts once and review them before interviews. Human orientation
is [README.md](../../README.md); do not restate it.

## Shape

- `content/<domain>/<section>/<entry>.md` — one concept per file. Each
  directory's `README.md` is its index, and link order is reading order
  ([structure](../../docs/structure.md)).
- Current scope: the `system-design` domain, in eight sections grouped by theme,
  not by entry type
  ([ADR-006](../../decisions/ADR-006-handbook-map-and-technology-entries.md)).
  All eight sections are open and every mapped entry (67) has a draft; the
  sections are listed in
  [`content/system-design/README.md`](../../content/system-design/README.md).
  Nothing is `reviewed` yet — the author reads and decides. Worked design
  problems are out of scope until the author opens them.
- Two entry types: `concept` (also used for patterns) and `technology` (one
  product, with a `covers` version).
- Every topic has one home. Entries declare `aliases`, `terms`, and `requires`;
  "Referenced by" and the Index of Terms are generated
  ([ADR-007](../../decisions/ADR-007-cross-references.md)).
- `site/` — a small unified-based static build with plain CSS and browser
  modules; `scripts/` — the contract checks and chart experiments.

## Where knowledge lives

- How to write an entry: [`docs/authoring.md`](../../docs/authoring.md). How to
  draw a figure: [`docs/figures.md`](../../docs/figures.md).
- How it looks: [`docs/design.md`](../../docs/design.md). How to run and extend
  it: [`docs/runbook.md`](../../docs/runbook.md).
- Why: [`decisions/`](../../decisions/README.md) (ADRs).
- AI layer (this directory's parent): orientation, skills, agents, templates.
  Placement rules: [`.ai/README.md`](../README.md).
