---
title: Monitoring Real Users
summary:
  Code in the page that reports errors and speed from real visits, because your
  servers cannot see most of what goes wrong in a browser.
type: concept
status: reviewed
tags: [observability, web-performance, frontend, errors]
last-verified: 2026-12-30
aliases: [real user monitoring, RUM, frontend observability]
terms:
  Global error handler: "#errors-in-the-browser"
  Error grouping: "#errors-in-the-browser"
  Source map: "#readable-stack-traces"
  Beacon: "#sending-it-home"
  Session replay: "#privacy"
requires:
  - ../web-performance/core-web-vitals.md
---

# Monitoring Real Users

## TL;DR

- Your server logs show requests that arrived. They miss a script that crashed,
  a request that was blocked, and a page that froze on a slow phone.
- **Real user monitoring** (RUM) is code in the page that records errors and
  timings from real visits and sends them to you.
- Catch errors in two global events and in your framework's error handler.
  Decode them with private **source maps** from the same build.
- Send data when the page becomes hidden, with `sendBeacon` or `keepalive`,
  because the page may never get another chance.
- Sampling hides rare errors. Keeping one session in ten, you need about 29
  affected sessions to be 95% sure of seeing one.

## Why it matters

Picture a release on Friday. The servers report healthy latency and no errors,
and yet orders drop. The cause is a checkout script that throws an exception on
one older phone browser, so the "Pay" button does nothing. No request leaves the
device, which means that no server log can record the failure.

