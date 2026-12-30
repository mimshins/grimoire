---
title: Bloom Filters and HyperLogLog
summary:
  Small, fixed-size structures that answer "have I seen this?" and "how many
  distinct?" over billions of items, by accepting a small, known error.
type: concept
status: reviewed
tags: [hashing, storage-engines, streams, data-structures]
last-verified: 2026-12-30
aliases: [probabilistic data structures, sketches]
terms:
  Bloom filter: "#bloom-filters"
  False positive rate: "#the-false-positive-rate"
  Counting Bloom filter: "#deletes-and-variants"
  Cuckoo filter: "#deletes-and-variants"
  HyperLogLog: "#hyperloglog"
  Count-Min sketch: "#count-min-sketch"
---

# Bloom Filters and HyperLogLog

## TL;DR

- A **Bloom filter** answers "is this item in the set?" with _definitely not_ or
  _possibly yes_. It never misses a member, but it sometimes says yes to a
  stranger.
- About 9.6 bits per item buy a 1% false-positive rate, whatever the items are.
  If you fill it past the count you sized it for, the rate climbs steeply.
- **HyperLogLog** estimates how many distinct items a stream held, from the
  longest runs of leading zeros in their hashes. With _m_ registers, the
  standard error is about 1.04/√_m_, so 12 KB gives under 1%.
- HyperLogLog sketches merge by taking the larger value of each register. So you
  can combine per-server or per-day counts into a union without double counting.
- Use them when an exact answer would need memory proportional to the data, and
  a wrong answer is cheap or you can check it.

## Why it matters

Some questions need the whole data set to answer exactly. "Is this URL on the
blocklist?" needs the list. "How many distinct users visited today?" needs every
user seen so far, so that you do not count duplicates twice. At a billion items,
both mean that every machine that asks holds gigabytes in memory, or makes a
network round trip per question.

Many of these questions need only a fast first answer. It must be right almost
always, wrong in a known direction, and cheap to check when it matters. Burton
Bloom framed it this way in 1970. A hyphenation program handles 90% of words
with simple rules and keeps a dictionary on disk for the rest. A small in-memory
structure sometimes sends a word to the disk when it need not, but it saves most
of the disk lookups[^bloom]. Both structures here make that trade. They use a
small, fixed amount of memory and accept a bounded error, where an exact answer
needs memory that grows with the data.

## How it works

### Bloom filters

