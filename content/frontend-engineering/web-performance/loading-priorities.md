---
title: Loading Priorities
summary:
  How a browser decides what to download first, and how hints, lazy loading, and
  care with third parties change that order.
type: concept
status: reviewed
tags: [performance, frontend, browser, http]
last-verified: 2026-12-30
aliases: [resource prioritization, resource hints]
terms:
  Fetch priority: "#the-browser-already-guesses"
  Preload: "#telling-it-early"
  Preconnect: "#telling-it-early"
  Early Hints: "#before-the-html-is-ready"
  Lazy loading (images): "#lazy-loading"
  Third-party script: "#other-peoples-scripts"
requires:
  - ./core-web-vitals.md
---

# Loading Priorities

## TL;DR

- A page's files share one limited connection, so the browser ranks them. Most
  hints change that ranking or the moment a file is discovered. They do not make
  the bytes travel faster.
- A common problem is _late discovery_. The browser cannot request an image that
  only a stylesheet or a script names until it reads that file.
- Fix discovery first, ideally with a plain `<img>` in the HTML. Then use
  `preload` for what stays hidden and `fetchpriority` to reorder what is known.
- Lazy-load what is off screen. Never lazy-load the main image.
- Every hint takes bandwidth from something else, and third-party scripts
  compete for it too. So measure before and after each change.

## Why it matters

