---
title: Failover
summary:
  Moving a role from a failed component to a standby — detect, decide, promote,
  redirect — and the trade between recovering fast and failing over by mistake.
type: concept
status: draft
tags: [availability, failover, distributed-systems]
last-verified: 2026-11-19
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
- _RTO_ is how long the service may be down, _RPO_ how much recent data may be
  lost. The four steps set the first; the replication mode sets the second.
- A failover path that is never exercised does not work when it is needed.

## Why it matters

A second machine does not make a service available. Something still has to
notice that the primary is gone, choose to act, turn the standby into the
primary, and send the clients to it. Until all four are done the service is
down, with a healthy machine idle beside it.

Each step can also fire when it should not. In GitHub's 2018 incident, 43
seconds of lost connectivity to one data center triggered an automated failover
of database primaries to another region, and the service ran degraded for 24
hours and 11 minutes[^github-incident]. What that did to the data is told under
[replication's failure modes](../core-concepts/replication.md#failure-modes).

So a design can be wrong in two directions: too slow, or too eager. And none of
it is specific to databases: any role one component holds at a time — a leader,
a scheduler, a [load balancer](../networking-and-security/load-balancing.md)'s
address, a whole region — fails over this way.

## How it works

### The four steps

```mermaid
sequenceDiagram
    accTitle: The four steps of a failover
    accDescr: A monitor stops receiving heartbeats from the primary, decides it has failed, fences it, promotes the standby, and redirects the clients, which then send their requests to the standby.
    participant C as Clients
    participant M as Monitor
    participant P as Primary
    participant S as Standby
    P->>M: heartbeat
    Note over P: fails
    Note over M: 1 detect, 2 decide
    M-xP: fence
    M->>S: 3 promote
    M-)C: 4 redirect
    C->>S: requests
```

_Figure: The service is back only when the last arrow is drawn; every step
before it is downtime._

### Detect

A _heartbeat_ is a small message a component sends at a fixed interval to say it
is alive. A monitor that receives none for longer than a timeout suspects the
sender[^phi]. The timeout is often stated as an interval and a count: HAProxy
[probes](../operations/health-checks.md#probe-settings) a server every 2 seconds
and marks it dead after 3 consecutive failed checks, by default[^haproxy].

With an interval of _i_ and a count of _k_, a crash just after a heartbeat is
noticed _k × i_ later, and a crash just before the next one _(k − 1) × i_ later.
Call that span the _detection window_.

The window cuts both ways. A primary that only stalls — a network partition, an
overloaded machine, a long pause — looks from outside exactly like a dead one. A
stall shorter than _(k − 1) × i_ is never taken for a crash; one longer than _k
× i_ always is. The trade cannot be tuned away: a short timeout detects crashes
quickly and suspects healthy processes often, a long one the reverse[^phi].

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
    time to detect, to decide and promote, and to redirect: the downtime."
  - "**The lower track** is a primary that is alive but silent for the stall
    length. Its bar is hollow when the stall is ignored, filled when it can
    trigger a failover."
  - "**The outlined box** is the detection window. A crash is noticed inside
    it; a stall that ends before it is ignored, one that passes it is not."
  - "Lower the missed count until the downtime suits you, then lengthen the
    stall and find the longest one you still sit through."
```

_Figure: Every second taken out of the detection window is taken out of the
longest stall the system can sit through._

A heartbeat proves only what it exercises: a process that answers a ping while
every write fails is alive to the monitor and dead to its users.

### Decide

Detection produces a suspicion. Someone has to turn it into an action.

- **A human.** Slow, but able to tell an outage from a false alarm. Because a
  needless failover costs availability and possibly data, failover between
  regions is often started by a person, with the rest automated[^aws-dr].
- **An external monitor.** Fast, but one monitor cut off from the primary sees a
  dead primary, so monitors run in groups.
  [Redis Sentinel](../core-technologies/redis.md#replication-and-sentinel) needs
  a configured number of Sentinels to agree that the primary is unreachable,
  then a majority of all of them to authorize the failover, so the minority side
  of a partition never starts one[^sentinel].
- **The group itself.** The replicas vote, and the one that collects a majority
  leads, as in a MongoDB replica set[^mongo].
  [Consensus and Raft](./consensus-and-raft.md) explains why that yields at most
  one winner.

The rule under all three: a side that cannot reach a majority must not decide,
because it cannot know whether the primary is cut off or it is.

### Promote and fence

_Promotion_ turns the standby into the primary: it finishes applying what it has
received and starts accepting writes. In
[PostgreSQL](../core-technologies/postgresql.md#replication) that is one
command[^pg-failover].

The danger is the old primary. After a false failover it is still running; after
a real one it may restart. Either way it believes it is the primary. Two nodes
now accept writes — _split brain_ — which PostgreSQL's documentation says "will
lead to confusion and ultimately data loss"[^pg-failover].

So promotion is paired with _fencing_: making sure the old primary can no longer
act. It cannot be asked to step aside, because it does not know it was replaced.

- **Shut it off from outside**, by cutting its power or its network: STONITH,
  "shoot the other node in the head"[^pg-failover].
- **Let it stop itself.** A Redis primary can be set to refuse writes when too
  few replicas have acknowledged it within a set number of seconds, so a primary
  on the wrong side of a partition goes quiet[^sentinel].
- **Have everyone else refuse it**, by rejecting requests that carry an old
  leadership number: a fencing token, explained in
  [Leases and Fencing](./leases-and-fencing.md).

### Redirect

Clients still hold the old primary's address. Four mechanisms move them.

| Mechanism          | How clients reach the new primary                                                                                                  | Delay it adds                         | The catch                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Virtual IP         | The new primary announces an address the clients keep using[^vrrp]                                                                 | One broadcast on the local network    | Both machines must share a network segment; a holder that does not let go leaves two[^github-ha]                               |
| DNS                | The name's record is changed                                                                                                       | Up to the record's TTL, in each cache | Some clients cache past the TTL: certain Java setups keep an address until the process restarts[^rds]                          |
| Proxy              | Clients talk to a proxy; its [health checks](../operations/health-checks.md#load-balancer-health-checks) or its configuration move | One health-check window or one push   | The proxy is now a role that needs its own failover                                                                            |
| Client-side lookup | The client asks a registry, or the group, who the primary is                                                                       | The client's timeout, then one lookup | Every client library has to do it: Redis clients ask a Sentinel[^sentinel], MongoDB drivers detect the loss themselves[^mongo] |

DNS reaches anywhere and is as slow as its
[TTL](../core-concepts/networking-essentials.md#dns). A proxy's window is about
6 seconds at HAProxy's defaults[^haproxy]. None of this moves a connection that
is already open; GitHub's proxies close existing connections when the primary
changes, so no client has to cooperate[^github-ha].

### Standbys

How long promotion takes depends on what the standby was doing before. In an
_active-passive_ design one site serves and the other waits[^aws-dr].

| Kind          | What exists before the failure                     | What promotion still has to do             |
| ------------- | -------------------------------------------------- | ------------------------------------------ |
| Cold standby  | Backups, and the means to redeploy                 | Build the environment and restore the data |
| Warm standby  | A running, smaller copy that receives the data     | Scale up to full load                      |
| Hot standby   | A full-size, up-to-date copy that takes no traffic | Start serving                              |
| Active-active | Every site already serves                          | Nothing                                    |

Cost and complexity rise down the table as recovery time falls[^aws-dr]. An
_active-active_ design has nothing to promote, so failover shrinks to detect and
redirect; in return the surviving sites need the capacity to absorb the lost
one's traffic[^aws-dr], and sites that both accept writes need
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).
Stateless services are active-active by default: any copy can serve, so a load
balancer's health check is the whole failover.

### RTO and RPO

The _recovery time objective_ (RTO) is the longest acceptable delay between the
interruption of service and its restoration. The _recovery point objective_
(RPO) is the longest acceptable span of recent data that may be lost[^aws-dr].

The four steps spend the RTO: detection window, plus decision, plus promotion,
plus redirect. The replication mode sets the RPO: an asynchronous standby is
missing whatever it had not yet received; a synchronous one is missing no
acknowledged write, and every write waits for it
([synchronous and asynchronous followers](../core-concepts/replication.md#synchronous-and-asynchronous-followers)).

### Failback

After a failover the system runs with no spare: a "degenerate state", in
PostgreSQL's words. The old primary cannot simply rejoin; it is rewound or
rebuilt as a standby first[^pg-failover].

_Failback_ — returning the role to its original holder — is then a second
failover, done on purpose, and a decision, not a reflex. In GitHub's incident
both sites held writes the other lacked, so the primaries could not safely be
failed back until the original site had been restored from backups and brought
up to date[^github-incident].

## Trade-offs

- **Fast against false.** The detection window buys recovery time and is paid
  for in needless failovers. When it cannot satisfy both, make the needless
  failover cheap — fencing, a synchronous standby — not impossible.
- **Automatic against manual.** Automation answers a real failure in seconds and
  a false alarm just as quickly. A common split is automatic inside one site and
  a person's decision between regions; after its incident GitHub set out to stop
  its tooling from promoting primaries across regions[^github-incident].
- **Not failing over at all.** A leaderless store has no primary to replace; the
  price is concurrent writes that conflict
  ([leaderless replication](../core-concepts/replication.md#leaderless-replication-and-quorums)).

## Failure modes

- **False failover.** A stall outlasts the detection window, and clients pay a
  full failover for a problem that would have passed.
- **Split brain.** The old primary keeps accepting writes after the promotion.
- **A path that is never run.** Capacity that was enough at the last test, or a
  quota or a configuration that has drifted since, fails at the moment of
  promotion. Only running the failover on purpose finds it earlier[^aws-dr].
- **Clients that never move.** A cached address or an open connection keeps a
  client on the old primary long after the redirect[^rds].
- **The decider is the one cut off.** A monitor isolated with a minority sees
  everything else as dead, and must be unable to act alone[^sentinel].

## In practice

- **PostgreSQL** provides promotion, but not the software that detects a failure
  and triggers the failover; that is left to external tools. Its manual advises
  switching roles regularly, as a test that failover works[^pg-failover].
- **MongoDB replica sets** elect among themselves: heartbeats every 2 seconds,
  an election once the primary has been unreachable for 10, and a median time to
  a new primary that should not typically exceed 12 seconds[^mongo].
- **Amazon RDS Multi-AZ** fails over by changing the instance's DNS record;
  failover typically takes 60–120 seconds[^rds].
- **GitHub's MySQL clusters** moved away from virtual IPs and DNS: monitors that
  agree through Raft detect and promote, and proxies learn the new primary from
  a registry. Total outage is 10 to 13 seconds in most cases[^github-ha].

## Worked example

**The situation.** A ticket-sales service keeps its orders in one primary
database, with a standby in a second zone. The objectives are an RTO of 30
seconds and an RPO of zero: no acknowledged order may be lost. A drill measured
2 seconds for three monitors to agree and 8 seconds to promote. Over 90 days the
monitors logged 12 stalls on their path to the primary, lasting 1, 1, 2, 2, 3,
3, 4, 5, 7, 9, 13, and 31 seconds, during which clients could still reach it.
All of these are givens of the exercise, not measurements of a real system.

**Step 1 — Choose the redirect first.** DNS with a 60-second TTL could take 60
seconds by itself, twice the budget. A virtual IP cannot cross zones that are
separate network segments. A proxy that watches a registry of the current
primary redirects in 3 seconds (a given). The fixed steps cost 2 + 8 + 3 = 13
seconds, which leaves 17 for detection.

**Step 2 — Size the detection window.** With a heartbeat every 2 seconds, the
largest count whose window fits in 17 seconds is 8: a crash is noticed 14 to 16
seconds after it happens, and the worst-case downtime is 16 + 13 = 29 seconds.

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
source: Computed by `scripts/experiments/failover.mjs` (heartbeat every 2 s).
```

_Figure: Eight misses is the last setting inside the 30-second objective, and it
still fails over on the 31-second stall; waiting that stall out takes 17 misses
and 47 seconds._

No setting meets both goals. Take 8 misses and accept about one needless
failover in 90 days. The figure under [Detect](#detect), set to a 2-second
interval, 8 misses, and a 3-second redirect, shows the same 29 seconds.

**Step 4 — Make the needless failover harmless.** During the 31-second stall the
old primary is alive and reachable. So it fences itself: it stops accepting
writes once it has not heard from a majority of the monitors for 10 seconds,
before the 14 the monitors need to act. A needless failover then refuses writes
from second 10 to second 29 at the latest: 19 seconds, and no split brain.

**Step 5 — Set the RPO with the replication mode.** The standby is synchronous:
an order is acknowledged only after the standby has it, so the promoted standby
holds every acknowledged order. The price is a round trip to the other zone on
each commit, and writes that stall if the standby is the one that fails.

**Step 6 — Rehearse it.** Switch roles every month in a quiet hour and time each
step against 2, 8, and 3 seconds. In AWS's words, "the only error recovery that
works is the path you test frequently"[^aws-dr].

**The result.** A crash costs at most 29 seconds and no acknowledged order, and
about one needless failover per 90 days costs at most 19 seconds of refused
writes.

What this did not solve: the self-fencing has false alarms of its own — the
13-second stall, too short to cause a failover, still makes the primary refuse
writes for 3 seconds. And failover does nothing for a fault both zones share,
such as corrupted data faithfully replicated; that needs backups[^aws-dr].

## In an interview

**Bring it up when** the design has a role held by one component — a primary
database, a leader, a scheduler — and the question is what happens when it dies.

**Say it in one breath:** "A standby in another zone takes over. Heartbeats
every couple of seconds; a majority of monitors declares the primary dead after
a few misses, fences it, and promotes the standby; clients go through a proxy,
so the redirect takes seconds and not a DNS TTL. That is well under a minute of
downtime, and with a synchronous standby no acknowledged write is lost."

**Then name the cost you are accepting:** a short timeout fails over on stalls,
a synchronous standby slows every write, and the standby is paid for and idle.

**Expect these follow-ups:**

- How do you know the primary is dead and not slow, and what if you are wrong?
- What stops the old primary from accepting writes after the promotion?
- How do clients find the new primary, and how long does that take?
- When was this failover last run on purpose?

## Self-check

<details>
<summary>A monitor probes every 5 seconds and declares failure after 3 misses. How long after a crash does it react, and which stalls are safe?</summary>

Between 10 and 15 seconds, depending on where between two heartbeats the crash
falls. A stall of up to 10 seconds is safe; one of 15 or more never is.

</details>

<details>
<summary>Why must the decision to fail over come from a majority, and not from any monitor that sees the primary as down?</summary>

A single monitor cannot tell "the primary is dead" from "I am cut off". If a
minority could act, each side of a partition would promote its own primary; only
one side can hold a majority.

</details>

<details>
<summary>A team halves its DNS TTL from 60 to 30 seconds to speed up failover. What is still slow?</summary>

Detection, the decision, and promotion are untouched. And clients that cache an
address past its TTL, or hold an open connection, stay on the old primary.

</details>

<details>
<summary>The standby was promoted cleanly, yet the data diverged. What was missing?</summary>

Fencing. The old primary was stalled or partitioned, not dead, and kept taking
writes. Promotion creates the new primary; only fencing removes the old one.

</details>

## Related

- [Replication](../core-concepts/replication.md#failover) — what a failover does
  to the data, and the modes that set the RPO.
- [Consensus and Raft](./consensus-and-raft.md) — how a group elects exactly one
  leader without an outside monitor.
- [Leases and Fencing](./leases-and-fencing.md) — how a replaced primary is kept
  from acting.
- [Gossip Protocols](./gossip-protocols.md) — failure detection spread across a
  large cluster instead of held by one monitor.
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
    <https://github.blog/engineering/infrastructure/mysql-high-availability-at-github/>

[^github-incident]:
    Warner. "October 21 post-incident analysis." The GitHub Blog, 2018.
    <https://github.blog/news-insights/company-news/oct21-post-incident-analysis/>
