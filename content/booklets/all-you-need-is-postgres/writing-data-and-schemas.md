---
title: Writing data and designing schemas
summary:
  How to write rows that other people are writing too, which rules belong in the
  table, and how to change that table while it is in use.
type: chapter
status: reviewed
tags: [postgresql, transactions, data-modeling, schema-migrations]
last-verified: 2026-12-30
chapter: 3
terms:
  ON CONFLICT: "#the-same-review-sent-twice"
  upsert: "#the-same-review-sent-twice"
  MERGE: "#a-new-price-list"
  RETURNING: "#the-same-review-sent-twice"
  COPY: "#a-new-price-list"
  SendBatch: "#ten-thousand-rows-from-go"
  CopyFrom: "#ten-thousand-rows-from-go"
  normalization: "#where-a-fact-should-live"
  denormalization: "#where-a-fact-should-live"
  check constraint: "#rules-the-table-can-keep"
  NULLS NOT DISTINCT: "#rules-the-table-can-keep"
  partial unique index: "#rules-the-table-can-keep"
  temporal constraint: "#two-prices-at-the-same-time"
  deferrable constraint: "#rules-the-table-can-keep"
  exclusion constraint: "#step-4-let-the-table-decide"
  UUIDv7: "#what-to-call-a-row"
  generated column: "#columns-that-compute-themselves"
  isolation level: "#what-a-transaction-can-see"
  read skew: "#what-a-transaction-can-see"
  lost update: "#two-people-one-more-chair"
  write skew: "#a-rule-about-many-rows"
  serialization failure: "#a-rule-about-many-rows"
  deadlock: "#when-to-try-again"
  trigger: "#code-that-lives-in-the-database"
  lock queue: "#changing-a-table-that-is-in-use"
  NOT VALID: "#check-the-old-rows-later"
  CREATE INDEX CONCURRENTLY: "#an-index-without-the-lock"
  backfill: "#fill-a-column-in-small-bites"
---

# Writing data and designing schemas

## TL;DR

- A rule that must always hold belongs in the table. Code that looks first and
  writes second can be overtaken between the two.
- Use `ON CONFLICT` for a row that may already exist, `MERGE` to work through a
  list, and `COPY` for volume. `RETURNING old.price, new.price` tells you what
  changed.
- By default, every statement sees the database afresh. When several reads must
  agree, ask for repeatable read. When a rule spans many rows and no constraint
  can state it, use serializable and retry on `40001`.
- "These two must not overlap" is a constraint in Postgres, for tables in a
  restaurant as well as for prices over time.
- Most migrations that hurt do so while they wait for a lock. Set `lock_timeout`
  for every `ALTER TABLE`, add constraints as `NOT VALID`, and build indexes
  `CONCURRENTLY`.

## Why it matters

Selma owns Quiet Table 1644, and on Saturdays she runs the floor herself. At two
minutes past eight she has one free table, table 4, and two couples at the door
who have both reserved it. The Silvas hold up a phone with a confirmation. So do
the Petrovs. Both messages were sent on Thursday afternoon, in the same second.

The Silvas were first through the door, so they get the table. The Petrovs get
two stools at the bar and a plate of baklava they didn't order. On Monday, Selma
calls us.

The code that takes reservations had been reviewed, and it has a test that
passes. It looks for a reservation, and if there is none, it writes one:

```go
var taken bool
err := tx.QueryRow(ctx, `
	SELECT EXISTS (
		SELECT FROM reservations
		WHERE restaurant_id = $1 AND table_no = $2
		  AND status = 'confirmed' AND during && tstzrange($3, $4)
	)`, b.RestaurantID, b.TableNo, b.From, b.To).Scan(&taken)
if err != nil {
	return fmt.Errorf("look for a reservation: %w", err)
}
if taken {
	return ErrTaken
}
_, err = tx.Exec(ctx, `
	INSERT INTO reservations
		(restaurant_id, table_no, user_id, party_size, during)
	VALUES ($1, $2, $3, $4, tstzrange($5, $6))`,
	b.RestaurantID, b.TableNo, b.UserID, b.PartySize, b.From, b.To)
```

It even does this inside a transaction, which is where many of us would have
stopped worrying. Here is that second on Thursday:

```mermaid
sequenceDiagram
  accTitle: Two transactions reserve the same table
  accDescr: The Silvas' transaction and the Petrovs' transaction both look for a reservation and find none. Both insert one, and both commit.
  participant S as Silva
  participant T as reservations
  participant P as Petrov
  S->>T: is table 4 taken?
  T-->>S: no
  P->>T: is table 4 taken?
  T-->>P: no
  S->>T: insert, commit
  P->>T: insert, commit
```

_Figure: Both transactions were told the truth, and both acted on it a moment
too late._

A transaction doesn't show its uncommitted rows to anyone else, so neither could
have warned the other. Everyone on the team knew that a table seats one party at
a time. It was in the ticket, in the code, and in the review. Nobody had told
the database, and the database was the only one that saw both requests.

The same hole lets in everything that never calls this function, such as the
support tool or last spring's import script.

## How it works

This chapter brings tables of its own. Load them now, and keep a `psql` session
open next to the page:

```sh
docker compose exec db psql -U delivery -f /code/writing/schema.sql
```

We'll change orders, menus, and reviews on the way, and later examples read what
earlier ones wrote. So run them in order. If you lose your place, start over as
in [chapter 0](./premise-and-setup.md) and load this file again.

### The same review, sent twice

Chloe Costa waited sixty-six minutes for her manti this morning, and she'd like
the world to know. She writes a review on the train, taps "Send", sees nothing
happen, and taps again. `reviews.order_id` is unique, so the first tap stores a
row and the second one gets this:

```sql
INSERT INTO reviews (order_id, rating, body, created_at)
VALUES (998562, 2, 'Over an hour!', '2026-11-27 10:40+00')
RETURNING id;
-- the same statement again
```

```text
ERROR:  duplicate key value violates unique constraint "reviews_order_id_key"
DETAIL:  Key (order_id)=(998562) already exists.
```

The constraint did its job, but an error message is a poor answer to a double
tap. You could look for the review before inserting it, and you've just read
what comes of that. Leave the decision to the insert instead:

```sql
INSERT INTO reviews (order_id, rating, body, created_at)
VALUES (998562, 2, 'Over an hour!', '2026-11-27 10:40+00')
ON CONFLICT (order_id) DO NOTHING
RETURNING id;
```

```text
 id
----
(0 rows)
```

No error, and no row either. `RETURNING` reports rows that were written, and
nothing was. Code that expects an id here gets `pgx.ErrNoRows` on the second
tap.

By the evening the restaurant has called to apologize, and Chloe is in a better
mood. Now the second write should win. This is an _upsert_, insert or update in
one statement:

```sql
INSERT INTO reviews AS r (order_id, rating, body, created_at)
VALUES (998562, 4, 'Late, but they called.', '2026-11-27 19:05+00')
ON CONFLICT (order_id) DO UPDATE
  SET rating = EXCLUDED.rating, body = EXCLUDED.body
RETURNING r.id, old.rating AS was, new.rating AS is_now;
```

```text
   id   | was | is_now
--------+-----+--------
 191809 |   2 |      4
```

`EXCLUDED` is the row that didn't get in. `old` and `new` arrived in version 18
and work for every kind of write.[^pg18][^returning] After a plain insert, `old`
is all nulls, so you also learn which of the two happened. One of them always
does, however many sessions try at once.[^insert]

If you now insert a review for another order, its id jumps by several. Each
attempt took a number from the sequence before it met the conflict, and
sequences never take a number back.[^sequence] Gaps in an identity column are
normal.

> [!NOTE]
> PG 19: `ON CONFLICT … DO SELECT … RETURNING` returns the row that was already
> there, and can lock it.[^pg19] Until you run 19, select it in a second
> statement when `DO NOTHING` comes back empty.

### A new price list

Selma sends us her new menu, a CSV file with six dishes. One of them is new.
Another is an ayran that has cost 17.00 since the day somebody missed a key:

```text
name,description,price
Doner plate,Sliced beef with rice and salad,12.50
Kunefe,Warm cheese pastry in syrup,12.00
Ayran,,3.50
Lamb chops,Grilled over charcoal,ask us
Cheese pide,Boat shaped bread with white cheese,11.00
Pumpkin borek,Layered pastry with pumpkin,6.50
```

Never load a file like this straight into the real table. Give it a temporary
one, look at what arrived, and then decide. `COPY` does the loading:

```sql
BEGIN;
CREATE TEMP TABLE price_list (
  name        text,
  description text,
  price       numeric(10, 2)
) ON COMMIT DROP;

COPY price_list FROM '/code/writing/price-list.csv'
WITH (FORMAT csv, HEADER match, ON_ERROR ignore, REJECT_LIMIT 2,
      LOG_VERBOSITY verbose);
```

```text
NOTICE:  skipping row due to data type incompatibility at line 5 for column
         "price": "ask us"
NOTICE:  1 row was skipped due to data type incompatibility
COPY 5
```

By default, a single bad value fails the whole file. `ON_ERROR ignore` skips the
row and tells you about it, and `REJECT_LIMIT`, new in 18, still fails the load
when too many rows are bad.[^pg18][^copy] Always set a limit. A file with every
price in the wrong format is also a file, and without a limit it loads
"successfully" with no rows.

This `COPY` reads a file on the database server. That works here because the
book's directory is mounted there and our user is a superuser. On a managed
database, use `\copy` in `psql`, which reads the file on your own
machine.[^copy]

Now the list has to meet the menu. Some dishes exist, some don't, and some
haven't changed. That's three cases, and `MERGE` lets you write one line for
each:

```sql
MERGE INTO menu_items AS m
USING price_list AS p
   ON m.restaurant_id = 1644 AND m.name = p.name
WHEN MATCHED AND m.price <> p.price THEN
  UPDATE SET price = p.price
WHEN NOT MATCHED THEN
  INSERT (restaurant_id, name, description, price)
  VALUES (1644, p.name, p.description, p.price)
RETURNING merge_action() AS action, new.name,
          old.price AS was, new.price AS is_now;
COMMIT;
```

```text
 action |     name      |  was  | is_now
--------+---------------+-------+--------
 UPDATE | Doner plate   | 12.00 |  12.50
 UPDATE | Kunefe        | 11.50 |  12.00
 UPDATE | Ayran         | 17.00 |   3.50
 INSERT | Pumpkin borek |       |   6.50
```

You could mail that output to Selma as the confirmation. The cheese pide is
missing from it because its price is the same, so no branch applied.

There's a tempting fourth line. `WHEN NOT MATCHED BY SOURCE … THEN DELETE` would
remove the dishes that aren't on the list, and without a second
`restaurant_id = 1644` it goes after the menus of the other 1,999 restaurants
too. A dish that is no longer for sale is better off with a column that says so,
because old receipts still point at it.

`MERGE` looks like an upsert with more options, so people use it as one. It
isn't safe for that. We ran a `MERGE` that adds the borek in two sessions at
once and got two boreks. Each had decided "not matched" before the other
committed. With a unique constraint on the name you'd get an error instead. Use
`ON CONFLICT` when several sessions may write the same key, and `MERGE` when one
job works through a list.[^merge]

### Ten thousand rows from Go

A courier rides into a tunnel. The phone keeps recording a position every minute
and sends the lot when it's back in the light. Our gateway collects these from
all couriers and ends up with 10,000 rows to write.

The loop everyone writes first sends an `INSERT`, waits for the answer, and
sends the next. That's 10,000 trips to the server, and for most of the time both
sides are waiting. pgx offers two ways out:

```go
var batch pgx.Batch
for _, p := range ps {
	batch.Queue(insertPosition,
		p.CourierID, p.RecordedAt, p.Latitude, p.Longitude)
}
if err := tx.SendBatch(ctx, &batch).Close(); err != nil {
	return fmt.Errorf("insert positions: %w", err)
}
```

`SendBatch` sends the same statements without waiting in between. `CopyFrom`
drops the statements altogether and streams rows through the `COPY` protocol:

```go
_, err := tx.CopyFrom(ctx, pgx.Identifier{table},
	[]string{"courier_id", "recorded_at", "latitude", "longitude"},
	pgx.CopyFromSlice(len(ps), func(i int) ([]any, error) {
		p := ps[i]
		return []any{p.CourierID, p.RecordedAt, p.Latitude, p.Longitude}, nil
	}))
```

Run [`cmd/load-positions`](./code/cmd/load-positions/main.go) to compare them on
your machine:

```chart
type: bar
title: Time to write 10,000 courier positions
subtitle: Median of five runs, each in one transaction, with the client on the same machine
unit: " ms"
labels: ["One by one", "SendBatch", "CopyFrom", "CopyFrom, then ON CONFLICT"]
series:
  - name: Time
    values: [1169, 73, 38, 54]
source: Our run of `code/cmd/load-positions`, PostgreSQL 18.7 in Docker on an Apple M4 Pro.
```

_Figure: The rows are the same in every bar. What disappears is the waiting for
answers._

Your milliseconds will differ, and the proportions should be close. On a real
network each trip takes longer, and the first bar grows while the others hardly
move.

So why would anyone use `SendBatch`? Because the statements in a batch can
differ. A refund changes the order, adds a payment, and leaves a job that tells
the customer. That's three tables, and a batch makes it one trip, once pgx has
prepared the statements on that connection. `CopyFrom` fills one table and does
nothing else.

It also can't say `ON CONFLICT`. The phone may lose its signal halfway and send
everything again, and then a single row we already have makes the whole copy
fail. The way around is the one we used for the menu. Copy into a temporary
table, and insert from there:

```sql
INSERT INTO courier_positions
  (courier_id, recorded_at, latitude, longitude)
SELECT courier_id, recorded_at, latitude, longitude FROM incoming
ON CONFLICT (courier_id, recorded_at) DO NOTHING;
```

That's the last bar in the chart, and it is `StorePositions` in
[`positions.go`](./code/writing/positions.go). It costs a little more than a
bare copy and can be repeated as often as the phone likes.

### Where a fact should live

If Quiet Table 1644 changes its name tomorrow, how many rows do we have to
update? In our schema the answer is one. Had we copied the name into every
order, it would be a few hundred. The day an update misses three of them, the
restaurant has two names, and no query can say which is right.

_Normalization_ is the habit of arranging tables so that each fact is written
down once. William Kent put the rule in a form that is easy to remember: a
column that isn't part of the key must be a fact about the key, the whole key,
and nothing but the key.[^kent] Textbooks number the ways to break it. In daily
work, the question from the first line is enough: if this changes in the real
world, how many rows must I find?

Now look at `order_items.unit_price`. It seems to break the rule, because the
price is already in `menu_items`. But the kunefe has cost 12.00 since the
previous page, and Bram paid 11.50. The price on the menu and the price on a
receipt are two facts that happened to be equal for a while. Without the copy,
every new price list would rewrite the old receipts.

`orders.total` is another matter. It equals the sum of the items plus the fee,
so it's one fact written down twice. That is _denormalization_, and chapter 0
left it open whether it's a mistake. Here is what the copy buys, for the totals
of the last 10,000 orders:

```sql
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT id, total FROM orders WHERE id > 990000;

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT o.id, o.delivery_fee + sum(i.quantity * i.unit_price) AS total
FROM orders AS o
JOIN order_items AS i ON i.order_id = o.id
WHERE o.id > 990000
GROUP BY o.id;
```

```text
 Index Scan using orders_pkey on orders (actual rows=10000.00 loops=1)
   Buffers: shared hit=101 read=56
...
 HashAggregate (actual rows=10000.00 loops=1)
   Buffers: shared hit=564 read=19561
   ->  Gather (actual rows=24939.00 loops=1)
         ->  Hash Join (actual rows=8313.00 loops=3)
               ->  Parallel Seq Scan on order_items i (actual ... loops=3)
...
```

The stored totals take 157 pages to read. For the computed ones, Postgres
decides to go through all of `order_items`, and that's 20,125 pages. We keep the
column.

The saving alone wouldn't justify it. But an order's items never change once it
is placed, and one piece of code writes both in one transaction. And `check.sql`
can prove at any time that they agree. If you can't say the same about your
copy, you're signing up to maintain it forever. So normalize first, measure, and
copy a fact only when a query you actually run needs it.

