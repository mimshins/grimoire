---
title: Time, Clocks, and Ordering
summary:
  Machines share no "now", so a timestamp cannot say what happened first;
  logical clocks order events by cause instead.
type: concept
status: draft
tags: [clocks, ordering, causality, distributed-systems]
last-verified: 2026-11-19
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

- Every machine has its own clock, and the clocks disagree. There is no shared
  "now" to stamp events with.
- Use the **wall clock** to tell people the time and the **monotonic clock** to
  measure durations. Neither can order events on different machines.
- Ordering writes by timestamp silently discards a later write whenever the
  earlier writer's clock is ahead by more than the gap between them.
- **Happens-before** is the order that needs no clock. A **Lamport clock** makes
  it a total order that never puts an effect before its cause; a **vector
  clock** also shows which events are concurrent, for one counter per process.
- When the order must match real time, bound the clock error and wait it out, as
  Spanner's TrueTime does.

## Why it matters

A store that accepts writes on more than one node must decide which of two
writes to the same key is newer. The obvious rule stamps each write with the
local time and keeps the highest stamp: last write wins, one of the conflict
rules of
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).
It is correct only if every clock agrees, and they do not.

Take two replicas. A's clock runs 80 ms fast; B's is exact. A client sets
`x = 1` through A, and 50 ms later sets `x = 2` through B.

```mermaid
sequenceDiagram
    accTitle: Last write wins discards the later write
    accDescr: A client writes x = 1 through replica A, whose clock is 80 milliseconds fast, then writes x = 2 through replica B fifty milliseconds later. The second write carries the lower timestamp, so both replicas keep x = 1.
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

- The _wall clock_ (time-of-day clock; `CLOCK_REALTIME` on Linux) reports
  calendar time, as seconds since the epoch. It is set from outside, so it can
  jump when an operator or a synchronization service corrects it.
- The _monotonic clock_ (`CLOCK_MONOTONIC`) counts from an unspecified point in
  the past — on Linux, the boot. Jumps of the system time do not touch it, and
  consecutive readings never go backwards.

Measure every duration — a timeout, a retry delay, a latency — on the monotonic
clock: a wall clock set back in mid-measurement yields a negative duration. Keep
the wall clock for what a person reads, such as a log line. Neither orders
events across machines: a monotonic reading means nothing off its own machine,
and wall clocks compare only as far as they agree.

### Drift, skew, and what NTP can promise

No two clocks tick at the same rate. _Drift_ is the rate at which a clock gains
or loses time; _skew_ is the difference between two clocks at one moment.
Spanner's designers budget for a worst-case drift of 200 microseconds per
second[^spanner]: uncorrected, 200 µs/s × 86,400 s ≈ 17 seconds a day.

The Network Time Protocol (_NTP_) corrects drift by asking a server for the
time. The client notes when its request left (T1) and the reply arrived (T4);
the server reports when it got the request (T2) and sent the reply (T3). The
estimated offset is half of (T2 − T1) + (T3 − T4)[^rfc5905]. With a request
delay _d₁_ and a reply delay _d₂_, that is off by (_d₁_ − _d₂_) / 2: exact only
when both directions take equally long.

What NTP offers, in its own words, is a "potential accuracy" of tens of
microseconds on fast local networks[^rfc5905]. What it does not offer:

- **A bound.** The clock API returns one number, with no notion of how wrong it
  may be[^spanner].
- **A wall clock that only moves forward.** An offset under the 125 ms step
  threshold is corrected gradually; a larger one is _stepped_ — the clock is set
  outright, possibly backwards[^rfc5905].

### Happens-before

Lamport's answer is to stop asking about time and ask what could have influenced
what[^lamport]. Model the system as processes, each a sequence of _events_;
sending a message is an event, and so is receiving one. Event _a_ _happened
before_ event _b_, written _a_ → _b_, when:

1. _a_ and _b_ are in the same process and _a_ comes first; or
2. _a_ sends a message and _b_ receives it; or
3. some event _c_ has _a_ → _c_ and _c_ → _b_.

If neither _a_ → _b_ nor _b_ → _a_, the events are _concurrent_: neither could
have affected the other[^lamport]. Concurrent does not mean simultaneous: two
concurrent events can be seconds apart on any real clock, as long as no
information travelled between them. So happens-before is a partial order.

### Lamport clocks

A _Lamport clock_ is one counter per process, kept by two rules[^lamport]:

- a process increments its counter between any two of its events;
- every message carries the sender's counter, and the receiver moves its own
  counter past it — in practice `max(own, received) + 1`.

These rules guarantee that if _a_ → _b_, then _a_'s number is smaller than
_b_'s. Sort all events by (counter, process name) and you get a total order that
never puts an effect before its cause[^lamport]. That is enough to grant a lock
in request order, and it costs one integer per message.

The reverse does not hold. A smaller number does not mean "happened before": the
counter forces concurrent events into an order they never had, and two numbers
alone cannot show whether their events are causally related or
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
  - "**A slanted line** is a message; the small square marks its receiving end."
  - "**step**, **back**, and **start over** run the script one event at a time;
    the first line under the drawing gives the rule behind the newest stamp."
  - "**wall clock**, **Lamport**, and **vector** stamp the same events three
    ways. Under wall clock, each process's error is printed below its name."
  - "**compare … with** picks two events, drawn with a heavy outline. Try `c3`
    with `b2` under Lamport, then vector; then `a2` with `b1` under wall clock."
```

