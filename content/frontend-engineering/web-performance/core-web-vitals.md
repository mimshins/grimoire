---
title: Core Web Vitals
summary:
  Three field metrics for how fast a page shows, how fast it answers, and how
  still it stays, with what their thresholds mean and how to act on them.
type: concept
status: reviewed
tags: [frontend, performance, web, observability]
last-verified: 2026-12-30
aliases: [web vitals, page speed metrics]
terms:
  User-centric metric: "#what-the-user-feels"
  LCP: "#loading"
  Largest Contentful Paint: "#loading"
  INP: "#responding"
  Interaction to Next Paint: "#responding"
  CLS: "#staying-still"
  Cumulative Layout Shift: "#staying-still"
  Lab data: "#lab-and-field"
  Field data: "#lab-and-field"
requires:
  - ../browser/html-to-pixels.md
---

# Core Web Vitals

## TL;DR

- **Core Web Vitals** are three measurements that Google defines for real
  visits. **LCP** times the largest content, **INP** times the answer to input,
  and **CLS** scores content that jumps.
- "Good" means LCP at most 2.5 s, INP at most 200 ms, and CLS at most 0.1, each
  at the 75th percentile of page loads.
- Split a slow number into parts before you fix it. LCP has four and INP has
  three, and the wrong fix only moves time between parts.
- **Field data** from real users is the verdict. **Lab data** from a test
  machine is the tool for finding the cause, and the two often disagree.
- As of December 2026, LCP and INP are measurable in Chromium, Firefox, and
  Safari. CLS is Chromium-only.

## Why it matters

A team wants to know whether its pages are fast, and the oldest answer is the
browser's `load` event. It fires when the page and its resources arrive, which
says little about what the user saw[^lcp]. A page that sends an empty shell can
fire `load` early and then fetch its real content. Another can show everything
at once and fire `load` late, because an image far below the screen is still
downloading.

One number for "load time" also misses what happens next. A page can appear
quickly, ignore a tap, and then push the button away as the finger comes down.
So the measurement has to follow the whole visit, with a separate number for
each kind of failure.

## How it works

### What the user feels

A _user-centric metric_ measures a moment that a person notices, such as content
appearing, instead of an internal event of the browser. Google's Web Vitals
program picked three of these as the _core_ set, one each for loading,
responding, and staying still[^vitals].

| Metric | Question it answers        | Good     | Needs improvement | Poor     |
| ------ | -------------------------- | -------- | ----------------- | -------- |
| LCP    | When did the content show? | ≤ 2.5 s  | up to 4 s         | > 4 s    |
| INP    | How fast did it answer?    | ≤ 200 ms | up to 500 ms      | > 500 ms |
| CLS    | How much did it jump?      | ≤ 0.1    | up to 0.25        | > 0.25   |

