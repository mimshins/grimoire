---
title: Computer and Browser Use
summary:
  A model operates software through its user interface, so it can work where no
  API exists, at the price of slow, fragile and risky steps.
type: concept
status: reviewed
tags: [agents, llm, testing]
last-verified: 2026-12-30
aliases: [computer use, browser agents, GUI agent]
terms:
  Set-of-marks: "#what-the-model-sees"
  Grounding (interface): "#clicking-the-right-thing"
requires:
  - ./agent-loop.md
---

# Computer and Browser Use

## TL;DR

- A _computer use_ agent runs an [agent loop](./agent-loop.md) over a user
  interface. It looks at the screen, chooses an action, and your code performs
  it.
- The model can see pixels, or the page's structure as text. It can act by
  screen position, by element reference, or by writing a script.
- A page can change between the look and the click. A screen position then hits
  the wrong thing without an error, and a reference can fail the same way.
- Check every consequential action against the real state of the system. The
  model's own report is not evidence.
- Use an API when one exists. Keep the screen for software that offers nothing
  else, and keep a person for logins, CAPTCHAs, consent and irreversible steps.

## Why it matters

A lot of work lives in software that only people can operate: a supplier's web
portal, an old desktop program, an internal admin page. A
[tool call](../building-with-models/tool-calling.md) needs a function to call,
and these have none.

The screen is the one interface every such program offers. A model that reads a
screenshot and asks for a click can therefore operate software that nobody built
for automation. Model providers offer this as a tool: your application takes the
screenshots and performs the clicks, and the model decides what to
do[^claude][^gemini].

The price is that every weakness of the screen becomes the agent's weakness. A
program receives an error code from an API. An agent looking at a page has to
notice that nothing happened, that a dialog opened, or that it clicked the wrong
row.

## How it works

### Acting through a screen

The loop has the shape of any agent loop, with a screen as the environment:

1. Your application shows the model the current state, usually a screenshot.
2. The model returns an action, such as "click here" or "type this".
3. Your application performs it in a browser or virtual machine that you
   control.
4. It sends back the result, and the loop repeats until the model answers in
   text[^claude].

The model never touches the machine itself. Every action passes through your
code, which is where you can refuse it, log it or ask a person[^claude].

```mermaid
flowchart TD
    accTitle: One step of a computer use agent
    accDescr: The application shows the screen to the model, checks the proposed action, performs it, waits, verifies the effect, and either looks again or hands over to a person.
    L[Look at the page] --> M[Model picks an action]
    M --> P{Allowed?}
    P -->|yes| A[Perform the action]
    P -->|no| H[Ask a person]
    A --> W[Wait for the page]
    W --> V[Check the effect]
    V --> L
    H --> L
```

_Figure: The model only proposes. Permission, waiting and checking are your
code's job._

Providers let a model return several actions at once, for example click, type
and screenshot, to save round trips. Claude's documentation says to run them in
order and to stop at the first failure, because later actions usually depend on
earlier ones[^claude].

### What the model sees

There are three common ways to connect a model to an interface.

**Screenshots with coordinates.** The model receives an image and answers with a
position. This works on anything that draws pixels, including desktop programs,
remote desktops and drawings on a web canvas. The model has to read small text
from the image, and it must find the exact point.
[Multimodal Models](../model-foundations/multimodal-models.md) explains how an
image becomes tokens and why shrinking it loses detail.

