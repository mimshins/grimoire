---
title: Strangler Fig Migration
summary:
  Replace a running system one capability at a time behind a router, so every
  step is small, useful on its own, and can be undone.
type: concept
status: reviewed
tags: [architecture, deployment, distributed-systems]
last-verified: 2026-12-30
aliases: [strangler fig pattern, strangler pattern]
terms:
  Anti-corruption layer: "#the-anti-corruption-layer"
  Branch by abstraction: "#branch-by-abstraction"
  Parallel run: "#parallel-run"
requires:
  - ../../system-design/operations/deployment-strategies.md
---

# Strangler Fig Migration

## TL;DR

- Do not rewrite and switch over in one night. Put a _routing facade_ in front
  of the old system and build one capability in the new one. Send its requests
  there, and repeat until the old system has nothing left to do.
- Each slice is **small, valuable by itself, and reversible**. Rollback is a
  routing change for as long as the old code is there and its data is current.
- An _anti-corruption layer_ keeps the old model out of the new code. _Branch by
  abstraction_ does the same swap inside a codebase, where no router reaches.
- A _parallel run_ compares old and new on real traffic while the old one still
  answers. It fits reads, not side effects.
- **Data is the hard part**: every table has one owner at any moment, and the
  other side gets a copy. Delete the old code to finish, or you run two systems
  for good.

## Why it matters

The tempting plan for an aging system is to build a new one that does the same
thing and switch over when you finish. Fowler reports that he has seen this plan
fail most of the time. It takes long to replace a serious system, and users
cannot wait for new features meanwhile. The old behavior is also hard to work
out in detail, and nobody wants much of it any longer[^fowler-sf].

Those failures share a shape:

- **All the risk lands at one moment.** Nothing has met real traffic until the
  switch, so every mistake arrives at once. AWS calls out the transformation
  risk and business disruption of migrating a monolith in a single
  operation[^aws-sf].
- **The value comes late.** Nobody benefits until the whole thing ships.
- **The target keeps moving.** The business still needs changes. The legacy
  modernization patterns of Cartwright, Horn, and Lewis describe an organization
  where changing needs repeatedly overtook multi-year programs. The big-bang
  ones were abandoned with most of their work[^treadmill].

The name of the alternative comes from the strangler fig, a vine that grows on a
host tree until it can stand by itself[^fowler-sf]. You build new features and
moved behavior beside the old code base, and the old one shrinks as the new one
grows[^fowler-sf]. Each moved piece returns value early and teaches something
about the next[^fowler-sf].

## How it works

### The routing facade

