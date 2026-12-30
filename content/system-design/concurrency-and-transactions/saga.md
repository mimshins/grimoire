---
title: Saga Pattern
summary:
  One business operation run across services as a chain of local transactions.
  Each has a compensating action that undoes it if a later step fails.
type: concept
status: reviewed
tags: [transactions, distributed-systems, messaging, consistency]
last-verified: 2026-12-30
aliases: [saga, sagas]
terms:
  Compensating transaction: "#compensation-is-not-rollback"
  Pivot transaction: "#the-pivot-step"
  Orchestration: "#orchestration-and-choreography"
  Choreography: "#orchestration-and-choreography"
  Semantic lock: "#countermeasures"
  Durable execution: "#saving-and-resuming-a-saga"
requires:
  - ../core-concepts/transactions.md
  - ../core-concepts/message-queues.md
---

# Saga Pattern

## TL;DR

- A saga runs one operation as a sequence of local transactions, one per
  service. Each step has a _compensating transaction_. When a step fails, the
  compensations for the steps already done run in reverse order.
- Compensation is a new action, not a rollback: a refund, a release, a second
  email. Other requests may already have seen what it undoes.
- A **pivot** step splits the saga. A failure before it is undone. After it, the
  saga retries each step until the step succeeds.
- Sagas are not isolated. Others see half-finished state, so the design adds
  countermeasures such as a `PENDING` status and commutative updates.
- Every step must be idempotent and progress must be durable, because brokers
  redeliver messages and coordinators crash. Reach for a saga when one operation
  spans services that own their data and a distributed transaction is not an
  option.

## Why it matters

A checkout touches four services: Orders, Inventory, Payment, and Delivery. Each
owns its database, but a [transaction](../core-concepts/transactions.md) covers
only one database. Suppose you run the four writes in a row with no plan for
failure. A crash between them then leaves stock reserved for a declined card, or
a card charged for an order that will never ship.

