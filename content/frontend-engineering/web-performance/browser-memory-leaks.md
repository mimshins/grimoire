---
title: Memory Leaks in the Browser
summary:
  A page that stays open keeps whatever its code still references, so a
  forgotten listener or cache grows until the tab slows down, reloads, or
  crashes.
type: concept
status: reviewed
tags: [frontend, performance, memory, debugging]
last-verified: 2026-12-30
aliases: [frontend memory leak, JavaScript memory leak]
terms:
  Retaining path: "#what-keeps-an-object-alive"
  Retained size: "#what-keeps-an-object-alive"
  Detached DOM node: "#four-usual-causes"
  Heap snapshot: "#finding-a-leak"
  WeakMap: "#weak-references"
  WeakRef: "#weak-references"
requires:
  - ../../software-engineering/runtime-and-performance/garbage-collection.md
---

# Memory Leaks in the Browser

## TL;DR

- A browser leak is memory that your page will never use again but can still
  reach, so the garbage collector keeps it.
- The usual holders live as long as the page: listeners on `window`, timers,
  subscriptions, caches without a limit, and variables that point to removed
  elements.
- Cut **every** path to a closed view. One forgotten reference keeps all of it.
- To find a leak, repeat an action, compare heap snapshots, and read the
  _retaining path_ of an object that should be gone.
- One `AbortController` per view makes cleanup one call. A repeated open and
  close test keeps it that way.

## Why it matters

A page used to live until the user clicked a link. The browser then threw the
whole page away, together with every object in it. A small mistake in cleanup
cost nothing, because nothing lived long enough for it to matter.

