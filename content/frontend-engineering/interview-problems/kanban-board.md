---
title: Design a Kanban Board
summary:
  A board of cards that several people move at once. The answer turns on storing
  order so one move writes one card, and on whether edits must work offline.
type: problem
status: reviewed
tags: [frontend, concurrency, state-management, accessibility]
last-verified: 2026-12-30
requires:
  - ../components-and-state/optimistic-updates.md
  - ../accessibility-and-languages/keyboard-and-focus.md
---

# Design a Kanban Board

## TL;DR

- Give each card a **position key**, a string that sorts between its two
  neighbors, so that one move changes one card.
- The browser shows the move at once. It sends the server an **intent** ("put
  this card after that one"), and the server picks the key and tells everyone.
- The deciding requirement is that several people see each other's moves within
  a second, while working offline is not required.
- You pay for a pending layer, a live connection, and care during a drag. If
  people must work for hours offline, a local-first design wins instead.

## The problem

"Design a board like the ones teams use to track work. It has columns such as
_To do_, _Doing_ and _Done_, each holding cards. People drag cards to reorder
them or to move them between columns, and several people use the board at once."

A _kanban board_ is that screen. The hard parts are keeping an order cheaply,
reacting at once although the server can refuse, surviving changes by others
while you hold a card, and helping people who cannot drag.

## Requirements

**It must** let a member move a card within and between columns by mouse, finger
or keyboard, and also without dragging. They see others' moves without
reloading, can filter and still move cards, and can undo their last move. A
failed move is reported, and the card returns to where the server has it.

**How well.** These are givens of the exercise:

- Your own move appears within 100 milliseconds.
- Other people's moves appear within one second.
- A board has 6 columns, up to 2,000 cards, and up to 500 cards in one column.
- Up to 20 people look at one board at once. In a planning meeting each moves a
  card every 30 seconds.
- Some users are _viewers_, who may look but not move.

**Out of scope:** editing card text, attachments, notifications, and creating
boards.

**Assumptions.** Teams use the board at work, mostly online, so a change needs a
connection. This decides the recommendation. A column has one order, shared by
everyone.

## Estimates

**Moves.** 20 people, one move each per 30 seconds, is 0.67 moves a second on
one board. _Decides:_ the server can handle the moves of one board one at a
time.

**Changes during a drag.** Say a drag takes 2 seconds. The other 19 people make
19 × 2 ÷ 30 = about 1.3 moves in that time. _Decides:_ the board changing under
your finger is normal in a busy meeting, so the design must handle it.

**Board size.** At 500 bytes a card, 2,000 cards are 1 MB. If all 20 people
fetched the whole board every 10 seconds, that is 2 MB a second for one board.
Sending only the changes, at 200 bytes each to 20 people, is 0.67 × 20 × 200 =
about 2.7 KB a second. _Decides:_ after the first load, send changes.

**One column.** At about 20 page elements a card, 500 cards are 10,000 elements.
_Decides:_ long columns need attention. The script
`scripts/experiments/kanban-board.ts` checks the numbers on this page.

### How the order is stored

**Why not numbers.** With positions 1, 2, 3, a move to the top renumbers every
card. In a column of 500, one drag from bottom to top writes 500 rows. Gaps
(1024, 2048) only delay this, since 10 inserts at one spot leave no whole number
free there. JavaScript's ordinary numbers (64-bit floating point) allow 52
halvings between 1 and 2.

**Position keys.** Store a string instead, and sort cards by comparing strings.
You can always make another string between two, if no key ends with the smallest
character. This is called _fractional indexing_, because each key reads like the
digits after a decimal point. Figma, a design tool, described ordering its
layers with such strings, so that precision never runs out[^figma-order]. All
three solutions use it, with the digits `0-9`, `A-Z`, `a-z` in that order.

```ts
const D = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

// A key between a and b. "" means the start, undefined means the end.
function between(a = "", b?: string): string {
  if (b !== undefined && a >= b) throw new Error("no room");
  let out = "";
  for (let i = 0; ; i++) {
    const lo = D.indexOf(a[i] ?? "0");
    const hi = b === undefined ? D.length : D.indexOf(b[i] ?? "0");
    if (hi - lo > 1) return out + D[(lo + hi) >> 1];
    out += D[lo];
    if (hi > lo) b = undefined; // now below b, so only a limits the rest
  }
}
```

**Worked example.** A column holds cards A, B and C with keys `V`, `k` and `s`.
You drag C between A and B. The new key is `between("V", "k")`, which is `c`.
The keys now sort as A `V`, C `c`, B `k`. Only C's row changed.

Compare keys character code by character code. JavaScript's `<` does that, but
`localeCompare` follows language rules that treat capitals differently, so it
gives a wrong order[^fracindex]. In PostgreSQL, give the column the `"C"`
collation (the rule for comparing text), which sorts by byte
value[^pg-collation].

**Keys grow.** Each move into the same gap halves it, so the key gets longer.
With the function above, the script gives:

| Moves | Always into the same gap | Always to the end |
| ----- | ------------------------ | ----------------- |
| 10    | 3 characters             | 2 characters      |
| 100   | 21 characters            | 17 characters     |
| 1,000 | 201 characters           | 167 characters    |

Adding at the end is a common case, and plain halving handles it badly.
Libraries such as `fractional-indexing` add a counting part to the key for
appends and prepends[^fracindex], so use one in real code. With `between()`,
adding at the start grows as fast as the same-gap column of the table.

**Rebalancing** gives a whole column new, short, evenly spread keys in one
transaction (writes that all happen or none), under the same lock as moves. Jira
Data Center, an issue tracker, ranks issues with strings. It schedules a
rebalance at 128 characters and starts one at once at 160[^lexorank]. In the
same-gap column above, 128 characters takes 634 moves, so this exception to "one
row" is rare.

## Three solutions

In all three, a **server** checks requests and writes a **database** with one
row per card: ID, board, column, position key. The **client** is the page in the
browser. **The server checks permission on every move**, because anyone can send
a request by hand, so hiding a button protects nothing[^owasp].

### Solution 1 — A move menu and a refetch

Each card has a **Move** button that opens a menu: _Move to Doing_, _Move up_,
_Move down_, _Move to top_. There is no dragging.

**Moving a card:**

1. You open the menu and choose _Move to Doing_.
2. The client sends the intent: card ID, target column, and the ID of the card
   to place it after (or "top").
3. The server checks that you may move cards, reads the two neighbor keys, makes
   a key between them, and writes one row.
4. The client disables the menu, shows "Moving", and then _refetches_, which
   means it asks for the whole board again.
5. It puts focus back on the moved card's button and announces the result.

The intent names a neighbor, not a key or an index, because "after card 17"
keeps its meaning when somebody else inserts a card. All three solutions do
this. Other people's moves arrive at the next
[refetch](../components-and-state/server-state.md#refreshing), on a timer or
when you return to the tab.

Each menu entry is a real button.
[WCAG 2.2](../accessibility-and-languages/testing-accessibility.md#what-the-standard-asks),
the web accessibility standard, asks at level AA that anything done by dragging
can also be done with single clicks or taps. The exception is dragging that is
essential, which moving a card is not. One of its examples is a task board with
card menus[^wcag]. Atlassian, which publishes a drag-and-drop library,
recommends buttons and menus over arrow keys[^atlassian-a11y].

- **Good at:** being accessible with little code. The screen never guesses, so
  there is nothing to undo, although it can be out of date. It needs no live
  connection.
- **Costs:** every move waits for a round trip, and the refetch sends 1 MB for
  the largest board. Moving a card far takes several clicks.
- **Breaks when:** people expect to drag, or the board is busy. It misses the
  100 ms and one second targets.

### Solution 2 — Optimistic dragging with server order and live updates

Now you can drag, the screen changes at once, and the server pushes other
people's moves. The server still decides the order.

```mermaid
sequenceDiagram
    accTitle: An optimistic move with live updates
    accDescr: Ana's screen shows her move before the server answers. The server stores it under the next board number and sends the change to Ana and Ben.
    participant A as Ana's screen
    participant S as Server
    participant B as Ben's screen
    A->>A: show card moved
    A->>S: intent, move ID
    S->>S: check, pick key, number 42
    S-->>A: accepted
    S-->>B: change 42
    S-->>A: change 42
    B->>B: apply change
```

_Figure: Ana sees her move before the server does. Everyone converges on the
server's numbered changes._

#### State and API

The client keeps the _confirmed_ board, the server's last word, and its own
_pending_ moves.

```ts
type Move = {
  moveId: string; // random, and the same on every retry
  cardId: string;
  from: string; // the column you took the card from
  to: string;
  after: string | null; // the card above the drop, null for the top
};
type Columns = Record<string, string[]>; // card IDs in each column, in order
// The screen shows pending.reduce(apply, confirmed).
function apply(columns: Columns, m: Move): Columns {
  const next: Columns = {};
  for (const [name, ids] of Object.entries(columns))
    next[name] = ids.filter(id => id !== m.cardId);
  const to = next[m.to]!;
  const at = m.after === null ? 0 : to.indexOf(m.after) + 1 || to.length;
  to.splice(at, 0, m.cardId); // a missing neighbor means the end
  return next;
}
```

The client needs these from the server: the whole board with its change number
and your rights. It also needs a request that takes a `Move`, a live channel of
numbered changes with their move IDs, and the changes after a given number.

**Moving a card:**

1. You drop the card. The client adds the move to the pending list and redraws,
   which is
   [rebasing on the truth](../components-and-state/optimistic-updates.md#rebasing-on-the-truth).
2. It sends the `Move`. Your moves go one at a time, in order, because a later
   one may name a card that an earlier one is still moving.
3. The server locks the board's row in a transaction, so one board's moves run
   one at a time. A repeated move ID gets the earlier answer, which makes a
   retry
   [safe](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).
   This check comes first, or a retry would fail the source column check.
4. It checks your rights, the source column, and that the cards belong to this
   board. It picks a key and writes the card, the move ID and a numbered change.
   They commit together, so a crash cannot keep one without the others.
5. It answers you and sends the change to everyone watching, over a
   [WebSocket or server-sent events](../../system-design/networking-and-security/realtime-delivery.md#polling-long-polling-and-push).
6. The client applies the change to its confirmed board. It drops the pending
   move only when the change with that move ID arrives, so the card does not
   jump back after a bare "accepted". A gap in the numbers means a missed
   change, so it
   [catches up](../../system-design/networking-and-security/realtime-delivery.md#reconnecting-and-catching-up).

In the figure, Ana's confirmed board is at change 41 when `accepted` arrives. It
still has her card in the old column, and only the pending move draws it in the
new one. If her client dropped the pending move now, the card would jump back
until change 42 came.

#### When the move fails

The server says no, or the request times out. On a timeout, first retry with the
same move ID, because you do not know whether the write happened. If retries
fail too, keep the card marked "not saved". On a refusal, remove the pending
move, so the card returns to where the server has it. Say why on screen and in a
live region (text that screen readers read when it changes). An example is
"Could not move _Fix login bug_. Sam already moved it to Done." Do not restore a
saved copy of the board, because that
[erases other changes](../components-and-state/optimistic-updates.md#several-changes-in-flight).

#### Two people, one card

Ana moves a card to _Done_ while Ben, who has not seen that yet, moves it to
_Doing_. Columns carry meaning, so silently overwriting Ana's "done" is a bad
surprise. The source column in Ben's intent catches this. The card is no longer
in _To do_, so the server refuses. This is a
[compare-and-set](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set)
on the column only, so an edit of the title does not cause a false refusal.

Reorders inside one column are cheap to redo, so there the last one wins. If the
neighbor you named has left the column, the server puts your card at the end and
says so.

#### Updates during a drag

A change can arrive while you hold a card, and redrawing then would slide the
targets away. You aim at the gap below card 17, and Sam moves a card from
another column to the top of yours. Everything slides down by one, and you drop
above card 17 instead. So apply it to the data, but **freeze the drawn order
until the drop**. The drop names a neighbor ID, so it still means the right
thing. If your card was moved or deleted, cancel the drag and say why.

#### Dragging with a pointer or a finger

Use [pointer events](../browser/dom-events.md#pointer-mouse-and-touch), one
event family for mouse, pen and finger. Put a **drag handle** (a real button) on
each card:

- On `pointerdown`, remember the start. Begin the drag only after a few pixels
  of movement, so that a click still opens the menu.
- Call `setPointerCapture`, so that later events keep coming to the handle even
  when the pointer leaves it[^pointer].
- Set `touch-action: none` on the handle only. It tells the browser not to treat
  a touch there as scrolling, while the rest of the card still scrolls the
  column[^pointer].
- Events now all go to the handle, so find the drop target with
  `document.elementFromPoint(x, y)`, which returns the topmost element at a
  point. Give the floating copy of the card `pointer-events: none`, or it finds
  itself[^efp].
- Show a line where the card will land. Escape cancels, and so does
  `pointercancel`, which the browser sends when it takes the pointer
  away[^pointer].
- A `click` can still follow a drag on the captured handle[^pointer]. Ignore it,
  or the menu opens after every drop.

**Scrolling while dragging.** Do not count on the browser to scroll. While the
pointer is near the edge of a column or of the board, scroll it a few pixels on
each animation frame. Find the drop target again after each step, because the
cards moved even if your finger did not.

#### Dragging with a keyboard

The handle is a button. Click it, or press Enter or Space, and it opens the
Solution 1 menu, which is the main keyboard path. The menu can also offer **Move
with arrow keys**, where up and down change the card's place and left and right
change its column. Enter drops it, and Escape puts it back.

The library `@dnd-kit/core`, whose documentation is marked "Legacy" as of
December 2026, turns on a variant of this by default[^dndkit]. Space or Enter
picks up and drops, arrows move, and Escape cancels. Screen readers may use the
arrow keys for reading. Atlassian notes that users of the JAWS screen reader
must switch modes[^atlassian-a11y]. So keep the menu even if you build this.

Screen reader users cannot see the card travel. Write each step into a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
an element whose changes are read aloud. Use names and positions: "Fix login
bug, Doing, position 3 of 12." After the drop, return
[focus](../accessibility-and-languages/keyboard-and-focus.md#widgets-with-arrows)
to the card's handle[^atlassian-a11y]. Restore it too when a redraw moves the
focused card. Do not announce every move by other people, because a busy meeting
makes about 40 a minute. Announce the ones that touch the card you hold or have
focused.

#### Long columns

Start with `content-visibility: auto`, which
[skips drawing off-screen cards](../web-performance/list-virtualization.md#let-the-browser-skip-work)
but keeps them findable and focusable. As of December 2026 it works in all three
major engines, since Safari 26 in September 2025[^cv]. If that is not enough,
_virtualize_ the column, which means creating only the cards near the screen.
Then
[keyboard users and find-in-page suffer](../web-performance/list-virtualization.md#what-virtualization-breaks).
It also adds one trap: keep the dragged card's element alive when it scrolls out
of view, because removing it ends the pointer capture[^pointer].

#### Filters

A filter hides cards but changes no data. So a drop between two visible cards
needs a rule, because hidden cards may sit between them. Place the card
**directly after the visible card above it**, or at the top of the column if
there is none. If the column holds A, B, C and the filter hides B, dropping card
X between A and C gives A, X, B, C. A move can make a card stop matching the
filter. Keep it on screen until the filter changes, so that it does not seem to
vanish.

#### Undo and permissions

For undo, keep the old column and the card that was above. Undo sends them as a
new move whose source is the column _your_ move put the card in. If somebody has
since moved it to another column, the server refuses. A reorder inside that
column does not block the undo, so the undo can override it. Figma's team called
undo among several people "inherently confusing"[^figma-multi].

A viewer gets no drag handles and no move menu. Rights can change while the tab
is open, so handle a refusal like any other. See
[where to enforce](../../system-design/networking-and-security/authentication-and-authorization.md#where-to-enforce).

- **Good at:** feeling instant while the server keeps one order and one place
  for permission checks.
- **Costs:** a pending layer, a live connection to keep and repair, and the drag
  rules above.
- **Breaks when:** the network is gone for long. Pending moves pile up, and
  after an hour many are refused or make no sense. One lock per board also
  limits its speed. If a move holds the lock for 10 ms, the board still takes
  100 moves a second, far above 0.67.

### Solution 3 — A local-first board

[_Local-first_](../rendering-and-architecture/offline-first.md#local-data-as-the-source)
software treats the copy on your device as the primary one, and servers hold
secondary copies[^localfirst]. The board is read from and written to a database
inside the browser, such as
[IndexedDB](../browser/browser-storage.md#indexeddb). A sync engine sends your
changes when it can.

**Moving a card:**

1. The client computes the position key itself, from its local neighbors.
2. It writes the card locally, and the screen redraws from the local database.
   There is nothing to wait for.
3. It records the change. When online, it sends all recorded changes to the
   server, which passes them to other devices.
4. Each device merges what it receives with a rule that gives the same result
   everywhere.

```mermaid
flowchart TD
    accTitle: A local-first board syncing through a server
    accDescr: Each device reads and writes its own local database. A sync engine exchanges changes with a server, which relays them to other devices.
    A[Board on device A] <--> L[(Local database A)]
    L <-->|changes, when online| R[Sync server]
    R <--> M[(Local database B)]
    M <--> B[Board on device B]
```

_Figure: The screen never waits for the network, and conflicts are found after
the fact._

Three problems appear that the server used to solve.

- **One card, two moves.** A move built as "delete, then insert" duplicates the
  card when two devices do it. Martin Kleppmann showed this for _list CRDTs_,
  data types that let copies merge without a referee. His fix is to keep each
  card's position as one value where the last write wins[^move]. Column and key
  must be that _one_ value, or a merge can take the column from one move and the
  key from another. Ana's device writes _Done_ with key `V`, and Ben's writes
  _Doing_ with key `k`. Merged separately, the card could end in _Done_ at `k`,
  a place that nobody chose. Figma stores parent and position together for this
  reason[^figma-multi].
- **Two cards, one key.** Two offline devices can insert into the same gap and
  make the same key. Nothing fits between two equal keys[^figma-order]. Sort by
  key and then by card ID, and give one of them a new key when you next insert
  there.
- **Rules that arrive late.** A viewer who was demoted on Monday can still move
  cards offline on Tuesday. The server refuses at sync time, and the client must
  take those moves back.

"Last" also needs a definition, because device clocks disagree. See
[last writer wins](../../system-design/distributed-coordination/conflict-resolution.md#last-writer-wins).

The menu and keyboard paths of Solution 2 work here too, on the local data. A
merge can move a card long after you placed it, with no refusal to announce, so
the board has to report such changes itself.

- **Good at:** instant moves and hours of offline or server-less work.
- **Costs:** change history that must be kept for devices still away, which
  researchers at Ink & Switch reported in 2019 as a performance problem in one
  prototype[^localfirst]. Also a sync engine, local storage the browser
  [may delete](../browser/browser-storage.md#quotas-and-eviction), and merge
  rules you must explain to users. Rebalancing is harder, because offline
  devices still hold moves made against the old keys.
- **Breaks when:** the product needs the server to refuse a move before anyone
  sees it, for example a limit of three cards in _Doing_.

## Comparison

| Requirement                 | 1. Menu and refetch | 2. Optimistic and live    | 3. Local-first               |
| --------------------------- | ------------------- | ------------------------- | ---------------------------- |
| Own move within 100 ms      | No                  | Yes                       | Yes                          |
| Others' moves within 1 s    | No                  | Yes                       | Yes, while online            |
| Drag with pointer or finger | No                  | Yes                       | Yes                          |
| Keyboard and screen reader  | Menu                | Menu, optional arrow keys | Same as 2                    |
| Works offline               | No                  | No                        | Yes                          |
| Permission checked          | Before any display  | Before others see it      | At sync, after local display |
| Two moves of one card       | Last wins           | Refused if column changed | Merge rule picks one         |
| Code you own                | Little              | Pending layer and channel | A sync system                |

## Recommendation

**Pick Solution 2.** The requirement that decides it is that teammates see each
other's moves within a second, and offline work is not asked for. A server that
orders all moves gives one truth and one place to check permissions. Build the
menu from Solution 1 first, since you need it anyway and it works before any
dragging does.

**Choose Solution 1** for a small internal tool where the board changes a few
times a day. **Choose Solution 3** if people must reorganize boards where there
is no signal.

## Failure modes

- **The live connection drops.** The board looks fine but is old, so people plan
  from it without knowing. Show "Reconnecting", and catch up from the last
  change number. Refetch the board if the gap is too large.
- **Keys reach the length limit.** Rebalance the column and send it as one
  change. Pending moves still work, because they name cards.

## In an interview

**Open with** these questions. How many people edit a board at once? Must it
work offline? Are there rules on moves, such as limits or approvals? How large
does a column get?

**Say it in one breath:** "Each card has a string position key, so a move writes
one card. The client says 'put it after that card' and shows it at once. The
server orders moves and pushes them to everyone. A menu always backs up
dragging."

**Expect these follow-ups:**

- Two people drop onto the same spot. What happens? The server handles them one
  at a time, so the second gets a key next to the first.
- The reply to a move is lost. What happens? The client retries with the same
  move ID, and the server returns its earlier answer.

## Self-check

<details>
<summary>The product adds "at most three cards in Doing". What changes?</summary>

The server must check it inside the same lock as the move, or two people can
each add the third card. A local-first board can only repair it after sync.

</details>

<details>
<summary>Why does the client send "after card 17" and not a position key?</summary>

The client's neighbors may be out of date, and its key could collide with a
newer one. The server reads the current neighbors and picks the key. The intent
also survives a rebalance, which changes every key but no card ID.

</details>

<details>
<summary>A user filters to their own cards and drags one to the top. Where does it land?</summary>

At the top of the whole column, ahead of hidden cards, because no visible card
is above it. That is a product choice, so state it.

</details>

## Related

- [Optimistic Updates](../components-and-state/optimistic-updates.md) — the
  pending layer that shows a move at once.
- [Keyboard and Focus](../accessibility-and-languages/keyboard-and-focus.md) —
  focus after a move and arrow key widgets.
- [Conflicts and CRDTs](../../system-design/distributed-coordination/conflict-resolution.md)
  — merge rules for the local-first design.

## Sources

[^figma-order]:
    Evan Wallace. "Realtime Editing of Ordered Sequences." Figma blog, 2017.
    <https://www.figma.com/blog/realtime-editing-of-ordered-sequences/>

[^figma-multi]:
    Evan Wallace. "How Figma's multiplayer technology works." Figma blog, 2019.
    <https://www.figma.com/blog/how-figmas-multiplayer-technology-works/>

[^fracindex]:
    Rocicorp. "Fractional Indexing." README of the `fractional-indexing`
    library. Accessed December 2026.
    <https://github.com/rocicorp/fractional-indexing>

[^pg-collation]:
    PostgreSQL Global Development Group. "Collation Support." PostgreSQL
    documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/current/collation.html>

[^lexorank]:
    Atlassian. "Troubleshooting LexoRank System Issues." Jira Data Center
    knowledge base, updated 2025.
    <https://support.atlassian.com/jira/kb/troubleshooting-lexorank-system-issues/>

[^wcag]:
    W3C. "Understanding Success Criterion 2.5.7: Dragging Movements." WCAG 2.2
    Understanding documents. Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html>

[^atlassian-a11y]:
    Atlassian. "Accessibility guidelines." Pragmatic drag and drop
    documentation. Accessed December 2026.
    <https://atlassian.design/components/pragmatic-drag-and-drop/accessibility-guidelines>

[^dndkit]:
    dnd kit. "Accessibility." Legacy documentation for `@dnd-kit/core`. Accessed
    December 2026. <https://docs.dndkit.com/guides/accessibility>

[^pointer]:
    W3C. "Pointer Events Level 3." W3C Recommendation, 30 June 2026.
    <https://www.w3.org/TR/pointerevents3/>

[^efp]:
    MDN. "Document: elementFromPoint() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Document/elementFromPoint>

[^cv]:
    web-platform-dx. "content-visibility." Web Platform Status. Accessed
    December 2026. <https://webstatus.dev/features/content-visibility>

[^owasp]:
    OWASP. "Authorization Cheat Sheet." OWASP Cheat Sheet Series. Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html>

[^move]:
    Martin Kleppmann. "Moving Elements in List CRDTs." PaPoC, 2020.
    <https://martin.kleppmann.com/papers/list-move-papoc20.pdf>

[^localfirst]:
    Martin Kleppmann, Adam Wiggins, Peter van Hardenberg, Mark McGranaghan.
    "Local-first software: You own your data, in spite of the cloud." Ink &
    Switch, 2019. <https://www.inkandswitch.com/essay/local-first/>
