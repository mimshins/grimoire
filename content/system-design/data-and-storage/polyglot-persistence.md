---
title: Polyglot Persistence
summary:
  Using several kinds of data store in one system, each for the access pattern
  it fits — with one source of truth per piece of data and a defined way to keep
  the copies in step.
type: concept
status: draft
tags: [databases, data-modeling, consistency]
last-verified: 2026-11-19
terms:
  System of record: "#system-of-record-and-derived-data"
  Derived data: "#system-of-record-and-derived-data"
requires:
  - ../core-concepts/data-modeling.md
---

# Polyglot Persistence

## TL;DR

- _Polyglot persistence_ is running more than one kind of data store in a system
  — relational, key-value, search, columnar, object — and choosing each by how
  its data is read and written.
- The core decision is not which stores, but **which one is the system of
  record** for each piece of data. Every other copy is _derived_: rebuildable
  from the source, and allowed to lag.
- Derived stores are fed by change data capture, an event log, or a rebuild from
  the source. **Dual writes from the application** look simplest and are the
  ones that diverge for good.
- Every store adds operations, failure modes, backups, and skills. One
  general-purpose database with extensions is often the better first answer.

## Why it matters

A product that starts on one relational database collects needs it serves badly:
ranked search over text, fast reads of hot items, scans over a year of orders,
large files. Adding a store for each makes them fast — and puts the same fact in
several places, with nothing keeping them in agreement unless the design says
how.

Martin Kleppmann describes the path: a cache when the database gets slow, a
search index when its built-in search is not enough, a warehouse so analysts
stop querying production — each sensible alone[^dual]. The trouble, he argues,
is not the number of stores but that they hold copies of the same data in
different forms[^dual]. Polyglot persistence is worth doing only with an answer
to that.

## How it works

### Where the term comes from

Neal Ford coined _polyglot programming_ in 2006 for writing one application in
several languages, each suited to part of the problem[^fowler]. Martin Fowler's
2011 article applied the idea to storage: a decent-sized enterprise will run a
variety of storage technologies for different kinds of data, and teams will ask
first how they want to manipulate the data and only then pick a technology for
it[^fowler]. Fowler credits Scott Leberknight as the first to use the phrase
_polyglot persistence_[^fowler]. Leberknight's own framing, as reported from his
2009 talk, is to consider the persistence requirements and select the mechanism
that best meets them[^infoq].

### System of record and derived data

Every piece of data in a polyglot system has exactly one _system of record_: the
store where a write to that fact is first accepted, and whose value wins when
copies disagree. Every other copy is _derived data_ — a cache entry, a search
document, a row in an analytics table, a precomputed graph — produced from the
system of record and, in principle, rebuildable from it.

Search indexes are a typical derived store: they are not meant to be systems of
record, so the documents in them are usually also stored in a database[^dual]. A
cache is derived by definition[^dual], and so is a
[denormalized](../core-concepts/data-modeling.md#denormalization) copy.

Naming the system of record per piece of data is the decision everything else
rests on:

- **It settles disputes.** When the index says $25 and the database says $30,
  the database is right, and the index is repaired from it — never the other way
  round.
- **It decides the write path.** The application writes to the system of record
  only; derived stores are written by whatever keeps them in sync.
- **It decides what needs a backup.** The system of record must be restorable; a
  derived store needs only to be rebuildable in an acceptable time.
- **It decides who can read what.** Reads that must see the latest value — a
  balance, the price at checkout — go to the system of record. Reads that can
  tolerate a lag go to the derived store.

### Keeping derived stores in sync

There are four ways to move a change from the system of record to its derived
stores. They differ in what happens when something fails.

- **Dual writes.** The application writes the database, then the cache, then the
  index, in the same request. Kleppmann shows two ways it breaks: two concurrent
  writers can reach the two stores in opposite orders, leaving them permanently
  different with no error raised; and a crash or failed write between the steps
  leaves one store updated and another not, with nothing to retry it[^dual]. The
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md)
  is one common repair.
- **Change data capture.** The application writes only the database; a connector
  reads the database's own log of committed changes and publishes them in commit
  order. Debezium, one such tool, reads the transaction log rather than polling,
  captures deletes, and in its documentation reports delays in the millisecond
  range for MySQL and PostgreSQL[^debezium]. See
  [Change Data Capture](./change-data-capture.md).
