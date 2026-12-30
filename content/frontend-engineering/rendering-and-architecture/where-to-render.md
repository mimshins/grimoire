---
title: Where to Render
summary:
  The HTML of a page can be made in the browser, on each request, or ahead of
  time. The choice decides when content shows, how fresh it is, and who may see
  it.
type: concept
status: reviewed
tags: [frontend, rendering, performance, caching]
last-verified: 2026-12-30
aliases: [rendering strategies, server-side rendering, client-side rendering]
terms:
  CSR: "#four-places-for-the-same-work"
  SSR: "#four-places-for-the-same-work"
  Static site generation: "#rendering-before-the-request"
  Incremental static regeneration: "#rendering-before-the-request"
  Prerendered shell: "#mixing-them"
requires:
  - ../browser/html-to-pixels.md
---

# Where to Render

## TL;DR

- Somebody has to turn data into HTML. The browser can do it (CSR). A server can
  do it on each request (SSR), or a machine can do it before anyone asks.
- The earlier the HTML is made, the sooner content shows and the older it may
  be. HTML made ahead of time can be copied close to every user.
- Content on screen is not yet a page that works. A server-made page often waits
  for its script before it reacts.
- A shared cache must never hand one user's HTML to another. Personal pages need
  `private` or `no-store`, or the personal part has to leave the page.
- Choose per route, and often per part of a page. Freshness, personal content,
  page count, and who reads the HTML decide it.

## Why it matters

A product page needs a name, a price, a stock level, and a basket icon with a
count. All of that lives in a database, and the screen shows HTML. Some machine
has to join the two, and you pick which one and when.

Suppose the browser does it. The server sends an almost empty HTML file and a
script. The screen stays blank while the script arrives, runs, and fetches the
data. A slow phone makes this longer, because the script runs on it.[^nuxt]

Making the HTML once, at release, shows content fast but freezes the price at
release day. Caching a page that says "Hello, Sara" may show it to the next
visitor. So the useful skill is to know what each choice gives up.

## How it works

### Four places for the same work

_Rendering_ here means turning data and templates into HTML or DOM elements. (It
does not mean drawing pixels, which
[From HTML to Pixels](../browser/html-to-pixels.md) covers.) There are four
common places and times:

| Name                                   | Who builds the HTML | When                          |
| -------------------------------------- | ------------------- | ----------------------------- |
| _CSR_, client-side rendering           | The browser         | After the script runs         |
| _SSR_, server-side rendering           | A server            | On each request               |
| _SSG_, static site generation          | A build machine     | Before release                |
| _ISR_, incremental static regeneration | A server            | Ahead of time, then refreshed |

Two words appear all the way down. The _origin_ is your own server, usually in
one region. An _edge server_ belongs to a
[CDN](../../system-design/networking-and-security/cdn.md), a network that keeps
copies close to users and passes other requests to the origin.

The other thing to track is the _round trip_, one message to a server and its
answer back. Its length depends on distance, so the number of trips that must
happen one after another matters as much as the size of the files.

### Rendering in the browser

