---
title: Design a Ticket Booking System
summary:
  Sell concert seats to a crowd far larger than the hall. The hard part is never
  selling a seat twice while each buyer needs minutes to pay.
type: problem
status: reviewed
tags: [distributed-systems, databases, transactions, concurrency, rate-limiting]
last-verified: 2026-12-24
requires:
  - ../core-concepts/transactions.md
  - ../concurrency-and-transactions/atomic-operations.md
---

# Design a Ticket Booking System

## TL;DR

- **Hold a seat with a timestamp, not with a lock.** One conditional update
  marks it `held` until a set time, and a second turns the hold into a sale only
  if it is still the buyer's.
- **Authorize the card, record the sale, then take the money**, so that a buyer
  who loses a seat is not charged. To _authorize_ is to reserve the amount on
  the card without taking it yet.
- **Put a waiting room in front** that lets buyers in at a steady rate. It keeps
  a crowd that arrives in one second off the database.
- The deciding requirement is that crowd: 500,000 people for 20,000 seats.
- Where the crowd always stays small, the holds alone are enough. Where two
  buyers rarely want the same seat, a short lock at purchase time will do.

## The problem

"Design a system that sells tickets for concerts. A popular sale has far more
buyers than seats."

A buyer opens a map of the hall, picks seats, pays, and gets tickets. Three
facts make that hard:

- A seat is one object. Two people must never both be told it is theirs.
- Paying takes a person minutes: find the card, type it, pass the bank's check.
  Something must keep the seat from others for that long, and give it back if
  the buyer walks away.
- The sale opens at a published time, so the crowd arrives together.

## Requirements

**It must** show which seats are free, let a buyer take up to four, charge for
them, and issue tickets. Events have numbered seats, a standing area sold by
count (_general admission_), or both.

**How well.** These are givens of the exercise:

- One seat is never sold to two buyers. No exceptions.
- A buyer who has been told "these seats are yours, now pay" keeps them while
  paying.
- Nobody pays for a seat they do not get.
- The big sale: 20,000 seats, 500,000 people arriving in the first second, two
  tickets per order on average.
- Arriving a fraction of a second sooner should not decide who gets a seat.

**Out of scope:** resale, pricing that changes with demand, refunds asked for by
the buyer, and the event catalog and search.

**Assumptions,** each worth saying aloud:

- _Payment goes through an outside provider_ that can hold money on a card and
  take it later. Card data is risky to handle, and providers offer this.
- _A buyer needs about three minutes to pay, and we allow eight._ Most people
  finish early, and every extra minute keeps abandoned seats off sale.
- _The seat map may be a few seconds old._ A person takes longer than that to
  decide, so no map can stay current anyway. The purchase itself is checked
  against the truth.
- _Six in ten people who get to the map buy._ The rest find nothing they like or
  give up. This is a guess to replace with data from earlier sales.
- _Our database commits 2,000 small transactions a second._ A transaction is a
  group of reads and writes that takes effect entirely or not at all. The figure
  is a given to measure on real hardware.

## Estimates

**How lopsided is it?** 500,000 ÷ 20,000 = 25 people for every seat. At two
tickets each, the hall is sold after 20,000 ÷ 2 = 10,000 orders.

_Decides:_ telling the losers cheaply is most of the job.

**What does the first second look like?** If all 500,000 try to take seats at
once, the database needs 500,000 ÷ 2,000 = 250 seconds to work through them. If
each also refreshes the seat map every two seconds while waiting, that is
250,000 reads a second.

_Decides:_ for this sale, the crowd must not reach the database as it arrives.

## Three solutions

All three keep one row per seat in a relational database such as
[PostgreSQL](../core-technologies/postgresql.md). All three treat that row as
the only truth about who owns the seat. A _row_ is one record, here one seat.

They also share how money moves. A card payment can be split in two. An
_authorization_ reserves the amount on the buyer's card without taking it, and a
_capture_ takes it later. Online card authorizations stay valid for days, and a
canceled one releases the money[^stripe-auth][^stripe-cancel]. So the order is:
authorize, record the sale, capture. If you cannot record the sale, you cancel,
and nothing was ever taken.

### Solution 1 — A short lock at the moment of purchase

Nothing is reserved while the buyer shops. The first buyer to finish paying gets
the seat.

**Buying seats:**

