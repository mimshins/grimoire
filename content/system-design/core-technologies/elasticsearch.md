---
title: Elasticsearch
summary:
  A distributed search engine over JSON documents. Each shard turns text into
  terms in an inverted index, then ranks and aggregates matches in near real
  time.
type: technology
status: reviewed
tags: [search, indexing, databases, distributed-systems]
last-verified: 2026-12-30
covers: Elasticsearch 9.5
aliases: [full-text search engine]
terms:
  Elasticsearch mapping: "#documents-indexes-and-mappings"
  Analyzer: "#analysis"
  Inverted index: "#the-inverted-index-and-relevance"
  BM25: "#the-inverted-index-and-relevance"
  Near-real-time search: "#the-write-path"
  Refresh interval: "#the-write-path"
  Translog: "#the-write-path"
  Segment merge: "#the-write-path"
  Filter context: "#query-and-filter-context"
  Doc values: "#aggregations-and-doc-values"
  Mapping explosion: "#limits-and-failure-modes"
requires:
  - ../core-concepts/database-indexing.md
  - ../core-concepts/sharding.md
---

# Elasticsearch

## TL;DR

- Elasticsearch answers full-text queries and aggregations over JSON documents.
  It splits each index into shards, and each shard is an Apache Lucene index.
- Elasticsearch _analyzes_ text into terms when it indexes the text, and it
  analyzes the query the same way. Matching is a lookup in an inverted index,
  and ranking is BM25.
- A write becomes searchable at the next _refresh_, not when Elasticsearch
  acknowledges it. A refresh runs every second by default, which is the "near"
  in near real time.
- It is a search copy, not a system of record. It has no transactions, you
  cannot change a field's type in place, and the primary shard count is fixed at
  creation.
- Reach for it for ranked text search, filtering and faceting over many fields,
  and log analytics. Feed it from a primary store, and plan to rebuild it.

## What it is

A [database index](../core-concepts/database-indexing.md) finds rows by a value
or a range of values. A search box asks something else: which documents are
_about_ "waterproof trail shoes", best first? To answer, you need matching on
words, tolerance for "shoe" versus "shoes", and an order of relevance.

