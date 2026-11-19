---
title: CDNs and Edge Servers
summary:
  A network of edge servers that answers users from nearby by caching or
  proxying an origin — shorter round trips and a lighter origin, if the cache
  key and the TTLs are right.
type: concept
status: draft
tags: [caching, networking, latency, http, performance]
last-verified: 2026-11-19
aliases: [CDN, content delivery network]
terms:
  Edge server: "#edges-and-the-origin"
  Anycast: "#reaching-an-edge"
  Cache-Control: "#http-caching-at-the-edge"
  Cache key: "#the-cache-key"
  Origin shield: "#tiered-caching-and-origin-shield"
  Tiered caching: "#tiered-caching-and-origin-shield"
  Surrogate key: "#purging-and-versioned-names"
  Edge compute: "#dynamic-content-and-edge-compute"
requires:
  - ../core-concepts/caching.md
  - ../core-concepts/networking-essentials.md
---

# CDNs and Edge Servers

## TL;DR

- A CDN is a fleet of _edge servers_ close to users. Each answers from its own
  cache, or forwards the request to your _origin_ and keeps the answer.
- It wins three ways: round trips get short, the origin sees only the misses,
  and spikes and attacks land on the edges instead of on you.
- What the edge may keep, and for how long, is HTTP: `Cache-Control`, `Vary`,
  validators. The _cache key_ decides what counts as the same response.
- Each edge misses on its own; a parent tier or _origin shield_ collapses those
  misses into about one origin fetch per object.
- It breaks by caching one user's page for everyone, by keys that never repeat,
  by purges that send every edge to the origin at once, and by failing open.

## Why it matters

