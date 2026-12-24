# ADR-011 — CC BY 4.0 for the Handbook, MIT for the Code

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** repository / licensing

## Context

The repository became public with no license
([ADR-010](./ADR-010-github-pages.md), point 4), so people could read the
handbook and do nothing else with it. It holds two kinds of work: prose with its
diagrams, and the program that publishes them.

## Decision

1. **Everything in `content/` is under Creative Commons Attribution 4.0**
   ([`LICENSE-CONTENT`](../LICENSE-CONTENT)). Anyone may share and adapt it, for
   any purpose, with credit and a link.
2. **Everything else is under the MIT license** ([`LICENSE`](../LICENSE)). So
   are the code samples inside the entries.
3. **Third-party parts keep their own licenses:** the typefaces, Mermaid, the
   two vendored writing skills, and any quotation from a source.
4. **Every page of the site says so**, in one line at its end and in its
   metadata.

This replaces point 4 of ADR-010.

## Options considered

- **One license for everything.** Creative Commons advises against its licenses
  for software, and MIT says nothing useful about prose.
- **CC BY-SA 4.0.** Adapted versions would have to stay open. It lost because it
  also limits teachers and teams who mix the text with their own.
- **CC BY-NC-SA 4.0.** It forbids commercial use, but what counts as commercial
  is unclear, so careful readers stay away.

## Consequences

- Someone may sell a copy, as long as they credit the author.
- Copies made under these licenses keep them, even if the license changes later.
- Text and figures taken from others stay out of `content/` unless their license
  allows this use, which the
  [originality rule](../docs/authoring.md#originality) already demands.
