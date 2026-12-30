---
title: How UI Frameworks Update the Page
summary:
  Frameworks turn a change in data into changes on screen by diffing trees or by
  tracking reads. The choice decides which code runs, and what you must tune.
type: concept
status: reviewed
tags: [frontend, ui, rendering, performance]
last-verified: 2026-12-30
aliases: [UI reactivity, frontend framework internals]
terms:
  Declarative UI: "#state-in-page-out"
  Virtual DOM: "#compare-two-trees"
  Reconciliation (UI): "#compare-two-trees"
  List key: "#keys"
  Signal (reactivity): "#track-what-was-read"
  Fine-grained reactivity: "#track-what-was-read"
  Concurrent rendering: "#batching-and-scheduling"
requires:
  - ../browser/tasks-microtasks-frames.md
---

# How UI Frameworks Update the Page

## TL;DR

- A UI framework lets you describe the screen as a function of your data, and it
  works out which parts of the page to change.
- One family re-runs component functions and compares the old output with the
  new one (_virtual DOM_). The other records who read each value, and re-runs
  only those readers (_signals_).
- Both can write the same few changes to the page. They differ in how much of
  your code runs first, and in what you must do to keep that small.
- A **key** tells the framework which list item is which. With the position as
  the key, typed text and other state can end up on the wrong row.
- Compilers, batching, interruptible rendering and memoization all reduce or
  reorder the work. Measure your own slow interaction before you choose by
  benchmark.

## Why it matters

