---
title: Reviewing Agent-Written Code
summary:
  How to review code that an agent wrote, which looks finished and passes its
  own tests, without trusting it too much or reading every line with equal care.
type: concept
status: reviewed
tags: [agentic-coding, agents, llm]
last-verified: 2026-12-30
aliases: [AI code review]
terms:
  Package hallucination: "#invented-dependencies"
  Slopsquatting: "#invented-dependencies"
requires:
  - ./verification-loops.md
---

# Reviewing Agent-Written Code

## TL;DR

- Code from an agent usually looks finished. So a reviewer has to look for wrong
  intent, weakened tests, new dependencies, lost checks and copies.
- Passing tests are weak evidence. In one METR study, maintainers would not have
  merged about half of the agent changes that passed the tests.
- A **package hallucination** is an invented dependency name. An attacker can
  register it, so "the package exists" proves nothing.
- Automated reviewers find real defects and miss many. Treat one as an extra
  reader, never as the approval.
- Keep changes small and match the depth of review to the risk. A person stays
  accountable for what is merged.

## Why it matters

A [coding agent](./coding-agents.md) can write a change faster than you can read
it, so review is where a team learns whether it is right.

A colleague's pull request comes with signals that you use without thinking. You
know what they were asked to do, what they tend to get wrong, and that they will
answer questions next week. An agent's change carries few of these. Its code is
tidy, its description is confident, and neither tells you how much care went in.

The agent may also have checked its work only against the tests in the
repository. Where those are thin, [the checks pass](./verification-loops.md) and
the behavior is still wrong. A shop's ticket says "support discount codes at
checkout". The agent adds 7% tax first and then takes off the discount, so a 100
item with a 10 code costs 97.00. The shop wanted the discount first, which gives
96.30. No test combines the two, so everything is green.

## How it works

### What differs from a colleague's change

| Trait            | What you see in the diff                               | Why it happens                                           |
| ---------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| Plausible, wrong | Clean code that solves a slightly different problem    | The task was short, so the agent filled the gaps         |
| Too much         | Extra options, defensive branches, rewritten neighbors | Writing more costs the agent almost nothing              |
| Duplicated       | A new helper beside one that already does the job      | The agent did not read the file that holds the first one |
| Missing context  | A team rule or an old incident is ignored              | It was never written where the agent could read it       |
| Invented         | A package, method or setting that does not exist       | The model writes what is likely, which may not be true   |

The last column is explanation, which no study here tested, and the last row is
a form of [hallucination](../model-foundations/hallucination.md). The 97.00
belongs to the first row. Nothing in the diff looks odd, and only the shop's
intent shows the fault. An invented method is easier to find, because it fails
as soon as something runs it.

