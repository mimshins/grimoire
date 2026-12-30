---
title: Tasks, Microtasks, and Frames
summary:
  How a browser orders your JavaScript, promise callbacks and drawing on one
  thread, why a slow function freezes the page, and how to give the thread back.
type: concept
status: reviewed
tags: [browser, performance, latency, concurrency]
last-verified: 2026-12-30
aliases: [browser event loop, main thread scheduling]
terms:
  Main thread: "#one-thread-for-everything"
  Microtask: "#tasks-and-microtasks"
  Frame budget: "#where-a-frame-fits"
  requestAnimationFrame: "#where-a-frame-fits"
  Long task: "#long-tasks"
  Yielding to the main thread: "#giving-the-thread-back"
  Debounce: "#doing-less-later-or-once"
  Throttle: "#doing-less-later-or-once"
requires:
  - ../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md
---

# Tasks, Microtasks, and Frames

## TL;DR

- One thread runs your JavaScript, handles input, and draws the page. While one
  function runs, the other two wait.
- The browser takes one **task** from a queue, runs it, and then runs every
  **microtask**, such as a promise callback. So a callback on an already
  resolved promise always runs before the next timer.
- Drawing happens between tasks. A 60 Hz screen offers a new frame every 16.7 ms
  and a 120 Hz screen every 8.3 ms.
- A **long task** takes more than 50 ms. Cut long work into pieces and yield
  between them, or move it off the thread.
- **Debounce** waits for a pause, and **throttle** caps the rate. Both run your
  code less often, but neither makes one run shorter.

## Why it matters

Suppose each keystroke in a search box filters a long list for 300 ms. The
letters appear late, and a click on another button does nothing for a while. The
server is fine and the network is idle. The page is slow because one function
holds the only thread that could show the next letter.

The same rule explains why a timer of zero runs after a promise callback that
you wrote later in the code. To predict both, you need to know what the browser
runs next.

## How it works

### One thread for everything

A _thread_ is one sequence of instructions that runs step by step. The **main
thread** is the one where almost all of a page's JavaScript runs, and most of
the browser's tasks for the page, drawing included[^weblong]. A _handler_, or
_callback_, is a function that you give to the browser to call later, for
example on a click.

