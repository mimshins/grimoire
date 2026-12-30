---
title: Design Docs and Decision Records
summary:
  Write a design down before you build it, get comments by a deadline from the
  people it affects, and keep a short record of why each decision was made.
type: concept
status: reviewed
tags: [architecture, documentation, teamwork]
last-verified: 2026-12-30
aliases: [design document, RFC (engineering), architecture decision records]
terms:
  Non-goal: "#what-goes-in"
  ADR: "#recording-a-decision"
  Architecture decision record: "#recording-a-decision"
  Disagree and commit: "#deciding-when-people-disagree"
requires:
  - ./estimation.md
---

# Design Docs and Decision Records

## TL;DR

- A _design doc_ is a short text, written before the code, that says what you
  plan to build, why, and what you rejected. People comment while a change still
  costs only an edit.
- Match the process to the decision. Ask how hard it is to undo, how many teams
  it touches, and whether more than one design is sensible.
- The list of rejected alternatives, each with its trade-off, shows the reader
  that the choice was a choice.
- A review needs a deadline and a named person who decides. Without them,
  silence and stamina decide.
- A _decision record_ keeps one decision and its reasons. When the decision
  changes, you write a new record and mark the old one as superseded.

## Why it matters

A developer spends two weeks on a new way to send order emails. At code review,
the database team says that the new table breaks their retention rules. A
colleague says that another team already runs a job system. Both comments were
cheap to act on two weeks ago. Now they mean rework, or a merge that nobody is
happy with.

A year later, someone new finds the result and asks why it works this way. The
author is gone, so the newcomer can either keep a choice they do not understand
or change it and hope. Michael Nygard described this pair of bad options in the
article that made decision records popular[^nygard][^nogueira].

## How it works

### Why write before building

Writing forces the gaps into view. You can nod through a talk about a design. A
paragraph that must say what happens when the email provider is down will show
that you do not know. Tanya Reilly, writing about Squarespace, says that an RFC
is hard to write unless you are sure what problem you solve and
why[^squarespace].

Writing also lets people comment from anywhere. In a 2020 post on his own site,
the engineer Malte Ubl describes Google's design docs as informal, and written
before coding[^google]. They help to find problems while changes are cheap, to
reach agreement, and to remember why[^google]. This is one engineer's account,
not company policy.

Companies use different names for overlapping documents. The name matters less
than the question each one answers.

| Document        | Question it answers            | Published example                                                                                          |
| --------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Problem doc     | What must be solved, and why?  | HashiCorp's PRD (Problem Requirements Document), usually the first step before a proposal[^hashicorp]      |
| Design doc      | How will we build it, and why? | Design docs at Google, as one engineer describes them[^google]                                             |
| RFC             | Who objects to this plan?      | Uber, as an engineer there described it in 2018[^uber], and Squarespace[^squarespace]                      |
| Decision record | What did we decide, and why?   | A Spotify engineer advises one when an RFC ends, and also for smaller decisions that need no RFC[^spotify] |

_RFC_ means request for comments. Uber took the name from the Request for
Comments publication process of the technology community[^uber]. Inside a
company it usually means any proposal sent around for comment.

### How much process a decision deserves

One process for every choice fails in both directions. Jeff Bezos, in Amazon's
2015 letter to shareholders, split decisions into two kinds[^bezos15]. A
_one-way door_ is irreversible or nearly so, and deserves slow, careful work
with much consultation. A _two-way door_ can be reopened, so one person or a
small group should decide it quickly. His warning was that large organizations
tend to use the heavy process on both, which makes them slow[^bezos15].

That is a chief executive's opinion. It still gives you a useful question: if
this turns out wrong, what does it take to go back? A choice behind a
[feature flag](../delivery/feature-flags.md) reverts in minutes. A public API
that customers call, or a column you delete, may never come back.

Reversal cost is one input. The number of teams matters too, because each one
knows constraints that you do not. So does doubt about the answer. Ubl puts
ambiguity at the center of the choice to write a doc: if the solution is obvious
and has no trade-offs, write the code[^google]. A doc that only says how you
will implement something is a sign of this[^google].

