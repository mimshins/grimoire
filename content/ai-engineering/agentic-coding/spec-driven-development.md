---
title: Spec-Driven Development
summary:
  Writing down what you want before a coding agent builds it, so a wrong
  assumption is caught in a page of text and not in the code.
type: concept
status: reviewed
tags: [agentic-coding, agents]
last-verified: 2026-12-30
aliases: [SDD]
terms:
  Plan mode: "#plan-before-code"
  Vibe coding: "#where-vibe-coding-fits"
  Acceptance criteria: "#what-a-useful-spec-holds"
  Living spec: "#keeping-a-spec-true"
requires:
  - ./coding-agents.md
---

# Spec-Driven Development

## TL;DR

- A coding agent fills every gap in your request with a guess, and it often does
  so without telling you. A _spec_ is a written statement of what you want,
  agreed before the code.
- A useful spec holds the goal, the constraints, what is out of scope, examples,
  and a way to check that the work is done.
- The order is explore, plan, code. _Plan mode_ lets the agent read but holds
  back its edits until you approve a plan.
- Size the process to the task. A throwaway prototype needs no spec, and a
  change that is hard to undo does.
- A spec goes stale like any document. Decide what you will keep, and put
  behavior that must stay true into tests.

## Why it matters

You ask a [coding agent](./coding-agents.md) to "let users delete their
account". Does that erase their data at once, or hide the account for 30 days so
they can return? What happens to invoices that the law may require you to keep?
The request does not say, so the agent picks an answer and builds on it.

You might hope the pick shows up as hesitation. A 2026 study gave Claude Sonnet
4.5, GPT-4.1-mini and Qwen3 programming tasks that were made vague, incomplete,
or contradictory. The models often settled on one wrong reading across attempts,
with no sign of doubt. On one benchmark, such cases were 10% to 16% of the
original tasks. On the altered tasks they were 23% to 55%, depending on the
model and the change[^richter].

So the wrong guess looks like finished work. The cost of finding it then depends
on what was built on top. In a sentence of text, you edit the sentence. In six
merged changes, you redo code, tests, and review.

Do not quote a fixed multiplier for this. A 2016 study looked at 171 software
projects run from 2006 to 2014. Fixing an issue in a later phase did not take
consistently or substantially more effort than fixing it soon after it
appeared[^menzies]. Those were human teams, all following one disciplined team
process, so yours may differ. What you can count in your own task is how much
work rests on the guess.

## How it works

_Spec-driven development_ (SDD) means that a written spec comes before the code
and guides the agent. The term is used loosely. Birgitta Böckeler of
Thoughtworks separates three levels[^bockeler]:

| Level          | What happens to the spec                                 |
| -------------- | -------------------------------------------------------- |
| Spec-first     | It is written first and used for the task at hand        |
| Spec-anchored  | It is kept and used when the feature changes later       |
| Spec-as-source | People edit only the spec, and code is generated from it |

One question separates them. If the wait before erasing changes from 30 days to
14, what do you edit? At the first level you edit the code, and nobody opens the
old spec. At the second you edit the spec and the code. At the third you edit
only the spec. Most of this entry is about the first level, because it needs no
new tool.

```mermaid
flowchart TD
    accTitle: From request to checked code
    accDescr: The agent explores the code, a spec and a plan are reviewed, and tasks are built and checked one at a time. A surprise sends the work back to the spec.
    E["Explore the code"] --> S["Write the spec"]
    S --> P["Plan the change"]
    P --> T["Split into tasks"]
    T --> B["Build one task"]
    B --> C{"Check passes?"}
    C -->|"yes, next task"| B
    C -->|"no, fix it"| B
    C -->|"surprise"| S
```

_Figure: A surprise during building goes back to the spec, so the text and the
code do not part ways._

Two of the arrows are easy to confuse. The erase job runs after 29 days, and its
test fails. The spec already has the answer, so the agent fixes the code. Then
it finds that each invoice stores the user's name. The spec says to erase the
user's data and also to keep invoices, so it does not settle this case. That is
a surprise, and a person has to decide it.

### What a useful spec holds

A spec answers the questions the agent would otherwise answer alone. OpenAI's
Codex guide suggests four parts for a prompt: goal, context, constraints, and
"done when"[^codex]. For a feature of some size, add what is out of scope and a
few examples.