1. The buyer looks at the seat map, picks A1 and A2, and types card details.
2. The server asks the payment provider to authorize the price.
3. The server starts a transaction and _locks_ the two rows. Any other
   transaction that wants to lock or change them must wait or give up.
   PostgreSQL does this with `SELECT ... FOR UPDATE`, and drops the lock when
   the transaction ends[^pg-lock].
4. If both seats are still `available`, it marks them `sold`, writes the order,
   and commits, which makes the changes permanent.
5. It captures the money and shows the tickets. If a seat was gone, it rolls
   back, cancels the authorization, and says so.

If you add `NOWAIT` to that statement, a blocked lock fails at once instead of
queueing[^pg-select]. That is what you want, because someone else is buying the
seat and waiting would only end in bad news. The server also locks seats in seat
order. Otherwise two buyers could each hold one seat and wait for the other,
which is a
[deadlock](../concurrency-and-transactions/locks-and-deadlocks.md#deadlocks-and-the-wait-for-graph).

**Why not take the lock first and keep it while the buyer pays?** It looks like
a free reservation, and fails three ways:

- Each open transaction occupies a database connection, and PostgreSQL allows
  typically 100 by default[^pg-conn]. With three minutes per payment, 100
  connections finish 100 ÷ 180 ≈ 0.6 orders a second, so 10,000 orders need
  about five hours.
- If the server or connection dies after the card was charged but before the
  commit, the database rolls back. The seat is free again and the money is gone.
  A rollback cannot reach the card network.
- A buyer who walks away leaves the lock behind until something ends the
  session, which is the buyer's open connection to the database. PostgreSQL can
  kill idle transactions after a time limit, but that limit is off by
  default[^pg-timeout].

The short lock is fine because nothing slow or outside the database happens
between locking and committing: it lasts milliseconds.

- **Good at:** few moving parts. No timers, no half-sold states, and nobody can
  tie up seats without paying for them.
- **Costs:** a buyer may type card details and only then learn that the seat is
  gone. Every such loser also cost a call to the payment provider.
- **Breaks when:** many buyers want the same seats. With 25 per seat, most
  people who reach the payment step fail there. If the whole crowd got that far,
  10,000 orders would succeed. The other 490,000 people would type a card number
  for nothing. It suits a community theatre, not this sale.

### Solution 2 — A timed hold, then confirm

In Solution 1, Ben can type his card number for seat A1 while Ana is buying it.
To promise a seat before payment, reserve it **in the data**: mark the row
`held`, with an owner and an end time. No transaction stays open while the buyer
pays.

A seat is `available`, `held`, or `sold`. Only the holder can turn a hold into a
sale, and a hold whose time has passed counts as available again.

**Taking a hold.** The server makes a new random _hold ID_ and runs one update.
Its condition and its change happen as a single step, which is called a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set):

```sql
UPDATE seats
   SET status = 'held', hold_id = 'h-55',
       held_until = now() + interval '8 minutes'
 WHERE event_id = 7 AND seat_id IN ('A1', 'A2')
   AND (status = 'available'
        OR (status = 'held' AND held_until < now()));
-- fewer than 2 rows changed: ROLLBACK and say which seat went
```

Ana and Ben both click A1 at 20:00, and Ana's update gets there first. It marks
the row `held` as `h-55` until 20:08. Ben's update waits for hers to commit.
Then it checks the condition again against the new row and changes
nothing[^pg-rc]. When an order has several seats, the server locks them in seat
order first, as in Solution 1.

The condition also handles expiry. If Ana walks away and Ben tries again at
20:09, the same update gives him the seat. A lapsed hold counts as free the
moment someone else asks, so correctness needs no cleanup job. A _sweeper_ is a
task that periodically resets lapsed holds, and here it mainly tidies the map.
Both times come from the database's clock, so application servers with different
clocks cannot disagree.

**Paying:**

1. The buyer presses Pay. The server first pushes `held_until` two minutes
   forward, once, if the hold ID still matches. A bank check that runs long then
   does not cost the seat, and nobody can extend forever.
2. It authorizes the card.
3. It confirms the seats and writes the order in one short transaction:

   ```sql
   UPDATE seats SET status = 'sold', order_id = 'o-381'
    WHERE event_id = 7 AND seat_id IN ('A1', 'A2')
      AND status = 'held' AND hold_id = 'h-55';
   ```

4. Two rows changed: capture. Fewer: roll back and cancel the authorization.

**When payment and expiry race.** The buyer's hold can end while the bank is
still thinking, even with the extra two minutes. This time Ana stays and presses
Pay at 20:07, which moves the end of her hold to 20:10. Her bank answers only at
20:12.

