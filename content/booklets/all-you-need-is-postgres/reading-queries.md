---
title: Reading and reasoning about queries
summary:
  How to read a query you didn't write, say what one row of it means, and prove
  that its numbers are right before somebody pays by them.
type: chapter
status: reviewed
tags: [postgresql, sql, joins, data-types]
last-verified: 2026-12-30
chapter: 1
terms:
  logical order: "#the-order-a-query-means"
  grain: "#five-questions-for-a-strange-query"
  row multiplication: "#how-one-order-became-three"
  "NULL": "#null-and-the-courier-who-is-not-courier-7"
  three-valued logic: "#null-and-the-courier-who-is-not-courier-7"
  IS DISTINCT FROM: "#null-and-the-courier-who-is-not-courier-7"
  NOT IN: "#nobody-is-free"
  outer join: "#every-join-answers-a-question"
  semi-join: "#every-join-answers-a-question"
  anti-join: "#every-join-answers-a-question"
  LATERAL: "#pairs-grids-and-loops"
  UNION ALL: "#union-throws-money-away"
  scalar subquery: "#a-query-inside-a-query"
  correlated subquery: "#a-query-inside-a-query"
  derived table: "#a-query-inside-a-query"
  timestamptz: "#time"
  range type: "#time"
  enum: "#a-status-has-five-values-until-it-has-six"
  domain: "#a-status-has-five-values-until-it-has-six"
---

# Reading and reasoning about queries

## TL;DR

- Before you trust a query, say in words what one row of it means. Say it again
  after every join.
- A join to a table that holds many rows per key repeats your row, and every
  `sum` after it counts the repeats. Aggregate first, then join.
- `NULL` means unknown. `WHERE` keeps only what is true, so unknown rows leave
  without a word, and one `NULL` can empty a whole `NOT IN`.
- Trust a number once a second path to it gives the same result. Total the money
  from another table before you send the report.
- Pick `numeric` for money, `timestamptz` for moments, `text` for strings, and
  `bigint` for ids. Then you have fewer things left to prove.

## Why it matters

Nadia Rahman closes the books on Monday mornings, before anyone else is in. She
has the bank statement in one window and the weekly revenue report in the other,
and for once the news looks good. According to the report, the platform took
1,095,554.00 last week. According to the bank, it kept 955,897.75.

A report that is too low sends people looking for lost orders. One that is too
high by 139,656.25 sends them looking for the person who wrote it. Here is what
that person wrote:

```sql
SELECT sum(o.total) AS revenue
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id
WHERE o.placed_at >= '2026-11-16'
  AND o.placed_at <  '2026-11-23';
```

```text
  revenue
------------
 1095554.00
(1 row)
```

You can see how it came about. Revenue is the total of the orders, but only paid
orders should count, so the author joined to `payments`. The query is five lines
long. It has passed a code review. It runs without an error every Monday, and
the number looks like a number.

Nothing in the data is wrong either. Every total matches its items, which
`check.sql` confirms. Postgres was asked a question and gave the exact answer to
it. It just wasn't the question Nadia had.

That's the uncomfortable thing about SQL. A mistake in Go tends to crash, or to
fail a test. A mistake in a query gives you a tidy table with two decimals. You
already know the syntax, and it won't help you here, because the syntax was
fine. What you need is a way to look at a query and know what it says.

## How it works

### The order a query means

You write `SELECT` first, and it's one of the last things to happen. That is why
this fails:

```sql
SELECT id, total - delivery_fee AS food
FROM orders
WHERE food > 200;
```

```text
ERROR:  column "food" does not exist
LINE 3: WHERE food > 200;
              ^
```

The name `food` is given in the `SELECT` list, and `WHERE` has done its work by
then. SQL defines a query as a series of steps, each of which takes a table and
hands the next one a new table. This series is the _logical order_, and it
begins at `FROM`.[^select]

```text The clauses as you write them, numbered in the order in which they run
 you write   SELECT   DISTINCT   FROM   WHERE   GROUP BY   HAVING   ORDER BY   LIMIT
             ───┬──   ───┬────   ─┬──   ──┬──   ───┬────   ──┬───   ───┬────   ──┬──
 it runs        5        6        1       2        3         4         7         8
```

_Figure: The first word you write is the fifth step, so start reading at
`FROM`._

A good deal of SQL's strictness follows from this. `WHERE` can't filter on
`count(*)`, because nothing has been counted yet, and that's the reason `HAVING`
exists. `ORDER BY` can use the name `food`, since by then it has been given.
Postgres also lets `GROUP BY` use it, as a convenience.[^select]

The logical order tells you what the result must be. It doesn't tell you how
Postgres gets there. The same result can be reached in many ways, and the
planner looks for the one it expects to be fastest.[^planner] Compare this query
with its plan:

```sql
EXPLAIN (COSTS OFF)
SELECT r.cuisine, count(*) AS orders
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.placed_at >= '2026-11-27'
  AND r.cuisine <> 'italian'
GROUP BY r.cuisine
ORDER BY orders DESC;
```

```text
 Sort
   Sort Key: (count(*)) DESC
   ->  Finalize GroupAggregate
         Group Key: r.cuisine
         ->  Gather Merge
               Workers Planned: 2
               ->  Partial GroupAggregate
                     Group Key: r.cuisine
                     ->  Sort
                           Sort Key: r.cuisine
                           ->  Hash Join
                                 Hash Cond: (o.restaurant_id = r.id)
                                 ->  Parallel Seq Scan on orders o
                                       Filter: (placed_at >= ...)
                                 ->  Hash
                                       ->  Seq Scan on restaurants r
                                             Filter: (cuisine <> ...)
```

Read it from the most indented lines outward. Both halves of the `WHERE` run
before the join, each beside its own table, although logically they come after
it. The counting is split up too: each process counts its share, and `Finalize`
adds up the shares. None of this can change the answer.

So keep two readings apart. To find out whether a query is right, read it in
logical order. To find out why it's slow, read the plan. If you mix them up,
you'll start to believe things such as "the join runs first, so the filter
protects me". One place where this belief hurts is inside `WHERE`:

```sql
SELECT count(*)
FROM orders
WHERE delivery_fee > 0
  AND total / delivery_fee > 20;
```

About a fifth of our orders have free delivery. The first condition seems to
protect the division from them, as it would in Go. It ran without an error for
us. But SQL doesn't promise that the left side is checked first, and the manual
calls this very pattern untrustworthy.[^eval-order] Turn the division into a
multiplication, `total > 20 * delivery_fee`, and there's nothing to protect.

### Five questions for a strange query

Most queries you read are by somebody else, or by you before last summer. Going
through them from top to bottom doesn't work well, because the top is step five.
Ask these questions instead, in this order:

1. **What should one row of the result be?** Find the answer in the request, or
   in the name of the report, before you look at the SQL.
2. **What is one row after `FROM`?** Start with the first table. For every join,
   ask how many rows on the other side can match a single row on this side.
3. **Which rows does `WHERE` remove?** Include the ones with a `NULL` in them.
4. **What is one row after `GROUP BY`, and what does each aggregate add up?**
5. **Can I work out one row by hand?** Choose a group or a key, look at its raw
   rows, and compare.

The answer to "what is one row?" is called the _grain_ of a table or a result.
The grain of `orders` is one order. The grain of `order_items` is one line of an
order. It sounds too simple to need a word, and yet many wrong reports are a
change of grain that nobody noticed.

Question 2 is answered by keys, so you don't have to guess. Look at `\d` for the
table being joined. If the join columns are its primary key or have a unique
constraint, at most one row can match. If not, assume many.

| From one order to… | Join on    | Key in the other table?      | Rows that can match |
| ------------------ | ---------- | ---------------------------- | ------------------- |
| `restaurants`      | `id`       | primary key                  | exactly one         |
| `couriers`         | `id`       | primary key                  | one, or none yet    |
| `reviews`          | `order_id` | unique                       | one or none         |
| `order_items`      | `order_id` | only together with `line_no` | many                |
| `payments`         | `order_id` | no                           | many                |

Now ask them about Nadia's query. One row of the result should be a week. One
row of `orders` is an order. Then comes `payments`, and the table says "many".
From that line on, a row is no longer an order. It's a payment, with the order's
total copied onto it.

