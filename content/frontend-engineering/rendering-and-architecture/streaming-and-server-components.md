---
title: Streaming and Server Components
summary:
  Send a page in pieces as its data arrives, and keep components that only read
  data on the server, so a slow query no longer holds back everything else.
type: concept
status: reviewed
tags: [frontend, performance, http, security]
last-verified: 2026-12-30
aliases: [streaming server-side rendering, React Server Components]
terms:
  Streaming SSR: "#sending-html-in-pieces"
  Suspense boundary: "#sending-html-in-pieces"
  Out-of-order streaming: "#out-of-order"
  Server component: "#components-that-stay-on-the-server"
  Client component: "#components-that-stay-on-the-server"
  Serialization boundary: "#crossing-the-line"
  Server function: "#calling-the-server-from-a-component"
requires:
  - ./hydration-and-islands.md
---

# Streaming and Server Components

## TL;DR

- A server that waits for all its data before it sends HTML is as slow as its
  slowest query. _Streaming_ sends the finished parts first and the rest later,
  in the same response.
- You mark the slow parts with _boundaries_. Each boundary shows a placeholder
  until its content arrives, so more boundaries also mean more changes on
  screen.
- The status line and headers leave with the first bytes. Decide `404`, redirect
  and cookies before that.
- A _server component_ runs only on the server and sends its result, not its
  code. A _client component_ also runs in the browser, and everything passed to
  it is visible there.
- A _server function_ is a public HTTP endpoint that looks like a function call.
  Check identity, permission and input inside it, and keep the framework
  patched.

## Why it matters

_Server-side rendering_ means that the server builds the HTML of a page before
it sends it ([Where to Render](./where-to-render.md)). The simple way is to
fetch all the data, build the whole page, and send it. That is fine while every
query is fast.

Now say a product page needs a price that takes 90 ms and recommendations that
take 1,500 ms. These numbers are givens of the example. The user looks at a
blank tab for 1,500 ms, although the title and the price were ready long before.
One slow and unimportant part has set the speed of the whole page.

