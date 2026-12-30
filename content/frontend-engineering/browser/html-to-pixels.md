---
title: From HTML to Pixels
summary:
  How a browser turns HTML, CSS, and scripts into a painted page, and which
  files make it wait before the first paint.
type: concept
status: reviewed
tags: [performance, browser, frontend, security]
last-verified: 2026-12-30
aliases: [critical rendering path, browser rendering pipeline]
terms:
  DOM: "#from-bytes-to-a-tree"
  CSSOM: "#styles-become-a-second-tree"
  Render-blocking resource: "#what-blocks-the-first-paint"
  Parser-blocking script: "#what-blocks-the-first-paint"
  Preload scanner: "#async-defer-and-modules"
  Render tree: "#the-frame"
  Renderer process: "#inside-the-browser"
---

# From HTML to Pixels

## TL;DR

- The browser reads HTML as it arrives and builds a tree of objects called the
  DOM. Broken markup is repaired by fixed rules instead of being rejected.
- Styles build a second structure. A stylesheet in the `<head>` delays the first
  paint, and it also delays an ordinary script that comes after it.
- A script with no attribute stops the parser. `defer` and `type="module"` run
  after parsing, in order. `async` runs whenever it arrives.
- A second, lighter parser looks ahead for files to download while the main one
  is stopped. So put important files in the HTML, where it can see them.
- The page runs in a _renderer process_, and browsers increasingly give each web
  site its own to keep sites apart.

## Why it matters

A server can answer quickly and the user can still stare at a white screen. The
HTML has arrived, but the browser is waiting for a stylesheet or a script before
it draws anything. Nothing is broken, so no error appears anywhere.

To fix this you need to know what the browser must finish before it can show the
first pixel, and in what order. That order is often called the _critical
rendering path_[^mdn-crp]. Most of it is fixed by the HTML standard, so one
model serves every browser.

## How it works

### From bytes to a tree

HTML arrives over the network in pieces, and the browser does not wait for the
last one. It turns characters into tokens (a start tag, some text, an end tag)
and adds each result to a tree of objects. That tree is the _DOM_, the Document
Object Model. Scripts read and change the page through it, and parsing is
incremental, so the parser can pause at any point to let a script
run[^html-scripting].

HTML is also forgiving. Most languages reject a file with a syntax error. The
HTML standard instead defines what a parser does at each error, so that browsers
can agree on the tree they build from bad markup[^html-parsing]. In the
standard's own example, the `b` and `i` tags overlap[^html-parsing]:

```html
<p>1<b>2<i>3</b>4</i>5</p>
```

A tree cannot hold overlapping elements, so the parser closes the first `i`
inside `b` and opens a second `i` for the `4`. You get no error on the page.
This means a typo can quietly move content, so check the tree in the developer
tools when a layout looks wrong.

### Styles become a second tree

CSS is parsed into its own set of objects, the _CSSOM_ (CSS Object Model). It
holds the rules, while the DOM holds the content, and the browser needs both to
know what anything looks like.

The difference in timing matters. A half-built DOM is usable, because the top of
a page does not change when the bottom arrives. A later CSS rule can override an
earlier one, though. MDN therefore describes the browser as waiting for the
whole stylesheet before it uses it to render[^mdn-crp].

```mermaid
flowchart TD
    accTitle: From two inputs to pixels
    accDescr: HTML becomes the DOM and CSS becomes the CSSOM. Both feed style, then layout, paint, and compositing.
    H[HTML bytes] --> D[DOM]
    C[CSS bytes] --> O[CSSOM]
    D --> S[Style: render tree]
    O --> S
    S --> L[Layout]
    L --> P[Paint]
    P --> K[Composite]
```

_Figure: Content and style are built separately and meet before anything can be
measured or drawn._

### What blocks the first paint

Two kinds of waiting exist, and they are easy to confuse.

- A _render-blocking resource_ lets parsing continue but holds back drawing.
- A _parser-blocking script_ stops the parser itself, so no further DOM is
  built.

To tell them apart, ask whether the DOM still grows during the wait. If it does,
the page can appear as soon as the wait ends. If it does not, the rest of the
HTML still has to be parsed afterward.

