---
title: Design a Top-K Leaderboard
summary:
  List the most viewed videos of the last hour, day, and all time from billions
  of views. The hard parts are windows that slide and top lists that cannot be
  merged.
type: problem
status: reviewed
tags:
  [streams, stream-processing, distributed-systems, capacity-planning, caching]
last-verified: 2026-12-30
requires:
  - ../data-and-storage/stream-processing.md
---

# Design a Top-K Leaderboard

## TL;DR

- Write every view to a durable log. A **stream job counts exactly per video**,
  in one-minute and one-hour buckets.
- Give **all of one video's count to one worker**. Then each worker's top 100
  can be merged into the true top 100. Top lists of partial counts cannot.
- Serve a **ready-made list** that is rebuilt every few seconds, and **recount
  from stored views** every night to fix what the live path got wrong.
- The deciding requirement is scale with a sliding hour: 10 billion views a day.
  The set of videos is large but known, so exact counts fit in memory.
- Small traffic picks a plain sorted set. Keys without any limit, such as search
  phrases, pick approximate summaries.

## The problem

"Design the chart on a video site: the 100 most viewed videos in the last hour,
in the last day, and of all time."

A few words first. A _view_ is one event that says "somebody watched video 42 at
12:03". The _top K_ are the K items with the highest counts, and here K is 100.
A _window_ is the slice of time a count covers. The same design counts the most
used tags or the most searched phrases, with a different key.

Counting one video is easy. Three things make the chart hard:

- **There are too many views to look at twice.** You cannot reread a day of
  views each time someone opens the chart.
- **The windows move.** "The last hour" at 12:01 has lost the views of 11:00 and
  gained those of 12:00. A video can drop out of the chart without doing
  anything.
- **No single machine sees everything.** The counting is spread over many
  machines, and their answers must be combined correctly.

### Why top lists cannot simply be merged

The tempting design lets each machine count the views that reach it, report its
own top 100, and have one _merger_ add the reports. A part of the data held by
one machine is called a _shard_.

The trap is a video that is fairly popular everywhere. It can sit just below the
cut on every shard, and still have the largest total. The figure shows this with
three shards and a top 3.

```figure
name: topk-merge
alt:
  Three shards each hold view counts for twelve videos and send their largest
  counts to a merger. With lists of three, video V, which has the highest total,
  is never sent and is missing from the merged top three. Longer lists, a second
  round, or splitting by video ID change the result.
length: 3
guide:
  - "**Each column** is one shard's counts, highest first. **A framed row with
    ▸** is in the list that shard sends."
  - "**The merged table** adds only what was sent, and marks a count that is
    **low**. **The true table** adds everything."
  - "**Split by any server** spreads one video's views over all shards. **Split
    by video ID** gives each video to one shard."
  - "**Second round** asks every shard for the exact count of each video that
    some shard sent. A dashed row with ? was fetched that way."
  - "Start at length 3, where V is missing although it has the most views. Turn
    on the second round and see that it does not help. Turn it off, raise the
    length to 4 and 5, and finally switch the split to video ID."
```

_Figure: Lists of 3 from each shard do not contain enough to find the top 3.
Each video's whole count on one shard fixes that. Toy counts._

Every shard counted 50 views for V, just under its cut at 60. So the merger
never hears of V, and its chart says B, A, D. The true leader is V with 150,
ahead of A with 140 and B with 135. Longer lists help, but they promise nothing.
At length 4, V appears, but A stands below B because two shards kept back some
of A's views. At length 5 the order is right, and B's count is still too low.

Real products have the same limit. Apache Druid calls its "TopN" query
approximate, because each process returns only its own top 1,000 by
default[^druid]. Elasticsearch asks each shard for `size × 1.5 + 10` entries by
default, and says a count can still be partial[^elastic].

There are two honest fixes. The first is to **split by video ID**, so a video
lives on one shard and its count there is complete. A video in the true top 100
is then also in its shard's top 100. The second fix, for when you cannot choose
the split, is an algorithm called _TPUT_. Its result is exact for counts that
only add up[^tput].

