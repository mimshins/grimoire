---
title: Back-pressure
summary:
  The signal that lets a slow consumer slow its producer down. Overload then
  becomes a bounded wait or a clear refusal instead of a queue that grows until
  the process dies.
type: concept
status: reviewed
tags: [queues, latency, fault-tolerance, flow-control]
last-verified: 2026-12-30
aliases: [backpressure, back pressure]
terms:
  Flow control: "#flow-control-in-the-transport"
  Credit-based flow control: "#credits-demand-and-pull"
  Bounded queue: "#bounded-queues-and-blocking-puts"
  Little's law: "#queue-time-not-queue-length"
  Sojourn time: "#queue-time-not-queue-length"
  CoDel: "#queue-time-not-queue-length"
  Bufferbloat: "#failure-modes"
requires:
  - ../core-concepts/message-queues.md
  - ../core-concepts/networking-essentials.md
---

# Back-pressure

## TL;DR

- When a producer outruns its consumer, the excess has three places to go. It
  can go into a buffer, onto the floor, or back to the producer as "slow down".
  There is no fourth.
- An unbounded buffer only postpones the choice. Memory and waiting time grow
  for as long as the overload lasts, and a crash loses everything in it.
- **Back-pressure** carries "slow down" upstream, one hop at a time. Examples
  are TCP's receive window, HTTP/2's flow-control credit, `request(n)` in
  Reactive Streams, a blocking `put`, and a consumer that pulls.
- At the edge, where you cannot slow the caller, the signal becomes a fast
  refusal: `503` or `429`, with `Retry-After`.
- Size and watch a queue by time, not length. Its job is to absorb a burst, and
  users feel the wait that it adds.

## Why it matters

A service accepts 1,200 events a second, but its workers finish only 1,000.
Every second, 200 events have nowhere to go. Something must happen to them, and
only three things can:

1. **Buffer them**: hold them until the consumer gets to them.
2. **Drop them**: refuse or discard them, on purpose.
3. **Slow the producer**: make it wait until there is room.

An unbounded in-memory queue looks like a fourth answer, but it is the first one
with no limit. It fails three ways at once:

- Memory grows every second.
- Each new event waits behind all the others, so latency grows too.
- When the process dies, every event that it held is gone, although the service
  acknowledged each one to its producer.

The Reactive Streams specification is blunt about it. Anything that carries an
endless stream must enforce bounds all along the way, so that it does not run
out of memory[^rs].

_Back-pressure_ is the third answer made into a mechanism: a consumer that
cannot keep up tells its producer, and the producer slows down. This entry is
about the limit and the signal. To learn how a broker holds a backlog, see
[message queues](../core-concepts/message-queues.md).

## How it works

### Three answers to a fast producer

Put a queue with a fixed capacity between a producer and a consumer. While the
consumer keeps up, the queue stays near empty. When the producer is faster, the
queue fills, and the _policy when full_ decides what happens to the excess:

- **Block the producer**, and it runs at the consumer's pace with nothing lost.
- **Drop the newest**, and the queue refuses an item that finds no room.
- **Drop the oldest**, and the queue evicts the head, so what remains is the
  freshest data.

Every bounded policy caps the wait at about capacity ÷ consumer rate. Only the
unbounded queue lets the wait grow.

```figure
name: producer-queue
alt:
  A queue between a producer and a slower consumer over 60 seconds. When it is
  unbounded, its depth and the age of its oldest item grow all minute. When it
  is bounded, both level off once the producer is held back or items are lost.
producer: 10
consumer: 6
capacity: 20
policy: block
guide:
  - "**Columns** in the top plot are the queue's depth at the end of each
    second. The dashed line is its capacity."
  - "**The middle row** marks the seconds in which the policy acted. An
    outlined square means the producer was held back, and a filled square means
    items were lost."
  - "**The line** in the bottom plot is how long the oldest item in the queue
    has waited so far."
  - "Try capacity **unbounded**: nothing is lost or held back, but the age line
    climbs all minute. Then compare **drop the newest** with **drop the
    oldest**."
```

_Figure: A bounded queue keeps the wait flat by holding the producer back or
losing items. An unbounded queue turns the excess into a wait that never stops
growing._

