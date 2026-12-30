---
title: Layered and Clean Architecture
summary:
  How to keep business rules independent of the database and web framework, from
  plain layers to the dependency rule of onion and clean architecture.
type: concept
status: reviewed
tags: [architecture, dependencies]
last-verified: 2026-12-30
aliases: [layered architecture, clean architecture, onion architecture]
terms:
  Dependency inversion: "#dependency-inversion"
  Dependency rule: "#the-dependency-rule"
---

# Layered and Clean Architecture

## TL;DR

- A _layered_ program splits code by responsibility, usually into presentation,
  domain logic, and data access. Each layer hides its own decisions, so you can
  think about one at a time.
- In the plain version, dependencies point from the top down, so the business
  rules depend on the database code.
- **Dependency inversion** turns that one arrow around: the business code
  declares the interface it needs, and the database code implements it.
- Onion and clean architecture make this a rule for the whole program: **source
  dependencies point only inward**, toward the business rules.
- It costs interfaces, extra data shapes, and mapping code. For a small program
  that mostly moves rows to screens, plain layers are enough.

## Why it matters

Without any split, the code that answers a request also checks the business rule
and builds the SQL. An order with no lines must be refused, for example. You
cannot test even that rule without a server and a database.

Layers fix most of that, but they leave one problem behind. In a traditional
stack, the user interface depends on the business logic, which depends on data
access. So the code that usually matters most depends on database details, and
testing it often needs a test database[^msweb]. Jeffrey Palermo's complaint was
the same: dependencies are transitive. Data access techniques also change far
more often than a long-lived system can afford to have its business logic change
with them[^onion1].

## How it works

### Layers and what they hide

A _layer_ is a group of code with one kind of responsibility. A higher layer
uses the services of a lower one, never the reverse[^ntier]. The common three
are[^fowler]:

| Layer        | Does                                          | Hides from the other layers                 |
| ------------ | --------------------------------------------- | ------------------------------------------- |
| Presentation | Handles requests, renders screens or payloads | Protocol, HTML or JSON, the web framework   |
| Domain logic | Validates and calculates                      | The business rules and their order of steps |
| Data access  | Reads and writes stored or remote data        | Queries, schema, the database product       |

