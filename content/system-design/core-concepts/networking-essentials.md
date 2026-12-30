---
title: Networking Essentials
summary:
  What a request pays to cross the network (TCP, TLS, QUIC, HTTP, DNS, and load
  balancers), counted in round trips, and how a design pays less.
type: concept
status: reviewed
tags: [networking, protocols, latency, load-balancing]
last-verified: 2026-12-30
terms:
  TCP: "#tcp-and-udp"
  Head-of-line blocking: "#tcp-and-udp"
  UDP: "#tcp-and-udp"
  TLS: "#tls"
  HTTP/2: "#http11-http2-and-http3"
  HTTP/3: "#http11-http2-and-http3"
  QUIC: "#quic"
  DNS: "#dns"
  localhost: "#localhost-127001-and-0000"
  Loopback address: "#localhost-127001-and-0000"
  0.0.0.0: "#localhost-127001-and-0000"
  WebSocket: "#long-lived-connections"
  Server-sent events: "#long-lived-connections"
---

# Networking Essentials

## TL;DR

- A request cannot leave until its connection exists, and building a connection
  takes **round trips**. TCP takes one, TLS 1.2 takes two, and TLS 1.3 takes
  one. The request itself then takes one more. QUIC opens transport and
  encryption in one round trip, and a resumed connection can carry the request
  in its first flight.
- A round trip is as long as the path is. So a design has two levers. It can use
  **fewer** round trips (reuse connections, resume sessions, newer protocols).
  It can also use **shorter** ones (finish the handshake at a server near the
  user).
- One connection can carry many requests, but how well depends on the version.
  HTTP/1.1 answers one at a time. HTTP/2 interleaves them, but one lost packet
  stalls them all. HTTP/3 lets every stream recover on its own.
- DNS is a chain of caches. The TTL on a record is how long clients may keep
  using an address after you have changed it.
- A layer 4 load balancer spreads _connections_, while a layer 7 one spreads
  _requests_. The difference shows when one long-lived connection carries many
  requests, as with HTTP/2 and gRPC.

## Why it matters

A handler that runs in 5 ms can still take half a second to answer. The time
goes by before the request arrives, while the client opens a connection and the
two sides agree on encryption keys. Each of those is an exchange of messages.
Each exchange costs one _round trip_: a message reaches the other side and the
reply comes back. The time this takes is the _round-trip time_, or RTT.

A faster server cannot shorten a round trip, because the time passes on the
path. A design does control how many round trips a request waits for. Take a
user 150 ms of round-trip time away from the server. This is an illustration,
and [Numbers to Know](./numbers-to-know.md) has reference figures. On a new
connection with TCP and TLS 1.2, the first byte of the response takes 600 ms to
arrive, which is four round trips. On a connection that is already open, the
same request waits for one: 150 ms.

```chart
type: bar
title: Round trips before the first response byte
subtitle: One HTTP request. DNS lookup and server time not counted
labels:
  - "TCP + TLS 1.2, new"
  - "TCP + TLS 1.2, resumed"
  - "TCP + TLS 1.3, new"
  - "TCP + TLS 1.3, resumed + 0-RTT"
  - "QUIC, new"
  - "QUIC, resumed + 0-RTT"
  - "Any stack, connection already open"
series:
  - name: Round trips
    values: [4, 3, 3, 2, 2, 1, 1]
source:
  Counted from the handshake flows in RFC 9293, RFC 5246, RFC 9846, and RFC
  9000 by `scripts/experiments/networking-essentials.ts`.
```

_Figure: The same request waits for between one and four round trips, depending
on choices made below the application[^tcp][^tls12][^tls13][^quic]._

## How it works

### The layers that matter

The Internet's protocols form a stack of layers. Each one uses the layer below
it and adds one service on top[^hosts]. Four of them decide what a request
costs.

| Layer       | Protocol | What it adds                                                                                                    | What it costs                                                |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Internet    | IP       | Carries a packet from one host to another, with no guarantee: it may be lost, duplicated, or reordered[^hosts]. | Nothing to set up.                                           |
| Transport   | TCP      | A reliable, in-order stream of bytes[^tcp].                                                                     | One round trip to open. One lost packet delays what follows. |
| Transport   | UDP      | Ports and a checksum on top of IP, and little else[^udp].                                                       | Nothing to set up, and nothing guaranteed.                   |
| Transport   | QUIC     | Many reliable streams, each in order on its own, with TLS 1.3 built in. It runs on UDP[^quic].                  | One round trip to open, encryption included.                 |
| Security    | TLS      | Protection against eavesdropping, tampering, and forgery[^tls13].                                               | One or two round trips to open.                              |
| Application | HTTP     | Requests and responses.                                                                                         | One round trip per request.                                  |

DNS stands beside the stack: it turns a name into an IP address before any of
these layers can start.

### TCP and UDP

**TCP opens with a handshake.** The client sends a `SYN`, the server answers
`SYN-ACK`, and the client acknowledges. The client may send data along with that
acknowledgment, so the handshake costs it one round trip[^tcp]. An extension,
_TCP Fast Open_, lets a returning client send data in its first packet and save
that round trip. The server may receive that data twice, so the application must
tolerate repeats[^tfo]. The counts in this entry leave it out.

**TCP delivers bytes in order.** It numbers them, detects loss, and retransmits
what went missing[^tcp]. The price of "in order" is that when the network loses
one packet, every byte behind it waits for the retransmission. That includes
bytes that belong to an unrelated request. This is _head-of-line blocking_, and
it returns in the HTTP section below.

