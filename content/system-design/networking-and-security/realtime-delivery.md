---
title: Real-Time Delivery
summary:
  How a server tells millions of clients something the moment it happens,
  without losing what was sent while they were away.
type: concept
status: reviewed
tags: [networking, distributed-systems, latency, messaging]
last-verified: 2026-12-30
aliases: [real-time updates, server push]
terms:
  Long polling: "#polling-long-polling-and-push"
  Connection gateway: "#connection-gateways"
  Presence: "#presence"
requires:
  - ../core-concepts/networking-essentials.md
---

# Real-Time Delivery

## TL;DR

- Polling pays for low delay with requests. _N_ clients that poll every _T_
  seconds cost _N_/_T_ requests a second and wait _T_/2 on average. Long polling
  and push send roughly when there is news.
- Pushing needs _connection gateways_, a stateful tier that does little but hold
  sockets. Size it by memory and descriptors, and plan how it empties on deploy.
- To reach a user you need to know where the socket is. You can use a registry,
  a pub/sub topic the gateway subscribes to, or a hash that fixes the gateway in
  advance.
- The live channel may drop messages. Keep a numbered, durable log, have the
  client send its _cursor_ on reconnect, and replay what it missed.
- _Presence_ is heartbeats with a time-to-live, and its fan-out can outweigh the
  messages themselves.

## Why it matters

In HTTP the client asks and the server answers. A
[chat message](../../frontend-engineering/interview-problems/chat-client.md), a
driver's position, or a finished export arises on the server when nobody is
asking. The client can keep asking, which wastes requests and still delivers
late. The other option is for the server to keep a connection open and write to
it[^rfc6202].

Keeping it open changes the shape of the system. A stateless fleet can send any
request anywhere, but a held connection lives on one machine. So the publisher
has to find that machine, and a deploy disconnects people.

Bo's train enters a tunnel just as messages 3 and 4 arrive in his chat room. The
server writes them to a connection that no longer leads anywhere. When he
reconnects, perhaps to another machine, message 5 appears right after message 2.
Whatever the server sends during a gap is gone unless something kept it.

## How it works

### Polling, long polling, and push

- _Short polling_: ask every _T_ seconds. The server answers at once, with
  nothing if there is no news[^rfc6202].
- _Long polling_: ask, and the server holds the request until it has news or a
  timeout passes. The client then asks again[^rfc6202].
