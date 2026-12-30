---
title: Solutions
summary:
  Answers to every self-check, exercise, and mini-project, chapter by chapter.
type: appendix
status: reviewed
tags: [postgresql, exercises]
last-verified: 2026-12-30
chapter: A
---

# Solutions

There is often more than one good answer. If yours differs and gives the same
rows, compare the plans. If it gives other rows, one of us has learned
something.

Each answer assumes a fresh copy of the data and the files that its chapter
tells you to load.

## Chapter 0: The premise and the setup

### Exercises

1. The constraint `reviews_order_id_key`. `\d reviews` lists it under "Indexes"
   as `UNIQUE CONSTRAINT, btree (order_id)`. A unique constraint is an index
   that refuses duplicates, which is why it shows up there.

2. `courier_positions` wins twice, with 252 MB and 4,382,138 rows. Its primary
   key takes another 173 MB, which `\di+ courier_positions_pkey` shows. An index
   on two columns of a table with four isn't a small thing. Chapter 16 finds a
   much smaller one for this table.

3. A kunefe at 11.50, a cheese pide at 11.00, and a doner plate at 12.00. That
   is 34.50, and the delivery was free.

   ```sql
   SELECT i.line_no, m.name, i.quantity, i.unit_price, o.delivery_fee, o.total
   FROM order_items AS i
   JOIN menu_items AS m ON m.id = i.menu_item_id
   JOIN orders AS o ON o.id = i.order_id
   WHERE i.order_id = 999963
   ORDER BY i.line_no;
   ```

4. On our machine the order by `id` took 0.05 ms, and the 11 orders of the user
   took 14 ms. `\d orders` shows one index, on `id`. The second query has
   nothing to help it, so it reads a million rows to return eleven. It is only
   as fast as 14 ms because everything was in memory and several processes
   shared the work.

5. The message is
   `insert or update on table "payments" violates foreign key constraint "payments_order_id_fkey"`,
   and the detail says that key 5000000 is not present in `orders`. It comes
   from `order_id bigint NOT NULL REFERENCES delivery.orders (id)`. Postgres
   built the name from the table, the column, and `fkey`.

6. Your session counts 0 rows, and the other one still counts 191,808. Nobody
   else sees a change before it commits. After the `ROLLBACK` you see 191,808
   again too. The rows were never removed from the disk, only marked, and
   chapter 5 shows you where.

### Mini-project

```sh
#!/usr/bin/env bash
set -euo pipefail

scale=${1:-1}
expected='13875516639479870938847|-16914936070638887677611'
psql=(docker compose exec -T db psql -U delivery -q -v ON_ERROR_STOP=1)

docker compose up -d --wait
"${psql[@]}" -f /code/schema.sql
"${psql[@]}" -v scale="$scale" -f /code/seed.sql

if [[ $scale == 1 ]]; then
  actual=$("${psql[@]}" -At -f /code/check.sql | tail -1)
  if [[ $actual != "$expected" ]]; then
    echo "the seed is not the book's: $actual" >&2
    exit 1
  fi
fi
echo "ready, at scale $scale"
```

Two details do most of the work. `set -euo pipefail` stops the script at the
first command that fails, and `ON_ERROR_STOP` makes `psql` count a failed
statement as a failure. Our three files set `ON_ERROR_STOP` themselves as well.
Without the first one, the script would say "ready" at any scale but 1, whatever
happened. At scale 1 the fingerprints would still catch it. Test them by
changing one row of `orders` between the seed and the check.

## Chapter 1: Reading and reasoning about queries

### Self-check

1. An order has at most one review, because `order_id` is unique in `reviews`,
   so nothing is counted twice. What goes wrong is the other direction. The
   inner join drops every order without a review, and that's four out of five.
   Use a `LEFT JOIN` if you want the rating next to the total.
2. The second query may have extra rows, which only the opposite subtraction
   shows. And the two may contain the same rows a different number of times,
   because plain `EXCEPT` removes duplicates before you see them. `EXCEPT ALL`
   in both directions covers both cases.
3. `NATURAL JOIN` compares every column that has the same name in both tables.
   Here those are `id` and `status`. An order's status is `delivered` or
   `cancelled` or the like, and a payment's is `succeeded` or `failed`, so no
   pair ever matches. If it weren't for `status`, you'd get a table of unrelated
   orders and payments that happen to share a number, which is worse.
4. An inner join returns only the matches, so it makes no difference whether a
   pair fails in `ON` or right after it in `WHERE`. A `LEFT JOIN` adds the
   unmatched rows after `ON` has been decided. A condition in `WHERE` then looks
   at those rows too, finds `NULL`, and throws them out.
5. The report wrote down the price of a cancelled order twice, once for the
   payment and once for the refund. Then it subtracted the refund once. Two
   minus one leaves one, so the order looked as if it had been sold.

### Exercises

**1.** True, `NULL`, `NULL`, false, `NULL`, true.

```sql
SELECT 1 IN (1, NULL)             AS a,
       2 IN (1, NULL)             AS b,
       2 NOT IN (1, NULL)         AS c,
       NULL IS DISTINCT FROM NULL AS d,
       '' = NULL                  AS e,
       coalesce(NULL, 1) = 1      AS f;
```

The first is true because one match settles it. In the second, 2 might be equal
to the unknown value, so nobody can say. And an empty string is a perfectly
known value, so comparing it with `NULL` is as unknown as any other comparison.

**2.** Nine. The order has three items and three payments, and the join returns
every combination. Neither the items nor the payments can be added up from that
result.

```sql
SELECT count(*) AS rows
FROM orders AS o
JOIN order_items AS i ON i.order_id = o.id
JOIN payments AS p ON p.order_id = o.id
WHERE o.id = 968550;
```

**3.** All three find 170.

```sql
SELECT count(*) FROM users AS u
WHERE NOT EXISTS (SELECT FROM orders AS o WHERE o.user_id = u.id);

SELECT count(*) FROM users AS u
LEFT JOIN orders AS o ON o.user_id = u.id
WHERE o.id IS NULL;

SELECT count(*) FROM (
  SELECT id FROM users EXCEPT SELECT user_id FROM orders
) AS never;
```

`EXCEPT` compares whole rows, and `orders` has no names in it. So it can only
give you the ids, and you have to join back to `users` for the rest. In the
second query, test a column that can't be null in a real match, such as the
primary key.

**4.** An order with four dishes votes four times. The join to `order_items`
repeats the order, and its review with it. The dishes are right, because each
item still appears once: a review can't multiply anything. Bring the items down
to one row per order first.

```sql
SELECT r.cuisine, avg(v.rating) AS rating, sum(i.dishes) AS dishes
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
JOIN (
  SELECT order_id, sum(quantity) AS dishes
  FROM order_items
  GROUP BY order_id
) AS i ON i.order_id = o.id
LEFT JOIN reviews AS v ON v.order_id = o.id
GROUP BY r.cuisine
ORDER BY r.cuisine;
```

Indian food goes from 4.1704 to 4.1684. The difference is tiny, and that is why
a wrong average can live for years.

**5.** There are two subqueries and 2,000 restaurants, so the query goes through
`orders` 4,000 times. `EXPLAIN` shows a `Seq Scan on orders` below each of the
two subplans. One join and one `GROUP BY` do it in a single pass:

```sql
SELECT r.id, r.name, count(o.id) AS orders, max(o.placed_at) AS last_order
FROM restaurants AS r
LEFT JOIN orders AS o ON o.restaurant_id = r.id
GROUP BY r.id
ORDER BY r.id;
```

The `LEFT JOIN` keeps a restaurant without orders, and `count(o.id)` gives it a
zero. Every restaurant in the seed has orders, so test that with a new row in a
transaction you roll back.

**6.** There are 242 of them.

```sql
CREATE TEMP TABLE with_set AS
SELECT restaurant_id FROM orders
WHERE placed_at >= '2026-11-20 18:00+00' AND placed_at < '2026-11-20 19:00+00'
EXCEPT
SELECT restaurant_id FROM orders
WHERE placed_at >= '2026-11-27 18:00+00' AND placed_at < '2026-11-27 19:00+00';

CREATE TEMP TABLE with_exists AS
SELECT r.id AS restaurant_id
FROM restaurants AS r
WHERE EXISTS (
  SELECT FROM orders AS o
  WHERE o.restaurant_id = r.id
    AND o.placed_at >= '2026-11-20 18:00+00'
    AND o.placed_at < '2026-11-20 19:00+00'
) AND NOT EXISTS (
  SELECT FROM orders AS o
  WHERE o.restaurant_id = r.id
    AND o.placed_at >= '2026-11-27 18:00+00'
    AND o.placed_at < '2026-11-27 19:00+00'
);

(TABLE with_set EXCEPT ALL TABLE with_exists)
UNION ALL
(TABLE with_exists EXCEPT ALL TABLE with_set);
```

The last statement returns no rows, so the two agree. Its parentheses matter.
Without them, set operations of the same rank are taken from left to right.

**7.** Only restaurant 1997 ever had an order that large. The other four stay in
the list because of `LEFT JOIN LATERAL`.

```sql
SELECT r.id, r.name, l.placed_at, l.total, l.full_name
FROM restaurants AS r
LEFT JOIN LATERAL (
  SELECT o.placed_at, o.total, u.full_name
  FROM orders AS o
  JOIN users AS u ON u.id = o.user_id
  WHERE o.restaurant_id = r.id AND o.total >= 150
  ORDER BY o.placed_at DESC
  LIMIT 1
) AS l ON true
WHERE r.id BETWEEN 1996 AND 2000
ORDER BY r.id;
```

**8.** 1,754 orders join and 1,806 leave. A `timestamp` without a zone, taken
`AT TIME ZONE 'Asia/Singapore'`, becomes the moment when clocks there showed
that time.

```sql
WITH w AS (
  SELECT tstzrange('2026-11-16', '2026-11-23') AS utc,
         tstzrange(timestamp '2026-11-16' AT TIME ZONE 'Asia/Singapore',
                   timestamp '2026-11-23' AT TIME ZONE 'Asia/Singapore') AS sg
)
SELECT count(*) FILTER (WHERE o.placed_at <@ w.sg
                          AND NOT o.placed_at <@ w.utc) AS joining,
       count(*) FILTER (WHERE o.placed_at <@ w.utc
                          AND NOT o.placed_at <@ w.sg)  AS leaving
FROM orders AS o
CROSS JOIN w;
```

**9.** One row is enough for the first pair, and two are enough for the others.

```sql
-- 1 and 0
SELECT count(*), count(x) FROM (VALUES (NULL::int)) AS t (x);

-- 1, then 2
SELECT count(*) FROM (VALUES (1) UNION VALUES (1)) AS t;
SELECT count(*) FROM (VALUES (1) UNION ALL VALUES (1)) AS t;

-- 0, then 1
SELECT count(*) FROM (VALUES (1)) AS a (x)
WHERE x NOT IN (SELECT y FROM (VALUES (NULL::int)) AS b (y));
SELECT count(*) FROM (VALUES (1)) AS a (x)
WHERE NOT EXISTS (SELECT FROM (VALUES (NULL::int)) AS b (y) WHERE y = x);

-- 1, then 0
SELECT count(*) FROM (VALUES (1)) AS a (x)
LEFT JOIN (VALUES (1)) AS b (y) ON y = x AND y > 1;
SELECT count(*) FROM (VALUES (1)) AS a (x)
LEFT JOIN (VALUES (1)) AS b (y) ON y = x WHERE y > 1;
```

If you allow empty tables, you can beat us on the last one. Small
counterexamples like these make good unit tests for a report.

**10.** The first two parts come from the joined rows, and the third from the
refunds that the bank paid during the week.

```sql
WITH repeated AS (
  SELECT sum(o.total) FILTER (WHERE p.status = 'failed') AS failed_charges,
         sum(o.total) FILTER (WHERE p.kind = 'refund')   AS refund_rows
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id
  WHERE o.placed_at >= '2026-11-16' AND o.placed_at < '2026-11-23'
), paid_back AS (
  SELECT sum(amount) AS refunds
  FROM payments
  WHERE kind = 'refund' AND status = 'succeeded'
    AND created_at >= '2026-11-16' AND created_at < '2026-11-23'
)
SELECT failed_charges, refund_rows, refunds,
       failed_charges + refund_rows + refunds AS difference
FROM repeated
CROSS JOIN paid_back;
```

```text
 failed_charges | refund_rows | refunds  | difference
----------------+-------------+----------+------------
       30531.00 |    59350.50 | 49774.75 |  139656.25
(1 row)
```

The `CROSS JOIN` is safe because both sides are exactly one row. The sum fits to
the cent because no charge was made in another week than its order. If one had
been, a fourth part would be missing.

### Mini-project

Each column gets a derived table with one row per day, and a series of days
holds them together. Because every one of them is grouped by day, no join can
multiply anything, and a day without orders still gets its row.

```sql
CREATE TEMP VIEW daily AS
WITH moved AS (
  SELECT o.placed_at::date AS ordered_on, p.created_at::date AS paid_on,
         p.amount
  FROM payments AS p
  JOIN orders AS o ON o.id = p.order_id
  WHERE p.status = 'succeeded' AND p.kind = 'refund'
    AND p.created_at::date > o.placed_at::date
), ordered AS (
  SELECT o.placed_at::date AS day, sum(o.total - coalesce(f.amount, 0)) AS net
  FROM orders AS o
  LEFT JOIN (
    SELECT order_id, sum(amount) AS amount
    FROM payments
    WHERE kind = 'refund' AND status = 'succeeded'
    GROUP BY order_id
  ) AS f ON f.order_id = o.id
  GROUP BY o.placed_at::date
), later AS (
  SELECT ordered_on AS day, sum(amount) AS amount
  FROM moved GROUP BY ordered_on
), earlier AS (
  SELECT paid_on AS day, sum(amount) AS amount
  FROM moved GROUP BY paid_on
), bank AS (
  SELECT created_at::date AS day,
         sum(CASE kind WHEN 'charge' THEN amount ELSE -amount END) AS kept
  FROM payments
  WHERE status = 'succeeded'
  GROUP BY created_at::date
)
SELECT d.day::date                AS day,
       coalesce(o.net, 0)         AS orders_net,
       coalesce(l.amount, 0)      AS refunded_later,
       coalesce(e.amount, 0)      AS for_earlier_days,
       coalesce(b.kept, 0)        AS bank
FROM generate_series(date '2026-11-16', date '2026-11-22',
                     interval '1 day') AS d (day)
LEFT JOIN ordered AS o ON o.day = d.day
LEFT JOIN later   AS l ON l.day = d.day
LEFT JOIN earlier AS e ON e.day = d.day
LEFT JOIN bank    AS b ON b.day = d.day;

SELECT * FROM daily ORDER BY day;
```

```text
    day     | orders_net | refunded_later | for_earlier_days |   bank
------------+------------+----------------+------------------+-----------
 2026-11-16 |  128150.00 |          52.25 |            28.75 | 128173.50
 2026-11-17 |  122124.75 |          36.25 |            52.25 | 122108.75
 2026-11-18 |  131606.00 |          21.75 |            36.25 | 131591.50
 2026-11-19 |  128614.00 |          71.50 |            21.75 | 128663.75
 2026-11-20 |  181674.75 |           4.50 |            71.50 | 181607.75
 2026-11-21 |  130595.75 |          50.00 |             4.50 | 130641.25
 2026-11-22 |  133105.00 |          56.25 |            50.00 | 133111.25
(7 rows)
```

A refund that is paid later has already been taken off `orders_net`, but the
bank hasn't paid it yet. So you add it back for this day, and subtract it on the
day it's paid. The 28.75 on Monday and the 56.25 on Sunday are the three late
dinners from the worked example. Everything in between moves within the week.

The three checks return nothing when all is well:

```sql
SELECT * FROM daily
WHERE orders_net + refunded_later - for_earlier_days <> bank;

SELECT sum(bank) FROM daily
HAVING sum(bank) IS DISTINCT FROM 955897.75;

SELECT count(*) FROM daily
HAVING count(*) <> 7;
```

Now break something:

```sql
BEGIN;
UPDATE payments SET amount = amount - 0.50
WHERE order_id = 970000 AND kind = 'charge' AND status = 'succeeded';

SELECT * FROM daily
WHERE orders_net + refunded_later - for_earlier_days <> bank;
ROLLBACK;
```

```text
    day     | orders_net | refunded_later | for_earlier_days |   bank
------------+------------+----------------+------------------+-----------
 2026-11-17 |  122124.75 |          36.25 |            52.25 | 122108.25
(1 row)
```

The first check names the day, and there are fewer than 3,000 orders left to
look through. The second complains as well, since the week now adds up to
955,897.25. The third stays silent, and it should. It only counts the days. To
wake it, break the report itself: replace the series of days with the days found
in `orders`, and give it a day without any.

The first check works because its two sides start from different tables. The
charge comes from `payments`, and the total comes from `orders`. A refund is
different. `orders_net` and `bank` both take it from `payments`, so if you lower
one that was paid on the day of its order, both sides move by the same 0.50 and
the check is happy. Only the second one notices, because it compares with a
number that came from outside.

## Chapter 2: Aggregation, windows and CTEs

### Self-check

1. The rate becomes 100%. `WHERE` removes the other orders before anything is
   counted, so the numerator and the denominator both hold cancelled orders
   only. In the `FILTER`, the condition touches one count and leaves the total
   alone.
2. The default frame runs from the start of the partition to the last peer of
   the current row. The first row is inside it from everywhere. The last row is
   inside it only when you're standing on the last row, or on one of its peers.
3. `now()` changes nothing, because it isn't volatile: it returns the same value
   for the whole transaction. The CTE is still folded. `random()` is volatile,
   so the CTE counts as having side effects and is computed separately, even
   with `NOT MATERIALIZED`.
4. Eight minutes, from the first position to the last. Neither gap is longer
   than five minutes, so it's one shift. Twelve would mean paying four more
   minutes after 10:08 for a phone that said nothing.
5. The old one. All parts of the statement use the same snapshot. To see the new
   values, read what `RETURNING` hands over.
6. When there is exactly one row for every calendar day. One missing day makes
   the seven rows reach too far back, and two rows for one day make them stop
   short.

### Exercises

1. The two counts add up to 20, and there are 21 orders. The missing one is
   Bram's, which is still `preparing`.

   ```sql
   SELECT count(*) AS orders,
          count(*) FILTER (WHERE status = 'delivered') AS delivered,
          count(*) FILTER (WHERE status = 'cancelled') AS cancelled
   FROM orders
   WHERE restaurant_id = 1644 AND placed_at >= timestamptz '2026-11-01 00:00+00';
   ```

   ```text
    orders | delivered | cancelled
   --------+-----------+-----------
        21 |        19 |         1
   ```

2. One row per kind, and the latest one: that's `DISTINCT ON`. The `id` breaks a
   tie between two payments of the same moment.

   ```sql
   SELECT DISTINCT ON (kind) kind, amount, created_at
   FROM payments
   WHERE order_id = 50 AND status = 'succeeded'
   ORDER BY kind, created_at DESC, id DESC;
   ```

   ```text
     kind  | amount |       created_at
   --------+--------+------------------------
    charge |  34.00 | 2025-11-28 08:21:23+00
    refund |  34.00 | 2025-11-28 08:31:03+00
   ```

3. No. The cars' median is the same as that of the bikes, and their 90th
   percentile is two minutes better. The seed draws delivery times without
   looking at the vehicle, so the differences are chance. Keep the count next to
   a percentile, so that a reader can judge how much to believe.

   ```sql
   SELECT c.vehicle, count(*) AS deliveries,
          percentile_cont(0.5) WITHIN GROUP (
            ORDER BY o.delivered_at - o.placed_at) AS median,
          percentile_disc(0.9) WITHIN GROUP (
            ORDER BY o.delivered_at - o.placed_at) AS p90
   FROM orders AS o JOIN couriers AS c ON c.id = o.courier_id
   WHERE o.status = 'delivered'
     AND o.placed_at >= timestamptz '2026-11-26 00:00+00'
     AND o.placed_at <  timestamptz '2026-11-27 00:00+00'
   GROUP BY c.vehicle
   ORDER BY c.vehicle;
   ```

   ```text
    vehicle | deliveries |  median  |   p90
   ---------+------------+----------+----------
    bike    |       1356 | 00:28:00 | 01:04:00
    car     |        429 | 00:28:00 | 01:02:00
    scooter |        844 | 00:30:00 | 01:03:00
   ```

4. Three distinct times means `dense_rank`. The `id` has to leave the window's
   `ORDER BY`, because with it there are no ties. For Emil you get four orders.
   For Bas Berg you'd get more than `rank` gives, since his two 65s use up one
   place and the 64 is third.

   ```sql
   WITH ranked AS (
     SELECT courier_id, id, delivered_at - placed_at AS took,
            dense_rank() OVER (PARTITION BY courier_id
                               ORDER BY delivered_at - placed_at DESC) AS place
     FROM orders
     WHERE status = 'delivered'
       AND placed_at >= timestamptz '2026-11-20 19:00+00'
   )
   SELECT id, took, place FROM ranked
   WHERE courier_id = 4 AND place <= 3
   ORDER BY place, id;
   ```

   ```text
      id   |   took   | place
   --------+----------+-------
    989678 | 01:13:00 |     1
    984964 | 01:05:00 |     2
    979794 | 01:03:00 |     3
    994051 | 01:03:00 |     3
   ```

5. 14.21. Without the five empty days you'd get 49.75, which is the mean of the
   two days that had sales.

   ```sql
   WITH daily AS (
     SELECT placed_at::date AS day, sum(total) AS sales
     FROM orders
     WHERE restaurant_id = 1644 AND status <> 'cancelled'
       AND placed_at >= timestamptz '2026-11-12 00:00+00'
       AND placed_at <  timestamptz '2026-11-19 00:00+00'
     GROUP BY placed_at::date
   )
   SELECT round(avg(coalesce(daily.sales, 0)), 2) AS mean, count(*) AS days
   FROM generate_series(timestamp '2026-11-12', timestamp '2026-11-18',
                        interval '1 day') AS d(day)
   LEFT JOIN daily ON daily.day = d.day::date;
   ```

   ```text
    mean  | days
   -------+------
    14.21 |    7
   ```

6. Subtotals for both columns need `CUBE`, and each column needs its own
   `GROUPING`. That day has 11 rows, among them 93 cancelled orders with no
   courier.

   ```sql
   SELECT CASE WHEN GROUPING(c.vehicle) = 1 THEN 'all vehicles'
               ELSE coalesce(c.vehicle, 'no courier') END AS vehicle,
          CASE WHEN GROUPING(o.status) = 1 THEN 'all statuses'
               ELSE o.status END AS status,
          count(*) AS orders
   FROM orders AS o LEFT JOIN couriers AS c ON c.id = o.courier_id
   WHERE o.placed_at >= timestamptz '2026-11-26 00:00+00'
     AND o.placed_at <  timestamptz '2026-11-27 00:00+00'
   GROUP BY CUBE (c.vehicle, o.status)
   ORDER BY GROUPING(c.vehicle), c.vehicle, GROUPING(o.status), o.status;
   ```

   ```text
      vehicle    |    status    | orders
   --------------+--------------+--------
    bike         | delivered    |   1356
    bike         | all statuses |   1356
    ...
    no courier   | cancelled    |     93
    no courier   | all statuses |     93
    all vehicles | cancelled    |     93
    all vehicles | delivered    |   2629
    all vehicles | all statuses |   2722
   ```

7. Order 2 is lost. It has the same time as order 3, so it isn't before it.
   Compare the whole sort key, and it comes back:

   ```sql
   WITH feed(id, placed_at) AS (
     VALUES (3, timestamptz '2026-11-27 12:00+00'),
            (2, timestamptz '2026-11-27 12:00+00'),
            (1, timestamptz '2026-11-27 11:00+00')
   )
   SELECT id FROM feed
   WHERE (placed_at, id) < (timestamptz '2026-11-27 12:00+00', 3)
   ORDER BY placed_at DESC, id DESC;
   ```

   ```text
    id
   ----
     2
     1
   ```

8. Twice, once under 20003 and once under 20002. A cycle is a user who appears
   twice on one path. These are two paths that meet. Bram is found again on
   both, so now there are two rows with `is_cycle`. To count people, use
   `count(DISTINCT user_id)`.

   ```sql
   WITH RECURSIVE invited(by_user, user_id) AS (
     VALUES (14571, 20001), (14571, 20002), (20001, 20003),
            (20003, 20004), (20004, 14571), (20002, 20004)
   ), tree AS (
     SELECT 14571 AS user_id, 0 AS depth
     UNION ALL
     SELECT i.user_id, t.depth + 1
     FROM tree AS t JOIN invited AS i ON i.by_user = t.user_id
   ) CYCLE user_id SET is_cycle USING path
   SELECT user_id, depth, is_cycle, path FROM tree ORDER BY path;
   ```

   ```text
    user_id | depth | is_cycle |                   path
   ---------+-------+----------+-------------------------------------------
      14571 |     0 | f        | {(14571)}
      20001 |     1 | f        | {(14571),(20001)}
      20003 |     2 | f        | {(14571),(20001),(20003)}
      20004 |     3 | f        | {(14571),(20001),(20003),(20004)}
      14571 |     4 | t        | {(14571),(20001),(20003),(20004),(14571)}
      20002 |     1 | f        | {(14571),(20002)}
      20004 |     2 | f        | {(14571),(20002),(20004)}
      14571 |     3 | t        | {(14571),(20002),(20004),(14571)}
   ```

9. Take the smallest id from the index, then ask for the next larger one, and
   repeat until there is none. It's 601 short index lookups and about 2,300
   pages, where the original reads the table's 32,000 pages. The inner `SELECT`
   is in the output list because it has to return a row with NULL at the end,
   and that NULL stops the recursion.

   ```sql
   WITH RECURSIVE seen(courier_id) AS (
     (SELECT courier_id FROM courier_positions ORDER BY courier_id LIMIT 1)
     UNION ALL
     SELECT (SELECT p.courier_id FROM courier_positions AS p
             WHERE p.courier_id > s.courier_id
             ORDER BY p.courier_id LIMIT 1)
     FROM seen AS s
     WHERE s.courier_id IS NOT NULL
   )
   SELECT count(*) AS couriers FROM seen WHERE courier_id IS NOT NULL;
   ```

   ```text
    couriers
   ----------
         600
   ```

10. There are two shifts, 23:58 to 00:07 and a single position at 00:13. Seven
    minutes of the first fall after midnight. Without the first position, the
    shift begins at 00:02 and only five are left. The two minutes from midnight
    to 00:02 can be seen only by someone who knows about 23:58.

    ```sql
    WITH pings(at) AS (
      VALUES (timestamptz '2026-11-26 23:58+00'),
             (timestamptz '2026-11-27 00:02+00'),
             (timestamptz '2026-11-27 00:07+00'),
             (timestamptz '2026-11-27 00:13+00')
    ), gaps AS (
      SELECT at, at - lag(at) OVER (ORDER BY at) AS gap FROM pings
    ), numbered AS (
      SELECT at, count(*) FILTER (WHERE gap IS NULL OR gap > interval '5 minutes')
                   OVER (ORDER BY at ROWS UNBOUNDED PRECEDING) AS shift_no
      FROM gaps
    )
    SELECT shift_no,
           max(at) - greatest(min(at), timestamptz '2026-11-27 00:00+00')
             AS after_midnight
    FROM numbered
    GROUP BY shift_no
    HAVING max(at) >= timestamptz '2026-11-27 00:00+00'
    ORDER BY shift_no;
    ```

    ```text
     shift_no | after_midnight
    ----------+----------------
            1 | 00:07:00
            2 | 00:00:00
    ```

11. As written below, both references become index scans that read one row each.
    Take the keywords out, and Postgres copies a million rows to a temporary
    file and scans the copy twice.

    ```sql
    EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
    WITH o AS NOT MATERIALIZED (SELECT id, total FROM orders)
    SELECT a.total, b.total
    FROM o AS a CROSS JOIN o AS b
    WHERE a.id = 999962 AND b.id = 999963;
    ```

    It gets worse when the CTE does a lot of work and both uses need all of it.
    Let the CTE compute sales per restaurant, and compare each restaurant with
    the average over all of them. Folded, the same million orders are grouped
    twice.

### Mini-project

The hours come from `generate_series`, and the running total goes over the
filled hours, so that quiet ones repeat the last value and don't leave a hole.

```sql
WITH hourly AS (
  SELECT date_trunc('hour', placed_at) AS hour, count(*) AS orders,
         count(*) FILTER (WHERE status = 'delivered') AS delivered,
         count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
         sum(total) FILTER (WHERE status <> 'cancelled') AS sales
  FROM orders
  WHERE restaurant_id = 1
    AND placed_at >= timestamptz '2026-11-26 00:00+00'
    AND placed_at <  timestamptz '2026-11-27 00:00+00'
  GROUP BY 1
)
SELECT h.hour::time, coalesce(orders, 0) AS orders,
       coalesce(delivered, 0) AS delivered, coalesce(cancelled, 0) AS cancelled,
       sum(coalesce(sales, 0)) OVER (ORDER BY h.hour
                                     ROWS UNBOUNDED PRECEDING) AS so_far
FROM generate_series(timestamptz '2026-11-26 00:00+00',
                     timestamptz '2026-11-26 23:00+00',
                     interval '1 hour') AS h(hour)
LEFT JOIN hourly USING (hour)
ORDER BY h.hour;
```

The slowest deliveries are Marit's query with the hour as the partition. It
returns 31 rows, because several hours had fewer than three:

```sql
WITH ranked AS (
  SELECT date_trunc('hour', placed_at) AS hour, id,
         delivered_at - placed_at AS took,
         row_number() OVER (PARTITION BY date_trunc('hour', placed_at)
                            ORDER BY delivered_at - placed_at DESC, id) AS n
  FROM orders
  WHERE restaurant_id = 1 AND status = 'delivered'
    AND placed_at >= timestamptz '2026-11-26 00:00+00'
    AND placed_at <  timestamptz '2026-11-27 00:00+00'
)
SELECT hour, n, id, took FROM ranked WHERE n <= 3 ORDER BY hour, n;
```

The dishes need a window over an aggregate. The inner `sum` runs with the
`GROUP BY`, and the outer one adds up the groups. `LIMIT` comes after both, so
the share is of all portions and not of the five:

