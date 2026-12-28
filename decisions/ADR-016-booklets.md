# ADR-016 — Booklets, on the Web and as a PDF

- **Status:** Accepted
- **Date:** 2026-12-28
- **Topic:** content / site

## Context

The author wants to publish short books next to the handbook. The first is _All
You Need Is Postgres_. A booklet is read from start to end, follows one example
through every chapter, and must also be a PDF that feels like a book.

The handbook is built for the opposite use. An entry stands alone, and
[ADR-007](./ADR-007-cross-references.md) gives every topic one home. A book
about Postgres has to teach indexes, MVCC, and the outbox again, although
entries own them.

## Decision

1. **A booklet is a directory in `content/booklets/`.** Its `README.md` holds
   the preface and the contents. Each chapter is one file.
2. **Booklets stand beside the handbook.** They have their own page, a link in
   the top bar, and their own sidebar. Search and notes cover chapters. The map,
   library, paths, practice, arcade, progress, and Index of Terms do not.
3. **A chapter may teach what an entry owns.** It does so in its own words, for
   the book's example, and links to the entry. It claims no `aliases` or
   `requires`. Its `terms` fill the booklet's own index. Between entries, the
   rule of one home is unchanged.
4. **A booklet is published whole.** The build leaves it out until its author
   marks it `reviewed`, and the check allows that only when every chapter is
   `reviewed` and none is still planned.
5. **Chrome prints the PDF from the same HTML.** The build writes the booklet as
   one long page, and `pnpm build:pdf` prints it on A4. CI runs this before it
   publishes. The PDF is not in git.
6. **Page numbers come from printing twice.** Chrome cannot print the number of
   the page a link leads to. So the script prints once, reads from the PDF where
   each heading is, writes the numbers in, and prints again until they agree.
7. **Booklets have no interactive figures,** because paper cannot run them. A
   drawing in text with a caption is a figure, for page layouts and query plans.

## Options considered

- **A folder outside `content/`.** Rejected: `content/` is what readers see, and
  the loader, the checks, and the links already work there.
- **Pandoc, LaTeX, or Typst for the PDF.** Rejected: a second renderer for
  diagrams, callouts, and code would drift from the site.
- **Paged.js.** It adds page numbers and running heads in the browser. Rejected:
  current Chrome already has page boxes and running heads, and the one missing
  part is small.
- **The PDF in git.** Rejected: a large file that goes out of date.
- **Publishing chapter by chapter.** Rejected by the author. Readers get the
  finished book.
- **Counting chapters as progress.** Rejected by the author. It would change the
  rank of every current reader.

## Rationale

The booklets reuse the Markdown, the figures, the checks, and the identity, so
one source gives both editions. A separate page kind keeps chapters out of the
atlas without a list of exceptions.

## Consequences

- Publishing a booklet now needs Chrome in CI. `pnpm build` still does not.
- The number reader knows only the PDFs that Chrome writes. If an update changes
  their structure, `pnpm build:pdf` fails, and so does the deployment. Nothing
  wrong is published.
- An unpublished booklet is out of the site, but the repository is public, so
  its Markdown can be read there.
- A fact can now live in an entry and in a chapter. When one is corrected, check
  the other.
- An entry cannot link to an unpublished booklet. The build fails on the link.
