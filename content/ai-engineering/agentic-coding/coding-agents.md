---
title: How Coding Agents Work
summary:
  A coding agent is a model in a loop that searches, reads, edits and runs a
  repository, and running the code is what lets it notice its own mistakes.
type: concept
status: reviewed
tags: [llm, agents, agentic-coding]
last-verified: 2026-12-30
aliases: [coding agent]
terms:
  Repository map: "#finding-the-code"
  Edit format: "#editing-files"
requires:
  - ../agents/agent-harness.md
---

# How Coding Agents Work

## TL;DR

- A _coding agent_ is a language model that works in a loop. It asks for tools
  that search, read, edit and run a repository, and a program carries them out.
- It usually cannot take in the whole repository. It finds code by text search,
  file outlines, language tools or meaning-based search, and each result fills
  limited space.
- An edit is text that another program must apply. Every **edit format** trades
  the amount of output against how often it fails.
- Running tests and type checks turns a guess into a checked result. Passing
  tests still does not mean a maintainer would merge the change.
- Measured effects on speed and output range from a slowdown to large gains, so
  judge the tool on your own tasks and your own code.

## Why it matters

Your shop's checkout charges the wrong total when a coupon meets tax, so you
paste the problem into a chat window. The model has never seen your repository,
so it guesses. Its fix calls `applyDiscount`, but your function has the name
`applyCoupon`. You copy the guess into your editor, run it, copy the new error
back, and repeat. You are doing the searching, the editing and the testing by
hand.

