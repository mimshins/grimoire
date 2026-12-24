# ADR-012 — Notes in the Browser, TanStack DB, and One Bundling Step

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** engine / reader data

## Context

Readers study from the handbook, and could not mark a passage or write anything
down. Notes are the reader's own words, so losing them is worse than losing
progress. The site has no server ([ADR-002](./ADR-002-static-site-engine.md)),
and the author wants the storage to be easy to replace.

## Decision

1. **Highlights and notes live in the reader's browser,** in IndexedDB, through
   **TanStack DB** (`@tanstack/db`, MIT). It ships to readers.
2. **One module knows that.** `notes-store.js` is the storage layer. Its header
   states what each function promises, and nothing else imports TanStack DB.
3. **A passage is remembered by its words**: the quote and 40 characters on each
   side, with whitespace collapsed. When the words are gone, the note stays and
   says so.
4. **One file moves everything.** It holds progress and notes. Loading it
   replaces progress and merges notes: the newer edit wins and none is deleted.
5. **esbuild bundles the browser scripts** in `site/lib/build.mjs`. It replaces
   the rule "there is no bundler" of ADR-002. The figures, the styles, and the
   pages are written as before, and there is still no framework.

Progress stays in `localStorage`, as
[ADR-009](./ADR-009-reader-progress-and-sigils.md) decided.

## Options considered

- **IndexedDB with no library.** Smaller by about 35 KB compressed. The author
  chose TanStack DB for its live collections and its room to grow.
- **Vite.** It wants to own the pages and the development server, and here the
  engine writes both. esbuild is one call inside the build.
- **tsdown.** It builds packages for npm, not scripts for a site.
- **A backup in the reader's GitHub gist.** Postponed. A login needs a small
  server, a secret gist is readable by anyone with its link, and the permission
  covers every gist the reader has.

## Consequences

- TanStack DB is a release candidate, so its version is pinned exactly. An
  upgrade is a deliberate change that needs the notes tested again.
- An entry, the Notes page, and the Progress page load it, about 35 KB
  compressed. No other page does.
- Saved data belongs to the site's address. Moving to another domain leaves it
  behind, unless the reader takes the file along.
- A browser may delete the data. The site says so beside the save button.
- Scripts import each other normally. The version query that each import carried
  by hand is gone.
