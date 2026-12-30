---
title: Cheat sheets
summary:
  The queries to run when something is wrong, and the SQL, plans, indexes, and
  locks you would otherwise look up again.
type: appendix
status: reviewed
tags: [postgresql, sql, operations]
last-verified: 2026-12-30
chapter: B
---

# Cheat sheets

## When something is wrong

Find your evening in the left column. If two rows fit, start with the upper one.

| What you see                               | Look at                                                                                                  | It's often                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Everything hangs at once                   | [Who waits for whom](#who-waits-for-whom)                                                                | A session `idle in transaction`, or a waiting migration                                |
| One table gets slower every day            | [What holds vacuum back](#what-holds-vacuum-back)                                                        | An old transaction, a slot, or a standby with feedback                                 |
| The disk fills up, and no table grew       | [Slots, standbys, archive](#where-is-the-log-going)                                                      | A slot nobody reads, or an archive command that fails                                  |
| One query is suddenly slow                 | [Its plan](#reading-a-plan), with the slow values                                                        | Old statistics, or a generic plan                                                      |
| The whole server is busy                   | [What costs the most](#what-costs-the-most)                                                              | One query, and rarely the one you suspect                                              |
| New connections are refused                | `pg_stat_activity`, grouped by `usename` and `state`                                                     | A pool in every program and no pooler in front                                         |
| Jobs wait although workers are free        | [What holds vacuum back](#what-holds-vacuum-back)                                                        | Dead rows in `jobs` that can't be removed                                              |
| All event consumers are late               | [Old transactions](#who-has-been-here-too-long)                                                          | One long write, anywhere on the server                                                 |
| Reports on the standby are cancelled       | `pg_stat_database_conflicts`, on the standby                                                             | Vacuum on the primary, see [chapter 17](./analytics.md#the-report-that-was-in-the-way) |
| The primary is gone                        | [Chapter 21](./from-one-instance-to-many.md#2250-the-server-that-came-back), before you promote anything | A dead machine. Make sure it stays dead                                                |
| The standby has stopped following          | Its log, and `wal_status` of its slot                                                                    | A slot that was `lost`. It can catch up from the archive                               |
| Somebody ran an `UPDATE` without a `WHERE` | [Chapter 21](./from-one-instance-to-many.md#2210-the-backup-nobody-had-restored)                         | Exactly that. Write down the time before anything else                                 |

## Queries to keep open

### Who waits for whom

```sql
SELECT pid, pg_blocking_pids(pid) AS blocked_by, wait_event_type AS type,
       wait_event AS event, state, left(query, 22) AS query
FROM pg_stat_activity
WHERE backend_type = 'client backend' AND pid <> pg_backend_pid();
```

Look for the session that others wait for and that waits for nobody.
`pg_cancel_backend(pid)` stops its query, and `pg_terminate_backend(pid)` ends
its session.[^admin] A session that's `idle in transaction` has no query to
stop, so it needs the second one.

### Who has been here too long

```sql
SELECT pid, application_name AS app, state, now() - xact_start AS open_for,
       backend_xid, backend_xmin, left(query, 40) AS query
FROM pg_stat_activity
WHERE xact_start < now() - interval '1 minute'
ORDER BY xact_start;
```

With a `backend_xid` it has written something, and event consumers wait behind
it. With a `backend_xmin` it holds a snapshot. With neither, it isn't in
vacuum's way.

### What holds vacuum back

This is [`horizon.sql`](./code/internals/horizon.sql). The oldest one is on top:

```sql
SELECT 'session ' || pid AS who, state AS detail,
       greatest(age(backend_xmin), age(backend_xid)) AS xids_back
FROM pg_stat_activity
WHERE (backend_xmin IS NOT NULL OR backend_xid IS NOT NULL)
  AND (datname = current_database() OR datname IS NULL)
  AND pid <> pg_backend_pid()
UNION ALL
SELECT 'slot ' || slot_name, CASE WHEN active THEN 'active' ELSE 'inactive' END,
       age(xmin)
FROM pg_replication_slots WHERE xmin IS NOT NULL
UNION ALL
SELECT 'slot ' || slot_name, 'system catalogs only', age(catalog_xmin)
FROM pg_replication_slots WHERE catalog_xmin IS NOT NULL
UNION ALL
SELECT 'prepared ' || gid, 'since ' || prepared, age(transaction)
FROM pg_prepared_xacts WHERE database = current_database()
ORDER BY xids_back DESC;
```

If it names a standby's slot, the transaction you're looking for is on the
standby. Run the query before this one over there. To see which tables suffer:

```sql
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum
FROM pg_stat_user_tables ORDER BY n_dead_tup DESC LIMIT 10;
```

### Where is the log going

```sql
SELECT slot_name, wal_status, now() - inactive_since AS unread_for,
       pg_size_pretty(pg_current_wal_lsn() - restart_lsn) AS keeps
FROM pg_replication_slots;

SELECT application_name, state, replay_lag,
       pg_size_pretty(pg_wal_lsn_diff(sent_lsn, replay_lsn)) AS behind
FROM pg_stat_replication;

SELECT last_archived_time, last_failed_wal, last_failed_time
FROM pg_stat_archiver;
```

`pg_drop_replication_slot('name')` lets the next checkpoint clear the log away.
Find out who read from that slot first. A change feed has to start again with a
fresh copy. A standby can catch up if it reaches the archive
(`restore_command`), and then it needs a new slot of the same name.

A slot that was `lost` to the size limit shows nothing under `keeps`. Alert on
`wal_status` too. Never delete files in `pg_wal` by hand.

### What costs the most

```sql
SELECT calls, round(total_exec_time) AS total_ms,
       round(mean_exec_time::numeric, 2) AS mean_ms,
       round(max_exec_time::numeric, 2) AS max_ms,
       (shared_blks_hit + shared_blks_read) / calls AS pages,
       left(query, 40) AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC LIMIT 10;
```

A maximum far above the mean is a query that's slow for some values only. Huge
`calls` with a tiny mean are one query per line of a list.

### Once a week, with coffee

```sql
-- Indexes that nobody reads. Wait for a full month before you believe a zero.
SELECT relname, indexrelname, idx_scan, last_idx_scan,
       pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes AS s
JOIN pg_index AS i USING (indexrelid)
WHERE NOT i.indisunique
ORDER BY idx_scan, pg_relation_size(indexrelid) DESC;

-- Leftovers of migrations. Both should be empty.
SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
SELECT conname FROM pg_constraint WHERE NOT convalidated;

-- Transaction numbers. Worry at 500 million.
SELECT datname, age(datfrozenxid) FROM pg_database ORDER BY 2 DESC;
```

### What each part of the platform should alert on

For the server itself, run [`health.sql`](./code/ops/health.sql) from
chapter 21. It returns a row for each thing that needs a person, and nothing on
a good day. For the parts, the queries are in "Observe it" of each chapter. The
limits are ours.

| Part                  | Alert on                                                                                            | Chapter                                        |
| --------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Message queue         | The oldest due job is older than five minutes, on every instance with a queue, or `jobs_dead` grows | [7](./message-queue.md#observe-it)             |
| Event bus             | The age of the next unread event, for each consumer                                                 | [8](./event-bus.md#observe-it)                 |
| Cache                 | Expired entries pile up, because the sweeper has stopped                                            | [9](./cache.md#observe-it)                     |
| Scheduler             | `now() - next_due`, runs that don't finish, and silence                                             | [11](./scheduler.md#observe-it)                |
| Workflows             | Any open run without a job                                                                          | [12](./durable-workflows.md#observe-it)        |
| Search                | Words on the menus that are missing from the word list                                              | [13](./full-text-search.md#observe-it)         |
| Vector search         | Vectors that are still out of date a few minutes after an edit                                      | [14](./vector-search.md#observe-it)            |
| Maps                  | Fewer couriers with a fresh position than there are on shift                                        | [15](./geospatial.md#observe-it)               |
| Time-series           | Any row in the default partition, or less than two weeks made ahead                                 | [16](./time-series.md#observe-it)              |
| Analytics             | The consumer's lag, and any difference between rollup and orders                                    | [17](./analytics.md#observe-it)                |
| Audit and change feed | Thousands of entries without an actor, and the log that a slot keeps                                | [18](./audit-and-change-capture.md#observe-it) |
| API                   | More than one statement per request, and timeouts in the server's log                               | [20](./api-layer.md#observe-it)                |

## SQL

### Reading

| Question                        | Pattern                                                        |
| ------------------------------- | -------------------------------------------------------------- |
| Is there one? Is there none?    | `EXISTS (…)`, `NOT EXISTS (…)`                                 |
| The top three of each group     | `row_number()` in a CTE, `WHERE n <= 3` outside                |
| The latest row of each group    | `DISTINCT ON (key) … ORDER BY key, at DESC`                    |
| The same, with few large groups | `LATERAL (… ORDER BY at DESC LIMIT 1)` and an index            |
| A running total                 | `sum(x) OVER (ORDER BY at, id ROWS UNBOUNDED PRECEDING)`       |
| Days in a row                   | Group by `day - row_number()`, on distinct days                |
| Hours with nothing in them      | `generate_series … LEFT JOIN` the grouped rows                 |
| Values as columns               | `sum(x) FILTER (WHERE …)`, once for each column                |
| The next page                   | `WHERE (at, id) < ($1, $2) ORDER BY at DESC, id DESC LIMIT 20` |
| A chain or a tree               | `WITH RECURSIVE … CYCLE id SET is_cycle USING path`            |
| A list inside a JSON answer     | `coalesce(json_agg(… ORDER BY …), '[]')` in a `LATERAL`        |
| One day in one city             | `at >= start AND at < end`, both with an offset                |

Two tests to run before you trust a number. A join has repeated rows if these
differ:

```sql
SELECT count(*), count(DISTINCT o.id)
FROM orders AS o JOIN payments AS p ON p.order_id = o.id;
```

And a rewritten query returns the same rows if this comes back empty:

```sql
(SELECT * FROM old_result EXCEPT ALL SELECT * FROM new_result)
UNION ALL
(SELECT * FROM new_result EXCEPT ALL SELECT * FROM old_result);
```

### NULL

| You write                 | With a null in it                  | Write this                    |
| ------------------------- | ---------------------------------- | ----------------------------- |
| `x = NULL`, `x <> 7`      | Unknown, so the row is gone        | `IS NULL`, `IS DISTINCT FROM` |
| `x NOT IN (SELECT …)`     | Never true with a null in the list | `NOT EXISTS`                  |
| `count(x)`, `avg(x)`      | Nulls are skipped                  | `count(*)` to count rows      |
| `sum(x)` over no rows     | `NULL`, and not 0                  | `coalesce(sum(x), 0)`         |
| `CHECK (x > 0)`           | Passes                             | Add `NOT NULL`                |
| `UNIQUE (a, b)`           | Two nulls count as different       | `UNIQUE NULLS NOT DISTINCT`   |
| `jsonb_set(doc, path, x)` | The whole document is `NULL`       | `coalesce` around the value   |

### Writing

| You want to                      | Do this                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| Insert once, whoever else tries  | A unique constraint and `ON CONFLICT DO NOTHING`               |
| Insert or update                 | `ON CONFLICT (key) DO UPDATE SET x = EXCLUDED.x`               |
| Know what was there before       | `RETURNING old.x, new.x`                                       |
| Skip updates that change nothing | `WHERE t.x IS DISTINCT FROM EXCLUDED.x`                        |
| Load many rows                   | `COPY`, or `CopyFrom` in pgx, and then `ANALYZE`               |
| Claim one row among many workers | `LIMIT 1 FOR UPDATE SKIP LOCKED` in a subquery                 |
| Forbid overlapping bookings      | `EXCLUDE USING gist (table_no WITH =, during WITH &&)`         |
| Allow only one row of a kind     | `CREATE UNIQUE INDEX … WHERE …`                                |
| Fill a column of a large table   | Slices of 10,000 ids, with a commit after each                 |
| Try something dangerous          | `BEGIN` first, and read the row count before you type `COMMIT` |

### Isolation

| You are doing                          | Use                                |
| -------------------------------------- | ---------------------------------- |
| One statement at a time                | Read committed, the default        |
| Adding to a number                     | `SET n = n + 1`, in read committed |
| Several reads that must agree          | Repeatable read, `READ ONLY`       |
| Read, decide in Go, write the same row | `SELECT … FOR UPDATE`              |
| Read many rows, decide, write another  | Serializable, and retry on `40001` |

Retry `40001` and `40P01` from the start of the transaction. Nothing outside the
database may happen inside it, because it might happen twice.

## psql

| Type                                | To                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `\d orders`                         | See a table's columns, indexes, constraints, and who refers to it      |
| `\dt+`, `\di+`                      | List tables or indexes with their sizes                                |
| `\sf name`                          | Print a function's source                                              |
| `\gx` instead of `;`                | Turn this one result on its side                                       |
| `\x auto`                           | Do that whenever a row is too wide                                     |
| `\watch 5` instead of `;`           | Run the query again every five seconds                                 |
| `\timing`                           | Print how long each statement took                                     |
| `\e`                                | Edit the last query in your editor                                     |
| `\i file.sql`                       | Run a file                                                             |
| `\copy t FROM 'f.csv' (FORMAT csv)` | Load a file from your side of the connection                           |
| `\crosstabview`                     | Draw three columns as a grid                                           |
| `\errverbose`                       | Show the last error with everything the server said, its code included |
| `\conninfo`                         | Find out which server this is, before you type anything you'd regret   |
| `\h CREATE INDEX`                   | Read the syntax of a statement                                         |

All of them are in the manual.[^psql] Two lines for `~/.psqlrc`, because an
empty cell and a null look the same without the first one:

```text
\pset null (null)
\x auto
```

A script starts with `\set ON_ERROR_STOP on`. Without it, `psql` reports the
error and carries on.

## Reading a plan

Run `EXPLAIN ANALYZE` twice with the values that were slow, and read the second
one. For anything that writes, put it between `BEGIN` and `ROLLBACK`, because
`ANALYZE` really runs the statement. Then go from the inside out. Compare rows
first, and pages after that. Leave the milliseconds for last.

| You see                              | It means                                               | Do this                                  |
| ------------------------------------ | ------------------------------------------------------ | ---------------------------------------- |
| Estimated 5 rows, got 5,000          | The planner chose with a wrong number                  | `ANALYZE`, then `CREATE STATISTICS`      |
| `rows=5 loops=300`                   | 1,500 rows. Multiply time too, but never buffers       | Ask why it runs so often                 |
| `Rows Removed by Filter` is large    | It fetched rows and threw them away                    | Move the condition into the index        |
| `Heap Fetches` is high               | An index-only scan that still visits the table         | `VACUUM`, or accept it                   |
| `Sort Method: external merge  Disk:` | The sort didn't fit in `work_mem`                      | An index in that order, or `SET LOCAL`   |
| `Batches: 8` on a hash               | The hash table went to disk in pieces                  | `SET LOCAL work_mem`                     |
| `$1` where a value should be         | A generic plan                                         | `plan_cache_mode`, if the data is uneven |
| `Index Searches: 600`                | A skip scan, a long `IN` list, or 600 loops            | Fine once. All day, build the index      |
| `Trigger for constraint …` is slow   | A foreign key without an index on the referencing side | Index that column                        |
| `never executed`                     | The step wasn't needed                                 | Nothing                                  |

| Step               | What it does                                           | Suspicious when                             |
| ------------------ | ------------------------------------------------------ | ------------------------------------------- |
| `Seq Scan`         | Reads the whole table                                  | It keeps a few rows out of very many        |
| `Index Scan`       | Follows the index, and visits the table for each row   | It has a `Filter` beside its `Index Cond`   |
| `Index Only Scan`  | Answers from the index                                 | `Heap Fetches` is near `rows`               |
| `Bitmap Heap Scan` | Collects locations first, then visits each page once   | `Heap Blocks` is near the size of the table |
| `Nested Loop`      | Runs the second input once per row of the first        | The second input has thousands of `loops`   |
| `Hash Join`        | Loads one input into memory, streams the other past it | `Batches` is above 1                        |
| `Merge Join`       | Walks two sorted inputs in step                        | It needs a large `Sort` first               |
| `Memoize`          | Remembers the answers of the step below                | `Misses` is as high as `loops`              |
| `Gather`           | Collects rows from parallel workers                    | Fewer workers were launched than planned    |

## Which index

Put the columns you compare with `=` first, and the one you sort by or range
over last. Leave the column alone in your condition, and do the arithmetic on
the other side.

| Your condition                                  | Index                                                |
| ----------------------------------------------- | ---------------------------------------------------- |
| `a = $1 AND b >= $2`                            | `(a, b)`                                             |
| `a = $1 ORDER BY b DESC LIMIT 20`               | `(a, b)`, read backwards                             |
| `a = $1` for a rare value, never the common one | `(…) WHERE a = 'rare'`                               |
| `a = $1`, and you only need `b` and `c`         | `(a) INCLUDE (b, c)`                                 |
| `lower(a) = $1`                                 | `(lower(a))`, then `ANALYZE`                         |
| `a LIKE 'abc%'`                                 | `(a text_pattern_ops)`                               |
| `a LIKE '%abc%'`                                | GIN with `gin_trgm_ops` (chapter 13)                 |
| `doc @> '{"diet": ["vegan"]}'`                  | GIN with `jsonb_path_ops` (chapter 6)                |
| `search @@ websearch_to_tsquery(…)`             | GIN on the `tsvector` (chapter 13)                   |
| `period && $1`, or nearest first with `<->`     | GiST (chapters 3 and 15)                             |
| `recorded_at >= $1` on a huge append-only table | BRIN (chapter 16)                                    |
| `ORDER BY embedding <=> $1 LIMIT 10`            | A B-tree on the filter first, then HNSW (chapter 14) |
| A foreign key whose parent rows are deleted     | A B-tree on the referencing column                   |

Build it with `CREATE INDEX CONCURRENTLY`, outside a transaction and without a
`lock_timeout`. Then check for `NOT indisvalid`. Every index is paid for at each
insert, and an index on a column that changes also costs you HOT updates.

## Locks

An `x` means that the one who asks has to wait.[^locks]

```text Which table lock waits for which, with the lock you ask for on the left and the lock somebody holds along the top
                          somebody else holds
 you ask for              AS   RS   RE   SUE  S    SRE  E    AE
 ───────────────────────────────────────────────────────────────
 ACCESS SHARE             .    .    .    .    .    .    .    x
 ROW SHARE                .    .    .    .    .    .    x    x
 ROW EXCLUSIVE            .    .    .    .    x    x    x    x
 SHARE UPDATE EXCLUSIVE   .    .    .    x    x    x    x    x
 SHARE                    .    .    x    x    .    x    x    x
 SHARE ROW EXCLUSIVE      .    .    x    x    x    x    x    x
 EXCLUSIVE                .    x    x    x    x    x    x    x
 ACCESS EXCLUSIVE         x    x    x    x    x    x    x    x
```

_Figure: Only the last lock stops a plain `SELECT`. Everything from `SHARE` down
stops writes._

| Command                                                                 | Table lock               | Others can     |
| ----------------------------------------------------------------------- | ------------------------ | -------------- |
| `SELECT`                                                                | `ACCESS SHARE`           | read and write |
| `SELECT … FOR UPDATE` and its relatives                                 | `ROW SHARE`              | read and write |
| `INSERT`, `UPDATE`, `DELETE`, `MERGE`                                   | `ROW EXCLUSIVE`          | read and write |
| `VACUUM`, `ANALYZE`, `CREATE INDEX CONCURRENTLY`, `VALIDATE CONSTRAINT` | `SHARE UPDATE EXCLUSIVE` | read and write |
| `CREATE INDEX`                                                          | `SHARE`                  | only read      |
| `ADD FOREIGN KEY`, on both tables, and `CREATE TRIGGER`                 | `SHARE ROW EXCLUSIVE`    | only read      |
| `REFRESH MATERIALIZED VIEW CONCURRENTLY`                                | `EXCLUSIVE`              | only read      |
| Most other `ALTER TABLE`, `DROP`, `TRUNCATE`, `VACUUM FULL`             | `ACCESS EXCLUSIVE`       | do nothing     |

A lock that's still waiting blocks everyone who asks after it. That's why each
`ALTER TABLE` gets `SET lock_timeout = '1s'` and another try later.

Row locks never stop a reader. Among writers it goes like this:[^locks]

| Row lock            | Taken by                                                 | Waits for it                      |
| ------------------- | -------------------------------------------------------- | --------------------------------- |
| `FOR KEY SHARE`     | An insert that refers to this row                        | A delete, or an update of the key |
| `FOR SHARE`         | You, to keep a row as it is                              | Any update or delete              |
| `FOR NO KEY UPDATE` | An ordinary `UPDATE`                                     | All but `FOR KEY SHARE`           |
| `FOR UPDATE`        | `DELETE`, or an update of a key that others can refer to | All of these                      |

So lock a parent row with `FOR NO KEY UPDATE`. Then children can still be
inserted while you think.

## Sources

[^admin]:
    PostgreSQL Global Development Group,
    [_System Administration Functions_](https://www.postgresql.org/docs/18/functions-admin.html),
    table "Server Signaling Functions", PostgreSQL 18 Documentation, 2025.

[^psql]:
    PostgreSQL Global Development Group,
    [_psql_](https://www.postgresql.org/docs/18/app-psql.html), PostgreSQL 18
    Documentation, 2025.

[^locks]:
    PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 Documentation, 2025.