```figure
name: decision-weight
alt:
  A grid of process levels from 0 to 3, with time to undo on the rows and teams
  affected on the columns. A panel below says what to write, who comments, who
  decides, and how long to wait.
reversal: 1
teams: 1
guide:
  - "**Undo takes** is the time to get back if the decision was wrong. **Teams**
    counts the teams whose work changes."
  - "**The outlined cell** is your decision. Every cell shows the level it would
    get, from 0 (just do it) to 3 (full design doc)."
  - "**The panel** under the sentence says what that level means in practice."
  - "**These levels are a starting rule made for this entry**, not a measured
    result. Adjust them to your team."
  - "Try one team with an undo of minutes, then raise only the undo time to
    never. Then clear the checkbox and watch which cells drop."
```

_Figure: The process grows with the cost of going back and with the number of
people who can see what you cannot._

The figure opens on a change that takes days to undo and touches two or three
teams, which gives level 2. Set the teams to 1 and walk down that column: the
level climbs 0, 1, 2, 3 as undoing goes from minutes to never. Walk along the
top row instead, and four or more teams reach only level 2. In this rule, a
choice that nobody can undo gets the full doc even when one team owns it.

### What goes in

There is no standard form. Ubl advises writing in whatever form suits the
project, and then describes a structure that he finds useful[^google].
Squarespace and Uber built templates that answer common reviewer questions up
front[^squarespace][^uber]. The sections below are a starting point drawn from
those accounts.

| Section             | What the reader learns                                                  |
| ------------------- | ----------------------------------------------------------------------- |
| Status and people   | Is this a draft or decided? Who wrote it, who decides, by when?         |
| Context and problem | Facts about today, and what hurts. No solution yet.                     |
| Goals and non-goals | What success means, and what you chose to leave out.                    |
| Design              | An overview first, then interfaces, stored data, and the failure cases. |
| Alternatives        | What else would work, and why you did not pick it.                      |
| Cross-cutting       | Security, privacy, observability, and who operates it.                  |
| Rollout             | How it reaches users, how you watch it, and how you go back.            |

A **non-goal** is something that could reasonably be a goal and that you decide
not to pursue[^google]. "The system must not crash" is not a non-goal, it is a
goal with a "not" in it. "Orders from the old mobile app keep their current
email path" is one, because a reader might have expected the change to cover
them. Non-goals stop the review from drifting into a larger project.

Ubl calls the **alternatives** section one of the most important, because it
shows why the chosen design fits the goals best[^google]. It also answers the
reader who wonders about another design. Squarespace's template also asks about
existing systems that almost worked[^squarespace]. Give each alternative its
real strength. "Do nothing" or "make the small fix" usually belongs on the list,
because it is what you have to beat.

Keep it short enough to be read. Ubl suggests about 10 to 20 pages for a large
project, and 1 to 3 pages for an incremental change[^google]. Leave out full
schemas and interface files, which are long and go out of date quickly[^google].
Show the parts that carry a trade-off. Estimates belong in the doc as ranges, as
[Estimation](./estimation.md) explains.

### Getting useful comments

Ask for comments in rounds. First show a rough draft to the few people who know
the problem best[^google]. Then share it with every team the design affects,
after the first round removes the obvious mistakes.

```mermaid
flowchart TD
    accTitle: The life of a proposal
    accDescr: A draft goes to close colleagues, then to affected teams with a deadline. A named person decides, and the result is accepted, revised, or rejected.
    A[Draft] --> B[Close colleagues]
    B --> C[Affected teams<br/>with a deadline]
    C --> D{Decider reads<br/>the objections}
    D -->|yes, or yes if| E[Accepted]
    D -->|not yet| A
    D -->|no| F[Rejected]
    E --> G[Decision record]
    F --> G
```

_Figure: Every proposal ends in a stated outcome, and a rejected one is worth
recording too._

Say what kind of comment you want. Squarespace's template has a free-text status
line, so an author can ask "is this worth doing at all?" on a first draft and
ask only about rollout risk later[^squarespace].

Ask reviewers to mark what would block them. Squarespace found that authors
could not tell blocking objections from interesting asides, and that reviewers
who liked a design often said nothing[^squarespace]. Its approvers answer "yes"
or "not yet". A "yes, if you do this" lets the author proceed without a second
round[^squarespace]. In the figure above, "not yet" leads back to the draft, so
the author may wait for everyone a second time. "Yes, if" goes straight on to
_accepted_, which suits an objection with a known and small repair.

