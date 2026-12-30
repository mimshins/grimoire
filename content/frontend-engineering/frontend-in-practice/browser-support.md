---
title: Browser Support
summary:
  Deciding which browsers a site works in, what each older one costs, and how
  the page behaves where a feature or the script is missing.
type: concept
status: reviewed
tags: [frontend, compatibility, performance]
last-verified: 2026-12-25
aliases: [browser compatibility, cross-browser support]
terms:
  Baseline (web platform): "#baseline"
  Transpilation: "#syntax-and-missing-functions"
  Polyfill: "#syntax-and-missing-functions"
  Feature detection: "#asking-the-browser"
  Progressive enhancement: "#working-without-it"
  Graceful degradation: "#working-without-it"
  Browser engine: "#who-your-users-are"
  Web view: "#who-your-users-are"
requires:
  - ../browser/html-to-pixels.md
---

# Browser Support

## TL;DR

- You do not control which browser runs your code. Decide which ones you
  support, from your own traffic, and write the decision down.
- **Baseline** says a feature works in the main browsers. _Newly available_
  means all of them have it now. _Widely available_ means they have had it for
  at least 30 months.
- A build tool can rewrite new **syntax** into old syntax. A **polyfill** adds a
  missing function, but some features cannot be added at all.
- Test for the **feature**, not the browser's name. Build in layers, so the page
  still does its job when a feature or the whole script is missing.
- Each older browser you add to the list costs code and testing that can fall on
  everybody. Move the line on purpose, and announce it.

## Why it matters

A backend service runs on a runtime you chose. Frontend code runs on whatever
the visitor has. That may be a current phone or an old tablet that no longer
gets updates. It may also be a page opened inside a chat app.

Nora opens a ticket shop on such a tablet. When her browser lacks something the
page uses, the failure depends on the language. HTML skips markup it does not
understand, and CSS skips declarations it does not understand. So she may see a
plainer form than other visitors do, and it can still work. JavaScript is not so
forgiving: an unsupported syntax or function raises an error, and the rest of
the script does not run[^govsm]. One new method, called above the line that
connects the "Pay" button, leaves her with a button that does nothing.

Supporting everything is not the answer either. The extra code that old browsers
need usually travels to every visitor, and the team has to test it. Browser
support is therefore a product decision with a price on both sides.

## How it works

### Who your users are

A _browser engine_ is the part that reads HTML and CSS and draws the page, as
[From HTML to Pixels](../browser/html-to-pixels.md) describes. A _browser_ is
the product around it, with a name, an address bar and settings. Three engine
families matter for most sites: Chromium's (called Blink), Firefox's (Gecko) and
Safari's (WebKit). Many brands share one engine[^browserslist], so ten names in
your analytics may behave like two or three.

**iPhones and iPads are the special case.** There a browser normally has to use
WebKit, so another brand's icon still opens Apple's engine. Apple now allows
other engines in some regions[^apple]. As of December 2026:

| Region         | Can a browser bring its own engine to iOS?                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| European Union | Allowed since iOS 17.4, in an app distributed only in the EU[^apple]. An advocacy group reports that no vendor has been able to move its existing EU users to its own engine[^owa]   |
| Japan          | Allowed on iPhone since iOS 26.2, under Apple's conditions[^apple]                                                                                                                   |
| United Kingdom | The regulator's designation of Apple covers Safari and WebKit. Its case page lists commitments and consultations on app store and interoperability topics, and none on engines[^cma] |
| Elsewhere      | Apple documents the permission for the EU and Japan[^apple]. Plan for WebKit                                                                                                         |

A permission is not the same as adoption, so check your own logs before you
count on a second engine on iPhones.
[Monitoring Real Users](./monitoring-real-users.md) covers how to collect such
data.

A _web view_ is a browser engine embedded inside another app. When a user taps a
link in a social or chat app, the page may open in one. On Android it uses the
same engine as Chrome and updates on its own schedule[^webview]. It is still not
Chrome, because it has no address bar of its own, and JavaScript is off unless
the app turns it on[^webview]. Test the apps that send you traffic.

