---
title: Design a Live Dashboard
summary:
  Twelve charts, updated each second, open all day. What decides the design is
  drawing no more than the screen can show, and never letting old data look
  current.
type: problem
status: reviewed
tags: [frontend, performance, accessibility, streams]
last-verified: 2026-12-30
requires:
  - ../browser/tasks-microtasks-frames.md
  - ../../system-design/networking-and-security/realtime-delivery.md
---

# Design a Live Dashboard

## TL;DR

- Keep **one stream** open for all twelve charts. Keep at most a smallest and a
  largest value per pixel column, and redraw on **canvas** at most once a frame.
- The data is small, 120 values a second. History is large, so the client keeps
  only what the screen can show, and a short spike still appears.
- Old data must **look old**. A frozen wall screen with healthy-looking lines is
  the worst failure this design can have.
- Polling with SVG wins for slow updates and few lines. A **worker**, a second
  thread, wins when measurements show that drawing makes the page slow to
  respond.

## The problem

"Operators watch a dashboard with twelve charts of their service, such as
request rate, errors, and latency. It updates every second. It hangs on a wall
all day and also runs on their laptops. Design the frontend."

A **series** is one named stream of numbers over time, such as "latency of
server 3". Each number with its time is a **point**, or **sample**. A chart
draws several series as lines. The _frontend_ is the code that runs in the
browser.

Drawing lines is easy, and time makes the rest hard. A day of per-second data
has far more points than the screen has pixels, yet a one-second spike must stay
visible. The page runs for days, so anything that grows each second fills
memory. Networks drop, laptops sleep, and browsers slow down hidden tabs, while
the charts still look fine. And not everyone can see a line or tell red from
green.

Noor, an operator, glances at the wall at 14:10 and sees calm lines on all
twelve charts. The connection died at 14:03, and the errors began at 14:05.

## Requirements

**It must** show twelve line charts over a chosen range, such as the last hour
or day, and keep them updating. It must show clearly when data is missing or
old. It must work
[by keyboard](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)
and with a _screen reader_, a program that reads the page aloud. An operator
must be able to send a colleague a link to the same view. One failing chart must
not stop the others.

**How well.** These are givens of the exercise:

- 12 charts with 10 series each, one sample per series per second.
- A new sample is on screen within 2 seconds, and clicks on an ordinary laptop
  still respond.
- The page stays open for a week without a reload.
- A laptop is 1440 CSS pixels wide with two device pixels per CSS pixel. The
  wall screen is 3840 wide with one. A _CSS pixel_ is the unit that page layout
  uses, and a _device pixel_ is a real dot on the screen.

**Out of scope:** editing the layout, and collecting metrics and paging people.
Those last two belong to
[Design a Metrics and Alerting System](../../system-design/interview-problems/metrics-system.md).
An alert must fire with every browser closed.

**Assumptions,** each worth saying aloud:

- _A query service exists_ and can return a series for a time range, already
  summarized into intervals. We state the calls we need and leave its inside to
  the other problem.
- _These series are collected every second._ That problem samples every 15
  seconds, so we assume a faster path for the few series on this dashboard.
- _Operators are signed in,_ with a session cookie that the browser sends by
  itself.

## Estimates

**What arrives.** 120 series give 120 points a second[^calc]. As JSON, one
message with all of them is about 3 kB, or 260 MB a day. _Decides:_ the network
is easy, so one connection and one message a second are enough.

**What the screen can show.** On the laptop, three charts in a row leave about
440 CSS pixels for each plot, which is 880 device pixels. On the wall, four in a
row leave about 900. So a plot has about **900 columns** of pixels.

One hour is 3,600 samples per series, or 4 per column. A day is 86,400, or 96
per column. All 120 series for a day are 10 million points. _Decides:_ the
client must reduce the data, and so must the answer from the server.

**How to reduce without hiding spikes.** **Downsampling** means replacing many
points with few. Take one day of latency near 100 ms with a single one-second
spike of 2,000 ms, and reduce it to 900 columns[^calc]:

| Kept for each column of 96 samples | Tallest point drawn |
| ---------------------------------- | ------------------- |
| All samples (86,400 points)        | 2,000 ms            |
| Their average                      | 119 ms              |
| The first one only                 | 110 ms              |
| The smallest and the largest       | 2,000 ms            |

The average and the first sample both erase the spike. In its column, 95 samples
near 100 and one of 2,000 average (95 × 100 + 2,000) ÷ 96, or about 120. The
operator sees a small bump where a request took two seconds.

