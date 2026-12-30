---
title: Internals and tips
summary:
  What Postgres does with one row, from the insert to the last vacuum, read from
  the pages themselves, and the settings that follow from it.
type: chapter
status: reviewed
tags: [postgresql, storage, mvcc, wal, vacuum]
last-verified: 2026-12-30
chapter: 5
terms:
  backend: "#one-process-per-connection"
  page: "#a-row-on-a-page"
  line pointer: "#a-row-on-a-page"
  ctid: "#a-row-on-a-page"
  TOAST: "#a-row-on-a-page"
  heap: "#a-row-on-a-page"
  MVCC: "#an-update-leaves-the-old-row-behind"
  snapshot: "#an-update-leaves-the-old-row-behind"
  hint bits: "#an-update-leaves-the-old-row-behind"
  HOT update: "#an-update-leaves-the-old-row-behind"
  pruning: "#an-update-leaves-the-old-row-behind"
  write-ahead log: "#a-commit-waits-for-the-log"
  LSN: "#a-commit-waits-for-the-log"
  checkpoint: "#a-commit-waits-for-the-log"
  group commit: "#a-commit-waits-for-the-log"
  shared buffers: "#eight-kilobytes-at-a-time"
  page split: "#three-steps-down-an-index"
  idle in transaction: "#waiting-for-a-lock"
  lightweight lock: "#waiting-for-a-lock"
  standby: "#the-same-bytes-on-another-machine"
  replication slot: "#the-same-bytes-on-another-machine"
  vacuum: "#cleaning-up-after-bram"
  xmin horizon: "#cleaning-up-after-bram"
  freezing: "#cleaning-up-after-bram"
  wraparound: "#cleaning-up-after-bram"
---

# Internals and tips

## TL;DR

- An update writes a second copy of the row and leaves the first one on the
  page. Most of what surprises people about Postgres follows from that.
- A commit waits until the log is on the disk. The tables are written minutes
  later, by another process.
- Everything is read in pages of 8 kB, so count buffers when you compare two
  plans. Times change with the weather.
- Vacuum removes a dead row only when no snapshot could still see it. One
  forgotten transaction can hold up the cleaning of every table, even when it is
  open on a replica.
- If you change one setting after this chapter, make it
  `idle_in_transaction_session_timeout`.

## Why it matters

On a Tuesday morning Kofi is looking for something to delete. The database
server has sent its first disk warning, and he has sorted the tables by size. At
the top, above the orders and the payments, is `dispatch_board`. That's the
table behind the screen Tomasz watches all evening, with one row for every order
that is still on its way.

It has 172 rows. It is 2.4 GB.

Kofi counts the rows again, and then he checks the unit. He looks for a hidden
column with somebody's photo in it. There are four columns, and the longest text
says "Ring twice". Autovacuum is running, and it finished with this table less
than a minute ago without an error. He asks Ines whether he may drop the table
and make a new one. She says yes, and that they'd be having the same
conversation in two weeks.

You can build a small one of these in a few seconds. Load the lab table first.
It's a copy of the open orders, and the script also installs a few extensions
that show the inside of tables, indexes, the cache, and the log. Then move every
delivery estimate forward by a second, a thousand times:

```sh
docker compose exec -T db psql -U delivery -q -f /code/internals/setup.sql
```

```sql
DO $$
BEGIN
  FOR round IN 1..1000 LOOP
    UPDATE dispatch_board SET eta = eta + interval '1 second';
    COMMIT;
  END LOOP;
END $$;

SELECT count(*), pg_size_pretty(pg_relation_size('dispatch_board')) AS size
FROM dispatch_board;
```

```text
 count | size
-------+-------
   172 | 40 kB
```

That's fine. Now the same loop without the `COMMIT`, so that all thousand rounds
happen in one transaction:

```sql
DO $$
BEGIN
  FOR round IN 1..1000 LOOP
    UPDATE dispatch_board SET eta = eta + interval '1 second';
  END LOOP;
END $$;

SELECT count(*), pg_size_pretty(pg_relation_size('dispatch_board')) AS size
FROM dispatch_board;
```

```text
 count |   size
-------+----------
   172 | 10024 kB
```

Same rows, same updates, 250 times the size. The real board gets a round of
updates every five seconds. At 10 MB per thousand rounds, two weeks of that make
2.4 GB.

But the program behind the real board does commit, after every round. Ines
checks that first. She also looks for a long transaction on the server and finds
none. We'll need most of this chapter to see what she's missing, and it's all
visible, because Postgres lets you look at nearly everything it does.

So we'll take one row and stay with it. It's order 999963, three dishes from
Quiet Table 1644 for Bram Visser. We'll watch it get stored, changed, logged,
cached, found, locked, copied, and finally thrown away. After that, the board is
easy.

## How it works

You'll want two terminals with `psql` open, and for a few minutes a third and a
fourth. Blocks without a label belong to the first one. The others say
`session B` at the top, and so on. Your transaction numbers and log positions
will differ from ours. The shapes won't.

### One process per connection

```sql
SELECT pid, backend_type, state, wait_event
FROM pg_stat_activity ORDER BY backend_start, pid;
```

```text
 pid |         backend_type         | state  |      wait_event
-----+------------------------------+--------+----------------------
  26 | io worker                    |        | IoWorkerMain
  27 | io worker                    |        | IoWorkerMain
  28 | io worker                    |        | IoWorkerMain
  29 | checkpointer                 |        | CheckpointWriteDelay
  30 | background writer            |        | BgwriterMain
  32 | walwriter                    |        | WalWriterMain
  33 | autovacuum launcher          |        | AutovacuumMain
  34 | logical replication launcher |        | LogicalLauncherMain
 257 | client backend               | active |
```

The last line is you. When a client connects, the server starts a new operating
system process, called a _backend_, that serves this one client until it hangs
up.[^connect] Nearly everything your query needs happens in there. The backend
parses the text, replaces views with their definitions, picks a plan, and runs
it.[^query-path]

The other eight processes have no client. Three of them write to the disk, so
that your backend rarely has to while Bram waits, and three more read for it.
The arrows in the next figure are most of this chapter.

```mermaid
flowchart TB
  accTitle: What a backend touches and who writes the files
  accDescr: The client talks to a backend. The backend changes pages in shared buffers and writes the log. The checkpointer later writes the pages to the data files. The log also feeds a standby.
  C[Client] --> B[Backend]
  B -->|"changes pages"| S[(Shared buffers)]
  B -->|"waits for"| W[(Log on disk)]
  S --> K[Checkpointer]
  K -->|"minutes later"| D[(Data files)]
  W --> R[Standby]
```

_Figure: A commit waits for one arrow, the one to the log. The data files are
written behind its back._

A process for each connection costs more than an entry in a list. It has its own
memory for sorts and its own cache of table definitions, and your laptop starts
to notice at a few hundred. MySQL serves each connection with a
thread,[^my-conn] and its people pool connections all the same. Keep your pools
small. [Chapter 21](./from-one-instance-to-many.md) works out how small, with
numbers.

### A row on a page

Bram has paid, and the order service writes his row to the board. We'll empty
the table first, so that he has the place to himself:

```sql
TRUNCATE dispatch_board;

INSERT INTO dispatch_board (order_id, status, eta)
VALUES (999963, 'preparing', '2026-11-27 19:25+00');

SELECT lower, upper FROM page_header(get_raw_page('dispatch_board', 0));

SELECT lp, lp_off, lp_len, t_xmin, t_xmax, t_ctid, t_hoff
FROM heap_page_items(get_raw_page('dispatch_board', 0));
```

```text
 lower | upper
-------+-------
    28 |  8136

 lp | lp_off | lp_len | t_xmin | t_xmax | t_ctid | t_hoff
----+--------+--------+--------+--------+--------+--------
  1 |   8136 |     56 |   1853 |      0 | (0,1)  |     24
```

A table is a file, and the file is a row of _pages_ of 8 kB each. The page is
the unit of nearly everything here. It's what gets read, cached, and written,
even if you asked for one boolean. This is Bram's:

```text One 8 kB page with a header, one line pointer, free space, and one row at the end
 byte 0       24     28                                 8136          8192
 ┌───────────┬──────┬──────────────────────────────────┬──────────────┐
 │ header    │ lp 1 │ 8,108 bytes free                 │ Bram's row   │
 └───────────┴──────┴──────────────────────────────────┴──────────────┘
                     lower >                    < upper
```

_Figure: Pointers grow from the front of the page and rows from the back. The
page is full when they meet._

The header is 24 bytes long. After it comes an array of _line pointers_, four
bytes each. Each one says where on the page a row starts and how long it is. The
row itself went to the far end.[^page-layout] Because an index points to the
line pointer, Postgres can move a row around on its page without telling anyone.
We'll lean on that later. A row's address is the number of its page and the
number of its pointer. This is the _ctid_, and Bram's is `(0,1)`.

Now read the row itself. `substr` counts from 1, so this starts at byte 8136:

```sql
SELECT encode(substr(get_raw_page('dispatch_board', 0), 8137), 'hex');
```

The answer is 112 hex digits. Cut them at the right places and they turn into an
order:

```text The 56 bytes of Bram's row, cut into header fields and column values
 ┌─────────────────────────────┬──────────────────────────────────────┐
 │ 3d070000                    │ xmin: written by transaction 1853    │
 │ 00000000                    │ xmax: replaced by nobody yet         │
 │ 00000000                    │ command number in that transaction   │
 │ 0000 0000 0100              │ ctid: page 0, pointer 1              │
 │ 0400 0308                   │ 4 columns, and some flags            │
 │ 18                          │ the data starts at byte 24           │
 │ 07                          │ null bitmap: note is null            │
 ├─────────────────────────────┼──────────────────────────────────────┤
 │ 1b420f0000000000            │ order_id: 999963                     │
 │ 15 707265706172696e67       │ status: length, then "preparing"     │
 │ 000000000000                │ padding                              │
 │ 007be7c845040300            │ eta: 19:25, in microseconds          │
 └─────────────────────────────┴──────────────────────────────────────┘
```

