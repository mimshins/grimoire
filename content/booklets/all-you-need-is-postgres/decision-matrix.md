---
title: Decision matrix
summary:
  Fifteen parts of the stack on three pages. What Postgres does for each, where
  that ends, how you notice, and what to buy then.
type: appendix
status: reviewed
tags: [postgresql, architecture]
last-verified: 2026-12-28
chapter: C
---

# Decision matrix

## How to read it

Chapter 22 has the same fifteen rows, with what each of them costs you. This
table is for the day when one of them hurts.

Start in the fourth column. If you can't point at the sign on one of your own
graphs, you don't have the problem yet, and the last column is only shopping. If
you can, read the third column too, because it tells you whether a larger
machine would help. Memory and cores can be bought. "One reader at a time"
can't.

Two things are cheaper than a new tool. The first is the chapter's own advice,
which is usually an index, a shorter transaction, or a rollup. The second is
another Postgres. A queue that gets in checkout's way may need nothing more than
an instance of its own (chapter 21). The people who know how to run one are
already there.

The link on each role leads to "When to leave Postgres", which has the reasons
and the way out.

## The matrix

| Role                                                                             | Postgres approach                                                                                      | Its limit                                                                                     | The sign that you've hit it                                                                                    | Exit tool                                                                                         |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Document store](./document-store.md#when-to-leave-postgres)                     | `jsonb` beside real columns, a GIN index with `jsonb_path_ops`, and `CHECK` constraints                | Every change writes the whole document again                                                  | Something has to refer to a part of a document, or your log is mostly large documents that change a little     | First a table of its own. Then MongoDB, fed by the event log                                      |
| [Message queue](./message-queue.md#when-to-leave-postgres)                       | A `jobs` table, `SKIP LOCKED`, and leases                                                              | Claims and vacuum share the machine with everything else                                      | The oldest job gets older although workers are free, and claims lead `pg_stat_statements`                      | An instance of its own, then RabbitMQ or SQS, fed by a relay                                      |
| [Event bus](./event-bus.md#when-to-leave-postgres)                               | An `events` table and one offset per consumer, read below the snapshot's xmin                          | One reader at a time for each consumer, and any long write on the server delays them all      | A consumer falls behind although its handler is fast, or replays show in checkout's latency                    | Kafka or NATS JetStream, fed by one more consumer                                                 |
| [Cache](./cache.md#when-to-leave-postgres)                                       | A materialized view, or an unlogged table with a TTL and one builder at a time                         | No memory limit with eviction, a new row version per refresh, no unlogged data on standbys    | Vacuum on `cache_entries` never rests, or refreshes stop being HOT                                             | Redis behind the same `Get`, with invalidation through the event log                              |
| [Locks and rate limits](./locks-and-rate-limiting.md#when-to-leave-postgres)     | A constraint first, then an advisory lock, then a lease with a fencing token. Token buckets in a table | Every check is a round trip to the primary, and one client's checks take turns                | `Allow` leads `pg_stat_statements` by calls or takes longer than the endpoint, or somebody attacks you         | nginx or a CDN at the edge, Redis for buckets, etcd or ZooKeeper to guard things outside Postgres |
| [Scheduler](./scheduler.md#when-to-leave-postgres)                               | `schedules` and `schedule_runs`, started by a small loop or by pg_cron                                 | Intervals only, and every look reads all schedules                                            | Customers create schedules by the hundred thousand, or the calendar has public holidays                        | EventBridge Scheduler or Temporal's schedules. Keep `schedule_runs` as the guard                  |
| [Durable workflows](./durable-workflows.md#when-to-leave-postgres)               | A log of finished steps with replay, woken by the queue                                                | One language, no parallel branches, signals, or cancelling, and each pass reads the whole log | You add features to the engine and none to the flows, or a second team wants another language                  | DBOS for the features, Temporal for many teams and languages                                      |
| [Search](./full-text-search.md#when-to-leave-postgres)                           | A stored `tsvector` with GIN, `pg_trgm` for typing errors, an extension for BM25                       | The built-in ranking ignores how rare a word is, and the parser needs spaces between words    | Somebody tunes relevance full time, or search keeps a replica busy                                             | Elasticsearch, fed by the outbox                                                                  |
| [Vector search](./vector-search.md#when-to-leave-postgres)                       | pgvector: filter first and compute exactly, then HNSW on `halfvec`, merged with word search            | The index has to fit in memory, at about 4 kB for each vector of 1,536 dimensions in our test | The index is read from disk more and more, builds take too long, or filtered searches wander through the graph | Qdrant or Pinecone, fed by the outbox                                                             |
| [Maps](./geospatial.md#when-to-leave-postgres)                                   | PostGIS with `geography`, `ST_DWithin`, and zones as polygons                                          | It measures straight lines and knows no streets                                               | Couriers who are near on the map and late at the door                                                          | OSRM or Valhalla, with PostGIS choosing the candidates                                            |
| [Time-series](./time-series.md#when-to-leave-postgres)                           | Weekly partitions, hourly rollups, and `DROP TABLE` when a week is too old                             | One primary takes all the writes, and core Postgres has no columnar compression               | Inserts keep the primary busy all day, or raw rows stay for years and are scanned                              | TimescaleDB on the way, for compression. Then ClickHouse or InfluxDB                              |
| [Analytics](./analytics.md#when-to-leave-postgres)                               | Rollups fed by the event log, a replica for new questions, pg_duckdb on it if needed                   | The cores of one replica, and a rollup for each question                                      | Several sources to join, many analysts, or `temp_bytes` and read times on the replica growing every month      | A warehouse such as BigQuery, Snowflake, or ClickHouse, fed by Parquet files or the change stream |
| [Audit and change capture](./audit-and-change-capture.md#when-to-leave-postgres) | A trigger, with the actor set in each transaction. Logical decoding for feeds                          | Each feed is a slot, and each slot can hold back the log of the whole server                  | A third reader wants a slot, or several databases must become one stream                                       | Debezium. Keep the trigger, because it knows the names                                            |
| [Auth and tenants](./auth-and-multi-tenancy.md#when-to-leave-postgres)           | Row-level security, forced. `sessions` in a table, and Argon2id in Go                                  | One restaurant per login, no single sign-on, no second factor                                 | The third customer who wants single sign-on, or an auditor with a list                                         | Keycloak or Auth0 for signing in. The policies and `sessions` stay                                |
| [API layer](./api-layer.md#when-to-leave-postgres)                               | Views in a schema `api`, JSON built in SQL, one generic handler in Go                                  | It can only answer from this database                                                         | Handlers hold a connection while they wait for other services, or building JSON shows in the primary's CPU     | A service in front of the same views                                                              |

## What stays

Look down the last column once more. Most of the new tools are fed by a table,
an outbox, or a change stream that you already have. The orders, the payments,
and the events never leave. Whatever you buy gets a copy, and a copy can be
thrown away and filled again. That makes it much easier to be wrong about the
tool.

If you want to prepare for all of this with a single piece of work, write the
events of chapter 8. Almost every row in the table can be fed from them.