| Part         | Question it answers              | Example                                        |
| ------------ | -------------------------------- | ---------------------------------------------- |
| Goal         | What changes for whom, and why?  | A user can close their account without support |
| Context      | Where should the agent look?     | The billing module and its invoice table       |
| Constraints  | What must stay true?             | Invoices are kept, and no new dependency       |
| Out of scope | What must the agent leave alone? | Data export and team accounts                  |
| Examples     | What happens in a concrete case? | A user with an unpaid invoice is refused       |
| Done when    | How does anyone know it works?   | The listed tests pass                          |

The last row holds the _acceptance criteria_: conditions that the finished work
must meet. Each one should be something a test or a person can observe.
"Deletion is fast" lets two readers build two different things. "The request
returns within 2 seconds for an account with 10,000 records" does not.

Spend the words on what the agent cannot find in the code. Coding conventions
and build commands belong in
[repository instructions](./repository-instructions.md), where every session
reads them.

You do not have to write it all yourself. Both Anthropic and OpenAI suggest
asking the agent to interview you until the open points are
settled[^claude][^codex]. Anthropic then advises building from the written file
in a fresh session. The build starts with a clean
[context](../agents/context-engineering.md) and a written definition of
done[^claude].

### Plan before code

The spec says what. A _plan_ says how: which files change, in what order, and
how each step is checked. Writing it well needs knowledge of the code, so the
agent first explores, then plans, and only then edits.

_Plan mode_ is a setting that enforces this order. In Gemini CLI, which Google
keeps for business and paid API accounts as of December 2026, it is a read-only
mode. The agent researches the project, asks you questions, writes a plan file,
and waits for approval[^gemini]. In Codex it lets the agent gather context and
ask clarifying questions before it implements, as of December 2026[^codex].
Check which commands your tool can still run in that mode.

Read the plan for surprises. A plan that edits a file you did not expect, or
adds a table you never mentioned, shows a guess while it is still cheap.

### Tasks an agent can finish and prove

A large request fails in ways that are hard to locate, because one wrong step is
buried under twenty later ones. So split the plan into tasks. A good task:

1. Changes one behavior that you can name in a sentence.
2. Has its own check, such as a test or a command with an expected output.
3. States which earlier tasks it needs.
4. Fits in one session, so the agent does not lose the thread.

"Add the `deleted_at` column" with a migration test is such a task. "Build the
backend" is not, because nothing tells you when it is complete.

The check is what turns "done" from a claim into evidence. Anthropic advises
asking for the command that was run and its output[^claude].
[Verification Loops](./verification-loops.md) covers how an agent uses such a
check to correct itself.

### Spec tools

Tools turn this order into commands and files. As of December 2026, three widely
used ones[^agarwal] work like this:

| Tool            | Flow                                                | What it writes                                       |
| --------------- | --------------------------------------------------- | ---------------------------------------------------- |
| GitHub Spec Kit | Specify, plan, tasks, implement, converge[^speckit] | A spec, a plan and a task list per feature[^persist] |
| Kiro (AWS)      | Requirements, design, tasks, or design first[^kiro] | `requirements.md`, `design.md`, `tasks.md`[^kiro]    |
| OpenSpec        | Propose a change, build it, archive it[^openspec]   | A current spec plus a folder per change[^openspec]   |

Spec Kit works with many coding agents. You set project principles up front, in
a file it calls a _constitution_. Its last step, converge, compares the code
with the spec, plan, and task list, and adds any gap as new tasks[^speckit].

Kiro writes requirements in a fixed sentence pattern: "WHEN [condition/event]
THE SYSTEM SHALL [expected behavior]"[^kiro-feature]. It asks for approval
between phases, and a quick variant skips those gates[^kiro-feature].

OpenSpec keeps one spec of how the system behaves now. A change lists what it
adds, modifies, and removes, and archiving merges that list into the main
spec[^openspec]. The project says this design suits changes to existing
code[^openspec].

### Keeping a spec true

Code and spec part ways in two directions. A 2026 study of SDD users names them.
In _implementation drift_ the agent builds something the spec does not say. In
_spec decay_ a later change leaves the spec behind[^agarwal].

Months later, the account spec says 30 days and the code erases after 14.
Perhaps the agent built it wrong, or perhaps the team shortened the period and
forgot the text. A check can show that the two disagree. It cannot say which one
is wrong, so a person decides[^agarwal]. If it is the code, that is urgent,
because users lose data that they expected to get back.

First choose what survives the task. Spec Kit's documentation describes four
models and picks none as the default[^persist]:

| Model             | After delivery                                     | Main risk                         |
| ----------------- | -------------------------------------------------- | --------------------------------- |
| Flow-back         | Spec, plan, tasks and code may inform each other   | Silent drift                      |
| Flow-forward      | Old specs stay frozen, and a change gets a new one | Facts scattered over many folders |
| Living spec       | The spec is edited first, then the plan and tasks  | Lost reasons behind past choices  |
| Constitution-only | Feature specs are retired                          | Lost requirements                 |