The server returns the same small HTML file for every user. The browser then
loads the script, the script asks an API for data, and the script builds the
page. A
_[single-page application](../components-and-state/client-side-routing.md#a-page-change-without-a-page-load)_
usually works this way.

```mermaid
sequenceDiagram
    accTitle: First visit to a page rendered in the browser
    accDescr: The browser fetches an empty HTML file and a script from an edge server, then the script fetches data from the origin, and only then can content appear.
    participant B as Browser
    participant E as Edge
    participant O as Origin API
    B->>E: get /product/42
    E-->>B: empty HTML
    Note over B: blank screen
    B->>E: get app.js
    E-->>B: script
    Note over B: parse and run
    B->>E: get /api/product/42
    E->>O: forward
    O-->>E: data
    E-->>B: data
    Note over B: content appears
```

_Figure: Three requests run one after another before the user sees anything.
Each one waits for the one before it._

Each step waits for the previous one, which is a
[request waterfall](../components-and-state/server-state.md#waterfalls). Say a
round trip to the edge takes 30 ms, and the origin is 120 ms beyond it. Then the
three requests cost at least 30 + 30 + 150 = 210 ms, even if every file were
empty and the script ran in no time.

In exchange, the host only serves files, so it is simple and cheap to
run[^nuxt]. The next page change also needs no new HTML. That suits a tool
behind a login that people keep open all day, such as an admin panel.

### Rendering on each request

With SSR, the server reads the data and sends finished HTML. The browser can
paint it as soon as it arrives, so content usually shows early. The price is
that the server works before it sends the first byte, which raises
[time to first byte](../../system-design/networking-and-security/buffering-vs-streaming.md#time-to-first-byte-and-time-to-last-byte)[^webdev].
Sending the HTML in pieces reduces that wait, and
[Streaming and Server Components](./streaming-and-server-components.md) covers
how.

The page is visible but does not yet react. Its buttons get their behavior when
the script arrives and attaches to the HTML, a step called
[hydration](./hydration-and-islands.md)[^nuxt]. Until then a click on a
script-only button does nothing. Real links and forms work without script, so
use them for anything that must not wait.

**Where the server stands matters too.** It is tempting to render at the edge,
near the user. But the data usually lives in one region, and each query then
crosses the distance. Take these givens. A round trip takes 30 ms from user to
edge, 120 ms from edge to database region, and 1 ms inside it. Building the HTML
takes 40 ms.

| Queries, one after another | Render at the edge         | Render beside the database     |
| -------------------------- | -------------------------- | ------------------------------ |
| 1                          | 30 + 120 + 40 = **190 ms** | 30 + 120 + 1 + 40 = **191 ms** |
| 3                          | 30 + 360 + 40 = **430 ms** | 30 + 120 + 3 + 40 = **193 ms** |

One query is a draw. Three queries in a row make the edge more than twice as
slow. So render near the data, unless the data is also near the user or the page
needs none. One vendor offers a setting that moves its edge code toward the back
end for this reason[^cf-place].

### Rendering before the request

_Static site generation_ runs the same rendering during the build and writes one
HTML file per URL. A CDN can then serve it without asking the origin, so the
first byte is fast and steady[^webdev]. It works only when any two visitors of a
URL may see the same content[^sveltekit].

It has two limits. The data is as old as the last build. And the build grows
with the number of pages, because every URL is a separate file[^webdev]. At 40
ms per page and 8 pages in parallel, 200,000 pages take 200,000 × 0.04 ÷ 8 =
1,000 seconds, or about 17 minutes. Those are givens, but the shape holds for
any numbers.

_Incremental static regeneration_ keeps the files and renews them one at a time,
while the site runs. The usual rule is
[stale-while-revalidate](../../system-design/reliability/cache-stampede.md#serving-stale-while-revalidating).
After a set lifetime, a cache may answer with the old copy while it fetches a
new one in the background[^rfc5861]. The header also names a second period.
After it, the cache should stop serving the old copy[^rfc5861]. The arithmetic
in this entry assumes no such limit.

```mermaid
sequenceDiagram
    accTitle: A stale page is served while a new one is rendered
    accDescr: After the lifetime ends, the first visitor gets the old page at once, the server renders a new one in the background, and the next visitor gets the new page.
    participant A as Visitor A
    participant C as Cache
    participant S as Renderer
    participant B as Visitor B
    A->>C: get page after lifetime
    C-->>A: old page, at once
    C->>S: render again
    S-->>C: new page
    B->>C: get page
    C-->>B: new page
```

_Figure: The visitor who triggers the refresh still gets the old page. The next
one gets the new page._

Put a price on that page. The copy says €39, the price drops to €35, and the
lifetime ends. Visitor A still reads €39, and her visit starts the render that
reads €35. Visitor B gets €35 only because he asks after the new page is stored.
A moment earlier, he would have read €39 too.

Nobody waits, and that is also the catch. With no limit, a page that gets one
visit a day shows that visitor a copy made at the previous visit. When a change
must show now,
[purge](../../system-design/networking-and-security/cdn.md#purging-and-versioned-names)
the page on the change instead of waiting for a timer.

Frameworks expose this with their own names. As of December 2026, Nuxt 4 sets it
per route with `swr` and `isr` rules[^nuxt]. Next.js 16 can build only the
popular URLs and render the others on their first visit. Its guide advises this
because every prebuilt page adds build work and storage[^next-isr].

### Mixing them

One page often holds content with different needs. The description is the same
for everybody, while the basket count belongs to one person. So you can split
the page.

A _prerendered shell_ is HTML made ahead of time with gaps, each holding a
placeholder. The shell comes from a cache at once, and only the gaps are
rendered for this request. As of December 2026, two frameworks show two ways to
fill the gaps:

- **Next.js 16** calls this _partial prerendering_. The shell, with its
  placeholders, can come from a CDN, and the rest streams in at request time. It
  is the default when the _Cache Components_ option is on. New apps made with
  the recommended defaults have it, and the documentation says the next major
  release turns it on for all apps[^next].
- **Astro** calls a gap a _server island_. The page shows fallback content, and
  a script then requests each island from the server in a request of its own. A
  slow island does not delay the others, and each can set its own cache
  headers[^astro].

The difference shows on a timeline. A streamed gap arrives in the same response,
while an island costs another request that starts after the page does. In
return, the island approach keeps the page itself a plain cacheable file.

You can also mix by route, and Nuxt and SvelteKit both let
you[^nuxt][^sveltekit].

### Choosing for a route

The figure below runs the four choices through one toy model. A new connection
costs two round trips before the first request. The link carries 10 Mbit/s. The
origin is 120 ms beyond the edge, and building HTML takes 40 ms. The model
ignores styles, images, and early script discovery. Only the shell row streams:
its personal part arrives in the same response. So read the figure for the shape
of each row.

```figure
name: render-timeline
alt:
  Four timelines for one page, rendered in the browser, on each request, before
  the request, and as a shell with a personal part. Each shows when content
  appears and when the page reacts, as the network, server, script, and device
  settings change.
guide:
  - "**Each row** is one place to render, and time runs from left to right. The
    empty start of a row is a blank screen."
  - "**A dashed box** means only the shell is showing, so the layout is there and
    the personal part is not."
  - "**An outlined box** means content is visible but the script has not run, so
    script-only controls do nothing."
  - "**A filled bar** means the page reacts. The numbers under each row state the
    same times in text."
  - "**The scale changes** with the settings. Read the number at the right end of
    the axis before you compare two settings."
  - "**Try** Device time per KB at 4 ms. The content times of the server-made
    pages stay put, while their outlined boxes grow. Then raise Server reads
    data to 1500 ms and watch which row does not care."
```

_Figure: Server-made HTML shows content sooner, but the script still decides
when the page reacts._

With the default settings, the browser-rendered page shows and reacts at 870 ms.
The per-request page shows at 310 ms and reacts at 880 ms. Server rendering made
it visible much sooner here, but no sooner usable. The build-time page shows at
90 ms and reacts at 660 ms. To shrink the gap, send less script. That is why
[hydration](./hydration-and-islands.md#hydrating-less) gets its own entry.

The last row combines two of the others. Its shell shows at 90 ms, like the
build-time page, and the personal part at 310 ms, like the per-request page.
Raise Server reads data to 1,500 ms, and the shell still shows at 90 ms while
the personal part moves to 1,750 ms. The per-request page is blank for all of
that time.

Why does the per-request page react no sooner than the browser-rendered one? In
this model both do the same slow steps one after another: read the data, fetch
the script, and run it. Server rendering mostly changes the order. It saves one
trip to the edge and adds 40 ms of building. So at a 30 ms round trip it reacts
10 ms later, and at 100 ms it reacts 60 ms sooner.

Real pages can beat the model, so do not read this as a law:

- The browser can find the script while the HTML is still arriving. With
  [streaming](./streaming-and-server-components.md), the download then overlaps
  the wait for data.
- A browser-rendered page may fetch data in several steps, one after another.
  Each step crosses to the origin, while a server beside the database pays much
  less for it[^webdev].
- A design that sends [less script](./hydration-and-islands.md#hydrating-less)
  has less to download and run.
- Real links and forms work as soon as they show.

Then ask these questions about the route, in order:

1. **May every visitor see the same HTML?** If yes, render ahead of time. If
   only parts differ, use a shell.
2. **How old may it be?** Minutes allow a timer, if the stale period has a limit
   too. Without that limit, a rarely visited page can be much older. Seconds
   call for a purge on change. If it may never be stale, render per request.
3. **Who reads it besides people?** Link previews need their title and image
   tags in the HTML. Some search engines run script, but HTML serves them
   sooner.
4. **How many URLs are there?** Many pages that are rarely visited should be
   rendered on demand.
5. **Is it behind a login and used for long sessions?** Then rendering in the
   browser is often enough.

### Machines that read your HTML

Google Search runs JavaScript. It queues pages with status 200 for a second pass
in a headless Chromium, and that wait can be a few seconds or longer. Google
still advises server or build-time rendering, because it is faster and not all
bots run JavaScript[^google].

Link previews are stricter. Apple says JavaScript does not run when Messages
creates a rich link, so the title and image tags must be in the HTML source. The
source is a talk from 2017[^apple]. Slack's robot fetches as little of a page as
it can to read those tags, and caches the result for around 30 minutes[^slack].
A page rendered only in the browser gives such a reader the same empty file for
every URL.

### Cache keys and personal pages

A cache decides that a stored response answers a new request by comparing the
[cache key](../../system-design/networking-and-security/cdn.md#the-cache-key),
usually just the method and URL. Sara opens `/account`, and the cache stores the
answer with her address in it. Then Tom opens `/account` with his own session
cookie, which the key ignores by default. His request matches the stored copy,
so he reads Sara's address. The login check on the server cannot help, because
his request never reaches the server.

HTTP has a rule that protects requests with an `Authorization` header from this.
A shared cache may reuse such a response only if the response allows it, for
example with `public`[^rfc9111]. A session cookie gets no such rule.
`Set-Cookie` on the response does not stop caching in the specification
either[^rfc9111], although some CDNs refuse to cache such a response[^cf-cache].
So the server has to say what it means:

```ts
function cacheControl(page: { personal: boolean }): string {
  // "private" keeps shared caches out. "no-store" keeps every cache out.
  if (page.personal) return "private, no-store";
  // Same for all: fresh for 60 s, then stale for up to 600 s during a refresh.
  return "public, max-age=60, stale-while-revalidate=600";
}
```

Avoid `s-maxage` with `stale-while-revalidate`. The specification forbids a
shared cache to serve a stale response that carries `s-maxage`[^rfc9111], which
cancels the stale window.

> [!WARNING]
> Caching rules are security rules. On 25 December 2015, a caching configuration
> that went out during an attack cached pages of logged-in Steam users. Store
> pages with details such as billing addresses and email addresses may have been
> shown to other users, for about 34,000 users[^valve].

## Trade-offs

| Choice           | Content shows            | Data age            | Server work             | Personal content      |
| ---------------- | ------------------------ | ------------------- | ----------------------- | --------------------- |
| In the browser   | After script and data    | Fresh at load       | Data API only           | Easy                  |
| On each request  | After server work        | Fresh at load       | One render per view     | Easy, keep it private |
| At build time    | First, from a CDN        | As old as the build | One render per page     | Not in the HTML       |
| Refreshed        | First, once cached       | Lifetime, or more   | One render per refresh  | Not in the HTML       |
| Shell plus parts | Shell first, parts later | Per part            | The parts, on each view | In the parts          |

Be most careful with the last column. Checkout can correct a stale price, but
nobody can take back an address that a stranger has read.

Browser rendering spends the user's CPU and data, and per-request rendering
spends your server's on every view. Code that runs on both sides can also
produce two outputs that
[disagree](./hydration-and-islands.md#when-the-two-disagree)[^nuxt]. A small
site with no personal content can skip all this: build it and serve the files.

## Worked example

**The situation.** A shop has 200,000 product pages and gets 1,000,000 product
views a day. About 500 prices change a day. The 1,000 most popular products get
80% of the views. One render takes 40 ms of CPU, and the build machine renders 8
pages at once. These are givens of the exercise. The goal is fast content, a
correct price within seconds of a change, previews when people share links, and
a basket count in the header.

**Step 1 — Rule out browser rendering.** Shared links need the title and image
in the HTML[^apple], and the product text should show early. So the server or
the build makes the HTML.

**Step 2 — Take the personal part out.** The basket count differs per user. It
goes into a gap that a second request fills, and that response says
`private, no-store`. The rest of the page is the same for everybody and can be
shared.

**Step 3 — Try a full static build.** One build takes 16.7 minutes. A build for
each of 500 price changes needs 139 hours of building a day, which does not fit
in a day. An hourly build needs 6.7 hours a day and still shows prices up to an
hour and 17 minutes old.

**Step 4 — Compare rendering on demand.** The numbers below follow from the
givens. The timed refresh assumes that views arrive at random, so the refresh
starts one average gap after the lifetime ends. It also sets no limit on how old
a served copy may be.

| Policy              | Renders a day | CPU time a day | Price can be old by      |
| ------------------- | ------------- | -------------- | ------------------------ |
| On every view       | 1,000,000     | 11.1 hours     | Nothing                  |
| Refresh after 60 s  | about 714,000 | 7.9 hours      | About 3 minutes to a day |
| Cache until a purge | about 500     | 20 seconds     | The time the purge takes |

The timer disappoints at both ends. Popular pages are rendered again and again
although nothing changed. Each gets a view every 108 seconds on average, so the
copy is about 168 seconds old when a refresh starts. A page outside the top
1,000 gets about one view a day, so its visitor receives the copy from the last
visit. A purge on each price change renders only what changed, plus one first
render for each page somebody visits.

**Step 5 — Build only the popular pages.** Prerendering the top 1,000 takes 5
seconds. Every other product is rendered on its first view and then cached.

```mermaid
flowchart TD
    accTitle: The chosen design for a product page
    accDescr: A product request is answered from the cache, a missing page is rendered once and stored, a price change purges the page, and the basket count is a separate uncached request.
    V[Product view] --> C{In the cache?}
    C -- yes --> H[Send cached page]
    C -- no --> R[Render once, store]
    R --> H
    P[Price change] -- purge --> X[Stored page removed]
    X -. next view .-> R
    H --> B[Fetch basket count,<br/>never cached]
```

_Figure: A purge or a first view leads to a render, and the personal part never
enters the shared cache._

**Step 6 — Check the failures.**

- A lost purge leaves a wrong price. So does a render that read the old price
  and finished after the purge. Set a long lifetime as a backstop, after which
  the old copy is not served, and make checkout read the live price.
- A purge reaches the CDN, and browsers keep their own copies. Send `max-age=0`
  for browsers, and give the CDN its long lifetime with `s-maxage`.
- A release empties the cache, so use
  [request coalescing](../../system-design/reliability/cache-stampede.md#coalescing-inside-one-process)
  so that each server renders a URL once.
- A cache rule catches the basket response. Test with two accounts.

**The result.** Product pages are cached until their price changes, the top
1,000 are built at release, and the basket is filled per request. This design
did not solve the script's cost, so the buttons still wait for
[hydration](./hydration-and-islands.md).

## In an interview

**Bring it up when** a design serves web pages and the question touches load
time, search traffic, shared links, or the load on the origin.

**Say it in one breath:** "I choose per route. I render shared content ahead of
time and purge it on change. I render personal parts per request and keep them
out of shared caches. Tools behind a login can render in the browser."

**Expect these follow-ups:**

- Why is a server-rendered page slow to react to a click?
- You have ten million pages. What do you build, and what do you render later?
- A user saw another user's name. Where do you look first?

## Self-check

<details>
<summary>A page shows its content at 300 ms but ignores clicks until 900 ms. What is happening?</summary>

The server or the build sent finished HTML, so it painted early. The script that
attaches behavior had not arrived and run yet. Send less script, or make the
important controls real links and forms.

</details>

<details>
<summary>Why can a 60-second lifetime show a day-old page?</summary>

With stale-while-revalidate and no limit on the stale period, the visit after
the lifetime gets the stored copy and only starts the refresh. If visits to that
page are a day apart, the stored copy is from the previous visit.

</details>

<details>
<summary>Why can rendering at the edge be slower than rendering at the origin?</summary>

The database stays in one region. From the edge, each query in a row crosses the
distance. Beside the database, each costs about a millisecond in the example.

</details>

## Related

- [Hydration and Islands](./hydration-and-islands.md) — how server-made HTML
  starts to react, and how to send less script.
- [Streaming and Server Components](./streaming-and-server-components.md) —
  sending a per-request page before all its data is ready.
- [CDNs and Edge Servers](../../system-design/networking-and-security/cdn.md) —
  the cache that serves HTML near users, with its keys and purging.
- [Core Web Vitals](../web-performance/core-web-vitals.md) — the measures that
  show whether a choice made pages faster for users.
- [Bundling and Code Splitting](../web-performance/bundling-and-code-splitting.md)
  — how to send less script in any of these designs.

## Sources

[^webdev]:
    Addy Osmani and Jason Miller, "Rendering on the Web." web.dev, updated 2026,
    <https://web.dev/articles/rendering-on-the-web>

[^nuxt]:
    Nuxt, "Rendering Modes." Nuxt 4 documentation,
    <https://nuxt.com/docs/4.x/guide/concepts/rendering>. Accessed
    December 2026.

[^sveltekit]:
    Svelte, "Page options." SvelteKit documentation,
    <https://svelte.dev/docs/kit/page-options>. Accessed December 2026.

[^next]:
    Next.js, "Caching." Next.js documentation,
    <https://nextjs.org/docs/app/getting-started/caching>. Accessed
    December 2026.

[^next-isr]:
    Next.js, "Incremental Static Regeneration with Cache Components." Next.js
    documentation, 2026,
    <https://nextjs.org/docs/app/guides/incremental-static-regeneration-cache-components>

[^astro]:
    Astro, "Server islands." Astro documentation,
    <https://docs.astro.build/en/guides/server-islands/>. Accessed
    December 2026.

[^cf-place]:
    Cloudflare, "Placement." Cloudflare Workers documentation,
    <https://developers.cloudflare.com/workers/configuration/placement/>.
    Accessed December 2026.

[^cf-cache]:
    Cloudflare, "Default cache behavior." Cloudflare Cache documentation,
    <https://developers.cloudflare.com/cache/concepts/default-cache-behavior/>.
    Accessed December 2026.

[^rfc5861]:
    M. Nottingham, "HTTP Cache-Control Extensions for Stale Content." RFC 5861,
    2010, <https://www.rfc-editor.org/rfc/rfc5861.html>

[^rfc9111]:
    R. Fielding, M. Nottingham, and J. Reschke, "HTTP Caching." RFC 9111, 2022,
    <https://www.rfc-editor.org/rfc/rfc9111.html>

[^google]:
    Google, "Understand the JavaScript SEO basics." Google Search Central
    documentation,
    <https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics>.
    Accessed December 2026.

[^apple]:
    Tim Horton, "Ensuring Beautiful Rich Links." Apple Tech Talks, 2017,
    transcript, <https://developer.apple.com/videos/play/tech-talks/205/>.
    Accessed December 2026.

[^slack]:
    Slack, "Slack Robots." Slack API documentation,
    <https://api.slack.com/robots>. Accessed December 2026.

[^valve]:
    Valve, "Update on Christmas Issues." Steam News, 2015,
    <https://store.steampowered.com/oldnews/19852>
