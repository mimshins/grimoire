# Design

Grimoire's visual identity and the rules that keep it coherent. Tokens live in
[`site/assets/styles/tokens.css`](../site/assets/styles/tokens.css); this
document says what they mean and when to use them. The reasons are in
[ADR-003](../decisions/ADR-003-visual-identity.md) and
[ADR-009](../decisions/ADR-009-reader-progress-and-sigils.md), and for the
covers in [ADR-018](../decisions/ADR-018-booklet-cover-scenes.md).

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
  of dots, a dot-grid well behind plots and diagrams, the mark drawn on a 7×7
  grid, and a 9×9 sigil for every entry.
- **It fills in.** The art is the reader's progress: sigils light up as entries
  are read. Nothing is drawn only to decorate. The one picture is the scene on a
  booklet's cover.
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

- Sizes are **multiples of 10px** (60 on the home and progress pages and on a
  booklet's printed cover, then 40, 30, 20) with leading 1.4 (1.2 at 60px), so
  every pixel lands on the device grid. Use the `--display-*` tokens; never a
  fluid size.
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
| `--realm`               | The section's color, from its `--hue`; chrome only             |
| `--unlit`               | A sigil that is not lit yet: the realm mixed into the page     |
| `--series-1…5`          | Chart series — see [figures](./figures.md#color)               |
| `--good` … `--critical` | Status only, always with a word                                |

The accent marks **where you are and what is live**: the logo, links, the
current item in navigation and the table of contents, focus rings, list markers,
figure numbers, and text selection. It is never a background for blocks of
content. Amber marks **attention**: a note in a diagram, the crosshair on a
chart, a warning. In figures, phosphor is the first series and amber the second.

## Layout

An entry has three columns on wide screens: navigation, the entry, and its
contents. The generated pages have one wide column and no sidebar.

| Width       | What changes                                                               |
| ----------- | -------------------------------------------------------------------------- |
| above 80rem | Three columns                                                              |
| 60 to 80rem | The contents move into a bar under the top bar that names the section      |
| below 60rem | Navigation opens from the menu; a dock at the bottom holds five places     |
| below 40rem | Display sizes step down; the map gives way to the section list on the home |

- **Navigation is a tree on a single rail.** Domains are small mono labels,
  sections open and close, and entries hang off one hairline. Only the current
  section is open. The current entry is marked by weight and a segment of the
  rail, not by a filled row. A read entry's segment has the section's color.
- **Status is typed, and only once earned.** A reviewed entry shows
  `[ reviewed ]` in its header. A draft carries no label, in the header or in
  the navigation: while most of the handbook is a draft, the label would be
  noise. The entry's `status` field is unchanged.
- **The header's date is when the entry last changed,** taken from git.
  `last-verified` is for the checks and is not shown.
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
  "Referenced by" folded after the article, each a mono label followed by links
  separated by a middle dot. The Index of Terms is a mono label under the
  navigation tree.
- **The license is the last line** of every page, in small muted text. It
  prints, so a paper copy says what may be done with it.
- **Buttons are outlined.** One per view may be filled with the accent: the next
  thing to do.

## The atlas

The home page and eight more are generated from the entries by
[`atlas.ts`](../site/lib/atlas.ts) and [`pages.ts`](../site/lib/pages.ts).

- **Sigils.** Every entry has one, computed from its address. It is dim until
  the reader marks the entry read, then it takes its section's color. Its state
  is never only a color: the page says "read" in words where the state matters.
- **Realms.** A section that holds entries is a realm with one hue. Text in a
  realm's color stays above 4.5:1 on the page, and an unlit sigil above 3:1, in
  both themes. Never use a realm's color inside a chart.
- **Map.** Sigils grouped by section. A line joins an entry to what it
  `requires`. Lines between sections appear only for the entry being pointed at.
- **Library.** Every entry, with filters that live in the address.
- **Paths.** Ordered lists with one goal, from `content/paths.yaml`.
- **Booklets.** The covers of the [booklets](#booklets). The page and its link
  in the top bar exist only when a booklet is published.
- **Practice.** Every self-check question as a card, ten to a hand.
- **Arcade.** Every interactive figure, one at a time.
- **Notes.** What the reader highlighted and wrote, by entry.
- **Progress.** Rank, run of days, marks, the collection, and the reader's data.
- **Not found.** The page for an address that has none. The zero of its 404 is
  the sigil of the address that was asked for. Retry sends the request again
  after 1, 2, and 4 seconds, as a client should, and then the circuit breaker
  opens. Up to three entries with a similar address or title are listed.

## Booklets

A booklet uses the same identity, and it must feel like a book
([ADR-016](../decisions/ADR-016-booklets.md)).

- **The cover** is ink in both themes, under a scene from an arcade game that
  does not exist. It is an object and not a card, so it is the one filled block.
- **A scene shows what the book is about** in one look, with a few large shapes.
  It is original: no character, level, or logo from a real game, and no
  project's mascot. It is 104 by 72 pixels, written as text in
  [`covers.ts`](../site/lib/covers.ts) with the colors listed there, and shown
  at two screen pixels to the cell. A booklet cannot be published without one.
- **On the web,** the sidebar shows the parts and the numbered chapters in place
  of the handbook's tree. Previous and next stay inside the booklet. A chapter
  has the reader's notes, but no sigil, no "mark as read", and no views.
- **The PDF** is A4. It has a cover, a title page with the edition and the
  license, contents, a preface, a page for each part, and an index. A chapter
  opens on its own page, with its summary and its sections.
- **Page numbers** are at the outer edge of every page after the title page,
  except on a part's page. They are the numbers a PDF viewer shows. The
  contents, the index, and every reference to another chapter carry them too.
- **Running heads** name the booklet on the left page and the chapter on the
  right.
- **The display face has no double strike in the PDF.** The strike is a shadow,
  and Chrome writes a shadow's text twice, also into the bookmarks and into what
  a reader copies. Section headings are 30px there instead of 20.
- **Figures are numbered by chapter:** Figure 7.2.
- **Boxes stay on their page.** A callout's label sits inside its box, and the
  outline of a box is one pixel in, because Chrome would print either one at the
  foot of the page before.
- **Diagrams run top to bottom** when they have more than five steps. A wide one
  gets the [compact layout](./figures.md#diagrams), which is harder to follow.

The styles are in [`book.css`](../site/assets/styles/book.css), and the pages in
[`booklet.ts`](../site/lib/booklet.ts).

## The sharing picture

A link to any page shows a picture of its own (1200 × 630), which the build
draws in `site/lib/share-card.ts`:

- **What it says:** the mark and the wordmark, the section, the title, and the
  summary. Nothing is written for it by hand, so a new entry has one at once.
- **An entry** shows its sigil in its section's hue. A booklet and its chapters
  show the scene from the cover. **Any other page** shows the sigils of the
  entries it leads to.
- **Everything is a square pixel** on the dark surface, in the display face at a
  whole multiple of its grid. The title takes the largest size that fits.

## Reading tools

- **Views.** _Read_ is the whole entry. _Review_ keeps the TL;DR, figures,
  tables, callouts, and questions. _Try it first_, on an interview problem,
  covers the solutions and starts a clock.
- **Settings.** Theme, text size, and column width, kept in the browser.
- **Resume.** A box at the bottom of the screen offers the section where the
  reader stopped. It never scrolls there on its own, and it goes away once they
  read on.
- **Previews.** Pointing at a link to an entry shows its summary. The preview
  can be hovered, and Escape closes it.
- **Marking read is a choice.** Nothing is marked by scrolling.
- **Highlights.** Selecting text offers "Highlight" and "Add a note" beside it.
  A highlight has the `--mark` background, and one with a note is also
  underlined. The entry's own elements never change.
- **Nothing moves when the scripts arrive.** Every control is in the HTML from
  the start, and hidden only without JavaScript. What only the browser knows
  gets reserved room, floats, or comes last on the page. On a page that a script
  fills, what follows the part being filled (`aria-busy`) appears together with
  it. That part keeps its last height until it is filled, so a reload or the way
  back returns the reader to the same place.
- **Your notes** closes an entry, and a link with their number is beside the
  views. It lists every note there, takes one on the whole entry, and is the way
  to each note without a mouse. A note whose passage has changed says so.
- **Closing the note editor saves what was written,** also with Escape.

## Play

Play serves learning. A new mechanic must make a reader understand or remember
more, must never punish an absence, and must work with progress erased. No
points, no notifications, no comparisons with other readers, no sound. The rules
that decide a rank, a mark, or a card's schedule are in
[`progress-model.ts`](../site/assets/scripts/progress-model.ts) and are tested.

## Print

Print is a first-class target; an entry prints as a clean chapter
([`print.css`](../site/assets/styles/print.css)).

- The light palette is forced regardless of the reader's theme.
- The top bar, navigation, contents, dock, pager, views, and controls are
  removed.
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
  no emoji, and no icons where a word works. Pixel art is allowed where it
  carries meaning: a sigil is an entry, and the book on the home page holds
  them.
- **Square, not round.** Marks, keys, and blocks have square corners; only
  containers and controls are rounded, by 4 or 6px.
- **Focus is always visible**, motion always respects `prefers-reduced-motion`,
  and text always meets WCAG AA contrast in both themes.
- **A new component is justified and documented here in the same change.**
  Changing the identity — a typeface, the accent, the chart palette — needs an
  ADR.
