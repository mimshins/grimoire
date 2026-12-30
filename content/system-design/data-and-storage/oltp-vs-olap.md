---
title: OLTP vs OLAP
summary:
  Transactional work touches a few rows by key, while analytical work scans and
  aggregates history. Each wants a different data layout, so most systems run
  two stores.
type: concept
status: reviewed
tags: [databases, storage-engines, analytics]
last-verified: 2026-12-30
aliases: [transactional vs analytical workloads, OLTP, OLAP]
terms:
  Row store: "#row-and-column-layouts"
  Column store: "#row-and-column-layouts"
  Vectorized execution: "#encoding-vectors-and-skipping"
  Zone map: "#encoding-vectors-and-skipping"
  Data warehouse: "#the-data-warehouse"
  Star schema: "#star-schemas"
  HTAP: "#htap-one-system-for-both"
requires:
  - ../core-concepts/database-indexing.md
---

# OLTP vs OLAP

## TL;DR

- **OLTP** (online transaction processing) is the application's own traffic. It
  is many small reads and writes of a few rows, found by key, that must finish
  in milliseconds. **OLAP** (online analytical processing) is reporting and
  analysis, with few queries that each scan and aggregate millions of rows.
- A **row store** keeps each row together, so one row is one read and one write.
  A **column store** keeps each column together. A scan reads only the columns
  it names, but every single-row lookup or update pays for that.
- Column stores add **encoding** (runs, dictionaries, bit-packing), **vectorized
  execution**, and **min/max skipping**. On warehouse workloads, some tests have
  shown them more than an order of magnitude faster than row stores[^abadi].
- The usual shape is two systems, the OLTP database and a **data warehouse**,
  with a pipeline between them. The price is a **freshness gap**, because
  analytics run on a copy that is minutes to a day old. **HTAP** systems close
  the gap by maintaining the columnar copy themselves.

## Why it matters

A shop's database answers "show order 6" and "mark order 6 paid" thousands of
times a second. Each request touches one or two rows, found through an
[index](../core-concepts/database-indexing.md). Then finance asks for revenue by
region, by day, for the last year, which means three columns of every order in
that year.

Run that report on the production database and it reads every column of every
row, while checkout waits behind it for disk and CPU. Move it to a store built
for scans and it reads a fraction of the bytes. But now there are two copies of
the data, and the second one lags.

## How it works

### Two workload shapes

|                  | OLTP                                     | OLAP                                      |
| ---------------- | ---------------------------------------- | ----------------------------------------- |
| Who asks         | The application, for each user action    | Analysts, dashboards, scheduled reports   |
| A typical query  | Read or change one order by its id       | Sum revenue by region and day over a year |
| Rows per query   | A few                                    | Millions to billions                      |
| Columns used     | Most of the row                          | A handful of a wide table                 |
| Writes           | Constant small inserts and updates       | Bulk loads, rare corrections              |
| Data             | The current state                        | History, often from many sources          |
| What is measured | Latency of each request, and concurrency | Time to scan, bytes and rows per second   |

[ClickHouse](../core-technologies/clickhouse.md)'s documentation draws the line
the same way. Transactional queries read and write a few rows and finish in
milliseconds, while analytical queries routinely process billions of
rows[^ch-intro]. The C-Store paper names the consequence. OLTP suits a
_write-optimized_ row layout, but warehouses are loaded in bulk and then queried
ad hoc, so they want a _read-optimized_ one[^cstore].

### Row and column layouts

A disk or file system reads in fixed-size blocks, and it reads a whole block
even when it needs only part of it[^ch-intro]. So the layout decides how much of
what a query reads is useful.

A _row store_ places a row's fields side by side and fills each page with whole
rows. One disk write therefore puts a whole record on disk[^cstore], and a
lookup by key reads the one page that an index points to.

A _column store_ keeps all the values of one column together, column after
column. A query reads only the columns it uses and never brings the others into
memory[^cstore]. The price is that the store scatters a single row, which makes
the row harder to restore[^ch-intro]. Its fields sit in as many places as the
table has columns, so rebuilding one row means one read per column. Rewriting a
whole row means touching every column's block.

