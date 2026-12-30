---
title: Contract Testing
summary:
  Tests that check two services agree on their messages, one side at a time, so
  that each side can deploy without a shared test environment.
type: concept
status: reviewed
tags: [testing, api, messaging]
last-verified: 2026-12-30
aliases: [consumer-driven contracts, consumer-driven contract testing]
terms:
  Pact (contract): "#consumer-driven-contracts"
  Provider state: "#verifying-the-provider"
  Schema compatibility check: "#schema-checks-instead"
requires:
  - ./test-doubles.md
---

# Contract Testing

## TL;DR

- A _contract_ records what one service expects to send and receive from
  another. Each side is tested against it alone, so neither needs the other to
  be running.
- In **consumer-driven contracts**, the caller's tests write the contract and
  the called service replays it. The provider learns which fields somebody
  really uses.
- A contract checks the parts of messages that the other side relies on: fields,
  types, and sometimes exact values. Business rules and side effects belong in
  each service's own tests.
- "Safe to deploy" is a question about versions: was this build verified against
  everything that runs in production now?
- When you cannot name your consumers, compare the new OpenAPI or Protobuf
  schema with the old one instead. That check is cheaper and knows less.

## Why it matters

Suppose a web app calls an orders service, and two different teams own them. The
orders team renames a field from `total` to `amount`. Its own tests pass,
because they were updated with the code. The web team's tests pass too, because
they run against a fake orders service that still says `total`. Production is
where the two disagree first.

