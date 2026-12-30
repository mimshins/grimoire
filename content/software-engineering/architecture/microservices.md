---
title: Microservices
summary:
  A system split into services that each team can deploy alone. You pay for that
  freedom with network calls, separate databases and more to operate.
type: concept
status: reviewed
tags: [architecture, distributed-systems, availability]
last-verified: 2026-12-30
aliases: [microservice, microservice architecture]
terms:
  Independent deployability: "#independent-deployability"
  "Conway's law": "#conways-law"
  Inverse Conway maneuver: "#conways-law"
  Database per service: "#database-per-service"
  Distributed monolith: "#the-distributed-monolith"
requires:
  - ./modular-monolith.md
---

# Microservices

## TL;DR

- Microservices answer an organizational problem: many teams changing one
  deployable, so that each release waits on everyone else's.
- The defining property is **independent deployability**: one team releases one
  service without releasing, or scheduling with, any other.
- Boundaries follow business capabilities, data that changes together, and the
  teams that own them. Each service keeps its data private, which gives up joins
  and transactions across the boundary.
- A synchronous chain multiplies availabilities and adds latencies: five
  services at 99.9% make a request that is 99.5% available.
- Services that you must release together are a **distributed monolith**, with
  all of the costs and without the main benefit. A
  [modular monolith](./modular-monolith.md) serves a small team better, and also
  a domain that the team does not yet understand.

## Why it matters

A monolith ships as one unit. That is a strength until many teams share it. Then
the change cycles are tied together. A small change to one part means that you
rebuild and redeploy all of it, and to scale one part you scale all of it[^lf].

In a shop with one weekly release, the loyalty team finishes a one-line fix on
Monday. The release also carries a checkout change, and that change fails its
tests. The fix now waits for a team that has nothing to do with loyalty.

Uber describes the pressure from the inside. As it grew from tens to hundreds of
engineers, two main monolithic services tied the fate of teams together. One
regression could bring everything down. Deployments were risky and needed
frequent rollbacks, and teams could not work autonomously[^uber].

Splitting the application into services attacks that
[coupling](../code-design/coupling-and-cohesion.md). The price is paid in
performance, since function calls become network calls, and in the
infrastructure needed to run many things instead of one[^uber].

## How it works

Lewis and Fowler describe the style as one application built as a suite of small
services. In their description, each service:

- runs in its own process
- talks over lightweight mechanisms such as HTTP APIs or messaging
- is organized around business capabilities
- is deployable independently by automated machinery[^lf]

"Micro" says little about size. The teams they heard from ranged from about a
dozen people per service down to one person per service[^lf].

### Independent deployability

A service is _independently deployable_ when its team can put a new version into
production while every other service stays as it is. It is one main reason to
make components services instead of libraries, because a changed library forces
you to redeploy the whole application[^lf]. People also list other properties,
such as separate scaling, separate technology and separate failure. They are
useful, but they do not remove the queue of teams waiting to release.

The property holds only while old and new versions of neighbors can talk to each
other. So an interface changes in three releases, none of which needs a partner:

1. The provider adds the new field or endpoint and keeps the old one.
2. Each consumer moves over, on its own schedule.
3. The provider removes the old one once nothing calls it.

A pricing team wants to replace the field `price` with `amount`. It first sends
both. Checkout switches to `amount` two weeks later, and then `price` can go. A
rename in one release would break checkout at that moment. To avoid that, the
two teams would have to release together, which is the queue again.

