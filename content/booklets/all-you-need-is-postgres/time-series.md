---
title: Time-series
summary:
  How to keep a table that only grows, by cutting it into weeks, rolling old
  data up into hours, and dropping what's left without a single dead row.
type: role
status: reviewed
tags: [postgresql, partitioning, time-series]
last-verified: 2026-12-30
chapter: 16
terms:
  time-series: "#the-problem"
  retention: "#requirements"
  partition: "#a-table-made-of-weeks"
  partition pruning: "#a-table-made-of-weeks"
  default partition: "#rows-that-belong-nowhere"
  BRIN: "#1-one-table-and-a-tiny-index"
  correlation: "#1-one-table-and-a-tiny-index"
  rollup: "#old-questions-need-less-detail"
  late data: "#a-rollup-that-can-change-its-mind"
  hypertable: "#3-timescaledb-or-pg_partman"
  continuous aggregate: "#3-timescaledb-or-pg_partman"
  pg_partman: "#3-timescaledb-or-pg_partman"
---

# Time-series

## TL;DR

- Deleting old rows is the expensive way to forget. Cut the table into weeks,
  and forgetting a week is one `DROP TABLE`.
- Make partitions weeks ahead, from a schedule. Keep a default partition for
  what nobody planned, and an alert on the rows in it.
- Before a week goes, keep its hours. Four weeks of positions take 385 MB, and
  the same weeks as hourly rollups take 12 MB.
- Data arrives late. Note which hours were written to, and compute those again
  from the raw rows.
- For a table that arrives in time order, a BRIN index of a few dozen kilobytes
  can stand in for a B-tree hundreds of times its size.

## The problem

Ines started the delete before she went to bed, so that it would be over by
breakfast. It's breakfast now, and the statement is still running. The disk it
was supposed to rescue was 91% full last night. This morning it's 94%.

```sql
DELETE FROM courier_positions
WHERE recorded_at < now() - interval '28 days';
```

Every courier's phone reports where it is, all day long. Nobody ever changes one
of these rows, hardly anyone reads one that is older than an hour, and there are
always more of them. Data like that, measurements that carry the time they were
taken, is called a _time-series_. On our platform it's one table,
`courier_positions`, and it's the largest we have.

The delete ends at twenty to nine. Marit from courier operations calls at nine.
The couriers' tax returns are due, and those who ride their own bikes can claim
the kilometers. Could Ines send her everyone's kilometers for the year?

Ines has four weeks of them. She kept every position since January for as long
as nobody wanted it, and threw them out the night before somebody did.

This is where most teams go shopping. InfluxDB is built for measurements with a
timestamp. You give a database a retention period, and expired data disappears
without anyone writing a `DELETE`.[^influx] It would also be one more system to
run. And the kilometers belong to couriers, whose names and vehicles would still
be in Postgres.

```mermaid
flowchart LR
  accTitle: Courier positions before and after this chapter
  accDescr: Before, phones send positions to InfluxDB, while couriers live in Postgres, and the reports have to ask both. After, positions go to weekly partitions in Postgres, a job rolls them up into hours, and reports ask one database.
  subgraph Before
    C1[Phones] --> I1[(InfluxDB)]
    I1 --> R1[Reports]
    P1[(Couriers)] --> R1
  end
  subgraph After
    C2[Phones] --> P2[(Weeks of positions)]
    P2 -->|every 5 minutes| H2[(Hours, kept for years)]
    H2 --> R2[Reports]
  end
```

_Figure: The positions can go after four weeks, because what the reports need
has moved on to a smaller table._

## Requirements

- Tomasz's map shows the last ten minutes of every courier, and it can't wait.
- Positions are kept for 28 days, in case of a dispute. How long you keep data
  is its _retention_.
- Removing old positions doesn't hold up new ones, and gives the disk space
  back.
- Kilometers per courier are kept for years, by the hour.
- Phones go through tunnels. A position that arrives hours or days late still
  counts. One that's more than 28 days late doesn't.

We assume that a position never changes once it's written. The kilometers are
the straight lines between positions a minute apart, so they come out a little
short of the road. Marit knows. She would rather explain that to the tax office
than the opposite.

## How it works

### What a delete costs

Our copy of the data holds four weeks at one position a minute, so nothing here
will take you all night. What the delete does is the same, though, and that we
can count:

```sql
BEGIN;
EXPLAIN (ANALYZE, WAL, COSTS OFF)
DELETE FROM courier_positions
WHERE recorded_at < timestamptz '2026-11-02 00:00+00';
ROLLBACK;
```

```text
 Delete on courier_positions (actual time=136.585..136.586 rows=0.00 loops=1)
   Buffers: shared hit=447230 read=6982 dirtied=3258
   WAL: records=442863 fpi=3258 bytes=50620428 buffers full=5667
   ->  Bitmap Heap Scan on courier_positions (... rows=442863.00 loops=1)
         ...
```

Look at the line that starts with `WAL`. There are 442,863 rows to remove, and
exactly as many records in the write-ahead log. Postgres visits each row, marks
it as deleted, and logs that it did. That makes 51 MB of log, to get rid of 27
MB of positions.

And they aren't gone. A deleted row stays on its page until vacuum comes for it,
and vacuum has to go through the primary key as well, to take out its entries.
Even then the file rarely gets shorter. The space is free for new rows in the
same table, and the operating system only gets it back if the last pages of the
file happen to be empty.[^vacuum] In a table that arrives in time order, the
oldest rows are at the front. So Ines's delete wrote a night's worth of log to a
disk that was short of space, and gave none of it back.

### A table made of weeks

What if last month were a table of its own? Then you'd drop it. That deletes its
files, and Postgres doesn't have to look at a single row.

Postgres can arrange that and still show you one table. You declare the table
with a rule and no storage, and attach ordinary tables to it, each of which
holds a range. Such a table is a _partition_:

