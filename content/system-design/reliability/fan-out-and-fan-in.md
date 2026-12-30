---
title: Fan-out and Fan-in
summary:
  One request or event can become many downstream calls or messages, and many
  results can converge on one consumer. Each shape has its own cost in load,
  latency, and failure.
type: concept
status: reviewed
tags: [distributed-systems, latency, messaging, fault-tolerance]
last-verified: 2026-11-19
aliases: [fanout, fan in]
terms:
  Fan-out: "#two-shapes"
  Fan-in: "#two-shapes"
  Scatter-gather: "#scatter-gather"
  Fan-out on write: "#fan-out-on-write-and-on-read"
  Fan-out on read: "#fan-out-on-write-and-on-read"
  Celebrity problem: "#the-celebrity-problem-and-the-hybrid"
  Partial results: "#keeping-it-bounded"
requires:
  - ../core-concepts/sharding.md
  - ../core-concepts/message-queues.md
---

# Fan-out and Fan-in

## TL;DR

- **Fan-out**: one request or event becomes _N_ downstream calls or messages.
  **Fan-in**: many results or producers converge on one consumer. They appear at
  request time (scatter-gather) and in messaging (publish-subscribe).
- Fan-out multiplies load, the chance of meeting a slow or failed callee, and
  retries. Fan-in concentrates it: one aggregator holds every answer, and one
  partition takes every producer's writes.
- Feeds choose where to pay. **Fan-out on write** copies each post into every
  follower's timeline, while **fan-out on read** merges followed accounts at
  read time. Celebrities break the first, so real systems mix the two.
- Bound it: limit concurrency, give every branch a timeout under one deadline,
  return partial results with a flag, and make consumers idempotent.

## Why it matters

A page that shows a profile, a cart, and recommendations calls three services. A
search over 50 shards asks all 50. A post by an account with a million followers
must reach a million timelines. Each turns one unit of work into many.

The multiplication is easy to miss because each piece looks cheap. Take a front
end that serves 2,000 requests a second and calls 20 backends per request. It
sends 40,000 calls a second, and each call can be slow, fail, or be retried,
while the request waits on all of them. Then the answers come back to one place.
That place must hold them, order them, and decide what to do about the missing
ones.

## How it works

### Two shapes

A request or event _fans out_ when it causes many downstream calls or messages.
Work _fans in_ when many results or producers converge on one consumer. The two
usually come as a pair: a request fans out to shards and fans in at the node
that merges their answers. **At request time** the caller waits for the replies
before it can answer. **In messaging** a broker delivers an event to many
consumers, or many producers write into one queue, and nobody waits on the whole
set.

Three things can set the width _N_. The first is the data layout (how many
shards), and the second is the product (how many widgets on a page). The third
is the users (how many followers an account has). The last kind is the dangerous
one, because nobody chose it and it has no ceiling.

### Scatter-gather

