---
title: Data Lakes and Lakehouses
summary:
  Keep analytical data as files in cheap object storage, and let a table format
  decide which files make up each table, so that many engines share one copy
  safely.
type: concept
status: reviewed
tags: [databases, analytics, storage]
last-verified: 2026-12-30
aliases: [data lake, lakehouse, data lakehouse]
terms:
  Data lake: "#files-instead-of-tables"
  Apache Parquet: "#column-files"
  Table format: "#a-table-format-on-top"
  Apache Iceberg: "#a-table-format-on-top"
  ELT: "#raw-to-refined"
  Medallion architecture: "#raw-to-refined"
  Lakehouse: "#lake-warehouse-or-both"
requires:
  - ./oltp-vs-olap.md
---

# Data Lakes and Lakehouses

## TL;DR

- A **data lake** keeps raw and processed data as files in cheap
  [object storage](../core-technologies/amazon-s3.md), and you rent compute only
  while you query. Storage and compute then grow separately.
- A folder of files is not a table. Readers can see half a write, listing is
  slow, and a renamed column breaks old files.
- A **table format** (Apache Iceberg, Delta Lake) records which files make up
  the table. A write adds new files and then **commits** in one atomic step, so
  a reader sees the whole change or none of it.
- Old versions give **time travel**. They also keep deleted rows in storage
  until you rewrite the files and expire the old versions.
- You must run the upkeep: compact small files, expire snapshots, and control
  who can read the files. A **lakehouse** is this stack used as a warehouse.

## Why it matters

