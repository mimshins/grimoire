---
title: Request and Response Compression
summary:
  Shrinking HTTP bodies and headers on the wire. Covers how the two ends agree
  on a codec, which level to pick, and when compression costs more than it
  saves.
type: concept
status: reviewed
tags: [networking, http, performance, compression, security]
last-verified: 2026-12-30
aliases: [HTTP compression, content compression]
terms:
  Content-Encoding: "#accept-encoding-and-content-encoding"
  Accept-Encoding: "#accept-encoding-and-content-encoding"
  gzip: "#the-codecs"
  Brotli: "#the-codecs"
  Zstandard: "#the-codecs"
  Compression level: "#compression-levels"
  Compression dictionary: "#dictionary-compression"
  Header compression: "#header-compression-hpack-and-qpack"
  HPACK: "#header-compression-hpack-and-qpack"
  QPACK: "#header-compression-hpack-and-qpack"
  BREACH: "#crime-and-breach"
  CRIME: "#crime-and-breach"
  Decompression bomb: "#failure-modes"
requires:
  - ../core-concepts/networking-essentials.md
---

# Request and Response Compression

## TL;DR

- The client lists the codecs it reads in `Accept-Encoding`. The server picks
  one, names it in `Content-Encoding`, and adds `Vary: Accept-Encoding` so that
  caches keep the variants apart.
- In this entry's experiment, large JSON and HTML shrink 5× to 10× under gzip.
  Compressed media does not shrink at all.
- Every client reads gzip, while Brotli and Zstandard compress smaller or
  faster. The top **levels** can cost a hundred times the CPU for a body about
  10% to 20% smaller.
- Compression pays for big text on slow or metered links, but it loses on tiny
  bodies.
- Compressing a secret together with attacker-controlled input leaks the secret
  through the compressed length (CRIME, BREACH).

## Why it matters

This entry's experiment uses a 100 KB JSON list, which takes 820 ms to cross a 1
Mbps mobile link. Compressed with gzip, it takes about 150 ms and is about 19
KB. Where your provider bills egress per gigabyte, the saved bytes are also
money.

The cost is CPU on both ends and memory for the compressor's window. For a
155-byte reply on a datacenter link, it buys nothing. So you decide compression
per response rather than switch it on for a whole server. nginx, for example,
leaves gzip off by default. Once you turn it on, it compresses only `text/html`
until you list more types[^nginx].

## How it works

### Accept-Encoding and Content-Encoding

HTTP compresses the _representation_. The server sends the body in a coded form,
and the media type still describes what it decodes to.

- **`Accept-Encoding`** in a request lists the _content codings_ the client can
  read, each with an optional _quality value_ `q` from 0 to 1. Without `q` the
  weight is 1, and `q=0` means "not acceptable"[^rfc9110].
- **The server picks** the acceptable coding with the highest non-zero weight,
  or sends the body uncoded if it has none of them. A client can refuse the
  uncoded form too[^rfc9110].
- **`Content-Encoding`** in the response names the codings that the server
  applied, in order. The client decodes them before it uses the body, and `ETag`
  describes the coded bytes[^rfc9110]. The names of the three common codings are
  `gzip`[^rfc9110], `br`[^rfc7932], and `zstd`[^rfc8878].

### Caches and Vary

