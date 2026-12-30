---
title: Event-Driven Architecture
summary:
  Services announce what happened and others react, which removes the sender's
  knowledge of its receivers and hides the flow that connects them.
type: concept
status: reviewed
tags: [architecture, distributed-systems, messaging]
last-verified: 2026-12-30
aliases: [EDA, event-driven]
terms:
  Event notification: "#event-notification"
  Event-carried state transfer: "#event-carried-state-transfer"
  Event contract: "#event-contracts"
requires:
  - ../../system-design/core-concepts/message-queues.md
---

# Event-Driven Architecture

## TL;DR

- A **command** asks a named receiver to do something. An **event** states that
  something happened, and the sender does not know who listens.
- A **thin event** (event notification) says what changed and makes consumers
  call back. A **fat event** (event-carried state transfer) carries the data, so
  consumers keep their own copy and work while the source is down.
- The event's schema is the contract. Change it additively, have a machine check
  compatibility, and give each event one owner: its producer.
- Nobody writes down a flow that spreads over many subscribers. Propagate a
  trace ID. When the flow has steps that someone must answer for, make it an
  explicit workflow.
- Assume every event can arrive twice, late, or out of order, or be replayed.

## Why it matters

An order service calls billing, then shipping, then inventory, and waits for
each. It can only succeed when all of them are up, because a failure in one is a
failure of the whole chain[^aws-guide]. Order 7731 arrives while inventory is
down. Billing has already charged the card, but the customer sees an error. The
order service also has to change every time someone else wants to know about
orders.

