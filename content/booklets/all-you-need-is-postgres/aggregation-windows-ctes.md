---
title: Aggregation, windows and CTEs
summary:
  How to summarize rows without losing them, what a window frame really covers,
  and nine query patterns that turn raw events into answers.
type: chapter
status: reviewed
tags: [postgresql, sql]
last-verified: 2026-12-30
chapter: 2
terms:
  ordered-set aggregate: "#an-average-hides-the-bad-evenings"
  grouping set: "#subtotals-and-two-kinds-of-null"
  window function: "#keep-the-rows-and-the-number"
  partition: "#keep-the-rows-and-the-number"
  peer: "#two-orders-in-third-place"
  window frame: "#the-frame-and-the-last-value-that-isnt"
  common table expression: "#a-ctes-name-and-its-cost"
  data-modifying CTE: "#write-and-read-in-one-statement"
  recursive CTE: "#follow-a-chain-of-unknown-length"
  top-N per group: "#marits-list"
  DISTINCT ON: "#where-is-everybody-right-now"
  deduplication: "#the-export-that-arrived-twice"
  running total: "#which-order-passed-the-target"
  gaps and islands: "#days-in-a-row"
  gap filling: "#the-hour-with-no-orders"
  sessionization: "#how-often-does-reception-go-downstairs"
  pivot: "#a-prep-sheet-with-columns"
  keyset pagination: "#the-next-page"
---

# Aggregation, windows and CTEs

## TL;DR

- `GROUP BY` gives you one row per group. A window function gives you the same
  numbers and keeps every row.
- With an `ORDER BY`, a window stops at the current row and its ties unless you
  say otherwise. That is why `last_value` seems broken.
- Postgres folds a CTE into the query around it if the CTE is non-recursive, has
  no side effects, and is referenced once. Otherwise it is computed separately.
- To cut events into sessions or shifts, compare each row with the one before
  it, mark the breaks, and count the marks.

## Why it matters

The message from Marit is short. _For every courier, the three slowest
deliveries of the past week, with order numbers. Before my eight o'clock call
tonight, if you can._

Marit runs courier operations, and next week she'll sit down with the couriers
who are having a hard time. She already has an average for each of them. It
doesn't help her when Emil asks which deliveries she means.

It sounds like five minutes of work, so you start with the slowest one:

```sql
SELECT courier_id, id, max(delivered_at - placed_at) AS took
FROM orders
WHERE status = 'delivered'
GROUP BY courier_id;
```

```text
ERROR:  column "orders.id" must appear in the GROUP BY clause or be used in
an aggregate function
```

Postgres is right to refuse. You asked for one row per courier, and a courier
has about 1,600 order numbers. You can take the `id` out, find each maximum, and
join the result back to `orders` to see which order it was. That's first place.
For second place you need the longest time below the longest time, joined back
again. For third place you do it once more, and by now you're hoping that Marit
never asks for the top ten.

There is a shorter way to say it. An order belongs on the list if fewer than
three deliveries by the same courier took longer. Here it is for two couriers,
Bas Berg and Emil Ek. In this book it is always 19:00 on 27 November 2026, so
the week starts at the same hour on the 20th:

```sql
WITH week AS (
  SELECT id, courier_id, delivered_at - placed_at AS took
  FROM orders
  WHERE status = 'delivered' AND placed_at >= timestamptz '2026-11-20 19:00+00'
)
SELECT a.courier_id, a.id, a.took
FROM week AS a
WHERE a.courier_id IN (1, 4)
  AND (SELECT count(*) FROM week AS b
       WHERE b.courier_id = a.courier_id AND b.took > a.took) < 3
ORDER BY a.courier_id, a.took DESC, a.id;
```

```text
 courier_id |   id   |   took
------------+--------+----------
          1 | 996817 | 01:12:00
          1 | 996633 | 01:05:00
          1 | 999199 | 01:05:00
          4 | 989678 | 01:13:00
          4 | 984964 | 01:05:00
          4 | 979794 | 01:03:00
          4 | 994051 | 01:03:00
(7 rows)
```

Emil has four rows. Two of his deliveries took 63 minutes, and each of them has
only two slower ones above it. The query did what we said, which wasn't quite
what Marit said.

It also compares every delivery with every other one by the same courier. For
all of this week's 19,422 deliveries that makes about 650,000 pairs. To find
them, Postgres reads the whole week again for each delivery, which comes to 377
million rows. For the whole year it's 1.5 billion pairs, and nobody would wait
for them. All we want to know is where each row stands among its neighbors, and
SQL has a way to ask that directly.

## How it works

### An average hides the bad evenings

Before the individual orders, let's do what `GROUP BY` is good at. Marit has 600
couriers and can't talk to all of them. Who was late most often? We'll call a
delivery late when it took more than an hour.

You could put that condition in `WHERE`, but then the punctual deliveries are
gone and you can't say how many there were. Thirteen late deliveries out of 43
is a bad week. Thirteen out of thirteen is a broken bike. `FILTER` applies a
condition to one aggregate and leaves the others alone:

```sql
SELECT c.id, c.full_name, count(*) AS deliveries,
       count(*) FILTER (WHERE o.delivered_at - o.placed_at > interval '1 hour')
         AS late
FROM orders AS o
JOIN couriers AS c ON c.id = o.courier_id
WHERE o.status = 'delivered'
  AND o.placed_at >= timestamptz '2026-11-20 19:00+00'
GROUP BY c.id
HAVING count(*) FILTER (
  WHERE o.delivered_at - o.placed_at > interval '1 hour') > 10
ORDER BY late DESC, c.id;
```

```text
 id  |  full_name   | deliveries | late
-----+--------------+------------+------
 505 | Bas Aksoy    |         43 |   13
 415 | Carmen Aksoy |         39 |   12
 235 | Emil Aksoy   |         36 |   11
 312 | Emil Conti   |         31 |   11
(4 rows)
```

There are three conditions here, and each one removes something else. `WHERE`
drops orders before anything is counted. `FILTER` hides orders from one
count.[^expr] `HAVING` drops whole couriers once the counts are known.[^queries]
If a condition could go in either `WHERE` or `HAVING`, put it in `WHERE`, so
that Postgres groups fewer rows.

`c.full_name` isn't in the `GROUP BY`, and Postgres accepts it anyway. `c.id` is
the primary key of `couriers`, so each group can have only one name.[^select]

Now look closer at Bas Aksoy. For a promise to customers you want a time that
nine out of ten deliveries meet, and no average will tell you that. Percentiles
do. They belong to the _ordered-set aggregates_, which need their input sorted,
and the order goes in `WITHIN GROUP`:

```sql
SELECT date_trunc('second', avg(delivered_at - placed_at)) AS mean,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY delivered_at - placed_at) AS median,
       percentile_disc(0.9) WITHIN GROUP (
         ORDER BY delivered_at - placed_at) AS p90
FROM orders
WHERE courier_id = 505 AND status = 'delivered'
  AND placed_at >= timestamptz '2026-11-20 19:00+00';
```

```text
   mean   |  median  |   p90
----------+----------+----------
 00:41:09 | 00:39:00 | 01:07:00
(1 row)
```

Promise his customers the mean plus fifteen minutes, and one in three will wait
longer than that. The time that nine out of ten deliveries meet is an hour and
seven.

Of the two functions, `percentile_disc` returns a value that really occurred,
while `percentile_cont` may interpolate between two neighbors.[^aggregates] For
a duration either is fine. For something you can't split, such as a menu item,
only the first makes sense.

### Subtotals and two kinds of NULL

Nadia, who closes the books, wants the week's orders and delivery fees by
vehicle, with a total underneath. You could run two queries and glue them
together with `UNION ALL`, which reads the table twice. Or you name several
groupings at once. Each is a _grouping set_, and Postgres computes them all in
one query. `ROLLUP (vehicle)` is short for two of them: by vehicle, and
everything together.[^queries]