```text One table for the queries, one file per week for the disk
              courier_positions   (no rows of its own)
                                ↓
┌──────────────┬──────────────┬──────────────┬──────────────┬─────────┐
│ 2 Nov        │ 9 Nov        │ 16 Nov       │ 23 Nov       │ default │
│ to 9 Nov     │ to 16 Nov    │ to 23 Nov    │ to 30 Nov    │         │
│ ▓▓▓▓▓▓▓▓▓▓▓▓ │ ▓▓▓▓▓▓▓▓▓▓▓▓ │ ▓▓▓▓▓▓▓▓▓▓▓▓ │ ▓▓▓▓▓▓▓▓     │ (empty) │
└──────────────┴──────────────┴──────────────┴──────────────┴─────────┘
  DROP TABLE                                   today's INSERTs
```

_Figure: New rows arrive at one end and old ones leave at the other, and the two
never touch the same file._

An `INSERT` into `courier_positions` goes to the week it belongs to. A range
includes its lower bound and excludes its upper one,[^partition] so midnight on
Monday belongs to the new week and nothing falls between two.

Queries gain from it too. If the `WHERE` clause limits `recorded_at`, the
planner compares that with the bounds and leaves out the weeks that can't have a
match. That's _partition pruning_, and it needs no index.[^partition] It does
need the condition. A query that doesn't mention the time has to visit every
week, and we'll see one that suffers from it.

One rule decides whether you can partition a table at all. The primary key has
to include the partition column, because each partition has its own index and
can only watch over its own rows.[^partition] Ours is
`(courier_id, recorded_at)`, so we're lucky. A table with a plain `id` would
have to give up the guarantee that the `id` is unique across all weeks.

### Old questions need less detail

Marit doesn't want 4,382,138 positions. She wants a number per courier. Tomasz
wants the positions, but only the newest. The older the data gets, the coarser
the questions about it become, and the table should follow them. A _rollup_ is a
row that sums up many. Four weeks of our positions make 97,041 of them, one per
courier and hour.

From hours you can make days, months, and tax years with a `sum`. From days you
could never get back to hours, and you couldn't move the start of a day to
another time zone either. So roll up to the finest grain that anybody will ask
for, and leave the rest to the query.

## Three solutions

### 1. One table and a tiny index

Before we cut anything up, let's see how far one table gets. Tomasz's map needs
the last ten minutes. The primary key starts with the courier, so it isn't made
for that question:

```sql
EXPLAIN (ANALYZE, COSTS OFF)
SELECT courier_id, recorded_at, latitude, longitude FROM courier_positions
WHERE recorded_at BETWEEN '2026-11-27 18:50+00' AND '2026-11-27 19:00+00';
```

```text
 Bitmap Heap Scan on courier_positions (... rows=3671.00 loops=1)
   Heap Blocks: exact=28
   Buffers: shared hit=1804 read=491
   ->  Bitmap Index Scan on courier_positions_pkey (... rows=3671.00 loops=1)
         Index Searches: 601
         Buffers: shared hit=1803 read=464
```

`Index Searches: 601` is version 18 skipping through the key, one search per
courier, instead of reading all of it
([chapter 4](./indexes-explain-optimization.md)). That's clever, and it's still
2,295 pages for rows that fit on 28. Every new courier adds a few more.

A B-tree on `recorded_at` would fix that, for 29 MB and some extra work on every
insert. But look at what we know about this table. Positions arrive in the order
in which they happen, so rows from the same ten minutes sit on neighboring
pages. A B-tree would tell us, 4.4 million times over, what we could have
guessed.

A _BRIN_ index, short for block range index, writes down one line per group of
neighboring pages: the smallest and the largest value in there.[^brin]

```sql
CREATE INDEX courier_positions_time_idx ON courier_positions
  USING brin (recorded_at) WITH (pages_per_range = 32);

SELECT indexrelid::regclass AS index,
       pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_index WHERE indrelid = 'courier_positions'::regclass;
```

```text
           index            |  size
----------------------------+--------
 courier_positions_pkey     | 173 MB
 courier_positions_time_idx | 48 kB
```

The map's query now reads that index, finds the ranges that could contain the
last ten minutes, and goes through their pages:

```text
 Bitmap Heap Scan on courier_positions (... rows=3671.00 loops=1)
   Rows Removed by Index Recheck: 355
   Heap Blocks: lossy=30
   Buffers: shared hit=35
   ->  Bitmap Index Scan on courier_positions_time_idx (... rows=300.00 loops=1)
         Buffers: shared hit=5
```

```text The last lines of the BRIN index, and the question they answer
 pages            from    to       could it hold 18:50 to 19:00?
 32064 to 32095   18:03   18:14    no, skip
 32096 to 32127   18:14   18:25    no, skip
 32128 to 32159   18:25   18:36    no, skip
 32160 to 32191   18:36   18:48    no, skip
 32192 to 32221   18:48   19:00    yes, read all 30 pages
```

_Figure: The index can't say where a row is. It says where not to look, which in
this table is nearly everywhere._

`lossy` means that the index named whole pages, so Postgres checks every row on
them and throws away the ones that don't match. The last range begins at 18:48,
so here that was 355 rows from just before 18:50. That is the price, and it's
small. 35 pages, from an index that would fit on a floppy disk thirty times.

The default is 128 pages per range.[^createindex] For ten minutes, the planner
didn't trust an index that coarse and went back to the primary key, so if yours
is ignored, try smaller ranges first. And watch the new end of the table, which
is all that Tomasz looks at. A range that was started since the last vacuum has
no entry yet, so every query has to read it. With `autosummarize` on, a range
that has filled up gets its entry from autovacuum, without waiting for a vacuum
of the table.[^brin] We turn it on in the next solution.

All of this depends on the order on disk. The _correlation_ of a column says how
well the order of its values agrees with the order of the rows, from -1 to
1.[^stats] Ours is perfect:

```sql
SELECT correlation FROM pg_stats
WHERE tablename = 'courier_positions' AND attname = 'recorded_at';
```

```text
 correlation
-------------
           1
```

It doesn't stay perfect if you delete. Vacuum frees the space of the old rows,
and Postgres puts new ones into the holes at the front of the file. Now those
ranges begin in October and end in December, and no question about November can
rule them out. In [`reused-space.sql`](./code/timeseries/reused-space.sql) we do
that to the positions of 150 couriers. The correlation falls to 0.46, and a
query for one hour in the middle goes from 128 pages to 896. `REINDEX` repairs
that query, because the index was still counting the deleted rows. The front of
the table stays mixed.

So the BRIN index is a lovely answer to half of the requirements. It fits a
table you only ever add to. The moment you delete from it, the delete costs what
it always did, and slowly takes the index with it.

### 2. Weekly partitions and hourly rollups

This is the one to run in production. It has three moving parts: weeks that are
made in advance, hours that are rolled up as positions come in, and old weeks
that are dropped. All of it is in
[`timeseries/schema.sql`](./code/timeseries/schema.sql). Load it, and we'll go
through it. It copies the table, so give it a moment:

```sh
docker compose exec db psql -U delivery -f /code/timeseries/schema.sql
```

You now have the same table, with the same name, columns, and primary key. No
query in this book has to change. Underneath, it looks different:

```sql
SELECT name, from_at::date, until_at::date, pg_size_pretty(bytes) AS size
FROM position_partitions
WHERE from_at < '2026-12-07' ORDER BY from_at;
```

```text
            name            |  from_at   |  until_at  | size
----------------------------+------------+------------+-------
 courier_positions_20261026 | 2026-10-26 | 2026-11-02 | 39 MB
 courier_positions_20261102 | 2026-11-02 | 2026-11-09 | 94 MB
 courier_positions_20261109 | 2026-11-09 | 2026-11-16 | 93 MB
 courier_positions_20261116 | 2026-11-16 | 2026-11-23 | 93 MB
 courier_positions_20261123 | 2026-11-23 | 2026-11-30 | 66 MB
 courier_positions_20261130 | 2026-11-30 | 2026-12-07 | 56 kB
```

`position_partitions` is a small view of ours over the catalog. The catalog
stores the bounds as text, `FOR VALUES FROM (…) TO (…)`, and the view turns that
back into times.

The map's query, unchanged, goes straight to one week. It reads 63 pages, and
its plan doesn't mention the other weeks at all.

Each week has its own BRIN index, and here it can't go stale. A week that nobody
deletes from has no holes to fill.

#### Getting there with a live table

`schema.sql` locks the table while it copies 4.4 million rows. On your laptop
that's a few seconds. On a table that took all night to delete from, it's an
outage.

You can't turn a table into a partitioned one, but you can attach it to one as a
partition.[^partition] So put the old table under the new one, whole, and let
only new weeks be weeks. Your copy is past this point, so read it and don't
paste it:

```sql
SET lock_timeout = '2s';
ALTER TABLE courier_positions ADD CONSTRAINT until_december
  CHECK (recorded_at < '2026-12-07 00:00+00') NOT VALID;
ALTER TABLE courier_positions VALIDATE CONSTRAINT until_december;

BEGIN;
ALTER TABLE courier_positions RENAME TO courier_positions_old;
CREATE TABLE courier_positions (
  LIKE courier_positions_old,
  PRIMARY KEY (courier_id, recorded_at),
  FOREIGN KEY (courier_id) REFERENCES couriers (id)
) PARTITION BY RANGE (recorded_at);
ALTER TABLE courier_positions ATTACH PARTITION courier_positions_old
  FOR VALUES FROM (MINVALUE) TO ('2026-12-07 00:00+00');
ALTER TABLE courier_positions_old DROP CONSTRAINT until_december;
CREATE TABLE courier_positions_default
  PARTITION OF courier_positions DEFAULT;
COMMIT;
```

Attaching a table normally means reading it from end to end, to make sure that
every row is inside the bounds. The constraint has already proved that, so the
scan is skipped.[^alter] And proving it, in the `VALIDATE`, is the step that
lets everyone else keep reading and writing
([chapter 3](./writing-data-and-schemas.md)). What's left inside the transaction
only touches the catalog, but it locks both `courier_positions` and `couriers`
against everyone until it commits. One long report on either would make it wait,
with the whole city behind it. Hence the timeout: if it fails, try again.

Two things don't come along. The new table has none of the old one's grants, so
repeat them inside the transaction, or the phones get "permission denied". And a
view follows the table it was made on, whatever that's called now. Create your
views again, or they will quietly stop at the boundary.

The boundary has to be ahead of you, or the first new row violates the
constraint. It also decides when the disk gets better. The old table goes in one
piece once its last day is 28 days old, which here is 4 January, and nothing is
freed before that. Create the BRIN index last, or beforehand on the old table
with `CONCURRENTLY` if writes can't wait for it.

You can rehearse the switch with
[`attach-old.sql`](./code/timeseries/attach-old.sql), which rolls back at the
end. It needs a fresh seed, because by now your table has been partitioned.

#### Weeks before they're needed

Somebody has to make next week. `make_position_partitions` loops over the weeks
between two moments, and for each one that's missing it runs the likes of:

```sql
CREATE TABLE courier_positions_20261207
  (LIKE courier_positions INCLUDING ALL);
ALTER TABLE courier_positions ATTACH PARTITION courier_positions_20261207
  FOR VALUES FROM ('2026-12-07 00:00+00') TO ('2026-12-14 00:00+00');
```

There is a shorter way to write that, `CREATE TABLE … PARTITION OF`. It takes an
`ACCESS EXCLUSIVE` lock on the parent, so every reader and writer waits for it,
and it waits for every reader and writer. `ATTACH` makes do with a weaker lock
on the parent that lets both carry on.[^partition] The function also runs with
`SET timezone = 'UTC'`. Without it, a session in Berlin would make weeks that
begin an hour earlier than the ones before, and Postgres would refuse them
because they overlap.