[Observability](../../system-design/operations/observability.md) on the server
starts when a request arrives. A page runs on a device that you do not own, so a
script can fail to download and a slow processor can ignore taps. Your test
machines miss this, which is the gap between
[lab data and field data](../web-performance/core-web-vitals.md#lab-and-field).

## How it works

### The part you cannot see

A _collector_ is the endpoint that accepts reports from pages.

```mermaid
flowchart TD
    accTitle: The path of a browser report
    accDescr: The page sends errors and timings to a collector. The collector decodes them with private source maps from the build, groups them, and feeds alerts. The page also sends trace context to your API.
    P[Page on a user device] -->|errors and timings| C[Collector]
    P -->|call with trace id| A[Your API]
    B[Build] -->|private source maps| D[Decode stack traces]
    C --> D
    D --> G[Group similar errors]
    G --> L[Alerts and dashboards]
```

_Figure: Secrets such as source maps stay on your side._

The collector is public, so treat what arrives as untrusted input, with size and
rate limits. Load the monitoring code early, because an error that happens
before its listeners exist is lost.

### Errors in the browser

When a script throws and nothing catches the exception, the browser fires an
`error` event at the global object, `window` in a page. The event carries the
message, the file, the line, the column, and the thrown value[^html]. A
_promise_ is JavaScript's object for a result that arrives later. When a promise
fails and no code handles it, the browser fires a different event,
`unhandledrejection`[^html]. A listener for either one is a _global error
handler_.

A script or stylesheet that fails to load is a third case. The browser fires
`error` at the element itself[^html], and that event does not travel up to
`window` in the normal way. A listener in the
[capture phase](../browser/dom-events.md#three-phases) still sees it.

```ts
type Report = { kind: string; message: string; stack?: string };
declare function report(entry: Report): void;

addEventListener(
  "error",
  event => {
    const el = event.target;
    if (event instanceof ErrorEvent) {
      const { message, error } = event;
      report({ kind: "error", message, stack: error?.stack });
    } else if (el instanceof HTMLScriptElement) {
      report({ kind: "load", message: el.src });
    } else if (el instanceof HTMLLinkElement) {
      report({ kind: "load", message: el.href });
    }
  },
  { capture: true },
);

addEventListener("unhandledrejection", ({ reason }) => {
  const stack = reason instanceof Error ? reason.stack : undefined;
  report({ kind: "rejection", message: String(reason), stack });
});
```

`report` must never throw or leave a promise unhandled. If it does, it can
report its own failure again and again.

#### Errors that a framework catches

A UI framework often catches errors from your components before the global
handler can act. An
[error boundary](../../software-engineering/code-design/error-handling.md#where-to-handle-it)
is a part of the component tree that shows a fallback instead of the crashed
part. You must report from there too. Two examples, as their documentation reads
in December 2026:

- **React 19.** A boundary reports from its `componentDidCatch` method. In
  production builds, an error that a boundary caught does not reach
  `window`[^react]. Boundaries also miss errors in event handlers and most
  asynchronous code[^react].
- **Vue 3.** `app.config.errorHandler` receives errors from rendering, event
  handlers, watchers, and lifecycle code. Without a handler, a production build
  by default only logs the error to the console[^vue].

#### "Script error." and nothing else

A page often loads scripts from another
[origin](../../system-design/security/cross-origin-requests.md#the-same-origin-policy),
for example a content delivery network (CDN). If the browser fetched such a
script without
[CORS](../../system-design/security/cross-origin-requests.md#cors), the
standard's rule for sharing across origins, it _mutes_ the script's errors. The
message becomes `Script error.`, the file name is empty, the line and column are
zero, and the error object is `null`[^html]. The reason is that error details
could leak private information from the other site[^html].

The fix needs both halves:

1. Add `crossorigin="anonymous"` to the `<script>` element, so that the browser
   requests the file with CORS.
2. Make the script's server answer with an `Access-Control-Allow-Origin` header
   that allows your origin.

With only the first half, the script does not load at all, so test the change
before you ship it.

#### Grouping

One bug on a popular page produces thousands of reports. _Error grouping_ joins
reports with the same _fingerprint_, a key computed from the report, into one
issue. One vendor, Sentry, builds it from the stack trace first, then from the
exception type and value, and last from the message[^grouping]. A _stack trace_
is the list of function calls that led to the error. As of December 2026, Sentry
also uses a language model to merge similar new issues[^grouping].

Messages alone group badly, because a message often holds a user ID or a URL. If
the text is `No cart for user 8812`, then 500 affected users create 500 "bugs"
with one report each, and none looks urgent. Grouping too hard has the opposite
fault: two different bugs hide in one issue. Count both reports and affected
sessions. One tab that loops can send a thousand reports from a single user.

### Readable stack traces

A build tool shrinks your code before release, so a trace points to something
like column 48,213 of `app.3f9a.js`. A _source map_ is a JSON file that maps
positions in that shipped file back to positions, and names, in your source. It
can also embed the original source text[^sourcemap].

That last field is why you should not publish maps by accident. The browser
finds a map through a `sourceMappingURL` comment or an HTTP header[^sourcemap],
and anyone else can follow the same pointer. The usual arrangement is:

1. The build writes the maps.
2. The deployment uploads them to the error service, tagged with a _release
   identifier_, and keeps them off the public server.
3. The page sends the same identifier with every report.
4. The service decodes each trace with the maps of that release.

A map describes one built file. The right one may turn column 48,213 into
`applyVoucher`, line 42 of `checkout.ts`. In the next build, the same column can
hold other code, so that build's map may answer `formatDate`, line 9 of
`dates.ts`. That looks just as sensible, and it sends you to the wrong file.
Keep old maps as long as old code can still run, which is
[longer than you expect](./shipping-frontend-assets.md#tabs-from-last-week).
Minified code also harms grouping, so decode before you group[^grouping].

### Speed in the field

The browser keeps timing records, called _performance entries_. A
`PerformanceObserver` delivers them to your code. With the `buffered` option it
can also read entries from before your code loaded[^vitals].

The [Core Web Vitals](../web-performance/core-web-vitals.md) have subtle
counting rules, so use a library for them. Google's `web-vitals` library has an
_attribution_ build that reports why a value was slow[^vitals]:

| Metric | What attribution adds                                             |
| ------ | ----------------------------------------------------------------- |
| LCP    | The element, and four parts: server wait, delay, download, render |
| INP    | The element, and input delay, processing, and presentation delay  |
| CLS    | The first element that moved in the largest single shift          |

_LCP_ measures when the main content appears, _INP_ how long the page takes to
respond to input, and _CLS_ how much the layout jumps. A bare "INP is 480 ms"
starts an argument. "Taps on the filter button wait 300 ms before the handler
starts" points to a
[long task](../browser/tasks-microtasks-frames.md#long-tasks).

As of December 2026, the library measures LCP and INP in Chromium, Firefox, and
Safari, and CLS only in Chromium[^vitals]. So a CLS dashboard says nothing about
Safari or Firefox users.

#### Slice before you average

One number for the whole site mixes fast laptops with slow phones. Use a high
[percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages),
and cut it by the things that change the answer:

- **Device class**, such as phone or desktop.
- **Country or region**, because networks and distance differ.
- **Route**, as a template like `/product/:id`. Raw URLs create too many
  [distinct values](../../system-design/operations/observability.md#cardinality)
  and may contain personal data.
- **Release**, so that you can compare the new version with the old one.

### Sampling and rare errors

_Sampling_ keeps only a share of the data, to save bytes and money. Decide once
per session, so that you keep or drop a whole visit. The arithmetic below shows
what that costs.

An error hits 10 sessions, and you keep each session with a chance of 10%. Each
affected session is dropped with probability 0.9. All ten are dropped with
probability 0.9^10, or about 0.35. So about one time in three, your dashboard
shows nothing at all.

In general, an error hits `k` sessions, and you keep each one with probability
`s`. All of them are dropped with probability `(1 − s)^k`. So the chance to see
the error at least once is `1 − (1 − s)^k`.

To be 95% sure of seeing it, you need `(1 − s)^k ≤ 0.05`. For a small rate that
is about `k ≥ 3 / s`, and the exact answers are 29 affected sessions at 10% and
299 at 1%. If you sample single reports instead, `k` counts reports, so an error
that repeats is easier to catch. You lose the view of a whole visit.

A percentile loses precision too. With `n` samples, the measured 75th percentile
falls, 95 times in 100, between the true percentiles
`0.75 ± 1.96 × √(0.1875 / n)`. At 200 samples that is the 69th to the 81st. The
formula is an approximation that needs at least a few dozen independent samples.
Page views from one session resemble each other, so they are worth less than
their number suggests.

So do not give everything one rate. Keep every error, or every error up to a cap
per session and per fingerprint. Sample the frequent data, such as timings, and
sample it less in small slices. Send the rate with each record, so that you can
scale counts back.

### Sending it home

Omar taps "Pay" on his phone, and the script throws. He waits, gives up, and
switches to his chat app. The system can close a background tab without running
any more of its code. If the page was saving its reports for the end, Omar's
error can be lost.

The change to _hidden_, when the user switches tab or app, is often the last
state change that a page can rely on[^lifecycle]. So send whatever is still
waiting when Omar leaves for his chat. A _beacon_ is a small report that the
browser can deliver after the page is gone. Listen for `visibilitychange`, and
do not use `unload`. It is unreliable, and Chrome has deprecated it[^lifecycle].

```ts
const queue: object[] = [];

function flush() {
  if (queue.length === 0) return;
  // false means that the browser did not accept the data.
  if (navigator.sendBeacon("/rum", JSON.stringify(queue))) queue.length = 0;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flush();
});
```

`sendBeacon` uses the same mechanism as `fetch` with `keepalive: true`, and it
returns `false` when the data does not fit[^beacon]. The bodies of all
`keepalive` requests in flight from one page share a limit of 64 KiB[^fetch]. A
queue above that limit is refused every time, so send errors soon after they
happen and cap the queue.

A hidden page can return, so flushing must be safe to repeat. The `pagehide`
event also marks leaving a page. Unlike `unload`, it works with the
[back/forward cache](../components-and-state/client-side-routing.md#staying-a-multi-page-site)[^lifecycle].

A newer call, `fetchLater`, hands the request to the browser in advance. The
browser sends it when the page goes away. With a delay set, it can send earlier,
when the delay passes or the page is about to stop running[^fetch]. As of
December 2026 only Chromium browsers ship it, from Chrome and Edge
135[^fetchlater]. Check for it, and keep the beacon as the fallback.

#### From the click to the server

A slow click may be slow in the browser, the network, or the server. To join
them, the page sends a `traceparent` header with its API calls, so that server
spans continue a
[trace](../../system-design/operations/distributed-tracing.md#context-propagation)
that started in the browser.

On a cross-origin call, this header causes a
[preflight request](../../system-design/security/cross-origin-requests.md#cors),
because it is not on the CORS safe list[^fetch]. Your API must allow the header
first. Add it only for your own APIs.

[OpenTelemetry](../../system-design/operations/observability.md#opentelemetry)
is the common open standard for such data. As of December 2026, its
documentation calls browser instrumentation experimental and mostly
unspecified[^otel]. You can use it, and you should expect changes.

### Noise

Much of what arrives is not your bug. Error services can filter several common
sources. Sentry, for example, lists errors from browser extensions, web
crawlers, old browsers, and localhost[^filters].

| Source             | How to spot it                                   | Care to take                                            |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------- |
| Browser extensions | Stack frames from extension URLs, known messages | An extension can also break your page for real          |
| Bots and crawlers  | The user-agent string                            | A user agent can lie                                    |
| Old browsers       | Browser and version                              | Decide your [supported set](./browser-support.md) first |

Filtering is a decision to stop looking. Keep a count of what you drop, because
a rise in "noise" after a release may be your own fault.

The opposite problem is silence. Content blockers can stop monitoring scripts by
their address. In 2017, one popular block list stopped four of seven
session-recording services in a study. A later comment under the study says that
the list then added the rest[^replay]. Users with a blocker are missing, and you
do not know how many. Serving the code and the collector from your own origin
avoids rules that name a vendor's domain. It does not defeat every rule, and a
user's choice to block tracking deserves respect.

The monitoring script or the collector can also fail, and zero errors then looks
like success. So alert when the report volume drops.

The monitoring code has a cost of its own. It downloads, runs on the same thread
as your interface, and uses the user's network. The `web-vitals` authors state
about 3 KB compressed, plus 1.5 KB for attribution[^vitals]. A full monitoring
kit is larger, so measure what yours adds.

### Privacy

A report can easily carry
[personal data](../../system-design/security/personal-data.md#what-counts-as-personal),
such as a token in a URL or an email in an error message. A button label can
hold a name.
[Collect less](../../system-design/security/personal-data.md#collect-less).
Strip query strings, and scrub messages in the browser before they leave.

_Session replay_ records a visit so that you can watch it later. The script
captures the page contents and then the user's clicks, scrolls, and
typing[^replay]. It helps with bugs that you cannot reproduce. It costs more
than other RUM data, because it copies the page and its changes, so busy pages
produce more work and more bytes.

The leak risk is high. Researchers at Princeton studied seven replay services
in 2017. They found typed text collected before the user submitted the form.
They also found passwords, card details, and health information leaking past
redaction rules[^replay]. Hiding chosen elements can fail whenever the page
changes. So mask all text and inputs by default, and unmask what you know is
safe. Products have changed since 2017, so check what yours records today.

In the European Union, the ePrivacy Directive covers storing information on a
user's device, and reading information from it. Both need consent, unless they
only transmit a communication or are strictly necessary for a service that the
user asked for[^edpb]. The European Data Protection Board says that JavaScript
that tells the browser to send information back counts as such access[^edpb]. So
"we use no cookies" does not by itself end the question. Ask a lawyer which
purposes are exempt where your users live. The EU is also negotiating changes to
this rule, with more exemptions, and they were not law in December
2026[^omnibus].

### Watching a release

Compare versions by the release identifier in each report, and not by the clock,
because old tabs keep running old code. Watch the share of sessions with an
error, new fingerprints, failed script loads, and each vital's 75th percentile.
Compare the same hours and slices.

A
[canary](../../system-design/operations/deployment-strategies.md#canary-releases)
or a
[percentage rollout](../../software-engineering/delivery/feature-flags.md#how-a-flag-is-evaluated)
runs both versions side by side. A small canary has few sessions, so the
sampling arithmetic applies to it. For alert rules, see
[burn rate](../../system-design/operations/slos-and-error-budgets.md#alerting-on-burn-rate).

## Trade-offs

| Choice                 | You gain                         | You pay                                                      |
| ---------------------- | -------------------------------- | ------------------------------------------------------------ |
| Keep everything        | Rare errors and small slices     | Bytes, storage, and more personal data to protect            |
| Sample per session     | Lower cost, whole visits         | Missed rare errors, wide percentile ranges                   |
| A vendor's kit         | Grouping, decoding, and alerts   | Script weight, data sent to a third party, blocker rules     |
| Your own small script  | Control of weight and data       | You build the collector, the grouping, and the decoding      |
| Session replay         | You see what the user did        | The largest leak risk, and extra work on the device          |
| Synthetic (lab) checks | Stable, repeatable, before users | No view of real devices, so use them beside RUM, not instead |

The first two rows need no single answer, because errors and timings can have
different rates. For the next two, ask who will run the collector. If nobody has
time for it, take a vendor's kit. Write your own when script weight or data sent
to a third party matters more than the work. Leave session replay off until you
have a bug that the other data cannot explain.

## Worked example

**The situation.** A shop has 200,000 sessions a day. Its team wants to find a
payment bug early and to know whether checkout is fast for phone users in one
country. That slice is 1% of traffic. All numbers here are givens of the
exercise. The bug hits 1 session in 10,000. Load times follow a lognormal curve
with a median of 1,800 ms. The first plan is to keep 10% of everything.

**Step 1 — Check the error.** The bug hits 20 sessions a day. At 10%, a given
day shows it with probability 88%. On about one day in eight, the dashboard is
silent while customers fail to pay. A daily count scaled up from the sample has
a standard deviation of about 13, on a true value of 20.

**Step 2 — Keep all errors.** Errors are rare compared with page views, so keep
them from every session. Cap each fingerprint at a few reports per session,
which stops a loop from flooding the collector.

**Step 3 — Check the slice.** The slice has 2,000 sessions a day, so 10% leaves
200 samples. The true 75th percentile in this exercise is 2,698 ms, over the
2,500 ms limit. The measured one can land anywhere from 2,424 to 3,048 ms. A
pass and a fail are both possible.

```figure
name: rare-error-odds
alt:
  Controls for sessions a day, error frequency, sample rate, and slice size. A
  grid of 100 days shows how often the sample catches the error, and a range on
  a time axis shows the uncertainty of the 75th percentile.
sessions: 200000
rate: 10000
sample: 10
slice: 1
guide:
  - "**The 100 squares** are 100 days with the same traffic. Filled squares are
    days on which the sample holds at least one affected session."
  - "**Slice** is the part of the traffic that one dashboard filter leaves, such
    as phones in one country."
  - "**The thick bar** is where the measured 75th percentile lands, 95 times in
    100. The triangle is the true value, and the dashed line is the 2,500 ms
    good limit for LCP."
  - "Both results come from formulas, with load times assumed lognormal."
  - "The figure starts at the exercise's numbers. Raise the sample to 100% and
    watch the whole bar stay above the limit. Then lower it to 1%, and the slice
    has too few samples for any bar."
```

_Figure: A rate that is plenty for the whole site can be useless for a rare
error or a small slice._

At the start, 88 squares are filled, and the thick bar crosses the dashed line.
Lower the sample to 1%, and about 18 squares stay filled. The bug is as frequent
as before, but on four days in five nobody would see it. Go back to 10% and
raise the slice to all traffic. Now the bar is short and clear of the limit. The
squares have not changed, because the slice filters only the timings.

**Step 4 — Set rates by slice.** Keep all timings from this slice. The 2,000
samples give a range of 2,605 to 2,798 ms, all above the limit, so the slice
fails. Keep 10% elsewhere, for about 22,000 samples site-wide, and weight by the
rate when you combine slices.

**Still unsolved.** Blocked users stay invisible, and only attribution can show
why the slice is slow.

## In an interview

**Bring it up when** a design has a web client and the question turns to
reliability, latency, or "how would you know it broke?"

**Say it in one breath:** "Server metrics miss client failures. So the page
reports errors and Web Vitals with a release ID. We decode with private source
maps, keep all errors, and sample the timings."

**Then name the costs:** script weight, data that may be personal, and blind
spots from blockers and sampling. Expect to be asked about `Script error.`, the
last report from a closing tab, and a bug that hits 10 users a day.

## Self-check

<details>
<summary>Your error reports say only <code>Script error.</code> What fixes it?</summary>

The script came from another origin without CORS, so the browser muted it. Add
`crossorigin="anonymous"` to the script element, and make its server send
`Access-Control-Allow-Origin`.

</details>

<details>
<summary>You keep 1% of sessions. How many affected sessions make a rare error likely to appear?</summary>

About 299 for a 95% chance, because the chance of missing all of them is
`0.99^k`. With 100 affected sessions, the chance to see one is only about 63%.

</details>

<details>
<summary>Why flush on <code>visibilitychange</code> rather than on <code>unload</code>?</summary>

The change to hidden is often the last event that a page reliably gets,
especially on phones. `unload` is unreliable and deprecated in Chrome. Send with
`sendBeacon` or `keepalive`, so that the request can outlive the page.

</details>

## Related

- [Observability](../../system-design/operations/observability.md) — logs,
  metrics, and traces on the server side of the same request.
- [SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md)
  — how to turn these measurements into targets and alerts.
- [Handling Personal Data](../../system-design/security/personal-data.md) — the
  duties that come with what you collect.

## Sources

[^html]:
    WHATWG. "HTML Standard: runtime script errors, unhandled promise rejections,
    script elements, and stylesheet links." Living standard. Accessed
    December 2026.
    <https://html.spec.whatwg.org/multipage/webappapis.html#runtime-script-errors>,
    <https://html.spec.whatwg.org/multipage/scripting.html>, and
    <https://html.spec.whatwg.org/multipage/links.html#link-type-stylesheet>

[^react]:
    React team. "Component: componentDidCatch and Error Boundaries." React
    documentation. Accessed December 2026.
    <https://react.dev/reference/react/Component>

[^vue]:
    Vue team. "Application API: app.config.errorHandler." Vue documentation.
    Accessed December 2026. <https://vuejs.org/api/application.html>

[^sourcemap]:
    Ecma TC39. "ECMA-426: Source map format specification." Draft. Accessed
    December 2026. <https://tc39.es/ecma426/>

[^grouping]:
    Sentry. "Issue Grouping." Sentry documentation, 2026.
    <https://docs.sentry.io/concepts/data-management/event-grouping/>

[^filters]:
    Sentry. "Inbound Filters." Sentry documentation. Accessed December 2026.
    <https://docs.sentry.io/concepts/data-management/filtering/>

[^vitals]:
    Google Chrome team. "web-vitals." README of the library, GitHub. Accessed
    December 2026. <https://github.com/GoogleChrome/web-vitals>

[^beacon]:
    W3C Web Performance Working Group. "Beacon." W3C. Accessed December 2026.
    <https://w3c.github.io/beacon/>

[^fetch]:
    WHATWG. "Fetch Standard." Living standard. Accessed December 2026.
    <https://fetch.spec.whatwg.org/>

[^lifecycle]:
    Chrome for Developers. "Page Lifecycle API." Accessed December 2026.
    <https://developer.chrome.com/docs/web-platform/page-lifecycle-api>

[^fetchlater]:
    web-platform-dx. "fetchLater." Web Platform Status. Accessed December 2026.
    <https://webstatus.dev/features/fetchlater>

[^otel]:
    OpenTelemetry Authors. "JavaScript: Browser." OpenTelemetry documentation.
    Accessed December 2026.
    <https://opentelemetry.io/docs/languages/js/getting-started/browser/>

[^replay]:
    S. Englehardt, G. Acar, and A. Narayanan. "No boundaries: Exfiltration of
    personal data by session-replay scripts." Princeton CITP, 2017.
    <https://blog.citp.princeton.edu/2017/11/15/no-boundaries-exfiltration-of-personal-data-by-session-replay-scripts/>

[^edpb]:
    European Data Protection Board. "Guidelines 2/2023 on Technical Scope of
    Art. 5(3) of ePrivacy Directive," version 2.0, 2024.
    <https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-22023-technical-scope-art-53-eprivacy-directive_en>

[^omnibus]:
    Council of the European Union. "Digital Omnibus: mandate for negotiations
    with the European Parliament," document 13886/26, 2 October 2026.
    <https://data.consilium.europa.eu/doc/document/ST-13886-2026-INIT/en/pdf>