The browser organizes that thread as an
[event loop](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#the-event-loop).
The HTML standard defines the browser's version[^html-loop]. It differs from a
server's loop mainly because it also has to draw.

A function on this thread runs to completion[^weblong]. Nothing interrupts it to
handle a click or to update the screen. Some work does happen elsewhere. A
[web worker](./web-workers.md) is a second thread for your own code, and it
cannot touch the page. Browsers can also move some animations and scrolling off
the main thread, which
[layout, paint, and compositing](./layout-paint-composite.md#three-kinds-of-work)
explains.

### Tasks and microtasks

A **task** is one unit of work that the loop picks up, such as running a script,
dispatching a click, or firing a timer. Tasks wait in _task queues_. A
**microtask** is a small callback that waits in a separate queue and runs as
soon as the current JavaScript finishes. Promise callbacks, the code after an
`await`, and functions passed to `queueMicrotask` are microtasks.

In plain words, the standard's loop repeats these steps[^html-loop]:

1. Choose a task queue that has a task ready, and take its first ready task.
2. Run the task to the end.
3. Run a _microtask checkpoint_: run microtasks until that queue is empty,
   including the ones that microtasks add.
4. Separately, whenever the screen can show a new picture, queue a task that
   draws one.

```mermaid
flowchart TD
    accTitle: The browser's event loop
    accDescr: The loop takes one task, runs it, empties the microtask queue, and returns to the task queues. The display adds a rendering task to those queues when it can show a new frame.
    Q["Task queues"] -->|take one| T["Run the task"]
    T --> M["Run all microtasks"]
    M --> Q
    D["Display is ready"] -->|adds a rendering task| Q
```

_Figure: One task, then every microtask, then the next choice. Drawing is one of
the choices, so it can never cut into a task._

The order between two queues is the browser's choice. The standard keeps tasks
from one source, such as timers, in order, but lets a browser prefer input over
other work[^html-loop]. The order between a task and its microtasks is fixed.

That answers the first surprise:

```ts
setTimeout(() => console.log("timer"), 0);
Promise.resolve().then(() => console.log("promise"));
console.log("script");
// script, promise, timer
```

The whole script is one task. The timer only queues a later task, while the
promise queues a microtask that runs when this task ends.

A microtask also runs in the middle of a dispatch, as soon as no JavaScript is
left running[^html-loop]. For a real user click with two listeners, the first
listener's microtasks run before the second listener. When your own code calls
`button.click()`, your function is still running, so both listeners go first.

#### Microtasks can starve drawing

The checkpoint ends only when the queue is empty. A function that calls
`queueMicrotask` on itself forever stops every task and every frame. The
standard warns that many microtasks block rendering just as synchronous code
does[^html-timers].

The quiet form of this bug is `await` in a loop over data that is already in
memory. Each `await` of a settled promise queues only a microtask, so the loop
never lets the browser draw. Add such an `await` for every row of the 300 ms
search filter, and the page is as frozen as before. A 60 Hz screen could have
shown about 18 frames in that time, and it shows none.

#### Timers are a lower bound

`setTimeout(f, 100)` means "queue a task for `f` after at least 100 ms". The
task still waits for its turn. Browsers also add delay on purpose:

- **Nesting.** A timer set from a timer counts one level deeper. Past five
  levels, the standard turns a delay below 4 ms into 4 ms[^html-timers]. WebKit,
  the engine of Safari, does so only after ten levels[^webkit-timer].
- **Hidden pages.** Browsers slow timers in background tabs to save power.
  Firefox on desktop uses a minimum of 1 second[^mdn-timeout]. Chrome checks
  timers about once a second. For long timer chains it can go to once a minute,
  after a page is hidden for 5 minutes[^chrome-timers].

So never count time by counting timer calls. Read a clock such as
`performance.now()` and compute from it. For
[live updates](../interview-problems/live-dashboard.md#solution-2--one-stream-and-canvas-once-a-frame)
in a background tab, let the server push them over an open connection.

### Where a frame fits

A _frame_ is one complete picture on the screen. The _refresh rate_ is how many
times a second the display can show a new one. The **frame budget** is the time
between two chances:

| Refresh rate | Time between frames  |
| ------------ | -------------------- |
| 60 Hz        | 1,000 ÷ 60 = 16.7 ms |
| 120 Hz       | 1,000 ÷ 120 = 8.3 ms |

Your code gets only part of that, because the browser also has to compute styles
and positions and paint pixels. Google's RAIL performance guide suggests about
10 ms of the 16 ms at 60 Hz for your work[^rail]. That is guidance for planning,
and the real share depends on the page and the device.

The standard calls each chance to show a picture a _rendering opportunity_. The
browser decides how often they come. It may drop a page that cannot keep up from
60 to 30 a second. A hidden page may get 4 a second or less[^html-loop]. As of
December 2026, Safari also schedules main-thread drawing at 60 Hz on 120 Hz
screens. Some of its animations run faster outside that thread[^webkit].

A rendering task does its steps in a fixed order[^html-loop]. It handles resize
and scroll events, runs `requestAnimationFrame` callbacks, computes styles and
layout, and then shows the result.

**`requestAnimationFrame`** asks the browser to call a function in step 2 of the
next rendering task. It is the place to change what the next frame shows. It
fires once, so an animation asks again each time. It receives a timestamp, and
most browsers pause it in background tabs[^mdn-raf].

```ts
const bar = document.querySelector<HTMLElement>("#bar")!;
let start: number | undefined;

function frame(now: number) {
  start ??= now;
  const done = Math.min((now - start) / 500, 1); // 500 ms at any refresh rate
  bar.style.transform = `scaleX(${done})`;
  if (done < 1) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

Move by elapsed time, as above. A fixed step per call runs twice as fast on a
screen that calls twice as often[^mdn-raf]. Also honor the user's
["reduce motion" setting](../css-and-layout/motion-and-transitions.md#people-who-need-less-motion)
before you animate anything large.

Because drawing comes after the callbacks, reading a size there can force the
browser to compute layout early. That is
[forced synchronous layout](./layout-paint-composite.md#reading-that-forces-layout).

Try the order yourself. Guess all seven lines before you step.

```figure
name: loop-stepper
alt:
  A click handler that sets two timers, a frame callback, and a chain of two
  promises. Buttons record a guess of the printing order and step through the
  queues one callback at a time.
guide:
  - "**The code** is the click handler. Each `log` call prints one line."
  - "**Running now** names the one thing that holds the thread."
  - "**Microtask queue, waiting tasks, and frame callbacks** show what is queued
    and has not run yet."
  - "**The table** pairs your guess with what printed. A wrong line is marked
    `(miss)`."
  - "**Frame comes** moves the frame between the timer tasks. The browser makes
    this choice in real life, so all three settings are legal."
  - "**The model is simplified.** Each step is one callback, and no other work
    competes for the thread."
  - "**Try this.** Guess, then step to the end. Move the frame and step again,
    and watch which lines never change places."
```

_Figure: Microtasks have a fixed place in the order. A frame does not have a
fixed place among timers._

After your run, look at `t1 then` and `t2`. When `t1` starts, `t2` is already in
the queue and `t1 then` does not exist yet. `t1 then` still prints first,
because it is a microtask and `t2` needs a new task. Only `frame` moves when you
change the setting. So code must not depend on a timer running before or after
the next frame.

### Long tasks

A **long task** is one that takes more than 50 ms. The Long Tasks API reports
them, and as of December 2026 only Chromium has it[^bcd]. The number comes from
a response target[^longtasks]. The RAIL guide says that a reaction within 100 ms
feels immediate[^rail]. An input may arrive just after a task started. If no
task runs longer than 50 ms and the browser takes the input next, it waits at
most 50 ms. Then 50 ms remain to handle it[^longtasks].

So 50 ms is a ceiling derived from a design goal, and it is not a law of human
perception. It is also far longer than a frame. A 40 ms task is not "long", yet
it skips two frames of a 60 Hz animation.

The time above 50 ms is the task's _blocking period_[^weblong], so a 300 ms task
has 250 ms of it. A click that arrives 20 ms into that task waits 280 ms before
its handler starts, and the 100 ms target is already missed. The
[Interaction to Next Paint](../web-performance/core-web-vitals.md#responding)
metric measures the delay that users see, and it has its own place in this
handbook.

### Giving the thread back

To **yield** to the main thread is to end the current task early and continue in
a later one. Between the two, the browser can handle input and draw. An `await`
on an already resolved promise does not yield, because the rest of the function
is a microtask. A new task is needed.

`scheduler.yield()` returns a promise that resolves in a new task. Its
continuation goes ahead of other new tasks of the same priority, so your work
does not move to the back of the line[^mdn-yield]. `scheduler.postTask()` queues
a new task with one of three priorities: `user-blocking`, `user-visible` (the
default), or `background`. A task can also be cancelled through an
`AbortSignal`, the platform's standard cancel switch[^mdn-yield].

| Tool                    | Chromium | Firefox | Safari        |
| ----------------------- | -------- | ------- | ------------- |
| `scheduler.postTask()`  | 94       | 142     | No            |
| `scheduler.yield()`     | 129      | 142     | No            |
| `requestIdleCallback()` | 47       | 55      | Behind a flag |
| `isInputPending()`      | 87       | No      | No            |

The table gives the first version with support, as of December 2026[^bcd].
Because Safari lacks `scheduler.yield()`, you need a fallback:

```ts
function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?(): Promise<void> } })
    .scheduler;
  return scheduler?.yield?.() ?? new Promise(done => setTimeout(done, 0));
}
```

The fallback still yields, but its continuation waits behind tasks that are
already queued[^weblong]. In a long loop it also pays the 4 ms nesting
delay[^html-timers].

Do not yield after every tiny step, since each yield has a cost. With the
fallback, one yield per row over 6,000 rows would wait about 6,000 × 4 ms = 24
seconds, for 300 ms of work. Work until a time slice is used up, then
yield[^weblong]. A single yield also does not promise that a frame was drawn. To
show a loading indicator first, call `requestAnimationFrame`, and start the slow
work from a timer set inside it.

`requestIdleCallback()` is for work that can wait, such as warming a cache. The
browser calls it when the thread has nothing else to do, and passes a deadline
of at most 50 ms[^ric]. A busy page may not be idle for a long time, so pass a
`timeout` for work that must happen. A hidden page may get an idle period only
every 10 seconds[^ric]. For a change that the next frame must show, use
`requestAnimationFrame` instead.

`navigator.scheduling.isInputPending()` was Chromium's way to ask "is the user
waiting?" before yielding. Google's web.dev guide now says not to use it. It can
wrongly answer "no", and input is not the only reason to yield[^weblong]. MDN
says that newer `scheduler` methods such as `yield()` supersede
it[^mdn-pending].

### Doing less, later, or once

Some events fire far more often than you can use: typing, scrolling, resizing,
pointer movement. Two patterns reduce how often your code runs[^mdn-debounce].

A **debounce** waits until the events stop for a set time, then runs once. A
**throttle** runs at most once in each interval while the events continue. This
client-side throttle is a cousin of
[rate limiting](../../system-design/reliability/rate-limiting.md) on a server.

```ts
function debounce<A extends unknown[]>(run: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms, ...args);
  };
}
```

Someone types 12 letters, one every 150 ms, so 1,650 ms pass before the last. A
200 ms debounce runs once, at 1,850 ms, and sees the whole word. A simple
throttle runs on the first event and then ignores the next 200 ms of events. It
runs at 0, 300, 600, and so on to 1,500. That is six runs, and none of them sees
the last letter. If the final value matters, a throttle needs one more run at
the end.

A debounced save can be lost when the user leaves before the pause ends. So also
save when the page becomes hidden, using the `visibilitychange` event. For a
visual update, a good throttle is one run per frame: set a flag, call
`requestAnimationFrame`, and ignore events until that callback runs.

| You want                                | Use                              |
| --------------------------------------- | -------------------------------- |
| The final value, after the user pauses  | Debounce                         |
| Steady progress while events continue   | Throttle                         |
| A visual update that follows the scroll | One run per frame                |
| To know when something enters the view  | `IntersectionObserver`, no timer |

A scroll handler also has a second cost, because scrolling may have to wait for
it. [Passive listeners](./dom-events.md#scrolling-must-not-wait) fix that.

## Trade-offs

| Way to handle heavy work | You gain                         | You pay                                       |
| ------------------------ | -------------------------------- | --------------------------------------------- |
| Do it in one task        | Simple code and consistent state | The page freezes for the whole run            |
| Slice it and yield       | Input and frames get through     | State can change between slices               |
| Wait for idle time       | No competition with the user     | No promise about when it runs                 |
| Debounce or throttle     | Fewer runs                       | Added delay, and each run is as long          |
| Move it to a web worker  | The main thread stays free       | Copying data, messages, no access to the page |

Start by asking whether the work is needed at all. Then move pure computation to
a [worker](./web-workers.md), and slice what has to touch the page.

Yielding turns one step into several, so other code runs in between. The user
may type again or delete the row that you are processing. Check after every
`await` that the work is still wanted.

## Worked example

**The situation.** A page filters 6,000 rows in the browser and shows the first
20 matches. Testing one row takes 0.05 ms, and updating the 20 rows is
negligible. A user types 12 characters, one every 150 ms. You want each letter
to appear without a visible wait. These are givens of the exercise, not
measurements.

**Step 1 — Find the task.** One filter takes 6,000 × 0.05 = 300 ms. That is six
times the long task limit. Keys arrive every 150 ms and each needs 300 ms of
work, so the queue grows. The twelfth keystroke waits 1,650 ms before the page
handles it.

**Step 2 — Debounce, and see what it leaves.** With a 200 ms debounce, the
filter runs once, after the last key. Typing is smooth, and the result appears
2,150 ms after the first key. The run is still 300 ms long, so a key or a click
during it still waits.

**Step 3 — Slice the run.** Yield after every 10 ms of work, which is 200 rows.
The filter becomes 30 slices, and an input waits at most about 10 ms. That also
leaves room in a 16.7 ms frame for the browser to draw.

**Step 4 — Cancel stale runs.** A new letter makes the old run useless. Each run
aborts the one before it and checks after each yield.

```ts
declare const rows: string[];
declare function show(hits: string[]): void; // also updates a role="status" count
const input = document.querySelector<HTMLInputElement>("#search")!;
let current: AbortController | undefined;

