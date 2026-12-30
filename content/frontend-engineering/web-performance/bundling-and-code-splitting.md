---
title: Bundling and Code Splitting
summary:
  A build step that joins modules into files the browser can fetch quickly, and
  cuts them apart so a page downloads only the code it needs now.
type: concept
status: reviewed
tags: [frontend, performance]
last-verified: 2026-12-30
aliases: [JavaScript bundling, bundler, code splitting]
terms:
  ES module: "#why-files-are-joined"
  Bundle: "#why-files-are-joined"
  Tree shaking: "#dropping-what-nobody-uses"
  Side effect (module): "#dropping-what-nobody-uses"
  Dynamic import: "#splitting-by-route-and-by-need"
  Lazy loading (code): "#splitting-by-route-and-by-need"
  Vendor chunk: "#chunks-and-caching"
  Parse and compile cost: "#the-cost-after-download"
  Import map: "#without-a-bundler"
requires:
  - ./core-web-vitals.md
---

# Bundling and Code Splitting

## TL;DR

- A browser learns that a module needs another only after it reads the first
  one. A _bundler_ reads all of them at build time and joins them, which removes
  those round trips.
- _Tree shaking_ drops unused code. It needs imports that a tool can read
  without running the program, and it must keep anything that does work when
  loaded.
- _Code splitting_ cuts the output at `import()`, so the first visit downloads
  one part and later actions fetch the rest.
- Script costs more than its download. The browser also has to parse, compile
  and run it, and it runs on the same thread that answers the user.
- Split by route first, then by rare and heavy features. Keep a size budget in
  CI, because the weight comes back one dependency at a time.

## Why it matters

You write a web app as hundreds of small files, plus packages that other people
wrote. The browser can load them as they are, but it finds them one level at a
time. It fetches a file, reads its imports, and only then asks for the next
ones.

Joining everything into one file removes that waiting. It creates a new problem,
because a visitor to the login page now downloads the code for every other page.

