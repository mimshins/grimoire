# ADR-007 — Cross-References: One Home per Topic

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** content

## Context

The handbook is growing from eleven entries to about seventy across eight
sections ([ADR-006](./ADR-006-handbook-map-and-technology-entries.md)). Many of
the author's topics overlap entries that exist: B-trees live inside Database
Indexing, cache stampedes inside Caching, synchronous replication inside
Replication. Without a rule, the same idea gets explained twice in slightly
different words, a reader searching "B-tree" or "dogpile" finds nothing, and
nobody can tell which entries build on which. Inline links and a hand-written
"Related" section, the only tools so far, do not scale: they point one way and
go stale silently.

## Decision

1. **One home per topic.** A topic is explained in one entry. Every other entry
   gives it a sentence and a link.
2. **Three optional frontmatter fields** on every entry:
   - `aliases` — other names for the entry;
   - `terms` — sub-topics the entry is the home of, each mapped to the heading
     that explains it;
   - `requires` — the entries to read first, as relative paths.
3. **A name has one home, enforced.** A title, alias, or term may be claimed by
   one entry only. `requires` must resolve to entries and cannot form a cycle. A
   term's heading must exist.
4. **Two views are generated at build time:**
   - **"Referenced by"** at the end of every entry — the entries that link to it
     or require it;
   - the **Index of Terms** at `/terms/` — every title, alias, and term, in
     alphabetical order, linked to its home.
5. **Search matches aliases and terms**, ranked just below a title match.
6. **"Read first"** is shown under an entry's header, from `requires`.

## Options considered

- **Hand-maintained backlinks** ("See also" kept in sync on both sides).
  Rejected: two places to update for every link, and it is always the second
  that is forgotten.
- **A separate glossary file.** Rejected: a third place that repeats what the
  entries say, with nothing tying a definition to its entry.
- **Wiki-style `[[links]]` resolved by title.** Rejected: they do not render on
  GitHub, where the content must read correctly, and a renamed title breaks them
  silently.
- **Tags as the cross-reference.** Rejected: a tag says two entries share a
  subject, not that one explains what the other uses.
- **An entry for every keyword.** Rejected: entries of two paragraphs, and the
  same explanation in two places.

## Rationale

A link written once and shown from both ends cannot go stale. Names kept in the
entry that owns them make "where is this explained?" a lookup, and make a second
explanation of the same topic a failed check instead of a surprise.

## Consequences

- When a term gets its own entry, the term moves out of the old entry's `terms`
  and the old section shrinks to a sentence and a link.
- `terms.md` at the top of `content/` is reserved for the generated index.
- A long "Referenced by" list is a sign of a core entry, not a problem; a long
  `requires` list is a sign the entry is in the wrong place or too big.
- The generated views need the build; on GitHub an entry shows its inline links
  and its "Related" section only.