We chose weeks. You drop whole partitions, so you keep up to 7 days more than
you promised. With days you'd keep one, and have 30 partitions for a month. Both
are fine. Hours would give you hundreds, and planning takes longer and needs
more memory the more of them are left after pruning.[^partition]

#### Rows that belong nowhere

One day the job that makes the weeks will not have run. Without a partition for
it, a row is an error:

```text
ERROR:  no partition of relation "courier_positions" found for row
```

At midnight on Sunday, every phone in the city would get that error at once. So
there's a _default partition_, which takes whatever fits nowhere else. A phone
whose clock says 2037 ends up there as well.

It makes a promise to every other partition, though. A new one can only be
attached if the default holds no row that belongs in it, and Postgres locks the
default partition and reads it to find out. An empty one is read quickly. Now
lose a week, and let a position fall into the gap:

```sql
BEGIN;
DROP TABLE courier_positions_20261130;
INSERT INTO courier_positions
VALUES (4, '2026-12-01 10:00+00', 52.5, 13.4);
CREATE TABLE courier_positions_20261130 PARTITION OF courier_positions
  FOR VALUES FROM ('2026-11-30 00:00+00') TO ('2026-12-07 00:00+00');
ROLLBACK;
```

```text
ERROR:  updated partition constraint for default partition
        "courier_positions_default" would be violated by some row
```

Our function expects this. It locks the default partition, moves the strays into
the new table, and attaches it. The lock comes first for a reason. Without it, a
phone that reports between the move and the attach leaves one more stray, and
the attach fails. With it, that phone waits, and may then get an error of its
own, because the partition it was waiting for no longer takes this week. The
position isn't stored. So the gateway has to send a failed insert again.

#### A rollup that can change its mind

The obvious rollup runs at five past every hour and sums up the hour before.
Then a phone comes out of a tunnel at ten past, and its positions are never
counted. Run it an hour later, and you miss the phone that was off overnight.
Whatever delay you choose, some _late data_ will be later.

So don't guess. Write down what was touched. A trigger on `courier_positions`
leaves a note for each courier and hour that somebody wrote to:

```sql
INSERT INTO position_changes (courier_id, hour)
SELECT DISTINCT n.courier_id, date_trunc('hour', touched.at)
FROM new_rows AS n
CROSS JOIN LATERAL (
  VALUES (n.recorded_at), (n.recorded_at + interval '5 minutes')
) AS touched (at);
```

`new_rows` holds all rows of the statement, so 300 phones in one `INSERT` run
the trigger once. The five minutes are there because of the way we measure. The
first step of an hour begins at the last position of the hour before, so a late
position at 10:59 changes the distance at 11 o'clock too.
[Chapter 2](./aggregation-windows-ctes.md) decided that a longer silence than
five minutes ends a shift, and we don't draw a line across that.

Every five minutes, `roll_up_positions` picks up the notes and computes those
hours again, from all of their positions:

```sql
WITH changes AS (
  DELETE FROM position_changes AS c
  USING position_partitions AS p
  WHERE c.hour >= p.from_at AND c.hour < p.until_at
  RETURNING c.courier_id, c.hour
), hours AS (
  SELECT DISTINCT courier_id, hour FROM changes ORDER BY hour
)
INSERT INTO position_rollups AS r
  (courier_id, hour, pings, meters, first_at, last_at)
SELECT h.courier_id, h.hour, s.pings, s.meters, s.first_at, s.last_at
FROM hours AS h
CROSS JOIN LATERAL (
  -- count the positions of this hour, and add up the steps between them
) AS s
ON CONFLICT (courier_id, hour) DO UPDATE
SET pings = EXCLUDED.pings, meters = EXCLUDED.meters, ...;
```

It replaces the old numbers and doesn't add to them. Compute an hour with 60
positions twice, and the row says 60 both times, where adding would make it 120.
That makes it safe to repeat, and it's what lets a late position correct an hour
that everyone thought was finished.

Try it on Emil Ek, courier 4, who rode until 12:59 today:

```sql
SELECT hour, pings, round(meters) AS meters, first_at::time, last_at::time
FROM position_rollups
WHERE courier_id = 4 AND hour >= '2026-11-27 00:00+00'
ORDER BY hour;
```

```text
          hour          | pings | meters | first_at | last_at
------------------------+-------+--------+----------+----------
 2026-11-27 10:00:00+00 |    40 |    964 | 10:20:00 | 10:59:00
 2026-11-27 11:00:00+00 |    60 |   1483 | 11:00:00 | 11:59:00
 2026-11-27 12:00:00+00 |    60 |   1483 | 12:00:00 | 12:59:00
```

It wasn't quite over at 12:59. He had gone into the tunnel, and at seven in the
evening his phone finally delivers six more positions:

```sql
BEGIN;
INSERT INTO courier_positions
SELECT courier_id, recorded_at + m * interval '1 minute',
       latitude + m * 0.002, longitude
FROM courier_positions, generate_series(1, 6) AS m
WHERE courier_id = 4 AND recorded_at = '2026-11-27 12:59+00';

SELECT * FROM position_changes;
SELECT roll_up_positions();
SELECT hour, pings, round(meters) AS meters, first_at::time, last_at::time
FROM position_rollups
WHERE courier_id = 4 AND hour >= '2026-11-27 12:00+00'
ORDER BY hour;
ROLLBACK;
```

```text
 courier_id |          hour
------------+------------------------
          4 | 2026-11-27 13:00:00+00

 roll_up_positions
-------------------
                 1

          hour          | pings | meters | first_at | last_at
------------------------+-------+--------+----------+----------
 2026-11-27 12:00:00+00 |    60 |   1483 | 12:00:00 | 12:59:00
 2026-11-27 13:00:00+00 |     6 |   1336 | 13:00:00 | 13:05:00
```

