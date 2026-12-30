---
title: Testing Accessibility
summary:
  Checking that people with disabilities can use a page, with a standard to test
  against, tools that find part of the problems, and people who find the rest.
type: concept
status: reviewed
tags: [accessibility, testing, frontend]
last-verified: 2026-12-30
aliases: [accessibility testing, accessibility audit]
terms:
  WCAG: "#what-the-standard-asks"
  Automated accessibility check: "#what-a-tool-can-find"
  Contrast ratio: "#contrast"
  Screen reader test: "#checks-by-hand"
requires:
  - ./semantic-html-and-aria.md
---

# Testing Accessibility

## TL;DR

- **WCAG** is the standard to test against. WCAG 2.2 has testable statements at
  levels A, AA, and AAA, and a claim covers whole pages and whole processes.
- A scanner finds only part of the problems. One vendor counted 57% of issues in
  its own audits. A government test on a purpose-built page found 13% to 40% per
  tool in 2018.
- A **contrast ratio** is arithmetic on two colors. Normal text needs 4.5 : 1
  for level AA, and large text needs 3 : 1.
- A fifteen-minute pass with a keyboard, zoom, a screen reader, and reduced
  motion finds many faults that a scanner cannot judge. Testing with disabled
  people finds more, and you pay them for it.
- In the pipeline, fail the build on **new** violations and keep a shrinking
  list of old ones.

## Why it matters

