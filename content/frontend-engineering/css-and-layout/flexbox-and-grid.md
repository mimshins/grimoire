---
title: Flexbox and Grid
summary:
  How CSS decides the size and place of boxes, with the arithmetic of flex and
  grid, so that you can predict a layout and explain why one overflows.
type: concept
status: reviewed
tags: [css, layout, accessibility]
last-verified: 2026-12-30
aliases: [CSS flexbox, CSS grid]
terms:
  Formatting context: "#normal-flow-first"
  Margin collapsing: "#normal-flow-first"
  Flex basis: "#how-flexbox-divides-space"
  fr unit: "#how-grid-divides-space"
  Grid track: "#how-grid-divides-space"
  Intrinsic size: "#sizes-that-come-from-content"
  Subgrid: "#subgrid"
requires:
  - ./css-cascade.md
---

# Flexbox and Grid

## TL;DR

- **Flexbox** lays out items along one line at a time. Each item states a
  starting size, and the line shares what is left over or takes back what is
  missing.
- **Grid** defines columns and rows first, and then places items into them. Use
  it when things must line up in two directions.
- By default, a flex or grid item often refuses to shrink below its content.
  That is the usual cause of a surprise overflow, and `min-width: 0` or
  `minmax(0, 1fr)` is the usual fix.
- Shrinking is weighted by starting size, so a large item gives up more pixels
  than a small one.
- `order`, reversed directions, and grid placement move boxes on screen only.
  The keyboard and screen readers still follow the source.

## Why it matters