Emil gets his 1,336 meters.

You may have noticed that `position_changes` has no primary key, and that the
trigger can leave the same note twice. It looks careless. Add a unique
constraint with `ON CONFLICT DO NOTHING`, though, and you've built a trap. Say
the note for Emil's 40 positions after ten o'clock is still waiting, and his
phone delivers one more, from 10:19:

```mermaid
sequenceDiagram
  accTitle: A unique note loses a late position
  accDescr: A note for Emil's ten o'clock hour is waiting. The phone's transaction adds a position, finds the note, and adds none. Before it commits, the rollup takes the note and counts 40 positions. Then the phone commits the 41st, and no note is left.
  participant P as Phone
  participant N as position_<br/>changes
  participant R as Rollup
  Note over N: one note for hour 10
  P->>N: position 10:19, note it
  N-->>P: already there, add nothing
  R->>N: take the note
  Note over R: counts 40, commits
  Note over P: commits number 41
  Note over P,R: 41 stored, 40 counted, no note
```

_Figure: The phone relied on a note that the rollup took before the phone's
position was visible._

The position has arrived in an hour that nobody will look at again. With
duplicates allowed, each transaction leaves its own note, which becomes visible
together with its rows. The rollup still takes the first note and counts 40. But
the phone's own note appears when it commits, and the next run counts 41.
Exercise 6 lets you fall into the trap on purpose.

There's a second way into it, on the first day. The hours that already exist
need a rollup too, so `schema.sql` writes a note for each of them. It creates
the trigger before that, and commits. In the other order, a position that is
still on its way when the notes are written has no trigger to leave one, and
nobody ever finds out that it's missing from the sum.

All this costs some log. A minute of 325 positions writes 74 kB with the trigger
and 51 kB without ([`trigger-cost.sql`](./code/timeseries/trigger-cost.sql)).

#### Forgetting a week

`drop_position_partitions` looks for weeks that ended before a given moment. For
each it takes the lock, checks that no hour in it is still waiting for its
rollup, and drops the table.

How much does that save?
[`delete-or-drop.sql`](./code/timeseries/delete-or-drop.sql) removes the week of
2 November from a plain copy of the table with `DELETE`, and from the
partitioned one with `DROP TABLE`:

| 1,070,240 rows   | Write-ahead log | Dead rows left | Size before | Size after |
| ---------------- | --------------- | -------------- | ----------- | ---------- |
| `DELETE`         | 119 MB          | 1,070,240      | 384 MB      | 384 MB     |
| and its `VACUUM` | 35 MB           | 0              | 384 MB      | 384 MB     |
| `DROP TABLE`     | 110 kB          | 0              | 385 MB      | 291 MB     |

The `DELETE` and its vacuum wrote 154 MB of log and gave back nothing. The
`DROP` wrote about a tenth of a megabyte and returned the whole week to the
disk. The log matters beyond this server, too, since every standby and every
backup has to take all of it.

If you'd rather keep the old weeks somewhere cheap, use `DETACH PARTITION`. The
week is then an ordinary table, and you can copy it to a file before you drop
it. The gentler `DETACH … CONCURRENTLY` is refused as long as there's a default
partition.[^alter] We kept the default. A phone with a broken clock is a
certainty, and a lock for a few milliseconds a week isn't a disaster.

#### Upkeep by schedule

This is the job that [chapter 11](./scheduler.md) left for later. There are
three of them, in [`schedules.sql`](./code/timeseries/schedules.sql). Every five
minutes the notes are rolled up. Every night one job makes the next four weeks,
and another drops what is over 28 days old. Those two are separate, so that a
drop that can't get its lock doesn't cost us next month.

> [!WARNING]
> Always pass `-at` here. By today's clock the whole seed is older than 28 days,
> and the nightly job drops nearly all of it. The hours stay. To get the
> positions back, load the seed again ([chapter 0](./premise-and-setup.md)).

```sh
docker compose exec db psql -U delivery -f /code/queue/schema.sql
docker compose exec db psql -U delivery -f /code/scheduler/schema.sql
docker compose exec db psql -U delivery -f /code/timeseries/schedules.sql
```

A missed run is made up for once. If the scheduler was down for three nights,
one run catches up with all of them. The handlers pass on the time a run was
due, and not the time it is, as chapter 11 insists.

Now let it be three in the morning on the Monday after Bram's order. Stop each
program with Ctrl+C when it has logged its three lines:

```text
$ go run ./cmd/scheduler -at 2026-11-30T03:00:00Z
INFO started schedule="position rollup" due="2026-11-30 03:00:00" job=1
INFO started schedule="position weeks" due="2026-11-30 03:00:00" job=2
INFO started schedule="position retention" due="2026-11-30 03:00:00" job=3

$ go run ./cmd/keep-positions
INFO done job=1 kind=roll_up_positions attempt=1
INFO done job=2 kind=prepare_position_weeks attempt=1
INFO done job=3 kind=forget_position_weeks attempt=1
```

The week of 26 October is gone. Its hours are not:

```sql
SELECT count(*) AS hours, sum(pings) AS pings,
       round(sum(meters) / 1000) AS km
FROM position_rollups;
```

```text
 hours |  pings  |  km
-------+---------+-------
 97041 | 4382138 | 71199
```

That still adds up to all 4,382,138 positions, although only 3,939,275 of them
exist. Marit can have her kilometers.

### 3. TimescaleDB or pg_partman

Both of these take the upkeep off your hands. TimescaleDB takes a good deal more
than that, and asks for more in return.

