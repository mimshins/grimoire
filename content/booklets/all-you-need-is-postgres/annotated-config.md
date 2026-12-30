---
title: Annotated configuration
summary:
  Settings to start from for the orders, a queue, reports, and a cache, with a
  reason for each one and a note on who says so.
type: appendix
status: reviewed
tags: [postgresql, operations, performance]
last-verified: 2026-12-30
chapter: D
---

# Annotated configuration

## Before you copy anything

The defaults are made to start on any machine, and they'd be fine on a small
laptop. You have more than that. The blocks below assume a server with 32 GB of
memory, eight cores, and an SSD, with nothing else on it. On other hardware,
scale the numbers that are sizes and leave the times alone.

Every comment says what the setting is for, and `(R)` means that it needs a
restart. Where the manual recommends a value, the text says so. All other values
are ours, from the chapters or from habit. Trust them as far as you'd trust a
colleague who hasn't seen your workload.

Put them into a file of their own and end `postgresql.conf` with
`include 'platform.conf'`. When a setting appears twice, the last one wins, and
whatever somebody once typed into `ALTER SYSTEM` beats the whole file.[^config]
That's usually the answer when a change does nothing. Reload, and ask Postgres
what it still wants:

```sql
SELECT pg_reload_conf();

SELECT name, setting, unit, sourcefile
FROM pg_settings WHERE pending_restart;

SELECT sourcefile, sourceline, name, setting, error
FROM pg_file_settings WHERE error IS NOT NULL;
```

The first list has the settings that wait for a restart, still with their old
values. The second has the lines that Postgres couldn't use.[^views] Before the
restart, the waiting ones are in there too, as `setting could not be applied`.

## For every instance

```ini
# Connections
listen_addresses = '*'        # (R) who may come in is decided in pg_hba.conf
max_connections = 100         # (R) the crowd belongs in PgBouncer

# Memory
shared_buffers = 8GB          # (R) a quarter of the machine
effective_cache_size = 24GB   # what the planner may assume is cached
work_mem = 16MB               # for each sort and hash, not for each session
maintenance_work_mem = 1GB    # index builds and vacuum

# Planner
random_page_cost = 1.1        # an SSD, and most pages are in memory anyway

# Write-ahead log
max_wal_size = 16GB           # so that checkpoints come by the clock
checkpoint_timeout = 15min
wal_compression = on          # a little CPU for a smaller log
archive_mode = on             # (R) without it you can only go back to a backup
archive_timeout = 60          # lose about a minute, even on a quiet night
# archive_command = '…'       # chapter 21, or whatever pgBackRest tells you
# restore_command = '…'       # the way back, for a standby that fell behind

# Things that hold on to the past
max_slot_wal_keep_size = 50GB            # a slot may not fill the disk
idle_replication_slot_timeout = 3d       # and may not be forgotten
idle_in_transaction_session_timeout = 10min

# What you'll want to know later
shared_preload_libraries = 'pg_stat_statements,auto_explain'   # (R)
auto_explain.log_min_duration = 1s       # the plan of anything slower
log_lock_waits = on                      # who waited more than a second
log_autovacuum_min_duration = 0          # every run, with its reason to give up
log_temp_files = 10MB                    # sorts that didn't fit
track_io_timing = on                     # is it the disk?
```

**Memory.** The quarter comes from the manual, for a machine that does nothing
else. It also says that more than 40% is unlikely to help.[^resource] The three
quarters for `effective_cache_size` are ours. That one allocates nothing. The
planner only uses it to guess whether a page will be in memory.[^planner]

`work_mem` is the setting that brings servers down. It counts for each sort in
each session, and a hash may take twice as much.[^resource] With 16 MB and all
100 connections busy with one hash each, that's 3.2 GB. We can live with that.
Raise it for one report with `SET LOCAL`, and leave the server's value low.
Autovacuum may take `maintenance_work_mem` once for each of its three
workers.[^resource]

**The planner.** By default, a page read at random costs four times as much as
one read in order. The manual allows for a lower value when the data is likely
to be completely in cache.[^planner] The 1.1 is ours, and it changes plans
everywhere. Set it in a session first, and compare the plans of your ten most
expensive queries.