1. Each shard sends its top K. The merger adds them and takes the K-th largest
   sum as a floor, because the true K-th total cannot be lower.
2. Each of the _m_ shards sends every item whose count is at least floor ÷ _m_.
   An item that no shard sends has a total below the floor, so it cannot win.
3. The merger asks for the exact counts of the remaining candidates.

In the figure, the third largest sum is 90, so each of the three shards must
send every video with at least 30 views. V has 50 on each, so it arrives. The
figure's "second round" skips step 2, which is why it cannot find V. The price
is three round trips, and the second can be large when counts are flat.

## Requirements

**It must** record each view and list the 100 most viewed videos of the last
hour, the last day, and all time. It must also publish a final chart for each
calendar day, remove views later judged fake, and hide a video on request.

**How well.** These are givens of the exercise:

- 10 billion views a day. The busiest moment is three times the average.
- 500 million videos exist. In a typical minute 1 million get a view, in an hour
  10 million, and in a day 50 million.
- A view shows in the live lists within one minute, in normal operation.
- The lists are read 10,000 times a second.
- A view may arrive up to 24 hours late, for example from a phone that was
  offline, and the final daily chart must include it.
- The final daily chart must be exact over the views we accepted, and we must be
  able to rebuild it.

**Out of scope** are the video player, deciding which views are fake, and charts
per country. So are recommending videos and the rank of a video outside the
top 100.

**Assumptions,** each worth saying aloud:

- _The live lists may be slightly off._ Nobody is paid from them, and they are
  replaced a few seconds later.
- _"Last hour" moves in one-minute steps._ Its edge is then wrong by less than a
  minute, which no visitor can see.
- _"Last day" moves in one-hour steps._ It covers the current hour and the 23
  before it, so between 23 and 24 hours. Hourly steps cut the stored buckets
  from 1,440 to 24.
- _Each view carries a random view ID and the time it happened._ The ID lets the
  recount drop a view that was sent twice. The live lists may count it twice. A
  second play of the same video is a new view with a new ID. Whether it counts
  is part of deciding which views are fake.

## Estimates

Each number below settles one decision.

**How many views?** A day has 86,400 seconds, so 10 billion ÷ 86,400 ≈ 116,000
views a second on average, and ≈ 347,000 at the peak.

_Decides:_ one machine cannot take the writes, so the counting is split.

**How much raw data?** We allow 100 bytes a view, so 1 TB a day. _Decides:_ raw
views go to cheap bulk storage, and no list is computed by reading them again.

**How much state for exact counts?** A _bucket_ is the count of one video in one
minute, hour, or day. We allow 50 bytes for one stored count.

| Kept                              | Counts             | At 50 bytes |
| --------------------------------- | ------------------ | ----------- |
| 60 minute buckets                 | 60 × 1 M = 60 M    | 3 GB        |
| 24 hour buckets                   | 24 × 10 M = 240 M  | 12 GB       |
| Running totals for hour and day   | 10 M + 50 M = 60 M | 3 GB        |
| Two day buckets, for late recount | 2 × 50 M = 100 M   | 5 GB        |
| All-time totals                   | 500 M              | 25 GB       |
| **Total**                         | **about 960 M**    | **48 GB**   |

_Decides:_ exact counts for every video fit in the memory and local disks of a
few dozen machines. This is the number that picks the design.

**How large is the answer?** 100 entries of about 100 bytes are 10 KB.
_Decides:_ compute each list once and copy it to readers. The arithmetic of this
page is in `scripts/experiments/top-k.ts`.

## Three solutions

All three share the two ends of the system, so settle those first.

