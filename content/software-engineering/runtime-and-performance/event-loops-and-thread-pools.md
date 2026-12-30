---
title: Event Loops and Thread Pools
summary:
  How a server serves many requests that spend most of their time waiting, with
  blocking threads, an event loop, or lightweight threads, and what limits each.
type: concept
status: reviewed
tags: [concurrency, threads, performance, latency]
last-verified: 2026-12-30
aliases: [event loop, thread pool, non-blocking I/O]
terms:
  I/O-bound and CPU-bound work: "#waiting-is-most-of-the-work"
  Readiness notification: "#the-event-loop"
  Function coloring: "#function-coloring"
  Event loop lag: "#blocking-the-loop"
  Pool saturation: "#sizing-a-pool"
  Virtual thread: "#lightweight-threads"
  Goroutine: "#lightweight-threads"
  Global interpreter lock: "#pythons-global-interpreter-lock"
  Pool deadlock: "#pool-deadlock"
requires:
  - ./complexity-in-practice.md
---

# Event Loops and Thread Pools

## TL;DR

- A typical server request computes for a short time and waits for a long time.
  The design question is what holds the request while it waits.
- A **thread pool** gives each request a thread until it finishes, so the pool
  size caps how many requests can wait at once.
- An **event loop** runs callbacks on one thread and asks the operating system
  which connections are ready. Waiting costs no thread, but one long computation
  delays everyone.
- **Lightweight threads**, such as Java virtual threads and goroutines, let you
  write blocking code while the runtime does the waiting without an OS thread.
- None of them makes a CPU faster. Computation is limited by cores, and every
  downstream service still has its own limit.

## Why it matters

Take a server that handles one request at a time. Each request computes for 5 ms
and then waits 195 ms for another service, so the server finishes five requests
a second. Its CPU sits idle 97.5% of the time. The fix is to work on other
requests during the wait, and the common ways to do that fail differently.

## How it works

### Waiting is most of the work

_I/O_ (input and output) is any exchange with something outside the CPU and
memory, such as a network, a disk, or a database. Work is **I/O-bound** when its
speed depends on how long I/O takes. It is **CPU-bound** when its speed depends
on how fast the processor computes. Resizing an image is CPU-bound. A handler
that reads one row and returns it is I/O-bound.

A _thread_ is one sequence of instructions that the operating system (OS) can
run on a core. When a thread asks for data that has not arrived, the call
_blocks_: the OS stops that thread and runs another one[^node-block]. The
blocked thread uses no CPU. It still keeps its stack, which is the memory for
its local variables and function calls. It also still counts against the limits
of the process.

### One thread per request

The simplest design gives each request its own thread for its whole life. The
code reads top to bottom, a stack trace shows the whole request, and a debugger
can step through it[^jep444].

The limit is the number of threads. OS threads are costly, so a server can hold
only so many. It often runs out of them before it runs out of CPU or network
capacity[^jep444]. Creating a thread also takes time, so servers create a fixed
set once and reuse it. This set is a **thread pool**. Tasks go into a queue, and
each free thread takes the next one. Reuse saves the cost of starting threads
and does not add more of them[^jep444].

### The event loop

The other design stops using a thread to wait. The program marks each connection
_non-blocking_, which means a read returns at once even when no data is
there[^epoll]. This is **non-blocking I/O**. The program then needs a way to
learn which of thousands of connections has data.

**Readiness notification** is that way. On Linux, `epoll` keeps a list of the
connections that a program is interested in, and a second list of those that are
ready[^epoll]. A connection is named by a _file descriptor_, a small number that
the OS gives to each open file or socket. One call, `epoll_wait`, returns ready
descriptors and blocks only when there are none[^epoll]. So one thread can wait
for all the connections at once. On macOS, `kqueue` does this job[^node-block].

A newer Linux interface, `io_uring`, reports completion instead of readiness.
The program puts requests such as "read this file" on a queue that it shares
with the kernel, which is the core of the OS. The kernel puts each result on a
second queue[^uring]. Readiness says "you can read now", and completion says
"the data you asked for is here". Completion ports on Windows also report
completion: the system queues a packet when an operation completes[^iocp].

