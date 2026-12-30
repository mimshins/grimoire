---
title: Garbage Collection
summary:
  How a runtime finds memory that a program can no longer use and frees it, and
  what that costs in memory, CPU, and pauses.
type: concept
status: reviewed
tags: [memory, performance, latency, runtime]
last-verified: 2026-12-30
aliases: [garbage collector, automatic memory management]
terms:
  Reachability: "#what-counts-as-garbage"
  GC root: "#what-counts-as-garbage"
  Mark and sweep: "#tracing-and-reference-counting"
  Reference counting: "#tracing-and-reference-counting"
  Generational hypothesis: "#generations"
  Stop-the-world pause: "#pauses"
  Write barrier: "#pauses"
  Memory leak: "#leaks-in-a-managed-language"
requires:
  - ./event-loops-and-thread-pools.md
---

# Garbage Collection

## TL;DR

- A collector frees objects that the program can no longer reach. It cannot free
  an object that you still reference, even if you will never use it again.
- **Tracing** follows references from the roots and frees the rest. **Reference
  counting** frees an object when its count hits zero, and needs extra help for
  cycles.
- A tracing collector pays mostly for _live_ data. More free heap means fewer
  collections, so you trade memory for CPU.
- Concurrent collectors shorten pauses by working while the program runs. They
  pay for it with CPU and with a small check on reference reads or writes.
- A memory leak in a managed language is a reference you forgot: a cache with no
  bound, or a listener nobody removed.

## Why it matters

A program asks for memory all the time, for every request, string, and list.
Memory is finite, so something has to give it back. If you give it back by hand
and free it too early, the program reads memory that now holds something else.
If you forget to free it, the process grows until it dies.

A _garbage collector_ is the part of a language runtime that does this job for
you. A _runtime_ is the support code that runs inside your process next to your
own code. Java, Go, JavaScript, Python, and C# all ship one.

The collector is not free. It uses CPU that your requests could use, it needs
spare memory, and it can stop your program for a moment. The collector is one of
the first suspects when slow requests raise the
[99th percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages).
It is also a suspect when a container dies for using too much memory. You cannot
judge that suspect without knowing how it works.

## How it works

Memory for your values comes from two places. The _stack_ holds values that die
when their function returns, so freeing them costs almost nothing. The _heap_
holds values whose lifetime the compiler cannot work out, and cleaning the heap
is the collector's job.[^goguide]

### What counts as garbage

The collector cannot know what your program will use in the future. It uses a
rule it can check instead. An object is _reachable_ if the program can get to it
by following references, and an unreachable object is garbage.

The walk has to start somewhere. The starting points are the _GC roots_. They
are the references the program holds directly, such as local and global
variables.[^goguide] The objects and their references form the _object graph_.
_Reachability_ means being connected to a root in that graph.

This rule is safe, because a program cannot use an object it cannot reach. It is
also generous. An object that you still reference but never read again is
reachable, so it stays.

### Tracing and reference counting

There are two basic ways to find garbage. One looks for what is alive, and the
other counts what points to each object.

_Tracing_ starts at the roots, follows every reference, and treats whatever it
visits as alive. The classic form is _mark and sweep_:

1. **Mark.** Walk the graph from the roots and put a mark on each object you
   reach.
2. **Sweep.** Walk the heap and make every unmarked object's memory available
   again.[^goguide]

_Reference counting_ stores a number in each object: how many references point
to it. A new reference adds one and a removed reference subtracts one. At zero,
the object is freed, and the objects it pointed to lose one each.[^pygc]

Counting has a blind spot. Two objects that point to each other keep each
other's count at one, even after the program drops every other way to reach
them. This is a _reference cycle_. CPython counts references, so it runs a
second collector whose only job is to find unreachable cycles.[^pygc]