async function search(query: string) {
  current?.abort();
  const run = (current = new AbortController());
  const hits: string[] = [];
  let sliceStart = performance.now();
  for (const row of rows) {
    if (row.includes(query)) hits.push(row);
    if (performance.now() - sliceStart < 10) continue;
    await yieldToMain();
    if (run.signal.aborted) return;
    sliceStart = performance.now();
  }
  show(hits.slice(0, 20));
}
input.addEventListener("input", () => void search(input.value));
```

**Step 5 — Compare.** The numbers come from a simple model of one thread in
`scripts/experiments/tasks-microtasks-frames.ts`.

| Approach                    | Longest task | Result shown after the first key |
| --------------------------- | ------------ | -------------------------------- |
| Filter on every key         | 300 ms       | 3,600 ms                         |
| Debounce 200 ms             | 300 ms       | 2,150 ms                         |
| Slice and cancel            | 10 ms        | 1,950 ms                         |
| Same, `setTimeout` fallback | 10 ms        | at least 2,026 ms                |

The fallback row uses Safari's rule, because Safari is the browser that needs
the fallback. It adds 4 ms to 19 of the 29 yields, because the first ten have no
forced delay[^webkit-timer]. By the standard's rule only the first six are free,
and the result comes after at least 2,042 ms.

**Step 6 — Name what this did not solve.** Sliced filtering shows nothing new
until the user pauses for 300 ms, because each letter cancels the run. It also
spends CPU on runs that are thrown away. If partial results matter, show the
matches found so far at each slice. If the data grows ten times, a full run
takes 3 seconds. Then move the filter to a worker or ask a server.

**The result.** Slicing plus cancelling takes the longest task from 300 ms to 10
ms, and the final list arrives sooner than with a debounce.

## In an interview

**Bring it up when** the question is about a frozen page, about the printing
order of promises and timers, or about an
[autocomplete box](../interview-problems/autocomplete-box.md).

**Say it in one breath:** "The page has one main thread. It runs a task, then
all microtasks, and can draw only between tasks. So I keep tasks short, yield in
long loops, and move heavy computation to a worker."

**Expect these follow-ups:**

- Why does a promise run before `setTimeout(f, 0)`?
- `await` in a loop did not fix the freeze. Why?
- What changes in a browser without `scheduler.yield()`?

## Self-check

<details>
<summary>A click handler calls <code>setTimeout(a)</code>, then <code>queueMicrotask(b)</code>, then logs <code>c</code>. What is the order?</summary>

`c`, `b`, `a`. The handler finishes first. Its microtask runs at the checkpoint,
and the timer needs a later task.

</details>

<details>
<summary>Why can a chain of microtasks freeze a page when a chain of timers does not?</summary>

The checkpoint runs until the microtask queue is empty, so a chain never lets
the loop move on. Each timer is a separate task, so input and rendering can run
between two of them.

</details>

<details>
<summary>Where does the number 50 in "long task" come from?</summary>

From a goal of responding within 100 ms. An input that runs next waits for at
most one 50 ms task, which leaves 50 ms to handle it.

</details>

## Related

- [Event Loops and Thread Pools](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md)
  — the same idea on a server, with pools and lightweight threads.
- [From HTML to Pixels](./html-to-pixels.md) — what the tasks of a page load
  build before the first frame.
- [Layout, Paint, and Compositing](./layout-paint-composite.md) — the work that
  shares the frame budget with your code.
- [Events in the DOM](./dom-events.md) — how one click reaches several
  listeners.
- [Web Workers](./web-workers.md) — a second thread for work that would not fit.

## Sources

[^html-loop]:
    WHATWG. "HTML Standard: Event loops, and Clean up after running script."
    Living standard.
    <https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model>
    Accessed December 2026.

[^html-timers]:
    WHATWG. "HTML Standard: Timers and microtask queuing." Living standard.
    <https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers>
    Accessed December 2026.

[^webkit-timer]:
    WebKit. "DOMTimer.cpp," `maxTimerNestingLevelForOneShotTimers`.
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/DOMTimer.cpp>
    Accessed December 2026.

[^weblong]:
    Wagner and Kenny. "Optimize long tasks." web.dev, updated December 2024.
    <https://web.dev/articles/optimize-long-tasks>

[^mdn-timeout]:
    MDN. "Window: setTimeout() method."
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout>
    Accessed December 2026.

[^chrome-timers]:
    Archibald. "Heavy throttling of chained JS timers beginning in Chrome 88."
    Chrome for Developers, 2021.
    <https://developer.chrome.com/blog/timer-throttling-in-chrome-88>

[^rail]:
    Google. "Measure performance with the RAIL model." web.dev.
    <https://web.dev/articles/rail> Accessed December 2026.

[^webkit]:
    Quint. "Threaded Animations in Safari 27.3." WebKit Blog, 2026.
    <https://webkit.org/blog/18684/threaded-animations-in-safari-27-3/>

[^mdn-raf]:
    MDN. "Window: requestAnimationFrame() method."
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame>
    Accessed December 2026.

[^longtasks]:
    W3C Web Performance Working Group. "Long Tasks API."
    <https://www.w3.org/TR/longtasks-1/> Accessed December 2026.

[^mdn-yield]:
    MDN. "Scheduler: yield() method" and "Scheduler: postTask() method."
    <https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/yield>
    <https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/postTask>
    Accessed December 2026.

[^bcd]:
    MDN. "browser-compat-data: api/Scheduler.json, api/Scheduling.json,
    api/Window.json, api/PerformanceLongTaskTiming.json."
    <https://github.com/mdn/browser-compat-data/tree/main/api> Accessed
    December 2026.

[^ric]:
    W3C Web Performance Working Group. "requestIdleCallback(): Cooperative
    Scheduling of Background Tasks."
    <https://w3c.github.io/requestidlecallback/> Accessed December 2026.

[^mdn-pending]:
    MDN. "Scheduling: isInputPending() method."
    <https://developer.mozilla.org/en-US/docs/Web/API/Scheduling/isInputPending>
    Accessed December 2026.

[^mdn-debounce]:
    MDN. "Glossary: Debounce" and "Glossary: Throttle."
    <https://developer.mozilla.org/en-US/docs/Glossary/Debounce>
    <https://developer.mozilla.org/en-US/docs/Glossary/Throttle> Accessed
    December 2026.
