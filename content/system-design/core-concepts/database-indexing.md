---
title: Database Indexing
summary:
  How a database finds rows without reading the whole table, and what every
  index costs in writes and storage.
type: concept
status: reviewed
tags: [databases, indexing, storage-engines]
last-verified: 2026-12-30
aliases: [indexes, database index]
terms:
  B-tree: "#the-b-tree"
  B+ tree: "#the-b-tree"
  Clustered index: "#where-the-row-lives"
  Composite index: "#composite-indexes-and-the-leftmost-prefix"
  Covering index: "#covering-indexes"
  Selectivity: "#selectivity"
  Hash index: "#hash-indexes"
requires:
  - ./data-modeling.md
---

# Database Indexing

## TL;DR

- An index is a second copy of some columns, kept sorted (or hashed), with a
  pointer from each entry to its row. A query seeks into it instead of reading
  the whole table.
- The default is the **B-tree**. A page holds hundreds of keys, so a lookup is
  three to five page reads even for billions of rows. A range is one seek plus a
  walk along the leaves.
- **LSM trees** make writes cheap, and you pay for that on reads and in
  compaction. **Hash indexes** answer only "equals".
- A composite index on `(a, b, c)` works from the left. Equality columns come
  first, then one range or sort column. The database can usually only filter on
  anything after that, because it cannot seek there.
- An index pays only when the query keeps a small share of the rows, or when the
  index covers the query. Otherwise a full scan is cheaper and the planner will
  choose it.
- The database writes every index on every insert, and each one takes space. So
  index the queries you have, not the columns you have.

## Why it matters

The storage engine keeps a table in whatever order suits the engine, not in the
order a query asks for. Without help, "find the user with this email" means
reading every row and testing it. That is a _full table scan_, and its cost
grows in step with the table[^sqlite-qp]. A query that was instant on ten
thousand rows becomes the slowest thing in the system at ten million, and
nothing in the code changed.

An _index_ is a separate structure that holds the searched columns in searchable
order, with a pointer from each entry to its row. You can search sorted data by
halving it. The work then grows with the logarithm of the table's size instead
of with the size itself[^sqlite-qp].

On disk, halving is still too slow. The database reads storage a _page_ at a
time, and each halving step lands on a different page. So an index makes every
page read rule out as much as possible. It packs hundreds of keys into a page
and branches hundreds of ways at once.

```chart
type: bar
title: Pages read to find one key
subtitle: Levels of a full tree, by the number of keys it holds
labels: ["1 thousand", "1 million", "1 billion", "1 trillion"]
series:
  - name: Branch 2 ways per page
    values: [10, 20, 30, 40]
  - name: Branch 512 ways per page
    values: [2, 3, 4, 5]
source:
  Computed, `scripts/experiments/database-indexing.ts` (8,192-byte pages,
  16-byte entries).
```

_Figure: A wide page turns thirty reads into four. Growing the table a
thousandfold adds one read._