_Figure: A Lamport counter ranks every pair of events, even pairs that nothing
connects; only the vector shows which of those orders are real._

### Vector clocks

A _vector clock_ keeps what the single counter throws away: each process holds
one counter for every process. Fidge and Mattern arrived at the idea
independently[^mattern].

- A process increments its own entry at each event.
- A message carries the sender's whole vector. The receiver takes the larger
  value in each entry, and increments its own entry for the receive event.

Compare two timestamps entry by entry. If _a_'s vector is no larger than _b_'s
in every entry, and they differ, then _a_ → _b_; if each is ahead of the other
somewhere, the events are concurrent — and both statements also hold in
reverse[^mattern]. That is the test a replicated store needs. A version whose
vector is contained in another's is an ancestor and can be dropped; two versions
with incomparable vectors are a real conflict, to be kept and
reconciled[^dynamo]. The price is size: one entry for every process that ever
stamps an event, attached to every message or stored version.

### Hybrid logical clocks

A logical clock cannot answer "what was the state at noon?", because its numbers
have no relation to physical time[^hlc]. A _hybrid logical clock_ (HLC)
timestamp is a pair: the largest wall-clock reading the node has learned of, its
own or one carried by a message, and a counter that orders events sharing that
reading[^hlc]. It keeps the Lamport guarantee, stays within the synchronization
error of the node's wall clock, and fits in 64 bits[^hlc]. Like a Lamport clock,
it cannot prove happened-before from a smaller timestamp[^hlc].

### Bounded uncertainty: TrueTime and commit wait

Spanner takes the other road: it makes the physical clock state its own error.
Its _TrueTime_ API returns an interval, `[earliest, latest]`, guaranteed to
contain the true time. The half-width ε rests on GPS receivers and atomic clocks
in every datacenter, and in production moves between about 1 and 7 ms[^spanner].