### Rules the table can keep

Nothing in the base schema stopped an order from being delivered before it was
placed. `writing/schema.sql` added that rule as a _check constraint_:

```sql
UPDATE orders SET delivered_at = '2026-11-27 18:00+00' WHERE id = 999963;
```

```text
ERROR:  new row for relation "orders" violates check constraint
        "orders_delivered_after_placed"
```

Name your constraints. This message will one day be all that a colleague has at
hand, and `orders_check3` wouldn't help them.

Bram's order has no `delivered_at` yet, and it passes. A check only fails when
its expression is false, and `NULL >= placed_at` is null, not false.[^check]
Here that's what we want. It's a trap as soon as the null is the mistake, and
exercise 3 has one ready for you. The other limit is that a check sees only its
own row. Postgres won't stop you from hiding a query on other rows in a
function, but nothing checks again when those other rows change.[^check]

Uniqueness has its own quarrel with null. Say we want promotions, where a code
belongs to one restaurant, or to all of them when `restaurant_id` is null:

```sql
BEGIN;
CREATE TABLE promotions (
  code          text NOT NULL,
  restaurant_id bigint REFERENCES restaurants (id),
  percent_off   smallint NOT NULL,
  UNIQUE (code, restaurant_id)
);
INSERT INTO promotions
VALUES ('MERHABA', NULL, 10), ('MERHABA', NULL, 15);
SELECT * FROM promotions;
ROLLBACK;
```

```text
  code   | restaurant_id | percent_off
---------+---------------+-------------
 MERHABA |               |          10
 MERHABA |               |          15
```

Two nulls don't count as equal, so the constraint sees two different keys, and
MERHABA is now worth whatever the query finds first. Write
`UNIQUE NULLS NOT DISTINCT (code, restaurant_id)` and the second row is refused.
Whenever a unique constraint contains a nullable column, decide which of the two
you mean.

The next rule is about money. Bram's banking app hangs on the confirmation page,
so he goes back and pays again. An order may have many payments, since charges
fail and refunds exist. It must not have two successful charges. That's a unique
rule for some of the rows, which is a _partial unique index_:

```sql
BEGIN;
CREATE UNIQUE INDEX payments_one_charge_idx ON payments (order_id)
  WHERE kind = 'charge' AND status = 'succeeded';
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (999963, 'charge', 'succeeded', 34.50, '2026-11-27 19:00+00');
ROLLBACK;
```

```text
ERROR:  duplicate key value violates unique constraint "payments_one_charge_idx"
DETAIL:  Key (order_id)=(999963) already exists.
```

It covers a million orders, and it held for all of them when we built it. Your
platform should keep that index. Just know what it guards. If the payment
provider has already taken the money, Bram has paid twice, and all we refuse is
the note that says so. [Chapter 12](./durable-workflows.md) gives the provider a
key, so that it recognizes the second attempt.

One last thing about ordinary unique keys: Postgres checks them as it writes
each row. If you swap two line numbers on a receipt in one `UPDATE`, it fails
halfway, although the result would have been fine. A _deferrable_ constraint
waits until the end of the statement, or of the transaction if you
ask.[^deferrable] It has its price, and exercise 5 lets you decide whether to
pay it.

### Two prices at the same time

The ayran went from 17.00 to 3.50 a few pages ago. If a customer disputes a bill
from the first of November, we need the price that was valid then. The table for
it came with this chapter's schema:

```sql
CREATE TABLE menu_prices (
  menu_item_id bigint REFERENCES menu_items (id) ON DELETE CASCADE,
  price        numeric(10, 2) NOT NULL CHECK (price > 0),
  valid_during tstzrange,
  PRIMARY KEY (menu_item_id, valid_during WITHOUT OVERLAPS)
);
```

`tstzrange` is a stretch of time in one column. `WITHOUT OVERLAPS` is new in 18
and makes the key a _temporal constraint_. One dish may have many rows, as long
as no two of them share a moment.[^pg18][^temporal] Ask for the history, and for
one day in it:

```sql
SELECT price, lower(valid_during)::date AS from_day,
       upper(valid_during)::date AS to_day
FROM menu_prices WHERE menu_item_id = 32879 ORDER BY valid_during;

SELECT price FROM menu_prices
WHERE menu_item_id = 32879
  AND valid_during @> timestamptz '2026-11-01 12:00+00';
```

```text
 price |  from_day  |   to_day
-------+------------+------------
 17.00 | 2020-08-08 | 2026-12-28
  3.50 | 2026-12-28 |

 price
-------
 17.00
```

The second date is the day we ran the example. Now somebody in marketing adds a
Christmas price and forgets that there's already a price at Christmas:

```sql
INSERT INTO menu_prices (menu_item_id, price, valid_during)
VALUES (32879, 1.00, '[2026-12-24, 2026-12-27)');
```

```text
ERROR:  conflicting key value violates exclusion constraint "menu_prices_pkey"
```

A foreign key can do the same trick. With
`FOREIGN KEY (menu_item_id, PERIOD valid_during)`, a discount can only exist for
days on which the dish has a price. Two or three price rows may cover those days
together.[^temporal]

The error calls the key an _exclusion constraint_, because that's what
`WITHOUT OVERLAPS` is built on. We'll write one by hand for Selma's tables.

### What to call a row

Most of our tables have a `bigint GENERATED ALWAYS AS IDENTITY` key. The usual
rival is a UUID, and there are two that matter: version 4, which is random, and
version 7, which starts with a timestamp. Postgres 18 has a function for the
second, `uuidv7()`.[^pg18] We inserted a million rows with each kind of key into
an otherwise empty table:

| Key        | Bytes | Index after 1,000,000 rows |
| ---------- | ----- | -------------------------- |
| `bigint`   | 8     | 21 MB                      |
| `uuidv7()` | 16    | 30 MB                      |
| `uuidv4()` | 16    | 38 MB                      |

New `bigint` and version 7 values go to the end of the index, one after the
other. Random ones land anywhere, so pages split all over and stay partly empty.
The UUID standard gives this as a reason for the time-ordered
versions.[^rfc9562] Our index fits in memory. When yours no longer does, those
random places are reads from disk, and the gap grows.

Use `bigint` by default. It's small, it is easy to read out over the phone, and
every foreign key to it is small as well. Use version 7 when something outside
the database has to make the id, such as a phone in a tunnel. It's also right
when ids from several databases will meet. Just know that a version 7 id tells
anyone who sees it when the row was made. A `bigint` in a URL has its own leak:
a rival who places an order every Friday can subtract.

`GENERATED ALWAYS` refuses ids that you supply yourself, unless you add
`OVERRIDING SYSTEM VALUE`.[^identity] `COPY` is the exception. It takes the ids
from the file, and the sequence doesn't notice.[^copy]

### Columns that compute themselves

If a value follows from its own row, a _generated column_ can't disagree with
it:

```sql
BEGIN;
ALTER TABLE orders ADD COLUMN items_total numeric
  GENERATED ALWAYS AS (total - delivery_fee);
SELECT id, total, delivery_fee, items_total FROM orders WHERE id = 999961;
ROLLBACK;
```

```text
   id   | total | delivery_fee | items_total
--------+-------+--------------+-------------
 999961 | 61.00 |         1.00 |       60.00
```

Adding it to a million rows was instant, because nothing was written. Since 18
the default kind is virtual, computed whenever you read it.[^pg18][^generated]
Add `STORED` and the value is written with the row, so adding the column
rewrites the table. You need that kind for an index. We tried one on a virtual
column, and 18 refused. [Chapter 13](./full-text-search.md) uses a stored one
for search.

Both kinds see only their own row, through functions that always give the same
answer for the same input.[^generated] So nothing can have a generated `age`.

### What a transaction can see

At seven the operations screen says that 173 orders are open. A minute earlier
and a minute later it says 172, and 172 is right. The screen runs one query for
each status and adds them up. We can catch it in the act with two sessions:

```sql
-- session A
BEGIN;
SELECT count(*) FROM orders WHERE status = 'preparing';           -- 58

-- session B: a courier collects Bram's order
UPDATE orders SET status = 'picked_up', courier_id = 7 WHERE id = 999963;

-- session A
SELECT count(*) FROM orders WHERE status = 'picked_up';           -- 95
COMMIT;
```

With the 20 orders in `placed`, that's 173. Bram's order was counted twice, once
on each side of its journey. This is called _read skew_: two reads that are each
correct and don't belong together.

`BEGIN` alone didn't help, because of the _isolation level_. The default is read
committed, where every statement gets a fresh view of what is committed when it
starts.[^isolation] The transaction makes your writes stand or fall together. It
doesn't make your reads agree. For that, put the order back and ask for
repeatable read:

```sql
-- session B
UPDATE orders SET status = 'preparing', courier_id = NULL WHERE id = 999963;

-- session A
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT count(*) FROM orders WHERE status = 'preparing';           -- 58

-- session B
UPDATE orders SET status = 'picked_up', courier_id = 7 WHERE id = 999963;

-- session A
SELECT count(*) FROM orders WHERE status = 'picked_up';           -- 94
COMMIT;
UPDATE orders SET status = 'preparing', courier_id = NULL WHERE id = 999963;
```

Now the whole transaction looks at one moment, the one at which its first
statement ran.[^isolation] Use it for any report that is made of more than one
query. Or write one query with `count(*) FILTER`, as in
[chapter 2](./aggregation-windows-ctes.md).

### Two people, one more chair

Reads that disagree are embarrassing. Writes based on old reads lose data. Elif
Silva has reserved table 4 for four on Sunday:

```sql
INSERT INTO reservations
  (restaurant_id, table_no, user_id, party_size, during)
VALUES (1644, 4, 44, 4, '[2026-11-29 19:00+00, 2026-11-29 21:00+00)')
RETURNING id;                                                     -- 1
```

That afternoon she adds her grandmother in the app. In the same minute her
husband phones the restaurant to add _his_ grandmother, and Selma enters it on
her tablet. Both programs read the number, add one in their own code, and write
the result:

```sql
-- session A, the app
BEGIN;
SELECT party_size FROM reservations WHERE id = 1;                 -- 4

-- session B, the tablet
BEGIN;
SELECT party_size FROM reservations WHERE id = 1;                 -- 4

-- session A
UPDATE reservations SET party_size = 5 WHERE id = 1;
COMMIT;

-- session B
UPDATE reservations SET party_size = 5 WHERE id = 1;
COMMIT;
SELECT party_size FROM reservations WHERE id = 1;                 -- 5
```

Six people come to a table laid for five. That's a _lost update_, and no error
was raised anywhere. Set the row back to 4 and repeat it with both sessions in
repeatable read, and session B is stopped at its `UPDATE`:

```text
ERROR:  could not serialize access due to concurrent update
```

At this level you can't overwrite a row that somebody changed after your view of
the world was taken. The error means "start again", and the second try reads 5
and writes 6.

Don't reach for an isolation level when the arithmetic fits in the statement,
though. In read committed this is correct, and nobody has to retry:

```sql
UPDATE reservations SET party_size = party_size + 1 WHERE id = 1;
```

An `UPDATE` that finds its row locked waits, and at this level it then works on
the newest version. The higher levels give the second session the error from
above instead.[^isolation] When the decision is too complicated for SQL, read
the row with `SELECT … FOR UPDATE` in both sessions, so that the second one
waits before it reads.

### A rule about many rows

Selma's kitchen can start twelve dinners at once, and no more. Elif's six are in
for Sunday at seven, so there's room for six others. Two more guests ask, both
in repeatable read, since we've learned our lesson:

```sql
UPDATE reservations SET party_size = 6 WHERE id = 1;

-- sessions A and B, both
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT sum(party_size) FROM reservations
WHERE restaurant_id = 1644
  AND lower(during) = '2026-11-29 19:00+00';                      -- 6

-- session A: 6 + 4 is fine
INSERT INTO reservations
  (restaurant_id, table_no, user_id, party_size, during)
VALUES (1644, 7, 28386, 4, '[2026-11-29 19:00+00, 2026-11-29 21:00+00)');
COMMIT;

-- session B: 6 + 5 is fine
INSERT INTO reservations
  (restaurant_id, table_no, user_id, party_size, during)
VALUES (1644, 9, 82463, 5, '[2026-11-29 19:00+00, 2026-11-29 21:00+00)');
COMMIT;
```

Fifteen dinners. Nobody overwrote anything, because the sessions wrote two
different rows. Each one spoiled what the other had _read_. This is _write
skew_, and Selma's double booking on Saturday is a case of it.

Delete tables 7 and 9 and run it once more with `SERIALIZABLE` in both `BEGIN`s.
Everything goes the same way until session B inserts:

```text
ERROR:  could not serialize access due to read/write dependencies among
        transactions
HINT:  The transaction might succeed if retried.
```

Serializable promises that whatever commits could also have happened one
transaction after another. The fifteen dinners could not. If A had gone first, B
would have read 10, and five more is too many. If B had gone first, A would have
read 11, and there was no room for four. Postgres gets there by watching what
each transaction read, and it cancels one when the reads and writes form a
pattern that might not fit any order.[^ssi] The watching itself makes nobody
wait. The bill comes as the error above, a _serialization failure_, and the
promise holds only among transactions that are serializable themselves. An
import script in read committed goes around it.

| What goes wrong                         | Read committed | Repeatable read | Serializable |
| --------------------------------------- | -------------- | --------------- | ------------ |
| Dirty read: you see uncommitted data    | never          | never           | never        |
| Read skew: two reads don't fit together | **173 orders** | prevented       | prevented    |
| Phantom: the same query finds new rows  | possible       | prevented       | prevented    |
| Lost update: your write buries another  | **5 chairs**   | error, retry    | error, retry |
| Write skew: two writes break a rule     | possible       | **15 dinners**  | error, retry |

The bold entries are what our sessions saw. You can also ask for read
uncommitted, and Postgres will give you read committed.[^isolation]

> [!IMPORTANT]
> Isolation levels don't travel. The SQL standard lets phantoms through at
> repeatable read, and Postgres doesn't.[^isolation] Berenson and others showed
> as early as 1995 that the standard's definitions were ambiguous, and described
> the kind of isolation that Postgres now calls repeatable read.[^critique] On
> another database, repeat these experiments first.

### When to try again

Two error codes mean that a transaction did nothing wrong and may be repeated.
`40001` is the serialization failure. `40P01` is a _deadlock_. One session
updates order 999963 and then 999964, another does it the other way around, and
each ends up holding a row that the other one wants.

Now they wait in a circle. After a second in the queue, by default, a session
checks for that, and Postgres ends one of the transactions.[^deadlock] The cure
is to touch rows in the same order everywhere. Sort the ids before you update
them, and this circle can't form.

Retry the whole transaction, including the reads and every decision that came
out of them.[^retry] That's why `pg.InTx` takes a function: it can run it again
from the top. The error can also come late. Let both sessions insert their
dinners before either commits, and B hears about it only at its `COMMIT`. Code
that ignores the error of its commit is broken at this level.

### Code that lives in the database

You may have wondered who wrote the price history. We changed `menu_items`, and
`menu_prices` had two rows for the ayran. A _trigger_ did it, a function that
Postgres calls when a row is written:

```sql
CREATE FUNCTION record_menu_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
DECLARE
  changed_at timestamptz := clock_timestamp();
  valid_until timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.price = OLD.price THEN
    RETURN NULL;
  END IF;

  UPDATE menu_prices
  SET valid_during = tstzrange(lower(valid_during), changed_at)
  WHERE menu_item_id = NEW.id AND valid_during @> changed_at
  RETURNING WITH (OLD AS was) upper(was.valid_during) INTO valid_until;

  INSERT INTO menu_prices (menu_item_id, price, valid_during)
  VALUES (NEW.id, NEW.price, tstzrange(changed_at, valid_until));
  RETURN NULL;
END;
$$;

CREATE TRIGGER menu_items_price_history
  AFTER INSERT OR UPDATE OF price ON menu_items
  FOR EACH ROW EXECUTE FUNCTION record_menu_price();
```

