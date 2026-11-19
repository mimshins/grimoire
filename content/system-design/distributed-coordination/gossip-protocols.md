---
title: Gossip Protocols
summary:
  How a large cluster keeps every node informed of who is a member and who is
  alive, by having each node tell a few random peers instead of asking a
  coordinator.
type: concept
status: draft
tags: [distributed-systems, membership, failure-detection]
last-verified: 2026-11-19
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
  spreads like a rumor: no coordinator, and no node that talks to everyone.
- The set of nodes that know multiplies each round, so news reaches all _n_
  nodes in about log _n_ rounds while each node's traffic stays constant. No
  single message matters, so lost packets and dead nodes only slow it down.
- It converges; it does not decide. Views differ for seconds, and nothing in
  gossip picks one leader or one value — that takes consensus.
- Reach for it when hundreds or thousands of peers must share small state:
  membership, liveness, who owns which data.

## Why it matters

A cluster of _n_ nodes runs on shared knowledge: which nodes are members, which
are alive, which data each one owns. Every node routes requests from its own
copy, so after a change — a node dies, a node joins — every copy must catch up.

The two obvious designs both stop scaling:

- **Everyone tells everyone.** Each node sends a heartbeat to every other node:
  _n_(_n_ − 1) messages per interval, 999,000 for 1,000 nodes. The load grows
  with the square of the cluster[^swim].
- **Everyone tells one registry.** The cost per node is constant, but the
  registry is a hot spot[^swim] and a single point of failure, and replicating
  it safely is a [consensus](./consensus-and-raft.md) problem.

A _gossip protocol_ is the third design: each node periodically tells a few
peers picked at random, and they tell a few more. Its classic study comes from
Xerox's Clearinghouse name service, where mailing each update to several hundred
replicas lost some and the nightly repair overloaded the network[^demers]. The
analysis is that of a spreading disease, hence _epidemic protocol_[^demers].

## How it works

### One round

Every node keeps its own copy of the shared state and runs the same loop. Once
per _gossip interval_ — a second in Dynamo and
[Cassandra](../core-technologies/cassandra.md)[^dynamo][^cassandra], 200 ms by
default in HashiCorp's memberlist[^memberlist] — it picks a few peers at random
from its member list and exchanges state with them. The number of peers is the
_fanout_. A node that hears something new keeps it and passes it on in its own
next round. Nobody keeps a list of who has heard what, and a lost message is not
retried: the next round's random choices cover for it.

```figure
name: gossip-rounds
alt:
  Sixty-four nodes in a grid, five rounds after one of them learned a new fact;
  twenty-three know it. Every node that knows tells one, two, or three random
  peers per round, and a strip of bars counts the nodes that know.
rounds: 5
guide:
  - "**A filled square** is a node that knows the fact. **A hollow square** has
    not heard it yet."
  - "**A thick outline** marks a node that learned the fact in the last round;
    **the line** leads back to the node that told it."
  - "**The bars** count the nodes that know after each round; the readout also
    counts the messages that reached a node that already knew."
  - "**Fanout** is how many peers each informed node tells per round. Changing
    it restarts the run, with the same random choices every time."
  - "Try reset, then step at fanout 1. The count doubles — 1, 2, 4, 8 — then
    the last eight nodes take three rounds, as many as the first eight. Then
    run fanout 3 and compare the rounds and the messages."
```

_Figure: Gossip starts slowly, explodes in the middle, and drags at the end,
where the last few nodes wait to be picked by chance._

### Why about log n rounds

While few nodes know, almost every message lands on a node that does not, so the
informed set doubles each round at fanout 1 and reaches half the cluster in
about log₂ _n_ rounds. Then the odds flip: most messages land on nodes that
already know, and each remaining node waits to be picked. For one peer per
round, the whole spread takes log₂ _n_ + ln _n_ + O(1) rounds[^demers]. In a
simulation of 1,024 nodes it takes 18.1 rounds on average: 7.0 to reach the
first tenth, 6.0 to go from a tenth to nine tenths, and 5.1 for the last tenth.

```chart
type: line
title: Rounds until every node knows
subtitle: Mean of 400 runs; each node that knows tells `fanout` random peers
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
source: Simulation, `scripts/experiments/gossip-protocols.mjs` (seeded).
```

