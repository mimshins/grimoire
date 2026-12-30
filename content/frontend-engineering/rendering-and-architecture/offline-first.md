---
title: Offline-First Web Apps
summary:
  A web app that opens and saves work from the device first, using a service
  worker and local storage, so a slow or missing network does not stop the user.
type: concept
status: reviewed
tags: [frontend, caching, availability]
last-verified: 2026-12-25
aliases: [service worker, progressive web app, PWA]
terms:
  Service worker: "#a-proxy-inside-the-browser"
  Service worker lifecycle: "#install-wait-activate"
  Cache-first: "#caching-strategies"
  Network-first: "#caching-strategies"
  Outbox (client): "#writing-while-offline"
  Background Sync: "#writing-while-offline"
  Local-first software: "#local-data-as-the-source"
requires:
  - ../browser/browser-storage.md
---

# Offline-First Web Apps

## TL;DR

- A _service worker_ is a script that sits between your pages and the network.
  It answers their requests from a cache, the network, or both.
- Pick a strategy per kind of request. Files whose names change with their
  content can come from the cache first. HTML usually needs the network first.
- A new worker waits until no page uses the old one. Forcing it through can
  leave an old page running on new files.
- Save writes on the device before you send them, send each with an idempotency
  key, and show what is not yet on the server.
- Plan the way out before the first release. A broken worker keeps answering
  until the browser gets a replacement.

## Why it matters

A normal web page needs the network for its HTML, scripts, data, and saves.
Omar, a building inspector, fills in a report in a basement with no signal. He
presses Save and gets an error page or an endless spinner. The form he just
filled in can be lost.

An _offline-first_ app treats the device as the first place to read from and
write to, and the network as something that catches up later. The same design
also helps on a slow network, because nobody waits for a file that the device
already has. The price is a second program on the user's device. A mistake in it
can outlive the deploy that fixed the server.

## How it works

### A proxy inside the browser

A _proxy_ is a program that stands between a client and a server and can answer
in the server's place. A service worker is a proxy of that kind, running inside
the browser. It is a [web worker](../browser/web-workers.md), so it runs beside
the page and cannot touch the page's elements[^spec].

A page registers the script once. From then on, the requests of each page that
the worker _controls_ raise a `fetch` event in the worker[^lifecycle]. The
handler can answer with `respondWith()`, or do nothing and let the request go to
the network as usual.

Three rules limit what it sees:

- **HTTPS only.** Service workers and their pages must be served securely, and
  browsers may allow `localhost` for development[^spec]. A script that can
  rewrite responses would be a prize for anyone who could inject it on the way.
- **Scope.** A worker controls only pages under its _scope_, a URL path. The
  default is the folder of the script, so `/app/sw.js` controls `/app/` and not
  `/`. A server can allow a wider scope with the `Service-Worker-Allowed`
  header[^spec].