**The log.** `max_wal_size` is a wish, and the log can grow beyond it. Raise it
until `num_requested` in `pg_stat_checkpointer` stops growing. What you pay is a
longer recovery after a crash, and the same goes for `checkpoint_timeout`.[^wal]
About `archive_timeout`, the manual finds a minute or so reasonable. It also
warns that a file closed early is as large as a full one.[^wal] While the
archive command fails, or isn't set, those files pile up on your disk. Alert on
`pg_stat_archiver` before you turn this on.

`restore_command` does nothing on a primary. Set it anyway, because a standby is
made from a copy of these files. In chapter 22 a standby lost its slot, and
caught up from the archive only because this line was there.

**The past.** Out of the box, a slot may keep any amount of log, for any length
of time.[^replication] We'd rather lose a slot than the server. A change feed
that was away for too long has to start with a new copy, and a standby has to go
to the archive. Set the size to what your disk can spare, and the time to your
longest weekend. `idle_in_transaction_session_timeout` is off by default,
too.[^client] If your code keeps a transaction open for ten minutes and does
nothing, you want to hear about it.

**What isn't in the block.** `statement_timeout`, `lock_timeout`, and
`transaction_timeout` are missing on purpose. The manual advises against setting
them for the whole server, because they'd hit every session.[^client] That
includes your backup and your migration. Give them to roles:

```sql
ALTER ROLE api_server SET statement_timeout = '2s';
ALTER ROLE migrations SET lock_timeout = '1s';   -- whoever runs yours
ALTER ROLE support SET idle_in_transaction_session_timeout = '30s';
```

The last one is for tools with a person behind them. Ten minutes protect the
disk, but event consumers wait for every open write, on the whole server.

`fsync`, `full_page_writes`, and `autovacuum` are missing as well, because
they're on, and there's no evening on which turning them off is the solution. If
autovacuum disturbs you, it needs to run more often.

**Notes on the notes.** `pg_stat_statements` has to be in
`shared_preload_libraries`, and then you create the extension in each database
where you want to read it.[^pgss] `auto_explain` logs plans without real row
counts, unless you turn on `log_analyze`. That measures every step of every
statement, and the manual warns that it can be very expensive.[^auto-explain]
Timing the disk costs something as well, on some machines more than on others.
`pg_test_timing` tells you about yours.[^stats]

## The orders

This is the instance that must not lose anything. Most of what it needs is
above.

```ini
wal_level = logical           # (R) only if a change feed reads the log
synchronous_commit = on       # the default, written down so nobody "tunes" it
# synchronous_standby_names = 'ANY 1 (a, b)'   # no loss when a server dies
```

`wal_level` is `replica` by default, which is enough for standbys and backups.
Logical decoding needs the higher level, and pays for it with a larger
log.[^wal] With `synchronous_standby_names`, a commit waits until one of the two
standbys has it, too.[^replication] Name two. With only one, the standby's
maintenance window becomes yours.

The setting that helps the most isn't in the file, because it belongs to your
largest tables. By default, autovacuum waits until a fifth of a table has
changed.[^vacuum] On a table with 100 million rows, that's 20 million dead ones:

```sql
ALTER TABLE orders SET (autovacuum_vacuum_scale_factor = 0.02);
```

## A queue of its own

A queue needs little memory and commits all day. Take a small machine, a quarter
of 8 GB for the buffers, and otherwise the common block.

```ini
shared_buffers = 2GB          # (R)
effective_cache_size = 6GB
maintenance_work_mem = 256MB
synchronous_commit = on       # a lost commit here is a lost job
idle_in_transaction_session_timeout = 1min
```

It's tempting to turn off `synchronous_commit` here. The commits would be much
cheaper, and a crash loses only a moment. But each of those commits promised
somebody that a job will run. If the relay has already deleted the row in the
main database, nobody remembers the job at all.

The dead rows are the other half of a queue's life. Vacuum should come early and
work without pauses:

```sql
ALTER TABLE jobs SET (
  autovacuum_vacuum_scale_factor = 0.01,
  autovacuum_vacuum_cost_delay = 0
);
```

The normal delay is 2 ms after each portion of work.[^vacuum] Taking it away is
our choice, and it's safe for a table that stays small. Don't copy it to
`orders`.

## A replica for reports

A few people, with large questions, on a server where nobody waits for a pizza.