A _living spec_ is the one you keep current, as the description of intended
behavior today. It is worth the upkeep when the feature will change again and a
wrong change does real harm, as with account deletion. For a feature that you
will not touch again, let the spec go and keep the tests. Three habits help a
living spec survive:

- Change the spec in the same pull request as the code, so a reviewer sees both.
- Keep file and class names out of the durable part, because
  [refactoring](../../software-engineering/code-design/refactoring.md) changes
  them while the behavior stays[^agarwal].
- Turn each acceptance criterion into a test. A failing test is noticed, and a
  stale paragraph is not.

### Where vibe coding fits

Andrej Karpathy named _vibe coding_ in February 2025. He described accepting
every change without reading the diffs, and pasting error messages back without
comment. He also set the limit: "It's not too bad for throwaway weekend
projects"[^karpathy].

That is a reasonable way to learn what you want. A prototype you will delete can
answer "is this screen useful?" faster than a spec can. The trouble starts when
the prototype stays and nobody understands its code. Before you keep it, write
down what it should do and [review it](./reviewing-agent-code.md) as you would
any change.

Between those two poles, match the effort to the risk. This table is a rule of
thumb, not a measured result:

| Task                                           | Enough                           |
| ---------------------------------------------- | -------------------------------- |
| Rename, typo, one-line fix                     | A clear prompt                   |
| Bug with a known way to reproduce it           | The symptom and a failing test   |
| Feature across several files                   | A short spec and a reviewed plan |
| Data migration, money, permissions, public API | A reviewed spec with edge cases  |
| Prototype you will delete                      | Vibe coding                      |

## Trade-offs

A spec moves your effort to the start, and you pay even when the agent would
have guessed right. In the worked example, four tasks rest on one guess, so
redoing them costs 4 × 30 = 120 minutes. Give the spec that settles the question
40 minutes of writing and review. It pays off when the guess would be wrong more
than one time in three.

**Review load.** You now review a spec, a plan, and the code. Böckeler found
that Spec Kit produced many long, repetitive files, and wrote that she would
rather review code. When she asked Kiro to fix a small bug, it produced 4 user
stories with 16 acceptance criteria[^bockeler]. She used the tools in
September 2025. Since then, both have documented a separate flow for
bugs[^kiro][^speckit]. The load can also go unpaid. In a 2026 study, most tool
users read their specs only in part or left the review to other
agents[^agarwal].

**False control.** A written instruction is not an enforced one. In her trial
the agent took its own notes on existing classes for a new specification, and
created duplicates of them[^bockeler].

**Stale documents.** Each kept spec is one more thing to maintain. In a sample
of 266 active public repositories, 81.5% of spec files had only one recorded
commit[^agarwal]. Some tools add a new file for each change, and renamed files
lose history, so this does not prove they are all stale.

**Waterfall again?** _Waterfall_ means finishing the whole design before any
code. A spec for one feature, revised as you learn, is a short loop. A large
spec written months ahead is the old problem with a faster typist. Böckeler
doubts that much up-front design is wise, and favors small iterative
steps[^bockeler].

### What the evidence says

The clearest results are about missing information, not about SDD as a process.

- Models can commit to a wrong reading without any sign[^richter]. These were
  single programming tasks, not work in a large repository.
- Asking helps. In the Ambig-SWE study, agents got repository issues with
  details removed and a simulated user to question. Interaction raised
  performance by up to 74% over working alone[^ambig].
- Agents may not ask unless told. The models in that study, such as Claude
  Sonnet 4 and Qwen3 Coder, did not ask without a prompt to do so[^ambig].
- Practitioners report more reliable agents, and more planning work[^agarwal].
  The study used 21 interviews, Reddit posts, and repositories. These are
  self-reports, and users could not separate the gain from better models.
- One team, in a Reddit post quoted there, compared SDD with direct prompting.
  SDD typically used two to three times the tokens and took about twice as long.
  The team could not prove that it improved the code[^agarwal].

Measurements of outcomes are few, and they point in different directions:

- **Pull requests.** A 2026 study compared each developer's pull requests with
  and without a spec, across 88,052 pull requests in 119 open-source projects.
  Specs did not come with fewer defects or less rework. In the raw data they
  came with more defects. The author's explanation is that developers write
  specs for their hardest work. It was not an experiment, and 97.5% of the
  "specs" were references to issues or tickets[^hill].
