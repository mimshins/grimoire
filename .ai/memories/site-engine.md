---
description:
  The site engine's shape, the properties it must keep, and the design rules
  that are easy to break. Read before touching site/ or scripts/.
last-verified: 2026-12-28
---

# Site engine orientation

Details: [`docs/runbook.md`](../../docs/runbook.md#the-site-engine); reasons:
[ADR-002](../../decisions/ADR-002-static-site-engine.md).

- **Pipeline:** `site/lib/content.ts` (tree) → `markdown.ts` (unified: remark
  plugins for title, figures, callouts, links; rehype for highlighting and
  sections) → `atlas.ts` (realms, cards, figures, paths, map) → `pages.ts` (home
  and generated pages) → `layout.ts` (shell) → `build.ts` (assets, fonts,
  Mermaid, JSON for the browser). `seo.ts` writes the metadata for search
  engines and holds the site's one absolute address. `share-card.ts` draws each
  page's sharing picture; `pnpm dev` skips that step.
- **Booklets:** `content/booklets/<slug>/` loads as page kinds `booklet` and
  `chapter`. Everything that selects `entry` skips them, on purpose.
  `booklet.ts` writes each one again as one page, and `scripts/build-pdf.ts`
  prints it twice to get the page numbers. `pnpm build` drops unpublished ones,
  and `pnpm dev` keeps them.
- **Browser modules:** `app.ts` loads the module of the page. `store.ts` is the
  only owner of progress, and `notes-store.ts` the only owner of notes and the
  only file that knows TanStack DB. Their rules are pure and tested, in
  `progress-model.ts` and `notes-model.ts`. esbuild bundles these scripts, so
  they import each other normally
  ([ADR-012](../../decisions/ADR-012-notes-and-bundling.md)).
- **Strict TypeScript, checked only by `pnpm check:types`.** Node and esbuild
  remove the types without checking them. The shared shapes are in
  `site/lib/types.ts`. No `any`, and only syntax that can be removed
  ([ADR-013](../../decisions/ADR-013-typescript.md)).
- **Sigils and hues** come from an entry's address and its section's order
  ([ADR-009](../../decisions/ADR-009-reader-progress-and-sigils.md)).
- **Booklet covers** are scenes written as text in `site/lib/covers.ts`
  ([ADR-018](../../decisions/ADR-018-booklet-cover-scenes.md)). The printed
  cover is sized to the page, never in millimeters: Chrome shrinks a whole book
  to fit its widest line.
- **Keep:** a strict build, relative URLs only (except in `404.html`), nothing
  fetched from third parties, content readable without JavaScript, no framework,
  no reads from `.ai/`.
- **Contracts live in three places at once:** the doc, the code, and the check
  (`scripts/lib/contract.ts`, `scripts/lib/rules.ts`). Change them together.
- **`pnpm check` cannot tell whether a page is true.** It finds a missing
  experiment script, and `pnpm check:links` finds dead and moved links. The rest
  is [verification](../../docs/authoring.md#verification).
- **`pnpm dev` loads the engine once.** Restart it after editing `site/lib/`.
- **Mermaid's class names are generic** (`note`, `actor`, `edge`). Do not reuse
  one for a page element: a `.note` rule once hid every note in the diagrams.
- **Design decisions not to "fix"** ([design](../../docs/design.md#rules)):
  - no tinted cards, no accent side bars, no pills — the author rejected them;
    blocks are outlined, labels are typed mono text;
  - monospace is the default face; Geist is only for the article body and its
    summary;
  - nothing glows or casts a shadow, in the chrome or in figures;
  - the display face only at 20/30/40px (60px for the home headline, the rank,
    and a booklet's printed cover), for the wordmark, `h1`, `h2`, path names,
    and chart titles;
  - reading is marked by the reader, never by scrolling;
  - interactive figures keep their controls in a bar at the top and never shift
    when operated ([module rules](../../docs/figures.md#the-module));
  - every figure gets zoom (diagrams) and full-screen controls from
    `site/assets/scripts/figure-tools.ts`, typed into its top border; zoom is
    pure CSS on the well (`data-zoom`, `--zoom`, `--lock`), so it survives a
    diagram re-render on a theme or window-width change
    ([figure controls](../../docs/figures.md#figure-controls));
  - dropdowns inside interactive figures are styled by one shared sheet,
    `site/assets/scripts/figure-controls.ts`, appended to each figure's shadow
    root; modules leave a select's look alone (native menu buttons broke the
    typed look);
  - bars are rows of blocks, plots sit in a dot-grid well, marks are square;
  - the dark-theme series colors are deliberately brighter than a conventional
    chart palette ([ADR-003](../../decisions/ADR-003-visual-identity.md)).
- **Commits carry no AI attribution.** `.githooks/commit-msg` refuses a
  co-author trailer or a "Generated with" line naming an AI tool; write commit
  messages without one ([runbook](../../docs/runbook.md#git-hooks)).
- **Nothing on an entry may move when the scripts arrive.** `layout.ts` renders
  each control, and `html:not(.js)` hides it without JavaScript. The scripts
  only fill it in ([reading tools](../../docs/design.md#reading-tools)).
- **Print is a target.** Check print preview after any component change.
- Colors and sizes come from `site/assets/styles/tokens.css` only.