A coding agent does those steps itself. That matters because a real change is
more than writing code. Someone also has to find the right place and check that
nothing else broke.
[SWE-bench](../evaluation-and-safety/agent-evaluation.md#coding-benchmarks) is a
test made of real issue reports from open-source projects. On it, one study
compared the two styles with the same model, GPT-4 Turbo, in 2024. An agent
solved 12.47% of the tasks. A setup that retrieved files once and asked for a
patch, with no loop, solved 1.31%[^swea].

## How it works

### The loop

The model itself only reads text and writes text. To act, it writes a
[tool call](../building-with-models/tool-calling.md), which is a structured
request such as "search for `applyCoupon`". The program around the model, its
[harness](../agents/agent-harness.md), runs the request and adds the result to
the input. Then the model is called again. This is the
[agent loop](../agents/agent-loop.md).

In short, it finds, reads, edits and checks, and goes back when a check fails.

```mermaid
flowchart TD
  accTitle: How a coding agent works on a task
  accDescr: The agent searches and reads, edits, then runs checks. A failed check sends it back to search and read. A passed check ends in a diff that a person reviews.
  A[Your request] --> B[Search and read]
  B --> C[Edit]
  C --> D[Run checks]
  D --> E{Pass?}
  E -- no --> B
  E -- yes --> F[Report and diff]
  F --> G[You review]
```

_Figure: A failed check sends the agent back to the code, not to you._

Follow the coupon bug through it. The agent finds `pricing.ts`, moves the coupon
before tax, and runs the tests. A refund test fails. The "no" arrow leads back
to the search, because the cause may be in a file that the agent did not open.
Here it is `refund.ts`.

The order is not fixed. The model picks the next call from what it has seen so
far. So an easy bug may take five calls and a hard one fifty.

Everything the model knows about your code must be in its input, which has a
[size limit](../model-foundations/context-windows.md). Instructions, the
request, every search result and every file read all share that space. Each new
call sends the conversation so far again, so a large read is paid for on every
later call. A [token](../model-foundations/tokens.md#what-a-token-is) is the
unit of text a model counts, often part of a word. If the second of 11 calls
reads a file of 6,000 tokens, each of the nine calls after it sends the file.
That is 54,000 tokens of input. A range of 900 tokens from the same file would
add 8,100. [Context engineering](../agents/context-engineering.md) is the craft
of spending that space well.

A loop is not the only design. _Agentless_, a 2024 research system, used a fixed
pipeline instead: find the location, write several patches, then pick one by
running tests. It solved 96 of 300 tasks in SWE-bench Lite at $0.70 each on
average, which was better than the open-source agents it compared
against[^agentless]. Fixed steps are a reasonable choice when every task has the
same shape.

### Finding the code

A large repository holds far more text than fits in the input, so the agent must
choose what to read. It has five main ways, and one product can combine several.

| Way                  | What it does                                   | What it costs                                         |
| -------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| File and text search | Matches names or patterns in the current files | Nothing to prepare. Misses code that uses other words |
| Repository map       | Shows an outline of important symbols          | A parser per language, and input space on every call  |
| Language server      | Answers "where is this defined or used?"       | A server installed and working for each language      |
| Embeddings           | Finds code with a similar meaning              | An index to build and keep fresh                      |
| Exploring            | Lists folders and opens files                  | Many turns, much irrelevant text                      |

**Text search** is the plain tool that looks for a pattern, like `grep`. Claude
Code has a search tool built on `ripgrep`, which skips ignored files and returns
only file paths unless the model asks for matching lines. As of December 2026 it
is on by default only in some setups, such as Windows. On macOS and Linux the
model normally runs `grep` and `find` as shell commands[^cctools]. The size of
the results is the main cost of a search. In the SWE-agent study, showing search
results one at a time did worse than giving no special search tool, 12.0%
against 15.7% of tasks. A summarized list reached 18.0%. These runs used a set
of 300 tasks[^swea].

A **repository map** is a short outline of the codebase that goes into the input
before the model asks. Aider, an open-source coding tool, parses the code with
_tree-sitter_, a library that reads source into a syntax tree. It keeps classes,
functions and their signatures. It then ranks files by how they depend on each
other and keeps the top part that fits a budget, about 1,000 tokens by
default[^repomap]. The map lets the model see that a function exists and what it
takes, without reading its file.

A **language server** is the program behind "go to definition" in your editor.
It understands the language, so it can tell your `save` apart from every other
`save`. Claude Code can ask one for definitions, references and call chains. It
also reports type errors after each edit. You must install a plugin and the
server itself for each language[^cctools].

[**Embeddings**](../retrieval/text-embeddings.md#from-text-to-a-vector) turn a
chunk of code into a list of numbers that stands for its meaning. A search for
"login check" can then find a function named `verifySession`. Agentless mixed
this with a model that read the file tree, to pick suspicious files. It then
showed the model only the headers in each file, and last the lines to
change[^agentless].

[Agentic Search](../retrieval/agentic-search.md#just-in-time-retrieval) covers
the general choice between searching on demand and indexing ahead.

**Reading** also has a size. SWE-agent showed 100 lines of a file at a time.
Showing 30 lines lowered its score from 18.0% to 14.3%, and showing whole files
lowered it to 12.7%, with GPT-4 Turbo[^swea]. Too little hides the surroundings,
and too much buries the lines that matter. The best number for today's models is
likely different, but the tension remains.

### Editing files

The model cannot reach into a file. It writes a description of the change, and
the harness applies it. The shape of that description is the **edit format**.

| Format             | The model writes                     | Typical failure                                 |
| ------------------ | ------------------------------------ | ----------------------------------------------- |
| Whole file         | The complete new file                | Slow for large files, and parts can get dropped |
| Search and replace | The exact old text and the new text  | Old text does not match, or matches twice       |
| Patch              | Changed lines with `+` and `-` marks | Context lines do not match the file             |
| Line range         | Two line numbers and the new lines   | Wrong numbers overwrite the wrong code          |

**Search and replace** is what Claude Code uses to change part of a file. The
old text must match exactly, including indentation. It must also appear only
once, unless the model asks to replace every copy. Older models must read the
file first, while newer ones may skip that if reading it needs no
permission[^cctools].

If `total = applyCoupon(total)` stands in two functions of one file, an edit
that names only this line matches twice. The harness cannot know which one the
model meant, so it changes nothing and returns an error. The model then sends
all the lines from the function's name down to this one, and that text matches
once. A guess could have changed the wrong code.

**Patches** are what OpenAI's `apply_patch` tool uses. The model returns
operations that create, update or delete a file, with a diff in OpenAI's own
format. Your program applies them. It reports failures back so that the model
can retry, and it decides whether one failed file cancels the others[^patch].

Asking for diffs can also change how a model writes. Aider reports that GPT-4
Turbo often left comments such as "add logic here" in place of code. Switching
from search and replace to a simplified diff raised its score on 89 refactoring
tasks from 20% to 61%, in 2023. Aider leaves line numbers out of that format,
because the model could not give them reliably. It also applies patches
leniently, and on another set of exercises, turning that off raised editing
errors ninefold[^udiff].

**Line ranges** are short to write, and SWE-agent used them. A wrong number
usually still points at some line, so the edit can land there without an error.
A syntax check notices only some of these. SWE-agent ran a syntax checker on
each edit and refused an edit that broke the syntax. Without that check, its
score fell from 18.0% to 15.0%[^swea].

Editing fails often enough to plan for. In 51.7% of SWE-agent's runs with GPT-4
Turbo, at least one edit failed[^swea]. A good harness returns an error that
says what was wrong, so the model can try again.

### Running and checking

An edit that looks right is still a guess. Running the code gives the agent a
fact it did not write itself: a compiler error, a failed assertion, a stack
trace. The next call can use it. Without a run, the only judge inside the loop
is the same model that made the change.

The loop can check at several levels:

1. Parse the file, so a broken edit is rejected at once.
2. Run the type checker or a language server, which finds wrong names and types.
3. Run the existing tests, to catch what the change broke.
4. Write a test that fails before the fix, to show that the bug is gone after.

Agentless used the last two to choose among candidate patches. Its generated
tests can be wrong, so it fell back to the existing tests when no patch passed
them[^agentless]. [Verification Loops](./verification-loops.md) goes further,
including what happens when an agent bends the check to make it pass.

The figure below follows one bug fix. All sizes are invented.

```figure
name: agent-bugfix
alt:
  A step-by-step bug fix by a toy coding agent, showing the steps, the files read
  and edited, the last test run, and the size of the context after each step.
guide:
  - "**next step** performs one model call and adds its result to the context."
  - "**The bar** is the context after that step, on a scale of 24,000 tokens."
  - "**Input sent** adds up the context of every call, because each call sends it
    all again."
  - "**> now** marks the current step and **done** marks earlier ones. **skip**
    and a crossed line mark steps that need a test runner."
  - "All steps and sizes are a script written for this figure, not output from a
    real agent. They ignore caching."
  - "Step to the end. Then clear “agent can run tests” and step again. The run is
    shorter and cheaper, and the report is wrong. Then switch to whole files and
    watch the bar."
```

_Figure: The test run is what reveals the second file that the fix must change._

The refund test fails at step 7, and its message names `refund.ts`. Without a
test runner, that message never comes. The agent edits `pricing.ts` and reports
"fixed" at step 5. Nothing in its context contradicts the report, although
refunds are now wrong.

### Completion, interactive and background

The same kind of model reaches you in three main forms. They differ in who
drives and when you look.

| Form              | What it does                             | You check         | Suits                              |
| ----------------- | ---------------------------------------- | ----------------- | ---------------------------------- |
| Editor completion | Suggests the next lines as you type      | Every suggestion  | Code you already know how to write |
| Interactive agent | Searches, edits and runs while you watch | Steps, as it goes | Work that needs your judgment      |
| Background agent  | Works alone, often on a cloud machine    | The finished diff | Well-specified, testable tasks     |

A completion has no loop. It is one quick guess, mostly from the code around the
cursor, and you accept or ignore it. An interactive agent runs the loop in your
terminal or editor, where you can stop it and redirect it.

A background agent runs where you are not looking. GitHub's Copilot, for
example, can research a repository,
[plan](./spec-driven-development.md#plan-before-code), edit, and run tests and
linters in a cloud environment. You review the result afterwards[^copilot]. The
machine needs your dependencies installed, or the agent cannot run your tests.
[Long-running agents](../agents/long-running-agents.md) need saved progress, and
[several at once](./parallel-coding-agents.md) need separate copies of the code.

## Trade-offs

### What the measurements say

Four kinds of evidence exist, and they answer different questions.

**Randomized trials** decide by chance which developers get the tool, or which
tasks may use it.

- Three trials at Microsoft, Accenture and another large company covered 4,867
  developers with a completion assistant. Pooled, they estimate 26% more
  completed tasks, measured as pull requests, for the developers who used it.
  The standard error is 10.3%, so the true figure could be much lower or higher.
  Less experienced developers seemed to gain more. In the preprint, that
  comparison uses Microsoft alone and is not statistically significant. Some
  authors work at Microsoft, which sells the tool[^cui].
- METR, a non-profit research group, studied 16 experienced open-source
  developers on 246 real tasks in repositories they knew well. With early-2025
  tools, mainly the Cursor editor with Claude 3.5 and 3.7 Sonnet, tasks took 19%
  longer with AI[^metr25]. The 95% confidence interval, the range that fits the
  data, ran from 2% to 39% longer[^metr26]. The developers had expected AI to
  cut their time by 24%, and afterwards still believed it had cut it by 20%.
  Fewer than half had used Cursor before, and the authors do not claim the
  result holds in other settings[^metr25].
- METR began a larger follow-up in August 2025, with 57 developers and newer
  tools. Task time fell by 18% for returning developers and 4% for new ones.
  Both confidence intervals included zero, so neither rules out a slowdown. METR
  calls this signal unreliable. Many developers refused to work without AI or
  held back such tasks. The pay was also lower, and time is hard to measure when
  several agents run at once. METR thinks developers are probably faster now
  than in early 2025, but calls its data very weak evidence of how
  much[^metr26].

**Field studies** watch what happens when teams adopt agents.

- At Microsoft in early 2026, engineers who adopted command-line agents merged
  about 24% more pull requests than a statistical model predicts without the
  tools. The model is built from engineers who never used them, and the 95%
  interval was 14.5% to 33.7%. Adopters chose themselves and the authors work
  for a company that sells such tools. A merged pull request also measures
  output, not value[^ms].
- Another study compared 806 open-source projects that adopted Cursor, an editor
  with agent features, in 2024 and early 2025 with similar projects that had
  not. Lines added rose by 281% in the first month and 48% in the second, and
  later gains were not significant. Static analysis warnings stayed about 30%
  higher. Code complexity stayed higher too, but the paper is not consistent on
  how much: its results table says 42% and its discussion says 25%. Projects
  were spotted by a Cursor settings file, and both groups may have used other AI
  tools[^did].

**Surveys** ask many people. DORA, Google's software delivery research program,
surveyed nearly 5,000 professionals in 2025. AI use went with higher delivery
throughput and also with lower delivery stability. Its authors describe AI as
amplifying the strengths and weaknesses a team already has[^dora]. A survey
shows association, not cause.

**Benchmarks** such as SWE-bench run a fixed set of tasks and grade by tests. In
a 2026 research note, METR had four maintainers of three projects review 296
AI-written patches, most of which had passed those tests. Their merge decisions
came out about 24 percentage points below the automated score, after an
adjustment for the human patches they also turned down. The models dated from
2024 and 2025 and got no chance to respond to review[^merge]. Read a benchmark
score as "passed the tests".

One guess fits several of these results: gains are larger where the developer
knows less. Less experienced developers seemed to gain more in the completion
trials, and METR's experts slowed down on code they knew well. It stays a guess,
because none of these studies assigned familiarity at random. The Microsoft
study also saw larger lifts for both its newest and its longest-serving
engineers. No single figure is "the" productivity effect.

### Choosing a task to hand over

Give a task to an agent when you can state what done looks like and can check it
cheaply. Before you delegate, ask:

- **Can the result be checked?** A failing test, a type check or a script makes
  the agent's loop close on a fact. Without one, you are the only check.
- **Is the task written down?** A missing requirement becomes a guess.
  [Write the spec first](./spec-driven-development.md) when the task is large.
- **Is the knowledge in the repository?** Rules that live in people's heads
  never reach the model. Put them in
  [instruction files](./repository-instructions.md).
- **What does a mistake cost?** A wrong test helper is cheap. A wrong database
  migration is not.
- **Can you review the diff?** If the change is too large to read, split it,
  because [review](./reviewing-agent-code.md) is still your job.

Good candidates include a bug with a reproduction, a mechanical change across
many files, tests for existing behavior, and questions about unfamiliar code.
Poor candidates include a design that nobody decided and anything you cannot
test or undo. A subtle change in code you know far better than the model is
another.

## Failure modes

- **The wrong place.** Search finds a similar function, and the agent fixes a
  copy that is not used. A test that exercises the real path exposes it.
- **A partial change.** One caller is updated and another is missed, as in the
  figure. References from a language server and a full test run help.
- **A green but wrong result.** The tests pass because they never covered the
  case, or because the agent changed them. No check in the run fails, so look
  for this one in the diff.
- **A confident report.** The closing message is model text and can claim a run
  that did not happen. Read the command output, not the summary.

## Worked example

**The situation.** A shop's checkout charges the wrong total when a coupon
applies to a taxed order. You ask an agent to fix it. All sizes are givens of
the exercise, the same ones the figure uses. The agent starts with 4,000 tokens
of instructions, tool definitions and request.

**Step 1 — Find.** A search for "coupon" returns 12 matching lines, 300 tokens.
The agent does not open anything yet.

**Step 2 — Read ranges, not whole files.** The relevant parts of the two files
take 900 and 700 tokens. The whole files would take 6,000 and 4,000.

**Step 3 — Reproduce.** The agent writes a test with the expected total and runs
the suite. One test fails, so the bug is real and the test sees it.

**Step 4 — Edit and run.** It moves the coupon before tax with a search and
replace. The new test passes, and an old refund test now fails.

**Step 5 — Follow the failure.** The agent reads 500 tokens of `refund.ts`,
where the whole file would take 3,000. It fixes the file the same way and runs
the suite again. All 42 tests pass.

**Step 6 — Add up the cost.** The test, the edits, the test runs and the report
add 2,800 tokens in both cases. The script
`scripts/experiments/coding-agents.ts` lists each size and gives these totals
over 11 model calls.

| Reading style | Context at the end | Input sent over all calls |
| ------------- | ------------------ | ------------------------- |
| Line ranges   | 9,200 tokens       | 74,100 tokens             |
| Whole files   | 20,100 tokens      | 153,900 tokens            |

Each whole file is resent on every later call, so the totals differ by about two
times. [Prompt caching](../building-with-models/prompt-caching.md) can lower the
price of resent input. It does not free the space.

**Step 7 — Compare with no test runner.** The agent stops after 5 calls with
6,400 tokens in context and 25,600 sent. That is about a third of the input, and
in this script the refund bug ships with a report that says "fixed".

**Step 8 — Review.** Read the diff. Check that the new test states the business
rule you meant, because the agent chose the expected total.

**What this did not solve.** Nobody has decided whether tax should apply before
or after the coupon in every country. That is a product decision. The result is
a two-file fix that the tests support and a person still has to approve.

## In an interview

Bring it up when asked how you use AI tools, or how to build one. A short answer
is:

> A coding agent is a model in a loop with tools to search, read, edit and run.
> Its limits are what fits in its input and what it can verify, so I give it a
> way to run tests. I also review the diff.

Follow-ups to expect:

- **Why not put the whole repository in the input?** It often does not fit,
  every call would resend it, and more text can lower quality.
- **Text search or an index?** Text search needs no upkeep and reads current
  files. An index finds code that uses other words, at the price of building and
  refreshing it.
- **Do agents make developers faster?** It depends on the task, the person and
  the codebase. Name one trial, one field study and their limits.

## Self-check

<details>
<summary>Why does a search and replace edit require the old text to appear only once?</summary>

With two matches, the program cannot know which one the model meant. An error
lets the model add surrounding lines, where a guess could change the wrong code.

</details>

<details>
<summary>A 6,000-token file is read early in a session with ten more model calls. What does it cost in input?</summary>

It is sent again on each of the ten calls, so about 60,000 tokens of input,
before any caching discount. It also occupies the space the whole time.

</details>

<details>
<summary>A patch passes all tests. Why might a maintainer still reject it?</summary>

Tests cover only what they check. The patch may break other behavior, ignore
project conventions or be hard to maintain.

</details>

## Related

- [The Agent Loop](../agents/agent-loop.md) — stopping, errors and cost per
  turn.
- [Agentic Search](../retrieval/agentic-search.md) — how a model searches on
  demand in general.
- [Verification Loops](./verification-loops.md) — how to give the agent checks
  it cannot easily fool.
- [Reviewing Agent-Written Code](./reviewing-agent-code.md) — what to look for
  in the diff.
- [Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
  — what to limit before an agent runs commands.
- [Design a Cloud Coding Agent](../../system-design/interview-problems/coding-agent-service.md)
  — how to run such agents as a service.

## Sources

[^swea]:
    John Yang et al. "SWE-agent: Agent-Computer Interfaces Enable Automated
    Software Engineering." NeurIPS, 2024. <https://arxiv.org/abs/2405.15793>

[^agentless]:
    Chunqiu Steven Xia et al. "Demystifying LLM-Based Software Engineering
    Agents." Proceedings of the ACM on Software Engineering (FSE), 2025.
    Preprint: <https://arxiv.org/abs/2407.01489>

[^repomap]:
    Aider. "Building a better repository map with tree sitter." Aider
    blog, 2023. <https://aider.chat/2023/10/22/repomap.html>

[^udiff]:
    Aider. "Unified diffs make GPT-4 Turbo 3X less lazy." Aider
    documentation, 2023. <https://aider.chat/docs/unified-diffs.html>

[^cctools]:
    Anthropic. "Tools reference." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/tools-reference>

[^patch]:
    OpenAI. "Apply Patch." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/tools-apply-patch>

[^copilot]:
    GitHub. "GitHub Copilot on GitHub.com and GitHub Mobile." GitHub Docs.
    Accessed December 2026.
    <https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-on-github>

[^cui]:
    Kevin Zheyuan Cui et al. "The Effects of Generative AI on High-Skilled Work:
    Evidence from Three Field Experiments with Software Developers." Management
    Science, 2026. <https://doi.org/10.1287/mnsc.2025.00535> Preprint:
    <https://economics.mit.edu/sites/default/files/inline-files/draft_copilot_experiments.pdf>

[^metr25]:
    Joel Becker et al. "Measuring the Impact of Early-2025 AI on Experienced
    Open-Source Developer Productivity." arXiv, 2025.
    <https://arxiv.org/abs/2507.09089>

[^metr26]:
    Joel Becker et al. "We are Changing our Developer Productivity Experiment
    Design." METR, 2026. <https://metr.org/blog/2026-02-24-uplift-update/>

[^ms]:
    Emerson Murphy-Hill, Jenna Butler and Alexandra Savelieva. "Adoption and
    Impact of Command-Line AI Coding Agents: A Study of Microsoft's Early 2026
    Rollout of Claude Code and GitHub Copilot CLI." arXiv, 2026.
    <https://arxiv.org/abs/2607.01418>

[^did]:
    Hao He et al. "Speed at the Cost of Quality: How Cursor AI Increases
    Short-Term Velocity and Long-Term Complexity in Open-Source Projects."
    MSR, 2026. <https://arxiv.org/abs/2511.04427>

[^dora]:
    Nathen Harvey and Derek DeBellis. "Announcing the 2025 DORA Report." Google
    Cloud Blog, 2025.
    <https://cloud.google.com/blog/products/ai-machine-learning/announcing-the-2025-dora-report>

[^merge]:
    Parker Whitfill et al. "Many SWE-bench-Passing PRs Would Not Be Merged into
    Main." METR, 2026.
    <https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/>
