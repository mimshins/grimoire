---
title: Multi-Region Architecture
summary:
  Running a system in several regions puts it nearer to users, lets it outlive a
  regional outage, or obeys the law. You pay in latency, money, or conflicts.
type: concept
status: reviewed
tags: [distributed-systems, availability, latency, replication]
last-verified: 2026-12-30
aliases: [multi-region, geo-distribution]
terms:
  Home region: "#home-regions"
  Data residency: "#data-residency"
requires:
  - ../core-concepts/replication.md
  - ../distributed-coordination/failover.md
---

# Multi-Region Architecture

## TL;DR

- Leave one region for distance, for the loss of a whole region, or for law.
  Without one of these, several zones in one region are enough.
- With far-apart copies, either a write waits a round trip or you risk losing
  recent writes.
- **Active-passive** keeps one region writing. **Home regions** give each tenant
  one writing region. **Active-active** lets every region write and must resolve
  conflicts.
- To survive the loss of one of _N_ equal regions, provision _N_ / (_N_ − 1) of
  peak: 200% for two, 150% for three.
- Regions fail together through what spans them: a configuration push, a control
  plane, a dependency.

## Why it matters

A _region_ is a group of data centers in one geographic area. It is split into
_zones_ that are built to fail independently. AWS places its zones up to about
100 km apart, close enough for synchronous replication with single-digit
millisecond latency[^az]. Several zones already survive a building losing power,
but there are three things they cannot do:

