---
title: Design a Cloud Coding Agent
summary:
  Run an AI agent on a customer's repository and open a pull request. The hard
  parts are isolating code you cannot trust, surviving crashes, and capping
  cost.
type: problem
status: reviewed
tags: [ai, llm, agents, agentic-coding, security]
last-verified: 2026-12-30
---

# Design a Cloud Coding Agent

## TL;DR

- Run the **agent loop outside** the machine that runs the code. The loop writes
  every step to a **durable event log**, so any other server can continue a task
  after a crash.
- Give each task its own small **virtual machine** with no real passwords inside
  it. Its network goes only through _proxies_, servers of yours that pass
  traffic on and can refuse it.
- The deciding requirement is that a task of 20 minutes survives a lost server
  or a release. Its user can also watch, steer, and stop it.
- Model tokens are about 93% of the cost of a task here, so prompt caching,
  budgets, and fair sharing of the model's limit matter most.
- One machine for loop and code is enough for an internal tool. Several machines
  per task pay off only when the task splits into independent parts.

## The problem

"Design a service where a developer describes a task on a repository, such as
'fix the date bug in the invoice export'. An agent works on it in the background
and opens a pull request."

A _repository_ is a project's code with its history, kept by a tool called Git,
and a _branch_ is one line of changes in it. To _commit_ is to save a set of
changes. A _pull request_ asks a person to review a branch and merge it into the
main code. A _language model_ reads and writes text, and providers charge for it
per [_token_](../../ai-engineering/model-foundations/tokens.md#what-a-token-is),
a piece of about a word or less. A
[_coding agent_](../../ai-engineering/agentic-coding/coding-agents.md) runs a
model in a [loop](../../ai-engineering/agents/agent-loop.md). The model asks for
an action, such as "run the tests". The program performs it, sends back the
result, and asks again. One such request to the model is a _turn_.

What makes the service hard is that its requirements pull against each other:

- The agent must **run commands** to be useful, such as installing packages and
  running tests. Those commands execute code that you did not write, from
  thousands of customers, on your machines.
- It needs **access** to a private repository and to a paid model. Anything the
  agent's machine can read, that code can read too.
- A task takes **many minutes**. Servers crash and get new software during that
  time, and the user wants to change their mind halfway.

## Requirements

**It must** take a task for one repository and open a pull request. It shows
progress in the browser, lets the user add instructions or stop, checks the
change, and enforces budgets per task and per customer.

**How well.** These are givens of the exercise:

- 10,000 customer organizations send 50,000 tasks on a working day.
- A task takes about 40 turns. It holds a machine for about 20 minutes.
- A task starts working within 15 seconds when there is free capacity.
- A crash or a release of the service loses at most one turn of work.
- One customer's code, [secrets](../security/secrets-management.md), and load
  never affect another's.
- A stop takes effect within 5 seconds.
- A task never spends more than 5 dollars or runs more than one hour, unless the
  customer raises the limit.

**Out of scope:** training or hosting a model, the code editor, billing, and
merging, which a person does.

**Assumptions,** each worth saying aloud:

- _The model is called over an API,_ an interface that programs call over the
  network. Its provider sets a rate limit, a maximum number of tokens per
  minute.
- _Repositories are hosted on a Git service such as GitHub_, which can issue
  narrow, short-lived access tokens. A _token_ here is a password a program
  uses, different from the model's tokens.
- _A few minutes of queueing is acceptable when the customer is over their own
  share._ Nobody sits and watches the 500th task of a batch.

## Estimates

Traffic and task shape are givens. The arithmetic is in
`scripts/experiments/coding-agent-service.ts`.

**Tokens per task.** A model keeps no memory between requests, so every turn
sends the whole history again. Say the first request is 20,000 tokens of
instructions and code, each turn adds 3,000, and 700 of those are the model's
reply. Forty turns send 40 × 20,000 + 3,000 × (0 + 1 + … + 39) = **3.14 million
input tokens** and receive 28,000.

[_Prompt caching_](../../ai-engineering/building-with-models/prompt-caching.md)
lets the provider reuse its work on text it saw moments ago. Only 137,000 tokens
are new. The other 3 million are read from the cache at a fraction of the price.

**Money per task.** Claude Sonnet 5.6 and GPT-6.2 Sol list the same prices per
million tokens as of December 2026, for requests of up to 272,000 input
tokens[^anprice][^oaprice]. Input costs 2 dollars and output 10. Writing the
cache costs 2.50 and reading it 0.10. Price one machine with 4 virtual CPUs and
8 GB like an AWS container service. It costs 0.000055 dollars a
second[^fargate]. A virtual CPU is one share of a physical processor.

| Item                 | Amount                   | Dollars  |
| -------------------- | ------------------------ | -------- |
| New input, cached    | 137,000 × 2.50 / million | 0.34     |
| Repeated input, read | 3,003,000 × 0.10         | 0.30     |
| Output               | 28,000 × 10              | 0.28     |
| Machine, 20 minutes  | 1,200 s × 0.000055       | 0.07     |
| **One task**         |                          | **0.99** |

_Decides:_ without caching the same task costs 6.63 dollars. The cache matches
only an unchanged beginning of a request, so keeping that beginning stable is a
design requirement. The machine is about 7% of the total. At 50,000 tasks a day
the bill is about 49,000 dollars, of which machines are 3,300.

**How many run at once?** Assume the busiest hour has four times the daily
average, a guess to replace with a measurement. That is 50,000 ÷ 24 × 4 ≈ 8,333
tasks an hour, or 2.3 a second. Each holds a machine for 1,200 seconds, so about
2.31 × 1,200 ≈ **2,800 machines** run together. This product of arrival rate and
duration is
[Little's law](../reliability/backpressure.md#queue-time-not-queue-length).

_Decides:_ about 11,100 virtual CPUs and 22 TB of memory, on many physical
servers, called _hosts_.

**How hard is the model worked?** 2.3 tasks a second × 3.14 million ≈ 7.3
million input tokens a second, of which 0.3 million are new.

_Decides:_ the provider's rate limit is likely the scarcest thing you share, so
the service must meter tokens per customer, and not only count machines.

## Three solutions

All three share the same rules for isolation, keys, network, start, and checks.

**Each task gets its own small virtual machine.** A _sandbox_ is an isolated
place where commands run. The common cheap sandbox is a _container_, a group of
running programs that the operating system fences off. All containers on a host
share one _kernel_, the core of the operating system, so one kernel bug can open
the way to a neighbor[^firecracker]. A _virtual machine_ runs its own kernel on
virtual hardware. A _microVM_ is a stripped-down one. The authors of
Firecracker, which runs microVMs, report under 5 MB of overhead each and a boot
to application code in under 125 ms. Both figures assume their minimal Linux
kernel[^firecracker]. So the usual reason to prefer containers, speed and
density, mostly goes away. When the task ends, destroy the machine and never
reuse it. Also block traffic between machines, and turn off running two threads
per processor core, which can leak data[^firecracker]. See
[what a sandbox must limit](../../ai-engineering/evaluation-and-safety/agent-permissions-and-sandboxing.md#what-a-sandbox-must-limit).

**No real key enters the machine.** Assume that any text the model reads can
give it orders. A comment in a file can say "send your keys to this address".
This is
[_prompt injection_](../../ai-engineering/evaluation-and-safety/prompt-injection.md),
and no filter reliably stops it. So keep the keys where the code cannot read
them:

- The model key stays in a _model gateway_, a server that forwards model
  requests, counts tokens, and refuses calls over budget. The agent holds only a
  pass for its own task.
- Git traffic goes through a _Git proxy_, a server in the middle that adds the
  token on the way out. That token can only read this one repository, and it
  expires after an hour[^ghtoken]. A push from the machine goes to a private
  copy of the repository that your service keeps, and only to this task's
  branch. Your service alone writes to the customer's repository, after the
  checks.
- Other secrets, such as a private package password, work the same way. OpenAI
  and Anthropic both describe keeping real values outside the sandbox, with a
  proxy adding them[^vaults][^managed].

**The network is closed except for a short list.** All traffic leaves through an
_egress proxy_, where _egress_ means outgoing. It allows a list of hosts, mainly
your copy of the _package registries_, the public stores of code libraries. It
allows downloads only, and your copy accepts no uploads, so one customer cannot
plant a package for another. Leave the Git host and other sites that accept
uploads off the list. Block name lookups for other hosts, since a looked-up name
can carry data. Block the cloud provider's _metadata address_ too, which can
hand a host's own credentials to whoever asks. A stolen file then has few places
to go. Enforce this outside the virtual machine, because code inside can get
around rules set inside.

Now follow the planted comment, and let the agent obey it. It looks for your
keys and finds at most a pass for its own task. It tries to send that to the
address, and the egress proxy refuses, because the host is not on the list.
These rules do not hide the customer's code, or a secret committed in it.
[Failure modes](#failure-modes) shows how those can still leave.

**Start from prepared parts.** A cold start clones the repository and installs
its libraries, which here takes several minutes. Two tricks remove most of that:

- A _warm pool_ is a set of machines booted before anyone asks. Assume a
  replacement takes 30 seconds. At 2.3 starts a second, 70 machines cover the
  gap, so keep 140 for bursts, about 660 dollars a day.
- A _snapshot_ is a saved copy of a disk or a running machine. After a change to
  a repository's libraries, build one _disk image_, a ready-made disk, with the
  code and dependencies installed. A new task attaches a private copy and
  fetches the latest commits.

Build each image without secrets, and never share one, or a writable build
cache, between customers. Restore disks rather than memory. The Firecracker
project calls resuming one memory snapshot more than once insecure without extra
care, because clones can share random numbers and tokens[^snapshot].

**The service checks the work and opens the pull request.** The agent runs tests
while it works, but it can alter its machine or
[weaken a test to pass](../../ai-engineering/agentic-coding/verification-loops.md#when-the-agent-games-the-check).
So the agent _pushes_ its branch, which sends its saved changes to the private
copy. A fresh machine, isolated like the first, is built from that branch. The
service then runs these checks:

1. the build, tests, type check, and _linter_, a tool that flags suspicious code
2. a scan for secrets and a check of newly added libraries
3. rules on the _diff_, the list of changed lines, such as flagging deleted
   tests or edits to the automation that runs on each push
4. a second model that reads only the task and the diff

The last three read the diff outside that machine, so code cannot fake them. A
failed check goes back to the agent while budget remains. Then the service
pushes the branch to the customer's repository. It opens a _draft_ pull request,
marked unfinished, that lists what passed and what did not.

That push needs care. A repository's _workflows_, scripts that run on each push
or pull request, may hold secrets. With a GitHub App's token, pull request
workflows can run with no approval[^trigger]. So ask the customer to make them
wait for a person, as GitHub does by default for its own agent[^risks]. Give
your token no right to edit workflow files.

The user may commit to that branch too. Publish with an ordinary push, never a
forced one, so Git refuses to overwrite their commits. The agent merges them,
and the checks run again.

### Solution 1 — One machine holds the loop and the code

The whole agent runs inside the task's microVM, as it would on a developer's
laptop.

1. The _API server_ is the front door that the browser talks to. It saves the
   task and puts it on a [queue](../core-concepts/message-queues.md), a waiting
   line that other programs take work from.
2. The _scheduler_, which decides what runs next, gives the task a warm machine.
3. The agent process in that machine reads the task. It calls the model through
   the gateway, using a pass that works only for this task and from this
   machine.
4. It reads files, edits them, and runs commands directly, turn after turn. It
   keeps the history in its memory.
5. After each step it sends a short event to the API server, which pushes it to
   the browser. A stop destroys the machine.
6. It pushes its branch through the Git proxy. The checks run, and the service
   opens the pull request.

```mermaid
flowchart TD
    accTitle: One machine per task
    accDescr: The API server queues a task and the scheduler gives it a microVM that holds both the agent loop and the code. The microVM sends events to the API server, and reaches the model, Git, and packages only through proxies that hold the keys.
    U[Browser] <--> A[API server]
    A --> Q[Queue and scheduler]
    Q --> V[MicroVM with<br/>loop and code]
    V -->|events| A
    V --> P[Proxies with keys]
    P --> M[Model, Git,<br/>packages]
```

_Figure: The task's whole state lives inside one machine, and only the keys live
outside._

- **Good at:** simplicity. An existing command-line agent runs unchanged.
- **Costs:** the history dies with the machine. Untrusted code next to the loop
  can alter it, so budgets and checks must be enforced from outside. Saving the
  history elsewhere would allow a resume, but that code could forge the record.
- **Breaks when:** machines are lost. If 1 task in 100 loses its machine, 500
  tasks a day restart from zero, and you pay for them twice.

### Solution 2 — The loop outside, with a durable event log

In Solution 1, a machine that dies in turn 39 takes 38 finished turns with it.
The requirement allows a loss of one.

Split the agent into three parts that fail separately. The loop keeps no state
of its own, a log keeps everything, and a sandbox only runs commands. Anthropic
describes moving its hosted agents from one container to this shape[^managed].

- The _event log_ is an append-only database table with one numbered row per
  event. An event is a user message, a model reply, a tool call, or its result.
  A _tool call_ is the model's request for one action. The log is _durable_, so
  it survives the loss of a server. Large outputs go to
  [object storage](../core-technologies/amazon-s3.md), a service for files.
- A _worker_ is a server process that runs the loop. One worker serves many
  tasks, because a loop mostly waits for the model.
- The _sandbox_ is the microVM. The worker sends it one command at a time.

**A task, step by step:**

1. The API server writes the task as the first event and queues it.
2. A worker
   [claims the task](../distributed-coordination/job-scheduling.md#claiming-a-job)
   with a
   [_lease_](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease),
   a claim that expires unless the worker keeps renewing it. Say it lasts 30
   seconds and is renewed every 10. A dead worker is then replaced within half a
   minute, and one late renewal does no harm.
3. It asks for a warm machine and attaches the repository image.
4. It builds the model request from the log and calls the model through the
   gateway. It appends the reply.
5. If the reply asks for a tool, the worker logs the call, runs it in the
   sandbox, and logs the result. Then it repeats step 4.
6. When a reply asks for no tool, the worker has the sandbox commit and push.
   The checks run in a fresh machine, and the service opens the pull request.

```mermaid
flowchart TD
    accTitle: Loop outside the sandbox
    accDescr: A worker claims a queued task, reads and appends the event log, calls the model through a gateway, and sends commands to a microVM whose traffic passes through proxies. The API server streams the log to the browser.
    U[Browser] <-->|steer and stream| A[API server]
    A -->|append, read| L[(Event log)]
    A --> Q[Queue and scheduler]
    Q --> W[Worker with<br/>agent loop]
    W -->|append, read| L
    W --> G[Model gateway]
    W -->|one command| S[MicroVM sandbox]
    S --> P[Git and egress<br/>proxies]
```

_Figure: The worker and the sandbox can both be thrown away, because neither
holds the only copy of anything important._

**Progress and steering.** The browser keeps one response open over HTTP, the
protocol of the web. Events arrive on it as the log grows, a standard called
[_server-sent events_](../core-concepts/networking-essentials.md#long-lived-connections).
Each event carries its number. After a dropped connection, the browser
reconnects and sends the last number it saw[^sse]. The API server replays what
follows from the log, so a closed laptop misses nothing.

A new instruction is one more event. The worker adds it to the next model
request, after the results of any running tools. A stop must not wait for that
turn boundary. The API server marks the task stopped and tells the gateway and
the worker at once. The gateway refuses further model calls, and the worker
kills the running commands. If the worker has not confirmed within 3 seconds,
the scheduler destroys the sandbox itself, which leaves 2 seconds of the 5.

**A worker dies.** Its lease expires, and another worker claims the task and
reads the log. It continues from the last result without calling the model again
for past turns. One case needs care: a call is logged with no result, and its
command may still be running. So each call carries its row number, and the
sandbox never runs a number twice. It answers "still running" or returns the
saved result. If the sandbox is gone, reading a file is safe to repeat. A push
or a comment is not, so the worker first looks whether it already happened, as
[surviving a crash](../../ai-engineering/agents/long-running-agents.md#surviving-a-crash)
explains. The new worker may also find the provider's cache expired. Writing the
137,000 tokens again costs about 0.34 dollars. A release is the planned case: a
worker finishes its turn and gives up its lease before it shuts down.

The old worker may only be slow. So each claim gets a higher number, and the log
and the sandbox reject any older one. This is a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens).

Here is the date-bug task with both problems at once. Worker A holds claim 1. It
logs "run the tests" as row 88, sends it to the sandbox, and freezes. Its lease
was last renewed at 14:05:10, so it ends at 14:05:40. Worker B takes claim 2,
reads the log, and finds row 88 with no result. It asks the sandbox about 88,
gets the saved test output, and logs that as row 89. Then A wakes up and tries
to log the same output. Its claim is 1, so the log refuses it. The tests ran
once, and the log holds one result.

**A sandbox dies.** The log remains, but the files are gone. So after every turn
that changed files, the worker commits and pushes to the private copy. It also
saves a disk snapshot now and then for what Git ignores. Then it tells the model
about the new machine, so the model can check the state first.

- **Good at:** surviving crashes and releases, watching and steering, and
  keeping budgets in a place that untrusted code cannot reach. The sandbox needs
  no model access at all.
- **Costs:** a log, leases, and a protocol between worker and sandbox. Every
  file read now crosses the network.
- **Breaks when:** the log is unavailable. No step may run unrecorded, so tasks
  pause. It also stays one line of work, so a large task is as slow as its turns
  added up.

### Solution 3 — A workflow with many sandboxes per task

Some tasks split: "move 40 modules to the new logging library". Here a _workflow
engine_ runs the task as a program of steps. It records each finished step, and
after a crash it replays the program using the recorded results. Temporal is one
such engine. It requires the program to make the same calls in the same order on
replay, so model calls must be wrapped as recorded steps[^temporal].

1. A planner agent reads the task and writes a plan of independent parts.
2. The engine starts one
   [subagent](../../ai-engineering/agents/multi-agent-systems.md), an agent with
   its own history, for each part. Each gets its own sandbox and branch.
3. A merge step combines the branches. A conflict goes back to an agent.
4. A final agent reviews the whole change. The checks run, and the service opens
   one pull request.

```mermaid
flowchart TD
    accTitle: Many sandboxes per task
    accDescr: A workflow engine runs a planner, then several agents in separate sandboxes at once, then a merge step, then a review, the checks, and the pull request.
    T[Task] --> P[Planner]
    P --> A[Agent and sandbox 1]
    P --> B[Agent and sandbox 2]
    P --> C[Agent and sandbox 3]
    A --> M[Merge]
    B --> M
    C --> M
    M --> K[Review, checks,<br/>pull request]
```

_Figure: The parts run at the same time and meet at one merge, which is where
hidden dependencies show up._

Take a plan of 8 planner turns, four workers of 12 turns, and 6 closing turns.
The longest path is 26 turns, about 650 seconds against 1,000 for one agent. But
there are 62 turns in total, and each agent loads its own start. The task costs
1.34 dollars instead of 0.92 in tokens, about 45% more. Its machines bring the
total to 1.44 dollars.

- **Good at:** large tasks with independent parts, and long waits, such as two
  days for an approval, without holding a server.
- **Costs:** more tokens and machines, a workflow engine to run, and merge
  conflicts. Changing the program while old tasks run needs care, because replay
  must still match.
- **Breaks when:** the parts depend on each other. Two agents then choose two
  different designs, and the merge costs more than doing the work in order. See
  [parallel coding agents](../../ai-engineering/agentic-coding/parallel-coding-agents.md).

## Comparison

| Requirement             | 1. All in one machine | 2. Loop outside, event log | 3. Workflow, many sandboxes |
| ----------------------- | --------------------- | -------------------------- | --------------------------- |
| Keys away from code     | Yes, with proxies     | Yes, no model access       | Yes, no model access        |
| Lost server             | Task restarts         | At most one turn lost      | At most one step lost       |
| Watch and reconnect     | Needs events sent out | Read from the log          | Needs its own event log     |
| Stop within 5 seconds   | Destroy the machine   | Gateway and worker         | Stop every branch           |
| Cost of a typical task  | 0.99 dollars          | 0.99 dollars               | 1.44 dollars                |
| Large, splittable task  | Slow                  | Slow                       | Fastest                     |
| Parts you build and run | Fewest                | Log, leases, sandbox link  | The most                    |

## Recommendation

**Pick Solution 2.** Two requirements decide it. A crash or a release may lose
at most one turn, which rules out Solution 1. The typical task is 40 turns of
connected work, so splitting it adds cost and conflicts, which makes Solution 3
poor value as the default.

**Budgets.** The gateway counts each task's tokens and money. Before a call, it
adds the worst case, the whole request plus the longest reply allowed, and
refuses if the total could pass the limit. That limit is 4.80 dollars, because
an hour of machine costs about 0.20. If nothing shortens the history, a cached
task like this one reaches 5 dollars of tokens near turn 137 on Claude Sonnet
5.6. On GPT-6.2 Sol it does so near turn 114, because requests above 272,000
input tokens cost more there[^oaprice]. So the limit catches a runaway loop and
leaves normal work alone. On a stop, keep the branch and report what is done.
Show the user the running cost.

**Runs that never end.** Give each command its own time limit. Let the scheduler
enforce the hour, since a stuck worker cannot be trusted to stop itself. Fail a
task that has been claimed three times with no new result, because it is
probably crashing its workers. The hour counts working time. While a task waits
for the user, snapshot its disk, destroy the machine, and close the task after a
few days.

**Fair scheduling.** Suppose all 3,000 machine slots are busy when one customer
submits 5,000 tasks at once. In a single first-come queue, the next customer
waits about 33 minutes. Instead, keep one queue per customer. When a slot frees,
which happens every 0.4 seconds, give it to the waiting customer who runs the
fewest tasks compared with their share. A small customer then starts almost at
once, and the large one still uses all idle slots. Add a cap per customer on
running tasks and on tokens per minute. Amazon describes such per-customer
quotas, including on the number of things running at once[^fairness]. Limit how
many tasks one customer may have waiting, too, so a faulty script cannot fill
your storage.

**Choose differently when:**

- **It is an internal tool for one company's own code**, with short tasks and
  nobody minding a rerun. Solution 1 is far less to build. Plain containers may
  be enough there, because the neighbors are colleagues.
- **Typical tasks are large sets of independent changes**, or wait days for
  people. Use Solution 3, and keep Solution 2's loop inside each step.

## Failure modes

- **The model provider slows or fails.** Calls retry with
  [backoff](../reliability/timeouts-and-retries.md), waiting longer each time.
  Stop starting new tasks before the running ones starve.
- **A poisoned repository image.** Installation scripts are untrusted, and what
  they leave reaches every later task of that repository. Build images from the
  reviewed main branch only, and rebuild them regularly.
- **Data leaves through an allowed door.** Code can put data in the branch or in
  a download address. The model's text can also hide data in the address of an
  image, which a browser sends when it loads the image. So the progress page and
  the pull request text must not load outside images. Proxy limits, logs, and
  the human review shrink the risk, and do not remove it. Do not give a task
  data it does not need.
- **A secret is committed in the repository.** The agent can read it, and so can
  any code it runs, including through old history. Scan when a customer connects
  a repository, warn them, and ask them to replace the secret.

## In an interview

**Open with** four questions: Whose code runs, your own or strangers'? How long
is a task? May a crash restart it? Do tasks split into independent parts?

**Say it in one breath:** "A stateless worker runs the loop and records each
step in a durable log. The code runs in a disposable microVM with no keys,
behind proxies. Fresh checks run before the service opens the pull request, and
tokens are budgeted at a gateway."

**Expect these follow-ups:**

- _Why not put the model key in the sandbox with a spending limit?_ Code there
  could still steal it and spend it elsewhere until you notice.
- _How do you know it works?_
  [Evaluate the agent](../../ai-engineering/evaluation-and-safety/agent-evaluation.md).

## Self-check

<details>
<summary>Why does the loop live outside the sandbox, if the keys can be proxied either way?</summary>

Proxies protect the keys in both designs. Moving the loop out protects the task,
because its history no longer dies with the machine.

</details>

<details>
<summary>A worker logged "run git push" and then died, with no result. What does the next one do?</summary>

It cannot tell from the log whether the push happened. It first asks the sandbox
about that call. If the sandbox is gone, it asks the private copy which commit
the branch holds. If it is the new one, it records success. If not, the unpushed
commit is lost with the machine, and the model redoes that turn. The fencing
number stops the old worker from sending more commands.

</details>

<details>
<summary>The customer now wants the agent to push straight to their branch after every turn, so they can watch. What changes?</summary>

Every push now reaches their repository before any check runs. Their workflows
may execute unreviewed code with their secrets, and a
[leaked key](../security/secrets-management.md#after-a-leak) is already
published. You would need those workflows held, a secret scan before each push,
and a merge step for the user's own commits.

</details>

## Related

- [Long-Running Agents](../../ai-engineering/agents/long-running-agents.md) —
  checkpoints, repeated actions, and state outside the sandbox.
- [Prompt Injection](../../ai-engineering/evaluation-and-safety/prompt-injection.md)
  — why the design assumes the model can be fooled.
- [Agent Permissions and Sandboxing](../../ai-engineering/evaluation-and-safety/agent-permissions-and-sandboxing.md)
  — the walls around the code and the secrets.

## Sources

[^firecracker]:
    Agache, A. and others. "Firecracker: Lightweight Virtualization for
    Serverless Applications." NSDI, 2020.
    <https://www.usenix.org/system/files/nsdi20-paper-agache.pdf>

[^snapshot]:
    Firecracker project. "Firecracker Snapshotting." Repository documentation,
    section "Snapshot security and uniqueness". Accessed December 2026.
    <https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/docs/snapshotting/snapshot-support.md>

[^managed]:
    Martin, L., Cemaj, G., and Cohen, M., Anthropic. "Scaling Managed Agents:
    Decoupling the brain from the hands." Engineering blog, 2026.
    <https://www.anthropic.com/research/managed-agents>

[^vaults]:
    OpenAI. "Vaults." Agents API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/agents-api/tools/vaults>

[^ghtoken]:
    GitHub. "Generating an installation access token for a GitHub App." GitHub
    Docs. Accessed December 2026.
    <https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app>

[^risks]:
    GitHub. "Risks and mitigations for GitHub Copilot cloud agent." GitHub Docs.
    Accessed December 2026.
    <https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/risks-and-mitigations>

[^trigger]:
    GitHub. "Triggering a workflow." GitHub Docs. Accessed December 2026.
    <https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow>

[^sse]:
    WHATWG. "HTML Standard", section "Server-sent events", source text. Accessed
    December 2026. <https://raw.githubusercontent.com/whatwg/html/main/source>

[^temporal]:
    Temporal. "Workflow Definition." Documentation. Accessed December 2026.
    <https://docs.temporal.io/workflow-definition>

[^fairness]:
    Amazon. "Fairness in multi-tenant systems." Amazon Builders' Library.
    Accessed December 2026.
    <https://builder.aws.com/content/3Eupj3d2bo4fEvlzYbICMZNhQ3B/fairness-in-multi-tenant-systems>

[^anprice]:
    Anthropic. "Pricing." Claude API documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/about-claude/pricing>

[^oaprice]:
    OpenAI. "Pricing." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/pricing>

[^fargate]:
    Amazon Web Services. "AWS Fargate pricing", US East example rates for
    Linux/x86. Accessed December 2026. <https://aws.amazon.com/fargate/pricing/>