It uses `clock_timestamp()` because `now()` is the start of the transaction. Two
people may change the same price, and the one who had to wait can have started
first. With `now()`, her price would begin before the one it replaces. The new
row ends where the old one did, so a price that is planned for Christmas stays
planned. (`OLD` already means something in a trigger, so `RETURNING` calls its
own one `was` here.) `SECURITY DEFINER` lets the trigger write the history for a
user who may not touch that table, and the fixed `search_path` makes sure it
finds ours.

The trigger caught the `MERGE`, and it will catch the support tool and whatever
is written next year. It runs in the same transaction as the write, so there's
no price without its history.[^trigger] That's when a trigger is justified. The
rule must hold whoever writes, and the work is small and stays in this database.

What you pay is that nobody sees it. One price costs 30 microseconds more, and
that goes unnoticed. All 40,000 at once take 1.3 seconds instead of 0.14. The
person wondering why will look at their `UPDATE` for a long time before they
think of `\d menu_items`. So don't put a business process in triggers. A chain
in which an order updates a stock that inserts a job that updates an order is a
program that no one can read.

Views, functions, and procedures are easier to live with:

| Object    | What it is                             | Use it for                                          |
| --------- | -------------------------------------- | --------------------------------------------------- |
| View      | A query with a name                    | A stable interface while the tables below change    |
| Function  | Code you call inside a query           | An expression that many queries share, and triggers |
| Procedure | Code you `CALL`, and it may commit     | Long maintenance work in small transactions         |
| Trigger   | A function that Postgres calls for you | A rule that must hold for every writer              |

A function can't commit halfway, and a procedure can.[^procedure] You'll see why
that's useful in a moment. For everything that is plain business logic, a Go
function is easier to test, to review, and to roll back on a Friday.

### Changing a table that is in use

On Tuesday at ten past twelve, Kofi deploys a migration that adds a `gift_note`
column to `orders`. It took one millisecond on the staging server. In
production, checkout stops, and stays down for nine minutes until Ines finds the
statement and cancels it. It wasn't slow. It never ran.

You can have the same Tuesday with three sessions:

```sql
-- session A: a report, still in its transaction
BEGIN;
SELECT count(*) FROM orders;

-- session B: the migration
ALTER TABLE orders ADD COLUMN gift_note text;

-- session C: how is Bram's order doing?
SELECT status FROM orders WHERE id = 999963;
```

Only A gets an answer. Open a fourth session and ask who is waiting for whom:

```sql
SELECT pid, pg_blocking_pids(pid) AS waits_for, state, query
FROM pg_stat_activity
WHERE datname = 'delivery' AND pid <> pg_backend_pid()
ORDER BY query_start;
```

```text
 pid  | waits_for |        state        |                 query
------+-----------+---------------------+---------------------------------------
 5451 | {}        | idle in transaction | SELECT count(*) FROM orders;
 5457 | {5451}    | active              | ALTER TABLE orders ADD COLUMN gift...
 5463 | {5457}    | active              | SELECT status FROM orders WHERE id...
```

Reading a table takes the weakest lock there is, and two readers never get in
each other's way. `ALTER TABLE` mostly takes the strongest, `ACCESS EXCLUSIVE`,
which conflicts with everything, a plain `SELECT` included.[^locks] So it waits
for the report. Session C has no quarrel with the report at all. But its request
conflicts with the `ALTER TABLE` ahead of it in the queue, so it has to wait its
turn.[^blocking]

```mermaid
flowchart LR
  accTitle: The lock queue on the orders table
  accDescr: A report holds a weak lock on orders. ALTER TABLE waits for the report. Every new query on orders waits for ALTER TABLE.
  R["Report<br/>holds a read lock"] --> A["ALTER TABLE<br/>waits for the report"]
  A --> Q1["Checkout<br/>waits for ALTER TABLE"]
  A --> Q2["Order status<br/>waits for ALTER TABLE"]
```

_Figure: The migration has not started yet, and it already blocks everyone who
arrives after it._

You can't make the report shorter, but you can refuse to stand in line. Cancel B
with Ctrl-C, leave the report open, and try again:

```sql
SET lock_timeout = '1s';
ALTER TABLE orders ADD COLUMN gift_note text;
```

```text
ERROR:  canceling statement due to lock timeout
```

After a second the statement gives up and the queue behind it clears. (Commit A
now, too.) Let your migration tool wait a little and try again, until it finds a
gap between reports. Set this for every `ALTER TABLE`, in the migration's own
session. The manual advises against putting it in `postgresql.conf`, where it
would apply to all sessions.[^lock-timeout]

#### Check the old rows later

Getting the lock is half of it. The other half is how long you keep it. A new
check constraint has to read every existing row, and by default it does so while
holding `ACCESS EXCLUSIVE`. Split it into two steps:[^alter]

```sql
RESET lock_timeout;
ALTER TABLE orders DROP COLUMN IF EXISTS gift_note;

BEGIN;
ALTER TABLE orders ADD CONSTRAINT orders_total_covers_fee
  CHECK (total >= delivery_fee) NOT VALID;
SELECT mode FROM pg_locks WHERE pid = pg_backend_pid()
  AND relation = 'orders'::regclass;                  -- AccessExclusiveLock
COMMIT;

BEGIN;
ALTER TABLE orders VALIDATE CONSTRAINT orders_total_covers_fee;
SELECT mode FROM pg_locks WHERE pid = pg_backend_pid()
  AND relation = 'orders'::regclass;             -- ShareUpdateExclusiveLock
COMMIT;

ALTER TABLE orders DROP CONSTRAINT orders_total_covers_fee;
```

The first step applies the rule to new writes and reads nothing. The second
reads the million old rows under a lock that lets others read and write. Commit
in between, or you hold the strong lock through the scan after all. This works
for checks, foreign keys, and since 18 also for `NOT NULL`.[^pg18][^alter]

#### An index without the lock

`CREATE INDEX` lets others read and stops them from writing until it's done. Add
`CONCURRENTLY` and they can write, at the price of a second pass over the table
and some waiting for older transactions.[^create-index] It also can't run inside
a transaction, which many migration tools open for you without asking. And it
can fail halfway.

One way to make it fail is the `lock_timeout` you've just learned to set. The
wait for older transactions counts, and a timeout there leaves a broken index
behind. So reset it before you build an index this way. Another way is an index
that can't work. Try that on a copy:

```sql
CREATE TABLE orders_copy AS TABLE orders;
ALTER TABLE orders_copy ADD PRIMARY KEY (id);
CREATE UNIQUE INDEX CONCURRENTLY orders_copy_user_idx
  ON orders_copy (user_id);
SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
```

```text
ERROR:  could not create unique index "orders_copy_user_idx"
DETAIL:  Key (user_id)=(67741) is duplicated.

      indexrelid
----------------------
 orders_copy_user_idx
```

The failed index is still there. Queries ignore it, and depending on when it
failed, writes may keep paying for it.[^create-index] End each deployment with
that last query, and drop what it finds.

#### Fill a column in small bites

Adding a column is instant, as long as its default is one value for all
rows.[^alter] Filling it with something different for each row isn't. One
`UPDATE` over a million orders locks each row it has touched until the very end.
A courier who wants to mark order 12 as delivered waits for order 1,000,000.

This is the job for a procedure. It updates a slice, commits, and takes the
next. Work like this is called a _backfill_:

```sql
ALTER TABLE orders_copy ADD COLUMN state_id smallint;

CREATE PROCEDURE fill_state(batch int) LANGUAGE plpgsql AS $$
DECLARE
  done_to bigint := 0;
  last_id bigint := (SELECT max(id) FROM orders_copy);
BEGIN
  WHILE done_to < last_id LOOP
    UPDATE orders_copy
    SET state_id = array_position(
      '{placed,preparing,picked_up,delivered,cancelled}', status)
    WHERE id > done_to AND id <= done_to + batch AND state_id IS NULL;
    COMMIT;
    done_to := done_to + batch;
  END LOOP;
END;
$$;

CALL fill_state(10000);
SELECT count(*) FILTER (WHERE state_id IS NULL) AS missing,
       count(DISTINCT xmin::text) AS transactions
FROM orders_copy;
```