The speed is not free, because the database updates every index on every write
to its table, and each index takes space. This entry counts pages. For the time
of one page read on each kind of storage, see
[Numbers to Know](./numbers-to-know.md#the-latency-ladder).

## How it works

### The B-tree

Databases store data in fixed-size pages. A page is usually 8 kB in
[PostgreSQL](../core-technologies/postgresql.md#heap-pages-and-tuple-versions)[^pg-page],
and 16 KB by default in MySQL's InnoDB engine[^mysql-physical]. A tree index
makes each node one page. If an entry is 16 bytes, an 8,192-byte page holds 512
of them. So one level reaches 512 keys, two reach about 262,000, three about 134
million, and four about 69 billion.

A _B-tree_ is a balanced search tree of such pages. Every leaf is the same
distance from the root, and every node except the root is at least half full. So
the height grows only with the logarithm of the number of keys[^comer].

Databases use the variant known as the B+-tree[^comer]:

- All keys live in the leaves.
- The levels above hold only separator keys, which route a search.
- Each leaf links to its neighbors in key order.

The three basic operations work like this:

- **Lookup.** Start at the root. In each page, find the separator range that
  contains the key and follow its pointer. You read one page per level.
- **Range scan.** Look up the first key, then follow the leaf links and read
  entries in order until the range ends[^comer].
- **Insert.** Descend to the leaf and add the key. If the leaf is full, it
  _splits_. Half its entries move to a new page, and a separator goes up into
  the parent, which may split in turn. The tree gets taller only when the root
  itself splits[^comer].

```figure
name: btree-page-split
alt:
  A small B-tree whose pages hold three keys each. Inserting keys one at a time
  fills a leaf, splits it in two, and pushes a separator key up into the parent.
  Eventually the root splits, so the tree gains a level.
keys: 5
guide:
  - "**Each box** is one page with room for three keys. A real page holds
    hundreds, but three makes the splits happen on screen."
  - "**The bottom row** is the leaves: every key, in order. The short lines
    between neighboring leaves are the links a range scan follows."
  - "**The rows above** hold separators: copies of keys that send a search left
    or right."
  - "**A thick outline** is a page the last insert read on its way down. **A
    dashed outline** tagged `new` is a page a split created. The small square
    marks the key just inserted."
  - "Insert key 85: its leaf is full, so the leaf splits. Keep going to key 95,
    where two pages split in one insert. The tree gains a level at the top, so
    every leaf is still equally far from the root."
```

_Figure: An insert usually writes one page. A split writes three, and a split
that reaches the root adds a level for every key at once._

After you insert 85, the root holds the separators 40 and 70, above three
leaves: 10 and 20, 40 and 55, 70 and 85. To find 55, the search goes between 40
and 70 and reads the middle leaf. A range from 55 to 80 starts the same way.
Then it follows the link to the next leaf, reads 70, and stops at 85. It never
goes back to the root.

### Where the row lives

An index entry has to lead to the row. There are two designs.

- In a **clustered** table, the rows are the leaves of one index, the _clustered
  index_. InnoDB does this with the primary key, so a primary-key search ends on
  the page that holds the row. Every other index is a _secondary index_, and its
  entries carry the row's primary key. A lookup through one searches the
  clustered index a second time[^mysql-clustered].
- In a **heap** table, rows sit in a separate area in no particular order. Every
  index is secondary, so each entry points at a row's location in the heap.
  PostgreSQL works this way, which is why an ordinary index scan reads the index
  and then the heap[^pg-ios].

```mermaid
flowchart LR
    accTitle: Two ways a secondary index reaches a row
    accDescr: In a clustered table a secondary index yields a primary key, which is looked up in the clustered index whose leaves hold the rows. In a heap table every index yields a row location that points straight into the heap.
    subgraph clustered ["Clustered table"]
        S1[Secondary index] -- primary key --> C1[Clustered index]
        C1 --> R1[Row in the leaf]
    end
    subgraph heap ["Heap table"]
        S2[Any index] -- row location --> H2[Heap page]
        H2 --> R2[Row]
    end
```

_Figure: A clustered table pays a second tree descent on secondary lookups. A
heap table pays a separate page fetch on every lookup._

Count the pages for one user, with trees that are three levels deep. By email,
the clustered table reads 3 pages for the primary key and 3 more for the row.
The heap table reads 3 and then 1. By primary key, the order reverses: 3 pages
in the clustered table and 4 in the heap table. So a clustered table suits
queries that mostly arrive with the primary key.

Either way, a secondary index returns its matches in index order. The rows they
point to can be anywhere in the table, so fetching them is random
access[^pg-ios]. That one fact drives the next three subsections.

### Composite indexes and the leftmost prefix

An index on several columns is a _composite index_. It sorts its entries by the
first column, then by the second among entries that share the first, and so on.
It is one sorted list, so a search can only narrow it from the left.

PostgreSQL states the rule this way. Equality conditions on the leading columns
limit the part of the index that the database scans. So does a range condition
on the first column that has no equality. The database checks conditions on
columns further right against each entry it reads, but they do not necessarily
shrink the scan[^pg-multicolumn].

MySQL calls the usable part a _leftmost prefix_. For example, an index on
`(col1, col2, col3)` can search on `(col1)`, `(col1, col2)`, or all three, and
not on `(col2)` alone[^mysql-multi].

```figure
name: composite-index-scan
alt:
  Eighteen entries of an index on seller, status, and day, listed in index
  order. Choosing which columns the query filters on shows the run of entries
  that must be read. A filter on the leading column gives a short run, and a
  filter that skips it reads the whole index.
index: "seller,status,day"
where: "any,any,any"
guide:
  - "**Each row** is one index entry. The list is sorted by the columns in the
    header, left to right. Changing the index order re-sorts it."
  - "**The boxed run** is what the database reads, and **▸** marks where its
    seek lands. Grey rows outside the box are never touched."
  - "**A filled square** marks an entry that matches the query. **An outlined
    square** marks one that was read and thrown away."
  - "Set `status = returned` alone: the box is the whole index. Add
    `seller = B` and it shrinks to three rows. Then add `day ≥ 21` and try each
    index order to find the one that reads nothing it does not return."
```

_Figure: A composite index is used from the left. A filter that skips the
leading column cannot narrow anything._

Five of the eighteen entries are returned orders: one for seller A, three for B,
and one for C. They sit in three separate places, so a filter on status alone
has no single run to read. Fix the seller to B, and the three entries are
neighbors. Add `day ≥ 21`, and the run shrinks to two, because within one seller
and status the entries are sorted by day.

Three consequences:

- **Equality columns first, then the range column.** Inside a range, entries are
  no longer sorted by the columns after it, so those columns can only filter.
- **The sort column can ride along.** A B-tree returns entries in index order,
  so a query whose `ORDER BY` matches the index needs no sort. With a `LIMIT`,
  it reads only the first rows and stops[^pg-ordering].
- **A prefix index is redundant.** With an index on `(a, b)`, a separate one on
  `(a)` is a second structure to write for searches the first already serves.
  SQLite's documentation advises dropping it[^sqlite-qp].

There is a modern exception. Some planners can _skip scan_, which means they
search the index once per distinct value of a leading column the query left out.
PostgreSQL 18 documents it, and says that its planner generally chooses it only
when that column has few distinct values[^pg-multicolumn].

### Covering indexes

If an index already contains every column a query needs, the database can answer
from the index and never fetch the row. Such an index is a _covering index_ for
that query[^sqlite-qp]. PostgreSQL calls the plan an _index-only scan_. It also
lets you keep columns that a query returns but never searches in the index, as
payload, with `INCLUDE (...)`[^pg-ios].

Covering removes the random row fetches. It costs a wider index, because the
payload duplicates table data. In PostgreSQL it also depends on the table being
quiet, because index entries do not record which row versions are visible. So
the scan skips the heap only for pages marked all-visible, and it fetches
recently modified rows anyway[^pg-ios].

### Selectivity

_Selectivity_ is the share of rows a condition keeps. An index that does not
cover the query is worth using only when that share is small, because of the
random fetches.

The query planner uses an index only when it estimates that to be cheaper than a
sequential scan[^pg-intro]. PostgreSQL's default estimate prices a randomly
fetched page at 4.0 and a sequentially fetched one at 1.0[^pg-cost]. The script
behind this entry applies those weights to 1,000,000 rows stored 50 to a page
(20,000 pages). It scatters the matching rows at random.

| Rows matched | Table pages fetched through the index | Cost through the index | Cost of a full scan | Cost if the index covers the query |
| ------------ | ------------------------------------- | ---------------------- | ------------------- | ---------------------------------- |
| 117 (0.01%)  | 115                                   | 473                    | 20,000              | 13                                 |
| 5,047 (0.5%) | 4,469                                 | 17,898                 | 20,000              | 22                                 |
| 10,109 (1%)  | 7,987                                 | 31,980                 | 20,000              | 32                                 |
| 50,174 (5%)  | 18,455                                | 73,930                 | 20,000              | 110                                |

At 1%, the matching rows are scattered over 7,987 pages. At 4.0 each, those
pages alone cost 31,948, while the full scan reads all 20,000 pages at 1.0 each.
In this model the index stops paying between 0.5% and 1% of the table. At 5% it
touches 92% of the table's pages, one at a time. The last column shows why
covering matters: with no row fetches, the same index stays cheap at any share.

The model is crude. It counts only page fetches, and the price of 4.0 already
assumes that most random reads hit the cache[^pg-cost]. Real engines soften the
worst of it. For example, PostgreSQL's bitmap scans visit matching pages in
physical order, which helps only so far[^pg-ios]. The shape holds. A column with
few distinct values, such as a status flag, is rarely worth an index of its own.
MySQL's planner also prefers a table scan when a key matches too large a part of
the table[^mysql-tablescan].

### LSM trees

A B-tree updates pages in place, so inserts with scattered keys become random
page writes[^lsm-survey]. The
[log-structured merge-tree](../data-and-storage/storage-engines.md#writing-in-order)
(LSM tree) targets tables with a high rate of inserts. It defers and batches
index changes, and then moves them from memory to disk in bulk, the way a merge
sort works[^lsm]. Most systems today use this shape:

1. The database appends a write to a
   [commit log](./transactions.md#durability-and-the-log) for durability. Then
   it inserts the write into a sorted in-memory buffer, the
   _memtable_[^bigtable].
2. When the memtable reaches a size threshold, the database freezes it and
   writes it out as an _SSTable_. That is an immutable file of key-value pairs
   sorted by key[^bigtable].
3. A read consults a merged view of the memtable and the SSTables, because the
   newest value for a key may be in any of them. A
   [Bloom filter](../data-and-storage/probabilistic-data-structures.md#bloom-filters)
   built for an SSTable lets a read skip that file when it cannot contain the
   key[^bigtable].
4. _Compaction_ merges SSTables in the background into fewer, larger ones. A
   delete is itself a write. It adds a
   [marker](../core-technologies/cassandra.md#deletes-and-tombstones) that hides
   older values until a compaction removes both[^bigtable].

```mermaid
flowchart TB
    accTitle: Write and read paths of an LSM tree
    accDescr: A write goes to the commit log and the in-memory memtable. A full memtable is flushed to level 0 as a sorted file, and compaction merges files down into larger levels. A read checks the memtable, then the levels from newest to oldest.
    W[Write] --> L[Commit log]
    W --> M[Memtable]
    M -- flush --> L0[Level 0 files]
    L0 -- compact --> L1[Level 1]
    L1 -- compact --> L2[Level 2]
    R[Read] -.-> M
    R -.-> L0
    R -.-> L1
    R -.-> L2
```

_Figure: Writes only ever append and flush. Compaction does the sorting work
later, and reads have several places to look._

Order 42 is written as `paid`, and a flush puts it in an SSTable. An hour later
it becomes `returned`. The new value goes into the memtable, and the old file
stays as it is. A read checks the memtable first, finds `returned`, and stops. A
read of an order that has not changed for a month may have to look in every
level. The old `paid` takes space until a compaction meets both versions and
keeps the newer one.

Three ratios describe what an LSM tree costs[^rocksdb-tuning]:

- [_Write amplification_](../data-and-storage/storage-engines.md#three-kinds-of-amplification):
  bytes written to storage per byte written to the database. Compaction rewrites
  the same data several times.
- _Read amplification_: disk reads per query. More files to check means more
  reads.
- _Space amplification_: bytes on disk per byte of live data. Overwritten and
  deleted entries take space until compaction removes them.

Compaction policy moves cost among the three. The database arranges files in
levels, each a fixed multiple larger than the one before. _Leveling_ keeps one
sorted run per level, which favors reads. _Tiering_ lets several runs pile up on
a level before merging them, which favors writes[^lsm-survey].

### Hash indexes

A hash index finds an entry by hashing the key. It answers equality lookups and
nothing else. PostgreSQL's keeps a 32-bit hash code and supports only
`=`[^pg-types]. MySQL's cannot serve a range, an `ORDER BY`, or a prefix of the
key[^mysql-btree-hash].

The idea also works as a whole storage engine. Bitcask appends every write to a
log file, and keeps an in-memory hash table from each key to the file position
of its latest value. A read is then one probe and at most one disk seek. The
price is that every key must fit in memory[^bitcask].

### Specialized indexes

Some questions are not about order or equality, so they have structures of their
own. These are pointers only.

- **Text search** uses an
  [inverted index](../core-technologies/elasticsearch.md#the-inverted-index-and-relevance):
  an entry for each word, listing where that word occurs.
  [PostgreSQL's GIN](../core-technologies/postgresql.md#index-types) is
  one[^pg-textsearch].
- **[Location](../data-and-storage/geospatial-indexing.md) and other
  multi-dimensional data** use structures built for more than one dimension.
  Examples are [R-trees](../data-and-storage/geospatial-indexing.md#r-trees) in
  InnoDB's spatial indexes[^mysql-physical] and GiST indexes in PostgreSQL. GiST
  covers two-dimensional geometric types and nearest-neighbor
  searches[^pg-types].

## Trade-offs

| Structure | Point lookup                                    | Range scan and ordering                    | Write path                                                | Reach for it when                        |
| --------- | ----------------------------------------------- | ------------------------------------------ | --------------------------------------------------------- | ---------------------------------------- |
| B-tree    | One page per level[^comer]                      | Yes: seek, then walk the leaves[^comer]    | Updates pages in place, random writes[^lsm-survey]        | Reads dominate or are mixed: the default |
| LSM tree  | Memtable, then files, newest first[^lsm-survey] | Yes, by merging every component[^bigtable] | Appends and flushes, compaction rewrites later[^bigtable] | Inserts outnumber reads                  |
| Hash      | One probe[^bitcask]                             | No[^mysql-btree-hash]                      | Append, then update the table[^bitcask]                   | Exact-key lookups only                   |

The LSM tree's authors were direct about the bargain. Some lookups lose I/O
efficiency, so the structure fits best where inserts are more common than the
finds that retrieve them[^lsm].

**What every index costs.**

- **Writes.** The database keeps each index in step with the table, which adds
  work to every insert, update, and delete. That is why PostgreSQL's
  documentation advises removing indexes that queries seldom use[^pg-intro].
  PostgreSQL can skip index maintenance for an update that changes no indexed
  column and fits on the same page. So indexing a column that changes often
  takes that shortcut away[^pg-hot].
- **Storage.** An index repeats the columns it holds. In InnoDB every secondary
  entry also repeats the primary key, so a long primary key inflates every index
  on the table[^mysql-clustered].

**One composite index or several single-column ones.** A planner can combine
separate indexes by intersecting bitmaps of their matches, so two single-column
indexes can serve a query on both columns. A composite index serves the query it
was built for best. Separate indexes are more flexible when the mix of queries
varies[^pg-bitmap].

**Synchronous or asynchronous.** A relational database updates its indexes as
part of the write to the table[^pg-intro]. A distributed store may not. DynamoDB
updates
[global secondary indexes](../core-technologies/dynamodb.md#secondary-indexes)
asynchronously, so a read through one can briefly miss a write the table already
has[^dynamodb-gsi]. For what that staleness means for callers, see
[CAP and Consistency](./cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).

> [!IMPORTANT]
> An index is a bet that reads of one shape outnumber writes to the table. Name
> the query before you name the index.

## Failure modes

- **The query cannot use the index.** Suppose the index is on `email` and the
  query filters on `lower(email)`. The index is sorted by a value the query
  never mentions, so you need to build it on the expression instead[^pg-expr].
  The same happens with a `LIKE` pattern that starts with a
  wildcard[^mysql-btree-hash], and with a filter that skips the leading column
  of a composite index[^mysql-multi].
- **The planner declines the index.** The condition matches too much of the
  table, or stale statistics say it does[^mysql-tablescan]. Refreshing
  statistics is the first thing to try[^pg-intro].
- **Too many indexes.** Each one looked reasonable alone. Together they multiply
  the work of every write, and the ones no query uses cost as much as the ones
  that matter[^pg-intro].
- **Random keys in a clustered index.** A
  [random primary key](../data-and-storage/unique-id-generation.md#sortable-or-random)
  sends each insert to an arbitrary leaf, so pages split all over the tree.
  InnoDB's pages end up about 15/16 full when keys arrive in order, and between
  half and 15/16 full when they arrive at random[^mysql-physical].
- **An index build that stops writes.** By default PostgreSQL blocks inserts,
  updates, and deletes on a table while it builds an index on it. Most other
  failures here make a service slower, but this one stops its writes. A
  concurrent build avoids that, with caveats of its own[^pg-intro].
- **Compaction falls behind.** In an LSM tree, flushed files accumulate faster
  than they are merged. Reads must merge more and more files[^bigtable], and
  write amplification can make disk throughput the limit on
  ingest[^rocksdb-tuning].

## In practice

- **PostgreSQL** creates a B-tree unless you tell it otherwise[^pg-types]. It
  keeps rows in a heap, and every index is secondary to that heap[^pg-ios].
- **MySQL's InnoDB** stores each table as a B-tree clustered on the primary key,
  with secondary indexes that point to it by primary key
  value[^mysql-clustered][^mysql-physical].
- **Bigtable** stores each tablet as a memtable and a set of SSTables merged by
  compactions. The tablets on one server share a commit log[^bigtable].
- **DynamoDB** lets a global secondary index copy chosen attributes from the
  table, which is called a _projection_. A query on the index can read only
  those projected attributes, so it is the covering idea made
  mandatory[^dynamodb-gsi].

## Worked example

**The situation.** A marketplace keeps one `orders` table. Its seller dashboard
runs this on every page load, plus the same query without the status filter
(Query B):

```sql
-- Query A: the seller's 20 most recent returned orders
SELECT id, created_at, total_cents FROM orders
WHERE seller_id = $1 AND status = 'returned'
ORDER BY created_at DESC LIMIT 20;
```

The givens are inputs to the exercise, not measurements of a real system:

- 1,000,000 orders stored 50 to a page.
- 20,000 sellers.
- 5% of orders returned, spread evenly over time.

Sellers are uneven. In the generated data set the largest has 7,313 orders and
the median has 36. Dashboard loads far outnumber new orders. The job is to make
both queries cheap for every seller and to know what that costs. The counts come
from `scripts/experiments/database-indexing.ts`, which builds this table and
counts what each plan reads.

**Step 1 — Rule out the low-selectivity index.** With no index, each load reads
1,000,000 rows. `status` is in the `WHERE` clause, so an index on `(status)` is
tempting. It finds 50,119 returned orders across all sellers. Fetching them
touches 18,502 of the table's 20,000 pages, one at a time. That is more work
than the scan you wanted to avoid, as in the 5% row of the
[selectivity](#selectivity) table.

**Step 2 — Lead with the selective equality column.** An index on `(seller_id)`
narrows Query A to one seller's orders: 36 entries for the median seller and
7,313 for the largest. A row fetch follows each entry, to check the status and
read the date. That is fine for most sellers, but it is a table scan in
miniature for the ones who matter most.

**Step 3 — Order the composite index for the query.** Query A has two equality
conditions and a sort, so the equalities go first and the sort column last:
`(seller_id, status, created_at)`. The database seeks to the end of the run for
this seller and status, and reads 20 entries backward.

The other order, `(seller_id, created_at, status)`, walks the seller's entries
from the newest. It checks each one's status until it has 20 hits, which is 469
entries for the largest seller. The figure shows the same effect with a date
range in place of the sort. Once the database reads entries in date order, it
can only check the status and cannot seek on it.

```figure
name: composite-index-scan
alt:
  The same eighteen index entries, sorted as seller, day, status. The query is
  fixed on seller B, status returned, and day 21 or later. Four entries are read
  and two match. Switching the index to seller, status, day reads only the two
  matches.
index: "seller,day,status"
where: "eq,eq,ge"
guide:
  - "**The boxed run** is what the database reads for this query. **▸** marks
    where the seek lands."
  - "**A filled square** is an entry the query returns. **An outlined square**
    was read and thrown away."
  - "The figure opens on the wrong order: four entries read for two results.
    Switch the index to `(seller, status, day)` and the waste disappears. Then
    try `(day, seller, status)` to see what leading with the range column
    costs."
```

_Figure: With the range column in the middle, the status filter can no longer
narrow the scan, so equality columns go first._

| Index, for Query A                                          | Entries read, largest seller | Rows fetched, largest seller | Entries read, median seller |
| ----------------------------------------------------------- | ---------------------------- | ---------------------------- | --------------------------- |
| None (full scan)                                            | 1,000,000 rows               | —                            | 1,000,000 rows              |
| `(status)`                                                  | 50,119                       | 50,119                       | 50,119                      |
| `(seller_id)`                                               | 7,313                        | 7,313                        | 36                          |
| `(seller_id, created_at)`                                   | 469                          | 469                          | 36                          |
| `(seller_id, created_at, status)`                           | 469                          | 20                           | 36                          |
| `(seller_id, status, created_at)`                           | 20                           | 20                           | 2                           |
| `(seller_id, status, created_at) INCLUDE (id, total_cents)` | 20                           | 0                            | 2                           |

**Step 4 — Decide whether to cover.** Adding `id` and `total_cents` as payload
makes the index cover Query A, which then reads 20 entries with no row fetches.
The saving is at most 20 row fetches per load, a number that is already bounded
and likely cached. The price is a wider entry on every one of a million rows.
Leave it out until a measurement says the row fetches matter.

**Step 5 — Serve the second query, and price it.** Query B has no status filter.
On `(seller_id, status, created_at)` it can use only the `seller_id` prefix.
That means 7,313 entries for the largest seller, and then a sort, because within
one seller the entries are grouped by status before date. On
`(seller_id, created_at)` it reads 20.

That index could also serve Query A, at 469 entries for the largest seller.
However, the number depends on how many returns a seller has. It reaches all
7,313 for a seller that size with fewer than 20.

Keep both indexes, because reads dominate here. The price is that each new order
writes two more index entries. Every status change also moves an entry inside
the three-column index, which rules out PostgreSQL's cheap update path[^pg-hot].
At an assumed 32 bytes per entry, each index is 32 MB next to a table of 164 MB
(20,000 pages of 8,192 bytes). So the pair adds about 39% to the table's
footprint.

**Step 6 — Check the failure modes.** This plan can degrade quietly in two ways.

First, a later change may filter on `created_at::date = $2`. That puts a
function on the column, so the condition cannot seek[^pg-expr]. Write it as a
range on `created_at`.

Second, page 300 of Query B, written with `OFFSET 5980`, reads 6,000 entries to
return 20. Instead, order by `created_at` and then `id`, because two orders can
share a timestamp. Pass the last pair seen and ask for entries before it, and
every page becomes one seek and about 20 entries. [API Design](./api-design.md)
covers that as cursor pagination.

**What indexing did not solve.** A finance report, such as revenue per day
across all sellers, reads most of the table whatever indexes exist. That is a
job for a precomputed summary or a
[different store](../data-and-storage/oltp-vs-olap.md). And when `orders`
outgrows one machine, each index either lives inside one shard or becomes a
distributed structure of its own. That is the subject of
[Sharding](./sharding.md).

**The result.** Two composite indexes turn both dashboard queries from a
million-row scan into one seek and at most 20 entries for every seller. The
price is two extra index writes per order and about 39% more storage.

## In an interview

**Bring it up when** you name an access pattern other than a primary-key lookup,
such as "orders by seller, newest first" or "user by email". Bring it up also
when the interviewer asks how a query stays fast as the table grows.

**Say it in one breath:** "That query filters on seller and status and sorts by
time, so I'd add a composite B-tree index on seller, status, created-at —
equality columns first, then the sort column — which makes it one seek and a
twenty-entry scan instead of a table scan."

**Then name the cost you are accepting.** It is one more index to write on every
insert and on every update of those columns, plus its storage. If the store is
distributed, say whether the store updates the index synchronously or the index
can lag.

**Expect these follow-ups:**

- Why that column order? What would the query cost with the columns reversed?
- The index exists and the query is still slow. What do you check? (A function
  on the column, a skipped leading column, low selectivity, stale statistics.)
- This table takes tens of thousands of writes per second. Is a B-tree still the
  right structure? (The LSM bargain: cheaper writes, compaction, and more work
  per read.)
- How do you look up by a second key once the table is sharded by the first?
  (See [Sharding](./sharding.md).)

## Self-check

<details>
<summary>A table has a billion rows and its B-tree pages hold about 500 entries. Roughly how many page reads does a primary-key lookup need, and why is it not thirty?</summary>

About four. Each level multiplies the reach by the fan-out: 500, 250,000, 125
million, 62.5 billion. So four levels cover a billion keys. Thirty is what
halving costs. A binary search rules out half the keys per step, while a B-tree
page rules out all but one five-hundredth of them per read.

</details>

<details>
<summary>An index is on <code>(a, b, c)</code>. How much of it must be read for <code>b = 2</code>, <code>a = 1 AND c > 5</code>, and <code>a = 1 AND b > 2 AND c = 5</code>?</summary>

- `b = 2`: all of it, because every value of `a` can have its own `b = 2`
  entries.
- `a = 1 AND c > 5`: every entry with `a = 1`. The entries are not sorted by `c`
  until `b` is fixed, so the database checks `c > 5` on each entry.
- `a = 1 AND b > 2 AND c = 5`: the entries with `a = 1` and `b > 2`. Inside a
  range of `b` the entries are not sorted by `c`, so `c = 5` filters but does
  not narrow.

The exception is a planner that can skip-scan. It may read less in all three
cases, when the column it skips over has few distinct values.

</details>

<details>
<summary>A query filters on <code>status = 'active'</code>, there is an index on <code>status</code>, and the planner scans the table anyway. Why might it be right?</summary>

If most rows are active, the index would hand back most of the table one row at
a time. That order is unrelated to where the rows are stored. Each of those is a
random page fetch, and a sequential scan reads every page once for less. The
index helps only when the condition keeps a small share of the rows, or when the
index covers the query. A covering index holds every column the query reads, so
the database fetches no rows at all.

</details>

<details>
<summary>Why are writes cheap in an LSM tree, and where does the cost go?</summary>

A write only appends to a log and inserts into an in-memory buffer, so nothing
on disk is updated in place. The cost moves to two places. Compaction later
rewrites the data several times to keep it sorted and to drop dead entries
(write amplification). Reads may check the memtable and several files to find
the newest value (read amplification), which Bloom filters reduce for point
lookups.

</details>

## Related

- [Data Modeling](./data-modeling.md) — the schema and its access patterns
  decide which indexes are possible. This entry takes the model as given.
- [Sharding](./sharding.md) — what happens to an index when the table is split
  across nodes, and why the shard key behaves like a leading index column.
- [Numbers to Know](./numbers-to-know.md) — what a page read costs in memory, on
  SSD, and on disk, to turn this entry's page counts into time.
- [CAP and Consistency](./cap-and-consistency.md) — what a lagging secondary
  index means for a caller who just wrote.
- [API Design](./api-design.md) — cursor pagination, which is an index seek
  exposed through an API.
- [OLTP vs OLAP](../data-and-storage/oltp-vs-olap.md) — the column stores and
  zone maps that serve queries reading most of a table, where no index helps.
- [PostgreSQL](../core-technologies/postgresql.md) — one engine's heap, index
  types, and update path, which this entry samples.
- [Elasticsearch](../core-technologies/elasticsearch.md) — the inverted index
  that text search uses in place of a B-tree.
- [Search Autocomplete](../interview-problems/search-autocomplete.md) — when one
  index is enough for prefix search, and when answers must be computed ahead.

## Sources

[^comer]:
    Comer, Douglas. "The Ubiquitous B-Tree." ACM Computing Surveys 11(2), 1979.
    <https://doi.org/10.1145/356770.356776>

[^lsm]:
    O'Neil, Cheng, Gawlick, O'Neil. "The Log-Structured Merge-Tree (LSM-Tree)."
    Acta Informatica 33(4), 1996. <https://www.cs.umb.edu/~poneil/lsmtree.pdf>

[^bigtable]:
    Chang, Dean, Ghemawat, Hsieh, Wallach, Burrows, Chandra, Fikes, Gruber.
    "Bigtable: A Distributed Storage System for Structured Data." OSDI 2006.
    <https://static.googleusercontent.com/media/research.google.com/en//archive/bigtable-osdi06.pdf>

[^lsm-survey]:
    Luo, Carey. "LSM-based Storage Techniques: A Survey." 2018.
    <https://arxiv.org/abs/1812.07527>

[^bitcask]:
    Sheehy, Smith. "Bitcask: A Log-Structured Hash Table for Fast Key/Value
    Data." Basho Technologies, 2010. <https://riak.com/assets/bitcask-intro.pdf>

[^rocksdb-tuning]:
    RocksDB project. "RocksDB Tuning Guide." RocksDB Wiki.
    <https://github.com/meta/rocksdb/wiki/RocksDB-Tuning-Guide>

[^dynamodb-gsi]:
    Amazon Web Services. "Using Global Secondary Indexes in DynamoDB." Amazon
    DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html>

[^sqlite-qp]:
    SQLite. "Query Planning." SQLite Documentation.
    <https://www.sqlite.org/queryplanner.html>

[^pg-intro]:
    PostgreSQL Global Development Group. "Indexes: Introduction." PostgreSQL 18
    Documentation, §11.1.
    <https://www.postgresql.org/docs/18/indexes-intro.html>

[^pg-types]:
    PostgreSQL Global Development Group. "Index Types." PostgreSQL 18
    Documentation, §11.2.
    <https://www.postgresql.org/docs/18/indexes-types.html>

[^pg-multicolumn]:
    PostgreSQL Global Development Group. "Multicolumn Indexes." PostgreSQL 18
    Documentation, §11.3.
    <https://www.postgresql.org/docs/18/indexes-multicolumn.html>

[^pg-textsearch]:
    PostgreSQL Global Development Group. "Preferred Index Types for Text
    Search." PostgreSQL 18 Documentation, §12.9.
    <https://www.postgresql.org/docs/18/textsearch-indexes.html>

[^pg-ordering]:
    PostgreSQL Global Development Group. "Indexes and ORDER BY." PostgreSQL 18
    Documentation, §11.4.
    <https://www.postgresql.org/docs/18/indexes-ordering.html>

[^pg-bitmap]:
    PostgreSQL Global Development Group. "Combining Multiple Indexes."
    PostgreSQL 18 Documentation, §11.5.
    <https://www.postgresql.org/docs/18/indexes-bitmap-scans.html>

[^pg-expr]:
    PostgreSQL Global Development Group. "Indexes on Expressions." PostgreSQL 18
    Documentation, §11.7.
    <https://www.postgresql.org/docs/18/indexes-expressional.html>

[^pg-ios]:
    PostgreSQL Global Development Group. "Index-Only Scans and Covering
    Indexes." PostgreSQL 18 Documentation, §11.9.
    <https://www.postgresql.org/docs/18/indexes-index-only-scans.html>

[^pg-cost]:
    PostgreSQL Global Development Group. "Query Planning." PostgreSQL 18
    Documentation, §19.7.
    <https://www.postgresql.org/docs/18/runtime-config-query.html>

[^pg-page]:
    PostgreSQL Global Development Group. "Database Page Layout." PostgreSQL 18
    Documentation, §66.6.
    <https://www.postgresql.org/docs/18/storage-page-layout.html>

[^pg-hot]:
    PostgreSQL Global Development Group. "Heap-Only Tuples (HOT)." PostgreSQL 18
    Documentation, §66.7. <https://www.postgresql.org/docs/18/storage-hot.html>

[^mysql-clustered]:
    Oracle. "Clustered and Secondary Indexes." MySQL 8.4 Reference Manual,
    §17.6.2.1.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-index-types.html>

[^mysql-physical]:
    Oracle. "The Physical Structure of an InnoDB Index." MySQL 8.4 Reference
    Manual, §17.6.2.2.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-physical-structure.html>

[^mysql-multi]:
    Oracle. "Multiple-Column Indexes." MySQL 8.4 Reference Manual, §10.3.6.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/multiple-column-indexes.html>

[^mysql-btree-hash]:
    Oracle. "Comparison of B-Tree and Hash Indexes." MySQL 8.4 Reference Manual,
    §10.3.9.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/index-btree-hash.html>

[^mysql-tablescan]:
    Oracle. "Avoiding Full Table Scans." MySQL 8.4 Reference Manual, §10.2.1.23.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/table-scan-avoidance.html>
