---
title: Time, Clocks, and Ordering
summary:
  Machines share no "now", so a timestamp cannot say what happened first.
  Logical clocks order events by cause instead.
type: concept
status: reviewed
tags: [clocks, ordering, causality, distributed-systems]
last-verified: 2026-12-30
aliases: [logical clocks, clock synchronization, event ordering]
terms:
  Wall clock: "#two-clocks-on-every-machine"
  Monotonic clock: "#two-clocks-on-every-machine"
  Clock drift: "#drift-skew-and-what-ntp-can-promise"
  Clock skew: "#drift-skew-and-what-ntp-can-promise"
  NTP: "#drift-skew-and-what-ntp-can-promise"
  Happens-before: "#happens-before"
  Lamport clock: "#lamport-clocks"
  Vector clock: "#vector-clocks"
  Hybrid logical clock: "#hybrid-logical-clocks"
  TrueTime: "#bounded-uncertainty-truetime-and-commit-wait"
  Commit wait: "#bounded-uncertainty-truetime-and-commit-wait"
requires:
  - ../core-concepts/replication.md
---

# Time, Clocks, and Ordering

## TL;DR

- Every machine has its own clock, and the clocks disagree. So you have no
  shared "now" to stamp events with.
- Use the **wall clock** to tell people the time and the **monotonic clock** to
  measure durations. Neither can order events on different machines.
- Ordering writes by timestamp silently discards a later write whenever the
  earlier writer's clock is ahead by more than the gap between them.
- **Happens-before** is the order that needs no clock. A **Lamport clock** makes
  it a total order that never puts an effect before its cause. A **vector
  clock** also shows which events are concurrent, at the cost of one counter per
  process.
- When the order must match real time, bound the clock error and wait it out, as
  Spanner's TrueTime does.

## Why it matters

A store that accepts writes on more than one node must decide which of two
writes to the same key is newer. The obvious rule stamps each write with the
local time and keeps the highest stamp. This is
[last write wins](./conflict-resolution.md#last-writer-wins), one of the
conflict rules of
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).
It is correct only if all clocks agree, and they do not.

Take two replicas, where A's clock runs 80 ms fast and B's is exact. A client
sets `x = 1` through A, and 50 ms later sets `x = 2` through B.

```mermaid
sequenceDiagram
    accTitle: Last write wins discards the later write
    accDescr: A client writes x = 1 through replica A, whose clock is 80 milliseconds fast. It then writes x = 2 through replica B fifty milliseconds later. The second write carries the lower timestamp, so both replicas keep x = 1.
    participant C as Client
    participant A as A, 80 ms fast
    participant B as B, exact
    C->>A: x = 1 at true 0 ms
    C->>B: x = 2 at true 50 ms
    A->>B: x = 1, stamped 80
    B->>A: x = 2, stamped 50
    Note over A,B: 80 beats 50, both keep x = 1
```

_Figure: The write the client made last is gone. Nothing failed, so nothing is
logged._

## How it works

### Two clocks on every machine

An operating system offers two kinds of clock[^clock-gettime].

- The _wall clock_ (time-of-day clock, `CLOCK_REALTIME` on Linux) reports
  calendar time, as seconds since the epoch. It is set from outside, so it can
  jump when an operator or a synchronization service corrects it.
- The _monotonic clock_ (`CLOCK_MONOTONIC`) counts from an unspecified point in
  the past, which on Linux is the boot. Jumps of the system time do not touch
  it, and consecutive readings never go backwards. On Linux it does not count
  the time that the system is suspended.

Measure every duration on the monotonic clock, for example a timeout, a retry
delay, or a latency. If somebody sets the wall clock back by 200 ms during a 50
ms request, you get a negative duration, −150 ms. Keep the wall clock for what a
person reads, such as a log line. Neither clock orders events across machines. A
monotonic reading means nothing off its own machine, and you can compare wall
clocks only as far as they agree.

### Drift, skew, and what NTP can promise

No two clocks tick at the same rate. _Drift_ is the rate at which a clock gains
or loses time, and _skew_ is the difference between two clocks at one moment.
Spanner's designers budget for a worst-case drift of 200 microseconds per
second[^spanner]. Without correction, that is 200 µs/s × 86,400 s ≈ 17 seconds a
day.

