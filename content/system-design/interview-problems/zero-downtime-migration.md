---
title: "How Do You Migrate a Live Database Without Downtime?"
summary:
  Move a busy orders table to a new database while customers keep ordering. The
  hard parts are copying data that is still changing, proving the copy right,
  and being able to go back.
type: problem
status: reviewed
tags: [databases, distributed-systems, deployment, reliability]
last-verified: 2026-12-30
requires:
  - ../core-concepts/replication.md
---

# How Do You Migrate a Live Database Without Downtime?

## TL;DR

- "Without downtime" needs a number: reads never stop, and writes may **wait**
  up to five seconds at the switch, but none fails or is lost.
- For a move that keeps the table's shape, let the database **replicate
  itself**, pause writes, switch, and replicate backwards so you can return.
- If the application writes to both databases, the two can drift apart. To
  prevent that, record each change in the same transaction as the write.
- If the shape must change and many code paths write orders, or customers must
  move a few at a time, build a **change-capture pipeline**.

## The problem

"Our `orders` table has outgrown its PostgreSQL database. Move it to a new one
while customers keep placing orders."

This is a _migration_ from an _old_ database to a _new_ one. The table changes
while you copy it, so by the time the last row arrives, the first rows are out
of date. The moment of the switch is also a risk. If your servers disagree about
when to start writing to the new database, each database ends up with some of
the orders.

## Requirements

**It must** move every order, keep accepting and showing orders meanwhile, and
end with the old table gone. These are givens of the exercise:

- 1 billion orders of about 1 KB each, which is 1 TB of rows. That does not
  count _indexes_, the sorted structures a database keeps to find rows quickly.
- 500 writes (new or changed orders) a second on average, 2,000 at peak.
- Reads never stop. At the switch, writes may be held **at most 5 seconds**, and
  held writes then succeed.
- No order is lost, duplicated, or silently different.
- For one week after the switch we can go back without losing orders.

**Assumptions:**

- _Both databases run PostgreSQL 18 and the table keeps its columns and keys._
  We are moving to get room, not to redesign.
- _The old database already runs with `wal_level = logical`,_ set at an earlier
  planned restart. Solutions 1 and 3 need that setting, and PostgreSQL 18 reads
  it only when the server starts[^pg-wal].
- _Every order has a primary key,_ a value naming exactly one row, so a copy can
  tell which row an update belongs to.
- _Orders change but the business almost never deletes them,_ because it keeps
  its records.
- _A request gives up after 10 seconds,_ so a 5-second hold leaves time to
  finish.