A [data warehouse](./oltp-vs-olap.md#the-data-warehouse) once came as an
appliance that held both the data and the processors. You had to buy for the
largest load and the largest data at once, which got expensive as data
grew[^lakehouse]. Object storage breaks that tie. You can keep a petabyte of
data and run a cluster for only the few hours a query needs it[^delta-paper].

The price is that compute now reaches the data over a network. Each read costs
milliseconds before the first byte arrives[^delta-paper]. The store also knows
nothing about tables, because it only holds objects under keys.

So the first design was a folder of files per table. It fails in three ways:

- **Partial writes.** A job that changes forty files changes them one at a time,
  so a reader in the middle sees some old and some new. A crash leaves the table
  in that state[^delta-paper].
- **Slow listing.** To find the files, a reader lists the folder. S3 returns at
  most 1,000 keys per call, so listing millions of files one call after another
  takes minutes[^delta-paper].
- **Schema changes.** Each file carries the column names it was written with. If
  you rename `amount` to `total`, a reader that matches columns by name finds no
  `total` in last year's files.

Databricks reports, anecdotally, that about half of the support escalations on
its cloud service from 2014 to 2016 came from storage problems such as
these[^delta-paper]. A table format exists to remove them.

## How it works

### Files instead of tables

A _data lake_ is low-cost storage with a file interface that holds data in
generic, usually open, file formats. You store anything first, and each reader
applies a schema when it reads (_schema-on-read_). That is cheap and flexible,
but it pushes data quality and governance onto whoever reads later[^lakehouse].

Because the files are open, a SQL engine, a Python notebook, and a training job
can all read the same copy[^lakehouse]. Objects are not edited in place, though.
To change one row, you write the whole file again[^delta-paper].

A path such as `orders/date=2026-12-24/` lets a one-day query read one
folder[^delta-paper]. That is [partitioning](./table-partitioning.md) by path,
and it does nothing for partial writes.

### Column files

The usual file in a lake is _Apache Parquet_, an open
[column-oriented](./oltp-vs-olap.md#row-and-column-layouts) format. A file is
cut into _row groups_, and each group stores one chunk per column. The file's
metadata sits at the end, so a writer can produce the file in one pass. A reader
reads that footer first and then fetches only the chunks of the columns it
wants[^parquet].

The footer can also hold the minimum and maximum of each column chunk, so a
reader can skip data that cannot match a filter. This is a
[zone map](./oltp-vs-olap.md#encoding-vectors-and-skipping). On object storage,
though, opening every footer just to skip files can take longer than the query
itself[^delta-paper]. The fix is to copy those statistics into the table's own
metadata.

### A table format on top

A _table format_ is a specification for metadata files that say which data files
make up a table. A _snapshot_ is the table at one moment, meaning a complete set
of files. The data files stay ordinary Parquet, and they are never changed. A
write adds new files, then publishes a new snapshot that lists them.

The two formats below are open specifications. _Apache Iceberg_ spec versions 1
to 3 are adopted, and version 4 is still under development as of December
2026[^iceberg]. Delta Lake publishes its protocol as one document. A table can
turn on optional _table features_, and each one says what readers and writers
must support[^delta-protocol].

| Question                 | Apache Iceberg (v1–v3)[^iceberg]                | Delta Lake[^delta-protocol]                           |
| ------------------------ | ----------------------------------------------- | ----------------------------------------------------- |
| What describes the table | A tree of metadata files                        | An ordered log of changes                             |
| What one commit writes   | New manifests, a manifest list, table metadata  | The next numbered log entry, with added/removed files |
| How a reader finds files | Follows the current metadata down the tree      | Replays the log, starting from a checkpoint           |
| Where statistics live    | In manifests                                    | In the log entry that adds each file                  |
| Deleting single rows     | Rewrite, delete file (v2), deletion vector (v3) | Rewrite the file, or add a deletion vector            |

In Iceberg, the _table metadata file_ holds the schema and the list of
snapshots. Each snapshot points to a _manifest list_, which points to
_manifests_. A manifest lists data files with their partition values and column
statistics. Unchanged manifests are reused by later snapshots, so a small write
does not rewrite the whole tree[^iceberg]. The draft of version 4 replaces the
manifest list with a single root manifest[^iceberg].

```mermaid
flowchart TD
    accTitle: An Iceberg table with two snapshots
    accDescr: A catalog points to the current metadata file. It lists two snapshots, each with a manifest list. Both lists share manifest A, and only snapshot 2 adds manifest B and its data file.
    C[Catalog pointer] --> M[Current metadata file]
    M --> L1[Manifest list, snapshot 1]
    M --> L2[Manifest list, snapshot 2]
    L1 --> A[Manifest A]
    L2 --> A
    L2 --> B[Manifest B]
    A --> F1[(Data file 1)]
    B --> F2[(Data file 2)]
```

_Figure: A new snapshot reuses what did not change. Readers plan from the tree
and never list a folder._

A query on the current table goes from the catalog to the metadata file, and
then to the manifest list of snapshot 2. Manifests A and B lead it to both data
files. A query that started before the commit still reads snapshot 1, so it
reaches only manifest A and data file 1. The commit changed neither of them.
That query gets an older answer, but a complete one.

Delta Lake keeps a `_delta_log` directory next to the data. Entry
`00000000000000000007.json` records what version 7 added, removed, or changed.
Replaying entries in order gives any version. Checkpoint files summarize the log
up to a version, so readers do not replay it from the start[^delta-protocol].

Metadata also handles schema changes. Iceberg finds a column by a permanent
numeric ID, not by its name, so a rename touches metadata only and old files
still match[^iceberg]. Delta Lake offers the same through a feature called
_column mapping_[^delta-protocol]. The wider problem of changing a model while
old code runs is in
[Data Modeling](../core-concepts/data-modeling.md#schema-evolution).

A _deletion vector_ is a small bitmap that marks row positions in one data file
as deleted. It avoids rewriting a large file to remove a few rows, but readers
must apply it, and the rows are still physically in the
file[^delta-protocol][^iceberg]. Iceberg versions 2 and 3 also allow an
_equality delete_ file, which removes rows by value, such as `id = 5`. It is
cheap to write, and the reader pays by matching it against the data[^iceberg].
The difference is who finds the rows. A deletion vector needs positions, so the
writer finds them first. An equality delete leaves that work to every reader.

### Commits on object storage

A writer works in two phases. First it writes the new data files, which nobody
can see because no snapshot lists them. Then it _commits_: it publishes metadata
that lists them, in one atomic step[^delta-protocol]. A crash before the commit
leaves only unused files.

That step must let exactly one of two racing writers win. It is a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set),
and the formats get it in two places:

- **In the storage.** Delta Lake creates the next numbered log entry only if no
  object has that name yet[^delta-paper]. In 2020, S3 lacked that operation, so
  Databricks ran a small coordination service for it[^delta-paper]. S3 now
  accepts a conditional write (`If-None-Match`) that refuses to overwrite an
  existing key[^s3-conditional]. Delta Lake 4.5 for Spark (December 2026) uses
  it when the S3 client library supports it. Older setups that write from
  several clusters coordinate through a DynamoDB table[^delta-storage]. Every
  writer must cooperate, because a plain upload still overwrites, unless a
  bucket policy enforces the condition[^s3-conditional].
- **In a catalog.** A _catalog_ is a service that maps table names to their
  current state. Iceberg commits by asking it to swap the pointer from the old
  metadata file to the new one[^iceberg]. Delta Lake's catalog-managed tables
  also make the catalog the judge of whether a commit
  succeeded[^delta-protocol].

The Iceberg spec also describes a commit without a catalog, by renaming a file.
It calls that scheme deprecated and unsafe on object stores[^iceberg].

This is _optimistic concurrency_: writers take no lock while they work. A writer
that loses checks whether its change still makes sense on the new version. A
plain append can normally be applied again. A compaction must first check that
the files it replaces are still in the table[^iceberg].

Apache Hudi, a third open format, records each write as an action on a
_timeline_. Its documentation has several writers take a short lock around steps
such as the commit. Since version 1.0.2 that lock can be a conditional write on
one object in storage[^hudi].

```mermaid
sequenceDiagram
    accTitle: Two writers commit to one table
    accDescr: A compaction and a delete both start from version 5. The delete commits first. The compaction is refused, finds that a file it rewrote is gone, and starts again.
    participant D as Delete job
    participant C as Catalog
    participant M as Compaction job
    D->>C: read version 5
    M->>C: read version 5
    D->>C: swap 5 to 6
    C-->>D: ok
    M->>C: swap 5 to 6
    C-->>M: refused, current is 6
    Note over M: a rewritten file is gone,<br/>so redo the work on 6
```

_Figure: The loser redoes work instead of overwriting the winner._

The compaction built its output from version 5, which still had the deleted
rows. If the catalog had accepted the late swap, the table would list that
output, and the rows would be back. Neither job would see an error. A delete
that only adds a deletion vector leaves the old file in place. The compaction
must notice that too, or its output would bring the deleted rows back.

A commit covers one table in the plain formats. The Iceberg REST catalog
protocol also defines an atomic commit across several tables[^iceberg-rest].

### Old versions, small files, and deletion

Old snapshots stay readable until you remove them, which is _time travel_. You
can reproduce last week's report, or recover from a bad update[^delta-paper].
Try it on this toy table.

```figure
name: table-snapshots
alt:
  A grid of data files against table versions, showing which files each version
  lists. You can append, delete one customer, compact, read an old version, and
  expire the oldest version.
guide:
  - "**Each row is a data file** that exists in storage, with its row count and
    how many rows belong to a customer named Ana."
  - "**Each column is a retained version.** A filled square means the version
    lists the file, and a dot means it does not."
  - "**delete Ana** rewrites every current file that holds her rows, without
    them. Older versions still list the old files."
  - "**compact** merges the current files into one. **expire oldest** drops the
    oldest version and frees files that no other version lists."
  - "This is a toy: real files hold millions of rows, and it rewrites files
    rather than adding deletion vectors."
  - "Try **delete Ana**, read version 2, and see her rows come back. Then expire
    until the readout says no stored file holds them."
```

_Figure: A delete changes what the newest version lists. The bytes leave storage
only when the last version that lists them expires._

The table opens at version 2, where files f1 and f2 each hold one row of Ana's.
Deleting her writes f3 and f4 without those rows, and version 3 lists only the
new files. Now expire version 1. Nothing is freed, because version 2 also lists
f1. Only when version 2 expires too do f1 and f2 leave storage.

**Small files.** Frequent writes produce many small files, and each one adds a
metadata entry and a file to open. _Compaction_ rewrites them into fewer large
files in a new snapshot[^iceberg-maintenance]. Readers are not disturbed,
because the old files stay until the old snapshots expire[^delta-paper]. The
[LSM tree](./storage-engines.md#compaction) does a related job inside a
database.

**Expiry.** Each format needs a cleanup job, and each has traps:

- Iceberg expires snapshots, then deletes files that no remaining snapshot
  needs[^iceberg-maintenance]. A named _tag_ or _branch_ keeps its snapshot
  retained. If you set an age limit for the name, it lasts until the snapshot is
  older than that limit[^iceberg].
- Delta Lake runs `VACUUM`, which is not automatic. It deletes data files that
  are older than the retention period, 7 days by default, and no longer in the
  table. Time travel past that point is lost[^delta-vacuum].
- A crashed writer leaves files that no snapshot lists. Removing these _orphan
  files_ needs a safety delay, because an unfinished write looks the same.
  Iceberg's default is 3 days[^iceberg-maintenance]. A full Delta `VACUUM`
  removes them too[^delta-vacuum].

**Personal data.** In the cases it lists, the GDPR gives people a right to have
personal data erased without undue delay[^gdpr]. A `DELETE` alone does not erase
the bytes. They stay in old files, or in the same file behind a deletion vector.
So an erasure is rewrite, expire, clean up, and then the other copies. Raw
files, exports, and a bucket's
[old object versions](../core-technologies/amazon-s3.md#operating-it) all count.
[Deleting for real](../security/personal-data.md#deleting-for-real) covers the
whole path.

### Raw to refined

[ETL and ELT](./oltp-vs-olap.md#the-data-warehouse) are the two ways to feed a
warehouse. _ELT_ (extract, load, transform) loads raw data first and transforms
it inside the target system, which works only if that system has the
power[^azure-etl]. A lake suits ELT, because storing raw data is cheap and the
compute is rented when needed.

The transformations are often SQL. In dbt, for example, a _model_ is a `SELECT`
statement in a file. It refers to other models with `ref`, and dbt uses those
references to run the models in dependency order[^dbt]. Because the logic is in
files, you can review it and re-run it over the raw data after a bug.

The _medallion architecture_ is Databricks' name for a common
layering[^medallion]:

| Layer  | Holds                        | Why keep it                                   |
| ------ | ---------------------------- | --------------------------------------------- |
| Bronze | Raw data as it arrived       | You can rebuild everything else from it       |
| Silver | Cleaned and validated data   | One trusted set of records for many consumers |
| Gold   | Modeled and aggregated views | Fast, business-ready answers for dashboards   |

Treat the three layers as a habit and not a law, since Databricks itself calls
them a recommendation[^medallion]. Each job should be safe to re-run, as
[Batch Processing](./batch-processing.md#idempotent-jobs-and-backfills)
explains. [Change data capture](./change-data-capture.md) is a common way to
feed bronze from an application database.

### Lake, warehouse, or both

Many organizations ran both: a lake for everything, then a second pipeline into
a warehouse for reports. That means two copies, delay, and more places to fail.
A _lakehouse_ is the proposal to keep one copy in low-cost, directly readable
files, and to add warehouse features through the metadata layer[^lakehouse].

The paper that set out the idea comes from Databricks, a vendor of one such
system, and its performance comparison is the authors' own[^lakehouse]. Treat
"as fast as a warehouse" as something to measure on your queries.

**Catalogs.** Without a catalog, every engine must be told where each table
lives, and the storage alone has to order the commits. The Iceberg REST
specification is one open protocol for this. A client sends a commit as
_requirements_ that must still be true, plus the _updates_ to
apply[^iceberg-rest].

**Governance** means deciding who may see and change data, and knowing where it
came from.

- **Access.** Table permissions mean little if a user can read the bucket
  directly. A catalog can check the request and then hand out storage
  credentials for that table[^lakehouse]. The Iceberg REST protocol calls these
  _vended credentials_[^iceberg-rest]. Also see
  [authorization](../networking-and-security/authentication-and-authorization.md).
- **Lineage and ownership.** Keep transformations in code, so you can trace a
  number to its sources. Give each table an owner who answers for it.
- **Audit.** The metadata layer is a natural place to log access[^lakehouse].

## Trade-offs

| Choice                          | Gains                                                  | Costs                                                    |
| ------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| Folder of Parquet files         | Nothing to run beyond storage, any tool reads it       | Partial writes visible, slow listing, fragile schema     |
| Table format on object storage  | Atomic commits, time travel, one copy for many engines | Compaction and expiry to run, engine support to check    |
| Managed warehouse               | Storage, layout, and upkeep handled for you            | A second copy if you also keep a lake, one vendor's path |
| Warehouse for reports plus lake | Each tool does what it is best at                      | Two copies, a pipeline, two sets of permissions          |

A folder is enough while files are only added and a half-finished load harms
nobody. Once jobs change data that others are reading, use a table format. A
managed warehouse is the better choice when SQL reports are the main use and
nobody has time for the upkeep. The lake earns that upkeep when several engines
need the same data.

Between the two formats, pick by what your engines and catalog can write, since
support for optional features varies. Check a feature such as deletion vectors
before you turn it on. A reader that does not support it cannot read the
table[^delta-protocol][^iceberg].

Commits are slower than in a transactional database. The Delta authors reported
a limit of several commits a second per table on object storage in
2020[^delta-paper]. So batch many rows into each commit, and do not use a lake
table for the writes your application waits on.

## Failure modes

- **Small-file pile-up.** A streaming writer commits every few seconds and no
  compaction runs. Queries spend their time opening files.
- **Snapshots that never expire.** Storage grows with every rewrite, and erased
  people are still in old files.
- **Cleanup that is too eager.** If `VACUUM` or orphan removal deletes files
  that a slow reader or writer still needs, the query fails or the table is
  corrupted[^delta-vacuum][^iceberg-maintenance]. A later job can still fix a
  pile-up of files, but no snapshot can bring back a deleted one.
- **Writers that fight.** A long compaction and a frequent delete job keep
  invalidating each other. Narrow each one to a partition, or schedule them
  apart.
- **A commit that bypasses the catalog.** A tool that writes straight to storage
  skips the service that orders commits on a catalog-managed
  table[^delta-protocol].

## Worked example

**The situation.** A shop streams click events into a lake table partitioned by
day. A writer commits once a minute, and each commit adds 10 files. A day brings
36 GB, and you keep 30 days. Analysts query one day and read 3 of 40 columns,
which we take as 10% of the bytes. The query runs on 32 parallel readers. These
are givens of the exercise, not a real system. The numbers come from
`scripts/experiments/data-lakes.ts`.

**Step 1 — Count the files.** 1,440 commits × 10 files is 14,400 files a day,
and 36 GB ÷ 14,400 is 2.5 MB each.

**Step 2 — Price a query.** Each file needs one footer read and one read for
each of the 3 columns, so 57,600 requests. Take 7.5 ms of latency per request
and 75 MB/s, the middle of the ranges the Delta authors give[^delta-paper]. The
waiting alone is 432 s, and moving 3.6 GB adds 48 s. Across 32 readers that is
about 15 s. This model ignores planning time and request merging.

**Step 3 — Compact.** An hourly job rewrites the finished hour into larger
files. The chart repeats the model at four file sizes, with 128 MB row groups.

```chart
type: bar
title: Modeled time to query one day of events
subtitle: 36 GB, 3 of 40 columns, 32 readers, by file size
unit: s
labels: ["2.5 MB files", "25 MB files", "125 MB files", "500 MB files"]
series:
  - name: Query time
    values: [15, 2.8, 1.8, 1.7]
source:
  Model, `scripts/experiments/data-lakes.ts`, with latency and throughput from
  the Delta Lake paper.
```

_Figure: Getting away from tiny files gives almost the whole gain. Past about
125 MB, larger files change little in this model._

So aim for files of a few hundred megabytes. A 500 MB target makes 72 files a
day, though up to 600 small ones wait for the next run.

**Step 4 — Run compaction beside the writer.** Compaction and the stream commit
to the same table. The stream only appends, so it succeeds after a retry.
Compaction must check that its input files are still there[^iceberg].

**Step 5 — Set retention.** Keep 7 days of snapshots. That is 10,248 snapshots,
including the hourly compaction commits. The replaced small files stay too: 252
GB beside a 1,080 GB table. A shorter window saves storage and shortens how far
back you can recover.

**Step 6 — Erase one person.** Suppose her events sit in 200 of the 500 MB
files. Rewriting them without her moves 100 GB. A deletion vector avoids that
cost today, but the bytes stay until something rewrites those files. Then the
old snapshots expire 7 days later. Ask whether that total fits your legal
deadline, and check raw bronze files too.

**What it did not solve.** The table cannot serve one click by ID in
milliseconds, and it is a minute behind at best. Lookups belong in a database,
and second-level freshness in [stream processing](./stream-processing.md).

**The result.** Hourly compaction cuts the modeled query over a finished day
from 15 s to 1.7 s. The price is a rewrite job, a week of extra storage, and
erasure that takes days.

## In an interview

**Bring it up when** a design keeps large volumes of events or history for
analytics or training, and several engines need the same data.

**Say it in one breath:** "Raw data lands in object storage as Parquet. A table
format makes each write an atomic snapshot, so readers never see half a job. I
compact small files and expire old snapshots, and I put a catalog in front for
commits and permissions."

**Then name the cost you are accepting:** upkeep jobs you must run, slower
commits than a database, and extra storage for old versions.

**Expect these follow-ups:**

- How can a write be atomic when the store has no transactions across objects?
- Two jobs commit at once. What happens to the loser?
- A customer asks to be erased. When are the bytes gone?
- Why not load everything into a warehouse?

## Self-check

<details>
<summary>A job crashes after writing 30 of 40 new files to a table-format table. What do readers see?</summary>

The old snapshot, complete. No snapshot lists the new files because the commit
never happened. The 30 files are orphans that a cleanup job removes after a
safety delay.

</details>

<details>
<summary>Why can an append retry safely after losing a commit, while a compaction may not?</summary>

An append only adds files, so it can be applied on top of any newer version. A
compaction replaces specific files. If another commit removed one of them, its
output no longer matches the table, so it must redo the work.

</details>

<details>
<summary>You deleted a customer's rows. Why can they still be read?</summary>

Older snapshots still list the old files, so time travel reads them. With a
deletion vector, the rows are also still inside the current file. Rewrite the
files, expire the snapshots, and clean up, then check other copies.

</details>

## Related

- [OLTP vs OLAP](./oltp-vs-olap.md) — why analytics use columns and a separate
  store at all.
- [Amazon S3](../core-technologies/amazon-s3.md) — the object store underneath,
  with its consistency, limits, and conditional writes.
- [Batch Processing](./batch-processing.md) — the jobs that write, compact, and
  transform these tables.
- [Change Data Capture](./change-data-capture.md) — how application data reaches
  the raw layer.
- [Atomic Operations](../concurrency-and-transactions/atomic-operations.md) —
  the compare-and-set that a commit rests on.
- [Handling Personal Data](../security/personal-data.md) — erasure across every
  copy, not only the table.

## Sources

[^delta-paper]:
    Armbrust et al. "Delta Lake: High-Performance ACID Table Storage over Cloud
    Object Stores." PVLDB 13(12), 2020.
    <https://www.vldb.org/pvldb/vol13/p3411-armbrust.pdf>

[^lakehouse]:
    Armbrust, Ghodsi, Xin, Zaharia. "Lakehouse: A New Generation of Open
    Platforms that Unify Data Warehousing and Advanced Analytics." CIDR 2021.
    <https://www.cidrdb.org/cidr2021/papers/cidr2021_paper17.pdf>

[^iceberg]:
    Apache Iceberg. "Iceberg Table Spec." Accessed December 2026.
    <https://iceberg.apache.org/spec/>

[^delta-protocol]:
    Delta Lake. "Delta Transaction Log Protocol." Accessed December 2026.
    <https://github.com/delta-io/delta/blob/master/PROTOCOL.md>

[^iceberg-maintenance]:
    Apache Iceberg. "Maintenance." Documentation. Accessed December 2026.
    <https://iceberg.apache.org/docs/latest/maintenance/>

[^iceberg-rest]:
    Apache Iceberg. "REST Catalog OpenAPI specification." Accessed
    December 2026.
    <https://github.com/apache/iceberg/blob/main/open-api/rest-catalog-open-api.yaml>

[^delta-storage]:
    Delta Lake. "Storage configuration." Documentation source. Accessed
    December 2026.
    <https://github.com/delta-io/delta/blob/master/docs/src/content/docs/delta-storage.mdx>

[^hudi]:
    Apache Hudi. "Concurrency Control." Documentation. Accessed December 2026.
    <https://hudi.apache.org/docs/concurrency_control/>

[^delta-vacuum]:
    Delta Lake. "Table utility commands." Documentation. Accessed December 2026.
    <https://docs.delta.io/delta-utility/>

[^parquet]:
    Apache Parquet. "File Format." Documentation. Accessed December 2026.
    <https://parquet.apache.org/docs/file-format/>

[^s3-conditional]:
    AWS. "How to prevent object overwrites with conditional writes." Amazon S3
    User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html>

[^gdpr]:
    European Union. Regulation (EU) 2016/679 (GDPR), Article 17, 2016.
    <https://eur-lex.europa.eu/eli/reg/2016/679/oj>

[^azure-etl]:
    Microsoft. "Extract, transform, and load (ETL)." Azure Architecture Center.
    Accessed December 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/data-guide/relational-data/etl>

[^dbt]:
    dbt Labs. "SQL models." dbt documentation. Accessed December 2026.
    <https://docs.getdbt.com/docs/build/sql-models>

[^medallion]:
    Databricks. "What is the medallion lakehouse architecture?" Documentation,
    last updated December 2026.
    <https://docs.databricks.com/aws/en/lakehouse/medallion>