An **event loop** is a thread that repeats three steps. It asks the OS what
happened, finds the _callback_ (a function saved to run later) for each event,
and runs the callbacks one after another.

```mermaid
flowchart TD
    accTitle: One turn of an event loop
    accDescr: The loop asks the kernel for ready events, runs their callbacks, and hands work that would block to a worker pool, whose results come back as events.
    W["Wait for events"] --> Q["Ready events"]
    Q --> C["Run callbacks, one at a time"]
    C -->|start network I/O| K["Kernel watches sockets"]
    C -->|would block| P["Worker pool"]
    K --> W
    P -->|done| W
```

_Figure: The loop's thread only waits and runs callbacks. Anything else that
takes time happens somewhere else and returns as an event._

Follow one request that needs a price from another service. The kernel reports
its socket as ready, and a callback reads it, sends the price call, and returns.
The loop is now free for other requests. When the price arrives, the kernel
reports a second event, and a second callback sends the answer. If the first
callback waited for the price itself, the loop would stand still.

Node.js shows a concrete loop. Each turn passes through several phases, and each
phase has a first-in, first-out queue of callbacks[^node-loop]. The table leaves
out the phases that Node.js uses only internally. The turns repeat, so the last
row leads back to the first.

| Phase           | What runs there[^node-loop]                                  |
| --------------- | ------------------------------------------------------------ |
| timers          | Callbacks of `setTimeout` and `setInterval` that are due     |
| pending         | Some I/O callbacks that were put off to this turn            |
| poll            | New I/O events and their callbacks. The loop waits here      |
| check           | Callbacks of `setImmediate`                                  |
| close callbacks | Some close events, such as a socket that was closed abruptly |

Two details matter for ordering. Since Node.js 20, timers run after the poll
phase, plus once before the loop starts[^node-loop]. The queue of
`process.nextTick` is not a phase. It runs as soon as the current operation
ends, before the loop continues[^node-loop].

Some work has no non-blocking form in the OS, and some work is pure computation.
Node.js sends some calls of both kinds to a **worker pool** of ordinary threads.
They include most file system calls, `dns.lookup`, password hashing with
`pbkdf2` or `scrypt`, and compression with `zlib`[^node-block]. The pool comes
from the libuv library and has 4 threads by default. The `UV_THREADPOOL_SIZE`
variable changes that, up to 1,024[^libuv]. Network I/O stays on the loop and
does not use these threads[^node-block].

### Callbacks, async, and await

Code on a loop cannot block, so "do this after the reply" has to be a function
that the loop calls later. `await` lets you write that function without naming
it. These two functions do the same job:

```ts
declare function fetchPrice(id: string): Promise<number>;

function withThen(id: string): Promise<number> {
  return fetchPrice(id).then(price => price * 1.2);
}

async function withAwait(id: string): Promise<number> {
  const price = await fetchPrice(id);
  return price * 1.2;
}
```

The JavaScript specification defines `await` this way. It saves the running
function's state, attaches a continuation to the promise, and returns to the
caller[^ecma]. A _promise_ is an object that stands for a result that will
arrive later. The _continuation_ is "the rest of this function", which resumes
when the result is there. Nothing runs in parallel because of `await`. It only
marks the places where other callbacks may run in between.

### Blocking the loop

A callback runs until it returns or reaches an `await`. Nothing else on that
loop can run in the meantime, so one slow callback delays every
request[^node-block]. The usual causes are[^node-block]:

- a synchronous file or crypto call
- parsing or producing a very large JSON document
- a loop over unexpectedly large input
- a regular expression that backtracks badly

An attacker who can trigger one of these can stop the server with little
traffic[^node-block].

On a loop that receives 100 requests a second, one callback spends 300 ms on
parsing a large document. About 30 more requests arrive in that time, and all of
them wait. A timer that was due 50 ms into the parsing runs at least 250 ms
late.

That delay is the **event loop lag**, the time between when a callback was due
and when it ran. It is the clearest sign of a blocked loop. To measure it, set a
repeating timer and record how late each run is. Node.js has this built in as
`monitorEventLoopDelay`, which keeps a histogram of the delays. By default each
sample includes the 10 ms timer interval, so subtract it[^node-perf].

