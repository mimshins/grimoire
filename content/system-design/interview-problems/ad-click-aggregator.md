---
title: Design an Ad Click Aggregator
summary:
  Count clicks per ad per minute, for dashboards that must be fresh and invoices
  that must be exact. The hard parts are clicks that arrive twice or late, and
  one ad that gets a huge share of them.
type: problem
status: reviewed
tags: [distributed-systems, streams, stream-processing, messaging, idempotency]
last-verified: 2026-12-30
requires:
  - ../data-and-storage/stream-processing.md
  - ../core-concepts/message-queues.md
---

# Design an Ad Click Aggregator

## TL;DR

- **Record the click before sending the visitor on**, in a replicated log. Every
  number comes from that log, so we never bill a click that is missing from it.
- **Count in two ways.** A stream job updates per-minute totals within seconds,
  for dashboards. A daily batch job recounts from the stored raw clicks, and we
  bill only that recount.
- **Give every ad view a signed ID.** A click carries it, so the server refuses
  a forged click and we count a repeated one once.
- The deciding requirement is money. A bill must include clicks that arrived
  late, leave out clicks later judged invalid, and be able to show why.

## The problem

"Design a system that counts clicks on ads. Advertisers watch a dashboard of
clicks per ad, minute by minute, and pay for each click. We also want the 100
most clicked ads."

Some words first. An _ad_ is one creative, such as a banner, that an
_advertiser_ pays to have shown. Each time it is shown to someone is one
_impression_. A _click_ on that impression takes the visitor to the advertiser's
site. Our system sits in the middle, so it notes the click and then sends the
browser on.

Counting here is hard because the two readers of the count want opposite things:

- The **dashboard** wants numbers that are at most a minute old. An advertiser
  who sees a broken campaign wants to stop it now.
- The **bill** wants numbers that are exact. If you charge a click twice, you
  take money the advertiser does not owe. If you lose a click, you give away
  money you earned.

The input also misbehaves. A click can arrive **twice**. The visitor may double
click, or a server may resend after a timeout without knowing that the first
copy got through. It can also arrive **late**. For example, a click server that
loses its connection to the rest of the system holds its clicks and sends them
an hour later. A minute that looked finished was not.

## Requirements

**It must:**

- redirect a clicking visitor to the advertiser,
- show clicks per ad per minute over any chosen time range,
- list the 100 most clicked ads over the last hour or day,
- produce each advertiser's billable clicks per day.

**How well.** These are givens of the exercise:

- 1 billion clicks a day, on 2 million active ads.
- A click shows on the dashboard within one minute, in normal operation.
- A day's bill may be produced three days after the day ends. It then counts
  every valid click exactly once.
- 10,000 dashboards may be open at once, each refreshing once a minute.
- A visitor is redirected even when the counting system is down.

**Out of scope:** choosing which ad to show, the auction that sets a click's
price, payments, and the machine learning that detects fraud. We assume that a
fraud detector exists. It can label a click invalid, possibly days later.

**Assumptions,** each worth saying aloud:

- _One impression is billed at most once._ A second click on the same banner is
  usually a slip of the finger. Industry guidelines allow this rule, and also
  one that counts a repeat after a short pause[^mrc]. We pick the simpler one.
- _We do not bill a click more than 24 hours after its impression._ The same
  guidelines require some age limit on the impression[^mrc]. A day is our
  choice, and it bounds how long we must remember IDs.
- _The dashboard may be slightly wrong, the bill may not._ An advertiser steers
  by the trend of the dashboard, so a few clicks change no decision. The
  dashboard labels today's figures "estimated".
- _Minutes and days mean the time the click happened, in UTC,_ not the time we
  processed it. Otherwise a delay in our own system would move clicks, and
  money, from one day to the next.

## Estimates

**How many clicks?** A day has 86,400 seconds, so 1,000,000,000 ÷ 86,400 ≈
11,600 clicks a second on average. We assume the busiest moment is five times
that, a guess to replace with a measurement: ≈ 58,000 a second.

**How much raw data?** We allow 500 bytes a click: IDs, times, address, browser
description, and a signature. That makes 500 GB a day, and at the peak 58,000 ×
500 bytes = 29 MB a second. We assume ninety days is long enough for billing
disputes. Ninety days is 45 TB before compression and copies.