So we keep **minimum and maximum** per column. A paper showed that four points
per column (first, last, smallest, and largest) draw a line chart with no wrong
pixel. That holds for two colors, line and background, without smoothed edges.
The groups must match the pixel columns exactly[^m4]. Minimum and maximum alone
come close, with some wrong pixels where columns join[^m4], and we accept those.

**Memory.** Two 4-byte numbers × 900 columns × 120 series = 864 kB, however long
the page runs. _Decides:_ a fixed-size store is possible, so memory has no
reason to grow.

## Three solutions

All three share a network contract and a data store, so read those first.

**The calls the client needs:**

| Call                                               | Returns                                            |
| -------------------------------------------------- | -------------------------------------------------- |
| `GET /dashboards/{id}`                             | Titles, units, series names, warning thresholds    |
| `GET /dashboards/{id}/charts/{chart}?from&to&step` | Minimum and maximum per interval of `step`, cursor |
| `GET /dashboards/{id}/points?after={cursor}`       | Samples the server received after the cursor       |
| `GET /dashboards/{id}/stream?after={cursor}`       | The same samples, pushed as they arrive            |

The first chart call is the **snapshot**, the history that fills the screen
once. Each chart has its own, so one slow query delays one chart. The **cursor**
is the server's note of how far this client has read. It counts samples in the
order the server _received_ them, not in the order of their timestamps. So a
sample that arrives late still comes after the cursor and is not skipped. Server
3's sample for 14:03:05 may arrive when the client has already read up to
14:03:07. A cursor made of timestamps would ask for everything after 14:03:07
and never get it.

All copies of the query service must read one shared, ordered log, so a cursor
means the same on each. When a cursor is too old to resume from, the server says
so, and the client fetches snapshots again. Every answer also carries the
server's current time.

**The store.** For each series, the client keeps a fixed ring of _buckets_, one
per pixel column. A bucket covers `step` milliseconds and holds the smallest and
largest sample in that span. A _ring_ reuses its oldest slot for the newest
time, so it never grows.

```ts
class Series {
  readonly min: Float32Array;
  readonly max: Float32Array;
  private newest = 0; // bucket number since 1970
  // `width` is the number of milliseconds in one bucket.
  constructor(
    readonly size: number,
    readonly width: number,
  ) {
    this.min = new Float32Array(size).fill(NaN);
    this.max = new Float32Array(size).fill(NaN);
  }
  advance(time: number): void {
    const next = Math.floor(time / this.width);
    const first = Math.max(this.newest + 1, next - this.size + 1);
    for (let b = first; b <= next; b++) {
      this.min[b % this.size] = this.max[b % this.size] = NaN;
    }
    this.newest = Math.max(this.newest, next);
  }
  add(time: number, value: number): void {
    this.advance(time);
    const b = Math.floor(time / this.width);
    if (b <= this.newest - this.size) return; // left the window
    const i = b % this.size;
    const empty = Number.isNaN(this.min[i]!);
    this.min[i] = empty ? value : Math.min(this.min[i]!, value);
    this.max[i] = empty ? value : Math.max(this.max[i]!, value);
  }
}
```

In this class an empty bucket stays `NaN`, "not a number", and the line breaks
there, because joining across it would invent data. Late data lands in the
bucket of its own time. A repeat changes nothing, so a snapshot and a stream can
safely overlap, and both enter through `add`. Before drawing, the page calls
`advance` with the server's time, so a silent source leaves a growing blank on
the right.

Buckets start at multiples of `step` counted from 1970, on both sides. If they
started at "now", samples would regroup each second and the lines would shimmer.
In the one-hour view, a bucket that covers seconds 0 to 3 would cover 1 to 4 a
second later.

A new range or width needs a new ring and snapshot. So does a corrected value,
because a minimum or maximum cannot be undone. A sample stamped an hour ahead
would empty the one-hour ring, so the query service must reject or correct such
times.

### Solution 1 — Poll, and draw with SVG

_Polling_ means the page asks, again and again, "anything new?". _SVG_ is a
format in which each shape is an element of the page, like a button or a
paragraph. So styles and clicks can reach it, and you can give it a name that a
screen reader reads. A path with 1,800 corners still says nothing about its
values.

