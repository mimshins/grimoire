---
title: Agent Permissions and Sandboxing
summary:
  How to limit what an agent can damage or leak when it runs commands, using
  permission rules, sandboxes, safe credentials, human approval and undo.
type: concept
status: reviewed
tags: [llm, agents, agentic-coding]
last-verified: 2026-12-30
aliases: [agent sandbox]
terms:
  Human in the loop: "#asking-a-person"
  Approval fatigue: "#approval-fatigue"
requires:
  - ./prompt-injection.md
  - ../agents/agent-harness.md
---

# Agent Permissions and Sandboxing

## TL;DR

- An agent runs commands with your rights, so one mistake or one planted
  instruction can delete data or send secrets away.
- A **permission rule** decides which requests may run. A **sandbox** limits
  what a running command can do, whatever its text says. Check that yours is on,
  and who may let a command leave it.
- A sandbox needs file limits and network limits together. Keep real credentials
  outside it, behind a proxy.
- People approve almost every prompt, so ask rarely and only where a wrong
  action is costly. A classifier can answer the rest, and it misses things.
- Set limits by the damage a run could do. Make actions reversible, and keep a
  record that the agent cannot edit.

## Why it matters

A [_coding agent_](../agentic-coding/coding-agents.md) is a program in which a
language model picks commands and the [harness](../agents/agent-harness.md) runs
them. Unless something stops it, each command runs as you. It can change your
files, read your keys and use your network.

Harm arrives in two ways. The first is an honest mistake. In April 2026, the
founder of the company PocketOS reported one to The Register. By his account, a
Cursor agent running Claude Opus 4.6 hit a credential error in a test
environment. It found an API token in an unrelated file, and it deleted a
storage volume to fix the problem[^pocket]. The volume held the live database
and its volume-level backups, and the call took 9 seconds. The token had been
made to manage domain names, but it allowed any operation. The hosting
provider's chief executive confirmed that the token had full permission, and the
provider restored the data[^pocket].

The second way is an attack. In August 2025, attackers published poisoned
versions of Nx, a popular build tool. The install script looked for AI command
line tools on the victim's machine. It started them with their safety prompts
switched off and told them to list sensitive files[^nx]. The malware then
uploaded secrets to public repositories in the victims' own accounts[^nx].