Real pages carry a lot of script. In the July 2025 crawl of the Web Almanac, the
median mobile page loaded 646 KB of JavaScript as transferred, usually
compressed. One page in ten loaded 1,910 KB or more. The median mobile page also
had 251 KB of unused JavaScript, counted after decompression[^almanac]. A
bundler and its splitting rules decide how much of that each visit pays, in
[loading](./core-web-vitals.md#loading) time and in
[response](./core-web-vitals.md#responding) time.

## How it works

### Why files are joined

An _ES module_ is a JavaScript file that names what it needs with `import` and
what it offers with `export`. ES stands for ECMAScript, the standard that
defines JavaScript. These statements form the _module graph_: each file is a
node, and each import is an edge.

A browser can follow that graph on its own. It cannot know that `main.js` needs
`router.js` until `main.js` has arrived, so a chain of four files takes four
round trips. This is an _import waterfall_.
[HTTP/2 and HTTP/3](../../system-design/core-concepts/networking-essentials.md#http11-http2-and-http3)
send many requests over one connection, which helps with files the browser
already knows about. They do not tell it about files it has not discovered yet.

Follow one chain: `main.js` imports `router.js`, which imports `dashboard.js`,
which imports `dates.js`. With a given round trip of 100 ms, that chain waits at
least 400 ms. If the browser knew all four names at the start, the requests
could leave together, and the wait could shrink to about 100 ms.

You can list the files early with `<link rel="modulepreload">`, which fetches a
module, then parses and compiles it before anything imports it. The browser may
fetch that module's own imports too, but only listing each one guarantees it in
every browser. MDN marks the feature Baseline, meaning all major engines have
had it, since September 2023[^modulepreload].

A _bundler_ solves the problem earlier, at build time, and its output file is a
_bundle_. The steps are much the same in every tool:

```mermaid
flowchart TD
    accTitle: What a bundler does
    accDescr: Starting at the entry file, the bundler turns each file into JavaScript, follows its imports into a graph, removes unused code, groups modules into chunks, then minifies and writes them.
    A[Start at the entry file] --> B[Turn each file<br/>into JavaScript]
    B --> C[Follow its imports<br/>into a graph]
    C --> D[Drop unused code]
    D --> E[Group modules<br/>into chunks]
    E --> F[Minify and write<br/>hashed files]
```

_Figure: The bundler does at build time the discovery that a browser would do
over the network._

A _chunk_ is one output file. _Minifying_ makes it smaller without changing what
it does: it removes whitespace, rewrites syntax into shorter forms, and renames
local variables. It can break code that depends on the source text, such as code
that reads a function through `.toString()`[^esbuild]. The server or
[CDN](../../system-design/networking-and-security/cdn.md) then
[compresses](../../system-design/networking-and-security/compression.md) the
result, which is a separate saving. The hashed name is a fingerprint of the
content, and deploying such files safely belongs to
[shipping frontend assets](../frontend-in-practice/shipping-frontend-assets.md).

The build also picks a _target_, the oldest browsers the output must run in. An
older target forces the tool to rewrite new syntax into longer old forms. As of
December 2026, Vite 8 targets Chrome and Edge 111, Firefox 114 and Safari 16.4
by default. It rewrites syntax only, so a missing function needs a separate fill
called a
[polyfill](../frontend-in-practice/browser-support.md#syntax-and-missing-functions)[^vite-build].
A newer target gives smaller output, but too new a target gives some visitors a
syntax error, so choose it from your own traffic.

### Dropping what nobody uses

_Tree shaking_ is removing exports that no module uses. It relies on the static
form of `import` and `export`: the names are fixed in the source, so a tool can
follow them without running anything[^webpack].

_CommonJS_, the older module format of Node.js, loads with a `require()` call
and exports by assigning to an object. A call can sit inside an `if`, and its
argument can be a variable, so a tool often cannot tell what is used. esbuild's
documentation says that its tree shaking works with ES modules and not with
CommonJS[^esbuild]. webpack can drop some simple CommonJS modules since version
5.113[^webpack]. Either way, prefer the ES module build of a package when it has
one.

A _side effect_ of a module is something it does just by being loaded, such as
changing a global object or applying a stylesheet. The bundler must keep such a
module even when no export is used. Because a tool cannot always prove that code
is harmless, it keeps what it is unsure about. You can give it two hints:

- `"sideEffects": false` in `package.json` says that unused files of the package
  can be skipped. A list names the files that must stay.
- A `/*#__PURE__*/` comment says that one function call can be removed if its
  result is unused[^webpack].

Both hints are promises that nobody checks. A new file with a side effect, under
an old `false`, can vanish from the build and break the app[^esbuild].

Omar maintains a package of date helpers that is marked `false`. He adds a file
that registers the German month names when it loads, and imports it only for
that. No module uses an export of it, so the build may leave it out, and German
users lose their month names. Take care with stylesheets that are imported only
for their effect, because the list must name them[^webpack].

A _barrel file_ is an `index.js` that only re-exports other files, so that you
can write `import { Button } from "./ui"`. A tool must open the barrel and
usually everything behind it to learn what `Button` is. If any of those files
has a side effect, it also ships. Some icon and component libraries have up to
10,000 re-exports in one barrel[^vercel]. Importing from the file that defines
the function avoids the question.

### Splitting by route and by need

A _dynamic import_, written `import("./settings")`, returns a promise for a
module. Bundlers treat it as a cut: the module and whatever only it needs go
into a separate chunk. Fetching code this way, when something asks for it, is
_lazy loading_.

The first cut is by _route_, meaning one URL or screen of the app. A visitor to
the dashboard does not download the settings screen. The second cut is by need,
for a heavy feature that few visits use, such as a text editor behind an "Edit"
button.

Change the imports below, and watch which modules end up in which chunk.

```figure
name: chunk-graph
alt: A graph of five modules. Three of the imports can be static, dynamic or unused, and a list shows the chunks that result and what the first load downloads.
guide:
  - "**Boxes** are modules with a toy size. The line inside names the chunk, and a heavy outline marks the first load."
  - "**A solid line** is a static import, **a dashed line** is a dynamic import, and **a dotted line** is an import whose names nobody uses."
  - "**Chunk A** loads first, and other chunks wait for the `import()` named under them. **The side effect box** makes `chart` do work when loaded."
  - "**The model is simplified**: modules needed by the same entry points share a chunk, and no runtime code is added."
  - "Try this: set both imports from `main` to dynamic, and watch `dates` get a chunk of its own. Then set `settings imports chart` to unused and tick the box."
```

_Figure: One static import is enough to pull a module into the first load._

The figure opens with every import static, so all 235 KB load first. Make
`main imports settings` dynamic, and `settings` leaves with `chart`, which takes
150 KB off the first load. `dates` stays, although `settings` needs it too,
because `home` still imports it statically.

The same holds in a real app. If any file in the first load imports the editor
statically, the `import()` elsewhere saves nothing.

Lazy loading moves a wait to the moment of the click. You can start the download
earlier, when the user shows intent by pointing at or focusing the control:

```ts
const load = () => import("./editor");
const button = document.querySelector<HTMLButtonElement>("#edit")!;
// Errors are ignored here, and the click reports them.
const warmUp = () => void load().catch(() => {});

button.addEventListener("pointerenter", warmUp, { once: true });
button.addEventListener("focus", warmUp, { once: true });
button.addEventListener("click", async () => {
  try {
    const { openEditor } = await load();
    openEditor();
  } catch {
    document.querySelector("#status")!.textContent = "The editor did not load.";
  }
});
```

The button is a real `<button>`, so keyboard users get the early fetch through
`focus`. `#status` should be a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
so that a screen reader announces the failure, for example with `role="status"`.
A touch screen has no hover, so it gains only the short moment before the click.
A router can do the same for links, which is
[route prefetching](../components-and-state/client-side-routing.md#loading-before-you-leave).

### Chunks and caching

Splitting also decides what a returning visitor downloads again. When one file
changes, its hashed name changes, and the browser fetches that file anew. In a
single bundle, a one-line fix therefore costs the whole bundle.

A _vendor chunk_ holds code from third-party packages, which changes less often
than your own. Keeping it apart lets it stay cached across your deploys. The
cost is that upgrading one package invalidates the whole vendor chunk.

webpack 5 shows what an automatic rule looks like. These are its production
defaults. It splits on-demand code that is shared or comes from `node_modules`,
when the new chunk would exceed 20 KB before minifying and compressing. It also
limits parallel requests to 30[^splitchunks]. These are heuristics of one tool,
so treat them as a starting point.

Splitting can go too far. webpack's documentation notes that each extra chunk
adds scheduling, header, cache lookup, parsing and evaluation work, even over
HTTP/2[^splitchunks]. Compression suffers too, because each response is
compressed alone and cannot reuse what another file already said. In
`scripts/experiments/bundling-and-code-splitting.ts`, 200 generated modules take
7,874 bytes as one Brotli file, 12,819 as 20 files and 34,614 as 200. The toy
code is very repetitive, so trust the trend and not the ratio.
[Compression dictionaries](../../system-design/networking-and-security/compression.md#dictionary-compression)
can win some of that back.

Two kinds of hidden weight show up in the same chunks:

- **Duplicate packages.** Two dependencies can ask for version ranges of a third
  that the installer resolves to different copies. `npm find-dupes` lists what
  `npm dedupe` could merge without changing your direct version ranges[^npm].
- **One library that pulls many.** A short `import` can bring a large graph. In
  Vercel's 2023 measurement, importing from `lucide-react` loaded 1,583 modules
  in development. Rewriting the import to skip the barrel cut that to
  333[^vercel].

A bundle report, which draws each chunk by size, is how you find both. Two
copies also mean two sets of global state, which can break a library. Separately
deployed
[micro-frontends](../rendering-and-architecture/micro-frontends.md#sharing-without-coupling)
meet this often.

### The cost after download

An image and a script of the same transferred size do not cost the same. The
browser decodes an image into pixels. A script it must decompress, then parse,
compile and execute[^almanac]. The work of parsing and compiling is the _parse
and compile cost_.

V8, the engine in Chrome, reported in 2019 that faster parsing had left download
and execution time as the main costs. Much parsing and compiling had moved off
the
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
and Chrome can cache compiled code for repeat visits[^cost]. Execution stays on
the main thread, where a
[long task](../browser/tasks-microtasks-frames.md#long-tasks) delays clicks and
typing. The post also stresses that low-end and high-end phones differ hugely in
how fast they run the same code[^cost].

So measure the size after decompression too, because that is what the engine
reads. The same 2019 post also advised splitting a bundle above roughly 50 to
100 KB, without saying whether that meant compressed size[^cost]. Treat it as a
dated starting point, and measure.

Splitting delays code, and only deleting removes it. Rendering choices can also
remove script from the page, as
[hydrating less](../rendering-and-architecture/hydration-and-islands.md#hydrating-less)
does.

### Without a bundler

Browsers support ES modules, so a small site can ship its files as written. An
_import map_ is a JSON block that tells the browser which URL a name stands for,
written as
`<script type="importmap">{"imports": {"dates": "/v/dates.js"}}</script>`.

The map must come before the modules that use its names, and it does not apply
inside workers. MDN marks it Baseline since March 2023[^importmap]. An import
map resolves names. It does not remove unused code, minify, or shorten a
waterfall.

Development servers use native modules differently. Vite bundles your
dependencies once, then serves your source files as separate ES modules,
transforming each when the browser asks. Startup stays fast because nothing
builds the whole app first. Its documentation still recommends bundling for
production, because nested imports add round trips. It also says that very large
codebases can load slowly in development for that reason, and that a bundled
development mode is being explored[^vite-why].

## Trade-offs

| Choice                  | You gain                             | You pay                                    |
| ----------------------- | ------------------------------------ | ------------------------------------------ |
| One bundle              | No waterfall, best compression       | The first visit downloads everything       |
| Split by route          | A smaller first load                 | A wait on the first visit to each route    |
| Split by feature        | Rare code stays off the common path  | A wait at the click, unless you prefetch   |
| Vendor chunk            | Package code stays cached on deploys | One upgrade refetches all of it            |
| Many tiny files         | Fine-grained caching                 | Worse compression and more per-file work   |
| No bundler, import maps | No build step, simple to debug       | Waterfalls, unused exports and full source |

Start with the route split, because only people who open a route wait for it.
Split a feature out of its route when it is both heavy and rare. A small feature
that most visitors use should stay in the route's chunk, because its split adds
a wait and saves almost nothing.

Prefetching is a trade too. Fetching code that the user never opens spends their
data, and it competes with files the page needs now.
[Loading priorities](./loading-priorities.md#telling-it-early) covers that
ordering.

Lazy chunks also add ways to fail. A route that loads one chunk, then another,
then its data, is a new waterfall, so start those requests together.

An open tab can also outlive its files. Lena opens the dashboard at 9:00. At
9:30 a deploy replaces the reports chunk with one under a new hashed name, and
the old file is deleted. She clicks Reports at 10:00. Her tab still asks for the
old name, the file is gone, and the `import()` rejects. Handle that rejection,
or her click can appear to do nothing.

## In practice

The tools changed a lot recently, mostly by moving from JavaScript to languages
that compile to native code. As of December 2026:

- **Vite 8**, released in March 2026, uses Rolldown, a bundler written in Rust,
  for builds. It replaced a pair of tools, esbuild and Rollup, and the team
  reports builds up to 10 to 30 times faster than with Rollup[^vite8]. That is
  the vendor's own benchmark.
- **Turbopack**, written in Rust, is the default bundler in Next.js
  16[^turbopack].
- **Rspack 2.0**, released in April 2026, is a Rust bundler that aims to stay
  compatible with the webpack ecosystem[^rspack].

webpack, Rollup and esbuild remain in use, and the concepts above carry across
all of them. Speed of the tool affects your team, while the size of the output
affects your users. Compare both when you choose.

A _size budget_ is a limit that fails the build when output grows past it. Run
it in
[continuous integration](../../software-engineering/delivery/continuous-integration.md),
so that the change that added the weight is the one that fails.

## Worked example

**The situation.** An internal analytics app has a dashboard, which everyone
opens, and a reports screen, which some people open. Today the build makes one
file. The team wants the dashboard's first visit to download at most 135 KB of
script. All sizes are compressed, and they are givens of the exercise.

| Part                                  |  KB | Who needs it              |
| ------------------------------------- | --: | ------------------------- |
| Framework                             |  45 | Every screen              |
| App shell and router                  |  25 | Every screen              |
| Dashboard                             |  30 | Dashboard                 |
| Reports screen                        |  35 | Reports                   |
| Charting library                      | 110 | Reports                   |
| Text editor                           | 130 | "Add note" on Reports     |
| Icon library, through its barrel      |  60 | 4 KB of it is really used |
| Date library, the app's version       |  20 | Every screen              |
| Older date library, via the chart one |  18 | Reports, as a second copy |

**Step 1: measure.** One bundle holds all of it, 473 KB. On a given 1.6 Mbit/s
link the transfer alone takes 473 × 8 ÷ 1,600 = 2.37 seconds.

**Step 2: split by route.** The reports screen moves behind `import()`. The
dashboard now needs 45 + 25 + 30 + 60 + 20 = 180 KB. Somebody who opens the
dashboard and then reports still downloads 473 KB in total.

**Step 3: load the editor on demand.** The 130 KB editor gets its own
`import()`, warmed on hover and focus. The dashboard does not change, and the
total with reports falls to 343 KB.

**Step 4: fix the barrel.** Importing the icon files directly, or using the ES
module build with a correct `sideEffects` field, leaves 4 KB of 60. The
dashboard falls to 124 KB, under the budget.

**Step 5: remove the duplicate.** The team upgrades the chart library to a
version that accepts the app's date library. The total with reports falls to 269
KB.

```chart
type: bar
title: Script downloaded after each step
subtitle: Compressed KB, from the givens of the exercise
unit: " KB"
labels: ["One bundle", "Split by route", "Editor on demand", "Direct icon imports", "One date library"]
series:
  - name: Dashboard
    values: [473, 180, 180, 124, 124]
  - name: Dashboard, then reports
    values: [473, 473, 343, 287, 269]
source: "`scripts/experiments/bundling-and-code-splitting.ts`."
```

_Figure: Route splitting helps the common screen most. The editor and date
library steps help only a visit that goes on to reports._

**Step 6: hold the line.** A check in CI compresses the built files and fails
when the dashboard exceeds its limit. The file names are simplified here,
because a real build lists the hashed names in a manifest file.

```ts
import { readFileSync } from "node:fs";
import { brotliCompressSync } from "node:zlib";

// What the dashboard's first visit downloads.
let bytes = 0;
for (const file of ["main.js", "dashboard.js"]) {
  bytes += brotliCompressSync(readFileSync(`dist/${file}`)).length;
}
console.log(`dashboard: ${(bytes / 1000).toFixed(1)} of 135 KB`);
if (bytes > 135_000) process.exitCode = 1;
```

Raising a limit is allowed, and it should be a reviewed change with a reason.

**What this did not solve.** The bytes left still have to run, so the team
should measure [response times](./core-web-vitals.md#lab-and-field) on a real
phone. Nothing here speeds up the data requests that fill the dashboard.

**The result.** The dashboard's first visit fell from 473 KB to 124 KB, and its
transfer time from 2.37 to 0.62 seconds on the given link.

## In an interview

**Bring it up when** the question is about slow first loads, a large single-page
app, or a frontend design with a rarely used heavy feature.

**Say it in one breath:** "A bundler removes the import waterfall and dead code.
Then I split by route, lazy load the heavy and rare parts, and fetch them on
intent. A size budget in CI keeps it that way."

**Then name the cost.** Each split adds a wait somewhere and a way to fail,
because a lazy chunk can fail to load. Too many chunks also compress worse.

**Expect these follow-ups:**

- HTTP/2 multiplexes requests, so why bundle at all?
- You added `import()` and the main bundle did not shrink. Why?
- How would you find what makes the bundle large?
- What happens to an open tab when you deploy?

## Self-check

<details>
<summary>A library is imported for one function, and all of it ships. Name three causes.</summary>

The package is CommonJS, so the tool cannot tell what is used. Its files have
side effects, or are not marked as free of them. A barrel file connects the one
function to everything else.

</details>

<details>
<summary>You moved the editor behind <code>import()</code>, and the first load did not change. What do you check?</summary>

Look for a static import of the editor, or of something that imports it, in the
first load. A shared constant or a re-export in a barrel is enough.

</details>

<details>
<summary>Why is 100 KB of script worse than 100 KB of image?</summary>

The image is decoded into pixels. The script is decompressed, parsed, compiled
and run. Running happens on the main thread, which delays the user's input.

</details>

## Related

- [Core Web Vitals](./core-web-vitals.md) — the measures that tell you whether a
  smaller bundle helped people.
- [Loading Priorities](./loading-priorities.md) — the order in which the browser
  fetches your chunks among everything else.
- [From HTML to Pixels](../browser/html-to-pixels.md#async-defer-and-modules) —
  when a script tag blocks the page.
- [Client-Side Routing](../components-and-state/client-side-routing.md) — the
  routes that splitting follows.
- [Request and Response Compression](../../system-design/networking-and-security/compression.md)
  — the other half of the transfer size.
- [Software Supply Chain](../../system-design/security/software-supply-chain.md)
  — the other risk of every dependency you bundle.

## Sources

[^almanac]:
    Barret, Richard, and Jamie Indigo. "Page Weight." The Web Almanac, HTTP
    Archive, 2025. <https://almanac.httparchive.org/en/2025/page-weight>

[^cost]:
    Osmani, Addy, and Mathias Bynens. "The cost of JavaScript in 2019." V8
    blog, 2019. <https://v8.dev/blog/cost-of-javascript-2019>

[^modulepreload]:
    MDN. "rel=modulepreload." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/modulepreload>

[^importmap]:
    MDN. "script type=importmap." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap>

[^vite-why]:
    Vite. "Why Vite." Accessed December 2026. <https://vite.dev/guide/why>

[^vite-build]:
    Vite. "Building for Production: Browser Compatibility." Accessed
    December 2026. <https://vite.dev/guide/build>

[^vite8]:
    Vite. "Vite 8.0 is out!" 2026. <https://vite.dev/blog/announcing-vite8>

[^turbopack]:
    Next.js. "Turbopack API Reference." Accessed December 2026.
    <https://nextjs.org/docs/app/api-reference/turbopack>

[^rspack]:
    Rspack. "Announcing Rspack 2.0." 2026.
    <https://rspack.rs/blog/announcing-2-0> and "Introduction," accessed
    December 2026. <https://rspack.rs/guide/start/introduction>

[^webpack]:
    webpack. "Tree Shaking." Accessed December 2026.
    <https://webpack.js.org/guides/tree-shaking/>

[^splitchunks]:
    webpack. "SplitChunksPlugin." Accessed December 2026.
    <https://webpack.js.org/plugins/split-chunks-plugin/>

[^esbuild]:
    esbuild. "API." Accessed December 2026. <https://esbuild.github.io/api/>

[^vercel]:
    Ding, Shu. "How we optimized package imports in Next.js." Vercel, 2023.
    <https://vercel.com/blog/how-we-optimized-package-imports-in-next-js>

[^npm]:
    npm. "npm-dedupe." npm CLI documentation. Accessed December 2026.
    <https://docs.npmjs.com/cli/v12/commands/npm-dedupe>