1. The page loads the description and the twelve snapshots.
2. Each series gets one `<path>` element, whose text lists the line's corners.
3. One request asks for the samples after the cursor, for all charts.
4. The page adds them to the rings and rebuilds each path's text.
5. One second after the answer arrives, it asks again. A fixed timer would pile
   up requests when the server is slow.

```mermaid
flowchart TD
    accTitle: Polling a query service and drawing SVG
    accDescr: The page asks the query service for new samples every second, adds them to fixed rings of buckets, and rewrites one SVG path for each series.
    P[Page timer] -->|after cursor| Q[Query service]
    Q -->|new samples| R[(Rings of buckets)]
    R --> S[SVG paths]
    S --> P
```

_Figure: The page asks only when it is ready, so a slow page asks less often and
cannot be flooded._

- **Good at:** simplicity. It is ordinary HTTP, every answer repairs what the
  last one missed, and a slow client slows its own requests.
- **Costs:** a request per second for each open page, even with no news. Each
  redraw builds about 2 million characters of path text across the 120
  series[^calc], which the browser must read and turn into shapes again.
- **Breaks when:** building and drawing those paths takes a noticeable part of a
  second, or thousands of viewers turn polls into real server load. Measure the
  first on your weakest laptop.

### Solution 2 — One stream, and canvas once a frame