```sql
SELECT m.name, sum(i.quantity) AS portions,
       round(100 * sum(i.quantity) / sum(sum(i.quantity)) OVER (), 1) AS percent
FROM orders AS o
JOIN order_items AS i ON i.order_id = o.id
JOIN menu_items AS m ON m.id = i.menu_item_id
WHERE o.restaurant_id = 1 AND o.status <> 'cancelled'
  AND o.placed_at >= timestamptz '2026-11-26 00:00+00'
  AND o.placed_at <  timestamptz '2026-11-27 00:00+00'
GROUP BY m.id
ORDER BY portions DESC, m.id
LIMIT 5;
```

```text
     name     | portions | percent
--------------+----------+---------
 Rogan josh   |       21 |     9.4
 Garlic naan  |       21 |     9.4
 Raita        |       19 |     8.5
 Lamb biryani |       17 |     7.6
 Fish curry   |       15 |     6.7
```

To verify, count 24 rows in the first result and compare its sums with the check
in the chapter. The last `so_far` has to be 3156.50. For Quiet Table 1644 on the
same day, expect 24 zeros and two empty results.

## Chapter 3: Writing data and designing schemas

### Self-check

1. A transaction makes your own writes stand or fall together. It doesn't show
   you what others haven't committed yet, and it doesn't stop them. Repeatable
   read wouldn't have helped either. It raises an error when two transactions
   write the same row, and these two inserted different rows.
2. Run a second `SELECT` when no row comes back, which costs a second trip on
   the rare path. Or use `DO UPDATE` with a harmless assignment such as
   `SET order_id = EXCLUDED.order_id`. That always returns the row, and it
   writes a new version of it every time.
3. `orders.total`, because it can be computed from the items and the fee.
   `unit_price` is what was paid that day, and nothing else in the database
   knows it. Before you copy a fact, check that a measured query needs it, that
   one piece of code writes both, and that a query can find a disagreement.
4. Null, because the expression is then null, and only false is refused. Zero
   and negative numbers get in as well.
5. It was waiting for `ACCESS EXCLUSIVE` behind an open transaction that had
   read the table, and everyone else was waiting behind it. `lock_timeout` in
   the migration's session would have ended that after a second.
6. That it holds among the reservations made by serializable transactions, and
   nothing beyond that. The import neither checks for others nor is noticed by
   them. A constraint would have covered it.

### Exercises

1. On a fresh seed the first review gets id 191809 and the last one 191815:

   ```sql
   INSERT INTO reviews (order_id, rating, created_at)
   VALUES (994508, 5, '2026-11-27 19:00+00') RETURNING id;

   -- five times
   INSERT INTO reviews (order_id, rating, created_at)
   VALUES (994508, 5, '2026-11-27 19:00+00')
   ON CONFLICT (order_id) DO NOTHING;

   INSERT INTO reviews (order_id, rating, created_at)
   VALUES (993574, 5, '2026-11-27 19:00+00') RETURNING id;
   ```

   Each of the five took a number for the row it hoped to write. The conflict
   came afterwards, and a number that has been taken doesn't go back.

2. Both sides are true or false and never null, so the two can be compared:

   ```sql
   BEGIN;
   ALTER TABLE orders ADD CONSTRAINT orders_delivered_has_time
     CHECK ((status = 'delivered') = (delivered_at IS NOT NULL));
   UPDATE orders SET status = 'delivered' WHERE id = 999963;
   ROLLBACK;
   ```

   The seed obeys it, or the `ALTER TABLE` would have failed. The `UPDATE` is
   refused because it forgets the time.

3. A range without an end goes on forever. After this row, nobody can ever
   reserve table 12 from 5 December 2026 at eight:

   ```sql
   INSERT INTO reservations
     (restaurant_id, table_no, user_id, party_size, during)
   VALUES (1644, 12, 44, 2, tstzrange('2026-12-05 20:00+00', NULL));

   INSERT INTO reservations
     (restaurant_id, table_no, user_id, party_size, during)
   VALUES (1644, 12, 45, 2, '[2031-05-01 20:00+00, 2031-05-01 22:00+00)');
   ```

   The second insert conflicts with the first, four and a half years later. The
   obvious check compares `upper(during) - lower(during)` with two intervals.
   For this row the upper end is null, so the whole expression is null, and the
   check passes. Say what null should mean:

   ```sql
   DELETE FROM reservations WHERE upper(during) IS NULL;

   ALTER TABLE reservations ADD CONSTRAINT reservations_sane_length CHECK (
     coalesce(upper(during) - lower(during)
              BETWEEN interval '30 minutes' AND interval '4 hours', false));
   ```

4. The error is "MERGE command cannot affect row a second time". `MERGE` won't
   guess which of the two lines you meant. Number the lines as they are loaded,
   and keep the last one for each name:

   ```sql
   BEGIN;
   CREATE TEMP TABLE price_list (
     line        int GENERATED ALWAYS AS IDENTITY,
     name        text,
     description text,
     price       numeric(10, 2)
   ) ON COMMIT DROP;
   INSERT INTO price_list (name, price)
   VALUES ('Ayran', 3.50), ('Kunefe', 12.00), ('Ayran', 3.80);

   MERGE INTO menu_items AS m
   USING (
     SELECT DISTINCT ON (name) name, description, price
     FROM price_list ORDER BY name, line DESC
   ) AS p ON m.restaurant_id = 1644 AND m.name = p.name
   WHEN MATCHED AND m.price <> p.price THEN
     UPDATE SET price = p.price
   WHEN NOT MATCHED THEN
     INSERT (restaurant_id, name, description, price)
     VALUES (1644, p.name, p.description, p.price)
   RETURNING new.name, old.price AS was, new.price AS is_now;
   ROLLBACK;
   ```

   With a file, use `COPY price_list (name, description, price) FROM …`. A table
   has no order of its own, so without the `line` column "the last one" means
   nothing.

5. Set up the two parties. On a fresh schema they get ids 1 and 2:

   ```sql
   TRUNCATE reservations RESTART IDENTITY;
   INSERT INTO reservations
     (restaurant_id, table_no, user_id, party_size, during)
   VALUES
     (1644, 4, 44, 2, '[2026-12-06 20:00+00, 2026-12-06 22:00+00)'),
     (1644, 5, 82463, 2, '[2026-12-06 20:00+00, 2026-12-06 22:00+00)');

   UPDATE reservations SET table_no = 9 - table_no WHERE id IN (1, 2);
   ```

   The `UPDATE` fails, because the constraint is checked row by row, and the
   first party arrives at table 5 before the second one has left it. The
   constraint ignores cancelled rows, so let one party step out for a moment:

   ```sql
   BEGIN;
   UPDATE reservations SET status = 'cancelled' WHERE id = 1;
   UPDATE reservations SET table_no = 4 WHERE id = 2;
   UPDATE reservations SET table_no = 5, status = 'confirmed' WHERE id = 1;
   COMMIT;
   ```

   Nobody else sees the cancelled state. A deferrable constraint would allow the
   single `UPDATE`, but then `Reserve` breaks: "ON CONFLICT does not support
   deferrable unique constraints/exclusion constraints as arbiters". Guests make
   reservations all day, and they swap tables once a month.

6. The current price has no end. Give it one, then add Christmas and the normal
   price after it:

   ```sql
   BEGIN;
   UPDATE menu_prices
   SET valid_during = tstzrange(lower(valid_during), '2027-12-24')
   WHERE menu_item_id = 32879 AND upper_inf(valid_during);

   INSERT INTO menu_prices (menu_item_id, price, valid_during)
   VALUES (32879, 1.00, '[2027-12-24, 2027-12-27)');

   INSERT INTO menu_prices (menu_item_id, price, valid_during)
   SELECT id, price, '[2027-12-27,)' FROM menu_items WHERE id = 32879;
   COMMIT;
   ```

   The end is the 27th, because the end isn't part of the range. Do it in this
   order, since the constraint is checked after every statement. If somebody
   changes the normal price before Christmas, the trigger fits the new row in
   front of the 24th. The third row keeps the old price, and somebody has to
   remember it.

7. Everything runs in one transaction, so the first line's `ACCESS EXCLUSIVE`
   lock is held until the last line is done. During that time nobody can even
   read an order.

   - `ADD COLUMN` is instant, and it takes the lock.
   - `UPDATE` writes a new version of a million rows. On its own it would only
     lock those rows.
   - `SET NOT NULL` reads the whole table under `ACCESS EXCLUSIVE`.
   - `CREATE INDEX` reads it again and would block writers on its own.

   All rows get the same value, so a default does the work of the first three
   lines without touching a row:

   ```sql
   SET lock_timeout = '1s';
   ALTER TABLE orders ADD COLUMN source text NOT NULL DEFAULT 'app';
   RESET lock_timeout;
   CREATE INDEX CONCURRENTLY orders_source_idx ON orders (source);
   ```

   The index runs outside a transaction. It also runs without the timeout,
   because a timeout while it waits for older transactions leaves an invalid
   index. Once every writer sets `source` itself, drop the default. Otherwise a
   web order that forgets it becomes an app order, and nobody hears about it.

   Also ask whether you want it: as long as every order says `app`, no query
   gets anything from it.

8. The interrupted run left an invalid index behind. The second run found an
   index with that name, printed a notice, and skipped the work, so the tool
   reported success. `IF NOT EXISTS` looks at the name and at nothing else. You
   can produce the same state with a duplicate dish:

   ```sql
   INSERT INTO menu_items (restaurant_id, name, price)
   VALUES (1, 'Baklava', 3), (1, 'Baklava', 4);

   CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS menu_items_name_idx
     ON menu_items (restaurant_id, name);  -- error
   CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS menu_items_name_idx
     ON menu_items (restaurant_id, name);  -- NOTICE: … already exists, skipping
   ```

   To repair it, drop the index, clean up the duplicates that arrived in the
   meantime, and build it again without `IF NOT EXISTS`:

   ```sql
   DROP INDEX CONCURRENTLY menu_items_name_idx;

   SELECT restaurant_id, name, array_agg(id) FROM menu_items
   GROUP BY restaurant_id, name HAVING count(*) > 1;

   DELETE FROM menu_items
   WHERE restaurant_id = 1 AND name = 'Baklava' AND price = 4;

   CREATE UNIQUE INDEX CONCURRENTLY menu_items_name_idx
     ON menu_items (restaurant_id, name);
   ```

   The check that would have caught it belongs at the end of every deployment,
   and the deployment fails if it returns a row:

   ```sql
   SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
   ```

9. Turn the rows into four columns:

   ```go
   func StoreUnnest(
   	ctx context.Context, tx pgx.Tx, ps []Position,
   ) (int64, error) {
   	couriers := make([]int64, len(ps))
   	times := make([]time.Time, len(ps))
   	lats := make([]float64, len(ps))
   	longs := make([]float64, len(ps))
   	for i, p := range ps {
   		couriers[i], times[i] = p.CourierID, p.RecordedAt
   		lats[i], longs[i] = p.Latitude, p.Longitude
   	}
   	tag, err := tx.Exec(ctx, `
   		INSERT INTO courier_positions
   			(courier_id, recorded_at, latitude, longitude)
   		SELECT * FROM unnest($1::bigint[], $2::timestamptz[],
   			$3::float8[], $4::float8[])
   		ON CONFLICT (courier_id, recorded_at) DO NOTHING`,
   		couriers, times, lats, longs)
   	if err != nil {
   		return 0, fmt.Errorf("store positions: %w", err)
   	}
   	return tag.RowsAffected(), nil
   }
   ```

   In our runs it was about as fast as the version with the temporary table, and
   often a little faster. It's one statement and one trip. The arrays are held
   in memory as a whole on both sides, so for millions of rows go back to
   `COPY`.

10. Every booking at one restaurant adds to the same sum, so bookings there
    conflict by nature. That's the case where the lock from step 2 is the better
    choice. The guests queue once and nobody retries:

    ```go
    var ErrKitchenFull = errors.New("the kitchen is full at that time")

    func ReserveWithinLimit(
    	ctx context.Context, pool *pgxpool.Pool, b Booking,
    ) error {
    	const limit = 12
    	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
    		_, err := tx.Exec(ctx,
    			`SELECT FROM restaurants WHERE id = $1 FOR NO KEY UPDATE`,
    			b.RestaurantID)
    		if err != nil {
    			return fmt.Errorf("lock restaurant: %w", err)
    		}
    		var guests int
    		err = tx.QueryRow(ctx, `
    			SELECT coalesce(sum(party_size), 0) FROM reservations
    			WHERE restaurant_id = $1 AND status = 'confirmed'
    			  AND lower(during) = $2`,
    			b.RestaurantID, b.From).Scan(&guests)
    		if err != nil {
    			return fmt.Errorf("count guests: %w", err)
    		}
    		if guests+b.PartySize > limit {
    			return ErrKitchenFull
    		}
    		tag, err := tx.Exec(ctx, `
    			INSERT INTO reservations
    				(restaurant_id, table_no, user_id, party_size, during)
    			VALUES ($1, $2, $3, $4, tstzrange($5, $6))
    			ON CONFLICT ON CONSTRAINT reservations_no_overlap DO NOTHING`,
    			b.RestaurantID, b.TableNo, b.UserID, b.PartySize, b.From, b.To)
    		if err != nil {
    			return fmt.Errorf("reserve: %w", err)
    		}
    		if tag.RowsAffected() == 0 {
    			return ErrTaken
    		}
    		return nil
    	})
    }
    ```

    The constraint still guards the tables. Keep the default isolation level:
    the sum runs after the lock has been granted, and in read committed it then
    sees what the previous guest committed. We sent twenty couples to ten tables
    at once, five times. Each time six couples were confirmed, twelve dinners in
    all, and the rest heard either `ErrKitchenFull` or `ErrTaken`.

11. A constraint trigger can wait for the commit:

    ```sql
    CREATE FUNCTION check_order_total() RETURNS trigger
    LANGUAGE plpgsql AS $$
    DECLARE
      wrong record;
    BEGIN
      SELECT o.total,
             o.delivery_fee
             + coalesce(sum(i.quantity * i.unit_price), 0) AS items
      INTO wrong
      FROM orders AS o
      LEFT JOIN order_items AS i ON i.order_id = o.id
      WHERE o.id = NEW.id
      GROUP BY o.id;

      IF wrong.total <> wrong.items THEN
        RAISE EXCEPTION 'order % says %, its items say %',
          NEW.id, wrong.total, wrong.items
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END;
    $$;

    CREATE CONSTRAINT TRIGGER orders_total_matches
      AFTER INSERT OR UPDATE OF total, delivery_fee ON orders
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION check_order_total();
    ```

    It reads the order again and ignores the values in `NEW`, which may be old
    by the time the transaction commits. An order without items now fails at
    `COMMIT` with "order 1000002 says 14.00, its items say 2.00". For 10,000
    orders inserted at once, the `INSERT` took about 100 ms either way, and the
    `COMMIT` went from 5 ms to 50 ms. That's 5 microseconds an order.

    It isn't complete. Somebody who changes only `order_items` doesn't wake it,
    so that table needs a trigger as well. Decide whether this is worth more to
    you than running `check.sql` every night.

12. Before you add rows, look at `pg_locks` from inside the transaction:

    ```sql
    ALTER TABLE reservations DROP CONSTRAINT reservations_no_overlap;

    BEGIN ISOLATION LEVEL SERIALIZABLE;
    SELECT EXISTS (
      SELECT FROM reservations
      WHERE restaurant_id = 1644::bigint AND table_no = 9::smallint
        AND status = 'confirmed'
        AND during && tstzrange('2026-12-31 20:00+00', '2026-12-31 22:00+00')
    );
    SELECT locktype, relation::regclass, page, tuple
    FROM pg_locks WHERE mode = 'SIReadLock';
    COMMIT;
    ```

    Without the constraint there's no index to use, so the lock is on the whole
    relation, and every insert by another serializable transaction conflicts
    with it. Now put the constraint back and fill the table:

    ```sql
    ALTER TABLE reservations ADD CONSTRAINT reservations_no_overlap
    EXCLUDE USING gist (
      restaurant_id WITH =, table_no WITH =, during WITH &&
    ) WHERE (status = 'confirmed');

    INSERT INTO reservations
      (restaurant_id, table_no, user_id, party_size, during)
    SELECT 1 + g % 2000, 1 + g % 20, 1 + g, 2,
           tstzrange(day + g * interval '3 hours',
                     day + g * interval '3 hours' + interval '2 hours')
    FROM generate_series(1, 50000) AS g,
         (SELECT timestamptz '2027-01-01') AS t (day);
    ANALYZE reservations;
    ```

    Run the first transaction again. This time the locks are on one or two pages
    of the index, depending on the reservations you had before. Only inserts
    that touch those pages conflict with yours.

    That explains the retries. Twenty guests who read the whole table all
    conflict with each other, although they want different tables. Postgres lets
    one through, cancels others, and they come back and meet again. Without the
    casts to `bigint` and `smallint`, the literals are integers, and the index
    can search only for the time. From Go, the parameters get the column's type
    by themselves.

### Mini-project

Start the writer and leave it alone until the last phase. Every step below may
be interrupted without harm.

**Step 1: a table for the states.** Nobody uses it yet, so there's no hurry. The
names are the values that `status` has today, plus the two new ones:

```sql
CREATE TABLE order_states (
  id      smallint PRIMARY KEY,
  name    text NOT NULL UNIQUE,
  is_open boolean NOT NULL
);
INSERT INTO order_states (id, name, is_open) VALUES
  (1, 'placed', true), (2, 'accepted', true), (3, 'preparing', true),
  (4, 'ready for pickup', true), (5, 'picked_up', true),
  (6, 'delivered', false), (7, 'cancelled', false);
```

**Step 2: the column, and a trigger that keeps it in step.** Both go into one
transaction, so that a retry finds either everything or nothing:

```sql
BEGIN;
SET LOCAL lock_timeout = '1s';
ALTER TABLE orders ADD COLUMN state_id smallint;

CREATE FUNCTION copy_order_state() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  SELECT s.id INTO STRICT NEW.state_id
  FROM order_states AS s WHERE s.name = NEW.status;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_copy_state
  BEFORE INSERT OR UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION copy_order_state();
COMMIT;
```

From this moment every new write is correct in both columns. `INTO STRICT`
raises an error for a status that isn't in the table, which is better than a
silent null.

**Step 3: the old rows.** The trigger has to exist first. The other way around,
an order that changes behind the backfill keeps the state it had.

```sql
CREATE PROCEDURE fill_state(batch int) LANGUAGE plpgsql AS $$
DECLARE
  done_to bigint := 0;
  last_id bigint := (SELECT max(id) FROM orders);
BEGIN
  WHILE done_to < last_id LOOP
    UPDATE orders AS o SET state_id = s.id
    FROM order_states AS s
    WHERE s.name = o.status AND o.state_id IS NULL
      AND o.id > done_to AND o.id <= done_to + batch;
    COMMIT;
    done_to := done_to + batch;
  END LOOP;
END;
$$;

CALL fill_state(5000);
DROP PROCEDURE fill_state;
```

**Step 4: the rules.** Each lock is short, and the two scans allow writes:

```sql
BEGIN;
SET LOCAL lock_timeout = '1s';
ALTER TABLE orders
  ADD CONSTRAINT orders_state_fkey
    FOREIGN KEY (state_id) REFERENCES order_states (id) NOT VALID,
  ADD CONSTRAINT orders_state_not_null NOT NULL state_id NOT VALID;
COMMIT;

ALTER TABLE orders VALIDATE CONSTRAINT orders_state_fkey;
ALTER TABLE orders VALIDATE CONSTRAINT orders_state_not_null;
```

Now run the four checks from the task. In our run the backfill took 4 seconds
and the two scans together 0.6 seconds. The writer, held to 60 transactions a
second for ten seconds at a time, reported no failure in any step. Yours runs at
full speed, so expect the backfill to take longer.

**Step 5: the readers, and then the writer.** Queries that ask for open orders
join `order_states` and use `is_open`. Then deploy a writer that sets `state_id`
itself. Only when the old one is gone, drop the trigger, its function, and the
column `status`. Before that, look for indexes and views that still use the
column, because `DROP COLUMN` takes indexes with it without asking.

The new states can be used only after `status` is gone, or after you have
replaced its check constraint in the same way, with `NOT VALID` and `VALIDATE`.

**The stretch goal.** Put step 2 in a file and let the shell repeat it.
`ON_ERROR_STOP` makes `psql` report the failure, and the pause lets the writer
through:

```sh
until docker compose exec db psql -U delivery -v ON_ERROR_STOP=1 \
  -f /code/step2.sql
do
  sleep 3
done
```

We held a transaction open on `orders` and ran this. The first attempt gave up
after its second, the next one went through, and the writer reported no failed
transaction. It does notice a little: while an attempt waits, the writer waits
behind it, for one second at most. A shorter `lock_timeout` makes that pause
shorter, and it needs more attempts.

## Chapter 4: Indexes, EXPLAIN and optimization

### Self-check

1. Multiply time and rows by the loops. That's 0.05 ms × 8,000, so 400 ms, and
   16,000 rows. The buffers are already the total: 32,000 pages, four for each
   loop.
2. Since version 18, Postgres can jump through the index and search it once per
   restaurant, which is a skip scan. That pays off while there are few
   restaurants and the range is small. With many distinct values in the first
   column, the planner goes back to reading the table.
3. Somebody updated those rows, or their neighbors on the same pages. The pages
   lost their all-visible mark, so the scan has to visit the table to check each
   row, and `Heap Fetches` says how often. Vacuum brings the 12 back.
4. When the query wants a large share of the table, the index would send it to
   the same pages again and again. And when the table is only a few pages long,
   reading all of it is as cheap as opening the index.
5. The subquery runs once for each of the user's orders, and each run looks at
   all of the user's orders. The work grows with the square of the number. For
   eleven orders that's 121 rows, and for 3,122 it's 9.7 million.

### Exercises

1. `count(*)` needs only `user_id`, which is in the index. An index-only scan
   answers it in 15 pages or so. `total` isn't in the index, so the sum has to
   fetch 3,122 orders from the table, and they're scattered over 2,736 pages.

   ```sql
   EXPLAIN ANALYZE SELECT count(*) FROM orders WHERE user_id = 1;
   EXPLAIN ANALYZE SELECT sum(total) FROM orders WHERE user_id = 1;
   ```

2. The first and the third. `IN` is a list of equalities, and the index is
   searched for each of them. `restaurant_id + 0` is a computed value, and
   Postgres doesn't do the algebra for you, so the plan shows a `Filter` on a
   sequential scan.

   ```sql
   EXPLAIN SELECT id FROM orders WHERE restaurant_id = 7;
   EXPLAIN SELECT id FROM orders WHERE restaurant_id + 0 = 7;
   EXPLAIN SELECT id FROM orders WHERE restaurant_id IN (7, 9);
   ```

3. Move the seven days to the other side. The condition on `placed_at` turns
   from a `Filter` into an `Index Cond`, and 302 pages become 11. The last
   condition compares two columns, so no index of ours helps with it. It doesn't
   need to, since only a handful of rows are left to check.

   ```sql
   SELECT id FROM orders
   WHERE restaurant_id = 1644
     AND placed_at > timestamptz '2026-11-27 19:00+00' - interval '7 days'
     AND delivered_at - placed_at > interval '60 minutes';
   ```

4. The join makes 195,525 rows, one per order, and `DISTINCT` then throws away
   all but 77,261. We asked whether an order exists, so say that. Both versions
   read about 13,350 pages. What's gone is the step at the end that removes the
   copies, with the 6 MB of memory it used. Depending on its last sample, the
   planner may still collect the user ids before the join, in 4 MB.

   ```sql
   SELECT u.id, u.email
   FROM users AS u
   WHERE EXISTS (
     SELECT FROM orders AS o
     JOIN restaurants AS r ON r.id = o.restaurant_id
     WHERE o.user_id = u.id AND r.cuisine = 'turkish');
   ```

5. Without an index, Postgres reads all 19,655 pages of `order_items` to find
   2,788 rows. The primary key starts with `order_id`, so it's no help. The new
   index is 17 MB and answers in 6 pages.

   ```sql
   BEGIN;
   CREATE INDEX order_items_menu_item_idx ON order_items (menu_item_id);
   SELECT pg_size_pretty(pg_relation_size('order_items_menu_item_idx'));
   EXPLAIN ANALYZE SELECT count(*) FROM order_items WHERE menu_item_id = 1;
   ROLLBACK;
   ```

   Whether to keep it depends on who asks. `order_items` gets 2.5 rows for each
   order, and each would pay. For a question once a month, no. If restaurants
   delete dishes from their menus, yes, because `menu_item_id` is a foreign key,
   and each delete has to look for orders with that dish.

6. The name decides the description, so the two conditions are one fact.
   `dependencies` is the kind of statistics made for that. The estimate goes
   from 4 to about 400.

   ```sql
   CREATE STATISTICS menu_items_dish_stats (dependencies)
     ON name, description FROM menu_items;
   ANALYZE menu_items;

   EXPLAIN SELECT * FROM menu_items
   WHERE name = 'Cheese pide'
     AND description = 'Boat shaped bread with white cheese';
   ```

7. The index is 680 kB. The first query finds its ten rows in 6 pages. The
   second could only return failed payments as well, because the table allows
   just `succeeded` and `failed`. But the planner doesn't combine the check
   constraint with your condition, so it can't prove that, and it reads the
   table.

   ```sql
   CREATE INDEX payments_failed_idx ON payments (created_at)
     WHERE status = 'failed';

   EXPLAIN ANALYZE SELECT order_id, amount FROM payments
   WHERE status = 'failed' AND created_at >= timestamptz '2026-11-27 18:00+00';

   EXPLAIN SELECT order_id, amount FROM payments
   WHERE status <> 'succeeded'
     AND created_at >= timestamptz '2026-11-27 18:00+00';

   DROP INDEX payments_failed_idx;
   ```

8. After five executions the counters say 5 custom and 0 generic. After the
   sixth it's 5 and 1. For Bram the generic plan is as good as the custom one,
   so the switch does no harm.

   ```sql
   PREPARE history (bigint) AS
   SELECT id, total FROM orders WHERE user_id = $1 ORDER BY placed_at DESC;

   EXECUTE history(14571);  -- six times
   SELECT name, custom_plans, generic_plans FROM pg_prepared_statements;
   ```

9. One generic plan has to be right for every combination of arguments. If `$1`
   is `NULL`, the query must return every user's orders, so the plan can't start
   from an index on `user_id`. The same goes for `$2`. What's left is a
   sequential scan of the whole table, more than 12,300 pages for Bram's eleven
   orders.

   ```sql
   SET plan_cache_mode = force_generic_plan;
   EXPLAIN ANALYZE EXECUTE search(14571, NULL);
   RESET plan_cache_mode;
   ```

   Build the query in Go from the filters that were filled in. Each combination
   is then its own statement, with its own plan, and this one takes 14 pages:

   ```go
   query := "SELECT id, total FROM orders WHERE true"
   var args []any
   if userID != nil {
   	args = append(args, *userID)
   	query += fmt.Sprintf(" AND user_id = $%d", len(args))
   }
   if restaurantID != nil {
   	args = append(args, *restaurantID)
   	query += fmt.Sprintf(" AND restaurant_id = $%d", len(args))
   }
   ```

   Only fixed text goes into the string, and the values stay parameters. If you
   can't change the code, `plan_cache_mode = force_custom_plan` works too. With
   the real values in hand, the planner removes the `NULL` tests and finds the
   index.

10. A partial index holds the 40,255 cancelled orders and nothing else, already
    in the order that `DISTINCT ON` wants. Reading all of it takes 201 pages,
    where the original read the whole table, more than 12,300.

    ```sql
    CREATE INDEX orders_cancelled_idx ON orders (restaurant_id, placed_at DESC)
      INCLUDE (id) WHERE status = 'cancelled';

    EXPLAIN ANALYZE
    SELECT DISTINCT ON (restaurant_id) restaurant_id, id, placed_at
    FROM orders
    WHERE status = 'cancelled'
    ORDER BY restaurant_id, placed_at DESC;

    DROP INDEX orders_cancelled_idx;
    ```

    You didn't have to touch the query. `INCLUDE (id)` is safe here, unlike in
    the chapter, because a cancelled order has stopped changing. The `LATERAL`
    version, with one lookup per restaurant, would visit this small index 2,000
    times and need 4,024 pages. It wins when the index has many rows for each
    answer, and here there are only twenty.

11. The two tables hold the same rows, and so do the two indexes hold the same
    column. In the first, one day fits into a single BRIN range, which is 128
    neighboring pages. In the second, almost every range contains a bit of every
    day, so all of its 2,304 pages qualify. You need `enable_seqscan = off` to
    see it, because the planner knows better than to use that index.

    ```sql
    CREATE TEMP TABLE in_order AS
    SELECT n AS id, repeat('x', 50) AS note,
           timestamptz '2026-01-01 00:00+00' + n * interval '1 minute' AS at
    FROM generate_series(1, 200000) AS n;
    CREATE TEMP TABLE shuffled AS SELECT * FROM in_order ORDER BY random();
    CREATE INDEX ON in_order USING brin (at);
    CREATE INDEX ON shuffled USING brin (at);
    ANALYZE in_order;
    ANALYZE shuffled;

    SET enable_seqscan = off;
    EXPLAIN ANALYZE SELECT count(*) FROM in_order
    WHERE at >= timestamptz '2026-05-01 00:00+00'
      AND at < timestamptz '2026-05-02 00:00+00';
    EXPLAIN ANALYZE SELECT count(*) FROM shuffled
    WHERE at >= timestamptz '2026-05-01 00:00+00'
      AND at < timestamptz '2026-05-02 00:00+00';
    RESET enable_seqscan;
    ```

12. With the index, 1,000 updates write 5,016 records to the log. Without it,
    they write exactly 1,000, because each new version fits on the same page and
    no index has to hear about it.

    ```sql
    ALTER TABLE orders SET (fillfactor = 90);
    VACUUM FULL orders;
    VACUUM ANALYZE orders;

    BEGIN;
    EXPLAIN (ANALYZE, WAL)
    UPDATE orders SET status = 'preparing' WHERE id % 1000 = 0;
    ROLLBACK;
    VACUUM orders;

    BEGIN;
    DROP INDEX orders_open_idx;
    EXPLAIN (ANALYZE, WAL)
    UPDATE orders SET status = 'preparing' WHERE id % 1000 = 0;
    ROLLBACK;
    ```

    Is it worth it? An order changes status three or four times, so that's about
    a dozen extra records in its lifetime. The dispatch screen reads 12,302
    pages without the index, at every refresh. Keep it. If you had thousands of
    status changes a second and one dispatcher, you'd think again.