```text
 missing | transactions
---------+--------------
       0 |          100
```

A hundred short transactions, and no row was locked for longer than one of them.
If the procedure is interrupted, call it again, and `state_id IS NULL` skips
what is done. `CALL` it outside a transaction, or the first `COMMIT` is an
error. Check what your migration tool does here, too.

The backfill is the middle of a longer dance. First add the new column and
deploy code that writes both. If you filled the old rows before that, an order
placed a minute later by the old code would have nothing in the new column. Then
fill the old rows, and switch the readers. Only when no running version of the
code reads the old column do you drop it. That's four deployments where one
would be more satisfying, and at every point in between you can stop or go back.
The mini-project makes you do it with a writer running.

```sql
DROP PROCEDURE fill_state;
DROP TABLE orders_copy;
```

## Worked example

Back to Selma. The givens are the ones you know: a table seats one party at a
time, parties stay for a while, and guests press the button whenever they like.
We'll close the race in three ways that all work, and then choose.

### Step 1: make it happen again

A race you can't reproduce is a race you can't claim to have fixed. The command
[`cmd/race`](./code/cmd/race/main.go) lets twenty guests ask for table 4 on New
Year's Eve at the same moment. It empties `reservations`, takes the constraint
off for the versions that must do without it, and puts it back at the end. These
are the first lines of its output:

```text
$ go run ./cmd/race
20 guests, 1 table(s)
                     confirmed  taken failed  tries
look, then write            12      8      0     20
```

Twelve parties have a confirmation for one table. Our connection pool has twelve
connections, so twelve guests looked before the first one wrote.

Remove the call to `warmUp` in that program, and the bug mostly hides. In three
of our four runs the same code confirmed exactly one guest, and in the other one
three. The pool then has to open its connections first, and one guest is usually
finished before the next has connected. This is how the original test passed.

### Step 2: take turns

If the trouble is that two guests look at the same time, make them queue. The
instinct is to lock the reservation with `SELECT … FOR UPDATE`. But there's no
reservation yet, and a lock on zero rows locks nothing. You need a row that
exists, and the restaurant has one:

```go
_, err := tx.Exec(ctx,
	`SELECT FROM restaurants WHERE id = $1 FOR NO KEY UPDATE`,
	b.RestaurantID)
```

Look at the words at the end. Every new order has a foreign key to its
restaurant. To check it, Postgres takes a light lock on that row, called
`FOR KEY SHARE`. `FOR UPDATE` conflicts with it, and `FOR NO KEY UPDATE`
doesn't.[^locks] With the wrong one, taking a reservation stops the restaurant
from receiving orders. We tried it, and the order waited until its
`lock_timeout`.

With the lock in place, one guest gets the table and nineteen are told that it's
taken. The version is correct and easy to understand. It has two weaknesses.
Reservations for table 4 and table 9 now wait for each other. And the rule holds
only as long as everyone who ever writes a reservation remembers the lock.

### Step 3: let Postgres notice

The second fix changes one line of the original. The look and the write stay as
they were, and the transaction becomes serializable:

```go
opts := pgx.TxOptions{IsoLevel: pgx.Serializable}
return pg.InTx(ctx, pool, opts, func(tx pgx.Tx) error {
	return lookThenWrite(ctx, tx, b)
})
```

```text
20 guests, 1 table(s)
                     confirmed  taken failed  tries
lock the restaurant          1     19      0     20
serializable                 1     19      0     33

20 guests, 20 table(s)
                     confirmed  taken failed  tries
lock the restaurant         20      0      0     20
serializable                20      0      0     46
```

One confirmation again, and the last column shows what it took. Thirteen of the
33 attempts were thrown away and repeated.

Now read the last line. Twenty guests asked for twenty _different_ tables, and
nobody was in anyone's way. It still took 46 tries. Without the constraint
there's no index to help, so Postgres reads the whole table to look for one
reservation. A transaction that has read the whole table conflicts with every
other serializable transaction that writes to it.[^isolation]

These numbers move around a lot. On a busy machine we needed 84 tries, and eight
guests got an error for a free table, because `InTx` gives up after five
attempts. An index helps, but you can never leave out the retry, or a plan for
when it runs out.

### Step 4: let the table decide

Both versions so far repair the code that asks. The third one tells the database
the rule. The first idea is usually a unique constraint on the table and the
starting time, and it would have saved Selma's Saturday. It wouldn't have saved
the next one, when the Petrovs ask for 19:30:

```text Two parties at table 4: Petrov from 19:30 to 21:30, Silva from 20:00 to 22:00
             19:00     19:30     20:00     20:30     21:00     21:30     22:00
               │         │         │         │         │         │         │
  Petrov       │         ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓          │
  Silva        │         │         ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓
               │         │         │         │         │         │         │
```

_Figure: The starting times differ, so a unique constraint is satisfied. The
guests are not._

What we mean is that no two confirmed reservations may have the same restaurant,
the same table, and times that overlap. An _exclusion constraint_ says it in
almost those words:

```sql
ALTER TABLE reservations ADD CONSTRAINT reservations_no_overlap
EXCLUDE USING gist (
  restaurant_id WITH =,
  table_no      WITH =,
  during        WITH &&
) WHERE (status = 'confirmed');
```

You give it a list of columns, each with an operator. Two rows are in conflict
when every operator says yes, and the constraint refuses the second one.[^check]
`&&` means "overlaps". In the drawing, the Petrovs and the Silvas want the same
table in the same restaurant, and their times share ninety minutes. All three
operators say yes, so whoever comes second is refused. Put the Petrovs at table
9, and one operator says no. Then both rows go in.

The `WHERE` lets a cancelled reservation stay in the table without blocking
anyone. The ranges are written `[start, end)`, with the end left out. So a party
that leaves at 21:30 and one that arrives at 21:30 get along.

It works through a GiST index, the kind that can search for overlaps. For plain
numbers, GiST needs the bundled extension `btree_gist`.[^btree-gist] The schema
file has already created both the extension and the constraint, so there's
nothing to run here.

The Go code gets shorter, because the look is gone:

```go
tag, err := pool.Exec(ctx, `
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
```

You could also insert without `ON CONFLICT` and look for error code `23P01`. The
answer is right, and on a popular evening it's slow. Unlike a unique index, an
exclusion constraint writes its entry first and searches for conflicts
afterwards. Two guests at the same instant find each other's entry, each waits
for the other, and that's a deadlock. A comment in the source of Postgres
describes this and calls it fairly harmless. It also explains how `ON CONFLICT`
avoids it.[^exec-indexing]

"Harmless" depends on how often it happens, since each one costs a second of
waiting. We let eight clients fight over three tables for ten seconds:

```sh
docker compose exec db pgbench -U delivery -n -c 8 -T 10 \
  --failures-detailed -f /code/writing/book-plain.sql delivery
docker compose exec db pgbench -U delivery -n -c 8 -T 10 \
  --failures-detailed -f /code/writing/book-on-conflict.sql delivery
```

| Statement                         | Transactions in 10 s | Deadlocks |
| --------------------------------- | -------------------- | --------- |
| `INSERT`                          | 38                   | 9         |
| `INSERT … ON CONFLICT DO NOTHING` | 35,602               | 0         |

That's the worst case, built on purpose. But New Year's Eve at a good restaurant
is built the same way.

### Step 5: choose

Take the constraint. It needs no retry, guests at different tables don't wait
for each other, and it's the least code. It's also the only one that still holds
when somebody writes to the table without having read this chapter.

It has a limit, though. An exclusion constraint compares two rows at a time.
Selma's other rule, twelve dinners at once, is a sum over many rows, and no
constraint in Postgres can state it. For that one you need step 2 or step 3, and
exercise 10 asks you to build it. The constraint also doesn't know which tables
exist. Ask it for table 400, and it'll happily confirm.

## Trade-offs and failure modes

Every rule is work at write time. We loaded the same 100,000 reservations into
five tables, one with no constraint and four with one kind each, using
[`constraint-cost.sql`](./code/writing/constraint-cost.sql):

```chart
type: bar
title: Time to insert 100,000 rows with one kind of constraint
subtitle: Median of three runs, one INSERT … SELECT in random order
unit: " ms"
labels: ["No constraint", "CHECK", "UNIQUE", "FOREIGN KEY", "EXCLUDE"]
series:
  - name: Time
    values: [31, 40, 145, 232, 778]