The best direct evidence on "passes but is not wanted" comes from METR, a
research group that tests AI systems. Four maintainers of three open-source
Python projects reviewed 296 changes written by agents, most of which had passed
[a benchmark's tests](../evaluation-and-safety/agent-evaluation.md#coding-benchmarks).
About half of the passing ones would not have been merged, even after allowing
for reviewer disagreement. Some had wrong core behavior or broke other code.
Others ignored project conventions or had other quality problems[^metr]. The
agents, from mid-2024 to late 2025, got one attempt with no feedback. So METR
does not call this a limit of what agents can do[^metr].

### How much gets merged

The AIDev study collected 456,535 pull requests that five agents opened on
GitHub up to mid-2025. In repositories with more than 500 stars, 76.8% of human
pull requests were accepted. For the agents, the share ran from 38.2% to
65.3%[^aidev].

Read that gap with care. It compares pull requests from different tasks, people
and projects, so it does not isolate the quality of the code. A merge is also an
imperfect measure, because it records what a reviewer let through, including
mistakes. These two points are reasoning, and they apply to any merge-rate
study.

### Security and defects

The evidence says that generated code is often insecure. It does not settle
whether it is worse than human code.

- **Raw model output can be unsafe.** In 2021, Pearce and colleagues gave GitHub
  Copilot 89 security-sensitive situations. About 40% of the 1,689 programs it
  produced were vulnerable[^pearce]. The situations were chosen to test
  security, so this is not the rate for ordinary work.
- **A vendor still finds many flaws.** Veracode, which sells security scanners,
  tested 18 models on tasks built around four kinds of flaw. In October 2026,
  the average model passed 62% of them with no security guidance in the prompt.
  [SQL injection](../../system-design/security/injection-attacks.md#sql-injection)
  passed 83.7% of the time, and log injection, where user text forges log lines,
  only 12.6%[^veracode].
- **One repository study finds fewer alerts in AI code.** Mao and colleagues
  compared code that developers had marked as AI-written, mostly by ChatGPT,
  with older human code from the same repositories. A static scanner raised
  10.04 alerts per thousand lines on the AI code and 13.56 on the human code.
  High-risk alerts were about equal, and results differed between
  languages[^mao].
- **Another finds more warnings.** He and colleagues compared 806 projects that
  adopted Cursor, a coding tool with an agent, with similar projects that did
  not. Static-analysis warnings rose by 30% after adoption and stayed up. These
  count reliability and maintainability issues as well as security[^he].

A benchmark tests raw model output, while a repository holds what survived
editing and review. So none of these numbers is "the defect rate of agent code".
Give agent code at least the security review you give a stranger's.

### Duplication

The sources disagree here too, and one of them has a product to sell.

GitClear, which sells code analytics, reports on 623 million changes from 2023
to 2026. Repeated blocks of five or more lines rose 81%. Moved lines, its sign
of refactoring, fell from 13% of changed lines to 3.8%[^gitclear]. This is a
trend over years in which AI use grew. It does not compare AI lines with human
lines.

Mao and colleagues did compare them, and found the opposite. Duplicated lines
were 14.29% in AI-assisted files and 27.57% in human ones, mostly because human
code repeated more across files. Each AI file was matched with up to two human
files, which raises the chance of a repeat. With one match, the human figure was
21.7%, so the gap shrank but stayed[^mao]. In the Cursor study, the share of
duplicated lines did not change significantly[^he].

All three can be true, because they measure different things. Run a
duplicate-code detector on your own changes and see.

### Invented dependencies

The agent on the discount ticket imports `promo-parse-kit`, a name that it made
up. This is **package hallucination**: a model sometimes writes an import or an
install command for a package that does not exist. Today the install fails, and
somebody notices. Next month it may succeed, because an attacker can collect
such names, publish malicious packages under them, and wait for someone to
install one. The attack is called **slopsquatting**[^churilov].

Spracklen and colleagues generated 576,000 Python and JavaScript samples with 16
models. Invented names made up at least 5.2% of package references for
commercial models and 21.7% for open-source ones. They found 205,474 different
invented names[^spracklen].

The names also repeat, which is what makes the attack practical. When the
researchers reran a prompt that had produced one, 43% of names came back in all
ten reruns, while 39% never came back[^spracklen].

Newer models are still not clean. A preprint from November 2026 repeated the
method on five models in April 2026. It measured 3.6% to 5.0% of package
references, and 104 names that all five models invented. About 1% of invented
names were registered within six months. At least 23 suggested names had earlier
hosted malware that the registries removed[^churilov].

A second preprint, from December 2026, sent the same Python prompts to 25
releases from six model families. A newer release had a lower rate than the one
it replaced in 54 of 105 comparisons, and a higher rate in 47. So an upgrade is
not a fix. The prompts were chosen to trigger invented names, so do not read its
rates as everyday ones. It also found 241 names that were registered on PyPI,
Python's package registry, after the release of a model that invented them. The
authors found no malicious code in them[^yang].

So checking that a name exists is not a defense, because the attacker's package
exists[^spracklen]. Attack it at several points:

- Let the agent add a dependency only when it gives a reason and a person
  approves.
- For a new name, look at who publishes it, how old it is, and whether the
  project's own documentation names it.
- [Build from a lock file](../../system-design/security/software-supply-chain.md#pinning-and-updating),
  and let installs reach only an approved internal registry. The lock file fixes
  what the build gets. The registry also stops an install command that the agent
  runs itself.
- At the model level, Spracklen's team lowered the rate in two open-weight
  models with retrieval and with fine-tuning. Fine-tuning also lowered code
  quality[^spracklen].

### What to read first

A diff usually lists files by path, which is a poor order for judging it. Read
by risk instead:

1. **Intent.** Read the task or [spec](./spec-driven-development.md), then ask
   whether the change does that and nothing else.
2. **Changed tests.** A removed assertion or a new skip may mean the agent
   [gamed the check](./verification-loops.md#when-the-agent-games-the-check).
3. **New dependencies**, for the reason above.
4. **Permissions.** Look for changed access rules, secrets, and configuration of
   the build pipeline. A check must still happen
   [where it is enforced](../../system-design/networking-and-security/authentication-and-authorization.md#where-to-enforce).
5. **[Error handling](../../software-engineering/code-design/error-handling.md#swallowed-errors).**
   A broad `catch` that returns a default turns a failure into wrong data.
6. **Deletions.** Ask why each removed check or branch existed.
7. **The rest**, including copies of code that already exists.

The figure plants these kinds of problem in one small change. Which step finds
which problem is a given of the exercise. So read it as a map of where each step
looks.

```figure
name: planted-review
alt:
  An agent's change with seven planted problems and ten review steps to switch
  on. With only the tests run, the tests are green and no problem is found. Each
  further step finds one or two of the problems.
guide:
  - "**The buttons** are review steps. An underlined one is switched on."
  - "**Each box** holds lines from one change. `+` marks an added line and `-`
    a removed one."
  - "**[found]** names the switched-on steps that find the problem."
  - "What each step finds is chosen for this exercise. A real scanner or AI
    reviewer may miss these, or find more."
  - "Switch on the three automated steps first, and watch how many problems
    stay. Then add the reading steps one at a time."
```

_Figure: Green tests say nothing about a problem that no test asks about._

With only the tests on, the figure finds 0 of 7 problems. The sixth box shows
one reason. In this change a test did ask for 96.3, and the agent replaced
`toBeCloseTo(96.3)` with `toBeDefined()`. So any total passes, including the
wrong one in the third box. The scanner and the AI reviewer raise the count to
2, the joined SQL and the swallowed error. The other five stay until somebody
takes the reading steps.

### Automated reviewers

An _AI reviewer_ is a model that reads a diff and posts comments on it. It can
look at every change, so ask how much it finds and how much of it is useful.

On finding, a 2026 benchmark called SecPRBench replayed 265 real changes that
had introduced a vulnerability into large C, C++ and Rust projects. Eight
current models found between 32.5% and 78.1% of the introduced flaws. Together
they found 91.3%. Their reports also shrank little on the repaired version of
each change: by 31% at most, and one model reported more[^secpr].
[A model did the grading](../evaluation-and-safety/llm-as-judge.md), and the
authors note that an extra report is not always a false one[^secpr].

On usefulness, Sun and colleagues studied 16 AI review actions on GitHub. They
judged whether comments were valid and led to a code change. Only four of the
tools had enough data for this, and they date from the GPT-3.5 and GPT-4
period[^sun].

```chart
type: bar
title: Review comments that were valid and addressed
subtitle: Four AI review actions and the human reviewers, 2025
unit: "%"
labels:
  ["File-level A", "File-level B", "Hunk-level C", "Hunk-level D", "Humans"]
series:
  - name: Share of comments
    values: [4.2, 0.9, 19.2, 6.5, 60.0]
source:
  Sun et al., Table IX. A language model assigned the labels. "File-level" tools
  comment on a whole file, "hunk-level" tools on one changed block.
```

_Figure: In this sample, people's comments led to fixes far more often than the
tools' comments did._

The bars also say how much you read for each fix. At 60%, five human comments
contain three that lead to one. The best tool, at 19.2%, needs about five
comments for one fix. The worst, at 0.9%, needs about 111.

A second study looked at comments from coding agents on Python projects. For the
three agents with enough comments, 54.8% to 72.9% were marked resolved. Comments
with a suggested code change were resolved more often, and long ones less
often[^cynthia]. "Marked resolved" is a much looser bar than "valid and led to a
change", so the two studies cannot be compared directly.

So run one, but tune it. Limit it to defects, ask for a concrete fix, and switch
it off where the team ignores it. A tool that is mostly noise teaches people to
skip all of its comments, including the good one.

## Trade-offs

### Keeping a review small

A reviewer who faces 2,000 lines approves them or gives up. Google's public
review guide says that 100 lines is usually a reasonable size and 1,000 is
usually too large. A reviewer may
[reject a change only for its size](../../software-engineering/working-in-a-team/code-review.md#the-size-of-a-change),
and refactoring usually belongs in a separate change from behavior[^smallcls].

For an agent, apply the limit before the code is written. Ask for a
[plan](./spec-driven-development.md#plan-before-code) that splits the work, and
have each step become its own change. Splitting afterwards costs more.

The price is more waiting, and a design that is harder to judge from one slice,
so review a short written design first. Running
[several agents at once](./parallel-coding-agents.md) multiplies the queue, so
limit the number of agents by how much you can review.

### Rules by risk

Reading everything with full care does not scale, and skimming everything is not
safe. So set rules by what a mistake would cost. The tiers below are a proposal
to adapt, and they rest on reasoning rather than a study.

| Risk   | Example change                                                  | Rule                                                 |
| ------ | --------------------------------------------------------------- | ---------------------------------------------------- |
| Low    | Docs, a throwaway script, an internal page that is easy to undo | Automated checks, then a quick read by the author    |
| Medium | Normal product code                                             | Checks, author's review, one other reviewer          |
| High   | Login, payments, personal data, data migrations, build pipeline | The above, an owner of that area, and a slow release |
| Stop   | Code that nobody on the team can explain                        | Do not merge until someone can                       |

"Easy to undo" matters more than size. A
[feature flag](../../software-engineering/delivery/feature-flags.md) can lower
the cost of a mistake. A dropped database column stays dropped.

Let a machine assign the tier from the files touched, so that the agent's own
description cannot lower it. What an agent may run or read on a developer's
machine is a separate question, about
[permissions and sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md).

### Accountability and understanding

The Linux kernel's rule is a clear model. An AI agent must not add the sign-off
that certifies the origin of a patch. The human who submits it reviews the code,
certifies it, and takes full responsibility[^kernel]. Adopt the same rule for
any team: every change has one named person who can explain it and will fix it.
"The agent wrote it" is not an answer in an incident review.

That person needs to understand the code, and delegation can erode this. In a
randomized trial from Anthropic, 52 developers learned an unfamiliar Python
library, half with an AI chat assistant. On a 27-point quiz about the library,
the assisted group averaged 4.15 points less, about 15 percentage points. The
largest gap was on debugging. They were not significantly faster[^shen].

How people used the assistant mattered. Patterns that kept people thinking, such
as asking for explanations or only about concepts, averaged 65% or more.
Patterns that handed over the code or the debugging averaged under 40%. These
groups were small and chose their own style, so this shows an
association[^shen]. The trial was short, used a chat assistant rather than an
agent, and did not study experts in their own code.

As reasoning, the author reads the whole diff first and writes down what they
did not check. A part that they cannot explain aloud goes back.

## Worked example

The givens of this exercise: a shop's backend team of five, and a ticket that
says "support discount codes at checkout". An agent returns one change of 900
lines in 14 files. It moves the price logic into a new module, adds the feature,
adds a package and updates tests. All tests pass.

1. **Judge the size first.** 900 lines is close to Google's "usually too
   large"[^smallcls]. The author sends it back and asks for three changes. The
   first moves the price logic with no behavior change. The second adds the
   codes, and the third adds the admin screen.
2. **Assign the tier.** The second change touches payments and adds a
   dependency, so it is high risk. The move of the price logic is also high,
   because it touches the same code.
3. **Review the move.** The rule is that no assertion changes, although an
   import path may. An edited assertion means that behavior changed, so it is
   explained or reverted.
4. **Read the feature by risk.** The ticket did not say whether tax applies
   before or after the discount. The agent chose after. The product owner says
   before, so the spec gets that line and a test with real numbers. For a 100
   item with a 10 code and 7% tax, that is (100 − 10) × 1.07 = 96.30. The
   agent's version gives 107 − 10 = 97.00.
5. **Check the new package.** It parses code strings, which takes ten lines. The
   team drops it, which removes the risk at no cost.
6. **Run the machines.** The security scanner flags a query built by joining
   strings. The AI reviewer posts nine comments, and the author fixes the two
   that describe real defects. Those counts are givens.
7. **Name the owner.** The author merges behind a feature flag and turns it on
   for staff first. The description notes one untested case, which is two people
   using a single-use code at once.

```mermaid
flowchart TD
    accTitle: One large change split into three
    accDescr: A change of 900 lines is sent back and becomes three changes in order, first moving the price logic, then adding discount codes, then the admin screen.
    A["One change of 900 lines"] --> B["Move price logic, high risk"]
    B --> C["Add codes, high risk"]
    C --> D["Add admin screen"]
```

_Figure: The split separates the move, where no assertion may change, from new
behavior._

Review did not solve that race, so someone has to test it or accept it in
writing. The result is three changes that a person can explain.

## In an interview

Bring this up when someone asks how your team uses coding agents, or how you
keep quality when code volume rises. Say something like this.

> "Passing tests are not enough, because the agent may have solved a different
> problem or edited the test. I review by risk: intent, changed tests, new
> dependencies, permissions, error handling and deletions. Changes stay small,
> automated checks run first, and one named person owns each merge."

Expect these follow-ups:

- **Does AI code have more bugs?** Say that studies disagree because they
  measure different things, and give one on each side.
- **Would an AI reviewer replace the second person?** It finds real defects and
  misses many, so it adds a reader and removes none.

## Self-check

<details>
<summary>An agent's change passes every test. Name two ways it can still be wrong.</summary>

It can solve a slightly different problem than the one asked, which no existing
test describes. It can also have weakened or removed a test until the run
passed.

</details>

<details>
<summary>Why is "the package exists on the registry" not a safety check?</summary>

Models invent the same names repeatedly. An attacker can register one of them,
so the malicious package is exactly the one that exists.

</details>

<details>
<summary>One source says duplication rose with AI, and another says AI code has less. Why can both hold?</summary>

The first follows whole codebases over years and does not separate AI lines. The
second compares files that developers marked as AI-assisted with older human
files from the same repositories. They measure different things.

</details>

## Related

- [Verification Loops](./verification-loops.md) — the checks an agent runs
  before a person sees the change.
- [Spec-Driven Development](./spec-driven-development.md) — gives the reviewer a
  written intent to compare against.
- [Deployment Strategies](../../system-design/operations/deployment-strategies.md)
  — limit the damage of what review misses.
- [Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md)
  — what to protect when permission code changes.
- [Prompt Injection](../evaluation-and-safety/prompt-injection.md) — how a
  stranger's text can steer the agent that wrote the change.

## Sources

[^metr]:
    Parker Whitfill, Cheryl Wu, Joel Becker and Nate Rush, "Many
    SWE-bench-Passing PRs Would Not Be Merged into Main." METR research
    note, 2026.
    <https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/>

[^aidev]:
    Hao Li, Haoxiang Zhang and Ahmed E. Hassan, "The Rise of AI Teammates in
    Software Engineering (SE) 3.0: How Autonomous Coding Agents Are Reshaping
    Software Engineering." arXiv:2507.15003, 2025.
    <https://arxiv.org/pdf/2507.15003>

[^pearce]:
    Hammond Pearce, Baleegh Ahmad, Benjamin Tan, Brendan Dolan-Gavitt and Ramesh
    Karri, "Asleep at the Keyboard? Assessing the Security of GitHub Copilot's
    Code Contributions." arXiv:2108.09293, 2021.
    <https://arxiv.org/pdf/2108.09293>

[^veracode]:
    Natalie Tischler, "GenAI Code Security Fall 2026: The Ceiling Moves, But on
    the Low-Hanging Fruit." Veracode, 2026.
    <https://www.veracode.com/blog/fall-2026-genai-code-security/>

[^mao]:
    Tianhao Mao, Dongfang Zhao, Haixu Tang, XiaoFeng Wang and Hang Zhang, "A
    Large-Scale Comprehensive Measurement of AI-Generated Code in Real-World
    Repositories." arXiv:2603.27130, 2026. <https://arxiv.org/pdf/2603.27130>

[^he]:
    Hao He, Courtney Miller, Shyam Agarwal, Christian Kästner and Bogdan
    Vasilescu, "Speed at the Cost of Quality: How Cursor AI Increases Short-Term
    Velocity and Long-Term Complexity in Open-Source Projects." MSR, 2026.
    <https://arxiv.org/pdf/2511.04427>

[^gitclear]:
    GitClear, "The Maintainability Gap: AI Code Quality in 2026." 2026.
    <https://www.gitclear.com/the_ai_code_quality_maintainability_gap>

[^spracklen]:
    Joseph Spracklen, Raveen Wijewickrama, A H M Nazmus Sakib, Anindya Maiti,
    Bimal Viswanath and Murtuza Jadliwala, "We Have a Package for You! A
    Comprehensive Analysis of Package Hallucinations by Code Generating LLMs."
    USENIX Security, 2025. <https://arxiv.org/pdf/2406.10279>

[^churilov]:
    Aleksandr Churilov, "The Range Shrinks, the Threat Remains: Re-evaluating
    LLM Package Hallucinations on the 2026 Frontier-Model Cohort."
    arXiv:2605.17062, version 4, 2026. <https://arxiv.org/pdf/2605.17062>

[^yang]:
    Ruining Yang and Nick Nikiforakis, "Newer Models, Same Mistakes: Measuring
    Package Hallucination Across Successive Language Model Releases."
    arXiv:2612.29676, 2026. <https://arxiv.org/pdf/2612.29676>

[^secpr]:
    Yihan Yang, Chenyuan Yang and others, "Can Agentic Code Review Catch
    Vulnerabilities Before They Are Merged?" arXiv:2610.33509, 2026.
    <https://arxiv.org/pdf/2610.33509>

[^sun]:
    Kexin Sun, Hongyu Kuang, Sebastian Baltes and others, "Does AI Code Review
    Lead to Code Changes? A Case Study of GitHub Actions." arXiv:2508.18771,
    version 2, 2026. <https://arxiv.org/pdf/2508.18771>

[^cynthia]:
    Shamse Tasnim Cynthia, Ratnadira Widyasari, Banani Roy, Ting Zhang and David
    Lo, "'Go Home Copilot, You're Drunk': Understanding Developer Responses to
    Agent-Generated Code Review Comments." arXiv:2607.21997, 2026.
    <https://arxiv.org/pdf/2607.21997>

[^smallcls]:
    Google, "Small CLs." Google Engineering Practices documentation. Accessed
    December 2026.
    <https://google.github.io/eng-practices/review/developer/small-cls.html>

[^kernel]:
    The Linux kernel developers, "AI Coding Assistants." Linux kernel
    documentation. Accessed December 2026.
    <https://raw.githubusercontent.com/torvalds/linux/master/Documentation/process/coding-assistants.rst>

[^shen]:
    Judy Hanwen Shen and Alex Tamkin, "How AI Impacts Skill Formation."
    arXiv:2601.20245, version 3, 2026. <https://arxiv.org/pdf/2601.20245>.
    Anthropic's post on the first version gives average scores of 50% and 67%:
    <https://www.anthropic.com/research/AI-assistance-coding-skills>
