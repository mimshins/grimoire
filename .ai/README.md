# .ai — agent knowledge layer

Map of the AI-oriented layer. It **consumes and links to** the handbook's own
knowledge (`content/`, `docs/`, `decisions/`, `README.md`) and never duplicates
it. If every AI tool and this directory were removed, the handbook, the site,
the checks, and every decision would still stand on their own
([ADR-001](../decisions/ADR-001-knowledge-layout-and-agent-layer.md)).

Entry point for agents: [`AGENTS.md`](../AGENTS.md) — the only instruction
source. The tool adapters are pointers into this layer and never contain
content: `CLAUDE.md` (the line `@AGENTS.md`), and the symlinks
`.claude/{agents,skills}`, `.omp/{agents,skills}`, `.opencode/{agents,skills}`,
and `.agents/skills`. `.claude/settings.json` is the only real file in those
folders. It holds permissions, not instructions. `pnpm check` enforces all of
this.

To support another tool, add its symlinks and list them in `ADAPTERS` in
[`scripts/check.ts`](../scripts/check.ts). A tool that reads `AGENTS.md` and
`.agents/skills` needs nothing.

## Placement rules

| Location                | Holds                                                 | Test question                                                        |
| ----------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- |
| `content/`              | the handbook's entries and indexes                    | Would a reader of the site see it?                                   |
| `docs/`                 | contracts: structure, authoring, figures, design, ops | Would a human need it with no AI tooling?                            |
| `decisions/`            | accepted decisions and why (ADRs)                     | Does it record _why_ something was decided?                          |
| `.ai/memories/`         | short, present-state orientation for agents           | Does it help an agent decide, without being a contract or procedure? |
| `.ai/memories/working/` | committed in-flight context                           | Is it still unresolved?                                              |
| `.ai/skills/`           | how to perform a reusable class of task               | Is it a repeatable workflow?                                         |
| `.ai/agents/`           | role-specific behavior and boundaries                 | Does it apply to one role only?                                      |
| `.ai/templates/`        | templates for this layer, ADRs, and research packs    | —                                                                    |
| `.ai/workspace/`        | per-entry and per-booklet material (**gitignored**)   | Is it scope, research, an outline, or a booklet's brief?             |
| `.ai/specs/`            | local task specs (**gitignored**)                     | Is it one engine or design task's working spec?                      |

Rules: one source of truth — link, don't copy. Memories describe the present,
not history (history is ADRs and git). No secrets, tokens, or private hostnames.
Runtime code never reads from `.ai/`.

**Precedence** when sources disagree: the author's explicit instructions >
`docs/` > `scripts/` and `site/` > `decisions/` > `.ai/memories/` > working
memories > agent assumptions. For facts: a cited primary source > the entry >
model recall. Fix or flag the lower source and say so in your report.

## Index

Load only what the task needs.

### Memories (`memories/`)

- [`overview.md`](./memories/overview.md) — what Grimoire is and where knowledge
  lives. Read first.
- [`authoring.md`](./memories/authoring.md) — what agents get wrong when writing
  entries. Before touching `content/`.
- [`site-engine.md`](./memories/site-engine.md) — the engine's shape and the
  design rules that are easy to break. Before touching `site/` or `scripts/`.
- [`working/README.md`](./memories/working/README.md) — lifecycle for in-flight
  memories.

### Skills (`skills/`)

- [`write-entry`](./skills/write-entry/SKILL.md) — run one stage of the entry
  pipeline: scope, research, outline, draft.
- [`write-booklet`](./skills/write-booklet/SKILL.md) — run one command on a
  booklet: outline, plan, write, or review a chapter.
- [`explain`](./skills/explain/SKILL.md) — find where a page tells instead of
  shows, and repair it with a carried example, a trace, a sum, or a figure
  walk-through. Before the two wording skills.
- [`make-a-figure`](./skills/make-a-figure/SKILL.md) — pick a figure's form,
  write it as text, check it rendered.
- [`verify-entry`](./skills/verify-entry/SKILL.md) — a fresh reader opens every
  source, redoes every number, and fixes each mistake at once. Mandatory after a
  draft or a substantive change.
- [`review-entry`](./skills/review-entry/SKILL.md) — judge a page against the
  sources and the contracts; return a verdict.
- [`drill`](./skills/drill/SKILL.md) — a recall drill or mock interview from the
  entries.
- [`asd-ste100`](./skills/asd-ste100/SKILL.md) — Simplified Technical English:
  short, active, single-meaning sentences, with a linter. Used in its
  "STE-flavored" mode, before humanizer. Vendored from
  [danyuchn/asd-ste100-skill](https://github.com/danyuchn/asd-ste100-skill)
  under the MIT license.
- [`humanizer`](./skills/humanizer/SKILL.md) — rewrite prose so it reads like a
  person wrote it, with the facts unchanged. Vendored from
  [blader/humanizer](https://github.com/blader/humanizer) under the MIT license;
  [`docs/authoring.md`](../docs/authoring.md#writing-style) wins where they
  differ.
- [`sync-knowledge`](./skills/sync-knowledge/SKILL.md) — reconcile entries,
  indexes, contracts, and memories before handing off.

### Agents (`agents/`)

Typical flow for an entry: researcher (scope, research) → writer (outline,
draft) ↔ illustrator (figures) → a fresh writer (verify) → **author reads** →
reviewer (on request) → author accepts → commit (only when the author asks).
Study: examiner ↔ author. Site work: engineer → author → reviewer (on request).

- [`researcher.md`](./agents/researcher.md) — claims tied to primary sources;
  never writes the entry.
- [`writer.md`](./agents/writer.md) — outlines and drafts to the contract; never
  invents facts.
- [`illustrator.md`](./agents/illustrator.md) — diagrams, charts, and
  interactive figures as text.
- [`reviewer.md`](./agents/reviewer.md) — fact-check and contract check on
  request; recommends, never grants.
- [`examiner.md`](./agents/examiner.md) — drills and mock interviews; never
  edits entries.
- [`engineer.md`](./agents/engineer.md) — the site engine, styles, and checks,
  with tests.

How to invoke them in each tool:
[README.md](../README.md#working-with-ai-agents).

### Templates (`templates/`)

[`research.md`](./templates/research.md), [`adr.md`](./templates/adr.md),
[`spec.md`](./templates/spec.md), [`memory.md`](./templates/memory.md),
[`working-memory.md`](./templates/working-memory.md),
[`skill.md`](./templates/skill.md), [`agent.md`](./templates/agent.md). The
entry templates are project knowledge:
[`concept`](../docs/templates/concept.md),
[`technology`](../docs/templates/technology.md),
[`problem`](../docs/templates/problem.md).