The test of a layer is what it hides. David Parnas argued in 1972 that modules
should not follow the steps of a flowchart. Start from a list of difficult or
likely-to-change design decisions, and
[give each module one to hide](../code-design/coupling-and-cohesion.md#hiding-decisions)[^parnas].
He also noted that a hierarchy of modules and a clean split between them are
separate properties[^parnas]. Arrows that all point one way do not prove that
anything is hidden: if a column rename edits all three layers, the schema
leaked.

**Strict or relaxed.** A _closed_ (strict) layer may call only the layer
directly below it. An _open_ (relaxed) layer may call any layer below. Closed
layers limit dependencies, but a layer can end up only passing requests
along[^ntier].

**Layer or tier.** Layers are a logical split of the code. _Tiers_ are physical:
parts that run on separate machines. Three layers can run in one process, and
moving them apart adds network latency in exchange for scaling and isolating
them separately[^ntier][^fowler].

### Dependency inversion

A call and a dependency are different things. The call happens at run time. The
_source dependency_ is which file must name which in order to compile. In the
plain stack both point the same way. Dependency inversion separates them.

Robert C. Martin stated the principle in 1996, in two parts[^dip].

- High level modules should not depend on low level modules. Both should depend
  on abstractions.
- Abstractions should not depend on details. Details should depend on
  abstractions.

_High level_ means the policy, the part that says what the program does. _Low
level_ means the mechanism that carries it out. The order service is policy, and
the SQL is mechanism. So the order service declares an interface in its own
words, and the SQL code implements it:

```ts
// orders/place-order.ts — the inside. Names nothing about SQL.
export type Order = { lines: unknown[] };
export interface OrderStore {
  save(order: Order): Promise<void>;
}

export async function placeOrder(store: OrderStore, order: Order) {
  if (order.lines.length === 0) throw new Error("empty order");
  await store.save(order);
}
```

```ts
// persistence/sql-order-store.ts — the outside. Imports the inside.
import type { Order, OrderStore } from "../orders/place-order";

export class SqlOrderStore implements OrderStore {
  constructor(private db: Database) {}
  async save(order: Order) {
    await this.db.insert("orders", toRow(order));
  }
}
```

At run time `placeOrder` still calls the SQL code. In the source, the SQL file
imports the order file, and not the other way round.

```mermaid
flowchart TD
    accTitle: The inside calls the outside through an interface it owns
    accDescr: The use case calls the OrderStore interface in the core. The SQL class outside implements that interface, so both source dependencies point into the core.
    subgraph core [Core]
        UC[placeOrder] -->|calls| IF[OrderStore]
    end
    subgraph out [Outside]
        SQL[SqlOrderStore] --> DB[(Database)]
    end
    SQL -->|implements| IF
```

_Figure: The arrow between core and database code points into the core, although
the call travels out of it._

Two details decide whether this works:

- **The inside owns the interface.** It lives with the caller and speaks of
  orders. An interface that lives in the data layer, or that mirrors tables and
  queries, leaves the core depending on the database's shape.
- **Someone outside both picks the implementation.** Inversion is about which
  way the source points. Handing an object in at run time, _dependency
  injection_, is how the pieces meet[^onion1]. The one place that does it is the
  [composition root](./hexagonal-architecture.md#wiring-at-the-composition-root).

```figure
name: dependency-flip
alt:
  Five modules with dependency arrows. Inverting the arrow between Orders and
  SqlOrders stops a database driver change from reaching Orders and Web.
guide:
  - "**Boxes** are modules. **An arrow** from one to another means the first
    imports the second: it depends on it."
  - "**A dashed outline** marks the module you chose to change. **A thick
    outline** marks everything that change can reach."
  - "**REBUILD** means the module depends on the changed one, directly or through
    others. This is the worst case, a change to what the module exposes."
  - "**Invert the dependency** moves the interface into Orders and turns one
    arrow around."
  - "Try it: keep the DB driver selected and invert. Then pick the order rule:
    now SqlOrders is one of the modules that follow. Press the button again, and
    it no longer does."
```

_Figure: Inversion does not remove a dependency. It chooses which side is
exposed to the other's changes._

At first, a change to the DB driver reaches all four other modules, even Web,
which contains no SQL. Invert, and it stops at SqlOrders and Main. Main is still
hit because it wires the pieces together. Now change the order rule instead.
Before the inversion it reached Web and Main. After it, SqlOrders must follow
too. That is a good exchange when the rules matter more than the SQL.

### The dependency rule

Onion and clean architecture apply that one move to every boundary. They draw
the program as concentric circles. The further in you go, the more the code is
policy, and the further out, the more it is mechanism. The _dependency rule_ is
that source code dependencies can point only inward. Nothing in an inner circle
may name anything declared in an outer one, including its data formats[^clean].

Palermo named the _onion architecture_ in 2008. It puts a domain model in the
center with other layers around it, and all coupling goes toward the center. The
database sits at the edge with the user interface[^onion1]. His tenets
are[^onion3]:

- An independent object model.
- Interfaces defined inside and implemented outside.
- Inward coupling.
- A core that compiles and runs without the infrastructure.

Any outer layer may call any inner one, so it is relaxed layering[^onion3].

Martin's _clean architecture_ (2012) set out to merge the onion, hexagonal
architecture, and related ideas into one picture with four rings[^clean]:

```mermaid
flowchart TD
    accTitle: The four rings of clean architecture, outermost first
    accDescr: Frameworks and drivers depend on interface adapters, which depend on use cases, which depend on entities at the center.
    F["Frameworks and drivers"] --> A["Interface adapters"]
    A --> U["Use cases"]
    U --> E["Entities"]
```

_Figure: Drawn as a chain from the outer ring to the center. Every dependency
goes toward Entities, and none comes back._

| Ring                   | Goes in it                                                         | For an online shop                        |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| Entities               | Business rules that hold whatever the application does[^clean]     | An order total is the sum of its lines    |
| Use cases              | This application's rules: the steps of each operation[^clean]      | Place order, cancel order                 |
| Interface adapters     | Converting data between the inside and the web or database[^clean] | Controllers, presenters, SQL repositories |
| Frameworks and drivers | The tools themselves, plus the glue to them[^clean]                | Web framework, database, driver           |

The number of rings is not the point. Martin says four is schematic and only the
rule is fixed[^clean].

**Crossing a boundary.** A controller calls a use case directly, because that
arrow already points inward. When a use case needs something outside, a database
or a presenter, it calls an interface declared inside and implemented
outside[^clean].

The data that crosses is a simple structure or plain arguments, in whatever form
suits the inner side. A database row object passed inward would make the core
know the database's types, which breaks the rule even if no interface was
skipped[^clean]. If `placeOrder` took the row itself, a renamed column could
force an edit in the use case. So the adapter converts rows into the core's own
types on the way in and back again on the way out.

### How hexagonal compares

[Hexagonal architecture](./hexagonal-architecture.md) starts from the same
premise: push infrastructure outside and connect it with adapters[^onion1]. It
also owns the vocabulary of ports and adapters.

|                        | Layered                  | Onion                               | Clean                           | Hexagonal         |
| ---------------------- | ------------------------ | ----------------------------------- | ------------------------------- | ----------------- |
| Picture                | A stack                  | Concentric rings                    | Four concentric rings           | Inside and ports  |
| Database sits          | At the bottom            | At the edge                         | In the outermost ring           | Behind an adapter |
| Business code names it | Yes, through data access | No                                  | No                              | No                |
| Prescribes inside      | Three or so layers       | Domain model, then layers around it | Entities and use cases, at core | Nothing           |

Ask first whether the business code names the database. Only the plain stack
says yes. The other three keep the same rule, and what separates them is how
much structure they prescribe inside the core.

## Trade-offs

**Mapping.** If you keep outside formats out of the core, the same order exists
as a request body, a core object, and a database row. You also need code to
convert between them. A new field touches each shape and each converter. Passing
one object all the way through is less work until the database shape and the
business meaning drift apart.

**Indirection.** An interface with one implementation makes a reader jump twice
to find what runs. It pays off when it keeps a volatile or slow dependency out
of code you test often. Swapping databases is the weak argument. Martin Fowler
writes that he rarely hears of anyone actually doing it, and that the narrower
focus alone justifies layers for him[^fowler].

**Pass-through layers.** A layer that only forwards create, read, update, and
delete calls adds complexity for nothing. If it runs on a tier of its own, it
adds latency too[^ntier]. Relax the layering for those paths, or do not add the
layer.

**Package by layer or by feature.** Top-level folders named `controllers`,
`services`, and `repositories` scatter one feature across all of them. Fowler's
advice is that layer-named top modules are fine for small systems. Once a layer
grows, split the top level by domain area and layer inside each[^fowler]. Those
areas are the [module boundaries](./modular-monolith.md#module-boundaries) of a
modular monolith. The two choices are independent: the dependency rule applies
inside a feature folder as well as across the program.

**When plain layers are enough.** Palermo says the onion is not for small
websites. It is for long-lived business applications, and for applications with
complex behavior[^onion1]. As a rule of thumb, invert where there is a rule
worth testing alone. A screen that shows rows from a table has none.

## Failure modes

- **The leaking interface.** The interface sits in the core but returns row
  objects, query builders, or ORM entities. The arrows look right and every
  schema change still reaches the core.
- **The hollow core.** Use cases only forward to the repository while the rules
  live in controllers or SQL. The structure is all cost.
- **Interfaces everywhere.** Every class gets a matching interface, including
  pure ones that are cheap to run in a test. Readers pay, and nothing is hidden.
- **Unenforced arrows.** One convenient import from the core to the database
  package breaks the rule, and the program still runs. Check it in the build,
  with separate packages or an import lint, as for
  [any module boundary](./modular-monolith.md#enforcing-the-boundaries).
- **[The lying fake](../testing/test-doubles.md#when-a-double-lies).** A fake
  store passes tests while the real query is wrong. The adapter still needs
  tests against a real database.

## In practice

- Microsoft's guidance for ASP.NET Core applications recommends clean
  architecture for non-trivial monoliths. It puts entities and interfaces in an
  _Application Core_ project and implementations in an _Infrastructure_ project.
  [Dependency injection](../code-design/solid-principles.md#depending-on-abstractions)
  connects them at run time[^msweb].
- The same guidance notes that the user interface project may still reference
  Infrastructure to do the wiring. A container that loads the types from
  assemblies removes even that reference[^msweb].
- In cloud deployments, the N-tier style maps layers onto separately scaled
  groups of machines, and Microsoft suggests it for moving existing applications
  with minimal changes[^ntier].

## Worked example

**The situation.** An order service has three parts:

- A web handler.
- A `placeOrder` function that imports the database library and writes SQL.
- A read-only page listing a customer's past orders.

The team must add a discount rule with many edge cases, and the tests for
`placeOrder` need a running database. These are givens of the exercise. The goal
is to test the rule without a database, and to pay for no more structure than
that needs.

**Step 1 — Find the policy and the mechanism.** The discount calculation and the
steps of placing an order are policy. SQL and the request format are mechanism.
The order list is a query with formatting, with no rule in it.

**Step 2 — Put the discount in a plain function.** It takes the order lines and
the customer's order count, and returns a total. It needs no interface at all.
Nothing about it touches the outside, so tests call it directly.

**Step 3 — Invert the one dependency that blocks testing.** Declare `OrderStore`
beside `placeOrder`. Give it only the two operations the use case calls: load
the customer's order count, and save the order. Move the SQL into
`SqlOrderStore`.

**Step 4 — Keep database types out.** The store takes the core's `Order`, not a
row, and returns the count as a plain number. The mapping lives in
`SqlOrderStore`, so a renamed column no longer edits `placeOrder`.

**Step 5 — Leave the order list alone.** The handler calls a query function
directly. Routing it through a use case and a repository would add two
pass-through steps and no testable rule.

**Step 6 — Check what a change now touches.**

| Change                    | Before                        | After                                     |
| ------------------------- | ----------------------------- | ----------------------------------------- |
| New discount edge case    | `placeOrder`, test needs a DB | Discount function, test needs nothing     |
| Rename an orders column   | `placeOrder` and order list   | `SqlOrderStore` and order list            |
| New field used by a rule  | `placeOrder`                  | `Order`, `SqlOrderStore`, request mapping |
| Replace the web framework | Handlers                      | Handlers                                  |

The third row is the price: a field that used to be one edit is now three.

```mermaid
flowchart TD
    accTitle: The order service after one inversion
    accDescr: The handler calls placeOrder, which uses the discount function and the OrderStore interface that the SQL store implements. The order list is a direct SQL query outside that path.
    H[Handlers] --> P[placeOrder]
    H --> L[List SQL]
    P --> D[Discount]
    P --> S[OrderStore]
    Q[SqlOrderStore] -->|implements| S
```

_Figure: Only the path with a rule on it gets the inversion. The read-only list
is plain SQL, called directly._

This does not prove the SQL is right, which still takes a test against a real
database. It also does nothing about two orders placed at the same moment, which
is a transaction question. The result is that tests check the rule in memory,
and only the path that has a rule paid for an interface.

## In an interview

- **When to raise it.** A low-level design round, or "how would you structure
  this service?" In a system design round, give it one sentence unless asked.
- **The sentence.** "Business rules declare the interfaces they need, and code
  outside implements them."
- **Follow-up: is that not just three layers?** In three layers the business
  code imports data access. Here the import points the other way.
- **Follow-up: DIP or dependency injection?** DIP says which way source
  dependencies point. Injection is one way to supply the object at run time.
- **Follow-up: when would you not?** A CRUD service with no rules. Say what
  would change your mind: rules that need fast tests, or a second way in or out.

## Self-check

<details>
<summary>A use case calls a repository at run time. How can it not depend on it?</summary>

It depends on an interface it declares itself. The repository imports that
interface and implements it, so the source dependency points inward while the
call goes outward.

</details>

<details>
<summary>The core declares the interface, but it returns ORM row objects. Is the dependency rule kept?</summary>

No. The core now names an outer circle's data format. The adapter has to convert
rows into types the core owns.

</details>

<details>
<summary>What is the difference between a layer and a tier?</summary>

A layer is a logical split of the code, while a tier is a part that runs on
separate machines. Several layers can share one tier.

</details>

<details>
<summary>After inversion, the business interface changes. Which side is now exposed?</summary>

The implementation. It depends on the interface, so it must follow. Inversion
moves the exposure from the policy to the mechanism.

</details>

## Related

- [Hexagonal architecture](./hexagonal-architecture.md) — the same inward
  dependencies, told as ports and adapters.
- [Domain-driven design](./domain-driven-design.md) — how to decide what belongs
  in the center.
- [DDD building blocks](./ddd-building-blocks.md#repositories) — repositories,
  the usual storage interface.
- [Modular monolith](./modular-monolith.md) — splitting by business area, the
  cut that crosses the layers.

## Sources

[^parnas]:
    D. L. Parnas, "On the Criteria To Be Used in Decomposing Systems into
    Modules." _Communications of the ACM_ 15(12), 1972,
    <https://wstomv.win.tue.nl/edu/2ip30/references/criteria_for_modularization.pdf>

[^dip]:
    Robert C. Martin, "The Dependency Inversion Principle." _The C++ Report_,
    1996, <https://www.cs.utexas.edu/~downing/papers/DIP-1996.pdf>

[^clean]:
    Robert C. Martin, "The Clean Architecture." The Clean Code Blog, 2012,
    <https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html>

[^onion1]:
    Jeffrey Palermo, "The Onion Architecture: part 1." 2008,
    <https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/>

[^onion3]:
    Jeffrey Palermo, "The Onion Architecture: part 3." 2008,
    <https://jeffreypalermo.com/2008/08/the-onion-architecture-part-3/>

[^fowler]:
    Martin Fowler, "Presentation Domain Data Layering." martinfowler.com, 2015,
    <https://martinfowler.com/bliki/PresentationDomainDataLayering.html>

[^ntier]:
    Microsoft, "N-tier architecture style." Azure Architecture Center,
    <https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/n-tier>

[^msweb]:
    Microsoft, "Common web application architectures." .NET documentation,
    <https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures>
