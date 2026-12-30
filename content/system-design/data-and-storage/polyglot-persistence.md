---
title: Polyglot Persistence
summary:
  Using several kinds of data store in one system, each for the access pattern
  it fits. Each piece of data has one source of truth and a defined way to keep
  the copies in step.
type: concept
status: reviewed
tags: [databases, data-modeling, consistency]
last-verified: 2026-12-30
terms:
  System of record: "#system-of-record-and-derived-data"
  Derived data: "#system-of-record-and-derived-data"
requires:
  - ../core-concepts/data-modeling.md
---

# Polyglot Persistence

## TL;DR

- _Polyglot persistence_ is running more than one kind of data store in a
  system, such as relational, key-value, search, columnar, or object stores. You
  choose each one by how its data is read and written.
- The core decision is not which stores, but **which one is the system of
  record** for each piece of data. Every other copy is _derived_, so you can
  rebuild it from the source, and it can lag.
- Change data capture, an event log, or a rebuild from the source feeds the
  derived stores. **Dual writes from the application** look simplest, but they
  are the ones that diverge for good.
- Every store adds operations, failure modes, backups, and skills. One
  general-purpose database with extensions is often the better first answer.

## Why it matters

A product that starts on one relational database collects needs that the
database serves badly. Examples are ranked search over text, fast reads of hot
items, scans over a year of orders, and large files. Adding a store for each
need makes it fast. It also puts the same fact in several places, and nothing
keeps those places in agreement unless the design says how.

Martin Kleppmann describes the path. You add a cache when the database gets
slow, and a search index when its built-in search is not enough. Then you add a
warehouse so analysts stop querying production. Each step is sensible
alone[^dual]. The trouble, he argues, is not the number of stores but that they
hold copies of the same data in different forms[^dual]. Polyglot persistence is
worth doing only with an answer to that.

## How it works

### Where the term comes from

Neal Ford coined _polyglot programming_ in 2006 for writing one application in
several languages, each suited to part of the problem[^fowler]. Martin Fowler's
2011 article applied the idea to storage. A decent-sized enterprise will run a
variety of storage technologies for different kinds of data. Teams will ask
first how they want to manipulate the data, and only then pick a technology for
it[^fowler]. Fowler credits Scott Leberknight as the first to use the phrase
_polyglot persistence_[^fowler]. Leberknight's own framing, as reported from his
2009 talk, is to consider the persistence requirements and select the mechanism
that best meets them[^infoq].

### System of record and derived data

Every piece of data in a polyglot system needs exactly one _system of record_.
This is the store that first accepts a write to that fact, and its value wins
when copies disagree. Every other copy is _derived data_, such as a cache entry,
a search document, a row in an analytics table, or a precomputed graph. The
system produces it from the system of record and, in principle, can rebuild it
from there.

