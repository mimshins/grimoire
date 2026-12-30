# AGENTS.md

The only instruction source for AI agents working on Grimoire — the author's
handbook of system design, software engineering, frontend engineering, and AI
engineering, published as a static site. Every tool reads this file (Claude Code
through `CLAUDE.md` → `@AGENTS.md`); tool folders only point into `.ai/`. Read
this first, then follow the links; do not duplicate their contents here.

AI knowledge layer: [`.ai/README.md`](./.ai/README.md). The handbook's own
knowledge stands alone in [`content/`](./content/README.md), [`docs/`](./docs/),
and [`decisions/`](./decisions/README.md).

## Approval gate — never stage or commit on your own

**Do not run `git add`, `git commit`, or `git push` (or anything that stages,
such as `git mv` or `git rm`) unless the author explicitly asks.** After
verification, stop and hand the work to the author. The
[reviewer agent](./.ai/agents/reviewer.md) runs when the author asks for it. An
approval covers the reviewed diff only.

**Only the author marks an entry `reviewed`.** An agent may recommend it.

## Precedence

When sources disagree, trust them in this order (highest first):

1. the author's explicit instructions;
2. `docs/` — the contracts;
3. `scripts/` and `site/` — the checks and the engine that implement them;
4. `decisions/`;
5. `.ai/memories/`;
6. working memories;
7. assumptions.

Fix or flag the lower source and say so.

For **facts in an entry**, the order is: a cited primary source, then the entry,
then your own recall. When your knowledge disagrees with an entry, open the
source first. If the entry is wrong, fix it at once and report it. If the source
supports the entry, leave it.

## Truth and sources

- **Never fabricate** a fact, a number, a quote, a source, or a URL. What cannot
  be verified is left out, or marked `[unverified]` in a draft.
- **A source you did not open is not a source.** Recall is a lead.
- **Numbers have provenance:** a cited source, or a script committed under
  `scripts/experiments/`.