### How one order became three

Order 968418 is a good one to do by hand. It cost 34.50, and it was cancelled:

```sql
SELECT o.id, o.total, p.kind, p.status, p.amount
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id
WHERE o.id = 968418
ORDER BY p.id;
```

```text
   id   | total |  kind  |  status   | amount
--------+-------+--------+-----------+--------
 968418 | 34.50 | charge | failed    |  34.50
 968418 | 34.50 | charge | succeeded |  34.50
 968418 | 34.50 | refund | succeeded |  34.50
(3 rows)
```

The customer's card was refused, then accepted, and ten minutes later the money
went back. The bank kept nothing. The report added up the second column and got
103.50.

```text One order joined to its three payments
 orders                  payments                 after the join
┌────────┬───────┐      ┌─────────────────┐      ┌────────┬───────┬─────────┐
│ 968418 │ 34.50 │ ──┬─ │ charge, failed  │      │ 968418 │ 34.50 │ failed  │
└────────┴───────┘   ├─ │ charge          │      │ 968418 │ 34.50 │ charge  │
                     └─ │ refund          │      │ 968418 │ 34.50 │ refund  │
                        └─────────────────┘      └────────┴───────┴─────────┘
                                                  sum(total) = 103.50
```

_Figure: A join has no idea that `total` belongs to the order. It copies the
value onto every row that matches._

This is _row multiplication_. It isn't a bug in the join, which is meant to
return every matching pair. It turns into one when a value from the "one" side
is added up afterwards.

You can test for it without understanding anything else about the query. Count
the rows, and count the things you believe the rows to be:

```sql
SELECT count(*) AS rows, count(DISTINCT o.id) AS orders
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id
WHERE o.placed_at >= '2026-11-16'
  AND o.placed_at <  '2026-11-23';
```

```text
 rows  | orders
-------+--------
 22197 |  20359
(1 row)
```

