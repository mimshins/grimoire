---
title: Leases and Fencing
summary:
  A lock held across a network has to expire, so it can end up with two holders.
  A fencing token lets the protected resource reject the stale one.
type: concept
status: reviewed
tags: [distributed-systems, coordination, locking, concurrency]
last-verified: 2026-12-30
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
  may never come back. So it is a **lease**, which is a lock with an expiry.
- A lease can have two holders at once. A stalled process, a slow network, or a
  bad clock lets the old holder act after its time ran out. That holder does not
  know it.
- A **fencing token** closes the gap. It is a number that grows with every
  grant, and the protected resource checks it and refuses anything older than it
  has seen.
- The cost is that the resource must do the checking, in one atomic step. You
  cannot fence what cannot check a token, such as an email or a third-party API.
- If you lock to save work, a lease alone is enough. If you lock to protect
  data, take a lease from a consensus-backed service and add fencing.

## Why it matters

Several workers share a job, and exactly one should do it at a time. For
example, they compact a file, close the month's invoices, or act as the
[one scheduler](./job-scheduling.md#triggers). Inside one process you use a
[mutex](../concurrency-and-transactions/concurrency-primitives.md#mutex). It is
safe because the lock and its holder share one memory and one fate. Across
machines they share neither. The holder can crash, stall, or drop off the
network while the lock service still lists it as the owner[^kleppmann].

So that a dead holder cannot block everyone forever, the lock expires. And
because it expires, the service can hand it to a second worker while the first
one, slow but not dead, is still working.

It happens in tests, not only on paper. Jepsen guarded updates to a shared set
with etcd 3.4.3 locks. With two-second leases, five processes, and a pause every
five seconds, about 18% of acknowledged updates were lost. A bug in how etcd
granted a lock after a wait made this worse. But Jepsen says that no fix or
longer lease can remove the problem entirely[^jepsen-etcd].

## How it works

### Two reasons to lock

Ask what happens if two workers hold the lock at once[^kleppmann]:

- **Efficiency.** The work happens twice, which wastes some compute or sends a
  duplicate notification. The lock is an optimization, and a rare double grant
  is fine.
- **Correctness.** Two holders damage something. The result can be a file
  half-written by each, a
  [lost update](../core-concepts/transactions.md#anomalies), or a payment made
  twice.

For the first, a key with an expiry on a single cache node is enough. The rest
of this entry is about the second. If the data lives in one database, it is
better to guard it with that database's
[row locks](../concurrency-and-transactions/locks-and-deadlocks.md#explicit-locking).

### From lock to lease

A lock service cannot tell a crashed holder from a slow or unreachable one,
because both stop answering. If a lock lasted until the holder released it, one
crash would block the resource forever. So the grant carries a time limit. A
_lease_ gives its holder rights over something for a limited period[^leases].
When the period ends without a renewal, the rights return, and the holder does
not have to send any message.

A live holder keeps its lease by renewing it before it runs out, with a
_keep-alive_. Chubby, Google's lock service, extends a client's lease by 12
seconds by default on each keep-alive[^chubby].
[ZooKeeper](../core-technologies/zookeeper.md#recipes)'s lock recipe uses an
_ephemeral_ node[^zk-recipes]. The cluster deletes it when it does not hear from
the client's session within the session timeout[^zk-guide].

### Why a lease alone is unsafe

A lease says "this is yours until time T". To act on it, the holder reads a
clock and then does something, and three things can come between those two
steps:

- **A process pause.** The cause can be a
  [garbage-collection stop](../../software-engineering/runtime-and-performance/garbage-collection.md#pauses),
  a page fault, or a starved CPU. The process resumes in the middle of its work
  and still believes what it believed before[^kleppmann].
- **A slow network.** The write leaves in time and arrives after the lease has
  ended[^kleppmann].
- **A wrong clock.** The holder's clock may run slow, or the grantor's clock
  fast. Then the lease ends for the grantor while the holder still counts it as
  valid[^leases]. [Time, Clocks, and Ordering](./time-and-clocks.md) covers
  drift and jumps.

It does not help to check the lease just before you write, because the pause can
fall between the check and the write[^kleppmann]. The holder's view of its lease
is always a little old. Only the party that receives the write knows when it
arrived.

### Fencing tokens

So the receiver has to decide. With every grant the lock service returns a
_fencing token_, a number that increases each time it grants the lock. The
holder attaches the token to every request that it makes under the lock. The
resource remembers the highest token it has seen and rejects any request that
carries a smaller one[^kleppmann]. Chubby calls the same device a
_sequencer_[^chubby].

```figure
name: fencing-timeline
alt:
  A timeline of a ten-second lease. Client 1 gets token 7 and stalls for twelve
  seconds. The lease expires, then client 2 gets token 8 and writes. Client 1's late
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
    highest it has seen. Step through a 12 s stall with it off, then on. Then
    try 8 s, where the write is late and still accepted."
```

_Figure: The stalled client never learns that its lease ended, and only a check
at storage stops its write. The scenario follows Kleppmann's
analysis[^kleppmann]._

Client 1 checks its lease at 3 seconds, sees 7 seconds left, and stalls for 12.
Its lease ends at 10, and client 2 writes B with token 8 at 12. Client 1 wakes
at 15 and sends A with token 7. Without the check, A replaces B, and client 2
was already told that B is stored. With it, storage has seen 8 and refuses 7.

The 8-second case shows what fencing does not do. Client 1 now writes at 11, one
second after its lease ended and one second before token 8 arrives, and storage
accepts it. Fencing orders requests by token, but it knows nothing about time.
The resource refuses a write from an expired lease only after it hears a newer
token. So a new holder should present its token to the resource before it reads
anything. [Replication](../core-concepts/replication.md#failover) does the same
with a leader's term number.

### What the resource must do

Fencing is not a feature of the lock, because the resource does the work. It has
to:

- **Store the highest token** next to the data it protects.
- **Compare and write in one atomic step.** If the check and the write are
  separate, the race moves inside the resource.
- **Check on every path** that changes the protected state.
- **Be consistent itself.** A replica that did not yet see the newer token would
  accept the older one. etcd's documentation says that its lock cannot give
  mutual exclusion on its own. An external resource needs both version
  validation and consistent replicas[^etcd-why].

```sql
UPDATE manifest
SET    files = :files, token = :token
WHERE  id = :id AND token <= :token;
-- 0 rows changed: a newer holder has written. Stop.
```

You cannot fence something that cannot check a token, such as an email, a call
to someone else's API, or a physical action. For those, make the action
[idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys), or
accept that the lock is best-effort. Chubby offers servers that cannot check a
token a weaker tool, the _lock-delay_, which its paper calls imperfect. When a
holder fails, nobody else may take the lock for a period of up to a
minute[^chubby].

### Where the token comes from

The token must never repeat or go backwards, even when the lock service loses a
node. A counter on one machine cannot promise that. It hands 7 to worker A and
dies before its standby hears of it. The standby still stands at 6, so it hands
7 to worker B as well. The resource sees two equal tokens and accepts both. So
the number comes from a service that orders its changes by
[consensus](./consensus-and-raft.md)[^kleppmann].

| Service   | Number                     | What it is                                                                                                                                                                                                                                                             |
| --------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ZooKeeper | `zxid`, or a sequence node | Every change gets a zxid, and zxids are totally ordered. A lock node's `czxid` is the zxid of the change that created it. A sequence node's name ends in a monotonically increasing counter[^zk-guide], and the lock recipe gives the lock to the lowest[^zk-recipes]. |
| etcd      | Revision                   | A cluster-wide counter that increases with every modification[^etcd-why]. The revision of the lock key is a globally ordered token[^jepsen-etcd].                                                                                                                      |
| Chubby    | Sequencer                  | A byte string that holds the lock's name, its mode, and a generation number. A server checks it against the latest it has seen, or against Chubby itself[^chubby].                                                                                                     |

### Leader leases

A leader is a lock holder too. Its term number fences its writes. But when it
answers a read from its own state, nobody who could reject the answer sees it. A
leader that was replaced a second ago may return an old value, and the client
would believe it. To be sure that it still leads, a Raft leader exchanges
heartbeats with a majority before it answers a read-only request[^raft]. A
_leader lease_ saves that round trip. Followers promise not to elect anyone else
for a few seconds, and until then the leader answers reads alone, as Chubby's
master does[^chubby].

The price is that safety now rests on clocks, and the Raft paper notes that the
lease approach assumes bounded clock skew[^raft]. Leases need a known bound on
clock drift, not synchronized clocks[^leases]. Holders also stay conservative.
For example, a Chubby client shortens its own view of the lease. This allows for
the reply's time in flight, and for a server clock that runs faster by a known
factor[^chubby]. A clock that jumps, or a leader that stalls after it checks, is
outside that bound.

### The Redlock debate

_Redlock_ is a locking algorithm for [Redis](../core-technologies/redis.md). A
client sets the same key, with a random value and an expiry, on several
independent Redis nodes (five in its examples). It holds the lock if a majority
accepted and if it spent less time acquiring than the lock's validity[^redlock].

**Kleppmann's critique**[^kleppmann] has two parts. First, Redlock produces no
fencing token. Its random value is unique but not ordered, so the resource
cannot stop a paused holder. Second, its safety rests on bounded network delay,
pauses, and clock error. A clock jump on one node lets two clients each collect
a majority. His advice is to use a single Redis node for efficiency, and a
consensus system with fencing tokens for correctness.

**Sanfilippo's reply**[^antirez], from Redlock's author, also has two parts.
First, a store that can reject old tokens is already
[linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).
A system that can settle races that way hardly needs a lock with strong
guarantees. Where a check is possible, the random value works as a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
key. Second, Redlock needs only that processes count elapsed time at about the
same rate. It does not need synchronized clocks or bounded delays. Clock jumps
are an operations problem that a monotonic clock eases, and he agreed that Redis
should use one. The client re-checks the time after it acquires the lock. So
only a delay after acquisition remains, and that afflicts every expiring lock.

Neither moved, and Kleppmann added that he stood by his conclusions[^kleppmann].
Both accept that a pause after acquisition can outlast any lease. They differ on
whether a correctness lock may assume it away. Redis's documentation now advises
fencing tokens and notes that key expiry uses a non-monotonic clock[^redlock].

## Trade-offs

**Lease length.** A short lease hands over quickly after a crash, at the price
of more keep-alive traffic and more false expiries. For example, Jepsen found
that leases of 1–3 seconds on etcd 3.4.3 generally failed to give mutual
exclusion within minutes, even in a healthy cluster[^jepsen-etcd]. A long lease
is calmer, but a crashed holder blocks the resource for up to the whole term. No
length makes a lease safe. A longer one lowers the odds of an overlap, but never
to zero.

**How the old holder is stopped.**

| Defense                       | Enforced by              | Survives a stalled holder?          | Cost                                     |
| ----------------------------- | ------------------------ | ----------------------------------- | ---------------------------------------- |
| Lease only                    | The holder's own clock   | No                                  | None, and right for efficiency locks     |
| Lease and fencing token       | The resource             | Yes                                 | The resource stores and compares a token |
| Lease and lock-delay[^chubby] | The lock service waits   | Only a stall shorter than the delay | Slower takeover after a real crash       |
| Kill the old holder[^hdfs-ha] | A script on another node | Yes, if the kill succeeds           | Needs a working path to the old node     |
| No lock: a conditional write  | The resource             | Yes                                 | Losers redo their work                   |

The last row is how etcd describes its own locks. A version check at the store
gives the exclusion, and the lease only cuts aborted requests[^etcd-why].

Decide by asking what the resource can do. If it can compare a number, use a
conditional write, and add the lease when redone work is expensive. If it
cannot, a lock-delay or a kill narrows the gap. Neither closes it when the stall
is long or the kill fails.

## Failure modes

- **A token that goes backwards.** A counter kept on one node can be lost in a
  failover, so a stale holder's number looks current again[^kleppmann]. The
  fence then admits the stale write, and nothing reports an error.
- **Expiry on a wall clock.** Redis expires keys by wall-clock time, so a clock
  shift can give one lock to two clients[^redlock].
- **Unfenced side effects.** Storage rejects the stale write, but the email that
  the stale holder sent a moment earlier is already out.

## In practice

- **Chubby** was built for coarse locks that holders keep for hours or days. GFS
  uses one to appoint its master, and Bigtable uses one to elect its
  master[^chubby].
- **HDFS** lets only one NameNode write to its JournalNodes at a time, which
  cuts off a deposed one. It still recommends a fencing method such as
  `sshfence`, which kills the old process. The reason is that the deposed
  NameNode could serve stale reads until then[^hdfs-ha].

## Worked example

**The situation.** Three workers compact the partitions of a log. To compact a
partition, a worker reads its manifest row from a SQL database, merges files,
and writes the row back. Two workers on one partition would each write their own
file list and lose the other's. These are the givens of the exercise, not
measurements of a real system:

- A run takes about 6 seconds.
- A database write times out after 2 seconds.
- Clocks run within 0.1% of the true rate.

A lost manifest update loses data, so this is a correctness lock.

**Step 1 — Choose the lease length.** Take a 15-second lease from a
consensus-backed service, and renew it every 5 seconds. Then a worker loses it
only after two lost keep-alives in a row. A worker that crashes blocks its
partition for 10 to 15 seconds. It blocks for the full term if it dies just
after a renewal, and for 15 − 5 if it dies just before one. That is fine for
background work, and far from the 1–3 second range that failed in
testing[^jepsen-etcd].

**Step 2 — Make the holder conservative.** A worker starts a database write only
if at least 3 seconds of lease remain: 2 for the write's timeout and 1 to spare.
It measures from the moment it _sent_ its last acknowledged keep-alive, on a
monotonic clock. So it trusts each renewal for 15 − 3 = 12 seconds. A clock that
is 0.1% slow stretches 15 seconds by 15 milliseconds, well inside the spare.

```mermaid
stateDiagram-v2
    accTitle: A worker's view of its lease
    accDescr: A waiting worker becomes the holder when it is granted the lock with a new token. It stays the holder while keep-alives are acknowledged. With under three seconds left it becomes unsure and stops writing. It returns to waiting when the lease runs out, or at once when storage rejects a write as stale.
    [*] --> Waiting
    Waiting --> Holding: granted,<br/>new token
    Holding --> Holding: keep-alive<br/>acknowledged
    Holding --> Unsure: under<br/>3 s left
    Unsure --> Holding: keep-alive<br/>acknowledged
    Unsure --> Waiting: lease<br/>ran out
    Holding --> Waiting: write rejected<br/>as stale
```

_Figure: The worker's own clock is the first way out of `Holding`. A rejected
write is the one that still works when that clock was not enough._

**Step 3 — Check the stall.** Worker A gets token 71 at t = 0 and renews at t =
5, so its lease runs to t = 20. At t = 6 it passes the check from step 2, with
14 seconds left, and then stalls for 30 seconds. The lease ends at t = 20, and
worker B gets token 72. B presents 72 to the manifest row, compacts, and writes
at t = 26. A wakes at t = 36 and sends its write with token 71. The `UPDATE`
from [What the resource must do](#what-the-resource-must-do) matches no row,
because the stored token is 72. A discards its output and waits again.

**Step 4 — Name what was not solved.** A's merged files are already in object
storage, which checked nothing, so a sweeper has to delete files that no
manifest lists. Step 2's check did not stop A, because it only handles lost
keep-alives. Also, from t = 6 to t = 20 the partition sat idle for 14 seconds
under a holder that was neither dead nor working.

**The result.** A 15-second lease bounds the wait after a crash. The token in
the `WHERE` clause turns a 30-second stall into one rejected write instead of a
lost manifest.

## In an interview

**Bring it up when** the design says "only one of these at a time" across
machines. Examples are a single scheduler, one consumer per partition, or a
leader. Also bring it up when someone proposes a Redis key with a TTL as a lock.

**Say it in one breath:** "I'll take a lease from a consensus-backed lock
service so a dead holder can't block us. A lease can expire under a live holder,
so every write carries the grant's fencing token. The store rejects anything
older than it has seen."

**Then name the cost you are accepting.** The store must do a conditional write
on every path, and whatever cannot check a token gets only best-effort
protection.

**Expect these follow-ups:**

- Why can the holder not just check its lease before it writes?
- Where does the token come from, and why not a counter in Redis?
- The protected thing is a third-party API. What now?
- How long is the lease, and what breaks at one second? At five minutes?
- Is Redlock safe? (Give both positions, then say which case you are in.)

## Self-check

<details>
<summary>A worker checks its lease, sees eight seconds left, and writes on the next line. Why is that still unsafe?</summary>

The check and the write are two moments. A pause or a network delay can fall
between them and last longer than eight seconds, and the worker then resumes
with its old belief. Only the receiver knows when the write arrives, so the
receiver has to be able to refuse it. That is the token check.

</details>

<details>
<summary>Storage checks tokens. The old holder, token 7, writes one second after its lease ended, before the new holder has sent anything. What happens?</summary>

Storage accepts the write. It has seen nothing higher than 7, and it compares
tokens, not times. Fencing guarantees that requests take effect in token order,
not that every write falls inside its lease. This is why a new holder shows its
token to the resource before it reads.

</details>

<details>
<summary>A leader serves reads locally under a leader lease. Which clock errors make that unsafe, and why does fencing not help?</summary>

The leader's clock may run slow, or the followers' clocks may run fast. Then the
followers consider the lease over and may elect someone else, while the old
leader still counts it as valid. Fencing does not help, because the leader does
not send a local read to anyone who could compare a token.

</details>

<details>
<summary>What did the two sides of the Redlock debate agree on?</summary>

Both agree that a holder can stall after it acquires the lock, for longer than
the lease. They also agree that no expiring lock prevents this by itself. They
disagree on what follows. One says that correctness then needs a token checked
at the resource and no timing assumptions. The other says that such a resource
hardly needs the lock, and that bounded clock rates are a fair assumption.

</details>

## Related

- [Replication](../core-concepts/replication.md#failover) — the same fence drawn
  for a stale leader and its term number.
- [Consensus and Raft](./consensus-and-raft.md) — how a lock service agrees on
  one holder and on the order behind its tokens.
- [Time, Clocks, and Ordering](./time-and-clocks.md) — why a lease term cannot
  be trusted to a wall clock.
- [Failover](./failover.md) — how to decide that a holder is dead, which a lease
  only approximates.
- [Design a Ticket Booking System](../interview-problems/ticket-booking.md) — a
  seat hold as a lease, with a hold ID that refuses a buyer whose time is over.
- [Design a Ride-Hailing Service](../interview-problems/ride-hailing.md) — a
  ride offer that expires, with an offer number that rejects a late tap.

## Sources

[^leases]:
    Gray, Cheriton. "Leases: An Efficient Fault-Tolerant Mechanism for
    Distributed File Cache Consistency." SOSP 1989.
    <https://doi.org/10.1145/74850.74870>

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
    <https://zookeeper.apache.org/doc/r3.9.7/zookeeperProgrammers.html>

[^zk-recipes]:
    Apache ZooKeeper. "ZooKeeper Recipes and Solutions", section "Locks".
    ZooKeeper 3.9. <https://zookeeper.apache.org/doc/r3.9.7/recipes.html>

[^etcd-why]:
    etcd Authors. "etcd versus other key-value stores", section "Notes on the
    usage of lock and lease". etcd 3.7 documentation.
    <https://etcd.io/docs/v3.7/learning/why/>

[^jepsen-etcd]:
    Kingsbury. "Jepsen: etcd 3.4.3." 2020.
    <https://jepsen.io/analyses/etcd-3.4.3>

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." 2014. <https://raft.github.io/raft.pdf>

[^hdfs-ha]:
    Apache Hadoop. "HDFS High Availability Using the Quorum Journal Manager."
    Hadoop 3.5.0 documentation.
    <https://hadoop.apache.org/docs/r3.5.0/hadoop-project-dist/hadoop-hdfs/HDFSHighAvailabilityWithQJM.html>
