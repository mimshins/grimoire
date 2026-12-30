---
title: Parallel Coding Agents
summary:
  Running several coding agents at once saves time only while their work is
  independent and someone can still check and merge it.
type: concept
status: reviewed
tags: [agentic-coding, agents]
last-verified: 2026-12-30
aliases: [agent fleet]
terms:
  Git worktree: "#one-worktree-each"
  Semantic conflict: "#conflicts-git-does-not-see"
  Merge queue: "#one-integrating-branch"
requires:
  - ./verification-loops.md
  - ../agents/multi-agent-systems.md
---

# Parallel Coding Agents

## TL;DR

- Extra agents speed up only the work that can happen at the same time.
  **Amdahl's law** says the rest sets a ceiling.
- Review and merge are shared by all agents. When they are slower than the
  agents, more agents only make a longer queue.
- A **git worktree** gives each agent its own files and branch. It does not give
  it its own ports, database, or services.
- Split work so that two agents do not need the same file or an unsettled
  interface. A merge without conflicts can still break the program.
- Send every change through one branch that tests the combined result, for
  example with a **merge queue**.

## Why it matters

A [coding agent](./coding-agents.md) can work for minutes or hours on one task
while you wait. The obvious answer is to start a second one, then eight. Some
tools make this a single command.

The trouble is that the agents share the files, the machine, and the person who
reads their work. So a second agent can overwrite an edit, take a network port,
or add to a pile that nobody has time to read.

A large study of real companies found signs of the last problem. Chen and
Stratton followed 655 firms in a working paper from December 2026. Twelve months
after a firm adopted coding agents, its workers opened 35.7% more _pull
requests_ (changes offered for review) each month. Merged pull requests rose by
26.0%, and the time from review request to merge rose by 56.1%. Completed work
items in the issue tracker rose by only 13.7%, an estimate at the edge of
statistical significance[^harvard].

## How it works

### What extra agents can speed up

Some of a job must happen in order: agree an interface, then build on it, then
merge. That part is _serial_. The rest is _parallel_, and more agents can share
it. A job takes one agent 10 hours, and 2 of them are serial. Four agents split
the other 8 hours, so they need 2 + 8/4 = 4 hours. That is only 2.5 times as
fast. _Amdahl's law_ is the formula for this. It is named after Gene Amdahl, who
made the argument for computer processors in 1967, in words and a
chart[^amdahl].

$$\text{speedup} = \frac{1}{s + (1 - s)/N}$$

Here _s_ is the serial share of one agent's working time and _N_ is the number
of agents. The formula says that only the parallel part shrinks when you add
agents. It assumes that the job stays the same size and that the parallel part
divides evenly among the agents.

The job above has _s_ = 20%, and 1 / (0.2 + 0.8/4) is the same 2.5. Eight agents
give 3.33 times, and sixteen give 4. No number of agents reaches 5, because the
2 serial hours never shrink.

```chart
type: line
title: Speedup over one agent, by number of agents
subtitle: Amdahl's law, for three serial shares
unit: "x"
xLabel: Agents (steps double)
labels: ["1", "2", "4", "8", "16"]
series:
  - name: 5% serial
    values: [1, 1.9, 3.48, 5.93, 9.14]
  - name: 20% serial
    values: [1, 1.67, 2.5, 3.33, 4]
  - name: 50% serial
    values: [1, 1.33, 1.6, 1.78, 1.88]
source: Calculation, `scripts/experiments/parallel-coding-agents.ts`.
```

_Figure: The serial share, more than the number of agents, decides how fast a
team can get._

The law is generous, because it assumes that coordination costs nothing. Real
teams also spend time on messages, repeated work, and merges. In 2026, Anthropic
reported a _team scaling factor_ for 14 internal tests on its Claude Fable 5.2
model. A factor of 1 means that twice the agents reach the same score twice as
fast. A factor of 0.5 means that four times the agents give twice the speed. The
results ranged from 0.38 to 0.91, depending on the task[^scale].

