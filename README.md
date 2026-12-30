# Grimoire

A handbook of system design, software engineering, frontend engineering, and AI
engineering: the concepts, patterns, and working details worth knowing cold —
written to be learned once and reviewed quickly before an interview, a design
review, or a decision.

The handbook is plain Markdown in [`content/`](./content/README.md). A small
static site engine turns it into a website with diagrams, sequences, charts, and
interactive figures. It is written by its author together with AI agents, and
built to outlive any particular tool.

> [!NOTE]
> Read it at **<https://mimshins.github.io/grimoire/>**. Four domains are open:
> **System Design**, **Software Engineering**, **Frontend Engineering**, and
> **AI Engineering**. A new entry is a draft until its author accepts it.

## Start here

- **Read the handbook:** [`content/`](./content/README.md), or run the site.
- **Write an entry:** [`docs/authoring.md`](./docs/authoring.md) and the
  [concept](./docs/templates/concept.md),
  [technology](./docs/templates/technology.md), and
  [problem](./docs/templates/problem.md) templates.
- **Write a booklet,** a short book for the web and a PDF:
  [`docs/authoring.md`](./docs/authoring.md#booklets).
- **Draw a figure:** [`docs/figures.md`](./docs/figures.md).
- **Change the site:** [`docs/design.md`](./docs/design.md) and
  [`docs/runbook.md`](./docs/runbook.md).

## Run it

Requires Node.js 24+ and pnpm 10.

```sh
pnpm install
pnpm dev      # http://localhost:4321
pnpm check    # contracts, lint, formatting, tests
pnpm build    # static site in dist/
pnpm build:pdf    # the booklets as PDFs, after a build; needs Chrome
```

## Layout

| Path                                  | Holds                                                     |
| ------------------------------------- | --------------------------------------------------------- |
| [`content/`](./content/README.md)     | The handbook: entries and their indexes                   |
| [`docs/`](./docs/)                    | Contracts: structure, authoring, figures, design, runbook |
| [`decisions/`](./decisions/README.md) | Why the handbook is built the way it is (ADRs)            |
| `site/`                               | The static site engine, styles, and browser scripts       |
| `scripts/`                            | Contract checks and reproducible chart experiments        |
| [`.ai/`](./.ai/README.md)             | The agent layer: orientation, skills, roles, templates    |

How the pieces fit: [`docs/structure.md`](./docs/structure.md).

## How an entry is made

Scope → research → outline → draft → verify → review → accept. Each stage has
one output and one gate. A cited claim is tied to a source that was opened, and
a fresh reader checks the finished page against its sources. An entry is a
`draft` until its author accepts it as `reviewed`. The full contract is
[`docs/authoring.md`](./docs/authoring.md#pipeline).

Did you find a mistake? Please open an issue with the page and the sentence.

## Working with AI agents

[`AGENTS.md`](./AGENTS.md) is the single instruction source for every AI tool.
Skills and role agents live once in [`.ai/`](./.ai/README.md). The tool folders
(`.claude/`, `.omp/`, `.opencode/`, `.agents/`) only point into it, through
relative symlinks. On Windows, enable `core.symlinks` before you clone.

| To…                        | Ask for                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| Start a new entry          | the `write-entry` skill (it begins with scope, with the researcher) |
| Write a booklet            | the `write-booklet` skill, one command at a time                    |
| Add or improve a figure    | the `make-a-figure` skill, or the illustrator                       |
| Make a page teach better   | the `explain` skill                                                 |
| Make wording plain         | the `asd-ste100` skill, then the `humanizer` skill                  |
| Find and fix mistakes      | the `verify-entry` skill, with an agent that did not write the page |
| Get a verdict on an entry  | the `review-entry` skill, or the reviewer                           |
| Study                      | the `drill` skill, or the examiner                                  |
| Change the site            | the engineer                                                        |
| Tidy up before handing off | the `sync-knowledge` skill                                          |

Name the skill in any tool ("use the write-entry skill for …"). Role agents are
called like this:

| Tool             | Finds the agents in | Call one with                                             |
| ---------------- | ------------------- | --------------------------------------------------------- |
| Claude Code      | `.claude/agents`    | "use the reviewer agent on …"                             |
| Oh My Pi         | `.omp/agents`       | "use the reviewer agent on …"                             |
| OpenCode         | `.opencode/agents`  | `@reviewer`                                               |
| Codex and others | —                   | "act as the reviewer defined in `.ai/agents/reviewer.md`" |

Agents never stage, commit, or push on their own, and never mark an entry
`reviewed`.

## Licenses

© 2026 Mostafa Shamsitabar.

- **The handbook,** which is everything in [`content/`](./content/README.md), is
  under [Creative Commons Attribution 4.0](./LICENSE-CONTENT). Share it and
  adapt it, and give credit with a link to
  <https://mimshins.github.io/grimoire/>.
- **Everything else** is under the [MIT license](./LICENSE). So are the code
  samples inside the entries.

Parts made by others keep their own licenses. Quotations belong to their
authors. Mermaid, TanStack DB, and the two writing skills in `.ai/skills/`
(`asd-ste100` and `humanizer`) are under the MIT license. The typefaces —
undefined medium, Geist, and Geist Mono — are under the SIL Open Font License
1.1 and ship unmodified with their license files. The sharing pictures use
bitmaps sampled from undefined medium (`site/lib/share-glyphs.json`), which are
under the same license.
