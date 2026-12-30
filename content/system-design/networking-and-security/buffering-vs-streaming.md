---
title: Buffering vs Streaming
summary:
  Do you hold a whole body before passing it on, or pass it on as it arrives?
  The choice sets memory, time to first byte, and whether an error can still be
  reported cleanly.
type: concept
status: reviewed
tags: [http, networking, latency, performance, flow-control]
last-verified: 2026-12-30
aliases: [request buffering, response streaming, body streaming]
terms:
  Time to first byte: "#time-to-first-byte-and-time-to-last-byte"
  TTFB: "#time-to-first-byte-and-time-to-last-byte"
  Chunked transfer encoding: "#content-length-or-chunked"
  Content-Length: "#content-length-or-chunked"
  Proxy buffering: "#where-buffering-hides"
  NDJSON: "#streaming-parsers-and-ndjson"
  JSON Lines: "#streaming-parsers-and-ndjson"
requires:
  - ../core-concepts/networking-essentials.md
---

# Buffering vs Streaming

## TL;DR

- **Buffering** reads a whole body before acting on it. **Streaming** handles it
  chunk by chunk as it arrives.
- Buffering costs memory in proportion to the body, and it delays the first byte
  until the last one arrives. Streaming holds a fixed window and starts at once.
- Buffering keeps options open: a known length, a whole-body check, a retry, a
  clean error. Streaming commits early, so after a `200` and half the body, a
  failure can no longer change the status. It usually cuts the response short.
- Proxies, frameworks, and serverless platforms often buffer by default, and one
  buffering hop undoes streaming everywhere else on the path.
- Buffer small bodies and whatever you must check or retry whole. Stream large
  or open-ended ones, and design for the truncated response.

## Why it matters

Picture a handler that exports a customer's orders: it reads every row, builds
one JSON array, and sends it. It works in testing. Then one account has millions
of orders, the array outgrows the process's memory, and the process dies — with
every smaller export running beside it.

Streaming the rows fixes the memory and exposes the next layer. The file still
reaches the browser all at once, because a proxy collects the response before it
forwards it. Fix the proxy, and a database failover at 60% leaves the customer a
file that ends mid-line, behind a `200 OK`. Each of these is a choice between
buffering and streaming, made at a different layer, often by a default.

## How it works

### Two ways to move a body

A body passes through a chain of hops: client, proxies, framework, handler, and
whatever the handler reads from. Each hop either **buffers** or **streams**. A
buffering hop reads the entire body before it processes or forwards it. A
streaming hop forwards each chunk and reads the next, and it holds only a
bounded window.

So a buffering hop holds memory proportional to the body, times the bodies in
flight, and a streaming hop holds a constant window per body. When the next hop
is slower, a streaming hop must slow the hop before it rather than grow its
window. That is [back-pressure](../reliability/backpressure.md). Without it, a
hop that receives 20 MB/s and sends 5 MB/s gains 15 MB every second. After ten
seconds it holds 150 MB, so it is just a buffer that fills more slowly.

### Time to first byte and time to last byte

_Time to first byte_ (TTFB) is how long the receiver waits before any of the
body arrives. _Time to last byte_ is how long it waits for all of it. Say a
source produces at rate _p_ and a link carries _l_:

- **Streamed end to end**, the first chunk arrives almost at once and the last
  byte at _size_ ÷ min(_p_, _l_).
- **With one hop buffering the whole body**, nothing arrives before _size_ ÷
  _p_, and the last byte at _size_ ÷ _p_ + _size_ ÷ _l_. The two transfers run
  one after the other instead of overlapping.

```figure
name: buffer-or-stream
alt:
  Two time plots for a body passing from a server through a proxy to a client.
  When the proxy streams, the client's bytes climb from the start and the proxy
  holds a flat 1 MB. When it buffers, the client receives nothing until the
  proxy holds the whole body. With a failure at 60%, streaming leaves a
  truncated 200 and buffering returns a 502.
size: "200"
link: "5"
guide:
  - "**The top plot** is what the client has received over time. It is solid for
    the proxy's current mode and dashed for the other mode on the same scale."
  - "**The bottom plot** is what the proxy holds: a 1 MB hairline when it
    streams, the whole body when it buffers. **Squares** mark the first and last
    body byte. **A cross** marks the server's failure."
  - "The server produces 20 MB/s. Switch the proxy between modes, then make the
    server fail and compare what the client sees."
```

