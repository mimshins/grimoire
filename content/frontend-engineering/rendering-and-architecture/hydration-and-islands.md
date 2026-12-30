---
title: Hydration and Islands
summary:
  How server-rendered HTML starts to respond to the user, what that start costs,
  and how islands, lazy triggers and resumability reduce the cost.
type: concept
status: reviewed
tags: [rendering, performance]
last-verified: 2026-12-30
aliases: [hydration, islands architecture]
terms:
  Hydration: "#html-that-does-not-react-yet"
  Hydration mismatch: "#when-the-two-disagree"
  Partial hydration: "#hydrating-less"
  Island (web): "#hydrating-less"
  Progressive hydration: "#hydrating-later"
  Selective hydration: "#hydrating-later"
  Resumability: "#not-hydrating-at-all"
requires:
  - ./where-to-render.md
---

# Hydration and Islands

## TL;DR

- A server can send finished HTML, but that HTML has no behavior. **Hydration**
  is the browser running your components again to attach it.
- Until hydration ends, the page looks ready and is not. A click in that gap is
  lost, unless something records it and replays it.
- The server and the browser must render the same thing. Time, locale, random
  values and browser-only data are the usual reasons they do not.
- You can hydrate less (**islands**), hydrate later (idle, visible, on
  interaction), or skip the re-run (**resumability**). Each moves the cost
  somewhere else.
- Embedded state is public and is a script injection risk. Escape it, and never
  put a secret in it.

## Why it matters

A browser shows a page as HTML, and it makes the page react through JavaScript.
[Server-side rendering](./where-to-render.md) (SSR) means the server runs your
components and sends the resulting HTML, so the user sees content before any
script arrives. A _component_ is a function or template that turns data into a
piece of page.

The catch is that HTML carries no functions. Ines opens a shop's product page on
her phone, and the "Buy" button is on screen after half a second. She taps it at
one second. Nothing happens, because the script that would listen is still on
its way. web.dev, a site run by Google's Chrome team, warns that such pages can
look loaded while they cannot respond to input[^webdev]. It also names a second
cost. The response holds the rendered markup and the data behind it, and the
browser downloads the component code as well[^webdev].

So the question for a design review is how much of the page needs script, and
when. A product page with three controls and a long description has a very
different answer from a spreadsheet.

## How it works

### HTML that does not react yet

_Hydration_ is the step in which client code takes over HTML that the server
rendered. It reuses the existing elements and attaches behavior to them. React,
Vue and Angular all describe it this way[^react][^vue][^angular].

Here is the idea without a framework. The server has already sent a `<button>`
and the cart count. The browser code finds them and adds a listener:

```ts
function hydrateCart(root: HTMLElement, state: { count: number }) {
  const button = root.querySelector("button")!;
  button.addEventListener("click", () => {
    button.textContent = `Add to cart (${++state.count})`;
  });
}
```

A framework does this for a whole tree of components. To know which listener
goes on which element, it runs your components a second time in the browser. It
then matches the result against the _DOM_, the browser's live object model of
the page. Vue, for example, creates the same application that ran on the server.
It attaches the event listeners as it matches[^vue].

```mermaid
sequenceDiagram
    accTitle: Loading a server-rendered page
    accDescr: The server renders HTML with embedded state, the browser paints it, downloads the script, runs the components again, and only then responds to clicks.
    participant S as Server
    participant B as Browser
    participant U as User
    S->>S: run components with data
    S-->>B: HTML plus state
    B->>S: request script
    B-->>U: page is visible
    U->>B: click (nothing listens)
    S-->>B: component code
    B->>B: run components again
    B-->>U: controls respond
```

_Figure: The components run twice, the data travels as markup and again as
state, and the page is visible before it works._

The browser needs the same input as the server, or the second run produces
something else. So the server writes the data into the HTML, often as a block
that the client reads at startup. That is why state is sent twice: once already
drawn as markup, and once as data[^webdev].