A _Bloom filter_ is an array of _m_ bits, all 0 at the start, with _k_
[hash functions](../networking-and-security/hashing-encoding-encryption.md#cryptographic-hash-functions).
Each function maps an item to one of the _m_ positions[^bloom][^survey]:

1. **Insert:** hash the item with all _k_ functions and set those _k_ bits to 1.
2. **Query:** hash the item the same way and read the _k_ bits. If any bit is 0,
   the item was never inserted: _definitely not_. If all are 1, the item is
   _possibly_ in the set.

A "possibly" can be wrong, because other items may have set all _k_ of those
bits between them. That is a _false positive_. A "definitely not" is never
wrong, because an insert sets every one of the item's bits and nothing ever
clears them. So a Bloom filter has no false negatives[^survey].

```figure
name: bloom-bits
alt:
  32 bits in two rows of 16. Adding an item sets k bits. A query reads k bits
  and answers definitely not if one is 0, or possibly yes if all are 1. As
  items are added, the measured false-positive rate on never-added probes rises
  and tracks the formula.
k: 3
guide:
  - "**Filled squares** are bits set to 1. **Hollow squares** are still 0."
  - "**A small square above a bit** marks a bit the last added item set. **One
    below** marks a bit the query reads, hollow where that bit is 0."
  - "**The query list** knows the truth, so all 1s for an item never added is
    named a false positive."
  - "**The meters** show the share of 400 never-added probes that pass,
    measured and by the formula."
  - "Try adding all sixteen items, then switch k between 1 and 5: watch the
    false-positive rate climb past 40%."
```

_Figure: Every added item stays findable. What rises as the bits fill is the
chance that a stranger finds all its bits already set._

Set the query to `rat`, which reads bits 0, 2, and 6, and add items up to `fox`.
That item sets bits 0 and 2, but bit 6 is still 0, so the answer is _definitely
not_. The next item, `gnu`, sets bit 6. Now `rat` is _possibly_ in the set,
although nobody added it. The filter keeps no record of which item set a bit.

### The false-positive rate

After _n_ insertions with _k_ independent, uniform hash functions, a given bit
is still 0 with probability about e^(−_kn_/_m_). A non-member passes only if all
_k_ of its bits are 1, so the false-positive rate is about
`p ≈ (1 − e^(−kn/m))^k`[^survey].

Two forces pull on _k_. More hash functions give a stranger more chances to hit
a 0, but they also set more bits. The rate is lowest at _k_ = (_m_/_n_) · ln 2,
where half the bits are 1, and is then about 0.6185^(_m_/_n_)[^survey]. Bloom
found the same half-full optimum[^bloom].

For sizing, a target rate _p_ needs _m_/_n_ = −ln _p_ / (ln 2)² bits per item.
That is 9.59 bits for 1%, and 4.79 more (ln 10 / (ln 2)²) for each tenfold cut.
The size depends on how many items there are, not how long they are. RocksDB
documents about 10 bits per key for a 1% rate[^rocksdb].

### Deletes and variants

A plain Bloom filter cannot delete. In the figure, `fox` sets bits 0, 2, and 7,
and `ant` sets 2, 5, and 7. If you clear the bits of `fox`, a query for `ant`
finds a 0 and answers _definitely not_. That is a false negative, the one error
the filter promised never to make. A _counting Bloom filter_ replaces each bit
with a small counter. An insert increments it, and a delete decrements it. 4
bits per counter suffice for most uses, at four times the memory[^survey]. A
_cuckoo filter_ stores short fingerprints in a cuckoo hash table instead. It
supports deletion, and for target rates below 3% it uses less space than a
space-optimized Bloom filter[^cuckoo].

### HyperLogLog

Counting distinct items exactly means remembering every item seen. _HyperLogLog_
remembers almost nothing, and still estimates the count[^hll].

Here is the intuition. Hash each item to a uniform string of bits. Half of all
hashes start with 1, a quarter with 01, an eighth with 001. A hash that starts
with _r_ − 1 zeros then a 1 turns up about once in 2^_r_ distinct items. So the
longest such run seen so far hints that there were about 2^_r_ distinct
items[^hll]. Duplicates hash to the same value, so they change nothing.

One maximum is a noisy hint, so HyperLogLog does three things:

- It splits the stream into _m_ = 2^_p_ substreams using the first _p_ bits of
  each hash.
- It keeps one _register_ per substream, which holds the largest run seen there.
- It combines the _m_ registers with a harmonic mean of 2^register, scaled by a
  constant[^hll].

```mermaid
flowchart TD
    accTitle: How HyperLogLog adds an item and estimates
    accDescr: An item is hashed. The first p bits pick a register, and the remaining bits give the position of the first 1 bit. The register keeps the larger of its value and that position. The estimate is a scaled harmonic mean over all registers.
    I["Item"] --> H["Hash it"]
    H --> P["First p bits pick register j"]
    H --> R["Rest: position of the first 1 bit"]
    P --> U["Register j keeps the larger value"]
    R --> U
    U --> E["Estimate from the harmonic mean"]
```

_Figure: Each item touches one small register and only ever raises it. So the
sketch's size is fixed however many items arrive._

Follow one item with _p_ = 2, so there are four registers. Its hash starts with
`10 001`. The first two bits pick register 2, and the first 1 in the rest is at
position 3. If the register held 1, it now holds 3. The same item an hour later
gives position 3 again, so nothing changes. Another item, `10 01`, reaches the
same register with position 2, and the register keeps its 3.

The standard error is about 1.04/√_m_. Estimates fall within one, two, and three
standard errors of the true count in about 65%, 95%, and 99% of cases[^hll]. A
register only needs a few bits, because it stores a run length and not a count:
5 bits each with a 32-bit hash[^hll]. The error halves only when you quadruple
the registers. In `scripts/experiments/probabilistic-data-structures.ts`, 100
streams of 100,000 distinct items gave these errors:

- 25.26% with 16 registers, against 26% from the formula.
- 2.98% with 1,024, against 3.25%.
- 0.79% with 16,384, against 0.81%.

The raw estimate is biased when the count is small next to _m_. So the original
algorithm switches to counting empty registers below 5_m_/2[^hll].
**HyperLogLog++** adds three things[^hllpp]:

- A 64-bit hash for counts far beyond a billion.
- An empirical bias correction for small counts.
- A sparse form that saves memory while the count is small.

### Merging sketches

Split a stream any way you like and sketch each part. The union's sketch is then
the register-by-register maximum of the parts' sketches[^hll]. The result is the
sketch you would have built from the whole stream. If one user visits on two
servers or on two days, both sketches raise the same register to at least the
same value. The maximum then counts that user once. Redis exposes the merge as
`PFMERGE`[^redis-hll]. Bloom filters merge too: the bitwise OR of two filters
with the same size and hash functions represents the union[^survey].

### Count-Min sketch

A third sketch answers "how often has this item appeared?" A _Count-Min sketch_
is _d_ rows of _w_ counters, with one hash function per row. An update adds to
one counter in every row, and a query returns the smallest of the item's _d_
counters[^countmin]. Take two rows and a link shared 40 times. In the first row
it collides with a link shared 500 times, so its counter says 540. In the second
it collides with one shared 3 times, and the counter says 43. The answer is 43.
Collisions only add, so the answer never underestimates. With _w_ = ⌈e/ε⌉ and
_d_ = ⌈ln(1/δ)⌉, it overestimates by more than ε times the stream's total count
with probability at most δ[^countmin]. Its authors apply it to finding frequent
items and quantiles in a [stream](./stream-processing.md)[^countmin].

## Trade-offs

| Structure        | Answers               | Wrong in which direction                        | Deletes                                              |
| ---------------- | --------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Bloom filter     | Membership            | Yes to some non-members[^survey]                | No[^survey]                                          |
| Counting Bloom   | Membership            | The same, at 4 bits per counter[^survey]        | Yes[^survey]                                         |
| Cuckoo filter    | Membership            | The same, an insert can fail when full[^cuckoo] | Yes[^cuckoo]                                         |
| HyperLogLog      | Distinct count        | Either way, about 1.04/√_m_[^hll]               | No                                                   |
| Count-Min sketch | Frequency of one item | Only over, by a share of the total[^countmin]   | Yes, while no true count falls below zero[^countmin] |

The alternative is the exact structure, such as a set, a hash table, or a
`COUNT(DISTINCT)`. It is right and you can delete from it, but its memory grows
with the data. When it fits, use it. A sketch earns its place when the answer
must live on every machine, exist per many groups, or update continuously over a
stream.

> [!TIP]
> A Bloom filter is a fast _no_. Put it in front of something slow that can
> confirm a _yes_, such as a disk read, a database, or a remote service. When a
> false yes is costly, never use the filter in place of that check.

## Failure modes

- **Overfilled filter.** A filter built for 1% that receives 2_n_ items passes
  15.78% of non-members, and 99.55% at 10_n_ (the chart in the worked example).
  Size for expected growth, count insertions, and rebuild before passing _n_.
- **A false positive with no second check.** Suppose you act on a "yes"
  directly, for example to block a user or drop a message as a duplicate. Then
  you wrong a fixed share of innocents. Confirm a yes against the exact source,
  or use the filter only where a wrong yes wastes work.
- **HyperLogLog where you need exact counts.** It is an estimate at every size,
  and billing, quotas, and audits need exact counts. Its small-count accuracy
  depends on corrections a naive implementation lacks[^hllpp].
- **Intersections from unions.** |A ∩ B| = |A| + |B| − |A ∪ B| subtracts large
  estimates to get a small one, and keeps their errors. In the experiment
  script, two sets of 1,000,000 shared 10,000 items, at 16,384 registers. The
  overlap had a 107% relative error, while the union's own error was 0.73%.
- **Weak or correlated hashes.** The formula assumes independent, uniform
  hashes. Take the _k_ positions as _k_ neighboring bits of one hash, and the 1%
  filter passes 23.18% of non-members (experiment script). RocksDB's first full
  filter used a 32-bit hash, and its rate degraded once one filter held millions
  of keys[^rocksdb].

## In practice

- **LSM storage engines** keep a filter per sorted file, so a point read skips
  files that cannot hold the key
  ([LSM trees](./storage-engines.md#writing-in-order)). RocksDB embeds one in
  each SST file once you set a filter policy[^rocksdb]. Cassandra builds one per
  SSTable, defaults `bloom_filter_fp_chance` to 0.01 (0.1 under leveled
  compaction), and writes it with the file. So a new setting reaches old files
  only when Cassandra rewrites them[^cassandra].
  [Cassandra](../core-technologies/cassandra.md) shows the read path.
- **[CDN](../networking-and-security/cdn.md) caches** use Bloom filters to skip
  "one-hit wonders". In one Akamai cluster, 74% of about 400 million objects
  were requested only once in two days. On about 47 production servers, the
  cache stored an object only on its second request and remembered the first in
  Bloom filters. That raised the byte
  [hit rate](../core-concepts/caching.md#hit-miss-and-hit-rate) from about 74%
  to 83% and cut disk writes from 10,209 to 5,738 per second[^akamai].
- **Safe Browsing**, in its local list mode, uses the same pattern with a
  different structure. Clients hold SHA-256 prefixes of known-bad URLs, mostly 4
  bytes long, and check locally. They ask the server only on a prefix
  match[^safebrowsing].
- **[Redis](../core-technologies/redis.md)** implements HyperLogLog in at most
  12 KB per key with a 0.81% standard error[^redis-hll]: 16,384 registers of 6
  bits[^redis-src], and 1.04/√16,384 is 0.81%.

## Worked example

**The situation.** A chat service checks every shared link against a list of
known-bad URLs, which a reputation service holds. These are the givens of the
exercise, not a real system's numbers:

- The list has 50 million URLs and grows by 3 million a month.
- Chat servers see 20,000 links a second at peak, almost all clean.
- Each chat server can spare 200 MB of memory.
- A call to the reputation service adds a network round trip.

The goal is to deliver clean links without the round trip, and never to let a
listed URL through.

**Step 1 — Price the exact set.** Storing a SHA-256 hash of each listed URL
takes 50,000,000 × 32 bytes = 1.6 GB per chat server before any hash-table
overhead. That is eight times the budget.

**Step 2 — Size a Bloom filter.** For a 1% rate, 9.59 bits per URL gives
479,252,919 bits, or 57.1 MiB. It uses _k_ = 7 hash functions (9.59 × ln 2 =
6.64, rounded to 7). That fits, with room to spare.

**Step 3 — Decide what each answer does.** "Definitely not" delivers the link at
once. That is safe if each new listing also goes into every server's filter.
There are no false negatives, so a URL in the filter never passes. A "possibly"
goes to the reputation service, which has the exact list. At 1%, about 200 of
the 20,000 clean links a second make that trip for nothing, which is the price
of the memory you save.

**Step 4 — Check growth.** The list grows, but the filter does not. Keeping the
same 57.1 MiB and _k_ = 7, the rate is 3.9% after 6 months, 9.6% after 12, and
27.5% after 24. At 12 months that is about 1,920 needless calls a second.

```chart
type: line
title: A 1% Bloom filter given more items than it was sized for
subtitle: m = 9.59 bits per design item, k = 7; the two lines overlap
unit: "%"
labels: ["1×", "2×", "3×", "5×", "10×"]
xLabel: Items inserted, as a multiple of the design count (steps uneven)
series:
  - name: Measured
    values: [0.98, 15.78, 43.65, 83.31, 99.55]
  - name: Formula
    values: [1, 15.75, 43.6, 83.19, 99.53]
source:
  Simulation, `scripts/experiments/probabilistic-data-structures.ts`.
```

_Figure: Twice the design count already gives sixteen times the error. Ten times
gives a filter that says yes to almost everything._

The fix is to rebuild from the authoritative list on a schedule. Size each build
for the list plus the growth until the next build, and alert when inserts pass
the design count. Rebuilding also drops delisted URLs, which a Bloom filter
cannot delete. If you size the filter once for the 24-month count of 122
million, it takes 139.4 MiB and, with _k_ = 7, starts at 0.008%. That is still
inside the budget.

**Step 5 — Count distinct links.** For distinct links shared per day, each
server keeps a 12 KB HyperLogLog of 16,384 registers. At midnight they merge by
register-wise maximum. So a link shared on many servers counts once. Take 400
million distinct links (a given). The 0.81% standard error is then ±3.2 million
on two days in three and ±6.5 million on 19 days in 20.

**The result.** Each server has a 57 MiB filter, rebuilt as the list grows. It
passes 99% of clean links with no network call and never passes a URL it holds.
12 KB per server counts the day's distinct links with a 0.81% standard error.
Two things stay unsolved. A malicious URL that is not yet on the list, or not
yet in the filter, passes untouched. So the freshness of both decides
protection. And "how many links did both regions share?" is an intersection,
which the sketches answer poorly.

## In an interview

**Bring it up when** a design checks a large set before something expensive,
such as a disk read, a remote call, or a cache fill. Also bring it up when a
design counts distinct things in a stream.

**Say it in one breath:** "I'll put a Bloom filter in front of the lookup: about
ten bits per key for a 1% false-positive rate, so a 'no' skips the expensive
check and a 'maybe' still goes to the source of truth."

**Then name the cost you are accepting:** a fixed share of wasted checks, no
deletes, and a filter to rebuild as the set grows. For counting, say
"HyperLogLog, 12 KB per counter, under 1% standard error, mergeable across
shards — but not for exact or intersection counts."

**Expect these follow-ups:**

- How do you size it, and what happens when the set doubles?
- What happens on a false positive here? Who confirms it?
- Items get removed. Now what? (Rebuild, or a counting or cuckoo filter.)
- Distinct users per hour, then per day? (Hourly sketches, merged by max.)
- Can you get the overlap of two audiences from two HyperLogLogs?

## Self-check

<details>
<summary>Why can a Bloom filter say "definitely not" with certainty, but only "possibly" for yes?</summary>

An insert sets all of the item's _k_ bits, and nothing clears a bit. So a member
always finds its bits set, and a 0 among them proves that nobody inserted the
item. All 1s can also come from other items that happened to set those bits
between them.

</details>

<details>
<summary>A filter is sized for 10 million keys at 1%. The team inserts 20 million. Roughly what happens, and why?</summary>

The rate jumps to about 16%, not 2%. With twice the items, about three quarters
of the bits are 1 instead of half. A non-member must hit 1s on all seven probes:
0.77^7 ≈ 0.16. The rate grows like a power of _k_, so overfilling hurts far more
than linearly.

</details>

<details>
<summary>Why does HyperLogLog need many registers instead of one maximum run of zeros?</summary>

A single hash sets one maximum, so one item with an unusually long run of zeros
doubles or quadruples the estimate. Averaging _m_ registers, with a harmonic
mean that damps the outliers, cuts the error to about 1.04/√_m_.

</details>

<details>
<summary>Two shards each keep a HyperLogLog of user IDs. How do you get the distinct count across both, and why is it not the sum?</summary>

Merge them by taking the maximum of each register pair, and estimate from the
merged sketch. A user seen on both shards raised the same register on both, so
the maximum counts them once. If you add the two estimates, you count that user
twice.

</details>

## Related

- [Storage engines](./storage-engines.md#writing-in-order) — the LSM tree, where
  per-file Bloom filters cut read amplification.
- [Cassandra](../core-technologies/cassandra.md) — a read path that consults a
  filter per SSTable.
- [Redis](../core-technologies/redis.md) — HyperLogLog as a built-in type,
  beside the exact sets it replaces.
- [Caching](../core-concepts/caching.md) — eviction, and why keys that are read
  only once hurt it.
- [Hashing, encoding, and encryption](../networking-and-security/hashing-encoding-encryption.md)
  — the hash functions both structures depend on.
- [Stream processing](./stream-processing.md) — where sketches count and rank
  items in unbounded streams.
- [Design a Web Crawler](../interview-problems/web-crawler.md) — the set of seen
  URLs, where a Bloom filter's saving loses to fingerprints.
- [Design an Ad Click Aggregator](../interview-problems/ad-click-aggregator.md)
  — where a Count-Min sketch would rank ads, and why exact counters still fit.

## Sources

[^bloom]:
    Bloom. "Space/Time Trade-offs in Hash Coding with Allowable Errors."
    Communications of the ACM 13(7), 1970.
    <https://doi.org/10.1145/362686.362692>

[^survey]:
    Broder, Mitzenmacher. "Network Applications of Bloom Filters: A Survey."
    Internet Mathematics 1(4), 2004.
    <https://www.eecs.harvard.edu/~michaelm/postscripts/im2005b.pdf>

[^cuckoo]:
    Fan, Andersen, Kaminsky, Mitzenmacher. "Cuckoo Filter: Practically Better
    Than Bloom." CoNEXT 2014.
    <https://www.cs.cmu.edu/~dga/papers/cuckoo-conext2014.pdf>

[^hll]:
    Flajolet, Fusy, Gandouet, Meunier. "HyperLogLog: the analysis of a
    near-optimal cardinality estimation algorithm." AofA 2007.
    <https://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf>

[^hllpp]:
    Heule, Nunkesser, Hall. "HyperLogLog in Practice: Algorithmic Engineering of
    a State of The Art Cardinality Estimation Algorithm." EDBT 2013.
    <https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/40671.pdf>

[^countmin]:
    Cormode, Muthukrishnan. "An Improved Data Stream Summary: The Count-Min
    Sketch and its Applications." LATIN 2004.
    <https://doi.org/10.1007/978-3-540-24698-5_7>

[^redis-hll]:
    Redis. "HyperLogLog." Redis documentation.
    <https://redis.io/docs/latest/develop/data-types/probabilistic/hyperloglogs/>

[^redis-src]:
    Redis. `src/hyperloglog.c`, source code.
    <https://github.com/redis/redis/blob/unstable/src/hyperloglog.c>

[^cassandra]:
    Apache Cassandra 5.0 documentation. "Bloom Filters."
    <https://cassandra.apache.org/doc/5.0/cassandra/managing/operating/bloom_filters.html>

[^rocksdb]:
    RocksDB wiki. "RocksDB Bloom Filter."
    <https://github.com/meta/rocksdb/wiki/RocksDB-Bloom-Filter>

[^akamai]:
    Maggs, Sitaraman. "Algorithmic Nuggets in Content Delivery." ACM SIGCOMM
    Computer Communication Review 45(3), 2015.
    <https://doi.org/10.1145/2805789.2805800>

[^safebrowsing]:
    Google. "Local List Mode" and "Local Database." Safe Browsing v5, Google for
    Developers.
    <https://developers.google.com/safe-browsing/reference/Local.List.Mode>,
    <https://developers.google.com/safe-browsing/reference/Local.Database>