```figure
name: object-graph
alt: A graph of five objects held by two roots. Two of the objects point to each
  other. The reader drops references and compares mark and sweep with reference
  counting.
guide:
  - "**Boxes marked root** stand for references the program holds directly. The
    lettered boxes are objects on the heap."
  - "**An arrow** is a reference. D and E point to each other, which makes a
    cycle."
  - "**The second line in a box** says what the collector knows: no mark, marked,
    a reference count, or freed."
  - "**A thick outline** means marked. **A dashed outline** means freed."
  - "**Collector step** marks one reachable object, and the last step sweeps."
  - "**Dropping a reference** clears the marks, so marking starts over. Real
    concurrent collectors do not restart, as the text below explains."
  - "Try this: choose reference counting and drop C → D. D and E stay in memory
    with a count of 1. Then choose mark and sweep, drop the same reference, and
    step until the sweep."
```

_Figure: Counting frees at once and misses the cycle. Tracing frees the cycle
but only when it runs._

With reference counting, B and D both start at 2. Drop the reference from global
to C, and C falls to 0 and is freed. That leaves B and D at 1 each. B stays,
correctly, because A still points to it. D stays too, but only E points to it,
and only D points to E. The count is the same for both, so it cannot tell a live
object from a dead cycle.

The table shows how the simple versions compare.[^bacon]

|                                | Tracing   | Reference counting |
| ------------------------------ | --------- | ------------------ |
| When the work happens          | In cycles | A little all along |
| Extra cost per reference write | None      | High               |
| Throughput                     | Higher    | Lower              |
| Pauses                         | Longer    | Shorter            |
| Collects cycles                | Yes       | No                 |

Production collectors mix the two ideas. Bacon and colleagues showed that
tracing and counting are mirror images. They also showed that high-performance
collectors are hybrids of the two.[^bacon] So read the table as a description of
the two starting points. "Shorter pauses" also has an exception, because
dropping the last reference to a huge structure frees all of it in one go.

#### Sweeping, copying, and compaction

Sweeping leaves live objects where they are, so free memory ends up as holes
between them. This is _fragmentation_: there is free space, but it is in pieces
too small for some requests. A _compacting_ collector moves live objects
together to close the holes. It then has to update every reference to a moved
object.

A _copying_ collector goes further and always moves the survivors into an empty
area, after which the whole old area is free. V8, the JavaScript engine in
Chrome and Node.js, does this for new objects with two halves, one of which
stays empty. It compacts only the badly fragmented pages of old objects, because
moving long-lived data is expensive.[^v8] Go's collector does not move objects
at all.[^goguide]

Where a tracing collector spends its time follows from this. Marking touches
live objects only, so a large amount of garbage costs little to mark. In Go's
cost model, CPU per cycle grows with the live heap. Sweeping is small enough to
ignore.[^goguide] Ten megabytes of survivors in a heap full of dead objects is
cheap. A gigabyte of survivors is expensive every time the collector visits it.

### Generations

Marking the whole heap again and again is wasteful when most of it has not
changed. The _generational hypothesis_ says that most objects die young.[^v8]
Think of the strings and temporary lists that one request creates and then
drops.

A _generational_ collector splits the heap by age:

- New objects go into the _young generation_, which is small and collected
  often.
- Objects that survive some collections move to the _old generation_, which is
  collected rarely.

A young collection is cheap because few objects in it are still alive. It has
one complication: an old object may point to a young one. When a cache that
moved to the old generation stores a new entry, that may be the only reference
to the entry. A young collection that skipped the old generation would free data
that the cache still holds. So the runtime records such references as the
program writes them.[^jep439]

G1 and ZGC in Java, V8, and the default CPython build all use
generations.[^g1][^jep439][^v8][^pygc] ZGC has had no other mode since JDK
24.[^jep439] CPython 3.14.0 to 3.14.4 shipped an incremental collector, and
3.14.5 returned to the generational one after reports of high memory use in
production.[^py314] Go's collector is not generational, as of Go 1.27.[^mgc]

Go 1.26 changed how it scans small objects, in a design called Green Tea. The Go
team expects 10% to 40% less collection overhead in programs that collect
heavily, which is the vendor's own estimate.[^go126]

### Pauses

The simplest way to collect is to stop the program, collect, and continue. That
is a _stop-the-world pause_. It is safe because nothing changes the graph while
the collector reads it, but every request in flight waits.

Three techniques shorten the wait, and V8's authors describe them this way.[^v8]
A _parallel_ collector still stops the program but uses several threads. An
_incremental_ collector does the work in small slices between stretches of your
code. A _concurrent_ collector works on other threads while your code runs.

