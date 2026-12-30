---
title: Design a Payment System
summary:
  Charge cards through an outside provider and always know who owes what. The
  hard part is a call that times out and may or may not have taken the money.
type: problem
status: reviewed
tags: [transactions, idempotency, distributed-systems, databases, security]
last-verified: 2026-12-30
requires:
  - ../core-concepts/transactions.md
  - ../core-concepts/api-design.md
---

# Design a Payment System

## TL;DR

- Write down what you are about to do **before** calling the payment provider.
  Give the call an **idempotency key**, a unique name for that one operation, so
  that asking again cannot charge twice while the provider remembers the key.
- A timeout means **unknown**, not failed. Keep the payment open until a retry,
  a signed notification, or the provider's report says what happened.
- Record every movement of money in a **double-entry ledger**, a set of books
  where every transaction sums to zero, and only ever add to it. Put a state
  machine, a fixed list of states and moves, in front to drive the calls.
- The deciding requirement is correctness: the shop must be able to prove what
  it is owed and what it owes. Load is small and decides nothing.

## The problem

"A shop's payment service charges customers' cards through an outside payment
provider. It must know what it is owed and what it owes. Design it."

The **payment provider** is a company that connects the shop to the card
networks and banks. The shop asks it to take money, and later it sends the money
on to the shop's bank account, minus its fee.

The hard part is the network in between. Jonas presses Pay. The shop sends
"charge this card 50 euros" and no answer comes back. Either the request was
lost, or the card was charged and the answer was lost, and from the shop's side
the two look identical[^stripe-errors]. Assume failure and send it again as a
new request, and Jonas may pay 100 euros for one order. Assume success, and the
shop may ship goods for nothing.

## Requirements

**It must:**

- Take payment for an order, and refund all or part of it.
- Show the state of every payment.
- Say at any time what the provider still owes the shop, what it charged in
  fees, and what the shop still owes customers.

**How well.** These are givens of the exercise:

- 100,000 paid orders a day, records kept for seven years.
- Never charge a customer twice for one order.
- Never lose the record of money that moved.
- Every difference between the shop's records and the provider's is found within
  a day.
- The buyer sees "paid", "declined", or "still confirming" within a few seconds.
- Full card numbers never reach the shop's servers.

