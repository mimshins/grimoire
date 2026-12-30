# Figures

How Grimoire shows things: diagrams, sequences, charts, and interactive figures.
A figure earns its place when the idea has **shape**, **order**, or
**magnitude** that prose would make the reader assemble in their head.

Every figure is a fenced block in the entry's Markdown, so it is text: it diffs,
it reviews, and it survives without the site.

| Fence     | For                                                  | Rendered                                      |
| --------- | ---------------------------------------------------- | --------------------------------------------- |
| `mermaid` | Structure, flow, sequence, state                     | In the browser, themed by the site            |
| `chart`   | Quantities: comparisons and trends                   | At build time, to HTML and SVG                |
| `figure`  | A mechanism the reader operates — the preferred form | By a custom element in `site/assets/figures/` |
| `text`    | A drawing in characters: a page layout, a plan       | As it is, when a caption follows              |

## Choosing a form

Decide what the figure is _for_ before choosing how it looks.

| The reader needs to see…                                | Use                                      |
| ------------------------------------------------------- | ---------------------------------------- |
| Who talks to whom, and in what order                    | `mermaid` — `sequenceDiagram`            |
| How parts are arranged or connected                     | `mermaid` — `flowchart`                  |
| The states something moves through                      | `mermaid` — `stateDiagram-v2`            |
| How data is shaped and related                          | `mermaid` — `erDiagram`                  |
| Magnitudes compared across categories                   | `chart` — `bar`                          |
| A quantity changing over an ordered axis                | `chart` — `line`                         |
| A handful of exact values, or more than seven classes   | A table                                  |
| One number                                              | A sentence. One number is not a chart.   |
| A mechanism: how something behaves as its inputs change | `figure` — interactive, the first choice |

Rules that hold for every figure:

- **Prefer the interactive form.** When the idea is a mechanism — something that
  responds to a change — let the reader make the change. A static figure is for
  what does not move: a structure, an order of messages, a set of measurements.
- **One point per figure.** If the caption needs "and", it is two figures.
- **The text carries the argument.** A reader who skips the figure still follows
  the entry; the figure makes it faster and stickier.
- **Never a dual axis**, never 3D, never a pie or donut for comparing values.
- **No decoration.** Every mark is data or a label.

## Walking through a figure

A figure that the text never mentions is easy to skip. Around each one, the text
does two things:

- **Before it, say what question it answers.** One sentence is enough.
- **After it, walk through it.** Follow one path in reading order, and use the
  names and values that are drawn. Say where to look, and what would be
  different if the mechanism were missing.

An interactive figure's `guide` explains its marks and controls. The text still
says what the reader should try, and why the result matters.

Three patterns show what prose alone makes hard:

- **A timeline for anything that interleaves**, such as a race, a stale read, or
  a late message. Use a `sequenceDiagram` with one lane per party, and write the
  actual values on the messages. Keep the lanes in the same order across a page.
- **The failure, then the same case repaired.** Draw both with the same lanes
  and the same values, so that only the repair differs. A single interactive
  figure can do both with a switch.
- **Before and after for a change of structure**, such as a split, a merge, or a
  rebalance. Draw both states, and change nothing but what moved.

## Captions

Every figure is followed, on the next line, by a caption in italics that starts
with `Figure:`.

````md
```mermaid
sequenceDiagram
    …
```

_Figure: The new node serves a range only after it has copied it._
````

The site numbers figures in order. Write the caption as the **takeaway** — what
the reader should notice — not as a description of what is drawn. Captions can
contain links, code, and citations.

## Diagrams

