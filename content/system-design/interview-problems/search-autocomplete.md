---
title: Design Search Autocomplete
summary:
  Suggest completions on every keystroke. Answers must arrive before the next
  key and still follow what people search now. That tension decides what to
  compute ahead.
type: problem
status: reviewed
tags: [caching, search, partitioning, stream-processing, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../core-concepts/database-indexing.md
  - ../core-concepts/caching.md
---

# Design Search Autocomplete

## TL;DR

- **Compute the answers before anyone asks**: each prefix's ten most popular
  completions, read from memory, plus a small fresh layer of trending queries.
- In the browser, **wait briefly and cache replies for two minutes**. **Never
  show a reply for text that is no longer in the box**.
- The deciding requirement is an answer before the next keystroke, at 70,000
  requests a second.
- For a small catalog, one database index is enough.

## The problem

"Design the drop-down under a search box. As someone types, it suggests whole
searches they might mean."

The text typed so far is the _prefix_. For the prefix `ca` the box might show
`cat food`, `calendar`, and `car rental`. A _query_ is a whole search that
someone submits, and a _suggestion_ is a query offered back.

Two demands pull against each other. An answer is useful only until the next
key, so you want to prepare it in advance. But when something happens in the
news, people type words that yesterday's prepared answer lacks.

## Requirements

**It must:**

- show up to eight suggestions for a prefix, most popular first,
- learn them from what people search,
- follow sudden interest,
- never show offensive or private text.

**How well.** These are givens of the exercise:

- 100 million searches a day, 20 characters long on average.
- A person typing presses a key every 200 ms (milliseconds, thousandths of a
  second).
- A suggestion is on screen before the next key, so within 200 ms, for 99
  keystrokes in 100.
- A newly popular query can appear within ten minutes.
- A removed suggestion disappears everywhere within five minutes.

**Out of scope:** the search results, and completing words in the middle of a
query.

**Assumptions,** each worth saying aloud:

- _Suggestions match from the start of the query._ `foo` finds `food near me`,
  not `dog food`. People type left to right, and this is far cheaper.
- _Two users may briefly see different lists._ A suggestion is a hint, so a
  two-minute-old copy misleads nobody.
- _Losing the drop-down is a small failure._ The person can still type the whole
  query, so showing nothing beats making them wait.
- _A network round trip takes 100 ms_ for an ordinary user on a slow link, such
  as a phone. A round trip is the time for a request to reach the server and the
  reply to come back. We cannot change it, so it comes out of the time budget
  first.

## Estimates

**How long may one answer take?** Of the 200 ms between two keys, the browser
waits 50 ms to see whether another key lands. The network takes 100 ms. The
remaining 50 ms covers our servers, drawing, and variation. So the servers must
answer 99 requests in 100 within 20 ms. A delay of 0.1 seconds is about the
limit at which a system feels instant[^nielsen]. Facebook's engineers also
reported that their suggestion box stuttered when it took more than 100 ms to
fetch a result[^fb]. With a 100 ms round trip, only a copy in the browser or
nearby can meet that.

Yusuf is typing `calendar`. At 0 ms he presses `a`, and at 50 ms the browser
asks for `ca`. With 100 ms of network and 20 ms of server time, the list arrives
at 170 ms and still has to be drawn. At 200 ms he presses `l`.

_Decides:_ there is no time to compute much per request.

**How many requests?** A day has 86,400 seconds.

- Searches: 100,000,000 ÷ 86,400 ≈ 1,160 a second.
- Keystrokes: 20 per search, so ≈ 23,000 a second.
- We assume the peak is three times the average, a guess to replace with a
  measurement: ≈ 70,000 a second.

This counts one request per keystroke. The 50 ms wait saves some, but only keys
closer than 50 ms apart, so we do not count on it.

_Decides:_ suggestions get twenty times the traffic of search itself and need
their own service.

**How much to store?** For [privacy](#removing-what-must-not-be-shown), keep
only queries that enough different people typed. We assume that 10 million
distinct queries pass. Each has 20 prefixes on average, so there are at most 200
million prefixes. The true count is lower, because `cat` and `car` share `c` and
`ca`. A stored answer is the prefix, ten suggestions of about 20 bytes, and
bookkeeping, so allow 300 bytes. 200 million × 300 bytes = 60 GB. The 10 million
queries alone are 200 MB.

_Decides:_ an answer for every prefix costs 300 times the raw text, and still
fits in the memory of a few servers.

## Three solutions

All three share the browser's side. It sends `GET /suggest?q=ca&lang=en` and
gets back the prefix and a list, under three rules.

**Wait before sending.** _Debouncing_ means holding an action until the input
has been quiet for a set time, so that a burst becomes one action[^debounce].
The box waits 50 ms after a key. A wait of 300 ms would save more requests, but
then no suggestion could arrive in time.

**Drop late replies.** Requests travel independently, so a slow one can finish
after a newer one. The box would then show suggestions for `c` under the text
`ca`. That is why every reply repeats its prefix, and the browser draws it only
if that prefix still equals the text in the box.

```mermaid
sequenceDiagram
    accTitle: A reply that arrives too late
    accDescr: The browser asks for c and then for ca. The reply for ca arrives first and is shown. The reply for c arrives afterwards and is ignored.
    participant B as Browser
    participant S as Service
    B->>S: q = c
    B->>S: q = ca
    S-->>B: list for ca
    Note over B: box holds ca, show it
    S-->>B: list for c
    Note over B: box holds ca, ignore it
```

_Figure: Replies may arrive in any order, so each is matched to the text now in
the box._

**Cache replies.** A _cache_ is a saved copy of an answer, reused instead of
asking again. The reply carries `Cache-Control: max-age=120`, so a copy may be
reused until it is 120 seconds old[^http]. The browser can then answer a
backspace from `car` to `ca` itself. A _content delivery network_
([CDN](../networking-and-security/cdn.md)) is a fleet of servers in many cities
that store copies of answers. It can share a copy among everyone nearby, and
time spent there counts toward the 120 seconds[^http]. A lifetime of an hour
would save more requests. But a removed suggestion would stay on screens for an
hour, because we cannot delete a browser's copy from our side.

### Solution 1 — A sorted index in a database

Keep one table in a relational database such as
[PostgreSQL](../core-technologies/postgresql.md): each query and its _score_, a
number for how popular it is lately.

An _index_ is a second, sorted copy of a column that lets the database jump to a
value without reading every row. The usual kind is a
[B-tree](../core-concepts/database-indexing.md#the-b-tree). Because it is
sorted, it keeps all queries that start with `ca` side by side, in one
continuous range. PostgreSQL can use it for `LIKE 'ca%'`, which means "starts
with `ca`". Unless the database uses the plain `C` sorting rules, you declare
the index with `text_pattern_ops`, which compares strings character by
character[^pg-ops].

**Answering `ca`:**

1. An application server, our program that receives requests, lowercases the
   prefix and escapes `%`, `_`, and `\`. `LIKE` would read the first two as
   wildcards and the last as its escape character[^pg-like].
2. It asks for queries `LIKE 'ca%'`, ordered by score, at most eight.
3. The database jumps to the first `ca` entry and reads **every** entry in the
   range. The index is in alphabetical order, so the best eight can be anywhere
   in it. The database returns them to the server, which sends them on.

Every five minutes a counting job reads the log of submitted searches and
updates the scores. Here and in Solution 2, it adds only queries that pass the
[privacy and block rules](#removing-what-must-not-be-shown).

**What the sort costs.** With 10 million queries spread evenly over 26 first
letters, `c` alone matches about 385,000 rows, and real letters are uneven.
Suppose reading and comparing a row takes a millionth of a second (a given).
Then `c` takes 385 ms against a budget of 20 ms, which covers only 20,000 rows.
An index by score only moves the problem. The database then walks down from the
most popular query until eight match. That is quick for `c`, but for a rare
prefix it reads nearly the whole table.

- **Good at:** freshness and simplicity. One `DELETE` removes a suggestion, and
  nothing needs rebuilding.
- **Costs:** work that grows with the number of matches, paid on every keystroke
  of every user.
- **Breaks when:** a prefix matches more than some tens of thousands of rows. A
  catalog of 100,000 product names is about 4,000 rows per letter, which is
  fine. Ten million queries are not.

### Solution 2 — A search engine's completion structure

A _search engine_ such as [Elasticsearch](../core-technologies/elasticsearch.md)
is a separate store built for finding text. Its _completion suggester_ is a
field type made for suggest-as-you-type: each entry has a text and a _weight_
that ranks it[^es-suggest]. The weight is our score.

It keeps the texts in an in-memory structure[^es-suggest] called an _FST_
(finite state transducer)[^es-blog], a compact relative of the trie. A _trie_ is
a tree with one node for every prefix that the strings share[^trie]. You read it
one character at a time, and everything below a node starts with that node's
text. Here is a trie of three queries with their scores:

```mermaid
flowchart TD
    accTitle: A trie of car, cat and cab
    accDescr: From the start one branch spells c then ca, which splits into cab with score 10, car with score 90 and cat with score 70. Each prefix node lists its two best queries.
    R((start)) --> C["c: car, cat"]
    C --> CA["ca: car, cat"]
    CA --> CB[cab 10]
    CA --> CR[car 90]
    CA --> CT[cat 70]
```

_Figure: The prefix is a path to follow, not something to search for. The list
kept at each node is what Solution 3 stores._

An FST also shares common _endings_ between words, which keeps it small. In a
2010 test for Lucene, the library inside Elasticsearch, 9.8 million terms took
69 MB[^fst].

**Answering `ca`:**

1. The application server sends the prefix to the search engine.
2. The engine follows `c`, then `a`, through the structure in memory, and takes
   the eight highest-weighted entries below that point.

**Updating.** The counting job writes each query as a document with its new
weight. The engine builds an FST for each _segment_[^es-blog], a batch of
documents that never changes once written[^es-merge]. New entries can appear
after the engine's next _refresh_, a periodic step that makes recent writes
searchable. Deleted entries are never shown[^es-suggest]. A rewrite of all 10
million every five minutes would be 33,000 writes a second, so rewrite only
scores that moved noticeably.

**Typos.** A _fuzzy_ query also accepts prefixes one or two edits
away[^es-fuzzy]. An edit is a character added, removed, changed, or swapped with
its neighbor[^es-suggest]. So `calendr` can still find `calendar`.

**Edge n-grams** are each word's leading pieces (`f`, `fo`, `foo`), indexed as
terms. They would instead match words anywhere in a query. The documentation
recommends the completion suggester when word order is fixed[^es-ngram], as it
is here.

- **Good at:** ready-made prefix lookup from memory, typo tolerance, and storing
  each query once instead of under every prefix.
- **Costs:** a second system to run and feed, and the engine still computes
  every keystroke. At an assumed 5,000 requests a second per machine, 70,000
  need 14 machines, each with a full copy.
- **Breaks when:** ranking must mix several signals per user, or request cost
  times traffic outgrows the cluster. The documentation also advises a single
  shard (one slice of the data) for speed. A set too large for one can be split,
  but each request then costs more[^es-suggest].

### Solution 3 — A precomputed list for every prefix

This solution does the work once per prefix instead of once per request. The
_top-k list_ of a prefix is its k best completions. We store k = 10 and show
eight, which leaves two spares for removals. This is the list at each node of
the trie above. There k is 2, so `c` and `ca` both hold `car` (90) and `cat`
(70), and `cab` (10) is on neither list. Without the lists, a request for `c`
has to visit all three queries to learn that. In a trie of 10 million queries it
would walk everything below `c`, the same cost that sank Solution 1. To serve
the list, you need no tree, because a lookup table from prefix to list makes one
request one lookup.

```mermaid
flowchart TD
    accTitle: Precomputed lists with a fresh layer
    accDescr: Search logs feed a daily batch job that writes lists for every prefix, and a stream job that finds trending queries. Suggestion servers load both and answer browsers through a content delivery network.
    L[Search log] --> Bt[Daily batch job]
    L --> St[Stream job]
    Bt -->|lists per prefix| S[Suggestion servers]
    St -->|trending queries| S
    S --> E[CDN]
    E --> B[Browser cache]
```

_Figure: The heavy work happens before anyone types._

**The batch build.** The system logs every _submitted_ search with its time,
language, and user identifier. It does not log keystrokes, or half-typed text
would become a suggestion. A
[batch job](../data-and-storage/batch-processing.md) is a program that processes
a finished set of data. This one runs once a day and:

1. Counts each query over the last 30 days, halving a day's weight for every
   week of age, so last week beats last month. A hundred searches from a week
   ago count as 50, and from two weeks ago as 25. At 200 bytes a search the log
   grows 20 GB a day, which is too much to recount inside the serving database.
2. Drops queries that too few people typed, or that are blocked.
3. Hands each remaining query to each of its prefixes and keeps the ten best per
   prefix.
4. Writes the table as files that are never edited afterwards.

Each server loads the new files beside the old table, then switches in one step,
so no request sees half a table. A bad build is undone by loading yesterday's.

**The fresh layer.** A daily build is up to a day behind. Twitter met this gap
in its related-query suggestions. Jobs over hourly logs delivered results hours
late, against a target of ten minutes, so in-memory processing of the live
stream replaced them[^twitter]. Words move fast. After Steve Jobs died, "steve
jobs" went from almost nothing to 15% of Twitter searches[^twitter].

So we add a [stream job](../data-and-storage/stream-processing.md), a program
that processes events as they arrive. It counts searches over the last five
minutes (a [window](../data-and-storage/stream-processing.md#windows)). A query
whose count is far above its usual level is _trending_. Once a minute the job
sends every suggestion server the trending queries that pass the same privacy
and block rules. There are a few thousand at most, so each server can hold them
all in a small trie. You could update the big table instead. But then you would
rewrite the lists of every prefix of each new query on every copy. You could
also no longer roll the table back as a file.

**Answering `ca`:**

1. The browser checks its cache, then the CDN checks its copy. Either hit ends
   the request.
2. A suggestion server looks `ca` up in the table.
3. It looks `ca` up among the trending queries.
4. It merges the two, drops anything on the block list, and returns the best
   eight.

The cable car in a city stops at 09:00, and hundreds of people search for
`cable car closed`. Last night's table has no such query under `ca`. The stream
job sees the jump in its five-minute window and publishes the query by 09:06.
Copies made just before that lapse by 09:08. From then on, anyone who types `ca`
can get it, and the big table did not change.

**Typos.** The table knows only exact prefixes. But the batch job can find
common misspellings, which are close in edit distance (the number of character
changes) to a far more popular query. It can then store the right list under the
wrong prefix too. Twitter ran such a batch job for spelling
correction[^twitter].

**Splitting the table.** One server could hold 60 GB, but smaller pieces load
and restart faster. So we use four _partitions_ (parts of 15 GB), each on three
servers. At an assumed 10,000 requests a second per server, 12 servers carry
120,000, which is above the peak even if the CDN answers nothing. A split by
first letter would be uneven, since far more searches start with `s` than with
`x`. Each request asks for one exact prefix. So you _hash_ the whole prefix
(turn it into an evenly scattered number) and pick the partition from that
number. See
[choosing a shard key](../core-concepts/sharding.md#choosing-a-shard-key). A
design that walks one large trie would instead split it into ranges of prefixes,
sized by measured traffic.

Hashing does not remove a _hot prefix_. People ask for a one-letter prefix far
more than for any long one, and all those requests go to one partition. A
26-letter alphabet has only about 700 one- and two-letter prefixes. So every
server keeps all of them, and the CDN's copies of them are in constant use.

- **Good at:** speed and load. A request is a memory lookup and a short merge,
  and some never reach us.
- **Costs:** 60 GB of prepared answers per copy, and two pipelines to run.
- **Breaks when:** lists depend on who is asking, since nothing can be
  precomputed for every person. A failed build also leaves yesterday's lists in
  service.

## Comparison

| Requirement             | 1. Database index         | 2. Completion suggester     | 3. Precomputed lists          |
| ----------------------- | ------------------------- | --------------------------- | ----------------------------- |
| Server answers in 20 ms | No for short prefixes     | Yes, computed each time     | Yes, one lookup               |
| 70,000 requests/s       | No                        | About 14 machines (assumed) | 12 machines, less with a CDN  |
| New trend within 10 min | Yes, at the next count    | Yes, at the next count      | Yes, through the fresh layer  |
| Removal within 5 min    | Delete, then copies lapse | Delete, then copies lapse   | Block list, then copies lapse |
| Typos                   | None                      | Fuzzy queries               | Only prepared corrections     |
| Memory                  | Database cache            | Compact                     | 60 GB per copy                |
| Parts to run            | Database, counting job    | Cluster, counting job       | Two jobs, servers, CDN        |

Copies lapse within 120 seconds. A trend in Solution 3 takes at worst 5 + 1 + 2
minutes (window, publishing, caching).

## Recommendation

**Pick Solution 3.** The time budget at this traffic decides it. Only here does
a request cost the same however many queries match, so the shortest, busiest
prefixes are as cheap as any. It is the most work to build, but the team pays
that price once, not on every keystroke.

**Choose differently when:**

- **The list is small**, such as the products of one shop. Start with Solution
  1, which needs no new system.
- **Elasticsearch already runs, traffic is moderate, and typos matter.** Pick
  Solution 2.
- **Results differ per user**, such as searching one's own contacts. A shared
  precomputed list is useless, so use an index filtered by owner.

### Removing what must not be shown

Suggestions repeat what people typed to everyone else, which creates two risks.

**Private text.** Someone may submit a password, an address, or a name with an
illness. So we keep a query only if at least 50 _different_ people typed it in
the window (a given to tune). A friend's address that Yusuf searches for 60
times still comes from one person, so it stays out. If you counted searches
instead, it would pass, and one person could promote anything by repeating it.
An exact count of users takes a set of users per query.
[HyperLogLog](../data-and-storage/probabilistic-data-structures.md#hyperloglog),
a structure that estimates how many different items it has seen, saves memory at
the price of some error near the threshold. Also reject text shaped like an
email or a phone number. None of this is a guarantee, because someone who adds
fake users to the log can attack such "at least _n_ users" rules[^gotz].

**Offensive text.** Popular is not the same as acceptable. A _block list_ of
words and queries applies in the build, and again when answering, because
waiting for the next build breaks the five-minute rule. Automated classifiers
and people both add to it. Google describes the same two levels. Its systems try
to stop violent, hateful, or sexual predictions, and its teams remove what gets
through[^google].

### Personalization

As an extension, Google says its predictions consider language, location,
trends, and past searches[^google]. Each language and region gets its own table,
and the URL names it, so it is part of the CDN's
[cache key](../networking-and-security/cdn.md#the-cache-key). The cache key is
how the CDN tells one saved copy from another. Past searches can stay in the
browser, which puts the matching ones on top, so shared replies remain
cacheable. If the server ranked per user, every reply would be private.

## Failure modes

- **The batch build fails or produces nonsense.** A bad build would reach
  everyone. Before switching, compare each build's size and top queries with the
  last one. Keep the old files, and alert.
- **Someone floods searches to promote a phrase.** The distinct-user threshold
  raises the cost, and so do [rate limits](../reliability/rate-limiting.md). The
  fresh layer needs them most, as it acts within minutes.
- **A partition is down.** The browser shows nothing and does not retry. People
  can still type.
- **The stream job stops.** Lists stay correct but miss the news. Expire
  trending entries so an old trend does not linger.
- **A crowd types the same thing.** The CDN and three servers share the load.
  See [One Key Gets Most of the Traffic](./hot-key.md).
- **Suggestions feed themselves.** A picked suggestion ranks higher still, so
  weigh picks less than typed searches.

## In an interview

**Open with** three questions: Is the list a small catalog or everything people
type? How fresh must it be? Is it the same for everyone? Then go from the time
budget and the request rate to the design.

**Say it in one breath:** "The reply has to beat the next keystroke, so I
precompute the top ten for every prefix from the search logs, serve it from
memory behind a CDN, and merge in a small stream-built list of trending
queries."

**Expect these follow-ups:**

- _Why not update the trie on every search?_ Each search could change the lists
  of about 20 prefixes on every copy while they are being read.

## Self-check

<details>
<summary>Why can the alphabetical index not return just the best eight?</summary>

It orders entries by text, so the matches form one range, but popularity is
scattered inside it. The database must read the whole range to know which eight
are best.

</details>

<details>
<summary>The browser waits 300 ms instead of 50 ms. What is gained and lost?</summary>

You send fewer requests, because only longer pauses send one. But the wait alone
exceeds the 200 ms budget, so no reply beats a steady typist's next key.

</details>

<details>
<summary>Why does a query need many different people before it is suggested?</summary>

A suggestion shows what one person typed to everyone else, so private text must
not slip through. Counting users instead of searches also stops one person from
promoting a phrase by repeating it. It is no guarantee, because someone can add
fake users to the log.

</details>

<details>
<summary>Why keep trending queries out of the big precomputed table?</summary>

Updating the table would rewrite the lists of every prefix of each new query on
every copy. You could also no longer roll the table back as a file. The trending
set is only a few thousand queries, so each server can hold it in a small trie
and merge it into the answer.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the staleness behind the two-minute
  lifetime.
- [Stream Processing](../data-and-storage/stream-processing.md) — windows and
  late events behind the trending layer.
- [Design a Top-K Leaderboard](./top-k.md) — counting the most popular items as
  events stream in.
- [Design an Autocomplete Box](../../frontend-engineering/interview-problems/autocomplete-box.md)
  — the browser side of this system.

## Sources

[^nielsen]:
    Nielsen. "Response Times: The 3 Important Limits." Nielsen Norman
    Group, 1993.
    <https://www.nngroup.com/articles/response-times-3-important-limits/>

[^fb]:
    Adams. "The Life of a Typeahead Query." Engineering at Meta, 2010.
    <https://engineering.fb.com/2010/05/17/web/the-life-of-a-typeahead-query/>

[^debounce]:
    Mozilla. "Debounce." MDN Web Docs Glossary.
    <https://developer.mozilla.org/en-US/docs/Glossary/Debounce>

[^http]:
    Fielding, Nottingham, Reschke. "HTTP Caching." RFC 9111, sections 4.2 and
    5.2.2.1, IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9111.html>

[^pg-ops]:
    PostgreSQL Global Development Group. "Operator Classes and Operator
    Families." PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/indexes-opclass.html>

[^pg-like]:
    PostgreSQL Global Development Group. "Pattern Matching." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/functions-matching.html>

[^es-suggest]:
    Elastic. "Suggester examples." Elasticsearch Reference.
    <https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-suggesters>

[^es-fuzzy]:
    Elastic. "Common options." Elasticsearch Reference.
    <https://www.elastic.co/docs/reference/elasticsearch/rest-apis/common-options>

[^es-blog]:
    Reelsen. "You Complete Me." Elastic Blog, 2013.
    <https://www.elastic.co/blog/you-complete-me>

[^es-merge]:
    Elastic. "Merge settings." Elasticsearch Reference, 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/index-settings/merge>

[^es-ngram]:
    Elastic. "Edge n-gram tokenizer." Elasticsearch Reference.
    <https://www.elastic.co/docs/reference/text-analysis/analysis-edgengram-tokenizer>

[^trie]:
    Black. "trie." Dictionary of Algorithms and Data Structures, NIST.
    <https://xlinux.nist.gov/dads/HTML/trie.html>

[^fst]:
    McCandless. "Using Finite State Transducers in Lucene." Changing Bits, 2010.
    <https://blog.mikemccandless.com/2010/12/using-finite-state-transducers-in.html>

[^twitter]:
    Mishne, Dalton, Li, Sharma, Lin. "Fast Data in the Era of Big Data:
    Twitter's Real-Time Related Query Suggestion Architecture."
    arXiv:1210.7350, 2012. <https://arxiv.org/abs/1210.7350>

[^google]:
    Google. "How Google autocomplete predictions work." Google Search Help.
    <https://support.google.com/websearch/answer/7368877>

[^gotz]:
    Götz, Machanavajjhala, Wang, Xiao, Gehrke. "Publishing Search Logs: A
    Comparative Study of Privacy Guarantees." arXiv:0904.0682, 2009.
    <https://arxiv.org/abs/0904.0682>