```sql
SELECT c.vehicle, count(*) AS orders, sum(o.delivery_fee) AS fees
FROM orders AS o
LEFT JOIN couriers AS c ON c.id = o.courier_id
WHERE o.placed_at >= timestamptz '2026-11-20 19:00+00'
GROUP BY ROLLUP (c.vehicle)
ORDER BY c.vehicle;
```

```text
 vehicle | orders |   fees
---------+--------+----------
 bike    |   9652 | 19267.00
 car     |   3284 |  6615.00
 scooter |   6580 | 13033.00
         |  20406 | 40710.00
         |    890 |  1795.00
(5 rows)
```

Two rows have no vehicle, and they mean different things. One is the total,
where the column was left out of the grouping. The other is made of 890 orders
that never had a courier, most of them cancelled. Send this to finance, and
somebody will add the last two lines together.

`GROUPING` tells them apart. It returns 1 when the column isn't part of the
row's grouping set, and 0 when it is, even if the value is NULL:[^aggregates]

```sql
SELECT CASE WHEN GROUPING(c.vehicle) = 1 THEN 'all orders'
            ELSE coalesce(c.vehicle, 'no courier') END AS vehicle,
       count(*) AS orders, sum(o.delivery_fee) AS fees
FROM orders AS o
LEFT JOIN couriers AS c ON c.id = o.courier_id
WHERE o.placed_at >= timestamptz '2026-11-20 19:00+00'
GROUP BY ROLLUP (c.vehicle)
ORDER BY GROUPING(c.vehicle), c.vehicle;
```

```text
  vehicle   | orders |   fees
------------+--------+----------
 bike       |   9652 | 19267.00
 car        |   3284 |  6615.00
 scooter    |   6580 | 13033.00
 no courier |    890 |  1795.00
 all orders |  20406 | 40710.00
(5 rows)
```

Most of the 1,795.00 without a courier was refunded along with the orders. Tell
Nadia, or leave out the cancelled ones.

With two columns, the shorthand you choose decides which subtotals you get:

| You write                             | You get totals by                 |
| ------------------------------------- | --------------------------------- |
| `ROLLUP (vehicle, status)`            | both, vehicle, everything         |
| `CUBE (vehicle, status)`              | both, vehicle, status, everything |
| `GROUPING SETS ((vehicle), (status))` | vehicle, status                   |

`ROLLUP` fits columns that nest, such as year and month. `CUBE` doubles with
every column, so with more than two or three I'd write out the grouping sets
that somebody will read.

### Keep the rows and the number

Back to Emil. Marit would like his average next to each of his deliveries, to
see at a glance how far off the slow ones are. `GROUP BY` can't do it, because
it folds his 25 rows into one.

A _window function_ computes over a set of rows as an aggregate does, but it
writes the result on every row and removes none. `OVER` is what makes it one.
Inside the parentheses, `PARTITION BY` says which rows belong together, and each
such set is a _partition_.[^expr]

```sql
SELECT id, delivered_at - placed_at AS took,
       avg(delivered_at - placed_at) OVER (PARTITION BY courier_id) AS mean
FROM orders
WHERE courier_id = 4 AND status = 'delivered'
  AND placed_at >= timestamptz '2026-11-20 19:00+00'
ORDER BY took DESC, id
LIMIT 5;
```

```text
   id   |   took   |    mean
--------+----------+------------
 989678 | 01:13:00 | 00:37:55.2
 984964 | 01:05:00 | 00:37:55.2
 979794 | 01:03:00 | 00:37:55.2
 994051 | 01:03:00 | 00:37:55.2
 984171 | 01:01:00 | 00:37:55.2
(5 rows)
```

```mermaid
flowchart LR
  accTitle: GROUP BY and PARTITION BY on the same rows
  accDescr: Emil's 25 deliveries go through GROUP BY and become one row with the mean, or through PARTITION BY and stay 25 rows that each carry the mean.
  O[25 deliveries] --> G[GROUP BY courier_id]
  O --> W[OVER PARTITION BY courier_id]
  G --> A[1 row: the mean]
  W --> R[25 rows: each with the mean]
```

_Figure: Both compute the same mean, but only the window still knows the order
numbers._

The mean covers all 25 deliveries although only five are shown, since `LIMIT`
comes last. Windows are computed late too, after `WHERE`, `GROUP BY`, and
`HAVING`.[^queries] That has a consequence everybody meets within an hour of
learning about windows:

```sql
SELECT id FROM orders
WHERE row_number() OVER (PARTITION BY courier_id ORDER BY placed_at) <= 3;
```

```text
ERROR:  window functions are not allowed in WHERE
```

When `WHERE` runs, there is no window yet. To filter on one, compute it in a
subquery or a CTE, and put the `WHERE` outside.

### Two orders in third place

Three functions number the rows of a partition. They agree until two rows
compare equal in the window's `ORDER BY`. Such rows are _peers_, and Emil has a
pair of them:

```sql
SELECT id, delivered_at - placed_at AS took,
       row_number() OVER (ORDER BY delivered_at - placed_at DESC, id) AS n,
       rank()       OVER by_time AS rank,
       dense_rank() OVER by_time AS dense
FROM orders
WHERE courier_id = 4 AND status = 'delivered'
  AND placed_at >= timestamptz '2026-11-20 19:00+00'
WINDOW by_time AS (ORDER BY delivered_at - placed_at DESC)
ORDER BY took DESC, id
LIMIT 5;
```

```text
   id   |   took   | n | rank | dense
--------+----------+---+------+-------
 989678 | 01:13:00 | 1 |    1 |     1
 984964 | 01:05:00 | 2 |    2 |     2
 979794 | 01:03:00 | 3 |    3 |     3
 994051 | 01:03:00 | 4 |    3 |     3
 984171 | 01:01:00 | 5 |    5 |     4
(5 rows)
```

`rank` works like a race. Two runners share third place, and the next one is
fifth. `dense_rank` counts distinct times, so the next one is fourth.
`row_number` doesn't care about ties and never gives a number twice.

If the reader of the list expects exactly three lines, use `row_number`. Then
give it something to break ties with, as we did with `id`. Without that, Emil's
two orders can swap places between two runs, and somebody will report it as a
bug. If a tie should be visible, use `rank`, and warn people that three can mean
four.

The `WINDOW` clause at the bottom gives a definition a name. It saves you from
typing it twice, and from typing it slightly differently the second time.

### The frame, and the last value that isn't

Payroll wants to see Emil's delivery fees add up over the week. An aggregate
with an `ORDER BY` in its window does that. Here it is twice, once sorted by day
and once by the exact time:

```sql
SELECT id, placed_at::date AS day, delivery_fee AS fee,
       sum(delivery_fee) OVER (ORDER BY placed_at::date) AS by_day,
       sum(delivery_fee) OVER (ORDER BY placed_at, id
                               ROWS UNBOUNDED PRECEDING) AS by_order
FROM orders
WHERE courier_id = 4 AND status = 'delivered'
  AND placed_at >= timestamptz '2026-11-20 19:00+00'
ORDER BY placed_at, id
LIMIT 5;
```

```text
   id   |    day     | fee  | by_day | by_order
--------+------------+------+--------+----------
 979794 | 2026-11-20 | 4.00 |   6.00 |     4.00
 981403 | 2026-11-20 | 2.00 |   6.00 |     6.00
 981542 | 2026-11-20 | 0.00 |   6.00 |     6.00
 982124 | 2026-11-21 | 3.00 |  14.00 |     9.00
 982814 | 2026-11-21 | 1.00 |  14.00 |    10.00
(5 rows)
```

In the first row Emil has brought in 4.00, and `by_day` already says 6.00. It
has counted an order that nobody had placed yet.

