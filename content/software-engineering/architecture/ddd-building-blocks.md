---
title: DDD Building Blocks
summary:
  The code patterns of Domain-Driven Design, built around the aggregate. That is
  the cluster of objects whose rules one transaction keeps true.
type: concept
status: reviewed
tags: [architecture, data-modeling, transactions, concurrency, consistency]
last-verified: 2026-12-30
aliases: [tactical DDD, tactical design]
terms:
  Entity (DDD): "#entities-and-value-objects"
  Value object: "#entities-and-value-objects"
  Aggregate: "#aggregates"
  Aggregate root: "#aggregates"
  Domain event: "#domain-events"
  Repository pattern: "#repositories"
  Domain service: "#domain-services"
requires:
  - ./domain-driven-design.md
---

# DDD Building Blocks

## TL;DR

- You tell an **entity** apart by its identity, and a **value object** only by
  its values. Make value objects immutable.
- An **aggregate** is a cluster of objects changed through one **root**. It is
  the boundary inside which rules hold when a transaction commits.
- Keep aggregates small, refer to other aggregates by id, and let rules that
  span them catch up later, through **domain events**.
- The size is a concurrency decision: everything inside shares one version, so
  unrelated edits collide. Cut too small and a real rule breaks.
- **Repositories** load and save whole aggregates. **Domain services** hold
  rules that fit no single object. **Application services** only coordinate.

## Why it matters

Session A of a conference has 30 seats, and 29 are taken. The public form checks
the count first. But every column has a setter, so an import script can add five
more people without that check.

Even one shared check fails when two requests read the same state and both
write. Ana and Ben press Register together. Each request reads 29, sees a free
seat, and adds a person, so 31 people hold 30 seats. These _tactical_ patterns
of [Domain-Driven Design](./domain-driven-design.md) say which objects change
together, and where each rule lives[^evans].

## How it works

### Entities and value objects

An _entity_ is defined by a thread of identity that runs through time. Its
attributes can change and it is still the same one, and two entities with equal
attributes are still two[^evans]. An attendee who changes their name and email
is the same attendee.

A _value object_ describes something and has no identity of its own. You care
only about its attributes and behavior, so Evans advises making it
immutable[^evans]. Two amounts of 20 EUR are interchangeable. Immutability also
prevents _aliasing bugs_, where changing a shared object in one place silently
changes it in another[^fowler-value]. If the registrations of Ana and Ben point
at one 20 EUR object, a discount that edits it for Ana lowers Ben's price too.
To change a value, replace it.

JavaScript compares objects by reference, so a value object needs its own
equality[^fowler-value]:

```ts
class Money {
  constructor(
    readonly cents: number,
    readonly currency: string,
  ) {
    if (!Number.isSafeInteger(cents)) throw new RangeError("whole cents only");
  }

  equals(other: Money): boolean {
    return this.cents === other.cents && this.currency === other.currency;
  }
}
```

Which kind a concept is depends on the context. A postal address is a plain
value in many systems, while a mapping system may give it an
identity[^fowler-value].

### Aggregates

An _aggregate_ is a cluster of entities and value objects, such as an order and
its lines, with one entity as its _aggregate root_. Outside objects refer to the
root only, and the root enforces the rules of the whole cluster[^evans]. An
_invariant_ is a rule that must be consistent when a transaction
commits[^vernon1]. Vernon gives these rules of thumb:

1. **Model true invariants inside the boundary**, and change one aggregate per
   transaction[^vernon1].
2. **Design small aggregates**: the root, a minimum of attributes and values,
   and only the parts that must stay consistent with them[^vernon1].
3. **Reference other aggregates by identity.** A registration holds an
   `attendeeId`, not an `Attendee`. The object stays small, the other aggregate
   is harder to modify by accident, and each can be stored on a different
   node[^vernon2].