**Stylesheets block rendering.** A `<link rel="stylesheet">` or `<style>`
element written in the HTML is render-blocking by default[^html-semantics],
unless its `media` attribute does not match, as with `media="print"` on a
screen. Without this rule you would see a flash of unstyled text that then jumps
into place[^preload]. The standard collects such elements only while the
document has no `<body>` yet, so the rule is about the `<head>`. It also lets a
browser give up waiting after a timeout of its own choosing[^html-dom].

**Ordinary scripts block parsing.** A `<script>` with no `async`, `defer`, or
`type="module"` stops the parser until the file has downloaded and
run[^html-scripting]. The script may write new markup into the page, so the
parser cannot safely guess what follows. In the `<head>`, such a script also
holds back the first paint[^html-scripting]. Lower down, in the body, the
content above the script can already be painted while the parser
waits[^html-dom].

**Stylesheets block scripts.** A script may ask for an element's color or width.
If an earlier stylesheet is still loading, the answer would be wrong. So an
ordinary script that follows that stylesheet waits for it before it
runs[^html-semantics][^html-scripting]. The parser is stopped at the script, so
a slow stylesheet now stops parsing too. This applies to inline scripts as well.

Since December 2026, `blocking="render"` works in all three engines for asking a
script, style, or link to hold back rendering. Chromium has it from version 105,
Safari from 18.2, and Firefox from 162[^webstatus]. Use it rarely, because every
such file is one more thing the user waits for.

### Async, defer, and modules

Attributes change when a script file runs[^html-scripting].

| Script                       | Parser stops? | Runs when                           | Order          |
| ---------------------------- | ------------- | ----------------------------------- | -------------- |
| `<script src>`               | Yes           | At once, after earlier stylesheets  | Document order |
| `<script src defer>`         | No            | After parsing and after stylesheets | Document order |
| `<script type="module" src>` | No            | Same as `defer`                     | Document order |
| `<script src async>`         | Only to run   | As soon as it has loaded            | Arrival order  |

A _module_ is a script that can import other scripts. It is deferred without any
attribute, and its imports are fetched before it runs. `defer` does nothing on
it. `async` on a module makes it run as soon as the module and its imports have
arrived[^html-scripting].

Deferred scripts finish before the `DOMContentLoaded` event, which tells code
that the document has been parsed[^html-parsing]. Async scripts do not keep that
order, so use `async` only for code that depends on no other script and on no
particular moment. A script that your code creates and inserts behaves as
`async` unless you set `script.async = false`[^html-scripting].

While the parser is stopped, the rest of the HTML is often already in memory. A
_preload scanner_ (the standard says _speculative parser_) reads ahead through
that markup and starts downloads early[^html-parsing][^preload]. It only
fetches. It does not build the real DOM or run anything.

Its limit is that it reads HTML. It does not see an image named only in a CSS
file, or a script that other JavaScript will insert[^preload]. So a file that
matters for the first screen belongs in a plain `src` or `href` in the markup.

```figure
name: first-paint
alt: A timeline of one stylesheet and one script. Changing the script's attribute, position, load time, and the preload scanner moves the point where the parser stops and where content is first painted.
guide:
  - "**The four rows** are the parser, the two downloads, and the script running, on a scale of 0 to 1000 ms."
  - "**A dashed box** on the parser row means the parser is stopped."
  - "**The vertical line** is the first paint of the page's content."
  - "**The times are givens of a toy model.** The stylesheet takes 300 ms, the body 100 ms to parse, and the script 50 ms to run. The HTML is already there at 0."
  - "**Ties** between a paint and a script start are drawn paint first. A real browser may do either."
  - "Try no attribute with a 60 ms script, then move it before the CSS. The paint moves earlier. Then turn the scanner off and watch the stylesheet start late."
```

_Figure: A script with no attribute in the head makes the paint wait for it, and
its place relative to the stylesheet changes how long._

The figure opens with a 60 ms script after the stylesheet. The script has loaded
at 60 ms, but it may not run before the stylesheet arrives at 300. It runs until
350, the body takes 100 more, and the paint comes at 450. Place the script
before the CSS, and it runs at 60. The body is parsed by 210, so the paint waits
only for the stylesheet, at 300. Without the scanner, that stylesheet is first
requested at 110, when the script is done, and the paint slips to 410.