_Figure: Bram's 25 bytes of data take up 60 bytes of the page, counting the
pointer._

Numbers are stored with the smallest byte first, which is why 999963 looks like
that. The note is null, so it takes no space except for a zero in the bitmap.
The padding is there because an `eta` must start at a multiple of eight, and
`preparing` ends where it ends.

You can save padding by declaring the widest columns first, the eight-byte ones,
then the smaller ones, then text. Here it wouldn't help, because rows start at
multiples of eight too and the padding would move to the end. On a table with a
few booleans between the bigints it does. Do it when you create a big table, and
never rewrite an existing one for it.

What if Bram's note is longer than a page? A row can't cross a page border, so
at about 2 kB Postgres starts to shrink it. It compresses the long values, and
if that isn't enough it moves them to a side table, in chunks of about 2,000
bytes. The mechanism is called _TOAST_, the Oversized-Attribute Storage
Technique, and yes, somebody worked for that acronym.[^toast]

```sql
CREATE TEMP TABLE notes (kind text, body text);
INSERT INTO notes VALUES
  ('short', 'Ring twice'),
  ('long and dull', repeat('Ring twice. ', 2000)),
  ('long and random', (SELECT string_agg(md5(g::text), '')
                       FROM generate_series(1, 750) AS g));

SELECT kind, length(body), pg_column_size(body) AS stored,
       pg_column_compression(body) AS compression,
       pg_column_toast_chunk_id(body) IS NOT NULL AS moved_out
FROM notes;
```

```text
      kind       | length | stored | compression | moved_out
-----------------+--------+--------+-------------+-----------
 short           |     10 |     11 |             | f
 long and dull   |  24000 |    297 | pglz        | f
 long and random |  24000 |  24000 |             | t
```

This is a reason not to write `SELECT *` that isn't about style. The row on the
page holds only a pointer to the third note. A query that doesn't ask for the
column never fetches those chunks. One that does ask pays for thirteen more
rows, whether the program uses them or not.

A Postgres table is called a _heap_, because rows are put wherever there's room.
InnoDB, the storage engine of MySQL, does something else. There the table _is_
the primary key index, and the rows sit in its leaves, in key order. Its other
indexes store the primary key value and look the row up through it.[^my-index]
In Postgres a B-tree index stores the ctid. So a lookup saves a step here, and
moving a row costs more. Next, Bram's row moves.

### An update leaves the old row behind

A courier has the bag, and the status changes. Do it in a transaction and leave
the transaction open:

```sql
BEGIN;
UPDATE dispatch_board SET status = 'picked_up' WHERE order_id = 999963;
SELECT ctid, xmin, xmax, status FROM dispatch_board;
```

```text
 ctid  | xmin | xmax |  status
-------+------+------+-----------
 (0,2) | 1856 |    0 | picked_up
```

And from the other terminal, while the first one is waiting for you:

```sql
-- session B
SELECT ctid, xmin, xmax, status FROM dispatch_board;
SELECT pg_current_snapshot();
```

```text
 ctid  | xmin | xmax |  status
-------+------+------+-----------
 (0,1) | 1853 | 1856 | preparing

 pg_current_snapshot
---------------------
 1856:1856:
```

There are two Brams. The update didn't touch the 25 bytes at `(0,1)`. It wrote a
whole new row at `(0,2)`, and on the old one it filled in `xmax`, the
transaction that replaced it. This is _MVCC_, multiversion concurrency control.
The table keeps several versions of a row, and every query picks the one it is
allowed to see. So readers don't wait for writers, and writers don't wait for
readers.[^mvcc]

B picks with a _snapshot_, which is a note of which transactions had finished at
that moment. B's says that everything below 1856 is done and nothing from 1856
on is. Transaction 1856 replaced the row at `(0,1)`, but as far as B knows it
hasn't happened. So B gets `preparing`.

B takes no lock to decide that. It compares two numbers with its snapshot, and
it needs to know whether those transactions committed. After a rollback the old
version has an `xmax` as well, and it still counts.

Commit in the first terminal and look at the page before anybody else does. The
function in the last line turns the flag bits into names:

```sql
COMMIT;

SELECT lp, t_xmin, t_xmax, t_ctid,
       'HEAP_XMIN_COMMITTED' = ANY (raw_flags) AS xmin_known,
       'HEAP_XMAX_COMMITTED' = ANY (raw_flags) AS xmax_known,
       'HEAP_ONLY_TUPLE' = ANY (raw_flags) AS heap_only
FROM heap_page_items(get_raw_page('dispatch_board', 0)),
     heap_tuple_infomask_flags(t_infomask, t_infomask2);
```

```text
 lp | t_xmin | t_xmax | t_ctid | xmin_known | xmax_known | heap_only
----+--------+--------+--------+------------+------------+-----------
  1 |   1853 |   1856 | (0,2)  | t          | f          | f
  2 |   1856 |      0 | (0,2)  | f          | f          | t
```

The old version's `t_ctid` now points to the new one, so the two form a chain.
And the page doesn't know yet that 1856 has committed. Committing only wrote
that fact to the log and to a table of transaction states. The next reader has
to look it up there:

```sql
-- session B
SELECT ctid, status FROM dispatch_board;
```

```text
 ctid  |  status
-------+-----------
 (0,2) | picked_up
```

Then ask for the flags again. In `psql`, a lone `\g` repeats the last query:

```sql
\g
```

```text
 lp | t_xmin | t_xmax | t_ctid | xmin_known | xmax_known | heap_only
----+--------+--------+--------+------------+------------+-----------
  1 |   1853 |   1856 | (0,2)  | t          | t          | f
  2 |   1856 |      0 | (0,2)  | t          | f          | t
```

B looked it up and wrote the answer on the row, so that nobody has to look
again. These are the _hint bits_, and they are why a plain `SELECT` can write to
the disk. Since version 18 pages have checksums by default,[^pg18] and then
these changes go through the log too.[^config-wal] So the first report after a
bulk load can write a lot of log without changing a single row.

The last column is about indexes. How many entries for Bram does the primary key
have now?

```sql
SELECT itemoffset, ctid FROM bt_page_items('dispatch_board_pkey', 1);
```

```text
 itemoffset | ctid
------------+-------
          1 | (0,1)
```