**Structure as text.** Browsers already build a description of each page for
screen readers and other assistive technology. This is the
[accessibility tree](../../frontend-engineering/accessibility-and-languages/semantic-html-and-aria.md#what-assistive-technology-receives):
a simplified version of the page's elements. Each node has a role, such as
button or heading, and often a name[^a11y]. An automation tool can send that
tree to the model with a short reference for each element. The model then
answers "click element e2" and needs no eyes. Microsoft's Playwright MCP server
works this way by default, and offers coordinate tools as an option for elements
that the tree does not expose[^mcp]. Other tools give the model both the tree
and screenshots, such as Anthropic's browser use tool[^browser].

The tree is only as good as the page. A button built from an unlabeled styled
box may have no useful role or name. A chart drawn on a canvas has no rows to
point at.

**Generated scripts.** The model writes a short program against a browser
automation library, and your application runs it in an isolated environment.
OpenAI's guide recommends this for calling its API directly with GPT-6 Astra,
and names Playwright and PyAutoGUI as libraries. It keeps structured actions as
the alternative[^openai]. One script can loop over fifty rows in one model call.
It can also do fifty wrong things in one call, so the limits must live in the
functions that the script can reach[^openaiconsent].

The three combine. _Set-of-marks_ sits between the first two: software draws a
numbered label on each region of the screenshot, and the model answers with a
number. The 2023 paper that named it found that this greatly improved how GPT-4V
located things in images[^som]. The numbers only point at regions that the
software detected, so a missed button cannot be chosen.

### Clicking the right thing

_Grounding_ means turning words such as "the send button" into the one place or
element that the program can act on. A model can understand the task perfectly
and still ground it wrong.

With coordinates, the first trap is scale. Claude answers in pixels of the
screenshot you sent. If you shrank it, you must scale the answer back before you
click[^claude]. Say that a screen 2,560 pixels wide went out as an image 1,280
wide. A button at 1,800 on the screen is then at 900 in the image. A click at
900 on the screen misses it by about a third of the screen's width. Gemini
instead answers on a grid from 0 to 999 on each axis, which your code converts
to screen pixels[^gemini].

The second trap is time. Seconds pass between the screenshot and the click,
because the model is thinking. Try the toy page below: it changes in that gap.

```figure
name: late-click
alt:
  Two copies of a small report page, one as the agent saw it and one as it is
  when the click arrives. A screen point can hit another button after the page
  changes, while an element reference follows the button, fails with an error, or
  hits a reused row.
guide:
  - "**Page 1** is the page in the agent's screenshot. The `+` or `e2` marks what
    the agent chose: the Send report button."
  - "**Page 2** is the page when the click arrives, after the change in the first
    menu. The word `click` and an outline mark what was hit."
  - "**Click by** switches between a screen point and an element reference."
  - "**The sentence below** says whether the click was right, wrong without an
    error, or refused with an error."
  - "This is a toy. Real tools differ in how they issue references and when a
    reference expires."
  - "Try each change both ways. Watch which failures tell the agent that
    something went wrong, then pick the reused row."
```

_Figure: A reference turns many wrong clicks into errors, but neither a point
nor a reference notices that a button has changed its meaning._

The figure opens with a banner that loads above the list and pushes each row
down one place. The agent chose the point where "Send report" was, and "Delete
report" is there now. The click lands on it, and nothing returns an error. By
reference, the click follows `e2` to its new place. If the page redraws, `e2` no
longer exists, and the tool returns an error instead of clicking.

That error is the good outcome, because the agent can look again. A wrong click
without an error changes the system, and the agent may carry on as if all went
well. How long a reference lasts depends on the tool. Anthropic's browser tool,
for example, keeps one valid until the tab navigates or the page's structure
changes materially. Your code has to detect a stale one and return the
error[^browser].

So make the target check itself. Name an element by what it is and says, and
assert the result, as this Playwright fragment does:

```ts
await page.getByRole("button", { name: "Send report" }).click();
await page.getByRole("status").filter({ hasText: "Report sent" }).waitFor();
```

### Slow and fragile steps

**What a step costs.** Claude's documentation puts one screenshot at roughly
1,000 to 1,800 input tokens, and the tool definitions at about 4,500 more in
every request[^claude]. The loop sends its history again on each call, so old
screenshots are paid for many times.

Take a task of 20 steps. The givens are a 1280×720 screenshot, 1,196 tokens by
Claude's patch formula, and 150 tokens of model output per step. A text snapshot
of 3,000 tokens is an assumption for a busy page.

```chart
type: bar
title: Input tokens over a 20-step task
subtitle: 4,520 tokens of tool definitions and 200 of task text in every call
labels:
  - "Screenshots, keep all"
  - "Screenshots, keep 3"
  - "Text snapshots, keep all"
  - "Text snapshots, keep 1"
series:
  - name: Input tokens
    values: [374060, 191072, 752900, 182900]
source:
  Calculation, `scripts/experiments/computer-use.ts`. The tool definition
  overhead and the patch formula are from Claude's documentation.
```

_Figure: History length drives the total, and a large text snapshot can cost
more than a picture._

The first bar is mostly old pictures. Call 1 sends one screenshot and call 20
sends twenty, which adds up to 210. At 1,196 tokens each, they are 251,160 of
the 374,060 tokens. If only the latest three are kept, the run sends 57
screenshots, and the total falls to about half.

Text is therefore not automatically cheaper. Playwright's own README calls
accessibility trees verbose[^mcp], while Anthropic says that a tree read of a
typical page often costs fewer tokens than a screenshot[^browser]. Measure your
own pages. The chart also ignores prompt caching, which lowers the price of
repeated tokens. Dropping old observations helps, but it changes earlier parts
of the request and so
[breaks the prompt cache](../building-with-models/prompt-caching.md). Claude's
guide therefore removes several old screenshots at a time where it recommends
pruning. For models that must keep their earlier reasoning unchanged, it advises
against pruning and for compaction, because removing a screenshot invalidates
that reasoning[^claude]. [Context Compaction](./context-compaction.md) owns the
general problem.

**Waiting.** A page that looks ready may still be loading. A fixed pause is
either too short on a slow day or wasted time on a fast one. Wait for a
condition instead. Before a click, Playwright checks that the element is
visible, stable, enabled and not covered. It gives up with an error after a time
limit[^actionability]. A screenshot agent has no such checks unless your code
adds them, so it needs a `wait` action and a fresh look. The same mistake in
test suites is one cause of
[flaky tests](../../software-engineering/testing/flaky-tests.md#where-flakiness-comes-from).

**Checking that it worked.** A click that returns without error only means that
a click happened. Claude's own guide warns that the model sometimes assumes
success without checking. It suggests asking for a screenshot after each
step[^claude]. Stronger checks do not ask the model at all:

- Read the record back from a database, an export or a second page.
- Compare counts and totals before and after.
- Look for a confirmation number that only a successful submit creates.

Before you retry a submit, look for its effect. The first attempt may have
succeeded while the page timed out, and a second click can order twice. An API
solves this with an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys),
which a web form rarely offers.

### Logins, CAPTCHAs and a site's rules

**Logins.** A password that enters the model's context can leak through a later
mistake or a
[planted instruction](../evaluation-and-safety/prompt-injection.md). Anthropic's
guide warns that logged-in use raises that risk[^claude], and OpenAI's says to
keep credentials out of page text and screenshots[^openai]. In a safer design, a
person signs in and hands over the open session. In another, your code types the
secret and the model never sees it. A session is still a credential, because the
agent can do whatever that account can do.
[Keeping secrets away](../evaluation-and-safety/agent-permissions-and-sandboxing.md#keeping-secrets-away)
covers the general technique.

**CAPTCHAs** are puzzles that a site uses to ask for a human. The cautious rule
is to treat one as the site saying no to automation, and to stop. OpenAI's
guidance is less strict: it lets an agent solve one after the user approves at
that moment[^openaiconsent].

**A site's rules.** A site's terms of service may forbid automated access, and a
user's request does not remove them. The law is still moving, as one United
States case shows. Amazon sued Perplexity over its browser agent under a federal
and a California computer access law. In August 2026, an appeals court threw out
an early order against the agent, which had been on hold during the appeal. On
the facts before it, the court found that the user, with the agent as a tool,
was the one accessing the site. It said that it set no general rule for AI
agents, and that Amazon could still regulate access through its terms[^amazon].

On 30 November, the trial court dropped the federal claim for the desktop
browser. It let that claim continue for the iPhone and iPad version, where
Perplexity's own servers reach Amazon. It also kept the California claim, and a
claim that Perplexity caused users to break Amazon's terms[^order]. These
rulings say which claims may go on, and neither side has won. So read a site's
terms, prefer its API or partner program, and keep request rates low.

### Handing over to a person

Some steps belong to a person. Ask at the point of risk, right before the
action, after doing all the safe work, and say what will be sent and to
whom[^openaiconsent]. OpenAI's guidance also counts typing sensitive data into a
form as sending it[^openaiconsent]. Gemini's tool can flag an action as needing
confirmation, and has policy categories for payments, legal agreements and
account creation[^gemini].

A handover needs more than a question:

- The person must see the live browser, take control, and give it back.
- The environment must stay alive while the person decides. A model API's
  conversation does not restore a browser session or its login[^openai].
- After the person acts, the agent must look again, because the page has
  changed.

[Asking a person](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person)
and
[approval fatigue](../evaluation-and-safety/agent-permissions-and-sandboxing.md#approval-fatigue)
explain how to keep such questions meaningful.

### When an API is better

An API call is one request with a typed answer. The same job through a screen is
many model calls, each able to fail. Before you build an agent, look for an API,
a data export, an email feed or a file drop.

When none exists and the task repeats, do not pay a model to rediscover the path
every time. Record the steps once as a script that uses element names, and run
it without a model. When it breaks, let a model repair it. Playwright ships a
"healer" agent that does this for tests. It replays the failing steps and looks
at the current page. Then it proposes a patch, such as a new locator (the
expression that finds an element), and reruns the test. It may instead skip a
test if it believes that the feature itself is broken[^healer].

A repair needs review, because a model that wants the script to pass can find
the wrong button that makes it pass. Keep the assertions about the outcome under
human control, and let the model change only how the script gets there.

### Pages that give orders

Everything the agent reads was written by someone, and a web page can contain
text that addresses the agent. Claude's documentation says that the model
sometimes follows such instructions over yours[^claude].
[Prompt Injection](../evaluation-and-safety/prompt-injection.md) owns the attack
and its defenses, and
[Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
owns the limits around the agent. For a browser agent, start with an isolated
browser and a fresh profile. Add a list of allowed sites, and approval before
actions that are hard to undo[^openai][^browser].

## Trade-offs

| Choice                     | You gain                             | You pay                                |
| -------------------------- | ------------------------------------ | -------------------------------------- |
| Screen instead of API      | Reach into software nobody opened up | Speed, tokens and reliability          |
| Screenshots                | Works on any interface               | Image tokens and missed points         |
| Text structure             | Targets with names, no image needed  | Fails on poorly built pages            |
| Scripts written live       | Bulk work in one call                | Harder to approve and to contain       |
| Recorded script and repair | Cheap, repeatable runs               | Maintenance, and review of each repair |

To point at things, start with text structure if the page gives its elements
real roles and names. Your code can then check the target. Use screenshots for a
canvas, a remote desktop or a desktop program. Once the same path repeats,
record it.

A plain scripted bot suits a stable screen and a fixed path. A model copes with
a changed layout or an unexpected dialog, but not the same way every time.

## In practice

### Current offerings

As of December 2026, the offers differ mostly in who names the target and how.

| Offer                                  | What it is                                   | How it points                                            |
| -------------------------------------- | -------------------------------------------- | -------------------------------------------------------- |
| Anthropic, `computer_toolset_20260801` | 17 mouse, keyboard and view tools            | Pixels of the screenshot you send[^claude]               |
| Anthropic, `browser_toolset_20260801`  | Browser tools with page tree and screenshots | Element references, or pixels in the page view[^browser] |
| OpenAI, code execution or `computer`   | Scripts, or structured actions               | Code, or screen positions[^openai]                       |
| OpenAI, `BrowserToolset` in its SDK    | Page reading and controls as function tools  | Element references that your driver issues[^openai]      |
| Google, Gemini computer use            | Browser, mobile and desktop actions          | A grid from 0 to 999[^gemini]                            |
| Microsoft, Fara1.5 (open weights)      | Browser models of 4B, 9B and 27B             | Pixels in the screenshot[^fara]                          |

With each of these, you can run the environment where the actions happen.
Fara1.5 is released under the MIT license, so you can host it yourself. It sees
only screenshots, and it is trained to stop and ask before sign-ins, purchases
and other critical steps that you have not authorized[^fara]. Training is no
substitute for a permission check in your code.

### Benchmarks and what they miss

A benchmark gives an agent tasks in a prepared environment and checks the end
state with code or a model.

- **OSWorld** has 369 desktop tasks[^audit]. **OSWorld 2.0**, published in June
  2026, has 108 long workflows that take a skilled person a median of about 1.6
  hours. Its authors ran agents on screenshots with a budget of 500 steps. In
  that paper, their best setup completed 20.6% of tasks. Its partial score,
  which also credits steps passed along the way, was 54.8%. An agent that does
  most of a workflow and misses the last step raises only the second number. By
  27 December, on a later release of the tasks, the project's leaderboard showed
  44.3% completed for its best official run on all 108. The best result that a
  submitter reported for all 108 was 51.9%[^osworld].
- **WebArena** tests agents on self-hosted copies of websites.
  **WebArena-Verified** is a release in which each of its 812 tasks, reference
  answers and graders was reviewed by hand[^webarena].

Scores move fast, so read the date, the step budget and the grader. A July 2026
preprint audited 150 runs that five benchmarks had marked as failures. It judged
15.3% of those verdicts wrong: the grader rejected a valid result, or the task
was broken. In its small sample of 23 failures from the original WebArena, 21.7%
were successes that the grader had wrongly failed. The audit used two models to
label the runs, with human review, and it did not look for false passes[^audit].

The OSWorld 2.0 authors also report that partial progress can come with harmful
side effects. In one of their examples, an agent pushes a repository and leaks
an API key from one of its files[^osworld].
[Evaluating Agents](../evaluation-and-safety/agent-evaluation.md) explains how
to build your own tasks from the pages you actually use.

## Worked example

**The situation.** Each weekday, a team copies the status of 40 invoices from a
supplier's portal into its own system. The portal has a login, no API, and a
layout that changes a few times a year. These are givens of the exercise, not a
real company.

1. **Look for a better door.** Ask the supplier for an API or an export, and
   read the portal's terms on automation. Suppose the terms allow it, and no
   export exists.
2. **Price the model on every step.** Six steps per invoice, with the three
   latest screenshots kept, cost 48,510 input tokens. Each invoice starts with a
   fresh history, so for 40 invoices that is 240 model calls and about 1.9
   million input tokens a day[^claude]. The script
   `scripts/experiments/computer-use.ts` computes both.
3. **Record a script instead.** An agent explores the portal once, and the
   result is a Playwright script that finds fields by role and name. A normal
   run uses no model. A repair of ten steps costs about 86,000 input tokens, and
   it happens only when the portal changes.
4. **Keep the login out of the model.** A person signs in when the session
   expires, and the script reuses the session. A CAPTCHA or an unknown dialog
   stops the run and notifies that person.
5. **Wait for conditions.** The script waits for the row with the invoice
   number, not for a number of seconds.
6. **Check the result.** Each row must show the invoice number that was
   searched. At the end, 40 inputs must give 40 statuses or a named list of
   failures. The script writes nothing to the portal, so a rerun is safe.
7. **Repair with review.** When a step fails, the model gets the failing step
   and the current page, and proposes a patch. A person approves it, and the
   checks in step 6 stay unchanged.

**What this does not solve.** The portal can still show a wrong status, and a
change that keeps the labels but changes their meaning passes the checks.
Compare a sample against the supplier's statements each month.

**The result.** The daily job runs without model calls, stops loudly when the
portal changes, and never gives the model the password.

## In an interview

**Bring it up when** a design must act in a system with no API, such as legacy
software or a partner portal.

**Say it in one breath:** "The model looks, proposes an action, and my code
performs it in an isolated browser. I prefer element references or a recorded
script over coordinates. I verify outside the model, and a person handles logins
and irreversible steps."

**Expect these follow-ups:**

- Why did the click miss? Check the scale, then whether the page changed.
- How do you control cost and delay? Keep fewer observations, crop, and replace
  repeated paths with scripts.
- How do you know it worked? Name a check that reads the system's state.

## Self-check

<details>
<summary>Why can an element reference be safer than a screen position?</summary>

A position stays where it was while the page moves, so it hits whatever is there
now. A reference belongs to an element, so it follows the element or fails with
an error. It still misleads if the page reuses that element for something else.

</details>

<details>
<summary>An agent clicks Submit and the page times out. What should it do?</summary>

Look for the effect before anything else, for example the new record or a
confirmation number. The submit may have succeeded, and a retry could do it
twice.

</details>

<details>
<summary>A benchmark reports 60% success. What do you ask first?</summary>

The date and version, the step budget, how success was graded, who ran it, and
whether the tasks look like yours. Graders can be wrong in both directions.

</details>

## Related

- [Agent Loop](./agent-loop.md) — the loop underneath, with stopping and
  retries.
- [Tool Calling](../building-with-models/tool-calling.md) — the mechanism that
  carries each action, and the better choice when a function exists.
- [Multimodal Models](../model-foundations/multimodal-models.md) — what a
  screenshot costs and what a model misses in it.
- [Prompt Injection](../evaluation-and-safety/prompt-injection.md) — why page
  text is a threat.
- [Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
  — the limits and approvals around the agent.
- [Evaluating Agents](../evaluation-and-safety/agent-evaluation.md) — how to
  measure success on your own tasks.

## Sources

[^claude]:
    Anthropic, "Computer use tool." Claude Platform documentation,
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool>.
    Accessed December 2026.

[^browser]:
    Anthropic, "Browser use tool." Claude Platform documentation,
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool>.
    Accessed December 2026.

[^openai]:
    OpenAI, "Computer use." OpenAI API documentation,
    <https://developers.openai.com/api/docs/guides/tools-computer-use>. Accessed
    December 2026.

[^openaiconsent]:
    OpenAI, "Computer use integration recipes," section "Handle user
    confirmation and consent." OpenAI API documentation,
    <https://developers.openai.com/api/docs/guides/tools-computer-use-integration>.
    Accessed December 2026.

[^gemini]:
    Google, "Computer use." Gemini API documentation,
    <https://aistudio.google.com/docs/computer-use>. Accessed December 2026.

[^fara]:
    Microsoft Research AI Frontiers, "Fara1.5-9B." Model card, 2026,
    <https://huggingface.co/microsoft/Fara1.5-9B>.

[^a11y]:
    J. Bay, "Full accessibility tree in Chrome DevTools." Chrome for Developers,
    2021, <https://developer.chrome.com/blog/full-accessibility-tree>.

[^mcp]:
    Microsoft, "Playwright MCP." Project README,
    <https://github.com/microsoft/playwright-mcp>. Accessed December 2026.

[^som]:
    J. Yang, H. Zhang, F. Li, X. Zou, C. Li and J. Gao, "Set-of-Mark Prompting
    Unleashes Extraordinary Visual Grounding in GPT-4V." arXiv:2310.11441, 2023,
    <https://arxiv.org/abs/2310.11441>.

[^actionability]:
    Playwright, "Auto-waiting." Documentation,
    <https://playwright.dev/docs/actionability>. Accessed December 2026.

[^healer]:
    Playwright, "Agents." Documentation,
    <https://playwright.dev/docs/test-agents>. Accessed December 2026.

[^osworld]:
    XLANG Lab and collaborators, "OSWorld 2.0: Benchmarking Computer Use Agents
    on Long-Horizon Real-World Tasks." arXiv:2606.29537, 2026,
    <https://arxiv.org/abs/2606.29537>. Official leaderboard, data of 27
    December 2026,
    <https://osworld-v2.xlang.ai/static/data/leaderboard/official-results.json>.

[^webarena]:
    ServiceNow, "WebArena-Verified." Project README,
    <https://github.com/ServiceNow/webarena-verified>. Accessed December 2026.

[^audit]:
    Z. Dong et al., "How Benchmarks Mis-Score Computer-Use Agents."
    arXiv:2607.28367, 2026, <https://arxiv.org/abs/2607.28367>.

[^amazon]:
    United States Court of Appeals for the Ninth Circuit, "Amazon.com Services,
    LLC v. Perplexity AI, Inc.," No. 26-1444, 4 August 2026,
    <https://cdn.ca9.uscourts.gov/datastore/opinions/2026/08/04/26-1444.pdf>.

[^order]:
    United States District Court for the Northern District of California, "Order
    Granting in Part and Denying in Part Defendant's Motion to Dismiss,"
    Amazon.com Services LLC v. Perplexity AI, Inc., No. 25-cv-09514-MMC, 30
    November 2026,
    <https://www.govinfo.gov/content/pkg/USCOURTS-cand-3_25-cv-09514/pdf/USCOURTS-cand-3_25-cv-09514-2.pdf>.