### The frame

Once parsing has produced enough content and nothing blocks rendering, the
browser draws a frame, which is one finished picture of the page. The work runs
in stages[^rng]:

1. **Style** decides the computed values of each element. The DOM joined with
   these styles is often called the _render tree_, and it leaves out what is not
   displayed, such as `display: none`[^mdn-crp].
2. **Layout** computes each box's size and position.
3. **Paint** records drawing instructions for those boxes.
4. **Composite** assembles separately drawn surfaces into the picture on screen.

[Layout, Paint, and Compositing](./layout-paint-composite.md) owns the last
three and what makes each one repeat.

### Inside the browser

A browser is several programs, called _processes_, that cannot read each other's
memory and talk by sending messages. The _renderer process_ parses HTML, runs
scripts, and renders a page. In Chromium, one browser process handles the
address bar and routes input, and one Viz process draws with the graphics
processor[^rng].

_Site isolation_ puts documents from different sites into different renderer
processes. A _site_ here is the scheme plus the registered domain, so
`https://a.example.com` and `https://b.example.com` count as
one[^chrome-isolation]. It is broader than an
[origin](../../system-design/security/cross-origin-requests.md#the-same-origin-policy).
The rule covers iframes, which are pages embedded in other pages.

The reason is defense. The browser already forbids one site from reading
another's data. A bug in the renderer, or a processor flaw such as Spectre, can
get around a rule that lives inside one process. A process boundary still holds
then[^chrome-isolation]. The price is memory: Chromium reported about 10 to 13%
more on desktop with many tabs, measured in Chrome 67[^chrome-isolation].

```mermaid
flowchart TD
    accTitle: Processes for a page with a cross-site iframe
    accDescr: The browser process coordinates two renderer processes, one for the page's site and one for an embedded frame from another site. Both send frames to the Viz process.
    B[Browser process] --> R1[Renderer: shop.example]
    B --> R2[Renderer: pay.test iframe]
    R1 --> V[Viz process: GPU]
    R2 --> V
```

_Figure: With site isolation, an embedded frame from another site does not share
memory with the page around it (Chromium's process names[^rng])._

A buyer types a card number into the `pay.test` frame. An attacker's script in
`shop.example` uses a renderer bug to read all the memory of its own process.
The number is not there, because the frame lives in the other renderer. The
protection ends at the site. A frame from `pay.shop.example` counts as the same
site, so isolation does not promise it a process of its own.

Engines differ here and in their internals. _Blink_ is the engine of Chromium,
_WebKit_ of Safari, and _Gecko_ of Firefox. Status is as of December 2026.

| Engine | Words in its own documents                        | Site isolation                                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blink  | Main thread, compositor thread, Viz process[^rng] | On desktop for all sites since Chrome 67. Android isolates only some sites[^chrome-isolation]                                                                                                                                                                                         |
| WebKit | Render tree, WebContent process[^webkit-intro]    | Enabled by default in the source for browsers and web apps on macOS and iOS on 12 December 2026[^webkit-commit]. Safari release notes up to the 27.4 beta of 15 December do not mention it[^safari-notes]                                                                             |
| Gecko  | Frame tree, display list, WebRender[^gecko]       | On desktop for all users since Firefox 95[^firefox-95]. Android release notes announced it for version 147[^firefox-android]. The defaults in the version 162 source still isolate nothing in the release channel, unless Mozilla's experiment system overrides them[^firefox-nimbus] |

In Gecko, layout produces a display list, a list of drawing commands, which a
separate GPU process renders on some platforms[^gecko]. The HTML standard fixes
the tree and the script order. Thread and process design is each engine's own
choice, so measure performance in every engine you support.

## Trade-offs

Each way of loading code and style gives up something.

| Choice                  | You gain                         | You pay                                    |
| ----------------------- | -------------------------------- | ------------------------------------------ |
| Blocking script in head | Runs before anything is painted  | Every user waits for its download          |
| `defer` or module       | Early paint and a known order    | Controls may be visible before they work   |
| `async`                 | Runs as early as it can          | No order, and it can interrupt the parser  |
| Script at end of body   | Content is parsed before it runs | The download starts late without a scanner |
| Styles inline in HTML   | No extra request                 | Not cached apart from the page[^preload]   |

A reasonable default is `defer` or a module for your own code, and `async` for
independent code such as analytics. Keep a blocking script only when the page
would be wrong without it. A small inline script that picks the color theme
before the first paint is a common case, because a late theme flashes.

Bigger tools come after these.
[Splitting JavaScript into smaller files](../web-performance/bundling-and-code-splitting.md#splitting-by-route-and-by-need)
and
[telling the browser which downloads matter most](../web-performance/loading-priorities.md#telling-it-early)
are separate topics. So is
[measuring the result for real users](../frontend-in-practice/monitoring-real-users.md#speed-in-the-field).

## Worked example

**The situation.** A shop's product page shows a white screen for too long. It
has one stylesheet and one script in the `<head>`. These are givens of the
exercise, not measurements. The stylesheet loads in 300 ms and the script in 500
ms. The script runs for 50 ms, and the body takes 100 ms to parse. Your goal is
to show the product sooner without breaking the Buy button.

1. **Find what blocks.** The script has no attribute, so the parser stops at it.
   No body exists yet, so nothing can be painted until the script has loaded and
   run. Content appears at 500 + 50 + 100 = 650 ms.
2. **Try reordering.** Moving the script above the stylesheet lets it run
   without waiting for CSS. It does not help here, because the script is the
   slower file. With a 100 ms script, the same move would take the paint from
   450 to 300 ms.
3. **Check what the scanner sees.** Suppose the script sits above the stylesheet
   and nothing scans ahead. The stylesheet's download then starts only after the
   script runs, so content waits until 500 + 50 + 300 = 850 ms. A scanner avoids
   this for files named in the markup.
4. **Stop blocking.** With `defer`, parsing finishes at 100 ms and the paint
   waits only for the stylesheet, at 300 ms. The script runs at 500 ms.
5. **Choose between `defer` and `async`.** Both paint at 300 ms here. The script
   attaches handlers to elements and may later need a second script, so take
   `defer` for its order.

```chart
type: bar
title: First paint of the product page
subtitle: Toy model. CSS 300 ms, script 500 ms plus 50 ms to run, body 100 ms
unit: "ms"
labels:
  - "Blocking, after CSS"
  - "Blocking, before CSS"
  - "Before CSS, no scanner"
  - "Blocking, end of body"
  - "defer"
  - "async"
series:
  - name: First paint
    values: [650, 650, 850, 300, 300, 300]
source: Model, `scripts/experiments/html-to-pixels.ts`.
```

_Figure: Taking the script out of the parser's way matters far more than where
it sits in the head._

**What this did not solve.** From 300 to 550 ms the button is visible and the
script has not finished. Make it work without the script, for example as a real
submit button in a form, or people who click early get nothing.
[Rendering the content in HTML on the server](../rendering-and-architecture/where-to-render.md#rendering-on-each-request)
is what lets it appear at all before JavaScript.

**The result.** Adding `defer` moves the first paint from 650 to 300 ms in the
model. Confirm it with a real browser on a slow connection.

## In an interview

**Bring it up when** the question is why a page is slow to appear. It also fits
questions about what follows the HTML response, or where to put a script.

**Say it in one breath:** "HTML is parsed into the DOM as it streams in, CSS
into the CSSOM. Stylesheets in the head block rendering. Ordinary scripts block
the parser and wait for earlier stylesheets. Then the browser does style,
layout, paint, and composite."

**Then name the fix and its cost.** `defer` gets content on screen early, and
the page can be visible before it responds.

**Expect these follow-ups:**

- `async` or `defer`, and why?
- Why would a script wait for a stylesheet?
- What can the preload scanner not find?
- Why does a browser use several processes?

## Self-check

<details>
<summary>A stylesheet takes 2 s and an inline script follows its link. When does the script run?</summary>

After the stylesheet, at about 2 s, although the script needs no download. It
might read styles, so the browser waits. The parser is stopped there, so content
below the script waits too.

</details>

<details>
<summary>Two scripts both have <code>async</code>. The second uses a function from the first. What can go wrong?</summary>

They run in arrival order. If the second arrives first, the function does not
exist yet. Use `defer`, or modules with an import.

</details>

<details>
<summary>Why can a page with a stopped parser still download files further down?</summary>

The preload scanner reads the HTML that has arrived and starts fetches. It does
not find files that only CSS or JavaScript mentions.

</details>

<details>
<summary>What does site isolation protect against that the same-origin rule alone does not?</summary>

A renderer bug or a side-channel attack can bypass checks inside one process.
With another site in a different process, its data is not in that memory.

</details>

## Related

- [Layout, Paint, and Compositing](./layout-paint-composite.md) — what the last
  stages cost and what makes them run again.
- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md) — how scripts
  and drawing share one thread after the page has loaded.
- [Events in the DOM](./dom-events.md) — how the tree built here receives input.
- [CDNs and Edge Servers](../../system-design/networking-and-security/cdn.md) —
  shortens the trip for the files the browser is waiting for.
- [Cross-Origin Requests and CSRF](../../system-design/security/cross-origin-requests.md)
  — the browser's rules about what one origin may do to another.

## Sources

[^html-parsing]:
    WHATWG. "HTML Standard: Parsing HTML documents." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/parsing.html>

[^html-scripting]:
    WHATWG. "HTML Standard: Scripting." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/scripting.html>

[^html-semantics]:
    WHATWG. "HTML Standard: Interactions of styling and scripting," and the
    `stylesheet` link type. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/semantics.html#interactions-of-styling-and-scripting>
    <https://html.spec.whatwg.org/multipage/links.html#link-type-stylesheet>

[^html-dom]:
    WHATWG. "HTML Standard: Render-blocking mechanism." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/dom.html#render-blocking-mechanism>

[^preload]:
    Jeremy Wagner. "Don't fight the browser preload scanner." web.dev. Accessed
    December 2026. <https://web.dev/articles/preload-scanner>

[^mdn-crp]:
    MDN Web Docs. "Critical rendering path." 2025.
    <https://developer.mozilla.org/en-US/docs/Web/Performance/Guides/Critical_rendering_path>

[^webstatus]:
    Web Platform Status. "blocking=render." Accessed December 2026.
    <https://webstatus.dev/features/blocking-render>

[^rng]:
    Chris Harrelson. "RenderingNG architecture." Chrome for Developers. Accessed
    December 2026.
    <https://developer.chrome.com/docs/chromium/renderingng-architecture>

[^chrome-isolation]:
    The Chromium Projects. "Site Isolation." Accessed December 2026.
    <https://www.chromium.org/Home/chromium-security/site-isolation/>

[^webkit-intro]:
    WebKit. "Introduction to WebKit." Accessed December 2026.
    <https://docs.webkit.org/Getting%20Started/Introduction.html>

[^webkit-commit]:
    Sihui Liu. "Enable Site Isolation by default for browsers and web apps on
    macOS and iOS." WebKit commit, 12 December 2026.
    <https://github.com/WebKit/WebKit/commit/eb21d205a5317b571b7eee63e57c845dc352e9a3>

[^safari-notes]:
    Apple. "Safari Release Notes," versions 27 to 27.4 beta, September to
    December 2026.
    <https://developer.apple.com/documentation/safari-release-notes>

[^gecko]:
    Mozilla. "Rendering Overview." Firefox Source Docs. Accessed December 2026.
    <https://firefox-source-docs.mozilla.org/gfx/RenderingOverview.html>

[^firefox-95]:
    Mozilla. "Firefox 95.0 Release Notes," 2021, and Gakhokidze and Kochar,
    "Introducing Site Isolation in Firefox," Mozilla Security Blog, 2021.
    <https://www.firefox.com/en-US/firefox/95.0/releasenotes/>
    <https://blog.mozilla.org/security/2021/05/18/introducing-site-isolation-in-firefox/>

[^firefox-android]:
    Mozilla. "Firefox for Android 147.0 Release Notes." 13 January 2026.
    <https://www.firefox.com/en-US/firefox/android/147.0/releasenotes/>

[^firefox-nimbus]:
    Mozilla. Firefox for Android feature defaults, `fission`, release branch at
    version 162. Accessed December 2026.
    <https://github.com/mozilla-firefox/firefox/blob/release/mobile/android/fenix/app/nimbus.fml.yaml>
