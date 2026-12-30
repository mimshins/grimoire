---
title: "Should Services Call Each Other or Publish Events?"
summary:
  An order needs payment, stock, email, and analytics. Call each, publish an
  event, or orchestrate? Decide per step, by whether the answer to the shopper
  depends on it.
type: problem
status: reviewed
tags: [distributed-systems, messaging, availability, latency]
last-verified: 2026-12-30
requires:
  - ../core-concepts/message-queues.md
---

# Should Services Call Each Other or Publish Events?

## TL;DR

- Decide step by step. **If the answer to the shopper depends on a step, the
  order service commands it and tracks it. If not, the step reacts to an
  event.**
- So the order service tracks stock and payment, while email and analytics
  subscribe.
- The price is a message broker, an orchestrator (the component that tracks the
  steps), and a "pending" state on screen.
- Use events for everything if the shopper can wait for the result. Use direct
  calls if there are few services and you need every result.

## The problem

A shopper presses "Place order". **Payment** must take the money, **stock** must
set the goods aside, **email** must send a confirmation, and **analytics** must
record the sale. Each is a _service_: a separate program, deployed on its own,
that others reach over the network. Should the order service call each one, or
announce the order and let them act?

The difficulty is that the caller needs an answer from some steps and not from
others. Hana is buying a tent, and she wants to know now whether the bank
accepted her card. Nobody is waiting for the analytics row.

A **command** asks a named receiver to do something, such as "charge this card",
and the sender cares how it ends. An **event** states that something happened,
such as "order placed", and the sender usually expects no answer[^fowler].

## Requirements

**It must:** place an order, charge once, never sell goods that are not there,
send a confirmation email, and record the sale.

**How well** (givens of the exercise):

- 100 orders a second at peak.
- A response within 2 seconds, where "still working on it" counts.
- The shop accepts orders 99.9% of the time.
- An email or analytics outage stops no order and loses no record.
- Support can say where any order is.

**Assumptions:**

- _The shopper should normally learn at checkout whether the order went
  through_, while still there to try another card.
- _A rare order may stay "pending"._ Refusing every order whenever payment is
  slow loses sales that would have succeeded.
- _Email may be minutes late, analytics hours._
- _Cart, shipping, refunds, and card entry are out of scope._
- _The payment provider accepts an
  [idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys)_,
  a label that lets it recognize a repeated request and not charge again.
  Without one, no design here can safely retry a charge.

## Estimates

Givens: each service, including the order service with its database, is up 99.9%
of the time. Typical times are:

- 20 ms for the order service's own work
- 50 ms for stock
- 600 ms for payment, because it calls a bank
- 300 ms for email
- 50 ms for analytics

**Availability of a chain.** A _synchronous_ call is one where the caller waits
for the reply. A _critical dependency_ is one whose failure makes the service
fail. A service cannot be more available than all its critical dependencies
together[^sre].

1. One service is up 0.999 of the time.
2. If failures are independent (an assumption that makes this a planning
   figure), two are up together 0.999 × 0.999 = 99.8%.
3. The order service and all four: 0.999⁵ = 99.5%.
4. A 30-day month has 43,200 minutes. One service is down about 43 of them, and
   the chain is down about 216.

_Decides:_ four hard dependencies cause five times the downtime and miss the
target. Google's rule of thumb is that a critical dependency should be ten times
as reliable as the service that needs it[^sre].

**Compare one broker.** A _message broker_ is a server that stores messages
until receivers take them
([Message Queues](../core-concepts/message-queues.md)). Suppose it is up 99.99%.
An order service that only hands it a message is up 0.999 × 0.9999 = 99.89%,
which is about 48 minutes down a month. Solution 2 adds an _outbox_: the order
service writes the message into its own database first, and sends it later. So
the broker leaves the shopper's path, and the figure is 43 minutes.

**Latency of a chain.** The waits add up. The total is 20 + 50 + 600 + 300 +
50 = 1,020 ms. If you call all four at once, the total is about 620 ms, but all
four must still be up. Slowness adds up too. Say each of four calls is unusually
slow 1 time in 100, independently. Then 1 − 0.99⁴, about 4 orders in 100, hit at
least one.

_Decides:_ a step that can wait should not be in the shopper's path.

## Three solutions

All three first save the order, so a crash leaves a record.

### Solution 1 — Call every service and wait

