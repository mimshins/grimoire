---
title: Numbers to Know
summary:
  The few latencies, sizes, and conversions behind back-of-the-envelope
  estimates, and the method that turns them into a design decision.
type: concept
status: reviewed
tags: [estimation, latency, capacity-planning]
last-verified: 2026-12-30
aliases: [back-of-the-envelope estimation, capacity estimation]
terms:
  Latency numbers: "#the-latency-ladder"
---

# Numbers to Know

## TL;DR

- An estimate exists to choose between designs before anyone builds anything. It
  needs the right power of ten, not the right digit.
- **The latency ladder** gives these 2009 figures[^dean]:
  - a memory reference: about 100 ns
  - a round trip inside a datacenter: 0.5 ms
  - a disk seek: 10 ms
  - a round trip across an ocean: 150 ms

  The ratios between rungs (5,000×, 20×, 15×) matter more than the values.

- **A day has 86,400 seconds.** One million events a day is about 12 a second.
  Rate × size gives bytes per second, and × 8 gives bits per second.
- **The chain**: users → actions per day → requests per second → bytes per day →
  storage and bandwidth. Peak load is a multiple of the average that you measure
  or state as an assumption.
- Hardware numbers age, and a product's limits live in its documentation. Quote
  every number with its source and year, and treat it as an order-of-magnitude
  guide.

## Why it matters

Two designs for the same feature usually differ by more than taste. One of them
is ten or a hundred times slower, or needs a hundred times the disk. Building
both to find out is slow, and arguing without numbers is slow too and settles
nothing.

Jeff Dean names the alternative as a skill: estimating the performance of a
design without having to build it[^dean]. His example is a results page of 30
image thumbnails, each made from a 256 KB image on a spinning disk. Suppose you
read the images one after another. You pay 30 seeks at 10 ms plus the reading
time at 30 MB/s: 560 ms. If you issue the 30 reads in parallel, you pay one seek
and one read: 18 ms[^dean]. Two memorized numbers and one line of arithmetic
separate the designs by a factor of 30, and you need no precision to see it.

## How it works

### The latency ladder

The best-known list is Jeff Dean's "Numbers Everyone Should Know", from a 2009
keynote[^dean]. Peter Norvig publishes nearly the same list, with a disk seek at
8 ms instead of 10 and no datacenter row[^norvig]. So the two published versions
already disagree by 20%, which says how exactly to read them.

The last column rescales every row so that one memory reference takes one
second. It is the same ladder at a size people have a feel for.

| Operation                                                | Time         | × a memory reference | If a memory reference took 1 s |
| -------------------------------------------------------- | ------------ | -------------------- | ------------------------------ |
| L1 cache reference                                       | 0.5 ns       | 0.005                | 5 ms                           |
| Branch mispredict                                        | 5 ns         | 0.05                 | 50 ms                          |
| L2 cache reference                                       | 7 ns         | 0.07                 | 70 ms                          |
| Mutex lock and unlock                                    | 25 ns        | 0.25                 | 250 ms                         |
| **Main memory reference**                                | 100 ns       | 1                    | 1 s                            |
| Compress 1 KB with Zippy                                 | 3 µs         | 30                   | 30 s                           |
| Send 2 KB over a 1 Gbps network                          | 20 µs        | 200                  | 3.33 min                       |
| Read 1 MB sequentially from memory                       | 250 µs       | 2,500                | 41.7 min                       |
| **Round trip within the same datacenter**                | 500 µs       | 5,000                | 1.39 h                         |
| Read 16 KiB from an SSD-backed cloud volume (2026)[^ebs] | under 500 µs | under 5,000          | under 1.39 h                   |
| **Disk seek**                                            | 10 ms        | 100,000              | 1.16 days                      |
| Read 1 MB sequentially from disk                         | 20 ms        | 200,000              | 2.31 days                      |
| **Packet from California to the Netherlands and back**   | 150 ms       | 1,500,000            | 17.4 days                      |

Every row but one comes from Dean's 2009 slide[^dean]. The SSD row is the
average latency AWS designs its io2 volumes for[^ebs]. The script
`scripts/experiments/numbers-to-know.ts` reproduces the two right-hand columns
for Dean's rows, the conversions, and the main sums of the worked example.

> [!WARNING]
> These are figures for the hardware of 2009, and hardware changes. The storage
> rung shows it: a 10 ms seek and a sub-0.5 ms SSD volume read are at least 20×
> apart. Use the ladder to place an operation on the right rung. For a number a
> decision hangs on, read the current documentation or measure.