### The review and merge limit

A change is not finished when an agent stops. Someone must check it and join it
to the main code. If one reviewer needs 15 minutes per change, the team finishes
at most 4 changes an hour, whether 2 agents feed the reviewer or 20. Extra
output waits in a queue, ages, and drifts further from the main code, which
makes it harder to merge. If the agents finish 5 changes an hour, one more waits
after every hour. After 8 hours the queue holds 8 changes, so the next one waits
two hours before anyone opens it.

Studies of agent adoption see this load arrive at the reviewers:

| Study                                                    | What it saw after adoption                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 655 firms, 2021 to August 2026[^harvard]                 | Code waited longer for a reviewer and spent longer in review. Comments per pull request rose 38.6%. Pull request size did not change significantly.                                                                                                                                                         |
| One mid-sized software company, 802 developers[^mandate] | Pull requests grew 3.1 times and the reviewer pool 1.5 times. Load per reviewer about doubled. Automated review took over part of the work: changes with any human review fell from 89% to 68%. Changes with a written comment from a person fell from about 39% to 21%. The share of reverts did not rise. |

Neither study assigned agents at random. Both compare early and later adopters
over time, which shows cause only if the two groups would otherwise have moved
alike. The company's review numbers are weaker, because they are plain
before-and-after figures. The authors also call that company unusually favorable
for AI. The firm data comes from Jellyfish, which sells engineering analytics
and checked the paper only for confidential information. Still, both studies
agree on the direction.
[Reviewing Agent-Written Code](./reviewing-agent-code.md) covers how to make
each review cheaper and safer. Automated [checks](./verification-loops.md)
belong before the queue, so a person never reads a change that fails its tests.

### One worktree each

Two agents in one directory edit the same files. One builds a search page and
the other an export, and both read `routes.ts`. The search agent saves its new
route. Then the export agent writes the whole file from the version it read
earlier, and the search route is gone. Git cannot restore it, because it was
never staged or committed. A second full clone solves that, and a _git worktree_
does it more cheaply. It is an extra working directory attached to the same
repository[^worktree]:

```sh
git worktree add ../shop-search -b agent/search
git worktree add ../shop-export -b agent/export
```

Each worktree has its own files, its own current commit (`HEAD`), and its own
staging area (the index). Commits, branches, and the repository's configuration
are shared, so a commit made in one is visible in the others at once. The
_stash_ (changes you set aside with `git stash`) is shared too. By default git
refuses to check out one branch in two worktrees[^worktree]. Git's manual warns
that support for submodules is incomplete[^worktree].

A new worktree holds what git tracks and nothing else. Installed dependencies
and ignored files such as `.env` are missing, so each worktree needs a setup
step. Grok Build, the tool that was named Cursor until November 2026[^rename],
runs setup commands from a `.cursor/worktrees.json` file. Its docs advise
against linking the main checkout's dependency folder into a worktree. Its
cleanup of old worktrees can also remove uncommitted work, so commit what you
want to keep[^cursorwt].

### What worktrees do not separate

A worktree separates files. Programs that run from those files still share the
machine.

| Shared by all worktrees          | How it goes wrong                                        | Usual fix                             |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------- |
| Network ports                    | The second dev server cannot start                       | A port number per worktree            |
| Database or queue                | One agent's migration breaks the other's tests           | A database or schema per agent        |
| Caches and temp files outside it | A stale or half-written entry from another run           | A cache folder per agent              |
| CPU, memory, disk                | Parallel builds and tests slow down or time out          | Fewer agents, or more machines        |
| Git branches, stash, and config  | An agent deletes a branch or takes a stash another needs | Permissions that block those commands |

Copying `.env` into each worktree copies the database address too. The files are
then separate and the data is not. The search agent renames a column, and the
export agent's tests fail in code that it never touched. It may then "repair"
code that was right. Separate the database first, because a port clash is easier
to recognize: the second server does not start.