The part of the partition that a function may look at from the current row is
the _window frame_. If you write an `ORDER BY` and no frame, you get
`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. In `RANGE` mode, "current
row" includes all its peers.[^expr] Sorted by day, the three orders of the 20th
are peers, so all three see each other.

```text What the first row's frame covers in each mode
  order    day      fee    by_day (RANGE)    by_order (ROWS)
┌────────┬────────┬──────┬────────────────┬─────────────────┐
│ 979794 │ 20 Nov │ 4.00 │ ▓▓ current row │ ▓▓ current row  │
│ 981403 │ 20 Nov │ 2.00 │ ▓▓ peer        │                 │
│ 981542 │ 20 Nov │ 0.00 │ ▓▓ peer        │                 │
│ 982124 │ 21 Nov │ 3.00 │                │                 │
└────────┴────────┴──────┴────────────────┴─────────────────┘
                     sum =       6.00              4.00
```

_Figure: The default frame reaches past the current row to the end of its ties._

`ROWS` counts single rows, so the frame ends where you are. For a running total,
write `ROWS UNBOUNDED PRECEDING` and sort by something unique. It names only the
start of the frame, and the end is then the current row.[^expr]

The same default makes `last_value` look broken. For each of Emil's orders on
Thursday, we want to see the first and the last one of that day:

```sql
SELECT id, placed_at::time AS placed,
       first_value(id) OVER w AS first,
       last_value(id)  OVER w AS last,
       last_value(id)  OVER (w ROWS BETWEEN UNBOUNDED PRECEDING
                                    AND UNBOUNDED FOLLOWING) AS real_last
FROM orders
WHERE courier_id = 4 AND status = 'delivered'
  AND placed_at >= timestamptz '2026-11-26 00:00+00'
  AND placed_at <  timestamptz '2026-11-27 00:00+00'
WINDOW w AS (ORDER BY placed_at, id)
ORDER BY placed_at, id;
```

```text
   id   |  placed  | first  |  last  | real_last
--------+----------+--------+--------+-----------
 996138 | 12:10:45 | 996138 | 996138 |    997036
 996154 | 12:12:54 | 996138 | 996154 |    997036
 996660 | 14:03:13 | 996138 | 996660 |    997036
 997036 | 18:08:10 | 996138 | 997036 |    997036
(4 rows)
```

Read down the `last` column. Every order claims to be the last one, and from
where it stands it is right, because its frame ends there. `first_value` works
only because the default frame happens to start in the right place. So whenever
you write `last_value`, write the frame too. Or sort the other way round and use
`first_value`, which is shorter and harder to get wrong.

A frame can also slide. Selma owns Quiet Table 1644, where Bram has just
ordered, and she wants her sales over the last seven days next to each day's
sales. The restaurant is quiet indeed and doesn't sell something every day. That
makes a difference between seven rows and seven days:

```sql
WITH daily AS (
  SELECT placed_at::date AS day, sum(total) AS sales
  FROM orders
  WHERE restaurant_id = 1644 AND status <> 'cancelled'
    AND placed_at >= timestamptz '2026-11-01 00:00+00'
  GROUP BY placed_at::date
)
SELECT day, sales,
       sum(sales) OVER (ORDER BY day ROWS 6 PRECEDING) AS seven_rows,
       sum(sales) OVER (ORDER BY day RANGE '6 days' PRECEDING) AS seven_days
FROM daily
ORDER BY day DESC
LIMIT 7;
```

```text
    day     | sales  | seven_rows | seven_days
------------+--------+------------+------------
 2026-11-27 |  87.00 |     440.00 |     349.50
 2026-11-25 | 110.50 |     396.50 |     297.00
 2026-11-23 |  16.00 |     385.00 |     242.50
 2026-11-22 |  69.50 |     451.00 |     226.50
 2026-11-21 |  66.50 |     425.00 |     157.00
 2026-11-19 |  34.50 |     382.50 |      90.50
 2026-11-18 |  56.00 |     400.50 |      99.50
(7 rows)
```

Six rows before the current one, plus itself, make seven. On the 18th, Selma had
sold nothing since the 12th, and the true week is 99.50. Seven rows reach back
two weeks, to the 4th, and make it four times as much. Nothing in the first
version looks wrong, and on a restaurant that sells every day it would even be
correct.

| Mode     | An offset counts             | Use it for                          |
| -------- | ---------------------------- | ----------------------------------- |
| `ROWS`   | rows                         | running totals, the last 20 orders  |
| `RANGE`  | distance in the sorted value | the last seven days, the last hour  |
| `GROUPS` | sets of peers                | the last three days that had orders |

`GROUPS` is the rare one. Here it adds up the last three days on which Selma
sold anything, however far apart they are, from single orders and without a CTE:

```sql
SELECT id, placed_at::date AS day, total,
       sum(total) OVER (ORDER BY placed_at::date
                        GROUPS 2 PRECEDING) AS three_days
FROM orders
WHERE restaurant_id = 1644 AND status <> 'cancelled'
  AND placed_at >= timestamptz '2026-11-22 00:00+00'
ORDER BY placed_at;
```

```text
   id   |    day     | total | three_days
--------+------------+-------+------------
 985801 | 2026-11-22 | 12.00 |      69.50
 986595 | 2026-11-22 | 57.50 |      69.50
 989892 | 2026-11-23 | 16.00 |      85.50
 993574 | 2026-11-25 | 74.00 |     196.00
 994508 | 2026-11-25 | 36.50 |     196.00
 998562 | 2026-11-27 | 52.50 |     213.50
 999963 | 2026-11-27 | 34.50 |     213.50
(7 rows)
```

Both orders of the 27th show 213.50, the sum of the 23rd, the 25th, and the
27th.

Not every function looks at the frame. `row_number`, `rank`, `lag`, and `lead`
work on the whole partition, and a frame clause doesn't change them.[^window]

> [!NOTE]
> PG 19: `lag`, `lead`, `first_value`, `last_value`, and `nth_value` accept
> `IGNORE NULLS`, so that "the last known value" is a single call.[^pg19] In 18
> they always count NULLs like any other value.[^window]

### A CTE's name and its cost

We've used `WITH` a few times without a word about it. A _common table
expression_, or CTE, names a query so that the rest of the statement can use it
like a table. Mostly it's there for the reader. `daily` in the last query tells
you that a row is a day. In a nested subquery you'd have to work that out for
yourself.

What it costs depends on a rule that you should know exactly. By default,
Postgres folds a CTE into the query around it if all three of these are
true:[^with]

- It isn't recursive.
- It has no side effects, which means it's a `SELECT` that calls no volatile
  function.
- The query references it exactly once.

A folded CTE costs nothing, because the planner sees one query. Otherwise the
CTE is _materialized_: computed separately, stored, and then read. You can
overrule the count with `MATERIALIZED` or `NOT MATERIALIZED`. You can't overrule
the other two conditions, and Postgres ignores the attempt.[^select]

Here is Bram's order, looked up through a CTE that names the whole table:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
WITH o AS (SELECT * FROM orders)
SELECT status FROM o WHERE id = 999963;
```

```text
 Index Scan using orders_pkey on orders (actual rows=1.00 loops=1)
   Index Cond: (id = 999963)
   ...
```

The CTE has disappeared from the plan. The condition reached the index on
`orders`, and one row was read. Now with the fold prevented:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
WITH o AS MATERIALIZED (SELECT * FROM orders)
SELECT status FROM o WHERE id = 999963;
```

```text
 CTE Scan on o (actual rows=1.00 loops=1)
   Filter: (id = 999963)
   Rows Removed by Filter: 999999
   Storage: Disk  Maximum Storage: 79760kB
   ...
   CTE o
     ->  Seq Scan on orders (actual rows=1000000.00 loops=1)
   ...
