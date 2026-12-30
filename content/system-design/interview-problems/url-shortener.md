---
title: Design a URL Shortener
summary:
  Turn a long link into a short code and send every visitor on. The hard parts
  are making codes without collisions and answering a hundred reads per write.
type: problem
status: reviewed
tags: [caching, databases, partitioning, http, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../core-concepts/caching.md
---

# Design a URL Shortener

## TL;DR

- Give each link a **random seven-character code**, saved with an "insert only
  if this code is unused" write. A clash is rare, and you fix it by drawing
  again.
- Keep the links in a **key-value store** spread over many machines, with a
  cache in front, because every read is one lookup by one key.
- Answer with a **302 redirect**, not a 301, so a link can still be counted and
  switched off after people have used it.
- The deciding requirement is safety: codes must not reveal other links, and a
  bad link must stop working within a minute.
- If links never need to be switched off and speed everywhere matters most,
  answer at the network's edge instead.

## The problem

"Design a service like the ones that turn a long web address into a short one.
Someone pastes a long URL and gets a short link; anyone who opens the short link
lands on the original page."

The service has two operations. **Create** takes a long URL and returns a short
one, such as `https://sho.rt/aZ3k9Qp`. The last part, `aZ3k9Qp`, is the _code_.
**Redirect** takes a code and tells the browser where to go.

Each looks easy alone. Together they pull in different directions:

- Codes must be **short**, and they must be **unique** across every machine that
  creates them. The simplest way to guarantee uniqueness is to count 1, 2, 3.
  But then anyone can count too, and visit everybody's links.
- Redirects should be **fast**, which argues for keeping copies of the answer
  close to the visitor. But a link that turns out to lead to a scam must **stop
  working**, and every copy has to hear about it.

## Requirements

**It must:**

- create a short link
- redirect a visitor
- let the owner choose the code if they want ("custom alias")
- count clicks per link
- let the service switch a link off

**How well.** These are givens of the exercise:

- 100 million new links a month, each opened 100 times on average.
- Links are kept for five years.
- We answer 99 of 100 redirects within 100 ms, measured at our servers.
- A switched-off link stops redirecting within one minute.
- Redirects matter more than creation. If something must fail, creating new
  links may pause, but existing links keep working.

**Out of scope:** user accounts, billing, and the pages that show click reports.

**Assumptions,** each worth saying aloud:

- _The 100 ms excludes the visitor's own network._ We control our servers, not
  the distance to them.
- _Two people who shorten the same URL get two different codes._ Each owner
  wants their own click count and may switch off their own link. One shared code
  would mix the two.
- _A click count may lag by a few minutes and lose a few clicks in a crash._ It
  is a report for the owner, not a bill, so it should never slow the visitor.
- _A link's target never changes after creation._ Then a copy of a link can only
  be wrong in one way: the link was switched off.

## Estimates

Each number below settles one decision.

**How many requests?** A month of 30 days has 30 × 86,400 = 2,592,000 seconds.

- Creates: 100,000,000 ÷ 2,592,000 ≈ 39 a second on average.
- Redirects: 100 times that, ≈ 3,860 a second.
- Traffic is not flat. We assume the busiest hour runs at five times the
  average, a guess to replace with a measurement: ≈ 193 creates and ≈ 19,300
  redirects a second.

_Decides:_ this is a read problem. Effort goes into redirects.

**How much data?** Five years is 60 months, so 60 × 100 million = 6 billion
links. A row holds the code, the long URL, the owner, two dates, and a status.
We allow 500 bytes for it, because most URLs are around a hundred characters and
a few are far longer. 6 billion × 500 bytes = 3 TB, before copies and indexes.

_Decides:_ the data fits on one large disk, but not in one machine's ordinary
memory.

**How long is a code?** We use the 62 characters `a–z`, `A–Z`, `0–9`: they need
no escaping in a URL. This is called _base62_. A code of _n_ characters has 62ⁿ
possible values.

| Length | Possible codes | Share used by 6 billion links | A random guess finds a link |
| ------ | -------------- | ----------------------------- | --------------------------- |
| 6      | 56.8 billion   | 10.6%                         | About 1 time in 9           |
| 7      | 3.52 trillion  | 0.17%                         | About 1 time in 587         |

_Decides:_ seven characters. Six would hold all the links, but one guess in nine
would open a stranger's. That risk is real: researchers tried random samples of
the five- and six-character codes of real shorteners. Behind them they found
shared files and private map directions[^six].

## Three solutions

All three share the redirect's last step, so it is worth settling first. The
server answers with a status code and a `Location` header, and the browser
follows it. Two codes are candidates. **301** means "moved permanently", and a
browser or proxy may store that answer and reuse it without asking us
again[^http]. **302** means "found, for now", and tells the client to keep using
the short link for future requests[^http].

A stored 301 is faster the second time, but we never see that visit, so we
cannot count it or stop it. Solutions 1 and 2 therefore use 302. Solution 3
makes the opposite bet on purpose.

### Solution 1 — One database and a counter

Use one relational database, such as
[PostgreSQL](../core-technologies/postgresql.md), and let it number the links. A
_sequence_ is a counter inside the database that hands every caller a different
number[^pg-seq], so two links can never get the same one.

**Creating a link:**

1. An application server receives the long URL and checks that it is a valid
   `http` or `https` address. Without that check, a "link" could carry a script.
2. It asks the sequence for the next number, say 125,000,000.
3. It writes that number in base62, as you would convert decimal to binary but
   with 62 digits. The result is the code.
4. It inserts the row and returns the short link. If a custom alias already uses
   that code, the insert fails, and the server takes the next number.

**Opening a link:** the server finds the code by primary key. The database keeps
that column sorted, so it can find one row without reading the others. The
server answers 302 with the long URL.

```mermaid
flowchart TD
    accTitle: One database and a counter
    accDescr: Visitors and creators reach application servers through a load balancer. The servers write to a primary database that also holds the counter, and read from a replica of it.
    V[Visitors and creators] --> L[Load balancer]
    L --> A[Application servers]
    A -->|create, next number| P[(Primary database)]
    A -->|open a link| R[(Read replica)]
    P -->|copies changes| R
```

_Figure: Behind the load balancer there are only application servers and
databases. The primary is the only place a number can come from, which is both
the guarantee and the bottleneck._

The _load balancer_ spreads requests over identical application servers, so one
can fail unnoticed. The _read replica_ is a second copy of the database that
answers reads and can take over if the primary dies (see
[Replication](../core-concepts/replication.md)).

**Is one machine enough?** Suppose the worst: nothing useful is in memory, and
each redirect costs two disk reads, one for the index and one for the row. That
is 2 × 19,300 = 38,600 reads a second. You can configure one cloud SSD volume
for up to 80,000[^ebs]. So it fits, with roughly half to spare.

- **Good at:** simplicity. Two numbers never give the same code, codes are as
  short as they can be, and a small team can run it.
- **Costs:** the codes are a sequence. With the digits in the order `a–z`,
  `A–Z`, `0–9`, number 125,000,000 becomes `iCEnc`, and the next person's link
  is `iCEnd`. Anyone can step through them. Create one link today and one
  tomorrow, and the gap tells you how many links the service makes in a day.
- **Breaks when:** the primary fails. Creation stops until a replica takes over.
  Growth is the other limit: past one machine's disk, the table must be
  [split across machines](../core-concepts/sharding.md).

### Solution 2 — Random codes in a key-value store, with a cache

Drop the counter. Each application server draws seven random characters itself,
so no central machine has to be asked. Use a cryptographic random generator: an
ordinary one can be predicted from its past output, which would bring back the
guessing problem.

Two servers can now draw the same code, and the store settles it. A _key-value
store_ finds each item by one key, and it spreads the items over many machines
by that key. [DynamoDB](../core-technologies/dynamodb.md) is one. It fits
because we never search or join. We only ever ask "what is behind this code?"

**Creating a link:**

1. The server validates the URL and draws a code.
2. It writes the item with a condition: succeed only if no item has this key.
   DynamoDB checks and writes as one step[^ddb-cond], so of two servers with the
   same code, exactly one wins.
3. If the store refuses the write, draw again. When the store is at its fullest,
   this happens once in about 587 creations, and twice in a row about 3 times in
   a million. So chance almost never reaches a retry limit of five.

A custom alias is the same conditional write with the owner's word as the key.
Here a refusal is an answer, not a retry: "that name is taken".

**Opening a link** goes through a _cache_, a small in-memory copy of the links
people are using now. [Redis](../core-technologies/redis.md) is a common choice.

```mermaid
sequenceDiagram
    accTitle: Opening a link through the cache
    accDescr: The application server asks the cache for the code. On a miss it reads the store and saves the answer in the cache only if the key is still absent. It answers the visitor with a 302 and afterwards queues a click event.
    participant V as Visitor
    participant A as App server
    participant C as Cache
    participant S as Store
    V->>A: GET /aZ3k9Qp
    A->>C: get aZ3k9Qp
    C-->>A: not there
    A->>S: read aZ3k9Qp
    S-->>A: long URL, active
    A->>C: save if absent, 1 hour
    A-->>V: 302 to the long URL
    A-)A: queue a click event
```

_Figure: The store is read only when the cache has no answer, and the visitor
never waits for the click to be counted._

**How big is the cache?** We assume most clicks go to links made in the last
week, because a link is mostly opened when it is posted. That is 100 million ÷
30 × 7 ≈ 23 million links. At 500 bytes each, that is about 12 GB, which one
machine holds. If the assumption is wrong the cache still gives right answers,
only fewer of them, so measure the share of reads it answers and resize.

**Switching a link off** is where a cache can hurt: it may keep serving the old
answer. Two rules prevent that.

1. Mark the link `blocked` in the store first, since the store is the truth.
   Then write `blocked` over the cached copy. The visitor gets **410 Gone**, the
   status for something removed on purpose[^http].
2. Fill the cache only if the key is _absent_. Without this, a server that read
   "active" a moment before the block could save its old answer on top of
   `blocked`. The scam would then live on for an hour.

```mermaid
sequenceDiagram
    accTitle: A block races a cache fill
    accDescr: A server reads the link as active. Before it saves that answer, the link is blocked in the store and in the cache. The late save asks for an absent key, so the cache refuses it and keeps the blocked entry.
    participant A as App server
    participant C as Cache
    participant S as Store
    participant B as Block request
    A->>C: get aZ3k9Qp
    C-->>A: not there
    A->>S: read aZ3k9Qp
    S-->>A: active
    B->>S: mark blocked
    B->>C: write blocked
    A->>C: save active if absent
    C-->>A: refused, key exists
```

_Figure: The late save finds an entry, so the old answer never replaces the
block._

The rule protects later visitors only. This server still sends its own visitor
to the scam, because it read "active" before the block.

If the cache write fails, the server retries the block until it succeeds. The
one-hour lifetime is only a backstop, for a copy that no retry reached.

**Counting clicks.** After answering, the server puts a small event ("this code,
this time") on a [message queue](../core-concepts/message-queues.md). A queue is
a buffer that holds messages until another program processes them. That program
adds the events up and writes totals. Suppose you added one to a counter in the
store on every click instead. You would turn 19,300 reads a second into 19,300
writes, many on the same popular link.

- **Good at:** growing and surviving. No machine is special, so losing one stops
  nothing, and more data means more machines of the same kind.
- **Costs:** a cache and a queue to run, and care around switching links off.
- **Breaks when:** the cache dies and every redirect reaches the store at once.
  You must size the store for that (see [Failure modes](#failure-modes)).

### Solution 3 — Numbered blocks, answered at the edge

This design puts speed for visitors everywhere above control. A _content
delivery network_ ([CDN](../networking-and-security/cdn.md)) is a fleet of
servers in many cities that store copies of answers. A visitor in Tokyo is
answered from Tokyo, not from our data center an ocean away.

**Creating a link** uses a counter again, without its two weaknesses:

1. Each application server takes a whole
   [_block_ of 10,000 numbers](../data-and-storage/unique-id-generation.md#ticket-servers-and-ranges)
   from the counter at once and then hands them out from its own memory. At 193
   creates a second, the whole fleet needs a new block about every 52 seconds,
   so a short outage of the counter usually goes unnoticed.
2. Before converting a number to base62, the server scrambles it. It multiplies
   the number by a fixed secret number and keeps the remainder after dividing by
   62⁷. If the multiplier shares no factor with 62, different numbers below 62⁷
   always give different outputs. So two numbers still never clash, and
   neighbors no longer look alike. Only a custom alias can already hold a code,
   as in Solution 1. A toy version multiplies by 37 and keeps the remainder
   after dividing by 100, so 1, 2, and 3 become 37, 74, and 11.

**Opening a link:**

```mermaid
flowchart TD
    accTitle: Redirects answered at the edge
    accDescr: A visitor reaches the nearest edge server. If it has a stored answer it redirects at once. Otherwise it asks the origin, which reads the store, and keeps the answer for next time.
    V[Visitor] --> E{Nearest edge server has the answer?}
    E -->|yes| D[Redirect at once]
    E -->|no| O[Our servers]
    O --> S[(Key-value store)]
    O -->|answer, may be stored| E
```

_Figure: Until the stored copy expires, only the first visitor in each city pays
for the trip to our servers._

The answer is a 301 with an explicit lifetime of, say, one day. So the edge
servers and the visitor's own browser may both reuse it.

- **Good at:** speed. A packet from California to the Netherlands and back
  [takes about 150 ms](../core-concepts/numbers-to-know.md#the-latency-ladder),
  and a nearby server avoids the trip. Popular links also stop loading our
  servers.
- **Costs:** control. You can delete edge copies on command, but not a copy in a
  visitor's browser, and that copy answers without telling us. You must count
  clicks from the CDN's logs, and you never see repeat visits.
- **Breaks when:** a link must die quickly. Mara opens a scam link at 09:00, and
  we switch it off at 09:05 and delete the edge copies. Her browser may still
  follow it until 09:00 the next day. The scramble is also weak: someone who
  creates a few links and knows their order can work out the multiplier. In the
  toy version, each code is 37 after the one before it, wrapping around at 100.
  So do not rely on it for private links.

## Comparison

| Requirement                | 1. Counter in one database            | 2. Random codes, store and cache     | 3. Blocks and the edge                     |
| -------------------------- | ------------------------------------- | ------------------------------------ | ------------------------------------------ |
| Unique codes               | Always, from the counter              | Always, after a rare retry           | Always, from the blocks                    |
| Codes reveal other links   | Yes: add one                          | No pattern, and 1 guess in 587 hits  | Hidden from a glance, not from an attacker |
| 19,300 redirects a second  | Fits one machine, about half to spare | Fits, and grows by adding machines   | Mostly never reaches us                    |
| Off within one minute      | Yes, once the replica catches up      | Yes: block the store, then the cache | No: browsers keep their copy               |
| Counting clicks            | Every click                           | Every click, minus a crash's losses  | Repeat visits are missed                   |
| Speed for distant visitors | One long round trip                   | One long round trip                  | Fast after the first visit in a city       |
| Losing one machine         | Creation stops until a failover       | Nothing stops                        | Nothing stops until the blocks run out     |
| Parts to run               | Database, replica                     | Store, cache, queue                  | Store, counter, CDN rules, log processing  |

## Recommendation

**Pick Solution 2.** Two requirements decide it. A bad link must stop within a
minute, which rules out answers stored in browsers, and so Solution 3. Codes
must not lead to other people's links, which rules out a plain counter, and so
Solution 1. Load does not decide anything here, because one database would have
carried it.

**Choose differently when:**

- **The service is internal, and every user may see every link.** Then guessable
  codes harm nobody, and Solution 1 is a week of work instead of a system to
  operate. Start there.
- **Links are public, permanent, and never switched off**, such as codes printed
  on products. Then a stored answer can never be wrong, and Solution 3 is the
  fastest.
- **Visitors are far away but control still matters.** Run Solution 2 in several
  regions. A code never changes meaning, so copies in other regions are easy to
  keep (see [Multi-Region Architecture](../reliability/multi-region.md)).

## Failure modes

- **The cache is lost.** All 19,300 redirects a second reach the store. One
  DynamoDB partition, the unit it spreads data over, serves 3,000 read units a
  second. One unit buys two reads that may be slightly stale[^ddb-part]. So the
  load needs 19,300 ÷ 2 ÷ 3,000, rounded up, which is at least four partitions.
  Keep that capacity, or a cache failure becomes an outage.
- **One link goes viral.** Every request asks for the same key, so more machines
  do not help. The cache absorbs it, and a copy held for a few seconds in each
  application server's memory helps further. That copy must expire well inside
  the one-minute limit for switching off.
- **A popular link expires from the cache.** Thousands of requests miss in the
  same instant and all go to the store: a
  [cache stampede](../reliability/cache-stampede.md). Let one request per server
  fetch the answer while the others wait for it.
- **Someone scans random codes.** Each miss would cost a store read. Remember
  "no such code" in the cache for a few seconds, and
  [limit requests](../reliability/rate-limiting.md) per address.
- **The queue is down.** Redirects continue and clicks are lost or held briefly
  in memory. That is the order of importance we agreed on.

## In an interview

**Open with** three questions, because the answers pick the design: How many
links and clicks? Must a link be switched off quickly? Is it a problem if
someone guesses a link?

**Then go in this order:**

1. the two operations
2. the read-to-write ratio
3. the code length with its arithmetic
4. how codes stay unique
5. the redirect path
6. and only then the cache

**Say it in one breath:** "It's a hundred reads per write and always one lookup
by key. So I'll store random seven-character codes in a key-value store with a
conditional insert and put a cache in front. I'll return a 302, so I can still
count clicks and kill a bad link."

**Expect these follow-ups:**

- _Why not hash the long URL and keep the first seven characters?_ The same URL
  would always give the same code, so two owners would share one link, its
  counts, and its off switch. Cutting a hash short also brings clashes back, so
  you need the same "insert if unused" check and gain nothing.
- _301 or 302?_ It decides who controls the link after the first visit: the
  browser, or you.
- _Six characters or seven?_ Both fit the data. Seven makes guessing 62 times
  harder.
- _How do you stop spam?_ Check the target against a blocklist at creation, and
  again later, because a harmless page can turn harmful after someone shortens
  it.

## Self-check

<details>
<summary>Why does the cache save a link only "if absent", instead of always?</summary>

A server may read "active" from the store, pause, and write to the cache after
someone else marks the link `blocked`. A plain write would replace `blocked`
with the old answer. "Only if absent" makes the late write do nothing.

</details>

<details>
<summary>The service grows to 60 billion links. Is seven characters still enough?</summary>

For uniqueness, yes: 60 billion of 3.52 trillion codes is 1.7%, so one creation
in 59 needs a second try. For privacy it is weaker: one guess in 59 now finds a
link. Eight characters make guessing 62 times harder again.

</details>

<details>
<summary>The interviewer removes "switch off within a minute". What changes?</summary>

The strongest argument against stored redirects is gone. If speed matters more
than exact click counts, a 301 with a lifetime, answered by a CDN, becomes the
better design.

</details>

<details>
<summary>Why is the click counted after the visitor has been answered?</summary>

The visitor gains nothing from the count, so making them wait for it only adds
time and one more part that can fail. The price is that a crash between the
answer and the event loses that click, which the requirements allow.

</details>

<details>
<summary>What does scrambling a counter protect against, and what not?</summary>

It hides the order from someone looking at a few codes, and keeps the guarantee
that no two are equal. It is not a secret. The scramble is simple arithmetic, so
a person who knows some inputs and outputs can recover it.

</details>

## Related

- [Unique ID Generation](../data-and-storage/unique-id-generation.md) —
  counters, blocks, and random identifiers compared in depth.
- [Caching](../core-concepts/caching.md) — how the read path in Solution 2 works
  and how a cache goes stale.
- [CDNs and Edge Servers](../networking-and-security/cdn.md) — what Solution 3
  stores at the edge and how it is purged.
- [Numbers to Know](../core-concepts/numbers-to-know.md) — the estimating method
  used above.
- [One Key Gets Most of the Traffic. What Do You Do?](./hot-key.md) — the viral
  link as a question of its own.
- [Design a Key-Value Store](./key-value-store.md) — how the store behind the
  codes spreads and copies data.

## Sources

[^six]:
    Georgiev, Shmatikov. "Gone in Six Characters: Short URLs Considered Harmful
    for Cloud Services." 2016. <https://arxiv.org/abs/1604.02734>

[^http]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, sections 15.4.2,
    15.4.3, and 15.5.11, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9110.html>

[^pg-seq]:
    PostgreSQL Global Development Group. "CREATE SEQUENCE." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/sql-createsequence.html>

[^ebs]:
    Amazon Web Services. "Amazon EBS General Purpose SSD volumes." Amazon EBS
    User Guide.
    <https://docs.aws.amazon.com/ebs/latest/userguide/general-purpose.html>

[^ddb-cond]:
    Amazon Web Services. "DynamoDB condition expression CLI example." Amazon
    DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html>

[^ddb-part]:
    Amazon Web Services. "Best practices for designing and using partition keys
    effectively in DynamoDB." Amazon DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html>
