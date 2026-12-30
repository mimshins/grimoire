---
description:
  What Grimoire is, its shape, and where every kind of knowledge lives. Read
  first on any task.
last-verified: 2026-12-30
---

# Overview

Grimoire is the author's handbook of system design, software engineering, AI
engineering, and frontend engineering: Markdown entries in `content/`, published
as a static site built by `site/`. The author uses it to learn concepts once and
review them before interviews. Human orientation is
[README.md](../../README.md); do not restate it.

## Shape

- `content/<domain>/<section>/<entry>.md` — one concept per file. Each
  directory's `README.md` is its index, and link order is reading order
  ([structure](../../docs/structure.md)).
- Four domains, in sections grouped by theme, not by entry type
  ([ADR-006](../../decisions/ADR-006-handbook-map-and-technology-entries.md),
  [ADR-008](../../decisions/ADR-008-software-engineering-and-problems.md),
  [ADR-014](../../decisions/ADR-014-ai-engineering-domain.md),
  [ADR-015](../../decisions/ADR-015-frontend-engineering-domain.md)):
  [`system-design`](../../content/system-design/README.md), ten sections
  including Security and Interview Problems,
  [`software-engineering`](../../content/software-engineering/README.md), six
  sections from Architecture to Working in a Team,
  [`ai-engineering`](../../content/ai-engineering/README.md), seven sections,
  and [`frontend-engineering`](../../content/frontend-engineering/README.md),
  eight sections. The frontend entries name no preferred framework, and their
  interview problems sit in their own section. The author accepted the first 100
  entries on 2026-12-24 and the other 150 on 2026-12-25, so all 250 are
  `reviewed`. Every page was audited against its sources on 2026-12-30. A new
  entry starts as a draft. The AI Engineering facts and the frontend entries'
  browser support age fastest.
- The repository is public, and every push to `main` publishes the site to
  GitHub Pages ([ADR-010](../../decisions/ADR-010-github-pages.md)). `content/`
  is under CC BY 4.0 and the rest under MIT
  ([ADR-011](../../decisions/ADR-011-licenses.md)).
- Three entry types: `concept` (also used for patterns), `technology` (one
  product, with a `covers` version), and `problem` (an interview question: three
  solutions, compared, one recommended).
- Every topic has one home. Entries declare `aliases`, `terms`, and `requires`;
  "Referenced by" and the Index of Terms are generated
  ([ADR-007](../../decisions/ADR-007-cross-references.md)).
- **Booklets** are short books in `content/booklets/`, outside the domains, with
  their own page, sidebar, and PDF
  ([ADR-016](../../decisions/ADR-016-booklets.md)). The first,
  [`all-you-need-is-postgres`](../../content/booklets/all-you-need-is-postgres/README.md),
  is published: 23 chapters, six appendices, and runnable code in `code/`. The
  author marked it `reviewed` on 2026-12-28 and reads it after that. The second,
  [`go-from-syntax-to-production`](../../content/booklets/go-from-syntax-to-production/README.md),
  is published too: 31 chapters, seven appendices, and code in `code/`, on Go
  1.27. The author marked it `reviewed` on 2026-12-30.
- The site is more than the entries: a map, a library, learning paths
  (`content/paths.yaml`), practice cards, an arcade of figures, and progress and
  notes kept in the browser
  ([ADR-009](../../decisions/ADR-009-reader-progress-and-sigils.md),
  [ADR-012](../../decisions/ADR-012-notes-and-bundling.md)).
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
