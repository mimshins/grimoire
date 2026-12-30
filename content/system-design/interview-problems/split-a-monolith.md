---
title: "How Would You Split a Monolith?"
summary:
  First name the pain. Then choose between boundaries inside one deployable,
  extracting services one at a time, and a rewrite with a single switch.
type: problem
status: reviewed
tags: [distributed-systems, deployment, databases]
last-verified: 2026-12-30
requires:
  - ../../software-engineering/architecture/modular-monolith.md
  - ../../software-engineering/architecture/strangler-fig.md
---

# How Would You Split a Monolith?

## TL;DR

- Do not split yet. **Name the pain first**, because you can fix tangled code
  and slow releases inside one application.
- Here one team must release on its own. So cut a module boundary, then
  **extract that one module as a service**, with a way back at every step.
- A rewrite with one switch is defensible only for a small system on a dead
  platform whose features you can freeze.

## The problem

"Our monolith is slowing the company down. How would you split it?"

A _monolith_ is an application that you release and run as one unit. A _service_
is a part that you deploy on its own, and other parts reach it over the network.
Inside one process a call cannot get lost, and one database transaction keeps
related data correct. Services let teams release without each other, but you
give up both guarantees. So they pay off only where that independence is what
you are missing.

## Requirements

**The system,** as givens of the exercise, not a real company:

- An online shop: one application and one
  [PostgreSQL](../core-technologies/postgresql.md) database of about 120 tables.
  A _load balancer_ spreads requests over identical copies of the application.
- Six teams, 45 engineers.
- One release a week holds everyone's changes. A change takes a median of 6 days
  from commit to production. One release in five needs a rollback or an urgent
  fix.
- One area is hot: **promotions** (campaigns and coupon codes). Its team of
  seven wants to ship daily, and 30% of all commits land there.
- Checkout reads the promotion tables and marks a coupon as used in the same
  transaction that creates the order.
- Nobody here ever ran more than one service in production.

**It must** keep a coupon limited to 100 uses at 100, charge the price shown,
and keep shipping features.

**How well:**

- A promotions change reaches production within a day.
- A bad promotions change does not force other teams to roll back.
- The shop may refuse coupon codes for under a minute, once, and once more if it
  rolls back.
- You can undo every step until you delete the old code.

**Out of scope:** choosing a cloud or a language.

**Assumptions:**

- _A campaign edit may take seconds to reach checkout,_ because staff set up
  campaigns ahead of time.
- _If promotions is unreachable, selling at list price with a clear notice beats
  not selling._ The shop asks a cart with a code to retry. The business must
  confirm this. Never charge a price other than the one shown.

### First: should it be split at all?

| Pain                                  | Cheapest cure                  | Services?          |
| ------------------------------------- | ------------------------------ | ------------------ |
| A change in one place breaks another  | Enforced module boundaries     | No                 |
| Releases are rare, big and risky      | Faster pipeline, smaller steps | No                 |
| One part needs far more machines      | More copies, caches, replicas  | Rarely             |
| Teams cannot release without others   | Separate deployables           | Often              |
| One part's crash or data must be held | Its own process and data store | Yes, for that part |

This shop has the second and fourth pains, and load is not one of them. DORA, a
research program on software delivery, describes the goal for any technology:
teams that deploy on demand, independently of other services[^dora-loose].

## Estimates

One number decides something: the risk that **releasing everything together**
adds. Assume each team's weekly changes are bad with the same probability p,
independently. That is rough, but it shows the effect. One release in five
fails, so 1 − (1 − p)⁶ = 0.2, which gives 1 − p = 0.8^(1/6) and p ≈ 3.7%.

Over a year of 52 weekly releases, about 10 fail, and promotions breaks about 2
of them. The others are somebody else's mistake, but if the release is rolled
back, the promotions changes go too.

_Decides:_ a team that releases alone fails about 3.7% of the time, not 20%, and
undoes only its own work. You can get much of this without a split.