- **No permanent process.** The browser may stop the worker whenever it has no
  event to handle[^spec]. So a global variable is not storage. Keep state in
  [IndexedDB](../browser/browser-storage.md#indexeddb) or the
  [Cache API](../browser/browser-storage.md#files-and-responses), and pass the
  promise of unfinished work to `event.waitUntil()`.

### Install, wait, activate

The browser checks for a new version of the script when the user navigates to a
page in scope. Any change in its bytes makes it a new worker[^lifecycle]. That
worker passes through these states, called the _service worker lifecycle_.

```mermaid
flowchart TD
    accTitle: Service worker lifecycle
    accDescr: A new worker installs, waits while pages still use the old worker, then activates. A failed install discards it and the old worker stays.
    D[Script bytes changed] --> I[Installing<br/>fill the new cache]
    I -->|a download fails| X[Discarded<br/>old worker stays]
    I -->|success| W[Waiting]
    W -->|no page uses<br/>the old worker| A[Activating<br/>delete old caches]
    W -->|skipWaiting| A
    A --> F[Active<br/>handles fetch]
```

_Figure: A new version is ready long before it is in use, and `skipWaiting` is
the shortcut past that wait._

1. **Install.** The new worker downloads the files it needs into a new cache.
   `cache.addAll()` rejects if any one download fails, and then the whole
   install fails[^cookbook]. The old worker keeps serving, so you never get half
   a release.
2. **Wait.** The old worker still controls the open pages, and the new one waits
   for all of them to close. A reload is not enough, because the old page is
   still there until the new response arrives[^lifecycle].
3. **Activate.** No page uses the old worker now, so this is the safe moment to
   delete its caches[^lifecycle].

The wait exists so that one version of your code runs at a time, over one
version of your stored data[^lifecycle]. On a first visit there is nothing to
wait for, but the page that registered the worker is still not controlled. It
becomes controlled on the next load, unless the worker calls `clients.claim()`
to take over open pages[^lifecycle].

#### What skipWaiting risks

`self.skipWaiting()` activates the new worker without waiting for pages to
close. The open pages were loaded by the old version, and the new worker now
handles their later requests. If that can break them, do not call
it[^lifecycle].

Omar has had the app open since morning. Its photo dialog lives in a script that
the page loads only when he opens the dialog. At noon he opens a second tab, and
the browser finds a new worker, which skips the wait and deletes the old cache.
Back in the first tab, he opens the dialog, and the old page asks for the old
file name. The cache no longer has that file. The server
[may no longer have it](../frontend-in-practice/shipping-frontend-assets.md#a-chunk-that-is-gone)
either, and in that case the dialog fails to open.

Bundler documentation describes this error after a deploy, when a host removes
the previous assets[^vite].

A safer design lets the user choose:

1. The page finds a worker in `registration.waiting` and shows a button that
   says a new version is ready.
2. A click sends that worker a message with `postMessage()`, and the worker
   calls `skipWaiting()`.
3. The page reloads on the `controllerchange` event.

Only the tab where the user clicked should reload, so that unsent typing in
other tabs survives. Those tabs now run old code under a new worker, so keep the
previous release's cache until the release after it.

### Caching strategies

A _strategy_ is the order in which the worker tries the cache and the
network[^cookbook]. Four cover most requests.

| Strategy               | Order                                                   | Good for                                   | What it costs                            |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------ | ---------------------------------------- |
| Cache-first            | Cache, and the network only on a miss                   | Files with a content hash in the name      | A change under the same name goes unseen |
| Network-first          | Network, and the cache if that fails                    | HTML, and data that should be fresh        | A slow network makes the user wait       |
| Stale-while-revalidate | Cache at once, and the network updates it for next time | Avatars and other things that may lag      | The user sees the previous version       |
| Network only           | The worker does nothing                                 | Writes, payments, anything never to replay | Nothing works offline                    |

_Cache-first_ is safe for `app.3f9a1c.js` because a new build has a new name, so
the old name never needs a new body. _Network-first_ has a weak spot on a poor
connection, where the request neither succeeds nor fails for a long
time[^cookbook]. A time limit fixes that: after a few seconds the worker serves
the saved copy and lets the request finish in the background.

```figure
name: offline-strategies
alt:
  One request under four strategies. The reader chooses a good, slow, or missing
  network and whether an older copy is cached, and each strategy shows what the
  user gets, how long it takes, and what the cache holds afterwards.
network: slow
guide:
  - "**Network** sets how long the server takes to answer. The times are givens
    of this model, not measurements. Gone means the request fails at once."
  - "**Cache holds an older copy** is the state after an earlier visit and a
    newer release. Without it, this is a first visit."
  - "**The bar** is the wait. **OLD, NEW, or ERROR** is what the user sees now,
    and the text then says what the next visit finds in the cache."
  - "Try the slow network with an old copy. Then untick the box, and watch every
    strategy fall back to the same wait."
```

_Figure: A strategy only has a choice to make when the device already holds a
copy._

The figure opens on the slow network, with an old copy saved. Cache-first and
stale-while-revalidate look the same now, because both show the old copy at
once. They differ on the next visit, when only the second one holds the new
copy. Plain network-first shows the new copy after 8 seconds. With the limit,
the user gets the old copy after 3 seconds and the cache still gets the new one.

Network-first with a time limit takes the most care. Call it through
`event.respondWith()` for page loads that use `GET`.

```ts
async function networkFirst(event: FetchEvent, limitMs: number) {
  const cache = await caches.open("pages");
  const fresh = fetch(event.request);
  // Saving runs beside the answer, so a full disk cannot fail the page.
  const saving = fresh.then(async response => {
    if (response.ok) await cache.put(event.request, response.clone());
  });
  // Keeps the worker alive while a late answer is still being saved.
  event.waitUntil(saving.catch(() => {}));

  const saved = await cache.match(event.request);
  if (!saved)
    return fresh.catch(
      async () => (await caches.match("/offline.html")) ?? Response.error(),
    );
  const late = new Promise<Response>(done => setTimeout(done, limitMs, saved));
  const answer = fresh.then(
    response => (response.status >= 500 ? saved : response),
    () => saved,
  );
  return Promise.race([answer, late]);
}
```

#### Old HTML and missing scripts

HTML names the scripts it needs. If the worker serves last week's HTML from its
cache, the page asks for last week's file names. Any of them that is neither
cached nor still on the server fails, and the user may see a blank page.

So cache the HTML together with every file it names, and switch them as one set.
Fetching HTML network-first avoids the fault only while the network answers in
time. The code above saves the HTML alone, so its saved copy can name files that
the device does not have. Keeping old files on the server for some weeks
protects old tabs in both designs.

#### Precaching and its size

_Precaching_ means downloading a fixed list of files during install. Tools build
that list at build time, with a hash for any file whose name does not already
carry one. An update then downloads only the entries that changed[^precache].

Every visitor pays for the list, including one who reads a single page. Precache
the shell, meaning the files the app cannot start without, and an offline page.
Let other files enter the cache when they are first used, and do not precache
every size of every image[^precache].

### Writing while offline

Reading from a cache is the easy half. A write that fails must not disappear, so
the app keeps a _client outbox_. This is a list in IndexedDB of requests that
the server did not confirm yet. It is the browser's cousin of the
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
on the server.

Omar's tablet sends his report, and the server files it. Then the signal drops
before the response arrives. The tablet cannot tell that apart from a request
that never arrived, so it sends again, and the server files a second report.

To prevent that, give each write an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
when the user makes it, and store the key with the item. The second attempt then
carries the key of the first, so the server can recognize it. The server must
remember keys for longer than a device can stay offline. A key only catches
repeats of one write. It does not help when two people edit the same record.

The function that empties the outbox sends the oldest item first and stops at
the first temporary failure, which keeps the order. A
[Web Lock](../browser/browser-storage.md#several-tabs-at-once) stops two tabs
from sending the same items together.

```ts
type Queued = { key: string; url: string; body: string; refused: boolean };
interface Outbox {
  oldestFirst(): Promise<Queued[]>;
  remove(key: string): Promise<void>;
  markRefused(key: string): Promise<void>;
}

async function drain(outbox: Outbox): Promise<void> {
  await navigator.locks.request("outbox", async () => {
    for (const item of await outbox.oldestFirst()) {
      if (item.refused) continue;
      const { status, ok } = await fetch(item.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": item.key,
        },
        body: item.body,
      }); // throws when offline
      if (ok) await outbox.remove(item.key);
      else if ([401, 408, 409, 429].includes(status) || status >= 500)
        throw new Error(`try again later: ${status}`);
      else await outbox.markRefused(item.key); // the user has to see this
    }
  });
}
```

A status 401 is on the retry list because a session can expire while a device is
away. Ask the user to sign in, and keep the items. A 409 is there because a
server may use it while the
[first attempt is still running](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).
So report a real edit conflict with a different status, such as 412.

#### Background Sync

_Background Sync_ lets a page register a task that runs in the service worker
when the browser is online, even if the page is closed. The browser may retry a
failed attempt, and it says when it will not try again[^bgsync].

As of December 2026 it works in Chromium browsers only. Firefox and Safari do
not have it, and Mozilla's published position on it is negative[^status].
_Periodic_ background sync is Chromium-only too[^status]. So call `drain()` when
the app starts, when the page becomes visible again, and on the `online` event.
Treat Background Sync as an extra chance.

#### Being online is not proof

`navigator.onLine` can be `true` on a local network with no internet access. MDN
calls it inherently unreliable and advises using it only for hints[^online]. Use
the `online` event as a reason to try, and only a response from your server as
proof.

#### Telling the user what is saved

A user who sees "Saved" will close the laptop. Say which of three states each
item is in: saved on this device, sent, or refused. Put the state in text next
to the item, and announce changes in a
[status region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced).
Keep each refused item until the user deals with it. An
[optimistic update](../components-and-state/optimistic-updates.md) that looks
final while it sits in a queue misleads people.

Local storage can also be removed by the browser, so read
[quotas and eviction](../browser/browser-storage.md#quotas-and-eviction) before
you promise that unsent work is safe.

### Local data as the source

So far the server holds the truth and the device holds copies. _Local-first
software_ swaps those roles. The copy on the device is the primary one, and
servers hold secondary copies that help you reach the data from several
devices[^localfirst]. Kleppmann and colleagues set out seven ideals for it,
among them that the network is optional and that users keep ownership of their
data[^localfirst].

A _sync engine_ is the library that moves changes between the local database and
the server. A key difference between engines is how they settle two changes to
one thing:

- **Last write wins.** Cloud Firestore resolves several changes to one document
  this way[^firestore]. It is simple, and one of the changes is gone. While both
  are offline, Omar marks a fire door `clear` and his colleague Lena marks it
  `blocked`. If Omar's change counts as the last, Lena's warning vanishes.
- **The server replays your change.** Replicache records the named function and
  its arguments, runs it again on the server, and then
  [rebases](../components-and-state/optimistic-updates.md#rebasing-on-the-truth)
  unconfirmed changes on the server's state[^replicache]. The server stays the
  authority. Replicache itself is in maintenance mode as of December
  2026[^replicache].
- **The data merges by itself.**
  [CRDTs](../../system-design/distributed-coordination/conflict-resolution.md#data-types-that-always-agree)
  are data types built for that.

In their CRDT prototypes, the essay's authors saw the stored change history grow
into a performance problem[^localfirst]. Syncing whole files is
[its own problem](../../system-design/interview-problems/file-sync.md).

### Installing and push

A _progressive web app_ (PWA) is a web app that can be installed, with its own
icon and window. It is served over HTTPS and has a _web app manifest_, a JSON
file with the name, icons, start URL, and display mode. A service worker is not
required[^install]. As of December 2026, Chrome, Edge, and Safari on desktop can
install a site even without a manifest[^install]. Firefox does not install from
a manifest[^install]. Since version 143, though, it can run a site on Windows as
a web app pinned to the taskbar[^firefox]. On iPhone and iPad the user adds the
site from the Share menu[^webkit]. The `beforeinstallprompt` event, which lets a
page show its own install button, exists only in Chromium[^status].

**Push messages** let your server wake the worker to show a notification when no
tab is open. All three engines support push[^status], but on iPhone and iPad it
works only for a web app added to the Home Screen. The app may ask for
permission only in response to a user action such as a tap[^webkit]. Ask when
the user wants the feature, and keep the app working if they refuse.

### Getting out of a bad release

A worker that answers with broken files can prevent your fix from ever loading.
You repair the server, but the worker answers before the request gets there. The
way out is the update check. The browser fetches the worker script for it, and
by default ignores HTTP caching headers[^lifecycle].

Keep a _kill switch_ ready: a replacement script at the **same URL**, with no
`fetch` handler, so every request goes to the network again[^killswitch].

```ts
declare const self: ServiceWorkerGlobalScope;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) await caches.delete(name);
      const pages = await self.clients.matchAll({ type: "window" });
      for (const page of pages) void page.navigate(page.url);
    })(),
  );
});
```

It leaves IndexedDB alone, so the outbox survives. The forced reload loses
whatever was typed but not saved, which is acceptable only in an emergency.

Do not rely on deleting `sw.js`. A failed update leaves the current worker in
place[^lifecycle], although Safari 27 removes the registration when the main
script is missing[^safari]. A `Clear-Site-Data: "storage"` header can unregister
workers, but not in every browser, and it erases local data as
well[^killswitch].

## Trade-offs

| Level                        | What the user gets                   | What you take on                         |
| ---------------------------- | ------------------------------------ | ---------------------------------------- |
| HTTP caching only            | Fast repeat loads of unchanged files | Little, and nothing offline to promise   |
| Offline page                 | A clear message in place of an error | A worker, its updates, a kill switch     |
| Cached shell and data        | The app opens and shows old data     | Versioned caches, stale content          |
| Queued writes                | Work is kept and sent later          | Keys, retries, refusals, visible status  |
| Local-first with sync engine | Every action works on the local copy | A data model for merging, and migrations |

Go only as far down as the need goes. A news site gains from an offline page. A
form that somebody fills in underground needs queued writes. A shop checkout
should usually refuse to pretend, because prices and stock can change while the
order waits.

## Worked example

**The situation.** Building inspectors fill in reports on a tablet, often in
basements with no signal. The givens of the exercise are 400 inspectors and 6
releases a month. The app shell is 544 KB, and there are 40 reference photos of
500 KB each. A report must never be lost or filed twice.

**Step 1 — Choose what to precache.** The shell is the HTML, the scripts, the
styles, a font, icons, and the form templates. A normal release changes only the
HTML and the app script, which are 144 KB together. If each update downloads all
544 KB, the fleet moves about 1,306 MB a month. Reusing unchanged files by hash
brings that to about 346 MB. The photos would add 20 MB to every first install,
so cache each one when an inspector first opens it. The script
`scripts/experiments/offline-first.ts` derives these numbers.

**Step 2 — Choose a strategy per request.**

| Request                | Strategy                                      | Reason                                              |
| ---------------------- | --------------------------------------------- | --------------------------------------------------- |
| Page navigation        | Network-first, 3 s limit, then precached HTML | Fresh when possible, and the fallback has its files |
| Hashed scripts and CSS | Cache-first                                   | The name changes when the content does              |
| Reference photos       | Cache-first, with the version in the name     | Large and rarely changed                            |
| Today's job list       | Network, saved to IndexedDB                   | The page shows the time of the copy                 |
| Submitting a report    | Outbox                                        | It must survive no signal                           |

**Step 3 — Queue the report.** Write it to IndexedDB with a new key before any
network call, then show "Saved on this tablet". If the answer to a send gets
lost, the tablet sends the same key again and one report exists. Run `drain()`
on start, on return to the app, and on `online`, and add Background Sync where
the browser has it. The server keeps keys for 90 days, a given chosen to outlast
any tablet left in a van.

**Step 4 — Release safely.** Offer the update with a button, and hide the button
while a form holds unsaved text. Ship a new report format so that the server
still accepts the old one, because queued reports were written by old code.

**Step 5 — Name what this did not solve.** Two inspectors can still edit one
building record, and the outbox just sends both changes. That needs a version
check on the server or a merge rule, chosen from
[conflicts and CRDTs](../../system-design/distributed-coordination/conflict-resolution.md).

## In an interview

**Bring it up when** users work on poor networks, the app should open like an
installed one, or losing typed work would be costly.

**Say it in one breath:** "A service worker serves the shell from a cache and
picks a strategy per request. Writes go to an outbox in IndexedDB with
idempotency keys. The UI shows what has not reached the server, and I keep a
no-op worker ready."

**Expect these follow-ups:**

- A user has had a tab open since last week and you deploy. What happens?
- A response gets lost. What stops a duplicate write?
- How do queued writes get sent in Safari, without Background Sync?
- Two devices edited the same record offline. Who wins, and who decided?

## Self-check

<details>
<summary>You deploy a new worker and reload the page. Why does the old one still answer?</summary>

The new worker waits until no page uses the old one. During a reload the old
page stays until the new response arrives, so the old worker never has zero
pages. All its pages must close, or the new worker must call `skipWaiting()`.

</details>

<details>
<summary>Why is cache-first safe for a hashed script and risky for HTML?</summary>

A hashed name gets a new name when the content changes, so a cached body is
never wrong for its name. HTML keeps one URL while its content changes, so
cache-first would keep serving old HTML that names old files.

</details>

<details>
<summary>What must a kill-switch worker have, and what must it lack?</summary>

It must be served from the same URL as the broken worker and activate at once.
It must have no `fetch` handler. It should also leave unsent user data alone.

</details>

## Related

- [Browser Storage](../browser/browser-storage.md) — where the outbox and the
  cached files live, and when the browser may delete them.
- [API Design](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  — the server's half of a safe retry.
- [Conflicts and CRDTs](../../system-design/distributed-coordination/conflict-resolution.md)
  — what to do when two offline copies both changed.
- [Design a Chat Client](../interview-problems/chat-client.md) — a local
  database that syncs, inside a whole design.

## Sources

[^spec]:
    W3C. "Service Workers." Candidate Recommendation Draft, 11 December 2026.
    <https://www.w3.org/TR/service-workers/>

[^lifecycle]:
    Archibald. "The service worker lifecycle." web.dev. Accessed December 2026.
    <https://web.dev/articles/service-worker-lifecycle>

[^cookbook]:
    Archibald. "The offline cookbook." web.dev. Accessed December 2026.
    <https://web.dev/articles/offline-cookbook>

[^vite]:
    Vite. "Building for Production," Load Error Handling. Accessed
    December 2026. <https://vite.dev/guide/build>

[^precache]:
    Chrome for Developers. "workbox-precaching" and "Precaching dos and don'ts."
    Accessed December 2026.
    <https://developer.chrome.com/docs/workbox/modules/workbox-precaching> and
    <https://developer.chrome.com/docs/workbox/precaching-dos-and-donts>

[^bgsync]:
    WICG. "Web Background Synchronization." Draft specification. Accessed
    December 2026. <https://wicg.github.io/background-sync/spec/>

[^status]:
    Web Platform Status. "Background sync," "Periodic background sync," "Push
    messages," and "beforeinstallprompt." Accessed December 2026.
    <https://webstatus.dev/features/background-sync>,
    <https://webstatus.dev/features/periodic-background-sync>,
    <https://webstatus.dev/features/push>, and
    <https://webstatus.dev/features/beforeinstallprompt>

[^online]:
    MDN. "Navigator: onLine property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Navigator/onLine>

[^localfirst]:
    Kleppmann, Wiggins, van Hardenberg, McGranaghan. "Local-first software: You
    own your data, in spite of the cloud." Onward! 2019.
    <https://www.inkandswitch.com/essay/local-first/>

[^firestore]:
    Google. "Access data offline." Cloud Firestore documentation. Accessed
    December 2026.
    <https://firebase.google.com/docs/firestore/manage-data/enable-offline>

[^replicache]:
    Rocicorp. "How Replicache Works" and the Replicache home page. Accessed
    December 2026. <https://doc.replicache.dev/concepts/how-it-works> and
    <https://replicache.dev/>

[^install]:
    MDN. "Making PWAs installable." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable>

[^firefox]:
    Mozilla. "Firefox 143.0 Release Notes." 2025.
    <https://www.firefox.com/en-US/firefox/143.0/releasenotes/>

[^safari]:
    WebKit. "WebKit Features for Safari 27.0." 2026.
    <https://webkit.org/blog/18325/webkit-features-for-safari-27-0/>

[^webkit]:
    WebKit. "Web Push for Web Apps on iOS and iPadOS." 2023.
    <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/>

[^killswitch]:
    Chrome for Developers. "Removing buggy service workers." Accessed
    December 2026.
    <https://developer.chrome.com/docs/workbox/remove-buggy-service-workers>
