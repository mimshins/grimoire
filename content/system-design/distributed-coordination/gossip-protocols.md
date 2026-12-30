---
title: Gossip Protocols
summary:
  How a large cluster keeps every node informed of who is a member and who is
  alive. Each node tells a few random peers instead of asking a coordinator.
type: concept
status: reviewed
tags: [distributed-systems, membership, failure-detection]
last-verified: 2026-12-30
aliases: [gossip, epidemic protocols]
terms:
  Anti-entropy: "#anti-entropy-and-rumor-mongering"
  Rumor mongering: "#anti-entropy-and-rumor-mongering"
  Phi accrual failure detector: "#heartbeat-counters-and-accrual-detectors"
  SWIM: "#swim-probing-instead-of-heartbeating"
---

# Gossip Protocols

## TL;DR

- Every node, on a timer, tells a few randomly chosen peers what it knows. News
  spreads like a rumor, with no coordinator and no node that talks to everyone.
- The set of nodes that know multiplies each round. So news reaches all _n_
  nodes in about log _n_ rounds, while each node's traffic stays constant. No
  single message matters, so lost packets and dead nodes only slow it down.
- It converges, but it does not decide. Views differ for seconds, and nothing in
  gossip picks one leader or one value. For that you need consensus.
- Use it when hundreds or thousands of peers must share small state, such as
  membership, liveness, or who owns which data.

## Why it matters

A cluster of _n_ nodes runs on shared knowledge: which nodes are members, which
are alive, and which data each one owns. Every node routes requests from its own
copy of this knowledge. So after a change, for example when a node dies or
joins, every copy must catch up.

The two obvious designs both stop scaling:

- **Everyone tells everyone.** Each node sends a heartbeat to every other node:
  _n_(_n_ − 1) messages per interval, 999,000 for 1,000 nodes. The load grows
  with the square of the cluster[^swim].