[Two-phase commit](./distributed-transactions.md#two-phase-commit) could make
the writes atomic. However, every participant must speak the protocol and hold
its locks until a coordinator decides, and a payment provider's public API will
not. Garcia-Molina and Salem met a version of this problem in one database
in 1987. Their _long-lived transactions_ held resources for hours and delayed
the short transactions that needed the same data. So they cut such a transaction
into ordinary transactions that may interleave with others. They guaranteed that
either all of them complete or compensating transactions amend the partial
run[^sagas]. The same idea now coordinates services[^richardson].

## How it works

### Steps and compensations

A saga is a sequence of transactions _T₁ … Tₙ_ with compensating transactions
_C₁ … Cₙ₋₁_. Either _T₁ … Tₙ_ runs, or _T₁ … Tⱼ_ runs followed by _Cⱼ … C₁_
[^sagas]. The step that fails needs no compensation, because its local
transaction aborts and rolls back the ordinary way. The saga then compensates
the committed steps before it, newest first[^sagas].

```figure
name: order-saga
alt:
  A five-step order saga with a row of compensations beneath. Stepping through
  it shows which steps ran and each mode's messages. A failure before the pivot
  runs the compensations in reverse, and a failure after it is retried.
guide:
  - "**Forward steps** run left to right along the top (top down on a phone).
    The label beside each says whether it can be undone, is the pivot, or is
    retried."
  - "**Compensations** sit under or beside their step and run in reverse. From
    the pivot on, the cells say why none is needed."
  - "**A filled square** marks a committed step (phosphor) or a compensation
    that ran (amber). **A thick red border** marks a step that failed or timed
    out. The outlined cell is the one the last action touched."
  - "**The log** lists each action's messages: a command and a reply in
    orchestration, one event in choreography."
  - "Fail at **card**, then at **delivery**. The first undoes two steps right
    to left, and the second resends the step and never refunds. Switch the mode
    to compare message counts."
```

_Figure: A failure before the pivot commits unwinds the saga, newest step first.
After a failure past the pivot, the saga retries until it completes._

The figure opens with the card set to fail. Orders and Inventory have committed
when Payment declines, so the saga releases the stock and then rejects the
order. Now fail at delivery. The card is already charged, so the saga sends
`BookDelivery` again, and the order ends confirmed.

### Compensation is not rollback

A compensating transaction undoes a step _from a semantic point of view_. It
does not necessarily return the database to its earlier state[^sagas]. The
paper's example is an airline seat. To cancel the reservation, the compensation
subtracts one. It does not write back the old seat count, because other
transactions may have changed the count in between. Nobody tells those who read
the reservation that it was undone[^sagas].

With 7 seats reserved, one saga makes it 8 and a second one makes it 9. The
first then fails. Writing back 7 would erase the second customer's seat, and
subtracting one gives the correct 8.

So compensation is business logic, and the customer can often see it. It may be
a refund on their statement, or a cancellation under business rules that may not
refund in full[^azure-comp]. It may also be a second email that apologizes for
the first. A system that acts on partial knowledge is guessing, and must
sometimes apologize[^quicksand].

### The pivot step

Steps come in three kinds[^azure-saga]:

- **Compensable** steps can be undone by a later transaction.
- The **pivot** is the point of no return. Once it commits, the saga compensates
  nothing, and every later step must complete.
- **Retryable** steps follow the pivot. They are idempotent, so the saga can
  repeat them through temporary failures until it reaches its final state.

In the order saga, charging the card is the pivot. Once the customer pays, the
business would rather keep retrying the delivery booking than refund. That
choice orders the steps. The checks most likely to fail (stock, credit, fraud)
go before the pivot, where failing is cheap. Updates that others will read go
after it, so nobody reads a change that may still be undone[^azure-saga]. The
paper calls this path _forward recovery_: you run the missing transactions
instead of compensating the finished ones[^sagas].

### Orchestration and choreography

In _choreography_ there is no controller: each local transaction publishes an
event that triggers the next service's transaction. In _orchestration_, an
orchestrator tells each participant what to do, stores the saga's state, and
runs the compensations when a step fails[^azure-saga].

|                   | Orchestration                                          | Choreography                                              |
| ----------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| The flow lives in | One orchestrator                                       | Every service's event handlers                            |
| Adding a step     | Change the orchestrator                                | Hard to track which service reacts to what[^azure-saga]   |
| Cycles            | Avoided: the orchestrator drives the flow[^azure-saga] | A risk: services consume each other's events[^azure-saga] |
| Point of failure  | The orchestrator[^azure-saga]                          | None central[^azure-saga]                                 |
| Messages, above   | 10 with no failure: a command and a reply per step     | 5 with no failure: one event per step                     |

Choreography suits a simple saga across a few services. Orchestration suits a
complex one, or one that keeps gaining steps[^azure-saga]. Either way, each
service must update its database and publish its message as one act. That is the
job of the [transactional outbox](./transactional-outbox.md)[^richardson].
Beyond sagas, see
[when to make the workflow explicit](../../software-engineering/architecture/event-driven-architecture.md#when-to-make-the-workflow-explicit).

### Idempotent steps

Brokers deliver
[at least once](../core-concepts/message-queues.md#delivery-guarantees), and a
restarted orchestrator resends its current command. So every step and every
compensation will sometimes run twice. The receiver remembers which messages it
processed and answers a repeat from that memory[^helland]. Each step,
compensation included, is an idempotent command[^azure-comp]. A key built from
the saga's id and the step's name works like an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).

A compensation must also be safe when its forward step never happened, because a
step that timed out may have failed before doing anything. For example, "release
reservation r-17" succeeds quietly when there is no r-17.

### Isolation

A saga gives up the "I" of
[ACID](../core-concepts/transactions.md#acid-letter-by-letter), so other
transactions see the effects of a partial saga[^sagas]. That reopens the
[anomalies](../core-concepts/transactions.md#anomalies) that isolation
prevents[^azure-saga]:

- a _dirty read_ of a change that will be compensated,
- a _lost update_ when one saga overwrites another's change,
- a _fuzzy read_ when two steps of one saga read different values.

Omar wants the last lamp, but another customer's saga has just reserved it. He
reads "sold out" and leaves. A minute later that customer's card is declined,
and the saga releases the lamp. This dirty read cost the shop a sale.

### Countermeasures

The application rebuilds isolation itself, one hazard at a time[^azure-saga]:

- **Semantic lock.** The first step flags the record as in progress. For
  example, it creates an order as `PENDING`, and the saga later approves or
  rejects it[^richardson]. Other requests see the flag and refuse, wait, or show
  it.
- **Commutative updates.** Use "Subtract 1" and "add 1" instead of "set to 7".
  Then the steps and compensations of different sagas apply in any order. See
  [commutative operations](./atomic-operations.md#atomic-idempotent-commutative).
- **Re-read values.** Check that the data did not change before you update it,
  and restart the saga if it did. This is
  [compare-and-set](./atomic-operations.md#compare-and-set) at saga scale.
- **Reorder the steps**, as under [the pivot step](#the-pivot-step).

### Saving and resuming a saga

The process driving a saga will crash at some point. Garcia-Molina and Salem's
_saga execution component_ logged each saga command before acting on it. On an
abort, it read that log to find the compensations to run. After a crash, it
could compensate or restart from a save point[^sagas]. A service orchestrator
keeps a row per saga with its current step and status. It updates that row in
the same local transaction that queues the next command through the outbox. On
restart it resends the current command of every unfinished saga, which is safe
only because the steps are idempotent.

```mermaid
stateDiagram-v2
    accTitle: The states of one saga
    accDescr: A running saga either fails before the pivot commits and compensates to aborted, or passes the pivot and retries forward to completed. A compensation that keeps failing is parked for an operator.
    [*] --> Running
    Running --> Compensating: a step fails before the pivot commits
    Running --> PastPivot: the pivot commits
    PastPivot --> PastPivot: retry a step
    PastPivot --> Completed: the last step commits
    Compensating --> Aborted: every step undone
    Compensating --> NeedsOperator: a compensation keeps failing
    Completed --> [*]
    Aborted --> [*]
```

_Figure: Past the pivot there is no path back to compensating. The only way out
is forward._

_Durable execution_ engines keep this record for you. Temporal stores an Event
History for each workflow execution and, after a failure, replays it to resume
where the run left off[^temporal]. AWS Step Functions Standard workflows run for
up to a year and keep their history for up to 90 days after they finish. They
run each state once unless you configure a retry[^stepfunctions]. Both are
orchestration with the bookkeeping built in.

## Trade-offs

- **Against two-phase commit.** No participant holds locks while waiting for the
  others, so a slow or dead service leaves no rows locked elsewhere[^sagas]. The
  price is that you write compensations by hand. You also handle anomalies with
  countermeasures that need careful analysis[^richardson]. One question
  separates the two: may one service commit before the others agree? Under a
  saga it may, and others can see the half-done work.
- **Against one database.** If the steps can share a database, a local
  transaction is simpler and isolated. A saga is the cost of a service boundary,
  so draw boundaries that few operations cross.
- **Hidden costs.** Sagas get harder to debug as you add services, and they need
  [monitoring](../operations/observability.md#observability-and-monitoring) of
  every instance[^azure-saga]. The client waits too. The service can hold the
  response until the saga ends, or return an id at once. After that, the client
  polls or the service sends it an event[^richardson].

## Failure modes

- **A compensation fails.** The saga can neither abort nor complete. The paper
  offers an alternative compensation, or a person who fixes the cause and reruns
  it. Meanwhile the saga holds no locks[^sagas]. Record progress so the
  compensation resumes where it stopped, and alert with the
  details[^azure-comp].
- **A step times out with an unknown outcome.** A step may block instead of
  failing, so it needs a timeout[^azure-comp]. After the timeout, nobody knows
  whether the step ran. Before the pivot, use a compensation that tolerates a
  step that never happened. If the pivot itself times out, resend it with the
  same key until you know its outcome. The saga may already be past the point of
  no return. After the pivot, retry with the same key. To set the timeout, see
  [Timeouts and Retries](../reliability/timeouts-and-retries.md#timeouts).
- **Dirty reads.** A request acts on a reservation that a compensation is about
  to undo[^azure-saga]. A semantic lock shows the reservation as in flight.
- **Lost updates between sagas.** A compensation that writes back an old value
  erases what another saga did in between. That is why the paper's seat example
  subtracts[^sagas]. Both sagas still finish, so no stuck saga points to the
  wrong count. Use relative or conditional updates.
- **Cyclic dependencies.** In choreography, services consume each other's
  events, so two services can end up depending on each other[^azure-saga].

## In practice

- **The original setting** was one database. One of the paper's examples is
  batch work, such as computing interest on every account. It cuts that work
  into short transactions so that it does not hold resources for its whole
  run[^sagas].
- **Microservice checkouts** create the order as `PENDING` and approve or reject
  it when the saga ends. Either events or an orchestrator in the order service
  drive this[^richardson].

## Worked example

**The situation.** A car-sharing app starts 40,000 rentals a day. Each touches
four services: Rentals, Fleet, Payments, and Telematics, which reaches the car
over a mobile network. Payments declines 3% of deposit holds, and 1% of unlock
commands get no answer within 10 seconds. These are givens of the exercise, not
measurements of a real system. The goal is that nobody pays for a car they
cannot open, and nobody drives one without a rental.

**Step 1 — Write the steps and their compensations.**

| #   | Service    | Step                     | Compensation  | Kind        |
| --- | ---------- | ------------------------ | ------------- | ----------- |
| 1   | Rentals    | Create rental, `PENDING` | Cancel rental | Compensable |
| 2   | Fleet      | Reserve car              | Release car   | Compensable |
| 3   | Payments   | Place €300 deposit hold  | Void the hold | Compensable |
| 4   | Telematics | Unlock car               | —             | Pivot       |
| 5   | Rentals    | Mark `ACTIVE`, bill      | —             | Retryable   |

Unlocking is the pivot because it cannot be taken back: once the doors open, a
customer may be inside.

**Step 2 — Put the likely failure before the pivot.** The deposit hold fails
most, so it runs before the unlock. 3% of 40,000 is 1,200 declines a day. Two
compensations unwind each one (release the car, cancel the rental), which makes
2,400 compensating transactions. With the unlock first, those 1,200 customers
would stand at open cars with no deposit.

**Step 3 — Lock the car semantically.** Fleet marks the car `RESERVED` with the
rental's id, and the app shows it as taken, so nobody else claims it during the
deposit check. The release is conditional: "release car 42 if rental r-81 holds
it". So a late, redelivered release cannot free a car that a newer rental holds.

**Step 4 — Handle the unlock that never answers.** 40,000 − 1,200 = 38,800 sagas
reach the unlock each day, and 1% of them, 388, time out. The car may be open,
so compensating is wrong. The unlock is the pivot, and nobody knows yet whether
it happened. So the orchestrator resends the command with the same key until it
gets an answer, and Telematics answers the repeat from its record.

```mermaid
sequenceDiagram
    accTitle: Retrying an unlock whose outcome is unknown
    accDescr: The orchestrator sends an unlock command with a fixed key and gets no reply in time. It sends the same command again, and Telematics answers from its record that the car is already unlocked, so the saga moves on.
    participant O as Orchestrator
    participant T as Telematics
    participant C as Car 42
    O->>T: Unlock, key r-81-unlock
    T->>C: open doors
    C-->>T: opened
    Note over O: no reply within 10 s
    O->>T: Unlock, key r-81-unlock
    T-->>O: already unlocked
    O->>O: record step 4 done, then activate
```

_Figure: The repeat is safe because the key makes the unlock idempotent. So the
saga learns the outcome instead of guessing it._

**Step 5 — Choose orchestration.** The saga has five steps and three
compensations, and an operations team must see stuck rentals. All of that points
to one orchestrator with durable state. At a command and a reply per step, that
is about ten messages a rental: 400,000 a day, under five a second.

**The result.** An orchestrated five-step saga with the deposit before the
unlock unwinds 1,200 declines a day cleanly. It retries 388 silent unlocks
instead of undoing them. One problem remains. A car that stays offline after
every retry leaves the saga waiting, and only a person can decide whether the
customer is inside.

## In an interview

**Bring it up when** one user action writes to two or more services that own
their data, such as checkout, booking, or sign-up with billing. The cue is
someone asking what happens when the third write fails.

**Say it in one breath:** "I'd run it as a saga. Each service commits locally,
and an orchestrator drives the steps and stores the saga's state. If a step
before the payment fails, it runs compensations in reverse: release the stock,
cancel the order."

**Then name the cost you are accepting.** There is no isolation, so others see
pending state. You also write compensations by hand, and they must be
idempotent, like every step.

**Expect these follow-ups:**

- What if a compensation itself fails?
- A step timed out. Do you retry it or compensate it?
- Orchestration or choreography here, and why?
- Why not two-phase commit?

## Self-check

<details>
<summary>A compensation for "reserve seat" writes back the seat count it read before the reservation. What goes wrong?</summary>

Other sagas may have reserved or released seats in between, and writing the old
count erases their changes, which is a lost update. The compensation should
subtract one, which is correct whatever happened in between.

</details>

<details>
<summary>Why must a step after the pivot be retryable rather than compensable?</summary>

Because the saga is now committed to finishing. Nothing before the pivot will be
undone, so the saga must retry a failed later step until it succeeds. That is
only safe if repeating the step is harmless, which means it is idempotent.

</details>

<details>
<summary>The orchestrator crashes after a participant committed a step but before the reply was recorded. What happens on restart?</summary>

The orchestrator still sees the step as outstanding and resends the command. The
participant recognizes the key and returns the stored outcome without repeating
the work. Without idempotent steps, the crash would run the step twice.

</details>

<details>
<summary>A shopper sees an item sold out, and a minute later it is back. Which property of sagas explains it, and what would you change?</summary>

The missing property is isolation. The shopper read a reservation from a saga
that later failed and released the stock. You can show reserved stock as
reserved rather than gone, which is a semantic lock the user can see. Or you can
move the reservation after the step most likely to fail.

</details>

## Related

- [Distributed Transactions](./distributed-transactions.md) — the alternative
  that keeps atomicity and isolation by holding locks across services.
- [Transactional Outbox](./transactional-outbox.md) — publishing each step's
  message together with its database write.
- [Atomic and Commutative Operations](./atomic-operations.md) — the updates that
  let compensations interleave safely.
- [Message Queues](../core-concepts/message-queues.md) — why every step is
  delivered at least once.
- [API Design](../core-concepts/api-design.md#retries-and-idempotency-keys) —
  the idempotency keys each step needs.
- [Kafka](../core-technologies/kafka.md) — a common log for a choreographed
  saga's events.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) — the
  timeouts that bound a step and the retries that carry it past the pivot.
- [Distributed Tracing](../operations/distributed-tracing.md#async-work-and-span-links)
  — following one saga through services and queued messages.
- [Should Services Call Each Other or Publish Events?](../interview-problems/service-to-service-calls.md)
  — a checkout that decides step by step between a call, an event, and a saga.
- [Design a Payment System](../interview-problems/payment-system.md) — an order
  service that voids or captures a charge as steps of a saga.
- [How Would You Split a Monolith?](../interview-problems/split-a-monolith.md) —
  replacing one database transaction with a saga before a service takes its
  data.
- [Long-Running Agents](../../ai-engineering/agents/long-running-agents.md#surviving-a-crash)
  — saving and resuming a run whose steps a model chooses.

## Sources

[^sagas]:
    Garcia-Molina, Salem. "Sagas." SIGMOD 1987.
    <https://doi.org/10.1145/38713.38742>

[^azure-saga]:
    Microsoft. "Saga distributed transactions pattern." Azure Architecture
    Center, 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/saga>

[^azure-comp]:
    Microsoft. "Compensating Transaction pattern." Azure Architecture
    Center, 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction>

[^richardson]:
    Richardson. "Pattern: Saga." microservices.io.
    <https://microservices.io/patterns/data/saga.html>

[^helland]:
    Helland. "Life beyond Distributed Transactions: an Apostate's Opinion."
    CIDR 2007. <https://www.cidrdb.org/cidr2007/papers/cidr07p15.pdf>

[^quicksand]:
    Helland, Campbell. "Building on Quicksand." CIDR 2009.
    <https://www.cidrdb.org/cidr2009/Paper_133.pdf>

[^temporal]:
    Temporal Technologies. "What is Temporal?" Temporal documentation.
    <https://docs.temporal.io/temporal>

[^stepfunctions]:
    Amazon Web Services. "Choosing workflow type in Step Functions." AWS Step
    Functions Developer Guide.
    <https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html>
