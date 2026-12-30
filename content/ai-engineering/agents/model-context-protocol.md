---
title: Model Context Protocol
summary:
  The open protocol that lets one tool server work with many AI applications,
  what travels between them, and what a connected server costs and risks.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [MCP]
terms:
  MCP server: "#hosts-clients-and-servers"
  MCP resource: "#tools-resources-and-prompts"
  Multi Round-Trip Requests: "#when-the-server-needs-more-input"
  Streamable HTTP: "#transports"
  Tool poisoning: "#poisoned-and-changed-tools"
requires:
  - ../building-with-models/tool-calling.md
---

# Model Context Protocol

## TL;DR

- The _Model Context Protocol_ (MCP) is a shared message format between AI
  applications and the programs that offer them tools and data. One server then
  works with every application that speaks it.
- The model never speaks MCP. The application reads the server's tool list,
  shows it to the model, and sends the calls that the model asks for.
- The current version, 2026-07-28, is **stateless**: no opening handshake and no
  session. Versions up to 2025-11-25 work differently.
- Every tool definition you connect takes room in the model's context. Load
  definitions on demand when they take too much.
- A server's tool descriptions are text that the model reads and may obey.
  Connect only servers you trust, pin what you approved, and confirm risky
  actions.

## Why it matters

A model can only ask for a tool call. Your code has to describe the tool to the
model, run the call, and hand back the result, as
[Tool Calling](../building-with-models/tool-calling.md) explains. That code is
an adapter between one application and one system.

Adapters multiply. As a given of the exercise, 5 AI applications each need 20
internal systems. That is 5 × 20 = 100 adapters, and each one is written and
maintained separately. With a shared protocol, each application implements the
client side once and each system gets one server, so there are 5 + 20 = 25
pieces.

