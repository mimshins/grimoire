---
title: Consensus and Raft
summary:
  How a group of machines agrees on one ordered log despite crashes and lost
  messages, and how Raft does it with terms, majority votes, and a single
  leader.
type: concept
status: draft
tags: [consensus, replication, availability, distributed-systems]
last-verified: 2026-11-19
aliases: [Raft, distributed consensus]
terms:
  Replicated state machine: "#one-log-many-state-machines"
  FLP impossibility: "#what-cannot-be-done"
  Leader election: "#leader-election"
  Election timeout: "#leader-election"
  Commit index: "#the-commit-rule"
  Joint consensus: "#membership-change"
  Paxos: "#paxos-and-its-relatives"
requires:
  - ../core-concepts/replication.md
---

# Consensus and Raft

## TL;DR

- _Consensus_ is several machines agreeing on one value so that the decision
  survives crashes and lost messages. Repeated slot after slot, it gives every
  machine the same ordered log.
- Raft elects one leader per numbered _term_. The leader appends commands to its
  log, and an entry is _committed_ once a majority of nodes stores it.
- Any two majorities share a node. That overlap is why two leaders cannot win
  the same term, and why a new leader always holds every committed entry.
- The price: 2*f* + 1 nodes to survive _f_ failures, a round trip to a majority
  on every write, and no progress on the minority side of a partition.
- Reach for it for small, critical facts — who leads, who holds the lock, what
  the configuration is — usually by adopting a store that implements it.

## Why it matters

[Replication](../core-concepts/replication.md) keeps copies of data on several
machines. Its hardest moment is [failover](./failover.md): the leader stops
answering and the followers must choose a successor. If each decides alone, two
can promote themselves, both accept writes, and the copies diverge for good.

The same shape appears wherever exactly one answer is allowed: two workers that
each believe they hold the lock, two halves of a cluster that each apply a
different configuration. Can a group of machines agree on one thing when any of
them may crash and any message may be lost?

That is the _consensus_ problem. A correct solution chooses only a value that
some machine proposed, chooses only one value, and never tells a machine that a
value was chosen unless it was[^paxos]. One value is rarely the goal; a sequence
of them is, and Raft is built for that: it manages a replicated log[^raft].
Large systems with one leader commonly keep a small consensus group to elect it
and to hold the configuration that must survive its crash[^raft].

## How it works

### One log, many state machines

A _replicated state machine_ is a set of servers that run the same deterministic
program — a key-value store, a lock table — and each feed it commands from a
local log. If every log holds the same commands in the same order, every copy
computes the same state and the same outputs[^raft]. The problem reduces to
keeping the logs identical.

The consensus algorithm does that. It must never return a wrong result under
delayed, lost, duplicated, or reordered messages, and it must keep working while
any majority of the servers is up and connected. It assumes servers fail by
stopping, not by lying[^raft].

### What cannot be done

No algorithm does this perfectly. In a fully asynchronous system — no bound on
message delay, no clocks — no consensus protocol can guarantee that it finishes
if even one process may crash, because a crashed process looks the same as a
slow one[^flp]. Practical systems step around the result with timeouts: safety
never depends on them, and progress resumes whenever the network behaves well
enough to elect a leader[^paxos]. Raft states the same split: bad timing can
cost availability, never the consistency of the logs[^raft].

### Terms and roles

Raft divides time into _terms_, numbered with consecutive integers. Each term
begins with an election and has at most one leader[^raft]. A server is in one of
three roles: a _follower_ only answers requests, a _candidate_ is asking for
votes, and the _leader_ handles every client request[^raft].