pg_partman makes and drops ordinary partitions of ordinary tables, just as we
did. You register a table, and call one procedure from a schedule or from its
own background worker.[^partman] In
[`partman.sql`](./code/timeseries/partman.sql) we do that, and override three
defaults that surprise people. Weeks begin on the day you run the first call,
unless you name a Monday. Old partitions are detached and kept, so the disk
still fills up. And when no new data comes in, no new partitions are
made.[^partman-doc] pg_partman is under the PostgreSQL
license,[^partman-license] and Amazon RDS, Google Cloud SQL, and Azure all offer
it.[^rds][^gcp][^azure] It doesn't do rollups.

TimescaleDB goes further. You declare a _hypertable_, and it makes its
partitions, which it calls chunks, when rows arrive. There is nothing to make in
advance, and so nothing to forget:

```sh
PRELOAD=timescaledb docker compose -f compose.yaml \
  -f compose.extensions.yaml up -d --build --wait
docker compose exec db psql -U delivery -f /code/timeseries/timescale.sql
```

```sql
CREATE TABLE positions_ts (...) WITH (
  timescaledb.hypertable,
  timescaledb.partition_column = 'recorded_at',
  timescaledb.chunk_interval = '7 days',
  timescaledb.segmentby = 'courier_id',
  timescaledb.orderby = 'recorded_at'
);
```

The last two lines are why you'd want it. Older chunks are converted to columns.
All positions of a courier are stored together, sorted by time, and compressed.
The script copies the positions we have left and converts every chunk:

```text
 before | after
--------+-------
 437 MB | 49 MB
```

Be a little suspicious of that number, because our invented couriers ride in
straight lines at a constant speed, and few things compress better. The vendor
itself says 90 to 98%.[^hypercore] Try it on your own data before you tell
anyone. You can still insert into a converted chunk, late positions included.

It has rollups as well. A _continuous aggregate_ is a materialized view that
keeps track of which time ranges have changed and refreshes only those,[^cagg]
which is our table of notes with somebody else maintaining it. Two limits matter
here. Our kilometers need the previous position, and a continuous aggregate
refuses window functions unless you turn on an experimental setting. Even then,
a function that looks into the hour before, as ours does, gives wrong results at
the edges of a refresh.[^cagg-window] And a refresh makes the view agree with
the raw data, even where the raw data has been dropped, so it must only look
back over a shorter time than you keep.[^cagg-retention] Drop after 28 days and
refresh the last 21, and a position that comes 25 days late never counts.

Then there's the license, or rather the two of them. Hypertables, `time_bucket`,
and `drop_chunks` are under Apache 2. Compression, continuous aggregates, and
the policies that run by themselves are in the community edition, under the
Timescale License.[^ts-editions] You may run that for free for your own business
or inside your own product. You may not offer it to others as a database
service.[^tsl] That's no obstacle for a food delivery platform. It is one for
your hosting provider, so check which edition you'd get before you design around
it. The extension wasn't in the list for Amazon RDS when we looked.[^rds]

When you've seen enough, tidy up before you go back to the ordinary image, which
doesn't have the extension's library:

```sql
DROP TABLE positions_ts;
DROP EXTENSION timescaledb;
```

## Comparison

|                     | One table, BRIN     | Weeks and rollups            | pg_partman              | TimescaleDB                 |
| ------------------- | ------------------- | ---------------------------- | ----------------------- | --------------------------- |
| Forgetting old data | `DELETE` and vacuum | `DROP TABLE`                 | `DROP TABLE`            | drops chunks                |
| Upkeep              | a nightly delete    | three scheduled jobs of ours | one scheduled procedure | built in                    |
| Rollups, late data  | you write them      | yes, any SQL                 | you write them          | yes, with limits on the SQL |
| Compression         | no                  | no                           | no                      | yes, by column              |
| License             | PostgreSQL          | PostgreSQL                   | PostgreSQL              | Apache 2 and Timescale      |

## Recommendation

Take the weekly partitions with a rollup table. Everything in it is plain
Postgres, and you'll still understand it in two years. If you'd rather not own
the part that makes and drops partitions, hand that part to pg_partman and keep
the rollups.

Take TimescaleDB when compression pays, which means when the raw data itself has
to stay for years, or when you find yourself buying disks for it. You need to be
allowed to use the community edition where you're hosted, and to accept that the
chunks can only be read by a Postgres that has the extension.

Stay with one table if you never delete from it, or if it's small. The manual's
rule of thumb is that partitioning pays when a table is larger than the memory
of the server.[^partition] We'd do it earlier for a table with a retention,
because there it's about the cost of forgetting.

## Failure modes

**Nobody makes next month.** The nightly job fails quietly for four weeks, and
then rows start to land in the default partition. Nothing breaks, which is how
it stays hidden. The default partition grows, no week can be dropped from it,
and the notes for its hours wait, because our rollup leaves an hour alone until
it has a week.

The first run that succeeds has to look back as well as ahead. Ours starts at
the oldest stray, and so makes the weeks that went by without a partition, moves
the positions there, and lets the rollup have them. If it only made the weeks
from today on, the older strays would stay where they are, and the kilometers
would be missing without an error anywhere. Moving a month of rows holds a lock
on the default partition meanwhile, so alert long before that, on how far ahead
the weeks reach.

**A drop that stops the city.** `DROP TABLE` on a partition needs an
`ACCESS EXCLUSIVE` lock on the parent.[^partition] It takes milliseconds, once
it has the lock. If somebody has a long report running on `courier_positions`,
the drop waits for the report, and every query that comes after waits behind the
drop. Tomasz's map goes blank because of a job that hasn't done anything yet. So
`forget_position_weeks` runs with `lock_timeout = '2s'`. This is what it does
while another session has a query on `courier_positions` open:

```text
ERROR:  canceling statement due to lock timeout
CONTEXT:  SQL statement "LOCK TABLE ONLY courier_positions
          IN ACCESS EXCLUSIVE MODE"
```

Then the whole function rolls back, the queue tries again a little later, and
nobody but the log has noticed. The four weeks of margin are there to make such
a failure boring. Don't schedule either job during the nightly dump, though.
`pg_dump` holds a lock on every table until it's done, and on a large database
the attempts may run out before that.