_Figure: Streaming wins the first byte, the last byte, and the proxy's memory.
Buffering wins only the failure, with a clean `502` instead of a `200` that
stops short._

With the opening 200 MB and a 5 MB/s client, buffering moves the last byte from
40 s to 50 s. Set the link to 80 MB/s, and it moves the last byte from 10 s to
only 12.5 s. The first byte still waits ten seconds. A fast client does not
shorten that, because it is the time to fill the proxy.

### Content-Length or chunked

An HTTP/1.1 message normally tells the receiver where its body ends in one of
two ways[^rfc9112]:

- **`Content-Length`** gives the size in bytes in the header section, before the
  body. The sender must know it up front, so it must buffer a generated body.
- **Chunked transfer coding** (`Transfer-Encoding: chunked`) sends the body as
  chunks, each prefixed with its size in hex, ending with a zero-length chunk.
  It exists to carry content of unknown size[^rfc9112].

```http
HTTP/1.1 200 OK
Content-Type: application/jsonl
Transfer-Encoding: chunked

1f
{"order":1041,"total":"12.50"}

1e
{"order":1042,"total":"7.00"}

0
```

The first `1f` is hex for 31: 30 characters of JSON and a newline. If the
connection closes after order 1042, the client holds two perfect lines, and
nothing in them says that the body was cut. Only the missing `0` does. The
zero-length chunk is the proof of completeness. A chunked body without it is
incomplete, and so is a body shorter than its `Content-Length`[^rfc9112]. An
optional trailer section after it carries fields that the sender computes during
the send. The RFC's examples include a message integrity check[^rfc9112]. So a
stream can still deliver a [checksum](./checksums.md#the-end-to-end-argument),
at the end rather than the start.

A response with neither one ends when the server closes the connection. The
receiver then cannot tell a finished body from one cut off by a network failure.
So the RFC keeps this form mainly for HTTP/1.0 and tells servers to avoid
it[^rfc9112].

HTTP/2 has no chunked coding. A message is a `HEADERS` frame, zero or more
`DATA` frames, and optional trailers, and an `END_STREAM` flag on the last frame
marks the end. `RST_STREAM` aborts one stream and keeps the
connection[^rfc9113].
[Server-sent events](../core-concepts/networking-essentials.md#long-lived-connections)
are the extreme case: a streamed response that is never meant to end.

### The status line goes first

A response opens with its status, then headers, then body[^rfc9112]. So a
streaming server commits to `200 OK` before it produces most of what it
promises. If the source fails halfway, the server cannot take the `200` back.
Normally it stops: it closes the connection in HTTP/1.1 or resets the stream in
HTTP/2. The client must then record the message as
incomplete[^rfc9112][^rfc9113], if it checks. A trailer can also carry a status
from after the body[^rfc9112], but only to a client that looks for it.

A buffering hop sees the failure before it sends anything, so it can still
answer honestly. For example, when a proxy receives a response with an invalid
`Content-Length`, the RFC tells it to discard the response and send
`502 Bad Gateway`[^rfc9112].

### Where buffering hides

- **Reverse proxies.** NGINX buffers both ways by default. With
  `proxy_request_buffering on`, it reads the client's whole request body before
  it contacts the upstream. With `proxy_buffering on`, it reads the response as
  soon as possible into memory buffers and a temporary file of up to 1,024 MB.
  It can start to send full buffers before it has the whole response. But only
  with buffering off does it pass the response on "immediately as it is
  received"[^nginx-proxy]. It refuses request bodies over 1 MB by
  default[^nginx-core].
- **Proxy filters.** Envoy's buffer filter holds a request until it is complete.
  This spares an application partial requests and high network latency. By
  default, the filter also adds a missing `Content-Length`[^envoy-buffer].
- **Frameworks.** A body parser that turns the request into one object reads all
  of it first. Express's JSON parser caps that at 100 KB by default and answers
  `413` above it[^body-parser].
- **Serverless platforms.** AWS Lambda caps a buffered response at 6 MB. A
  streamed one can reach 200 MB, goes out in parts as they become available, and
  improves time to first byte[^lambda-stream]. Gateways in front add their own
  caps (see [API Gateway](../core-technologies/api-gateway.md)).

Any other stage that transforms the body, such as
[compression](./compression.md), is one more hop to check.

### Streaming in application code

In Node.js, `pipeline` joins a source, transforms, and a destination, forwards
errors, and cleans up[^node-stream]. Here `orderRows` yields rows from a
database cursor:

```js
import { pipeline } from "node:stream/promises";

async function* toLines(rows) {
  for await (const row of rows) yield JSON.stringify(row) + "\n";
}

async function exportOrders(req, res) {
  res.writeHead(200, { "Content-Type": "application/jsonl" });
  await pipeline(orderRows(req.accountId), toLines, res);
}
```

Each stage buffers up to its `highWaterMark`, which is 64 KiB by default for
byte streams outside Windows. The stage then stops asking for more until the
next drains it. The mark is a threshold, not a hard limit[^node-stream]. The
handler writes the `200` before it reads the first row. If the cursor fails,
`pipeline` destroys the response, and you cannot send an error message after
that[^node-stream].

### Streaming parsers and NDJSON

A stream helps only if the receiver can act on part of it. A standard JSON
parser needs the whole text, so the far end buffers a streamed JSON array again.
_NDJSON_, or _JSON Lines_, puts one JSON value per line so that a reader can
process one record at a time[^jsonl]. Each newline is a record boundary, so
after a truncated stream, everything up to the last newline is good.

Computing over an unbounded flow of events is a different idea with the same
name: [stream processing](../data-and-storage/stream-processing.md).

## Trade-offs

**Buffer when** the body is small and bounded, or you need all of it first:

- **Validation and
  [signatures](./hashing-encoding-encryption.md#digital-signatures)** must see
  the whole body before they act on any of it.
- **Retries** need you to keep the body. With request buffering off, NGINX
  cannot pass a request to the next server once it starts to send the
  body[^nginx-proxy].
- **A length and a clean error** come only when you hold the whole body before
  you send it.

**Stream when** the body is large, unbounded, or slow to produce: exports, file
transfers, logs, model output, event feeds. Memory stays flat, the first byte
comes early, and the end never has to fit anywhere.

**Between the two**, you have two options. You can buffer up to a limit and
spill the rest to temporary files, as NGINX does[^nginx-proxy][^nginx-core]. Or
you can split the body into pieces small enough to buffer, as S3's
[multipart upload](../core-technologies/amazon-s3.md#multipart-upload) and
[byte-range GETs](../core-technologies/amazon-s3.md#whole-objects-over-http) do.

## Failure modes

- **Out of memory on an unexpected body.** Developers size buffering code for
  the bodies they see in testing. One far larger body, or many at once, takes
  the process down. Every buffering hop needs a size cap that answers `413`, as
  NGINX and Express have by default[^nginx-core][^body-parser].
- **A buffering proxy swallows the stream.** The server streams, but the client
  sees nothing, then everything. For a progress feed or server-sent events, the
  feature is simply broken.
- **A 200 that stops short.** The source fails after the server sends the
  status. A client that does not check for the final chunk, `END_STREAM`, or a
  complete last record treats a truncated file as whole[^rfc9112]. A customer
  who adds up 60% of the orders then gets a wrong total, and nobody may notice.
- **Slow clients pin the server.** A streaming server moves at its reader's
  pace, holding a connection, a worker, and often a database cursor. Slowloris
  did this on purpose and caused outages of Apache HTTP Server with partial
  requests[^slowloris]. A buffering proxy absorbs the slow side, and its
  timeouts cut off the slowest. For example, NGINX ends a request body that
  sends nothing for 60 seconds[^nginx-core].
- **A timeout on the whole transfer.** It kills any stream that legitimately
  runs longer. Envoy's route timeout defaults to 15 s and lasts until the
  response is complete. Its idle timeout resets on every chunk, and once
  response headers are out it can only reset the stream[^envoy-route]. NGINX's
  proxy timeouts count only the gap between two reads or writes[^nginx-proxy].

## In practice

- **NGINX** lets an upstream turn response buffering off for one response with
  an `X-Accel-Buffering: no` header[^nginx-proxy].
- **AWS Lambda** keeps running a streamed response when the client disconnects,
  and bills the function's full duration[^lambda-stream].

## Worked example

**The situation.** An orders service exports an account's orders as a file:
typically 200 MB, at most 2 GB. The cursor and serializer produce 20 MB/s, and
clients download at 5 to 80 MB/s. Each instance has 1 GiB of memory and runs up
to 20 exports at once. A proxy in front buffers each response whole. These are
givens of the exercise, not measurements of a real system. The goal: exports
that never take an instance down and start downloading at once.

**Step 1 — Rule out buffering in the service.** Twenty 200 MB exports need 4,000
MB on an instance with 1,074 MB, and one 2 GB export does not fit alone.

**Step 2 — Stream with back-pressure.** Pipe the cursor through an NDJSON
serializer into the response, as in
[the code above](#streaming-in-application-code). You do not know the size, so
the response is chunked. By default, each stage holds a window of 64 KiB for a
byte stream or 16 objects in object mode[^node-stream]. Even if you allow 256
KiB per export, 20 exports hold 5 MiB.

**Step 3 — Find the buffering hop.** Set the figure above to 200 MB and 5 MB/s.
With buffering at the proxy, the first byte arrives after 10.2 s: 200 MB ÷ 20
MB/s, plus 0.2 s for the first 1 MB chunk. The last arrives after 10 + 40 = 50
s, with 200 MB held. With streaming, the first arrives after 0.2 s and the last
after 40 s, with 1 MB held. So turn buffering off for this route. On NGINX, send
`X-Accel-Buffering: no` on export responses[^nginx-proxy].

**Step 4 — Check the timeouts.** A timeout over the whole response would cut a 5
MB/s client off at 75 MB of 200, after the `200`. Envoy's default for it is 15
s[^envoy-route]. Use an idle timeout that every chunk resets, and no total
limit.

**Step 5 — Plan for the failure mid-stream.** The database fails over at 60%:

```mermaid
sequenceDiagram
    accTitle: An export fails mid-stream
    accDescr: The service sends 200 and streams lines. The database fails at 60 percent, so the service closes the connection. The client keeps the complete lines and resumes after the last order it has.
    participant C as Client
    participant S as Service
    participant D as Database
    C->>S: GET /exports/orders
    S-->>C: 200, chunked
    D-->>S: rows
    S-->>C: one line per order
    D--xS: failover at 60%
    S--xC: connection closed, no final chunk
    C->>S: GET /exports/orders?after=last-id
```

_Figure: The status is already `200` when the database fails, so the signal is
the missing final chunk. The line boundaries tell the client where to resume._

At 5 MB/s, 60% of 200 MB is 120 MB, after 24 s. Behind the old buffering proxy,
the client would have had a clean `502` after 6 s, and nothing to keep. Here it
treats the response as incomplete[^rfc9112], keeps every complete line, and asks
again from the last order it has.

**The result.** With streaming end to end, 20 exports hold about 5 MiB on an
instance instead of 4,000 MB. The first byte arrives after 0.2 s instead of 10.2
s. Streaming did not solve slow clients, though. A 2 GB export at 5 MB/s holds a
database cursor for 400 s. For the largest exports, write the file to
[object storage](../core-technologies/amazon-s3.md) once and hand out a link.
Then range requests, not the database, serve the download.

## In an interview

**Bring it up when** a design moves large or open-ended bodies, such as uploads,
exports, media, model output, or event feeds. Also bring it up when a proxy,
gateway, or serverless function sits on the path.

**Say it in one breath:** "I'll stream this end to end with back-pressure.
Memory per request then stays flat, and the first byte goes out at once. I'll
make sure that no proxy on the path buffers it. I'll use a line-delimited
format, so a client can tell a truncated download from a complete one."

**Then name the cost you are accepting:** after the `200`, a failure can no
longer change the status, so it cuts the response short. Also, a slow client
holds server resources for the whole transfer.

**Expect these follow-ups:**

- How does the client know a streamed response is complete?
- Where on this path could something buffer without you noticing?
- What protects the server from a client reading at 10 KB/s?

## Self-check

<details>
<summary>A proxy buffers whole responses. The server produces 20 MB/s and the link carries 10 MB/s. When does the last byte of a 100 MB body arrive, buffered and streamed?</summary>

With buffering, the proxy has the body at 5 s and needs 10 s more to send it, so
the answer is 15 s. With streaming, it is 10 s, since both hops overlap at the
slower rate of 10 MB/s. The first byte also comes almost at once instead of
after 5 s.

</details>

<details>
<summary>Why can a streaming server not report a failure halfway through with a 500?</summary>

The status goes out before the body. Once the server sends part of the body, it
cannot change that status, so it closes the connection or resets the stream. The
client must notice the missing final chunk or `END_STREAM`.

</details>

<details>
<summary>Why is request buffering at the proxy a defense against slow clients, and what does it cost?</summary>

The proxy holds the slow connection while it collects the body. So the
application gets a complete request at once and never ties up a worker on a
trickle. The cost is memory or disk at the proxy and a delay before the
application sees anything. A size cap also turns large uploads into `413`s.

</details>

<details>
<summary>Why stream NDJSON rather than one JSON array?</summary>

A standard parser cannot use an array until its closing bracket arrives, so the
client buffers it again. With one value per line, the client handles each record
as it lands. After a truncated download, every complete line is still good.

</details>

## Related

- [Back-pressure](../reliability/backpressure.md) — what keeps a stream's window
  bounded when the next hop is slower.
- [Networking Essentials](../core-concepts/networking-essentials.md) — HTTP
  versions, TCP, and server-sent events.
- [Amazon S3](../core-technologies/amazon-s3.md) — large objects in parts small
  enough to buffer, and range requests to resume.
- [API Gateway](../core-technologies/api-gateway.md) — a hop with its own
  payload limits and timeouts.
- [Request and Response Compression](./compression.md) — another stage the body
  passes through.
- [Checksums](./checksums.md) — verifying a body that was never whole in one
  place.
- [Stream Processing](../data-and-storage/stream-processing.md) — the other
  meaning of "streaming".

## Sources

[^rfc9112]:
    Fielding, Nottingham, Reschke (eds.). "HTTP/1.1." RFC 9112, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9112>

[^rfc9113]:
    Thomson, Benfield (eds.). "HTTP/2." RFC 9113, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9113>

[^nginx-proxy]:
    NGINX. "Module ngx_http_proxy_module." nginx documentation.
    <https://nginx.org/en/docs/http/ngx_http_proxy_module.html>

[^nginx-core]:
    NGINX. "Module ngx_http_core_module." nginx documentation.
    <https://nginx.org/en/docs/http/ngx_http_core_module.html>

[^envoy-buffer]:
    Envoy Project. "Buffer." Envoy 1.40.2 documentation, HTTP filters.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/configuration/http/http_filters/buffer_filter>

[^envoy-route]:
    Envoy Project. "Route components (proto): RouteAction timeout and
    idle_timeout." Envoy 1.40.2 API reference.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/api-v3/config/route/v3/route_components.proto>

[^node-stream]:
    Node.js. "Stream." Node.js v26 documentation.
    <https://nodejs.org/api/stream.html>

[^jsonl]: Ward, Ian. "JSON Lines." jsonlines.org. <https://jsonlines.org/>

[^body-parser]:
    Express. "body-parser" README, `bodyParser.json` options and errors.
    <https://github.com/expressjs/body-parser>

[^lambda-stream]:
    Amazon Web Services. "Response streaming for Lambda Event Functions." AWS
    Lambda Developer Guide.
    <https://docs.aws.amazon.com/lambda/latest/dg/configuration-response-streaming.html>

[^slowloris]:
    NIST. "CVE-2007-6750." National Vulnerability Database, 2011.
    <https://nvd.nist.gov/vuln/detail/CVE-2007-6750>
