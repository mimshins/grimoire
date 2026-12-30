---
title: Hexagonal Architecture
summary:
  Ports and adapters keep an application's logic behind interfaces it owns, so
  users, scripts, tests, databases, and remote services can be swapped outside
  it.
type: concept
status: reviewed
tags: [architecture, api, testing]
last-verified: 2026-12-30
aliases: [ports and adapters, hexagonal]
terms:
  Port (hexagonal): "#ports"
  Driving adapter: "#driving-and-driven-adapters"
  Driven adapter: "#driving-and-driven-adapters"
  Composition root: "#wiring-at-the-composition-root"
requires:
  - ./layered-and-clean-architecture.md
---

# Hexagonal Architecture

## TL;DR

- Split the program into an **inside** (the application's logic) and an
  **outside** (user interfaces, databases, other services). Nothing on the
  inside names anything on the outside.
- A **port** is one purposeful conversation, defined by the application in its
  own words. An **adapter** translates between a port and one technology.
- **Driving** adapters call the application (HTTP, CLI, a test). **Driven**
  adapters are called by it (a database, a remote API). Source dependencies
  point inward on both sides.
- One place at program start, the **composition root**, picks the adapters. The
  application runs and is tested with no database and no UI.
- The price is interfaces and mapping code. It pays off with several drivers,
  replaceable dependencies, or logic worth testing alone. It does not pay off
  for a thin CRUD service.

## Why it matters

A rule such as "a gift card cannot go below zero" often ends up inside an HTTP
handler, between parsing the request and writing SQL. You can then run the rule
only if you send a request to a server with a live database. A batch job that
needs the same rule copies it. When the shop later changes the rule in the
handler, the batch job still applies the old one. And a change of database means
editing the rule.

Alistair Cockburn described this as one error that appears on both sides of a
program. Business logic gets tangled with the interaction with external things,
whether that is the user interface or the database[^cockburn]. His pattern,
_ports and adapters_, states its intent in two parts[^cockburn]:

- Users, programs, automated tests or batch scripts can drive an application
  equally.
- You can develop and test the application in isolation from its eventual
  devices and databases.

## How it works

The application is the inside. Everything it talks to is outside, and every
exchange between the two passes through a port and an adapter. The asymmetry
that matters is inside against outside, not top against bottom as in a stack of
[layers](./layered-and-clean-architecture.md)[^cockburn].

The shape is only a drawing aid, and the number six means nothing. A hexagon
leaves room for as many ports as needed. The most Cockburn reported meeting in
one application was four[^cockburn].

### Ports

A _port_ is a purposeful conversation between the application and something
outside it, written as an API. Cockburn's point is that the purpose defines the
port, not the technology on the other end, and that one port usually has several
adapters[^cockburn].

So name a port after what the application is doing: `RedeemGiftCard`,
`GiftCards`, not `HttpController` or `PostgresClient`. The application owns both
kinds of port, and the signatures use only the application's own types:

```ts
// core/redeem.ts — imports nothing from outside the core
export type Card = { code: string; balance: number; version: number };

// Driven port: what the application needs from outside.
export interface GiftCards {
  find(code: string): Promise<Card | undefined>;
  // False when the stored card is no longer at card.version.
  save(card: Card): Promise<boolean>;
}

export type Outcome = "ok" | "invalid" | "no-card" | "no-funds" | "conflict";

// Driving port: what the application offers.
export interface RedeemGiftCard {
  redeem(code: string, cents: number): Promise<Outcome>;
}

export class Redemption implements RedeemGiftCard {
  constructor(private readonly cards: GiftCards) {}

  async redeem(code: string, cents: number): Promise<Outcome> {
    if (!Number.isSafeInteger(cents) || cents <= 0) return "invalid";
    const card = await this.cards.find(code);
    if (!card) return "no-card";
    if (card.balance < cents) return "no-funds";
    const next = { ...card, balance: card.balance - cents };
    return (await this.cards.save(next)) ? "ok" : "conflict";
  }
}
```

### Driving and driven adapters

An _adapter_ converts between a port's API and what one technology
speaks[^cockburn]. A _driving_ (primary) adapter starts the conversation by
calling the application. An HTTP controller, a CLI, a cron job, and a test are
examples. The application starts the conversation with a _driven_ (secondary)
adapter: a SQL repository, an API client, a fake[^cockburn].

Calls and source dependencies are two different arrows. At run time a call
travels from the driving adapter, through the core, out to the driven adapter.
In the source code, both adapters import the core and the core imports neither.
On the driven side that takes
[dependency inversion](./layered-and-clean-architecture.md#dependency-inversion):
the core declares the interface and the adapter implements it, so the import
points against the call[^netflix].

```mermaid
flowchart TD
    accTitle: Calls and source dependencies in ports and adapters
    accDescr: The driving adapter calls the driving port which the core implements. The core calls the driven port which the driven adapter implements. Both adapters depend on the ports and the core depends on no adapter.
    D[Driving adapter] -->|calls| I[Driving port]
    C[Core logic] -.->|implements| I
    C -->|calls| O[Driven port]
    A[Driven adapter] -.->|implements| O
```

_Figure: Solid arrows are calls, dashed arrows are "implements". No arrow leaves
the core or its ports toward an adapter._

Here is one adapter of each kind. Both depend on `redeem.ts`, neither on the
other, and neither decides anything about gift cards.

```ts
// adapters/memory.ts — driven
import type { Card, GiftCards } from "../core/redeem.ts";

export class InMemoryGiftCards implements GiftCards {
  private readonly rows = new Map<string, Card>();

  constructor(seed: Card[] = []) {
    for (const card of seed) this.rows.set(card.code, { ...card });
  }

  async find(code: string): Promise<Card | undefined> {
    const row = this.rows.get(code);
    return row && { ...row };
  }

  async save(card: Card): Promise<boolean> {
    if (this.rows.get(card.code)?.version !== card.version) return false;
    this.rows.set(card.code, { ...card, version: card.version + 1 });
    return true;
  }
}
```

```ts
// adapters/cli.ts — driving
import type { RedeemGiftCard } from "../core/redeem.ts";

export async function runCli(
  app: RedeemGiftCard,
  [code, cents]: string[],
): Promise<number> {
  if (!code || !cents) return 2; // usage error
  const outcome = await app.redeem(code, Number(cents));
  console.log(outcome);
  return outcome === "ok" ? 0 : 1;
}
```

> [!NOTE]
> The
> [adapter pattern for containers](../../system-design/operations/sidecar.md#ambassador-and-adapter)
> is a different thing: a co-located process, not a piece of source code.
> Cockburn's adapters are a use of the object-oriented Adapter pattern from
> _Design Patterns_[^cockburn].

### Wiring at the composition root

Something has to choose the adapters and hand them to the core. That is the
_composition root_: preferably a single place in an application where modules
are composed, as close as possible to its entry point[^seemann].

```ts
// main.ts — the only file that names both the core and the adapters
import { runCli } from "./adapters/cli.ts";
import { InMemoryGiftCards } from "./adapters/memory.ts";
import { Redemption } from "./core/redeem.ts";

const cards = new InMemoryGiftCards([
  { code: "GC-7", balance: 2000, version: 1 },
]);
process.exitCode = await runCli(new Redemption(cards), process.argv.slice(2));
```

Run it with `GC-7 500`. The CLI adapter turns the text `500` into a number and
calls `redeem`. The core finds a balance of 2000 at version 1 and asks the port
to save 1500. The stored card is still at version 1, so the CLI prints `ok`. In
a shared store, another redemption could save between the read and the write.
The stored version would then be 2, and the answer `conflict`.

Constructor parameters are enough. If you use a
[dependency injection](../code-design/solid-principles.md#depending-on-abstractions)
container, only the composition root should refer to it[^seemann].

```figure
name: port-swap
alt:
  A core with a driving port and a driven port. Choosing a different adapter on
  either side changes the outside message, the adapter in use and the wiring
  line. The calls the core sees and the core file stay the same.
guide:
  - "**The middle box** is the core and what crosses its ports. The outer boxes
    are the adapters plugged in, each speaking its own technology."
  - "**The file list** says which files are in the running program. A file
    marked **this swap** is what your last choice brought in or edited."
  - "**The wiring line** is the composition root. With the test as the driver,
    the test file is its own composition root."
  - "Try all nine combinations and watch the middle box and the first file row."
```

_Figure: A swap between existing adapters changes one adapter file in use and
the line that names it. The core cannot tell._

Change Postgres to the remote API, and the version check moves from an `UPDATE`
to an `If-Match` header. The middle box still shows one `redeem`, one `find`,
and one `save`.

### Testing through the ports

The pattern's payoff is that a test is just another driving adapter. A
[_test double_](../testing/test-doubles.md#five-kinds), any stand-in for a
production object, is just another driven one[^double]. The in-memory adapter
above is a _fake_: it works, but takes a shortcut that rules it out for
production[^double].

That gives three kinds of test:

1. **Core tests** call the driving port, with fake or stub driven adapters.
2. **Adapter tests** run one suite of expectations about a driven port against
   every implementation, the fake included, so the fake stays honest. This
   borrows the idea of a
   [_contract test_](../testing/test-doubles.md#when-a-double-lies), which
   checks that calls against a double return what the real service
   would[^contract].
3. **A few [end-to-end tests](../testing/testing-strategy.md#levels-and-sizes)**
   catch a composition root that wires the wrong things.

## Trade-offs

You get three things:

- Core tests with no database, server, or UI.
- Further drivers, cheaply.
- Technology changes confined to an adapter.

You pay with three things:

- An interface between callers and logic.
- A fake and a contract suite per driven port.
- **Mapping code.** The core has its `Card`, the database a row, and the API a
  JSON body, so you edit a new field in several places.

AWS's guidance says the adapter code is justified when a component needs several
input sources and output destinations. It is also justified when these have to
change over time. Otherwise it is a layer to maintain[^aws].

**How many ports** is a judgment call. Cockburn finds neither extreme optimal:
one port per use case (hundreds), or only two ports (one per side). He leans
toward two to four[^cockburn]. One interface per table or per class is not the
pattern: it restates the technology's shape.

**It is overkill** for a service that only moves rows in and out, a script, or a
prototype. With no rules inside, the core is a pass-through and every adapter is
mapping. Start with plain functions, and introduce a driven port where a
dependency first makes a test slow or unreliable.

**Neighbors.** [Clean architecture](./layered-and-clean-architecture.md) shares
the inward
[dependency rule](./layered-and-clean-architecture.md#the-dependency-rule) but
also prescribes rings inside the core.

## Failure modes

- **Leaky ports.** The port compiles, but it is the technology wearing an
  interface:
  - A method returns an ORM entity or takes a query builder. The core now
    depends on the ORM's types, lazy loading, and change tracking.
  - A port exposes `begin`, `commit`, or a `tx` argument. The core is now
    written for a
    [transactional](../../system-design/core-concepts/transactions.md) store,
    and an HTTP API cannot implement it honestly. State the guarantee the core
    needs in one operation instead, like the version check in `save`
    ([compare-and-set](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set)),
    and let each adapter provide it its own way.
  - Errors pass through raw, so the core matches on SQL error codes or HTTP
    statuses. Translate them into the port's outcomes.
- **A fake that lies.** The in-memory adapter accepts a stale write that the
  real store refuses, so core tests pass and production fails. Remove the
  version check from `memory.ts`, and two overlapping redemptions of 1500 from
  one card of 2000 both return `ok`.
- **A guarantee that needs two ports.** A crash can fall between saving the card
  and publishing an event. No interface fixes that. See the
  [transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md).
- **Assuming a swap is free.** An adapter can match the signature and still be
  slower, fail in new ways, or lack a guarantee. The port's promises, not its
  types, decide what can be swapped.

## In practice

- **Netflix** built a Studio app this way because its data lived in services
  that the team expected to change. The team reports that it moved one read from
  a JSON API to a GraphQL data source within two hours. It also reports that it
  tests mostly the business logic against mocked repositories[^netflix].
- **AWS's prescriptive guidance** shows a Lambda function that reaches DynamoDB
  only through ports and adapters, so its logic is unit tested without the
  database[^aws].

## Worked example

**The situation.** A shop's gift card service has an HTTP API and a Postgres
database. Support wants a command line tool that redeems a card, and next year
balances move to a partner's ledger API. These are givens of the exercise. The
job: add both without rewriting the redemption rules.

**Step 1 — Name the conversations.** They are the two ports above, so the
support tool needs only `runCli` and a composition root.

**Step 2 — Shape the driven port by the guarantee.** Two redemptions of one card
must not both spend the same balance. The port says so without mentioning
transactions: `save` refuses a stale version. A Postgres adapter keeps that
promise with one `UPDATE … WHERE code = $2 AND version = $3` and returns whether
a row changed.

**Step 3 — Write the contract suite once.** Each driven adapter passes a
factory. The case that matters here:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Card, GiftCards } from "../core/redeem.ts";

export function giftCardsContract(
  name: string,
  make: (seed: Card) => Promise<GiftCards>,
): void {
  test(`${name}: a stale save is refused`, async () => {
    const cards = await make({ code: "GC-7", balance: 2000, version: 1 });
    const card = (await cards.find("GC-7"))!;
    assert.equal(await cards.save({ ...card, balance: 1500 }), true);
    assert.equal(await cards.save({ ...card, balance: 0 }), false);
    assert.equal((await cards.find("GC-7"))?.balance, 1500);
  });
}
```

**Step 4 — Count the tests.** `Outcome` has five values, so you write five core
tests against the fake. With, say, three contract cases and three driven
adapters, the contract adds 9 runs, for 14 in all. Suppose instead that you test
every outcome through every pairing of 3 drivers and 3 stores. That takes 5 × 3
× 3 = 45 slow tests that mostly re-check the same rules.

**Step 5 — Plug in the ledger API.** Suppose the partner accepts a write only if
the version still matches. Then `LedgerGiftCards` is a new file, it must pass
the same contract suite, and the composition root is the only existing file that
changes.

**Step 6 — Check what the port cannot hide.** A call to the ledger can time out
after the write happened. A customer who retries reads the new balance, and the
service charges them again. The version check does not help, because the retry
reads the new version. The application needs an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys):
`redeem` and `save` both gain a request ID, which the ledger must record. That
is a change to the ports and the core, not to one adapter. Postgres could time
out the same way, so this gap was there from the start.

**What the pattern did not solve.** If the partner offers no conditional write,
no adapter can keep the promise of `save`. The port then has to change to
something like `debit`, and the funds check moves into the ledger. Moving
existing balances across is a migration to plan separately, for example
[incrementally](./strangler-fig.md).

## In an interview

**Bring it up when** asked how to structure a testable service, or how to keep a
vendor or a database from spreading through the code.

**Say it in one breath:** "The domain logic sits inside, and it owns interfaces
for what it offers and what it needs. HTTP and the CLI call in. The database and
third-party clients implement the outbound interfaces, and `main` wires them. I
test the logic with fakes and hold fakes and real adapters to one contract
suite."

**Then name the cost:** mapping code and extra interfaces, not worth it for thin
CRUD.

**Expect these follow-ups:**

- How does this differ from layers plus dependency injection?
- Where does a database transaction go?
- How do you know a fake behaves like the real store?
- What else can break when you swap one?

## Self-check

<details>
<summary>Who calls whom, and who depends on whom, between the core and a database adapter?</summary>

The core calls the adapter, through the driven port. The adapter depends on the
core, because it implements an interface the core declares. The call points out,
the import points in.

</details>

<details>
<summary>What is wrong with a driven port that has <code>beginTransaction()</code>?</summary>

It puts one technology's semantics into the core. An adapter for a remote API or
a key-value store cannot implement it honestly. State the needed guarantee as
one operation, such as a conditional save.

</details>

<details>
<summary>Why run the same test suite against the in-memory and the real adapter?</summary>

The core's tests trust the fake. If the fake allows something the real store
refuses, those tests prove nothing about production. A shared suite makes the
two agree on the behavior the core relies on.

</details>

## Related

- [Layered and Clean Architecture](./layered-and-clean-architecture.md) — the
  dependency inversion this rests on, and the layered styles to compare it with.
- [Domain-Driven Design](./domain-driven-design.md) — how to model what sits
  inside the hexagon.
- [Atomic and Commutative Operations](../../system-design/concurrency-and-transactions/atomic-operations.md)
  — the conditional writes a driven port can promise.

## Sources

[^cockburn]:
    Alistair Cockburn. "Hexagonal Architecture" (the Ports and Adapters
    pattern). HaT Technical Report 2005.02, 2005.
    <https://alistair.cockburn.us/hexagonal-architecture>

[^aws]:
    Amazon Web Services. "Hexagonal architecture pattern." AWS Prescriptive
    Guidance, Cloud design patterns.
    <https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/hexagonal-architecture.html>

[^netflix]:
    Damir Svrtan, Sergii Makagon. "Ready for changes with Hexagonal
    Architecture." Netflix Technology Blog, 2020.
    <https://netflixtechblog.com/ready-for-changes-with-hexagonal-architecture-b315ec967749>

[^seemann]:
    Mark Seemann. "Composition Root." ploeh blog, 2011.
    <https://blog.ploeh.dk/2011/07/28/CompositionRoot/>

[^double]:
    Martin Fowler. "Test Double." martinfowler.com, 2006.
    <https://martinfowler.com/bliki/TestDouble.html>

[^contract]:
    Martin Fowler. "Contract Test." martinfowler.com, 2011.
    <https://martinfowler.com/bliki/ContractTest.html>