The obvious answer is to deploy everything into one environment and run
[end-to-end tests](./testing-strategy.md#levels-and-sizes) there. It catches the
rename, and it gets harder as teams are added. A shared environment makes tests
collide, and reserving time in it does not scale with more engineers or
services[^swe]. A failure can sit anywhere along the chain, so somebody has to
work out which team owns it[^swe].

A little arithmetic shows the pressure. Take, as a given of the exercise, that
each service's build in the shared environment works 95% of the time,
independently of the others. With 6 services, all of them work together 0.95⁶,
or about 74% of the time. With 20 services it is 0.95²⁰, or about 36%. Most runs
would then fail for reasons unrelated to your change.

Contract testing splits the one big question into small ones. Each asks whether
one caller and one service still understand each other.

## How it works

### The gap between two green builds

A _consumer_ is the application that uses data or behavior, and a _provider_ is
the one that offers it. Over HTTP, the consumer sends the request. On a queue,
the consumer reads the message and the provider writes it[^pact-how].

The consumer's tests replace the provider with a
[test double](./test-doubles.md), which is a stand-in. The person who writes the
double usually did not write the real service, so the double can be wrong from
the start. It can also go stale, because a change to the real service sends no
signal to it[^swe].

A contract closes that gap. It is the list of what the double was told to expect
and answer, saved as a file. The real provider is then tested against the same
file, so a double that lies makes a build fail.

### Consumer-driven contracts

In the usual form, the consumer writes the file. Ian Robinson described the
pattern in 2006. Each consumer states what it expects, and the sum of those
expectations tells the provider which obligations it has to keep while it
changes[^robinson].

[Pact](https://docs.pact.io/) is one widely used tool for it, and its contract
is called a _pact_. A pact is a set of _interactions_. For HTTP, each
interaction holds a request the consumer will send and the minimum response it
needs[^pact-how].

A shared server, the _contract store_ (the Pact Broker in Pact), keeps each pact
and each verification result by application version[^cid].

```mermaid
sequenceDiagram
    accTitle: Exchange of a consumer-driven contract
    accDescr: The consumer tests against a double and publishes the contract, the provider fetches and replays it and publishes the result, and the consumer asks the store whether it may deploy.
    participant C as Consumer CI
    participant S as Contract store
    participant P as Provider CI
    C->>C: test against a double
    C->>S: publish contract v24
    P->>S: fetch contracts
    S-->>P: contract v24
    P->>P: replay on real provider
    P->>S: publish pass or fail
    C->>S: may v24 deploy?
    S-->>C: yes or no
```

_Figure: The two builds never meet. They exchange a file and a verdict through
the store, each on its own schedule._

(_CI_, [continuous integration](../delivery/continuous-integration.md), is the
automated build and test run that follows each change.)

Put the rename from the opening through it. The contract says that the web app
needs `total`. The orders build fetches it and replays it against its own code,
which now returns `amount`. The replay fails there, before any deploy, and
nobody had to start the web app.

The mechanism fits in a few lines. This sketch is not a tool's API. It shows
type matching on a response, where every listed field must be there with the
right type and extra fields are ignored. Pact compares a value exactly unless
you ask for a looser rule, called a _matcher_, such as "any number"[^matching].
Requests are stricter, because Pact rejects an unexpected field in a JSON body
or query string[^matching].

```ts
type Shape = Record<string, "string" | "number" | "boolean">;

// Written by the consumer. Only fields its code reads are listed.
const interaction = {
  given: "order 7 is paid",
  request: { method: "GET", path: "/orders/7" },
  response: { status: "string", total: "number" } satisfies Shape,
};

// Run by the provider on the body its real code returned.
function broken(expected: Shape, body: Record<string, unknown>): string[] {
  return Object.keys(expected).filter(
    field => typeof body[field] !== expected[field],
  );
}
```

A body of `{ status: "paid", amount: 30 }` makes `broken` return `["total"]`, so
the build fails. A body with `status`, `total`, and an extra `note` returns an
empty list, because the contract never mentions `note`. A `total` of 300 for an
order of 30 passes as well. The check promises a number, and it does not promise
the right one.

Robinson's point was that consumers should also be tolerant when they read. A
consumer that validates the whole document breaks on changes to parts it never
uses[^robinson].

### Verifying the provider

_Provider verification_ sends each request in the contract to the real provider.
It passes if each response holds at least what the contract
describes[^pact-how].

Most requests need data to exist first. A _provider state_ is a named
precondition, such as `order 7 is paid`. The consumer writes the name into the
interaction, and the provider team writes the code that sets up that
situation[^states]. The setup can insert rows directly, or stub a system further
downstream to force an error[^states].

Each interaction is verified on its own, with nothing carried over from the one
before[^states]. A test that relies on an earlier one would bring back the
ordering failures that the contract was meant to remove.

A consumer can publish an expectation that the provider has not built yet, and
that should not block the provider's release. Pact's _pending pacts_ setting
reports such a failure without failing the provider's build. Once a code branch
of the provider passes that version of the contract, a later failure does fail
the build there. As of December 2026, Pact's documentation still asks you to
switch it on[^pending].

### What a contract must not check

A contract answers "do we understand each other?" It does not answer "is the
provider correct?" A contract test checks no side effects, so an order that was
accepted but never saved still passes[^cdct-func].

Over-specifying is the common mistake. Suppose usernames are limited to 20
characters, and the consumer's contract asserts the exact error for 21. The
provider later raises the limit to 50. No consumer is harmed, yet the contract
fails[^cdct-func]. So:

- **Assert one example of each kind of response** the consumer handles
  differently, such as success, "not found" and "invalid input". Leave the list
  of validation rules to the provider's tests[^cdct-func].
- **Match responses loosely.** Require the type rather than the value, unless
  the consumer's behavior depends on the value[^consumer].
- **List only what the consumer reads.** An assertion about a field that would
  not affect the consumer only blocks the provider[^consumer].
- **Test the client code, not the screens.** Pact's guidance keeps these tests
  on the classes that make the calls, because tests through the UI multiply
  interactions[^consumer].

A contract tries only a few values, which has a price. In one study, researchers
seeded defects into a project of their own and checked which ones its new
contract tests could find. Twelve stayed out of reach, and 11 of them changed
the allowed range of a value[^study]. Cover ranges that matter with the
provider's own tests, and tell consumers when a range changes.

### Contracts for messages

With a queue or an event stream there is no request and response. The contract
instead describes the minimum message that the consumer needs[^pact-how].

The test leaves the broker out. You split your code into two parts. A thin
adapter talks to Kafka, SQS or whatever carries the message, and a handler works
on the decoded payload. The consumer test feeds the contract's example to the
handler. The provider test calls the code that builds the message and compares
the result[^pact-how].

Delivery, ordering and duplicates stay outside the contract, so test them
separately. Code that mixes publishing with other work also makes this split
harder. The team in the study above published through an
[outbox table](../../system-design/concurrency-and-transactions/transactional-outbox.md#the-outbox-table).
It had to start a database, a relay and a broker to produce its message
contracts[^study].

A
[schema registry](../architecture/event-driven-architecture.md#event-contracts)
covers part of the same ground for events. It rejects an incompatible schema,
but it does not know which fields any consumer reads.

### Knowing it is safe to deploy

A passing verification is a fact about two versions. Version 24 of the web app
may pass against version 58 of orders and fail against version 56, which is the
one in production.

The store therefore keeps a _matrix_ of consumer versions against provider
versions, with a result in each tested cell. Your deployment pipeline also tells
it which version now runs in each environment. Before a deploy, it asks whether
the new version has a passing result against every connected application that
runs there. Pact calls the command `can-i-deploy`, and the recording step
`record-deployment`[^cid].

| Web version | Orders version | Verified | Orders in production |
| ----------- | -------------- | -------- | -------------------- |
| 23          | 56             | pass     | 56                   |
| 24          | 56             | fail     | 56                   |
| 24          | 58             | pass     | not yet deployed     |

Here web 24 has to wait until orders 58 is out. Orders 58 has a check of its own
to pass. If web 23 is still live, the gate needs a result for web 23 against
orders 58, and the table has none yet.

The gate is only as good as its records. A deploy or rollback that nobody
records leaves it answering about a system that no longer exists.

### Schema checks instead

Sometimes the consumers cannot write tests for you, because they are outside
your organization or too many to know. You can still protect them from the
provider side. A _schema_ is a machine-readable description of the messages,
written in OpenAPI for HTTP APIs or in Protobuf for
[gRPC](../../system-design/core-concepts/api-design.md#three-styles-of-contract)
and messages.

A _schema compatibility check_ compares the new schema with the previous one in
the build, and fails on a breaking change. It asks what the provider used to
promise and no longer does, while a contract asks what one consumer reads. So
the check can report that `total` is gone, but not that the web app needs it.
[API Design](../../system-design/core-concepts/api-design.md#changing-the-contract)
covers which changes break, and
[schema evolution](../../system-design/core-concepts/data-modeling.md#schema-evolution)
covers how to make them in steps. Two examples of the tools:

- **oasdiff** compares OpenAPI documents. It judges a change against what the
  document declares, even if your server happens to accept more[^oasdiff].
- **`buf breaking`** compares Protobuf schemas. You choose how strict it is. A
  renamed field keeps the binary format but breaks
  [generated source code](../../frontend-engineering/frontend-in-practice/types-at-the-edges.md#types-from-one-source)
  and the JSON encoding[^buf].

The check reads documents, so it cannot see whether the server obeys them. Pair
it with a test that runs the real provider against its own schema. Some products
then compare each consumer's contract with that schema, without replaying it.
SmartBear calls this _bi-directional contract testing_, and itself rates its
guarantees as weaker than consumer-driven ones[^bdct].

Contracts can also start with the producer. Spring Cloud Contract supports both
directions. It generates server tests and client stubs from the contracts, for
HTTP and for messages[^spring]. Spring stopped maintaining it in July 2026, and
one of its original creators now continues the project as
Stubborn[^spring-move].

## Trade-offs

| Approach         | What it knows                    | What it needs                   | What it misses                     |
| ---------------- | -------------------------------- | ------------------------------- | ---------------------------------- |
| End-to-end tests | Real behavior of the whole chain | A running environment with data | Little, but it is slow and unclear |
| Consumer-driven  | What each consumer actually uses | Cooperating teams and a store   | Behavior and untried values        |
| Schema diff      | What the provider declares       | A schema kept true to the code  | Who uses what                      |

Google describes another route as its most popular one. A larger test records
the traffic to a dependency, and smaller tests replay it[^swe].

The gains of consumer-driven contracts are speed and knowledge. The costs are a
store to run and provider states to maintain. Teams also have to agree on shared
conventions, which Robinson counts as added complexity[^robinson]. The pattern
does not remove [coupling](../code-design/coupling-and-cohesion.md), but it
makes hidden coupling visible[^robinson].

The evidence is thin. A 2025 study reviewed 11 papers and added its own action
research, meaning the authors changed a real project and recorded what happened.
Its tests as written caught 36 of 53 seeded incompatibilities. The authors count
41, because further interactions would have caught five more[^study]. Some
verdicts also assume that a consumer reads the damaged field[^study]. It is one
small open-source project of the authors' own research group, kept in one
repository, and two of the three authors worked on it[^study]. The result shows
what the technique can catch, and says little about how much it helps elsewhere.

The same study suggests four conditions for using it. Consumers are few and
known. Their needs should shape the API. You prefer isolated tests. The team
will invest in learning the technique[^study].

```mermaid
flowchart TD
    accTitle: Choosing a compatibility check
    accDescr: One team that deploys both sides together needs ordinary tests, known and willing consumers suit consumer-driven contracts, and other cases suit a schema diff with a conformance test.
    A{Do both sides<br/>deploy together?}
    A -->|yes| B[Ordinary integration tests]
    A -->|no| C{Known consumers that<br/>will write tests?}
    C -->|yes| D[Consumer-driven contracts]
    C -->|no| E[Schema diff plus<br/>conformance test]
```

_Figure: The deciding facts are who deploys with whom, and whether you can reach
your consumers._

So a contract test is overkill when:

- **One team ships both sides in one unit.** A test that starts both is simpler,
  and no old version of one ever meets the new other.
- **The API is public.** You cannot identify the consumers, and you cannot set
  up data except through the API under test[^good-for].
- **The provider or consumer team will not take part**, or the two do not talk
  to each other well[^good-for].
- **The question is about load or business behavior.** Contracts answer
  neither[^good-for].

## Failure modes

Only the first of these turns a build red. With the other four, every check can
pass while production breaks.

- **Brittle contracts.** Exact values and full payloads turn harmless provider
  changes into red builds. Teams then stop trusting the red. Loosen the
  matching.
- **Green but wrong.** The provider state inserts data that production could
  never produce, so verification proves something about a fiction. Build states
  through the same rules that real writes use.
- **Lost consumers.** A consumer that publishes no contract is invisible to the
  gate. Removing an "unused" field then breaks it. Check access logs before you
  trust the list.
- **Pass-through providers.** A service that forwards a request without reading
  it answers the same whatever the body says. Put the contract between the
  consumer and the service that does read it[^good-for].
- **Same shape, new meaning.** `total` starts to include tax. The type is still
  a number, so every check passes. A billing job that adds the tax itself now
  charges it twice. Give a new meaning a new name.

## Worked example

**The situation.** An orders service returns `status`, `total` and `note`. A web
app reads `status` and `total`. A billing job reads `total`. Nothing reads
`note`. The orders team wants `total` renamed to `amount`, and wants to drop
`note`. Three teams deploy separately. These are givens of the exercise.

**Step 1 — Write the contracts.** Each consumer lists only what it reads. The
web app's version 1 lists `status` and `total`. Billing version 1 lists `total`.
Neither mentions `note`.

**Step 2 — Try the direct rename.** A provider build that returns `amount` and
drops `total` fails both contracts in verification, before any deploy. The
missing `note` causes no failure at all.

**Step 3 — Expand.** Orders version 2 returns both `total` and `amount`, and
drops `note`. Both live contracts pass, so it can go out.

**Step 4 — Move the consumers.** Web version 2 and billing version 2 read
`amount`. Neither can deploy while orders version 1 is live, because it has no
`amount`. After orders version 2 is out, each moves on its own day.

**Step 5 — Contract.** Orders version 3 removes `total`. The gate blocks it
while any version 1 consumer is in production. These three steps are
[parallel change](../../system-design/core-concepts/data-modeling.md#schema-evolution),
with the gate deciding when each may happen.

Start from production and try to reach orders version 3.

```figure
name: deploy-gate
alt:
  A matrix of web and billing versions against three orders versions, marked
  pass or fail, with a selector for a version to deploy. The gate allows it only
  if it passes against everything in production.
guide:
  - "**Fields** on each line show what a provider version returns, or what a
    consumer version reads."
  - "**Each cell** is one verification: `pass`, or `no` with the missing field."
  - "**An outlined cell** is a result the gate reads for the selected version."
  - "**The word live** marks a pair that runs in production now."
  - "**This is a model** with fields only. A real contract also covers requests,
    status codes and types."
  - "Try to deploy orders v3 first. Then find the order of deploys that gets
    there, and try to roll the web app back afterwards."
```

_Figure: The same build is safe or unsafe depending on what already runs, so the
gate has to know what is deployed._

**Step 6 — Name what this did not solve.**

- After orders version 3 is live, the web app cannot roll back to version 1.
  Keep `total` until you no longer expect to need that rollback.
- If `amount` were in cents and `total` in whole units, a type check would pass.
  Where the unit matters, set up a known amount in the provider state and match
  it exactly.
- A spreadsheet export that reads `total` and publishes no contract would break.
  Only logs or an owner list would find it.

**The result.** Three separate teams finish the rename with no joint release and
no shared environment, and each unsafe order of deploys is refused before it
happens.

## In an interview

**Bring it up when** different teams deploy services that call each other. It
also answers a proposal to catch breakage with one staging environment that
holds everything.

**Say it in one breath:** "Each consumer records the requests it makes and the
response fields it needs. The provider replays those in its own build. A store
tracks which versions passed together, so a pipeline can check before it
deploys."

**Then name the cost.** It covers message agreement and not behavior, needs
cooperating teams, and misses consumers that never publish.

**Expect these follow-ups:**

- How does this differ from an end-to-end test, and do you still need any? (Yes,
  a few, for wiring and whole journeys.)
- What do you do for a public API?
- The consumer needs a field that does not exist yet. What happens to the
  provider's build?
- How would you do this for events on a queue?

## Self-check

<details>
<summary>A provider removes a response field and every contract still passes. What can you conclude?</summary>

No consumer that published a verified contract says it needs the field. You
cannot conclude that nobody uses it, because a consumer without a contract is
invisible.

</details>

<details>
<summary>Why should a contract not assert the provider's exact validation rules?</summary>

The consumer usually does not depend on them. Asserting them makes a harmless
change, such as a longer allowed username, fail the contract. Those rules belong
in the provider's own tests.

</details>

<details>
<summary>What is a provider state for?</summary>

It names the situation that must exist before a request is replayed, such as
"order 7 is paid". The provider team implements it, so the consumer needs no
knowledge of the provider's database.

</details>

<details>
<summary>Verification passed. Why can the deploy still be unsafe?</summary>

The pass was against some version of the other side, which may not be the one in
production. The gate has to compare the candidate with what is deployed now.

</details>

## Related

- [What to Test, and Where](./testing-strategy.md) — how contract tests fit
  among the other levels of tests.
- [Test Doubles](./test-doubles.md) — the stand-ins that a contract keeps
  honest.
- [API Design](../../system-design/core-concepts/api-design.md#changing-the-contract)
  — which changes break a caller, and how to version them.
- [Data Modeling](../../system-design/core-concepts/data-modeling.md#schema-evolution)
  — expand and contract, the safe route for a rename.
- [Event-Driven Architecture](../architecture/event-driven-architecture.md#event-contracts)
  — schema registries and compatibility modes for events.
- [Microservices](../architecture/microservices.md#independent-deployability) —
  the independence that contracts protect.

## Sources

[^swe]:
    Joseph Graves. "Larger Testing." In Software Engineering at Google, chapter
    14, O'Reilly, 2020. <https://abseil.io/resources/swe-book/html/ch14.html>

[^robinson]:
    Ian Robinson. "Consumer-Driven Contracts: A Service Evolution Pattern."
    martinfowler.com, 2006.
    <https://martinfowler.com/articles/consumerDrivenContracts.html>

[^pact-how]:
    Pact Foundation. "How Pact works." Accessed December 2026.
    <https://docs.pact.io/getting_started/how_pact_works>

[^cid]:
    Pact Foundation. "Can I Deploy." Accessed December 2026.
    <https://docs.pact.io/pact_broker/can_i_deploy>

[^states]:
    Pact Foundation. "Provider states." Accessed December 2026.
    <https://docs.pact.io/getting_started/provider_states>

[^matching]:
    Pact Foundation. "Matching." Accessed December 2026.
    <https://docs.pact.io/getting_started/matching>

[^pending]:
    Pact Foundation. "Pending pacts." Accessed December 2026.
    <https://docs.pact.io/pact_broker/advanced_topics/pending_pacts>

[^cdct-func]:
    Pact Foundation. "Contract Tests vs Functional Tests." Accessed
    December 2026.
    <https://docs.pact.io/consumer/contract_tests_not_functional_tests>

[^consumer]:
    Pact Foundation. "Writing Consumer tests." Accessed December 2026.
    <https://docs.pact.io/consumer>

[^good-for]:
    Pact Foundation. "When to use Pact." Accessed December 2026.
    <https://docs.pact.io/getting_started/what_is_pact_good_for>

[^study]:
    Georg-Daniel Schwarz, Felix Quast, Dirk Riehle. "Ensuring Syntactic
    Interoperability Using Consumer-Driven Contract Testing." Software Testing,
    Verification and Reliability 35, 2025. DOI 10.1002/stvr.70006.
    <https://georg-schwarz.com/pdf/STVR2025-consumer-driven-contract-testing.pdf>

[^oasdiff]:
    oasdiff. "How oasdiff Decides What Is Breaking." Accessed December 2026.
    <https://github.com/oasdiff/oasdiff/blob/main/docs/WHAT-IS-BREAKING.md>

[^buf]:
    Buf. "Breaking change detection rules and categories." Accessed
    December 2026. <https://buf.build/docs/breaking/rules/>

[^bdct]:
    SmartBear. "Bi-Directional Contract Testing Guide." Accessed December 2026.
    <https://support.smartbear.com/swagger/docs/contract-testing/user-guide/contract-testing/bi-directional-contract-testing/overview/>

[^spring]:
    Spring. "Introducing Spring Cloud Contract." Accessed December 2026.
    <https://docs.spring.io/spring-cloud-contract/reference/getting-started/introducing-spring-cloud-contract.html>

[^spring-move]:
    Jason Konicki. "A New Home for Spring Cloud Contract: Transitioning to
    Stubborn.sh." Spring blog, 2026.
    <https://spring.io/blog/2026/07/06/spring-cloud-contract-transition-to-stubbornsh/>