If the two numbers are the same, a sum over the orders is safe. Here 1,838 rows
are repeats. (If your counts differ from ours, try `SHOW timezone`. Ours is UTC,
and further down we'll see why it matters.)

The tempting repair is to put a `DISTINCT` somewhere, because the problem is
duplicates and `DISTINCT` removes duplicates. Try it:

```sql
SELECT sum(DISTINCT o.total) AS revenue
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id
WHERE o.placed_at >= '2026-11-16'
  AND o.placed_at <  '2026-11-23';
```

```text
 revenue
----------
 28501.50
(1 row)
```

A million has become twenty-eight thousand. `DISTINCT` works on the values it is
given, and it was given totals. Every customer who paid 34.50 last week has been
merged into one. When you meet a `DISTINCT` in a query that somebody else wrote,
find out which duplicates it was hired to hide.

The real repair starts from question 1. Nadia wants to know how much money the
platform kept, and money is what `payments` records. The orders were never
needed:

```sql
SELECT sum(CASE kind WHEN 'charge' THEN amount ELSE -amount END) AS kept
FROM payments
WHERE status = 'succeeded'
  AND created_at >= '2026-11-16'
  AND created_at <  '2026-11-23';
```

```text
   kept
-----------
 955897.75
(1 row)
```

That's the bank's number, to the cent. It also lets us say where the 139,656.25
came from, and it turns out that the five lines held three mistakes:

| What the report did                            | Payments |     Amount |
| ---------------------------------------------- | -------: | ---------: |
| Counted failed charges as sales                |      617 |  30,531.00 |
| Counted an order again because it had a refund |    1,221 |  59,350.50 |
| Never subtracted the refunds                   |    1,222 |  49,774.75 |
| **Total**                                      |          | 139,656.25 |

The second line has 1,221 refunds, and the third has 1,222. Hold on to that. The
two lines don't count quite the same week, and in the worked example that turns
out to be worth 27.50.

When you do need columns from both sides, bring the "many" side down to one row
per key first, and join after that. Be twice as careful with two "many" tables
in one query. An order with three dishes and three payments comes out as nine
rows, and then both sides are wrong.

### NULL, and the courier who is not courier 7

Courier 7 delivered 1,614 orders this year. So how many were not hers? The two
answers ought to add up to a million:

```sql
SELECT count(*) FILTER (WHERE courier_id = 7)  AS hers,
       count(*) FILTER (WHERE courier_id <> 7) AS not_hers,
       count(*)                                AS orders
FROM orders;
```

```text
 hers | not_hers | orders
------+----------+---------
 1614 |   958053 | 1000000
(1 row)
```

(`FILTER` restricts one aggregate to some of the rows.
[Chapter 2](./aggregation-windows-ctes.md) makes much better use of it.) There
are 40,333 orders missing from both columns. They have no courier at all,
because they were cancelled or are still waiting for one. Bram's order is among
them.

In those rows `courier_id` is `NULL`, and a `NULL` stands for a value that isn't
known. Is an unknown courier the same as courier 7? Perhaps. Is she somebody
else? Perhaps. So `=` and `<>` both return `NULL`,[^comparison] and neither
filter lets the row in.

SQL works with _three-valued logic_: a condition is true, false, or unknown.
`WHERE`, `ON`, `HAVING`, and `FILTER` keep a row only when their condition is
true. (A `CHECK` constraint is the odd one out. It lets an unknown
pass.[^constraints])

`AND` and `OR` treat an unknown the way you would. If the other side already
settles the matter, the unknown doesn't matter:

```sql
\pset null (null)
SELECT NULL = NULL     AS equal,
       NULL AND false  AS "and",
       NULL OR true    AS "or",
       NOT NULL::boolean AS "not";
```

```text
 equal  | and | or |  not
--------+-----+----+--------
 (null) | f   | t  | (null)
(1 row)
```

The `\pset` line makes `psql` print something for a `NULL`. By default it prints
nothing, and that looks just like an empty string. Put it in your `~/.psqlrc`
today.

Look at the last column again, because it is the one that catches people. The
opposite of unknown is still unknown. You can't get the missing rows back by
putting a `NOT` in front. This is easy to forget when the column is a piece of
text:

```sql
SELECT count(*) FILTER (WHERE body LIKE '%late%')     AS late,
       count(*) FILTER (WHERE body NOT LIKE '%late%') AS not_late,
       count(*)                                       AS reviews
FROM reviews;
```

```text
 late | not_late | reviews
------+----------+---------
 5012 |   129260 |  191808
(1 row)
```

57,536 customers left a rating and no words. They didn't complain about
lateness, but `NOT LIKE` leaves them out all the same.

When you want a comparison that treats `NULL` like any other value, use
`IS DISTINCT FROM`. It always returns true or false:[^comparison]

```sql
SELECT count(*) AS not_hers
FROM orders
WHERE courier_id IS DISTINCT FROM 7;
```

```text
 not_hers
----------
   998386
(1 row)
```

Together with her 1,614 that makes a million. Use it as well to compare an old
value with a new one, where "it was empty before" is a change worth noticing.

`NULL` has two more habits, and they seem to contradict the rest. `DISTINCT`
treats all nulls as equal,[^distinct] and so does `GROUP BY`, which puts them
into one group. Most aggregates skip them. So `count(courier_id)` counts the
orders that have a courier, while `count(*)` counts rows. And `sum` over no rows
is `NULL`, where you'd expect a zero.[^aggregate] Bram has no refund, and watch
what that does to a subtraction:

```sql
SELECT o.id, o.total,
       o.total - sum(p.amount)              AS careless,
       o.total - coalesce(sum(p.amount), 0) AS careful
FROM orders AS o
LEFT JOIN payments AS p ON p.order_id = o.id AND p.kind = 'refund'
WHERE o.id IN (968550, 999963)
GROUP BY o.id
ORDER BY o.id;
```

```text
   id   | total | careless | careful
--------+-------+----------+---------
 968550 | 37.50 |    18.75 |   18.75
 999963 | 34.50 |   (null) |   34.50
(2 rows)
```

`coalesce` returns its first argument that isn't null. Put it around the
aggregate, right where the `NULL` is born. Further out, it can turn a real
mistake into a believable zero.

### Nobody is free

Friday, 19:00. The dispatcher's screen has a counter for couriers without an
open order. It has said the same thing for an hour:

```sql
SELECT count(*) AS free
FROM couriers
WHERE id NOT IN (
  SELECT courier_id FROM orders
  WHERE status IN ('placed', 'preparing', 'picked_up')
);
```

```text
 free
------
    0
(1 row)
```

The dispatcher can see six of them from the window, sharing a bag of chips.

`id NOT IN (4, 9, 12)` means `id <> 4 AND id <> 9 AND id <> 12`. Put a `NULL` in
that list and one of the conditions becomes unknown. An `AND` with an unknown in
it can be false, or it can be unknown, and it can never be true. With the list
`(4, 9, NULL)`, courier 9 gets false, which is right, because 9 is busy. Courier
5 is free, but `5 <> NULL` is unknown, so the whole condition is unknown and 5
isn't counted either. As soon as the subquery returns a single `NULL`, no row at
all gets through.[^not-in]

Where does the `NULL` come from? From the 78 open orders that have no courier
yet. The people waiting for a courier are the reason that the screen can't find
one.

`NOT EXISTS` asks a better question. It wants to know whether a matching row
exists, and that's always a yes or a no:

```sql
SELECT count(*) AS free
FROM couriers AS c
WHERE NOT EXISTS (
  SELECT FROM orders AS o
  WHERE o.courier_id = c.id
    AND o.status IN ('placed', 'preparing', 'picked_up')
);
```

```text
 free
------
  512
(1 row)
```

(The empty `SELECT` list is allowed. `EXISTS` only looks for rows.) You could
also add `courier_id IS NOT NULL` to the first query, until somebody removes it
because it looks redundant. With a subquery, use `NOT EXISTS`, always. Keep
`NOT IN` for a list of constants you typed yourself, and for a column that can't
be null. `courier_id NOT IN (7)` loses the same 40,333 orders as `<>` did.

There's a second reason, and it shows when the list gets long. Ask for the
customers who never placed an order. `orders.user_id` can't be null, so `NOT IN`
gives the right answer here, if you can wait for it:

```sql
EXPLAIN (COSTS OFF)
SELECT count(*) FROM users
WHERE id NOT IN (SELECT user_id FROM orders);
```

```text
 Finalize Aggregate
   ->  Gather
         Workers Planned: 2
         ->  Partial Aggregate
               ->  Parallel Index Only Scan using users_pkey on users
                     Filter: (NOT (ANY (id = (SubPlan 1).col1)))
                     SubPlan 1
                       ->  Materialize
                             ->  Seq Scan on orders
```

Postgres would rather load the list into a hash table once and look each user up
in it. The plan would then say `hashed SubPlan`.[^subplan] It does that only if
it expects the list to fit in the memory allowed for a hash table,[^hashable]
which is 8 MB by default.[^hash-mem] A million ids don't fit. So for each user
it goes through the saved list again until it finds a match. The same query is
fast in a test with a thousand orders, and falls off a cliff as the table grows.

We stopped it after 60 seconds. With `NOT EXISTS`, the same question took 45
milliseconds and found 170 people. (The machine is an Apple M4 Pro with Postgres
18.7 in Docker, here and in the rest of the chapter.)

> [!NOTE]
> PG 19: the planner can turn `NOT IN` into an anti-join when it can prove that
> neither side is ever null.[^pg19] Both columns above are `NOT NULL`, so the
> slow case should be one of those. The dispatcher's screen would still say 0,
> because the rules for `NULL` are the same.

> [!IMPORTANT]
> Three-valued logic belongs to standard SQL, and nearly every SQL database
> follows it.[^modern-sql] What you learned from the dispatcher's screen is true
> at your next job too.

### Every join answers a question

You know what a join does. When you read one, it helps to know which question it
was meant to answer, because then you can see whether it does.

The plainest one is "with its". An order with its restaurant, a payment with its
order. An inner join adds the columns of a row that must exist, and an order
without a partner disappears. With a foreign key that is `NOT NULL`, there's
always a partner. With `courier_id` there isn't, so a harmless-looking
`JOIN couriers` drops every order that is still waiting for one.

If the partner is optional, you need an _outer join_, which keeps the row and
fills the missing side with nulls. `LEFT JOIN` keeps the left side. There's a
`RIGHT JOIN` too, and you can live a full life without it. Let's ask how many
orders four neighboring restaurants got in the last hour:

```sql
SELECT r.name, count(o.id) AS orders
FROM restaurants AS r
LEFT JOIN orders AS o ON o.restaurant_id = r.id
  AND o.placed_at >= '2026-11-27 18:00+00'
WHERE r.id BETWEEN 1642 AND 1645
GROUP BY r.id
ORDER BY r.id;
```

```text
        name         | orders
---------------------+--------
 Blue Garden 1642    |      0
 Copper Lantern 1643 |      0
 Quiet Table 1644    |      1
 Golden Spoon 1645   |      0
(4 rows)
```

One order, and it's Bram's. Notice that we count `o.id`. The row of nulls that
stands for "no orders" is still a row, so `count(*)` would give every quiet
restaurant one order.

The time condition looks out of place in the `ON`, and sooner or later somebody
moves it to the `WHERE`, where conditions live:

```sql
SELECT r.name, count(o.id) AS orders
FROM restaurants AS r
LEFT JOIN orders AS o ON o.restaurant_id = r.id
WHERE r.id BETWEEN 1642 AND 1645
  AND o.placed_at >= '2026-11-27 18:00+00'
GROUP BY r.id
ORDER BY r.id;
```

```text
       name       | orders
------------------+--------
 Quiet Table 1644 |      1
(1 row)
```

`ON` decides what counts as a match, and `WHERE` comes after the join.[^joins]
By then `placed_at` is `NULL` for the quiet restaurants, the comparison is
unknown, and out they go. So if a `WHERE` mentions the right-hand table of a
`LEFT JOIN`, you're probably looking at an inner join in disguise. The honest
exception is `IS NULL`.

Often a query needs nothing from the other table and only wants to know whether
there is a match. Which customers ordered today, each of them once? That is a
_semi-join_, and SQL spells it `EXISTS` or `IN`:

```sql
SELECT count(*) AS customers_today
FROM users AS u
WHERE EXISTS (
  SELECT FROM orders AS o
  WHERE o.user_id = u.id AND o.placed_at >= '2026-11-27'
);
```

```text
 customers_today
-----------------
            1527
(1 row)
```

An ordinary join returns 1,561 rows, since some people have lunch and dinner. A
semi-join can't multiply anything, and that makes it the right cure for a join
that was only there to check something. "Only paid orders should count" was such
a check. The opposite question, whether there is no match, is an _anti-join_.
You've met it as `NOT EXISTS`. Older code writes it as a `LEFT JOIN` with
`WHERE o.id IS NULL`, which is that honest exception.

### Pairs, grids, and loops

The remaining joins are rarer, and each has one job that nothing else does as
well.

Did anyone order twice from the same restaurant within a quarter of an hour?
Both rows are in `orders`, so the table is joined to itself under two names:

```sql
SELECT a.user_id, a.total AS first, b.total AS second,
       b.placed_at - a.placed_at AS gap
FROM orders AS a
JOIN orders AS b ON b.user_id = a.user_id
  AND b.restaurant_id = a.restaurant_id
  AND b.placed_at > a.placed_at
  AND b.placed_at < a.placed_at + interval '15 minutes'
ORDER BY gap;
```

```text
 user_id | first  | second |   gap
---------+--------+--------+----------
    8485 | 109.00 |  32.50 | 00:11:22
      28 |   8.50 |  57.50 | 00:12:37
(2 rows)
```

User 28 was hungrier than expected. The condition to look for in a self-join is
the third one, `b.placed_at > a.placed_at`. Without something like it, every
order is paired with itself, and every real pair shows up twice.

A `CROSS JOIN` has no condition at all and pairs everything with everything.
That's how you build the grid of a report, so that the empty cells exist. Here
it makes six cells out of two cuisines and three hours, and a `LEFT JOIN` fills
in what it can:

```sql
SELECT c.cuisine, h.hour, count(t.cuisine) AS orders
FROM (VALUES ('indian'), ('italian')) AS c (cuisine)
CROSS JOIN generate_series(7, 9) AS h (hour)
LEFT JOIN (
  SELECT r.cuisine, extract(hour FROM o.placed_at) AS hour
  FROM orders AS o
  JOIN restaurants AS r ON r.id = o.restaurant_id
  WHERE o.placed_at >= '2026-11-27'
) AS t ON t.cuisine = c.cuisine AND t.hour = h.hour
GROUP BY c.cuisine, h.hour
ORDER BY c.cuisine, h.hour;
```

```text
 cuisine | hour | orders
---------+------+--------
 indian  |    7 |      0
 indian  |    8 |     26
 indian  |    9 |     21
 italian |    7 |      0
 italian |    8 |     22
 italian |    9 |     22
(6 rows)
```

Nobody orders at seven, and the report says so. With a plain `GROUP BY` those
two lines would be missing, and you'd have to notice their absence. A cross join
that nobody intended is another matter. It comes from an old-style
`FROM orders, payments` with a forgotten condition, and you'll notice it by the
fan.

To compare two lists, use `FULL JOIN`, which keeps the unmatched rows of both.
On one side we put last week's orders, and on the other the orders that had a
payment last week:

```sql
SELECT count(*) FILTER (WHERE p.order_id IS NULL) AS only_ordered,
       count(*) FILTER (WHERE o.id IS NULL)       AS only_paid
FROM (
  SELECT id FROM orders
  WHERE placed_at >= '2026-11-16' AND placed_at < '2026-11-23'
) AS o
FULL JOIN (
  SELECT DISTINCT order_id FROM payments
  WHERE created_at >= '2026-11-16' AND created_at < '2026-11-23'
) AS p ON p.order_id = o.id;
```

```text
 only_ordered | only_paid
--------------+-----------
            0 |         2
(1 row)
```

Two orders had a payment last week and were placed in some other week. We'll
find out who they are.

And then there is "the latest two for each". A subquery in `FROM` normally can't
see the tables beside it. `LATERAL` allows that, and the subquery is then
evaluated for each row on its left:[^joins]

```sql
SELECT r.name, l.id, l.total, l.placed_at
FROM restaurants AS r
CROSS JOIN LATERAL (
  SELECT o.id, o.total, o.placed_at
  FROM orders AS o
  WHERE o.restaurant_id = r.id
  ORDER BY o.placed_at DESC
  LIMIT 2
) AS l
WHERE r.id IN (1, 1644)
ORDER BY r.id, l.placed_at DESC;
```

```text
       name       |   id   | total |       placed_at
------------------+--------+-------+------------------------
 Little Spoon 1   | 999966 | 44.50 | 2026-11-27 18:54:18+00
 Little Spoon 1   | 999931 | 63.50 | 2026-11-27 18:47:55+00
 Quiet Table 1644 | 999963 | 34.50 | 2026-11-27 18:53:48+00
 Quiet Table 1644 | 998562 | 52.50 | 2026-11-27 09:13:40+00
(4 rows)
```

It's a `for` loop, and that is meant kindly. An ordinary join has no good way to
say "two per restaurant". A window function does, and chapter 2 compares them.
If a restaurant without orders should stay in the list, write
`LEFT JOIN LATERAL (…) ON true`.

### UNION throws money away

Joins put tables side by side. Set operations put them on top of each other. The
bank's number could also be written as a list of charges with a list of negative
refunds below it:

```sql
SELECT sum(amount) AS kept
FROM (
  SELECT amount FROM payments
  WHERE kind = 'charge' AND status = 'succeeded'
    AND created_at >= '2026-11-16' AND created_at < '2026-11-23'
  UNION
  SELECT -amount FROM payments
  WHERE kind = 'refund' AND status = 'succeeded'
    AND created_at >= '2026-11-16' AND created_at < '2026-11-23'
) AS ledger;
```

```text
   kept
----------
 12567.50
(1 row)
```

Nadia's week has now been worth a million, twenty-eight thousand, and twelve and
a half thousand. `UNION` removes duplicate rows from its result,[^set-ops] and
two people who both paid 34.50 are a duplicate if `amount` is the only column.
Write `UNION ALL` and you get 955,897.75. Make `UNION ALL` your default. Use the
short form only when you want the duplicates gone, and check that the rows carry
a key when you do.

The other two are `INTERSECT`, for rows that are in both results, and `EXCEPT`,
for rows of the first that aren't in the second. They remove duplicates too,
unless you add `ALL`.[^set-ops] In application queries they're rare.

For checking your own work, though, `EXCEPT` is wonderful. Say you've rewritten
a query and want to know whether it still returns the same thing. Subtract the
new one from the old one, and then the other way round. Write `EXCEPT ALL` for
this, because it keeps count of repeated rows. If both directions come back
empty, the two queries returned the same rows, the same number of times. (What
plain `EXCEPT` would miss is a question for the self-check.)

`INTERSECT` binds more tightly than the other two.[^set-ops] Nobody remembers
this, so use parentheses.

### A query inside a query

A subquery can stand in three places, and what it may return depends on which.

In an expression it has to be one value. This is a _scalar subquery_. If it
finds no row the value is `NULL`, and if it finds two, the query fails. Here is
a way to show each order with what was paid for it, which worked on every order
the author tried, Bram's among them:

```sql
SELECT o.id, o.total,
       (SELECT p.amount FROM payments AS p
        WHERE p.order_id = o.id) AS paid
FROM orders AS o
WHERE o.id IN (999963, 999966);
```

```text
ERROR:  more than one row returned by a subquery used as an expression
```

Order 999966 has two charges, because the first attempt failed. As errors go,
this is a good one. It's row multiplication again, and this time Postgres tells
you about it. Don't silence it with `LIMIT 1` unless you can say which row you
want and why.

The subquery above is also a _correlated subquery_: it mentions `o.id`, which
comes from outside. In principle it runs again for every outer row, and
sometimes it does so in practice. Here are the 20 orders that no restaurant has
accepted yet:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF)
SELECT o.id, o.total,
       (SELECT sum(p.amount) FROM payments AS p
        WHERE p.order_id = o.id AND p.status = 'succeeded') AS paid
