# ADR-008 — The Software Engineering Domain and Problem Entries

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** content

## Context

With the eight System Design sections drafted, the author asked for two things
the map in [ADR-006](./ADR-006-handbook-map-and-technology-entries.md) does not
hold. The first is architecture inside and around the code: microservices,
hexagonal architecture, domain-driven design. The second is interview questions
with full answers, each comparing three solutions and recommending one. ADR-006
kept design problems out of scope until the author opened them.

Neither existing entry type fits a question. A `concept` explains one idea and
ends with an example of it; a question starts from requirements, uses many
ideas, and is only answered by choosing between designs.

## Decision

1. **Open the `software-engineering` domain** with one section, Architecture:
   how code is divided, which way its dependencies point, and where services and
   teams split. Its entries use the `concept` type.
2. **Open Interview Problems**, a section of System Design. It holds design
   cases and focused questions, one page each, and its index is the list of
   questions.
3. **Add a third entry type, `problem`**, with the sections: TL;DR, The problem,
   Requirements, Estimates (optional), Three solutions, Comparison,
   Recommendation, Failure modes (optional), In an interview, Self-check,
   Related (optional), Sources.
4. **"Three solutions" holds exactly three `###` headings**, and the check
   enforces the count. Each solution is defensible under some requirements; one
   is recommended.
5. **Problems link concepts instead of re-teaching them**, as technology entries
   do, and are not the home of any term.

## Options considered

- **All questions on one page.** Rejected: eighteen answers of this depth are
  one page of several thousand lines, with no reading order, no search result
  per question, and no draft or reviewed status per answer.
- **Problems as `concept` entries.** Rejected: "How it works" and "Trade-offs"
  leave no place for requirements, or for three designs side by side.
- **A separate type for focused questions.** Rejected: they differ in length,
  not in shape. Estimates and Failure modes are optional for that reason.
- **Any number of solutions.** Rejected by the author. Three is enough to show a
  spectrum and few enough to compare in one table.
- **Architecture as a System Design section.** Rejected: hexagonal architecture
  and aggregates are about code inside one process.
  [`docs/structure.md`](../docs/structure.md) already named this domain.

## Rationale

A design interview tests the choice more than the design: what was considered,
what decided it, and what would change the answer. Making the comparison and the
recommendation required sections puts that judgment on every page.

## Consequences

- The check accepts `type: problem` and counts the solutions;
  `docs/templates/problem.md` is its template.
- A problem entry leans on many concept entries, so a change to one of them can
  leave a problem stale. "Referenced by" on the concept lists them.
- Microservices sits in Software Engineering while the patterns it relies on —
  Saga, Transactional Outbox, API Gateway — stay in System Design. Links join
  them.