4. **Use
   [eventual consistency](../../system-design/core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
   outside the boundary**. A rule that spans aggregates catches up
   afterwards[^evans][^vernon2].

#### The boundary is a lock

A common way to protect an aggregate is
[optimistic locking](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set).
The root carries a version, and a save succeeds only if the version is still the
one that the writer read[^vernon1]. _Any_ change inside the aggregate must
advance the root's version, including a change that only inserts a child row.
Otherwise two writers each add a different row and both succeed.

So the boundary decides who collides with whom. Make the whole programme of a
conference one aggregate, and renaming one talk conflicts with a registration
for another. Make each registration its own aggregate, and nothing conflicts —
including the two registrations that both took the last seat. That second case
is [write skew](../../system-design/core-concepts/transactions.md#anomalies):
two writers check the same condition and write different records.

```figure
name: aggregate-boundary
alt: Four concurrent edits to a conference programme, with a choice of aggregate boundary. It shows which writes conflict and whether session A stays within its thirty seats.
boundary: programme
guide:
  - "**Boundary** chooses what one version number covers. **Sent** chooses the
    edits in flight, which all read before any writes."
  - "**Each edit row** says which aggregate it writes. A refused write reloads
    and decides again, one writer at a time."
  - "**Each outlined box** is one aggregate and its version. Session A starts
    with 29 of 30 seats taken."
  - "**The last line** checks the seat limit. A dashed outline and a cross mean
    it is broken."
  - "Try all three boundaries. Count the refused writes, then look at session
    A."
```

_Figure: Too wide a boundary refuses unrelated edits. Too narrow a one accepts
two edits that together break the rule._

With the whole programme as the boundary, Ana commits and the other three edits
are refused. Ben's refusal is right, because his retry finds session A full. Cy
and Dee only touch session B, so their retries protect no rule. With one session
as the boundary, Cy no longer collides with Ana. Ben still does, and the limit
holds. With one registration as the boundary, no write is refused, and session A
ends with 31 registrations.

A
[row lock](../../system-design/concurrency-and-transactions/locks-and-deadlocks.md#shared-and-exclusive-locks)
on the root can guard it instead. The boundary still decides who waits.

### Domain events

A _domain event_ records something that happened that domain experts care about.
You name it in the past tense, and it does not change. It usually carries the
time it happened and the identities involved[^evans][^ms-events].

The root records the event. A handler then loads another aggregate and changes
it in its own transaction[^vernon2]. Handlers belong to the application layer,
because they need repositories. If you dispatch them just before the commit,
their changes join the same transaction. If you dispatch them after it, you must
cope with a handler that fails[^ms-events]. In the first case, a failed handler
can also undo Ana's registration. In the second, her seat is safe, but the work
that should follow may be missing. An event that leaves the bounded context is
an _integration event_. You send it only if the change was saved[^ms-events].

To publish without losing events, use a
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md).
To store events _as_ the state, see
[event sourcing](../../system-design/data-and-storage/cqrs-and-event-sourcing.md#aggregates-streams-and-expected-versions).

Here is an aggregate root that enforces its rule and records an event:

```ts
type SeatTaken = { sessionId: string; attendeeId: string; at: Date };

class SessionFull extends Error {}

class Session {
  private events: SeatTaken[] = [];

  constructor(
    readonly id: string,
    readonly version: number,
    private readonly seats: number,
    private readonly taken: Set<string>,
  ) {}

  register(attendeeId: string, at: Date): void {
    if (this.taken.has(attendeeId)) return; // a repeated request is harmless
    if (this.taken.size >= this.seats) throw new SessionFull();
    this.taken.add(attendeeId);
    this.events.push({ sessionId: this.id, attendeeId, at });
  }

  pullEvents(): SeatTaken[] {
    return this.events.splice(0);
  }
}
```

Complicated construction moves to a _factory_, which creates the whole aggregate
with its invariants already true[^evans].

### Repositories

A _repository_ gives the illusion of an in-memory collection of aggregates: you
ask for one, add one, or remove one. Storage and query technology stay behind
it[^evans][^fowler-repo]. There is one per aggregate root, not one per
table[^evans][^ms-repo]. A repository for registrations would let code change
them without passing through `Session`.

The interface belongs to the domain model and the implementation to the
infrastructure[^ms-repo], which is
[dependency inversion](./layered-and-clean-architecture.md#dependency-inversion).

```ts
interface Sessions {
  byId(id: string): Promise<Session | null>;
  /** One transaction: state, version + 1, and events. False if stale. */
  save(session: Session, events: SeatTaken[]): Promise<boolean>;
}

async function register(sessions: Sessions, id: string, attendeeId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await sessions.byId(id);
    if (!session) throw new Error("no such session");
    session.register(attendeeId, new Date());
    if (await sessions.save(session, session.pullEvents())) return;
  }
  throw new Error("session is busy, try again");
}
```

Each retry loads afresh and runs the rule again. Re-saving the old object with a
newer version number would overwrite the other writer.

Reads that only display data can query the tables directly, as long as all
_changes_ go through the repository[^ms-repo].
[CQRS](../../system-design/data-and-storage/cqrs-and-event-sourcing.md#cqrs-separate-models-for-writes-and-reads)
takes that split further. Microsoft's guide also records that repositories are
not mandatory. Entity Framework's `DbContext` already implements the
pattern[^ms-repo].

### Domain services

Some domain operations are not a natural responsibility of any entity or value
object. A _domain service_ is a standalone operation named in the
[ubiquitous language](./domain-driven-design.md#ubiquitous-language)[^evans].
"Do these two sessions clash for this attendee?" reads two sessions and belongs
to neither.

The `register` function above is instead an _application service_:

|                | Domain service                  | Application service                |
| -------------- | ------------------------------- | ---------------------------------- |
| Holds          | A business rule                 | The steps of one use case          |
| Knows about    | Domain objects                  | Repositories, transactions, events |
| Test of a line | A domain expert would recognize | Only a developer would             |

The application layer stays thin: it coordinates and delegates, and holds no
business rules[^fowler-anemic].

## Trade-offs

| Choice                         | You gain                              | You pay                                      |
| ------------------------------ | ------------------------------------- | -------------------------------------------- |
| Larger aggregate               | More rules hold at commit             | More conflicts, more to load                 |
| Smaller aggregate              | Fewer conflicts, easier to distribute | Cross-aggregate rules lag and need handlers  |
| Several aggregates, one commit | No lag, less code                     | Contention, and they must share one database |
| Reference by id                | Small objects, clear boundary         | Extra lookups to assemble a view[^vernon2]   |

Use these patterns where the rules are intricate, typically the
[core domain](./domain-driven-design.md#subdomains). For create, read, update,
and delete with a few validations, a script per request is simpler. A domain
model is not always the best tool[^fowler-anemic].

**Whose job is it?** Vernon reports a tie-breaker from Evans. If the acting user
is responsible for making the data consistent, try to do it in that transaction.
If it is someone else's job or the system's, let it happen later[^vernon2].

## Failure modes

- **Anemic domain model.** Objects named after domain nouns that are bags of
  getters and setters, with all the logic in services. You pay for mapping a
  domain model to storage and get none of the benefit[^fowler-anemic]. The
  symptom: two services enforce the same rule differently.
- **God aggregate.** One root that owns everything "it has". In Vernon's
  example, a product holds all its backlog items, releases, and sprints. Once
  several users worked at once, it refused saves, although their changes were
  unrelated. It also loaded huge collections to add one item. The cause was
  _false invariants_, invented for convenience[^vernon1].
- **A repository that leaks the ORM.** It returns a query builder, lazy proxies,
  or ORM entities. Callers then filter and join on internals, load children by
  accident
  ([lazy loading](../../system-design/data-and-storage/n-plus-one.md#lazy-loading)),
  or save a part without its root. Evans warns that unconstrained queries
  blindside the root and push domain logic into queries[^evans].
- **Lost events.** The save commits and the publish never happens, so the other
  aggregate is wrong forever, not eventually right. A refused save at least
  shows the user an error, but here nobody may see one.
- **Repeated events.** An outbox delivers
  [at least once](../../system-design/core-concepts/message-queues.md#delivery-guarantees),
  so a handler that adds instead of checking counts a seat twice.
- **Retry storms on a hot root.** A popular aggregate refuses most writers, each
  reloading it again. Bound the retries. If it stays hot, split it or queue its
  commands.

## Worked example

**The situation.** A conference sells places in 20 workshop sessions of 30 seats
each. When registration opens, requests arrive at 10 per second, and one request
spends 50 ms between loading an aggregate and saving it. Two rules: a session
never exceeds its seats, and an attendee never holds two sessions in the same
time slot. These are givens of the exercise.

**Step 1 — Sort the rules.** The seat limit must hold at commit. The clash rule
may lag a few seconds, because the system, not the attendee, can undo a booking.

**Step 2 — Draw the boundaries.** The seat limit needs one `Session` aggregate
with its registrations. The clash rule needs a second one, `AttendeeSchedule`,
holding one attendee's slot claims. They refer to each other by id.

**Step 3 — Estimate conflicts.** Assume arrivals are random (Poisson) at rate λ
per aggregate. Assume also that the system refuses a save if another one lands
within the window _T_ = 50 ms. The chance of at least one such save is 1 −
e^(−λT).

| Boundary                                  | λ per aggregate | First attempt refused |
| ----------------------------------------- | --------------- | --------------------- |
| Whole conference                          | 10 per s        | about 39%             |
| One session, demand spread evenly         | 0.5 per s       | about 2.5%            |
| One session that draws half of all demand | 5 per s         | about 22%             |

This ignores the retries, which add load and make each figure worse. The session
boundary cuts conflicts by more than ten times when demand is even, and much
less for a favorite.

**Step 4 — Connect the two aggregates.** Claim the slot first, because the
schedule refuses a clash in its own transaction. Then take the seat.

```mermaid
sequenceDiagram
    accTitle: Booking across two aggregates
    accDescr: The application claims a slot on the schedule, and an event leads a handler to take a seat in the session. A full session makes the handler release the slot.
    participant C as Client
    participant A as Schedule
    participant H as Handler
    participant S as Session
    C->>A: claim slot
    A-->>C: pending
    A-)H: SlotClaimed (outbox)
    H->>S: register
    alt seat free
        H->>A: confirm slot
    else session full
        H->>A: release slot
    end
```

_Figure: Each arrow that changes an aggregate is its own transaction, and the
booking is pending until the last one._

This is a [saga](../../system-design/concurrency-and-transactions/saga.md):
releasing the slot compensates.

**Step 5 — Check saving and redelivery.** In one transaction, `save` inserts the
row, advances `session.version` if unchanged, and writes the event. `register`
ignores an attendee already in the set, so a redelivered event takes no second
seat.

**The result.** The seat limit holds at every commit and an evenly popular
session refuses about one first attempt in forty. The favorite session stays
contended, so queue its requests, or use an
[atomic conditional update](../../system-design/concurrency-and-transactions/atomic-operations.md#atomic-operations).

## In an interview

**Bring it up when** the question is object or service design with real rules,
such as bookings, orders, or accounts. Bring it up also when you must justify
what one transaction covers.

**Say it in one breath:** "I'll make `Session` the aggregate root, so one place
checks the seat limit under one version number. Other aggregates refer to it by
id, and events keep them up to date."

**Then name the cost** — pending states, duplicates, undo — and expect "why not
one aggregate?" and "walk through two saves for the last seat".

## Self-check

<details>
<summary>When is something a value object rather than an entity?</summary>

When only its attributes and behavior matter, so two equal ones are
interchangeable. You replace it instead of changing it. An entity stays the same
thing while its attributes change.

</details>

<details>
<summary>Why must adding a child row advance the root's version?</summary>

The version check only sees records both writers write. Two inserts of different
rows do not touch each other, so both commit and the invariant can break.

</details>

<details>
<summary>A use case changes two aggregates. What do you ask before putting both in one transaction?</summary>

First ask whether you missed a real invariant, which would mean the boundary is
wrong. If not, ask whose job it is to make them consistent and how much delay
the business accepts.

</details>

<details>
<summary>Every aggregate holds one row and no save ever conflicts. Why can that still be wrong?</summary>

A rule over several of those rows is now guarded by nothing. Two writers each
check it, write different records, and both commit: write skew. No conflicts can
mean the boundary is too small.

</details>

<details>
<summary>An event handler adds one to a session's seat count. What goes wrong, and what fixes it?</summary>

Delivery is at least once, so a redelivery counts the same person twice. Record
who holds a seat and ignore an attendee already there, so that running the
handler again changes nothing.

</details>

## Related

- [Domain-Driven Design](./domain-driven-design.md) — the bounded contexts these
  patterns live inside.
- [Atomic and Commutative Operations](../../system-design/concurrency-and-transactions/atomic-operations.md)
  — the compare-and-set that guards an aggregate.
- [Transactional Outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
  — publishing domain events without losing them.
- [CQRS and Event Sourcing](../../system-design/data-and-storage/cqrs-and-event-sourcing.md)
  — aggregates whose state is their event stream, and separate read models.

## Sources

[^evans]:
    Eric Evans. "Domain-Driven Design Reference: Definitions and Pattern
    Summaries." Domain Language, 2015.
    <https://www.domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf>

[^vernon1]:
    Vaughn Vernon. "Effective Aggregate Design, Part I: Modeling a Single
    Aggregate." DDD Community, 2011.
    <https://www.dddcommunity.org/wp-content/uploads/files/pdf_articles/Vernon_2011_1.pdf>

[^vernon2]:
    Vaughn Vernon. "Effective Aggregate Design, Part II: Making Aggregates Work
    Together." DDD Community, 2011.
    <https://www.dddcommunity.org/wp-content/uploads/files/pdf_articles/Vernon_2011_2.pdf>

[^fowler-value]:
    Martin Fowler. "Value Object." martinfowler.com, 2016.
    <https://martinfowler.com/bliki/ValueObject.html>

[^fowler-anemic]:
    Martin Fowler. "Anemic Domain Model." martinfowler.com, 2003.
    <https://martinfowler.com/bliki/AnemicDomainModel.html>

[^fowler-repo]:
    Edward Hieatt, Rob Mee. "Repository." In Martin Fowler's Catalog of Patterns
    of Enterprise Application Architecture, 2003.
    <https://martinfowler.com/eaaCatalog/repository.html>

[^ms-repo]:
    Microsoft. "Design the infrastructure persistence layer." .NET Microservices
    Architecture, Microsoft Learn, 2023.
    <https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/infrastructure-persistence-layer-design>

[^ms-events]:
    Microsoft. "Domain events: Design and implementation." .NET Microservices
    Architecture, Microsoft Learn.
    <https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/domain-events-design-implementation>