FROM orders AS o
WHERE o.status = 'placed';
```

```text
 Seq Scan on orders o (actual rows=20.00 loops=1)
   Filter: (status = 'placed'::text)
   Rows Removed by Filter: 999980
   Buffers: shared hit=42736 read=173246
   SubPlan 1
     ->  Aggregate (actual rows=1.00 loops=20)
           Buffers: shared hit=32000 read=171700
           ->  Seq Scan on payments p (actual rows=1.00 loops=20)
                 Filter: ((order_id = o.id) AND (status = ...))
                 Rows Removed by Filter: 1089775
                 Buffers: shared hit=32000 read=171700
 ...
```

Look at `loops=20`. Postgres read the whole `payments` table twenty times, over
200,000 pages, to find twenty payments. For a million orders it would do that a
million times. An index on `order_id` turns each round into a handful of pages.
Then this is a perfectly good query for a screen with twenty orders.
[Chapter 4](./indexes-explain-optimization.md) adds that index. (Your plan may
begin with a `Gather`. The planner estimates from a random sample of the table,
and on some copies that tips it toward parallel workers. The twenty loops are
there either way.)

For all the orders of a week, do the work once. Put the subquery in `FROM`,
where it is called a _derived table_, and join to it:

```sql
SELECT count(*) AS orders, sum(o.total) AS charged, sum(p.kept) AS kept
FROM orders AS o
JOIN (
  SELECT order_id,
         sum(CASE kind WHEN 'charge' THEN amount ELSE -amount END) AS kept
  FROM payments
  WHERE status = 'succeeded'
  GROUP BY order_id
) AS p ON p.order_id = o.id
WHERE o.placed_at >= '2026-11-16'
  AND o.placed_at <  '2026-11-23';
```

```text
 orders |  charged   |   kept
--------+------------+-----------
  20359 | 1005672.50 | 955870.25
(1 row)
```

This is the shape to remember. The `GROUP BY` inside changes the grain of
`payments` to one row per order, so the join can't multiply anything. You may
add up columns from both sides. A `WITH` query does the same job under a name,
and we'll use it from here on.

The third place is after `IN` or `EXISTS`, and it has a trap that has nothing to
do with counting. How many orders come from people who have written a review?

```sql
SELECT count(*) AS orders
FROM orders
WHERE user_id IN (SELECT user_id FROM reviews);
```

```text
 orders
