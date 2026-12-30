---
title: Profiling
summary:
  Measuring where a running program spends its time and memory, so that you
  change the code that matters and can show that the change helped.
type: concept
status: reviewed
tags: [performance, latency, observability]
last-verified: 2026-12-30
aliases: [performance profiling, profiler]
terms:
  Amdahl's law (optimization): "#measure-before-you-guess"
  Sampling profiler: "#sampling-and-instrumenting"
  Flame graph: "#reading-a-flame-graph"
  Off-CPU time: "#time-spent-waiting"
  Lock contention: "#time-spent-waiting"
  Allocation profile: "#memory-profiles"
  Continuous profiling: "#profiling-in-production"
  Microbenchmark: "#a-benchmark-you-can-trust"
requires:
  - ./complexity-in-practice.md
---

# Profiling

## TL;DR

- A _profiler_ measures where a running program spends a resource, such as CPU
  time, waiting time or memory. Measure first, because guesses about the slow
  part are often wrong.
- A _sampling profiler_ records the call stack at intervals. It is cheap, and
  its numbers are estimates that depend on how many samples it took and when.
- In a _flame graph_, width is the share of samples and height is call depth.
  Left to right is not time.
- A CPU profile is blind to waiting. When a request is slow and the CPU is idle,
  look at _off-CPU_ time: I/O, locks and queues.
- Set the target before you start, compare before and after under the same
  conditions, and stop when you reach it.

## Why it matters

Your service is too slow. You have an idea why, and it is usually a loop that
looks clumsy. You spend two days on it, and the response time barely changes,
because that loop was 2% of the work.

Donald Knuth described this in 1974. He wrote that programmers' intuitive
guesses about which parts are critical tend to fail, as people who used
measurement tools had found. He also wrote that the critical few percent deserve
real effort, after they have been identified[^knuth]. His famous warning against
premature optimization is about both halves of that advice.

Intuition fails for plain reasons. One line can call into a serializer or a
database driver, so the code you read is a small part of what runs. A compiler
may also remove or rearrange it.

[Complexity analysis](./complexity-in-practice.md) predicts how work grows with
input size. A profile shows where the time goes today.

## How it works

### Measure before you guess

Start with three decisions, in this order:

1. **Name the number that is too high.** For example, "the export request takes
   480 ms at the median" or "the service needs 40 CPU cores".
2. **Name the target.** Without one, there is no point at which the work is
   done. A latency target usually names a
   [percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages),
   such as the time that 99% of requests beat.
3. **Reproduce the load.** A profile describes the run it was taken from. Test
   data with 10 rows hides the cost that 100,000 rows would show.

Then ask what the best possible result is for a given fix. Suppose a part takes
a fraction _p_ of the total time, and you make that part _k_ times faster. The
whole gets faster by

$$\text{speedup} = \frac{1}{(1 - p) + p/k}$$

