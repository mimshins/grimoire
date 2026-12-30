---
title: "How Do You Keep a Cache and a Database Consistent?"
summary:
  A product page shows a cached price that someone sometimes edits. The cache
  and database share no transaction, so how long may they disagree, and what
  guarantees that limit?
type: problem
status: reviewed
tags: [caching, databases, distributed-systems]
last-verified: 2026-12-30
requires:
  - ../core-concepts/caching.md
---

# How Do You Keep a Cache and a Database Consistent?

## TL;DR

- No commit covers both systems. What you choose is **how long they may
  disagree**, and whether that has a limit.
- **Write the database, then delete the key.** Let a reader fill the cache only
  while it still holds a **lease**, a one-time token that the delete destroys.
  Keep a **time to live** (TTL), an expiry on each entry, for the delete that
  never happened.
- A short TTL alone cannot be both fresh and useful here. If other programs
  write the table, also delete keys based on the database's change log.

## The problem

"A product page reads the price from a cache. Someone edits the price now and
then. How do you keep the cache and the database consistent?"

The **database** (here [PostgreSQL](../core-technologies/postgresql.md)) is the
authoritative copy. The **cache** (here [Redis](../core-technologies/redis.md),
shared by all application servers) is a faster in-memory copy under keys such as
`price:42`. In
[cache-aside](../core-concepts/caching.md#reading-cache-aside-and-read-through),
a read that misses the cache reads the database and stores the answer. An edit
must change both. A database _transaction_ makes changes succeed or fail
together, but it does not include Redis. So there is always a moment, or a
crash, between the two.

### Where they drift apart

The obvious design is: update the database, then delete the key. Deleting twice
or retrying a delete does no harm[^memcache], but it still fails in two ways.

**A slow reader puts the old price back.**

```mermaid
sequenceDiagram
    accTitle: A slow reader stores the old price after the delete
    accDescr: A reader misses and reads price 10. A writer then commits price 12 and deletes the key, which is still empty. Afterwards the reader stores 10, so the cache says 10 and the database 12.
    participant R as Reader
    participant W as Writer
    participant C as Cache
    participant D as Database
    R->>C: get price:42
    C-->>R: miss
    R->>D: read price
    D-->>R: 10
    W->>D: set price 12, commit
    W->>C: delete price:42
    R->>C: store 10
    Note over C,D: cache 10, database 12
```

_Figure: The delete ran before there was anything to delete. Only expiry will
remove the old price._

Facebook's engineers call this a _stale set_: a cached value that is no longer
the latest one[^memcache].

**The delete is lost.**

```mermaid
sequenceDiagram
    accTitle: The delete is lost after the commit
    accDescr: The cache holds price 10. A writer commits price 12 and crashes before deleting the key. A later reader gets 10 from the cache.
    participant W as Writer
    participant C as Cache
    participant D as Database
    participant R as Reader
    Note over C: holds 10
    W->>D: set price 12, commit
    Note over W: crashes here
    R->>C: get price:42
    C-->>R: 10
```

_Figure: After a crash, the commit stands and the only process that knew about
the delete is gone. A timeout calling the cache can lose the delete too._

### Two obvious fixes that make it worse

**Write the new price into the cache instead of deleting.** The database applies
two edits one after the other, but nothing forces the two cache writes to arrive
in that order. A commits 12, then B commits 14. B stores 14, and then a delayed
A stores 12. The cache is wrong with no crash and no error. Deletes can arrive
in any order and still leave the key empty[^memcache].

**Delete before writing the database.** A reader that misses while the write is
still in progress reads 10 and stores it, and no delete follows. The race above
needs a slow reader, but here any read during the write is enough.

## Requirements

The page shows a price and staff can change it. These are givens of the
exercise:

- 100,000 products and, at peak, 2,000 price reads a second spread evenly over
  them. Even spread is the hardest case for a cache.
- 10,000 price edits a day, about 0.12 a second.
- The database can spare 1,000 price lookups a second, half the peak, so you
  need a cache.
- After an edit, pages show the new price **within 1 second** when nothing is
  broken. An editor who saves and reloads expects to see it.
- When something breaks (an application crash, or the cache is briefly
  unreachable), an old price may survive at most **15 minutes**.

**Assumptions:**

- _A briefly old price on a page is tolerable,_ because checkout reads the price
  from the database inside the order's transaction. So a stale page can annoy,
  but it never charges the wrong amount.
- _All edits go through our application,_ so one program knows which key each
  edit makes wrong. The change-log solution below revisits this.
- _Reads that fill the cache go to the primary,_ the database copy that accepts
  writes. [Failure modes](#failure-modes) shows what a replica changes.

**Out of scope:** browser and network-edge caches, and splitting Redis across
machines.

A cache beside a database is not _linearizable_. A linearizable pair would act
as one copy, so that every read after an edit returns that edit. What you can
get is
[eventual consistency](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually),
and "eventually" is not a number. So we judge each solution by its **worst-case
staleness**: how long after a commit a reader can still get the old price.

## Three solutions

All three read cache-first and give every entry a TTL, after which Redis removes
it. They differ in what an edit does.

### Solution 1 — A short lifetime and nothing else

**Reading:** get `price:42`. On a miss, read the database and store the price
with `EX T`, which expires it after _T_ seconds[^redis-set]. **Editing:** update
the row and commit. The cache is never touched.

**Worst-case staleness.** The lifetime starts when the reader _stores_ the
value, not when it _read_ it. Say a reader reads just before the commit and
stores the value _d_ seconds later. The old price then stays for _T_ more, so
the bound is _d_ + _T_. Usually _d_ is milliseconds, but a paused process
stretches it. With _T_ = 50, a reader that stalls for 3 seconds leaves the old
price up until 53 seconds after its read.

**What _T_ costs.** Shoppers read each product 2,000 ÷ 100,000 = 0.02 times a
second, which is once in 50 seconds. A stored price serves for _T_ seconds, and
the next miss comes on average 50 seconds after it expires. So each product
costs one database read every _T_ + 50 seconds, and all of them together cost
100,000 ÷ (_T_ + 50):

| Lifetime _T_ | Database reads a second | Reads the cache answers |
| ------------ | ----------------------- | ----------------------- |
| 1 s          | 1,961                   | 2%                      |
| 50 s         | 1,000                   | 50%                     |
| 600 s        | 154                     | 92%                     |

The first row comes closest to the 1-second target, and it asks for nearly twice
what the database can spare. The second row just fits, but an editor who saves
and reloads may look at the old price for most of a minute.

**Good at** needing no coordination, so crashes and outside writers change
nothing. **Costs** database load for freshness. **Breaks when** edits must show
sooner than that load allows. A popular entry that expires can also cause a
[cache stampede](../reliability/cache-stampede.md), where many readers miss at
once and all go to the database.

### Solution 2 — Write, delete, and fill only with a lease

Keep the TTL but make it long, 600 seconds, as a safety net. Freshness comes
from deleting on every edit. A _lease_ shuts out the slow reader: it is a
one-time token that the cache holds under the key while one reader fetches the
value. That reader may store its result only if the token is still there.
Facebook added leases to memcached, its cache server, for this[^memcache]. In
Redis, two commands make one.

**Reading `price:42`:**

1. Get the key. A price: done.
2. Nothing: `SET price:42 lease:7f3a NX PX 2000`. `NX` sets only if the key does
   not exist, `PX` expires it after 2,000 ms[^redis-set]. The token goes in
   _before_ the database read.
3. Read the price from the database.
4. Store it only if the key still holds your token. Check and store must be one
   step, so do both in a script, which Redis runs atomically, with no other
   command in between[^redis-eval].

A reader that finds another reader's token waits some tens of milliseconds and
asks again. Then it reads the database without storing the result. This also
keeps a crowd from filling one key together.

**Editing:** update the row, commit, `DEL price:42`, then answer the editor. If
the delete fails, the application retries it and logs it.

Run the first race again with a lease. The reader misses, puts in `lease:7f3a`,
and reads 10. The writer commits 12, and its delete removes the token. When the
reader comes back with 10, its token is gone, so the script stores nothing. The
next reader takes a new token and fetches 12. The slow reader still shows its
own shopper 10, because a lease protects the cache and not a page in progress.

**Why the slow reader cannot win.** Its token went in before its database read.
If that read returned the old price, the commit came later, so the delete came
later still. If the token is still there, the delete removes it, so the cache
refuses the store. If the old value is already stored, the delete removes that
value.

```figure
name: cache-race
alt:
  A price changes from 10 to 12 while a reader fills the cache. You step through
  a slow reader or a crashed writer under four designs. Each step shows the
  database value, the cache value, and whether shoppers see a stale price.
strategy: delete
scenario: slow
guide:
  - "**design** picks what removes old copies. **fault** picks a reader that
    stalls between reading and storing, or a writer that dies between committing
    and deleting."
  - "**The three boxes** show the database, what is under the key (a price, a
    lease token, or nothing), and whether shoppers get the right price. **The
    list** is the order of events."
  - "Step through _delete, no lease_, then _delete + lease_: the late store is
    refused. Then choose the crashed writer and compare solutions 2 and 3."
```

_Figure: A lease closes the race between a reader and a delete. It cannot help
when the delete is never sent._

**Why not a version number?** It helps only while the cache remembers the newer
version. If the cache evicts that entry to free memory, an old fill gets
in[^meta]. A lost lease fails safe, because a reader without its token cannot
store anything.

**Worst-case staleness.** Normally it is the few milliseconds between commit and
delete. If the delete is lost, the cache accepts a fill only within the lease's
2 seconds, and the value then lives 600. So the bound is **602 seconds**. Unlike
_d_ above, the cache itself enforces the 2 seconds.

**Good at** showing edits as soon as the editor gets an answer, with about 92%
of reads from the cache. **Costs** a cache write per miss, a script, and a
delete on every code path that edits a price. **Breaks when** a delete is lost,
or a new script edits the table without one.

### Solution 3 — Also delete from the database's change log

A database writes each committed change, in order, to a log so that it survives
crashes. [Change data capture](../data-and-storage/change-data-capture.md) (CDC)
reads that log and publishes the changes. A small _invalidator_ program receives
them and deletes the matching key. The application still does everything in
solution 2, so edits show at once. The log is a second source of deletes, and it
does not depend on the writer surviving.

```mermaid
flowchart TD
    accTitle: A second delete driven by the change log
    accDescr: The application updates the database and deletes the cache key. A connector reads the database log and passes each committed change to an invalidator, which deletes the key again.
    A[Application] -->|1 update and commit| D[(Database)]
    A -->|2 delete key| C[(Cache)]
    D -->|change log| N[CDC connector]
    N --> I[Invalidator]
    I -->|delete key again| C
```

_Figure: The second delete comes from what the database committed, so a crashed
writer cannot skip it._

**An edit:** the application commits and deletes as before. A connector is the
program that reads the log, for example Debezium reading PostgreSQL. It
publishes the committed row[^debezium], and the invalidator deletes `price:42`,
retrying until the cache accepts the delete. After a failure the connector can
deliver a change twice[^debezium][^pg-slot], which is harmless for a delete.
Facebook also replays lost deletes from the log this way[^memcache]. Delete the
key instead of writing the new value, because a write would race readers that
fill the key. Keep the lease, since this delete races a slow reader like any
other.

**Worst-case staleness.** With the writer alive, it is the same as solution 2.
With the writer dead, it is the _pipeline delay_ from commit to the
invalidator's delete. We assume that delay is under a second while the pipeline
is healthy, and you should measure it. If the pipeline stops, the TTL caps
staleness at 602 seconds again.

**Good at** forgetting no committed change, including manual fixes and bulk
imports. **Costs** two more processes to run. The database also keeps its log
until the connector reads it, so a stopped connector can fill the
disk[^pg-slot]. **Breaks when** the pipeline lags, which quietly drops you back
to solution 2. Alert on its delay.

## Comparison

| Requirement               | 1. Lifetime only   | 2. Delete and lease  | 3. Plus change log     |
| ------------------------- | ------------------ | -------------------- | ---------------------- |
| Fresh within 1 s, healthy | No: 50 s or more   | Yes                  | Yes                    |
| Writer dies after commit  | No different       | Up to 602 s          | Pipeline delay         |
| Within 15 min on failure  | Yes                | Yes                  | Yes                    |
| Database within 1,000 /s  | Only if TTL ≥ 50 s | Yes: about 154 /s    | Yes: about 154 /s      |
| Writers outside the app   | Covered            | Missed until expiry  | Covered                |
| Extra to run              | Nothing            | A script and deletes | Connector, invalidator |

## Recommendation

**Pick Solution 2.** The 1-second requirement rules out a lifetime alone,
because the shortest lifetime the database can afford is 50 seconds. The
15-minute limit on failures is loose enough for a 600-second TTL to cover a lost
delete. So a change-data pipeline would be machinery for a promise you already
keep.

**Choose differently when:**

- **A minute old is fine:** Solution 1 with a 60-second lifetime is the least
  code.
- **A crash must not leave prices old for minutes, or other programs write the
  table:** add Solution 3.

**Do not cache at all** in these cases:

- The read must be the latest (checkout, a balance).
- Keys are rarely read twice[^aws].
- The database can carry the load. At 500 reads a second this page needs no
  cache.

## Failure modes

- **A fill from a lagging replica.** A _read replica_ is a copy of the database
  that applies changes after a delay _L_, its
  [lag](../core-concepts/replication.md#replication-lag). A fill from it can
  store the old price under a valid lease. The writer commits 12 and deletes the
  key, and only then does a reader take its token. The replica still answers 10,
  and no later delete comes to refuse the store. So the bound becomes _L_ + 602
  seconds, even when every delete works. Fill from the primary, which can take
  154 reads a second. Facebook runs in several regions (separate locations), and
  one holds the primary. It sets a marker, a flag that says the local replica
  may be behind for this key, to send such fills to the primary region. It also
  drives deletes from each replica's own log[^memcache].
- **The cache is down.** 2,000 reads a second head for a database that can spare
  1,000. This is worse than a stale price, because the overload can take the
  whole page with it. Cap what goes through and fail the rest fast[^aws].
  Deletes fail too, so entries that survive may be old until they expire.
- **Nobody notices,** because a stale price raises no error. Compare sampled
  keys with the database. Meta built a service to measure inconsistency as a
  client sees it[^meta].

## In an interview

**Open with** two questions: how old may a price be, and does anything charge
money from the cache?

**Say it in one breath:** "You can't update both atomically, so I'll bound the
disagreement. I commit, delete the key, and fill only under a lease, so a slow
reader can't put the old value back. I keep a ten-minute expiry for lost
deletes. If that's too long, I also delete from the change log."

**Expect the follow-up:**

- _Why not two-phase commit,_ which makes several systems commit together? Redis
  does not take part in it. With a cache that did take part, edits would fail
  whenever the cache failed.

## Self-check

<details>
<summary>Why is delete-before-write worse than delete-after-write?</summary>

With delete-before-write, any read during the database write stores the old
value, and no delete follows. With delete-after-write, the failure needs one
reader that reads before the commit and also stores after the delete.

</details>

<details>
<summary>Entries expire after 600 seconds. Why can a price be older than that, and what caps it in solution 2?</summary>

The lifetime starts at the store, not at the database read. The cache accepts a
store only while the 2-second lease lasts. So the price is at most 602 seconds
old, provided the fill reads the primary.

</details>

<details>
<summary>Why delete the key instead of writing the new price into the cache?</summary>

Two cache writes can arrive out of order, so a delayed older price can overwrite
a newer one with no crash and no error. Deletes can arrive in any order and
still leave the key empty.

</details>

<details>
<summary>When is deleting from the change log worth the extra processes?</summary>

When a crash must not leave prices old for minutes, or when other programs write
the table. The log holds every committed change, so those deletes do not depend
on the writer surviving.

</details>

## Related

- [Caching](../core-concepts/caching.md#expiry-and-invalidation) — lifetimes and
  invalidation.
- [Change Data Capture](../data-and-storage/change-data-capture.md) — the
  pipeline behind solution 3.
- [One Key Gets Most of the Traffic. What Do You Do?](./hot-key.md) — when one
  product takes most reads.

## Sources

[^memcache]:
    Nishtala et al. "Scaling Memcache at Facebook." NSDI 2013.
    <https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala>

[^meta]:
    Pan. "Cache made consistent." Engineering at Meta, 2022.
    <https://engineering.fb.com/2022/06/08/core-infra/cache-made-consistent/>

[^redis-set]:
    Redis. "SET" (options `NX`, `EX`, `PX`; locking pattern).
    <https://redis.io/docs/latest/commands/set/>

[^redis-eval]:
    Redis. "Scripting with Lua."
    <https://redis.io/docs/latest/develop/programmability/eval-intro/>

[^debezium]:
    Debezium. "Debezium connector for PostgreSQL."
    <https://debezium.io/documentation/reference/stable/connectors/postgresql.html>

[^pg-slot]:
    PostgreSQL Global Development Group. "Logical Decoding Concepts"
    (Replication slots). PostgreSQL Documentation.
    <https://www.postgresql.org/docs/current/logicaldecoding-explanation.html>

[^aws]:
    Brinkley, Chhabra. "Caching challenges and strategies." Amazon Builders'
    Library, 2019.
    <https://builder.aws.com/content/3K9TeXp6strMiJ4vhakpRD7BQWO/caching-challenges-and-strategies>