---------
 1000000
(1 row)
```

All of them, it seems. But `\d reviews` shows no `user_id`. A subquery can see
the columns of the query around it, so Postgres looked further out and found
`orders.user_id`. The condition says "this order's user is this order's user".

> [!WARNING]
> In a `DELETE`, the same typo selects every row of the table. Give every table
> in a subquery an alias and write it in front of every column. With
> `SELECT v.user_id FROM reviews AS v` you get an error, and you'll be glad of
> it.

### Money and other numbers

Everything so far was about reading. But a type decides which mistakes are
possible at all, and somebody has to choose it. We stored money as `numeric`.
Suppose we had taken `real`, and asked three times for the revenue of the year:

```sql
SELECT sum(total::real) AS year FROM orders;
SELECT sum(total::real) AS year FROM orders;
SELECT sum(total::real) AS year FROM orders;
```

```text
     year
---------------
 4.9091708e+07

     year
---------------
 4.9091808e+07

     year
---------------
 4.9092096e+07
```

You'll probably get three other numbers. A `real` keeps about six
digits,[^numeric] so it rounds as it adds. Parallel workers share out the rows a
little differently each time, and then the rounding differs too. The true sum is
49,091,674.00. `double precision` hides the problem for longer without removing
it. Ten times 0.1 comes to 0.9999999999999999.

So money is `numeric(10, 2)`, or `bigint` cents if your payment provider counts
in cents. The manual recommends `numeric` for money and admits that it is slow
next to integers.[^numeric] Floating point is for measurements, such as
latitudes, where the last digit was never true to begin with.

Ids are `bigint`. An `integer` ends at 2,147,483,647,[^numeric] and a table of
order items can get there. A warning about reading integers: `7 / 2` is `3`. A
percentage computed from two counts is silently cut down unless you begin with
`100.0 *`.

### Text and identifiers

Use `text`. In Postgres it performs the same as `varchar(n)`, apart from the
length check. `char(n)` pads what you give it with spaces, and is usually the
slowest of the three.[^text] If there's a real limit, say so in a `CHECK`
constraint, which can be changed later without touching the type. A
`varchar(255)` that nobody can explain isn't a real limit.

An id that arrives as a UUID goes in a `uuid` column. That takes 16
bytes,[^uuid] where the text form takes 36 characters. Whether your own keys
should be UUIDs is a question for [chapter 3](./writing-data-and-schemas.md).

### Time

Use `timestamptz` for anything that happened. The name is misleading, though. It
doesn't store a time zone. It converts what you give it to UTC, forgets where it
came from, and converts it again for whoever is looking. The plain `timestamp`
is worse than it seems. If you give it an offset, it throws the offset away and
doesn't warn you:[^datetime]

```sql
SELECT timestamp   '2026-11-27 20:00+01' AS dropped,
       timestamptz '2026-11-27 20:00+01' AS kept;
```

```text
       dropped       |          kept
---------------------+------------------------
 2026-11-27 20:00:00 | 2026-11-27 19:00:00+00
(1 row)
```

One of these is a moment. The other is a reading from a clock whose location
nobody wrote down. If a business rule depends on local time, such as "the
restaurant opens at 9", store the zone's name in a column of its own.

Then there are the edges of a period. This looks right, and it even reads well:

```sql
SELECT count(*) AS orders
FROM orders
WHERE placed_at BETWEEN '2026-11-16' AND '2026-11-22';
```

```text
 orders
--------
  17513
(1 row)
```

It misses 2,846 orders. `'2026-11-22'` as a timestamp is midnight, at the
beginning of Sunday, and `BETWEEN` ends right there.

```text A week cut with BETWEEN, and a week cut half open
              Mon 16  Tue 17  Wed 18  Thu 19  Fri 20  Sat 21  Sun 22  Mon 23
              ├───────┼───────┼───────┼───────┼───────┼───────┼───────┤
 BETWEEN      ████████████████████████████████████████████████
 >= and <     ████████████████████████████████████████████████████████
```

_Figure: `BETWEEN` two dates stops as the last day begins, so Sunday's orders
belong to nobody._

Always write a period as `>=` its start and `<` its end. The end of one week is
then the start of the next, so nothing falls between them and nothing counts
twice.

One thing is still missing from `'2026-11-16'`: whose midnight? Without an
offset, Postgres takes the time zone of your session.[^datetime] Ours is UTC. In
a session set to Berlin, Nadia's 955,897.75 becomes 955,952.75. In a report,
write the offset, or set the zone at the top of the script.

Postgres has a type for periods. A range type holds both ends in one value, and
`[)` says that the start is in and the end is out:

```sql
SELECT count(*) AS orders
FROM orders
WHERE placed_at <@ tstzrange('2026-11-16', '2026-11-23', '[)');
```

```text
 orders
--------
  20359
(1 row)
```

`<@` means "is contained in", and `&&` means "overlaps". For filtering by a
fixed period it makes no difference which form you write. Since version 17, the
planner turns `<@` into the two comparisons, so both can use an ordinary
index.[^pg17] Ranges are worth their column when the period itself is the data:
a shift, a reservation, a price that is valid for a month. In chapter 3 the
database will refuse two reservations that overlap, and it can only do that
because it knows what an overlap is.

### A status has five values, until it has six

`orders.status` is `text` with a `CHECK` that lists five words. An _enum_ would
do the same as a type of its own. It takes four bytes, sorts in the order you
declared, and refuses typos. You can add a value and rename one, but you can't
remove one or change their order without building the type again.[^enum] And a
status list does change, usually in the week somebody invents "scheduled for
later".

Use an enum for things that are settled, such as charge and refund. For a
status, `text` with a `CHECK` is easier to change. If the values have properties
of their own, such as a label or a color, they're rows. Give them a table and a
foreign key.

A _domain_ is a type with a rule attached: `money_amount` could be a
`numeric(10, 2)` that is never negative, declared once and used in eight tables.
The price is that people who read `\d orders` have to look up what the type
means.

Arrays are good for a short list that is always read and written as a whole. A
column `tags text[]` is fine. A column `courier_ids bigint[]` is a table that
you haven't made yet, since an array can't have a foreign key to `couriers`. The
manual hints at the same: if you keep searching for single elements, use a
separate table.[^arrays]

## Worked example

The operations team has its own weekly report, by cuisine. Nadia's query was
replaced on Monday, and by Tuesday someone asks whether this one is all right.
It's older and longer, and its author had heard about failed charges, because
there's a filter for them. This is
[`weekly_report.sql`](./code/reading/weekly_report.sql):

```sql
WITH week AS (
  SELECT timestamptz '2026-11-16 00:00+00' AS starts_at,
         timestamptz '2026-11-23 00:00+00' AS ends_at
), sold AS (
  SELECT o.id, o.restaurant_id, o.total,
         o.delivered_at - o.placed_at AS took,
         sum(i.quantity) AS dishes
  FROM orders AS o
  JOIN week AS w ON o.placed_at >= w.starts_at
                AND o.placed_at < w.ends_at
  JOIN order_items AS i ON i.order_id = o.id
  GROUP BY o.id
), money AS (
  SELECT p.order_id, p.kind, p.amount
  FROM payments AS p
  WHERE p.status = 'succeeded'
), rated AS (
  SELECT v.order_id, v.rating
  FROM reviews AS v
)
SELECT coalesce(r.cuisine, 'TOTAL') AS cuisine,
       count(DISTINCT s.id) AS orders,
       sum(s.dishes) AS dishes,
       sum(s.total) AS gross,
       coalesce(sum(m.amount) FILTER (WHERE m.kind = 'refund'), 0)
         AS refunds,
       sum(s.total)
         - coalesce(sum(m.amount) FILTER (WHERE m.kind = 'refund'), 0)
         AS net,
       round(avg(t.rating), 2) AS stars,
       round(100.0 * count(*) FILTER (WHERE s.took > interval '45 min')
         / count(*), 1) AS late
FROM sold AS s
JOIN restaurants AS r ON r.id = s.restaurant_id
LEFT JOIN money AS m ON m.order_id = s.id
LEFT JOIN rated AS t ON t.order_id = s.id
GROUP BY ROLLUP (r.cuisine)
ORDER BY GROUPING(r.cuisine), net DESC;
```

```text
 cuisine  | orders | dishes |   gross    | refunds  |    net     | stars | late