A CPU-heavy job has two ways out. You can split it into small pieces and yield
between them, for example with `setImmediate`. Or you can move it to a separate
pool of threads or processes, which costs the work of copying data there and
back[^node-block]. Splitting keeps the loop responsive but still uses one core,
so heavy work belongs in a pool[^node-block].

```figure
name: serving-timeline
alt:
  Eight requests arrive at once and are drawn as eight timelines, served by a
  pool of blocking threads or by one event loop. Controls change the number of
  threads and cores and the computing and waiting time of each request.
guide:
  - "**Each row** is one request. All eight arrive at time zero, and the number
    at the end of a row is when that request finished."
  - "**Solid blocks** are computing. Each request computes twice, half before
    its reply and half after."
  - "**Outlined bars** are the wait for a reply. A pool thread stays taken
    during it, and the event loop does not."
  - "**Dashed lines** are requests with no thread yet. **Solid lines** are
    requests that could compute but have no free core."
  - "**The model is simplified.** It has no switching cost, and a computation is
    never interrupted."
  - "**Try this.** With a pool of 2, watch the dashed lines. Then pick the event
    loop, and raise the CPU time to 40 ms with a wait of 0."
```

_Figure: The loop handles waiting with one thread and handles computing badly,
because all eight requests share one core._

The figure opens with 10 ms of CPU, 100 ms of waiting, and a pool of 2 threads.
R1 and R2 hold both threads for 110 ms, so R3 cannot start before then. Four
such rounds take 440 ms, while the 4 cores are almost idle. The event loop
starts R8 after 35 ms, because it computes only 5 ms for each earlier request
before their waits. It finishes all eight in 145 ms on one core.

With 40 ms of CPU and no waiting, the loop computes 8 × 40 = 320 ms in a row. A
pool of 4 threads on 4 cores needs only 80 ms. These numbers come from the
simple model in `scripts/experiments/event-loops-and-thread-pools.ts`.

### Sizing a pool

The right size follows from what the threads do.

- **CPU-bound tasks** need about one thread per core. More threads cannot
  compute more, because there is no free core to run them[^jep444].
