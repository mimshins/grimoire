# Design

Grimoire's visual identity and the rules that keep it coherent. Tokens live in
[`site/assets/styles/tokens.css`](../site/assets/styles/tokens.css); this
document says what they mean and when to use them. The reasons are in
[ADR-003](../decisions/ADR-003-visual-identity.md).

## Identity

A technical handbook with a console's temperament: a pixel display face, a
smooth reading face, a monospace voice for everything that is a value or a
label, and phosphor green on green-tinted ink. It shares its language with the
author's other tools — dense, precise, a touch of pixel, lit only where it
matters. The reading experience comes first; the geeky cues live in the chrome
and the figures.

- **Quiet page, lit data.** Neutrals are _ink_: grays with the screen's green
  tint. Color belongs to the accent and to figures.
- **Pixels where it counts.** Block meters instead of bars, square marks instead
  of dots, a dot-grid well behind plots and diagrams, a sigil drawn on a 7×7
  grid.
- **Typed, not drawn.** Labels, tags, and metadata are monospace text —
  `[ reviewed ]`, `FIGURE 1.` — rather than pills, badges, or icons.
- **Lines, not fills.** Structure comes from hairlines and spacing. Blocks are
  outlined, never tinted.

## Typefaces

All three are self-hosted, unmodified, and under the SIL Open Font License; the
licenses ship beside the font files. Readers never contact a third-party font
host.

| Role    | Face             | Used for                                                                                                   |
| ------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| Display | undefined medium | The wordmark, page titles (`h1`), section headings (`h2`), chart titles                                    |
| Mono    | Geist Mono       | **Everything else by default**: navigation, contents, breadcrumbs, metadata, tags, figures, controls, code |
| Text    | Geist            | Only what is read thoroughly: the article's body and its summary                                           |

**Mono is the default voice.** If a reader scans it, clicks it, or reads it as a
value or a label, it is monospace. The reading face is reserved for prose a
reader goes through from start to end — the body of an entry, including its
headings below `h2`, its callouts, its self-check, and its figure captions — and
the summary under the title.

The display face is a pixel grid with a 0.1em cell and a single weight:

- Sizes are **multiples of 10px** (40, 30, 20) with leading 1.4, so every pixel
  lands on the device grid. Use the `--display-*` tokens; never a fluid size.
- Letter spacing is 0 and font smoothing is off for display text.
- Weight comes from the **double strike** (`--display-strike`): the glyph drawn
  again a fraction to the right. Never synthesize bold or italic.
- Never use it for body copy, `h3` and below, or anything under 20px.

Body copy is Geist at 17px with a 1.65 line height and a measure capped at
46rem. Inside a figure, the title is in the display face at 20px and everything
else — names, values, axes, sources — is in Geist Mono.

A **caption** — what a value is, or the head of a group — is Geist Mono, upper
case, tracked, and muted (`--caption`): legends, axis titles, the table of
contents' heading, navigation domains. Never an identifier, which upper case
would misstate.

## Color

Every color is a token declared once with `light-dark()`; the theme toggle only
flips `color-scheme`. Both themes are designed, not derived.

| Token                   | Role                                                           |
| ----------------------- | -------------------------------------------------------------- |
| `--bg`                  | The page                                                       |
| `--surface`             | Figures, code, and anything that sits on the page              |
| `--surface-2`           | Inline code and pressed or hovered controls                    |
| `--well`                | The sunken surface inside a figure, drawn with the dot grid    |
| `--text`                | Body copy and headings                                         |
| `--text-2`              | Secondary copy: summaries, captions, navigation                |
| `--muted`               | Metadata and axis labels                                       |
| `--border`              | Hairlines                                                      |
| `--border-strong`       | Outlines of blocks and controls                                |
| `--accent`              | Phosphor green: `#3dff8a` on dark, `#00753b` on light          |
| `--attention`           | Amber, the second voice: `#ffb000` on dark, `#8f5c00` on light |
| `--series-1…5`          | Chart series — see [figures](./figures.md#color)               |
| `--good` … `--critical` | Status only, always with a word                                |

The accent marks **where you are and what is live**: the logo, links, the
current item in navigation and the table of contents, focus rings, list markers,
figure numbers, and text selection. It is never a background for blocks of
content. Amber marks **attention**: a note in a diagram, the crosshair on a
chart, a warning. In figures, phosphor is the first series and amber the second.

## Layout

Three columns on wide screens — navigation, the entry, the table of contents —
collapsing to the entry alone on small ones, where navigation opens from the top
bar.

- **Navigation is a tree on a single rail.** Domains are small mono labels,
  sections are headings, entries hang off one hairline. The current entry is
  marked by an accent segment of that rail and by weight — not by a filled row.
- **Status is typed, and only once earned.** A reviewed entry shows
  `[ reviewed ]` in its header. A draft carries no label, in the header or in
  the navigation: while most of the handbook is a draft, the label would be
  noise. The entry's `status` field is unchanged.
- **Callouts and the TL;DR are outlined blocks** with a mono label set into the
  top border and a small square in the callout's color.
- **Figures sit on `--surface`** inside a hairline, with a numbered caption
  beneath. Plots and diagrams sit in a **well** with the dot grid.
- **Figure controls are typed into the figure's top border**, on the right, as
  bracketed mono words (`[ + ]`, `[ fit ]`, `[ full ]`) — the same idiom as a
  callout's label, never floating icon buttons. A control that does not apply is
  dimmed, not removed, so the row never changes width
  ([figures](./figures.md#figure-controls)).
- **Disclosure rows** open with a thin chevron that turns from right to down.
- **Cross-references are typed lists**: "Read first" under an entry's header,
  "Referenced by" after the article, each a mono label followed by links
  separated by a middle dot. The Index of Terms is a mono label under the
  navigation tree.

## Print

Print is a first-class target; an entry prints as a clean chapter
([`print.css`](../site/assets/styles/print.css)).

- The light palette is forced regardless of the reader's theme.
- The top bar, navigation, table of contents, pager, and controls are removed.
- Every `<details>` is opened before printing, so self-check answers and chart
  data tables are on paper.
- Figures, code blocks, callouts, and table rows are kept whole across pages;
  headings stay with what follows them.
- Code wraps instead of being clipped; chart marks print in color.
- Links in Sources print their URLs.

Check print with the browser's print preview whenever a component changes.

## Rules

- **Use tokens.** No raw colors, font names, or sizes outside `tokens.css`.
- **No tinted cards and no accent side bars.** A block is separated by a
  hairline outline or by space — never by a colored fill, and never by a thick
  colored edge on one side.
- **No pills or badges.** Status and metadata are bracketed mono text.
- **No decoration.** No gradients, no glows anywhere, no drop shadows on blocks,
  no emoji, and no icons where a word works.
- **Square, not round.** Marks, keys, and blocks have square corners; only
  containers and controls are rounded, by 4 or 6px.
- **Focus is always visible**, motion always respects `prefers-reduced-motion`,
  and text always meets WCAG AA contrast in both themes.
- **A new component is justified and documented here in the same change.**
  Changing the identity — a typeface, the accent, the chart palette — needs an
  ADR.
