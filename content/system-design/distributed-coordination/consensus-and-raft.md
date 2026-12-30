---
title: Consensus and Raft
summary:
  How a group of machines agrees on one ordered log despite crashes and lost
  messages. Raft does it with terms, majority votes, and a single leader.
type: concept
status: reviewed
tags: [consensus, replication, availability, distributed-systems]
last-verified: 2026-12-30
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
  survives crashes and lost messages. When they repeat it slot after slot, every
  machine gets the same ordered log.
- Raft elects at most one leader per numbered _term_. The leader appends
  commands to its log, and an entry of its own term is _committed_ once a
  majority of nodes stores it.
- Any two majorities share a node. Because of that overlap, two leaders cannot
  win the same term, and a new leader always holds every committed entry.
- The price is 2*f* + 1 nodes to survive _f_ failures. You also pay a round trip
  to a majority on every write, and the minority side of a partition makes no
  progress.
- Use it for small, critical facts, such as who leads, who holds the lock and
  what the configuration is. Usually you do that by adopting a store that
  implements it.

## Why it matters

[Replication](../core-concepts/replication.md) keeps copies of data on several
machines. Its hardest moment is [failover](./failover.md), when the leader stops
answering and the followers must choose a successor. If each follower decides
alone, two can promote themselves. Both then accept writes, and the copies
diverge for good.

The same problem appears wherever the system allows exactly one answer. For
example, two workers can each believe that they hold the lock, or two halves of
a cluster can each apply a different configuration. Can a group of machines
agree on one thing when any of them may crash and any message may be lost?

That is the _consensus_ problem. A correct solution does three things[^paxos]:

- It chooses only a value that some machine proposed.
- It chooses only one value.
- It never tells a machine that a value was chosen unless it was.

You rarely want only one value. You want a sequence of them, and Raft is built
for that because it manages a replicated log[^raft]. Large systems with one
leader commonly keep a small consensus group. The group elects the leader and
holds the configuration that must survive a leader crash[^raft].

## How it works

### One log, many state machines

A _replicated state machine_ is a set of servers that run the same deterministic
program, such as a key-value store or a lock table. Each server feeds the
program commands from a local log. If every log holds the same commands in the
same order, every copy computes the same state and the same outputs[^raft]. So
the problem is only to keep the logs identical.

The consensus algorithm does that. Messages may be delayed, lost, duplicated, or
reordered, and the algorithm must still never return a wrong result. It must
also keep working while any majority of the servers is up and connected. It
assumes that servers fail by stopping, not by lying[^raft].

### What cannot be done

No algorithm does this perfectly. A fully asynchronous system has no bound on
message delay and no clocks. In such a system, no consensus protocol can
guarantee that it finishes if even one process may crash. The reason is that a
crashed process looks the same as a slow one[^flp]. Practical systems work
around this result with timeouts. Safety never depends on the timeouts, and
progress resumes whenever the network behaves well enough to elect a
leader[^paxos]. Raft makes the same split: bad timing can cost availability, but
never the consistency of the logs[^raft].

### Terms and roles

Raft divides time into _terms_, numbered with consecutive integers. Each term
begins with an election and has at most one leader[^raft]. A server has one of
three roles[^raft]:

- A _follower_ only answers requests.
- A _candidate_ is asking for votes.
- The _leader_ handles every client request.

