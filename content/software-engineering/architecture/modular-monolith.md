---
title: Modular Monolith
summary:
  One deployable split into modules with enforced boundaries, so calls stay
  local and transactions stay simple while each part can change on its own.
type: concept
status: reviewed
tags: [architecture, distributed-systems]
last-verified: 2026-12-30
aliases: [monolith, monolithic architecture]
terms:
  Module boundary: "#module-boundaries"
requires:
  - ../../system-design/core-concepts/transactions.md
---

# Modular Monolith

## TL;DR

- A _monolith_ is one deployable. A _modular_ monolith is one whose code is cut
  into business modules that reach each other only through declared APIs.
- One process buys cheap calls, one transaction, one deploy, and refactoring
  across the whole system. It does not buy structure. Without checks, it decays
  into code where a change anywhere can break anything.
- A boundary is real only when a machine rejects the violation: the compiler, a
  dependency check in the build, a database permission.
- Give each module its own tables. Do not join or add foreign keys across
  modules. A module asks through an API or reacts to an event.
- Replicas scale the monolith as one block. Extract a service when a module has
  a reason that a boundary cannot satisfy. Very different load is one example,
  and data that must be isolated is another.

## Why it matters

A new system usually starts as one application, and that is a good start. You
run one build and one pipeline, and you can search all the code in one
place[^shopify]. A call from checkout to pricing is a function call. All request
handling runs in one process, and you scale it by running copies behind a load
balancer[^fowler-ms].

The trouble arrives with growth. Nothing stops the shipping code from calling
into the tax code, so it does. A year later somebody changes how tax is rounded,
and a shipping test fails. Shopify described the result in its own Rails
monolith. Seemingly innocuous changes set off cascades of unrelated test
failures, because unrelated domains had become tightly coupled[^shopify]. Foote
and Yoder named the end state the _Big Ball of Mud_. It is a haphazardly
structured system that grew by repeated expedient repair. Distant parts share
information, often so freely that nearly all the important information becomes
global or duplicated[^mud].

The tempting fix is to split the system into services. That adds a network, and
a poorly designed API is still poorly designed behind one[^packwerk]. A modular
monolith fixes the structure and keeps one deployable.

## How it works

_Monolith_ describes deployment, not quality: all the parts ship as one unit.
That gives you four things:

- **Cheap calls.** A call between modules stays in-process[^fowler-ms].
- **One transaction.** With one database, two modules commit or roll back
  together[^modulith-ev].
- **One deploy.** Modules are always at the same version. The price is that
  every change redeploys everything[^fowler-ms].
- **Cheaper [refactoring](../code-design/refactoring.md).** Moving a
  responsibility is much harder across services[^monofirst].

