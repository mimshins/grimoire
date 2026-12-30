---
title: Storage Engines
summary:
  The part of a database that puts data on disk, and why B-trees and LSM trees
  pay different prices for every write, read, and stored byte.
type: concept
status: reviewed
tags: [databases, indexing, performance, data-structures]
last-verified: 2026-12-30
aliases: [database internals, LSM tree, log-structured merge-tree]
terms:
  Buffer pool: "#pages-buffers-and-the-log"
  fsync: "#pages-buffers-and-the-log"
  Page split: "#updating-in-place"
  Torn page: "#updating-in-place"
  Memtable: "#writing-in-order"
  SSTable: "#writing-in-order"
  Compaction (LSM): "#compaction"
  Leveled compaction: "#compaction"
  Tiered compaction: "#compaction"
  Write amplification: "#three-kinds-of-amplification"
  Read amplification: "#three-kinds-of-amplification"
  Space amplification: "#three-kinds-of-amplification"
  Checkpoint (database): "#crash-recovery"
requires:
  - ../core-concepts/database-indexing.md
---

# Storage Engines

## TL;DR

- A _storage engine_ is the part of a database that lays data out on disk. It
  writes a log first, so that a crash loses no committed change.
- A **B-tree** engine keeps sorted pages and changes them where they are. A
  small change still writes a whole page.
- An **LSM tree** collects writes in memory, writes them out as sorted files,
  and merges the files later. Writes are cheap at first and paid for again
  during merging.
- **Leveled** merging keeps space and reads low. **Tiered** merging keeps writes
  low. A conjecture says that no design can have the lowest value of all three
  costs at once.
- The LSM bargain holds only while merging keeps up. When it falls behind, the
  engine slows or stops your writes.

## Why it matters

Suppose a service changes a 100-byte row. A disk is written in blocks, and a
database reads and writes its files in fixed-size _pages_, which are 8 kB in
PostgreSQL[^pg-rel]. So the 100 bytes may turn into 8,192 bytes on disk, or more
once you count the log. At a few writes per second nobody notices. At tens of
thousands, those pages can use up the disk's write bandwidth.

You could collect many changes and write them together, which is what an LSM
tree does. That saves writes now, but it leaves old versions on disk and more
places to look when you read. Every engine picks a point among these costs, so
knowing the mechanism tells you which workload a database will struggle with.
[Database Indexing](../core-concepts/database-indexing.md#the-b-tree) covers how
a B-tree finds a row. This page covers what happens when the row changes.

## How it works

### Pages, buffers, and the log

An engine does not change a page on disk directly. It reads the page into
memory, changes the copy, and writes it back later. The memory that holds these
copies is the _buffer pool_[^innodb-dw]. A changed page that is not yet on disk
is a _dirty page_.

Memory is lost in a crash, so the engine first appends a short description of
the change to a
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log). The
rule is that the log record reaches permanent storage before the changed page
reaches the data file. A commit then needs only the log to be flushed, because
recovery can redo the pages from it[^pg-wal]. One flush can also cover many
small transactions that commit together[^pg-wal].

"Reaches permanent storage" needs care. A normal file write only hands the bytes
to the operating system, which keeps them in its own cache and writes them when
it likes. The call that forces them to the device and waits is _fsync_. A
database that skips it, or misreads its result, can report success for data that
a power cut will erase.

PostgreSQL met the second problem in 2018[^fsync-wiki]. When an fsync failed, it
retried. On many Linux file systems the failed pages had already been marked
clean, so the retry found nothing to write and reported success. PostgreSQL then
discarded log that it still needed, and data was lost[^rebello]. Developers
changed it to stop on a failed fsync and rebuild from the log
instead[^fsync-wiki]. A 2020 study injected failures into ext4, XFS, and Btrfs
and found that all three marked pages clean. It also found that none of the five
applications it tested handled every case[^rebello]. Do not assume that retrying
a failed flush is safe.

### Updating in place