**Out of scope:** fraud scoring, disputed charges (a bank taking money back at
the cardholder's request), currency conversion, and more than one provider.

**Assumptions,** each worth saying aloud:

- _The provider accepts idempotency keys, sends notifications, and publishes a
  report of every movement._ Stripe, used as the example below, does all
  three[^stripe-idem][^stripe-hooks][^stripe-report]. Without them no design on
  this side can fully settle an unanswered call.
- _Orders are shipped within a few days._ This matters because a hold on a card
  expires, as explained below.

## Estimates

**How many payments?** A day has 86,400 seconds, so 100,000 ÷ 86,400 ≈ 1.2 a
second. Assume the busiest moment runs at ten times the average: about 12 a
second. With two calls to the provider per payment, that is about 24 calls a
second.

**How much data?** Allow ten rows of 500 bytes per payment (the payment, its
history, its bookkeeping), so 5 KB. A day adds 500 MB, and seven years add 500
MB × 365 × 7 ≈ 1.3 TB.

**How often is the answer missing?** Assume 1 call in 1,000 ends without one. Of
200,000 calls a day, that is 200 unknowns every day.

_Decides:_ one relational database, such as
[PostgreSQL](../core-technologies/postgresql.md), handles this, so nothing needs
to be split across machines. **Correctness decides the design, not load.** And
200 unknowns a day are too many to investigate by hand, so settling them must be
automatic.

## Three solutions

All three rest on the same four rules, so settle them first.

**The card number stays out.** The buyer types it into a form that comes from
the provider and sends it straight to the provider. The shop's server receives
only a **token**, a meaningless stand-in such as `pm_9fK2` that only the
provider can turn back into a card. This matters because of **PCI DSS** (Payment
Card Industry Data Security Standard), the rules for everyone who stores,
processes, or transmits card data. Handling the numbers yourself can mean more
than 300 security controls. Sending them straight to the provider shrinks what
the shop must do, though it does not remove the duty[^stripe-pci]. The shop may
store the last four digits, card type, and expiry date[^stripe-pci].

**Authorize, then capture.** To **authorize** is to ask the bank to hold the
amount on the card: the money is reserved but not taken. To **capture** is to
take it. The shop authorizes at checkout and captures when it ships, so a
customer is not charged for goods that turn out to be missing. Cancelling an
uncaptured hold (_voiding_ it) releases the money[^stripe-lifecycle]. A hold
lasts only days, commonly seven for online card payments, and then expires on
its own[^stripe-hold]. A capture may be smaller than the hold, but then the rest
is released, and most payments allow only one capture[^stripe-hold].

**Money is a whole number.** Store 49.99 euros as the integer `4999` plus the
currency code `EUR`. The integer counts **minor units**, the smallest unit of
the currency. Not every currency has two decimals: 500 yen is `500`, not
`50000`[^stripe-currency]. So the number of decimals comes from a table per
currency (the ISO 4217 standard lists them). Where the provider's API differs,
follow the provider: Stripe takes 5 Icelandic krónur, a currency without
decimals, as `500`[^stripe-currency]. The obvious alternative is a
floating-point number, which cannot hold most decimal fractions exactly. In
binary floating point, `0.1 + 0.1 + 0.1 == 0.3` is false[^float].

**Every request can be asked again.** An **idempotency key** is a unique name
for one operation, sent with the request. The receiver stores the key with the
result, and answers a repeat from that record instead of doing the work
again[^stripe-idem]. See
[retries and idempotency keys](../core-concepts/api-design.md#retries-and-idempotency-keys).
A key is needed on every hop, not only the last:

| Hop                     | Key                                     | What a repeat would otherwise do  |
| ----------------------- | --------------------------------------- | --------------------------------- |
| Browser to shop         | Made once when the buyer presses Pay    | A double click starts two charges |
| Shop to provider        | Payment id and operation, `p81:capture` | A retry takes the money twice     |
| Provider to shop        | The notification's event id             | One event is applied twice        |
| Shop's own books (S. 3) | The same event, `capture:p81`           | One sale is counted twice         |

The key to the provider is built from stored data, so any server, after any
crash, computes the same one. A refund uses its own id, because one payment can
have several refunds. The shop also allows at most one open payment per order,
and the database enforces that rule. It stops a second browser tab that made its
own key. A buyer who tries another card after a decline starts a new payment
with a new key, because a repeated key returns the saved decline.

### Solution 1 — One table and a direct call

The shop's server calls the provider while the buyer waits. One table,
`payments`, holds a row per operation: id, order, type (charge or refund),
amount, currency, idempotency key, provider's id, status.

1. The browser gets a token from the provider and sends it to the shop with the
   order number and a key.
2. The server inserts a row with status `pending` and **commits**, meaning the
   row is safely stored. Calling first would be wrong: a crash after the charge
   would leave no trace that it was ever attempted.
3. It calls the provider with the key `p81:authorize`. It holds no database
   transaction open during the call, because a slow provider would then tie up
   database connections. Later reads of this row go to the primary database, the
   copy that takes the writes. A lagging copy could show no payment, and the
   payment would run again[^airbnb].
4. It records the answer, `authorized` or `declined`, and tells the buyer.

When the parcel ships, the same pattern runs for the capture. A refund is a new
row pointing at the charge, and the provider refuses refunds that add up to more
than the charge[^stripe-refunds].

When no answer comes, the row stays `pending`:

```mermaid
sequenceDiagram
    accTitle: A lost answer and a retry with the same key
    accDescr: The shop saves a pending row, calls the provider, and hears nothing. It asks again with the same key and receives the stored result without a second charge.
    participant B as Buyer
    participant S as Shop
    participant P as Provider
    B->>S: pay order 81
    S->>S: save row, pending
    S->>P: authorize, key p81:authorize
    P--xS: answer lost
    S->>P: authorize, key p81:authorize
    P-->>S: saved result
    S-->>B: paid
```

_Figure: The second call is safe only because it carries the first call's key._

The shop does not need to know what happened to the first call. If it was
completed, the provider finds that key and returns the saved result. If it was
lost, the provider has never seen the key, so the second call does the work.
With a new key, the provider could not tell a repeat from a second purchase.

The rules for an unknown outcome are the heart of this problem, and all three
solutions follow them:

1. **Do not mark it failed.** Tell the buyer it is still being confirmed.
2. **Ask again with the same key and the same parameters,** waiting longer each
   time. If the first call finished, the saved result comes back. If it is still
   running, Stripe answers 409 (conflict). Then wait, and do not make a new
   key[^stripe-errors].
3. **A 500 (provider error) is also unknown.** The operation may have happened.
   Version 1 of Stripe's API saves that answer too, so repeating returns the
   same 500. Instead, find the payment at the provider by the shop's own id,
   which the shop attached to the request for this purpose. You can also wait
   for the provider's notification[^stripe-errors].
4. **Stop resending after 24 hours.** That API may then forget a key, and a
   forgotten key is treated as a new charge. Look the payment up, and if that
   settles nothing, hand it to a person[^stripe-errors].

- **Good at:** simplicity. One program, one table, and the buyer usually gets a
  final answer at once.
- **Costs:** nobody finishes what a request leaves behind. If the server
  crashes, the row stays `pending` until the buyer retries or a person looks.
  Fees and payouts live only on the provider's website.
- **Breaks when:** unknowns outnumber the people checking them. At 200 a day
  that is at once.

### Solution 2 — A state machine, workers, and reconciliation

Make finishing the job the system's duty, not the buyer's. A **state machine**
is a fixed list of states and the allowed moves between them:

```mermaid
stateDiagram-v2
    accTitle: States of a payment
    accDescr: A payment moves from authorizing to authorized or declined, then from authorized through capturing to captured. An authorized or capturing payment can also end as canceled.
    [*] --> Authorizing
    Authorizing --> Authorized
    Authorizing --> Declined
    Authorized --> Capturing
    Authorized --> Canceled
    Capturing --> Captured
    Capturing --> Canceled
```

_Figure: A state ending in "-ing" means a call may be out and its result is
unknown. Nothing moves backwards._

A capture that comes after the hold has expired finds the payment
canceled[^stripe-hold], so `capturing` can also end in `canceled`.

Each move is a conditional update, "set `captured` only where the state is still
`capturing`", so a late or repeated message finds nothing to change. A history
table records every move.

**The call leaves through an outbox.** An
[**outbox**](../concurrency-and-transactions/transactional-outbox.md) is a table
of work to be done. The shop writes it in the same transaction as the change
that requires the work, so the database saves both or neither. A **worker**, a
background program, reads it and makes the calls. The alternative is to write
"authorizing" and then put a task on a separate
[queue](../core-concepts/message-queues.md). A crash between those two steps
would leave a payment with no task.

```mermaid
flowchart TD
    accTitle: State machine with outbox, webhooks, and reconciliation
    accDescr: The API writes the payment and an outbox row to the database. A worker reads the outbox, calls the provider, and records the answer. Webhooks and a daily report from the provider also flow back into the database.
    A[Shop API] -->|state and task| D[(Database)]
    D -->|outbox| W[Worker]
    W -->|record answer| D
    W -->|call with key| P[Provider]
    P -->|webhook| H[Webhook handler]
    H -->|move state| D
    P -->|daily report| R[Reconciler]
    R -->|compare| D
```

_Figure: Three separate routes bring the truth back: the call's answer, the
webhook, and the report._

The worker asks for the capture of `p81`, and the answer is lost. The payment
stays `capturing` until a retry gets the answer or the webhook moves it to
`captured`. If the retries fail and the webhook never arrives, the reconciler
finds the capture in the daily report.

A checkout runs like this:

1. In one transaction the API saves payment `p81` as `authorizing`, with the
   token, and an outbox row "authorize p81".
2. A worker picks up the row and calls the provider. When the answer arrives,
   one transaction moves the state and writes an outbox row that tells the order
   service.
3. On a timeout it leaves the state alone and tries again later, by the rules
   above. If two workers ever take the same task, they send the same key.
4. The API waits a few seconds for the state to settle. If it has not, the buyer
   sees "still confirming" and the page asks again shortly.

A separate order service drives the rest. When stock is missing, it asks for a
void, and when the parcel ships, it asks for a capture. Such a chain of local
steps with undo steps is a [saga](../concurrency-and-transactions/saga.md).

**The provider calls back** with a **webhook**, an HTTP request it sends to the
shop when something happens. Anyone on the internet can send a request to that
address. So the provider signs each one with
[HMAC](../networking-and-security/hashing-encoding-encryption.md#hmac), a tag
that only holders of a shared secret can compute. You check the signature in
Stripe's scheme like this[^stripe-hooks]:

1. Read the raw bytes of the body. Parsing and re-writing the JSON first changes
   them, and the check fails.
2. Join the timestamp from the signature header, a dot, and the body. Compute
   HMAC-SHA-256 of that with the secret issued for your webhook address.
3. Compare with the signature in the header using a constant-time comparison. It
   takes equally long wherever the first difference is, so its timing gives
   nothing away.
4. Reject an old timestamp (Stripe's libraries allow 5 minutes), so a recorded
   request cannot be replayed later. Each retry is signed afresh.
5. Save the event, answer with a success code quickly, and process it
   afterwards.

**Twice and out of order.** Stripe retries an undelivered event for up to three
days, may send one more than once, and does not promise any
order[^stripe-hooks]. So store each event id under a unique constraint, a rule
that makes the database refuse a second copy, and skip those already seen. This
is an
[inbox](../concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox).
Occasionally two different events describe one change[^stripe-hooks], which the
conditional update absorbs. For order, treat an event as a hint: fetch the
payment's current state from the provider and move forward to it.

**Refunds** get their own records and states, because a request is not the end.
A refund can stay pending while the shop's balance is too low. It can also fail
later, for example when the card's bank cannot accept it, and then the money
returns to the shop's balance[^stripe-refunds]. The shop then still owes the
customer.

**Reconciliation** is the check of one set of books against another. Once a day
the reconciler downloads the provider's report. It lists each movement with its
gross amount, fee, and net (what is left after the fee)[^stripe-report]. The
reconciler matches rows to payments by the provider's id. The report writes
these amounts in major units such as euros. So convert the text to minor units
as a decimal, never through floating point.

| Finding                             | Meaning                                 | Action                          |
| ----------------------------------- | --------------------------------------- | ------------------------------- |
| In the report, not captured in ours | A success was never recorded            | Move the state forward          |
| Captured in ours, not in the report | Too recent, or the shop is wrong        | Wait a day, then alert a person |
| Both, amounts differ                | A bug, or a change made at the provider | Alert a person                  |

In the first row the money is there, and only the shop's record is late. If the
second row is still there after a day, the shop may have shipped goods for money
that never arrived.

- **Good at:** finishing by itself. Crashes, lost answers, and lost webhooks are
  all repaired by one of the three routes.
- **Costs:** workers, an outbox, a public webhook address, and a daily job. The
  buyer sometimes sees "still confirming".
- **Breaks when:** someone asks about money, not payments. The table says `p81`
  was captured. It does not say how much fee the provider kept, whether the
  money reached the bank, or whether the shop still owes a failed refund. You
  rebuild the answers by queries over statuses, and nothing checks that they add
  up.

### Solution 3 — A double-entry ledger behind the state machine

Keep Solution 2 to talk to the provider, and add a **ledger** as the record of
the money. An **account** here is a named pile of value, not a customer's login.
**Double entry** means every transaction moves value between accounts. It has at
least two _entries_, and they sum to zero, so money cannot appear from
nowhere[^square]. This page writes a _debit_ as a positive entry and a _credit_
as a negative one, as Square's ledger does[^square].

Six accounts cover the shop. Follow one order through them. First the shop
captures an order of 49.99 euros, and the provider takes a fee (1.00 here, a
given). Then the shop refunds 10.00, and the rest is paid out. Amounts are in
cents:

| Transaction      | Provider owes us | Sales | Fees | Returns | We owe customer | Bank  | Sum |
| ---------------- | ---------------- | ----- | ---- | ------- | --------------- | ----- | --- |
| Capture          | +4999            | −4999 |      |         |                 |       | 0   |
| Fee              | −100             |       | +100 |         |                 |       | 0   |
| Refund requested |                  |       |      | +1000   | −1000           |       | 0   |
| Refund confirmed | −1000            |       |      |         | +1000           |       | 0   |
| Payout           | −3899            |       |      |         |                 | +3899 | 0   |
| **Balance**      | **0**            | −4999 | +100 | +1000   | **0**           | +3899 | 0   |

The two questions are now two balances. "Provider owes us" is zero after the
payout, and "We owe customer" is zero after the provider confirms the refund.
Had the refund failed, the second would still show 1000 owed. An authorization
writes no entry, because a hold moves no money.

```mermaid
flowchart TD
    accTitle: The ledger behind the state machine
    accDescr: A provider result moves the payment state and appends a balanced ledger transaction in one database transaction. Reconciliation compares the ledger with the provider report.
    E[Provider result] --> T[One database transaction]
    T --> S[(Payment state)]
    T --> J[(Ledger entries)]
    T --> O[(Outbox)]
    R[Provider report] --> C[Reconciler]
    J --> C
```

_Figure: State and entries are saved together, so one can never say "captured"
while the other shows no money._

The flow is Solution 2's with one addition. When the provider confirms a
capture, one transaction does three things:

- It sets the state.
- It inserts a ledger transaction, with its entries, under the unique name
  `capture:p81`.
- It writes the outbox row.

A second delivery hits the unique name and changes nothing. One function writes
the ledger, and it refuses entries that do not sum to zero, separately per
currency. You may keep each account's balance in a column that the same
transaction updates, so nobody has to add it up each time[^square].

**Entries are never edited or deleted.** A mistake is corrected by a new
transaction that reverses it, so the history of what was believed, and when,
survives[^square]. The reconciler adds what the report says and the ledger
lacks: fees, payouts, and reversals of failed refunds.

**Why it catches errors.** The ledger function rejects a transaction with a
forgotten side before the database saves it. Some balances should return to
zero, such as "Provider owes us" after every payout arrives. If one does not,
that proves something is missing, and shows how much. If the payout above were
only 3799, the account would still hold 100.

The sum-to-zero rule does **not** catch a wrong amount entered on both sides, or
a transaction never written at all. A balance that should be zero can reveal
such an error, but not every one. The unique names stop duplicates, and only
reconciliation finds the rest.

- **Good at:** answering "who owes what" from two balances, explaining every
  cent, and exposing its own gaps.
- **Costs:** an accounting model the team must learn, and rules for each kind of
  event that moves money. More rows per payment.
- **Breaks when:** the rules are wrong, for instance a fee booked to the wrong
  account. Everything still sums to zero. Also, every payment updates the same
  few balances. At far higher rates than these, payments would wait in line for
  those balance rows. See [hot keys](./hot-key.md).

## Comparison

| Requirement                   | 1. Table and direct call       | 2. State machine              | 3. State machine and ledger |
| ----------------------------- | ------------------------------ | ----------------------------- | --------------------------- |
| No double charge              | Yes, by key                    | Yes, by key and states        | Yes, by key, states, names  |
| Unknown outcome gets settled  | Only if a buyer or person acts | Automatically                 | Automatically               |
| Crash in mid-payment          | Row left `pending`             | Worker resumes                | Worker resumes              |
| Difference found within a day | By hand                        | Payments only                 | Payments, fees, and payouts |
| What is owed and owing        | Read the provider's website    | Rebuilt by queries, unchecked | Two account balances        |
| Parts to build and run        | Server, one table              | Plus worker, webhooks, job    | Plus ledger and its rules   |

## Recommendation

**Pick Solution 3.** "Know what it is owed and owes" decides it, because
Solutions 1 and 2 can say what happened to each payment. They cannot show that
the money adds up. Load decides nothing, since 12 payments a second fit one
database many times over, which also means the ledger can share the payments'
transaction.

**Choose differently when:**

- **The shop is small** and one person can check every pending payment each
  morning. Solution 1 is enough, as long as keys and the row before the call are
  there.
- **An accounting system already keeps the books** and only needs accurate
  payment results. Solution 2 is enough.
- **The service holds balances for others,** such as a marketplace paying
  sellers. Then Solution 3 is not optional.

## In an interview

**Open with** questions that pick the design: Do we handle card numbers, or does
the provider? Capture at once, or at shipping? Who needs to know what is owed?

**Say it in one breath:** "Save the intent and call the provider with a stable
key. Treat a timeout as unknown until a retry, a signed webhook, or the daily
report settles it. Book every movement in an append-only double-entry ledger."

**Expect these follow-ups:**

- _Can you guarantee exactly-once charging?_ Not from delivery alone. You repeat
  calls, and the key makes repeats harmless. See
  [processing exactly once](./process-exactly-once.md).

## Self-check

<details>
<summary>The "captured" webhook arrives before your own call has returned. What happens?</summary>

The handler moves the payment from `capturing` to `captured`. When the worker
gets its answer, its conditional update matches nothing, and the ledger's unique
name `capture:p81` refuses a second booking.

</details>

<details>
<summary>Every ledger transaction sums to zero. Can the books still be wrong?</summary>

Yes. A missing transaction, or a wrong amount on both sides, still sums to zero.
A balance that should return to zero reveals some of these errors. Only
comparison with an outside record, the provider's report and the bank statement,
finds the rest.

</details>

<details>
<summary>A call to the provider times out. Why not mark the payment as failed?</summary>

A timeout means the outcome is unknown. The card may have been charged and only
the answer lost. So keep the payment open, tell the buyer it is still being
confirmed, and ask again with the same key.

</details>

<details>
<summary>Why save the row before calling the provider?</summary>

If the server calls first and then crashes after the charge, nothing shows that
the shop ever attempted it. A committed `pending` row means someone can still
finish the job.

</details>

## Related

- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — how Solution 2 saves a change and its task together.
- [API Design](../core-concepts/api-design.md#retries-and-idempotency-keys) —
  how a server stores and answers idempotency keys.
- [Design a Checkout Form](../../frontend-engineering/interview-problems/checkout-form.md)
  — the browser side of this system.

## Sources

[^stripe-idem]:
    Stripe. "Idempotent requests." Stripe API Reference.
    <https://docs.stripe.com/api/idempotent_requests>

[^stripe-errors]:
    Stripe. "Advanced error handling." Stripe Documentation.
    <https://docs.stripe.com/error-low-level>

[^stripe-hooks]:
    Stripe. "Receive Stripe events in your webhook endpoint." Stripe
    Documentation. <https://docs.stripe.com/webhooks>

[^stripe-hold]:
    Stripe. "Place a hold on a payment method." Stripe Documentation.
    <https://docs.stripe.com/payments/place-a-hold-on-a-payment-method>

[^stripe-lifecycle]:
    Stripe. "How Payment Intents and Setup Intents work." Stripe Documentation.
    <https://docs.stripe.com/payments/paymentintents/lifecycle>

[^stripe-refunds]:
    Stripe. "Refund and cancel payments." Stripe Documentation.
    <https://docs.stripe.com/refunds>

[^stripe-report]:
    Stripe. "Balance report." Stripe Documentation.
    <https://docs.stripe.com/reports/report-types/balance>

[^stripe-currency]:
    Stripe. "Supported currencies." Stripe Documentation.
    <https://docs.stripe.com/currencies>

[^stripe-pci]:
    Stripe. "Integration security guide." Stripe Documentation.
    <https://docs.stripe.com/security/guide>

[^airbnb]:
    Jon Chew, Ninad Khisti. "Avoiding Double Payments in a Distributed Payments
    System." The Airbnb Tech Blog, 2019.
    <https://medium.com/airbnb-engineering/avoiding-double-payments-in-a-distributed-payments-system-2981f6b070bb>

[^square]:
    Łukasz Strzałkowski. "Books, an immutable double-entry accounting database
    service." Square Corner Blog, 2019.
    <https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/>

[^float]:
    Python Software Foundation. "Floating-Point Arithmetic: Issues and
    Limitations." The Python Tutorial.
    <https://docs.python.org/3/tutorial/floatingpoint.html>