### Containers and cloud sandboxes

For more separation, give each agent its own _container_ or _virtual machine_. A
container isolates processes, files, and network. A virtual machine simulates a
whole computer. Anthropic's compiler experiment ran each agent in a Docker
container that cloned a shared repository[^compiler]. As of December 2026, a
Claude Code cloud session gets a fresh virtual machine when Anthropic hosts the
environment, and databases must be started in each session[^ccenv].

| Setup              | Separates                          | Costs                                       |
| ------------------ | ---------------------------------- | ------------------------------------------- |
| Worktree           | Files, index, `HEAD`               | A setup step, and shared runtime resources  |
| Container          | Also processes, ports, local files | An image to build and keep current          |
| Cloud VM per agent | Also CPU, memory, disk, kernel     | Money, startup time, code leaves your hands |

Worktrees are enough while each agent can have its own port and database. Move
to containers when that setup becomes a burden, and to cloud machines when one
computer cannot carry the load.

None of these separates what lives outside the box. Two sandboxes that point at
one staging database still collide there. What an agent is allowed to reach from
inside is a safety question, covered in
[Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md).

### Split the work

Isolation delays a collision until merge time. To avoid it, decide who touches
what before the agents start.

- **By ownership.** Each task names the files or modules it may edit. This works
  when the code already has clear
  [module boundaries](../../software-engineering/architecture/modular-monolith.md#module-boundaries).
- **By interface first.** One agent or person writes the types, function
  signatures, or API schema, and merges them. Then agents build both sides. This
  is the serial part of Amdahl's law, paid early and on purpose. A
  [spec](./spec-driven-development.md) can hold the agreement.
- **By independent failure.** Give each agent its own failing test or bug
  report, so that finishing one does not depend on another. The compiler agents
  stalled when the job became one big task, building the Linux kernel. Each hit
  the same error and overwrote the others' fixes. They progressed again when a
  new test setup let each one work on different files[^compiler].

Write the agreement where a machine can check it, such as a type or a test.
CooperBench, a January 2026 benchmark, gave two agents two features that touch
related code. The agents could message each other, yet they still ignored agreed
integration points and broke promises[^cooper].

The same study measured the cost of this kind of teamwork. With the leading
models it tested, GPT-5 and Claude Sonnet 4.5, two cooperating agents succeeded
about 25% of the time. That was about half the rate of one agent doing both
features[^cooper]. These tasks were built to overlap, and the models are older
ones, so read the number as a warning about coupled work only.

### Several attempts at one task

Sometimes you run agents on the _same_ task and keep one result. Grok Build's
`/best-of-n` command runs one prompt with several models, each in its own
worktree, and leaves the choice to you[^cursorwt].

This costs several times the tokens. If each attempt succeeded on its own half
the time, three attempts would contain a success 7 times in 8. Real attempts
share a model, a prompt, and its blind spots, so expect less. You also have to
find the good one:

1. Drop the attempts that fail the build or the tests.
2. Compare what is left on the size of the change and the files it touched.
3. Read the survivors, or only the best two.

If the tests cannot tell a good attempt from a bad one, three attempts mostly
triple your reading. Agents can also
[game the check](./verification-loops.md#when-the-agent-games-the-check).

### One integrating branch

Finished work needs one place to meet. Let every agent branch from the main
branch, keep changes small, and
[merge often](../../software-engineering/delivery/continuous-integration.md#integrating-often).
A shared task list stops two agents from doing the same job. It can be an issue
tracker or simple files. In the compiler experiment, an agent claimed a task by
committing a lock file, so git rejected a second claim[^compiler]. Keep such
locks light. Cursor reports that with one shared coordination file, 20 agents
slowed to the throughput of one to three[^cursor].

A _merge queue_ guards the main branch. It tests each pull request together with
the latest main branch and the requests ahead of it, in first-in, first-out
order. When a request fails, GitHub's merge queue removes it and tests the ones
behind it again without it. One setting relaxes this rule to
[tolerate flaky tests](../../software-engineering/testing/flaky-tests.md#retries-and-quarantine).
It lets a failed request merge if the last request in its group
passes[^mergequeue].

```mermaid
flowchart TD
    accTitle: Integration through a merge queue
    accDescr: A task list hands tasks to agents in separate worktrees, each change passes checks and review, and a merge queue tests it with earlier changes before the main branch.
    A["Task list"] --> B["Agent, own worktree"]
    B --> C["Checks on the branch"]
    C -->|"fail"| B
    C -->|"pass"| D["Review"]
    D -->|"changes wanted"| B
    D -->|"approved"| E["Merge queue"]
    E -->|"combined tests fail"| B
    E -->|"pass"| F["Main branch"]
```

_Figure: A change reaches the main branch only after it passed both alone and
together with the changes ahead of it._

The export change passes its checks and queues behind the search change. The
queue tests main, search, and export together. If only that combination fails,
export goes back to its agent. Its own checks passed because they ran without
search.

### Conflicts git can see

Git reports a _textual conflict_ when two branches change the same part of a
file. It also reports one when a branch deletes a file the other edited, or both
create the same file differently.

A July 2026 preprint studied agent pull requests from December 2024 to July 2025
that were open at the same time in public GitHub projects. It replayed the merge
of one sampled pair per project. Textual conflicts appeared in 19.8% of pairs
from the same agent and 41.7% of pairs from different agents, although mixed
pairs were rare. In nearly 42% of the conflicted files, one side deleted a file
the other changed, or both created the same file[^xu].

An agent can often resolve a conflict: rebase on the new main branch, edit, and
rerun the tests. In the compiler experiment, merge conflicts were frequent and
the agents resolved them[^compiler]. A resolution is new code, so it goes
through the same checks.

### Conflicts git does not see

One agent renames `getUser` to `findUser`. Another adds a new file that calls
`getUser`. The two changes touch different lines, so git merges them without a
word, and the build fails.

This is a _semantic conflict_: the text merges and the meaning does not. Brun
and colleagues replayed the merge history of open-source projects written by
people, in a 2011 paper. In three projects (Git, Perl 5, and Voldemort), they
could also build and test the result. One in three of the conflicts there merged
cleanly and then failed the build or the tests. That is about 8 of every 100
merges[^brun].

Only running the combined code finds these, which is the merge queue's job. It
finds only what the checks cover. A change to what a function means, with the
same signature and no test, passes everything. If `getPrice` starts to return
cents instead of euros, a caller that expects euros shows a 20 euro item at
2,000 euros. This is worse than the rename, which at least stops the build.

## Trade-offs

A few agents on separate tasks cost setup time and your attention. A large
self-coordinating fleet suits only a huge job that splits into many checkable
pieces, because it burns tokens and leaves little human reading. Coupled work or
an unclear design suits one agent.

More agents can also help for a reason other than parallel work. A November 2026
study compared one agent with an agent that could start
[subagents](../agents/multi-agent-systems.md) to build whole programs. It mostly
used GPT-5.6 Sol, with smaller runs on newer models. On randomly drawn tasks,
subagents raised the share of hidden tests passed by only 1 to 5 points, at up
to 3.8 times the cost. The gain was larger on hard tasks, where it came with
more self-checking and with fresh [context](../agents/context-engineering.md).
With GPT-5.6 Sol, one sentence that told a single agent to check first recovered
most of that hard-task gain[^lyu]. So try such a cheaper fix first.

## In practice

Reports of large runs show what is possible when a company spends heavily on its
own tools. Each one is the vendor's own account.

| Report                              | What the vendor reports                                                                                    | Read it with care because                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic, February 2026[^compiler] | 16 agents, nearly 2,000 sessions, a 100,000-line C compiler that builds Linux 6.9 on three processor types | Existing test suites and a reference compiler judged the work. It still relies on GCC for some steps, and fixes often broke other things. |
| Cursor, February 2026[^cursor]      | Thousands of agents on a web browser, a peak of about 1,000 commits an hour during a week                  | The browser was not meant for use. Cursor accepted a steady error rate and expects a final cleanup pass.                                  |
| Anthropic, December 2026[^scale]    | About 43,000 agents running at once on its most-used internal platform in October                          | The same report says message and code volume almost certainly overstate the gain in productivity.                                         |

Cursor moved from equal agents to planners that hand narrow tasks to workers,
each with its own copy of the repository. It also removed a central agent that
merged everything, because hundreds of workers queued behind it[^cursor]. That
drops a quality gate, so think twice before you copy it.

## Worked example

These are givens of the exercise. A team must apply the same upgrade to 24
services. One change takes an agent 30 minutes alone. A fifth of the agent work
is serial: a shared library must change first and the changes merge in order.
One engineer reviews each change in 15 minutes.

1. **Bound the agents.** With _s_ = 20%, four agents run 2.5 times as fast as
   one, so writing takes 24 × 30 / 2.5 = 288 minutes, or 4.8 hours. One agent
   needs 12 hours.
2. **Bound the review.** The engineer needs 24 × 15 = 360 minutes, or 6 hours.
3. **Take the slower side.** Writing and review overlap, so the job takes about
   the longer of the two. Four agents finish in about 6 hours. Eight agents
   write in 3.6 hours and still finish in about 6, because review did not move.
4. **Move the real limit.** A second reviewer cuts review to 3 hours. Now four
   agents take 4.8 hours and eight take 3.6. A script that verifies the
   mechanical part of each change would cut review time in a similar way.
5. **Set up isolation.** Each agent gets a worktree, a port, and its own test
   database. The shared library change merges first, alone.
6. **Guard the merge.** Every change goes through the merge queue. A service
   that still calls a removed function then fails the build or a test before it
   reaches the main branch.

This rough model ignores the wait for the first change and any rework. Both make
the real time longer.

```figure
name: agent-fleet
alt:
  Controls set the number of agents, the serial share, and the review time. Two
  bars compare changes per hour from the agents and the reviewer, and a grid of
  squares shows the changes waiting after eight hours.
guide:
  - "**Agents can finish** is Amdahl's law applied to one change per 30 agent
    minutes."
  - "**Reviewer can take** is one person at the chosen minutes per change."
  - "**Each filled square** is one change still waiting after an 8 hour day."
  - "The model is a simplification with invented numbers. Work flows evenly,
    nothing is sent back, and coordination is free."
  - "Start at the default and set agents to 16. Watch the queue grow while the
    merged changes per hour stay the same. Then set review minutes to 5, and
    watch the queue empty because the agents are now the limit."
```

_Figure: Past the point where the reviewer is busy all day, an extra agent adds
waiting work and no finished work._

The result is that four agents and a second reviewer beat eight agents and one.
It does not show whether one tired person catches everything.

## In an interview

Bring this up when someone proposes many agents to go faster, or asks how you
would run them safely. A short answer: "I check two limits first: how much of
the work is independent, and how fast we can review and merge. Then I isolate
each agent, split by ownership, and merge through a queue that tests the
combination."

<details>
<summary>Follow-up: we doubled the agents and delivery did not speed up. Why?</summary>

Look for the shared stage. Changes may be waiting for review or in the merge
queue, or the tasks may all depend on one piece. Measure waiting time at each
stage before adding anything.

</details>

## Self-check

<details>
<summary>With 25% serial work, what do 6 agents give, and what is the ceiling?</summary>

1 / (0.25 + 0.75/6) = 1 / 0.375, about 2.67 times one agent. The ceiling is 1 /
0.25 = 4 times.

</details>

<details>
<summary>Both branches pass, git merges cleanly, and main fails. What happened, and what prevents it?</summary>

A semantic conflict: one change broke an assumption of the other. Test the
combined result before it lands, for example with a merge queue.

</details>

## Related

- [Verification Loops](./verification-loops.md) — the checks that must run
  before any change joins the queue.
- [Reviewing Agent-Written Code](./reviewing-agent-code.md) — how to spend the
  scarce review time.
- [Spec-Driven Development](./spec-driven-development.md) — how to settle
  interfaces before agents split up.
- [LLM as a Judge](../evaluation-and-safety/llm-as-judge.md#scores-or-pairs) —
  comparing attempts when tests cannot choose between them.

## Sources

[^amdahl]:
    Gene M. Amdahl, "Validity of the single processor approach to achieving
    large scale computing capabilities." AFIPS Spring Joint Computer
    Conference, 1967. <https://www.cs.cmu.edu/~18742/papers/Amdahl1967.pdf>

[^brun]:
    Yuriy Brun, Reid Holmes, Michael D. Ernst, David Notkin, "Proactive
    detection of collaboration conflicts." ESEC/FSE, 2011.
    <https://people.cs.umass.edu/~brun/pubs/pubs/Brun11fse.pdf>

[^ccenv]:
    Anthropic, "Configure cloud environments." Claude Code documentation.
    Accessed December 2026. <https://code.claude.com/docs/en/cloud-environments>

[^compiler]:
    Nicholas Carlini, "Building a C compiler with a team of parallel Claudes."
    Anthropic, 2026. <https://www.anthropic.com/research/building-c-compiler>

[^cooper]:
    Arpandeep Khatua, Hao Zhu, and others, "CooperBench: Why coding agents
    cannot be your teammates yet." arXiv, 2026.
    <https://arxiv.org/pdf/2601.13295>

[^cursor]:
    Wilson Lin, "Towards self-driving codebases." Cursor blog, 2026.
    <https://cursor.com/blog/self-driving-codebases>

[^cursorwt]:
    SpaceXSI, "Agents Window worktrees." Grok Build documentation. Accessed
    December 2026.
    <https://docs.grok.com/build/agents-window/configuration/worktrees>

[^harvard]:
    Fiona Chen, James Stratton, "Artificial intelligence in the firm:
    Bottlenecks in software production." Working paper, version of December
    16, 2026. <https://fion.ac/jellyfish.pdf>

[^lyu]:
    Zhiheng Lyu, Chengyu Yin, Lingming Zhang, "When are parallel subagents
    effective for coding? An empirical study on repository construction."
    arXiv, 2026. <https://arxiv.org/pdf/2611.33893>

[^mandate]:
    Hao He, Shyam Agarwal, Yegor Denisov-Blanch, Pavel Azaletskiy, Sanmi Koyejo,
    Bogdan Vasilescu, "AI writes faster than humans can review: A longitudinal
    study of an enterprise '2x' mandate." arXiv, 2026.
    <https://arxiv.org/pdf/2607.01904>

[^mergequeue]:
    GitHub, "Managing a merge queue." GitHub Docs. Accessed December 2026.
    <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue>

[^rename]:
    Grok Build team, "Cursor is now Grok Build." Cursor community forum,
    November 30, 2026.
    <https://forum.cursor.com/t/cursor-is-now-grok-build/179623>

[^scale]:
    Zhengdong Wang, Marina Favaro, Jack Clark, "Evidence from scaling agents at
    Anthropic." The Anthropic Institute, 2026.
    <https://www.anthropic.com/institute/scaling-agents>

[^worktree]:
    Git project, "git-worktree documentation." Accessed December 2026.
    <https://git-scm.com/docs/git-worktree>

[^xu]:
    George Xu, Arjun Subramanian, Nithilan Karthik, "AI agent pull requests on
    GitHub: Frequency, structure, and merge conflict rates." arXiv, 2026.
    <https://arxiv.org/pdf/2607.04697>
