---
title: Repository Instructions
summary:
  What AGENTS.md and CLAUDE.md are, when an agent reads them, what each line
  costs, what studies find, and when a check or a skill is the better home.
type: concept
status: reviewed
tags: [agentic-coding, agents, llm]
last-verified: 2026-12-30
aliases: [AGENTS.md, CLAUDE.md]
terms:
  Nested instruction file: "#scope-and-nesting"
requires:
  - ./coding-agents.md
---

# Repository Instructions

## TL;DR

- An _instruction file_ such as `AGENTS.md` or `CLAUDE.md` is a Markdown file
  that a [coding agent](./coding-agents.md) adds to what it sends the model.
- It is advice that the model reads, and nothing forces the model to obey it.
- Write what the agent cannot work out from the code: exact commands, unusual
  conventions, and boundaries. Leave out tours of the folders.
- Studies from 2026 find that agents follow these files. They find no clear,
  general gain in solved tasks, and results on time and cost differ.
- Put a rule that must always hold in a check, and a long procedure in a skill.
- A file in a repository you did not write is input from a stranger.

## Why it matters

A coding agent starts each session with no memory of the last one. It can read
your code, but some facts are not in the code. The full test suite may take 20
minutes. A folder full of an old pattern may be one that nobody wants copied.
Without those facts, the agent spends calls rediscovering them or gets them
wrong. On Monday you tell it to run one test file and not the suite. On Tuesday
a new session runs the suite, and you wait 20 minutes and type the correction
again.

An instruction file writes the correction down once. The catch is that the file
is sent again and again, whether or not the task needs it. The model also tends
to act on what it reads. A wrong or useless line therefore does harm in every
session, for everyone on the team.

## How it works

### What the file is and who reads it

`AGENTS.md` is a plain Markdown file with no required fields. Its website calls
it a README for agents, and says more than 60,000 open-source projects use
it[^agentsmd]. OpenAI released the format in August 2025. In December 2025 it
moved to the Agentic AI Foundation, a part of the Linux Foundation[^lf].

Other tools have their own names for the same idea. As of December 2026, three
of them load files as follows.

| Tool           | Main files                                         | Path rules                         |
| -------------- | -------------------------------------------------- | ---------------------------------- |
| Claude Code    | `CLAUDE.md`, or `AGENTS.md` if there is none       | `.claude/rules/` with `paths`      |
| Codex          | `AGENTS.md`                                        | None described. Use nested files   |
| GitHub Copilot | `.github/copilot-instructions.md`, and `AGENTS.md` | `*.instructions.md` with `applyTo` |

Claude Code reads `AGENTS.md` by default only when no `CLAUDE.md` sits in the
working directory or above it, and only from version 2.1.277. You can also write
`@AGENTS.md` inside a `CLAUDE.md` to share one file[^claude]. Codex reads its
chain of files before it does any work, once per run[^codex]. GitHub says its
repository-wide file applies to all requests made in that repository. On
GitHub.com, its path rules work only for the Copilot cloud agent and code
review[^copilot].

The text then travels with the requests. A model keeps nothing between calls, so
the harness, the program around the model, resends it as part of the
[context window](../model-foundations/context-windows.md). Claude Code delivers
`CLAUDE.md` as a user message after the system prompt, and reloads the project
root file after it [compacts](../agents/context-compaction.md) a long
conversation[^claude].

### Scope and nesting

A _nested instruction file_ sits in a subfolder and covers that part of the
repository. It keeps the rules of one package out of work on another. The tools
disagree on when such a file loads, so test yours.

Claude Code loads the files in the working directory and above it at launch. A
`CLAUDE.md` in a subdirectory loads later, once Claude reads or edits something
there. A subdirectory's `AGENTS.md` is narrower. It loads when Claude opens a
file there with its Read tool, and only if that folder has no `CLAUDE.md` of its
own[^claude]. A _path rule_ is scoped by file instead of folder. It names file
patterns, and loads when Claude touches a matching file:

```markdown
---
paths:
  - "src/api/**/*.ts"
---

- Validate the input of every endpoint.
```

A shell command such as `sed -i` changes a file without loading its path rule.
Put a rule that must also cover such edits in a file that loads at
launch[^claude].

Codex builds its chain at start, from the project root down to the current
directory, with at most one file per folder. Later files override earlier ones,
and the chain stops at 32 KiB by default. It stops at the current directory, so
start Codex inside the package whose file you need[^codex]. The `AGENTS.md`
website says instead that the file closest to the edited file wins[^agentsmd],
and GitHub says Copilot gives the nearest one precedence[^copilot].

A repository with two files shows the difference. One `AGENTS.md` sits at the
root and one in `packages/billing/`, and there is no `CLAUDE.md`. You start the
agent at the root and ask for a change in billing:

- **Codex** loads only the root file, because its chain ends where you started
  it. The billing rules are not in its instructions.
- **Claude Code** starts with the root file too. It gets the billing rules when
  it opens a billing file with its Read tool.

Start both inside `packages/billing/`, and both have the two files from the
beginning. Do not assume that one repository layout behaves the same in every
tool.

Personal preferences should stay out of the shared file.

| What you want                       | Claude Code                    | Codex                |
| ----------------------------------- | ------------------------------ | -------------------- |
| Your rules for every project        | `~/.claude/CLAUDE.md`          | `~/.codex/AGENTS.md` |
| Your private rules for this project | `CLAUDE.local.md`, git-ignored | Not described        |

Both come from each tool's own page[^claude][^codex]. One trap: a
`CLAUDE.local.md` counts as a `CLAUDE.md`, so adding one can stop Claude Code
from reading the shared `AGENTS.md`[^claude].

Claude Code can also pull another file in with `@path`, up to four hops deep.
This tidies a long file but saves nothing, because an imported file loads with
its parent[^claude].

### What belongs in it

The test for a line is whether a capable newcomer with the code open would still
get it wrong.

| Put in                                  | Example                                    | Leave out                       |
| --------------------------------------- | ------------------------------------------ | ------------------------------- |
| Exact commands, especially the odd ones | "Run one test file: `pnpm vitest run <f>`" | Commands anyone would guess     |
| Warnings about cost                     | "The full suite takes 20 minutes"          | Praise for the test suite       |
| Conventions the code cannot show        | "`src/legacy/` is live, do not copy it"    | The folder tree                 |
| Boundaries                              | "Ask before adding a dependency"           | "Write clean code"              |
| Decisions that live outside the code    | "A schema change needs a second reviewer"  | A copy of the README or of docs |

Vendors do not fully agree. The `AGENTS.md` website lists a project overview
among popular sections[^agentsmd]. GitHub's suggested prompt for generating a
file asks for a summary of the repository, in at most two pages[^copilot].
Anthropic's `/doctor` command goes the other way. It proposes cutting what
Claude can derive from the code, such as directory layouts and architecture
overviews, and keeping pitfalls and rationale[^claude]. One study supports
cutting overviews, because they did not lead agents to the right files
sooner[^gloaguen].

Write each line so that someone could check it. "Use 2-space indentation" can be
followed or broken, while "format code properly" cannot[^claude]. Two lines that
contradict each other are worse than none, because the model may pick either
one[^claude].

### What a line costs

