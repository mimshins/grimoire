# Structure

Where everything lives, and the rules that keep the handbook navigable as it
grows. The reasons are in
[ADR-001](../decisions/ADR-001-knowledge-layout-and-agent-layer.md).

## Repository layout

| Path         | Holds                                                        | Test question                                       |
| ------------ | ------------------------------------------------------------ | --------------------------------------------------- |
| `content/`   | The handbook: every page a reader sees                       | Would a reader of the site see it?                  |
| `docs/`      | How the handbook is written, drawn, designed, and built      | Would a human contributor need it without AI?       |
| `decisions/` | Accepted decisions about the handbook itself, and why (ADRs) | Does it record _why_ something was decided?         |
| `site/`      | The engine that turns `content/` into the website            | Is it code or styling that ships to readers?        |
| `scripts/`   | Checks and reproducible experiments behind charts            | Is it tooling that runs on a contributor's machine? |
| `.ai/`       | The agent layer: orientation, skills, roles, templates       | Is it only useful to an AI agent?                   |
| `dist/`      | The built site (generated, gitignored)                       | —                                                   |

Two rules hold the layout together:

- **The handbook stands alone.** Delete `.ai/` and every tool adapter, and the
  content, the site, the checks, and the decisions all still work.
- **One source of truth.** Link to a rule; never copy it. `docs/` states the
  contract, `scripts/lib/contract.ts` enforces it, and `.ai/` points at both.

## Content tree

```text
content/
  README.md                     the home page
  paths.yaml                    the learning paths
  booklets/<booklet>/           a short book, outside the handbook's tree
    README.md                   its preface and contents
    <chapter>.md                one chapter
  <domain>/
    README.md                   the domain's index
    <section>/
      README.md                 the section's index
      <entry>.md                one entry
      <entry>/…                 optional assets for that entry (images)
```

- A **domain** is a field of knowledge: `system-design` for how systems are put
  together, `software-engineering` for how the code and the teams inside them
  are, `frontend-engineering` for what runs in the browser, and `ai-engineering`
  for how software uses language models.
- A **section** groups entries on one theme inside a domain: `core-concepts`,
  `core-technologies`, `reliability`. The domain's index lists the sections that
  are open and the ones that are planned.
- An **entry** is one concept in one file. If an entry needs two titles, it is
  two entries.

- A **booklet** is a book on one subject, read in order. It belongs to no domain
  ([authoring](./authoring.md#booklets)).

Every directory except `booklets/` has a `README.md`, and that file is the
directory's **index**:

- It links to every child — each entry in the directory and each child section's
  `README.md`. An unlisted child fails the check.
- **The order of those links is the reading order.** The site's navigation and
  its previous/next links follow it. To reorder the handbook, reorder the list.
- Planned entries go in a "Planned" table without links. A planned entry has no
  file; it gets one when its first draft lands.
- Some pages are generated, not written: the **Index of Terms** at `/terms/`,
  built from every entry's title, `aliases`, and `terms`
  ([cross-references](./authoring.md#cross-references)), and the Map, Library,
  Paths, Booklets, Practice, Arcade, Notes, and Progress pages
  ([the atlas](./design.md#the-atlas)). No content file at the top level may
  take their names.
- `paths.yaml` lists the **learning paths**. Each has a `name`, a `slug`, a
  one-line `promise`, and the `entries` in order, as paths from `content/`. A
  path has one goal, starts with an entry a newcomer can follow, and is short
  enough to finish: about seven to eleven entries.

Each page's URL follows its path:
`content/system-design/core-concepts/caching.md` is served at
`/system-design/core-concepts/caching/`.

## Naming

- Files and directories are `kebab-case`. The file name is the entry's **slug**:
  it appears in URLs and in every link to the entry.
- Slugs are stable. Renaming one means updating every link to it in the same
  change (`pnpm check:content` finds them).
- Name an entry after the concept, as a reader would search for it:
  `consistent-hashing`, not `hashing-techniques-part-2`.

## Adding a section

A new section or domain changes the map every reader uses, so it is a decision:

1. Check that the entries do not fit an existing section.
2. Give it a `README.md` with `title` and `summary`, and link it from its
   parent's index.
3. If it introduces a new **entry type** (a different set of sections — see
   [authoring](./authoring.md#entry-types)), add the type to
   `scripts/lib/contract.ts`, a template to `docs/templates/`, and record the
   decision in an ADR.
