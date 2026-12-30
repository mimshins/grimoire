---
title: Designing AI Features
summary:
  How to build a feature around a model that is sometimes wrong, so that people
  can check its work, undo it, and still save time.
type: concept
status: reviewed
tags: [llm, product-design, human-in-the-loop, accessibility]
last-verified: 2026-12-30
aliases: [AI user experience, AI UX]
terms:
  Calibrated trust: "#letting-people-check"
  Implicit feedback: "#learning-from-use"
requires:
  - ./structured-outputs.md
---

# Designing AI Features

## TL;DR

- A model is sometimes wrong, so design from the wrong answer. Ask what it
  costs, and how fast a person can notice it.
- A draft saves time only when checking it, redoing the bad ones, and paying for
  the missed ones costs less than doing the work.
- Chat is one shape among several. Suggestions in place, a side panel, and
  background work each suit a different cost of error.
- Show the evidence and the change, not only the answer. A fluent explanation
  can raise acceptance of wrong answers as well as right ones.
- Prefer undo to a confirmation dialog, watch what people do with the output,
  and tell them that it is AI.

## Why it matters

Hanna answers support emails, and a model drafts her replies. One draft tells a
customer that his parcel arrives on Friday. The sentence is clear and polite,
but the date belongs to another order. Nothing on the screen looks broken, so
she sends it.

A normal function returns the right value or throws an error. A model returns
something that looks right either way, and it sometimes
[makes things up](../model-foundations/hallucination.md). So the screen around
the model decides whether a person catches a wrong answer, or it passes into an
email or a database.

People do not always make this check well. _Automation bias_ is the tendency to
rely too much on a system's output. A review of 74 studies with a focus on
healthcare, many of them from aviation and other fields, found that decision
support mostly improves performance. It also introduces new errors, and workload
and time pressure can make people rely on it more. In four clinical studies that
the authors pooled, wrong advice raised the risk of a wrong decision by 26%,
compared with no advice[^goddard].

Feeling faster is also a weak measure. In a 2025 randomized trial, 16
experienced open-source developers did 246 tasks in their own projects, with and
without AI tools. With AI allowed, tasks took 19% longer, while the developers
estimated afterwards that AI had cut their time by 20%[^metr]. This result is
about early 2025 tools and one unusual group. The same team's follow-up in
February 2026 pointed toward a speedup. It called its data very weak evidence
for the size of that change, partly because more developers now declined to take
part without AI[^metr26]. The lesson that lasts is to measure the time, because
the feeling can point the wrong way.

## How it works

### Start from being wrong

Before you pick a model or a screen, ask two questions about a wrong answer:

1. What does it cost if nobody notices? A clumsy sentence costs seconds. A wrong
   refund or a deleted record costs far more.
2. How long does it take to check? A person checks a suggested variable name at
   a glance. Checking a summary of a 40-page contract means reading the
   contract.

A feature is easy to justify when errors are cheap or checking is fast. When
errors are expensive _and_ checking is as slow as the work, the draft adds
little. Then the model can help people find and read the material instead of
answering for them.

You can put rough numbers on this. Suppose a person checks every draft and
redoes by hand the wrong ones they notice. Each wrong draft that they miss costs
something later. The expected minutes per task are:

```text
check + wrong × noticed × hand + wrong × (1 − noticed) × missed_cost
```

`wrong` is the share of drafts that are wrong, `noticed` is the share of those
that the person catches. `hand` is the time to do the task without the feature.
The draft saves time only when the total is below `hand`. The model assumes that
work by hand has no errors of its own. So `missed_cost` covers only the extra
harm. It also ignores the wait for the draft. This is a model with simple
givens, not a law. Its use is to show which number your design has to move.

```figure
name: draft-payoff
alt:
  A calculator for an AI draft. Two bars compare minutes per task by hand and
  with a draft, and a grid of 100 drafts marks wrong drafts that are noticed and
  wrong drafts that get through. With the starting values the draft saves 0.88
  minutes and 8 of 100 results are wrong.
guide:
  - "**The two bars** are minutes per task, drawn to the same scale."
  - "In the lower bar, **solid green** is checking, and the **empty outline** is
    redoing wrong drafts that the person noticed."
  - "**Amber** is paid later for unnoticed errors. A desk stopwatch misses it."
  - "**Each square** is one draft of 100. A thick outline is wrong and noticed,
    and a filled square is wrong and passed on."
  - "Try **check 0.5 min** with **errors noticed 20%**, as for a person who
    skims. Then set **missed error** to 0 and watch the verdict."
```