Set a date. The Rust programming language project ends each RFC with a _final
comment period_ of ten calendar days, announced widely[^rust]. It starts only
after all members of the deciding team sign off. Your date can be much shorter,
as long as people know when silence starts to count.

Use a meeting when comment threads go in circles. Waiting for a regular review
meeting can slow a project a lot, so get key comments early[^google].

### Recording a decision

A design doc describes a plan at one moment and soon differs from the system. A
**decision record** is smaller and lasts longer, because it describes only a
choice that was made. An **architecture decision record**, or **ADR**, is such a
record for a choice that shapes the system. Nygard's 2011 article, the usual
starting point, proposes these parts[^nygard]:

- **Title**: a short noun phrase with a number. Numbers are never reused.
- **Context**: the forces at play, stated as facts, including the ones that pull
  against each other.
- **Decision**: what you will do, in full sentences and active voice.
- **Status**: proposed, accepted, deprecated, or superseded.
- **Consequences**: everything that follows, good, bad, and neutral.

One record covers one decision in one or two pages. Nygard keeps them as text
files, such as Markdown, in the project's repository, so they are versioned with
the code[^nygard]. Write an ADR when a decision affects structure, qualities
such as speed or security, dependencies, interfaces, or the way you build. That
is his definition of "architecturally significant"[^nygard]. Josef Blake of
Spotify also advises writing one after the fact, for an unwritten standard that
formed on its own[^spotify].

### Deciding when people disagree

Comments will conflict, so say before the review who settles it. Three rules are
common, and a team can use different ones at different levels of risk.

| Rule           | A proposal passes when                          | It tends to fail by                                  |
| -------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Full consensus | Everyone agrees it is the right choice          | One person can stop it forever[^rfc7282]             |
| Consent        | Nobody has a reasoned objection to trying it    | A weak option passes because nobody cares enough     |
| Named decider  | One person decides after hearing the objections | People stop arguing if the decider ignores arguments |

One objection shows the difference. Sam proposes to send order emails from a
database table. The platform team prefers its own queue, but it can name neither
a harm in the table nor a real gain from the queue. Under full consensus, that
preference stops the plan. Under consent the plan passes, because a preference
is not a reasoned objection. Under a named decider, the checkout lead hears the
platform team and then chooses.

The IETF, which writes internet standards, works by _rough consensus_. RFC 7282,
an informational memo on the practice, says that the group must address every
objection, though it need not satisfy each one. Once the group has truly
considered and answered an objection, a chair can declare consensus despite
it[^rfc7282]. The memo also suggests a better question. "Is everyone OK with
choice A?" collects objections of every kind. "Can anyone not live with choice
A?" is more likely to collect only real obstacles[^rfc7282].

_Consent_, in the management method called Sociocracy 3.0, asks for objections
rather than agreement. An objection is an argument that shows a consequence or
risk worth avoiding, or a worthwhile improvement. A proposal passes when it is
good enough for now and safe enough to try until the next review[^consent].

**Disagree and commit** means that you state your disagreement, then help the
chosen plan succeed. Bezos recommends it in the 2016 letter and says that bosses
should do it too[^bezos16]. It is a genuine disagreement followed by a sincere
commitment, so it does not mean staying quiet about a plan you doubt[^bezos16].
The same letter adds two things. Most decisions should probably be made with
about 70% of the information you wish you had. And when teams have truly
different goals, escalate at once, or whoever has more stamina wins[^bezos16].
The 70% is his judgment, not a measurement.

### Keeping it alive

A doc that nobody updates misleads, because a reader takes it for current.

For a design doc, Ubl recommends updating it while the system has not shipped.
He admits that later changes often land in separate documents, which leaves a
chain of amendments[^google]. Mark the doc's status, and link the newer
documents from the top.

For a decision record, do not rewrite the decision. When it changes, write a new
record, and mark the old one as _superseded_ with a link to the new
one[^nygard]. The old reasoning stays useful, because it tells the next person
what was true then and what changed since. Suppose record 12 chose the email
table, and record 31 later moves the emails to the queue. Someone finds the
leftover table. Record 12 tells them why it existed, and its link to record 31
tells them why it can go.

