---
title: Testing User Interfaces
summary:
  How to test what users see and do, what a simulated browser cannot check, and
  which kind of test catches which bug without raising false alarms.
type: concept
status: reviewed
tags: [testing, frontend, accessibility]
last-verified: 2026-12-30
aliases: [frontend testing, component testing]
terms:
  Component test: "#component-tests"
  Accessible query: "#finding-elements-like-a-user"
  Browser automation: "#a-real-browser"
  Visual regression test: "#pictures-of-the-page"
  Network mocking: "#faking-the-network"
  Auto-waiting: "#waiting-without-sleeping"
requires:
  - ../../software-engineering/testing/testing-strategy.md
---

# Testing User Interfaces

## TL;DR

- Test rules as plain functions, components through what a user can see and do,
  and a few critical paths in a real browser.
- Find elements by _role_ and _name_, such as the button called "Subscribe". The
  test then survives refactoring and fails when a label breaks.
- A simulated page has no layout. It cannot see a covered button or invisible
  text, so some checks need a real browser.
- Fake the network at its edge, control the clock, and wait for a condition
  instead of a fixed pause.
- Screenshots catch visual bugs and need a person to judge each difference.
  Large markup snapshots are easy to approve without reading.

## Why it matters

A user interface breaks in ways that ordinary code tests do not see. Every
function returns the right value, and the button still does nothing because
nobody attached it. Or the button works, and a new banner lies on top of it.

The opposite failure costs time too. A developer renames a style class, forty
tests turn red, and the page looks exactly as before. After a few weeks of that,
people update tests without reading why they failed. A good interface test is
red when a user is worse off and green otherwise.

## How it works

### What to test in an interface

The browser holds the page as a tree of objects called the _DOM_. CSS then
decides where each object is drawn, which is called _layout_, and how it looks.
A test sees only what exists where it stops.

A _logic test_ calls a function and checks what it returns. Price totals, form
rules, date formatting and
[state changes](../components-and-state/client-state.md) fit here, so move them
out of components where you can. A _component_ is one reusable piece of the
interface, such as a form or a menu. A _whole-page test_ drives the running
application from a URL, as a visitor would.

