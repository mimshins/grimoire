---
name: make-a-figure
description: Use when adding or improving a figure in an entry — a diagram, a sequence, a chart, or an interactive figure. Picks the form from what the reader must see, writes the figure as text with a caption and a text alternative, and checks it rendered.
---

# make-a-figure

## Prerequisites

- The figure contract is [`docs/figures.md`](../../../docs/figures.md). Read it
  first; this skill implements it and never overrides it.
- The passage the figure serves, and the one point it must make.
- For a chart: the data, with a cited source or a script to produce it.

## Workflow

1. **State the point** in one sentence. If it needs "and", plan two figures. If
   the point is one number, write a sentence instead.
2. **Pick the form** from
   [choosing a form](../../../docs/figures.md#choosing-a-form): what must the
   reader see — order, arrangement, states, magnitude, trend, or behavior?
   **If it is behavior — a mechanism that responds to a change — make it
   interactive.** That is the preferred form; go static only for what does not
   move.
3. **Write it as a fenced block:**
   - `mermaid` — add `accTitle` and `accDescr`; short labels; no colors, themes,
     or `classDef`; at most about eight nodes or participants.
   - `chart` — fill the spec in
     [charts](../../../docs/figures.md#charts): `title`, `labels`, `series`,
     `source`; `unit` and axis labels where they help; `highlight` when the
     story is one series.
   - `figure` — follow
     [interactive figures](../../../docs/figures.md#interactive-figures) and
     [the runbook](../../../docs/runbook.md#adding-an-interactive-figure):
     controls in one bar at the top, a reserved size for everything that
     changes so nothing shifts, updates in place, and a `guide` in the block —
     one line per mark, color, and control, ending with something to try.
4. **Get the data honestly.** Quote it from a cited source, or write a
   deterministic script under `scripts/experiments/`, run it, and copy its
   output. Name the script or the source in `source`.
5. **Caption it** on the next line: `_Figure: <the takeaway>._` Say what to
   notice, not what is drawn.
   Then [walk through it](../../../docs/figures.md#walking-through-a-figure) in
   the text: the question before it, and one path through it after.
6. **Check it against the anti-patterns:** dual axis; bars not starting at zero;
   a pie; more than eight series; color carrying meaning alone; a number on
   every point; decoration; a figure that repeats a sentence.
7. **Look at it rendered** with `pnpm dev`: light and dark themes, phone width,
   keyboard focus, and print preview. Fix overlaps and overflow. For an
   interactive figure, operate every control and confirm nothing on the page
   moves and focus stays put.
8. Run `pnpm check:content`.

## Constraints

- No data, no chart. Never invent, round up, or smooth data to make a point.
- Do not change series colors, the chart surface, or mark specs; that is an
  identity change and needs an ADR.
- Do not add a charting or diagram dependency. A chart form the renderer lacks
  is engine work: say so and stop.
- The text carries the argument; the entry must read without the figure.

## Useful commands

```sh
node scripts/experiments/<name>.ts   # reproduce a chart's data
pnpm dev                              # look at the figure
pnpm check:content                    # caption, spec, text alternative
```

## Expected output

The figure block with its caption in the entry, any experiment script or figure
module it needs, and a note of what was checked.

## References

- [`docs/figures.md`](../../../docs/figures.md),
  [`docs/design.md`](../../../docs/design.md),
  [illustrator](../../agents/illustrator.md)