## Three solutions

The request to follow in each is a **checkout with a coupon**. The customer
presses "Buy" with code `SPRING` and expects one order at the shown price and
one use of the coupon.

### Solution 1 — Keep one deployable and make it modular

A _module_ is a part of the code that has a small public interface and keeps
everything else private. The application stays one unit, and the build enforces
the
[modular monolith](../../software-engineering/architecture/modular-monolith.md)
rules:

- Each module owns its tables, in its own database _schema_ (a named group of
  tables).
- Other code calls only the module's interface. A build check rejects imports of
  its internals and SQL that names its schema.
- An automated pipeline deploys each merged change instead of waiting for the
  weekly release. Unfinished work stays hidden behind a
  [feature flag](../../software-engineering/delivery/feature-flags.md), a switch
  that the code reads at run time. A new version first takes a small share of
  traffic (a
  [canary release](../operations/deployment-strategies.md#canary-releases)).

**Checkout:**

- The load balancer sends the request to any copy.
- The Orders module asks Promotions, by a function call, for the price with
  `SPRING`.
- Orders opens one [transaction](../core-concepts/transactions.md), a group of
  writes that all happen or none do.
- Promotions adds one to the coupon's use count only if the count is below the
  limit, and Orders inserts the order.
- Both writes commit, and the customer sees the confirmation.

```mermaid
flowchart TD
    accTitle: One deployable with enforced modules
    accDescr: A load balancer sends requests to one application in which Orders calls Promotions through its interface, and each module writes its own schema.
    L[Load balancer] --> O
    subgraph A[One application]
        O[Orders module] -->|interface| P[Promotions module]
    end
    O --> OS[(orders schema)]
    P --> PS[(promotions schema)]
```

_Figure: The boundary is in the code and the schema, and one transaction still
covers both._

- **Good at:** no new machines, correct data for free, and boundaries that are
  cheap to move while you learn.
- **Costs:** time to untangle the code. You still have one build, one pipeline
  and one process.
- **Breaks when:** teams queue for the pipeline again, or one module's memory
  leak takes all modules down.

### Solution 2 — Extract one service at a time

A [strangler fig](../../software-engineering/architecture/strangler-fig.md)
migration puts a router in front of the old system. You build one capability
outside the old system, send that capability's requests to the new code, and
repeat. The router is a server that forwards each request by its path.

**Which part first?** Pick one that hurts, that you can cut off cleanly, and
that you can undo.

| Candidate  | Changes often | Tied to other data      | Worst failure         | Verdict       |
| ---------- | ------------- | ----------------------- | --------------------- | ------------- |
| Email      | No            | Barely                  | A late email          | Cures nothing |
| Checkout   | Somewhat      | Orders, stock, payments | Lost or wrong money   | Too central   |
| Promotions | Yes           | Three tables, join, txn | A discount is refused | **First**     |

Zhamak Dehghani advises you to decouple what matters and changes often, together
with its data. She also advises moving a capability before its callers, as
promotions goes before buying[^dehghani]. Teams new to services should first
warm up on a small one, which rehearses the pipeline and monitoring[^dehghani].
Here that is email, and it also rehearses
[on-call](../../software-engineering/working-in-a-team/incident-response.md#being-on-call).
The steps below follow promotions, the first part that cures the pain. Fowler
sets a minimum before you run services at all. It is quick server provisioning
(setting up a new machine), monitoring, and deployment within a couple of
hours[^prereq].

**1. Boundary.** The new _Promotions service_ takes the discount rules and the
`campaigns`, `coupons` and `redemptions` tables. Orders, carts and catalog stay.
This is a
[bounded context](../../software-engineering/architecture/domain-driven-design.md#bounded-contexts),
an area in which words such as "discount" have one meaning.

**2. Code seam, still in one application.** A
[_seam_](../../software-engineering/code-design/refactoring.md#code-without-tests)
here is one place where you can swap the code behind a call. Callers use one
interface: `quote` (what would this cart cost?), `reserve`, `confirm` and
`release`. Behind it sit the local code and a client for the service, and a flag
chooses between them. This is
[branch by abstraction](../../software-engineering/architecture/strangler-fig.md#branch-by-abstraction).
You need it because a call inside a process never passes a router. The router
moves only outside traffic, such as campaign admin pages.

**3. Replace the join.** A _join_ is one query that reads matching rows from two
tables. Order history joins orders to `campaigns` to get the campaign's name,
and you cannot join across two databases. So copy the name and discount onto the
order when the shop places it. Also _backfill_ old orders, which means filling
in those values for rows that already exist. An order should record the discount
it got anyway. The admin screen fetches names in one batched call. For reports,
copy both databases into one reporting database and join there.

**4. Replace the transaction** with a
[saga](../concurrency-and-transactions/saga.md), a chain of local transactions
with a way to undo each. You need one because a single transaction cannot cover
two databases. Do it **before you move data**, on the local code, where a
mistake is one flag flip from repair.

```mermaid
sequenceDiagram
    accTitle: Checkout with a coupon after the extraction
    accDescr: The monolith reserves the coupon in Promotions, saves the order with an outbox row, then confirms the reservation.
    participant M as Monolith
    participant P as Promotions
    participant D as Orders DB
    M->>P: reserve for order 71
    P-->>M: reserved, 10 off
    M->>D: order 71 and outbox row
    M-)P: confirm order 71
```

_Figure: The coupon is held before the order exists and confirmed only after._

1. `reserve(SPRING, order 71)` counts one use as pending and returns the
   discount. The order ID is the
   [idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys),
   a label that marks a repeat. So a retry after a timeout reserves nothing
   twice.
2. The monolith saves the order and a row that says "confirm order 71" in one
   transaction. This row is a
   [transactional outbox](../concurrency-and-transactions/transactional-outbox.md),
   and a separate process delivers it until delivery succeeds. If the save
   fails, the monolith calls `release`.
3. If neither message arrives, Promotions asks after 15 minutes whether order 71
   exists, then confirms or releases. If the hold simply expired, you could give
   away a use that a real order holds. Requests time out within seconds, so no
   order is still half-made by then.

If the monolith dies after saving, the outbox row is already on disk, so the
confirm goes out later. If it dies right after "reserved, 10 off", one use of
`SPRING` is pending and there is no order 71. Step 3 gives the use back after 15
minutes. Until then the coupon looks more used than it is, which the single
transaction never allowed. It still never goes past 100.

**5. Move the data.** The tables have one owner at every moment.

| Phase          | Writes go to | Quotes come from      | Undo                    |
| -------------- | ------------ | --------------------- | ----------------------- |
| a. Copy        | Monolith     | Monolith              | Drop the copy           |
| b. Compare     | Monolith     | Monolith, both run    | Turn comparison off     |
| c. Move reads  | Monolith     | Service, share rising | Flip the flag           |
| d. Move writes | Service      | Service               | Switch back, same steps |
| e. Delete old  | Service      | Service               | A new migration         |

- **Copy.** PostgreSQL's _logical replication_ copies the tables, then streams
  later changes in order from the database's log[^pg-repl]. So the application
  does not write twice. Create the new tables first, because replication does
  not carry schema changes[^pg-limits].
- **Compare** old and new quotes on real carts, returning the old one: a
  [parallel run](../../software-engineering/architecture/strangler-fig.md#parallel-run).
  Quoting changes nothing, so it can run twice. Reserving cannot.
- **Move writes.** Do these in order. During these seconds coupon codes get "try
  again".
  - Revoke the monolith's permission to write the three tables.
  - Wait for open transactions to finish and for the copy to catch up.
  - Set the new _sequences_ (counters that number new rows) past the old ones.
    Replication does not carry their later values[^pg-limits], so new rows would
    collide.
  - Stop the copy and start one the other way that sends only new
    changes[^pg-sub].
  - Flip the flag.

Rolling back is the same steps in reverse. It works only because the old tables
received every change since the switch.

- **Good at:** the hot team deploys alone, and risk arrives in small reversible
  steps. You also learn the cost on one service before you pay it again.
- **Costs:** a saga instead of a transaction, and months of temporary code. A
  checkout now needs both Promotions and the monolith. If each is up 99.9% of
  the time, the checkout is up about 99.8%
  ([call chains](../../software-engineering/architecture/microservices.md#the-cost-of-a-synchronous-call-chain)).
  So you add a short [timeout](../reliability/timeouts-and-retries.md), the
  list-price fallback, and a
  [circuit breaker](../reliability/circuit-breaker.md) that stops calling a
  failing service.
- **Breaks when:** the boundary is wrong, so features change both sides and you
  release them together (a
  [distributed monolith](../../software-engineering/architecture/microservices.md#the-distributed-monolith)).
  It also breaks when the work stalls halfway and both copies stay for years.

### Solution 3 — Rewrite as services and switch once

Build new services beside the old system, then move everyone in one night. Joel
Spolsky called a from-scratch rewrite the worst strategic mistake. His reasons
are that old code holds years of bug fixes, and that meanwhile you cannot ship
changes to what users have[^spolsky].

It is still right when **all** of these hold:

- The system is **small** enough to list and test every behavior.
- The platform is **dead**: it gets no security fixes, or nobody can run it. So
  you would throw away any seams you built inside it.
- Someone with authority can **freeze** features for the whole rewrite.
- A **short outage** is acceptable, and you can rehearse the data move.

**The switch:**

- Write tests that record what the old system does, and build until they pass.
- Rehearse the data migration on a copy of production.
- On the night, stop writes, migrate, check totals and repoint the load
  balancer.

The next coupon checkout runs Solution 2's saga under real load for the first
time. Going back is easy **only until the first new order**, because the old
database does not have it. If order 72 arrives at 03:00 and a pricing bug shows
at 03:20, repointing the load balancer leaves order 72 behind. Someone has to
copy it back by hand, or fix the bug while customers wait.

- **Good at:** no coexistence code, the fastest way off a dead platform.
- **Costs:** no value until the end, and a freeze.
- **Breaks when:** you did not fully know the old behavior, or the freeze does
  not hold. This shop meets none of the conditions.

## Comparison

| Requirement              | 1. Modular monolith   | 2. One service         | 3. Rewrite           |
| ------------------------ | --------------------- | ---------------------- | -------------------- |
| Promotions ships daily   | If pipeline is fast   | Yes                    | After the switch     |
| Bad change hits others   | Shares the deployment | Mostly contained       | Contained after      |
| Features continue        | Yes                   | Yes                    | No                   |
| Coupon and order correct | One transaction       | Saga, tested first     | Saga, new that night |
| Way back                 | Revert a change       | Flag, until deletion   | Until first write    |
| New things to operate    | None                  | Router, service, store | Everything at once   |

## Recommendation

**Do Solution 1 first, then Solution 2 for promotions only.** The requirement
that decides it is that one team must release alone, and its failures must not
become everyone's. Solution 1 gets much of the way cheaply and is also the first
step of Solution 2, so you waste nothing. If the shared pipeline still holds the
team back, extract the service, and stop there. Email is at most the rehearsal
for it.

**Measure whether it helped.** DORA defines
[five delivery measures](../../software-engineering/delivery/continuous-integration.md#what-the-evidence-says),
best read per application or service[^dora-metrics]. Record them before changing
anything.

| Measure                                                       | Today   | Target for promotions |
| ------------------------------------------------------------- | ------- | --------------------- |
| Change lead time: commit to running in production             | 6 days  | Under 1 day           |
| Deployment frequency                                          | Weekly  | Daily or more         |
| Change fail rate: deployments needing immediate intervention  | 20%     | Lower                 |
| Failed deployment recovery time                               | Unknown | Lower                 |
| Deployment rework rate: unplanned deployments after incidents | Unknown | Lower                 |

If you turn these measures into goals, you invite people to game
them[^dora-metrics]. Also watch checkout errors and **how often one feature
needs both deployables**. If that is common, merge the service back. Segment, a
company that forwards events to partners, ran that part as more than 140
services. Three engineers were spending most of their time keeping them running,
so it merged them into one[^segment].

**Choose differently when:**

- **Only tangled code and release pace hurt:** stop at Solution 1.
- **A part must be isolated,** such as card data: extract it first.
- **Small system, unsupported platform, agreed freeze:** Solution 3.

## In an interview

**Open with:** What hurts today? How often do you deploy? Does any part need its
own scaling or isolation? Can features pause?

**Say it in one breath:** "I'd enforce module boundaries and deploy more often.
If a team still cannot ship alone, I'd extract its module, replace the
transaction with a saga, move its tables, and check DORA metrics."

**Expect these follow-ups:**

- _Why not move the code but share the database?_ A change to a table then needs
  a release of both sides. That is the problem you set out to remove, so give
  each service its own database
  ([database per service](../../software-engineering/architecture/microservices.md#database-per-service)).

## Self-check

<details>
<summary>The service has taken writes for two days and has a bug. Can you go back?</summary>

Yes, while the reverse copy runs and the old code exists. Let that copy drain,
so the old tables have every change, and then switch.

</details>

<details>
<summary>Checkout must apply discounts even while promotions is down. What changes?</summary>

A live call to another service cannot meet that. Keep promotions inside the
application, or give checkout a copy of the rules. A coupon limit still needs
one owner that checkout can reach.

</details>

<details>
<summary>Why do you replace the transaction with a saga before you move the data?</summary>

At that stage the saga still runs on the local code, so a mistake is one flag
flip from repair.

</details>

<details>
<summary>Why does this shop not choose the rewrite?</summary>

A rewrite is right only when the system is small, the platform is dead, features
can be frozen, and a short outage is acceptable. This shop meets none of these
conditions, and it must keep shipping features.

</details>

## Sources

[^dora-loose]:
    DORA. "Loosely coupled teams." dora.dev capability catalog.
    <https://dora.dev/capabilities/loosely-coupled-teams/>

[^dora-metrics]:
    Harvey, Nathen. "DORA's software delivery performance metrics." dora.dev,
    updated 2026. <https://dora.dev/guides/dora-metrics/>

[^dehghani]:
    Dehghani, Zhamak. "How to break a Monolith into Microservices."
    martinfowler.com, 2018.
    <https://martinfowler.com/articles/break-monolith-into-microservices.html>

[^prereq]:
    Fowler, Martin. "Microservice Prerequisites." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/MicroservicePrerequisites.html>

[^spolsky]:
    Spolsky, Joel. "Things You Should Never Do, Part I." Joel on Software, 2000.
    <https://www.joelonsoftware.com/2000/04/06/things-you-should-never-do-part-i/>

[^segment]:
    Noonan, Alexandra. "Goodbye Microservices: From 100s of problem children to
    1 superstar." Twilio Segment, 2018.
    <https://www.twilio.com/en-us/blog/developers/best-practices/goodbye-microservices>

[^pg-repl]:
    PostgreSQL Global Development Group. "Logical Replication." PostgreSQL
    documentation.
    <https://www.postgresql.org/docs/current/logical-replication.html>

[^pg-limits]:
    PostgreSQL Global Development Group. "Logical Replication: Restrictions."
    PostgreSQL documentation.
    <https://www.postgresql.org/docs/current/logical-replication-restrictions.html>

[^pg-sub]:
    PostgreSQL Global Development Group. "CREATE SUBSCRIPTION." PostgreSQL
    documentation.
    <https://www.postgresql.org/docs/current/sql-createsubscription.html>