```figure
name: row-column-reads
alt:
  The same eight orders stored as two row pages and as five column blocks. Each
  of four queries outlines the blocks it must read and states the bytes each
  layout touches. The row layout wins the lookup and the rewrite, and the column
  layout wins both scans.
guide:
  - "**Top: the row layout.** Two pages of four whole orders, 160 bytes each,
    read or written whole. An index finds the right one."
  - "**Bottom: the column layout.** One 64-byte block per column."
  - "**A solid outline** marks a block the query reads, tagged _r+w_ when it is
    also rewritten. Dashed blocks stay on disk. **A filled cell** is a value it
    uses."
  - "**Compress columns** encodes the column blocks. Status becomes a code
    (#0 new, #1 paid, #2 sent), amount packs into 2 bytes, and month becomes
    runs such as Sep×3. Row pages are unchanged."
  - "Try **sum amount**, then **fetch order 6**: the winner flips. Then
    compress: the scans shrink further, and the lookup still loses."
```

_Figure: The row layout reads one page for one order, and the column layout
reads one column for one aggregate. Neither layout is cheaper for both.
Arithmetic: `scripts/experiments/oltp-vs-olap.ts`._

Fetching order 6 costs the row layout one page of 160 bytes. The column layout
needs a block from each of five columns, which is 5 × 64 = 320 bytes. For the
sum of the amounts, the row layout reads both pages, 320 bytes, and the column
layout reads one block of 64. The rewrite is where columns lose most in bytes.
They read and write all five blocks, 640 bytes in total, against 320 for the one
page.

### Encoding, vectors, and skipping

Reading fewer columns is only the first gain. Values of one column look alike,
which opens three more:

- **Encoding.** A column of one type, often sorted or with few distinct values,
  compresses better than mixed rows[^abadi]. There are three common schemes:
  - _Run-length encoding_ stores a sorted column as (value, count) pairs.
  - _Dictionary encoding_ stores each distinct value once, and the column as
    small integer codes.
  - _Bit-packing_ stores N values of K bits in N × K bits[^cstore].

  [Parquet](./data-lakes.md#column-files), an open columnar file format, defines
  all three. It has a dictionary page per column chunk, and writes the codes in
  a run-length and bit-packing hybrid[^parquet-encodings].

- **Vectorized execution.** A classic engine pulls one tuple at a time through
  each operator. That adds interpretation overhead to every value, and it hides
  from the compiler the chance to run values in parallel. MonetDB/X100 instead
  passes _vectors_ between operators, by default 1,024 values of one column,
  sized to stay in the CPU cache. It reported raw execution power one to two
  orders of magnitude above earlier engines on TPC-H[^x100].
- **Skipping.** Store the minimum and maximum of a column for each block (a
  _zone map_), and a filter can skip every block whose range cannot match.
  ClickHouse's `minmax` index does exactly this, and it suits columns that are
  loosely sorted by value[^ch-skip]. A block with dates from 1 to 20 March
  cannot hold an order from September, so a query for September never opens it.
  If the orders were stored in random order, nearly every block would span the
  whole year, and the query could skip almost none. PostgreSQL's
  [BRIN index](../core-technologies/postgresql.md#index-types) brings the same
  idea to a row store.

Abadi, Madden, and Hachem took these apart one at a time on a star-schema
benchmark. Compression gave an order of magnitude when the data allowed it.
_Late materialization_ (stitching columns into rows as late as possible) gave
about a factor of three, and the other techniques about 1.5 on average. They
also emulated a column store inside a row store, by splitting tables vertically
or indexing every column. That stayed significantly slower, because the gains
need both the storage layout and an executor built for it[^abadi].

### The data warehouse

A _data warehouse_ is the separate store that analytics run on. It is loaded in
bulk and queried ad hoc, which suits a column layout[^cstore]. It often
integrates data from many sources[^sqlserver-rtoa].

Data reaches it through a pipeline. _ETL_ (extract, transform, load) cleans,
joins, and aggregates the data in a separate engine before loading it.
[_ELT_](./data-lakes.md#raw-to-refined) loads the raw data first and transforms
it inside the warehouse. That removes the separate engine, but the warehouse
must be powerful enough to do the work[^azure-etl]. The extract runs as a
scheduled [batch job](./batch-processing.md#scheduling-a-dag-of-jobs), or
continuously from the database's log through
[change data capture](./change-data-capture.md). In ELT the raw files often land
first in scalable storage[^azure-etl] such as
[object storage](../core-technologies/amazon-s3.md).

Every pipeline opens a _freshness gap_, because analytics see the data as of the
last load. Microsoft's documentation puts it plainly: a nightly ETL job means
queries run on data at least a day old[^sqlserver-rtoa]. The gap is a design
parameter. Set it from what the readers of the numbers can tolerate, and publish
it next to the numbers.

### Star schemas

The textbook model for a warehouse is a _star schema_[^abadi]. It puts the
events in one large _fact table_, with one row per order line and its quantities
and prices. The fact table's foreign keys point at small _dimension tables_ such
as customer, product, supplier, and date. A typical query restricts the facts
through predicates on dimensions, then aggregates them grouped by other
dimension attributes[^abadi]. For the revenue of March by region, the date table
says which keys are days in March. The query sums the order lines with those
keys, and the customer table says which region each line belongs to. How far to
normalize the dimensions is a
[data modeling](../core-concepts/data-modeling.md#denormalization) decision.

### HTAP: one system for both

_HTAP_ (hybrid transactional/analytical processing) systems keep both layouts
and both workloads in one product, to remove the pipeline and its lag:

- **SQL Server** can add an updatable columnstore index to a rowstore table.
  Analytics read the columnar copy, and transactions use the
  [B-tree](../core-concepts/database-indexing.md#the-b-tree) indexes. The engine
  keeps the copy current, at some extra cost to the OLTP workload. Microsoft
  notes it does not replace a warehouse that integrates many
  sources[^sqlserver-rtoa].
- **TiDB** keeps columnar replicas in TiFlash. They receive data asynchronously,
  as [Raft](../distributed-coordination/consensus-and-raft.md) learners, from
  TiKV, the transactional store, and reads still see a consistent snapshot. You
  cannot write to TiFlash directly. Its documentation recommends separate nodes
  from TiKV to isolate the workloads[^tiflash].

Both still keep two copies in two layouts. HTAP removes the pipeline you run,
and the database maintains the second copy instead. SQL Server adds that work to
the OLTP workload[^sqlserver-rtoa]. In TiDB, applications on TiKV keep working
even when a TiFlash node is down[^tiflash], but you run the extra nodes.

## Trade-offs

| Choice                            | Gains                                                 | Costs                                                                      |
| --------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| Analytics on the OLTP database    | No pipeline, and data is current                      | Scans compete with user traffic, and row layout reads every column         |
| Analytics on a read replica       | Isolates the primary's CPU and cache                  | Still a row store, and long queries clash with replay or hold back cleanup |
| Separate warehouse, batch ETL/ELT | Column layout, history from many sources, cheap scans | Two systems, a freshness gap of the load interval, a pipeline to run       |
| Warehouse fed by CDC              | Gap shrinks to the stream's lag                       | Change streams, schema changes, and replays to operate                     |
| HTAP engine                       | One system, with analytics on current data            | A columnar copy to maintain, one source only, one vendor's limits          |

The choice depends on how old the numbers may be and how many sources they come
from. With several sources, build a warehouse. Feed it in batches if a gap of
hours is acceptable, and through CDC if it is not. HTAP fits when one database
holds everything and the reports must be current. Until the reports are heavy, a
replica may be enough.

A [read replica](../core-concepts/replication.md)
([read scaling](./read-scaling.md#read-replicas-and-routing)) moves the load off
the primary but keeps the row layout. A long query on a PostgreSQL standby also
delays replay, or the standby cancels it
([PostgreSQL](../core-technologies/postgresql.md#limits-and-failure-modes)).

The column store's weakness mirrors its strength. Its blocks are large, encoded,
and sorted, so it handles inserts in batches and turns an update into a rewrite.
C-Store resolves the tension with three parts:

- a small writeable store that takes inserts and updates
- a large read-optimized store
- a _tuple mover_ that migrates rows between them in batches[^cstore]

## Failure modes

- **Analytics on the production database.** A report that scans for twenty
  minutes keeps a transaction open for twenty minutes. In PostgreSQL that holds
  back vacuum, so tables bloat while it runs
  ([PostgreSQL](../core-technologies/postgresql.md#limits-and-failure-modes)).
  The lock it holds also makes a schema change on the table wait for it
  ([locks](../concurrency-and-transactions/locks-and-deadlocks.md#failure-modes)).
  PostgreSQL shields its buffer cache from one large sequential scan by cycling
  it through a small ring of buffers[^pg-buffer]. The scan still takes disk
  bandwidth and CPU from checkout.
- **Analytics on stale data.** The pipeline falls behind or stops, and the
  dashboard keeps showing numbers with nothing to say they are old. When the
  extract takes only _new_ rows instead of _changed_ ones, you lose refunds and
  corrections. An $80 order from Monday that is refunded on Thursday stays in
  the revenue, because its row was already copied. Show the load time on every
  report, and alert on it.
- **A column store used for point lookups and small updates.** ClickHouse works
  in granules of 8,192 rows by default[^ch-index], so a lookup by key reads at
  least a granule of every column it returns[^ch-skip]. An `ALTER TABLE` update
  or delete is a _mutation_ that rewrites every affected data part in the
  background, with significant I/O[^ch-mutations]. The lighter `UPDATE` and
  `DELETE FROM` statements write less at first, and merges and queries pay for
  it later[^ch-update][^ch-delete].

## In practice

- **ClickHouse** calls itself a column-oriented database for OLAP. It contrasts
  this with row-oriented storage, where a query on a few columns still loads
  every column's blocks from disk[^ch-intro].
- **Apache Parquet** lays a file out as _row groups_, and each group holds one
  contiguous _column chunk_ per column. A chunk is divided into pages, which are
  the unit of encoding and compression[^parquet-concepts].

## Worked example

**The situation.** An online shop keeps its orders in PostgreSQL. The table has
50 million rows covering three years (1,095 days), 20 columns, and about 200
bytes per row on disk. Checkout reads and writes single orders by id. Finance
wants a dashboard of daily revenue by region for the last 365 days, refreshed
every hour. The query needs three columns: the order date, the region (one of
12), and the amount in cents (always under $10,000). These are givens of the
exercise, not a real shop. The numbers come from
`scripts/experiments/oltp-vs-olap.ts`.

**Step 1 — Price the query on the OLTP database.** The table has no index on the
order date, another given. So PostgreSQL reads every page, which is 50 million ×
200 B = 10 GB per run. It does that 24 times a day, beside checkout, and holds a
snapshot open while it scans.

**Step 2 — Read only the columns.** With the table stored as columns, the query
reads a 4-byte date, an 8-byte region, and an 8-byte amount per row, or 1.0 GB.
The other 17 columns stay on disk.

**Step 3 — Encode the columns.** The table is in date order, so the date column
is 1,095 runs of (date, count), which takes 8.76 KB. Twelve regions fit a 4-bit
dictionary code, for 25 MB. Amounts under 1,000,000 cents fit 20 bits, for 125
MB. The three columns now total 0.150 GB.

**Step 4 — Skip what the filter excludes.** Keep a min/max date for every block
of 8,192 rows. That gives 6,104 blocks, of which 2,035 overlap the last 365
days. The query never reads the other two thirds.

| How the query reads            | Bytes per run |
| ------------------------------ | ------------- |
| Row store, full scan           | 10 GB         |
| Three columns, plain           | 1.0 GB        |
| Three columns, encoded         | 150 MB        |
| Encoded, with min/max skipping | 50 MB         |

The last row is 200 times smaller than the first.

**Step 5 — Build the pipeline, and set the gap.** An hourly ELT job copies the
orders whose `updated_at` moved since the last run into the warehouse. It takes
changed rows, not only new ones, so refunds arrive. The warehouse merges them
and rebuilds the daily table. If a run takes up to 15 minutes (a given), the
dashboard is at most 75 minutes behind, and it says so in its header.

A job that polls `updated_at` has
[two gaps](./change-data-capture.md#three-ways-to-capture-changes). It can skip
a transaction that commits after the run reads the table. So each run rereads
the rows changed in the 15 minutes before the previous run started, and the
merge absorbs the repeats. The job also never sees a deleted row. Two more
givens close both gaps here: no transaction stays open for 15 minutes, and the
shop never deletes an order.

```mermaid
flowchart TD
    accTitle: The shop's two stores
    accDescr: Checkout and support use PostgreSQL by order id. An hourly job copies changed orders into a column-oriented warehouse, which serves the revenue dashboard up to 75 minutes behind.
    A[Checkout and support] -->|one order by id| B[(PostgreSQL orders)]
    B -->|hourly: rows changed since last run| C[Staging files]
    C -->|load, then transform in place| D[(Column warehouse)]
    D -->|daily revenue by region| E[Finance dashboard]
```

_Figure: Each side keeps the layout that suits it, and the arrow between them is
where the 75-minute freshness gap lives._

**Step 6 — Check the failure modes.** Support wants to look orders up in the
warehouse. Keep lookups by id on PostgreSQL, where one lookup reads one page,
not a granule of every column. Fraud screening wants spend per card over the
last five minutes, and the gap is longer than that window.

**The result.** Moving the report to a column store, with encoding and date
skipping, cuts each run from 10 GB to 50 MB. It also takes the report off the
checkout database, at the price of numbers up to 75 minutes old. It does not
serve the five-minute fraud question. That needs a change stream and
[stream processing](./stream-processing.md), or an HTAP engine.

## In an interview

**Bring it up when** a design has both a product path (place an order) and a
reporting need (dashboards, "top sellers this week"). Bring it up also when
someone proposes running reports on the primary database.

**Say it in one breath:** "The orders database stays a row store tuned for
lookups by key. I'd stream changes into a column-oriented warehouse for the
reports, so a scan reads three columns instead of whole rows. I'd also state how
stale the reports can be."

**Then name the cost you are accepting:** two systems, a pipeline to operate,
and analytics that lag the truth by the pipeline's interval.

**Expect these follow-ups:**

- Why is a column store faster for this query, and slower for a lookup by id?
- How does data get from one to the other, and how stale is it?
- Could one system do both? What would it cost the transactional side?
- Why not just add a read replica and run the reports there?

## Self-check

<details>
<summary>A table has 40 columns. A query sums one of them over every row. Roughly how much less does a column store read than a row store, before any compression?</summary>

About 40 times less, if the columns are of similar width. The row store reads
every page, and every page holds all 40 columns, but the column store reads only
one column's blocks. Encoding the column usually widens the gap further.

</details>

<details>
<summary>Why is a single-row update cheap in a row store and expensive in a column store?</summary>

The row store finds the row's page and rewrites that one page in place. The
column store keeps the row's fields in one block per column. Those blocks are
large, encoded, and often immutable, so the update rewrites a block, or a whole
part, in every column it touches.

</details>

<details>
<summary>Why does sorting the table by date help a column store twice over?</summary>

First, the date column becomes long runs of one value, which run-length encoding
stores in a few bytes. Second, each block's min/max date covers a narrow range,
so a date filter skips most blocks without reading them.

</details>

<details>
<summary>What does an HTAP system remove, and what does it not?</summary>

It removes the pipeline and most of the freshness gap. It does not remove the
second copy in a second layout, and the database now has to maintain that copy.
In SQL Server, that adds work to the OLTP side. HTAP also still cannot integrate
data from other systems the way a warehouse does.

</details>

## Related

- [Database Indexing](../core-concepts/database-indexing.md) — how an OLTP store
  finds the one page a lookup needs.
- [PostgreSQL](../core-technologies/postgresql.md) — a row store, and the vacuum
  trouble a long report causes in it.
- [Read-Scaling Architecture](./read-scaling.md) — replicas and caches, the step
  before a warehouse.
- [Change Data Capture](./change-data-capture.md) — feeding the warehouse from
  the log, to shrink the gap.
- [Batch Processing](./batch-processing.md) — the scheduled jobs that run ETL
  and ELT.
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md) — the same read/write
  split, inside one application.
- [Polyglot Persistence](./polyglot-persistence.md) — a store per workload, of
  which this is the classic case.
- [Elasticsearch](../core-technologies/elasticsearch.md) — search, with a
  column-oriented copy of each field.

## Sources

[^cstore]:
    Stonebraker, Abadi, Batkin, Chen, Cherniack, Ferreira, Lau, Lin, Madden,
    O'Neil, O'Neil, Rasin, Tran, Zdonik. "C-Store: A Column-oriented DBMS."
    VLDB 2005. Course copy:
    <https://web.stanford.edu/class/cs345d-01/rl/cstore.pdf>

[^abadi]:
    Abadi, Madden, Hachem. "Column-Stores vs. Row-Stores: How Different Are They
    Really?" SIGMOD 2008.
    <https://www.cs.umd.edu/~abadi/papers/abadi-sigmod08.pdf>

[^x100]:
    Boncz, Zukowski, Nes. "MonetDB/X100: Hyper-Pipelining Query Execution."
    CIDR 2005. <https://www.cidrdb.org/cidr2005/papers/P19.pdf>

[^parquet-concepts]:
    Apache Parquet. "Concepts." Documentation.
    <https://parquet.apache.org/docs/concepts/>

[^parquet-encodings]:
    Apache Parquet. "Encodings." Documentation.
    <https://parquet.apache.org/docs/file-format/data-pages/encodings/>

[^ch-intro]:
    ClickHouse. "What is ClickHouse?" Documentation.
    <https://clickhouse.com/docs/get-started/about/intro>

[^ch-index]:
    ClickHouse. "A practical introduction to primary indexes in ClickHouse."
    Documentation.
    <https://clickhouse.com/docs/guides/clickhouse/data-modelling/sparse-primary-indexes>

[^ch-skip]:
    ClickHouse. "Understanding ClickHouse data skipping indexes." Documentation.
    <https://clickhouse.com/docs/concepts/features/performance/skip-indexes/skipping-indexes>

[^ch-mutations]:
    ClickHouse. "Avoid mutations." Best practices documentation.
    <https://clickhouse.com/docs/concepts/best-practices/avoid-mutations>

[^ch-update]:
    ClickHouse. "UPDATE" (lightweight updates). Documentation.
    <https://clickhouse.com/docs/reference/statements/update>

[^ch-delete]:
    ClickHouse. "DELETE" (lightweight delete). Documentation.
    <https://clickhouse.com/docs/reference/statements/delete>

[^sqlserver-rtoa]:
    Microsoft. "Get started with Columnstore for real-time operational
    analytics." SQL Server documentation.
    <https://learn.microsoft.com/en-us/sql/relational-databases/indexes/get-started-with-columnstore-for-real-time-operational-analytics>

[^tiflash]:
    PingCAP. "TiFlash Overview." TiDB documentation.
    <https://docs.pingcap.com/tidb/stable/tiflash-overview/>

[^azure-etl]:
    Microsoft. "Extract, transform, and load (ETL)." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/data-guide/relational-data/etl>

[^pg-buffer]:
    PostgreSQL Global Development Group. "Buffer Ring Replacement Strategy," in
    `src/backend/storage/buffer/README`. PostgreSQL 18 source.
    <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/storage/buffer/README>