**Later than late.** A position for a week that has been dropped goes into the
default partition. Its hour isn't computed again, or one lonely position would
replace a full hour of Emil's work. The next upkeep throws it out. That's what
the requirements asked for, and somebody should know that it happens. A late
position in the first minutes of the oldest week still counts, but without the
step that led to it, which was in the week before.

**A query without a time.** "Where is courier 4?" sounds like one index lookup.

```sql
SELECT * FROM courier_positions
WHERE courier_id = 4 ORDER BY recorded_at DESC LIMIT 1;
```

On the single table it took a handful of pages. Now it has to ask every
partition, future ones included, and it takes about 40. Add
`AND recorded_at > now() - interval '1 day'` if you can. For this very question,
[chapter 15](./geospatial.md) keeps the latest position of every courier in a
table of its own.

## Observe it

Start with the default partition. The first number should be zero, and any other
is worth a message to someone:

```sql
SELECT count(*) AS strays, min(recorded_at), max(recorded_at)
FROM courier_positions_default;
```

The next one says how far ahead the weeks reach, and how many are overdue for
dropping. Alert when `made_ahead` is less than two weeks, which leaves you two
to find out why. In production, use `now()` for the two times:

```sql
SELECT max(until_at) - timestamptz '2026-11-27 19:00+00' AS made_ahead,
       count(*) FILTER (WHERE until_at < '2026-10-30 19:00+00') AS overdue
FROM position_partitions;
```

The notes show whether the rollup keeps up. A few thousand are normal between
two runs. A number that only grows means that the job has stopped. An old
`oldest_hour` alone is just a phone that came out of a long tunnel:

```sql
SELECT count(*) AS waiting, min(hour) AS oldest_hour
FROM position_changes;
```

The listing of `position_partitions` from solution 2 is the fourth. A week
that's much smaller than its neighbors is one in which something didn't arrive.

## When to leave Postgres

- **One server can't take the writes.** All partitions live on the same primary,
  so partitioning doesn't add write capacity. It makes forgetting cheap. When
  inserts keep the machine busy all day, you need
  [sharding](../../system-design/core-concepts/sharding.md), or a system that
  comes with it.
- **You keep every raw row for years, and scan them.** A row store reads whole
  rows, even if you want one column. ClickHouse stores columns, and can drop
  whole partitions when they expire.[^clickhouse] The handbook has
  [an entry on it](../../system-design/core-technologies/clickhouse.md).
- **The data isn't yours to model.** Metrics from hundreds of servers, with
  labels that change with every deployment, want a metrics system with its
  dashboards and alerts. InfluxDB and its kind were made for that.
- **Nobody would miss it.** If losing an hour of measurements is acceptable,
  you're paying for durability you don't need.

A platform with 600 couriers is nowhere near any of these. One position a minute
from each of them is ten rows a second.

If you do leave, go one old week at a time: detach it, copy it out, compare the
counts, drop it. New rows can follow through the event log
([chapter 8](./event-bus.md)). Keep the hourly rollups in Postgres, next to the
couriers. They are small, and they're what people ask for.

## Cheat sheet

| You want to                        | Do this                                                           |
| ---------------------------------- | ----------------------------------------------------------------- |
| Forget old rows cheaply            | Partition by time, and `DROP TABLE` the oldest                    |
| Make a partition on a busy table   | `CREATE TABLE … (LIKE … INCLUDING ALL)`, then `ATTACH PARTITION`  |
| Attach a big table without a scan  | `CHECK … NOT VALID`, `VALIDATE`, then attach                      |
| Survive a missing partition        | A default partition, and an alert on its rows                     |
| Drop without stopping everyone     | `SET lock_timeout`, and try again later                           |
| Keep plans good across partitions  | `ANALYZE` the parent from a schedule, autovacuum doesn't[^vacuum] |
| Accept late data                   | Note the hours that were written to, and compute them again       |
| Index time on an append-only table | BRIN, if `correlation` is close to 1                              |

## Self-check

Answers are in [appendix A](./solutions.md).

1. After a `DELETE` of last month and a `VACUUM`, the table file is as large as
   before. Where did the space go, and who can use it?
2. The BRIN index finds nothing by itself. What does it do for the query, and
   which property of the table does it depend on?
3. A late position from 10:58 arrives. Why are two hours computed again, and not
   one?
4. Why does the primary key of a partitioned table have to contain the column it
   is partitioned by?
5. The upkeep has failed every night for five weeks. What do the couriers
   notice, what does Marit notice, and what does the first successful run have
   to do?

## Exercises

Start from a fresh seed with `timeseries/schema.sql` loaded.

1. **Easy.** Count the positions in each partition with a query on
   `courier_positions` alone. The hidden column `tableoid` says which table a
   row is stored in.
2. **Easy.** How many kilometers did Emil ride on each day of this week? Use
   days as they are in Berlin.
3. **Medium, broken.** Break it, as if the upkeep had missed a week:

   ```sql
   DROP TABLE courier_positions_20261130;
   INSERT INTO courier_positions
   VALUES (4, '2026-12-01 10:00+00', 52.5, 13.4),
          (4, '2037-01-01 10:00+00', 52.5, 13.4);
   ```

   Repair it by hand, without `make_position_partitions`, so that the first row
   ends up in its week. What do you do about the second?

4. **Medium, slow.** Somebody wants to know how many couriers worked on 26
   November, and reads every partition for it. Find out why, and make it read
   one.

   ```sql
   SELECT count(DISTINCT courier_id) FROM courier_positions
   WHERE date_trunc('day', recorded_at, 'UTC') = '2026-11-26 00:00+00';
   ```

5. **Medium.** Insert a position for Emil at 22:58 on 4 November. Before you run
   the rollup, predict how many notes there will be and how many hours will be
   written. Then look.