One, and it points to the old version. From there a reader follows the chain to
the new one. Postgres calls this a _HOT update_, for heap-only tuple: the new
version exists only in the heap, and no index hears about it.[^hot] It works
under two conditions. The update must not change a column that an index
mentions, and the `WHERE` of a partial index counts. (A BRIN index doesn't.) And
the new version must fit on the same page.

Tomasz would like the board sorted by estimate, and sooner or later somebody
will suggest an index on `eta`. Hold it against the first condition. Every
estimate changes every few seconds. With that index none of those updates could
be HOT, and each would write to both indexes as well.

For the second condition, let's fill the page. Bring back the other 171 orders,
and let session B open a transaction that keeps its snapshot:

```sql
INSERT INTO dispatch_board (order_id, status, eta)
SELECT id, status, placed_at + interval '40 minutes'
FROM orders
WHERE status IN ('placed', 'preparing', 'picked_up') AND id <> 999963
ORDER BY id;
```

```sql
-- session B
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT count(*) FROM dispatch_board;
```

Now give Bram's estimate one more minute, twice:

```sql
UPDATE dispatch_board SET eta = eta + interval '1 minute'
WHERE order_id = 999963;
UPDATE dispatch_board SET eta = eta + interval '1 minute'
WHERE order_id = 999963;

SELECT ctid FROM dispatch_board WHERE order_id = 999963;

SELECT itemoffset, ctid FROM bt_page_items('dispatch_board_pkey', 1)
WHERE reverse(decode(data, 'hex'))::bigint = 999963;
```

```text
  ctid
--------
 (1,38)

 itemoffset | ctid
------------+--------
        138 | (0,1)
        139 | (1,38)
```

The first update still found room, since Bram's oldest version could be pruned
from the page, which we'll get to. The second one didn't. Page 0 is full, and
the row has moved to page 1. An index entry can't point into a chain on another
page, so Bram has two entries now. On a table with six indexes, that update
would have written six of them.

It could have been avoided. Page 0 holds versions of Bram's row that no new
query wants. But session B still has its snapshot, and B is entitled to the old
estimate, so they had to stay. Let B go, and send two hundred more updates:

```sql
-- session B
COMMIT;
```

```sql
DO $$
BEGIN
  FOR round IN 1..200 LOOP
    UPDATE dispatch_board SET eta = eta + interval '1 second'
    WHERE order_id = 999963;
    COMMIT;
  END LOOP;
END $$;

SELECT lp, lp_off, lp_flags, lp_len
FROM heap_page_items(get_raw_page('dispatch_board', 1))
WHERE lp_flags = 2;

SELECT ctid, pg_relation_size('dispatch_board') / 8192 AS pages
FROM dispatch_board WHERE order_id = 999963;
```

```text
 lp | lp_off | lp_flags | lp_len
----+--------+----------+--------
 38 |    127 |        2 |      0

  ctid  | pages
--------+-------
 (1,62) |     2
```

Two hundred versions at 60 bytes don't fit on a page, and the table still has
two pages. Whenever page 1 got nearly full, the next query that came by threw
out the versions nobody could see. This is _pruning_. It needs no vacuum, only a
visitor.[^hot] The index entry for `(1,38)` must still lead somewhere, so
pointer 38 stays. It has flag 2 now, a redirect, and its offset is the number of
the pointer where the chain goes on.

That was the first loop of this chapter: a thousand rounds, pruned as they went.
In the second loop, the rounds shared one transaction. Until it ended, Postgres
left everything alone that it had written. A version can go once its replacement
has committed and nobody is looking at it anymore.

If a table is mostly updated, you can leave room for this.
`WITH (fillfactor = 80)` tells inserts to fill pages only to 80%, and the rest
is for new versions.[^createtable] Watch `n_tup_hot_upd` beside `n_tup_upd` in
`pg_stat_user_tables`. When few of the updates are HOT, look for an index you
don't need before you reach for the fillfactor.

> [!IMPORTANT]
> Most databases keep old versions now, and they differ in where. InnoDB changes
> the row in place and moves the old version to an undo log, and a purge thread
> cleans that up.[^my-mvcc] The table stays small, and old readers pay by
> rebuilding their version from the log. A long transaction hurts there too. The
> undo log can't be purged until it ends.

### A commit waits for the log

Bram's updates have been committed two hundred times. Where are they? In memory,
mostly. The table's file on the disk doesn't have them, and that's on purpose.

Writing his page to disk at every commit would mean 8 kB in the middle of a file
for a change of a few bytes. A power cut halfway through would leave half a
page. So Postgres first describes the change in the _write-ahead log_, the WAL,
and the rule is in the name. No page may reach its data file before the record
that describes its change has reached the log on disk.[^wal-intro] A commit then
needs one write to the end of one file.

You can read the log. Take a checkpoint first, for reasons we'll come to, and
note the position in the log before and after one update:

```sql
CHECKPOINT;
SELECT pg_current_wal_insert_lsn() AS before \gset

UPDATE dispatch_board SET eta = eta + interval '1 minute'
WHERE order_id = 999963;

SELECT start_lsn, resource_manager, record_type, record_length, fpi_length
FROM pg_get_wal_records_info(:'before', pg_current_wal_insert_lsn());
```

```text
 start_lsn  | resource_manager | record_type | record_length | fpi_length
------------+------------------+-------------+---------------+------------
 0/C6C26C78 | Heap             | HOT_UPDATE  |          3965 |       3900
 0/C6C27BF8 | Transaction      | COMMIT      |            34 |          0
```

The position of a record is its _LSN_, a log sequence number. It's a byte count
from the beginning of time, written in hex. Two records, and the first is 3,965
bytes for one changed timestamp. Do it again:

```sql
SELECT pg_current_wal_insert_lsn() AS before \gset

UPDATE dispatch_board SET eta = eta + interval '1 minute'
WHERE order_id = 999963;

SELECT start_lsn, resource_manager, record_type, record_length, fpi_length
FROM pg_get_wal_records_info(:'before', pg_current_wal_insert_lsn());

SELECT ctid, eta FROM dispatch_board WHERE order_id = 999963;
```

```text
 start_lsn  | resource_manager | record_type | record_length | fpi_length
------------+------------------+-------------+---------------+------------
 0/C6C29A88 | Heap             | HOT_UPDATE  |            73 |          0
 0/C6C29AD8 | Transaction      | COMMIT      |            34 |          0

  ctid  |          eta
--------+------------------------
 (1,64) | 2026-11-27 19:32:20+00
```

Now it's 73 bytes. You may see a third record, if a query pruned the page on its
way. The 3,900 bytes in the first run were a copy of the whole page, minus the
hole in its middle. They are there because of the power cut. Say the disk was
halfway through writing the page when the lights went out. Then a 73-byte
description of a change is no use, since there is no good page to apply it to.
So the first change to a page after every checkpoint logs the page itself, and
the following ones are small.[^wal-config]

Every page also carries the LSN of its last change. That lets us compare the
page in memory with the same page on disk:

```sql
SELECT m.lsn AS in_memory, d.lsn AS on_disk
FROM page_header(get_raw_page('dispatch_board', 1)) AS m,
     page_header(pg_read_binary_file(
       pg_relation_filepath('dispatch_board'), 8192, 8192)) AS d;
```

```text
 in_memory  |  on_disk
------------+------------
 0/C6C29AD8 | 0/C6C24AB0
```

The disk is behind. The update is committed, the client has been told so, and
the file doesn't have it. If that makes you nervous, good. Kill the server, and
don't let it say goodbye:

```sh
docker compose kill -s KILL db
docker compose up -d --wait
docker compose logs --no-log-prefix db \
  | sed -nE 's/.*LOG: +(.*not properly shut down|redo [a-z]+ at [^ ]+).*/\1/p'
```

```text
database system was not properly shut down
redo starts at 0/C6C24B88
redo done at 0/C6C33038
```

Your `psql` sessions reconnect at the next statement, or after a complaint and
one more Enter. Ask for Bram:

```sql
SELECT ctid, eta FROM dispatch_board WHERE order_id = 999963;
```

```text
  ctid  |          eta
--------+------------------------
 (1,64) | 2026-11-27 19:32:20+00
```

He's there. The server started at the last checkpoint and read the log forward.
A page copy replaced whatever was on the disk, and any other record was applied
if the page's LSN was older than the record. The idea was written down in 1992,
in a paper called ARIES, with the sequence number on every page.[^aries] You'll
find it in most databases that call themselves relational.

A _checkpoint_ is the moment when all changed pages have been written to the
data files, so that recovery never has to start earlier. One starts every five
minutes, or sooner when the log grows fast. `max_wal_size` is 1 GB by default,
and to stay under it Postgres starts when a little more than half of that has
been written.[^wal-config] Now you can weigh the two sides yourself. Frequent
checkpoints mean a short recovery, and also a full copy of every busy page over
and over. On a server that writes a lot, raise `checkpoint_timeout` to 15
minutes and `max_wal_size` until `num_requested` in `pg_stat_checkpointer` stops
growing. Turn on `wal_compression`, which shrinks the page copies.

There is one more cost, the wait for the disk. If every commit flushed the log
on its own, the disk would set the limit for the whole platform. Have a look at
how many commits share a flush when more clients come in. The script is
[group-commit.sh](./code/internals/group-commit.sh), and it takes a minute:

```sh
internals/group-commit.sh
```

```chart
type: line
title: Commits per flush of the log
subtitle: Single-row inserts for five seconds, one commit each
labels: ["1", "2", "4", "8", "16", "32"]
series:
  - name: Commits per flush
    values: [1.0, 1.0, 2.0, 4.0, 8.0, 16.0]
xLabel: Clients
yLabel: Commits per flush
source: group-commit.sh, Postgres 18.7 in Docker, all cores of an Apple M4 Pro
```

_Figure: From four clients on, half of them travel on each flush. The busier the
server, the less a single commit costs the disk._

While one flush is on its way to the disk, the other commits queue up. The next
flush takes them all. This is _group commit_, and nobody configured it. It also
means that a benchmark with one client tells you about your disk and nothing
about your database.

If you can afford to lose the last moment, `synchronous_commit = off` doesn't
wait at all. After a crash you may miss the commits of up to three times
`wal_writer_delay`, which makes 600 ms by default. The database is never
corrupted.[^async] You can set it for a single transaction. Courier positions
qualify, since the next ping is seconds away. Payments don't.

> [!WARNING]
> `fsync = off` looks like a stronger version of the same setting. It isn't. It
> gives up the order of the writes, and after a power cut or a crash of the
> machine the database can be damaged beyond repair.[^config-wal] Our `kill`
> wouldn't have shown you that. It stopped Postgres, and the operating system
> kept its cache. Use the setting for a test database you'd rather recreate than
> restore.

### Eight kilobytes at a time

Nobody queries the files. A backend that wants a page looks for it in _shared
buffers_, one block of memory that all backends share. If it's missing, the
backend reads it from the disk into there. The default size is 128 MB, which is
16,384 pages.

The orders alone are 96 MB. So what happens to everybody else's pages when
somebody sums them up?

```sql
SET max_parallel_workers_per_gather = 0;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT sum(total) FROM orders;

SELECT count(*) AS buffers FROM pg_buffercache
WHERE relfilenode = pg_relation_filenode('orders');
```

```text
                        QUERY PLAN
-----------------------------------------------------------
 Aggregate (actual rows=1.00 loops=1)
   Buffers: shared read=12282
   ->  Seq Scan on orders (actual rows=1000000.00 loops=1)
         Buffers: shared read=12282
...

 buffers
---------
      94
```

It read 12,282 pages and left 94 behind. A scan of a table larger than a quarter
of the cache gets a small ring of buffers and reuses them over and
over.[^buffer-readme] So one report can't push out what the evening rush needs.
It also means that running the query twice won't warm the cache. Remember that
when you tune one.

For everything else the cache has to pick a victim. Ask for one order twice, and
see what its page has collected:

```sql
SELECT status FROM orders WHERE id = 999963;
SELECT status FROM orders WHERE id = 999963;

SELECT relblocknumber, usagecount, isdirty FROM pg_buffercache
WHERE relfilenode = pg_relation_filenode('orders')
  AND relblocknumber = 12281;
```

```text
 relblocknumber | usagecount | isdirty
----------------+------------+---------
          12281 |          3 | f
```

Every visit adds one to the count, up to five. The sum left it at one, and
you've added two. When a buffer is needed, a hand goes around all of them like
the hand of a clock. It takes one off each count it passes and stops at the
first zero.[^buffer-readme] If nobody asks for Bram's page again, its count of 3
lasts for three rounds, and the fourth takes the buffer. A page that is used all
the time is never at zero when the hand comes by. It's cheaper than keeping a
list in order, and nearly as good.

A miss in shared buffers isn't always a trip to the disk, because the operating
system caches files as well. That is why the usual advice is 25% of the memory
for `shared_buffers`, and rarely more than 40%.[^config-resource]

The other memory setting is `work_mem`, and the usual mistake is to read it as a
limit per query. It's the limit for one sort, and a hash table may take twice as
much. A query can have several of each, in several parallel processes, on every
connection.[^config-resource] With 200 connections and 64 MB, one sort on each
is 12.5 GB, and one hash table on each can be twice that. So a bad evening can
ask for more memory than the machine has. Leave it low, and look for `Disk:` or
for more than one `Batches:` in the plans that matter. Raise it for those, with
`SET LOCAL`.

As for the three `io worker` processes at the beginning, they are new in
version 18. When you scan a large table, your backend hands them the reads, up
to 16 pages in one request. Meanwhile it goes on with the rows it already
has.[^config-resource]

> [!NOTE]
> PG 19: `io_workers` is gone. The server starts and stops workers itself,
> between `io_min_workers` and `io_max_workers`.[^pg19]

### Three steps down an index

One order in a million rows, and `EXPLAIN` says `shared hit=4`. Let's go and get
the four pages by hand. The first page of an index says where its root is:

```sql
SELECT root, level FROM bt_metap('orders_pkey');

SELECT ctid, reverse(decode(data, 'hex'))::bigint AS from_id
FROM bt_page_items('orders_pkey', 412)
ORDER BY itemoffset DESC LIMIT 2;
```

```text
 root | level
------+-------
  412 |     2

   ctid   | from_id
----------+---------
 (2700,1) |  938791
 (2414,1) |  834481
```

The root is page 412. It has ten entries, and I've asked for the last two. Each
one says that ids from here on are in the page named by its ctid. (The `reverse`
is there because the bytes are backwards, as before.) Bram's id is above 938791,
so the next page is 2700, and after that the one it sends us to. If you've
changed `orders` in earlier chapters, your page numbers can be different. Follow
yours.

```sql
SELECT ctid, reverse(decode(data, 'hex'))::bigint AS from_id
FROM bt_page_items('orders_pkey', 2700)
ORDER BY itemoffset DESC LIMIT 2;

SELECT ctid, reverse(decode(data, 'hex'))::bigint AS id
FROM bt_page_items('orders_pkey', 2744)
WHERE reverse(decode(data, 'hex'))::bigint = 999963;
```

```text
   ctid   | from_id
----------+---------
 (2744,1) |  999913
 (2743,1) |  999547

    ctid    |   id
------------+--------
 (12281,43) | 999963
```

```text The way from the root of the index to the row in the table
 ┌──────────────┐   ┌──────────────┐   ┌───────────────┐   ┌─────────────┐
 │ root         │   │ inner page   │   │ leaf          │   │ table       │
 │ page 412     │ > │ page 2700    │ > │ page 2744     │ > │ page 12281  │
 │ 938791: 2700 │   │ 999913: 2744 │   │ 999963:       │   │ pointer 43  │
 │              │   │              │   │ (12281,43)    │   │ Bram        │
 └──────────────┘   └──────────────┘   └───────────────┘   └─────────────┘
```

_Figure: Three index pages and one table page. A table a hundred times larger
would need one more._

A page of this index has room for a few hundred entries, and every level
multiplies the reach by that. So a bigger table hardly adds steps. What it can
do is outgrow the memory, and then the same four pages come from the disk.

When another entry has to go into a full leaf, Postgres first tries to make
room. It throws out entries that lead to dead rows, and it merges entries with
the same key into one, with a list of ctids behind it.[^btree-doc] If that isn't
enough, it moves about half of the leaf to a new page and adds an entry one
level up. That's a _page split_. Ids that keep growing are a special case. They
always go to the last leaf, and there a split leaves the old page 90% full,
because nobody is coming back to it. Random ids come back to every page.
[Chapter 3](./writing-data-and-schemas.md#what-to-call-a-row) showed how large
their index gets. Here is why:

```sql
CREATE TABLE lab_sequential (id bigint PRIMARY KEY);
CREATE TABLE lab_random (id uuid PRIMARY KEY);
INSERT INTO lab_sequential SELECT generate_series(1, 200000);
INSERT INTO lab_random SELECT uuidv4() FROM generate_series(1, 200000);

SELECT index, leaf_pages, avg_leaf_density AS percent_full
FROM unnest(ARRAY['lab_sequential_pkey', 'lab_random_pkey']) AS index,
     pgstatindex(index);
```

```text
        index        | leaf_pages | percent_full
---------------------+------------+--------------
 lab_sequential_pkey |        547 |        89.95
 lab_random_pkey     |       1030 |        67.04
```

The random index is a third empty, and that isn't the worst part. Its next
insert can land on any of the 1,030 leaves, so all of them have to stay in
memory. And you've seen what the first change to a page after a checkpoint costs
the log.

An index entry has no `xmin` and no `xmax`. So even when the leaf has every
column you asked for, it can't say whether you are allowed to see the row.
Postgres keeps a small map beside each table, with a bit for every page on which
all rows are visible to everyone. The index-only scan from
[chapter 4](./indexes-explain-optimization.md#an-index-that-answers-alone) looks
there first, and goes to the table where the bit is missing.[^ios] Vacuum sets
those bits, and any change to the page clears them. So on a busy table such a
scan is at its best right after a vacuum, and gets slower until the next one.

> [!NOTE]
> PG 19: an ordinary query can set the bits too, when it reads a page on which
> everything is visible.[^pg19]

### What the planner counts

Bram's order has a primary key, a unique index, and a table with 172 rows. Ask
for him:

```sql
ANALYZE dispatch_board;
EXPLAIN SELECT * FROM dispatch_board WHERE order_id = 999963;
```

```text
                          QUERY PLAN
---------------------------------------------------------------
 Seq Scan on dispatch_board  (cost=0.00..4.15 rows=1 width=57)
   Filter: (order_id = 999963)
```

It reads the whole table and ignores the index. Somebody usually files a bug at
this point. Do the sum instead. The table has two pages, and reading a page in
sequence costs 1. Each of the 172 rows costs 0.01 to process, and 0.0025 for
comparing its id.[^config-query] That's 2 + 172 × 0.0125, and it comes to 4.15.
Now forbid the sequential scan, to see the price of the other plan:

```sql
SET enable_seqscan = off;
EXPLAIN SELECT * FROM dispatch_board WHERE order_id = 999963;
RESET enable_seqscan;
```

```text
                                 QUERY PLAN
----------------------------------------------------------------------------
 Index Scan using dispatch_board_pkey on dispatch_board
     (cost=0.14..8.16 rows=1 width=57)
   Index Cond: (order_id = 999963)
```

The index plan has one index page and one table page to fetch. They could be
anywhere on the disk, and a random page costs 4. Two of those are 8 before
anything else is counted, so reading two pages in a row wins. The planner has no
rule that says "use the index". It prices the candidates and takes the cheapest.

A price is only as good as the row count it is multiplied by, and those counts
are guesses from a sample that `ANALYZE` took. When a guess is wrong by a factor
of a hundred, so is the plan above it.
[Chapter 4](./indexes-explain-optimization.md#what-the-planner-believes) finds
such guesses and repairs them.

With joins, the order matters as much as the method. Postgres finds the cheapest
way to join each pair of tables, then builds on those for every three, and so
on.[^optimizer] The number of orders explodes, so there are limits. Beyond 8
tables it stops rearranging subqueries and explicit joins freely, and from 12 it
switches to a randomized search.[^config-query] In a report with fifteen joins,
the order you wrote them in begins to matter.

One of the prices deserves a second look. `random_page_cost = 4` is already a
compromise. A random read from a disk costs far more than that, and the manual
assumes that most of them are found in memory.[^config-query] If nearly all of
yours are, 4 is too high. I'd try 1.1 in a session, compare the plans that
matter, and then set it for everybody.

### Waiting for a lock

Readers don't wait for writers. Two writers who want the same row do. Let the
support desk open Bram's order for editing, and leave it open while Ruben is on
the phone:

```sql
BEGIN;
SELECT status FROM dispatch_board WHERE order_id = 999963 FOR UPDATE;
```

```sql
-- session B
SELECT ctid, xmin, xmax, status FROM dispatch_board WHERE order_id = 999963;

UPDATE dispatch_board SET note = 'Ring twice'
WHERE order_id = 999963; -- waits
```

```text
  ctid  | xmin | xmax |  status
--------+------+------+-----------
 (1,64) | 2061 | 2068 | picked_up
```

B could read the row at once, and then it hangs on the update. Look at `xmax`.
Earlier it meant "replaced by". This time a flag beside it says that transaction
2068 only holds a lock. The lock on a row is stored in the row.[^tuplock] So
Postgres can lock a million rows without a million entries in memory. It never
has to turn row locks into a table lock to save space. The price is that locking
a row writes to its page.

Since the lock is a transaction number, waiting for the row means waiting for
that transaction to end. A third session can see it:

```sql
-- session C
SELECT pid, pg_blocking_pids(pid) AS blocked_by, wait_event_type AS type,
       wait_event AS event, state, left(query, 22) AS query
FROM pg_stat_activity
WHERE backend_type = 'client backend' AND pid <> pg_backend_pid();
```

```text
 pid | blocked_by |  type  |     event     |        state        |  query
-----+------------+--------+---------------+---------------------+---------...
  47 | {}         | Client | ClientRead    | idle in transaction | SELECT s...
  67 | {47}       | Lock   | transactionid | active              | UPDATE d...
```

Keep this query somewhere. It answers most calls that begin with "the database
is slow". Start with the row that nobody blocks. Session 47 isn't doing
anything. It is _idle in transaction_, waiting for a client that has gone to do
something else.

```sql
COMMIT;
```

B's update goes through.

Locks on whole tables do live in shared memory, in a table of their own that
`pg_locks` shows. Every statement that uses a table takes one, and most of them
get along. A plain `SELECT` takes the weakest, `ACCESS SHARE`, and only the
strongest conflicts with it, `ACCESS EXCLUSIVE`.[^locking] `DROP TABLE` takes
that one, and so do most forms of `ALTER TABLE`. Locks are given out in the
order of asking, which is how one migration stopped checkout in
[chapter 3](./writing-data-and-schemas.md#changing-a-table-that-is-in-use).

There is a second family of locks that you never ask for. When a backend changes
a page or adds to the log, it holds a _lightweight lock_ on that piece of shared
memory, usually too briefly to measure. You meet them only when they are
crowded. While the group commit script had 32 clients running, I looked at
`pg_stat_activity` three times. Each time 31 clients had the event type `LWLock`
and the event `WALWrite`, and one had `IO` and `WalSync`. One client is
flushing, and 31 hope that it takes their commit along. If `LWLock` fills that
view on your server for minutes, try fewer connections before anything else.

### The same bytes on another machine

The log already describes every change to every page. Take a second machine with
a copy of the files, send it the log, and let it do nothing but crash recovery
all day. That's a replica, and Postgres calls it a _standby_. And that is
physical replication, more or less all of it.

The compose file for this chapter adds a standby:

```sh
export COMPOSE_FILE=compose.yaml:internals/compose.replica.yaml
docker compose up -d --wait
```

Open a terminal to it with `docker compose exec standby psql -U delivery`, and
look for Bram:

```sql
-- standby
SELECT order_id, note, ctid, xmin FROM dispatch_board
WHERE order_id = 999963;

UPDATE dispatch_board SET note = 'hello' WHERE order_id = 999963;
```

```text
 order_id |    note    |  ctid  | xmin
----------+------------+--------+------
   999963 | Ring twice | (1,65) | 2069

ERROR:  cannot execute UPDATE in a read-only transaction
```

You get the same ctid and the same `xmin` on the primary. The row is on the same
page behind the same pointer, dead neighbors included, because the standby
didn't run the update. It was told which bytes to change. So a standby can't
leave out a table, have an index of its own, or run another major version. If
the primary's table is 99% dead rows, so is this one.

How far behind is it? Stop the replay, change something, and see:

```sql
-- standby
SELECT pg_wal_replay_pause();
```

```sql
UPDATE dispatch_board SET note = 'At the door' WHERE order_id = 999963;
```

```sql
-- standby
SELECT note FROM dispatch_board WHERE order_id = 999963;
```

```text
    note
------------
 Ring twice
```

```sql
SELECT application_name, sync_state,
       pg_wal_lsn_diff(pg_current_wal_lsn(), flush_lsn) AS not_flushed,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS not_replayed
FROM pg_stat_replication;
```

```text
 application_name | sync_state | not_flushed | not_replayed
------------------+------------+-------------+--------------
 standby          | async      |           0 |         4296
```

The standby has all of the log safely on its disk, and it hasn't applied the
last 4 kB. Those are two questions, and people mix them up. The first is whether
you'd lose data if the primary died now. The second is whether a reader on the
standby sees what you just wrote. A user who saves an address and gets the old
one back on the next page has met the second.

```sql
-- standby
SELECT pg_wal_replay_resume();
```

By default the primary waits for neither. You can make it wait, by naming the
standby in `synchronous_standby_names`. Then `synchronous_commit` decides what a
commit waits for:[^config-wal]

| `synchronous_commit` | A commit waits until             | Good for                       |
| -------------------- | -------------------------------- | ------------------------------ |
| `off`                | nothing at all                   | pings, page views              |
| `local`              | the log is on the primary's disk | skipping the standby this once |
| `remote_write`       | the standby's system has the log | rarely worth it                |
| `on`                 | the log is on the standby's disk | payments                       |
| `remote_apply`       | the standby has applied it       | reading your own writes there  |

Know what you ask for. If the only synchronous standby goes away, commits on the
primary wait for its return, and they are very patient.[^standby] Name at least
two standbys, with `ANY 1 (a, b)`.

A standby that is only disconnected needs the log it has missed. A _replication
slot_ on the primary remembers how far it got, and keeps the log until it has
been fetched.[^standby] Our standby made one, called `standby`. If you remove
the machine and forget the slot, the primary keeps its log forever, and one day
its disk is full. Set `max_slot_wal_keep_size` to a size you can afford, since
the default is no limit.[^config-repl]

Logical replication reads the same log but translates it back into rows. The
other side can be a newer version, have its own indexes, and take only some
tables. That makes it the tool for upgrades and for feeding other systems. It
doesn't carry schema changes,[^logical] so somebody has to remember those.
Chapter 21 fails over for real, and the
[handbook's page on replication](../../system-design/core-concepts/replication.md)
has the theory for any database.

> [!NOTE]
> PG 19: a session on the standby can `WAIT FOR LSN` until a certain write has
> arrived, which solves the saved address without slowing down every commit.
> With `wal_level = replica`, logical replication can be turned on without a
> restart. It can also copy sequence values, when you ask for it with
> `ALTER SUBSCRIPTION … REFRESH SEQUENCES`, if the publisher runs 19 too.[^pg19]

Before you point the reports at a standby, there's one conflict to know. The
primary vacuums a row away, because nobody there can see it. The standby gets
the record that removes it, while a report on the standby is still reading that
version. By default the standby waits for up to 30 seconds, and then it cancels
the report.[^hot-standby] There is a setting against this,
`hot_standby_feedback`. Most teams turn it on the first time it happens to them,
and the reports are fine from then on.

### Cleaning up after Bram

At 19:32 he opens the door. The estimate was right, for once, and the order
leaves the board:

```sql
DELETE FROM dispatch_board WHERE order_id = 999963;

SELECT lp, lp_off, lp_flags, lp_len, t_xmin, t_xmax
FROM heap_page_items(get_raw_page('dispatch_board', 1))
WHERE lp_flags > 1 OR substr(t_data, 1, 8) = '\x1b420f0000000000';
```

```text
 lp  | lp_off | lp_flags | lp_len | t_xmin | t_xmax
-----+--------+----------+--------+--------+--------
  38 |    127 |        2 |      0 |        |
  39 |   6168 |        1 |     56 |   2036 |   2037
  40 |   6112 |        1 |     56 |   2037 |   2038
...
  65 |   4696 |        1 |     67 |   2069 |   2070
  66 |   4624 |        1 |     68 |   2070 |   2071
 127 |   6224 |        1 |     56 |   2035 |   2036
(30 rows)
```

He's all over the page. A delete only sets `xmax`, so his last version is still
there at pointer 66, with 28 older ones since the last pruning. (A rollback
leaves such remains as well. That's why it is so quick in Postgres. It cleans up
nothing.)

Pruning would get most of this once the page is nearly full. But it can't touch
the index, so it has to leave pointer 38, where the index entry leads. The rest
is the job of _vacuum_. It goes over the table and collects the dead rows,
removes their entries from every index, and only then marks the pointers as
free. When very few pages have dead rows, it may leave the last two steps for a
later run.[^vacuum]

```sql
VACUUM (VERBOSE) dispatch_board;
```

```text
INFO:  finished vacuuming "delivery.delivery.dispatch_board": index scans: 1
pages: 0 removed, 2 remain, 2 scanned (100.00% of total), 0 eagerly scanned
tuples: 29 removed, 171 remain, 0 are dead but not yet removable
removable cutoff: 2072, which was 0 XIDs old when operation ended
...
index scan needed: 2 pages from table (100.00% of total) had 2 dead item
    identifiers removed
...
```

Bram is gone. There are two things here you should be able to find in any vacuum
report, `not yet removable` and `removable cutoff`. The cutoff is called the
_xmin horizon_. Up to that transaction, every open snapshot agrees about the
past, so a row that died before it is dead for everybody and can go. A row that
died later must stay, whether or not anybody will ever read it.

So who holds it back? At the default isolation level a session has a snapshot
only while a query runs. An idle transaction that has done nothing but read is
harmless here, unless it has a cursor open. One that has written something holds
the horizon until it ends. So does one at `REPEATABLE READ`, because it keeps
its first snapshot. And there's one horizon for all the ordinary tables of a
database.[^horizon] Such a transaction may have looked at nothing but
`restaurants`, and `dispatch_board` can't be cleaned either.

Vacuum also updates two maps that sit beside the table:

```sql
SELECT v.blkno, v.all_visible, v.all_frozen, f.avail AS free_bytes
FROM pg_visibility_map('dispatch_board') AS v
JOIN pg_freespace('dispatch_board') AS f USING (blkno);
```

```text
 blkno | all_visible | all_frozen | free_bytes
-------+-------------+------------+------------
     0 | t           | f          |         96
     1 | t           | f          |       6080
```

The first is the visibility map, which the index-only scan needed. The second is
the free space map, and the next insert will find page 1 with it.[^fsm] What you
don't see is a smaller table. Vacuum makes room inside the file. It can cut off
empty pages, but only at the end of the file, so one live row on the last page
keeps the whole length.

Autovacuum runs this for you. By default it wakes up once a minute, and vacuums
a table when 50 rows plus a fifth of the table have died.[^config-vacuum] See
what that means for tables of different sizes:

```sql
SELECT s.relname, c.reltuples::bigint AS live,
       (50 + 0.2 * c.reltuples)::bigint AS vacuum_after
FROM pg_stat_user_tables AS s JOIN pg_class AS c ON c.oid = s.relid
WHERE s.relname IN ('dispatch_board', 'orders', 'courier_positions')
ORDER BY live;
```

```text
      relname      |  live   | vacuum_after
-------------------+---------+--------------
 dispatch_board    |     171 |           84
 orders            | 1000000 |       200050
 courier_positions | 4382134 |       876477
```

A fifth is right for small tables and late for big ones. Since version 18
there's a cap, `autovacuum_vacuum_max_threshold`, but it is 100 million rows.
Give each of your largest tables an `autovacuum_vacuum_scale_factor` of 0.01 or
0.02. At 0.01, the courier positions get their vacuum after 43,871 dead rows and
not after 876,477. When vacuum can't keep up, somebody will want to turn it off
because it is "always running". It's always running because it's behind. Let it
work harder, by raising `autovacuum_vacuum_cost_limit`.

You couldn't really turn it off if you tried. A transaction number has 32 bits,
and a busy database gets through four billion of them. After that they start
again from the beginning. To make this work, Postgres looks at them as a circle.
For any number, two billion are in the past and two billion in the
future.[^vacuum] If a row were left alone for long enough, its `xmin` would drop
off the past and turn up in the future. The row would vanish, as something that
hasn't happened yet. This is called _wraparound_.

So vacuum marks old rows as _frozen_, which means "older than everybody", and
their `xmin` doesn't matter anymore. How long ago was that done here?

```sql
SELECT relname, age(relfrozenxid) AS xids_ago
FROM pg_class WHERE relname IN ('dispatch_board', 'payments')
ORDER BY relname;
```

```text
    relname     | xids_ago
----------------+----------
 dispatch_board |      215
 payments       |     1230
```

Yours are much larger if you ran the group commit script, because each of its
commits used up a number.

By default, at 200 million a vacuum starts for that table even if you've turned
autovacuum off. If something stops it, the log fills with warnings when 40
million are left. At 3 million the server refuses to hand out new numbers, and
every write fails.[^vacuum] With a thousand writing transactions per second,
that's less than 25 days from a freshly frozen table to the end. An alarm on
`max(age(datfrozenxid))` in `pg_database` at 500 million gives you weeks.

The advice for that day has changed. Old books send you to single-user mode. The
manual says not to. Close the old transactions, drop what holds the horizon, and
run a plain `VACUUM` in the database.[^vacuum]

> [!NOTE]
> PG 19: autovacuum can use parallel workers for the indexes, and it picks the
> neediest table first. `pg_stat_autovacuum_scores` shows the ranking. The
> warnings begin at 100 million transactions left.[^pg19]

## Worked example

You now know everything Ines knew. This script gives you the board of that
morning, at a small scale: [sick-board.sh](./code/internals/sick-board.sh).
Don't read it yet.

```sh
internals/sick-board.sh
```

### Dead rows, or free space?

`pgstattuple` reads the whole table and tells you what the bytes are:

```sql
SELECT pg_size_pretty(table_len) AS size, tuple_count, dead_tuple_count,
       dead_tuple_percent, free_percent
FROM pgstattuple('dispatch_board');
```

```text
   size   | tuple_count | dead_tuple_count | dead_tuple_percent | free_percent
----------+-------------+------------------+--------------------+--------------
 10016 kB |         172 |           172000 |              92.35 |         0.55
```

This decides what to do next. If it were free space, the damage would be old and
the cause might be gone. Dead rows mean that it is happening now. And there are
exactly a thousand for each living one, so nothing has been cleaned up at all.

### What does vacuum say?

Autovacuum ran without an error, but that only means it reached the end of the
table. Run one yourself and read the two lines:

```sql
VACUUM (VERBOSE) dispatch_board;
```

```text
...
pages: 0 removed, 1252 remain, 1252 scanned (100.00% of total), 0 eagerly
    scanned
tuples: 0 removed, 172172 remain, 172000 are dead but not yet removable
removable cutoff: 2075, which was 1000 XIDs old when operation ended
...
```

Vacuum found all 172,000 and was allowed to remove none. Somebody holds the
horizon, a thousand transactions back. That's all of the board's updates, since
each round was one.

### Who is it waiting for?

The first suspect is a session with an open transaction:

```sql
SELECT pid, state, now() - xact_start AS open_for
FROM pg_stat_activity
WHERE xact_start < now() - interval '1 second';
```

```text
 pid | state | open_for
-----+-------+----------
(0 rows)
```

Nobody. This is where Kofi and Ines were stuck. It's also where a lot of people
restart the primary, and it wouldn't have helped. Sessions are only one of the
things that can hold the horizon. The others are replication slots and
transactions that were prepared for a two-phase commit and forgotten.
[horizon.sql](./code/internals/horizon.sql) asks all three. Save that one too:

```sh
docker compose exec -T db psql -U delivery -f /code/internals/horizon.sql
```

```text
     who      | detail | xids_back
--------------+--------+-----------
 slot standby | active |      1000
```

It's the standby. But a standby is only a copy, and it can't write anything. How
can it keep a row alive on the primary?

By asking. Three weeks before, Nadia's weekly revenue report had been canceled
on the standby, twice, in the middle of closing the books. It was the conflict
from [before](#the-same-bytes-on-another-machine): vacuum on the primary had
removed rows the report was still reading. So someone turned on
`hot_standby_feedback`, and it worked. The standby now tells the primary what
its oldest snapshot is, and the primary keeps every row that snapshot could
need. Ines remembers it well. She was the one who turned it on.

So look for the old transaction over there:

```sql
-- standby
SELECT pid, application_name, state, now() - xact_start AS open_for
FROM pg_stat_activity
WHERE xact_start < now() - interval '1 second';
```

```text
 pid | application_name |        state        |    open_for
-----+------------------+---------------------+-----------------
  61 | weekly-report    | idle in transaction | 00:00:13.188468
```

On the real server it said fourteen days. The report runs at `REPEATABLE READ`,
so that all its sums agree, and it had finished its queries in a minute. Then
the job hung while it uploaded the spreadsheet, with the transaction and its
snapshot still open. Nobody had noticed, because nobody watches a machine that
is "only the replica".

### Get the space back

End the session on the standby. The primary hears about it within ten seconds,
because that's how often a standby reports in:

```sql
-- standby
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
WHERE application_name = 'weekly-report';
SELECT pg_sleep(12);
```

```sql
VACUUM dispatch_board;

SELECT pg_size_pretty(table_len) AS size, tuple_count, dead_tuple_count,
       dead_tuple_percent, free_percent
FROM pgstattuple('dispatch_board');

SELECT DISTINCT (ctid::text::point)[0] AS page FROM dispatch_board ORDER BY 1;
```

```text
   size   | tuple_count | dead_tuple_count | dead_tuple_percent | free_percent
----------+-------------+------------------+--------------------+--------------
 10016 kB |         172 |                0 |                  0 |        99.56

 page
-------
  1250
  1251
```

The dead rows are gone, and the table is still 10 MB, 99% of it air. The living
rows are on the last two pages, so vacuum can't cut anything off. You could
leave it. New versions will fill the space, and the table won't grow until they
have. But every count of the board reads 1,252 pages where two would do, and at
2.4 GB nobody wants that.

`VACUUM FULL` writes a new, tight copy of the table and its indexes. It needs
the strongest lock for as long as that takes, so it gets the same timeout as an
`ALTER TABLE`:

```sql
SET lock_timeout = '2s';
VACUUM FULL dispatch_board;
RESET lock_timeout;

SELECT pg_size_pretty(pg_relation_size('dispatch_board')) AS size;
```

```text
 size
-------
 16 kB
```

For 172 rows that lock is over before Tomasz notices. For a table with two
gigabytes of living rows it isn't, and then use `pg_repack`, an extension that
does the copying beside the running table.[^repack]

> [!NOTE]
> PG 19: `REPACK` replaces `VACUUM FULL` and `CLUSTER`, which still work. With
> `REPACK (CONCURRENTLY)` the table stays usable while it is copied.[^pg19]

### What keeps it from coming back

Ines didn't turn the feedback off, because then the report would be canceled
again. She gave the standby a limit instead:

```sql
-- standby
ALTER SYSTEM SET idle_in_transaction_session_timeout = '10min';
SELECT pg_reload_conf();
```

A session that does nothing inside a transaction for ten minutes is now cut off,
and the horizon moves on. She set the same on the primary. And the disk alarm
got a colleague, `horizon.sql` once a minute, which would have complained on the
first evening.

That leaves the honest case. If the report really needed four hours of queries,
the board would collect four hours of dead rows. No idle timeout helps against a
query that's working. [Chapter 7](./message-queue.md) will tell you to run long
reports on a replica. That's still right, but with feedback on, a replica is no
longer a separate world. A report that long wants a standby of its own, without
feedback and with `max_standby_streaming_delay` raised. Then that standby falls
behind, and nobody else has to wait.

## Trade-offs and failure modes

With most settings in this chapter you see the price on the day you change them.
With these three you see it on a bad day:

| You change                  | You gain                    | You pay                                       |
| --------------------------- | --------------------------- | --------------------------------------------- |
| `fsync = off`               | fast writes                 | possibly the whole database                   |
| `hot_standby_feedback = on` | reports that survive        | bloat on the primary, for as long as they run |
| a replication slot          | a standby that can catch up | a full disk, when the standby never does      |

The failures have a pattern that's useful at a bad moment. When everything is
slow at once, look at waits first, and use the query with `pg_blocking_pids`.
When one table gets slower every day, look at its dead rows and then at the
horizon. When the disk fills up and no table grew, look at `pg_wal` and the
slots. In the first two cases the cause is often one session that says
`idle in transaction`.

What you've learned here transfers better than the settings do. The problems are
the same in every database, and each one has put the bill somewhere else:

| Problem                     | Postgres                            | Elsewhere                                            |
| --------------------------- | ----------------------------------- | ---------------------------------------------------- |
| Where old versions live     | in the table, until vacuum          | InnoDB: in undo logs, until purge[^my-mvcc]          |
| How an index finds a row    | by its place on disk                | InnoDB: by primary key, then once more[^my-index]    |
| A half-written page         | full page copies in the log         | InnoDB: the doublewrite buffer[^my-doublewrite]      |
| Which page leaves the cache | a clock hand and a count up to five | InnoDB: a list with an old and a young end[^my-pool] |
| Many random writes          | pages changed in place, then vacuum | RocksDB: sorted files, compaction[^rocks-compaction] |

One thing none of this fixes is a query that shouldn't run. I'd look at the plan
before I look at `shared_buffers`, every time.

## Tips and tricks

The advice so far came with its reasons. These five had no place in Bram's
evening:

| Part     | Tip                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Vacuum   | Set `log_autovacuum_min_duration = 0`. Each run then logs what `VACUUM (VERBOSE)` told us, the cutoff included.[^config-log]                |
| Locks    | Turn on `log_lock_waits`. Whoever waits longer than a second is in the log the next morning.[^config-log]                                   |
| Planner  | Run `ANALYZE` after a bulk load. Until then the planner works with the old numbers.[^populate]                                              |
| Indexes  | Rebuild indexes that were made before version 13, with `REINDEX CONCURRENTLY`. They don't merge duplicates yet.[^pg13]                      |
| Standbys | Set `idle_replication_slot_timeout`, new in version 18, to a few days. A slot that nobody has used for that long is given up.[^config-repl] |

> [!NOTE]
> PG 19: `log_lock_waits` is on by default, and the new view `pg_stat_lock`
> counts waits per kind of lock.[^pg19]

## Cheat sheet

| Part        | Where to look                                          | What changes it                                       |
| ----------- | ------------------------------------------------------ | ----------------------------------------------------- |
| Processes   | `pg_stat_activity`                                     | `max_connections`, the pool                           |
| Page        | `heap_page_items(get_raw_page(t, n))`                  | column order, `fillfactor`                            |
| Versions    | `ctid`, `xmin`, `xmax`, `n_tup_hot_upd`                | fewer indexes, `fillfactor`                           |
| Log         | `pg_get_wal_records_info`, `pg_stat_wal`, `pg_stat_io` | `synchronous_commit`, `wal_compression`               |
| Checkpoints | `pg_stat_checkpointer`                                 | `max_wal_size`, `checkpoint_timeout`                  |
| Cache       | `pg_buffercache`, `EXPLAIN (ANALYZE)`                  | `shared_buffers`                                      |
| Sorts       | `Sort Method` in the plan, `log_temp_files`            | `work_mem`                                            |
| B-tree      | `bt_page_items`, `pgstatindex`, `pg_stat_user_indexes` | the key, `REINDEX CONCURRENTLY`                       |
| Planner     | `EXPLAIN`, `pg_stats`                                  | `ANALYZE`, `random_page_cost`                         |
| Locks       | `pg_blocking_pids`, `pg_locks`                         | `lock_timeout`, shorter transactions                  |
| Standby     | `pg_stat_replication`, `pg_replication_slots`          | `synchronous_commit`, `max_slot_wal_keep_size`        |
| Vacuum      | `VACUUM (VERBOSE)`, `n_dead_tup`, `pg_visibility_map`  | `autovacuum_vacuum_scale_factor`, cost limit          |
| Horizon     | [horizon.sql](./code/internals/horizon.sql)            | `idle_in_transaction_session_timeout`, dropping slots |
| Wraparound  | `age(datfrozenxid)` in `pg_database`                   | a plain `VACUUM`                                      |

## Self-check

1. A colleague wants an index on `dispatch_board (eta)` so that the screen can
   sort 172 rows. What does it cost, and who pays?
2. The update is committed, and the page on disk is still the old one. Why is
   that safe? And what would go wrong if the page got there before the log?
3. A single query reads `restaurants` for an hour and touches no other table.
   Why does it make `dispatch_board` grow?
4. Vacuum says it removed 172,000 rows, and the file is as large as before. Did
   it do anything useful?
5. Your standby reports `not_flushed` 0 and `not_replayed` 50 MB. The primary
   burns down. What have you lost, and what do you have to wait for?
6. The planner ignores the primary key of the board. Name two things, one about
   the table and one about the settings, that would make it change its mind.

Answers are in [appendix A](./solutions.md).

## Exercises

The standby from the worked example can stay up for these, but turn its feedback
off. It reports its snapshot only every ten seconds, and until the next report
the primary keeps every row that dies. Your tables would grow for a reason that
has nothing to do with the exercise.

```sql
-- standby
ALTER SYSTEM SET hot_standby_feedback = off;
SELECT pg_reload_conf();
```

Run [setup.sql](./code/internals/setup.sql) whenever you want a fresh board.

1. **Easy.** Which of the three tables `orders`, `order_items`, and
   `courier_positions` fits the most rows on a page? Answer from `pg_class`,
   then find out why with `pg_column_size`.
2. **Easy.** Write a query that shows for each table what share of its updates
   was HOT. Set every `note` on a fresh board with one `UPDATE`, and look. Then
   give the board a `fillfactor` of 45, rewrite it with `VACUUM FULL`, and set
   the notes again.
3. **Medium.** Add an index on `dispatch_board (eta)` and repeat the first loop
   of the chapter, the one with `COMMIT`. Compare the size of the table and both
   indexes with a run without it.
4. **Medium.** Find the seq scan's tipping point. Up to which `n` does
   `SELECT * FROM orders WHERE id <= n` use the index? Then find it again with
   `random_page_cost = 1.1`.
5. **Medium.** Measure the log. How many bytes of WAL do 1,000 single-row
   updates of the board produce directly after a `CHECKPOINT`? How many do the
   next 1,000? Now do one `UPDATE` of all rows, and compare bytes per row.
6. **Medium.** Repair this one. Ruben says the board "hangs every evening, for a
   minute or so, then it's fine". The log shows a nightly job that runs
   `ALTER TABLE dispatch_board ALTER COLUMN note SET DEFAULT ''`. Rebuild the
   hang with three sessions, name the one to blame, and change the job.
7. **Medium.** Make a table with a `boolean`, a `bigint`, a `boolean`, another
   `bigint`, a `boolean`, and a third `bigint`, in that order. Fill it with a
   million rows. How much smaller can you make it without changing a type?
8. **Hard.** Diagnose this one. Create a sick table with
   `CREATE TABLE lab_sick WITH (autovacuum_enabled = off) AS SELECT * FROM dispatch_board`,
   give it a primary key, and run ten rounds of updates. Then delete all rows
   but the last ten. Write one query that tells dead rows from free space from
   live rows, and decide between `VACUUM`, `VACUUM FULL`, and doing nothing.
9. **Hard.** Break the slot. Set `max_slot_wal_keep_size` to 32 MB, stop the
   standby with `docker compose stop standby`, and copy the `orders` into a lab
   table. How much log does the primary keep for the standby, and what happens
   at the next checkpoint? Say what you'd have to do with the standby then.
10. **Hard.** Make two transactions deadlock over a single row of the board. A
    second table with a foreign key to it will get you there. Then fix it by
    changing one lock, without a retry.

## Mini-project

Build a clinic for sick databases, with three patients. You'll make each of them
ill on purpose, prove the diagnosis with a query, and cure it while the database
stays up.

**The patients**

- A bloated table, at least 50 times larger than its live rows need, with
  something that keeps vacuum from helping. Use a cause that isn't in the worked
  example. A forgotten prepared transaction is a good one, and needs
  `max_prepared_transactions` above 0.
- A wraparound warning. You don't have to burn two billion transactions.
  `pg_resetwal -x` can move the counter of a server you're ready to throw away.
  Make one with `initdb` in `/tmp` of the same container, on another port. It
  will want a file in `pg_xact` that matches the new number.
- A lock queue of at least five sessions behind one idle transaction.

**What to build**

- One script per patient that makes it ill, and that works twice in a row.
- One file, `clinic.sql`, with a query for each illness. Every query returns no
  rows on a healthy database, and names the culprit on a sick one.
- The cure for each, in SQL, without a restart and without `VACUUM FULL` as the
  first step.

**It's done when**

- `clinic.sql` is empty, then finds the right illness for each patient, then is
  empty again.
- For the bloated table, `pgstattuple` shows less than 20% dead rows and free
  space together.
- For the wraparound, `max(age(datfrozenxid))` over all databases is below 200
  million, and an `INSERT` works.
- For the queue, the waiting sessions finish on their own once you've ended one
  session, and only that one.

**If you want more.** Put a fourth patient on the standby, and let `clinic.sql`
tell from the primary which machine to go to.

When you're finished with the chapter, take the lab apart. The slot has to go as
well, or your primary will keep its log for a standby that no longer exists:

```sh
docker compose rm --stop --force --volumes standby
docker compose exec -T db psql -U delivery -q -f /code/internals/cleanup.sql
unset COMPOSE_FILE
```

## Sources

[^connect]:
    PostgreSQL Global Development Group,
    [_How Connections Are Established_](https://www.postgresql.org/docs/18/connect-estab.html),
    PostgreSQL 18 documentation, section 51.2, 2025.

[^query-path]:
    PostgreSQL Global Development Group,
    [_The Path of a Query_](https://www.postgresql.org/docs/18/query-path.html),
    PostgreSQL 18 documentation, section 51.1, 2025.

[^my-conn]:
    Oracle,
    [_Connection Interfaces_](https://dev.mysql.com/doc/refman/8.4/en/connection-interfaces.html),
    MySQL 8.4 Reference Manual, 2026.

[^page-layout]:
    PostgreSQL Global Development Group,
    [_Database Page Layout_](https://www.postgresql.org/docs/18/storage-page-layout.html),
    PostgreSQL 18 documentation, section 66.6, 2025.

[^toast]:
    PostgreSQL Global Development Group,
    [_TOAST_](https://www.postgresql.org/docs/18/storage-toast.html), PostgreSQL
    18 documentation, section 66.2, 2025.

[^my-index]:
    Oracle,
    [_Clustered and Secondary Indexes_](https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html),
    MySQL 8.4 Reference Manual, 2026.

[^hot]:
    PostgreSQL Global Development Group,
    [_Heap-Only Tuples (HOT)_](https://www.postgresql.org/docs/18/storage-hot.html),
    PostgreSQL 18 documentation, section 66.7, 2025, and
    [_README.HOT_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/README.HOT)
    in the source.

[^createtable]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html),
    PostgreSQL 18 documentation, storage parameters, 2025.

[^my-mvcc]:
    Oracle,
    [_InnoDB Multi-Versioning_](https://dev.mysql.com/doc/refman/8.4/en/innodb-multi-versioning.html),
    MySQL 8.4 Reference Manual, 2026.

[^mvcc]:
    PostgreSQL Global Development Group,
    [_Introduction_](https://www.postgresql.org/docs/18/mvcc-intro.html) to
    concurrency control, PostgreSQL 18 documentation, section 13.1, 2025.

[^pg18]:
    PostgreSQL Global Development Group,
    [_Release 18_](https://www.postgresql.org/docs/18/release-18.html),
    PostgreSQL 18 documentation, 2025.

[^wal-intro]:
    PostgreSQL Global Development Group,
    [_Write-Ahead Logging (WAL)_](https://www.postgresql.org/docs/18/wal-intro.html),
    PostgreSQL 18 documentation, section 28.3, 2025.

[^wal-config]:
    PostgreSQL Global Development Group,
    [_WAL Configuration_](https://www.postgresql.org/docs/18/wal-configuration.html),
    PostgreSQL 18 documentation, section 28.5, 2025. The "little more than half"
    is in
    [`xlog.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xlog.c),
    function `CalculateCheckpointSegments`.

[^aries]:
    C. Mohan, D. Haderle, B. Lindsay, H. Pirahesh, P. Schwarz,
    [_ARIES: A Transaction Recovery Method Supporting Fine-Granularity Locking and Partial Rollbacks Using Write-Ahead Logging_](https://cs.stanford.edu/people/chrismre/cs345/rl/aries.pdf),
    ACM Transactions on Database Systems 17(1), 1992.

[^async]:
    PostgreSQL Global Development Group,
    [_Asynchronous Commit_](https://www.postgresql.org/docs/18/wal-async-commit.html),
    PostgreSQL 18 documentation, section 28.4, 2025.

[^config-wal]:
    PostgreSQL Global Development Group,
    [_Write Ahead Log_](https://www.postgresql.org/docs/18/runtime-config-wal.html),
    PostgreSQL 18 documentation, section 19.5, 2025.

[^my-doublewrite]:
    Oracle,
    [_Doublewrite Buffer_](https://dev.mysql.com/doc/refman/8.4/en/innodb-doublewrite-buffer.html),
    MySQL 8.4 Reference Manual, 2026.

[^buffer-readme]:
    PostgreSQL Global Development Group,
    [_Notes About Shared Buffer Access Rules_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/storage/buffer/README),
    PostgreSQL 18 source, 2025. The quarter is in
    [`heapam.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/heapam.c),
    function `initscan`, and the limit of five in
    [`buf_internals.h`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/include/storage/buf_internals.h).

[^config-resource]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 documentation, section 19.4, 2025.

[^my-pool]:
    Oracle,
    [_Buffer Pool_](https://dev.mysql.com/doc/refman/8.4/en/innodb-buffer-pool.html),
    MySQL 8.4 Reference Manual, 2026.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 documentation, 2026.

[^btree-doc]:
    PostgreSQL Global Development Group,
    [_B-Tree Indexes_](https://www.postgresql.org/docs/18/btree.html),
    PostgreSQL 18 documentation, section 65.1, 2025.

[^ios]:
    PostgreSQL Global Development Group,
    [_Index-Only Scans and Covering Indexes_](https://www.postgresql.org/docs/18/indexes-index-only-scans.html),
    PostgreSQL 18 documentation, section 11.9, 2025.

[^rocks-compaction]:
    RocksDB authors,
    [_Compaction_](https://github.com/meta/rocksdb/wiki/Compaction), RocksDB
    wiki, 2026.

[^config-query]:
    PostgreSQL Global Development Group,
    [_Query Planning_](https://www.postgresql.org/docs/18/runtime-config-query.html),
    PostgreSQL 18 documentation, section 19.7, 2025.

[^optimizer]:
    PostgreSQL Global Development Group,
    [_Planner/Optimizer_](https://www.postgresql.org/docs/18/planner-optimizer.html),
    PostgreSQL 18 documentation, section 51.5, 2025. The order, from pairs to
    threes and up, is in the
    [_README_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/optimizer/README)
    of the optimizer.

[^tuplock]:
    PostgreSQL Global Development Group,
    [_Locking Tuples_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/README.tuplock),
    PostgreSQL 18 source, 2025.

[^locking]:
    PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 documentation, section 13.3, 2025.

[^standby]:
    PostgreSQL Global Development Group,
    [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html),
    PostgreSQL 18 documentation, section 26.2, 2025.

[^config-repl]:
    PostgreSQL Global Development Group,
    [_Replication_](https://www.postgresql.org/docs/18/runtime-config-replication.html),
    PostgreSQL 18 documentation, section 19.6, 2025.

[^logical]:
    PostgreSQL Global Development Group,
    [_Restrictions_](https://www.postgresql.org/docs/18/logical-replication-restrictions.html)
    of logical replication, PostgreSQL 18 documentation, section 29.8, 2025.

[^hot-standby]:
    PostgreSQL Global Development Group,
    [_Hot Standby_](https://www.postgresql.org/docs/18/hot-standby.html),
    PostgreSQL 18 documentation, section 26.4, 2025.

[^vacuum]:
    PostgreSQL Global Development Group,
    [_Routine Vacuuming_](https://www.postgresql.org/docs/18/routine-vacuuming.html),
    PostgreSQL 18 documentation, section 24.1, 2025. The steps and their order
    are at the top of
    [`vacuumlazy.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/vacuumlazy.c).

[^horizon]:
    PostgreSQL Global Development Group,
    [`procarray.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/storage/ipc/procarray.c),
    function `ComputeXidHorizons`, PostgreSQL 18 source, 2025.

[^fsm]:
    PostgreSQL Global Development Group,
    [_Free Space Map_](https://www.postgresql.org/docs/18/storage-fsm.html),
    PostgreSQL 18 documentation, section 66.3, 2025.

[^config-vacuum]:
    PostgreSQL Global Development Group,
    [_Vacuuming_](https://www.postgresql.org/docs/18/runtime-config-vacuum.html),
    PostgreSQL 18 documentation, section 19.10, 2025.

[^repack]:
    pg_repack authors, [_pg_repack_](https://reorg.github.io/pg_repack/),
    project documentation, 2026.

[^config-log]:
    PostgreSQL Global Development Group,
    [_Error Reporting and Logging_](https://www.postgresql.org/docs/18/runtime-config-logging.html),
    PostgreSQL 18 documentation, section 19.8, 2025.

[^populate]:
    PostgreSQL Global Development Group,
    [_Populating a Database_](https://www.postgresql.org/docs/18/populate.html),
    PostgreSQL 18 documentation, section 14.4, 2025.

[^pg13]:
    PostgreSQL Global Development Group,
    [_Release 13_](https://www.postgresql.org/docs/13/release-13.html),
    PostgreSQL 13 documentation, 2020.

## Further reading

- Egor Rogov,
  [_PostgreSQL 14 Internals_](https://postgrespro.com/community/books/internals),
  free as a PDF. The book to read after this chapter. It's about version 14, so
  check the numbers against the current manual.
- Hironobu Suzuki, [_The Internals of PostgreSQL_](https://www.interdb.jp/pg/).
  Shorter, with a drawing for nearly everything, and kept up to date.
- Joseph M. Hellerstein, Michael Stonebraker, James Hamilton,
  [_Architecture of a Database System_](https://dsf.berkeley.edu/papers/fntdb07-architecture.pdf), 2007.
  How the parts fit together in any relational database, by people who have
  built several.
- [_README.HOT_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/README.HOT)
  in the Postgres source. The best explanation of the chains, and a good reason
  to look at the other README files there.
- Philip L. Lehman, S. Bing Yao,
  [_Efficient Locking for Concurrent Operations on B-Trees_](https://www.csd.uoc.gr/~hy460/pdf/p650-lehman.pdf), 1981.
  Why readers of an index hardly ever wait for a page split. Postgres B-trees
  are built on it.