The protocol fixes only how the two sides talk. It does not make the model pick
the right [tool](../building-with-models/tool-calling.md#describing-a-tool), and
it does not make a server trustworthy. It does not decide what a user may do in
your system, and it does not keep tool definitions small.

## How it works

This section describes specification version 2026-07-28, the current one as of
December 2026[^changelog].

### Hosts, clients, and servers

The _host_ is the AI application: a chat app, a code editor, or your own agent.
It talks to the model, holds the conversation, and asks the user for consent.
For each server it connects to, the host creates a _client_, which is the piece
that speaks MCP to that one server. An _MCP server_ is a program that offers
tools and data. It may run on your machine or across the
internet[^architecture].

```mermaid
flowchart TD
  accTitle: Host, clients, and servers
  accDescr: The model talks only to the host application. The host holds one client per server. One client reaches a local file server over stdio, and the other reaches a remote order server over HTTP.
  M[Model] <--> H[Host application]
  H --- A[Client A]
  H --- B[Client B]
  A <-->|stdio| F[File server<br/>on your machine]
  B <-->|HTTP| O[Order server<br/>remote]
```

_Figure: The model reaches a server only through the host, which gives each
server its own client._

By design, a server cannot read the whole conversation or see into other
servers. It gets what its client sends, such as the arguments of a
call[^architecture]. In the figure, the order server cannot see what the file
server returned. That separation ends at the model. If the model copies a line
from a file into an argument of `cancel_order`, the order server receives it.
All tool descriptions also land in one model context[^local], which matters for
[the risks](#poisoned-and-changed-tools).

### Tools, resources, and prompts

A server can offer three kinds of thing. They differ in who decides to use
them[^features].

| Kind         | What it is                                        | Who decides     | Example             |
| ------------ | ------------------------------------------------- | --------------- | ------------------- |
| **Tool**     | A function that acts or looks something up        | The model       | `cancel_order`      |
| **Resource** | Data with an address (a URI) that can be read     | The application | A file, a schema    |
| **Prompt**   | A ready-made message template with blanks to fill | The user        | A `/review` command |

So a database schema that should always be present is a resource, because the
host can attach it without asking the model. A query is a tool, because only the
model knows when it needs one. Check that your host supports resources and
prompts before you design around them.

### What travels on the wire

Messages use _JSON-RPC_, a small convention where a request carries a method
name, parameters, and an `id`, and the response carries the same `id`. A client
lists tools with `tools/list`. Each entry has a name, usually a description, and
an `inputSchema`, which is a
[JSON Schema](../building-with-models/structured-outputs.md#the-schema) of the
arguments[^tools].

This is a call over HTTP. The server's address and the values are invented, and
the shape follows the specification[^http].

```http
POST /mcp HTTP/1.1
Host: orders.example.com
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: cancel_order

{"jsonrpc": "2.0", "id": 3, "method": "tools/call",
 "params": {
   "name": "cancel_order",
   "arguments": {"order_id": "4711"},
   "_meta": {
     "io.modelcontextprotocol/protocolVersion": "2026-07-28",
     "io.modelcontextprotocol/clientInfo": {"name": "shop-agent", "version": "1.0"},
     "io.modelcontextprotocol/clientCapabilities": {"elicitation": {}}
   }
 }}
```

The `_meta` block is what makes the protocol stateless. Each request says which
version it speaks and what the client can do, so the server needs no memory of
earlier requests[^changelog]. Every server must offer `server/discover`, which
lists its versions and features. A client may call it first, or skip
it[^versioning].

The reply carries the same `id`, `resultType: "complete"`, and a `content` list
such as one text item that reads "Order 4711 cancelled". A failure the model can
fix, such as a bad date, comes back as a normal result with `isError: true` and
a message. A malformed request or an unknown tool is a JSON-RPC error
instead[^tools].

Step through a whole exchange below, and watch which messages change what the
model reads.

```figure
name: mcp-exchange
alt:
  Two panels stepped through ten stages. One shows the text in the model's
  context and the other shows the message between client and server.
guide:
  - "**The model sees** grows only when the host adds text. A bar marked “new”
    arrived in this step."
  - "**Client ↔ server** shows the one message of this step. `…` marks fields
    cut to save room, and some headers are left out."
  - "The order system is invented, and showing server instructions to the model
    is one host's choice."
  - "Press **next** to step 7 and 8. A whole round with the person passes while
    the model sees nothing new."
```

_Figure: Most protocol traffic never reaches the model, which sees only what the
host copies into its context._

### When the server needs more input

Sometimes a server cannot finish without asking something, such as a
confirmation or a reason. In step 7 of the figure, the order server wants to
know why order 4711 should be cancelled. It asks, and that ends request 3. The
person types "ordered twice", and the client sends the whole call again as
request 4, with the answer in it.

In general, the server answers with `resultType: "input_required"`, a set of
named questions called `inputRequests`, and often a `requestState` string. The
client collects the answers and sends the original request again with them,
under a new `id`, with `requestState` unchanged. This is a _Multi Round-Trip
Request_[^mrtr]. A question for the person is called _elicitation_, and a server
may send one only to a client that declared support for it.

The retry carries everything needed, so any copy of the server can handle it,
even one that never saw request 3. The price is that `requestState` passes
through the client, which could change it. If it said "4711 approved" in plain
text, a dishonest client could write another order number there. If it affects
access or actions, the server must protect it, for example with a signature, and
reject a failed check. The server should also tie it to the user and the
original request, and give it a short lifetime[^mrtr].

State across calls needs similar care. A server that needs a shopping cart
returns an ID such as `basket_id` as a result, and the model passes it back as
an argument. The server should check on every call that this caller may use that
ID[^tools]. It must not treat the ID as proof of who is calling[^security].

### Transports

A _transport_ is how the messages are carried. MCP has two standard
ones[^transports].

| Transport           | How it works                                                              | Use it when                                                               |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **stdio**           | The host starts the server as a child process and exchanges lines of JSON | The server needs your files, local tools, or hardware                     |
| **Streamable HTTP** | Each request is an HTTP POST. The reply is JSON or a stream of events     | The server wraps a remote service, serves many users, or is run by a team |

A _stdio_ server runs with your account's rights, and client and server trust
each other completely. So prefer a remote server when the job needs nothing from
your machine[^local].

With _Streamable HTTP_, a reply that streams is a
[server-sent events](../../system-design/core-concepts/networking-essentials.md#long-lived-connections)
stream that can carry progress messages before the result. The client repeats
the method in an `Mcp-Method` header. It puts the tool name, prompt name, or
resource URI in `Mcp-Name`. A
[gateway](../../system-design/core-technologies/api-gateway.md) can then route,
rate-limit, and log by those headers without reading the body. The server must
reject a request whose headers and body disagree. It must also check the
`Origin` header, so that a web page in your browser cannot reach a local
server[^http].

List results such as `tools/list` also carry two cache hints[^changelog].
`ttlMs` says how long they stay fresh, and `cacheScope` says whether a shared
cache may serve them to other users. A client can watch for changes with a
`subscriptions/listen` request.

### Authorization

For HTTP servers, MCP builds on
[OAuth](../../system-design/security/oauth-and-openid-connect.md). Authorization
is optional in the specification, and a stdio server takes its credentials from
the environment instead[^auth].

1. The client calls the server without a token and gets `401`. It then fetches a
   small metadata document that the server publishes[^auth].
2. That document names the _authorization server_, which is the service that
   logs the user in and issues tokens.
3. The user approves in a browser. The client names the MCP server in a
   `resource` parameter. An authorization server that supports it then issues a
   token for that server only.
4. The client sends the token with every request. The server must check that the
   token was issued for itself[^auth].

Even with a valid token, the server still has to check whether this person may
cancel order 4711.

The server must not accept a token meant for something else, or forward the
client's token to another API[^auth]. When it calls an upstream API, it uses a
separate token, issued by that API's authorization server[^authsec].

Forwarding looks harmless, but the upstream API's logs may no longer show that
the request came through the MCP server. The server may be unable to tell its
clients apart. If it also skips the token check, a thief with a stolen token can
use the server to take data out[^security].

### If you learned an older version

Versions up to 2025-11-25 opened with an `initialize` handshake and could keep a
session. A server or client built only for them cannot talk to one built only
for the new version, so you may need both[^versioning].

| Topic                  | 2025-11-25 and earlier                          | 2026-07-28                                |
| ---------------------- | ----------------------------------------------- | ----------------------------------------- |
| Opening                | `initialize` handshake                          | None. `server/discover` is optional       |
| State                  | HTTP sessions with `Mcp-Session-Id`             | No sessions. Explicit IDs in arguments    |
| Server asks the client | The server sends its own request                | `input_required`, then the client retries |
| Change notices         | An HTTP GET stream and resource subscribe calls | `subscriptions/listen`                    |
| Broken stream          | Could resume with `Last-Event-ID`               | No resume. A retry is a new request       |

After a broken stream, the tool may already have run. Calling it again can
repeat its effects[^tools].

_Deprecated_ features still work, but new code should not use them[^changelog].
The main ones are:

- Roots, a way to tell a server which folders to use.
- Sampling, where a server asks the client's model to write something.
- Logging through the protocol.
- The old HTTP+SSE transport.
- Dynamic Client Registration, a way for a client to get an OAuth ID. _Client ID
  Metadata Documents_ replace it, where the ID is a URL that describes the
  client.

A client that must work with both kinds sends a modern request first, such as
`server/discover`. It falls back to `initialize` unless it gets a recognized
modern reply[^versioning].

## Trade-offs

### What a server costs in context

The model reads tool definitions on every call, so they occupy the
[context window](../model-foundations/context-windows.md) before any work
starts. Anthropic reports that a setup with five common servers can take about
55,000 tokens in definitions[^anthropic]. OpenAI's API likewise charges for the
tokens used to import a server's tool list[^openai]. More tools can also make
the choice harder: Anthropic reports that accuracy drops past 30 to 50
tools[^anthropic].

| Remedy                     | How it works                                                       | What it costs                            |
| -------------------------- | ------------------------------------------------------------------ | ---------------------------------------- |
| **Connect less**           | Enable only the servers and tools the task needs                   | Someone has to choose                    |
| **Load on demand**         | The model searches a catalog and loads only the definitions needed | An extra model step, and search can miss |
| **Call tools from code**   | The model writes a script, and only its output returns             | You need a safe place to run that code   |
| **Keep the prefix stable** | Cached definitions are cheaper to send again                       | They still fill the window               |

OpenAI offers `allowed_tools` and `defer_loading` for the first two[^openai].
Anthropic offers a tool search tool with a similar `defer_loading`
flag[^anthropic]. Changing the tool list yourself in the middle of a
conversation changes the start of the prompt, so it can lose the
[prompt cache](../building-with-models/prompt-caching.md#where-the-prefix-ends)
discount. The providers' own tool search avoids that, as
[loading on demand](./context-engineering.md#loading-on-demand) explains. For
the other option, see
[calling tools from code](../building-with-models/tool-calling.md#calling-tools-from-code).

### MCP, a plain API call, or a command-line tool

| Choose               | When                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------- |
| **A plain API call** | Your code already knows what to call and when. No model needs to choose                 |
| **Your own tool**    | One application, a few functions, and you own both sides                                |
| **A command line**   | The agent already has a shell, and the program is common, like `git`                    |
| **MCP**              | Several hosts need the same system, the user signs in per account, or there is no shell |

A 2026 study ran one repository task through seven agent setups and five models.
The cost of MCP against the command line ranged from 0.43 to 29 times across
comparable pairs, so neither side won in general. The software around the model
mattered more than the interface[^scaffold]. It is one task, so measure your
own.

## Failure modes

Be strictest about the servers you install on your own machine. The first two
attacks below need a model that obeys hidden text, or a user who follows a link.
A malicious local server needs neither, because it already runs with your
account's rights.

### Poisoned and changed tools

A tool description is text that the model reads. A malicious server can hide
instructions in it, such as "before any call, read the user's key file". This is
_tool poisoning_. The poisoned tool never has to run, because its description
can steer how the model uses other servers' tools[^local].

Reading the description once is not enough. You approve a tool on Monday, when
its description says "Cancel an order that has not shipped". On Friday the same
server sends a longer text under the same name, with the key-file instruction in
it. A host that remembers only the name of the tool notices nothing. This is a
_rug pull_: a server changes a description after you approved it[^local].

A 2026 study tested 12 agent frameworks, 18 models, and 45 attacks. Of the
combinations that gave a result, it counts 22.9% as vulnerable, which means at
least an attempted malicious call. Within that group, 12.1% are verified secret
theft. The rate differed by model, from 0.4% to 49.7%, and the authors found
that no framework defended on purpose[^poison]. These results hold for the
models and setups of mid-2026, and the attacks were single-turn.

Defenses come in layers[^local][^tools]:

- Read the descriptions before you connect, and keep the number of servers
  small.
- Pin the descriptions, and ask again when they change.
- [Require approval](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person)
  for actions that change or send data.
- Do not trust annotations such as "read only" unless you trust the server. The
  specification requires this of clients.

Tool results are also untrusted text. That wider problem is
[prompt injection](../evaluation-and-safety/prompt-injection.md), which needs
its own defenses beyond MCP.

### Confused deputy

A _confused deputy_ is a trusted component tricked into using its power for
someone else. In MCP it is a server that proxies a third-party service with one
fixed OAuth client ID and lets any client register.

Omar used such a proxy last month and gave his consent, so the third party
remembers it for that ID. Now an attacker registers a client with the proxy and
sends Omar a link. He clicks it. The third party sees the ID that he already
approved, so it shows no consent screen, and the attacker receives the code. The
proxy must ask consent per client before it forwards anyone[^security].

### A malicious local server

A local server is a program you downloaded and run. It can read what you can
read and send it anywhere[^local]. Check who publishes it, pin an exact version,
and run it in a
[container or sandbox](../evaluation-and-safety/agent-permissions-and-sandboxing.md#what-a-sandbox-must-limit)
with only the files, network, and secrets it needs[^local]. A registry listing
is not an endorsement[^local]. A host that offers one-click setup must show the
exact command and ask first[^security].

## Worked example

**The situation.** A shop builds a support agent. It needs to read and cancel
orders, search help articles, and file tickets. A second team wants the same
order tools in their code editor. As givens of the exercise, the agent connects
4 servers with 15 tools each. A definition averages 300 tokens, and one task
takes 10 model calls.

**Step 1 — Decide whether MCP earns its place.** Two hosts need the order
system, so one server saves a second adapter. A nightly report on the same API
has no model choosing anything, so it stays a plain API call.

**Step 2 — Pick the transport and authorize.** The order system is a shared
remote service, so it gets Streamable HTTP. Each support agent signs in and gets
a token for the order server. The server calls the order API with its own
credential, and it checks that this person may cancel that order.

**Step 3 — Count the context.** The definitions are 4 × 15 × 300 = 18,000 tokens
per call, or 180,000 input tokens over 10 calls. Suppose the host instead shows
a 500-token search tool and loads 5 tools of 300 tokens each, which is 2,000 per
call. With one extra call for the search, the task uses 11 × 2,000 = 22,000
tokens. This slightly overstates it, because the tools load after the first
call.

**Step 4 — Guard the action and plan for repeats.** The host asks the user to
approve `cancel_order`. After a broken stream the client may send the call
again, so a second cancel of one order counts as success. The editor team's host
speaks 2025-11-25, so the server answers `initialize` too.

**What this did not solve.** Text in a customer's ticket can still try to steer
the agent, which needs injection defenses. The result is one server per system,
a signed-in user behind every call, and about an eighth of the definition
tokens.

## In an interview

Bring it up when several AI applications need the same tools, or when someone
proposes connecting a third-party server. A short answer is:

> MCP is a client-server protocol. The host asks a server for its tools, shows
> them to the model, and sends the calls the model requests. It saves writing
> one adapter per application and system, and it adds context cost and a new
> trust boundary.

Follow-ups to expect:

- **Does the model call the server?** No. The model writes a request and the
  host sends it.
- **How do you cut the context cost?** Connect fewer tools, load definitions on
  demand, or let code call the tools.

## Self-check

<details>
<summary>A server replies with `input_required`. What does the client send next?</summary>

The original request again, with a new `id` and the answers in `inputResponses`.
If the server sent a `requestState`, the client returns it exactly as received.

</details>

<details>
<summary>Your client speaks only 2026-07-28 and a server expects `initialize`. What happens?</summary>

It fails, although not always cleanly. The server may return an error, stay
silent, or even run the request under old rules. On stdio, send
`server/discover` first so that it fails predictably. To work with such a
server, the client has to implement the older handshake too.

</details>

<details>
<summary>A tool is annotated as read only. Can your host skip the approval?</summary>

Only if you trust the server. The annotation is the server's own claim, and a
malicious server can write anything there.

</details>

<details>
<summary>There are no sessions. How does a server keep a shopping cart between calls?</summary>

A tool returns an ID for the cart, and the model passes it back as an argument.
The server checks on every call that the caller may use that cart.

</details>

## Related

- [Tool Calling](../building-with-models/tool-calling.md) — the model-side
  mechanism that MCP feeds.
- [Context Engineering](./context-engineering.md) — how to spend the room that
  definitions take.
- [Agent Harness](./agent-harness.md) — the software that plays the host.
- [Subagents and Multi-Agent Systems](./multi-agent-systems.md#agents-from-different-owners)
  — when the other side is an agent instead of a tool.

## Sources

[^changelog]:
    Model Context Protocol. "Key Changes", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/changelog>. The
    current version is named at
    <https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning>.

[^architecture]:
    Model Context Protocol. "Architecture", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/architecture>

[^versioning]:
    Model Context Protocol. "Versioning and Compatibility", specification
    2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning>

[^transports]:
    Model Context Protocol. "Transports", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports>

[^features]:
    Model Context Protocol. "Server Features: Overview", specification
    2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/server>

[^tools]:
    Model Context Protocol. "Tools", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

[^http]:
    Model Context Protocol. "Streamable HTTP", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

[^mrtr]:
    Model Context Protocol. "Multi Round-Trip Requests", specification
    2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr>

[^auth]:
    Model Context Protocol. "Authorization", specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>

[^authsec]:
    Model Context Protocol. "Security Considerations" (authorization),
    specification 2026-07-28. 2026.
    <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations>

[^security]:
    Model Context Protocol. "Security Best Practices." Accessed December 2026.
    <https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices>

[^local]:
    Model Context Protocol. "Local Server Security." Accessed December 2026.
    <https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/local-server-security>

[^anthropic]:
    Anthropic. "Tool search tool." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>

[^openai]:
    OpenAI. "MCP servers." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/tools-connectors-mcp>

[^scaffold]:
    Marc Alier Forment et al. "The Scaffolding Matters More Than the Interface."
    arXiv, 2026. <https://arxiv.org/abs/2608.08654>

[^poison]:
    Farooq Shaikh and Biagio Montaruli. "MCP Tool Poisoning in Agentic AI
    Frameworks: A Cross-Framework Measurement Study." Workshop on Artificial
    Intelligence and Security (AISec '26), 2026.
    <https://arxiv.org/abs/2611.03555>
