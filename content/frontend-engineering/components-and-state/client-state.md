---
title: Client State
summary:
  What only the interface knows, where to keep it, and how to shape it so that a
  screen cannot contradict itself.
type: concept
status: reviewed
tags: [frontend, state-management, code-design]
last-verified: 2026-12-30
aliases: [UI state management, state management]
terms:
  Derived state: "#one-fact-one-place"
  Lifting state up: "#how-far-to-lift-it"
  URL state: "#state-in-the-url"
  Store (UI state): "#shared-stores"
  Finite state machine: "#impossible-states"
requires:
  - ./component-design.md
---

# Client State

## TL;DR

- _Client state_ is what only the interface knows, such as an open menu or a
  half-typed note. Data from your server is a copy, and follows different rules.
- Store each fact once and calculate the rest. Keep it as close to where it is
  used as you can, and move it up only when a second reader appears.
- The address bar is a good home for filters and pages, because people can share
  and reload it. It is a bad home for secrets and large values.
- Three booleans make eight screens, even if you meant four. A _state machine_
  lists the states and the moves between them, so the other four cannot happen.
- Saved state outlives the code that wrote it, so give it a version number.

## Why it matters

A user opens a list of orders and presses "Refresh". The request fails, and the
page shows an error message above yesterday's rows. Or a spinner turns forever
beside a finished list. No line of code asked for either screen. They come from
several variables that were each updated correctly on most paths, and not on all
of them.

This is the usual way interface code goes wrong. A screen is a function of the
values behind it, so two values that disagree make a screen that disagrees with
itself. React's documentation gives the same advice for this reason: structure
state so that its pieces cannot contradict each other[^structure].

Showing old rows under an error can be a good design. The bug is a screen that
nobody chose.

The other cost is placement: a value can sit too low to reach its readers, or so
high that unrelated parts depend on it.

## How it works

_State_ is a value that can change while the page is open and that the screen
depends on. Before you decide where it goes, ask who owns the truth.

| Kind            | Examples                              | Who is right when they differ |
| --------------- | ------------------------------------- | ----------------------------- |
| Interface state | Open panel, selected tab, unsent text | The page                      |
| Server copy     | Order list, user profile, stock count | The server                    |
| Derived value   | Total price, count of selected rows   | The values it comes from      |

