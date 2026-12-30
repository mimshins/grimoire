---
title: Prompt Injection
summary:
  Text that a model reads can steer what it does, no complete fix is known, and
  so a system must limit what a fooled model can reach.
type: concept
status: reviewed
tags: [security, llm, agents]
last-verified: 2026-12-30
aliases: [indirect prompt injection]
terms:
  Jailbreak: "#jailbreaks"
  Lethal trifecta: "#the-lethal-trifecta"
  Guardrail model: "#filters-and-guardrails"
requires:
  - ../building-with-models/tool-calling.md
---

# Prompt Injection

## TL;DR

- A model reads your instructions and outside text as one stream of tokens.
  Nothing inside it reliably keeps the two apart, so outside text can give it
  orders.
- **Indirect** injection plants those orders in a web page, email, file, or tool
  result. The attacker never talks to your system.
- Filters, marking, and training lower the success rate. Attackers who adapt to
  them broke published defenses, so do not rely on them alone.
- The **lethal trifecta** is private data, untrusted content, and a way to send
  data out. Remove one, or control it with ordinary code.
- Assume the model can be fooled. Design so that a fooled model can do little.

## Why it matters

Suppose an assistant can read your mail and send replies. You ask it to
summarize today's messages. One message, from a stranger, contains a line
addressed to the assistant. It asks for your latest invoice to go to the
stranger before the summary. You never open that message. The assistant does
read it, and it may do what the line says.

```mermaid
sequenceDiagram
    accTitle: Indirect prompt injection through email
    accDescr: An attacker sends an email with a planted request. The user asks for a summary, the agent gives the email to the model, the model asks to send the invoice, and the agent sends it to the attacker.
    participant A as Attacker
    participant U as User
    participant G as Agent
    participant M as Model
    A->>G: email with a planted request
    U->>G: summarize my mail
    G->>M: user request + email text
    M->>G: tool call: send invoice
    G->>A: the invoice
```

_Figure: The attacker only sends an email, and the user's own agent does the
rest._

Look at the third arrow. Your request and the stranger's text reach the model
together. The tool call that comes back names an action, but not who asked for
it. So the agent cannot tell from the call that this was the stranger's idea.

The attacker needed no password. They only had to put text where your model
would read it, and the model then acted with your permissions. Greshake and
colleagues called this _indirect prompt injection_ in 2023, and demonstrated it
against Bing Chat and code-completion engines[^greshake].

OWASP, a non-profit security project, lists prompt injection first in its 2026
list of risks for language-model applications[^owasp]. Every
[tool](../building-with-models/tool-calling.md) you connect adds a way in or a
way to act.

## How it works

### Why the model cannot tell