**Taking in a view.** The player sends the view to an _ingest server_, a machine
that accepts events. The server checks it. It refuses a view more than 24 hours
old, and replaces a time in the future with its own clock. Then it appends the
view to a _log_, an append-only list kept on several machines that other
programs read at their own pace. [Kafka](../core-technologies/kafka.md) is one.
The log lets counting fall behind or restart without losing views. An _archiver_
also copies the log into [object storage](../core-technologies/amazon-s3.md),
which keeps large files cheaply.

**Serving a list.** No reader triggers any counting. The counting side builds
each list every few seconds and writes it, with a time stamp, to a
[key-value store](../core-technologies/redis.md). Such a store finds one value
by one key. Each API server keeps the lists in memory and fetches them again
every 5 seconds. So the load on the store does not grow with visitors. The page
shows "as of 12:04", so a stalled pipeline is visible.

**Correcting a list.** Every night a
[batch job](../data-and-storage/batch-processing.md), a program that reads a
fixed set of files and then stops, recounts a day from the archive. It keeps one
copy of each view ID, drops views judged fake, and **replaces** that day's
chart. It waits for the 24 hours by which a view may be late, so day D is final
during day D + 2. Replacing makes it safe to run twice. A video that must
disappear now goes on a _block list_. Publishing skips the videos on it, so
hiding one does not wait for a recount. Every top list on the way therefore
holds some spare entries, say 120, so 100 remain after the skips.

### Solution 1 — A sorted set updated on every view

A _sorted set_ keeps members ordered by a score, so you can read the highest
directly. [Redis](../core-technologies/redis.md) has one. Its `ZINCRBY` adds to
a member's score in O(log N) time, where N is the number of members[^zincrby].

**A view, step by step:**

1. A small program reads the view from the log.
2. It adds 1 to the video in three sorted sets: the minute in which the view
   happened, the hour, and all time. Redis deletes a minute or hour set after it
   leaves its window.
3. Every 10 seconds, the program asks Redis to add the last 60 minute sets into
   one set with `ZUNIONSTORE`[^zunion]. Then it reads the top 100.
4. It does the same with 24 hour sets for the day. The all-time set is already
   ordered, and it reads the top 100 at once.
5. It writes the three lists to the [key-value store](./key-value-store.md).

```mermaid
flowchart TD
    accTitle: A sorted set updated on every view
    accDescr: Ingest servers append views to a log. A consumer increments sorted sets in Redis, then periodically combines the time buckets and publishes the top lists.
    I[Ingest servers] --> L[(Log)]
    L --> C[Consumer]
    C -->|add 1| R[(Sorted sets per minute and hour)]
    R -->|combine, take top 100| C
    C --> P[(Published lists)]
    A[API servers] --> P
```

_Figure: Each view updates the ranking at once, and the windows are assembled
afterwards from buckets._

**Spreading it.** At the peak, three updates per view are about 1.04 million
commands a second. If one node takes 100,000, a given of the exercise, that is
11 nodes. A _hash function_ turns a video ID into a number that looks random,
and that number picks the node for the video's sets. So each node holds complete
counts, and the node lists merge exactly.

**The viral video.** All views of one video reach one node. The consumer should
add up one second of views and send one `ZINCRBY` with the sum.

- **Good at:** simplicity and freshness. You run a store you may already have,
  and reading the all-time list costs almost nothing.
- **Costs:** memory for every bucket, about 80 GB at an allowance of 100 bytes a
  member, plus the union results and copies on standby nodes. A replayed view is
  added twice, so only the nightly recount makes counts exact.
- **Breaks when:** the union gets large. The cost of `ZUNIONSTORE` grows with
  the total size of its inputs[^zunion]. Here each node's hour union reads about
  5.5 million entries, and its day union about 22 million. Redis serves requests
  on a single thread for the most part, so updates wait behind a slow
  command[^redis-latency]. At 100 times less traffic, the unions are far smaller
  and this design is a good one.

### Solution 2 — A stream job with exact counts

A [stream processor](../data-and-storage/stream-processing.md) is a program that
runs forever, reads events as they arrive, and keeps running results. It saves
its memory, called _state_, to durable storage at intervals, so a crashed worker
resumes. [Flink](../core-technologies/flink.md) is one.

