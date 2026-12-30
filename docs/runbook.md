# Runbook

How to run, check, and extend Grimoire. The reasons behind the engine are in
[ADR-002](../decisions/ADR-002-static-site-engine.md).

## Prerequisites

- Node.js 24 or newer
- pnpm 10 (`corepack enable` picks up the pinned version)

```sh
pnpm install   # also points git at .githooks/ (see "Git hooks" below)
```

## Commands

```sh
pnpm dev             # preview at http://localhost:4321 with live reload
pnpm build           # build the site into dist/ (--drafts: with unpublished booklets)
pnpm build:pdf       # print the booklets in dist/ with headless Chrome
pnpm check           # everything below; the pre-push hook and CI run this
pnpm check:content   # the entry, figure, link, and agent-layer contracts
pnpm check:links     # dead and moved links (needs the network; not in pnpm check)
pnpm check:types     # types (tsc)
pnpm check:lint      # code mistakes (oxlint)
pnpm check:format    # formatting (oxfmt)
pnpm test            # unit tests for the engine and the checks
pnpm sweep:figures   # operate every interactive figure in headless Chrome
pnpm format          # fix formatting
```

`pnpm dev` watches `content/` and `site/assets/`. Restart it after changing
`site/lib/` — the engine is loaded once.

## The site engine

`site/` turns `content/` into a static site in `dist/`. It has no framework: a
small Node build, plain CSS, and browser modules. All of it is TypeScript
([ADR-013](../decisions/ADR-013-typescript.md)). Node runs the files directly
and esbuild compiles what the browser loads. Neither checks types, so run
`pnpm check:types`.

| Path                     | Does                                                                  |
| ------------------------ | --------------------------------------------------------------------- |
| `site/lib/content.ts`    | Loads `content/` into a page tree; reading order from the indexes     |
| `site/lib/markdown.ts`   | The unified pipeline: Markdown → HTML, figures, callouts, links       |
| `site/lib/chart.ts`      | Validates a `chart` spec and renders it to HTML and SVG               |
| `site/lib/layout.ts`     | The page shell: top bar, navigation, header, contents, end, dock      |
| `site/lib/atlas.ts`      | Realms, cards, figures, paths, the map, and the browser's data        |
| `site/lib/pages.ts`      | The home page, the eight generated pages, and `404.html`              |
| `site/lib/booklet.ts`    | A booklet's cover, and the whole booklet as one page for print        |
| `site/lib/covers.ts`     | The scenes on the covers, one character a pixel                       |
| `site/lib/seo.ts`        | Metadata for search engines and link previews, and the sitemap        |
| `site/lib/share-card.ts` | The picture a shared link shows, drawn for every page                 |
| `site/lib/build.ts`      | Orchestrates a build and copies assets, fonts, and Mermaid            |
| `site/lib/types.ts`      | The shapes the engine passes around and the browser's data            |
| `site/assets/styles/`    | Stylesheets, concatenated in a fixed order into one file              |
| `site/assets/scripts/`   | Browser modules, bundled by esbuild; `app.ts` loads what a page needs |
| `site/assets/figures/`   | Interactive figures, one custom element per file                      |
| `site/assets/fonts/`     | The display face and its license (Geist comes from `node_modules`)    |

Properties worth keeping:

- **The build is strict.** An unresolved link or an invalid figure spec fails
  it.
- **Every URL is relative**, so `dist/` works from any base path without
  configuration. `404.html` is the exception. GitHub Pages serves it at the
  address that was asked for, however deep, so its links start at the path of
  `SITE_URL`.
- **Nothing is fetched from a third party at run time.** Fonts and Mermaid are
  copied into `dist/`.
- **The page works without JavaScript**: content, navigation, code, and charts
  are static HTML, and so are the map, the library, and the paths. Scripts add
  search, settings, progress, notes, practice, hover layers, diagram rendering,
  and interactive figures.
- **Progress stays in the browser.** `store.ts` owns the `grimoire-progress` key
  in `localStorage`; no other module touches it. The rules are in
  `progress-model.ts`, which has no page or storage in it, so it is tested.
- **Notes have one storage layer.** `notes-store.ts` is the only file that knows
  TanStack DB and IndexedDB, and its header states what each function promises.
  To change the storage, change that file. The rules for finding a passage,
  merging, and checking a file are in `notes-model.ts`, and are tested.
- **`@tanstack/db` is pinned to an exact version,** because it is a release
  candidate. After an upgrade, try notes in a browser: add, edit, delete all,
  reload, load a file, and watch a second tab.
- **Runtime code never reads from `.ai/`.**