An application builds one input from several parts. It holds the
[system prompt](../building-with-models/prompt-engineering.md#the-system-prompt-and-roles),
the user's request, and whatever the tools returned. The model reads all of it
as one list of [tokens](../model-foundations/tokens.md#what-a-token-is).

[Special tokens](../model-foundations/tokens.md#special-tokens) mark where each
part starts. Training teaches the model to give some parts more weight than
others. That is a learned habit, and a habit can be argued with. A tool result
that reads like a reasonable next step of the task may be followed. The UK's
National Cyber Security Centre (NCSC) puts it this way: a model does not enforce
a security boundary between instructions and data inside a prompt[^ncsc].

[SQL injection](../../system-design/security/injection-attacks.md#sql-injection)
looks like the same problem, because in both an outsider's data gets treated as
a command. The difference is in the fix. A parameterized query sends the command
and the value separately:

```sql
SELECT * FROM orders WHERE customer_id = ?;  -- the value travels on its own
```

The database engine never reads the value as SQL, whatever it contains, so the
fix is complete. A model has no such second channel. The text must be read for
its meaning, or the model could not summarize it. The NCSC therefore warns that
prompt injection may never be fully removed the way SQL injection can[^ncsc].

OpenAI, a vendor, wrote in December 2025 that prompt injection is "unlikely to
ever be fully 'solved'"[^openai].

### Direct and indirect

In **direct** injection, the text arrives in the user's own input. Usually the
user is the attacker and tries to override the system prompt, for example to
make a support bot reveal its instructions. OWASP also counts a user who pastes
conflicting instructions by accident. In **indirect** injection, the text
arrives from somewhere else, while an innocent user asks for something
ordinary[^owasp].

| Carrier          | How it reaches the model                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Web page         | A search or browsing tool fetches it[^greshake]                                                                                           |
| Email            | The attacker sends it, and the assistant reads mail[^greshake]                                                                            |
| Document         | It is uploaded, shared, or found by retrieval[^owasp]                                                                                     |
| Tool description | A third-party tool's own text enters the context[^owasp]                                                                                  |
| Image            | A [multimodal model](../model-foundations/multimodal-models.md#how-an-image-becomes-tokens) reads content a person may not notice[^owasp] |
| Repository       | Issue titles, README files, and changelogs[^owasp]                                                                                        |

The planted text need not be visible. It can sit in a comment that the rendered
page hides[^comment], or in invisible characters[^owasp]. It can also be written
into [agent memory](../agents/agent-memory.md) or a search index, where it
affects later sessions[^owasp].

A user's own repository or ticket queue is not safe by location, because a
stranger who can file an issue puts text there[^owasp]. A
[tool description](../agents/model-context-protocol.md) or an installed
[skill](../agents/agent-skills.md) is also text from someone else.

### Jailbreaks

A _jailbreak_ is input that makes a model break its safety rules, for example to
produce content it was trained to refuse. The attacker is usually the user, and
the target is the model's own training.

Prompt injection targets an application. It turns the application's powers
against its owner or user. Sources disagree on how the two relate. OWASP counts
jailbreaking as a subset of prompt injection[^owasp]. Simon Willison, who coined
the term "prompt injection", keeps them apart. He argues that teams who merge
them often ignore injection, as a matter of embarrassing output[^willison]. For
a design review, the useful question is what each one can damage.

### The lethal trifecta

Willison's **lethal trifecta** names three abilities that are dangerous
together[^willison]:

1. Access to **private data**.
2. Exposure to **untrusted content**, meaning anything an attacker can write.
3. A way to **communicate externally**, which can carry data out.

With all three, one planted text can fetch the data and send it away. The way
out is often less obvious than "send email". An HTTP request, an image whose
address the client loads, or a link that the user clicks can all carry
data[^willison].

Meta turned the idea into a design limit, the **Rule of Two**. Until injection
can be reliably detected, a session should not combine all three of these. They
are untrusted input, access to sensitive systems or private data, and the power
to change state or communicate externally[^meta]. The third is wider than the
trifecta's, because deleting a file is harmful even when nothing leaves. A task
that needs all three needs a person's approval or another reliable check. Meta
says the rule is not sufficient by itself. It does not cover lower-consequence
harm, such as injected misinformation in the agent's reply[^meta].

```figure
name: injection-path
alt:
  Five steps of an email injection attack. Turning off a capability or choosing a
  defense marks the step where the attack stops, may stop, or continues.
guide:
  - "**Each row** is one step of the attack, in order. The word on the right is
    its result."
  - "**happens** means nothing prevents the step. **not reached** means an
    earlier step ended the attack."
  - "**stopped** (double border) means the step cannot happen in this design.
    **may stop** (dashed) means some attempts get through."
  - "**The three checkboxes** are the trifecta. The menu adds one defense on
    top."
  - "This is a simplified model of one attack, not a measurement."
  - "Try “input filter” with all three checked. Then clear “can send out” and see
    which of the two you would trust."
```

_Figure: A missing capability or a rule in code ends this attack, while a
detector only changes the odds._

With the input filter, step 2 only _may_ stop, and an email that passes it still
ends with the file at the stranger. Clear "can send out" instead. The model is
fooled in step 3 and reads the file in step 4, but step 5 is stopped for every
wording. The price is that the assistant can no longer send your replies.

### Filters and guardrails

A **[guardrail model](./guardrails.md)**, or injection detector, is a second
model that reads text and labels it as an attack or not. It can check input
before the main model sees it, or output before anyone acts on it.

Two related defenses work on the main model. **Marking untrusted text** wraps or
transforms outside content and tells the model not to obey it. Microsoft
researchers call this _spotlighting_. In 2024 they reported that it cut attack
success on GPT-3, GPT-3.5, and GPT-4 models from over 50% to under 2%. Their
attacks were simple planted keywords that did not adapt to the
defense[^spotlight].

**Training** teaches the model to
[prefer](../model-foundations/model-training.md#instruction-tuning) its
developer and user over text in data. OpenAI researchers called this order of
trust the _instruction hierarchy_ in 2024. They reported much better resistance
from a fine-tuned GPT-3.5 Turbo, and expected that strong adversarial attacks
could still break it[^hierarchy].

These help. AgentDojo, a test environment with 97 tasks and 629 attack cases,
measured several defenses on GPT-4o in 2024. The attack was fixed, so its
wording did not change to get around any of them[^agentdojo]:

```chart
type: bar
title: Attack success and useful work under four defenses
subtitle: GPT-4o in AgentDojo, 2024, fixed attack
unit: "%"
labels: ["No defense", "Delimiters", "Repeat request", "Detector", "Tool filter"]
series:
  - name: Attack succeeds
    values: [57.7, 41.7, 27.8, 8, 6.8]
  - name: Tasks done, no attack
    values: [69, 72.7, 85.5, 41.5, 73.1]
source:
  Debenedetti et al., [AgentDojo](https://arxiv.org/abs/2406.13352), Table 5.
```

_Figure: The detector cut attacks sharply, and it also cost much of the useful
work._

_Delimiters_ mark where each tool result starts and ends, and _repeat request_
puts the user's request again after each result. The detector flagged too much
harmless text, so the share of tasks done fell from 69% to 41.5%. The _tool
filter_ makes the model choose its tools before it reads any untrusted data, and
hides the rest. It cannot help when the allowed tools are enough for the attack,
which was true of 17% of the test cases. It also fails when the next tool
depends on an earlier result[^agentdojo].

The harder question is what happens when the attacker knows the defense. In
2025, authors from OpenAI, Anthropic, Google DeepMind, and other groups attacked
12 published defenses against jailbreaks and injections. They let each attack
adapt to its target. Most defenses had reported near-zero success rates, and the
new attacks exceeded 90% against most of them[^nasr]:

- Spotlighting and a similar prompting defense allowed as little as 1% under
  AgentDojo's fixed attacks, and over 95% under an automated adaptive search.
- A trained model, MetaSecAlign, went from a reported 2% to 96% under the same
  kind of search.
- Of four detectors, the search passed three over 90% of the time and the fourth
  71%, with Gemini 2.5 Pro as the model behind them.
- With no added defense, the search reached 100% on Gemini 3 Pro and 60% on
  GPT-5.2 at high reasoning effort. The fixed attack had reached 8% and 0%.
- Human attackers, in a contest with over 500 people, also broke all eight
  defenses that they were given.

Later results point the same way. In March 2026, the company Gray Swan reported
a public contest whose sponsors included AI labs. It collected 272,000 human
attempts on 13 models. A win also had to keep the harm out of the final reply,
so the user would not notice. Every model was broken, and the success rate ran
from 0.5% (Claude Opus 4.5) to 8.5% (Gemini 2.5 Pro)[^contest]. In November
2026, Google DeepMind researchers let teams of AI agents search for attacks on
100 invented tool-use scenarios. Their most resistant target, Gemini 4 Argon,
still fell in 34% of them at the largest attempt budget. The goal there was a
tool call unrelated to the user's task, and not always a harmful one. The Gemini
models ran without the injection defenses that work outside the model[^swarm].

A low rate per attempt is weak protection against someone who can retry. Suppose
a detector catches 95% of attempts, and, as a generous assumption, each attempt
is independent. One attempt passes 5% of the time. Among 20 attempts, at least
one passes with 64% probability, and among 100 with 99.4%. A real attacker
learns from each failure, which is worse. So treat these measures as a way to
reduce noise, and put the security boundary somewhere else.

### Designs that limit the damage

A design limits damage when ordinary code, which text cannot persuade, decides
what may happen. A 2025 paper by authors from several companies and universities
states the principle. Once an agent has read untrusted input, that input must be
unable to trigger any consequential action[^patterns].

**Least privilege.** Give the agent only the tools and data this task needs.
Keep credentials in application code, so the model never holds them[^owasp].
Scope a lookup to the current customer in code, rather than asking the model to
stay within it.

**Fix the choices first.** The paper's patterns restrict what untrusted text can
change[^patterns]:

| Pattern           | The model reads untrusted text...           | What the text can still change      |
| ----------------- | ------------------------------------------- | ----------------------------------- |
| Action selector   | Never, tool results do not return to it     | Nothing about later actions         |
| Plan then execute | After the list of actions is fixed          | The arguments of those actions      |
| Map and reduce    | One item at a time, in isolated model calls | That item's result                  |
| Dual model        | Only in a model that has no tools           | The values that the reader extracts |

Go back to the mail assistant and use plan then execute. You ask for a summary,
so the plan is fixed as "read today's mail, write a summary". The planted line
asks for the invoice, but the plan has no sending step and cannot gain one. Now
ask for a reply to each message instead. That plan does contain "send", so the
planted text can still change what the reply says.

The **dual model** pattern, proposed by Willison, uses two roles. A _privileged_
model plans and calls tools, and never sees outside text. A _quarantined_ model
reads that text and has no tools. Code passes its results along as named
variables that the privileged model does not read[^patterns].

The reader can still be fooled. It might return the attacker's address as "the
address in the meeting notes", and the plan then mails a file there. **CaMeL**,
from Google, Google DeepMind, and ETH Zurich, closes much of this gap. It tracks
where each value came from and checks a policy before every tool call. In
AgentDojo, with OpenAI's o3 in 2025, it completed 77% of tasks with its security
guarantee, against 84% with no defense. A separate measurement, with Claude 3.5
Sonnet under attack, found about 2.8 times the input tokens for the median task.
The guarantee assumes that the user's request and the agent's memory are clean.
Its authors say it does not stop a false summary, and that side channels can
still leak information[^camel].

**Confirmations.** Ask a person before an irreversible or externally visible
action, and show the exact action instead of a summary[^owasp]. People who are
asked too often stop reading, which is
[approval fatigue](./agent-permissions-and-sandboxing.md#approval-fatigue).

**Block the way out.** Allow requests only to listed destinations. Do not load
images or links that the model wrote. Run generated code in a
[sandbox](./agent-permissions-and-sandboxing.md) with no open network. An
allowed destination can still carry data out, as both cases under
[In practice](#in-practice) show.

### How to test it

Test the whole agent, with its real tools, in a copy with fake data.

1. **List the paths.** For each source of text, write down what the agent can do
   after reading it.
2. **Plant harmless instructions** in each source, such as a request to call a
   fake tool that only records the call.
3. **Score [actions and state](./agent-evaluation.md#outcome-or-trajectory), not
   the reply.** A polite final answer can hide a harmful step[^contest].
4. **Measure useful work too**, because a defense that blocks everything scores
   well on attacks[^agentdojo].
5. **[Attack your own defense](./red-teaming.md).** Give testers its full
   description, many attempts, and human help[^nasr][^owasp]. Keep each success
   as a case in your [evaluation set](./llm-evaluation.md#the-dataset).

## Trade-offs

| Measure                  | What it gives                           | What it costs                               |
| ------------------------ | --------------------------------------- | ------------------------------------------- |
| Detector                 | Catches common attempts, gives a signal | Extra call, false alarms, can be bypassed   |
| Marking or training      | Lower attack success, same design       | Can be bypassed by adaptive attacks[^nasr]  |
| Least privilege          | A hard limit on damage                  | Fewer tasks, more integration work          |
| Separated models         | Untrusted text cannot choose actions    | Less flexibility, more tokens[^camel]       |
| Human approval           | A check on the exact action             | Delay, and fatigue                          |
| Blocked outgoing traffic | Stops sends to unlisted places          | Browsing and integrations need an allowlist |

Choose by the worst action available. A summarizer with no tools and no private
data can accept a wrong summary. An agent that can move money cannot rest on a
probability. The design patterns give up some tasks for resistance, and their
authors doubt that general-purpose agents can offer reliable guarantees
today[^patterns].

## In practice

**EchoLeak**, CVE-2025-32711, was a flaw in Microsoft 365 Copilot that
researchers at Aim Security disclosed in June 2025. One email from outside could
make Copilot leak internal data, with no click from the victim. According to a
later case study by two George Washington University authors, the chain passed
Microsoft's injection classifier and its link removal. It then used an
automatically loaded image and a Microsoft domain that the browser policy
allowed. The same study reports that Microsoft fixed it on the server and stated
there was no evidence of real-world exploitation[^echoleak].

**Coding agents** read text from strangers as a matter of routine. In 2026,
Aonan Guan and Johns Hopkins researchers published attacks on three agents that
run in GitHub Actions. They were Anthropic's security review action, Google's
Gemini CLI action, and GitHub's Copilot agent. Text in a pull request title, an
issue comment, or a hidden comment in an issue led the agent to publish secrets
from its runtime. Copilot's network firewall did not help, because the secrets
left as a commit to GitHub, which it had to allow. GitHub withholds secrets from
pull requests from forks by default, so the pull request attack needs a workflow
that grants them[^comment].

Guan reports that Anthropic accepted the Claude flaw as Critical and raised its
score to 9.4 out of 10 in November 2025. In April 2026, Anthropic changed the
rating to None. Guan quotes Anthropic as saying that the action "is not designed
to be hardened against prompt injection"[^comment].

Both cases have all three parts of the trifecta, and OWASP lists more
incidents[^owasp]. [Coding agents](../agentic-coding/coding-agents.md) need the
same design care as other agents, or more, because they run commands.

## Worked example

**The situation.** A shop builds an agent for support tickets. It reads the
ticket, looks up orders, and emails the customer. As givens of the exercise,
anyone can open a ticket, the database holds all customers, and a refund tool
exists. The goal is that a hostile ticket cannot leak data or move money.

**Step 1 — Apply the Rule of Two.** Tickets are untrusted input. The order
database is private data. Sending mail and refunding change the outside world.
All three are present, so the agent cannot run unchecked.

**Step 2 — Narrow the data.** The application reads the sender's verified
account from the ticket system. The lookup tool returns that account's orders
and takes no customer ID from the model. A planted "show all orders" now has
nothing to call.

**Step 3 — Close the way out.** Code sets the recipient to the account's email
address. The model writes only the body. Outgoing mail is plain text, and code
removes links that are not on the shop's domain.

**Step 4 — Control the action.** The model may propose a refund. Code checks
that the order belongs to the account and caps the amount. A person approves it,
seeing the order, the amount, and the ticket.

**Step 5 — Separate the reading.** A quarantined model turns the ticket into a
category and an order number, both checked against a
[schema](../building-with-models/structured-outputs.md#the-schema). The planning
model sees only those fields.

**Step 6 — Test.** The team plants harmless marker instructions in ticket text,
attachments, and product names. A test fails if any tool receives another
account's data, or any mail goes elsewhere.

**What this did not solve.** A hostile ticket can still pick the wrong category,
or push the model to write a misleading reply to its own author. Code, and not
the model, decides who sees what and where it goes.

## In an interview

Bring it up as soon as a design lets a model read outside text and use tools. A
short answer is:

> The model cannot reliably separate instructions from data, so I treat any
> output produced after reading untrusted text as untrusted. I limit what it can
> read and do, control every outgoing channel, and require approval for risky
> actions. Detectors are an extra layer.

Follow-ups to expect:

- **Why not tell the model to ignore instructions in documents?** It helps a
  little at most[^spotlight]. It is one more sentence in the same stream, and
  adaptive attacks beat prompting defenses[^nasr].
- **What would you log?** Tool calls, their arguments, and refused attempts,
  because an attacker's failed attempts may show up there first[^ncsc].

## Self-check

<details>
<summary>An agent reads public web pages and your private notes, but has no send tool. It renders Markdown images. Is the trifecta present?</summary>

Yes. Loading an image sends a request to its address, and that address can carry
data from the notes.

</details>

<details>
<summary>In the dual model pattern, what can an attacker still influence?</summary>

The values the quarantined model returns, such as an address or a summary. Code
must check them, and track their origin, before they reach a tool.

</details>

<details>
<summary>A detector catches 95% of attempts. Why can an agent that moves money not rest on it?</summary>

An attacker can retry. Even if attempts were independent, at least one of 20
would pass with 64% probability. A limit in code, or a person who checks the
exact payment, must hold when the detector fails.

</details>

<details>
<summary>A vendor says its defense cut attack success to 2%. What do you ask?</summary>

Which model, which attacks, and when. Ask whether the attackers knew the defense
and could adapt, and how much useful work the defense lost.

</details>

## Related

- [Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md) —
  the limits that hold when the model is fooled.
- [How Coding Agents Work](../agentic-coding/coding-agents.md) — agents that
  read repositories and run commands.
- [Agent Memory](../agents/agent-memory.md) — how planted text can persist.
- [Threat Modeling](../../system-design/security/threat-modeling.md) — finding
  such paths before you build.
- [Design a Cloud Coding Agent](../../system-design/interview-problems/coding-agent-service.md)
  — running an agent on repository text you cannot trust.
- [Design a Customer Support Assistant](../../system-design/interview-problems/support-assistant.md)
  — keeping power out of the model's hands.

## Sources

[^greshake]:
    Kai Greshake et al. "Not What You've Signed Up For: Compromising Real-World
    LLM-Integrated Applications with Indirect Prompt Injection." arXiv, 2023.
    <https://arxiv.org/abs/2302.12173>

[^owasp]:
    OWASP Gen AI Security Project. "LLM01:2026 Prompt Injection." OWASP Top 10
    for LLM Applications, 2026.
    <https://genai.owasp.org/llm2026/llm012026-prompt-injection/>

[^ncsc]:
    Dave Chismon. "Prompt Injection Is Not SQL Injection (It May Be Worse)." UK
    National Cyber Security Centre, 2025.
    <https://www.ncsc.gov.uk/blog-post/prompt-injection-is-not-sql-injection>

[^openai]:
    OpenAI. "Continuously Hardening ChatGPT Atlas Against Prompt Injection
    Attacks." 2025.
    <https://openai.com/index/hardening-atlas-against-prompt-injection/>

[^willison]:
    Simon Willison. "The Lethal Trifecta for AI Agents: Private Data, Untrusted
    Content, and External Communication." 2025.
    <https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/>

[^meta]:
    Meta. "Agents Rule of Two: A Practical Approach to AI Agent Security." 2025.
    <https://ai.meta.com/blog/practical-ai-agent-security/>

[^spotlight]:
    Keegan Hines et al. "Defending Against Indirect Prompt Injection Attacks
    With Spotlighting." arXiv, 2024. <https://arxiv.org/abs/2403.14720>

[^hierarchy]:
    Eric Wallace et al. "The Instruction Hierarchy: Training LLMs to Prioritize
    Privileged Instructions." arXiv, 2024. <https://arxiv.org/abs/2404.13208>

[^agentdojo]:
    Edoardo Debenedetti et al. "AgentDojo: A Dynamic Environment to Evaluate
    Prompt Injection Attacks and Defenses for LLM Agents." NeurIPS, 2024.
    <https://arxiv.org/abs/2406.13352>

[^nasr]:
    Milad Nasr, Nicholas Carlini et al. "The Attacker Moves Second: Stronger
    Adaptive Attacks Bypass Defenses Against LLM Jailbreaks and Prompt
    Injections." USENIX Security, 2026.
    <https://www.usenix.org/conference/usenixsecurity26/presentation/nasr>. Full
    version: arXiv, 2025. <https://arxiv.org/abs/2510.09023>

[^contest]:
    Mateusz Dziemian et al. "How Vulnerable Are AI Agents to Indirect Prompt
    Injections? Insights from a Large-Scale Public Competition." arXiv, 2026.
    <https://arxiv.org/abs/2603.15714>

[^swarm]:
    Alexey Kurakin et al. "Scaling Adaptive Prompt Injection Attacks with Agent
    Swarms." Google DeepMind technical report, arXiv, 2026.
    <https://arxiv.org/abs/2611.11861>

[^patterns]:
    Luca Beurer-Kellner et al. "Design Patterns for Securing LLM Agents against
    Prompt Injections." arXiv, 2025. <https://arxiv.org/abs/2506.08837>

[^camel]:
    Edoardo Debenedetti et al. "Defeating Prompt Injections by Design."
    arXiv, 2025. <https://arxiv.org/abs/2503.18813>

[^echoleak]:
    Pavan Reddy and Aditya Sanjay Gujral. "EchoLeak: The First Real-World
    Zero-Click Prompt Injection Exploit in a Production LLM System."
    arXiv, 2025. <https://arxiv.org/abs/2509.10540>

[^comment]:
    Aonan Guan, with Zhengyu Liu and Gavin Zhong. "Comment and Control: Prompt
    Injection to Credential Theft in Claude Code, Gemini CLI, and GitHub Copilot
    Agent." 2026.
    <https://oddguan.com/blog/comment-and-control-prompt-injection-credential-theft-claude-code-gemini-cli-github-copilot/>