**Why not zero seconds?** The last change must reach the new database before it
takes a write of its own, and in between nobody may write. To remove that gap,
both databases must accept writes, and then you must settle conflicting changes
([multi-leader replication](../core-concepts/replication.md#multi-leader-replication)).
Figma reported about 30 seconds of partial availability, with about 2% of
requests dropped, each time it moved tables to a new PostgreSQL
database[^figma].

## Estimates

**The copy.** Copying existing rows is the _backfill_. It reads from the
database that serves customers. Where our own code does the copy, in Solutions 2
and 3, we _throttle_ it, which means we cap its speed on purpose. We assume a
load test shows that 20 MB/s (20,000 rows a second) is harmless. Then 1 TB =
1,000,000 MB takes 50,000 s, about 14 hours. At 5 MB/s it would take 2.3 days. A
copy of our own that runs that long must survive a restart, and it must be safe
to pause. In Solution 1 the database does the copy, so only a rehearsal gives
its speed. Until then, 20 MB/s stands in for it.

**Catching up.** Writes made during the copy form a _backlog_. If you apply none
of them until the copy ends, that is 500 × 50,000 = 25 million changes. Assume
the new database applies 5,000 a second (measure it in rehearsal). New writes
keep arriving, so the backlog shrinks only by the difference between the two
rates:

- Average load: 25,000,000 ÷ (5,000 − 500) ≈ 5,600 s, about 1.5 hours.
- Peak load: 25,000,000 ÷ (5,000 − 2,000) ≈ 8,300 s, about 2.3 hours.

So the apply rate must stay well above the write rate, or there is never a
moment to switch. The old database also has to store the changes that wait. At
an assumed 2 KB of log per change, that is 50 GB of spare disk.

## Three solutions

All three must copy, keep up, check, and switch, and share three problems.

**The copy races live writes.** Each solution needs a rule that stops this
sequence:

1. The backfill reads order 7 as `unpaid`.
2. The customer pays, and the new database receives `paid`.
3. The older `unpaid` from the backfill arrives on top.

After the switch, the customer may get a reminder for an order that is already
paid.

**Checking the copy.** You have three checks, and each catches something else:

- _Counts_ per range of IDs find missing rows, not wrong ones.
- _Checksums_ find wrong ones. A checksum is a short fingerprint of each range,
  computed on both sides, and it costs about as much as the backfill. If order 7
  is stuck at `unpaid`, it passes the count and fails here.
- _Sampled comparison_ checks random rows field by field. With a million
  samples, you almost surely hit a bad row if one in 100,000 is bad. If only one
  in a million is bad, you hit it about 63 times in 100.

Recheck a mismatch, because the row may only be lagging.

**The point of no return.** Before the switch, abandoning costs nothing. Once
the new database accepts an order, going back would lose it. One hour after the
switch, 500 × 3,600 = 1.8 million changes exist only on the new side, unless you
copy changes _backwards_, from new to old. This _reverse replication_ moves the
point of no return to the day you turn it off. It does not undo bugs: if the new
database gets a wrong total, the reverse copy faithfully carries it back.

### Solution 1 — Replicate and switch

Here the databases do the copying. With PostgreSQL's _logical replication_, the
new database subscribes to the old one. It first copies the existing rows from a
_snapshot_, a frozen view of one instant. Then it applies every later change in
the order the old database committed them[^pg-arch]. The changes come from the
old database's
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log), the
record it already keeps of every change it makes. The copy and the changes join
at one exact point, so old data never lands on new data. If the snapshot holds
order 7 as `unpaid`, the payment is a later change, and it is applied after the
copied row.

Before you start, create the table on the new database by hand. Replication does
not carry table definitions or later changes to them[^pg-limits], so freeze
schema changes. Keep only the primary key, and build the other indexes after the
copy. Figma's copy of terabytes could have taken days or weeks if each row had
to update the indexes. Without them it took hours[^figma]. The built-in copy
also runs like one bulk load[^pg-arch], so you cannot pace it in batches. If it
fails midway, it starts again from the first row[^pg-sync]. Rehearse on a
[restored backup](../reliability/backups.md#a-backup-you-have-restored) to
measure how much load it adds and how long it takes. Then redo the backlog sum
with that time.

**Switching.** Servers reach the database through a _connection pooler_. This is
a small proxy, such as PgBouncer, that shares database connections among many
clients and can hold new requests. PgBouncer pauses a whole database entry of
its configuration, reads included[^pgbouncer]. So give writes an entry of their
own, and send reads through another. You also need a _log sequence number_
(LSN), which is a position in the log. With it you can say "everything up to
here has arrived".

```mermaid
sequenceDiagram
    accTitle: The switch with replication
    accDescr: The operator tells the pooler to hold writes and stops writes on the old database. After the new database reaches the old one's last log position, the operator sets the ID counter. Reverse replication starts, and the operator tells the pooler to send reads and the held writes to the new database.
    participant M as Operator
    participant P as Pooler
    participant O as Old database
    participant N as New database
    Note over O,N: lag is near zero
    M->>P: hold new writes
    M->>O: revoke write access
    O->>N: last changes
    N-->>M: reached the last LSN
    M->>N: set the ID counter
    N->>O: start reverse replication
    M->>P: switch reads and writes
    P->>N: reads
    P->>N: held writes
```

_Figure: Writes wait from the hold to the release. Only one database can be
written to at any moment._

1. Wait until _replication lag_, how far the new database is behind, is near
   zero.
2. Hold writes at the pooler, and let running ones finish, because a cancelled
   write is a failed one. Then revoke write access on the old database, so a
   forgotten script cannot write there. It still answers reads.
3. Wait until the new database passes the old one's LSN[^figma].
4. Fix the ID counter. A _sequence_ is the counter that numbers new rows.
   Replication does not keep it up to date, so new rows would reuse
   numbers[^pg-limits]. The first new order would ask for a number that an old
   order has, and the primary key would refuse it. Set it to the old value plus
   a margin, say a million, and do the same before any return.
5. Drop the forward subscription and start replicating new to old. Turn off the
   initial copy (`copy_data = false`)[^pg-sub], because the old table already
   has the rows. Figma starts its reverse stream here too[^figma].
6. Send reads to the new database, and release the writes to it.

One second of lag is 500 changes, which take a tenth of a second to apply. So
most of the pause is the steps themselves. Script them, and if they are not done
in 5 seconds, give the old database its write access back and release the writes
there.

- **Good at:** little to build. The application only needs separate connections
  for reads and writes. The database keeps the order of changes.
- **Costs:** one switch for everyone at once, between nearly identical tables.
- **Breaks when:** the copy cannot keep up, or the data needs transforming. A
  stalled copy also makes the old database keep log, by default until
  [its disk fills](../data-and-storage/change-data-capture.md#failure-modes).

### Solution 2 — The application writes both

Here the application does the work, so it can transform data on the way. The
obvious version is a _dual write_: after you save an order to the old database,
you save it to the new one. The two databases can then drift apart:

```mermaid
sequenceDiagram
    accTitle: How two plain writes drift apart
    accDescr: Two servers update the same order. The old database applies paid then refunded, but the new database receives refunded first and paid second, so the two end with different values.
    participant A as Server A
    participant O as Old database
    participant B as Server B
    participant N as New database
    A->>O: paid
    B->>O: refunded
    B->>N: refunded
    A->>N: paid
```

_Figure: Every write succeeded, and the old database says refunded while the new
one says paid._

Neither server saw an error, so nothing reports the difference. After the
switch, a support clerk opens the order, reads `paid`, and may refund it a
second time.

A crash between the two writes also leaves only one of them done, and no
ordinary transaction covers two databases. So use a
[transactional outbox](../concurrency-and-transactions/transactional-outbox.md):

1. The transaction that changes the order also adds a row to an _outbox_ table
   in the old database. The database saves both or neither.
2. A _relay_ process reads the outbox and writes to the new database.

Late or repeated deliveries must do no harm. So each order carries a `version`
that rises on every change, and the new database accepts only a higher one. Let
order 7 be `unpaid` at version 1, `paid` at 2, and `refunded` at 3. If
`refunded` arrives first, the late `paid` carries a 2 and is refused. The
backfill obeys the same rule, so its `unpaid` is refused too. Mark deleted
orders with a flag, or a late copy could bring one back. Notion rejected plain
writes to both databases as too flaky. It used an audit log of changes, and a
backfill that skipped newer records[^notion].

**Switching** goes in stages:

1. Write the outbox, then backfill.
2. _Compare reads:_ read both databases, return the old answer, and log any
   difference. This is a
   [parallel run](../../software-engineering/architecture/strangler-fig.md#parallel-run).
3. Move reads a percentage at a time behind a
   [feature flag](../../software-engineering/delivery/feature-flags.md), a
   configuration switch that you can turn off without a new release. A customer
   who just ordered still reads the old database, because it is ahead.
4. Hold writes, drain the outbox, set the ID counter as in Solution 1, and flip.
   The new database becomes the truth and feeds its own outbox back to the old
   one.

Stripe describes a similar staged move between two tables, in which the
application writes both for a while[^stripe].

- **Good at:** changing the shape, since the relay is our code. Reads move
  gradually.
- **Costs:** every place that writes orders must add the outbox row. One
  forgotten script makes a silent gap.
- **Breaks when:** nobody can list all the writers, or the relay is too slow.
  Notion's slow catch-up script cost it a few minutes of downtime[^notion].

### Solution 3 — Change capture, then move in slices

[_Change data capture_](../data-and-storage/change-data-capture.md) (CDC) reads
every committed change from the database's log and publishes it as a stream. A
program of ours transforms each change and writes it to the new database. No
write path in the application changes. Every write reaches the log, so the
pipeline also captures the writes of a script that everyone forgot.

The backfill runs alongside in small chunks ordered by ID. Netflix's DBLog
avoids the race without locking the table[^dblog]. It works like this:

1. It writes a marker into the log.
2. It reads a chunk.
3. It writes a second marker.
4. It drops any chunk row that changed between the two markers, because the
   stream has the newer value of that row.

If order 7 is paid between the markers, the chunk may still say `unpaid`, so its
row is dropped and the stream brings `paid`. If the payment comes after the
second marker, the chunk's `unpaid` is written first and `paid` follows it.

Here you switch one
[_tenant_](../security/multi-tenancy.md#moving-and-deleting-a-tenant) at a time.
A tenant is a slice of data that the application uses together, here the orders
of one shop. We assume almost no query spans shops. A _routing table_ says which
database owns each shop.

```mermaid
flowchart TD
    accTitle: Moving shops one at a time with change capture
    accDescr: The application looks up each shop in a routing table and writes to the database that owns it. A change pipeline copies each shop's changes from its owning database to the other one, forwards before the shop moves and backwards after.
    A[Application] --> R{Routing table:<br/>who owns this shop?}
    R -->|not moved| O[(Old database)]
    R -->|moved| N[(New database)]
    O -->|changes| P[Change pipeline]
    N -->|changes| P
    P -->|to the other side| O
    P -->|to the other side| N
```

_Figure: Each shop has one owner at a time. Its changes flow from the owner to
the other database, so moving it back stays possible._

To move a shop:

1. Hold its writes.
2. Wait until the pipeline passes the old database's last position.
3. Flip its routing entry.
4. Release the writes.

Start with a test shop, then 1% of shops, then more. The pipeline copies in both
directions, so it tags what it writes and skips tagged changes. Without the tag,
one change would circle forever.

Both databases also number new orders during these weeks. Give each its own
range of IDs, above every existing ID. Cap the old database's counter below the
new range. Otherwise two shops' orders could get the same number, and the copy
of one would collide with the other.

- **Good at:** a mistake hits one slice, which you can move back.
- **Costs:** the most to build, because you need a capture tool, a stream, a
  consumer, and a routing table. Both databases serve for weeks, and in either
  one, a report over all shops sees some of them slightly late.
- **Breaks when:** there are no clean slices. If an order's transaction also
  updates stock that all shops share, that transaction ends up split across two
  databases.

## Comparison

| Requirement              | 1. Replicate and switch  | 2. Application writes both      | 3. Capture and slices          |
| ------------------------ | ------------------------ | ------------------------------- | ------------------------------ |
| Held writes under 5 s    | Yes, one pause for all   | Yes, if the outbox drains       | Yes, one small pause per shop  |
| Nothing lost or changed  | Database keeps the order | Only if every writer complies   | Log sees every write           |
| Back within a week       | Reverse replication      | Reverse outbox                  | Per shop, by routing table     |
| Application changes      | Almost none              | Every write path, plus reads    | Routing by shop                |
| Change the table's shape | Barely                   | Yes                             | Yes                            |
| A mistake hits           | Every order              | Reads by percentage, writes all | One slice                      |
| Extra parts to run       | A subscription           | Outbox and relay                | Capture, stream, consumer, map |

## Recommendation

**Pick Solution 1.** The deciding requirement is that no order is lost or
altered while the shape stays the same. The database's own replication keeps the
order of changes with no application code, so there is the least of our own code
to get wrong. With checks before the switch and reverse replication after it,
the design meets every requirement. Afterwards, revoke access to the old table,
and wait before you drop it.

**Choose differently when:**

- **The shape changes too.** Solution 2 if a few known code paths write orders,
  Solution 3 if many do.
- **One switch for everyone is too risky.** Solution 3.
- **The table is small, and a few minutes of downtime are fine.** Stop writes,
  copy, check, switch. At 20 MB/s, five minutes copy only 6 GB, and our 1 TB
  would take 14 hours.

### When only the shape changes, in one database

Then you do not need to move anything. Use
[expand and contract](../core-concepts/data-modeling.md#schema-evolution), which
adds the new form beside the old one and removes the old form only at the end:

1. Add the new column.
2. Write both columns in one transaction.
3. Backfill in batches.
4. Switch reads.
5. Stop writing the old column, and drop it later.

The danger is the _lock_, which makes one statement wait for another. Unless
documented otherwise, `ALTER TABLE` takes the `ACCESS EXCLUSIVE` lock, which
blocks even reads[^pg-alter][^pg-locks].

| Statement                            | On a large table                                 | Safer                                   |
| ------------------------------------ | ------------------------------------------------ | --------------------------------------- |
| Add a column with a constant default | Quick, no rewrite[^pg-alter]                     | Only needs `lock_timeout`, see below    |
| Change a column's type               | Usually rewrites[^pg-alter]                      | Expand and contract                     |
| Add a `CHECK` every row must satisfy | Scans while blocking reads and writes[^pg-alter] | `NOT VALID`, then `VALIDATE`[^pg-alter] |
| `CREATE INDEX`                       | Blocks writes[^pg-locks]                         | `CREATE INDEX CONCURRENTLY`             |

To _rewrite_ a table is to make a new copy of it, which takes longer as the
table grows. `NOT VALID` applies the rule to new writes and skips the check of
old rows, and `VALIDATE` checks those later[^pg-alter]. `CONCURRENTLY` builds
the index while writes continue, but the build takes much longer[^pg-index].

Even a quick statement can cause an outage. While it waits behind a slow query
for its lock, later queries queue behind _it_. Say a report reads `orders` for
40 seconds, and an `ALTER TABLE` that needs only a moment arrives just after it
starts. Customers could read beside the report, but they cannot pass the waiting
`ALTER TABLE`. So the table is closed for about 40 seconds. GoCardless had about
15 seconds of API downtime this way. Set `lock_timeout`, so the statement gives
up and you can retry it[^gocardless].

## In an interview

**Open with:** How long may writes pause? Does the shape change? Must we be able
to go back?

**Say it in one breath:** "The shape stays the same, so I'll replicate from the
database's log and verify the copy. Then I'll hold writes for a few seconds
while lag drains, move the ID counter, and switch. I'll replicate backwards
until I trust the new database."

## Self-check

<details>
<summary>The apply rate drops to 1,800 changes a second. What happens?</summary>

At average load the backlog still shrinks by 1,300 a second. At peak it grows by
200 a second, so wait for a quiet time and switch after the backlog drains.

</details>

<details>
<summary>After switching, you add a required column to the new table. Can you still go back?</summary>

Not safely. The old table lacks the column, so either the reverse stream fails
or you lose data when you return. Delay such changes until the week is over.

</details>

<details>
<summary>Why not save each order to the old database and then to the new one?</summary>

The two writes can arrive in a different order on each database, so one says
`paid` and the other `refunded`. A crash between them leaves only one done. An
outbox row in the same transaction, plus a `version` on each order, avoids both.

</details>

<details>
<summary>Why must you set the ID counter before the new database takes writes?</summary>

Replication does not copy the sequence, so the new database would start over and
reuse numbers. Set it to the old value plus a margin, and do the same before any
return.

</details>

## Related

- [Change Data Capture](../data-and-storage/change-data-capture.md) — reading
  changes from the log, and what a stalled reader costs.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — the fix for dual writes.
- [Replication](../core-concepts/replication.md) — lag and replication logs.

## Sources

[^figma]:
    Liang. "The growing pains of database architecture." Figma, 2023.
    <https://www.figma.com/blog/how-figma-scaled-to-multiple-databases/>

[^pg-wal]:
    PostgreSQL Global Development Group. "Write Ahead Log: wal_level."
    PostgreSQL 18 Documentation, section 19.5.
    <https://www.postgresql.org/docs/18/runtime-config-wal.html#GUC-WAL-LEVEL>

[^pgbouncer]:
    PgBouncer. "Usage: PAUSE." PgBouncer documentation, 2026.
    <https://www.pgbouncer.org/usage.html>

[^pg-sub]:
    PostgreSQL Global Development Group. "CREATE SUBSCRIPTION." PostgreSQL 18
    Documentation.
    <https://www.postgresql.org/docs/18/sql-createsubscription.html>

[^pg-arch]:
    PostgreSQL Global Development Group. "Logical Replication: Architecture."
    PostgreSQL 18 Documentation, section 29.9.
    <https://www.postgresql.org/docs/18/logical-replication-architecture.html>

[^pg-sync]:
    PostgreSQL Global Development Group. "tablesync.c: initial table data
    synchronization." PostgreSQL 18 source code.
    <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/replication/logical/tablesync.c>

[^pg-limits]:
    PostgreSQL Global Development Group. "Logical Replication: Restrictions."
    PostgreSQL 18 Documentation, section 29.8.
    <https://www.postgresql.org/docs/18/logical-replication-restrictions.html>

[^notion]:
    Fidalgo. "Herding elephants: lessons learned from sharding Postgres at
    Notion." Notion, 2021.
    <https://www.notion.com/blog/sharding-postgres-at-notion>

[^stripe]:
    Xu. "Online migrations at scale." Stripe, 2017.
    <https://stripe.com/blog/online-migrations>

[^dblog]:
    Andreakis, Papapanagiotou. "DBLog: A Watermark Based Change-Data-Capture
    Framework." 2020. <https://arxiv.org/abs/2010.12597>

[^pg-alter]:
    PostgreSQL Global Development Group. "ALTER TABLE." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/sql-altertable.html>

[^pg-index]:
    PostgreSQL Global Development Group. "CREATE INDEX." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/sql-createindex.html>

[^pg-locks]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    Documentation, section 13.3.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^gocardless]:
    Sinjakli. "Zero-downtime Postgres migrations - the hard parts." GoCardless.
    <https://gocardless.com/blog/zero-downtime-postgres-migrations-the-hard-parts/>
