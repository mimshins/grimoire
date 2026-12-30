---
title: CQRS and Event Sourcing
summary:
  Two patterns that pair well. One separates the models for writes and reads,
  and one stores events, instead of current state, as the source of truth.
type: concept
status: reviewed
tags: [databases, data-modeling, consistency, streams]
last-verified: 2026-12-30
aliases: [CQRS, event sourcing, command query responsibility segregation]
terms:
  Command-query separation: "#cqrs-separate-models-for-writes-and-reads"
  Aggregate (event sourcing): "#aggregates-streams-and-expected-versions"
  Event store: "#aggregates-streams-and-expected-versions"
  Snapshot (event sourcing): "#snapshots"
  Projection: "#projections-and-read-models"
  Read model: "#projections-and-read-models"
  Upcasting: "#changing-events"
  Crypto-shredding: "#deleting-personal-data"
requires:
  - ../core-concepts/message-queues.md
  - ../concurrency-and-transactions/atomic-operations.md
---

# CQRS and Event Sourcing

## TL;DR

- **CQRS** gives writes and reads separate models. Commands go to a model that
  enforces the rules, and queries go to views shaped for the screens that read
  them.
- **Event sourcing** stores every change as an immutable event and derives the
  current state by replaying them. The log is the truth, and tables are caches.
- They are independent, because each works without the other. They pair well,
  though, since the events are exactly what the read models need to stay
  current.
- The price is that read models lag the writes and the whole style takes time to
  learn. Events can never be edited, so schemas and personal data are hard to
  change.
- Reach for them where the history is the business, as in ledgers, orders, and
  workflows, or where reads and writes want very different shapes. Do not use
  them for plain CRUD.

## Why it matters

A bank account stored as one row with a `balance` column answers "how much is in
it?" and nothing else. Why is it 290? What was it on 1 March? A disputed
withdrawal, or a bug fix that must recompute last month, asks for history that
the row overwrote. You can bolt on an audit table, but people trust it only
until it disagrees with the row.

The same row must also serve everyone. The withdrawal path needs one account
checked against its rules, and the statement page needs totals per month. The
fraud screen needs large withdrawals across all accounts. One model shaped for
all three serves none of them well.

Event sourcing answers the first problem and CQRS the second, and they are
separate ideas. Fowler described event sourcing in 2005[^fowler-es], years
before writing about CQRS. CQRS needs no events at all, and its two models can
even share one database[^fowler-cqrs][^fowler-edd].

## How it works

### CQRS: separate models for writes and reads

The root is Bertrand Meyer's _command-query separation_: a method either changes
state (a command) or returns a result (a query), never both[^cqs]. Greg Young
took the idea from methods to architecture. In _Command Query Responsibility
Segregation_, one model handles commands and a different model answers
queries[^young-cqrs]. Fowler first heard the pattern from Young and described it
on his bliki in 2011[^fowler-cqrs].

- **The command side** takes intent, such as `WithdrawCash` rather than
  `UPDATE balance`. It loads what it needs to check the rules, and accepts or
  refuses. Young argues this side is far easier to build on consistent
  data[^young-cqrs].
- **The query side** holds _read models_, which are denormalized views, one per
  screen or question, with no business logic. Young notes that most systems can
  let this side be eventually consistent. It usually carries far more traffic,
  often two or more orders of magnitude, so it is where you need to
  scale[^young-cqrs].