Diagrams are [Mermaid](https://mermaid.js.org/). The site themes them from its
tokens in both color schemes, so do not set colors, themes, or `classDef` styles
in the source.

- Give every diagram a text alternative: `accTitle` (a short name) and
  `accDescr` (what it shows, in a sentence). The check requires both.
- Keep labels short; put detail in the prose.
- **Text stays inside its box.** A label wider than its node, note, or actor box
  is a defect; the sweep fails on it. Mermaid sizes boxes by measuring the
  site's mono face (set in `diagrams.ts`), so most boxes grow to fit. A note
  over two participants does not grow: break its text with `<br/>`.
- **Site CSS must not reach into a diagram.** Mermaid puts plain class names on
  its shapes, such as `note`, `actor`, and `edge`. A page class with the same
  name restyles or hides them, and the sweep fails on a hidden shape.
- **A diagram reads on a phone.** When its text would come out under 10.5px, the
  site draws the diagram again in a compact layout: smaller boxes, tighter gaps,
  and wrapped messages. A flowchart written left to right may then turn top to
  bottom, so neither its caption nor its prose may say "left" or "right". One
  written top to bottom never turns. The sweep fails on text under 10px at
  either width.
- **Break a long label on an arrow** with `<br/>`. Only the text in boxes and
  the messages of a sequence wrap on their own.
- **Name lanes in short words.** A phone gives a lane 11 letters when there are
  four of them, and 9 when there are five. The sweep fails on a word cut in two.
- Aim for at most eight nodes or participants. Past that, split the diagram.
- In a sequence diagram, name participants by role (`Client`, `Leader`), and
  show one scenario per diagram.

## Drawings in text

A `text` block with a caption is a figure. Without one it is an ordinary code
block. Use it where the characters are the point: the bytes of a page, a layout
in memory, a query plan. Anything with arrows between boxes is a diagram.

````md
```text A heap page: line pointers grow down, and tuples grow up
┌────────┬──────┬──────┬────────────┐
│ header │ lp 1 │ lp 2 │ free space │
└────────┴──────┴──────┴────────────┘
```

_Figure: Pointers and tuples grow toward each other until they meet._
````

- **The words after `text` are the text alternative** of a drawing. Leave them
  out for a plan or an output, which a screen reader can read as it is.
- **In a booklet, at most 56 characters wide.** On a phone the text of a drawing
  shrinks until the widest line fits. That is 10px for 56 characters on a 390px
  screen, and it stops at 9px, for a 360px one. A wide table or a timeline reads
  as well when it runs down the page.
- **Draw with box and block characters** (`┌ ─ │ ▓`), and use `>`, `↑`, and `↓`
  for arrows. The mono face has no others, and a borrowed character is not as
  wide, so the lines would not meet. The check refuses it in a booklet.

## Charts

A `chart` block is a YAML spec. The build validates it and renders it; an
invalid spec fails the build.

````md
```chart
type: bar
title: Keys that change owner when one node joins
subtitle: Share of 100,000 keys, by cluster size before the join
unit: "%"
labels: ["4 nodes", "8 nodes", "16 nodes"]
series:
  - name: Modulo
    values: [80.1, 88.8, 94.1]
  - name: Hash ring
    values: [20.3, 11.3, 6]
source: Simulation, `scripts/experiments/consistent-hashing.ts`.
```
````

| Field       | Required | Meaning                                                                             |
| ----------- | -------- | ----------------------------------------------------------------------------------- |
| `type`      | yes      | `bar` (horizontal, from a zero baseline) or `line`.                                 |
| `title`     | yes      | What is plotted, in plain words.                                                    |
| `subtitle`  | no       | Units, sample, or conditions.                                                       |
| `labels`    | yes      | The categories (`bar`) or the ordered x positions (`line`).                         |
| `series`    | yes      | One to five series, each with a `name` and one value per label.                     |
| `unit`      | no       | Appended to every value (`"%"`, `ms`).                                              |
| `xLabel`    | no       | Axis title for a line chart's x axis.                                               |
| `yLabel`    | no       | Axis title for the value axis.                                                      |
| `zero`      | no       | `false` lets a line chart's value axis start above zero. Bars always start at zero. |
| `highlight` | no       | A series name: that series takes the accent, the rest turn gray.                    |
| `source`    | yes      | A citation, or the script that produced the data. Markdown allowed.                 |

What the renderer does for you, and why:

- **Bars are rows of blocks**: lit cells up to the value, dim cells for the rest
  of the scale, like a meter. They start at zero and carry their exact value at
  the tip (up to twelve bars; beyond that the axis and the table carry the
  values). The lit length is exact; the cells are texture, not rounding.
- **Lines are 2px with a square mark at each point** (up to twelve points), in a
  well with the dot grid, and a crosshair that reads every series at once. A
  line chart's x positions are evenly spaced — say so in `xLabel` when the steps
  are not even.
- **Values and axes are monospace; titles are in the display face.** Legends,
  axis titles, and table toggles are captions: mono, upper case, tracked.
- **A legend appears for two or more series**; a single series is named by the
  title. Two to four lines are also labeled at their ends when the labels fit.
- **Every chart has a table view** with the exact values, so no value depends on
  hover or on color.
- **`highlight` is for a story about one series.** If the point is "this one
  went up", gray the rest instead of coloring everything.

Data comes from a cited source or from a script in `scripts/experiments/` that
anyone can re-run. Round to the precision the source supports.

## Interactive figures

An interactive figure is Grimoire's preferred way to teach a mechanism: the
reader adds a node, drops a message, or moves a threshold, and sees what
follows. Reach for one whenever an entry explains how something behaves, and
again in the worked example when the reader can try the decision themselves.

````md
```figure
name: hash-ring
alt: A hash ring with three nodes; adding a node recolors the keys in one arc.
nodes: 3
guide:
  - "**Large squares** are nodes, placed where their identifiers hash to."
  - "**Small squares** are keys; each belongs to the first node clockwise."
  - "**An outlined key** changed owner in the last step."
```
````

| Field   | Required | Meaning                                                                    |
| ------- | -------- | -------------------------------------------------------------------------- |
| `name`  | yes      | Selects `site/assets/figures/<name>.ts`, which defines `<gr-<name>>`.      |
| `alt`   | yes      | What the figure shows, for readers who cannot run it.                      |
| `guide` | yes      | At least two lines explaining what the reader is seeing. Markdown allowed. |
| others  | no       | Every other key becomes an attribute on the element.                       |

### The guide

Every interactive figure explains itself. The `guide` is rendered under the
figure as "Reading this figure", as static text, so it works without scripts and
prints.

- **One line per thing on screen**: each kind of mark, each color or outline
  that carries meaning, each control whose effect is not obvious.
- **Say what it means, not what it looks like**: "an outlined key changed owner
  in the last step", not "some squares have borders".
- **End with something to try** and what to watch for when it happens.
- The caption still states the takeaway; the guide teaches how to read.

### The module

A figure module:

- is a self-contained TypeScript module with no dependencies, using a shadow
  root for its markup and styles;
- **keeps its controls in one bar at the top**, above the stage, in a fixed
  order;
- **never shifts**: every part that changes with state has a reserved size. A
  list shows a row for every possible item, a readout reserves its tallest
  message, and the drawing keeps one aspect ratio. Operating the figure moves
  nothing on the page;
- updates in place instead of rebuilding itself, so keyboard focus stays on the
  control that was used; a control that cannot act is marked `aria-disabled`,
  not removed;
- reads colors, fonts, and spacing from the site's tokens (`var(--surface)`,
  `var(--series-1)`), so it follows the theme without code;
