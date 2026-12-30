---
title: Shipping Frontend Assets
summary:
  How to release a web frontend without breaking tabs that are still open, using
  hashed file names, a safe upload order, and old files that stay for a while.
type: concept
status: reviewed
tags: [frontend, deployment, caching]
last-verified: 2026-12-30
aliases: [frontend deployment, static asset deployment]
terms:
  Content hash (file name): "#two-kinds-of-file"
  Immutable asset: "#two-kinds-of-file"
  Version skew: "#tabs-from-last-week"
  Chunk load error: "#a-chunk-that-is-gone"
  Preview deployment: "#previews"
requires:
  - ../web-performance/bundling-and-code-splitting.md
---

# Shipping Frontend Assets

## TL;DR

- Put a hash of each file's content in its name, and let caches keep that file
  for a year. Make browsers check the HTML every time, because the HTML names
  the files.
- Upload the files first and the HTML last. Keep old files for as long as an old
  page can still ask for them.
- A release does not update open tabs. Old code keeps calling your servers, so
  APIs must accept it, or the platform must send it to the old version.
- A lazy-loaded file can fail after a release. Reload only if the server names a
  different build, and only once for that build, so the page cannot loop.
- Everything sent to the browser is public, and a value built into a file cannot
  change without a new build.

## Why it matters

A backend release replaces the program on machines you control. A frontend
program also runs in browsers that loaded it earlier, so a tab from Monday can
still run Monday's code on Friday.

