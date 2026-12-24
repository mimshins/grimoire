# Grimoire

A handbook of system design and software engineering: the concepts, patterns,
and working details worth knowing cold — written to be learned once and reviewed
quickly before an interview, a design review, or a decision.

The handbook is plain Markdown in [`content/`](./content/README.md). A small
static site engine turns it into a website with diagrams, sequences, charts, and
interactive figures. It is written by its author together with AI agents, and
built to outlive any particular tool.

> [!NOTE]
> Read it at **<https://mimshins.github.io/grimoire/>**. Two domains are open:
> **System Design** and **Software Engineering**. A new entry is a draft until
> its author accepts it.

## Start here

- **Read the handbook:** [`content/`](./content/README.md), or run the site.
- **Write an entry:** [`docs/authoring.md`](./docs/authoring.md) and the
  [concept](./docs/templates/concept.md),
  [technology](./docs/templates/technology.md), and
  [problem](./docs/templates/problem.md) templates.
- **Draw a figure:** [`docs/figures.md`](./docs/figures.md).
- **Change the site:** [`docs/design.md`](./docs/design.md) and
  [`docs/runbook.md`](./docs/runbook.md).

## Run it

Requires Node.js 24+ and pnpm 10.

```sh
pnpm install
pnpm dev      # http://localhost:4321
pnpm check    # contracts, formatting, tests
pnpm build    # static site in dist/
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

Scope → research → outline → draft → review → accept. Each stage has one output
and one gate; every claim is tied to a source that was opened; an entry is a
`draft` until its author accepts it as `reviewed`. The full contract is
[`docs/authoring.md`](./docs/authoring.md#pipeline).

## Working with AI agents

[`AGENTS.md`](./AGENTS.md) is the single instruction source for every AI tool.
Skills and role agents live in [`.ai/`](./.ai/README.md); tool folders
(`.claude/`, `.opencode/`, `.agents/`) are symlinks into it, so any tool that
reads `AGENTS.md` or the open `SKILL.md` format works without extra setup.

| To…                        | Ask for                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| Start a new entry          | the `write-entry` skill (it begins with scope, with the researcher) |
| Add or improve a figure    | the `make-a-figure` skill, or the illustrator                       |
| Make wording plain         | the `asd-ste100` skill, then the `humanizer` skill                  |
| Fact-check an entry        | the `review-entry` skill, or the reviewer                           |
| Study                      | the `drill` skill, or the examiner                                  |
| Change the site            | the engineer                                                        |
| Tidy up before handing off | the `sync-knowledge` skill                                          |

In Claude Code, skills are slash commands (`/write-entry consistent-hashing`)
and agents are subagents ("use the reviewer agent on …"). In other tools, name
the skill or the role and point the tool at `AGENTS.md`.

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
authors. Mermaid and the two writing skills in `.ai/skills/` (`asd-ste100` and
`humanizer`) are under the MIT license. The typefaces — undefined medium, Geist,
and Geist Mono — are under the SIL Open Font License 1.1 and ship unmodified
with their license files. The sharing pictures use bitmaps sampled from
undefined medium (`site/lib/share-glyphs.json`), which are under the same
license.
