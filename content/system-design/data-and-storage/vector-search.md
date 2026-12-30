---
title: Vector Search
summary:
  Finding the stored items whose embeddings lie closest to a query's, usually
  with an approximate index that trades a little recall for far less work.
type: concept
status: reviewed
tags: [databases, indexing, search, performance]
last-verified: 2026-12-30
aliases: [approximate nearest neighbor search, ANN search]
terms:
  HNSW: "#hnsw"
  IVF: "#inverted-file-indexes"
  Product quantization: "#quantization"
  Recall at k: "#recall-against-latency"
  Hybrid search: "#hybrid-search"
requires:
  - ../core-concepts/database-indexing.md
---

# Vector Search

## TL;DR

- A model turns each item into an **embedding**, a list of numbers placed so
  that similar items are close. To search, you embed the query and return the
  _k_ nearest items.
- Exact search compares the query with every vector, at about _n × d_ operations
  over _n × d_ × 4 bytes. Ordinary indexes cannot prune that in high dimensions,
  so large collections use **approximate** search.
- **HNSW** walks a layered graph and **IVF** scans a few clusters. Each has a
  dial (`efSearch`, `nprobe`) that buys recall with latency. **Quantization**
  shrinks the vectors, and rescoring wins accuracy back.
- **Recall at _k_** is the share of the true _k_ neighbors you returned. Measure
  it against exact search on your own data, because nothing else tells you.
- Filters are where it breaks. Filtering after the search can return too few
  rows, and exact search often serves a selective filter best.

## Why it matters

