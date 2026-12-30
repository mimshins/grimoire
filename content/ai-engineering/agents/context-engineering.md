---
title: Context Engineering
summary:
  Choosing what a model reads on each step, so that an agent gets what it needs
  without paying for, or being misled by, everything else.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [context management]
terms:
  Context budget: "#the-context-budget"
  Progressive disclosure: "#loading-on-demand"
  Tool search: "#loading-on-demand"
  Context poisoning: "#poisoned"
requires:
  - ./agent-loop.md
  - ../model-foundations/context-windows.md
---

# Context Engineering

## TL;DR

- _Context engineering_ is choosing the whole set of tokens a model reads on
  each step of its work. Writing the prompt is one part of it.
- In an [agent](./agent-loop.md), tool definitions, instructions, documents and
  a growing history share one window. Whatever you load at the start is read
  again on every step.
- Give each item one of three places: always loaded, loaded on demand, or left
  out. On demand keeps a short index line and fetches the rest when needed.
- Keep the early part of the context stable and add new material at the end, so
  that a provider's cache can reuse it.
- Context fails when it is stale, contradictory, distracting or poisoned. To
  learn whether a part earns its place, remove it and test.

## Why it matters

Picture an agent that helps an on-call engineer. It has tools for five services,
a page of rules, project notes, a review runbook, an API reference and last
week's chat logs. Loading all of it feels safe, because the agent can then never
lack anything.

In the worked example below, that first request is 110,000 tokens. The agent has
done nothing yet, and it sends all of it again on the next step. By step 11 the
request no longer fits in 128,000 tokens.

