# ADR-014 — The AI Engineering Domain

- **Status:** Accepted
- **Date:** 2026-12-25
- **Topic:** content

## Context

The author asked for entries on AI engineering and agentic coding, from tokens
and context to retrieval, tool protocols, and harnesses. The two open domains do
not hold them.
[Vector Search](../content/system-design/data-and-storage/vector-search.md) is
the only existing entry on the subject.

This field also changes faster than the rest of the handbook. A protocol
version, a model limit, or a paper's result can be out of date within months.

## Decision

1. **Open the `ai-engineering` domain** with six sections, in reading order:
   Model Foundations, Building with Models, Retrieval, Agents, Agentic Coding,
   and Evaluation and Safety.
2. **Its entries use the `concept` type.** Products appear as examples inside an
   entry, and no entry is about one vendor or framework.
3. **An entry teaches the mechanism first.** A detail that will change names the
   version or the date at which it was true. A vendor's own result is reported
   as the vendor's claim.
4. **No model rankings and no price lists.** A price or a limit appears only as
   a dated, cited input to a worked example.
5. **Design questions about AI systems go in
   [Interview Problems](../content/system-design/interview-problems/README.md)**,
   with the other design cases.
6. **Vector Search stays in Data and Storage.** The index is a storage topic.
   What an embedding is moves to Text Embeddings, its new home.

## Options considered

- **One section inside Software Engineering.** Rejected: half of the entries are
  about how models and retrieval work, and not about organizing code.
- **A new entry type for models and tools.** Rejected: the pages would be out of
  date before they were reviewed.
- **Agentic Coding inside Software Engineering.** Rejected: its entries depend
  on the ones about agents, context, and harnesses, so they read best after
  them.

## Rationale

A reader goes from what a token is to running coding agents safely in one
direction, and each section rests on the ones before it. Teaching mechanisms
first keeps most of an entry true when products change.

## Consequences

- The map shows six more sections.
- Entries here go stale sooner. The yearly `last-verified` warning is the upper
  limit, and a new version of a cited specification is a reason to check early.
