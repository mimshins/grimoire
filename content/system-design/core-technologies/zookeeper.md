---
title: ZooKeeper
summary:
  A small replicated store with strict ordering that other systems use to agree
  on who leads, who is alive, and what the configuration is.
type: technology
status: reviewed
tags: [coordination, consensus, membership, distributed-systems]
last-verified: 2026-12-30
covers: Apache ZooKeeper 3.9
aliases: [Apache ZooKeeper]
terms:
  Znode: "#znodes"
  Ephemeral node: "#znodes"
  Sequential node: "#znodes"
  ZooKeeper watch: "#watches"
  Ensemble: "#the-ensemble-and-zab"
  Zab: "#the-ensemble-and-zab"
  zxid: "#ordering-guarantees"
requires:
  - ../distributed-coordination/consensus-and-raft.md
  - ../distributed-coordination/leases-and-fencing.md
---

# ZooKeeper

## TL;DR

- ZooKeeper is a small, replicated tree of data nodes, called _znodes_, with a
  strict order on every change. Other systems use it to agree on who leads, who
  is alive, and what the configuration is.
- Three parts do the work. An _ephemeral_ znode vanishes when its owner's
  session dies, a _sequential_ znode gets an increasing number, and a _watch_
  tells a client that something changed.
- A write goes through one leader and a majority of servers. The server that the
  client connects to answers a read, so the read can be stale.
- It is not a database, because the tree lives in memory, a znode holds under 1
  MiB by default, and adding voting servers slows writes. Use it for kilobytes
  of state that every process must agree on. Still give its leader a fencing
  token.

## What it is

Every distributed system has a few small questions that all of its processes
must answer the same way. Which of us leads? Who is alive? What is the current
configuration? Answering them takes
[consensus](../distributed-coordination/consensus-and-raft.md), which is hard to
get right inside each application. ZooKeeper came out of Yahoo! as a shared
service for that job[^hunt].

It offers no locks or elections of its own. It exposes a file-system-like API
over small data objects, and clients build the primitive they need from that. No
call blocks on another client, so a slow or dead client cannot hold up the rest.
The paper calls such an API _wait-free_. The promise is about order. Every write
is linearizable, and each client's requests run in the order it sent them. The
service also stays available while a majority of its servers can talk[^hunt].

## How it works

### Znodes

The data is a tree addressed by paths, such as `/app/config`. Every znode holds
a small byte array, which you read and replace whole, and may have
children[^zk-programmers]. Each carries a version that rises on every change.
`setData` and `delete` take the version the caller expects and fail if it no
longer matches, which is a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)[^hunt].
A plain znode is _persistent_, so it stays until someone deletes it. Two flags,
which you set at creation, turn the tree into a coordination
tool[^zk-programmers]:

- An _ephemeral_ znode exists only while the session that created it is alive,
  and the ensemble deletes it when that session ends. It cannot have children.
- A _sequential_ znode gets a counter appended to its name: ten zero-padded
  digits, unique to the parent, increasing with every creation.

### Sessions