### What the browser loads

| File            | Holds                                             | Loaded                  |
| --------------- | ------------------------------------------------- | ----------------------- |
| `handbook.json` | Every page: title, summary, names, headings, size | Search, map, previews   |
| `words.json`    | The distinct words of every entry                 | When search opens       |
| `cards.json`    | Every self-check question and answer              | Entries, home, practice |
| `figures.json`  | Every interactive figure's HTML                   | The arcade              |

## Adding an interactive figure

Interactive figures are the preferred form for a mechanism
([figures](./figures.md#interactive-figures)).

1. Create `site/assets/figures/<name>.ts` defining the custom element
   `gr-<name>`. Start from `hash-ring.ts`: a control bar at the top, a stage
   below it, and reserved sizes for everything that changes.
2. Use it in an entry with a `figure` block naming it, with `alt`, a `guide`,
   and a caption.
3. Operate every control and confirm **nothing on the page moves**, and that
   focus stays on the control you used.
4. Check it in both themes, at phone width, with the keyboard, and in print
   preview.

## Booklets

A booklet appears on the site when its `README.md` says `status: reviewed`
([authoring](./authoring.md#booklets)). Until then:

```sh
pnpm dev                                 # shows it, without its PDF
pnpm build --drafts && pnpm build:pdf    # writes dist/booklets/<slug>/<slug>.pdf
```

`pnpm build` writes each booklet a second time as one long page,
`dist/booklets/<slug>/print/`. `pnpm build:pdf` prints that page in headless
Chrome, reads from the PDF which page each heading is on, writes the numbers
into the contents, the index, and the references, and prints again until they
agree. It fails on a diagram that did not draw and on a reference that leads
nowhere.

CI runs both before it publishes. `pnpm build` removes the PDF with the rest of
`dist/`, so run `pnpm build:pdf` after every build.

## Adding a chart type or an entry type

Both are contracts, so each changes in three places at once:

- a chart type: `site/lib/chart.ts`, its tests, and
  [figures](./figures.md#charts);
- an entry type or a chapter type: `scripts/lib/contract.ts`, a template in
  `docs/templates/`, and [authoring](./authoring.md#entry-types) — plus an ADR.

## Checks

`pnpm check:content` reports `file:line  level  message` and fails on any error:

- frontmatter, the title heading, sections and their order, tags, dates;
- sources: every footnote cited, every citation defined;
- figures: a caption, a valid spec, a text alternative;
- experiments: every script that a page names exists;
- indexes that miss a child, and broken links or anchors anywhere in the
  repository;
- learning paths that name a missing entry, or one entry twice;
- booklets: chapter numbers, drawings that fit a phone, and no planned or draft
  chapter in a published one;
- the agent layer: skill and agent frontmatter, the `.ai/README.md` index, the
  tool adapters, and any stray file in a tool folder.

A stale entry (`last-verified` over a year old) is a warning, not a failure.

`pnpm check:links [page…]` requests the external links of some pages, by slug or
path, or of the whole handbook. It fails on a dead link and lists the ones that
moved for good. "blocked" means that the site refused the script or did not
answer, so open that link by hand. None of these checks can tell whether a page
is true. That is the work of [verification](./authoring.md#verification).

## Lint

[`.oxlintrc.json`](../.oxlintrc.json) turns on oxlint's correctness, suspicious,
and performance rules, and names the others that catch bugs. A rule that is off
there is a matter of style in this code. Do not turn one off to get a change
through.

## Dependencies

[`pnpm-workspace.yaml`](../pnpm-workspace.yaml) guards every install:

- a version must be at least 7 days old;
- no dependency runs an install script;
- a new dependency is saved at an exact version.

Dependabot proposes updates once a week, for packages and for the pinned GitHub
Actions, with the same wait.

## Sweeping figures

`pnpm check` reads text; it cannot see a figure. `pnpm sweep:figures` can: it
serves `dist/`, opens each entry in headless Chrome at 1280px and 390px, and
operates every control of every interactive figure.

```sh
pnpm build
pnpm sweep:figures                       # every entry
pnpm sweep:figures caching sharding      # some entries, by slug
pnpm sweep:figures caching --shots /tmp/shots   # also save pictures
```

It fails when a figure changes size while operated, a diagram did not render or
the page's CSS hides part of it, a diagram's label spills out of its box or cuts
a word in two, a diagram's text is under 10px, a script threw, the page, a
figure, or a drawing in text scrolls sideways, a figure has no `role="status"`
readout, or a figure uses a drop shadow, a gradient, a filter, or a face other
than mono. `--shots` saves one picture per figure in the light theme at both
widths and in the dark theme, named `<slug>-figure-<n>-<width>-<theme>.png` —
look at them; the sweep cannot judge whether a figure reads well.

It sweeps the chapters of a booklet too, when they are in `dist/`.

It needs Chrome (`CHROME_PATH` overrides where it is looked for), so it is not
part of `pnpm check` or CI. Run it after adding or changing a figure, and before
handing off an entry.

## Git hooks

`pnpm install` points git at [`.githooks/`](../.githooks/) (`core.hooksPath`).

| Hook         | Does                                                                  |
| ------------ | --------------------------------------------------------------------- |
| `commit-msg` | Refuses a commit message that credits an AI tool or an agent          |
| `pre-commit` | Checks the format and the lint of the staged files                    |
| `pre-push`   | Runs `pnpm check` and `pnpm build` before anything leaves the machine |

- **No AI attribution in history.** A co-author trailer naming an AI model, a
  "Generated with" line, or an AI vendor's noreply address stops the commit. The
  handbook's history names only people. The hook is tested by
  `scripts/commit-msg-hook.test.ts`; do not bypass it to get an attribution
  through.
- Emergency bypass for `pre-push`: `git push --no-verify`. CI runs the same
  checks.

## Deployment

The site is at <https://mimshins.github.io/grimoire/>, on GitHub Pages
([ADR-010](../decisions/ADR-010-github-pages.md)). Every push to `main` runs
[`ci.yml`](../.github/workflows/ci.yml): it checks, builds, prints the booklets,
and then publishes `dist/`. A failed check publishes nothing, and the last good
site stays up. A pull request is checked but never published.

- **Publish again without a change:** re-run the latest CI run on `main`.
- **Go back to an older version:** revert the commit and push. Re-running an old
  run publishes that old version too, until the next push.

`pnpm build` produces a self-contained `dist/` that any static host can serve
from any path, so moving to another host needs no change to the site.

<!-- TODO: a custom domain and a 404 page, if the author wants them. -->

## Search engines

`site/lib/seo.ts` writes what a search engine and a link preview read:

- **A canonical address** for every page, so `practice/?realm=…` and other
  variants count as one page.
- **A title** with the topic, its domain, and the site's name. The description
  is the entry's `summary`, so a good summary is also a good search result.
- **Structured data:** the article and its author for an entry, and the
  breadcrumb for every page below a domain.
- **Sharing tags** with a picture for each page, `share.png` beside its
  `index.html` ([design](./design.md#the-sharing-picture)).
- **`sitemap.xml`** with every page except Progress. That page belongs to one
  reader, so it is marked `noindex`.
- **Google's ownership tag,** on the home page only. Search Console checks it
  again from time to time, so removing it ends the author's access.

These need absolute URLs, so the site's address is written once, as `SITE_URL`
in that file. Change it there when the site moves.

Two things do not work while the site lives under a path on a shared host:

- **`robots.txt`.** Crawlers read it only at the root of the host. Without one,
  everything may be crawled, which is what we want.
- **A site name in Google's results.** Google supports it for a domain or a
  subdomain, and not for a folder.

A crawler therefore cannot discover the sitemap alone. Submit it once in
[Google Search Console](https://search.google.com/search-console) and in
[Bing Webmaster Tools](https://www.bing.com/webmasters), under the author's
account.

## Troubleshooting

- **Search Console says "Sitemap could not be read".** Google showed this for
  our sitemap on 2026-12-24, while the file was well formed and opened normally.
  Other owners of `github.io` sites report the same, and some say that a custom
  domain ended it. Nobody has confirmed the cause. Check that the file still
  opens and lists every page, then leave it. Google also finds pages through
  links, and "Request indexing" works without the sitemap.

- **The build says the display face cannot draw a character.** A title or a
  summary uses a character that is not in `site/lib/share-glyphs.json`. Reword
  it, or add the character's bitmap there.

- **`pnpm build:pdf` says the PDF has no page tree that can be read.** A Chrome
  update changed how it writes PDFs. `scripts/lib/pdf.ts` reads them.
- **A diagram shows its source instead of a drawing.** Mermaid failed to parse
  it; the browser console has the error.
- **A heading in the display face looks blurry.** Its size is not a multiple of
  10px — use a `--display-*` token.
- **The check reports an unlisted child.** Link the new file from its
  directory's `README.md`.
- **Symlinks in the tool folders (`.claude/`, `.omp/`, `.opencode/`, `.agents/`)
  are plain files on Windows.** Enable `git config core.symlinks true` and check
  out again.