- encodes meaning in position, shape, or text first, and uses color only to
  reinforce it;
- has real `<button>` and `<input>` controls, visible focus, and a text readout
  (`role="status"`) that states what just changed, in a sentence;
- puts each `<select>` as the last child of its `<label>` and leaves its look to
  the site: `site/assets/scripts/figure-controls.ts` appends a shared sheet to
  every figure's shadow root that draws a dropdown as a typed box with a drawn
  chevron, the height of a button, instead of the operating system's menu
  button. A module may set a select's width or grid placement, nothing else;
- is deterministic: the same inputs draw the same picture;
- falls back to its default when an attribute is missing or wrong. Look a name
  up with `Object.hasOwn`, not `in`, and round and limit a number;
- prints a useful static state and hides its controls in print.

`pnpm sweep:figures <entry>` checks most of this in a real browser: it operates
every control at desktop and phone width and fails on a size change, a script
error, sideways overflow, a missing readout, or forbidden decoration
([runbook](./runbook.md#sweeping-figures)). Run it before handing off a figure.

## Figure controls

Every figure gets a small set of controls typed into its top border. The site
adds them ([`figure-tools.ts`](../site/assets/scripts/figure-tools.ts)); an
entry writes nothing for them, and an interactive figure's own controls stay
inside the figure.

| Control         | On           | Does                                                |
| --------------- | ------------ | --------------------------------------------------- |
| `−` `100%` `+`  | diagrams     | Zooms in steps from 100% to 400%, inside the figure |
| `fit`           | diagrams     | Returns to 100%                                     |
| `full` / `exit` | every figure | Fills the screen, and leaves it (`Esc` also leaves) |

- **Zooming never moves the page.** The diagram's box keeps the size it had at
  100%; the zoomed drawing scrolls inside it — drag, scroll, or use the arrow
  keys once the box has focus.
- **Full screen gives a diagram all the room there is**, so 100% there is
  already larger; a chart or an interactive figure keeps a readable width and
  its line plot grows taller. The controls stay in a bar at the top.
- **Charts have no zoom.** Their values are text at the marks and in the table
  view; a chart that needs zooming to be read has too many marks and is split.
- **The controls are an enhancement.** Without scripts they are absent, and they
  are never printed. So a figure must read at its normal size: do not rely on
  zoom to make a diagram legible — keep to the node limit above.

A new control is a change to this section first.

## Color

Figures speak the same language as the rest of the site: phosphor first, amber
second. Chart colors are a fixed palette of five series colors, defined once in
[`site/assets/styles/tokens.css`](../site/assets/styles/tokens.css) as
`--series-1` … `--series-5`, with separate light and dark steps: phosphor,
amber, cyan, magenta, violet.

- **Assign series colors in order**, never by rank and never cycled. A sixth
  series folds into "Other" or the chart is split.
- **Color follows the entity.** The same series keeps its color across the
  figures of an entry.
- **Text is never in a series color.** Labels use the text tokens; a colored
  mark beside the label carries identity.
- **Status colors** (`--good`, `--warning`, `--critical`) mean state only and
  always come with a word.
- **Diagrams are themed, never colored by hand**: nodes and actors are outlined
  in phosphor, notes in amber, lines and labels in ink, all in the mono face on
  the dot grid. No shadows and no glows.
- The palette was run through a palette validator on the figure surfaces in both
  themes. It passes for chroma, adjacent separation under color vision
  deficiencies, and normal-vision separation. Two results are accepted
  knowingly: the light-theme amber sits under 3:1 contrast against the surface,
  and the dark-theme colors are brighter than a conventional chart palette's
  lightness band — emitted phosphor is the identity, and marks are thin blocks,
  not large fills. Both are why every chart ships exact values at the marks and
  a table view. **Changing a series color or a figure surface means re-running a
  validator on the new values** and recording the result in an ADR
  ([ADR-003](../decisions/ADR-003-visual-identity.md)).

## Accessibility

- Every figure has a text alternative: `accTitle` and `accDescr` for a diagram,
  the table view for a chart, `alt` for an interactive figure.
- Nothing is conveyed by color alone.
- Every interactive control is reachable and operable from the keyboard. Chart
  bars are focusable; a line chart reads out with the arrow keys.
- Motion is optional and respects `prefers-reduced-motion`.

## Print

Entries print as chapters ([design](./design.md#print)). Charts print in color
with their data tables expanded; diagrams print as ink on paper in either theme;
interactive figures print their current state without controls. A
[booklet](./authoring.md#booklets) is made for paper, so it has none.