```ini
max_connections = 100         # (R) never lower than on the primary
work_mem = 128MB              # few sessions, large sorts
max_parallel_workers_per_gather = 4
temp_file_limit = 20GB        # one query can't fill the disk
statement_timeout = 15min     # here it may hold for everybody
hot_standby_feedback = on     # the primary keeps what our queries still read
# max_standby_streaming_delay = 15min    # the other choice, see below
```

A standby must allow at least as many connections as its primary. Otherwise it
stops replaying the log until you raise the value and restart it. The same rule
holds for `max_worker_processes`, `max_wal_senders`,
`max_prepared_transactions`, and `max_locks_per_transaction`.[^hot-standby] When
you raise one of them, raise it on the standbys first.

The last two lines are a choice between two costs. With feedback, long reports
aren't cancelled by vacuum, and the primary keeps dead rows for as long as the
longest of them runs.[^replication] That's why the `statement_timeout` is there.
Without feedback, you let the replica fall behind for up to 15 minutes instead.
If this standby should also take over some day, neither is good news, and
reports deserve a standby of their own. That's what chapter 17 recommends.

There's one trap. Settings given to a role are stored in a system
catalog,[^role-settings] so the replica has them too, and they win over its
file. Chapter 17 creates a role `reports` with a two-minute limit and no
parallel workers, for the primary. On the replica it would be just as limited.
Use another role there, such as `analysts`, without settings of its own.

If you run pg_duckdb, add a limit for its memory. It allows itself 4 GB for each
connection and all cores by default.[^duckdb] `duckdb.max_memory = '2GB'` and
`duckdb.threads = 4` are where we'd begin.

## A cache, and the rate limits

Everything here can be computed again. That's a freedom you don't have anywhere
else, so use it.

```ini
shared_buffers = 8GB          # (R) or enough for the whole working set
synchronous_commit = off      # nobody misses the last half second
archive_mode = off            # (R) there's nothing to restore
shared_preload_libraries = 'pg_stat_statements,pg_prewarm'   # (R)
```

With `synchronous_commit` off, a crash can lose up to three times
`wal_writer_delay`, which makes 600 ms by default. It can't corrupt
anything.[^async] `pg_prewarm` writes down which pages are in memory every five
minutes, and loads them again after a restart.[^prewarm] After a crash that
helps little, because unlogged tables start out empty.

You'll find advice to set `fsync = off` for this kind of server. After a crash
of the machine you may have to create the whole cluster again. The manual says
that turning off `synchronous_commit` gives you much of the gain without that
risk,[^wal] and we stop there.

For the limiter, chapter 10 sets `statement_timeout = 100ms`. If it shares the
instance with the cache, put that on its role and leave the server alone.
Building a menu may take longer than that, and so may the sweeper.

## The pooler

The common block has 100 connections, and the platform has a thousand clients.
[`pgbouncer.ini`](./code/ops/pgbouncer.ini) sits in between, in transaction
mode. `max_client_conn` has to be raised, because PgBouncer also stops at 100 by
default.[^pgbouncer] For the pools, start from the cores, and count the pools of
all databases and users together. Their sum has to stay below `max_connections`,
with a few to spare for yourself. `default_pool_size` counts for each user, so
ten services with roles of their own get ten pools. `max_db_connections` is the
limit for all pools of one database together, and it's off by
default.[^pgbouncer]

## What takes effect when

| Setting                               | Default in 18   | After a change                          |
| ------------------------------------- | --------------- | --------------------------------------- |
| `shared_buffers`                      | 128 MB          | Restart                                 |
| `max_connections`                     | 100             | Restart, standbys first                 |
| `listen_addresses`                    | `localhost`     | Restart                                 |
| `shared_preload_libraries`            | empty           | Restart                                 |
| `wal_level`                           | `replica`       | Restart                                 |
| `archive_mode`                        | `off`           | Restart                                 |
| `archive_command`, `archive_timeout`  | empty, off      | Reload                                  |
| `restore_command`                     | empty           | Reload                                  |
| `max_wal_size`, `checkpoint_timeout`  | 1 GB, 5 minutes | Reload                                  |
| `max_slot_wal_keep_size`              | no limit        | Reload                                  |
| `idle_replication_slot_timeout`       | off             | Reload, enforced at the next checkpoint |
| `synchronous_standby_names`           | empty           | Reload                                  |
| `hot_standby_feedback`                | `off`           | Reload                                  |
| `max_standby_streaming_delay`         | 30 seconds      | Reload                                  |
| `log_autovacuum_min_duration`         | 10 minutes      | Reload, or for one table                |
| `autovacuum_vacuum_scale_factor`      | 0.2             | Reload, or for one table                |
| `effective_cache_size`                | 4 GB            | Reload, or for a role, or in a session  |
| `work_mem`                            | 4 MB            | The same                                |
| `maintenance_work_mem`                | 64 MB           | The same                                |
| `random_page_cost`                    | 4.0             | The same                                |
| `synchronous_commit`                  | `on`            | The same, and even for one transaction  |
| `idle_in_transaction_session_timeout` | off             | The same                                |
| `log_lock_waits`                      | `off`           | The same, for superusers                |

