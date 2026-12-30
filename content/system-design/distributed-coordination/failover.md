---
title: Failover
summary:
  Moving a role from a failed component to a standby means detect, decide,
  promote, and redirect. You trade fast recovery against failing over by
  mistake.
type: concept
status: reviewed
tags: [availability, failover, distributed-systems]
last-verified: 2026-12-30
terms:
  Heartbeat: "#detect"
  Split brain: "#promote-and-fence"
  Virtual IP: "#redirect"
  Active-passive: "#standbys"
  Active-active: "#standbys"
  RTO: "#rto-and-rpo"
  RPO: "#rto-and-rpo"
  Failback: "#failback"
requires:
  - ../core-concepts/replication.md
---

# Failover

## TL;DR

- _Failover_ moves a role from a failed component to a standby in four steps:
  detect, decide, promote, redirect. The downtime is their sum.
- Detection is a timeout, and a timeout cannot tell a dead node from a slow one.
  A shorter timeout recovers sooner and fails over more often by mistake.
- Promoting a standby without **fencing** the old primary risks _split brain_:
  two nodes that both act as the primary.
- _RTO_ is how long the service may be down, and _RPO_ is how much recent data
  may be lost. The four steps set the RTO, and the replication mode sets the
  RPO.
- A failover path that you never exercise does not work when you need it.

## Why it matters

A second machine does not make a service available. Something still has to do
four things:

- notice that the primary is gone
- choose to act
- turn the standby into the primary
- send the clients to it

Until all four are done, the service is down, and a healthy machine sits idle
beside it.

