---
title: Unique ID Generation
summary:
  How many machines name new records without colliding, and what the shape of an
  ID costs in coordination, index locality, and secrecy.
type: concept
status: reviewed
tags: [distributed-systems, databases, partitioning]
last-verified: 2026-12-30
aliases: [distributed ID generation, ID generator]
terms:
  UUID: "#uuids"
  UUIDv7: "#uuids"
  Snowflake ID: "#snowflake-ids"
  Ticket server: "#ticket-servers-and-ranges"
requires:
  - ../core-concepts/database-indexing.md
  - ../core-concepts/sharding.md
---

# Unique ID Generation

## TL;DR

- One auto-incrementing column is one counter. Split the writes across databases
  and either the counters collide or every insert waits for a shared one.
- There are three ways out:
  - Draw from a space so large that collisions are negligible (**UUID**).
  - Build the ID from time, a worker number, and a counter (**Snowflake ID**).
  - Fetch numbers or ranges from a central allocator (**ticket server**).
- Time-ordered IDs keep index inserts together. The same order sends every
  insert to one shard under range partitioning, and it reveals when someone made
  a record.
- A clock-based generator is only as unique as its worker numbers are distinct
  and its clock never repeats.
- A 64-bit ID does not survive as a JSON number in JavaScript: send it as a
  string.

## Why it matters

A single database hands out primary keys for free: an auto-incrementing column,
or a sequence, returns 1, 2, 3. The number is small, unique, and in order.

[Shard](../core-concepts/sharding.md) that table and each shard has its own
counter. Shard 1 issues order 1, and so does shard 2. The keys still work inside
one shard, until you move a row, or two shards feed one search index or
warehouse. Flickr met exactly this. Rows migrate between its shards, so primary
keys had to be unique across all of them, and MySQL's auto-increment cannot
guarantee that across databases[^flickr]. Two regions that both accept writes,
as in
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication),
have the same problem.

The two quick repairs each give something up:

- **One shared counter.** The keys are unique. But every insert in every region
  now waits for a round trip to one place, and inserts stop when that place
  does.
- **Interleaved counters.** Server 1 issues odd numbers, server 2 even ones.
  MySQL has two settings for this, a step and an offset, intended for
  source-to-source replication[^mysql]. The keys stay unique without any
  talking. But the step fixes how many writers there can be, and the numbers no
  longer say which row came first. A busy server 1 may have reached 9,001 while
  a quiet server 2 issues 402.

## How it works

An ID generator answers two questions. _What makes two IDs differ?_ Chance, a
machine's identity, or a central allocator. _What order do they sort in?_ None,
or roughly the order of creation.

### UUIDs

A _UUID_ (universally unique identifier) is 128 bits that any machine can
produce with no registration[^rfc9562]. RFC 9562 defines several versions, and
two matter for new designs.

| Version | Bits 0–47                  | 48–51     | 52–63               | 64–65  | 66–127              |
| ------- | -------------------------- | --------- | ------------------- | ------ | ------------------- |
| 4       | random                     | ver = `4` | random              | `0b10` | random              |
| 7       | Unix time, in milliseconds | ver = `7` | random (or counter) | `0b10` | random (or counter) |

- **UUIDv4** is random apart from the version and variant fields: 122 random
  bits[^rfc9562].
- **UUIDv7** starts with a 48-bit millisecond timestamp and fills the other 74
  bits with randomness. It sorts by creation time as raw bytes, and the
  timestamp lasts until the year 10889[^rfc9562].

Within one millisecond, plain random bits put IDs in no particular order. The
RFC allows a generator to spend some of them on a counter or on a finer fraction
of the millisecond instead[^rfc9562]. PostgreSQL 18's `uuidv7()` puts a
sub-millisecond timestamp after the millisecond, then random bits[^pg-uuid].

Store a UUID as 16 bytes, not as text, which takes 288 bits[^rfc9562].