```

Postgres copied a million orders into an 80 MB temporary file and then threw
999,999 of them away. No one would write that on purpose. But mention `o` a
second time in the first query, and you get it without asking.

So leave the keywords out until a plan gives you a reason. Reach for
`NOT MATERIALIZED` when a CTE is used twice and each use wants a few rows of it.
Reach for `MATERIALIZED` when a CTE is used once and folding it gives you a
worse plan. With two references you get it anyway. And if you maintain queries
from before Postgres 12, look at their CTEs. Nothing was folded then, and some
of them rely on it.[^select]

### Write and read in one statement

A CTE can also contain an `INSERT`, `UPDATE`, `DELETE`, or `MERGE`, and pass on
the rows it touched with `RETURNING`. That's a _data-modifying CTE_. The queue
in [chapter 7](./message-queue.md#1-one-table-one-query) uses one to take a job
and do it in the same statement.

They have a trap. The oven at Copper Lantern 47 has just died, and its open
orders have to be cancelled. We'd like to see them before and after, inside a
transaction that we roll back, since this chapter should leave your data as it
was:

```sql
BEGIN;
WITH cancelled AS (
  UPDATE orders SET status = 'cancelled'
  WHERE restaurant_id = 47 AND status IN ('placed', 'preparing')
  RETURNING id, status
)
SELECT id, c.status AS returned, o.status AS in_table
FROM cancelled AS c JOIN orders AS o USING (id)
ORDER BY id;
ROLLBACK;
```

```text
   id   | returned  | in_table
--------+-----------+-----------
 999949 | cancelled | preparing
 999988 | cancelled | placed
(2 rows)
```

The outer query reads `orders` and finds the old status. All parts of a
statement work from the same snapshot, so none of them sees what another one has
changed in a table. `RETURNING` is the only way to hand a change over.[^with]
For the same reason, never let two parts of a statement change the same row.
Only one of the changes happens, and you can't rely on which.[^with]

### Follow a chain of unknown length

Marketing gives a free delivery to anyone who brings in a new customer, and to
whoever brought _them_ in. They'd like to know how many people came through
Bram, directly or not. One join finds the friends he invited, two joins find the
friends of friends, and you don't know how many joins to write.

A _recursive CTE_ may refer to itself. The first part gives it something to
start with. The second part runs again and again, each time on the rows that the
previous round found, until a round finds nothing.[^with] There's no table for
invitations on the platform, so five made-up ones have to do:

```sql
WITH RECURSIVE invited(by_user, user_id) AS (
  VALUES (14571, 20001), (14571, 20002), (20001, 20003),
         (20003, 20004), (20004, 14571)
), tree AS (
  SELECT 14571 AS user_id, 0 AS depth
  UNION ALL
  SELECT i.user_id, t.depth + 1
  FROM tree AS t JOIN invited AS i ON i.by_user = t.user_id
) CYCLE user_id SET is_cycle USING path
SELECT repeat('  ', depth) || user_id AS who, depth, is_cycle
FROM tree
ORDER BY path;
```

```text
      who      | depth | is_cycle
---------------+-------+----------
 14571         |     0 | f
   20001       |     1 | f
     20003     |     2 | f
       20004   |     3 | f
         14571 |     4 | t
   20002       |     1 | f
(6 rows)
```

The depth is the number of the round that found the row. The first round starts
from Bram and finds 20001 and 20002. The second starts from those two and finds
only 20003, because 20002 has invited nobody.

Four people came through Bram, if you don't count the row at depth 4. There,
user 20004 has "invited" Bram, who was there from the start. Somebody has worked
out how to get free deliveries for everyone in the flat.

Without `CYCLE`, this query would go around that ring until something gave out.
`CYCLE` remembers the path to each row. When a user turns up on their own path,
it marks the row and stops there.[^with] Put it on every recursive query over
data that people can edit. Your foreign keys don't promise that a tree is a
tree.

The path has a second use. Sorting by it prints each branch in full before the
next one starts, which gave us the indented tree. If you want it level by level,
add `SEARCH BREADTH FIRST BY user_id SET ordercol` before `CYCLE`, and sort by
`ordercol`. Either way, `SEARCH` only produces a column to sort by. It has no
influence on the order in which Postgres does the work.[^with]

### Marit's list

With `row_number` and a CTE, the question we started with takes two steps.
Number each courier's deliveries from the slowest down, and keep the first
three. This is _top-N per group_, and you'll write it more often than any other
pattern in this chapter:

```sql
WITH ranked AS (
  SELECT courier_id, id, delivered_at - placed_at AS took,
         row_number() OVER (PARTITION BY courier_id
                            ORDER BY delivered_at - placed_at DESC, id) AS n
  FROM orders
  WHERE status = 'delivered' AND placed_at >= timestamptz '2026-11-20 19:00+00'
)
SELECT c.id AS courier, c.full_name, r.n, r.id, r.took
FROM ranked AS r JOIN couriers AS c ON c.id = r.courier_id
WHERE r.n <= 3
ORDER BY r.courier_id, r.n;
```

```text
 courier |    full_name    | n |   id   |   took
---------+-----------------+---+--------+----------
       1 | Bas Berg        | 1 | 996817 | 01:12:00
       1 | Bas Berg        | 2 | 996633 | 01:05:00
       1 | Bas Berg        | 3 | 999199 | 01:05:00
       2 | Carmen Conti    | 1 | 989572 | 01:12:00
 ...
       4 | Emil Ek         | 1 | 989678 | 01:13:00
       4 | Emil Ek         | 2 | 984964 | 01:05:00
       4 | Emil Ek         | 3 | 979794 | 01:03:00
 ...
(1800 rows)
```

Three for each of the 600 couriers, in one pass over the week. The id is there
because 18 of them are called Emil Ek. When Marit comes back for the top ten,
you change one number.

[Chapter 1](./reading-queries.md) answered the same kind of question with
`LATERAL`, for two restaurants. That looks up each group separately, which pays
off when an index leads straight to it. Here nothing does, and 600 lookups would
be 600 scans of `orders`.

### Where is everybody right now?

Tomasz, who dispatches the evening shift, has a map with one dot per courier, at
the last position the phone reported. That's a top-1 per group, and for exactly
one row Postgres has a shorter form of its own. `DISTINCT ON` keeps the first
row for each value, and `ORDER BY` decides which one is first:[^select]

```sql
SELECT DISTINCT ON (courier_id) courier_id, recorded_at, latitude, longitude
FROM courier_positions
WHERE courier_id IN (1, 4)
ORDER BY courier_id, recorded_at DESC;
```

```text
 courier_id |      recorded_at       |     latitude      |     longitude
------------+------------------------+-------------------+--------------------
          1 | 2026-11-27 18:34:00+00 | 52.49507295118432 | 13.396522061500091
          4 | 2026-11-27 12:59:00+00 | 52.50604410831434 | 13.432158116915524
(2 rows)
```

Emil went home at one, and his dot is still on the map. The last position isn't
always a recent one, so show its age or hide the old ones.

`ORDER BY` has to begin with the columns in `DISTINCT ON`. To sort the result
some other way, wrap the query and sort outside.

Take the `WHERE` away and the answer is still correct, but the plan reads all
4,382,138 positions to keep 600. A map that refreshes every ten seconds can't
live with that. We know the couriers already, so ask for the last position of
each one. The primary key on `(courier_id, recorded_at)` has it at hand:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT c.id, p.*
FROM couriers AS c
CROSS JOIN LATERAL (
  SELECT recorded_at, latitude, longitude
  FROM courier_positions
  WHERE courier_id = c.id
  ORDER BY recorded_at DESC
  LIMIT 1
) AS p;
```