_Figure: A cluster four times larger needs a fixed number of extra rounds —
about 3.4 at fanout 1, about 1.5 at fanout 3 — not four times as many._

A larger fanout buys fewer rounds at a proportional price in messages: 3 instead
of 1 cuts 18.1 rounds to 8.2 at 1,024 nodes and triples the traffic. Most
messages are redundant either way — in the figure's run at fanout 1, 316
messages teach 63 nodes — and that redundancy is the fault tolerance.

### Push, pull, and push-pull

An exchange can run in three directions[^demers]. In _push_, the caller hands
its news to the peer. In _pull_, the caller asks the peer for news. In
_push-pull_, they do both in one exchange.

The difference shows at the end, as the same simulation measures. Under push, an
uninformed node has to be picked by somebody, and it is missed in a round with a
probability near 1/e. Under pull, it asks a random peer, who almost certainly
knows: if a share _p_ of the nodes is still uninformed, _p_² is left after one
more round[^demers].

| 1,024 nodes, fanout 1 | Rounds to reach 90% | Rounds for the last 10% | Total |
| --------------------- | ------------------- | ----------------------- | ----- |
| Push                  | 13.0                | 5.1                     | 18.1  |
| Pull                  | 12.2                | 1.7                     | 13.8  |
| Push-pull             | 7.8                 | 1.4                     | 9.2   |

### Anti-entropy and rumor mongering

What the two nodes exchange splits gossip into two families[^demers]:

- **_Anti-entropy_.** The pair compares its whole state and resolves every
  difference. Every update is certain to reach every node in the end, but an
  exchange costs in proportion to the state, so it cannot run often.
- **_Rumor mongering_.** A node sends only recent updates, and stops spreading
  one after a while. That is cheap enough to run often, but a rumor can die
  before every node has heard it: in the paper's model, a node that loses
  interest with probability 1/_k_ after each wasted call leaves 20% of nodes
  uninformed at _k_ = 1 and 6% at _k_ = 2[^demers].