Each side gets the storage, shape, and scale that fits it. A new screen is a new
read model, not a change to the write path. The cost is that something has to
carry each change across. Until it does, a reader sees the old
answer[^azure-cqrs]. This is the
[eventual consistency](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
that the rest of this entry keeps meeting.

```mermaid
flowchart TD
    accTitle: Commands and queries take different paths
    accDescr: A client sends a command to a command handler, which loads an aggregate from the event store, checks its rules, and appends new events. A projector reads the new events and updates a read model, which answers the client's queries.
    C["Client"] -- command --> H["Command handler"]
    H -- "load, check, append" --> S[("Event store")]
    S -- new events --> P["Projector"]
    P -- update --> R[("Read model")]
    C -- query --> R
```

_Figure: A write and a read never touch the same model. The projector is the
only bridge, and it runs behind the writes._

### Event sourcing: state as a fold over events

Event sourcing records every change to the application's state as an event and
keeps those events, in order, for as long as the state itself[^fowler-es]. The
events are facts in the past tense, such as `Deposited 100` or `Withdrew 40`.
You compute the current state by applying them one by one from an empty start.
Because the state is derived, you can throw it away and rebuild it by replaying
the log. To get the state at any past moment, you stop the replay early. Fowler
names these _complete rebuild_ and _temporal query_[^fowler-es]. Version control
is the familiar example, where the commits are the events and the working copy
is the state[^fowler-edd].

```figure
name: account-events
alt:
  A bank account's event log of up to twelve events, beside the state derived
  from them and a read model. Commands append events or are refused. A slider
  replays the log up to event k, and snapshots shorten the replay.
guide:
  - "**Each row of the log** is one event, numbered by its position in the
    stream. Commands only ever add a row at the end."
  - "**The replay column** says how the replay reached the state at event k. The
    values are `read` (replayed), `snapshot` (loaded from the snapshot marked
    `taken`), and `beyond k` (not part of this replay)."
  - "**The read model** is a projection of the same events. Switch between
    current balance and monthly totals: two views, one log."
  - "Try withdrawing until a command is refused. Then take a snapshot, add
    events, and drag the slider: the replay reads only the events after the
    snapshot."
```

_Figure: The state is a fold over the events up to k. A snapshot cuts how much
of the log a replay must read; a projection is the same fold, shaped for a
reader._

The log opens with six events: the account opens, then 100 in, 40 out, 250 in,
80 out, and 60 in. That explains the balance of 290, which the single row could
not do. Drag the replay to event 4, the last one in February. The balance is
310, which is what the account held when March began.

### Aggregates, streams, and expected versions

You group events into streams, one per
[_aggregate_](../../software-engineering/architecture/ddd-building-blocks.md#aggregates).
An aggregate is the cluster of data that must be consistent at once, such as one
account. Young's description of an _event store_ has two operations: read all
events of one aggregate in order, and append new events to it[^young-cqrs]. Each
event carries a version number that is sequential within its aggregate, because
the aggregate is the consistency boundary[^young-cqrs].

A command handler loads the stream, folds it, and checks the rule ("the balance
covers the withdrawal"). Then it appends the new events _with the version it
read_. If another writer appended in between, the store refuses the append, and
the handler reloads and decides again[^young-cqrs][^azure-es]. KurrentDB, a
purpose-built event store, lets each append carry an expected stream revision
and throws when the stream is not in that state[^kurrent]. It is
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
applied to the end of a stream.

The account holds 290 at version 6, and two withdrawals of 200 arrive together.
Both handlers load version 6, and both decide that 290 covers 200. The first
appends event 7 with expected version 6. The second also expects version 6, but
the stream is now at 7, so the store refuses. Its handler reloads, finds 90, and
refuses the withdrawal. Without the version, both appends would succeed and the
account would be 110 below zero.

The rule holds only inside one stream. An append to one stream does not protect
an invariant that spans two aggregates, such as a transfer between accounts. If
the process dies after the withdrawal from one and before the deposit into the
other, the money is in neither. So a transfer usually needs a process across
them. Some stores offer another way. Since version 25.1, KurrentDB can append to
several streams in one atomic transaction[^kurrent].

### Snapshots

A stream that grows for years makes every load slower. A _snapshot_ stores the
state as of some event. Loading starts from the latest snapshot and replays only
what came after it[^young-cqrs][^azure-es]. A snapshot is an optimization, not a
source of truth, because you can delete it and regenerate it from the
events[^azure-es]. Young warns that persisted snapshots are often not worth
their cost, since replaying a thousand events is fast enough for many systems.
You also have to rebuild a snapshot whenever the shape of the state
changes[^young-versioning].

### Projections and read models

A _projection_ is a fold that writes somewhere else. It reads events as they
arrive in the log and updates a _read model_. Examples are a table of balances,
a monthly statement, and a search index. Any number of projections can read the
same log. You can also build a new one later from the full history, by replaying
the events from the first one[^fowler-es][^azure-es]. A read model is
disposable: if it is wrong, drop it and rebuild it.

A snapshot is a stored fold too, so ask who loads it. A snapshot helps the
command handler load one aggregate sooner. A read model answers a query.

Delivery to projections is usually at least once, so a projection must be
idempotent. Typically it stores the position of the last event it applied and
skips anything at or below it[^azure-es]. In the figure, the deposit of 60 is
event 6. If it arrives twice and the view adds it twice, the balance reads 350
instead of 290. A view that stored position 6 skips the second copy.

### Why they pair well

An event store answers one query, "load aggregate X", and cannot answer "every
account opened in March". CQRS read models supply that. CQRS with tables on both
sides needs a third model to carry changes across. With event sourcing, the
stored events _are_ that model[^young-cqrs]. A
[broker's log](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log)
often [fans the events out](../reliability/fan-out-and-fan-in.md#two-shapes) to
projections. However, brokers such as [Kafka](../core-technologies/kafka.md)
typically lack per-entity stream reads and optimistic concurrency, so they are
not a substitute for the event store[^azure-es].

## Trade-offs

| Aspect          | What you gain                                      | What you pay                                                                                                                 |
| --------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| History         | A complete audit trail, state at any past point    | Every event ever written must stay readable forever                                                                          |
| Reads           | Views shaped per screen, scaled apart from writes  | Views lag the writes, so a user can act on a stale answer[^azure-cqrs]                                                       |
| Current state   | New read models can be built from the full history | No ad hoc query over current state without a projection[^young-cqrs]                                                         |
| Concurrency     | Append-only writes, conflicts caught per stream    | Rules that span aggregates usually need a process, not a transaction[^azure-es]                                              |
| Personal data   | —                                                  | An immutable log conflicts with the duty to [erase personal data](../security/personal-data.md#deleting-for-real)[^azure-es] |
| Team and change | Business intent recorded, not just results         | A large mental leap[^fowler-cqrs], more to test: projections, replays, versions[^azure-es]                                   |

### Changing events

The log keeps events for good, so
[schema evolution](../core-concepts/data-modeling.md#schema-evolution) never
ends: today's code must read events written years ago. Tolerant readers absorb
additive changes. For the rest, version each event and register _upcasters_.
These functions convert an old version to the current one as you read it. So
code sees only the latest shape, and stored events never change[^azure-es].

Young's rule decides which tool fits. A new version must be convertible from the
old one, and if it cannot be, it is a new event, not a new
version[^young-versioning]. Imagine that `Deposited` gains a currency. If the
bank held only euros until then, an upcaster can fill in `EUR`. If old deposits
came in several currencies and nobody recorded which, the change needs a new
event. Rewriting history in place is the last resort, because it breaks the
audit trail that the log exists for[^azure-es].

### Deleting personal data

Laws that grant a right to erasure collide with a log that never changes, and
deleting events breaks the stream. So keep personal data outside the events, and
reference it by an identifier. Where it must be inside, encrypt it with a key
per person and delete the key to erase it, which is _crypto-shredding_. It costs
encryption on every read and write and careful
[key management](../networking-and-security/hashing-encoding-encryption.md#key-management)[^azure-es].

### When not to use them

For most systems, CQRS adds risky complexity. Many of them fit a CRUD model, so
build them that way, and use CQRS on specific parts of a system, not the
whole[^fowler-cqrs]. Some domains have only current-state reads and writes, with
no audit or replay need. These, and short-lived prototypes, pay for event
sourcing and gain nothing[^azure-es]. A few heavy queries need only a reporting
database[^fowler-cqrs] or
[read replicas](./read-scaling.md#read-replicas-and-routing).

## Failure modes

- **Read-your-writes surprises.** A user tops up, the page reloads from a read
  model that the projector has not updated, and the old balance comes back.
  Return the new version (or the new state) from the command. Then have the
  reader wait until the read model's position reaches it. This is the session
  guarantee called
  [read-your-writes](./read-scaling.md#reading-your-own-writes).
- **A projection bug corrupts a read model.** A handler double-counts refunds,
  or applies a duplicate delivery twice[^azure-es]. The events are still right,
  so fix the code and rebuild the read model from the log.
- **A schema change breaks replay.** New code reads only the newest event shape,
  and the next rebuild, or the next load of an old aggregate, fails on last
  year's events. Keep an upcaster for every shape ever written.
- **Unbounded streams.** An aggregate that lives for years without snapshots
  loads slower with every event until commands time out. Snapshot it, or model a
  shorter-lived aggregate (one per period, say).
- **The event log as an integration bus.** Other services subscribe to the
  internal, low-level events, so every refactor of the model breaks a consumer.
  Publish separate integration events instead[^azure-es]. Young describes a
  translator that turns internal events into a stable external
  model[^young-versioning].
- **Side effects on replay.** A handler that sends an email or charges a card
  does it again when the log is replayed. No rebuild takes back a second charge.
  Route external calls through a gateway that knows it is in replay mode and
  stays quiet[^fowler-es].

## In practice

- **LMAX**, a retail trading platform, runs its business logic in memory and
  recovers it by event sourcing. It loads a nightly snapshot and then replays
  the day's input events, so a full restart takes under a minute[^lmax].
- **Purpose-built event stores** such as KurrentDB offer per-stream reads and
  appends with an expected revision[^kurrent]. A relational table with an
  append-only discipline can do the same, but you build those behaviors
  yourself[^azure-es].

## Worked example

**The situation.** A transit operator wants an auditable prepaid wallet for its
fare cards, with every top-up, fare, and refund kept for disputes. These are the
givens of the exercise, not a real system:

- 2,000,000 cards, where each card's wallet is one aggregate with its own
  stream.
- An average card produces 3 events a day, and the busiest produce 12. Cards
  live up to 5 years.
- A tap must get an answer within 300 ms. Loading streams events to the handler
  at 20,000 events per second.

**Step 1 — Draw the command side.** The commands are `Tap` and `TopUp`, and the
rule is "never charge a fare the balance cannot cover". A tap loads the card's
stream, folds it to a balance, checks the rule, and appends `FareCharged` with
the version it read. Two readers tapping the same card at once produce one
success and one reload.

**Step 2 — Bound the replay.** The busiest card reaches 12 × 365 × 5 = 21,900
events. Replaying them takes 21,900 ÷ 20,000 = 1.1 s, more than three times the
tap budget. The average card, at 5,475 events, takes 0.27 s, which is too close
to it. A snapshot every 500 events caps any load at one snapshot plus at most
499 events. That is 499 ÷ 20,000 ≈ 25 ms. It also adds one snapshot per 500
events, 0.2% more records.

**Step 3 — Build two read models.** The home screen reads a balance per card,
and the statements page reads totals per card per month. They are two
projections of the same streams. For read-your-writes, the `TopUp` response
returns the new version and balance. The app shows those until the balance view
applies that version for the card.

**Step 4 — Survive a projection bug.** The statement projection counted
`FareRefunded` as a charge for a month. After two years the store holds
2,000,000 × 3 × 730 = 4.38 billion events. One replayer at 20,000 events per
second needs 219,000 s, about 61 hours. Each card's statement depends only on
that card's events in order. So the rebuild splits by card across 16 workers and
takes about 3.8 hours, if the store can serve 16 × 20,000 = 320,000 events per
second. The fixed projection fills a new table while the old one serves, and
then you swap it in.

**Step 5 — Plan for erasure.** Names and emails never enter events.
`CardRegistered` carries a rider identifier that points to a separate table, so
deleting that row leaves the fare history intact and without a name. That alone
does not make it anonymous, because a pattern of trips can
[still point to a person](../security/personal-data.md#anonymous-is-harder-than-it-looks).

**The result.** You have per-card streams, a snapshot every 500 events, and two
rebuildable projections. Each tap replays for at most about 25 ms, and you can
fix every projection bug from the log. Two things are not solved:

- A fare cap shared across a family's cards spans aggregates. It needs a
  [saga](../concurrency-and-transactions/saga.md)-style process, or a store that
  can append across streams.
- Telling the billing service about charges needs published integration events,
  written reliably through a
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md).

## In an interview

**Bring it up when** history is the business, as with payments, orders, and
bookings. Bring it up too when you need an audit trail, or when the read side
needs shapes that the write side should not care about.

**Say it in one breath:** "I'd event-source the wallet: each account is a stream
of events, commands append with an expected version so concurrent writes are
caught, and the balance and statement screens are projections I can rebuild from
the log."

**Then name the cost you are accepting:** the read side is eventually consistent
and event schemas are forever. You also have to design in the deletion of
personal data.

**Expect these follow-ups:**

- A user tops up and reloads. Why might they see the old balance, and how do you
  fix it?
- How do you stop two concurrent withdrawals from overdrawing the account?
- You find a bug in a projection. What do you do with the read model?
- How do you change an event's shape after a year in production?

## Self-check

<details>
<summary>Can you use CQRS without event sourcing? Event sourcing without CQRS?</summary>

Yes to both. CQRS needs only separate models for writes and reads, which can
share one database with no events at all. Event sourcing needs only the log as
the source of truth, and a small system can answer queries by folding one
aggregate. They pair well because event stores answer few queries and read
models supply the rest.

</details>

<details>
<summary>Why does a command append with an expected version instead of locking the stream?</summary>

The decision depends on what the handler read. The expected version makes the
append fail if anyone appended in between, so the handler retries the decision
on fresh state. It holds no lock while deciding, and streams do not interact.

</details>

<details>
<summary>Why is "subscribe to our event store" a poor integration contract between services?</summary>

The events describe the internal model at a fine grain and change when you
refactor it, so every subscriber couples to that detail. A separate,
slower-changing set of integration events keeps the internal ones free to
evolve.

</details>

<details>
<summary>Where does crypto-shredding put the cost?</summary>

It falls on every read and write, which must encrypt and decrypt personal fields
with a per-person key. It also falls on key management, which must keep every
key available until erasure and then destroy it for good. In return the log
never has to be rewritten.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — the log and
  the consumer groups that usually carry events to projections.
- [Kafka](../core-technologies/kafka.md) — a common distribution layer for
  events to projections, though not an event store.
- [Change Data Capture](./change-data-capture.md) — the other way to get a
  change stream: from a database that stores current state.
- [Read-Scaling Architecture](./read-scaling.md) — scaling reads without
  separate models, often the simpler answer.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — publishing integration events reliably alongside a write.
- [Saga](../concurrency-and-transactions/saga.md) — enforcing rules that span
  several aggregates.
- [Stream Processing](./stream-processing.md) — computing over an event log with
  keyed state, windows, and replays.
- [Event-Driven Architecture](../../software-engineering/architecture/event-driven-architecture.md)
  — events as the contract between services.

## Sources

[^cqs]:
    Fowler, Martin. "Command Query Separation." martinfowler.com (bliki), 2005.
    Attributes the principle to Bertrand Meyer, _Object-Oriented Software
    Construction_. <https://martinfowler.com/bliki/CommandQuerySeparation.html>

[^fowler-cqrs]:
    Fowler, Martin. "CQRS." martinfowler.com (bliki), 2011.
    <https://martinfowler.com/bliki/CQRS.html>

[^young-cqrs]:
    Young, Greg. "CQRS Documents." 2010.
    <https://cqrs.wordpress.com/wp-content/uploads/2010/11/cqrs_documents.pdf>

[^fowler-es]:
    Fowler, Martin. "Event Sourcing." martinfowler.com, 2005.
    <https://martinfowler.com/eaaDev/EventSourcing.html>

[^fowler-edd]:
    Fowler, Martin. "What do you mean by 'Event-Driven'?"
    martinfowler.com, 2017.
    <https://martinfowler.com/articles/201701-event-driven.html>

[^azure-cqrs]:
    Microsoft. "CQRS pattern." Azure Architecture Center, 2025.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs>

[^azure-es]:
    Microsoft. "Event Sourcing pattern." Azure Architecture Center, 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing>

[^kurrent]:
    Kurrent. "Appending events." KurrentDB .NET client documentation, v1.4.
    <https://docs.kurrent.io/clients/dotnet/v1.4/appending-events.html>

[^young-versioning]:
    Young, Greg. "Versioning in an Event Sourced System." Leanpub, 2017.
    <https://leanpub.com/read/esversioning>

[^lmax]:
    Fowler, Martin. "The LMAX Architecture." martinfowler.com, 2011.
    <https://martinfowler.com/articles/lmax.html>