A web page is a tree of objects called the
[DOM](../browser/html-to-pixels.md#from-bytes-to-a-tree), and the screen changes
only when something changes that tree. You can change it by hand. Here a shop
adds an item to a cart:

```ts
addButton.addEventListener("click", () => {
  items.push(apple);
  list.append(renderRow(apple));
  badge.textContent = String(items.length);
});
```

The code is short and fast. It already has a bug if the page also shows a total
price or an "empty cart" message, because nothing updates them. Each place that
shows the cart needs a line in every handler that changes it. So _n_ places and
_m_ handlers give up to _n_ × _m_ spots to forget. Here the list, the badge, the
total and the message are four places. With handlers to add, remove and change
an item, that is 4 × 3 = 12 spots. Miss one, and the page _drifts_: it shows
something that the data no longer says.

Frameworks remove that list of spots. The price is a layer between your code and
the DOM, and that layer has its own rules, costs and failure modes. Knowing them
is how you fix a slow screen, or a checkbox that jumps to another row.

## How it works

### State in, page out

_State_ is the data that can change while the page is open, such as the cart's
items. In a _declarative UI_ you write what the screen looks like for any state.
You never write the steps from one screen to the next.

A _component_ is a function that does this for one piece of the screen, and
components nest to form a tree. The list, badge, total and empty message all
derive from `items`, so a handler only changes `items`. The framework's job is
what remains: find which DOM nodes are now wrong, and write them. Writing is
worth limiting, because a DOM change can make the browser redo
[layout and paint](../browser/layout-paint-composite.md#three-kinds-of-work).

```mermaid
flowchart TD
    accTitle: Two ways from a state change to the DOM
    accDescr: Diffing re-runs components and compares their output. Signals re-run only the code that read the changed value. Both end in DOM writes.
    change["State changes"]
    change --> run["Diffing: run<br/>components again"]
    run --> compare["Compare old and<br/>new descriptions"]
    change --> readers["Signals: find who<br/>read the value"]
    readers --> rerun["Run those<br/>readers only"]
    compare --> dom["Write to the DOM"]
    rerun --> dom
```

_Figure: The two families differ in how they find what to write, not in what a
browser finally does._

### Compare two trees

The first family keeps a _virtual DOM_, which is a tree of plain objects that
describes the DOM you want. When state changes, the framework calls your
components again to build a new tree. It compares the new tree with the old one,
and it writes the differences to the real DOM. The comparison is called
_reconciliation_, or _diffing_[^vue-render].

In React, "rendering" means calling your components. An update renders the
component whose state changed and, by default, everything nested inside it. The
_commit_ step that follows changes only the DOM nodes that
differ[^react-commit].

Comparing two trees in the best possible way is too slow. The general algorithms
cost in the order of O(_n_³) for _n_ elements, which is about a billion
comparisons for 1,000 elements. React instead uses two rules of thumb and gets
O(_n_)[^react-recon]:

1. Two elements of different types produce different trees. So a `div` that
   becomes a `section` is thrown away and rebuilt, along with all the state
   under it.
2. You can mark which children are the same from one render to the next, with a
   _key_.

Vue also compares virtual trees, but it can use what its template compiler
already knows. The compiler marks the parts that never change, and it records
what kind of change each element can have. At run time Vue then skips the static
parts. Vue calls this a _compiler-informed virtual DOM_[^vue-render]. It is a
hybrid with the second family, because Vue records what a component reads and
re-runs it when one of those values changes[^vue-render].

### Keys

A list is the hard case for diffing. If a new name arrives at the top, comparing
by position says that every row changed. A _list key_ is a label that you give
each item, and the framework uses it to match old children to new ones. It can
then see that the old rows only moved[^react-recon].

The key decides identity, so it also decides which row keeps which state. State
here means a component's own data, and also what lives only in the DOM, such as
typed text or a ticked checkbox. Take two rows, each with a note field, and
insert a person at the top:

| Key used           | Before                      | After inserting Cy                     |
| ------------------ | --------------------------- | -------------------------------------- |
| Position (0, 1, 2) | 0: Ana + note "call", 1: Bo | 0: **Cy + note "call"**, 1: Ana, 2: Bo |
| Person's ID        | a: Ana + note "call", b: Bo | c: Cy, a: **Ana + note "call"**, b: Bo |

With position keys, the framework believes that row 0 is still the same row. It
rewrites the name and leaves the note where it was. React falls back to the
position when you give no key, and its documentation warns that this causes
subtle bugs[^react-lists]. A random key is worse, because no key ever matches,
so every row is rebuilt and typed input is lost[^react-lists].

So use an ID that comes with the data and is unique among its siblings. For rows
that hold state, a position is safe only when items never move. That means no
reordering, and adding or removing only at the end.

Vue behaves the same way. Without a key, it patches rows in place by position.
Its documentation calls this efficient, but suitable only when rows do not rely
on child component state or temporary DOM state, such as form input[^vue-list].

### Track what was read

The second family never asks "what differs?". It records who depends on what. A
_signal_ is a box for a value that notes which function read it. When you write
to the box, those functions run again. This minimal version shows the idea:

```ts
let running: (() => void) | null = null;

function signal<T>(value: T) {
  const readers = new Set<() => void>();
  return {
    get(): T {
      if (running) readers.add(running);
      return value;
    },
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const reader of readers) reader();
    },
  };
}

function effect(run: () => void) {
  const again = () => {
    const outer = running;
    running = again;
    run();
    running = outer;
  };
  again();
}

const count = signal(0);
const output = document.querySelector("output")!;
const button = document.querySelector("button")!;
effect(() => (output.textContent = String(count.get())));
button.addEventListener("click", () => count.set(count.get() + 1));
```

Nobody declared that `output` depends on `count`. The read did it. `effect` puts
`again`, a wrapper around its function, in `running`. The function then calls
`count.get()`, and the box adds `again` to `readers`. A click sets `count` to 1,
and `set` calls that one reader, which writes "1" into `output`. When each
reader is as small as one text node, the design is called _fine-grained
reactivity_. No component runs again and no tree is compared, although the setup
costs memory for every value and reader.

Real libraries add what the sketch leaves out. They forget old dependencies on
each run, because a function with an `if` may read different values the next
time[^angular-signals]. They also handle _derived values_, which are values
computed from other values, like the cart total. Those bring a problem called a
_glitch_.

Say `doubled` is `count × 2`, and a message reads both of them. Change `count`
from 1 to 2, and a library that pushes eagerly may run the message before
`doubled` catches up. The message then shows "2 doubled is 2", a pair that never
existed.

```mermaid
sequenceDiagram
    accTitle: A glitch in eager push updates
    accDescr: The count changes and the message runs before doubled has caught up, so it shows a pair of values that never existed. Doubled then updates and the message runs again.
    participant C as count
    participant M as message
    participant D as doubled
    C->>M: count is now 2
    M->>D: read
    D-->>M: still 2 (stale)
    Note over M: shows "2 doubled is 2"
    C->>D: count is now 2
    D->>M: doubled is now 4
    Note over M: shows "2 doubled is 4"
```

_Figure: Pushing in the wrong order shows a state that never existed, then runs
the message twice._

The usual cure is to split the update in two. A write only _marks_ what may be
stale, and a derived value is recomputed when somebody reads it, after its own
inputs[^tc39]. In the example, setting `count` to 2 only marks `doubled` and the
message. The message then runs and reads `doubled`, which is marked, so it
becomes 4 before it answers. The message runs once and shows "2 doubled is 4". A
value like `doubled` is _lazy_ and cached. Svelte calls the combination
push-pull: the change notice is pushed, and the value is pulled[^svelte].

As of December 2026, the pattern appears across frameworks:

- **Solid 2.0**, stable since November 2026, keeps state in signals. A component
  function runs once, and later only the code that depends on a changed value
  re-runs[^solid].
- **Svelte 5** marks state with _runes_ such as `$state` and `$derived`, which
  are compiler syntax. A component is set up once, and later changes re-run only
  the small effects that depend on them[^svelte].
- **Angular** has `signal` and `computed`. With the `OnPush` check strategy, the
  default since Angular 22, a signal read in the template marks that component
  for the next check. So the unit of update is the component[^angular-signals].
- **Vue** tracks reads too, and in its default mode then diffs inside the
  component[^vue-render].

TC39, the committee that designs JavaScript, has a proposal to add signals to
the language. It is at Stage 1, an early stage where the design can still
change, and its authors want wide prototyping before it advances[^tc39]. So
write against your framework's signals today.

```figure
name: rerender-tree
alt:
  A tree of seven components in a small shop page. Changing one value shows which
  functions run under three update models, and which text nodes are written.
model: diff
guide:
  - "**Each row** is one component. The right side is the text it puts on screen."
  - "**The second line** says what ran for that row in the last change. Bold means
    that code ran."
  - "**DOM written** marks a text node that changed on screen. It is the same in
    all three models."
  - "**The model** picks how the framework finds the change. The counts are a
    simplified model, not a measurement of any framework."
  - "**With memoization**, every component below `App` skips when its props are
    the same, and no prop is created anew on each render."
  - "Try it: add an apple, then switch the model. Watch the work change while the
    two writes stay."
```

_Figure: All three models write the same text. They differ in the code that runs
to discover it._

Add an apple, and two texts change: the apple row and the total. Diffing runs
all 7 components to find them. Memoization compares 6 sets of props and runs 4
components, because the header, the search box and the bread row skip. Signals
run 3 small functions: one for the row, one for the sum and one for the total.
The counts do not say which model is fastest, because a comparison and a
component do not cost the same.

### Let a compiler do it

A compiler reads your source before it ships, so it can find facts that a
runtime would have to discover again on each update.

- **Svelte** is built around a compiler, which turns your components into
  JavaScript that updates the page[^svelte]. **Solid** also compiles its
  templates into direct DOM operations[^solid].
- **Vue** compiles templates into the hints described above. **Vapor Mode** is a
  second, opt-in compile mode that does without virtual nodes. As of 18 December
  2026 it is in the Vue 3.6 release candidate, and it supports only part of
  Vue's features[^vapor].
- **React Compiler** 1.0, stable since October 2025, keeps React's model and
  adds _memoization_ at build time. Memoization means that a result is cached
  and reused while its inputs stay the same. It works with React 17 and
  later[^compiler].

A compiler can only reuse safely what it can understand. React Compiler assumes
that components follow React's rules, such as not changing data that existed
before the render[^react-commit]. Its authors warn that code can break a rule in
ways that tools do not detect. A compiler upgrade that changes what is cached
can then change behavior, so they advise end-to-end tests[^compiler].

### Batching and scheduling

One click often changes several values. Rendering after each write would show
half-finished screens and waste work, so frameworks _batch_: they collect the
writes and update once.

In an app started with `createRoot`, React 18 and later batch updates from event
handlers, timers and promises[^react18]. Solid 2.0 batches by default in a
[microtask](../browser/tasks-microtasks-frames.md#tasks-and-microtasks), which
is a callback that runs as soon as the current code finishes. A surprise
follows: reading a value straight after setting it returns the old one, until
the batch is flushed[^solid].

Batching does not make a big update shorter. A long render holds the
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
and a key press waits behind it. _Concurrent rendering_ is React's answer since
version 18: it can pause a render, resume it, or abandon it. It changes the DOM
only when the whole tree is ready, so you never see half of it[^react18]. You
mark a slow update as a _transition_, and an urgent one, such as a click,
interrupts it. The text of an input cannot be a transition, because it has to
update at once[^transition].

Interrupting does not reduce the total work. It changes what the user waits for,
and it helps only between pieces of rendering. One slow function still blocks
until it returns.

## Trade-offs

|                       | Re-render and diff                     | Signals                                  |
| --------------------- | -------------------------------------- | ---------------------------------------- |
| You write             | Plain values and functions             | Values in boxes, or compiler syntax      |
| Work per update       | Grows with the subtree that re-renders | Grows with the number of readers         |
| Cost paid up front    | A virtual tree to build and keep       | A dependency graph to build and keep     |
| Typical mistake       | State held too high, so much re-runs   | A read outside tracking, so nothing runs |
| Where reads can break | Stale values captured by a closure     | After an `await`, or after unpacking     |

The last row for signals is concrete. Angular tracks only reads that happen
synchronously, so a signal read after an `await` adds no
dependency[^angular-signals]. In Svelte, unpacking a `$state` object into plain
variables copies the values at that moment, so the copies never update[^svelte].

Signals fit best where small values change often inside a large tree, such as a
live status in a long list. When updates are rare or the subtree is small,
diffing does little extra work, and you keep plain values.

**Memoization is a trade too.** React's `memo` skips a component that its parent
re-renders when its new props, the inputs from that parent, are the same as
before. A change to its own state still renders it. The check is `Object.is` on
each prop, so an object or function created during the parent's render is always
"new" and defeats it[^memo]. React's documentation says it pays off only when a
component re-renders often with the same props and its rendering is
expensive[^memo]. It costs comparisons, cached values and code that is harder to
read. A compiler removes much of the typing, not the comparisons.

**Moving state down often beats caching.** A search box that keeps its own text
re-runs only itself. [Client State](./client-state.md#how-far-to-lift-it) covers
where state belongs.

**Benchmarks say less than they seem to.** A well-known one,
js-framework-benchmark, times operations on a large table, such as creating
1,000 rows, swapping two rows or selecting one[^jsfb]. Your page may spend its
time in data processing, images or third-party scripts, which a table test does
not exercise. A benchmark can show a framework's overhead on one shape of work.
It cannot say whether that overhead is your problem, so profile your own slow
interaction first. A
[trustworthy benchmark](../../software-engineering/runtime-and-performance/profiling.md#a-benchmark-you-can-trust)
copies the real workload.

## Failure modes

The first two rows misplace or lose what the user entered, so look for them
first. A moved tick can apply a bulk action to the wrong item, and nothing on
screen reports an error.

| What you see                                | Likely cause                                               | Fix                               |
| ------------------------------------------- | ---------------------------------------------------------- | --------------------------------- |
| A tick or typed text moves to another row   | The key is the position[^react-lists]                      | Key by the item's ID              |
| Typed text vanishes on an unrelated update  | A random key, or a component defined inside another one    | Stable keys, top-level components |
| A write happens and the screen stays        | An object was changed in place, so it is still "equal"     | Write a new object                |
| One value on screen never updates (signals) | It was read outside tracking, for example after an `await` | Read it where it is tracked       |
| A value read right after a write is old     | The write is waiting in a batch, as in Solid 2.0[^solid]   | Derive from it, do not read back  |

A component defined inside another one is a new function on every render. React
sees a different component type in the same place, so it destroys the subtree
and its state[^react-state]. The third row happens because React ignores a state
update whose value is identical to the current one by `Object.is`[^react-state].
The signal in the sketch above does the same. Some libraries track writes inside
objects, such as Svelte's `$state`[^svelte], so check which kind you use.

## Worked example

**The situation.** An admin page lists 300 orders. A search box filters them,
and each row has a "select" checkbox. A live feed changes the status of one
order about once a second. Users report that typing lags and that ticks move to
other orders. These are givens of the exercise. The tree is `App` with `Header`,
`Filter` and `Table`, and `Table` holds one `Row` per order. The app uses a
diffing framework, and `App` holds all the state.

**Step 1 — Fix the ticks first.** The rows use their position as the key, so
filtering slides orders under the old ticks. Key each row by order ID. Move the
set of selected IDs into state, so a tick survives when its row is filtered away
and returns.

**Step 2 — Count the work.** A keystroke that still matches all orders runs
`App`, `Header`, `Filter`, `Table` and 300 rows, which is 304 functions. A
status change does the same, although one cell differs.

**Step 3 — Skip what did not change.** Memoize `Header`, `Filter` and `Row` by
hand, and keep their other props stable, including the change handler. Give each
row a `selected` flag instead of the whole set, and replace only the order that
changed. A status change now runs `App`, `Table` and one `Row`. A keystroke that
keeps all rows runs `App`, `Filter` and `Table`. In both cases 302 prop sets are
compared, for `Header`, `Filter` and 300 rows. If the profile still shows these
comparisons, a fine-grained store can update one status with one binding.

**Step 4 — Let typing go first.** A letter may remove most rows, or bring them
back. In React, move the input's text into state inside `Filter`, so that the
urgent update renders only `Filter`. Then `Filter` passes the text to `App` in a
transition, and the table renders in the background.

```mermaid
sequenceDiagram
    accTitle: A keystroke interrupts a slow table render
    accDescr: The input updates at once, the table renders in the background, and a new key press restarts that render with the newer text.
    participant U as User
    participant I as Input
    participant T as Table render
    U->>I: types "a"
    I-->>U: shows "a"
    I->>T: start filtering for "a"
    U->>I: types "b"
    I-->>U: shows "ab"
    I->>T: drop "a", filter for "ab"
    T-->>U: shows rows for "ab"
```

_Figure: The input answers first, and the stale table render is thrown
away[^transition]._

**Step 5 — Measure again, and name what is left.**

- Profile one keystroke in the browser. If layout and paint dominate, fewer
  component calls will not help. Rendering only the visible rows
  ([list virtualization](../web-performance/list-virtualization.md#rendering-a-window))
  will.
- A status change can move an order out of the filter while a user is about to
  click it. No rendering strategy decides what the user should see then.
- If filtering needs the server, you also have to handle answers that arrive out
  of order.

**The result.** Ticks follow their orders, a status change runs 3 functions
instead of 304, and the input no longer waits for the table.

## In an interview

**Bring it up when** you are asked why a page is slow to react, why a list loses
input, or to compare frameworks.

**Say it in one breath:** "A framework maps state to DOM. It either re-runs
components and diffs the result, or tracks which code read each value. Diffing
needs keys and some pruning. Signals need reads to happen where they can be
tracked."

**Expect these follow-ups:**

- Why is tree diffing O(_n_) and not O(_n_³)? Name both heuristics.
- What goes wrong with an index key, and when is it fine?
- What is a glitch, and how does lazy evaluation avoid it?
- When would `memo` make things worse, or do nothing?
- How would you prove that the framework is the bottleneck?

## Self-check

<details>
<summary>A list is keyed by position. A user ticks the first row, then you sort the list. What happens?</summary>

The tick stays on the first position. The framework matches row 0 with row 0, so
it rewrites the text and keeps the checkbox state. The tick now sits next to a
different item.

</details>

<details>
<summary>A computed value reads <code>a</code> only when <code>flag</code> is true. <code>flag</code> is false. Does writing <code>a</code> recompute it?</summary>

No, in a library that tracks reads on each run. The last run did not read `a`,
so `a` is not a dependency until `flag` becomes true and the value is computed
again.

</details>

<details>
<summary>Why does <code>memo</code> not help a child that receives <code>style={{ width: 10 }}</code>?</summary>

The object is created again on each parent render. `memo` compares props by
identity, so the new object counts as a change and the child renders.

</details>

## Related

- [Tasks, Microtasks, and Frames](../browser/tasks-microtasks-frames.md) — when
  an update can run and why a long one delays input.
- [Component Design](./component-design.md) — the boundaries that decide what
  re-renders together.
- [Client State](./client-state.md) — where state should live, and why derived
  values should not be stored.
- [Server State](./server-state.md) — keeping a fetched copy fresh on screen.

## Sources

[^react-commit]:
    React. "Render and Commit." Accessed December 2026.
    <https://react.dev/learn/render-and-commit>

[^react-recon]:
    React. "Reconciliation." Legacy documentation, kept for reference. Accessed
    December 2026. <https://legacy.reactjs.org/docs/reconciliation.html>

[^react-lists]:
    React. "Rendering Lists." Accessed December 2026.
    <https://react.dev/learn/rendering-lists>

[^vue-list]:
    Vue. "List Rendering." Accessed December 2026.
    <https://vuejs.org/guide/essentials/list.html>

[^react-state]:
    React. "Preserving and Resetting State" and "useState." Accessed
    December 2026. <https://react.dev/learn/preserving-and-resetting-state>,
    <https://react.dev/reference/react/useState>

[^vue-render]:
    Vue. "Rendering Mechanism." Accessed December 2026.
    <https://vuejs.org/guide/extras/rendering-mechanism.html>

[^jsfb]:
    Krause and contributors. "js-framework-benchmark" (README). Accessed
    December 2026. <https://github.com/krausest/js-framework-benchmark>

[^tc39]:
    TC39 proposal champions. "JavaScript Signals standard proposal." Stage 1.
    Accessed December 2026. <https://github.com/tc39/proposal-signals>

[^svelte]:
    Svelte. "Overview", "$derived", "$state" and "Lifecycle hooks." Svelte 5
    documentation. Accessed December 2026.
    <https://svelte.dev/docs/svelte/overview>,
    <https://svelte.dev/docs/svelte/$derived>,
    <https://svelte.dev/docs/svelte/$state>,
    <https://svelte.dev/docs/svelte/lifecycle-hooks>

[^angular-signals]:
    Angular. "Angular Signals" and "Skipping component subtrees." Accessed
    December 2026. <https://angular.dev/guide/signals>,
    <https://angular.dev/best-practices/skipping-subtrees>

[^solid]:
    Solid. "README", "Solid 2.0 migration guide" and npm release dates, 2026.
    <https://github.com/solidjs/solid/blob/main/README.md>,
    <https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/MIGRATION.md>,
    <https://registry.npmjs.org/solid-js>

[^vapor]:
    Vue. "Changelog: 3.6.0 release candidates." vuejs/core, 2026.
    <https://github.com/vuejs/core/blob/minor/CHANGELOG.md>

[^compiler]:
    Tan, Savona, Zhang. "React Compiler v1.0." React blog, 2025.
    <https://react.dev/blog/2025/10/07/react-compiler-1>

[^react18]:
    The React Team. "React v18.0." React blog, 2022.
    <https://react.dev/blog/2022/03/29/react-v18>

[^transition]:
    React. "useTransition." Accessed December 2026.
    <https://react.dev/reference/react/useTransition>

[^memo]:
    React. "memo." Accessed December 2026.
    <https://react.dev/reference/react/memo>
