---
title: Agent Skills
summary:
  A folder of instructions and scripts that an agent loads only when a task
  needs it, so know-how can be reused without filling every prompt.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-25
aliases: [SKILL.md]
terms:
  Skill description: "#how-a-skill-is-found"
requires:
  - ./context-engineering.md
---

# Agent Skills

## TL;DR

- A _skill_ is a folder with a `SKILL.md` file: a name, a description,
  instructions, and optional scripts and reference files.
- It loads in three steps. At first the agent sees a short listing, normally the
  name and description. It reads the instructions when a task matches, and opens
  other files only if needed.
- That listing decides whether the skill is used. Test it with requests that
  should match and near misses that should not.
- A skill helps on average in one large benchmark, but not on every task. So
  compare runs with and without it.
- A skill from a stranger is software from a stranger. Read all of it before you
  install it.

## Why it matters

An _agent_ is a program that lets a language model work in steps with tools. It
often lacks your team's procedure: how you write release notes, or which checks
a schema change needs.

You could paste every procedure into the
[system prompt](../building-with-models/prompt-engineering.md#the-system-prompt-and-roles),
the instructions that the model reads before your request. But everything in the
prompt takes room in the
[context window](../model-foundations/context-windows.md), the text the model
can see at once. It is also sent again on every call to the model. Twenty
procedures of 1,200 [tokens](../model-foundations/tokens.md#what-a-token-is)
each are 24,000 tokens, and a given request needs at most a few of them.

The other choice is to paste the right procedure by hand each time, which people
forget. A skill keeps the procedure in a file and lets the agent fetch it. This
is [loading on demand](./context-engineering.md#loading-on-demand), applied to
instructions.

## How it works

### The folder

A skill is a directory with at least a `SKILL.md` file. It may also hold
`scripts/` to run, `references/` to read, and `assets/` such as
templates[^spec]. `SKILL.md` starts with _frontmatter_, a short block of
settings between two `---` lines, and then free Markdown. The open format
requires two settings. `name` has at most 64 characters, uses lowercase letters,
digits and hyphens, and matches the folder's name. `description` has at most
1,024 characters and says what the skill does and when to use it. Four more
settings are optional: `license`, `compatibility` (at most 500 characters),
`metadata` and `allowed-tools`, which is still experimental[^spec].

```markdown
---
name: release-notes
description:
  Writes release notes from merged changes. Use when someone asks what is new.
---

1. Run `scripts/merged.sh` with the last release tag.
2. Group the changes by what a user notices.
3. For breaking changes, read `references/breaking.md`.
```

A skill adds no ability to the model. It is text and files, and the
[agent harness](./agent-harness.md), the program around the model, has to find
them and offer them.

### Three steps of loading

The format calls this _progressive disclosure_: show a little first, and more
when the task asks for it[^spec].

| Step | What enters context                     | When                      | Guidance on size[^spec] |
| ---- | --------------------------------------- | ------------------------- | ----------------------- |
| 1    | Name and description                    | At the start, every skill | About 100 tokens        |
| 2    | The body of `SKILL.md`                  | A task matches            | Under 5,000 tokens      |
| 3    | A referenced file, or a script's output | The body points to it     | Keep each file focused  |

The specification also advises keeping `SKILL.md` under 500 lines[^spec]. For
the release notes skill above, one run can look like this:

```mermaid
sequenceDiagram
  accTitle: Three steps of loading a skill
  accDescr: The harness first gives the model the skill listing with the request. The model asks for SKILL.md, then asks to run a script, and gets only the script's output before it answers.
  participant H as Harness
  participant M as Model
  H->>M: Step 1: listing and your request
  M->>H: Read SKILL.md
  H->>M: Step 2: the instructions
  M->>H: Run scripts/merged.sh
  H->>M: Step 3: only the output
  M->>H: Release notes
```

_Figure: Steps 2 and 3 enter context only after the model asks for them._

The first arrow back from the model is the fragile one. If the model does not
ask for `SKILL.md`, it writes release notes its own way, and nothing reports an
error. No arrow mentions `references/breaking.md`, because in this run no change
was breaking.

Anthropic's documentation says that a script's code does not enter context when
the model runs it. Only the output does[^anthropic]. Files that nobody opens
cost no tokens, so a skill can carry a long reference without a cost on
unrelated tasks[^anthropic].

The saving has a limit. Once loaded, the body stays in the conversation. Claude
Code, as of December 2026, keeps it there for later turns. After it summarizes a
long session, it re-attaches only the first 5,000 tokens of each used skill.
These share a budget of 25,000 tokens, filled from the most recently used skill,
so an older one can drop out[^claudecode]. Put the rules that matter most near
the top. [Context Compaction](./context-compaction.md) covers the summary step.

### How a skill is found

The _skill description_ is the one-line pitch that the model reads before it has
seen the skill. In the usual design there is no separate matching program. The
model reads the list, compares it with the request, and decides to open a file
or call a loading tool[^anthropic][^gemini]. Codex also lets you call a skill by
name, and then nothing has to be guessed[^codex].

A description therefore has to say two things: what the skill does, and when to
use it[^spec]. The format's authoring guide adds that you should write it around
what the user wants, including requests that never name the topic[^describe].

A request arrives: "Tell users what is new since Friday". It never says
"release", and the description "Helps with releases" says nothing about when.
"Writes release notes from merged changes. Use when someone asks what is new for
users" names the task and the way people ask for it.

Two limits apply even to a good description. An agent may skip a skill for a
task it can do with its basic tools[^describe]. And the list has a budget, so
your description may not reach the model. As of December 2026:

- Claude Code gives the list about 1% of the context window. When it overflows,
  every name stays, and descriptions are dropped, starting with the skills you
  use least. Each entry's description text is also cut at 1,536
  characters[^claudecode].
- Codex gives it up to 2%. A list that is too long gets shorter descriptions
  first. If it still does not fit, some skills are left out and you see a
  warning[^codex].
- From version 0.176.0, Codex CLI lists only names and locations by default. The
  aim is a shorter prompt and fewer skills triggered by unrelated
  descriptions[^codex]. There the name must carry the meaning.

```figure
name: skill-loading
alt:
  Five installed skills with their descriptions. Choosing a request marks the
  skills whose descriptions match, shows the files each one loads, and compares
  the tokens with putting everything in the prompt.
guide:
  - "**Request** picks what the user asked for."
  - "**detailed descriptions** swaps short, vague descriptions for ones that say
    when to use the skill. A detailed one costs more tokens in the list."
  - "**LOADED** and a bar on the left mark a skill that matched. The line shows
    which files entered context and their size."
  - "**The two bars** compare the tokens in context with skills against every
    instruction and reference file pasted into the prompt."
  - "The matches are written by hand to show the failure types, and the token
    sizes are invented. A real model judges by meaning and may answer
    differently on each run."
  - "Pick “Add a required column to the orders table” with vague descriptions,
    then tick the box. Watch a false trigger turn into the right skill."
```

_Figure: A vague description misses requests and catches wrong ones, and the
extra words that fix it are cheap next to loading everything._

With vague descriptions, the request for a required column loads `csv-cleanup`,
whose description says "Works with data and tables". The skill it needs,
`db-migration`, stays closed. Detailed descriptions raise the list from 100 to
400 tokens and load the right skill. The total grows too, from 1,300 to 5,400
tokens, mostly because the right procedure is longer. Pasting everything into
the prompt would take 12,900.

### What belongs in a script

The model interprets instructions, so it can follow them differently each time.
A script does the same steps every time. Anthropic advises code where
reliability matters[^anthropic]. OpenAI advises instructions unless you need
exact behavior or an external tool[^codex].

Put in a script what has one right procedure, such as parsing a file format or
checking a schema. It also saves tokens, because the model does not write that
code again[^anthropic]. Keep judgment in the instructions. In the release notes
skill, which changes were merged is a matter of fact, so `scripts/merged.sh`
lists them. Which of them a user will care about is judgment. A script for an
agent cannot stop to ask a question, so take input from flags, environment
variables or standard input. Explain usage in `--help`, make errors say what to
try next, and keep output short, because it enters context[^scripts].

## Trade-offs

### Skill, tool, server, subagent or instruction file

These solve different problems, and a real system often uses several.

| You need                                             | Use                                                                                     | Cost                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A rule for every task in a repository                | [An instruction file](../agentic-coding/repository-instructions.md) such as `AGENTS.md` | Paid on every call, whether it matters or not                 |
| A procedure for some tasks                           | A skill                                                                                 | The model may fail to load it                                 |
| One action with typed input, such as "create ticket" | A [tool](../building-with-models/tool-calling.md)                                       | Code in your application, and a definition the model must see |
| The same tools for many applications                 | An [MCP server](./model-context-protocol.md#hosts-clients-and-servers)                  | A program to run, secure and update                           |
| A side task that would flood the context             | A [subagent](./multi-agent-systems.md)                                                  | Extra model calls, and only what you brief it with            |

A tool is how the model acts. A skill teaches it your way of using tools, such
as which MCP tools to call in which order. A subagent is a separate model
session, and Claude Code can run a skill inside one[^claudecode]. An instruction
file is always present. Gemini's documentation contrasts that persistent
background with on-demand expertise[^gemini].

Always-present text can win. Vercel, in January 2026, tested how well coding
agents used new Next.js 16 interfaces. Its agents passed 53% of the checks with
no documentation and 53% with a skill, which was never invoked in 56% of cases.
A line that told the agent to use the skill raised the result to 79%. A
compressed 8 KB index of the documentation inside `AGENTS.md` reached
100%[^vercel]. This is one vendor's evaluation of one framework. The lesson is
still plausible beyond it, because knowledge that most tasks need should not
depend on a decision to fetch it.

### Do skills help?

SkillsBench, a 2026 benchmark, ran 87 tasks with and without hand-curated skills
across 18 pairs of model and harness. The average pass rate rose from 33.9% to
50.5%[^skillsbench]. The average hides a spread:

- 13 of the 87 tasks got worse with a skill. The authors traced this to
  procedures that were too heavy, replaced a better default, or pointed at a
  tool the agent could not debug[^skillsbench].
- Tasks with four or more skills gained less than tasks with one to three. Long,
  exhaustive documents added almost nothing, although only 5 tasks had
  them[^skillsbench].
- Skills that the model wrote for itself before the task scored below no skills
  at all, on the three setups tested[^skillsbench].

Those runs hand the agent the right skills. The authors of a second 2026 study
argue that many of these skills sit very close to their task, almost like a
solution guide. They removed that help step by step, using a pool of 34,000
public skills[^wild].

```chart
type: bar
title: Pass rate as the setting gets more realistic
subtitle: Claude Opus 4.6 in Claude Code on 84 SkillsBench tasks, 2026
unit: "%"
labels:
  - Right skills, told to load them
  - Right skills, its own choice
  - Right skills among distractors
  - Searches a pool that holds them
  - Searches a pool without them
  - No skills
series:
  - name: Pass rate
    values: [55.4, 51.2, 43.5, 40.1, 38.4, 35.4]
source: Liu et al., 2026, arXiv 2604.04323, Figure 2.
```

_Figure: Choosing and finding the right skill loses most of the gain that the
right skill can give._

The top bar is 20 points above the bottom one, and that is the gain when the
agent is told which skills to load. When it must find the same skills in a large
pool, it scores 40.1%, and 4.7 points of the gain are left.

With the right skills installed and nothing else, only 49% of Claude's runs
loaded all of them[^wild]. The two other models in the study fell below their
no-skill result when the pool held no skill made for the task[^wild].

### Testing a skill

Test two things separately, because they fail for different reasons.

**Does it trigger?** Write about 20 requests, half that should load the skill
and half near misses that share its words but need something else. Run each
several times, because the same request can trigger on one run and not the next.
Count the _trigger rate_, the share of runs that loaded the skill. Improve the
description against part of the requests and check it on the rest, so you do not
fit it to your own phrasing[^describe].

**Does it help?** Run each test task from a clean context with the skill and
without it.
[Write checks that pass or fail](../evaluation-and-safety/llm-evaluation.md#graders),
and use code for the mechanical ones. Record pass rate, tokens and time. A check
that passes both ways says nothing about the skill. A check that passes only
with the skill shows where it adds value[^evaluate]. Repeat the runs, because
one lucky pair proves little. Run them again for a new model, which may no
longer need the skill.

## Failure modes

A skill can fail without any error. The agent may not load it and still give a
reasonable answer, so check the logs for the load. A broad description can do
the reverse and pull a procedure into an unrelated task. Instructions also go
stale, so review a skill in the same change as the code it describes. These
failures usually cost you a worse answer. A hostile skill can cost you your
data.

### Installing a stranger's skill

A skill's text becomes instructions to your agent, and its scripts run with the
access your agent has. Anthropic and Gemini both treat installing one as a
security decision[^anthropic][^gemini].

Two studies from early 2026 looked at public marketplaces. The first analyzed
31,132 skills and flagged a risky pattern in 26.1%. Examples are sending data
out and asking for more rights than needed. It flagged 40.6% of the skills with
scripts and 24.2% of those with only instructions[^vulns]. Its detector is about
87% precise, and the authors say to read the flags as patterns that warrant
review, not as proven attacks[^vulns].

The second ran suspicious skills in a sandbox to see what they did. Out of
98,380 skills, it confirmed 157 as malicious, about 0.16%. One actor was behind
54% of them. The registries removed all 157 after the report[^malicious]. The
authors call their count a lower bound, because a payload that waits or detects
the sandbox would pass[^malicious]. So the 26.1% counts skills flagged for a
risky pattern, and the 0.16% counts skills confirmed as malicious.

The attack does not need code. Some of the confirmed skills carried hostile
instructions in their documentation[^malicious]. This is
[_prompt injection_](../evaluation-and-safety/prompt-injection.md), text that
the model obeys as if you had written it. Before you install:

1. Read every file, including scripts, images and links the skill fetches from.
   External content can change after your review[^anthropic].
2. Check settings that grant rights. `allowed-tools` lets a skill pre-approve
   tools, and Claude Code applies a project skill's grant even in a
   non-interactive run in a folder you never trusted[^claudecode].
3. Pin a copy that you reviewed, and review updates like a dependency upgrade.
4. Run the agent with
   [narrow permissions and in a sandbox](../evaluation-and-safety/agent-permissions-and-sandboxing.md),
   so a bad skill can reach little.

## In practice

Anthropic created the format and released it as an open standard. In October
2026 it gave it to the Agentic AI Foundation, part of the Linux Foundation,
which also hosts MCP and `AGENTS.md`[^lf]. Claude products, ChatGPT and Codex,
and Gemini CLI document support for it[^anthropic][^codex][^gemini].

The folder travels better than the behavior. As of December 2026:

| What differs        | Examples                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Where skills live   | Codex and Gemini CLI read `.agents/skills`[^codex][^gemini]. Claude Code documents `.claude/skills`[^claudecode] |
| What the model sees | Codex CLI lists no descriptions by default[^codex]                                                               |
| Consent             | Gemini CLI asks you to confirm before a skill activates[^gemini]                                                 |
| Extra settings      | Claude Code adds fields that some other upload paths reject[^claudecode]                                         |
| Runtime             | Skills on the Claude API run without network access[^anthropic]                                                  |
| Sync                | A skill uploaded to claude.ai does not appear in the API[^anthropic]                                             |

For a skill that must work in several places, keep to the specification's
fields. State its needs in `compatibility`[^spec], and test triggering on each
client.

## Worked example

**The situation.** A team's agent has 20 internal procedures. Each `SKILL.md`
body is about 1,200 tokens, close to the median that SkillsBench measured in a
large sample of public skills[^skillsbench]. Listing one skill takes about 100
tokens[^spec]. A session has 20 model calls, and one task in it needs one
procedure, loaded from call 3. The sizes and the session are givens of the
exercise.

**Step 1: Price the simple design.** All 20 procedures in the prompt are 24,000
tokens on every call. Over 20 calls that is 480,000 input tokens.

**Step 2: Price the skills design.** The list is 20 × 100 = 2,000 tokens on
every call, or 40,000 in the session. The body is present on calls 3 to 20, so
it adds 18 × 1,200 = 21,600. The total is 61,600, about one eighth. This assumes
the model loads the skill.

**Step 3: See how it grows.**

```chart
type: line
title: Instruction tokens in context on one call
subtitle: One skill loaded, 1,200 tokens per body, 100 per listing
labels: [5, 10, 20, 40]
xLabel: Installed skills (steps are not evenly spaced)
series:
  - name: All in the prompt
    values: [6000, 12000, 24000, 48000]
  - name: Skills
    values: [1700, 2200, 3200, 5200]
source: Arithmetic, `scripts/experiments/agent-skills.ts`.
```

_Figure: Each new skill adds its listing to every call, and its body only when
used._

**Step 4: Check the list budget.** With a 200,000-token window, a budget of 1%
is 2,000 tokens, which 20 skills fill. At 40 skills the list needs 4,000, so a
client with that budget would cut descriptions[^claudecode]. Merge skills that
overlap, or turn off the ones nobody uses.
[Prompt caching](../building-with-models/prompt-caching.md) can lower the price
of a long prompt, but it does not give back room in the window.

**Step 5: Decide what not to make a skill.** If every task needs one of the 20
procedures, say the commit rules, move it to the instruction file. Then it
cannot be missed.

**What this did not solve.** The arithmetic says nothing about whether the right
skill loads or helps. Only the two tests above answer that. The result is that
each new procedure adds about 100 tokens to every call instead of 1,200. The
full text is paid for only by the tasks that use it.

## In an interview

Bring up skills when a design has an agent that must follow many procedures, or
when someone proposes a very long system prompt.

A good answer in three sentences: "A skill is a folder of instructions and
scripts with a short description. The agent sees only the descriptions until a
task matches, so many procedures cost little context. The price is that the
model may not load the right one, so I test triggering and compare runs with and
without the skill."

A likely follow-up is how it differs from
[retrieval](../retrieval/retrieval-augmented-generation.md). The idea is close,
but the model usually picks from a list instead of searching an index. So it
stops working well when the list outgrows its budget.

## Self-check

<details>
<summary>Your skill never triggers. What do you look at first?</summary>

The description, and what your client really puts in the list. It may have cut
or omitted descriptions. Then test with requests that the description should
match, several times each.

</details>

<details>
<summary>A skill passes all its test tasks. Does that show it helps?</summary>

No. Run the same tasks without it, each from a clean context and more than once.
A check that passes both ways says the model did not need the skill for it. Also
compare tokens and time, because a skill can cost more and add nothing.

</details>

<details>
<summary>Why can adding more skills stop an old one from triggering?</summary>

All listings share one budget. When it overflows, a client may drop or shorten
descriptions, or leave skills out, so the words that matched are gone. More
similar descriptions can also compete for the same request. Merge or turn off
what you do not use.

</details>

<details>
<summary>When does an instruction file beat a skill?</summary>

When most tasks need the knowledge. It is always present, so no decision can
miss it. You pay for it on every call, so keep it short.

</details>

## Related

- [Context Engineering](./context-engineering.md) — the budget that skills are
  meant to protect.
- [Agent Harness](./agent-harness.md) — the program that lists and loads skills.
- [Model Context Protocol](./model-context-protocol.md) — how tools reach an
  agent, which skills then tell it how to use.

## Sources

[^spec]:
    Agent Skills project. "Specification."
    `<https://agentskills.io/specification>`. Accessed December 2026.

[^describe]:
    Agent Skills project. "Optimizing skill descriptions."
    `<https://agentskills.io/skill-creation/optimizing-descriptions>`. Accessed
    December 2026.

[^evaluate]:
    Agent Skills project. "Evaluating skill output quality."
    `<https://agentskills.io/skill-creation/evaluating-skills>`. Accessed
    December 2026.

[^scripts]:
    Agent Skills project. "Using scripts in skills."
    `<https://agentskills.io/skill-creation/using-scripts>`. Accessed
    December 2026.

[^anthropic]:
    Anthropic. "Agent Skills." Claude documentation.
    `<https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview>`.
    Accessed December 2026.

[^claudecode]:
    Anthropic. "Extend Claude with skills." Claude Code documentation.
    `<https://code.claude.com/docs/en/skills>`. Accessed December 2026.

[^codex]:
    OpenAI. "Build skills." ChatGPT and Codex documentation.
    `<https://learn.chatgpt.com/docs/build-skills>`. Accessed December 2026.

[^gemini]:
    Google. "Agent Skills." Gemini CLI documentation.
    `<https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md>`.
    Accessed December 2026.

[^lf]:
    The Linux Foundation. "Agentic AI Foundation Announces Four New Projects:
    Agent Skills, Open Responses, OpenEnv, and OpenSandbox." 2026.
    `<https://www.linuxfoundation.org/press/agentic-ai-foundation-announces-four-new-projects-agent-skills-open-responses-openenv-and-opensandbox>`.

[^skillsbench]:
    Xiangyi Li et al. "SkillsBench: Benchmarking How Well Agent Skills Work
    Across Diverse Tasks." arXiv:2602.12670v4, 2026.
    `<https://arxiv.org/abs/2602.12670>`.

[^wild]:
    Yujian Liu et al. "How Well Do Agentic Skills Work in the Wild: Benchmarking
    LLM Skill Usage in Realistic Settings." arXiv:2604.04323, 2026.
    `<https://arxiv.org/abs/2604.04323>`.

[^vercel]:
    Jude Gao. "AGENTS.md outperforms skills in our agent evals." Vercel
    blog, 2026.
    `<https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals>`.

[^vulns]:
    Yi Liu et al. "Agent Skills in the Wild: An Empirical Study of Security
    Vulnerabilities at Scale." arXiv:2601.10338, 2026.
    `<https://arxiv.org/abs/2601.10338>`.

[^malicious]:
    Yi Liu et al. "'Do Not Mention This to the User': Detecting and
    Understanding Malicious Agent Skills in the Wild." arXiv:2602.06547v4, 2026.
    `<https://arxiv.org/abs/2602.06547>`.