Keyword search matches terms. An
[inverted index](../core-technologies/elasticsearch.md#the-inverted-index-and-relevance)
finds the documents that contain the query's words and ranks them. That is
exactly right for a product code. It is useless when the reader writes "my
laptop will not wake up" and the article that answers it is titled "Resume from
sleep fails". Vector search matches by meaning, even when the wording differs.
The same operation serves
[recommendations](../../ai-engineering/machine-learning-systems/recommender-systems.md)
and near-duplicate detection[^es-knn]. The question becomes "which of my ten
million points are closest to this one?" The structures that answer ordinary
queries fast do not help with it.

## How it works

### Embeddings and distance

An
[_embedding_](../../ai-engineering/retrieval/text-embeddings.md#from-text-to-a-vector)
is a vector, usually one that a neural network produces. It is placed so that
the distance between vectors reflects how similar their source things
are[^faiss]. It has a fixed number of _dimensions_ _d_, often in the hundreds or
thousands. The index never sees the text or image, only the numbers.

"Close" needs a definition. Three are common[^faiss]:

| Measure           | Computes                           | Nearer is | Sensitive to length |
| ----------------- | ---------------------------------- | --------- | ------------------- |
| Euclidean (L2)    | `sqrt(Σ (aᵢ − bᵢ)²)`               | smaller   | yes                 |
| Dot product       | `Σ aᵢ bᵢ`                          | larger    | yes                 |
| Cosine similarity | dot product of `a/‖a‖` and `b/‖b‖` | larger    | no                  |

The choice can change the winner. Compare the query `(1, 1)` with `A = (3, 3)`
and `B = (1, 0)`. By Euclidean distance B wins, at 1 against 2.83. By cosine A
wins, at 1 against 0.71, because it points the same way as the query.

For vectors scaled to length 1 the three give the same ranking, since
`‖a − b‖² = 2 − 2 a·b`. That is why systems normalize once at write time and use
the cheaper dot product[^pgvector]. Otherwise, use the measure that the
embedding model was trained for. The model and the index agree on a distance,
and the only job of the index is to find the neighbors under it[^faiss].

### Exact search and its cost

Exact search computes the distance from the query to every stored vector and
keeps the best _k_[^faiss]. That costs about _n × d_ multiply-adds per query
over _n × d_ × 4 bytes of floats. For 5 million vectors of 768 dimensions, it is
3.84 billion operations and 15.36 GB read, **per query**. It needs no index and
is always right. So use it for a few thousand vectors, or for any small subset
that a filter has already cut out.

A [B-tree](../core-concepts/database-indexing.md#the-b-tree) cannot cut this
down. It sorts by one key, and no single ordering keeps neighbors in hundreds of
dimensions next to each other. Trees that split space, such as k-d trees, do
prune in a few dimensions. In high dimensions they end up no better than
scanning everything[^pq]. Tree and hash methods do not scale well above 10
dimensions[^faiss]. So the usual answer is to give up the guarantee.
_Approximate nearest neighbor_ (ANN) search looks at a small part of the data,
and in exchange it accepts that it will miss some true neighbors[^faiss].

### HNSW

_Hierarchical Navigable Small World_ (HNSW) indexes the vectors as a graph, in
which each vector is a node linked to some of its near neighbors. A search
starts somewhere, keeps moving to whichever neighbor is closer to the query, and
stops when none is[^hnsw].

One flat graph takes many short hops to cross, so HNSW adds layers, much like a
skip list. Every vector is in layer 0, and a random and exponentially shrinking
share also appears in each layer above. The sparse upper layers hold the long
links. A search drops greedily through them, then searches layer 0
carefully[^hnsw].

```mermaid
flowchart TD
    accTitle: An HNSW search, layer by layer
    accDescr: The search enters at the sparse top layer and moves greedily until no neighbor is closer. It starts from that node in each layer below. At layer 0 it keeps a list of the best candidates, then returns the k closest.
    A["Entry point"] --> B["Top layer<br/>few nodes<br/>long links<br/>greedy hops"]
    B -->|"go down"| C["Middle layers<br/>more nodes<br/>greedy again"]
    C -->|"go down"| D["Layer 0<br/>all vectors<br/>keep the best<br/>efSearch"]
    D --> E["Return top k"]
```

_Figure: The upper layers only find a good starting point. The width of the
search at layer 0 decides recall._

A purely greedy walk can stop too early. It reaches a node with no closer
neighbor, although a better one lies two links away. The node between them is
slightly farther from the query, so the walk never tries it. That is why layer 0
keeps a list. The search also continues from its second-best and third-best
candidates, so it can go around such a dead end. A longer list survives more of
them and costs more comparisons.

Three settings matter[^hnsw]:

- `M` is the number of links per node (layer 0 gets about `2M`). More means
  better recall and more memory, and 5 to 48 is a reasonable range.
- `efConstruction` is the candidate list size while inserting. A larger one
  builds a better graph, slowly.
- `efSearch` is the same list while querying. It is the dial you turn per query
  without rebuilding.

**Memory.** Besides the vector, every node stores its links: about
`(2M + M / ln M) × 4` bytes with 4-byte ids[^hnsw]. At `M` = 16 that is about
151 bytes, against 3,072 for a 768-dimension vector. The graph is cheap, but a
search walks it at random. So it works well only when it and the vectors are in
memory[^es-tune].

**Writes and deletes.** Inserting is just another search followed by linking, so
the index grows incrementally[^hnsw]. Removing is the weak point, because a node
is also a route to others. Faiss does not support removing from its HNSW index
at all. Doing it needs repair heuristics that cost index quality[^faiss]. Qdrant
marks points deleted, and many such tombstones can disconnect parts of the
graph[^qdrant]. In pgvector, vacuuming an HNSW index is slow enough that its
documentation suggests reindexing first[^pgvector].

### Inverted file indexes

An _inverted file_ (IVF) index clusters the vectors first, typically with
k-means, into `nlist` cells, each with a _centroid_. Each cell keeps the list of
vectors assigned to it. A query compares itself with the centroids and scans
only the `nprobe` nearest lists[^faiss][^pq].

```figure
name: ivf-probe
alt:
  Three hundred points in the plane split into sixteen cells. For a query point,
  the cells nearest to it are scanned, and the true ten nearest neighbors are
  marked as found or missed.
nprobe: 1
guide:
  - "**Polygons** are cells. A **thick outline** marks a scanned one, numbered in
    the order the centroids were nearest."
  - "**The diamond** is the query. Faint dots were never compared with it."
  - "**Large squares** are true neighbors found, and **crosses** are true
    neighbors missed."
  - "**Try it:** on query 1 one cell finds 4 of 10. Probe two more and watch
    where the missing ones were."
```

_Figure: A neighbor just across a cell boundary is invisible until you probe its
cell. More probes buy recall with more comparisons._

On query 1, one probe compares 30 of the 300 points and finds 4 of the true 10.
The second cell raises that to 58 points and 9 neighbors, and the third to 84
points and all 10. A fourth probe compares 25 more points and finds nothing new.
The index cannot tell that three were enough, which is why you measure recall.

With equal lists, a query costs about `nlist + nprobe × n / nlist` distance
computations, and this is smallest near `nlist = √(nprobe × n)`. Uneven lists
cost more[^faiss]. For 5 million vectors and `nprobe` = 20, that is 10,000 lists
of 500 vectors. A query then makes 10,000 + 20 × 500 = 20,000 comparisons
instead of 5 million. Next to HNSW, pgvector's IVF builds faster and uses less
memory, but gives worse recall for the same speed[^pgvector]. Its centroids
describe the data they were trained on. So build it after the data is
there[^pgvector], and retrain if the distribution drifts[^faiss].

### Quantization

The other way to cut cost is to make each vector smaller. _Quantization_ stores
an approximation[^faiss]:

- **Scalar quantization** shrinks each dimension on its own, for example to one
  byte[^faiss]. Elasticsearch's `int8` uses 75% less vector memory than floats,
  at some cost in accuracy[^es-dense].
- **Product quantization** (PQ) cuts the vector into `m` sub-vectors and runs
  k-means on each, so a vector becomes `m` centroid numbers. With 256 centroids
  per part, each number is one byte[^pq]. A query precomputes its distance to
  every centroid, then scores a stored vector with `m` table lookups and
  additions[^pq].
- **Binary quantization** keeps one bit per dimension and compares by Hamming
  distance, the count of differing bits[^faiss][^pgvector].

At _d_ = 768, one vector takes 3,072 bytes as floats, 768 as `int8`, 96 as
binary or as PQ with `m` = 96. Smaller codes mean coarser distances, so the
order of close candidates gets shuffled.

_Rescoring_ repairs that. Use the codes to fetch more candidates than you need,
then re-rank that shortlist with the full vectors[^faiss][^pq]. You must still
keep the originals, often on disk, so total storage goes _up_ while memory goes
down[^es-dense].

IVF and PQ combine into the PQ paper's IVFADC: probe a few cells, then compare
codes inside them[^pq].

### Recall against latency

**Recall at _k_** is the fraction of the true _k_ nearest neighbors that appear
in the _k_ results[^annb]. For example, you ask for ten and get nine of the true
ten, so recall is 0.9. The truth comes from exact search over the same data.

To measure it:

1. Take a sample of real queries, a few hundred or more.
2. For each, compute the exact top _k_ offline, which is slow.
3. Run the same queries through the index and count the overlap.
4. Report mean recall _and_ latency percentiles, and repeat for several values
   of `efSearch` or `nprobe`. The result is a curve, not a number.

In pgvector, exact results come from the same query with index scans turned off
in the transaction[^pgvector].

Curves do not transfer between datasets. In the ANN-Benchmarks study, HNSW was
fastest on a standard set of word embeddings. Yet on one constructed dataset, no
tested HNSW setting passed 0.86 recall, while a tree-based method did
well[^annb].

### Filtering

A filter (this tenant, this language) can apply in three places.

| Where               | How                                             | What goes wrong                                                   |
| ------------------- | ----------------------------------------------- | ----------------------------------------------------------------- |
| After (post-filter) | Take the nearest candidates, drop non-matches   | Fewer than _k_ results, or none[^es-filter]                       |
| Before (pre-filter) | Select matching rows, search only those exactly | Cost grows with the match count, fine when it is small[^faiss]    |
| Inside the index    | Walk the index, admitting only matches          | A strict filter makes the walk long, or breaks the graph[^qdrant] |

The arithmetic of post-filtering is the trap. Suppose a filter matches a
fraction _s_ of the rows, independently of position. Then _e_ candidates contain
about _s × e_ matches. With pgvector's default `hnsw.ef_search` of 40[^pgvector]
and a filter matching 10% of rows, that is 4, when you asked for 10. The other
matches exist, but they were not among the 40 candidates, so the filter never
saw them.

Engines work around it, so learn what yours does:

- **pgvector 1.0** turns on _iterative index scans_ for HNSW by default. It
  keeps scanning until it has enough rows, hits `hnsw.max_scan_tuples` (20,000
  by default), or uses up its memory allowance[^pgvector]. So a page can still
  come up short. For selective conditions, its documentation suggests one of
  three things[^pgvector]. Use an ordinary index on the filter column with exact
  search, partial indexes for a few fixed values, or partitioning for many.
- **Elasticsearch** pre-filters when the filter is inside the `knn` clause, and
  post-filters when it sits beside it. It falls back to brute force in a segment
  where the filter matches few documents[^es-filter].
- **Qdrant** adds extra graph links based on indexed payload values so that a
  filtered walk stays connected[^qdrant].

### Hybrid search

Embeddings are bad at what keywords are good at, such as an error code, a name,
or a part number. _Hybrid search_ runs both and merges the two lists. Their
scores are on unrelated scales, a
[BM25](../core-technologies/elasticsearch.md#the-inverted-index-and-relevance)
score and a cosine similarity, so you need calibration to add them.

_Reciprocal rank fusion_ (RRF) ignores the scores and uses only ranks. Each
document gets `Σ 1 / (k + rank)` over the lists it appears in, with `k = 60` in
the original paper[^rrf] and by default in Elasticsearch[^es-rrf]. A document
ranked 5th in both lists scores `2/65 = 0.0308`. It beats one ranked 1st in one
and 20th in the other, which scores `1/61 + 1/80 = 0.0289`, so agreement counts
for more than one high placing. A
[_reranker_](../../ai-engineering/retrieval/reranking.md), a second model that
scores each query and candidate pair, is the heavier alternative[^pgvector].

### When the model changes

Vectors from two models live in two unrelated spaces, even when the dimension
matches. The same model must embed the query and the stored vectors[^es-knn]. So
when you change the model, you re-embed **everything**. Plan it as a
[migration](../interview-problems/zero-downtime-migration.md):

- First, embed new writes with both models.
- Then backfill old rows.
- Next, build and measure the new index.
- Last, switch the query model and the index in one step.

Keep the source text and record the model version beside every vector. Without
the source text you cannot re-embed, and without the version you cannot tell
what is left.

## Trade-offs

| Method     | Work per query                | Extra memory           | Updates                    | Fits                                    |
| ---------- | ----------------------------- | ---------------------- | -------------------------- | --------------------------------------- |
| Exact scan | all _n_                       | none                   | free                       | small sets and selective filters        |
| HNSW       | a graph walk, set by `ef`     | links per node         | inserts easy, deletes hard | high recall, data fits in RAM           |
| IVF        | centroids plus `nprobe` lists | centroids              | easy, retrain on drift     | faster builds, less memory              |
| IVF + PQ   | as IVF, on short codes        | codebooks, far smaller | easy, retrain on drift     | collections too large for RAM as floats |

The other choice is where the index lives, and mechanism decides it:

| Option                                                             | What you get                                                                                                                                                                               | What you take on                                                                                                                                                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PostgreSQL](../core-technologies/postgresql.md) with pgvector 1.0 | Vectors in the same rows and transactions as the data, SQL filters and joins, replication through the write-ahead log. HNSW and IVFFlat, `vector` indexable to 2,000 dimensions[^pgvector] | Index work competes with the primary's memory and CPU. Sharding is your job[^pgvector]                                                                                                                           |
| [Elasticsearch](../core-technologies/elasticsearch.md) 9           | Keyword, filter, and kNN in one query, RRF built in, quantization by default[^es-dense][^es-rrf]                                                                                           | A second copy to keep in sync. With HNSW, one graph per segment, so a query searches every segment, and merging matters[^es-tune]. Since 9.4, Enterprise licenses default to a disk-based index instead[^es-bbq] |
| A dedicated vector store, such as Qdrant 1.21                      | Filter-aware graph links and query planning by filter selectivity[^qdrant]                                                                                                                 | Another system to run, and the same sync problem                                                                                                                                                                 |

A second store gets its data from the system of record, usually by
[change data capture](./change-data-capture.md), and it lags behind. A deleted
document that users can still search is a real bug. So start in the database
that already holds the data. Add a second store when that one misses your
recall, latency, or memory target.

## Failure modes

- **Silent recall loss.** Nothing raises an error when the index returns the
  wrong neighbors. Data drift, heavy deletes, or a bad setting show up only if
  you compare against exact search on a schedule.
- **Mixed models.** A half-finished re-embedding compares vectors from different
  spaces and returns plausible nonsense, not an error.
- **Too few rows.** A selective filter after an approximate search returns a
  short or empty page[^es-filter].
- **One tenant hurts another.** In a shared approximate index, other tenants'
  vectors affect a tenant's recall and speed[^pgvector]. Partition or separate.
- **Falling out of memory.** Once the graph and vectors no longer fit in cache,
  queries read from disk and latency climbs sharply[^es-tune].
- **IVF built too early.** If there is too little data for the number of lists,
  you get fewer results than you asked for[^pgvector].

## Worked example

**The situation.** A support portal stores 5 million text passages in
PostgreSQL, each with a `tenant_id`, and wants search by meaning. The embedding
model returns 768 dimensions. The target is 10 results with recall at 10 of at
least 0.95, at 50 queries per second. The smallest tenant owns 0.1% of the
passages. These are givens of the exercise, not measurements of a real system.

**Step 1 — Price exact search.** One query is 5,000,000 × 768 = 3.84 billion
multiply-adds over 15.36 GB. At 50 queries per second that is 768 GB of vectors
read every second. It needs an index.

**Step 2 — Price the index.** By the formula above, HNSW with `M` = 16 on floats
takes 5,000,000 × (3,072 + 151) bytes = 16.1 GB, nearly all of it vectors, and
that is a lower bound too (page packing below). So shrink the vectors and leave
the links alone. pgvector's `halfvec` uses 2 bytes per dimension[^pgvector],
which gives 5,000,000 × (1,536 + 151) ≈ 8.4 GB.

That is a lower bound. pgvector keeps a vector and its links together on one 8
kB page if they fit[^pgvector-src]. With headers, an entry here takes about 1.8
kB, so a page holds four. Plan for 5,000,000 ÷ 4 × 8,192 bytes ≈ 10.2 GB. The
same rule puts only two float entries (about 3.4 kB each) on a page, or about
20.5 GB.

**Step 3 — Stay in PostgreSQL.** The data, the tenant column, and the
transactions are already there, so you need no sync pipeline. Index unit-length
vectors with HNSW on `halfvec`[^pgvector].

**Step 4 — Handle the small tenants.** At 0.1% selectivity, 40 candidates hold
0.04 matching rows on average. The iterative scan's 20,000-tuple budget holds
about 20[^pgvector], enough for 10 results. But finding 10 takes about 10 ÷
0.001 = 10,000 visited tuples, and the smallest tenant has only 5,000 passages.
So index `tenant_id` with a B-tree. An exact search over those passages is 3.84
million multiply-adds. That is one thousandth of the full scan, with recall 1.0.
Large tenants use the HNSW index. Check with `EXPLAIN` that the planner picks
each path[^pgvector].

**Step 5 — Add keywords.** Support queries contain error codes. Run PostgreSQL
full-text search beside the vector query and fuse the two ranks with
RRF[^pgvector][^rrf].

**Step 6 — Measure.** Sample 500 real queries and compute exact answers. Then
run `hnsw.ef_search` at 40, 100, and 200. Ship the smallest value that reaches
0.95 for large and mid-sized tenants separately, since one average hides the
group that fails.

**What this did not solve.** It does not tell you whether the right passage is
among the true neighbors at all. That depends on the model and the chunking,
which you check with judged queries. Also, the next model upgrade re-embeds all
5 million passages, so the table needs a model-version column from the first
day.

**The result.** The design is pgvector with a half-precision HNSW index for
large tenants and exact search behind a B-tree for small ones. It adds rank
fusion with full-text search, and a recall check that can prove each part.

## In an interview

**Say it in one breath**, when you hear "similar" or "recommend": "I'll embed
items and queries with one model, serve nearest neighbors from an approximate
index such as HNSW, tune it to a recall target measured against exact search,
and combine it with keyword search."

**Expect these follow-ups:**

- Memory (`n × d × 4`, then quantization).
- Filtering by tenant or permission (selectivity decides).
- Quality (recall for the index, judged queries for the model).
- Deletes.

## Self-check

<details>
<summary>Why does a B-tree not help with nearest neighbors in 768 dimensions?</summary>

It sorts by one key, and no single ordering keeps points that are near in all
768 dimensions next to each other. Space-partitioning trees try, but in high
dimensions they end up no better than a full scan.

</details>

<details>
<summary>What do <code>efSearch</code> and <code>nprobe</code> have in common, and what do they control?</summary>

Both are query-time dials that trade latency for recall without rebuilding.
<code>efSearch</code> is the size of the candidate list in HNSW's bottom-layer
search, and <code>nprobe</code> is the number of IVF cells scanned.

</details>

<details>
<summary>How much memory do 2 million 1,536-dimensional float vectors take?</summary>

2,000,000 × 1,536 × 4 = 12,288,000,000 bytes, about 12.3 GB, before any index
overhead.

</details>

<details>
<summary>A filter matches 1% of rows and is applied after an HNSW search with 40 candidates. What happens?</summary>

About 0.4 matching rows on average, so most queries return nothing. Search the
matching rows exactly, use iterative or in-index filtering, or partition by the
filter.

</details>

<details>
<summary>Why can't you switch embedding models by changing only the query side?</summary>

Each model defines its own space. If you compare a new-model query with
old-model vectors, the distances mean nothing. So you must re-embed every stored
item and switch the query model and index together.

</details>

## Related

- [Database Indexing](../core-concepts/database-indexing.md) — the exact,
  ordered indexes this one cannot replace, and the ones that serve filters.
- [Elasticsearch](../core-technologies/elasticsearch.md) — the keyword half of
  hybrid search.
- [PostgreSQL](../core-technologies/postgresql.md) — the host of pgvector.
- [Retrieval-Augmented Generation](../../ai-engineering/retrieval/retrieval-augmented-generation.md)
  — giving the passages that a search finds to a language model.
- [Change Data Capture](./change-data-capture.md) — keeping a separate vector
  store in step with the source.
- [Zero-downtime Migration](../interview-problems/zero-downtime-migration.md) —
  the dual-write and backfill steps a model change needs.

## Sources

[^faiss]:
    Douze, Guzhva, Deng, Johnson, Szilvasy, Mazaré, Lomeli, Hosseini, Jégou.
    "The Faiss library." 2024. <https://arxiv.org/abs/2401.08281>

[^hnsw]:
    Malkov, Yashunin. "Efficient and robust approximate nearest neighbor search
    using Hierarchical Navigable Small World graphs." 2016.
    <https://arxiv.org/abs/1603.09320>

[^pq]:
    Jégou, Douze, Schmid. "Product Quantization for Nearest Neighbor Search."
    IEEE TPAMI 33(1), 2011.
    <https://inria.hal.science/inria-00514462v2/document>

[^annb]:
    Aumüller, Bernhardsson, Faithfull. "ANN-Benchmarks: A Benchmarking Tool for
    Approximate Nearest Neighbor Algorithms." 2018.
    <https://arxiv.org/abs/1807.05614>

[^rrf]:
    Cormack, Clarke, Büttcher. "Reciprocal Rank Fusion outperforms Condorcet and
    individual Rank Learning Methods." SIGIR 2009.
    <https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf>

[^pgvector]:
    pgvector contributors. "pgvector." Project README, version 1.0.
    <https://github.com/pgvector/pgvector>

[^pgvector-src]:
    pgvector contributors. `src/hnswbuild.c` and `src/hnsw.h`. pgvector source,
    version 1.0.0. <https://github.com/pgvector/pgvector/tree/v1.0.0/src>

[^es-knn]:
    Elastic. "kNN search in Elasticsearch."
    <https://www.elastic.co/docs/solutions/search/vector/knn>

[^es-dense]:
    Elastic. "Dense vector field type."
    <https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/dense-vector>

[^es-filter]:
    Elastic. "Filter approximate kNN results."
    <https://www.elastic.co/docs/solutions/search/vector/knn/filtered-knn-search>

[^es-tune]:
    Elastic. "Tune approximate kNN search."
    <https://www.elastic.co/docs/deploy-manage/production-guidance/optimize-performance/approximate-knn-search>

[^es-bbq]:
    Elastic. "Better Binary Quantization (BBQ)." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/bbq>

[^es-rrf]:
    Elastic. "Reciprocal rank fusion."
    <https://www.elastic.co/docs/reference/elasticsearch/rest-apis/reciprocal-rank-fusion>

[^qdrant]:
    Qdrant. "Indexing."
    <https://qdrant.tech/documentation/manage-data/indexing/>
