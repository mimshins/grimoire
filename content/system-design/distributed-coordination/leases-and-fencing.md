---
title: Leases and Fencing
summary:
  A lock held across a network has to expire, and an expiring lock can end up
  with two holders; a fencing token lets the protected resource reject the stale
  one.
type: concept
status: draft
tags: [distributed-systems, coordination, locking, concurrency]
last-verified: 2026-11-19
aliases: [distributed lock, distributed locking]
terms:
  Lease: "#from-lock-to-lease"
  Fencing token: "#fencing-tokens"
  Leader lease: "#leader-leases"
  Redlock: "#the-redlock-debate"
requires:
  - ../core-concepts/replication.md
---

# Leases and Fencing

## TL;DR

- A lock held across a network cannot last "until released", because the holder
  may never come back. So it is a **lease**: a lock with an expiry.
- A lease can have two holders at once. A stalled process, a slow network, or a
  bad clock lets the old holder act after its time ran out, unaware.
- A **fencing token** closes the gap: a number that grows with every grant,
  which the protected resource checks, refusing anything older than it has seen.
- The cost: the resource must do the checking, in one atomic step. What cannot
  check a token — an email, a third-party API — cannot be fenced.
- Locking to save work: a lease alone is enough. Locking to protect data: a
  lease from a consensus-backed service, plus fencing.

## Why it matters