A browser receives a tree of elements and a list of style rules. It must then
give every element a box with a size and a position, for a window whose size the
author does not know. The rules that do this are the _layout_ rules, and the
[layout step](../browser/layout-paint-composite.md#three-kinds-of-work) runs
them.

Most layout bugs come from guessing those rules. A long web address pushes a
sidebar off the screen. Two cards with `flex: 1` end up with different widths. A
gallery leaves one card stretched across the whole page. Each of these is the
specified behavior, so you can predict it once you know the arithmetic.

## How it works

A box's `display` value picks the set of rules that lays out its children. CSS
has three that matter here: normal flow, flexbox, and grid.

### Normal flow first

_Normal flow_ is what you get without asking. Block boxes, such as paragraphs,
stack from top to bottom and take the width of their container. Inline content,
such as words and links, fills a line and wraps to the next one.

A _float_ is a box pushed to one side so that text wraps around it. In a card, a
picture 120px tall floats beside a single line of text. The card is only as tall
as the text, so the picture hangs out of its bottom edge. An ordinary block does
not grow to contain a float.

Some boxes do. A _formatting context_ is a region that is laid out by one set of
these rules, largely sealed off from its surroundings. A float stays inside its
block formatting context, and that context grows tall enough to contain
it[^css2]. Boxes that start a new block formatting context include floats,
absolutely positioned boxes, inline blocks, table cells, and boxes with
`overflow` set to `hidden`, `scroll`, or `auto`[^css2]. The value
`display: flow-root` does it on purpose, and on a block box it has no other
effect[^display]. Set it on the card, and the card grows to hold the picture.
Flex and grid containers start formatting contexts of their own
kind[^flex][^grid].

_Margin collapsing_ is the rule that surprises people most. In block layout,
vertical margins that touch merge into one margin[^css2]:

- Two siblings with margins of 24px and 16px end up 24px apart, because the
  larger margin wins.
- The top margin of a first child merges with its parent's top margin when no
  border or padding separates them. The child then seems to push the parent
  down.
- Horizontal margins never merge.

Margins of an element that starts a new formatting context do not merge with its
children's margins[^css2]. Flex items and grid items keep their margins apart,
and a flex or grid container does not merge margins with its
contents[^flex][^grid].

### How flexbox divides space

`display: flex` turns the children into _flex items_ on a line. The line runs
along the _main axis_ (horizontal by default), and the other direction is the
_cross axis_. Three properties of each item control its main size:

| Property      | Meaning                             | Initial value |
| ------------- | ----------------------------------- | ------------- |
| `flex-basis`  | The starting size                   | `auto`        |
| `flex-grow`   | The item's part of spare space      | `0`           |
| `flex-shrink` | How readily the item gives up space | `1`           |

The _flex basis_ is the size the algorithm starts from. With `auto`, it is the
item's `width` (or `height` in a column), and if that is also `auto`, it is the
size of the content[^flex]. The `flex` shorthand sets all three. `flex: 1` means
grow 1, shrink 1, basis 0, while `flex: auto` means `1 1 auto` and `flex: none`
means `0 0 auto`[^flex]. This is why two `flex: 1` items tend to be equal, and
two `flex: auto` items are wider where their content is longer.

The browser then resolves each line[^flex]:

```mermaid
flowchart TD
    accTitle: How one flex line gets its sizes
    accDescr: The browser picks grow or shrink, shares the free space, clamps items that break a minimum or maximum, freezes them, and repeats until no limit is broken.
    A["Add up starting sizes,<br/>within min and max"] --> B{"Less than<br/>the line?"}
    B -->|yes| C["Use grow"]
    B -->|no| D["Use shrink"]
    C --> E["Share the<br/>free space"]
    D --> E
    E --> F{"Min or max<br/>broken?"}
    F -->|yes| G["Freeze those<br/>items at the limit"]
    G --> E
    F -->|no| H["Done"]
```

_Figure: An item that hits a limit is frozen, and the space is shared again
among the rest._

**Growing** is proportional to `flex-grow`. Take a 600px line and three items
with a basis of 100px each, with grow factors 1, 1, and 2. The spare space is
300px. It splits into 75, 75, and 150, so the items end at 175, 175, and 250px.

**Shrinking** is weighted. The browser multiplies each item's `flex-shrink` by
its basis, and takes space back in proportion to that product[^flex]. Take bases
of 200, 300, and 400px in a 600px line, all with shrink 1. The line is 300px
short, and the weights are 200, 300, and 400 out of 900. The items lose 66.7,
100, and 133.3px, so they end at 133.3, 200, and 266.7px. Without the weighting,
each would lose 100px, and a small item could reach zero long before a large
one.

**The minimum** can undo that result. The initial `min-width` of an element is
`auto`, and on a flex item that does not scroll it means roughly the narrowest
size its content can take[^flex]. That size is the longest word or the widest
fixed element. A `width` set on the item caps this minimum[^flex]. Suppose the
first item has no `width` and holds a 180px unbreakable string. It cannot shrink
to 133.3px, so it is frozen at 180px. The other two now share 420px while asking
for 700px. The missing 280px is split 300 to 400, so they lose 120 and 160px,
and they end at 180 and 240px[^flex].

This is the overflow surprise. When the minimums add up to more than the line,
the items stick out of the container. A long address inside a nested element
does it too, because the minimum of the outer item includes its descendants. The
fix is to set `min-width: 0` (or `min-height: 0` in a column) on the flex item.
An `overflow` of `hidden`, `scroll`, or `auto` also works, since such an item
has an automatic minimum of zero[^flex]. Then decide what the content does in
the smaller box: wrap with `overflow-wrap: anywhere`, scroll, or cut with an
ellipsis. A cut hides text, so give the reader another way to reach all of it.

```figure
name: flex-lab
alt:
  A 600 pixel flex row with three items, A, B, and C, beside a table that compares
  sizes computed by hand with sizes measured from the browser, and the steps of
  the algorithm.
guide:
  - "**Solid boxes** are the three flex items, really laid out by your browser in
    a 600px row. The drawing is scaled to fit the screen."
  - "**The large outlined frame** is the row. An item past its right edge has
    overflowed."
  - "**The dashed box inside an item** is its unbreakable content: 180px in A,
    60px in B, 90px in C."
  - "**item** picks which item the other four controls change."
  - "**basis, grow, shrink, min-width** set that item's flex properties. All
    sizes are in pixels."
  - "**The table** shows the starting size and minimum of each item, then the
    size by the algorithm and the size the browser chose."
  - "**The numbered rounds** show each share of space, and which items were frozen
    at a minimum."
  - "**Try this:** set min-width of item A to 0. Watch A drop to 133.3px while its
    content sticks out, and the other two items gain space."
```

_Figure: A minimum can override the shrink arithmetic, and the other items pay
for it._

The figure opens on the case above, at 180, 180, and 240px. Compare that with
133.3, 200, and 266.7px: A kept 46.7px, of which B paid 20 and C paid 26.7. The
row is still exactly full. Now leave A alone and set the `min-width` of B and C
to 250. Nobody is left to pay, because the minimums need 180 + 250 + 250 =
680px, and the row overflows by 80px.

Three smaller rules complete the picture. If the flex factors of the unfrozen
items add up to less than 1, only that fraction of the space is handed
out[^flex]. With `flex-wrap: wrap`, items move to new lines, and each line is
resolved on its own, so the items of two lines do not line up[^flex]. A maximum
size freezes an item in the same way a minimum does[^flex].

### How grid divides space

`display: grid` makes a _grid container_. A _grid track_ is one column or one
row, and you describe the tracks on the container[^grid]. An example is
`grid-template-columns: 200px 1fr 2fr` with `gap: 16px`.

A _gap_ is fixed space between adjacent tracks. The same `gap` property works in
flexbox, where it sits between items and between wrapped lines[^gaps]. A gap
appears only between boxes, so it needs no negative margin at the edges.

The _fr unit_ is a share of the _leftover space_: what remains after the other
tracks and the gaps[^grid]. In an 800px container, the example leaves 800 − 200
− 32 = 568px. One `fr` is a third of that, so the columns are about 189.3 and
378.7px.

`1fr` has the same trap as flexbox. Written alone, it means `minmax(auto, 1fr)`,
where `minmax(min, max)` gives a track a lower and an upper limit, and `auto` as
the lower limit respects the content's minimum[^grid]. In a 600px grid with
`1fr 1fr`, if the second column holds something 400px wide, the columns become
200 and 400px, not 300 and 300[^grid]. Write `minmax(0, 1fr)` for columns that
stay equal whatever they hold.

**Repeating tracks** let the grid choose the column count:

```css
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 16px;
}
```

With `auto-fill`, the browser makes as many columns as fit without overflow. For
a 1000px container it counts 220px plus a 16px gap, and finds room for four,
each then stretched to 238px[^grid]. `auto-fit` counts the same way, then
collapses the columns that received no item, together with their gaps[^grid]. So
with two cards, `auto-fill` keeps two empty columns and the cards stay 238px,
while `auto-fit` makes each card 492px wide. The `min(100%, 220px)` part takes
the smaller value, which stops one 220px column from overflowing a narrower
container.

**Implicit tracks** appear when items do not fit the tracks you declared. By
default, automatic placement fills row after row and adds rows as needed, and
`grid-auto-rows` sets their size, which is `auto` unless you say
otherwise[^grid]. The value `grid-auto-flow: dense` fills earlier holes with
later items, so items can appear out of source order[^grid].

**Alignment** uses the same property names in both systems[^align]:

| Goal                               | Grid                               | Flexbox (row)              |
| ---------------------------------- | ---------------------------------- | -------------------------- |
| Place items along the text line    | `justify-items`                    | `justify-content`          |
| Place items across it              | `align-items`                      | `align-items`              |
| Override one item                  | `justify-self`, `align-self`       | `align-self`, auto margins |
| Move all tracks or lines as a unit | `justify-content`, `align-content` | `align-content` (wrapped)  |

Items usually stretch across the cross axis unless you say otherwise[^align].
Flexbox has no `justify-self`, because several items share the main
axis[^align]. An auto margin takes the spare space on that side instead[^flex].

**Centering** no longer needs a special container. In flexbox, `margin: auto` on
an item centers it in both directions[^flex]. In a plain block,
`align-content: center` centers the contents vertically, and
`margin-inline: auto` on a child with a width centers it
horizontally[^align][^css2]. Block `align-content` works in Chrome and Edge 123,
Firefox 125, and Safari 17.4 and later[^status]. As of December 2026,
`justify-self` on a block works in Chrome and Edge 130 and Safari 27.3, but not
in Firefox[^status], so keep the auto margin. In flexbox, write `safe center`
for `justify-content` or `align-items` when content might not fit. Plain
`center` can push the start of the content out of reach[^align].

### Sizes that come from content

An _intrinsic size_ is a size computed from the content rather than from the
container[^sizing]. Of these three CSS values, the first two are intrinsic
sizes, and the third also looks at the container:

- `min-content` is the smallest width without overflow. For text, every possible
  line break is taken, so it is about the longest word[^sizing].
- `max-content` is the width the content wants with unlimited room, so text
  stays on one line[^sizing].
- `fit-content` uses the available space, but never less than `min-content` or
  more than `max-content`[^sizing].

A dialog with `width: fit-content` and `max-width: 40rem` hugs a short message
and wraps a long one. In a grid track, `fit-content(18rem)` lets a column follow
its content up to 18rem, though a longer unbreakable word can still force it
wider[^grid].

### Which one to choose

| Question                                        | Flexbox                      | Grid                             |
| ----------------------------------------------- | ---------------------------- | -------------------------------- |
| What decides the sizes?                         | The items, line by line      | The tracks of the container      |
| Must rows and columns line up?                  | No                           | Yes                              |
| Is the number of items per line free to change? | Yes, with wrapping           | Yes, with `auto-fill`            |
| Typical uses                                    | Toolbar, chip list, form row | Page frame, gallery, data layout |

The two nest freely, so a page frame can be a grid whose header is a flex row.
Choose by asking who should decide the widths. If each item should, use flexbox.
If the parent should, use grid.

Both react to the space they get, without a condition. Rules that switch a
layout at a given width belong to
[media queries and container queries](./responsive-design.md#container-queries).

### Subgrid

A nested grid normally sizes its own tracks, so the titles in three separate
cards have no way to agree on a height. A _subgrid_ takes its columns, rows, or
both from the parent grid, and its contents take part in sizing the parent's
tracks[^grid].

```css
/* .cards is the repeating grid from above */
.card {
  display: grid;
  grid-row: span 3;
  grid-template-rows: subgrid; /* title, body, button */
}
```

Now all titles in one row of cards share a height, and so do the bodies. A
subgrid inherits the parent's gaps unless it sets its own. It also has no
implicit tracks in the subgridded direction, so a fourth child gets no new
row[^grid]. Subgrid is in Chrome and Edge 117, Firefox 71, and Safari 16 and
later[^status].

## Trade-offs

**Content-driven against container-driven.** Flexbox adapts to content without
measuring anything yourself, but the result depends on what the content is. A
[translated label that is longer](../accessibility-and-languages/internationalization.md#longer-shorter-taller)
can move everything beside it. Grid with fixed or `minmax(0, …)` tracks is
predictable, but long content must then wrap, scroll, or be cut. Choose such
tracks when columns must hold still whatever arrives, and decide first which of
those three happens to long content.

**Source order against visual order.** `order`, `row-reverse`, `column-reverse`,
and grid placement change where a box is drawn. They do not change what a
[screen reader](../accessibility-and-languages/semantic-html-and-aria.md#what-assistive-technology-receives)
announces or
[where the Tab key goes](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)[^display][^flex][^grid].
The specifications say to use them only for visual changes, and to reorder the
source when the meaning changes[^display][^flex][^grid]. A toolbar written as
Help, Cancel, Save and drawn with `row-reverse` shows Save on the left. The
first press of Tab lands on Help, at the far right, and focus then runs
backward. With `order` on a few items, it jumps around the screen.

The `reading-flow` property lets reading and focus order follow a flex or grid
layout, with `reading-order` to adjust single items[^display]. As of December
2026 it ships in Chrome and Edge 137 and later, and not in Firefox or
Safari[^status]. Treat it as an improvement on top of a sensible source order.

**Masonry.** A masonry layout packs cards of different heights into columns with
no row lines. CSS Grid Level 3, still a draft, defines it as
`display: grid-lanes`[^grid3]. As of December 2026, Safari ships it from version
26.4[^safari264], Chrome and Edge do not, and Firefox has it only in preview
builds[^mdn-lanes]. The syntax still moves: Safari 27.2 renamed `flow-tolerance`
to `fit-tolerance`[^safari272]. Older articles show
`grid-template-rows: masonry`, which Firefox had on by default only in preview
builds and removed in Firefox 159[^ff159]. Packing can also place a later card
above an earlier one, which the draft flags as a reading-order problem[^grid3].

For a fallback, write `display: grid` and then `display: grid-lanes`. A browser
that does not know the second value ignores it, so the cards sit in ordinary
rows.

## Failure modes

- **A column flex child does not scroll.** In a column, the automatic minimum is
  a height, so a list grows instead of scrolling. If the panel around it hides
  its overflow, the last rows are cut off. Set `min-height: 0` on the item that
  holds it[^flex].
- **`flex: 1` items are unequal.** Their minimums differ, or their padding and
  borders differ, because those add to a basis of 0. When they must be equal,
  set `min-width: 0` and give them the same padding and borders.
- **A margin escapes its parent.** The first child's margin merged with the
  parent's. Add padding to the parent, make it a flex or grid container, or set
  `display: flow-root`.

## Worked example

**The situation.** You are building the inbox of a support tool. Each row has a
40px avatar, a subject, and a 96px time, with 12px gaps, in a 480px panel.
Customers paste long addresses into subjects, and one such address is 520px
wide. Under the list sits a panel of saved-reply cards. These are givens of the
exercise.

**Step 1: find the overflow.** The avatar and time are `flex: none`. The subject
is `flex: 1`, so its basis is 0, but its automatic minimum is 520px. The row
needs 40 + 520 + 96 plus 24 of gaps, which is 680px. It overflows by 200px.

**Step 2: fix it at the item that refuses.** Set `min-width: 0` on the subject.
It now receives 480 − 40 − 96 − 24 = 320px. Add `overflow-wrap: anywhere`, so
the address wraps and the whole text stays readable.

**Step 3: lay out the cards.** Each card needs at least 220px. In a 1000px
panel, the grid makes four columns of 238px. On a phone with a 328px panel, it
makes one column of 328px. Choose between the two repeat keywords by looking at
a panel with few cards:

```chart
type: bar
title: Width of one card in a 1000px grid
subtitle: minmax(220px, 1fr) columns with 16px gaps
unit: px
labels: ["1 card", "2 cards", "3 cards", "4 cards"]
series:
  - name: auto-fill
    values: [238, 238, 238, 238]
  - name: auto-fit
    values: [1000, 492, 322.7, 238]
source: Model of the track count, `scripts/experiments/flexbox-and-grid.ts`.
```

_Figure: The two keywords differ only while there are fewer cards than columns._

A single saved reply stretched to 1000px is hard to read, so pick `auto-fill`.

**Step 4: align the card parts.** Titles run to one or two lines. Give each card
`grid-row: span 3` and `grid-template-rows: subgrid`, so the bodies in a row
start at the same height.

**Step 5: handle "pinned first".** A teammate proposes `order: -1` on pinned
replies. That would draw a pinned card first while Tab still visits it in its
old place. Sort the data before rendering instead.

**What this did not solve.**
[Very long lists](../web-performance/list-virtualization.md#what-ten-thousand-rows-cost)
still create every row, and the panel widths where the whole page should change
shape need their own rules. The result in one sentence is this. Give flexible
items a minimum of zero, give repeated cards a readable minimum, and keep the
source in reading order.

## In an interview

Bring this up when asked to build a page frame, a card grid, or a toolbar, and
whenever a layout "breaks with long text". A short answer is: "Flexbox sizes
items along a line from their basis, then grows or shrinks them. Grid sizes
tracks on the container. Both keep a content-based minimum by default, which
explains most overflows."

Likely follow-ups:

- _Why is shrink weighted by basis?_ So that small items do not collapse first.
- _`auto-fill` or `auto-fit`?_ Same column count, but `auto-fit` collapses the
  empty ones.
- _Can CSS reorder items?_ Visually, yes. Say at once what that does to keyboard
  and screen reader users.

## Self-check

<details>
<summary>Items of basis 200, 300, and 400px share a 600px line with shrink 1. What are their sizes, if no minimum applies?</summary>

The line is 300px short. The weights are the bases, so the items lose 66.7, 100,
and 133.3px and end at 133.3, 200, and 266.7px.

</details>

<details>
<summary>Why does a 1fr column grow when it holds a long string?</summary>

`1fr` alone is `minmax(auto, 1fr)`, and the `auto` minimum respects the content.
`minmax(0, 1fr)` removes that floor, and the string then needs a wrapping or
scrolling rule.

</details>

<details>
<summary>A first child has margin-top: 2rem, and its parent moves down instead. Why?</summary>

The two top margins touch, with no border or padding between them, so they
collapse into one. Padding on the parent, or `display: flow-root`, keeps them
apart.

</details>

## Related

- [The Cascade](./css-cascade.md) — which of two conflicting layout declarations
  wins.
- [Responsive Design](./responsive-design.md) — switching layouts by viewport or
  container width.
- [Layout, Paint, and Compositing](../browser/layout-paint-composite.md) — what
  a change of size costs at run time.

## Sources

[^css2]:
    W3C, "Cascading Style Sheets Level 2 Revision 1", sections 8.3.1
    <https://www.w3.org/TR/CSS2/box.html>, 9.4
    <https://www.w3.org/TR/CSS2/visuren.html>, and 10.3.3 and 10.6.7
    <https://www.w3.org/TR/CSS2/visudet.html>.

[^display]:
    CSS Working Group, "CSS Display Module Level 4." Editor's Draft,
    <https://drafts.csswg.org/css-display-4/>. Accessed December 2026.

[^flex]:
    CSS Working Group, "CSS Flexible Box Layout Module Level 1." Editor's Draft,
    <https://drafts.csswg.org/css-flexbox-1/>. Accessed December 2026.

[^grid]:
    CSS Working Group, "CSS Grid Layout Module Level 2." W3C Candidate
    Recommendation Draft, 2026, <https://drafts.csswg.org/css-grid-2/>.

[^grid3]:
    CSS Working Group, "CSS Grid Layout Module Level 3." Editor's Draft,
    <https://drafts.csswg.org/css-grid-3/>. Accessed December 2026.

[^sizing]:
    CSS Working Group, "CSS Box Sizing Module Level 3." Editor's Draft,
    <https://drafts.csswg.org/css-sizing-3/>. Accessed December 2026.

[^align]:
    CSS Working Group, "CSS Box Alignment Module Level 3." Editor's Draft,
    <https://drafts.csswg.org/css-align-3/>. Accessed December 2026.

[^gaps]:
    CSS Working Group, "CSS Gaps Module Level 1." Editor's Draft,
    <https://drafts.csswg.org/css-gaps-1/>. Accessed December 2026.

[^status]:
    web-platform-dx, "Web Platform Status": align-content in block layout
    <https://webstatus.dev/features/align-content-block>, justify-self in block
    layout <https://webstatus.dev/features/justify-self-block>, subgrid
    <https://webstatus.dev/features/subgrid>, and reading-flow
    <https://webstatus.dev/features/reading-flow>. Accessed December 2026.

[^safari264]:
    WebKit, "WebKit Features for Safari 26.4." 2026,
    <https://webkit.org/blog/17862/webkit-features-for-safari-26-4/>.

[^safari272]:
    Jen Simmons, "WebKit Features for Safari 27.2." WebKit, 2026,
    <https://webkit.org/blog/18515/webkit-features-for-safari-27-2/>.

[^ff159]:
    MDN, "Firefox 159 release notes for developers." Mozilla, 2026,
    <https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/159>.

[^mdn-lanes]:
    MDN, "Browser compatibility data: the display property",
    `display.grid-lanes`.
    <https://raw.githubusercontent.com/mdn/browser-compat-data/main/css/properties/display.json>.
    Accessed December 2026.