```text
 Nested Loop (actual rows=600.00 loops=1)
   ...
   ->  Seq Scan on couriers c (actual rows=600.00 loops=1)
         ...
   ->  Limit (actual rows=1.00 loops=600)
         ...
         ->  Index Scan Backward using courier_positions_pkey
               on courier_positions (actual rows=1.00 loops=600)
               Index Cond: (courier_id = c.id)
               ...
```

The index scan ran 600 times and read one row each time. The whole query touches
about 2,400 pages. `DISTINCT ON` without the `WHERE` came to 4.3 million,
because it went back to the same pages again and again. Use `DISTINCT ON` when
groups are small or you need most of the table anyway. Use `LATERAL` when groups
are large and an index has the order you want.
[Chapter 4](./indexes-explain-optimization.md) returns to this choice.

### The export that arrived twice

The accounting partner receives order exports as files all day, and a few
minutes ago one of them was sent again. Now a table over there holds some orders
more than once. Some copies are identical, because their file came twice. Others
aren't even equal, because the status had changed between two files.
`SELECT DISTINCT` is no help with those. It removes rows that are the same in
every column.

_Deduplication_ needs two decisions from you: which columns make two rows the
same thing, and which of the copies wins. Then it is a top-1 per group again:

```sql
CREATE TEMP TABLE export (batch int, order_id bigint, status text);
INSERT INTO export VALUES
  (17, 999962, 'placed'), (17, 999963, 'placed'),
  (18, 999963, 'preparing'), (18, 999963, 'preparing');

DELETE FROM export
WHERE ctid IN (
  SELECT ctid
  FROM (SELECT ctid, row_number() OVER (PARTITION BY order_id
                                        ORDER BY batch DESC, ctid) AS n
        FROM export) AS copies
  WHERE n > 1
);

SELECT * FROM export ORDER BY order_id;
```

```text
 batch | order_id |  status
-------+----------+-----------
    17 |   999962 | placed
    18 |   999963 | preparing
(2 rows)
```

Two rows for Bram's order were identical, so no column could tell them apart.
`ctid` can. It's the physical address of a row inside its table. It changes when
the row is updated, so use it within one statement and don't write it down
anywhere.[^ctid]

> [!WARNING]
> In a partitioned table, rows in two partitions can have the same `ctid`, and
> this `DELETE` would take rows you meant to keep. Select and compare
> `(tableoid, ctid)` there. `tableoid` says which partition a row is in.

On a real table, run the inner query first and look at what would go. Then add
the unique constraint that should have been there, in the same transaction as
the `DELETE`, or you'll be back.

### Which order passed the target?

Selma promised herself a dinner out once November's sales pass 700. The running
total from Emil's fees finds the evening. Compute it for every order, and take
the first row that is over:

```sql
WITH ledger AS (
  SELECT id, placed_at, total,
         sum(total) OVER (ORDER BY placed_at, id
                          ROWS UNBOUNDED PRECEDING) AS so_far
  FROM orders
  WHERE restaurant_id = 1644 AND status <> 'cancelled'
    AND placed_at >= timestamptz '2026-11-01 00:00+00'
)
SELECT * FROM ledger
WHERE so_far >= 700
ORDER BY placed_at, id
LIMIT 1;
```

```text
   id   |       placed_at        | total | so_far
--------+------------------------+-------+--------
 994508 | 2026-11-25 18:51:20+00 | 36.50 | 706.50
(1 row)
```

Wednesday it is. With refunds in the sum, the total could fall back and pass 700
a second time, and she'd have to say which evening counts.

### Days in a row

Dispatch pays a bonus for working many days without a break, and Emil says he
has a streak of twenty. The table has a row per minute, so the streak has to
come from the data. Runs like this are called _islands_, with _gaps_ between
them.

There's a lovely trick for it. Number the days and subtract the number from the
date. As long as the days follow each other, both grow by one and the difference
stays the same. After a missing day the date jumps ahead, and so does the
difference:

```sql
WITH days AS (
  SELECT DISTINCT recorded_at::date AS day
  FROM courier_positions
  WHERE courier_id = 4
), marked AS (
  SELECT day, day - (row_number() OVER (ORDER BY day))::int AS island
  FROM days
)
SELECT island, min(day) AS first, max(day) AS last, count(*) AS days
FROM marked
GROUP BY island
ORDER BY first;
```

```text
   island   |   first    |    last    | days
------------+------------+------------+------
 2026-10-29 | 2026-10-30 | 2026-11-18 |   20
 2026-10-30 | 2026-11-20 | 2026-11-20 |    1
 2026-10-31 | 2026-11-22 | 2026-11-27 |    6
(3 rows)
```

Follow the subtraction across the first break. The 18th of November is Emil's
day number 20, and 20 days before it is 29 October. He is off on the 19th. The
20th is his day number 21, and 21 days before it is 30 October, so a new island
begins. The date in `island` means nothing in itself. It only has to be the same
for days that belong together.

Emil gets his bonus. He may be owed more, because his streak starts on the first
day that the table has.

Don't drop the `DISTINCT`. With two rows for one day, the number would grow
while the date stood still, and the island would break apart. The trick also
needs steps of a fixed size. For events at irregular times you need another
method, which we'll come to with the receptionist.

### The hour with no orders

Eight, nine, eleven, twelve. Those are the hours you get if you group Thursday
morning's orders at Little Spoon 1 by the hour. Nothing was ordered between ten
and eleven, and so ten o'clock isn't zero in the result. It's missing. A chart
will draw a line straight across it, and the owner will plan his staff by that
line.

A `GROUP BY` can't make a group from rows that don't exist. So _gap filling_
starts from the other end. Produce every hour first, then attach what you have:

```sql
WITH hourly AS (
  SELECT date_trunc('hour', placed_at) AS hour, count(*) AS orders
  FROM orders
  WHERE restaurant_id = 1
    AND placed_at >= timestamptz '2026-11-26 08:00+00'
    AND placed_at <  timestamptz '2026-11-26 13:00+00'
  GROUP BY 1
)
SELECT h.hour::time, coalesce(hourly.orders, 0) AS orders
FROM generate_series(timestamptz '2026-11-26 08:00+00',
                     timestamptz '2026-11-26 12:00+00',
                     interval '1 hour') AS h(hour)
LEFT JOIN hourly USING (hour)
ORDER BY h.hour;
```

```text
   hour   | orders
----------+--------
 08:00:00 |      5
 09:00:00 |      3
 10:00:00 |      0
 11:00:00 |      1
 12:00:00 |      5
(5 rows)
```

`generate_series` includes its end value,[^series] so the series stops at 12:00
while the filter runs up to 13:00. Group before you join, as here. If you join
the raw orders to the hours and then use `count(*)`, the empty hour counts as 1.
The left join made a row for it.

The missing hours matter most when you average. Without the zero, that morning's
mean is 3.5 orders an hour. With it, the mean is 2.8, and that's the number to
plan with.

### How often does reception go downstairs?

User 1 is an office that orders lunch for everyone, and the receptionist has to
go down to the door for each delivery. She claims it's all day long. If two
deliveries arrive within 15 minutes of each other, she waits and takes both, so
what she wants counted is trips.

Putting events into groups by the silence between them is _sessionization_. Web
analytics does it with page views, but doorbells work the same way. It takes
three moves. Look at the previous arrival with `lag`. Mark the row if the gap is
too long. Then count the marks up to each row, and that count is the number of
the trip:

```sql
WITH arrivals AS (
  SELECT id, delivered_at AS at,
         delivered_at - lag(delivered_at) OVER (
           ORDER BY delivered_at, id) AS gap
  FROM orders
  WHERE user_id = 1 AND status = 'delivered'
    AND delivered_at >= timestamptz '2026-11-24 00:00+00'
    AND delivered_at <  timestamptz '2026-11-24 15:00+00'
)
SELECT at::time, gap,
       count(*) FILTER (WHERE gap IS NULL OR gap > interval '15 minutes')
         OVER (ORDER BY at, id ROWS UNBOUNDED PRECEDING) AS trip
FROM arrivals
ORDER BY at, id;
```