The second problem is code. A component that formats a description may import a
large library, and the browser then
[downloads it](../web-performance/bundling-and-code-splitting.md#the-cost-after-download)
to produce text that the server already produced. Streaming addresses the first
problem, and server components address the second. You can use either one alone.

## How it works

### One slow part holds the page

A server renders a page from a tree of _components_, which are functions that
take data and return a piece of the interface. If a component needs data, the
render waits for it. With one response built in one go, the wait of any
component is the wait of all of them.

A script in the browser could fetch the slow part instead, but that request
starts only after the page arrives. Streaming starts the query during the first
request, and delivers the result on the connection that is already open.

### Sending HTML in pieces

HTTP can send a response body in chunks of unknown total length, and a browser
renders HTML as it arrives. The transport, and the proxies that silently undo
it, are covered in
[Buffering vs Streaming](../../system-design/networking-and-security/buffering-vs-streaming.md#where-buffering-hides).

_Streaming server-side rendering_, or _streaming SSR_, uses this for a page. You
split the tree into two kinds of parts:

- The _shell_ is everything that must be there in the first piece, such as the
  layout, the navigation and the title.
- A _boundary_ wraps a part that may come later, and names a _fallback_, the
  placeholder to show until then. React calls it a _Suspense boundary_.

In React, the shell is everything outside all `<Suspense>` boundaries. The
server sends the shell with each fallback in place, and sends a boundary's HTML
when its data resolves[^react-stream]. A boundary waits only for data sources
that are built to signal it. Data that a component fetches later in the browser
does not count[^react-stream].

```mermaid
sequenceDiagram
    accTitle: A streamed page with two holes
    accDescr: The server sends the shell with two placeholders at once, then sends the price and later the reviews in the same response as each query finishes.
    participant B as Browser
    participant S as Server
    participant D as Data
    B->>S: GET /products/17
    S->>D: price query, reviews query
    S-->>B: 200, shell with two placeholders
    Note over B: title visible
    D-->>S: price
    S-->>B: price HTML and a swap script
    D-->>S: reviews
    S-->>B: reviews HTML and a swap script
    S-->>B: end of response
```

_Figure: There is one request and one response. The holes fill in the order the
data arrives._

Look at the first message to the browser. The server says `200` while both
queries are still running, so nothing they find can change that status.

Streaming shows content before the page can respond to clicks. Attaching
behavior to that HTML is [hydration](./hydration-and-islands.md), a separate
step with its own cost. The streamed HTML appears without waiting for the
application's scripts[^react-stream].

### Out of order

The server cannot go back and edit bytes that it has sent. If the price sits
above the reviews in the page but its query is slower, there are two choices.
Say the price takes 900 ms and the reviews take 200 ms. The server can send
everything in page order, and then the finished reviews wait 700 ms for the
price. Or it can send each part as soon as it is ready and tell the browser
where it belongs. The second choice is _out-of-order streaming_.

The classic way uses a few lines of script. The late content arrives hidden, and
a script moves it over the placeholder. React does this with an inline
`<script>`[^react-stream]. The version below hides the content in a
`<template>`, which the browser parses but does not show:

```ts
function page(reviews: Promise<string>): ReadableStream<Uint8Array> {
  return new ReadableStream<string>({
    async start(out) {
      out.enqueue(`<!doctype html><title>Kettle</title><h1>Kettle</h1>
        <div id="hole">Loading reviews…</div>`);
      // The status is already sent, so a failure becomes content.
      const html = await reviews.catch(() => "<p>Reviews unavailable.</p>");
      out.enqueue(`<template id="late">${html}</template><script>
        document.getElementById("hole")
          .replaceWith(document.getElementById("late").content);
      </script>`);
      out.close();
    },
  }).pipeThrough(new TextEncoderStream());
}
```

The `reviews` string must already be
[escaped](../../system-design/security/injection-attacks.md#escaping-depends-on-the-place),
since it goes into the page as markup. The swap needs JavaScript, and a strict
[Content Security Policy](../../system-design/security/injection-attacks.md#a-second-line-of-defense)
blocks inline scripts unless each carries a _nonce_, a one-time token from the
policy. React accepts one as an option[^react-stream]. A screen reader may not
announce content that appears this way. If the user must know that it arrived,
announce it in a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced).
That is an element that stays on the page and reads out its changes.

HTML can also place late content without any script. _Declarative shadow DOM_
lets a page describe a private subtree for an element, with _slots_ where the
element's children appear. The parser creates that subtree as soon as it reads
the `<template shadowrootmode>` tag[^mdn-template]. A child that arrives at the
end of the response still shows up in its slot, and until then the slot shows
its default content:

```html
<product-page>
  <template shadowrootmode="open">
    <h1>Kettle</h1>
    <slot name="price"><p>Loading price…</p></slot>
    <slot name="reviews"><p>Loading reviews…</p></slot>
  </template>
  <!-- later, in whatever order they are ready -->
  <section slot="reviews">4.6 out of 5</section>
  <p slot="price">€39</p>
</product-page>
```

A newer feature patches a marked place in the page. A marker such as
`<?start name="reviews">…<?end>` holds the placeholder, and a later
`<template for="reviews">` replaces it[^mdn-template]. As of December 2026, the
status differs by feature:[^bcd]

| Feature                     | Chrome | Firefox | Safari |
| --------------------------- | ------ | ------- | ------ |
| `<template shadowrootmode>` | 111    | 123     | 16.4   |
| `<template for>`            | 150    | No      | No     |

So `<template for>` needs a fallback for now.

A third design uses a second request. Astro's _server islands_ (`server:defer`)
put fallback content in the page, then a small script fetches each island's HTML
from its own route[^astro]. The page itself can then be cached, and a slow
island does not delay the others. The island's arguments travel encrypted in the
URL of a `GET`, so its response can be cached too. A URL over 2,048 bytes turns
the request into a `POST`, which browsers do not cache[^astro]. The price is one
more request for each island, and it needs JavaScript.

### The same idea in other frameworks

The shell and the late part exist outside React under other names.

In _SvelteKit_ 3, a server `load` function fetches a page's data. If it returns
a promise without awaiting it, the page renders without that value, which is
streamed when the promise resolves. An `{#await}` block in the template shows
the loading state until then[^sveltekit]. The documentation states two limits.
Streamed data appears only when JavaScript is enabled. A streamed promise also
cannot set headers or redirect, because the response has already
started[^sveltekit].

In _Solid_ 2.0, `renderToStream` sends the synchronous shell first. It then
sends each asynchronous part when its `<Loading>` boundary settles[^solid].
Whatever the names, ask what is in the shell and what the placeholder looks
like. Then ask what the server decides before the first byte.

### Components that stay on the server

A _server component_ runs only on the server. It can read a database or a secret
directly, and its code and libraries are never downloaded by the browser. It has
no state and no event handlers. A _client component_ is one that needs those, or
a browser API[^next-rsc]. React Server Components, the best-known design, marks
the line with `'use client'` at the top of a file. That file, and everything it
imports, becomes client code[^use-client].

The name misleads in one way. On the first load, the server also runs client
components to produce HTML[^next-rsc]. "Client" means that the code is _also_
sent to the browser. So server-side rendering and server components answer
different questions: where the first HTML is made, and whether a component's
code reaches the browser at all.

A server component does not send only HTML. It sends a description of the
rendered tree, which Next.js calls the _RSC payload_. It holds the output of the
server components, placeholders for client components with the files to load,
and the data passed to them[^next-rsc]. For the kettle page, that is the heading
and the description as finished output. Where the "add to cart" button goes, it
names the button's file and passes product ID 17.

The description exists for updates. On a later navigation, the browser asks only
for a new one, and React updates the tree in place[^next-stream]. So a client
component that stays on screen can keep its state, such as an open menu. The
cost is that the first load carries the content twice, as HTML and as a
description written into the page[^next-rsc].

### Crossing the line

The place where a server component passes data to a client component is the
_serialization boundary_. The data leaves one machine for another, so it must be
turned into bytes. React can send these[^use-client]:

- Primitive values such as strings, numbers, booleans, `bigint`, `null` and
  `undefined`.
- Arrays, plain objects, `Map`, `Set`, `Date` and typed arrays.
- Rendered elements, promises and server functions.

It cannot send ordinary functions, classes, or instances of your own
classes[^use-client]. A click handler therefore has to live in the client
component.

Treat every value that crosses as published. It is written into the page or sent
on navigation[^next-rsc], so the user can read it even if the screen never shows
it. The kettle's database row holds its name, its price of €39, and the €21 that
the shop paid for it. If you pass the whole row, anyone who opens the page
source can read the €21. So pass only the fields that the component draws, here
the name and the price.

### Calling the server from a component

A _server function_ is a function that runs on the server and that client code
can call. In React it carries `'use server'`. The call becomes a network request
with the arguments serialized, and the return value travels back[^use-server].

The call looks local, which hides the fact that it is an HTTP endpoint. Anyone
can send that request with any arguments, with or without your button. The
arguments are fully controlled by the client, so the function has to check them
and check that this user may do this action[^use-server]. TypeScript types do
not help, because they are gone at run time.

```ts
"use server";

export async function renameList(listId: unknown, name: unknown) {
  const user = await requireUser(); // who is calling
  if (typeof listId !== "string" || typeof name !== "string") return;
  if (name.length < 1 || name.length > 80) return; // what they sent
  const list = await db.lists.find(listId);
  if (list?.ownerId !== user.id) return; // may they touch this one
  await db.lists.rename(listId, name);
}
```

Ivan is signed in, and he sends the request with the ID of Nina's list in place
of his own. He is a real user and the name is valid, so only the last check
stops him from renaming her list. Skipping it is
[broken object level authorization](../../system-design/networking-and-security/authentication-and-authorization.md#where-to-enforce).
If your sessions use cookies, also ask how your framework blocks
[cross-site request forgery](../../system-design/security/cross-origin-requests.md#cross-site-request-forgery).
React intends server functions for changes, not for reading data[^use-server]. A
form that uses one can be submitted before the scripts load[^use-server].

> [!WARNING]
> The code that decodes these requests runs before yours, so your checks cannot
> protect it. In December 2025, CVE-2025-55182, rated 10.0 out of 10, let an
> unauthenticated request run code on the server through that decoder. Apps with
> server components could be exposed even without server functions of their own.
> It affected versions 19.0, 19.1.0, 19.1.1 and 19.2.0[^react2shell].
>
> A second critical remote code execution flaw, CVE-2026-126187, followed on 14
> October 2026. React says it needs an extremely rare case, in which a response
> carries several typed arrays and a value that an attacker controls. It affects
> 19.0.0 to 19.0.8, 19.1.0 to 19.1.9, 19.2.0 to 19.2.8 and 19.3.0. The fixed
> versions are 19.0.9, 19.1.10, 19.2.9 and 19.3.1[^ghsa-rce]. An upgrade made
> for the 2025 flaw is therefore not enough.

React also published advisories for several denial of service flaws and a source
code exposure, between December 2025 and October 2026[^ghsa-list]. The affected
packages are React's `react-server-dom-*`. Frameworks such as Next.js bring them
in for you, so a search of your own imports proves nothing. Upgrade the
framework to the patched release that its maintainers name[^react2shell].

### Errors after the first byte

The status code and headers are sent before the body. Once streaming starts,
they cannot change[^react-stream][^next-stream]. That has four consequences.

- **Failure in the shell.** Nothing is sent yet, so the server can answer `500`
  with an error page[^react-stream].
- **Failure inside a boundary.** The response stays `200`. React leaves the
  fallback, then tries to render that part again in the browser, and shows the
  nearest error boundary if that fails too[^react-stream].
- **Not found.** If a late part discovers that the product does not exist, the
  status is already `200`. Next.js then adds a `noindex` tag, so that search
  engines skip the page[^next-stream].
- **Redirect.** A redirect can no longer be a `3xx` response. Next.js performs
  it in the browser instead[^next-stream].

So the checks that decide the status belong before the first byte: does the
thing exist, and may this user see it. A framework may send that byte earlier
than your code suggests. With Cache Components, Next.js sends a prebuilt shell
with `200` while the request-time check is still running. A real `404` then has
to be decided in its _Proxy_, which runs before rendering[^next-stream].

A crawler or a static export can also be given the finished page. React offers
`allReady` for that, at the cost of all progressive display[^react-stream].

## Trade-offs

**Where to put boundaries** is the main design decision. The figure lets you try
it.

```figure
name: stream-boundaries
alt:
  Two pages side by side, one that waits for all data and one that streams. The
  reader sets the delay of a price, reviews and related products, chooses which
  ones share a boundary, and moves through time.
guide:
  - "**Each row of controls** is one data source: how long its query takes, and
    whether it sits in the shell, behind its own boundary, or behind the same
    boundary as the part above."
  - "**Time** is the moment after the request. **A dashed box** is a placeholder. **A solid box** is content. A box marked
    blank has not been sent at all."
  - "**Later changes** counts how many times the streamed page changes after its
    first paint."
  - "The model ignores render and network time."
  - "Try putting the slowest source in the shell, and watch the first paint
    jump. Then give every source its own boundary, and count the changes."
```

_Figure: Both pages finish at the same moment. Boundaries decide only what the
user sees before that._

The figure opens at 400 ms. The price took 200 ms in the shell, so the streamed
page shows the title and the price while the blocked page is blank. Now move the
related products, which take 2,000 ms, into the shell. The streamed page stays
blank until 2,000 ms too, so one misplaced part cancels the gain. Put them
behind the reviews' boundary instead, and the page changes once rather than
twice. But the reviews, ready at 800 ms, then wait until 2,000 ms.

Three rules follow from the figure:

- **Put in the shell what decides the status and what the user came for**, if it
  is fast. Everything in the shell delays the first paint.
- **Group parts that make sense only together**, such as a price and its
  currency switch. One boundary each makes the page jump several times.
- **Reserve the space.** A fallback that is smaller than its content pushes the
  page down when it is replaced, which is a
  [layout shift](../web-performance/core-web-vitals.md#staying-still)[^next-stream].

**Waterfalls move to the server.** A _waterfall_ is a chain of requests in which
each waits for the one before. Server components that fetch their own data can
create one without anyone noticing, because a child starts its query only when
its parent has finished. A round trip next to the database is far shorter than
one from a phone, but the waits still add up. Start independent queries
together, and await only where one needs the result of another.

**What each design costs:**

| Design                | Good at                             | Costs                                         |
| --------------------- | ----------------------------------- | --------------------------------------------- |
| Wait, then send       | Simple code, real status codes      | As slow as the slowest query                  |
| Streamed HTML         | Early paint, one request            | Status fixed early, proxies must not buffer   |
| Separate island fetch | Page stays cacheable                | Extra requests, needs JavaScript              |
| Server components     | Less browser code, data near the UI | A framework, two environments, attack surface |

If every query is fast, stay with the first row. Stream when one slow part holds
back the rest, and use islands when the page itself should come from a cache.
Choose server components for the code they keep out of the browser.

Buffering hides at more layers than the server. Next.js lists proxies, CDNs and
compression, and reports that Safari holds a response until 1,024 bytes have
arrived[^next-stream].

**Caching rules have changed under people's feet.** Next.js 15, in October 2024,
stopped caching by default `fetch` calls, `GET` route handlers (server
endpoints) and pages during client-side navigation[^next15]. Next.js 16, in
October 2025, added _Cache Components_. With it enabled, caching happens only
where you ask with `"use cache"`, and other dynamic code runs on each request.
Next.js 16.4, in October 2026, enabled it in new projects and says that it
becomes the default in Next.js 17[^next16]. Advice about "what Next.js caches"
is therefore wrong without a version number.

**Adoption is uneven.** The State of React 2025 survey found server components
and server functions slowly gaining use. It also ranked them the third and
fourth most disliked React features[^sor]. It is a voluntary survey, so read it
as the view of those who answered. A single-page application behind a login,
where search and first paint matter little, often has less to gain.

## Worked example

**The situation.** A shop's product page shows the product, its seller, its
reviews and related items. The queries take 90, 40, 600 and 1,500 ms. The seller
query needs the seller's ID from the product. These are givens of the exercise.
Render and network time are ignored, and the numbers below come from
`scripts/experiments/streaming-and-server-components.ts`. The goal is to show
the product fast and to answer `404` for a product that does not exist.

**Step 1 — Count the waterfall.** If each component awaits its own query in
turn, the page is ready after 90 + 40 + 600 + 1,500 = 2,230 ms.

**Step 2 — Start independent queries together.** Only the seller depends on the
product. The other two start at once, so the page is ready at the slowest one,
1,500 ms. No streaming is involved yet.

**Step 3 — Choose the shell.** The product decides whether the answer is `200`
or `404`, so the server awaits it before it sends anything. The seller arrives
40 ms later and belongs to the same block of the page. Keeping it in the shell
moves the first paint from 90 to 130 ms, and removes one change on screen.

**Step 4 — Place the boundaries.** Reviews and related items get one boundary
each. The page then changes twice after the first paint, at 600 and at 1,500 ms.
One shared boundary would change it once. It would also hide ready reviews for
900 ms. Give both fallbacks the height of their content.

**Step 5 — Draw the line for code.** The description, the seller and the reviews
only display data, so they are server components. The "add to cart" button and
the review filter need events, so they are client components. They receive the
product ID, the price and the review fields that they draw.

**Step 6 — Treat the button as an endpoint.** `addToCart` is a server function.
It reads the user from the session and checks the quantity against stock. It
takes the price from the database, never from the caller.

**The result.** The product is on screen at 130 ms instead of 1,500 ms. The page
still finishes at 1,500 ms, and a missing product still gets a real `404`.
Streaming did not make the related-items query faster. That one needs an index,
a cache or a smaller question.

## In an interview

**Bring it up when** a page depends on several data sources with different
speeds, or when the browser downloads much code only to display data.

**Say it in one breath:** "I'll render on the server and stream. The shell holds
what decides the status and what the user came for, and slow parts sit behind
boundaries with placeholders of the right size. Components that only display
data stay on the server."

**Then name the cost.** The status is fixed at the first byte, and every proxy
on the path must stream. Server functions are public endpoints that need checks
and patching.

**Expect these follow-ups:**

- How do you return a `404` or redirect from a streamed page?
- What is the difference between server-side rendering and server components?
- What stops a user from calling a server function with another user's ID?

## Self-check

<details>
<summary>Why does a query inside a boundary not let you answer 404?</summary>

The status line leaves with the shell, before the boundary's data is known. The
server can only change the content of the page. Await the existence check before
you send the shell.

</details>

<details>
<summary>A page has three queries of 100, 400 and 900 ms and no dependencies. When is it complete with and without streaming?</summary>

At 900 ms in both cases, if the queries run together. Streaming changes when the
first content appears, not when the last one does. Run one after another, they
would take 1,400 ms.

</details>

<details>
<summary>A colleague says a server function is safe because only your button calls it. What is wrong?</summary>

It is an HTTP endpoint, and anyone can send it a request with any arguments. It
has to authenticate the caller, validate each argument and check permission on
the object itself.

</details>

## Related

- [Hydration and Islands](./hydration-and-islands.md) — how streamed HTML starts
  to respond, and how little of it has to.
- [Where to Render](./where-to-render.md) — the choice between server, browser
  and build time that comes before streaming.
- [Buffering vs Streaming](../../system-design/networking-and-security/buffering-vs-streaming.md)
  — chunked transfer, truncated responses and the proxies that buffer.
- [Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md)
  — the checks that every server function needs.
- [Injection and Cross-Site Scripting](../../system-design/security/injection-attacks.md)
  — escaping streamed markup and limiting inline scripts.

## Sources

[^mdn-template]:
    MDN Web Docs. "`<template>`: The Content Template element" and "`<slot>`:
    The Web Component Slot element." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/template>,
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/slot>

[^bcd]:
    MDN. "browser-compat-data 8.1.14", entries `html.elements.template.for` and
    `shadowrootmode`, 2026.
    <https://unpkg.com/@mdn/browser-compat-data@8.1.14/data.json>

[^react-stream]:
    React. "renderToReadableStream." Accessed December 2026.
    <https://react.dev/reference/react-dom/server/renderToReadableStream>

[^astro]:
    Astro. "Server islands." Accessed December 2026.
    <https://docs.astro.build/en/guides/server-islands/>

[^next-stream]:
    Next.js. "Streaming." 2026. <https://nextjs.org/docs/app/guides/streaming>

[^next-rsc]:
    Next.js. "Server and Client Components." 2026.
    <https://nextjs.org/docs/app/getting-started/server-and-client-components>

[^use-client]:
    React. "'use client'." Accessed December 2026.
    <https://react.dev/reference/rsc/use-client>

[^use-server]:
    React. "'use server'." Accessed December 2026.
    <https://react.dev/reference/rsc/use-server>

[^react2shell]:
    The React Team. "Critical Security Vulnerability in React Server
    Components." React blog, 3 December 2025.
    <https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components>

[^ghsa-rce]:
    React. "Unauthenticated Remote Code Execution in React Server Components."
    GHSA-xqc2-xf4c-x3h3, 14 October 2026.
    <https://github.com/react/react/security/advisories/GHSA-xqc2-xf4c-x3h3>

[^ghsa-list]:
    React. "Security Advisories." GitHub, accessed December 2026.
    <https://github.com/react/react/security/advisories>

[^next15]:
    Next.js. "Next.js 15." October 2024. <https://nextjs.org/blog/next-15>

[^next16]:
    Next.js. "Next.js 16." October 2025, and "Next.js 16.4." October 2026.
    <https://nextjs.org/blog/next-16>, <https://nextjs.org/blog/next-16-4>

[^sveltekit]:
    Svelte. "Loading data," SvelteKit documentation. Accessed December 2026.
    <https://svelte.dev/docs/kit/load>

[^solid]:
    Solid. Documentation of `renderToStream` in the type declarations of
    `@solidjs/web` 2.0.6, 2026.
    <https://unpkg.com/@solidjs/web@2.0.6/types/server-mock.d.ts>

[^sor]:
    Devographics. "State of React 2025: Features." 2026.
    <https://2025.stateofreact.com/en-US/features>