### The ratios are the lesson

Four gaps do most of the work in a design discussion, and you get each one by
dividing rows of the table above.

- **Memory to a datacenter round trip: 5,000×.** A call to another service costs
  as much as thousands of memory references. A
  [loop that makes one remote call per item](../data-and-storage/n-plus-one.md)
  is the first thing to look for in a slow request. A page that lists 50 orders
  and asks for each customer in turn waits 50 × 0.5 = 25 ms in round trips. One
  call for all 50 customers waits 0.5 ms.
- **A datacenter round trip to a disk seek: 20×.** A seek-bound disk does 100
  random reads a second, while it reads 50 MB sequentially in the same second.
  How storage engines arrange data around that gap belongs to
  [Storage Engines](../data-and-storage/storage-engines.md).
- **A datacenter round trip to a cross-continent one: 300×.** One round trip
  across an ocean takes as long as 300 calls made one after another inside the
  building. Why the network costs this much is the subject of
  [Networking Essentials](./networking-essentials.md).
- **One second holds** 2,000 serial datacenter round trips, 100 disk seeks, or
  between 6 and 7 cross-continent round trips.

A request's time is a sum of counts times unit costs, and one term usually
dominates the sum. The figure below lets you build a request and see which.

```figure
name: latency-budget
alt:
  Four sliders set how many memory references, datacenter round trips, disk
  seeks, and cross-continent round trips one request performs. Four bars show
  each operation's share of the total time, which starts at 12 milliseconds.
memory: 100000
datacenter: 4
seeks: 0
continent: 0
guide:
  - "**Each slider** sets how many times one request performs that operation,
    one after another."
  - "**Each row** shows the count times the unit time from the table above, the
    subtotal, and that rung's share of the whole request."
  - "**The bar** is the share. A full bar means this rung is the entire
    request."
  - "Try this: set datacenter round trips to 50, then add a single
    cross-continent round trip, and watch which bar takes over."
```

_Figure: The slowest rung in use usually owns the request. Changing the count on
a faster rung only matters once it grows by the ratio between the two._

The figure opens at 12 ms, and memory takes 10 of them, because the request
makes 100,000 memory references and only 4 round trips. Set the round trips to
50, and they add up to 25 ms and lead. Add one round trip across an ocean, and
it is 150 ms of 185. Now reducing the 50 calls to 4 saves only 23 of those 185
ms.

