---
title: Micro-Frontends
summary:
  One website built from parts that separate teams release on their own. It buys
  independence and charges for it in bytes, versions, and coordination.
type: concept
status: reviewed
tags: [architecture, deployment, performance, teamwork]
last-verified: 2026-12-30
aliases: [micro frontend, microfrontends]
terms:
  Vertical split (frontend): "#split-by-page"
  Module federation: "#split-inside-a-page"
  Server-side composition: "#composing-on-the-server"
  Shared dependency (frontend): "#sharing-without-coupling"
requires:
  - ./where-to-render.md
---

# Micro-Frontends

## TL;DR

- A _micro-frontend_ is a part of a website that one team builds and releases
  without the others. It answers an organizational problem: teams that wait for
  each other to release.
- Splitting **by page** is the simplest form. Parts **inside one page** share
  styles, global names, and often the framework version.
- Each part that brings its own framework adds those bytes again. Sharing one
  copy saves them and ties the teams' upgrades together.
- Try a **modular frontend** in one repository first. It gives boundaries and
  ownership without separate releases.

## Why it matters

Picture an online shop with one frontend application. Six teams change it, and
it ships as one build. Priya, on the checkout team, fixes a wrong delivery fee
in the morning. A broken test in search stops her fix, because both travel in
the same release. Customers keep seeing the wrong fee until another team repairs
code that she has never opened. The more teams share the build, the more often
somebody else's work decides when yours goes out.