----------+--------+--------+------------+----------+------------+-------+------
 indian   |   4401 |  18359 |  228549.00 | 10708.25 |  217840.75 |  4.11 | 26.8
 mexican  |   3993 |  17275 |  213721.00 |  9808.00 |  203913.00 |  4.19 | 25.9
 turkish  |   4118 |  17242 |  211546.50 |  9514.00 |  202032.50 |  4.24 | 26.8
 japanese |   4030 |  17015 |  210772.00 | 10393.25 |  200378.75 |  4.17 | 25.3
 italian  |   3817 |  16295 |  200434.50 |  9378.75 |  191055.75 |  4.19 | 24.5
 TOTAL    |  20359 |  86186 | 1065023.00 | 49802.25 | 1015220.75 |  4.18 | 25.9
(6 rows)
```

Two things may be new. `WITH` gives a subquery a name, and `ROLLUP` adds the
total line at the bottom. Both are at home in
[chapter 2](./aggregation-windows-ctes.md). The rest is what we've been talking
about, so go through the five questions.

**1. What should one row be?** A cuisine, for one week, and a line for all of
them. The order count is 20,359, which we've seen before. A good sign, or so it
seems.

**2. What is one row after `FROM`?** Take the joins one at a time. The first one
that matters, `sold`, joins orders to their items and then groups by `o.id`. The
grain goes from order to item and back to order. That's correct, and it's the
shape from the last section. After it, one row is one order. Then:

- `restaurants` is joined on its primary key. Still one order.
- `money` is joined on `order_id`, and `payments` has no key on that. The filter
  on `succeeded` leaves one charge per order, but also the refund if there is
  one. A refunded order becomes two rows.
- `rated` is joined on `order_id`, which is unique in `reviews`. It adds no rows
  of its own.

The middle one is where the trouble should be, so count:

```sql
SELECT count(*) AS rows, count(DISTINCT o.id) AS orders
FROM orders AS o
LEFT JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
WHERE o.placed_at >= '2026-11-16' AND o.placed_at < '2026-11-23';
```

```text
 rows  | orders
-------+--------
 21580 |  20359
(1 row)
```

```mermaid
flowchart TB
  accTitle: Rows after each step of the report
  accDescr: sold has 20,359 rows. The join to restaurants keeps 20,359. The join to money raises it to 21,580. The join to rated keeps 21,580. GROUP BY returns 6.
  A["sold<br/>20,359"] --> B["restaurants<br/>20,359"]
  B --> C["money<br/>21,580"]
  C --> D["rated<br/>21,580"]
  D --> E["GROUP BY<br/>6"]
```

_Figure: The grain changes at `money`, and nothing after it changes it back._

The step to `money` adds 1,221 rows. That number was in the breakdown of Nadia's
report, as the orders counted again because of a refund. `GROUP BY` then folds
the repeats into the sums, so you have to count before that step to see them.

**3. Which rows does `WHERE` remove?** The outer query has no `WHERE`, but there
are filters inside the aggregates, and they follow the same rule. `took` is
`delivered_at - placed_at`. For the 827 cancelled orders it is `NULL`, so they
are never late, and yet `count(*)` puts them in the denominator. A restaurant
could improve its punctuality by cancelling more. That's a second bug, and it
has nothing to do with money.

**4. What does each aggregate add up?** `count(DISTINCT s.id)` counts orders and
survives the repeats. `sum(s.dishes)` and `sum(s.total)` don't. That lone
`DISTINCT` is the clue to look for first. Someone saw an order count that was
too high, fixed that column, and went home. The refunds are correct, because
they come from the "many" side, where each row is a real refund.

**5. Can I work out one row by hand?** Take two orders that got money back:

| Order  | What happened                      | Bank keeps | Report's gross | Report's net |
| ------ | ---------------------------------- | ---------: | -------------: | -----------: |
| 968418 | 34.50, cancelled and refunded      |       0.00 |          69.00 |        34.50 |
| 968550 | 37.50, half of it (18.75) refunded |      18.75 |          75.00 |        56.25 |

The report adds a refunded order once too often and then subtracts the refund.
For a cancelled order, the two cancel out, and it looks like a sale. For the
half refund, we'd appear to have earned more than the customer ever paid.

Now look back at the last line of the report. The net revenue is 1,015,220.75.
We know from the derived table that all orders of the week together cost
1,005,672.50. After refunds, the platform kept more than it charged. The report
had been saying so every week, in its own way.

The repair brings the money to one row per order before the join. It also counts
only orders that arrived when it asks how many were late. These are the parts
that change, and
[`weekly_report_fixed.sql`](./code/reading/weekly_report_fixed.sql) has all of
it:

```sql
refunded AS (
  SELECT p.order_id, sum(p.amount) AS amount
  FROM payments AS p
  WHERE p.kind = 'refund' AND p.status = 'succeeded'
  GROUP BY p.order_id
)
...
       count(*) AS orders,
       coalesce(sum(f.amount), 0) AS refunds,
       sum(s.total) - coalesce(sum(f.amount), 0) AS net,
       round(100.0 * count(*) FILTER (WHERE s.took > interval '45 min')
         / count(s.took), 1) AS late
...
LEFT JOIN refunded AS f ON f.order_id = s.id
LEFT JOIN reviews AS v ON v.order_id = s.id
```

```text
 cuisine  | orders | dishes |   gross    | refunds  |    net    | stars | late
----------+--------+--------+------------+----------+-----------+-------+------
 indian   |   4401 |  17319 |  215866.50 | 10708.25 | 205158.25 |  4.12 | 29.0
 mexican  |   3993 |  16295 |  201958.00 |  9808.00 | 192150.00 |  4.20 | 28.2
 turkish  |   4118 |  16326 |  200297.50 |  9514.00 | 190783.50 |  4.24 | 28.7
 japanese |   4030 |  16039 |  198397.00 | 10393.25 | 188003.75 |  4.18 | 27.5
 italian  |   3817 |  15387 |  189153.50 |  9378.75 | 179774.75 |  4.19 | 26.5
 TOTAL    |  20359 |  81366 | 1005672.50 | 49802.25 | 955870.25 |  4.18 | 28.0
(6 rows)
```

`count(*)` needs no `DISTINCT` any more. Even the ratings moved a little, since
refunded orders had been voting twice. And the kitchens cooked 4,820 fewer
dishes than we'd been congratulating them for.

### Proving it

What we want is the same figure from a direction that shares as little as
possible with the first. The report starts at `orders` and subtracts. So start
at `payments`, add up signed amounts, and compare every order:

```sql
WITH report AS (
  SELECT o.id, o.total - coalesce(f.amount, 0) AS net
  FROM orders AS o
  LEFT JOIN (
    SELECT order_id, sum(amount) AS amount
    FROM payments
    WHERE kind = 'refund' AND status = 'succeeded'
    GROUP BY order_id
  ) AS f ON f.order_id = o.id
), ledger AS (
  SELECT order_id AS id,
         sum(CASE kind WHEN 'charge' THEN amount ELSE -amount END) AS net
  FROM payments
  WHERE status = 'succeeded'
  GROUP BY order_id
)
SELECT count(*) AS orders,
       count(*) FILTER (WHERE r.net IS DISTINCT FROM l.net) AS wrong
FROM report AS r
FULL JOIN ledger AS l ON l.id = r.id;
```

```text
 orders  | wrong
---------+-------
 1000000 |     0
(1 row)
```

Every order of the year agrees. The totals come from `orders` and the charges
from `payments`, so those two really do check each other. The refunds come from
`payments` on both sides. If one were missing there, both sides would miss it,
and only the bank statement could tell us.

Had only one side known about an order, the `FULL JOIN` would have kept it.
`IS DISTINCT FROM` would then have counted it, where `<>` would have shrugged.

There's still a loose end. The report says 955,870.25 and the bank says
955,897.75. The difference is 27.50, and you may be tempted to let it go. But a
difference you can't explain is a bug you haven't met.

Remember the two orders in the `FULL JOIN`, paid last week and placed in
another? The report uses the time of the order, and the bank uses the time of
the payment. So look for payments where the two fall into different weeks:

```sql
SELECT o.id, o.placed_at, p.created_at AS paid_at, p.kind, p.amount
FROM payments AS p
JOIN orders AS o ON o.id = p.order_id
CROSS JOIN (VALUES (tstzrange('2026-11-16', '2026-11-23'))) AS w (week)
WHERE p.status = 'succeeded'
  AND (o.placed_at <@ w.week) <> (p.created_at <@ w.week)
