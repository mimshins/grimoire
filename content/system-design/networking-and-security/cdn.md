---
title: CDNs and Edge Servers
summary:
  A network of edge servers that answers users from nearby by caching or
  proxying an origin. With the right cache key and TTLs, round trips get shorter
  and the origin gets lighter.
type: concept
status: reviewed
tags: [caching, networking, latency, http, performance]
last-verified: 2026-12-30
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
- It wins in three ways. Round trips get short, the origin sees only the misses,
  and spikes and attacks land on the edges instead of on you.
- HTTP says what the edge may keep and for how long, with `Cache-Control`,
  `Vary`, and validators. The _cache key_ decides what counts as the same
  response.
- Each edge misses on its own. A parent tier or _origin shield_ collapses those
  misses into about one origin fetch per object.
- It breaks when it caches one user's page for everyone, or when keys never
  repeat. It also breaks when a purge sends every edge to the origin at once, or
  when a bypass drops the full load on the origin.

## Why it matters

A storefront runs in one region, US East. Kenji, an ocean away in Asia, pays the
costliest rung of the
[latency ladder](../core-concepts/numbers-to-know.md#the-latency-ladder) on
every round trip, here 215 ms. A page that needs four of them in a row takes 860
ms before anyone does any work. If an edge 15 ms away can answer instead, the
same four take 60 ms in all. The origin also carries every request, so a launch,
a news story, or a botnet arrives at full size.

A content delivery network solves both problems. Akamai, which pioneered the
idea, puts servers as close to end users as it can. So most traffic never
crosses the congested middle of the Internet, and Akamai uses that spread to
absorb flash crowds and attacks[^akamai].

## How it works

### Edges and the origin

An _edge server_ is a cache and a proxy in one, and the CDN runs it in many
locations. The _origin_ is your system that holds the real responses. In HTTP
terms, the edge is a _shared cache_, one that reuses a stored response for more
than one user. A browser keeps a _private cache_ for one user[^rfc9111].

Everything in [Caching](../core-concepts/caching.md) applies, so this entry
covers only what is particular to the edge. The edge forwards what it cannot
keep. For example, a shared cache must not store a response marked as private to
one user[^rfc9111]. So that page comes from the origin each time.

### Reaching an edge

**DNS-based mapping.** The CDN runs the authoritative name servers for its
hostnames and answers each lookup with a good edge for whoever asks. In Akamai's
design, top-level name servers refer the resolver to low-level name servers near
it. Those servers return edge addresses with very short TTLs. So a change in the
map, such as a failed cluster or a shift in load, reaches users
quickly[^akamai].

The map picks a cluster for each group of users from network distance, measured
loss and latency, and spare capacity. It then picks a machine inside the cluster
that probably holds the content already. Akamai first attacked that problem with
[consistent hashing](../core-concepts/consistent-hashing.md)[^akamai].
[Networking Essentials](../core-concepts/networking-essentials.md#dns) explains
how a name resolves.

**Anycast.** Machines in many locations announce the same IP address, and the
Internet's routers deliver each packet to the closest one. Take a location
offline and its traffic flows to the next closest[^cf-anycast]. The routing
system makes the choice on the client's behalf. So the service works only if
that choice stays stable for longer than a connection lasts[^rfc4786].

DNS mapping can steer by load and measured latency, while anycast fails over
without waiting for a DNS TTL. You can combine the two. For example, clients
reach Akamai's top-level name servers partly through anycast[^akamai]. Spreading
requests inside one location is
[load balancing](./load-balancing.md#where-balancing-happens).

### HTTP caching at the edge

The origin tells every cache what it may do with a response in its
`Cache-Control` header[^rfc9111]:

- `max-age=N` — fresh for _N_ seconds.
- `s-maxage=N` — overrides `max-age` for shared caches only, so the edge and the
  browser can keep a response for different times.
- `public` — cacheable even where it otherwise would not be, such as a response
  to a request with an `Authorization` header.
- `private` — a shared cache must not store it, but the browser may.
- `no-cache` — a cache may store it, but must ask the origin before reusing it.
- `no-store` — no cache may store it.

The edge need not fetch a stale copy again in full. It sends a conditional
request with the copy's validators: its `ETag` in `If-None-Match` and its
`Last-Modified` in `If-Modified-Since`. A `304 Not Modified` answer lets it
reuse the copy[^rfc9111]. Freshness is the TTL of
[Caching](../core-concepts/caching.md#expiry-and-invalidation). Serving a stale
copy while you refresh it is
[stale-while-revalidate](../reliability/cache-stampede.md#serving-stale-while-revalidating).

Follow one catalog page with `s-maxage=60`. The edge near Kenji stores it at
12:00:00 with the `ETag` `"v7"`. At 12:00:20 a price changes at the origin.
Kenji asks at 12:00:40 and gets the old price at once, because the copy is still
fresh. He asks again at 12:01:10. The copy is now stale, so the edge asks the
origin about `"v7"` and receives the new page. Had the price not changed, the
answer would be a `304`. That saves sending the page again, but it still costs
the trip to the origin.

> [!WARNING]
> Silence is not "do not cache". A response with no explicit lifetime may get a
> heuristic one. The specification suggests, say, 10% of the time since its
> `Last-Modified`[^rfc9111]. Mark anything that belongs to one user `private`.

### The cache key

The _cache key_ is what a cache matches to decide that a stored response answers
a new request. It holds at least the method and the URI. Since most caches store
only `GET` responses, in practice it is the URL[^rfc9111]. When a response
depends on a request header, the origin names it in `Vary`. The cache then
reuses a copy only for requests whose named headers match, and `Vary: *` never
matches[^rfc9111]. One URL can serve French or English by `Accept-Language`. If
the origin forgets `Vary`, the first visitor's language goes to everyone at that
edge until the copy expires.

Every value in the key splits the cache. CloudFront caches each combination of
forwarded query parameters, headers, and cookies separately, even when the
origin returns identical bytes. So `parameter1=A` and `parameter1=a` are two
objects, and so are two orders of the same parameters. Two cookies with three
values each make up to nine copies of one object[^cf-hit-ratio]. Key on what
changes the response, and nothing else.

### Hit ratio and origin load

The edge's _hit ratio_ sets the origin's load exactly as the
[hit rate](../core-concepts/caching.md#hit-miss-and-hit-rate) does for any
cache. Two things are particular to a CDN. First, every edge is its own cache,
so a location with thin traffic sees each object less often and hits less.
Second, the TTL caps the hit ratio, which is why CloudFront advises the longest
practical `max-age`[^cf-hit-ratio]. The [worked example](#worked-example)
simulates this. There, the TTL goes up from 10 s to 60 s to 600 s. The origin's
load then drops from 28.1 to 7.6 to 0.8 requests a second.

### Tiered caching and origin shield

Six edges that each miss an object send six requests to the origin. A _tiered_
cache puts parents in between, so an edge that misses asks a parent cluster
instead. Akamai reports origin offload in the high 90s percent this way, even
for very large libraries. The origin also keeps connections to a few dozen
parents instead of hundreds or thousands of edges[^akamai].

An _origin shield_ is one more cache layer in front of the origin, which the
other caches fetch through. In CloudFront, requests made in the origin's own
Region bypass it. The shield consolidates requests for an object it lacks, so as
few as one reaches the origin[^cf-shield]. That is
[request coalescing](../reliability/cache-stampede.md#coalescing-inside-one-process),
done by the CDN. The price is a hop on every miss, which is short if the shield
sits near the origin. You also lose a little hit ratio. A copy from the shield
carries an `Age`, the time since the origin produced or last validated
it[^rfc9111]. So it expires at the edge when the shield's copy does. If an edge
fetches a 60 s object when the shield's copy is 50 s old, it can reuse it for
only 10 s.

### Purging and versioned names

A long TTL keeps a changed object stale at the edge until it expires. Three
tools remove it sooner:

- **Purge by URL** drops one object from the cache[^fastly-purge-all].
- **Purge by tag.** The origin labels responses with a _surrogate key_ in a
  `Surrogate-Key` header, and one purge request removes every object carrying
  that key[^fastly-keys]. For one product, that can be the product page,
  category pages, and search results that show it.
- **A new name.** Put a version in the file name, `app.3f2a.js`, and update the
  links. The CDN serves the new version at once, with nothing to invalidate. Set
  an expiration anyway[^cf-versioning].

So give assets that a page references
[versioned names](../../frontend-engineering/frontend-in-practice/shipping-frontend-assets.md#two-kinds-of-file)
and very long TTLs. Pages and API responses have URLs that cannot change, so
give them short TTLs and purges by tag.

### Dynamic content and edge compute

A response that no cache can store still gains. The user's TCP and TLS
handshakes end at the nearby edge, which forwards over connections to the origin
that it keeps open. Akamai's servers keep pools of persistent connections for
this[^akamai].
[Networking Essentials](../core-concepts/networking-essentials.md#worked-example)
counts the round trips saved.

_Edge compute_ runs your code at the edge. Cloudflare Workers runs it in V8
isolates. A request that reaches any Cloudflare data center invokes the handler
there. An isolate can start around a hundred times faster than a Node process in
a container[^workers]. It suits small logic on each request, such as redirects,
header rewrites, or picking a variant. Anything that needs the origin's data
still pays the trip.

### Security at the edge

An anycast network spreads a distributed botnet's traffic over its data centers
instead of onto one machine[^cf-anycast]. In 2009 Akamai absorbed more than 200
Gbps aimed at U.S. government sites, and the ones it delivered stayed
online[^akamai]. A web application firewall at the edge filters requests by
rules on IP address, path, headers, and body before they reach the
origin[^cf-waf].

## Trade-offs

- **TTL: freshness against hit ratio.** Versioned names escape the trade for
  assets, but pages pay it.
- **Cache key: correctness against hit ratio.** Leave out a header that the
  response depends on, and one user's response reaches another. Put in one that
  it does not depend on, and the cache splits for nothing.
- **Shield: origin load against a hop.** Every miss now passes through one
  location, which must itself survive a purge.
- **DNS mapping against anycast.** DNS mapping steers finely but is limited by
  DNS TTLs. Anycast fails over by routing, and the network, not you, decides
  it[^rfc4786].
- **Trust.** The edge ends TLS, so it holds your keys and sees every request in
  clear. Akamai works to keep such keys from ever touching its servers'
  disks[^akamai].

The alternative is to run origins in several regions of your own. That shortens
round trips for dynamic requests too, but you must keep data in step between
them (see [Replication](../core-concepts/replication.md)). Start with the CDN
when most requests ask for bytes that many users share. Consider more regions
when the slow requests are personal ones that need the origin's data.

## Failure modes

- **[One user's page served to everyone](../../frontend-engineering/rendering-and-architecture/where-to-render.md#cache-keys-and-personal-pages).**
  The cache stores a personal response without `private`, or keys it without the
  header that identifies the user. On Christmas Day 2015, a caching
  configuration that went out during an attack on the Steam Store cached traffic
  for signed-in users. Pages for about 34,000 users, with personal details, may
  have been shown to others. The store stayed down until the edge caches were
  purged[^steam]. A purge stops such a leak, but it cannot take back what a
  stranger already read.
- **A key that never repeats.** A cache-busting parameter, a session ID, or a
  timestamp in the URL makes every request unique. Nothing hits, and the CDN is
  a longer path to the origin.
- **Purge storms.** Purging everything drops the hit ratio sharply and sends a
  spike to the origin until the caches refill[^fastly-purge-all]. Without a
  shield, every edge refetches every object on its own.
- **Long TTLs on content that must change.** Browsers reuse a fresh copy without
  asking[^rfc9111], so a CDN purge cannot recall a year-long `max-age` on
  `/app.js`. Version the name.
- **The CDN is bypassed.** Traffic can go straight to the origin, for example
  when you route around an outage, change DNS, or add a bad rule. The origin
  then receives the full request rate, not just the misses. An origin sized for
  the misses goes down.

## Worked example

**The situation.** A storefront's catalog holds 100 public pages and images, and
a few are far more popular than the rest. One origin in US East serves it, and
that origin can serve 60 requests per second. Users in six regions send 120
requests per second in all. Rates and round-trip times are below. These are
givens of the exercise, and the results come from `scripts/experiments/cdn.ts`,
which simulates them.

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
Oceania, with the thinnest traffic, hits only 84.7% of the time. Its mean is
45.7 ms, which is still about a fifth of 215.

**Step 3 — Fix the cache key.** Suppose every request carries a `?utm_campaign=`
from a marketing link, with one of 20 values. If the key keeps them, they cut
the hit ratio to 58.9% and send 49.3 requests per second to the origin, for
identical bytes. So strip the parameter at the edge. The cart badge in the
header is the other trap. Fetch it in a separate call marked
`Cache-Control: private`, so that the cached page is the same for everyone.

**Step 4 — Decide freshness.** A 600 s TTL would lift the hit ratio to 99.3%,
with prices up to ten minutes stale. Keep pages at 60 s, tag each with a
surrogate key per product, and purge that key when a price changes. Images and
scripts get versioned names and long TTLs.

**Step 5 — Check a purge.** A deploy purges everything at second 20. Without a
shield, the origin takes 82 requests in the next second, over capacity, and 333
in ten seconds. With a shield beside the origin, it takes 48 and 95. That is
about one fetch per object instead of one per object per edge.

The shield costs Oceania, whose copies now expire with the shield's. There, the
mean round trip rises to 57.0 ms and the hit ratio falls to 79.0%. Accept that,
turn the shield on, and purge by tag, not everything.

```figure
name: cdn-edge-map
alt:
  Six edge locations under one origin, each with its hit ratio. A table gives
  round trips per region, and a bar chart shows origin requests per second over
  a minute. Controls turn the CDN off, change the TTL, add an origin shield, and
  purge every cache at second 20.
ttl: 60
capacity: 60
guide:
  - "**Squares on the middle row** are edges, labeled by region, with their hit
    ratio over the minute. **Small squares** at the bottom are users."
  - "**Line width** is request rate, from users to their edge and from each
    edge's misses to the origin. With the shield on, the misses go to the
    shield, which sends one thin line on."
  - "**The table** gives each region's round trip on a hit and on a miss, and
    the mean over the minute."
  - "**Bars** are origin requests per second. The dashed line is its capacity,
    and a bar above it turns red."
  - "Press purge and watch the spike, then turn the shield on. Turn the CDN off
    to see what bypassing it sends the origin."
```

_Figure: The edge turns a 215 ms round trip into tens of milliseconds and 120
origin requests a second into a handful. A purge without a shield briefly undoes
the second._

Compare two rows of the table. A hit saves US East only 10 ms of its 20 ms round
trip, and it saves Asia 200 ms of 215. US East is still worth caching, because
its 30 requests a second are half of what the origin can serve.

**Step 6 — Name what the CDN did not solve.** Checkout and account pages are
personal and still go to the origin, and the CDN only shortens their handshakes.
If traffic bypasses the CDN, the origin receives all 120 requests a second,
twice its capacity. That needs reserve capacity or a plan to
[shed load](../reliability/rate-limiting.md#load-shedding).

**The result.** The design uses a 60 s TTL, a clean key, a shield, and purges by
tag. The origin sees 1.6 requests a second in steady state and at most 48 during
a purge. The farthest region averages 57.0 ms a round trip instead of 215.

## In an interview

**Bring it up when** many users fetch the same bytes, such as static assets,
media, or public pages. Bring it up too when users are far from the servers, or
when reads dwarf what the origin can take.

**Say it in one breath:** "Static assets go through a CDN with versioned names
and long TTLs. Pages get short TTLs and purges by tag. An origin shield keeps
the origin at roughly one fetch per object."

**Then name the cost:** content is stale for up to the TTL, and the cache key
must never mix users. The origin also has to survive the day traffic bypasses
the CDN.

**Expect these follow-ups:**

- How does a user reach the nearest edge? (DNS mapping or anycast.)
- A user sees someone else's account page. What went wrong?
- You ship new JavaScript. How does every user get it at once?
- The CDN purges everything. What does the origin see?

## Self-check

<details>
<summary>Why can a CDN lower latency for a response it never caches?</summary>

The user's TCP and TLS handshakes end at the nearby edge, so their round trips
are short. The edge then forwards over a connection to the origin that is
already open. Only the request itself crosses the long distance.

</details>

<details>
<summary>The origin returns the same page to everyone, yet the hit ratio is under 10%. Where do you look first?</summary>

Look at the cache key. A parameter, cookie, or header that differs on each
request makes each request its own object. Examples are a tracking tag, a
session ID, a timestamp, or a broad `Vary`. Remove from the key everything that
does not change the response.

</details>

<details>
<summary>Six edges miss the same object in the same second. How many origin requests follow, with and without a shield?</summary>

Without one, up to six: each edge fetches on its own. With one, the misses meet
at the shield, which consolidates them into as few as one.

</details>

<details>
<summary>Why prefer a versioned file name to a purge for a JavaScript bundle?</summary>

A purge clears the CDN but not browsers, which reuse a fresh copy until its
`max-age` runs out. A new name is a URL that no cache saw before. So every user
gets it at once, and each version can keep a long TTL.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the cache ideas every edge inherits.
- [Cache Stampede](../reliability/cache-stampede.md) — coalescing, stale
  serving.
- [Networking Essentials](../core-concepts/networking-essentials.md) — DNS, TLS.
- [Load Balancing](./load-balancing.md) — spreading traffic inside a location.
- [Compression](./compression.md) — making each response cheaper to deliver.
- [Amazon S3](../core-technologies/amazon-s3.md) — a common static origin.
- [Design a Video Streaming Service](../interview-problems/video-streaming.md) —
  a design that leans on the CDN's hit rate to spare the origin.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — what
  keeps the origin up the day the CDN is bypassed.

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
    <https://store.steampowered.com/oldnews/19852>

[^workers]:
    Cloudflare. "How Workers works." Cloudflare Workers documentation.
    <https://developers.cloudflare.com/workers/reference/how-workers-works/>

[^cf-waf]:
    Cloudflare. "Cloudflare Web Application Firewall." Cloudflare WAF
    documentation. <https://developers.cloudflare.com/waf/>