_Scatter-gather_ sends one request to many recipients and combines their replies
into one answer. Hohpe and Woolf name the combining step an
_aggregator_[^eip-sg]. A
[sharded](../core-concepts/sharding.md#choosing-a-shard-key) store does this
with any query that lacks the shard key, and a search engine does it with every
query. You can follow the path of one search in
[Elasticsearch](../core-technologies/elasticsearch.md#shards-and-the-path-of-a-search).

```mermaid
flowchart TD
    accTitle: Scatter-gather over three shards
    accDescr: A client sends one query to an aggregator. The aggregator sends it to three shards in parallel, collects their top results, merges them, and returns one answer.
    C[Client query] --> A[Aggregator]
    A --> S1[Shard 1]
    A --> S2[Shard 2]
    A --> S3[Shard 3]
    S1 & S2 & S3 --> M[Merge top results]
    M --> R[One answer]
```

_Figure: One query becomes three, and the answer exists only once the aggregator
decides which of the replies it will wait for._

The hard part is the aggregator's _completeness condition_: when are the replies
good enough to answer? There are three usual choices[^eip-agg].

- Wait for all of them. The answer is complete, but this choice is the slowest
  and most brittle, because one missing reply blocks the result.
- Wait a fixed time and use what arrived.
- Take the first reply and drop the rest.

Suppose the three shards in the figure reply after 12, 15, and 900 ms. If the
aggregator waits for all, it needs 900 ms. A wait of 100 ms is quicker, but the
answer lacks shard 3, which may hold the best hit. The first reply covers one
shard of three, so that choice fits only recipients that can each give the whole
answer.

A page that you assemble from many services is the same shape. When a gateway
does the assembling, it is
[request aggregation](../core-technologies/api-gateway.md#aggregation-and-backends-for-frontends).
When code makes one call per item in a loop instead of one batched call, it is
the [N+1 problem](../data-and-storage/n-plus-one.md#between-services).

### Fan-out through a broker

In messaging, fan-out is a broker feature. Subscribe several SQS queues to an
SNS topic, and each publish puts a copy in every queue, where it waits for that
queue's consumer[^sns-sqs]. In
[Kafka](../core-technologies/kafka.md#the-consumer), exactly one consumer within
each subscribing group reads each partition[^kafka-design]. So every group sees
every record, and a group's members share the work.
[Message Queues](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log)
covers these semantics.

Fan-in is many producers writing into one topic or queue. Kafka sends records
with the same key to the same partition[^kafka-intro], which keeps their order.
It also means that every producer of one popular key writes to one partition.

Asynchronous fan-out changes what goes wrong: a slow consumer builds a backlog
instead of a slow response. But the broker delivers each copy on its own. SQS
standard queues deliver
[at least once](../core-concepts/message-queues.md#delivery-guarantees) and ask
consumers to be idempotent[^sqs-once], so a fan-out of _N_ is _N_ chances of a
duplicate.

### Fan-out on write and on read

A home timeline holds the newest posts from every account a user follows. That
makes it fan-in by definition, with many producers and one reader. The design
choice is _when_ the fan-in happens[^feeding-frenzy]:

- **Fan-out on write** (push): when an account posts, copy the post's ID into a
  precomputed timeline for each follower. A read is one list lookup. It is
  [denormalization](../core-concepts/data-modeling.md#denormalization) with one
  copy per follower.
- **Fan-out on read** (pull): store each post once, under its author. A read
  fetches the recent posts of every followed account and merges them.

Twitter's 2012 slides put it as _O(n)_ write and _O(1)_ read against _O(1)_
write and _O(n)_ read[^krikorian]. Which one wins depends on rates. Ravi follows
a news account that posts 40 times a day, and he looks twice a day. For this
pair, pushing costs 40 inserts, and pulling adds 2 list reads. If he looks 100
times a day, pushing still costs 40 inserts, but pulling adds 100 reads. Push
when the consumer looks often, and pull when new posts arrive faster than that.

What you compare depends on the feed. If it shows recent posts from each author,
decide per producer and consumer pair. If it is strictly newest first, decide
once per consumer, against the combined rate of everyone they follow. Either
way, these local choices minimize the global cost[^feeding-frenzy].

```figure
name: feed-fan-out
alt:
  Twelve accounts, A to L. A is followed by the other eleven. L follows eight
  accounts. Posting or reading marks the timelines written or the lists read, and
  counts the operations. It works under fan-out on write, fan-out on read, or
  the hybrid. It also compares the cost of a fixed round of posts and reads
  under each strategy.
guide:
  - "**Each row** is an account and its follower count. A is the celebrity, with
    11 followers. L follows 8 accounts."
  - "**A filled square** marks a timeline that received an insert from the last
    post. **An outlined square** marks a list read and merged by the last
    read. **A solid ink square** is the account that acted."
  - "**The tally** and **one fixed round** count list operations and the largest
    single action. The tally counts yours, and the round counts each strategy's
    for the same mix."
  - "Try fan-out on write and post as A: 12 operations at once. Switch to fan-out
    on read and read as L: 8 lists on every read. The hybrid keeps both small."
```

_Figure: Push makes the celebrity's post the expensive action, while pull makes
the heavy follower's read the expensive one. The hybrid caps both, and in this
mix also does the least work in total._

Post as A and read as L under each strategy. Fan-out on write costs 12 and then
1, and fan-out on read costs 1 and then 8. The hybrid costs 1 and then 2,
because L reads its own timeline and A's list.

### The celebrity problem and the hybrid

Follower counts are skewed, so the average fan-out hides the worst. In 2010 one
Twitter account's posts went to over 4.6 million followers[^feeding-frenzy].
Twitter's 2012 slides list accounts with 23 to 31 million and warn that fan-out
"can be really slow" for them[^krikorian]. This is the _celebrity problem_: one
post is millions of inserts, and every post queued behind it waits.

The _hybrid_ pushes posts from ordinary accounts. For accounts above a follower
threshold, it stores each post once and pulls it at read time into the reader's
precomputed timeline. Twitter's slides sketch such a read as one query: a home
timeline OR one large account's own timeline[^krikorian]. The threshold is a
knob, and the rate comparison above is the principled version[^feeding-frenzy].

### What fan-out costs

- **Load amplification.** One request becomes _N_, and _a_ attempts per leaf
  make it _N_ × _a_. If every call needs three attempts, the 40,000 calls a
  second above become 120,000. That is before the layer-by-layer
  [retry amplification](./timeouts-and-retries.md#retry-amplification).
- **Tail-latency amplification.** A request that waits for all _N_ replies is as
  slow as the slowest, so a rare slow server becomes a common slow request.
  [Tail Latency](./tail-latency.md#fan-out-amplifies-the-tail) covers this
  effect.
- **Partial failure.** With _N_ branches, some branch is likely to fail, and the
  aggregator must fail the request or answer without a part. If each of 20 calls
  succeeds 99.9% of the time, independently, then 1 − 0.999²⁰ ≈ 2% of requests
  lose a branch.
- **Ordering and duplicates at fan-in.** Replies and messages from independent
  sources arrive in any order and, under at-least-once delivery, more than
  once[^sqs-once]. Kafka's ordering guarantee is per partition[^kafka-intro].
- **Aggregator memory.** The merging node holds every branch's results at once.
  To return page 100 of 10 hits, each shard must load its hits for all earlier
  pages. That is why Elasticsearch caps `from + size` at 10,000 by
  default[^es-paginate]. Over 50 shards, page 100 means up to 50 × 1,000 =
  50,000 hits, to show 10.

### Keeping it bounded

- **Bound the scatter's concurrency.** Send at most _k_ branches at a time.
  Elasticsearch runs at most 5 concurrent shard requests per node for a search
  by default, to limit its impact on the cluster[^es-search]. A fixed pool per
  dependency is a [bulkhead](./bulkhead.md#one-pool-per-dependency).
- **A timeout per branch, under one deadline.** No call may outlive the
  request's [deadline](./timeouts-and-retries.md#deadline-propagation), so you
  cut off a slow branch instead of letting it hold the answer.
- **Return _partial results_, and say so.** By default Elasticsearch answers
  when some shards time out or fail, and reports how many failed and whether the
  request timed out[^es-search]. A partial answer without that flag is a silent
  wrong answer.
- **Coalesce and batch.** Many readers of one celebrity's posts should cause one
  fetch: [coalescing](./cache-stampede.md#coalescing-inside-one-process).
  Elasticsearch reduces shard results 512 at a time to bound the merging node's
  memory[^es-search]. Twitter's fan-out pipelined inserts 4,000 destinations at
  a time[^krikorian].
- **Idempotent consumers and bounded queues.** Key effects by event ID so a
  redelivered copy is a no-op. Bound the queue in front of fan-out workers so a
  backlog [pushes back](./backpressure.md#back-pressure-travels-upstream).

## Trade-offs

| Choice           | Pays at                        | Wins when                                      | Breaks when                                       |
| ---------------- | ------------------------------ | ---------------------------------------------- | ------------------------------------------------- |
| Fan-out on write | Post time, × followers         | Reads far outnumber posts, follower counts low | One account has millions of followers             |
| Fan-out on read  | Read time, × accounts followed | Posts outnumber reads, many readers inactive   | Readers follow thousands, reads are latency-bound |
| Hybrid           | Both, each capped              | Follower counts are skewed                     | The threshold is wrong or never revisited         |

Synchronous fan-out answers now, but it ties the caller to every callee's
health. Fan-out through a broker decouples them and delivers later, at least
once. Waiting for every branch gives the best answer and the worst tail. A
deadline with partial results gives predictable latency, and the price is an
answer that is sometimes partial. Wait for all when a missing part makes the
answer wrong, such as an account's total. Use the deadline when less is still
useful, such as search hits.

## Failure modes

- **Unbounded fan-out overloads a callee.** Some requests have a width that
  grows with the data: every cart item, every follower, every shard as the
  cluster grows. Such a request eventually sends more calls than the callee can
  take. Cap width or concurrency.
- **One slow shard holds every response.** Under wait-for-all, one degraded node
  sets the latency of every request that touches it. A per-branch timeout with
  partial results, or [hedging](./request-hedging.md#hedged-requests) the slow
  branch, helps.
- **Fan-out on write for an account with millions of followers.** The queue
  backs up behind one post, and everyone else's posts arrive late. Pull that
  account's posts at read time.
- **A fan-in hot spot.** Every producer writes one key, so one partition takes
  all the traffic while the rest sit idle. This is the
  [hot shard](../core-concepts/sharding.md#hot-shards-and-skew) problem at the
  fan-in point. Spread the key, or aggregate in stages.
- **Retries at every leaf.** A brief failure makes every branch retry at once,
  which multiplies load on the tier that is already failing. Retry at one layer,
  with a [retry budget](./timeouts-and-retries.md#retry-budgets).

## In practice

- **Twitter (2012)** delivered tweets by fan-out on write into Redis timelines
  keyed by recipient. It inserted only into timelines already in the cache.
  Timeline reads ran above 300,000 a second at 1 ms median and 4 ms p99.
  Delivery reached a million followers in 3.5 s at the median[^krikorian].
- **Yahoo!'s feed platform on PNUTS** chose push or pull per producer and
  consumer pair. Under a high post rate, pushing everything cost 47% more load
  than pulling everything. Under a high read rate, pulling cost 23% more. The
  hybrid beat both[^feeding-frenzy].

## Worked example

**The situation.** A social app's home timeline. The givens of the exercise:
10,000 timeline reads and 100 posts a second. 98 of those posts come from
ordinary accounts and reach 80 followers each on average. The other 2 come from
large accounts (over 100,000 followers) and reach 2,000,000 each on average. The
largest account has 20,000,000 followers. Each reader follows 100 accounts, and
10 of them are large. The fan-out workers insert at most 1,000,000 timeline
entries a second. The goal is fast timeline reads, with posts visible within
seconds.

**Step 1 — Try fan-out on write.** Inserts a second = 98 × 80 + 2 × 2,000,000 =
7,840 + 4,000,000 = 4,007,840. That is four times the workers' capacity, so the
backlog grows by about 3,000,000 entries every second. The largest account alone
needs 20 s of the whole fleet for a single post. Reads are cheap: 10,000 list
lookups a second.

**Step 2 — Try fan-out on read.** Posts cost 100 writes a second, but every read
merges 100 lists: 10,000 × 100 = 1,000,000 list reads a second. Each read is a
scatter-gather that waits for the slowest of 100.

**Step 3 — Split by size.** Push ordinary accounts, pull large ones:

```mermaid
flowchart TD
    accTitle: Hybrid timeline
    accDescr: Fan-out workers push a post from an account under 100,000 followers into each follower's timeline. A post from a larger account is stored once in its author's list. A read merges the reader's precomputed timeline with the lists of the large accounts it follows.
    P[New post] --> Q{Under 100k followers?}
    Q -- yes --> W[Fan-out workers]
    W --> T[Follower timelines]
    Q -- no --> L[Author's own list]
    T --> M[Merge at read]
    L --> M
    M --> R[Home timeline page]
```

_Figure: The system writes each post to one side, and the read is where the two
sides meet._

Writes drop to 7,840 inserts a second, which is under 1% of the workers'
capacity. No single post can need more than 100,000 inserts, a tenth of a second
of the fleet. Reads become 10,000 × (1 + 10) = 110,000 list reads a second,
because each read covers the reader's own timeline plus its 10 large accounts.
That is 11% of the pull-everything cost.

**Step 4 — Check the failures.** All the followers of a large account read its
list, so it is a hot key: cache it and coalesce concurrent fetches. A worker
that crashes mid-batch retries it, so timelines are sets keyed by post ID and a
repeated insert changes nothing. A read that cannot get one large account's list
within its deadline returns the rest and marks the page partial.

**Step 5 — Name what is left.** Deleting a pushed post is a second fan-out. An
account that crosses the threshold must switch sides without losing or doubling
posts. Pushing to inactive users is waste, and Twitter inserted only into
timelines already cached[^krikorian].

**The result.** Splitting by follower count turns 4,007,840 inserts a second and
an unbounded per-post burst into 7,840 inserts a second with a 100,000-insert
ceiling. The price is 11 list reads per timeline instead of one. Ranking,
deletes, and threshold crossings still need their own answers.

## In an interview

**Bring it up when** one request reaches many services or shards, or one event
reaches many consumers. Bring it up in any feed, timeline, or notification
design too.

**Say it in one breath:** "Timelines are fan-in, so I'll pay at write time for
ordinary accounts and push each post into followers' timelines. For accounts
above a follower threshold, I'll pull at read time and merge them in. That way
no single post costs millions of writes."

**Then name the cost:** reads merge several sources, so they need a deadline and
a partial-result path. You also have to tune the threshold and revisit it.

**Expect these follow-ups:**

- What happens when an account crosses the threshold?
- How do you delete a post that you already pushed?
- One shard is slow. What does the user see?
- If every leaf retries, how many calls reach the bottom?

## Self-check

<details>
<summary>Why does fan-out on write become worse as an account gets more popular, while fan-out on read does not?</summary>

Under fan-out on write, the cost of a post is proportional to its author's
follower count, so the most popular account produces the largest burst. Under
fan-out on read, a post costs one write whatever the audience. The cost moves to
reads, where it is proportional to how many accounts the reader follows.

</details>

<details>
<summary>A search fans out to 40 shards and waits for all of them. What two things do you add, and why both?</summary>

Add a per-shard timeout under the request's deadline, so one slow shard cannot
hold the answer. Also add a partial-results flag, so the caller knows that the
answer is missing some shards' hits. A timeout alone silently returns a wrong
answer, and a flag alone still waits for the slowest shard.

</details>

<details>
<summary>Every producer of a metrics stream writes with the key "global". What goes wrong at fan-in?</summary>

Records with the same key go to the same partition. So all producers write one
partition and one consumer reads it, while the other partitions sit idle. The
fan-in point becomes a hot spot. Spread the key or aggregate in stages.

</details>

<details>
<summary>When does fan-out on read beat fan-out on write for one follower of one account?</summary>

It wins when the account posts more often than the follower reads, if a push and
a pull cost about the same. Pushed posts then pile up, and newer ones push them
out of the timeline window before anyone looks. A pull pays only when the
follower actually reads. This is the per-pair rule of the Feeding Frenzy paper.

</details>

## Related

- [Tail Latency](./tail-latency.md) — why the slowest of _N_ replies sets the
  pace.
- [Request Hedging](./request-hedging.md) — a second copy of a slow branch.
- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — branch deadlines,
  and how retries multiply.
- [Message Queues](../core-concepts/message-queues.md) — the delivery semantics
  behind asynchronous fan-out.
- [API Gateway](../core-technologies/api-gateway.md) — scatter-gather at the
  edge.
- [The N+1 Problem](../data-and-storage/n-plus-one.md) — fan-out one call at a
  time, and its batched fix.
- [Design a News Feed](../interview-problems/news-feed.md) — push, pull, and the
  hybrid worked through for a home feed.
- [Design a Chat System](../interview-problems/chat-system.md) — fan-out on
  write into per-user inboxes, bounded by a limit on group size.

## Sources

[^eip-sg]:
    Hohpe, Woolf. "Scatter-Gather." _Enterprise Integration Patterns_,
    Addison-Wesley, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/BroadcastAggregate.html>

[^eip-agg]:
    Hohpe, Woolf. "Aggregator." _Enterprise Integration Patterns_,
    Addison-Wesley, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/Aggregator.html>

[^es-search]:
    Elastic. "Run a search." Elasticsearch API documentation.
    <https://www.elastic.co/docs/api/elasticsearch/operation/operation-search>

[^es-paginate]:
    Elastic. "Paginate search results." Elasticsearch Reference.
    <https://www.elastic.co/docs/reference/elasticsearch/rest-apis/paginate-search-results>

[^sns-sqs]:
    Amazon Web Services. "Fanout Amazon SNS notifications to Amazon SQS queues
    for asynchronous processing." Amazon SNS Developer Guide.
    <https://docs.aws.amazon.com/sns/latest/dg/sns-sqs-as-subscriber.html>

[^sqs-once]:
    Amazon Web Services. "Amazon SQS at-least-once delivery." Amazon SQS
    Developer Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html>

[^kafka-intro]:
    Apache Kafka. "Introduction." Kafka 4.4 documentation.
    <https://kafka.apache.org/44/getting-started/introduction/>

[^kafka-design]:
    Apache Kafka. "Design." Kafka 4.4 documentation.
    <https://kafka.apache.org/44/design/design/>

[^feeding-frenzy]:
    Silberstein, Terrace, Cooper, Ramakrishnan. "Feeding Frenzy: Selectively
    Materializing Users' Event Feeds." SIGMOD 2010.
    <https://jeffterrace.com/docs/feeding-frenzy-sigmod10-web.pdf>

[^krikorian]:
    Raffi Krikorian. "Timelines at Scale." QCon San Francisco, 2012. Slides:
    <https://qconsf.com/sf2012/dl/qcon-sanfran-2012/slides/RaffiKrikorian_TimelinesAtScale.pdf>;
    recording:
    <https://www.infoq.com/presentations/Twitter-Timeline-Scalability/>