A shop page has a stylesheet, its own script, other companies' scripts, a large
product photo, and more photos further down. On a slow phone network they cannot
all arrive at once. If the product photo waits, the user looks at an empty box.
[Largest Contentful Paint](./core-web-vitals.md#loading), the time until the
largest item on screen appears, then gets worse.

The browser ranks these files by itself, and it does well with what it can see.
It does badly when it learns about a file late, or cannot tell which of five
images matters. Sites also make it worse. The 2025 Web Almanac, a yearly study
of millions of pages, found that about 16% to 17% of pages lazy-load their
largest image[^perf].

## How it works

Downloads queue for the same link, which is the network path between the browser
and the server. Each file also costs
[round trips](../../system-design/core-concepts/networking-essentials.md#counting-round-trips)
before its first byte arrives. So the finish time of a file depends on when the
browser asked for it and on what else was flowing.

### The browser already guesses

The browser gives each request a _fetch priority_, an internal rank that says
how urgently it wants the file. The rank comes from the type of file and from
where the document mentions it. Chromium, the engine of Chrome and Edge,
documents its choices[^fp]:

| Resource                          | Chromium starts it at            |
| --------------------------------- | -------------------------------- |
| The HTML document                 | Highest                          |
| Stylesheet in the `<head>`        | Highest                          |
| Font that a stylesheet asks for   | Highest                          |
| Preloaded font                    | High                             |
| Ordinary script, early in page    | High                             |
| Ordinary script, after the images | Medium                           |
| `async` or `defer` script         | Low                              |
| `fetch()` call                    | High                             |
| Image                             | Low, then High if seen on screen |
| Prefetch for a later page         | Lowest                           |

How `async` and `defer` change when a script _runs_ belongs to
[From HTML to Pixels](../browser/html-to-pixels.md#async-defer-and-modules).

Images show the weak spot. The browser does not know an image is on screen until
it has done _layout_, the step that computes where everything goes. Only then
does Chromium raise it to High. Since version 117 it also starts the first five
large images at Medium, which narrows the gap without closing it[^fp]. Early in
a load, Chromium also holds back most low-ranked requests. It lets only one or
two through at a time, so that stylesheets and scripts get the link[^fp].

Other engines rank differently. As of December 2026, the source code of WebKit,
Safari's engine, starts stylesheets and ordinary scripts at High. Fonts and
`async` scripts start at Medium, and images at Low[^webkit]. Gecko, Firefox's
engine, also starts images at a reduced priority[^gecko].

You can nudge the guess with the `fetchpriority` attribute, which takes `high`,
`low`, or `auto`. Chromium has supported it since version 102, Firefox since
132, and Safari since 17.2[^fp]. You can put it on `<img>`, `<script>`, and
`<link>`.

It is a hint, so the browser may weigh it against its own rules[^fp]. In WebKit,
`high` moves a request one step up and `low` one step down[^webkit]. For data,
`fetch(url, { priority: "low" })` marks a background call so that it yields to
the calls a user is waiting for[^fp].

The server hears about the ranking too. In
[HTTP/2 and HTTP/3](../../system-design/core-concepts/networking-essentials.md#http11-http2-and-http3),
a client can send an _urgency_ from 0 to 7. A lower number is more urgent, and 3
is the default. An _incremental_ flag says that a partial response is already
useful. Both travel in a `Priority` header, and a later `PRIORITY_UPDATE` frame
can change them[^rfc9218]. The server takes them as input to its own scheduling
and is not bound by them[^rfc9218]. So two servers can deliver the same page in
a different order.

### Telling it early

Browsers run a
[preload scanner](../browser/html-to-pixels.md#async-defer-and-modules) that
reads ahead in the HTML and requests files before the main parser reaches them.
It only sees what the HTML names. Two common cases hide a file from it:

- A CSS `background-image`. The browser learns the URL when the stylesheet has
  arrived and a matching element needs it.
- An image or module that a script adds. The browser learns the URL when the
  script has downloaded and run.

Each hidden file makes a
[chain of requests](../components-and-state/server-state.md#waterfalls), where
one must finish before the next starts. The best fix is to remove the chain: put
an `<img>` with a `src` in the HTML. When you cannot, _preload_ tells the
browser to fetch a named file now, for this page:

```html
<link rel="preload" href="/hero.avif" as="image" fetchpriority="high" />
<link rel="preload" href="/body.woff2" as="font" crossorigin />
```

Three details matter:

- `as` says what the file is, so that the browser picks the right priority and
  can reuse the download. It is required. The standard treats a missing or
  unknown value as an error, and Chromium then fetches nothing and logs a
  warning[^as]. A valid but wrong value, such as `fetch` for a script, can
  download the file twice, because the later request does not match[^as].
- `crossorigin` must match how the file will be requested later. Fonts are
  fetched with
  [CORS](../../system-design/security/cross-origin-requests.md#cors), the
  browser's rules for reading across origins. A font preload without
  `crossorigin` downloads the font twice[^preload]. This also holds for a font
  on your own origin, so always write the attribute for fonts[^cors].
- A preload does not raise the rank by itself. A preloaded image is still Low in
  Chromium, so the main image needs `fetchpriority="high"` as well[^fp].

A preload that no element uses is pure waste. Chrome prints a console warning
about three seconds after the page's load event when that happens[^preload].

_Preconnect_ works one level lower. It asks the browser to open a connection to
another origin (DNS, TCP, and TLS) before any file is requested from it[^pre].
You write it as `<link rel="preconnect" href="https://cdn.example.com">`.

Use it when you know the host but not yet the URL. It does nothing for your own
origin, which is already connected. For fonts from another host it needs
`crossorigin`, or the browser only does the DNS lookup[^pre]. The browser closes
a connection that nothing uses within 10 seconds, and each one costs certificate
bytes and setup work. So keep it to the few hosts that serve something
critical[^pre].

_Prefetch_ is about the next page. `<link rel="prefetch">` fetches a file at
very low priority and keeps it in the
[HTTP cache](../../system-design/networking-and-security/cdn.md#http-caching-at-the-edge),
so headers such as `no-store` defeat it. Because browsers split that cache by
site, it does not help a link to a different site. It is also not Baseline, the
label for features that work in all major browsers[^prefetch].

For whole documents, MDN recommends the Speculation Rules API where it
exists[^prefetch]. It is a JSON block that lists URLs to fetch ahead. It started
mainly in Chromium[^perf], and Safari added its `prefetch` action in version
27.3, in December 2026. Firefox does not ship it yet[^safari]. Only prefetch
addresses that are safe to request without a click, so never a "sign out" link.
A single-page app does its own version, called
[route prefetching](../components-and-state/client-side-routing.md#loading-before-you-leave).

To choose among the three, ask what you know and which page needs it. Use
preload when this page needs a file whose URL you know but the HTML hides. If
you know only the host, use preconnect. If the file is for the next page, use
prefetch.

The figure below is a toy model of one connection. The server always sends the
highest-ranked file that has been requested, and files of equal rank share the
link. Real engines and servers have more rules, but the two forces are the same.

```figure
name: load-waterfall
alt:
  Six files on one slow connection, drawn as bars on a time axis. Controls change
  how the main image is found, whether the script is deferred, and which hints
  apply, and the figure shows when each file arrives.
hero: img
script: defer
guide:
  - "**A thin dashed line** is the wait for a file's first bytes. **A gap between
    two bars** is a pause while a higher-ranked file has the link."
  - "**A full-height bar** is a file that has the link to itself. **A half-height
    bar** shares the link with others."
  - "**The dotted vertical line** is the first layout. It comes 0.3 seconds after
    the stylesheet, and also waits for app.js unless that is deferred."
  - "**The hero paints** when both the layout and its bytes are there."
  - "The sizes, a link of 1.6 Mbit/s, and a 200 ms round trip are inputs of the
    model, not measurements."
  - "Try it: pick **CSS background**, then tick preload, then fetchpriority.
    Then untick **defer app.js**, and tick and untick fetchpriority again. Now
    the same hint makes the paint later."
```

_Figure: A hint moves time from one file to another. It helps the page only when
the file that gains is the one the screen is waiting for._

With the CSS background and a deferred script, the hero paints at 1.35 s,
because its request leaves only at the layout, at 0.65 s. Preload moves the
paint to 1.09 s. The request now leaves at the start, but the hero is a Low file
and shares the link with four others until the layout. With
`fetchpriority="high"` it has the link to itself as soon as `app.css` is done,
and it paints at 0.85 s.

### Before the HTML is ready

A server may need hundreds of milliseconds to query a database before it can
send any HTML, and the connection sits idle meanwhile. _Early Hints_ fills that
gap. The server first sends a small interim response with status `103`, listing
what the page will need, and sends the real response later[^eh].

```mermaid
sequenceDiagram
    accTitle: A page load with Early Hints
    accDescr: The server answers with a 103 response that names a stylesheet, the browser fetches it while the server builds the page, and the 200 response follows.
    participant B as Browser
    participant S as Server
    B->>S: GET /product
    S-->>B: 103 with Link preload app.css
    B->>S: GET /app.css
    Note over S: builds the page
    S-->>B: app.css
    S-->>B: 200 with the HTML
```

_Figure: The stylesheet can arrive while the server is still working._

Put givens on the arrows, on a connection that is already open. A round trip
takes 200 ms, building the page 400 ms, and transferring `app.css` 150 ms.
Without the `103`, the HTML starts to arrive at 600 ms. The stylesheet's first
byte follows at 800, and its last at 950. With it, the hint arrives at 200 ms,
and the stylesheet is complete at 550 ms. When the HTML begins at 600 ms, the
browser already has its styles.

The hints travel in `Link` headers. As of December 2026, support differs by
hint[^eh]:

| Early Hint   | Chrome    | Firefox   | Safari        |
| ------------ | --------- | --------- | ------------- |
| `preconnect` | since 103 | since 120 | since 17      |
| `preload`    | since 103 | since 123 | not supported |

It works only for page navigations, and most browsers accept it only over HTTP/2
or HTTP/3. A preloaded file waits in the HTTP cache, so a file that cannot be
cached downloads twice[^eh]. The server guesses before it builds the page, so
hint files that rarely change.

On the server side, Node, NGINX, H2O, and Apache with `mod_http2` can send a
`103`, and several [CDNs](../../system-design/networking-and-security/cdn.md)
can do it for you[^eh]. Adoption is small, at roughly 4% of pages in
2025[^perf].

### Lazy loading

A long page may hold dozens of images that most visitors never scroll to. _Lazy
loading_ tells the browser to wait until an image comes near the screen. It is a
single attribute, part of the web standards since 2019[^lazy]:

```html
<img src="/review.jpg" loading="lazy" width="400" height="300" alt="On foot" />
```

The `width` and `height` reserve the space, so the page does not jump when the
image arrives (see [Images and Fonts](./images-and-fonts.md)).

The mistake is to put the same attribute on every image, including the large one
at the top, often called the _hero_ image. The browser must then finish layout
to learn that the image is visible before it asks for it.

A web.dev study measured this with a lab A/B test on a demo WordPress
site[^lazy]. With WordPress's default of the time, which lazy-loaded even images
at the top, listing pages had a median LCP of 2,029 ms on desktop. With lazy
loading off they had 1,759 ms, but the page downloaded twice as many image
bytes. A third version loaded the top images eagerly and the rest lazily. It
reached 1,749 ms with the smaller download. Single article pages showed no clear
difference, so the size of the effect depends on the page.

So load images in the first screen normally, give the hero
`fetchpriority="high"`, and lazy-load the rest. Watch shared image components
that set `loading="lazy"` by default, because the hero inherits it.

### Other people's scripts

A _third-party script_ is code that your page loads from a different site, such
as analytics, ads, or a chat box. The 2025 Web Almanac found at least one third
party on 90% or more of pages. The median page made 83 third-party requests on
desktop and 79 on mobile[^tp].

A _tag manager_ is a third-party script that loads other scripts, which people
configure in a web console instead of in your code. The domain
`googletagmanager.com` also serves the tag that Google Analytics and Google Ads
use[^gtag]. It appeared on 56% of desktop pages and 54% of mobile pages. Across
all third parties, the median chain of "this one loaded that one" was 3
deep[^tp]. The risk is that weight arrives with no code review.

These scripts cost bandwidth like any file, and they also run on the
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
where they delay clicks. Work down this list:

1. Remove what nobody can name a use for.
2. Load the rest with `async` or `defer`, after what the screen needs.
3. Replace heavy widgets with a _facade_, a light stand-in that looks like the
   widget and loads the real one when the user asks for it[^facade].

Make the stand-in a real `<button>` with a text label. After the swap, move
focus to the widget, so that keyboard and screen reader users can follow. A
facade has costs. A chat bubble cannot show unread messages before the real
widget loads, and a video may not start playing by itself[^facade].

Some widgets can live in an `<iframe>`, a page inside your page. Its `sandbox`
attribute removes powers, such as running scripts or submitting forms, until you
grant them back one by one[^sandbox].

Sandboxing is a security boundary, and it does not make the download any
smaller. Do not combine `allow-scripts` with `allow-same-origin` for content
from your own origin, because the framed page can then remove the
sandbox[^sandbox].

### Hints that hurt

Bandwidth is fixed, so a promotion for one file is a demotion for the rest. Many
`high` marks leave the order as it was, or worse. A stale or one-sized preload
keeps fetching an image that the page, or a phone's screen, no longer shows.
Tomás preloads a 100 KB campaign photo in spring. In autumn the photo changes,
and the preload line stays. Each visitor without the old file in the cache now
spends half a second of a 1.6 Mbit/s link on it. Nobody sees that picture, and
the page looks correct.

A preload that does not match the later request downloads the file twice, and
only the network panel shows it[^preload].

So treat a hint as a change that needs proof. Note the LCP element and when the
browser requests it, then change one hint. Compare several lab runs on a slowed
network. After release, check [field data](./core-web-vitals.md#lab-and-field)
from real users, and delete the hint if nothing improved.

## Trade-offs

| Tool            | What it buys                      | What it costs                           | Reach for it when                        |
| --------------- | --------------------------------- | --------------------------------------- | ---------------------------------------- |
| Markup in HTML  | Early discovery, no extra tag     | May need a server that renders it       | Always, if you can                       |
| `preload`       | Early discovery of a hidden file  | Competes with everything, can go stale  | A font or CSS image the screen needs     |
| `fetchpriority` | A better place in the queue       | Something else waits longer             | One clear hero, or a clear laggard       |
| `preconnect`    | Connection setup done early       | Wasted work if unused                   | A critical host with an unknown URL      |
| `prefetch`      | A faster next page                | Bytes the user may never use            | The next page is very likely             |
| Early Hints     | Use of the server's thinking time | Server or CDN setup, guesses can be old | Slow HTML and stable critical files      |
| Lazy loading    | Fewer bytes at first              | A visible wait when scrolling fast      | Images and frames below the first screen |

The alternative to all of these is to send less, which needs no upkeep when the
page changes.
[Server rendering](../rendering-and-architecture/where-to-render.md) also helps,
because it can put the hero's URL in the first HTML.

## Worked example

**The situation.** A product page shows its main photo as a CSS background, and
`app.js` sits in the `<head>` without `defer`. Users on slow phones wait too
long for the photo. The givens of the exercise are the same as in the figure:

- Files: `app.css` 30 KB, `app.js` 160 KB, `tag.js` 60 KB (a third party,
  `async`), the photo 100 KB, and two lower photos of 120 KB each.
- Network: 1.6 Mbit/s and a 200 ms round trip.
- The browser needs 0.3 s of its own work before the first layout.

All times below come from the model in
`scripts/experiments/loading-priorities.ts`.

**Step 1: find out why it is late.** Only the CSS names the photo, so the
browser requests it at layout, after `app.css` and `app.js`. It paints at 2.15
s.

**Step 2: make it discoverable.** An `<img>` in the HTML is requested at once.
The paint moves to 1.88 s. The gain is smaller than hoped, because the image
starts at Low and waits behind the script.

**Step 3: try the obvious boost.** With `fetchpriority="high"`, the photo's
bytes arrive at 1.35 s instead of 1.88 s. The paint still gets worse, at 1.95 s.
The photo now takes half the link from `app.js`, and no paint happens until that
script has arrived.

**Step 4: remove the blocker.** With `defer` on `app.js`, layout waits only for
the stylesheet. The plain image paints at 1.09 s. Now add `fetchpriority="high"`
again and it paints at 0.85 s.

**Step 5: check what paid for it.** `app.js` now arrives at 3.15 s instead of
1.15 s, because as a Low file it shares the link with everything else. Buttons
that need it stay dead for longer. Lazy-loading the two lower photos brings the
script back to 1.95 s and keeps the paint at 0.85 s.

```chart
type: bar
title: Photo paint and script arrival, change by change
subtitle: Toy model, 1.6 Mbit/s and 200 ms round trip
unit: "s"
labels:
  - CSS background, blocking
  - "<img>, blocking"
  - Add fetchpriority, blocking
  - "<img>, defer, no boost"
  - Defer and fetchpriority
  - Plus lazy lower photos
series:
  - name: Photo paints
    values: [2.15, 1.88, 1.95, 1.09, 0.85, 0.85]
  - name: app.js arrives
    values: [1.15, 1.15, 1.65, 3.15, 3.15, 1.95]
source: Simulation, `scripts/experiments/loading-priorities.ts`.
```

_Figure: The largest gain came from removing what blocked layout. The same boost
makes the paint later before that change, and earlier after it._

**What the hints did not solve.** The page still sends 590 KB, so the photos
need [smaller formats and sizes](./images-and-fonts.md). If `app.js` must be
early,
[splitting it](./bundling-and-code-splitting.md#splitting-by-route-and-by-need)
is the next step.

**The result.** An `<img>`, a deferred script, one `fetchpriority`, and lazy
lower photos take the paint from 2.15 s to 0.85 s. The price is a script that
arrives 0.8 s later.

## In an interview

**Bring it up when** the question is about slow page loads, a poor LCP, or a
page full of marketing scripts.

**Say it in one breath:** "First I look at when the browser discovers the
important file, then at what it competes with. I put the hero in the HTML, mark
it high priority, lazy-load what is off screen, and check field data after each
change."

**Then name the cost.** Priority is relative, so a boost delays something else,
and a preload is a promise that somebody has to keep up to date.

**Expect these follow-ups:** how `preload`, `preconnect`, and `prefetch` differ,
why a preload made a page slower, and what you agree with a team that wants five
more tags.

## Self-check

<details>
<summary>An image is preloaded, yet it still arrives late. Why might that be?</summary>

A preload fixes discovery, not rank. A preloaded image is still low priority in
Chromium, so it can wait behind or share with other files. Add
`fetchpriority="high"`, and check that the preload matches the later request.

</details>

<details>
<summary>Why can <code>fetchpriority="high"</code> on the hero make LCP worse?</summary>

It takes bandwidth from other files. If one of them, such as a blocking script,
must arrive before the first layout, the paint waits for it. The image arrives
sooner and still appears later.

</details>

<details>
<summary>When is Early Hints useless?</summary>

When the server can send the final response at once, when the hinted files
cannot be cached, or for a `preload` hint in Safari. It also does nothing for
requests that are not page navigations.

</details>

## Related

- [Core Web Vitals](./core-web-vitals.md) — the metrics that tell you whether a
  hint helped.
- [From HTML to Pixels](../browser/html-to-pixels.md) — what blocks the first
  paint, and how `async` and `defer` work.
- [Images and Fonts](./images-and-fonts.md) — make the files in the queue
  smaller.
- [Networking Essentials](../../system-design/core-concepts/networking-essentials.md)
  — round trips and the HTTP versions under every download.
- [Client-Side Routing](../components-and-state/client-side-routing.md) —
  prefetching the next view inside a single-page app.

## Sources

[^fp]:
    Addy Osmani, Leena Sohoni, Patrick Meenan, Barry Pollard. "Optimize resource
    loading with the Fetch Priority API." web.dev. Accessed December 2026.
    <https://web.dev/articles/fetch-priority>

[^webkit]:
    WebKit. "DefaultResourceLoadPriority.cpp", its header with the value for
    `async` scripts, and "CachedResource.cpp", source code, main branch.
    Accessed December 2026.
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/loader/DefaultResourceLoadPriority.cpp>,
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/loader/DefaultResourceLoadPriority.h>,
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/loader/cache/CachedResource.cpp>

[^gecko]:
    Mozilla. "imgLoader.cpp", Firefox source code, main branch. Accessed
    December 2026.
    <https://github.com/mozilla-firefox/firefox/blob/main/image/imgLoader.cpp>

[^rfc9218]:
    K. Oku, L. Pardue. "Extensible Prioritization Scheme for HTTP." RFC 9218,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9218>

[^preload]:
    Houssein Djirdeh, Jeremy Wagner, Milica Mihajlija. "Preload critical assets
    to improve loading speed." web.dev, 2018.
    <https://web.dev/articles/preload-critical-assets>

[^as]:
    WHATWG. "HTML Standard", the `as` attribute of `link`, and the preload key
    that a later request has to match.
    <https://html.spec.whatwg.org/multipage/semantics.html#attr-link-as>,
    <https://html.spec.whatwg.org/multipage/links.html#preload-key>. Chromium,
    "preload_helper.cc", source code, main branch. Accessed December 2026.
    <https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/loader/preload_helper.cc>

[^cors]:
    MDN contributors. "rel="preload" HTML attribute value", section
    "CORS-enabled fetches". MDN Web Docs. Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/preload>

[^pre]:
    Jeremy Wagner, Milica Mihajlija. "Establish network connections early to
    improve perceived page speed." web.dev, 2019.
    <https://web.dev/articles/preconnect-and-dns-prefetch>

[^prefetch]:
    MDN contributors. "rel="prefetch" HTML attribute value." MDN Web Docs, 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/prefetch>

[^safari]:
    Apple. "Safari 27.3 Release Notes." 2026.
    <https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes>.
    Web Platform Status, "Speculation rules", accessed December 2026.
    <https://webstatus.dev/features/speculation-rules>

[^eh]:
    Kenji Baheux, Barry Pollard. "Faster page loads using server think-time with
    Early Hints." Chrome for Developers, updated 2026.
    <https://developer.chrome.com/docs/web-platform/early-hints>

[^lazy]:
    Felix Arntz, Rick Viscomi. "The performance effects of too much lazy
    loading." web.dev, 2022. <https://web.dev/articles/lcp-lazy-loading>

[^perf]:
    HTTP Archive. "Performance." Web Almanac 2025.
    <https://almanac.httparchive.org/en/2025/performance>

[^tp]:
    Muhammad Jazlan, Muhammad Abu Bakar Aziz. "Third Parties." Web Almanac 2025,
    HTTP Archive, 2026, including the data behind Figure 3.6.
    <https://almanac.httparchive.org/en/2025/third-parties>

[^gtag]:
    Google. "Set up the Google tag with gtag.js." Google for Developers, 2026.
    <https://developers.google.com/tag-platform/gtagjs>

[^facade]:
    Chrome for Developers. "Lazy load third-party resources with facades." 2020.
    <https://developer.chrome.com/docs/lighthouse/performance/third-party-facades>

[^sandbox]:
    MDN contributors. "&lt;iframe&gt;: The Inline Frame element." MDN Web Docs.
    Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe>