Serve the world from one region and a user an ocean away pays the costliest rung
of the [latency ladder](../core-concepts/numbers-to-know.md#the-latency-ladder)
on every round trip. And the origin carries every request, so a launch, a news
story, or a botnet arrives at full size.

A content delivery network answers both. Akamai, which pioneered the idea, puts
servers as close to end users as it can, so most traffic never crosses the
congested middle of the Internet, and uses that spread to absorb flash crowds
and attacks[^akamai].

## How it works

### Edges and the origin

An _edge server_ is a cache and a proxy in one, run by the CDN in many
locations; the _origin_ is your system that holds the real responses. In HTTP's
terms the edge is a _shared cache_, one that reuses a stored response for more
than one user, while a browser keeps a _private cache_ for one user[^rfc9111].
Everything in [Caching](../core-concepts/caching.md) applies; this entry covers
what is particular to the edge. What the edge cannot keep, it forwards: a page
built for one user cannot be served from a shared cache and comes from the
origin each time[^akamai].

### Reaching an edge

**DNS-based mapping.** The CDN runs the authoritative name servers for its
hostnames and answers each lookup with a good edge for whoever asks. In Akamai's
design, top-level name servers refer the resolver to low-level name servers near
it, which return edge addresses with very short TTLs, so a change in the map — a
failed cluster, a shift in load — reaches users quickly[^akamai]. The map picks
a cluster for each group of users from network distance, measured loss and
latency, and spare capacity, then a machine inside it likely to hold the content
already — the problem Akamai first attacked with
[consistent hashing](../core-concepts/consistent-hashing.md)[^akamai]. How a
name resolves is in
[Networking Essentials](../core-concepts/networking-essentials.md#dns).

**Anycast.** Machines in many locations announce the same IP address, and the
Internet's routers deliver each packet to the closest one. Take a location
offline and its traffic flows to the next closest[^cf-anycast]. The routing
system makes the choice on the client's behalf, so the service works only if
that choice stays stable for longer than a connection lasts[^rfc4786]. DNS
mapping can steer by load and measured latency; anycast fails over without
waiting for a DNS TTL. The two combine: Akamai's top-level name servers are
reached partly through anycast[^akamai]. Spreading requests inside one location
is [load balancing](./load-balancing.md#where-balancing-happens).

### HTTP caching at the edge

The origin tells every cache what it may do with a response in its
`Cache-Control` header[^rfc9111]:

- `max-age=N` — fresh for _N_ seconds.
- `s-maxage=N` — overrides `max-age` for shared caches only, so the edge and the
  browser can keep a response for different times.
- `public` — cacheable even where it otherwise would not be, such as a response
  to a request with an `Authorization` header.
- `private` — a shared cache must not store it; the browser may.
- `no-cache` — may be stored, but not reused without asking the origin.
- `no-store` — no cache may store it.

A stale copy need not be fetched again in full. The edge sends a conditional
request with the copy's validators — its `ETag` in `If-None-Match`, its
`Last-Modified` in `If-Modified-Since` — and a `304 Not Modified` lets it reuse
the copy[^rfc9111]. Freshness is the TTL of
[Caching](../core-concepts/caching.md#expiry-and-invalidation); serving a stale
copy while refreshing it is
[stale-while-revalidate](../reliability/cache-stampede.md#serving-stale-while-revalidating).

> [!WARNING]
> Silence is not "do not cache". A response with no explicit lifetime may get a
> heuristic one — the specification suggests, say, 10% of the time since its
> `Last-Modified`[^rfc9111]. Mark anything that belongs to one user `private`.

### The cache key

The _cache key_ is what a cache matches to decide that a stored response answers
a new request: at least the method and the URI, and since most caches store only
`GET` responses, in practice the URL[^rfc9111]. When a response depends on a
request header, the origin names it in `Vary`, and the cache reuses a copy only
for requests whose named headers match; `Vary: *` never matches[^rfc9111].

Every value in the key splits the cache. CloudFront caches each combination of
forwarded query parameters, headers, and cookies separately, even when the
origin returns identical bytes: `parameter1=A` and `parameter1=a` are two
objects, so are two orders of the same parameters, and two cookies with three
values each make up to nine copies of one object[^cf-hit-ratio]. Key on what
changes the response, and nothing else.

### Hit ratio and origin load

The edge's _hit ratio_ sets the origin's load exactly as the
[hit rate](../core-concepts/caching.md#hit-miss-and-hit-rate) does for any
cache. Two things are particular to a CDN. Every edge is its own cache, so a
location with thin traffic sees each object less often and hits less. And the
TTL caps the hit ratio, which is why CloudFront advises the longest practical
`max-age`[^cf-hit-ratio]. In the [worked example](#worked-example)'s simulation,
raising the TTL from 10 s to 60 s to 600 s cuts the origin's load from 28.1 to
7.6 to 0.8 requests a second.

### Tiered caching and origin shield

Six edges that each miss an object send six requests to the origin. A _tiered_
cache puts parents in between: an edge that misses asks a parent cluster
instead. Akamai reports origin offload in the high 90s percent this way, even
for very large libraries, and the origin keeps connections to a few dozen
parents instead of hundreds or thousands of edges[^akamai]. An _origin shield_
is one layer that every request to the origin passes through; requests for an
object it lacks are consolidated, so as few as one reaches the
origin[^cf-shield]. That is
[request coalescing](../reliability/cache-stampede.md#coalescing-inside-one-process),
done by the CDN. The price is a hop on every miss, short if the shield sits near
the origin, and a little hit ratio: a copy from the shield carries an `Age`, the
time since the origin produced it[^rfc9111], so it expires at the edge when the
shield's copy does.

### Purging and versioned names

A long TTL keeps a changed object stale at the edge until it expires. Three
tools remove it sooner:

- **Purge by URL** drops one object from the cache[^fastly-purge-all].
- **Purge by tag.** The origin labels responses with a _surrogate key_ in a
  `Surrogate-Key` header, and one purge request removes every object carrying
  that key[^fastly-keys] — the product page, category pages, and search results
  that show one product.
- **A new name.** Put a version in the file name, `app.3f2a.js`, and update the
  links. The new version is served at once with nothing to invalidate; set an
  expiration anyway[^cf-versioning].

So assets referenced from a page get versioned names and very long TTLs; pages
and API responses, whose URLs cannot change, get short TTLs and purges by tag.

### Dynamic content and edge compute

A response that cannot be cached still gains. The user's TCP and TLS handshakes
end at the nearby edge, which forwards over connections to the origin it keeps
open; Akamai's servers keep pools of persistent connections for this[^akamai].
[Networking Essentials](../core-concepts/networking-essentials.md#worked-example)
counts the round trips saved.

_Edge compute_ runs your code at the edge. Cloudflare Workers runs it in V8
isolates: a request reaching any Cloudflare data center invokes the handler
there, and an isolate starts around a hundred times faster than a Node process
in a container[^workers]. It suits small per-request logic — redirects, header
rewrites, picking a variant; anything that needs the origin's data still pays
the trip.

### Security at the edge

An anycast network spreads a botnet's traffic over all its data centers instead
of onto one machine[^cf-anycast]; in 2009 Akamai absorbed more than 200 Gbps
aimed at U.S. government sites, which stayed online[^akamai]. A web application
firewall at the edge filters requests by rules on IP address, path, headers, and
body before they reach the origin[^cf-waf].

## Trade-offs

- **TTL: freshness against hit ratio.** Versioned names escape the trade for
  assets; pages pay it.
- **Cache key: correctness against hit ratio.** Leave out a header the response
  depends on and one user's response reaches another; put in one it does not
  depend on and the cache splits for nothing.
- **Shield: origin load against a hop.** Every miss now passes through one
  location, which must itself survive a purge.
- **DNS mapping against anycast.** Fine steering limited by DNS TTLs, against
  failover by routing that the network, not you, decides[^rfc4786].
- **Trust.** The edge ends TLS, so it holds your keys and sees every request in
  clear; Akamai works to keep such keys from ever touching its servers'
  disks[^akamai].

The alternative is origins in several regions of your own, which shortens round
trips for dynamic requests too, at the price of keeping data in step between
them — see [Replication](../core-concepts/replication.md).

## Failure modes

- **One user's page served to everyone.** A personal response is stored without
  `private`, or keyed without the header that identifies the user. On Christmas
  Day 2015, a caching configuration deployed during an attack on the Steam Store
  cached traffic for signed-in users; pages for about 34,000 users, with
  personal details, may have been shown to others, and the store stayed down
  until the edge caches were purged[^steam].
- **A key that never repeats.** A cache-busting parameter, a session ID, or a
  timestamp in the URL makes every request unique. Nothing hits, and the CDN is
  a longer path to the origin.
- **Purge storms.** Purging everything drops the hit ratio sharply and sends a
  spike to the origin until the caches refill[^fastly-purge-all]; without a
  shield, every edge refetches every object on its own.
- **Long TTLs on content that must change.** Browsers reuse a fresh copy without
  asking[^rfc9111], so a year-long `max-age` on `/app.js` cannot be recalled by
  purging the CDN. Version the name.
- **Failing open.** When the CDN is bypassed — an outage routed around, a DNS
  change, a bad rule — the origin receives the full request rate, not the
  misses, and an origin sized for the misses goes down.

## Worked example

**The situation.** A storefront's catalog — 100 public pages and images, a few
far more popular than the rest — is served from one origin in US East, which can
serve 60 requests per second. Users in six regions send 120 requests per second
in all. Rates and round-trip times are below. These are givens of the exercise;
the results come from `scripts/experiments/cdn.mjs`, which simulates them.

| Region     | Requests/s | User to edge | Edge to origin |
| ---------- | ---------- | ------------ | -------------- |
| US West    | 25         | 10 ms        | 65 ms          |
| US East    | 30         | 10 ms        | 10 ms          |
| S. America | 10         | 15 ms        | 120 ms         |
| Europe     | 30         | 10 ms        | 80 ms          |
| Asia       | 20         | 15 ms        | 200 ms         |
| Oceania    | 5          | 15 ms        | 200 ms         |

**Step 1 — Count the cost without a CDN.** The origin gets all 120 requests a
second, twice its capacity, and Asia and Oceania wait 215 ms a round trip.

**Step 2 — Put a CDN in front, TTL 60 s.** The edges answer 93.7% of requests
and the origin sees 7.6 per second. Asia's mean round trip falls to 29.5 ms.
Oceania, with the thinnest traffic, hits only 84.7% of the time, so its mean is
45.7 ms — still about a fifth of 215.

**Step 3 — Fix the cache key.** Marketing links add `?utm_campaign=` with 20
values. Left in the key, they cut the hit ratio to 58.9% and send 49.3 requests
per second to the origin, for identical bytes; strip the parameter at the edge.
The cart badge in the header is the other trap: fetch it in a separate call
marked `Cache-Control: private`, so the cached page is the same for everyone.

**Step 4 — Decide freshness.** A 600 s TTL would lift the hit ratio to 99.3%,
with prices up to ten minutes stale. Keep pages at 60 s, tag each with a
surrogate key per product, and purge that key when a price changes. Images and
scripts get versioned names and long TTLs.

**Step 5 — Check a purge.** A deploy purges everything at second 20. Without a
shield the origin takes 82 requests in the next second, over capacity, and 333
in ten seconds. With a shield beside the origin it takes 48 and 95 — about one
fetch per object instead of one per object per edge. The shield costs Oceania,
whose copies now expire with the shield's: its hit ratio falls to 79.0% and its
mean round trip rises to 57.0 ms. Accept that, turn the shield on, and purge by
tag, not everything.

```figure
name: cdn-edge-map
alt:
  Six edge locations under one origin, each with its hit ratio, a table of
  round trips per region, and a bar chart of origin requests per second over a
  minute; controls turn the CDN off, change the TTL, add an origin shield, and
  purge every cache at second 20.
ttl: 60
capacity: 60
guide:
  - "**Squares on the middle row** are edges, labeled by region, with their hit
    ratio over the minute; **small squares** at the bottom are users."
  - "**Line width** is request rate: users to their edge, and each edge's misses
    to the origin — or, with the shield on, to the shield, which sends one thin
    line on."
  - "**The table** gives each region's round trip on a hit and on a miss, and
    the mean over the minute."
  - "**Bars** are origin requests per second; the dashed line is its capacity,
    and a bar above it turns red."
  - "Press purge and watch the spike, then turn the shield on. Turn the CDN off
    to see what failing open sends the origin."
```

_Figure: The edge turns a 215 ms round trip into tens of milliseconds and 120
origin requests a second into a handful; a purge without a shield briefly undoes
the second._

**Step 6 — Name what the CDN did not solve.** Checkout and account pages are
personal and still go to the origin; the CDN only shortens their handshakes. And
if the CDN fails open, the origin receives all 120 requests a second, twice its
capacity — that needs reserve capacity or a plan to
[shed load](../reliability/rate-limiting.md#load-shedding).

**The result.** With a 60 s TTL, a clean key, a shield, and purges by tag, the
origin sees 1.6 requests a second in steady state and at most 48 during a purge,
and the farthest region averages 57.0 ms a round trip instead of 215.

## In an interview

**Bring it up when** many users fetch the same bytes — static assets, media,
public pages — or users are far from the servers, or reads dwarf what the origin
can take.

**Say it in one breath:** "Static assets go through a CDN with versioned names
and long TTLs, pages get short TTLs and purges by tag, and an origin shield
keeps the origin at roughly one fetch per object."

**Then name the cost:** content is stale for up to the TTL, the cache key must
never mix users, and the origin has to survive the day the CDN is bypassed.

**Expect these follow-ups:**

- How does a user reach the nearest edge? (DNS mapping or anycast.)
- A user sees someone else's account page. What went wrong?
- You ship new JavaScript. How does every user get it at once?
- The CDN purges everything. What does the origin see?

## Self-check

<details>
<summary>Why can a CDN lower latency for a response it never caches?</summary>

The user's TCP and TLS handshakes end at the nearby edge, so their round trips
are short, and the edge forwards over a connection to the origin that is already
open. Only the request itself crosses the long distance.

</details>

<details>
<summary>The origin returns the same page to everyone, yet the hit ratio is under 10%. Where do you look first?</summary>

At the cache key. A parameter, cookie, or header that differs per request — a
tracking tag, a session ID, a timestamp, a broad `Vary` — makes each request its
own object. Remove from the key everything that does not change the response.

</details>

<details>
<summary>Six edges miss the same object in the same second. How many origin requests follow, with and without a shield?</summary>

Without one, up to six: each edge fetches on its own. With one, the misses meet
at the shield, which consolidates them into as few as one.

</details>

<details>
<summary>Why prefer a versioned file name to a purge for a JavaScript bundle?</summary>

A purge clears the CDN but not browsers, which reuse a fresh copy until its
`max-age` runs out. A new name is a URL no cache has seen, so every user gets it
at once, and each version can keep a long TTL.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the cache ideas every edge inherits.
- [Cache Stampede](../reliability/cache-stampede.md) — coalescing, stale
  serving.
- [Networking Essentials](../core-concepts/networking-essentials.md) — DNS, TLS.
- [Load Balancing](./load-balancing.md) — spreading traffic inside a location.
- [Compression](./compression.md) — making each response cheaper to deliver.
- [Amazon S3](../core-technologies/amazon-s3.md) — a common static origin.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — what
  keeps the origin up the day the CDN fails open.

## Sources

[^akamai]:
    Nygren, Sitaraman, Sun. "The Akamai Network: A Platform for High-Performance
    Internet Applications." ACM SIGOPS Operating Systems Review 44(3), 2010.
    <https://doi.org/10.1145/1842733.1842736>

[^rfc9111]:
    Fielding, Nottingham, Reschke. "HTTP Caching." RFC 9111, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9111>

[^cf-anycast]:
    Prince. "A Brief Primer on Anycast." Cloudflare Blog, 2011.
    <https://blog.cloudflare.com/a-brief-anycast-primer/>

[^rfc4786]:
    Abley, Lindqvist. "Operation of Anycast Services." RFC 4786 (BCP 126),
    IETF, 2006. <https://www.rfc-editor.org/rfc/rfc4786>

[^cf-hit-ratio]:
    Amazon Web Services. "Increase the proportion of requests that are served
    directly from the CloudFront caches (cache hit ratio)." Amazon CloudFront
    Developer Guide.
    <https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cache-hit-ratio.html>

[^cf-shield]:
    Amazon Web Services. "Use Amazon CloudFront Origin Shield." Amazon
    CloudFront Developer Guide.
    <https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-shield.html>

[^cf-versioning]:
    Amazon Web Services. "Use file versioning to update or remove content with a
    CloudFront distribution." Amazon CloudFront Developer Guide.
    <https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/UpdatingExistingObjects.html>

[^fastly-keys]:
    Fastly. "Working with surrogate keys." Fastly Documentation.
    <https://www.fastly.com/documentation/guides/full-site-delivery/purging/working-with-surrogate-keys/>

[^fastly-purge-all]:
    Fastly. "Purging all content via the control panel." Fastly Documentation.
    <https://www.fastly.com/documentation/guides/full-site-delivery/purging/purging-all-content/>

[^steam]:
    Valve. "Update on Christmas Issues." Steam News, 30 December 2015.
    <https://store.steampowered.com/news/19852/>

[^workers]:
    Cloudflare. "How Workers works." Cloudflare Workers documentation.
    <https://developers.cloudflare.com/workers/reference/how-workers-works/>

[^cf-waf]:
    Cloudflare. "Cloudflare Web Application Firewall." Cloudflare WAF
    documentation. <https://developers.cloudflare.com/waf/>