The Network Time Protocol (_NTP_) corrects drift by asking a server for the
time. The client notes when its request left (T1) and when the reply arrived
(T4). The server reports when it got the request (T2) and sent the reply (T3).
The estimated offset is half of (T2 − T1) + (T3 − T4)[^rfc5905]. With a request
delay _d₁_ and a reply delay _d₂_, that estimate is off by (_d₁_ − _d₂_) / 2. So
it is exact only when both directions take equally long.

A request of 60 ms and a reply of 20 ms put it wrong by 20 ms. The client cannot
notice, because it learns only the total of 80 ms.

What NTP offers, in its own words, is a "potential accuracy" of tens of
microseconds on fast local networks[^rfc5905]. What it does not offer:

- **A bound that your program sees.** The standard clock API returns one number,
  with no notion of how wrong it may be[^spanner]. NTP does estimate a maximum
  error[^rfc5905], but a plain clock reading does not include it.
- **A wall clock that only moves forward.** NTP corrects an offset under the 125
  ms step threshold gradually. It _steps_ a larger one that lasts, which means
  that it sets the clock outright, possibly backwards[^rfc5905].

### Happens-before

Lamport's answer is to stop asking about time and ask what could have influenced
what[^lamport]. Model the system as processes, each a sequence of _events_.
Sending a message is an event, and so is receiving one. Event _a_ _happened
before_ event _b_, written _a_ → _b_, when one of these is true:

1. _a_ and _b_ are in the same process and _a_ comes first.
2. _a_ sends a message and _b_ receives it.
3. Some event _c_ has _a_ → _c_ and _c_ → _b_.

In the opening example, the client sends `x = 1` and then `x = 2`. Both are
events in one process, so the first happened before the second. No clock error
on A or B can change that.

If neither _a_ → _b_ nor _b_ → _a_, the events are _concurrent_, which means
that neither could have affected the other[^lamport]. Concurrent does not mean
simultaneous. Two concurrent events can be seconds apart on any real clock, as
long as no information travelled between them. So happens-before is a partial
order.

### Lamport clocks

A _Lamport clock_ is one counter per process, kept by two rules[^lamport]:

- A process increments its counter between any two of its events.
- Every message carries the sender's counter, and the receiver moves its own
  counter past it. In practice it takes `max(own, received) + 1`.

These rules guarantee that if _a_ → _b_, then _a_'s number is smaller than
_b_'s. Sort all events by (counter, process name) and you get a total order that
never puts an effect before its cause[^lamport]. That is enough to grant a lock
in request order, and it costs one integer per message.

The reverse does not hold, so a smaller number does not mean "happened before".
The counter forces concurrent events into an order they never had. Also, two
numbers alone cannot show whether their events are causally related or
independent[^mattern].

```figure
name: clock-timelines
alt:
  Three processes, A, B, and C, as parallel timelines with ten events and three
  messages. Each event shows its timestamp under the chosen clock. Events c3 and
  b2 are concurrent, yet their Lamport counters, 3 and 4, put them in an order.
scenario: events
clock: lamport
guide:
  - "**Each horizontal line** is one process. Time runs left to right, so an
    event drawn further right really happened later."
  - "**A box** is an event, named beside it (`a1` is the first event on A),
    with its timestamp inside. A dashed, empty box has not run yet."
  - "**A slanted line** is a message. The small square marks its receiving end."
  - "**step**, **back**, and **start over** run the script one event at a time.
    The first line under the drawing gives the rule behind the newest stamp."
  - "**wall clock**, **Lamport**, and **vector** stamp the same events three
    ways. Under wall clock, each process's error is printed below its name."
  - "**compare … with** picks two events, drawn with a heavy outline. Try `c3`
    with `b2` under Lamport, then vector. Then try `a2` with `b1` under wall
    clock."
```

_Figure: A Lamport counter ranks every pair of events, even pairs that nothing
connects. Only the vector shows which of those orders are real._

Look at `c3` on C and `b2` on B. In `b2`, B receives a message from C, but C
sent it before `c3`. The counters are 3 and 4, so Lamport order puts `c3` first,
although it is drawn further right and came later.

### Vector clocks

A _vector clock_ keeps what the single counter throws away: each process holds
one counter for every process. Fidge and Mattern arrived at the idea
independently[^mattern].

- A process increments its own entry at each event.
- A message carries the sender's whole vector. The receiver takes the larger
  value in each entry, and increments its own entry for the receive event.

Compare two timestamps entry by entry. If _a_'s vector is no larger than _b_'s
in every entry, and they differ, then _a_ → _b_. If each is ahead of the other
somewhere, the events are concurrent. Both statements also hold in
reverse[^mattern].