**Why you can ignore collisions.** Draw _n_ values at random from a space of
size _N_. The second draw misses the first with probability 1 − 1/_N_, the third
misses both with 1 − 2/_N_, and so on. Since 1 − _x_ ≈ e^(−_x_) for tiny _x_,
and 1 + 2 + … + (_n_ − 1) = _n_(_n_ − 1)/2:

```
P(no collision) = (1 − 1/N)(1 − 2/N) … (1 − (n−1)/N)
P(collision)    ≈ 1 − e^(−n(n−1) / 2N)  ≈  n² / 2N   while small
```

The square is the _birthday bound_: collisions become likely near the square
root of _N_, not near _N_. The reason is that every pair is a chance to collide.
In a space of 1,000,000 values, 1,000 IDs form 499,500 pairs, and the formula
already gives 39%. For UUIDv4, _N_ = 2¹²², it takes about 3.3 × 10¹⁵ IDs for a
one-in-a-million chance of any duplicate, and 2.7 × 10¹⁸ for an even
chance[^script]. For UUIDv7 only IDs from the same millisecond can collide, in a
space of 2⁷⁴: 10,000 of them collide with probability about 3 × 10⁻¹⁵[^script].

The arithmetic assumes good randomness. The RFC asks for a cryptographically
secure generator that you reseed when something copies its state, for example a
process fork[^rfc9562].

### Snowflake IDs

128 bits is a lot for a key that appears in every index and foreign key. Twitter
needed tens of thousands of IDs a second in 64 bits, roughly sortable by time,
with no coordination between generators. It found no UUID scheme of that
size[^announce]. Its answer, _Snowflake_, concatenates three fields[^snowflake]:

| Field    | Bits | What it buys                                      |
| -------- | ---- | ------------------------------------------------- |
| sign     | 1    | left at zero, so the ID is positive               |
| time     | 41   | milliseconds since a chosen start date, the epoch |
| worker   | 10   | which generator made the ID                       |
| sequence | 12   | a counter for IDs made in the same millisecond    |

Follow worker 5, which makes its third ID in a millisecond, exactly 1,000 ms
after the epoch. The sequence started at 0, so it is now 2. The ID is 1,000 ×
2²² + 5 × 2¹² + 2 = 4,194,324,482. An ID made at 1,001 ms is at least 1,001 ×
2²² = 4,198,498,304, whichever worker makes it. Time comes first, so comparing
two IDs compares their times.

The widths are the whole capacity plan:

- 2⁴¹ ms ÷ (1,000 × 86,400 × 365.25) ≈ **69.7 years** from the epoch.
- 2¹⁰ = **1,024 workers**.
- 2¹² = **4,096 IDs per millisecond** per worker, about 4 million a second.

Moving a bit from one field to another halves one limit and doubles another. A
_Snowflake ID_ today means any layout of this kind, not only Twitter's. When the
sequence runs out within a millisecond, the generator waits for the next
one[^snowflake].