```mermaid
sequenceDiagram
    accTitle: Payment succeeds after the hold ended
    accDescr: Ana holds a seat, her hold lapses while her bank is slow, and Ben takes the seat. Ana's confirm names her old hold ID, changes nothing, and her authorization is canceled.
    participant A as Ana
    participant B as Ben
    participant D as Database
    participant P as Payment
    A->>D: hold A1 as h-55
    A->>P: authorize
    Note over D: h-55 lapses
    B->>D: hold A1 as h-90
    P-->>A: approved
    A->>D: confirm A1 if h-55
    D-->>A: 0 rows
    A->>P: cancel authorization
```

_Figure: The database refuses the late confirm, so the slow buyer loses the seat
but no money._

Ben asks for A1 at 20:11. Ana's hold is over, so the row becomes his, as `h-90`.
A minute later the bank approves Ana's card, and her confirm for A1 looks for a
row that still says `h-55`. It changes 0 rows, so the server cancels her
authorization. A confirm that checked only for `held` would have matched Ben's
hold and sold his seat to Ana.

The confirm does not test `held_until`, on purpose. If the hold lapsed and
**nobody else** took the seat, the hold ID still matches and the sale goes
through, which harms no one. If the sweeper has already reset the row, it is no
longer `held`, and the confirm changes 0 rows. If someone did take the seat, the
ID has changed. The ID does the job of a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens):
it lets the thing being written refuse a holder whose time is over.

Some payment methods, such as bank debits, cannot be authorized
first[^stripe-auth]. There the money has already moved, so the late case ends in
a refund and an apology.

**Confirming twice.** A buyer
[double-clicks](../../frontend-engineering/components-and-state/forms.md#submitting-once),
or a phone retries after losing signal. The server issues an order ID with the
hold, the browser sends it with every attempt, and the order table allows each
ID once. A repeat finds the order and gets the first answer back. Calls to the
payment provider carry a key made from that ID, one per operation. That key is
an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).
It makes a repeated request return the first result instead of paying
again[^stripe-idem].

**The seat map** is read far more often than seats change. So the server serves
it from a [cached](../core-concepts/caching.md) copy, a saved copy that it
rebuilds about once a second. The map can show a seat that just went. The buyer
clicks it, the hold changes no row, and the page says "just taken" and redraws.

**General admission** has no seat to pick, only a number left:

```sql
UPDATE areas SET remaining = remaining - 2
 WHERE event_id = 7 AND area = 'floor' AND remaining >= 2;
```

The condition stops it going below zero. Expiry is harder here. Say that 300
places remain, and Ana's hold on two makes it 298. If she walks away, the row
still says 298, and no later buyer's condition can reclaim her two. The sweeper
must add them back.

That creates a race with a late confirm. If the sweeper returns Ana's two places
and her confirm also sells them, the floor can be oversold by two. The sweeper
and the confirm must each change the hold's record only while it is still
`active`, so that exactly one of them wins. Every buyer also updates the same
row, one after another.

The alternative is one row per standing ticket. A buyer takes rows with
`SKIP LOCKED`, which passes over rows that other transactions have
locked[^pg-select]. Then numbered and standing tickets share all their code.

The same design works in a key-value store with conditional writes, such as
[DynamoDB](../core-technologies/dynamodb.md). Do not use its automatic expiry,
_time to live_, as the hold timer. It typically deletes an item within a few
days of its expiry[^ddb-ttl]. The end time belongs in the write's condition.

- **Good at:** a buyer knows the seat is theirs before reaching for the card,
  and no connection waits on a person.
- **Costs:** expiry rules and a race to handle. Abandoned seats sit unsold for
  up to ten minutes: eight of hold, plus two if the buyer pressed Pay. Someone
  can also hold seats without meaning to buy.
- **Breaks when:** the crowd is far larger than the database's rate. In this
  sale 500,000 hold attempts queue for minutes, and the fastest programs win.
  People who time out retry, which adds load. That is a
  [thundering herd](../reliability/thundering-herd.md).

### Solution 3 — A waiting room in front of the holds

Keep Solution 2 and control who reaches it. A _waiting room_ is a holding page
in front of the shop that lets people through at a chosen rate.

**Joining and getting in:**

1. Before the sale, buyers sign in and open a waiting page. It is a static file
   served by a [content delivery network](../networking-and-security/cdn.md)
   (CDN). A CDN is a set of servers near the visitor that hand out copies, so
   500,000 waiting pages cost us little.