```text
    at    |   gap    | trip
----------+----------+------
 09:55:15 |          |    1
 10:06:07 | 00:10:52 |    1
 11:31:10 | 01:25:03 |    2
 12:45:06 | 01:13:56 |    3
 13:10:07 | 00:25:01 |    4
 13:15:14 | 00:05:07 |    4
 13:45:27 | 00:30:13 |    5
(7 rows)
```

Seven deliveries, five trips, and it isn't even three o'clock. She has a point.

The first arrival has no predecessor, so its gap is NULL, and it needs the
`IS NULL` test to start trip 1. Notice also that a trip has no maximum length.
If a delivery came every ten minutes until evening, that would all be one trip.
When that's wrong for your case, you need a second rule. The gap can't tell you.

### A prep sheet with columns

Rows are fine for programs. A cook with wet hands would rather have a sheet of
paper on the fridge, one line per dish, lunch and evening side by side. Turning
values into columns like this is a _pivot_, and `FILTER` does it:

```sql
SELECT m.name,
       coalesce(sum(i.quantity) FILTER (
         WHERE o.placed_at::time < '15:00'), 0) AS lunch,
       coalesce(sum(i.quantity) FILTER (
         WHERE o.placed_at::time >= '15:00'), 0) AS evening
FROM orders AS o
JOIN order_items AS i ON i.order_id = o.id
JOIN menu_items AS m ON m.id = i.menu_item_id
WHERE o.restaurant_id = 1 AND o.status <> 'cancelled'
  AND o.placed_at >= timestamptz '2026-11-26 00:00+00'
  AND o.placed_at <  timestamptz '2026-11-27 00:00+00'
GROUP BY m.id
ORDER BY m.name
LIMIT 4;
```

```text
      name      | lunch | evening
----------------+-------+---------
 Aloo gobi      |     2 |      11
 Basmati rice   |     1 |       4
 Butter chicken |     2 |       8
 Chana masala   |     3 |       5
(4 rows)
```

A query has to name its columns before it runs, so you can't get one column per
value without knowing the values. The `crosstab` function in the `tablefunc`
extension doesn't get around this either, since you still list the columns when
you call it.[^tablefunc] If the values change from day to day, return ordinary
rows and let the application do the turning. In `psql`, end a query of three
columns with `\crosstabview` instead of the semicolon, and it draws the grid for
you.[^psql]

### The next page

The slowest request on the support screen is page 5,001 of the order list. No
human being has ever gone there. Somebody wrote a script that walks through all
the pages to export them, and it slows down as it goes:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT id, user_id, total FROM orders
ORDER BY id DESC LIMIT 20 OFFSET 100000;
```

```text
 Limit (actual rows=20.00 loops=1)
   ...
   ->  Index Scan Backward using orders_pkey on orders
         (actual rows=100020.00 loops=1)
   ...
```

To skip 100,000 rows, Postgres reads 100,000 rows. Each page costs a little more
than the one before. It isn't stable either. A new order moves everything down
by one, and the last row of this page appears again at the top of the
next.[^seek]

_Keyset pagination_ remembers the last row you saw and continues after it. Here
is Bram's history, three orders at a time. The first page ended with order
963888:

```sql
SELECT id, placed_at, total FROM orders
WHERE user_id = 14571
  AND (placed_at, id) < (timestamptz '2026-11-14 20:42:43+00', 963888)
ORDER BY placed_at DESC, id DESC
LIMIT 3;
```

```text
   id   |       placed_at        | total
--------+------------------------+--------
 811913 | 2026-09-20 16:47:06+00 |  55.50
 529773 | 2026-06-09 13:10:10+00 | 119.50
 506012 | 2026-05-31 19:25:53+00 |  19.50
(3 rows)
```

The comparison of two pairs works like a dictionary. It looks at `placed_at`
first, and at `id` only when the times are equal.[^compare] You need both. Say
two orders come from the same second, and a page ends between them. With the
time alone, the second one is never shown.

With an index in the order of the page, every page costs the same. Chapter 4
creates that index, and until then this query still reads the whole table. The
price of a keyset is that nobody can jump to page 5,001. The script doesn't need
to, since it comes from page 5,000.

## Worked example

Payroll pays couriers by the hour, and nobody records the hours. The couriers'
phones report a position every minute while they work, and that's all there is:
4,382,138 rows of time and place, with no "start" and no "stop" among them. By
the end of the month somebody has to turn this into shifts.

### 1. Decide what ends a shift

This is a question for people, so ask it before writing SQL. A tunnel can
silence a phone for a minute or two, and that shouldn't cost anybody money.
Let's say that payroll and the couriers agree on this rule: more than five
minutes without a position ends a shift. The five is an assumption of this
example, and it should be written down somewhere other than in the query.

### 2. Find the breaks

It's the doorbell problem with more rows. Look at the previous position, and see
how long ago it was. Here's Emil on Thursday, around the end of his first shift:

```sql
WITH gaps AS (
  SELECT recorded_at,
         recorded_at - lag(recorded_at) OVER (ORDER BY recorded_at) AS gap
  FROM courier_positions
  WHERE courier_id = 4
)
SELECT recorded_at::time AS at, gap, gap > interval '5 minutes' AS new_shift
FROM gaps
WHERE recorded_at BETWEEN timestamptz '2026-11-26 13:47+00'
                      AND timestamptz '2026-11-26 16:48+00'
ORDER BY recorded_at;
```

```text
    at    |   gap    | new_shift
----------+----------+-----------
 13:47:00 | 00:01:00 | f
 13:48:00 | 00:01:00 | f
 16:47:00 | 02:59:00 | t
 16:48:00 | 00:01:00 | f
(4 rows)
```

The time filter is outside the CTE on purpose. Inside, the row at 13:47 would
have no predecessor, and it would look like the start of a shift.

```mermaid
flowchart LR
  accTitle: Four positions and one break
  accDescr: Positions at 13:47 and 13:48 belong to shift 37. After 179 minutes of silence, the positions at 16:47 and 16:48 belong to shift 38.
  A["13:47<br/>shift 37"] -->|1 min| B["13:48<br/>shift 37"]
  B -->|179 min| C["16:47<br/>shift 38"]
  C -->|1 min| D["16:48<br/>shift 38"]
```

_Figure: Only a gap that breaks the rule raises the number, so every position
between two breaks carries the same one._

### 3. Number the shifts and fold them up

Count the breaks up to each row, then group by that count. The query is in
[`shifts.sql`](./code/windows/shifts.sql) as a temporary view, so you can query
the shifts like a table and nothing stays behind. This is its core:

```sql
WITH gaps AS (
  SELECT courier_id, recorded_at,
         recorded_at - lag(recorded_at) OVER (
           PARTITION BY courier_id ORDER BY recorded_at
         ) AS gap
  FROM courier_positions
), numbered AS (
  SELECT courier_id, recorded_at,
         count(*) FILTER (WHERE gap IS NULL OR gap > interval '5 minutes')
           OVER (PARTITION BY courier_id ORDER BY recorded_at
                 ROWS UNBOUNDED PRECEDING) AS shift_no
  FROM gaps
)
SELECT courier_id, shift_no, min(recorded_at) AS first_at,
       count(*) AS pings, max(recorded_at) - min(recorded_at) AS observed
FROM numbered
GROUP BY courier_id, shift_no
ORDER BY courier_id, shift_no
LIMIT 2;
```

```text
 courier_id | shift_no |        first_at        | pings | observed