**A new TCP connection starts slowly.** With an initial window of ten packets,
it may send at most 14,600 bytes before it hears back, and it grows from
there[^iw10]. A response that fits in that first flight takes one round trip,
and a larger one takes more. For the user with the 150 ms round trip, a
40,000-byte response takes at least 150 ms longer. TCP can also put a connection
that sat idle for long back to a small window[^iw10]. So a connection in steady
use is worth more than the handshake it saves.

**UDP does none of this.** It sends a single message with no setup, and promises
neither delivery nor protection against duplicates[^udp]. Reach for it when the
application brings its own reliability, as [QUIC](#quic) does[^quic].

### TLS

TLS sits on TCP and adds its own handshake. In it, the two sides agree on keys,
and the server proves its identity with a
[certificate](../networking-and-security/mtls.md#certificates-and-chains).

- **TLS 1.2** takes two round trips. The first exchanges hellos and the server's
  certificate. The second exchanges key material and confirms it[^tls12].
- **TLS 1.3** takes one. The client guesses the key-exchange method and sends
  its share in the first message, so the server can finish in its reply. A wrong
  guess costs a retry[^tls13].

A client that connected before can _resume_. Both sides then reuse key material
that they kept from the earlier session instead of starting from nothing.

- In TLS 1.2, resumption shortens the handshake to one round trip[^tls12].
- In TLS 1.3, resumption is still one round trip, but the server skips sending
  and proving its certificate[^tls13].
- TLS 1.3 also allows _early data_, or _0-RTT_. On a resumed connection the
  client sends its request in the first flight, before the server
  replies[^tls13].

> [!WARNING]
> An attacker can replay early data. Someone who records the client's first
> flight can send it again, and TLS does not guarantee the server will
> notice[^tls13]. An HTTP client must send only safe methods this way, and a
> server may refuse with `425 Too Early`[^early-data]. Never let a payment or
> any other [non-idempotent](./api-design.md#retries-and-idempotency-keys)
> action ride in early data.

### QUIC

TCP and TLS are separate layers, so each one asks for its own handshake. TCP
also sees only one stream of bytes, so one lost packet holds back everything
behind it. _QUIC_ is a transport that does the work of both layers, on top of
UDP[^quic]. UDP lets it cross most of the network equipment that exists today.
It also lets QUIC ship inside an application, without waiting for the operating
system[^quic-apply].

```mermaid
flowchart TB
    accTitle: The layers under HTTP/2 and under HTTP/3
    accDescr: HTTP/2 runs on TLS, which runs on TCP, which runs on IP. HTTP/3 runs on QUIC, which contains TLS 1.3 and runs on UDP, which runs on IP.
    subgraph one [Two handshakes]
        H2[HTTP/2] --> S[TLS] --> T[TCP] --> I1[IP]
    end
    subgraph two [One handshake]
        H3[HTTP/3] --> Q[QUIC with TLS 1.3 inside] --> U[UDP] --> I2[IP]
    end
```

_Figure: QUIC takes the place of both TCP and TLS, so opening a connection and
agreeing on keys happen together._

- **One handshake.** QUIC carries the TLS 1.3 handshake inside its own, so a new
  connection is ready after one round trip. A resumed one can carry a request in
  its first flight. That request can be replayed, exactly as with early data
  over TCP[^quic-tls].
- **Independent streams.** One connection carries many streams, and QUIC keeps
  bytes in order only within each stream. A lost packet holds back only the
  streams whose data it carried[^quic].
- **Its own reliability.** QUIC detects loss and controls congestion, which UDP
  does not. It sends lost data again in a new packet with a new number. So an
  acknowledgment always says which of the two packets arrived[^quic-recovery].
- **Connections that can move.** An ID, rather than a pair of addresses,
  identifies the connection. So a client can move to a new network path without
  starting over, for example when a phone leaves Wi-Fi[^quic].

The last point needs help from the server side. A load balancer that picks a
server by address and port may send the moved client to a different server. That
server does not know the connection[^quic]. One solution is to put routing
information in the connection ID, so the balancer can find the right
server[^quic-apply].

QUIC also cannot be the only way in. Studies have found that between 3% and 5%
of networks block all UDP traffic. An application on QUIC therefore needs
another transport to fall back to, or it fails on those networks. For HTTP, the
fallback is TLS over TCP[^quic-apply].

### Counting round trips

Stack the pieces and count: the round trips of each handshake, plus one for the
request and the first byte of its response.

```figure
name: handshake-round-trips
alt:
  A ladder diagram between a client and a server showing every message sent
  before the first byte of an HTTP response. TCP with TLS 1.2 on a new
  connection takes four round trips. TLS 1.3, QUIC, resumption with early data,
  and connection reuse each remove some, down to one.
stack: tls12
connection: new
rtt: 100
guide:
  - "**Each slanted line** is one message crossing the network. A pair, out and
    back, is one round trip. Time runs downward, and the scale on the right is
    fixed at four round trips."
  - "**The label on the left** names the phase a round trip belongs to. The
    phases are TCP opening, TLS or QUIC agreeing on keys, and HTTP carrying the
    request. Color repeats the phase, and the list beside the ladder gives the
    counts."
  - "**The heavy line and the square** mark the first byte of the response
    reaching the client. Everything above it is waiting."
  - "**Connection** picks a first-ever connection, a new one that resumes an
    earlier TLS session, or one still open from a previous request."
  - "**0-RTT early data** lets the request leave in the client's first TLS
    message. It applies only to a resumed TLS 1.3 or QUIC connection, and is
    grayed out otherwise."
  - "Start from TCP + TLS 1.2 on a new connection. Step through TLS 1.3, then
    QUIC, then resumed with 0-RTT, and the heavy line climbs from four round
    trips to one. Then drag the round trip to 300 ms and read the totals again."
```

_Figure: Every protocol generation removes a round trip of setup, and a
connection that is already open removes all of it. DNS and server time are not
drawn._

Try TLS 1.3 on a resumed connection without 0-RTT. The count stays at three,
because resuming saves the certificate and not a trip. Then compare the two ways
to reach one round trip: QUIC resumed with 0-RTT, and a connection that is
already open. They take the same time, but only the open one can carry a payment
safely. An attacker can replay the 0-RTT request.

### HTTP/1.1, HTTP/2, and HTTP/3

Once the connection exists, a request costs one round trip, unless it has to
wait behind another request. The three versions of HTTP differ mostly in how
they share one connection.

|                                     | HTTP/1.1                                  | HTTP/2                                  | HTTP/3                                        |
| ----------------------------------- | ----------------------------------------- | --------------------------------------- | --------------------------------------------- |
| Runs on                             | TCP                                       | TCP                                     | QUIC, over UDP, with TLS 1.3 built in[^http3] |
| Requests in flight on a connection  | One answered at a time, in order[^http11] | Many, interleaved[^http2]               | Many, each on its own stream[^http3]          |
| A slow response holds up            | Everything queued behind it[^http11]      | Nothing                                 | Nothing                                       |
| A lost packet holds up              | That connection                           | Every request on the connection[^http3] | Only the streams with data in it[^quic]       |
| How a client gets parallel requests | Several connections to the server[^http2] | One connection                          | One connection                                |

**HTTP/1.1** keeps the connection open after a response, so later requests skip
the handshake[^http11]. But responses come back in the order the client sent the
requests, so one slow response blocks the rest. Clients work around it by
opening several connections, and each one costs the server resources[^http11].

**HTTP/2** splits one TCP connection into _streams_ and interleaves them, so a
slow response no longer blocks the others. It also
[compresses the headers](../networking-and-security/compression.md#header-compression-hpack-and-qpack)
that every request repeats[^http2]. The catch is underneath. TCP sees one stream
of bytes, so a single lost packet stalls every request on the connection until
TCP retransmits it[^http3].

**HTTP/3** replaces TCP and TLS with [QUIC](#quic), and gives each request its
own stream[^http3]. So a lost packet holds back only the requests whose data it
carried[^quic]. Header compression can still make one stream wait for another,
and the sender has some control over how much[^http3]. The client also gets the
rest of what QUIC offers: one handshake instead of two, and a connection that
can survive a change of network.

An app asks for a map image and an order's status on one connection. The network
loses a packet that carries part of the map. The next packet carries the whole
status, and it arrives. Over HTTP/2, TCP holds that status back until the
missing piece of the map comes again. Over HTTP/3, the app gets the status at
once, and only the map waits.

There are two cautions about HTTP/3. One way a client learns that a server
speaks it is an `Alt-Svc` header on a response fetched over TCP. A client that
finds out this way pays TCP's price on its first visit. And where the network
blocks UDP, the client falls back to HTTP over TCP[^http3].

### DNS

Before the client can address its first packet, it needs the server's IP
address. It asks a _recursive resolver_ to find it[^dns]. A recursive resolver
is a server that does the whole lookup on the client's behalf.

```mermaid
sequenceDiagram
    accTitle: Resolving a name when nothing is cached
    accDescr: The client asks its recursive resolver. A root server refers the resolver to a TLD server, which refers it to the domain's authoritative server. The resolver gets the address there, caches it, and returns it.
    participant C as Client
    participant R as Resolver
    participant Root as Root
    participant T as TLD
    participant A as Domain's server
    C->>R: api.example.com?
    R->>Root: api.example.com?
    Root-->>R: ask the com servers
    R->>T: api.example.com?
    T-->>R: ask the example.com servers
    R->>A: api.example.com?
    A-->>R: address, TTL 300
    Note over R: cached for 300 s
    R-->>C: address
```

_Figure: A cold lookup costs the resolver a round trip per server it asks. The
next client to ask within the TTL gets the cached answer in one._

Count the pairs of arrows. The first client waits for its own round trip to the
resolver, and also for the resolver's three round trips to the other servers.
All four pass before the client can send the first `SYN`.

The resolver looks in its cache first. If the answer is not there, it starts
from the closest servers it knows. It then follows referrals downward until a
server that is authoritative for the name answers[^dns]. Every record carries a
_TTL_ (time to live): the number of seconds a cache may keep it[^dns].

For a design, the TTL is a dial with two bad ends.

- A **long TTL** means few lookups, but clients keep using a changed address
  until the cached copies expire. If the address in the figure changes one
  minute after the resolver cached it, clients may get the old one for 240 more
  seconds.
- A **short TTL** means changes spread quickly, at the price of more lookups.
  Each lookup is a delay in front of a new connection.

The specification itself describes the usual compromise: lower the TTL ahead of
a planned change, then raise it again[^dns].

### localhost, 127.0.0.1, and 0.0.0.0

These three appear in the same configuration files, and people swap them freely
until something cannot connect. They are three different kinds of thing.

- **`127.0.0.1` is an address.** It is the usual _loopback address_: whatever
  you send to it comes back to your own machine, and must never appear on a
  network[^hosts]. IPv6 has one too, `::1`[^ipv6-addr].
- **`localhost` is a name.** It resolves to a loopback address, and that can be
  the IPv4 one or the IPv6 one[^localhost].
- **`0.0.0.0` means "no particular address".** A server that listens on it
  accepts connections on every IPv4 address the machine has[^ip7]. It is not a
  destination, and the standard forbids sending a packet to it[^hosts].

A client chooses an address to connect _to_, while a server chooses an address
to listen _on_. The server's choice decides who can reach it at all, before any
password is checked:

| The server listens on | The same machine connects                        | Another machine connects                               |
| --------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| `127.0.0.1`           | Yes, over IPv4                                   | No                                                     |
| `::1`                 | Yes, over IPv6                                   | No                                                     |
| `0.0.0.0`             | Yes, over IPv4                                   | Yes, at any IPv4 address of the server, firewall aside |
| `::`                  | Yes. On Linux, over IPv4 too by default[^v6only] | Yes, in the same way                                   |

So a log line that says "listening on 0.0.0.0:8080" does not give you a link to
open. On the same machine, open `http://localhost:8080`. From another machine,
use the server's own address or name.

Most confusion comes from three situations.

**The server runs, but `localhost` refuses the connection.** The server listens
only on `127.0.0.1`, and the client resolved `localhost` to `::1`. A client that
tries every address it was given moves on to the next one[^happy]. A client that
tries only the first one fails. Write `127.0.0.1` in the client, or let the
server listen on both loopback addresses.

**It works in the container, but not from outside.** A container normally has a
network of its own, with its own loopback address[^netns]. A server that listens
on `127.0.0.1` in there can only be reached from inside. Publishing the port
does not help, because the traffic enters the container through another
interface. The server must listen on `0.0.0.0` inside the container.

```mermaid
flowchart LR
    accTitle: A published port and the container's loopback address
    accDescr: A request to the host's port 8080 enters the container through its network interface. It reaches the server that listens on 0.0.0.0. It cannot reach the server that listens on 127.0.0.1, which only programs inside the container can use.
    C[Browser on the host] -->|"port 8080"| E
    subgraph box [Container]
        E[Network interface] --> A["Server on 0.0.0.0"]
        E -. refused .-> L["Server on 127.0.0.1"]
        I[Program inside] --> L
    end
```

_Figure: Inside a container, 127.0.0.1 means the container. A published port
arrives from outside, so only the server on 0.0.0.0 answers it._

The same is true in the other direction. An app in one container cannot find a
database in another one at `localhost`, because that is the app's own container.
Put both on a user-defined network and use the database container's
name[^docker-net]. The exception is containers that share a network, as a
[sidecar](../operations/sidecar.md) and its application do.

**A development database is open to everyone.** `docker run -p 5432:5432`
publishes the port on all addresses of the host, so other machines may be able
to reach it[^docker-ports]. Put the loopback address in front,
`-p 127.0.0.1:5432:5432`, and only the host can connect[^docker-ports]. Before
Docker 28.0.0, machines on the same network segment could still reach such a
port[^docker-ports].

> [!TIP]
> Listen on `127.0.0.1` unless someone else has to connect. In a container,
> listen on `0.0.0.0` and limit access where you publish the port.

### Load balancers: layer 4 and layer 7

A [load balancer](../networking-and-security/load-balancing.md) spreads traffic
over a set of backends. The layer it works at decides what it can see, and so
what it can spread.

```mermaid
flowchart LR
    accTitle: Layer 4 and layer 7 load balancing
    accDescr: A layer 4 balancer passes each client connection whole to one backend. A layer 7 balancer ends the client connection and sends each request over its own connections to any backend.
    C1[Client] -- one connection --> L4[L4 balancer]
    L4 -- same connection --> B1[Backend 1]
    C2[Client] -- one connection --> L7[L7 balancer]
    L7 -- request 1 --> B2[Backend 2]
    L7 -- request 2 --> B3[Backend 3]
```

_Figure: A layer 4 balancer decides once per connection, while a layer 7
balancer decides once per request._

A **layer 4** balancer works on connections. It picks a backend when a
connection starts and sends every packet of that connection to the same
place[^maglev]. It never reads the requests inside, which makes it cheap and
fast[^grpc-lb]. In the figure, both requests of a layer 4 client would reach
Backend 1.

A **layer 7** balancer ends the client's connection, reads each HTTP request,
and chooses a backend per request. It can route on the request's contents, such
as a path or a cookie, and it forwards over its own connections to the
backends[^grpc-lb]. To read a request inside TLS it has to end the TLS session
itself. That is more work per request than layer 4[^grpc-lb]. It is worth paying
when a few long-lived connections carry most of the requests, or when the route
depends on the request's contents.

For round trips, what matters about a layer 7 balancer is where it stands. The
same is true of any
[proxy](../core-technologies/api-gateway.md#gateway-balancer-proxy-mesh) that
ends connections. The client's handshake ends at the proxy. So if you put the
proxy near the user and keep its connections to the backends open, the
handshake's round trips become short ones. The [worked example](#worked-example)
does exactly this.

### Long-lived connections

Request and response is the wrong shape when the server has news the client did
not ask for. Two standard ways keep a connection open instead.

- **WebSocket** starts as an HTTP/1.1 request that asks to upgrade the
  connection. After the server agrees, it is a two-way channel on which either
  side sends whenever it wants[^websocket]. Over HTTP/2, a WebSocket takes one
  stream, and the connection can carry other requests beside it[^websocket-h2].
- **Server-sent events (SSE)** is an ordinary HTTP response that does not end.
  The server keeps writing events to it. It is one-way, and the browser
  reconnects by itself. If the server gave its events IDs, the browser sends
  back the last one it saw[^sse].

Use SSE when only the server talks, and WebSocket when both sides do. Either
way, each client now holds a connection, and usually some state, on one
particular server. That matters for load balancing and deploys (see
[Failure modes](#failure-modes)). Choosing between these and polling belongs to
[Real-Time Delivery](../networking-and-security/realtime-delivery.md#polling-long-polling-and-push).

## Trade-offs

Every lever in this entry trades latency against something else. Check the first
row before any other, because a reused connection costs one round trip on any
stack. Nothing else in the table saves as much.

| Choice                                | You gain                                                               | You pay                                                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Reuse connections (keep-alive, pools) | The handshake is paid once, and the connection is past its slow start. | Idle connections hold server resources[^http11], and stay attached to one backend.                                                         |
| TLS 1.3 early data                    | One round trip less on a resumed connection[^tls13].                   | The request can be replayed, so only safe requests qualify[^early-data].                                                                   |
| HTTP/2 instead of HTTP/1.1            | Many requests on one connection, compressed headers[^http2].           | All requests share one TCP connection's fate: a loss stalls them together[^http3].                                                         |
| HTTP/3 instead of HTTP/2              | A one-round-trip handshake and streams that fail independently[^quic]. | Some networks block UDP, so the TCP path must stay[^http3]. Google's pre-standard QUIC cost more CPU than TLS over TCP[^quic-deploy].      |
| Layer 7 balancer instead of layer 4   | Per-request balancing and routing on request contents[^grpc-lb].       | More processing and latency per request[^grpc-lb], and a place where traffic is decrypted.                                                 |
| Short DNS TTL                         | Address changes reach clients quickly.                                 | More lookups, each one a delay before a new connection[^dns].                                                                              |
| WebSocket instead of SSE              | Both sides can send[^websocket].                                       | The protocol is a handshake and message framing[^websocket]. You write the reconnecting and the last-event ID that SSE has built in[^sse]. |

Two neighbors are out of scope here. [Caching](./caching.md) covers caching
responses, and using a [CDN](../networking-and-security/cdn.md) to do it near
the user. The latency and throughput figures to plug into these counts are in
[Numbers to Know](./numbers-to-know.md).

## Failure modes

- **Reconnect storms.** A deploy or a balancer restart closes every connection
  at once. All clients then pay the full handshake
  [together](../reliability/thundering-herd.md#synchronized-clients), and the
  servers pay for all those handshakes in the same moment. Close connections
  gradually, and make clients wait a
  [randomized, growing delay](../reliability/timeouts-and-retries.md) before
  reconnecting. The SSE standard suggests backoff for the same reason[^sse].
- **One loss stalls everything.** On a lossy network, HTTP/2's single TCP
  connection turns one lost packet into a pause for every request in
  flight[^http3]. HTTP/3 limits the pause to the affected streams[^quic].
- **Replayed early data.** A request sent as 0-RTT arrives twice, and the server
  performs it twice[^tls13]. Accept early data only for requests that are safe
  to repeat[^early-data]. Rule this one out first. The other failures here cost
  time or availability, but this one can repeat a payment.
- **UDP is blocked.** Where a network drops UDP, an HTTP/3 client has to fall
  back to TCP[^http3]. HTTP/3 is an optimization, so the TCP path has to keep
  working.
- **Stale DNS.** After a
  [failover](../distributed-coordination/failover.md#redirect), clients keep
  connecting to the old address until their cached record expires[^dns].
- **Uneven load behind a layer 4 balancer.** HTTP/2, and so
  [gRPC](./api-design.md#three-styles-of-contract), uses long-lived connections
  that each carry many requests. The balancer chooses a backend once per
  connection, so
  [load follows connections, not requests](../networking-and-security/load-balancing.md#connections-versus-requests).
  Three clients with one connection each may send 900, 50, and 50 requests per
  second to three backends. One backend then does 90% of the work, although each
  has one connection. A layer 7 balancer spreads the requests instead[^grpc-lb].
- **WebSocket and SSE stay where they started.** A layer 7 balancer does not
  help here. After a connection becomes a WebSocket, AWS's layer 7 balancer, for
  example, stops applying its routing rules to it[^elb]. An SSE stream is a
  single response, so one backend sends all of it. To spread them again, close
  some connections and
  [let the clients reconnect](../networking-and-security/realtime-delivery.md#connection-gateways).
- **Silent connections get dropped.** Some proxies on the path close an HTTP
  connection that stays quiet for a short while. That is why the SSE standard
  suggests sending a comment line every 15 seconds or so[^sse]. WebSocket has
  ping frames that can serve as the keepalive[^websocket].

## In practice

- **Google's QUIC deployment** used Google's own pre-standard version of the
  protocol. It cut Search latency by 8.0% on desktop and 3.6% on mobile. It cut
  YouTube rebuffering by 18.0% and 15.3%. The gains were larger where round
  trips were longer and loss was higher. At first, serving it cost about 3.5
  times the CPU of TLS over TCP. Google later reduced that to about
  twice[^quic-deploy].
- **Google's Maglev** is a layer 4 balancer. It hashes each packet's addresses
  and ports and uses [consistent hashing](./consistent-hashing.md) to pick a
  backend. It then remembers the choice, so a connection stays on one
  backend[^maglev].
- **AWS's load balancers** come in both kinds. The Network Load Balancer picks a
  target with a hash of the flow and keeps each TCP connection on that target
  for its life. The Application Load Balancer evaluates routing rules per
  request, and sends requests from many client connections over shared
  connections to a target[^elb].

## Worked example

**The situation.** A mobile app shows the status of an order. Its API runs in
one region. For users on another continent, the round trip to the origin is 160
ms long. A proxy location near those users, an _edge_, is 20 ms from them and
150 ms from the origin. The app's first call after launch is `GET /status`, and
it makes more calls after that. The budget for network time before the first
response byte is 350 ms for the first call and 200 ms for later ones. Assume
that DNS is cached, and leave server time out. All of these are givens of the
exercise, not measurements of a real system.

**Step 1 — Count what happens today.** The app uses HTTP/1.1 with TLS 1.2 and
opens a new connection for every call. Each call waits for four round trips: one
for TCP, two for TLS, one for the request. That is 4 × 160 = 640 ms, on every
call. The app misses both budgets.

**Step 2 — Reuse the connection.** With keep-alive, later calls skip the
handshake and wait for one round trip: 160 ms, inside the 200 ms budget. The
first call after launch is still 640 ms.

**Step 3 — Take round trips out of the first call.** TLS 1.3 brings it to three
round trips: 480 ms, which is still over. A returning user can resume with 0-RTT
and send `GET /status` in the first flight. That takes two round trips, or 320
ms, which is inside the budget. 0-RTT is acceptable here only because the call
is a safe read. It also does not help a first-time user, who still waits 480 ms
for the answer. HTTP/3 would give that user two round trips, or 320 ms in all,
if the app tries it at once instead of waiting for an `Alt-Svc` header[^http3].
But if a network blocks UDP, the client is back on TCP and waits 480 ms again.
So the budget can depend on neither one.

```figure
name: handshake-round-trips
alt:
  The same ladder diagram set to the numbers of the exercise. TCP with TLS 1.2
  on a new connection at 160 ms per round trip gives four round trips. That is
  640 ms before the first response byte.
stack: tls12
connection: new
rtt: 160
guide:
  - "**The ladder** starts at step 1. The list beside it states the total in
    milliseconds."
  - "Replay the steps. Choose **already open** for step 2 (160 ms). Then choose
    **TCP + TLS 1.3** on a **new** connection (480 ms), then **resumed** with
    **0-RTT** (320 ms)."
  - "Then set the round trip to 20 ms with TCP + TLS 1.3 on a new connection.
    The two round trips of setup cost 40 ms instead of 320 ms: that is what
    step 4 buys."
```

_Figure: At 160 ms per round trip, a new TCP connection without 0-RTT cannot
deliver the first byte inside 350 ms, whichever TLS version it uses._

**Step 4 — Make the round trips shorter.** Put a layer 7 proxy at the edge and
end TLS there. The proxy keeps a pool of connections to the origin open. Now the
handshake's round trips cost 20 ms each, and only the request itself crosses the
long hop.

```mermaid
sequenceDiagram
    accTitle: A first call through an edge proxy
    accDescr: The client completes the TCP and TLS 1.3 handshakes with a nearby edge proxy in two short round trips. Its request then crosses the long hop to the origin once, on a connection the proxy already holds open.
    participant C as Client
    participant E as Edge proxy
    participant O as Origin
    Note over E,O: connection already open
    C->>E: SYN
    E-->>C: SYN-ACK
    C->>E: ClientHello
    E-->>C: ServerHello, Finished
    C->>E: Finished + GET /status
    E->>O: GET /status
    O-->>E: 200 OK
    E-->>C: 200 OK
    Note over C,E: 20 ms per round trip
    Note over E,O: 150 ms per round trip
```

_Figure: The handshake is paid in 20 ms round trips, and only the request
crosses the 150 ms hop._

With TCP and TLS 1.3 to the edge, a first call costs two short round trips of
setup. Then comes one trip through the edge to the origin and back. The total is
2 × 20 + (20 + 150) = 210 ms. That holds for every user, new or returning, UDP
or not. If the app tries HTTP/3 to the edge at once, it is 20 + 170 = 190 ms.

The edge is not free. A later call on an open connection now takes 170 ms
instead of 160 ms, because the path through the edge is 10 ms longer. The design
adds 10 ms to every warm call. In return, a cold call takes 270 ms less than
with TLS 1.3 straight to the origin, and 430 ms less than today.

```chart
type: bar
title: Network time before the first response byte
subtitle: Milliseconds. The budget is 350 for the first call and 200 for later calls
labels:
  - "TLS 1.2, new connection per call"
  - "TLS 1.2, connection reused"
  - "TLS 1.3, connection reused"
  - "TLS 1.3, resumed with 0-RTT"
  - "Edge, TLS 1.3, warm pool"
  - "Edge, HTTP/3, warm pool"
series:
  - name: First call
    values: [640, 640, 480, 320, 210, 190]
  - name: Later calls
    values: [640, 160, 160, 160, 170, 170]
source:
  Arithmetic on the exercise's givens, `scripts/experiments/networking-essentials.ts`.
```

_Figure: Reuse fixes the later calls. Only ending the handshake near the user
fixes the first call for everyone._

**Step 5 — Check a failure.** The design leans on the edge's pool being open.
After an origin deploy, or a quiet night, the pool is empty. The first request
through it then pays the edge's own TCP and TLS 1.3 handshake over the long hop.
That adds two more round trips of 150 ms, for 210 + 300 = 510 ms. Keep a minimum
number of connections open with periodic keepalives. Also replace origin servers
a few at a time, so the pool never drains at once.

**Step 6 — Name what this did not solve.**

- Every request still crosses the 150 ms hop once. Only moving the data closer
  removes it, with a cache at the edge
  ([CDNs](../networking-and-security/cdn.md)) or a replica in the users' region
  ([Replication](./replication.md)).
- The count stops at the first byte. A large response on a fresh connection
  needs more round trips to arrive in full.
- The edge now holds decrypted traffic, and is one more thing that can fail.

**The result.** An edge proxy with TLS 1.3 and a warm pool brings the first call
from 640 ms to 210 ms for every user. Connection reuse keeps later calls at 170
ms each. Both are inside budget, at the price of 10 ms per warm call and a pool
that you must keep open.

## In an interview

**Bring it up when:**

- Users are far from the servers.
- The prompt has a latency target.
- Clients are mobile.
- The design needs the server to push, as in chat, live updates, or
  notifications.
- You draw a load balancer. Say which layer it works at.

**Say it in one breath:** "A cold HTTPS request is three round trips before the
first byte: TCP, TLS 1.3, then the request. So I'll end TLS at an edge close to
the user and keep pooled connections from there to the origin. The handshake is
paid in short round trips, and only the request crosses the long hop."

**Then name the cost you are accepting.** The edge is another hop and another
place where traffic is decrypted. Long-lived connections attach each client to
one server, which complicates balancing and deploys.

**Expect these follow-ups:**

- What happens to in-flight requests and open WebSockets when you deploy?
- Would you use layer 4 or layer 7 in front of this service, and what changes if
  the clients speak gRPC?
- How fast can you move traffic away from a failed region with DNS alone?
- Is 0-RTT safe for this endpoint?
- HTTP/2 or HTTP/3 for the mobile client, and what if UDP is blocked?

## Self-check

<details>
<summary>A client 200 ms from the server opens a new connection with TCP and TLS 1.3 and sends one request. Ignoring DNS and server time, when does the first response byte arrive? What about the next request on the same connection?</summary>

After three round trips, 600 ms: one for TCP, one for TLS 1.3, one for the
request and the start of the response. The next request reuses the connection
and waits for one round trip, 200 ms. The server is the same in both cases. Only
the number of round trips changed.

</details>

<details>
<summary>Why can HTTP/2 be slower than HTTP/1.1 with several connections on a lossy network, and what does HTTP/3 change?</summary>

HTTP/2 puts every request on one TCP connection, and TCP delivers bytes in
order. One lost packet therefore holds back all the requests until TCP
retransmits it. With several HTTP/1.1 connections, a loss stalls only the
connection it happened on. HTTP/3 runs on QUIC, which recovers each stream
separately, so a loss delays only the streams that had data in the lost packet.

</details>

<details>
<summary>A team enables 0-RTT on its API and starts seeing occasional duplicate orders. What happened, and what is the fix?</summary>

The client sends early data before the handshake completes, so an attacker can
replay it, and the server may process the same request twice. An order is not
safe to repeat. The fix is to accept early data only for safe requests such as
reads. Answer anything else with `425 Too Early`, so the client retries after
the handshake.

</details>

<details>
<summary>Ten backends sit behind a layer 4 balancer. Internal clients speak gRPC and each keeps one connection open. One backend runs hot while others idle. Why?</summary>

A layer 4 balancer chooses a backend once per connection. Each gRPC client sends
all its calls over one long-lived HTTP/2 connection, so a busy client's entire
load lands on a single backend. Balancing the number of connections does not
balance the number of requests. A layer 7 balancer, or balancing inside the
client, spreads the individual calls.

</details>

<details>
<summary>A record has a TTL of one day. During an outage you change it to a new address and set the TTL to 60 seconds. Why does that not help much?</summary>

Resolvers that cached the record before the change hold the old address with the
old TTL. They may keep using it for up to a day. The new TTL applies only to
copies fetched after the change. So you have to lower the TTL ahead of time, at
least one old TTL before you need the change.

</details>

<details>
<summary>A server in a container logs "listening on 127.0.0.1:8080". You published port 8080, and the browser on the host gets no answer. Why, and what do you change?</summary>

Inside the container, `127.0.0.1` is the container's own loopback address. The
published port's traffic comes in through the container's network interface, and
nothing listens there. Let the server listen on `0.0.0.0`. If only your own
machine should reach it, publish the port as `127.0.0.1:8080:8080`.

</details>

<details>
<summary>A phone moves from Wi-Fi to mobile data in the middle of a download. Why can a QUIC connection continue, and what must the server side get right?</summary>

The phone's address changes. TCP identifies a connection by the addresses and
ports of both ends, so the old connection is lost. The client has to open a new
one. QUIC identifies the connection by an ID, so the client continues on the new
path. The packets must still reach the server that holds the connection. A load
balancer that chooses by address and port may send them elsewhere. One solution
is to route by the connection ID.

</details>

## Related

- [API Design](./api-design.md) — what to send over these connections: request
  styles, pagination, and when to stream.
- [Numbers to Know](./numbers-to-know.md) — the round-trip times and throughput
  figures to multiply these counts by.
- [Caching](./caching.md) — the request that is never sent costs no round trips,
  and CDNs combine a cache with the edge termination used above.
- [Replication](./replication.md) — putting data near the user removes the long
  hop that connection tricks cannot.
- [Consistent Hashing](./consistent-hashing.md) — how a layer 4 balancer keeps a
  connection on the same backend while backends come and go.
- [Load Balancing](../networking-and-security/load-balancing.md) — the
  algorithms and health checks that choose a backend once the layer is chosen.
- [CDNs and Edge Servers](../networking-and-security/cdn.md) — the edge proxy of
  the worked example, run as a service and combined with a cache.
- [mTLS](../networking-and-security/mtls.md) — the TLS handshake with a
  certificate on both sides, for service-to-service traffic.

## Sources

[^hosts]:
    Braden, ed. "Requirements for Internet Hosts — Communication Layers." RFC
    1122, IETF, 1989. <https://www.rfc-editor.org/rfc/rfc1122>

[^tcp]:
    Eddy, ed. "Transmission Control Protocol (TCP)." RFC 9293, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9293>

[^tfo]:
    Cheng, Chu, Radhakrishnan, Jain. "TCP Fast Open." RFC 7413, IETF, 2014.
    <https://www.rfc-editor.org/rfc/rfc7413>

[^udp]:
    Postel. "User Datagram Protocol." RFC 768, 1980.
    <https://www.rfc-editor.org/rfc/rfc768>

[^iw10]:
    Chu, Dukkipati, Cheng, Mathis. "Increasing TCP's Initial Window." RFC 6928,
    IETF, 2013. <https://www.rfc-editor.org/rfc/rfc6928>

[^tls12]:
    Dierks, Rescorla. "The Transport Layer Security (TLS) Protocol Version 1.2."
    RFC 5246, IETF, 2008. <https://www.rfc-editor.org/rfc/rfc5246>

[^tls13]:
    Rescorla. "The Transport Layer Security (TLS) Protocol Version 1.3." RFC
    9846, IETF, 2026. <https://www.rfc-editor.org/rfc/rfc9846>

[^early-data]:
    Thomson, Nottingham, Tarreau. "Using Early Data in HTTP." RFC 8470,
    IETF, 2018. <https://www.rfc-editor.org/rfc/rfc8470>

[^http11]:
    Fielding, Nottingham, Reschke, eds. "HTTP/1.1." RFC 9112, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9112>

[^http2]:
    Thomson, Benfield, eds. "HTTP/2." RFC 9113, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9113>

[^http3]:
    Bishop, ed. "HTTP/3." RFC 9114, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9114>

[^quic]:
    Iyengar, Thomson, eds. "QUIC: A UDP-Based Multiplexed and Secure Transport."
    RFC 9000, IETF, 2021. <https://www.rfc-editor.org/rfc/rfc9000>

[^quic-tls]:
    Thomson, Turner, eds. "Using TLS to Secure QUIC." RFC 9001, IETF, 2021.
    <https://www.rfc-editor.org/rfc/rfc9001>

[^quic-recovery]:
    Iyengar, Swett, eds. "QUIC Loss Detection and Congestion Control." RFC 9002,
    IETF, 2021. <https://www.rfc-editor.org/rfc/rfc9002>

[^quic-apply]:
    Kühlewind, Trammell. "Applicability of the QUIC Transport Protocol." RFC
    9308, IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9308>

[^quic-deploy]:
    Langley et al. "The QUIC Transport Protocol: Design and Internet-Scale
    Deployment." SIGCOMM 2017. <https://doi.org/10.1145/3098822.3098842>

[^dns]:
    Mockapetris. "Domain Names — Concepts and Facilities." RFC 1034, 1987.
    <https://www.rfc-editor.org/rfc/rfc1034>

[^ipv6-addr]:
    Hinden, Deering. "IP Version 6 Addressing Architecture." RFC 4291,
    IETF, 2006. <https://www.rfc-editor.org/rfc/rfc4291>

[^localhost]:
    Cheshire, Krochmal. "Special-Use Domain Names", section 6.3. RFC 6761,
    IETF, 2013. <https://www.rfc-editor.org/rfc/rfc6761>

[^ip7]:
    Linux man-pages project. "ip(7) — Linux IPv4 protocol implementation."
    <https://man7.org/linux/man-pages/man7/ip.7.html>

[^v6only]:
    Linux man-pages project. "IPV6_V6ONLY(2const)."
    <https://man7.org/linux/man-pages/man2/IPV6_V6ONLY.2const.html>

[^happy]:
    Schinazi, Pauly. "Happy Eyeballs Version 2: Better Connectivity Using
    Concurrency." RFC 8305, IETF, 2017. <https://www.rfc-editor.org/rfc/rfc8305>

[^netns]:
    Linux man-pages project. "network_namespaces(7) — overview of Linux network
    namespaces."
    <https://man7.org/linux/man-pages/man7/network_namespaces.7.html>

[^docker-net]:
    Docker. "Networking overview." Docker Docs.
    <https://docs.docker.com/engine/network/>

[^docker-ports]:
    Docker. "Port publishing and mapping." Docker Docs.
    <https://docs.docker.com/engine/network/port-publishing/>

[^websocket]:
    Fette, Melnikov. "The WebSocket Protocol." RFC 6455, IETF, 2011.
    <https://www.rfc-editor.org/rfc/rfc6455>

[^websocket-h2]:
    McManus. "Bootstrapping WebSockets with HTTP/2." RFC 8441, IETF, 2018.
    <https://www.rfc-editor.org/rfc/rfc8441>

[^sse]:
    WHATWG. "HTML Living Standard", section 9.2, "Server-sent events."
    <https://html.spec.whatwg.org/multipage/server-sent-events.html>

[^maglev]:
    Eisenbud et al. "Maglev: A Fast and Reliable Software Network Load
    Balancer." NSDI 2016.
    <https://www.usenix.org/conference/nsdi16/technical-sessions/presentation/eisenbud>

[^grpc-lb]:
    makdharma (Google). "gRPC Load Balancing." gRPC Blog, 2017.
    <https://grpc.io/blog/grpc-load-balancing/>

[^elb]:
    Amazon Web Services. "How Elastic Load Balancing works." Elastic Load
    Balancing User Guide.
    <https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html>