If you're unsure about one that isn't here, `pg_settings` knows. In its column
`context`, `postmaster` means a restart and `sighup` a reload.[^views]

## Sources

[^config]:
    PostgreSQL Global Development Group,
    [_Setting Parameters_](https://www.postgresql.org/docs/18/config-setting.html),
    PostgreSQL 18 Documentation, 2025.

[^views]:
    PostgreSQL Global Development Group,
    [_pg_settings_](https://www.postgresql.org/docs/18/view-pg-settings.html)
    and
    [_pg_file_settings_](https://www.postgresql.org/docs/18/view-pg-file-settings.html),
    PostgreSQL 18 Documentation, 2025.

[^resource]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 Documentation, 2025.

[^planner]:
    PostgreSQL Global Development Group,
    [_Query Planning_](https://www.postgresql.org/docs/18/runtime-config-query.html),
    PostgreSQL 18 Documentation, 2025.

[^wal]:
    PostgreSQL Global Development Group,
    [_Write Ahead Log_](https://www.postgresql.org/docs/18/runtime-config-wal.html),
    PostgreSQL 18 Documentation, 2025.

[^replication]:
    PostgreSQL Global Development Group,
    [_Replication_](https://www.postgresql.org/docs/18/runtime-config-replication.html),
    PostgreSQL 18 Documentation, 2025.

[^client]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    PostgreSQL 18 Documentation, 2025.

[^vacuum]:
    PostgreSQL Global Development Group,
    [_Vacuuming_](https://www.postgresql.org/docs/18/runtime-config-vacuum.html),
    PostgreSQL 18 Documentation, 2025.

[^stats]:
    PostgreSQL Global Development Group,
    [_Run-time Statistics_](https://www.postgresql.org/docs/18/runtime-config-statistics.html),
    PostgreSQL 18 Documentation, 2025.

[^pgss]:
    PostgreSQL Global Development Group,
    [_pg_stat_statements_](https://www.postgresql.org/docs/18/pgstatstatements.html),
    PostgreSQL 18 Documentation, 2025.

[^auto-explain]:
    PostgreSQL Global Development Group,
    [_auto_explain_](https://www.postgresql.org/docs/18/auto-explain.html),
    PostgreSQL 18 Documentation, 2025.

[^hot-standby]:
    PostgreSQL Global Development Group,
    [_Hot Standby_](https://www.postgresql.org/docs/18/hot-standby.html),
    "Administrator's Overview", PostgreSQL 18 Documentation, 2025.

[^role-settings]:
    PostgreSQL Global Development Group,
    [_pg_db_role_setting_](https://www.postgresql.org/docs/18/catalog-pg-db-role-setting.html),
    PostgreSQL 18 Documentation, 2025.

[^duckdb]:
    pg_duckdb contributors,
    [_Settings_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/settings.md),
    version 1.2.3, 2026.

[^async]:
    PostgreSQL Global Development Group,
    [_Asynchronous Commit_](https://www.postgresql.org/docs/18/wal-async-commit.html),
    PostgreSQL 18 Documentation, 2025.

[^prewarm]:
    PostgreSQL Global Development Group,
    [_pg_prewarm_](https://www.postgresql.org/docs/18/pgprewarm.html),
    PostgreSQL 18 Documentation, 2025.

[^pgbouncer]:
    PgBouncer, [_Configuration_](https://www.pgbouncer.org/config.html),
    PgBouncer documentation, 2026.