### Mini-project

The scripts are short. The part worth care is how they pick ids. Squaring a
random number between 0 and 1 pushes it toward 0, so the low ids, which are the
popular ones, come up more often:

```sql
\set user_id int(power(random(1, 1000000) / 1000000.0, 2) * 99999) + 1
SELECT o.id, o.placed_at, r.name, o.total
FROM orders AS o JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.user_id = :user_id
ORDER BY o.placed_at DESC, o.id DESC
LIMIT 20;
```

The support search is the `UNION` from the chapter. The monthly revenue is one
`GROUP BY` over November. Run them together, with weights:

```sh
pgbench -U delivery -n -T 120 -c 4 -f history.sql@60 -f tablet.sql@25 \
  -f dispatch.sql@10 -f support.sql@4 -f revenue.sql@1 delivery
```

Then read them in the order of total time:

```sql
SELECT left(query, 40) AS query, calls, round(total_exec_time) AS total_ms,
       (shared_blks_hit + shared_blks_read) / calls AS pages,
       round(rows::numeric / calls, 1) AS rows
FROM pg_stat_statements
WHERE query LIKE 'SELECT%orders%'
ORDER BY total_exec_time DESC;
```

In ten seconds with four clients we got this:

| Screen          | Calls  | Pages per call | Rows per call | Verdict                                       |
| --------------- | ------ | -------------- | ------------- | --------------------------------------------- |
| Order history   | 12,063 | 46             | 11.8          | Leave it alone                                |
| Monthly revenue | 200    | 6,029          | 2,000         | Leave it, or keep a summary table (chapter 9) |
| Support search  | 823    | 24             | 10.8          | Leave it alone                                |
| Dispatch        | 2,060  | 9              | 20            | Leave it alone                                |
| Tablet          | 4,992  | 5              | 2.0           | Leave it alone                                |

Here's what a verdict looks like, for the revenue: "It reads every order of
November, 6,029 pages for 2,000 lines, and it has to, because each order counts.
The pages fit the question. If the page is opened more than a few times an hour,
compute the closed days once and store them."

To verify, look for a page count over 1,000 in the list and for a zero in
`idx_scan`:

```sql
SELECT indexrelname, idx_scan FROM pg_stat_user_indexes
WHERE relname = 'orders' ORDER BY idx_scan;
```

If `orders_pkey` is at zero, your support search never looked up an order
number. The check means nothing unless you ran `pg_stat_reset()` first, since
the chapter has used all four indexes already.

## Chapter 5: Internals and tips

### Self-check

1. Sorting 172 rows costs next to nothing, because they are on two pages that
   are always in memory. The index would change with every new estimate, so no
   update of the board could be HOT anymore. Each one would add an entry to both
   indexes. The primary key can throw out its old ones when a leaf fills up, but
   the index on `eta` mostly has to wait for vacuum. The order service pays for
   it, every five seconds, all evening.

2. The log on disk has the change, and after a crash the server applies it to
   the old page. The other way around there would be a page on disk with a
   change that no record explains. If the server died then, nothing could tell
   whether that transaction had committed, and the standby would never hear of
   it.

3. There's one horizon for the whole database. When the query takes its
   snapshot, Postgres can't know which tables it will read next, so it has to
   assume all of them. Every version that dies while the report runs stays until
   it's over.

4. Yes. The space inside the file is free again, and the next versions go there
   and not to the end of the file. The index entries are gone too, and the pages
   are marked in the visibility map. If the table is going to be this busy again
   tomorrow, that's all you want.

5. You have lost nothing that was committed, as long as the 0 was true at that
   moment. The standby has the whole log on its disk. It still has to apply 50
   MB of it before it can take writes, which is a matter of seconds.

6. The sum is 4.15 against 8.16. Give the board about 430 rows and the
   sequential scan costs more than the index, which hardly gets dearer as the
   table grows. Or set `random_page_cost` to 1.1, and the index wins at 172 rows
   already:

   ```sql
   \i /code/internals/setup.sql
   ANALYZE dispatch_board;
   SET random_page_cost = 1.1;
   EXPLAIN SELECT * FROM dispatch_board WHERE order_id = 999963;
   RESET random_page_cost;
   ```

### Exercises

1. `courier_positions` fits 136, `order_items` 127, and `orders` only 81. A
   position and an item are both 56 bytes long, header included, and an order
   is 96. The four bytes of the line pointer come on top. Items lose out to
   positions although the rows look equally long, because `pg_column_size`
   counts up to the last value and the page rounds up to eight.

   ```sql
   SELECT relname, relpages, round(reltuples / relpages) AS rows_per_page
   FROM pg_class
   WHERE relname IN ('orders', 'order_items', 'courier_positions');

   SELECT round(avg(pg_column_size(o.*))) AS orders FROM orders AS o;
   SELECT round(avg(pg_column_size(i.*))) AS items FROM order_items AS i;
   SELECT round(avg(pg_column_size(p.*))) AS positions
   FROM courier_positions AS p;
   ```

2. The first `UPDATE` has 0% HOT. No index is on `note`, so the first condition
   holds, but page 0 is full and page 1 fills up with the new versions of
   page 0. The second one is HOT for all 172 rows, because more than half of
   every page was left free. The total says 50, since the view adds up both.

   ```sql
   \i /code/internals/setup.sql
   UPDATE dispatch_board SET note = 'Ring twice';
   SELECT pg_stat_force_next_flush();

   SELECT relname, n_tup_upd, n_tup_hot_upd,
          round(100.0 * n_tup_hot_upd / n_tup_upd) AS percent_hot
   FROM pg_stat_user_tables
   WHERE n_tup_upd > 0;

   ALTER TABLE dispatch_board SET (fillfactor = 45);
   VACUUM FULL dispatch_board;
   UPDATE dispatch_board SET note = 'Ring once';
   SELECT pg_stat_force_next_flush();

   SELECT relname, n_tup_upd, n_tup_hot_upd,
          round(100.0 * n_tup_hot_upd / n_tup_upd) AS percent_hot
   FROM pg_stat_user_tables
   WHERE n_tup_upd > 0;
   ```

3. Without the index the board ends at 40 kB. With it we got 4752 kB, and 1640
   kB of index for 172 rows. No update can be HOT now, so every version needs
   its own index entries, and pruning can't remove the line pointers those lead
   to. The pages fill up with them until autovacuum comes by. The primary key
   stayed at 16 kB, although it got just as many new entries. Postgres can tell
   that the same `order_id` keeps coming back, and clears out the old entries
   before it splits a leaf. In the index on `eta` every entry has a new value,
   so there is nothing to recognize. If you see 10 MB with the index and without
   it, the standby still sends its feedback, and nothing could be pruned.

   ```sql
   \i /code/internals/setup.sql
   CREATE INDEX ON dispatch_board (eta);
   DO $$
   BEGIN
     FOR round IN 1..1000 LOOP
       UPDATE dispatch_board SET eta = eta + interval '1 second';
       COMMIT;
     END LOOP;
   END $$;
   SELECT pg_size_pretty(pg_relation_size('dispatch_board')) AS board,
          pg_size_pretty(pg_relation_size('dispatch_board_pkey')) AS pkey,
          pg_size_pretty(pg_relation_size('dispatch_board_eta_idx')) AS eta;
   ```

4. The index wins up to about `n` = 603,000, and with cheaper random pages up to
   about 746,000. That's more than the usual advice of a few percent. The orders
   were inserted by `id`, so the index hands out table pages in the order they
   lie on the disk, and Postgres knows it from `correlation` in `pg_stats`. Try
   a column that isn't in order, and the tipping point drops. This loop halves
   the interval until it finds the last `n` without a sequential scan:

   ```sql
   SET max_parallel_workers_per_gather = 0;
   DO $$
   DECLARE
     price numeric; low bigint; high bigint; middle bigint; plan json;
   BEGIN
     FOREACH price IN ARRAY ARRAY[4.0, 1.1] LOOP
       PERFORM set_config('random_page_cost', price::text, false);
       low := 1; high := 1000000;
       WHILE high - low > 1 LOOP
         middle := (low + high) / 2;
         EXECUTE format('EXPLAIN (FORMAT JSON) SELECT * FROM orders
                         WHERE id <= %s', middle) INTO plan;
         IF plan->0->'Plan'->>'Node Type' = 'Seq Scan' THEN
           high := middle;
         ELSE
           low := middle;
         END IF;
       END LOOP;
       RAISE NOTICE 'random_page_cost %: index up to %', price, low;
     END LOOP;
   END $$;
   RESET random_page_cost;
   RESET max_parallel_workers_per_gather;
   ```

5. We got about 125 bytes per update for the first thousand and 122 for the
   second. The page copies after the checkpoint are there, but spread over a
   thousand updates of the same page they hardly show. The single `UPDATE` of
   all rows wrote 270 bytes per row, more than twice as much, although it has
   only one commit record. Most of its new versions didn't fit on their pages,
   and each of those also needed a new index entry.

   ```sql
   \i /code/internals/setup.sql
   CHECKPOINT;
   SELECT pg_current_wal_insert_lsn() AS a \gset
   DO $$
   BEGIN
     FOR i IN 1..1000 LOOP
       UPDATE dispatch_board SET eta = eta + interval '1 second'
       WHERE order_id = (SELECT max(order_id) FROM dispatch_board);
       COMMIT;
     END LOOP;
   END $$;
   SELECT pg_current_wal_insert_lsn() AS b \gset
   DO $$
   BEGIN
     FOR i IN 1..1000 LOOP
       UPDATE dispatch_board SET eta = eta + interval '1 second'
       WHERE order_id = (SELECT max(order_id) FROM dispatch_board);
       COMMIT;
     END LOOP;
   END $$;
   SELECT pg_current_wal_insert_lsn() AS c \gset
   UPDATE dispatch_board SET eta = eta + interval '1 second';
   SELECT pg_current_wal_insert_lsn() AS d \gset
   SELECT round((:'b'::pg_lsn - :'a') / 1000) AS first_1000_per_row,
          round((:'c'::pg_lsn - :'b') / 1000) AS next_1000_per_row,
          round((:'d'::pg_lsn - :'c') / 172) AS one_statement_per_row;
   ```

6. The one to blame is whoever is idle in a transaction that has read the board.
   Changing a default takes no time, but it needs `ACCESS EXCLUSIVE`, so the job
   waits for that transaction and every screen waits behind the job.
   `SELECT pg_blocking_pids(pid)` leads from the screens to the job, and from
   the job to the idle session. The job gets a timeout and tries again the next
   night. The better repair is to delete it, since a default stays set.

   ```sql
   -- session B
   BEGIN;
   SELECT count(*) FROM dispatch_board;
   ```

   ```sql
   SET lock_timeout = '2s';
   ALTER TABLE dispatch_board ALTER COLUMN note SET DEFAULT '';
   RESET lock_timeout;
   ```

   ```sql
   -- session B
   COMMIT;
   ```

7. From 73 MB to 57 MB, which is a fifth less. A `bigint` starts at a multiple
   of eight, so each `boolean` in front of one takes eight bytes. At the end,
   three of them take three bytes, and the row is padded only once.

   ```sql
   CREATE TABLE lab_columns (a boolean, b bigint, c boolean, d bigint,
                             e boolean, f bigint);
   INSERT INTO lab_columns
   SELECT true, i, true, i, true, i FROM generate_series(1, 1000000) AS i;
   SELECT pg_size_pretty(pg_relation_size('lab_columns')) AS mixed;
   DROP TABLE lab_columns;

   CREATE TABLE lab_columns (b bigint, d bigint, f bigint,
                             a boolean, c boolean, e boolean);
   INSERT INTO lab_columns
   SELECT i, i, i, true, true, true FROM generate_series(1, 1000000) AS i;
   SELECT pg_size_pretty(pg_relation_size('lab_columns')) AS wide_first;
   DROP TABLE lab_columns;
   ```

8. Five pages, with 1% live rows, 40% dead ones, and 49% free space. A few of
   the dead rows have been pruned already, by the `DELETE` on its way through.
   After a plain `VACUUM` it's 98% free, and that's where I'd stop.
   `VACUUM FULL` would save four pages for the price of the strongest lock. The
   illness is something else. `reloptions` says that autovacuum is off for this
   table, so the next rounds would pile up again.
   `ALTER TABLE lab_sick RESET (autovacuum_enabled)` is the cure.

   ```sql
   \i /code/internals/setup.sql
   DROP TABLE IF EXISTS lab_sick;
   CREATE TABLE lab_sick WITH (autovacuum_enabled = off) AS
   SELECT * FROM dispatch_board;
   ALTER TABLE lab_sick ADD PRIMARY KEY (order_id);
   DO $$
   BEGIN
     FOR round IN 1..10 LOOP
       UPDATE lab_sick SET eta = eta + interval '1 second';
       COMMIT;
     END LOOP;
   END $$;
   DELETE FROM lab_sick
   WHERE order_id NOT IN (SELECT order_id FROM lab_sick
                          ORDER BY order_id DESC LIMIT 10);

   SELECT table_len / 8192 AS pages, tuple_percent AS live,
          dead_tuple_percent AS dead, free_percent AS free
   FROM pgstattuple('lab_sick');

   VACUUM lab_sick;

   SELECT table_len / 8192 AS pages, tuple_percent AS live,
          dead_tuple_percent AS dead, free_percent AS free
   FROM pgstattuple('lab_sick');

   SELECT reloptions FROM pg_class WHERE relname = 'lab_sick';
   DROP TABLE lab_sick;
   ```

9. After the copy the slot is 122 MB behind and its status is `unreserved`,
   which means that the primary no longer promises to keep the log. The next
   checkpoint removes the old files, and then the slot says `lost`, with
   `wal_removed` as the reason. The standby can't catch up from here. Unless you
   archive the log somewhere else, you drop the slot and make the standby again
   from a new copy (`docker compose rm --stop --force --volumes standby`, then
   up). That can take hours with a large database, and it's still better than a
   primary with a full disk.

   ```sh
   docker compose stop standby
   ```

   ```sql
   ALTER SYSTEM SET max_slot_wal_keep_size = '32MB';
   SELECT pg_reload_conf();

   CREATE TABLE lab_log AS SELECT * FROM orders;
   SELECT active, wal_status,
          pg_size_pretty(pg_current_wal_lsn() - restart_lsn) AS kept
   FROM pg_replication_slots WHERE slot_name = 'standby';

   CHECKPOINT;
   SELECT active, wal_status, invalidation_reason
   FROM pg_replication_slots WHERE slot_name = 'standby';

   DROP TABLE lab_log;
   ALTER SYSTEM RESET max_slot_wal_keep_size;
   SELECT pg_reload_conf();
   ```

10. Inserting a row that refers to an order locks that order with
    `FOR KEY SHARE`, so that nobody can delete it meanwhile. Two transactions
    can hold that lock together. If both then ask for `FOR UPDATE` on the order,
    each waits for the other's first lock, and it takes only one row.

    ```sql
    \i /code/internals/setup.sql
    CREATE TABLE lab_handovers (
      order_id bigint REFERENCES dispatch_board,
      note     text
    );
    BEGIN;
    INSERT INTO lab_handovers VALUES (999963, 'bag 1 of 2');
    ```

    ```sql
    -- session B
    BEGIN;
    INSERT INTO lab_handovers VALUES (999963, 'bag 2 of 2');
    SELECT 1 FROM dispatch_board
    WHERE order_id = 999963 FOR UPDATE; -- waits
    ```

    ```sql
    SELECT 1 FROM dispatch_board
    WHERE order_id = 999963 FOR UPDATE; -- deadlock detected
    ```

    ```sql
    ROLLBACK;
    ```

    ```sql
    -- session B
    ROLLBACK;
    ```

    `FOR UPDATE` says that you may delete the order or change its key. You don't
    intend to. `FOR NO KEY UPDATE` is what a normal `UPDATE` takes, and it gets
    along with `FOR KEY SHARE`. Replace it in both, and the second transaction
    waits for the first one and then goes on. Taking the strong lock before the
    insert works as well.

    ```sql
    DROP TABLE lab_handovers;
    ```

### Mini-project

The bloat and the wraparound can share one culprit. A prepared transaction that
nobody finishes holds the horizon, so vacuum can neither remove the dead rows
nor freeze the old ones. Both live in a second server in `/tmp`, because
`pg_resetwal` ruins whatever it touches.

```sh
docker compose exec -T -u postgres db bash -s <<'SH'
set -euo pipefail
clinic=/tmp/clinic
sql() { psql -p 5499 -U delivery -d postgres -v ON_ERROR_STOP=1 -qXAt "$@"; }

pg_ctl -D $clinic -m immediate stop > /dev/null 2>&1 || true
rm -rf $clinic
initdb -D $clinic -U delivery > /dev/null 2>&1
printf 'port = 5499\nmax_prepared_transactions = 1\n' >> $clinic/postgresql.conf
pg_ctl -D $clinic -w -l /tmp/clinic.log start > /dev/null

# The culprit: a transaction that was prepared and never finished.
sql -c "CREATE TABLE board (id int PRIMARY KEY, n int DEFAULT 0)" \
    -c "INSERT INTO board SELECT generate_series(1, 200)" \
    -c "CREATE TABLE audit (at timestamptz)"
sql <<'SQL'
BEGIN;
INSERT INTO audit VALUES (now());
PREPARE TRANSACTION 'forgotten';
SQL

# Patient 1: updates that nobody can clean up after.
sql -c "DO \$\$ BEGIN FOR i IN 1..500 LOOP
          UPDATE board SET n = n + 1; COMMIT;
        END LOOP; END \$\$"

# Patient 2: move the counter to 30 million transactions before the end.
pg_ctl -D $clinic -w stop > /dev/null
pg_resetwal -x 0x7E300000 $clinic
dd if=/dev/zero of=$clinic/pg_xact/07E3 bs=8192 count=32 status=none
pg_ctl -D $clinic -w -l /tmp/clinic.log start > /dev/null
sql -c "INSERT INTO audit VALUES (now())"
SH
```

The last insert answers with the warning you were after:

```text
WARNING:  database "template1" must be vacuumed within 30409447 transactions
```

The name of the file follows from the number. One file in `pg_xact` covers
1,048,576 transactions, and `0x7E300000` is the first one of file `07E3`.

The queue belongs on the board. One session holds, one wants to alter, and four
want to read:

```sh
docker compose exec -T db psql -U delivery -q -f /code/internals/setup.sql
run() { docker compose exec -T db psql -U delivery -qXAt "$@"; }
(echo "BEGIN; SELECT count(*) FROM dispatch_board;"; sleep 60) | run &
sleep 2
run -c "ALTER TABLE dispatch_board ADD COLUMN gate text" &
sleep 2
for i in 1 2 3 4; do run -c "SELECT count(*) FROM dispatch_board" & done
sleep 2
run <<'SQL'
SELECT 'lock queue', b.pid, b.state,
       (SELECT count(*) FROM pg_stat_activity
        WHERE cardinality(pg_blocking_pids(pid)) > 0) AS waiting
FROM pg_stat_activity AS b
WHERE cardinality(pg_blocking_pids(b.pid)) = 0
  AND b.pid IN (SELECT unnest(pg_blocking_pids(pid)) FROM pg_stat_activity);

-- the cure
SELECT pg_terminate_backend(b.pid)
FROM pg_stat_activity AS b
WHERE cardinality(pg_blocking_pids(b.pid)) = 0
  AND b.pid IN (SELECT unnest(pg_blocking_pids(pid)) FROM pg_stat_activity);
SELECT pg_sleep(1);
SELECT count(*) AS still_waiting FROM pg_stat_activity
WHERE cardinality(pg_blocking_pids(pid)) > 0;
SQL
```

The first query of that block is the third one of `clinic.sql`. The trick is to
look for sessions that block somebody and wait for nobody. The other two:

```sh
docker compose exec -T -u postgres db \
  psql -p 5499 -U delivery -d postgres <<'SQL'
SELECT relname, n_live_tup, n_dead_tup,
       (SELECT 'prepared ' || gid FROM pg_prepared_xacts
        ORDER BY prepared LIMIT 1) AS culprit
FROM pg_stat_user_tables
WHERE n_dead_tup > 1000 AND n_dead_tup > n_live_tup;

SELECT datname, age(datfrozenxid) AS xids
FROM pg_database WHERE age(datfrozenxid) > 500000000;
SQL
```

A full version takes the culprit from `horizon.sql`, which also looks at
sessions and slots.

One statement removes the cause of both, and the rest is vacuuming. Do it in
every database, because each one has its own age. `vacuumdb --all` can't connect
to `template0`, but autovacuum can, within a minute or two:

```sh
docker compose exec -T -u postgres db bash -s <<'SH'
export PGOPTIONS='-c client_min_messages=error'
sql() { psql -p 5499 -U delivery -d postgres -qX "$@"; }
sql -c "ROLLBACK PREPARED 'forgotten'"
vacuumdb -p 5499 -U delivery --all --quiet
sql -c "VACUUM FULL board" -c "CREATE EXTENSION IF NOT EXISTS pgstattuple"
until [ "$(sql -At -c "SELECT max(age(datfrozenxid)) < 200000000
                       FROM pg_database")" = t ]; do sleep 5; done
sql -c "SELECT datname, age(datfrozenxid) FROM pg_database" \
    -c "SELECT dead_tuple_percent + free_percent AS waste
        FROM pgstattuple('board')" \
    -c "INSERT INTO audit VALUES (now())"
SH
```

`VACUUM FULL` comes last here, when the dead rows are gone and only the empty
space is left. Before the `ROLLBACK PREPARED` it would have copied every one of
them.

## Chapter 6: Document store

### Self-check

1. For the dish without the key it returns true, so the dish counts as safe. For
   the dish with `NULL` it returns `NULL`, and `WHERE` leaves it out. The first
   is the dangerous one, which is why `options_allergens` insists on the key.
2. Its entries are hashes of a value together with the path that leads to it. A
   key without its value has no entry of its own, so there is nothing to look
   up. `@>` normally brings the values along, and Postgres can compute the same
   hashes from the question.
3. The price is a column in the row, and the document sat in the TOAST table,
   where nobody touched it. Changing the spice makes a new document. Postgres
   compresses it, cuts it up, and writes every chunk again.
4. Nothing. It's 0.5% of 40,000, which is what the planner assumes about `=` on
   an expression it has no statistics for. You would see 200 for any key and any
   value.
5. Ruben and Selma changed different keys, so both checks would pass. Then the
   second one writes its whole document, with the other's key as it was ten
   minutes ago, and the update is lost after all. If you want to compare by key,
   you have to write by key as well, with `jsonb_set`.

### Exercises

1. Containment covers the diet and the offer, and the promoted column does the
   comparison:

   ```sql
   SELECT id, name, spice FROM menu_items
   WHERE options @> '{"diet": ["vegetarian"],
                      "choices": [{"of": [{"name": "jalapenos"}]}]}'
     AND spice >= 2;
   ```

   It finds 172 dishes, all of them nachos. In the plan, the `Index Cond` holds
   both parts of the document, and `Filter: (spice >= 2)` is applied to the rows
   that the index found.

2. `@?` asks whether the path returns anything at all. A path that ends in a
   comparison returns `true` or `false`, and `false` is something too. So every
   dish with a document matches, 38,640 of them. Put the comparison in a filter,
   which drops what doesn't match, or use containment:

   ```sql
   SELECT count(*) FROM menu_items
   WHERE options @? '$.choices[*] ? (@.name == "noodles")';

   SELECT count(*) FROM menu_items
   WHERE options @> '{"choices": [{"name": "noodles"}]}';
   ```

   Both return 676. The operator `@@` is the one that takes a path with a bare
   comparison, so changing that single character is a third way.

3. Let the path pick out the eggs, and join the restaurants for their names:

   ```sql
   SELECT e.price, count(DISTINCT r.id) AS restaurants, min(r.name) AS for_example
   FROM menu_items AS m
   JOIN restaurants AS r ON r.id = m.restaurant_id
   CROSS JOIN JSON_TABLE(m.options, '$.choices[*].of[*] ? (@.name == "egg")'
     COLUMNS (price numeric(10, 2) PATH '$.price')) AS e
   WHERE m.options @> '{"choices": [{"of": [{"name": "egg"}]}]}'
   GROUP BY e.price
   ORDER BY e.price;
   ```

   ```text
    price | restaurants |   for_example
   -------+-------------+-------------------
     1.20 |         118 | Blue Garden 1600
     1.40 |         115 | Blue Garden 1180
     ...
     2.20 |          39 | Blue Lantern 1817
     2.40 |          40 | Blue Lantern 1397
   ```

   The `WHERE` clause isn't needed for the result. It lets the index choose the
   dishes, so that Postgres doesn't open 40,000 documents to look for an egg.

4. Read in both sessions first, then write in one and in the other. We leave out
   `choices` to keep the lines short. Write back all that you read, or the sizes
   of the pide are gone too:

   ```sql
   SELECT options FROM menu_items WHERE id = 32865;  -- in both

   -- first session: the document it read, plus sesame
   UPDATE menu_items SET options = '{"diet": ["vegetarian"], "spice": 0,
     "allergens": ["gluten", "milk", "sesame"]}' WHERE id = 32865;

   -- second session: the document it read, with another spice
   UPDATE menu_items SET options = '{"diet": ["vegetarian"], "spice": 1,
     "allergens": ["gluten", "milk"]}' WHERE id = 32865;
   ```

   The sesame is gone. To compare, add
   `AND options IS NOT DISTINCT FROM '<the document you read>'` to both, and the
   second one says `UPDATE 0`. To avoid the reading, let each session say only
   what it changes:

   ```sql
   UPDATE menu_items
   SET options = jsonb_set(options, '{spice}', '1') WHERE id = 32865;
   ```

   Leave the first transaction open for a moment, and you can watch the second
   one wait for the row and then keep the sesame.

5. It accepts `{"spice": 1}`. The key is missing, so the length is `NULL`, and a
   constraint lets `NULL` pass. It refuses `{"allergens": "none"}`, but with
   `cannot get array length of a scalar`. That's an error from inside the
   expression, and whoever catches a constraint violation by its name won't
   catch this one. Ask for the type instead:

   ```sql
   CHECK (options IS NULL
     OR coalesce(jsonb_typeof(options -> 'allergens'), 'missing') = 'array')
   ```

6. Take the two arrays apart, change what matches, and put them back together in
   the same order. `WITH ORDINALITY` numbers the elements for that:

   ```sql
   UPDATE menu_items AS m
   SET options = jsonb_set(m.options, '{choices}', (
     SELECT jsonb_agg(jsonb_set(c.choice, '{of}', (
       SELECT jsonb_agg(
         CASE WHEN o.offer ->> 'name' = 'large'
         THEN jsonb_set(o.offer, '{price}', to_jsonb(
                coalesce((o.offer ->> 'price')::numeric, 0) + 0.50))
         ELSE o.offer END ORDER BY o.n)
       FROM jsonb_array_elements(c.choice -> 'of')
         WITH ORDINALITY AS o (offer, n)
     )) ORDER BY c.n)
     FROM jsonb_array_elements(m.options -> 'choices')
       WITH ORDINALITY AS c (choice, n)
   ))
   WHERE m.restaurant_id = 1644
     AND m.options @> '{"choices": [{"of": [{"name": "large"}]}]}';
   ```

   It changes 6 dishes. The last condition does more than save work. For a dish
   without `choices` the subquery would return `NULL`, and `jsonb_set` would
   empty the document.

   Now imagine doing this every Monday. That's a sign that offers want to be a
   table.

7. These dishes offer an egg and don't say so:

   ```sql
   SELECT count(*) FROM menu_items
   WHERE options @> '{"choices": [{"of": [{"name": "egg"}]}]}'
     AND NOT options @> '{"allergens": ["egg"]}';
   ```

   There are 1,689. Adding `egg` to the allergens of the dish would be easy and
   wrong, because the pide without the extra is fine. So the offer gets a list
   of its own, `{"name": "egg", "price": 1.50, "allergens": ["egg"]}`. In the
   schema, that's one more property of an offer, with the same list of allowed
   values as on the dish. Our constraints don't look that deep, so without the
   schema you add one:

   ```sql
   ALTER TABLE menu_items ADD CONSTRAINT options_offer_allergens CHECK (
     NOT options @? '$.choices[*].of[*] ? (@.allergens.type() <> "array")');
   ```

   Ask for `@.allergens.type()` inside the filter. If you end the path in
   `.allergens` and filter on `@.type()`, the path unwraps the array first, and
   you get the type of its elements.

   The search needs three answers and not two: safe, safe if you leave out an
   extra, and not safe. Show the first two and mark the second:

   ```sql
   SELECT id, name,
          options @? '$.choices[*].of[*] ? (@.allergens[*] == "egg")' AS ask_first
   FROM menu_items
   WHERE NOT options @> '{"allergens": ["egg"]}'
   ORDER BY id;
   ```

   Hiding the second group is safer and costs the restaurant orders. If you mark
   it, the app must also refuse the extra at checkout for that customer. Offers
   that nobody has looked at yet have no list, and there the search is as blind
   as it was with the misspelled key. Require the list on every offer before you
   promise anything.

### Mini-project

The handler is routine. The search is one statement, in which a filter that
wasn't given is `NULL`:

```go
type Filter struct {
	Diets, Without []string
	MaxSpice       *int16
	Choice, Offer  string
	Restaurant     *int64
}

const search = `
	SELECT id, name, price FROM menu_items
	WHERE ($1::jsonb IS NULL OR options @> $1)
	  AND ($2::text[] IS NULL OR NOT (options -> 'allergens') ?| $2)
	  AND ($3::smallint IS NULL OR spice <= $3)
	  AND ($4::bigint IS NULL OR restaurant_id = $4)
	ORDER BY price, id
	LIMIT 50`

// piece returns the document that a dish must contain, or nil for any dish.
func (f Filter) piece() any {
	piece := map[string]any{}
	if len(f.Diets) > 0 {
		piece["diet"] = f.Diets
	}
	if f.Choice != "" {
		offer := map[string]string{"name": f.Offer}
		piece["choices"] = []any{
			map[string]any{"name": f.Choice, "of": []any{offer}},
		}
	}
	if len(piece) == 0 {
		return nil
	}
	return piece
}
```