The figure opens with 10 items a second going in, 6 coming out, and room for 20.
The queue is full in the fourth second, and the producer then gets in at the
consumer's 6 a second. Remove the limit, and after 60 seconds 246 items wait,
the oldest for 24 seconds. The two dropping policies lose the same 226 items,
but they keep different ones. With **drop the newest** the oldest survivor is
about 3 seconds old, and with **drop the oldest** it is about 1.

### Back-pressure travels upstream

Back-pressure works hop by hop. A stage that cannot keep up stops accepting. The
stage before it fills its own bounded buffer and stops accepting in turn. This
continues until the signal reaches a producer that can afford to wait, or the
edge of the system, where someone must refuse.

```mermaid
flowchart TD
    accTitle: Back-pressure from a database to a client
    accDescr: Work flows down from client to database. When the database slows, each stage stops accepting in turn, until the API refuses the client with a 503.
    C[Client] -->|request| A[API]
    A -->|offer| Q[Bounded queue]
    Q -->|take| W[Worker]
    W -->|write| D[Database]
    D -.->|slow writes| W
    W -.->|takes less| Q
    Q -.->|full: offer fails| A
    A -.->|503 and Retry-After| C
```

_Figure: Work flows down, and "slow down" flows up, one link at a time. One
stage with an unbounded buffer would absorb the signal and break the chain._

Suppose the worker read items into a list with no limit. When the database
slowed, the queue would stay short and the API would keep saying yes. The
backlog would grow inside the worker, where nobody refuses anything.

### Flow control in the transport

