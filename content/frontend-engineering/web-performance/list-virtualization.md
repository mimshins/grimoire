---
title: Long Lists and Virtualization
summary:
  How a page shows a hundred thousand rows while keeping only a few dozen in the
  document, what that trick breaks, and when a simpler option is enough.
type: concept
status: reviewed
tags: [browser, performance, frontend, accessibility]
last-verified: 2026-12-30
aliases: [windowing, virtual scrolling, list virtualization]
terms:
  DOM size: "#what-ten-thousand-rows-cost"
  Overscan: "#rendering-a-window"
  Scroll anchoring: "#rows-of-unknown-height"
  content-visibility: "#let-the-browser-skip-work"
  Infinite scroll: "#infinite-scroll-or-pages"
requires:
  - ../browser/layout-paint-composite.md
---

# Long Lists and Virtualization

## TL;DR

- Every element on a page costs memory and can cost
  [style and layout](../browser/layout-paint-composite.md#three-kinds-of-work)
  time. A long list is a common way to get too many of them.
- _Virtualization_ keeps elements only for the rows on screen, plus a few spare
  ones called _overscan_. An empty spacer gives the scrollbar its full length.
- Rows of unequal height need estimates, measurements, a fast way to add up
  heights, and a correction of the scroll position.
- A row that does not exist cannot be found, focused, printed, linked to or read
  aloud. ARIA attributes repair only the counting.
- Try the cheaper options first: pages, a "Load more" button, or
  `content-visibility: auto`, which keeps every row in the document.

## Why it matters

A browser turns a page into the
[DOM](../browser/html-to-pixels.md#from-bytes-to-a-tree), a tree of objects with
one _element_ for each tag. A table of 20,000 log events with eight elements in
each row is 160,000 elements. The user sees about twenty rows of it.

The browser still pays for the rest. A larger tree generally costs more to
render and to update, and it uses more memory[^chrome]. So a click that changes
one row can feel slow, which is what
[Interaction to Next Paint](./core-web-vitals.md#responding) measures.

## How it works

### What ten thousand rows cost

_DOM size_ is the number of elements in the page. After a change, the browser
has to match style rules to elements and compute positions, and each element
also takes memory[^chrome].

There is no single safe number, because the cost depends on the styles and on
what changes. Chrome's Lighthouse tool used to warn above 800 elements and fail
above 1,400. Chrome's newer DOM size insight (2025) looks at the damage instead,
and fails only on a large style or layout update over 40 milliseconds[^chrome].
So measure your own page, on a slow device, before you add machinery.

### Rendering a window

_Virtualization_, also called _windowing_, keeps all the data in JavaScript and
creates elements only for a _window_ of it. A scrolling box (the _viewport_)
contains a tall empty _spacer_, as tall as all rows together. The rows that
exist are placed inside the spacer at the position they would have had.

With one fixed row height, the window is plain arithmetic:

```ts
type Range = { start: number; end: number };

function windowOf(
  scrollTop: number, // pixels scrolled past
  viewport: number, // height of the scrolling box
  row: number, // height of every row
  count: number,
  overscan: number,
): Range {
  const first = Math.floor(scrollTop / row);
  const last = Math.ceil((scrollTop + viewport) / row) - 1;
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count - 1, last + overscan),
  };
}
```

The spacer is `count * row` pixels tall, and row `i` sits at `i * row`. When the
user scrolls, the code computes the range again, adds the rows that entered and
removes the rows that left. It should leave the other rows alone, which is what
stable [list keys](../components-and-state/ui-reactivity.md#keys) do in a
framework.

Put in 20,000 rows of 36 pixels, a box of 720, and an overscan of five. At a
scroll position of 1,000, rows 27 to 47 are at least partly in view, so rows 22
to 52 exist. That is 31 rows of 20,000. Scroll 36 pixels further, and row 22
goes while row 53 arrives. The other 30 stay as they are.

_Overscan_ is the extra rows rendered beyond each edge of the viewport. It is
needed because scrolling and your script can run on different threads. In
Chromium, a _compositor thread_ can scroll what is already drawn without waiting
for the
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
where scripts run[^rng]. If the main thread is busy, the screen can move past
the last rendered row and show a _blank flash_.

The size of the flash is distance minus cover. Take a fling of 6,000 pixels per
second and a script that holds the thread for 50 milliseconds, both givens. The
list moves 300 pixels. Five spare rows of 36 pixels cover 180 of them, so 120
pixels are blank. Nine rows would cover it[^script].

More overscan hides more lag but makes each update bigger. Libraries express it
differently. TanStack Virtual 3.22 counts rows, with a default of
one[^tanstack]. The Angular CDK (version 22) takes a minimum and a maximum
buffer in pixels, so it can refill in larger steps[^angular].

```figure
name: windowed-list
alt:
  A scrolling list of numbered rows beside the arithmetic that picks which rows
  exist. Controls set the number of rows and the overscan.
rows: 10000
overscan: 2
guide:
  - "**The box** is a real scrolling list. Every row in it is a button, and only
    the rows in the window are in the DOM."
  - "**The numbers** show the arithmetic: the scroll position, the first and last
    row in view, the rendered range and the height of the spacer."
  - "**A filled square** is a rendered row in view. **An outlined square** is an
    overscan row, rendered but outside the box."
  - "Switch from 100 to 100,000 rows and count the squares. Then focus a row
    button, scroll far with the mouse wheel, and read what happened to focus."
```

_Figure: The list grows a thousand times, and the number of rows in the DOM
stays the same._

At the top of the list 10 rows exist: 8 in view and 2 spare ones below. Press
"middle" and the count is 12, because now there are spare rows above too. The
first of them starts at 159,808 px, and everything above it is empty spacer.
Change 10,000 rows to 100,000 there. The spacer grows from 320,000 to 3,200,000
px, and the DOM still holds 12.

One limit is easy to miss. Browsers store positions in fixed-size numbers, so a
box cannot be arbitrarily tall. Their source code puts the ceiling near 33.6
million pixels in Chromium and WebKit, and near 17.9 million in Gecko, the
engine of Firefox[^engines].

In a test for this entry, Chrome 159 counted that limit in screen pixels. With
two screen pixels for each CSS pixel, the ceiling fell to 16.8 million CSS
pixels, and with three, to 11.2 million. At 36 pixels a row, that is about
310,000 rows[^script]. The failure differs too. Chrome and WebKit cut the box
short, while Firefox 157 gave a box above its limit no height at all[^script].

Past the limit, a list has to map scroll positions to rows with a scale factor,
or split into pages. Check the behavior near the limit in your target browsers,
because these are internal limits and not a promised API.

A [grid of many rows and many columns](../interview-problems/data-grid.md) runs
the same arithmetic twice, once on `scrollTop` and once on `scrollLeft`. A cell
exists only if both its row and its column are in range. Columns that size to
their content cause trouble, because only the rendered rows decide the width. It
then changes while you scroll, so give columns fixed widths.

A _canvas grid_ goes further and draws all cells as pixels on one `canvas`
element. There are no cell elements to lay out, so you have to build hit
testing, text selection and keyboard movement yourself. The HTML standard also
requires content with essentially the same function for people who cannot use
the picture[^html], so some elements come back.

### Rows of unknown height

Chat messages, comments and wrapped text have heights you only learn after
layout. The usual loop has four steps:

1. Guess a height for every row.
2. Render the window.
3. Measure the real rows, usually with a `ResizeObserver`, which reports size
   changes.
4. Store the heights, move the rows below, and fix the scroll position.

TanStack Virtual follows this shape: you give an estimate and a measuring
function, and it keeps the measured sizes[^tanstack].

```mermaid
flowchart TD
    accTitle: The loop of a variable-height virtual list
    accDescr: A scroll picks a window from estimated offsets. The rows are rendered and measured. New heights update the offsets, and the scroll position is corrected if rows above the view changed.
    A[Scroll position] --> B[Find the rows]
    B --> C[Render them]
    C --> D[Measure heights]
    D --> E[Update offsets]
    E --> F{Changed above view?}
    F -->|yes| G[Shift scroll position]
    F -->|no| H[Done]
    G --> B
```

_Figure: Measuring changes the offsets, and the offsets decide which rows to
render._

Offsets are the hard part, because the top of row _i_ is the sum of all heights
above it. A plain array of running totals answers that at once, but one new
height rewrites every entry after it. A _prefix-sum tree_ (a Fenwick tree)
stores sums of blocks of rows, so both a change and a lookup take about log₂ _n_
steps. For 20,000 rows that is at most 15 updates, against up to 20,000
writes[^script].

The reverse question, "which row is at pixel _y_?", walks the same tree from the
largest block down.

**Correcting the position.** Suppose a row above the viewport was guessed at 40
pixels and measures 100. Everything you were reading moves down 60 pixels, so
the code adds 60 to `scrollTop` in the same frame.

Browsers do some of this for you. _Scroll anchoring_ picks an element in view,
the _anchor_, and adjusts the scroll position when that element
moves[^anchoring]. It has been in Chromium and Firefox for years and reached
Safari in version 27, in September 2026[^compat]. Libraries and documentation
written before then may still say that Safari lacks it. It does not solve
virtualization for you, for three reasons:

- It does nothing while the box is scrolled to the very top[^anchoring].
- A change to `top` or `transform` between the anchor and the scrolling box
  suppresses the adjustment, and virtual lists position rows that
  way[^anchoring].
- The browser can only follow an element that survives. If your code removes the
  anchor, it has to pick another[^anchoring].

If your code makes its own corrections, set `overflow-anchor: none` on that box
so that two mechanisms do not both move it. On iOS, writing `scrollTop` during a
momentum scroll is its own problem, and TanStack's code holds corrections until
the scroll settles[^tanstack].

**Adding items at the start.** A
[chat loads older messages](../interview-problems/chat-client.md#loading-older-history-without-a-jump)
above the ones on screen, so every index shifts. Remember an identity and a
distance, not a pixel position: the key of the first visible message and how far
into it the viewport starts. After the insert, set `scrollTop` to that message's
new offset plus the distance.

Imagine that message `m-412` starts at 200 pixels and the reader is 30 pixels
into it, so `scrollTop` is 230. Older messages with a total height of 4,000
arrive above. `m-412` now starts at 4,200, so the code sets `scrollTop` to
4,230, and the reader sees no movement. This is why rows need stable
identifiers: the old index of `m-412` now belongs to another message. TanStack's
`anchorTo: 'end'` option does this, and its documentation warns that index keys
cannot tell a prepend from an append[^tanstack].

### What virtualization breaks

The browser's own features work on elements. A row outside the window has none.
Kofi searches a virtual log for ticket 7719 with the browser's find command. The
ticket is in row 14,000, only the first rows exist, and the browser reports no
match. He tells the customer that nothing was logged.

| Feature        | What happens                                            | Partial repair                             |
| -------------- | ------------------------------------------------------- | ------------------------------------------ |
| Find in page   | Only rendered rows match                                | Build your own search over the data        |
| Screen readers | They count only the rendered rows                       | ARIA position and count attributes         |
| Focus          | Removing the focused row sends focus to the page[^html] | Keep the focused row mounted               |
| Links (`#id`)  | A fragment finds no element[^html]                      | Read the fragment, then scroll by index    |
| Printing       | Only rendered rows are on paper                         | A separate print view or an export         |
| Selecting text | A long selection loses rows that leave                  | A "copy" or "export" action                |
| Row state      | Typed text in a removed row is gone                     | Keep state in the data, not in the element |

Lost typing costs the user their work. A printout with missing rows misleads as
quietly as Kofi's search did, because nothing on it says that rows are missing.

_ARIA_ is a set of HTML attributes that describe an element to assistive
software, such as a
[_screen reader_](../accessibility-and-languages/semantic-html-and-aria.md#what-assistive-technology-receives)
that reads the page aloud. When only part of a set is in the DOM, the
specification requires `aria-setsize` (the total) and `aria-posinset` (this
item's place). If the total is unknown, use `-1`. Tables and grids use
`aria-rowcount` on the table and `aria-rowindex` on each row. A grid that drops
columns too uses `aria-colcount` and `aria-colindex`[^aria].

With `aria-posinset="9996"` and `aria-setsize="20000"`, a reader can hear "9996
of 20000". They do not let the reader jump to a row that is not there.

For focus, render the focused row even when it is outside the range, or
[move focus](../accessibility-and-languages/keyboard-and-focus.md#when-the-page-changes)
to the scrolling box before you remove it. The box needs `tabindex="0"` and a
name, so that keyboard users can scroll it.

### Let the browser skip work

`content-visibility: auto` keeps every row in the DOM and lets the browser skip
the layout and paint of rows far from the screen. It applies
[containment](../browser/layout-paint-composite.md#limiting-the-damage) to each
row for you.

```css
.row {
  content-visibility: auto;
  contain-intrinsic-size: auto 36px; /* a guess, replaced by the real size */
}
```

A skipped row has no content to size it, so `contain-intrinsic-size` gives a
placeholder. With `auto`, the browser remembers the last real size.

What it keeps is the point. Skipped content must stay available to find in page
and keyboard navigation, and it can be selected and focused[^contain]. MDN
reports that it also stays in the accessibility tree, the structure that screen
readers use[^compat]. The specification lets a browser leave it out if including
it needs the skipped layout work[^contain], so test with a screen reader.

What it does not do is remove anything. The elements still exist, still use
memory, and your script or framework still creates all of them. So it helps a
page with a few thousand rich blocks more than a feed that grows all day.

As of December 2026 it works in Chromium, Firefox and Safari, and has been
Baseline (in all major engines) since September 2025. In Safari 18, before
version 26, find in page could not find skipped content[^compat].

### Infinite scroll or pages

Virtualization decides which rows to draw. It says nothing about how rows arrive
from the server, which is
[pagination](../../system-design/core-concepts/api-design.md#pagination). On
screen you have three common choices.

[_Infinite scroll_](../interview-problems/infinite-feed.md) loads the next batch
when the user nears the end. Detect that with an `IntersectionObserver`, which
reports, asynchronously, when an element comes into view, so you need no work in
every scroll event[^io]. Put a button after the last row and watch it.

```ts
declare function appendNextPage(): Promise<void>; // fetches and renders
const more = document.querySelector<HTMLButtonElement>("#load-more")!;

async function loadNext() {
  if (more.getAttribute("aria-disabled") === "true") return; // one at a time
  more.setAttribute("aria-disabled", "true");
  try {
    await appendNextPage();
  } finally {
    more.setAttribute("aria-disabled", "false");
  }
}

more.addEventListener("click", loadNext);
new IntersectionObserver(
  ([entry]) => entry.isIntersecting && loadNext(),
  { rootMargin: "400px" }, // start before the end is visible
).observe(more);
```

Delete the observer and the same button is a "Load more" list. The button is
real, so it works from the keyboard. An observer reports changes only[^io], so
if a batch is too short to push the button out of view, check again after the
load.

|                       | Infinite scroll          | "Load more" button       | Numbered pages      |
| --------------------- | ------------------------ | ------------------------ | ------------------- |
| Effort to continue    | None                     | One click                | One click and load  |
| Page footer           | Keeps moving away        | Reachable                | Reachable           |
| Finding an item again | Hard without saved state | Hard without saved state | The page is a place |
| Elements on the page  | Grow without limit       | Grow with each click     | Bounded             |

The evidence is thinner than the advice. One lab experiment had 16 participants,
all university students, try four designs on a prototype site. Task times and
errors did not differ in a statistically significant way. Preferences did. For
browsing without a goal, they recommended infinite scroll most. For finding a
specific item, they recommended "Load more" most, with plain pagination close
behind, and infinite scroll least[^sharma]. Nielsen Norman Group, a usability
consultancy, advises against infinite scroll for finding or comparing items. It
names lost places, an unreachable footer and trouble for keyboard users[^nng].

Infinite scroll has also become a regulatory question. In December 2026 the
European Commission fined TikTok €1.91 billion under the Digital Services Act
for addictive design. The company must disable key features, and infinite scroll
is one of them. TikTok has said it will appeal[^ec]. That decision concerns one
very large platform, not every list.

For an endless stream of articles, the WAI-ARIA authoring guide describes a
_feed_ pattern. Each item is an `article` with `aria-posinset` and
`aria-setsize`, and Page Down and Page Up move between them. Control+End leaves
the feed[^apg]. Whatever you choose, keep the loaded pages and scroll position,
so that the Back button
[returns the user to the same place](../components-and-state/client-side-routing.md#what-the-browser-did-for-you).

## Trade-offs

| Option               | Gain                     | Cost                              | Fits                        |
| -------------------- | ------------------------ | --------------------------------- | --------------------------- |
| Render everything    | Browser features work    | Cost grows with every row         | Hundreds of simple rows     |
| Pages                | Bounded and linkable     | A step to continue                | Search results, admin lists |
| `content-visibility` | Features keep working    | Elements and memory remain        | Thousands of rich blocks    |
| Virtualization       | Element count stays flat | Features break, code gets complex | Very long, continuous data  |
| Canvas grid          | No cell elements         | Rebuild selection and access      | Dense sheets                |

The sizes in the last column are reasoning, not measured thresholds. For
virtualization, prefer a maintained library. Fixed heights take a few lines, but
variable heights, prepending and touch momentum are where bugs live.

## Worked example

**The situation.** A support team reviews an audit log. A screen shows 20,000
events, eight elements per row, in a box 720 pixels high. Opening it is slow,
and so is every filter change. Agents search for a ticket number and print the
day's events. These are givens of the exercise.

**Step 1 — Count.** That is 160,000 elements for about twenty visible
rows[^script].

**Step 2 — Ask whether the rows need to be there.** Agents look for specific
tickets, so a server-side search and pages of 100 rows solve the real task with
800 elements. Take that if the team accepts pages. Here they want one continuous
view to follow a sequence of events.

**Step 3 — Try the CSS rule.** `content-visibility: auto` keeps find in page,
but opening the log or clearing a filter still creates all 160,000 elements. It
is not enough here.

**Step 4 — Window it.** Rows are one line with a fixed 36 pixels. At a scroll
position of 360,000 pixels, rows 10,000 to 10,019 are in view. With an overscan
of five, the code renders indexes 9,995 to 10,024: 30 rows and 240
elements[^script]. The spacer is 720,000 pixels, far below the engine limits.

**Step 5 — Restore what broke.** The log is a table, so set
`aria-rowcount="20001"`, counting the header, and an `aria-rowindex` on every
row. Keep the focused row mounted. Add a search field that filters the data and
scrolls to the match, and say in the interface that it searches all events.
Replace browser printing with an export of the whole day.

**Step 6 — Check the flash.** With the fling and the 50 millisecond script from
above, five rows leave 120 pixels blank. First shorten the script. If it cannot
be shortened, nine rows cover it, for 38 rows in the DOM[^script].

**What this did not solve.** All 20,000 records are still in memory, and loading
them takes time. The browser's own find still misses rows, so the search field
has to be easy to discover. In one sentence: windowing holds the DOM at about
240 elements, and every browser feature it removes has to be rebuilt or declared
missing.

## In an interview

Bring it up when a design has a feed, a chat, a log or a large table.

**Say it in one breath:** "Only the visible rows plus some overscan are in the
DOM, inside a spacer of the full height. With fixed heights the range is a
division, and with variable heights I estimate, measure, keep prefix sums and
correct the scroll position."

**Then name the cost.** Find in page, screen reader counts, focus, printing and
links stop working by themselves. So you first ask whether pages or
`content-visibility` are enough.

**Expect** questions on blank areas during a fast scroll. Others cover keeping
the position when older messages arrive, and finding the row at a pixel when
heights differ.

## Self-check

<details>
<summary>Rows are 40 px, the box is 600 px, scrollTop is 1,000 and overscan is 3. Which indexes exist?</summary>

The first visible index is 25 (1,000 ÷ 40). The last is 39, because 1,600 ÷ 40
is 40 and you subtract one. With overscan the range is 22 to 42.

</details>

<details>
<summary>What does content-visibility keep that virtualization loses, and what does it fail to save?</summary>

It keeps the elements, so find in page, focus, selection and screen readers
still work. It saves layout and paint for distant rows, but not the elements,
their memory or the script that creates them.

</details>

<details>
<summary>A chat jumps when older messages load at the top. What do you check?</summary>

Whether rows have stable keys, and whether the code restores position by message
and offset. Native scroll anchoring does not act at scroll position zero, and it
can be suppressed when rows are repositioned.

</details>

## Related

- [Layout, Paint, and Compositing](../browser/layout-paint-composite.md) — the
  work that each element adds to, and containment.
- [How UI Frameworks Update the Page](../components-and-state/ui-reactivity.md)
  — list keys, which decide which element belongs to which item.
- [Client-Side Routing](../components-and-state/client-side-routing.md) —
  restoring the scroll position after Back.
- [Server State](../components-and-state/server-state.md#lists-and-pages) —
  caching the pages a long list loads.
- [API Design](../../system-design/core-concepts/api-design.md#pagination) —
  offset and cursor pagination behind the list.
- [Memory Leaks in the Browser](./browser-memory-leaks.md) — what keeps removed
  rows alive.

## Sources

[^chrome]:
    Jeremy Wagner. "How large DOM sizes affect interactivity, and what you can
    do about it." web.dev, 2023.
    <https://web.dev/articles/dom-size-and-interactivity>. Connor Clark.
    "Optimize DOM size." Chrome for Developers, 2025.
    <https://developer.chrome.com/docs/performance/insights/dom-size>

[^rng]:
    Chris Harrelson. "RenderingNG architecture." Chrome for Developers. Accessed
    December 2026.
    <https://developer.chrome.com/docs/chromium/renderingng-architecture>

[^tanstack]:
    TanStack. "Virtualizer." TanStack Virtual documentation. Accessed
    December 2026. <https://tanstack.com/virtual/latest/docs/api/virtualizer>.
    Version from <https://www.npmjs.com/package/@tanstack/virtual-core>. The iOS
    handling is in the source,
    <https://github.com/TanStack/virtual/blob/main/packages/virtual-core/src/index.ts>

[^angular]:
    Angular. "CDK Scrolling." angular/components repository. Accessed
    December 2026.
    <https://github.com/angular/components/blob/main/src/cdk/scrolling/scrolling.md>.
    Version from <https://www.npmjs.com/package/@angular/cdk>

[^engines]:
    Mozilla. `gfx/src/nsCoord.h`, Firefox source. Accessed December 2026.
    <https://github.com/mozilla-firefox/firefox/blob/main/gfx/src/nsCoord.h>.
    Chromium. `layout_unit.h`.
    <https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/platform/geometry/layout_unit.h>.
    WebKit. `LayoutUnit.h`.
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/LayoutUnit.h>

[^anchoring]:
    W3C CSS Working Group. "CSS Scroll Anchoring Module Level 1." Editor's
    Draft. Accessed December 2026.
    <https://drafts.csswg.org/css-scroll-anchoring-1/>

[^contain]:
    W3C CSS Working Group. "CSS Containment Module Level 2." Editor's Draft.
    Accessed December 2026. <https://drafts.csswg.org/css-contain-2/>

[^compat]:
    Web Platform Status, features "overflow-anchor" and "content-visibility".
    Accessed December 2026. <https://webstatus.dev/features/overflow-anchor>,
    <https://webstatus.dev/features/content-visibility>. MDN
    browser-compat-data, `content-visibility`, and "content-visibility"
    reference.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/content-visibility>,
    <https://github.com/mdn/browser-compat-data/blob/main/css/properties/content-visibility.json>.
    MDN, "contain-intrinsic-size" reference.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/contain-intrinsic-size>

[^aria]:
    W3C. "Accessible Rich Internet Applications (WAI-ARIA)." Editor's Draft.
    Accessed December 2026. <https://w3c.github.io/aria/>

[^apg]:
    W3C Web Accessibility Initiative. "Feed Pattern." ARIA Authoring Practices
    Guide. Accessed December 2026.
    <https://www.w3.org/WAI/ARIA/apg/patterns/feed/>

[^html]:
    WHATWG. "HTML Standard." Accessed December 2026. The canvas element,
    <https://html.spec.whatwg.org/multipage/canvas.html#the-canvas-element>.
    Focus when an element is removed,
    <https://html.spec.whatwg.org/multipage/infrastructure.html#node-remove-focus-fixup>.
    Scrolling to a fragment,
    <https://html.spec.whatwg.org/multipage/browsing-the-web.html#scroll-to-the-fragment-identifier>

[^io]:
    W3C. "Intersection Observer." Editor's Draft. Accessed December 2026.
    <https://w3c.github.io/IntersectionObserver/>

[^sharma]:
    Sushil Sharma, Pietro Murano. "A usability evaluation of Web user interface
    scrolling types." First Monday 25(3), 2020.
    <https://firstmonday.org/ojs/index.php/fm/article/download/10309/9400>

[^nng]:
    Tim Neusesser. "Infinite Scrolling: When to Use It, When to Avoid It."
    Nielsen Norman Group, 2022.
    <https://www.nngroup.com/articles/infinite-scrolling-tips>

[^ec]:
    European Commission. "Commission fines TikTok €1.91 billion for breaching
    the Digital Services Act." 2026.
    <https://ec.europa.eu/commission/presscorner/detail/en/ip_26_2854>. The
    appeal statement is reported by Reason, "The E.U. fines TikTok $2 billion
    for being too addictive," 2026.
    <https://reason.com/2026/12/18/the-e-u-fines-tiktok-2-billion-for-being-too-addictive/>

[^script]:
    This handbook. `scripts/experiments/list-virtualization.ts`, arithmetic on
    the givens in the text. Its comments record browser heights seen on 25
    December 2026. The browsers were headless Chrome 159 with a forced device
    scale factor, and Playwright builds of Firefox 157 and WebKit 27.2.