A bound can be waited out. Spanner gives a transaction a commit timestamp _s_ no
earlier than `latest`, then withholds the result until _s_ is certainly in the
past: _commit wait_, at least 2ε on average[^spanner]. A transaction that starts
after another has committed then always gets the larger timestamp, so timestamp
order matches real-time order, as
[linearizability](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
requires[^spanner].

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
  enough, and cheap. If the nodes must also agree on which events exist, that is
  [consensus](./consensus-and-raft.md).
- **"Did these two writes know about each other?"** Only a vector clock says.
  The cheaper alternative is one leader per key, so writes are never concurrent.
- **"Did this finish before that started, in real time?"** Bounded clocks with a
  wait, or a single node that sequences everything.

Detecting a conflict is half the job. The rules for resolving one, including
data types built to merge concurrent updates
([CRDTs](../concurrency-and-transactions/atomic-operations.md#commutative-operations-across-replicas)),
are listed under
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).

## Failure modes

- **The wall clock runs backwards.** A step correction or a leap second makes a
  later reading smaller than an earlier one. During the leap second at the end
  of 2016, Cloudflare's DNS server computed a negative duration from two
  wall-clock readings and panicked[^cloudflare-leap].
- **Skew larger than the gap between writes.** Last write wins drops the later
  write and reports success, as in the worked example below.
- **A Lamport order read as real order.** Two requests linked only outside the
  system — someone submits A, then phones a friend who submits B — can be
  stamped B before A. Logical clocks cannot see a phone call[^lamport].
- **Vectors that grow, then get pruned.** Every new writer adds an entry. Dynamo
  drops the oldest entry past a threshold of about ten, and notes that descent
  can then no longer be derived accurately[^dynamo].

## In practice

- **Dynamo** attaches a vector clock, a list of (node, counter) pairs, to every
  version of an object, and returns conflicting versions to the client to
  reconcile[^dynamo].
- **CockroachDB** timestamps transactions with hybrid logical clocks. A node
  whose clock strays too far from the other nodes' shuts itself
  down[^cockroach].

## Worked example

**The situation.** An order service keeps each order's `status` in a store with
three replicas, A, B, and C. All three accept writes, and conflicts are settled
by last write wins on the replica's wall clock. Support reports orders stuck in
`paid` that the warehouse says it packed. These are the givens of the exercise,
not measurements of a real system: A's clock runs 45 ms slow, B's is exact, C's
runs 15 ms fast, and one order receives three writes.

- **w1** — payments writes `paid` through B, at true time 100 ms.
- **w2** — the warehouse, having read `paid` from A, writes `packing` through A
  at 130 ms.
- **w3** — the customer, looking at a page that says `paid`, cancels:
  `cancelled` goes through C at 140 ms. C has received w1 but not w2.

**Step 1 — Find the lost write.** The stamps are 100 for w1, 130 − 45 = 85 for
w2, and 140 + 15 = 155 for w3. Since 85 < 100, every replica discards `packing`
in favor of `paid`, although `packing` came 30 ms later from a service that had
read `paid`. Then 155 beats both, and the order ends `cancelled` while the
warehouse packs it. No replica ever saw a conflict.

**Step 2 — Try Lamport clocks.** Give w1 the counter 1. B's message to A is B's
next event and carries 2; A receives it at max(0, 2) + 1 = 3, so w2 is 4. Now
4 > 1 whatever the wall clocks say, and the first loss is fixed. But B's message
to C carries 3, C receives it at 4, and w3 is 5. Since 5 > 4, `cancelled`
replaces `packing` exactly as if the customer had seen `packing`. One write
still vanishes without a trace.

**Step 3 — Use vector clocks to see the conflict.** With entries in the order
[A, B, C], w1 is [0,1,0], w2 is [2,2,0], and w3 is [0,3,2]. Every entry of w1 is
within w2 and within w3, so both supersede `paid`. Between w2 and w3, A's entry
favors w2 (2 > 0) and B's favors w3 (3 > 2): concurrent. The store keeps both
and hands both to the application, where a business rule can run — say, cancel
the order and raise a task to pull the parcel.

```figure
name: clock-timelines
alt:
  Three replicas, A, B, and C, as timelines. B accepts write w1 and sends it to
  A and C; A then accepts w2 and C accepts w3. Under wall clocks w2 is stamped
  85 ms, before the w1 it follows; under vector clocks w2 and w3 are concurrent.
scenario: writes
clock: wall
guide:
  - "**w1**, **w2**, and **w3** are the three writes. The other boxes are
    replication messages; each column is 10 ms of true time, from 100 ms."
  - "**The offsets under A, B, and C** are the clock errors given in the
    exercise. They matter only under wall clock."
  - "Compare `w1` with `w2` under each clock, then `w2` with `w3`. Only one
    clock gets both answers right."
```

_Figure: The wall clock inverts w1 and w2, the Lamport clock hides that w2 and
w3 conflict, and the vector clock reports both relations correctly._

**Step 4 — Price it, and check a failure.** A vector here has three entries, one
per replica: with 8-byte counters, 24 bytes per version where a timestamp
took 8. It stays small because replicas are counted, not clients. But each
replica replaced under a new name adds an entry, and pruning old entries makes
some comparisons inaccurate[^dynamo]: the merge rule must then also absorb
conflicts that are not real.

**The result.** Vector clocks turn two silent losses into no loss and one
visible conflict, for 16 more bytes per version. They did not say whether
`packing` or `cancelled` came first in real time — that took a business rule —
and they do not stop a reader from seeing a stale replica.

## In an interview

**Bring it up when** more than one node accepts writes to the same data, when
someone proposes ordering events or resolving conflicts "by timestamp", or when
a timeout or a lock depends on a clock.

**Say it in one breath:** "Clocks on different machines disagree by milliseconds
on a good day, so I won't order writes by wall-clock time. Either each key's
writes go through one leader, or I version them with vector clocks so concurrent
writes surface as conflicts instead of one silently winning."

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

Only that _b_ did not happen before _a_: if it had, its number would be smaller.
You cannot conclude that _a_ happened before _b_. They may be concurrent, and
the counters give no way to tell the two cases apart.

</details>

<details>
<summary>How are the vector timestamps [2,1,0] and [1,3,0] related? And [2,1,0] and [2,3,1]?</summary>

The first pair is concurrent: the first vector is ahead in entry one (2 > 1) and
the second is ahead in entry two (3 > 1). In the second pair [2,1,0] is no
larger than [2,3,1] in any entry, so its event happened before the other.

</details>

<details>
<summary>Two replicas resolve conflicts by last write wins, and replica A's clock runs 30 ms fast. Which writes are at risk?</summary>

Any write through B made less than 30 ms after a write to the same key through
A. It carries the lower timestamp and is discarded, even if its author had read
A's write. Tighter synchronization narrows the window; it does not close it.

</details>

<details>
<summary>Why does commit wait need a bound on clock error, and what happens to writes when the bound doubles?</summary>

The wait makes sure the commit timestamp is in the past on every clock before
anyone sees the result; without a bound, no wait is long enough. The wait is
about twice the bound, so doubling it doubles the delay on every write.

</details>

## Related

- [Replication](../core-concepts/replication.md) — where concurrent writes come
  from, and the rules for settling them once a clock has exposed them.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — the
  guarantees built on these orders: linearizability and causal consistency.
- [Consensus and Raft](./consensus-and-raft.md) — how nodes agree on a single
  order instead of each computing one.
- [Leases and Fencing](./leases-and-fencing.md) — what to do when holding a lock
  depends on a clock that may be wrong.
- [Cassandra](../core-technologies/cassandra.md) — a store where the newest
  timestamp wins every conflict, so clock skew loses writes.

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
    man-pages 6.19, 2026.
    <https://man7.org/linux/man-pages/man2/clock_gettime.2.html>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cockroach]:
    Cockroach Labs. "Transaction Layer." CockroachDB Architecture documentation.
    <https://www.cockroachlabs.com/docs/stable/architecture/transaction-layer>

[^cloudflare-leap]:
    Graham-Cumming. "How and why the leap second affected Cloudflare DNS."
    Cloudflare Blog, 2017.
    <https://blog.cloudflare.com/how-and-why-the-leap-second-affected-cloudflare-dns/>
