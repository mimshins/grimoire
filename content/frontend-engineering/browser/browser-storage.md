---
title: Browser Storage
summary:
  The places a web page can keep data on a device, how long each one lasts, and
  why the page must expect that data to be old, wrong or gone.
type: concept
status: reviewed
tags: [storage, caching, performance, concurrency]
last-verified: 2026-12-30
aliases: [client-side storage, web storage]
terms:
  localStorage: "#five-places-to-keep-data"
  sessionStorage: "#five-places-to-keep-data"
  HttpOnly cookie: "#cookies"
  IndexedDB: "#indexeddb"
  Cache API: "#files-and-responses"
  Origin private file system: "#files-and-responses"
  Storage quota: "#quotas-and-eviction"
  Storage partitioning: "#quotas-and-eviction"
  Web Locks API: "#several-tabs-at-once"
requires:
  - ./tasks-microtasks-frames.md
---

# Browser Storage

## TL;DR

- A page has cookies, sessionStorage, localStorage, IndexedDB and file-like
  stores. Choose by size, lifetime, who must read the data, and how soon.
- Web storage (localStorage and sessionStorage) is simple and **synchronous**,
  so every read and write holds up the page. IndexedDB is asynchronous and
  transactional, and its transactions commit on their own when you stop using
  them.
- Stored data is **best-effort** by default. The browser can delete all of it,
  and Safari deletes script-written data after seven days of Safari use without
  interaction on your site.
- All your tabs share most stores. Coordinate them with BroadcastChannel and Web
  Locks, and plan for an old tab that still runs old code.
- You cannot migrate or repair data on a user's device from your server.
  **Validate every value when you read it.**

## Why it matters

Rosa inspects buildings. She types a report in a basement with no network, and
then the tab reloads. A web page forgets everything in memory when it reloads,
so the report is gone unless the app stored it. A theme choice, a login, or a
megabyte of reference data also needs somewhere to live between page loads.