The second row is [server state](./server-state.md#a-copy-that-goes-stale).
Somebody else can change it at any moment, so it needs refetching, caching and
expiry. The next entry covers it. The rest of this one is about what the page
itself owns.

### One fact, one place

Suppose a cart keeps `items` and also keeps `total`. It holds two mugs at 8
each, so `total` is 16. Every code path that changes an item now has to change
the total too. The "+" button forgets, and the screen shows three mugs for 16
instead of 24. A value you can calculate from other state is _derived state_.
Calculate it instead of storing it[^structure].

```ts
type Item = { id: string; price: number; qty: number };
type Cart = { items: Item[]; selectedId: string | null };

const total = (cart: Cart) =>
  cart.items.reduce((sum, item) => sum + item.price * item.qty, 0);

const selected = (cart: Cart) =>
  cart.items.find(item => item.id === cart.selectedId);
```

The second function shows a quieter form of the same rule. The cart stores the
_identifier_ of the selected item, not a copy of the item. A copy would keep the
old quantity after the list changed[^structure].

Calculating on every read costs time. When the calculation is slow, you cache
the result and recalculate it only when an input changes, which is called
_memoization_. The cache is still derived, because nobody writes to it by hand.

### How far to lift it

Start by keeping a value inside the one component that uses it. This is
_colocation_, and it means that deleting the component deletes its state too.

When two siblings need the same value, move it to their closest shared parent
and pass it down, along with a function that changes it. This is _lifting state
up_, and it gives the value a single owner[^share]. The two children become
[controlled](./component-design.md#who-owns-the-state): the parent decides what
they show.

Lift only as far as the closest shared parent. Higher than that, components that
never read the value have to
[pass it through](./component-design.md#passing-data-past-the-middle), and in
some frameworks they also
[render again](./ui-reactivity.md#batching-and-scheduling) when it changes.

### State in the URL

A value held in memory is gone after a reload, and a colleague cannot open it
from a link. The address of the page fixes both. _URL state_ is state kept in
the address, usually in the query string after the `?`.

```ts
type Sort = "date" | "total";

function readView(url: URL) {
  const page = Number(url.searchParams.get("page") ?? 1);
  const sort: Sort =
    url.searchParams.get("sort") === "total" ? "total" : "date";
  return { sort, page: Number.isInteger(page) && page > 0 ? page : 1 };
}
```

Anyone can edit an address, so read it as untrusted input and fall back to a
default, as the code does. When you write it, you choose between two calls.
`pushState` adds a history entry, so the Back button returns to the previous
view[^pushstate]. The browser does not reload the page then. It fires a
`popstate` event, and your code reads the address again[^pushstate].
`replaceState` overwrites the current entry. A reasonable rule is to push when
the user would call it a new page, and to replace while they type in a search
box. [Client-side routing](./client-side-routing.md#the-history-stack) explains
the history stack.

The address has limits of its own. It holds only text, so you turn numbers and
lists into strings and parse them back. It is also public, because servers,
proxies and browsers log or display it, and people share it. The HTTP
specification calls it unwise to put sensitive data there, and recommends that
every sender and recipient support at least 8000 bytes[^rfc9110]. Do not count
on more along the whole path. Finally, MDN documents that `pushState` can throw
if you call it too often[^pushstate].

### Shared stores

Sometimes distant parts of a page need one value: a cart badge in the header and
an "Add" button deep in a product list. Lifting would put the cart at the top
and thread it through everything between. A _store_ is an object outside the
component tree that holds state, lets parts change it, and tells subscribers
when it did.

A subscriber rarely wants the whole state. A _selector_ is a function that picks
the part it needs, such as the number of items in the cart. In React-Redux, a
store change renders a component again only when its selector returns a
different value, compared with `===` by default[^reactredux]. A selector that
builds a new array on every call then looks different after every change to the
store, even when its items stayed the same.

Libraries differ mainly in how you make a change and how they find the readers.
The versions are the current ones as of December 2026[^versions].

| Mechanism | How you change state                                                                                        | How readers are chosen                               | Example         |
| --------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------- |
| Reducer   | Send an _action_, a plain description. A pure function returns a new state and leaves the old one untouched | Selectors compare their results                      | Redux 5[^redux] |
| Atoms     | Write to one small independent piece. Other atoms are calculated from it                                    | Each reader subscribes to the atoms it reads[^jotai] | Jotai 3         |
| Proxy     | Assign to the object as usual. A wrapper intercepts reads and writes                                        | Reads are recorded per property[^vue]                | Vue 3.5         |

A reducer gives you one list of everything that can happen, which makes changes
easy to log and replay, at the price of more code. Atoms split the state from
the bottom up, so a reader depends only on the pieces it asked for. A
[proxy](./ui-reactivity.md#track-what-was-read) needs the least ceremony, but
reading a number or string that you copied into a local variable is not
tracked[^vue].

One more hazard comes from
[rendering that can pause](./ui-reactivity.md#batching-and-scheduling). If an
outside store changes during a pause, components rendered before it use the old
value and components rendered after it use the new one. The badge in the header
says 3 items, and the cart below it lists 4. React's working group calls this
_tearing_: one screen with two values for the same data[^tearing]. It needs a
renderer that yields midway, so plain synchronous rendering does not have the
problem.

React's `useSyncExternalStore` hook lets a store library prevent it. Before
React applies an update that could pause, it reads the store again. If the value
changed, React renders the update again without pausing[^syncstore]. You pay
with a render that cannot be interrupted, so a library may leave the choice to
you. Jotai 3 has a separate hook that avoids tearing and gives up pausable
rendering[^jotai].

### Impossible states

Back to the loader. A first version often keeps three booleans:

```ts
let isLoading = false;
let hasData = false;
let hasError = false;

const onLoad = () => void (isLoading = true);
const onData = () => void ((isLoading = false), (hasData = true));
const onError = () => void ((isLoading = false), (hasError = true));
const onCancel = () => void (isLoading = false);
```

Three booleans have 2³ = 8 combinations. This screen has four meaningful ones:
idle, loading, rows, or an error. The other four show two or three panels at
once, and these handlers reach every one of them. Each handler sets what it
cares about and forgets to clear the rest.

A _finite state machine_ is a fixed list of states, one of which is current,
plus a table of which event moves which state where. An event with no entry for
the current state does nothing.

```figure
name: loader-states
alt:
  The same loader built twice, from three booleans and from a state machine. The
  same events go to both, and only the boolean version can show several panels at
  once.
guide:
  - "**The buttons** are events. Both loaders receive every one, in the order you
    press them, including a response that nobody is waiting for."
  - "**Three rows** in each column are the panels of the screen. The word at the
    right says whether that panel is on the page."
  - "**Impossible screen** means two or more panels show at once. The count below
    says how many of the four bad combinations you have found."
  - "Try **Response: data**, then **Response: error**. Then press **Reset**, then
    **Load** and **Cancel**, and send a late response. Watch the machine ignore
    it."
```

_Figure: Booleans let some orders of events pile panels up. The machine ignores
the events that make no sense in its current state._

No strange order is needed to break the booleans. Press **Reset**, **Load**, and
**Response: data**, and both columns show the rows. Press **Load** again, as a
user does with "Refresh", and the booleans show a spinner beside the finished
rows. Now send **Response: error**. The spinner goes, and the error shows
together with the old rows, as in [Why it matters](#why-it-matters). The machine
went from success to loading to failure, with one panel each time.

A _union type_, a type that is exactly one of several shapes, gets you most of
the way at compile time. Data exists only in the state that has it, so "error
with rows" cannot even be written:

```ts
type State =
  | { tag: "idle" }
  | { tag: "loading" }
  | { tag: "success"; rows: string[] }
  | { tag: "failure"; message: string };

type Event =
  | { type: "load" }
  | { type: "data"; rows: string[] }
  | { type: "error"; message: string }
  | { type: "cancel" };

function next(state: State, event: Event): State {
  if (event.type === "load") return { tag: "loading" };
  if (state.tag !== "loading") return state; // late or unexpected
  if (event.type === "data") return { tag: "success", rows: event.rows };
  if (event.type === "error") return { tag: "failure", message: event.message };
  return { tag: "idle" };
}
```

The union restricts which values exist, and the function restricts how you move
between them. Together they are the machine. The compiler checks the union in
your own code, but data from outside still needs a check at run time.

```mermaid
stateDiagram-v2
    accTitle: Loader state machine
    accDescr: Load leads from idle, success or failure to loading. Data leads to success, error leads to failure, and cancel returns to idle.
    [*] --> Idle
    Idle --> Loading: load
    Loading --> Success: data
    Loading --> Failure: error
    Loading --> Idle: cancel
    Success --> Loading: load
    Failure --> Loading: load
```

_Figure: The machine can only follow an arrow, and it is always in exactly one
box._

A flat machine, one with a single list of states, grows badly. Picture an editor
with a connection (4 states), a save status (3) and a view mode (2). One flat
list needs 4 × 3 × 2 = 24 states, although only 4 + 3 + 2 = 9 ideas are
involved. _Statecharts_ are an extended form of state machine. Two of their
additions solve this, and both are part of SCXML, a W3C standard[^scxml].

- **Parallel states** are regions inside one state that are all active at once,
  each with its own current state.
- **Nested states** put states inside a parent. An event the child does not
  handle goes to the parent, so "log out" is written once.

### Surviving a reload

The address keeps what belongs in a link. Preferences and drafts belong in
[browser storage](../browser/browser-storage.md#five-places-to-keep-data).
`localStorage` is the simplest choice: it stores strings, and a write that does
not fit throws `QuotaExceededError`. MDN gives about 5 MiB per origin, which
means per combination of scheme, host and port[^quota].

The catch is time. A user can return months later, and your new code then reads
what your old code wrote. In the example below, the old code saved
`compact: true`. The new code looks for `density` and finds nothing. The user's
choice is lost unless the code can recognize the old shape. So save a version
number beside the data.

```ts
type Prefs = { version: 2; density: "compact" | "roomy" };
const fallback: Prefs = { version: 2, density: "roomy" };

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem("prefs") ?? "null");
    if (saved?.version === 2 && ["compact", "roomy"].includes(saved.density))
      return saved;
    // Version 1 stored a boolean.
    if (saved?.version === 1)
      return { version: 2, density: saved.compact ? "compact" : "roomy" };
  } catch {
    // Storage is blocked or the text is not JSON.
  }
  return fallback;
}
```

Libraries offer the same pair of ideas. In Zustand 5, the `persist` middleware
takes a `version` and a `migrate` function. Without `migrate`, stored state with
a different numeric version is not used and is later overwritten[^zustand].

Save as little as you can. You can calculate derived values again, and server
copies are stale by the next visit.

### Undo as a history of states

If every change produces a new state and leaves the old one alone, undo is a
matter of keeping the old ones. The history has three parts[^undo]:

```ts
type History<S> = { past: S[]; present: S; future: S[] };
```

A change appends `present` to `past`, sets the new `present` and empties
`future`. Undo moves `present` to the front of `future` and takes the last entry
of `past`. Redo is the mirror image.

Follow a title that starts as "Draft". Lena changes it to "Report", so `past`
holds "Draft". She presses Undo, and now "Draft" is present and "Report" waits
in `future`. Then she changes it to "Summary". A new change empties `future`
because the old branch no longer follows from the present[^undo]. So Redo does
nothing, and "Report" is gone for good.

The states can share the objects that did not change, so each step need not copy
all of the data. Still, cap the length of `past`, and leave out what nobody
wants to undo, such as scroll position.

This undoes changes in the page only. After a change reaches the server, you
need a second request that reverses it. That is a different problem from
[rolling back an optimistic update](./optimistic-updates.md#rolling-back).

## Trade-offs

Each home for a value buys something and costs something.

| Home            | Lasts until                  | Can be shared by link | Costs                                 |
| --------------- | ---------------------------- | --------------------- | ------------------------------------- |
| Component       | The component is removed     | No                    | Only that subtree can read it         |
| Shared parent   | The parent is removed        | No                    | Values pass through the middle        |
| Store           | The page is reloaded         | No                    | Indirection, subscriptions, a library |
| URL             | The address changes          | Yes                   | Public, short, text only              |
| Browser storage | Cleared, evicted, tab closed | No                    | Versions, validation, failed writes   |

A store is worth adding when many distant parts read and write the same values,
and you want one place to see how they change. Without that pressure it is
overhead. A page of forms and lists often needs none. Most of what looks global
there is server data in a [query cache](./server-state.md#the-query-cache), or
view settings in the address.

A state machine has a price too. For a single open-or-closed flag, a boolean is
clearer. Reach for a machine when several events can arrive in several orders,
or when you find yourself writing `if (isA && !isB)` to work out what is going
on.

## Failure modes

- **Two copies of one fact.** A stored total or a copied item drifts from its
  source, and the screen shows both.
- **The late response.** The machine above ignores a response after "cancel". It
  cannot tell an old response from a new one while it is loading again, so you
  also need [request cancellation](./server-state.md#race-conditions).
- **A broken saved value.** Code that trusts stored text can fail on every load
  until the user clears it, which most users do not know how to do.
- **A secret in the address.** A token in the query string ends up in logs and
  in shared links[^rfc9110]. Fixing the page does not take it back.

## Worked example

**The situation.** You are building an order screen for a support team. Staff
filter by status, sort, page through results, tick rows for a bulk action, type
a note, and choose compact or roomy rows. A link to a filtered view must work
for a colleague. These are the givens of the exercise.

**Step 1 — Sort the values by owner.** The orders are server data, so they go in
a data cache and nowhere else. Everything else belongs to the page.

```mermaid
flowchart TD
    accTitle: Where a value goes
    accDescr: Four questions in order. A server-owned value goes to a data cache, a calculable one is derived, a shareable one goes to the URL, a lasting one goes to storage, and the rest stays in a component or store.
    A[Server owns it?<br/>Data cache] -->|no| B[Can you calculate it?<br/>Derive it]
    B -->|no| C[Belongs in a link?<br/>URL]
    C -->|no| D[Keep after reload?<br/>Storage]
    D -->|no| E[Component<br/>or store]
```

_Figure: Ask the questions in order and stop at the first yes. Who owns a value
comes before which tool holds it._

**Step 2 — Derive what you can.** The number of ticked rows and their total are
calculated from the set of ticked identifiers and the cached orders. Neither is
stored. A change of page, filter or sort clears the ticks, so every ticked order
is on the current page and in the cache.

**Step 3 — Put the view in the URL.** Status, sort and page go there, as in
`?status=open&sort=total&page=3`. Changing the page or a filter pushes a history
entry, so Back works. A change of filter also resets the page to 1.

**Step 4 — Keep the ticked rows out of the URL.** Say the identifiers are
36-character strings and a page has 200 rows to tick. With one separator each,
that is at least 200 × 37 = 7400 characters. It comes close to the 8000 bytes
that HTTP recommends supporting, and nobody wants to share a half-made
selection. Keep a
[set of identifiers](../interview-problems/data-grid.md#selection-as-rules) in
the closest shared parent of the table and the action bar.

**Step 5 — Model the bulk action.** "Sending", "failed" and "done" as three
booleans would give eight combinations for four real states, counting idle. Use
a union like the one in [Impossible states](#impossible-states). While the state
is "sending", the button gets `aria-disabled` and ignores clicks. A
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
text that screen readers speak when it changes, announces the result.

**Step 6 — Save the two things worth keeping.** The row density goes to
`localStorage` with a version, as in [Surviving a reload](#surviving-a-reload).
The note goes to `sessionStorage`, keyed by the order identifier, so it cannot
appear on another order. `sessionStorage` belongs to one tab and lasts through a
reload[^webstorage].

**Step 7 — Check what is left.** No distant parts of the page read the same
value, so there is no store. If a header badge later needs the ticked count,
reconsider.

**The result.** The view survives a shared link, and no screen depends on
booleans that can disagree. It does not solve the case where a colleague ships
an order while you have it ticked. That is about fresh server data and what the
server accepts.

## In an interview

**Bring it up when** a design has filters, multi-step flows, undo, or several
parts of a screen that react to one action.

**Say it in one breath:** "I'll separate server data from interface state. I
derive what I can and keep the rest local. Shareable view settings go in the
URL, and ordered events get a state machine."

**Then name the cost.** A store adds indirection and a machine adds code, so say
which pressure justifies each.

**Expect these follow-ups:**

- Why not put everything in one global store?
- Which parts of this screen should survive a reload, and where would they live?
- How do you stop a spinner and an error from showing together?
- What happens to saved data when its shape changes?

## Self-check

<details>
<summary>How many combinations do four booleans have, and why does that matter?</summary>

2⁴ = 16. If the screen has only five meaningful states, eleven combinations have
no meaning. Each one is a bug that some order of events might reach.

</details>

<details>
<summary>A search box writes the query to the URL. Should each keystroke push or replace?</summary>

Replace. Pushing would make the Back button step through half-typed words. Also
delay the writes, because browsers can reject history calls that come too often.

</details>

<details>
<summary>What does a union type give you that booleans do not, and what does it miss?</summary>

It makes combinations such as "error with rows" impossible to write. It does not
say which state may follow which, so you still need a transition function. It
also checks nothing about data that arrives at run time.

</details>

## Related

- [Server State](./server-state.md) — the copies of server data that this entry
  leaves out, with their caching and refetching.
- [Component Design](./component-design.md) — who owns a value between a
  component and its caller.
- [How UI Frameworks Update the Page](./ui-reactivity.md) — what happens after a
  value changes, and why signals and proxies can update less.
- [Optimistic Updates](./optimistic-updates.md) — showing a change before the
  server confirms it, and taking it back.
- [Forms](./forms.md) — drafts, validation and submission, the densest client
  state on most sites.
- [Client-Side Routing](./client-side-routing.md) — the history stack behind URL
  state.
- [Browser Storage](../browser/browser-storage.md) — quotas, eviction and the
  other places to keep data.

## Sources

[^structure]:
    React. "Choosing the State Structure." Accessed December 2026.
    <https://react.dev/learn/choosing-the-state-structure>

[^share]:
    React. "Sharing State Between Components." Accessed December 2026.
    <https://react.dev/learn/sharing-state-between-components>

[^pushstate]:
    MDN. "History: pushState() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/History/pushState>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, sections 4.1 and
    17.9, 2022. <https://www.rfc-editor.org/rfc/rfc9110.txt>

[^reactredux]:
    Redux. "React-Redux: Hooks." Accessed December 2026.
    <https://redux.js.org/react-redux/api/hooks>

[^versions]:
    npm registry. Latest releases of redux (5.0.1), jotai (3.1.1), vue (3.5.48)
    and zustand (5.1.1). Accessed December 2026.
    <https://registry.npmjs.org/redux/latest>
    <https://registry.npmjs.org/jotai/latest>
    <https://registry.npmjs.org/vue/latest>
    <https://registry.npmjs.org/zustand/latest>

[^redux]:
    Redux. "Redux Fundamentals, Part 3: State, Actions, and Reducers." Accessed
    December 2026.
    <https://redux.js.org/tutorials/fundamentals/part-3-state-actions-reducers>

[^jotai]:
    Jotai. "atom" and "useAtom." Accessed December 2026.
    <https://jotai.org/docs/core/atom> <https://jotai.org/docs/core/use-atom>

[^vue]:
    Vue.js. "Reactivity in Depth." Accessed December 2026.
    <https://vuejs.org/guide/extras/reactivity-in-depth.html>

[^tearing]:
    Hanlon, R. "What is tearing?" React 18 Working Group, 2021.
    <https://github.com/reactwg/react-18/discussions/69>

[^syncstore]:
    React. "useSyncExternalStore." Accessed December 2026.
    <https://react.dev/reference/react/useSyncExternalStore>

[^scxml]:
    W3C. "State Chart XML (SCXML): State Machine Notation for Control
    Abstraction." Recommendation, 2015. <https://www.w3.org/TR/scxml/>

[^quota]:
    MDN. "Storage quotas and eviction criteria." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria>

[^zustand]:
    Zustand. "persist." Accessed December 2026.
    <https://zustand.docs.pmnd.rs/reference/middlewares/persist>

[^webstorage]:
    MDN. "Window: sessionStorage property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage>

[^undo]:
    Redux. "Implementing Undo History." Accessed December 2026.
    <https://redux.js.org/usage/implementing-undo-history>