- **A narrow experiment.** Google researchers had an agent write down what a
  piece of code must guarantee before it wrote tests. With Gemini 3 Flash and
  five attempts, it caught 63% of 90 past bugs, against 53% without that step.
  It used 38% more tokens, and no person reviewed the spec[^tufano].

A search in December 2026 found no peer-reviewed, controlled comparison of the
whole process, with a person reviewing the spec, against plain prompting. One
software services firm published its own benchmark of 50 Python tickets. With
four spec tools, 40 to 42 tickets were accepted, against 36 with the ticket as
the prompt. The firm's stated noise band is 5 tickets, so only one tool was
ahead by more than that[^uvik]. Treat "specs improve quality" as plausible and
unproven, and
[measure it on your own work](../evaluation-and-safety/agent-evaluation.md).

## Worked example

**The situation.** A team adds account deletion to a subscription web app. An
agent will build it in six tasks. The unclear word is "delete": the team means
hide for 30 days, then erase. All names and numbers are givens of the exercise.

**Step 1 — Size the process.** Deletion destroys data and touches billing, so it
gets a spec and a reviewed plan.

**Step 2 — Write the spec.** The agent interviews the developer and drafts this:

```markdown
## Goal

A user can close their account without contacting support.

## Constraints

- Closing hides the account. Data is erased after 30 days.
- Invoices are never erased.

## Out of scope

Data export. Team accounts.

## Examples

- A user with an unpaid invoice is refused and told why.
- A user who signs in on day 29 gets the account back.

## Done when

The tests for both examples pass, and an erase test with a fixed clock passes.
```

The first constraint is the decision that the request left open.

**Step 3 — Explore and plan.** In plan mode the agent finds that four places
read user rows: sign-in, billing, email, and admin search. Sign-in must now
offer the restore, and the other three must skip closed accounts. That is
visible in a plan and easy to miss in a prompt.

**Step 4 — Split and prove.** The plan becomes six tasks, each with one test.
They are the column, the close action, the restore, the erase job, the sign-in
change, and the email filter. The billing and admin reads join the email filter.

**Step 5 — Price the guess.** Suppose the spec had not settled "delete", and the
agent chose to erase at once. Say a spec edit costs 5 minutes, a plan revision
15, and each affected task 30 minutes to redo and review. Four of the six tasks
rest on the choice.

```figure
name: rework-cost
alt:
  Eight rows for a spec, a plan, and six tasks. Choosing when a wrong assumption
  is found marks the rows that must be changed and totals the minutes.
tasks: 4
guide:
  - "**The three buttons** choose when the wrong assumption is found."
  - "**The dropdown** sets how many of the six tasks rest on that assumption."
  - "**A solid bright row** costs time now: an edit, a revision, or a redo."
  - "**A dashed row** does not exist yet, so it costs nothing."
  - "**A faint solid row** is a task that does not use the guess, so it is kept."
  - "**The bar** shows the total against the worst case of six affected tasks."
  - "The minutes are invented for this exercise. They are not measurements."
  - "Try “after the code”, then change the dropdown from 1 to 6. Watch the price
    follow the work built on the guess."
```

_Figure: A late discovery is expensive in proportion to the work that rests on
the wrong guess._

With these givens the bill is 5 minutes at the spec and 20 at the plan. After
the code it is 5 + 15 + 4 × 30 = 140 minutes, which is 28 times the first. With
one affected task it would be 50 minutes, so the multiplier belongs to the case
at hand.

**Step 6 — Keep it true.** The team keeps the behavior section as a living spec
and drops the task list. A month later the grace period becomes 14 days. One
pull request changes the constraint and the day-29 example in the spec, the
constant, and the tests.

**What this did not solve.** A spec cannot settle a question nobody thought of,
and passing tests do not show that 30 days is the right policy. The result is
that the costliest choice was made in one line of text, before any code.

## In an interview

Bring it up when asked how you work with coding agents, or how you keep their
output correct. A short answer is:

> An agent guesses whatever the request leaves open, often without saying so. So
> for risky or large changes I agree a short spec and a plan first, then build
> in small tasks with their own checks. For a throwaway prototype I skip all
> that.

Follow-ups to expect:

- **Is this not waterfall?** It is if the spec is large, early, and frozen. Keep
  it per feature and revise it when the code teaches you something.
- **How do you stop the spec from rotting?** Choose what to keep, change it with
  the code, and turn behavior into tests.
- **Does it make teams faster?** The evidence is thin and much of it is
  self-reported, so say what you would measure: rework, review time, and escaped
  defects.

## Self-check

<details>
<summary>Why is a silent wrong assumption worse than a failed attempt?</summary>