Finally, there is the _long tail_: many old versions with a small share each. A
phone stops getting system updates, or an office freezes its software. Each
version is tiny, and together they can be real money.

### Baseline

Checking every feature against every browser is slow. _Baseline_ is a shared
label that does the first pass. A community group of the W3C, the web standards
body, maintains its definition[^baseline].

It watches a fixed **core browser set**[^baseline]:

- Safari on iOS and macOS.
- Chrome and Firefox on Android and desktop.
- Edge on desktop.

A feature then has one of these states:

| State                | Exact meaning                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Limited availability | Not yet in every current stable release of the core set[^baseline][^legacyjs]                                                                                             |
| Newly available      | Every current stable release in the set supports it, not partially[^baseline]                                                                                             |
| Widely available     | 30 months have passed since the last of those browsers added it. It also predates the latest major Firefox ESR release, or the one before while two are active[^baseline] |

_Firefox ESR_ is the Extended Support Release, a long-lived version meant for
organizations that do not update often. The date when the last core browser
added a feature is its _keystone date_, and the 30 months count from there. If
Safari is last to add a feature, in March 2025, the feature is newly available
that month. It can become widely available in September 2027 at the earliest.

The label leaves things out. The core set has no web views and no other brands.
It does not cover screen readers or other assistive technology outside the
browser, so it cannot tell you a feature is
[accessible](../accessibility-and-languages/semantic-html-and-aria.md). Nor does
it promise that every user can run the feature. It is a summary for people
without their own data, and your analytics can justify another line[^baseline].

Browsers also agree to fix their differences together. In _Interop_, a yearly
project of browser vendors and partners, members pick focus areas and share a
test suite. In the 2025 round, the share of selected tests that passed in all
browsers went from 29% to 97%[^interop]. It says nothing about areas nobody
chose.

Build tools need versions, not labels. _browserslist_ is a small query language
that several tools read to learn which browsers you target. Its `defaults` query
is `> 0.5%, last 2 versions, Firefox ESR, not dead`[^browserslist]:

It takes every version above half a percent of global usage, plus the two newest
versions of each browser, plus Firefox ESR. Then `not dead` removes browsers
with no official support or updates for 24 months[^browserslist]. One of the
first three reasons is enough, so a browser's newest version is in even at 0.1%
of usage.

The usage numbers come from a data package installed with your project, which
goes stale unless you update it[^browserslist]. They are also global, while your
users are not. You can ask for `baseline widely available` instead, or point the
query at your own statistics[^browserslist].

### Syntax and missing functions

A new feature arrives in one of two shapes, and they need different repairs.

**Syntax** is grammar, such as a new operator. An engine that does not know it
cannot read the file, so no code in that file can run to repair the problem. The
fix happens before shipping. _Transpilation_ rewrites new syntax into older
syntax that does the same work, usually as a step beside
[bundling](../web-performance/bundling-and-code-splitting.md).

**A missing function** is a name that does not exist yet, such as a new method
on arrays. JavaScript can create names while it runs. A _polyfill_ is code that
checks for the function and adds its own version when it is missing.

```ts
// "last" is an invented method, to show the shape of a polyfill.
const proto = Array.prototype as { last?: (this: unknown[]) => unknown };
proto.last ??= function () {
  return this[this.length - 1];
};
```

```mermaid
flowchart TD
    accTitle: How a new feature reaches an old browser
    accDescr: Source code is transpiled for new syntax, polyfills are added for missing functions, and features that cannot be copied need a different path.
    A[New feature] --> B{New syntax?}
    B -->|yes| C[Transpile at build time]
    B -->|no| D{Can code copy it?}
    D -->|yes| E[Polyfill when missing]
    D -->|no| F[Offer another path]
```

_Figure: The repair depends on what is missing, and some gaps have none._

The first question in the figure is whether the old engine can read the file.
The method `last` is only a missing name, so it goes down to the polyfill. But
the polyfill above is written with `??=`, which is syntax. An engine that does
not know this operator cannot read the repair either. So the polyfill itself has
to be shipped in syntax that your oldest browser knows.