- **Everyone tells one [registry](./service-discovery.md#the-registry).** The
  cost per node is constant, but the registry is a hot spot[^swim] and a single
  point of failure. To replicate it safely, you have to solve a
  [consensus](./consensus-and-raft.md) problem.

A _gossip protocol_ is the third design: each node periodically tells a few
peers that it picks at random, and they tell a few more. The classic study comes
from Xerox's Clearinghouse name service. There, the system mailed each update to
every replica, and some data had several hundred of them. Mail was sometimes
lost, and the nightly repair overloaded the network[^demers]. The analysis is
the same as for a spreading disease, hence the name _epidemic
protocol_[^demers].

## How it works

### One round

Every node keeps its own copy of the shared state and runs the same loop. Once
per _gossip interval_, it picks a few peers at random from its member list and
exchanges state with them. The interval is a second in Dynamo and
[Cassandra](../core-technologies/cassandra.md)[^dynamo][^cassandra], and 200 ms
by default in HashiCorp's memberlist[^memberlist]. The number of peers is the
_fanout_. A node that hears something new keeps it and passes it on in its own
next round. Nobody keeps a list of who has heard what. Nobody retries a lost
message either, because the random choices of the next round cover for it.

```figure
name: gossip-rounds
alt:
  Sixty-four nodes in a grid, five rounds after one of them learned a new fact.
  Twenty-three know it. Every node that knows tells one, two, or three random
  peers per round, and a strip of bars counts the nodes that know.
rounds: 5
guide:
  - "**A filled square** is a node that knows the fact. **A hollow square** has
    not heard it yet."
  - "**A thick outline** marks a node that learned the fact in the last round.
    **The line** leads back to the node that told it."
  - "**The bars** count the nodes that know after each round. The readout also
    counts the messages that reached a node that already knew."
  - "**Fanout** is how many peers each informed node tells per round. Changing
    it restarts the run, with the same random choices every time."
  - "Try reset, then step at fanout 1. The count doubles (1, 2, 4, 8). Then
    the last eight nodes take three rounds, as many as the first eight. Then
    run fanout 3 and compare the rounds and the messages."
```

_Figure: Gossip starts slowly, explodes in the middle, and drags at the end,
where the last few nodes wait to be picked by chance._

If no message were wasted, the count would double five times, to 32. The figure
opens at 23, because some messages reached a node that already knew, or one that
two nodes picked in the same round. Run it to the end, and the last round sends
62 messages to teach two nodes.

### Why about log n rounds

While few nodes know, almost every message lands on a node that does not. So at
fanout 1, the informed set doubles each round and reaches half the cluster in
about log₂ _n_ rounds. Then the odds flip. Most messages land on nodes that
already know, and each remaining node waits for somebody to pick it. When each
informed node tells one peer per round, the whole spread takes log₂ _n_ + ln
_n_ + O(1) rounds[^demers]. For 1,024 nodes, the two logarithms give 10 + 6.9 =
16.9 rounds. In a simulation of that cluster it takes 18.1 rounds on average, so
the constant is small. It takes 7.0 rounds to reach the first tenth, 6.0 to go
from a tenth to nine tenths, and 5.1 for the last tenth.

```chart
type: line
title: Rounds until every node knows
subtitle: "Mean of 400 runs. Fanout: random peers each informed node tells per round"
labels: [16, 64, 256, "1,024", "4,096", "16,384"]
xLabel: Nodes in the cluster (each step is four times the last)
yLabel: Rounds
series:
  - name: Fanout 1
    values: [7.4, 11.2, 14.7, 18.1, 21.5, 24.8]
  - name: Fanout 2
    values: [4.5, 6.6, 8.7, 10.7, 12.7, 14.6]
  - name: Fanout 3
    values: [3.4, 5.2, 6.7, 8.2, 9.6, 11.1]
source: Simulation, `scripts/experiments/gossip-protocols.ts` (seeded).
```

_Figure: A cluster four times larger needs a fixed number of extra rounds, not
four times as many. That is about 3.4 at fanout 1 and about 1.5 at fanout 3._

A larger fanout buys fewer rounds at a proportional price in messages per round.
At 1,024 nodes, a fanout of 3 instead of 1 cuts 18.1 rounds to 8.2. Each node
that knows sends three times as many messages per round. Most messages are
redundant either way. In the figure's run at fanout 1, for example, 316 messages
teach 63 nodes. That redundancy is the fault tolerance.

### Push, pull, and push-pull

An exchange can run in three directions[^demers]. In _push_, the caller hands
its news to the peer. In _pull_, the caller asks the peer for news. In
_push-pull_, they do both in one exchange.

The difference shows at the end, as the same simulation measures. Under push,
somebody has to pick an uninformed node, and in any one round the chance that
nobody does is near 1/e. Under pull, the uninformed node asks a random peer, who
almost certainly knows. So if a share _p_ of the nodes is still uninformed, _p_²
is left after one more round[^demers].

Follow the last 100 nodes of 10,000. Under push, about 37 are left after one
more round, then 14, then 5. Under pull, one in a hundred happens to ask another
uninformed node, so about 1 is left. After the next round, everybody almost
certainly knows.

| 1,024 nodes, fanout 1 | Rounds to reach 90% | Rounds for the last 10% | Total |
| --------------------- | ------------------- | ----------------------- | ----- |
| Push                  | 13.0                | 5.1                     | 18.1  |
| Pull                  | 12.2                | 1.7                     | 13.8  |
| Push-pull             | 7.8                 | 1.4                     | 9.2   |

### Anti-entropy and rumor mongering

What the two nodes exchange splits gossip into two families[^demers]:

- **_Anti-entropy_.** The two nodes compare their whole state and resolve every
  difference. Every update is certain to reach every node in the end. But the
  cost of an exchange grows in proportion to the state, so it cannot run often.
- **_Rumor mongering_.** A node sends only recent updates, and after a while it
  stops spreading each one. That is cheap enough to run often, but a rumor can
  die before every node hears it. In the paper's model, a node loses interest
  with probability 1/_k_ after each wasted call. That leaves 20% of nodes
  uninformed at _k_ = 1 and 6% at _k_ = 2[^demers].

Real systems run both, with rumors for speed and anti-entropy as the
backstop[^demers]. For example, Serf gossips changes over
[UDP](../core-concepts/networking-essentials.md#tcp-and-udp) at a fixed fanout
and interval. It also periodically syncs full state with a random node over
TCP[^serf].

To merge two copies, a node needs a rule that says which of two versions is
newer. The Clearinghouse compared timestamps[^demers]. Membership protocols
prefer a [logical clock](./time-and-clocks.md) that the node described by the
state keeps. Examples are SWIM's _incarnation number_, which only that member
may raise[^swim], and the version in Cassandra's gossip state[^cassandra].

Deletions need care too. Node A drops the retired member `cache-17` from its
list, but node B still has it. When they next talk, A finds an item that it
lacks, takes it for news, and adds it again. So a deletion spreads as a _death
certificate_, which nodes keep for a while[^demers]. Dynamo-style stores also
use the word anti-entropy for repairing replicated data. They use hash trees
(Merkle trees) to find the ranges that differ[^dynamo].

### Heartbeat counters and accrual detectors

The simplest failure detector gossips liveness itself. Each node keeps a
_heartbeat counter_ for every member, raises its own every round, and gossips
the table. A receiver keeps the higher counter for each member. If a member's
counter does not rise for a fixed time, nodes consider it failed[^vanrenesse].

That fixed time is the weakness. If you set it short, you accuse slow nodes, and
if you set it long, you notice real failures late[^phi]. An _accrual failure
detector_ outputs a suspicion level instead of a verdict, and each application
picks its own threshold. The φ detector records the gaps between recent
heartbeats. It computes φ = −log₁₀ of the probability that a heartbeat would
arrive this late. A node that suspects at φ ≥ 1 is wrong about 10% of the time,
at φ ≥ 2 about 1%, and at φ ≥ 3 about 0.1%[^phi].

### SWIM: probing instead of heartbeating

If nodes gossip every member's heartbeat, the network load still grows with the
square of the cluster[^swim]. _SWIM_ splits the job in two. Nodes find failures
with direct [probes](../operations/health-checks.md), and gossip carries only
the _changes_ in membership, piggybacked on the probe messages. Then the load
per node and the expected time until some node detects a failure stop growing
with the cluster[^swim]. Each period, a node does this:

1. Pings one member chosen at random and waits for an ack.
2. If none comes, asks _k_ other members to ping the target for it. This routes
   around a bad path between the two nodes.
3. If there is still no ack, gossips that the target is _suspect_. A suspect is
   still a member. It can refute by raising its incarnation number and gossiping
   that it is alive. If nobody refutes in time, the cluster declares it dead.

```mermaid
sequenceDiagram
    accTitle: A SWIM probe that ends in a suspicion
    accDescr: Node A pings node B and gets no ack. It asks helper C to ping B for it, still hears nothing, and gossips that B is suspect. Nobody refutes in time, so B is declared dead.
    participant A as Node A
    participant C as Helper C
    participant B as Target B
    participant G as Rest of cluster
    A->>B: ping
    Note over A,B: no ack before the timeout
    A->>C: ping-req B
    C->>B: ping
    Note over C,B: still no ack
    A-)G: B is suspect
    Note over G: nobody refutes in time
    A-)G: B is dead
```

_Figure: One node's silence is not enough to remove a member. A second path and
a waiting period come first._

Each step gives B a way out. If only the path from A to B is broken, C gets the
ack and passes it on, so A gossips nothing. If B only paused, it can wake in
time and hear that it is suspect at incarnation 4. It answers "alive" at
incarnation 5, and the higher number wins.

## Trade-offs

Gossip gives you a constant load per node at any cluster size, no single point
of failure, and tolerance of lost messages and dead nodes. In return, you accept
four costs:

- **It is
  [eventually consistent](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).**
  For about log _n_ rounds some nodes act on the old state and some on the new.
- **It is slower than a broadcast.** A single sender that writes to every node
  finishes in one hop. The Clearinghouse study found anti-entropy much slower
  than mailing each update directly[^demers].
- **It gives no agreement.** Gossip spreads values and never chooses between
  them. To pick one leader or one committed value, you need a majority vote.
  That is [consensus](./consensus-and-raft.md), and gossip has no vote.
- **It is probabilistic and never quiet.** "About log _n_" is an average with a
  tail, and the traffic flows whether or not anything changed.

A small cluster does not need this. At 10 nodes, telling everyone costs 10 × 9 =
90 messages per interval, and nobody waits for a rumor. Choose gossip when the
cluster is too large for that and can work with views that differ for seconds.

## Failure modes

- **Islands.** Two groups started apart never meet, however many rounds they
  run, because each gossips only with members it knows. _Seeds_ — a few
  well-known nodes that everybody contacts — join them[^dynamo][^cassandra].
- **False accusations.** A node that is slow, not dead, can miss its probes. The
  cluster then declares it dead, and it rejoins later. Suspicion reduces this
  but does not eliminate it[^swim]. With Serf's Lifeguard, a node that may
  itself be degraded slows its detector. Lifeguard also starts suspicion timers
  long and shortens them as other nodes confirm[^serf].
- **Partial connectivity.** Heartbeat gossip detects a host that nobody can
  reach, not a broken link between two hosts. Also, under patchy connectivity,
  nodes may add and remove members in cycles[^vanrenesse].
- **Resurrection.** If a node forgets a dead member, a peer with older state
  tells it about the member again. So nodes remember dead members for a cleanup
  period, which the heartbeat design sets to twice the failure
  timeout[^vanrenesse].

## In practice

- **Dynamo** gossips membership and the map of who owns which part of the
  [hash ring](../core-concepts/consistent-hashing.md). Each node contacts a
  random peer every second. Dynamo dropped cluster-wide failure detection, so a
  node just notices which peers do not answer its own requests[^dynamo].
- **Cassandra** gossips every second with a random node, sometimes an
  unreachable one, and sometimes a seed. Each node judges its peers with a
  variant of the φ detector. Those verdicts stay local, and nodes never gossip
  them[^cassandra].
- **Serf** is SWIM with a separate, faster gossip layer, periodic full syncs,
  and Lifeguard[^serf]. **Consul** takes its membership from memberlist,
  HashiCorp's SWIM library, and puts it through Raft to present one consistent
  view[^lifeguard].
- **[Redis Cluster](../core-technologies/redis.md#redis-cluster)** nodes ping a
  few random peers each second over the cluster bus. Each ping carries the
  sender's view of some other nodes. The cluster marks a node as failed only
  when a majority of masters report it within a time window. So gossip collects
  the opinions, and a majority decides[^redis].

## Worked example

**The situation.** A fleet has 1,000 cache nodes, and each one routes requests
from its own member list. When a node dies, every other node should stop routing
to it within 30 seconds. Also, the membership traffic per node must not grow
with the fleet. The fleet and the budget are givens of the exercise. The
settings are memberlist's LAN defaults[^memberlist].

**Step 1 — Rule out all-to-all heartbeats.** At one heartbeat a second, the
fleet sends 1,000 × 999 = 999,000 messages a second, and each node's share grows
with the fleet.

**Step 2 — Detect by probing.** Each node pings one random member a second,
whatever the fleet size. Each of the 999 survivors picks the dead node with
probability 1/999. So the chance that nobody probes it in a given second is (1 −
1/999)⁹⁹⁹ ≈ 0.37, and the expected wait is 1/(1 − 0.37) ≈ 1.6 seconds. The
probe, with its three indirect helpers, fails within the one-second period.

**Step 3 — Decide how long to suspect.** The suspicion timeout is 4 × log₁₀(_n_)
probe intervals: 4 × 3 × 1 s = 12 seconds[^memberlist]. That is the shortest it
gets. Each timer starts at six times that, 72 seconds, and drops to 12 once two
more nodes report the same suspicion[^memberlist]. About one probe a second
lands on the dead node, so two more reports arrive well within the 12 seconds.

That is 12 more seconds of requests to a dead node, and each caller's own
timeout must absorb them. In return, a node that only paused can refute. Without
that chance, the fleet would evict it and rehome its keys, and it would return
with stale entries. Keep the 12.

**Step 4 — Spread the news.** Gossip goes to 3 peers every 200 ms, and a node
passes an update on at most 4 × ⌈log₁₀(_n_ + 1)⌉ = 16 times[^memberlist]. In
1,000 simulated runs, every node knows after 8 rounds at the median and 12 at
worst, which is 1.6 to 2.4 seconds. The suspicion travels the same way, so the
accused hears it in time to answer. The total is 1.6 + 1 + 12 + 2.4 ≈ 17
seconds, at 15 gossip packets a second per node however large the fleet.

**Step 5 — Check a bad day.** Drop 30% of the packets and kill 100 nodes at
once, and the median rises from 8 rounds to 11. But in 38 of those 1,000 runs
the rumor died with one or two live nodes still uninformed. They catch up at a
full sync. Each node starts one every 30 seconds in a small cluster, and
memberlist stretches that to 180 seconds at 1,000 nodes[^memberlist]. So those
few nodes can miss the 30-second budget. This is rumor mongering backed by
anti-entropy.

```chart
type: bar
title: Rounds until every live node knows
subtitle: 1,000 nodes, at most 16 sends each; median of the runs that reached all
labels: [No loss, 10% lost, 30% lost, "30% lost, 100 nodes dead"]
series:
  - name: Fanout 1
    values: [18, 19, 24, 26]
  - name: Fanout 3
    values: [8, 9, 10, 11]
source: Simulation, `scripts/experiments/gossip-protocols.ts` (seeded).
```

_Figure: Losing 30% of the packets and a tenth of the nodes costs three rounds
at fanout 3, although nothing was retried._

**The result.** With probing and gossip, news of a death reaches all 1,000 nodes
in about 17 seconds at a constant cost per node. The design leaves three
problems:

- For those seconds, two nodes can route one key to different owners (the
  [disagreeing rings](../core-concepts/consistent-hashing.md#failure-modes)
  failure).
- On a bad day, a few nodes can overrun the budget, because gossip gives odds,
  not bounds.
- If the dead node held a role that only one node may hold, gossip cannot
  appoint its successor.

## In an interview

**Bring it up when** many peers each need the member list, liveness, or a little
shared metadata, with no coordinator in the path. Think of tens to thousands of
peers in a leaderless store, a cache fleet, or agents on every host.

**Say it in one breath:** "Nodes learn membership by gossip. Every second each
one swaps state with a few random peers. So a change reaches all _n_ nodes in
about log _n_ rounds at a constant cost per node. Views differ for a few
seconds. Gossip never decides, so a leader or a lock goes through consensus."

**Expect these follow-ups:**

- How does a node tell a dead peer from a slow one?
- What does each side believe during a network partition?
- How does a brand-new node find the cluster?
- With your numbers, how long until every node knows about a failure?

## Self-check

<details>
<summary>A cluster grows from 1,000 nodes to 4,000. What happens to the time for news to reach everyone, and to each node's gossip traffic?</summary>

The time grows by a fixed number of rounds, not fourfold, because the spread
takes about log _n_ rounds. That is about 3.4 rounds at fanout 1 and 1.5 at
fanout 3. Each node's traffic does not change. It still contacts `fanout` peers
per interval.

</details>

<details>
<summary>Why does push gossip drag at the end, while pull does not?</summary>

Under push, an uninformed node can only wait for somebody to pick it. In each
round the chance that nobody does is near 1/e, so the uninformed share shrinks
by a constant factor. Under pull, the uninformed node asks a random peer, and
late in the spread that peer almost certainly knows. So a share _p_ becomes
_p_².

</details>

<details>
<summary>In SWIM, what do the indirect probe and the suspect state each protect against?</summary>

The indirect probe covers a bad path between the prober and the target, because
if another node can reach the target, it is alive. The suspect state covers a
target that is slow or briefly unreachable for everyone. The target gets a
period in which to refute before the cluster removes it, at the price of slower
detection.

</details>

<details>
<summary>Gossip has told every node that the leader is dead. Why is that not enough to choose a new one?</summary>

Nodes learn it at different moments and may hold different member lists, so two
of them can each conclude that they are the successor. To choose exactly one,
you need a vote that a majority agrees on, which is consensus. Redis Cluster
shows the split: gossip carries the failure reports, and a majority of masters
decides.

</details>

## Related

- [Consensus and Raft](./consensus-and-raft.md) — deciding, not just converging.
- [Failover](./failover.md) — what a system does after it detects a failure.
- [Leases and Fencing](./leases-and-fencing.md) — protecting data when a node
  declared dead is in fact still running.
- [Consistent Hashing](../core-concepts/consistent-hashing.md) — the ring whose
  membership gossip usually carries.

## Sources

[^demers]:
    Demers et al. "Epidemic Algorithms for Replicated Database Maintenance."
    PODC 1987. <https://doi.org/10.1145/41840.41841>

[^swim]:
    Das, Gupta, Motivala. "SWIM: Scalable Weakly-consistent Infection-style
    Process Group Membership Protocol." DSN 2002.
    <https://www.cs.cornell.edu/projects/Quicksilver/public_pdfs/SWIM.pdf>

[^vanrenesse]:
    van Renesse, Minsky, Hayden. "A Gossip-Style Failure Detection Service."
    Middleware 1998. <https://www.cs.cornell.edu/home/rvr/papers/GossipFD.pdf>

[^phi]:
    Hayashibara, Défago, Yared, Katayama. "The φ Accrual Failure Detector."
    JAIST Research Report IS-RR-2004-010, 2004.
    <http://hdl.handle.net/10119/4784>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cassandra]:
    Apache Cassandra. "Dynamo." Cassandra Documentation, Architecture.
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html>

[^serf]:
    HashiCorp. "Gossip Protocol." Serf documentation, Internals.
    <https://github.com/hashicorp/serf/blob/master/docs/internals/gossip.html.markdown>

[^lifeguard]:
    Dadgar, Phillips, Currey. "Lifeguard: Local Health Awareness for More
    Accurate Failure Detection." arXiv:1707.00788, 2017.
    <https://arxiv.org/abs/1707.00788>

[^memberlist]:
    HashiCorp. memberlist, `config.go` (`DefaultLANConfig`), `util.go`, and
    `state.go`, read 2026-12.
    <https://github.com/hashicorp/memberlist/blob/master/config.go>,
    <https://github.com/hashicorp/memberlist/blob/master/util.go>,
    <https://github.com/hashicorp/memberlist/blob/master/state.go>

[^redis]:
    Redis. "Redis cluster specification."
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>