Fitting is only part of the problem. Quality can fall as a request grows, which
is called [context rot](../model-foundations/context-windows.md#context-rot). So
the question for every item is whether it helps enough to be worth its place.

## How it works

A [prompt](../building-with-models/prompt-engineering.md) is text you write,
often once. The _context_ is everything the model reads when it produces one
reply. In an agent, you did not write most of it. Tool results, file contents
and the model's own earlier replies pile up as the loop runs.

```mermaid
flowchart TD
    accTitle: What is assembled for one model call
    accDescr: The context of one call has parts from several places. You and the user give rules and the task. Code and MCP servers give tool definitions. Files and search give notes and documents. The agent loop gives history. The model reads the context, and each step adds to the history.
    people["You and user:<br/>rules, task"] --> context["Context for<br/>one call"]
    tools["Code, MCP:<br/>tools"] --> context
    files["Files, search:<br/>notes, docs"] --> context
    context --> model["Model"]
    model --> history["Loop history:<br/>replies, results"]
    history --> context
```

_Figure: The text you write is one input of several, and all of them share one
window._

The loop at the bottom grows without anyone deciding to add something. When the
on-call agent reads a log, that log joins the history, and later calls read it
again.

Anthropic describes context engineering as curating and maintaining that whole
set of tokens. It contrasts this with writing a prompt, because curation happens
again each time you decide what to pass to the model[^anthropic-context]. So a
prompt can be clear and the agent still fails, because of what else arrived with
it.

LangChain groups the techniques into four moves[^langchain]. Several of them
have their own entries. You can _write_ information outside the window, such as
notes in a [memory file](./agent-memory.md#memory-files). You can _select_ what
to pull in, for example a [skill](./agent-skills.md#how-a-skill-is-found). You
can _compress_ what is there by [compaction](./context-compaction.md), and
_isolate_ work in [subagents](./multi-agent-systems.md) with their own windows.

### The context budget

The _context budget_ is your plan for how many tokens each part of a request may
use. You need one because every part competes for the same
[window](../model-foundations/context-windows.md#what-counts-against-the-window),
and nothing stops one part from crowding out the rest.

| Competitor                                                                    | How it grows                                                        | A common control                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------- |
| System prompt and rules                                                       | When people add rules                                               | Delete rules that no longer help    |
| [Tool definitions](../building-with-models/tool-calling.md#describing-a-tool) | With each tool or [MCP server](./model-context-protocol.md) you add | Fewer tools, or load them on demand |
| [Instruction files](../agentic-coding/repository-instructions.md) and notes   | When people or the agent add to them                                | Keep an index, move detail to files |
| Retrieved documents                                                           | With each search                                                    | Return passages, not whole files    |
| Tool results                                                                  | With each step, sometimes by a lot                                  | Trim at the source, clear old ones  |
| Conversation history                                                          | With each step                                                      | Compaction                          |
| Reply and reasoning                                                           | Needs free room at the end                                          | Reserve it before anything else     |

Build the budget from the end backwards:

1. Start with the window of your model.
2. Subtract the room for the reply and its
   [reasoning](../model-foundations/reasoning-models.md).
3. Subtract the parts present on every step: rules, tools and notes.
4. What is left is for history and fetched material. Divide it by the tokens one
   step adds, and you know how many steps fit before you must compress.

Say the window is 128,000 tokens and you reserve 16,000 for the reply. The fixed
parts take 8,000 and each step adds 2,000. That leaves 104,000 tokens, or 52
steps. With 70,000 tokens of fixed parts, the same window allows 21 steps. Count
each part with the
[target model's counter](../model-foundations/tokens.md#counting-tokens),
because an estimate by eye is easily wrong for tool definitions.

### Loading on demand

Each item in your context can have one of three places:

| Place         | What the model reads from the start    | Choose it when                                 |
| ------------- | -------------------------------------- | ---------------------------------------------- |
| Always loaded | The whole item                         | Most steps need it, or a miss would be harmful |
| On demand     | A name, a short description, or a path | Some tasks need it and the model can tell when |
| Left out      | Nothing                                | No task needs it, or code can do its job       |

The middle row rests on three related ideas.

- _Progressive disclosure_ shows information in layers. The model first sees an
  index, opens the entry that fits, and reads deeper files only if that one
  points to them. [Agent Skills](./agent-skills.md) package instructions this
  way.
- _Just-in-time loading_ keeps a reference, such as a file path, a stored query
  or a link, and fetches the content when a step needs it[^anthropic-context].
  [Just-in-time retrieval](../retrieval/agentic-search.md#just-in-time-retrieval)
  covers it for search.
- _Tool search_ applies the same idea to tools. You declare them, mark most as
  deferred, and give the model a tool that searches them. A deferred tool's full
  definition enters the context only after a search finds it.

As of December 2026, Anthropic offers tool search for Claude 4.5 and later
models[^anthropic-search]. OpenAI offers it in its Responses API for GPT-5.4 and
later[^openai-search]. They differ in what the model sees before a search.
Anthropic leaves a deferred tool out of the context completely. OpenAI still
shows the name and description of a single deferred function, so it mostly
defers the parameters. For a group of functions, such as one server's tools, it
shows only the group's name and description. With a search that the provider
runs, your request still carries every definition. Deferring changes what the
model reads, not what you send[^anthropic-search][^openai-search].

The saving can be large because tool definitions are long. Anthropic's example
of five connected [Model Context Protocol](./model-context-protocol.md) (MCP)
servers has 58 tools in about 55,000 tokens. It puts its search tool at about
500 tokens, and the 3 to 5 tools found at about 3,000[^anthropic-tools]. Suppose
the first request asks for a search that your own code runs. The found tools
then arrive with the second request and stay for the rest of the task. Over 20
requests, loading everything sends 1,100,000 tokens of definitions. With tool
search, it is 500 + 19 × 3,500 = 67,000. If the provider runs the search, the
found tools already load during the first request, which makes it about 70,000.
Both counts leave out the search call itself. These are token counts, so your
bill depends on caching too.

Fewer visible tools can also improve the choice between them. Anthropic reports
that Claude's tool selection degrades above 30 to 50 tools[^anthropic-search].
On its own MCP tests with large tool sets, tool search raised the accuracy of
Claude Opus 4.5 from 79.5% to 88.1%[^anthropic-tools].

A 2026 study by Superhuman, on its own assistant product, points the same way.
It grew a catalog from 51 to 584 tools and tested generated requests that did
not name a tool. It scored how often the right tool was picked and how rarely a
wrong one was. For GPT-5.4, that score fell from 58.2% to 42.1%. Showing the
model only the 20 tools closest to the request won back about 10 points. The
study picked them by comparing
[embeddings](../retrieval/text-embeddings.md#from-text-to-a-vector), not by
letting the model search. Requests that named the tool scored above 90% at every
size[^routing]. So the harm depends on how much the request leaves for the model
to work out.

The savings have a price. A lookup is an extra step, so it adds
delay[^anthropic-context]. The model can also fail to look, because it only
knows what the index line tells it. If the line for the review runbook says
"team notes", the on-call agent has no reason to open it. It writes the review
without the runbook, and no error appears. So write that line as carefully as an
instruction.

### Ordering for the cache

A provider's [prompt cache](../building-with-models/prompt-caching.md) reuses
work for the start of a request that it has seen before, and charges less for
it. The match is on the
[prefix](../building-with-models/prompt-caching.md#where-the-prefix-ends), so a
change early in the context throws away the reuse for everything after it.

A system prompt that opens with the current time shows the damage. One request
says `14:02:07`, and the next says `14:02:31`. The match ends there, so the
rules, the notes and the earlier history behind it are processed as new text.
None of them changed. So put tool definitions, rules and stable notes first,
then history that only grows, then the newest reminder.

The provider, not you, usually places tool definitions near the front[^manus].
You control what changes between steps. Manus, an agent product, reports these
rules from its own work. They are one team's lessons and not a controlled
test[^manus]:

- Keep the start stable. A timestamp to the second in the system prompt defeats
  the cache.
- Append to the history and do not rewrite it.
- Do not add or remove tool definitions in the middle of a task. Manus restricts
  which tool the model may pick instead.
- Let the agent write its to-do list again as it works. Each new copy lands at
  the end, so the goal stays near the newest text.

Tool search fits this order. Both providers add a found definition later in the
context, so the cached prefix survives[^anthropic-tools][^openai-search].

Removing text is where the order and the budget pull apart. A December 2026
preprint ran open models as coding agents. In one test with Qwen3.6-27B, hiding
all but the ten newest command outputs cut cost by 19% when cached and new input
had one price. With cached input at a tenth of that price, the same runs cost
116% more than keeping everything[^price]. So a smaller context is not
automatically a cheaper one.

## Trade-offs

| Choice               | What you gain                        | What you give up                                 |
| -------------------- | ------------------------------------ | ------------------------------------------------ |
| Load everything      | No lookups, a stable prefix          | Tokens on every step, more distraction           |
| Load on demand       | A small request with a large library | Extra steps, and the model may not look          |
| Leave out            | The smallest request                 | The agent fails when it does need the item       |
| Summarize and trim   | Room to continue                     | Detail you may need later, and maybe cache reuse |
| Isolate in subagents | A clean window for each job          | More model calls, and results arrive condensed   |

"Smaller" is not the goal in itself. Anthropic's advice is the smallest set of
high-value tokens that still gives the outcome you want. For system prompts, it
warns that minimal does not necessarily mean short[^anthropic-context]. The ACE
paper, from ICLR 2026, keeps a growing playbook of lessons and updates it item
by item. It reports 10.6% better results on average than strong baselines on
agent tasks. It also shows the risk of rewriting a context as a whole. In a case
study of another method, one rewrite shrank 18,282 tokens to 122, and accuracy
fell from 66.7 to 57.1[^ace].

Needs also change with the model. In July 2026, Anthropic reported removing over
80% of its coding agent's system prompt for models such as Claude Opus 5. It saw
no measurable loss on its coding evaluations[^claude5]. Rules written to correct
an older model may only add noise to a newer one, so test them again after an
upgrade.

## Failure modes

Context that fits can still mislead. These four kinds need different fixes.
Stale and poisoned context both hold a false statement. To tell them apart, ask
whether it was ever true. Stale text was, and poisoned text was not.

### Stale

_Stale_ context was true when it was written or read, and is not true now. An
agent reads a file, another process edits it, and the old copy is still in the
window.

Written notes age in the same way. A December 2026 preprint gave three Claude
models bug-fix tasks, with one outdated sentence in an `AGENTS.md` instruction
file. The wrong value reached the final patch in 12.5% to 20.8% of runs, and in
none of the runs without the note[^stale]. The study had 24 tasks, and the
effect on patches came from a few of them. When the note held an old name or
path, agents searched for it in nearly half of the runs, but it never reached a
patch. The harm came from changed conventions, such as a different exception
type, which run without an error[^stale].

Fetch current facts instead of storing them. When you must store one, keep its
source and date, and delete the old version.

### Contradictory

_Contradictory_ context gives two instructions that cannot both be followed.
Anthropic reports one request in its coding agent that said "leave documentation
as appropriate" and also "DO NOT add comments". The clash came from the system
prompt, a skill and the user. The model usually guessed the intent, but it had
to think about the clash first[^claude5]. Read one full request from top to
bottom, and give each rule one home.

### Distracting

_Distracting_ context is on topic and does not answer the question. A search for
the current refund policy also returns last year's policy and a draft of next
year's. Chroma tested 18 models in 2025 and found that such look-alikes lower
accuracy, more so as the input grows[^chroma]. Too many similar tools do the
same harm to tool choice.

Retrieve fewer passages and remove near-duplicates.

### Poisoned

_Poisoned_ context contains a false statement that the model then treats as a
fact. Google described it in its Gemini 2.5 report, from an agent playing
Pokémon. Wrong beliefs about the game entered its goals and summary, and the
agent could fixate on goals that were impossible or irrelevant. This can often
take a very long time to undo[^gemini].

The false statement can start as the model's own guess. It can also come from an
attacker's text in an outside document, which is called
[prompt injection](../evaluation-and-safety/prompt-injection.md).

The harm grows when the claim is copied into summaries or memory. The on-call
agent wrongly guesses that a full disk caused an outage, and its summary records
"cause: full disk". The logs behind the guess are then cleared. From there on,
the agent reads its own guess as a finding, and the evidence is out of its
context.

Failed actions differ. Manus advises keeping them in the history, because the
model can see the error and avoid repeating it[^manus]. A reasonable reading of
both reports is that an error shown with its evidence helps, while an unchecked
claim recorded as fact hurts.

## Worked example

**The situation.** You build the on-call agent from the start of this entry.
These are givens of the exercise, not a real system. After the reply is
reserved, 128,000 tokens are left for input. A task takes 20 requests, and each
step adds 2,000 tokens of history.

| Item             | Full size | Index line | Loaded size | First needed at |
| ---------------- | --------- | ---------- | ----------- | --------------- |
| Instructions     | 3,000     | 200        | 3,000       | Request 1       |
| Tool definitions | 55,000    | 500        | 3,000       | Request 2       |
| Project notes    | 4,000     | 100        | 4,000       | Request 2       |
| Review runbook   | 8,000     | 100        | 8,000       | Request 12      |
| API reference    | 30,000    | 200        | 2,000       | Request 6       |
| Old chat logs    | 10,000    | 100        | never       | Never           |

The index line of the tools is the search tool. The runbook and the reference
are needed only for some tasks, and this is one of them.

**Step 1: Measure the first design.** Everything is loaded, so request _k_ holds
110,000 + 2,000(_k_ − 1) tokens. Request 11 holds 130,000 and fails.

**Step 2: Give each item a place.** Instructions and project notes stay loaded,
because the task needs them at once. Tools, runbook and reference are large or
needed late, so they go on demand. Old chat logs stay out until a task shows the
need.

**Step 3: Try the choices.** The figure uses the same givens. It ignores caching
and the extra lookup steps, so it shows sizes only.

```figure
name: context-budget
alt:
  A table of six context items. Each can be loaded always, on demand, or left
  out, and the table shows the size of the request at turn 1 and at a later
  turn, against a limit of 128,000 tokens.
guide:
  - "**item** and the three buttons move one item between always loaded, on
    demand, and left out. The underlined row is the chosen item."
  - "**turn 1** and the second number column give each item's share of the
    request. A turn is one request. An on-demand item grows when the task first
    needs it."
  - "**history** is what earlier steps left behind, 2,000 tokens each."
  - "**The two bars** show the request against the limit. A bar marked
    'over by' does not fit."
  - "**The sentence below** gives the total input read so far, or the turn at
    which the request stopped fitting. It also names anything the task needs
    that you left out."
  - "Try this: move **tool definitions** to on demand and watch both turns
    shrink. Then leave out the **review runbook** and move the turn below 12 and
    back, and watch the sentence below."
```

_Figure: What you load at the start is paid again on every turn._

With everything loaded, turn 20 is over the limit by 20,000 tokens. Moving the
tool definitions to on demand brings it to 96,500, so that one change lets the
task finish. Leaving out the review runbook saves 8,000 more, but from turn 12
the figure reports that the agent needs it and lacks it.

**Step 4: Compare.** The script `scripts/experiments/context-engineering.ts`
gives these results over 20 requests:

| Design        | Request 1 | Request 20 | Total input over the task |
| ------------- | --------- | ---------- | ------------------------- |
| All loaded    | 110,000   | 148,000    | Fails at request 11       |
| All on demand | 4,200     | 59,200     | 699,000                   |
| Chosen        | 7,800     | 58,800     | 695,000                   |

The last two designs are nearly equal in total. The large saving came from the
tools and the reference, so the other choices can follow reliability.

**Step 5: Order and check.** The search tool, instructions and notes come first
and never change. Loaded items are appended. Give the notes an owner and a date.

**Step 6: Remove and test.** This method is often called _ablation_.

1. Collect
   [real tasks with a clear pass or fail check](../evaluation-and-safety/llm-evaluation.md).
2. Run the current design on them several times, because output
   [varies between runs](../model-foundations/sampling-and-decoding.md#why-temperature-zero-still-varies).
3. Remove or shrink one part, for example the project notes.
4. Run the same tasks again and compare success, steps, input tokens and cost.
5. Keep the part only if losing it makes something worse that you care about.

Also record the tokens of each part in every request, so you can see what the
context holds. Compare cost under your real cache prices, and keep parallel test
runs from sharing a cache, which can distort the comparison[^price].

The result can surprise you. A 2026 study of coding agents found that repository
instruction files generally did not improve task success. Model-written files
raised cost by 20% to 23% on average, and developer-written ones by up to 19%.
The agents did follow them, so a part can be read, obeyed and still not earn its
place[^agentsmd].

**What this did not solve.** History still grows by 2,000 tokens each step, so a
much longer task needs compaction or a fresh context. The sizes are invented,
and only your own test can say whether the agent looks things up when it should.

**Result.** Moving large and late items to on demand cuts the first request from
110,000 to 7,800 tokens and lets the 20-request task finish.

## In an interview

Bring it up when a design has an agent that runs for many steps or connects many
tools. Name what goes into one request, say what grows, and say how you keep it
within a budget.

A short way to say it: "I treat context as a budget. I reserve room for the
reply, keep only what most steps need loaded, and fetch the rest on demand. I
keep the start stable for the cache, and I test each part by removing it."

Expect these follow-ups:

- _The window is 1M tokens. Why bother?_ You pay for what you resend, and stale
  or look-alike text misleads at any window size.
- _The agent has 200 tools. What do you do?_ Merge overlapping ones and use tool
  search. Test it on requests that do not name the tool.

## Self-check

<details>
<summary>A tool set takes 40,000 tokens and a task runs 30 requests. How many input tokens do the definitions add, without caching?</summary>

1,200,000 tokens, because every request carries all 40,000. A cache lowers the
price of the repeats and they still take room in the window.

</details>

<details>
<summary>Why can removing old tool results make a task more expensive?</summary>

Editing earlier text breaks the cached prefix from that point. The text after it
is then billed at the higher price again. The agent may also take extra steps to
recover what it lost.

</details>

<details>
<summary>An agent keeps raising an exception type that the code replaced last week. Which kind of context failure do you suspect, and where do you look?</summary>

Stale context. Look in instruction files, memory, summaries and earlier tool
results for the old type.

</details>

<details>
<summary>A window holds 200,000 tokens. You reserve 32,000 for the reply, the fixed parts take 20,000, and each step adds 4,000. How many steps fit before you must compress?</summary>

37 steps. The history gets 200,000 − 32,000 − 20,000 = 148,000 tokens, and
148,000 / 4,000 = 37.

</details>

## Related

- [The Agent Loop](./agent-loop.md) — the loop that keeps adding to the context.
- [Context Compaction](./context-compaction.md) — what to do when history
  outgrows its share.
- [Agent Memory](./agent-memory.md) — how information survives outside the
  window.
- [Agent Skills](./agent-skills.md) — progressive disclosure for instructions.
- [Model Context Protocol](./model-context-protocol.md) — where many tool
  definitions come from.
- [Prompt Caching](../building-with-models/prompt-caching.md) — why the order of
  the context changes its price.

## Sources

[^anthropic-context]:
    Anthropic, "Effective context engineering for AI agents." Engineering
    blog, 2025.
    <https://www.anthropic.com/research/effective-context-engineering-for-ai-agents>

[^claude5]:
    Shihipar, T. "The new rules of context engineering for Claude 5 generation
    models." Claude blog, 2026.
    <https://claude.dev/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models/>

[^anthropic-tools]:
    Anthropic, "Introducing advanced tool use on the Claude Developer Platform."
    Engineering blog, 2025.
    <https://www.anthropic.com/research/advanced-tool-use>

[^anthropic-search]:
    Anthropic, "Tool search tool." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
    Accessed December 2026.

[^openai-search]:
    OpenAI, "Tool search." API documentation.
    <https://developers.openai.com/api/docs/guides/tools-tool-search> Accessed
    December 2026.

[^manus]:
    Ji, Y. "Context Engineering for AI Agents: Lessons from Building Manus."
    Manus blog, 2025.
    <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>

[^chroma]:
    Hong, K., Troynikov, A., and Huber, J. "Context Rot: How Increasing Input
    Tokens Impacts LLM Performance." Chroma, 2025.
    <https://www.trychroma.com/research/context-rot>

[^langchain]:
    LangChain, "Context Engineering for Agents." Blog, 2025.
    <https://www.langchain.com/blog/context-engineering-for-agents>

[^agentsmd]:
    Gloaguen, T. and colleagues. "Evaluating AGENTS.md: Are Repository-Level
    Context Files Helpful for Coding Agents?" arXiv, 2026.
    <https://arxiv.org/abs/2602.11988>

[^price]:
    Yang, Z. and colleagues. "Context Has a Price: Adding and Removing Context
    for LLM Coding Agents under Prefix Caching." arXiv preprint, 2026.
    <https://arxiv.org/abs/2611.22238>

[^ace]:
    Zhang, Q. and colleagues. "Agentic Context Engineering: Evolving Contexts
    for Self-Improving Language Models." ICLR, 2026.
    <https://arxiv.org/abs/2510.04618>

[^stale]:
    Sheikh, R. "Same Stale Fact, Different Carrier: Where Outdated Repository
    Context Misleads Coding Agents." arXiv preprint, 2026.
    <https://arxiv.org/abs/2612.33355>

[^gemini]:
    Gemini Team, Google. "Gemini 2.5: Pushing the Frontier with Advanced
    Reasoning, Multimodality, Long Context, and Next Generation Agentic
    Capabilities." arXiv, 2025. <https://arxiv.org/abs/2507.06261>

[^routing]:
    Gillespie, K. and Perry, R. "Scaling Enterprise Agent Routing: Degradation,
    Diagnosis, and Recovery." arXiv preprint, 2026.
    <https://arxiv.org/abs/2606.17519>
