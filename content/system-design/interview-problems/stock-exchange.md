---
title: Design a Stock Exchange
summary: >-
  Match buy and sell orders in a strict order, lose none in a crash, and tell
  everyone at once. One ordered log per stock decides the design.
type: problem
status: reviewed
tags: [distributed-systems, concurrency, consistency, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../core-concepts/transactions.md
  - ../distributed-coordination/consensus-and-raft.md
---

# Design a Stock Exchange

## TL;DR

- Put every order and cancel into **one numbered log per stock**, and let one
  program apply them in that order. The log is the truth, and the order book in
  memory is a copy you can rebuild.
- Keep the matching program **single and deterministic**, so a standby that
  reads the same log reaches the same book and the same trades.
- Check the buyer's money or the seller's shares **before** the order enters the
  log, and count money in whole numbers.
- Two requirements decide it. Never lose an accepted order, and answer 99 of 100
  within 5 ms. A log copied to a majority of servers does both.
- If traders compete in microseconds, use a sequencer with kernel bypass and a
  standby in the same rack. A small market needs only one database.

## The problem

"Design a stock exchange. People send orders to buy and sell shares of a set of
companies. The exchange matches them and tells everyone what happened."

A **share** is one unit of ownership in a company, and a **stock** is the shares
of one company. An **order** is a request such as "buy 500 shares, paying at
most 10.02 each". A **trade** happens when the exchange pairs a buyer with a
seller. The exchange itself neither buys nor sells.

### The order book and price-time priority

For each stock, the exchange keeps a list of orders that have not traded yet,
called the **order book**. An order that waits there is a _resting_ order. A
**limit order** names the worst price you accept, and whatever cannot trade at
once rests in the book. A **market order** names no price. It takes the best
prices available now, and here its unfilled part is canceled. A **cancel** takes
your resting order, or what is left of it, out of the book. Shares that already
traded stay traded.

Who trades first follows **price-time priority**:

1. The best price goes first. For a buyer that is the cheapest seller, and for a
   seller it is the highest-paying buyer.
2. Among orders at the same price, the one that arrived first goes first.

Suppose the sell side holds order #2 (200 shares at 10.01), then #5 (100 at
10.01), and #3 (300 at 10.02). Order #6 arrives to buy 500 with a limit of
10.02. It takes 200 from #2, 100 from #5, and 200 from #3. The other 100 of #3
keep their place in the queue. Each trade happens at the resting order's price,
so the newcomer pays 10.01 for 300 shares although it offered 10.02. A 2017 talk
by an exchange engineer explains why this is usual. It encourages people to send
their best price the first time[^nigito].

Price-time is a choice. CME is an exchange for futures, contracts to trade later
at a set price. It also documents rules that share a fill by order size[^cme].

```figure
name: order-book
alt: An order book for one stock with seven price levels. Sending a limit or market order fills the oldest orders at the best price first.
guide:
  - "**Each row** is one price, highest at the top. The column on the right says whether buyers or sellers wait there."
  - "**A filled box** is a resting order: its number on top and the shares still wanted below. The leftmost box in a row arrived first."
  - "**Best** marks the two prices that trade next: the cheapest seller and the highest-paying buyer."
  - "**A market order** ignores the price box."
  - "**Four boxes** per price are a limit of this figure. A real book has no such limit."
  - "Press send with the preset order, a buy of 500 at 10.02. Watch #2 and #5 empty before #3 is touched. Then send a market sell of 500."
```

_Figure: An incoming order eats the best price first, and within one price the
oldest order first._

The market sell shows what an order without a price risks. Only #1 (300 shares)
and #4 (100) want to buy, both at 9.99, so 400 shares trade and the other 100
are canceled. Send it as a limit order at 9.99 instead, and those 100 wait in
the book.

### Why one stock is matched in sequence

After order #6, #3 still offers 100 shares at 10.02. Noor and Felix each send a
buy for 100 at that price. If two workers read the book at the same moment, both
see 100 shares, and both report a trade. The seller of #3 offered 300 shares and
has now sold 400.