pgx calls `json.Marshal` on the map, so an offer named
`"); DROP TABLE menu_items; --` arrives as a strange name and nothing else. Give
`Without` as `nil` when it's empty. The `?|` asks whether any of the strings is
in the array. For a dish without options that's `NULL`, `NOT` leaves it `NULL`,
and the dish stays out.

The choice and its offer are in one piece, so they have to match inside the same
element of `choices`. Two separate conditions with `AND` would find a pizza with
a thin crust and gluten-free bread.

Check the plan with the values filled in. For the first five executions Postgres
plans with them, sees that `$1 IS NULL` is false, and uses the index. After that
it may switch to a plan that has to work for any parameters. Such a plan can't
use the index, because `$1` might be `NULL`. It looks so much more expensive
that Postgres stays with the first kind. You can see what it avoids by setting
`plan_cache_mode = force_generic_plan`.

## Chapter 7: Message queue

### Self-check

1. One gets the job and the other gets no row. The first worker's subquery locks
   the row. The second one skips it, finds nothing else that is due, and its
   `UPDATE` changes nothing. In Go, `Claim` returns `nil` and the worker sleeps
   until its next poll.
2. A job that crashes its worker never reaches the code after the work. If the
   attempt were counted there, that job would stay at attempt 0 and be retried
   forever. Counted at the claim, it runs out of attempts, and the next worker
   that claims it buries it.
3. After 30 seconds the lease ends, and another worker claims the job as attempt
   2 and assigns a courier. Ten seconds later the first worker tries to finish.
   Its `DELETE` looks for attempt 1, finds no row, and its transaction rolls
   back together with its own courier. The order keeps the courier of attempt 2.
4. The claim only looks at rows with `run_at <= now()`, so a time in the future
   hides the row until that moment. What you lose is a direct answer to "is
   someone working on this job, or is it waiting for a retry?" Both look the
   same. If you need to know, look at `last_error`, or add a column for people
   to read and never let the code depend on it.

### Exercises

1. Insert the job with a later time, and the claim's subquery returns no row:

   ```sql
   INSERT INTO jobs (kind, payload, run_at)
   VALUES ('send_receipt', '{"order_id": 999963}', 'today 20:00');

   SELECT id FROM jobs WHERE run_at <= now()
   ORDER BY priority DESC, run_at LIMIT 1 FOR UPDATE SKIP LOCKED;
   ```

   Postgres reads `today 20:00` in the session's time zone, which is UTC in the
   container. If it's already past eight there, use `tomorrow 20:00`.

2. Insert `send_receipt` with priority 0 and then `assign_courier` with
   priority 10. The first claim returns `assign_courier`, although it came
   later.

3. With `SKIP LOCKED` the second session gets the next job, or no row, at once.
   Without it the session hangs. A third session shows why:

   ```sql
   SELECT pid, wait_event_type, wait_event, left(query, 40) AS query,
          pg_blocking_pids(pid) AS blocked_by
   FROM pg_stat_activity
   WHERE wait_event_type = 'Lock';
   ```

   `blocked_by` holds the process id of the first session. Commit there, and the
   second one moves again.

4. Move the rows in one statement, so that no job can end up in both tables or
   in neither:

   ```sql
   WITH revived AS (
     DELETE FROM jobs_dead
     WHERE kind = 'assign_courier' AND died_at > now() - interval '1 hour'
     RETURNING kind, payload
   )
   INSERT INTO jobs (kind, payload)
   SELECT kind, payload FROM revived;
   ```

   `attempts` starts at 0 again because that is its default.

5. Lock the rows in a subquery that runs once, then update them all:

   ```sql
   WITH next AS MATERIALIZED (
     SELECT id FROM jobs
     WHERE run_at <= now() AND kind = 'assign_courier'
     ORDER BY priority DESC, run_at
     LIMIT 20
     FOR UPDATE SKIP LOCKED
   )
   UPDATE jobs AS j
   SET attempts = attempts + 1, run_at = now() + interval '10 minutes'
   FROM next
   WHERE j.id = next.id
   RETURNING j.id, j.payload, j.attempts;
   ```

   The lease now has to cover the whole batch, because the twentieth job waits
   for the nineteen before it. Either make the lease about twenty times as long,
   or renew it for every job that is still in hand. If the worker dies, twenty
   jobs wait for the lease and not one.

6. In the second session, type:

   ```sql
   BEGIN;
   UPDATE users SET full_name = full_name WHERE id = 1;
   ```

   While that stays open, `n_dead_tup` for `jobs` grows with every round, and
   vacuum can't bring it down. In our three rounds with one CPU, it was past
   50,000 at the end. After the `ROLLBACK` it doesn't fall at once. Autovacuum
   has to come round first, and by default it looks at each database once a
   minute. So the recovery takes up to a minute longer than the transaction did.
   The throughput jumps around too much to show any of this well.

   If you only ran a `SELECT` in that session, nothing happens at all, and
   that's the point of trying it.

7. A condition in the claim is not enough by itself:

   ```sql
   AND NOT EXISTS (
     SELECT FROM jobs AS busy
     WHERE busy.payload ->> 'restaurant_id' = j.payload ->> 'restaurant_id'
       AND busy.attempts > 0 AND busy.run_at > now()
   )
   ```

   Two workers can run this at the same moment, for two jobs of the same
   restaurant. Neither sees the other's claim yet, so both succeed. The check
   and the claim need a lock on the restaurant between them:

   1. In a transaction, select a candidate with the condition above, but without
      locking it.
   2. Call
      `pg_try_advisory_xact_lock(hashtextextended('restaurant ' || $1, 0))`. If
      it returns false, somebody else is claiming for this restaurant. Roll back
      and try the next candidate.
   3. Claim the job by its `id`, and repeat the condition in the `UPDATE`. This
      statement starts after the lock was granted, so it sees every claim that
      committed before. If it changes no row, start again.

   The cost is an extra round trip, and an index on
   `(payload ->> 'restaurant_id')` that every claim has to maintain. There's a
   side effect as well: a failed job that waits for its retry blocks its
   restaurant, because it looks the same as a leased one. If order matters to
   you, that is what you want.

### Mini-project

The endpoint is one call to `pg.InTx` that inserts the payment and calls
`queue.Enqueue` with the same transaction. The interesting part is the script.
Assigning a courier is so quick that you will hardly ever hit a worker in the
middle of it, so put a `time.Sleep(100 * time.Millisecond)` in the handler and
shorten the lease to five seconds. The loop itself is small. Build the worker
with `go build` first and start the binary, because `kill -9` on `go run` kills
only the `go` command and leaves your worker alive:

```sh
while [[ $("${psql[@]}" -c "SELECT count(*) FROM jobs") != 0 ]]; do
  sleep 2
  victim=$((RANDOM % ${#workers[@]}))
  kill -9 "${workers[$victim]}" 2>/dev/null || true
  unset "workers[$victim]"
  workers=("${workers[@]}")
  start
done
```

`start` runs the worker in the background and adds its process id to `workers`.
When the loop ends, this query should return three zeros:

```sql
SELECT count(*) FILTER (WHERE courier_id IS NULL) AS without_courier,
       (SELECT count(*) FROM jobs)                AS jobs,
       (SELECT count(*) FROM jobs_dead)           AS dead
FROM orders
WHERE id = ANY ($1);
```

In our run all 1,000 orders got a courier within 19 seconds, and 24 of the jobs
needed a second attempt. Those 24 were in a worker's hands when it was killed.

## Chapter 8: Event bus

### Self-check

1. The reader with `id > last_seen` sees event 2 and never event 1. The reader
   with `(xid, id)` sees 1 and then 2, if transaction 1 took its number first,
   and it waits until both are finished. The reader with a slot sees 2 and then
   1, because that's how they committed. Two of the three are right.
2. It never looks for a missing `id`. It asks which transactions are finished,
   and a rolled-back transaction is as finished as a committed one. Its row is
   invisible, the line moves past its number, and the gap means nothing.
3. Transaction 100 begins writing before transaction 101, but publishes later.
   So 101 inserts event 5 and stays open, and 100 inserts event 6 and commits.
   The line is at 101, so event 6 may be read, and the reader saves 6. Then 101
   commits, and event 5 is below the saved offset. With `(xid, id)` the saved
   offset is `(100, 6)`, and event 5 at `(101, 5)` comes after it.
4. The migration. It has written something, so it has a transaction number, and
   all databases of the server share one counter. The report only reads, so it
   has no number and doesn't move the line. While it runs it does hold back
   vacuum, which is a different problem.
5. There is a moment between the two commits. If the process dies in it, the
   results are saved and the offset isn't, and the whole batch is handled again.
   Turn the two around and you lose the batch instead. One transaction leaves no
   moment to die in.

### Exercises

1. A new row in `consumer_offsets` starts at `('0', 0)`, so everything is ahead
   of it:

   ```sql
   INSERT INTO consumer_offsets (consumer) VALUES ('lab');

   SELECT count(*)
   FROM consumer_offsets AS c
   JOIN events AS e ON (e.xid, e.id) > (c.xid, c.id)
   WHERE c.consumer = 'lab'
     AND e.xid < pg_snapshot_xmin(pg_current_snapshot());
   ```

   To move it, run the `INSERT … ON CONFLICT` from the chapter with `'lab'` as
   the name. Run the count again, and it's 0. Delete the row when you're done,
   or the log can never be trimmed past it.

2. You get nothing. `NOTIFY` reached the sessions that were listening, and there
   were none. The event would be in `events`, above the consumer's offset, which
   is why a consumer reads the table first when it starts and only then waits
   for a bell.

3. In one session, run `CREATE DATABASE elsewhere`, connect to it with
   `\c elsewhere`, and leave a transaction open that has written something:

   ```sql
   BEGIN;
   CREATE TABLE t (n int);
   ```

   Publish an event in `delivery`, and ask who is in the way:

   ```sql
   SELECT e.id, e.key, a.pid, a.datname, a.state
   FROM events AS e
   CROSS JOIN pg_stat_activity AS a
   WHERE e.xid >= pg_snapshot_xmin(pg_current_snapshot())
     AND a.backend_xid = pg_snapshot_xmin(pg_current_snapshot())::xid;
   ```

   ```text
     id   |  key   | pid |  datname  |        state
   --------+--------+-----+-----------+---------------------
    959584 | 999965 | 361 | elsewhere | idle in transaction
   (1 row)
   ```

   `backend_xid` is the older 32-bit type, so the line is cast down to compare
   the two. Roll back, drop the database, and the event is free.

4. `pool` takes another connection, so the handler's writes commit by
   themselves, before the offset does. A deployment that lands between the two
   leaves the totals written and the offset behind, and the next start adds the
   same batch again. The repair is one word: `tx.Exec` in place of `pool.Exec`.
   It's also the reason why `Handle` is given a transaction at all.

5. You need three sessions. The first takes a transaction number and waits, the
   second publishes and stays open, and then the first publishes and commits:

   ```sql
   -- session A
   BEGIN;
   SELECT pg_current_xact_id();
   -- session B
   BEGIN;
   INSERT INTO events (topic, key, payload) VALUES ('lab', 'young', '{}');
   -- session A
   INSERT INTO events (topic, key, payload) VALUES ('lab', 'old', '{}');
   COMMIT;
   ```

   The third session reads with
   `id > … AND xid < pg_snapshot_xmin(pg_current_snapshot()) ORDER BY id`. It
   finds `old`, which has the higher `id`, and saves that. Commit in session B
   and read again: no rows, and `young` is lost. Use `(xid, id)` for the
   comparison, the offset, and the `ORDER BY`, and the reader gets `old` first
   and then `young`.

6. This needs `wal_level = logical` and a restart, as in the chapter. Create the
   slot and leave it alone:

   ```sql
   ALTER SYSTEM SET idle_replication_slot_timeout = '1s';
   SELECT pg_reload_conf();
   SELECT pg_sleep(3);
   CHECKPOINT;
   SELECT slot_name, wal_status, invalidation_reason FROM pg_replication_slots;
   ```

   ```text
    slot_name | wal_status | invalidation_reason
   -----------+------------+---------------------
    lab       | lost       | idle_timeout
   (1 row)
   ```

   The timeout is only checked at a checkpoint, which is why nothing happens
   before that. The reader has lost its place. It needs a new slot, and then
   everything it may have missed, which it can read from `events` by `id`.
   That's a good reason to decode a table that you also keep. Drop the slot and
   run `ALTER SYSTEM RESET idle_replication_slot_timeout`.

7. Take one lock before the `INSERT`, and hold it until the commit:

   ```sql
   BEGIN;
   SELECT pg_advisory_xact_lock(8);
   INSERT INTO events (topic, key, payload)
   VALUES ('order.placed', '999963', '{"order_id": 999963}');
   COMMIT;
   ```

   It has to be a statement of its own, so that the `id` is taken after the lock
   is held. Now a second publisher can't get an `id` before the first has
   committed, and `id > last_seen` is correct.

   Put it in a copy of `publish.sql`, and run that with `pgbench` as in the
   chapter. With four connections and 2,000 events, we counted 999 flushes
   without the lock and 2,000 with it. Every publishing transaction now waits
   for the one before it, and for its flush. For a back office with a few events
   a minute, that's fine, and simpler than anything in the chapter. For checkout
   on a Friday it's a queue at the only till. I wouldn't ship it there.

8. Move the numbers up, as if they came from a server with a longer life:

   ```sql
   UPDATE events SET xid = (xid::text::bigint + 1000000)::text::xid8;
   UPDATE consumer_offsets
   SET xid = (xid::text::bigint + 1000000)::text::xid8;

   INSERT INTO events (topic, key, payload)
   VALUES ('order.placed', '999963', '{"order_id": 999963}');

   SELECT c.consumer, e.id
   FROM consumer_offsets AS c
   JOIN events AS e ON (e.xid, e.id) > (c.xid, c.id)
   WHERE e.xid < pg_snapshot_xmin(pg_current_snapshot());
   ```

   No rows. The new event is below every offset. The repair works if every
   consumer had read everything before the move. Here you've already published,
   so it has to leave the new event alone, and that's what the `WHERE` is for.
   Old events all get the number 0, which is below any real one, and among
   themselves they keep the order of their `id`:

   ```sql
   BEGIN;
   UPDATE consumer_offsets
   SET xid = '0', id = (
     SELECT max(id) FROM events
     WHERE xid >= pg_snapshot_xmax(pg_current_snapshot())
   );
   UPDATE events SET xid = '0'
   WHERE xid >= pg_snapshot_xmax(pg_current_snapshot());
   COMMIT;
   ```

   The same query now returns the new event for each consumer.

   On a real move, don't copy that `WHERE`. An old log can reach back to numbers
   below the new server's counter, and those events would keep them and come up
   again as unread. Do the repair before anyone publishes, and change every row:

   ```sql
   BEGIN;
   UPDATE events SET xid = '0';
   UPDATE consumer_offsets
   SET xid = '0', id = (SELECT max(id) FROM events);
   COMMIT;
   ```

### Mini-project

The handler is one statement. It adds up the batch by restaurant and adds that
to the table:

```go
func count(ctx context.Context, tx pgx.Tx, events []bus.Event) error {
	payloads := make([]string, len(events))
	for i, e := range events {
		payloads[i] = string(e.Payload)
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO restaurant_deliveries AS d (restaurant_id, deliveries, total)
		SELECT (p ->> 'restaurant_id')::bigint, count(*),
		       sum((p ->> 'total')::numeric)
		FROM unnest($1::jsonb[]) AS p
		WHERE p ? 'restaurant_id'
		GROUP BY 1
		ON CONFLICT (restaurant_id) DO UPDATE
		SET deliveries = d.deliveries + EXCLUDED.deliveries,
		    total = d.total + EXCLUDED.total`, payloads)
	return err
}
```

The consumer around it has the name `statistics`, the topic `order.delivered`,
and a batch of 1,000. The table has `restaurant_id` as its primary key,
`deliveries bigint`, and `total numeric`.

Adding to a running total is the opposite of idempotent, so this is the handler
that shows whether the offset really commits with the results. When it has
caught up, this must return 0:

```sql
SELECT count(*) AS restaurants_that_differ
FROM restaurant_deliveries AS d
FULL JOIN (
  SELECT (payload ->> 'restaurant_id')::bigint AS restaurant_id,
         count(*) AS deliveries, sum((payload ->> 'total')::numeric) AS total
  FROM events
  WHERE topic = 'order.delivered' AND payload ? 'restaurant_id'
  GROUP BY 1
) AS e USING (restaurant_id)
WHERE (d.deliveries, d.total) IS DISTINCT FROM (e.deliveries, e.total);
```

We killed ours three times on the way through the year, and it did. The
condition on `payload ? 'restaurant_id'` is there for events you published by
hand with a shorter payload. The handler skips those too, or the `INSERT` would
fail on the missing key.

To replay without texting anyone, truncate the table and set the offset of
`statistics` to `('0', 0)` while the consumer is stopped. `notifications` has an
offset of its own and stays where it is.

## Chapter 9: Cache

### Self-check

1. A page in the buffer cache still has to be looked at. Without an index,
   Postgres goes through every row of `orders`, `order_items`, and `menu_items`
   to find the few that belong to Quiet Table 1644. Memory makes each step
   cheaper. The index removes the steps.
2. The concurrent refresh compares the new result with the stored rows and
   changes only what differs, so it has to know which old row belongs to which
   new one. The unique index guarantees that there is at most one candidate. The
   plain refresh builds a new copy and swaps it in, so it never compares.
3. It takes away the wait. With the lock alone, everyone who comes between the
   expiry and the end of the build waits for the builder. With the early
   refresh, the old copy is still valid while the new one is being built, so all
   the others are served at once. On a page that is rarely read it does little,
   because nobody is there to refresh it early.
4. After the upgrade, everything that was in it, because the server was shut
   down cleanly. Rows may have expired in the meantime. After the power cut,
   nothing. Recovery resets every unlogged table to empty.
5. A build may be running that read the data before the change. Its entry isn't
   there yet, so a plain delete finds nothing, and the builder stores the old
   value a moment later. Waiting for the lock means waiting for that build, and
   the delete then sees what it stored. Holding the lock until the commit also
   stops a new build from reading the old data in between.

### Exercises

1. Both of these stop the server, and only the first one asks:

   ```sh
   docker compose restart db   # SELECT count(*) FROM cache_entries: 2000
   docker compose kill db      # after docker compose up -d --wait: 0
   ```

   `restart` sends the shutdown signal, and Postgres writes its memory to disk
   and marks the shutdown as clean. If it takes longer than Docker's grace
   period of ten seconds, Docker kills it after all, and you've lost the cache
   politely.

2. The formula gives `exp(-4 / (1 * 2))`, which is 13.5%. The dice agree:

   ```sql
   SELECT count(*) FILTER (WHERE -2 * ln(1 - random()) >= 4) / 1000.0 AS percent
   FROM generate_series(1, 100000);
   ```

   ```text
          percent
   ---------------------
    13.4290000000000000
   ```

   Yours will differ after the decimal point.

3. Every row has a new `refreshed_at`, so every row counts as changed:

   ```sql
   CREATE MATERIALIZED VIEW stamped AS
     SELECT s.*, now() AS refreshed_at FROM restaurant_summary AS s;
   CREATE UNIQUE INDEX ON stamped (restaurant_id);
   SELECT pg_stat_reset_single_table_counters('stamped'::regclass);
   REFRESH MATERIALIZED VIEW CONCURRENTLY stamped;
   SELECT n_tup_del AS rows_replaced
   FROM pg_stat_user_tables WHERE relname = 'stamped';
   ```

   ```text
    rows_replaced
   ---------------
             2000
   ```

   If it says 0, ask again in a second, because the counters arrive late.

   The time is a fact about the refresh and not about a restaurant, so store it
   once. Let the job that refreshes the view write it to a table with one row,
   in the same transaction, and join that row into the page. If you use chapter
   11's scheduler, `schedule_runs` already knows when the last run was due.

4. In the first session:

   ```sql
   BEGIN;
   SELECT pg_try_advisory_xact_lock(hashtextextended('cache restaurant:1', 0));
   SELECT pg_sleep(600);
   ```

   In the second, the same function returns `f`. Find the holder and end it:

   ```sql
   SELECT a.pid, a.state, pg_terminate_backend(a.pid)
   FROM pg_locks AS l
   JOIN pg_stat_activity AS a USING (pid)
   WHERE l.locktype = 'advisory';
   ```

   Ask for the lock again and you get `t`. It went away with the transaction, so
   visitors wait at most one poll, 25 milliseconds, before one of them starts
   the next build. A builder that falls silent without anybody noticing is what
   `transaction_timeout` in `cache.go` is for. The query ends every session that
   holds any advisory lock, which is fine in a lab. In production, look at `pid`
   first and terminate one.

5. Start a build in the first session, and stop before it stores anything:

   ```sql
   BEGIN;
   CREATE TEMP TABLE built AS SELECT restaurant_page(1644) AS page;
   ```

   Run the `UPDATE` and the `DELETE` from the exercise in the second session.
   The delete reports `DELETE 0`. Now finish in the first:

   ```sql
   INSERT INTO cache_entries
   SELECT 'restaurant:1644', page, '5 ms', now() + interval '1 minute' FROM built;
   COMMIT;

   SELECT e.value -> 'menu' -> 0 AS cached, m.price
   FROM cache_entries AS e, menu_items AS m
   WHERE e.key = 'restaurant:1644' AND m.id = 32861;
   ```

   ```text
                     cached                  | price
   ------------------------------------------+-------
    {"name" : "Adana kebab", "price" : 9.00} | 15.00
   ```

   To repair it, both sides need the lock. The builder already takes it in
   `cache.go`. The price change has to be one transaction, with the lock before
   the delete:

   ```sql
   BEGIN;
   UPDATE menu_items SET price = 15.00 WHERE id = 32861;
   SELECT pg_advisory_xact_lock(hashtextextended('cache restaurant:1644', 0));
   DELETE FROM cache_entries WHERE key = 'restaurant:1644';
   COMMIT;
   ```

   The delete has to be a statement of its own. At Read Committed it then gets a
   fresh snapshot after the lock was granted, and sees what the builder stored.

6. Remove the entries that are closest to their end, since they have the least
   life left to lose:

   ```sql
   DELETE FROM cache_entries
   WHERE key IN (
     SELECT key FROM cache_entries
     ORDER BY expires_at DESC, key
     OFFSET 1000
   );
   ```

   With 2,000 menus in the table this reports `DELETE 1000`. If your TTLs differ
   a lot, short-lived entries lose every time, and you may prefer to keep those
   with a large `took`, because they are the expensive ones to lose. For least
   recently used you'd need a `last_read` column, and every read would become an
   update, with a dead row version and a row lock on your busiest entry. You
   could record only one read in a hundred, which is close enough. Redis does
   something similar: it samples keys instead of keeping an exact order.

7. This runs the standby inside the same container, on port 5433:

   ```sh
   docker compose exec -u postgres db bash -c '
     pg_basebackup -U delivery -D /tmp/standby -R -c fast &&
     pg_ctl -D /tmp/standby -o "-p 5433" -l /tmp/standby.log -w start'
   docker compose exec db psql -U delivery -p 5433
   ```

   `restaurant_summary` answers as usual. `cache_entries` doesn't:

   ```text
   ERROR:  cannot access temporary or unlogged relations during recovery
   ```

   After `SELECT pg_promote();` the error is gone, and the count is 0. The
   backup copied the definition of the table and none of its rows. Remove the
   standby when you're done:

   ```sh
   docker compose exec -u postgres db bash -c '
     pg_ctl -D /tmp/standby -m immediate stop; rm -rf /tmp/standby*'
   ```

### Mini-project

The page itself is the query from solution 1, and the refresh is a schedule that
runs `REFRESH MATERIALIZED VIEW CONCURRENTLY restaurant_summary`. Because the
menu comes from the table, a price change needs no invalidation there at all.

The search results do. Deleting by prefix, such as `key LIKE 'search:1644:%'`,
removes what is stored, but it can't lock a build for a search term you've never
heard of. Put a version into the key instead. This one is illustrative:

```sql
CREATE TABLE menu_versions (
  restaurant_id bigint PRIMARY KEY REFERENCES restaurants (id),
  version       bigint NOT NULL
);