- **Shorten distance.** A round trip across an ocean is about
  [150 ms](../core-concepts/numbers-to-know.md#the-latency-ladder), 300 times
  one inside a data center. A request pays it for
  [every round trip](../core-concepts/networking-essentials.md#why-it-matters)
  it needs. A faster server does not remove that time, but a nearer one does.
- **Survive the region.** A disaster, or a fault in a regional service, can take
  every zone at once[^dr].
- **Obey the law.** Rules on
  [personal data](../security/personal-data.md#what-counts-as-personal) can
  require records to stay in one area: [data residency](#data-residency).

The price is that data now lives far apart, so every write waits for distance,
or copies sometimes disagree. You also pay for duplicate infrastructure.

## How it works

Read the designs as answers to one question: **which regions may accept a write
to a given record, and when is it acknowledged?**

```figure
name: region-failure
alt:
  Three regions A, B, and C with a choice of replication mode and user location.
  With one primary in A and the user near C, a write waits 80 milliseconds. No
  writes are missing, and the survivors carry 100 percent of peak.
mode: standby
user: C
guide:
  - "**Mode** picks which regions may write. Round trips are fixed givens: A to B
    70 ms, A to C 80 ms, B to C 150 ms."
  - "**Each box** states the region's role and how much of peak it serves. A
    solid thick border marks the region that takes this user's write. A dashed
    border marks a failed one."
  - "**The four values below** start with the write's wait on other regions.
    Next are the acknowledged writes that the survivors do not have (100 a
    second from each region's users, 1 s of lag). The last two are the load the
    survivors can carry at once, and whether two regions can change one record."
  - "Try this: choose the synchronous quorum, then fail A with the user near C,
    and compare the wait with any asynchronous mode. Then fail B as well."
```

_Figure: No mode gives both local writes and no loss. With local writes, you
lose data when you lose the region. To lose none, every write must wait on a
second region._

The figure opens with a user near C whose write travels 80 ms to the primary in
A. Fail A, and B takes over with room for only 20% of peak. All three regions
wrote through A, so 300 acknowledged writes are missing. Now reset, choose the
synchronous quorum, and fail A again. No write is missing. But the new leader is
B, so the same user waits 150 ms to reach it and 150 ms more for its majority.

### Active-passive regions

One region takes the traffic and another waits. This is the
[active-passive](../distributed-coordination/failover.md#standbys) arrangement
at the size of a region. The variants differ in how much already runs in the
second region. That decides how much
[recovery time and lost data](../distributed-coordination/failover.md#rto-and-rpo)
remain. AWS names the variants as follows[^dr].

| Variant              | Running in the second region                   | To recover                                                    |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| Backup and restore   | Nothing, only copies of the backups            | Deploy the infrastructure and code, then restore the data     |
| Pilot light          | Data replication, with application servers off | Switch servers on and scale out. It cannot serve before that. |
| Warm standby         | A complete but smaller copy that can serve now | Redirect, then scale up                                       |
| Hot standby (static) | A full-size copy that takes no traffic         | Redirect. No capacity has to be created during the emergency. |

Replication to the standby is usually asynchronous, so a failover misses the
last writes. It also copies mistakes, so every variant still needs
[point-in-time backups](./backups.md#full-incremental-and-the-log). A false
alarm costs downtime and data. So teams often leave the decision to fail over to
a person and script the steps behind one action[^dr].

### Active-active regions

In an [active-active](../distributed-coordination/failover.md#standbys) design
every region serves traffic. That is easy for stateless services, so the
question is the data. If every region may also write any record, you have
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication).
Writes are fast everywhere, but two regions can accept different writes to one
record. Priya in Frankfurt sets her company's seat limit to 50. In the same
second, Tom in Virginia sets it to 80. Each nearby region says `ok`, and neither
has heard of the other change. A DynamoDB global table in its default mode
settles such conflicts by
[last writer wins](../distributed-coordination/conflict-resolution.md#last-writer-wins)[^ddb],
so one write silently disappears. If Tom's wins, no error tells Priya that her
50 is gone. Netflix's 2013 active-active design kept services stateless, forbade
cross-region calls on the user's request path, and replicated data
asynchronously with Cassandra[^netflix-aa].

Three ways avoid conflicts, or make them harmless:

- Give each record one writing region: [home regions](#home-regions).
- Use data that merges, such as
  [convergent types](../concurrency-and-transactions/atomic-operations.md#commutative-operations-across-replicas).
- Agree before acknowledging: **synchronous cross-region consensus**.

**Synchronous consensus** treats the regions as voters in one
[Raft-style group](../distributed-coordination/consensus-and-raft.md). The group
acknowledges a write once a majority stores it, so losing a minority of regions
loses nothing. It needs three voting locations, because with two, losing either
one leaves no majority. The cost follows from the path:

- A writer next to the leader waits one round trip to the **nearest** other
  voter. CockroachDB documents that surviving a region failure raises write
  latency by at least that round trip[^crdb].
- A writer elsewhere first travels to the leader, then waits for that majority.

In the figure's givens, a user near A waits 70 ms in total. A user near C waits
80 + 70 = 150 ms in total. Across oceans, with 150 ms per trip, a distant writer
pays about 300 ms for one write, before any second write in the same request.
DynamoDB offers this as a strong mode over exactly three regions, with zero data
loss and more write latency[^ddb].

### Home regions

A _home region_ is the one region that accepts writes for a given user or
tenant. All regions are active, but each record has one writer, so conflicts
cannot happen. A local replica that lags can serve reads.

Give Priya and Tom's company its home in Frankfurt. Priya's change stays local.
Tom's crosses the ocean, and Frankfurt puts the two in order. The later one
still replaces the earlier one, but no region has to pick a winner afterward.
Fresh reads are not part of the promise. If Tom reloads from the replica in
Virginia, he may see the old limit for a moment.

```mermaid
flowchart TD
    accTitle: Routing a write to a home region
    accDescr: A user reaches the nearest region, which looks up the user's home in a directory. If this region is the home, it writes locally. Otherwise it forwards the write to the home region, which replicates asynchronously to the others.
    U["User"] --> E["Nearest region"]
    E --> D{"Is this the home?"}
    D -->|"yes"| W["Write at home"]
    D -->|"no"| F["Forward to home"]
    F --> W
    W -.->|"asynchronous"| R["Other regions"]
```

_Figure: Only a write that arrives away from its home pays for distance._

Facebook's TAO, a store for its social graph, assigns a master region to each
shard. The local region answers reads. It forwards a write to the region that
holds that shard's master, and replicas elsewhere receive the write
asynchronously[^tao]. Choose the unit like a
[shard key](../core-concepts/sharding.md#choosing-a-shard-key), such as the
tenant, so a transaction stays in one home. Data everyone shares, such as unique
usernames, needs one owner or consensus.

**Moving a home** changes the writer, so it is a small planned failover. Do it
in this order:

- Stop writes at the old home.
- Wait until the new home has every write.
- Record the new home under a higher version number.
- Resume.

Some regions can still hold the old entry, so they must be
[refused by their old number](../distributed-coordination/leases-and-fencing.md),
or both homes will write. Say the company moves from Frankfurt, version 7, to
Dublin, version 8. Virginia still caches version 7, and forwards Tom's next
change to Frankfurt with that number. Frankfurt knows version 8, so it refuses.

An _unplanned_ move, when the home region is down, cannot wait. It either
accepts the loss of the unreplicated writes or blocks writes until the region
returns. TAO switches a shard's master automatically when a database fails, and
it reports writes that fail during the switch as failed[^tao].

### Data residency

_Data residency_ is a requirement that data be stored, and sometimes processed,
only in a given area. Law may speak of _transfers_ instead. The EU's GDPR allows
personal data to go to a third country only under stated conditions, such as an
adequacy decision or appropriate safeguards[^gdpr]. Whether data must stay put
is a question for a lawyer. If it must, the design changes:

- Home each user inside the permitted area, and replicate only within it. The
  standby for an EU region is another EU region.
- Follow the data: backups, logs, search indexes, caches, and analytics copies
  are all places a record ends up.
- Keep the global directory free of personal data, since every region holds it:
  an opaque tenant ID and its home.

CockroachDB, for one, can keep all replicas of rows homed in a set of regions
inside that set[^crdb].

### Routing users to a region

A user has to reach some region before anything else happens. Two tools do this.
[Global server load balancing](../networking-and-security/load-balancing.md#global-server-load-balancing)
answers DNS lookups with a region that it chooses by location and health.
[Anycast](../networking-and-security/cdn.md#reaching-an-edge) announces one
address from many places and lets the network pick. DNS changes reach users only
as cached answers expire, and Netflix measured about five minutes for most
devices to move[^nimble]. Netflix also used its own edge proxies to tunnel
traffic to healthy regions while DNS caught up[^nimble].

Routing picks the _entry_ region, and the home directory picks the _writing_
one. Keep them separate, so that steering traffic never moves ownership of data.

### Capacity for a lost region

With _N_ equal regions serving a peak load _P_, losing one leaves _N_ − 1 to
carry all of it. Each must therefore be able to serve _P_ / (_N_ − 1), and the
total provisioned is _N_ · _P_ / (_N_ − 1).

| Regions | Each region's capacity | Total provisioned | Normal utilization |
| ------- | ---------------------- | ----------------- | ------------------ |
| 2       | 100% of peak           | 200%              | 50%                |
| 3       | 50% of peak            | 150%              | 67%                |
| 4       | 33% of peak            | 133%              | 75%                |

More regions make the spare cheaper, but they add replication and operations.
The same arithmetic gives Amazon's 50% overprovisioning across three
zones[^static]. This is _static stability_. The survivors already hold the
capacity, so recovery asks nothing of a provisioning system that may itself be
impaired[^static]. Count the data tier and quotas too. Also expect cold caches
for the newcomers, which is a [thundering herd](./thundering-herd.md).

### Shared fate

Independent regions share more than the diagram shows.

- **Configuration that replicates globally.** In June 2025 a Google Cloud policy
  change with blank fields replicated worldwide within seconds. It drove a
  quota-checking service into a crash loop in every region. Google rolled the
  code out region by region, but the failing path ran only once that data
  arrived[^gcp]. Roll data and flags out in stages too, not only binaries.
- **Control planes.** Several AWS global services, IAM and Route 53 among them,
  have their control plane in one region and their data planes spread out[^fib].
  A recovery step that creates or changes a resource depends on a control plane.
  Prefer a health-check switch in the data plane to editing records during an
  emergency[^dr].
- **Dependencies.** A service in region B that calls one in region A is not
  independent of A, whatever its own replicas do.

### Testing evacuation

_Evacuating_ a region means moving its traffic and its writers elsewhere on
purpose. Order matters. Facebook's Maelstrom encodes dependencies between
services, watches health while it drains, and runs weekly drain tests against
whole data centers[^maelstrom]. Netflix exercised region evacuation with Chaos
Kong drills[^netflix-aa]. It cut a failover from about 50 minutes to 8, largely
by keeping pre-started instances out of the traffic path[^nimble].

## Trade-offs

The recovery times from backup and restore to active-active are AWS's rough
classes[^dr]. Data loss and write latency follow from where the system
acknowledges a write.

| Design                    | RTO                   | RPO          | Write latency                    | Cost                         |
| ------------------------- | --------------------- | ------------ | -------------------------------- | ---------------------------- |
| Several zones, one region | Cannot survive region | Backups only | Single-digit ms                  | Baseline                     |
| Backup and restore        | Hours                 | Hours        | Local                            | Lowest: storage for backups  |
| Pilot light               | Tens of minutes       | Low (lag)    | Local, plus distance to primary  | Data tier twice              |
| Warm standby              | Minutes               | Low (lag)    | Local, plus distance to primary  | Data tier and a small copy   |
| Active-active             | Near zero             | The lag      | Local                            | Full capacity, most work     |
| Home regions              | Minutes, for one home | The lag      | Local at home, else a round trip | Full capacity, most work     |
| Synchronous quorum        | A leader election     | Zero         | Plus round trips to a majority   | Three locations, slow writes |

The RPO of an asynchronous design is the lag at the moment of failure, not a
setting. DynamoDB's is typically a second or less, and can increase[^ddb].

If one region is not enough, choose by what a lost second of writes costs. Where
the business can accept it, use home regions. Then only the tenants of the lost
region wait for a failover. Use a warm standby if minutes of downtime for
everyone are also acceptable. Pay for the quorum only for records that must
never disappear, such as billing.

> [!IMPORTANT]
> **One region with several zones is enough** when all of these hold:
>
> - Your users are close to it or tolerate the distance.
> - No law requires otherwise.
> - The business can accept a rare outage of hours while the region recovers.
> - You copy backups to another region.
>
> A standby you do not rehearse is worse than honest backups.

## Failure modes

- **Split brain between regions.** A link drops, each side thinks the other
  died, and both accept writes. Let a majority or a person decide, and
  [fence](../distributed-coordination/failover.md#promote-and-fence) the loser.
- **Failover into a slower shape.** Moving only the primary across a country
  gives every write from the old application servers a long round trip. Move
  them together.
- **A cascade from evacuation.** Survivors sized for normal load receive the
  lost region's traffic and fail in turn. Shed load and move traffic in steps.
- **Drifted standby.** The passive region runs old code, lacks a secret, or has
  a lower quota. Deploy to it as you deploy to the active one.

## Worked example

**The situation.** A document-editing product for companies has customers in the
United States and the European Union. Peak load is 6,300 requests a second from
US tenants and 2,700 from EU tenants. EU contracts require their data to stay in
the EU. The objectives are an RTO of 5 minutes after losing a region, at most 5
s of lost document edits, and no lost billing records. Round trips are 30 ms
from each US region to its nearest US neighbor and 20 ms between EU regions. All
of these are givens of the exercise, not a real system.

**Step 1 — Decide whether to leave one region.** Two reasons apply. Residency
forces an EU region. Also, you cannot meet a 5-minute RTO by restoring backups
into a second region after you lose the first.

**Step 2 — Home each tenant.** Each tenant's documents have one writing region.
A small directory (tenant ID, home, version) replicates everywhere, and each
region caches it. Each US tenant has its home in one of three US regions, and
each EU tenant in one of three EU regions. A tenant's data never leaves its
area. No two regions write one document, so you need no conflict rule.

**Step 3 — Replicate documents asynchronously** to the other regions in the same
area. Local writes stay fast. A lag of a second or less, which is typical of
DynamoDB[^ddb], sits inside the 5 s objective. Page when lag exceeds 3 s,
because you meet the objective only while the lag is below it.

**Step 4 — Commit billing synchronously.** Three voting regions per area mean a
majority survives the loss of one. A billing write waits for the nearest voter:
30 ms in the US, 20 ms in the EU. Two EU regions would not do. After losing one,
no majority remains, and residency forbids a tiebreaker outside the EU.

**Step 5 — Provision for one loss.** With three regions per area, each must
carry half of its area's peak. That is 3,150 requests a second in each US
region, 1,350 in each EU region. That is 9,450 + 4,050 = 13,500 in total for a
9,000 peak. With two regions per area it would be 18,000. All of it runs
already, so an evacuation creates nothing.

**Step 6 — Plan the evacuation.** Detection is automatic and a person starts the
move[^dr]. The plan is 1 minute to detect and page, 2 to decide, and 2 to move
traffic. That uses the whole RTO, with no margin and no time to provision
anything. It also rules out a move through DNS alone, which took most Netflix
devices about five minutes[^nimble]. So users enter through edge proxies on an
[anycast](../networking-and-security/cdn.md#reaching-an-edge) address. The move
changes the region that the proxies choose, and no cached DNS answer has to
expire.

A planned move drains the old home first, as under
[Home regions](#home-regions). A dead home cannot drain. The tenant loses what
was in flight, about the lag, and the higher version number keeps the old home
from writing when it returns.

**Step 7 — Rehearse.** Drain one region each month, under real traffic, and time
it against the 5 minutes[^maelstrom].

**What this did not solve.** A bug's bad writes replicate everywhere, and only
point-in-time backups undo them. The directory and configuration span every
region, so both roll out in stages and regions serve from cached copies.

**The result.** The design has six regions, provisioned at 150% of peak. A lost
region costs about the lag in document edits, no billing records, and the five
minutes of the RTO.

## In an interview

**Bring it up when** users are on several continents, the availability target
outlives a region, or the data has legal boundaries. Otherwise say that several
zones are enough, and why.

**Say it in one breath:** "Each tenant gets a home region for writes, replicated
asynchronously, with survivors sized to absorb a lost region. Only data that
cannot lose a write pays for a synchronous quorum."

**Then name the cost you are accepting:** you can lose seconds of writes with a
region. Far writes are slower, and you pay for idle capacity.

**Expect these follow-ups:**

- Two regions update the same record. Which wins?
- How long does it take for traffic to move, and what decides to move it?
- What happens to the standby's caches and quotas when it takes the whole load?
- What can take down both regions at once?

## Self-check

<details>
<summary>Why can two regions not form a consensus group that survives the loss of one?</summary>

A majority of two is two, so losing either region leaves no majority. A third
voting location, even a small witness, is needed.

</details>

<details>
<summary>Four equal regions must survive losing one. How much of peak must each carry, and how much is provisioned in total?</summary>

Each carries a third of peak, since three survivors share all of it. In total
that is 4/3, about 133% of peak.

</details>

<details>
<summary>What does a home region buy over active-active writes, and what does it cost?</summary>

It buys no merge rule, because no two regions write one record. It costs a round
trip for a write that arrives away from home, and losing the home means a
failover that may drop unreplicated writes.

</details>

<details>
<summary>Both regions run the same code, rolled out one region at a time. How can one change still break both?</summary>

Data and configuration that replicate globally at once can trigger a code path
that the staged binary rollout never ran. So they need staged rollouts too.

</details>

## Related

- [Failover](../distributed-coordination/failover.md) — the detect, decide,
  promote, redirect steps that a regional failover repeats at a larger size.
- [Replication](../core-concepts/replication.md) — how systems resolve
  multi-leader conflicts.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — why a write
  either waits for distance or lets copies disagree.
- [Bulkhead](./bulkhead.md#cells) — cells, which limit the blast radius inside a
  region as regions do across them.

## Sources

[^az]:
    Amazon Web Services. "Availability Zones." AWS Fault Isolation Boundaries
    whitepaper.
    <https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/availability-zones.html>

[^fib]:
    Amazon Web Services. "Global services." AWS Fault Isolation Boundaries
    whitepaper.
    <https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/global-services.html>

[^dr]:
    Amazon Web Services. "Disaster recovery options in the cloud." Disaster
    Recovery of Workloads on AWS whitepaper.
    <https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html>

[^static]:
    Weiss, Becky and Mike Furr. "Static stability using Availability Zones."
    Amazon Builders' Library, 2019.
    <https://builder.aws.com/content/3K9SiqiJ369TGkkGzqPM95BuYWI/static-stability-using-availability-zones>

[^ddb]:
    Amazon Web Services. "How DynamoDB global tables work." Amazon DynamoDB
    Developer Guide, with "Multi-Region eventual consistency (MREC)".
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html>,
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/global-tables-mrec.html>

[^crdb]:
    Cockroach Labs. "Multi-region survival goals" and "Multi-region capabilities
    overview." CockroachDB documentation.
    <https://docs.cockroachlabs.com/docs/stable/multiregion-survival-goals>,
    <https://docs.cockroachlabs.com/docs/stable/multiregion-overview>

[^tao]:
    Bronson et al. "TAO: Facebook's Distributed Data Store for the Social
    Graph." USENIX ATC 2013.
    <https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf>

[^netflix-aa]:
    Meshenberg, Gopalani, Kosewski. "Active-Active for Multi-Regional
    Resiliency." Netflix Technology Blog, 2013.
    <https://netflixtechblog.com/active-active-for-multi-regional-resiliency-c47719f6685b>

[^nimble]:
    Kosewski, Ramanujam, Behnam, Blohowiak, Probst. "Project Nimble: Region
    Evacuation Reimagined." Netflix Technology Blog, 2018.
    <https://netflixtechblog.com/project-nimble-region-evacuation-reimagined-d0d0568254d4>

[^maelstrom]:
    Veeraraghavan et al. "Maelstrom: Mitigating Datacenter-level Disasters by
    Draining Interdependent Traffic Safely and Efficiently." OSDI 2018.
    <https://www.usenix.org/system/files/osdi18-veeraraghavan.pdf>

[^gcp]:
    Google Cloud. Incident report for June 12, 2025, "Multiple GCP products are
    experiencing Service issues." Google Cloud Service Health.
    <https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW>

[^gdpr]:
    European Parliament and Council. Regulation (EU) 2016/679 (General Data
    Protection Regulation), Articles 44 to 46.
    <https://eur-lex.europa.eu/eli/reg/2016/679/oj>
