---
title: Client-Side Routing
summary:
  Changing pages with JavaScript keeps the app running, but you must rebuild
  what a page load did, from Back and scroll to focus and slow networks.
type: concept
status: reviewed
tags: [routing, performance, accessibility, caching]
last-verified: 2026-12-30
aliases: [single-page app routing, SPA routing]
terms:
  Single-page application: "#a-page-change-without-a-page-load"
  History API: "#the-history-stack"
  Scroll restoration: "#what-the-browser-did-for-you"
  Route prefetching: "#loading-before-you-leave"
  Nested route: "#nested-routes"
  Back/forward cache: "#staying-a-multi-page-site"
  bfcache: "#staying-a-multi-page-site"
requires:
  - ./client-state.md
---

# Client-Side Routing

## TL;DR

- A _router_ maps a URL to a screen. A client-side router does it in JavaScript,
  so the page stays loaded and its memory survives.
- The browser stops doing part of the job. You now own Back, scroll, focus, the
  title, loading feedback and cancellation.
- Push an entry when Back should undo the step. Replace it when Back should skip
  it.
- The server must answer every app URL, or a reload or a shared link fails.
- Prefetching trades server requests and the user's data for speed, so choose
  the trigger by how likely the visit is.
- A multi-page site keeps the browser's own behavior, and the back/forward cache
  and view transitions close much of the gap.

## Why it matters

When you follow an ordinary link, the browser asks the server for a new HTML
document. It builds a new page from it and runs its scripts from the start. That
_full navigation_ is simple and well tested. It also throws away everything the
old page held in memory: a half-typed search, an open side panel, data already
fetched.

A client-side router avoids that loss. It changes the URL and the screen while
the same page keeps running. The price is that the browser no longer knows that
"a new page" happened. Keyboard and screen reader users can be left where they
clicked, with no announcement[^sutton]. A _screen reader_ is software that reads
the page aloud. So a router is a list of browser behaviors that you have taken
over, and each one you forget is a bug.

## How it works

### A page change without a page load

A _single-page application_ (SPA) loads one HTML document and then changes its
content with JavaScript, while it maps URLs to views itself[^sutton]. On every
navigation the router matches the URL to a route and loads its code and data.
Then it renders the view and repairs what a page load would have done.

