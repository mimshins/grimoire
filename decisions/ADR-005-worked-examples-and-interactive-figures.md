# ADR-005 — Worked Examples and Interactive-First Figures

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** content

## Context

After reading the first entry, the author found two things missing from the
contract in [ADR-004](./ADR-004-entry-contract.md). "In practice" lists where
real systems use a concept, but nothing made the reader _use_ it on a problem.
And the one interactive figure taught more than the static ones, yet the figure
contract treated interactivity as a costly exception — while that figure's
controls sat beside the drawing, its layout jumped as nodes were added, and
nothing told the reader what the marks meant. The author decided both points
directly; the proposal stage was waived.

## Decision

1. **A `concept` entry has a required "Worked example" section**, after "In
   practice" and before "In an interview". It poses one realistic problem and
   solves it in numbered steps with the entry's own ideas, with numbers that are
   derived, cited, or produced by a committed script. An invented scenario says
   that its givens are givens; it is never presented as a real company's system.
2. **A fourth reader test, the apply test**: after the worked example, the
   reader could solve a similar problem.
3. **Interactive figures are the preferred form for a mechanism.** Static
   figures are for what does not move: structure, message order, measurements.
4. **Every interactive figure carries a guide** — a required `guide` list in the
   `figure` block, rendered under the figure as static text, saying what each
   mark, color, and control means and what to try.
5. **Interactive figures never shift.** Controls sit in one bar at the top;
   every state-dependent part has a reserved size; the figure updates in place
   so focus stays on the control that was used.
6. The check enforces the section and the guide.

## Options considered

- **Fold the example into "In practice".** Rejected: listing where a concept is
  used and solving a problem with it are different jobs, and a shared section
  would let the second be skipped.
- **Make the worked example optional.** Rejected: it is the part that turns
  recognition into ability, which is what an interview and real work both test.
- **Only retell real systems.** Rejected as a rule: a real system's details are
  often unpublished, and filling the gaps would mean inventing facts. A real
  retelling is allowed when every detail is cited.
- **Let each figure module explain itself in code.** Rejected: the explanation
  is prose about the entry's subject, so it belongs in the entry, where it is
  reviewed with the rest of the text and prints without scripts.
- **Keep interactivity as an exception.** Rejected by the author: the cost of a
  module is paid once, and the understanding it buys is the point of the
  handbook.

## Rationale

A reader who has operated a mechanism and then applied it to a problem has done
what the handbook is for. A fixed control bar and a stable layout let the reader
watch the thing that changed instead of the page; a guide makes the figure
readable on first sight.

## Consequences

- Every entry costs more to write: a scenario, its numbers, and usually a new
  figure module.
- Figure modules are code to maintain and test in both themes, at phone width,
  with the keyboard, and in print.
- Existing entries gained the section in the same change.
- The rules live in [`docs/authoring.md`](../docs/authoring.md) and
  [`docs/figures.md`](../docs/figures.md).
