# ADR-009 — Sigils, Generated Pages, and Local Progress

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** design / engine

## Context

The first site was a clean document viewer. Its home page was a page of text,
its sections were bare lists of links, and it forgot a reader the moment they
left. The author asked for a redesign that people "stick around" in: better
reading, discovery, interaction, phone layout, art, and some play. The author
was away while it was built and accepted it afterward.

## Decision

1. **Every entry has a sigil.** It is a mirrored 9×9 pixel glyph computed from
   the entry's address. It needs no drawn asset and never changes while the
   address does not. An entry the reader marked as read has a lit sigil.
2. **Every section has a hue.** It colors sigils, the section's name, and the
   reading line on its pages. It never appears in a chart: the series palette of
   [ADR-003](./ADR-003-visual-identity.md) stays as it was validated.
3. **Six pages are generated** from the entries: Map, Library, Paths, Practice,
   Arcade, and Progress. Only the learning paths are written by hand, in
   `content/paths.yaml`.
4. **Progress lives in the reader's browser** (`localStorage`), under one key.
   There is no account and no request. A reader can save it to a file and load
   it elsewhere.
5. **Play rewards learning, not time.** Ranks count entries read, cards come
   back on a schedule of 1, 3, 7, 21, and 60 days, and a run of days survives
   one missed day. There are no points, no notifications, and no comparisons.
6. **Without scripts everything still reads.** The map, the lists, and the paths
   are links in the HTML. Scripts add state and shortcuts.

## Options considered

- **A new identity.** Rejected. The author chose pixel, Geist, and phosphor
  directly, and the sigils give that identity more to say.
- **Commissioned or generated illustrations.** Rejected. A hundred drawings
  would be a hundred things to maintain, and each new entry would wait for one.
- **Points for every action.** Rejected. Points reward clicking, and the site
  exists for understanding.
- **Mark an entry read by scrolling.** Rejected. It lights sigils nobody earned.
- **Accounts and sync.** Rejected. They need a server, which
  [ADR-002](./ADR-002-static-site-engine.md) rules out. A file is enough.

## Consequences

- Renaming an entry changes its sigil and loses its readers' progress on it.
- A reworded self-check question is a new card.
- Hues are assigned in reading order. A thirteenth section would share one.
- `map.md`, `library.md`, `paths.md`, `practice.md`, `arcade.md`, and
  `progress.md` cannot be content files.
- The search index is larger: about 0.7 MB before compression, loaded when a
  reader opens search.
- The rules are in [`docs/design.md`](../docs/design.md#the-atlas).