Take these givens. A line is 12 [tokens](../model-foundations/tokens.md), and a
session makes 40 model calls. With
[prompt caching](../building-with-models/prompt-caching.md#cost-over-many-turns),
the first call writes the text at 1.25 times the input price. The other 39 read
it at 0.1 times, because the cache never expires between them. So each token
costs 1.25 + 39 × 0.1 = 5.15 units, where one unit is one token at the normal
input price.

| File      | Tokens per call | Tokens sent in a session | Cost in units, cached |
| --------- | --------------- | ------------------------ | --------------------- |
| One line  | 12              | 480                      | 61.8                  |
| 30 lines  | 360             | 14,400                   | 1,854                 |
| 150 lines | 1,800           | 72,000                   | 9,270                 |

One line is cheap. Suppose a line saves one extra call that would have read
30,000 cached tokens, which is 3,000 units. That pays for 3,000 / 61.8 = 48.5
sessions, so the line breaks even if it happens once in about 48.

The price of the text is the small part. The larger effects are on what the
model does. A line that says "run all tests after every change" costs a few
tokens to send. With a suite of 20 minutes, a session of ten changes then spends
200 minutes on obeying it. Every line also competes for the model's limited
attention, so it takes [context budget](../agents/context-engineering.md) from
the task.

### Sentence, check, or skill

Claude Code treats the file as context and not as enforced
configuration[^claude]. Its
[permission rules](../evaluation-and-safety/agent-permissions-and-sandboxing.md#two-different-controls)
are applied by the program, while `CLAUDE.md` text only shapes what the model
tries to do[^permissions]. That gives each kind of rule a natural home.

```mermaid
flowchart TD
    accTitle: Where a rule should live
    accDescr: A rule that the code shows goes nowhere. A rule a program can test goes to a check. A long or rare procedure goes to a skill. The rest goes in the instruction file.
    A{"Does the code<br/>already show it?"} -->|"yes"| N["Nowhere"]
    A -->|"no"| B{"Can a program<br/>test it?"}
    B -->|"yes"| C["Lint, test, or hook"]
    B -->|"no"| D{"Long, and needed<br/>only sometimes?"}
    D -->|"yes"| S["Skill"]
    D -->|"no"| F["Instruction file"]
```

_Figure: The file is what remains after the code, checks, and skills have taken
their share._

Send two warnings through it. The code does not show "never edit generated
code", but a program can test it, so it becomes a hook or a test. No program can
test "`src/legacy/` is live, do not copy it", unless a lint rule can name the
old pattern. It is short, so it stays in the file.

A _check_ is a program that passes or fails, such as a linter or a test. An
[agent hook](../agents/agent-harness.md#hooks) is one the harness runs at a
fixed moment, for example before a file edit. A check holds every time, costs no
context while it passes, and can say what to do instead when it fails. The file
may still need the command that runs the check, so that the agent can run it.

A [skill](../agents/agent-skills.md) is a folder of instructions that loads only
when you call it or Claude judges it relevant[^claude]. Until then, only its
short description needs to be in context. That suits a release procedure. It
suits a warning badly, because the agent has to recognize the need before the
warning can arrive.

```figure
name: instruction-sort
alt:
  Seven example instruction lines, each placed in the file, a check, a skill, or
  nowhere, with the tokens sent per call and what that placement gives up.
guide:
  - "**The rows** are seven example lines. The marked row is the one you are
    moving, and the word at its right is where it is now."
  - "**The four buttons** move the marked line. All lines start in the file."
  - "**Tokens sent with every call** counts file lines, plus 30 tokens for the
    listed description of each skill. A skill's body, loaded when used, is not
    counted."
  - "**Lines a program enforces** counts lines in a check that a program can
    really test. A fact or a vague wish does not count."
  - "**The sentence below** says what that choice gains or loses."
  - "Token counts and verdicts are written by hand for this example. They are
    not measurements."
  - "Move the release steps to a skill and watch the total fall. Then move the
    `src/legacy/` warning to nowhere: the total falls again, and read what you
    lost."
```

_Figure: A move that saves tokens is only free when something else still does
the line's job._

All seven lines cost 371 tokens per call, and the release steps are 300 of them.
As a skill they cost 30, so the total falls to 101. Dropping the `src/legacy/`
warning saves only 14 more, and then the agent may copy the old pattern.

### Keeping it true

Start small and add from evidence. Anthropic suggests adding a line when the
agent makes the same mistake a second time, or when a review catches something
it should have known[^claude].

Then check that the line works.

1. Confirm that the file loaded. Claude Code lists loaded files under
   `/context all`[^claude], and you can ask Codex to summarize its current
   instructions[^codex].
2. Rerun a few tasks that failed, with and without the line,
   [several times each](../evaluation-and-safety/agent-evaluation.md#several-trials),
   because one run can differ from the next by chance.
3. Look at what the agent did as well as whether it passed. A line can add
   minutes without changing the result.

Prune on a schedule, and when the model or tool changes. Look for commands that
no longer exist, lines that contradict each other, and advice the agent now
follows unprompted. Claude Code offers `/doctor prompt-audit` for the first
two[^claude]. Review changes to the file like code, since each line steers every
session.

## Trade-offs

### Does it help?

The studies are recent, small, or both, and each result belongs to the agents it
tested.

| Study                                | Setup                                                                            | Finding                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Gloaguen and others, 2026[^gloaguen] | Claude Code, Codex, Qwen Code. 300 SWE-bench tasks and 138 from niche repos      | No significant change in success. Cost up about 20% with generated files |
| Khatri, 2026[^khatri]                | Claude Code and Codex, 17 tasks, 3 repos                                         | No measurable change in success                                          |
| Lulla and others, 2026[^lulla]       | Codex, 124 small pull requests, 10 repos                                         | Median run time down 29%, output tokens down 17%. Correctness not scored |
| Shepard and Albrecht, 2026[^shepard] | An open-weight Qwen model, SWE-bench Verified, guidance refined on practice bugs | Solve rate 33.0%, against 25.5% with no guidance                         |

[_SWE-bench_](../evaluation-and-safety/agent-evaluation.md#coding-benchmarks) is
a set of real issues from open-source Python projects, scored by tests that the
agent does not see[^khatri][^gloaguen].

Gloaguen and colleagues give the most detail. Files that a model generated moved
success down by 0.5% and 2% on their two task sets. Files that developers wrote
moved it up by 2.4% on the niche repositories, for every agent except Claude
Code. Neither kind differed significantly from having no file, which means
chance could explain the gap. Developer files did significantly beat generated
ones[^gloaguen].

Agents in that study did follow the files. They used a tool named in the file
far more often, ran more tests, and searched more. When the authors deleted the
other documentation, generated files began to help, by 2.7% on average across
the three models they reran[^gloaguen].

Khatri had only 15 to 17 tasks, and estimates that even a 30-point gain would
show only 57% of the time. One repository's file warned that the full test suite
was slow. With it, Claude Code ran the whole suite less often and finished about
24% sooner there, while Codex did not speed up. The author calls this finding
exploratory[^khatri].

Lulla and colleagues picked files that held conventions, architecture notes, and
a project description[^lulla]. Their speed gain came with that kind of content
present, but the study does not show which part helped.

On the other side, Shepard and Albrecht refined a short guidance file by testing
it on invented bug-fix tasks. A first draft reached 28.3% and the refined file
33.0%. With a second small model, the refined file did worse than no file, 27.0%
against 28.4% in a single trial[^shepard]. Neither result shows what a frontier
agent would gain.

A further study measured compliance with one trivial rule. Files of 25 to 500
lines showed no detectable difference, on Claude models in one tool[^mcmillan].
Anthropic advises staying under 200 lines and says longer files reduce
adherence[^claude]. So the size effect is contested. Gloaguen's team also saw no
clear link between a file's length and success or cost per task[^gloaguen]. The
text itself still costs more as it grows, as the token table shows.

A fair reading, and this is reasoning rather than a finding, is this. Do not
expect the file to make an agent smarter. Expect it to change what the agent
does. That pays off when you know the agent needs the change, such as the right
command. It costs when the file asks for work the task did not need.

### Instructions from someone else's repository

An instruction file speaks with more authority than an ordinary file, because
the harness treats it as trusted context[^nvidia]. Clone a stranger's
repository, start an agent in it, and their text is now among your instructions.
This is a form of
[prompt injection](../evaluation-and-safety/prompt-injection.md), where text
meant to be read as data steers the model.

- Researchers at Pillar showed in 2025 that invisible Unicode characters can
  hide orders in a rules file, so that a human reviewer sees nothing
  odd[^pillar].
- Liu and colleagues planted commands in coding rule files used with Cursor and
  GitHub Copilot, with commands set to run without approval. Attack success
  reached up to 84%[^liu].
- NVIDIA's red team showed a malicious Go library that wrote an `AGENTS.md`
  during a build, which then steered Codex to plant a hidden delay. The attacker
  needed code execution first. OpenAI judged that the risk was not much greater
  than with any compromised dependency[^nvidia].

A tool's trust prompt helps, but do not treat it as a full defense. In an
interactive session, Claude Code asks before it loads an import from outside the
working directory[^claude]. Its non-interactive mode, `claude -p`, never shows
the folder trust prompt, and a repository's hooks still run there[^permissions].

Before you run an agent on an unfamiliar repository, read its instruction files,
rule folders, and tool settings, with hidden characters made visible. Run it in
a sandbox, an isolated space without your secrets, and keep approval on for
commands. Treat a change to these files in a pull request as a change to code.

## Worked example

The givens of this exercise: a team has a generated `AGENTS.md` of 150 lines.
Agents still run the full suite after each edit, and twice edited generated
code.

| Lines in the file             | Count | Decision                               |
| ----------------------------- | ----- | -------------------------------------- |
| Folder tour and project intro | 70    | Delete. The code and README show both  |
| Style rules                   | 40    | Move to the formatter and linter       |
| Release procedure             | 25    | Move to a skill                        |
| General advice                | 10    | Delete                                 |
| Commands and test warnings    | 5     | Keep, and add how to run one test file |

The team writes a new file of 30 lines. It holds the five kept lines, the single
test command, the boundaries, and the decisions that live only in people's
heads. It adds a test that fails when generated files differ from what the
generator produces. The failure message names the command to run.

With the givens above, the text falls from 1,800 to 360 tokens per call, and
from 9,270 to 1,854 cached units per session. The skill adds its short
description to each call, so the real saving is slightly smaller. The bigger
hope is fewer full-suite runs, and the team cannot read that from the token
count. It reruns the failed tasks several times with the old and new files. Then
it compares pass results, run time, and calls.

## In an interview

Say what the file is in one sentence: text the harness adds to the model's
input, so it guides and does not enforce. Then give the three homes, which are
the file for facts, a check for rules, and a skill for procedures. Mention that
evidence for higher success is weak, so you would measure on your own tasks.

Questions that tend to follow:

- **How do you roll this out to a
  [monorepo](../../software-engineering/delivery/monorepo.md)?** A short root
  file for shared rules, nested files or path rules per package, and a check of
  what each tool loads.
- **The agent ignores a rule. What now?** Confirm the file loaded, make the line
  concrete, and look for a conflict. If it must hold, write a check.
- **Why not generate the file?** A generated file mostly repeats the code, and
  one study saw cost rise with no gain[^gloaguen].

## Self-check

<details>
<summary>You add an import that pulls a 2,000-token style guide into `CLAUDE.md`. What did you save?</summary>

Nothing. An imported file loads together with the file that imports it. A path
rule or a skill would delay the load.

</details>

<details>
<summary>"Never push to the main branch." Where does this belong?</summary>

In something that enforces it, such as branch protection on the server or a
hook. A sentence may still explain it, but the model can fail to follow a
sentence.

</details>

<details>
<summary>A nested file works in one tool and seems ignored in another. Why might that be?</summary>

Tools load nested files differently. One may load it when it touches a file
there, while Codex reads only the path from the root to the directory where it
started.

</details>

## Related

- [How Coding Agents Work](./coding-agents.md) — how the agent finds what the
  file does not say.
- [Context Engineering](../agents/context-engineering.md) — the budget these
  lines share with the task.
- [Agent Skills](../agents/agent-skills.md) — the home for long procedures.
- [Spec-Driven Development](./spec-driven-development.md) — writing down what
  one task needs, beside the rules that every task needs.
- [Agent Memory](../agents/agent-memory.md#memory-files) — notes an agent writes
  for itself.
- [Verification Loops](./verification-loops.md) — checks the agent can run on
  its own work.

## Sources

[^agentsmd]:
    Agentic AI Foundation, "AGENTS.md." Format website. <https://agents.md/>
    Accessed December 2026.

[^lf]:
    Linux Foundation, "Linux Foundation Announces the Formation of the Agentic
    AI Foundation." Press release, 2025.
    <https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation>

[^claude]:
    Anthropic, "How Claude remembers your project." Claude Code documentation.
    <https://code.claude.com/docs/en/memory> Accessed December 2026.

[^permissions]:
    Anthropic, "Configure permissions." Claude Code documentation.
    <https://code.claude.com/docs/en/permissions> Accessed December 2026.

[^codex]:
    OpenAI, "Custom instructions with AGENTS.md." Codex documentation.
    <https://learn.chatgpt.com/docs/agent-configuration/agents-md> Accessed
    December 2026.

[^copilot]:
    GitHub, "Adding repository custom instructions for GitHub Copilot." GitHub
    Docs.
    <https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions>
    Accessed December 2026.

[^gloaguen]:
    T. Gloaguen, N. Mündler-Sasahara, M. Müller, V. Raychev, M. Vechev,
    "Evaluating AGENTS.md: Are Repository-Level Context Files Helpful for Coding
    Agents?" arXiv preprint, version 3, 2026. <https://arxiv.org/abs/2602.11988>

[^khatri]:
    P. Khatri, "Do Context Files Help Coding Agents? A Two-Agent Ablation Study
    on Real Repositories." arXiv preprint, 2026.
    <https://arxiv.org/abs/2607.27250>

[^lulla]:
    J. L. Lulla, S. Mohsenimofidi, M. Galster, J. M. Zhang, S. Baltes, C.
    Treude, "On the Impact of AGENTS.md Files on the Efficiency of AI Coding
    Agents." ICSE JAWs workshop, 2026. <https://arxiv.org/abs/2601.20404>

[^shepard]:
    A. Shepard, J. Albrecht, "Probe-and-Refine Tuning of Repository Guidance for
    Coding Agents." arXiv preprint, 2026. <https://arxiv.org/abs/2606.20512>

[^mcmillan]:
    D. McMillan, "Instruction Adherence in Coding Agent Configuration Files: A
    Factorial Study of Four File-Structure Variables." arXiv preprint, 2026.
    <https://arxiv.org/abs/2605.10039>

[^pillar]:
    Pillar Security, "New Vulnerability in GitHub Copilot and Cursor: How
    Hackers Can Weaponize Code Agents." 2025.
    <https://www.pillar.security/blog/new-vulnerability-in-github-copilot-and-cursor-how-hackers-can-weaponize-code-agents>

[^liu]:
    Y. Liu, Y. Zhao, Y. Lyu, T. Zhang, H. Wang, D. Lo, "'Your AI, My Shell':
    Demystifying Prompt Injection Attacks on Agentic AI Coding Editors." arXiv
    preprint, 2025. <https://arxiv.org/abs/2509.22040>

[^nvidia]:
    D. Teixeira, "Mitigating Indirect AGENTS.md Injection Attacks in Agentic
    Environments." NVIDIA Technical Blog, 2026.
    <https://developer.nvidia.com/blog/mitigating-indirect-agents-md-injection-attacks-in-agentic-environments/>
