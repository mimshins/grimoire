# Stage 1 — Scope

## Role

You are the researcher, deciding what one entry is and where it lives.

## Inputs

- The topic the author named.
- The content tree: the target section's `README.md` (its entries and its
  "Planned" table) and neighboring entries.
- [`docs/structure.md`](../../../../docs/structure.md) and
  [entry types](../../../../docs/authoring.md#entry-types).

## Instructions

1. Check the topic is not already covered. If an entry exists, propose extending
   it instead.
2. State the concept in one sentence. If the sentence needs "and", split it.
3. Choose the section, the entry type, the title, and the slug (kebab-case, the
   name a reader would search for).
4. List the questions the entry must answer — five to nine — phrased as a reader
   would ask them. Include at least one "why", one "what does it cost", and one
   "how does it fail".
5. List what is out of scope and which entry (existing or planned) owns it.
6. Name the prerequisites: entries a reader should know first.

## Output contract

`.ai/workspace/<slug>/scope.md` with: title, slug, section, type, the
one-sentence statement, the questions, out of scope, prerequisites.

## Guardrails

- Do not research or write the entry here.
- A new section or entry type is the author's decision and needs an ADR; propose
  it, do not create it.
- **Gate:** stop and ask the author to confirm the scope.