- **An event log.** Changes go into a durable, ordered log such as
  [Kafka](../core-technologies/kafka.md), and each derived store is a consumer
  that applies them in order. Because every consumer sees the same order, the
  race disappears; because each consumer remembers its position, a store that
  was down resumes where it stopped and loses nothing[^dual]. Making the log
  itself the record is
  [event sourcing](./cqrs-and-event-sourcing.md#event-sourcing-state-as-a-fold-over-events).
- **Rebuild from the source.** A job periodically recomputes the derived store
  from the system of record. It is slow and coarse but self-healing: whatever
  went wrong yesterday, tonight's run overwrites it. A log can do the same — a
  new consumer that starts at the beginning of the log builds a new derived
  store from history[^dual].

The log-based methods have one cost: consumers update their stores
asynchronously, so a reader of a derived store may not see its own latest
write[^dual]. They _lag_. Dual writes can be wrong forever.

```figure
name: derived-sync
alt:
  A source database feeding a cache, a search index, and an analytics copy. The
  price of one product changes from $20 to $25 to $30 during a day. With dual
  writes, a failed write or an application crash leaves derived stores
  permanently wrong; with change data capture, the same failures leave stores
  briefly behind, and they catch up; with a nightly rebuild, every store is a
  day behind and is repaired at the next run.
guide:
  - "**The top box** is the system of record. Its price is always the truth."
  - "**The middle box** is the sync method: the application writing each store,
    a change log with one consumer per store, or a nightly job."
  - "**The bottom boxes** are derived stores. Each is labeled current, behind (a
    mechanism will bring it up to date), or wrong (nothing will). Behind is a
    dashed outline; wrong is a heavy one."
  - "**The list below** says why each store holds the value it does."
  - "Try dual write with the app crashing between writes, step to the end, then
    switch to change data capture: the same crash costs nothing, because the
    change was already in the database's log."
```

_Figure: A failure during a dual write leaves a copy wrong for good; a log-based
pipeline turns the same failure into a delay that ends on its own._

### Matching access patterns to stores

A store fits an access pattern when its data layout makes that pattern cheap.
Each product's internals and limits belong to its own entry; most systems need
only a few rows of this table.

| Access pattern                      | What makes it cheap                                              | Examples                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Key lookup at high rate             | The key alone locates one item                                   | [Redis](../core-technologies/redis.md), [DynamoDB](../core-technologies/dynamodb.md)                                 |
| Relational queries and transactions | Joins, constraints, and multi-row atomic commits in one engine   | [PostgreSQL](../core-technologies/postgresql.md)                                                                     |
| Full-text search                    | An inverted index from words to documents, with ranking          | [Elasticsearch](../core-technologies/elasticsearch.md)                                                               |
| Time series                         | Rows clustered by series and time, so a window is one range      | [Cassandra](../core-technologies/cassandra.md#what-it-is-good-at), TimescaleDB[^timescale]                           |
| Graph traversal                     | Relationships stored as links between nodes, followed hop by hop | Neo4j, which stores nodes and relationships and uses no joins[^neo4j]                                                |
| Large blobs                         | Whole objects addressed by key and moved over HTTP               | [Amazon S3](../core-technologies/amazon-s3.md)                                                                       |
| Analytics over many rows            | Column storage: a query reads only the columns it needs          | ClickHouse, a column-oriented database for analytical processing[^clickhouse]; see [OLTP vs OLAP](./oltp-vs-olap.md) |

### Microservices that own their data

Polyglot systems often arrive through service boundaries rather than design.
Microservices prefer that each service manages its own database — another
instance of the same technology or a different one — and Lewis and Fowler note
that polyglot persistence, though possible in a monolith, appears more often
with microservices[^microservices]. Updates that span services give up
[distributed transactions](../concurrency-and-transactions/distributed-transactions.md)
for eventual consistency and
[compensating operations](../concurrency-and-transactions/saga.md#compensation-is-not-rollback)[^microservices].
The rule of this entry carries over unchanged: each fact has one owning service,
and any other service holds only a derived copy, fed from the owner's changes.

## Trade-offs

### What each store costs

- **Operations.** Each store has its own deployment, upgrades, capacity
  planning, monitoring, and on-call knowledge. Fowler puts it as a new interface
  to learn and a new performance model to understand[^fowler].
- **Consistency between stores.** A derived store is behind the source by the
  pipeline's lag, so every read path has to say which store it trusts.
- **More failure modes.** The pipeline itself can stall, drop, or reorder; the
  application now depends on more systems being up.
- **Duplicated data.** Each derived copy costs storage, and every schema change
  in the source has to be carried into every consumer.
- **Backups and restores.** Each store has its own backup tools and its own
  recovery point.

### The "one more database" trap

Each addition is easy to justify alone: this feature would be faster in a
document store, that one in a graph database. The costs above add up per store,
while the benefit applies to one feature. Fowler's own advice was that many
projects, probably a majority, are better off staying relational, and that only
strategic projects with real development drag or intensive data needs should
consider an alternative[^fowler]. A new store should answer a measured problem,
not an anticipated one.

### When one database is enough

A general-purpose relational database now covers several rows of the table
above. PostgreSQL ranks documents by relevance with its own full-text search and
indexes them[^pg-fts]; stores JSON as `jsonb` with GIN indexes for searching
keys and values across many documents[^pg-json]; and takes on time series and
vector similarity search through the TimescaleDB[^timescale] and
pgvector[^pgvector] extensions. One system of record with extensions has no
copies to keep in step, one backup, and one set of skills.

It stops being enough when a pattern's scale or quality outgrows the one engine:
search as the product's main entry point over a large corpus, analytical scans
that compete with transactional traffic, key lookups beyond one primary's write
rate. Then a dedicated store pays for itself, fed from the source.

## Failure modes

- **A derived store silently drifts.** A dual write failed months ago, or a
  consumer skipped a malformed change, and the search index no longer matches
  the database — with no error, because nothing was checking[^dual]. Limit it
  with a sync method that retries from a position, and a periodic reconciliation
  that compares counts or samples between source and copy.
- **No clear source of truth.** Two stores both accept writes for the same fact
  — a profile edited in the database and in the search index — and they disagree
  with no rule for which wins. Name one owner per fact and make every other copy
  read-only to the application.
- **A store chosen for a pattern that never arrived.** The graph database was
  added for recommendations that were never built, or the queries turned out to
  be one hop. The team now runs, patches, and backs up a store for one table.
- **A backup that covers one store.** The source is restored to an hour ago, but
  the cache and index still hold the last hour's writes: derived stores are now
  _ahead_ of their source, describing data that no longer exists. A restore plan
  has to rebuild or flush every derived store after the source comes back.

## In practice

- **Fowler's 2011 examples**: a team serving web pages that only looked up page
  elements by ID, with no need for transactions, was better suited to a
  key-value store; and he cites The Guardian as having felt a definite
  productivity gain from MongoDB over its previous relational store[^fowler].
- **Log-fed derived stores**: Kleppmann's design, drawn from building data
  systems at LinkedIn, writes every change to a totally ordered log and builds
  databases, caches, and indexes by consuming it[^dual].

## Worked example

**The situation.** A marketplace runs on one PostgreSQL database holding 5
million listings, their prices, and all orders. Four proposals are on the table:
a search engine for listing search, a cache for product pages, a graph database
for "customers also bought", and a document store for per-category listing
attributes. A full reindex runs at 5,000 documents per second. These are givens
of the exercise, not a real company's system. The goal: add only the stores that
earn their place, and know how each stays correct.

**Step 1 — Test each pattern against the database first.**

- _Per-category attributes_ are flexible fields queried by key. `jsonb` with a
  GIN index covers that inside PostgreSQL[^pg-json] — no new store.
- _"Customers also bought"_ is one hop: listings that share an order with this
  one. That is a join over the order items, not a deep traversal. A graph
  database earns its place when traversals go many hops deep; this one stays a
  query.
- _Listing search_ is the main way buyers enter the site and needs relevance
  tuning beyond what the team wants to build on the database. It gets
  [Elasticsearch](../core-technologies/elasticsearch.md).
- _Product pages_ are read far more than written and can be a few seconds old.
  They get a [cache-aside](../core-concepts/caching.md) layer in
  [Redis](../core-technologies/redis.md).

Four proposals become two new stores.

**Step 2 — Name the system of record.** Listings, prices, and orders:
PostgreSQL. Search documents and cached pages: derived. The application writes
only to PostgreSQL; it never writes a search document. Checkout reads the price
from PostgreSQL, because a derived copy may lag.

**Step 3 — Choose the sync method.** Change data capture reads committed changes
from PostgreSQL into a Kafka topic. One consumer bulk-writes the index; another
deletes changed listings from the cache, while a time to live bounds any entry
the deletion misses. No request writes two stores, so a crash between writes
cannot strand a copy — the case the figure above shows.

```mermaid
flowchart TD
    accTitle: The marketplace after the decision
    accDescr: The application writes only to PostgreSQL. Committed changes flow into a Kafka topic. An indexer consumes the topic and writes Elasticsearch; a cache invalidator consumes it and deletes Redis entries. The application reads pages through Redis and searches through Elasticsearch.
    A[Marketplace app] -->|writes| P[(PostgreSQL)]
    P -->|committed changes| K[Kafka topic]
    K --> I[Indexer]
    K --> V[Cache invalidator]
    I --> E[(Elasticsearch)]
    V --> R[(Redis)]
    A -->|page reads| R
    A -->|search| E
```

_Figure: One store accepts writes; every other store is fed from its log, so
each copy can be rebuilt from the source._

**Step 4 — Price the rebuild.** Because the index is derived, it needs no backup
of its own: 5,000,000 listings at 5,000 documents per second rebuild in 1,000
seconds, about 17 minutes. The cache needs nothing — an empty cache fills itself
from PostgreSQL.

**Step 5 — Check the restore.** PostgreSQL is restored to a point one hour ago.
The index still holds that hour's edits, so it is ahead of its source. The
restore runbook therefore ends with two steps: flush the cache, and rebuild the
index from the restored database — 17 minutes during which search serves the old
index. A nightly job also counts listings in both stores and compares a sample,
so drift is found in a day, not in months.

**The result.** Two new stores instead of four, one system of record, a
log-based feed that only lags, and a 17-minute rebuild that doubles as the
index's backup. It did not solve the cost of running three more systems —
Elasticsearch, Redis, and Kafka each need monitoring, upgrades, and someone who
understands them — nor the seller who edits a listing and does not see the
change in search for a moment; that page has to read from PostgreSQL.

## In an interview

**Bring it up when** the design needs search, heavy caching, analytics, or file
storage beside a transactional database — that is, as soon as a second store
appears on the whiteboard.

**Say it in one breath:** "PostgreSQL is the system of record; search and cache
are derived from it through change data capture, so the application writes one
place and the copies only ever lag — they can always be rebuilt."

**Then name the cost:** every added store is another system to run, back up, and
keep consistent, so I would add each one only for a pattern the main database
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

Because it decides everything that happens when copies disagree: which value
wins, where writes go, which store needs a real backup, and which reads can
tolerate a lag. Without it, two stores can accept writes for the same fact and
there is no rule to reconcile them.

</details>

<details>
<summary>Dual writes and change data capture both deliver every change when nothing fails. Where do they differ?</summary>

In failure. A dual write that fails or crashes half-way leaves a copy wrong with
nothing to retry it, and two concurrent writers can apply their writes to two
stores in opposite orders. Change data capture takes changes from the database's
own committed log, in order, and a consumer resumes from its position, so a
failure becomes a delay rather than a divergence.

</details>

<details>
<summary>A derived store has no backup. Is that a mistake?</summary>

Not if it can be rebuilt from the system of record within an acceptable time.
Its "backup" is the source plus the rebuild job. It is a mistake if the rebuild
is untested, or slower than the outage the business can accept.

</details>

<details>
<summary>The team wants a graph database for a "friends of friends" feature. What would you ask first?</summary>

How deep the traversals really go, and whether the feature exists yet. Two hops
over an indexed relationship table is a join the relational database already
does; a graph store pays off when queries routinely follow many hops. If the
feature is speculative, the new store would be paid for now and maybe used
never.

</details>

## Related

- [Data Modeling](../core-concepts/data-modeling.md) — denormalized copies are
  derived data inside one store; the same rules apply.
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
    <https://www.postgresql.org/docs/current/textsearch-intro.html>

[^pg-json]:
    PostgreSQL Global Development Group. "8.14. JSON Types." PostgreSQL 18
    documentation. <https://www.postgresql.org/docs/current/datatype-json.html>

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
    <https://clickhouse.com/docs/intro>