Elasticsearch is built for that question. It stores JSON documents in
indexes[^es-index] and builds an inverted index from the words of their
text[^es-fulltext]. It also divides each index into shards, each an Apache
Lucene index, and spreads them over the nodes of a cluster[^es-index]. Its
promise is ranked full-text queries, and aggregations, over documents that
became searchable within about a second of being stored[^es-nrt]. It sits beside
the
[system of record](../data-and-storage/polyglot-persistence.md#system-of-record-and-derived-data),
as a second, search-shaped copy of data whose truth lives elsewhere.

## How it works

### Documents, indexes, and mappings

A _document_ is a JSON object with a unique `_id`. An _index_ is the named
collection that stores the document and that you search it through[^es-index].
The word means a container here, not a B-tree. Each index has a _mapping_, which
gives the data type of every field and how Elasticsearch indexes that
field[^es-index].

Two types for strings decide most of a mapping. A `text` field is for full-text
search. A `keyword` field keeps the whole string as one exact value, for
filtering, sorting, and aggregating[^es-query-filter][^es-mapping]. You often
map one string as both[^es-mapping].

With _dynamic mapping_, Elasticsearch infers a type for every new field it
meets. Production indexes declare their fields in an _explicit mapping_
instead[^es-mapping]. You can add fields at any time, but you can rarely change
the mapping of an existing field, because that takes a reindex[^es-mapping].

### Analysis

A search matches _terms_, not the original text. An _analyzer_ is the pipeline
that produces the terms. It splits text into tokens and transforms each one,
with these steps among others[^es-fulltext]:

- lowercasing,
- removing _stop words_ (very common words such as "the"),
- and _stemming_ (cutting a word down to a root form).

The query text goes through the same analysis as the indexed text[^es-fulltext],
because a lookup for `Running` cannot find a document indexed under `run`.

```figure
name: analyzer-search
alt:
  Six short documents, the terms each is indexed under, the postings list of
  each query term, and the matches in rank order. Switching lowercasing,
  stop-word removal, or stemming changes which documents a query finds.
steps: lowercase
guide:
  - "**Each row** is a document. The line under it, after the arrow, lists the
    terms the analyzer produced from it, which are all a search can match. A
    term in brackets equals a query term."
  - "**A filled square** and a rank mark a matching document, with its score.
    Each query term is listed with its postings list: the documents that hold
    it."
  - "**The score is a simple stand-in for BM25.** Each matched term adds 1 ÷ the
    number of documents holding it, so a rarer term counts for more. Ties keep
    document order. The stemmer and the stop list are small fixed tables that
    know lowercase words only."
  - "Try the query _Running_ with only lowercase on: D2, _She runs every
    morning_, is missed. Switch on stemming and it matches. Then switch off
    _analyze the query the same way_. The index holds `run`, the query asks for
    `Running`, and nothing matches."
```

_Figure: A search matches terms, not text. Two words find each other only after
analysis turns them into the same term, in the document and in the query._

### The inverted index and relevance

The terms go into an _inverted index_, one of the
[specialized indexes](../core-concepts/database-indexing.md#specialized-indexes).
The index is a sorted dictionary of every unique term. For each term it keeps a
_postings list_ of the documents that contain the term. The list can carry
optional detail such as how often and at which positions[^es-fulltext]. A query
looks its term up in the dictionary and has the matching documents at once,
without reading the others[^es-doc-values].

Elasticsearch returns matches in order of a relevance score. The default scoring
algorithm is _BM25_. It is a variant of TF-IDF, computed from term frequency,
document frequency, and document length[^es-fulltext]. A match counts for more
when the term is frequent in this document and rare across the others. The score
also weighs this against how long the document is.

Go back to the figure and pick `running shoes`, with only lowercase on. The list
for `running` holds D1 and D5, and the list for `shoes` holds only D1. So D1
scores ½ + 1 = 1.5 and leads, and D5 scores 0.5. Now switch on stemming. D6,
_Shoe repair shop_, takes second place, because its `shoe` is now the same term.
Stemming finds more documents, and some of them are not what the person meant.

### Shards and the path of a search

An index is [sharded](../core-concepts/sharding.md): every document belongs to
exactly one _primary shard_[^es-index]. Elasticsearch picks it as
`hash(_routing) % number_of_shards`[^es-index-settings], where the routing value
is normally the document's id[^es-read-write].

Each primary has _replica shards_, one by default[^es-index-settings].
Primary-backup replication, the
[single-leader](../core-concepts/replication.md#single-leader-replication)
scheme, keeps them current. The primary executes a write, forwards it to the
in-sync replicas in parallel, and acknowledges once all of them
respond[^es-read-write].

The node that receives a search becomes the _coordinating node_ for that
request. It selects one copy, primary or replica, of every relevant shard, sends
the query to each, and combines the answers[^es-read-write]. This is a
[scatter-gather](../reliability/fan-out-and-fan-in.md#scatter-gather), and each
shard runs its part on a single thread[^es-size-shards]. A get by id needs just
one shard[^es-read-write].

### The write path

Inside a shard, a write passes through four stages.

```mermaid
flowchart TD
    accTitle: The write path inside one shard
    accDescr: An indexing request goes into an in-memory buffer and is appended to the translog. A refresh turns the buffer into a new searchable segment. A flush commits segments to disk and starts a new translog. Merges combine segments into fewer, larger ones.
    W[Indexing request] --> B[In-memory buffer]
    W --> T[Translog, fsynced]
    B -- refresh, every 1 s --> S[New segment, searchable]
    S -- flush, a Lucene commit --> C[Segments safe on disk]
    T -. replayed after a crash .-> B
    C -- merge --> M[Fewer, larger segments]
```

_Figure: The translog makes a write durable at once, and the refresh makes it
searchable a moment later._

1. **Buffer and translog.** The operation goes into Lucene's in-memory indexing
   buffer[^es-nrt] and into the shard's _translog_. By default, Elasticsearch
   [fsyncs](../data-and-storage/storage-engines.md#pages-buffers-and-the-log)
   the translog on the primary and on every replica before the client hears
   success[^es-translog]. The translog plays the part of a
   [write-ahead log](../core-concepts/transactions.md#durability-and-the-log).
2. **Refresh.** A _refresh_ writes the buffer out as a new _segment_ and opens
   it for search. This is cheap, because the segment goes into the filesystem
   cache without a commit. A refresh runs every second by default, on indexes
   searched in the last 30 seconds[^es-nrt]. Until then a search does not see
   the document, and that gap is why the search is called _near-real-time
   search_. An idle shard refreshes when the next search reaches
   it[^es-index-settings].
3. **Flush.** A _flush_ is a Lucene commit, which persists segments to disk, and
   the start of a new translog. After a crash, Elasticsearch replays from the
   translog the acknowledged operations that it did not commit
   yet[^es-translog].
4. **Merge.** Segments are immutable[^es-index], so a delete only marks a
   document. A _segment merge_ combines segments into fewer, larger ones, and
   only then do deleted documents leave the disk[^es-size-shards].

Hana corrects a listing at 10:00:00.3, and her request is acknowledged. A search
at 10:00:00.6 still shows the old title, and one after the refresh at 10:00:01
shows the new one. If the node crashes in between, the correction is not lost,
because it is in the translog.

### Query and filter context

A query clause runs in one of two contexts. In _query context_ it answers "how
well does this document match?" and contributes to the score. In _filter
context_ it answers only "does it match?". Elasticsearch computes no score
there, and it caches frequently used filters[^es-query-filter]. So the words the
user typed belong in query context. The conditions around them, such as
`status = published`, a date range, or a category, belong in a filter. To tell
them apart, ask whether one document can meet the condition better than another.
One title can match "trail shoes" better than another. But a pair either costs
less than 100 euros or it does not.

### Aggregations and doc values

An _aggregation_ summarizes the matching documents: a count per brand, an
average, a histogram by hour. It needs the opposite access pattern to search,
from a document to its values rather than from a term to its documents. _Doc
values_ serve that pattern. They are an on-disk,
[column-oriented](../data-and-storage/oltp-vs-olap.md#row-and-column-layouts)
copy of a field's values, built at index time for sorting and aggregating.
`text` fields have none by default[^es-doc-values], which is why you map a
string as both `text` and `keyword` when you search it and count it.
Elasticsearch also runs similarity search over
[dense vectors](../data-and-storage/vector-search.md)[^es-index]. That is
retrieval by distance, not by matching terms.

## What it is good at

- **Ranked full-text search.** Analysis makes word forms meet, the inverted
  index finds candidates without scanning, and BM25 orders them[^es-fulltext].
- **Filtering and faceting over many fields.** Elasticsearch indexes most fields
  by default[^es-doc-values] and caches filters[^es-query-filter]. Aggregations
  read doc values to count the matches per facet[^es-doc-values].
- **Log and event analytics.** For append-only, timestamped data, a _data
  stream_ rolls over to new backing indexes automatically[^es-index]. You remove
  old data by deleting whole indexes, which frees the space at
  once[^es-size-shards].

## Limits and failure modes

- **Not a system of record.** Nothing groups writes to several documents. Even a
  bulk request reports each operation separately, and some can fail while others
  succeed[^es-bulk]. If 3 operations of 500 fail and the indexer does not read
  the report, three listings stay missing or stale while every search succeeds.
  A search does not see an acknowledged write until the next refresh[^es-nrt]. A
  read can also see a write that an isolated primary never
  acknowledges[^es-read-write]. So the truth stays in a primary store, which
  feeds the index by
  [change data capture](../data-and-storage/change-data-capture.md) or a
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md).
- **A field's type cannot be changed in place.** A new type or analyzer for a
  mapped field means a new index and a reindex of every document[^es-mapping].
  Query through an _alias_, so the switch needs no client change[^es-index].
- **Fixed primaries, and oversharding.** The shard count is the divisor in the
  routing formula, so it cannot change after creation[^es-index-settings]. A
  different count means splitting or reindexing into a new
  index[^es-size-shards]. The classic mistake is too many small shards. Every
  shard costs memory and a search thread, so a thousand 50 MB shards are far
  more expensive to search than one 50 GB shard[^es-size-shards].
- **Deep pagination.** `from + size` may not exceed 10,000 by default, because a
  search takes heap and time in proportion to it. The best hits can all sit on
  one shard. So for hits 9,981 to 10,000, each of four shards offers its own top
  10,000. That is 40,000 candidates for a page of 20. The documented alternative
  is `search_after`[^es-index-settings], which continues from the last hit
  instead of counting from the top. This is
  [cursor pagination](../core-concepts/api-design.md#pagination).
- **Mapping explosion.** With dynamic mapping, documents that keep introducing
  new keys keep adding fields, and too many fields can cause out-of-memory
  errors[^es-mapping]. Every mapped field costs heap on every
  node[^es-size-shards]. By default an index stops at 1,000 fields, and a
  document that would add more gets an error[^es-mapping-limit].
- **Heavy aggregations.** A search with complex aggregations is real CPU
  work[^es-read-write] on one thread per shard. Searching many shards at once
  can exhaust a node's search
  [thread pool](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#sizing-a-pool)[^es-size-shards].

## Operating it

| Setting                     | Default                   | What it decides                                                              |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `index.number_of_shards`    | 1, and at most 1,024      | Primary shards. Set only at creation[^es-index-settings]                     |
| `index.number_of_replicas`  | 1                         | Copies of each primary. You can change it at any time[^es-index-settings]    |
| `index.refresh_interval`    | `1s`                      | How stale a search may be. `-1` stops periodic refreshes[^es-index-settings] |
| `index.translog.durability` | `request`                 | `async` fsyncs every 5 s instead, and can lose that window[^es-translog]     |
| Shard size (guidance)       | 10–50 GB, under 200M docs | Above it, slow searches and recoveries. Below it, overhead[^es-size-shards]  |

## Choosing it

**Reach for it when** people type words and expect the best matches first, with
filters and facet counts over many fields. It also fits when people explore logs
by time and text.

**Look elsewhere when** the need is one of these:

| Instead of it                                                             | When                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [PostgreSQL](./postgresql.md) full-text search                            | The data already lives there and search is one feature among many. It parses, stems, and drops stop words much as an analyzer does, with no second copy to sync. But ranking must read the stored vector of every matching row, which can be slow[^pg-textsearch]. |
| An analytical store ([OLTP vs OLAP](../data-and-storage/oltp-vs-olap.md)) | The questions are aggregates and joins over the whole history, and nobody searches text. Elasticsearch pays on every write for term indexes and relevance that such a workload never uses.                                                                         |
| An index in the primary database                                          | Lookups are by key or by an exact attribute. A [B-tree](../core-concepts/database-indexing.md#the-b-tree) answers them with no second system to feed.                                                                                                              |

## Worked example

**The situation.** A marketplace keeps 40 million listings in PostgreSQL and
wants a search box with category and price filters and a count per brand. A
sample index measures 3 KB per listing, a change reaches the indexer within 2
seconds, and the indexer writes 5,000 documents per second. These are givens of
the exercise, not measurements of a real system.

**Step 1 — Map the data.** Declare an explicit mapping and switch dynamic
mapping off[^es-size-shards], so seller-supplied attributes cannot grow it.
`title` is `text` with a stemming analyzer, `brand` and `category` are
`keyword`, and `price` is numeric. The listing id is the document `_id`.
Indexing an id again replaces the document[^es-bulk], so a replayed change is
harmless.

**Step 2 — Shape the query.** Use one `bool` query. A `match` on `title` goes in
its `must` clause, which is scored. A `term` on `category` and a `range` on
`price` go in its `filter` clause, which only narrows the
results[^es-query-filter]. A `terms` aggregation on `brand` returns the count
per brand with the same request.

**Step 3 — Size the shards.** The data is 40 million × 3 KB, or 120 GB of
primary data. At the 50 GB ceiling that needs at least three shards. Four shards
give 30 GB and 10 million documents each, inside both guidelines. They leave
room to grow to 4 × 50 = 200 GB, about 67 million listings. One replica doubles
it: 8 shard copies and 240 GB.

**Step 4 — Keep it in sync.** Changes reach the index from the database, through
a [Kafka](./kafka.md) topic, and never straight from the application.

```mermaid
flowchart TD
    accTitle: Feeding the search index from the system of record
    accDescr: The catalog service writes to PostgreSQL, and its changes are captured into a Kafka topic. An indexer reads the topic and bulk-writes to Elasticsearch through an alias, which the search API also reads. The alias points at the current index and can be switched to a rebuilt one.
    A[Catalog service] --> P[(PostgreSQL)]
    P -- captured changes --> K[Kafka topic]
    K --> I[Indexer]
    I -- bulk writes --> L[Alias: listings]
    S[Search API] --> L
    L --> V1[listings-v1]
    L -. after a rebuild .-> V2[listings-v2]
```

_Figure: The index is downstream of the database. Readers and writers reach it
through an alias, so you can rebuild it and swap it._

A price edit is searchable after at most 2 s of pipeline plus 1 s of refresh,
which is about 3 seconds. So checkout reads the price from PostgreSQL, and only
the result list trusts the index.

**Step 5 — Check the failures.** Results are 20 per page, so the 10,000 window
ends at page 500, where the search pays for 10,000 hits to show 20. Beyond that
page, the interface uses `search_after`. Also, changing the `title` analyzer
means a new index. At 5,000 documents per second, backfilling 40 million into
`listings-v2` takes 8,000 seconds, about 2.2 hours. The indexer then replays the
changes of those hours from the Kafka topic, and only then does the alias move.

**The result.** The design has four 30 GB primaries with one replica. It runs
about three seconds behind the database, and you can rebuild it in about two
hours. Elasticsearch did not solve everything. The index is still a copy that
can be stale, and the team has to run the pipeline and the rebuild.

## In an interview

**Name it when** the requirements say "search" (free text, ranked results,
filters with counts) or ad-hoc exploration of logs.

**Say it in one breath:** "The database stays the source of truth. I stream its
changes into Elasticsearch, which analyzes text into an inverted index per shard
and scatter-gathers queries. That gives ranked search, about a second behind."

**Then name the cost you are accepting:** you keep a second copy in sync. You
must also rebuild the index to change a mapping or the shard count.

**Expect these follow-ups:**

- How does a change in the database reach the index, and what if that fails?
- A user saves a listing and searches for it at once. What do they see?
- How many shards, and what happens when the data outgrows them?
- How do you serve page 5,000 of the results?

## Self-check

<details>
<summary>An indexing request is acknowledged, and a search 200 ms later does not find the document. Is anything broken?</summary>

No. The acknowledgement means the operation is in the translog and on the
in-sync replicas. Search reads segments, and the document enters a segment only
at the next refresh, which by default comes up to a second later.

</details>

<details>
<summary>A title was indexed with a stemming analyzer. Why does looking up the exact word <code>Running</code>, unanalyzed, find nothing?</summary>

The index holds the term `run`, not `Running`. Matching compares terms, so the
query has to go through the same analysis that the document went through.

</details>

<details>
<summary>An index with five primary shards is full. Why can you not simply add a sixth?</summary>

A document's shard is `hash(_routing) % number_of_shards`. If you change the
divisor, Elasticsearch would look for most documents on a shard that does not
hold them. So the count is fixed, and growing means splitting or reindexing into
a new index.

</details>

<details>
<summary>Why does <code>category = footwear</code> belong in filter context?</summary>

It is a yes-or-no condition, so it should narrow the results and leave their
order alone. In filter context Elasticsearch computes no score for it and can
cache the filter, so the ranking reflects only the words the user typed.

</details>

## Related

- [Sharding](../core-concepts/sharding.md) — the idea behind primary shards, and
  why resharding is the hard part.
- [Replication](../core-concepts/replication.md) — the single-leader scheme each
  shard's copies follow.
- [Change Data Capture](../data-and-storage/change-data-capture.md) — how you
  keep the index in step with the system of record.
- [PostgreSQL](./postgresql.md) — a system of record to feed it from, and the
  simpler choice when its own full-text search is enough.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — what a search
  across every shard costs, and how to bound it.
- [Design Search Autocomplete](../interview-problems/search-autocomplete.md) —
  the completion suggester weighed against a database index and precomputed
  lists.

## Sources

[^es-index]:
    Elastic. "Elasticsearch index fundamentals." Elastic Docs, 2026.
    <https://www.elastic.co/docs/manage-data/data-store/index-basics>

[^es-mapping]:
    Elastic. "Mapping in Elasticsearch." Elastic Docs, 2026.
    <https://www.elastic.co/docs/manage-data/data-store/mapping>

[^es-mapping-limit]:
    Elastic. "Mapping limit settings." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/index-settings/mapping-limit>

[^es-fulltext]:
    Elastic. "How full-text search works." Elastic Docs, 2026.
    <https://www.elastic.co/docs/solutions/search/full-text/how-full-text-works>

[^es-nrt]:
    Elastic. "Near real-time search." Elastic Docs, 2026.
    <https://www.elastic.co/docs/manage-data/data-store/near-real-time-search>

[^es-translog]:
    Elastic. "Translog settings." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/index-settings/translog>

[^es-index-settings]:
    Elastic. "General index settings." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/index-settings/index-modules>

[^es-read-write]:
    Elastic. "Reading and writing documents." Elastic Docs, 2026.
    <https://www.elastic.co/docs/deploy-manage/distributed-architecture/reading-and-writing-documents>

[^es-bulk]:
    Elastic. "Bulk index or delete documents." Elasticsearch API
    documentation, 2026.
    <https://www.elastic.co/docs/api/elasticsearch/operation/operation-bulk>

[^es-query-filter]:
    Elastic. "Query and filter context." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/query-languages/query-dsl/query-filter-context>

[^es-doc-values]:
    Elastic. "doc_values." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/doc-values>

[^es-size-shards]:
    Elastic. "Size your Elasticsearch shards." Elastic Docs, 2026.
    <https://www.elastic.co/docs/deploy-manage/production-guidance/optimize-performance/size-shards>

[^pg-textsearch]:
    PostgreSQL Global Development Group. "Controlling Text Search." PostgreSQL
    18 Documentation, §12.3.
    <https://www.postgresql.org/docs/18/textsearch-controls.html>
