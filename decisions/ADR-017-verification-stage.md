# ADR-017 — Verification by a Fresh Reader

- **Status:** Accepted; amends the pipeline of
  [ADR-004](./ADR-004-entry-contract.md)
- **Date:** 2026-12-30
- **Topic:** content

## Context

A reader who finds one mistake stops trusting the rest. The pipeline of ADR-004
had a review, but it ran only on request, and it reported findings without
fixing them.

In December 2026, every page was audited against its sources, although most of
them were already `reviewed`. The audit found several mistakes on a typical
page, and corrected about 340 files. About half were one of two kinds: a true
statement that had lost its condition, or a claim stronger than its source. The
others were contradictions inside a page, faulty reasoning in worked examples,
wrong numbers, outdated facts, and citations that did not contain the claim.
`pnpm check` passed on all of these pages, because no script can see such a
mistake.

## Decision

1. **Verification is a stage of its own**, after the draft and before the
   review. It is mandatory for a new page and for a substantive change.
2. **A fresh reader does it**: an agent or a person who did not write the page.
   They open every source and redo every number.
3. **A mistake is fixed when it is found**, on every page that repeats it. This
   holds for any mistake that anyone finds, old or new, at any time. The author
   gets a report, and no list of questions.
4. **Scripts do the mechanical part.** `pnpm check` refuses a page that names a
   missing experiment script. `pnpm check:links` finds dead and moved links. It
   needs the network, so it is no part of `pnpm check`.
5. Only the author grants `reviewed`, as before. A correction leaves the status
   of a page as it is.

## Options considered

- **Keep review on request.** Rejected: the mistakes were on reviewed pages.
- **Let the writer check the page.** Rejected: a writer reads what they meant.
  The fresh readers of the audit found mistakes that the writers had read past.
- **Report findings and let the author decide.** Rejected for facts, because the
  source decides. It stays for matters of taste and scope.
- **Compare a script's output with the page automatically.** Deferred: pages
  round, select, and reword their numbers, so a check would need marks on each.

## Rationale

The common mistakes are visible only to somebody who has the source and the
sentence side by side. That work costs minutes per page, and a lost reader costs
more.

## Consequences

- The pipeline has seven stages. The [contract](../docs/authoring.md#pipeline),
  the skills, and the roles name the new one.
- `last-verified` now means that every source was opened on that date.
- Facts about products still age. A page is verified again when it changes, and
  after a year at the latest.