Backend engineers know this problem as the reason for
[microservices](../../software-engineering/architecture/microservices.md#independent-deployability).
Micro-frontends apply the same idea to the code that runs in the browser. Cam
Jackson's 2019 description defines them as independently deliverable frontend
applications composed into a greater whole. It lists four benefits: incremental
upgrades, smaller codebases, independent deployment, and autonomous
teams[^jackson].

The browser makes this harder than the backend does, because the parts of a page
often share one document on the user's device. What they duplicate the user
downloads, and what they share can break all of them.

## How it works

### The problem is teams

The split only pays when it removes waiting between teams. So draw the lines
where the teams are, following
[Conway's law](../../software-engineering/architecture/microservices.md#conways-law):
a system tends to copy the communication paths of the organization that builds
it. Each team should own a slice of the business, such as search or checkout,
from the screen down to its API. Jackson warns against teams formed around
"horizontal" concerns such as styling or forms, because slices of the business
keep each team's work together[^jackson].

A team's slice often needs its own server endpoints too. A
[backend for frontend](../../system-design/core-technologies/api-gateway.md#aggregation-and-backends-for-frontends)
owned by the same team keeps it from waiting on a shared API.

We found no study that gives a team count at which the split starts to pay. A
review published in 2021 analyzed 43 sources, gathered up to 2020, on why
companies adopted micro-frontends and what went wrong. Only 3 of them were
peer-reviewed, and the rest were articles, talks, and similar
material[^peltonen]. Treat any number you hear as somebody's experience. The
signal you can measure in your own company is the wait: how long a finished
change sits before it reaches users, and why.

Teams can join their parts at three moments. The build can do it, a server can
do it per request, or the browser can. Publishing each part as a package and
building them together looks like a split. It still needs a new release of the
whole application for every change, so Jackson strongly advises against this
approach[^jackson].

### Split by page

In a _vertical split_, each team owns whole pages. `/search` belongs to one team
and `/checkout` to another. A
[reverse proxy](../../system-design/core-technologies/api-gateway.md#gateway-balancer-proxy-mesh),
which is a server that forwards each request to the right application, sends
every path to its owner. The teams agree on URLs and little else.

The Next.js documentation calls this pattern _multi-zones_: several applications
serve different paths of one domain. Moving between pages of one application
keeps the current document. Moving into another application is a full page load,
so the documentation advises keeping pages that are visited together in the same
one[^next].

That full load is the main cost. The browser discards the old document, so the
new application starts again and in-memory state is lost. If `/search` keeps the
basket only in memory, `/checkout` opens with an empty one. State that must
survive goes into the URL, a cookie, or
[browser storage](../browser/browser-storage.md#five-places-to-keep-data).
[View transitions](../css-and-layout/motion-and-transitions.md#view-transitions)
can soften the visual jump between two documents.

The other choice is a small shared application, a _shell_, that owns
[client-side routing](../components-and-state/client-side-routing.md#a-page-change-without-a-page-load)
and loads each team's code on demand. Navigation stays in one document, so the
teams now share everything in
[Sharing without coupling](#sharing-without-coupling). To choose, ask how often
one visit crosses from one team's pages to another's. Once per order, a full
load is acceptable. On every second click, a shell may earn its cost.

### Split inside a page

A product page may show product details, reviews, and recommendations, each
owned by a different team. Something in the browser then has to fetch each part
and give it a place on the screen.

#### Iframes

An _iframe_ is an element that shows another HTML document inside the page. Each
one has its own document, so its styles and scripts stay apart. A frame from
another origin (another scheme, host, or port) cannot be read by your scripts,
and the two talk through messages with `postMessage`[^iframe].

The price of that wall is that each frame costs extra memory and processing, and
needs a `title` so screen reader users know what it holds[^iframe]. Jackson adds
that routing, history, deep links, and responsive layout all get
harder[^jackson]. Frames suit a part you do not trust, such as a third party's
widget. A `sandbox` attribute limits what the frame may do. Do not combine
`allow-scripts` with `allow-same-origin` for content from your own origin,
because that content can then remove the sandbox[^iframe].

#### Web components

A team can ship its part as a
[custom element](../components-and-state/component-design.md#web-components),
for example `<reviews-panel>`. The page only needs the tag name, its attributes,
and the events it sends, so each side may use a different framework or none.

Tag names are global, and defining an existing name throws an error[^define].
_Scoped custom element registries_, which give part of a page its own names,
reached all three browser engines in October 2026[^status].

#### Modules loaded at run time

The most flexible choice is to load another team's JavaScript as a module while
the page runs. An
[_import map_](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap)
is the browser's own tool for this. It is a JSON block that says which URL a
name such as `reviews/panel` stands for[^importmap]. A team releases by
publishing new files and changing that one URL.

_Module federation_ does the same job through build tools. Each build can
_expose_ modules, and another build can load them from its URL while running.
Plugins exist for webpack, Rspack, and Vite, among others, and version 2.0 of
the project became stable in February 2026[^mf]. Beyond loading, it negotiates
which copy of a shared library to use.

The loading code needs a plan for a part that is slow or missing:

```ts
async function mountReviews(slot: HTMLElement): Promise<void> {
  const tooSlow = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("timeout")), 3000),
  );
  try {
    // The import map or a federation plugin resolves this name.
    await Promise.race([import("reviews/panel"), tooSlow]);
    slot.replaceChildren(document.createElement("reviews-panel"));
  } catch (error) {
    report(error); // Stands for your error monitoring.
    slot.textContent = "Reviews are not available right now.";
  }
}
```

This catches a part that fails to load, but not an error that it throws later.
Each team handles those at the
[boundary of its part](../../software-engineering/code-design/error-handling.md#where-to-handle-it).

### Composing on the server

_Server-side composition_ joins the parts before the page reaches the browser.
Each team runs a service that returns a piece of HTML, called a _fragment_, and
a layout service puts the fragments into one page. The user receives ordinary
HTML, which is
[rendering on each request](./where-to-render.md#four-places-for-the-same-work)
split among teams.

Tailor, a layout service that Zalando open-sourced, shows the moving parts. Its
repository has been archived since December 2022, so read it as an example. It
requests fragments in parallel and streams them into the response. A fragment
marked `primary` decides the page's status code. Each fragment has a timeout,
3000 ms by default, and may name a fallback URL[^tailor].

```mermaid
sequenceDiagram
    accTitle: A layout service builds one page from fragments
    accDescr: The layout service asks two fragment services in parallel. The product service answers, the reviews service times out, and the page goes out with a fallback in its place.
    participant B as Browser
    participant L as Layout
    participant P as Product
    participant R as Reviews
    B->>L: GET /item/7
    par in parallel
        L->>P: product fragment
    and
        L->>R: reviews fragment
    end
    P-->>L: HTML, status 200
    Note over R: too slow
    L-->>B: page with a fallback for reviews
```

_Figure: The page's status follows the primary fragment, and a slow secondary
fragment does not take the page down._

Here the product fragment is the primary one. It answers 200, so the page is a
200, although reviews never arrived in time. If reviews were primary, the slow
service would decide the status of a page whose product is ready. So mark the
fragment that the page exists for.

The same joining can happen at an
[edge server](../../system-design/networking-and-security/cdn.md), close to the
user.

Server composition sends HTML, so the parts that react to clicks still need
JavaScript and
[hydration](./hydration-and-islands.md#html-that-does-not-react-yet), the step
that attaches behavior to that HTML. If every fragment brings its own framework,
the duplication returns.

### Sharing without coupling

Parts in one document share more than the screen. They share CSS rules, the
global `window` object, custom element names, the history, and the origin's
storage and cookies.

**Styles.** A rule such as `h2 { color: blue }` from one team applies to every
team's headings[^jackson]. Scope styles by convention, with build-time class
names, or with
[Shadow DOM](../components-and-state/component-design.md#web-components), which
stops page selectors from matching inside a component.
[Cascade layers](../css-and-layout/css-cascade.md#layers) let you decide whose
rules win.

**State.** Let parts talk rarely, through the URL or through named events, and
keep each team's data private[^jackson]. A shared client store is the frontend
version of a shared database, because every team depends on its shape. An
event's name and payload are a contract between teams, so version them like an
API.

**Libraries.** A _shared dependency_ is a library that the parts load once
instead of bundling a copy each. It saves bytes, and it creates a contract that
says everyone accepts the same version. Jackson warns that a breaking change in
it can force the coordinated release that the split set out to avoid[^jackson].

Module federation makes that choice a setting. By default, parts with different
versions can each load their own copy. With `singleton: true`, only one copy
loads. The higher version wins, and the side with the lower one gets a
warning[^mf].

Say the product details were built and tested with version 5.1 of a singleton
library. The reviews team releases a part that brings 5.3, and the page now
loads only 5.3. So the product details run in production against a version that
their team never tested, on a day when that team released nothing.

An
[import map](../web-performance/bundling-and-code-splitting.md#without-a-bundler)
states the same choice openly. Its `scopes` key can give code under `/reviews/`
version 4 of a library while everything else gets version 5, and the user then
downloads both[^importmap]. Several import maps on one page merge in Chromium
133, Safari 18.4, and, since December 2026, Firefox 162[^status]. A later rule
never replaces an earlier one, and older versions accept only one
map[^importmap].

### When one part fails

Separate releases mean that any part can be broken or absent on any day. Decide
for each one what the page does then. Reviews can show a short message. A
checkout button cannot, so that part belongs in the page's primary application,
or the page should show an honest error.

Keep the fallback accessible, with readable text where the part was and no jump
of focus.
[Route each part's errors](../frontend-in-practice/monitoring-real-users.md#errors-in-the-browser)
to its owners, as Allegro does with its on-call engineers[^allegro].

### Keeping it one product

Users do not know where one team ends. Differences in button styles, fonts,
wording, and keyboard behavior are what they notice. In the review above,
consistency was the technical problem that sources raised most often, 10 of
43[^peltonen].

Share design decisions, such as colors and spacing, as
[named values](../frontend-in-practice/design-systems.md#tokens). Share basic
components as a library with a clear owner[^jackson]. That library is a shared
dependency too, so decide how far behind a team may fall.

[Tests](../frontend-in-practice/testing-user-interfaces.md#what-to-test-in-an-interface)
follow the same split. Each team tests its own part fully. A few tests run the
assembled page, to check that the parts load and the main journeys work. Without
them, nobody's pipeline sees that page until users do. A _consumer-driven
contract_, a test in which the user of an interface states what it relies on,
catches a broken event or URL before release[^jackson].

### What users pay

Suppose a framework is 45 kB after compression and each team's own code is 30
kB. These are givens. A page shows parts from four teams. Built as one
application, it sends one framework and four lots of team code, which is 165 kB.
If each part brings its own framework, the page sends 300 kB. With one shared
copy it is 165 kB again.

The device must also parse and run each copy. Independent builds can still send
_less_ than one application that ships every page's code at once[^jackson], so
compare against what you would really build.

```figure
name: split-cost
alt:
  A table of teams showing what the first screen downloads and which teams a
  release ties together, for one application, one application per page, or many
  applications on one page, with or without a shared framework.
teams: 4
guide:
  - "**The dropdowns** choose the split, the number of teams, and what is being
    released."
  - "**A box marked `fw 45`** is one copy of the framework, 45 kB. **A box marked
    `30`** is one team's own code."
  - "**`loads later`** means that the first screen does not need this team's
    code. **`■ in`** marks a team that must be ready for this release."
  - "**The bold line** totals the first screen, the download after every part has
    been used, and the teams in the release. The sizes are givens."
  - "Start with four apps on one page. Turn on the shared copy and watch the
    bytes fall. Then release a new framework major and watch who joins."
```

_Figure: A shared framework turns duplicated bytes into a coordinated upgrade.
You choose which of the two to pay._

The figure opens on the 300 kB page. The shared copy saves three frameworks, or
135 kB, and team 1 can still release a feature alone. The bill comes with a new
framework major, when the release grows from one team to all four. So share the
copy if the bytes break your budget and the teams can plan that upgrade
together. If they cannot, pay for own copies.

### Before you split

The default alternative is a _modular frontend_: one repository and one build,
cut into modules by business area. It is the browser's version of a
[modular monolith](../../software-engineering/architecture/modular-monolith.md#module-boundaries).

A lint rule rejects imports that reach past a module's public entry point.
[One repository](../../software-engineering/delivery/monorepo.md#keep-ownership-clear)
can require the owning team's review, and
[feature flags](../../software-engineering/delivery/feature-flags.md) let that
team release after the code is deployed. Code for each route loads only when the
route opens, and the pipeline
[builds and tests only what changed](../../software-engineering/delivery/monorepo.md#build-only-what-changed).

It does not give a team its own release schedule. If the shared pipeline is fast
and the main branch stays releasable, teams may not need one. If they still
wait, split the part that waits, and leave the rest.

## Trade-offs

| Approach                    | Release alone | Isolation in the page        | Extra bytes                  | Main cost                        |
| --------------------------- | ------------- | ---------------------------- | ---------------------------- | -------------------------------- |
| Modular frontend, one build | No            | None, checked by lint        | None                         | One pipeline for everyone        |
| One application per page    | Yes           | Separate documents           | Framework again across pages | Full page loads                  |
| Server or edge fragments    | Yes           | Styles and scripts can clash | Depends on the fragments     | A layout service to run          |
| Iframes                     | Yes           | Strong                       | A document per frame         | Layout, routing, focus, messages |
| Web components at run time  | Yes           | Styles, with Shadow DOM      | Each element's libraries     | Global names, a contract per tag |
| Modules at run time         | Yes           | None                         | Depends on sharing           | Version negotiation at run time  |

Every part that releases alone also needs a pipeline and monitoring of its own.

## Failure modes

- **A new supply path.** Run-time loading executes whatever the remote URL
  serves, with your page's rights. So a tampered file there can do whatever your
  own scripts can. Load only from origins you control, and limit them with a
  [Content Security Policy](../../system-design/security/injection-attacks.md#a-second-line-of-defense).
- **Distributed monolith.** Parts must still ship together, because they share a
  store, an unversioned event, or a framework upgrade. You pay for the split and
  get one release.
- **Version drift.** Each team upgrades when it likes, so old versions can stay
  for years. Codat found one part still on a React version that had been out of
  support for almost five years[^codat]. Set a window, such as one major behind
  at most, and check it in the pipeline.

## In practice

Published accounts go both ways, and each describes one company.

**Kept and improved.** In August 2026, Allegro described more than 120 teams and
about 1,200 npm packages rendered by one service. Releases used to go out in
manual groups twice a day, so teams waited for each other. The packages are
still built into that service, which now deploys automatically three times each
business day. After a deployment, each team switches its own new version on,
with traffic moved in steps[^allegro].

**Moved to a central platform.** Zalando began splitting its site into fragments
owned by teams in 2015, and says this helped it ship features quickly. By 2018
it saw inconsistent user experience from differing technology stacks, and a high
barrier for teams adding features. It built a single framework with central
deployment, where teams work in one repository. By March 2021 that served about
90% of traffic[^zalando].

**Merged back.** In July 2026, Codat described merging its separately deployed
frontend applications into one, which took about four months. Separate deploys
had been worth having, it says, but it paid with diverging library versions,
contracts checked only at run time, and repeated setup work. The author would
still split if the build could not keep up, during a migration off an old stack,
or after an acquisition[^codat].

## Worked example

**The situation.** A shop has six teams and one frontend application, released
once a week. The payments team must be able to ship a fix within an hour, and
the others say the weekly release is slow. The product page shows parts from
three teams, and its JavaScript budget for the first screen is 170 kB. The
framework is 45 kB and each team's code is 30 kB. All of these are givens of the
exercise.

**Step 1: find the wait.** The team measures why changes sit. Most of the delay
is the weekly schedule and a slow test run, which no split is needed to fix.
They release daily, run only the affected tests, and put unfinished work behind
flags. Five teams are now content.

**Step 2: split the part that still waits.** Payments needs its own schedule.
The checkout pages become a separate application, chosen by path. The cost is
one full page load between cart and checkout, and a second copy of the framework
to download. That is acceptable, because users cross this line once per order.
The cart goes to the server, so nothing important lives in memory.

**Step 3: check the product page.** Suppose its three parts were loaded at run
time instead. The script `scripts/experiments/micro-frontends.ts` gives these
results.

| Product page          | First screen | Within 170 kB? | A framework major needs |
| --------------------- | ------------ | -------------- | ----------------------- |
| One build             | 135 kB       | Yes            | All three teams         |
| Run time, own copies  | 225 kB       | No             | One team at a time      |
| Run time, shared copy | 135 kB       | Yes            | All three teams         |

Sharing meets the budget and costs the same coordination as one build. It adds
run-time version negotiation and buys only separate feature releases. The daily
release already satisfies these teams, so the product page stays in one build.

**Step 4: plan the failure.** Checkout can now fail alone, so the proxy serves a
plain error page with a link to the cart. A contract test covers the cart's URL
and data shape. A check fails either build if its component library falls more
than one major behind.

**What the split did not solve.** The library and the URL contract still need
people from both sides to agree. A framework upgrade is now two pieces of work.

**The result.** One separate application for checkout, one modular frontend for
everything else, and no duplicated framework on any single page.

## In an interview

**Bring it up when** the design question involves several teams on one product,
or a gradual rewrite of an old frontend. A small team does not need it.

**Say it in one breath:** "I'd keep one modular frontend until teams block each
other's releases. Then I'd split by page first, because the browser already
keeps pages apart. I would compose inside a page only where one screen has
several owners, and I'd decide what shares the framework."

**Expect these follow-ups:**

- What happens when a part changes its events?
- Two teams need different framework majors. What now?
- What does the user see when a remote part is down?
- What would make you merge the parts again?

## Self-check

<details>
<summary>A team adds <code>singleton: true</code> to the framework. What did it gain, and what did it give up?</summary>

The page loads one copy, which saves bytes and avoids two copies of the
framework's state. The higher version wins, so a part may run against a version
it never tested, and a breaking upgrade needs every team.

</details>

<details>
<summary>Four parts on one page each bundle a 45 kB framework and 30 kB of code. What is downloaded, and what with sharing?</summary>

4 × (45 + 30) = 300 kB with own copies. With one shared copy it is 45 + 4 × 30 =
165 kB.

</details>

<details>
<summary>What would tell you that a split was a mistake?</summary>

Teams still release together, or one team now owns all the parts. The first
means the parts are coupled, and the second means the reason for the split is
gone.

</details>

## Related

- [Where to Render](./where-to-render.md) — the server, edge, and browser
  choices that decide where parts can be joined.
- [Microservices](../../software-engineering/architecture/microservices.md) —
  the same trade on the backend, with independent deployability as the test.
- [Modular Monolith](../../software-engineering/architecture/modular-monolith.md)
  — how to enforce boundaries inside one release.
- [One Repository or Many](../../software-engineering/delivery/monorepo.md) — a
  separate question from how many things you deploy.

## Sources

[^jackson]:
    Cam Jackson. "Micro Frontends." martinfowler.com, 2019.
    <https://martinfowler.com/articles/micro-frontends.html>

[^peltonen]:
    Peltonen, Mezzalira, Taibi. "Motivations, Benefits, and Issues for Adopting
    Micro-Frontends: A Multivocal Literature Review." Information and Software
    Technology, 2021. <https://arxiv.org/pdf/2007.00293v3>

[^next]:
    Vercel. "How to build micro-frontends using multi-zones and Next.js."
    Next.js documentation, 2026.
    <https://nextjs.org/docs/app/guides/multi-zones>

[^iframe]:
    MDN Web Docs. "`<iframe>`: The Inline Frame element." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe>

[^define]:
    MDN Web Docs. "CustomElementRegistry: define() method." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/CustomElementRegistry/define>

[^importmap]:
    MDN Web Docs. "`<script type="importmap">`." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap>

[^status]:
    Web features explorer. "Multiple import maps" and "Scoped custom element
    registries." Accessed December 2026.
    <https://web-platform-dx.github.io/web-features-explorer/features/import-maps-multiple/>
    and
    <https://web-platform-dx.github.io/web-features-explorer/features/scoped-custom-element-registries/>

[^mf]:
    Module Federation. "shared," "MF 2.0 Stable Release," and the blog index,
    which dates that release. 2026.
    <https://module-federation.io/configure/shared.html>,
    <https://module-federation.io/blog/v2-stable-version.html>, and
    <https://module-federation.io/blog/index.html>

[^tailor]:
    Zalando. "Tailor" (README). Accessed December 2026.
    <https://github.com/zalando/tailor>

[^allegro]:
    Piotr Fryga. "How we achieved independent deployments in a micro-frontend
    architecture." Allegro Tech Blog, 2026.
    <https://blog.allegro.tech/2026/08/how-we-achieved-independent-deployments-in-a-micro-frontend-architecture.html>

[^zalando]:
    Jan Brockmeyer. "Micro Frontends: from Fragments to Renderers (Part 1)."
    Zalando Engineering Blog, 2021.
    <https://engineering.zalando.com/posts/2021/03/micro-frontends-part1.html>

[^codat]:
    Brett Dorrans. "Why we deleted our micro-frontends." Engineering at
    Codat, 2026.
    <https://engineering.codat.io/blog/why-we-deleted-our-micro-frontends>