Several workers share a job — compact a file, close the month's invoices, be the
one scheduler — and exactly one should do it at a time. Inside one process that
is a [mutex](../concurrency-and-transactions/concurrency-primitives.md#mutex),
and it is safe because the lock and its holder share one memory and one fate.
Across machines they do not: the holder can crash, stall, or drop off the
network while the lock service still lists it as the owner[^kleppmann].

So that a dead holder cannot block everyone forever, the lock expires. And
because it expires, the service can hand it to a second worker while the first —
slow, not dead — is still working.

It happens in tests, not only on paper. Jepsen guarded updates to a shared set
with etcd 3.4.3 locks: with two-second leases, five processes, and a pause every
five seconds, about 18% of acknowledged updates were lost[^jepsen-etcd].

## How it works

### Two reasons to lock

Ask what happens if two workers hold the lock at once[^kleppmann]:

- **Efficiency.** The work is done twice: some wasted compute, a duplicate
  notification. The lock is an optimization, and a rare double grant is fine.
- **Correctness.** Two holders damage something: a file half-written by each, a
  [lost update](../core-concepts/transactions.md#anomalies), a payment made
  twice.

For the first, a key with an expiry on a single cache node is enough. The rest
of this entry is about the second. Data that lives in one database is better
guarded by its
[row locks](../concurrency-and-transactions/locks-and-deadlocks.md#explicit-locking).

### From lock to lease

A lock service cannot tell a crashed holder from a slow or unreachable one: both
stop answering. If a lock lasted until it was released, one crash would block
the resource forever. So the grant carries a time limit. A _lease_ gives its
holder rights over something for a limited period[^leases]; when the period ends
without a renewal, the rights return without any message from the holder.

A live holder keeps its lease by renewing it — a _keep-alive_ — before it runs
out. Chubby, Google's lock service, extends a client's lease by 12 seconds by
default on each keep-alive[^chubby].
[ZooKeeper](../core-technologies/zookeeper.md#recipes)'s lock recipe uses an
_ephemeral_ node[^zk-recipes], which the cluster deletes when it has not heard
from the client's session within the session timeout[^zk-guide].

### Why a lease alone is unsafe

A lease says "this is yours until time T". The holder acts on that by reading a
clock and then doing something, and three things can come between the two:

- **A process pause.** A garbage-collection stop, a page fault, a starved CPU.
  The process resumes mid-step with its old belief intact[^kleppmann].
- **A slow network.** The write leaves in time and arrives after the lease has
  ended[^kleppmann].
- **A wrong clock.** If the holder's clock runs slow, or the grantor's fast, the
  lease ends for the grantor while the holder still counts it as valid[^leases].
  [Time, Clocks, and Ordering](./time-and-clocks.md) covers drift and jumps.

Checking the lease just before writing does not help: the pause can fall between
the check and the write[^kleppmann]. The holder's view of its lease is always a
little old. Only the party that receives the write knows when it arrived.

### Fencing tokens

So the decision moves to the receiver. With every grant the lock service returns
a _fencing token_: a number that increases each time the lock is granted. The
holder attaches it to every request it makes under the lock. The resource
remembers the highest token it has seen and rejects any request that carries a
smaller one[^kleppmann]. Chubby calls the same device a _sequencer_[^chubby].

```figure
name: fencing-timeline
alt:
  A timeline of a ten-second lease. Client 1 gets token 7 and stalls for twelve
  seconds; the lease expires, client 2 gets token 8 and writes. Client 1's late
  write with token 7 then replaces client 2's data when storage does not check
  tokens, and is rejected when it does.
stall: 12
guide:
  - "**Time runs left to right**, in seconds. The triangle on the axis marks
    the current step."
  - "**An outlined bar on the lock-service row** is a grant: the token and its
    holder. The **dashed vertical line** is where lease 7 ends."
  - "**The dashed box on client 1's row** is its stall. A box that crosses the
    dashed line outlived the lease."
  - "**An arrow into the storage row** is a write with its token. A lettered
    square was stored, a dashed square is a stale write that got in, and a
    cross is a rejected write."
  - "**Storage checks tokens** makes storage refuse any token lower than the
    highest it has seen. Step through a 12 s stall with it off, then on; then
    try 8 s, where the write is late and still accepted."
```

_Figure: The stalled client never learns its lease ended; only a check at
storage stops its write. The scenario follows Kleppmann's analysis[^kleppmann]._

The 8-second case shows what fencing does not do. It orders requests by token;
it knows nothing about time. A write from an expired lease is refused only once
the resource has heard a newer token, so a new holder should present its token
to the resource before it reads anything.
[Replication](../core-concepts/replication.md#failover) uses the same move with
a leader's term number.

### What the resource must do

Fencing is not a feature of the lock. The resource does the work:

- **Store the highest token** next to the data it protects.
- **Compare and write in one atomic step.** If the check and the write are
  separate, the race moves inside the resource.
- **Check on every path** that changes the protected state.
- **Be consistent itself.** A replica that has not yet seen the newer token
  would accept the older one. etcd's documentation says that its lock cannot
  give mutual exclusion on its own, and that an external resource needs both
  version validation and consistent replicas[^etcd-why].

```sql
UPDATE manifest
SET    files = :files, token = :token
WHERE  id = :id AND token <= :token;
-- 0 rows changed: a newer holder has written. Stop.
```

What cannot check a token cannot be fenced: an email, a call to someone else's
API, a physical action. For those, make the action
[idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys), or
accept that the lock is best-effort. Chubby offers such servers a weaker tool
that its paper calls imperfect, the _lock-delay_: when a holder fails, nobody
else may take the lock for a period of up to a minute[^chubby].

### Where the token comes from

The token must never repeat or go backwards, even when the lock service loses a
node. A counter on one machine cannot promise that, which is why the number
comes from a service that orders its changes by
[consensus](./consensus-and-raft.md)[^kleppmann].

| Service   | Number                     | What it is                                                                                                                                                                                                                                                             |
| --------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ZooKeeper | `zxid`, or a sequence node | Every change gets a zxid, and zxids are totally ordered; a lock node's `czxid` is the zxid of the change that created it. A sequence node's name ends in a monotonically increasing counter[^zk-guide], and the lock recipe gives the lock to the lowest[^zk-recipes]. |
| etcd      | Revision                   | A cluster-wide counter that increases with every modification[^etcd-why]; the revision of the lock key is a globally ordered token[^jepsen-etcd].                                                                                                                      |
| Chubby    | Sequencer                  | A byte string holding the lock's name, its mode, and a generation number; a server checks it against the latest it has seen, or against Chubby itself[^chubby].                                                                                                        |

### Leader leases

A leader is a lock holder too. Its term number fences its writes, but a read
that it answers from its own state passes no one who could reject it. To be sure
it still leads, a Raft leader exchanges heartbeats with a majority before it
answers a read-only request[^raft]. A _leader lease_ saves that round trip:
followers promise not to elect anyone else for a few seconds, and until then the
leader answers reads alone, as Chubby's master does[^chubby].

The price is that safety now rests on clocks: the Raft paper notes that the
lease approach assumes bounded clock skew[^raft]. Leases need a known bound on
clock drift, not synchronized clocks[^leases], and holders are made
conservative: a Chubby client shortens its own view of the lease to allow for
the reply's time in flight and for a server clock that runs faster by a known
factor[^chubby]. A clock that jumps, or a leader that stalls after checking, is
outside that bound.

### The Redlock debate

_Redlock_ is a locking algorithm for [Redis](../core-technologies/redis.md). A
client sets the same key, with a random value and an expiry, on several
independent Redis nodes — five in its examples. It holds the lock if a majority
accepted and the time spent acquiring was shorter than the lock's
validity[^redlock].

**Kleppmann's critique**[^kleppmann] has two parts. First, Redlock produces no
fencing token: its random value is unique but not ordered, so a paused holder
cannot be stopped at the resource. Second, its safety rests on bounded network
delay, pauses, and clock error; a clock jump on one node lets two clients each
collect a majority. His advice: a single Redis node for efficiency, a consensus
system with fencing tokens for correctness.

**Sanfilippo's reply**[^antirez], from Redlock's author, also has two parts.
First, a store that can reject old tokens is already
[linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually),
and a system that can settle races that way hardly needs a lock with strong
guarantees; where a check is possible, the random value works as a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
key. Second, Redlock needs only that processes count elapsed time at about the
same rate, not synchronized clocks or bounded delays. Clock jumps are an
operations problem, eased by a monotonic clock, which he agreed Redis should
use. The client re-checks the time after acquiring, so only a delay after
acquisition remains, and that afflicts every expiring lock.

Neither moved; Kleppmann added that he stood by his conclusions[^kleppmann].
Both accept that a pause after acquisition can outlast any lease, and differ on
whether a correctness lock may assume it away. Redis's documentation now advises
fencing tokens and notes that key expiry uses a non-monotonic clock[^redlock].

## Trade-offs

**Lease length.** A short lease hands over quickly after a crash, at the price
of more keep-alive traffic and more false expiries: Jepsen found that leases of
1–3 seconds on etcd failed to give mutual exclusion within minutes, even in a
healthy cluster[^jepsen-etcd]. A long lease is calmer, but a crashed holder
blocks the resource for up to the whole term. No length makes a lease safe; a
longer one lowers the odds of an overlap, never to zero.

**How the old holder is stopped.**

| Defense                       | Enforced by              | Survives a stalled holder?          | Cost                                     |
| ----------------------------- | ------------------------ | ----------------------------------- | ---------------------------------------- |
| Lease only                    | The holder's own clock   | No                                  | None; right for efficiency locks         |
| Lease and fencing token       | The resource             | Yes                                 | The resource stores and compares a token |
| Lease and lock-delay[^chubby] | The lock service waits   | Only a stall shorter than the delay | Slower takeover after a real crash       |
| Kill the old holder[^hdfs-ha] | A script on another node | Yes, if the kill succeeds           | Needs a working path to the old node     |
| No lock: a conditional write  | The resource             | Yes                                 | Losers redo their work                   |

The last row is how etcd describes its own locks: a version check at the store
gives the exclusion, and the lease only cuts aborted requests[^etcd-why].

## Failure modes

- **A token that goes backwards.** A counter kept on one node can be lost in a
  failover, so a stale holder's number looks current again[^kleppmann].
- **Expiry on a wall clock.** Redis expires keys by wall-clock time, so a clock
  shift can give one lock to two clients[^redlock].
- **Unfenced side effects.** Storage rejects the stale write, but the email the
  stale holder sent a moment earlier is already out.

## In practice

- **Chubby** was built for coarse locks held for hours or days: GFS uses one to
  appoint its master, and Bigtable to elect one[^chubby].
- **HDFS** lets only one NameNode write to its JournalNodes at a time, which
  cuts off a deposed one. It still recommends a fencing method such as
  `sshfence`, which kills the old process, because that NameNode could serve
  stale reads until then[^hdfs-ha].

## Worked example

**The situation.** Three workers compact the partitions of a log. Compacting a
partition means reading its manifest row from a SQL database, merging files, and
writing the row back; two workers on one partition would each write their own
file list and lose the other's. A run takes about 6 seconds, a database write
times out after 2 seconds, and clocks run within 0.1% of the true rate. These
are givens of the exercise, not measurements of a real system. A lost manifest
update loses data, so this is a correctness lock.

**Step 1 — Choose the lease length.** Take a 15-second lease from a
consensus-backed service, renewed every 5 seconds, so it takes two lost
keep-alives in a row to lose it. A worker that crashes blocks its partition for
10 to 15 seconds: the full term if it dies just after a renewal, 15 − 5 if it
dies just before one. That is fine for background work, and far from the 1–3
second range that failed in testing[^jepsen-etcd].

**Step 2 — Make the holder conservative.** A worker starts a database write only
if at least 3 seconds of lease remain: 2 for the write's timeout and 1 to spare.
It measures from the moment it _sent_ its last acknowledged keep-alive, on a
monotonic clock, so it trusts each renewal for 15 − 3 = 12 seconds. A clock 0.1%
slow stretches 15 seconds by 15 milliseconds, well inside the spare.

```mermaid
stateDiagram-v2
    accTitle: A worker's view of its lease
    accDescr: A waiting worker becomes the holder when it is granted the lock with a new token. It stays the holder while keep-alives are acknowledged. With under three seconds left it becomes unsure and stops writing. It returns to waiting when the lease runs out, or at once when storage rejects a write as stale.
    [*] --> Waiting
    Waiting --> Holding: granted, new token
    Holding --> Holding: keep-alive acknowledged
    Holding --> Unsure: under 3 s left
    Unsure --> Holding: keep-alive acknowledged
    Unsure --> Waiting: lease ran out
    Holding --> Waiting: write rejected as stale
```

_Figure: The worker's own clock is the first way out of `Holding`; a rejected
write is the one that still works when that clock was not enough._

**Step 3 — Check the stall.** Worker A is granted token 71 at t = 0 and renews
at t = 5, so its lease runs to t = 20. At t = 6 it passes the check from step 2,
with 14 seconds left, and then stalls for 30 seconds. The lease ends at t = 20
and worker B is granted token 72. B presents 72 to the manifest row, compacts,
and writes at t = 26. A wakes at t = 36 and sends its write with token 71. The
`UPDATE` from [What the resource must do](#what-the-resource-must-do) matches no
row, because the stored token is 72. A discards its output and waits again.

**Step 4 — Name what was not solved.** A's merged files are already in object
storage, which checked nothing; a sweeper has to delete files that no manifest
lists. Step 2's check did not stop A: it only handles lost keep-alives. And from
t = 6 to t = 20 the partition sat idle for 14 seconds under a holder that was
neither dead nor working.

**The result.** A 15-second lease bounds the wait after a crash, and the token
in the `WHERE` clause turns a 30-second stall into one rejected write instead of
a lost manifest.

## In an interview

**Bring it up when** the design says "only one of these at a time" across
machines — a single scheduler, one consumer per partition, a leader — or when
someone proposes a Redis key with a TTL as a lock.

**Say it in one breath:** "I'll take a lease from a consensus-backed lock
service so a dead holder can't block us, and because a lease can expire under a
live holder, every write carries the grant's fencing token and the store rejects
anything older than it has seen."

**Then name the cost you are accepting:** the store must do a conditional write
on every path, and whatever cannot check a token is protected only best-effort.

**Expect these follow-ups:**

- Why can the holder not just check its lease before it writes?
- Where does the token come from, and why not a counter in Redis?
- The protected thing is a third-party API. What now?
- How long is the lease, and what breaks at one second? At five minutes?
- Is Redlock safe? (Give both positions, then say which case you are in.)

## Self-check

<details>
<summary>A worker checks its lease, sees eight seconds left, and writes on the next line. Why is that still unsafe?</summary>

The check and the write are two moments, and a pause or a network delay can fall
between them and last longer than eight seconds. The worker resumes believing
what it last read. Only the receiver knows when the write arrives, so the
receiver has to be able to refuse it: that is the token check.

</details>

<details>
<summary>Storage checks tokens. The old holder, token 7, writes one second after its lease ended, before the new holder has sent anything. What happens?</summary>

The write is accepted. Storage has seen nothing higher than 7, and it compares
tokens, not times. Fencing guarantees that requests take effect in token order,
not that every write falls inside its lease. This is why a new holder shows its
token to the resource before it reads.

</details>

<details>
<summary>A leader serves reads locally under a leader lease. Which clock errors make that unsafe, and why does fencing not help?</summary>

The leader's clock running slow, or the followers' running fast: the followers
then consider the lease over, and may elect someone else, while the old leader
still counts it as valid. Fencing does not help because a local read is not sent
to anyone who could compare a token.

</details>

<details>
<summary>What did the two sides of the Redlock debate agree on?</summary>

That a holder can stall after acquiring the lock for longer than the lease, and
that no expiring lock prevents this by itself. They disagreed on what follows:
one says correctness then needs a token checked at the resource and no timing
assumptions; the other says such a resource hardly needs the lock, and that
bounded clock rates are a fair assumption.

</details>

## Related

- [Replication](../core-concepts/replication.md#failover) — the same fence drawn
  for a stale leader and its term number.
- [Consensus and Raft](./consensus-and-raft.md) — how a lock service agrees on
  one holder and on the order behind its tokens.
- [Time, Clocks, and Ordering](./time-and-clocks.md) — why a lease term cannot
  be trusted to a wall clock.
- [Failover](./failover.md) — deciding that a holder is dead, which a lease only
  approximates.

## Sources

[^leases]:
    Gray, Cheriton. "Leases: An Efficient Fault-Tolerant Mechanism for
    Distributed File Cache Consistency." SOSP 1989.
    <https://doi.org/10.1145/74851.74870>

[^chubby]:
    Burrows. "The Chubby Lock Service for Loosely-Coupled Distributed Systems."
    OSDI 2006. <https://research.google.com/archive/chubby-osdi06.pdf>

[^kleppmann]:
    Kleppmann. "How to do distributed locking." 2016.
    <https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html>

[^antirez]: Sanfilippo. "Is Redlock safe?" 2016. <http://antirez.com/news/101>

[^redlock]:
    Redis. "Distributed Locks with Redis." Redis documentation.
    <https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/>

[^zk-guide]:
    Apache ZooKeeper. "ZooKeeper Programmer's Guide." ZooKeeper 3.9.
    <https://zookeeper.apache.org/doc/current/zookeeperProgrammers.html>

[^zk-recipes]:
    Apache ZooKeeper. "ZooKeeper Recipes and Solutions", section "Locks".
    ZooKeeper 3.9. <https://zookeeper.apache.org/doc/current/recipes.html>

[^etcd-why]:
    etcd Authors. "etcd versus other key-value stores", section "Notes on the
    usage of lock and lease". etcd 3.6 documentation.
    <https://etcd.io/docs/v3.6/learning/why/>

[^jepsen-etcd]:
    Kingsbury. "Jepsen: etcd 3.4.3." 2020.
    <https://jepsen.io/analyses/etcd-3.4.3>

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." 2014. <https://raft.github.io/raft.pdf>

[^hdfs-ha]:
    Apache Hadoop. "HDFS High Availability Using the Quorum Journal Manager."
    Hadoop 3.3.5 documentation.
    <https://hadoop.apache.org/docs/r3.3.5/hadoop-project-dist/hadoop-hdfs/HDFSHighAvailabilityWithQJM.html>