A client connects to one server and opens a _session_ with a timeout. By
default, the server bounds that timeout between 2 and 20 times `tickTime`. That
is 4 to 40 seconds with the sample configuration's 2,000
ms[^zk-programmers][^zk-admin]. Within a third of the timeout without traffic,
the client library sends a
[heartbeat](../distributed-coordination/failover.md#detect). After two thirds
without an answer, it moves to another server, session included[^hunt].

With a timeout of 9 seconds, that is a heartbeat within 3 quiet seconds and a
move after 6. The last 3 seconds are there to reach another server. So the
failure of one server need not cost a client its session.

The ensemble decides when a session expired, never the client. When the ensemble
hears nothing for the whole timeout, it deletes the session's ephemeral znodes
and notifies their watchers. The client learns of the expiry only later, when it
reconnects[^zk-programmers]. The Java client of 3.9.7 also gives up without a
connection, once it has heard nothing for 4/3 of the timeout[^zk-client]. A
session works as a
[lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease).

### Watches

A read (`getData`, `exists`, `getChildren`) can leave a _watch_ behind, which is
a one-time trigger. At the next change the server sends the client one event and
removes the watch[^zk-programmers]. The event says that something changed, not
what. So the client reads again, and sets a new watch if it still cares[^hunt].

Events arrive in the order of the updates, and a client sees an event before it
can read the new data. ZooKeeper does not promise that you see every change.
Whatever happens between an event and the next watch collapses into one read. A
configuration goes from version 7 to 8, and then to 9 before the client reads
again. The client gets 9 and never learns of 8. That suits a configuration, and
it would ruin an audit log. Since 3.6.0 a _persistent_ watch, which you set with
`addWatch`, stays in place after it fires and can cover a whole subtree. No
event arrives while a client is disconnected[^zk-programmers].

### The ensemble and Zab

The servers form an _ensemble_ of one leader, with the rest as followers. Each
keeps the whole tree in memory, with a write-ahead log and snapshots on disk.
Any server that receives a write forwards it to the leader. The leader turns it
into a transaction[^hunt] and broadcasts it with _Zab_, ZooKeeper's atomic
broadcast protocol. Followers log the proposal to disk and acknowledge it. The
leader commits once a quorum, by default a majority,
acknowledges[^zk-internals]. Zab is a leader-based protocol for the same problem
as Raft.
[Consensus and Raft](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives)
covers majorities and how servers choose such a leader.

A read takes no part in this. The server answers from its own copy, which may
not have applied a write that already committed[^hunt].

```mermaid
sequenceDiagram
    accTitle: A write, a stale read, and a synced read in a three-server ensemble
    accDescr: A writer sends a conditional update to the leader, which commits it once one follower has logged it. A reader connected to that follower reads before the commit arrives and gets the old version, then calls sync and gets the new one.
    participant W as Writer
    participant L as Leader
    participant F as Follower
    participant R as Reader
    W->>L: setData, expect v4
    L->>F: proposal, zxid 7
    F-->>L: ack, logged to disk
    Note over L: two of three servers have it, so commit zxid 7 goes out
    L-->>W: ok, now v5
    R->>F: getData
    F-->>R: v4
    R->>F: sync, then getData
    F->>L: sync
    L->>F: commit zxid 7 arrives, then sync
    F-->>R: v5
```

_Figure: A read never waits for the ensemble, so it can miss a committed write
until `sync` makes its server catch up with the leader[^hunt]._

The follower had already logged zxid 7 when it answered `v4`. A logged proposal
is only a promise, and the follower applies it when the commit arrives. So the
writer holds an `ok` for `v5` while the reader still sees `v4`, and no server
has failed.

Calling `sync` before a read is the usual way to catch up. It does not strictly
guarantee the newest value, because `sync` is not a quorum operation. In an
unlikely case, two servers both believe they lead. The old one can then answer
the `sync`, so the read is stale. When the read must be
[linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually),
have the same client write first and then read. For example, call `setData` on a
znode that you keep for this purpose[^zk-internals].

### Ordering guarantees

Every change gets a _zxid_. It is a 64-bit number whose high 32 bits are the
leader's epoch and whose low 32 bits count that leader's
proposals[^zk-internals]. A smaller zxid happened first[^zk-programmers]. It is
a counter, not a
[clock reading](../distributed-coordination/time-and-clocks.md).

- **One client's requests run in the order it sent them**, so it can send a
  batch without waiting for each answer[^hunt].
- **A client never goes back in time.** A server refuses a reconnecting client
  whose last-seen zxid is ahead of its own[^hunt].
- **Two clients may disagree for a moment.** Nothing promises that different
  clients see the same state at the same instant[^zk-programmers].

### Recipes

Coordination patterns are conventions that clients follow, not features of the
server[^zk-recipes]:

- **Configuration.** Keep it in a znode, read it with a watch, and read again
  when the watch fires[^hunt].
- **Group membership and
  [service discovery](../distributed-coordination/service-discovery.md).** Each
  member creates an ephemeral child under a group znode and puts its address in
  it. The children are the live members, and a caller lists them with a
  watch[^hunt].
- **Lock.** Each contender creates an ephemeral sequential child. The lowest
  number holds the lock and the rest wait in line[^zk-recipes]. The holder still
  needs a
  [fencing token](../distributed-coordination/leases-and-fencing.md#where-the-token-comes-from).
- **Leader election.** The same line, among ZooKeeper's _clients_: the lowest
  number leads[^zk-recipes]. [Failover](../distributed-coordination/failover.md)
  covers what else a takeover needs.

If every waiting client watches the leader's znode, its deletion notifies them
all, and each asks for the list of children. This is the _herd effect_, a
[thundering herd](../reliability/thundering-herd.md). The recipe has each client
watch only the znode just below its own[^zk-recipes]. The
[worked example](#worked-example) runs both.

## What it is good at

- **Small state that everyone must agree on.** One leader and a majority order
  every write, so there is one answer to "who leads". That answer survives the
  loss of any minority of servers[^hunt].
- **Noticing that a process died.** An ephemeral znode and a session timeout
  turn a crash into a deletion that the server reports to
  watchers[^zk-programmers].
- **Read-heavy coordination.** Every server answers reads from memory, so read
  capacity grows with the ensemble. The paper's 2010 benchmark shows 87,000
  reads per second on 3 servers and 460,000 on 13[^hunt].

## Limits and failure modes

- **It is not a database.** Every server holds the whole tree in memory[^hunt],
  and by default a znode holds just under 1 MiB (`jute.maxbuffer`, 1,048,575
  bytes)[^zk-admin]. The documentation expects kilobytes. You store large data
  elsewhere and keep a pointer in the znode[^zk-programmers].
- **Writes do not scale out.** Every write passes through the leader and waits
  for a majority, so more voters mean slower writes. The authors scale writes by
  splitting data across separate ensembles[^hunt]. To add only read capacity,
  add _observers_, which are servers that do not vote[^zk-observers].

```chart
type: bar
title: Write throughput by ensemble size
subtitle: Thousands of 1 KB writes per second at saturation, 250 clients, on dual-core 2.1 GHz Xeon servers, 2010
unit: k
labels: ["3 servers", "5 servers", "7 servers", "9 servers", "13 servers"]
series:
  - name: Writes per second
    values: [21, 18, 14, 12, 8]
source: Table 1 of Hunt, Konar, Junqueira, and Reed, USENIX ATC 2010.
```

_Figure: Growing the ensemble from 3 to 13 servers cuts write throughput from
21,000 to 8,000 per second[^hunt]._

- **A stalled leader still believes it leads.** A client that pauses for longer
  than its session timeout loses its ephemeral znodes, and another client takes
  over. The first learns of the expiry only later[^zk-programmers]. For a while
  there are two leaders, which is
  [why a lease alone is unsafe](../distributed-coordination/leases-and-fencing.md#why-a-lease-alone-is-unsafe).
- **Watches wake herds and skip changes.** Many clients watching one znode all
  wake at once[^zk-recipes], and no client can rely on seeing every
  change[^zk-programmers]. Kafka's controller, built on one-shot watches, could
  hold state that no longer matched ZooKeeper's[^kip-500].
- **A lost majority stops the service.** The ensemble accepts no write, and
  unless you enable read-only mode it answers no read either[^zk-admin]. So no
  leadership changes hands and no session opens, since opening one needs a
  quorum[^zk-programmers].
- **It is one more cluster to run.** Kafka's developers proposed removing it so
  that operators would not run and secure two distributed systems[^kip-500].
  Kafka 4.0, in March 2025, was the first major release without it[^kafka-4].

## Operating it

The settings that decide how an ensemble behaves[^zk-admin]:

| Setting                   | In 3.9                                                                             | What it decides                                                         |
| ------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Ensemble size             | Odd: 3 survives 1 failure, 5 survives 2                                            | Failures tolerated. A sixth server adds load and no tolerance           |
| Session timeout           | By default 2 to 20 times `tickTime`, which is 2,000 ms in the sample configuration | How soon a dead client's ephemeral znodes vanish                        |
| `jute.maxbuffer`          | 1,048,575 bytes                                                                    | The largest znode. It must match on every server and client             |
| `autopurge.purgeInterval` | 0, which is off                                                                    | Old snapshots and logs stay on disk until someone purges them           |
| Transaction log           | A dedicated device                                                                 | Every write waits for its sync, and sharing can add multi-second delays |
| JVM heap                  | Small enough that it never swaps                                                   | Requests run in order, so one that waits on disk holds up the rest      |

## Choosing it

**Reach for it when** a system needs leader election, membership, or shared
configuration with one agreed order, and the state is kilobytes that change
rarely. Often the real reason is that software you already run depends on it.

**Look elsewhere when** the data is large, the write rate is high, or you would
run an ensemble for a single lock:

| Instead of it                              | When                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [etcd](./kubernetes.md#the-control-plane)  | The job is the same and nothing ties you to ZooKeeper. In the etcd team's own comparison, etcd adds linearizable reads and a multi-version store. It also adds leases not tied to a connection and a gRPC API instead of a custom protocol. Its watches can replay past changes, not only report the current state. For service discovery with [health checks](../operations/health-checks.md) and DNS built in, pick Consul[^etcd-why]. |
| A consensus library inside the application | The coordinated state is the system's own metadata and a second cluster costs more than it saves. Kafka moved its metadata into a Raft log of its own[^kip-500]. You then run [consensus](../distributed-coordination/consensus-and-raft.md) yourself.                                                                                                                                                                                   |
| A database row with a lease                | You already run a database with conditional writes and need one or two locks with a relaxed takeover time. The row holds an owner, an expiry, and a counter that serves as the [fencing token](../distributed-coordination/leases-and-fencing.md#what-the-resource-must-do). There are no watches, so waiters poll.                                                                                                                      |

## Worked example

**The situation.** A reporting platform runs 300 identical worker processes.
These are the givens of the exercise, not a real system:

- Exactly one worker must act as _coordinator_ and hand out jobs.
- The coordinator must know which workers are alive.
- All workers share a 40 KB routing configuration that changes a few times a
  day.
- A dead coordinator must be replaced within 15 seconds.

**Step 1 — Model the data.** Each worker creates an ephemeral sequential child
of `/sched/election`, and the lowest is the coordinator. Each also creates an
ephemeral child of `/sched/workers` that holds its address, and the coordinator
lists those children with a watch. `/sched/config` is one persistent znode.

**Step 2 — Size it.** Say each ephemeral znode holds 100 bytes. 300 workers
create 2 each, which gives 600 znodes and 60 KB. With the configuration, that is
about 100 KB in all, and the largest znode is at about 4% of the 1,048,575-byte
cap[^zk-admin]. A full restart costs 4 quorum writes per worker. The old session
closes, a new one opens[^zk-programmers], and the worker creates two znodes.
That is 1,200 writes. The 2010 benchmark above completed 18,000 a second on five
servers[^hunt]. Write load is not the constraint.

**Step 3 — Pick the session timeout.** A 2,000 ms tick allows 4 to 40 seconds.
Choose 10. The ensemble then deletes a dead coordinator's znode about 10 seconds
after its last heartbeat, which leaves 5 for the successor to take over. The
price is that a pause longer than 10 seconds costs a healthy coordinator its
session.

**Step 4 — Choose the watch.** Suppose 299 waiting workers all watch the
coordinator's znode. One crash then sends 299 notifications, and the workers
answer with 299 `getChildren` calls and 298 new watches, for 597 requests. If
each worker watches its predecessor, the same crash sends 1 notification and 1
request.

```figure
name: znode-election
alt:
  Five client rows under /election. Each live client holds a numbered ephemeral
  znode. The lowest leads, and the others watch the leader's znode or the one
  just below their own. Crashing a client shows how many clients were notified
  and how many requests they sent under each recipe.
clients: 4
guide:
  - "**Each row** is one client and the znode it holds. A dashed square with
    **no session** is a client that is down. **A filled square** marks the
    leader, the client whose znode has the lowest number."
  - "**An arrow** runs from a waiting client to the znode it watches."
  - "**An outlined row marked woken** got a watch event in the last step. It
    lists the children of /election once and, unless it now leads, sets one new
    watch. The table counts those requests for both recipes, and its bold row is
    the recipe in use."
  - "Crash the leader while everyone watches the lowest znode. Add the client
    back, switch recipes, and crash the new leader. Then crash a client in the
    middle of the line: the client it wakes does not lead."
```

_Figure: When every client watches the leader's znode, its crash wakes them all,
but when each watches its predecessor, it wakes one. The figure expires a
session at once, while a real ensemble waits out the session timeout._

With four clients, crashing A wakes B, C, and D. All three list the children,
and C and D set new watches, so one crash costs five requests. After you add A
back and switch recipes, crashing B wakes only C, which leads after one request.
Now crash D, in the middle of the line. A wakes, lists the children, and finds
that C is still ahead of it. A deletion tells a client to look again, and does
not tell it that it leads.

**Step 5 — Check the failures.**

- _The coordinator stalls for 20 seconds._ Its session expires at 10 and the
  next worker leads. When the first resumes, it still believes it leads until
  its client reports the expiry. So every assignment carries a
  [fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens),
  which is the sequence number of the coordinator's election znode. A worker
  rejects a number lower than the highest it saw. The number only grows from one
  leader to the next, because the successor created its znode later. A worker
  that has not yet heard from the successor has seen no higher number, so it
  still accepts the old coordinator's assignment.
- _The ensemble loses servers._ Five servers survive two failures[^zk-admin].
  With three gone, no client can write, so there is no new coordinator and no
  new worker. Clients see a disconnect, which the documentation says to treat as
  a safe mode[^zk-programmers], so the coordinator stops assigning.

**The result.** The design has five servers, a 10-second session timeout,
predecessor watches, and the election sequence number as a fencing token. It
replaces a dead coordinator within the 15-second budget, with one notification
instead of 299. ZooKeeper did not stop the stalled coordinator. The workers'
check did, but only at workers that had already heard from the successor. The
300 workers also do not see a new configuration at the same instant.

## In an interview

**Name it when** the design has a role only one process may hold, such as a
scheduler, a primary, or the owner of a partition. Name it also when the design
needs a membership list or configuration that every node agrees on.

**Say it in one breath:** "I'll keep leadership in a coordination service such
as ZooKeeper: each instance holds an ephemeral node tied to its session, the
lowest sequence number leads, and the others watch their predecessor. A paused
leader can outlive its session, so everything it does carries a fencing token."

**Then name the cost you are accepting.** You run one more quorum cluster,
failover after a crash takes about a session timeout, and there is room for
kilobytes, not data.

**Expect these follow-ups:**

- The leader pauses for longer than its session timeout. What happens?
- A thousand instances watch the leader's node. What happens when it dies?
- The ensemble loses its majority. What still works?
- Why not etcd, or a row in the database you already have?

## Self-check

<details>
<summary>A process finds its ephemeral znode gone, although the process never crashed. How can that happen, and what did it believe in the meantime?</summary>

Its session expired. The ensemble heard nothing from it for the whole timeout,
because of a long pause or a network cut, and deleted its ephemeral znodes. The
client hears of it only once it reconnects or gives up. Until then it can still
believe that it holds whatever the znode stood for, so its actions need a
fencing token.

</details>

<details>
<summary>Why does adding voting servers raise read throughput and lower write throughput?</summary>

Whichever server receives a read answers it from memory, so each server adds
read capacity. A write goes through the one leader, and a majority must log it,
so each voter adds work to every write.

</details>

<details>
<summary>In the election recipe, why must a client woken by its predecessor's deletion list the children again before it leads?</summary>

Its predecessor may not have been the leader. When a client in the middle of the
line crashes, the one behind it wakes while lower-numbered znodes still exist.
It leads only if its own znode is now the lowest.

</details>

<details>
<summary>Client A updates a znode and then tells client B directly. B reads the znode and sees the old value. Why is that allowed, and what should B do?</summary>

Each server answers reads locally, and B's server may not have applied the write
yet. Nothing promises that two clients see the same state at the same instant.
So B calls `sync` before reading, and its server catches up with the leader
first.

</details>

## Related

- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — the
  problem Zab solves inside the ensemble: majorities and choosing a leader.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — why
  a lock held through a session needs a token, and how the zxid supplies one.
- [Failover](../distributed-coordination/failover.md) — the steps around an
  election: detecting the failure, promoting, and redirecting clients.
- [Gossip Protocols](../distributed-coordination/gossip-protocols.md) —
  membership without a coordinator, for clusters too large for a quorum store.
- [Kafka](./kafka.md) — a long-time ZooKeeper user that replaced it with its own
  Raft log.

## Sources

[^hunt]:
    Hunt, Konar, Junqueira, Reed. "ZooKeeper: Wait-free Coordination for
    Internet-scale Systems." USENIX Annual Technical Conference, 2010.
    <https://www.usenix.org/conference/usenix-atc-10/zookeeper-wait-free-coordination-internet-scale-systems>

[^zk-programmers]:
    Apache ZooKeeper. "ZooKeeper Programmer's Guide." ZooKeeper 3.9
    documentation.
    <https://zookeeper.apache.org/doc/r3.9.7/zookeeperProgrammers.html>

[^zk-admin]:
    Apache ZooKeeper. "ZooKeeper Administrator's Guide." ZooKeeper 3.9
    documentation. <https://zookeeper.apache.org/doc/r3.9.7/zookeeperAdmin.html>

[^zk-recipes]:
    Apache ZooKeeper. "ZooKeeper Recipes and Solutions." ZooKeeper 3.9
    documentation. <https://zookeeper.apache.org/doc/r3.9.7/recipes.html>

[^zk-internals]:
    Apache ZooKeeper. "ZooKeeper Internals." ZooKeeper 3.9 documentation.
    <https://zookeeper.apache.org/doc/r3.9.7/zookeeperInternals.html>

[^zk-observers]:
    Apache ZooKeeper. "ZooKeeper Observers." ZooKeeper 3.9 documentation.
    <https://zookeeper.apache.org/doc/r3.9.7/zookeeperObservers.html>

[^zk-client]:
    Apache ZooKeeper. "ClientCnxn.java." ZooKeeper 3.9.7 source code.
    <https://github.com/apache/zookeeper/blob/release-3.9.7/zookeeper-server/src/main/java/org/apache/zookeeper/ClientCnxn.java>

[^etcd-why]:
    etcd Authors. "etcd versus other key-value stores." etcd 3.7 documentation.
    <https://etcd.io/docs/v3.7/learning/why/>

[^kip-500]:
    McCabe. "KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum."
    Apache Kafka Improvement Proposal, last updated 2020.
    <https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum>

[^kafka-4]:
    Apache Kafka. "Apache Kafka 4.0.0 Release Announcement." 2025.
    <https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/>
