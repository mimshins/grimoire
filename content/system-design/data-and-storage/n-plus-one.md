---
title: The N+1 Problem
summary:
  One query for a list, then one more for each item in it. It hides in the code,
  stays cheap in development, and costs a round trip per row in production.
type: concept
status: reviewed
tags: [databases, performance, sql, latency]
last-verified: 2026-12-30
aliases: [N+1 query problem, N+1 selects, N+1 queries]
terms:
  Lazy loading: "#lazy-loading"
  Eager loading: "#eager-loading"
  DataLoader: "#dataloader"
  Batch endpoint: "#between-services"
requires:
  - ../core-concepts/data-modeling.md
---

# The N+1 Problem

## TL;DR

- Code loads a list with one query and then touches a related record on each
  item. The data layer sends one more query per item, which makes _N_ + 1 in
  all.
- The cost is _N_ + 1 round trips, one after another. With ten rows on a laptop
  that is nothing, but a thousand rows at 1 ms per round trip is a second.
- The fixes load the related data in a fixed number of queries. You can use a
  join, the ORM's eager loading, a batched `WHERE id IN (…)`, or a DataLoader
  that collects the keys of many GraphQL resolvers into one batch.
- Each fix has its own edge. A join multiplies rows, an `IN` list has a length
  limit and needs an index, and eager loading can fetch data nobody reads.
- Find it by counting queries per request in tests, logs, and traces. Reading
  the code is a poor way to find it.

## Why it matters

Here is a list page, written with an object-relational mapper (ORM):

```python
orders = Order.objects.order_by("-placed_at")[:50]  # 1 query
for order in orders:
    print(order.customer.name)  # 1 query per order
```

Nothing in the loop looks like a database call, because `order.customer` reads
like a field. But the customer was never loaded, so the ORM fetches it on first
use, once per order[^django-qs]. The page sends 51 queries.

On a laptop, with ten seeded orders and the database on the same host, that is
11 fast queries and the page feels instant. In production every page is full and
the database is a network hop away. The code did not change, but the data and
the distance did. So the problem ships, and you cannot see it in the code or on
the machine where you write it.

## How it works

### Lazy loading

An ORM maps each row to an object and each foreign key to a property. With _lazy
loading_, the ORM fetches the related object when you first read the property,
not when it loads the parent. That is a sensible default for one object, because
the ORM fetches nothing you do not use. In a loop, it causes the problem. The
Rails guide counts it on its own example: ten records and their related records
take 1 + 10 = 11 queries[^rails].

