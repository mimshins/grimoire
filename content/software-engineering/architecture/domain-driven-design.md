---
title: Domain-Driven Design
summary:
  Split a large business into parts that each keep one consistent model and
  language. Then decide which parts deserve your best design and how they depend
  on each other.
type: concept
status: reviewed
tags: [architecture, data-modeling]
last-verified: 2026-12-30
aliases: [DDD, strategic design]
terms:
  Ubiquitous language: "#ubiquitous-language"
  Bounded context: "#bounded-contexts"
  Subdomain: "#subdomains"
  Core domain: "#subdomains"
  Supporting subdomain: "#subdomains"
  Generic subdomain: "#subdomains"
  Context map: "#context-mapping"
  Shared kernel: "#context-mapping"
  Partnership (context map): "#context-mapping"
  Customer-supplier: "#context-mapping"
  Conformist: "#context-mapping"
  Open host service: "#context-mapping"
  Published language: "#context-mapping"
  Separate ways: "#context-mapping"
---

# Domain-Driven Design

## TL;DR

- A large business has no single consistent model. The same word means different
  things to different people, so give each meaning its own _bounded context_.
  That is a boundary inside which one model and one language hold.
- Inside a context, developers and domain experts speak that language, and the
  code uses it too.
- Not every part deserves the same effort. Put your best design into the _core_
  subdomain, and buy or simplify the rest.
- A _context map_ names how contexts depend on each other. Each relation costs
  something: coordination, obedience, translation, or duplication.
- A context is a boundary of meaning, and it does not have to be a service. It
  can be a module. Skip the whole method when the domain is simple.

## Why it matters

Picture a company that sells, bills, ships, and supports. All four teams say
"customer". Sales means someone who might buy. Billing means whoever pays the
invoice, and shipping means whoever receives the parcel. People smooth this over
in conversation, but software cannot[^fbc].

The obvious fix is one shared `Customer` model for the whole business. It grows
a field and a rule for every meaning. Each team then has to check its change
against everyone else's, and names stop saying what they mean. Evans warns that
when you combine code built on distinct models, software becomes buggy,
unreliable, and hard to understand[^ref]. Fowler quotes him on the conclusion:
total unification of the domain model for a large system will not be feasible or
cost-effective[^fbc].

```figure
name: context-lens
alt:
  Four team cards, Sales, Billing, Shipping, and Support, show a customer as one
  shared record or four separate models. Choosing a change request marks which
  teams edit, review, translate, or are untouched.
guide:
  - "**Each card** is one team and the fields its code sees under the word
    customer."
  - "**One shared model** gives every team the same long record. **Bounded
    contexts** give each team the published fields, ID and name, plus its own."
  - "**The bold line** starting with + is the field the chosen change adds."
  - "**Solid heavy outline** is the team that makes the change. **Dashed
    outline** is a team that has to react. A plain card is untouched, and each
    card says which in words."
  - "Try a Billing change in both views, then **Sales splits the published
    name**. A boundary does not protect consumers from a change to what crosses
    it."
```

_Figure: Separate models keep a local change local. A change to published data
still reaches every consumer._

The cards assume, as a given of the exercise, that all four teams read the
shared record.

The figure opens on a small request: Billing adds a tax-exempt flag. In the
shared model, Billing edits the record, and Sales, Shipping, and Support must
review a field that is not theirs. Switch to bounded contexts, and the same flag
stays on Billing's card. Then let Sales split the published name. Now all three
other teams update a translation, because the name crosses their boundary.

## How it works

Domain-Driven Design (DDD) is an approach to complex software that Evans
summarizes in three points[^ref]:

- Focus on the core domain.
- Explore models with domain practitioners.
- Speak a ubiquitous language inside an explicitly bounded context.

The _domain_ is the subject the software is about. A _model_ is a selective
abstraction of it, used to solve problems[^ref].