Every message carries the sender's term. A server that sees a larger term adopts
it, and a leader or candidate that does so steps down to follower. A server
rejects a request with an older term[^raft]. The term is therefore a logical
clock (see [Time and Clocks](./time-and-clocks.md#lamport-clocks)) that exposes
a stale leader. It is the idea of
[fencing](./leases-and-fencing.md#fencing-tokens), built into the protocol.

### Leader election

The leader sends [heartbeats](./failover.md#detect). A follower that hears
nothing for an _election timeout_ assumes that the leader is gone. It then does
this[^raft]:

- It increments its term.
- It becomes a candidate and votes for itself.
- It asks every other server for its vote.

Each server gives one vote per term, to the first candidate that asks. To win, a
candidate needs votes from a majority of the whole cluster. Two majorities
always share a server, and that server voted only once, so a term cannot have
two winners[^raft].

Two candidates can split the vote so that neither wins. Raft makes that rare:
each server draws its timeout at random from a fixed interval, 150–300 ms in the
paper's example. So one server usually times out first and wins before the
others start[^raft]. After a split, candidates time out again and try a new
term.

### Log replication

The leader appends each command to its log as an _entry_ stamped with the
current term, then sends it to every follower[^raft]. Each append request also
names the index and term of the entry just before the new ones. A follower whose
log has no such entry refuses the request. That check gives the _Log Matching_
property. If two logs hold an entry with the same index and term, they are
identical up to that index[^raft].

After a leader change, a follower may miss entries, or it may hold extra ones
from a leader that crashed. The leader never rewrites its own log. It finds the
last entry on which the two logs agree, and it replaces everything after that
entry in the follower's log[^raft].

### The commit rule

An entry is _committed_ once the leader that created it has stored it on a
majority of servers. A committed entry is durable, every available state machine
will apply it, and it commits every entry before it in the leader's log[^raft].
The leader sends the highest committed index, called the _commit index_, with
every request. That is how followers learn what they may apply[^raft].

A leader counts replicas only for entries of its own term. An entry from an
older term can sit on a majority of servers and still be overwritten. That is
because a server whose log ends in a newer term can win an election without it.
Older entries become committed indirectly, when a current-term entry after them
commits[^raft]. So a new leader commits a no-op entry (an entry with no command)
at the start of its term to learn what is committed[^raft].

Three servers show the danger. All of them start with one entry of term 1, and
the table lists the terms in each log:

| What happens                                       | S1     | S2     | S3     |
| -------------------------------------------------- | ------ | ------ | ------ |
| S1 leads term 2, stores one entry, and crashes     | `1, 2` | `1`    | `1`    |
| S3 leads term 3, stores one entry, and crashes     | `1, 2` | `1`    | `1, 3` |
| S1 returns, leads term 4, and copies its old entry | `1, 2` | `1, 2` | `1, 3` |
| S1 crashes, and S3 returns and leads term 5        | `1, 2` | `1, 3` | `1, 3` |

In the third row, two of three servers hold the old entry. If S1 called it safe,
the last row would break that promise, because S2 votes for the log that ends in
term 3. Now let S1 also copy a no-op of term 4 to S2. S2's log then ends in term
4, so it refuses S3, and the old entry stays.

### The election restriction

Commit is safe only if no future leader can lack a committed entry. Raft
enforces that during the vote: a server refuses a candidate whose log is less up
to date than its own. To compare two logs, Raft looks at the last entry of each,
and the later term wins. With equal terms, the longer log wins[^raft].

A committed entry is on a majority of servers, and a winner needs a majority of
votes. At least one server is in both, and it will not vote for a candidate that
lacks the entry. So every later leader holds every committed entry, a property
called _Leader Completeness_[^raft].

```figure
name: raft-cluster
alt:
  Five Raft nodes shown as five log rows with role, term, and entries. A write
  to the leader commits when three of five nodes store it. A node that is cut
  off can neither win an election nor commit.
guide:
  - "**Each row** is one node: name, role, current term, and log. **A numbered
    box** is a log entry, and the number is the term in which a leader created
    it."
  - "**A solid border** means that node knows the entry is committed. **A dashed
    border** means it is stored but not committed."
  - "**The radio buttons** choose the node the buttons act on, marked ▸.
    **write** needs a leader. **time out** fires the election timer of a node
    that is not one."
  - "**cut** beside a row means the node reaches no other node. A node that is
    **down** keeps its term and log on disk."
  - "Try crashing two followers, then write: it commits. Crash a third and
    write again: two of five is not a majority."
  - "Then reset, cut S1 off, write to S1, time out S2, write to S2, and
    reconnect S1. S1's dashed entry is replaced by the one that committed."
```

_Figure: A write commits when a majority stores it, and never before. A minority
can append and campaign for as long as it likes, and the decisions of the
cluster stay the same._

The figure simplifies the protocol in these ways:

- Messages arrive instantly, and nothing times out unless you say so.
- A leader repairs a follower's log in one step.
- A restarted node remembers its commit index.
- A new leader appends no no-op, so you can watch the commit rule hold an
  old-term entry back until you write.

In the guide's last experiment, S1 holds `1, 1, 1` while the other four hold
`1, 1, 2`. S1 still calls itself the leader, but its third box is dashed, so it
never acknowledged that write. When it reconnects, the logs agree up to entry 2,
and only the third box changes. No client loses a write that it was told was
safe.

### Membership change

When you replace a server, the meaning of "majority" changes, and the servers
cannot all switch at once. So for a moment, an old majority and a new one could
each elect a leader[^raft]. When three servers grow to five, S1 and S2 are a
majority of the old set. S3, S4, and S5 are a majority of the new one, and the
two groups share nobody. Raft stores the configuration as log entries. The
paper's algorithm passes through a stage called _joint consensus_. In it, every
decision needs a majority of the old set and a majority of the new one[^raft]. A
new server first catches up as a non-voting member, so that its empty log does
not stall commits[^raft].

Ongaro's dissertation gives a simpler rule: change one server at a time. Any
majority before a single-server change overlaps any majority after it[^thesis].
That rule alone is not safe. In 2015 Ongaro announced a bug in it: competing
changes from different terms can produce two majorities that do not overlap, and
the cluster can split. The fix is one more rule. A new leader first commits an
entry from its own term, and only then starts a change[^raft-bug].

### Paxos and its relatives

_Paxos_ is the older family. Its core agrees on one value in two phases: a
proposer collects promises from a majority of acceptors, then asks them to
accept a value. To build a log, it runs one instance per slot, and a
distinguished proposer acts as leader[^paxos]. Raft produces a result equivalent
to Multi-Paxos, but it differs in structure: it has a stronger leader, and
entries flow only from leader to followers[^raft]. Two other leader-based
protocols solve the same problem. One is Viewstamped Replication, which the Raft
authors call the most notable of the algorithms similar to Raft[^raft]. The
other is Zab, the atomic broadcast inside
[ZooKeeper](../core-technologies/zookeeper.md#the-ensemble-and-zab)[^zookeeper].

## Trade-offs

- **Machines.** To survive _f_ failures you need 2*f* + 1 nodes, since _f_ + 1
  must remain to form a majority[^zookeeper]. So three nodes survive one
  failure, five survive two, and seven survive three. An even size gives you
  nothing: four nodes need a majority of three and still survive only one
  failure[^etcd].
- **Latency.** A write completes after one round of requests to a majority, so a
  slow minority does not hurt it[^raft]. But every write pays that round trip,
  and it gets longer when you spread nodes across data centers[^etcd].
- **Throughput.** Every write goes through one leader, which copies it to every
  node. So writes get slower as you add nodes, and etcd advises at most
  seven[^etcd]. Systems that must scale writes run many small groups instead.
  For example, CockroachDB forms one Raft group per range of keys[^cockroach].
- **Availability.** A side of a partition without a majority can neither elect a
  leader nor commit. It refuses writes until the partition heals, which is the
  consistent side of the [CAP](../core-concepts/cap-and-consistency.md) choice.
- **Reads.** A leader that answers from local state may not know that another
  server replaced it. A
  [linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
  read therefore costs a heartbeat round to a majority. The other option is a
  lease that trusts clocks to drift within a bound[^raft] (see
  [Leases and Fencing](./leases-and-fencing.md)).

Two alternatives do without consensus on each write to avoid these costs.
[Leaderless quorums](../core-concepts/replication.md#leaderless-replication-and-quorums)
let any replica accept a write, and
[asynchronous followers](../core-concepts/replication.md#synchronous-and-asynchronous-followers)
let a leader answer before anyone else has the write. Pay for consensus where
two answers are worse than none, as with a lock. Choose an alternative where
stale reads or a few lost writes are acceptable.

## Failure modes

- **Majority lost.** When too few nodes are reachable, no entry commits and the
  service refuses writes[^consul]. It resumes by itself once enough nodes
  return[^etcd]. If they never return, it cannot heal itself, since a membership
  change is also a log entry that needs a majority.
- **Leader churn.** Raft needs the time to reach all servers to be about ten
  times shorter than the election timeout[^raft]. A slow disk or a long
  cross-data-center round trip can break that, and then the cluster may keep
  losing its leader[^etcd].
- **A disruptive rejoin.** A node that is cut off keeps raising its term. When
  it reconnects, the larger term forces the leader to step down, although the
  leader was healthy. A _Pre-Vote_ phase stops this, because a node then raises
  its term only after a majority says that it would vote for the node[^thesis].

## In practice

- **etcd** uses Raft: the leader handles every request that needs consensus, and
  a follower that receives one forwards it[^etcd].
- **ZooKeeper** orders updates with Zab, which decides by majority quorums. Any
  server answers reads from its local copy, so a read may miss a committed
  update[^zookeeper].
- **[Kafka's KRaft mode](../core-technologies/kafka.md#the-controller-and-kraft)**
  stores cluster metadata in a log that a Raft quorum of controller nodes
  manages. This replaces the earlier dependency on ZooKeeper[^kip-500].
- **CockroachDB** replicates each range of keys with its own Raft
  group[^cockroach].
- **Consul** runs Raft among its server nodes and treats an entry as committed
  when a quorum has stored it durably[^consul].

## Worked example

**The situation.** A [job scheduler](./job-scheduling.md) must have exactly one
active instance, so each instance takes a lock in a small Raft-based store. The
store runs in one region with three zones. The numbers below are givens of the
exercise, not measurements of a real system:

- A round trip takes 0.5 ms inside a zone and 2 ms between zones.
- Each server draws its election timeout from 150–300 ms, the interval that the
  Raft paper uses as its example[^raft].

The lock must stay available through the loss of any one zone, and through any
two node failures.

**Step 1 — Size the cluster.** To survive two failures you need 2 × 2 + 1 = 5
nodes, with a majority of 3. Three nodes survive only one failure. Six nodes
survive two, like five, and add one more copy to every write.

**Step 2 — Place the nodes.** The loss of a zone must leave 3 nodes, so no zone
may hold more than 2. Place them 2-2-1. If you lose a two-node zone, 3 remain,
and if you lose the one-node zone, 4 remain. A 3-1-1 layout fails the test,
because its large zone takes the majority with it.

**Step 3 — Price a write.** The leader counts itself and needs two more nodes.
Its followers answer in 0.5 ms (same zone), 2 ms, 2 ms, and 2 ms, so the second
answer arrives at 2 ms. A 3-1-1 layout with the leader in the large zone would
commit in 0.5 ms. The 2-2-1 layout waits four times as long for the network, on
every write, and in return it survives the loss of a zone. Disk time comes on
top, because a server writes to stable storage before it answers[^raft].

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

**Step 4 — Check a failure.** Zone A holds the leader, and the network cuts it
off from B and C.

1. In zone A, the old leader still believes it leads. It appends writes but has
   2 of 5 nodes, so nothing commits and no lock is granted.
2. In zones B and C, the first follower times out 150–300 ms after the last
   heartbeat. It raises the term and collects 3 votes in one 2 ms round. If that
   first election succeeds, writes resume at most about 0.3 s after the cut.
3. When the partition heals, the old leader sees the new term and steps down,
   and the new leader replaces the old leader's uncommitted entries.

**Step 5 — Name what consensus did not solve.** The scheduler that held the lock
sits outside the log. If it pauses or loses the network, it may keep working
after the store gives the lock to another instance. To stop that, you need an
expiring lock and a token that the protected resource checks (see
[Leases and Fencing](./leases-and-fencing.md)). Also, one leader handles every
write, so the store suits a handful of locks, not the job data.

**The result.** Five nodes placed 2-2-1 keep the lock service writable through
any zone loss or any two node failures. The cost is 2 ms of network wait per
write and about 0.3 s without a leader after a failure. These nodes do not stop
a stale lock holder from acting.

## In an interview

**Bring it up when** the design needs exactly one of something that must survive
a machine failure. Examples are a leader, a lock holder, a shard map, or a
configuration.

**Say it in one breath:** "I'll keep that in a small Raft group of three or five
nodes. A write is acknowledged only after a majority stores it, so a failover
loses nothing that was acknowledged, and a term can't have two leaders."

**Then name the cost you are accepting.** Every write pays a majority round
trip, you get one leader's worth of write throughput, and the minority side of a
partition takes no writes. That is why only coordination state goes there, not
the bulk data.

**Expect these follow-ups:**

- Why three or five nodes, and never four?
- The old leader is partitioned but alive. What stops it from doing damage?
- Can a read from the leader be stale? How would you make it linearizable?

## Self-check

<details>
<summary>A five-node cluster splits three and two, with the leader on the side of two. What happens to writes on each side?</summary>

On the side of two, the leader still appends entries, but two is not a majority.
So nothing commits and no client gets an acknowledgment. On the side of three, a
follower times out, wins a new term, and commits writes. When the sides rejoin,
the old leader sees the larger term, steps down, and loses its uncommitted
entries.

</details>

<details>
<summary>A new leader finds an entry from an older term stored on three of five nodes. Why may it not call the entry committed?</summary>

A majority does not protect an old-term entry. A server that missed it can still
win an election if its log ends in a newer term, and then it can overwrite the
entry. Once the leader commits an entry of its own term after it, every future
winner must hold that newer entry, and with it everything before.

</details>

<details>
<summary>Someone adds a fourth node to a three-node cluster for safety. What changed?</summary>

The majority rose from two to three, so the cluster still survives one failure,
not two. Four machines can now fail instead of three, and the leader copies
every write to one more node. Go to five, or stay at three.

</details>

<details>
<summary>A follower with a short log is cut off, times out several times, and reconnects. Can it become leader?</summary>

No. Its term is now the largest, so the leader steps down when it hears from the
follower. But the follower lacks committed entries. The nodes that hold them
refuse to vote for it, and they are a majority, so another node wins the next
election. The cost is one needless election, which Pre-Vote avoids.

</details>

## Related

- [Replication](../core-concepts/replication.md) — the copies that consensus
  keeps in one order, and the failover hazards that it removes.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — why a
  majority protocol must refuse the minority side of a partition.
- [Leases and Fencing](./leases-and-fencing.md) — what a lock built on consensus
  still needs before a client can rely on it.
- [Failover](./failover.md) — how to detect a dead leader and move traffic,
  which are the steps around the election itself.
- [ZooKeeper](../core-technologies/zookeeper.md) — a consensus store to adopt
  instead of building one.

## Sources

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." Stanford University, 2014.
    <https://raft.github.io/raft.pdf>

[^raft-bug]:
    Ongaro. "Bug in single-server membership changes." raft-dev mailing list, 10
    July 2015. <https://groups.google.com/g/raft-dev/c/t4xj6dJTP6E>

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
    etcd Authors. "Frequently Asked Questions." etcd v3.7 documentation.
    <https://etcd.io/docs/v3.7/faq/>

[^kip-500]:
    McCabe. "KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum."
    Apache Kafka Improvement Proposal, last updated 2020.
    <https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum>

[^cockroach]:
    Cockroach Labs. "Replication Layer." CockroachDB documentation.
    <https://docs.cockroachlabs.com/docs/stable/architecture/replication-layer>

[^consul]:
    HashiCorp. "Consensus." Consul documentation.
    <https://developer.hashicorp.com/consul/docs/concept/consensus>