6. **Hard.** Put a `UNIQUE (courier_id, hour)` on `position_changes`, let the
   trigger use `ON CONFLICT DO NOTHING`, and lose a position. You need two
   sessions. Then say how a unique constraint could be made safe.
7. **Hard.** Build `position_days` from the hourly rollups, with a day that
   starts at midnight in Berlin. Compare the sizes. Then decide whether the
   platform should have this table, and defend the decision.

## Mini-project

Give Marit a page with a courier's day. It shows the route for a day that still
has its positions, and the hours with their kilometers for one that doesn't.

Write a function `courier_day(courier, day)` that returns the hours of any day,
and a second one that returns the positions, or nothing if the week is gone. The
page should say which of the two it's showing, and must not call an old day
empty. Then run the upkeep for 30 November, as in
[solution 2](#2-weekly-partitions-and-hourly-rollups), and ask for 31 October
before and after. These should hold:

- The kilometers of every day are the same before and after the drop.
- The query for one day leaves out all the weeks that the day isn't in.
  `EXPLAIN` proves it.
- A late position for an existing week shows up in both functions within five
  minutes. One for a dropped week shows up in neither.

For more, detach a week instead of dropping it, copy it to a CSV file, and let
the page say where the file is.

## Sources

[^influx]:
    InfluxData,
    [_Data retention in InfluxDB 3 Core_](https://docs.influxdata.com/influxdb3/core/reference/internals/data-retention/),
    InfluxDB 3 Core documentation, 2026.

[^vacuum]:
    PostgreSQL Global Development Group,
    [_Routine Vacuuming_](https://www.postgresql.org/docs/18/routine-vacuuming.html),
    PostgreSQL 18 Documentation, 2025.

[^partition]:
    PostgreSQL Global Development Group,
    [_Table Partitioning_](https://www.postgresql.org/docs/18/ddl-partitioning.html),
    PostgreSQL 18 Documentation, 2025.

[^brin]:
    PostgreSQL Global Development Group,
    [_BRIN Indexes_](https://www.postgresql.org/docs/18/brin.html), PostgreSQL
    18 Documentation, 2025.

[^createindex]:
    PostgreSQL Global Development Group,
    [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html),
    PostgreSQL 18 Documentation, 2025.

[^stats]:
    PostgreSQL Global Development Group,
    [_pg_stats_](https://www.postgresql.org/docs/18/view-pg-stats.html),
    PostgreSQL 18 Documentation, 2025.

[^alter]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    entry "ATTACH PARTITION", PostgreSQL 18 Documentation, 2025.

[^partman]:
    pg_partman contributors,
    [_PostgreSQL Partition Manager_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/README.md),
    README, version 5.5.1, 2026.

[^partman-doc]:
    pg_partman contributors,
    [_PostgreSQL Partition Manager Extension_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/doc/pg_partman.md),
    reference documentation, version 5.5.1, 2026.

[^partman-license]:
    pg_partman contributors,
    [_License_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/LICENSE.txt),
    version 5.5.1, 2026.

[^rds]:
    Amazon Web Services,
    [_Extension versions for Amazon RDS for PostgreSQL_](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html),
    Amazon RDS for PostgreSQL Release Notes, read in December 2026.

[^gcp]:
    Google Cloud,
    [_Configure PostgreSQL extensions_](https://docs.cloud.google.com/sql/docs/postgres/extensions),
    Cloud SQL for PostgreSQL documentation, read in December 2026.

[^azure]:
    Microsoft,
    [_List of Extensions and Modules by Name in Azure Database for PostgreSQL_](https://learn.microsoft.com/en-us/azure/postgresql/extensions/concepts-extensions-versions),
    Microsoft Learn, read in December 2026.

[^hypercore]:
    Tiger Data,
    [_Understand hypercore_](https://www.tigerdata.com/docs/learn/columnar-storage/understand-hypercore),
    documentation, 2026. The company sells TimescaleDB as a service.

[^cagg]:
    Tiger Data,
    [_Understand continuous aggregates_](https://www.tigerdata.com/docs/learn/continuous-aggregates),
    documentation, 2026.

[^cagg-window]:
    Tiger Data,
    [_Create a continuous aggregate_](https://www.tigerdata.com/docs/build/continuous-aggregates/create-a-continuous-aggregate),
    documentation, 2026.

[^cagg-retention]:
    Tiger Data,
    [_About data retention with continuous aggregates_](https://www.tigerdata.com/docs/learn/data-lifecycle/data-retention/data-retention-with-continuous-aggregates),
    documentation, 2026.

[^ts-editions]:
    Tiger Data,
    [_Compare TimescaleDB editions_](https://www.tigerdata.com/docs/get-started/choose-your-path/timescaledb-editions),
    documentation, 2026.

[^tsl]:
    Timescale,
    [_Timescale License Agreement_](https://github.com/timescale/timescaledb/blob/main/tsl/LICENSE-TIMESCALE),
    sections 2.1 and 2.2, 2020.

[^clickhouse]:
    ClickHouse,
    [_Manage data with TTL (time-to-live)_](https://clickhouse.com/docs/concepts/features/operations/delete/ttl),
    documentation, 2026.

## Further reading

- PostgreSQL's chapter on
  [table partitioning](https://www.postgresql.org/docs/18/ddl-partitioning.html).
  Read section 5.12.6 before you choose a partition column. Changing your mind
  later means copying everything.
- Egor Rogov,
  [_PostgreSQL 14 Internals_](https://postgrespro.com/community/books/internals), 2023.
  It has a chapter on BRIN, including the operator classes we left out. It
  covers version 14.
- The pg_partman
  [how-to guide](https://github.com/pgpartman/pg_partman/blob/v5.5.1/doc/pg_partman_howto.md),
  for its section on partitioning a table while it's in use. It's a different
  route from ours, and worth comparing.