Rust follows a related rule. Very minor changes to an accepted RFC can be
amendments. More substantial changes should become a new RFC, with a note on the
old one[^rust].

## Trade-offs

A document costs the author's time, the reviewers' attention, and the days spent
waiting. Ubl states the trade plainly: the benefits of agreement and senior
review have to outweigh the extra work[^google]. Writing also competes with
other ways of learning. When the doubt is whether something works at all, a
throwaway prototype answers better than a page. "I tried it out and it works" is
also a strong argument inside a doc[^google].

**The evidence is thin.** Most of what you read on this topic, including the
accounts above, is experience and opinion. A search for this entry found no
controlled study that compares teams with and without design docs. For records
of decisions and their reasons, it found these:

- A controlled experiment with 50 master's students compared a method for
  writing down design reasons with no record. When requirements changed,
  individuals and teams decided better with the record, and their speed did not
  appear to change[^falessi]. The method was not an ADR.
- An action research study introduced ADRs to two teams, 14 people, at one
  Swedish company for three months. Participants reported better knowledge
  sharing and cooperation, while problems with decisions that span many services
  stayed open[^ahmeti]. It had no comparison group and fewer than ten survey
  answers each time. The results rest on what participants said and what the
  authors observed[^ahmeti].
- A 2023 study found 921 public GitHub repositories with ADRs. It concluded that
  use of ADRs was low but rising. About half of the repositories that had any
  held only one to five[^buchgeher].
- A 2026 experiment with 33 undergraduate students compared two templates.
  Nygard's scored higher than a longer one called MADR, on a combined score for
  understanding, effort, and willingness to adopt[^nogueira]. It says little
  about experienced teams or about whether records help a year later.

So treat the practice as reasonable and unproven. Name who approves, so that
everyone knows where the decision lies, as Squarespace's template
does[^squarespace]. Set a date too. Then ask after a few months whether anyone
read the old records. Where records are stored strongly affected how useful
people found them[^ahmeti].

## Worked example

**The situation.** An online shop sends the order confirmation email inside the
checkout request. When the email provider is slow, checkout is slow, and when it
is down, checkout fails. The givens of the exercise follow. At peak, 3 orders
arrive each second. A call to the provider normally takes 0.2 seconds, and 2
seconds in a bad hour. The provider accepts at most 20 calls each second. The
checkout team owns the code. A platform team runs the database and the machines
for background workers.

**Step 1 — Size the process.** A flag can switch the path back in minutes.
Removing the new table and worker takes a code change and a deploy, so count
_days_. The change affects two teams, checkout and platform, and more than one
design is sensible. The figure above gives level 2: a mini design doc, a named
decider, and a few days.

**Step 2 — Write the doc.** This is all of it.

```text
Send order email after checkout, not during it

Status:       proposed
Author:       Sam
Decider:      Priya (checkout lead)
Reviewers:    platform team, support team
Comments by:  Thursday

PROBLEM
Checkout calls the email provider before it answers the
customer. A slow or failed call makes checkout slow or fail.
At peak, 3 orders arrive a second. A call takes 0.2 s, or 2 s
in a bad hour. The provider accepts 20 calls a second.

GOALS
- Checkout succeeds when the provider is down.
- Every paid order with a working address gets an email once
  the provider recovers.

NON-GOALS
- Exactly one email. A rare duplicate is acceptable.
- Changing the provider or the email text.
- Marketing email.

DESIGN
In the transaction that saves the order, insert one row into
email_outbox (order_id, created_at, next_try_at, sent_at,
failed_at). One worker reads the rows that are due and not yet
sent or failed, calls the provider, then sets sent_at. It
sends at most 20 a second, with up to 10 calls in flight.
A failed call moves next_try_at later, with growing delays of
at most 1 minute. If the provider rejects the address, the
worker sets failed_at and tells support.

ALTERNATIVES
- Keep the call, add a short timeout. Smallest change, but a
  timed-out email is lost unless something retries it.
- Commit the order, then publish to a queue. No new table,
  but a crash between the two steps loses the email.
- Send from a thread after the response. No new parts, but a
  restart loses the emails still waiting.

RISKS AND OPERATION
- A crash after sending, before sent_at, sends a second copy.
- The checkout team runs the worker. It gets an alert when a
  waiting row is over 5 minutes old.
- The table holds no address or message text. The worker reads
  them from the order.

ROLLOUT
A flag chooses the old path or the outbox, starting at 1% of
orders. Turning it off stops new rows. The worker keeps
running until no row is waiting.
```