Switch the figure to vectors, in the order [A, B, C]. Now `c3` is [0,0,3] and
`b2` is [2,2,2]. The first is ahead in C's entry and the second in A's and B's,
so the two are concurrent.

That is the test a replicated store needs. A version whose vector is contained
in another's is an ancestor, and the store can drop it. Two versions with
incomparable vectors are a real conflict, so both must be kept and
reconciled[^dynamo]. The price is size. Every message or stored version carries
one entry for every process that ever stamps an event.

### Hybrid logical clocks

A logical clock cannot answer "what was the state at noon?", because its numbers
have no relation to physical time[^hlc]. A _hybrid logical clock_ (HLC)
timestamp is a pair[^hlc]:

- the largest wall-clock reading that the node knows of, either its own or one
  that a message carried
- a counter that orders events that share that reading

It keeps the Lamport guarantee, stays within the synchronization error of the
node's wall clock, and fits in 64 bits[^hlc]. Like a Lamport clock, it cannot
prove happened-before from a smaller timestamp[^hlc].

This repairs the opening example, if the client carries the stamp of its last
write. A stamps `x = 1` with (80, 0). The client brings that to B, whose own
clock reads 50. The larger reading is 80, so B stamps `x = 2` with (80, 1), and
the later write wins. Without that stamp, B knows nothing of 80, and the write
is lost as before.

### Bounded uncertainty: TrueTime and commit wait

Spanner takes the other road and makes the physical clock state its own error.
Its _TrueTime_ API returns an interval, `[earliest, latest]`, that is guaranteed
to contain the true time. The half-width ε rests on GPS receivers and atomic
clocks in every datacenter. In Google's production in 2012, it moved between
about 1 and 7 ms[^spanner].

Once you have a bound, you can wait it out. Spanner gives a transaction a commit
timestamp _s_ no earlier than `latest`. Then it withholds the result until _s_
is certainly in the past. This is _commit wait_, at least 2ε on
average[^spanner]. So a transaction that starts after another one commits always
gets the larger timestamp. Timestamp order then matches real-time order, as
[linearizability](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
requires[^spanner].

With ε = 4 ms, a clock at true time 100 ms may answer `[96, 104]`. The
transaction takes 104 as its timestamp and waits until `earliest` passes it, at
about true time 108. That is a wait of 8 ms, or 2ε. Any transaction that starts
later gets a `latest` of at least 108, so its timestamp is larger.

## Trade-offs

| Timestamp      | Size                    | Orders cause before effect | Shows concurrency | Tracks real time         |
| -------------- | ----------------------- | -------------------------- | ----------------- | ------------------------ |
| Wall clock     | One number              | Only if skew < the gap     | No                | Yes, within the skew     |
| Lamport clock  | One counter             | Yes                        | No                | No                       |
| Vector clock   | One counter per process | Yes                        | Yes               | No                       |
| Hybrid logical | One 64-bit pair         | Yes                        | No                | Within the sync error    |
| Bounded (ε)    | An interval             | Yes, after waiting 2ε      | No                | Yes, with a stated bound |

Choose by the question you must answer:

- **"Give me one order everyone agrees on."** A Lamport or hybrid clock is
  enough, and cheap. If the nodes must also agree on which events exist, you
  need [consensus](./consensus-and-raft.md).
- **"Did these two writes know about each other?"** Only a vector clock can tell
  you. The cheaper alternative is one leader per key, so writes are never
  concurrent.
- **"Did this finish before that started, in real time?"** Bounded clocks with a
  wait, or a single node that sequences everything.

Detecting a conflict is half the job.
[Conflicts and CRDTs](./conflict-resolution.md) covers the rules for resolving
one, including data types built to merge concurrent updates. A short list is
under
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).

## Failure modes

- **Skew larger than the gap between writes.** Last write wins drops the later
  write and reports success, as in the worked example below.
- **The wall clock runs backwards.** A step correction or a leap second makes a
  later reading smaller than an earlier one. During the leap second at the end
  of 2016, Cloudflare's DNS server computed a negative duration from two
  wall-clock readings and panicked[^cloudflare-leap].
- **A Lamport order read as real order.** Sometimes only an event outside the
  system links two requests. For example, someone submits A, then phones a
  friend who submits B. The clocks can stamp B before A, because logical clocks
  cannot see a phone call[^lamport].