The files arrive separately as well. An HTML document names the scripts and
styles to load, and most apps fetch some
[chunks](../web-performance/bundling-and-code-splitting.md#splitting-by-route-and-by-need)
of code only when a screen needs them. So a release can fail in ways that no
test of the new build shows.

Ana opened the app on Monday and left the tab open. On Friday she clicks
Settings for the first time. Her page asks for Monday's settings chunk, which
Wednesday's release deleted, so the screen never opens. Even if the chunk is
still there, it may send a request that the new server no longer understands.

## How it works

### Two kinds of file

Browsers and [CDNs](../../system-design/networking-and-security/cdn.md), which
are caches close to users, keep copies of files. The
[`Cache-Control`](../../system-design/networking-and-security/cdn.md#http-caching-at-the-edge)
header says for how long. A frontend needs two different rules.

A build tool can put a _content hash_ in a file name, a short fingerprint
computed from the bytes of the file, as in `settings.3f9a1c.js`. When the code
changes, the name changes[^webpack-hash]. The bytes behind one name never
change, so such a file is an _immutable asset_. You can serve it with a long
lifetime:

```http
Cache-Control: max-age=31536000, immutable
```

`max-age=31536000` is one year, and `immutable` tells a cache not to check back
while the copy is fresh[^cache-control]. As of December 2026, Firefox and Safari
on desktop act on `immutable`, and Chrome ignores it[^bcd-immutable]. The long
`max-age` works in all three, so `immutable` is a cheap extra.

The HTML cannot work that way, because users type and bookmark its address.
Serve it with `Cache-Control: no-cache`. Despite the name, a cache may store the
file. It must ask the server before each reuse[^cache-control], and an unchanged
file costs only a short "not modified" answer. The Back button is an exception,
because the browser may then show its stored page without
asking[^cache-control].

Scripts, styles, fonts, and images get hashed names. Other files with fixed
names, such as a configuration file, get the rule for HTML. A file with a fixed
name and a long lifetime is the trap. If `main.js` may be kept for a year, a
returning visitor gets today's HTML and runs last month's script with it. A
purge can clear your CDN, but a browser reuses its fresh copy without asking
anybody[^cache-control].

#### Hash cascades

A file that imports another file contains its name. So when one leaf chunk
changes, its name changes, then the file that imports it changes, and so on up
to the entry file. One edit can make users download many files again[^walton].
An
[import map](../web-performance/bundling-and-code-splitting.md#without-a-bundler)
breaks the chain: code imports a stable name, and one map in the HTML turns it
into the hashed URL[^walton].
[Chunks and caching](../web-performance/bundling-and-code-splitting.md#chunks-and-caching)
covers how to group code.

### Order of a release

The HTML points at the other files, so it must change last:

1. Upload the new hashed files next to the old ones.
2. Switch the HTML to the new version.
3. Much later, delete files that no old page can ask for.

```mermaid
flowchart TD
    accTitle: A safe release order
    accDescr: New hashed files are uploaded first, the HTML is switched second, old files stay for a retention period, and only then are they deleted.
    A["Upload new hashed files"] --> B["Switch the HTML"]
    B --> C["Old files stay"]
    C --> D["Retention period ends"]
    D --> E["Delete old files"]
```

_Figure: A page can only name files that are already there._

Reverse the first two steps and a visitor can get new HTML that names a file
which is still uploading. A "sync" that deletes whatever left the build fails in
another way, because open tabs still name the old files.

Some hosts give each version only its own list of files, as Cloudflare Workers
does with static assets. There you keep old files by including them in the new
release[^cf-skew].

Try the choices below. The figure is a simulation with one main script, one
chunk that loads on demand, and one server.

```figure
name: release-tab
alt:
  Four visitors around one release. Controls for upload order, old files, HTML
  cache time, and file names change which visitors get a working page.
guide:
  - "**Each box** is one visitor, and says when that person arrives relative to
    the release."
  - "**A dashed box** is a visitor whose page breaks. The
    first line of text says how: a missing file, or code from two builds."
  - "**Build 1** is the old release and **build 2** is the new one. `main.v1.js`
    stands for a hashed name."
  - "**Upload first** is the order of the two upload steps, and **HTML cache** is
    how long a browser reuses the page without asking. Scripts stay cached for a
    long time, whatever their names."
  - "Start as it is, then set **Upload first** to scripts and **Old files** to
    kept. Every visitor now works. Then choose fixed file names and watch who
    breaks even with a careful order."
```

_Figure: Scripts first, old files kept, and hashed names together are what get
all four visitors through._

The figure opens with three visitors broken. Ben gets new HTML that names
`main.v2.js`, which is not uploaded yet. Ana and Dee need `settings.v1.js`,
which the release deleted. Upload the scripts first, and three still break. Ben
now gets the old HTML, and its `main.v1.js` is already gone. The order helps
only when the old files stay.

Fixed names fail more quietly. Ana's old page asks for `settings.js` and gets
the code of build 2, and no request fails.

### Tabs from last week

_Version skew_ means that the client and the server run different builds at the
same moment. It has two sources.

The first is the open tab, which may be days old. The second is the release
itself. During a
[rolling update](../../system-design/operations/deployment-strategies.md#recreate-and-rolling-update),
some servers run the old build and some the new one. A browser can get HTML from
a new server and then ask an old server for a new file, which returns a
404[^cloudflare]. Upload every file to one shared store or CDN before any server
takes the new HTML, or keep each user on one version.

#### Keeping a user on one version

Some hosts can keep a user's requests on one version. As of December 2026, they
include:

- **Vercel** offers Skew Protection on its Pro and Enterprise plans. Supported
  frameworks tag their own requests with a deployment ID. By default, a
  deployment stays eligible for 12 hours on Pro and one day on Enterprise,
  counted from its creation. You can raise that limit[^vercel-skew]. So a build
  that stayed current for longer than the limit has no protection once you
  replace it. In Next.js and Astro, your own `fetch()` calls carry no ID, so the
  latest deployment answers them. SvelteKit and Nuxt use a cookie, which covers
  those calls too[^vercel-skew].
- **Cloudflare Workers** offers version affinity for gradual rollouts. Requests
  that carry the same version key reach the same version while the deployment
  configuration stays the same[^cloudflare]. The next change to the rollout can
  move an open page to another version[^cloudflare].
- **Next.js on your own servers** takes a `deploymentId` setting. When client
  and server IDs differ on a navigation, it loads the whole page
  again[^next-host].

Pinning has a limit, set by time or by configuration. It also keeps a buggy or
vulnerable build in use for longer, so read it as a delay, not as a cure.

#### Functions that the client calls

A
[server function](../rendering-and-architecture/streaming-and-server-components.md#calling-the-server-from-a-component)
looks like a local call, but it is a request to an endpoint that the build
generated. After a release, an old tab can call an ID that the new server does
not know[^next-host]. Next.js also encrypts some data that these functions
carry. So all server instances need the same key, or one instance cannot read
what another wrote[^next-host].

#### Asking an old tab to reload

Publish a small `version.json` with the build ID, and compare it with the ID
built into the running code. Good moments to check are a navigation and the
return to a hidden tab. When the IDs differ:

- At the next navigation, load the new page from the server instead of switching
  views in the browser. The user asked to leave anyway.
- If the user stays on one screen, show a real button to reload. Put the message
  in a
  [`role="status"` region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
  so that screen readers announce it.
- Do not reload on your own while a form holds unsaved input. A full reload
  drops state that lives only in memory[^next-host].

### A chunk that is gone

A _chunk load error_ is a failed request for a lazy-loaded file. In code, the
`import()` call rejects. The cause may be a deleted file or a network that fails
for a moment.

Retrying used to be unreliable. The HTML Standard told browsers to remember a
failed load, so a second `import()` of the same URL could fail without a new
request. The standard changed in July 2026[^html-retry]. The fix is in Chrome
156 and Firefox 155[^bcd], and in Safari 27.3[^webkit]. Older versions may need
a page load. A retry also cannot bring back a deleted file.

So the handler should reload only when a reload can help:

```ts
declare const BUILD_ID: string; // written into the script by the build

async function otherBuild(): Promise<string | undefined> {
  try {
    const response = await fetch("/version.json", { cache: "no-store" });
    const { build } = (await response.json()) as { build?: unknown };
    return typeof build === "string" && build !== BUILD_ID ? build : undefined;
  } catch {
    return undefined; // offline, or no valid file
  }
}

// `url` must differ from the current address by more than its #fragment
export async function loadScreen<T>(load: () => Promise<T>, url: string) {
  try {
    return await load();
  } catch (error) {
    const build = await otherBuild();
    const key = `reloadedFor:${build}`;
    if (!build || sessionStorage.getItem(key)) throw error;
    sessionStorage.setItem(key, "yes");
    location.assign(url); // the user asked to go there anyway
    return new Promise<never>(() => {});
  }
}
```

The two checks stop the loop. With no different build, or after one reload for
that build, the wrapper throws again.

The mark is kept per build because, in a rolling release, two servers can name
two builds in turn. A tab on build 8 fails to load a chunk, and `version.json`
says 9. The tab marks 9 and reloads. Now it runs build 9, but its next requests
reach an old server, so the chunk is missing and the answer is 8. It marks 8 and
reloads again. The third time, both marks exist, so it stops. A single "last
build" value would flip between 8 and 9 and keep reloading.

When the wrapper gives up, your
[error boundary](../../software-engineering/code-design/error-handling.md#where-to-handle-it)
shows a message and a button that loads the page again. Use this wrapper for
navigation. For a chunk behind a dialog, show the button and let the user
choose, because a reload would lose what they typed.

Build tools may offer a hook. Vite emits a `vite:preloadError` event when a
dynamic import fails[^vite-build].

> [!WARNING]
> A single-page app often answers every unknown path with `index.html`. Exclude
> the asset folder from that rule. Otherwise a missing script returns HTML with
> status 200, and a cache may keep that wrong answer under the script's name.

A
[service worker](../rendering-and-architecture/offline-first.md#caching-strategies)
adds another cache, which can serve last week's HTML. Offline-First explains
which strategy avoids that, and how to
[get out of a bad release](../rendering-and-architecture/offline-first.md#getting-out-of-a-bad-release).

### Old code, new API

Every build that can still run is a client of your API. Treat it like a mobile
app that you cannot force to update:

- Make changes additive, as in
  [changing the contract](../../system-design/core-concepts/api-design.md#changing-the-contract).
- To remove a field, first release a frontend that no longer reads it. Wait out
  the retention period, then remove it from the server.
- Add to the server before you release a frontend that depends on the addition.
- Decide what the server answers to a build that is too old. A clear "please
  reload" status is better than a parsing error.

A rename shows why the order matters. The server first sends both `name` and
`fullName`, and then a frontend that reads `fullName` ships. Ana's tab still
reads `name`, and it still works. If the server drops `name` that same day, her
page has no name to show.

The compiler cannot help, because it checks each build alone. See
[Types at the Edges](./types-at-the-edges.md).

### Rolling back

A rollback is easy when old files stay: switch the HTML back, and `no-cache`
makes browsers see it on their next page load. Keep the files of the bad release
too, because some tabs still run it. Your API has to keep serving those tabs, so
compatibility runs in both directions. A frontend rollback also leaves behind
whatever the new code wrote to [browser storage](../browser/browser-storage.md).

To turn off one feature without a release, use a
[feature flag](../../software-engineering/delivery/feature-flags.md). To expose
a release to a few users first, see
[canary releases](../../system-design/operations/deployment-strategies.md#canary-releases).
A canary frontend needs the same user to stay on the same version, or the skew
above happens on every click.

### What ships inside the files

#### Settings fixed at build time

Many tools copy environment variables into the JavaScript while they build.
Next.js does this for names that start with `NEXT_PUBLIC_`, and the built app no
longer reacts to later changes[^next-env]. The same value goes to every visitor
who downloads the script[^next-env].

So a secret in such a variable is a published secret. A prefix like that says
"send this to browsers". Keep private keys on a server, and see
[how secrets leak](../../system-design/security/secrets-management.md#how-secrets-leak).

Build-time values also mean one build per environment. If you want to test one
build and then promote those exact files, read public settings at run time. The
server can write them into the HTML, or the app can fetch a small configuration
file. That costs a request or a server step, and the app must check the values
before it uses them.

#### Source maps

A [source map](./monitoring-real-users.md#readable-stack-traces) turns built
code back into readable code. webpack's documentation advises against exposing
it to normal users[^devtool], so upload it to your error tool instead.

#### Integrity hashes

_Subresource Integrity_ is an `integrity` attribute on a `<script>` or `<link>`
tag that holds a hash of the expected file. The browser does not run or apply a
file that does not match, and a file from another origin needs CORS, the
cross-origin permission check[^sri]. It protects you when someone tampers with a
file on its host, as long as nobody tampers with the HTML that holds the hash.
Check that your build tool also covers chunks that load later.

### Previews

A _preview deployment_ is a full copy of the app, built for one branch or pull
request and served at its own address. Reviewers can click through a change
before it ships. It is also a public web server unless you say otherwise, so
ask:

- **Who can open it?** Require sign-in, and check that your host does. A
  `noindex` header only asks search engines to leave the page out. Vercel, for
  example, adds it to previews by default, but not on a custom branch
  domain[^vercel-preview].
- **Whose code gets built?** A build runs the author's code with your build
  settings. By default, Vercel asks a team member to approve a pull request from
  a fork before it deploys[^vercel-fork].
- **What data and secrets does it use?** Give previews their own, so that an
  unfinished change cannot write to production.
- **Which origins trust it?** A rule that allows every preview address in your
  production API, or a cookie shared with a preview subdomain, hands that trust
  to unreviewed code. See
  [cross-origin requests](../../system-design/security/cross-origin-requests.md).

## Trade-offs

| Way to handle open tabs        | Good at                          | Costs                                             |
| ------------------------------ | -------------------------------- | ------------------------------------------------- |
| Keep old files                 | Simple, works on any file host   | Storage. Does nothing for changed APIs            |
| Pin each client to its version | Files and APIs match             | Old servers stay up, and fixes reach tabs later   |
| Detect and reload              | Users reach the new code quickly | Lost in-memory state, and code you have to test   |
| One server renders every page  | Little client code to go stale   | Forms and actions can still be old. More requests |

A sensible default combines the first and third rows with compatible APIs. Add
pinning when client and server change together too often for that.

## Worked example

**The situation.** A web app releases 4 times each working day. Users keep it
open for up to 3 days. A CDN may serve HTML for up to 60 seconds after a change.
The team wants to be able to return to any release from the last 14 days. Each
release adds 2 MB of changed files. These are givens of the exercise.

**Step 1 — Decide when the clock starts.** A tab can load a build one moment
before it is replaced. So count from the time a build is _replaced_, not from
the time it was released.

**Step 2 — Derive the retention.** An old build's files are needed for two
reasons:

- An open tab: the stale HTML time plus the longest session, which is 60 seconds
  plus 3 days.
- A rollback: 14 days.

The files must satisfy both, so keep them for the longer one, 14 days after
replacement. Without the rollback rule, about 3 days would be enough.

**Step 3 — Size it.** 14 days hold about 10 working days, so about 40 releases.
At 2 MB each, the old files take about 80 MB.

**Step 4 — Delete safely.** Delete by release record, not by file age. A vendor
file that has not changed for months is old and still in use. So delete a file
only when no release from the last 14 days, and not the current one, lists it.

**Step 5 — Cover what files cannot.** A field can leave the API 14 days after
the frontend stops reading it, because a rollback can bring back code that reads
it. The server rejects a build that was replaced more than 3 days ago, and a tab
that runs it gets the reload prompt.

**Step 6 — Check the failure.** A laptop wakes after a month. It asks for a
chunk that is gone, the import fails, `version.json` shows a different build,
and the page loads once. If the laptop is still offline, the check fails and the
error boundary shows a retry button.

**What this did not solve.** A tab that never navigates runs old code until the
server turns it away. The result is that such a tab keeps working for at least 3
days after a release replaces its build. The exception is a request for
something that changed incompatibly.

## In an interview

Bring this up when a design has a web client and someone says "we deploy many
times a day". Say it in this order:

"The HTML is checked every time and names files with content hashes, which are
cached for a year. Files go up before the HTML, and old ones stay longer than
the longest session. Open tabs are old clients, so APIs stay compatible, and a
failed chunk load triggers one reload if the server names a different build."

Then expect:

- _How long do you keep old files?_ Longest session plus stale HTML time, or the
  rollback window if that is longer.
- _A secret is in the bundle. What now?_ Revoke it first, because downloaded
  copies stay out there.

## Self-check

<details>
<summary>Why can a file with a content hash be cached for a year, but not the HTML?</summary>

A changed file gets a new name, so the old name always means the same bytes. The
HTML keeps its address, and it is what tells the browser which names are
current.

</details>

<details>
<summary>Scripts are uploaded before the HTML, and the upload deletes the previous files. What breaks?</summary>

Old HTML that is still live, or already in a tab, names files that are gone. A
new visitor before the HTML switch and an open tab after it both get a 404.

</details>

<details>
<summary>Your host pins clients to their deployment. Do APIs still need to be compatible?</summary>

Usually yes. Pinning ends after a time limit or a configuration change, may not
cover your own requests, and never covers clients of other teams or services.

</details>

## Related

- [Bundling and Code Splitting](../web-performance/bundling-and-code-splitting.md)
  — where chunks and their names come from.
- [CDNs and Edge Servers](../../system-design/networking-and-security/cdn.md) —
  cache keys, lifetimes, and purging.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — how traffic moves to a new version.
- [Offline-First Web Apps](../rendering-and-architecture/offline-first.md) — the
  extra cache a service worker adds.
- [API Design](../../system-design/core-concepts/api-design.md) — changing a
  contract without breaking callers.

## Sources

[^webpack-hash]:
    webpack contributors. "Caching." webpack documentation. Accessed
    December 2026. <https://webpack.js.org/guides/caching/>

[^cache-control]:
    MDN contributors. "Cache-Control header." MDN Web Docs, 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control>

[^walton]:
    Philip Walton. "Cascading Cache Invalidation." philipwalton.com, 2019.
    <https://philipwalton.com/articles/cascading-cache-invalidation/>

[^cloudflare]:
    Cloudflare. "Version affinity." Cloudflare Workers documentation, 2026.
    <https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/version-affinity/>

[^cf-skew]:
    Cloudflare. "Version skew and static assets." Cloudflare Workers
    documentation, 2026.
    <https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/>

[^bcd-immutable]:
    MDN contributors. "browser-compat-data: http.headers.Cache-Control." GitHub.
    Accessed December 2026.
    <https://github.com/mdn/browser-compat-data/blob/main/http/headers/Cache-Control.json>

[^vercel-skew]:
    Vercel. "Skew Protection." Vercel documentation, 2026.
    <https://vercel.com/docs/skew-protection>

[^next-host]:
    Vercel. "How to self-host your Next.js application." Next.js documentation.
    Accessed December 2026. <https://nextjs.org/docs/app/guides/self-hosting>

[^html-retry]:
    WHATWG. "Don't cache HTTP errors in the module map." HTML Standard, pull
    request 10327, 2026. <https://github.com/whatwg/html/pull/10327>

[^bcd]:
    MDN contributors. "browser-compat-data: javascript.operators.import."
    GitHub. Accessed December 2026.
    <https://github.com/mdn/browser-compat-data/blob/main/javascript/operators/import.json>

[^webkit]:
    Kiet Ho and others. "WebKit Features for Safari 27.3." WebKit blog, 2026.
    <https://webkit.org/blog/18661/webkit-features-for-safari-27-3/>

[^vite-build]:
    Vite contributors. "Building for Production: Load Error Handling." Vite
    documentation. Accessed December 2026. <https://vite.dev/guide/build>

[^next-env]:
    Vercel. "Environment Variables." Next.js documentation, 2026.
    <https://nextjs.org/docs/app/guides/environment-variables>

[^devtool]:
    webpack contributors. "Devtool." webpack documentation. Accessed
    December 2026. <https://webpack.js.org/configuration/devtool/>

[^sri]:
    MDN contributors. "Subresource Integrity." MDN Web Docs. Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Subresource_Integrity>

[^vercel-preview]:
    Vercel. "Environments: Are Vercel preview deployments indexed by search
    engines?" Vercel documentation, 2026.
    <https://vercel.com/docs/deployments/environments>

[^vercel-fork]:
    Vercel. "Deploying GitHub projects with Vercel." Vercel documentation.
    Accessed December 2026. <https://vercel.com/docs/git/vercel-for-github>