The design is the
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md):
write the message in the same transaction as the data, and send it afterwards.

```mermaid
sequenceDiagram
    accTitle: The proposed email path
    accDescr: Checkout saves the order and an outbox row in one transaction and answers the customer. A worker later sends the email and marks the row as sent.
    participant C as Checkout
    participant D as Database
    participant W as Worker
    participant P as Provider
    C->>D: save both rows
    D-->>C: committed
    Note over C: answer the customer
    W->>D: read unsent rows
    W->>P: send email
    P-->>W: accepted
    W->>D: set sent_at
```

_Figure: The customer's answer no longer depends on the provider._

The weak spot is between the last two arrows. If the worker dies after
`accepted` and before `set sent_at`, the row still looks unsent, and the next
read sends the email again. That is the rare duplicate that the doc accepts
under its non-goals.

**Step 3 — Check the numbers before review.** In a bad hour, 3 orders a second
times 2 seconds is 6 calls in flight, by
[Little's law](../../system-design/reliability/backpressure.md#queue-time-not-queue-length),
so 10 is enough. If the provider is down for 30 minutes, 3 × 1,800 = 5,400 rows
wait. Afterwards the worker sends 20 a second while 3 new ones arrive, so the
backlog shrinks by 17 a second. It clears in about 318 seconds, a little over 5
minutes. This assumes the provider is back to normal speed, where 10 calls of
0.2 seconds allow 50 a second. A row can also wait up to one more minute for its
next try, so allow about 6 minutes after the provider returns.

**Step 4 — Run the review.** Comments close on Thursday.

| Comment                                            | Change to the doc                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Platform: the table grows forever. Blocking.       | Delete sent rows after 7 days.                                                        |
| Support: customers will ask where a late email is. | Show "email pending" on the support order page.                                       |
| Platform: we would rather you used our queue.      | Asked "can you live with the outbox?", they agree. It may publish to the queue later. |

Priya approves with "yes, if the cleanup job ships in the first release".

**Step 5 — Record the decision.** The doc will age, so the lasting part goes
into a short record next to the code.

```text
ADR 12: Send order email from an outbox

Status: accepted

Context: checkout failed when the email provider failed. A
crash between saving an order and publishing a message would
lose it.

Decision: we will write an outbox row in the order
transaction and send from a worker.

Consequences: checkout no longer depends on the provider.
Email can be late or, rarely, doubled. We run one more worker
and a cleanup job.
```

**The result.** About a page and a few days of waiting caught a cleanup job and
a support problem before production. Review cannot show how the provider behaves
in a real outage, so the 1% rollout and the alert have to do that.

## In an interview

**Bring it up when** you are asked how you lead a technical change, how you
handle disagreement, or how your team shares knowledge.

**Say it in one breath:** "I match the process to how hard the decision is to
undo. For a costly one, I write a short doc with non-goals and real
alternatives. Affected teams comment by a date, and one named person decides.
The outcome goes into a decision record."

**Then show judgment.** Name a case where you skipped the doc, and what the
waiting cost in a case where you wrote one.

**Expect these follow-ups:**

- A senior engineer blocks your design. What do you do? (Ask what they cannot
  live with, test the claim, then use the named decider or escalate.)
- When would you not write a design doc? (An obvious solution, a choice that is
  cheap to undo, or a doubt that a prototype answers faster.)

## Self-check

<details>
<summary>What makes something a non-goal rather than a negated goal?</summary>

A non-goal could reasonably have been a goal, and you chose to leave it out. "No
data loss" is a goal written with "no". "Support for the old mobile app" as a
non-goal is a real choice that limits the work.

</details>

<details>
<summary>A decision is reversible but affects five teams. Is it a two-way door that one person can take alone?</summary>

It can be undone, so it does not need the slowest process. Five teams still know
constraints that the author does not, and undoing it needs their work too. Write
a short doc, set a date, and name a decider.

</details>

<details>
<summary>Your team replaces the queue chosen in ADR 7. What do you do with ADR 7?</summary>

Keep it, mark it superseded, and link the new record. The new record's context
says what changed. Editing ADR 7 would erase why the old choice made sense.

</details>

## Related

- [Estimation](./estimation.md) — the ranges a design doc promises, and why a
  single number misleads.
- [Code Review](./code-review.md) — the check after the code is written, which
  design review does not replace.
- [Postmortems](./postmortems.md) — writing down what happened after something
  breaks, often the context of the next decision.
- [Feature Flags](../delivery/feature-flags.md) — how to turn some one-way doors
  into two-way doors.

## Sources

[^google]:
    Ubl, Malte. "Design Docs at Google." Industrial Empathy, 2020.
    <https://www.industrialempathy.com/posts/design-docs-at-google/>

[^squarespace]:
    Reilly, Tanya. "The Power of 'Yes, if': Iterating on our RFC Process."
    Squarespace Engineering Blog, 2019.
    <https://engineering.squarespace.com/blog/2019/the-power-of-yes-if>

[^uber]:
    Orosz, Gergely. "Scaling Engineering Teams via RFCs: Writing Things Down."
    The Pragmatic Engineer, 2018.
    <https://blog.pragmaticengineer.com/scaling-engineering-teams-via-writing-things-down-rfcs/>

[^hashicorp]:
    HashiCorp. "Writing." Well-Architected Framework. Accessed December 2026.
    <https://developer.hashicorp.com/well-architected-framework/define-and-automate-processes/build-culture/create-high-performing-teams/writing>

[^spotify]:
    Blake, Josef. "When Should I Write an Architecture Decision Record." Spotify
    Engineering, 2020.
    <https://engineering.atspotify.com/2020/04/when-should-i-write-an-architecture-decision-record>

[^nygard]:
    Nygard, Michael. "Documenting Architecture Decisions." Cognitect, 2011.
    <https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions>

[^bezos15]:
    Bezos, Jeffrey P. Letter to shareholders for 2015. Amazon.com, Exhibit 99.1,
    US Securities and Exchange Commission, 2016.
    <https://www.sec.gov/Archives/edgar/data/1018724/000119312516530910/d168744dex991.htm>

[^bezos16]:
    Bezos, Jeffrey P. "2016 Letter to Shareholders." Amazon, 2017.
    <https://www.aboutamazon.com/news/company-news/2016-letter-to-shareholders>

[^rust]:
    Rust project. "Rust RFCs." Repository README. Accessed December 2026.
    <https://github.com/rust-lang/rfcs>

[^rfc7282]:
    Resnick, P. "On Consensus and Humming in the IETF." RFC 7282, IETF, 2014.
    <https://www.rfc-editor.org/rfc/rfc7282>

[^consent]:
    Sociocracy 3.0. "Consent Decision-Making." A Practical Guide to Sociocracy
    3.0. Accessed December 2026.
    <https://patterns.sociocracy30.org/consent-decision-making.html>

[^ahmeti]:
    Ahmeti, Linder, Groner, Wohlrab. "Architecture Decision Records in Practice:
    An Action Research Study." ECSA 2024, authors' copy.
    <https://rebekkaa.github.io/files/2024_ECSA.pdf>

[^buchgeher]:
    Buchgeher, Schöberl, Geist, Dorninger, Haindl, Weinreich. "Using
    Architecture Decision Records in Open Source Projects: An MSR Study on
    GitHub." IEEE Access 11, 2023. <https://doi.org/10.1109/ACCESS.2023.3287654>

[^falessi]:
    Falessi, Ali Babar, Cantone, Kruchten. "Applying Empirical Software
    Engineering to Software Architecture: Challenges and Lessons Learned."
    Empirical Software Engineering 15(3), 2010.
    <https://arxiv.org/abs/1701.06000>

[^nogueira]:
    Nogueira, Silva, Conte. "One Size Fits All? An Empirical Comparison of ADR
    Templates regarding Comprehension, Usability, and Ease of Adoption."
    EASE 2026. <https://arxiv.org/abs/2604.27333>
