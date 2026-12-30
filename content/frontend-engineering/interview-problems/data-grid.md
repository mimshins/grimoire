---
title: Design a Data Grid
summary:
  A table of a million rows that people sort, edit, and copy from in a browser.
  The answer turns on what the browser holds and what stays on the server.
type: problem
status: reviewed
tags: [frontend, performance, accessibility, caching, security]
last-verified: 2026-12-30
requires:
  - ../web-performance/list-virtualization.md
  - ../accessibility-and-languages/semantic-html-and-aria.md
---

# Design a Data Grid

## TL;DR

- Build a **virtualized grid**: the page creates elements only for the cells on
  screen, and loads rows from the server in blocks of 100.
- The server sorts and filters, because only it holds every row. Selection,
  export, and bulk edits travel as **rules** such as "all matching except
  these".
- The price is rebuilding what a plain table gives for free. That includes find
  in page, keyboard movement, and row counts for screen readers.
- A plain table with server pages wins for reading and light edits. A canvas
  grid wins when thousands of cells are on screen and change often.

## The problem

"Our business application has an orders table. It can have a million rows and
fifty columns. People want to sort, filter, resize columns, select, edit, and
copy, roughly as they do in a spreadsheet. Design the frontend."

A browser keeps one object in memory per tag of the page, a tree called the
_DOM_. Your JavaScript usually runs on one _main thread_, which also handles
clicks and draws the screen. So two wishes collide. People want every row to
feel **local**, so that they can scroll anywhere and copy anything. Yet fifty
million cells are too many to **download, keep, or draw**.

## Requirements

**It must** show the rows and sort and filter on any column. People resize,
hide, reorder, and pin columns (a pinned column stays on screen), and the grid
remembers it. They select rows and blocks of cells, edit cells, paste from a
spreadsheet, copy to one, and export a file. All of it works by keyboard and
with a _screen reader_, a program that reads the page aloud.

**How well.** These are givens of the exercise:

- Up to 1,000,000 rows and 50 columns. A typical cell takes 15 bytes as _JSON_,
  the text format most web services send.
- 500 staff use it on laptops, and 200 have the grid open at once. They scroll
  and edit for hours.
- Their connection carries 50 Mbit/s.
- A key press shows its effect within 100 milliseconds.
- A new sort or filter shows its first rows within 2 seconds.
- No edit is lost, and no edit silently overwrites another person's.

**Out of scope:** formulas, live cursors, pivot tables, and phones. Each would
change the design, so agree on this first.

**Assumptions:**

- _A server owns the orders,_ and you may ask for new URLs on it.
- _Each row has a permanent ID and a version number_ that grows on every change.
- _All rows have one height,_ which keeps the scrolling arithmetic simple.
- _Values may come from outsiders,_ such as a customer's note, so none is safe.

## Estimates

**Could the browser hold everything?** 1,000,000 rows × 50 columns is 50 million
cells. As JSON at 15 bytes each, that is 750 MB[^script]. At 50 Mbit/s the
download takes 120 seconds, before the browser has parsed one byte. Compression
helps the download, but the browser still has to hold the unpacked data. Even as
pure numbers in compact arrays at 8 bytes each, it is 400 MB[^script].

_Decides:_ the browser never holds the whole table.

**What does one request cost?** A block of 100 rows is 75 KB, or 12 milliseconds
of transfer[^script].

_Decides:_ fetching rows in blocks as the user moves is cheap enough.

**How many cells are on screen?** Take a grid area of 1,200 × 640 pixels, rows
32 pixels high, and columns 150 wide. That is 20 rows × 8 columns, or 160 cells.
With 5 spare rows and 2 spare columns on every side, you draw 360[^script]. The
spares hide the moment between a scroll and your code's response.

_Decides:_ the screen needs less than 0.001% of the table.