These are the values published as of December 2026[^thresholds]. The set can
change, though. INP replaced an older metric, First Input Delay, in
2024[^vitals]. Google says stable metrics change at most once a year[^vitals].
What did arrive in 2026 is a new, still experimental way to count page views in
[single-page apps](#soft-navigations).

#### Why the 75th percentile

A site has as many load times as it has visits, so one value has to stand for
them all. Core Web Vitals use the 75th
[percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages).
A page passes when at least three of four page views meet the "good"
value[^thresholds]. You count mobile and desktop separately[^vitals].

Google's reasons are two. A high percentile covers most visits. A very high one,
though, moves with a few broken connections[^thresholds]. With 100 visits, about
5 bad samples can change the 95th percentile, while it takes about 25 to change
the 75th[^thresholds]. In effect this is a
[service level objective](../../system-design/operations/slos-and-error-budgets.md#sli-slo-and-sla),
and it says nothing about how slow the other quarter is.

#### Where the thresholds came from

Google chose each "good" value to satisfy two tests. It should feel good,
according to research where there is any. Real sites should also be able to
reach it, which meant that at least 10% already did[^thresholds].

- **LCP.** Research on attention gives a range of about 0.3 to 3 s. Well-built
  sites could reach 2.5 s consistently, and not 1.5 or 2 s.
- **INP.** Research on cause and effect points to about 100 ms. Google set 200
  ms instead. On phones in May 2022, 12% of sites met 100 ms, barely above the
  10% bar, while 56% met 200 ms.
- **CLS.** There was no research to use. In Google's internal testing, shifts of
  0.15 and higher were disruptive, and 0.1 and lower were tolerable.

The "poor" values mostly mark the worst 10 to 30% of sites. The thresholds are
therefore judgment calls built on data, and the authors say no single value is
the correct one[^thresholds].

### Loading

**Largest Contentful Paint (LCP)** is the time from the start of navigation to
the paint of the largest image, text block, or video on screen[^lcp]. That
visible area is the _viewport_. The browser reports a new candidate each time
something larger appears, and the last one counts. It stops at the first tap,
scroll, or key press, because the user can now change what is on screen[^lcp].

A single LCP number does not say what to fix, so split it at the moments the
main image starts and finishes downloading[^optlcp].

```mermaid
flowchart TD
  accTitle: The four parts of LCP
  accDescr: Navigation, then time to first byte, then resource load delay, then resource load duration, then element render delay, ending at the LCP paint.
  N["Navigation starts"] -->|"time to first byte"| H["First byte of HTML"]
  H -->|"resource load delay"| S["Image request starts"]
  S -->|"resource load duration"| E["Image has arrived"]
  E -->|"element render delay"| P["Largest paint: LCP"]
```

_Figure: The four parts have no gaps and no overlap, so their sum is the LCP of
that visit[^optlcp]._

Put the times of the [worked example](#worked-example) on the four arrows: 800,
1,500, 900, and 600 ms, which add up to 3,800. The second arrow is the longest.
For those 1,500 ms nothing downloads the image, because the browser does not
know about it yet. A smaller file cannot shorten that arrow.

| Part                   | What makes it long                        | Usual fix                            |
| ---------------------- | ----------------------------------------- | ------------------------------------ |
| Time to first byte     | Redirects, slow server, far from the user | Cache near the user, fewer redirects |
| Resource load delay    | The browser learns of the image late      | Name it in the HTML, raise priority  |
| Resource load duration | Big file, slow link, competing downloads  | Smaller file, closer server          |
| Element render delay   | CSS or scripts block painting             | Remove blockers, send HTML with text |

A text LCP drawn with a system font has no resource, so the two middle parts are
zero[^optlcp]. As a guide, Google suggests that the two delays each stay under
10% of the total. The rest then goes to the first byte and the
download[^optlcp].

Look at resource load delay first. The browser scans incoming HTML early for
files to fetch. It cannot see an image that only a script or a stylesheet
names[^optlcp]. Put the image in an `<img>` tag, add `fetchpriority="high"` to
it, and never [lazy-load](./loading-priorities.md#lazy-loading) it[^optlcp].
[Loading priorities](./loading-priorities.md#the-browser-already-guesses)
explains how the browser orders requests, and
[render-blocking resources](../browser/html-to-pixels.md#what-blocks-the-first-paint)
explains why CSS and scripts hold back paint.

### Responding

**Interaction to Next Paint (INP)** is the time from a user's input to the next
frame the browser paints. The page reports close to its slowest
interaction[^inp]. An _interaction_ is one click, tap, or key press with all the
events it fires. Scrolling, hovering, and zooming do not count[^inp].

The browser does this work on one
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything),
so an interaction has three parts[^inp].

- **Input delay** comes from other work, often a
  [long task](../browser/tasks-microtasks-frames.md#long-tasks) such as script
  startup.
- **Processing duration** is your handlers. Do what the next frame needs, then
  [give the thread back](../browser/tasks-microtasks-frames.md#giving-the-thread-back)
  and do the rest later.
- **Presentation delay** is the wait from the end of your handlers to the next
  frame. It is mostly style, layout, and paint, which cost more on a larger
  page. A handler that
  [forces layout](../browser/layout-paint-composite.md#reading-that-forces-layout)
  adds to processing duration instead.

Imagine a tap on a menu that lands while a script still has 250 ms to run. The
menu's handler needs 10 ms, and the frame that shows the menu needs 40. The tap
takes 300 ms, and "good" ends at 200. So a fast handler still scores badly when
the tap waits or the frame is expensive.

INP also stops at the next paint. A save button that shows "Saving" at once
scores well even if the server takes three seconds[^inp]. On a busy page INP
ignores one of the worst interactions for every 50, so one freak delay does not
decide the value. A visit without input has no INP at all[^inp].

### Staying still

A _layout shift_ happens when something already visible starts in a different
place in the next frame[^cls]. Adding an element is not a shift by itself, and
neither is resizing one, unless it pushes something else.

Each shift gets a score, which is the product of two fractions:[^cls]

- **Impact fraction**: the visible area covered by the moved elements, before
  and after together, divided by the viewport's area.
- **Distance fraction**: the longest distance any of them moved, divided by the
  viewport's width or height, whichever is larger.

Take a toy phone viewport of 360 by 640 units. A header ends at 56, and content
fills the screen below it. An 80-unit banner then arrives under the header and
pushes everything down. Before and after together, the moved content covers 56
to 640. That is 584 of 640 units, so impact is 0.9125. Distance is 80 / 640 =
0.125. The score is 0.9125 × 0.125 = 0.114, and this one banner already misses
the 0.1 limit.

**Cumulative Layout Shift (CLS)** is not the sum over the whole visit, despite
its name. Shifts less than 1 s apart form a group that lasts at most 5 s. CLS is
the total of the worst group[^cls]. One visit has shifts of 0.05 at 1.0 s, 0.04
at 1.6 s, and 0.07 at 10 s. The first two form a group of 0.09, and the third
stands alone. So CLS is 0.09 and not 0.16.

The score skips shifts within 500 ms of a tap, click, or key press, since the
user asked for a change. Scrolling does not earn that exemption. Animating with
`transform` moves pixels without causing a layout shift[^cls].

```figure
name: shift-score
alt:
  A toy phone page where a banner, an image, and a web font arrive late. A table
  shows the layout shift score of each arrival and their sum, which changes when
  room is reserved.
guide:
  - "**A thick outline and an arrow** mark a block that moved in the last step,
    and a dashed line shows where its top edge was."
  - "**The bar at the right edge** is the height of the impact region."
  - "**Sum so far** is the CLS of this toy page of full-width blocks, whose three
    arrivals land less than a second apart."
  - "**Try** reserving only the image room, then step three times. The banner and
    the font together still miss the limit."
```

_Figure: Reserve room for everything that arrives late, because one unreserved
banner or image can miss the limit alone._

Step through the figure with nothing reserved. The banner scores 0.114, the
image 0.215, and the font 0.034, so the sum is 0.363, which is poor. The image
moves less of the screen than the banner does, but it pushes content 200 units
instead of 80. Reserve room for the banner and the image, and only the font's
0.034 is left, which is good.

The usual causes are images and embeds without dimensions, inserted banners or
ads, and web fonts that differ in size from the fallback[^cls]. The fixes are to
[reserve the box](./images-and-fonts.md#room-before-it-arrives) and to
[match the fallback font](./images-and-fonts.md#fonts-that-shift-the-page).

#### Reading the entries

A page can watch its own visit with `PerformanceObserver`, the browser's API for
timing entries. This sketch logs each LCP candidate and builds CLS from the
shifts[^lcp][^cls].

```ts
new PerformanceObserver(list => {
  const latest = list.getEntries().at(-1);
  if (latest) console.log("LCP candidate", latest.startTime);
}).observe({ type: "largest-contentful-paint", buffered: true });

type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean };
let cls = 0;
let group = 0;
let first = 0;
let previous = 0;
new PerformanceObserver(list => {
  for (const shift of list.getEntries() as Shift[]) {
    if (shift.hadRecentInput) continue;
    const joins =
      group > 0 &&
      shift.startTime - previous < 1000 &&
      shift.startTime - first < 5000;
    if (!joins) first = shift.startTime;
    group = joins ? group + shift.value : shift.value;
    previous = shift.startTime;
    cls = Math.max(cls, group);
    console.log("CLS so far", cls);
  }
}).observe({ type: "layout-shift", buffered: true });
```

The entries are raw material. The sketch ignores background tabs and restores
from the
[back/forward cache](../components-and-state/client-side-routing.md#staying-a-multi-page-site),
where the metrics have their own rules. Google's `web-vitals` library handles
those[^lcp][^cls].

#### Outside Chromium

LCP and INP have been measurable in Chromium, Firefox, and Safari since Safari
26.2 arrived on 12 December 2025[^baseline]. Their numbers differ slightly.
Chrome times the paint up to the moment the pixels reach the screen, and Firefox
and Safari stop a little earlier[^baseline]. The browser API for layout shifts
is still Chromium-only as of December 2026[^shiftsupport].

### Lab and field

**Field data** comes from real visits, on the devices and networks your users
have. **Lab data** comes from loading a page on one machine, with one network
setting, from one place[^lab]. Field data is a distribution, and a lab run is
one sample that may sit anywhere in it[^lab].

| Why they differ | In the lab                       | In the field                           |
| --------------- | -------------------------------- | -------------------------------------- |
| Cache           | Usually empty                    | Many visits are repeats                |
| LCP element     | Same every run                   | Varies with screen, login, experiments |
| INP             | Needs a scripted or manual input | Comes from what users really do        |
| CLS             | Mostly shifts during load        | Also shifts after scrolling            |

A tool that only loads a page cannot measure INP. It reports _Total Blocking
Time_ instead, which adds up how long long tasks blocked the main thread during
load, as a stand-in[^vitals]. It can mislead, because it knows nothing about
when people tap[^lab]. Use field data to decide what matters. Use the lab to
reproduce it and to catch regressions before release[^lab].

#### The public Chrome dataset

The **Chrome UX Report (CrUX)** is Google's public dataset of field measurements
from Chrome users[^crux]. It feeds Google's PageSpeed Insights and Search
Console tools[^vitals]. It reports over a 28-day window[^lab], so a fix shows up
gradually. A week after a release, 21 of the 28 days still describe the old
page. It includes only users who opted in through their settings, and only
public sites with enough visitors. It leaves out Chrome on iOS, Android WebView,
and other Chromium browsers such as Edge[^crux]. Collect your own field data as
well, the subject of
[Monitoring Real Users](../frontend-in-practice/monitoring-real-users.md#speed-in-the-field),
to learn which element or interaction is behind a number.

#### What search ranking says

Google says its core ranking systems use Core Web Vitals. It also says good
scores do not guarantee a top rank, and relevant content can win despite a worse
experience. Chasing a perfect score only for ranking may waste time[^search].

### Finding the slow part

Work from the outside in. Use field data by page type and device to pick the
failing metric. Split it into parts: four for LCP, three for INP, and the single
shifts for CLS. Reproduce the worst part in the lab, fix it, and confirm in the
field.

#### Soft navigations

A _single-page app_ changes its content and URL with JavaScript, without
[loading a new page](../components-and-state/client-side-routing.md#a-page-change-without-a-page-load).
This is a _soft navigation_. The stable metrics count the whole session as one
page view. So one LCP comes from the landing view, while INP and CLS are taken
across every view[^softnav]. Priya lands on a product list that paints in 1.9 s,
then opens five products that take 4 s each. The visit reports an LCP of 1.9 s,
and the five slow screens leave no trace in that number.

Chrome 151, released in July 2026, added an API that detects soft
navigations[^softnav][^softsupport]. No other engine had it as of December
2026[^softsupport]. Since October 2026, CrUX publishes experimental variants of
the metrics that count each soft navigation as a view. The stable scores are
unchanged. Google aims to make the variants official in May 2027, subject to
feedback, and Search Console would then use them[^softnav].

## Trade-offs

- **They are proxies.** The largest element may not be the one your users came
  for, and INP says nothing about how long the whole task took.
- **The percentile hides the tail.** A quarter of page views can be far worse
  than the number you report.
- **The sample is partial.** CrUX sees only some Chrome users, and CLS only
  Chromium. Add your own measure for what matters on your page, such as the time
  until search results appear.

### What the business studies show

Many published numbers are case studies by a company about itself, shared by a
browser or tool vendor. That does not make them false, but you see the ones
somebody chose to publish.

- Vodafone ran an A/B test, which splits visitors at random between two versions
  of a landing page. The version with 31% better field LCP had 8% more
  sales[^vodafone]. Google, which defines the metric, published the account.
- Microsoft's Bing slowed some users' server responses by 100 and 250 ms for two
  weeks. Each 100 ms changed revenue by 0.6%[^kohavi]. This is a controlled test
  in a peer-reviewed paper, on one search engine in 2013, and it measured server
  delay rather than a Web Vital.

Comparing fast and slow visits without an experiment is weaker, because people
with fast phones may also buy differently. The Bing authors warn that most
amazing results from small changes prove false on careful review[^kohavi]. So
test on your own users before you promise a revenue figure.

### A performance budget

A _performance budget_ is a limit that a team agrees not to exceed and checks
automatically. It turns "keep it fast" into a failing build or an alert. Field
data arrives too late to block a change, so add lab and size limits. These are
example limits for one page type:

| Layer | Budget                                                    | Checked        |
| ----- | --------------------------------------------------------- | -------------- |
| Field | p75 LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, phone visitors  | Weekly, alerts |
| Lab   | LCP, CLS, and Total Blocking Time on a fixed test profile | Every change   |
| Bytes | Compressed JavaScript and LCP image size for the route    | Every build    |

Byte limits are the most stable check. A script also has a
[parse and run cost](./bundling-and-code-splitting.md#the-cost-after-download).

## Worked example

**The situation.** A product page fails LCP for phone users, and a lab run on a
slow profile reproduces it. All timings are givens of the exercise:

- The first byte arrives at 800 ms.
- A script inserts the product image, so its request starts at 2,300 ms.
- The image takes 900 ms to download.
- The same script keeps the content hidden until 3,700 ms, and painting then
  takes 100 ms.

**Step 1 — Split the number.** LCP is 3,800 ms, which needs improvement. The
first byte takes 800 ms, load delay 1,500, load 900, and render delay 600. Both
delays are above 10% of the total.

**Step 2 — Try the obvious fix.** Halving the image to a 450 ms download sounds
good. The image arrives earlier and then waits for the script. Render delay
grows to 1,050 ms, and LCP stays 3,800 ms.

**Step 3 — Fix discovery alone.** Put the image in the HTML with high priority,
so its request starts at 900 ms. Load delay drops to 100 ms, and render delay
grows to 2,000 ms. LCP is still 3,800 ms.

**Step 4 — Remove the block as well.** Send the content as HTML from the
[server](../rendering-and-architecture/where-to-render.md), so the script no
longer hides it. The image now paints 100 ms after it arrives, at 1,900 ms. This
assumes that the first byte still arrives at 800 ms, although building HTML on
the server can delay it[^optlcp].

| Version           | First byte | Load delay | Load | Render delay |       LCP |
| ----------------- | ---------: | ---------: | ---: | -----------: | --------: |
| Today             |        800 |      1,500 |  900 |          600 |     3,800 |
| Smaller image     |        800 |      1,500 |  450 |        1,050 |     3,800 |
| Image in the HTML |        800 |        100 |  900 |        2,000 |     3,800 |
| Both fixes        |        800 |        100 |  900 |          100 | **1,900** |

The numbers come from `scripts/experiments/core-web-vitals.ts`. The script that
hid the content set the finish time, so savings elsewhere turned into waiting.

**Step 5 — Check the other two.** Server rendering adds
[hydration](../rendering-and-architecture/hydration-and-islands.md#html-that-does-not-react-yet).
This is the step where scripts attach behavior to the HTML. A tap on "Buy"
during it has 40 ms of input delay, 260 ms of processing, and 60 ms of
presentation delay. INP for that tap is 360 ms. Show the busy state first and
move the other work to a later task. Processing drops to 60 ms and the total to
160 ms. For CLS, give the image its width and height, and hold room for the
delivery banner.

**Step 6 — Confirm in the field.** The lab proves the mechanism, not the
percentile. Watch the 75th percentile for phones after release, and remember
that the 28-day window moves slowly.

**What this did not solve.** A slow server now delays everything, because the
HTML carries the content. Time to first byte needs its own work.

## In an interview

**Bring it up when** a design has a web page whose speed matters, or someone
asks how you know a frontend is fast.

**Say it in one breath:** "I'd track LCP, INP, and CLS from real users at the
75th percentile. The limits are 2.5 seconds, 200 milliseconds, and 0.1. When one
fails, I split it into its parts and reproduce it in the lab."

**Then name the cost.** These are proxies, CrUX covers only some Chrome users,
and CLS cannot be measured in Firefox or Safari as of December 2026.

**Expect these follow-ups:**

- The lab says 1.8 s and the field says 3.5 s. Why, and which do you trust?
- You compressed the main image and LCP did not move. What happened?
- How do you measure route changes in a single-page app?

## Self-check

<details>
<summary>A phone is held upright. The element that fills the lower half of its screen moves down by a tenth of the viewport height. What is the shift score?</summary>

Before and after together it covers 50% of the screen, because the part pushed
below the edge is not visible. Impact is 0.5. The screen is taller than wide, so
distance is 0.1 and the score is 0.05.

</details>

<details>
<summary>A handler runs in 20 ms, yet INP is 600 ms. Name two places the time can be.</summary>

In the input delay, because the tap waited behind a long task. Or in the
presentation delay, because rendering the next frame was expensive, for example
on a very large page.

</details>

<details>
<summary>Why the 75th percentile and not the average or the 95th?</summary>

The average lets fast visits cancel slow ones. The 75th still means most visits
did at least that well. The 95th can be decided by a small number of outliers,
about 5 in 100 visits.

</details>

## Related

- [Tasks, Microtasks, and Frames](../browser/tasks-microtasks-frames.md) — why
  input waits, and how to give the thread back for INP.
- [Layout, Paint, and Compositing](../browser/layout-paint-composite.md) — the
  work inside presentation delay, and which changes move other elements.
- [Loading Priorities](./loading-priorities.md) — get the LCP resource requested
  early.
- [Images and Fonts](./images-and-fonts.md) — smaller LCP images and reserved
  room against shifts.
- [SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md)
  — turning a target percentile into an agreement with consequences.

## Sources

[^vitals]:
    Walton. "Web Vitals." web.dev, 2020, updated 2024.
    <https://web.dev/articles/vitals>

[^lcp]:
    Walton, Pollard. "Largest Contentful Paint (LCP)." web.dev, 2019,
    updated 2025. <https://web.dev/articles/lcp>

[^inp]:
    Wagner, Pollard. "Interaction to Next Paint (INP)." web.dev, 2022,
    updated 2025. <https://web.dev/articles/inp>

[^cls]:
    Mihajlija, Walton. "Cumulative Layout Shift (CLS)." web.dev, updated 2023.
    <https://web.dev/articles/cls>

[^thresholds]:
    McQuade, Pollard. "How the Core Web Vitals metrics thresholds were defined."
    web.dev, 2020, updated 2025.
    <https://web.dev/articles/defining-core-web-vitals-thresholds>

[^optlcp]:
    Walton, Pollard. "Optimize Largest Contentful Paint." web.dev, 2020,
    updated 2025. <https://web.dev/articles/optimize-lcp>

[^baseline]:
    Pollard, Mocny. "LCP and INP are now Baseline Newly available."
    web.dev, 2025.
    <https://web.dev/blog/lcp-and-inp-are-now-baseline-newly-available>

[^shiftsupport]:
    Web Platform Status. "Layout instability performance entries." Accessed
    December 2026. <https://webstatus.dev/features/layout-instability>

[^softsupport]:
    Web Platform Status. "Soft navigation performance entries." Accessed
    December 2026. <https://webstatus.dev/features/soft-navigations>

[^lab]:
    Walton. "Why lab and field data can be different (and what to do about it)."
    web.dev, updated 2022.
    <https://web.dev/articles/lab-and-field-data-differences>

[^crux]:
    Chrome for Developers. "CrUX methodology." updated 2024.
    <https://developer.chrome.com/docs/crux/methodology>

[^softnav]:
    Sullivan. "Experimental soft navigation metrics now available in CrUX."
    web.dev, 2026. <https://web.dev/blog/crux-experimental-soft-navs>

[^search]:
    Google Search Central. "Understanding page experience in Google Search
    results." updated 2026.
    <https://developers.google.com/search/docs/appearance/page-experience>

[^vodafone]:
    web.dev. "Vodafone: A 31% improvement in LCP increased sales by 8%." 2021.
    <https://web.dev/case-studies/vodafone>

[^kohavi]:
    Kohavi, Deng, Frasca, Walker, Xu, Pohlmann. "Online Controlled Experiments
    at Large Scale." KDD 2013.
    <https://exp-platform.com/Documents/2013%20controlledExperimentsAtScale.pdf>