- **Vectors that grow, then get pruned.** Every new writer adds an entry. Past a
  threshold of about ten, Dynamo drops the oldest entry, and notes that it can
  then no longer derive descent accurately[^dynamo].

## In practice

- **Dynamo** attaches a vector clock, a list of (node, counter) pairs, to every
  version of an object. It returns conflicting versions to the client to
  reconcile[^dynamo].
- **CockroachDB** timestamps transactions with hybrid logical clocks. A node
  whose clock strays too far from the other nodes' shuts itself
  down[^cockroach].

## Worked example

**The situation.** An order service keeps each order's `status` in a store with
three replicas: A, B, and C. All three accept writes, and they settle conflicts
by last write wins on the replica's wall clock. Support reports orders stuck in
`paid` that the warehouse says it packed. These are the givens of the exercise,
not measurements of a real system. A's clock runs 45 ms slow, B's is exact, C's
runs 15 ms fast, and one order receives three writes:

- **w1** — payments writes `paid` through B, at true time 100 ms.
- **w2** — the warehouse reads `paid` from A, then writes `packing` through A at
  130 ms.
- **w3** — the customer, looking at a page that says `paid`, cancels, so
  `cancelled` goes through C at 140 ms. C received w1 but not w2.

**Step 1 — Find the lost write.** The stamps are 100 for w1, 130 − 45 = 85 for
w2, and 140 + 15 = 155 for w3. Since 85 < 100, every replica discards `packing`
in favor of `paid`, although `packing` came 30 ms later from a service that had
read `paid`. Then 155 beats both, and the order ends `cancelled` while the
warehouse packs it. No replica ever saw a conflict.

**Step 2 — Try Lamport clocks.** Give w1 the counter 1. B's message to A is B's
next event and carries 2. A receives it at max(0, 2) + 1 = 3, so w2 is 4. Now
4 > 1 whatever the wall clocks say, and that fixes the first loss. But B's
message to C carries 3, C receives it at 4, and w3 is 5. Since 5 > 4,
`cancelled` replaces `packing` exactly as if the customer had seen `packing`.
One write still vanishes without a trace.

**Step 3 — Use vector clocks to see the conflict.** With entries in the order
[A, B, C], w1 is [0,1,0], w2 is [2,2,0], and w3 is [0,3,2]. Every entry of w1 is
within w2 and within w3, so both supersede `paid`. Between w2 and w3, A's entry
favors w2 (2 > 0) and B's favors w3 (3 > 2), so they are concurrent. The store
keeps both and hands both to the application, where a business rule can run. For
example, the rule cancels the order and raises a task to pull the parcel.

```figure
name: clock-timelines
alt:
  Three replicas, A, B, and C, as timelines. B accepts write w1 and sends it to
  A and C. A then accepts w2 and C accepts w3. Under wall clocks w2 is stamped
  85 ms, before the w1 it follows. Under vector clocks w2 and w3 are concurrent.
scenario: writes
clock: wall
guide:
  - "**w1**, **w2**, and **w3** are the three writes. The other boxes are
    replication messages. Each column is 10 ms of true time, from 100 ms."
  - "**The offsets under A, B, and C** are the clock errors given in the
    exercise. They matter only under wall clock."
  - "Compare `w1` with `w2` under each clock, then `w2` with `w3`. Only one
    clock gets both answers right."
```

_Figure: The wall clock inverts w1 and w2, the Lamport clock hides that w2 and
w3 conflict, and the vector clock reports both relations correctly._

**Step 4 — Price it, and check a failure.** A vector here has three entries, one
per replica. With 8-byte counters, that is 24 bytes per version where a
timestamp took 8. It stays small because it counts replicas, not clients. But
each replica that you replace under a new name adds an entry. And if you prune
old entries, some comparisons become inaccurate[^dynamo]. Then the merge rule
must also absorb conflicts that are not real.

**The result.** Vector clocks turn two silent losses into no loss and one
visible conflict, for 16 more bytes per version. They did not say whether
`packing` or `cancelled` came first in real time, so that took a business rule.
They also do not stop a reader from seeing a stale replica.

## In an interview

**Bring it up when** more than one node accepts writes to the same data. Also
bring it up when someone proposes to order events or resolve conflicts "by
timestamp". A timeout or a lock that depends on a clock is another cue.

**Say it in one breath:** "Clocks on different machines disagree by milliseconds
on a good day, so I won't order writes by wall-clock time. Either each key's
writes go through one leader, or I version them with vector clocks. With
versions, concurrent writes surface as conflicts instead of one silently
winning."