**Can one scrolling box be that tall?** 1,000,000 rows × 32 pixels is 32 million
pixels. Browsers store positions in fixed-size numbers. In their source code,
the ceiling comes to about 17.9 million pixels in Firefox, and 33.6 million in
Chromium (Chrome's engine) and WebKit (Safari's)[^engines]. Chrome 159 counted
screen pixels in a test, so its ceiling fell to 11.2 million page pixels at
three screen pixels to each[^ceiling]. Zoom raises that ratio.

_Decides:_ at this size, the scrollbar cannot map one to one onto rows.

## Three solutions

**Which work goes where** is the same in all three. Sorting, filtering,
counting, and totals need **every row**, so the server does them. Permissions
stay there too, because anyone can change code in their own browser. Column
widths, focus, and selection must react at once, so the browser owns them. Both
check an edited value: the browser for fast feedback, the server to decide.

The page puts cell values in with `textContent`, which treats them as text.
Building HTML from them would let a customer's note run as code, known as
[cross-site scripting](../../system-design/security/injection-attacks.md#cross-site-scripting).

**Saving one edit** is also shared. The browser sends a `PATCH` request with the
new value and the header `If-Match: "v7"`, naming the version it edited. That
standard HTTP condition tells the server to apply the change only if the row is
still at that version. Otherwise it answers `412 Precondition Failed`, and the
other person's change survives, which prevents a "lost update"[^rfc9110]. A
request without the header gets `428 Precondition Required`[^rfc6585]. A value
that breaks a business rule gets `422`[^rfc9110].

### Solution 1 — An HTML table with server pages

An HTML `<table>` shows one _page_ of 100 rows. The server does everything else.

**The main request, step by step:**

1. The user opens `/orders?sort=date&page=1`. The browser asks the server for
   those 100 rows, plus the total count.
2. It builds a `<table>` with a `<caption>` that names it and a `<th>`, a header
   cell, above each column. So a screen reader can announce the column name with
   each cell.
3. A click on a header button fetches page 1 in the new order and marks that
   header with `aria-sort`[^aria].
4. To edit, the user presses an **Edit** button in the row. A form with labeled
   fields opens, and saving sends the `PATCH` above.
5. To act on many rows, the user ticks checkboxes, or a button that says "Select
   all 12,340 matching orders".

Every change of view is a new address and a new page, so the browser keeps
almost no state. CSS keeps headers and the first column in place.
`position: sticky` holds an element at an offset from the edge of its nearest
scrolling ancestor, table cells included[^sticky]. Give stuck cells a
background, or the others show through.

- **Good at:** access and simplicity. The browser supplies table meaning, find
  in page (Ctrl+F), text selection, and copying. The tab key reaches every
  button.
- **Costs:** a page holds 5,000 cells[^script], and every look further is a
  click and a wait. Selecting a block across two pages does not work. Page 8,000
  by _offset_ ("skip 799,900 rows") is slow on the server and
  [drifts when rows are added](../../system-design/core-concepts/api-design.md#pagination).
- **Breaks when:** people need to work like in a spreadsheet: keep hundreds of
  rows in reach, move by arrow keys, and paste blocks. A bigger page only adds
  elements.

### Solution 2 — A virtualized grid with blocks from the server

_Virtualization_ means creating elements only for the cells on screen, while a
tall, wide, empty box gives the scrollbars their size. As you scroll, cells that
leave are removed and cells that enter are added.
[Long Lists and Virtualization](../web-performance/list-virtualization.md#rendering-a-window)
has the arithmetic, and a grid applies it to rows and to columns. The parts are:

- **The viewport,** a scrolling box with a _spacer_ as big as the whole table.
- **The window,** the 360 or so cells that exist, placed inside the spacer. The
  header row and pinned columns are sticky.
- **The block cache,** the last 50 blocks of 100 rows.
- **The view,** a new server object, described next.

**Why a view.** With offsets, a row inserted above you shifts every later
position, so blocks fetched at different times repeat or skip rows. Ana sorts by
newest and loads rows 0-99. A new order arrives at the top, so the row at 99
moves to 100. Her next block, 100-199, starts with an order she already has. A
deletion does the reverse. The row at 100 moves up to 99, into a block that she
has already loaded, and she never sees it.

A _cursor_, "the rows after this one", avoids that but cannot jump to row
500,000 when the user drags the scrollbar. So the server, on each new sort or
filter, saves the ordered list of matching IDs and returns a handle to it:

```http
POST /orders/views      { "sort": "date desc", "filter": "status:open" }
→ { "viewId": "a91", "total": 412380 }

GET /orders/views/a91/rows?from=8200&count=100
→ rows 8200-8299, each with its id, version, and cells
```

A million IDs of 8 bytes are 8 MB, and 200 such views are 1.6 GB of server
memory[^script]. So each tab keeps one view, a view expires after a while
without use, and the server then answers `410 Gone`. Keep views in a store that
every server can reach, because the next request may arrive at another one.
Saving the list takes time inside the 2-second target, so measure that too.

A view freezes only the **order**. Each block reads the current values and
checks permissions. So an edited row keeps its place until the next sort, even
if it no longer matches the filter. A deleted row keeps its position as a
"deleted" placeholder. New rows wait behind a "14 new orders" button.

```mermaid
flowchart TD
    accTitle: Scrolling a virtualized grid
    accDescr: A scroll gives the visible positions. Cached blocks fill the cells, and missing blocks show placeholders while the server is asked for them.
    A[Scroll position] --> B[Visible rows and columns]
    B --> C{Block in cache?}
    C -->|yes| D[Fill cells]
    C -->|no| E[Show placeholders]
    E --> F[Ask server for the block]
    F --> D
```

_Figure: Scrolling never waits for the network, because a missing block shows
placeholders until it arrives._

Ana scrolls until rows 8,250 to 8,269 are on screen. Even with the spares, they
all lie in the block that starts at 8,200. If it is not in the cache, she sees
20 rows of placeholders, and one request, `from=8200&count=100`, fills them.

**The main request, step by step:**

1. The grid creates a view and sizes the spacer from `total`.
2. It works out the visible positions from the scroll offsets, and requests the
   blocks that hold them.
3. During a fast drag, it waits about 100 milliseconds for the position to
   settle, and cancels requests for blocks that are no longer needed. A failed
   block shows a "Retry" button in its place.
4. A late answer is stored under its view and block number. Answers for a view
   that the user has left are thrown away.
5. An edit opens a real `<input>` in the cell. The new value shows at once,
   marked "saving", which is an
   [optimistic update](../components-and-state/optimistic-updates.md#showing-the-likely-result).
6. Unsaved edits live in their own map, keyed by row ID and column, and are
   painted over the blocks. So evicting a block cannot lose an edit. Copy the
   map to IndexedDB, the browser's local database, so a crashed tab does not
   lose it.

**The scrollbar ceiling.** Cap the spacer at 5 million pixels, which stays below
the Chrome limit up to six screen pixels per page pixel. The grid keeps its own
position in _real_ pixels, from 0 to the table height minus the box height. The
scrollbar's range maps proportionally onto that, so both ends stay exact: the
bottom of the bar shows the last row. One scroll pixel stands for 6.4 real
ones[^script]. Halfway down, the scrollbar is near 2.5 million pixels, the real
position is near 16 million, and 16 million ÷ 32 is row 500,000. Rows are placed
relative to the box, not at `row × 32` inside the spacer.

Keys change the real position first, then set the scrollbar to match. Never
compute the position back from that value, because the browser may round it and
a one-row step would drift. The mouse wheel and trackpad move 6.4 times too fast
unless you handle `wheel` events yourself, which gives up some native feel.
Dragging is coarse at any cap: one pixel of a 640-pixel track is about 1,500
rows, so offer "Go to row".

- **Good at:** speed that does not depend on the table's size, with real
  elements. Inputs, buttons, focus, and styles work as usual.
- **Costs:** you now own keyboard movement, screen reader counts, copying, and
  the states "loading" and "failed" for any block.
- **Breaks when:** the window itself grows large. A 3,840 × 2,160 display fits
  about 1,770 cells, or 2,340 with spares[^script]. If each holds icons and
  menus and prices update every second, updating the elements may no longer fit
  between two screen refreshes. Measure on your slowest machine.

### Solution 3 — A canvas grid with data in a worker

A `<canvas>` is a single element that code paints pixels on. The grid draws all
cells as pictures of text and lines, so there are no cell elements to update. A
_worker_ is a
[second thread without access to the page](../browser/web-workers.md#a-second-thread-without-the-page).
An `OffscreenCanvas` lets the worker do the painting, and it has worked in all
major engines since March 2023[^offscreen].

**The main request, step by step:**

1. The page hands the canvas to the worker and creates the view.
2. On each scroll, the main thread posts the two scroll offsets to the worker.
3. The worker fetches missing blocks, keeps each column in its own array, and
   paints the visible cells.
4. A click arrives as a point, which arithmetic turns into a row and column. To
   edit, the page places a real `<input>` over that spot.
5. The page also keeps a **hidden but real grid** of elements for the same
   window, which holds focus and is what screen readers read.

```mermaid
flowchart TD
    accTitle: A canvas grid with a data worker
    accDescr: The main thread handles input and keeps a hidden element grid for assistive technology. The worker fetches blocks and paints the canvas.
    I[Scroll, keys, clicks] --> M[Main thread]
    M --> A[Input and hidden grid]
    M -->|offsets| W[Worker]
    W <--> S[Server]
    W -->|paints| C[Canvas]
```

_Figure: Painting and data leave the main thread, but input, focus, and the
accessible copy stay there._

Step 5 is required, because what is drawn on a canvas does not reach assistive
technology. The HTML standard requires content with essentially the same
function[^html].

- **Good at:** many cells and fast-changing values, with one paint instead of
  thousands of element updates, off the main thread.
- **Costs:** you rebuild text clipping, selection highlights, hover, pinned
  areas,
  [right-to-left text](../accessibility-and-languages/internationalization.md#right-to-left),
  and sharp drawing on dense screens. Find in page sees only the hidden copy.
  You keep two representations in step, and the hidden one brings elements back.
- **Breaks when:** cells contain rich controls such as menus and pickers, since
  each needs an element laid over the picture. The drawing can also trail the
  scrollbar while messages cross to the worker.

## Comparison

| Requirement                    | 1. Table, server pages | 2. Virtualized DOM grid      | 3. Canvas and worker          |
| ------------------------------ | ---------------------- | ---------------------------- | ----------------------------- |
| Scroll through 1,000,000 rows  | 10,000 pages           | Yes, scaled scrollbar        | Yes, scaled scrollbar         |
| Elements for cells             | 5,000 per page         | About 360 on a laptop        | Hidden copy only              |
| Key press within 100 ms        | Easy                   | Yes if rendering stays small | Yes, but two places to update |
| Sort and filter within 2 s     | Server's job           | Server's job                 | Server's job                  |
| Block select, copy, paste      | Within one page        | You build it                 | You build it                  |
| Screen reader and find in page | Built in               | Partly rebuilt               | Rebuilt as a second grid      |
| Thousands of live cells        | No                     | Strains                      | Yes                           |
| Code to own                    | Little                 | Much                         | Very much                     |

## Recommendation

**Pick Solution 2.** The deciding requirement is spreadsheet-like work over a
large table with accessible, editable cells. Solution 1 cannot do the block
work. Solution 3 pays for drawing speed that 360 cells do not need, and pays
again to make the picture accessible.

**Choose differently when:**

- **People mostly read, and edit one record at a time.** Take Solution 1, even
  with a million rows, and give them good filters.
- **Thousands of cells are visible and change every second,** as on a trading
  desk, and measurements show Solution 2 missing frames. Take Solution 3.

### Selection as rules

"Select all" on 412,380 rows must not download 412,380 IDs. Store the rule
instead. Because positions in a view never move, ranges of positions can
describe it:

```ts
type Range = [from: number, to: number]; // positions in the view, both included
type Selection = { viewId: string; all: boolean; flipped: Range[] };

const isSelected = (s: Selection, at: number) =>
  s.all !== s.flipped.some(([from, to]) => at >= from && at <= to);

function setRange(s: Selection, [a, b]: Range, on: boolean): Selection {
  const rest = s.flipped.flatMap(([c, d]) => {
    const kept: Range[] = [];
    if (c < a) kept.push([c, Math.min(d, a - 1)]);
    if (d > b) kept.push([Math.max(c, b + 1), d]);
    return kept;
  });
  return { ...s, flipped: on === s.all ? rest : [...rest, [a, b]] };
}
```

`flipped` lists the exceptions to `all`[^script]. Ana selects all 412,380 rows
and then unticks 8,200 to 8,299. The state is `all: true` with one flipped
range, `[8200, 8299]`, and it stands for 412,280 rows. Even a range over rows
that were never loaded is two numbers, though many single clicks make a longer
list. A new sort starts a new view, so clear the selection and say so. A block
of cells is one row range plus a list of column IDs.

A bulk action sends the selection to the server, which runs it as a background
job. It carries no row versions, so the job skips rows changed since the view
was made and lists them. It also carries a request ID, so a retry cannot run it
twice. Ask for confirmation with the row count, because this design has no undo
for bulk actions.

### Editing, paste, and copy

Check type and format in the browser when the user leaves the input, and keep
the typed text if the check fails. Say what is wrong in words next to the cell,
and link the message to the input. The server still checks everything.

Each unsaved edit keeps the new value, the old value, and the row version. On a
`412`, fetch the row and compare that cell:

- It still holds the old value, so someone changed **other columns**. Send the
  edit again with the new version.
- It holds your new value. Either an earlier save worked and its answer was
  lost, or somebody else made the same change[^rfc9110]. Mark the edit saved.
- It holds anything else. Show both values and let the user choose.

This is
[compare-and-set](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set),
done per row. Send one save per row at a time, and give the next one the version
from the last answer. Otherwise your second edit conflicts with your first.

**Two people.** Ana and Ben both see row 7 at version 7. Ben changes its status,
which makes version 8, and Ana then edits the note. She gets `412`, but the note
still has its old value, so the grid saves it against version 8. After any save,
update the cached block, and ignore a late block with an older row version.

**Paste.** A `paste` event hands the code the clipboard text. The handler
cancels the default behavior and reads it with
`getData("text/plain")`[^clipboard]. We assume a spreadsheet separates cells
with tabs and rows with new lines. Test with the programs your users have,
including a cell that holds a line break, which a plain split may break apart.
Never insert pasted HTML into the page. Limit a paste to 10,000 cells, a given.

Keep the versions of rows the user has seen, and load the rest to get theirs.
Before sending, check every value and show "612 cells, 3 invalid". Count cells
that are read-only or fall past the last row or column. The batch has an ID, so
a retry applies once. The server answers for each row. Rows that succeed stay
saved, and refused ones join the unsaved map with the reason.

**Undo.** Keep the old values of each edit or paste and the new versions from
the answer. Ctrl+Z sends the old values back under those versions, so a row that
someone changed since is refused and listed, not overwritten.

**Copy.** For loaded rows, handle the `copy` event: write tab-separated text
with `setData` and cancel the default[^clipboard]. A larger selection has to be
fetched, and by then the key press is over. WebKit rejects a clipboard write
made outside a user's gesture. So call `navigator.clipboard.write` during the
key press, and give it a `ClipboardItem` holding a promise of the text[^webkit].
Test this in every browser you support. Above 10,000 rows, offer export.

### Export and formula injection

The server builds the file from the view, the selection, and the visible
columns, then offers a download link. CSV (comma-separated values) is the usual
format. Its rules put quotes around fields that contain commas or line breaks,
and double any quote inside[^rfc4180].

Correct quoting is not enough. A spreadsheet may run a cell that begins with
`=`, `+`, `-`, or `@` as a formula. So a customer who types such text into a
name field can attack whoever opens the export. This is _CSV injection_. OWASP,
a security foundation, also lists tab, line-break, and full-width versions of
these characters. It says no one defense is safe for every program that reads
CSV. Its suggestion for Excel is a tab in front, inside the quotes[^owasp].

```ts
function csvText(value: string): string {
  const safe = /^[=+\-@\t\r\n＝＋－＠]/.test(value) ? `\t${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
```

Apply it to text columns only, so that the number `-5` stays a number. The tab
stays in the data, which matters if a program imports the file[^owasp].

Copied text needs a different rule, because there a tab starts a new cell. So
replace tabs and line breaks inside a value with a space. Then prefix a
formula-like value with a single quote, another OWASP suggestion that Excel can
undo after saving and reopening the file[^owasp]. The quote may show in the
pasted cell.

### Column settings

Save widths, order, hidden, and pinned columns per user on the server, with a
copy in `localStorage` so the first paint does not jump. Store a version number
and column IDs, never positions. When reading, ignore unknown IDs, add new
columns at the end, and fall back to defaults, because old settings
[outlive the code that wrote them](../browser/browser-storage.md#data-written-by-old-code).
Offer resize and reorder commands in a column menu, since dragging needs a
pointer.

### Keyboard and screen readers

Use the _ARIA grid pattern_. ARIA is a set of HTML attributes that describe
widgets to assistive software. In a grid, only **one** element is in the Tab
order, and the arrow keys move between cells[^apg]. This is a
[roving tabindex](../accessibility-and-languages/keyboard-and-focus.md#widgets-with-arrows).

The arrows move one cell. Home and End go to the ends of a row, and with Ctrl to
the ends of the grid. Page Up and Page Down jump by a number of rows that you
choose. Shift with an arrow extends the selection, Shift+Space selects a row,
Ctrl+Space a column, and Ctrl+A everything[^apg].

Enter, F2, or typing a character starts editing, and Escape restores grid
movement[^apg]. In this design, Enter saves and returns focus to the cell, Tab
saves and moves to the next cell, and Escape discards the typed text. An invalid
value keeps the editor open. Header cells take focus too, so that Enter sorts
and a menu button offers resize, hide, and pin. Copy, paste, and undo use the
usual system shortcuts.

Put `aria-multiselectable` on the grid[^aria], `aria-selected` on selected
cells, `aria-readonly` on cells that cannot be edited, and `aria-sort` on the
sorted header[^apg]. Mark a failed cell with `aria-invalid` and link its message
with `aria-describedby`. Placeholder cells must take focus, or a jump to
unloaded rows drops it.

In this design, Ctrl+End reaches the last row of the **view**. The pattern guide
also lets it stop at the last row that exists in the page[^apg], which here
would be a row in the middle. So set the active position first, scroll, render,
and then call `focus()`. Keep the focused row rendered even when it scrolls
away, or focus falls back to the page.

In a grid, screen readers typically pass keys to the page, and the user hears
what takes focus[^apg]. A screen reader can only count the elements that exist,
so state the real numbers. `aria-rowcount` and `aria-colcount` give the totals,
with the header as row 1. `aria-rowindex` and `aria-colindex` give each rendered
item its place[^aria]. After a filter, write "412,380 orders match" into a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
a part of the page whose changes are read aloud. Offer "Search" and "Go to row"
controls, since Ctrl+F sees only the window. The same limit applies to a screen
reader's own reading and search commands. The attributes correct the numbers but
cannot bring unrendered rows within reach, so test with real screen readers.

## Failure modes

- **A save fails after the user scrolled away.** Unnoticed, this can cost the
  user's work. Keep a visible count, "2 edits not saved", with a button that
  jumps to each. Warn before the tab closes.
- **The view expired overnight, or its store restarted.** The next request gets
  `410`. Create a new view and clear the selection with a message, because old
  ranges would now point at different rows. Unsaved edits survive, since they
  are keyed by row ID.

## In an interview

**Say it in one breath:** "The server freezes each sorted, filtered order as a
view. The browser renders only visible cells. Selection is a rule, and every
edit carries a row version."

## Self-check

<details>
<summary>The table has only 2,000 rows. What changes?</summary>

At 1.5 MB the browser can load it once and sort, filter, and select locally. You
still need virtualization or pages for 100,000 cells, and versions for edits.

</details>

<details>
<summary>New orders must appear at the top as they arrive. Is the view still right?</summary>

Inserting them would move every position under the user's eyes and break ranges.
Keep it frozen until the user asks for the new orders. A screen that must be
live anchors the scroll on a row ID and stores the selection as IDs.

</details>

<details>
<summary>A team adds one check in the browser that rejects names starting with "=". Is export now safe?</summary>

No. Data also arrives through imports, other services, and requests that skip
the page. The defense belongs where the file is written. A browser check would
also reject legitimate values without protecting the reader of the file.

</details>

## Related

- [Long Lists and Virtualization](../web-performance/list-virtualization.md) —
  what a window of rows takes away.
- [Keyboard and Focus](../accessibility-and-languages/keyboard-and-focus.md#widgets-with-arrows)
  — the arrow keys and single tab stop of a grid.
- [Web Workers](../browser/web-workers.md) — what moving the data off the main
  thread costs.

## Sources

[^script]:
    This handbook. `scripts/experiments/data-grid.ts`, arithmetic on the givens
    in the text and checks of the two code samples.

[^engines]:
    Mozilla. `gfx/src/nsCoord.h` and `AppUnits.h`, Firefox source. Accessed
    December 2026.
    <https://github.com/mozilla-firefox/firefox/blob/main/gfx/src/nsCoord.h>.
    Chromium. `layout_unit.h`.
    <https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/platform/geometry/layout_unit.h>.
    WebKit. `LayoutUnit.h`.
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/LayoutUnit.h>

[^ceiling]:
    This handbook. `scripts/experiments/list-virtualization.ts`, comments that
    record box heights seen in headless Chrome 159 with a forced device scale
    factor, December 2026.

[^apg]:
    W3C WAI. "Grid (Interactive Tabular Data and Layout Containers) Pattern."
    ARIA Authoring Practices Guide. Accessed December 2026.
    <https://www.w3.org/WAI/ARIA/apg/patterns/grid/>

[^aria]:
    W3C. "Accessible Rich Internet Applications (WAI-ARIA)." Editor's Draft.
    Accessed December 2026. <https://w3c.github.io/aria/>

[^html]:
    WHATWG. "HTML Standard," the canvas element. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/canvas.html#the-canvas-element>

[^sticky]:
    MDN contributors. "position." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/position>

[^offscreen]:
    W3C WebDX. "Offscreen canvas." Web Platform Status. Accessed December 2026.
    <https://webstatus.dev/features/offscreen-canvas>

[^rfc9110]:
    R. Fielding, M. Nottingham, J. Reschke. "HTTP Semantics." RFC 9110, 2022.
    <https://www.rfc-editor.org/rfc/rfc9110>

[^rfc6585]:
    M. Nottingham, R. Fielding. "Additional HTTP Status Codes." RFC 6585, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585>

[^clipboard]:
    MDN contributors. "Element: paste event" and "Element: copy event." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/paste_event>,
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/copy_event>

[^webkit]:
    WebKit. "Async Clipboard API." webkit.org, 2020.
    <https://webkit.org/blog/10855/async-clipboard-api/>

[^rfc4180]:
    Y. Shafranovich. "Common Format and MIME Type for Comma-Separated Values
    (CSV) Files." RFC 4180, 2005. <https://www.rfc-editor.org/rfc/rfc4180>

[^owasp]:
    OWASP. "CSV Injection." Accessed December 2026.
    <https://owasp.org/www-community/attacks/CSV_Injection>