**A view, step by step:**

1. A **pre-counter** reads the view from the log. It does not care which video
   it is, so the load stays even.
2. It adds up views per video and minute for one second, then sends one partial
   count, such as "video 42, 12:03, +317".
3. A hash of the video ID picks the **counter** that receives it, so every
   partial count of one video meets in one place.
4. The counter adds it to that video's minute, hour, and day buckets, its
   running hour and day totals, and its all-time total. A _running total_ is
   kept up to date: new views are added, and a bucket is subtracted when it
   leaves the window. If video 42 has 9,000 views in the last hour when 12:03
   begins, the 11:03 bucket leaves with its 400. The partial count adds 317, so
   the total is 8,917. Solution 1 would read all 60 minutes again.
5. Every 10 seconds each counter finds its own top 100 for each window and sends
   it to the **merger**.
6. The merger picks the top 100 of those candidates and publishes it.

```mermaid
flowchart TD
    accTitle: A stream job with exact counts per video
    accDescr: The log feeds pre-counters that add up views for one second. Partial counts are routed by video ID to counter workers holding time buckets. Each sends its top 100 to a merger that publishes the list.
    L[(Log)] --> P[Pre-counters: sum 1 s]
    P -->|by video ID| C1[Counters: buckets and totals]
    C1 -->|own top 100| M[Merger]
    M --> S[(Published lists)]
    L --> O[(Archive)]
    O --> B[Nightly recount]
    B --> S
```

_Figure: The load is spread before routing by ID, and the merge after it is
exact._

**Why the pre-counter?** Suppose one video takes 5% of peak traffic, about
17,000 views a second. Sent directly, they all hit one counter. With 20
pre-counters that each send one partial count a second, that counter receives 20
records a second for it. Flink calls this local-global aggregation, and its SQL
layer can do it when configured[^flink-tune]. The same problem appears with any
[hot key](./hot-key.md).

**Why not only a heap?** A _heap_ is a structure that keeps the 100 largest
ready. It is enough for all time, because a count there only grows between
corrections. A video can enter only when it receives a view, and after a
correction the counter scans once. In a moving window, counts also fall. Say the
videos ranked 100th and 101st have 9,000 and 8,900 views. The oldest minute
takes 400 from the first and none from the second, so the second passes it
without any new view. A heap that changes only on a view would miss that. So
each counter scans its running totals. With 20 counters, the hour scan covers
500,000 videos each. The day scan covers 2.5 million, and can run less often.

**Late views.** The job files each view under the time it happened, called
_event time_. A view 10 minutes late still reaches its minute bucket. One 3
hours late is too old for the last hour, so it reaches its hour and day buckets
and the day and all-time totals. Nothing has to decide that a minute is
finished. If you use an engine's ready-made windows instead, check their
lateness rules. Flink's windows drop late events by default, unless you set an
_allowed lateness_[^flink-windows].