Some features cannot be copied, because they need the engine's help. The core-js
project, a large polyfill library, lists `Proxy`, `WeakRef`, `BigInt` and shared
memory among those it cannot provide[^corejs]. Partial stand-ins exist for some
and cover a subset[^corejs]. Treat a polyfill as an imitation, and test the
exact behavior you rely on.

Both repairs cost bytes, and the two together can add a lot of
JavaScript[^govsm]. A modern browser downloads and reads that code although it
needs none of it. Chrome's performance tooling flags this, and advises against
transpiling Baseline features unless you must support older browsers[^legacyjs].

A polyfill from somebody else's server adds a second risk. In February 2024, a
new owner bought the `polyfill.io` domain and its code repository. In June,
researchers at Sansec reported that the script was injecting malware on mobile
devices through sites that loaded it, and they counted more than 100,000 such
sites[^sansec]. The service built its response for each request from the
browser's headers, and one payload ran only on some phones at certain hours, and
never for a detected administrator[^sansec]. A file that differs per visitor
cannot be checked against a known
[integrity hash](./shipping-frontend-assets.md#integrity-hashes), as Shipping
Frontend Assets explains, so serve your polyfills from your own build. A
December 2026 update names two other public file hosts (CDNs) tied to the same
actor. It says they still append malware to library files[^sansec].
[Software Supply Chain](../../system-design/security/software-supply-chain.md)
covers the wider defense.

### Asking the browser

To know whether a feature works, ask for the feature. Testing for a name, such
as "is this Safari?", goes wrong in both directions. A future version may gain
the feature while your code still locks it out[^uar]. A browser can also report
a name that is not its own[^uar]. This test is called _feature detection_.

In TypeScript, check that the property exists before you call it:

```ts
function update(draw: () => void) {
  if (!("startViewTransition" in document)) {
    draw(); // no animation, same content
    return;
  }
  document.startViewTransition(draw);
}
```

Same-document view transitions, which animate a change of content, became
interoperable across the major browsers during the 2025 Interop round[^interop].
Older installed versions still take the first branch.

CSS has the same question built in. `@supports` applies a block only when the
engine accepts the declaration you name, and `CSS.supports()` asks from
script[^css]. Here a help text gets
[positioned](../css-and-layout/css-cascade.md) under its field where anchor
positioning exists, another feature the 2025 round made interoperable[^interop]:

```html
<label for="email">Email</label>
<input id="email" type="email" class="help" aria-describedby="tip" />
<p id="tip" class="tip">We use this address for receipts.</p>
<style>
  @supports (anchor-name: --help) {
    .help {
      anchor-name: --help;
    }
    .tip {
      position: absolute;
      position-anchor: --help;
      position-area: bottom;
    }
  }
</style>
```

Without support, the text stays in the normal flow under the field, and nothing
is lost.

The answer has a limit. "Accepts the declaration" is what the engine claims
about itself. The specification tells engines not to accept what they cannot use
well[^css], but a detection cannot find a bug in an accepted feature. Only a
test in that browser can.

The _user agent string_ is the text a browser sends to name itself. Browsers
that apply **user agent reduction** now freeze much of it[^uar]. A reduced
Android string reports `Android 10; K` whatever the phone is, and the minor
version reads `0.0.0`[^uar]. Use the string for rough statistics, not for
deciding what code to run.

### Working without it

_Progressive enhancement_ means building the page so the core task works with
HTML alone, then adding CSS, then JavaScript. Each layer improves the one below
it without replacing it. The UK government requires this for all its
services[^govsm].

_Graceful degradation_ starts from the other end. You build the full experience,
then make sure it fails in an acceptable way where something is missing. Both
aim at a usable page. Progressive enhancement gets there with fewer surprises,
because the fallback is the foundation that everybody runs.

A real form shows the idea. It posts to the server with no script at all. When
the script loads, it takes over the submit and updates the page in place:

```html
<form action="/subscribe" method="post">
  <label>Email <input type="email" name="email" required /></label>
  <button type="submit">Subscribe</button>
</form>
```

This needs a server that can answer the plain post with a page, which
[where to render](../rendering-and-architecture/where-to-render.md) discusses.
The
[right element](../accessibility-and-languages/semantic-html-and-aria.md#the-element-that-already-works)
also brings keyboard and screen reader behavior with it.

How often does script really not run? In 2013 the team behind GOV.UK, the UK
government's site, counted image requests on their home page. Of 509,314 visits
that loaded the page, 1,113 (0.2%) had JavaScript switched off or unsupported.
Another 4,329 requested neither the script image nor the no-script image, which
made 1.1% in total without the enhancement[^govjs].

Read that second group with care. The team listed possible causes such as
blocked or broken scripts and network errors. It also listed visitors who left
early and pages that browsers loaded in advance[^govjs]. The last two are not
failures, so the true figure lies somewhere below 1.1%. It is one site, a long
time ago. The lasting point is that "JavaScript disabled" is a small part of
"JavaScript did not run".

### Dropping a browser

A support policy is a short, public statement of what you promise. It says which
browsers and versions you test, what "supported" means, how often you review the
list, and how you announce a change.

"Supported" rarely means identical. The GOV.UK guidance accepts small visual
differences, as long as users can reach and use all the information and features
they need[^govsm]. That gives a useful split: the task works everywhere you
support, and the polish can vary.

Build the list from your traffic. GOV.UK publishes its test list by operating
system and browser, including Samsung Internet on Android. As of its January
2026 update, the list covers about 98% of the popular browsers used on the
site[^govsm]. The same guidance says to review the data regularly, because
audiences change[^govsm]. Your list may differ, since an internal tool and a
public shop have different visitors.

When a browser falls below your line:

1. **Measure** its share of visits and of the thing you care about, such as
   orders, because the two can differ.
2. **Announce** a date in the policy and in release notes.
3. **Warn** only the affected visitors, in the page, with what to do next.
   Detect the missing feature, not a brand. Write the warning in old syntax in
   its own file, because it must run on the browser you are leaving.
4. **Remove** the extra code on the date, and keep the plain HTML path alive.
5. **Watch** errors and support requests, as
   [testing](./testing-user-interfaces.md) cannot cover every old device.

## Trade-offs

| Choice                         | You gain                            | You pay                                                  |
| ------------------------------ | ----------------------------------- | -------------------------------------------------------- |
| Widely available as the line   | Few surprises, little to decide     | New features wait 30 months or more                      |
| Newly available as the line    | New features soon                   | People on older versions need a fallback                 |
| Your own traffic data          | A line that matches your users      | Work to collect it, and it misses people you turned away |
| One build for everyone         | Simple pipeline and testing         | Modern browsers carry code for old ones                  |
| Separate modern and old builds | Modern browsers skip the extra code | Two outputs to build and test                            |
| Progressive enhancement        | A working page when script fails    | A server path and a design for the plain version         |

Without data of your own, start from widely available. Use a newer feature early
when its absence costs only polish, as with the help text above. Wait, or pay
for the repair, when the core task depends on it. A second build is worth its
testing when old browsers need a lot of code and few visitors use them.

A browser that your site breaks in shows few visits, because people leave. So
low traffic can be an effect of poor support as much as a reason for it.

## Worked example

**The situation.** A shop sells tickets to the public and gets 100,000 visits a
month. The team wants to set its support line. These are givens of the exercise:

- Visits spread over browser release years as the figure shows.
- Each year of newer features needs some extra code to work in older browsers.
  The sizes are invented.
- The team will accept at most 20 KB of extra code per visitor.
- Nobody may be blocked from buying a ticket.

**Step 1 — See the price of each position.** Move the line in the figure and
compare the two bars.

```figure
name: support-line
alt:
  A table of visits by the release year of the browser, with a movable line that
  marks which years are supported, and bars for the share of visits covered and
  the extra code every visitor downloads.
line: 2023
guide:
  - "**Each row** is the visits from browsers released in one year. These shares
    and sizes are invented givens of the exercise, not measured data."
  - "**The highlighted rule** sits under the oldest supported year. Rows marked
    'left out' are below it."
  - "**Visits supported** is the sum of the shares above the line. **Extra code**
    is what every supported visitor downloads to cover the old years."
  - "**Try this:** support one year older, several times. The first steps add a
    lot of coverage for little code. The last steps add little coverage for much
    more code."
```

_Figure: Each older year buys fewer visits and costs more code, and everybody
downloads it._

**Step 2 — Apply the budget.** Building for 2023 and newer needs 16 KB and
covers 97.2% of visits. Going back to 2022 needs 25 KB, which is over budget. So
the line is 2023.

**Step 3 — Look at what the next steps would buy.** The first step down, from
2026 to 2025, bought 9 points of coverage for 4 KB. Moving from 2023 to 2021
adds 2.1 points and 23 KB. Those KB reach all supported visitors, including the
82% on 2026 browsers who need none of them.

**Step 4 — Protect the people left out.** The line leaves out 2.8% of visits,
about 2,800 a month, which is far too many to block. So ticket purchase is a
server-rendered form that works without the script. Those visitors get a plain
page, and they can still buy. The team tests that path on every release.

**Step 5 — Turn traffic into a test matrix.** The shares below are more givens.

| Where visits come from | Share | What the team does                                      |
| ---------------------- | ----- | ------------------------------------------------------- |
| Chromium on Android    | 38%   | Automated tests on every change                         |
| Safari on iOS          | 27%   | Automated WebKit tests, and a real phone before release |
| Chromium on desktop    | 22%   | Automated tests on every change                         |
| Safari on macOS        | 6%    | Automated WebKit tests                                  |
| Firefox                | 4%    | Automated tests, because it is the third engine         |
| In-app web views       | 3%    | Buy one ticket by hand in the two apps that send most   |

Share sets how often a browser is tested, but it is not the only rule. Each
engine gets coverage, since an engine bug affects every brand built on it.
Automated WebKit on a build server is not an iPhone, hence the real device.

**Step 6 — Write the policy.** The page makes four promises:

- The full experience works in browsers released since 2023.
- Buying a ticket also works without script.
- The team reviews the list each year.
- A dropped version gets three months' notice, a period the team chose.

**What this did not solve.** Visits are not revenue, and a small group may buy
more than average. Analytics also miss people who gave up. A bug inside a
supported browser still needs a test or an error report to surface.

**The result.** One line at 2023, within 16 KB, covering 97.2% of visits with
the full experience and keeping purchase possible for the rest.

## In an interview

**Bring it up when** you design a public web client, adopt a new platform
feature, or face a performance problem caused by heavy JavaScript.

**Say it in one breath:** "I'd set the target from our traffic, starting from
Baseline widely available. I'd transpile and polyfill only what that target
needs, detect features rather than names, and keep the core task working in
plain HTML."

**Then name the cost.** A wider target ships code to everyone and widens the
test matrix. A narrower one shuts some people out unless the plain path works.

**Expect these follow-ups:**

- Newly or widely available: what is the difference, and which would you use?
- Why can a polyfill fix a missing method but not a missing operator?
- A feature is missing in an old Safari. How do you find out, and what do those
  users see?
- Your analytics show 0.3% on an old browser. Do you drop it?

## Self-check

<details>
<summary>A feature reached every core browser a year ago. What is its Baseline state?</summary>

Newly available. Widely available needs 30 months since the last core browser
added it, and it must also predate the relevant Firefox ESR release.

</details>

<details>
<summary>Why can a script not repair syntax the engine does not know?</summary>

The engine fails while reading the file, so nothing in it runs. The rewrite has
to happen at build time, which is transpilation. A missing function is only a
missing name, and code can add a name while it runs.

</details>

<details>
<summary>Why is "almost nobody disables JavaScript" a weak argument?</summary>

Script also fails to run for other reasons, such as network errors, blockers and
errors in the code itself. GOV.UK's 2013 count saw far more visits without the
enhancement than visits with JavaScript switched off.

</details>

## Related

- [From HTML to Pixels](../browser/html-to-pixels.md) — what an engine does with
  the files you send, and what blocks the first paint.
- [Bundling and Code Splitting](../web-performance/bundling-and-code-splitting.md)
  — the build step where transpiling and polyfills add their weight.
- [Loading Priorities](../web-performance/loading-priorities.md#other-peoples-scripts)
  — the other costs of scripts served by third parties.
- [Semantic HTML and ARIA](../accessibility-and-languages/semantic-html-and-aria.md)
  — the layer that carries the task when the upper ones fail.
- [Testing User Interfaces](./testing-user-interfaces.md) — how to run the test
  matrix in real browsers.
- [Shipping Frontend Assets](./shipping-frontend-assets.md) — how the built
  files reach the browser, and how to release them safely.
- [Monitoring Real Users](./monitoring-real-users.md) — where your own traffic
  and error data come from.
- [Software Supply Chain](../../system-design/security/software-supply-chain.md)
  — how to limit what a hijacked dependency can do.

## Sources

[^baseline]:
    W3C WebDX Community Group. "Baseline" (status definition and core browser
    set). web-features repository. Accessed December 2026.
    <https://github.com/web-platform-dx/web-features/blob/main/docs/baseline.md>

[^browserslist]:
    Browserslist. "Browserslist" (README: queries and defaults). Accessed
    December 2026.
    <https://github.com/browserslist/browserslist/blob/main/README.md>

[^apple]:
    Apple. "Using alternative browser engines in the European Union" and "Using
    alternative browser engines in Japan." Apple Developer. Accessed
    December 2026.
    <https://developer.apple.com/support/alternative-browser-engines/> and
    <https://developer.apple.com/support/alternative-browser-engines-jp/>

[^owa]:
    Open Web Advocacy. "1,000 Days Past the DMA Deadline: Why Are We Still
    Waiting for Browser Competition?" 2 December 2026.
    <https://open-web-advocacy.org/blog/1000-days-past-the-dma-deadline-why-are-we-still-waiting-for-browser-competition/>

[^cma]:
    Competition and Markets Authority. "Apple's mobile platform" (case page,
    updated 15 December 2026).
    <https://www.gov.uk/cma-cases/apples-mobile-platform>

[^webview]:
    Google. "WebView" (Chrome for Developers) and "Build web apps in WebView"
    (Android Developers). Accessed December 2026.
    <https://developer.chrome.com/docs/webview> and
    <https://developer.android.com/develop/ui/views/layout/webapps/webview>

[^interop]:
    Sullivan, N. "Interop 2025: A year of convergence." WebKit blog, 2026.
    <https://webkit.org/blog/17808/interop-2025-review/>

[^corejs]:
    core-js. "Missing polyfills." core-js documentation. Accessed December 2026.
    <https://core-js.io/docs/missing-polyfills>

[^legacyjs]:
    Clark, C. and Wagner, J. "Legacy JavaScript." Chrome for Developers,
    Performance insights, 2026.
    <https://developer.chrome.com/docs/performance/insights/legacy-javascript>

[^sansec]:
    Sansec Forensics Team. "Polyfill supply chain attack hits 100K+ sites."
    2024, with later updates.
    <https://sansec.io/research/polyfill-supply-chain-attack>

[^uar]:
    MDN Web Docs. "User-Agent reduction." Mozilla. Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/User-agent_reduction>

[^css]:
    W3C CSS Working Group. "CSS Conditional Rules Module Level 3." Editor's
    Draft. Accessed December 2026. <https://drafts.csswg.org/css-conditional-3/>

[^govjs]:
    Herlihy, P. "How many people are missing out on JavaScript enhancement?"
    Government Digital Service blog, 2013.
    <https://gds.blog.gov.uk/2013/10/21/how-many-people-are-missing-out-on-javascript-enhancement/>

[^govsm]:
    GOV.UK Service Manual. "Building a robust frontend using progressive
    enhancement" (updated 2024) and "Designing for different browsers and
    devices" (updated 2026).
    <https://www.gov.uk/service-manual/technology/using-progressive-enhancement>
    and
    <https://www.gov.uk/service-manual/technology/designing-for-different-browsers-and-devices>