------------+----------+------------------------+-------+----------
          1 |        1 | 2026-10-30 10:51:00+00 |   168 | 02:47:00
          1 |        2 | 2026-10-30 16:24:00+00 |   235 | 03:54:00
(2 rows)
```

Both windows have `PARTITION BY courier_id`. Leave it out of one of them, and
the end of one courier's day runs into the start of another's. Load the view,
and look at Emil's last three shifts:

```sql
\i /code/windows/shifts.sql

SELECT shift_no, first_at, last_at::time, pings, observed
FROM shifts
WHERE courier_id = 4
ORDER BY shift_no DESC
LIMIT 3;
```

```text
 shift_no |        first_at        | last_at  | pings | observed
----------+------------------------+----------+-------+----------
       39 | 2026-11-27 10:20:00+00 | 12:59:00 |   160 | 02:39:00
       38 | 2026-11-26 16:47:00+00 | 19:22:00 |   156 | 02:35:00
       37 | 2026-11-26 10:40:00+00 | 13:48:00 |   189 | 03:08:00
(3 rows)
```

Shift 37 has 189 positions and lasted 188 minutes, because the time is between
the positions and not in them. If you paid by counting rows, you'd give away a
minute per shift. That's 24,353 minutes over these four weeks. Couriers wouldn't
complain, and that's why you'd never hear about it.

### 4. Check it before anyone gets paid

A query like this always returns something plausible, so test it where it can go
wrong. [`shifts_test.sql`](./code/windows/shifts_test.sql) invents two couriers,
with gaps of exactly five and of six minutes. It checks where the shifts are
cut, and rolls back. Run it with `\i /code/windows/shifts_test.sql`, and it
prints `ok`.

Then look at the whole result with common sense switched on:

```sql
SELECT count(*) AS shifts, min(observed) AS shortest, max(observed) AS longest,
       count(DISTINCT courier_id) AS couriers, sum(observed) AS total
FROM shifts;
```

```text
 shifts | shortest | longest  | couriers |    total
--------+----------+----------+----------+-------------
  24353 | 02:00:00 | 03:59:00 |      600 | 72629:45:00
(1 row)
```

No shift lasts a minute, and none lasts 14 hours. Every courier is there. If
your own data gives you hundreds of one-minute shifts, the threshold is too
tight for the phones you have.

### 5. Watch the edges

Asking the view for one courier is cheap. Both windows are partitioned by
`courier_id`, so Postgres can filter on it before it computes them, and reads
only Emil's 6,749 positions. Asking for yesterday's shifts isn't cheap. When a
shift began is known only after the counting, so that filter has to wait, and
the query works through all four weeks.

You'll be tempted to put a date into the innermost query. Do it with a margin. A
shift that began at 23:58 and is cut at midnight looks like a new one, and the
courier loses two minutes. Start reading well before the period you want, find
the shifts, and only then drop those that began too early.

The query can't solve everything. A phone with an empty battery looks exactly
like a courier who went home. A shift that's still running looks finished, since
its last position is simply the newest one. And when positions arrive late, a
gap closes and two shifts become one, so don't store `shift_no` as if it were an
id. What you have is a good reconstruction, and it should come with a way for
Emil to object.

## Trade-offs and failure modes

### A window sorts what you give it

Postgres computes windows over sorted input.[^queries] If no index supplies the
order, there's a sort, and its size is the size of what `WHERE` let through.
Here is Marit's query after somebody has removed the week:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT * FROM (
  SELECT courier_id, id,
         row_number() OVER (PARTITION BY courier_id
                            ORDER BY delivered_at - placed_at DESC, id) AS n
  FROM orders
  WHERE status = 'delivered'
) AS ranked
WHERE n <= 3;
```

```text
 Subquery Scan on ranked (actual rows=1800.00 loops=1)
   ...
   ->  WindowAgg (actual rows=1800.00 loops=1)
         ...
         Run Condition: (row_number() OVER w1 <= 3)
         Storage: Memory  Maximum Storage: 17kB
         ...
         ->  Sort (actual rows=959573.00 loops=1)
               ...
               Sort Method: external merge  Disk: 39536kB
               ...
```

Start with the good news in `Run Condition`. Postgres saw `n <= 3` outside and
stops numbering once a courier has three. But the sort below it had to finish
first, with all 959,573 rows, and it didn't fit in memory. `external merge` and
`Disk` say that it went through temporary files. For the week alone, the same
sort handles 19,422 rows and stays in memory.

The limit is `work_mem`, 4 MB by default. It applies to each sort, a hash table
may use twice as much, and one query can have several of both.[^memory] So think
twice before raising it for everyone. Raise it for the one report, with
`SET LOCAL work_mem = '80MB'` in its transaction. Why 80, when the file had only
39? Rows take more room in memory than on disk, and at 64 MB this sort still
spills. Look at the plan again after you raise it.

Better still, sort less. Filter early, and carry only the columns you need
through the window. Join the names afterwards, when 1,800 rows are left, as
Marit's query does.

Each different `PARTITION BY` and `ORDER BY` typically needs a sort of its
own.[^queries] Three windows over three orders can mean three sorts, so check
whether they really have to differ.

### A CTE that hides work