- **Write in Grimoire's own words.** Other handbooks, courses, and articles may
  inform which topics matter and may be cited; their text, structure, examples,
  and figures are never copied or closely paraphrased
  ([originality](./docs/authoring.md#originality)).
- **When answering a question the handbook covers**, ground the answer in the
  entry and cite it. Where the handbook is silent, say so. Where it is wrong,
  fix it instead of teaching around it.
- **A mistake is fixed when it is found**, old or new, in your task or outside
  it: on the page, on every page that repeats it, and in its script and figure
  ([verification](./docs/authoring.md#verification)). Evidence comes first. A
  wrong fix is worse than an old mistake.

## How work is routed

- **A new or extended entry** follows the pipeline in
  [`docs/authoring.md`](./docs/authoring.md#pipeline) through the
  [write-entry](./.ai/skills/write-entry/SKILL.md) skill: scope → research →
  outline → draft → verify → review → accept. Stop at every gate that names the
  author.
- **A booklet** — a short book in `content/booklets/` — follows
  [its contract](./docs/authoring.md#booklets) through the
  [write-booklet](./.ai/skills/write-booklet/SKILL.md) skill, one command at a
  time. It may re-teach what an entry owns; entries may not.
- **A figure** follows [`docs/figures.md`](./docs/figures.md) through
  [make-a-figure](./.ai/skills/make-a-figure/SKILL.md).
- **Teaching** — a passage that explains follows
  [the explanation rules](./docs/authoring.md#explanation) through
  [explain](./.ai/skills/explain/SKILL.md): show the problem happen before
  naming the idea, carry one example with real values, and walk through the
  figures. Run it before the wording pass.
- **Wording** — new or edited prose passes
  [asd-ste100](./.ai/skills/asd-ste100/SKILL.md) (STE-flavored mode), then
  [humanizer](./.ai/skills/humanizer/SKILL.md), before review: facts, citations,
  headings, and code stay exactly as they were. The rules that hold when the two
  disagree are in [`docs/authoring.md`](./docs/authoring.md#plain-language).
- **Verification** — every new page and every substantive change runs
  [verify-entry](./.ai/skills/verify-entry/SKILL.md) before hand-off, without
  being asked. A **fresh agent** does it, never the one that wrote the text.
- **A review** runs [review-entry](./.ai/skills/review-entry/SKILL.md), on
  request.
- **Study** — a drill or a mock interview — runs
  [drill](./.ai/skills/drill/SKILL.md).
- **A change to the engine, the design, or the structure** that involves real
  trade-offs starts from a spec
  ([`.ai/templates/spec.md`](./.ai/templates/spec.md), in `.ai/specs/`, local),
  is confirmed with the author before code is written, and ends with an ADR when
  it is hard to reverse. Routine fixes need no spec.

## Mandatory actions

- **Follow the entry contract.** Sections, frontmatter, footnoted sources, and
  status as in [`docs/authoring.md`](./docs/authoring.md). A new or
  substantively extended entry is `status: draft`. A correction leaves the
  status as it is.
- **One home per topic.** Before explaining something, find the entry that owns
  it (the Index of Terms, or `aliases` and `terms` in frontmatter) and link to
  it instead. A new entry declares its own `aliases`, `terms`, and `requires`
  ([cross-references](./docs/authoring.md#cross-references)).
- **Keep the map current.** A new entry is linked from its directory's
  `README.md` in reading order and removed from "Planned" in the same change.
- **Hold the design line.** The site follows
  [`docs/design.md`](./docs/design.md) and figures follow
  [`docs/figures.md`](./docs/figures.md). A new component, token, or chart type
  is justified and documented in the same change; changing the identity needs an
  ADR.
- **Record decisions as ADRs.** A new entry type, a dependency that ships to
  readers, an identity change, a hosting or licensing choice.
- **Keep knowledge in sync.** Run
  [sync-knowledge](./.ai/skills/sync-knowledge/SKILL.md) before handing off; use
  the table below. A change that leaves a contract, an index, or a memory stale
  is incomplete.
- **Verify before finishing.** `pnpm check`, and `pnpm build` when `site/` or
  `content/` changed. For a figure, `pnpm sweep:figures <entry>`. For anything
  visual, look at it in a browser — both themes, phone width, and print preview.

## Knowledge maintenance

| If you change...                               | Review...                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| an entry (new, renamed, removed)               | its directory's `README.md`, every link to its slug, `.ai/memories/authoring.md` if it is the exemplar |
| any fact on a page                             | every page, figure, and script that repeats it, through `verify-entry`, then `last-verified`           |
| the entry contract or an entry type            | `docs/authoring.md`, `scripts/lib/contract.ts`, `docs/templates/`, existing entries, an ADR            |
| a booklet's chapter                            | the booklet's `README.md`, the entries that own the same facts, `.ai/workspace/<slug>/state.md`        |
| the figure contract, a chart type, a mark spec | `docs/figures.md`, `site/lib/chart.ts` and its tests, `site/assets/styles/figures.css`                 |
| tokens, typefaces, color, layout, a component  | `docs/design.md`, `site/assets/styles/tokens.css`, print preview, an ADR for identity changes          |
| the content tree or a section                  | `docs/structure.md`, the parent index, `.ai/memories/overview.md`                                      |
| the engine, scripts, hooks, or CI              | `docs/runbook.md`, `README.md`, `.ai/memories/site-engine.md`                                          |
| a dependency                                   | an ADR if it ships to readers; `decisions/ADR-002-static-site-engine.md` lists the current set         |
| the AI layer (skills, agents, adapters)        | `.ai/README.md`, this file, `README.md#working-with-ai-agents`                                         |

## Where things live

| Topic                                                  | Location                                   |
| ------------------------------------------------------ | ------------------------------------------ |
| The handbook's entries and indexes                     | [`content/`](./content/README.md)          |
| Repository layout, the content tree, naming            | [`docs/structure.md`](./docs/structure.md) |
| The entry contract and the writing pipeline            | [`docs/authoring.md`](./docs/authoring.md) |
| Diagrams, charts, interactive figures                  | [`docs/figures.md`](./docs/figures.md)     |
| Visual identity, tokens, components, print             | [`docs/design.md`](./docs/design.md)       |
| Commands, the site engine, checks, troubleshooting     | [`docs/runbook.md`](./docs/runbook.md)     |
| Accepted decisions (ADRs)                              | [`decisions/`](./decisions/README.md)      |
| Agent orientation, skills, roles, templates            | [`.ai/`](./.ai/README.md)                  |
| Per-entry working material and task specs (gitignored) | `.ai/workspace/`, `.ai/specs/`             |

## Non-negotiables

**Content**

- One concept per entry; the sections of its type, in order; nothing else at
  `##`.
- Every factual claim is cited with a footnote; every source is cited.
- Every figure has a caption and a text alternative; every chart has real data
  and a `source`; every interactive figure has a `guide`, keeps its controls at
  the top, and never shifts when operated.
- Every entry has a worked example; an invented scenario is never presented as a
  real system.
- Content links are relative paths to `.md` files and stay inside `content/`.
- A topic is explained in one entry; a title, alias, or term has one home.
  Booklets are the one exception.
- A booklet has no interactive figures, and is published whole.

**Site and design**

- No framework, no third-party requests at run time; esbuild bundles the browser
  scripts and nothing else; every URL relative, except the metadata in
  `site/lib/seo.ts` and the links of `404.html`; content readable without
  JavaScript.
- Colors, fonts, and sizes come from `tokens.css`. The display face only at 20,
  30, or 40px, and 60px for the home headline, the rank, and a booklet's printed
  cover.
- Monospace is the default face; the reading face is only for the article body
  and its summary.
- No tinted cards, no accent side bars, no pills, no glows, no decoration.
  Blocks are outlined; labels are typed mono text.
- Focus is always visible; nothing is conveyed by color alone; print stays
  clean.
- Runtime code never reads from `.ai/`.
- No code comments beyond a file-header doc comment and a short note on a
  constraint the code cannot express.
- Never weaken a check or a test to go green.

**Process and safety**

- The approval gate above; one logical change at a time.
- **No AI attribution.** Commits, pull requests, issues, code, docs, and entries
  name no AI model or agent as an author: no co-author trailer, no "Generated
  with" line, no agent footer. The `commit-msg` hook refuses one in a commit
  message; never bypass it (`--no-verify`) to get one through. History already
  pushed is not rewritten.
- No secrets, tokens, credentials, or private hostnames in any file.
- Unknowns become `<!-- TODO -->` markers, `[unverified]` flags, or questions —
  never guesses.

## Key commands

```sh
pnpm dev             # preview with live reload (restart after editing site/lib/)
pnpm build           # build the site into dist/ (--drafts: with unpublished booklets)
pnpm build:pdf       # print the booklets in dist/ (needs Chrome)
pnpm check           # content contracts + lint + formatting + tests (pre-push runs it)
pnpm check:content   # entries, figures, links, the agent layer
pnpm check:links     # dead and moved links of some pages (needs the network)
pnpm check:types     # tsc
pnpm check:lint      # oxlint
pnpm test            # unit tests
pnpm sweep:figures   # operate every interactive figure in headless Chrome
pnpm format          # fix formatting
```

Full reference and troubleshooting: [`docs/runbook.md`](./docs/runbook.md).