2. At opening time the queue service gives everyone present a place number in
   **random** order. Later arrivals join at the end. The shuffle is this
   design's choice. Ticketmaster says only that without a waiting room, the
   queue would be a race that bots always win[^tm-queue].
3. A _serving number_ rises by 14 every second. Each page asks for it now and
   then and compares it with its own place.
4. When the number reaches a buyer's place, the queue service issues a _token_.
   It is a short message with account, event, and expiry, signed so it cannot be
   forged or edited.
5. The booking service refuses any hold request without a valid token. Then
   Solution 2 runs unchanged.

```mermaid
flowchart TD
    accTitle: Waiting room in front of booking
    accDescr: Buyers wait on a page from the CDN and ask the queue service for the serving number. Once admitted with a token they reach the booking service, which writes holds and sales to the event's database and calls the payment provider.
    B[Buyers] --> C[Waiting page on CDN]
    C --> Q[Queue service]
    Q -->|token at your turn| B
    B -->|with token| S[Booking service]
    S --> D[(Database, by event)]
    S --> P[Payment provider]
```

_Figure: The crowd meets the CDN and a counter, and only admitted buyers meet
the seats._

Follow Ben, whom the shuffle gave place 4,200. His page comes from the CDN and
compares that place with the serving number. At 14 a second, the number reaches
him after 4,200 ÷ 14 = 300 seconds, or five minutes. The queue service then
gives him a token, and his first hold request goes to the booking service.

**Why 14 a second?** Choose how many seats may be held at once, then work back.
At most 10,000, half the hall, should be held at any moment. At two each, that
is 5,000 holds.

Next, how long does a hold last? That depends on who has it:

- **Six in ten buy.** They hold their seats for about three minutes, and then
  the seats are sold.
- **Four in ten do not.** Plan for the worst: each of them takes seats, presses
  Pay, and then leaves. Those seats stay held for ten minutes, eight of hold and
  two of extension.

The average hold is 0.6 × 3 + 0.4 × 10 = 5.8 minutes, or 348 seconds. The number
of holds at any moment is the number of people arriving per second times how
long each hold lasts. So the rate is 5,000 ÷ 348 ≈ 14.

It is easy to count only the buyers' three minutes and forget the seats that
people abandon. In our model, a rate of 20 lets 12,320 seats be held at once,
past the limit. A rate of 14 stays at 9,744[^script]. Faster, and people click
seats that others are already holding. Slower, and seats sit idle.

**Slow down when seats run short.** The rate of 14 is a ceiling. Count the free
seats, and never admit more people than those seats can serve. Otherwise people
wait their turn and then find an empty map. In the model, this starts after
about 12 minutes. From then on, new buyers get in as abandoned seats come back.

**When is it sold out?** Six in ten buy, so 10,000 orders need 10,000 ÷ 0.6 ≈
16,700 admitted people. In this worst case, half the hall is sold after 14
minutes, 90% after 33, and 99% after an hour[^script]. The slow end is the price
of long holds, because each abandoned seat has to lapse before someone else can
try. A button that gives seats back at once shortens it.

The same arithmetic shows why to close the line: letting all 500,000 through
would take 500,000 ÷ 14 ≈ 35,700 seconds, almost ten hours. When nothing is
left, say so and send people home.

**What the crowd costs.** If each waiting page asks every 30 seconds, that is
500,000 ÷ 30 ≈ 16,700 requests a second. All want the same serving number, so
the CDN answers them from a copy refreshed once a second. Each page adds a
random few seconds to its interval, or they would all ask together.

**What the database sees.** 14 new shoppers a second, at an assumed five writes
each, is 70 transactions a second, 3.5% of its rate.

**Adjusting the rate.** The numbers above are guesses until the sale starts, so
watch how many seats are really held and correct the rate. AWS published a
waiting room of this shape, with queue positions, a serving counter, and signed
tokens. It is now deprecated[^aws-room-status]. Its samples can cap how many are
inside at once, or pause admissions while a health alarm is raised[^aws-room].
Admit a few buyers every second rather than a large batch once a minute, so that
the database never gets a burst.