Put a
[_facade_](../code-design/design-patterns.md#adapter-facade-and-decorator),
usually a reverse proxy or API gateway, between the clients and the old system.
At first it forwards everything to the old system[^aws-sf]. As you rebuild each
capability, the facade sends that capability's requests to the new one. Clients
keep one address and do not learn that a migration is happening[^azure-sf].

```mermaid
flowchart TD
    accTitle: Routing facade during a strangler fig migration
    accDescr: Clients call one facade, which routes moved capabilities to the new system and the rest to the old one. Each system has its own database, and changes are copied from old to new.
    C[Clients] --> F[Routing facade]
    F -->|moved| N[New system]
    F -->|not yet| O[Old system]
    N --> ND[(New data)]
    O --> OD[(Old data)]
    OD -->|changes| ND
```

_Figure: The route, not a release, decides which system answers a capability._

The facade is new infrastructure on every request's path, so keep it from
becoming a single point of failure or a bottleneck[^azure-sf]. Give it routing
rules only: business logic in the facade is a third system to migrate. You can
release a migrated capability gradually by sending it a small share first, as a
[canary release](../../system-design/operations/deployment-strategies.md#canary-releases)
does. Keep the share in a [feature flag](../delivery/feature-flags.md) or the
facade's own weights.

The pattern needs a place to intercept. Azure advises against it when requests
to the back end cannot be intercepted, or when the system is small enough to
replace outright[^azure-sf]. An HTTP path is the usual _seam_. A
database-centric system can offer one too, through a trigger or change data
capture[^azure-sf]. You usually also need to change the old code, at least to
point its internal calls at what has moved[^aws-sf].

### Choosing the first slice

A _slice_ is one capability moved end to end: its requests, its logic, and
eventually its data. Finding where one capability stops and the next starts is
the same problem as
[finding service boundaries](./microservices.md#finding-the-service-boundaries),
and [bounded contexts](./domain-driven-design.md#bounded-contexts) are the usual
tool.

The first slice has to prove the whole path, including rollback. A reasonable
rule of thumb is to pick one that is:

- **interceptable**: its requests are already distinct at the facade
- **worth moving**: it changes often or hurts, so the win is visible
- **loosely tied to data**: mostly reads, or tables nothing else writes
- **survivable**: you notice a fault quickly, and it does not lose money or
  records

### The anti-corruption layer

The new system still has to talk to the old one: it needs data that has not
moved, and old code needs features that have. If the new code adopts the old
names and structures to do it, the old design leaks into the new one. An
_anti-corruption layer_ is an isolating layer that offers the other system's
functions in terms of your own model. It talks to that system through its
existing interface and translates in one or both directions[^evans]. It is one
of the [context mapping](./domain-driven-design.md#context-mapping) patterns
from domain-driven design.

For example, the old system stores an order's state as a single character, with
`X` meaning both "cancelled" and "refunded" depending on another column. The
layer reads both columns and hands the new code a `Cancelled` or a `Refunded`
value. The rule for decoding `X` lives in one place.

The layer adds latency and is one more thing to run. So decide up front whether
it is permanent or you retire it with the legacy system, and keep business rules
out of it[^azure-acl].

### Branch by abstraction

A router only sees requests at the edge. A component deep inside the old code,
such as a pricing library that many modules call, has no URL to redirect.
_Branch by abstraction_ makes the same gradual swap inside the code
base[^fowler-bba][^hammant]:

1. Put an abstraction around the component to be replaced.
2. Move every caller onto the abstraction. The system still ships.
3. Write the new implementation behind the same abstraction, switched off.
4. Switch callers over, all at once or one section at a time.
5. Delete the old implementation, and the abstraction if nothing else needs it.

```mermaid
flowchart TD
    accTitle: Branch by abstraction
    accDescr: Callers depend on one abstraction. Behind it sit the old implementation and the new one, and a flag chooses between them.
    A[Callers] --> I[Pricing interface]
    I -->|flag off| O[Old pricing]
    I -->|flag on| N[New pricing]
```

_Figure: Both implementations live on the main branch, and every commit can go
to production._

The name refers to what it replaces, a long-lived version-control branch. The
change stays on the
[trunk](../delivery/trunk-based-development.md#unfinished-work-on-the-trunk) and
the build compiles both implementations, so it stays cheap to pause or abandon
the work[^hammant]. Until step 4, rollback is nothing at all. After it, rollback
is the flag, until step 5.

### Parallel run

Tests cover the cases you thought of. A _parallel run_ covers the ones your
users think of. Call both implementations with the same real input, **return the
old answer**, and record every difference. GitHub's Scientist library does this
for Ruby. It runs the old _control_ and the new _candidate_ in random order, and
it compares and times them. It swallows exceptions from the candidate and always
returns the control's value[^scientist].

```mermaid
sequenceDiagram
    accTitle: A parallel run
    accDescr: The comparator calls old and new code with one input, returns the old result, and records any difference.
    participant C as Caller
    participant X as Comparator
    participant O as Old code
    participant N as New code
    C->>X: request
    X->>O: same input
    O-->>X: old result
    X->>N: same input
    N-->>X: new result
    X-->>C: old result
    X->>X: record difference
```

_Figure: The new code's mistakes reach a log instead of a user._

A customer opens her order history. The old code returns twelve orders, and the
new code returns eleven, because it skips a cancelled one. She sees twelve. The
log now holds a case that no written test covered.

Three things decide whether the results mean anything:

- **Side effects cannot run twice.** Scientist's own documentation says it is
  only safe for wrapping methods that do not change data[^scientist]. A
  candidate that charges a card or sends an email does it a second time, even
  though its answer is thrown away. Compare the _decision_ (the amount, the
  recipient, the row it would write) and stub the effect, or send it to a
  scratch destination.
- **Differences are not all bugs.** The data can change between the two calls.
  If you run the old code as both control and candidate, you measure that
  noise[^scientist].
- **The candidate is not free.** It adds load, and in Scientist it runs in the
  request, so a slow candidate slows the user. Enable it for a share of requests
  and raise the share[^scientist].

GitHub used this to replace the code behind the merge button. It started at 1%
of requests and fixed mismatches and slow runs for four days. It reached a
24-hour run at 100% with neither before it deleted the old implementation. Some
mismatches turned out to be bugs in the old Git code[^marti].

### Moving the data

It is easy to reverse the routing of requests. It is not easy to reverse a move
of the records that those requests change. Two systems writing the same table
can each overwrite what the other did. Both load order 4417. The old system
stores a new address, and then the new system writes the whole row back as
`shipped`, with the address it had read before. The parcel goes to the old
address. So give every table **one owner at a time**. The other side reads
through the owner, or reads a copy that flows one way.

| Phase              | Writes go to | New system's copy          | Undo by                                        |
| ------------------ | ------------ | -------------------------- | ---------------------------------------------- |
| 1. Copy            | Old          | Backfilled, then following | Dropping the copy                              |
| 2. New reads       | Old          | Serves reads               | Routing reads back                             |
| 3. Cut over writes | New          | The source of truth        | Routing writes back, if old was kept in step   |
| 4. Remove          | New          | The only one               | Restoring from the new data, a fresh migration |

- **Copy with the log, not with a second write.** Writing to both databases from
  application code is a
  [dual write](../../system-design/concurrency-and-transactions/transactional-outbox.md#why-it-matters):
  one can succeed and the other fail.
  [Change data capture](../../system-design/data-and-storage/change-data-capture.md)
  follows the old database's log instead, without changing the old code. It is
  also a place for the anti-corruption layer's translation.
- **Verify before reads move.** Stripe moved hundreds of millions of
  subscriptions to a new table. It wrote to both tables, backfilled, and
  compared reads with Scientist before it switched them. Only then did it move
  the writes, and only then delete the old data[^xu].
- **Reverse the flow at cutover.** When writes move, copy from new back to old,
  as Stripe did by writing the new table first and archiving into the old
  one[^xu]. Old code that still reads keeps working, and routing back stays
  possible. Do this through the new owner's
  [outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
  or log, for the same dual-write reason.
- **Cut over writes in one motion.** Stop writes to the old owner, let the copy
  drain, then open writes on the new one. A canary share of _writes_ means two
  owners unless each record belongs wholly to one side, for example by customer.

The mechanics of changing a live schema and its store are their own question:
[how do you migrate a live database without downtime?](../../system-design/interview-problems/zero-downtime-migration.md)

### Finishing

A slice is done when you **delete** the old code path, not when traffic reaches
100%. Delete the route's old branch, the old code, the reverse copy, the old
tables, and any translation that only served them. When the last capability has
moved and nothing depends on the old system, switch it off. Then remove the
facade, or keep it deliberately as an adapter for old clients[^azure-sf].

This scaffolding (facade, copies, translators) is _transitional architecture_.
It is software that you build to throw away, and you pay for it because it buys
safety and early value[^transitional]. A migration that stops at 80% keeps both
systems and the scaffolding, with all their running costs, and has
decommissioned nothing. Before you delete, leave the old path deployed but
unused long enough to see the rare jobs, such as month-end runs. Watch that it
really receives nothing.

## Trade-offs

| Approach                                                               | Risk arrives            | Way back                   | Costs                            | Fits                                                     |
| ---------------------------------------------------------------------- | ----------------------- | -------------------------- | -------------------------------- | -------------------------------------------------------- |
| Big-bang rewrite                                                       | All at cutover          | Hard once new data exists  | No coexistence work              | Small systems that can be specified and replaced at once |
| Strangler fig                                                          | One slice at a time     | Route back, until deletion | Facade, data copies, two systems | Large live systems with seams at the edge                |
| Branch by abstraction                                                  | One call site at a time | Flag, until deletion       | An interface and two versions    | Components inside one code base                          |
| [Refactor in place](../code-design/refactoring.md#rewrite-or-refactor) | With each release       | Roll back the release      | Little new infrastructure        | A design that is sound enough to improve                 |

## Failure modes

- **The migration stalls.** The easy slices move, the hard core stays, and both
  run for years. Order the plan so that you reach the core while the program
  still has support, and count deletions, not deployments.
- **Shared database.** The new service reads and writes the old tables. Neither
  schema can change, and there is no real boundary. See
  [database per service](./microservices.md#database-per-service).
- **Rollback that would lose data.** Routing back to the old system after the
  new one took writes, with no reverse copy, hides those writes. An order placed
  at 14:00 is missing from the customer's history after a rollback at 14:20. The
  route changes in seconds, but the data does not.
- **Stale reads after a write.** A user writes to the old owner and reads from
  the lagging copy. Monitor the lag, and route reads that must see the write to
  the owner.

## Worked example

**The situation.** An online shop runs as one monolith that takes 200 requests
per second: catalog search 50%, order history 25%, invoices 15%, checkout 10%.
The team wants out, without a freeze on features and without a night when
everything changes. These are the givens of the exercise, not a real system.

**Step 1 — Put in the facade and change nothing.** Everything still goes to the
monolith. Compare latency and errors with before.

**Step 2 — Pick the first slice.** Choose order history. It has its own URL
paths, it is read-only, it is slow today, and you notice a wrong page without
losing money. Checkout is the most valuable and the worst place to learn.

**Step 3 — Copy its data.** The monolith keeps owning the orders table. CDC
fills the new service's copy, and an anti-corruption layer turns the old status
codes into the new model on the way in.

**Step 4 — Run in parallel.** History gets 200 × 25% = 50 requests per second.
Comparing all of them for a day gives 50 × 86,400 = 4.32 million comparisons of
real pages. Users still see only the monolith's answer.

**Step 5 — Shift traffic.** Send 5% of history to the new service. A total fault
in it now hits 25% × 5% = 1.25% of all requests. At 50% that becomes 12.5%, and
at 100% it is 25%. To undo at any stage takes one routing change, because the
monolith still owns the data.

```figure
name: strangler-slices
alt:
  Four capabilities with their share of traffic. You can route each to the old
  system, compare it in parallel, or send part of it to the new one. An injected
  mismatch shows how many requests get wrong answers. Rollback removes them
  until you delete the old code.
guide:
  - "**Each row** is one capability and its share of all requests. The outlined
    row is the one the controls act on."
  - "**Solid cells** are requests the old system answers. **Outlined cells** are
    answered by the new one."
  - "**Hatched cells** are wrong answers reaching users: new code with a
    mismatch, carrying live traffic."
  - "**Route** moves a capability: in a parallel run the new code is called but
    the old answer is returned."
  - "Try this: inject a mismatch at parallel run, then raise the route to 5%,
    50%, and 100% and read the share of wrong answers. Roll back. Then delete a
    slice's old code and inject the mismatch again."
```

_Figure: The damage of a bad slice is its traffic share times the share routed
to it. Rollback works only while the old path exists._

Inject the mismatch while order history is in its parallel run, and no user sees
it. At 5% it reaches the 1.25% from the sum above. Catalog search at 5% would
reach 50% × 5% = 2.5%, so a busy slice deserves a smaller first step. Then take
order history to 100%, delete its old code, and inject the mismatch again. The
roll back button no longer works, and 25% of all requests stay wrong until a fix
ships.

**Step 6 — Finish the slice.** After the new service has held 100% through the
monthly reporting run, delete the history pages from the monolith. The orders
table stays, because checkout still writes it.

**Step 7 — Plan the harder slices.** Invoices send email, so the parallel run
compares the rendered document and recipient and sends nothing from the new
side. Tax calculation sits inside checkout with no URL of its own, so it moves
by branch by abstraction. When checkout moves, so does ownership of orders. The
new service takes the writes and copies them back, until the monolith has no
readers left.

**What this did not solve.** Nothing here makes anyone fund the last slice, so
put the monolith's shutdown in the goal and review its date.

**The result.** Capabilities move one at a time behind one address. The first
live fault can reach at most 1.25% of requests, and every step before a deletion
has a way back.

## In an interview

**Bring it up when** the question is how to replace or decompose a system that
serves users, as in
[how would you split a monolith?](../../system-design/interview-problems/split-a-monolith.md)

**Say it in one breath:** "I would not rewrite it in one go. I would put a
routing layer in front and move one capability at a time with an anti-corruption
layer at the boundary. I would verify reads by running both, move each table's
ownership once, and delete the old path before starting the next."

**Expect these follow-ups:**

- Which slice goes first, and why that one?
- Both systems need the same data. Who owns it, and how does the other see it?
- How do you roll back after the new system has accepted writes?

## Self-check

<details>
<summary>What cannot be run in parallel, and why?</summary>

Anything with a side effect, such as charging a card or sending an email.
Discarding the new answer does not undo what producing it did. Compare what the
new code decided and stub what it would do.

</details>

<details>
<summary>Why must the facade stay thin?</summary>

It is on every request's path, so it can fail or slow everything. Logic that you
put there is also a third system that you have to migrate or keep. Give it
routing rules only.

</details>

<details>
<summary>After the write cutover, what makes rollback impossible?</summary>

Writes that only the new store has: no reverse copy, a copy that has fallen
behind, or old code already deleted. Changing the route then hides those writes
until they are migrated back by hand.

</details>

<details>
<summary>All traffic goes to the new system. Is the migration finished?</summary>

No. It is finished when the old code, data, and copies are deleted.

</details>

## Related

- [Change Data Capture](../../system-design/data-and-storage/change-data-capture.md)
  — keeps the other side's copy in step without touching the old code.
- [Domain-Driven Design](./domain-driven-design.md) — finds the boundaries that
  make good slices and names the relationships between them.
- [Modular Monolith](./modular-monolith.md) — a target that needs no network
  between the new modules.
- [How Do You Migrate a Live Database Without Downtime?](../../system-design/interview-problems/zero-downtime-migration.md)
  — the data move in full.

## Sources

[^fowler-sf]:
    Martin Fowler. "Strangler Fig." martinfowler.com, 2024.
    <https://martinfowler.com/bliki/StranglerFigApplication.html>

[^fowler-bba]:
    Martin Fowler. "Branch By Abstraction." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/BranchByAbstraction.html>

[^hammant]:
    Paul Hammant and contributors. "Branch by Abstraction." Trunk Based
    Development. <https://trunkbaseddevelopment.com/branch-by-abstraction/>

[^treadmill]:
    Ian Cartwright, Rob Horn, James Lewis. "Patterns of Legacy Displacement."
    martinfowler.com, 2024.
    <https://martinfowler.com/articles/patterns-legacy-displacement/>

[^transitional]:
    Ian Cartwright, Rob Horn, James Lewis. "Transitional Architecture."
    martinfowler.com, 2022.
    <https://martinfowler.com/articles/patterns-legacy-displacement/transitional-architecture.html>

[^azure-sf]:
    Microsoft. "Strangler Fig pattern." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig>

[^azure-acl]:
    Microsoft. "Anti-Corruption Layer pattern." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer>

[^aws-sf]:
    Amazon Web Services. "Strangler fig pattern." AWS Prescriptive Guidance,
    Cloud design patterns.
    <https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/strangler-fig.html>

[^evans]:
    Eric Evans. "Domain-Driven Design Reference: Definitions and Pattern
    Summaries." Domain Language, 2015.
    <https://www.domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf>

[^scientist]:
    GitHub. "Scientist." README, github/scientist.
    <https://github.com/github/scientist>

[^marti]:
    Vicent Martí. "Move Fast and Fix Things." The GitHub Blog, 2015.
    <https://blog.github.com/engineering/engineering-principles/move-fast/>

[^xu]:
    Jacqueline Xu. "Online migrations at scale." Stripe Blog, 2017.
    <https://stripe.com/blog/online-migrations>