Lewis and Fowler recommend two things. Design consumers to tolerate changes in
their suppliers. Run
[consumer-driven contracts](../testing/contract-testing.md#consumer-driven-contracts)
(tests written from what a consumer relies on) in the provider's build[^lf].
[API Design](../../system-design/core-concepts/api-design.md#changing-the-contract)
covers which changes are safe.
[Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
covers how two versions of one service overlap during a release.

### Conway's law

Conway argued in 1968 that organizations that design systems can only produce
designs that copy their own communication structures. His reason was that two
parts of a system can only fit if the people who designed them negotiated the
interface between them[^conway]. One of his examples is a research organization
that put five people on a COBOL compiler and three on an ALGOL compiler. The
first ran in five phases, the second in three[^conway].

For services this cuts both ways. Teams split by layer (front end, back end,
database) tend to produce layered systems in which every feature needs all of
them[^conlaw]. The _inverse Conway maneuver_ changes the team structure to get
the architecture you want. You form small, long-lived teams that each hold every
skill for one business capability, so that the services they build can change
separately[^conlaw]. Fowler warns that it is not an instant fix. If you
reorganize around an existing rigid codebase, teams and code can stay
mismatched[^conlaw].

This is why a service needs one owning team. In the _you build it, you run it_
model that team also operates it in production[^lf].

### Finding the service boundaries

A good boundary keeps a typical change inside one service. Four questions find
such lines, and they should mostly agree.

| Question                  | Why it matters                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Where does meaning shift? | A [bounded context](./domain-driven-design.md#bounded-contexts) has one consistent model[^lf]                 |
| What must change at once? | Data under one invariant needs one transaction, so it belongs in one service                                  |
| Who will own it?          | One team per service, because a service that several teams edit is a shared codebase again                    |
| What changes together?    | Parts with the same rate and cause of change belong together. Keep churning parts apart from stable ones[^lf] |

The last row has a built-in alarm: if two services keep changing together, merge
them[^lf].

If you cut by entity (a user service, an order service, a product service) or by
layer, you tend to fail the first three. One business action then walks through
many services. Cut by capability, such as pricing or fulfillment.

It is hard to get this right early. It is much harder to move behavior across a
process boundary than to move it inside one[^lf]. Fowler also observes that even
experienced architects in familiar domains struggle to draw stable boundaries at
the start[^monofirst]. Newman reports a team that split too early, paid for
changes across services and merged them back into one application. Once the team
understood the domain better, stable boundaries were easier to find[^newman].

### Database per service

_Database per service_ means that a service's data is private. Others reach it
only through the service's API or events, and a service's transaction touches
only its own data. It does not require a server for each service. Private tables
or a schema per service, enforced with database permissions, also
count[^richardson]. Without that barrier, another team's query depends on your
schema, and you can no longer change it alone.

What the boundary takes away, and where each replacement is explained:

| You lose                     | What you do instead                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A transaction over both      | A [saga](../../system-design/concurrency-and-transactions/saga.md) of local transactions with compensations[^richardson]                                    |
| Saving and publishing as one | A [transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)                                                          |
| A join                       | Call each service and combine, or keep a [read model](../../system-design/data-and-storage/cqrs-and-event-sourcing.md) built from their events[^richardson] |
| Always-current data          | A copy that is eventually consistent, with mistakes put right by compensating operations[^lf]                                                               |

Each service may also choose its own kind of store. See
[microservices that own their data](../../system-design/data-and-storage/polyglot-persistence.md#microservices-that-own-their-data).

### The cost of a synchronous call chain

Suppose service A calls B, B calls C, and each waits for the reply.

**Availability.** Derive it one step at a time, with the givens that each
service is up 99.9% of the time and that they fail independently.

1. The request succeeds only if A, B and C are all up.
2. With independent failures, the chance of all three is the product: A's
   availability × B's × C's.
3. That is 0.999³ = 0.997, or 99.70%.
4. Over 30 days (43,200 minutes), 0.3% is about 130 minutes of failed requests,
   against 43 for one service.

| Services in the chain | 1      | 2      | 3      | 5      | 10     |
| --------------------- | ------ | ------ | ------ | ------ | ------ |
| Availability          | 99.90% | 99.80% | 99.70% | 99.50% | 99.00% |
| Minutes per 30 days   | 43     | 86     | 129    | 216    | 430    |

Lewis and Fowler call this the multiplicative effect of downtime, and report
that The Guardian allowed one synchronous call per user request[^lf]. Real
failures are often not independent, so read the product as a model, not a
forecast. For the limits and the defenses, read
[composing SLOs across dependencies](../../system-design/operations/slos-and-error-budgets.md#composing-slos-across-dependencies).

**Latency.** Sequential waits add. If five operations take 10 ms each, one
process needs about 50 ms in total. Now put each in its own service, and take 5
ms per call as a given. The four calls make the total 50 + 4 × 5 = 70 ms. The
slow tail grows too. If 1 reply in 100 from each service is slow, a request
through five meets at least one with probability 1 − 0.99⁵ ≈ 4.9%
([tail latency](../../system-design/reliability/tail-latency.md)). If you
replace in-memory calls one for one with remote calls, you get chatty services
that perform badly. Make interfaces coarser[^lf].

```figure
name: service-boundaries
alt:
  Five checkout operations in a list. Splitting the list into services adds
  network calls and local transactions, lowers availability and raises latency.
guide:
  - "**Each row** is one step of a checkout: whether it reads or writes, and
    which service holds it."
  - "**A button** puts a service boundary after that step. **A line labelled
    network call** marks the boundary in the list."
  - "**The numbers** assume every service is up 99.9% of the time and fails
    independently, each step takes 10 ms, and each call adds 5 ms."
  - "**Local transactions** counts the services that write. Above one, the
    writes can disagree."
  - "**Points by event** works once points have their own service: the request
    stops waiting for them."
  - "Try: split after every step, then merge until one transaction covers stock
    and order. Watch what availability you get back."
```

_Figure: A boundary through data that must change together costs a transaction
as well as availability. A boundary beside it costs only the call._

Unsplit, the checkout takes 50 ms and has one transaction. Split after every
step, and it takes 70 ms, with four calls and three transactions. The request
now fails for 216 minutes in 30 days, up from 43 minutes. Merge stock and order,
and move points to an event. The request is back at 50 ms and fails for 129
minutes. A late loyalty point is the price, and stock and order can no longer
disagree.

A call that does not need an answer now can become an event, which takes its
target off the request path. To choose between the two, read
[Should Services Call Each Other or Publish Events?](../../system-design/interview-problems/service-to-service-calls.md).

### The distributed monolith

A _distributed monolith_ is a system deployed as services that still behaves as
one unit. Uber calls them _networked monoliths_. They are services that appear
independent, but you must deploy them all together to make any change
safely[^uber].

| Symptom                                               | Likely cause                                                |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| Teams coordinate releases, or release in a set order  | Interfaces change in breaking ways                          |
| One feature needs changes in several services         | Boundaries by layer or entity, not by capability            |
| A schema change breaks another service                | A shared database or shared tables                          |
| Upgrading a shared library means redeploying everyone | Business logic or data models live in the library           |
| One user action makes a long chain of calls           | Services are too fine, or each asks others for data it uses |
| One team edits and deploys another team's service     | Ownership exists on paper only[^uber]                       |

The fix is rarely another service. Merge what changes together, give each table
one owner, or make the interface something that can evolve.

## Trade-offs

You gain releases that do not queue, and you choose scaling and technology per
service[^lf]. Failures can also stay inside one service[^uber], but only if you
build the callers to tolerate them[^lf]. You pay with compatible interfaces,
harder refactoring across boundaries[^monofirst] and more to operate.

### What has to exist first

Fowler's baseline is that without these you should not use the style at all:

- rapid provisioning of servers
- monitoring that detects serious technical problems quickly
- rapid and reversible deployment through a pipeline
- developers and operations working closely, including on incidents[^prereq]

Add an owning team that is
[on call](../working-in-a-team/incident-response.md#being-on-call) for each
service. Beyond a handful of services you also need to trace a request across
them, automate delivery fully and organize teams around products[^prereq].

Each split also turns function calls into problems of their own:

- an entry point for clients
  ([API Gateway](../../system-design/core-technologies/api-gateway.md))
- shared plumbing in every service
  ([sidecar](../../system-design/operations/sidecar.md))
- proof of who is calling
  ([mTLS](../../system-design/networking-and-security/mtls.md))
- a way to follow one request
  ([distributed tracing](../../system-design/operations/distributed-tracing.md))
- a way to survive a slow neighbor
  ([circuit breaker](../../system-design/reliability/circuit-breaker.md))

### When not to

- **One or two teams.** A dozen or two people communicate informally and will
  build one thing anyway[^conlaw]. There is no release queue to remove.
- **A new product or an unfamiliar domain.** Boundaries will move, and moving
  them across services is expensive[^monofirst][^newman].
- **A system that is not too complex for a monolith.** Fowler's guideline is not
  to consider microservices otherwise, because the premium can slow a team
  down[^premium].
- **Software your customers install.** Newman leans toward a monolith there,
  because running many services on machines you do not control is
  fraught[^newman].
- **Tangled code you hope a split will clean.** Fix the module boundaries first.
  See [when a module should become a service](./modular-monolith.md#trade-offs).

## Failure modes

- **Cascading slowness.** One slow service holds the threads and connections of
  every caller above it. Uber notes that a latency spike deep in a call graph
  can cascade upstream[^uber]. Set
  [timeouts](../../system-design/reliability/timeouts-and-retries.md) and
  isolate dependencies.
- **Debugging by committee.** Uber, at about 2,200 critical services, gives a
  case where finding one root cause meant working through about 50 services
  across 12 teams[^uber].
- **Half-done business actions.** A step commits and the next fails. Stock is
  reserved in one service, and the order is never created in another. Without a
  designed saga, the data stays wrong, even after both services recover.

## In practice

**Uber** kept microservices but sorted about 2,200 of them into 70 domains. Each
domain gets a gateway as its single entry point, so other teams depend on the
domain and not on the services inside it. About half of the domains were in
place when it described this in 2020[^uber].

**Segment** went the other way for one system, the part that forwards events to
partner APIs. A service and queue per destination had stopped one slow partner
from delaying the others. But
[shared libraries drifted apart across repositories](../delivery/monorepo.md#versions-inside-and-outside),
and operations grew with every destination. Three full-time engineers were
spending most of their time keeping it alive. They merged more than 140 services
into one and made 46 improvements to the shared libraries in a year, against 32
before. They also name what they gave up. A crash in one destination can now
take down all of them, and in-memory caches hit less often[^segment]. Their
services shared their code and one team, which suggests the boundaries were
never separating teams.

## Worked example

**The situation.** A shop runs a modular monolith. Three teams work in it, one
each on pricing, checkout (cart, stock, orders) and loyalty. They release
together once a week and want to release alone. Checkout has an SLO of 99.8%
availability over 30 days, which is 86 minutes of failures. Each deployed
service is up 99.9% of the time. These are givens of the exercise.

**Step 1 — Check the reason.** Three teams waiting on one weekly release is a
release queue, which services can remove. The teams must also have the pipeline,
monitoring and on-call rota, or this stops here.

**Step 2 — Reject one service per module.** Five services (prices, cart, stock,
order, points) in one synchronous chain give 99.50%, or 216 minutes. That is two
and a half times the budget. Stock and order would also need a saga.

**Step 3 — Cut by team and invariant.** Cart, stock and order stay together: one
team, and stock and order must change in one transaction. Pricing and loyalty
become services. Each team now owns one deployable.

**Step 4 — Take loyalty off the request path.** Points may arrive seconds late,
so checkout writes an `OrderPlaced` event to its outbox and loyalty consumes it.
The path is checkout and pricing: 99.80%, or 86 minutes. That is the whole
budget, with nothing left for bad releases.

**Step 5 — Take pricing off the path.** Pricing publishes price changes and
checkout keeps its own copy
([event-carried state transfer](./event-driven-architecture.md#event-carried-state-transfer)).
The path is now one service: 99.90%, or 43 minutes, half the budget.

```mermaid
flowchart TD
    accTitle: Checkout with pricing and loyalty outside the request path
    accDescr: The client calls checkout, which uses only its own database. Pricing sends price changes to checkout as events, and checkout sends order events to loyalty.
    U[Client] --> C[Checkout]
    C --> D[(Cart, stock,<br/>orders, prices)]
    P[Pricing] -. price events .-> C
    C -. order events .-> L[Loyalty]
```

_Figure: Three teams deploy alone, and a checkout waits for only one service._

**Step 6 — Name what this did not solve.** The copied price can be stale, so the
business must decide which price an order honors. Event formats are now
interfaces that have to stay compatible. And a change to how discounts work may
still touch pricing and checkout. If that happens often, the line between them
is wrong.

**The result.** Three independently deployable services, one synchronous hop for
a checkout, and one transaction where the invariant is.

## In an interview

**Bring it up when** the prompt names many teams or very different scaling
needs, or asks how you would split a system. Do not open a design with twenty
services.

**Say it in one breath:** "I'd start with modules. I'd make one a service when a
team needs to release it alone or its load or risk demands isolation. It owns
its data, and I keep it off the synchronous path where I can."

**Then name the cost:** no cross-service transactions, availability that
multiplies along the chain, and more to operate.

**Expect these follow-ups:**

- How do you find the boundaries? Capabilities, invariants, ownership, rate of
  change.
- How do you query across two services? Compose, or keep a read model.
- How do you move from the monolith? Incrementally. See
  [How Would You Split a Monolith?](../../system-design/interview-problems/split-a-monolith.md)

## Self-check

<details>
<summary>What property makes a set of services microservices, and how would you test for it?</summary>

Independent deployability. Ask whether one team can release its service without
releasing, or scheduling with, any other. Splitting processes alone does not
give it.

</details>

<details>
<summary>A request passes synchronously through four services, each 99.9% available. What is the request's availability, and what does the figure assume?</summary>

0.999⁴ ≈ 99.60%. It assumes the services fail independently and that every one
of them is needed for the request to succeed.

</details>

<details>
<summary>Two services are always released together. What do you do?</summary>

Find out why. If an interface breaks on each change, make it evolve compatibly.
If every feature touches both, the boundary is wrong: merge them.

</details>

<details>
<summary>Why should two services not share a table?</summary>

The table becomes an interface that neither service owns. A column change needs
both teams, so they can no longer deploy independently.

</details>

<details>
<summary>What does Conway's law suggest when the architecture you want does not match the teams?</summary>

Change both together. The inverse Conway maneuver reshapes teams around the
intended boundaries, but it does not by itself untangle an existing codebase.

</details>

## Related

- [Modular Monolith](./modular-monolith.md) — the same boundaries inside one
  deployable, and the usual starting point.
- [Domain-Driven Design](./domain-driven-design.md#context-mapping) — how to
  find contexts and describe how they depend on each other.
- [Saga](../../system-design/concurrency-and-transactions/saga.md) — a business
  action that spans several services' transactions.
- [Event-Driven Architecture](./event-driven-architecture.md) — services that
  react to each other without waiting.
- [Strangler Fig Migration](./strangler-fig.md) — getting from a monolith to
  services one piece at a time.
- [Micro-Frontends](../../frontend-engineering/rendering-and-architecture/micro-frontends.md)
  — the same split by team, applied to the user interface.

## Sources

[^lf]:
    Lewis, Fowler. "Microservices: a definition of this new architectural term."
    martinfowler.com, 2014.
    <https://martinfowler.com/articles/microservices.html>

[^conway]:
    Conway. "How Do Committees Invent?" Datamation, 1968 (author's copy).
    <https://www.melconway.com/Home/Committees_Paper.html>

[^conlaw]:
    Fowler. "Conway's Law." martinfowler.com, 2022.
    <https://martinfowler.com/bliki/ConwaysLaw.html>

[^monofirst]:
    Fowler. "Monolith First." martinfowler.com, 2015.
    <https://martinfowler.com/bliki/MonolithFirst.html>

[^premium]:
    Fowler. "Microservice Premium." martinfowler.com, 2015.
    <https://martinfowler.com/bliki/MicroservicePremium.html>

[^prereq]:
    Fowler. "Microservice Prerequisites." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/MicroservicePrerequisites.html>

[^richardson]:
    Richardson. "Pattern: Database per service." microservices.io.
    <https://microservices.io/patterns/data/database-per-service.html>

[^newman]:
    Newman. "Microservices For Greenfield?" samnewman.io, 2015.
    <https://samnewman.io/blog/2015/04/07/microservices-for-greenfield/>

[^uber]:
    Gluck. "Introducing Domain-Oriented Microservice Architecture." Uber
    Engineering, 2020. <https://www.uber.com/blog/microservice-architecture/>

[^segment]:
    Noonan. "Goodbye Microservices: From 100s of problem children to 1
    superstar." Twilio Segment engineering blog, 2018.
    <https://www.twilio.com/en-us/blog/developers/best-practices/goodbye-microservices>
