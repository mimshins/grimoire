---
title: Server State
summary:
  Data a page shows but does not own, and how to cache it, refresh it, and keep
  a late answer from replacing a newer one.
type: concept
status: reviewed
tags: [frontend, caching, concurrency, http]
last-verified: 2026-12-25
aliases: [data fetching, client-side data cache]
terms:
  Server state: "#a-copy-that-goes-stale"
  Request deduplication: "#the-query-cache"
  Query key: "#the-query-cache"
  Stale-while-revalidate (client): "#refreshing"
  Request waterfall: "#waterfalls"
  Request cancellation: "#race-conditions"
  Normalized cache: "#lists-and-pages"
requires:
  - ./client-state.md
---

# Server State

## TL;DR

- Data from a server is a **copy**. Other people can change the original, so the
  page needs rules for when to use the copy and when to fetch again.
- A _query cache_ stores answers under a key. It shares one request between all
  callers, shows the old answer at once, and fetches a new one behind it.
- Answers can arrive in a different order from the requests. Cancel or ignore
  the old ones, or the screen shows results for something the user left behind.
- A _request waterfall_ is a row of requests that could have run together. Start
  requests early, from the route, instead of from each component after it
  appears.
- After a write, say which cached answers are now wrong. A cache cannot guess
  that for you in every case.

## Why it matters

A page shows orders, messages, or prices that live in a database far away. The
obvious code fetches them when a _component_ (a reusable piece of the screen)
appears, and keeps the answer in that component. In React this is a `fetch`
inside an _effect_, which is code that runs after the component is on screen.
Other libraries have the same hook under other names.

That code works on a fast laptop with one user, and then it fails in four ways:

- **Races.** The user types `cat`. The answer for `c` can arrive after the
  answer for `cat` and overwrite it[^react].
- **No cache.** The component disappears and comes back, so it fetches the same
  data again while the user watches an empty box[^react].
- **Waterfalls.** A parent fetches, then draws its children, and only then do
  the children start their own requests[^react].
- **Repetition.** Every component needs loading flags, error handling, and
  cleanup, and each copy can get them wrong[^react].

The React documentation therefore recommends a framework's data loading or a
client-side cache instead[^react]. It adds that the list is not specific to
React, and applies to fetching data as a component appears with any
library[^react].

## How it works

### A copy that goes stale

_Client state_ is data the page itself owns, such as which tab is open or what
you have typed. [Client State](./client-state.md) covers it. _Server state_ is a
copy of data that the server owns. The server can change the original at any
time, reading it takes time and can fail, and a write is only a request.

A copy that may no longer match its original is _stale_. You cannot know whether
it is stale without asking the server, so the page works with a guess. Server
state is therefore a [cache](../../system-design/core-concepts/caching.md), with
two hard questions. How long do you trust an entry, and how do you find out that
it is wrong?