The order service sends each service a request and waits for the reply. The
request can be HTTP with JSON, or
[gRPC](../core-concepts/api-design.md#three-styles-of-contract), a way to call a
function on another machine.

1. Save the order as `pending`.
2. Call stock to set the items aside. Stock comes first because releasing a
   reservation is invisible to the shopper, while undoing a charge is a refund.
3. Call payment to charge the card.
4. Call email, then analytics.
5. Mark the order `confirmed` and answer the shopper.

```mermaid
flowchart LR
    accTitle: Every step is a call the shopper waits for
    accDescr: The order service calls stock, payment, email, and analytics in turn and answers the shopper only after all four reply.
    O[Order service]
    O -->|1| S[Stock]
    O -->|2| P[Payment]
    O -->|3| E[Email]
    O -->|4| A[Analytics]
```

_Figure: The shopper waits for all four, and any one can turn the answer into an
error._

Every call needs a **timeout**, which is the longest the caller will wait, and
gRPC sets none unless you do[^grpc]. Set one time limit for the whole order and
pass what is left to each call
([deadline propagation](../reliability/timeouts-and-retries.md#deadline-propagation)).

A timeout does not say whether the work happened, so the provider may have
charged the card. Ask again with the same idempotency key, and show "we are
checking" until you know the answer. If you show an error, the shopper may place
a second order, and that can charge twice.

**Email is down for an hour.** Orders fail after the shopper's card was already
charged. Hana's tent is reserved and paid for, and she sees an error because a
message about it could not be sent. If you ignore the email error, orders work
again, but you lose up to 360,000 confirmations (100 a second for 3,600
seconds). A [circuit breaker](../reliability/circuit-breaker.md) stops calling a
service that keeps failing. It makes failures fast, but it keeps no email. To
send the email later you must store it and retry, which is a queue.

**Payment is slow,** say 10 seconds. The number of orders in progress is the
arrival rate times the duration: about 100 × 1 = 100 normally, and 100 × 10 =
1,000 now. Each order in progress holds a connection and memory. When you reach
a limit on either, the service refuses new orders.

**Following one order:** one
[trace](../operations/distributed-tracing.md#traces-and-spans), a timed record
of nested calls, shows the whole path.

- **Good at:** being obvious. The flow is in one function, and you know every
  result before you answer.
- **Costs:**
  [_temporal coupling_](../../software-engineering/code-design/coupling-and-cohesion.md#kinds-of-coupling),
  which means the caller works only while each callee is up at that moment. The
  order service also knows every receiver.
- **Breaks when:** any of the four is down or slow.

### Solution 2 — Publish "order placed" and let services react

The order service announces the fact. Each service _subscribes_ on the broker to
the events it cares about. This is **choreography**: no component directs the
others.

Saving the order and publishing are two writes, and a crash between them loses
the event. So one database transaction writes both the order and the event, and
the event goes into an **outbox** table. A separate relay process publishes it
afterwards
([Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)).

1. Save the order with an `OrderPlaced` event and answer **202 Accepted**, HTTP
   for "received, not yet processed"[^http].
2. Stock receives `OrderPlaced`, sets goods aside, publishes `StockReserved`. If
   none are left, it publishes `StockRejected`, and the order service marks the
   order `declined`.
3. Payment receives that, charges, publishes `PaymentSucceeded` or
   `PaymentDeclined`.
4. On success the order service marks the order `confirmed`, and email and
   analytics act. On a decline, stock releases the goods, the order service
   marks the order `declined`, and email says so.

```mermaid
flowchart TD
    accTitle: Services react to each other's events
    accDescr: The order service publishes OrderPlaced. Stock reacts and publishes StockReserved, payment reacts and publishes the result, which orders, email, and analytics consume. All arrows pass through the broker.
    O[Order service] -->|OrderPlaced| S[Stock]
    S -->|StockReserved| P[Payment]
    P -->|PaymentSucceeded| O
    P -->|PaymentSucceeded| E[Email]
    P -->|PaymentSucceeded| A[Analytics]
```

_Figure: The order of the steps exists only in which event each service listens
to. The figure shows the success path._

**Who knows whom.** Nobody calls anybody, but the knowledge only moved. Payment
depends on stock's event, and stock depends on payment's decline. To add a fraud
check between them, you have to change who listens to what. Delivery is
[at least once](../core-concepts/message-queues.md#delivery-guarantees), which
means a message can arrive twice. So every consumer must recognize a repeat.

**What the shopper sees:** "We have your order", on a page that asks for the
status every few seconds. A decline arrives after the shop already thanked them.
If Hana closed the page at "We have your order", she learns about the decline
from an email. The stock service releases her tent, and she is no longer there
to try another card.

**Email is down for an hour.** The outage does not affect orders. 360,000 events
wait, and at a given 2 KB each that is 720 MB. If email then sends 200 a second
while 100 keep arriving, the queue empties in another hour. Spare capacity sets
the recovery time[^backlog]. The consumer should pause while its mail provider
is down. Otherwise fast retries can use up each message's attempts and send them
all to the
[dead-letter queue](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues),
where they wait for a person.

**Payment is slow.** The first answer stays fast, and "pending" lasts longer. At
10 seconds a charge, you need 1,000 charges in progress at once to keep up.

**Following one order:** put the order number and trace ID in every event and
[link the spans](../operations/distributed-tracing.md#async-work-and-span-links),
the timed records of each piece of work. No program's text states the
flow[^fowler], and a missing subscription raises no error. So alert on orders
that are still `pending` after five minutes.

- **Good at:** availability. You can also add a subscriber without changing the
  publisher.
- **Costs:** a broker, outboxes and repeat handling. No component has a complete
  view of an order[^choreography].
- **Breaks when:** the shopper needs the answer now, or the sequence grows
  steps, deadlines, and undo paths that no service owns.

### Solution 3 — Track the steps that decide, publish the rest

The order service becomes an **orchestrator**, also called a process manager.
That is one component that tells participants what to do and records how far
each order got[^procman]. It commands only the steps that decide the order's
fate.

1. Save the order as `pending`, at step `reserving`.
2. Call stock with a deadline and a key made from the order number. Save the
   next step, `charging`.
3. Call payment the same way.
4. On success, mark the order `confirmed` and write `OrderConfirmed` to the
   outbox in one transaction, then answer. If stock refuses or payment declines,
   release any reserved stock and mark the order `declined`.
5. If the 2-second limit arrives first, answer 202 "confirming your payment". A
   background worker repeats unfinished steps with the same key until they have
   an answer.

```mermaid
flowchart TD
    accTitle: The order service drives the deciding steps and publishes the rest
    accDescr: The order service commands stock and then payment and waits for both. It then publishes OrderConfirmed to the broker, which delivers it to email and analytics later.
    O[Order service] -->|1 reserve| S[Stock]
    O -->|2 charge| P[Payment]
    O -->|3 OrderConfirmed| B[(Broker)]
    B --> E[Email]
    B --> A[Analytics]
```

_Figure: The shopper waits for steps 1 and 2 only, about 0.7 seconds, because
only they can change the answer. What follows step 3 may be late._

On a bad day, Hana's bank needs 10 seconds. Her tent is reserved and her row
says `charging`. At 2 seconds she reads "confirming your payment". The worker
asks again with the same key, so a repeat cannot charge her twice. When the bank
approves, the worker marks the order `confirmed`, and only then does email hear
of it. In Solution 2 every shopper starts with a "pending" page, and here only
the slow orders do.

The sequence and its undo form a
[saga](../concurrency-and-transactions/saga.md#orchestration-and-choreography).
A saga is a chain of local changes with an undo for each.

**Email is down for an hour:** as in Solution 2. **Payment is slow:** requests
end at 2 seconds, so about 100 × 2 = 200 are open at most. Cap the concurrent
calls to payment, and let a circuit breaker skip payment while it keeps failing.
Those orders stay `pending` for the worker.

**Following one order:** its row says which step it is on.

- **Good at:** an immediate answer where it matters, with the important flow
  written in one place.
- **Costs:** a broker, a worker, and a _state machine_, which is the record of
  each order's current step and what may follow it. A confirmed answer needs
  orders, stock, and payment all up, which is 0.999³ = 99.7% of the time.
  Otherwise the service accepts orders as `pending`.
- **Breaks when:** the orchestrator collects every service's rules, or becomes a
  bottleneck and single point of failure[^choreography]. To limit that, run
  several copies over one database.

## Comparison

| Requirement                   | 1. Call everything | 2. Events only         | 3. Track deciders, publish rest       |
| ----------------------------- | ------------------ | ---------------------- | ------------------------------------- |
| Answer at checkout            | Final, about 1 s   | "Received" only        | Usually final, about 0.7 s            |
| Orders accepted while healthy | 99.5% of the time  | 99.9%                  | 99.9%, some as pending                |
| Email down an hour            | Fail or lose mail  | Mail late              | Mail late                             |
| Payment slow                  | Requests pile up   | Longer pending         | Bounded at 2 s, then pending          |
| Who knows whom                | Orders knows four  | Each knows some events | Orders knows stock and payment        |
| Where is this order?          | Trace and logs     | Assemble from events   | One row for the deciding steps        |
| Adding a reaction             | Change orders      | Subscribe              | Subscribe, unless it decides          |
| Parts to run                  | Services only      | Broker and outboxes    | Broker, outbox, state machine, worker |

## Recommendation

**Pick Solution 3.** The deciding requirement is that the shopper learns the
result at checkout while an email or analytics outage stops nothing. Solution 1
gives you only the first of these, and Solution 2 gives you only the second.

**The rule for each step:**

1. _Would the answer to the shopper, or the next step, change with this step's
   result?_ No: publish an event. Yes: command it and record the outcome.
2. _For a yes: may the answer be late?_ If so, set a deadline, show "pending",
   and finish in the background. If not, refuse the order when the step cannot
   answer.

**Choose differently when:**

- **The result can wait,** as when a seller approves each order. Use Solution 2.
- **One or two services, every result needed, modest traffic.** Use Solution 1
  with deadlines and idempotency keys, because a broker would earn nothing.

## Failure modes

The first two can cost a shopper money. The last two make email and analytics
late, or repeat an email.

- **The order service crashes between steps.** The row says `charging`, so the
  worker repeats the charge with the same key.
- **Payment never answers.** After a set time, ask the provider for the charge's
  status. Release the stock only after you know that the provider took no money.
- **The relay stops.** Events pile up unsent, so alert on the age of the oldest
  unpublished outbox row.
- **An event arrives twice.** Email records the IDs of processed events in an
  [inbox](../concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox),
  a table it checks before it acts. It also passes the ID to the mail provider
  as an idempotency key, if the provider takes one.

## In an interview

**Open with:** "Which results does the user need before we answer, and what may
be late?"

**Say it in one breath:** "Stock and payment change the answer. So the order
service calls them with deadlines and idempotency keys, and records each step.
Email and analytics consume `OrderConfirmed` from an outbox. If payment is slow
we answer pending and finish in the background."

**Expect:** "Why not call in parallel?" It shortens the wait, but every service
on the list must still be up. It can also charge for goods that turn out to be
missing.

## Self-check

<details>
<summary>Why does a circuit breaker not solve the email outage in Solution 1?</summary>

It makes the call fail fast, but you still have to send the email later, so you
must store it and retry. That stored list is a queue.

</details>

<details>
<summary>Loyalty points can now pay for part of an order. Subscriber or tracked step?</summary>

Tracked, with an undo, because whether the shop accepts the order depends on the
points being there. Earning points can stay a subscriber, since no answer
depends on it.

</details>

<details>
<summary>Why does the order service call stock before payment?</summary>

If payment then fails, releasing a reservation is invisible to the shopper.
Undoing a charge means a refund.

</details>

<details>
<summary>The call to payment times out. Why not show the shopper an error?</summary>

A timeout does not say whether the work happened, so the card may be charged. An
error invites a second order, which can charge twice. Ask again with the same
idempotency key, and show "we are checking" until you know.

</details>

## Related

- [Event-Driven Architecture](../../software-engineering/architecture/event-driven-architecture.md)
  — commands, events, and what an event carries.
- [Saga Pattern](../concurrency-and-transactions/saga.md) — undo steps.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — publishing without losing events.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) — safe
  retries for commanded steps.

## Sources

[^fowler]:
    Martin Fowler. "What do you mean by 'Event-Driven'?" martinfowler.com, 2017.
    <https://martinfowler.com/articles/201701-event-driven.html>

[^sre]:
    Treynor, Dahlin, Rau, Beyer. "The Calculus of Service Availability." ACM
    Queue, 2017. <https://sre.google/static/pdf/calculus_of.pdf>

[^grpc]:
    gRPC Authors. "Deadlines." gRPC documentation.
    <https://grpc.io/docs/guides/deadlines/>

[^http]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, section 15.3.3,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110.html>

[^backlog]:
    David Yanacek. "Avoiding insurmountable queue backlogs." Amazon Builders'
    Library.
    <https://builder.aws.com/content/3EuRcgkTP1MI0c7zM8W6HL3WIqA/avoiding-insurmountable-queue-backlogs>

[^choreography]:
    Microsoft. "Choreography pattern." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/choreography>

[^procman]:
    Gregor Hohpe, Bobby Woolf. "Process Manager." Enterprise Integration
    Patterns, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/ProcessManager.html>