**Crashes.** The job saves its state with its position in the log, so a replayed
view is not added twice
([how](../core-technologies/flink.md#exactly-once-and-what-a-sink-must-add)).
The merger writes whole lists, never "add 5", so writing twice is harmless. This
does not cover a phone that sends the same view twice. The log then holds two
copies, and only the nightly recount compares their view IDs.

**Correcting all-time counts.** The recount produces each video's final total up
to day D. Each counter loads the new base for its videos and adds its own counts
for the days after D. That is why it keeps two day buckets. The hour and day
lists need no repair, because wrong views leave them within a day.

- **Good at:** fresh, exact counts of the views it has seen, at full traffic. A
  peak of 347,000 views a second needs 18 workers if one takes 20,000, a given.
- **Costs:** a job that never stops and about 48 GB of state to save and
  restore.
- **Breaks when:** the number of distinct keys grows without bound, because
  state grows with it. It also freezes the lists if the job stalls.

### Solution 3 — Summaries at the edge, merged centrally

Here the ingest servers count, and they keep a small summary of fixed size
instead of one counter per video. Such a server is at the _edge_ of the system,
close to where views arrive. Assume 200 of them.

A
[_Count-Min sketch_](../data-and-storage/probabilistic-data-structures.md#count-min-sketch)
is a small grid of counters. Each video adds to one counter in each row, and its
estimate is the smallest of them. If video 42 has 317 views and shares its
counters with other videos, they may read 402, 331, and 350. The estimate is
then 331. It may count too high, never too low. With width ⌈e/ε⌉ and depth
⌈ln(1/δ)⌉, the excess is at most ε times all counted views, with probability at
least 1 − δ[^countmin]. That probability is for each video asked, so among
thousands of candidates a few may exceed the limit.

Two sketches with the same grid and hash functions merge by adding cell to
cell[^mergeable]. The sum is the sketch of all the views together, so no video
falls below a cut. In the first figure, V's three counts of 50 would all be in
the sum, and its estimate would be at least 150. But a sketch cannot list its
videos, so nobody would know to ask about V. Each edge server therefore also
keeps a _candidate list_ of its most viewed ones.

**A view, step by step:**

1. An ingest server adds the view to its sketch for the current minute. A view
   that happened earlier is rare, so the server keeps it as an exact count with
   its own minute.
2. If the video's estimate is above a threshold share of that minute's views so
   far, it joins the candidate list.
3. Every 30 seconds the server sends what it added since the last send: the
   grid, the exact late counts, and the list. Each send has a number, so the
   merger can ignore a repeat.
4. A central merger adds them into one sketch per minute. An hour is the sum of
   60 sketches, so it keeps a running sum and subtracts the expired minute. A
   day is built from 24 hourly sketches the same way. For all time, it keeps one
   sum with 8-byte counters that it never subtracts from.
5. It looks up every candidate in each sum, sorts, and publishes the top 100.
   For all time, it keeps the candidates with the largest estimates so far.

```mermaid
flowchart TD
    accTitle: Summaries built at the edge and merged centrally
    accDescr: Each ingest server keeps a sketch and a candidate list. A central merger adds the sketches, estimates every candidate, and publishes the top lists. Raw views still go to the log and archive for recounting.
    E[Ingest servers: sketch and candidates] -->|every 30 s| M[Merger: add sketches]
    M --> Q[Estimate each candidate]
    Q --> S[(Published lists)]
    E -->|raw views| O[(Log and archive)]
    O --> B[Nightly recount]
    B --> S
```

_Figure: The merger's memory depends on the sketch size, not on how many videos
exist. The raw views still travel, but nothing waits for them._

**How large must the sketch be?** We need the 100th place to be stable. Assume
views follow _Zipf's law_: the video at rank _r_ gets a share proportional to
1/_r_. Then the 100th of 10 million gets about 250,000 views an hour. We allow
an error of 1% of that, about 2,500, which is also the gap to the 101st. With
δ = 0.01, the grid is 453,826 wide and 5 deep, or 9.1 MB at 4 bytes a counter.
An hour of minute sketches is 545 MB, and the merger holds about 800 MB with the
day and all-time sketches.

**Who must be a candidate?** The 100th video has about 0.06% of all views. A
video with at least 0.04% of an hour's views has at least that share in some
minute on some server. Otherwise every part of its total would be below 0.04%.
So each server keeps every video above 0.04% of its own minute. In one server's
minute, only 2,500 videos can truly pass, since 2,500 × 0.04% is everything.

**What did it save?** Less than you may expect. 200 sketches of 9.1 MB, sent
whole every 30 seconds, are 60 MB a second. At the peak, the raw views are 35 MB
a second. Exact partial counts, at 20 bytes each, are at most 7 MB a second. The
sketch saves the merger's **memory**, not bandwidth, at this traffic. A sketch
with ten times the error would be ten times smaller, and then send 6 MB a
second.

Another family of summaries keeps a fixed number of counters for the heaviest
items only. _Space-Saving_ is one. With _m_ counters and _N_ events, it keeps
every item seen more than _N_/_m_ times and overcounts by at most that
much[^spacesaving]. Such summaries can also be merged while keeping their error
bound[^mergeable].

- **Good at:** fixed memory however many distinct keys there are, and no central
  shuffle of single views. A hot video costs nothing extra.
- **Costs:** counts are estimates, so ties near rank 100 can swap. You tune
  sketch size and threshold, and raw views still travel for the recount.
- **Breaks when:** the sketch is too small for the traffic, or someone needs an
  exact live count. An ingest server that dies loses up to 30 seconds of counts
  from the live lists. The merger must save its sketches to disk, or a restart
  empties the lists. The recount still has every view that reached the log.

## Comparison

A simulation shows how wrong a merge can be. It splits 2 million views of
100,000 videos over 10 shards, and half of each shard's views follow its own
taste. Merged lists of 100 found 94 of the true top 100. Lists of 1,000 found
99, yet 47 of the merged counts were still too low. Splitting by video ID was
exact. Added sketches of 5 × 2,000 counters, with 1,000 candidates a shard,
found 96.

| Requirement                  | 1. Sorted set             | 2. Stream job, exact     | 3. Edge sketches                      |
| ---------------------------- | ------------------------- | ------------------------ | ------------------------------------- |
| 347,000 views a second       | 11 nodes                  | 18 workers               | Counted on the ingest servers         |
| Sliding hour and day         | Large unions, they block  | Running totals and scans | Add and subtract sketches             |
| Live counts                  | Exact, unless replayed    | Exact for views seen     | Estimates, too low only after a crash |
| Late views                   | Added to the right bucket | Same                     | Added to the right sketch             |
| One hot video                | Batch the increments      | Pre-counters             | No extra work                         |
| Memory for counting          | About 80 GB               | About 48 GB              | About 800 MB at the merger            |
| Final daily chart            | Nightly recount           | Nightly recount          | Nightly recount                       |
| New, unlimited kinds of keys | Memory grows              | State grows              | Memory stays fixed                    |
| Parts to run                 | Log, consumer, Redis      | Log, stream job          | Ingest summaries, merger              |

## Recommendation

**Pick Solution 2.** Ten billion views a day with a sliding hour decides it.
Solution 1 must rebuild each window from millions of entries, in the same store
that is taking the writes. Solution 2 keeps running totals in workers built for
that. And the videos are a known set, so exact counts cost 48 GB, which is
little enough that estimating them buys nothing.

The final chart does not decide, because the recount serves all three.

**Choose differently when:**

- **Traffic is modest,** say 100 million views a day, a hundredth of ours. Use
  Solution 1, or even count in your database. Start there.
- **The keys have no limit,** such as search phrases or URLs. Exact state then
  grows with every new string, so keep summaries (Solution 3). See also how
  [search autocomplete](./search-autocomplete.md) ranks phrases.
- **Views arrive in many regions and the links between them are costly.** Count
  near the source and ship summaries, once you have checked that a summary is
  smaller than the raw events.
- **The live counts are money,** for example paid per view. Do not bill from any
  live path. Bill from the recount, as in the
  [ad click aggregator](./ad-click-aggregator.md).

## Failure modes

- **The stream job stops or falls behind.** The lists freeze or describe the
  past. Alert on the age of the list and on the delay between event time and
  now, and keep the log long enough to catch up.
- **One counter is slow or down.** A merge without its report drops all its
  videos. Keep each counter's last report, and show how old the oldest one is.
- **A bot inflates a video.** [Limit the rate](../reliability/rate-limiting.md)
  of views per user at ingest, block the video if needed, and let the recount
  remove the views.
- **The archive is incomplete.** The recount then produces a confident wrong
  answer. No later step corrects it, and it goes into both the final chart and
  the base of the all-time counts. Before it publishes, compare the number of
  views per hour with what the ingest servers report they accepted.

## In an interview

**Open with** four questions: How many events a day? Is the set of items
bounded? How fresh must the list be? Is anyone paid from the counts?

**Then go in this order:** the log, merging shard lists, counting by ID in time
buckets, serving the list, and late events. Bring up sketches last.

**Say it in one breath:** "I'll log each view and pre-count for a second. I'll
route by video ID into minute and hour buckets and merge each worker's top 100.
I'll serve that list from a cache and recount nightly."

**Expect these follow-ups:**

- _Count unique viewers instead of views._ Use a
  [HyperLogLog](../data-and-storage/probabilistic-data-structures.md#hyperloglog)
  per video and bucket, which costs far more memory than one number.
  HyperLogLogs can be merged but not subtracted, so build a window by merging
  the buckets inside it.

## Self-check

<details>
<summary>Ten shards each report their top 100. Why can the merged list be wrong?</summary>

A video can rank below 100 on every shard and still have one of the largest
totals. Its counts are never sent. Even a listed video can have a low total,
because shards where it missed the cut add nothing.

</details>

<details>
<summary>Why does splitting by video ID make the lists mergeable?</summary>

Each video's whole count is then on one shard. If a video is in the global top
100, fewer than 100 videos anywhere beat it, so fewer than 100 on its own shard
do. It is therefore in that shard's list.

</details>

<details>
<summary>A phone uploads views from 20 hours ago. Where do they show?</summary>

They are too old for the last-hour list. Their hour bucket still exists, so they
count in the day and all-time lists. The recount also adds them to the final
chart of the day they happened.

</details>

## Related

- [Stream Processing](../data-and-storage/stream-processing.md) — windows,
  watermarks, and late data in depth.
- [Bloom Filters and HyperLogLog](../data-and-storage/probabilistic-data-structures.md)
  — how the Count-Min sketch works and what it costs.
- [Design an Ad Click Aggregator](./ad-click-aggregator.md) — the same stream,
  where the counts are billed.

## Sources

[^druid]:
    Apache Druid. "TopN queries." Apache Druid documentation. Accessed
    December 2026. <https://druid.apache.org/docs/latest/querying/topnquery/>

[^elastic]:
    Elastic. "Terms aggregation." Elasticsearch reference. Accessed
    December 2026.
    <https://www.elastic.co/docs/reference/aggregations/search-aggregations-bucket-terms-aggregation>

[^tput]:
    Cao, Wang. "Efficient Top-K Query Calculation in Distributed Networks."
    PODC, 2004. <https://crypto.stanford.edu/~cao/topk.pdf>

[^zincrby]:
    Redis. "ZINCRBY." Redis documentation. Accessed December 2026.
    <https://redis.io/docs/latest/commands/zincrby/>

[^zunion]:
    Redis. "ZUNIONSTORE." Redis documentation. Accessed December 2026.
    <https://redis.io/docs/latest/commands/zunionstore/>

[^redis-latency]:
    Redis. "Diagnosing latency issues." Redis documentation. Accessed
    December 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/>

[^flink-tune]:
    Apache Flink. "Performance Tuning." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/table/tuning/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/operators/windows/>

[^countmin]:
    Cormode, Muthukrishnan. "An Improved Data Stream Summary: The Count-Min
    Sketch and its Applications." Journal of Algorithms 55(1), 2005.
    <https://www.cs.ox.ac.uk/people/graham.cormode/pubs/papers/cm-full.pdf>

[^mergeable]:
    Agarwal, Cormode, Huang, Phillips, Wei, Yi. "Mergeable Summaries."
    PODS, 2012. <https://users.cs.utah.edu/~jeffp/papers/merge-summ.pdf>

[^spacesaving]:
    Metwally, Agrawal, El Abbadi. "Efficient Computation of Frequent and Top-k
    Elements in Data Streams." ICDT, 2005.
    <https://www.cs.ucsb.edu/sites/default/files/documents/2005-23.pdf>
