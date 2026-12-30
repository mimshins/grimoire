# Decisions (ADRs)

Architecture Decision Records: accepted, durable decisions about the handbook
itself — its structure, its contracts, its engine, its identity — and why they
were made. They stand on their own without any AI tooling.

Decisions _inside_ an entry (what to cover, how to explain it) are not ADRs;
they live in the entry and its git history.

## Conventions

- **Location:** `decisions/`
- **Naming:** `ADR-NNN-<kebab-case-title>.md`; next free number, never reused.
- **Sections:** Context, Decision, Options considered (optional), Rationale,
  Consequences. Metadata: Status, Date, Topic.
- **Self-contained:** a reader with only the ADR understands the decision and
  why.
- **Immutable once accepted:** a later decision supersedes an ADR with a new
  ADR; the old one only gains `Status: Superseded by ADR-NNN`.

Template: [`.ai/templates/adr.md`](../.ai/templates/adr.md).

## When to write one

- The repository layout, the content tree's rules, or an entry type changes.
- The entry or figure contract changes in a way existing entries must follow.
- Anything that ships to readers is added or replaced: a runtime dependency, a
  typeface, the accent, the chart palette.
- A hosting, domain, or licensing choice is made.

Current rules belong in [`docs/`](../docs/); an ADR records why they are what
they are. There is no separate proposal stage: alternatives are weighed in the
ADR's "Options considered".

## Index

| ADR                                                         | Title                                                    | Status   |
| ----------------------------------------------------------- | -------------------------------------------------------- | -------- |
| [001](./ADR-001-knowledge-layout-and-agent-layer.md)        | Standalone knowledge with an agent-agnostic layer        | Accepted |
| [002](./ADR-002-static-site-engine.md)                      | A self-owned static site engine                          | Accepted |
| [003](./ADR-003-visual-identity.md)                         | Visual identity: pixel display, Geist, phosphor          | Accepted |
| [004](./ADR-004-entry-contract.md)                          | The entry contract and figures as text                   | Accepted |
| [005](./ADR-005-worked-examples-and-interactive-figures.md) | Worked examples and interactive-first figures            | Accepted |
| [006](./ADR-006-handbook-map-and-technology-entries.md)     | The handbook map and technology entries                  | Accepted |
| [007](./ADR-007-cross-references.md)                        | Cross-references: one home per topic                     | Accepted |
| [008](./ADR-008-software-engineering-and-problems.md)       | The Software Engineering domain and problems             | Accepted |
| [009](./ADR-009-reader-progress-and-sigils.md)              | Sigils, generated pages, and local progress              | Accepted |
| [010](./ADR-010-github-pages.md)                            | A public repository, published on GitHub Pages           | Accepted |
| [011](./ADR-011-licenses.md)                                | CC BY 4.0 for the handbook, MIT for the code             | Accepted |
| [012](./ADR-012-notes-and-bundling.md)                      | Notes in the browser, TanStack DB, and one bundling step | Accepted |
| [013](./ADR-013-typescript.md)                              | TypeScript for the engine, the scripts, and the figures  | Accepted |
| [014](./ADR-014-ai-engineering-domain.md)                   | The AI Engineering domain                                | Accepted |
| [015](./ADR-015-frontend-engineering-domain.md)             | The Frontend Engineering domain                          | Accepted |
| [016](./ADR-016-booklets.md)                                | Booklets, on the web and as a PDF                        | Accepted |
| [017](./ADR-017-verification-stage.md)                      | Verification by a fresh reader                           | Accepted |
| [018](./ADR-018-booklet-cover-scenes.md)                    | Arcade scenes on the booklets' covers                    | Accepted |