Search indexes are a typical derived store. They are not meant to be systems of
record, so the documents in them are usually also stored in a database[^dual]. A
cache is derived by definition[^dual], and so is a
[denormalized](../core-concepts/data-modeling.md#denormalization) copy.

Naming the system of record per piece of data is the decision everything else
rests on:

- **It settles disputes.** When the index says $25 and the database says $30,
  the database is right. You repair the index from the database, never the other
  way round.
- **It decides the write path.** The application writes to the system of record
  only. Whatever keeps the derived stores in sync writes to them.
- **It decides what needs a [backup](../reliability/backups.md).** You must be
  able to restore the system of record. A derived store needs only to be
  rebuildable in an acceptable time.
- **It decides who can read what.** Reads that must see the latest value, such
  as a balance or the price at checkout, go to the system of record. Reads that
  can tolerate a lag go to the derived store.

### Keeping derived stores in sync

There are four ways to move a change from the system of record to its derived
stores. They differ in what happens when something fails.

- **[Dual writes](../concurrency-and-transactions/transactional-outbox.md#why-it-matters).**
  The application writes each store in the same request. A failure between the
  writes leaves a copy stale, and nothing retries it. Concurrent writers in
  opposite orders also leave stores permanently different with no error[^dual].
  One edit sets a price to $25, and the next sets it to $30. The database
  applies them in that order and ends at $30. The index receives them the other
  way round and ends at $25.
- **Change data capture.** The application writes only the database. A connector
  reads the database's own log of committed changes and publishes them in commit
  order. Debezium, one such tool, reads the transaction log rather than polling,
  and it captures deletes. Its documentation reports delays in the millisecond
  range for MySQL and PostgreSQL[^debezium]. See
  [Change Data Capture](./change-data-capture.md).
- **An event log.** Changes go into a durable, ordered log such as
  [Kafka](../core-technologies/kafka.md), and each derived store is a consumer
  that applies them in order. Kafka keeps order only within a partition[^dual],
  so all changes to one record must go to the same one. Because every consumer
  sees the same order, the race disappears. Because each consumer remembers its
  position, a store that was down resumes where it stopped and loses
  nothing[^dual]. Making the log itself the record is
  [event sourcing](./cqrs-and-event-sourcing.md#event-sourcing-state-as-a-fold-over-events).
  To tell that from change data capture, ask where a change is recorded first:
  in the log, or in the database.
- **Rebuild from the source.** A job periodically recomputes the derived store
  from the system of record. It is slow and coarse but self-healing, because
  tonight's run overwrites whatever went wrong yesterday. A log can do the same
  if it still holds the full history. A new consumer that starts at the
  beginning of the log builds a new derived store from it[^dual].

The log-based methods have one cost. Consumers update their stores
asynchronously, so a reader of a derived store may not see its own latest
write[^dual]. Those stores _lag_, but dual writes can be wrong forever.

```figure
name: derived-sync
alt:
  A source database feeding a cache, a search index, and an analytics copy. The
  price of one product changes from $20 to $25 to $30 during a day. With dual
  writes, a failed write or an application crash leaves derived stores
  permanently wrong. With change data capture, the same failures leave stores
  briefly behind, and they catch up. With a nightly rebuild, every store is up to
  a day behind and catches up at the next run that succeeds.
guide:
  - "**The top box** is the system of record. Its price is always the truth."
  - "**The middle box** is the sync method: the application writing each store,
    a change log with one consumer per store, or a nightly job."
  - "**The bottom boxes** are derived stores. Each is labeled current, behind (a
    mechanism will bring it up to date), or wrong (nothing will). Behind is a
    dashed outline, and wrong is a heavy one."
  - "**The list below** says why each store holds the value it does."
  - "Try dual write with the app crashing between writes, and step to the end.
    Then switch to change data capture: the same crash costs nothing, because
    the change was already in the database's log."
```

_Figure: A failure during a dual write leaves a copy wrong for good. A log-based
pipeline turns the same failure into a delay that ends on its own._

Compare a dual write whose application crashes with a change data capture
pipeline that stalls. At 10:00 a buyer cannot tell them apart. In both, search
says $25 while the database says $30. At 10:30 the pipeline restarts from its
saved position, and search says $30. After the crash, search still says $25 at
the end of the day, because no part of the system knows that a write is missing.

### Matching access patterns to stores

A store fits an access pattern when its data layout makes that pattern cheap.
Each product's internals and limits belong to its own entry, and most systems
need only a few rows of this table.

| Access pattern                      | What makes it cheap                                              | Examples                                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key lookup at high rate             | The key alone locates one item                                   | [Redis](../core-technologies/redis.md), [DynamoDB](../core-technologies/dynamodb.md)                                                                        |
| Relational queries and transactions | Joins, constraints, and multi-row atomic commits in one engine   | [PostgreSQL](../core-technologies/postgresql.md)                                                                                                            |
| Full-text search                    | An inverted index from words to documents, with ranking          | [Elasticsearch](../core-technologies/elasticsearch.md)                                                                                                      |
| Time series                         | Rows clustered by series and time, so a window is one range      | [Cassandra](../core-technologies/cassandra.md#what-it-is-good-at), TimescaleDB[^timescale]                                                                  |
| Graph traversal                     | Relationships stored as links between nodes, followed hop by hop | Neo4j, which stores nodes and relationships and uses no joins[^neo4j]                                                                                       |
| Large blobs                         | Whole objects addressed by key and moved over HTTP               | [Amazon S3](../core-technologies/amazon-s3.md)                                                                                                              |
| Analytics over many rows            | Column storage: a query reads only the columns it needs          | [ClickHouse](../core-technologies/clickhouse.md), a column-oriented database for analytical processing[^clickhouse] (see [OLTP vs OLAP](./oltp-vs-olap.md)) |

### Microservices that own their data

Polyglot systems often arrive through service boundaries rather than design.
Microservices prefer that
[each service manages its own database](../../software-engineering/architecture/microservices.md#database-per-service),
which can be another instance of the same technology or a different one. Lewis
and Fowler note that polyglot persistence is possible in a monolith but appears
more often with microservices[^microservices]. Updates that span services give
up
[distributed transactions](../concurrency-and-transactions/distributed-transactions.md)
for eventual consistency and
[compensating operations](../concurrency-and-transactions/saga.md#compensation-is-not-rollback)[^microservices].
The rule of this entry carries over unchanged. Each fact has one owning service,
and any other service holds only a derived copy, fed from the owner's changes.

## Trade-offs

### What each store costs

- **Operations.** Each store has its own deployment, upgrades, capacity
  planning, monitoring, and on-call knowledge. Fowler puts it as a new interface
  to learn and a new performance model to understand[^fowler].
- **Consistency between stores.** A derived store is behind the source by the
  pipeline's lag, so every read path has to say which store it trusts.
- **More failure modes.** The pipeline itself can stall, drop, or reorder, and
  the application now depends on more systems being up.
- **Duplicated data.** Each derived copy costs storage, and every schema change
  in the source has to be carried into every consumer.
- **Backups and restores.** Each store has its own backup tools and its own
  recovery point.

### The "one more database" trap

Each addition is easy to justify alone, because this feature would be faster in
a document store and that one in a graph database. The costs above add up per
store, while the benefit applies to one feature. Fowler's own advice was that
many projects, probably a majority, are better off staying relational. Only
strategic projects with real development drag or intensive data needs should
consider an alternative[^fowler]. A new store should answer a measured problem,
not an anticipated one.

### When one database is enough

A general-purpose relational database now covers several rows of the table
above. PostgreSQL can:

- rank documents by relevance with its own full-text search, and index
  them[^pg-fts]
- store JSON as `jsonb`, with GIN indexes for searching keys and values across
  many documents[^pg-json]
- take on time series and [vector similarity search](./vector-search.md) through
  the TimescaleDB[^timescale] and pgvector[^pgvector] extensions

One system of record with extensions has no copies to keep in step, one backup,
and one set of skills.

It stops being enough when a pattern's scale or quality outgrows the one engine.
Examples are:

- search as the product's main entry point over a large corpus
- analytical scans that compete with transactional traffic
- key lookups beyond one primary's write rate

Then a dedicated store, fed from the source, pays for itself.

## Failure modes

- **A derived store silently drifts.** A dual write failed months ago, or a
  consumer skipped a malformed change, and the search index no longer matches
  the database. There is no error, because nothing was checking[^dual]. Limit it
  with a sync method that retries from a position, and a periodic reconciliation
  that compares counts or samples between source and copy.
- **No clear source of truth.** Two stores both accept writes for the same fact,
  such as a profile edited in the database and in the search index. They
  disagree with no rule for which one wins. A rebuild can repair a copy that
  drifted, but here there is no source to rebuild from. Name one owner per fact
  and make every other copy read-only to the application.
- **A store chosen for a pattern that never arrived.** The team added the graph
  database for recommendations that they never built, or the queries turned out
  to be one hop. They now run, patch, and back up a store for one table.
- **A backup that covers one store.** You restore the source to an hour ago, but
  the cache and index still hold the last hour's writes. The derived stores are
  now _ahead_ of their source, describing data that no longer exists. A restore
  plan has to rebuild or flush every derived store after the source comes back.

## In practice

- **Fowler's 2011 examples**: one team served web pages and only looked up page
  elements by ID. It needed no transactions, so a key-value store suited it
  better. Fowler also cites The Guardian, which felt a definite productivity
  gain from MongoDB over its previous relational store[^fowler].
- **Log-fed derived stores**: Kleppmann draws his design from building data
  systems at LinkedIn and at startups. The design writes every change to a
  totally ordered log, and builds databases, caches, and indexes by consuming
  that log[^dual].

## Worked example

**The situation.** A marketplace runs on one PostgreSQL database holding 5
million listings, their prices, and all orders. There are four proposals:

- a search engine for listing search
- a cache for product pages
- a graph database for "customers also bought"
- a document store for per-category listing attributes

A full reindex runs at 5,000 documents per second. These are givens of the
exercise, not a real company's system. The goal is to add only the stores that
earn their place, and to know how each stays correct.

**Step 1 — Test each pattern against the database first.**

- _Per-category attributes_ are flexible fields queried by key. `jsonb` with a
  GIN index covers that inside PostgreSQL[^pg-json], so it needs no new store.
- _"Customers also bought"_ is one hop, to listings that share an order with
  this one. That is a join over the order items, not a deep traversal. A graph
  database earns its place when traversals go many hops deep, so this one stays
  a query.
- _Listing search_ is the main way buyers enter the site and needs relevance
  tuning beyond what the team wants to build on the database. It gets
  [Elasticsearch](../core-technologies/elasticsearch.md).
- _Product pages_ are read far more than written and can be a few seconds old.
  They get a [cache-aside](../core-concepts/caching.md) layer in
  [Redis](../core-technologies/redis.md).

Four proposals become two new stores.

**Step 2 — Name the system of record.** PostgreSQL is the system of record for
listings, prices, and orders. Search documents and cached pages are derived. The
application writes only to PostgreSQL and never writes a search document.
Checkout reads the price from PostgreSQL, because a derived copy may lag.

**Step 3 — Choose the sync method.** Change data capture reads committed changes
from PostgreSQL into a Kafka topic. One consumer bulk-writes the index. Another
deletes changed listings from the cache, while a time to live bounds any entry
the deletion misses. No request writes two stores, so a crash between writes
cannot strand a copy. The figure above shows that case.

```mermaid
flowchart TD
    accTitle: The marketplace after the decision
    accDescr: The application writes only to PostgreSQL. Committed changes flow into a Kafka topic. An indexer consumes the topic and writes Elasticsearch. A cache invalidator consumes it and deletes Redis entries. The application reads pages through Redis and searches through Elasticsearch.
    A[Marketplace app] -->|writes| P[(PostgreSQL)]
    P -->|committed changes| K[Kafka topic]
    K --> I[Indexer]
    K --> V[Cache invalidator]
    I --> E[(Elasticsearch)]
    V --> R[(Redis)]
    A -->|page reads| R
    A -->|search| E
```

_Figure: One store accepts writes. Its log updates the index and clears the
cache, so you can rebuild each copy from the source._

**Step 4 — Price the rebuild.** Because the index is derived, it needs no backup
of its own. At 5,000 documents per second, 5,000,000 listings rebuild in 1,000
seconds, about 17 minutes. The cache needs nothing, because an empty cache fills
itself from PostgreSQL.

**Step 5 — Check the restore.** Suppose you restore PostgreSQL to a point one
hour ago. The index still holds that hour's edits, so it is ahead of its source.
The restore runbook therefore ends with two steps: flush the cache, and rebuild
the index from the restored database. Search serves the old index during those
17 minutes. A nightly job also counts listings in both stores and compares a
sample, so you find drift in a day, not in months.

**The result.** The design adds two new stores instead of four. It has one
system of record, a log-based feed that can resume after a failure, and a
17-minute rebuild that doubles as the index's backup. It did not solve the cost
of running three more systems. Elasticsearch, Redis, and Kafka each need
monitoring, upgrades, and someone who understands them. It also did not solve
the problem of the seller who edits a listing and does not see the change in
search for a moment. That page has to read from PostgreSQL.

## In an interview

**Bring it up when** the design needs search, heavy caching, analytics, or file
storage beside a transactional database. In other words, bring it up as soon as
a second store appears on the whiteboard.

**Say it in one breath:** "PostgreSQL is the system of record. Search and cache
derive from it through change data capture, so the application writes to one
place. The copies can lag, and we can always rebuild them."

**Then name the cost:** every added store is another system to run, back up, and
keep consistent. So I would add each one only for a pattern the main database
cannot serve.

**Expect these follow-ups:**

- Why not write to the database and the index from the same request?
- The index is a few seconds behind. Which reads can tolerate that, and which
  cannot?
- How would you notice that the index has drifted from the database?
- Could you do this with just PostgreSQL? What would make you stop?

## Self-check

<details>
<summary>Why is "which store is the system of record?" a more important question than "which stores?"</summary>

Because it decides everything that happens when copies disagree. It says which
value wins, where writes go, which store needs a real backup, and which reads
can tolerate a lag. Without it, two stores can accept writes for the same fact,
and there is no rule to reconcile them.

</details>

<details>
<summary>Dual writes and change data capture both deliver every change when nothing fails. Where do they differ?</summary>

In failure. A dual write that fails or crashes half-way leaves a copy wrong,
with nothing to retry it. Two concurrent writers can also apply their writes to
two stores in opposite orders. Change data capture takes changes from the
database's own committed log, in order. A consumer resumes from its position, so
a failure becomes a delay rather than a divergence.

</details>

<details>
<summary>A derived store has no backup. Is that a mistake?</summary>

Not if it can be rebuilt from the system of record within an acceptable time.
Its "backup" is the source plus the rebuild job. It is a mistake if the rebuild
is untested, or slower than the outage the business can accept.

</details>

<details>
<summary>The team wants a graph database for a "friends of friends" feature. What would you ask first?</summary>

Ask how deep the traversals really go, and whether the feature exists yet. Two
hops over an indexed relationship table is a join that the relational database
already does. A graph store pays off when queries routinely follow many hops. If
the feature is speculative, you would pay for the new store now and maybe never
use it.

</details>

## Related

- [Data Modeling](../core-concepts/data-modeling.md) — denormalized copies are
  derived data inside one store, so the same rules apply.
- [Caching](../core-concepts/caching.md) — the most common derived store, and
  how it stays consistent with its source.
- [Change Data Capture](./change-data-capture.md) — the mechanism that feeds
  derived stores from the database's log.
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md) — separate read
  models, and a log as the system of record.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — publishing a change and committing it, without a dual write.
- [OLTP vs OLAP](./oltp-vs-olap.md) — why analytics usually gets its own store.
- [Elasticsearch](../core-technologies/elasticsearch.md) — a derived store fed
  from a system of record, worked through end to end.

## Sources

[^fowler]:
    Martin Fowler. "PolyglotPersistence." martinfowler.com (bliki), 2011.
    <https://martinfowler.com/bliki/PolyglotPersistence.html>

[^infoq]:
    Srini Penchikala. "Scott Leberknight on Polyglot Persistence." InfoQ, 2009.
    <https://www.infoq.com/news/2009/07/leberknight-polyglot-persistence/>

[^dual]:
    Martin Kleppmann. "Using logs to build a solid data infrastructure (or: why
    dual writes are a bad idea)." Confluent blog, 2015.
    <https://www.confluent.io/blog/using-logs-to-build-a-solid-data-infrastructure-or-why-dual-writes-are-a-bad-idea/>

[^microservices]:
    James Lewis, Martin Fowler. "Microservices." martinfowler.com, 2014.
    <https://martinfowler.com/articles/microservices.html>

[^debezium]:
    Debezium. "Debezium Features." Debezium documentation.
    <https://debezium.io/documentation/reference/stable/features.html>

[^pg-fts]:
    PostgreSQL Global Development Group. "12.1. Introduction" (Full Text
    Search). PostgreSQL 18 documentation.
    <https://www.postgresql.org/docs/18/textsearch-intro.html>

[^pg-json]:
    PostgreSQL Global Development Group. "8.14. JSON Types." PostgreSQL 18
    documentation. <https://www.postgresql.org/docs/18/datatype-json.html>

[^timescale]:
    Timescale. "TimescaleDB" (README). GitHub.
    <https://github.com/timescale/timescaledb>

[^pgvector]:
    pgvector. "pgvector: Open-source vector similarity search for Postgres"
    (README). GitHub. <https://github.com/pgvector/pgvector>

[^neo4j]:
    Neo4j. "What is a graph database." Neo4j Getting Started documentation.
    <https://neo4j.com/docs/getting-started/graph-database/>

[^clickhouse]:
    ClickHouse. "What is ClickHouse?" ClickHouse documentation.
    <https://clickhouse.com/docs/get-started/about/intro>
