# ADR-018 — Arcade Scenes on the Booklets' Covers

- **Status:** Accepted; amends
  [ADR-009](./ADR-009-reader-progress-and-sigils.md)
- **Date:** 2026-12-30
- **Topic:** design

## Context

A booklet's cover showed its sigil, like any entry. But a sigil means "an entry
you can light by reading it", and a booklet is not an entry. A sigil also says
nothing about the book. Publishers of technical books are known by their covers:
O'Reilly has its animals, and Manning has its old prints of costumes. The author
asked for covers with a character of their own, drawn as scenes from arcade
games.

## Decision

1. **Every booklet has a scene of its own.** It looks like a screen of an arcade
   game and shows what the book is about. In _All You Need Is Postgres_, one
   elephant carries a whole backend on its back.
2. **The games do not exist.** A scene copies no character, level, or logo from
   a real game or from a project's mascot.
3. **A scene is text**: 72 rows of 104 characters in `site/lib/covers.ts`, one
   character a pixel. It is drawn by hand, and its colors are those of the dark
   theme and two browns.
4. **The scene goes wherever the cover goes:** the booklet's page, the list of
   booklets, the PDF, and the sharing pictures of the booklet and its chapters.
5. **A booklet cannot be published without one.** The build fails. A draft has a
   plain cover.

Entries keep their sigils. ADR-009 rejected drawn illustrations because there
would be one for each entry. There are only a few booklets.

## Options considered

- **Keep the sigil.** Rejected by the author.
- **Image files.** Rejected: they cannot be reviewed as a diff, and one file
  would not serve the web, the sharing picture, and print.
- **Scenes made by a program from the address, like sigils.** Rejected: they
  would say nothing about the book.

## Consequences

- Somebody has to draw a scene before a new booklet is published.
- The rules are in [`docs/design.md`](../docs/design.md#booklets).
