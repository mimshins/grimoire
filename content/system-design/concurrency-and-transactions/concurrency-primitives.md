---
title: Concurrency Primitives
summary:
  The tools that keep shared memory correct when several threads run in one
  process — locks, atomic variables, and channels — and what each one costs.
type: concept
status: draft
tags: [concurrency, threads, synchronization]
last-verified: 2026-11-19
aliases: [synchronization primitives, thread synchronization]
terms:
  Event loop: "#units-of-execution"
  Race condition: "#races-and-the-critical-section"
  Data race: "#races-and-the-critical-section"
  Critical section: "#races-and-the-critical-section"
  Mutex: "#mutex"
  Read-write lock: "#read-write-lock-and-semaphore"
  Semaphore: "#read-write-lock-and-semaphore"
  Condition variable: "#condition-variable"
  Atomic variable: "#atomic-variables-and-compare-and-swap"
  Channel: "#channels"
  Lock-free: "#lock-free-and-blocking"
  Priority inversion: "#failure-modes"
---

# Concurrency Primitives

## TL;DR

- Threads that share memory can interleave in the middle of an operation.
  `hits++` is a read, an add, and a write; run it from two threads and
  increments disappear without an error.
- A _critical section_ is code that must run as one step. A **mutex** lets one
  thread in at a time; read-write locks, semaphores, and condition variables are
  variations for many readers, for _N_ at a time, and for waiting.
- An **atomic variable** makes one operation on one value indivisible, with no
  lock. **Compare-and-swap** writes only if nobody else wrote first, and is
  retried in a loop. A **channel** avoids sharing: one thread owns the data.
- Locks bring deadlock, starvation, priority inversion, and contention. Share
  less, hold locks briefly, take them in one order, and prefer a ready-made
  concurrent structure to your own.

## Why it matters

A server handles many requests at once, and they are rarely independent: they
share a cache, a connection pool, a rate limiter, a counter. Each of those is
memory that several threads read and write. Take a hit counter, in Go:

```go
var hits int

func record() {
	hits++ // read hits, add one, write hits back
}
```