**Partition by event.** A _partition_ is a slice of the data on one machine.
Keep everything for one event in one partition, so a multi-seat hold stays a
local transaction, one that a single machine can finish alone. Then spread the
events over machines ([sharding](../core-concepts/sharding.md)). One big event
cannot be split this way, but the admit rate caps what reaches it. A queue per
event, with one worker taking holds in turn, also works. Answers then arrive
later, though, for no gain at 70 writes a second.

- **Good at:** load stays flat however large the crowd is, and the order is fair
  to people with slow connections.
- **Costs:** a queue service that is itself on the front line, tokens to check,
  and buyers who wait without knowing whether they will get anything.
- **Breaks when:** the queue service fails, since nobody new gets in. Store the
  places durably, on disk, or a restart reshuffles the line. The rate also needs
  tuning. If it is too high, the shop slows, and if it is too low, seats go
  unsold while people wait.

## Comparison

| Requirement                | 1. Short lock at purchase         | 2. Timed hold             | 3. Waiting room and holds   |
| -------------------------- | --------------------------------- | ------------------------- | --------------------------- |
| Never sold twice           | Yes                               | Yes                       | Yes                         |
| Seat is yours while paying | No                                | Yes                       | Yes                         |
| Paying for nothing         | No, if the card can be authorized | No, same condition        | No, same condition          |
| 500,000 in one second      | Card calls and database swamped   | Database backed up        | 14 a second reach the seats |
| Speed decides who wins     | Yes                               | Yes                       | No for those present early  |
| Seats idle after give-up   | Never                             | Up to 10 minutes          | Up to 10 minutes            |
| Parts to run               | Database, payments                | Plus expiry and map cache | Plus queue and tokens       |

## Recommendation

**Pick Solution 3.** The crowd decides it. Twenty-five people per seat, all in
one second, is more than the database can answer in time. And first come, first
served would hand the hall to the fastest programs. Never selling twice does not
decide anything, because all three manage that.

**Choose differently when:**

- **Sales are ordinary**, say a few hundred buyers over an hour. Solution 2 is
  enough, and a waiting room is one more thing that can break.
- **Seats rarely collide**, such as a half-empty venue or a box office, and no
  seat needs to be promised before payment. Solution 1 is the least to build.
- **One platform runs both kinds.** Build Solution 2 and switch the waiting room
  on for the events that need it.

**Against bots,** which are programs that buy to resell:

- Require an account.
- Give each account one place in line per event, and tie the token to it.
- Cap tickets per account and not only per order.
- [Limit request rates](../reliability/rate-limiting.md).

Random order removes the advantage of speed, but not the advantage of owning a
thousand accounts. That needs checks on who may register for the sale.

## Failure modes

- **The server dies after recording the sale, before capture.** The server saves
  the order with "capture due" in the same transaction as the seats. A _worker_,
  a background program, retries the capture with the same idempotency key until
  it succeeds. The authorization lasts long enough for that. Retry well inside a
  day, since the provider may forget a key after 24 hours[^stripe-idem].