_Figure: Less checking makes a feature look faster at the desk while the cost
moves to later. The numbers are givens you choose, not measurements._

The figure opens with a 2-minute check against 6 minutes by hand. Of 100 drafts,
20 are wrong and 8 of those get through. The total is 5.12 minutes, and 2.4 of
them are the amber part. Now set **errors noticed** to 100%, and the total falls
to 3.2. That gains 1.92 minutes, almost as much as a check that took no time at
all. So helping people see the error can be worth as much as helping them hurry.

Microsoft researchers published 18 guidelines for this kind of design in 2019.
The first two ask you to say what the system can do and how often it may be
wrong. Others ask for easy dismissal (8), easy correction (9), and a narrower
service when the system is unsure (10)[^msft]. The authors tested the wording
with 49 design practitioners on 20 products[^msft]. That shows the guidelines
are understandable and apply widely, not that following them improves outcomes.

Two other vendors publish guides that go in the same direction. Google's
People + AI Guidebook asks teams to help users decide when to trust the
system[^pair]. Apple's Human Interface Guidelines, updated in June 2026, tell
apps to keep people in control. They also say to consider a fallback without
AI[^apple].

### Chat is one option

A chat box is quick to build, but the person must work out what to ask. The
model's output can instead appear where the work already is.

| Shape             | The person                       | Fits when                                 | Weak when                              |
| ----------------- | -------------------------------- | ----------------------------------------- | -------------------------------------- |
| Inline suggestion | accepts, edits, or types past    | output is short and checked at once       | checking needs other material          |
| Side panel        | compares, then copies or applies | the work has one document to stay next to | the change spans many places           |
| Chat              | asks and follows up              | the need is open or unclear               | the same task repeats every day        |
| Background work   | hands off and reviews later      | the task is long and has a clear end      | a wrong turn is costly and hard to see |

The table follows from the two questions above, not from a study. Inline text is
cheap to reject, so it tolerates a high error rate. Background work hides the
steps, so it needs a clear result and limits on what it can touch.

### Showing work as it happens