That block sits inside a `<script>` element, and the HTML parser has odd rules
there. A `</script>` inside a string ends the element early, and `<!--` with
`<script` can stop it from ending at all[^spec]. The state may hold the names of
reviewers, and one of them signs as `</script><script>steal()</script>`. The
parser ends the state block at the first `</script>`, although it is inside a
JSON string. Then it meets a new script element, and the browser runs it for
every visitor. This is
[cross-site scripting](../../system-design/security/injection-attacks.md#cross-site-scripting).
Replacing every `<` with its JSON escape removes all three sequences:

```ts
function embedState(state: object): string {
  const json = JSON.stringify(state).replaceAll("<", "\\u003c");
  return `<script type="application/json" id="state">${json}</script>`;
}
```

In the browser, `JSON.parse` of that element's `textContent` gives back the
original object. Libraries such as devalue, which Svelte uses, also carry types
that JSON cannot, such as `Map` and `BigInt`[^svelte]. Whatever the format,
every visitor can read the block. Send only the fields that the page needs, not
the whole database row.

### What it costs

The price has three parts:

- **Bytes.** The browser downloads the code of every hydrated component, even
  one whose output never changes.
- **CPU time.** It parses and runs that code, then runs the components. The same
  [_main thread_](../browser/tasks-microtasks-frames.md#one-thread-for-everything)
  also handles input, so long work there delays a click. This hurts
  [Interaction to Next Paint](../web-performance/core-web-vitals.md#responding),
  a responsiveness metric[^webdev].
- **State.** The embedded data adds to the HTML response.

Take a page with 190 KB of script, where each KB takes 5 ms to download and 2 ms
to run. That is 950 ms of download and 380 ms of running. A faster network
shrinks only the first number. On a phone that runs script four times slower,
running takes 1,520 ms instead. So a slow phone on a good connection can still
have a long gap.

The gap is easy to miss on a developer's laptop, where the script arrives almost
at once. What can a click do there? Before any listener exists, only what HTML
does by itself. A link navigates and a form submits, so those keep working. A
`<button>` that only has a script handler does nothing.

_Event replay_ closes part of the gap. A small script records events that happen
before hydration and runs them again afterwards. Angular does this, and it is
enabled together with incremental hydration, its lazy form, which is on by
default in Angular 22[^angular]. Replay keeps the click from being lost, but the
user still waits. It also runs late, so a handler that assumes an instant
response may surprise the user. If Ines taps "Buy" twice because nothing seemed
to happen, and the script replays both taps, she may buy two.

### When the two disagree

Someone posts a review when the server's clock says 23:30 on 4 March. The server
renders "4 March". Ines's phone is nine hours ahead, so the same component
renders "5 March" there. This is a _hydration mismatch_: the browser's render
differs from the HTML it received. The usual causes are:

- **Time and time zone.** "3 minutes ago" or a local date differs, because the
  server renders earlier and often in another zone[^vue].
- **[Locale](../accessibility-and-languages/internationalization.md#dates-numbers-and-names).**
  The server formats a number or date with its own language settings, and the
  browser uses the reader's.
- **Random values**, such as a generated ID or a shuffled list[^vue].
- **Browser-only data.** A check such as `typeof window !== "undefined"`,
  `matchMedia`, or stored preferences gives a different answer on the
  server[^react].
- **Invalid HTML.** A `<div>` inside a `<p>` makes the parser rearrange the
  elements, so the DOM no longer matches the template[^vue].
- **Someone else edited the page.** A CDN feature or a browser extension can
  change the HTML before hydration starts[^angular].

The fix is to make both runs see the same inputs. Put the value in the embedded
state, for example the render time or a random seed[^vue][^svelte]. If the
server cannot know a value, such as the reader's time zone, render a neutral
placeholder and fill it after hydration[^vue][^react]. The review date is such a
case, because both runs have the same moment and differ only in the zone.

Frameworks react differently, so check yours. As of December 2026:

| Framework  | What it does on a mismatch                                                                                                 | Escape hatch                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| React 19.3 | Recovers from some errors. Attribute differences may stay unpatched, and handlers can end up on the wrong elements[^react] | `suppressHydrationWarning`, one level deep |
| Vue 3.5    | Adjusts the DOM to match the client, which costs some performance[^vue]                                                    | `data-allow-mismatch`                      |
| Svelte 5   | Warns. It keeps the server value for some attributes, such as an image `src`, and for raw `{@html}` blocks[^svelte]        | Change the value after mount               |
| Angular 22 | Expects the same DOM structure, and reports a mismatch error when native DOM code or third parties changed it[^angular]    | `ngSkipHydration` renders that part again  |

React's documentation says to treat mismatches as bugs[^react]. A wrong date is
usually a nuisance, but a click handler on the wrong button makes a tap do
something else. A team that ignores every warning misses that one too.

### Hydrating less

_Partial hydration_ means that only some components are hydrated, so the code of
the rest is never sent. The best-known form is the _island_. The page is static
HTML, and each interactive widget is a separate small application inside it.
Astro's documentation credits the term to Etsy's Katie Sylor-Miller in 2019, and
says Jason Miller's 2020 article developed the idea[^islands].

In Astro, a component renders to plain HTML. A component from a UI framework,
such as React, ships script only if you mark it with a `client:` directive, such
as `client:load`. Marked components hydrate independently of the rest of the
page[^islands]. Fresh, built on Preact, uses a folder instead, and files under
`islands/` run in both places. Their props must be serializable, so you cannot
pass a function[^islands].

Islands have real costs. Two islands do not share a component tree. If "Buy" is
one island and the cart count in the header is another, the count does not learn
about a purchase by itself. Shared data needs a separate store or a custom
event. The page still pays for the framework runtime as soon as one island needs
it. A page where nearly everything is interactive gains almost nothing.

[Server Components](./streaming-and-server-components.md#components-that-stay-on-the-server)
reach a similar goal inside one tree, by keeping the code of some components on
the server.

Without any component framework, you can get the same shape by hand. The server
renders HTML, and small scripts attach to the parts that need them. htmx goes
further (version 4.0 came out in August 2026). Attributes on an element send an
HTTP request and swap the returned HTML into the page[^htmx]. No client copy of
the components exists, so there is nothing to hydrate. The trade is a round trip
to the server for each such change.

### Hydrating later

_Progressive hydration_ hydrates parts of the page one at a time, important ones
first, instead of all at once[^webdev]. The programmer picks a _trigger_ for
each part:

- **Load:** right away. Use it for what the user touches first.
- **Idle:** when the browser has spare time.
- **Visible:** when the part scrolls into view, which browsers report through
  `IntersectionObserver`.
- **Interaction:** when the user first clicks, types or hovers there.

Astro has `client:load`, `client:idle` and `client:visible`[^islands]. Vue 3.5
adds `hydrateOnIdle`, `hydrateOnVisible`, `hydrateOnMediaQuery` and
`hydrateOnInteraction`, and the last one replays the triggering event[^vue].

Angular's _deferred views_ are `@defer` blocks, which load a part of the
template later. With a `hydrate on` trigger, the server renders the real
content. The browser then leaves it dehydrated until the trigger fires. The
triggers include `idle`, `viewport`, `interaction`, `hover` and `timer`, and
`hydrate never` keeps the block static. A child cannot hydrate before its
parents do[^angular].

The visible trigger is short enough to write yourself:

```ts
type Island = { hydrate(el: HTMLElement): void };

function hydrateWhenVisible(el: HTMLElement, load: () => Promise<Island>) {
  const observer = new IntersectionObserver(async entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    (await load()).hydrate(el);
  });
  observer.observe(el);
}
```

_Selective hydration_ is React's version of ordering by need. Since React 18,
each `<Suspense>` boundary (a marked section that can load on its own) can
hydrate when its code arrives. If the user clicks in one that is still waiting,
React hydrates that path first. If the code is already there, it does so at once
and the click is handled. If not, React raises the priority of that part but
does not replay the click[^react18]. You set boundaries, and React picks the
order.

A later trigger moves the download toward the moment of use. That is good when
the part is rarely used, and bad when the first click has to fetch code over a
slow network.

### Not hydrating at all

_Resumability_ removes the second run. The server writes into the HTML the
application state, the component boundaries, and where each event handler's code
lives. The browser runs a small loader that listens for events on the whole
page. On a click, it fetches the code for that handler and continues from the
saved state. Qwik, an open-source framework, works this way[^qwik]. Marko also
skips the second run, but its code attaches the event listeners at
startup[^marko]. As of October 2026, Qwik 2.0 is a release candidate that also
fetches code in the background so that it is there when needed[^qwik].

The costs come from the same design:

- **Everything saved must be serializable.** Class prototypes and streams do not
  survive the trip[^qwik]. A paper co-written by Qwik's creator states that data
  that cannot be serialized cannot live in a resumable system[^paper].
- **The first use may wait for a download**, unless the code was fetched
  ahead[^paper].
- **The HTML grows**, because it carries the information that hydration would
  have rebuilt.
- **You need the framework's compiler and habits.** You mark where
  [code may be split](../web-performance/bundling-and-code-splitting.md#splitting-by-route-and-by-need),
  and the same paper says existing frameworks could adopt the model only through
  a major change[^paper].

## Trade-offs

| Approach                | Script at the start    | First click on a part                        | Best fit                                     |
| ----------------------- | ---------------------- | -------------------------------------------- | -------------------------------------------- |
| Full hydration          | All components         | Waits for the whole page to hydrate          | Apps where most of the screen is interactive |
| Islands                 | Interactive parts only | Waits for that island                        | Content pages with a few widgets             |
| Lazy triggers           | What loads first       | May wait for a download                      | Long pages with rarely used parts            |
| Resumability            | A small loader in Qwik | Waits for that handler, unless fetched early | New apps that accept serialization rules     |
| HTML plus small scripts | Only what you write    | Server round trip for server-driven changes  | Forms, lists and admin screens               |

Look first at how much of the page has controls. If nearly all of it does,
hydrate fully, because islands would save little and split your state. If only a
few parts do, use islands, and add a lazy trigger to the parts that many readers
never reach.

The choices combine. An island page can use lazy triggers, and an application
can hydrate fully on one route and stay static on another.

### What published measurements show

Treat these as hints, and measure your own page.

- **Field data, from a vendor.** Astro's own 2023 report used Chrome's real-user
  dataset. More than half of Astro sites passed the Core Web Vitals check,
  against about one in four Next.js sites and one in five Nuxt sites. The
  average for all sites was 40.5%[^astro-report]. Core Web Vitals are Google's
  three measures of loading, responsiveness and visual stability, and in 2023
  the responsiveness measure was an older, more lenient one. SvelteKit, which is
  not built around islands, also beat the average. Sites built with different
  frameworks differ in purpose too, so this does not show that islands caused
  the gap.
- **A small lab study.** Gieda and Miłosz built one three-page site in Astro and
  in Next.js, and ran Google's lab tool Lighthouse 100 times on each page. They
  measured Total Blocking Time, which is how long the main thread was too busy
  to respond. For static generation, its mean was 173 ms for Astro and 1,137 ms
  for Next.js. Largest Contentful Paint, the time until the main content shows,
  went the other way: 3,939 ms against 1,938 ms[^gieda]. It compares two
  frameworks on one machine, not islands against hydration.
- **A vendor's position.** web.dev says field data shows that full rehydration
  is rarely the best choice, but the article gives no numbers for that[^webdev].

No study in this list compares one application with and without islands. So you
do not know the size of the gain for your page until you test it.

## Worked example

**The situation.** A shop's product page is rendered on the server. It has a
menu, a long article, a "Buy" button, and below the fold a photo gallery and
reviews. The team wants "Buy" to work within one second, and any later control
to answer within 250 ms.

These sizes and speeds are givens of the exercise:

- The HTML is visible at 0.5 s.
- Each KB of script takes 5 ms to download and 2 ms to run.
- The framework runtime is 40 KB.
- The parts are 10 KB (menu), 60 KB (article), 5 KB (Buy), 30 KB (gallery) and
  45 KB (reviews).

The model is simplified. It has one download queue and one main thread, and it
ignores caching, parallel connections and compression. It is here to compare the
strategies, not to predict your page.

```figure
name: island-triggers
alt: A table of five page parts with a time line each, showing when the part can answer a click under a chosen hydration strategy, and what happens to a click made at a chosen time.
guide:
  - "**Strategy** chooses full hydration, islands on load, or islands whose lower parts wait for a trigger."
  - "**Each time line** runs from 0 to 3 s. The amber stretch is when a click there gets no answer at once, and the green stretch is when it does."
  - "**Visible** assumes each lower part scrolled into view 400 ms before the click, or when the page's script was ready if that is later."
  - "**On click** without replay, a click made before the script is ready is lost and starts no download."
  - "**The thin vertical line** is the moment of the click chosen in the second control."
  - "**Replay early clicks** turns a lost click into a late answer."
  - "**The article row** has no time line, because it has no control. Full hydration still downloads its code."
  - "All sizes and speeds are givens of a model, not measurements."
  - "Try full hydration with a click at 1 s, then switch to islands. Then pick lower parts on click, and watch what the first click on Reviews costs."
```

_Figure: Deferring a part removes its cost from the start of the page and can
put that cost on the first click._

With full hydration and a click at 1 s, all four controls lose the click,
because they are ready at 1.83 s. Switch to islands on load, and only Reviews
still loses it, because it is ready at 1.24 s. For step 5 below, choose islands
on visible and move the click to 1.5 s. At 1 s the reviews are still loading.

1. **Start with full hydration.** All 190 KB must arrive and run first, so the
   page responds at $500 + 190 \times 5 + 190 \times 2 = 1{,}830$ ms. That
   misses the one-second goal for "Buy" by 830 ms. The article's 60 KB is almost
   a third of the bytes and serves no control.
2. **Make islands.** Keep the article as plain HTML. The script drops to 130 KB.
   The model loads islands in page order, so the menu answers at 800 ms and
   "Buy" at 810 ms. The goal for "Buy" is met.
3. **Defer the lower parts.** Gallery and reviews together are 75 KB, so the
   start now needs only 55 KB. "Buy" stays at 810 ms, because it already loaded
   before them, so this step saves bytes and not time for "Buy". The question is
   which trigger to use.
4. **Try interaction.** The first click on the reviews must fetch and run 45 KB,
   which takes $45 \times 7 = 315$ ms. That breaks the 250 ms goal. The
   gallery's 210 ms passes. Without replay, that first click would also be lost.
5. **Use visible for the reviews.** If the reviews scroll into view 400 ms
   before the click, they are ready 85 ms early. A reader who jumps there and
   clicks at once can still wait 315 ms, which misses the goal, so replay stays
   on. An idle trigger would avoid that for most clicks, but every visitor would
   then download the code.
6. **Guard the state.** The server embeds the price and stock with the escaping
   shown above, and leaves out supplier cost, which the page never shows.
7. **Check the mismatch risk.** "Delivery by Friday" depends on the reader's
   time zone. The server renders the dispatch date in a fixed zone, and a small
   island changes it after hydration.

The numbers come from `scripts/experiments/hydration-and-islands.ts`.

**What this did not solve.** The model assumes that the reader's device and
network match the givens. A real decision needs field data on the slowest
devices you serve. Islands also leave open how the cart count in the header
learns about a purchase made in another island.

**The result.** The article stays plain HTML, the menu and "Buy" are islands,
and the lower parts wait until visible. The start drops from 190 KB to 55 KB,
and "Buy" works at 0.81 s.

## In an interview

**Bring it up when** a server-rendered page must respond quickly, or when
someone proposes SSR as the fix for a slow page.

**Say it in one breath:** "SSR makes content visible early, but hydration still
has to download and run the components before controls work. I'd keep static
parts as HTML, hydrate interactive ones by priority, and replay early clicks."

**Then name the cost.** Islands complicate shared state, lazy triggers can delay
the first click, and resumability constrains what you can put in memory.

**Expect these follow-ups:**

- Why does SSR not make the page interactive sooner?
- A date renders differently on the server and the client. What do you do?
- How do you embed user data in the HTML safely?
- When would you not use islands?

## Self-check

<details>
<summary>A page paints at 0.6 s and hydrates at 2.5 s. What happens to a click on a script-only button at 1 s?</summary>

Nothing happens, because no listener exists yet. With event replay, the click is
recorded and runs after hydration, about 1.5 s late. A link or a form would
still work, because the browser handles them itself.

</details>

<details>
<summary>Why does a random ID cause a hydration mismatch, and how do you fix it?</summary>

The server and the browser each run the component, so each draws a different
value. Send the value or the seed in the embedded state, or create the ID after
hydration.

</details>

<details>
<summary>When do islands give little benefit?</summary>

When most of the page is interactive. Nearly all the code then ships anyway, and
you also have to share state between islands that no longer share a tree.

</details>

<details>
<summary>Why is <code>JSON.stringify</code> alone unsafe inside a <code>&lt;script&gt;</code> element?</summary>

It leaves `<` as it is. A string containing `</script>` ends the element early,
so user data can turn into markup. Escaping `<` as `\u003c` prevents it, and
`JSON.parse` still returns the original text.

</details>

## Related

- [Where to Render](./where-to-render.md) — the choice between server, client
  and build-time rendering that comes before this one.
- [Streaming and Server Components](./streaming-and-server-components.md) —
  sending HTML in pieces, and keeping component code off the client.
- [Micro-Frontends](./micro-frontends.md) — independently shipped parts of one
  page, which islands resemble but do not imply.
- [Injection and Cross-Site Scripting](../../system-design/security/injection-attacks.md)
  — why the embedded state must be escaped.

## Sources

[^webdev]:
    Osmani, Miller. "Rendering on the Web." web.dev. Accessed December 2026.
    <https://web.dev/articles/rendering-on-the-web>

[^react]:
    React. "hydrateRoot." React 19.3 documentation. Accessed December 2026.
    <https://react.dev/reference/react-dom/client/hydrateRoot>

[^react18]:
    React 18 Working Group. "New Suspense SSR Architecture in React 18," 2021,
    and "New in 18: Selective Hydration," 2022.
    <https://github.com/reactwg/react-18/discussions/37>,
    <https://github.com/reactwg/react-18/discussions/130>

[^vue]:
    Vue. "Server-Side Rendering" and "Async Components: Lazy Hydration."
    Accessed December 2026. <https://vuejs.org/guide/scaling-up/ssr.html>,
    <https://vuejs.org/guide/components/async.html>

[^svelte]:
    Svelte. "Runtime warnings" and "Hydratable data." Accessed December 2026.
    <https://svelte.dev/docs/svelte/runtime-warnings>,
    <https://svelte.dev/docs/svelte/hydratable>

[^angular]:
    Angular. "Hydration" and "Incremental Hydration." Version 22. Accessed
    December 2026. <https://angular.dev/guide/hydration>,
    <https://angular.dev/guide/incremental-hydration>

[^spec]:
    WHATWG. "HTML Standard," restrictions for contents of script elements.
    Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/scripting.html#restrictions-for-contents-of-script-elements>

[^islands]:
    Astro. "Islands architecture." Fresh. "Islands." Accessed December 2026.
    <https://docs.astro.build/en/concepts/islands/>,
    <https://usefresh.dev/docs/concepts/islands>

[^htmx]:
    htmx. "Documentation" and "htmx 4.0.0 has been released!" 2026.
    <https://htmx.org/docs/>,
    <https://four.htmx.org/announcements/2026-08-28-htmx-4.0.0-is-released>

[^qwik]:
    Qwik. "Resumable" and "Qwik 2.0 RC: JavaScript streaming without the
    overhead." 2026. <https://qwik.dev/docs/concepts/resumable/>,
    <https://next.qwik.dev/blog/qwik-2-rc>

[^marko]:
    Marko. "Why is Marko Fast?" Accessed December 2026.
    <https://markojs.com/docs/explanation/why-is-marko-fast>

[^paper]:
    Vepsäläinen, Hevery, Vuorimaa. "Resumability: A New Primitive for Developing
    Web Applications." IEEE Access, 2024.
    <https://doi.org/10.1109/ACCESS.2024.3352891>

[^astro-report]:
    Schott (Astro). "2023 Web Framework Performance Report." 2023.
    <https://astro.build/blog/2023-web-framework-performance-report/>

[^gieda]:
    Gieda, Miłosz. "Comparative analysis of Next.js and Astro frameworks."
    Journal of Computer Sciences Institute 38, 2026.
    <https://ph.pollub.pl/index.php/jcsi/article/download/7726/5360>