ORDER BY p.created_at;
```

```text
   id   |       placed_at        |        paid_at         |  kind  | amount
--------+------------------------+------------------------+--------+--------
 967000 | 2026-11-15 22:08:35+00 | 2026-11-16 00:21:35+00 | refund |  21.50
 967100 | 2026-11-15 22:56:03+00 | 2026-11-16 00:24:03+00 | refund |   7.25
 987450 | 2026-11-22 22:53:21+00 | 2026-11-23 00:11:21+00 | refund |  56.25
(3 rows)
```

Three late dinners, refunded after midnight. Two of the refunds belong to the
week before, and the bank paid them in ours: 28.75. One belongs to our week and
was paid in the next: 56.25. And 955,870.25 + 56.25 − 28.75 is 955,897.75. Now
both numbers are right, we know why they differ, and Nadia can have either.

[`proof.sql`](./code/reading/proof.sql) runs these checks, and stops with an
error if one of them fails. What it can't tell you is which week a refund should
count in. Operations wants the week of the order. Accounting wants the week the
money moved. That's a decision for people, and the best place for it is a
sentence at the top of the report.

## Trade-offs and failure modes

**Correct but slow, or fast but wrong.** The `NOT IN` over a million orders was
correct, and we never saw it finish. Nadia's join was quick, and it was wrong by
almost fifteen percent. If you have to have one of the two, take the slow one,
because people notice slow. Then make it fast with the correct version as your
test. `EXCEPT ALL` in both directions will tell you if a clever rewrite lost
something.

**Shared subqueries that lie about their grain.** A derived table or a view
called `order_payments` gets joined by people who never read it. If it returns
two rows for some orders, each of them has Nadia's problem. Put the grain in the
name or in a comment, as in "one row per order".

**Duplicates that don't exist yet.** The fan-out hides while every order has one
payment. All tests pass. Then the first refund arrives, months later, and the
report drifts by an amount too small to notice. So ask what the keys allow, and
not what today's data looks like. If a rule says "one per order", a unique
constraint makes it true, and [chapter 3](./writing-data-and-schemas.md) is
where you add it.

**Types that are hard to change.** Going from `integer` to `bigint` rewrites the
table and its indexes. By default, `ALTER TABLE` locks out readers and writers
while it does.[^alter-table][^locks] On a small table nobody notices. On the
table that has just run out of ids, everyone does. Going from `varchar(50)` to
`text` needs no rewrite, because the bytes are the same. Turning `timestamp`
into `timestamptz` is the worst, for a reason that no lock explains: you have to
know which time zone the old values were in. Some of them, it'll turn out, were
in another one.

**Definitions.** We ended with two figures for the same week, and both were
right. No query can settle whether revenue includes the delivery fee or when a
refund counts. Ask before you write it, since it's awkward to ask afterwards.

## Tips and tricks

| Habit                                                      | What it saves you from                   |
| ---------------------------------------------------------- | ---------------------------------------- |
| Start reading at `FROM`                                    | Believing the column names               |
| Write the grain as a comment above each subquery           | Joining to something you misremember     |
| Compare `count(*)` with `count(DISTINCT key)` after a join | Sums that count twice                    |
| Aggregate first, then join                                 | The same, for good                       |
| Use `EXISTS` when you need no columns from the other table | A join that was only a check             |
| Give each table an alias, and write it before each column  | A subquery that finds the column outside |
| Write periods as `>=` and `<`                              | Losing the last day                      |
| Be suspicious of every `DISTINCT`                          | Fixing the symptom                       |
| Build a long query in steps, and look at ten rows of each  | Debugging forty lines at once            |
| Get the total a second way, from another table             | A Monday morning like Nadia's            |

## Cheat sheet

**Read a query:** one row of the result → one row after each join → rows lost in
`WHERE` → what each aggregate adds up → one row by hand.

| Join                 | Question it answers        | Rows for one row on the left              | Watch out for                     |
| -------------------- | -------------------------- | ----------------------------------------- | --------------------------------- |
| `JOIN`               | With its…                  | 0, 1, or many                             | Repeats, and rows without a match |
| `LEFT JOIN`          | …if there is one           | 1 or many                                 | A `WHERE` on the right-hand table |
| `FULL JOIN`          | Where do two lists differ? | 1 or many, and the right side's leftovers | Two "many" sides                  |
| `CROSS JOIN`         | Every combination          | All of the right side                     | Doing it by accident              |
| Self-join            | Which pairs?               | 0, 1, or many                             | Pairs with itself, pairs twice    |
| Semi: `EXISTS`, `IN` | Is there one?              | 0 or 1                                    | An unqualified column inside      |
| Anti: `NOT EXISTS`   | Is there none?             | 0 or 1                                    | `NOT IN` and one `NULL`           |
| `LATERAL`            | For each, the latest few   | Up to its `LIMIT`                         | `CROSS` drops rows with no result |

| With a `NULL`                                  | You get                              | Use                           |
| ---------------------------------------------- | ------------------------------------ | ----------------------------- |
| `x = NULL`, `x <> NULL`                        | unknown                              | `IS NULL`, `IS DISTINCT FROM` |
| `NOT` unknown                                  | unknown                              | `(…) IS NOT TRUE`             |
| unknown `AND false`, unknown `OR true`         | false, true                          |                               |
| `x NOT IN (…)`, with a null in `x` or the list | never true, unless the list is empty | `NOT EXISTS`                  |
| `count(x)`, `sum(x)`, `avg(x)`                 | nulls are skipped                    | `count(*)` to count rows      |
| `sum(x)` over no rows                          | `NULL`                               | `coalesce(sum(x), 0)`         |
| `GROUP BY`, `DISTINCT`, `UNION`                | nulls are equal to each other        |                               |

| For                    | Use                              | Avoid                                  |
| ---------------------- | -------------------------------- | -------------------------------------- |
| Money                  | `numeric(10, 2)`, `bigint` cents | `real`, `double precision`             |
| Ids and counters       | `bigint`                         | `integer`, if the table may grow       |
| Strings                | `text`, with a `CHECK` if needed | `char(n)`, `varchar(255)` out of habit |
| Moments                | `timestamptz`                    | `timestamp`                            |
| Days without a time    | `date`                           | Midnight in some time zone             |
| Periods as data        | `tstzrange`, `daterange`, `[)`   | Two columns, if they must not overlap  |
| Ids from elsewhere     | `uuid`                           | A UUID in a `text` column              |
| A status               | `text` with a `CHECK`            | An enum that will lose a value         |
| A list read as a whole | an array                         | An array of foreign keys               |

## Self-check

Answers are in [appendix A](./solutions.md).

1. A query joins `orders` to `reviews` and adds up `total`. Which orders does it
   count wrongly, and does it ever count one twice?
2. You compare two queries with `EXCEPT`, and the first minus the second is
   empty. Give two ways in which they can still differ.
3. `SELECT count(*) FROM orders NATURAL JOIN payments` returns 0 on our data.
   Look at `\d` for both tables and say why.
4. Why does moving a condition from `ON` to `WHERE` change a `LEFT JOIN` and
   never an inner join?
5. The operations report subtracts refunds, and for cancelled orders its net was
   exactly the original price. Explain it to someone who doesn't know SQL.

## Exercises

1. **Easy.** Before you run anything, write down true, false, or `NULL` for
   each: `1 IN (1, NULL)`, `2 IN (1, NULL)`, `2 NOT IN (1, NULL)`,
   `NULL IS DISTINCT FROM NULL`, `'' = NULL`, `coalesce(NULL, 1) = 1`. Then
   check.
2. **Easy.** Order 968550 has some items and some payments. Predict how many
   rows you get from joining `orders` to both tables at once, then count them.
3. **Easy.** Find the 170 customers who never ordered, once with `NOT EXISTS`,
   once with `LEFT JOIN`, and once with `EXCEPT`. Which of the three can't show
   you their names without help?
4. **Medium, a repair.** This should give the average rating and the number of
   dishes sold per cuisine over the whole year. The dishes are right and the
   ratings aren't. Say who gets too many votes, then fix it.

   ```sql
   SELECT r.cuisine, avg(v.rating) AS rating, sum(i.quantity) AS dishes
   FROM orders AS o
   JOIN restaurants AS r ON r.id = o.restaurant_id
   JOIN order_items AS i ON i.order_id = o.id
   LEFT JOIN reviews AS v ON v.order_id = o.id
   GROUP BY r.cuisine;
   ```

5. **Medium, a repair.** We stopped this query after a minute. Read it, say how
   often it goes through `orders`, and rewrite it to do so once. A restaurant
   without orders has to stay in the result.

   ```sql
   SELECT r.id, r.name,
          (SELECT count(*) FROM orders AS o
           WHERE o.restaurant_id = r.id) AS orders,
          (SELECT max(o.placed_at) FROM orders AS o
           WHERE o.restaurant_id = r.id) AS last_order
   FROM restaurants AS r;
   ```

6. **Medium.** Which restaurants had an order between 18:00 and 19:00 last
   Friday and none in the same hour today? Write it with a set operation, then
   with `EXISTS` and `NOT EXISTS`, and prove that the two agree.
7. **Medium.** For restaurants 1996 to 2000, show the latest order of 150.00 or
   more, with the customer's name. Keep a restaurant that never had one.
8. **Medium.** The finance office moves to Singapore, and the week now begins at
   midnight there. How many orders join last week's report, and how many leave
   it? `AT TIME ZONE` will help.
9. **Hard.** Counterexample golf. For each pair, invent the smallest tables with
   `VALUES` that make the two queries disagree: `count(*)` and `count(x)`,
   `UNION` and `UNION ALL`, `NOT IN` and `NOT EXISTS`, and a condition in `ON`
   and in `WHERE`. Fewest rows wins.
10. **Hard.** Write one query that returns the three parts of Nadia's 139,656.25
    as three columns, and a fourth with their sum. Every number has to come from
    the tables.

## Mini-project

Build the report that would have saved Nadia's Monday. It has one row for each
day of the week from 16 to 22 November, with these columns:

- the day
- what this day's orders brought in, after all their refunds
- the part of those refunds that was paid on a later day
- the refunds paid on this day for orders from earlier days
- what the bank kept on this day

Three things must be true of it. Write each one as a query that returns no rows
when it holds:

- On every day, orders after refunds, plus refunds paid later, minus refunds for
  earlier days, equals the bank. To the cent.
- The seven bank figures add up to 955,897.75.
- The report has seven rows, even if a day had no orders.

Then try to fool it. Open a transaction, lower one successful charge of that
week by 0.50, run your checks, and roll back. The first two should complain.
What would you have to break to wake the third? And why does the first say
nothing if you lower a refund that was paid on the day of its order?

If you want more, run the report for all 52 weeks and find the day on which the
most money moved across midnight.

## Sources

[^select]:
    PostgreSQL Global Development Group,
    [_SELECT_](https://www.postgresql.org/docs/18/sql-select.html), PostgreSQL
    18 Documentation, 2025.

[^planner]:
    PostgreSQL Global Development Group,
    [_Planner/Optimizer_](https://www.postgresql.org/docs/18/planner-optimizer.html),
    PostgreSQL 18 Documentation, 2025.

[^eval-order]:
    PostgreSQL Global Development Group,
    [_Expression Evaluation Rules_](https://www.postgresql.org/docs/18/sql-expressions.html#SYNTAX-EXPRESS-EVAL),
    PostgreSQL 18 Documentation, 2025.

[^comparison]:
    PostgreSQL Global Development Group,
    [_Comparison Functions and Operators_](https://www.postgresql.org/docs/18/functions-comparison.html),
    PostgreSQL 18 Documentation, 2025.

[^constraints]:
    PostgreSQL Global Development Group,
    [_Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html),
    PostgreSQL 18 Documentation, 2025.

[^distinct]:
    PostgreSQL Global Development Group,
    [_Select Lists_](https://www.postgresql.org/docs/18/queries-select-lists.html),
    PostgreSQL 18 Documentation, 2025.

[^aggregate]:
    PostgreSQL Global Development Group,
    [_Aggregate Functions_](https://www.postgresql.org/docs/18/functions-aggregate.html),
    PostgreSQL 18 Documentation, 2025.

[^not-in]:
    PostgreSQL Global Development Group,
    [_Subquery Expressions_](https://www.postgresql.org/docs/18/functions-subquery.html),
    PostgreSQL 18 Documentation, 2025.

[^pg19]:
    Richard Guo,
    [_Convert NOT IN sublinks to anti-joins when safe_](https://github.com/postgres/postgres/commit/383eb21eb),
    PostgreSQL commit 383eb21eb, 2026. Listed in the
    [release notes of version 19](https://www.postgresql.org/docs/19/release-19.html).

[^modern-sql]:
    Markus Winand,
    [_The Three-Valued Logic of SQL_](https://modern-sql.com/concept/three-valued-logic),
    modern-sql.com.

[^subplan]:
    PostgreSQL Global Development Group,
    [_Using EXPLAIN_](https://www.postgresql.org/docs/18/using-explain.html),
    PostgreSQL 18 Documentation, 2025.

[^locks]:
    PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 Documentation, 2025.

[^joins]:
    PostgreSQL Global Development Group,
    [_Table Expressions_](https://www.postgresql.org/docs/18/queries-table-expressions.html),
    PostgreSQL 18 Documentation, 2025.

[^set-ops]:
    PostgreSQL Global Development Group,
    [_Combining Queries_](https://www.postgresql.org/docs/18/queries-union.html),
    PostgreSQL 18 Documentation, 2025.

[^numeric]:
    PostgreSQL Global Development Group,
    [_Numeric Types_](https://www.postgresql.org/docs/18/datatype-numeric.html),
    PostgreSQL 18 Documentation, 2025.

[^text]:
    PostgreSQL Global Development Group,
    [_Character Types_](https://www.postgresql.org/docs/18/datatype-character.html),
    PostgreSQL 18 Documentation, 2025.

[^uuid]:
    PostgreSQL Global Development Group,
    [_UUID Type_](https://www.postgresql.org/docs/18/datatype-uuid.html),
    PostgreSQL 18 Documentation, 2025.

[^hashable]:
    PostgreSQL Global Development Group,
    [_subselect.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/optimizer/plan/subselect.c),
    function `subpath_is_hashable`, PostgreSQL 18 source code.

[^hash-mem]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 Documentation, 2025.

[^pg17]:
    PostgreSQL Global Development Group,
    [_PostgreSQL 17 Release Notes_](https://www.postgresql.org/docs/17/release-17.html),
    section "Optimizer", 2024.

[^datetime]:
    PostgreSQL Global Development Group,
    [_Date/Time Types_](https://www.postgresql.org/docs/18/datatype-datetime.html),
    PostgreSQL 18 Documentation, 2025.

[^enum]:
    PostgreSQL Global Development Group,
    [_Enumerated Types_](https://www.postgresql.org/docs/18/datatype-enum.html),
    PostgreSQL 18 Documentation, 2025.

[^arrays]:
    PostgreSQL Global Development Group,
    [_Arrays_](https://www.postgresql.org/docs/18/arrays.html), PostgreSQL 18
    Documentation, 2025.

[^alter-table]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Markus Winand, [_Modern SQL_](https://modern-sql.com). His pages on `NULL` and
  three-valued logic go much further than we did, and they say which databases
  agree.
- Dimitri Fontaine, [_The Art of PostgreSQL_](https://theartofpostgresql.com). A
  whole book on doing the work in SQL that you'd otherwise do in application
  code.
- The PostgreSQL wiki's
  [_Don't Do This_](https://wiki.postgresql.org/wiki/Don%27t_Do_This). A list of
  tempting mistakes, many of them about types, each with a note on when you may
  do it anyway.
- Our own entry on
  [data modeling](../../system-design/core-concepts/data-modeling.md), for the
  question that comes before all of this: which tables should exist.