This is **Amdahl's law** applied to optimization. The untouched part, `1 - p`,
sets the ceiling.
[Parallel Coding Agents](../../ai-engineering/agentic-coding/parallel-coding-agents.md#what-extra-agents-can-speed-up)
applies the same arithmetic to adding workers.

If a part is 5% of the time, removing it entirely gives 1.05×. If it is 50%,
making it twice as fast gives 1.33×, and removing it gives 2×.

So the profile's first job is to find a large _p_. In a request of 480 ms, a 5%
part is 24 ms, so even a perfect fix leaves 456 ms.

### Sampling and instrumenting

A profiler can collect its data in two ways.

An **instrumenting** profiler adds code at the start and end of functions, and
records every call. It gives exact call counts. However, a small function that
runs millions of times pays that cost millions of times. The measured program
then stops behaving like the real one.

A **sampling profiler** interrupts the program at intervals and writes down the
_call stack_. That is the function running now, its caller, and so on back to
the start of the thread. A function that appears in 30% of the stacks was on the
stack, itself or through its callees, for about 30% of the profiled time. The
cost depends mainly on how often you sample.

Ten samples of a small program show how to read the stacks. In 6 of them,
`render` had called `template`, and in 3, `query` was running. In the last one,
`render` was running its own code. So `render` is in 7 of 10 stacks, but its
_self time_, when it ran itself, is 1 of 10.

**How many samples you need.** One sample every 10 ms is 100 samples per second
for each busy core. A 30 second profile of one busy core therefore holds about
3,000 samples. If samples are independent and random, the uncertainty of a share
follows from ordinary statistics, computed in
`scripts/experiments/profiling.ts`. Take a function with a true share of 5%.
With 100 samples the typical miss (the _standard error_) is 2.18 points. With
1,000 samples it is 0.69 points, and with 10,000 it is 0.22.

At 100 samples, a reading of 3% or 7% is ordinary for that function. A function
with a 1% share gets no sample at all in 37% of such runs, and in 82% of
20-sample runs. So a change from 5% to 4% means nothing with so few samples. Try
it below, where the profiler is simulated and the true shares are known.

```figure
name: flame-graph
alt:
  A flame graph built from simulated stack samples of a small program, with a
  table of each function's true and sampled self time. Fewer samples make small
  functions disappear.
samples: 100
guide:
  - "**Each box** is a function. The box under it is its caller, and its width is
    the share of samples whose stack contains it."
  - "**The table** shows self time: samples where the function itself was
    running, not one of the functions it called."
  - "**True** is what the simulation was given. A real profiler never knows it."
  - "**Sample again** repeats the run with new random samples, like profiling the
    same program twice."
  - "**Click a box** to zoom in on it. **Zoom out** returns to the whole graph."
  - "Choose 20 samples and press **sample again** a few times. Watch **date**,
    whose true share is 3%, and **log**. Then choose 10,000 and repeat."
```

_Figure: With few samples, small functions vanish or look several times bigger
than they are. More samples steady the picture._

**When the samples are not random.** The arithmetic above assumes that a sample
can land anywhere. A 2010 study of four Java profilers showed what happens when
it cannot[^mytkowicz]. All four took samples only at _yield points_, often
called _safepoints_: places in compiled code where the virtual machine can
safely stop a thread[^jep518]. The compiler leaves them out of some hot loops,
so the samples were charged to other methods. This is **safepoint bias**.

The profilers disagreed about the hottest method in four of the seven
benchmarks. The authors then slowed chosen methods down on purpose. A correct
profiler would assign all the added time to the slowed method, a slope of 1.0.
With method inlining switched off, the three profilers in that test averaged
0.26 to 0.29. The authors' own profiler, which sampled at random moments,
averaged 0.99[^mytkowicz].

The tools and virtual machines of that study are old, and the lesson lasts. Ask
where your profiler can take a sample. The authors of async-profiler, a Java
profiler, say it does not suffer from safepoint bias. It collects stacks another
way[^asyncprofiler]. Java's built-in recorder, JFR, also sampled outside
safepoints before JDK 25, but a wrong guess about the stack could crash the
virtual machine. Since JDK 25 it notes where a thread running Java code is when
the sample is due. It builds the stack at the next safepoint and corrects for
the gap. Its designers say that this keeps the bias small but does not remove
all of it[^jep518].

A related trap is a sampling timer that keeps step with periodic work in the
program. The 2010 study therefore recommends a random offset on each
interval[^mytkowicz].

### Reading a flame graph

Brendan Gregg invented the flame graph because his profilers had produced walls
of text. His description gives the rules[^flamegraphs]:

- **The y-axis is stack depth.** The root is at the bottom, and each box sits on
  its caller. Some tools draw it upside down, which is called an _icicle graph_.
- **The x-axis is the set of samples, sorted alphabetically.** It is not the
  passage of time, so the left part did not run first. Sorting puts identical
  stacks side by side, so they merge into one wide box. A _flame chart_ is the
  different figure that does put time on the x-axis.
- **Width is how often the frame was in the stacks.**
- **The top edge is what was running.** Everything below it is how the program
  got there.

So look for a wide _plateau_ on the top edge. That is a function doing much work
itself. A wide box low down is expected, because it includes everything it
called. In the simulated program above, `render` has a true share of 57.4%, but
its self time is only 4%. One box on top of it, `template`, has 49% and nothing
above it, so look there first.

Tools do not all follow the original design. The flame graph in pprof, the Go
profile viewer, puts the most expensive sibling first instead of sorting by
name[^pprofsrc].

These are the usual misreadings:

- **"A wide box is a slow function."** Samples cannot tell one call of 10 ms
  from 1,000 calls of 10 µs. You need a call count or a
  [trace](../../system-design/operations/distributed-tracing.md#reading-a-trace)
  for that.
- **"The colors mean something."** In the original design they are random and
  only separate neighbors[^flamegraphs]. Some tools use color for code type, so
  check the legend.
- **"A missing function cost nothing."** It may have had no sample, or the
  compiler may have merged it into its caller.
- **"It grew, so it got slower."** Width is a share, so when one part gets
  faster, the untouched parts grow. If a fix cuts a request from 480 to 220 ms,
  an untouched 40 ms part grows from 8% to 18%.

### Time spent waiting

A thread is either running on a CPU or it is not. **Off-CPU time** is the time
it spends blocked: on disk or network I/O, on a lock, on a timer, or waiting for
a free CPU[^offcpu].

```mermaid
stateDiagram-v2
    accTitle: On-CPU and off-CPU states of a thread
    accDescr: A thread runs, blocks on I/O or a lock, becomes ready when the event arrives, and waits for a CPU before it runs again.
    Running --> Blocked: I/O, lock, timer
    Blocked --> Ready: event arrives
    Ready --> Running: gets a CPU
    Running --> Ready: preempted
```

_Figure: A CPU profiler sees only Running. Time in the other two states still
delays the request._

A thread that queries a database moves to Blocked until the reply arrives. Then
it is Ready, but if every core is busy, it still waits. The two waits need
different fixes. Long Blocked time points at whatever the thread waits for, here
the database. Long Ready time points at too few free CPUs.

A CPU profile samples only running threads, so a request that waits 400 ms for a
database looks free. Two other views cover it:

- A **wall-clock profile** samples all threads at intervals, whether they run or
  not[^asyncprofiler].
- An **off-CPU trace** records each time the operating system puts a thread to
  sleep and wakes it, with the stack[^offcpu].

Two cautions apply. Idle threads that wait for work are off-CPU too, so keep
only the time that falls inside a request[^offcpu]. Scheduler events can also be
very frequent. Gregg tested a MySQL server with all 8 CPUs busy on purpose.
While a 10-second trace ran, recording every event with `perf` cut throughput by
9%, and counting stacks inside the kernel cut it by 6%. Both then cost more
while they processed the results[^offcpu].

**Lock contention** is a common cause of waiting: threads queue for a
[mutex](../../system-design/concurrency-and-transactions/concurrency-primitives.md#mutex)
that another thread holds. If every request holds the same lock for 2 ms, at
most 500 requests can pass in a second, with 8 threads or with 80. The sign is a
low CPU use together with a throughput that stops rising as you add threads. A
lock profile shows how long threads waited to get locks, and from which
code[^asyncprofiler]. Go has separate block and mutex profiles, both off by
default[^godiag]. The fix is to hold the lock for less time, split it, or stop
sharing the data.

An [event loop](./event-loops-and-thread-pools.md#blocking-the-loop) needs extra
care. A CPU profile can show which function blocks the loop, and only a delay
measurement shows how long other requests waited behind it.

### Memory profiles

Memory questions come in two kinds, and they need different numbers.

- **"What holds memory now?"** A heap profile of live objects answers it. Use it
  for a high footprint or a
  [leak](./garbage-collection.md#leaks-in-a-managed-language).
- **"What creates memory?"** An **allocation profile** counts allocations over a
  period, including objects that are already gone. Use it when garbage
  collection takes too much CPU or causes
  [pauses](./garbage-collection.md#pauses).

A service fills a 300 MiB cache once, at startup. A heap profile of live objects
shows it all day. An allocation profile that covers one minute in the afternoon
does not. A handler that builds and drops a 1 MiB string on each request does
the opposite.

Go's heap profile reports sampled allocations for both current and historical
use[^godiag]. The sampling is by volume: by default the runtime records on
average one allocation per 512 KiB allocated[^gomem]. async-profiler also
samples, using the private memory chunks that the Java virtual machine gives
each thread[^asyncprofiler]. It counts only allocations that really happen, so
an object the compiler optimized away does not appear[^asyncprofiler].

In an allocation flame graph, width is bytes (or object count) instead of CPU
samples. The widest box on the top edge is where the pressure comes from, which
may be far from where the memory is finally held.

### Profiling in production

Some costs appear only with real traffic, real data and real hardware.
**Continuous profiling** collects small profiles from production all the time,
so that you can compare today with last week.

Sampling is what makes it affordable. Google's GWP system, described in 2010,
collected CPU, heap and lock contention profiles from thousands of applications.
It profiled a random sample of machines, and capped sampling rates so that a
machine under profiling lost less than a few percent. Averaged over the whole
fleet, the authors put the overhead under 0.01%[^gwp]. That second number is
small mostly because most machines were not being profiled at a given moment.

Current numbers depend on the tool and the program. In December 2026, one team
reported a test of an on-demand CPU profiler on a development copy of their
daemon. It added a median 3% to the daemon's CPU time per request under equal
load[^cncf]. They kept it out of production for another reason. The program had
been built without _frame pointers_, a saved chain that lets a tool walk the
stack, and without symbol names. Only 2 of 22 sampled stacks had a function
name[^cncf].

[OpenTelemetry](../../system-design/operations/observability.md#traces-and-profiles)
is adding profiles beside traces, metrics and logs. As of December 2026 the
signal is in _alpha_, an early stage that comes before beta and
stable[^otelspec]. The project announced the public alpha in March 2026, with a
shared data format and a Linux agent. The agent uses eBPF, the part of the Linux
kernel that lets a tool run its own small programs there[^offcpu]. The project
says not to use the signal for critical production workloads yet[^otelalpha].

Measure the overhead yourself before you turn a profiler on. Collect one kind of
profile at a time when you need precision, because they can disturb each
other[^godiag].

### A benchmark you can trust

A **microbenchmark** times a small piece of code by running it many times. It is
good for comparing two versions of one function, and easy to get wrong.

**Dead code.** An optimizing compiler may remove work whose result nobody uses,
so you time an empty loop. The Go team shows a case where a benchmarked function
appears to run in under a nanosecond for this reason[^bloop].

**Constant input.** With the same argument every time, the compiler or the CPU
caches can make the work far cheaper than in real use.

```ts
// Wrong: one input, and nobody reads the result.
for (let i = 0; i < 1_000_000; i++) parsePrice("12.50");

// Better: varied input, used result, warm-up, many batches.
const inputs = ["12.50", "0.99", "1044.00", "7.05"];
let sink = 0;
function batch(): number {
  const start = performance.now();
  for (let i = 0; i < 1_000_000; i++) sink += parsePrice(inputs[i % 4]);
  return performance.now() - start;
}
for (let i = 0; i < 20; i++) batch(); // warm-up, not recorded
const times = Array.from({ length: 31 }, batch).sort((a, b) => a - b);
console.log({ median: times[15], min: times[0], max: times[30], sink });
```

Prefer your language's benchmark harness to a loop like this one. Go's `b.Loop`,
added in Go 1.24, keeps the compiler from removing the measured work and leaves
setup out of the timing[^bloop].

**Warm-up.** A runtime with a just-in-time (JIT) compiler starts slowly and
compiles hot code as it runs, so people discard the first iterations. The
assumption that it then settles does not always hold. A 2017 study ran small
benchmarks on seven virtual machines under tight control. Only 30% to 43.5% of
the pairs of virtual machine and benchmark reached a steady peak every time,
depending on the computer and its operating system[^warmup]. So plot the
iterations instead of trusting a fixed warm-up count.

**Noise and bias.** Other processes, CPU frequency changes and shared cloud
hardware add noise. Repeat runs, report the spread, and alternate the old and
new versions so that both see the same conditions. Repetition does not remove
_bias_, which pushes every run the same way. In one 2009 study, changing the
size of the environment variables moved the run time of a tiny program, often by
about 33%[^wrongdata]. The change shifted where data sat in memory. The authors
advise running each experiment in many randomized setups[^wrongdata].

**The wrong question.** A function can be twice as fast in a benchmark and
invisible in the service. Check the share in a profile first, then confirm the
gain with a
[load test](../../system-design/operations/autoscaling.md#load-tests) of the
whole system. A load test has its own trap, called
[coordinated omission](../../system-design/reliability/tail-latency.md#coordinated-omission).

## Trade-offs

| Method                     | Tells you                        | Costs                        | Misses                      |
| -------------------------- | -------------------------------- | ---------------------------- | --------------------------- |
| Sampling CPU profile       | Which code burns CPU             | Low, set by the sample rate  | Waiting, rare short events  |
| Wall-clock or off-CPU view | Where threads wait               | Grows with threads or events | Why the other side was slow |
| Instrumentation            | Exact call counts and durations  | Grows with the call rate     | Behavior without the probes |
| Distributed trace          | Which service or step took time  | Per recorded request         | Code with no span           |
| Microbenchmark             | Which of two versions is cheaper | Time to make it trustworthy  | Effects of the real program |

**Choose by where the time is.** Compare the request's CPU time with its total
time first. If most of it is CPU, take a sampling CPU profile. If most of it is
waiting, take a wall-clock profile or a trace. Leave the microbenchmark until a
profile has shown that the function matters.

**Stop when it is fast enough.** Each further gain tends to need more complex
code, which someone has to read and maintain. Once the target is met with some
margin, record the profile and the numbers, and stop. Sometimes the target is
not met and the profile is flat, with no large part left. The next step is then
a design change, such as caching, batching or doing less work. That is reasoning
from Amdahl's law: many small parts give many small ceilings.

A profile also averages over requests. If only the slowest 1% are slow, they may
take a different path, so profile or trace those requests rather than the whole
mix.

## Worked example

**The situation.** An order export endpoint takes 480 ms at the median, and the
goal is under 250 ms. A request uses 120 ms of CPU time. These numbers are
givens of the exercise, not measurements of a real system.

**Step 1: Compare wall time with CPU time.** The request is off-CPU for 480 −
120 = 360 ms. Even with free CPU work, it would take 360 ms, which is over the
goal. A CPU flame graph is the wrong place to start.

**Step 2: Look at the waiting.** A wall-clock profile of the request threads,
plus a trace, splits the 360 ms. These are also givens:

| Where the request waits  | Time   |
| ------------------------ | ------ |
| 150 database calls       | 300 ms |
| A lock on a shared cache | 40 ms  |
| Other I/O                | 20 ms  |

**Step 3: Find the large part.** The database is 300 of 480 ms, so _p_ is 0.625.
The trace shows one query for the orders, then one for each order's customer.
This is an [N+1 query](../../system-design/data-and-storage/n-plus-one.md).

**Step 4: Predict, then change one thing.** Fetching the customers in one batch
replaces 150 calls with 2. Assume, as one more given, that the two take 40 ms
together. The request would then take 480 − 300 + 40 = 220 ms, which meets the
goal. Amdahl's law agrees. A database part that gets 7.5 times faster makes the
request 2.18 times faster. Write the prediction down before you change the code.

```chart
type: bar
title: Where one export request spends its time
subtitle: Milliseconds, before the batch fix and predicted after it
unit: ms
labels: ["CPU", "Database", "Lock", "Other I/O"]
series:
  - name: Before
    values: [120, 300, 40, 20]
  - name: Predicted after
    values: [120, 40, 40, 20]
source: Givens of the worked example. The second series is a prediction.
```

_Figure: One change to the largest part takes the total from 480 ms to 220 ms,
which is under the 250 ms goal._

**Step 5: Measure again, the same way.** Run the same load before and after, on
the same hardware, several times. Check the median and the 99th percentile. A
result far from 220 ms means your model of the request is wrong. Profile again
before you add a second fix.

**Step 6: Stop.** The lock costs 40 ms, and the CPU work includes a serializer
that a flame graph would show as wide. Both can wait, because the goal is met.

**What this did not solve.** A customer with 100 times more orders makes a much
slower export, and a median hides it. That case may need paging or a background
job.

**The result.** One batched query takes the median from 480 ms to a predicted
220 ms, and the measurement in step 5 decides whether the prediction holds.

## In an interview

**Bring it up when** someone says a system is slow. Bring it up too before you
add a cache, a queue or machines to fix speed.

**Say it in one breath:** "First I'd fix the number and the target. Then I'd
check whether the time is on the CPU or waiting, profile that, change the
largest part, and measure again the same way."

**Expect these follow-ups:**

- CPU use is 15% and latency is high. What do you look at?
- How do you read a flame graph, and what does the x-axis mean?
- How would you profile in production without hurting users?
- Your benchmark says 3× faster and production shows nothing. Why?

## Self-check

<details>
<summary>A function takes 20% of a request. You make it ten times faster. How much faster is the request?</summary>

About 1.22 times. The new time is 0.8 + 0.02 = 0.82 of the old one, and 1 / 0.82
≈ 1.22. Even removing the function entirely gives only 1.25.

</details>

<details>
<summary>A request takes 2 seconds, and its CPU flame graph totals 50 ms. What happened?</summary>

The request spent about 1,950 ms off-CPU, waiting for something such as a
database, a network call, a lock or a free CPU. A CPU profile samples only
running threads, so use a wall-clock profile, an off-CPU trace or a distributed
trace.

</details>

<details>
<summary>Why is running a benchmark 1,000 times not enough?</summary>

Repetition reduces random noise, not bias. If something in the setup favors one
version, such as memory layout or a removed computation, every run repeats the
same error. Vary the setup, use the result, and check that the input resembles
real input.

</details>

## Related

- [Garbage Collection](./garbage-collection.md) — what an allocation profile is
  usually trying to reduce.
- [Event Loops and Thread Pools](./event-loops-and-thread-pools.md) — why one
  slow function or one full pool delays many requests.
- [Tail Latency](../../system-design/reliability/tail-latency.md) — the
  percentiles a performance target names, and how to measure them.
- [Distributed Tracing](../../system-design/operations/distributed-tracing.md) —
  finds the slow step across services before you profile inside one.
- [N+1 Query Problem](../../system-design/data-and-storage/n-plus-one.md) — a
  common cause of waiting that a trace shows at once.
- [Core Web Vitals](../../frontend-engineering/web-performance/core-web-vitals.md#finding-the-slow-part)
  — finding the slow part of a web page as users see it.

## Sources

[^knuth]:
    Donald E. Knuth, "Structured Programming with go to Statements." ACM
    Computing Surveys, 1974. <https://pic.plover.com/knuth-GOTO.pdf>

[^mytkowicz]:
    Todd Mytkowicz, Amer Diwan, Matthias Hauswirth, Peter F. Sweeney,
    "Evaluating the Accuracy of Java Profilers." PLDI, 2010.
    <https://plv.colorado.edu/papers/mytkowicz-pldi10.pdf>

[^asyncprofiler]:
    async-profiler project, "Profiling Modes" and README. Accessed
    December 2026.
    <https://github.com/async-profiler/async-profiler/blob/master/docs/ProfilingModes.md>,
    <https://github.com/async-profiler/async-profiler>

[^jep518]:
    Markus Grönlund, "JEP 518: JFR Cooperative Sampling." OpenJDK, delivered in
    JDK 25, 2025. <https://openjdk.org/jeps/518>

[^flamegraphs]:
    Brendan Gregg, "Flame Graphs." Accessed December 2026.
    <https://www.brendangregg.com/flamegraphs.html>

[^pprofsrc]:
    Google, pprof source, `internal/driver/html/stacks.js`. Accessed
    December 2026.
    <https://github.com/google/pprof/blob/main/internal/driver/html/stacks.js>

[^offcpu]:
    Brendan Gregg, "Off-CPU Analysis." Accessed December 2026.
    <https://www.brendangregg.com/offcpuanalysis.html>

[^godiag]:
    The Go Authors, "Diagnostics." Accessed December 2026.
    <https://go.dev/doc/diagnostics>

[^gomem]:
    The Go Authors, "Package runtime," `MemProfileRate`. Accessed December 2026.
    <https://pkg.go.dev/runtime#pkg-variables>

[^gwp]:
    Gang Ren, Eric Tune, Tipp Moseley, Yixin Shi, Silvius Rus, Robert Hundt,
    "Google-Wide Profiling: A Continuous Profiling Infrastructure for Data
    Centers." IEEE Micro, 2010.
    <https://research.google.com/pubs/archive/36575.pdf>

[^cncf]:
    Grace Park, Ihyeok Song, Eunseo Park, "Lessons from production: Scaling
    OpenTelemetry and measuring eBPF overhead." CNCF blog, 2026.
    <https://www.cncf.io/blog/2026/12/02/lessons-from-production-scaling-opentelemetry-and-measuring-ebpf-overhead/>

[^otelspec]:
    OpenTelemetry, "OpenTelemetry Profiles," specification status. Accessed
    December 2026. <https://opentelemetry.io/docs/specs/otel/profiles/>

[^otelalpha]:
    Alexey Alexandrov and others, "OpenTelemetry Profiles Enters Public Alpha."
    OpenTelemetry blog, 2026.
    <https://opentelemetry.io/blog/2026/profiles-alpha/>

[^warmup]:
    Edd Barrett, Carl Friedrich Bolz-Tereick, Rebecca Killick, Sarah Mount,
    Laurence Tratt, "Virtual Machine Warmup Blows Hot and Cold." OOPSLA, 2017.
    <https://arxiv.org/pdf/1602.00602>

[^wrongdata]:
    Todd Mytkowicz, Amer Diwan, Matthias Hauswirth, Peter F. Sweeney, "Producing
    Wrong Data Without Doing Anything Obviously Wrong!" ASPLOS, 2009.
    <https://users.cs.northwestern.edu/~robby/courses/322-2013-spring/mytkowicz-wrong-data.pdf>

[^bloop]:
    Junyang Shao, "More predictable benchmarking with testing.B.Loop." The Go
    Blog, 2025. <https://go.dev/blog/testing-b-loop>