The result of each order depends on every order before it. So each stock needs
one order of events, applied one at a time. If Noor's buy comes first, it trades
and Felix's rests. More machines do not speed up one stock. Different stocks
share no book, so they can run in parallel, which makes the stock the unit of
[sharding](../core-concepts/sharding.md) (splitting work into independent
parts).

The hard part is keeping that order while the machine that applies it can die at
any moment. An order must not be lost, and must not be applied twice.

## Requirements

**It must** accept limit orders, market orders, and cancels, and match them by
price-time priority. It checks before matching that a buyer has the money and a
seller has the shares. It tells each sender the outcome, publishes prices and
trades to everyone, and can stop and restart trading in one stock.

**How well,** as givens of the exercise. There are 1,000 stocks, traded for 6.5
hours a day. A day brings 200 million _messages_, each a new order or a cancel.
The peak is 100,000 a second, and the busiest stock gets 10,000 of them. 99 of
100 messages are answered within 5 ms, from entering the exchange to leaving it,
which is the
[99th percentile](../reliability/tail-latency.md#percentiles-not-averages). An
accepted order is never lost and never applied twice. Matching resumes within 5
seconds after a server dies.

**Out of scope,** each a design of its own: clearing and settlement (the later
exchange of money for shares), opening accounts, routing to other exchanges,
detecting manipulation, and options (contracts that give a right to trade).

**Assumptions,** each worth saying aloud. No order touches two stocks at once,
so each stock can be matched alone. A seller must already hold the shares, so
the check before matching stays a simple balance. A client that gets no answer
sends the same order again, because networks lose replies. Losing a whole
building may stop trading for a while, because a market can pause but cannot
guess which trades happened.

## Estimates

**Load.** 200 million ÷ 23,400 seconds ≈ 8,500 messages a second on average. The
given peak is about twelve times that, and one busy stock takes a tenth of it.

_Decides:_ one stock sets the hardest limit, because one stock cannot be split.

**Matching work.** We assume one message takes 1 µs (a millionth of a second) to
apply to a book in memory. A single processor core then handles 1,000,000 a
second. The busiest stock uses 1% of a core, and all 1,000 stocks use 10%. The
LMAX exchange measured 6 million orders a second on one thread of a commodity
server, as described in 2011[^fowler].

_Decides:_ matching is cheap. The time goes into storing and moving the message,
and the program that matches can keep everything in memory.

**Storage.** At 100 bytes a message, a day is 20 GB, so keep every message and
replay any day.

**Latency budget.** A _budget_ splits the 5 ms among the steps. The times below
are givens for Solution 2. A round trip inside one datacenter takes
[about half a millisecond](../core-concepts/numbers-to-know.md#the-latency-ladder),
so one way costs 250 µs.

| Step                                                  | Time     | Running total |
| ----------------------------------------------------- | -------- | ------------- |
| A front server reads and validates the message        | 100 µs   | 100 µs        |
| It travels to the money check                         | 250 µs   | 350 µs        |
| The money check runs                                  | 10 µs    | 360 µs        |
| It travels to the leader of the log                   | 250 µs   | 610 µs        |
| Most copies store it: one round trip and a disk write | 1,000 µs | 1,610 µs      |
| The stock's book is updated                           | 1 µs     | 1,611 µs      |
| The result travels back                               | 250 µs   | 1,861 µs      |
| The front server writes the reply                     | 100 µs   | 1,961 µs      |

_Decides:_ about 2 ms leaves 3 ms for queues and slow moments, so ordinary
networking is enough. The disk write and its round trip are the largest item.

## Three solutions

Five ideas hold in all three designs.

**Money is a whole number.** Binary floating-point numbers cannot store most
decimal fractions exactly, so
[count in a small unit](./payment-system.md#three-solutions). IEX, a US
exchange, sends prices as 8-byte integers with four implied decimal places, so
100100 means 10.0100[^iex]. That unit also holds prices finer than a cent.

**Each order carries a client's own ID.** The exchange remembers the answer for
each pair of account and ID. A repeat gets the first answer back and changes
nothing, which makes resending
[idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys). This
memory is rebuilt from the stored orders, so it survives a crash. If two copies
of an order are stored, the matching code ignores the second.

**Risk is checked before matching.** A trade cannot be undone quietly, so the
check comes first. For a buy of 500 at limit 10.02, the exchange reserves
5,010.00 from the account. The example above spends 5,007.00, so 3.00 is
released. A sell reserves shares. A market buy has no limit price, so it gets
one, the highest price the halt rules allow, and the money for that is reserved.
Unusual prices or sizes are refused too. A US regulation covers brokers and
dealers, the firms that trade for clients or themselves. With direct access to a
market, they must check credit or capital limits and erroneous orders[^risk].
Our exchange runs its own checks.

**Market data is published to everyone alike.** _Market data_ is the public
stream of changes to the book and of trades. Give each message a number, so a
listener that sees 41 and then 43 knows it missed 42 and asks again. IEX does
this with _multicast_, where one packet is copied by the network to every
subscriber, and offers resends of missed data[^iex]. A loop that sends to one
client after another favors whoever comes first. The engineer above tells of a
system where traders opened thousands of connections a second overnight to be
first in such a loop[^nigito].

Fairness also covers paths. In 2012 the US regulator fined the New York Stock
Exchange 5 million dollars. One paid data feed had a shorter internal path than
the one that fed the public stream, so its subscribers got data first. The
exchange settled without admitting the findings[^nyse]. Exchanges also rent
space in their datacenters to traders (_colocation_)[^coloc], where a longer
cable means later data.

**Opening and halts.** At the open, some overnight buy orders offer more than
some sell orders ask. So the exchange collects them without matching and picks
the one price that trades the most shares, called an _auction_[^nigito]. A
_halt_ stops matching for a while. In the US, a stock pauses for five minutes if
its price stays at the edge of an allowed band for 15 seconds. A one-day fall of
7%, 13%, or 20% in the S&P 500, an index of 500 large companies, can stop the
whole market[^halts]. In every design here, a halt or an auction result is one
more message in the stock's sequence. A replay therefore halts at the same
point.

### Solution 1 — One database with transactions

Use one relational database, such as
[PostgreSQL](../core-technologies/postgresql.md), with tables for orders,
trades, and account balances. Keep one row per stock. A
[transaction](../core-concepts/transactions.md) is a group of changes that all
happen or none do.

**An order travels like this:**

1. A server receives it and opens a transaction.
2. It locks the stock's row with `SELECT ... FOR UPDATE`. Any other transaction
   that wants to lock or change that row now waits until this one
   ends[^pg-lock].
3. It checks the balance and reserves the money or shares.
4. It reads the best resting orders, sorted by price and then by arrival number,
   writes the trades, and updates the quantities.
5. It commits. By default the database waits until its write-ahead log, the
   [durability record](../core-concepts/transactions.md#durability-and-the-log),
   is on disk[^pg-commit].
6. The server answers the client.

Set the database to confirm a commit only after a standby database has it too,
so the standby can take over (see
[Replication](../core-concepts/replication.md)). A publisher reads the committed
trades and numbers them.

```mermaid
flowchart TD
    accTitle: Matching inside one database
    accDescr: Clients send orders to application servers, which match each order in one transaction on a primary database with a synchronous standby. A publisher reads committed trades and sends market data.
    C[Clients] --> A[Application servers]
    A -->|one transaction per order| P[(Primary database)]
    P -->|copy before confirming| S[(Standby)]
    P --> F[Publisher]
    F --> C
```

_Figure: The lock on the stock's row is the queue, and the database is the only
memory._

- **Good at:** simplicity. The transaction gives you the order, the money check,
  and durability with no code of your own.
- **Costs:** each order pays for several exchanges with the database and a disk
  write while others wait. A trading rule change lives inside database code.
- **Breaks when:** one stock gets busy. Assume a transaction holds the lock for
  2 ms. That stock then manages 1,000 ÷ 2 = 500 messages a second. Ours needs
  10,000, twenty times more. Larger machines do not shorten a wait that is
  mostly disk and network. One transaction could carry many orders, but then
  your server picks their order, which is halfway to Solution 2. Deleting the
  lock would let two workers sell the same shares (see
  [Locks and Deadlocks](../concurrency-and-transactions/locks-and-deadlocks.md)).

### Solution 2 — One matcher per stock behind a replicated log

In Solution 1, a stock stands still while each order waits for the disk and the
network. So stop asking a database to decide the order. Write the order of
events down first, and compute everything else from it. This is
[event sourcing](../data-and-storage/cqrs-and-event-sourcing.md).

The parts are these:

- A **gateway** is a front server that holds client connections, checks that a
  message is well formed, and returns answers.
- A **risk service** holds balances in memory, split by account. An account
  trades many stocks, so it cannot live inside one stock's matcher.
- A **replicated log** is a numbered list of messages kept on three servers,
  with one list per stock. One server is the _leader_ and hands out numbers. A
  message is _committed_ once most servers have stored it, the rule that
  [Raft](../distributed-coordination/consensus-and-raft.md) defines[^raft]. This
  page assumes that "stored" means on disk, as in Raft. A log product such as
  [Kafka](../core-technologies/kafka.md) can wait for its copies (`acks=all`
  with `min.insync.replicas=2`). Its 4.4 documentation says it does not require
  a disk write for each message[^kafka], which is a weaker promise.
- A **matcher** is a program that keeps one stock's book in memory and applies
  the log in order. Each of the three servers runs one. Only the leader's sends
  results. The other two are **standbys**.
- A **publisher** turns results into the numbered market data stream.

**Order #6 from the example travels like this:**

1. The gateway validates it and sends it to the risk service for this account.
2. The risk service checks that the client ID is new, reserves 5,010.00, and
   appends the order to the stock's log.
3. The leader gives it number 812, and two of three servers store it. The order
   is now accepted and survives the death of any one server.
4. The matcher reads 812 and makes three trades.
5. The leader's matcher sends the results. The gateway answers the client, the
   publisher informs everyone, and the risk service releases 3.00.

```mermaid
sequenceDiagram
    accTitle: One order through the replicated log
    accDescr: The gateway passes an order to the risk service, which reserves money and appends it to the stock log. Once a majority stores it, the matcher applies it, answers the gateway, and tells the risk service what to release.
    participant G as Gateway
    participant R as Risk
    participant L as Log
    participant M as Matcher
    G->>R: buy 500
    R->>L: append
    L->>L: majority stores
    L->>M: number 812
    M-->>G: trades
    M-->>R: release 3.00
```

_Figure: The order is safe at the moment the log commits it, before anything is
matched._

"Accepted" promises that order 812 is applied once, after 811 and before 813. It
does not promise a trade. If cancels for #2, #5, and #3 came earlier in the log,
the same accepted order would rest in the book.

**Why the busy stock keeps up.** The budget gives one round trip and disk write
1,000 µs. One order at a time would mean 1,000 a second, and the busiest stock
gets 10,000. So the leader stores all waiting orders as one batch, about 10 at
peak. An order may first wait for the batch ahead, which raises 2 ms to about 3.

**Why a crash loses nothing.** The matcher is a
[replicated state machine](../distributed-coordination/consensus-and-raft.md#one-log-many-state-machines).
Servers that start equal and apply the same commands in the same order stay
equal. Each step must be _deterministic_, which means the same input always
gives the same result[^raft]. So the matcher must never read the clock, draw a
random number, or call another service. Time enters as a message in the log. One
clustering library's documentation names the clock and outside calls among the
causes of trouble after a leader fails[^aeron].

Suppose the leader dies after committing 812 but before answering. A standby is
elected, applies 812, and produces the same three trades. The gateway and the
publisher tell it the last result they received, and it sends what follows.
Every result carries its log number and position, such as 812.2, so receivers
drop repeats. The client's repeat with the same ID gets the stored answer. A
leader that was only cut off may still believe it leads, but without a majority
it commits nothing new. Receivers that know the new _term_, a counter that grows
with each election, also reject its messages. This is a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens).

The risk service has its own standby, which rebuilds balances from the logs and
the matchers' results. It reserves first, appends second, and releases the money
only when the log says the append failed. With no answer, the order may be
stored, so the money stays reserved. A cancel frees money only when the matcher
confirms it. The logs refuse an old risk service, known by its old term.

**Snapshots** are saved copies of the book with their log number. With one every
10 minutes, a restart replays at most 6 million messages of the busiest stock,
about 6 seconds. That misses our 5-second goal, so standbys apply the log all
the time. LMAX also pairs nightly snapshots with live replicas[^fowler].

- **Good at:** meeting every requirement with ordinary networks. The leader
  matches in memory, and replay reproduces any past day for debugging.
- **Costs:** you run a consensus group (servers that agree on one log) per
  stock, or per group of stocks. Changing matching code is delicate, because old
  and new code must agree on the same log.
- **Breaks when:** the latency target falls well below 1 ms, because storing on
  a majority alone takes 1,000 µs. A faulty message that crashes the leader also
  crashes each standby that applies it.

### Solution 3 — A sequencer with kernel bypass and a standby beside it

Solution 2 spends most of its time moving bytes and waiting for disks. This
design removes both. A **sequencer** is one process that numbers every incoming
message for a group of stocks and matches them. It multicasts each numbered
message and its results to everyone who needs them. A 2017 talk describes such a
design, with _retransmitters_ that record the stream and resend what a listener
missed[^nigito].

**Kernel bypass** means the program reads and writes the network card itself,
skipping the operating system's networking code. One 2021 paper tested a relay
server, which passes small packets on. Moving it from Linux networking to a
bypass library saved 11 µs of server time per request on average[^demikernel].
The price is that a processor core spins waiting for packets, and you use a
special programming interface.

**An order travels like this:**

1. A gateway validates it and sends it to the risk service.
2. The risk service reserves the money and forwards it to the sequencer.
3. The sequencer numbers it, multicasts it, and matches it. It holds the results
   back.
4. A standby in the same rack receives it and confirms that it holds every
   message up to this number. It applies them with identical code, silently.
5. Only then does the sequencer send the results to the gateways and the
   publisher. Recorders write the stream to disk afterwards.

The wait in steps 3 to 5 is this page's addition to the talk's design. Without
it, a client could hear of a trade that dies with the sequencer. Noor reads "you
bought 100", and the sequencer loses power before the standby has her order. The
standby takes over with a book in which those 100 shares are still for sale, and
Felix buys them.

```mermaid
flowchart TD
    accTitle: Sequencer with a standby in the same rack
    accDescr: Gateways send orders to the sequencer, which sends each numbered order to a standby. After the standby confirms it, the sequencer sends results to gateways, the publisher and recorders.
    G[Gateways] --> Q[Sequencer and matcher]
    Q -->|numbered<br/>order| S[Standby]
    S -->|I hold it| Q
    Q -->|after<br/>that| D[Recorders to disk]
    Q -->|results| P[Publisher]
    Q -->|results| G
```

_Figure: Safety comes from a second machine's memory, so no reply waits for a
disk._

With the same steps and shorter givens, a hop inside the rack costs 5 µs. The
gateway takes 5 µs, and the path through the risk service 12 µs. Matching takes
1 µs, the standby's confirmation 10 µs, and the reply 10 µs. The total is 38 µs,
about 50 times faster than Solution 2.

Two machines cannot outvote each other, so a small third server grants the right
to lead and raises the term. Standbys confirm only the sequencer of the newest
term. A promoted standby therefore cuts the old sequencer off: it can release
nothing more. If the standby dies instead, the sequencer must stop until the
third server approves a replacement, so keep a second standby. With two, the
sequencer needs **both** confirmations. If one were enough, the old sequencer
could keep releasing results on the other's word after the promoted standby took
over, results that the new leader never saw. Every promotion or change of the
set raises the term, and the standbys then reject the old one. The 2017 talk
describes a switch by an operator[^nigito].

- **Good at:** short and steady delay. One stream also feeds every listener at
  once.
- **Costs:** special network hardware and skills, a fixed rack, and code that
  avoids waiting anywhere. Everything that can be moved off the matcher has to
  be.
- **Breaks when:** the rack loses power. Both copies in memory vanish together,
  and anything not yet on a disk is gone. A second rack shrinks this risk and
  adds distance to every confirmation.

## Comparison

| Requirement                    | 1. Database                | 2. Replicated log                | 3. Sequencer and standby          |
| ------------------------------ | -------------------------- | -------------------------------- | --------------------------------- |
| Busiest stock, 10,000 a second | No, about 500              | Yes                              | Yes                               |
| Answer within 5 ms             | Only at low load           | Yes, about 2 ms                  | Yes, about 38 µs                  |
| Accepted order survives        | Yes, with synchronous copy | Yes, unless most servers lose it | Unless all machines lose power    |
| Resume within 5 seconds        | Depends on failover        | Yes, election and replay         | Yes, with automatic switching     |
| Parts to run                   | Database and standby       | Log, matchers, risk service      | All that, plus special networking |

## Recommendation

**Pick Solution 2.** Two requirements decide it. An accepted order must survive
a server's death. The answer must also arrive within 5 ms. Copies on disk give
the first, and the budget shows about 2 ms for the second.

Solution 1 fails on the busiest stock. Solution 3 buys speed that no requirement
asks for, and it risks more in a power cut. Start with many stocks in one server
group, and split for safety rather than speed.

**Choose differently when:**

- **Traders compete in microseconds**, and the target is under 100 µs. Pick
  Solution 3.
- **The market is small**, for example private shares with a few orders a second
  in the busiest one. Pick Solution 1. Keep the client order ID and the integer
  prices.
- **Orders must link two stocks at once.** Put those stocks in one sequence, so
  one program sees both.

## Failure modes

- **The building is lost.** Copy the log to a second site. An asynchronous copy
  can miss the last messages, so halt, compare with the trading firms' records,
  then reopen.
- **A bug depends on a certain message.** The standbys fail the same way,
  because they run the same code. Replay recorded days through new code before
  release, and be able to halt one stock.
- **The leader dies.** Its stocks pause until a
  [failover](../distributed-coordination/failover.md) picks a standby. The log
  has every accepted order.
- **Two of the three servers are down.** Orders are refused until a majority is
  back, because one copy cannot keep the promise.
- **A client floods the exchange.** Each gateway limits the rate per account, so
  one sender cannot fill the queue of a stock.

## In an interview

**Open with** these questions, because the answers pick the design. How fast
must an answer be? How busy is the busiest stock? May an accepted order ever be
lost?

**Say it in one breath:** "I number every order for a stock in a replicated log
and match it in one deterministic in-memory program. Standbys replay the same
log, so a crash loses nothing. Log numbers and client IDs expose repeats."

**Expect these follow-ups:**

- _Why not lock in a database?_ One stock's lock holds through a disk write,
  which caps it near 500 a second at 2 ms each.
- _Can the matcher be multithreaded?_ Across stocks yes. Within one stock, the
  order of events would no longer be fixed.

## Self-check

<details>
<summary>The busiest stock grows to 50,000 messages a second. Why can you not give it two matchers?</summary>

Two matchers would each hold part of the book or race on one, and the result of
an order depends on all earlier ones. At 1 µs a message, one core still handles
1,000,000 a second, so it uses 5%. The pressure is on the log, which can put
many waiting messages into one disk write.

</details>

<details>
<summary>A developer adds "cancel orders older than one day" by reading the server clock inside the matcher. What breaks?</summary>

Standbys and replays read a different time, so they can cancel different orders
and reach different books. A timer outside should append a "cancel" or "time is
now" message to the log, and the matcher acts only on messages.

</details>

<details>
<summary>The exchange now promises answers within 100 µs. Which step of Solution 2 rules it out first?</summary>

Waiting for a majority to store the order, 1,000 µs, is ten times the target,
and one 250 µs network hop already breaks it. You need confirmation from memory
on a nearby machine and a faster network path, which is Solution 3. You then
accept the risk of losing both at once.

</details>

## Related

- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — how
  the log keeps one order across servers.
- [CQRS and Event Sourcing](../data-and-storage/cqrs-and-event-sourcing.md) —
  the log as the truth, and views built from it.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — how
  an old leader is kept from acting.
- [Design a Payment System](./payment-system.md) — money and retries where a
  mistake costs money.

## Sources

[^nigito]:
    Nigito, Brian (Jane Street). "How to Build an Exchange." Jane Street tech
    talk, 2017, transcript.
    <https://www.janestreet.com/tech-talks/building-an-exchange/>

[^cme]:
    CME Group. "CME Globex Matching Algorithm Steps." CME Group Client Systems
    Wiki. Accessed December 2026.
    <https://cmegroupclientsite.atlassian.net/wiki/spaces/EPICSANDBOX/pages/457218521>

[^fowler]:
    Fowler, Martin. "The LMAX Architecture." martinfowler.com, 2011.
    <https://martinfowler.com/articles/lmax.html>

[^iex]:
    Investors Exchange (IEX). "IEX TOPS Specification," version 1.66, 2021. Data
    types and transport protocol options. Accessed December 2026.
    <https://storage.googleapis.com/assets-bucket/exchange/assets/IEX%20TOPS%20Specification%20v1.66.pdf>

[^risk]:
    US Code of Federal Regulations. "17 CFR 240.15c3-5, Risk management controls
    for brokers or dealers with market access." Accessed December 2026.
    <https://www.law.cornell.edu/cfr/text/17/240.15c3-5>

[^nyse]:
    US Securities and Exchange Commission. "In the Matter of New York Stock
    Exchange LLC, and NYSE Euronext," Release No. 34-67857, 2012.
    <https://www.sec.gov/files/litigation/admin/2012/34-67857.pdf>

[^coloc]:
    US Securities and Exchange Commission. "Concept Release on Equity Market
    Structure," Release No. 34-61358, section IV.B.2.a, 2010.
    <https://www.sec.gov/files/rules/concept/2010/34-61358.pdf>

[^halts]:
    US Securities and Exchange Commission, Investor.gov. "Stock Market Circuit
    Breakers." Accessed December 2026.
    <https://www.investor.gov/introduction-investing/investing-basics/glossary/stock-market-circuit-breakers>

[^pg-lock]:
    The PostgreSQL Global Development Group. "Explicit Locking," section
    "Row-Level Locks." PostgreSQL 18 Documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^pg-commit]:
    The PostgreSQL Global Development Group. "Asynchronous Commit." PostgreSQL
    18 Documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/18/wal-async-commit.html>

[^raft]:
    Ongaro, Diego, and John Ousterhout. "In Search of an Understandable
    Consensus Algorithm (Extended Version)." Sections 2 and 5, 2014.
    <https://raft.github.io/raft.pdf>

[^aeron]:
    Adaptive. "Replicated State Machines." Aeron documentation. Accessed
    December 2026.
    <https://aeron.io/docs/cluster-quickstart/replicated-state-machines>

[^demikernel]:
    Zhang, Irene, et al. "The Demikernel Datapath OS Architecture for
    Microsecond-scale Datacenter Systems." SOSP 2021, section 7.4.
    <https://doi.org/10.1145/3477132.3483569>, read in the first author's copy
    <https://irenezhang.net/papers/demikernel-sosp21.pdf>

[^kafka]:
    Apache Software Foundation. "Design," sections on replication. Apache Kafka
    4.4 Documentation. Accessed December 2026.
    <https://kafka.apache.org/44/design/design/>