Concurrency creates a new problem, because the program edits the graph during
the walk. The diagram shows one way an object gets lost.

```mermaid
sequenceDiagram
    accTitle: A reference hidden from a concurrent collector
    accDescr: The collector finishes object A, the program then moves the only reference to C from B into A, and a write barrier reports C so it is not freed.
    participant P as Program
    participant H as Heap
    participant G as Collector
    G->>H: scan A, done with A
    P->>H: store C into A
    P->>G: barrier: C was stored
    P->>H: remove C from B
    G->>H: scan B, finds no C
    G->>H: scan C anyway
```

_Figure: Without the barrier's report, the collector never looks at C and frees
an object that A still uses._

Neither scan is wrong at its own moment. When the collector scans A, C is not
there yet. When it scans B, C has already left. The collector does not return to
A, so only the third arrow, the barrier's report, keeps C alive.

A _write barrier_ is a few instructions that the compiler adds where your code
stores a reference. They tell the collector what changed.[^goguide][^v8] A _read
barrier_ is similar code where your code loads a reference. A collector that
moves objects concurrently can use one, so that your code always sees the
object's current address.[^jep439]

A concurrent collector also errs on the side of keeping objects. Go's barrier
reports the old target of an overwritten reference as well as the new one, and
new objects count as live during marking.[^mgc] So an object that you drop
during marking can survive until the next cycle.

The table shows what each project says about its own collector, as of
December 2026. The V8 row comes from a post of 2019.

| Collector                 | How it works                                                | What it says about pauses                                             | What you pay                                                             |
| ------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| G1, the Java default[^g1] | Generational, copies in pauses, marks concurrently          | Aims for a goal (200 ms by default) with high probability, not always | Throughput tends to be slightly lower than with Java's throughput option |
| ZGC, Java[^jep439]        | Generational, marks and moves concurrently                  | Typically under 1 ms, for heaps up to terabytes                       | Read and write barriers, and CPU for concurrent threads                  |
| Go[^goguide][^mgc]        | Not generational, does not move, marks concurrently         | Stops of the whole program do not grow in proportion to heap size     | 25% of CPU while marking, barriers, and helper work by busy goroutines   |
| V8[^v8]                   | Generational, parallel young collection, concurrent marking | Shorter pauses on the main thread than before                         | Write barriers and helper threads                                        |

Since JDK 27, G1 is the default on every machine. Earlier versions picked the
simpler Serial collector on machines with one CPU or under 1,792 MB of
memory.[^jep523]