The same shape hides in a template partial per row, a serializer per object, or
a GraphQL resolver per item
([GraphQL](../core-concepts/api-design.md#three-styles-of-contract)).

### The cost model

Each query pays at least one round trip between the application and the
database, and the queries in a loop run one after another. Before you count the
database's own work, N+1 therefore costs (_N_ + 1) × round trip. Every fix costs
1 or 2 × round trip, whatever _N_ is. The round trip sets the slope. The classic
latency ladder puts one within a datacenter at half a millisecond
([Numbers to Know](../core-concepts/numbers-to-know.md#the-latency-ladder)), and
it grows with distance. Ten items at 0.2 ms is 2.2 ms.

```figure
name: query-timeline
alt:
  A request timeline on a fixed scale of 0 to 1,100 milliseconds. Under N+1 the
  bar of queries grows in proportion to the number of items and to the round
  trip. A join, a batched IN, and a DataLoader stay at one or two queries.
items: 50
latency: 1
strategy: n1
guide:
  - "**Each cell** is one query sent. The first, in phosphor, loads the list.
    Amber cells load related data, and a cyan cell is a join that loads both."
  - "**The bar** is the same queries on a time axis that never rescales, so
    its length is the request's database time."
  - "**The table** gives every strategy at these settings. The model counts
    only round trips, run one after another, and no execution time."
  - "Try N+1 at 200 items, then move the round trip from 0.2 ms to 5 ms. Then
    switch to batched IN and watch the bar collapse to two cells."
```

_Figure: Under N+1 the bar grows with the item count and again with the round
trip. Every fix stays at one or two queries, so distance barely matters._

The figure opens with 50 items and a 1 ms round trip. There N+1 takes 51 ms,
against 2 ms for a batched `IN`. With 200 items and a 5 ms round trip, N+1 takes
1,005 ms, against 10 ms for the batch. The longer round trip slowed both by the
same factor of five, but the longer list slowed only N+1.

### Joins

The most direct fix asks for the parent and the related row in one query,
`orders JOIN customers ON customers.id = orders.customer_id`, which takes one
round trip. It fits a _single-valued_ relation, such as each order's one
customer. Across a _many_ relation it multiplies rows: an order with four line
items comes back as four rows, and each row repeats the order. Django limits
`select_related` to foreign-key and one-to-one relations to avoid exactly that
larger result set[^django-qs].

### Eager loading

With _eager loading_, you tell the ORM up front which relations the code will
touch. It then loads them with the parents instead of one by one. Rails' Active
Record and Django both offer it in two forms, a join and a separate query per
relation:

| ORM    | One query, with a join                     | A second query per relation    | Chooses for you               |
| ------ | ------------------------------------------ | ------------------------------ | ----------------------------- |
| Rails  | `eager_load` (a `LEFT OUTER JOIN`)[^rails] | `preload`[^rails]              | `includes`, per query[^rails] |
| Django | `select_related`[^django-qs]               | `prefetch_related`[^django-qs] | —                             |

Rails' guide shows its 11-query example falling to 2 queries with `includes`, or
to 1 with `eager_load`[^rails]. Django's `prefetch_related` stitches its results
together in Python, which is how it handles the many-valued relations that
`select_related` cannot[^django-qs].

### Batching with IN

If you write the second-query form by hand, it is two statements:

```sql
SELECT id, customer_id, total FROM orders ORDER BY placed_at DESC LIMIT 50;
SELECT id, name FROM customers WHERE id IN (17, 42, 93 /* … the ids above */);
```

That is two round trips instead of _N_ + 1, and the application matches
customers to orders by id. `preload` generates this in the Rails guide's
example[^rails], and Django's prefetch does the same in most cases[^django-qs].

### DataLoader

GraphQL makes the problem structural. A query for posts and their authors runs
the author resolver once per post. No resolver sees the whole list, so none of
them can write the `IN` query. The GraphQL documentation calls this the N+1
problem and points to batching with a tool such as DataLoader[^graphql-perf].

_DataLoader_ is a small library from the GraphQL project[^dataloader]. Each
resolver calls `loader.load(id)` and gets a promise. The loader collects every
`load` made in one tick of the
[event loop](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#the-event-loop).
Then it calls a batch function that you write, once, with all the keys. That
function must return values in the same order and number as the keys. A
memoizing cache means that a key asked for twice in one request loads only
once[^dataloader].

```mermaid
sequenceDiagram
    accTitle: DataLoader turns many loads into one query
    accDescr: Three author resolvers each ask the loader for an author id. At the end of the tick the loader sends one query for the two distinct ids and hands each resolver its result.
    participant R as Author resolvers
    participant L as DataLoader
    participant D as Database
    R->>L: load(7)
    R->>L: load(9)
    R->>L: load(7)
    Note over L: end of the tick
    L->>D: authors WHERE id IN (7, 9)
    D-->>L: two rows
    L-->>R: three results, in order
```

_Figure: The resolvers still ask one at a time. The loader waits for the tick to
end and sends one query for the distinct keys._

The rule about order matters at the step where two rows come back. The database
may return author 9 before author 7. If the batch function passes the rows on
like that, posts by author 7 show the name of author 9, and nothing reports an
error. So the function has to put the rows back in the order of the keys.

That cache is not a shared cache like [Redis](../core-technologies/redis.md).
You create a new loader when a request begins, because a loader shared between
users could show one user's data to another[^dataloader].

### Between services

The same loop appears between services: an order service calls the user service
once per order. Sentry calls this "N+1 API calls" and suggests letting the
endpoint accept a list of ids, such as `/books?id=78&id=89`[^sentry-api]. That
is a _batch endpoint_, one call that takes many keys. Sending the single calls
in parallel hides the latency but not the load. The callee still serves _N_
requests, and the caller waits for the slowest
([Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md#what-fan-out-costs)).
_Request aggregation_ at a gateway saves the client's round trips
([API Gateway](../core-technologies/api-gateway.md#aggregation-and-backends-for-frontends)).
Without batch endpoints behind it, though, the gateway just runs the loop
instead.

### Finding it

N+1 is hard to see in code and easy to see in counts. Measure queries per
request, and look for one statement repeated with different ids.

- **In tests.** Django's `assertNumQueries` fails a test when a function runs a
  different number of queries than expected[^django-test].
- **In development.** The Bullet gem watches a Rails application's queries and
  says when to add eager loading[^bullet]. Rails' `strict_loading` turns any
  lazy load into an error or a log line[^rails].
- **In production.** A query log shows one `SELECT … WHERE id = ?` dominating a
  request, and a trace shows a staircase of identical short spans
  ([Distributed Tracing](../operations/distributed-tracing.md#reading-a-trace)).

## Trade-offs

| Fix                    | Round trips | Rows sent                       | Fits when                                              |
| ---------------------- | ----------- | ------------------------------- | ------------------------------------------------------ |
| Join                   | 1           | One per child, parent repeated  | The relation is single-valued, or the children are few |
| Second query with `IN` | 2           | Each row once                   | The relation is many-valued, or the parents are paged  |
| DataLoader             | 1 per level | Each distinct key once          | Resolvers load data independently, as in GraphQL       |
| Batch endpoint         | 1 per hop   | Each item once                  | The related data lives in another service              |
| Denormalized copy      | 0           | Copied into the parent at write | The read is hot, the related data rarely changes       |

For a list page in an ORM, start with the second query. It costs one round trip
more than a join, and in return no parent repeats and `LIMIT` counts parents.
Prefer the join for a single-valued relation, where neither problem occurs.

The last row trades read cost for keeping copies in step
([Data Modeling](../core-concepts/data-modeling.md#denormalization)).

### The opposite mistake

Loading everything up front is its own failure.

- **Rows that multiply.** Joining two many-relations at once returns every
  pairing. Four line items and three shipments make twelve rows for one order,
  where one query per relation returns seven in all.
- **A graph nobody reads.** A default that preloads five relations runs them on
  every page, even on pages that show only the parent. Django advises against
  `select_related()` with no arguments, which follows every non-null foreign
  key[^django-qs]. Bullet reports unused eager loading[^bullet].

The goal is not the fewest queries. You want a query count that does not depend
on _N_, for exactly the data the code uses.

## Failure modes

- **A loop inside a loop.** You load orders, then each order's line items, then
  each line item's product, which is 1 + _N_ + _N_ × _M_ queries. Fixing only
  the outer relation still leaves _N_ × _M_, so preload every level the code
  walks.
- **A fix that changes the answer.** This is worse than a slow page, because the
  page is now fast and wrong. A join returns a parent once per child, so
  counting or paging over joined rows counts children. For example, `LIMIT 50`
  on the joined rows of orders with four items each returns 12 whole orders. An
  inner join also drops parents with no children, which Rails' `eager_load`
  avoids with a `LEFT OUTER JOIN`[^rails]. And two queries are two snapshots, so
  rows can change between the main query and the prefetch[^django-qs]. If a
  customer adds a line item at that moment, the page shows the old total beside
  the new list.
- **An `IN` list too long.** Databases cap the number of values or parameters a
  statement may carry. Oracle 19c allows at most 1,000 expressions in a list,
  and 26ai allows 65,535[^oracle]. By default, SQLite caps host parameters at
  999 before version 3.32.0 and 32,766 after[^sqlite]. Short of the cap, a huge
  list can be slow to parse or execute[^django-qs]. Chunk the ids, or, in
  [PostgreSQL](../core-technologies/postgresql.md), pass one array parameter
  with `id = ANY($1)`[^pg-arrays].
- **A batch query without an index.** `WHERE order_id IN (…)` is fast only if
  `order_id` has an index. Otherwise each batch scans the table. PostgreSQL does
  not index the referencing column of a foreign key automatically[^pg-fk]
  ([Database Indexing](../core-concepts/database-indexing.md)).

## In practice

- **DataLoader** is a JavaScript port of a "Loader" API written at Facebook in
  2010, which became part of the base of Facebook's GraphQL server[^dataloader].
- **Sentry** detects both forms from traces. One is more than about five
  sequential database spans with similar statements, over 50 ms in
  total[^sentry-db]. The other is ten or more simultaneous `GET` calls to one
  URL from a frontend or mobile app, over 300 ms in total[^sentry-api].

## Worked example

**The situation.** An admin page lists the 50 most recent orders. Each order
shows its line items, 4 on average, and each line item shows its product's name.
The code uses an ORM with lazy loading. These are the givens of the exercise:

- the development database holds 5 orders with 1 line item each, on the same
  machine, at 0.2 ms per round trip
- in production the round trip is 1 ms
- a planned move will put the database in another zone at 5 ms
- the page's budget for database time is 20 ms.

**Step 1 — Count the queries.** You send one query for the orders. Then you send
one per order for its line items (50), and one per line item for its product (50
× 4 = 200). That is 251 queries. In development it is 1 + 5 + 5 = 11 queries,
2.2 ms, so nobody notices. In production it is 251 ms at 1 ms per round trip,
more than twelve times the budget, and 1,255 ms after the move.

**Step 2 — Choose the fix.** One join across orders, line items, and products is
a single round trip. However, it returns 200 rows, each repeating its order. The
page's `LIMIT 50` would then cut rows, not orders. At 4 items each, that leaves
12 whole orders and part of a 13th. Preloading both levels keeps the paging
honest:

- Load the 50 orders.
- Load their line items `WHERE order_id IN (…)` with 50 ids.
- Load the products `WHERE id IN (…)` with at most 200 ids.

That is three queries, whatever the page size: 3 ms now, 15 ms after the move.

**Step 3 — Check the batch queries.** Each list has at most 200 ids, well under
Oracle's 1,000 and SQLite's older default of 999. The products query uses the
primary key. The line-items query needs an index on `line_items.order_id`. In
PostgreSQL the foreign key alone does not create one[^pg-fk], so add it, or the
one batch query scans the table.

**Step 4 — Keep it fixed.** A test renders the page and asserts three queries,
with Django's `assertNumQueries(3)` or the equivalent[^django-test]. Then the
next template change that reads a new relation fails the test instead of
production.

```chart
type: bar
title: Database round-trip time for one page of 50 orders
subtitle: Queries one after another; query execution time not included
unit: ms
labels:
  - "Lazy loading, 251 queries"
  - "Preload, 3 queries"
  - "One join, 1 query"
series:
  - name: 1 ms round trip
    values: [251, 3, 1]
  - name: 5 ms round trip
    values: [1255, 15, 5]
source: Model in `scripts/experiments/n-plus-one.ts`.
```

_Figure: Moving the database to a 5 ms round trip adds 1,004 ms to the lazy page
and 12 ms to the preloaded one._

**The result.** Three queries instead of 251 bring the page from 251 ms to 3 ms
of round trips. They keep it at 15 ms after the move. The fix did not make the
three queries themselves fast, because that is the indexes' job. It also still
loads all 200 line items even if the page shows only the first few.

## In an interview

**Bring it up when** a design lists things with related data, such as a feed
with authors or a GraphQL schema with nested types. Bring it up too when a
design calls a service per item.

**Say it in one breath:** "Loading the related data per item makes the request
cost N round trips, so I'll fetch it in one batch per relation — a join or an
`IN` query, or a DataLoader in the GraphQL layer — and keep the query count per
request fixed."

**Then name the cost:** larger queries that need indexes, and eager loading that
can fetch more than the page uses.

**Expect these follow-ups:**

- Join or a second query: which, and why? (Single- versus many-valued, paging.)
- What if the related data lives in another service?
- How would you catch a regression before production?
- What if the id list has 50,000 entries?

## Self-check

<details>
<summary>A list page sends 101 queries and takes 20 ms locally. Why can it take half a second in production with no code change?</summary>

Locally a round trip is about 0.2 ms, so 101 cost about 20 ms. At 5 ms per round
trip, the same 101 sequential queries cost 505 ms. That is before the database
does any work. The count was always the problem, and the distance made it
visible.

</details>

<details>
<summary>Why does Django's <code>select_related</code> refuse many-valued relations, and what does it offer instead?</summary>

A join across a many relation returns one row per child, repeating the parent
each time. `prefetch_related` runs a separate query per relation, usually with
`IN`, and joins the results in Python, so each row crosses the wire once.

</details>

<details>
<summary>You preloaded a relation with one <code>IN</code> query and the page got slower on large accounts. Name two likely causes.</summary>

The id list is long enough to be slow to parse or execute, or to hit the
database's limit. In that case, chunk it or pass it as one array parameter. Or
the preload fetches the relation for every item while the page reads it for only
a few. Then the old lazy loop fetched less, so load only what the page uses.

</details>

<details>
<summary>A service fetches 200 user profiles from another service, all in parallel, and its latency looks fine. Is there still a problem?</summary>

Yes. The callee serves 200 requests where one would do, and the caller holds 200
connections or streams. The response also waits for the slowest of the 200. A
batch endpoint that takes the 200 ids makes it one request.

</details>

## Related

- [API Design](../core-concepts/api-design.md) — GraphQL resolvers.
- [Database Indexing](../core-concepts/database-indexing.md) — fast batches.
- [Numbers to Know](../core-concepts/numbers-to-know.md) — round-trip times.
- [API Gateway](../core-technologies/api-gateway.md) — request aggregation.
- [PostgreSQL](../core-technologies/postgresql.md) — its read path and indexes.
- [Read Scaling](./read-scaling.md) — serving more reads once each is cheap.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — parallel calls.

## Sources

[^rails]:
    Ruby on Rails Guides. "Active Record Query Interface" — "Eager Loading
    Associations." Rails documentation, accessed 2026.
    <https://guides.rubyonrails.org/active_record_querying.html#eager-loading-associations>

[^django-qs]:
    Django Software Foundation. "QuerySet API reference" — `select_related()`
    and `prefetch_related()`. Django 5.2 documentation, 2025.
    <https://docs.djangoproject.com/en/5.2/ref/models/querysets/>

[^django-test]:
    Django Software Foundation. "Testing tools" — `assertNumQueries()`. Django
    5.2 documentation, 2025.
    <https://docs.djangoproject.com/en/5.2/topics/testing/tools/>

[^dataloader]:
    GraphQL Foundation. "DataLoader." README of the graphql/dataloader
    repository, accessed 2026. <https://github.com/graphql/dataloader>

[^graphql-perf]:
    GraphQL Foundation. "Performance" — "The N+1 Problem." GraphQL
    documentation, accessed 2026. <https://graphql.org/learn/performance/>

[^bullet]:
    Richard Huang. "Bullet." README of the flyerhzm/bullet repository,
    accessed 2026. <https://github.com/flyerhzm/bullet>

[^sentry-db]:
    Sentry. "N+1 Queries." Sentry documentation, accessed 2026.
    <https://docs.sentry.io/product/issues/issue-details/performance-issues/n-one-queries/>

[^sentry-api]:
    Sentry. "N+1 API Calls." Sentry documentation, accessed 2026.
    <https://docs.sentry.io/product/issues/issue-details/performance-issues/n-one-api-calls/>

[^oracle]:
    Oracle. "Expression Lists." Oracle Database SQL Language Reference, 19c and
    26ai.
    <https://docs.oracle.com/en/database/oracle/oracle-database/19/sqlrf/Expression-Lists.html>,
    <https://docs.oracle.com/en/database/oracle/oracle-database/26/sqlrf/Expression-Lists.html>

[^sqlite]:
    SQLite. "Limits In SQLite" — "Maximum Number Of Host Parameters In A Single
    SQL Statement." SQLite documentation, accessed 2026.
    <https://www.sqlite.org/limits.html>

[^pg-arrays]:
    PostgreSQL Global Development Group. "Row and Array Comparisons" —
    `ANY (array)`. PostgreSQL 18 documentation, 2025.
    <https://www.postgresql.org/docs/18/functions-comparisons.html>

[^pg-fk]:
    PostgreSQL Global Development Group. "Constraints" — "Foreign Keys."
    PostgreSQL 18 documentation, 2025.
    <https://www.postgresql.org/docs/18/ddl-constraints.html>