Every message carries the sender's term. A server that sees a larger term adopts
it; a leader or candidate that does so steps down to follower; a request with an
older term is rejected[^raft]. The term is a logical clock (see
[Time and Clocks](./time-and-clocks.md#lamport-clocks)) that exposes a stale
leader — the [fencing](./leases-and-fencing.md#fencing-tokens) idea, built into
the protocol.

### Leader election

The leader sends [heartbeats](./failover.md#detect). A follower that hears
nothing for an _election timeout_ assumes the leader is gone: it increments its
term, becomes a candidate, votes for itself, and asks every other server for its
vote[^raft]. Each server gives one vote per term, to the first candidate that
asks, and winning takes votes from a majority of the whole cluster. Two
majorities always share a server, and that server voted once, so a term cannot
have two winners[^raft].

Two candidates can split the vote so that neither wins. Raft makes that rare by
having each server draw its timeout at random from a fixed interval — 150–300 ms
in the paper's example — so one server usually times out first and wins before
the others start[^raft]. After a split, candidates time out again and try a new
term.

### Log replication

The leader appends each command to its log as an _entry_ stamped with the
current term, then sends it to every follower[^raft]. Each append request also
names the index and term of the entry just before the new ones; a follower whose
log has no such entry refuses. That check yields the _Log Matching_ property:
two logs that hold an entry with the same index and term are identical up to
that index[^raft].

After a leader change, a follower may miss entries or hold extra ones from a
leader that crashed. The leader never rewrites its own log. It finds the last
entry the two logs agree on and replaces everything after it in the follower's
log[^raft].

### The commit rule

An entry is _committed_ once the leader that created it has stored it on a
majority of servers. A committed entry is durable, every available state machine
will apply it, and it commits every entry before it in the leader's log[^raft].
The leader sends the highest committed index — the _commit index_ — with every
request, so followers learn what they may apply[^raft].

A leader counts replicas only for entries of its own term. An entry from an
older term can sit on a majority and still be overwritten, because a server
whose log ends in a newer term can win an election without it. Older entries
become committed indirectly, when a current-term entry after them
commits[^raft]. So a new leader commits a no-op entry at the start of its term
to learn what is committed[^raft].

### The election restriction

Commit is safe only if no future leader can lack a committed entry. Raft
enforces that when votes are cast: a server refuses a candidate whose log is
less up to date than its own. The log whose last entry has the later term wins;
with equal terms, the longer log wins[^raft]. A committed entry is on a
majority, a winner needs a majority, and the server in both will not vote for a
candidate that lacks the entry. Every later leader therefore holds every
committed entry — _Leader Completeness_[^raft].

```figure
name: raft-cluster
alt:
  Five Raft nodes shown as five log rows with role, term, and entries. A write
  to the leader commits when three of five nodes store it; a node that is cut
  off can neither win an election nor commit.
guide:
  - "**Each row** is one node: name, role, current term, and log. **A numbered
    box** is a log entry; the number is the term in which a leader created it."
  - "**A solid border** means that node knows the entry is committed. **A dashed
    border** means it is stored but not committed."
  - "**The radio buttons** choose the node the buttons act on, marked ▸.
    **write** needs a leader; **time out** fires the election timer of a node
    that is not one."
  - "**cut** beside a row means the node reaches no other node. A node that is
    **down** keeps its term and log on disk."
  - "Try crashing two followers, then write: it commits. Crash a third and
    write again: two of five is not a majority."
  - "Then reset, cut S1 off, write to S1, time out S2, write to S2, and
    reconnect S1. S1's dashed entry is replaced by the one that committed."
```

_Figure: A write commits when a majority stores it, and never before. A minority
can append and campaign for as long as it likes without changing what the
cluster has decided._

The figure simplifies. Messages arrive instantly and nothing times out unless
you say so; a leader repairs a follower's log in one step; a restarted node
remembers its commit index; and a new leader appends no no-op, so you can watch
the commit rule hold an old-term entry back until you write.

### Membership change

Replacing a server changes what "majority" means, and servers cannot all switch
at once: for a moment an old majority and a new one could each elect a
leader[^raft]. Raft stores the configuration as log entries. The paper's
algorithm passes through _joint consensus_, in which every decision needs a
majority of the old set and a majority of the new one[^raft]. Ongaro's
dissertation gives a simpler rule: change one server at a time, because any
majority before a single-server change overlaps any majority after it[^thesis].
A new server first catches up as a non-voting member, so its empty log does not
stall commits[^raft].

### Paxos and its relatives

_Paxos_ is the older family. Its core agrees on one value in two phases — a
proposer collects promises from a majority of acceptors, then asks them to
accept a value — and builds a log by running one instance per slot behind a
distinguished proposer that acts as leader[^paxos]. Raft produces a result
equivalent to Multi-Paxos; it differs in structure, with a stronger leader and
entries that flow only from leader to followers[^raft]. Viewstamped Replication,
which the Raft authors name as its closest relative[^raft], and Zab, the atomic
broadcast inside
[ZooKeeper](../core-technologies/zookeeper.md#the-ensemble-and-zab)[^zookeeper],
are leader-based protocols for the same problem.

## Trade-offs

- **Machines.** Surviving _f_ failures takes 2*f* + 1 nodes, since _f_ + 1 must
  remain to form a majority[^zookeeper]: three nodes survive one failure, five
  survive two, seven survive three. An even size buys nothing — four nodes need
  a majority of three and still survive only one[^etcd].
- **Latency.** A write completes after one round of requests to a majority, so a
  slow minority does not hurt it[^raft] — but that round trip is on every write,
  and spreading nodes across data centers raises it[^etcd].
- **Throughput.** Every write goes through one leader and is copied to every
  node, so adding nodes slows writes down; etcd advises at most seven[^etcd].
  Systems that must scale writes run many small groups instead: CockroachDB
  forms one Raft group per range of keys[^cockroach].
- **Availability.** A side of a partition without a majority can neither elect a
  leader nor commit. It refuses writes until the partition heals — the
  consistent side of the [CAP](../core-concepts/cap-and-consistency.md) choice.
- **Reads.** A leader that answers from local state may have been replaced
  without knowing it. A
  [linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
  read costs a heartbeat round to a majority, or a lease that trusts clocks to
  drift within a bound[^raft] — see
  [Leases and Fencing](./leases-and-fencing.md).

Two alternatives give up the agreed order to avoid these costs:
[leaderless quorums](../core-concepts/replication.md#leaderless-replication-and-quorums)
let any replica accept a write, and
[asynchronous followers](../core-concepts/replication.md#synchronous-and-asynchronous-followers)
let a leader answer before anyone else has the write.

## Failure modes

- **Majority lost.** With too few nodes reachable, no entry commits and the
  service refuses writes[^consul]. It resumes by itself once enough nodes
  return[^etcd]; if they never do, it cannot heal itself, since a membership
  change is also a log entry that needs a majority.
- **Leader churn.** Raft needs the time to reach all servers to be about ten
  times shorter than the election timeout[^raft]. A slow disk or a long
  cross-data-center round trip breaks that, and the cluster keeps losing its
  leader[^etcd].
- **A disruptive rejoin.** A node that was cut off keeps raising its term. When
  it reconnects, the larger term forces the leader to step down, though the node
  cannot win. A _Pre-Vote_ phase stops this: a node raises its term only after a
  majority says it would vote for it[^thesis].

## In practice

- **etcd** uses Raft: the leader handles every request that needs consensus, and
  a follower that receives one forwards it[^etcd].
- **ZooKeeper** orders updates with Zab, which decides by majority quorums. Any
  server answers reads locally, so a read may miss a committed
  update[^zookeeper].
- **[Kafka's KRaft mode](../core-technologies/kafka.md#the-controller-and-kraft)**
  stores cluster metadata in a log managed by a Raft quorum of controller nodes,
  replacing the earlier dependency on ZooKeeper[^kip-500].
- **CockroachDB** replicates each range of keys with its own Raft
  group[^cockroach].
- **Consul** runs Raft among its server nodes and treats an entry as committed
  when a quorum has stored it durably[^consul].

## Worked example

**The situation.** A job scheduler must have exactly one active instance, so
each instance takes a lock in a small Raft-based store. The store runs in one
region with three zones. Givens of the exercise, not measurements of a real
system: a round trip takes 0.5 ms inside a zone and 2 ms between zones; election
timeouts are drawn from 150–300 ms, the interval the Raft paper uses as its
example[^raft]. The lock must stay available through the loss of any one zone,
and through any two node failures.

**Step 1 — Size the cluster.** Two failures need 2 × 2 + 1 = 5 nodes, with a
majority of 3. Three nodes survive only one failure. Six nodes survive two, like
five, with one more copy on every write.

**Step 2 — Place the nodes.** Losing a zone must leave 3 nodes, so no zone may
hold more than 2: place them 2-2-1. Lose a two-node zone and 3 remain; lose the
one-node zone and 4 remain. A 3-1-1 layout fails the test: its large zone takes
the majority with it.

**Step 3 — Price a write.** The leader counts itself and needs two more nodes.
Its followers answer in 0.5 ms (same zone), 2 ms, 2 ms, and 2 ms; the second
answer arrives at 2 ms. A 3-1-1 layout with the leader in the large zone would
commit in 0.5 ms. The 2-2-1 layout pays four times that in network wait, on
every write, for surviving a zone. Disk time comes on top: a server writes to
stable storage before it answers[^raft].

```mermaid
sequenceDiagram
    accTitle: One write in the 2-2-1 placement
    accDescr: The leader in zone A sends an entry to its follower in the same zone and to the three followers in zones B and C. The same-zone follower answers after 0.5 milliseconds, which makes two of five nodes. The first answer from another zone arrives after 2 milliseconds and makes three of five, so the leader commits. The remaining answers arrive after the commit.
    participant L as Leader, zone A
    participant A as Follower, zone A
    participant O as Followers, B and C
    L->>A: entry
    L->>O: entry
    A-->>L: stored, 0.5 ms
    Note over L: 2 of 5, not yet
    O-->>L: first stored, 2 ms
    Note over L: 3 of 5, commit
    O-->>L: two more stored
```

_Figure: The commit waits for the second answer, and with at most two nodes per
zone that answer always comes from another zone._

**Step 4 — Check a failure.** Zone A, holding the leader, is cut off from B and
C.

1. In zone A, the old leader still believes it leads. It appends writes but has
   2 of 5 nodes, so nothing commits and no lock is granted.
2. In zones B and C, the first follower times out 150–300 ms after the last
   heartbeat, raises the term, and collects 3 votes in one 2 ms round. If that
   first election succeeds, writes resume at most about 0.3 s after the cut.
3. When the partition heals, the old leader sees the new term, steps down, and
   its uncommitted entries are replaced.

**Step 5 — Name what consensus did not solve.** The scheduler that held the lock
sits outside the log. Paused or cut off, it may keep working after the store has
given the lock to another instance; that takes an expiring lock and a token the
protected resource checks — [Leases and Fencing](./leases-and-fencing.md). And
one leader means the store suits a handful of locks, not the job data.

**The result.** Five nodes placed 2-2-1 keep the lock service writable through
any zone loss or any two node failures, for 2 ms of network wait per write and
about 0.3 s without a leader; they do not stop a stale lock holder from acting.

## In an interview

**Bring it up when** the design needs exactly one of something that must survive
a machine failure: a leader, a lock holder, a shard map, a configuration.

**Say it in one breath:** "I'll keep that in a small Raft group of three or five
nodes. A write is acknowledged only after a majority stores it, so a failover
loses nothing that was acknowledged, and a term can't have two leaders."

**Then name the cost you are accepting:** a majority round trip on every write,
one leader's worth of write throughput, and no writes on the minority side of a
partition — so only coordination state goes there, not the bulk data.

**Expect these follow-ups:**

- Why three or five nodes, and never four?
- The old leader is partitioned but alive. What stops it from doing damage?
- Can a read from the leader be stale? How would you make it linearizable?

## Self-check

<details>
<summary>A five-node cluster splits three and two, with the leader on the side of two. What happens to writes on each side?</summary>

On the side of two, the leader still appends entries, but nothing commits and no
client gets an acknowledgment: two is not a majority. On the side of three, a
follower times out, wins a new term, and commits writes. When the sides rejoin,
the old leader sees the larger term, steps down, and loses its uncommitted
entries.

</details>

<details>
<summary>A new leader finds an entry from an older term stored on three of five nodes. Why may it not call the entry committed?</summary>

A majority does not protect an old-term entry: a server that missed it but whose
log ends in a newer term can still win an election and overwrite it. Once the
leader commits an entry of its own term after it, every future winner must hold
that newer entry, and with it everything before.

</details>

<details>
<summary>Someone adds a fourth node to a three-node cluster for safety. What changed?</summary>

The majority rose from two to three, so the cluster still survives one failure,
not two. Four machines can now fail instead of three, and every write is copied
to one more node. Go to five, or stay at three.

</details>

<details>
<summary>A follower with a short log is cut off, times out several times, and reconnects. Can it become leader?</summary>

No. Its term is now the largest, so the leader steps down on hearing it. But the
nodes that hold committed entries the follower lacks refuse to vote for it, and
they are a majority, so another node wins the next election. The cost is one
needless election, which Pre-Vote avoids.

</details>

## Related

- [Replication](../core-concepts/replication.md) — the copies that consensus
  keeps in one order, and the failover hazards it removes.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — why a
  majority protocol must refuse the minority side of a partition.
- [Leases and Fencing](./leases-and-fencing.md) — what a lock built on consensus
  still needs before a client can rely on it.
- [Failover](./failover.md) — detecting a dead leader and moving traffic, around
  the election itself.
- [ZooKeeper](../core-technologies/zookeeper.md) — a consensus store to adopt
  instead of building one.

## Sources

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." Stanford University, 2014.
    <https://raft.github.io/raft.pdf>

[^thesis]:
    Ongaro. "Consensus: Bridging Theory and Practice." PhD dissertation,
    Stanford University, 2014.
    <https://web.stanford.edu/~ouster/cgi-bin/papers/OngaroPhD.pdf>

[^flp]:
    Fischer, Lynch, Paterson. "Impossibility of Distributed Consensus with One
    Faulty Process." Journal of the ACM 32(2), 1985.
    <https://groups.csail.mit.edu/tds/papers/Lynch/jacm85.pdf>

[^paxos]:
    Lamport. "Paxos Made Simple." ACM SIGACT News 32(4), 2001.
    <https://lamport.azurewebsites.net/pubs/paxos-simple.pdf>

[^zookeeper]:
    Hunt, Konar, Junqueira, Reed. "ZooKeeper: Wait-free Coordination for
    Internet-scale Systems." USENIX ATC 2010.
    <https://www.usenix.org/legacy/event/atc10/tech/full_papers/Hunt.pdf>

[^etcd]:
    etcd Authors. "Frequently Asked Questions." etcd v3.6 documentation.
    <https://etcd.io/docs/v3.6/faq/>

[^kip-500]:
    McCabe. "KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum."
    Apache Kafka Improvement Proposal, last updated 2020.
    <https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum>

[^cockroach]:
    Cockroach Labs. "Replication Layer." CockroachDB documentation.
    <https://www.cockroachlabs.com/docs/stable/architecture/replication-layer>

[^consul]:
    HashiCorp. "Consensus." Consul documentation.
    <https://developer.hashicorp.com/consul/docs/concept/consensus>