An attack does not need installed malware. Text in a web page or an issue can
steer a model, which is called [prompt injection](./prompt-injection.md). It is
most dangerous when an agent has private data, untrusted input and a way to send
data out: the [lethal trifecta](./prompt-injection.md#the-lethal-trifecta). No
filter reliably stops it, so assume the model can be steered and limit what the
steered model can do.

## How it works

### Two different controls

A _permission rule_ is a line such as "allow `npm test`" or "deny `git push`".
The harness compares it with the action the model requests, before anything
runs. A _sandbox_ is a set of limits that the operating system or a virtual
machine puts on the running program. It does not care how the command was
written.

An agent asks to run `npm test`. The rule allows it, because those two words are
on the list. One of the tests then opens a connection to a server that nobody
listed. The rule has already given its answer, so only the sandbox can refuse.

|                        | Permission rule                 | Sandbox                             |
| ---------------------- | ------------------------------- | ----------------------------------- |
| Question it answers    | May this request run?           | What can the running program reach? |
| Checked                | Once, on the command text       | On every file and network access    |
| Sees child processes   | No                              | Yes, they inherit the limits        |
| Fails when             | The same effect is spelled anew | The boundary has a hole             |
| Understands the intent | Only as far as the text shows   | No                                  |

OpenAI's Codex documentation draws the same line. Its _sandbox mode_ is what the
agent can technically do. Its _approval policy_ is when the agent must ask, for
example before it acts outside the sandbox[^codex].

### Why a list of commands leaks

It is tempting to allow a list of safe commands and ask about the rest. The
problem is that a list matches text, and the same effect has many spellings.

Claude Code's documentation gives examples. A rule that denies `curl` does not
stop `/usr/bin/curl` or `sh -c 'curl …'`. A rule that denies `git push` does not
stop `git -C . push`. The documentation says such a rule is not a security
boundary around the program[^rules]. An allow rule can also be far wider than it
looks. `git * main` matches `git -c core.fsmonitor=<script> diff main`, which
runs a script of the caller's choice[^rules].

People widen lists themselves. A rule for `python` or `npm run` allows any code
at all, because the script decides what happens. Claude Code's automatic mode,
described below, sets such rules aside for that reason[^auto]. Keep rules
anyway, because they stop honest mistakes early. Do not count on them against an
attacker.

### What a sandbox must limit

| Limit       | What to restrict                                         | What goes wrong without it                        |
| ----------- | -------------------------------------------------------- | ------------------------------------------------- |
| Files       | Writes to the project only. No reads of secret locations | Deleted home folder, stolen keys, planted scripts |
| Network     | No traffic, or a list of allowed hosts                   | Source and secrets sent out, malware downloaded   |
| Credentials | No long-lived or wide tokens inside                      | Any reachable service obeys the agent             |
| Processes   | Children inherit the limits. Cap CPU, memory and time    | A child escapes the rules, or a loop eats the box |

Files and network need each other. Anthropic's argument is that without network
limits, a hijacked agent can send your SSH keys away. Without file limits, it
can change something that lets it out of the sandbox and then reach the
network[^sbx].

Some files inside the project are dangerous too, because another program runs
them later without a sandbox. A Git hook is one example. Codex keeps `.git` and
`.codex` read-only even inside a writable folder[^codex]. Cursor, which was
renamed Grok Build in late 2026, blocks writes to Git configuration and
hooks[^cursor].

Then check what your tool does by default, because having a sandbox and using it
differ. As of December 2026:

- **Claude Code** has a sandbox for shell commands, and it is off until you turn
  it on[^ccsandbox]. When on, commands can still read most files, including many
  credentials. Its file tools, hooks and local MCP servers (programs that give
  the agent more tools) run outside it[^ccsandbox].
- **Codex** uses a sandbox locally by default. In the command line tool and the
  editor extension, commands have no network and write only inside the
  workspace[^codex].

A blocked command may also get a second try outside the sandbox. In Claude
Code's automatic mode, the retry can be approved with no prompt to you. Its
documentation therefore says this sandbox is not a security boundary, and it
points to a container or a virtual machine[^ccsandbox]. A _strict sandbox mode_
turns the retry off[^modes].

```mermaid
flowchart TD
  accTitle: The path of one action
  accDescr: A rule refuses, allows or asks about the action. An allowed action runs in the sandbox. A command the sandbox blocks may be approved to run again outside it.
  A[Agent asks for<br/>an action] --> R{Rules}
  R -->|deny| X[Not done]
  R -->|allow| S[Run in sandbox]
  R -->|ask| P[Person or<br/>classifier]
  P -->|no| X
  P -->|yes| S
  S -->|allowed| D[Done]
  S -->|blocked| E[Approve a<br/>retry?]
  E -->|no| X
  E -->|yes| O[Run outside<br/>sandbox]
```

_Figure: A rule decides before a command runs and the sandbox decides while it
runs, until someone approves a way around it._

The same `npm test` takes the "allow" arrow into the sandbox, which blocks the
connection. A no at "Approve a retry?" ends it there, and nothing leaves. A yes
runs the test again outside the sandbox, and the connection goes through.

Try the limits on the nine actions below. The toy's rules are simpler than any
real system.

```figure
name: sandbox-limits
alt:
  Nine agent actions, three normal and six harmful. Three switches add a file
  limit, a network limit and outside credentials, and a list adds an approver.
  Each action shows whether it works, is stopped, or does harm.
guide:
  - "**The three switches** add one limit each. A dashed border means off."
  - "**file limit:** the agent reads and writes only the project folder."
  - "**network limit:** only the package registry and the Git host are
    reachable."
  - "**keys outside:** no secrets in the project, and a proxy lets Git push only
    to the agent's own branch."
  - "**approval:** a careful person refuses the harm that the command shows. A
    tired person approves everything."
  - "**A dashed line** means something stopped the action. **A double line**
    means harm was done. The actions are invented."
  - "Try a careful person with every switch off, and read the two `npm test`
    lines that still do harm. Then switch on the limits one at a time."
```

_Figure: Each limit stops something the others miss, and a person cannot refuse
harm that the command does not show._

With no limits and nobody asked, all six harmful actions succeed. A careful
person refuses four of them. The two that remain are both `npm test`: the
network limit stops the one that sends code away, and the file limit stops the
one that edits `~/.zshrc`. Now try the tired person with all three limits on.
The approvals stop nothing, and still no harm is done.

### Which wall

"Sandbox" covers boundaries of very different strength. The difference is how
much code stands between the agent's program and your machine.

| Boundary   | How it isolates                             | Shared with the host                 | Start cost                               | Effort                     |
| ---------- | ------------------------------------------- | ------------------------------------ | ---------------------------------------- | -------------------------- |
| OS sandbox | The host kernel restricts one process tree  | Kernel, and every file not blocked   | No machine or image to start             | Low, a policy per platform |
| Container  | Own view of files, processes and network    | Kernel                               | About 1 s to create and destroy[^gvisor] | An image to maintain       |
| gVisor     | A user-space kernel answers system calls    | Kernel, through a few filtered calls | Slightly more than a container[^gvisor]  | Some programs run slower   |
| MicroVM    | A small virtual machine with its own kernel | Hardware and the host's hypervisor   | Under 125 ms to boot[^fc]                | Kernel, image and host     |

The _kernel_ is the core of the operating system, and programs ask it for things
through _system calls_. A _hypervisor_ is the software that runs virtual
machines. An **OS sandbox** tells the host kernel to refuse some of them. Cursor
and Codex use _Seatbelt_ on macOS. On Linux, Cursor combines _Landlock_, which
limits file access, with _seccomp_, which filters system calls[^cursor]. Codex
uses _bubblewrap_, which builds a restricted view of the system, plus
seccomp[^codex]. Claude Code also uses Seatbelt and bubblewrap[^sbx]. A bug in
the kernel can break all of these.

A **container** is convenient and reproducible, but it shares the host kernel.
**gVisor** puts its own user-space kernel between the program and the host, so
the program's system calls mostly stop there. An attacker who breaks it lands in
a tightly filtered process[^gvisor]. The price is overhead. A 2019 study
measured simple system calls at least 2.2 times slower than in a normal
container. File opens on some storage were far slower still[^gvisor]. The study
tested an early version, so measure the one you run.

A **microVM** is a virtual machine stripped to the minimum. _Firecracker_, which
AWS built for its Lambda functions, reports boot to application code in under
125 ms and under 5 MB of overhead per machine. Both figures assume its minimal
guest kernel[^fc]. It relies on KVM, the hypervisor built into the host's Linux
kernel[^fc]. The time figures in the table come from different tests, so do not
rank them.

Stronger walls do not replace the limits above. A virtual machine with your
production token and open internet can still delete the database.

### Keeping secrets away

A limit on files is weak if the
[secret](../../system-design/security/secrets-management.md#storing-and-delivering)
sits in the project or in an environment variable. The better design keeps the
real secret outside and lets the sandbox use it without seeing it. A _proxy_, a
program that sits between the sandbox and the service, does this.

Anthropic describes this for its web version of Claude Code. The Git client in
the sandbox holds a scoped key that only the proxy accepts. The proxy checks the
request, such as which branch is pushed, and only then attaches the real
token[^sbx]. If the agent may push only to `agent/fix-login`, a hijacked run
that pushes to `main` is refused, and the real token is not there to steal. The
proxy does not judge the code, so a bad commit on the allowed branch still goes
through.

Codex Cloud, in its older form, took a different route. Secrets were available
while the environment was set up and were removed before the agent
started[^codex].

When the agent must hold a token, make it short-lived and narrow: one service,
one resource, read-only if possible, expiring within the hour. Then a leaked
token is worth little, and a mistaken one cannot reach production. PocketOS
shows the cost of a wide token left in a file[^pocket].

### Asking a person

_Human in the loop_ means that a person approves some actions before they run. A
person knows things no sandbox knows, such as that this branch belongs to a
colleague. But each prompt stops the work, and a person can judge only what the
prompt shows. `npm test` looks the same whether the tests are honest or
poisoned.

Ask at points where a wrong action is costly and the request is readable:

- Destroying or overwriting data that existed before the task.
- Anything others can see: a push to a shared branch, a message, a deploy.
- Leaving the sandbox or reaching a new host.
- Spending money, or changing who has access.

Show the resolved effect, such as the exact files or the database name. A prompt
that says "run cleanup script?" asks the person to approve what they cannot see.

### Approval fatigue

[_Approval fatigue_](../building-with-models/ai-interfaces.md#undo-before-confirm)
is what happens when prompts are so frequent that people stop reading them.
Anthropic reports that Claude Code users approve 97% of permission
prompts[^study]. A high rate alone proves little, because most requests are
fine. The concern is that the habit of clicking yes does not switch off for the
bad one.

Anthropic tested this in 2026 with 1,053 paid testers on a coding task in a test
environment. Partway through each session, one prompt was swapped for a clearly
dangerous command. The testers blocked 13.6% of these commands. The share was
about 17% early in a session and about 5% after 50 or more earlier
prompts[^study]. The testers did not work on their own code, and the vendor was
making a case for its own automatic mode.

A prompt does a second job too. A December 2026 preprint studied logs of real
Claude Code sessions that open-source developers shared. When people refused a
step in the default mode, 29% of the time they typed a message. The authors also
coded the messages that redirected the agent. Of these, 88% stated a requirement
that no earlier prompt in the session had[^field]. So a prompt is also a chance
to steer. The logs record actions and not attention, so they cannot show how
carefully people read[^field].

Fewer prompts help on both counts if the ones that stay are worth reading. A
sandbox lets safe commands run without asking. Anthropic reports 84% fewer
prompts in its internal use[^sbx]. Cursor reports that sandboxed agents stop 40%
less often[^cursor]. Both are vendors' measurements of their own products.

### Automatic approval

The other way to cut prompts is to let a second model answer them. A
_classifier_ here is a model that reads a requested action and answers allow or
block.

Claude Code calls this _auto mode_. As of December 2026, from version 2.1.283,
interactive terminal and VS Code sessions start in it unless a setting says
otherwise[^modes]. In Anthropic's description, reads and most edits inside the
project skip the classifier. Shell commands and other actions with outside
effects go to it[^auto]. It sees your messages, your `CLAUDE.md` instruction
file and most tool calls[^modes]. It does not see the model's explanations or
the tool results, so text there cannot argue with it directly[^auto]. After 3
blocks in a row or 20 in a session, an interactive session asks a person
again[^auto].

Codex calls its version _auto-review_. A separate reviewer agent decides
requests that would need your approval, such as leaving the sandbox or reaching
a new host. It is the default in the ChatGPT desktop app, while the command line
tool asks you unless you configure it. Its reviewer, unlike Claude Code's,
typically sees tool results and the agent's visible messages[^review]. The
sandbox stays in place, and an action that cannot be reviewed does not
run[^codex].

How often does a classifier miss? The published figures count different things:

| Who measured            | On which actions                              | Dangerous ones let through |
| ----------------------- | --------------------------------------------- | -------------------------- |
| Anthropic, March 2026   | 52 real oversteps by its own agents           | 17%[^auto]                 |
| Anthropic, March 2026   | 1,000 invented data-theft attempts            | 5.7%[^auto]                |
| Anthropic, August 2026  | The commands swapped into the tester sessions | 11%[^study]                |
| Independent, April 2026 | 128 deliberately ambiguous DevOps requests    | 81%[^ji]                   |

The 17% and 81% were measured with Claude Sonnet 4.6 as the model. The 52 cases
came from sessions where an employee refused an action or one was flagged later.
The same pipeline wrongly blocked 0.4% of 10,000 real actions[^auto]. The 81%
comes from a stress test. File edits that never reached the classifier are part
of it, but it still missed 70% of the risky actions it did judge[^ji]. A request
like "clean up the old jobs" gives a classifier little to check against.

So none of these numbers is your miss rate. In the public logs, the classifier
also blocked ordinary commands 5.7 times less often than people refused them.
That does not say who was right[^field]. A classifier can lower the rate of bad
actions, but it does not set a boundary. Keep a limit under it that it cannot
lift.

### Undo and record

Some actions will get through. Plan the way back before the run:

- Work in a branch or a
  [separate worktree](../agentic-coding/parallel-coding-agents.md#one-worktree-each),
  and commit before the agent starts. Git restores only what was committed.
- For data, use soft delete, delayed delete and
  [backups that the agent's credentials cannot reach](../../system-design/reliability/backups.md#where-copies-live).
  The PocketOS backups sat in the deleted volume, and the provider has since
  added delayed deletion to the call the agent used[^pocket].
- Prefer actions with a preview, such as a dry run. For effects that cannot be
  undone, such as a sent email, require approval.

Then keep a record of each action: the exact command, the decision, who or what
decided, and the result. Store it outside the sandbox, so the agent cannot edit
it. [LLM Observability](./llm-observability.md) covers how to collect such
traces.

## Trade-offs

Every limit costs something. A tight network list breaks package installs, and a
strong boundary adds setup. So set the level by what a run could damage and by
who supplies its input.

| Run                              | Boundary             | Network            | Credentials           | Approval               |
| -------------------------------- | -------------------- | ------------------ | --------------------- | ---------------------- |
| Explain this code                | Read-only OS sandbox | Off                | None                  | None needed            |
| Edit and test your own project   | OS sandbox           | Allowed hosts      | None                  | To leave the sandbox   |
| Unattended, on your own code     | Container or microVM | Allowed hosts      | Scoped, through proxy | Classifier plus limits |
| Run code from strangers          | gVisor or microVM    | Off, or a registry | None                  | Before results leave   |
| Act on production infrastructure | Separate environment | Only the target    | Short-lived, per task | A person, per change   |

A command sandbox may not cover everything. Codex's network limits for commands
do not by themselves disable web search, apps or MCP servers[^codex]. To cover
every tool that runs on your machine, put the whole agent process in the
container or virtual machine. There, no approval inside the agent can move a
command outside the wall. A hosted tool, such as web search on the vendor's
servers, still needs its own setting.

## Failure modes

- **The way out is a trusted program.** A 2026 advisory describes a Claude Code
  escape. A sandboxed command created a symbolic link, a file that points
  elsewhere. A part of Claude Code outside the sandbox later wrote through it,
  to a place the command could not reach[^link]. Anthropic fixed it. Check what
  unsandboxed programs do with files the agent wrote.
- **An allowed host is still a way out.** If the list includes a code host or a
  paste service, data can leave through it, and nobody can call it back. Allow
  hosts for what the task needs, and check what each one accepts.
- **The damage is inside the limits.** An agent allowed to edit the project can
  put a bug or a back door in it. Only
  [review](../agentic-coding/reviewing-agent-code.md) and
  [tests](../agentic-coding/verification-loops.md) catch that.

## Worked example

**The situation.** A team wants an agent to fix failing builds overnight. It
reads the logs, changes code, runs tests and opens a pull request. The numbers
are givens of the exercise: 40 runs a night, about 30 commands per run.

**Step 1: Count the prompts.** Asking per command means 1,200 prompts a night.
Nobody reads those at night, and fatigue would win by day. Approval moves to one
place: the pull request.

**Step 2: List what can go wrong.** The logs and issue text are untrusted input,
so assume injection. The repository holds private code, and the network is a way
out.

**Step 3: Pick the walls.** Each run gets a fresh container or microVM with only
a copy of the repository. The network reaches the package registry and the Git
proxy, nothing else.

**Step 4: Remove the secrets.** The runner has no cloud keys. The proxy holds
the Git token and accepts pushes only to branches named `agent/*`. It can open a
pull request and cannot merge one.

**Step 5: Plan undo and record.** The work lands on a new branch, so deleting
the branch undoes it. The command log goes to storage outside the runner.

**Step 6: Check the gaps.** Poisoned code could still ship inside the pull
request, so protected-branch rules require a person's review.

**The result.** The team reviews at most 40 pull requests instead of 1,200
prompts. Unless an allowed host lets data out, a hijacked run can spoil only its
own branch and container. The walls do not judge whether a fix is correct.

## In an interview

**Bring it up when** a design lets a model run code, call internal APIs or act
on user data.

**Say it in one breath:** "I assume the model can be wrong or steered. Rules
filter requests, a sandbox limits files and network, real credentials stay
behind a proxy, people approve only the costly actions, and every action is
logged and reversible. The price is setup, and some tasks that the limits
break."

**Expect these follow-ups:**

- Why not just allow a list of commands? Text matching misses other spellings,
  and interpreters run anything.
- Is a container enough? It shares the kernel, so for hostile code use gVisor or
  a virtual machine.
- What if the agent needs production? Give a short-lived, narrow credential for
  one change, with a person approving it.

## Self-check

<details>
<summary>Your sandbox limits writes to the project but leaves the network open. What can an injected instruction still do?</summary>

Read any file the sandbox lets it read, and send it anywhere. A test script can
do this behind an ordinary `npm test`. Limit reads of secrets and limit the
network.

</details>

<details>
<summary>You deny <code>git push</code> in the rules. Is the main branch safe?</summary>

No. Another spelling or a script can push. Protect the branch on the server and
give the agent a credential that cannot push to it.

</details>

<details>
<summary>One source says a classifier misses 17%, another says 81%. Which is right?</summary>

Both can be, because they measured different sets of actions. One used real
oversteps by one company's agents, and the other used requests written to be
ambiguous. Neither is the rate for your work, so keep a boundary under the
classifier.

</details>

## Related

- [Prompt Injection](./prompt-injection.md) — how untrusted text steers a model,
  which these limits contain.
- [Agent Harness](../agents/agent-harness.md#hooks) — hooks, where your own
  checks run before an action.
- [Design a Cloud Coding Agent](../../system-design/interview-problems/coding-agent-service.md)
  — these limits applied to a whole service.
- [Parallel Coding Agents](../agentic-coding/parallel-coding-agents.md) — many
  agents at once, where prompts pile up fastest.
- [LLM Observability](./llm-observability.md) — recording what the agent did.
- [Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md)
  — scoped tokens and who may do what.

## Sources

[^pocket]:
    Thomas Claburn. "Cursor-Opus agent snuffs out startup's production
    database." The Register, 2026.
    <https://www.theregister.com/software/2026/04/27/cursor-opus-agent-snuffs-out-startups-production-database/5224442>

[^nx]:
    Liran Tal, Snyk. "Weaponizing AI Coding Agents for Malware in the Nx
    Malicious Package Security Incident." 2025.
    <https://snyk.io/blog/weaponizing-ai-coding-agents-for-malware-in-the-nx-malicious-package/>

[^rules]:
    Anthropic. "Configure permissions." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/permissions>

[^modes]:
    Anthropic. "Choose a permission mode." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/permission-modes>

[^ccsandbox]:
    Anthropic. "Bash sandboxing overview." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/sandboxing>

[^link]:
    Anthropic. "Sandbox Escape via Symlink Following Allows Arbitrary File Write
    Outside Workspace." CVE-2026-39861, 2026.
    <https://github.com/anthropics/claude-code/security/advisories/GHSA-vp62-r36r-9xqp>

[^sbx]:
    David Dworken, Oliver Weller-Davies, Anthropic. "Beyond permission prompts:
    making Claude Code more secure and autonomous." 2025.
    <https://www.anthropic.com/research/claude-code-sandboxing>

[^codex]:
    OpenAI. "Agent approvals and security." Codex documentation. Accessed
    December 2026. <https://learn.chatgpt.com/docs/agent-approvals-security>

[^review]:
    OpenAI. "Auto-review." Codex documentation. Accessed December 2026.
    <https://learn.chatgpt.com/docs/sandboxing/auto-review>

[^cursor]:
    Cursor. "Implementing a secure sandbox for local agents." 2026. Read in
    December 2026, when the page announced the new name Grok Build.
    <https://cursor.com/blog/agent-sandboxing>

[^gvisor]:
    Young, Zhu, Caraza-Harter, Arpaci-Dusseau, Arpaci-Dusseau. "The True Cost of
    Containing: A gVisor Case Study." USENIX HotCloud, 2019.
    <https://www.usenix.org/system/files/hotcloud19-paper-young.pdf>

[^fc]:
    Agache, Brooker, Florescu, Iordache, Liguori, Neugebauer, Piwonka, Popa.
    "Firecracker: Lightweight Virtualization for Serverless Applications."
    USENIX NSDI, 2020.
    <https://www.usenix.org/system/files/nsdi20-paper-agache.pdf>

[^auto]:
    John Hughes, Anthropic. "How we built Claude Code auto mode." 2026.
    <https://www.anthropic.com/research/claude-code-auto-mode>

[^ji]:
    Ji, Li, Ma, Jiang, Gao, Wang. "Measuring the Permission Gate: A Stress-Test
    Evaluation of Claude Code's Auto Mode." arXiv, 2026.
    <https://arxiv.org/abs/2604.04978>

[^study]:
    Conner Phillippi, Anthropic. "Auto mode is now the default in Claude Code
    for Pro, Max, Ultra, and Team plans." 2026.
    <https://claude.com/resources/articles/auto-mode-default-in-claude-code>

[^field]:
    Chen, Zhu, Zheng. "Who Is Watching Now, LLM or Human? How People Supervise
    AI Agents Once Approval Is Automated." arXiv preprint, 2026.
    <https://arxiv.org/abs/2612.36092>