A B-tree engine stores sorted keys in pages, and an update changes the page that
holds the key. One update of one row goes like this:

1. Walk from the root page to the leaf page, reading any page that is not in the
   buffer pool.
2. Append a log record that describes the change.
3. Change the leaf page in the buffer pool, which makes it dirty.
4. Flush the log, and tell the client the commit succeeded.
5. Later, write the whole dirty page back to its place in the data file.

Step 5 is why the engine is said to update _in place_. Ten changes to one page
before it is written cost one page write. Ten changes to ten different pages
cost ten.

```mermaid
sequenceDiagram
    accTitle: One update in a B-tree engine
    accDescr: The client sends an update. The engine reads the leaf page, appends a log record, changes the page in memory, flushes the log, answers, and writes the page to the data file later.
    participant C as Client
    participant E as Engine
    participant L as Log
    participant D as Data file
    C->>E: update one row
    E->>D: read leaf page (if not cached)
    E->>L: append record, then fsync
    E-->>C: committed
    Note over E: page is dirty in memory
    E->>D: later, write whole page
```

_Figure: The client waits for the small log write. The large page write happens
later, and one page write can carry many changes._

Look at the gap between `committed` and the last arrow. If the engine crashes
there, the data file still holds the old row, and recovery redoes the change
from the log. If it crashes before the fsync finishes, the change may be lost.
But nobody was told that it was committed.