A
[single-page application](../components-and-state/client-side-routing.md#a-page-change-without-a-page-load)
changes screens with JavaScript and never loads a new document. Every object
that a closed screen leaves behind now stays until the user reloads or closes
the tab. The author of the leak-testing tool fuite wrote that a site with full
page loads is almost unable to leak, for this reason.[^fuite]

The result can be large. In 2013 the Gmail team described users who left the app
open for days and reports of tabs that used gigabytes. They found caches without
a limit, lists of callbacks that only grew, and event listeners that kept their
targets. After the fixes, median memory use fell by nearly half, and use at the
99th percentile fell by 80%. A larger memory footprint also went with slower
common actions.[^gmail]

Meta reports that a single-page rebuild of Facebook.com brought rising memory
use and out-of-memory crashes.[^memlab] Both companies describe their own large
applications, so do not treat their numbers as typical.

## How it works

The browser frees memory with a garbage collector. A collector frees what your
code can no longer _reach_, which means get to by following references from a
starting point.
[Garbage Collection](../../software-engineering/runtime-and-performance/garbage-collection.md#what-counts-as-garbage)
explains reachability and how collectors work. This entry is about what a page
keeps reachable by accident.

### Pages that live for days

A leak is a matter of repetition. Something that costs 1 MB once is invisible.
The same thing costs 200 MB when a support agent opens the same dialog 200 times
in a shift.

A _leak_ grows each time the user repeats an action. _Bloat_ is high but steady
memory, more than the page needs to run well.[^devtools] Fix a leak by cutting a
reference, and fix bloat by keeping less.

### What keeps an object alive

The objects in memory form a graph, and each reference is an arrow. The walk
starts at the _GC roots_, which in a page include the `window` object and the
document tree.[^terms] An object stays while at least one chain of arrows leads
from a root to it. That chain is its _retaining path_.

```mermaid
flowchart TD
    accTitle: A retaining path to a closed panel
    accDescr: The window holds a list of resize listeners, one listener holds a panel object through a closure, and the panel holds a removed element with many rows.
    W["window (root)"] --> L["resize listeners"]
    L --> F["listener function"]
    F --> P["panel object"]
    P --> D["removed div"]
    D --> R["5,000 table rows"]
```

_Figure: The rows stay because of one arrow near the top: nobody removed the
listener._

Read the path from the object up toward the root, and look for the first link
that your code should have cut. In the diagram that is the entry in the listener
list. The rows and the `div` are victims.

Memory tools report two sizes for each object:[^terms]

- _Shallow size_ is the memory the object holds itself.
- _Retained size_ is the memory that would become free if the object were gone,
  because nothing else reaches what it holds.

A listener function is tiny in shallow size. Its retained size can be the whole
panel. So sort by retained size to find what matters, with one caution. When two
paths lead to the same big object, neither holder owns it alone, so neither is
charged for it.[^bleak] Give the panel in the diagram a timer as well as its
listener. Removing the listener alone would not free the panel, because the
timer still leads to it. So both holders look small in the tool, while the 5,000
rows stay.

### Four usual causes

Each cause is a reference held by something that lives longer than the view.

#### Registrations that nobody undoes

An event listener, a timer, and a subscription all hand your function to a
long-lived owner. `window` keeps a `resize` listener, the browser keeps a
`setInterval` callback, and a store keeps its subscribers. Each function keeps
whatever it refers to. A listener on an element inside the panel is different,
because it becomes unreachable together with the panel. See
[Events in the DOM](../browser/dom-events.md) for how listeners work.

#### Caches and lists that only grow

A `Map` from a URL or an id to a result gains an entry for each new key. Without
a maximum size and an
[eviction](../../system-design/core-concepts/caching.md#eviction) rule, a long
session fills it. A queue of callbacks that wait for an event that never happens
grows in the same way.[^gmail]

#### Variables that closures keep

A _closure_ is a function together with the outer variables it can still use.
While the function lives, those variables can live too. V8, the JavaScript
engine in Chrome, can also keep a variable that no living function reads.
Functions created in the same scope share one internal record, so a long-lived
function can keep a variable that only its short-lived sibling used.[^snapshots]

Picture a screen whose setup code loads a 5 MB report and creates two functions.
`print` reads the report, runs once, and goes. `fit` never mentions the report,
but it is a `resize` listener on `window`. The shared record stays as long as
`fit` does, and the 5 MB can stay with it. So a retaining path can run through a
function that never mentions the object.

#### Detached DOM nodes

The DOM is the tree of elements on the page. A _detached DOM node_ is one that
you removed from the tree while JavaScript still refers to it.[^devtools] It is
off the screen but not freed.

One reference can keep far more than one element. Each node points to its
parent, so holding one cell of a removed table keeps the whole
table.[^snapshots] A reference into a closed popup window or a removed `iframe`
keeps a whole document.[^devtools]

#### The console is a holder too

The authors of MemLab, Meta's leak-testing tool, reported in 2022 that Chrome
keeps an object that you pass to `console.log`, even when nobody opens the
console.[^memlab] So a log line in a component can keep the whole component.

### Finding a leak

First confirm that there is one. Force a garbage collection in the browser's
developer tools, note the memory use, repeat an action several times, and force
a collection again. A level that keeps climbing with each round is the
sign.[^devtools] Run one warm-up round first, because some code and caches fill
on first use.

A _heap snapshot_ is a picture of every reachable object at one moment, with the
references between them. Chrome collects garbage before it takes
one.[^snapshots] The _three-snapshot method_ comes from the Gmail team[^bleak]
and works like this:

1. Load the page and take snapshot 1.
2. Do the action once, such as open a dialog, and take snapshot 2.
3. Close it, open it again, and take snapshot 3.
4. In snapshot 3, show only objects allocated between snapshots 1 and
   2.[^snapshots]

The idea is that the second round should replace everything from the first
round. What survives from the first round is suspect. If a listener kept the
first dialog, step 4 shows it. In practice the list also holds many objects that
the app reuses on purpose. The authors of the BLeak paper say that the
assumption fails for this reason.[^bleak]

So repeat more than once and count. Open and close seven times, then compare
snapshots. An object type whose count grew by 7 or 14 is following your clicks.
The tool fuite applies this filter automatically.[^fuite] In Chrome you can also
type `Detached` in the class filter to list removed elements that are still
held.[^devtools]

Then select one suspect object and read its retainers, which are the objects
that point to it. Follow them until you reach a name you recognize. Give
functions names, because an anonymous closure is hard to identify in the
list.[^snapshots]

An _allocation timeline_ records over time. It marks each moment when objects
were created, and it shows which of those objects are still alive at the
end.[^devtools] A surviving bar after each click points to the click that
leaked.

### Weak references

A normal reference is _strong_: it keeps its target alive. A _weak_ reference
does not.

A _WeakMap_ is a map with objects as keys, and it does not keep those keys
alive. When nothing else reaches a key, the collector may drop the key and its
value.[^weakmap] Use it to attach data to an object that somebody else owns,
such as measurements for an element on the page.

A `WeakMap` cannot list its keys, because the answer would depend on when the
collector last ran.[^weakmap] It also cannot bound a cache keyed by a string id,
because a string is not allowed as a key.

A _WeakRef_ holds one object weakly, and `deref()` returns it or `undefined`. A
_FinalizationRegistry_ asks for a callback after an object is collected. Both
work in all three engines since April 2021, and MDN advises to avoid them where
possible. Collection may happen much later than you expect or not at all, and it
differs between engines and versions.[^weakref] So they are a last resort, for
example to trim an optional cache. Never put required cleanup in a finalizer,
which is the callback, because it may never run.

### Keeping it fixed

#### One handle for cleanup

`AbortController` is an object with a `signal` and an `abort()` method. Pass the
signal to `addEventListener`, and one `abort()` removes every listener that got
it, in all three engines. `fetch` accepts a signal too.[^abort] Timers and most
subscriptions do not, so hang their cleanup on the signal's `abort` event.

```ts
type Prices = { subscribe(show: (price: number) => void): () => void };

function openPrices(prices: Prices): void {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Live price");
  dialog.innerHTML = `<output></output>
    <form method="dialog"><button>Close</button></form>`;
  const output = dialog.querySelector("output")!;

  const handle = new AbortController();
  const { signal } = handle;

  const fit = () => (dialog.style.maxHeight = `${innerHeight - 32}px`);
  window.addEventListener("resize", fit, { signal });
  const timer = setInterval(
    () => (output.title = new Date().toISOString()),
    1000,
  );
  const unsubscribe = prices.subscribe(price => (output.value = String(price)));

  signal.addEventListener("abort", () => {
    clearInterval(timer);
    unsubscribe();
    dialog.remove();
  });
  dialog.addEventListener("close", () => handle.abort(), { signal });

  document.body.append(dialog);
  fit();
  dialog.showModal();
}
```

The `close` event fires for the button and for the Escape key, so both routes
clean up.[^abort] Frameworks give you a place to call `abort()`, such as the
function that an effect returns or an unmount hook. The rule is the same in
each: whatever you register when a view appears, you undo when it goes.

#### A test that repeats the action

A leak returns easily, and code review rarely catches it.[^memlab] Two
open-source tools drive a real Chrome browser and compare heap snapshots:

| Tool          | What you write                                    | How it decides                                                 | What its authors report                                                                                       |
| ------------- | ------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| MemLab (Meta) | A scenario: the start page, an action, a way back | Objects created by the action and still alive after going back | Out-of-memory crashes on Facebook.com fell by 50% in the first half of 2021, after work that used it[^memlab] |
| fuite         | Nothing for the default, which follows links      | Objects, listeners, and nodes that grow in step with 7 repeats | In 2021, leaks on all 10 single-page home pages of popular frontend frameworks that it counted[^fuite]        |

In an
[end-to-end test](../../software-engineering/testing/testing-strategy.md#levels-and-sizes)
suite, start with the views users open most often. Fail the test when the count
of a view's own objects keeps rising, not when total memory moves by a few
kilobytes. The browser's own work adds noise.[^fuite]

#### Measuring real users

`performance.measureUserAgentSpecificMemory()` estimates the memory of a page,
including the frames and workers that run in the same process as the page. As of
December 2026 only Chromium browsers have it. It works only in a _cross-origin
isolated_ page over HTTPS, which you get with two response headers, COOP and
COEP.[^measure] Test your third-party content with them before you ship.

In Chrome the result arrives after a garbage collection, so it may take a while.
Its bytes depend on the browser and even the version. Sample at random moments,
send the numbers to your server, and compare them by session length and by
release. A single reading says little.[^measure]

## Trade-offs

No method sees everything, so pick by the question you have.

| Method                     | Answers                             | Costs                                     | Misses                                   |
| -------------------------- | ----------------------------------- | ----------------------------------------- | ---------------------------------------- |
| Heap snapshots by hand     | What holds this object?             | Time and skill                            | Leaks in actions you did not try         |
| Allocation timeline        | Which action leaves objects behind? | A recording, then the same reading work   | The same                                 |
| MemLab or fuite in CI      | Did a known action start to leak?   | A scenario to maintain, a slow test       | Paths no scenario walks, other engines   |
| Memory API from real users | Does memory grow in long sessions?  | Isolation headers, a pipeline for numbers | Firefox and Safari, and the cause itself |

The fixes have costs too. A bounded cache evicts entries, so some requests run
again. A view destroyed on close frees memory, and reopening it takes work
again.

Some leaks are not worth a fix, such as a few bytes of scroll position kept for
each visit.[^fuite] So rank leaks by retained size times how often users repeat
the action.

## Failure modes

### The browser discards the tab

A browser short of memory can _discard_ a background tab: it drops the page and
keeps the tab's title. The page reloads when the user returns. Chrome has done
this under memory pressure for years, and its Memory Saver mode does it more
often. No event tells the page that a discard is coming.[^discard]

So save what the user typed when the page becomes hidden, on `visibilitychange`,
in [browser storage](../browser/browser-storage.md). In Chromium,
`document.wasDiscarded` is `true` after such a reload.[^discard] A discard does
not prove that your page leaks, since other programs use memory too.

### The page crashes on a phone

A discard takes a tab in the background, but a crash can hit the page that the
user is working in.

Devices differ in memory, and a page that runs well on a high-end phone may
crash on a low-end one.[^devtools] A comment in WebKit's bug tracker explains
one such iPhone crash: the system may kill the page's process past a soft limit
when memory is short. Safari reloads the page, and if it dies again, shows "A
problem repeatedly occurred". It does not happen every time.[^webkit] The user
sees a reload, and an error tracker inside the page is likely to record nothing.

Chrome can report it from outside the page. With a reporting endpoint named
`default` set in a response header, a crash report arrives with the reason `oom`
when the page ran out of memory.[^crash]

## Worked example

**The situation.** A support team works in a single-page app all day. Each agent
opens about 150 tickets in a shift, each in a dialog. By afternoon the tab is
slow. All sizes here are givens of the exercise. A closed dialog that is not
freed keeps 1.5 MB. Each ticket's data takes 200 KB.

**Step 1 — Confirm.** Open and close one ticket 7 times, with a collection
before and after. Memory rises and does not return. One ticket is enough to test
the view, so the data cache cannot explain this growth.

**Step 2 — Find the holder.** Compare two snapshots around 7 more rounds.
Suppose the count of detached `<dialog>` elements grew by 7. The retaining path
of one reads `window` → `resize` listeners → `fit` → closure → dialog. At 1.5 MB
per ticket, 150 tickets keep 225 MB.

**Step 3 — Cut every path.** Removing that listener may not be enough, because a
timer and a subscription also refer to the dialog. Try it below. The figure is a
simulation with invented sizes, not a measurement of your browser.

```figure
name: dialog-leak
alt: A simulation of opening and closing a dialog up to eight times. Switches
  choose which cleanups run. A graph shows the memory that stays after each close
  and which references hold each dialog.
guide:
  - "**Open and close** runs one round: a dialog opens, reads a new record into a
    cache, and closes."
  - "**The three cleanup boxes** remove the resize listener, clear the timer, and
    unsubscribe. They act on later rounds only, because a fix in code does not
    free what already leaked."
  - "**Bound the cache** keeps only the 3 newest records, and drops old ones at
    once."
  - "**Each column** is one round. The solid block is dialogs that stayed, and
    the outlined block is the cache, both as totals after that round."
  - "**The letters under a column** say what holds that round's dialog: L for
    listener, T for timer, S for subscription. The word freed means nothing
    holds it."
  - "Three rounds with no cleanup have already run."
  - "Try this: tick the listener and timer boxes and run two rounds. The
    dialogs stay. Then tick unsubscribe and watch the solid block stop growing."
```

_Figure: A closed dialog is freed only when every path to it is cut._

The third column opens at 1.35 MB: three dialogs of 0.40 MB and three cached
records of 0.05 MB. Tick the listener and timer boxes, and rounds 4 and 5 still
add a full dialog each. Their letter is a lone S, so one holder costs as much as
three did. Tick unsubscribe, and round 6 says freed. The solid block does not
shrink, because the first five dialogs are still held.

The fix is one `AbortController` per dialog, as in the code above, so that all
three registrations end with the same `abort()`.

**Step 4 — Bound the data.** The ticket cache is a second, separate growth. A
shift of 150 tickets holds 150 × 200 KB = 30 MB. An eviction rule that keeps the
20 most recently used tickets holds 4 MB. The cost is a new request when an
agent returns to an older ticket.

**Step 5 — Keep it fixed.** Add a scenario that opens and closes a ticket 7
times, and fail it when detached dialogs remain. Seven rounds are cheap, and
they catch the next listener that somebody adds without cleanup.

**What this did not solve.** The test covers one view in one engine. Leaks in
other views, or in a third-party widget, need their own scenario or
[field data](../frontend-in-practice/monitoring-real-users.md).

**Result.** Cutting three references removes 225 MB of growth per shift in this
exercise, and a cache bound removes another 26 MB.

## In an interview

Bring it up when a design has a page that stays open for hours, such as a
[dashboard](../interview-problems/live-dashboard.md), a chat, an editor, or a
point-of-sale screen. Say it like this:

> "The page never reloads, so anything a closed view leaves referenced piles up.
> I would give each view one abort handle for its listeners and timers, bound
> every cache, and add a repeated open and close test. For production I would
> watch memory by session length and crash reports."

Likely follow-ups:

- **"How do you find a leak?"** Repeat the action, compare heap snapshots, and
  read the retaining path of an object that should be gone.
- **"JavaScript has a garbage collector. How can it leak?"** The collector keeps
  what is reachable, and a forgotten reference keeps things reachable.
- **"Would you use `WeakRef`?"** Rarely. Explicit cleanup is predictable, and
  collection timing is not.

## Self-check

<details>
<summary>You removed a panel from the DOM. Why can it still use memory?</summary>

Removing it cuts only the arrow from the document. A variable, listener, timer,
or cache may still reach it or one of its children.

</details>

<details>
<summary>An object has a small shallow size and a large retained size. What does that tell you?</summary>

It is small itself, but it is the only holder of much more. Cutting the path to
it would free all of that.

</details>

<details>
<summary>Why repeat an action seven times instead of once?</summary>

One round mixes leaks with one-time setup and browser noise. Objects whose count
grows in step with the number of rounds follow the action.

</details>

## Related

- [Garbage Collection](../../software-engineering/runtime-and-performance/garbage-collection.md)
  — how the collector decides what to free and what it costs.
- [Profiling](../../software-engineering/runtime-and-performance/profiling.md#memory-profiles)
  — the same questions about memory on a server.
- [Events in the DOM](../browser/dom-events.md#one-listener-for-many-elements) —
  delegation replaces many listeners with one.
- [Long Lists and Virtualization](./list-virtualization.md) — keeps a feed from
  adding elements forever.
- [Caching](../../system-design/core-concepts/caching.md#eviction) — the rules
  that bound a cache.

## Sources

[^gmail]:
    J. McCutchan and L. Lee, "Effectively managing memory at Gmail scale."
    web.dev, 2013. <https://web.dev/articles/effectivemanagement>

[^memlab]:
    L. Gong and G. Conner, "MemLab: An open source framework for finding
    JavaScript memory leaks." Engineering at Meta, 2022.
    <https://engineering.fb.com/2022/09/12/open-source/memlab/>

[^fuite]:
    N. Lawson, "Introducing fuite: a tool for finding memory leaks in web
    apps." 2021.
    <https://nolanlawson.com/2021/12/17/introducing-fuite-a-tool-for-finding-memory-leaks-in-web-apps/>
    Also the fuite README, accessed December 2026.
    <https://github.com/nolanlawson/fuite>

[^terms]:
    M. Kearney, "Memory terminology." Chrome DevTools documentation. Accessed
    December 2026.
    <https://developer.chrome.com/docs/devtools/memory-problems/get-started>

[^bleak]:
    J. Vilk and E. D. Berger, "BLeak: Automatically Debugging Memory Leaks in
    Web Applications." PLDI, 2018. <https://jvilk.com/assets/pdf/bleak.pdf>

[^devtools]:
    K. Basques, "Fix memory problems," and M. Kearney, "How to Use the
    Allocation Timeline Tool." Chrome DevTools documentation. Accessed
    December 2026. <https://developer.chrome.com/docs/devtools/memory-problems>
    <https://developer.chrome.com/docs/devtools/memory-problems/allocation-profiler>
    Also B. Nowierski and J. Miller, "Detached window memory leaks." web.dev.
    <https://web.dev/articles/detached-window-memory-leaks>

[^snapshots]:
    M. Kearney and S. Emelianova, "Record heap snapshots." Chrome DevTools
    documentation, 2026.
    <https://developer.chrome.com/docs/devtools/memory-problems/heap-snapshots>

[^abort]:
    MDN, "EventTarget: addEventListener()," "AbortController," and "The Dialog
    element." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog>
    <https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener>
    <https://developer.mozilla.org/en-US/docs/Web/API/AbortController> Versions
    for the `signal` option are from MDN browser-compat-data 8.1.14: Chrome 90,
    Firefox 86, Safari 15.
    <https://unpkg.com/@mdn/browser-compat-data@8.1.14/data.json>

[^weakmap]:
    MDN, "WeakMap." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakMap>

[^weakref]:
    MDN, "WeakRef" and "FinalizationRegistry." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakRef>
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/FinalizationRegistry>

[^measure]:
    B. Kenny and U. Degenbaev, "Monitor your web page's total memory usage with
    measureUserAgentSpecificMemory()." web.dev, 2020.
    <https://web.dev/articles/monitor-total-page-memory-usage> Support status
    from webstatus.dev, accessed December 2026.
    <https://webstatus.dev/features/measure-memory>

[^discard]:
    P. Walton, "What developers need to know about Chrome's Memory and Energy
    Saver modes." Chrome for Developers. Accessed December 2026.
    <https://developer.chrome.com/blog/memory-and-energy-saver-mode> Also "Page
    Lifecycle API."
    <https://developer.chrome.com/docs/web-platform/page-lifecycle-api> Support
    for `wasDiscarded` is from MDN browser-compat-data 8.1.14.
    <https://unpkg.com/@mdn/browser-compat-data@8.1.14/data.json>

[^webkit]:
    WebKit Bugzilla, "Bug 279637: [iOS 18.1 Beta] WebKit crashes when visiting
    heavy page," report and comment 2. 2024.
    <https://bugs.webkit.org/show_bug.cgi?id=279637>

[^crash]:
    MDN, "CrashReport." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/CrashReport> Also Chrome
    for Developers, "Monitor your web application with the Reporting API."
    <https://developer.chrome.com/docs/capabilities/web-apis/reporting-api>