-- in the transaction that changes a price
INSERT INTO menu_versions VALUES ($1, 1)
ON CONFLICT (restaurant_id) DO UPDATE SET version = menu_versions.version + 1;
```

A search first reads the version, where a missing row counts as 0, and then asks
the cache for `search:1644:7:pide`. After a price change the version is 8, and
no key with a 7 in it is ever asked for again. The sweeper removes them when
their minute is over. A build that read the version just before the change
stores its result under the old number, where it does no harm. The read of the
version costs a primary key lookup on every search, which is what you pay for
the guarantee.

To check it, let one goroutine raise a price in steps and publish the last
committed value in an `atomic.Int64`. The readers load that value, ask for the
page, and complain if the price they get is lower than the one they loaded. For
the second check, count the calls of the build function, as `cmd/stampede` does.
In the third, errors are allowed only while the server is down, and the reader's
rule has to hold again from the first answer after it is back.

## Chapter 10: Locks and rate limiting

### Self-check

1. A lock only keeps two runs apart while both are running. If the second server
   arrives after the first has committed, the lock is free, and the second run
   starts from the beginning. To know that the work is done, look for a row that
   says so. Better still, let a primary key on courier and day refuse the second
   one.
2. The server can freeze after the check and before the write. When it wakes up,
   its next instruction is the write, and it has no reason to check again. Only
   something that runs at the moment of the write, on the side that receives it,
   can catch this.
3. `Guard` would read the token, find it current, and lock nothing. Another
   server could then take the lease, write its amounts, and commit, all before
   our transaction gets to its own write. `FOR SHARE` makes the takeover wait
   until we have committed.
4. An empty `rate_buckets` gives every client a full bucket, once. An empty
   `leases` starts counting at 1 again, so a new holder can get the number that
   a frozen server still remembers. `Guard` would tell the two apart by the
   holder's name. A system that sees only the tokens can't, and it refuses the
   new holder for having the lower one.
5. No. The tokens and the time are stored together, and they describe a line
   that rises by `rate` every second. Moving `updated_at` back by 5 milliseconds
   also takes off 5 milliseconds' worth of tokens, and the next request adds
   them again. The size of the bucket can only cut something off, so in the
   worst case the client loses a sliver of a token.

### Exercises

1. The second session gets `false`, because the first still holds the lock once.

   ```sql
   -- session 1
   SELECT pg_advisory_lock(7);
   SELECT pg_advisory_lock(7);
   SELECT pg_advisory_unlock(7);
   -- session 2
   SELECT pg_try_advisory_lock(7);
   SELECT pid, classid, objid, granted FROM pg_locks
   WHERE locktype = 'advisory';
   ```

   `pg_locks` shows one row for it and doesn't say how often the lock was taken.
   So a lock that somebody took twice looks like any other, which makes this bug
   unpleasant to find. A second `pg_advisory_unlock(7)` frees it.

2. The stored number was true at `updated_at`. Do the same arithmetic as
   `Allow`, without taking anything:

   ```sql
   SELECT key,
          round(least(50, tokens + 10 *
            extract(epoch FROM now() - updated_at)::float8)::numeric, 1)
            AS tokens_now
   FROM rate_buckets
   ORDER BY tokens_now;
   ```

3. Run it in one session after a `BEGIN`, then in a second one, and commit the
   first. The second waits for the lock, as it should, and then inserts another
   refund. Its snapshot was taken when the statement began, before the wait, so
   the first refund isn't in it.

   The small fix gives the lock a statement of its own. The next statement gets
   a new snapshot, and that one contains the refund:

   ```sql
   BEGIN;
   SELECT pg_advisory_xact_lock(999963);
   INSERT INTO payments (order_id, kind, status, amount, created_at)
   SELECT 999963, 'refund', 'succeeded', 34.50, now()
   WHERE NOT EXISTS (
     SELECT FROM payments WHERE order_id = 999963 AND kind = 'refund');
   COMMIT;
   ```

   This relies on the default isolation level. Under `REPEATABLE READ` the whole
   transaction keeps the snapshot of its first statement, and you're back where
   you started.

   The better fix has no lock. Delete the refunds of the experiment first,
   because the index can't be built while there are two:

   ```sql
   DELETE FROM payments WHERE order_id = 999963 AND kind = 'refund';

   CREATE UNIQUE INDEX payments_one_refund_idx ON payments (order_id)
   WHERE kind = 'refund' AND status = 'succeeded';

   INSERT INTO payments (order_id, kind, status, amount, created_at)
   VALUES (999963, 'refund', 'succeeded', 34.50, now())
   ON CONFLICT (order_id) WHERE kind = 'refund' AND status = 'succeeded'
   DO NOTHING;
   ```

   Now nobody can refund an order twice, including the person who has never
   heard of the lock. Check first that the business doesn't want partial
   refunds, because this index forbids them. Drop it again when you're done,
   since the rest of the book doesn't expect it.

4. Her amount is still right, as a rule. When server A wakes up, its overdue
   heartbeat fires too, finds the lease gone, and cancels the context. A writes
   a courier or two and stops long before it reaches number 415. That's luck,
   and it depends on where in the list Carmen is.

   Take the heartbeat away as well. In `main`, replace `Hold` with a plain
   `Acquire`, and call `payAll` directly:

   ```go
   token, held, err := limit.Acquire(ctx, pool, "payout", holder, *ttl)
   if err == nil && held {
   	err = payAll(ctx, pool, limit.Lease{"payout", holder, token})
   }
   ```

   With `Guard` still removed, freeze A for longer than the lease and let B
   finish. After `SIGCONT`, A works through the rest of its old list, and Carmen
   ends up with 7.00. If B stops making progress, you froze A in the middle of a
   write and it still holds that row's lock. `Guard`'s `transaction_timeout`
   would have broken it. Send `SIGCONT` and try again. Now put `Guard` back and
   leave the heartbeat out. A is refused at its first write. The heartbeat makes
   late writes rare, and `Guard` makes them impossible.

5. Server A acquires the lease for the first time, gets token 1, and freezes.
   The lease ends. Kofi's job deletes the row. Server B acquires the lease,
   there is no row, so the `INSERT` path hands out token 1 again. A wakes up,
   shows token 1, and passes if only the token is compared. `Guard` refuses it,
   because the holder differs. The finance database from exercise 6 has only the
   token to go by.

   Let the numbers come from somewhere that a `DELETE` doesn't reach:

   ```sql
   CREATE SEQUENCE lease_tokens;
   SELECT setval('lease_tokens', max(token)) FROM leases;

   INSERT INTO leases AS l (name, holder, token, expires_at)
   VALUES ($1, $2, nextval('lease_tokens'), now() + $3)
   ON CONFLICT (name) DO UPDATE
   SET holder = EXCLUDED.holder,
       token = nextval('lease_tokens'),
       expires_at = EXCLUDED.expires_at
   WHERE l.expires_at <= now()
   RETURNING token;
   ```

   The sequence has to start above the highest token in the table, which is what
   `setval` is for. All leases share it, and some numbers are never used. That's
   fine, because a fencing token has to grow and doesn't have to be tidy.

   Why does the `UPDATE` branch call `nextval` again, when `EXCLUDED.token` has
   a number already? That number was drawn before the row was locked. Two
   servers can draw in one order and get the row in the other, and then the
   later holder has the lower number. Drawn under the lock, the numbers grow in
   the order of the holders.

6. The row remembers the token that wrote it, and only accepts one that is as
   high or higher. This is the form in which Kleppmann describes the idea:

   ```sql
   ALTER TABLE payouts ADD COLUMN token bigint NOT NULL DEFAULT 0;

   INSERT INTO payouts AS p (courier_id, day, amount, token)
   VALUES ($1, $2, $3, $4)
   ON CONFLICT (courier_id, day) DO UPDATE
   SET amount = EXCLUDED.amount, token = EXCLUDED.token
   WHERE p.token <= EXCLUDED.token;
   ```

   Look at the number of affected rows. Zero means that you're late, and you
   should stop. There's a gap that `Guard` doesn't have: a late holder can still
   write a courier whom the new holder hasn't reached yet. Here the new holder
   overwrites it a moment later. If your new holder might skip that row, keep
   the highest token once per run, in a row that every write has to check.

7. `CASE` tries the slots in order and stops at the first one that is free:

   ```sql
   BEGIN;
   SELECT CASE
     WHEN pg_try_advisory_xact_lock(1644, 1) THEN 1
     WHEN pg_try_advisory_xact_lock(1644, 2) THEN 2
     WHEN pg_try_advisory_xact_lock(1644, 3) THEN 3
   END AS slot;
   SELECT objid AS slot FROM pg_locks
   WHERE locktype = 'advisory' AND classid = 1644 AND pid = pg_backend_pid();
   -- import the menu, then
   COMMIT;
   ```

   `NULL` means that three imports are running already. The tempting version is
   `SELECT slot FROM generate_series(1, 3) AS slot WHERE pg_try_advisory_xact_lock(1644, slot) ORDER BY slot LIMIT 1`.
   It returns one slot and takes all three, because the sort needs every row
   before `LIMIT` sees the first. The manual warns about this. If an import
   takes minutes, don't keep a transaction open for it. Use three leases, named
   `import:1644:1` to `import:1644:3`.

8. A request moves `full_at` further away by the time that one token takes to
   drip back. It's allowed if the bucket would then be full within the time it
   takes to fill from empty:

   ```sql
   CREATE UNLOGGED TABLE rate_buckets (
     key     text PRIMARY KEY,
     full_at timestamptz NOT NULL
   ) WITH (fillfactor = 50);

   INSERT INTO rate_buckets AS b (key, full_at)
   VALUES ($1, now() + interval '1 second' / $2::float8)
   ON CONFLICT (key) DO UPDATE
   SET full_at = greatest(b.full_at, now()) + interval '1 second' / $2
   WHERE greatest(b.full_at, now()) + interval '1 second' / $2
           <= now() + interval '1 second' * $3::float8 / $2
   RETURNING true;
   ```

   With a rate of 10 and a burst of 50, `cmd/hammer` let 99 requests through in
   five seconds, as before. (Its first limiter reads the old columns, so take
   that one out.) You also gain a very simple cleanup: a row whose `full_at` is
   in the past is a full bucket, and it can go.

### Mini-project

The part that matters is the log. Write it in `save`, in the same transaction as
the payout, right after the upsert:

```sql
CREATE TABLE payout_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  courier_id bigint NOT NULL,
  amount     numeric(10, 2) NOT NULL,
  token      bigint NOT NULL
);
```

An identity column isn't commit order in general, as chapter 8 showed. Here it's
good enough, because `Guard` holds the lease row until the commit. So no
transaction with token 8 can begin to write before the last one with token 7 is
over. This query must return nothing:

```sql
SELECT id, courier_id, token, highest
FROM (
  SELECT *, max(token) OVER (ORDER BY id) AS highest FROM payout_log
) AS l
WHERE token < highest;
```

For the chaos, start three loops of the form
`while true; do /tmp/payout -lease 2s -check 5ms; sleep 0.2; done`, and pick a
victim from `pgrep payout`. Keep a stopped server stopped for five seconds
before its `SIGCONT`. With a lease of two seconds, it would otherwise wake up in
time, and you'd test nothing. Then check three things:

- The query in the chapter returns no row after one last undisturbed run.
- The query above returns no row at any time.
- At least one log says `lease lost`. If none does, no server ever came back
  late, and the first two checks prove nothing.

To see that the test can fail at all, remove `Guard` and the heartbeat, as in
exercise 4, and run it again.

For the API, wrap the endpoint like this, with the pool of the limits instance:

```go
open := limit.Middleware(limits, 10, 50, func(r *http.Request) string {
	return "restaurant:" + r.PathValue("id")
})(http.HandlerFunc(listOpenOrders))
```

In a real API the id comes from the account that signed in, because a till that
can choose its restaurant can also choose its bucket. While the hammer runs,
restaurant 1644 has a row of its own in `rate_buckets`, close to 50 tokens, and
gets no 429. When you kill the limits instance, the log fills with "rate limiter
failed, request let through" and both clients get a 200 for everything. That's
the behavior you chose. If you'd rather not have it at 19:00 on a Friday, now is
the time to say so.

## Chapter 11: Scheduler

### Self-check

1. `SKIP LOCKED` only covers two schedulers that work at the same moment. The
   key covers everything else that can lead to the same due time again: somebody
   sets `ticks` back by hand, changes the interval, or starts a run themselves.
   It's the one rule that holds even when the code above it is wrong.
2. `due_at` is the name of the run, and `noticed_at` says when a scheduler got
   around to it. The difference tells you how late you were. The job may only
   use `due_at`, since the other one changes with every outage.
3. One, for 01:30 UTC, which is the second 02:30 of that night. The calendar has
   one 25 October, so our schedule has one run for it. Postgres picks the offset
   that applies after the change.
4. The backup: once, because a fresh one replaces the ones you missed. The
   currency table: once as well, for the same reason, and right away. The
   reminder: skip, with a short grace. Telling people at midnight that their
   dinner will arrive in ten minutes helps nobody.
5. The transaction, and with it the lock on the schedule, would stay open for as
   long as the work takes. If the work called another system, a rollback could
   not undo that call. And there would be no retries, since a failure would also
   undo the record that the run was tried.

### Exercises

1. The offset changes with summer time, so 06:00 in Berlin moves from 05:00 to
   04:00 UTC. The first such Monday is 29 March 2027, the day after the clocks
   change:

   ```sql
   INSERT INTO schedules (name, kind, starts_at, every, timezone)
   VALUES ('summary', 'send_summary', '2026-11-30 06:00', '7 days',
           'Europe/Berlin');

   SELECT (starts_at + every * n) AT TIME ZONE timezone AS due_at
   FROM schedules, generate_series(0, 17) AS n
   WHERE name = 'summary';
   ```

2. For `Europe/Berln` the message is `time zone "Europe/Berln" not recognized`.
   It doesn't name a constraint, but `timezone_exists` is what made Postgres try
   the conversion. The hourly schedule breaks `short_intervals_use_utc`, and
   this time the message says so.

   ```sql
   INSERT INTO schedules (name, kind, starts_at, every, timezone)
   VALUES ('typo', 'x', '2026-11-30 06:00', '1 day', 'Europe/Berln');

   INSERT INTO schedules (name, kind, starts_at, every, timezone)
   VALUES ('hourly', 'x', '2026-11-30 06:00', '1 hour', 'Europe/Berlin');
   ```

3. `next_due` is the start plus `ticks` intervals. A schedule that is 100 hours
   old has 100 ticks. After the change those count as 100 quarters, and the next
   due time jumps back by 75 hours. Change the interval and move the start to
   the next due time in the same statement:

   ```sql
   UPDATE schedules
   SET starts_at = starts_at + every * ticks,
       ticks = 0,
       every = '15 minutes'
   WHERE name = 'ratings';
   ```

   All the expressions on the right see the old row, so the order doesn't
   matter. Don't take the new start from `next_due`. On the March night when the
   clocks change, that would turn a 02:30 in Berlin into 03:30 for good.

4. The first column comes back to the 31st whenever the month has one. The
   second gets stuck on the 28th in February and stays there:

   ```sql
   WITH RECURSIVE step AS (
     SELECT 0 AS n, timestamp '2027-01-31 02:30' AS due
     UNION ALL
     SELECT n + 1, due + interval '1 month' FROM step WHERE n < 5
   )
   SELECT n,
          timestamp '2027-01-31 02:30' + interval '1 month' * n AS from_start,
          due AS step_by_step
   FROM step;
   ```

5. The second session returns no rows, and it does so at once, because
   `SKIP LOCKED` steps over the locked schedule. After the rollback nothing has
   happened as far as the tables know, and the next call starts the run.

6. The trap is the date. The invoices for 23 November were written by the run
   that was due on the 24th:

   ```sql
   BEGIN;
   DELETE FROM invoices WHERE day = '2026-11-23';

   WITH job AS (
     INSERT INTO jobs (kind, payload)
     VALUES ('write_invoices', jsonb_build_object(
       'schedule', 'invoices',
       'due_at', timestamptz '2026-11-24 02:30 Europe/Berlin'))
     RETURNING id
   )
   UPDATE schedule_runs AS r
   SET job_id = job.id, noticed_at = now(), finished_at = NULL
   FROM job
   WHERE r.schedule = 'invoices'
     AND r.due_at = '2026-11-24 02:30 Europe/Berlin';
   COMMIT;
   ```

   The run is open again until the new job is done, and then gets a new
   `finished_at`. `noticed_at` moves too, or the run would look as if it had
   taken days. No second row appears, because it is still the same run. The
   times of the first try are lost, so if an auditor will ask, note them
   somewhere.

7. Take the minute from a hash of the restaurant's id. `random()` would spread
   them as well, but every reinstall would move them all:

   ```sql
   INSERT INTO schedules (name, kind, starts_at, every, timezone)
   SELECT 'report-' || id, 'send_report',
          timestamp '2026-11-28 02:30'
            + abs(hashint8(id)::bigint) % 60 * interval '1 minute',
          '1 day', 'Europe/Berlin'
   FROM restaurants;

   SELECT next_due, count(*) FROM schedules
   WHERE name LIKE 'report-%'
   GROUP BY next_due ORDER BY count(*) DESC LIMIT 3;
   ```

   An even spread would be 33 per minute. Ours has 45 in the busiest one, where
   it would have had 2,000.

8. The alert looks for runs that started and didn't finish. For nine nights
   there was no run, so there was no row to find. It belongs on the dashboard,
   but beside an alert for silence. Turn it around, and complain when the good
   news is missing:

   ```sql
   SELECT 'no finished invoice run in 26 hours' AS problem
   WHERE NOT EXISTS (
     SELECT FROM schedule_runs
     WHERE schedule = 'invoices'
       AND due_at > now() - interval '26 hours'
       AND finished_at IS NOT NULL
   );
   ```

   With an empty `schedules` nobody starts new runs, so it fires within the day.
   It allows 26 hours because a night in October is 25 hours long, and the run
   needs a moment. It has to be asked by something outside the scheduler, or it
   will go quiet together with it.

### Mini-project

The invoices are in `cmd/scheduler`. The other two are handlers of the same
shape, and both are happy to run twice:

```go
Handlers: map[string]queue.Handler{
	"write_invoices":  scheduler.Handler(writeInvoices),
	"sweep":           scheduler.Handler(sweep),
	"make_partitions": scheduler.Handler(makePartitions),
},
```

`sweep` returns a function with one `DELETE … WHERE expires_at < now()`. That's
a fair use of the clock, because it asks what is expired now and not what the
run is about. `makePartitions` takes the week after `run.DueAt`. A late run
makes partitions that exist already, and `IF NOT EXISTS` lets it pass.

If the check returns rows, look at their `job_id`. A row without a run means
that somebody changed `ticks`. A run with a job still in `jobs` isn't finished,
so wait a little longer. A run whose job is in `jobs_dead` failed ten times, and
`last_error` says why.

For the stretch, a loop in the shell will do, as long as it runs somewhere else:

```sh
while sleep 10; do
  late=$(psql "$DATABASE_URL" -Atc "SELECT count(*) FROM schedules
    WHERE next_due < now() - interval '30 seconds'") || late=unknown
  [ "$late" = 0 ] || echo "$(date) schedules late: $late"
done
```

The `|| late=unknown` is the important part. A database that doesn't answer is
also news.

## Chapter 12: Durable workflows

### Self-check

1. It doesn't, and it can't find out from our tables. It asks the provider again
   with the same key, and the provider answers with the refund it already made.
   Only then does the result reach the log.
2. Because nobody knows whether the refund happened. If it did, putting the dish
   back would give Bram his money and his kunefe. The step fails without a line
   in the log, and the queue brings the run back to ask again with the same key.
3. Its effect and its line in the log are in one transaction in one database. A
   crash before the commit undoes both, and after the commit the step never runs
   again. There is no moment in which one exists without the other.
4. The UUID dies with the worker. The next pass makes a new one, the provider
   has never seen it, and Bram is refunded twice. A random key would work if an
   earlier step created it, because then it would be in the log. The workflow's
   id and the step's name are already there, so it isn't worth the trouble.
5. The first run stops with "the code has changed under an open run". The log
   and the code disagree about the name at that position. That one is noisy and
   safe. The second is silent and expensive: its log has no line for the step
   yet, so there is nothing to compare. The step runs under its new name, with a
   new key, and the provider makes a second refund.

### Exercises

1. The old key belongs to the request for line 1, so the first command stops
   with "idempotency key used for another request". With a new key you get
   `refund-999963-3`, a workflow of its own. A client that reuses keys has a
   bug, and it's better to say so than to answer with the wrong refund.

2. Compare each step with the one before it. The first one has no predecessor,
   so it counts from the start of the run:

   ```sql
   SELECT s.name,
          s.finished_at - coalesce(
            lag(s.finished_at) OVER (ORDER BY s.position), w.created_at) AS took
   FROM workflow_steps AS s
   JOIN workflows AS w ON w.id = s.workflow_id
   WHERE w.id = 'refund-999963-1'
   ORDER BY s.position;
   ```

   The receipt looks slowest, and it isn't. "Wait for the bank" is logged when
   the wait begins, so the wait itself is counted with the step after it. The
   time between "strike the dish" and "return the money" contains the dead
   worker's lease, which is the price of a crash.

   ```text
          name        |      took
   -------------------+-----------------
    strike the dish   | 00:00:01.137522
    return the money  | 00:00:05.024244
    book the refund   | 00:00:00.003751
    wait for the bank | 00:00:00.00918
    send the receipt  | 00:00:20.089304
   ```

3. The log reads "strike the dish", "return the money", "put the dish back". The
   second line has no output and a `refusal`, "the card is closed". A second
   pass finds that line, gets the same no from it, and goes straight to the
   compensation. The workflow ends as `undone`, with the reason in `error`.

   ```text
    pos |       name        | output |      refusal
   -----+-------------------+--------+--------------------
      0 | strike the dish   | "x1"   |
      1 | return the money  |        | the card is closed
      2 | put the dish back | true   |
   ```

4. Two rows change. "After the kitchen, not logged" and "after the refund, not
   logged" both turn into `2/2`, so one customer has been refunded twice.
   `booked` stays at 1 because that step never leaves our database. This also
   means that our books say one refund and the bank says two, which is how you'd
   find out.

5. It breaks a run that passes this line on both sides of ten o'clock. Say a run
   called the kitchen at 21:59 and is replayed at 22:01. Its log has a line that
   the code no longer asks for, so it stops. One that skipped the call before a
   crash can make it the next morning. Let a step answer the question, and
   branch on the answer:

   ```go
   open, err := flow.Step(ctx, r, "is the kitchen open",
   	func(context.Context, string) (bool, error) {
   		return time.Now().Hour() < 22, nil
   	})
   if err != nil {
   	return err
   }
   if open {
   	if err := o.callTheKitchen(ctx, r, dish); err != nil {
   		return err
   	}
   }
   ```

   This is a new step, so it needs a new version. Runs of the old version keep
   the old `if`, flaw included, until the last one has ended.

6. The dish is struck. The request reaches the provider, which returns 11.50 and
   is slow to answer. `post` gives up and calls that a refusal. The refusal goes
   into the log, so no later pass will ask again. The engine compensates, and
   the kunefe goes back on the ticket. The run ends as `undone` with every step
   logged and not one error, while `payments` knows nothing of the 11.50.

   Tell Kofi that a retry in the log is the system saying "I don't know yet",
   and that he has replaced it with a guess.

7. The new step stands behind a check of the version, and the flow's version
   goes up:

   ```go
   if r.Version >= 2 {
   	_, err := flow.Step(ctx, r, "tell finance",
   		func(ctx context.Context, key string) (string, error) {
   			return o.post(ctx, "/finance", key, dish)
   		})
   	if err != nil {
   		return err
   	}
   }
   ```

   ```go
   return flow.Flow{Kind: Kind, Version: 2, Run: o.run}
   ```

   Load `flow/schema.sql` again for an empty log. Start `refund-999963-1` with
   the old code, wait until it sleeps, and stop the worker. Then change the
   code, start the worker again, and ask for line 3. When both are done, their
   logs differ in one place:

   ```sql
   SELECT w.id, w.version, w.status,
          string_agg(s.name, E'\n' ORDER BY s.position) AS steps
   FROM workflows AS w
   JOIN workflow_steps AS s ON s.workflow_id = w.id
   GROUP BY w.id
   ORDER BY w.id;
   ```

   ```text
          id        | version | status |       steps
   -----------------+---------+--------+-------------------
    refund-999963-1 |       1 | done   | strike the dish  +
                    |         |        | return the money +
                    |         |        | book the refund  +
                    |         |        | wait for the bank+
                    |         |        | send the receipt
    refund-999963-3 |       2 | done   | strike the dish  +
                    |         |        | return the money +
                    |         |        | book the refund  +
                    |         |        | tell finance     +
                    |         |        | wait for the bank+
                    |         |        | send the receipt
   ```

   Without the `if`, the sleeping run would have stopped with an error. Its log
   has "wait for the bank" where the code wants "tell finance".

8. The provider already keeps every refund it made. Let it answer questions
   about them, by order and line:

   ```go
   list := func(w http.ResponseWriter, r *http.Request) {
   	mu.Lock()
   	defer mu.Unlock()
   	for key, a := range seen {
   		var dish struct {
   			OrderID int64 `json:"order_id"`
   			LineNo  int16 `json:"line_no"`
   		}
   		if strings.HasPrefix(key, "/refunds") &&
   			json.Unmarshal(a.body, &dish) == nil &&
   			fmt.Sprint(dish.OrderID) == r.FormValue("order") &&
   			fmt.Sprint(dish.LineNo) == r.FormValue("line") {
   			io.WriteString(w, a.id)
   			return
   		}
   	}
   }
   http.HandleFunc("GET /lookup", list)
   ```

   The step looks first, and asks only if there is nothing to find:

   ```go
   func (o Outside) refund(ctx context.Context, key string,
   	dish Dish) (string, error) {
   	url := fmt.Sprintf("%s/lookup?order=%d&line=%d",
   		o.URL, dish.OrderID, dish.LineNo)
   	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
   	if err != nil {
   		return "", err
   	}
   	res, err := o.Client.Do(req)
   	if err != nil {
   		return "", err
   	}
   	defer res.Body.Close()
   	id, err := io.ReadAll(io.LimitReader(res.Body, 1<<10))
   	switch {
   	case err != nil:
   		return "", err
   	case res.StatusCode != http.StatusOK:
   		return "", fmt.Errorf("look for refund: %s", res.Status)
   	case len(id) > 0:
   		return string(id), nil
   	}
   	return o.post(ctx, "/refunds", key, dish)
   }
   ```

   The path isn't `/refunds`, because `crash.sh` kills the worker at its first
   request to a path with that name. That would now be the lookup, before any
   money has moved.

   Run `flow/crash.sh -forget-keys` with it. The row "after the refund, not
   logged" is back at one refund, although the provider ignores keys. What stays
   open is a refund that is still on its way. If the first request is stuck
   somewhere and the second worker looks now, it finds nothing and asks again.
   Only the key catches that one, so keep sending it. The key covers the first
   minutes, and the lookup covers the days after.

### Mini-project

The endpoint is `flow.Once` around `Outside.Request` in one `pg.InTx`, as in
`cmd/refund/main.go`, with the customer's id in front of the header's value.
Answer 409 for `ErrKeyReused`. For Ruben, translate the last line of the log:
"wait for the bank" becomes "the money is on its way to your account".

The new steps fall into place once you ask what can be undone:

1. Check the order, before the workflow starts, in the transaction of the
   request. Lock the row with `FOR UPDATE`, so that the check and the start
   belong together. A refusal here costs nothing.
2. Strike the dish. It can be undone. The lock is gone by now, and a courier may
   have picked up the bag in between. So let the kitchen refuse the strike. That
   costs nothing either, because no step has been done yet.
3. Take the dish off the restaurant's payout, with `flow.StepTx`. It can be
   undone as well, by a second row with the opposite sign. Don't delete the
   first one, because Selma may have seen it.
4. Return the money. Then comes `r.NoWayBack()`.
5. Book the refund, wait, and send the receipt. Each can be repeated until it
   works.

An `Undo` that has to write to our own database only gets a key, and no
transaction. Let it insert its row with that key in a unique column and
`ON CONFLICT DO NOTHING`, and a second run changes nothing.

`flow/crash.sh` is a good start for the test. Add a pair for each new request or
statement to the first `moments`, and one for each compensation to the second,
which it uses with `-refuse`. There, every run has to end as `undone`, with the
payout at zero.

For the approval, end the pass without queuing another job, and let Ruben's
button write the answer and queue the wake-up in one transaction. Now there are
open runs that have no job on purpose, and the query for stuck runs has to learn
the difference. That's the first feature request for your new engine. There will
be others.

## Chapter 13: Full-text search

### Self-check

1. Both sides have to turn "cheeses" into the same lexeme. The column holds
   `chees`, and a query built with `simple` looks for `cheeses`, which is in no
   row. You see an empty result and no error, so it looks like a search that
   simply found nothing.
2. `websearch_to_tsquery` joins the words with "and", and no single dish has all
   three. You can join them with "or" and let the ranking sort it out, which
   works best with BM25. Or you can keep "and", and offer the customer a search
   with one word fewer.
3. It scores one row against one query. In both rows, one word of the query
   occurs once, so the scores are equal. It would have to know how many rows
   contain each word, and that's a fact about the whole table.
4. After choosing "indian", the list of cuisines would shrink to "indian". The
   customer could no longer see that there are 400 Japanese dishes, or switch to
   them without starting over.
5. A search that found something was probably meant that way, and correcting it
   would overrule the customer. It would also cost time on every search. After
   an empty result there's nothing left to spoil.

### Exercises

1. The minus becomes `!`, the quotes become `<->`, and `the` is a stop word that
   leaves an empty query. An empty query matches nothing.

   ```sql
   SELECT typed, websearch_to_tsquery('english', typed) AS query,
          (SELECT count(DISTINCT name) FROM menu_items
           WHERE search @@ websearch_to_tsquery('english', typed)) AS dishes
   FROM unnest(ARRAY['spicy -chicken', '"red lentil" soup', 'the']) AS typed;
   ```

   ```text
          typed       |            query            | dishes
   -------------------+-----------------------------+--------
    spicy -chicken    | 'spici' & !'chicken'        |      2
    "red lentil" soup | 'red' <-> 'lentil' & 'soup' |      1
    the               |                             |      0
   ```

2. It does, on the second try. The lexemes are `künef` and `kunef`, so the
   search finds nothing. Then `correct.sql` finds "kunefe" with a similarity of
   exactly 0.4, which is our limit. It was as close as it could be.

   ```sql
   SELECT to_tsvector('english', 'künefe') AS typed,
          to_tsvector('english', 'Kunefe') AS menu,
          similarity('kunefe', 'künefe');
   ```

   Don't rely on that luck. The contrib extension `unaccent` removes the accent
   before the comparison: `unaccent('künefe')` is `kunefe`. Apply it to the
   customer's text, and to the menus if they have accents too.

3. The table holds plain words, and the query turns them into lexemes. Keep the
   original word in the rewritten query, in case a menu does say "eggplant" one
   day.

   ```sql
   CREATE TABLE search_aliases (typed text PRIMARY KEY, menu text NOT NULL);
   INSERT INTO search_aliases VALUES
     ('eggplant', 'aubergine'), ('shrimp', 'prawn');

   SELECT ts_rewrite(
     websearch_to_tsquery('english', 'grilled eggplant or shrimp'),
     $$SELECT plainto_tsquery('english', typed),
              plainto_tsquery('english', typed)
                || plainto_tsquery('english', menu)
       FROM search_aliases$$);
   ```

   ```text
                            ts_rewrite
   ------------------------------------------------------------
    'prawn' | 'shrimp' | 'grill' & ( 'eggplant' | 'aubergin' )
   ```

   In `search.sql`, wrap `websearch_to_tsquery('english', $1)` in this call.
   `ts_rewrite` checks every rule, so with thousands of aliases, select only
   those that can apply.

4. `found` already has the price, so the facet is one more aggregate over it.
   Here it is on its own. In `search.sql` it becomes one more key of the JSON
   object.

   ```sql
   WITH found AS MATERIALIZED (
     SELECT id, price FROM menu_items
     WHERE search @@ websearch_to_tsquery('english', 'margherita')
   )
   SELECT jsonb_build_object(
     'under 8', count(*) FILTER (WHERE price < 8),
     '8 to 12', count(*) FILTER (WHERE price BETWEEN 8 AND 12),
     'over 12', count(*) FILTER (WHERE price > 12))
   FROM found;
   ```

   ```text
    {"8 to 12": 112, "over 12": 174, "under 8": 114}
   ```

5. The index is on `to_tsvector('english', body)`, and the query says
   `to_tsvector(body)`. To Postgres these are different expressions, and the
   second depends on a setting. The first place to fix it is the query:

   ```sql
   SELECT count(*) FROM reviews
   WHERE to_tsvector('english', body) @@ plainto_tsquery('english', 'leaked');
   ```

   The second is the table. Add a stored generated column with the English
   vector, index it, and compare with that. Nobody can then get the expression
   wrong, at the price of a table rewrite and the space. You should still write
   `'english'` in the query.

6. The timeout leaves an invalid index behind:

   ```sql
   SELECT indexrelid::regclass AS index, indisvalid, indisready
   FROM pg_index WHERE NOT indisvalid;
   ```

   ```text
          index       | indisvalid | indisready
   -------------------+------------+------------
    reviews_words_idx | f          | f
   ```

   No query will use it. Here `indisready` is false too, so the build failed
   before writes had to maintain it. A build that fails later leaves an index
   that every insert keeps up to date for nothing. Drop it with
   `DROP INDEX CONCURRENTLY reviews_words_idx`, reset the timeout for this
   session, and build again. A migration should always check for invalid indexes
   when it's done.

7. The weight of a word is the logarithm of how rare it is:

   ```sql
   WITH dishes AS (
     SELECT count(*) AS n FROM menu_items
   ), weight AS (
     SELECT word, ln(1 + (n - ndoc + 0.5) / (ndoc + 0.5)) AS w
     FROM ts_stat('SELECT search FROM menu_items'), dishes
     WHERE word = ANY (tsvector_to_array(
                         to_tsvector('english', 'tomato saffron')))
   )
   SELECT m.name, round(sum(weight.w), 2) AS score
   FROM menu_items AS m
   JOIN weight ON m.search @@ quote_literal(weight.word)::tsquery
   WHERE m.id <= 100
   GROUP BY m.id, m.name
   ORDER BY score DESC, m.name
   LIMIT 3;
   ```

   ```text
            name         | score
   ----------------------+-------
    Lamb biryani         |  4.60
    Aubergine parmigiana |  2.04
    Bruschetta           |  2.04
   ```

   Saffron finally wins. What's missing is the other half of BM25: how often the
   word occurs in the row, with saturation, and how long the row is. And
   `ts_stat` reads every vector in the table each time. You'd have to store the
   counts and refresh them, and at that point the extension looks attractive.

### Mini-project

Keep one statement per kind of result, so that each has its own ranking and its
own limit. Dishes use `search.sql`. For restaurants, names are short and there
are only 2,000, so compare them directly, and put a match on the first word in
front:

```sql
SELECT id, name, cuisine
FROM restaurants
WHERE name % 'quiet tabel' OR 'quiet tabel' <% name
ORDER BY name ILIKE split_part('quiet tabel', ' ', 1) || '%' DESC,
         word_similarity('quiet tabel', name) DESC, id
LIMIT 5;
```

Cuisines are a list of five words, and `similarity` on the distinct values is
enough. In the application, the typed text is a parameter. Escape `%` and `_` in
it before you use it in `ILIKE`, or use `starts_with(lower(name), lower(…))`.

The failed searches need one row per query and week. Without the week, a counter
can't tell you what happened lately:

```sql
CREATE TABLE search_misses (
  week  date NOT NULL DEFAULT date_trunc('week', now())::date,
  query text NOT NULL,
  times bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (week, query)
);

INSERT INTO search_misses (query) VALUES (lower('Margerita'))
ON CONFLICT (week, query) DO UPDATE SET times = search_misses.times + 1;

SELECT query, times FROM search_misses
WHERE week = date_trunc('week', now())::date - 7
ORDER BY times DESC, query
LIMIT 20;
```

To verify it, write the test for the facets first: for ten queries, compare the
JSON with `SELECT cuisine, count(*) … GROUP BY cuisine` over the same match.
Then insert a dish, commit, and search for it in the next request. For the
misses, run each stored query again and check that it still finds nothing.

## Chapter 14: Vector search

### Self-check

1. Recall compares the answer with the answer of an exact search, and you
   haven't seen that one. Ten sensible dishes may be the ten nearest, or five of
   them with five that are a little farther away. Only running the same query
   without the index tells you.
2. The index returned its 40 nearest candidates, all of them Indian or Japanese,
   and the filter ran after that. The next 40 are most likely more of the same.
   In our data the scan had to go through more than 1,800 vectors before ten
   Mexican dishes had turned up.
3. The worker would store a vector of the old text under a dish with a new one.
   If the job for the new text happened to finish first, the old vector would
   overwrite the right one, and only the next sweep would notice. With the
   condition, the `INSERT` finds no row, the job fails, and its next attempt
   reads the new text.
4. The scores have different scales. `ts_rank` grows when a dish is better, the
   distance shrinks, and neither says how much better first place is than second
   on the other's scale. Places mean the same in both lists.
5. When the filter leaves only a few thousand rows, when the table is small, and
   whenever a missing row would be a mistake and not just a worse suggestion.

### Exercises

1. "Cheesecake" gets the borek, the kunefe, and the okonomiyaki. The first two
   are cheese and pastry, which isn't bad for a menu without cheesecake. The
   third is a cabbage pancake. "Pizza without cheese" gets the quattro formaggi,
   the one pizza that is nothing but cheese. Solution 1's query shows both, with
   the other text in `q.content`.

2. Join the dishes with each other, and count every pair once:

   ```sql
   SELECT split_part(a.content, ':', 1) AS one,
          split_part(b.content, ':', 1) AS other,
          round(dot_product(a.embedding, b.embedding)::numeric, 3) AS similarity
   FROM embedded_texts AS a
   JOIN embedded_texts AS b ON a.model = b.model AND a.content < b.content
   WHERE a.kind = 'dish' AND b.kind = 'dish'
     AND split_part(a.content, ':', 1) <> split_part(b.content, ':', 1)
   ORDER BY similarity DESC
   LIMIT 3;
   ```

   ```text
            one          |      other      | similarity
   ----------------------+-----------------+------------
    Borek                | Kunefe          |      0.754
    Chilaquiles          | Nachos          |      0.710
    Aubergine parmigiana | Aubergine salad |      0.708
   ```

   Borek and kunefe are both pastry with cheese. One is a savory snack and the
   other is a dessert, so no, don't offer them for each other. (The last
   condition keeps out our two versions of the lentil soup.)

3. The index can only return rows in ascending order of the operator itself.
   `1 - (…)` is another expression, and to Postgres it's as opaque as any
   function. It reads all 40,000 rows and sorts them. Sort by the distance, and
   do the arithmetic in the select list:

   ```sql
   SELECT menu_item_id, 1 - (embedding::halfvec(384) <=> $1) AS similarity
   FROM menu_embeddings
   ORDER BY embedding::halfvec(384) <=> $1
   LIMIT 10;
   ```

4. Usually fewer than ten. IVFFlat chooses its centers anew each time, and four
   builds gave us none, five, nine, and ten. The setting makes the search read
   one of the 40 lists, and which Indian dishes are in it is luck. Drop the
   setting, and the default reads six lists, which gave us ten results. A search
   that is farther from everything Indian could still come up short, so the
   safer way is to let the scan go on:

   ```sql
   SET ivfflat.iterative_scan = relaxed_order;
   ```

   With it, starting from one list was enough for ten results as well. "Relaxed"
   means that a dish from a later list can be closer than one from an earlier
   list. If the order matters, sort the ten once more outside a materialized
   CTE.

5. The index is 13 MB, against 45 for `halfvec`:

   ```sql
   CREATE INDEX menu_embeddings_bits_idx ON menu_embeddings
     USING hnsw ((binary_quantize(embedding)::bit(384)) bit_hamming_ops);

   SET hnsw.ef_search = 200;

   SELECT menu_item_id
   FROM (
     SELECT menu_item_id, embedding FROM menu_embeddings
     ORDER BY binary_quantize(embedding)::bit(384)
              <~> binary_quantize($1::vector(384))::bit(384)
     LIMIT 200
   ) AS candidates
   ORDER BY embedding <=> $1
   LIMIT 10;
   ```

   | Candidates | Recall of the best ten |
   | ---------- | ---------------------- |
   | 10         | 17%                    |
   | 50         | 40%                    |
   | 200        | 68%                    |

   One bit for each of 384 numbers isn't much to go by, and most of our dishes
   are near-copies of 399 others. The method is meant for vectors with more
   dimensions. The second step also has to fetch 200 rows from the table, so
   what you save in memory you partly pay in reads.

6. The worker logs "failed", with an error that says that the text wasn't found.
   The job stays in `jobs` with a growing `attempts`, a `last_error`, and a
   `run_at` that moves away in larger and larger steps. Meanwhile
   `menu_embeddings` still has the vector of the old description, so the dish is
   found by its old meaning and by its new words. That's a fair result for an
   hour of trouble at the model's provider. After the tenth attempt the job
   moves to `jobs_dead`, and the query for stale embeddings goes on counting the
   dish. The next `QueueStale` gives it another chance.

7. Let the primary key hold both, and keep the name of the current model in a
   table of one row:

   ```sql
   ALTER TABLE menu_embeddings
     DROP CONSTRAINT menu_embeddings_pkey,
     ADD PRIMARY KEY (menu_item_id, model);

   CREATE TABLE search_model (
     only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one),
     name     text NOT NULL
   );
   INSERT INTO search_model (name) VALUES ('all-MiniLM-L6-v2');

   -- The old index would hold both models. Replace it by one that doesn't.
   CREATE INDEX CONCURRENTLY menu_embeddings_old_idx ON menu_embeddings
     USING hnsw ((embedding::halfvec(384)) halfvec_cosine_ops)
     WHERE model = 'all-MiniLM-L6-v2';
   DROP INDEX menu_embeddings_hnsw_idx;

   -- The new model. In real life the worker does this, and it takes hours.
   INSERT INTO menu_embeddings (menu_item_id, model, content, embedding)
   SELECT menu_item_id, 'new-model', content, embedding FROM menu_embeddings;

   CREATE INDEX CONCURRENTLY menu_embeddings_new_idx ON menu_embeddings
     USING hnsw ((embedding::halfvec(384)) halfvec_cosine_ops)
     WHERE model = 'new-model';
   ```

   A search first reads the name from `search_model`, embeds its text with that
   model, and searches with `WHERE model = …` and the same name. Now the switch
   is

   ```sql
   UPDATE search_model SET name = 'new-model';
   ```

   A search that read the old name a moment earlier finishes with the old model
   and the old vectors, because both are still there. So nobody ever compares
   one model's query with the other's dishes. Delete the old rows and the old
   index a day later. While both models are in use, the upsert in the worker
   needs `ON CONFLICT (menu_item_id, model)`, and the queue one job per model.

   Write the name of the model into the query as a constant, from a fixed list
   in your code. A partial index is only used when the planner can see the
   value, and in a generic plan it sees `$1`.

   A model with other dimensions doesn't fit into `vector(384)`. Then make the
   column a plain `vector`, and let the cast in each partial index name the
   length.

### Mini-project

The heart of it is one query. `$1` is the dish and `$2` the restaurants that
deliver, and `$3` the cuisines that the customer doesn't want:

```sql
WITH this AS (
  SELECT m.name, m.restaurant_id, e.model, e.embedding
  FROM menu_items AS m
  JOIN menu_embeddings AS e ON e.menu_item_id = m.id
  WHERE m.id = $1
), nearest AS (
  SELECT DISTINCT ON (m.name) m.id, m.name, m.price, r.name AS restaurant,
         e.embedding <=> this.embedding AS distance
  FROM this
  JOIN menu_embeddings AS e ON e.model = this.model
  JOIN menu_items AS m ON m.id = e.menu_item_id
  JOIN restaurants AS r ON r.id = m.restaurant_id
  WHERE m.restaurant_id = ANY ($2)
    AND m.restaurant_id <> this.restaurant_id
    AND m.name <> this.name
    AND r.cuisine <> ALL ($3)
  ORDER BY m.name, distance
)
SELECT id, name, restaurant, price FROM nearest ORDER BY distance, id LIMIT 5;
```

`DISTINCT ON` keeps the nearest offer of each dish, and it needs all of them to
decide. That's no problem behind a list of restaurants, and it's the reason why
this query doesn't use the vector index. The exact comparison in your test is
therefore easy to pass. Add the HNSW index and a version for the whole city,
with 100 candidates from the index and the `DISTINCT ON` around them, and the
test starts to earn its keep.

For the deletion, insert a dish of your own first. All the dishes of the seed
have been ordered, and Postgres refuses to delete them.

If the query returns nothing, because the dish has no embedding yet, count
`order_items` of the same cuisine in the given restaurants and take the top
five.

The stretch goal is a disappointment, and worth seeing. Bram and user 1 get
almost the same list, with bruschetta at the top of both. An average of 26
dishes from five cuisines points at the middle of the menu, and so does an
average of several thousand. Its similarity to most dishes is above 0.5, which
says as much as a horoscope. Start from the last order, or show dishes like each
of the last three.

## Chapter 15: Geospatial

### Self-check

1. A degree north is 111 km and a degree east is only 68 km at this latitude.
   Courier 160 is mostly north of the restaurant, so few degrees hide many
   meters. Bas is mostly west, where the same degrees are shorter on the ground.
2. No. The index compares bounding boxes, and a box around a circle is larger
   than the circle. It may offer too much, but it never leaves out a match. The
   exact test then removes the extra 17.
3. A statement in Read Committed takes its snapshot when it starts. If it
   started before it had the lock, it could wait, get the lock, and still not
   see the assignment that the previous holder just committed. Both orders would
   then go to the same courier.
4. Every report changes `location`, so no update can be HOT. Each one leaves a
   dead row and new index entries. The search then has to visit dead entries
   that lead nowhere, while without the index it reads 12 pages.
5. `pickup` takes the zone with the lower id, because of
   `ORDER BY z.id LIMIT 1`. The choice is at least the same every time. If zones
   may overlap on purpose, give them a priority column and order by that.

### Exercises

1. The list changes. In meters it is 1660, 1106, 420, 203, 254. In degrees it is
   1660, 1106, 457, 420, 105, so two of the nearest five go missing.

   ```sql
   SELECT r.id, r.name, round(ST_Distance(p.location, q.location)) AS meters
   FROM restaurants AS r
   CROSS JOIN LATERAL (
     SELECT ST_Point(r.longitude, r.latitude, 4326)::geography AS location
   ) AS p
   CROSS JOIN (
     SELECT ST_Point(longitude, latitude, 4326)::geography AS location
     FROM restaurants WHERE id = 1644
   ) AS q
   WHERE r.id <> 1644
   ORDER BY p.location <-> q.location
   LIMIT 5;
   ```

   For the second version, order by
   `point(r.longitude, r.latitude) <-> point(13.508962, 52.422396)`.

2. Both. The point is a corner of the river line, and `ST_Covers` counts the
   border as part of the zone. Two zones that share an edge share every point on
   it, so any query that expects exactly one zone has to say which one it wants.

   ```sql
   SELECT name FROM delivery_zones
   WHERE ST_Covers(area, ST_Point(13.43, 52.47, 4326)::geography);
   ```

3. The upsert only accepts a report that is newer than the stored one, and
   nothing is newer than tomorrow. Postgres answers `INSERT 0 0`. Repair the row
   first:

   ```sql
   UPDATE courier_locations SET recorded_at = now() WHERE recorded_at > now();
   ```

   Then stop trusting the phone about the future. `least` lets a late report
   stay late, and turns tomorrow into now:

   ```sql
   INSERT INTO courier_locations AS l (courier_id, location, recorded_at)
   VALUES (181, ST_Point(13.500, 52.450, 4326),
           least(now() + interval '1 day', now()))
   ON CONFLICT (courier_id) DO UPDATE
   SET location = EXCLUDED.location, recorded_at = EXCLUDED.recorded_at
   WHERE l.recorded_at < EXCLUDED.recorded_at;
   ```

   The first argument of `least` stands for what the phone said. A `CHECK` can't
   do this job, because a check that calls `now()` isn't stable over time.

4. We read 19 pages around Quiet Table and 600 around the center.

   ```sql
   CREATE INDEX lab_box_idx ON courier_positions (latitude, longitude);
   VACUUM ANALYZE courier_positions;

   EXPLAIN (ANALYZE, COSTS OFF)
   SELECT count(*) FROM courier_positions
   WHERE latitude BETWEEN 52.50 - 200 / 111195.0 AND 52.50 + 200 / 111195.0
     AND longitude BETWEEN 13.40 - 200 / (111195 * cosd(52.5))
                       AND 13.40 + 200 / (111195 * cosd(52.5));

   DROP INDEX lab_box_idx;
   ```

   The index is sorted by latitude first. The scan reads the whole band of the
   city between two latitudes and checks the longitude as it goes. Few couriers
   ride as far south as Quiet Table, so that band is nearly empty. The band
   through the center is the busiest there is.

5. Add the filter that an index understands, and keep the `HAVING`. The query
   rounds before it compares, so 150.4 meters counts as 150. Search a little
   wider and let `HAVING` decide. It read 29 pages and returned the same two
   couriers, 170 at 77 meters and 203 at 61. (The first PostGIS call of a
   session reads a few hundred more. Run it twice.)

   ```sql
   SELECT courier_id,
          min(round(ST_Distance(location, 'POINT(13.508962 52.422396)')))
            AS closest
   FROM lab_trail
   WHERE ST_DWithin(location, 'POINT(13.508962 52.422396)', 150.5)
   GROUP BY courier_id
   HAVING min(round(ST_Distance(location, 'POINT(13.508962 52.422396)')))
            <= 150;
   ```

6. Work in a transaction, and putting it back is a `ROLLBACK`. Restaurants 1215
   and 1394 lose their zone. `ST_Buffer` with a square end cap around a point
   makes a square of twice the radius.

   ```sql
   BEGIN;

   UPDATE delivery_zones
   SET area = ST_Difference(
     area::geometry,
     ST_Buffer(ST_Point(13.460, 52.440, 4326)::geography, 300,
               'endcap=square')::geometry)::geography
   WHERE name = 'South bank';

   SELECT r.id, r.name
   FROM restaurants AS r
   WHERE NOT EXISTS (
     SELECT FROM delivery_zones AS z
     WHERE ST_Covers(z.area,
                     ST_Point(r.longitude, r.latitude, 4326)::geography))
   ORDER BY r.id;

   ROLLBACK;
   ```

   In production you'd keep the outline as drawn and store closures in a table
   of their own, with the hours in which they apply.

7. On tables that nobody updates, the scan reads the whole table and the index a
   handful of pages:

   | Couriers | Pages, scan | Pages, index |
   | -------- | ----------- | ------------ |
   | 600      | 5           | 6            |
   | 6,000    | 50          | 7            |
   | 60,000   | 512         | 7            |

   ```sql
   SELECT setseed(0.42);
   CREATE TABLE lab_fleet AS
   SELECT n AS courier_id,
          ST_Point(13.25 + random() * 0.30,
                   52.41 + random() * 0.18, 4326)::geography AS location
   FROM generate_series(1, 6000) AS n;
   VACUUM ANALYZE lab_fleet;

   EXPLAIN (ANALYZE, COSTS OFF)
   SELECT courier_id FROM lab_fleet
   ORDER BY location <-> ST_Point(13.508962, 52.422396, 4326)::geography
   LIMIT 3;

   CREATE INDEX ON lab_fleet USING gist (location);
   -- the same EXPLAIN again, then
   DROP TABLE lab_fleet;
   ```

   For reading, the index pays from somewhere in the low thousands. The
   experiment leaves out the updates, and those are the reason to wait. At 6,000
   couriers a scan took about a millisecond, so an index would have to be worth
   100 non-HOT updates a second.

### Mini-project

In `cmd/assign-nearest/main.go`, put `time.Sleep(time.Second)` before the
`return` in `assign`. Two copies then need about ten seconds. Queue the jobs in
the order the customers ordered:

```sql
UPDATE orders SET courier_id = NULL WHERE id = 999963;