In the Go row, a _goroutine_ is a
[lightweight thread](./event-loops-and-thread-pools.md#lightweight-threads). If
goroutines allocate faster than the collector marks, it makes them help, which
slows the requests that are allocating.[^goguide]

A short pause does not guarantee a short request. Cai and colleagues measured
five collectors in OpenJDK 17. In one benchmark, with a heap three times the
minimum, the two low-pause collectors generally paused for less time. Their
request latency was still 10 to 100 times worse than with the other three.[^lbo]
Barriers and concurrent threads slow the program between pauses, and a collector
that falls behind can stall the threads that allocate.[^lbo] These were older
versions, including ZGC before it had generations. So measure your own service.

### Heap size against work

A collector decides _when_ to run, and that decision sets the cost. Go computes
a target for the next cycle. In simplified form, `GOGC` is a percentage of what
survived the last cycle. The program may allocate that much new memory. The
default is 100. With 200 MiB alive, the program allocates about 200 MiB more
before the cycle must finish.[^goguide] The full formula also counts the roots.

A larger target means fewer cycles for the same allocations. At 100 MiB of new
objects a second, that program collects about every 2 seconds. With `GOGC` at
200, it may allocate 400 MiB and collects about every 4. Doubling `GOGC` roughly
doubles the spare memory and halves the collector's CPU.[^goguide] Other
runtimes have their own knobs, such as Java's maximum heap size.

The trade is visible in a study from 2005. Hertz and Berger simulated Java
programs with a generational collector. They compared them with the same
programs freeing each object explicitly, at points taken from an earlier run.
Here the heap size is a multiple of the smallest heap in which the collector
could run. Even that smallest heap took about twice the memory of explicit
freeing.[^hertz]

```chart
type: line
title: Run time with collection, relative to manual freeing
subtitle: 100 = as fast as manual freeing. Geometric mean of the benchmarks, simulated
labels: ["1.0x", "1.5x", "2.0x", "2.5x", "3.0x", "3.5x", "4.0x"]
xLabel: Heap size, as a multiple of the minimum
zero: false
unit: "%"
series:
  - name: Generational collector
    values: [169, 117, 108, 104, 102, 100, 100]
source:
  "[Hertz and Berger, 2005](https://people.cs.umass.edu/~emery/pubs/gcvsmalloc.pdf), Table
  4, reachability-based manual freeing."
```

_Figure: A tight heap is expensive, and each extra step of memory buys less than
the one before._

The exact numbers belong to old hardware and old collectors, but the shape of
the curve is what the cost model predicts. The OpenJDK 17 study also estimated
the cost with heaps of 2.4 times the minimum. There, collection added at least
7% to 82% to run time, depending on the collector.[^lbo]

#### Container limits

A container has a hard memory limit. The kernel may kill a process that goes
over it.[^k8s] A target that only tracks live data ignores this. If live data
grows, the target grows with it and can pass the limit.

Go has a second setting for this, `GOMEMLIMIT`. It caps the memory the runtime
uses, so the collector runs more often as use approaches the cap. The Go guide
suggests _headroom_, which means unused room. It advises 5% to 10% of the
container, for memory the runtime does not know about.[^goguide]

The limit is soft. If live data nearly fills it, the collector would run without
end, a state called _thrashing_. Go caps the collector at about 50% of CPU time
and lets memory pass the limit instead.[^goguide]

### Leaks in a managed language

A _memory leak_ here is memory that the program will never use again but can
still reach. The collector is right to keep it. The usual causes are these:

- **A cache with no bound.** A map that only gains entries is a slow leak. Give
  it a maximum size and an
  [eviction](../../system-design/core-concepts/caching.md#eviction) rule.
- **A listener nobody removed.** A long-lived object holds a list of callbacks,
  and each callback holds whatever it captured.
- **A growing registry or queue.** Entries for finished work stay because no
  code path deletes them on errors.
- **A stuck task.** A goroutine that stays blocked forever keeps its local
  variables alive. A promise that never settles does the same while something
  still holds a way to settle it.

The listener leak looks like this in TypeScript:

```ts
import { EventEmitter } from "node:events";

type Client = {
  send(price: number): void;
  onClose(done: () => void): void;
};

const prices = new EventEmitter();

function subscribe(client: Client) {
  const listener = (price: number) => client.send(price);
  prices.on("price", listener);
  // Without this line, `prices` keeps every client that ever connected.
  client.onClose(() => prices.off("price", listener));
}
```

Remove that last line, and follow the references after a client disconnects. The
module still holds `prices`, which holds `listener`, which holds `client`. The
collector must keep all three, and every new price still calls `send` on a
client that is gone.

To help find this kind of leak, Node.js warns by default when one emitter has
over 10 listeners for an event.[^node] Treat the warning as a lead. A server
with many real subscribers can pass 10 without any leak.

To find a leak, watch the memory that survives collection over hours. A steady
climb under steady load is the sign. Then compare two heap snapshots, or use a
[memory profile](./profiling.md#memory-profiles), to see which objects grew and
what holds them.

## Trade-offs

A collector balances three things, and improving one usually costs another.

| You want more    | How you get it                          | What you give up                    |
| ---------------- | --------------------------------------- | ----------------------------------- |
| Throughput       | Stop-the-world collection, a large heap | Longer pauses, more memory          |
| Short pauses     | Concurrent collection                   | CPU, barrier overhead, spare memory |
| Small memory use | Collect more often                      | CPU                                 |

Decide by who waits. For a nightly batch job, choose throughput, because nobody
notices a pause. For a service with a latency target, start with short pauses,
and give the collector spare CPU and memory. Then compare request latency, since
shorter pauses alone do not guarantee faster requests.

**Fewer allocations help all three.** An object you never allocate costs nothing
to collect. Measure first with an
[allocation profile](./profiling.md#memory-profiles), because reusing objects by
hand makes code harder to read and can keep memory alive longer.

### Without a collector

Rust has no garbage collector. Each value has one _owner_. When the owner goes
out of scope, Rust drops the value and frees its memory. The compiler checks the
rules, including who may use a value after it moves.[^rust] You get predictable
freeing with no collection cycles. You pay by expressing lifetimes in your code.
Shared data often uses `Rc`, a reference-counted pointer, and a cycle of `Rc`
values leaks.[^rustrc]

## Worked example

**The situation.** A Go service runs in a container with a 1,024 MiB memory
limit and 4 CPUs. It allocates 100 MiB per second. The collector marks 500 MiB
per CPU-second, and memory outside the heap is 50 MiB. Normally 200 MiB survives
each cycle. A new in-process cache will raise that to 600 MiB. These are givens
of the exercise, not measurements. The goal is to ship the cache without a
restart loop.

**Step 1 — Compute today's cost.** With `GOGC=100`, the spare room equals the
live heap, which is 200 MiB. Peak use is 200 + 200 + 50 = 450 MiB. The collector
runs 100 / 200 = 0.5 times per second, and each cycle marks for 200 / 500 = 0.4
CPU-seconds. That is 0.2 of one CPU.

**Step 2 — Add the cache and change nothing.** Peak use becomes 600 + 600 + 50 =
1,250 MiB. That is over the limit, so the container is killed.

**Step 3 — Set a memory limit.** Take `GOMEMLIMIT` as 950 MiB, which leaves
about 7% headroom. The spare room is now 950 − 50 − 600 = 300 MiB. The collector
runs 0.33 times per second at 1.2 CPU-seconds each, which is 0.4 of a CPU. The
service survives, and the cache costs an extra 0.2 of a CPU.

**Step 4 — Check what happens if the cache grows.** The same arithmetic for
larger live heaps gives the chart below.

```chart
type: line
title: CPU spent marking under a 950 MiB memory limit
subtitle: CPUs kept busy by the collector. 200 to 850 MiB of live data
labels: ["200", "400", "600", "700", "800", "850"]
xLabel: Live heap in MiB (steps are not evenly spaced)
series:
  - name: CPUs
    values: [0.2, 0.2, 0.4, 0.7, 1.6, 3.4]
source: Cost model, `scripts/experiments/garbage-collection.ts`.
```

_Figure: The cost stays low until the live data nears the limit, and then it
climbs steeply._

At 850 MiB the model asks for 3.4 CPUs. Go caps the collector near half of the 4
CPUs, so in reality memory would pass 950 MiB and the kernel could kill the
process.[^goguide][^k8s]

**Step 5 — Bound the cache.** The limit cannot save an unbounded cache, so give
it a maximum size. Planning for 600 MiB of live data leaves room for traffic
peaks. Alert on the live heap after collection, well before 700 MiB.

**What this did not solve.** The model ignores roots, pauses, and helper work by
allocating goroutines. It also assumes a steady allocation rate. A load test
with real traffic has to confirm the numbers.

**Result.** A memory limit keeps the service alive at 600 MiB of live data, and
a size bound on the cache keeps it there.

## In an interview

Bring it up when the design has a latency target on a managed runtime, a large
in-process cache, or a memory limit. Say it like this:

> "The collector's cost follows the live data and how often it runs. A large
> in-heap cache raises memory use and marking work. So I would bound it or move
> it out of the process. Then I would watch pauses and the heap after
> collection."

Likely follow-ups:

- **"Why does a concurrent collector need barriers?"** The program changes
  references during marking, and the barrier reports the changes.
- **"Can Java or Go leak memory?"** Yes, through references that are still
  reachable.

## Self-check

<details>
<summary>Two objects point only to each other. Who frees them?</summary>

A tracing collector does, because no root reaches them. Plain reference counting
does not, because each count stays at one.

</details>

<details>
<summary>A service allocates a lot but keeps little. Is collection expensive?</summary>

Marking is cheap per cycle, since it visits only live objects. The cost still
grows with how often cycles run, so more heap room or fewer allocations reduce
it.

</details>

<details>
<summary>Why can a memory limit make a service slower instead of saving it?</summary>

As live data nears the limit, the spare room shrinks and cycles run more often.
Each cycle marks almost the same live data and frees very little.

</details>

## Related

- [Event Loops and Thread Pools](./event-loops-and-thread-pools.md#blocking-the-loop)
  — a pause blocks a single-threaded loop like any long task.
- [Profiling](./profiling.md#memory-profiles) — find what allocates and what
  holds memory.
- [Tail Latency](../../system-design/reliability/tail-latency.md) — why rare
  pauses matter when one request fans out to many services.
- [Caching](../../system-design/core-concepts/caching.md#eviction) — the bound
  that stops a cache from becoming a leak.
- [Memory Leaks in the Browser](../../frontend-engineering/web-performance/browser-memory-leaks.md)
  — what keeps objects alive in a web page, and how to find it.

## Sources

[^goguide]:
    The Go Authors, "A Guide to the Go Garbage Collector." Accessed
    December 2026. The page says it describes Go 1.19.
    <https://go.dev/doc/gc-guide>

[^mgc]:
    The Go Authors, "runtime/mgc.go," source of Go 1.27.0. 2026.
    <https://github.com/golang/go/blob/go1.27.0/src/runtime/mgc.go>

[^go126]:
    The Go Authors, "Go 1.26 Release Notes." 2026. <https://go.dev/doc/go1.26>

[^bacon]:
    D. F. Bacon, P. Cheng, and V. T. Rajan, "A Unified Theory of Garbage
    Collection." OOPSLA, 2004.
    <https://web.eecs.umich.edu/~weimerw/2012-4610/reading/bacon-garbage.pdf>

[^hertz]:
    M. Hertz and E. D. Berger, "Quantifying the Performance of Garbage
    Collection vs. Explicit Memory Management." OOPSLA, 2005.
    <https://people.cs.umass.edu/~emery/pubs/gcvsmalloc.pdf>

[^lbo]:
    Z. Cai, S. M. Blackburn, M. D. Bond, and M. Maas, "Distilling the Real Cost
    of Production Garbage Collectors." arXiv, 2021.
    <https://arxiv.org/pdf/2112.07880>

[^g1]:
    Oracle, "Garbage-First (G1) Garbage Collector." HotSpot Virtual Machine
    Garbage Collection Tuning Guide, JDK 25. Accessed December 2026.
    <https://docs.oracle.com/en/java/javase/25/gctuning/garbage-first-g1-garbage-collector1.html>

[^jep439]:
    OpenJDK, "JEP 439: Generational ZGC." 2023. <https://openjdk.org/jeps/439>
    The older mode was removed by "JEP 490: ZGC: Remove the Non-Generational
    Mode." 2024. <https://openjdk.org/jeps/490>

[^jep523]:
    OpenJDK, "JEP 523: Make G1 the Default Garbage Collector in All
    Environments." 2025, delivered in JDK 27. <https://openjdk.org/jeps/523>

[^py314]:
    Python Software Foundation, "What's New in Python 3.14." Accessed
    December 2026. <https://docs.python.org/3.14/whatsnew/3.14.html>

[^v8]:
    P. Marshall, "Trash talk: the Orinoco garbage collector." V8 blog, 2019.
    <https://v8.dev/blog/trash-talk>

[^pygc]:
    CPython developers, "Garbage collector design." CPython internal
    documentation. Accessed December 2026.
    <https://raw.githubusercontent.com/python/cpython/main/InternalDocs/garbage_collector.md>

[^rust]:
    S. Klabnik, C. Nichols, C. Krycho, and the Rust community, "What Is
    Ownership?" The Rust Programming Language. Accessed December 2026.
    <https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html>

[^rustrc]:
    S. Klabnik, C. Nichols, C. Krycho, and the Rust community, "Reference Cycles
    Can Leak Memory." The Rust Programming Language. Accessed December 2026.
    <https://doc.rust-lang.org/book/ch15-06-reference-cycles.html>

[^node]:
    Node.js, "Events." Node.js API documentation. Accessed December 2026.
    <https://nodejs.org/api/events.html>

[^k8s]:
    The Kubernetes Authors, "Resource Management for Pods and Containers."
    Accessed December 2026.
    <https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/>