**Worker numbers must be distinct.** Two processes with the same number both
start each millisecond at sequence 0, so they produce identical IDs whenever
they generate in the same millisecond. Snowflake chose the numbers at startup
through [ZooKeeper](../core-technologies/zookeeper.md), or from a config
file[^announce]. Picking them at random is not enough. By the
[product for collisions](#uuids), 32 workers choosing among 1,024 numbers
collide 39% of the time[^script].

**Clocks go backwards.** An outside source corrects a
[wall clock](../distributed-coordination/time-and-clocks.md#two-clocks-on-every-machine),
and can
[step it back](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise).
The generator would then revisit milliseconds it has already used, with the
sequence starting again from zero. Snowflake remembers the last timestamp and
refuses to issue IDs while the clock is behind it. It also recommends running
NTP in a mode that never moves the clock back[^snowflake].

```figure
name: snowflake-ids
alt:
  Two workers issuing toy Snowflake-style IDs into a table. Setting worker A's
  clock back makes it refuse. If told to carry on, it issues IDs that sort out
  of order and later repeat earlier ones.
guide:
  - "**Each row** is one issued ID, newest at the bottom. It shows which worker
    made it, the millisecond on that worker's clock, the sequence number, and
    the ID as a decimal number."
  - "**The toy layout** is time, 2 bits of worker, and 2 bits of sequence, so
    only four IDs fit in one millisecond on one worker."
  - "**check** says `ok`, `below #n` for an ID that sorts before an older one,
    or `repeats #n` for a duplicate. A duplicate is also underlined in bold."
  - "**if behind** chooses what a worker does when its clock is earlier than its
    last ID: refuse, as Snowflake does, or carry on."
  - "Even with good clocks, IDs made in the same millisecond sort by worker
    number, not by age: that is why row 3 reads `below #2`."
  - "Try: press **A's clock −3 ms**, then **id on A**. It refuses. Now press
    **restart A** (A forgets its last ID) and **id on A**. Then press **+1 ms**
    three times and **id on A** again: an earlier ID comes back."
```

_Figure: Refusing to go backwards prevents duplicates only while the generator
remembers its last timestamp._

Row 1 is the ID 164, which A made at 10 ms with sequence 0. Set A's clock back
to 7 ms and A refuses, because it remembers 10. After a restart it remembers
nothing, so it issues 116 at 7 ms. That ID is out of order but still unique.
Three milliseconds later the clock reads 10 again, the sequence starts at 0, and
A issues 164 a second time.

The real server also checks at startup that its clock is within 10 seconds of
its peers' average[^snowflake]. A smaller step that happens across a restart can
pass that check. The figure's restart button shows this case.

### Ticket servers and ranges

The other route keeps one authority and makes it cheap. A _ticket server_ is a
database whose only job is to hand out numbers. Flickr's holds one row and
replaces it, and each replacement yields a new auto-increment value:

```sql
REPLACE INTO Tickets64 (stub) VALUES ('a');
SELECT LAST_INSERT_ID();
```

To avoid a single point of failure it runs two, one issuing odd numbers and one
even, with clients alternating between them. The two drift apart, so the IDs are
unique but not strictly ordered[^flickr].

Handing out _ranges_ cuts the round trip per ID. A process takes a block of
numbers, then issues them from memory. A PostgreSQL sequence with `CACHE 10`
does this per session, and each session reserves ten values at once. The session
loses whatever it does not use when it ends. The values are distinct, but they
no longer come out in order across sessions[^pg-seq].

So server A may hold 1 to 1,000 while server B holds 1,001 to 2,000. B can issue
its 1,001 before A issues its 1. With blocks of 1,000, a fleet creating 10,000
records a second calls the allocator 10 times a second. It also keeps working
through an allocator outage for as long as the blocks it holds last. The
allocator must still record each block durably before handing it out, or a
restart issues it twice.

### Sortable or random

Whether new IDs are close to each other decides where new rows land.

**In one [B-tree](../core-concepts/database-indexing.md#the-b-tree)**, ordered
keys all go to the rightmost leaf page. That page stays in memory, and pages
fill up behind it. Random keys land anywhere. So once the index is larger than
memory, an insert usually reads a page from disk first, and
[pages split](./storage-engines.md#updating-in-place) in the middle. RFC 9562
names this poor locality as a reason for UUIDv7[^rfc9562].

```chart
type: line
title: Inserts that find their leaf page already in memory
subtitle: Model with 100 keys a page and room for 1,000 pages in memory
unit: "%"
labels: ["50k", "100k", "200k", "500k", "1M"]
xLabel: Keys in the index (steps are not evenly spaced)
series:
  - name: Time-ordered
    values: [100, 100, 100, 100, 100]
  - name: Random
    values: [100, 75.8, 37.8, 15.1, 7.6]
source:
  Simulation of leaf pages only,
  `scripts/experiments/unique-id-generation.ts`.
```

_Figure: Random keys are free while the index fits in memory, then the hit rate
falls roughly in proportion to how far it outgrows it._

In the same run, random inserts left pages about 70% full against 100% for
ordered ones[^script]. This matters most in a
[clustered table](../core-concepts/database-indexing.md#where-the-row-lives),
where the leaf pages hold the rows themselves.

**Across shards the preference flips.** Under
[range partitioning](../core-concepts/sharding.md#three-ways-to-map-a-key-to-a-shard),
"all new keys are the largest" means all writes go to the last shard, a
[hot shard](../core-concepts/sharding.md#hot-shards-and-skew). Hashing the key
spreads the writes but gives up range scans by time. Another design partitions
by something else, such as the customer, and keeps the time-ordered ID as the
sort key inside each shard.

**An ID that sorts also tells.** A sequential number in a URL invites trying the
next one. Two of them, taken a day apart, show roughly how many records someone
made in between. A Snowflake ID or UUIDv7 carries its creation time for anyone
to read, and a Snowflake ID its worker number. Random IDs are harder to guess.
Still, the RFC says not to assume any UUID is hard to guess, and never to treat
possession of one as permission. Where security is involved, it recommends
UUIDv4 over timestamped versions[^rfc9562]. Check authorization on every request
whatever the ID looks like.

**64 bits do not fit in a JavaScript number.** A `Number` is exact only up to
2⁵³ − 1, and above it distinct integers can read as the same value[^ecma]. JSON
itself sets no size limit, but warns that only integers in that range
interoperate exactly[^rfc8259]. With 22 bits below the timestamp, a Snowflake ID
passes 2⁵³ just 25 days after its epoch[^script]. Send IDs as strings: X's API
does, and tells clients to use them that way[^xids].

## Trade-offs

| Scheme                | Size      | Coordination        | Order             | Main risk                             |
| --------------------- | --------- | ------------------- | ----------------- | ------------------------------------- |
| Single auto-increment | 32/64 bit | Every insert        | Exact per counter | One writer, a single point of failure |
| Interleaved counters  | 32/64 bit | None after setup    | Per server only   | Adding a writer means reconfiguring   |
| Ticket server         | 64 bit    | Every ID            | Close             | The server's availability and latency |
| Ranges                | 64 bit    | Once per block      | Per block only    | Gaps, a block issued twice after loss |
| Snowflake             | 64 bit    | Worker numbers only | Roughly by time   | Clock stepping back, reused worker ID |
| UUIDv7                | 128 bit   | None                | Roughly by time   | Size, visible creation time           |
| UUIDv4                | 128 bit   | None                | None              | Poor index locality                   |

"Roughly by time" means as close as the machines' clocks agree. An ID from a
machine whose clock is 50 ms slow sorts before IDs made up to 50 ms earlier
elsewhere. Snowflake promised only that order, within a bound. It aimed to keep
two tweets posted within a second of each other within a second of each other in
ID space[^announce]. When order must follow cause, use a
[logical clock](../distributed-coordination/time-and-clocks.md#lamport-clocks),
not an ID.

As a matter of judgment:

- Use the database's own sequence while there is one writer.
- Use UUIDv7 for several writers if 128 bits are acceptable.
- Use a Snowflake layout if the key must be 64 bits and you can assign worker
  numbers safely.
- Use UUIDv4 when the ID must reveal nothing.

## Failure modes

- **Two workers with one number.** A copied config file, or a lease that expired
  under a paused process, can cause this. The symptom is duplicate-key errors,
  or silent overwrites in a store that treats a second write as an update. Claim
  numbers from a coordinator, and keep a unique constraint where the store
  offers one.
- **Epoch exhausted.** The time field overflows on a date you can compute today.
  Choose the epoch near the launch, not 1970, because every year before launch
  is a year of range thrown away.
- **Code that assumes density.** Range blocks, rolled-back transactions, and
  timestamped IDs all leave gaps. PostgreSQL says outright that its sequences
  cannot give gapless numbering[^pg-seq]. A gapless invoice number is a separate
  problem that needs a locked counter.

## In practice

- **Instagram** generates 64-bit IDs inside PostgreSQL. Each has 41 bits of
  milliseconds, 13 bits of logical shard number, and 10 bits from a per-table
  sequence modulo 1,024. So an ID names the shard that holds its
  row[^instagram]. The shard number plays the worker's role, and no ID service
  has to run. The post quotes 41 years of range for the 41 bits[^instagram]. The
  arithmetic above gives 69.7, or 34.8 before a signed column turns
  negative[^script].

## Worked example

**The situation.** An order service takes writes in 3 regions, at a peak of
50,000 orders a second in total. Each region runs up to 32 processes that create
orders. The ID must fit a signed 64-bit column, sort roughly by creation time,
last at least 40 years, and reach a browser. These are givens of the exercise,
not a real system. Your job is to pick the scheme and size it.

**Step 1 — Rule things out.** A shared counter puts a cross-region round trip in
the orders of two regions. Ranges avoid that but break time order between
processes. UUIDv7 meets every requirement except the 64-bit column. That leaves
a Snowflake-style ID. Without the column constraint, you would stop at UUIDv7
and skip the rest.

**Step 2 — Budget the 63 bits.**

| Time / worker / sequence | Range       | Workers | IDs per ms, each |
| ------------------------ | ----------- | ------- | ---------------- |
| 39 / 16 / 8              | 17.4 years  | 65,536  | 256              |
| 41 / 10 / 12             | 69.7 years  | 1,024   | 4,096            |
| 42 / 9 / 12              | 139.4 years | 512     | 4,096            |

The first misses the 40 years[^script]. Take 41 / 10 / 12, because the third row
buys range nobody asked for by giving up workers that you might need.

**Step 3 — Check the load.** 3 × 32 = 96 processes. 50,000 orders a second ÷ 96
≈ 521 per process per second, about 0.5 per millisecond against a limit of
4,096. Even if one process took all of it, that is 50 a millisecond.

**Step 4 — Assign worker numbers.** Split the 10 bits into 2 for the region and
8 for the process. That gives 256 numbers per region, and no region has to ask
another. Within a region, each process leases a free number from the
coordination store, and it stops issuing if it cannot renew the lease. If you
drew the numbers at random instead, there would be a 99.0% chance that two of
the 96 share one[^script].

**Step 5 — Survive the clock.** Keep the last timestamp in memory and refuse
when the clock is behind it. Callers then retry on another process. To cover
restarts, have each process:

- durably reserve time a few seconds ahead
- never issue beyond the reservation
- after a restart, wait until the clock passes the old one

If you store that record with the lease, it also stops a new holder of a worker
number from reusing its predecessor's milliseconds.

**Step 6 — Fix the edges.** Serialize the ID as a JSON string. Do not print it
on a public tracking page: it shows when the order was placed. Give that page a
separate random token.

**What this did not solve.** The order of IDs is only as good as the agreement
between the regions' clocks. Also, if the table is range-sharded by ID, all
inserts still hit one shard. So shard by customer or by a hash of the ID.

**The result.** You get a 41/10/12 ID with 2 region bits and leased process
numbers. It has 69.7 years of range, more than a thousandfold headroom per
process at peak, and no cross-region call on the write path.

## In an interview

**Bring it up when** the design shards a table or accepts writes in more than
one region. Bring it up also when something outside the database creates IDs,
such as a client that must name a record before sending it.

**Say it in one breath:** "A single sequence won't survive sharding, so I'll
generate time-ordered IDs on the application servers. I'd use UUIDv7 if 16 bytes
is fine, or a 64-bit Snowflake layout with leased worker numbers if it isn't."

**Then name the cost:** order is only as good as the clocks, and the ID shows
its creation time. As a range shard key, it also makes a hot shard.

**Expect these follow-ups:**

- How do workers get their numbers?
- What happens when the clock jumps back a second?
- Why not use UUIDv4 as the primary key?

## Self-check

<details>
<summary>A layout has 41 bits of time, 13 of worker, and 9 of sequence. What are its limits?</summary>

About 69.7 years from the epoch, 8,192 workers, and 512 IDs per millisecond per
worker. Compared with 41/10/12, three bits moved from the sequence to the worker
field. That gives eight times the workers and an eighth of the burst rate.

</details>

<details>
<summary>Why do collisions among random IDs become likely near the square root of the space?</summary>

Every pair of IDs is a chance to collide, and _n_ IDs form about _n_²/2 pairs.
The expected number of colliding pairs, _n_²/2*N*, reaches order 1 when _n_ is
near the square root of _N_.

</details>

<details>
<summary>A Snowflake generator refuses to issue IDs when its clock is behind. Why can it still produce duplicates?</summary>

The last timestamp lives in memory. A restart loses it, so if the clock stepped
back in between, the process can reuse milliseconds. Persisting a reserved-until
time closes that gap. The other way to get duplicates is a second process with
the same worker number.

</details>

<details>
<summary>An API returns <code>{"id": 1541815603606036480}</code>. What is wrong?</summary>

The number is above 2⁵³ − 1, so a JavaScript client that parses it as a `Number`
may get a neighboring value. Return the ID as a string.

</details>

## Related

- [Sharding](../core-concepts/sharding.md#choosing-a-shard-key) — why a shard
  key should not only grow, and what that means for an ID used as one.
- [Database Indexing](../core-concepts/database-indexing.md#the-b-tree) — the
  page splits behind the insert-locality argument.
- [Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md) —
  what a timestamp inside an ID can and cannot say about order.
- [Design a URL Shortener](../interview-problems/url-shortener.md) — IDs that
  must also be short, and how to hand them out.

## Sources

[^rfc9562]:
    Davis, Peabody, Leach. "Universally Unique IDentifiers (UUIDs)." RFC 9562,
    IETF, 2024. <https://www.rfc-editor.org/rfc/rfc9562>

[^announce]:
    Twitter. "Announcing Snowflake." X Engineering Blog, 2010.
    <https://blog.x.com/en/engineering/announcing-snowflake>

[^snowflake]:
    Twitter. Snowflake README, `IdWorker.scala`, and `SnowflakeServer.scala`,
    `snowflake-2010` tag.
    <https://github.com/twitter-archive/snowflake/tree/snowflake-2010>

[^flickr]:
    Flickr. "Ticket Servers: Distributed Unique Primary Keys on the Cheap."
    code.flickr.net, 2010.
    <https://code.flickr.net/2010/02/08/ticket-servers-distributed-unique-primary-keys-on-the-cheap/>

[^instagram]:
    Instagram Engineering. "Sharding & IDs at Instagram." 2011.
    <https://instagram-engineering.tumblr.com/post/10853187575/sharding-ids-at-instagram>

[^mysql]:
    Oracle. "Replication Source Options and Variables." MySQL 8.4 Reference
    Manual.
    <https://dev.mysql.com/doc/refman/8.4/en/replication-options-source.html>

[^pg-uuid]:
    PostgreSQL Global Development Group. "UUID Functions." PostgreSQL 18
    documentation. <https://www.postgresql.org/docs/18/functions-uuid.html>

[^pg-seq]:
    PostgreSQL Global Development Group. "CREATE SEQUENCE." PostgreSQL 18
    documentation. <https://www.postgresql.org/docs/18/sql-createsequence.html>

[^ecma]:
    Ecma International. "ECMAScript Language Specification,"
    Number.MAX_SAFE_INTEGER.
    <https://tc39.es/ecma262/multipage/numbers-and-dates.html>

[^rfc8259]:
    Bray. "The JavaScript Object Notation (JSON) Data Interchange Format." RFC
    8259, IETF, 2017. <https://www.rfc-editor.org/rfc/rfc8259>

[^xids]:
    X. "X IDs." X developer documentation.
    <https://docs.x.com/fundamentals/x-ids>

[^script]:
    Computed by `scripts/experiments/unique-id-generation.ts` in this
    repository.