_Modular_ adds the discipline. The idea is old. Parnas proposed in 1972 that
each module should
[hide a design decision](../code-design/coupling-and-cohesion.md#hiding-decisions)
that is difficult or likely to change. In his proposal, a module is not one step
of a flowchart[^parnas]. In a business system the modules are usually business
capabilities, such as orders, billing and inventory, and not technical layers.
That way, one feature change mostly lands in one module.
[Domain-Driven Design](./domain-driven-design.md#bounded-contexts) is the usual
tool for finding them.

### Module boundaries

A _module boundary_ is the line between what a module promises and what it keeps
to itself. On the promising side sits its _public API_: a few functions or
interfaces, and the events it publishes. Everything else is _internal_: classes,
tables, helpers. Spring Modulith describes a module in these same terms. It has
a provided interface, internal components, and references to what other modules
expose[^modulith-fund].

```mermaid
flowchart TD
    accTitle: Two modules and the only legal way between them
    accDescr: The Orders module calls the public API of the Billing module. Orders never reaches Billing internals or Billing tables, which only Billing uses.
    O[Orders] -->|calls| A[Billing API]
    A --> I[Billing internals]
    I --> T[(Billing tables)]
    O -. forbidden .-> I
    O -. forbidden .-> T
```

_Figure: The API is the only door. If the caller reaches past it into code or
tables, it depends on decisions that the owner thought were private._

Three rules follow:

1. **Call only the API.** Another module's internal type is off limits even when
   the language lets you import it.
2. **Never touch another module's tables.** A query against them depends on the
   schema as much as an import depends on a class. No code search for imports
   shows it.
3. **Keep dependencies one-way.** If A uses B and B uses A, you cannot
   understand or change either one alone.

The third rule matters as much as the first two. After hiding internals, Shopify
found that its components still depended densely on each other, with many
cycles. A change to any component in a cycle could break all the others in it.
An interface laid over a tangled design only added a layer of
indirection[^shopify2].

```figure
name: module-graph
alt:
  Six modules joined by one-way dependencies. Choosing a changed module marks
  every module that may break, and adding a forbidden dependency creates a
  cycle and widens the marked set.
guide:
  - "**Boxes** are modules. **An arrow** points from the module that uses to the
    module it uses."
  - "**The filled box** is the module you changed, chosen in the dropdown."
  - "**A thick outline and `may break`** mark every module that depends on it,
    directly or through others. That is the most a change to its API can
    reach. An internal change that keeps the promise stops at the boundary."
  - "**A dashed arrow** is a forbidden dependency you switched on."
  - "**A heavy colored line and `cycle`** mark modules that now depend on
    themselves through each other."
  - "Change **Billing**, then add **Catalog → Orders** and change **Billing**
    again, then **Inventory**. Watch who joins the set."
```

_Figure: One back edge can turn a chain into a cycle. Then a change to any
member can reach all the others._

The figure opens with a change to Billing, which can break Orders, Checkout, and
Notifications. Add **Catalog → Orders**, and it can break all five other
modules, although neither Catalog nor Inventory calls Billing. Catalog now
depends on Orders, and Inventory depends on Catalog. Orders already used
Inventory, so these three form the cycle.

### Enforcing the boundaries

A rule that lives in a wiki page decays. Shopify moved files into component
folders and agreed on the rules. It then reported that this social contract was
easily broken, because cross-component calls and shared database models
continued[^packwerk]. So make the build fail.

| Mechanism                  | Rejects                                                 | Misses                                                   |
| -------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| Language visibility        | Use of hidden types, at compile time                    | Anything you had to make public                          |
| Build-time dependency tool | References outside a module's declared dependencies     | Code the analyzer cannot resolve                         |
| Architecture test          | Cycles and forbidden package dependencies, in the tests | Whatever no rule states                                  |
| Database permissions       | Queries on a schema the role may not use                | Code coupling, and anything done by an over-granted role |

**Visibility.** Java's package scope hides a type from code in other packages.
The catch is sub-packages. Once a module has several, a type that you make
public for the module's own use is public to everyone else too[^modulith-fund].

**Dependency tools.** Shopify built Packwerk, which statically checks Ruby
constant references against each package's declared dependencies and runs in
[CI](../delivery/continuous-integration.md)[^packwerk]. Ruby is dynamic, so it
cannot see everything, and a package with no violations may still fail to run
alone[^retro].

**Architecture tests.** A test can load the compiled code and assert its shape.
ArchUnit does this for Java bytecode[^archunit]:

```java
slices().matching("com.shop.(*)..").should().beFreeOfCycles()
```

**Start from where you are.** An old codebase fails every check on day one.
Record the existing violations, fail only on new ones, and shrink the list over
time. ArchUnit calls this freezing a rule[^archunit]. Packwerk keeps todo files
for the same purpose[^retro].

### Data ownership inside one database

One database does not have to mean shared data. Give each module a schema of its
own, and treat the schema as internal. In PostgreSQL a schema is a namespace,
not a wall: any role with the privileges can query across schemas in one
database. A role cannot use a schema it does not own until you grant it `USAGE`
on it[^pg-schema]. Separate roles per module therefore make the database enforce
the rule. The cost is that two modules on two connections cannot share a
transaction.

Then keep the two other couplings out:

- **No cross-module joins.** Ask the owner through its API, in a batch so that a
  list of 50 orders does not become 50 calls. For screens that combine several
  modules, keep a
  [derived copy](../../system-design/core-concepts/data-modeling.md#denormalization)
  built from their events.
- **No cross-module foreign keys.** Store the other module's ID as a plain
  value. A foreign key ties the two schemas' migrations and deletes together.
  You give up the database's referential check, so the owner has to announce
  deletions and the holder has to handle them. Until Orders hears that Catalog
  deleted a product, its order lines hold an ID that leads nowhere.

To react to another module, a module does not need that module to call it. The
owner publishes an [event](./event-driven-architecture.md) and the interested
module listens. This also turns the dependency around: Billing need not know
that Notifications exists.

```mermaid
sequenceDiagram
    accTitle: An event between two modules in one process
    accDescr: Orders commits the order and an event record in one transaction, then the Notifications listener runs in its own transaction and marks the record complete.
    participant O as Orders
    participant D as Database
    participant N as Notifications
    O->>D: save order and event record
    O->>D: commit
    O-)N: OrderPlaced
    N->>D: own transaction
    N->>D: mark event completed
```

_Figure: The event record commits with the order, so a crash after the commit
leaves work to redo, not work forgotten._

You have a real choice about how to deliver the event. A plain synchronous
listener runs inside the publisher's transaction. That is simple and atomic, but
a failing side task rolls back the order. When a confirmation email fails, so
does the purchase. If the listener handles the event asynchronously after
commit, the order is free of it. But a failed listener loses the event unless
something records it[^modulith-ev]. The order then stands, and its confirmation
never goes out. Use the synchronous form only when both changes must succeed or
fail together.

Spring Modulith's registry records the event in the original transaction and
marks the record complete when the listener succeeds[^modulith-ev]. This is the
idea of a
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
without a broker. The registry does not retry a failed listener by default. You
resubmit the incomplete events, or enable their republication on
restart[^modulith-ev]. A redone listener may run twice, so make it
[idempotent](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).

## Trade-offs

A modular monolith buys most of the design benefit of separate services without
the network. It does not buy independent deployment or independent
scaling[^fowler-ms]. It does not isolate faults either, because all modules
share one process. [Microservices](./microservices.md) compares the two in full.

**Scaling.** Run more replicas, and keep session state out of the process. Each
replica carries every module, so one hot module scales the whole[^fowler-ms].
That wastes memory and startup time in proportion to what the cold modules
weigh. Before you split, try the cheaper moves:

- a cache for the hot path
- [read replicas](../../system-design/data-and-storage/read-scaling.md) for the
  database
- a separate replica pool of the same build that serves only the hot routes

**When a module should become a service.** Split for a reason a boundary inside
one process cannot satisfy:

| Reason                       | Example                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Load unlike the rest         | Shopify split out storefront rendering: read-only, very high throughput[^shopify2]        |
| Data that must be isolated   | Shopify keeps card vaulting separate, so sensitive data stays out of the rest[^shopify2]  |
| Teams that must deploy alone | One shared pipeline has become the queue ([Conway's law](./microservices.md#conways-law)) |
| A fault that must not spread | A risky component that can exhaust memory needs its own process                           |

"The code is tangled" is not on the list. Fowler observes that if you decompose
a system with too many dependencies between modules, it tends to end in a mess.
The gradual routes to services that succeeded needed a fairly good modular
design first[^monofirst]. He leans toward building a monolith first, partly
because boundaries are hard to get right early. He also says the evidence is
thin[^monofirst]. To carry out a split, read
[How Would You Split a Monolith?](../../system-design/interview-problems/split-a-monolith.md)
and [Strangler Fig Migration](./strangler-fig.md).

## Failure modes

- **Shared tables.** Two modules write one table. Neither owns its meaning, a
  column change needs both, and neither can later move out. At review time it
  looks like a harmless join, so let a permission or a test refuse it.
- **Cyclic dependencies.** Modules in a cycle are one module with extra
  folders[^shopify2]. Break a cycle by moving the responsibility to the module
  that needs it, or by inverting one edge with an interface or an
  event[^shopify2].
- **A growing shared module**, or an interface wrapped around the old tangle.
  Everything imports the first. The second adds indirection and makes the design
  harder to fix[^shopify2].
- **The wrong cut.** Modules named by business domain may not match how the code
  runs. Shopify's Packwerk team found this led to large violation lists and
  awkward fixes[^retro]. Merge or move modules when most changes cross a
  boundary.
- **One process, one fate.** A
  [memory leak](../runtime-and-performance/garbage-collection.md#leaks-in-a-managed-language),
  an exhausted thread pool or a crash in the reporting module takes checkout
  down with it. Replicas cover a single crashed instance. They do not cover a
  bug that every replica runs.
  [Bulkheads](../../system-design/reliability/bulkhead.md) limit what one module
  can consume.

## In practice

**Shopify** reorganized its Rails monolith from technical layers into business
components. It reports that the isolation let it replace its whole tax engine,
which would have been almost impossible before[^shopify]. By 2020 the main
monolith had 37 components, and Packwerk restricted about a third of them. An
acyclic graph was still a long-term goal[^shopify2].

## Worked example

**The situation.** A shop runs as one application with four business areas:
catalog, orders, billing and notifications. A change to invoicing keeps breaking
checkout, and catalog browsing is about to grow. All numbers below are givens of
the exercise, not measurements. Your job is to stop the breakage and to decide
whether catalog needs its own service.

**Step 1 — Find the dependencies.** A dependency report shows orders calling
billing, billing reading the `orders` table to build invoices, and checkout
sending email by calling notification code directly. Billing and orders form a
cycle.

**Step 2 — Break the cycle.** Orders keeps calling `billing.charge`. Billing
stops reading `orders`. Instead, the call passes the line items and amounts that
billing needs, and billing stores its own copy on the invoice. An invoice should
not change when someone later edits the order, so the copy is correct, not
merely convenient.

**Step 3 — Turn the side effect around.** Orders publishes `OrderPlaced` with a
recorded, after-commit delivery, and notifications listens. A job resubmits the
events that are not complete. A mail outage now delays a message instead of
failing an order. The handler records the order ID, so a redelivery skips a
message that was already sent. A crash between sending and recording can still
send it twice.

**Step 4 — Lock it in.** Each module gets a schema. An architecture test rejects
cycles and references to internal packages. You freeze the existing violations,
so the build goes red only for new ones.

**Step 5 — Check the scaling claim.** At peak, catalog needs 6 replicas and the
other modules together need 2. A full replica holds 3 GB. A catalog-only process
would hold 0.5 GB, and a process with the rest 2.5 GB.

- Monolith: 6 replicas serve the catalog peak and have room for the rest, so 6 ×
  3 = 18 GB.
- Split: 6 × 0.5 + 2 × 2.5 = 8 GB.

The split saves 10 GB of memory. In return, you pay for a second pipeline and
for a network call, with its failures, from checkout to catalog. You also lose
any transaction that spans the two. For this exercise that trade is poor, so
keep one deployable and buy the memory.

**What it did not solve.** Both halves still ship together, and a catalog memory
leak still takes checkout with it. If either starts to hurt, catalog is now easy
to extract.

**The result.** One deployable, no cycle, a build that refuses the next
shortcut, and a split deferred with its price written down.

## In an interview

**Bring it up when** you design a new product, or when someone proposes
microservices for a small team or unclear domain boundaries.

**Say it in one breath:** "I'd start with one deployable split by business
capability, each module with its own API and tables, enforced in CI. I'd extract
a service only where load or ownership demands it."

**Then name the cost:** one deploy queue, one failure domain, and scaling the
whole application for its hottest part.

**Expect these follow-ups:**

- How do you stop the boundaries from eroding?
- A screen needs data from three modules and you forbade joins. What now?
- Which module would you extract first, and what signal would tell you?

## Self-check

<details>
<summary>All internals are hidden, but the modules form a cycle. What is still wrong?</summary>

A change to any module in the cycle can break all the others. So you cannot
understand, test or extract one of them alone. Move the responsibility, or
invert one edge with an interface or an event.

</details>

<details>
<summary>Why forbid foreign keys between modules in the same database?</summary>

They tie the two schemas together, so the other module constrains the migrations
and deletes in one module. The tables also cannot later move to separate
databases unless you remove the keys. The price is that referential integrity
across modules becomes the application's job.

</details>

<details>
<summary>What does an asynchronous after-commit listener risk, and what fixes it?</summary>

If the listener fails or the process dies, the event is lost. Record the
publication in the publisher's transaction and retry incomplete ones. Make the
listener idempotent, because it may run twice.

</details>

<details>
<summary>One module takes most of the load. Is that enough to extract it?</summary>

Not by itself. If you replicate the whole monolith, you pay extra memory for the
cold modules. Weigh that against a second pipeline, network failures and lost
local transactions.

</details>

## Related

- [Microservices](./microservices.md) — what changes when each module becomes
  its own deployable.
- [Domain-Driven Design](./domain-driven-design.md) — how to find boundaries
  that follow the business.
- [Event-Driven Architecture](./event-driven-architecture.md) — the styles and
  contracts of the events modules exchange.
- [Transactional Outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
  — recording an event together with the change it announces.
- [How Would You Split a Monolith?](../../system-design/interview-problems/split-a-monolith.md)
  — the decision asked as an interview question.

## Sources

[^shopify]:
    Westeinde, Kirsten. "Deconstructing the Monolith: Designing Software that
    Maximizes Developer Productivity." Shopify Engineering, 2019.
    <https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity>

[^shopify2]:
    Müller, Philip. "Under Deconstruction: The State of Shopify's Monolith."
    Shopify Engineering, 2020. <https://shopify.engineering/shopify-monolith>

[^packwerk]:
    Ong, Maple. "Enforcing Modularity in Rails Apps with Packwerk." Shopify
    Engineering, 2020.
    <https://shopify.engineering/enforcing-modularity-rails-apps-packwerk>

[^retro]:
    McGibbon, Salzberg. "A Packwerk Retrospective." Shopify Engineering, 2024.
    <https://shopify.engineering/a-packwerk-retrospective>

[^fowler-ms]:
    Lewis, Fowler. "Microservices." martinfowler.com, 2014.
    <https://martinfowler.com/articles/microservices.html>

[^monofirst]:
    Fowler, Martin. "Monolith First." martinfowler.com, 2015.
    <https://martinfowler.com/bliki/MonolithFirst.html>

[^parnas]:
    Parnas, D. L. "On the Criteria To Be Used in Decomposing Systems into
    Modules." Communications of the ACM 15(12), 1972.
    <https://wstomv.win.tue.nl/edu/2ip30/references/criteria_for_modularization.pdf>

[^mud]:
    Foote, Yoder. "Big Ball of Mud." PLoP 1997; in Pattern Languages of Program
    Design 4, 2000. <https://www.laputan.org/mud/>

[^modulith-fund]:
    Spring. "Spring Modulith Reference: Fundamentals."
    <https://docs.spring.io/spring-modulith/reference/fundamentals.html>

[^modulith-ev]:
    Spring. "Spring Modulith Reference: Working with Application Events."
    <https://docs.spring.io/spring-modulith/reference/events.html>

[^archunit]:
    ArchUnit. "ArchUnit User Guide."
    <https://www.archunit.org/userguide/html/000_Index.html>

[^pg-schema]:
    PostgreSQL Global Development Group. "Schemas." PostgreSQL documentation.
    <https://www.postgresql.org/docs/current/ddl-schemas.html>