A shared cache, such as a proxy or a [CDN](./cdn.md#the-cache-key), matches a
request to a stored response by method and URL. Without more, it can store a
Brotli body for one client and serve it to the next, who may only read gzip.
`Vary: Accept-Encoding` says that this header helped choose the response. So the
cache reuses a stored copy only for a request with the same value[^rfc9110].

```mermaid
sequenceDiagram
    accTitle: Vary keeps encodings apart in a cache
    accDescr: The first client gets a Brotli response that the cache stores per Accept-Encoding value. A second client that accepts only gzip misses and gets its own copy.
    participant A as Client A
    participant C as Cache
    participant O as Origin
    participant B as Client B
    A->>C: GET, accepts br, gzip
    C->>O: forward
    O-->>C: 200 br, Vary Accept-Encoding
    C-->>A: br body, kept under br, gzip
    B->>C: GET, accepts gzip
    C->>O: new value, forward
    O-->>C: 200 gzip
    C-->>B: gzip body, kept under gzip
```

_Figure: `Vary` adds `Accept-Encoding` to the cache key, so a client only ever
gets an encoding it asked for._

The key is the whole header value. So a client that lists `br, zstd` also
misses, although the stored `br` body would suit it.

### Compressing request bodies

`Content-Encoding` works on requests too, but the client has to guess before it
knows what the server reads. A server that cannot decode the body answers
`415 Unsupported Media Type` with an `Accept-Encoding` header that lists what it
does read. It may also send that header on a success, to invite compression next
time[^rfc9110].

So people compress uploads where they know both ends, such as your app and your
API, or a log shipper and its collector. The server must also defend against
[decompression bombs](#failure-modes).

### The codecs

A product list repeats itself:

```text
[{"id":1,"name":"Lamp"},{"id":2,"name":"Desk"}]
```

The second `,"name":"` starts 23 bytes after the first and is 9 bytes long. A
compressor can write "go back 23, copy 9" in its place. If the first copy lies
further back than the compressor's window, there is nothing to point to.

All three codecs in common use are _LZ77_ compressors, which work this way. They
replace a repeated string with a pointer back to an earlier copy, then
entropy-code the result.

| Codec     | Spec               | Window (how far back a match reaches) | What sets it apart                                                                      |
| --------- | ------------------ | ------------------------------------- | --------------------------------------------------------------------------------------- |
| gzip      | DEFLATE[^rfc1951]  | 32 KB                                 | Read by everything, so it is the baseline                                               |
| Brotli    | RFC 7932[^rfc7932] | Up to 16 MiB                          | A built-in dictionary of 122,784 bytes of words, each usable in 121 transformed forms   |
| Zstandard | RFC 8878[^rfc8878] | Up to 8 MB over HTTP[^rfc9659]        | The fastest at its low levels in this entry's experiment, supports trained dictionaries |

The DEFLATE specification sets expectations. English text usually compresses
2.5× to 3×, and incompressible data need not grow by more than 5 bytes per 32 KB
block[^rfc1951]. A bigger window finds repeats further apart, but it costs
memory. A Zstandard decoder must hold the whole window, and it may refuse a
frame that asks for more than it allows[^rfc8878]. Over HTTP, 8 MB is a rule on
both sides: encoders must not go above it, and decoders must support
it[^rfc9659].

### Compression levels

Each codec exposes a _compression level_, which sets how hard the encoder
searches for matches. In the experiment, decompression time barely moves with
the level, so the level trades the sender's CPU for bytes.

Take the 100 KB JSON list. The sizes and times are:

- gzip 1 gives 24,280 bytes in 0.18 ms
- gzip 6 gives 19,071 in 0.96 ms
- Brotli 11 gives 15,119 in 85 ms

So Brotli's top level is a fifth smaller than gzip 6 for nearly ninety times the
CPU. That is a bargain once, at build time, and a disaster on every request.
Check the default before you trust it, because nginx's gzip uses level
1[^nginx].

### What compresses and what does not

A compressor finds redundancy. JSON repeats its keys in every object, and HTML
repeats its tags and class names. Formats that are already compressed, such as
[JPEG, PNG](../../frontend-engineering/web-performance/images-and-fonts.md#formats),
video, and archives, have none left. Neither does encrypted data. So compression
happens before [TLS](../core-concepts/networking-essentials.md#tls) encrypts,
never after.

```chart
type: bar
title: How much each payload shrinks with gzip at level 6
subtitle: Original size ÷ compressed size. A value of 1.0 means no gain
labels: ["155 B JSON", "1.1 KB JSON", "30 KB HTML", "100 KB JSON list", "200 KB random bytes"]
series:
  - name: Compression ratio
    values: [1.02, 2.47, 10.05, 5.37, 1.0]
source:
  Experiment, `scripts/experiments/compression.ts` (Node 24.20, zlib). Random
  bytes stand in for a JPEG or any already-compressed media.
```

_Figure: Size and redundancy decide the gain. The tiny reply and the media-like
bytes do not shrink, while templated HTML shrinks tenfold._

### Precompressed and on-the-fly

- **Static assets.** Compress them once, at build time, at the highest level.
  nginx's `gzip_static` serves a `.gz` file that sits next to the original
  instead of compressing on each request[^nginx-static].
- **Dynamic responses.** Compress them per request, at a low or middle level, so
  that the compressor never becomes the bottleneck.

### Dictionary compression

A compressor cannot use what the client already holds. _Compression Dictionary
Transport_ (RFC 9842, September 2025) fixes that[^rfc9842]. The server sends a
response such as `app.v1.js` with `Use-As-Dictionary: match="/app*js"`. Later,
the request for `app.v2.js` carries `Available-Dictionary`, which is the SHA-256
[hash](./hashing-encoding-encryption.md#cryptographic-hash-functions) of the
stored file. The request also lists `dcb` or `dcz` (Brotli or Zstandard with a
dictionary) in `Accept-Encoding`.

The server compresses v2 against v1, so the response carries roughly the
changes, with `Vary: accept-encoding, available-dictionary`. It works only over
HTTPS and only with dictionaries from the content's own origin[^rfc9842].

### Header compression: HPACK and QPACK

HTTP/1.1 does not compress headers. SPDY compressed them with DEFLATE, which the
CRIME attack showed to be unsafe[^rfc7541]. HTTP/2's **HPACK** instead replaces
a header with an index into a static table of common headers or a bounded
dynamic table of recent ones. A guess must then match a whole header value, not
one character at a time. You can also mark a `Cookie` or `Authorization` value
as never indexed[^rfc7541].

HPACK assumes that frames arrive in one total order, which
[HTTP/3](../core-concepts/networking-essentials.md#http11-http2-and-http3) over
QUIC does not give. So **QPACK** reworks the idea so that a lost packet on one
stream need not block the headers of the others. An encoder can still accept
that risk in exchange for smaller headers[^rfc9204].

### Beyond HTTP: gRPC and Kafka

- **gRPC** compresses each message on its own. It may answer in a different
  codec than the request used. It can also switch compression off for a single
  message, to keep a secret out of a compressed context[^grpc].
- **Kafka** producers compress whole batches with `gzip`, `snappy`, `lz4`, or
  `zstd` (off by default), so bigger batches compress better[^kafka]. The rest
  is in [Kafka](../core-technologies/kafka.md#the-producer).

### CRIME and BREACH

A page contains `token=k7`, and it also echoes the search term. An attacker
makes the victim's browser search for `token=a`, then `token=b`, and so on. At
`token=k` the compressor finds a longer repeat, so the output is a little
shorter. The guess only has to share a compressed context with the secret. The
length of an encrypted message shows on the network even when its content does
not[^rfc9110]. So the attacker learns the `k` without decrypting anything, and
starts on the next character.

- **CRIME** showed it against request headers compressed with DEFLATE, where
  cookies live[^rfc7541].
- **BREACH** (2013) turns it on response bodies. A page is exposed when it is
  compressed, reflects user input, and carries a secret such as a
  [CSRF token](../security/cross-origin-requests.md#csrf-tokens). This holds
  under any TLS version and cipher[^breach]. nginx's gzip page warns of
  it[^nginx].

Each fix breaks one of these conditions. Do not compress responses that carry
secrets. Keep secrets and attacker-controlled data out of the same compressed
context. Or randomize a secret on every response so that it never
repeats[^rfc9110][^breach].

## Trade-offs

Whether compression saves time depends on compress and decompress time against
the transfer time saved. The [worked example](#worked-example) lets you run it.

- **Latency** improves when the link is slow and the body is large text. Inside
  a datacenter it gets worse. At 10 Gbps the 100 KB list takes 82 µs to send,
  less than the 0.96 ms that gzip 6 takes to compress it. There, compression
  buys egress cost and network capacity. The break-even for this list is near
  660 Mbps. Such a link needs about 1 ms to send the 83,390 bytes that gzip 6
  removes, and compressing and decompressing also take about 1 ms.
- **gzip against the newer codecs.** Brotli 5 is smaller than gzip 6 at similar
  CPU. Zstandard 3 costs an eighth of the CPU for a slightly larger body. Both
  need the client to list them, so a gzip fallback stays.
- **High levels** give the smallest bodies at tens of milliseconds per 100 KB.
  They are worth it only when you do the work once, ahead of time.

## Failure modes

- **Compressing tiny responses.** The 155-byte reply gains 3 bytes from gzip.
  Set a minimum size. nginx's example configuration uses 1,000 bytes[^nginx].
- **Compressing what is already compressed.** The 200 KB of random bytes grow by
  83 bytes under gzip and burn 2.6 ms each. Choose by content type.
- **Missing `Vary`.** A cache serves the Brotli body to a client that only reads
  gzip. nginx adds `Vary: Accept-Encoding` only when `gzip_vary` is on, and it
  is off by default[^nginx].
- **CPU saturation.** A high level on dynamic responses makes the compressor the
  bottleneck at peak: Brotli 11 spends 85 ms per 100 KB response.
- **Decompression bombs.** In the experiment, 100 MiB of zeros gzips to 101,941
  bytes, about 1,000 to 1. A server that inflates uploads without a cap on the
  _decompressed_ size can run out of memory on one small request. The Zstandard
  RFC warns of a related attack, a valid frame that needs far too much memory to
  decode. It says a decoder must set its own limits[^rfc8878]. Inflate as a
  [stream](./buffering-vs-streaming.md#streaming-in-application-code) and stop
  at a ceiling.

## In practice

- **nginx** leaves gzip off by default. With only `gzip on`, it compresses on
  the fly at level 1, and only `text/html` of 20 bytes or more. Its page says
  compression "often helps to reduce the size of transmitted data by half or
  even more"[^nginx].
- **gRPC** lets a server ask for a level such as "low" or "high", and maps it to
  a codec that the client reads. Its documentation gives gzip 3 and gzip 9 as
  examples[^grpc].

## Worked example

**The situation.** A catalog API returns a 100 KB JSON page of products 2,000
times a second at peak. Most of those calls go to phone apps on links of about
10 Mbps. It also returns a 155-byte order-status reply, and the apps upload
batches of analytics events. These are givens of the exercise, not a real
system. Sizes and times come from `scripts/experiments/compression.ts` (Apple M4
Pro, Node 24.20, one core).

**Step 1 — Decide what to compress.** The catalog page shrinks 5.4× with gzip 6.
The order-status reply gains 3 bytes from gzip and 35 from Brotli 5, and 35
bytes take 0.28 ms even at 1 Mbps. Compress only `application/json` and
`text/*`, above 1 KB.

**Step 2 — Price the levels at peak.** Each level's compress time times 2,000
responses a second gives the CPU cores it keeps busy:

| Codec and level | Bytes   | Compress | Cores at 2,000/s | Transfer at 10 Mbps |
| --------------- | ------- | -------- | ---------------- | ------------------- |
| None            | 102,461 | —        | 0                | 82.0 ms             |
| gzip 6          | 19,071  | 0.96 ms  | 1.92             | 15.3 ms             |
| Brotli 5        | 18,238  | 0.87 ms  | 1.74             | 14.6 ms             |
| Zstandard 3     | 20,441  | 0.12 ms  | 0.24             | 16.4 ms             |
| Zstandard 19    | 16,150  | 27 ms    | 54               | 12.9 ms             |
| Brotli 11       | 15,119  | 85 ms    | 170              | 12.1 ms             |

Brotli 11 would cut 2.5 ms more of transfer, add 85 ms of compression to every
response, and need 170 cores. So choose Brotli 5 when the client accepts `br`,
and gzip 6 otherwise. That takes under two cores, saves about 66 ms per
response, and cuts peak egress from 205 MB/s to 36–38 MB/s. If CPU were the
tighter budget, Zstandard 3 would save nearly as much for a quarter of a core.

```figure
name: compression-budget
alt:
  Two timelines for the same response, sent as is and compressed, each split
  into compress, transfer, and decompress time. You can change the payload,
  codec, level, and link speed.
payload: list
codec: br
link: "1"
guide:
  - "**The top lane** is the response sent as is. **The bottom lane** is it
    compressed: compress (amber), transfer (green), then decompress (cyan)."
  - "**Both lanes share one scale**, so the shorter lane delivers the body
    sooner. Round trips and connection setup are left out."
  - "Try the catalog page at each level on the mobile link, then on the
    datacenter link. Then pick the 155 B reply, and the JPEG-like bytes."
```

_Figure: Compression wins big for large text on slow links. On tiny bodies, fast
links, and already-compressed media, it gains little or loses._

The figure opens with Brotli 5, at about 16 ms against 82 ms. Move the level to
**max**. The body gets smaller, but the lane grows to about 97 ms, which is
slower than sending the page as is. Even at 1 Mbps, level 11 needs about 206 ms
and level 5 about 147 ms.

**Step 3 — Make it cache-safe.** The catalog sits behind a CDN. Every compressed
response carries `Vary: Accept-Encoding`, and the CDN normalizes the header to
`br`, `gzip`, or neither. So the CDN stores each page at most three times.

**Step 4 — Check for BREACH.** The catalog page echoes the search term but
carries no secret, because authentication rides in a header. The account page
shows the user's email beside the echoed search, so serve it uncompressed.

**Step 5 — Accept compressed uploads safely.** The apps gzip their analytics
batches, since both ends are ours. The collector inflates as a stream and stops
at 10 MB of output (a given), since 100 KB could expand to 100 MiB.

**The result.** The design uses Brotli 5 with a gzip 6 fallback, above 1 KB,
with `Vary`. It cuts each catalog response from 82 ms to about 15 ms of transfer
on a 10 Mbps link for under two cores at peak. It does not touch the round trips
that each request still pays, or the page's own size. Fewer fields beat any
codec.

## In an interview

**Bring it up when** a design sends large text, such as JSON lists, HTML, or
logs, to mobile clients or across metered links.

**Say it in one breath:** "I'd use Brotli or gzip at a middle level for dynamic
JSON above a kilobyte. Static assets are precompressed at the top level. And I
send `Vary: Accept-Encoding` so that caches keep the variants apart."

**Then name the cost you are accepting:** CPU on every dynamic response and a
cache entry per encoding. Some pages also stay uncompressed because they mix a
secret with reflected input.

**Expect these follow-ups:**

- Why not use the highest level everywhere?
- When does compression make latency worse?
- What is BREACH, and which pages does it affect?
- How do you accept compressed uploads without being knocked over by one?

## Self-check

<details>
<summary>An origin compresses with Brotli but forgets <code>Vary</code>. Who sees the bug, and when?</summary>

A client that reads only gzip sees it, after a cache stores the Brotli copy for
an earlier client. The cache matches on URL alone. The bug depends on request
order, so it looks intermittent.

</details>

<details>
<summary>Why is compressing request bodies less common than compressing responses?</summary>

The client must pick a codec before the server says what it reads, and a wrong
guess costs a `415` and a retry. It works where you control both ends, and then
the server must cap the decompressed size against bombs.

</details>

<details>
<summary>Inside one datacenter, at 10 Gbps, does gzip make a 100 KB response faster?</summary>

No. Sending 100 KB at 10 Gbps takes about 80 µs, while gzip 6 takes about a
millisecond to compress it. Compression there buys egress cost and capacity.

</details>

<details>
<summary>Why does HTTP/3 need QPACK instead of reusing HPACK?</summary>

HPACK's dynamic table assumes header blocks arrive in one total order. QUIC
delivers streams independently, so a lost packet on one stream would stall
header decoding on the others. QPACK stays correct when data arrives out of
order, and its encoder can avoid the stall.

</details>

## Related

- [Networking Essentials](../core-concepts/networking-essentials.md) — the HTTP
  versions and TLS that compression rides on.
- [CDNs and Edge Servers](./cdn.md) — the caches `Vary` speaks to.
- [Buffering vs Streaming](./buffering-vs-streaming.md) — whether a body is held
  whole or passed on in pieces.
- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md) —
  compression changes size, encoding changes representation, and encryption
  hides content. Do not confuse the three.
- [Kafka](../core-technologies/kafka.md) — batch compression on the producer.
- [OLTP vs OLAP](../data-and-storage/oltp-vs-olap.md) — columnar compression.

## Sources

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110>

[^rfc1951]:
    Deutsch. "DEFLATE Compressed Data Format Specification version 1.3." RFC
    1951, IETF, 1996. <https://www.rfc-editor.org/rfc/rfc1951>

[^rfc7932]:
    Alakuijala, Szabadka. "Brotli Compressed Data Format." RFC 7932, IETF, 2016.
    <https://www.rfc-editor.org/rfc/rfc7932>

[^rfc8878]:
    Collet, Kucherawy (ed.). "Zstandard Compression and the 'application/zstd'
    Media Type." RFC 8878, IETF, 2021. <https://www.rfc-editor.org/rfc/rfc8878>

[^rfc9659]:
    Jaju, Handte (eds.). "Window Sizing for Zstandard Content Encoding." RFC
    9659, IETF, 2024. <https://www.rfc-editor.org/rfc/rfc9659>

[^rfc9842]:
    Meenan, Weiss (eds.). "Compression Dictionary Transport." RFC 9842,
    IETF, 2025. <https://www.rfc-editor.org/rfc/rfc9842>

[^rfc7541]:
    Peon, Ruellan. "HPACK: Header Compression for HTTP/2." RFC 7541, IETF, 2015.
    <https://www.rfc-editor.org/rfc/rfc7541>

[^rfc9204]:
    Krasic, Bishop, Frindell (ed.). "QPACK: Field Compression for HTTP/3." RFC
    9204, IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9204>

[^grpc]:
    gRPC Authors. "gRPC Compression." gRPC repository documentation.
    <https://github.com/grpc/grpc/blob/master/doc/compression.md>

[^kafka]:
    Apache Kafka. "Producer Configs: compression.type." Kafka 4.4
    documentation, 2026.
    <https://kafka.apache.org/44/configuration/producer-configs/>

[^breach]:
    Gluck, Harris, Prado. "BREACH: Reviving the CRIME Attack." 2013.
    <https://www.breachattack.com/>

[^nginx]:
    nginx. "Module ngx_http_gzip_module." nginx documentation.
    <https://nginx.org/en/docs/http/ngx_http_gzip_module.html>

[^nginx-static]:
    nginx. "Module ngx_http_gzip_static_module." nginx documentation.
    <https://nginx.org/en/docs/http/ngx_http_gzip_static_module.html>