A page can look right and be unusable. A button built from a `div` looks like a
button, but a keyboard cannot reach it. A form can show a red border for an
error that a screen reader never announces. A _screen reader_ is software that
reads a page aloud or sends it to a braille display. It depends on the
[markup](./semantic-html-and-aria.md#what-assistive-technology-receives) behind
the pixels.

An ordinary review rarely shows these faults, because the reviewer usually works
with a mouse, good eyesight, and the default zoom level. So teams need a test
method of their own. They also need to know what each method cannot see, since a
green report from a scanner is easy to mistake for an accessible product.

## How it works

### What the standard asks

The **Web Content Accessibility Guidelines (WCAG)** come from the World Wide Web
Consortium (W3C), which publishes web standards. WCAG 2.2 is a W3C
Recommendation, its finished form, and the current edition is dated 12 December
2024[^wcag22]. It has layers:

- Four **principles**: content is perceivable, operable, understandable, and
  robust.
- 13 **guidelines** under them, which are goals and are not testable.
- **Success criteria** under each guideline. A criterion is a testable
  statement. One says that all functionality works from a keyboard, with a
  narrow exception.

Each criterion has a level: A is the lowest, then AA, then AAA. Level AA means a
page meets every A and AA criterion, or offers an alternate version that
does[^wcag22]. W3C advises against requiring AAA for entire sites, because some
content cannot meet all of it[^wcag22]. Version 2.2 added criteria such as a
minimum pointer target of 24 by 24 CSS pixels, with exceptions. It also removed
one old criterion, 4.1.1 Parsing[^wcag22].

A _CSS pixel_ is the unit that stylesheets use, which zoom and dense screens
scale up to several hardware pixels.

_Conformance_, the formal claim that a page meets a level, has rules that
surprise people[^wcag22]:

- It covers **full pages**. You cannot exclude the chat widget or the cookie
  banner.
- Each layout that a page shows at a different screen size has to pass.
- It covers **complete processes**. If a purchase takes five pages and the
  payment page fails, none of the five conforms.

**WCAG 3** is a separate, newer draft. As of December 2026 it is a Working Draft
dated 10 September 2026, and it says it still needs several years of work. It
does not deprecate WCAG 2[^wcag3]. So you test against WCAG 2 today.

### What a tool can find

An **automated accessibility check** is a program that applies rules to the
rendered page. It can see that an image has no `alt` attribute, which holds the
text that stands in for the picture. It cannot judge whether the text "IMG_2041"
describes the picture.

How much this finds is argued about, mostly because people count different
things.

| Figure                          | What was counted                                                   | Who published it                                              |
| ------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| 57.38% of issues                | 294,958 issues from first audits of 13,000+ pages and page states  | Deque, which sells testing tools and audits[^deque]           |
| 16 of 50 success criteria       | WCAG 2.1 A and AA criteria that had any automatically found issues | The same report[^deque]                                       |
| 13% to 40% of barriers, by tool | 13 tools on one test page with 142 barriers added on purpose       | UK Government Digital Service (GDS), updated April 2018[^gds] |

The first two rows come from one report, and 16 of 50 is only 32%. Imagine a
page with ten faults: eight labels with weak contrast, one image without `alt`,
and one "Pay" control that the keyboard cannot reach. A scanner that finds the
first two kinds has 9 of the 10 issues, or 90%. It has only 2 of the 3 criteria
that failed, or 67%. For a customer who works by keyboard, it missed the fault
that stops the purchase.

GDS also counted warnings that ask a person to look, and then the best tool
reached 50%[^gds]. Its figures are old, so they say little about any tool today.

Deque's number is high because common faults are often mechanical. In its data,
contrast alone was 30% of all issues[^deque]. Deque also counted a fault in a
shared header once, however many pages showed it, and says that counting every
copy would raise the figure[^deque]. The data comes from the vendor's own
customers and tools, and the report shows no outside check of it.

```chart
type: bar
title: Share of issues found automatically, by success criterion
subtitle: Deque's audit data. The five largest criteria, then three keyboard and focus ones
unit: "%"
labels:
  - "Contrast (1.4.3)"
  - "Name, role, value (4.1.2)"
  - "Info, relationships (1.3.1)"
  - "Parsing (4.1.1)"
  - "Non-text content (1.1.1)"
  - "Focus order (2.4.3)"
  - "Keyboard (2.1.1)"
  - "Focus visible (2.4.7)"
series:
  - name: Found automatically
    values: [83.11, 54.42, 45.17, 90.28, 67.57, 0, 2.49, 0]
source:
  Deque, "The Automated Accessibility Coverage Report", Table 1.
```

_Figure: A scanner is strong on contrast, finds about half of the faults in
names and structure, and is nearly blind to keyboard and focus._

The tools found none of the issues with focus order or visible focus, and about
one keyboard issue in 40. So a clean scan says almost nothing about the
keyboard, and a check by hand should start there.

One detail matters if you quote the headline. The report counts 4.1.1 Parsing,
which WCAG 2.2 removed. Taking that row out of Deque's totals gives 53%, which
is this entry's own arithmetic[^deque]. Either way, a large share of problems is
left for people.

### Contrast

Text that is too close in lightness to its background is hard to read. WCAG
measures this with the **contrast ratio** of two colors[^wcag22]:

$$\text{ratio} = \frac{L_1 + 0.05}{L_2 + 0.05}$$

$L_1$ is the _relative luminance_ of the lighter color and $L_2$ of the darker
one. Luminance runs from 0 for black to 1 for white, so the ratio runs from 1
to 21. To get it from a hex color:

1. Divide each of red, green, and blue by 255.
2. Undo the screen's encoding. If the value $c$ is at most 0.04045, use $c /
   12.92$. Otherwise use $((c + 0.055) / 1.055)^{2.4}$.
3. Add the three with weights: $0.2126R + 0.7152G + 0.0722B$.

Take gray `#767676` text on white. Each channel is 118, and 118 / 255 = 0.4627.
Step 2 gives 0.1812. The weights add up to 1, so a gray's luminance is that same
number. White is 1, so the ratio is 1.05 / 0.2312 = 4.54. The next gray,
`#777777`, gives 4.47, cut to two decimals. It fails the 4.5 threshold, because
W3C says not to round the result up[^understanding].

Level AA needs 4.5 : 1 for normal text and 3 : 1 for large text. Level AAA needs
7 : 1 and 4.5 : 1. _Large_ means at least 18 point (about 24 CSS pixels), or 14
point bold (about 18.5 pixels)[^wcag22][^understanding]. Logos, pure decoration,
and the text of disabled controls have no contrast requirement[^wcag22]. Try the
edges.

```figure
name: contrast-steps
alt:
  A contrast calculator. You choose a text color, a background color, a size, and
  a weight, and it shows each step of the WCAG formula and whether levels AA and
  AAA pass.
guide:
  - "**Sample:** the text in your two colors, at the size and weight you chose."
  - "**Linear light:** each channel as 8-bit value, then the value after step 2
    of the formula."
  - "**Luminance L:** the weighted sum of the three channels."
  - "**Needs and result:** the threshold for this text size, and the word passes
    or fails."
  - "**Try this:** start on `#777777`, which fails. Set the size to 24 px and
    watch the same ratio pass AA, because the threshold drops to 3 : 1."
```

_Figure: One ratio can pass or fail depending on the size and weight of the
text._

The formula has limits. It takes no account of font weight or thin strokes,
beyond the large-text rule. W3C warns that thin fonts can render much fainter
than their color values suggest[^understanding]. The ratio is also the same if
you swap the two colors.

The best-known proposed replacement is **APCA**, the Accessible Perceptual
Contrast Algorithm, from Myndex Research. It scores text and background by their
roles and adjusts for font size and weight. Its authors argue that the WCAG 2
ratio overstates contrast for dark colors, so a passing pair near black can be
unreadable[^apca]. That is the authors' claim. As of December 2026, the WCAG 3
draft says its contrast algorithm is still to be determined[^wcag3]. APCA is
therefore no substitute for a WCAG 2 check, though nothing stops you from using
it as a second opinion on a dark theme.

### Checks by hand

Some questions need a person: does the focus order make sense, and does an error
reach someone who cannot see it? The pass below fits in about fifteen minutes
for one page. The timing and order are this entry's suggestion.

1. **Keyboard, 5 minutes.** Put the mouse away. Use Tab, Shift+Tab, Enter,
   Space, Escape, and the arrows to finish the page's main task. Everything must
   work, except input that depends on the path of a movement, such as freehand
   drawing (2.1.1). _Focus_, the control that receives your key presses, must
   never get stuck (2.1.2). You must always see where focus is (2.4.7), and
   nothing should cover it completely (2.4.11)[^wcag22]. See
   [Keyboard and Focus](./keyboard-and-focus.md#everything-by-keyboard).
2. **Zoom, 3 minutes.** Zoom the browser to 200% and check that no text or
   control is lost (1.4.4). Then set a window 1,280 pixels wide to 400%, which
   leaves 320 CSS pixels. Content must _reflow_, which means rearrange to fit,
   with no loss of information or function and no scrolling in two directions
   (1.4.10). For text that scrolls sideways, such as vertical writing, the test
   is a window 1,024 pixels high at 400%, which leaves 256 CSS pixels. Parts
   that need a two-dimensional layout for use or meaning, such as maps,
   diagrams, data tables, and toolbars that must stay in view, are exempt, but
   the cells inside a table are not[^wcag22].
   [Responsive design](../css-and-layout/responsive-design.md#text-and-zoom)
   explains how to build for it.
3. **Screen reader, 5 minutes.** This is the **screen reader test**. Jump
   through the headings, Tab through the controls, and submit a form with a
   mistake. Each control needs a name that says what it does, and the error must
   be announced.
4. **Motion, 2 minutes.** Turn on "reduce motion" in the operating system and
   reload. Large movements should stop or shrink, as
   [Motion and Transitions](../css-and-layout/motion-and-transitions.md#people-who-need-less-motion)
   describes. Also look for anything that moves by itself for more than five
   seconds beside other content. Unless the movement is essential, it needs a
   way to pause, stop, or hide it[^wcag22].

Headings come first in step 3 for a reason. In WebAIM's survey of screen reader
users, 67.8% said that moving through headings is what they most likely do first
to find information on a long page[^webaim].

Which screen reader and browser? WebAIM received 1,780 responses in July and
August 2026. Among the most common desktop pairs were these[^webaim]:

| Screen reader and browser | Share of respondents |
| ------------------------- | -------------------- |
| JAWS with Chrome          | 31.2%                |
| NVDA with Chrome          | 17.3%                |
| JAWS with Edge            | 17.0%                |
| NVDA with Firefox         | 9.1%                 |
| VoiceOver with Safari     | 4.3%                 |

On phones and tablets, 72.2% of respondents commonly use VoiceOver and 29.5% use
TalkBack[^webaim], Google's screen reader on Android devices[^talkback]. The
sample is self-selected, 54% of it is from North America, and WebAIM warns that
it may not represent all users[^webaim].

A reasonable small set is NVDA with Chrome or Firefox on Windows, plus VoiceOver
with Safari on an iPhone. Add TalkBack with Chrome if many users are on Android.
NVDA is free[^nvda], and JAWS needs a paid license[^jaws]. JAWS has a large
share, so add it when your users' employers provide it. These picks are a
judgment from the figures.

### People with disabilities

A developer who turns on a screen reader is not a screen reader user. A screen
reader is one kind of _assistive technology_, the software and devices that
people use to work with a computer. You will move slowly, miss habits that
experienced users rely on, and blame the page for things you do not know how to
do. Testing with disabled people finds the barriers that only real use shows.

W3C's Web Accessibility Initiative advises the following[^involve]:

- Involve them early, on prototypes, with specific tasks.
- Include a range of disabilities, because one person's experience does not
  speak for everyone's.
- Choose people with suitable experience of their own assistive technology.
- Get informed consent, say that they may stop at any time, and pay them
  appropriately for their time.

The same guidance says user testing alone cannot settle whether a site is
accessible, since no study covers every disability and setup[^involve]. So pair
it with the criteria. Budget also for what makes a session possible, such as
travel or an interpreter, separately from the fee.

### In the pipeline

Run a scanner in
[continuous integration](../../software-engineering/delivery/continuous-integration.md#the-pipeline),
the system that tests each change, so that mechanical faults stop before review.
Playwright, a
[browser automation](../frontend-in-practice/testing-user-interfaces.md#a-real-browser)
tool, documents how to run axe on a page this way[^playwright]. Axe is an
open-source rule engine from Deque, the vendor in the table above[^deque]. Scan
each important state, such as an open menu or a form with errors. A scan sees
only the page as it is at that moment[^playwright].

An existing product usually fails on the first run. If the build fails on every
old fault, people turn the check off. A **baseline** avoids that. It is a
committed list of known violations, and the build fails only on entries that are
not in it.

```ts
// A key is "page rule selector", for example "/cart color-contrast .total".
function compare(baseline: string[], found: string[]) {
  const old = new Set(baseline);
  const now = new Set(found);
  return {
    added: found.filter(key => !old.has(key)), // fail the build
    gone: baseline.filter(key => !now.has(key)), // remove from the file
  };
}
```

The cart page has two entries in the file, `/cart color-contrast .total` and
`/cart color-contrast .hint`. A change repairs `.hint` and adds a pale button on
the payment page. The next scan finds `/cart color-contrast .total` and
`/payment color-contrast .pay`. The build fails on `.pay` alone, which is in
`added`, and `.hint` is in `gone`.

Key each entry by rule and element rather than by the whole report, which holds
HTML snippets that change for unrelated reasons[^playwright]. Turning off a
whole rule, or excluding an element, hides new faults along with the old
ones[^playwright]. Remove `gone` entries at once, so a fixed fault cannot come
back unnoticed. If `.hint` stayed in the file, somebody could break it again
next month, and the build would pass. Give the list an owner and a date, or it
becomes permanent.

```mermaid
flowchart TD
    accTitle: Layers of accessibility testing
    accDescr: A change passes an automated scan against a baseline, then a manual pass, then testing with disabled people. Findings are fixed at the source, and each fix starts again as a code change.
    A[Code change] --> B[Scan in CI<br/>new faults only]
    B --> C[Manual pass<br/>each changed flow]
    C --> D[Sessions with<br/>disabled people]
    D --> E[Fix at the source]
    E --> A
```

_Figure: Each layer is slower than the one before and sees things the earlier
one cannot._

An "apply coupon" control built from a `div` can pass the scan and fail the
manual pass, because Tab skips it. The fix goes back to the top, so it is
scanned like any other change.

**Overlays** are third-party scripts that promise to repair accessibility at run
time, often with a floating widget. They are no substitute for this work. A
public fact sheet signed by accessibility practitioners and users argues that
automated repair of labels, focus, and keyboard access is not
reliable[^overlay]. According to the European Commission, an overlay is not an
appropriate solution if the site itself does not meet EN 301 549, the EU's
harmonized standard. It advises fixing problems at the source[^ec]. In April
2025 the US Federal Trade Commission approved an order under which accessiBe, an
overlay vendor, pays $1 million. The order bars claims that its automated
products can make any website WCAG-compliant unless it has evidence for
them[^ftc].

### The law, briefly

This section is orientation, not legal advice. Which rules bind you depends on
where you operate and what you sell, so ask a lawyer.

- **European Union.** The European Accessibility Act, Directive (EU) 2019/882,
  has applied since 28 June 2025[^eaa]. It covers listed products and services
  for consumers, including e-commerce, consumer banking, and e-books.
  Microenterprises that provide services are exempt. These have fewer than 10
  staff and a turnover or balance sheet of at most 2 million euros[^eaa]. Each
  member state writes it into national law, so check the national text.
- **US state and local government.** Title II of the Americans with Disabilities
  Act covers these governments. A 2024 Department of Justice rule requires WCAG
  **2.1** AA for their web content and mobile apps, with limited exceptions. An
  interim final rule of 20 April 2026 moved the dates. Entities with a
  population of 50,000 or more have until 26 April 2027. Smaller entities and
  special districts have until 26 April 2028[^ada]. The interim rule also says
  that the department plans further rulemaking on the requirements themselves,
  so check for changes[^ifr].

## Trade-offs

| Method              | Finds                              | Misses                               | Cost                             |
| ------------------- | ---------------------------------- | ------------------------------------ | -------------------------------- |
| Scanner in CI       | Mechanical faults on tested states | Meaning, order, most keyboard faults | Setup once, then almost nothing  |
| Manual pass         | Keyboard, zoom, announcements      | How experienced users really work    | Minutes per flow, needs practice |
| Expert audit        | Criterion-by-criterion gaps        | Whether the task is pleasant to do   | Days, and a fee                  |
| Sessions with users | Real barriers in real tasks        | Criteria that no participant met     | Recruiting, fees, and planning   |

As a judgment, start with the scanner and the manual pass, because the pass
finds keyboard faults that the scanner misses. Add sessions before a big
release. Pay for an expert audit when you need an answer for each criterion.

- **A scanner gate is cheap but narrow.** Its green result means "no rule
  fired", so never report it as "accessible". An empty `alt` on a meaningful
  image can even silence a rule while making the page worse.
- **Testing late is the costly order.** A dialog component fixed once repairs
  every page that uses it. Test
  [shared components](../frontend-in-practice/design-systems.md) first.

## Worked example

**The situation.** A shop's checkout has three pages: cart, address, and
payment. The company sells to consumers in the EU. A first scan reports 40
violations. You have one sprint and want no new faults, with the checkout usable
by keyboard and screen reader. These are givens of the exercise.

**Step 1 — Set the scope.** A checkout is one process, so all three pages count,
including the payment form from an outside provider. A failure there means the
process does not conform[^wcag22]. Ask the provider for evidence now, because
you cannot fix their markup.

**Step 2 — Stop the bleeding.** Commit the 40 keys as the baseline. The build
now fails on the 41st, and the team is not blocked by the old ones.

**Step 3 — Do the manual pass.** Suppose it finds two faults the scan did not
report. The "apply coupon" control is a clickable `div`, so Tab skips it. A
wrong postcode turns the field red and announces nothing. Both block the task,
so they go first. A real `button` fixes the first. A text message tied to the
field fixes the second, with a
[live region](./semantic-html-and-aria.md#changes-that-must-be-announced) if
focus is elsewhere.

**Step 4 — Compute the contrast.** The scan flags the white 16 px "Pay" label on
green `#2e8b57`. The channels are 46, 139, and 87, which become 0.0273, 0.2582,
and 0.0953. Luminance is 0.1973, so the ratio is 1.05 / 0.2473 = 4.24, again cut
to two decimals. That fails 4.5. Darkening to `#267347` gives 5.79 and passes.
Change the color where the design defines it, so every button gets the fix.

**Step 5 — Check zoom and motion.** At 320 CSS pixels the order summary pushes
the page sideways, so you let it stack below the form. The success animation
respects "reduce motion".

**Step 6 — Book sessions.** Ask two or three paid participants, with different
assistive technologies, to buy one item. That number is a budget choice, and it
will not find everything.

**What this did not solve.** The rest of the 40 entries remain, in order of how
much they block a purchase. The payment provider's form is outside your code. No
step here proves conformance, which needs every criterion checked on every page.

**The result.** You ship a checkout that works by keyboard and announces its
errors. A gate stops new faults that the scan can detect, and the list of old
ones can only shrink.

## In an interview

**Bring it up when** a design includes a user interface, or when the question is
about quality gates for one.

**Say it in one breath:** "I scan every change in CI and fail on new violations
only. A scanner finds only part of the problems, so changed flows also get a
keyboard, zoom, and screen reader pass. Before big releases, we test with
disabled people."

**Expect these follow-ups:**

- What can a scanner not tell you? Whether alt text is right, whether focus
  order makes sense, and whether a task can be finished by keyboard.
- How do you add checks to a product with hundreds of faults? A baseline that
  only shrinks, ordered by how much each fault blocks users.
- Why not install an overlay? It leaves the source broken, and automated repair
  of focus and labels is not reliable.
- Is 4.49 : 1 close enough? Not for normal text, because the ratio is not
  rounded up to 4.5.

## Self-check

<details>
<summary>A scan reports zero violations. What do you know?</summary>

That no rule fired on the states you scanned. It says nothing about keyboard
order, the quality of alt text, or whether errors are announced.

</details>

<details>
<summary>Four of five checkout pages conform. Does the checkout conform?</summary>

No. WCAG requires every page in a process to meet the level, so one failing page
means none of them counts as conforming.

</details>

<details>
<summary>Text has a ratio of 3.6 : 1. When does it pass level AA?</summary>

When it is large: at least 18 point (about 24 CSS pixels), or 14 point bold.
Normal text needs 4.5 : 1.

</details>

## Related

- [Semantic HTML and ARIA](./semantic-html-and-aria.md) — the markup that
  decides what a screen reader receives.
- [Keyboard and Focus](./keyboard-and-focus.md) — how to fix what the keyboard
  step finds.
- [Responsive Design](../css-and-layout/responsive-design.md#text-and-zoom) —
  layouts that survive zoom and reflow.

## Sources

[^wcag22]:
    W3C, "Web Content Accessibility Guidelines (WCAG) 2.2." W3C Recommendation,
    12 December 2024. <https://www.w3.org/TR/WCAG22/>

[^understanding]:
    W3C Web Accessibility Initiative, "Understanding Success Criterion 1.4.3:
    Contrast (Minimum)." Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html>

[^wcag3]:
    W3C, "W3C Accessibility Guidelines (WCAG) 3.0." W3C Working Draft, 10
    September 2026. <https://www.w3.org/TR/wcag-3.0/>

[^apca]:
    Myndex Research, "The Easy Intro to the APCA Contrast Method." Accessed
    December 2026.
    <https://git.apcacontrast.com/documentation/APCAeasyIntro.html>

[^deque]:
    Deque Systems, "The Automated Accessibility Coverage Report." Accessed
    December 2026.
    <https://www.deque.com/automated-accessibility-coverage-report/>

[^gds]:
    UK Government Digital Service accessibility team, "How do automated
    accessibility checkers compare?" 2018.
    <https://alphagov.github.io/accessibility-tool-audit/>

[^webaim]:
    WebAIM, "Screen Reader User Survey #11 Results." 2026.
    <https://webaim.org/projects/screenreadersurvey11/>

[^nvda]:
    NV Access, "About NVDA." Accessed December 2026.
    <https://www.nvaccess.org/about-nvda/>

[^jaws]:
    Vispero, "JAWS Screen Reader for Windows." Accessed December 2026.
    <https://vispero.com/jaws-screen-reader-software/>

[^talkback]:
    Google, "Get started on Android with TalkBack." Android Accessibility Help.
    Accessed December 2026.
    <https://support.google.com/accessibility/android/answer/6283677>

[^involve]:
    W3C Web Accessibility Initiative, "Involving Users in Web Projects for
    Better, Easier Accessibility." Accessed December 2026.
    <https://www.w3.org/WAI/planning/involving-users/>

[^playwright]:
    Microsoft, "Accessibility testing." Playwright documentation. Accessed
    December 2026. <https://playwright.dev/docs/accessibility-testing>

[^overlay]:
    Overlay Fact Sheet contributors, "Overlay Fact Sheet." Accessed
    December 2026. <https://overlayfactsheet.com/en/>

[^ec]:
    European Commission, "Web accessibility." Shaping Europe's digital future.
    Accessed December 2026.
    <https://digital-strategy.ec.europa.eu/en/policies/web-accessibility>

[^ftc]:
    Federal Trade Commission, "FTC Approves Final Order Requiring accessiBe to
    pay $1 Million." 22 April 2025.
    <https://www.ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million>

[^eaa]:
    European Parliament and Council, "Directive (EU) 2019/882 on the
    accessibility requirements for products and services." Official Journal of
    the European Union, 2019.
    <https://eur-lex.europa.eu/eli/dir/2019/882/oj/eng>

[^ada]:
    US Department of Justice, "Accessibility of Web Content and Mobile Apps
    Provided by State and Local Government Entities: A Small Entity Compliance
    Guide." ADA.gov, updated 2026.
    <https://www.ada.gov/resources/small-entity-compliance-guide>

[^ifr]:
    US Department of Justice, "Extension of Compliance Dates for
    Nondiscrimination on the Basis of Disability; Accessibility of Web
    Information and Services of State and Local Government Entities." Interim
    final rule, 2026. <https://www.ada.gov/assets/pdfs/2026-ifr.pdf>