_Flow control_ is back-pressure built into a protocol. In TCP, every segment
carries a window: the number of bytes, past the last one acknowledged, that the
receiver is willing to accept. The window is meant to track the receiver's free
buffer space[^tcp]. A receiver with 8,000 bytes free offers a window of 8,000.
The sender uses all of it, but the application has stopped reading. The buffer
is full, so the window falls to zero. The sender then sends only a small probe
now and then. The receiver may keep the window closed indefinitely, and the
RFC's example is a printer out of paper[^tcp]. As a result, a slow reader slows
a remote writer with no application code at all. (For TCP itself, see
[Networking Essentials](../core-concepts/networking-essentials.md#tcp-and-udp).)
For slow clients on long-lived connections, see
[Real-Time Delivery](../networking-and-security/realtime-delivery.md#failure-modes).

[HTTP/2](../core-concepts/networking-essentials.md#http11-http2-and-http3)
multiplexes many streams over one TCP connection, so each stream, and the
connection as a whole, gets its own window. The receiver grants bytes with
`WINDOW_UPDATE` frames, and the sender may not exceed either window. The RFC
calls this a credit-based scheme. Both windows start at 65,535 bytes. Only
`DATA` frames count, so flow control never blocks control frames[^h2]. It works
strictly per hop, not end to end. A proxy with a slow upstream and a fast
downstream can use it to cap the memory that each peer can make it hold[^h2].

### Credits, demand, and pull

TCP and HTTP/2 share a pattern: the receiver grants permission _before_ the
sender sends. _Credit-based flow control_ makes that the whole design, and it
reappears at every layer.

- **Demand in Reactive Streams.** A subscriber calls `request(n)` to ask for `n`
  more elements. The publisher may never deliver more than the total requested,
  so at most requested-minus-processed can be in flight[^rs]. Some sources
  cannot slow down, and the spec names clock ticks and mouse movement. Such a
  source must buffer or drop to stay within demand[^rs], which brings back the
  three answers.
- **Credits between machines.** Flink's receivers announce free network buffers
  to their senders as credits, one buffer per credit. A sender forwards a buffer
  only while it holds credit[^flink-net].
  [Flink](../core-technologies/flink.md#back-pressure) explains how that drives
  a whole Flink job.
- **Pull.** A Kafka consumer fetches from its own position in the log. Kafka's
  designers chose pull because a push system overwhelms a consumer that is
  slower than its producers. With pull, the consumer "simply falls behind and
  catches up when it can"[^kafka]. Falling behind is the back-pressure, and the
  system stores it as [lag](../core-technologies/kafka.md#the-consumer).

### Bounded queues and blocking puts

Inside one process, the same choice is a _bounded queue_ between threads. Java's
blocking queues offer both answers on one object. `put` waits for space, and
`offer` returns `false` at once when the queue is full[^jdk-lbq]. So `put` is
back-pressure, while `offer` lets the caller decide to drop or refuse.

The trap is the default. If you create a `LinkedBlockingQueue` without a
capacity, its bound is `Integer.MAX_VALUE` elements[^jdk-lbq], so it is bounded
in name only. Size the queue from the burst that it must absorb and the wait
that you can accept, not from spare memory.

### At the edge: refuse

You cannot make a client across the internet wait politely. If you block its
request, you only hold a connection and a thread until the request times out. At
the edge, the fast signal is a refusal:

- `503 Service Unavailable` means that the server is temporarily
  overloaded[^rfc9110]. It says "I am full".
- `429 Too Many Requests` means that this caller sent too many requests in a
  given time[^rfc6585]. It says "you are over your share".

Either may carry `Retry-After`, in seconds or as a date[^rfc9110][^rfc6585]. To
choose _which_ requests to refuse, see
[rate limiting and load shedding](./rate-limiting.md#load-shedding). To decide
how clients should retry, see
[timeouts and retries](./timeouts-and-retries.md#which-failures-to-retry).

### Queue time, not queue length

_Little's law_ ties together the three numbers of any queue. The average number
of items in it, _L_, equals the arrival rate, _λ_, times the average time that
each item spends in it, _W_[^little]. The law needs almost no assumptions, and
it holds even when arrivals vary over the day[^little]. If you read it
backwards, it turns a latency budget into a capacity. For example, take a queue
that drains 1,000 items a second and allows a 2-second wait. It should hold no
more than 2,000 items.

Length alone is still a poor alarm. Nichols and Jacobson designed CoDel, a queue
manager for network buffers. They start from that point: a length depends on
when you sample it and on the link's current rate[^codel]. CoDel instead
measures each packet's _sojourn time_, from entering the buffer to leaving it.
This separates "good" queue from "bad" queue. Good queue is a burst that drains
within about a round trip, while bad queue stands and only adds delay. CoDel
acts when the _minimum_ sojourn time stays above a target, 5 ms, for an
interval, 100 ms[^codel]. The lesson carries over: alarm on the time that the
oldest item has waited, not on depth.

## Trade-offs

- **Blocking keeps every item but couples the producer to the slowest
  consumer.** A blocked producer holds its threads and connections while it
  waits, so the slowdown spreads to anything that shares them. That is why you
  isolate pools with a [bulkhead](./bulkhead.md#one-pool-per-dependency).
- **Dropping keeps the system responsive and loses data.** Drop the newest when
  you must process every accepted item. Drop the oldest when only the latest
  state matters, such as positions or metrics. Either way, count the drops.
- **A bigger buffer absorbs a bigger burst and adds a longer worst-case wait**,
  about capacity ÷ drain rate. A buffer smaller than ordinary bursts refuses or
  blocks during normal traffic.
- **The alternatives treat causes.** Adding consumers fixes too little capacity,
  and back-pressure buys the time to add them. A
  [circuit breaker](./circuit-breaker.md) stops calls to a dependency that is
  failing rather than slow.

So block when the producer can afford to wait and little else shares its
threads. Refuse when the caller still holds its copy and can send it again. Drop
only when a lost item costs less than a late one.

## Failure modes

The first two can lose accepted work without one error to the producer, so check
for them first.

- **An unbounded queue hides overload until the process dies.** The service
  accepts requests and latency climbs quietly. Then memory runs out, and every
  queued item is lost. Bound the queue, and alarm on the age of the oldest item.
- **Back-pressure stops at a boundary.** A broker accepts everything, so the
  producer never slows while consumer lag grows toward retention (see
  [message queues](../core-concepts/message-queues.md#failure-modes)). HTTP/2
  flow control likewise ends at each hop[^h2]. A proxy that
  [buffers freely](../networking-and-security/buffering-vs-streaming.md#where-buffering-hides)
  between its two sides breaks the chain.
- **Head-of-line blocking on a shared connection.** Before Flink 1.5, a subtask
  that ran out of buffers stopped reading its multiplexed TCP channel. That held
  back every sender on the channel and starved a neighbor that still had
  room[^flink-net]. Per-stream windows exist so that streams on a shared
  connection do not stall each other[^h2].
- **Deadlock from circular back-pressure.** If A waits for room in B while B
  waits for room in A, both wait forever. HTTP/2 warns of one form: an endpoint
  that does not read promptly may never see the `WINDOW_UPDATE` that would
  unblock it[^h2]. A cycle needs one edge that can drop, spill, or read out of
  turn.
- **Bufferbloat.** _Bufferbloat_ is latency from equipment that buffers too
  much[^bloat]. It grew as cheaper memory let buffer pools grow, and engineers
  built CoDel to fight it[^codel]. A service chain where every hop holds seconds
  of work "just in case" has the same disease: more delay, no more throughput.

## In practice

- **TCP and HTTP/2** apply flow control on every connection[^tcp][^h2].
- **Kafka consumers pull**, so a slow consumer lags, and no producer can flood
  it[^kafka].
- **Flink** has used credit-based flow control between tasks since version
  1.5[^flink-net].

## Worked example

**The situation.** An ingestion API takes events from devices over HTTP and puts
them on an in-process queue. Workers drain the queue into a database at 1,000
events a second. During a daily peak, devices send 1,200 events a second for 10
minutes, and after the peak they send 600. Events are 2,000 bytes. Product wants
every accepted event in the database within 2 seconds. These are givens of the
exercise, not a real system. Your job is to decide what the queue does at the
peak.

**Step 1 — See what an unbounded queue does.** The backlog grows by 200 events a
second. At the end of the peak it holds 120,000 events, which is 240 MB of
memory. An event that arrives then waits 120,000 ÷ 1,000 = 120 seconds, sixty
times the budget. After the peak the backlog drains at 1,000 − 600 = 400 a
second, so it takes another 300 seconds to empty. A restart at minute 10 loses
all 120,000 events, and the API acknowledged every one of them.

**Step 2 — Bound the queue with Little's law.** A 2-second wait at a drain rate
of 1,000 a second allows 1,000 × 2 = 2,000 events. The queue fills after 10
seconds of peak (2,000 ÷ 200), and from then on every accepted event waits about
2 seconds.

```chart
type: line
title: Wait of an event arriving at each moment
subtitle: Seconds. A 10-minute peak at 1,200/s, then 600/s, with a drain of 1,000/s
labels: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20]
xLabel: Minutes
yLabel: Seconds
series:
  - name: Unbounded queue
    values: [0, 24, 48, 72, 96, 120, 72, 24, 0, 0, 0]
  - name: Bounded at 2,000
    values: [0, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0]
source: Fluid model, `scripts/experiments/backpressure.ts`.
```

_Figure: The unbounded queue's wait climbs for the whole peak and takes five
more minutes to come down. The bounded queue never exceeds its 2 seconds._

**Step 3 — Choose the policy when full.** The workers can block on the queue,
which is back-pressure from the database to the API. The HTTP handler must not
block, because a blocked handler holds a connection and a thread per waiting
device. So it calls `offer`, and when that fails it answers `503` with
`Retry-After`. At the peak that refuses 200 of every 1,200 events (16.7%),
118,000 in all. That is the 120,000 that the unbounded queue held, less the
2,000 that the bounded one keeps. The excess is the same, but now the devices
know about it and still have their copies.

**Step 4 — Check the signal and the chain.**
[Alarm](../operations/observability.md#alerting-on-symptoms) when the oldest
event in the queue is older than 2 seconds, not on depth. At the peak, 2,000
queued events is normal, but the same depth with half the workers down is a
4-second wait. Check that nothing between the devices and the queue buffers
without limit. For example, a
[load balancer](../networking-and-security/load-balancing.md) that queues
requests would hide the refusal.

**Step 5 — Name what it did not solve.** Refused events still have to arrive. If
every device retries the moment `Retry-After` expires, the retries form a
[new peak](./thundering-herd.md#synchronized-clients). And if the peak grows
every month, the fix is more workers, because back-pressure only decides who
waits while capacity catches up.

**The result.** A 2,000-event queue that refuses with `503` when full keeps
every accepted event within 2 seconds. It hands the excess back to devices that
still hold it. Without the bound, the queue builds a 120,000-event backlog that
a restart would erase.

## In an interview

**Bring it up when** one stage can be slower than the stage that feeds it.
Examples are an ingestion pipeline, workers behind a queue, or a stream
processor. Bring it up especially when someone draws a queue and says "it will
buffer".

**Say it in one breath:** "The wait we can afford bounds every queue here. When
one fills, the stage before it slows down. At the edge we return 503 with
Retry-After rather than accept work we can't finish in time."

**Then name the cost that you accept:** blocking couples the producer to the
slowest consumer. Refusing pushes the work back to callers, who must retry
sensibly.

**Expect these follow-ups:**

- How big is the queue, and why? (Little's law from the latency budget.)
- While the producer is blocked, what else waits with it?
- There is a Kafka topic in the middle. Where does back-pressure stop now?
- What do you alarm on — depth, or the age of the oldest item?

## Self-check

<details>
<summary>Why is an unbounded queue not a fourth answer to a fast producer?</summary>

It is buffering with no limit, so it only postpones the choice. Memory and the
wait of each new item grow for as long as the producer is faster. A crash also
discards everything that the queue holds, which is work that the producer
believes was accepted.

</details>

<details>
<summary>A queue drains at 500 items/s and the latency budget is 3 s. What capacity, and what happens at 600 items/s?</summary>

By Little's law, 500 × 3 = 1,500 items. At 600 a second the queue fills in 15
seconds (1,500 ÷ 100). From then on, you must block or refuse 100 items a
second, while accepted items wait about 3 seconds.

</details>

<details>
<summary>Your producer writes to Kafka and the consumer is slow. Does the producer slow down?</summary>

No. The consumer pulls and falls behind while the broker keeps accepting writes.
Back-pressure stops at the broker, and lag past retention loses unread records.
To slow the producer, you need a signal of your own, such as a lag limit.

</details>

<details>
<summary>Drop newest or drop oldest — when is each right?</summary>

Drop the newest when you must process all the accepted items in order, such as
orders or payments. You must also be able to tell the sender to retry. Drop the
oldest when only recent data is useful, such as live positions or metrics. That
policy also keeps the oldest remaining item younger.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — where a
  backlog lives.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — which requests to
  refuse.
- [Kafka](../core-technologies/kafka.md) — back-pressure as consumer lag.
- [Flink](../core-technologies/flink.md) — credits through a streaming job.
- [Bulkhead](./bulkhead.md) — containing a blocked producer.
- [Circuit Breaker](./circuit-breaker.md) — for a failing, not slow, dependency.
- [Buffering vs Streaming](../networking-and-security/buffering-vs-streaming.md)
  — holding a payload versus passing it through.
- [Networking Essentials](../core-concepts/networking-essentials.md) — the TCP
  and HTTP/2 underneath flow control.

## Sources

[^tcp]:
    Eddy, ed. "Transmission Control Protocol (TCP)." RFC 9293, IETF, 2022.
    Sections 3.1 and 3.8.6. <https://www.rfc-editor.org/rfc/rfc9293>

[^h2]:
    Thomson, Benfield, eds. "HTTP/2." RFC 9113, IETF, 2022. Sections 5.2 and
    6.9. <https://www.rfc-editor.org/rfc/rfc9113>

[^rs]:
    Reactive Streams. "Reactive Streams for the JVM." Specification 1.0.4, 2022.
    <https://github.com/reactive-streams/reactive-streams-jvm/blob/master/README.md>

[^flink-net]:
    Kruber. "A Deep-Dive into Flink's Network Stack." Apache Flink blog, 2019.
    <https://flink.apache.org/2019/06/05/a-deep-dive-into-flinks-network-stack/>

[^kafka]:
    Apache Kafka. "Design: Push vs. pull." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/design/design/>

[^jdk-lbq]:
    Oracle. "LinkedBlockingQueue." Java SE 25 API documentation, 2025.
    <https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/concurrent/LinkedBlockingQueue.html>

[^rfc9110]:
    Fielding, Nottingham, Reschke, eds. "HTTP Semantics." RFC 9110, IETF, 2022.
    Sections 10.2.3 and 15.6.4. <https://www.rfc-editor.org/rfc/rfc9110>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585>

[^little]:
    Little. "Little's Law as Viewed on Its 50th Anniversary." Operations
    Research 59(3), 2011. <https://doi.org/10.1287/opre.1110.0940>

[^codel]:
    Nichols, Jacobson, McGregor, Iyengar. "Controlled Delay Active Queue
    Management." RFC 8289, IETF, 2018. <https://www.rfc-editor.org/rfc/rfc8289>

[^bloat]:
    Bufferbloat project. "Introduction." bufferbloat.net.
    <https://www.bufferbloat.net/projects/bloat/wiki/Introduction/>
