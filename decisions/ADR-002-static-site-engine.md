# ADR-002 — A Self-Owned Static Site Engine

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** site / tooling

## Context

Grimoire is published as an online handbook built with HTML, CSS, and
JavaScript, with diagrams, sequences, and charts as first-class content. The
source must stay durable plain text, the site must last for years with little
maintenance, and the author already maintains a content compiler built on
unified in another repository.

## Decision

1. **Markdown is the source; the site is a build artifact.** `site/` compiles
   `content/` into static HTML in `dist/`. Entries stay readable on any Git
   host.
2. **No framework.** The engine is a small Node build in plain ES modules
   (`.mjs`, JSDoc types), plain CSS concatenated into one file, and plain
   browser modules. There is no bundler and no client-side framework.
3. **The Markdown pipeline is unified**: remark-parse → remark-gfm → Grimoire's
   remark plugins (title, figures, callouts, links) → remark-rehype → Grimoire's
   rehype plugins (Shiki highlighting, headings and sections, tables) →
   rehype-stringify.
4. **Figures are fenced blocks.** `mermaid` is rendered in the browser by a
   self-hosted Mermaid, loaded only on pages with a diagram. `chart` is a YAML
   spec rendered at build time to HTML and SVG by Grimoire's own renderer.
   `figure` mounts a dependency-free custom element from `site/assets/figures/`.
5. **Self-contained output.** Every URL is relative, so `dist/` works from any
   base path. Fonts and Mermaid are copied into `dist/`; nothing is requested
   from a third party at run time.
6. **Strict build and progressive enhancement.** An unresolved link or an
   invalid figure spec fails the build. Content, navigation, code, and charts
   are static HTML; scripts add search, theming, hover layers, diagrams, and
   interactive figures.
7. **Dependencies.** Shipped to readers: `mermaid`,
   `@fontsource-variable/geist`, `@fontsource-variable/geist-mono` (font files
   only). Build-time only: `unified`, `remark-parse`, `remark-gfm`,
   `remark-rehype`, `rehype-stringify`, `unist-util-visit`, `shiki`, `yaml`, and
   `oxfmt` for formatting. Adding anything that ships to readers needs an ADR.

## Options considered

- **A documentation framework** (Astro Starlight, VitePress, Docusaurus). Fast
  to start and feature-rich, but each brings a framework release cycle, a theme
  system to fight for a custom identity, and migrations every year or two. The
  handbook's needs — a tree, a page shell, three figure types — are small enough
  to own.
- **Hand-written HTML entries.** Full control, but prose in HTML diffs and
  reviews badly, is hostile to agents and to GitHub reading, and couples content
  to markup.
- **markdown-it instead of unified.** Simpler API, but token splicing is a poor
  fit for figure, caption, and section transforms, and unified matches the
  author's existing compiler so plugins move between the two.
- **Rendering Mermaid at build time.** Better for no-JavaScript readers, but it
  needs a headless browser in the build. Deferred: the diagram source stays
  readable without JavaScript.
- **A charting library.** Rejected for charts that are static in nature: a small
  renderer gives responsive, themeable, accessible HTML with a table view and no
  client-side dependency.

## Rationale

The durable asset is the Markdown. Owning a few hundred lines of build code
costs less over years than tracking a framework, and keeps every design and
figure decision in the handbook's hands. unified's syntax-tree model makes the
figure conventions explicit plugins instead of string manipulation.

## Consequences

- Features a framework would give for free are written here when needed: search
  is a small client-side index, there is no versioning or i18n.
- Diagrams need JavaScript; charts and everything else do not.
- The engine has unit tests (`pnpm test`); `pnpm dev` must be restarted after
  engine changes.
- Deployment is not decided. The output is host-agnostic; the host, domain, and
  a 404 page are a future ADR.
- Search, the chart renderer, and the Mermaid theme are Grimoire's code to
  maintain.