The part about dividing and relating models is _strategic design_. The patterns
for building one model in code — entities, value objects, aggregates — are
tactical design, covered in [DDD Building Blocks](./ddd-building-blocks.md).

### Ubiquitous language

A _ubiquitous language_ is a language structured around the model and used by
everyone on the team, within one bounded context[^ref]. "Ubiquitous" means it is
the same in speech, diagrams, documents, and code. It does not mean that the
whole company shares it.

In a warehouse, Mara reaches for an item and the shelf is empty. She calls that
a short pick, and the developers call it status 3. Without a shared language,
someone translates in every meeting. Evans's remedy is to treat a change in the
language as a change to the model. When the words change, you rename classes,
methods, and modules[^ref]. Experts should object to terms that fail to convey
the domain, and developers should watch for ambiguity that would trip up the
design[^ful].

In code, the difference is visible:

```ts
// Speaks in storage terms: what happened to the business?
order.setStatus(3);
order.save();

// Speaks the team's words: a picker reported an item missing.
order.reportShortPick(sku);
```

### Subdomains

A business domain splits into _subdomains_: the areas of work it consists of.
When you sort them, you see where design effort pays[^msda][^ref].

| Kind       | What it is                                          | What to do                                                              |
| ---------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| Core       | What gives the business its competitive edge        | Build it, model it carefully, keep it small, staff it best              |
| Supporting | Needed to operate, but not what sets you apart      | Build it plainly, as custom work with a modest design                   |
| Generic    | A problem others have solved, such as user accounts | Buy or adopt an off-the-shelf product or published model where one fits |

Evans's reasons for naming the core are practical. Not every part of a design
will be equally refined. Strong developers also tend to drift toward technical
infrastructure and neatly defined problems that need no domain knowledge. So,
for the core[^ref]:

- Make it visible.
- Keep it small.
- Put top talent on it.
- Justify spending elsewhere by how it supports the core.

The classification belongs to one business, not to the topic. For example,
invoicing is supporting for a delivery company and core for a company that sells
invoicing software.

### Bounded contexts

A _bounded context_ is the boundary, typically a subsystem or one team's work,
within which a particular model is defined and applies[^ref]. Inside it, you
keep terms strictly consistent. Outside it, they make no promise[^ref].

A subdomain and a context answer different questions. A subdomain is part of the
business problem. A context is a choice about the software: where one model
stops. Microsoft's guidance gives each context's model a specific
subdomain[^msda]. That is a good target, but a legacy system can easily serve
several subdomains with one tangled model.

Two contexts may model the same real thing differently. In a drone delivery
example, repair needs a drone's maintenance history and mileage. Delivery
scheduling needs only whether the drone is available and when it could
arrive[^msda]. A context can then hold unrelated concepts, such as a support
ticket, and shared ones, such as a customer. You translate between the different
models of a shared concept[^fbc]. In practice each context keeps its own record,
and they agree on an identifier.

To find the boundaries, listen for the language. Fowler notes that human culture
is usually the dominant factor, so when the language changes, you need a
different model[^fbc]. His example is an electricity utility where "meter" meant
the grid's connection to a location, its connection to a customer, or the
physical device[^fbc]. Evans says to set each boundary explicitly in terms of
three things[^ref]:

- Team organization.
- Which parts of the application use the model.
- Code bases and database schemas.

### Context mapping

A _context map_ records every model in play and the points of contact between
them: what you translate, what you share, and who influences whom. Map what
exists now, and change it later[^ref].

The words _upstream_ and _downstream_ describe direction. The upstream team's
actions affect the downstream team's success, and not much the reverse[^ref].
The named relations are these[^ref]:

| Relation           | The arrangement                                                                 | What it costs                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Partnership        | Two teams that succeed or fail together plan and integrate jointly              | Coordinated planning and releases, shared [integration tests](../testing/testing-strategy.md#levels-and-sizes)                     |
| Shared kernel      | Two teams share a small, explicit subset of the model, code, or database design | Neither team changes it without consulting the other, and it needs [continuous integration](../delivery/continuous-integration.md) |
| Customer-supplier  | The upstream team plans and budgets downstream needs into its work              | The upstream team gives up capacity, and both teams maintain acceptance tests                                                      |
| Conformist         | Downstream adopts the upstream model as it is                                   | No translation to write, but someone else shapes the downstream model                                                              |
| Open host service  | Upstream offers one protocol that every consumer uses                           | The protocol must stay coherent and serve many clients, so one-off needs stay outside                                              |
| Published language | A well-documented shared format carries information between contexts            | Both sides translate, and the format has to be documented and maintained                                                           |
| Separate ways      | No integration at all                                                           | Some duplicated effort, and no data flows between them                                                                             |

One dependency can take several of these forms. Billing wants to send an invoice
when a parcel arrives, so it needs the delivery time from Shipping. That makes
Shipping upstream. If Shipping puts the request in its plan, the relation is
customer-supplier. If Shipping has no time for it, Billing can conform and use
Shipping's idea of a delivery as it is. If Support and Sales want the same data,
one open host service can replace three private arrangements.

The last row is a real option, because integration is always expensive and
sometimes the benefit is small[^ref]. Teams often use an open host service and a
published language together[^ref].

Sometimes the upstream model would distort yours, and you cannot change it. In
that case the downstream team builds an
[anti-corruption layer](./strangler-fig.md#the-anti-corruption-layer), a
translation layer that keeps its own model intact.

A part of a system where models are already mixed gets a label too. Evans says
to draw a boundary around the whole mess and call it a _big ball of mud_. Do not
try to model it finely[^ref].

## Trade-offs

**What it buys** is local freedom: a team can change its model without asking
everyone who uses the same word. **What it costs:**

- Translation at every boundary.
- Data held in more than one context.
- Time with domain experts, which someone has to provide.

Contexts that are too small have their own price: splitting a system into
ever-smaller ones eventually loses valuable integration and coherence[^ref].

**When it is not worth it.** If the software mostly creates, reads, updates, and
deletes records with few rules, a simple data-driven design is enough.
Microsoft's .NET guidance reserves DDD for services with significant business
rules[^msnet]. By the same reasoning, a small team with one meaning per word has
one context already, and a short-lived prototype will not repay the modeling.

**A context is not a service.** A context is a boundary of meaning, while a
service is a unit of deployment. Three arrangements are all reasonable:

| Arrangement               | What separates the contexts             | Fits when                                                                                     |
| ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| Modules in one deployable | Code and data ownership rules           | Boundaries are still being learned ([modular monolith](./modular-monolith.md))                |
| One service per context   | A network and separate releases         | Teams need to deploy or scale apart ([microservices](./microservices.md))                     |
| Several services in one   | A network, with one model on both sides | Parts of one context need different runtime properties but still share the context's language |

Microsoft's guidance is that a service should not span more than one bounded
context[^msb], and notes that a context can be made of several services[^msnet].
Start coarse, because moving functionality between services is much harder than
moving it inside one codebase. Even experienced architects struggle to get
boundaries right at the start[^mfirst].

Teams line up with contexts more than services do. Microsoft suggests revisiting
the boundaries or the team structure when one team owns several unrelated
contexts, or one context needs many teams to coordinate[^msda]. That ties into
[Conway's law](./microservices.md#conways-law).

## Failure modes

- **One model for everything.** An enterprise-wide `Customer` or `Product` that
  every team extends. Symptom: a small change needs several teams' approval.
- **Contexts drawn around technology or nouns.** A "database context" or a
  "customer service" that every workflow calls. Symptom: each feature changes
  several contexts together.
- **One context per service by reflex.** Many tiny services that call each other
  for every request. Microsoft's advice is that two services which collaborate
  heavily should probably be one[^msnet].
- **A shared kernel that grows.** It starts as two types and becomes a common
  library nobody can change. Evans's instruction is to keep it small[^ref].
- **An unnamed conformist.** A team plans on upstream features that never come.
  Say which relation you are really in. A supplier with no motive to help leaves
  you conforming or translating[^ref].
- **Vocabulary without the model.** The code calls its classes repositories and
  aggregates, but the words in it are not the experts' words. The names of the
  patterns do not supply the language.

## In practice

- **Drone delivery.** Microsoft's Azure guidance takes a delivery application
  from business analysis to subdomains, and then to contexts and a context map.
  In it, shipping and drone management are core, invoicing is supporting, and
  user accounts are generic[^msda].
- **An ordering service.** The .NET guidance shows the Ordering microservice of
  its eShopOnContainers application, built in layers. Its domain layer depends
  on no other layer. The guidance also suggests simple CRUD for simpler services
  beside it[^msnet].
- **Within one application.** A boundary can come from representation alone, as
  between an in-memory model and a relational one[^fbc].

## Worked example

**The situation.** A company rents construction equipment. It has three teams
and one application with one database, in which `Equipment` has become a table
every feature writes to. Its edge over competitors is deciding which machine to
promise to which job site. These are givens of the exercise, not a real company.

**Step 1 — Listen for the word.** Ask each group what "equipment" means. Booking
means a capability for a date range ("a 3-tonne excavator, next week"). The
workshop means one physical machine with a serial number and a service history.
Finance means an asset with a purchase price and depreciation. Three meanings,
so three models.

**Step 2 — Sort the subdomains.**

| Subdomain                | Kind       | Decision                          |
| ------------------------ | ---------- | --------------------------------- |
| Availability and booking | Core       | Build and model carefully         |
| Workshop maintenance     | Supporting | Build plainly                     |
| Accounting               | Generic    | Buy a product                     |
| Sign-in                  | Generic    | Use an existing identity provider |

**Step 3 — Draw the contexts and the map.** Booking, Workshop, and the bought
Accounting product are contexts, and the company consumes sign-in as it is. The
Workshop can take machines out of service, so it is upstream of Booking.

```mermaid
flowchart TD
    accTitle: Context map of the rental company
    accDescr: Three contexts are upstream of Booking. Workshop as a supplier, the bought Accounting product behind a translation layer, and the identity provider, to which Booking conforms.
    W["Workshop"] -->|"customer-<br/>supplier"| B["Booking (core)"]
    A["Accounting (bought)"] -->|"anti-corruption<br/>layer"| B
    I["Identity provider"] -->|"conformist"| B
```

_Figure: Each arrow runs from upstream to downstream and names what that
dependency costs._

- **Workshop to Booking: customer-supplier.** Booking's need to know when a
  machine will be back goes into the Workshop team's plan.
- **Accounting to Booking: anti-corruption layer.** Booking sends rental facts
  to the bought product, but the product is still upstream. Booking has to take
  its interface as it comes, and a change to it lands on Booking. Booking
  translates, so the product's idea of an asset does not shape its own model.
- **Identity: conform.** A user ID and a role are enough, so translating them
  would buy nothing.

**Step 4 — Decide what crosses.** Workshop publishes one fact, "machine
unavailable from, until", keyed by machine ID. Its service history stays inside.
Booking keeps its own small record per machine: ID, capability, and blocked
dates.

**Step 5 — Decide deployment separately.** There are three teams, and nobody has
tested the boundaries yet. That points to modules in one deployable. Each module
owns its tables, and Booking calls Workshop through a public interface. If
booking later has to release or scale on its own, its boundary already exists.

**Step 6 — Check the failure.** Someone proposes a shared kernel holding
`Equipment` for Booking and Workshop. It would recreate the shared table. Share
only the machine ID, which is a reference and carries no rules.

**What this did not solve.** The boundaries are a hypothesis until real changes
test them, and the double-booking rule inside Booking still needs a
[tactical design](./ddd-building-blocks.md#aggregates).

**The result.** One overloaded `Equipment` table becomes three models and the
design effort goes into booking. Nothing had to become a service.

## In an interview

**Bring it up when** asked to split a system into services, to untangle a
monolith, or to say why a shared data model keeps breaking.

**Say it in one breath:** "I'd find the bounded contexts first, where the
language changes. Then I'd mark which subdomain is core and map who is upstream
of whom. Whether each context becomes a service is a separate decision about
teams and deployment."

**Name the cost:** translation between contexts and duplicated data, which is
not worth paying for a simple CRUD system.

**Expect these follow-ups:**

- Is every bounded context a microservice? (No. See the arrangements under
  [Trade-offs](#trade-offs).)
- Two contexts both need the customer's address. Who owns it, and how does the
  other learn of a change?
- The team you depend on will not change its API. What are your options?
- [How would you split this monolith?](../../system-design/interview-problems/split-a-monolith.md)

## Self-check

<details>
<summary>Why does "ubiquitous language" not mean one vocabulary for the company?</summary>

The language is shared by everyone working within one bounded context. It is
ubiquitous across speech, documents, and code inside that boundary. Another
context may use the same word with another meaning.

</details>

<details>
<summary>What is the difference between a subdomain and a bounded context?</summary>

A subdomain is an area of the business, the problem. A bounded context is the
boundary within which one software model applies, which is a design choice. They
ideally line up, but one legacy model may span several subdomains.

</details>

<details>
<summary>Customer-supplier or conformist: what decides it?</summary>

Whether the upstream team will plan for your needs. If it budgets downstream
needs into its work, you are a customer. If it has no motive to provide for
them, you adopt its model as it is, or translate it behind your own layer.

</details>

<details>
<summary>What does a shared kernel cost?</summary>

It couples both teams: neither changes it without consulting the other, and they
have to integrate and test it continuously. That is why you keep it small.

</details>

<details>
<summary>Should a team building an admin screen over five tables use DDD?</summary>

Probably not the full method. With few rules and one meaning per word, a simple
data-driven design is cheaper. Using the users' words in the code still costs
nothing.

</details>

## Related

- [DDD Building Blocks](./ddd-building-blocks.md) — how to build the model
  inside one context.
- [Modular Monolith](./modular-monolith.md) — bounded contexts as modules in one
  deployable.
- [Microservices](./microservices.md) — when a context becomes a separately
  deployed service, and Conway's law.
- [Strangler Fig Migration](./strangler-fig.md) — drawing a new model beside a
  legacy one, with the anti-corruption layer between them.
- [Event-Driven Architecture](./event-driven-architecture.md) — one way for
  contexts to publish facts without calling each other.
- [Hexagonal Architecture](./hexagonal-architecture.md) — keeping a context's
  model apart from the technology around it.
- [How Would You Split a Monolith?](../../system-design/interview-problems/split-a-monolith.md)
  — context boundaries used to answer a design question.

## Sources

[^ref]:
    Eric Evans. "Domain-Driven Design Reference: Definitions and Pattern
    Summaries." Domain Language, 2015.
    <https://www.domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf>

[^fbc]:
    Martin Fowler. "Bounded Context." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/BoundedContext.html>

[^ful]:
    Martin Fowler. "Ubiquitous Language." martinfowler.com, 2006.
    <https://martinfowler.com/bliki/UbiquitousLanguage.html>

[^mfirst]:
    Martin Fowler. "Monolith First." martinfowler.com, 2015.
    <https://martinfowler.com/bliki/MonolithFirst.html>

[^msda]:
    Microsoft. "Use domain analysis to model microservices." Azure Architecture
    Center, 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/microservices/model/domain-analysis>

[^msb]:
    Microsoft. "Identify microservice boundaries." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/microservices/model/microservice-boundaries>

[^msnet]:
    Microsoft. "Design a DDD-oriented microservice." .NET documentation.
    <https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/ddd-oriented-microservice>
