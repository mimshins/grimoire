---
title: Tool Calling
summary:
  The model writes a request to run a function, your code decides whether and
  how to run it, and the result goes back to the model as a message.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [function calling, tool use]
terms:
  Tool definition: "#describing-a-tool"
  Parallel tool calls: "#parallel-calls"
  Programmatic tool calling: "#calling-tools-from-code"
requires:
  - ./structured-outputs.md
---

# Tool Calling

## TL;DR

- In _tool calling_, the model runs nothing. It writes a function name and
  arguments, **your code** runs the function, and you send the result back as a
  message.
- Every definition the model sees is input
  [tokens](../model-foundations/tokens.md#what-a-token-is) on every request.
  Large tool sets cost money and can lower accuracy.
- Design tools for the model: a few that match whole tasks, clear descriptions,
  errors that say what to do next, and small results.
- Treat every call as **untrusted input**. Check the name and arguments,
  authorize as the user, make writes idempotent, and limit time and size.
- Tool search loads definitions only when needed. Calling tools from code keeps
  bulky results out of the model's context.

## Why it matters

A language model only produces text. It cannot read your database or issue a
refund. Without tool calling, you ask the model to describe what it wants in
prose and then parse that prose. Your parser looks for "refund order A-812", and
one day the model writes "I would give back the shipping on A-812". The parser
breaks as soon as the wording changes.

Tool calling replaces the prose with a structured request. You tell the model
which functions exist, and it answers with the name of one and its arguments in
a JSON object[^openai][^handle]. _Arguments_ are the values the function
receives. The same feature is called _function calling_ and _tool use_. The
request moves the hard part into your program. The model chooses, but it can
choose wrongly, and a wrong choice can now change real data.

## How it works

### The exchange

One tool call takes two requests to the model. The first reply holds a _tool
call_: an ID, a tool name and arguments. The second request adds a _tool result_
that carries the same ID.

```mermaid
sequenceDiagram
    accTitle: One tool call, from question to answer
    accDescr: Your code sends the question and tools to the model, the model asks for a call, your code runs it or refuses, and sends the history with the result back to get an answer.
    participant C as Your code
    participant M as Model
    C->>M: question and tool definitions
    M-->>C: tool call: ID, name, arguments
    Note over C: run it, or refuse
    C->>M: history and tool result
    M-->>C: text, or another call
```

_Figure: One tool call costs two model requests, and only your code can run
anything._

A customer wants the $5 shipping fee on order A-812 back. The model answers with
call `c1`, the name `billing_refund`, the order number and the amount. No money
has moved yet, because the reply is only text. Your code checks the call, runs
it, and sends back a result marked `c1`. The model learns the outcome only from
that message, so a wrong result can become a wrong answer to the customer.

The model never receives your implementation. It sees the definition you sent
and the result you returned[^handle][^openai]. The API also keeps no hidden
connection to your function. Unless the provider stores the conversation for
you, the second request repeats the whole history, as
[Context Windows](../model-foundations/context-windows.md) explains.

Providers name the pieces differently, as of December 2026. A call is a
`tool_use` block in Anthropic's API, a `function_call` in OpenAI's and a
`function_call` step in Gemini's[^handle][^openai][^gemini]. OpenAI sends the
arguments as a JSON string, and Anthropic sends an object[^openai][^handle].
Some tools, such as web search, run on the provider's servers, so you have no
function of your own to run[^handle].

### Describing a tool

A _tool definition_ has three parts: a name, a description in plain language,
and a [JSON Schema](./structured-outputs.md#the-schema) for the
arguments[^openai][^gemini]. A schema lists each field, its type and whether it
is required.

```json
{
  "type": "function",
  "name": "orders_get",
  "description": "Get one order of the signed-in customer: items, status and shipping fee. Use it before any refund. It does not return payment card data.",
  "parameters": {
    "type": "object",
    "properties": {
      "order_id": { "type": "string", "description": "Like A-812" }
    },
    "required": ["order_id"],
    "additionalProperties": false
  }
}
```

This is OpenAI's shape. Anthropic calls the schema `input_schema` and omits
`type`, but the three parts are the same[^openai][^define].

The definitions are not free. The provider puts them into the text the model
reads, so they fill the context window and are billed as input
tokens[^openai][^gemini]. Anthropic also adds a tool system prompt. For Claude
Opus 5 it is 286 tokens in the default mode and 406 when a call is forced, as of
December 2026[^overview]. The definitions come on top of that. In Anthropic's
example of 58 tools from five services, they take about 55,000 tokens before the
conversation starts[^advanced]. [Prompt caching](./prompt-caching.md) can lower
the price of a repeated list, though the tokens still occupy the window.

### Designing a tool

The model picks a tool from its name and description, so those are part of your
program's logic. Anthropic calls detailed descriptions the most important factor
in tool performance[^define]. OpenAI suggests a test: could a new colleague use
the function from this text alone?[^openai]

- **Say when to use it and when not to.** Also say what it returns and what it
  leaves out[^define].
- **Name by service and resource**, such as `orders_get` and `billing_refund`,
  so similar tools are easy to tell apart[^writing].
- **Build tools around tasks.** A `search_contacts` tool is better than
  `list_contacts`, because the model would have to read the whole list. One
  `schedule_event` can replace three calls that always go together[^writing].
- **Ask only for what the model must decide.** If your code already knows the
  customer ID, fill it in yourself[^openai].
- **Make errors instructive.** "Date must be YYYY-MM-DD" lets the model fix the
  call, and "failed" does not[^handle][^writing].
- **Return little.** Filter and paginate, keep names a model can read, and say
  when you cut something[^writing]. As of September 2025, Claude Code limited a
  tool response to 25,000 tokens by default[^writing].

Anthropic also suggests grouping related operations, such as creating and
merging a pull request, into one tool with an `action` field[^define]. Group
only what serves one job. Keep reads apart from dangerous writes, so your code
can treat them differently.

Examples can help with complex arguments. Anthropic reports that sample calls in
the definition raised accuracy on complex parameters from 72% to 90% in internal
tests[^advanced]. OpenAI warns that adding examples may hurt reasoning
models[^openai], so test on yours.

### Choosing and forcing a call

By default the model decides whether to call a tool. A setting, usually named
`tool_choice`, changes that.

| Need                    | Anthropic[^define] | OpenAI[^openai]  | Gemini[^gemini]            |
| ----------------------- | ------------------ | ---------------- | -------------------------- |
| Model decides           | `auto`             | `auto`           | `auto`                     |
| Must call some tool     | `any`              | `required`       | `any`                      |
| Must call a chosen tool | `tool` with a name | a named function | `any` with `allowed_tools` |
| No calls                | `none`             | `none`           | `none`                     |

Forcing is not available everywhere. As of December 2026, several recent Claude
models return an error for `any` and `tool`, such as Claude Opus 5.6 and Sonnet
5.6[^define]. There you ask for the tool in the message and check that a call
came back.

_Strict mode_ makes the arguments follow your schema, by
[constraining what the model can write](./structured-outputs.md#constrained-decoding).
It guarantees shape only, so a refund of the wrong order can still pass.

- **OpenAI**: set `strict: true`. Every object needs
  `additionalProperties: false` and every field must be required. An optional
  field becomes one that also accepts `null`. If you omit the flag, the
  Responses API still tries to apply strict mode[^openai].
- **Anthropic**: set `strict: true` on the tool. On models later than Claude
  5.5, a call that fails to match can be left out of the reply with no error. In
  rare cases the reply stops with `schema_enforcement_failed`, and you discard
  it[^strict].
- **Gemini**: the `validated` mode of `tool_choice` enforces schema
  adherence[^gemini].

### Parallel calls

One reply can hold several calls. _Parallel tool calls_ let the model ask for
the weather in three cities at once instead of spending a model turn on
each[^parallel][^openai][^gemini]. "Parallel" describes the request only. Your
code decides whether to run them at the same time.

Run independent reads together. Writes, and calls that depend on each other, are
often safer one at a time[^parallel]. In both cases send back one result for
every call, matched by ID[^parallel][^openai]. Anthropic wants all of them in
the next user message, before any text. A call you skipped still needs a result
that says so[^parallel].

To get at most one call per reply, Anthropic takes
`disable_parallel_tool_use: true` inside `tool_choice`[^parallel], and OpenAI
takes `parallel_tool_calls: false`[^openai]. Gemini's guide shows no such
switch[^gemini].

### What your code must do

The call is text written by a model that read user input, documents and earlier
results. Handle it like a request from the public internet.

| Duty              | Why                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Check the name    | Look it up in a fixed table of functions. Never build code from it                                                                             |
| Validate          | Check types, ranges and business rules[^gemini], even with strict mode                                                                         |
| Authorize         | Use the signed-in user's rights, never an identity from the arguments                                                                          |
| Make writes safe  | Give each real-world action one [idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)                |
| Limit time        | Set a [timeout](../../system-design/reliability/timeouts-and-retries.md#timeouts) per call, plus a deadline and a call limit per task[^openai] |
| Limit result size | Cap or page the result before it enters the context[^writing]                                                                                  |

[Authorization](../../system-design/networking-and-security/authentication-and-authorization.md#where-to-enforce)
matters most. A user asks about order B-977, which belongs to somebody else. The
model writes a valid call, because nothing in the question says whose it is. If
your tool runs with a service account that can read every order, the model
becomes a way for any user to read every order.

The idempotency key should come from the action, such as "refund the shipping of
order A-812". The payment service makes the refund for `c1`, but its reply is
lost, and the model asks again as `c2`. A retried call is a new call with a new
ID, so a key made from the call ID would not stop a second refund. If two
refunds of one order can both be real, the key needs a part that tells them
apart. The service must also still remember the key when the retry arrives,
because keys expire.

With streaming, run calls only after the reply has ended with the stop reason
for tool calls. Anthropic warns that after any other stop reason, the last call
may be incomplete[^strict].

### Many tools

IBM researchers grew a tool list from about 49 to 741 entries. They then
measured how often the call was still right[^longfunc]. Accuracy depended on the
list size and on where the right tool sat. On the "Simple" set, the best and
worst cases ranged from 0.94 to 0.76 for GPT-4o, and from 0.93 to 0.22 for Llama
3.1 70B[^longfunc]. These are 2024 models, tested in 2025 on a list padded with
unrelated tools. Newer models may hold up better, so measure your own set.

Vendors' advice differs, as of December 2026. OpenAI suggests fewer than 20
functions at the start of a turn[^openai]. Gemini says to consider search past
20 to 30[^gemini]. Anthropic suggests it from 10 tools, and says accuracy drops
past 30 to 50[^search].

_Tool search_
[keeps most definitions out of the context](../agents/context-engineering.md#loading-on-demand).
You mark tools as deferred, the model searches for what it needs, and only those
full definitions are loaded. Anthropic, OpenAI and Gemini each offer it through
a `defer_loading` flag[^advanced][^openai][^gemini]. Anthropic leaves a deferred
tool out of the context completely[^search]. OpenAI and Gemini still show the
name and description of a single deferred function, so there you mostly save its
parameters[^openaisearch][^gemini]. Anthropic reports higher accuracy with large
libraries in its tests. Opus 4 rose from 49% to 74%, and Opus 4.5 from 79.5% to
88.1%[^advanced].

The price is a search step, and a new way to fail. Anthropic's search matches
the query against the names and descriptions of tools and their arguments. A
vaguely described tool can be missed[^search]. Keep your most used tools loaded.

### Calling tools from code

In the plain exchange, every result passes through the model. Looking up
expenses for 20 people puts thousands of lines in the context, although only the
totals matter[^advanced].

With _programmatic tool calling_, the model writes a short program that calls
your tools as functions. The program runs in a
[_sandbox_](../evaluation-and-safety/agent-permissions-and-sandboxing.md), an
isolated environment with no open access to your systems. Loops and filters
happen there, and only the program's output reaches the model[^ptc][^openaiptc].
Anthropic runs Python, and OpenAI runs JavaScript, as of December
2026[^ptc][^openaiptc].

The savings depend on the work. Anthropic reports 38% fewer billed input tokens
on a benchmark with 75 tools and no change in accuracy. On one where each turn
makes one or two calls, cost rose about 8%[^ptc]. So consider it for loops over
many results, and call directly when one lookup answers the question.

Your duties do not change, because each call from the program still reaches your
code. Anthropic says its caller restriction is not a security boundary, and it
does not support strict tools with programmatic calls[^ptc]. OpenAI advises
direct calls for writes and for actions that need approval[^openaiptc].

## Trade-offs

| Choice                | You gain                                   | You pay                                    |
| --------------------- | ------------------------------------------ | ------------------------------------------ |
| Few task-shaped tools | Fewer turns, smaller results               | More logic in each tool, less flexibility  |
| Tool search           | Small context with a large library         | A search step, and a tool can be missed    |
| Calls from code       | Loops and filtering outside the model      | A sandbox to run or trust, harder to debug |
| Forced call           | A call every time, on models that allow it | A call even when none fits                 |

Skip tools when your code already knows the step. If every request needs the
order record, fetch it first and put it in the prompt. If you only need data in
a fixed shape, use [Structured Outputs](./structured-outputs.md).

## Failure modes

An invented name or a missing field is a nuisance, because your check stops it
before anything runs. A guessed value or a wrong tool is worse. The call looks
valid, so it can pass the check and change real data.

- **An invented or unknown tool.** The model names a function you did not send.
  Answer with an error that lists the real ones. Never map it to the nearest
  name.
- **Invalid arguments.** A field is missing or has the wrong type. Return an
  error that states the rule, and cap the retries[^handle].
- **Guessed values.** A required value is absent, and the model fills one in.
  Anthropic warns that Claude, Sonnet in particular, might guess a city that the
  user never gave[^overview]. Say in the description to ask the user, and
  confirm before writes.
- **A call when nothing fits.** The right behavior is to say so. In a 2025
  study, Qwen3-8B with only an unrelated tool went wrong 36.2% of the time with
  thinking off and 56.8% with it on[^yin]. Its judge was another model, and
  newer models may differ. Test single, parallel and "no tool applies" cases, as
  the Berkeley Function Calling Leaderboard (BFCL) does[^bfcl].
- **The wrong tool with valid arguments.** No validator catches this. It shows
  up in evaluation and logs, and the fix is usually a clearer name or
  description. Log every call, its result size and its outcome to find it.
- **Instructions inside a result.** A web page or ticket can contain text that
  tells the model to call another tool. This is
  [_prompt injection_](../evaluation-and-safety/prompt-injection.md). Your
  permission checks limit the damage.

## Worked example

The givens of this exercise: a support assistant for an online shop has 40
tools, about 600 tokens of definition each. A model turn takes 1.5 seconds and a
service call 0.4 seconds. A common ticket is "refund my shipping fee, the parcel
was late".

**1. Count the definitions.** All 40 tools are 24,000 tokens. With Claude Opus
5's 286-token tool prompt[^overview], each request carries 24,286 tokens. A
ticket with three rounds of calls needs four requests, so about 97,000 input
tokens before counting any conversation.

**2. Cut what is loaded.** Keep five common tools and defer 35. Five tools are
3,000 tokens, the search tool is about 500[^advanced], and three tools found by
search add 1,800. At most 5,300 tokens plus 286 is 5,586 per request. Anthropic
runs the search inside a request[^search], so the ticket still needs four. That
is about 22,000 tokens in the context per ticket, or 77% less. Your request
still sends all 40 definitions. Anthropic says that definitions loaded by search
count as input tokens, and it does not say how the deferred ones are
billed[^search]. So treat 77% as less context to read, and check your bill.

**3. Batch the reads.** The order and the parcel tracking are independent. One
after the other, they take three model turns and two calls: 4.5 + 0.8 = 5.3
seconds. As parallel calls they take two turns and one wait: 3.0 + 0.4 = 3.4
seconds.

**4. Shrink the results.** A customer with 200 orders, at 150 tokens each, would
return 30,000 tokens. Return the five latest and the total count, about 750
tokens, and let a filter reach the rest.

**5. Guard the refund.** `billing_refund` moves money, so your code checks the
name, the schema, the order's owner and the amount limit from the order record.
Then it calls the payment service with a timeout and the key
`refund:<order>:shipping`. Run the exchange below and break it.

```figure
name: tool-exchange
alt:
  Six steps of one refund request, between your code, the model and the user.
  A selector adds a failure, such as an invented tool name or a timeout.
guide:
  - "**The numbered rows** are the steps in order. The text above each title says
    who sends it to whom, or that your code acts alone."
  - "**The box** shows the highlighted step in a simplified form. The model's
    replies are scripted, so a real model may react in another way."
  - "**money refunded** counts what the payment service has done, even when no
    reply tells your code."
  - "Choose “timeout, no key” and step to the end. Watch the money reach $10,
    then compare “timeout, with key”."
```

_Figure: The model only writes requests. Every effect, and every check, happens
in your code._

Compare the two timeout cases. In both, the service refunds $5 at step 4 and
your code never hears of it. Step 5 therefore says that the refund may or may
not exist, because "failed" would be a guess. At step 6 the model calls again.
With no key the total becomes $10, and with the key it stays at $5.

**6. Check what is left.** The model can still refund a fee for a parcel that
was on time, because the call is valid and permitted. Put the lateness rule in
the tool, where code can test it, and send large refunds to a person. The result
is a ticket that costs far fewer tokens and finishes sooner. It cannot touch
another customer's order, or refund the fee twice while the payment service
remembers the key.

## In an interview

Raise tool calling when a design needs a model to read live data or take an
action. Say the key sentence early: the model proposes a call, and the service
decides. Then walk the exchange and name the checks on the write path.
Interviewers often probe these follow-ups:

- **"What if there are 500 tools?"** Tool search picks a small set, and a test
  measures how often it finds the right one.
- **"The model keeps picking the wrong tool."** Read the transcripts, rename or
  merge the tools that overlap, then re-run the tests.

## Self-check

<details>
<summary>A refund call times out and the model calls again. What stops a second refund?</summary>

An idempotency key built from the action, such as the order and the fee. The new
call has a new ID, so the call ID cannot serve as the key.

</details>

<details>
<summary>What does strict mode not protect you from?</summary>

Wrong values with the right shape, the wrong tool, and calls the user is not
allowed to make.

</details>

<details>
<summary>One reply asks for two lookups and a refund, and one lookup fails. What do you send back?</summary>

One result for each call, matched by ID. The failed lookup gets an error that
says what went wrong. A refund that depends on it is not run, and its result
says so.

</details>

## Related

- [API Design](../../system-design/core-concepts/api-design.md) — idempotency
  keys, which your write tools need.
- [Authentication and Authorization](../../system-design/networking-and-security/authentication-and-authorization.md)
  — where to check the user's rights behind a tool.
- [The Agent Loop](../agents/agent-loop.md) — what happens when the exchange
  repeats, and how it stops.
- [Model Context Protocol](../agents/model-context-protocol.md) — how to offer
  one set of tools to many applications.
- [Computer and Browser Use](../agents/computer-use.md) — for software that has
  no function to call.

## Sources

[^openai]:
    OpenAI. "Function calling." OpenAI API documentation.
    <https://developers.openai.com/api/docs/guides/function-calling> Accessed
    December 2026.

[^gemini]:
    Google. "Function calling with the Gemini API." Gemini API documentation.
    <https://aistudio.google.com/docs/function-calling> Accessed December 2026.

[^handle]:
    Anthropic. "Handle tool calls." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls>
    Accessed December 2026.

[^define]:
    Anthropic. "Define tools." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools>
    Accessed December 2026.

[^overview]:
    Anthropic. "Tool use with Claude." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview>
    Accessed December 2026.

[^parallel]:
    Anthropic. "Parallel tool use." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use>
    Accessed December 2026.

[^strict]:
    Anthropic. "Strict tool use." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use>
    Accessed December 2026.

[^writing]:
    Anthropic. "Writing effective tools for AI agents." Engineering blog, 2025.
    <https://www.anthropic.com/research/writing-tools-for-agents>

[^search]:
    Anthropic. "Tool search tool." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
    Accessed December 2026.

[^advanced]:
    Bin Wu and others, Anthropic. "Introducing advanced tool use on the Claude
    Developer Platform." Engineering blog, 2025.
    <https://www.anthropic.com/research/advanced-tool-use>

[^openaisearch]:
    OpenAI. "Tool search." OpenAI API documentation.
    <https://developers.openai.com/api/docs/guides/tools-tool-search> Accessed
    December 2026.

[^ptc]:
    Anthropic. "Programmatic tool calling." Claude Platform documentation.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling>
    Accessed December 2026.

[^openaiptc]:
    OpenAI. "Programmatic Tool Calling." OpenAI API documentation.
    <https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling>
    Accessed December 2026.

[^longfunc]:
    Kiran Kate and others, IBM Research. "LongFuncEval: Measuring the
    effectiveness of long context models for function calling."
    arXiv:2505.10570, 2025. <https://arxiv.org/pdf/2505.10570>

[^yin]:
    Chenlong Yin and others. "The Reasoning Trap: How Enhancing LLM Reasoning
    Amplifies Tool Hallucination." arXiv:2510.22977, 2025.
    <https://arxiv.org/pdf/2510.22977>

[^bfcl]:
    Shishir G. Patil and others. "The Berkeley Function Calling Leaderboard
    (BFCL): From Tool Use to Agentic Evaluation of Large Language Models." ICML,
    PMLR 267, 2025. <https://proceedings.mlr.press/v267/patil25a.html>