Real systems run both: rumors for speed, anti-entropy as the backstop[^demers].
Serf gossips changes over
[UDP](../core-concepts/networking-essentials.md#tcp-and-udp) at a fixed fanout
and interval, and periodically syncs full state with a random node over
TCP[^serf].

Merging needs a rule for which of two versions is newer. The Clearinghouse
compared timestamps[^demers]; membership protocols prefer a
[logical clock](./time-and-clocks.md) kept by the node the state describes:
SWIM's _incarnation number_, which only that member may raise[^swim], or the
version in Cassandra's gossip state[^cassandra]. Deletions need care too: a node
that simply drops an item is taught it again by a peer that still has it, so a
deletion spreads as a _death certificate_ that is kept for a while[^demers].
Dynamo-style stores use the word anti-entropy for repairing replicated data too,
with hash trees (Merkle trees) to find the ranges that differ[^dynamo].

### Heartbeat counters and accrual detectors

The simplest failure detector gossips liveness itself. Each node keeps a
_heartbeat counter_ for every member, raises its own every round, and gossips
the table; a receiver keeps the higher counter for each member. A member whose
counter has not risen for a fixed time is considered failed[^vanrenesse].

That fixed time is the weakness: set it short and slow nodes are accused, set it
long and real failures are noticed late[^phi]. An _accrual failure detector_
outputs a suspicion level instead of a verdict, and each application picks its
own threshold. The φ detector records the gaps between recent heartbeats and
computes φ = −log₁₀ of the probability that a heartbeat would arrive this late.
Suspecting at φ ≥ 1 is wrong about 10% of the time, at φ ≥ 2 about 1%, at φ ≥ 3
about 0.1%[^phi].

### SWIM: probing instead of heartbeating

Gossiping every member's heartbeat still loads the network in proportion to the
square of the cluster[^swim]. _SWIM_ splits the job in two: failures are found
by direct [probes](../operations/health-checks.md), and gossip carries only the
_changes_ in membership, piggybacked on the probe messages. The load per node
and the expected time until some node detects a failure then stop growing with
the cluster[^swim]. Each period, a node:

1. Pings one member chosen at random and waits for an ack.
2. If none comes, asks _k_ other members to ping the target for it. This routes
   around a bad path between the two nodes.
3. If there is still no ack, gossips that the target is _suspect_. A suspect is
   still a member. It can refute by raising its incarnation number and gossiping
   that it is alive; if nobody refutes in time, it is declared dead.

```mermaid
sequenceDiagram
    accTitle: A SWIM probe that ends in a suspicion
    accDescr: Node A pings node B and gets no ack, asks helper C to ping B for it, still hears nothing, and gossips that B is suspect. Nobody refutes in time, so B is declared dead.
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

_Figure: One node's silence is not enough to remove a member — a second path and
a waiting period come first._

## Trade-offs

Gossip gives a constant load per node at any cluster size, no single point of
failure, and tolerance of lost messages and dead nodes. It costs four things:

- **It is
  [eventually consistent](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).**
  For about log _n_ rounds some nodes act on the old state and some on the new.
- **It is slower than a broadcast.** One sender writing to every node is done in
  one hop; the Clearinghouse study found anti-entropy much slower than mailing
  each update directly[^demers].
- **It gives no agreement.** Gossip spreads values and never chooses between
  them. Picking one leader or one committed value takes a majority vote — that
  is [consensus](./consensus-and-raft.md), and gossip has no vote.
- **It is probabilistic and never quiet.** "About log _n_" is an average with a
  tail, and the traffic flows whether or not anything changed.

## Failure modes

- **False accusations.** A node that is slow, not dead, misses its probes and is
  declared dead, then rejoins; suspicion reduces this but does not eliminate
  it[^swim]. Serf's Lifeguard makes a node that may itself be degraded slow its
  detector, and starts suspicion timers long, shortening them as other nodes
  confirm[^serf].
- **Partial connectivity.** Heartbeat gossip detects a host that nobody can
  reach, not a broken link between two hosts, and under patchy connectivity
  members may be added and removed in cycles[^vanrenesse].
- **Resurrection.** A node that forgets a dead member is told about it again by
  a peer with older state. So dead members are remembered for a cleanup period,
  set to twice the failure timeout in the heartbeat design[^vanrenesse].
- **Islands.** Two groups started apart never meet, because each gossips only
  with members it knows. _Seeds_ — a few well-known nodes that everybody
  contacts — join them[^dynamo][^cassandra].

## In practice

- **Dynamo** gossips membership and the map of who owns which part of the
  [hash ring](../core-concepts/consistent-hashing.md): each node contacts a
  random peer every second. It dropped cluster-wide failure detection: a node
  just notices which peers do not answer its own requests[^dynamo].
- **Cassandra** gossips every second with a random node, sometimes an
  unreachable one, sometimes a seed. Each node judges its peers with a variant
  of the φ detector, and those verdicts stay local — never gossiped[^cassandra].
- **Serf** is SWIM with a separate, faster gossip layer, periodic full syncs,
  and Lifeguard[^serf]. **Consul** takes its membership from memberlist,
  HashiCorp's SWIM library, and puts it through Raft to present one consistent
  view[^lifeguard].
- **[Redis Cluster](../core-technologies/redis.md#redis-cluster)** nodes ping a
  few random peers each second over the cluster bus, each ping carrying the
  sender's view of some other nodes. A node is marked failed only when a
  majority of masters report it within a time window: gossip collects the
  opinions, a majority decides[^redis].

## Worked example

**The situation.** A fleet of 1,000 cache nodes; each one routes requests from
its own member list. When a node dies, every other node should stop routing to
it within 30 seconds, and the membership traffic per node must not grow with the
fleet. The fleet and the budget are givens of the exercise; the settings are
memberlist's LAN defaults[^memberlist].

**Step 1 — Rule out all-to-all heartbeats.** One heartbeat a second is 1,000 ×
999 = 999,000 messages a second, and each node's share grows with the fleet.

**Step 2 — Detect by probing.** Each node pings one random member a second,
whatever the fleet size. Each of the 999 survivors picks the dead node with
probability 1/999, so the chance that nobody probes it in a given second is (1 −
1/999)⁹⁹⁹ ≈ 0.37, and the expected wait is 1/(1 − 0.37) ≈ 1.6 seconds. The
probe, with its three indirect helpers, fails within the one-second period.

**Step 3 — Decide how long to suspect.** The suspicion timeout is 4 × log₁₀(_n_)
probe intervals: 4 × 3 × 1 s = 12 seconds[^memberlist]. That is 12 more seconds
of requests sent to a dead node, which each caller's own timeout must absorb. In
return, a node that only paused can refute instead of being evicted, having its
keys rehomed, and returning with stale entries. Keep the 12.

**Step 4 — Spread the news.** Gossip goes to 3 peers every 200 ms, and a node
passes an update on at most 4 × ⌈log₁₀(_n_ + 1)⌉ = 16 times[^memberlist]. In
1,000 simulated runs, every node knows after 8 rounds at the median and 12 at
worst: 1.6 to 2.4 seconds. The suspicion travels the same way, so the accused
hears it in time to answer. Total: 1.6 + 1 + 12 + 2.4 ≈ 17 seconds, at 15 gossip
packets a second per node however large the fleet.

**Step 5 — Check a bad day.** Drop 30% of the packets and kill 100 nodes at
once: the median rises from 8 rounds to 11. But in 38 of those 1,000 runs the
rumor died with one or two live nodes still uninformed. They catch up at their
next full sync, every 30 seconds[^memberlist] — rumor mongering backed by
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
source: Simulation, `scripts/experiments/gossip-protocols.mjs` (seeded).
```

_Figure: Losing 30% of the packets and a tenth of the nodes costs three rounds
at fanout 3 — nothing was retried._

**The result.** Probing plus gossip gets a death to all 1,000 nodes in about 17
seconds at a constant cost per node. What it did not solve: for those seconds
two nodes can route one key to different owners (the
[disagreeing rings](../core-concepts/consistent-hashing.md#failure-modes)
failure); on a bad day a few nodes can overrun the budget, because gossip gives
odds, not bounds; and if the dead node held a role that only one node may hold,
gossip cannot appoint its successor.

## In an interview

**Bring it up when** many peers — tens to thousands — each need the member list,
liveness, or a little shared metadata, and you do not want a coordinator in the
path: a leaderless store, a cache fleet, agents on every host.

**Say it in one breath:** "Nodes learn membership by gossip: every second each
one swaps state with a few random peers, so a change reaches all _n_ nodes in
about log _n_ rounds at a constant cost per node. Views differ for a few
seconds, and gossip never decides — a leader or a lock goes through consensus."

**Expect these follow-ups:**

- How does a node tell a dead peer from a slow one?
- What does each side believe during a network partition?
- How does a brand-new node find the cluster?
- With your numbers, how long until every node knows about a failure?

## Self-check

<details>
<summary>A cluster grows from 1,000 nodes to 4,000. What happens to the time for news to reach everyone, and to each node's gossip traffic?</summary>

The time grows by a fixed number of rounds, not fourfold — about 3.4 at fanout
1, 1.5 at fanout 3 — because the spread takes about log _n_ rounds. Each node's
traffic does not change: still `fanout` peers per interval.

</details>

<details>
<summary>Why does push gossip drag at the end, while pull does not?</summary>

Under push, an uninformed node can only wait to be picked, and each round it is
missed with a probability near 1/e, so the uninformed share shrinks by a
constant factor. Under pull, the uninformed node asks a random peer, and late in
the spread that peer almost certainly knows: a share _p_ becomes _p_².

</details>

<details>
<summary>In SWIM, what do the indirect probe and the suspect state each protect against?</summary>

The indirect probe covers a bad path between the prober and the target: if
another node can reach the target, it is alive. The suspect state covers a
target that is slow or briefly unreachable for everyone: it gets a period in
which to refute before it is removed, at the price of slower detection.

</details>

<details>
<summary>Gossip has told every node that the leader is dead. Why is that not enough to choose a new one?</summary>

Nodes learn it at different moments and may hold different member lists, so two
of them can each conclude they are the successor. Choosing exactly one needs a
vote that a majority agrees on, which is consensus. Redis Cluster shows the
split: gossip carries the failure reports, and a majority of masters decides.

</details>

## Related

- [Consensus and Raft](./consensus-and-raft.md) — deciding, not just converging.
- [Failover](./failover.md) — what a system does once a failure is detected.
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
    HashiCorp. memberlist, `config.go` (`DefaultLANConfig`) and `util.go`, read
    2026-11. <https://github.com/hashicorp/memberlist/blob/master/config.go>

[^redis]:
    Redis. "Redis cluster specification."
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>