`hits++` reads as one step and runs as three. If two goroutines both read 41
before either writes, both write 42, and one hit is gone. Nothing crashes; the
count is just wrong. It is the in-memory twin of a database's
[lost update](../core-concepts/transactions.md#anomalies).

Whether it goes wrong depends on the order the scheduler picks. Two threads that
each increment twice, as a read and a write, can interleave in 70 orders;
walking them all (`scripts/experiments/concurrency-primitives.mjs`) finds 6 that
end at 4, 32 at 3, and 32 at 2. A real scheduler does not choose among them
evenly, so the wrong ones can stay hidden through testing.

## How it works

### Concurrency and parallelism

_Concurrency_ is a property of structure: a program composed of independently
executing tasks. _Parallelism_ is a property of execution: several computations
running at the same instant[^gerrand]. One core gives concurrency without
parallelism by switching between tasks, and a switch between the read and the
write is all the lost increment needs. More cores speed a program up only when
its work divides into pieces that can run independently[^go-faq].

### Units of execution

| Unit              | What it is                                                                                                        | What it costs                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process           | An address space with one or more threads running in it[^posix-defs]                                              | Nothing is shared by accident, so nothing is shared for free: data crosses between processes only where the program arranges it                                   |
| OS thread         | A flow of control inside a process; whatever one thread can address, every thread in the process can[^posix-defs] | Sharing is free and so are races. Each thread takes system resources, and a process runs out of those at a far smaller count than it would of goroutines[^go-faq] |
| User-level thread | A function the language runtime multiplexes onto a set of OS threads: a coroutine, a goroutine[^go-faq]           | A few kilobytes of stack to start, so hundreds of thousands fit in one address space[^go-faq]. They still share memory, and still race                            |
| Event loop        | One thread that runs callbacks one after another, with a small worker pool for expensive tasks[^node]             | A callback runs without interruption, so it needs no lock for the loop's own data; a slow callback stalls every other client[^node]                               |

### Races and the critical section

A _data race_ has a precise definition: two threads access the same memory
location concurrently, at least one access is a write, and at least one is
unsynchronized[^rust-races]. Go's memory model defines it in the same terms and
allows an implementation to halt a program that has one[^go-mem].

A _race condition_ is broader: any outcome that depends on the order in which
threads happen to run. The two are separate: safe Rust guarantees the absence of
data races and, as its documentation says, does not prevent race
conditions[^rust-races]. `if seats > 0 { seats-- }` shows why: make each access
individually safe and two threads can still both pass the check before either
decrements.

Both are cured the same way. Find the _critical section_ — the stretch of code
that must appear to every other thread as a single step — and keep a second
thread out of it. The primitives differ in how.

```figure
name: lost-increment
alt:
  Two threads, A and B, each add one to a shared counter twice, taking turns one
  operation at a time. With no protection the counter ends at 2 instead of 4;
  with a mutex or a compare-and-swap loop it ends at 4.
guide:
  - "**Each row is a thread** and each column is one step of the schedule. The
    letter is the operation: R read, W write, L lock, U unlock, C
    compare-and-swap. Dim letters have not run yet."
  - "**The middle row, n,** is the counter after each step, in bold on the
    steps that changed it."
  - "**A filled cell** is a write that overwrote the other thread's increment:
    its value was computed from a read that had gone stale."
  - "**A dashed cell** was refused: a lock request that found the lock taken, or
    a compare-and-swap that found the counter changed."
  - "Step through with no protection as far as the first filled cell. Then
    switch protection and watch where each guard stops the same interleaving:
    the mutex before B reads, compare-and-swap just as B tries to write."
```

_Figure: The same turn-taking schedule loses two increments unprotected and none
under either guard. A mutex makes the second thread wait before it reads;
compare-and-swap lets it read and refuses its stale write._

### Mutex

A _mutex_ (mutual exclusion lock) has one owner at a time. A thread locks it
before the critical section and unlocks it after — in Go,
`mu.Lock(); hits++; mu.Unlock()` on a `sync.Mutex` — and a thread that finds it
locked blocks until it is free[^go-sync].

The mutex guards nothing by itself. It works because every access to `hits`
takes `mu` first — reads included, since an unlocked read concurrent with a
write is still a data race[^go-mem].

### Read-write lock and semaphore

A _read-write lock_ admits any number of readers or one writer[^go-sync], for
data that is read far more often than it changes.

A _semaphore_ counts permits: acquiring takes one, or waits when none is left;
releasing returns one. Where a mutex admits one thread, a semaphore admits _N_,
which makes it the tool for
[capping concurrent use](../reliability/bulkhead.md#semaphore-or-thread-pool) of
a resource. In Go a buffered channel serves as one, with its capacity as the
limit[^go-mem].

### Condition variable

A _condition variable_ lets a thread sleep inside a critical section until
something about the shared state becomes true[^posix-defs] — a queue is no
longer empty, a pool has a free connection. Waiting releases the mutex and
suspends the thread as one atomic step, and takes the mutex again before
returning. Other threads ran in between, so the condition may be false again:
the wait sits in a loop, `for len(queue) == 0 { ready.Wait() }`, never under an
`if`[^go-sync].

### Atomic variables and compare-and-swap

An _atomic variable_ makes one operation on one value indivisible: load, store,
add, swap[^go-atomic]. Declared as `atomic.Int64`, the counter is fixed by
`hits.Add(1)`, with no lock.

_Compare-and-swap_ (CAS) is the conditional one: set the value to `new` only if
it still equals `old`, and report whether that happened[^go-atomic]. The pattern
is to read, compute, swap, and start over if someone else got there
first[^herlihy]:

```go
var seats atomic.Int64

func reserve() bool {
	for {
		n := seats.Load()
		if n == 0 {
			return false
		}
		if seats.CompareAndSwap(n, n-1) {
			return true
		}
	}
}
```

An atomic covers one variable; two that must change together are two steps
again, and need a lock. Go's documentation says these functions "require great
care" and belong to low-level code[^go-atomic]. The same idea applied to a
database row or a remote key is the subject of
[Atomic and Commutative Operations](./atomic-operations.md#compare-and-set).

### Channels

A _channel_ carries values from one thread to another. Instead of guarding a
variable, give it to one goroutine and have the others send to it: "share memory
by communicating"[^go-faq]. A send is ordered before the completion of its
receive, so the handoff itself is the synchronization[^go-mem]. Between
processes, the same shape is a
[message queue](../core-concepts/message-queues.md).

```go
func count(add <-chan int, total chan<- int) {
	n := 0 // only this goroutine ever touches n
	for delta := range add {
		n += delta
	}
	total <- n
}
```

### Lock-free and blocking

A lock is _blocking_: if its holder is delayed, everyone waiting is delayed with
it. An algorithm is _lock-free_ if some thread always makes progress however the
others are delayed, and _wait-free_ if every thread does[^herlihy]. The
`reserve` loop is lock-free: a swap fails only because another thread's swap
succeeded. Lock-free is a progress guarantee, not a speed claim, and it still
allows one unlucky thread to starve in principle[^herlihy].

## Trade-offs

Every primitive buys correctness with waiting or with care.

| Primitive          | Fits                                               | Costs                                                                                              |
| ------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Mutex              | Any invariant, over one variable or several        | Waiters queue behind the holder; every hazard under [Failure modes](#failure-modes)                |
| Read-write lock    | Read-mostly data whose reads take a while          | More bookkeeping than a mutex: no gain when writes are frequent or reads are short[^java-rwlock]   |
| Semaphore          | At most _N_ users of a pool or a downstream call   | It limits a count; the data still needs its own guard                                              |
| Condition variable | Waiting for state to change                        | Needs its mutex and its loop; Go's documentation suggests a channel for the simple cases[^go-sync] |
| Atomic, CAS        | One value: a counter, a flag, a pointer            | Does not compose across variables; retries under contention                                        |
| Channel            | Handing work or ownership from one task to another | A handoff between threads on every operation, which can cost more than the work it guards[^go-faq] |

Four rules keep the cost down:

1. **Share less.** Data that one thread owns, or that never changes once built,
   needs no primitive at all.
2. **Hold locks briefly.** A lock held across a network call makes every waiter
   pay for it; the [worked example](#worked-example) puts a number on that.
3. **One lock order.** A deadlock needs a circular chain of waiters. If every
   thread takes locks in the same global order, no circle can form[^coffman].
4. **Prefer higher-level constructs** — a concurrent queue, a worker pool, a
   channel. Go's `sync` package calls most of its own types tools for low-level
   library routines[^go-sync].

## Failure modes

- **Deadlock.** Two threads each hold a lock and wait for the other's; neither
  can ever proceed[^coffman]. Lock ordering prevents it. Databases detect it and
  abort one side instead: see
  [Locks and Deadlocks](./locks-and-deadlocks.md#detection-and-prevention).
- **Starvation.** A thread never gets its turn because others keep getting in
  first. A steady stream of readers could shut a writer out; Go's read-write
  lock blocks new readers once a writer is waiting, for that reason[^go-sync].
- **Priority inversion.** A high-priority thread that is ready to run does not,
  while a lower-priority one does — often because of contention for a
  lock[^posix-defs].
- **Contention.** Many threads wanting one lock pass through it one at a time,
  so added cores add waiting instead of throughput; a program that spends more
  time synchronizing than computing can get slower with more CPUs[^go-faq].

## In practice

- **Go**'s toolchain includes a race detector (`go build -race`) that reports a
  data race and halts the program[^go-mem].
- **Java** ships the read-write lock as a library interface; its documentation
  says only profiling shows whether it helps[^java-rwlock].

## Worked example

**The situation.** A ticket service runs as one process with 8 worker threads
and keeps each event's free seats in memory. A sale checks for a free seat,
takes it, and charges the card through a payment provider, which takes 200 ms.
These are givens of the exercise, not measurements of a real system. The goal:
never sell a seat twice, and never let one sale hold up the others.

**Step 1 — Find the race.** The first version reads the count and, if it is
above zero, writes back one less. With one seat left and two threads there are 6
orders for their two reads and two writes; in 4 of them both threads read 1 and
both sell. With three threads it is 72 orders out of 90
(`scripts/experiments/concurrency-primitives.mjs`). The count ends at 0 every
time, so the stored state looks right.

**Step 2 — Rule out the easy fix.** Making the count atomic — an atomic load,
then an atomic add of −1 — removes the data race and nothing else. The check and
the decrement are still two steps: the same 4 orders of 6 sell the seat twice,
and now leave the count at −1.

**Step 3 — Choose the primitive.** The `reserve` loop above fixes the count: the
script finds no order that sells the seat twice. But a sale must also record who
holds the seat, and the count and that record have to agree. Two pieces of state
that change together call for a mutex: one per event, guarding both. Under it
only two orders remain — one thread first, or the other.

**Step 4 — Hold it briefly.** If the lock covers the charge, each sale holds it
for 200 ms, and an event sells at most 1 s ÷ 0.2 s = 5 seats a second however
many threads wait. So the sale splits in three: reserve under the lock, charge
with no lock held, then lock again to confirm or to release the seat. The 8
threads now charge in parallel, and the ceiling becomes 8 ÷ 0.2 s = 40 sales a
second — set by the threads, not by the lock.

```mermaid
sequenceDiagram
    accTitle: A sale that never holds the lock during the charge
    accDescr: The worker locks the event only to reserve a seat and again to confirm or release it. The 200 ms card charge happens between the two, with no lock held.
    participant W as Worker
    participant E as Event
    participant P as Payments
    W->>E: lock, reserve, unlock
    W->>P: charge card
    Note over E: no lock held
    P-->>W: paid or declined
    W->>E: lock, confirm, unlock
```

_Figure: The lock is held for two short in-memory updates and never across the
slow call between them._

**Step 5 — Check a hazard.** An exchange moves a buyer between two events and
needs both locks. One thread moving A to B and another moving B to A can each
take their first lock and wait forever for the second. The rule: always lock the
event with the smaller ID first.

**The result.** One mutex per event, held only for in-memory work and taken in
ID order: no order of execution sells a seat twice, and the lock no longer caps
sales at 5 a second. It did not solve the second server. The mutex lives in one
process's memory, so the count has to move to a shared store and change there:
by an [atomic conditional write](./atomic-operations.md#atomic-operations), in a
[transaction](../core-concepts/transactions.md), or under a
[lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease), a
lock that spans machines.

## In an interview

**Bring it up when** a design keeps mutable state in a server's memory — a
counter, a cache, a pool, a rate limiter — or when the interviewer asks what
happens if two requests arrive at the same moment.

**Say it in one breath:** "That check-then-update is a critical section, so I'll
guard it with a mutex per key, hold it only for the in-memory change, and never
across the network call."

**Then name the cost you are accepting:** the lock serializes work on that key,
and it exists in one process only — with more than one instance, the guard has
to move into the database or a lease.

**Expect these follow-ups:**

- Could a compare-and-swap replace the lock? When does that stop working?
- One operation needs two locks. How do you avoid a deadlock?
- The service now runs on three machines. What replaces the mutex?

## Self-check

<details>
<summary>Two threads each increment a plain shared counter three times. Can it end at 2?</summary>

Yes. A reads 0. B completes two increments. A writes 1, wiping them out. B reads
1 for its third increment. A completes its other two increments. B writes 2. The
experiment script finds 8 such orders among 924: a thread's read and its write
can bracket almost everything the other thread does.

</details>

<details>
<summary>Every access to a shared variable is an atomic load or an atomic add. Can the program still have a race?</summary>

It has no data race and can still have a race condition. Atomics make each
operation indivisible, not a sequence of them: another thread can run between a
check and the update that follows it. The pair needs one guard, a
compare-and-swap loop or a mutex.

</details>

<details>
<summary>Why does a wait on a condition variable sit in a loop?</summary>

Waiting releases the mutex, so other threads run before the waiter gets it back.
One of them may have consumed the item the waiter was woken for. Only a recheck
under the mutex shows whether the condition holds now.

</details>

<details>
<summary>What does "lock-free" promise, and what does it leave out?</summary>

That some thread always makes progress, however the others are delayed. Not that
every thread does — that is wait-free — and not speed: under heavy contention a
compare-and-swap loop spends its time retrying.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the same races inside a
  database, and the isolation levels that decide which ones it stops.
- [Atomic and Commutative Operations](./atomic-operations.md) — increments and
  compare-and-set done by a database or across a network.
- [Locks and Deadlocks](./locks-and-deadlocks.md) — the locks a database takes,
  their modes, and how it detects a deadlock.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — what
  replaces a mutex when the threads are on different machines.

## Sources

[^gerrand]:
    Gerrand. "Concurrency is not parallelism." The Go Blog, 2013.
    <https://go.dev/blog/waza-talk>

[^go-faq]: Go. "Frequently Asked Questions (FAQ)." <https://go.dev/doc/faq>

[^go-mem]:
    Go. "The Go Memory Model." Version of June 6, 2022. <https://go.dev/ref/mem>

[^go-sync]:
    Go. "Package sync." Standard library documentation.
    <https://pkg.go.dev/sync>

[^go-atomic]:
    Go. "Package sync/atomic." Standard library documentation.
    <https://pkg.go.dev/sync/atomic>

[^rust-races]:
    Rust. "Data Races and Race Conditions." The Rustonomicon.
    <https://doc.rust-lang.org/nomicon/races.html>

[^posix-defs]:
    IEEE and The Open Group. "Definitions." POSIX.1-2017 Base Specifications.
    <https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap03.html>

[^java-rwlock]:
    Oracle. "Interface ReadWriteLock." Java SE 21 API Specification.
    <https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/locks/ReadWriteLock.html>

[^node]:
    Node.js. "Don't Block the Event Loop (or the Worker Pool)." Guide.
    <https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop>

[^herlihy]:
    Herlihy, Luchangco, Moir. "Obstruction-Free Synchronization: Double-Ended
    Queues as an Example." ICDCS 2003.
    <https://cs.brown.edu/~mph/HerlihyLM03/main.pdf>

[^coffman]:
    Coffman, Elphick, Shoshani. "System Deadlocks." ACM Computing Surveys, 1971.
    <https://doi.org/10.1145/356586.356588>