UPDATE courier_locations
SET recorded_at = recorded_at + (now() - timestamptz '2026-11-27 19:00+00');

INSERT INTO jobs (kind, payload)
SELECT 'assign_courier', jsonb_build_object('order_id', id)
FROM orders
WHERE status IN ('placed', 'preparing')
ORDER BY id;
```

The first check must return no rows, and so must the second:

```sql
SELECT courier_id, count(*)
FROM orders
WHERE status IN ('placed', 'preparing') AND courier_id IS NOT NULL
GROUP BY courier_id
HAVING count(*) > 1;

SELECT o.id
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
JOIN courier_locations AS l ON l.courier_id = o.courier_id
WHERE o.status IN ('placed', 'preparing')
  AND NOT EXISTS (
    SELECT FROM delivery_zones AS z
    WHERE ST_Covers(z.area, l.location)
      AND ST_Covers(z.area,
                    ST_Point(r.longitude, r.latitude, 4326)::geography));
```

The third lists the orders that still wait, each with its job:

```sql
SELECT o.id, j.attempts, j.last_error
FROM orders AS o
LEFT JOIN jobs AS j ON (j.payload ->> 'order_id')::bigint = o.id
WHERE o.status IN ('placed', 'preparing') AND o.courier_id IS NULL;
```

If an order has no job there, look in `jobs_dead`. The query under "Observe it"
reads both. Our runs left between one and four orders without a courier. Order
999992 was always among them. Its restaurant is in the far northwest corner, and
nobody was within five kilometers on either bank. So crossing the river doesn't
help it, and a wider radius would. The killed worker may hold up to four jobs.
They come back when the lease of 30 seconds ends. By then positions are getting
old, so move them to now once more if you're slow.

To allow the crossing, give `AssignNearest` the attempt number from the job, and
soften one condition:

```sql
AND (ST_Covers(p.area, l.location) OR $4 > 5)
```

The customer pays with time. The search still sorts by straight line, so on
attempt 6 it may well choose Gus, for whom 2.6 kilometers are 13.5.

## Chapter 16: Time-series

### Self-check

1. The space is still in the file. Vacuum marked it as free, so new rows in the
   same table can use it. No other table can, and neither can the operating
   system, except for pages at the very end of the file that happen to be empty.
   In a table that grows by time, the deleted rows were at the front.
2. It names ranges of pages that can't contain a match, and the query skips
   them. Everything in the other ranges is read and checked. That only helps if
   rows that are close in time are close on disk, which `pg_stats.correlation`
   shows with a value near 1 or -1.
3. The distance of an hour includes the step from the last position before it. A
   position at 10:58 may become that last position for 11 o'clock, so the hour
   that contains it and the one after it may both have changed.
4. A unique constraint is enforced by the index of each partition, and an index
   only knows its own rows. If the partition column is part of the key, two
   equal keys always land in the same partition, where one index can see them
   both.
5. The couriers notice nothing, because the default partition takes their
   positions. Marit notices that new kilometers stopped when the prepared weeks
   ran out, since hours without a week wait for one. The first good run has to
   make the weeks ahead and also the one that went by without a partition, and
   move the strays into both. The next rollup then finds their notes. A run that
   only looked ahead would leave the gap in the default partition, and those
   kilometers would never be counted.

### Exercises

1. `tableoid` is the internal number of the table, and `regclass` turns it into
   a name:

   ```sql
   SELECT tableoid::regclass AS partition, count(*)
   FROM courier_positions
   GROUP BY 1 ORDER BY 1;
   ```

   ```text
            partition          |  count
   ----------------------------+---------
    courier_positions_20261026 |  442863
    courier_positions_20261102 | 1070240
    courier_positions_20261109 | 1056765
    courier_positions_20261116 | 1060635
    courier_positions_20261123 |  751635
   ```

   Empty partitions don't appear, because no row names them.

2. The rollups have everything you need:

   ```sql
   SELECT (date_trunc('day', hour, 'Europe/Berlin')
             AT TIME ZONE 'Europe/Berlin')::date AS day,
          round((sum(meters) / 1000)::numeric, 1) AS km, sum(pings) AS pings
   FROM position_rollups
   WHERE courier_id = 4
     AND hour >= timestamptz '2026-11-23 00:00 Europe/Berlin'
   GROUP BY 1 ORDER BY 1;
   ```

   ```text
       day     | km  | pings
   ------------+-----+-------
    2026-11-23 | 5.3 |   325
    2026-11-24 | 3.0 |   180
    2026-11-25 | 0.8 |   175
    2026-11-26 | 7.6 |   345
    2026-11-27 | 3.9 |   160
   ```

   `date_trunc` with a third argument finds midnight in Berlin, and
   `AT TIME ZONE` turns that moment into what a clock there shows. Without the
   second step, a session in UTC would label each day with the date before it,
   because in winter a day in Berlin begins at 23:00 UTC. It can be put together
   from whole hours. A city whose offset has half an hour in it would need finer
   rollups.

3. The plain `CREATE TABLE … PARTITION OF` fails, because the default partition
   holds a row that belongs in the new week. Make the table first, move the row,
   and attach it, all in one transaction so that nobody sees the row missing:

   ```sql
   BEGIN;
   CREATE TABLE courier_positions_20261130
     (LIKE courier_positions INCLUDING ALL);
   LOCK TABLE courier_positions_default IN ACCESS EXCLUSIVE MODE;

   WITH strays AS (
     DELETE FROM courier_positions_default
     WHERE recorded_at >= '2026-11-30 00:00+00'
       AND recorded_at <  '2026-12-07 00:00+00'
     RETURNING courier_id, recorded_at, latitude, longitude
   )
   INSERT INTO courier_positions_20261130
     (courier_id, recorded_at, latitude, longitude)
   SELECT courier_id, recorded_at, latitude, longitude FROM strays;

   ALTER TABLE courier_positions ATTACH PARTITION courier_positions_20261130
     FOR VALUES FROM ('2026-11-30 00:00+00') TO ('2026-12-07 00:00+00');
   COMMIT;
   ```

   The lock keeps a phone from adding another stray between the move and the
   `ATTACH`, which would fail because of it. `ATTACH` takes the same lock
   anyway, only later.

   The second row is from a phone with a broken clock. Don't make a partition
   for 2037. Delete the row, and its notes in `position_changes`, or they will
   wait for ten years. Then reject such rows at the gateway, where you can still
   tell the phone.

4. The planner compares conditions on `recorded_at` itself with the bounds. Here
   the column is inside a function, so no partition can be ruled out. Say the
   same thing about the bare column:

   ```sql
   SELECT count(DISTINCT courier_id) FROM courier_positions
   WHERE recorded_at >= '2026-11-26 00:00+00'
     AND recorded_at <  '2026-11-27 00:00+00';
   ```

   Both return the same number. The first touched about 32,300 pages and the
   second 2,810, all of them in the week of 23 November. It's the rule from
   chapter 4 about leaving the column alone, with a whole partition at stake
   instead of an index.

5. There are two notes, for 22:00 and for 23:00, because 22:58 plus five minutes
   is in the next hour. Only one hour is written. Emil has no positions at
   23:00, and the rollup doesn't store an hour with nothing in it.

6. Make the change:

   ```sql
   ALTER TABLE position_changes ADD UNIQUE (courier_id, hour);

   CREATE OR REPLACE FUNCTION note_position_changes() RETURNS trigger
   LANGUAGE plpgsql SECURITY DEFINER
   SET search_path = delivery, pg_temp SET timezone = 'UTC' AS $$
   BEGIN
     INSERT INTO position_changes (courier_id, hour)
     SELECT DISTINCT courier_id, date_trunc('hour', recorded_at) FROM new_rows
     ON CONFLICT DO NOTHING;
     RETURN NULL;
   END;
   $$;
   ```

   Then, in two sessions:

   ```sql
   -- either session
   INSERT INTO courier_positions
   VALUES (4, '2026-11-28 10:00+00', 52.5, 13.4);

   -- session A
   BEGIN;
   INSERT INTO courier_positions
   VALUES (4, '2026-11-28 10:01+00', 52.5, 13.4);

   -- session B
   SELECT roll_up_positions();

   -- session A
   COMMIT;

   -- session B
   SELECT roll_up_positions();
   ```

   The last call returns 0, and the rollup says one position where the table has
   two. A found a note and added none. B took the note before A had committed,
   so it couldn't see A's position.

   To make the constraint safe, A has to touch the note, so that B has to wait
   for A: `ON CONFLICT (courier_id, hour) DO UPDATE SET hour = EXCLUDED.hour`.
   The update locks the row. Now B's `DELETE` waits until A commits. That isn't
   enough yet, because the rest of B's statement still reads the positions with
   the snapshot it started with. B has to delete the notes in one statement and
   compute the hours in the next. By then you've made every phone wait for the
   rollup and the rollup for every phone, which is a high price for a tidy
   table. We kept the duplicates.

   Delete the two positions, and load `timeseries/schema.sql` to get the old
   trigger and table back.

7. The hours of a Berlin day are whole hours in UTC, so this is a sum:

   ```sql
   CREATE TABLE position_days (
     courier_id bigint NOT NULL REFERENCES couriers (id),
     day        date NOT NULL,
     pings      integer NOT NULL,
     meters     double precision NOT NULL,
     hours      smallint NOT NULL,
     PRIMARY KEY (courier_id, day)
   );

   INSERT INTO position_days (courier_id, day, pings, meters, hours)
   SELECT courier_id,
          date_trunc('day', hour, 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin',
          sum(pings), sum(meters), count(*)
   FROM position_rollups
   GROUP BY 1, 2;
   ```

   For four weeks that's 15,846 rows and 1.5 MB, against 97,041 rows and 12 MB.
   Our verdict is no. A year of hours for all couriers is about 1.3 million
   rows, and Marit's question for one courier reads a few thousand of them
   through the primary key. The second table would save little, and it would
   have to be corrected every time late data corrects an hour. If a dashboard
   sums up everybody's year all day long, the verdict changes.

### Mini-project

The function for the hours never needs to know whether the week still exists:

```sql
CREATE FUNCTION courier_day(courier bigint, d date)
RETURNS TABLE (hour timestamptz, pings integer, km numeric)
LANGUAGE sql STABLE AS $$
  SELECT hour, pings, round((meters / 1000)::numeric, 1)
  FROM position_rollups
  WHERE courier_id = courier
    AND hour >= d::timestamp AT TIME ZONE 'Europe/Berlin'
    AND hour <  (d + 1)::timestamp AT TIME ZONE 'Europe/Berlin'
  ORDER BY hour
$$;

SELECT * FROM courier_day(4, '2026-11-26');
```

```text
          hour          | pings | km
------------------------+-------+-----
 2026-11-26 10:00:00+00 |    20 | 0.5
 2026-11-26 11:00:00+00 |    60 | 1.5
 2026-11-26 12:00:00+00 |    60 | 1.5
 2026-11-26 13:00:00+00 |    49 | 1.2
 2026-11-26 16:00:00+00 |    13 | 0.2
 2026-11-26 17:00:00+00 |    60 | 1.2
 2026-11-26 18:00:00+00 |    60 | 1.2
 2026-11-26 19:00:00+00 |    23 | 0.4
```

For the route, first find out whether the day still has its positions. Ask the
catalog and not the data, or "no work that day" and "too long ago" look the
same:

```sql
CREATE FUNCTION has_route(d date) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(min(from_at) <= d::timestamp AT TIME ZONE 'Europe/Berlin',
                  false)
  FROM position_partitions
$$;

CREATE FUNCTION courier_route(courier bigint, d date)
RETURNS SETOF courier_positions
LANGUAGE sql STABLE AS $$
  SELECT * FROM courier_positions
  WHERE has_route(d)
    AND courier_id = courier
    AND recorded_at >= d::timestamp AT TIME ZONE 'Europe/Berlin'
    AND recorded_at <  (d + 1)::timestamp AT TIME ZONE 'Europe/Berlin'
  ORDER BY recorded_at
$$;
```

Weeks are dropped from the oldest on, so a day has its route if it begins after
the oldest week does. Without that check, a position that came weeks too late
would turn up as a route of one point, because it sits in the default partition
until the next upkeep. And convert the day to two moments, as here. Cast the
column to a date instead, and the planner can't prune.

Then check three things:

- Save the result of `courier_day` for 31 October in a temporary table, run
  `SELECT forget_position_weeks('2026-11-30 03:00+00')`, and compare with
  `EXCEPT` in both directions. No row may come back, and `has_route` turns
  false.
- `EXPLAIN` of the query inside `courier_route`, with the two moments written
  out, shows one partition, or only the default one once the week is gone. A
  Monday shows two, because in UTC it begins on Sunday evening.
- Insert a position for Emil on 5 November and one on 31 October, and roll up.
  The first changes its hour and shows up in both functions. The second goes to
  the default partition, where `courier_route` doesn't look, and the hour in the
  rollup stays as it was.

## Chapter 17: Analytics

### Self-check

1. With idle cores, each worker takes a share of the rows and the report ends
   sooner, although the total work is slightly larger. On a busy server there is
   nobody to give the shares to. The workers compete with checkout and with each
   other, and in our run on one core the report took longer with them than
   without.
2. The 30 seconds count from the moment the log arrived at the replica, and not
   from the start of the query. Another report had already held up the replay
   for 26 seconds. The next one in the way gets what is left of the grace
   period.
3. It's never wrong. The refund event makes the consumer compute the whole day
   from `orders` and `payments`, where the charge has been all along. When the
   charge's own event comes, the computation gives the same row, and nothing is
   written.
4. The check reads the payments, so it doesn't care whether anyone published an
   event. But it reads all orders of the period to find one wrong day, which is
   too much to do every few seconds. The consumer keeps the table current and
   cheap, and the check tells you when the consumer was lied to.
5. Into the processor. The pages were in memory in both cases. Postgres handles
   the rows one at a time and wrote its sort to temporary files. DuckDB receives
   them in batches, and builds the 65 groups in a hash table.

### Exercises

1. Group by the weekday's name, and by its number so that you could sort by it:

   ```sql
   SELECT to_char(day, 'Dy') AS weekday, sum(orders) AS orders, sum(net) AS net
   FROM daily_sales
   WHERE restaurant_id = 1644 AND day > date '2026-11-27' - 91
   GROUP BY weekday, extract(isodow FROM day)
   ORDER BY net DESC;
   ```

   Wednesday wins with 718.00 from 18 orders, and Friday follows with 439.50. If
   you used `net`, your numbers include the refunds from this chapter. With so
   few orders, one large family can move a weekday, so Selma shouldn't change
   her opening hours yet.

2. Start the slow report on the replica, and change the table on the primary:

   ```sql
   -- replica, with hot_standby_feedback on
   SELECT sum(total), pg_sleep(60) FROM orders;
   ```

   ```sql
   -- primary
   ALTER TABLE orders ADD COLUMN gift_note text;
   ```

   After 30 seconds the report ends with "User was holding a relation lock for
   too long", and `confl_lock` in `pg_stat_database_conflicts` goes up by one.
   The `ALTER TABLE` took an `ACCESS EXCLUSIVE` lock. The primary had no way of
   knowing about the report, so it didn't wait. The replica had to take the same
   lock, and the report was holding a weaker one on the same table. Feedback is
   only about old row versions, so it can't help.

   Run migrations when no long report is running, or raise
   `max_standby_streaming_delay` on a replica that serves nothing but reports.
   Drop the column again afterwards.

3. The query averages the averages. A day with one order counts as much as a day
   with three. Divide once, at the end:

   ```sql
   SELECT round(sum(gross) / sum(orders), 2)
   FROM daily_sales
   WHERE restaurant_id = 1644 AND day >= '2026-11-01';
   ```

   The answer is 40.00. The mistake was only 71 cents here, which is why it
   survives in so many dashboards.

4. The month comes from the payment this time:

   ```sql
   SELECT date_trunc('month', p.created_at AT TIME ZONE 'UTC')::date AS month,
          sum(p.amount) AS refunded_in,
          sum(p.amount) FILTER (
            WHERE date_trunc('month', o.placed_at AT TIME ZONE 'UTC')
                < date_trunc('month', p.created_at AT TIME ZONE 'UTC')
          ) AS for_older_orders
   FROM payments AS p
   JOIN orders AS o ON o.id = p.order_id
   WHERE p.kind = 'refund' AND p.status = 'succeeded'
   GROUP BY month
   ORDER BY month DESC
   LIMIT 2;
   ```

   ```text
      month    | refunded_in | for_older_orders
   ------------+-------------+------------------
    2026-11-01 |   181590.75 |            70.50
    2026-10-01 |   205035.25 |            76.75
   ```

   After a refresh, `monthly_sales` has 181,520.25 for November. The difference
   is the 70.50 that was paid back in November for orders from earlier months.
   For Leyla: "Your report asks how good November's orders were, and Nadia's
   asks what left the bank in November." Without the two refunds for October
   orders that you made in this chapter, your numbers are 22.00 lower.

5. The statement never looks at `$1`. Remember each event in the same statement
   that adds it:

   ```sql
   CREATE TABLE sales_seen (event_id bigint PRIMARY KEY);

   PREPARE add_once (bigint, date, numeric) AS
   WITH fresh AS (
     INSERT INTO sales_seen (event_id) VALUES ($1)
     ON CONFLICT DO NOTHING
     RETURNING event_id
   )
   INSERT INTO sales_added AS s (day, gross)
   SELECT $2, $3 FROM fresh
   ON CONFLICT (day) DO UPDATE SET gross = s.gross + EXCLUDED.gross;

   EXECUTE add_once (1, '2026-11-27', 34.50);
   EXECUTE add_once (1, '2026-11-27', 34.50);
   EXECUTE add_once (2, '2026-11-27', 10.00);
   ```

   The second call answers `INSERT 0 0`, and the day stands at 44.50. If the
   other company can publish one payment as two events, its id has to be the
   payment's and not the event's. The price of adding is that `sales_seen` has
   to remember as far back as anyone might replay, and that a missing event
   can't be repaired from the source, because you don't have it.

6. The file holds the closed months, and the view that you already know how to
   write does the rest:

   ```sql
   SET duckdb.max_memory = '512MB';

   COPY (
     SELECT restaurant_id, day, orders, gross, refunds
     FROM daily_sales
     WHERE day < '2026-11-01'
   ) TO '/tmp/closed.parquet';

   CREATE FOREIGN TABLE closed_sales ()
     SERVER duckdb OPTIONS (location '/tmp/closed.parquet');

   SELECT date_trunc('month', s.day::timestamp)::date AS month,
          sum(s.orders) AS orders, sum(s.gross) AS gross
   FROM (
     SELECT day, orders, gross FROM closed_sales
     UNION ALL
     SELECT day, orders, gross FROM daily_sales WHERE day >= '2026-11-01'
   ) AS s
   GROUP BY month
   ORDER BY month DESC
   LIMIT 3;
   ```

   DuckDB runs the whole query, because one part of it is a file. When an
   October order is refunded, `daily_sales` changes and the file doesn't. Either
   write one file per month and replace October's when `check.sql`-style
   comparison finds a difference, or put corrections into a small table and add
   it as a third branch. Pick the first until rewriting a month hurts.

### Mini-project

The empty days come from `generate_series`, and the window counts rows, which is
right because there's now exactly one for each day:

```sql
WITH d AS MATERIALIZED (
  SELECT day, orders, net FROM daily_sales
  WHERE restaurant_id = 1644 AND day BETWEEN '2026-10-29' AND '2026-11-27'
)
SELECT days.day::date AS day, coalesce(d.orders, 0) AS orders,
       coalesce(d.net, 0) AS net,
       sum(coalesce(d.net, 0)) OVER (
         ORDER BY days.day ROWS 6 PRECEDING
       ) AS week
FROM generate_series(timestamp '2026-10-29', '2026-11-27', '1 day') AS days(day)
LEFT JOIN d ON d.day = days.day::date
ORDER BY days.day DESC;
```

The oldest six days have an incomplete week. Read 36 days and show 30, if that
bothers you. The read of `daily_sales` took seven pages here. `MATERIALIZED`
makes sure that it happens once. When you join the table directly, the planner
may look up each of the 30 days by itself, and that's about a hundred pages.

For the script, every payment is one call to `pg.InTx` that inserts into
`payments` and calls `bus.Publish`. A refund is only the insert, because the
chapter's trigger publishes it. Setting the offset to zero is the `UPDATE` from
the chapter. It waits while a batch is running, because the consumer holds the
row, and that's what makes it safe to do at any moment.

If `check.sql` returns a row after two seconds, look for a payment without an
event first. The consumer can only miss what nobody told it. For the age of the
numbers, use the lag query from "Observe it". With the consumer stopped and
nothing new in the log, it says zero, and it's right: the dashboard is current
until the next payment.

## Chapter 18: Audit log and change capture

### Self-check

1. It reads the write-ahead log, and the log describes rows. The name of the
   person was in a session or a token on the application's side and was never
   sent to the database. If the application writes it down in the transaction,
   as a column, an audit entry, or a logical message, the tool can see it like
   any other data.
2. It goes wrong as soon as two requests share a pooled connection. The second
   one inherits the first one's name if it doesn't set its own. The log then
   looks perfect: every entry has an actor, and some of them are innocent. Tests
   miss it when each of them opens a fresh connection.
3. Every change writes an entry. No entry after that time means no change after
   that time, so the row still looks the way it did then. This holds only for
   changes that met the trigger.
4. A slot holds back the log of the whole server, whatever its reader is
   interested in. Orders and courier positions were written all week, and the
   slot kept all of it because nobody told Postgres that the reader was done.
5. Which role signed in. Where the server asks for a password, Postgres has
   checked that itself. `actor` is a text that the application supplied, so it's
   as trustworthy as the application, and as whoever can run SQL through it.

### Exercises

1. The request id is a random text, so look for the newest entry first and then
   search by its id:

   ```sh
   go run ./cmd/set-price -actor staff:you 32872 12.40
   go run ./cmd/set-price -actor staff:you 32872 12.40
   ```

   ```sql
   SELECT changed_at, request_id, new_values
   FROM audit_log
   WHERE actor = 'staff:you'
   ORDER BY changed_at;
   ```

   There's one entry. The second command did run an `UPDATE`, and Postgres did
   write a new version of the row. The trigger then compared the two with
   `OLD IS NOT DISTINCT FROM NEW`, found them equal, and returned.

2. The numbers are in `jsonb`, so take them out as text and cast them:

   ```sql
   SELECT to_char(changed_at, 'HH24:MI') AS at, actor, row_id,
          old_row ->> 'price' AS was, new_values ->> 'price' AS became
   FROM audit_log
   WHERE table_name = 'menu_items' AND op = 'UPDATE'
     AND (new_values ->> 'price')::numeric < (old_row ->> 'price')::numeric / 2
   ORDER BY changed_at;
   ```

   It finds 12.00 to 1.20. An entry that didn't touch the price has no `price`
   in `new_values`, so the comparison is unknown and the row is left out. As an
   alert this would have reached Ines a minute after noon.

3. The error is a null in `row_id`:

   ```text
   ERROR:  null value in column "row_id" of relation "audit_log_2026_12"
           violates not-null constraint
   ```

   `order_items` has no `id`. Its key is `(order_id, line_no)`. The trigger
   failed, so the insert of the order line failed with it, and so did the order.
   Remove the trigger first, because people are hungry. Then let every table say
   what its key is. `row_id` becomes text, and the first argument of the trigger
   names the key columns:

   ```sql
   ALTER TABLE audit_log ALTER row_id TYPE text;
   ```

   ```sql
   -- in audit_row()
   hidden text[] := coalesce(TG_ARGV[1:], '{}');
   ...
   (SELECT string_agg(coalesce(after, before) ->> k.name, ',' ORDER BY k.n)
    FROM string_to_table(TG_ARGV[0], ',') WITH ORDINALITY AS k (name, n)),
   ```

   ```sql
   CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON order_items
     FOR EACH ROW EXECUTE FUNCTION audit_row('order_id,line_no');
   ```

   The other triggers need their key as the first argument too, such as
   `audit_row('id', 'email', 'full_name')`, and `row_as_of` has to compare with
   a text. Change all of it in one transaction. The type change rewrites the log
   under an exclusive lock, so do it while the log is small. And ask Kofi
   whether order lines belong in an audit log at all.

4. Take the first entry after that moment for each dish. Its old row is the
   answer, and a null old row means that the dish didn't exist yet. Every dish
   without such an entry comes from the table. With the moment in the variable
   `t`:

   ```sql
   WITH later AS (
     SELECT DISTINCT ON (row_id) row_id, old_row
     FROM audit_log
     WHERE table_name = 'menu_items' AND changed_at > :'t'
     ORDER BY row_id, changed_at, id
   ), menu AS (
     SELECT old_row AS doc FROM later WHERE old_row IS NOT NULL
     UNION ALL
     SELECT to_jsonb(m) FROM menu_items AS m
     WHERE NOT EXISTS (SELECT FROM later WHERE later.row_id = m.id)
   )
   SELECT r.id, r.name, r.price
   FROM menu
   CROSS JOIN LATERAL jsonb_populate_record(NULL::menu_items, doc) AS r
   WHERE r.restaurant_id = 1644
   ORDER BY r.id;
   ```

   Filter by restaurant at the end and not in `later`. A dish may have moved to
   another restaurant since, and then its later entries are about the wrong one.

5. A test that finds nothing proves little unless you also show that it can find
   something. So there's a second slot, which sends everything:

   ```sql
   SELECT slot_name
   FROM pg_create_logical_replication_slot('leak_test', 'pgoutput');
   SELECT slot_name
   FROM pg_create_logical_replication_slot('control', 'test_decoding');

   UPDATE users SET email = 'needle@example.com' WHERE id = 4711;

   SELECT count(*) AS messages,
          count(*) FILTER (WHERE position('needle' IN data) > 0) AS with_address
   FROM pg_logical_slot_peek_binary_changes('leak_test', NULL, NULL,
     'proto_version', '1', 'publication_names', 'delivery_changes');

   SELECT count(*) FILTER (WHERE data LIKE '%needle%') AS control
   FROM pg_logical_slot_peek_changes('control', NULL, NULL);

   SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots
   WHERE slot_name IN ('leak_test', 'control');
   ```

   `with_address` is 0 and `control` is 1. The audit entry for the change went
   through the publication as well, and it's clean because the trigger left the
   address out.

6. Postgres refuses to create the partition, because the default one holds a row
   that would belong in it. Build the month as a table of its own, move the row
   there, and attach it, all under one lock:

   ```sql
   BEGIN;
   LOCK TABLE audit_log IN ACCESS EXCLUSIVE MODE;
   CREATE TABLE audit_log_2027_05
     (LIKE audit_log INCLUDING ALL EXCLUDING IDENTITY);
   ALTER TABLE audit_log_2027_05 OWNER TO audit_owner;
   INSERT INTO audit_log_2027_05
     SELECT * FROM audit_log_default
     WHERE changed_at >= '2027-05-01+00' AND changed_at < '2027-06-01+00';
   DELETE FROM audit_log_default
   WHERE changed_at >= '2027-05-01+00' AND changed_at < '2027-06-01+00';
   ALTER TABLE audit_log ATTACH PARTITION audit_log_2027_05
     FOR VALUES FROM ('2027-05-01+00') TO ('2027-06-01+00');
   COMMIT;
   ```

   A price change that arrives in between waits for the lock and then succeeds.
   Without the lock, a new entry could land in the default partition after the
   `DELETE`, and attaching the month would fail again.

   It's tempting to park the row in a temporary table and insert it into
   `audit_log` again. That sends it to every feed a second time. The archive of
   exercise 8 has that key already, so its subscription would stop there, and
   its slot would start to fill your disk. A table that isn't part of the log
   yet is in no publication.

7. Set the timeout to a few seconds in a lab, wait, and run `CHECKPOINT`,
   because slots are only given up there:

   ```text
    slot_name | wal_status | invalidation_reason
   -----------+------------+---------------------
    trial     | lost       | idle_timeout
   ```

   To bring the reader back:

   1. Drop the dead slot.
   2. Create a new one with the same plugin.
   3. Only then copy the tables, in one `REPEATABLE READ` transaction.
   4. Start the reader, and let it apply changes by primary key.

   The order of steps 2 and 3 is the whole answer. A change that commits before
   the slot exists is in the copy. A change that commits after it is in the
   slot. One that commits between the two is in both, and applying it a second
   time does no harm if the reader writes the row by its key. Turn the steps
   around, and a change in the gap is in neither. What the copy can't show you
   is a row that was deleted while the slot was dead, so replace the reader's
   table and don't merge into it.

8. The publication sends inserts only. That's what makes it an archive and not a
   mirror:

   ```sql
   CREATE PUBLICATION audit_copy FOR TABLE audit_log
     WITH (publish = 'insert', publish_via_partition_root = true);
   SELECT slot_name
   FROM pg_create_logical_replication_slot('audit_copy', 'pgoutput');
   CREATE DATABASE archive;
   ```

   In the new database (`\c archive`), the table needs the same columns, and
   neither the identity nor the partitions:

   ```sql
   CREATE SCHEMA delivery;
   CREATE TABLE delivery.audit_log (
     id bigint, changed_at timestamptz, actor text, request_id text,
     db_user text, op text, table_name text, row_id bigint,
     old_row jsonb, new_values jsonb,
     PRIMARY KEY (changed_at, id)
   );
   CREATE SUBSCRIPTION audit_copy
     CONNECTION 'dbname=delivery user=delivery'
     PUBLICATION audit_copy WITH (create_slot = false);
   ```

   We made the slot by hand because both databases are on one server, where a
   subscription that creates its own slot would wait for itself. Now
   `DELETE FROM audit_log` in `delivery`, and count in `archive`: nothing is
   missing. To see the mirror, run
   `ALTER PUBLICATION audit_copy SET (publish = 'insert, delete')`, change a
   price, and delete the log again. This time the new entry disappears from the
   copy too. In real life the second database runs on another server, with
   another administrator. Clean up with `DROP SUBSCRIPTION` in `archive`, which
   takes the slot along, and then drop the database and the publication.

### Mini-project

Setting a price is `audit.InTx` around one `UPDATE`, as in
[`set-price`](./code/cmd/set-price/main.go). The job that loads a price list
gets the uploader's name in its payload, and its handler calls `audit.WithActor`
with that name.

The endpoint for the history needs entries that its role may not read. Give it a
function that returns only what a restaurant should see, owned by `audit_owner`:

```sql
CREATE FUNCTION price_changes(dish bigint)
RETURNS TABLE (at timestamptz, actor text, was numeric, became numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
  SELECT changed_at, actor,
         (old_row ->> 'price')::numeric, (new_values ->> 'price')::numeric
  FROM audit_log
  WHERE table_name = 'menu_items' AND row_id = dish AND new_values ? 'price'
  ORDER BY changed_at DESC, id DESC
  LIMIT 20;
$$;
ALTER FUNCTION price_changes(bigint) OWNER TO audit_owner;
REVOKE ALL ON FUNCTION price_changes(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION price_changes(bigint) TO menu_service;
```

It doesn't check whether the dish belongs to the person who asks. The endpoint
has to do that, until chapter 19 lets the database do it.

The undo compares before it writes. `$2` is the price that the user wants to
undo, and `$3` the one to go back to:

```sql
UPDATE menu_items SET price = $3 WHERE id = $1 AND price = $2;
```

No row updated means that somebody was faster. Tell the user, and don't retry.

This finds every place where the chain of prices is broken. It should return 0:

```sql
SELECT count(*) AS broken
FROM (
  SELECT a.op, a.old_row, a.new_values,
         coalesce(lead(a.old_row) OVER w, to_jsonb(m)) AS next
  FROM audit_log AS a
  LEFT JOIN menu_items AS m ON m.id = a.row_id
  WHERE a.table_name = 'menu_items'
  WINDOW w AS (PARTITION BY a.row_id ORDER BY a.changed_at, a.id)
) AS x
WHERE op <> 'DELETE'
  AND next -> 'price' IS DISTINCT FROM
      (coalesce(old_row, '{}') || new_values) -> 'price';
```

If it returns something else, a write got past the trigger. Sign in as a
superuser, set `session_replication_role` to `replica`, disable the trigger, and
change a price to see the query catch it.

For the stretch goal, collect the lines of the file up to each `"C"` and use the
`lsn` of that line as the key of the whole transaction. A transaction that
arrived twice has the same key both times. The `lsn` of a single line is no key,
because a transaction may begin at the very position where the last one ended.

## Chapter 19: Auth and multi-tenancy

### Self-check

1. The application connects as a superuser, as a role with `BYPASSRLS`, or as
   the owner of a table without `FORCE`. A fourth is a view or a
   `SECURITY DEFINER` function between the application and the table, because
   the policies are then checked for its owner. Ask
   `row_security_active('delivery.orders')` from the application's own
   connection, and you'll know which half to search.
2. The setting stays on the connection. When you click alone, the pool has no
   reason to give you a second connection, so the query runs where the tenant
   was just set. With several requests at once, setting and query land on
   different connections, and the query finds whatever the last visitor left.
3. The hash protects against guessing. People choose passwords, so a thief can
   try the likely ones, and each try has to be expensive. A token with 128
   random bits has no likely values, and trying them all is hopeless even with a
   fast hash.
4. The subquery reads `orders` as the user who runs the query, so the policy on
   `orders` filters it. It's correct for as long as that policy is. Disable row
   security on `orders`, or add a policy there that lets more rows through, and
   the items open up with it.
5. It gives the planner a way in, most of all on tables whose policy has to ask
   another table. It also says what the query is for. And if the policy is
   missing one day, because of a new table or a role that bypasses it, the
   filter is what still stands.

### Exercises

1. Both fail with `permission denied`. That's a missing `GRANT`, which is
   checked before any policy. `\dp users` shows no entry for `app`, and
   `has_table_privilege` says the same in a query:

   ```sql
   SELECT has_table_privilege('app', 'users', 'SELECT') AS users,
          has_table_privilege('app', 'credentials', 'SELECT') AS credentials;
   ```

   Neither table has a policy at all, so `\d` won't help you here.

2. Rank the sessions of the restaurant, and keep the first:

   ```sql
   WITH ranked AS (
     SELECT s.token_hash,
            row_number() OVER (ORDER BY s.last_used_at DESC) AS position
     FROM sessions AS s
     JOIN credentials AS c ON c.id = s.credential_id
     WHERE c.restaurant_id = 1644
   )
   DELETE FROM sessions AS s
   USING ranked
   WHERE ranked.token_hash = s.token_hash AND ranked.position > 1;
   ```

   Look at the clock before you run it. If the nephew was the last to open the
   app, you've just kept him and signed Selma out. Deleting all of them and
   changing the password is less clever and more useful.

3. The hook runs for every borrowed connection, right before it's used, so what
   the last request left there is overwritten:

   ```go
   func setTenant(ctx context.Context, conn *pgx.Conn) (bool, error) {
   	tenant, ok := ctx.Value(tenantKey{}).(int64)
   	if !ok {
   		return true, nil
   	}
   	_, err := conn.Exec(ctx,
   		"SELECT set_config('app.restaurant_id', $1::bigint::text, false)",
   		tenant)
   	return err == nil, err
   }
   ```

   In our run it gave no wrong answer in 800. But look at the `!ok` branch. A
   request without a tenant gets a connection that still has somebody's, and a
   query that should have failed returns 301 orders. You can repair that by
   returning an error there. What you can't repair is PgBouncer in transaction
   mode. The hook sets the tenant on one server connection, and the query may
   run on another. The leak is back, and this time it's in the part of the
   system that nobody tests on a laptop.

4. As `app`, `SELECT count(*) FROM restaurant_revenue` returns 2,000. The view
   belongs to `delivery`, so nobody's policy applies. One statement repairs it,
   and then Selma sees one row, her own 13,225.00:

   ```sql
   ALTER VIEW restaurant_revenue SET (security_invoker = true);
   ```

   A materialized view has no such option, and it doesn't accept row security
   either. Take the grant away from it, and give `app` a view that filters:

   ```sql
   CREATE MATERIALIZED VIEW revenue_by_restaurant AS
   SELECT restaurant_id, sum(total) AS revenue
   FROM orders GROUP BY restaurant_id;

   CREATE VIEW my_revenue WITH (security_barrier) AS
   SELECT restaurant_id, revenue FROM revenue_by_restaurant
   WHERE restaurant_id = current_setting('app.restaurant_id')::bigint;
   GRANT SELECT ON my_revenue TO app;
   ```

   This time the view must keep its owner's rights, or `app` couldn't read what
   is under it. `security_barrier` makes sure that the filter runs before any
   function that the caller brings along, unless that function is leakproof.
   Finance reads the materialized view itself, with a role of its own.

5. `app` can't write to `credentials`, so it needs one more function:

   ```sql
   CREATE FUNCTION replace_hash(credential bigint, old_hash text, new_hash text)
   RETURNS void
   LANGUAGE sql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
     UPDATE credentials SET password_hash = new_hash
     WHERE id = credential AND password_hash = old_hash;
   $$;
   ALTER FUNCTION replace_hash OWNER TO owner_app;
   REVOKE EXECUTE ON FUNCTION replace_hash FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION replace_hash TO app;
   ```

   The old hash is in the condition for the case that Selma changes her password
   in another window at the same moment. Without it, the login could put the old
   one back.

   In Go, set `passes` to 3, and compare the front of the stored string with
   what you'd write today. The only moment at which you have the password is
   right after it was verified:

   ```go
   func outdated(stored string) bool {
   	today := fmt.Sprintf(format, argon2.Version, memory, passes, lanes, "")
   	return !strings.HasPrefix(stored, today)
   }
   ```

   ```go
   if outdated(hash) {
   	_, err := pool.Exec(ctx, "SELECT replace_hash($1, $2, $3)",
   		id, hash, HashPassword(password))
   	if err != nil {
   		return "", fmt.Errorf("replace password hash: %w", err)
   	}
   }
   ```

   One thing gets worse for a while. The hash for unknown emails now takes three
   passes, and an account that hasn't signed in since still takes two. A patient
   stranger can tell those apart. If that matters to you, end the transition at
   some point, and ask whoever is left for a new password.

6. The same tables, another role, another question:

   ```sql
   CREATE ROLE customer_app LOGIN PASSWORD 'customer_app';
   ALTER ROLE customer_app SET search_path = delivery;
   GRANT USAGE ON SCHEMA delivery TO customer_app;
   GRANT SELECT ON orders, order_items TO customer_app;

   CREATE POLICY own_orders ON orders TO customer_app
     USING (user_id = current_setting('app.user_id')::bigint);
   CREATE POLICY own_orders ON order_items TO customer_app
     USING (EXISTS (SELECT FROM orders AS o WHERE o.id = order_items.order_id));

   CREATE INDEX IF NOT EXISTS orders_user_placed_idx
     ON orders (user_id, placed_at DESC);
   ```

   Without `TO customer_app` the policy is for everyone, and several policies on
   a table are combined with OR. If you're lucky, Selma's screen breaks, because
   `app.user_id` isn't set. If somebody has written
   `current_setting('app.user_id', true)` to be on the safe side, it goes on
   working. Then any transaction that also has a user id set shows her that
   customer's orders as well. We tried it with user 1, and Quiet Table 1644 saw
   3,423 orders from 1,396 restaurants.

7. The function finds the restaurant, and the policy calls it in a subquery:

   ```sql
   CREATE FUNCTION session_restaurant() RETURNS bigint
   LANGUAGE sql STABLE SECURITY DEFINER
   SET search_path = delivery, pg_temp AS $$
     SELECT c.restaurant_id
     FROM sessions AS s
     JOIN credentials AS c ON c.id = s.credential_id
     WHERE s.token_hash = decode(current_setting('app.session'), 'hex')
       AND s.expires_at > now()
       AND s.last_used_at > now() - interval '30 minutes'
   $$;
   ALTER FUNCTION session_restaurant OWNER TO owner_app;
   REVOKE EXECUTE ON FUNCTION session_restaurant FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION session_restaurant TO app;

   ALTER POLICY own_restaurant ON orders
     USING (restaurant_id = (SELECT session_restaurant()));
   ```

   Set `app.session` to `encode(hash, 'hex')` at the start of the transaction,
   and keep calling `use_session` there. The new function is `STABLE`, so it
   can't write, and something still has to move `last_used_at` forward. Don't
   leave out the 30 minutes in the function either, or the policy goes on
   accepting a tablet that `use_session` has already turned away.

   An invented `app.restaurant_id` changes nothing now, because nobody reads it,
   and an invented hash finds no session and shows no rows. The plan has an
   `InitPlan` with `loops=1`. That is Postgres's name for a subquery that runs
   once, before the rest, so you pay for one lookup per statement. (Change the
   policy on `menu_items` in the same way, or that one still believes the
   number.)

   The attacker has lost the easy way, and not every way. `app` may call
   `find_credential`, which hands out the number of Selma's credential, and
   `open_session`, which opens a session for it. To close that too, let the
   login run as a role of its own, and take `find_credential` and `open_session`
   away from `app`. Then the code that handles orders can't create a session at
   all.

8. A foreign key over both columns makes the copy trustworthy:

   ```sql
   ALTER TABLE orders
     ADD CONSTRAINT orders_id_restaurant_key UNIQUE (id, restaurant_id);
   ALTER TABLE reviews ADD COLUMN restaurant_id bigint;
   UPDATE reviews AS r SET restaurant_id = o.restaurant_id
   FROM orders AS o WHERE o.id = r.order_id;
   ALTER TABLE reviews ALTER COLUMN restaurant_id SET NOT NULL;
   ALTER TABLE reviews ADD CONSTRAINT reviews_order_restaurant_fkey
     FOREIGN KEY (order_id, restaurant_id)
     REFERENCES orders (id, restaurant_id);
   CREATE INDEX reviews_restaurant_idx ON reviews (restaurant_id);
   ALTER POLICY own_restaurant ON reviews
     USING (restaurant_id = current_setting('app.restaurant_id')::bigint);
   ```

   A review that names another restaurant than its order is refused by the
   foreign key. The query read 2,425 pages before and 60 after. The price is a
   second unique index on a million orders, and one more column that every
   insert into `reviews` has to fill in. On a running platform, take the slow
   steps from chapter 3 and not this block.

### Mini-project

Load `writing/schema.sql` from chapter 3 as well, and give each of the two
restaurants a reservation, or the test has nothing to see:

```sql
INSERT INTO reservations (restaurant_id, table_no, user_id, party_size, during)
VALUES (1644, 1, 1, 2, '[2026-11-28 18:00+00, 2026-11-28 20:00+00)'),
       (1659, 1, 2, 4, '[2026-11-28 18:00+00, 2026-11-28 20:00+00)');
```

`reservations` already has the column, so it needs the same few lines as
`orders`:

```sql
ALTER TABLE reservations OWNER TO owner_app;
CREATE POLICY own_restaurant ON reservations TO app
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);
ALTER TABLE reservations ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
GRANT SELECT ON reservations TO app;
```

The part worth your time is the list of tables. Ask the catalog, and the test
grows with the schema:

```go
rows, _ := admin.Query(ctx, `
	SELECT c.relname::text
	FROM pg_class AS c
	JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attname = 'restaurant_id'
	WHERE c.relnamespace = 'delivery'::regnamespace
	  AND has_column_privilege('app', c.oid, a.attnum, 'SELECT')`)
tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
```

For each request, count two things in every one of those tables, and insist on
both. No foreign rows is the obvious one. But a table with no rows at all passes
that check, and an empty screen isn't what Selma pays for:

```go
err := tx.QueryRow(ctx, `
	SELECT count(*) FILTER (WHERE restaurant_id = $1),
	       count(*) FILTER (WHERE restaurant_id <> $1)
	FROM `+pgx.Identifier{table}.Sanitize(), tenant).Scan(&own, &foreign)
if err != nil {
	return err
}
if own == 0 || foreign > 0 {
	t.Errorf("%s: restaurant %d sees %d own and %d foreign rows",
		table, tenant, own, foreign)
}
```

That is the one place where a table name goes into the SQL as text, because a
parameter can't be a name. `Identifier.Sanitize` quotes it. For the pool, set
`MaxConns = 2` on the config, and start the 200 requests at once, so that the
two tenants keep getting each other's connections.

For the foreign dish, update menu item 33161 of restaurant 1659 while signed in
as 1644, and expect zero rows and no error. `order_items`, `payments`, and
`reviews` have no `restaurant_id` for this test to look at, so the catalog query
from the chapter covers them. Run it in the same test. Then drop the policies
one after the other, and see that something turns red each time.

## Chapter 20: API layer

### Self-check

1. A join pairs every line with every payment, so an order with three lines and
   two payments has six rows before anything is aggregated. A `LATERAL` subquery
   reduces each list to one value first. One row meets one row, and there is
   nothing to multiply.
2. Nothing. The query filters on the `user_id` that the server took from the
   session, and the cursor only says where in that user's history the page
   starts. A made-up id moves the start of the page, or gives an empty one.
3. A view reads its tables with the rights of its owner, `api_owner`. The caller
   needs `USAGE` on the schema `api` and `SELECT` on the view, and `api_server`
   has both. It has nothing on the schema `delivery`.
4. Nothing changes for clients. A view refers to a column by its position in the
   catalog and not by its name, so it goes on returning `name`. A query in a Go
   string would fail with "column does not exist" at the first request after the
   migration.
5. The page size limits what is sent, and not what is read. The pizza request
   asked for a single row and had to look at a million orders to find out that
   there wasn't one.

### Exercises

1. The naive version sends 150 queries for the office's last twenty orders, and
   the other one sends 1:

   ```sh
   go run ./cmd/order-screens -naive -user 1 -limit 20 > /dev/null
   ```

   ```sql
   SELECT sum(calls) FROM pg_stat_statements WHERE query LIKE '%$1%';
   ```

   Bram's eleven orders took 83. The number grows with the orders and with the
   dishes in them, and a customer who orders for an office has more of both.

2. Pass `next` from the first answer as `after`:

   ```sh
   next=$(curl -s 'http://127.0.0.1:8020/orders?limit=4' | jq -r .next)
   curl -s "http://127.0.0.1:8020/orders?limit=4&after=$next" |
     jq -c '[.data[].id]'
   curl -s "http://127.0.0.1:8020/orders?after=x$next"
   ```

   ```text
   [529773,506012,273405,265214]
   {"error":"bad request: unknown cursor"}
   ```

   With the extra `x` it no longer decodes to valid JSON. The cursor comes from
   outside, so it is checked like any other input.

3. A view, a grant, and a route:

   ```sql
   SET ROLE api_owner;
   CREATE VIEW api.reviews AS
   SELECT r.id, o.restaurant_id, r.rating, r.body, r.created_at
   FROM delivery.reviews AS r
   JOIN delivery.orders AS o ON o.id = r.order_id;
   GRANT SELECT ON api.reviews TO api_server;
   RESET ROLE;
   ```

   ```go
   mux.Handle("GET /restaurants/{id}/reviews", s.page(`
   	SELECT id, created_at, json_build_object(
   		'rating', rating, 'body', body, 'created_at', created_at)
   	FROM api.reviews
   	WHERE restaurant_id = $1 AND (created_at, id) < ($2, $3)
   	ORDER BY created_at DESC, id DESC
   	LIMIT $4`, id))
   ```

   The order id and the customer stay out of the JSON, because anyone can call
   this. The plan is the harder half. For restaurant 1 Postgres reads all
   191,808 reviews and the restaurant's 22,308 orders to find 21 reviews, and
   visits about 12,600 pages. An index on `reviews (created_at DESC)` lets it
   stop early, but it still looks up the orders of 1,058 reviews, which makes
   4,443 pages. `reviews` doesn't know its restaurant, so no index can have both
   the restaurant and the time. If this page is busy, store `restaurant_id` in
   `reviews` and index `(restaurant_id, created_at DESC, id DESC)`. The view
   hides that change, too.

4. The order has one dish and two payments, since the first charge failed. The
   join makes two rows, so the dish is listed twice. Build each list in a
   subquery of its own:

   ```sql
   SELECT o.id, i.items, p.payments
   FROM orders AS o
   CROSS JOIN LATERAL (
     SELECT coalesce(json_agg(json_build_object(
              'dish', dish, 'quantity', quantity)
              ORDER BY line_no), '[]') AS items
     FROM api.order_items WHERE order_id = o.id
   ) AS i
   CROSS JOIN LATERAL (
     SELECT coalesce(json_agg(json_build_object(
              'kind', kind, 'status', status) ORDER BY id), '[]') AS payments
     FROM payments WHERE order_id = o.id
   ) AS p
   WHERE o.id = 999834;
   ```

   `DISTINCT` is the tempting repair, and it's wrong. It would also merge two
   lines that really are the same.

5. Keep a copy of what the view returned, change the table, and compare in both
   directions:

   ```sql
   BEGIN;
   CREATE TEMP TABLE before AS SELECT * FROM api.menu_items;

   ALTER TABLE menu_items ADD COLUMN price_cents integer;
   UPDATE menu_items SET price_cents = price * 100;
   ALTER TABLE menu_items
     ALTER COLUMN price_cents SET NOT NULL,
     ADD CHECK (price_cents > 0);

   CREATE OR REPLACE VIEW api.menu_items AS
   SELECT id, restaurant_id, name, description,
          (price_cents / 100.0)::numeric(10, 2) AS price
   FROM menu_items;
   ALTER TABLE menu_items DROP COLUMN price;

   (SELECT * FROM before EXCEPT SELECT * FROM api.menu_items)
   UNION ALL
   (SELECT * FROM api.menu_items EXCEPT SELECT * FROM before);
   ROLLBACK;
   ```

   The last query returns no rows. The cast isn't decoration. Without it the
   column would have another type, and `CREATE OR REPLACE VIEW` refuses that. If
   you have loaded chapter 3, the trigger that records prices depends on `price`
   too, and has to move first.

6. Before the second statement a guest counts 94 orders, and afterwards all
   1,000,000. The `WHERE` is gone, and so is `security_barrier`. The owner and
   the grant stayed, so the whole table is open to people without a token. Say
   everything again:

   ```sql
   SET ROLE api_owner;
   CREATE OR REPLACE VIEW api.pickup_board WITH (security_barrier = true) AS
   SELECT id, restaurant, placed_at
   FROM api.orders
   WHERE status = 'picked_up';
   RESET ROLE;
   ```

   This counts what the board shows and shouldn't. It must be 0:

   ```sql
   SELECT count(*)
   FROM api.pickup_board
   JOIN orders AS o USING (id)
   WHERE o.status <> 'picked_up';
   ```

   The query at the end of "Observe it" wouldn't have noticed, because no grant
   changed. It asks who may use the view, and this one asks what is in it.

7. The view compares the user with the claim, and `api_customer` gets this view
   and nothing else:

   ```sql
   CREATE ROLE api_customer;
   GRANT api_customer TO api_gateway;
   ALTER ROLE api_customer SET statement_timeout = '1s';

   SET ROLE api_owner;
   CREATE VIEW api.my_orders WITH (security_barrier = true) AS
   SELECT id, placed_at, screen
   FROM api.order_screens
   WHERE user_id = (nullif(current_setting('request.jwt.claims', true), '')
                    ::json ->> 'user_id')::bigint;

   GRANT USAGE ON SCHEMA api TO api_customer;
   GRANT SELECT ON api.my_orders TO api_customer;
   RESET ROLE;
   NOTIFY pgrst, 'reload schema';
   ```

   In `token.sh`, add `"user_id":14571` to the claims. That token returns Bram's
   eleven orders from `/my_orders`, and "permission denied" from `/orders`. A
   token without the claim makes the comparison null, so it returns an empty
   list. Check this case yourself whenever a filter reads a setting. It must
   fail closed.

   `security_barrier` makes Postgres apply the view's condition before anything
   the client adds, so that a client's filter never gets to see somebody else's
   row. `current_setting` is stable, so the index on `(user_id, placed_at)`
   still does its work.

### Mini-project

Three things are new in the view. The review is a `LEFT JOIN LATERAL … ON true`,
which keeps the order when there is none and gives you the `null`. The minutes
are arithmetic. The queue in front of Bram is a count, inside a `CASE` so that
it only runs for open orders:

```sql
CASE WHEN o.status IN ('placed', 'preparing') THEN (
  SELECT count(*)
  FROM orders AS q
  WHERE q.restaurant_id = o.restaurant_id
    AND q.status IN ('placed', 'preparing')
    AND (q.placed_at, q.id) < (o.placed_at, o.id)
    AND q.placed_at > o.placed_at - interval '3 hours'
) END
```

The three hours look odd until you take them out. Without them the count walks
through every order the restaurant ever had. With them it uses
`orders_restaurant_placed_idx` and reads 4 pages for Bram's order. He is first
in line, so the count is 0. For a delivered order the plan says
`never executed`.

For the test of the contract, read the columns and compare them with a file:

```sql
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'api'
ORDER BY table_name, ordinal_position;
```

Fail when a line of the file is missing from the result, and accept lines that
are new. For the last check, run `SELECT 1 FROM delivery.orders` as `api_server`
and expect SQLSTATE `42501`.

## Chapter 21: From one instance to many

### Self-check

1. Swap them, and a crash in between loses the batch for good. It's deleted here
   and never arrived there. As it is, the same crash sends the batch twice. The
   key in each payload lets the worker recognize the second copy, so the price
   is some wasted work.
2. A standby copies everything, mistakes included. The bad `UPDATE` reached it
   in the same second as the good ones before it. Against that you need a copy
   that can stop at a moment in the past, which is a base backup with its log.
3. Up to 97 transactions run at once on a machine that can work on perhaps 17.
   They take turns, so each of them holds its locks and its connection for
   longer, and checkout gets slower for everyone. There's also no chair left for
   the migration, the backup, or Ines. A smaller pool lets the others wait in
   PgBouncer, where waiting costs nothing.
4. The `id` comes from a counter in the main instance, and a restore or a
   failover can set that counter back. Then two different jobs carry the same
   number, and the second one is taken for a repeat and never done. A uuid is
   new every time, whatever has happened to the server.
5. `pg_wal` is filling up, because Postgres keeps each file until the archive
   has it. If the disk dies at six, you lose everything since noon, unless a
   standby has it. If nobody notices at all, the disk fills up and the server
   stops.
6. With perfect clocks, nothing. Every step across the gap writes on one side
   before it deletes on the other, so a cut at one moment finds each job at
   least once. If the queue's clock is five seconds ahead, its 21:00 is really
   20:59:55. The jobs that crossed in those five seconds are deleted on the main
   instance and haven't arrived on the queue, and they're gone. That's why you
   reconcile against `orders` after any restore, however good the clocks are.

### Exercises

1. Two positions in the log, subtracted, are bytes:

   ```sh
   run() { docker compose exec -T db psql -U delivery -Atc "$1"; }
   before=$(run "SELECT pg_current_wal_lsn()")
   docker compose exec db bash /code/analytics/rush-hour.sh
   run "SELECT pg_size_pretty(pg_current_wal_lsn() - '$before'::pg_lsn)"
   ```

   We got 29 MB in about ten seconds. That's roughly 250 GB a day and 3.5 TB for
   two weeks, for 50 orders a second around the clock. The real platform gets 25
   in its best minute. Much of the 29 MB was also full page copies, which are
   paid once for each page after a checkpoint, and a part of it is the script
   removing its orders again.

2. The wiki's rule gives 16 × 2, plus one for the disks, so about 33 working
   connections. We'd give the API a pool of 24 and the workers one of 8, as two
   names in `pgbouncer.ini`, so that a busy queue can't take checkout's chairs.
   Then add 4 in session mode for `LISTEN` and migrations. If each service has a
   role of its own, `pool_size` counts for each of them, so set
   `max_db_connections` to the same totals. That's 36 processes instead of 340,
   of which a server with 200 connections would have refused many. For yourself,
   go straight to the server and not through the pooler. With 36 of 200 taken,
   there's always a chair, and three more are reserved for superusers.

3. One client sets it, and another one pays. `SET` changes the server
   connection, and that goes back into the pool:

   ```text
   $ psql "host=localhost port=6432 dbname=delivery user=delivery"
   => SET statement_timeout = '2s';
   => \q
   $ psql "host=localhost port=6432 dbname=delivery user=delivery"
   => SELECT pg_sleep(3);
   ERROR:  canceling statement due to statement timeout
   ```

   The fix belongs to the role, because then it comes with every connection.
   Give the API and the reports a role each:

   ```sql
   ALTER ROLE api SET statement_timeout = '2s';
   ALTER ROLE reports SET statement_timeout = '10min';
   ```

   PgBouncer keeps a separate pool for each role, so they no longer share a
   connection at all. Both roles have to be in its `userlist.txt`. It applies to
   new connections, so restart the pooler or run `RECONNECT` on it. For a single
   long statement, use `SET LOCAL` inside a transaction. It's gone at the
   commit, before anyone else gets the connection.

4. A shell reports the result of its last command, and `echo` always succeeds.
   Postgres believes that the file is safe and is free to recycle it. With the
   directory gone, our server said this:

   ```text
   sh: 1: cannot create /nowhere/00000001000000010000000A.gz:
          Directory nonexistent
   archived 00000001000000010000000A

    archived_count |    last_archived_wal     | failed_count
   ----------------+--------------------------+--------------
               113 | 00000001000000010000000A |            0
   ```

   There's no such file anywhere. The fix is to let the failure through, and to
   write under another name until the file is complete:

   ```sh
   test ! -f /backup/wal/%f.gz && gzip < %p > /backup/wal/%f.tmp &&
     mv /backup/wal/%f.tmp /backup/wal/%f.gz
   ```

   (It has to be one line in the configuration.) The second half matters when
   the disk is full. Without the `mv`, `gzip` leaves half a file under the right
   name. Once there's room again, `test` finds that file and refuses, and the
   archive stands still until somebody deletes it by hand. We tried both on a
   full disk. With the `mv`, the next attempt goes through.

   Now the counters tell the truth, and `health.sql` has something to say:

   ```text
         problem       |                       detail
   --------------------+----------------------------------------------------
    archive is failing | 00000001000000010000000B at 2026-12-28 16:56:06+00
   ```

   The restore command needs the opposite, `gunzip < /backup/wal/%f.gz > %p`. No
   counter in the database would have caught the first version, because the
   database was told that all is well. What catches it is looking at the other
   end. Ask `pg_stat_archiver` for `last_archived_wal`, check that this file
   exists where the backups are, and do a restore every month.

5. In one terminal, name the standby and pause it. The second command waits:

   ```sql
   ALTER SYSTEM SET synchronous_standby_names = 'standby';
   SELECT pg_reload_conf();
   ```

   ```sh
   docker compose pause standby
   docker compose exec db psql -U delivery -c "INSERT INTO orders
     (user_id, restaurant_id, status, delivery_fee, total, placed_at)
     VALUES (14571, 1644, 'placed', 2.00, 77.77, now())"
   ```

   ```text
    state  | wait_event |             query
   --------+------------+--------------------------------
    active | SyncRep    | INSERT INTO orders (user_id, r

    visible
   ---------
          0
   ```

   The customer watches a wheel turn, and everyone else sees no order at all. If
   you cancel the statement, the order appears, with a warning that it may not
   have reached the standby. So a cancelled commit isn't a rolled back one. Have
   two standbys at least, and write `ANY 1 (a, b)`, so that one of them may die.
   Run `ALTER SYSTEM RESET synchronous_standby_names` when you're done.

6. `start_due_runs()` leaves a schedule alone as long as its last job is still
   in `jobs`. The relay takes the job away after a fifth of a second, and the
   scheduler takes that for "finished":

   ```text
            due_at         | job_id
   ------------------------+--------
    2026-11-27 19:00:00+00 | 176759     -- the first run
                                        -- a minute later: no row, still busy
    2026-11-27 19:01:00+00 | 176760     -- after the relay took the job
   ```

   The first way out is to leave this kind alone. It's a handful of jobs a
   night, and a small worker on the main instance can do them. The second is to
   stop asking the queue. `schedule_runs` already has a column `finished_at`.
   Let the job set it on the main instance, in the transaction of its result,
   through `ops.Once`. Then let `start_due_runs()` look at the newest run's
   `finished_at`, where it looks into `jobs` now. A run whose job has died needs
   an answer too, or its schedule never starts again. The second way is right if
   the job is heavy and has to leave. We'd take the first.

7. `pg_waldump` reads the archive without a server. A million changed rows stand
   out, so count the changes for each transaction, and then ask when that one
   committed:

   ```sh
   docker compose exec -u postgres db bash -c '
     cd /backup/wal
     files=$(ls | grep -v -e backup -e history)
     first=$(echo "$files" | sed -n 2p) last=$(echo "$files" | tail -1)
     pg_waldump --rmgr=Heap $first $last | grep -o "tx: *[0-9]*" |
       sort | uniq -c | sort -rn | head -3
     pg_waldump --rmgr=Transaction $first $last | grep COMMIT'
   ```

   ```text
   1997277 tx:      23336
   1919458 tx:      23341
        16 tx:      23339

   rmgr: Transaction ... tx: 23336, ... COMMIT 2026-12-28 17:54:59.780136 UTC
   rmgr: Transaction ... tx: 23341, ... COMMIT 2026-12-28 17:55:46.142420 UTC
   ```

   There are two large ones. The second is our own repair, and the times tell
   them apart.

   Restore with these settings in place of the time. `inclusive = off` stops
   right before that commit, so the order that came in a millisecond earlier is
   safe:

   ```ini
   recovery_target_xid = '23336'
   recovery_target_inclusive = off
   ```

   ```text
   LOG:  recovery stopping before commit of transaction 23336,
         time 2026-12-28 17:54:59.780136+00
   LOG:  pausing at the end of recovery
   ```

8. Copy both tables while the consumer has read everything:

   ```sh
   docker compose exec -T db pg_dump -U delivery -t delivery.events \
     -t delivery.consumer_offsets delivery |
     docker compose exec -T queue psql -U delivery -q
   ```

   Publish on the new side, and ask what the consumer would read next:

   ```sql
   INSERT INTO events (topic, key, payload)
   VALUES ('order.placed', '999963', '{"order_id": 999963}')
   RETURNING id, xid;

   SELECT e.id, e.key
   FROM consumer_offsets AS c
   JOIN events AS e ON (e.xid, e.id) > (c.xid, c.id)
   WHERE c.consumer = 'statistics'
     AND e.xid < pg_snapshot_xmin(pg_current_snapshot());
   ```

   ```text
      id   |  xid
   --------+-------
    119766 | 12475

    id | key
   ----+-----
   (0 rows)
   ```

   The offset said `xid` 328324.

   The new server is young, and its transaction numbers are lower than those in
   the offset. Everything it writes looks old. Nothing complains, which is the
   nasty part. Set the numbers from the old server to 0, and let `id` alone
   decide among those rows. The first event of the new server is 119766, so the
   old ones are below it:

   ```sql
   BEGIN;
   UPDATE events SET xid = '0' WHERE id < 119766;
   UPDATE consumer_offsets
   SET xid = '0', id = (SELECT max(id) FROM events WHERE id < 119766);
   COMMIT;
   ```

   ```text
      id   |  key
   --------+--------
    119766 | 999963
   ```

   This only works if every consumer had finished. Among the old rows, `id` now
   stands in for the order in which things became visible, and the two can
   differ by a few places. A consumer that stopped in the middle could skip an
   event there. Also repair before you open the doors, and not after somebody
   has published on the new side.

9. The publication is easy to create. The first update after it fails:

   ```text
   ERROR:  cannot update table "orders"
   DETAIL:  Column used in the publication WHERE expression is not part of
            the replica identity.
   ```

   An `UPDATE` has to tell the other side whether the row was in the filter
   before, so the filter's column must be part of the replica identity. The
   primary key alone isn't enough. A unique index on both columns is:

   ```sql
   CREATE UNIQUE INDEX orders_tenant_idx ON orders (restaurant_id, id);
   ALTER TABLE orders REPLICA IDENTITY USING INDEX orders_tenant_idx;
   ```

   Do the same for `menu_items`. For about a minute, though, checkout was broken
   for every restaurant. Create the index and the identity first and the
   publication last.

   `order_items` and `payments` can't be filtered, since the filter may not look
   into another table. Add `restaurant_id` to both, fill it in batches, and let
   checkout write it from then on. In chapter 19 a policy could follow the order
   to find the restaurant. A publication can't, so this split costs you a column
   on two of the largest tables. `users` isn't theirs. Copy the customers who
   have ordered from them, and let the two copies grow apart.

### Mini-project

Stop in the direction in which the work flows: first the API, so that nothing
new comes in, then the relay, then the worker. That way each of them can finish
what it holds, and as little as possible is left halfway. Then write down what
you're about to lose, while the old server still knows it:

```sh
docker compose exec -T db psql -U delivery -c "COPY (
  SELECT o.id, u.full_name, u.email, o.placed_at, o.total
  FROM orders AS o JOIN users AS u ON u.id = o.user_id
  WHERE o.placed_at > '$TARGET' ORDER BY o.id
) TO STDOUT CSV HEADER" > for-ruben.csv

old_max=$(docker compose exec -T db psql -U delivery -Atc \
  "SELECT max(id) FROM orders")
docker compose exec db psql -U delivery -c "SELECT pg_switch_wal()"
```

Wait until `pg_stat_archiver` shows that file as archived, and stop the old
server. From here on, nobody may write to it. Restore, and look before you let
it go:

```sh
docker compose --profile restore up -d --no-deps --wait restored
docker compose exec restored psql -U delivery \
  -c "SELECT max(placed_at) FROM orders" \
  -c "SELECT count(*) FROM menu_items WHERE price > 1000"

docker compose exec restored psql -U delivery \
  -c "SELECT pg_wal_replay_resume()"
until [ "$(docker compose exec -T restored psql -U delivery -Atc \
  "SELECT pg_is_in_recovery()")" = f ]; do sleep 1; done
docker compose exec restored psql -U delivery \
  -c "SELECT setval(pg_get_serial_sequence('orders', 'id'), $old_max + 1000)"
```

Do the same `setval` for every table with a counter whose numbers other systems
have seen. Then turn the archive on and take a base backup, as in the chapter.
The restored server has neither. In our run, 70 orders were older than the
target and 120 were newer. The restored server knew the 70, and 50 of them had a
courier. The other 20 had got theirs after the target.

Those 20 had their jobs on the main instance at the time of the target, so the
relay would send them again. Don't count on it. If the relay had moved them a
second earlier, only the queue instance would have known them, and it had
already finished and deleted them. The reconciliation covers both cases. Run it
without the five minutes, since nobody else is working:

```sql
INSERT INTO jobs (kind, payload)
SELECT 'assign_courier', jsonb_build_object('order_id', id)
FROM orders
WHERE status IN ('placed', 'preparing') AND courier_id IS NULL;
```

Now point `DATABASE_URL` at port 5434 and start the relay and the worker. Twenty
orders have two jobs each, and the second one of each pair finds a courier and
changes nothing. That's the condition `courier_id IS NULL` in the worker's
`UPDATE` at work, and not the key, because the two jobs really are two.

The queue instance may also hold jobs for orders that no longer exist. Their
`UPDATE` finds no row. That's harmless only because you pushed the counter
forward. Without it, a new order would get the old number, and sooner or later
somebody else's job.

Our restore took three seconds, for a database of a gigabyte and very little
log. Yours will spend its time on copying the backup and on replaying everything
since. Add the minutes in which people decide what to do, because they're part
of the number that Leyla gets.

## Chapter 22: Capstone

### Exercises

**1. A second copy.** Start it in another terminal, and give it half of the
customers:

```sh
/tmp/book/platform -addr 127.0.0.1:8023
/tmp/book/customers -for 10s >/dev/null &
/tmp/book/customers -for 10s -url http://127.0.0.1:8023 >/dev/null
```

Nearly everything shares the work, because the sharing is in the tables. The
workers skip each other's locked jobs. In our run one log had 182 finished jobs
and the other 122, and no courier had two orders. For each consumer, one copy
reads while the other waits for the bookmark. The scheduler can only insert each
run once. The rate limit counts a customer once, whichever door they use.

The phones happen twice. They're a stand-in and never expected company:

```sql
SELECT count(*) AS positions, count(DISTINCT courier_id) AS couriers
FROM courier_positions WHERE recorded_at > now() - interval '29 seconds';
```

```text
 positions | couriers
-----------+----------
       650 |      325
```

With one copy it was 325 and 325. In production there'd be real phones, and this
code would be gone. Keep the lesson, though. Before you start a second copy of
anything, look for the loop that takes no lock.

**2. The refund that told nobody, again.** With the trigger off, an order for
22.50 and a refund of 11.50 give this:

```sh
docker compose exec db psql -U delivery -v first=2025-11-27 \
  -f /code/analytics/check.sql
```

```text
 restaurant_id |    day     | in_rollup | in_orders
---------------+------------+-----------+-----------
          1644 | 2026-12-28 |     22.50 |     11.00
```

Switch the trigger on first, so that no new refund slips through while you
repair. Then compute the day again (use your own date):

```sh
docker compose exec db psql -U delivery \
  -c "ALTER TABLE payments ENABLE TRIGGER publish_refund"
docker compose exec db psql -U delivery -v first=2026-12-28 \
  -v last=2026-12-28 -f /code/analytics/rebuild.sql
```

`check.sql` is empty again, and the net is 11.00.

You had to wait because the consumer computes the whole day from the orders. If
the order's own event is still unread when the refund lands, that event brings
the refund along. We fell for this ourselves and found no difference at all. In
the same way, the next order at this restaurant repairs the row. So the error
stays only where nobody orders again that day, which makes it rare and hard to
believe. That's a good reason to run `check.sql` every night.

**3. Orders that nobody is looking after.**

```sql
SELECT o.status, count(*), min(o.id), max(o.id)
FROM orders AS o
WHERE o.status IN ('placed', 'preparing') AND o.courier_id IS NULL
  AND NOT EXISTS (
    SELECT FROM jobs AS j
    WHERE j.kind = 'assign_courier'
      AND j.payload = jsonb_build_object('order_id', o.id))
GROUP BY o.status;
```

```text
  status   | count |  min   |   max
-----------+-------+--------+---------
 placed    |    20 | 999980 | 1000000
 preparing |    57 | 999916 |  999979
```

They're the last 77 orders of the seed. The seed was written before there was a
queue, so nobody ever wrote them a job. In real life you'd get the same picture
from the day on which you switch to the queue, or from a restore.

The repair has the same condition:

```sql
INSERT INTO jobs (kind, payload)
SELECT 'assign_courier', jsonb_build_object('order_id', o.id)
FROM orders AS o
WHERE o.status IN ('placed', 'preparing') AND o.courier_id IS NULL
  AND NOT EXISTS (
    SELECT FROM jobs AS j
    WHERE j.kind = 'assign_courier'
      AND j.payload = jsonb_build_object('order_id', o.id));
```

Ten seconds later, 73 of them had a courier, and four were still looking. For an
alert, add `AND o.placed_at < now() - interval '2 minutes'`. A job that's
running and an order that has just been placed are no reason to call Ines.

**4. Who changed the price?** `app` can't read `sessions`, so a function of
their owner looks up one thing for it:

```sql
CREATE FUNCTION staff_actor(hash bytea) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = delivery, pg_temp AS $$
  SELECT 'staff:' || credential_id FROM sessions WHERE token_hash = hash
$$;
ALTER FUNCTION staff_actor OWNER TO owner_app;
REVOKE EXECUTE ON FUNCTION staff_actor FROM PUBLIC;
GRANT EXECUTE ON FUNCTION staff_actor TO app;
```

In `setPrice` in `capstone/server.go`, the first query becomes:

```go
err := tx.QueryRow(ctx, `
	SELECT set_config('app.actor',
	                  staff_actor(sha256(convert_to($1, 'UTF8'))), true),
	       current_setting('app.restaurant_id')::bigint`,
	c.Value).Scan(nil, &restaurant)
```

Selma signs in again, lowers the price, and a join gives you the name:

```text
  actor  |           email           |   new_values
---------+---------------------------+-----------------
 staff:1 | selma@quiet-table.example | {"price": 8.00}
```

We store the number and not the address. The audit log is meant to be kept for
years, and somebody may want their address deleted before that. The log believes
whatever `app` puts into `app.actor`, so this protects you from confusion, and
not from a break-in.

**5. The event that nobody can read.** After five seconds of dinners:

```text
   consumer    | behind
---------------+--------
 daily-sales   |      0
 notifications |    214
```

The log of the platform repeats the reason once a second:

```text
ERROR batch failed consumer=notifications error="handle 28 events up to 2620:
  event 2521: json: cannot unmarshal string into Go struct field ..."
```

The consumer moves its bookmark only when the whole batch works, so one bad
event holds up every message behind it. `daily-sales` doesn't read this topic
and never noticed. The quick way out is to repair the event, or to delete it if
it's nonsense like ours. Never move the bookmark to the end, because then you'd
throw away 213 good events to be rid of a bad one.

So that it can't happen again, `notify` gives up on an event that it can't read,
and says so:

```go
if err := json.Unmarshal(e.Payload, &order); err != nil {
	slog.Error("unreadable event skipped", "event", e.ID, "error", err)
	continue
}
```

We started the new version with the bad event still in the log. All messages
went out and there was one line about event 2521. Only the unreadable payload is
skipped. An error from the database still stops the batch, and it should, since
trying again will help there. Put an alert on that line, or you've swapped a
loud failure for a silent one.

**6. Dinner for eighty.** You don't need to know who is missing. Send all of
them again:

```sh
while IFS=$'\t' read -r key basket; do
  curl -s -o /dev/null -w '%{http_code}\n' \
    -b "__Host-customer=${key%%/*}" http://127.0.0.1:8022/orders \
    -H "Idempotency-Key: ${key#*/}" -d "$basket"
done </tmp/confirmed.txt | sort | uniq -c
```

We ran it on the restored server, right after the drill. `lost.sql` had counted
80 lost out of 392. The loop got 392 times a 200, and after it, `lost.sql`
counted none. The 312 that had survived still had their keys, so they got their
old answer and no second dinner.

Quite a few things can still be wrong:

- A real bank would have charged these people already. The new payment has to
  use the same key there, or they pay twice. Our `payments` row only says that
  somebody paid.
- The order gets a new number, and the customer's screen has the old one. After
  a restore, the old number may also belong to somebody else by now. Move the
  counter forward first, as in chapter 21.
- Prices come from today's menu. If Selma changed one in the meantime, the total
  is different from the one they agreed to.
- It's late. Someone who ordered at nine may not want a doner at half past ten,
  so ask before you cook.