- **I/O-bound tasks** need enough threads to cover all the requests that wait at
  once.
  [Little's law](../../system-design/reliability/backpressure.md#queue-time-not-queue-length)
  gives that number: arrivals per second times the seconds that each one takes.

For mixed work, estimate the second number and then check the first. At 400
requests a second and 0.2 s each, 80 requests are in flight, so a pool needs at
least 80 threads. Real arrivals are uneven, so add
[headroom](../../system-design/operations/autoscaling.md#how-much-is-enough) and
confirm it with a load test.

**Pool saturation** means that every thread is busy and new tasks wait in the
queue. The CPU can be idle at the same time, so CPU graphs look healthy. Watch
the number of busy threads and the time that tasks wait in the queue. Bound that
queue and decide what happens when it is full, which is a
[back-pressure](../../system-design/reliability/backpressure.md#three-answers-to-a-fast-producer)
decision. Give a slow dependency its own pool so that it cannot take every
thread, which is the
[bulkhead](../../system-design/reliability/bulkhead.md#one-pool-per-dependency)
pattern.

### Lightweight threads

A runtime can offer threads of its own that are much cheaper than OS threads.
Your code blocks as usual, and the runtime parks only the lightweight thread.
The OS thread underneath picks up another one. If 80 requests are in flight and
each computes for 5 ms of its 200 ms, about 2 of them compute at any moment. The
rest are parked. This is often called _M:N scheduling_, because many (M)
lightweight threads share a few (N) OS threads.

A **virtual thread** is Java's version, final since JDK 21[^jep444]. The OS
thread that runs it at a given moment is its _carrier_. When a virtual thread
blocks on I/O in the JDK, the runtime starts a non-blocking operation and takes
the virtual thread off its carrier. It resumes the thread later[^jep444]. Many
file system calls cannot do this, so the JDK adds carriers for a while to make
up for it[^jep444].

Sometimes a virtual thread cannot leave its carrier, and it is then _pinned_. In
JDK 21, blocking inside a `synchronized` block or method pinned the thread. JDK
24 removed that case[^jep491]. As of that release, one remaining case is native
code that calls back into Java and blocks. The others involve class loading or
class initialization[^jep491]. JDK 26 then removed most of the pinning in one of
them, a wait for another thread to initialize a class[^jdk26].

Virtual threads change one habit. Do not pool them: create one for each task,
and use a semaphore to limit how many may call a scarce service[^jep444]. A
[semaphore](../../system-design/concurrency-and-transactions/concurrency-primitives.md#read-write-lock-and-semaphore)
is a counter that lets at most _N_ threads proceed. They also do not make code
run faster. They raise throughput when tasks mostly wait[^jep444].

A **goroutine** is Go's lightweight thread. Its scheduler has three
parts[^go-proc]:

- **G**, a goroutine.
- **M**, a machine, which is an OS thread.
- **P**, a processor, which is a permit to run Go code. An M needs a P, and the
  `GOMAXPROCS` setting decides how many P exist. If `go.mod` sets Go 1.25 or
  higher, its default follows a container's CPU limit, when that limit is below
  the machine's core count[^go-procs].

Each P has its own queue of ready goroutines, and an idle one _steals_ work from
another. The scheduler also asks the OS which network operations are ready, so a
goroutine that waits on a socket holds no thread. When a goroutine stays in a
system call, the runtime can take its P away and give it to another thread. A
goroutine that runs for 10 ms is preempted, which means stopped so that another
can run[^go-proc]. Java's scheduler did no such time slicing when virtual
threads became final in JDK 21[^jep444]. Without it, a long computation keeps
its carrier.

### Python's global interpreter lock

CPython is the standard Python interpreter. Its **global interpreter lock**
(GIL) lets only one thread execute Python bytecode at a time[^py-glossary]. The
lock is released during I/O, so threads still help I/O-bound work. They do not
spread pure Python computation over several cores, although some extension
modules release the lock while they compute[^py-glossary].

A _free-threaded_ build removes the lock. It appeared in Python 3.13, and PEP
779 moved it to officially supported, but still optional, in 3.14[^pep779]. As
of December 2026, with Python 3.15, it remains a separate build. An extension
module that is not marked as safe for it can turn the GIL back on[^py-free]. The
build also costs some single-thread speed. On the `pyperformance` suite, the
documentation reports an average from about 1% on macOS aarch64 to 8% on x86-64
Linux[^py-free].

## Trade-offs

| Model               | What waiting costs       | CPU-heavy task                    | Main risk                         |
| ------------------- | ------------------------ | --------------------------------- | --------------------------------- |
| Pool of OS threads  | A thread                 | Runs on any core                  | The pool is full                  |
| Event loop          | A callback and its state | Stalls the loop                   | One slow callback delays everyone |
| Lightweight threads | A small stack            | Occupies a carrier or P           | No natural cap on concurrency     |
| Several processes   | A whole process each     | Runs on any core, even with a GIL | Memory, and data must be copied   |

For requests that mostly wait, a pool of OS threads is enough while the number
in flight stays within what the server can hold. Beyond that, choose lightweight
threads if your runtime has them and your code blocks. Choose an event loop if
your libraries are asynchronous and each computation is short. For CPU-heavy
work, use a pool with about one thread per core, or several processes if a GIL
is in the way.

### Function coloring

A function that uses `await` must be `async`, and its callers then have to
handle a promise. So one new I/O call deep in a program can force changes in
every caller above it. Bob Nystrom named this **function coloring** in 2015:
each function has one of two "colors" that limit who can call it[^color]. It is
an argument about language design, not a measured result.

The cost is real in daily work, because libraries may need two versions of the
same operation. The authors of Java's virtual threads also report that stack
traces and debuggers follow asynchronous pipelines poorly in Java[^jep444]. The
argument for `await` is that it shows, in the code, where other work can
interleave. Lightweight threads remove the two colors and also remove that
marker.

## Failure modes

- **A starved worker pool.** In Node.js, four slow file operations, such as
  reads from a stalled network disk, can occupy all the default workers[^libuv].
  Every other task for the pool then waits, while the loop looks idle.
- **Blocking code inside async code.** One synchronous driver call in an `async`
  handler blocks the whole loop, because `async` on the function changes nothing
  about the call.

### Pool deadlock

A pool can deadlock without any lock of your own. Four report tasks arrive at
once and take all the threads of a pool of 4. Each submits a chart task to the
same pool and blocks until it finishes. The four charts sit in the queue
forever, because only a finished report would free a thread. With a pool of one
thread, the first report already hangs.

A larger pool only makes it rare, so it appears under load. Do not block on work
from your own pool. Run the inner step directly, chain it without blocking, or
give it a separate pool. The same shape appears with a
[database connection pool](../../system-design/reliability/bulkhead.md#one-pool-per-dependency):
a request holds one connection and waits for a second. It is a cycle of waiting,
like any
[deadlock](../../system-design/concurrency-and-transactions/locks-and-deadlocks.md#deadlocks-and-the-wait-for-graph).

## Worked example

**The situation.** A quote service receives 400 requests a second. Each request
uses 5 ms of CPU and waits 195 ms for a pricing API. The machine has 4 cores.
These are givens of the exercise, not measurements of a real system. You have to
choose a serving model and its sizes.

**Step 1 — Check the CPU.** The load needs 400 × 5 ms = 2 seconds of CPU each
second, which keeps 2 of the 4 cores busy. The CPU allows up to 800 requests a
second, so the problem is how to hold the waiting.

**Step 2 — Count what is in flight.** By Little's law, 400 × 0.2 s = 80 requests
are in progress at any moment. A pool of blocking threads serves at most its
size divided by 0.2 s.

```chart
type: line
title: Most requests a second that a blocking pool can serve
subtitle: 200 ms per request, 5 ms of it CPU, on 4 cores
labels: [10, 20, 40, 80, 120, 160, 320]
xLabel: Threads in the pool (steps are not evenly spaced)
yLabel: Requests a second
series:
  - name: Ceiling
    values: [50, 100, 200, 400, 600, 800, 800]
source: Arithmetic, `scripts/experiments/event-loops-and-thread-pools.ts`.
```

_Figure: Below 160 threads the pool is the limit, and above it the four cores
are._

A pool of 20 would serve 100 a second, so its queue would grow by 300 a second.

**Step 3 — Size the pool.** Exactly 80 threads leaves no room for uneven
arrivals. Choose 120, which can serve 600 a second, half again the expected
load.

**Step 4 — Compare an event loop.** One loop uses one core, so it can do at most
1,000 ÷ 5 = 200 requests a second. That is half the load. Run four processes,
one per core, and each takes 100 requests a second and is busy half the time.
Each holds about 20 waiting requests, which costs no threads.

**Step 5 — Break the dependency.** The pricing API slows from 195 ms to 2 s. Now
about 802 requests want to be in flight. The pool of 120 serves about 60 a
second, and its queue grows. The loops accept all 802, hold their memory, and
send them all to the slow API. Both designs need a
[timeout](../../system-design/reliability/timeouts-and-retries.md) on the call
and a cap on calls in progress, after which they refuse new work.

**The result.** A pool of 120 threads or four event loops both carry the load,
so the team's libraries and existing code can decide. Neither raises the pricing
API's own capacity, which is why the timeout and the cap matter most when it
slows.

## In an interview

**Bring it up when** a service makes slow calls to other systems, or when the
interviewer asks how one server holds many connections.

**Say it in one breath:** "These requests mostly wait, so I don't want a costly
thread held for each wait. I'll use an event loop or lightweight threads, keep
CPU work off the loop, and cap the calls to each dependency."

**Then name the cost you accept.** An event loop makes you careful about every
slow function, and lightweight threads need an explicit limit.

**Expect these follow-ups:**

- How large should the pool be? (Little's law for waiting, cores for computing.)
- CPU is at 20% and latency is high. What do you check? (Pool queue wait, loop
  lag, connection pools.)

## Self-check

<details>
<summary>A service waits 90 ms and computes 10 ms per request on 8 cores. How many threads can keep the cores busy, and what is the throughput?</summary>

Each thread uses a core for one tenth of its time, so about 80 threads keep 8
cores busy. The throughput is then 8 ÷ 0.01 s = 800 requests a second. Little's
law agrees: 800 × 0.1 s = 80 in flight.

</details>

<details>
<summary>Why can a Node.js server with a quiet event loop still have slow file reads?</summary>

File calls run on the libuv worker pool, which has 4 threads by default. If slow
tasks hold those threads, new file reads queue behind them. The loop itself has
nothing to run, so it looks healthy.

</details>

<details>
<summary>Do threads help a CPU-bound task in CPython?</summary>

Not in the default build for pure Python code, because the GIL lets one thread
execute bytecode at a time. Use processes, an extension that releases the lock,
or the free-threaded build.

</details>

## Related

- [Concurrency Primitives](../../system-design/concurrency-and-transactions/concurrency-primitives.md)
  — how threads that share memory stay correct.
- [Back-pressure](../../system-design/reliability/backpressure.md) — what a full
  queue does, and Little's law.
- [Profiling](./profiling.md#time-spent-waiting) — how to find the time that a
  program spends off the CPU.
- [Tasks, Microtasks, and Frames](../../frontend-engineering/browser/tasks-microtasks-frames.md)
  — the browser's event loop, which also has to draw.
- [Web Workers](../../frontend-engineering/browser/web-workers.md) — moving
  heavy work off the thread that runs a web page.

## Sources

[^epoll]:
    Linux man-pages project. "epoll(7)."
    <https://man7.org/linux/man-pages/man7/epoll.7.html> Accessed December 2026.

[^uring]:
    Linux man-pages project. "io_uring(7)."
    <https://man7.org/linux/man-pages/man7/io_uring.7.html> Accessed
    December 2026.

[^iocp]:
    Microsoft. "I/O Completion Ports." Win32 documentation.
    <https://learn.microsoft.com/en-us/windows/win32/fileio/i-o-completion-ports>
    Accessed December 2026.

[^node-loop]:
    Node.js. "The Node.js Event Loop." Guide.
    <https://nodejs.org/learn/asynchronous-work/event-loop-timers-and-nexttick>
    Accessed December 2026.

[^node-block]:
    Node.js. "Don't Block the Event Loop (or the Worker Pool)." Guide.
    <https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop>
    Accessed December 2026.

[^libuv]:
    libuv. "Thread pool work scheduling." Documentation.
    <https://docs.libuv.org/en/v1.x/threadpool.html> Accessed December 2026.

[^node-perf]:
    Node.js. "Performance measurement APIs: monitorEventLoopDelay." API
    documentation. <https://nodejs.org/api/perf_hooks.html> Accessed
    December 2026.

[^ecma]:
    Ecma International, TC39. "ECMAScript Language Specification." Await
    operation.
    <https://tc39.es/ecma262/multipage/control-abstraction-objects.html>
    Accessed December 2026.

[^color]:
    Nystrom. "What Color is Your Function?" 2015.
    <https://journal.stuffwithstuff.com/2015/02/01/what-color-is-your-function/>

[^jep444]:
    Pressler, Bateman. "JEP 444: Virtual Threads." OpenJDK, 2023.
    <https://openjdk.org/jeps/444>

[^jep491]:
    OpenJDK. "JEP 491: Synchronize Virtual Threads without Pinning." 2024.
    <https://openjdk.org/jeps/491>

[^go-proc]:
    The Go Authors. "runtime/proc.go." Go runtime source, master branch.
    <https://github.com/golang/go/blob/master/src/runtime/proc.go> Accessed
    December 2026.

[^jdk26]:
    Oracle. "JDK 26 Release Notes." 2026.
    <https://www.oracle.com/java/technologies/javase/26-relnote-issues.html>

[^go-procs]:
    Pratt, Amedee. "Container-aware GOMAXPROCS." The Go Blog, 2025.
    <https://go.dev/blog/container-aware-gomaxprocs>

[^py-glossary]:
    Python Software Foundation. "Glossary: global interpreter lock."
    <https://docs.python.org/3/glossary.html> Accessed December 2026.

[^pep779]:
    Wouters, Page, Gross. "PEP 779: Criteria for supported status for
    free-threaded Python." 2025. <https://peps.python.org/pep-0779/>

[^py-free]:
    Python Software Foundation. "Python support for free threading." Python 3.15
    documentation.
    <https://docs.python.org/3.15/howto/free-threading-python.html> Accessed
    December 2026.
