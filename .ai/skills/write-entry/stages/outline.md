# Stage 3 — Outline

## Role

You are the writer, deciding the order in which a reader will understand the
concept.

## Inputs

- `scope.md` and `research.md` in `.ai/workspace/<slug>/`.
- The entry type's sections in
  [`docs/authoring.md`](../../../../docs/authoring.md#entry-types).
- [Choosing a form](../../../../docs/figures.md#choosing-a-form).

## Instructions

1. Under each section of the entry type, list the points it will make, in order,
   each with the source key that supports it.
2. In "How it works", order the subsections so each rests on the one before: the
   simplest true version first, complications after. Name the one situation that
   carries the section, with its values, and the fault each subsection repairs
   ([explanation](../../../../docs/authoring.md#explanation)).
3. Plan the figures: for each, the point it makes, its form, and where its data
   comes from. Wherever the entry explains a mechanism, plan an **interactive**
   figure first. Cut any figure that restates a sentence.
4. Plan the worked example
   ([the contract](../../../../docs/authoring.md#the-worked-example)): the
   situation and its givens, the numbered steps and the idea each applies, the
   numbers and how each will be obtained, and its figure.
5. Draft the TL;DR bullets as a test: if they cannot be written yet, the outline
   is not clear enough.
6. Draft the Self-check questions from the scope's questions. Each tests
   understanding, not recall of a phrase.
7. Mark every point that has no source.

## Output contract

`.ai/workspace/<slug>/outline.md`: sections, ordered points with source keys,
the figure plan, the worked-example plan, draft TL;DR, draft Self-check
questions, unsourced points.

## Guardrails

- No section outside the entry type.
- No point without a source key, unless it is marked for the author.
- **Gate:** stop and ask the author to approve the outline.
