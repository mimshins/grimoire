---
title: Web Workers
summary:
  A web worker runs JavaScript on a second thread so that the page can keep
  responding, at the price of starting it and sending data back and forth.
type: concept
status: reviewed
tags: [performance, concurrency, web]
last-verified: 2026-12-30
aliases: [web worker, worker thread (browser)]
terms:
  Dedicated worker: "#a-second-thread-without-the-page"
  Structured clone: "#messages-are-copies"
  Transferable object: "#moving-instead-of-copying"
  SharedArrayBuffer: "#moving-instead-of-copying"
  Shared worker: "#other-kinds-of-worker"
  Worklet: "#other-kinds-of-worker"
requires:
  - ./tasks-microtasks-frames.md
---

# Web Workers

## TL;DR

- A _web worker_ runs a script on its own thread. A long computation there does
  not stop clicks or painting on the page.
- A worker has no access to the page's elements. The two sides talk by sending
  messages, and a message is normally a **copy** of the data.
- Copying costs time on both threads and grows with the data. Some objects, such
  as raw byte buffers, can be **moved** instead.
- Use a worker when the computation is long and the messages are small. When the
  work splits easily into short steps, pausing on the main thread is simpler.

## Why it matters

A page runs its JavaScript, handles input and draws the screen on one
[main thread](./tasks-microtasks-frames.md#one-thread-for-everything). While a
function runs there, nothing else does. A search that filters a table for 600 ms
freezes the page for 600 ms. The typed letter appears late, and any animation
that JavaScript drives stops.

A screen that refreshes 60 times a second needs a new picture about every 16.7
ms, which is the
[frame budget](./tasks-microtasks-frames.md#where-a-frame-fits). Any computation
longer than that costs frames if it runs on the main thread in one piece. A
worker moves the computation to another thread, where it can take as long as it
needs while the main thread keeps drawing.

The price is that the two threads do not share variables. You have to decide
what data crosses between them, and that decision often settles whether a worker
helps at all.

## How it works

### A second thread without the page

A _dedicated worker_ belongs to the script that created it. You give the
constructor a script file. The browser runs it on a separate thread with its own
[event loop](./tasks-microtasks-frames.md) and its own global object[^html].

```ts
const worker = new Worker("/search.worker.js", { type: "module" });
```

The global object in there is not `window`, so much of what page code takes for
granted is missing:

| A worker can use[^available]                | A worker cannot use                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `fetch`, WebSockets                         | The [DOM](./html-to-pixels.md#from-bytes-to-a-tree), which is the page's tree of elements |
| [IndexedDB](./browser-storage.md#indexeddb) | `window` and `document`                                                                   |
| Timers, streams, the Web Crypto API         | `localStorage` and `sessionStorage`[^html]                                                |
| `requestAnimationFrame` (dedicated workers) | Variables and functions of the page's scripts                                             |

So a worker can compute, download and store, but only the page can change the
DOM. All major engines support `type: "module"`, which lets the worker file use
`import`[^webstatus].

Starting a worker is not free. The HTML Standard says workers are "relatively
heavy-weight", with a high start-up cost and a high memory cost for each
one[^html]. The browser has to fetch the script, create a thread and run the
file before the first message is handled. So create a worker once, early or on
first use, and keep it.

For parallel work you can keep a _pool_, a fixed set of workers that take jobs
from a queue. `navigator.hardwareConcurrency` reports how many threads the
machine can run at once, though a browser may report fewer[^cores]. Treat it as
an upper bound, because each idle worker still costs memory.

### Messages are copies

`postMessage` uses the _structured clone_ algorithm, the browser's way of making
a deep copy of a value for another thread. The sending thread serializes the
value, which means it writes it out in a neutral form, before `postMessage`
returns. The receiving thread later rebuilds it in a task on its own event
loop[^html]. Both steps take time on a real thread, one on each side.

Structured clone handles more than JSON does, including `Map`, `Set`, `Date`,
typed arrays, `Blob`, and objects that refer to themselves. It has limits that
surprise people[^clone]:

- Functions and DOM elements throw a `DataCloneError`.
- An instance of your class arrives as a plain object, without its methods or
  private fields.
- Getters and property settings such as "read only" do not survive.

The page sends an instance of its `Order` class, with a price of 40, a quantity
of 3, and a `total()` method. The worker receives the two numbers, and its call
to `order.total()` throws, because the method stayed behind. If the worker sets
its quantity to 5, the page's order still says 3.

The cost grows with the size and shape of the data, because both sides walk the
whole value. In 2019 the web developer Surma sent nested objects between threads
on a 2018 laptop and two Android phones. The length of an object written as JSON
predicted the time well. His advice was that up to 100 KiB stays within a 100 ms
response budget even on the slowest devices. Up to 10 KiB is safe during
JavaScript animation[^surma]. Browsers and devices have changed since, so read
these as a scale and measure your own data.

### Moving instead of copying

A _transferable object_ can be moved to the other thread instead of copied. You
list it in a second argument. The sender loses access at once, and the receiver
takes over the underlying resource[^transfer].

```ts
const bytes = new Uint8Array(8 * 1024 * 1024);
worker.postMessage(bytes, [bytes.buffer]);
console.log(bytes.byteLength); // 0: this side no longer owns the memory
```

An `ArrayBuffer`, which is a plain block of bytes, moves without copying its
contents. Other transferable objects include `ImageBitmap`, `MessagePort`,
`ReadableStream` and `OffscreenCanvas`[^transfer]. A typical list of JavaScript
objects is not transferable. To move it, you first encode it as bytes, and that
encoding costs time too.

A 2011 article on Chrome's developer site sent a 32 MB byte buffer to a worker
and back, on a Core 2 Duo laptop. Firefox was the fastest browser at copying in
that test, and its round trip took 302 ms. With a transfer the same test took
6.6 ms, but the article does not say in which browser[^xfer]. Do not reuse these
numbers today. The difference in kind remains, because a copy touches every byte
and a transfer does not.

#### Shared memory

A `SharedArrayBuffer` is a block of bytes that both threads see at once. Sending
it gives the other side a reference to the same memory, so nothing is copied and
nothing is lost[^sab]. It also brings the
[data races](../../system-design/concurrency-and-transactions/concurrency-primitives.md#races-and-the-critical-section)
of threaded programming. You coordinate with `Atomics`, which reads and writes a
value in one indivisible step. `Atomics.wait` puts a thread to sleep until
another wakes it, and browsers refuse it on the main thread[^sab].

Browsers only allow shared memory on a page that is served securely (HTTPS) and
is
[_cross-origin isolated_](../../system-design/security/cross-origin-requests.md#cross-origin-isolation)[^sab].
The reason is a class of processor attacks, Spectre, that read memory by timing
it[^coi]. The page opts in with two response headers,
`Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`[^coi]. They can
break payment popups, embedded widgets and third-party images, so plan for
that[^coi]. Check `crossOriginIsolated` in code before you create the buffer.

As of December 2026, Chromium alone also has a `Document-Isolation-Policy`
header, which isolates one document without that pair. It came in Chrome 137 on
desktop and in Chrome 146 on Android[^dip].

Copy, transfer, and shared memory differ in who may use the data afterward.
After a copy, each side has its own. After a transfer, only the receiver can.
With shared memory both can, in the same bytes, so they have to coordinate.

### What is worth moving

Compare two times: how long the computation blocks the page, and how long the
page spends writing and reading messages. A worker helps when the first is large
and the second is small. Assume that a copy costs 5 ms per megabyte on each
side, as the worked example does. Sending 8 MB to avoid a 10 ms computation
blocks the page for 40 ms, so it is worse than no worker. Receiving 0.1 MB from
a 600 ms computation blocks it for 0.5 ms.

A good fit has a small question and a lot of work, such as searching data the
worker already holds. A poor fit is a small calculation on large page state. So
let the worker fetch and hold the large input, and send the page only what it
shows.

#### Asking and answering

`postMessage` has no built-in reply. You add one by giving every request an
identifier that the worker copies into its answers. Without it, the page cannot
tell which request an answer belongs to.

```ts
type Reply = { id: number; type: string; rows: string[]; message: string };
type Job = {
  show(rows: string[]): void;
  resolve(): void;
  reject(reason: unknown): void;
};

const jobs = new Map<number, Job>();
let lastId = 0;

async function search(text: string, show: Job["show"], signal: AbortSignal) {
  signal.throwIfAborted();
  const id = ++lastId;
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  jobs.set(id, { show, resolve, reject });
  signal.addEventListener("abort", () => {
    if (!jobs.delete(id)) return; // already finished
    worker.postMessage({ id, type: "cancel" });
    reject(signal.reason);
  });
  worker.postMessage({ id, type: "search", text });
  return promise;
}

worker.onmessage = ({ data }: MessageEvent<Reply>) => {
  const job = jobs.get(data.id);
  if (!job) return; // a late answer to a cancelled request
  if (data.type === "part") return job.show(data.rows);
  jobs.delete(data.id);
  if (data.type === "done") job.resolve();
  else job.reject(new Error(data.message));
};

worker.onerror = () => {
  for (const job of jobs.values()) job.reject(new Error("worker failed"));
  jobs.clear();
};
```

#### Streaming and cancelling

A worker that sends one large answer at the end makes the user wait for all of
it. Send it in _pieces_ instead: the first rows appear early, and each message
costs the main thread a little. Nothing in `postMessage` waits for the reader,
since it queues the message and returns[^html]. A fast producer can therefore
pile up work on the page, which is the
[back-pressure](../../system-design/reliability/backpressure.md) problem. You
can instead transfer a `ReadableStream`, which lets the producing side wait
until the reader asks for more[^streams]. Transfer of streams works in Chromium
and Firefox, and in Safari from version 27[^webkit].

Cancelling needs help from the worker. A "cancel" message is one more task in
its queue, so a worker inside one long loop cannot read it until the loop ends.
The loop therefore has to pause between slices. Here `rows` is data that the
worker holds, and `match` filters one slice of it:

```ts
const running = new Set<number>();

onmessage = async ({ data }) => {
  const { id, type, text } = data;
  if (type === "cancel") return void running.delete(id);
  running.add(id);
  try {
    for (let from = 0; from < rows.length; from += 5000) {
      if (!running.has(id)) return;
      postMessage({ id, type: "part", rows: match(text, from, from + 5000) });
      await new Promise(resolve => setTimeout(resolve)); // let messages in
    }
    postMessage({ id, type: "done" });
  } catch (error) {
    postMessage({ id, type: "error", message: String(error) });
  } finally {
    running.delete(id);
  }
};
```

Past five levels of nested timers, the standard stretches each zero timeout to 4
ms[^html], so make the slices long enough that the pauses do not dominate. An
`AbortSignal` is not among the types that clone or transfer[^clone] [^transfer],
so the code sends its own message.

```mermaid
sequenceDiagram
    accTitle: A search that streams results and is cancelled
    accDescr: The page asks the worker to search. The worker sends rows in pieces. The page cancels, one late piece arrives and is ignored, and the worker stops at its next pause.
    participant P as Page
    participant W as Worker
    P->>W: search, id 1
    W-->>P: part, id 1
    P->>W: cancel, id 1
    W-->>P: part, id 1
    Note over P: id 1 is gone,<br/>so ignore it
    Note over W: next pause:<br/>read cancel, stop
    P->>W: search, id 2
    W-->>P: part, id 2
    W-->>P: done, id 2
```

_Figure: Cancelling is a request, so the page must still ignore answers that
were already on the way._

Request 1 is a search for `lam`, and the user then types a `p`. The page cancels
request 1, but a piece with rows for `lam` is already on its way. Without the
identifier, the page would list those rows under the word `lamp`. The pause
matters as much. If the worker ran one loop of 600 ms, the cancel and the search
for `lamp` would both sit in its queue until the loop ended.

Two other ways stop a worker. `worker.terminate()` kills it immediately, running
code included[^html]. That is certain, but you lose everything the worker held
and pay the start-up cost again. With shared memory, the page can set a flag
with `Atomics.store`, and a loop can read it without pausing at all.

#### Errors

An exception thrown in a worker does not reach a `try` around `postMessage`.
Listen for these:

- `error` on the `Worker` object. It fires when the script fails to load, and
  when an exception goes uncaught inside. For an exception you get the message,
  file and line, but not the thrown value[^html].
- `messageerror`, which fires when a message arrives but cannot be
  rebuilt[^html].
- A rejected promise that nobody handles fires `unhandledrejection` inside the
  worker only[^html]. The page hears nothing, and the user sees a search that
  never finishes.

So catch errors in the worker and send them back as ordinary replies, as the
code above does. In the page, reject every pending job in the `error` handler,
or their promises stay open forever.

### Other kinds of worker

A _shared worker_ is one instance that several tabs, windows or frames of the
same origin connect to, each through its own message port. It suits one
connection to a server that all tabs share. All major engines have it, and
Chrome on Android was the last major browser to add it, in May 2026[^webstatus].

A _worklet_ is a small script that the browser itself calls at a fixed point in
its work, such as producing audio samples. It may run on any thread, including
the main one, and it sees far fewer APIs than a worker[^html]. Audio worklets
work in all major engines. Paint worklets, which draw CSS backgrounds, are
Chromium-only as of December 2026[^webstatus].

A _service worker_ sits between the page and the network so that an application
can work offline, and it belongs to
[Offline-First Web Apps](../rendering-and-architecture/offline-first.md#a-proxy-inside-the-browser).

#### Drawing from a worker

`OffscreenCanvas` is a drawing surface that a worker can use. The page calls
`canvas.transferControlToOffscreen()` and transfers the result, so the drawing
runs off the main thread[^html]. It has worked in all major engines since March
2023[^webstatus]. A canvas is pixels, with no elements inside for a screen
reader to find. So keep the buttons and a text version of the information in the
page.

## Trade-offs

Before adding a worker, consider
[yielding](./tasks-microtasks-frames.md#giving-the-thread-back). You split the
work into short slices and hand the main thread back between them, so the
browser can draw and handle input.

| Approach              | The page stays responsive when | Costs                                        |
| --------------------- | ------------------------------ | -------------------------------------------- |
| Run it in one piece   | It takes a few milliseconds    | Nothing                                      |
| Yield between slices  | Every slice is short           | Longer total time, state may change between  |
| Worker, data copied   | Messages are small             | Start-up, memory, copies, a message protocol |
| Worker, data moved    | The data is already bytes      | The sender loses it                          |
| Worker, shared memory | Rarely any copying is needed   | Isolation headers, data races                |

Yielding is simpler because the data stays where it is. It fails when a step
cannot be split, such as one library call that runs for 300 ms. A worker handles
that, and it can use a second processor core. So start with yielding when the
work splits into short steps and a later finish is acceptable. Choose a worker
when a step cannot be split or the total time matters, provided that the large
data can stay on the worker's side or move there as bytes.

## Worked example

**The situation.** An order dashboard filters 8 MB of rows and totals them when
the user changes a filter. The computation takes 600 ms and returns 0.1 MB to
display. These are givens of the exercise, not measurements of a real system.
The goal is no dropped frames and a filter control that responds at once.

The figure runs one job in five ways. It is a model, and its costs are also
givens. A frame is due every 16.7 ms and takes 4 ms to draw. It counts as
dropped if the next one comes due before drawing can start. A copy costs 5 ms
per megabyte on each side. Worker start-up is left out.

```figure
name: worker-lanes
alt:
  A timeline of one job on the main thread and a worker, with a mark for each
  frame, and a table comparing frames dropped and finish time for five ways of
  running the job.
guide:
  - "**Main and worker lanes** show work on each thread. A solid block is the
    job. An outlined block is time spent writing or reading a copied message."
  - "**Frames lane**: a square is a frame that was drawn, and a cross is a frame
    that was dropped."
  - "**The table** runs the same job all five ways, so you can compare without
    switching. The arrow marks the one drawn above."
  - "**A copied job** returns as much data as it sends."
  - "Moving the data assumes that it is already bytes. Encoding it first would
    add time that the model leaves out."
  - "**Try** a 10 ms job with 8 MB: the copy is now the only way that drops
    frames. Then choose a 600 ms job with 0.1 MB and watch the worker win."
```

_Figure: A worker removes the computation from the main thread but not the cost
of copying its data._

**Step 1 — Measure the problem.** In one piece on the main thread, the job
blocks for 600 ms and drops 34 frames in the model. The user's next click waits
up to that long.

**Step 2 — Try yielding.** With 8 ms slices, no frame is dropped. The finish
moves from 600 to 784 ms, because drawing takes its share between slices. With
40 ms slices the job still drops 24 frames, so "it yields" is not enough on its
own.

**Step 3 — Try a worker that receives the rows each time.** The computation
leaves the main thread. Writing 8 MB now blocks the page for 40 ms when it
sends, and the worker spends another 40 ms reading. The job drops 1 frame and
ends after 681 ms.

**Step 4 — Move the data to where the work is.** The worker fetches the rows
once and keeps them. A filter change then sends a few bytes, and only the 0.1 MB
result comes back, at 0.5 ms per side. In the model this drops no frames and
ends after 601 ms.

The figure always returns as much data as it sends. So its copied worker at 600
ms and 8 MB drops 2 frames, not the 1 of Step 3. Its "data moved" row is the
closest to Step 4.

The script `scripts/experiments/web-workers.ts` gives these numbers:

| Where the job runs          | Frames dropped | Done after |
| --------------------------- | -------------- | ---------- |
| Main thread, one piece      | 34             | 600 ms     |
| Main thread, 40 ms slices   | 24             | 656 ms     |
| Main thread, 8 ms slices    | 0              | 784 ms     |
| Worker, 8 MB sent each time | 1              | 681 ms     |
| Worker that holds the rows  | 0              | 601 ms     |

**Step 5 — Handle the next change.** A new filter makes the running job useless.
Abort it, so the page ignores its late answers and the worker stops at its next
pause. Send rows in pieces. Put a short status such as "214 results" in a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
an element whose changes a screen reader announces, so a screen reader hears it
once and not for every piece.

**What the worker did not solve.** Thousands of result rows still block the main
thread while the page draws them. The held rows use memory in each open tab. And
if the server can filter, asking it may beat downloading 8 MB.

**The result.** A worker that holds the data and accepts cancellation keeps
every frame in the model. It takes 1 ms more than the raw job.

## In an interview

**Bring it up when** the client does real computation. Examples are parsing
large files, searching a local data set and processing images.

**Say it in one breath:** "I'd move the computation to a dedicated worker and
keep the large data there, so only small messages cross. Messages are structured
clones, so big payloads either get transferred as buffers or I rethink what
crosses."

**Then name the cost.** A worker has no DOM, takes time and memory to start, and
turns a function call into a protocol with errors and cancellation.

**Expect these follow-ups:**

- Why not just use `async`? (`await` does not move a computation off the
  thread.)
- How do you cancel a job that is running?
- What happens when you post a 50 MB object?

## Self-check

<details>
<summary>A worker parses 20 MB and posts the whole object back. The page still freezes. Why?</summary>

The result is cloned, so the main thread has to rebuild the whole object, and
that is work proportional to its size. Keep the parsed data in the worker and
send only what the page shows, in pieces. Or encode the result as bytes and
transfer the buffer.

</details>

<details>
<summary>The page sends "cancel" but the worker keeps computing. What is wrong?</summary>

The worker is inside a synchronous loop. The message waits in its queue until
the loop returns. Pause between slices, check a shared flag, or terminate the
worker.

</details>

<details>
<summary>A 10 ms calculation needs 8 MB of page state. Worker or not?</summary>

Not. Copying the state costs more main-thread time than the calculation. In the
model it is 40 ms against 10 ms. Run it on the main thread, or restructure so
that the worker owns the state.

</details>

## Related

- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md) — the event loop
  that a long computation blocks, and yielding as the alternative.
- [Event Loops and Thread Pools](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md)
  — the same problem and pool sizing on the server.

- [Cross-Origin Requests and CSRF](../../system-design/security/cross-origin-requests.md)
  — origins, CORS, and the headers that isolate a page.
- [Back-pressure](../../system-design/reliability/backpressure.md) — what to do
  when the worker produces faster than the page can show.
- [Data Grid](../interview-problems/data-grid.md#solution-3--a-canvas-grid-with-data-in-a-worker)
  — a design where a worker holds the rows of a very large table.
- [Live Dashboard](../interview-problems/live-dashboard.md#solution-3--a-worker-receives-and-draws)
  — a design where a worker receives a stream and draws it.

## Sources

[^html]:
    WHATWG. "HTML Standard" (web workers, web messaging, structured data, web
    storage, timers, script errors, canvas and worklets). Accessed
    December 2026. <https://html.spec.whatwg.org/multipage/workers.html>,
    <https://html.spec.whatwg.org/multipage/web-messaging.html>,
    <https://html.spec.whatwg.org/multipage/structured-data.html>,
    <https://html.spec.whatwg.org/multipage/webstorage.html>,
    <https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html>,
    <https://html.spec.whatwg.org/multipage/webappapis.html>,
    <https://html.spec.whatwg.org/multipage/canvas.html>,
    <https://html.spec.whatwg.org/multipage/worklets.html>

[^available]:
    MDN. "Functions and classes available to Web Workers." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Functions_and_classes_available_to_workers>

[^clone]:
    MDN. "The structured clone algorithm." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm>

[^transfer]:
    MDN. "Transferable objects." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects>

[^surma]:
    Surma. "Is postMessage slow?" surma.dev, 2019.
    <https://surma.dev/things/is-postmessage-slow/>

[^xfer]:
    Bidelman, E. "Transferable objects: Lightning fast." Chrome for
    Developers, 2011.
    <https://developer.chrome.com/blog/transferable-objects-lightning-fast>

[^sab]:
    MDN. "SharedArrayBuffer" and "Atomics.wait()." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer>,
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Atomics/wait>

[^coi]:
    MDN. "Cross-Origin-Opener-Policy," "Cross-Origin-Embedder-Policy," and
    "Window: crossOriginIsolated." Kitamura, E. and Denicola, D. "Why you need
    'cross-origin isolated' for powerful features," web.dev, 2020. Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy>,
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy>,
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated>,
    <https://web.dev/articles/why-coop-coep>

[^dip]:
    Google. "Chrome 137 release notes," with webstatus.dev
    "document-isolation-policy." 2025.
    <https://developer.chrome.com/release-notes/137>,
    <https://webstatus.dev/features/document-isolation-policy>

[^webstatus]:
    webstatus.dev. Feature records for module workers, shared workers,
    OffscreenCanvas, AudioWorklet and paint(). Accessed December 2026.
    <https://webstatus.dev/features/js-modules-workers>,
    <https://webstatus.dev/features/shared-workers>,
    <https://webstatus.dev/features/offscreen-canvas>,
    <https://webstatus.dev/features/audio-worklet>,
    <https://webstatus.dev/features/paint>

[^streams]:
    WHATWG. "Streams Standard," transferable streams. Accessed December 2026.
    <https://streams.spec.whatwg.org/#transferrable-streams>

[^webkit]:
    WebKit. "WebKit Features for Safari 27.0," 2026, with MDN
    browser-compat-data for ReadableStream. <https://webkit.org/blog/18325/>,
    <https://github.com/mdn/browser-compat-data/blob/main/api/ReadableStream.json>

[^cores]:
    MDN. "Navigator: hardwareConcurrency property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Navigator/hardwareConcurrency>