A model produces text piece by piece, so you can show it as it arrives.
[Streaming](../../system-design/networking-and-security/buffering-vs-streaming.md)
cuts the wait before the first word, though not the wait for the last one. The
usual transport is a
[long-lived connection](../../system-design/core-concepts/networking-essentials.md#long-lived-connections).

Streaming has a cost for checking. A person may start to act on a half answer.
They read "You can return it" and leave before "if the seal is unbroken"
appears. Also, a check that needs the whole output cannot run until the end. So
show free text as it arrives, and hold anything that a program will execute
until it is complete and [validated](./structured-outputs.md).

For a run of minutes, a spinner is not enough. Apple advises messages that name
the real step, such as "Summarizing key themes from your notes", over
"Processing"[^apple]. Also give the run an identity on the server, so that
closing the tab does not lose it:

```mermaid
sequenceDiagram
    accTitle: A long run that survives a closed tab
    accDescr: The server returns a run id at once, records each step, and replays the recorded steps when the browser reconnects.
    participant B as Browser
    participant S as Server
    participant M as Model
    B->>S: start task
    S-->>B: run id
    S->>M: work, step by step
    M-->>S: step results
    S-->>B: progress events
    Note over B: tab closes
    B->>S: reconnect with run id
    S-->>B: saved steps, then live ones
    B->>S: stop
```

_Figure: The run lives on the server, so the screen can leave, come back, and
stop it._

After the tab closes, the server can keep recording steps while nobody watches.
On reconnect, the browser needs only the run id to get them. Without an id it
would have nothing to ask for. The person would probably start the task again,
and the model would do the same work twice.

The server side of this is the subject of
[Long-Running Agents](../agents/long-running-agents.md#progress-that-survives).
Give the person a stop button, and say what has already happened when they press
it.

**Screen readers.** A screen reader turns the page into speech or braille. It
usually does not announce new text unless the page marks the place as a
[_live region_](../../frontend-engineering/accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced).
[WCAG 2.2](../../frontend-engineering/accessibility-and-languages/testing-accessibility.md#what-the-standard-asks)
is the web accessibility standard. At level AA, it requires status messages such
as "Searching" or "Done" to be marked in the code. Then a screen reader can
present them without moving focus[^wcag]. ARIA, the standard for these HTML
attributes, defines `role="status"` for a short advisory message, which is read
as a whole on each change. It defines `role="log"` for a list that grows in
order, like a chat[^aria].

Both roles announce changes politely by default. So do not stream _tokens_, the
small pieces of text a model produces, into either one. A screen reader may then
read fragments, or read a growing status message again and again. ARIA's
`aria-busy` lets a screen reader wait for a finished change, but does not
require it to[^aria]. A reasonable design announces "Writing answer" in a status
region, then adds one finished paragraph at a time to the log. Test that choice
with real screen readers.

WCAG also asks for a way to pause, stop, or hide some content that starts
updating by itself next to other content[^wcag]. A reply that the person asked
for may not fall under that rule. A stop button that works from the keyboard
helps in both cases.

### Letting people check

_Calibrated trust_ means that people rely on the system more when it is right
and less when it is wrong. More trust is not the goal. Google's guide makes the
same point: users should not trust the system completely[^pair].

An obvious idea is to show the model's explanation. The evidence is mixed. A
2024 analysis looked at when a person and a model together beat either one
alone. It argues that explanations help with this only if they let the person
_verify_ the answer. Most tasks and explanation styles do not allow that[^fok].

A 2025 experiment with 308 people and difficult factual questions found the same
shape for language models. Explanations increased reliance on correct answers
_and_ on incorrect ones. Without sources, an explanation raised agreement with
right answers from 67% to 78%, and with wrong answers from 78% to 83%. Clickable
sources increased reliance on correct answers and reduced it on incorrect ones.
Visible inconsistencies in an explanation also reduced reliance on wrong
answers[^kim25]. It was one study with two-choice questions chosen to be hard,
so treat the size of each effect as local.

So show what a person needs to check:

- **Sources** that open at the exact passage.
  [Answering with citations](../retrieval/retrieval-augmented-generation.md#answering-with-citations)
  explains how to produce them. A link that does not support the sentence is
  worse than none, because it looks checked.
- **Differences** against what was there before, for any edit to a document, a
  record, or code.
- **Inputs** that the model used, such as the order number and date it read, so
  that a wrong input is visible.
- **Gaps**, said plainly, when the model had no material for part of the
  request.

**Confidence.** A score helps only if it is true and the person knows what to do
with it. A model's own stated confidence may not be
[calibrated](../model-foundations/hallucination.md#calibration). Google's guide
says to test whether confidence display helps at all. It warns that a
misleadingly high number invites blind acceptance. If you show buckets such as
high, medium, and low, it asks for a clear action for each[^pair].

Words can work too. In a 2024 experiment, 404 people answered medical yes-or-no
questions with help from a fictional AI search tool. The tool was right only
half the time. Some people saw an opening such as "I'm not sure, but" on half of
the answers. They agreed with the tool less, and they scored 72.8% against 63.9%
without any such wording. A group with no AI at all scored 74.2%. So people with
the tool that never hedged scored about 10 points below people with no tool, and
the hedge closed most of that gap. A version without "I" had a weaker effect
that was not statistically significant. The wording with "I" also lowered trust
in the tool[^kim24].

### Undo before confirm

A confirmation dialog asks the person to check before anything happens. People
who see many dialogs stop reading them, which
[Approval Fatigue](../evaluation-and-safety/agent-permissions-and-sandboxing.md#approval-fatigue)
covers. An undo lets them act fast and fix mistakes, so it is the better default
when the effect really can be reversed.

```mermaid
flowchart TD
    accTitle: Choosing how a result takes effect
    accDescr: If checking is slower than doing the work, the feature helps people read instead. Otherwise a reversible effect is applied with undo, and an irreversible one is drafted and confirmed.
    Q1{Check faster<br/>than doing?}
    Q2{Effect can<br/>be undone?}
    R[Help people read,<br/>no answer]
    U[Apply and<br/>offer undo]
    C[Draft, then<br/>ask first]
    Q1 -->|no| R
    Q1 -->|yes| Q2
    Q2 -->|yes| U
    Q2 -->|no| C
```

_Figure: Keep the confirmation for effects that nobody can take back._

Apple's guide makes the same split. It asks for controls such as Edit, Undo, and
Retry near generated content. It asks for confirmation before significant
actions, such as a purchase[^apple].

Undo has to be designed. Keep the previous version, record which changes came
from the model, and let the person reverse one change without losing their later
edits. A sent email cannot be unsent, but you can hold it for some seconds
before it leaves. A retried request must not apply a change twice, which is what
an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
prevents. Who may approve what is a
[permission question](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person),
and it stays with your server, not with the model.

An editable draft is the simplest form of this. The model fills the reply box,
the person changes it, and nothing happens until they send.

### Learning from use

A thumbs button is easy to add, and many people never press it. In one clinical
system with a language model, only 1,196 of 74,729 interactions, about 1.6%, got
a thumbs rating. Some professional groups rated far more often than
others[^unell]. One deployment is not a general rate, but it shows why buttons
alone give a thin and skewed sample.

Feedback can also mislead. OpenAI reported in May 2025 that an update made its
chat model too agreeable. One of several changes added a training signal from
thumbs data, and OpenAI believes the combined changes weakened its main guard
against this[^openai]. People can prefer a pleasing answer to a correct one.

_Implicit feedback_ is what people do with an output, without being asked.
Useful signals are:

- The draft was sent unchanged, edited a little, or rewritten.
- The person pressed retry, or undid the change.
- The person copied the answer, or asked the same thing again in other words.
- The task was reopened later, for example a second ticket from the same
  customer.

Each signal is noisy. An unchanged draft may be right, or nobody may have read
it. So pair the signals with a sample that a person
[reads and labels](../evaluation-and-safety/llm-evaluation.md#read-the-failures).
Record them on the [trace](../evaluation-and-safety/llm-observability.md) of the
call that produced the output, so that you can find the failing cases. Follow
your rules for personal data, and keep explicit feedback optional, as Apple also
advises[^apple].

### Saying it is AI

Tell people when they deal with a model, so that they know what kind of errors
to expect. In the European Union this is also law. Article 50 of the AI Act
applies from 2 August 2026[^aiact]. As of December 2026, its main points are:

- A provider of a system that talks to people must tell them it is AI, unless
  that is obvious[^aiact].
- A provider of a generative system must mark its output as artificial in a
  machine-readable way. Standard editing help is one exception[^aiact].
- A deployer must disclose _deep fakes_. These are generated or altered images,
  audio, or video that resemble real people, things, places, or events and would
  falsely seem authentic. It must also disclose AI text published to inform the
  public on matters of public interest, unless a person reviewed it and takes
  editorial responsibility[^aiact].
- A deployer that recognizes emotions or sorts people by biometric traits must
  tell the people exposed to it[^aiact].
- What people are told must be clear and accessible, and must arrive by the
  first interaction or exposure at the latest[^aiact].

The list leaves out exceptions, for example for law enforcement and for satire
or art.

A _provider_ develops a system, or has it developed, and offers it under its own
name. A _deployer_ uses a system, outside purely personal use[^aiact]. A July
2026 amendment, the Digital Omnibus on AI, gave older generative systems more
time. Those on the market before 2 August 2026 had until 2 December 2026 to mark
output[^omnibus]. Both dates have passed as of 25 December 2026. Other places
have their own rules, and this entry is not legal advice.

## Trade-offs

- **Speed against checking.** Every source link and difference view costs screen
  space and attention. Show the evidence in proportion to the cost of an error.
- **Friction against automation bias.** You can ask people for their own answer
  before they see the model's. In a 2021 experiment with 199 people, forced
  steps like this reduced overreliance. People also rated the most effective
  designs worst[^bucinca]. So keep such steps for decisions where a missed error
  is expensive, and leave them out where a wrong draft costs seconds.
- **Hedging against usefulness.** Express doubt only where you have a reason,
  because it can cost trust[^kim24].
- **No AI at all.** A search box, a template, or a rule may give the same value
  with a predictable failure. Keep that option in the comparison.

## Worked example

**The situation.** A support team answers order questions by email. A model will
draft each reply from the order record and the help pages. These numbers are
givens of the exercise, not measurements of a real team. A reply takes 6 minutes
by hand. Checking a draft takes 2 minutes, and 20% of drafts are wrong. A wrong
reply that reaches a customer costs 30 minutes later, in a second ticket and a
correction.

**Step 1 — Price the first design.** The draft appears in the reply box, and the
agent notices 60% of the wrong ones. Per ticket that is 2 minutes of checking,
0.72 minutes of redoing, and 2.4 minutes of later cost. The total is 5.12
minutes against 6, a saving of 0.88. Of every 100 replies, 8 go out wrong. The
check may take at most 2.88 minutes before the feature loses time.

**Step 2 — Make checking faster and better.** Show the order fields the model
read. Link each policy sentence to its help page. Assume this cuts checking to
1.5 minutes and raises noticed errors to 80%. The total falls to 3.66 minutes,
and 4 wrong replies go out per 100. These two gains are assumptions that you
have to test with real agents.

**Step 3 — Check the failure you should expect.** After some weeks, agents skim.
Checking drops to 0.5 minutes and they notice only 20% of errors. The time at
the desk is 0.74 minutes, which looks like a large success. With the later cost
the total is 5.54 minutes, and 16 wrong replies go out per 100. That is still
below 6, so minutes alone report a saving while quality falls. Track the second
tickets and audit a sample of sent replies.

**Step 4 — Decide what takes effect.** A sent reply cannot be taken back, so the
model drafts and the agent sends. An internal tag on the ticket is easy to
reverse, so the model applies it and shows an undo. A refund moves money, so it
stays a separate action that a person confirms and the server authorizes.

**Step 5 — Release and learn.** Release to a few agents behind a
[feature flag](../../software-engineering/delivery/feature-flags.md). Compare
handling time _and_ reopened tickets with a group without drafts. Record edits,
discards, and retries for each draft.

**What this did not solve.** A draft can still look right and be wrong, for
example with the wrong order. And if one missed error cost 600 minutes instead
of 30, the first design would cost 50.72 minutes per ticket. Even the second
design would cost 26.46, so the team would not ship drafts for those cases.

**The result.** Ship editable drafts with their evidence, and keep sending and
refunds in human hands. Judge the feature by reopened tickets as well as
minutes.

## In an interview

**Bring it up when** a design puts a model's output in front of a person, or
lets it change something.

**Say it in one breath:** "I'd start from a wrong answer: what it costs and how
fast someone can check it. That decides between suggest, draft and confirm, or
apply with undo. Then I'd show sources or differences and measure what people do
with the output."

**Then name the cost you accept.** Review takes time, and people stop reviewing.
So measure missed errors by sampling, and do not rely on acceptance rate.

**Expect these follow-ups:**

- Accept rates are high. Is that good? (Only if a sample shows that accepted
  outputs are right.)
- The run takes five minutes. What does the user see, and what survives a
  reload?
- Should you show a confidence score?
- How does a screen reader user follow a streamed answer?

## Self-check

<details>
<summary>When does an AI draft fail to save time?</summary>

When checking plus both kinds of error cost at least as much as doing the task.
Slow checking and expensive missed errors are the usual causes.

</details>

<details>
<summary>Why can an explanation make things worse?</summary>

In experiments it can raise acceptance of wrong answers as well as right ones,
because it sounds reasonable. It helps when it lets the person verify the
answer, as a source or a checkable step does.

</details>

<details>
<summary>When do you use undo, and when a confirmation?</summary>

Use undo when the effect can really be reversed, because it keeps the work fast.
Ask for confirmation before effects that cannot be taken back, such as a payment
or a sent message.

</details>

<details>
<summary>Why are thumbs ratings not enough?</summary>

Few people press them, and those who do may not represent the rest. A liked
answer can also be a flattering wrong one. Combine them with edits, retries,
undos, and a sample that a person reads.

</details>

## Related

- [Hallucination](../model-foundations/hallucination.md) — why the model is
  wrong and how to reduce it before a person ever sees the answer.
- [Retrieval-Augmented Generation](../retrieval/retrieval-augmented-generation.md)
  — where the sources you show come from.
- [Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
  — limits and approvals that hold even when the screen fails.
- [Long-Running Agents](../agents/long-running-agents.md) — the server side of
  background work.
- [LLM Observability](../evaluation-and-safety/llm-observability.md) — where to
  record what people did with each output.
- [Recommender Systems](../machine-learning-systems/recommender-systems.md) —
  how products learn from what people do.

## Sources

[^goddard]:
    Goddard, Roudsari, Wyatt. "Automation bias: a systematic review of
    frequency, effect mediators, and mitigators." Journal of the American
    Medical Informatics Association 19(1), 2012.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC3240751/>

[^metr]:
    Becker, Rush, Barnes, Rein. "Measuring the Impact of Early-2025 AI on
    Experienced Open-Source Developer Productivity." 2025.
    <https://arxiv.org/abs/2507.09089>

[^metr26]:
    Becker, Rush, Cunningham, Rein, Mahamud. "We are Changing our Developer
    Productivity Experiment Design." METR, 2026.
    <https://metr.org/blog/2026-02-24-uplift-update/>

[^msft]:
    Amershi et al. "Guidelines for Human-AI Interaction." CHI 2019.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf>

[^pair]:
    Google PAIR. "Explainability + Trust." People + AI Guidebook, second
    edition. Accessed December 2026.
    <https://pair.withgoogle.com/guidebook-v2/chapter/explainability-trust/>

[^apple]:
    Apple. "Generative AI." Human Interface Guidelines, updated June 2026.
    Accessed December 2026.
    <https://developer.apple.com/design/human-interface-guidelines/generative-ai>

[^fok]:
    Fok, Weld. "In Search of Verifiability: Explanations Rarely Enable
    Complementary Performance in AI-Advised Decision Making." AI Magazine
    45(3), 2024. <https://arxiv.org/abs/2305.07722>

[^kim25]:
    Kim, Wortman Vaughan, Liao, Lombrozo, Russakovsky. "Fostering Appropriate
    Reliance on Large Language Models: The Role of Explanations, Sources, and
    Inconsistencies." CHI 2025. <https://arxiv.org/abs/2502.08554>

[^kim24]:
    Kim, Liao, Vorvoreanu, Ballard, Wortman Vaughan. "'I'm Not Sure, But...':
    Examining the Impact of Large Language Models' Uncertainty Expression on
    User Reliance and Trust." FAccT 2024. <https://arxiv.org/abs/2405.00623>

[^wcag]:
    W3C. "Web Content Accessibility Guidelines (WCAG) 2.2", criteria 2.2.2 and
    4.1.3, and "Understanding Status Messages". Accessed December 2026.
    <https://www.w3.org/TR/WCAG22/> and
    <https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html>

[^aria]:
    W3C. "Accessible Rich Internet Applications (WAI-ARIA) 1.2." W3C
    Recommendation, 2023. <https://www.w3.org/TR/wai-aria-1.2/>

[^unell]:
    Unell et al. "Deployment-Centered Evaluation: Predicting Query-Level
    Rejection Risk in a Clinical LLM System." arXiv preprint, 2026.
    <https://arxiv.org/abs/2606.12702>

[^openai]:
    OpenAI. "Expanding on what we missed with sycophancy." 2025.
    <https://openai.com/index/expanding-on-sycophancy/>

[^aiact]:
    European Union. Regulation (EU) 2024/1689 (Artificial Intelligence Act),
    Articles 3, 50, and 113. 2024.
    <https://eur-lex.europa.eu/eli/reg/2024/1689/oj>

[^omnibus]:
    European Union. Regulation (EU) 2026/1744 (Digital Omnibus on AI), Article
    1, amending Article 111. 2026.
    <https://eur-lex.europa.eu/eli/reg/2026/1744/oj>

[^bucinca]:
    Buçinca, Malaya, Gajos. "To Trust or to Think: Cognitive Forcing Functions
    Can Reduce Overreliance on AI in AI-assisted Decision-making." Proceedings
    of the ACM on Human-Computer Interaction 5, CSCW1, 2021.
    <https://arxiv.org/abs/2102.09692>