In a browser you choose a store for each piece of data, and the store sits on
somebody else's machine. The user can clear it, the browser can evict it, and a
second tab can change it while your code runs. A wrong choice shows up as a
frozen page, or as an app that crashes on start for one user. Worse, it shows up
as a [lost draft](../components-and-state/forms.md#long-forms-and-drafts), and
no other copy of Rosa's words exists.

## How it works

### Five places to keep data

All of these stores are tied to an _origin_, which is the scheme, host and port
of a page[^quota]. Cookies are the exception, and follow their own rules.

- **Cookies** are small name and value pairs that the browser attaches to HTTP
  requests.
- **sessionStorage** holds string keys and values for one tab, and goes away
  with the tab[^webdev].
- **localStorage** holds string keys and values for the whole origin, and stays
  after the browser closes[^html].
- **IndexedDB** is a database inside the browser. It holds structured objects,
  has indexes, and uses transactions[^idb].
- **File-like stores** are the Cache API, for HTTP responses, and the origin
  private file system, for files[^webdev].

| Store          | Size                  | Lifetime                        | Scope                    | Blocks the calling thread?         | Sent to server?    |
| -------------- | --------------------- | ------------------------------- | ------------------------ | ---------------------------------- | ------------------ |
| Cookie         | 4096 bytes each[^rfc] | Session, or up to a set date    | Host or domain, and path | Yes, in `document.cookie`[^webdev] | Yes, if it matches |
| sessionStorage | 5 MiB[^quota]         | The tab                         | One origin in one tab    | Yes[^webdev]                       | No                 |
| localStorage   | 5 MiB[^quota]         | Until cleared or evicted        | Origin                   | Yes[^webdev]                       | No                 |
| IndexedDB      | Origin quota[^quota]  | Until cleared or evicted        | Origin                   | No[^webdev]                        | No                 |
| Cache API      | Origin quota[^quota]  | Until you delete it, or evicted | Origin                   | No[^webdev]                        | No                 |
| Private files  | Origin quota[^quota]  | Until cleared or evicted        | Origin                   | No[^webdev]                        | No                 |

"Blocks" means that your code waits for the disk work before the next line runs.
That matters on the
[main thread](./tasks-microtasks-frames.md#one-thread-for-everything), the one
thread that also handles clicks and draws the page. A slow read there is a
[long task](./tasks-microtasks-frames.md#long-tasks), and the page does not
respond until it ends. web.dev advises against localStorage for this
reason[^webdev]. A few short strings, such as a theme name, cost little. A large
JSON document that you parse and rewrite on each keystroke costs you twice,
because the parsing blocks too.

localStorage is also out of reach of
[web workers](./web-workers.md#a-second-thread-without-the-page), which are
scripts that run beside the page[^webdev]. Even reading it can throw a
`SecurityError` when the user blocks storage, and a write throws
`QuotaExceededError` when it cannot be stored[^html]. Catch both.

```figure
name: store-picker
alt:
  Choose the size, lifetime, secrecy, tab sharing and start-up needs of a piece
  of data. Each of seven browser stores shows whether it fits, and if not, why.
guide:
  - "**Each row** is one store. The text beside or under its name says whether it
    still fits."
  - "**The reason** is the first requirement that rules the store out. A store
    can fail more than one."
  - "**Fits** means possible, not best. The rules are simplified from the
    sections below, with Safari's seven-day rule applied."
  - "Try **weeks without a visit**, then also try **no script may read it**.
    Watch which single store survives both."
```

_Figure: The requirements remove stores quickly, and some combinations leave
none, so the data belongs on the server._

Set the size to 500 MB, for two days of Rosa's photos, and keep "a browser
restart". Both kinds of cookie and both web storages drop out on size alone.
IndexedDB, the Cache API and private files remain. Now ask for "weeks without a
visit", and those three go too, because the figure applies Safari's seven-day
rule.

### Cookies

A server creates a cookie with a `Set-Cookie` response header, and the browser
returns it in later requests[^cookie]. Without `Max-Age` or `Expires` it is a
_session cookie_, which ends with the browser session. Session restore can bring
it back[^cookie]. The draft that updates the cookie standard says browsers
should cap the lifetime at 400 days[^rfc].

Scope is looser than for other stores. Without a `Domain` attribute the cookie
goes only to the host that set it. With one, every subdomain gets it
too[^cookie]. Cookies also ignore the port, so two services on one host share
them[^rfc].

An **HttpOnly cookie** is one that JavaScript cannot read. The browser still
sends it with requests, including requests that your script starts[^cookie]:

```http
Set-Cookie: __Host-session=opaque-id; Path=/; Secure; HttpOnly; SameSite=Lax
```

`Secure` limits the cookie to HTTPS. The `__Host-` name prefix makes the browser
refuse a cookie that has a `Domain`, so a subdomain cannot plant its own
version[^cookie].

Keep cookies for what the server needs, because anything else makes every
request larger[^quota]. The same automatic sending allows
[cross-site request forgery](../../system-design/security/cross-origin-requests.md#cross-site-request-forgery),
and
[`SameSite`](../../system-design/security/cross-origin-requests.md#cookies-that-stay-home)
limits it. Where to keep a login token is covered in
[Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md#sessions-and-self-contained-tokens).

### IndexedDB

IndexedDB keeps objects in _object stores_, which are like tables where every
record has a key. Every read and write belongs to a _transaction_, a group of
operations that is written completely or not at all[^idb].

#### Transactions end on their own

A transaction accepts new requests only while it is _active_. It is active when
you create it, and again while the browser runs the callback of one of its
requests. It becomes inactive when that task or callback is over. Once no
request is left, the browser commits it[^idb]. You do not have to call
`commit()`.

So a transaction cannot wait for anything outside the database:

```ts
const tx = db.transaction("notes", "readwrite");
const stamp = await fetch("/stamp"); // the transaction commits during the wait
tx.objectStore("notes").put({ id: 1, stamp: await stamp.text() });
// throws InvalidStateError, because the transaction has finished
```

Fetch first, then open the transaction and write. The same applies to timers and
to anything else that resumes your code in a later task.

A successful request does not mean the data is saved. Rosa's app writes a report
and then its six photos in one transaction. The report's request succeeds, but
if the transaction aborts at the last photo, the report is gone as well. Wait
for the transaction's `complete` event before you show "saved", because an abort
rolls back every change in it[^idb]. To lower the risk of losing it in a power
cut, ask for `strict` durability. This is a hint to write to disk before
reporting success, at a cost in speed and battery[^idb].

#### Versions, upgrades and the old tab

A database has an integer version. When your code opens it with a higher number,
the browser runs an `upgradeneeded` event. Only there can you create or delete
object stores and indexes[^idb].

The upgrade cannot start while another tab holds the database open at the old
version. That tab receives a `versionchange` event. If it does not close its
connection, the new tab receives `blocked` and waits[^idb].

```mermaid
sequenceDiagram
    accTitle: A database upgrade with an old tab open
    accDescr: The new tab asks for version 2, the browser asks the old tab to close, and the upgrade runs only after it does.
    participant N as New tab
    participant B as Browser
    participant O as Old tab
    N->>B: open version 2
    B->>O: versionchange
    alt old tab closes
        O->>B: db.close()
        B->>N: upgradeneeded
        N->>B: change stores
        B->>N: success
    else old tab keeps it open
        B->>N: blocked
    end
```

_Figure: The new code cannot force the upgrade, so the old code must already
know how to step aside._

The lower branch is the dangerous one. An old tab without a `versionchange`
handler keeps its connection, so the new tab waits for a database that does not
open. Unless the new code handles `blocked`, nothing tells the user to close the
old one.

```ts
const request = indexedDB.open("field-notes", 2);
request.onupgradeneeded = event => {
  const db = request.result;
  if (event.oldVersion < 1) db.createObjectStore("notes", { keyPath: "id" });
  if (event.oldVersion < 2) {
    request.transaction!.objectStore("notes").createIndex("bySite", "site");
  }
};
request.onblocked = () => show("Close the other tabs of this app to update.");
request.onsuccess = () => {
  const db = request.result;
  db.onversionchange = () => {
    db.close();
    show("A newer version is open. Reload this tab.");
  };
};
```

Here `show` stands for your own visible, announced message. Ship the
`onversionchange` handler in your **first** release, because you cannot add it
to a tab that is already running. The `if` steps let a user jump from any old
version, including none at all.

Upgrades go one way. Code that asks for a lower version than the stored one gets
a `VersionError`[^idb]. If you roll back a release, the old code can no longer
open the database of users who already upgraded.

### Data written by old code

A server migration runs once, over data you can see. Browser data sits on
thousands of devices, and each copy was written by whatever release that user
last ran. Some devices return after a day and others after a year.

This gives
[schema evolution](../../system-design/core-concepts/data-modeling.md#schema-evolution)
a harder form. You can only migrate on the device, when your code next runs
there. So you keep the code that reads every old shape, or you decide to discard
that data.

Treat each stored value like input from a stranger. It may come from an old
release, or from a person editing it in developer tools. It may also come from a
[script injected into your page](../../system-design/security/injection-attacks.md#cross-site-scripting),
which can write anything the page can write.
[A type annotation checks none of this](../frontend-in-practice/types-at-the-edges.md#where-untyped-data-comes-in)
at run time:

```ts
type Draft = { v: 2; text: string; savedAt: number };

function readDraft(raw: string | null): Draft | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { v, text, savedAt } = data as Record<string, unknown>;
  if (typeof text !== "string") return null;
  if (v === 1) return { v: 2, text, savedAt: 0 }; // the old shape had no time
  if (v !== 2 || typeof savedAt !== "number") return null;
  return { v, text, savedAt };
}
```

When the result is `null` for data that the user typed, do not overwrite the
stored string. Keep it under another key, so that a later release can recover
it.

### Files and responses

The **Cache API** stores pairs of a request and its response. It ignores HTTP
caching headers, and an entry stays until you delete it[^cache].
[Service workers](../rendering-and-architecture/offline-first.md#a-proxy-inside-the-browser)
use it to answer requests offline, and a page can call it too[^cache].

The **origin private file system** is a file system that only your origin can
see, apart from the user's own folders. Its fast synchronous handles work only
inside web workers, and it suits file-based content, such as an embedded
database. web.dev reports IndexedDB and both file stores in every modern
browser[^webdev].

### Quotas and eviction

A **storage quota** is the most an origin may hold. IndexedDB, the Cache API and
the private file system share it, and a write past it fails with
`QuotaExceededError`[^quota]. As of December 2026, MDN and WebKit describe these
limits[^quota][^webkit]:

| Browser           | One origin                                     | All origins together |
| ----------------- | ---------------------------------------------- | -------------------- |
| Chromium          | 60% of total disk                              | 80% of total disk    |
| Firefox           | The smaller of 10% of disk and 10 GiB per site | Not stated by MDN    |
| Firefox, persist  | 50% of total disk, at most 8 TiB               | Not stated by MDN    |
| Safari 17 onwards | About 60% of total disk                        | 80% of total disk    |

A _site_ is a registrable domain with its subdomains, so Firefox's 10 GiB is
shared by all of them. Other apps that embed WebKit get about 15% per
origin[^webkit]. The percentages are of total disk size rather than free space,
so a full disk can stop you far below your quota[^quota].

**Eviction** is deletion that neither you nor the user asked for. By default
data is _best-effort_. Under storage pressure the browser deletes whole origins,
least recently used first[^quota]. An origin's data is deleted all at once, so
you never find half a database[^quota]. WebKit leaves cookies out of this
policy[^webkit].

`navigator.storage.persist()` asks for _persistent_ mode, which storage pressure
skips. Firefox asks the user. Safari and most Chromium browsers decide without a
prompt, from how the user has used the site[^quota]. WebKit counts, for example,
whether the site runs from the Home Screen[^webkit]. The promise from
`persist()` resolves to `false` when refused, and the user can still clear
persistent data[^quota].

#### Safari's seven-day rule

WebKit's tracking prevention deletes a site's script-writable data after seven
days without user interaction on that site[^itp]. The exact conditions matter:

- The days are **days of Safari use**, not calendar days[^wk2020]. Interaction
  means a click, a tap or typing, and scrolling does not count[^itp]. Tracking
  prevention must be on[^quota].
- It removes cookies that JavaScript created, IndexedDB, localStorage,
  sessionStorage, media keys, and service workers with their caches[^itp].
- Cookies set by the server are exempt[^quota]. An exception applies when the
  response comes from a disguised third party. WebKit then caps those cookies at
  seven days[^itp].
- A web app added to the Home Screen is exempt for its own domain, and it keeps
  its data apart from Safari's[^itp].

So an offline draft in Safari is safe only until it has been synced. WebKit's
2023 storage post lists this rule among the causes of eviction, and says that a
persistent origin "might" be excluded from eviction[^webkit]. That is no
promise, so do not rely on `persist()` here.

#### Private windows and embedded frames

In a private window the browser may apply a smaller quota, and usually deletes
the data when private browsing ends[^quota]. A 2024 web.dev article puts
Chrome's incognito limit near 5% of disk[^webdev]. Safari gives each private tab
its own temporary session, so two private tabs share nothing[^itp].

**Storage partitioning** splits the storage of embedded content. Your widget in
an `iframe` sees different data on `a.com` and on `b.com`. The browser keys the
data by the top-level site as well as your origin. Chrome has done this by
default since version 115[^chrome], and Firefox since version 103[^firefox].
Safari partitions third-party localStorage and IndexedDB and makes them
temporary[^itp].

### Several tabs at once

Two tabs of your app are two programs that share one disk. Rosa has both open,
and localStorage holds a count of 4 unsynced reports. One tab finishes an upload
just as she saves a new report in the other, and both read 4. The first writes
3, and then the second writes 5. The right count is still 4, but the app says 5.
localStorage gives no lock you can rely on, so an update can be lost in this
way[^html]. A write fires a `storage` event in the _other_ documents that share
the area, not in the writer[^html].

A **BroadcastChannel** sends a message to every tab and worker of the same
origin that opened the same channel name. It sends a copy of an object, and it
stays inside one storage partition[^bc]. It carries news, such as "notes
changed, read them again".

The **Web Locks API** lets one tab or worker at a time hold a named lock. The
lock is held until your callback's promise settles[^locks]. The browser also
releases it when the page unloads, so a closed tab cannot hold it
forever[^lockspec]. It works only in secure contexts (HTTPS), and has been in
all major engines since 2022[^locks].

```ts
const channel = new BroadcastChannel("notes");

await navigator.locks.request("sync-notes", async () => {
  await sendPendingNotes(); // only one tab runs this at a time
});
channel.postMessage({ type: "synced" });
```

The question that separates the two is whether the other tab must _know_ or must
_wait_. A message tells it that something happened, and a lock keeps it out
until the work is done.

A lock protects only code that asks for it, and it has no power over your
server. Another device can send the same note, so the server must still accept a
repeat safely. That property is
[idempotency](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).

## Trade-offs

| Choice                   | You get                               | You pay                                                |
| ------------------------ | ------------------------------------- | ------------------------------------------------------ |
| localStorage             | Three lines of code, read at start    | Blocked thread, strings only, lost updates across tabs |
| IndexedDB                | Size, transactions, indexes, workers  | A callback API, versions and upgrades                  |
| HttpOnly cookie          | Scripts cannot read it                | Sent with requests, forgery defense needed, small      |
| A library over IndexedDB | Promises and easier upgrades[^webdev] | Code to download, and the same transaction lifetime    |
| Keep it on the server    | One copy you can migrate and repair   | Nothing works offline, and a request at start          |

Use localStorage for a few short strings that you can afford to lose. Move to
IndexedDB when the data is large, when two tabs change it, or when a report and
its photos must be saved together. Whatever the user cannot type again also
needs a copy on the server, as soon as there is a network.

Memory is a sixth place. State that may vanish on reload belongs there, and
costs you nothing to migrate.

Any script on your origin can read every store except HttpOnly cookies. Do not
keep what you do not need, and delete it at logout.

## Worked example

**The situation.** A team builds a web app for building inspectors, who often
work without a network. These are givens of the exercise, not a real system:

- An inspector writes about 20 reports a day. Each has 4 KB of text and 6 photos
  of 2 MB.
- The device can be offline for two days.
- The same app is often open in two tabs, on Safari among other browsers.

**Step 1: size the data.** One day of photos is 20 × 6 × 2 MB = 240 MB, so two
days are 480 MB. That is far past the 5 MiB of web storage, so photos go to
IndexedDB or files.

**Step 2: place each item.**

The login session goes in an HttpOnly cookie, the theme in localStorage, and the
app files in the Cache API. New work goes in IndexedDB and then
[syncs to the server](../rendering-and-architecture/offline-first.md#writing-while-offline).
The browser cannot evict the server's copy, so the device is a waiting room for
new work.

Photos are stored as binary objects in IndexedDB beside their report. One
transaction can then save a report and its photos together, or neither. The
private file system would need your own code to keep the two in step.

**Step 3: ask to keep it.** When the first report is saved, call
`navigator.storage.persist()`, and show the answer. Before a photo, call
`navigator.storage.estimate()` and warn when quota minus usage is under one day
of work, or 240 MB. The estimate says nothing about free disk space, so each
write must still handle `QuotaExceededError`.

**Step 4: survive two tabs.** Sync runs inside `navigator.locks.request`, so one
tab uploads at a time. After each upload that tab posts on a BroadcastChannel,
and the other tab reads the list again. Each report gets an ID on the device,
and the server treats a second upload of that ID as the same report.

**Step 5: check the failures.** A release adds a `site` index while an old tab
is open. The old tab closes its connection on `versionchange` and asks for a
reload. A Safari user who browses elsewhere for seven days of use may find an
empty database. Synced reports come back from the server, but unsynced ones are
gone. So the app shows a count of unsynced reports. It also asks Safari users to
add it to the Home Screen before their first report, because data does not move
there with them.

**What this did not solve.** Two people can edit the same report offline, and
storage has no opinion about which edit wins. That needs a
[merge rule](../../system-design/distributed-coordination/conflict-resolution.md).

## In an interview

**Bring it up when** a design asks for offline use, drafts, faster repeat loads,
or "remember this setting".

**Say it in one breath:** "I pick the store by size, lifetime, who reads it and
when. The server keeps the truth, and the device copy is a cache that may be old
or gone."

**Then name the cost.** IndexedDB brings upgrades that old tabs can block, and
data shapes that you must keep reading for a long time.

**Expect these follow-ups:**

- The user has two tabs open while you deploy. What happens?
- A user opens the app after a year. What does your code do with the old data?
- The write fails because the disk is full. What does the user see?

## Self-check

<details>
<summary>Why does a <code>fetch</code> between two writes break an IndexedDB transaction?</summary>

The transaction stays active only during its creation and during the callbacks
of its own requests. While the code waits for the network, control returns to
the event loop. No request is pending, so the browser commits the transaction,
and the next write throws.

</details>

<details>
<summary>A new release needs a new index, and an old tab is open. What must already be true?</summary>

The old tab's code must close its connection on `versionchange`. Otherwise the
new tab gets `blocked` and waits until the old tab closes.

</details>

<details>
<summary>A Safari user returns after two weeks of daily browsing on other sites. What may be gone?</summary>

Everything that script wrote, such as localStorage, IndexedDB, service worker
caches and cookies set by JavaScript. The rule needs seven days of Safari use
without interaction on your site. Server-set cookies and Home Screen apps are
the exceptions.

</details>

## Related

- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md) — why a
  synchronous read delays clicks and frames.
- [Web Workers](./web-workers.md) — where to move heavy storage work, and the
  only place for synchronous file handles.
- [Cross-Origin Requests and CSRF](../../system-design/security/cross-origin-requests.md)
  — what an automatically sent cookie exposes, and `SameSite`.
- [Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md)
  — what a session or token is, before you decide where it lives.
- [Caching](../../system-design/core-concepts/caching.md) — the rules of a copy
  that may be stale.
- [Chat Client](../interview-problems/chat-client.md#solution-3--a-local-database-that-syncs)
  — a design where a local database holds the data and syncs it.

## Sources

[^quota]:
    MDN. "Storage quotas and eviction criteria." Updated January 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria>

[^webkit]:
    Sihui Liu. "Updates to Storage Policy." WebKit, 2023.
    <https://webkit.org/blog/14403/updates-to-storage-policy/>

[^itp]:
    WebKit. "Tracking Prevention in WebKit." Accessed December 2026.
    <https://webkit.org/tracking-prevention/>

[^wk2020]:
    John Wilander. "Full Third-Party Cookie Blocking and More." WebKit, 2020.
    <https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/>

[^html]:
    WHATWG. "HTML Standard", Web storage. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/webstorage.html#webstorage>

[^idb]:
    W3C. "Indexed Database API." Editor's Draft. Accessed December 2026.
    <https://w3c.github.io/IndexedDB/>

[^rfc]:
    Bingler et al. "Cookies: HTTP State Management Mechanism."
    draft-ietf-httpbis-rfc6265bis-22, IETF, 2025.
    <https://datatracker.ietf.org/doc/draft-ietf-httpbis-rfc6265bis/>

[^cookie]:
    MDN. "Set-Cookie header." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie>

[^webdev]:
    Pete LePage and others. "Storage for the web." web.dev, updated 2024.
    <https://web.dev/articles/storage-for-the-web>

[^cache]:
    MDN. "Cache." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Cache>

[^locks]:
    MDN. "Web Locks API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API>

[^lockspec]:
    W3C. "Web Locks API." Editor's Draft. Accessed December 2026.
    <https://w3c.github.io/web-locks/>

[^bc]:
    MDN. "Broadcast Channel API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API>

[^chrome]:
    Google. "Storage Partitioning." Chrome for Developers. Accessed
    December 2026.
    <https://developer.chrome.com/docs/privacy-security/storage-partitioning>

[^firefox]:
    MDN. "State Partitioning." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/State_Partitioning>