It produces coherent code that looks finished, so it is found late, after other
work rests on it. Repeating the request may give the same wrong reading.

</details>

<details>
<summary>What does a spec need that "add a search box" lacks?</summary>

Constraints, what is out of scope, examples of results, and a check that shows
the work is done.

</details>

<details>
<summary>A test and a spec disagree. Which one do you fix?</summary>

Decide what behavior is intended first. The disagreement alone does not say
which side is wrong.

</details>

## Related

- [How Coding Agents Work](./coding-agents.md) — how the agent explores and
  edits the code that the plan describes.
- [Repository Instructions](./repository-instructions.md) — the standing rules
  that a spec should not repeat.
- [Verification Loops](./verification-loops.md) — how "done when" becomes a
  check the agent runs.
- [Parallel Coding Agents](./parallel-coding-agents.md) — where independent
  tasks can run at the same time.
- [Reviewing Agent-Written Code](./reviewing-agent-code.md) — the check that
  remains after the tests.

## Sources

[^richter]:
    Cedric Richter and Mike Papadakis. "Underspecification does not imply
    Incoherence: The Risks of Semantic Collapse in Coding Models." arXiv, 2026.
    <https://arxiv.org/abs/2607.01953>

[^menzies]:
    Tim Menzies, William Nichols, Forrest Shull and Lucas Layman. "Are Delayed
    Issues Harder to Resolve? Revisiting Cost-to-Fix of Defects throughout the
    Lifecycle." arXiv, 2016. <https://arxiv.org/abs/1609.04886>

[^bockeler]:
    Birgitta Böckeler. "Understanding Spec-Driven-Development: Kiro, spec-kit,
    and Tessl." martinfowler.com, 2025.
    <https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html>

[^codex]:
    OpenAI. "Best practices." Codex documentation. Accessed December 2026.
    <https://learn.chatgpt.com/guides/best-practices>

[^claude]:
    Anthropic. "Best practices for Claude Code." Claude Code documentation.
    Accessed December 2026. <https://code.claude.com/docs/en/best-practices>

[^gemini]:
    Google. "Plan Mode." Gemini CLI documentation. Accessed December 2026.
    <https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/plan-mode.md>
    Who can use the tool is in the project README,
    <https://github.com/google-gemini/gemini-cli>

[^speckit]:
    GitHub. "Agentic SDD." Spec Kit documentation. Accessed December 2026.
    <https://github.com/github/spec-kit/blob/main/docs/reference/agentic-sdd.md>

[^persist]:
    GitHub. "How to persist specifications after delivery." Spec Kit
    documentation. Accessed December 2026.
    <https://github.com/github/spec-kit/blob/main/docs/how-to/persisting-specs.md>

[^kiro]: Kiro. "Specs." Kiro documentation, 2026. <https://kiro.dev/docs/specs/>

[^kiro-feature]:
    Kiro. "Feature Specs." Kiro documentation, 2026.
    <https://kiro.dev/docs/specs/feature-specs/>

[^openspec]:
    Fission AI. "Concepts." OpenSpec documentation. Accessed December 2026.
    <https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md>

[^agarwal]:
    Shyam Agarwal et al. "Spec-Driven Development as Prescribed and as
    Practiced." arXiv, 2026. <https://arxiv.org/abs/2608.25202>

[^ambig]:
    Sanidhya Vijayvargiya et al. "Ambig-SWE: Interactive Agents to Overcome
    Underspecificity in Software Engineering." ICLR, 2026.
    <https://arxiv.org/abs/2502.13069>

[^karpathy]:
    Andrej Karpathy. Post on X, 2 February 2025.
    <https://x.com/karpathy/status/1886192184808149383>

[^hill]:
    Brenn Hill. "Specification Artifacts in Open-Source Pull Request Workflows
    Do Not Reduce Defects: An Empirical Test of Spec-Driven Development Claims."
    ESEM, LIPIcs, 2026.
    <https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.ESEM.2026.84>

[^uvik]:
    Uvik Software. "Spec-Driven Development Benchmark 2026: Spec Kit vs Kiro vs
    BMAD vs OpenSpec vs No Spec on 50 Production Python Tickets." Company blog,
    run October 2026, last updated December 2026. Accessed December 2026.
    <https://uvik.net/blog/spec-driven-development-benchmark/>

[^tufano]:
    Michele Tufano et al. "Grounding AI Agents in Contracts: An Empirical
    Evaluation of Spec-Driven Test Generation." SpecOps workshop, 2026.
    <https://arxiv.org/abs/2608.17177>