To start, the router has to catch the navigation. The older way is to listen for
[clicks on links](../browser/dom-events.md#one-listener-for-many-elements) and
cancel the [default action](../browser/dom-events.md#stopping-and-preventing).
The trap is that many clicks on a link do not mean "change this page". React
Router, for example, takes over only a main-button click with no modifier key,
no other target and no `download` attribute[^rrclick]. Links to other origins
and jumps within the page should also stay with the browser:

```ts
function routerShouldHandle(event: MouseEvent, link: HTMLAnchorElement) {
  return (
    !event.defaultPrevented &&
    event.button === 0 && // not the middle or right button
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) &&
    (!link.target || link.target === "_self") && // not a new tab
    !link.hasAttribute("download") &&
    link.origin === location.origin &&
    !(
      // a jump within this page
      link.hash &&
      link.pathname === location.pathname &&
      link.search === location.search
    )
  );
}
```

So keep real `<a href>` links. A `<div>` with a click handler has no new tab, no
copy link and no keyboard support.

The newer way is the _Navigation API_, which fires one `navigate` event for link
clicks, form submissions, Back, Forward and calls from your code[^navguide]. Its
`intercept()` method works in Chromium from 105, Safari from 26.2 and Firefox
from 147, so all engines have had it only since January 2026[^support]. A click
that opens another tab does not navigate this one, so the modifier checks are no
longer your job. The event does not fire for the first load, so the router
renders that URL itself[^navguide].

```ts
navigation.addEventListener("navigate", event => {
  const url = new URL(event.destination.url);
  const route = match(url.pathname); // your route table
  if (!route || !event.canIntercept || event.hashChange) return;
  if (event.downloadRequest !== null || event.formData) return;
  if (event.navigationType === "reload") return; // fetch a fresh document
  const sameScreen = url.pathname === location.pathname; // a new query only

  event.intercept({
    focusReset: "manual",
    async handler() {
      showPending();
      const data = await route.load(url, event.signal);
      event.signal.throwIfAborted(); // a newer navigation won
      route.render(data);
      document.title = route.title(data);
      if (sameScreen) return; // a filter keeps focus on its control
      const heading = document.querySelector<HTMLElement>("main h1")!;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    },
  });
});
```

The early returns matter because `intercept()` turns a navigation into one
inside the current document. A link to another origin cannot be intercepted, and
downloads and posted forms should reach the server[^navguide]. A reload is left
alone too, so that it fetches a fresh document, perhaps from a
[newer deploy](../frontend-in-practice/shipping-frontend-assets.md#tabs-from-last-week).
When only the query changes, as with a filter, focus stays put. Moving it on
each keystroke would make a search box unusable.

```mermaid
flowchart TD
    accTitle: One client-side navigation
    accDescr: A navigation is checked, then either left to the browser or handled by the router, which loads data, renders, and repairs title, focus and scroll. A newer navigation cancels the older one.
    A[Link, Back or code] --> B{Route of this app?}
    B -- no --> C[Browser loads it]
    B -- yes --> D[URL changes]
    D --> E[Show pending, load]
    E -- newer one starts --> F[Abort and drop]
    E -- data arrives --> G[Render new screen]
    G --> H[Title, focus, scroll]
```

_Figure: The router's work goes on after the data arrives, and any load can be
overtaken by the next navigation._

In the handler above, the URL has already changed when your code runs. Until you
render, the old content sits under the new address[^navguide]. Show a _pending
screen_ at once: a progress bar, or a skeleton in the shape of what is coming.
If you would rather keep the old URL until the data is ready, `intercept` also
takes a `precommitHandler`. That option is newer: Chromium 141, Firefox 147 and
Safari 27.3[^support].

A second click makes the first load useless. Ravi opens order 41, sees that it
is the wrong one, and clicks order 42. Order 42 answers first and appears. If
nothing stops the first load, the slow answer for 41 then paints over it. The
address says 42 above the details of 41. This is a
[race condition](./server-state.md#race-conditions). The event's `signal` aborts
when a newer navigation starts, so pass it to `fetch`[^navguide]. Cancelling in
the browser does not stop work that the server already started.

### The history stack

The browser keeps a list of _history entries_ for each tab, with a pointer to
the current one. Back and Forward move the pointer. The _History API_ lets a
script change the list without loading anything:

- `history.pushState(state, "", url)` adds an entry and makes it current.
- `history.replaceState(state, "", url)` overwrites the current entry.
- The `popstate` event tells you that the user, or a call such as
  `history.back()`, moved through the list. Your own `pushState` and
  `replaceState` calls do not fire it[^popstate].

A router built on this API therefore needs two paths, one for its own calls and
one for `popstate`. Choose between push and replace by asking what Back should
do. A visit to a detail page is a step the user expects to undo, so push. A
redirect, or a search box that rewrites `?q=` on each letter, should replace.
Otherwise the user presses Back eight times to delete an eight-letter word.

Filters are the unclear case. The filter belongs
[in the URL](./client-state.md#state-in-the-url) either way, so that a reload or
a shared link shows the same list. Whether each change also deserves an entry is
a product decision. Push if users want Back to undo one filter, and replace if
they flip through filters and want Back to leave the list. Try both:

```figure
name: history-stack
alt:
  A simulated shop with a list of up to seven history entries. Buttons open a
  shoe, change a filter with push or with replace, and move Back and Forward. The
  figure names the entry you are on and the screen Back would show.
guide:
  - "**Each row** is one history entry, oldest at the top. **You are here** marks
    the current one."
  - "**Back** and **Forward** move the mark. They add and remove nothing."
  - "**Open a shoe** and **Filter, push** add an entry after the current one, and
    delete every entry that was ahead of it."
  - "**Filter, replace** rewrites the current row."
  - "This is a simulation with a limit of seven entries. It does not touch your
    browser's history."
  - "Try pushing the filter twice and pressing Back until you leave the app.
    Press Reset, replace twice, and count the presses again."
```

_Figure: Push makes Back undo the change. Replace makes Back skip past it, to
whatever came before the list._

The figure opens with two entries, a search page and the shoe list. Push the
filter twice and there are four, so Back shows red, then all colors, and only
the third press returns to the search page. Replace twice and there are still
two entries. One press leaves, but no press can bring the red list back.

### What the browser did for you

**Server fallback.** `pushState` can invent a path such as `/orders/42` that no
file on the server matches. Clicking to it works, because the router is already
running and the server is never asked for the page. A reload, a bookmark or a
shared link does ask. So the host must answer app paths with the app's
`index.html`, or render them on the server. Without that rule, valid routes
return 404[^spa]. Keep real 404s for missing files. An HTML page served in place
of a missing script fails in a confusing way, and an unknown route still needs a
"not found" screen.

**Title and announcement.** Set `document.title` on every route change, because
tabs and history lists show it. Do not expect the new title to be read aloud.
Choose where focus goes, and test with a screen reader.

The best evidence here is small. In 2019 Marcy Sutton and Fable Tech Labs tested
prototypes with five users with different disabilities[^sutton]. Focus on the
new heading worked best for screen reader users, and the one screen
magnification user had trouble with some focus targets. The final advice was to
focus a small
[skip link](../accessibility-and-languages/keyboard-and-focus.md#when-the-page-changes)
and announce the page through a _live region_. That is an element whose changes
a screen reader speaks. Treat the heading in the code above as a reasonable
default rather than a proven answer.

**Scroll.** _Scroll restoration_ means returning to the old scroll position on
Back. On a full page load the browser saves and restores it, as part of the
entry[^popstate]. In an SPA the browser may try to restore before your list has
rendered, when the page is still too short. With the History API you can set
`history.scrollRestoration = "manual"` and do it yourself[^scroll]. With
`intercept`, the browser waits until your handler finishes. It then scrolls a
new page to the top or to the `#fragment`, and restores the old position on Back
and Forward[^navguide].

**Unsaved work.** A router can intercept its own navigations and ask first. It
cannot do that for closing the tab or typing a new address. For those, add a
`beforeunload` listener that calls `preventDefault()`. The browser then shows
its own generic dialog. It needs the user to have interacted with the page, and
it is unreliable on phones[^unload]. Safari on iOS does not support it at
all[^support]. So add it only while there are unsaved changes, and also
[save a draft](./forms.md#long-forms-and-drafts).

Back is harder to block. The HTML standard lets `preventDefault()` cancel a Back
or Forward within the same document of a top-level page. `event.cancelable`
tells you whether this one qualifies[^htmlnav]. For a press of the browser's own
button, the user must also have interacted with the page, and each cancel uses
that interaction up. So you can ask once, but you cannot trap the user. Engines
and guides are still catching up. Chrome's 2021 guide says these moves cannot be
canceled[^navguide], and WebKit's source still marks the interaction rule as
unfinished[^wknav]. Test each browser, and treat the saved draft as the real
protection.

### Loading before you leave

_Route prefetching_ fetches a
[route's code](../web-performance/bundling-and-code-splitting.md#splitting-by-route-and-by-need)
or data before the user asks for it. The router has to guess, and each trigger
guesses differently:

| Trigger            | When it fires                                | Waste and time gained     |
| ------------------ | -------------------------------------------- | ------------------------- |
| Press              | Finger or mouse button goes down on the link | Little waste, little time |
| Hover              | Pointer rests on the link, touch on phones   | Some waste, some time     |
| In view (viewport) | The link scrolls into sight                  | Most waste, most time     |

SvelteKit 3 sets triggers with link attributes: press or hover for data, and
also viewport or eager for code. Its starter template preloads data on hover,
and it preloads nothing when the user has asked to save data[^sklinks]. That
setting is `navigator.connection.saveData`. A guess that is wrong still costs a
server request, the user's bytes and battery. Code is cheaper to guess than
data, because it is the same for every user and can be cached. Data can also go
stale before the click.

For full page loads the browser has its own tool, _speculation rules_. You write
them as JSON in a `<script type="speculationrules">` element. A rule can
_prefetch_ a link, which fetches its document. It can also _prerender_ it, which
builds the page out of sight.

As of December 2026, Chromium supports prefetch and prerender, Safari 27.3
supports prefetch but not prerender, and Firefox has partial support in preview
builds only[^support]. A browser that ignores the block still loads pages
normally. Chrome limits how many guesses stay alive. With `moderate` eagerness,
which guesses on hover on a desktop, it keeps two prefetches, or six on phones,
and drops the oldest. It also skips speculation under Save-Data, under energy
saver on a low battery, and when memory is short[^prerender].

Exclude links that change something, such as `/logout`, because a guessed
request reaches your server like a real one. It carries a `Sec-Purpose` header,
`prefetch` or `prefetch;prerender`, so the server can tell. Prerendering also
runs scripts, so analytics must wait until the user actually sees the
page[^prerender].

### Nested routes

Most apps have parts that stay while other parts change: a top bar, then a
project sidebar, then the open task. A _nested route_ mirrors that. Each segment
of the URL owns a _layout_, the frame around the segments below it.

```mermaid
flowchart TD
    accTitle: A route tree with nested layouts
    accDescr: A root layout holds a project layout, which holds either a task page or a settings page. A move between those two pages replaces only the lowest part.
    R["Root layout: top bar<br/>/"] --> P["Project layout: sidebar<br/>/projects/7"]
    P --> T["Task page<br/>/projects/7/tasks/3"]
    P --> S["Settings page<br/>/projects/7/settings"]
```

_Figure: A move from task to settings replaces one box, so the sidebar above it
keeps its state and does not reload._

What survives is the part of the path that both URLs share. A move from
`/projects/7/settings` to the settings of project 8 changes a higher segment.
The sidebar then needs the data of another project, and only the top bar is
untouched.

A route tree also tells the router which data a URL needs before it renders
anything. It can then start all the
[loaders](./component-design.md#effects-and-the-outside-world) at once, where
components that fetch after they render form a
[request waterfall](./server-state.md#waterfalls). SvelteKit, for example, runs
the `load` functions of a page and its layouts concurrently[^skload]. A child
that needs its parent's result has to wait, so make that dependency the
exception.

### Staying a multi-page site

A _multi-page_ site lets every link load a new document. That sounds slow for
Back, yet browsers have the _back/forward cache_, or _bfcache_. It is a snapshot
in memory of the whole page you left, JavaScript state included. Going back
restores it without any network request. In Chrome's data, one in ten
navigations on desktop and one in five on phones is Back or Forward[^bfcache].

A page can lose this without knowing:

- An `unload` listener, often added by a
  [third-party script](../web-performance/loading-priorities.md#other-peoples-scripts).
  Firefox keeps such a page out, Safari may cache it but then skips the
  listener, and Chrome has deprecated the event. Use `pagehide`
  instead[^bfcache].
- An open IndexedDB or WebRTC connection, or a `fetch` still in progress. Some
  browsers also block on an open WebSocket, though Safari and Chrome from 149 do
  not. Close connections on `pagehide`[^bfcache].
- `Cache-Control: no-store` on the HTML has long kept pages out. Chrome now
  allows some of them in, and other browsers may not[^nostore].

A restored page is as old as when the user left it. Listen for `pageshow`, check
`event.persisted`, and refresh what must be current, such as a cart or a
signed-in name[^bfcache].

The other old argument for an SPA was animation between screens. A
[view transition](../css-and-layout/motion-and-transitions.md#view-transitions)
now works across two documents of the same origin, when both opt in with the CSS
rule `@view-transition { navigation: auto }`. It works from Chromium 126, Safari
18.2 and Firefox 162[^support]. The last of these arrived in December 2026, so
many users have older versions, and they get a plain page change. Chrome also
skips the animation if the navigation takes more than four seconds[^vt].

## Trade-offs

| Question            | Multi-page site                   | Client-side routing                        |
| ------------------- | --------------------------------- | ------------------------------------------ |
| State between pages | Lost, unless in URL or storage    | Stays in memory                            |
| Back, scroll, focus | The browser's work                | Your work, or your router's                |
| Cost of a move      | A new document and script startup | Only the data and code that are new        |
| First visit         | HTML shows content early          | Depends on where you render                |
| Failure of a script | Links still work                  | Navigation may stop, if links are not real |
| Deploys             | Next click gets the new version   | Open tabs keep running the old one         |

Reach for client-side routing when state must survive moves, as in a media
player, an editor or a map. People read and leave a documentation site or a
blog. There, a multi-page site with speculation rules is fast with far less
code. The two mix, and in either a
[CDN](../../system-design/networking-and-security/cdn.md#http-caching-at-the-edge)
can make documents cheap to fetch again.

## Failure modes

Look first at the old page over the new one, because someone may edit or delete
the wrong record. A missing fallback comes next, because it breaks reloads and
shared links for everyone.

| What the user sees                        | Likely cause                                  | Fix                                            |
| ----------------------------------------- | --------------------------------------------- | ---------------------------------------------- |
| A reload or a shared link gives 404       | The host has no fallback for app paths        | Serve `index.html`, or render on the server    |
| Back changes the address, not the screen  | No `popstate` handler                         | Render on `popstate`, or use `navigate`        |
| An old page paints over the new one       | A slow load finished late                     | Pass the abort signal and check it             |
| A new address and an endless spinner      | The load failed after the URL changed         | Catch the error and offer a retry              |
| Back lands at the top of a list           | The list rendered after the scroll was set    | Cache the list and render it in the handler    |
| Focus leaves the search box during typing | Focus moves on every navigation               | Move it only when the screen changes           |
| A screen reader says nothing              | Nothing moved focus or announced the change   | Focus a target, or write to a live region      |
| An old cart after Back                    | The page came from the back/forward cache     | Refresh on `pageshow`                          |
| A move breaks after a deploy              | The open tab asks for a code file now removed | Fall back to a full load of the target address |

## Worked example

**The situation.** A shop has a list of products with filters, a page per
product, and a review form. It is an SPA. These givens belong to the exercise:
100,000 list views a day, with 12 product links on screen. A product page needs
40 KB of data. Half of the list views lead to opening a product, and a click
reuses a product already fetched.

**Step 1 — Decide the entries.** Opening a product pushes. Filter chips replace,
because users flip through them and expect Back to leave the list. The filter
stays in the query string, so a shared link keeps it.

**Step 2 — Make deep links work.** The host serves `index.html` for `/products`
and `/products/…`, and returns a real 404 for missing files. Test it by
reloading on a product page.

**Step 3 — Choose the prefetch trigger.** Assume that press fetches 0.6 products
per list view, hover fetches 2, and "in view" fetches all 12.

| Trigger     | Requests per day | KB per list view | Fetched and unused |
| ----------- | ---------------- | ---------------- | ------------------ |
| No prefetch | 50,000           | 20               | 0%                 |
| On press    | 60,000           | 24               | 17%                |
| On hover    | 200,000          | 80               | 75%                |
| In view     | 1,200,000        | 480              | 96%                |

```chart
type: bar
title: Product requests per day, by prefetch trigger
labels: ["No prefetch", "On press", "On hover", "In view"]
series:
  - name: Requests
    values: [50000, 60000, 200000, 1200000]
source: Script, `scripts/experiments/client-side-routing.ts`. The prefetch rates are givens of the exercise.
```

_Figure: Fetching what is in view costs six times the requests of hover and 20
times those of press._

Viewport prefetch sends 24 times the requests of no prefetch, and most of them
buy nothing. Start with press for data, add hover if the measured wait is still
too long, and respect Save-Data. The shared code for the product page can load
once, when the list is idle.

**Step 4 — Handle the move.** Show a skeleton and pass the abort signal to the
fetch. Then set the title and move focus to the product's heading. Restore the
list's scroll on Back. For that, keep the list data in a
[cache](./server-state.md#the-query-cache), because a list that is still loading
is too short for the old position.

**Step 5 — Protect the review.** While the form has text, ask before an in-app
navigation and add `beforeunload`. Save the draft too, because a phone can
discard the tab without either one firing.

**What this did not solve.** The prefetch rates are assumptions, so measure the
real share of guesses that get used. The first visit is also no faster, since
that depends on rendering and on how much code the app ships.

**The result.** Back undoes product visits and skips filter flips, every URL
survives a reload, and press prefetch costs 20% more requests than none.

## In an interview

**Bring it up when** you design a web app with several views: a shop, an inbox,
a dashboard.

**Say it in one breath:** "A client-side router keeps the page alive and swaps
views, so state survives. In exchange I have to handle history, deep links,
focus, scroll and cancellation, so I'd use the framework's router and check
those five."

**Then offer the alternative.** For mostly reading content, say that a
multi-page site with speculation rules and view transitions is enough, and why.

**Expect these follow-ups:**

- Why does a refresh on a nested URL return 404, and where do you fix it?
- How do you stop an old response from replacing a newer page?
- Push or replace for a search box, a tab strip and a wizard?
- What should a screen reader user experience after a route change?
- Your prefetching tripled API traffic. What do you change?

## Self-check

<details>
<summary>You call <code>history.pushState</code> and nothing re-renders. Why?</summary>

`pushState` only changes the URL and the history list. It does not fire
`popstate`, so the router has to render after its own call. `popstate` covers
the user's moves through history.

</details>

<details>
<summary>A list is filtered through the URL. A user says Back "takes forever" to leave. What happened?</summary>

Each filter change, perhaps each typed letter, pushed an entry. Replace the
current entry instead. The URL still holds the filter, so sharing and reload
keep working.

</details>

<details>
<summary>Your multi-page site reloads fully on every Back. What do you check?</summary>

Whether something keeps it out of the back/forward cache: an `unload` listener,
`Cache-Control: no-store` on the document, or an open connection. Then handle
`pageshow` so that the restored page refreshes stale data.

</details>

## Related

- [Client State](./client-state.md) — decides which parts of the screen belong
  in the URL at all.
- [Server State](./server-state.md) — the cache that lets Back show a list at
  once, and the waterfalls that route loaders avoid.
- [Forms](./forms.md) — drafts and validation for the work you are protecting
  from navigation.
- [Design an Infinite Feed](../interview-problems/infinite-feed.md) — a long
  list whose place must survive a move away and Back.
- [CDNs and Edge Servers](../../system-design/networking-and-security/cdn.md) —
  caching the documents and data that navigation and prefetch ask for.

## Sources

[^sutton]:
    Sutton, Marcy. "What we learned from user testing of accessible client-side
    routing techniques with Fable Tech Labs." Gatsby blog, 2019.
    <https://www.gatsbyjs.com/blog/2019-07-11-user-testing-accessible-client-routing/>

[^rrclick]:
    React Router. "shouldProcessLinkClick" in `lib/dom/dom.ts`, main branch.
    Accessed December 2026.
    <https://github.com/remix-run/react-router/blob/main/packages/react-router/lib/dom/dom.ts>

[^navguide]:
    Thorogood, Sam, Jake Archibald. Chrome for Developers. "Modern client-side
    routing: the Navigation API." Accessed December 2026.
    <https://developer.chrome.com/docs/web-platform/navigation-api>

[^htmlnav]:
    WHATWG. "HTML Standard: the navigate event." Living Standard, accessed
    December 2026.
    <https://html.spec.whatwg.org/multipage/nav-history-apis.html#navigate-event-traverse-can-be-canceled>

[^wknav]:
    WebKit. `Source/WebCore/page/Navigation.cpp`, main branch. Accessed
    December 2026.
    <https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/Navigation.cpp>

[^support]:
    MDN. "browser-compat-data", version 8.1.14, December 2026, entries for
    `NavigateEvent`, `NavigationPrecommitController`, `beforeunload`,
    `speculationrules` and `@view-transition`.
    <https://unpkg.com/@mdn/browser-compat-data@8.1.14/data.json>

[^popstate]:
    MDN. "Window: popstate event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/popstate_event>

[^scroll]:
    MDN. "History: scrollRestoration property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/History/scrollRestoration>

[^spa]:
    React Router. "Single Page App (SPA)." Accessed December 2026.
    <https://reactrouter.com/how-to/spa>

[^unload]:
    MDN. "Window: beforeunload event." 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event>

[^sklinks]:
    Svelte. "Link options." SvelteKit documentation, accessed December 2026.
    <https://svelte.dev/docs/kit/link-options>

[^skload]:
    Svelte. "Loading data." SvelteKit documentation, accessed December 2026.
    <https://svelte.dev/docs/kit/load>

[^prerender]:
    Chrome for Developers. "Prerender pages in Chrome for instant page
    navigations." Accessed December 2026.
    <https://developer.chrome.com/docs/web-platform/prerender-pages>

[^bfcache]:
    web.dev. "Back/forward cache." Updated October 2026.
    <https://web.dev/articles/bfcache>

[^nostore]:
    Pollard, Barry. "Enabling bfcache for Cache-Control: no-store." Chrome for
    Developers, 2024, updated 2025.
    <https://developer.chrome.com/docs/web-platform/bfcache-ccns>

[^vt]:
    Bramus. "Cross-document view transitions for multi-page applications."
    Chrome for Developers, accessed December 2026.
    <https://developer.chrome.com/docs/web-platform/view-transitions/cross-document>