**Then name the cost you are accepting:** vector clocks grow with the number of
writers and push a merge onto the application.

**Expect these follow-ups:**

- The servers run NTP. Why is that not enough for last write wins?
- What can a vector clock tell you that a Lamport clock cannot?
- How does Spanner get away with ordering transactions by timestamp?
- Which clock do you use for a request timeout, and why?

## Self-check

<details>
<summary>Event a has Lamport timestamp 5 and event b has 9. What do you know about their order?</summary>

You know only that _b_ did not happen before _a_, because if it had, its number
would be smaller. You cannot conclude that _a_ happened before _b_. They may be
concurrent, and the counters give no way to tell the two cases apart.

</details>

<details>
<summary>How are the vector timestamps [2,1,0] and [1,3,0] related? And [2,1,0] and [2,3,1]?</summary>

The first pair is concurrent. The first vector is ahead in entry one (2 > 1),
and the second is ahead in entry two (3 > 1). In the second pair [2,1,0] is no
larger than [2,3,1] in any entry, so its event happened before the other.

</details>

<details>
<summary>Two replicas resolve conflicts by last write wins, and replica A's clock runs 30 ms fast. Which writes are at risk?</summary>

Any write through B made less than 30 ms after a write to the same key through A
is at risk. It carries the lower timestamp, so the store discards it, even if
its author read A's write first. Tighter synchronization narrows the window, but
it does not close it.

</details>

<details>
<summary>Why does commit wait need a bound on clock error, and what happens to writes when the bound doubles?</summary>

The wait makes sure that the commit timestamp is in the past on every clock
before anyone sees the result. Without a bound, no wait is long enough. The wait
is about twice the bound, so if the bound doubles, the delay on every write
doubles too.

</details>

## Related

- [Replication](../core-concepts/replication.md) — where concurrent writes come
  from, and the rules for settling them after a clock exposes them.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — the
  guarantees built on these orders: linearizability and causal consistency.
- [Consensus and Raft](./consensus-and-raft.md) — how nodes agree on a single
  order instead of each computing one.
- [Leases and Fencing](./leases-and-fencing.md) — what to do when holding a lock
  depends on a clock that may be wrong.
- [Cassandra](../core-technologies/cassandra.md) — a store where the newest
  timestamp wins every conflict, so clock skew loses writes.
- [Snowflake IDs](../data-and-storage/unique-id-generation.md#snowflake-ids) —
  identifiers built from a clock reading, and what skew does to them.

## Sources

[^lamport]:
    Lamport. "Time, Clocks, and the Ordering of Events in a Distributed System."
    Communications of the ACM 21(7), 1978.
    <https://lamport.azurewebsites.net/pubs/time-clocks.pdf>

[^mattern]:
    Mattern. "Virtual Time and Global States of Distributed Systems." Parallel
    and Distributed Algorithms, Elsevier (North-Holland), 1989.
    <https://www.vs.inf.ethz.ch/publ/papers/VirtTimeGlobStates.pdf>

[^hlc]:
    Kulkarni, Demirbas, Madeppa, Avva, Leone. "Logical Physical Clocks and
    Consistent Snapshots in Globally Distributed Databases." University at
    Buffalo, technical report 2014-04.
    <https://cse.buffalo.edu/tech-reports/2014-04.pdf>

[^spanner]:
    Corbett et al. "Spanner: Google's Globally-Distributed Database." OSDI 2012.
    <https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf>

[^rfc5905]:
    Mills, Martin, Burbank, Kasch. "Network Time Protocol Version 4: Protocol
    and Algorithms Specification." RFC 5905, IETF, 2010.
    <https://www.rfc-editor.org/rfc/rfc5905>

[^clock-gettime]:
    Linux man-pages project. "clock_getres(2), clock_gettime(2)." Linux
    man-pages 6.20, 2026.
    <https://man7.org/linux/man-pages/man2/clock_gettime.2.html>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cockroach]:
    Cockroach Labs. "Transaction Layer." CockroachDB Architecture documentation.
    <https://docs.cockroachlabs.com/docs/stable/architecture/transaction-layer>

[^cloudflare-leap]:
    Graham-Cumming. "How and why the leap second affected Cloudflare DNS."
    Cloudflare Blog, 2017.
    <https://blog.cloudflare.com/how-and-why-the-leap-second-affected-cloudflare-dns/>