_Decides:_ raw clicks go to cheap bulk storage, and no dashboard should read all
of them.

**How much smaller are totals?** A _pre-aggregate_ is a total computed ahead of
the question: one row per ad per minute holding a count. An ad with no clicks in
a minute has no row. Assume that in a typical minute 200,000 of the 2 million
ads get a click, and in a typical hour 1 million do:

| Stored                  | Rows a day                 | Times fewer than raw clicks |
| ----------------------- | -------------------------- | --------------------------- |
| Raw clicks              | 1 billion                  | 1                           |
| One row per ad per min. | 200,000 × 1,440 = 288 mil. | about 3.5                   |
| One row per ad per hour | 1,000,000 × 24 = 24 mil.   | about 42                    |

A row of ad ID, time, and count is about 50 bytes. So the minute rows take 14 GB
a day, 35 times less than the raw data.

_Decides:_ minute rows alone do not shrink the row count much, because most ads
get only a few clicks a minute. Keep hourly rows too for long time ranges.

**How many reads?** 10,000 dashboards ÷ 60 seconds ≈ 170 queries a second.

## Three solutions

All three start the same way, so settle the click itself first.

**The ad carries a signed token.** When the ad server shows an ad, it creates a
random _impression ID_. It puts that ID, with the ad ID, the price, and the
time, into the click link. It also adds an
[HMAC](../networking-and-security/hashing-encoding-encryption.md#hmac), a short
code computed from those fields and a secret key. Nobody without the key can
produce the code for altered fields[^hmac]. Without it, anyone could type a link
that names a competitor's ad and run up its bill.

**The click server records the click in a durable log.** A _log_ here is an
append-only list of messages kept on several machines. Many programs can read
from it, each at its own pace. [Kafka](../core-technologies/kafka.md) is a
common one. Kafka splits a log into _partitions_, independent sublists that
different machines handle.

1. The visitor clicks. The browser asks our _click server_ for the link.
2. The server checks the HMAC and refuses a link that fails. It also checks the
   token's age. It still redirects a click that is too old, but marks it not
   billable.
3. It looks up the advertiser's address by ad ID in memory and never takes it
   from the link. Otherwise anyone could use our domain to send visitors
   anywhere. It then builds a click record stamped with _its own_ clock, since a
   visitor's device clock may be hours wrong.
4. It appends the record to Kafka and waits until the copies have it. In Kafka a
   message is _committed_ once every in-sync copy has applied it, and waiting
   for that can take on the order of 10 ms[^kafka].
5. It answers **302**, a response that means "go to this other address for now",
   and the browser loads the advertiser's page.

```mermaid
sequenceDiagram
    accTitle: A click is logged, then redirected
    accDescr: The click server verifies the token, appends the click to the log and waits for the acknowledgement, then redirects the browser. If the log does not answer in time the click is written to local disk instead and sent later.
    participant B as Browser
    participant C as Click server
    participant K as Log
    participant D as Local disk
    B->>C: click link with token
    C->>C: check signature and age
    C->>K: append click
    alt committed in time
        K-->>C: ok
    else no answer in 100 ms
        C->>D: save to send later
    end
    C-->>B: 302 to advertiser
```

_Figure: The visitor waits for one durable write and never for counting. A
broken log costs a delay in the numbers, not a lost visitor._

Why wait for the log? A server that answers first and crashes before logging
loses a click. The advertiser received that visitor and will never pay for it.
The server gives up after 100 ms, ten times that wait, and saves the click to
disk. You lose such clicks only if that disk dies, but they arrive late, and
every solution must handle that. A hash of the impression ID picks the
partition, which spreads even a very popular ad evenly.

### Solution 1 — Store raw clicks, count when asked

Load every click into a _column store_, a database that keeps each column's
values together, so a query reads only the columns it names. It is built for
[analytical queries](../data-and-storage/oltp-vs-olap.md), ones that read
millions of rows to produce a few numbers.
[ClickHouse](../core-technologies/clickhouse.md) is one.

A _loader_ reads the log and inserts clicks in batches every few seconds. The
store sorts the table by ad ID and time, so one ad's clicks sit together.

```mermaid
flowchart TD
    accTitle: Raw clicks counted at query time
    accDescr: Click servers append to the log. A loader inserts raw clicks into a column store, which dashboards and the billing query read.
    C[Click servers] --> K[(Log)]
    K --> L[Loader]
    L --> S[(Column store: raw clicks)]
    Q[Dashboard] -->|count now| S
    B[Billing query] -->|count after 3 days| S
```

_Figure: There is one copy of the truth and no derived number that could
disagree with it._

**A dashboard request** asks for one ad over one day. The store finds that ad's
rows, groups them by minute, and counts _distinct impression IDs_ rather than
rows. A click loaded twice, or repeated within its minute, still counts once. It
is not enough to count rows and hope that something removed the duplicates
earlier. ClickHouse can replace rows with equal keys in the background, but you
cannot plan when. So it does not guarantee that no duplicates
remain[^ch-replace].

**A late click** needs nothing special. The loader inserts it when it arrives,
under the time it happened, and the next query includes it.

**Top 100** groups all clicks in the range by ad, counts, sorts, and keeps 100.
For the last day that query reads 1 billion rows. So compute it once every few
seconds and serve the stored answer to everyone.

**The bill** is a similar count over one day, run three days later. It counts an
impression only on the day of its first click, so a double click across midnight
is billed once. It leaves out clicks marked not billable, and impressions that
the fraud detector marked.

- **Good at:** simplicity and correctness. There is no state to lose, late data
  takes care of itself, and a new question needs only a new query.
- **Costs:** every query recomputes its answer from raw rows, so query work
  grows with traffic. A viral ad with a fifth of the day's clicks makes its
  dashboard read 200 million rows each minute.
- **Breaks when:** dashboards and long ranges multiply until queries fall behind
  the inserts.

### Solution 2 — Count as clicks arrive, store minute totals

In Solution 1, the viral ad's dashboard reads its 200 million rows again every
minute, although nearly all of them were there a minute ago. One day of minute
totals for that ad is at most 1,440 rows.

A [stream processor](../data-and-storage/stream-processing.md) is a program that
runs forever, reads events as they arrive, and keeps running totals in memory
and on local disk. [Flink](../core-technologies/flink.md) is one. It does the
counting once, so queries read small totals.

```mermaid
flowchart TD
    accTitle: A stream job writes per-minute totals
    accDescr: Click servers append to the log. A stream job drops duplicate impression IDs, counts per ad per minute, and writes totals to a store that dashboards read.
    C[Click servers] --> K[(Log)]
    K --> D[Drop duplicates by impression ID]
    D --> W[Count per ad per minute]
    W --> S[(Totals: minute and hour rows)]
    Q[Dashboard] --> S
```

_Figure: The expensive work happens once per click, not once per question._

**Dropping duplicates.** The job remembers every impression ID it has seen. Each
ID always goes to the same worker, so two copies meet there. The memory must
have a limit, so an ID expires after 48 hours, twice the billing age limit.
Flink calls what a job remembers _state_, and it can give state a time to
live[^flink-state]. At 1 billion a day and about 50 bytes each, that is 100 GB,
spread over the workers and kept on their disks.

**Which minute?** The job uses _event time_, the click server's stamp, not
_processing time_, the moment the job happens to read it
([why](../data-and-storage/stream-processing.md#event-time-and-processing-time)).
A one-minute slice of event time is a _window_.

**When is a minute finished?** You never know for certain. A
_[watermark](../data-and-storage/stream-processing.md#watermarks)_ is the job's
estimate that no more clicks older than some time are coming. We set it 30
seconds behind the newest click seen, which is enough for ordinary delays
between servers. A longer wait catches more stragglers, but it confirms every
minute later. Also, one partition with no traffic can hold the watermark still.
So the job must mark it idle, which means the watermark stops waiting for
it[^flink-watermarks].

If the job waited for the watermark before showing anything, it would break the
one-minute promise, because a click at 12:00:00 would appear after 12:01:30. So
the job writes each window's running total **every 10 seconds**, long before the
window is final. One billing team at Google had serious trouble when stragglers
held their watermark back[^dataflow].

**Late clicks.** Flink drops a click if the watermark has already passed the end
of its window, unless the window has an _allowed lateness_. This is extra time
during which a late event reopens the window and emits a corrected
total[^flink-windows]. We allow one hour. The job sends anything later to a
separate "too late" output, so that click is counted somewhere and not silently
lost.

Follow one click on ad 42, stamped 12:00:20. What happens to it depends on when
it reaches the job:

- **At 12:01:10,** the window is still open. The click is in the next running
  total.
- **At 12:20,** the watermark has passed, and the total stood at 16. The window
  reopens and emits 17, so a past minute on the dashboard changes.
- **At 14:00,** the hour is over. The dashboard stays at 16, and only the "too
  late" output knows about this click.

**Writing totals.** Each write says "ad 42, 12:00, total 17", never "add 1".
After a crash the job restarts from its last saved copy of its state. It then
reads the log again from there, so it produces some writes a second time. If the
saved copy says 15, the job reads the last two clicks again and writes "total
17" again, which is harmless. With "add 1", the store would now say 19
([what a sink must add](../core-technologies/flink.md#exactly-once-and-what-a-sink-must-add)).

**The viral ad.** All of one ad's clicks go to one counting worker, which can
fall behind while others idle. _Key salting_ splits the key. Each worker counts
`(ad 42, part 0..15)`, with the part chosen from the impression ID, and a second
step adds the 16 partial counts. If the ad takes a fifth of peak traffic, 11,600
clicks a second, each part carries about 725. Salt only measured hot ads,
because the extra step costs a
[shuffle](../data-and-storage/batch-processing.md#the-shuffle) for every one. A
shuffle sends records over the network from one set of workers to another.

**Top 100.** The job splits totals across machines by ad ID, so each ad's whole
count is on one machine. Each machine picks its own top 100 and a coordinator
[merges those lists](./top-k.md#why-top-lists-cannot-simply-be-merged), which
gives the exact answer. "Last hour" sums 60 minute rows per ad, about 12 million
rows. Splitting by _time_ instead would break this, because an ad ranked 101st
everywhere could be first overall. With far more keys than we have, such as
every search phrase, you would keep an approximate
[Count-Min sketch](../data-and-storage/probabilistic-data-structures.md#count-min-sketch).
It is a small table of counters in fixed memory, which may overcount but never
undercounts. But 2 million counters fit easily, so we stay exact.

- **Good at:** fresh numbers and cheap reads, however many clicks there are.
- **Costs:** a job that never stops, with 100 GB of state to save and restore.
  If it stalls, dashboards freeze, so show "data up to 12:04" beside them.
- **Breaks when:** a click is more than an hour late, a duplicate arrives after
  its ID expired, or a bug miscounts. To fix a bug, run the corrected job again
  over the log into a new table
  ([Kappa architecture](../data-and-storage/stream-processing.md#kappa-architecture))[^kreps].
  This works only as far back as you keep the log.

### Solution 3 — Stream for the dashboard, batch for the bill

The click that reached Solution 2 at 14:00 was valid, and the advertiser got the
visitor, but no total includes it. A bill needs a count that can wait for such
clicks.

Keep Solution 2 and add a second path from the same log. An _archiver_ copies
every raw click into [object storage](../core-technologies/amazon-s3.md), a
service that keeps large files cheaply. It groups the clicks by the hour each
one _arrived_. A [batch job](../data-and-storage/batch-processing.md) runs over
a fixed set of files and then stops, and here it recounts each day. We bill its
result, not the result of the stream.

```mermaid
flowchart TD
    accTitle: Fresh stream totals and a billing recount
    accDescr: The log feeds a stream job that writes dashboard totals and an archiver that stores raw clicks. A daily batch job recounts from the archive into billing totals and compares them with the stream totals.
    K[(Log)] --> J[Stream job]
    J --> F[(Dashboard totals)]
    K --> A[Archiver]
    A --> O[(Raw click files)]
    O --> B[Daily batch recount]
    B --> M[(Billing totals)]
    F --> R[Compare]
    M --> R
```

_Figure: The two paths share only the log, so a fault in the stream job cannot
reach the invoice._

**The recount for day D**, step by step:

1. Read the files that arrived from day D − 1 to day D + 3. A late click sits in
   a later folder than the day it happened. The two copies of a duplicate may
   also fall on both sides of midnight.
2. Keep one click per impression ID, the earliest.
3. Keep those whose event time falls in day D and within 24 hours of the
   impression.
4. Remove clicks that the fraud detector or robot filters marked invalid. The
   job now has days of hindsight that the stream never had. Guidelines require
   such filtering before a click counts[^mrc].
5. Sum per ad, and **replace** day D's billing rows in one step.

A visitor double-clicks around midnight. The first click happens and arrives at
23:59:59 on day D − 1, the second at 00:00:01 on day D. The run for day D sees
both, keeps the first, and then discards it, because it belongs to the day
before. A run that read only day D's files would see one innocent click, and we
would bill the impression on both days.

Because the job replaces rows instead of adding to them, it is safe to run again
([idempotent jobs](../data-and-storage/batch-processing.md#idempotent-jobs-and-backfills)).
So it runs for day D after each of the next three days, and the third run is the
bill. If a click server was offline for two days, a later run picks up its
clicks without anyone doing anything.

**Reconciliation** means comparing two records of the same facts and explaining
the difference. Each run notes, per ad, the late clicks it added and the invalid
ones it removed. Any remaining gap from the stream's total should be near zero.
We alert above 0.1%, a starting threshold to tune. Before you close a day, also
confirm that every click server has sent its local file. If one has not, the
recount is precisely wrong.

**Corrections after the invoice.** Nobody edits a closed bill. Fraud found later
becomes a new negative entry, a credit, so the history still explains the
original figure. Google's Mesa warehouse handles fraudulent clicks this way,
with negative values that offset earlier ones[^mesa].

- **Good at:** both readers: a dashboard seconds old, and a bill that includes
  late clicks and can be recomputed for an audit.
- **Costs:** the counting rules exist twice, once per engine, and they must
  agree. People often call this shape the
  [Lambda architecture](../data-and-storage/stream-processing.md#lambda-architecture),
  and the main complaint against it is keeping two such codebases in
  step[^kreps]. Put the validity rules in one shared library to narrow the gap.
- **Breaks when:** the archive is incomplete, since the bill trusts it. It also
  fails if advertisers must pay, or be stopped, in real time, which a three-day
  recount cannot do.

## Comparison

| Requirement                | 1. Count at query time     | 2. Stream totals                   | 3. Stream and batch recount  |
| -------------------------- | -------------------------- | ---------------------------------- | ---------------------------- |
| Dashboard within a minute  | Yes, while queries keep up | Yes, about 10 s plus delivery      | Yes, as in 2                 |
| Query cost                 | Grows with clicks          | Grows with ads that had clicks     | As in 2                      |
| A click two days late      | Included                   | Set aside, not counted             | Included in the bill         |
| Duplicate clicks           | Removed by every query     | Removed while the ID is remembered | Removed by the recount       |
| Fraud found after the fact | Excluded at the next query | Needs a replay or an adjustment    | Excluded by the recount      |
| Bug in counting logic      | Fix the query              | Replay, within log retention       | Rerun from stored files      |
| Parts to run               | Log, loader, column store  | Log, stream job, totals store      | All of 2, archive, batch job |

## Recommendation

**Pick Solution 3.** The bill decides it. The bill must count clicks that arrive
hours or days late and drop those judged invalid afterwards. You must also be
able to reproduce it when an advertiser disputes it. A recount from stored raw
clicks does all three. It also does not depend on a long-running job having been
right every second of the month.

You can make streaming alone exact. Google's Photon joins click logs for billing
with a replicated registry of click IDs, so its results are eventually
exactly-once[^photon]. A daily recount gets there with far less machinery.

**Choose differently when:**

- **Traffic is modest,** say 10 million clicks a day, a hundredth of ours. Then
  Solution 1 reads so little that one store serves dashboards and billing, with
  no job to operate. Start there.
- **Nobody is billed per click,** as with clicks used only for product
  analytics. Solution 2 is enough, and you replay the log when the logic
  changes.
- **Ads must stop the moment a budget is spent.** The stream's total then drives
  an action with money behind it. Keep Solution 3, accept some overspend, and
  credit it from the recount.

## In an interview

**Open with** three questions: How many clicks a day? Is anyone charged from
these numbers? How fresh must the dashboard be?

**Then go in this order:**

1. the click and redirect,
2. where the click becomes durable,
3. event time and duplicates,
4. per-minute totals,
5. late data,
6. the billing recount,
7. and only then hot ads and top 100.

**Say it in one breath:** "I'll log each signed click before redirecting, have a
stream job deduplicate and count per ad per minute for dashboards, and bill from
a daily idempotent recount of the raw clicks."

**Expect these follow-ups:**

- _Someone copies a link and fires it a million times._ We bill the impression
  once, but you should [limit requests](../reliability/rate-limiting.md) per
  address anyway.

## Self-check

<details>
<summary>Why is the click written to the log before the redirect?</summary>

The log is the source of every number, including the bill. A crash after the
redirect but before the write loses a click that the advertiser received. The
price of writing first is a few milliseconds. If the log does not answer, the
local file takes over, so the visitor does not wait.

</details>

<details>
<summary>A click server is offline for 30 hours. What do the dashboard and the bill show?</summary>

At first the dashboard reads low. When the clicks arrive, all but those of about
the last hour are more than an hour late. The job sets the older ones aside, so
the dashboard stays low for those 29 hours. The recount reads all the clicks
from the archive and bills them under the day they happened.

</details>

<details>
<summary>Why does the recount for one day read five days of files?</summary>

The archive groups files by arrival time. Clicks that happened on day D can
arrive on D + 1 to D + 3, and a copy of one can sit just across a midnight. The
job reads a wider range and then filters by event time, which finds them all
within the three days billing allows.

</details>

<details>
<summary>Why does the stream job write a total instead of adding one to it?</summary>

After a crash the job reads the log again from its last saved state, so it sends
some writes a second time. Writing the same total again is harmless, while
adding one again would count a click twice.

</details>

## Related

- [Stream Processing](../data-and-storage/stream-processing.md) — windows,
  watermarks, and late data in depth.
- [How Do You Process Each Message Exactly Once?](./process-exactly-once.md) —
  the duplicate problem on its own.
- [One Key Gets Most of the Traffic. What Do You Do?](./hot-key.md) — the viral
  ad on its own.

## Sources

[^mrc]:
    Interactive Advertising Bureau. "Click Measurement Guidelines." Version 1.0,
    May 2009, published with the Media Rating Council.
    <https://www.mediaratingcouncil.org/sites/default/files/Standards/click-measurement-guidelines2009-2.pdf>

[^hmac]:
    Krawczyk, Bellare, Canetti. "HMAC: Keyed-Hashing for Message
    Authentication." RFC 2104, IETF, 1997.
    <https://www.rfc-editor.org/rfc/rfc2104.txt>

[^kafka]:
    Apache Kafka. "Design", message delivery semantics. Apache Kafka 4.4
    documentation. <https://kafka.apache.org/44/design/design/>

[^ch-replace]:
    ClickHouse. "ReplacingMergeTree table engine." ClickHouse documentation.
    <https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/replacingmergetree>

[^flink-state]:
    Apache Flink. "Working with State." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/fault-tolerance/state/>

[^flink-watermarks]:
    Apache Flink. "Generating Watermarks." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/event-time/generating_watermarks/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/operators/windows/>

[^dataflow]:
    Akidau, Bradshaw, Chambers, Chernyak, Fernández-Moctezuma, Lax, McVeety,
    Mills, Perry, Schmidt, Whittle. "The Dataflow Model." PVLDB 8(12), 2015,
    section 3.3.3. <https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf>

[^kreps]:
    Kreps. "Questioning the Lambda Architecture." O'Reilly Radar, 2014.
    <https://www.oreilly.com/radar/questioning-the-lambda-architecture/>

[^mesa]:
    Gupta et al. "Mesa: Geo-Replicated, Near Real-Time, Scalable Data
    Warehousing." PVLDB 7(12), 2014.
    <http://www.vldb.org/pvldb/vol7/p1259-gupta.pdf>

[^photon]:
    Ananthanarayanan et al. "Photon: Fault-tolerant and Scalable Joining of
    Continuous Data Streams." SIGMOD, 2013.
    <https://research.google.com/pubs/archive/41529.pdf>