The sum assumes the operations run one after another. If you run them in
parallel, the cost becomes the slowest one instead of the total. That is Dean's
560 ms against 18 ms. He adds that the parallel figure
[ignores variance](../reliability/tail-latency.md#fan-out-amplifies-the-tail)
and is "really more like 30-60 ms, probably"[^dean]. An estimate built from
typical values describes a typical request, not a slow one.

### Sizes and powers of two

Capacity comes in powers of two, but estimates are easier in powers of ten. The
two are close enough to swap in your head, and far enough apart to matter on a
bill or a quota.

| Power | Exact value           | Binary unit | Decimal twin | Binary is larger by |
| ----- | --------------------- | ----------- | ------------ | ------------------- |
| 2¹⁰   | 1,024                 | 1 KiB       | 1 kB = 10³   | 2.4%                |
| 2²⁰   | 1,048,576             | 1 MiB       | 1 MB = 10⁶   | 4.9%                |
| 2³⁰   | 1,073,741,824         | 1 GiB       | 1 GB = 10⁹   | 7.4%                |
| 2⁴⁰   | 1,099,511,627,776     | 1 TiB       | 1 TB = 10¹²  | 10.0%               |
| 2⁵⁰   | 1,125,899,906,842,624 | 1 PiB       | 1 PB = 10¹⁵  | 12.6%               |

Two more are worth knowing by sight. 2³² is about 4.3 billion, the number of
values in a 32-bit integer, and 2⁶⁴ is about 1.8 × 10¹⁹.

In December 1998, the IEC approved the names with an _i_ (kibi, mebi, gibi) as
separate prefixes for binary multiples. They are not SI prefixes, which remain
powers of ten[^nist]. NIST explains why the industry needed them: memory makers
used "megabyte" for 2²⁰ bytes while storage makers used it for 10⁶[^nist]. Usage
still varies. AWS sizes its block volumes in GiB and TiB[^ebs].
[DynamoDB](../core-technologies/dynamodb.md#capacity-units)'s documentation says
that its "1 KB" is 1,024 bytes[^dynamo-quotas]. When a number comes from a
document, check which one it means.

A byte is 8 bits[^nist]. We count storage in bytes, while the
[Redis](../core-technologies/redis.md) and
[S3](../core-technologies/amazon-s3.md) documentation cited below both quote
network links in bits per second[^redis][^s3]. A bandwidth estimate crosses that
factor of 8.

### Time conversions

People state loads per day, but you size systems per second. These conversions
remove the long division.

| From              | To                                                      |
| ----------------- | ------------------------------------------------------- |
| 1 day             | 86,400 s. If you round to 10⁵, rates come out 13.6% low |
| 1 year (365 days) | 31,536,000 s, about 3.15 × 10⁷                          |
| 1 million per day | 11.57 per second                                        |
| 1 billion per day | 11,574 per second                                       |
| 1 per second      | 86,400 per day, or 31.5 million per year                |

### From a few inputs to four answers

Every capacity estimate walks the same chain. Each arrow is only multiplication
and division.

```mermaid
flowchart TD
    accTitle: The estimation chain
    accDescr: Daily users times actions per user gives actions per day. Dividing by 86,400 gives the average request rate, and a peak factor gives the peak rate. Multiplying actions per day by bytes per action gives bytes per day, which leads to storage and to bandwidth.
    U["Daily users"] -->|"times actions<br/>per user"| A["Actions per day"]
    A -->|"divide by<br/>86,400"| R["Average requests per second"]
    R -->|"times peak<br/>factor"| P["Peak requests per second"]
    A -->|"times bytes<br/>per action"| D["Bytes per day"]
    D -->|"times days kept<br/>and copies"| S["Storage"]
    D -->|"times 8, divide<br/>by 86,400"| B["Bandwidth in bits per second"]
```

_Figure: The chain forks after actions per day, so the size of an action never
reaches the request rate._

- **Request rate.** Users × actions per user per day ÷ 86,400 is the average.
  Traffic is not flat, so you size capacity for the peak: the average times a
  _peak factor_. No constant fits every product. Take it from a measurement of a
  similar system, or state it as an assumption.
- **Storage.** Actions per day × bytes per action is the new data per day.
  Multiply by the days you keep it and by the number of copies you store (see
  [Replication](./replication.md)).
- **Bandwidth.** Bytes per day × 8 ÷ 86,400, or request rate × bytes × 8. The
  Redis documentation runs this estimate itself: 4 KB values at 100,000 requests
  a second are 3.2 Gbit/s. That fits a 10 Gbit/s link and not a 1 Gbit/s one. It
  also notes that the network often limits Redis before the CPU does[^redis].
- **Memory.** Multiply the items that must stay hot by the bytes per item, and
  compare that with one machine's memory. Which items deserve to be hot is a
  question for [Caching](./caching.md).

### What one node can do

The last input to an estimate is what a single machine, volume or partition can
take. Divide the load by it and you have a node count. These numbers belong to
products and versions. So each one below comes from its vendor, with the
conditions under which the vendor measured or defined it.

| Thing                                  | Published figure                                                                                 | Conditions                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Redis, one instance[^redis]            | About 180,000 `SET` per second, or about 1.5 million with pipelines of 16                        | `redis-benchmark` example runs in the documentation, the second on a laptop                                |
| Kafka, three brokers[^kafka]           | 821,557 records per second (78.3 MB/s) unreplicated, and 421,823 with 3× synchronous replication | 2014, 100-byte records, one producer thread, 7,200 RPM disks, 1 Gb Ethernet. The source's MB is 2²⁰ bytes  |
| SSD volume, AWS gp3[^ebs]              | Up to 80,000 IOPS, 2,000 MiB/s, 64 TiB                                                           | Documented maximums, 2026, on Nitro-based instances                                                        |
| SSD volume, AWS io2[^ebs]              | Up to 256,000 IOPS and 4,000 MiB/s, with average latency under 500 µs                            | Documented maximums, 2026, on Nitro-based instances. Latency is for 16 KiB operations                      |
| Magnetic volume, AWS[^ebs]             | 40–200 IOPS, 40–90 MiB/s                                                                         | Previous-generation volume type                                                                            |
| Memory in one machine[^ec2]            | 3,072 GiB on a general memory-optimized instance, 49,152 GiB on the largest high-memory one      | `r8i.96xlarge` and `u8inh-48tb.516xlarge`, AWS EC2, 2026                                                   |
| PostgreSQL table[^pg]                  | 32 TB per table, 1 GB per field                                                                  | Hard limits, PostgreSQL 18, default 8 kB block size                                                        |
| DynamoDB partition[^dynamo-partitions] | 3,000 read units and 1,000 write units per second                                                | A read unit is one strongly consistent read of an item up to 4 KB. A write unit is one write of up to 1 KB |
| S3 prefix[^s3]                         | At least 3,500 writes or 11,000 reads per second. Small objects take roughly 100–200 ms          | Per partitioned prefix, and it scales gradually. Medians are often tens of ms under 512 KB[^s3-patterns]   |

Read the table with the ladder beside it. A 10 ms seek predicts 100 random reads
a second, which is inside the magnetic volume's 40–200 IOPS. The gp3 maximum is
400 times the top of that range.

A benchmark holds only under its own conditions, and a limit is a ceiling, not a
promise. [PostgreSQL](../core-technologies/postgresql.md)'s documentation says
so directly: practical limits such as performance or disk space may apply before
the hard ones[^pg].

### Checking an estimate, and how wrong it may be

Before trusting a result, run four checks.

1. **Carry the units** through every step. A slip shows up as a factor of 8, of
   1,000, or of 86,400, and the units show which.
2. **Compute it a second way.** Bandwidth from bytes per day must equal request
   rate × size. If two routes disagree, one of them has a slip.
3. **Look at it per user.** Storage per user per year, or requests per user per
   minute, is a number you can judge for plausibility.
4. **Find the threshold.** Name the decision the number feeds and the value at
   which that decision flips: one node or many, one link or several.

The fourth check answers how wrong an estimate may be. **It may be wrong by any
factor that does not carry it across a threshold.** Give one node a capacity of
180,000 requests a second. An estimate of 9,000 is 20× under that, so a 3× error
makes it 27,000 and changes nothing. If the estimate is within 2–3× of the line,
stop estimating and measure. At 120,000, the same 3× error makes it 360,000,
which is more than one node can take. Dean's advice is to write
[microbenchmarks](../../software-engineering/runtime-and-performance/profiling.md#a-benchmark-you-can-trust),
which also sharpen the next estimate[^dean].

Errors compound when you multiply inputs, but less than the worst case suggests.
If each input is within a factor of 2 of the truth, five inputs could be off by
2⁵ = 32× together. That happens only when every error points the same way.

```chart
type: line
title: How far off a product lands when every input is within 2× of the truth
subtitle: Error factor of the product. Input errors are independent, and equally likely high or low
unit: "×"
labels: [1, 2, 3, 4, 5, 6]
xLabel: Inputs multiplied together
series:
  - name: Half land within
    values: [1.4, 1.5, 1.6, 1.7, 1.9, 2.0]
  - name: Nine in ten land within
    values: [1.9, 2.6, 3.2, 3.7, 4.4, 5.0]
source:
  Simulation, `scripts/experiments/numbers-to-know.ts` (200,000 runs per point;
  each input's error is 2^u with u uniform in [−1, 1]). The worst case doubles
  with every input — 2, 4, 8, 16, 32, 64.
```

_Figure: Independent errors partly cancel. With six rough inputs, nine estimates
in ten are still within 5× — inside one order of magnitude._

At five inputs, where the worst case is 32×, half of the estimates land within
1.9× and nine in ten within 4.4×. That is good enough for the estimate of 9,000
above, but it cannot settle the one of 120,000.

## Trade-offs

Estimating is the cheapest way to compare designs, and the least certain.

| Method               | Needs                         | Tells you                                        | Use it when                                     |
| -------------------- | ----------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| Back of the envelope | Arithmetic                    | The order of magnitude, and which resource binds | Choosing between designs, or ruling options out |
| Microbenchmark       | A small program and a machine | One operation's real cost on real hardware       | The estimate sits within 2–3× of a threshold    |
| Load test            | A working build               | How the whole system behaves, including its tail | Before committing capacity or a launch date     |

Within an estimate, three choices come up every time:

- **Round early or late.** Treating a day as 10⁵ seconds makes the division
  trivial and the rate 13.6% low. That is harmless far from a threshold and
  misleading next to one.
- **Average or peak.** Storage follows the average, while request capacity and
  bandwidth follow the peak. If you size everything for the peak, you waste
  disk. If you size everything for the average, you drop requests.
- **Pad each input, or pad the result.** Doubling five inputs "to be safe"
  provisions for 32 times the load. Estimate with honest inputs and add one
  explicit margin at the end, where everyone can see it.

So memorize the ladder's ratios and the conversions. Product limits change with
versions, so treat a remembered limit as a lead to look up.

## Failure modes

- **Stale numbers.** Someone quotes a latency or a limit learned years ago as
  current. The disk seek and the SSD read on the ladder are at least 20× apart.
  Carry the year with the number.
- **Unit slips.** Bits for bytes (8×), MB for MiB (4.9%, growing to 10% at TB),
  milliseconds for microseconds (1,000×), per day for per second (86,400×). The
  result looks reasonable and is not.
- **Averages that hide the peak.** A system sized for the average rate fails at
  the daily peak. Latency sums built from typical values have the same flaw:
  they ignore variance[^dean].
- **Errors that all lean one way.** The cancelling in the chart needs
  independent errors. Inputs padded upward by the same cautious person all err
  high, and the estimate drifts toward the worst case.
- **A benchmark read as a promise.** The [Kafka](../core-technologies/kafka.md)
  figures are for 100-byte records from a single producer thread[^kafka]. The
  Redis documentation warns that pipelined results are realistic only at the
  pipeline length your application will really use[^redis].
- **False precision.** Four significant digits from an assumed user count invite
  trust the inputs cannot support. State one or two.
- **Sizing the wrong resource.** You spend effort on the request rate while
  storage or bandwidth is what binds. Compute all four answers before discussing
  any of them.

## In practice

- **Design selection at Google.** Dean presents the thumbnail calculation as how
  to find the most promising design before building, and pairs it with
  microbenchmarks to keep the intuition honest[^dean].
- **Redis** documents the bandwidth estimate as a benchmarking step, because the
  link is often the limit before the processor is[^redis].
- **DynamoDB** documents partition sizing as arithmetic. A 20 KB item costs 5
  read units per consistent read, so you can read one item 600 times a second
  before the partition limit[^dynamo-partitions].
- **Kafka's** benchmark names its own bottleneck: adding producers on one
  machine would not help because the network card was already saturated[^kafka].

## Worked example

**The situation.** A messaging product is adding voice messages. The team
expects 10 million daily active users, each sending 5 voice messages a day, at
200 kB a message. Each message is played 4 times. Traffic peaks at 3 times the
average. The product keeps messages for 2 years in 3 copies, and each has a 1 kB
metadata row. These are the givens of the exercise, not measurements of a real
system. The job is to find which resource shapes the design.

**Step 1 — Request rate.** 10 million × 5 = 50 million uploads a day. Divided by
86,400, that is 579 a second on average and 1,736 at peak. (With a day rounded
to 10⁵ seconds the answer is 500, which is low by 13.6% and leads to the same
conclusion.) Each upload writes one 1 kB row, so you need 1,736 write units a
second. That is more than one DynamoDB partition's 1,000[^dynamo-partitions],
and a small number for any store that spreads writes. Request rate does not
shape this design.

**Step 2 — Storage.** 50 million × 200 kB = 10 TB of audio a day, 3.65 PB a
year, and 21.9 PB after 2 years in 3 copies. The largest gp3 volume is 64 TiB,
which is 70.4 TB[^ebs]: the audio fills one every 7 days. Disks attached to
servers are the wrong shape. The audio belongs in an object store.

**Step 3 — Bandwidth.** 10 TB a day × 8 ÷ 86,400 = 926 Mbps of uploads on
average, 2.78 Gbps at peak. The second route agrees: 578.7 uploads a second ×
200 kB = 115.7 MB/s = 926 Mbps. Playback is 4 times the uploads: 6,944 plays a
second and 11.1 Gbps at peak. This has two consequences. First, audio bytes
should travel between clients and the object store directly, not through the
application servers. Second, 6,944 reads a second is within the 11,000 that S3
documents for one partitioned prefix. But S3 scales to such a rate
gradually[^s3], so ramp playback traffic up.

```figure
name: capacity-estimate
alt:
  Six sliders (daily users, actions per user, bytes per action, peak factor,
  years kept, and copies) feed eight derived rows. With the worked example's
  givens they read 579 and 1,736 requests per second. They also read 10 TB a
  day, 21.9 PB stored, and 2.78 Gbps at peak.
users: 10000000
actions: 5
bytes: 200000
peak: 3
years: 2
copies: 3
guide:
  - "**Each slider** is one given of the estimate. Sizes are decimal, so 1 kB
    is 1,000 bytes."
  - "**Each row** is one derived number: its name and value on the first line,
    and under them the formula with the current values filled in."
  - "**A row marked ▸** changed in the last step. Unmarked rows do not depend
    on the input you moved."
  - "Try this: raise bytes per action one step and watch storage and bandwidth
    move while both request rates stay put. Then raise the peak factor and see
    that only two rows follow."
```

_Figure: Each given reaches only some of the answers. Message size never moves
the request rate, and the peak factor never moves storage._

**Step 4 — Metadata.** 50 million rows × 1 kB = 50 GB a day, 18.25 TB a year.
PostgreSQL's limit for one table is 32 TB[^pg], a binary figure equal to 35.2 ×
10¹² bytes. This table reaches it in 1.9 years, inside the 2-year retention. So
a single unpartitioned table is out on day one, and how to split it is a
[Sharding](./sharding.md) question. One day of metadata, 50 GB, is under 2% of
the 3,072 GiB a single memory-optimized machine offers[^ec2]. So a cache of
recent rows is a one-machine problem.

**Step 5 — Latency.** Suppose starting playback takes two round trips inside the
datacenter (1 ms) and one read from the object store. S3 documents roughly
100–200 ms for a small object[^s3]. For a listener an ocean away from the
datacenter, add one 150 ms round trip. The wait is about 250 to 350 ms, and the
two internal round trips are under 1% of it. The store and the distance decide
the wait. A copy of the audio
[near the listener](../networking-and-security/cdn.md) shortens both.

**Step 6 — Check, and test the weakest given.** Per user, 5 × 200 kB × 365 is
365 MB a year — plausible for audio. The least certain given is the message
size. Double it: 20 TB a day, 5.56 Gbps at peak, and a volume filling in 3.5
days. Every decision above stands, so the estimate is good enough. One number is
not: 1.9 years against a 2-year retention is far too close to call, which is a
reason to partition the table regardless.

**What the estimate did not solve.** It sized the system, but it did not design
it. It says nothing about how the table is split, what the store costs, how slow
the slowest playback is, or whether usage grows. Each given is still an
assumption to replace with a measurement once the feature exists.

**The result.** Request rate is easy at 1,736 a second. You build the design
around 10 TB a day and 11.1 Gbps of playback.

## In an interview

**Bring it up when** you and the interviewer agree on the requirements and the
high-level design has not started. Do it only for numbers that could change the
design, and skip the arithmetic that cannot.

**Say it in one breath:** "Ten million daily users sending five messages each is
fifty million writes a day. That's about six hundred a second, so request rate
is easy. At 200 kB each that's ten terabytes a day. So storage and bandwidth are
what I'll design around."

**Then name the cost you are accepting:** every input is an assumption. Say
which one you trust least and what would change if it were ten times larger.

**Expect these follow-ups:**

- What is the peak, and where did the peak factor come from?
- Which of your inputs is the shakiest, and does a 10× error change the design?
- How many machines is that? (Divide by a per-node figure, and say where the
  figure comes from.)
- The numbers say one database is enough. When does that stop being true?
- That latency figure — is it the typical case or the slow one?

## Self-check

<details>
<summary>Why learn the ratios between the rungs of the latency ladder instead of the values?</summary>

Design decisions depend on which operation dominates, and ratios set that. A
datacenter round trip costs thousands of memory references, and a
cross-continent round trip costs hundreds of datacenter ones. The absolute
values change with hardware, and the two published lists already differ on the
disk seek. An ordering that spans orders of magnitude survives small changes
like that one. It does not survive every change: SSD-backed storage sits at
least 20× below a disk seek.

</details>

<details>
<summary>A request makes 40 calls, one after another, to services in its own datacenter, then one call to a region across an ocean. Where does the time go?</summary>

40 × 0.5 ms is 20 ms. The single cross-continent call is 150 ms, or 88% of the
170 ms total. Removing ten of the local calls saves 5 ms. Removing or caching
the remote call saves 150 ms. Making the 40 calls in parallel would cut the
local part to about one round trip, and the remote call would still own the
request.

</details>

<details>
<summary>An estimate multiplies four inputs, each believed to be within 2× of the truth. How wrong can the result be, and how wrong is it likely to be?</summary>

At worst 2⁴ = 16×, if all four errors point the same way. If the errors are
independent, half of such estimates land within 1.7× and nine in ten within
3.7×. The independence is the weak part. Inputs that someone padded upward for
safety all err in the same direction and do not cancel.

</details>

<details>
<summary>A volume is documented at 2,000 MiB/s. Can it absorb a 12 Gbps stream?</summary>

Yes. 2,000 MiB/s is 2,000 × 1,048,576 × 8 bits a second, about 16.8 Gbps.
Forgetting the factor of 8 reads the volume as about 2 Gbps and gives the
opposite answer. The binary prefix is worth another 4.9%.

</details>

<details>
<summary>When should you stop estimating and measure?</summary>

When the estimate lands within a small factor — two or three — of the value at
which the decision flips. An estimate can be off by that much from honest
inputs, so it cannot settle a close call. Far from every threshold, measuring
adds nothing to the decision.

</details>

## Related

- [Networking Essentials](./networking-essentials.md) — why the network rungs of
  the ladder cost what they do, and what can shorten them.
- [Caching](./caching.md) — the usual response when the ladder says a store is
  too slow, and where the memory estimate gets used.
- [Database Indexing](./database-indexing.md) — how storage engines are built
  around the gap between a seek and a sequential read.
- [Sharding](./sharding.md) — what to do when an estimate exceeds one node.
- [Replication](./replication.md) — where the "copies" multiplier in a storage
  estimate comes from.
- [Consistent Hashing](./consistent-hashing.md) — placing keys on the nodes once
  the estimate says how many there are.
- [Tail Latency](../reliability/tail-latency.md) — the slow requests that an
  estimate built from typical values leaves out.
- [Back-pressure](../reliability/backpressure.md#queue-time-not-queue-length) —
  Little's law, which turns a rate and a latency into the work in flight.

## Sources

[^dean]:
    Dean, Jeff. "Designs, Lessons and Advice from Building Large Distributed
    Systems." Keynote, LADIS 2009. PDF pages 23–28.
    <https://www.cs.cornell.edu/projects/ladis2009/talks/dean-keynote-ladis2009.pdf>

[^norvig]:
    Norvig, Peter. "Teach Yourself Programming in Ten Years." 2001–2014, section
    "Answers". <https://norvig.com/21-days.html>

[^nist]:
    National Institute of Standards and Technology. "Definitions of the SI
    units: The binary prefixes." The NIST Reference on Constants, Units, and
    Uncertainty, read 2026-11. <https://physics.nist.gov/cuu/Units/binary.html>

[^ebs]:
    Amazon Web Services. "Amazon EBS volume types." Amazon EBS User Guide, read
    2026-11.
    <https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volume-types.html>

[^ec2]:
    Amazon Web Services. "Specifications for Amazon EC2 memory optimized
    instances." Amazon EC2 Instance Types, read 2026-12.
    <https://docs.aws.amazon.com/ec2/latest/instancetypes/mo.html>

[^redis]:
    Redis. "Redis benchmark." Redis documentation, read 2026-11.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/benchmarks/>

[^kafka]:
    Kreps, Jay. "Benchmarking Apache Kafka: 2 Million Writes Per Second (On
    Three Cheap Machines)." LinkedIn Engineering, 2014.
    <https://engineering.linkedin.com/kafka/benchmarking-apache-kafka-2-million-writes-second-three-cheap-machines>

[^pg]:
    The PostgreSQL Global Development Group. "Appendix K. PostgreSQL Limits."
    PostgreSQL 18 Documentation, read 2026-11.
    <https://www.postgresql.org/docs/18/limits.html>

[^dynamo-partitions]:
    Amazon Web Services. "Best practices for designing and using partition keys
    effectively in DynamoDB." Amazon DynamoDB Developer Guide, read 2026-11.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html>

[^dynamo-quotas]:
    Amazon Web Services. "Quotas in Amazon DynamoDB." Amazon DynamoDB Developer
    Guide, read 2026-11.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ServiceQuotas.html>

[^s3]:
    Amazon Web Services. "Best practices design patterns: optimizing Amazon S3
    performance." Amazon S3 User Guide, read 2026-12.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html>

[^s3-patterns]:
    Amazon Web Services. "Performance design patterns for Amazon S3." Amazon S3
    User Guide, read 2026-12.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-design-patterns.html>