The plan in [the section on CTEs](#a-ctes-name-and-its-cost) showed the worst
case. In real life it arrives slowly. Someone adds a second reference to a CTE
that has been fine for a year. A condition that used to reach an index doesn't
anymore. Look for `CTE Scan` with a large `Rows Removed by Filter`. The cure is
to move the condition into the CTE, or to write `NOT MATERIALIZED`.

The opposite happens too. A CTE that calls `random()` or another volatile
function is never folded, whatever you write.

### Right numbers for another question

The expensive mistakes in this chapter don't raise errors. The default frame
includes ties. `last_value` returns the current row. An average leaves out the
hours when nothing happened, and `ROWS 6 PRECEDING` calls two weeks one. The
last two even look right on a restaurant with a sale every hour, which is the
kind that people test with. Try your query on Quiet Table 1644 before you trust
it.

## Tips and tricks

| When you…                                 | Do this                                                     |
| ----------------------------------------- | ----------------------------------------------------------- |
| number rows with `row_number`             | End the `ORDER BY` with a unique column                     |
| write `last_value`                        | Write the frame, or reverse the order and use `first_value` |
| use the same window twice                 | Name it in a `WINDOW` clause                                |
| need a share of the total                 | `total / sum(total) OVER ()`                                |
| want to know if any row matches           | `bool_or(condition)`, with or without a window              |
| debug a chain of CTEs                     | Change the last `SELECT` to read from the one you doubt     |
| test a recursive query that may never end | Put a `LIMIT` on the outer query, and no `ORDER BY`[^with]  |
| count per day                             | Check which time zone decides where a day begins            |

## Cheat sheet

Which rows a frame covers, for the current row _r_ in a partition with an
`ORDER BY`:

| Frame                                                      | Covers                                  |
| ---------------------------------------------------------- | --------------------------------------- |
| none written                                               | the start, through the last peer of _r_ |
| `ROWS UNBOUNDED PRECEDING`                                 | the start, through _r_ itself           |
| `ROWS BETWEEN 2 PRECEDING AND 2 FOLLOWING`                 | up to five rows around _r_              |
| `RANGE '6 days' PRECEDING`                                 | six days back, through the peers of _r_ |
| `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` | the whole partition                     |

Which pattern answers which question:

| Question                        | Pattern                                                        |
| ------------------------------- | -------------------------------------------------------------- |
| The top three of each group     | `row_number()` in a CTE, `WHERE n <= 3` outside                |
| The latest row of each group    | `DISTINCT ON (key) … ORDER BY key, at DESC`                    |
| The same, with few large groups | `LATERAL (… ORDER BY at DESC LIMIT 1)` and an index            |
| Remove duplicates               | `row_number()` per key, delete `n > 1` by `ctid`               |
| A running total                 | `sum(x) OVER (ORDER BY at, id ROWS UNBOUNDED PRECEDING)`       |
| Days in a row                   | group by `day - row_number()`, on distinct days                |
| Groups separated by silence     | `lag`, mark long gaps, running `count` of the marks            |
| Show empty hours                | `generate_series … LEFT JOIN` the grouped rows                 |
| Values as columns               | `sum(x) FILTER (WHERE …)`, once per column                     |
| The next page                   | `WHERE (at, id) < ($1, $2) ORDER BY at DESC, id DESC LIMIT 20` |
| Subtotals                       | `ROLLUP` or `GROUPING SETS`, labeled with `GROUPING()`         |
| A chain or a tree               | `WITH RECURSIVE … CYCLE id SET is_cycle USING path`            |

A CTE is folded into the query when it is non-recursive, has no side effects,
and is referenced once.

## Self-check

Answers are in [appendix A](./solutions.md).

1. A colleague moves `status = 'cancelled'` from a `FILTER` to the `WHERE` of
   the same query. What happens to the cancellation rate it computes?
2. Why does `first_value` look right with the default frame when `last_value`
   doesn't?
3. You add `now()` to a CTE that is referenced once. Then you add `random()`.
   What does each do to the plan?
4. A courier's phone reports at 10:00, 10:04, and 10:08, and never again. How
   long was the shift, and why isn't it twelve minutes?
5. An `UPDATE` in a CTE changes a row, and the main query reads that table.
   Which version does it see?
6. When does `ROWS 6 PRECEDING` give the same result as
   `RANGE '6 days' PRECEDING`?

## Exercises

1. **Easy.** How many orders has Quiet Table 1644 had this November, and how
   many of them were delivered and how many cancelled? Use one row. Why don't
   the last two add up to the first?
2. **Easy.** For order 50, show the latest successful payment of each kind.
3. **Easy.** Give the median and the 90th percentile of the delivery time for
   each vehicle on 26 November. Are cars faster?
4. **Medium.** Marit changes her mind and wants everyone who shares one of a
   courier's three longest times. Change her query, and check Emil.
5. **Medium.** Compute the mean daily sales of Quiet Table 1644 from 12 to 18
   November. The true answer is below 15.
6. **Medium.** Show orders by vehicle and status for 26 November, with subtotals
   for both and a grand total. No label may be empty.
7. **Medium.** This query should fetch the page after order 3, and it loses an
   order. Find out which one, and repair it.

   ```sql
   WITH feed(id, placed_at) AS (
     VALUES (3, timestamptz '2026-11-27 12:00+00'),
            (2, timestamptz '2026-11-27 12:00+00'),
            (1, timestamptz '2026-11-27 11:00+00')
   )
   SELECT id FROM feed
   WHERE placed_at < timestamptz '2026-11-27 12:00+00'
   ORDER BY placed_at DESC, id DESC;
   ```

8. **Medium.** Let user 20002 invite 20004 as well. How often does 20004 appear
   in the tree now, and why isn't that a cycle?
9. **Hard.** `SELECT DISTINCT courier_id FROM courier_positions` reads more than
   four million rows to find 600 numbers. Repair it without a new index and
   without the `couriers` table. A recursive CTE can jump from one courier to
   the next.
10. **Hard.** A phone reports at 23:58, 00:02, 00:07, and 00:13. Compute how
    much of each shift falls after midnight. Then drop the first position before
    you start, and explain the difference.
11. **Hard.** Look up the totals of orders 999962 and 999963 through one CTE
    over `orders` that you reference twice. Compare the plan with and without
    `NOT MATERIALIZED`. Then describe a query where the keyword makes things
    worse.

## Mini-project

Build the page that the owner of Little Spoon 1 opens in the morning to look at
yesterday, which is Thursday 26 November. It needs three queries:

- One row for each of the 24 hours, with the number of orders, how many were
  delivered and cancelled, and the sales so far that day. Cancelled orders don't
  count as sales.
- The three slowest deliveries for each hour that had any.
- The five dishes that sold best, with their share of all portions.

An order belongs to the hour in which it was placed. Every ranking needs an
order that doesn't change between two runs.

Your first query is right when its columns add up to this row and its last
running total is the value of `sales`:

```sql
SELECT count(*) AS orders,
       count(*) FILTER (WHERE status = 'delivered') AS delivered,
       count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
       sum(total) FILTER (WHERE status <> 'cancelled') AS sales
FROM orders
WHERE restaurant_id = 1
  AND placed_at >= timestamptz '2026-11-26 00:00+00'
  AND placed_at <  timestamptz '2026-11-27 00:00+00';
```

```text
 orders | delivered | cancelled |  sales
--------+-----------+-----------+---------
     59 |        57 |         2 | 3156.50
(1 row)
```

As a stretch, make all three work for any restaurant and any day, and then open
the page for Quiet Table 1644.

## Sources

[^queries]:
    PostgreSQL Global Development Group,
    [_Table Expressions_](https://www.postgresql.org/docs/18/queries-table-expressions.html),
    PostgreSQL 18 Documentation, 2025.

[^expr]:
    PostgreSQL Global Development Group,
    [_Value Expressions_](https://www.postgresql.org/docs/18/sql-expressions.html),
    sections 4.2.7 and 4.2.8, PostgreSQL 18 Documentation, 2025.

[^select]:
    PostgreSQL Global Development Group,
    [_SELECT_](https://www.postgresql.org/docs/18/sql-select.html), PostgreSQL
    18 Documentation, 2025.

[^aggregates]:
    PostgreSQL Global Development Group,
    [_Aggregate Functions_](https://www.postgresql.org/docs/18/functions-aggregate.html),
    PostgreSQL 18 Documentation, 2025.

[^window]:
    PostgreSQL Global Development Group,
    [_Window Functions_](https://www.postgresql.org/docs/18/functions-window.html),
    PostgreSQL 18 Documentation, 2025.

[^with]:
    PostgreSQL Global Development Group,
    [_WITH Queries_](https://www.postgresql.org/docs/18/queries-with.html),
    PostgreSQL 18 Documentation, 2025.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Release Notes, 2026.

[^series]:
    PostgreSQL Global Development Group,
    [_Set Returning Functions_](https://www.postgresql.org/docs/18/functions-srf.html),
    PostgreSQL 18 Documentation, 2025.

[^tablefunc]:
    PostgreSQL Global Development Group,
    [_tablefunc_](https://www.postgresql.org/docs/18/tablefunc.html), PostgreSQL
    18 Documentation, 2025.

[^seek]:
    Markus Winand,
    [_We need tool support for keyset pagination_](https://use-the-index-luke.com/no-offset),
    Use The Index, Luke!, 2014, updated 2023.

[^ctid]:
    PostgreSQL Global Development Group,
    [_System Columns_](https://www.postgresql.org/docs/18/ddl-system-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^psql]:
    PostgreSQL Global Development Group,
    [_psql_](https://www.postgresql.org/docs/18/app-psql.html), PostgreSQL 18
    Documentation, 2025.

[^compare]:
    PostgreSQL Global Development Group,
    [_Row and Array Comparisons_](https://www.postgresql.org/docs/18/functions-comparisons.html),
    PostgreSQL 18 Documentation, 2025.

[^memory]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html#GUC-WORK-MEM),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Markus Winand, [_Modern SQL_](https://modern-sql.com/). Read it to see which
  of these features exist outside Postgres, and since when.
- Markus Winand,
  [_Fetching the next page_](https://use-the-index-luke.com/sql/partial-results/fetch-next-page).
  The full story of keyset pagination, with the index that belongs to it.
- The Postgres tutorial on
  [window functions](https://www.postgresql.org/docs/18/tutorial-window.html).
  Ten minutes, and a good second explanation if this chapter went too fast.