Now the server pushes. **Server-sent events** are an HTTP response that stays
open while the server writes messages into it, and the browser's `EventSource`
object reads them. Each message carries an ID. After a lost connection the
browser reconnects and sends the last ID in a `Last-Event-ID` header, so the
server resumes from there[^sse]. We use the cursor as the ID, so the server
prefers that header to the `after` value in the address. See
[long-lived connections](../../system-design/core-concepts/networking-essentials.md#long-lived-connections)
for the WebSocket alternative, which also lets the client send. This page only
receives.

Use **one stream for all charts**. Over HTTP/1.1 a browser allows only 6 such
connections per domain, across all tabs, so a few open dashboards could use them
all up[^sse-limit]. HTTP/2 carries many streams on one connection, and its
standard recommends allowing at least 100[^http2]. So serve the stream over
HTTP/2.

**Canvas** is a single element that is a grid of pixels. Code draws into it, and
afterwards the page knows only the pixels, not the lines[^canvas].

1. The page loads the snapshots, then opens the stream after their oldest
   cursor.
2. The message handler does almost nothing: it adds each sample to its ring and
   marks the chart as changed.
3. It asks for one
   [animation frame](../browser/tasks-microtasks-frames.md#where-a-frame-fits),
   a callback just before the browser next paints.
4. In that callback, each changed chart draws a vertical stroke per column from
   minimum to maximum, joined to its neighbor.

```mermaid
flowchart TD
    accTitle: One event stream feeding canvas charts
    accDescr: One server-sent event stream carries all series to a small handler that fills rings of buckets. Once per frame, the changed charts are redrawn on canvas and the text summaries are updated.
    Q[Query service] -->|one stream| H[Message handler]
    H --> R[(Rings of buckets)]
    R -->|once per frame| C[Twelve canvases]
    R --> T[Text and tables]
```

_Figure: Receiving and drawing are separate steps, so ten messages that arrive
together cost one drawing._

The canvas must be sized in device pixels, the CSS width times the
[device pixel ratio](../web-performance/images-and-fonts.md#pixels-you-do-not-need),
or the lines look blurred. Twelve canvases of 900 × 300 pixels hold about 13 MB
of pixels[^calc].

- **Good at:** no empty requests, little delay, and a drawing cost that depends
  on columns, not on how long the page has run.
- **Costs:** the browser no longer knows where a line is, so you work out which
  one the mouse is over. You also build the keyboard cursor and the text for
  screen readers. The HTML standard requires content that serves the same
  purpose as the canvas[^canvas].
- **Breaks when:** reading messages and drawing take long enough to delay
  clicks. All of it runs on the
  [main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
  the one thread that also handles input.

### Solution 3 — A worker receives and draws

A [web worker](../browser/web-workers.md) is a second thread with no access to
the page. It can open an `EventSource` itself[^sse]. A canvas can be handed to
it as an **OffscreenCanvas**, which works in all major engines since Safari 16.4
in March 2023[^offscreen]. Workers also have their own animation frame callback,
available across browsers since the same month[^worker-raf].

1. The page creates the worker and transfers the twelve canvases to it.
2. It sends the time range, sizes, theme, and whether the tab is visible.
3. The worker owns the stream, the rings, and the drawing.
4. Once a second it posts back a summary per chart (latest, lowest, highest,
   age, error), which the page turns into text and tables. A table or the time
   cursor asks the worker for its buckets. A dead worker leaves the page's clock
   running, so stopped summaries must also mark the charts stale.

```mermaid
flowchart TD
    accTitle: A worker that owns data and drawing
    accDescr: The page sends settings to a worker. The worker reads the event stream, fills the rings, draws on canvases it received from the page, and posts small summaries back.
    P[Page: controls and text] -->|size, range| W[Worker]
    Q[Query service] -->|one stream| W
    W --> R[(Rings of buckets)]
    R --> C[OffscreenCanvas]
    W -->|summaries| P
```

_Figure: The busy work leaves the thread that answers clicks, and everything the
user reads must now travel back as a message._

- **Good at:** staying responsive. A slow drawing in the worker does not delay a
  click, and a busy page does not delay reading the stream.
- **Costs:** a message protocol to design and version, two places to debug, and
  one failure that stops every chart. A transferred canvas cannot be taken back,
  so a rebuilt component needs a new canvas element[^canvas].
- **Breaks when:** the cost was never in your code. A worker does not reduce
  memory or network use, and the graphics hardware still does the same work.

**Choosing the drawing surface.** It depends on how many shapes you draw, and
these boundaries are rules of thumb to check by measuring:

| Surface | What you draw with    | Suits                               | Watch for                  |
| ------- | --------------------- | ----------------------------------- | -------------------------- |
| SVG     | One element per shape | Hundreds of shapes, rare updates    | Elements and path text     |
| Canvas  | Drawing commands      | Many thousands of points, steadily  | Text access is your job    |
| WebGL   | Programs on the GPU   | Millions of points, heavy animation | Much more code, lost state |

The _GPU_ is the graphics processor. Each WebGL canvas holds a _context_, its
connection to the GPU. Chromium caps the number of active contexts and drops the
oldest with a warning[^webgl]. Our 216,000 corners per redraw do not call for
WebGL.

## Comparison

| Requirement             | 1. Poll and SVG         | 2. Stream and canvas       | 3. Worker and canvas     |
| ----------------------- | ----------------------- | -------------------------- | ------------------------ |
| Sample shown in 2 s     | Yes, a poll each second | Yes                        | Yes                      |
| Responsive laptop       | Rebuilds long path text | Drawing on the main thread | Best                     |
| Slow client             | Asks less often         | Must detect its own lag    | Lags less, still detects |
| Screen reader, keyboard | Names per line, rest    | All built by you           | All built, via messages  |
| One chart fails to draw | Catch errors per chart  | Catch errors per chart     | The same, inside worker  |
| Parts to debug          | Fewest                  | A stream and drawing code  | Also a message protocol  |

## Recommendation

**Pick Solution 2.** One requirement decides it: a page that updates every
second for a week and still answers clicks. Canvas avoids building megabytes of
text each second, and we expect one drawing per second of 216,000 corners to be
modest work. We have not measured it, so record on the weakest laptop how long
one redraw takes.

**Choose differently when:**

- **Updates come every 10 seconds or more,** or there are few series. Solution 1
  is less code and gives you elements to work with.
- **Recordings show
  [long tasks](../browser/tasks-microtasks-frames.md#long-tasks)** from parsing
  or drawing, or many more series arrive. Move to Solution 3. Keeping the rings
  and drawing code free of page access makes that move cheap.

### What the recommendation still needs

**Showing that data is stale.** _Stale_ means older than the reader assumes. The
server sends a message every second, even an empty one. After 3 seconds of
silence, mark every chart "No data since 14:03:07", in words and with a change
of shape, such as a hatched band. A single quiet series gets its own note. Put a
running clock in the header too. A page that hangs cannot report itself, but a
stopped clock can be seen from across the room.

Measure the silence with `Date.now()` and `performance.now()`, and take the
longer. The second appears to stop during sleep outside Windows, against its
specification[^now]. The first jumps when somebody sets the computer's clock.

**A client that falls behind.**
[Back-pressure](../../system-design/reliability/backpressure.md) is a slow
reader making the writer slow down. `EventSource` has no method for that, only
`close()`[^sse]. The classic `WebSocket` has no back-pressure either, and its
unread messages pile up in memory[^ws]. So the client protects itself. Its rings
are fixed, and a newer value replaces an older one on screen. It also computes
`Date.now() - serverTime` for each message. The lag is that difference minus the
smallest one seen on this stream, which cancels the two clocks' disagreement. If
the laptop's clock is 40 seconds ahead, the first difference may be 40.1
seconds. A later message with 46.1 is therefore 6 seconds behind, not 46.

Start the minimum again with each new stream, or one change of the laptop's
clock would look like endless lag. If the lag passes 5 seconds, close the
stream, drop the backlog, fetch fresh snapshots, and open a new one. Wait longer
each time it happens again. Ask the server team to bound its queue per client
too.

**Hidden tabs.** A page is _hidden_ when its tab is in the background or its
window is minimized. Most browsers stop animation frames there and slow down
timers. A tab with an open WebSocket is exempt from that slowing[^visibility],
but that page does not say so of `EventSource`. From version 133, with Energy
Saver on, Chrome may also freeze a tab that uses much processor time after five
minutes hidden. A frozen tab runs no event handlers[^freeze]. So after a minute
hidden, close the stream. On return, mark the charts stale, fetch snapshots, and
reopen. A laptop can wake from sleep without the page ever becoming hidden, so
take the same path after any long silence. The wall screen stays visible, so
only silence sends it there.

**Reconnecting.** `EventSource` retries after a lost connection, but gives up
for good on a status other than 200[^sse]. A gateway error would leave the wall
dead until someone reloads it. So watch for the closed state and reconnect
yourself, with your latest cursor in `after`, because a new `EventSource` sends
no `Last-Event-ID` at first. Wait a random and growing delay, or every screen
returns at the same instant, a
[thundering herd](../../system-design/reliability/thundering-herd.md).

A session can also expire on a screen that runs for a week. The error event
carries no status code, so make an ordinary request to find out. If the answer
is "not signed in", say so across the screen instead of retrying forever.

**Memory over days.** The rings cannot grow, so a growing page has a
[leak](../web-performance/browser-memory-leaks.md#four-usual-causes). Usual
suspects are listeners added again on each reconnect and streams nobody closed.
Test by reconnecting a thousand times and comparing heap snapshots. A long-lived
page also runs old code, so reload the wall when a
[new version ships](../frontend-in-practice/shipping-frontend-assets.md#tabs-from-last-week).

**One failing chart.** Each chart has its own state: loading, fine, stale, or
failed. The stream can send a `chart-error` message naming one chart, and that
card shows the reason and a Retry button. Wrap each chart's drawing in
`try`/`catch`, so a bug in one does not stop the loop for the other eleven. See
[loading, empty, and failed](../components-and-state/server-state.md#loading-empty-and-failed).

**Time zones.** Send every time as milliseconds since 1970 in UTC, the shared
reference time. Format it only for display, with `Intl.DateTimeFormat` and its
`timeZone` option[^intl]. Print the zone on the axis, and offer UTC, because two
operators in two cities must mean the same minute during an incident. See
[instants](../accessibility-and-languages/internationalization.md#dates-numbers-and-names).

**Screen readers and keyboard.** Give each chart a heading and a short text:
"p99 latency, now 180 ms, highest 2,000 ms at 14:03, warning above 500". A real
button swaps the chart for a table. A table of 900 rows is too long to read, so
it merges buckets into longer intervals and keeps the smallest and largest of
each. Do not announce each new value, or the reader never stops talking. Use a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
only for changes of state: stale, failed, or threshold crossed. One
`<input type="range">` below the charts moves a time cursor with the arrow keys.
Its `aria-valuetext` says the time and the values of the chosen chart at that
time. These give the numbers, but no text gives the shape of ten lines at a
glance, so say that in an interview.

**Pause.** Content that updates by itself next to other content needs a way to
pause, stop, hide, or slow it, unless the updating is essential[^pause]. A Pause
button copies the rings (864 kB), and the charts, text, and tables show the copy
while the live rings keep filling. The page says "Paused at 14:03:07", and
Resume jumps to the present.

**Color is not the only sign.** Color must not be the only visual way to tell
things apart[^color]. Give series different dash patterns, label each line at
its end, and write "Warning" beside the value instead of only turning it red.
Ten dense lines defeat both patterns and labels, so also let a legend button
draw one chosen series thicker than the rest. Check
[contrast](../accessibility-and-languages/testing-accessibility.md#contrast) in
the dark theme that a wall screen often uses.

**Sharing a view.** Put the range, zone, and focused chart in the URL:
`?range=1h&tz=UTC&chart=latency`. "Last hour" shows something else tomorrow, so
"Copy link" writes fixed `from` and `to` times instead. Replace the history
entry for small changes, so Back does not step through each one (see
[the history stack](../components-and-state/client-side-routing.md#the-history-stack)).
Never put a session token in the URL.

## Failure modes

- **The stream is silently dead.** A network device may drop a connection
  without telling either side. The 3-second rule marks the charts. After a
  longer silence, say 10 seconds, the client closes the stream and starts again
  from snapshots.
- **A hostile name.** Series names come from collected metrics, so anyone who
  can send a metric can choose them. Put them on the page as text, never as
  HTML.
- **Series come and go,** such as when a server is replaced. Add rings on first
  sight and drop them once empty, or memory grows with every restart.

## In an interview

**Open with** questions: How many series, how often, and over what range? Is a
one-second spike important? Who watches, on what screens? Does anything depend
on this page being open?

**Say it in one breath:**

"One event stream carries all series into fixed rings holding minimum and
maximum per pixel column. Canvas redraws at most once a frame. The page shows
the age of its data, rebuilds from snapshots after any gap, and offers text and
a table beside each chart."

**Expect this follow-up:**

- _Why not a WebSocket?_ It works too. Server-sent events fit one-way data and
  give you resuming by ID. With a WebSocket you build that yourself.

## Self-check

<details>
<summary>The dashboard must now show 30 days. What changes, and what does not?</summary>

A bucket grows to 48 minutes, so the server must keep minimum and maximum
summaries. The client's memory and drawing cost stay the same, because they
depend on columns.

</details>

<details>
<summary>A laptop sleeps for an hour and wakes. What should the operator see?</summary>

First the old charts, marked stale. Then fresh snapshots and a new stream.
Replaying an hour of single messages would be slower and pointless.

</details>

<details>
<summary>Why does a repeated sample not distort a bucket, and what if it stored an average?</summary>

Minimum and maximum do not change when a value is added twice. An average needs
a sum and a count, and a repeat changes both, so you would have to remember
which samples you had seen.

</details>

## Related

- [Design a Metrics and Alerting System](../../system-design/interview-problems/metrics-system.md)
  — where the series come from, and where alerts belong.
- [Web Workers](../browser/web-workers.md) — what Solution 3 gains and pays.
- [Back-pressure](../../system-design/reliability/backpressure.md) — what to do
  when a producer is faster than its reader.

## Sources

[^calc]:
    This entry's script, `scripts/experiments/live-dashboard.ts`, computes these
    numbers from the givens above.

[^m4]:
    Jugel, Jerzak, Hackenbroich, Markl. "M4: A Visualization-Oriented Time
    Series Data Aggregation." PVLDB 7(10), sections 4 and 6, 2014.
    <http://www.vldb.org/pvldb/vol7/p797-jugel.pdf>

[^sse]:
    WHATWG. "HTML Standard," Server-sent events. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/server-sent-events.html>

[^sse-limit]:
    MDN. "Using server-sent events." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events>

[^http2]:
    Thomson, Benfield (eds.). "HTTP/2." RFC 9113, section 6.5.2, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9113>

[^canvas]:
    WHATWG. "HTML Standard," The canvas element. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/canvas.html#the-canvas-element>

[^offscreen]:
    Web Platform Status. "Offscreen canvas." Accessed December 2026.
    <https://webstatus.dev/features/offscreen-canvas>

[^worker-raf]:
    MDN. "DedicatedWorkerGlobalScope: requestAnimationFrame() method." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/DedicatedWorkerGlobalScope/requestAnimationFrame>

[^webgl]:
    Chromium. "webgl_rendering_context_base.cc," `ActivateContext`. Accessed
    December 2026.
    <https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc>

[^now]:
    MDN. "Performance: now() method," Ticking during sleep. Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Performance/now>

[^ws]:
    MDN. "WebSocket API (WebSockets)." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API>

[^visibility]:
    MDN. "Page Visibility API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API>

[^freeze]:
    François Doray. "Freezing on Energy Saver." Chrome for Developers, 2025.
    <https://developer.chrome.com/blog/freezing-on-energy-saver>

[^intl]:
    MDN. "Intl.DateTimeFormat() constructor." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat>

[^pause]:
    W3C. "Understanding Success Criterion 2.2.2: Pause, Stop, Hide." WCAG 2.2.
    <https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html>

[^color]:
    W3C. "Understanding Success Criterion 1.4.1: Use of Color." WCAG 2.2.
    <https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html>