A full page has no room for a new key, so the engine does a _page split_. It
moves about half of the entries to a new page and adds a pointer to that page in
the parent. So one insert can dirty three pages or more. Keys that
[arrive in random order](./unique-id-generation.md#sortable-or-random) split
pages all over the tree and leave many of them partly empty.

Writing a page in place has one more hazard. A disk writes in sectors, often 512
bytes, and a page spans many of them. A power cut in the middle can leave a page
that is half old and half new, which is a _torn page_[^pg-rel]. A log record
that says "change bytes 40 to 140" cannot repair it, because it assumes a sound
page to apply to. Two answers are common:

- **PostgreSQL** writes the entire page into the log the first time it changes
  the page after a checkpoint (explained in
  [Crash recovery](#crash-recovery))[^pg-ckpt]. Recovery restores that image and
  replays later records on top. The setting, `full_page_writes`, is on by
  default[^pg-ckpt].
- **InnoDB**, MySQL's engine, by default writes each page to a separate
  _doublewrite buffer_ first and then to its place. If the second write tears,
  the first copy is sound. The page is written twice. MySQL says this does not
  take twice the I/O operations, because the first copies go out in one large
  sequential write[^innodb-dw].

### Writing in order

The _log-structured merge-tree_, or LSM tree, avoids writing pages back to where
they were. O'Neil and colleagues described it in 1996, for indexes that take
inserts more often than lookups[^lsm]. Their design holds new entries in memory
and moves them to disk in large batches. It merges them as it goes, much like a
merge sort[^lsm].

One update in a current LSM engine goes like this:

1. Append the change to a log, the same protection as before.
2. Put the key and new value into the _memtable_, a sorted table in memory.
3. Flush the log and answer the client. No data page was read.
4. When the memtable is full, write it out as one sorted file, an _SSTable_
   (sorted string table), and start a new memtable.

The flush in step 3 is a setting, and some engines skip it. By default RocksDB
answers once the operating system has the log record. So a crash of the machine
can lose the last few updates[^rocksdb-ops]. The rest of this page assumes that
the flush is on.

An SSTable is never changed after it is written[^survey]. So an update does not
find the old value. Device 42 is `idle` in a file from yesterday, and now it
reports `busy`. The engine puts `busy` in the memtable, and `idle` stays on disk
until a later merge drops it. A delete works the same way, by writing a marker
called a
[tombstone](../core-technologies/cassandra.md#deletes-and-tombstones)[^survey].
A torn file is also less of a problem here, because nothing overwrites good
data. After a crash the engine throws away an unfinished file and makes it
again. A flush starts over from the log, and a merge from its input files.

A read checks the memtable and then the files, from newest to oldest, and stops
at the first version it finds. For device 42 that is `busy`, and the read never
reaches the older `idle`. Each file usually has a
[Bloom filter](./probabilistic-data-structures.md#bloom-filters), a small
summary in memory that can say "this key is surely not here". It saves most of
the useless file reads for single-key lookups. It cannot help a plain range
scan, which has to look in every file that overlaps the range[^survey][^cidr].
The scan also reads and discards the old versions and tombstones in that range.
So a range full of deleted keys stays slow to scan until compaction removes
them. RocksDB's authors added filters on key prefixes, which help scans that
stay inside one prefix[^cidr].

```mermaid
flowchart TD
    accTitle: Write path of an LSM tree
    accDescr: A write goes to the log and the memtable. A full memtable is flushed as a sorted file to level 0, and compaction merges files into larger levels.
    W[write] --> L[log on disk]
    W --> M[memtable in memory]
    M -->|full: flush| A[level 0: new files]
    A -->|compaction| B[level 1]
    B -->|compaction| C[level 2, about 10x]
```

_Figure: The flush and each compaction write the same data again. That is where
an LSM tree pays for its cheap first write._

### Compaction

Files pile up, so reads slow down and old versions waste space. _Compaction_ is
the background job that merges sorted files into fewer, newer ones, keeping only
the latest version of each key. Merging sorted files is a single pass from start
to end, so it uses large sequential reads and writes[^lsm]. A tombstone can be
dropped only when no older file can still hold its key. If a merge dropped the
tombstone of device 42 too early, the next read would find `idle` in the older
file. The deleted device would be back.

Files are organized into _levels_, each about _T_ times larger than the one
before. _T_ is the _size ratio_, often 10[^cidr]. A _sorted run_ is one or more
files that together hold each key at most once. The main choice is how many runs
a level may hold[^survey][^rocksdb-comp].

- **Leveled compaction** keeps one run per level. The engine merges each new
  batch into that run. So it rewrites old data many times before the level fills
  up and moves down.
- **Tiered compaction** lets a level collect up to about _T_ runs, then merges
  them into one run on the next level. Existing data on that next level is left
  alone, so each byte is written about once per level.

Let ten batches with overlapping keys reach one level, with _T_ = 10. Leveled
compaction merges each into the run, so it writes the first batch up to ten
times, and a read checks one run. Tiered compaction sets each beside the others,
so it writes the first batch to this level once. Until the tenth batch starts
the merge, a read may have to check nine runs.

Real engines mix the two. RocksDB's default, called level compaction, is tiered
in its first level and leveled below. Its "universal" compaction is the tiered
one[^rocksdb-comp].

### Three kinds of amplification

Three ratios compare engines. Each is 1 in a perfect world.

| Ratio                 | Meaning                                    |
| --------------------- | ------------------------------------------ |
| _Write amplification_ | Disk bytes written per byte the app writes |
| _Read amplification_  | Disk reads (or runs checked) per lookup    |
| _Space amplification_ | Bytes held on disk per byte of live data   |

You can estimate them for an LSM tree from two numbers, the size ratio _T_ and
the number of levels _L_. With a memtable of 64 MB, 64 GB of data, and _T_ = 10,
the data is 1,000 memtables. Three levels of growth by ten cover it, so _L_ = 3.

**Write.** Every byte goes to the log once and to a flushed file once. With
leveled compaction, merging a batch into a level also rewrites the overlapping
data there, which can be about _T_ times the batch[^rocksdb-comp]. So each level
costs up to about _T_[^survey]:

$$
W_{leveled} \approx 1 + 1 + L \cdot T = 1 + 1 + 3 \cdot 10 = 32
$$

With tiered compaction, each level costs about one write[^survey]:

$$
W_{tiered} \approx 1 + 1 + L = 5
$$

The leveled figure is a high estimate, because it takes the worst overlap at
every level. It also ignores compression, repeated updates to the same key, and
keys that arrive in order, which all lower it.

**Read.** Leveled compaction leaves about one run per level to check, so 3 here.
Tiered can leave about 9 runs per level, so up to 27. If each Bloom filter gives
a false "maybe" 1% of the time, a lookup wastes about 0.03 file reads under
leveled and 0.27 under tiered. Filters shrink the difference for single keys,
but not for range scans[^survey].

**Space.** Under leveled compaction, the last level holds most of the data. The
levels above add at most about 1/10 + 1/100 of its size. The total is then
roughly 1.11 times the live size, if the last level is full to its
target[^cidr]. Under tiered compaction, the runs on the last level can all
contain the same keys, so the worst case grows to about _T_[^survey]. A large
merge also keeps its input and its output on disk at once, so disk use jumps for
a while[^rocksdb-comp].

The _RUM conjecture_ names the general pattern. Athanassoulis and colleagues
proposed it in 2016[^rum]. It concerns read, update, and memory (or space)
overhead. If a design caps two of them, the third cannot fall below a certain
floor. It is a conjecture and not a theorem, but it is a good habit of mind.
When a design claims to improve one cost, ask which cost went up.

```figure
name: lsm-bytes
alt:
  An LSM tree with a memtable and three levels beside a B-tree of leaf pages.
  Inserting keys shows memtable flushes and merges, and a table counts entries
  written and entries held on disk for both.
guide:
  - "**Counted in entries** stands for bytes: each row has the same size. Both
    designs count one log write per insert. Keys still in the memtable are not
    in a data file yet. The B-tree's held row counts whole pages, empty slots
    included."
  - "**LSM tree:** the memtable holds 4 entries. Each box in a level is one
    sorted run, with its number of keys and key range."
  - "**B-tree:** each box is a leaf page that holds up to 8 entries. An insert
    writes the whole page back, and a split writes two."
  - "**This is a toy.** It has 4-entry memtables, levels that grow by 3, no
    parent pages, and no buffer pool that combines page writes."
  - "Try this: choose **tiered** and **12 keys again and again**, then insert 96.
    The tree holds far more entries than there are keys. Switch to **leveled**
    and compare both the space row and the written row."
```

_Figure: The policy moves cost between writing and storing. Old versions stay on
disk until a merge reaches them._

After 96 inserts of the same 12 keys, tiered holds 48 entries, four versions of
every key, and it wrote 312. Leveled holds only the 12 live entries, but it
wrote 372. With 96 new keys there is nothing old to drop, so both hold 96.
Leveled then wrote 672 entries and tiered 360.

### Crash recovery

After a crash, the engine replays the log to redo changes that had not reached
the data files. Replaying from the first day would take forever. So the engine
makes a _checkpoint_ from time to time. It flushes all dirty pages and records
in the log that every change made before the checkpoint began is in the data
files. Recovery replays from that starting point, and older log can be
removed[^pg-ckpt].

A checkpoint trades recovery time for write traffic. Frequent checkpoints leave
less log to replay. They also flush pages more often and, in PostgreSQL, make
more first-changes-after-a-checkpoint, each of which logs a full page. So a
shorter interval increases the log volume[^pg-ckpt].

An LSM engine replays its log to rebuild the memtables that the crash
erased[^survey]. Once a memtable is safely in an SSTable, that part of the log
is no longer needed. So frequent flushes keep the replay short.

## Trade-offs

| Question                  | B-tree (in place)            | LSM, leveled                        | LSM, tiered                  |
| ------------------------- | ---------------------------- | ----------------------------------- | ---------------------------- |
| Cost of one random update | A log record, later a page   | A log record, then repeated merge   | Same, with fewer merges      |
| Point lookup              | One path down the tree       | Filters, then about one run         | Filters, more runs           |
| Range scan                | Walk neighboring leaf pages  | Merge one iterator per run          | Merge many iterators         |
| Extra space               | Partly empty pages           | About 10% if the last level is full | Up to several copies         |
| Background work           | Page flushes and checkpoints | Compaction that must keep up        | Compaction that must keep up |

Prefer a B-tree when reads and range scans dominate, or when updates keep
hitting the same pages. Consider an LSM tree when random writes are more than
page rewrites can afford, or when stored size decides the cost. Test either
choice with your own keys.

A B-tree is not automatically tight on space. In production databases at
Facebook, B-tree pages were only one half to two thirds full, a space
amplification above 1.5[^cidr]. The same authors reported that their LSM engine
used less than half the storage of InnoDB on their benchmarks and data[^cidr].
That is a result from the team that built the engine, on its own workloads.

## Failure modes

- **Compaction falls behind.** Writes arrive faster than merges finish, so runs
  accumulate. Reads slow down, and space grows. RocksDB then slows or stops
  writes on purpose. The triggers are too many memtables awaiting a flush,
  level-0 files, or bytes awaiting compaction[^rocksdb-stall]. From outside this
  looks like sudden write latency. Watch the backlog, and leave spare disk
  bandwidth.
- **A storage stack that lies.** A disk with a volatile write cache can report a
  flush done before the data is safe[^pg-rel]. Nothing shows until a power cut,
  and then committed data can be gone. No engine can repair that, so test your
  hardware and keep [replicas](../core-concepts/replication.md) and
  [backups](../reliability/backups.md).

## In practice

As of December 2026:

- **InnoDB** (MySQL 9.7) is a B-tree engine[^cidr] that protects against torn
  pages with the doublewrite buffer[^innodb-dw].
- **[PostgreSQL](../core-technologies/postgresql.md) 19** keeps table rows in a
  _heap_, a file of pages that is separate from its B-tree indexes[^pg-ckpt]. An
  update writes a new version of the row and leaves the old one for later
  cleanup, such as by _vacuum_. New index entries may be needed too. A
  _heap-only tuple_ update avoids them when no indexed column changes (summary
  indexes aside) and the old page has room[^pg-hot]. The
  [old versions](../core-concepts/transactions.md#how-isolation-is-enforced) let
  readers work while writes continue, at the price of space to reclaim.
- **RocksDB** is an embedded LSM key-value library[^cidr]. Its level and
  universal compaction styles cover the leveled and tiered ends[^rocksdb-comp].
- **WiredTiger**, from MongoDB, is a B-tree that never overwrites a block. A
  changed page is written to a new place in the file, which protects the old
  copy during a crash[^wt]. So "B-tree" does not always mean "writes in place".

## Worked example

**The situation.** A device-status table holds 64 GB of live rows. Each update
changes a 100-byte row chosen at random. Today there are 5,000 updates per
second, and a launch will bring 25,000. The disk can sustain 200 MB/s of writes.
These are givens of the exercise. Your job is to pick an engine design that
survives the launch.

**Step 1 — Estimate the B-tree.** Assume 8 kB pages that are two thirds full.
The table then spans about 11.7 million pages. Assume dirty pages are written
only at checkpoints, every 300 seconds, and that memory can hold them until
then. At 5,000 updates per second that is 1.5 million updates per interval.
Random updates rarely share a page, so they dirty about 1.41 million pages, or
0.94 pages per update. Each dirty page is written twice, once as a protective
copy (a full-page image or a doublewrite) and once in place. Per update that
costs 100 + 0.94 × 2 × 8,192 bytes, about 155 times the change, or 77 MB/s. This
is on the high side for PostgreSQL, which leaves a page's free space out of the
logged image[^pg-image].

**Step 2 — Repeat at launch load.** At 25,000 per second there are 7.5 million
updates per interval, and they dirty 5.54 million pages, about 45 GB held in
memory. Sharing improves to 0.74 pages per update, but the total rises to about
305 MB/s. That is more than the disk can do.

**Step 3 — Estimate the LSM tree.** The application writes 25,000 × 100 bytes,
which is 2.5 MB/s. Leveled compaction multiplies that by up to 32, so 80 MB/s.
Tiered multiplies it by about 5, so 12.5 MB/s.

```chart
type: bar
title: Disk writes at 25,000 updates per second
subtitle: Estimates for the givens above. The disk sustains 200 MB/s
unit: "MB/s"
labels: ["B-tree", "LSM leveled", "LSM tiered"]
series:
  - name: Writes to disk
    values: [305, 80, 12.5]
source:
  Estimate, `scripts/experiments/storage-engines.ts`. The LSM values are
  worst-case overlap without compression.
```

_Figure: Random small updates are the B-tree's costly case. The LSM estimates
fit under the disk's limit with room to spare._

**Step 4 — Check space and reads.** The B-tree needs about 96 GB at two thirds
full. Leveled needs about 71 GB. Tiered could reach 640 GB in its worst case,
ten times the live data. A status lookup reads one key, so Bloom filters keep
the leveled cost near one file read.

**Step 5 — Choose, and check the failure.** Choose leveled compaction. It fits
in 80 MB/s, uses the least space, and serves lookups well. The other 120 MB/s is
the margin that lets compaction catch up after a burst. Alarm on the compaction
backlog and on stalls, because the plan fails without that headroom.

**Step 6 — Name what this did not solve.** The checkpoint interval drives the
B-tree figure. At 1,800 seconds the same estimate falls to about 107 MB/s, which
fits the disk. The price is a much longer recovery and about 94 GB of dirty
pages, nearly the whole table, in memory. In PostgreSQL you must also raise
`max_wal_size`, whose 1 GB default forces checkpoints far sooner[^pg-ckpt]. The
estimate also has no secondary indexes, and each one is more data to merge. And
it assumes uniform random keys. If most updates hit a small hot set, the buffer
pool and the memtable both absorb repeats, and the B-tree may be fine. Measure
with your own keys before you migrate.

**The result.** At launch load and a 300-second interval the B-tree estimate
exceeds the disk. Leveled LSM fits with margin without a very large memory, so
test a leveled LSM engine with real traffic first.

## In an interview

**Bring it up when** the design has a high write rate, a huge volume of data, or
someone asks why you chose a database. Examples are metrics, event logs, chat
messages, and device state.

**Say it in one breath:** "A B-tree updates pages in place, so random writes
cost a page each. An LSM tree batches them into sorted files and merges later,
which trades cheaper writes for compaction work and more places to read."

**Then name the cost you are accepting.** For an LSM tree, say that compaction
needs spare bandwidth and disk space, and that falling behind stalls writes.

**Expect these follow-ups:**

- What is on disk when you tell the client "done"? (The log record.)
- Why does a database write a page image into its log? (Torn pages.)
- Leveled or tiered for an insert-heavy log that is rarely read? Why?
- How does a read find a key in an LSM tree, and what do Bloom filters not help?
- Your writes suddenly stall. What do you look at?

## Self-check

<details>
<summary>Why is the log written before the data page, and not after?</summary>

A data page write can fail or tear part way. With the log already safe, recovery
can redo the change. It also lets a commit wait for one small sequential write
and leave the large page writes for later.

</details>

<details>
<summary>An LSM tree has a size ratio of 10 and 3 levels. Roughly what write amplification do leveled and tiered give, and why do they differ?</summary>

About 32 and 5, as upper estimates including the log and the flush. Leveled
merges each batch into the data already on a level, rewriting up to about ten
times the batch per level. Tiered stacks runs and merges them once per level.

</details>

<details>
<summary>Your fsync call returns an error. Why is calling it again dangerous?</summary>

The operating system may have dropped the failed pages from its dirty list. The
second call then succeeds without writing them. Stop and recover from the log.

</details>

## Related

- [Database Indexing](../core-concepts/database-indexing.md) — how a B-tree
  finds rows and which indexes to build on one.
- [Transactions](../core-concepts/transactions.md#durability-and-the-log) — what
  the write-ahead log promises to a commit.
- [Probabilistic Data Structures](./probabilistic-data-structures.md#bloom-filters)
  — how Bloom filters work and how to size them.
- [Cassandra](../core-technologies/cassandra.md) — an LSM store with its own
  compaction strategies and tombstone rules.
- [Unique ID Generation](./unique-id-generation.md#sortable-or-random) — why key
  order changes what inserts cost.
- [Design a Key-Value Store](../interview-problems/key-value-store.md) — an LSM
  engine under replication, where deletes must reach every copy.

## Sources

[^lsm]:
    O'Neil, Cheng, Gawlick, O'Neil. "The Log-Structured Merge-Tree (LSM-Tree)."
    Acta Informatica 33(4), 1996. <https://www.cs.umb.edu/~poneil/lsmtree.pdf>

[^survey]:
    Luo, Carey. "LSM-based Storage Techniques: A Survey." VLDB Journal, 2019.
    Preprint: <https://arxiv.org/abs/1812.07527>

[^cidr]:
    Dong, Callaghan, Galanis, Borthakur, Savor, Stumm. "Optimizing Space
    Amplification in RocksDB." CIDR 2017.
    <https://www.cidrdb.org/cidr2017/papers/p82-dong-cidr17.pdf>

[^rum]:
    Athanassoulis, Kester, Maas, Stoica, Idreos, Ailamaki, Callaghan. "Designing
    Access Methods: The RUM Conjecture." EDBT 2016.
    <https://openproceedings.org/2016/conf/edbt/paper-12.pdf>

[^pg-wal]:
    PostgreSQL Global Development Group. "Write-Ahead Logging (WAL)." PostgreSQL
    19 documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/19/wal-intro.html>

[^pg-ckpt]:
    PostgreSQL Global Development Group. "WAL Configuration." PostgreSQL 19
    documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/19/wal-configuration.html>

[^pg-rel]:
    PostgreSQL Global Development Group. "Reliability." PostgreSQL 19
    documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/19/wal-reliability.html>

[^pg-image]:
    PostgreSQL Global Development Group. "xlogrecord.h", comment on full-page
    images. PostgreSQL 19 source code. Accessed December 2026.
    <https://github.com/postgres/postgres/blob/REL_19_STABLE/src/include/access/xlogrecord.h>

[^fsync-wiki]:
    PostgreSQL wiki. "Fsync Errors." Last edited July 2023.
    <https://wiki.postgresql.org/wiki/Fsync_Errors>

[^pg-hot]:
    PostgreSQL Global Development Group. "Heap-Only Tuples (HOT)." PostgreSQL 19
    documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/19/storage-hot.html>

[^rebello]:
    Rebello, Patel, Alagappan, Arpaci-Dusseau, Arpaci-Dusseau. "Can Applications
    Recover from fsync Failures?" USENIX ATC 2020.
    <https://www.usenix.org/system/files/atc20-rebello.pdf>

[^innodb-dw]:
    Oracle. "Doublewrite Buffer." MySQL 9.7 Reference Manual. Accessed
    December 2026.
    <https://dev.mysql.com/doc/refman/9.7/en/innodb-doublewrite-buffer.html>

[^rocksdb-comp]:
    RocksDB. "Compaction." RocksDB wiki. Accessed December 2026.
    <https://github.com/meta/rocksdb/wiki/Compaction>

[^rocksdb-ops]:
    RocksDB. "Basic Operations." RocksDB wiki. Accessed December 2026.
    <https://github.com/meta/rocksdb/wiki/Basic-Operations>

[^rocksdb-stall]:
    RocksDB. "Write Stalls." RocksDB wiki. Accessed December 2026.
    <https://github.com/meta/rocksdb/wiki/Write-Stalls>

[^wt]:
    MongoDB. "Block Manager." WiredTiger Architecture Guide. Accessed
    December 2026. <https://source.wiredtiger.com/develop/arch-block.html>