The browser's own HTTP cache, driven by the
[`Cache-Control` header](../../system-design/networking-and-security/cdn.md#http-caching-at-the-edge),
stores responses by URL. A query cache sits above it, inside your JavaScript,
and holds parsed data that your code can read, change, and watch.

### The query cache

A _query cache_ is a map from a key to the last answer and some facts about it.
The _query key_ names the data, so it must contain every input of the request.
`["orders", { status: "open", page: 2 }]` and the same key with `page: 3` are
two entries. TanStack Query, for example, ignores the order of fields inside an
object, but not the order of array items[^tq-keys].

If an input is missing from the key, two different requests share one entry.
Then page 3 shows the rows of page 2. A safe rule is that any variable your
fetch function reads belongs in the key[^tq-keys].

The second job of the map is _request deduplication_. While a request for a key
is in flight, later callers get the same promise and start nothing. SWR, a
data-fetching library, sets the limit by time instead. By default it shares one
request between calls with the same key inside a window of 2 seconds[^swr]. The
server side has the same idea under the name
[request coalescing](../../system-design/reliability/cache-stampede.md#coalescing-inside-one-process).

A library also remembers when each answer arrived, redraws whatever reads the
entry, and removes entries that nobody uses.

### Refreshing

Two separate clocks govern an entry, and mixing them up is a common source of
surprise.

- **Fresh time** is how long the cache trusts an answer without asking again.
  TanStack Query calls it `staleTime`.
- **Kept time** is how long an answer stays in memory after nothing on screen
  uses it. TanStack Query calls it `gcTime`, after _garbage collection_, the
  freeing of unused memory.

As of December 2026, TanStack Query 5 defaults to a `staleTime` of zero and a
`gcTime` of 5 minutes[^tq-defaults]. So every cached answer counts as stale at
once, yet stays available to show for five minutes.

Fresh time decides whether the page asks the server. Kept time decides whether
there is anything to show while it waits. With those defaults, Hana leaves the
order list and returns after 2 minutes. The old rows appear at once, and a
request goes out behind them. If she returns after 10 minutes, the entry is
gone, and she waits in front of a placeholder.

Showing the stale answer while fetching a new one is _stale-while-revalidate_.
HTTP caches can
[do the same](../../system-design/reliability/cache-stampede.md#serving-stale-while-revalidating).
Query libraries make that trade inside the page, with an instant screen now and
a fresher one a moment later. It suits a list of comments. It does not suit a
bank balance that the user is about to act on.

Something has to trigger the refetch. As of December 2026, TanStack Query and
SWR by default refetch data in use when the user returns to the window or
reconnects[^tq-defaults][^swr]. TanStack Query does so only for stale entries,
and it also refetches one when a new component starts to use it[^tq-defaults].
These moments are well timed, because someone is about to look and the data may
be old.

For data that changes while the user watches, you have two more choices:

- **Polling** refetches on a timer, such as SWR's `refreshInterval`. SWR skips
  polls by default while the page is hidden or offline[^swr].
- **Pushed updates** come over a
  [long-lived connection](../../system-design/core-concepts/networking-essentials.md#long-lived-connections).
  On each message you write the new value into the cache entry, or mark the
  entry stale. Marking it stale costs one more request, but it keeps one code
  path for the shape of the data.

[Realtime delivery](../../system-design/networking-and-security/realtime-delivery.md#polling-long-polling-and-push)
compares the transports. After a reconnect, refetch, because messages sent
during the gap may never reach you.

A write needs one more step. _Invalidation_ means marking entries stale because
you know they are wrong. In TanStack Query,
`invalidateQueries({ queryKey: ["orders"] })` marks every key that starts with
`orders`, and refetches the ones on screen[^tq-invalidate]. Keys that go from
general to specific make this prefix rule useful. A request that started before
the write can still carry the old value, so cancel it or ignore it.

To show the change before the server confirms it, you need
[optimistic updates](./optimistic-updates.md).

### Waterfalls

A _request waterfall_ is a request that cannot start until an earlier one ends,
although it did not need to wait. Each step adds at least one round trip to the
server. Requests hidden in nested components cause it, because a child cannot
ask for anything until its parent has drawn it.

React's earlier documentation named three orders of work.[^suspense]

| Order                 | Requests start          | Screen appears            | Weakness                      |
| --------------------- | ----------------------- | ------------------------- | ----------------------------- |
| _Fetch-on-render_     | After a component draws | In steps, with spinners   | Waterfalls                    |
| _Fetch-then-render_   | Before any drawing      | When all data has arrived | The slowest request holds all |
| _Render-as-you-fetch_ | Before any drawing      | At once, filled in parts  | Needs placeholders per part   |

A _route loader_ is a function that the router runs for a URL before it draws
the page for it. Because the URL is known at the moment of the click, the loader
can start every request together. It can put the answers into the query cache,
so the components read them from there.

Whether the loader waits decides the row in the table. React Router 8 waits for
a loader before it draws the route, so a loader that awaits every request gives
fetch-then-render[^rr-load]. For render-as-you-fetch, the loader starts the
requests and returns their promises without awaiting them, and each part of the
page waits for its own data[^rr-load].

You can start even earlier. _Prefetching_ fills the cache before the click, for
example when a pointer rests on a link or the link gets keyboard focus.
[Route prefetching](./client-side-routing.md#loading-before-you-leave) covers
when that pays off. It spends requests on pages the user may never open.

Some waterfalls are real: you need the user's account before you know which team
to load. Then change the API so one request returns both, or make the join on
the server, where each round trip is shorter.
[GraphQL](../../system-design/core-concepts/api-design.md#three-styles-of-contract)
lets one request name nested data, but the server can then meet
[the N+1 problem](../../system-design/data-and-storage/n-plus-one.md#between-services)
instead.

### Race conditions

Requests take different paths and times, so answers can arrive out of
order[^react]. Code that shows each answer as it arrives ends on whichever was
slowest.

```figure
name: search-race
alt:
  A simulated search box. The user types c, then ca, then cat, 100 ms apart, and
  each request takes a chosen time. With the policy "show every answer", a slow
  first answer arrives last and replaces the results for cat.
policy: all
guide:
  - "**Each row** is one request. The bar starts when the letter is typed and
    ends when the answer arrives, on a shared time axis."
  - "**An outlined bar** is not sent or still waiting. **A filled bar** reached the screen. **A dashed bar** was ignored or
    aborted. The thin vertical mark is the current time."
  - "**On screen** shows which query the visible results belong to. The network
    here is simulated, so the same choices always give the same result."
  - "Press **run to end** with the default times: the box says `cat` and the
    results are for `c`. Then change **page does** and run again. Compare
    *ignore old answers* with *never go backwards* and watch what appears
    before the end."
```

_Figure: Without a rule, the slowest request wins the screen, however old it
is._

With the default times, the answers arrive at 250 ms for `ca`, 500 ms for `cat`,
and 600 ms for `c`. So the right results are on screen for 100 ms, and then the
results for `c` replace them and stay. _Ignore old answers_ shows nothing until
500 ms. _Never go backwards_ shows the results for `ca` at 250 ms, then those
for `cat`, and drops `c`.

A page can defend itself in three ways:

- **Ignore old answers.** Keep a flag or a sequence number, and apply an answer
  only if no newer request exists. In React, the effect's cleanup function sets
  the flag[^react].
- **Never go backwards.** Apply an answer only if it is newer than the one on
  screen. Intermediate results then appear, which can feel faster.
- **Abort.** _Request cancellation_ tells the browser to drop a request. An
  `AbortController` creates a _signal_, you pass the signal to `fetch`, and
  `abort()` makes the call fail with an `AbortError`[^fetch]. It works in all
  major browsers, and has done for years[^fetch].

```ts
let controller: AbortController | undefined;

async function search(q: string, show: (names: string[]) => void) {
  controller?.abort(); // the previous answer is no longer wanted
  controller = new AbortController();
  const { signal } = controller;
  try {
    const url = `/search?q=${encodeURIComponent(q)}`;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const names: string[] = await response.json();
    if (!signal.aborted) show(names);
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}
```

Note the `response.ok` check. `fetch` does not fail on a 404 or a 500, only when
the request itself fails or is aborted[^fetch].

Cancelling saves bandwidth and browser work, but it cannot call back a request
that already left. The server may still run it[^rr-race]. So never rely on
`abort()` to undo a write.

A server can stop early only if it notices that the client has gone, and its
code checks for that. Go's HTTP server, for example, cancels the request's
_context_, an object that the handler can watch, when the client's connection
closes[^go].

A query cache avoids most search races by design, because each query has its own
key. A late answer for `c` fills the entry for `c`, while the screen reads the
entry for `cat`. TanStack Query also hands each fetch function a signal. It
cancels the request when the function uses that signal and the query is no
longer needed[^tq-cancel]. React Router cancels the loader requests of a
navigation that a newer navigation interrupts[^rr-race].

[Debouncing](../browser/tasks-microtasks-frames.md#doing-less-later-or-once),
which waits for a pause in typing, sends fewer requests. It does not order them,
so you still need one of the rules above.

### Lists and pages

The same object often appears in several answers: order 17 is in the open list,
in the search results, and on its own detail page. A cache can treat this in two
ways.

A _per-query cache_ stores each answer whole, under its key. It is simple and it
matches what the server sent. However, a rename of order 17 leaves old copies in
every other entry until you invalidate them.

A _normalized cache_ splits answers into objects, stores each object once under
an identifier, and keeps references in the lists. Apollo Client 4, a GraphQL
library, builds the identifier from the object's type name and its `id` or `_id`
field, by default[^apollo]. An update to order 17 then shows everywhere. In
exchange, every object needs a stable identifier, and you have to configure the
exceptions.

Neither design knows which lists a _new_ object belongs to, because that is the
server's filtering and sorting rule. So after a create, you still refetch the
affected lists or insert the item by hand.

[Pagination](../../system-design/core-concepts/api-design.md#pagination) adds a
choice about keys. With one key per page, moving to page 3 finds an empty entry,
and the screen flashes a spinner. Keeping the previous page visible until the
new one arrives removes the flash, and SWR offers it as
`keepPreviousData`[^swr]. An endless feed usually keeps all loaded pages in one
entry. Refreshing it then costs more as the user scrolls, because each page may
need a new request.

### Loading, empty, and failed

A query has more outcomes than "data or not". Design each one:

| Situation                  | What to show                                           |
| -------------------------- | ------------------------------------------------------ |
| First load, nothing cached | A placeholder, if the wait is long enough to notice    |
| Refetch with cached data   | The old data, with a small "updating" mark             |
| Success with no items      | A sentence that says it is empty and what to do next   |
| Failure with nothing       | The error in plain words, with a **Retry** button      |
| Failure with cached data   | The old data, a note that it may be old, and **Retry** |

A _spinner_ is a turning symbol. A _skeleton screen_ draws gray boxes where the
content will go. Nielsen Norman Group, a usability consultancy, advises neither
below 1 second. It suggests a spinner for one small module, a skeleton for a
whole page, and a progress bar beyond 10 seconds[^nng]. That is expert guidance,
and the measurements behind the skeleton's reputation are thin:

- A 2017 test by the agency Viget showed each of 136 people, on a phone, one of
  three animated loading images of equal length. The skeleton group judged the
  wait longest, at 2.82 seconds on average, against 2.41 for a spinner and 2.29
  for a blank screen[^viget]. It was a company's own test with simulated
  screens. It was not peer-reviewed and reports no test of significance.
- A 2018 paper compared skeletons with spinners on a made-up news site.
  Skeletons scored higher on perceived speed, spinner users found an article
  faster at first, and no difference was statistically significant[^mejtoft].

So pick a skeleton when it reserves the space the content will fill, which stops
the page from jumping. Do not count on it to make the wait feel shorter. Either
way,
[tell screen reader users](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
that content is loading or has failed, in text that they can hear.

Retries follow the server's rules:
[retry only what can succeed](../../system-design/reliability/timeouts-and-retries.md#which-failures-to-retry),
with a growing,
[randomized delay](../../system-design/reliability/timeouts-and-retries.md#jitter).
As of December 2026, TanStack Query retries a failed query 3 times with
exponential backoff before it shows the error[^tq-defaults]. Those silent
retries delay the message, and a 404 rarely deserves any. SWR also retries after
errors by default[^swr].

## Trade-offs

| Approach                          | You get                     | You pay                                 |
| --------------------------------- | --------------------------- | --------------------------------------- |
| `fetch` in a component            | No dependency               | Races, caching, and errors by hand      |
| Route loaders only                | Early, parallel requests    | Sharing and refreshing are up to you    |
| Query library (per-query)         | Sharing, freshness, retries | Invalidation rules you maintain         |
| Normalized client (often GraphQL) | One copy of each object     | Identifiers, cache rules, more concepts |

Route loaders are enough when each page shows its own data and a return visit
may wait. Add a query library when several components share an answer, or when
going back should be instant. Normalize when the same objects appear in many
lists and change often, because there invalidation is easiest to get wrong.

The fresh time is the main dial. Zero means a request whenever someone looks,
which costs server load. An hour means few requests, and a wrong value can stay
on screen for an hour or longer, because nothing refetches until something
triggers it. Choose it for each kind of data, from how often it changes and what
a wrong value costs.

## Failure modes

- **A key that omits an input.** One user's, filter's, or language's data
  appears under another. Put every input in the key.
- **Data that survives sign-out.** The cache is in memory and does not know who
  is logged in, so the next user can see the last one's data. Clear it when the
  account changes.
- **Refetch storms.** Many tabs return at once, or thousands of pollers share
  one timer. Add jitter, lengthen the fresh time, or push instead.
- **The edit that vanishes.** A background refetch replaces a form's contents
  while the user types. Copy server data into [form](./forms.md) state when
  editing starts, and do not overwrite it.

## Worked example

**The situation.** An internal project page shows the project header, its tasks,
and its members, from three endpoints. They answer in 200, 300, and 250 ms. The
project ID is in the URL. About 2,000 tabs are open during a working day, and a
task status may be 30 seconds old but not 5 minutes. These are givens of the
exercise.

**Step 1 — Find the waterfall.** The header component fetches the project. When
it has data, it draws the task list, which fetches, and the task list draws the
members panel, which fetches. The three requests run one after another, so the
full page takes 200 + 300 + 250 = 750 ms.

**Step 2 — Start them together.** None of the three needs another's answer,
because the ID comes from the URL. A route loader starts all three at once and
does not wait for them. The header appears at 200 ms, and the page is complete
at the slowest of them, 300 ms.

```mermaid
sequenceDiagram
    accTitle: Requests started together by a route loader
    accDescr: On a click the loader starts three requests at once, so the header arrives at 200 ms and the page is complete at 300 ms.
    participant P as Page
    participant S as Server
    P->>S: project
    P->>S: tasks
    P->>S: members
    S-->>P: project at 200 ms
    S-->>P: members at 250 ms
    S-->>P: tasks at 300 ms
```

_Figure: The total is now the slowest request instead of the sum of all three._

**Step 3 — Draw in parts.** Each panel gets its own placeholder and its own
error with a Retry button, so a failed members call does not blank the tasks.

**Step 4 — Set the clocks.** Tasks get a fresh time of 30 seconds. The header
and the members change rarely, so they get 10 minutes. All three are kept for 30
minutes. A user who goes to another page and returns after 20 seconds sends no
request at all. After 2 minutes, the old tasks appear at once and one request
refreshes them.

**Step 5 — Keep open tabs current.** Polling every 30 seconds from 2,000 tabs is
2,000 / 30 ≈ 67 requests per second if every tab polls. Suppose a quarter of the
tabs are visible and hidden tabs do not poll. That leaves about 17 per second,
which is easy to serve, so polling is enough and a push channel can wait.

**Step 6 — Handle the write.** A user completes a task. The page sends the
change, then invalidates the key `["project", id, "tasks"]`. The header shows a
count of open tasks, so its entry is invalidated too. Forgetting that second key
is the usual bug, and a test should cover it.

**Step 7 — Name what is left.** Another user's change can stay invisible for up
to 30 seconds, plus the time of one request. The header's count of open tasks
can lag much longer, because only the tasks are polled. Two people can still
edit one task at once, and only the server can detect that.

**The result.** The page is complete in 300 ms instead of 750 ms. A return visit
within 30 seconds costs no request. In a visible tab, task data is rarely older
than 30 seconds.

## In an interview

**Bring it up when** a frontend design reads data from a server: a feed, a
[search box](../interview-problems/autocomplete-box.md), a dashboard, or a table
with filters.

**Say it in one breath:** "I treat server data as a cache keyed by the request's
inputs. It serves the old answer while it refetches, shares requests in flight,
and gets invalidated after writes."

**Expect these follow-ups:**

- The user types fast. Which results appear, and how do you know?
- You create an item. Which lists update, and how?
- Would you normalize the cache? What would make you change your answer?
- How would the design change if other users' edits had to appear in a second?

## Self-check

<details>
<summary>A search box aborts the previous request on each keystroke. Has the server been spared that work?</summary>

Not necessarily. The request may already have reached the server, which can run
it to the end. Aborting stops the browser from waiting for and using the answer.

</details>

<details>
<summary>A page renames a project on its detail view, and the sidebar keeps the old name. Why, and what are two fixes?</summary>

The sidebar reads another cache entry that holds its own copy. Either invalidate
the sidebar's key after the write, or use a normalized cache, where both views
point to one project object.

</details>

<details>
<summary>Three components each call an endpoint that takes 100 ms, and each is drawn by the one above after its data arrives. What does the user wait, and what changes it?</summary>

About 300 ms, the sum, plus the time to draw. If no request needs another's
answer, start all three from the route, and the wait is about 100 ms.

</details>

## Related

- [Client State](./client-state.md) — the data the page owns, which does not
  need any of this.
- [Optimistic Updates](./optimistic-updates.md) — showing a write before the
  server confirms it, and undoing it.
- [Client-Side Routing](./client-side-routing.md) — where loaders and
  prefetching start requests.
- [Caching](../../system-design/core-concepts/caching.md) — the same freshness
  and invalidation questions on the server.
- [Cache Stampede](../../system-design/reliability/cache-stampede.md) — sharing
  one recompute, and serving stale, when thousands ask at once.
- [Realtime Delivery](../../system-design/networking-and-security/realtime-delivery.md)
  — polling, streaming, and sockets for data that must arrive quickly.

## Sources

[^react]:
    React. "useEffect: Fetching data with Effects." React reference
    documentation. Accessed December 2026.
    <https://react.dev/reference/react/useEffect>

[^tq-defaults]:
    TanStack. "Important Defaults." TanStack Query documentation, version 5.
    Accessed December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults>

[^tq-keys]:
    TanStack. "Query Keys." TanStack Query documentation, version 5. Accessed
    December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/query-keys>

[^tq-cancel]:
    TanStack. "Query Cancellation." TanStack Query documentation, version 5.
    Accessed December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation>

[^tq-invalidate]:
    TanStack. "Query Invalidation." TanStack Query documentation, version 5.
    Accessed December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/query-invalidation>

[^swr]:
    SWR. "API." SWR documentation, version 2. Accessed December 2026.
    <https://swr.vercel.app/docs/api>

[^fetch]:
    MDN. "Window: fetch() method" and "AbortController." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch>
    <https://developer.mozilla.org/en-US/docs/Web/API/AbortController>

[^rr-race]:
    React Router. "Network Concurrency Management." Documentation, version 8.
    Accessed December 2026. <https://reactrouter.com/explanation/concurrency>

[^rr-load]:
    React Router. "Data Loading" and "Streaming with Suspense." Documentation,
    version 8. Accessed December 2026.
    <https://reactrouter.com/start/data/data-loading>
    <https://reactrouter.com/how-to/suspense>

[^go]:
    Go. "Package net/http: Request.Context." Go standard library documentation.
    Accessed December 2026. <https://pkg.go.dev/net/http#Request.Context>

[^suspense]:
    React. "Suspense for Data Fetching (Experimental)." React 17 documentation.
    <https://17.reactjs.org/docs/concurrent-mode-suspense.html>

[^apollo]:
    Apollo. "Caching in Apollo Client." Apollo Client documentation. Accessed
    December 2026. <https://www.apollographql.com/docs/react/caching/overview>

[^nng]:
    Tankala, Samhita. "Skeleton Screens 101." Nielsen Norman Group, 2023.
    <https://www.nngroup.com/articles/skeleton-screens>

[^viget]:
    Faulkner, Kathryn, and Katherine Olvera. "A Bone to Pick with Skeleton
    Screens." Viget, 19 October 2017.
    <https://www.viget.com/articles/a-bone-to-pick-with-skeleton-screens>

[^mejtoft]:
    Mejtoft, Thomas, Arvid Långström, and Ulrik Söderström. "The effect of
    skeleton screens: Users' perception of speed and ease of navigation." ECCE
    2018 (abstract read through OpenAlex).
    <https://api.openalex.org/works/doi:10.1145/3232078.3232086>