[What to Test, and Where](../../software-engineering/testing/testing-strategy.md#levels-and-sizes)
covers how to mix these levels.

### Component tests

A **component test** mounts one component (puts it on an otherwise empty page),
acts on it, and checks what appears. It can run in one of two places.

The first is a _simulated DOM_: a JavaScript library that implements browser
objects inside Node.js, with no browser at all. jsdom and Happy DOM are two such
libraries[^npm]. They start without a browser, which keeps the setup simple, but
they only imitate one. jsdom's own documentation names two large gaps.[^jsdom]

- It does no layout. It cannot work out where CSS puts an element, so many size
  and position properties return zero.
- It does not navigate. Following a link does not load a new page.

The second place is a real browser. Vitest's Browser Mode runs tests inside one,
and lost its experimental label in Vitest 4, in October 2025[^vitest].
Playwright, since version 1.62, mounts a component on a page from your own
development server and drives it from Node.js[^pw-docs]. Vitest's documentation
warns that a simulation can differ from a browser. A test can then report a
failure that is not there, or miss a real one[^vitest].

Choose by the question the test asks. "Does the form show an error for an empty
field?" needs only the DOM. "Is the menu clipped on a narrow screen?" needs
layout, so it needs a browser.

### Finding elements like a user

A test must find the button before it can click it. It could use a CSS class,
such as `.btn-primary`. No user knows that class exists, so renaming it breaks
the test while the page stays fine.

The browser also builds an
[accessibility tree](../accessibility-and-languages/semantic-html-and-aria.md#what-assistive-technology-receives),
which is what a screen reader receives. Each entry has a
[role](../accessibility-and-languages/semantic-html-and-aria.md#name-role-and-state),
such as button or textbox, and often a name, such as "Email". An **accessible
query** finds an element by these two, the way a person says "the Subscribe
button".

Testing Library, a set of query helpers for the DOM, recommends this order[^tl]:

1. Role and name, for almost everything.
2. Label text, for form fields.
3. Placeholder, visible text or current value, when the first two do not apply.
4. Alternative text or title.
5. A _test ID_, an attribute such as `data-testid` added only for tests.

Test IDs come last because a user cannot see or hear them[^tl]. Playwright's
documentation points out their strength: a test ID survives a change of text or
role. It also says that such a test is not user-facing[^pw-docs]. So use one
when nothing a user perceives can identify the element, for example a chart
canvas among several.

Accessible queries check accessibility as a side effect. If a label no longer
points to its field, the query for a textbox named "Email" finds nothing. This
covers only the names your test asks for. A dedicated checker such as axe-core
can run inside the same test[^pw-docs], and
[Testing Accessibility](../accessibility-and-languages/testing-accessibility.md#what-a-tool-can-find)
explains what it can and cannot find.

How you act matters as much as how you find. Code can fire a single `click`
event on any element. A real person causes a chain of events, with focus,
pointer and keyboard events, and cannot type into a disabled field. The
`user-event` library simulates the chain, with checks of visibility and
interactivity along the way[^userevent].

A test that acts this way says nothing about state variables, function names or
child components. Those are _implementation details_: facts that can change
while the user notices nothing. If a menu's variable `isOpen` becomes
`expanded`, a test that reads it turns red, and the menu opens as before. Such a
test fails during a
[refactoring](../../software-engineering/code-design/refactoring.md), a change
of structure that keeps behavior.

### Snapshots of markup

A _snapshot test_ saves the output of a component to a file on the first run.
Later runs compare the new output with that file. Jest and Vitest both offer
it[^jest][^vitest]. Nobody writes an expected value, so a snapshot is cheap to
create.

It also cannot say whether a difference is a bug. Priya rewords a button from
"Subscribe" to "Sign up", and the test fails with a small difference. Later
somebody unlinks the label from the email field, and it fails with another. The
snapshot reports both in the same way. A person has to read them to see that
only the second one hurts a user.

Jest's documentation asks teams to commit snapshots, review them as code and
keep them short. It warns against the habit of regenerating them whenever a test
fails[^jest].

A 2026 preprint studied 340 repositories with Jest snapshot tests, of markup or
of other values[^fujita]. The authors planted small faults in the code, called
_mutants_, and counted how many the tests caught. In the 51 repositories where
this ran, the median share was 28.8% for other tests alone and 36.5% with
snapshot tests added. So snapshots did catch faults that the other tests missed.
Of 60 practitioners surveyed, 17 said large results are hard to review, and 10
said it is easy to update a snapshot by accident[^fujita]. The survey had a 5.2%
response rate, so read it as experience reports.

### A real browser

**Browser automation** means a program that controls a real browser: it opens a
URL, finds elements, clicks and reads the result. Playwright and Cypress are two
tools for it[^npm]. Such a test can check what a simulation cannot, including
layout, navigation and the built application talking to a server.

Each test needs a clean start, or one test's leftover login decides the next
one's result. Playwright runs each test in an isolated _browser context_, a
fresh profile with its own cookies and storage[^pw-docs].

Signing in through the form before every test is slow. The usual answer is to
sign in once, save the cookies and storage to a file, and start later tests from
that file[^pw-docs]. Two cautions come with it. The file can impersonate the
test account, so keep it out of version control. And tests that change server
data need separate accounts when they run in parallel[^pw-docs].

### Pictures of the page

A **visual regression test** takes a screenshot and compares it, pixel by pixel,
with an approved picture called the _baseline_. Playwright has this built
in[^pw-shots], and Chromatic is a hosted service for it[^watanabe].

Pixels are noisy. Rendering varies with the operating system, the browser
version, its settings, the hardware and even the power source[^pw-shots].
Playwright therefore stores a baseline per browser and platform, and advises
running comparisons where the baseline was made[^pw-shots]. You can also take
away other sources of change by using fixed data, a fixed clock and no moving
content.

Two settings decide how much difference passes[^pw-shots]. `threshold` sets how
far one pixel's color may drift, from 0 to 1, and defaults to 0.2.
`maxDiffPixels` sets how many pixels may differ, and is unset by default. A
loose limit hides real bugs. A 1280 by 720 screenshot has 921,600 pixels, so a
1% allowance is 9,216 pixels. A missing 16 by 16 icon changes at most 256, which
passes easily.

The other cost is people. Each difference needs someone to say "intended" or
"bug". A 2026 study compared 307 pull requests that carried Chromatic results
with 299 that only had images attached[^watanabe]. Among those merged, the first
group took 3.8 times longer to merge, by the median, with 10 times more
comments. They also changed 1.75 to 4.5 times more code, so the screenshots are
not proven to be the cause. Among 189 flagged problems, layout led with 39.7%.

### Faking the network

A component that loads data needs an answer. A real backend makes the test
slower and lets another team's fault turn your build red. **Network mocking**
answers the request with a prepared response, so your code still builds the
request, parses the reply and handles the status code.

Put the fake at the network's edge, not around your own `loadUser` function. The
code between the component and the wire then stays under test. Two tools show
the idea. MSW intercepts requests in Node.js and, with a
[service worker](../rendering-and-architecture/offline-first.md#a-proxy-inside-the-browser),
in the browser[^msw]. Playwright intercepts them from outside the page with
`page.route`[^pw-docs].

A fake can
[lie](../../software-engineering/testing/test-doubles.md#when-a-double-lies).
The server renames `state` to `status`, and your fake still sends
`state: "pending"`. The test stays green, while real users never see the message
that depends on it. Three habits limit the damage:

- [Parse](./types-at-the-edges.md#parsing-instead-of-trusting) every prepared
  response with the schema that the application uses, so an outdated shape fails
  at once.
- Verify the server against the same expectations with
  [contract testing](../../software-engineering/testing/contract-testing.md#consumer-driven-contracts).
- Keep a few whole-page tests against a real backend.

### Waiting without sleeping

Interfaces update later than the action that caused the update. A fixed pause
guesses how long that takes. A test pauses for 2 seconds before it looks for the
message. On a laptop the message takes 0.2 seconds, so every run wastes 1.8. On
a busy build server it takes 3 seconds, so the test fails although the form
works.

**Auto-waiting** means the tool repeats a check until it holds or a time limit
ends. With a limit of 5 seconds, the same test goes on soon after 0.2 seconds on
the laptop and soon after 3 on the server. A message that needs 6 seconds still
fails it.

Before a click, Playwright waits until the element is visible, has stopped
moving, is enabled and is not switched off with the `inert` attribute. It also
waits until the element receives the pointer, so that nothing covers it. The
query must match exactly one element[^pw-wait]. If it matches two, the click
fails instead of picking one. Cypress retries queries and assertions, for up to
4 seconds by default[^cypress]. Testing Library's `findBy` queries retry for 1
second by default[^tl].

```mermaid
sequenceDiagram
    accTitle: A click that waits for the page
    accDescr: The test asks for a click. The tool checks the page repeatedly until the button can receive it, then clicks, and then retries the assertion until the message appears.
    participant T as Test
    participant R as Test tool
    participant P as Page
    T->>R: click "Subscribe"
    loop until ready or time limit
        R->>P: visible, stable, uncovered?
        P-->>R: not yet
    end
    R->>P: click
    T->>R: expect "Check your inbox"
    R->>P: retry until the text appears
```

_Figure: The test states the condition it needs, and the tool decides how long
to wait._

Time itself is another input. A banner that depends on today's date passes until
the date changes. Playwright's clock can freeze `Date`, or take over timers so
that the test advances them by hand[^pw-docs]. For component tests, Vitest has
fake timers[^vitest], and so does
[Jest](../../software-engineering/testing/flaky-tests.md#fixing-the-cause).

```ts
import { expect, test } from "@playwright/test";

test("signs up on the last day of the offer", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-31T12:00:00Z"));
  await page.route("**/api/subscribe", route =>
    route.fulfill({ status: 201, json: { state: "pending" } }),
  );
  await page.goto("/newsletter");
  await page.getByRole("textbox", { name: "Email" }).fill("ada@example.com");
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(page.getByRole("status")).toHaveText("Check your inbox");
});
```

One study of interface tests shows why waiting matters. It read 235 flaky tests
from 62 web and Android projects, where a _flaky_ test passes and fails on the
same code[^romano]. Waiting wrongly for something asynchronous caused 45% of
them, and 52% of the 152 web cases. Of those 79 web cases, 47 did not wait for
something to render. The other causes were network loads, with 15, and
animations, with 17. Across all 152 web cases, 35 fixes repaired a waiting
mechanism, 14 added or lengthened a pause, and 51 removed the test, skipped it
or marked it as flaky[^romano]. The samples were picked from project history in
or before 2021, so current tools may give a different mix.
[Flaky Tests](../../software-engineering/testing/flaky-tests.md) covers
detection, retries and quarantine.

### What runs on each commit

This starting plan is a suggestion, not a measured optimum:

| When               | What runs                                             | Why there                                |
| ------------------ | ----------------------------------------------------- | ---------------------------------------- |
| Every commit       | Type check, lint, logic and component tests           | Answers while the author still remembers |
| Every pull request | Critical whole-page paths in one browser, screenshots | A person is there to judge differences   |
| On a schedule      | The same paths in more browsers, against real servers | Slower, and failures need investigation  |

A _pull request_ is a proposed change that waits for review.
[Continuous integration](../../software-engineering/delivery/continuous-integration.md)
runs these checks.

## Trade-offs

| Kind of test       | Sees                        | Misses                     | Typical false alarm           | Tools, as of December 2026[^npm]     |
| ------------------ | --------------------------- | -------------------------- | ----------------------------- | ------------------------------------ |
| Logic              | Rules and calculations      | Everything on screen       | Rare if it asserts results    | Vitest 5.1, Jest 30.5                |
| Component, sim DOM | Elements, names, events     | Layout, paint, navigation  | A gap in the simulation       | jsdom 31.3, Happy DOM 21.0           |
| Component, browser | The above, with real layout | The rest of the app        | Timing                        | Vitest Browser Mode, Playwright 1.66 |
| Whole page         | Paths across pages          | Looks, unless asked        | Timing, shared data, servers  | Playwright 1.66, Cypress 16.7        |
| Screenshot         | Anything visible at rest    | Behavior and hidden names  | Intended design change        | Playwright, Chromatic                |
| Markup snapshot    | Any change in the output    | Whether the change matters | Almost any edit to the markup | Jest 30.5, Vitest 5.1                |

The network fake has its own tools, MSW 3.0 and Playwright's routing, and so
does the automated accessibility check, such as axe-core 4.14[^npm].

For one known bug, use the simplest test that can see it. A wrong total needs
only a logic test, and a covered button needs a real browser. For a whole suite,
how much weight to put on each row is a judgment about your own costs and risks.
The argument over
[pyramid and trophy shapes](../../software-engineering/testing/testing-strategy.md#the-pyramid-and-its-critics)
is the general form of that question.

## Worked example

**The situation.** A newsletter form has an email field and a "Subscribe"
button. The team wants a suite that runs on each pull request. Over the next
months, seven changes will reach the form: three that harm nobody and four bugs.
The changes and the tests are givens of the exercise.

```figure
name: ui-test-verdicts
alt:
  A menu applies one change to a small subscribe form. A list shows, for six
  kinds of test, whether each one passes or fails and whether that verdict is a
  caught bug, a false alarm or a miss.
change: none
guide:
  - "**The menu** applies one change to the form. The sketch shows what a user
    would see, and the text under it says what changed."
  - "**A dashed outline** around the button marks the invisible layer. A real
    user would not see the outline."
  - "**FAILS: catches the bug** means the test is red and a user is worse off."
  - "**FAILS: false alarm** means the test is red and nobody is worse off.
    Someone still has to read and update it."
  - "**PASSES: misses the bug** means the test stays green on a broken form."
  - "**This is a model.** Each verdict follows from what that kind of test can
    observe. No test runner and no screenshot is involved. Real tests depend on
    what their author asserts."
  - "Try Cover the button, then Hide the button text. Watch which single test
    notices each one. Then try Rename a CSS class."
```

_Figure: No single kind of test catches every bug, and each harmless change can
turn some test red._

Cover the button, and only the browser test fails, because its click lands on
the layer. The screenshot passes, since the layer is invisible. Then hide the
button text, and those two swap places. The name "Subscribe" is still in the
DOM, so the browser test finds the button and clicks it. Only the picture shows
a blank button.

**Step 1 — Count the misses.** Against the four bugs, the real-browser test by
role and name catches three. The simulated component test by role and name
catches two, because it has no layout to reveal the cover. The markup snapshot,
the class-based test and the screenshot catch one each. The logic test catches
none, since no rule changed. All counts come from
`scripts/experiments/testing-user-interfaces.ts`.

**Step 2 — Count the false alarms.** Against the three harmless changes, the
snapshot fails all three. The screenshot fails two, the reworded and the moved
button, which is its job: a person must approve the new look. Both role tests
fail once, on the new wording. That failure is cheap to understand, because the
message names the button.

**Step 3 — Pick the pair.** Only one pair catches all four bugs: the
real-browser test by role and name, plus the screenshot. Together they raise two
false alarms, both on intended changes to what users see.

**Step 4 — Spread the cases.** The email rule goes in logic tests, and the
form's states go in component tests with a faked network. One real-browser path
covers a successful signup, with screenshots of the empty and failed states.

**What this did not solve.** A test that fills the field by its name does not
show that the form is pleasant with a screen reader. It also does not show that
the real mail arrives. The first needs
[checks by hand](../accessibility-and-languages/testing-accessibility.md#checks-by-hand),
and the second needs a test or a monitor against the real service.

**The result.** Logic and component tests cover the states, and one browser path
with screenshots covers what only a browser can show.

## In an interview

**Bring it up when** you are asked how you would test a frontend, or how to stop
a browser suite from being slow and flaky.

**Say it in one breath:** "Rules go in logic tests. Components are tested by
role and name with a faked network. A few critical paths run in a real browser,
with screenshots where looks matter."

**Expect these follow-ups:**

- **Why not test IDs everywhere?** They survive changes that users notice, so a
  broken label passes.
- **A test is flaky in the pipeline only. What do you check?** Fixed pauses,
  shared accounts and data, the clock, and requests to real services.
- **How do you keep mocks honest?** A shared schema, contract tests and a few
  runs against the real backend.

## Self-check

<details>
<summary>A component test in a simulated DOM clicks a button and passes. Users say they cannot click it. How is that possible?</summary>

The simulation does no layout, so it cannot know that another element covers the
button. A real browser that checks which element receives the pointer would
fail.

</details>

<details>
<summary>Why query by role and name instead of a CSS class?</summary>

The role and name are what a user perceives, so the test survives changes of
markup and styling. It also fails when the name disappears, which is an
accessibility bug.

</details>

<details>
<summary>All tests pass against a fake server, and production shows an error. Name one cause and one guard.</summary>

The server changed its response and the fake did not. A contract test against
the real server, or parsing the fake's data with the current schema, guards
against it. The schema helps only once the schema itself follows the server.

</details>

## Related

- [What to Test, and Where](../../software-engineering/testing/testing-strategy.md)
  — how to balance levels of tests, and what each one costs.
- [Test Doubles](../../software-engineering/testing/test-doubles.md) — the kinds
  of fake, and how they drift from the real thing.
- [Contract Testing](../../software-engineering/testing/contract-testing.md) —
  checking that a fake server and the real one still agree.
- [Flaky Tests](../../software-engineering/testing/flaky-tests.md) — what to do
  when a test passes and fails on the same code.
- [Testing Accessibility](../accessibility-and-languages/testing-accessibility.md)
  — the checks that role queries do not replace.
- [Types at the Edges](./types-at-the-edges.md) — the schema that keeps prepared
  responses in shape.

## Sources

[^tl]:
    Testing Library. "About Queries." Accessed December 2026.
    <https://testing-library.com/docs/queries/about>

[^userevent]:
    Testing Library. "user-event: Introduction." Accessed December 2026.
    <https://testing-library.com/docs/user-event/intro>

[^jsdom]:
    jsdom. "README: Unimplemented parts of the web platform." Accessed
    December 2026. <https://github.com/jsdom/jsdom#readme>

[^vitest]:
    Vitest. "Why Browser Mode", "Vitest 4.0 is out!" (2025), "Snapshot" and
    "Timers." Accessed December 2026. <https://vitest.dev/guide/browser/why>,
    <https://vitest.dev/blog/vitest-4.html>,
    <https://vitest.dev/guide/snapshot>,
    <https://vitest.dev/guide/mocking/timers>

[^pw-wait]:
    Playwright. "Auto-waiting." Accessed December 2026.
    <https://playwright.dev/docs/actionability>

[^cypress]:
    Cypress. "Retry-ability." Accessed December 2026.
    <https://docs.cypress.io/app/core-concepts/retry-ability>

[^pw-shots]:
    Playwright. "Visual comparisons." Accessed December 2026.
    <https://playwright.dev/docs/test-snapshots>

[^pw-docs]:
    Playwright. "Release notes", "Component testing", "Locators", "Isolation",
    "Authentication", "Clock", "Mock APIs" and "Accessibility testing." Accessed
    December 2026. <https://playwright.dev/docs/release-notes>,
    <https://playwright.dev/docs/test-components>,
    <https://playwright.dev/docs/browser-contexts>,
    <https://playwright.dev/docs/locators>, <https://playwright.dev/docs/auth>,
    <https://playwright.dev/docs/clock>, <https://playwright.dev/docs/mock>,
    <https://playwright.dev/docs/accessibility-testing>

[^msw]:
    Mock Service Worker. "Introduction" and "Browser." Accessed December 2026.
    <https://mswjs.io/docs/>, <https://mswjs.io/guides/integrations/browser>

[^jest]:
    Jest. "Snapshot Testing." Accessed December 2026.
    <https://jestjs.io/docs/snapshot-testing>

[^fujita]:
    Fujita, Tomizawa, Kashiwa, Lin, Iida. "On the Effectiveness of Snapshot
    Testing: An Empirical Study." arXiv preprint, 2026.
    <https://arxiv.org/abs/2610.29549>

[^watanabe]:
    Watanabe, Horikawa, Reid, Kashiwa, Iida. "What Are Developers Actually
    Discussing When Visual Regression Tests Fail?" arXiv preprint, 2026.
    <https://arxiv.org/abs/2608.07020>

[^romano]:
    Romano, Song, Grandhi, Yang, Wang. "An Empirical Analysis of UI-based Flaky
    Tests." ICSE, 2021. <https://arxiv.org/abs/2103.02669>

[^npm]:
    npm registry. Package versions and release dates. Accessed December 2026.
    <https://www.npmjs.com/package/playwright>,
    <https://www.npmjs.com/package/cypress>,
    <https://www.npmjs.com/package/vitest>,
    <https://www.npmjs.com/package/jest>, <https://www.npmjs.com/package/jsdom>,
    <https://www.npmjs.com/package/happy-dom>,
    <https://www.npmjs.com/package/msw>,
    <https://www.npmjs.com/package/axe-core>