source: Our run of `code/writing/constraint-cost.sql`, PostgreSQL 18.7 in Docker on an Apple M4 Pro.
```

_Figure: A check is nearly free, and an exclusion constraint costs about 25
times the bare insert._

The most expensive bar works out at 8 microseconds a row. For reservations
that's nothing. For courier positions, think about it first. Leaving out a rule
because "the application takes care of that" is how Selma got her second couple.

A refused row also has a price inside a transaction. After any error, Postgres
rejects every further statement until you roll back.[^savepoint] If you insert
an order and then hit a duplicate review, the order is gone too. `ON CONFLICT`
avoids the error in the first place, so prefer it to catching one. Where that
isn't possible, `tx.Begin` in pgx gives you a savepoint, and only that part is
lost.

Constraint errors aren't written for customers either. Map the names you expect,
such as `orders_delivered_after_placed`, to a sentence a person can use, and let
the others surface as bugs.

An exclusion constraint is best added while the table is young. It can't be
`NOT VALID`, so adding it to a large table means building its index under
`ACCESS EXCLUSIVE`.[^alter] It also fails if there's already a double booking,
and then you have some phone calls to make before the migration can run.

## Tips and tricks

| Migration step                        | Safe on a busy table?               | Do this                                                             |
| ------------------------------------- | ----------------------------------- | ------------------------------------------------------------------- |
| Add a column, with a constant default | yes                                 | Set `lock_timeout` anyway                                           |
| Add a column with a random default    | no, it rewrites                     | Add it empty, set the default, backfill                             |
| Add a stored generated column         | no, it rewrites                     | Use a virtual one if you don't need an index                        |
| Make a column `NOT NULL`              | no, it scans                        | `ADD CONSTRAINT … NOT NULL … NOT VALID`, then validate              |
| Add a check or a foreign key          | no, it scans                        | `NOT VALID`, commit, then `VALIDATE`                                |
| Add a unique constraint               | no, it builds an index              | `CREATE UNIQUE INDEX CONCURRENTLY`, then `ADD … UNIQUE USING INDEX` |
| Change `text` to `varchar(20)`        | no, it rewrites                     | Keep `text` and add a check on the length                           |
| Change `bigint` to `integer`          | no, it rewrites                     | New column, backfill, switch. Or leave it                           |
| Rename a column                       | instant, and it breaks running code | Add the new one, write both, drop the old one later                 |
| Drop a column                         | instant, and it breaks running code | Deploy the code that no longer reads it first                       |

We tested which of these rewrite the table with `pg_relation_filenode`, which
changes when they do. Do the same on a copy before a migration you aren't sure
about.

## Cheat sheet

**Which constraint?**

| The rule                               | Tool                                              |
| -------------------------------------- | ------------------------------------------------- |
| One row must make sense by itself      | `CHECK`, and think about null                     |
| No two rows may be equal               | `UNIQUE`, or `UNIQUE NULLS NOT DISTINCT`          |
| Only one of some of the rows           | `CREATE UNIQUE INDEX … WHERE …`                   |
| No two rows may overlap                | `EXCLUDE USING gist (… WITH &&)`                  |
| One version at a time, over time       | `PRIMARY KEY (id, valid_during WITHOUT OVERLAPS)` |
| It must exist over there               | `REFERENCES`, or `PERIOD` for a stretch of time   |
| True only once the transaction is done | `DEFERRABLE INITIALLY DEFERRED`                   |
| A sum or a count over many rows        | Serializable with a retry, or lock a parent row   |

**Which isolation level?**

| You are doing                          | Use                                |
| -------------------------------------- | ---------------------------------- |
| One statement at a time                | Read committed, the default        |
| Adding to a number                     | `SET n = n + 1`, in read committed |
| Several reads that must agree          | Repeatable read, `READ ONLY`       |
| Read, decide in Go, write the same row | `SELECT … FOR UPDATE`              |
| Read many rows, decide, write another  | Serializable, and retry on `40001` |

**Which lock does it take?** From the documentation, and checked in
`pg_locks`:[^alter][^locks]

| Command                                                      | Lock                     | Others can     |
| ------------------------------------------------------------ | ------------------------ | -------------- |
| `SELECT`                                                     | `ACCESS SHARE`           | read and write |
| `INSERT`, `UPDATE`, `DELETE`, `MERGE`                        | `ROW EXCLUSIVE`          | read and write |
| `VALIDATE CONSTRAINT`, `CREATE INDEX CONCURRENTLY`, `VACUUM` | `SHARE UPDATE EXCLUSIVE` | read and write |
| `CREATE INDEX`                                               | `SHARE`                  | only read      |
| `ADD FOREIGN KEY` (on both tables), `CREATE TRIGGER`         | `SHARE ROW EXCLUSIVE`    | only read      |
| Most other `ALTER TABLE`, `DROP`, `TRUNCATE`                 | `ACCESS EXCLUSIVE`       | do nothing     |

**Every migration:** set `lock_timeout`, except for `CREATE INDEX CONCURRENTLY`.
Take one strong lock per transaction, retry with a pause, and look for
`NOT indisvalid` at the end.

## Self-check

Answers are in [appendix A](./solutions.md).

1. The reservation code ran inside a transaction. Why didn't that prevent the
   double booking, and would repeatable read have?
2. `INSERT … ON CONFLICT DO NOTHING RETURNING id` gives you no row. Name two
   ways to get the id, and what each costs.
3. `order_items.unit_price` and `orders.total` both repeat something. Which of
   the two is denormalization, and what would you check before doing it again?
4. A check constraint says `CHECK (percent_off <= 50)`. Which value gets in that
   you didn't mean to allow?
5. An `ALTER TABLE` that needs one millisecond takes a site down for nine
   minutes. What was it doing, and which single setting would have helped?
6. All your reservations go through a serializable transaction. Then a nightly
   import inserts some in read committed. What do you still know about the rule?

## Exercises

Reset your database, load `writing/schema.sql`, and begin.

1. **Easy.** Insert a review for order 994508, repeat it five times with
   `DO NOTHING`, and then insert one for order 993574. Explain the ids.
2. **Easy.** Write the rule "an order has a `delivered_at` if, and only if, it
   is delivered" as one check constraint. Does the seed obey it? Try it in a
   transaction that you roll back.
3. **Easy.** An app forgets to send an end time and reserves
   `tstzrange('2026-12-05 20:00+00', NULL)`. Find out what this does to the
   table for the rest of its life. Then add a check that reservations last
   between half an hour and four hours, and make sure that this one is refused.
4. **Medium.** Repair this. A restaurant's price list has the ayran on it twice,
   at 3.50 and further down at 3.80. Run the `MERGE` from this chapter against
   such a list and read the error. Change it so that the last line of the file
   wins.
5. **Medium.** Two parties at eight o'clock want to swap tables 4 and 5. Try it
   with one `UPDATE`. Then do it in one transaction without touching the
   constraint, and say why you wouldn't make the constraint deferrable.
6. **Medium.** Schedule a Christmas price: the ayran costs 1.00 from 24 to 26
   December 2027 and its normal price before and after. You'll need more than
   one statement.
7. **Medium.** This migration took a shop offline. Rewrite it for a busy
   `orders` table, and say what each original line would have locked and for how
   long.

   ```sql
   BEGIN;
   ALTER TABLE orders ADD COLUMN source text;
   UPDATE orders SET source = 'app';
   ALTER TABLE orders ALTER COLUMN source SET NOT NULL;
   CREATE INDEX orders_source_idx ON orders (source);
   COMMIT;
   ```

8. **Medium.** This one is green in every environment, and the rule it adds
   doesn't exist in production. The first run was interrupted, and the tool ran
   it again. Work out what happened, repair it, and add the check that would
   have caught it.

   ```sql
   CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS menu_items_name_idx
     ON menu_items (restaurant_id, name);
   ```

9. **Medium.** Write `StorePositions` without a temporary table, with one
   `INSERT … SELECT` from `unnest` over four Go slices. Add it to
   `cmd/load-positions` and compare.
10. **Hard.** Selma's kitchen starts at most twelve dinners at the same time.
    Write a Go function that keeps this rule and the one about tables, and prove
    it with twenty guests who arrive together.
11. **Hard.** Enforce in the database that `orders.total` equals the items plus
    the fee. The items are inserted after the order, so the check has to wait
    for the commit. Then measure what it does to an insert of 10,000 orders.
12. **Hard.** Drop `reservations_no_overlap`, as `cmd/race` does. Open a
    serializable transaction, look for a free table as the code in this chapter
    does, and find your `SIReadLock` in `pg_locks`. Then put the constraint
    back, add 50,000 reservations at all restaurants, run `ANALYZE`, and look
    again. Use what you see to explain the retries for twenty different tables.

## Mini-project

`orders.status` is text with a check, and the restaurants want two more states:
"accepted", and "ready for pickup". They also want to know which states count as
open, which today is written into every query that asks. Move the orders to a
table `order_states (id smallint, name text, is_open boolean)` and a column
`orders.state_id`, without stopping the platform.

The platform is [`writer.sql`](./code/writing/writer.sql). It places orders and
moves them along. Keep it running from before your first step until after your
last:

```sh
docker compose exec db pgbench -U delivery -n -c 4 -T 600 -P 5 \
  -f /code/writing/writer.sql delivery