Each step can also fire when it should not. In GitHub's 2018 incident, the
network lost connectivity to one data center for 43 seconds. That triggered an
automated failover of database primaries to another region, and the service ran
degraded for 24 hours and 11 minutes[^github-incident]. You can read what that
did to the data under
[replication's failure modes](../core-concepts/replication.md#failure-modes).

So a design can be wrong in two directions: too slow, or too eager. None of this
is specific to databases. Any role that one component holds at a time fails over
this way. Examples are a leader, a scheduler, a
[load balancer](../networking-and-security/load-balancing.md)'s address, or a
whole region.

## How it works

### The four steps

```mermaid
sequenceDiagram
    accTitle: The four steps of a failover
    accDescr: A monitor stops receiving heartbeats from the primary and decides it has failed. It fences the primary, promotes the standby, and redirects the clients, which then send their requests to the standby.
    participant C as Clients
    participant M as Monitor
    participant P as Primary
    participant S as Standby
    P->>M: heartbeat
    Note over P: fails
    Note over M: 1 detect, 2 decide
    M->>P: fence
    M->>S: 3 promote
    M-)C: 4 redirect
    C->>S: requests
```

_Figure: The service is back only when the last arrow is drawn, and every step
before it is downtime._

The clock starts at `fails`, before the monitor has noticed anything. The order
of the next two arrows matters: `fence` comes before `3 promote`. Swap them, and
a primary that was only slow accepts writes beside the new one.

### Detect

A _heartbeat_ is a small message that a component sends at a fixed interval to
say that it is alive. If a monitor receives none for longer than a timeout, it
suspects the sender[^phi]. People often state the timeout as an interval and a
count. With health checks turned on, HAProxy by default
[probes](../operations/health-checks.md#probe-settings) a server every 2 seconds
and marks it dead after 3 consecutive failed checks[^haproxy].

Take an interval of _i_ and a count of _k_. The monitor notices a crash just
after a heartbeat _k × i_ later, and a crash just before the next one _(k − 1) ×
i_ later. Call that span the _detection window_.

The window cuts both ways. A primary may only stall, because of a network
partition, an overloaded machine, or a long pause. From outside, it looks
exactly like a dead one. The monitor never takes a stall shorter than _(k − 1) ×
i_ for a crash. It always takes a stall longer than _k × i_ for one. You cannot
tune this trade away. A short timeout detects crashes quickly and often suspects
healthy processes, and a long timeout does the reverse[^phi].

```figure
name: failover-timeline
alt:
  Two tracks on one time axis. The upper is a crash, 21 seconds of downtime in
  three blocks. The lower is a 5-second stall ending inside the detection window.
interval: 2
misses: 3
redirect: 5
stall: 5
promote: 10
guide:
  - "**The upper track** is a real crash. Its blocks, left to right, are the
    time to detect, to decide and promote, and to redirect. Together they are
    the downtime."
  - "**The lower track** is a primary that is alive but silent for the stall
    length. Its bar is hollow when the stall is ignored, filled when it can
    trigger a failover."
  - "**The outlined box** is the detection window. A crash is noticed inside it.
    A stall that ends before the window starts is ignored, and one that passes
    it is not."
  - "Lower the missed count until the downtime suits you, then lengthen the
    stall and find the longest one you still sit through."
```

_Figure: One missed beat fewer detects a crash one interval sooner. It also
takes one interval off the longest stall that the system can sit through._

The figure opens with HAProxy's numbers, a 2-second interval and 3 misses, so
the window runs from 4 to 6 seconds. The crash costs up to 6 + 10 + 5 = 21
seconds. The 5-second stall falls inside the window, so whether it triggers a
failover depends on when it began. Raise the misses to 4. The window moves to 6
to 8 seconds, the stall is always ignored, and a crash now costs up to 23.

A heartbeat proves only what it exercises. For example, a process may answer a
ping while every write fails. The monitor sees it as alive, but to its users it
is dead.

### Decide

Detection produces a suspicion. Someone has to turn it into an action.

- **A human.** A person is slow, but can tell an outage from a false alarm. A
  needless failover costs availability and possibly data, so failover between
  [regions](../reliability/multi-region.md) often starts with a person, and
  automation does the rest[^aws-dr].
- **An external monitor.** It is fast. But a single monitor that loses its link
  to the primary sees a dead primary, so monitors run in groups.
  [Redis Sentinel](../core-technologies/redis.md#replication-and-sentinel) first
  needs a configured number of Sentinels to agree that the primary is
  unreachable. Then a majority of all of them must authorize the failover, so
  the minority side of a partition never starts one[^sentinel].
- **The group itself.** The replicas vote, and the one that collects a majority
  leads, as in a MongoDB replica set[^mongo].
  [Consensus and Raft](./consensus-and-raft.md) explains why that yields at most
  one winner.

All three follow one rule: a side that cannot reach a majority must not decide.
It cannot know whether the primary is cut off or it is cut off itself. When one
of three monitors loses its network, the primary and the other two monitors go
silent together. It is one of three, so it does nothing.

### Promote and fence

_Promotion_ turns the standby into the primary. The standby finishes applying
what it received and starts to accept writes. In
[PostgreSQL](../core-technologies/postgresql.md#replication) that is one
command[^pg-failover].

The danger is the old primary. After a false failover it is still running, and
after a real one it may restart. Either way, it believes that it is the primary.
In a ticket shop, the promoted standby sells seat 14C to Omar. The old primary
wakes from its stall, and a client with an open connection buys 14C from it for
Lena. Both databases report success, and neither holds the other's sale.

Two nodes that both accept writes are called _split brain_. PostgreSQL's
documentation says that this "will lead to confusion and ultimately data
loss"[^pg-failover].

So you pair promotion with _fencing_, which means that you make sure the old
primary can no longer act. You cannot ask it to step aside, because it does not
know that something replaced it.

- **Shut it off from outside**, by cutting its power or its network. This is
  called STONITH, "shoot the other node in the head"[^pg-failover].
- **Let it stop itself.** You can configure a Redis primary to refuse writes
  when too few replicas acknowledge it within a set number of seconds. Then a
  primary on the wrong side of a partition goes quiet[^sentinel].
- **Have everyone else refuse it**, by rejecting requests that carry an old
  leadership number: a fencing token, explained in
  [Leases and Fencing](./leases-and-fencing.md).

### Redirect

Clients still hold the old primary's address. Four mechanisms move them.

| Mechanism          | How clients reach the new primary                                                                                                      | Delay it adds                         | The catch                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Virtual IP         | The new primary announces an address the clients keep using[^vrrp]                                                                     | One broadcast on the local network    | Both machines must share a network segment, and a holder that does not let go leaves two[^github-ha]                           |
| DNS                | The name's record is changed                                                                                                           | Up to the record's TTL, in each cache | Some clients cache past the TTL: certain Java setups keep an address until the process restarts[^rds]                          |
| Proxy              | Clients talk to a proxy, and its [health checks](../operations/health-checks.md#load-balancer-health-checks) or its configuration move | One health-check window or one push   | The proxy is now a role that needs its own failover                                                                            |
| Client-side lookup | The client asks a [registry](./service-discovery.md#the-registry), or the group, who the primary is                                    | The client's timeout, then one lookup | Every client library has to do it: Redis clients ask a Sentinel[^sentinel], MongoDB drivers detect the loss themselves[^mongo] |

DNS reaches anywhere, but it is as slow as its
[TTL](../core-concepts/networking-essentials.md#dns). A proxy's window is at
most about 6 seconds at HAProxy's defaults[^haproxy]. None of this moves a
connection that is already open. For that reason, GitHub's proxies close
existing connections when the primary changes, so no client has to
cooperate[^github-ha].

### Standbys

How long promotion takes depends on what the standby was doing before. In an
_active-passive_ design one site serves and the other waits[^aws-dr].

| Kind          | What exists before the failure                                                            | What promotion still has to do             |
| ------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| Cold standby  | [Backups](../reliability/backups.md#recovering-a-whole-system), and the means to redeploy | Build the environment and restore the data |
| Warm standby  | A running, smaller copy that receives the data                                            | Scale up to full load                      |
| Hot standby   | A full-size, up-to-date copy that takes no traffic                                        | Start serving                              |
| Active-active | Every site already serves                                                                 | Nothing                                    |

Cost and complexity rise down the table as recovery time falls[^aws-dr]. An
[_active-active_](../reliability/multi-region.md#active-active-regions) design
has nothing to promote, so failover shrinks to detect and redirect. In return,
the surviving sites need the capacity to absorb the lost one's traffic[^aws-dr].
And if two sites both accept writes, they need
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).
Stateless services are active-active by default. Any copy can serve, so a load
balancer's health check is the whole failover.

### RTO and RPO

The _recovery time objective_ (RTO) is the longest acceptable delay between the
interruption of service and its restoration. The _recovery point objective_
(RPO) is the longest acceptable span of recent data that may be lost[^aws-dr].

The four steps spend the RTO: detection window, plus decision, plus promotion,
plus redirect. The replication mode sets the RPO. An asynchronous standby is
missing whatever it had not yet received. A synchronous one is missing no
acknowledged write, but every write waits for it
([synchronous and asynchronous followers](../core-concepts/replication.md#synchronous-and-asynchronous-followers)).

The two are independent. The ticket shop takes 50 orders a second, and its
asynchronous standby runs 2 seconds behind. Even a failover that takes one
second loses 50 × 2 = 100 orders. The RTO asks how long buyers wait, and the RPO
asks how many of their orders vanish.

### Failback

After a failover the system runs with no spare, a "degenerate state" in
PostgreSQL's words. The old primary cannot simply rejoin. You must first rewind
it or rebuild it as a standby[^pg-failover].

_Failback_ means that you return the role to its original holder. It is then a
second failover, done on purpose, so treat it as a decision, not a reflex. In
GitHub's incident, each site held writes that the other lacked. So GitHub could
not safely fail the primaries back at once. First it had to restore the original
site from backups and bring it up to date[^github-incident].

## Trade-offs

- **Fast against false.** A shorter detection window buys recovery time, and you
  pay for it with needless failovers. When one window cannot satisfy both, do
  not try to make the needless failover impossible. Make it cheap, with fencing
  and a synchronous standby.
- **Automatic against manual.** Automation answers a real failure in seconds,
  and it answers a false alarm just as quickly. A common split is automation
  inside one site and a person's decision between regions. For example, after
  its incident GitHub set out to stop its tooling from promoting primaries
  across regions[^github-incident].
- **Not failing over at all.** A leaderless store has no primary to replace. The
  price is
  [concurrent writes that conflict](./conflict-resolution.md#when-two-copies-change-at-once)
  ([leaderless replication](../core-concepts/replication.md#leaderless-replication-and-quorums)).

## Failure modes

- **Split brain.** The old primary keeps accepting writes after the promotion.
  That leaves two histories, and no restart can merge them.
- **False failover.** A stall outlasts the detection window, and clients pay a
  full failover for a problem that would have passed.
- **A path that is never run.** Capacity, a quota, or a configuration may have
  drifted since the last test, and then the path fails at the moment of
  promotion. Only running the failover on purpose finds this earlier[^aws-dr].
- **Clients that never move.** A cached address or an open connection keeps a
  client on the old primary long after the redirect[^rds].
- **The decider is the one cut off.** A partition may isolate a monitor with a
  minority. That monitor sees everything else as dead, so it must be unable to
  act alone[^sentinel].

## In practice

- **PostgreSQL** provides promotion, but it leaves to external tools the job of
  detecting a failure and triggering the failover. Its manual advises that you
  switch roles regularly, as a test that failover works[^pg-failover].
- **MongoDB replica sets** elect among themselves. They send heartbeats every 2
  seconds and start an election once the primary has been unreachable for 10.
  The median time to a new primary should not typically exceed 12
  seconds[^mongo].
- **Amazon RDS Multi-AZ** fails over by changing the instance's DNS record, and
  failover typically takes 60–120 seconds[^rds].
- **GitHub's MySQL clusters** moved away from virtual IPs and DNS. Monitors that
  agree through Raft detect and promote, and proxies learn the new primary from
  a registry. Total outage is 10 to 13 seconds in most cases[^github-ha].

## Worked example

**The situation.** A ticket-sales service keeps its orders in one primary
database, with a standby in a second zone. The objectives are an RTO of 30
seconds and an RPO of zero, so the service may lose no acknowledged order. These
are the givens of the exercise, not measurements of a real system:

- A drill measured 2 seconds for three monitors to agree and 8 seconds to
  promote.
- Over 90 days the monitors logged 12 stalls on their path to the primary. They
  lasted 1, 1, 2, 2, 3, 3, 4, 5, 7, 9, 13, and 31 seconds.
- During those stalls, clients could still reach the primary.

**Step 1 — Choose the redirect first.** DNS with a 60-second TTL could take 60
seconds by itself, twice the budget. A virtual IP cannot cross zones that are
separate network segments. A proxy that watches a registry of the current
primary redirects in 3 seconds (a given). The fixed steps cost 2 + 8 + 3 = 13
seconds, which leaves 17 for detection.

**Step 2 — Size the detection window.** With a heartbeat every 2 seconds, the
largest count whose window fits in 17 seconds is 8. The monitors then notice a
crash 14 to 16 seconds after it happens, and the worst-case downtime is 16 +
13 = 29 seconds.

**Step 3 — Count the false failovers.** Replay the logged stalls against each
count.

```chart
type: bar
title: Logged stalls that can trigger a needless failover
subtitle: Of 12 stalls in 90 days. Labels give the worst-case downtime after a crash; the objective is 30 s
labels: ["3 misses, 19 s", "5 misses, 23 s", "8 misses, 29 s", "9 misses, 31 s", "17 misses, 47 s"]
series:
  - name: Stalls that can trigger a failover
    values: [5, 3, 1, 1, 0]
source: Computed by `scripts/experiments/failover.ts` (heartbeat every 2 s).
```

_Figure: Eight misses is the last setting inside the 30-second objective, and it
still fails over on the 31-second stall. To wait that stall out, you need 17
misses and 47 seconds._

No setting meets both goals. Take 8 misses and accept about one needless
failover in 90 days. The figure under [Detect](#detect), set to a 2-second
interval, 8 misses, and a 3-second redirect, shows the same 29 seconds.

**Step 4 — Make the needless failover harmless.** During the 31-second stall the
old primary is alive and reachable. So it fences itself: when it hears nothing
from a majority of the monitors for 10 seconds, it stops accepting writes. That
happens before the 14 seconds that the monitors need to act. A needless failover
then refuses writes from second 10 to second 29 at the latest. That is 19
seconds, with no split brain.

**Step 5 — Set the RPO with the replication mode.** The standby is synchronous.
The primary acknowledges an order only after the standby has it, so the promoted
standby holds every acknowledged order. The price is a round trip to the other
zone on each commit. Also, writes stall if the standby is the one that fails.

**Step 6 — Rehearse it.** Switch roles every month in a quiet hour and time each
step against 2, 8, and 3 seconds. In AWS's words, "the only error recovery that
works is the path you test frequently"[^aws-dr].

**The result.** A crash costs at most 29 seconds and no acknowledged order.
About once per 90 days, a needless failover costs at most 19 seconds of refused
writes.

The design leaves two problems. First, the self-fencing has false alarms of its
own. The 13-second stall is too short to cause a failover, but it still makes
the primary refuse writes for at least 3 seconds. Second, failover does nothing
for a fault that both zones share, such as corrupted data that replication
copies faithfully. That needs backups[^aws-dr].

## In an interview

**Bring it up when** one component holds a role in the design, such as a primary
database, a leader, or a scheduler. The question then is what happens when it
dies.

**Say it in one breath:** "A standby in another zone takes over. Heartbeats go
out every couple of seconds. After a few misses, a majority of monitors declares
the primary dead, fences it, and promotes the standby. Clients go through a
proxy, so the redirect takes seconds and not a DNS TTL. That is well under a
minute of downtime, and with a synchronous standby no acknowledged write is
lost."

**Then name the cost you are accepting.** A short timeout fails over on stalls,
a synchronous standby slows every write, and you pay for a standby that sits
idle.

**Expect these follow-ups:**

- How do you know the primary is dead and not slow, and what if you are wrong?
- What stops the old primary from accepting writes after the promotion?
- How do clients find the new primary, and how long does that take?
- When was this failover last run on purpose?

## Self-check

<details>
<summary>A monitor probes every 5 seconds and declares failure after 3 misses. How long after a crash does it react, and which stalls are safe?</summary>

Between 10 and 15 seconds, depending on where between two heartbeats the crash
falls. A stall of up to 10 seconds is safe, and one of 15 or more never is.

</details>

<details>
<summary>Why must the decision to fail over come from a majority, and not from any monitor that sees the primary as down?</summary>

A single monitor cannot tell "the primary is dead" from "I am cut off". If a
minority could act, each side of a partition would promote its own primary. Only
one side can hold a majority, so only one side may act.

</details>

<details>
<summary>A team halves its DNS TTL from 60 to 30 seconds to speed up failover. What is still slow?</summary>

The change does not touch detection, the decision, or promotion. And clients
that cache an address past its TTL, or hold an open connection, stay on the old
primary.

</details>

<details>
<summary>The standby was promoted cleanly, yet the data diverged. What was missing?</summary>

Fencing. The old primary was stalled or partitioned, not dead, and it kept
taking writes. Promotion creates the new primary, but only fencing removes the
old one.

</details>

## Related

- [Replication](../core-concepts/replication.md#failover) — what a failover does
  to the data, and the modes that set the RPO.
- [Consensus and Raft](./consensus-and-raft.md) — how a group elects exactly one
  leader without an outside monitor.
- [Leases and Fencing](./leases-and-fencing.md) — how to keep a replaced primary
  from acting.
- [Gossip Protocols](./gossip-protocols.md) — failure detection that a large
  cluster shares, so that one monitor does not hold it.
- [Health Checks](../operations/health-checks.md) — what a probe should test, so
  that detection sees the failures users see.

## Sources

[^phi]:
    Hayashibara, Défago, Yared, Katayama. "The φ Accrual Failure Detector."
    Research Report IS-RR-2004-010, Japan Advanced Institute of Science and
    Technology, 2004. <http://hdl.handle.net/10119/4784>

[^haproxy]:
    HAProxy. "Configuration Manual", version 3.2, server options `inter` and
    `fall`. <https://docs.haproxy.org/3.2/configuration.html>

[^vrrp]:
    Lindem, Dogra. "Virtual Router Redundancy Protocol (VRRP) Version 3 for IPv4
    and IPv6." RFC 9568, IETF, 2024. <https://www.rfc-editor.org/rfc/rfc9568>

[^pg-failover]:
    PostgreSQL Global Development Group. "Failover." PostgreSQL 18
    Documentation, section 26.3.
    <https://www.postgresql.org/docs/18/warm-standby-failover.html>

[^sentinel]:
    Redis. "High availability with Redis Sentinel." Redis documentation.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/>

[^mongo]:
    MongoDB. "Replica Set Elections." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/core/replica-set-elections/>

[^rds]:
    Amazon Web Services. "Failing over a Multi-AZ DB instance for Amazon RDS."
    Amazon RDS User Guide.
    <https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html>

[^aws-dr]:
    Amazon Web Services. "Disaster Recovery of Workloads on AWS: Recovery in the
    Cloud." AWS Whitepaper, 2021.
    <https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-workloads-on-aws.html>

[^github-ha]:
    Noach. "MySQL High Availability at GitHub." The GitHub Blog, 2018.
    <https://blog.github.com/engineering/infrastructure/mysql-high-availability-at-github/>

[^github-incident]:
    Warner. "October 21 post-incident analysis." The GitHub Blog, 2018.
    <https://blog.github.com/news-insights/company-news/oct21-post-incident-analysis/>