- **Capture is refused for good.** Release the seats and tell the buyer. Capture
  is the
  [point of no return](../concurrency-and-transactions/saga.md#the-pivot-step)
  of this small multi-step process. Before it, you undo the earlier steps, and
  after it, you finish the rest.
- **The provider does not answer.** Ask again with the same key, never a new
  one, or the card may be held twice.
- **The database fails over.** Failover means that a standby, a second machine
  with a copy of the data, takes over from the database that died. Suppose that
  Ana's sale of A1 commits and she gets her ticket, but the database dies before
  the standby hears of the sale. The standby still shows her hold. Once that
  lapses, it can sell A1 to Ben, and two people arrive with a ticket for one
  seat. No other failure here can do that. Make the commit wait for a
  [synchronous follower](../core-concepts/replication.md#synchronous-and-asynchronous-followers),
  a second copy that must have the write first, even though each sale gets a
  little slower.

## In an interview

**Open with** three questions: how large is the crowd compared with the hall,
are seats numbered, and must a chosen seat be guaranteed during payment?

**Say it in one breath:** "A hold is a status and an end time on the seat row,
taken and confirmed with conditional updates. I authorize, record, then capture.
A waiting room admits buyers at a rate the database and the hall can bear."

**Expect these follow-ups:**

- _Why not keep holds in a cache with an expiry?_ Then two stores must agree
  about one seat. In the seat row, one write decides.
- _How do you pick the admit rate?_ Divide the holds you allow at once by how
  long an average hold lasts. Include the people who leave, because they keep
  seats the longest. Then check the result against the database's limit.

## Self-check

<details>
<summary>Why does the hold update accept a row that still says "held"?</summary>

If its end time has passed, the hold is over whether or not a sweeper has run.
Testing the time inside the update makes expiry correct without any background
job.

</details>

<details>
<summary>A sale has 2,000 seats and the same crowd of 500,000. What changes?</summary>

Half the hall held means 1,000 seats, or 500 holds. So the rate is 500 ÷ 348 ≈
1.4 admissions a second. The hall and the rate shrink together, so the sale
takes as long as before. Even more of the line must hear early that nothing is
left.

</details>

<details>
<summary>Half of the admitted people now leave without buying, not four in ten. What happens to the admission rate?</summary>

It has to fall. The average hold becomes 0.5 × 3 + 0.5 × 10 = 6.5 minutes, or
390 seconds, so the rate is 5,000 ÷ 390 ≈ 13 a second. People who leave keep
seats longer than people who buy.

</details>

<details>
<summary>A buyer's hold lapses, but nobody else takes the seat. Does the late confirm succeed?</summary>

Yes, until the sweeper resets the row. The confirm does not test `held_until`,
and the hold ID still matches, so the sale goes through, which harms no one.
After a reset the row is no longer `held`. If someone else did take the seat,
the ID changed. In both cases the confirm changes nothing and the server cancels
the authorization.

</details>

<details>
<summary>Why authorize the card, record the sale, and only then capture?</summary>

An authorization reserves the money without taking it. If you cannot record the
sale, you cancel the authorization, and nothing was ever taken. So a buyer who
loses a seat is not charged.

</details>

## Related

- [Locks and Deadlocks](../concurrency-and-transactions/locks-and-deadlocks.md)
  — what Solution 1 locks and why order matters.
- [Atomic and Commutative Operations](../concurrency-and-transactions/atomic-operations.md)
  — the conditional update behind holds and counters.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — a
  hold is a lease on a seat.
- [Saga Pattern](../concurrency-and-transactions/saga.md) — authorize, record,
  capture as steps with undo actions.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — admission
  control and limits on bots.
- [One Key Gets Most of the Traffic. What Do You Do?](./hot-key.md) — the single
  counter row that every standing-area buyer updates.
- [Design a Ride-Hailing Service](./ride-hailing.md) — the same conditional
  claim with a deadline, where an offer holds a driver for 15 seconds.

## Sources

[^pg-lock]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    Documentation, section 13.3.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^pg-rc]:
    PostgreSQL Global Development Group. "Transaction Isolation." PostgreSQL 18
    Documentation, section 13.2.1, Read Committed.
    <https://www.postgresql.org/docs/18/transaction-iso.html>

[^pg-select]:
    PostgreSQL Global Development Group. "SELECT", The Locking Clause.
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/sql-select.html>

[^pg-conn]:
    PostgreSQL Global Development Group. "Connections and Authentication."
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/runtime-config-connection.html>

[^pg-timeout]:
    PostgreSQL Global Development Group. "Client Connection Defaults."
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/runtime-config-client.html>

[^stripe-auth]:
    Stripe. "Place a hold on a payment method." Stripe Documentation.
    <https://docs.stripe.com/payments/place-a-hold-on-a-payment-method>

[^stripe-cancel]:
    Stripe. "Cancel a PaymentIntent." Stripe API Reference.
    <https://docs.stripe.com/api/payment_intents/cancel>

[^stripe-idem]:
    Stripe. "Idempotent requests." Stripe API Reference.
    <https://docs.stripe.com/api/idempotent_requests>

[^ddb-ttl]:
    Amazon Web Services. "Using time to live (TTL) in DynamoDB." Amazon DynamoDB
    Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html>

[^aws-room]:
    Amazon Web Services. "Virtual Waiting Room on AWS", developer guide.
    aws-solutions repository on GitHub.
    <https://github.com/aws-solutions/virtual-waiting-room-on-aws/blob/main/docs/developer-guide.md>

[^aws-room-status]:
    Amazon Web Services. "Virtual Waiting Room on AWS", README. aws-solutions
    repository on GitHub, read 2026-12.
    <https://github.com/aws-solutions/virtual-waiting-room-on-aws/blob/main/README.md>

[^script]: A model of the sale in `scripts/experiments/ticket-booking.ts`.

[^tm-queue]:
    Ticketmaster. "How the Ticketmaster Queue Works." Ticketmaster Blog.
    <https://discover.ticketmaster.com/how-ticketmaster-queue-works/>
