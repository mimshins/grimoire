---
title: Elasticsearch
summary:
  A distributed search engine over JSON documents — text becomes terms in an
  inverted index per shard, and matches are ranked and aggregated in near real
  time.
type: technology
status: draft
tags: [search, indexing, databases, distributed-systems]
last-verified: 2026-11-19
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
  Each index is split into shards, and each shard is an Apache Lucene index.
- Text is _analyzed_ into terms when it is indexed, and the query is analyzed
  the same way. Matching is a lookup in an inverted index; ranking is BM25.
- A write becomes searchable at the next _refresh_ — one second by default — not
  when it is acknowledged. That is the "near" in near real time.
- It is a search copy, not a system of record: no transactions, no changing a
  field's mapping in place, and a primary shard count fixed at creation.
- Reach for it for ranked text search, filtering and faceting over many fields,
  and log analytics. Feed it from a primary store, and plan to rebuild it.

## What it is

A [database index](../core-concepts/database-indexing.md) finds rows by a value
or a range of values. A search box asks something else: which documents are
_about_ "waterproof trail shoes", best first? That takes matching on words,
tolerance for "shoe" versus "shoes", and an order of relevance.

Elasticsearch is built for that question. It stores JSON documents in
indexes[^es-index], builds an inverted index from the words of their
text[^es-fulltext], and divides each index into shards — each an Apache Lucene
index — spread over the nodes of a cluster[^es-index]. Its promise is ranked
full-text queries, and aggregations, over documents that became searchable
within about a second of being stored[^es-nrt]. It sits beside the
[system of record](../data-and-storage/polyglot-persistence.md#system-of-record-and-derived-data):
a second, search-shaped copy of data whose truth lives elsewhere.

## How it works

### Documents, indexes, and mappings

A _document_ is a JSON object with a unique `_id`. An _index_ is the named
collection it is stored in and searched through[^es-index] — the word means a
container here, not a B-tree. Each index has a _mapping_: the data type of every
field, and how that field is indexed[^es-index].

Two types for strings decide most of a mapping. A `text` field is for full-text
search; a `keyword` field keeps the whole string as one exact value, for
filtering, sorting, and aggregating[^es-query-filter]. One string is often
mapped as both[^es-mapping].

With _dynamic mapping_, Elasticsearch infers a type for every new field it
meets; production indexes declare their fields in an _explicit mapping_
instead[^es-mapping]. Fields can be added at any time, but the mapping of an
existing field can rarely be changed — that takes a reindex[^es-mapping].

### Analysis

A search matches _terms_, not the original text. An _analyzer_ is the pipeline
that produces them: it splits text into tokens and transforms each one, with
steps such as lowercasing, removing _stop words_ (very common words such as
"the"), and _stemming_ (cutting a word down to a root form)[^es-fulltext]. The
query text goes through the same analysis as the indexed text[^es-fulltext],
because a lookup for `Running` cannot find a document indexed under `run`.

```figure
name: analyzer-search
alt:
  Six short documents, the terms each is indexed under, the postings list of
  each query term, and the matches in rank order; switching lowercasing,
  stop-word removal, or stemming changes which documents a query finds.
steps: lowercase
guide:
  - "**Each row** is a document. The line under it, after the arrow, lists the
    terms the analyzer produced from it — the only thing a search can match. A
    term in brackets equals a query term."
  - "**A filled square** and a rank mark a matching document, with its score.
    Each query term is listed with its postings list: the documents that hold
    it."
  - "**The score is a stand-in, not BM25**: each matched term adds 1 ÷ the
    number of documents holding it, so a rarer term counts for more, and ties
    keep document order. The stemmer and the stop list are small fixed tables
    that know lowercase words only."
  - "Try the query _Running_ with only lowercase on: D2, _She runs every
    morning_, is missed. Switch on stemming and it matches. Then switch off
    _analyze the query the same way_ — the index holds `run`, the query asks
    for `Running`, and nothing matches."
```

_Figure: A search matches terms, not text. Two words find each other only after
analysis has made them the same term — in the document and in the query._

### The inverted index and relevance

The terms go into an _inverted index_, one of the
[specialized indexes](../core-concepts/database-indexing.md#specialized-indexes):
a sorted dictionary of every unique term, and for each term a _postings list_ of
the documents that contain it, with optional detail such as how often and at
which positions[^es-fulltext]. A query looks its term up in the dictionary and
has the matching documents at once, without reading the others[^es-doc-values].

Matches are returned in order of a relevance score. The default scoring
algorithm is _BM25_, a variant of TF-IDF computed from term frequency, document
frequency, and document length[^es-fulltext]: a match counts for more when the
term is frequent in this document and rare across the others, weighed against
how long the document is.

### Shards and the path of a search

An index is [sharded](../core-concepts/sharding.md): every document belongs to
exactly one _primary shard_[^es-index], chosen as
`hash(_routing) % number_of_shards`[^es-index-settings], where the routing value
is normally the document's id[^es-read-write]. Each primary has _replica shards_
— one by default[^es-index-settings] — kept by primary-backup replication, the
[single-leader](../core-concepts/replication.md#single-leader-replication)
scheme: the primary executes a write, forwards it to the in-sync replicas in
parallel, and acknowledges once all have responded[^es-read-write].

The node that receives a search becomes the _coordinating node_ for that
request: it selects one copy — primary or replica — of every relevant shard,
sends the query to each, and combines the answers[^es-read-write]. This is a
[scatter-gather](../reliability/fan-out-and-fan-in.md#scatter-gather), and each
shard runs its part on a single thread[^es-size-shards]. Only a get by id is
answered by one shard[^es-read-write].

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

_Figure: The translog makes a write durable at once; the refresh makes it
searchable a moment later._

1. **Buffer and translog.** The operation goes into Lucene's in-memory indexing
   buffer[^es-nrt] and into the shard's _translog_, which by default is fsynced
   on the primary and on every replica before the client hears
   success[^es-translog]. The translog plays the part of a
   [write-ahead log](../core-concepts/transactions.md#durability-and-the-log).
2. **Refresh.** A _refresh_ writes the buffer out as a new _segment_ and opens
   it for search — cheaply, into the filesystem cache, without a commit. It runs
   every second by default, on indexes searched in the last 30 seconds[^es-nrt].
   Until then a search does not see the document: that gap is _near-real-time
   search_.
3. **Flush.** A _flush_ is a Lucene commit, which persists segments to disk, and
   the start of a new translog. After a crash, acknowledged operations not yet
   committed are replayed from the translog[^es-translog].
4. **Merge.** Segments are immutable[^es-index], so a delete only marks a
   document. A _segment merge_ combines segments into fewer, larger ones, and
   only then do deleted documents leave the disk[^es-size-shards].

### Query and filter context

A query clause runs in one of two contexts. In _query context_ it answers "how
well does this document match?" and contributes to the score. In _filter
context_ it answers only "does it match?": no score is computed, and
Elasticsearch caches frequently used filters[^es-query-filter]. So the words the
user typed belong in query context, and the conditions around them —
`status = published`, a date range, a category — belong in a filter.

### Aggregations and doc values

An _aggregation_ summarizes the matching documents: a count per brand, an
average, a histogram by hour. It needs the opposite access pattern to search —
from a document to its values, not from a term to its documents. _Doc values_
serve it: an on-disk,
[column-oriented](../data-and-storage/oltp-vs-olap.md#row-and-column-layouts)
copy of each field, built at index time for sorting and aggregating. `text`
fields have none by default[^es-doc-values], which is why a string that is both
searched and counted is mapped as `text` and as `keyword`. Elasticsearch also
runs similarity search over dense vectors[^es-index] — retrieval by distance,
not by matching terms.

## What it is good at

- **Ranked full-text search.** Analysis makes word forms meet, the inverted
  index finds candidates without scanning, and BM25 orders them[^es-fulltext].
- **Filtering and faceting over many fields.** Most fields are indexed by
  default[^es-doc-values], filters are cached[^es-query-filter], and
  aggregations read doc values to count the matches per facet[^es-doc-values].
- **Log and event analytics.** For append-only, timestamped data a _data stream_
  rolls over to new backing indexes automatically[^es-index], and old data
  leaves by deleting whole indexes, which frees it at once[^es-size-shards].

## Limits and failure modes

- **Not a system of record.** Nothing groups writes to several documents: even a
  bulk request reports each operation separately, and some can fail while others
  succeed[^es-bulk]. An acknowledged write is invisible to search until the next
  refresh[^es-nrt], and a read can see a write that an isolated primary never
  acknowledges[^es-read-write]. The truth stays in a primary store, which feeds
  the index by [change data capture](../data-and-storage/change-data-capture.md)
  or a
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md).
- **A mapping cannot be changed in place.** A new type or analyzer for a mapped
  field means a new index and a reindex of every document[^es-mapping]. Query
  through an _alias_, so the switch needs no client change[^es-index].
- **Fixed primaries, and oversharding.** The shard count is the divisor in the
  routing formula, so it cannot change after creation[^es-index-settings]; a
  different count means splitting or reindexing into a new
  index[^es-size-shards]. The classic mistake is too many small shards: every
  shard costs memory and a search thread, and a thousand 50 MB shards are far
  more expensive to search than one 50 GB shard[^es-size-shards].
- **Deep pagination.** `from + size` may not exceed 10,000 by default, because a
  search takes heap and time in proportion to it. The documented alternative is
  `search_after`[^es-index-settings], which continues from the last hit instead
  of counting from the top:
  [cursor pagination](../core-concepts/api-design.md#pagination).
- **Mapping explosion.** With dynamic mapping, documents that keep introducing
  new keys keep adding fields, until the mapping causes out-of-memory
  errors[^es-mapping]: every mapped field costs heap on every
  node[^es-size-shards].
- **Heavy aggregations.** A search with complex aggregations is real CPU
  work[^es-read-write] on one thread per shard, and searching many shards at
  once can exhaust a node's search thread pool[^es-size-shards].

## Operating it

| Setting                     | Default                   | What it decides                                                              |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `index.number_of_shards`    | 1; at most 1,024          | Primary shards. Set only at creation[^es-index-settings]                     |
| `index.number_of_replicas`  | 1                         | Copies of each primary; changeable at any time[^es-index-settings]           |
| `index.refresh_interval`    | `1s`                      | How stale a search may be; `-1` stops periodic refreshes[^es-index-settings] |
| `index.translog.durability` | `request`                 | `async` fsyncs every 5 s instead, and can lose that window[^es-translog]     |
| Shard size (guidance)       | 10–50 GB, under 200M docs | Above it, slow searches and recoveries; below it, overhead[^es-size-shards]  |

## Choosing it

**Reach for it when** people type words and expect the best matches first, with
filters and facet counts over many fields, or explore logs by time and text.

**Look elsewhere when** the need is one of these:

| Instead of it                                                             | When                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [PostgreSQL](./postgresql.md) full-text search                            | The data already lives there and search is one feature among many. It parses, stems, and drops stop words much as an analyzer does, with no second copy to sync; but ranking must read the stored vector of every matching row, which can be slow[^pg-textsearch]. |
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
`title` is `text` with a stemming analyzer; `brand` and `category` are
`keyword`; `price` is numeric. The listing id is the document `_id`: indexing an
id again replaces the document[^es-bulk], so a replayed change is harmless.

**Step 2 — Shape the query.** One `bool` query: a `match` on `title` in its
`must` clause, which is scored, and a `term` on `category` and a `range` on
`price` in its `filter` clause, which only narrow[^es-query-filter]. A `terms`
aggregation on `brand` returns the count per brand with the same request.

**Step 3 — Size the shards.** 40 million × 3 KB is 120 GB of primary data. At
the 50 GB ceiling that needs at least three shards; four gives 30 GB and 10
million documents each, inside both guidelines, with room to 4 × 50 = 200 GB —
about 66 million listings. One replica doubles it: 8 shard copies and 240 GB.

**Step 4 — Keep it in sync.** Changes reach the index from the database, through
a [Kafka](./kafka.md) topic, never straight from the application.

```mermaid
flowchart TD
    accTitle: Feeding the search index from the system of record
    accDescr: The catalog service writes to PostgreSQL. Its changes are captured into a Kafka topic, an indexer reads the topic and bulk-writes to Elasticsearch through an alias, and the search API reads through the same alias. The alias points at the current index and can be switched to a rebuilt one.
    A[Catalog service] --> P[(PostgreSQL)]
    P -- captured changes --> K[Kafka topic]
    K --> I[Indexer]
    I -- bulk writes --> L[Alias: listings]
    S[Search API] --> L
    L --> V1[listings-v1]
    L -. after a rebuild .-> V2[listings-v2]
```

_Figure: The index is downstream of the database, and readers and writers reach
it through an alias, so it can be rebuilt and swapped._

A price edit is searchable after at most 2 s of pipeline plus 1 s of refresh:
about 3 seconds. So checkout reads the price from PostgreSQL, and only the
result list trusts the index.

**Step 5 — Check the failures.** Results are 20 per page, so the 10,000 window
ends at page 500, where the search pays for 10,000 hits to show 20; beyond it
the interface uses `search_after`. And changing the `title` analyzer means a new
index: at 5,000 documents per second, backfilling 40 million into `listings-v2`
takes 8,000 seconds, about 2.2 hours, before the alias moves.

**The result.** Four 30 GB primaries with one replica, about three seconds
behind the database and rebuildable in about two hours. What Elasticsearch did
not solve: it is still a copy that can be stale, and the pipeline and the
rebuild are the team's to run.

## In an interview

**Name it when** the requirements say "search" — free text, ranked results,
filters with counts — or ad-hoc exploration of logs.

**Say it in one breath:** "The database stays the source of truth; I stream its
changes into Elasticsearch, which analyzes text into an inverted index per shard
and scatter-gathers queries — ranked search, about a second behind."

**Then name the cost you are accepting:** a second copy to keep in sync, and an
index that must be rebuilt to change a mapping or the shard count.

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
at the next refresh — up to a second later by default.

</details>

<details>
<summary>A title was indexed with a stemming analyzer. Why does looking up the exact word <code>Running</code>, unanalyzed, find nothing?</summary>

The index holds the term `run`, not `Running`. Matching compares terms, so the
query has to go through the same analysis that the document went through.

</details>

<details>
<summary>An index with five primary shards is full. Why can a sixth not simply be added?</summary>

A document's shard is `hash(_routing) % number_of_shards`. Change the divisor
and most documents would be looked for on a shard that does not hold them. So
the count is fixed, and growing means splitting or reindexing into a new index.

</details>

<details>
<summary>Why does <code>category = footwear</code> belong in filter context?</summary>

It is a yes-or-no condition: it should narrow the results, not reorder them. In
filter context no score is computed for it and the filter can be cached, so the
ranking reflects only the words the user typed.

</details>

## Related

- [Sharding](../core-concepts/sharding.md) — the idea behind primary shards, and
  why resharding is the hard part.
- [Replication](../core-concepts/replication.md) — the single-leader scheme each
  shard's copies follow.
- [Change Data Capture](../data-and-storage/change-data-capture.md) — how the
  index is kept in step with the system of record.
- [PostgreSQL](./postgresql.md) — a system of record to feed it from, and the
  simpler choice when its own full-text search is enough.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — what a search
  across every shard costs, and how to bound it.

## Sources

[^es-index]:
    Elastic. "Elasticsearch index fundamentals." Elastic Docs, 2026.
    <https://www.elastic.co/docs/manage-data/data-store/index-basics>

[^es-mapping]:
    Elastic. "Mapping in Elasticsearch." Elastic Docs, 2026.
    <https://www.elastic.co/docs/manage-data/data-store/mapping>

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
    <https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-bulk>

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