Publishing `OrderPlaced` to a
[broker](../../system-design/core-concepts/message-queues.md) removes both
problems. The order service finishes without waiting, and a slow or dead
consumer does not stop it. A new consumer subscribes without any change to the
producer[^aws-blog]. The price is that no single piece of code now says what
happens after someone places an order. The data is also
[eventually consistent](../../system-design/core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
across services[^aws-guide].

## How it works

_Event-driven_ names several different patterns that are easy to confuse. Fowler
separates event notification, event-carried state transfer, event sourcing, and
CQRS[^fowler]. The first two decide what travels between services, and they rest
on one distinction: command or event.

### Commands and events

A _command_ is a message that asks another application to do something, such as
`ChargeCard` or `SendReceipt`[^eip-command]. An _event_ records something that
already happened: `OrderPlaced`. Its producer has no particular destination and
no knowledge of who consumes it[^aws-guide].

Both can travel over the same broker. What differs is who decides what happens
next, and who depends on whom.

A command puts the knowledge of the receiver in the sender. An event puts the
knowledge of the sender in the receiver.

|                       | Command                      | Event                               |
| --------------------- | ---------------------------- | ----------------------------------- |
| Says                  | Do this                      | This happened                       |
| Named                 | Verb: `ReserveStock`         | Past tense: `StockReserved`         |
| Receivers             | The one the sender chose     | Zero or more, unknown to the sender |
| Decides the reaction  | The sender                   | Each consumer                       |
| If nothing handles it | The sender's job is not done | The producer's job is already done  |
| Adding another        | Change the sender            | Deploy a subscriber                 |

The test is whether the sender cares about the outcome. A notifying system does
not much care about the response. If it expects a particular action, it should
send a command and show that intention[^fowler].

Not every event is meant for other teams. A
[domain event](./ddd-building-blocks.md#domain-events) is a fact inside one
model. An _integration event_ is the one published across a boundary, a
deliberately smaller and slower-changing thing, because strangers depend on it.

### Event notification

In _event notification_ the event carries little: often an ID and a link back to
the source. The consumer learns that something changed, then asks the source for
whatever it needs before it decides what to do[^fowler].

```json
{
  "specversion": "1.0",
  "type": "com.example.order.placed",
  "source": "/orders",
  "id": "8c1f-0042",
  "subject": "order/7731"
}
```

These attribute names come from CloudEvents, a specification for describing
events in a common way. `source` plus `id` identifies an event, and a consumer
may treat two events with the same pair as duplicates[^cloudevents].

A thin event is small and exposes few fields to the contract. The callback
returns the current state, so a late consumer does not act on an old value. In
exchange, the consumer needs the source to be up, and every consumer's callback
is load on it. With many consumers the requests arrive together and can
overwhelm the service that holds the data[^aws-guide].

### Event-carried state transfer

In _event-carried state transfer_ the event carries the data a consumer needs:
the order's lines, the delivery address, the total. Each consumer updates its
own copy and never has to call the source to do its work. It keeps working when
the source is down, reads locally instead of over the network, and adds no query
load to the source[^fowler].

The cost is data copied widely, and each consumer now has to maintain that
state[^fowler]. The copy lags the source. Every field in the event is also a
promise: changing it can break whoever reads it[^aws-guide].

A customer places order 7731 at 10:00 and corrects the address at 10:05. The
warehouse was down, so it reads the first event at 10:10. With a thin event, it
asks the order service and gets the new address. If the order service is down
too, the warehouse has to wait. With a fat event it never waits, but it works
with the old address until it reads the correction, which is another event.

```figure
name: event-styles
alt: An order service, a broker and up to four consumers handle one placed order, using commands, thin events or fat events. With any one service down, it shows who finishes and counts messages and callbacks.
guide:
  - "**Style** picks what the order service sends: one command per receiver, one
    thin event, or one fat event."
  - "**Down** stops one service right after the order is accepted and its
    messages reach the broker."
  - "**Each row** is a consumer: done, waiting with its message kept in the
    broker, or stuck because its callback finds nobody."
  - "**The counts** are for this one order: messages into the broker, deliveries
    out of it, and callbacks to the order service."
  - "**Add loyalty points** brings in a fourth consumer. The order service line
    says whether it had to change."
  - "Try: take the order service down and switch between thin and fat events."
```

_Figure: With a durable broker, a dead consumer only waits in every style. A
dead source stops consumers only when they must call it back._

Stop the order service while the style is a thin event. All three consumers are
stuck, although each of them is up and holds the message. With the fat event or
with commands, all three finish. Commands cost you when you add loyalty points:
the order service must send a fourth one, while either event stays as it was.

Thin and fat are the ends of a range. AWS advises you to start sparse, then add
the fields that most consumers share, and check compatibility as you
go[^aws-guide].

### Event contracts

The schema of an event and the meaning of its fields are the
[coupling](../code-design/coupling-and-cohesion.md#kinds-of-coupling) between a
producer and its consumers. A thin event adds the API that consumers call back.
The producer owns the schema and its meaning, and runs the process for changing
them[^aws-blog]. An _event contract_ is that agreement written where a machine
can check it.

Consumers deploy on their own schedules, and old events may still sit in the
broker. So a change has two directions to survive. A _schema registry_ stores
each version and rejects one that breaks the configured rule[^confluent]:

| Mode     | Guarantees                | Allows                        | Deploy first |
| -------- | ------------------------- | ----------------------------- | ------------ |
| Backward | New schema reads old data | Add optional, remove fields   | Consumers    |
| Forward  | Old schema reads new data | Add fields, remove optional   | Producers    |
| Full     | Both                      | Add or remove optional fields | Either       |

To tell the first two apart, ask which is newer, the reader or the data. The
order team adds an optional `giftNote`. If the warehouse upgrades first, it
reads yesterday's events, which have no note. That is the backward case. If
email still has the old schema when the first note arrives, that is the forward
case. Forward alone does not cover old events. So consumers upgrade only when no
event with the old schema is left to read[^confluent].

Confluent's registry defaults to backward, so that a consumer can rewind to the
start of a topic. Plain modes compare only with the previous version, and the
_transitive_ ones compare with all of them[^confluent]. Exactly which edits pass
depends on the format: Avro, Protobuf, and JSON Schema differ[^confluent].

A practical set of rules follows:

- **Add, do not change.** In Avro and Protobuf, a new optional field with a
  default is safe in both directions. JSON Schema is stricter by default and
  allows it in only one[^confluent]. Consumers must ignore fields they do not
  know.
- **Break by publishing something new.** A rename, a type change, or a changed
  meaning gets a new event type or topic. The producer publishes both until the
  old one has no consumers. A schema check cannot see a change of meaning, such
  as a total that now includes tax.
- **Name the version.** CloudEvents says that a different `dataschema` URI
  should reflect an incompatible schema change[^cloudevents].
- **Know your consumers anyway.** The producer's code does not depend on them,
  but the team retiring a field has to know who reads it.

### Following a flow nobody owns

Order 7731 is an hour old and has not shipped. Every service is healthy, and no
log holds an error. Somebody deleted the warehouse's subscription this morning.

With notification, a business flow can run across many subscriptions while no
program text states it. Often the only way to see it is to watch the live
system[^fowler]. The messaging patterns book names the same problem. If you do
not know where a message goes, you cannot judge the effect of changing
it[^history].

So make the flow observable from the start:

- Give every event an ID and the ID of the event that caused it. Also give it a
  correlation ID that stays the same along the whole flow (the order number
  often serves).
- Carry
  [trace context](../../system-design/operations/observability.md#correlation-trace-ids-and-exemplars)
  inside the event. CloudEvents has a `traceparent` extension for this. It holds
  the trace in which that event was first sent, however many hops the event
  takes[^ce-trace].
- Keep one list, in the registry or a catalog, of who publishes and who
  subscribes to each type.
- Alert on the business outcome, not only on services: orders placed an hour ago
  and not yet shipped. No component errors when a subscription is simply
  missing.

### When to make the workflow explicit

Reactions that are independent, such as a receipt and an analytics row, belong
on events. A process with an order of steps, a deadline, or a failure that must
undo earlier work is a different thing. Something has to hold its state. A
_process manager_ is a central component that keeps the state of the sequence
and decides the next step. It can become a bottleneck[^procman].

Make it explicit when someone must be able to answer "where is order 7731, and
what happens next?" One common split is choreography between
[bounded contexts](./domain-driven-design.md#bounded-contexts) and orchestration
inside one[^aws-guide]. The
[saga entry](../../system-design/concurrency-and-transactions/saga.md#orchestration-and-choreography)
compares the two.

## Trade-offs

| Style                  | Consumer needs the source up | Data copies  | Flow visible in code | Fits                                        |
| ---------------------- | ---------------------------- | ------------ | -------------------- | ------------------------------------------- |
| Synchronous call       | Yes                          | None         | Yes                  | The caller needs the answer now             |
| Command message        | No                           | Per message  | In the sender        | One receiver must do one thing, later       |
| Event notification     | Yes, to read details         | None         | No                   | Few consumers that need current state       |
| Event-carried transfer | No                           | Per consumer | No                   | Many consumers that must survive the source |

[Event sourcing](../../system-design/data-and-storage/cqrs-and-event-sourcing.md)
is a different idea. It is how _one_ system stores its state, as the changes
that rebuild it[^fowler], and it needs no broker or other service.
[Change data capture](../../system-design/data-and-storage/change-data-capture.md)
produces events from a database log, so they report changed rows rather than
business facts. Consumers that window or aggregate events are doing
[stream processing](../../system-design/data-and-storage/stream-processing.md).
If the caller cannot continue without the result, call it.

## Failure modes

- **A command dressed as an event.** `CustomerNeedsWelcomeEmail` has one
  intended reader and a required action. If someone removes that subscriber, the
  producer is wrong and nothing reports it. Send a command, and own the
  outcome[^fowler].
- **Callback storm.** One thin event makes every consumer query the source at
  once[^aws-guide]. A consumer that drains a backlog does it again, as fast as
  it can read. Carry the shared fields, or rate-limit and cache the callback.
- **Duplicates and disorder.** Retries deliver events twice, and many brokers
  keep order only within a partition or group, or only on a best-effort
  basis[^aws-guide]. Make handlers
  [idempotent](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  or record processed IDs in an
  [inbox](../../system-design/concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox).
  Put a per-entity version in the event and ignore one older than what you hold,
  so a late `AddressChanged` cannot undo a newer one. See
  [ordering and partitions](../../system-design/core-concepts/message-queues.md#ordering-and-partitions).
- **Lost events.** When you save to the database and then publish, you make two
  writes that can fail apart. A crash between them leaves an order that no
  consumer hears about. Use a
  [transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md).
- **Cycles.** A reaction publishes an event that leads back to its own trigger,
  and the loop runs until something stops it. AWS Lambda, for some services,
  stops a function after about 16 invocations in one chain of requests[^lambda].
  Do not rely on a platform for this. Publish only when state actually changed,
  and check the causation chain.
- **Replay with side effects.** If you replay history to rebuild a copy, you
  also send every email and charge again. An external system cannot tell a
  replay from the first time. Put external calls behind a gateway that you can
  switch off during a replay[^es]. Amazon EventBridge marks replayed events with
  a `replay-name` field, and does not necessarily keep their original
  order[^eb-replay].

## In practice

- **The registry is the gate.** Confluent's Schema Registry checks a new schema
  version against the configured compatibility mode before it accepts
  it[^confluent].
- **Someone has to own the broker.** AWS describes two arrangements. In one,
  each producing team runs its own, which favors independence. In the other, a
  platform team runs one for all, which standardizes operations but can become a
  bottleneck[^aws-blog].
- **Buses can replay.** Amazon EventBridge keeps events in an archive and can
  resend them to the bus that first received them. You use this to recover from
  errors or to exercise new functionality[^eb-replay].

## Worked example

**The situation.** A shop takes 50 orders per second at peak. After an order,
email, warehouse, and analytics each need its lines and address, and the shop
must take payment before anything ships. A thin event is 300 bytes and a full
one 4 KB. Analytics can process 500 events per second and may be down for an
hour. These are givens of the exercise. Your job is to decide what travels, and
to keep the order service safe.

**Step 1 — Separate commands from events.** Payment is not an announcement,
because the order cannot proceed without an answer. An order workflow sends
`ChargeCard`, waits for `CardCharged` or `CardDeclined`, and only then publishes
`OrderConfirmed`. Email, warehouse, and analytics subscribe to that.

**Step 2 — Price the thin event.** Three consumers call back once each, so the
order service answers 3 × 50 = 150 extra reads per second at peak. After an hour
of downtime analytics holds 50 × 3,600 = 180,000 events. Reading at 500 per
second, it sends 500 callbacks per second, ten times the order rate. That lasts
180,000 / (500 − 50) = 400 seconds while new orders keep arriving.

**Step 3 — Price the fat event.** Three deliveries of 4 KB at 50 orders per
second is 600 KB/s, against 45 KB/s for the thin one. The difference is small
here, the source takes no callbacks, and the three consumers work through an
order-service outage. Choose event-carried state transfer.

**Step 4 — Write the contract.** The order team owns `OrderConfirmed` and
registers it with full transitive compatibility. That means the team adds fields
as optional with defaults, either side deploys first, and any retained event
stays readable. Card data stays out, since no subscriber needs it.

**Step 5 — Survive redelivery.** Each event has `source` and `id`, and an order
version. Warehouse records the ID in the same transaction as its pick list.
Email sits behind a gateway that is off during replays and remembers what it
sent.

```mermaid
flowchart TD
    accTitle: Order flow with one explicit workflow and one broadcast event
    accDescr: An order workflow commands payment and waits for the reply, then publishes OrderConfirmed, which email, warehouse, and analytics subscribe to.
    W[Order workflow] -->|ChargeCard| P[Payment]
    P -->|CardCharged| W
    W -->|OrderConfirmed| B[(Broker)]
    B --> E[Email]
    B --> H[Warehouse]
    B --> A[Analytics]
```

_Figure: The step that needs an answer is a command inside a workflow. The
reactions that do not are subscribers to one event._

**What this did not solve.** An address changed after confirmation needs its own
event, and a failed pick needs a refund, which pulls warehouse into the
workflow.

**The result.** One command for the step with an answer, one fat event for three
independent reactions, and no callbacks into the order service.

## In an interview

**Bring it up when** several parts of the system react to the same fact. It also
fits when work can happen after the response, or when one slow dependency should
not fail the request.

**Say it in one breath:** "The order service publishes `OrderConfirmed` with the
fields consumers need, through an outbox. Consumers are idempotent and keep
their own copy. Payment stays a command in an orchestrated step, because we need
its answer."

**Expect these follow-ups:**

- Thin or fat event, and what decides it?
- A consumer is down for an hour. What happens when it returns?
- How do you rename a field?
- How do you find out why one order never shipped?

## Self-check

<details>
<summary>A service publishes <code>InvoiceShouldBeSent</code>. What is wrong?</summary>

It is a command styled as an event. The publisher expects one particular action,
so it depends on a receiver it pretends not to know, and nothing fails if that
receiver disappears. Send `SendInvoice` and handle the outcome.

</details>

<details>
<summary>When would you still choose a thin event?</summary>

Choose it in any of these cases:

- few consumers react
- they need the current state rather than the state at the time of the event
- the data should not be copied around

You accept that consumers depend on the source being up and that their callbacks
load it.

</details>

<details>
<summary>Why is backward compatibility alone not enough if producers deploy first?</summary>

Backward means the new schema reads old data. If the producer deploys first, old
consumers receive new data, which is the forward direction. Use full
compatibility, or upgrade the consumers first.

</details>

<details>
<summary>Every consumer is idempotent and records processed event IDs. Can an older <code>AddressChanged</code> still overwrite a newer one?</summary>

Yes. The two events have different IDs, so deduplication lets both through.
Idempotence handles the same event twice, not two events in the wrong order. Put
a per-customer version in the event and ignore one older than the stored copy.

</details>

<details>
<summary>The order service goes down just after publishing. Which consumers can still finish, and what decides it?</summary>

Those whose message already holds everything they need. With a fat event they
finish, and with a thin event they wait for the source to answer their callback.
What decides it is what travels, not the broker, which delivers in both cases.

</details>

## Related

- [Message Queues and Streams](../../system-design/core-concepts/message-queues.md)
  — the delivery guarantees and consumer groups under every event here.
- [Should Services Call Each Other or Publish Events?](../../system-design/interview-problems/service-to-service-calls.md)
  — the same choice argued as an interview question.
- [Transactional Outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
  — publish an event if, and only if, the change committed.
- [Saga Pattern](../../system-design/concurrency-and-transactions/saga.md) —
  multi-service workflows and their undo steps.
- [DDD Building Blocks](./ddd-building-blocks.md) — where domain events come
  from.
- [Microservices](./microservices.md) — the services these events connect.

## Sources

[^fowler]:
    Martin Fowler. "What do you mean by 'Event-Driven'?" martinfowler.com, 2017.
    <https://martinfowler.com/articles/201701-event-driven.html>

[^eip-command]:
    Gregor Hohpe, Bobby Woolf. "Command Message." Enterprise Integration
    Patterns, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/CommandMessage.html>

[^history]:
    Gregor Hohpe, Bobby Woolf. "Message History." Enterprise Integration
    Patterns, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/MessageHistory.html>

[^procman]:
    Gregor Hohpe, Bobby Woolf. "Process Manager." Enterprise Integration
    Patterns, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/ProcessManager.html>

[^aws-guide]:
    Amazon Web Services. "Building event-driven architectures with AWS." 2022.
    <https://d1.awsstatic.com/psc-digital/2022/gc-300/event-driven-architectures-aws-guide/Event-Driven-Architectures-AWS-Guide.pdf>

[^aws-blog]:
    Emanuele Levi. "Best practices for implementing event-driven architectures
    in your organization." AWS Architecture Blog, 2023.
    <https://aws.amazon.com/blogs/architecture/best-practices-for-implementing-event-driven-architectures-in-your-organization>

[^cloudevents]:
    Cloud Native Computing Foundation. "CloudEvents — Version 1.0.2."
    Specification.
    <https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md>

[^ce-trace]:
    Cloud Native Computing Foundation. "Distributed Tracing extension."
    CloudEvents 1.0.2.
    <https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/extensions/distributed-tracing.md>

[^confluent]:
    Confluent. "Schema Evolution and Compatibility for Schema Registry."
    Confluent Platform documentation.
    <https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html>

[^lambda]:
    Amazon Web Services. "Use Lambda recursive loop detection to prevent
    infinite loops." AWS Lambda Developer Guide.
    <https://docs.aws.amazon.com/lambda/latest/dg/invocation-recursion.html>

[^eb-replay]:
    Amazon Web Services. "Archiving and replaying events in Amazon EventBridge."
    Amazon EventBridge User Guide.
    <https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-archive.html>

[^es]:
    Martin Fowler. "Event Sourcing." martinfowler.com, 2005.
    <https://martinfowler.com/eaaDev/EventSourcing.html>