```

You may not change the writer until the last phase, because in real life old and
new code run side by side. So for a while the database has to keep both columns
in step, whoever writes.

You're done when all of this is true:

- The writer reported no failed transaction, and no five-second interval in
  which it stood still.
- This returns 0, also while the writer runs:

  ```sql
  SELECT count(*) FROM orders AS o
  LEFT JOIN order_states AS s ON s.id = o.state_id
  WHERE s.name IS DISTINCT FROM o.status;
  ```

- `state_id` is `NOT NULL` and has a validated foreign key.
- `SELECT count(*) FROM pg_constraint WHERE NOT convalidated` returns 0, and so
  does `SELECT count(*) FROM pg_index WHERE NOT indisvalid`.

As a stretch goal, keep a transaction open in another session that has read
`orders`, and run your migration again from the start. It should wait politely,
give up, and try again, and the writer shouldn't notice.

## Sources

[^returning]:
    PostgreSQL Global Development Group,
    [_Returning Data from Modified Rows_](https://www.postgresql.org/docs/18/dml-returning.html),
    PostgreSQL 18 Documentation, 2025.

[^insert]:
    PostgreSQL Global Development Group,
    [_INSERT_](https://www.postgresql.org/docs/18/sql-insert.html), section "ON
    CONFLICT Clause", PostgreSQL 18 Documentation, 2025.

[^sequence]:
    PostgreSQL Global Development Group,
    [_Sequence Manipulation Functions_](https://www.postgresql.org/docs/18/functions-sequence.html),
    PostgreSQL 18 Documentation, 2025.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^copy]:
    PostgreSQL Global Development Group,
    [_COPY_](https://www.postgresql.org/docs/18/sql-copy.html), PostgreSQL 18
    Documentation, 2025.

[^merge]:
    PostgreSQL Global Development Group,
    [_MERGE_](https://www.postgresql.org/docs/18/sql-merge.html), section
    "Notes", PostgreSQL 18 Documentation, 2025.

[^kent]:
    William Kent,
    [_A Simple Guide to Five Normal Forms in Relational Database Theory_](https://www.bkent.net/Doc/simple5.htm),
    Communications of the ACM 26(2), 1983.

[^check]:
    PostgreSQL Global Development Group,
    [_Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html),
    PostgreSQL 18 Documentation, 2025.

[^temporal]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html),
    entries "UNIQUE" and "REFERENCES", PostgreSQL 18 Documentation, 2025.

[^deferrable]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html),
    entries "DEFERRABLE" and "REFERENCES", and "Non-Deferred Uniqueness
    Constraints", PostgreSQL 18 Documentation, 2025.

[^pg18]:
    PostgreSQL Global Development Group,
    [_Release 18_](https://www.postgresql.org/docs/18/release-18.html),
    PostgreSQL 18 Documentation, 2025.

[^rfc9562]:
    Kyzer R. Davis, Brad Peabody, and Paul Leach,
    [_RFC 9562: Universally Unique IDentifiers (UUIDs)_](https://www.rfc-editor.org/rfc/rfc9562.html),
    section 2.1, IETF, 2024.

[^identity]:
    PostgreSQL Global Development Group,
    [_Identity Columns_](https://www.postgresql.org/docs/18/ddl-identity-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^generated]:
    PostgreSQL Global Development Group,
    [_Generated Columns_](https://www.postgresql.org/docs/18/ddl-generated-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^isolation]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation_](https://www.postgresql.org/docs/18/transaction-iso.html),
    PostgreSQL 18 Documentation, 2025.

[^ssi]:
    Dan R. K. Ports and Kevin Grittner,
    [_Serializable Snapshot Isolation in PostgreSQL_](https://arxiv.org/abs/1208.4179),
    Proceedings of the VLDB Endowment 5(12), 2012.

[^critique]:
    Hal Berenson, Phil Bernstein, Jim Gray, Jim Melton, Elizabeth O'Neil, and
    Patrick O'Neil,
    [_A Critique of ANSI SQL Isolation Levels_](https://arxiv.org/abs/cs/0701157),
    ACM SIGMOD, 1995.

[^savepoint]:
    PostgreSQL Global Development Group,
    [_Transactions_](https://www.postgresql.org/docs/18/tutorial-transactions.html),
    PostgreSQL 18 Documentation, 2025.

[^deadlock]:
    PostgreSQL Global Development Group,
    [_Lock Management_](https://www.postgresql.org/docs/18/runtime-config-locks.html),
    entry "deadlock_timeout", PostgreSQL 18 Documentation, 2025.

[^retry]:
    PostgreSQL Global Development Group,
    [_Serialization Failure Handling_](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html),
    PostgreSQL 18 Documentation, 2025.

[^trigger]:
    PostgreSQL Global Development Group,
    [_Overview of Trigger Behavior_](https://www.postgresql.org/docs/18/trigger-definition.html),
    PostgreSQL 18 Documentation, 2025.

[^procedure]:
    PostgreSQL Global Development Group,
    [_User-Defined Procedures_](https://www.postgresql.org/docs/18/xproc.html),
    PostgreSQL 18 Documentation, 2025.

[^locks]:
    PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 Documentation, 2025.

[^blocking]:
    PostgreSQL Global Development Group,
    [_System Information Functions_](https://www.postgresql.org/docs/18/functions-info.html),
    entry "pg_blocking_pids", PostgreSQL 18 Documentation, 2025.

[^lock-timeout]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    entry "lock_timeout", PostgreSQL 18 Documentation, 2025.

[^alter]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    PostgreSQL 18 Documentation, 2025.

[^create-index]:
    PostgreSQL Global Development Group,
    [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html),
    section "Building Indexes Concurrently", PostgreSQL 18 Documentation, 2025.

[^btree-gist]:
    PostgreSQL Global Development Group,
    [_btree_gist_](https://www.postgresql.org/docs/18/btree-gist.html),
    PostgreSQL 18 Documentation, 2025.

[^exec-indexing]:
    PostgreSQL Global Development Group,
    [_execIndexing.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/executor/execIndexing.c),
    comment at the top of the file, PostgreSQL 18 source code, 2025.

## Further reading

- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026. The chapter on transactions explains the
  anomalies without tying them to one product.
- Dan Ports and Kevin Grittner's paper, cited above, for how Postgres can be
  serializable without making readers wait.
- William Kent's guide, also cited above. Six pages from 1983, and still the
  shortest cure for a confusing schema.
- Jimmy Angelakos, _PostgreSQL Mistakes and How to Avoid Them_, Manning, 2025,
  for more ways to get types, constraints, and migrations wrong.
- The handbook's entries on
  [transactions](../../system-design/core-concepts/transactions.md) and
  [serializability](../../system-design/concurrency-and-transactions/serializability.md),
  for the same ideas outside Postgres.