- _Push_: one long-lived response or socket that the server writes to, as
  [server-sent events or WebSocket](../core-concepts/networking-essentials.md#long-lived-connections).

Take 1,000,000 connected clients, each with one event a minute on average,
arriving at random. These are givens. Polling costs _N_/_T_ requests a second,
and an event waits half an interval on average. A long poll ends at the next
event or at the timeout _H_. So with random arrivals at rate _λ_ it lasts (1 −
e<sup>−λH</sup>)/_λ_ seconds on average, which is 23.6 s here for _H_ = 30 s.

| Style               | Requests a second | Added delay, mean     |
| ------------------- | ----------------: | --------------------- |
| Poll every 1 s      |         1,000,000 | 0.5 s                 |
| Poll every 5 s      |           200,000 | 2.5 s                 |
| Poll every 30 s     |            33,333 | 15 s                  |
| Long poll, 30 s     |            42,358 | about one network hop |
| Push (16,667 msg/s) |                 0 | about one network hop |

The figures here and in the sizing below come from
`scripts/experiments/realtime-delivery.ts`. Compare the two 30-second rows. The
long poll sends about a quarter more requests than the plain poll, and it
removes nearly all of the 15 seconds.

Long polling is not free of delay. After one response, the next event waits
until the client's next request arrives, so the worst case is over three network
transits[^rfc6202]. In HTTP/1.1, every exchange also carries full
headers[^rfc6202]. As events get frequent, the request rate climbs toward one
per event, unless events that queue up leave together in one response[^rfc6202].
Proxies also limit the hold. RFC 6202 reports success with timeouts of up to 120
seconds, and calls 30 seconds a safer value[^rfc6202]. Long polling and short
polling need nothing beyond ordinary requests, which is why they survive as
fallbacks.

### Connection gateways

A _connection gateway_ terminates client connections. For each one it keeps who
the user is and what they subscribe to. Business logic stays behind it, in
services that deploy often without touching a socket. Slack's Gateway Servers
are this tier. They are stateful, keep users' WebSocket subscriptions in memory,
and run in several regions so clients connect nearby[^slack]. In 2016, LinkedIn
reported 100,000 server-sent event connections per node[^linkedin-sse].

```mermaid
flowchart TD
    accTitle: A gateway tier in front of stateless services
    accDescr: Clients hold connections to gateways through a load balancer. Services append each message to a durable log and publish it to a router, which forwards it to the gateways that hold the recipients.
    C[Clients] --> LB[Load balancer]
    LB --> G1[Gateway 1]
    LB --> G2[Gateway 2]
    S[Services] --> L[(Durable log)]
    S --> R[Router]
    R --> G1
    R --> G2
```

_Figure: Only the gateways hold connections, so everything behind them can stay
stateless or store its state elsewhere._

**What a connection costs.** Each one takes a _file descriptor_, the operating
system's handle for a socket, plus kernel buffers and application state. Default
limits are far too low. One benchmark stopped at about 1,000 connections because
`ulimit -n` was 1,024[^phoenix], and LinkedIn hit a 30,000 per-process limit in
production[^linkedin-sse].

Memory is usually the next wall. LinkedIn saw about 20 KB of JVM heap per TLS
connection[^linkedin-sse]. A Phoenix server with 15 GB ran out of memory at
about 450,000 WebSockets[^phoenix], which is about 33 KB each, everything
included.

**Sizing one.** Givens: 10,000,000 concurrent connections, 40 KB each, 64 GB
machines with half the memory kept for connections.

1. Memory allows 32 GB ÷ 40 KB = 800,000 per machine.
2. Run far below that, say 250,000 (10 GB), because a dead gateway's whole load
   reconnects at once and CPU for fan-out has to fit too.
3. 10,000,000 ÷ 250,000 = 40 gateways. To survive losing one of three zones, the
   other two must hold everything: 60.

A balancer must also have the capacity. Every connection it opens to a backend
uses an ephemeral port, and gives it back only when the connection
closes[^linkedin-sse].

**Balancing.** A balancer places a connection once, when it opens, so a new
gateway stays empty until clients connect again
([connections versus requests](./load-balancing.md#connections-versus-requests)).
Prefer least connections to round robin, and rebalance by closing a few
connections on the crowded nodes.

**Draining.** A deploy must empty a gateway without dropping everyone in one
instant. The gateway stops accepting, then closes connections gradually. A
WebSocket close with code 1001 says the server is going away[^rfc6455], and the
client reconnects elsewhere after a random delay. The general sequence is
[graceful shutdown](../operations/health-checks.md#graceful-shutdown).

The pace is a trade. With 60 gateways holding about 167,000 each, closing 1,000
a second takes 167 s per node and 2.8 hours one node at a time. Four at a time
takes 42 minutes and quadruples the reconnect rate that the rest of the system
absorbs.

### Presence

_Presence_ answers "is this user connected now?". An open connection is
evidence, but a phone in a tunnel leaves a dead connection behind. So the client
or gateway sends a periodic
[heartbeat](../distributed-coordination/failover.md#detect), and the presence
store keeps each user's entry with a time-to-live slightly longer than the
period. In LinkedIn's design, the first heartbeat with no live entry publishes
"online" and later ones refresh the entry. A delayed trigger that finds it
expired publishes "offline"[^linkedin-presence].

With a heartbeat every 30 s and a time-to-live of 40 s, Bo beats at 0 s and
loses his signal at 10 s. If he is back at 35 s, his entry is still alive. If
his battery died instead, his friends see him online until just after 40 s, when
the trigger finds the entry expired.

A reconnect inside the time-to-live therefore causes no event at all. Without
that grace, a mobile user on a bad network _flaps_ between online and offline,
which looks wrong and sends every change to every watcher[^linkedin-presence]. A
longer period means fewer heartbeats and slower offline
detection[^linkedin-presence]. At one heartbeat per 30 s, ten million users cost
333,333 writes a second, so presence wants its own in-memory store, not the main
database.

Fan-out is the larger bill. Suppose each of those users changes state once in
ten minutes and has 100 watchers. That is 16,667 changes and 1,666,667
notifications a second, ten times the message rate if each user receives one
message a minute. The cure is to notify only those who are looking. For example,
Slack's clients get presence only for the users visible on screen[^slack]. When
a view opens, subscribe first and then fetch the current status, so that no
change falls between the two. Unsubscribe when the view closes.

### Routing a message to a connection

A service has a message for user 42 or room 7. Which gateway writes it?

| Approach              | How it finds the socket                                  | Cost                                              | Breaks when                                   |
| --------------------- | -------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------- |
| _Connection registry_ | A store maps user to gateway, and the sender looks it up | A write per connect and a lookup per recipient    | An entry outlives a dead gateway: expire it   |
| Pub/sub topic         | Each gateway subscribes to the topics its users need     | A subscription per topic per gateway, one publish | The broker drops messages while not listening |
| Hash to a gateway     | `hash(user or room)` names the gateway, clients go there | No lookup, but something must send clients there  | The set of gateways changes and sockets move  |

A registry suits one-to-one traffic, because it takes one lookup and one send.
Topics suit rooms, because the publisher does not care who is listening. With 40
gateways and members spread at random, a 10-member room touches about 9 gateways
and a 10,000-member room all 40. So the publisher sends at most 40 copies, and
each gateway does the last hop in memory.

Choose hashing when the node needs the room's state. The price is that clients,
or an intermediate tier, must follow the
[ring](../core-concepts/consistent-hashing.md). Slack mixes the last two.
Consistent hashing maps channels to stateful Channel Servers, and each Gateway
Server subscribes to the Channel Servers for its users' channels[^slack].

A plain broker is often at-most-once. Redis Pub/Sub never resends, so a
disconnected subscriber loses the message[^redis-pubsub]. That is acceptable
only because clients catch up from a log, as the next section shows. Delivering
to a huge room is a [fan-out](../reliability/fan-out-and-fan-in.md) problem of
its own.

### Reconnecting and catching up

Connections drop constantly. So treat the live channel as a fast, lossy copy and
a durable [log](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log)
as the truth.

1. Write each message to the log first and give it a **sequence number**. The
   number increases by one within its stream (a room, or a user's inbox).
2. The client remembers the highest number up to which it has everything: its
   _cursor_.
3. On reconnect it sends the cursor. The server replays what follows from the
   log, then continues live.

```figure
name: realtime-reconnect
alt:
  A room's message log and four users on two gateways. Messages published while
  a user is disconnected are marked as not received. Reconnecting with a cursor
  replays them from the log, and reconnecting without one leaves the gap.
guide:
  - "**The log row** is durable storage: a square for every message published."
  - "**on** is the gateway holding the user's connection, or off. **cur** is the
    cursor: everything up to that number has arrived."
  - "**A solid square** arrived live. **R** was replayed from the log. **×** was
    published and has not reached that user. **A dot** is not published yet."
  - "**drop** and **reconnect** act on the selected user. **send cursor** decides
    whether a reconnect asks the log for what was missed."
  - "Reconnect Bo with the box unticked, publish, and see that the gap stays and
    cur does not move. Then drop Bo and reconnect with it ticked."
```

_Figure: A push that nobody received is lost for good unless the client says
where it stopped and a log still has the rest._

The figure opens with Bo off, **cur** at 2, and two crosses under 3 and 4.
Reconnect him without the cursor and publish message 5. It arrives, but his
cursor stays at 2, because 3 and 4 are still missing. A client that stored the
highest number it had _seen_ would send 5, and the log would never replay the
other two.

SSE builds most of this in. Events may carry an `id`, and when the browser
reconnects it sends the last one in a `Last-Event-ID` header[^sse]. That is the
last ID it received, so the gateway must never send past a gap. With WebSocket
you design it all yourself. Two details matter:

```mermaid
sequenceDiagram
    accTitle: Catching up without a gap
    accDescr: The gateway subscribes to live messages before reading the log, so nothing falls between the two. The client discards any sequence number it already has.
    participant C as Client
    participant G as Gateway
    participant L as Log
    C->>G: reconnect, cursor 41
    G->>G: subscribe, hold live
    G->>L: read after 41
    L-->>G: 42, 43
    G-->>C: 42, 43
    G-->>C: held 43, 44
    Note over C: drops the second 43
```

_Figure: Subscribe first, then read the log. You can remove an overlap, but not
a gap._

- **Order of operations.** Reading the log before subscribing leaves a window in
  which a message reaches neither path. The read returns 42, then 43 is
  published, and only then does the gateway subscribe. The client gets 42
  and 44. Subscribing first produces duplicates, such as the second 43 in the
  diagram, which sequence numbers remove.
- **Gaps while connected.** If 45 follows 43, something got lost on the way.
  Fetch 44 from the log without waiting for a disconnect.

The server cannot replay from a cursor older than the log's retention. Answer
"resync" and have the client reload current state.

**Reconnect storms.** When a gateway dies, all its clients return together, each
asking the log to replay. That is a
[thundering herd](../reliability/thundering-herd.md#synchronized-clients). RFC
6455 asks clients to delay the first reconnect by a random time, suggesting 0 to
5 seconds, and then to back off[^rfc6455]. You can find the formulas under
[jitter](../reliability/timeouts-and-retries.md#jitter). For 250,000 clients, 5
seconds still means 50,000 reconnects a second. So choose the window from what
the survivors can accept, not from habit.

## Trade-offs

| Choice              | Gains                                                                   | Costs                                                            |
| ------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Short polling       | No server state, any server answers                                     | Delay or request load, one or the other                          |
| Long polling        | Low delay over ordinary requests[^rfc6202]                              | A held request per client, headers on each exchange[^rfc6202]    |
| SSE                 | Plain HTTP, and the browser reconnects and resends the last ID[^sse]    | Server-to-client only                                            |
| WebSocket           | Both directions on one connection[^rfc6455]                             | You build resume and heartbeats, and proxies must allow upgrades |
| Gateway tier        | Services deploy without disconnecting users                             | A stateful fleet to size, drain, and watch                       |
| Numbered log behind | Loss, reconnects, and slow clients all reduce to "read from the cursor" | A durable write per message and a replay path under load         |

Ask first how late is acceptable. If a
[dashboard](../../frontend-engineering/interview-problems/live-dashboard.md) may
be 30 seconds old, polling is the whole design, and none of the machinery above
is needed.

## Failure modes

- **Silent dead connections.** A network path can vanish without a close. Ping
  and pong frames check that the peer still answers[^rfc6455]. For SSE, a
  comment line every 15 seconds or so keeps legacy proxies from dropping an idle
  stream[^sse].
- **Slow consumers.** A client that reads slower than you write makes its
  outbound buffer grow until the gateway runs out of memory. One client then
  takes down everyone connected to that gateway. Bound each buffer and decide
  what happens when it fills
  ([backpressure](../reliability/backpressure.md#three-answers-to-a-fast-producer)).
  Drop typing indicators and keep only the newest presence state. For real
  messages, disconnect and let the cursor recover them.
- **Stale registry entries.** A crashed gateway never deregisters its users, so
  senders push messages to nothing. Expire entries by heartbeat.
- **Quadratic rooms.** Activity grows with the members, and so does the cost of
  each event, so work grows with the square. For example, 1,000 online people
  each saying one thing is a million notifications[^discord-million]. Discord
  splits fan-out across relay processes and sends less to sessions not viewing a
  server[^discord-million].
- **Deploy as outage.** Restarting many gateways at once turns a release into a
  reconnect storm.

## In practice

**Mobile push is the offline path.** When an app is not running there is no
socket, and the server hands the notice to the platform's service. That service
is not a log. APNs keeps at most one undelivered notification per app per
device, for up to 30 days. It may reorder or drop, and it limits an ordinary
payload to 4 KB[^apns]. FCM stores messages for offline devices for up to four
weeks by default, replacing those that share a collapse key[^fcm]. Treat a push
as "something is new" and let the app catch up from its cursor. The sending
pipeline is
[Design a Notification System](../interview-problems/notification-system.md).

## Worked example

**The situation.** Live comments on a sports site: 2,000,000 viewers at peak
across many matches, the biggest with 500,000. A comment should appear within
two seconds. A viewer whose train enters a tunnel should afterwards be able to
read every comment, if need be by scrolling back. These are givens of the
exercise.

**Step 1: rule out polling.** Two seconds of delay means polling every 2 s or
faster: 1,000,000 requests a second, nearly all empty on quiet matches.

**Step 2: choose the channel.** Viewers mostly read, and post rarely with an
ordinary request. That traffic is one-way, so choose SSE, with its built-in
resume.

**Step 3: size the gateways.** At 40 KB a connection and 200,000 per node, each
holds 8 GB of connection state: 10 nodes, 15 to survive a zone.

**Step 4: route by topic.** One topic per match. A gateway subscribes when its
first viewer of that match arrives. The busiest match costs the publisher at
most 15 sends per comment. The gateways do 500,000 writes between them, about
33,000 each. At 50 comments a second that is 1,666,667 writes per node, which is
too many, so batch. Each gateway flushes once a second, so it does 33,000 writes
a second, and the two-second budget still has a second to spare.

**Step 5: make it resumable.** Append each comment to a per-match log with a
sequence number used as the SSE `id`. After the tunnel the browser sends
`Last-Event-ID` and the gateway replays from a small in-memory tail of the log.
If more than a few hundred were missed, send the latest 50 and let the viewer
scroll for the rest, which comes from the log.

**Step 6: check the failure.** One gateway of 15 dies with 133,000 viewers. In
SSE, a `retry` field sets how long the browser waits before it reconnects[^sse].
So each gateway gives every stream a random `retry` of up to 10 s. That spreads
the load to 13,300 reconnects a second across 14 survivors, about 950 each.
Their in-memory tails serve these, not the database.

**What this did not solve.** Which comments to show when a match produces more
than anyone can read is a product and ranking question. Batching only moves the
bytes.

**The result.** The design is SSE through 15 gateways, one topic per match,
one-second batches, and a numbered log. It delivers inside two seconds. A tunnel
costs a replay, or some scrolling after a long one, and no comment is lost.

## In an interview

**Bring it up when** the design says "live", "instantly", or "notify": chat,
tracking, collaborative editing, dashboards
([Design a Chat System](../interview-problems/chat-system.md)).

**Say it in one breath:** "Clients hold a connection to a gateway tier. Services
append to a numbered log and publish to the gateways that need it. On reconnect
the client sends its cursor and catches up, and offline users get a mobile
push."

**Then name the cost:** a stateful tier that must be sized, drained, and
protected from reconnect storms.

**Expect these follow-ups:**

- How does a message find the right gateway? What if that gateway just died?
- How do you deploy the gateways?
- A room has a million members. What changes?
- How do you know a user is online, and who needs to be told?

## Self-check

<details>
<summary>500,000 clients poll every 10 seconds. What is the request rate and the mean delay?</summary>

50,000 requests a second, and an event waits 5 seconds on average, half the
interval.

</details>

<details>
<summary>Why subscribe to the live topic before reading the log on reconnect?</summary>

Anything published between a log read and a later subscription reaches neither
path. Subscribing first only risks receiving a message twice, and the sequence
number removes the copy.

</details>

<details>
<summary>A user reconnects within the presence time-to-live. What do their watchers see?</summary>

Nothing. The entry never expired, so the system publishes no offline or online
event.

</details>

<details>
<summary>Why is a mobile push not enough to deliver chat messages?</summary>

It is best effort: APNs may drop or reorder, and stores only one undelivered
notification per app. It says that something is new, and the log delivers it.

</details>

## Related

- [Networking Essentials](../core-concepts/networking-essentials.md#long-lived-connections):
  the WebSocket and SSE protocols this entry builds on.
- [Load Balancing](./load-balancing.md): why long-lived connections stay where
  they were first placed.
- [Message Queues and Streams](../core-concepts/message-queues.md): the logs and
  pub/sub that carry messages to gateways.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md): the arithmetic of
  one event with many recipients.
- [Thundering Herd](../reliability/thundering-herd.md): getting a gateway's
  clients back without knocking over the next one.
- [Backpressure](../reliability/backpressure.md): what to do about the consumer
  that cannot keep up.
- [Design a Chat System](../interview-problems/chat-system.md): these pieces
  assembled into one design.
- [Design a Notification System](../interview-problems/notification-system.md):
  the offline path in full.
- [Design a File Storage and Sync Service](../interview-problems/file-sync.md):
  long polling that tells devices to read what changed.

## Sources

[^rfc6202]:
    Loreto, Saint-Andre, Salsano, Wilkins. "Known Issues and Best Practices for
    the Use of Long Polling and Streaming in Bidirectional HTTP." RFC
    6202, 2011. <https://www.rfc-editor.org/rfc/rfc6202>

[^rfc6455]:
    Fette, Melnikov. "The WebSocket Protocol." RFC 6455, 2011.
    <https://www.rfc-editor.org/rfc/rfc6455>

[^sse]:
    WHATWG. "HTML Living Standard", Server-sent events.
    <https://html.spec.whatwg.org/multipage/server-sent-events.html>

[^slack]:
    Thangudu. "Real-time Messaging." Slack Engineering, 2023.
    <https://slack.engineering/real-time-messaging/>

[^phoenix]:
    Rennie. "The Road to 2 Million Websocket Connections in Phoenix." Phoenix
    blog, 2015.
    <https://phoenixframework.org/blog/the-road-to-2-million-websocket-connections>

[^linkedin-sse]:
    Gupta, Snyder. "Instant Messaging at LinkedIn: Scaling to Hundreds of
    Thousands of Persistent Connections on One Machine." LinkedIn
    Engineering, 2016.
    <https://www.linkedin.com/blog/engineering/archive/instant-messaging-at-linkedin-scaling-to-hundreds-of-thousands->

[^linkedin-presence]:
    Gupta, Lay. "Now You See Me, Now You Don't: LinkedIn's Real-Time Presence
    Platform." LinkedIn Engineering, 2018.
    <https://www.linkedin.com/blog/engineering/product-design/now-you-see-me-now-you-dont-linkedins-real-time-presence-platf>

[^discord-million]:
    Pisetsky. "Maxjourney: Pushing Discord's Limits with a Million+ Online Users
    in a Single Server." Discord, 2023.
    <https://discord.com/blog/maxjourney-pushing-discords-limits-with-a-million-plus-online-users-in-a-single-server>

[^redis-pubsub]:
    Redis. "Redis Pub/sub." <https://redis.io/docs/latest/develop/pubsub/>

[^apns]:
    Apple. "Sending notification requests to APNs." Apple Developer
    Documentation.
    <https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns>

[^fcm]:
    Google. "Set the lifespan of a message." Firebase Cloud Messaging
    documentation.
    <https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan>
