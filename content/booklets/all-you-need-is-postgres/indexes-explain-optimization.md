---
title: Indexes, EXPLAIN and optimization
summary:
  How to read a query plan, choose the index that fits, and make a slow query
  fast, with fourteen rewrites measured before and after.
type: chapter
status: reviewed
tags: [postgresql, indexing, performance, query-planning]
last-verified: 2026-12-30
chapter: 4
terms:
  EXPLAIN: "#ask-postgres-what-it-did"
  buffers: "#ask-postgres-what-it-did"
  loops: "#one-word-explains-the-ticket"
  sequential scan: "#why-it-ignores-your-index"
  bitmap scan: "#why-it-ignores-your-index"
  multicolumn index: "#the-order-of-the-columns"
  skip scan: "#when-the-first-column-is-missing"
  covering index: "#an-index-that-answers-alone"
  index-only scan: "#an-index-that-answers-alone"
  partial index: "#an-index-on-the-172-rows-that-matter"
  BRIN: "#five-shapes-besides-the-b-tree"
  GIN: "#five-shapes-besides-the-b-tree"
  GiST: "#five-shapes-besides-the-b-tree"
  nested loop: "#three-ways-to-join"
  hash join: "#three-ways-to-join"
  merge join: "#three-ways-to-join"
  extended statistics: "#what-the-planner-believes"
  selectivity: "#what-the-planner-believes"
  pg_stat_statements: "#find-the-query-first"
  auto_explain: "#find-the-query-first"
  generic plan: "#five-good-runs-and-then-a-bad-one"
  sargable: "#the-index-cant-see-your-column"
  expression index: "#the-index-cant-see-your-column"
  N+1 query: "#it-does-the-same-work-again"
---

# Indexes, EXPLAIN and optimization

## TL;DR

- `EXPLAIN ANALYZE` runs the statement and shows what each step did. Read the
  pages before the milliseconds, and multiply time and rows by `loops`.
- In an index on several columns, put the columns you compare with `=` first and
  the one you sort or range over after them.
- Slow queries usually have a boring reason. A function hides the column, the
  query reads far more than it returns, or it does one small thing thousands of
  times.
- When estimated and actual rows differ by a factor of ten or more, fix what the
  planner believes before you fight what it chose.
- Every index is paid for on every insert. Keep the ones that a real query uses.

## Why it matters

The ticket is four months old, and three engineers have closed it. "Order
history is slow," it says. Below that, three times, in three different moods:
cannot reproduce.

It was opened by Greta, who runs the front desk of an accounting firm and orders
lunch for the whole office. To the platform she is user 1, an account that still
carries her predecessor's name. Each engineer who picked up the ticket logged
in, opened their own order history, and saw it appear at once. Each of them has
about eight orders. Greta has 3,122.

The page shows the last twenty orders, and numbers them, because somebody in
marketing liked the idea of "your 100th order". There is an index on the user,
which a careful colleague added in the first week:

```sql
CREATE INDEX orders_user_idx ON orders (user_id);
```

And this is the query behind the page:

```sql
SELECT o.id, o.placed_at, r.name, o.total,
       (SELECT count(*) FROM orders AS earlier
        WHERE earlier.user_id = o.user_id
          AND earlier.placed_at <= o.placed_at) AS order_no
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.user_id = 14571
ORDER BY order_no DESC
LIMIT 20;
```

User 14571 is Bram Visser, with eleven orders. His page takes a fifth of a
millisecond. Put a 1 where the 14571 is, and it takes two and a half seconds.
(All times in this chapter are from an Apple M4 Pro with Postgres 18.7 in
Docker, with the data already in memory.) Nothing is broken. The table, the
index, and the query are the same. One customer has 284 times as many orders as
the other, and waits about 13,000 times as long.

Two and a half seconds is one query on an idle laptop. On a Friday evening, with
a few such offices reloading, it's a processor core each. So this chapter is
about seeing what Greta sees, and then about the ways that a query gets into
this state.

## How it works

### Ask Postgres what it did

SQL says what you want and leaves the how to the _planner_, the part of Postgres
that turns a query into a tree of steps. `EXPLAIN` prints that tree. With
`ANALYZE`, Postgres also runs the query and writes down what each step really
did.[^explain] Put those two words in front of Bram's query, and with the less
interesting lines removed, you get this:

```text
 Limit (... rows=16 ...) (actual time=0.180..0.181 rows=11.00 loops=1)
   Buffers: shared hit=191
   ->  Sort (... rows=11.00 loops=1)
         Sort Key: ((SubPlan 1)) DESC
         ->  Hash Join (... rows=11.00 loops=1)
               Hash Cond: (o.restaurant_id = r.id)
               ->  Bitmap Heap Scan on orders o (... rows=11.00 loops=1)
                     Buffers: shared hit=14
                     ->  Bitmap Index Scan on orders_user_idx (...)
                           Index Cond: (user_id = 14571)
               ->  Hash (... rows=2000.00 loops=1)
                     ->  Seq Scan on restaurants r (... rows=2000.00 loops=1)
                           Buffers: shared hit=23
               SubPlan 1
                 ->  Aggregate (actual time=0.004..0.004 rows=1.00 loops=11)
                       Buffers: shared hit=154
                       ->  Bitmap Heap Scan on orders earlier (... loops=11)
                             Rows Removed by Filter: 5
 Execution Time: 0.191 ms
```

_Figure: A plan runs from the inside out. The most indented steps fetch rows,
and each step hands its rows to the one above it._

Start at the deepest arrow. Postgres uses the index to find Bram's eleven
orders. It reads all 2,000 restaurants into a hash table and looks up eleven of
them there. For each order, `SubPlan 1` counts the orders up to that one. Then
it sorts, and stops at twenty.

Each step has two pairs of brackets in the full output. The first pair is the
estimate, made before the query ran. The second starts with `actual` and is the
measurement. In `time=0.180..0.181`, the first number is when the first row came
out and the second is when the last one did. A step's time and its buffers
include the steps below it.[^explain]

Read the line `Buffers` first. A _buffer_ is one page of 8 KB in Postgres's
shared memory. `hit` means the page was already there, and `read` means Postgres
had to ask the operating system for it.[^explain][^monitoring] Add the two
together and you have the number of page visits, which measures the work and not
the machine. Times change with the weather. Bram's 191 pages will be 191 on your
machine too, give or take the split between hit and read. Since version 18,
`EXPLAIN ANALYZE` prints them without being asked.[^pg18]

One warning, and it's the kind you want to read before you need it. `ANALYZE`
really does run the statement, including a `DELETE`:

```sql
BEGIN;
EXPLAIN ANALYZE DELETE FROM reviews WHERE rating = 1;
SELECT count(*) FROM reviews WHERE rating = 1;
ROLLBACK;
```

```text
 count
-------
     0
(1 row)
```

All 4,141 one-star reviews were gone, to the delight of 2,000 restaurants, until
the `ROLLBACK`. For anything that writes, always use that wrapper.

### One word explains the ticket

Now run the same `EXPLAIN` for user 1. The tree has exactly the same shape. Look
at the innermost part, the scan that counts earlier orders:

```text
 SubPlan 1
   ->  Aggregate (actual time=0.794..0.794 rows=1.00 loops=3122)
         Buffers: shared hit=8557402
         ->  Bitmap Heap Scan on orders earlier (... rows=5 ...)
               (actual time=0.162..0.762 rows=1561.50 loops=3122)
               Recheck Cond: (user_id = o.user_id)
               Filter: (placed_at <= o.placed_at)
               Rows Removed by Filter: 1560
```

0.794 milliseconds looks harmless. It's the time for _one_ execution, and the
last word on the line says how many there were. Postgres shows time and rows as
averages per loop, so you have to multiply:[^using-explain] 0.794 ms × 3,122 is
2,479 ms, which is the whole two and a half seconds.

The rows work the same way. Each loop keeps 1,561.5 rows and throws away 1,560,
so each one looks at all 3,122 of Greta's orders. Do that 3,122 times and you've
examined 9.7 million rows to print twenty lines. Buffers are the exception. They
are already the total, so don't multiply them.

| The scan inside `SubPlan 1` | Bram, user 14571 | Greta, user 1 |
| --------------------------- | ---------------- | ------------- |
| Loops                       | 11               | 3,122         |
| Rows examined in each loop  | 11               | 3,122         |
| Rows examined in all        | 121              | 9,746,884     |
| Pages visited               | 154              | 8,557,402     |

Twice the orders means four times the work, and that's why a test account never
shows it. At eight kilobytes a page, Greta's page view walks through 65 GB of
memory. The table is 96 MB. It reads the same pages over and over, and all of
them are hits. A dashboard with only the cache hit ratio on it would report a
perfect 100%.

The other thing on that line is the first bracket, with its `rows=5`. The
planner expected five rows, and 1,561.5 came. It had to plan the subquery
without knowing whose orders it would count, so it planned for an average user.
A gap between the estimate and the truth is the second thing to look for in any
plan. We'll come back to where estimates come from.

Parallel plans use loops too. If `Gather` has two workers, the steps under it
usually say `loops=3`, because the leading process helps. Their `time` and
`rows` are averages of the three. The three run at the same time, so time
multiplied by `loops` is the work they did, and not how long you waited. The
steps you'll meet are in the cheat sheet at the end, each with the sign that
something's wrong.

> [!NOTE]
> PG 19: `EXPLAIN (ANALYZE, IO)` adds the prefetch distance and the size and
> number of read requests to scans that have them.[^explain19] It's useful when
> the pages are `read` and not `hit`.

### Why it ignores your index

Sooner or later you'll add an index and Postgres will go on reading the whole
table, a _sequential scan_. It feels like an insult. Usually it's arithmetic.

An index scan that finds a thousand rows visits the table a thousand times. If
the rows are scattered, each visit is to a different page. We switched off the
alternatives and asked for the orders of more and more users:

```chart
type: line
title: Pages visited to add up the orders of some users
subtitle: A plain index scan against one read of the whole orders table
labels: ["2,451", "5,033", "10,015", "15,153", "20,198"]
xLabel: Orders fetched, of 1,000,000 (steps are not even)
yLabel: Pages visited
series:
  - name: Index scan
    values: [2461, 5044, 10030, 15174, 20226]
  - name: Whole table
    values: [12282, 12282, 12282, 12282, 12282]
highlight: Index scan
source: Our run of `code/indexes/index-cost.sql`, PostgreSQL 18.7.
```

_Figure: After about 12,000 rows, 1.2% of the table, it's less work to read
everything._

The whole table is 12,282 pages, with 81 orders on each. Fetch 20,000 scattered
orders through the index, and you visit more pages than the table has. You keep
coming back to the same ones, for 2% of the rows. The planner also assumes that
a random page costs four times as much as the next one in a row, unless you tell
it otherwise.[^cost]

There's a compromise between the two, and you've already seen it in Bram's plan.
A _bitmap scan_ first collects the locations of all matching rows from the
index. Then it visits the table in physical order, each page once.[^bitmap] The
planner likes it for the large middle ground between a handful of rows and most
of them. The order of the index is lost on the way, so an `ORDER BY` needs a
sort again.

So when Postgres ignores your index, first ask what share of the table the query
wants. To see what the other plan would have cost, run
`SET enable_seqscan = off` in your session and explain again. It's a fine
question to ask, and a terrible setting to deploy.

If your data mostly fits in memory, though, a random page costs hardly more than
the next one, and lowering `random_page_cost` can be appropriate.[^cost] Try 1.1
in one session, and compare the pages of your important queries.

### The order of the columns

Every restaurant has a tablet by the till with today's orders on it. The query
has two conditions, one on the restaurant and one on the time, so the index
wants both columns. In which order?

A B-tree, the default index, is a sorted list with a search tree on top of it.
With two columns it's sorted like a phone book. The first column is the last
name, and the second decides only among people who share it. Here are some of
the entries for the same Friday, in both orders:

```text Two indexes. In (restaurant_id, placed_at) the entries of restaurant 1 are neighbors. In (placed_at, restaurant_id) other restaurants lie between them.
  (restaurant_id, placed_at)            (placed_at, restaurant_id)
┌───────────────┬───────────┐         ┌───────────┬───────────────┐
│ restaurant_id │ placed_at │         │ placed_at │ restaurant_id │
├───────────────┼───────────┤         ├───────────┼───────────────┤
│             1 │  18:24:03 │ <       │  18:35:26 │             1 │ <
│             1 │  18:35:26 │ <       │       ... │  many others  │
│             1 │  18:47:55 │ <       │  18:47:55 │             1 │ <
│             1 │  18:54:18 │ <       │       ... │  many others  │
│             2 │  08:51:14 │         │  18:54:18 │             1 │ <
└───────────────┴───────────┘         └───────────┴───────────────┘
```

_Figure: On the left, restaurant 1's evening is one short run. On the right, you
have to read the whole city's evening to find it._

We can build both and count. Creating an index inside a transaction and rolling
it back is a cheap way to try one. But `CREATE INDEX` blocks writes until you
roll back, and `DROP INDEX` blocks reads as well, so do it on a
copy.[^dropindex]

```sql
CREATE INDEX orders_restaurant_placed_idx ON orders (restaurant_id, placed_at);

EXPLAIN ANALYZE
SELECT count(*) FROM orders
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';

BEGIN;
DROP INDEX orders_restaurant_placed_idx;
CREATE INDEX orders_placed_restaurant_idx ON orders (placed_at, restaurant_id);
EXPLAIN ANALYZE
SELECT count(*) FROM orders
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';
ROLLBACK;
```

For November's 1,638 orders, the first index touches 10 pages and the
second 296. Both plans say `Index Cond` for both conditions, so the condition
line won't warn you. The buffers do.

The rule that follows is short: **columns you compare with `=` go first, then
the column you range over or sort by.** The manual puts it more exactly.
Equality on the leading columns, plus a range on the first column that has no
equality, limits the part of the index that is read. Conditions further to the
right are still checked in the index, but they don't necessarily make that part
smaller.[^multicolumn]

People will tell you to put the most selective column first. Ignore them.
Restaurant 1 has 909 cancelled orders. An index on `(restaurant_id, status)`
keeps those 909 entries side by side, and so does one on
`(status, restaurant_id)`. If both columns are compared with `=`, either order
finds the same entries. What matters then is which column other queries use
alone. The tablet asks for a restaurant without a status, so here the restaurant
goes first.

### When the first column is missing

By that rule, an index on `(courier_id, recorded_at)` is useless to a query that
asks only about `recorded_at`. It was the standard advice for decades, and since
version 18 it's no longer quite true. How many couriers reported a position in
the last five minutes?

```sql
EXPLAIN ANALYZE
SELECT count(DISTINCT courier_id) FROM courier_positions
WHERE recorded_at >= timestamptz '2026-11-27 18:55+00';
```

```text
 Aggregate (actual time=0.651..0.652 rows=1.00 loops=1)
   ->  Index Only Scan using courier_positions_pkey on courier_positions
         Index Cond: (recorded_at >= '2026-11-27 18:55:00+00'::timestamp ...)
         Heap Fetches: 0
         Index Searches: 601
         Buffers: shared hit=2268
```

The line to look at is `Index Searches: 601`. There are 600 couriers. Postgres
jumped to courier 1's last five minutes, then to courier 2's, and so on through
the index. That's a _skip scan_. It read 2,268 pages where the whole table has
32,222.

It works because there are few couriers and many positions for each. With a
hundred thousand different values in the first column there would be nothing to
skip, and the planner would usually read the table instead.[^multicolumn] So let
a skip scan save you from building an index for an occasional query. For the
query that runs all day, build the index that starts with the right column.

### An index that answers alone

The restaurant's owner wants one number: this month's revenue.

```sql
EXPLAIN ANALYZE
SELECT sum(total) FROM orders
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';
```

It takes 779 pages. Nine of them are the index. The other 770 are visits to the
table, made only to pick up `total`. If the index carried that column, Postgres
wouldn't need the table at all, and that's what `INCLUDE` is for. An index that
holds everything a query needs is a _covering index_, and the step that uses it
is an _index-only scan_:

```sql
CREATE INDEX orders_restaurant_total_idx
  ON orders (restaurant_id, placed_at) INCLUDE (total);

EXPLAIN ANALYZE
SELECT sum(total) FROM orders
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';
```

```text
 Aggregate (actual time=0.126..0.126 rows=1.00 loops=1)
   Buffers: shared hit=12
   ->  Index Only Scan using orders_restaurant_total_idx on orders (...)
         Index Cond: ((restaurant_id = 1) AND (placed_at >= ...))
         Heap Fetches: 0
```

From 779 to 12. Before you add `INCLUDE` to everything, change those orders and
look again:

```sql
BEGIN;
UPDATE orders SET delivery_fee = delivery_fee
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';
EXPLAIN ANALYZE
SELECT sum(total) FROM orders
WHERE restaurant_id = 1 AND placed_at >= timestamptz '2026-11-01 00:00+00';
ROLLBACK;
```

```text
         Heap Fetches: 3263
         Buffers: shared hit=3270
```

Without `INCLUDE`, the same query after the same update takes a little over 800
pages, so our improvement is now four times worse. An index entry doesn't say
whether its row is visible to you. Postgres skips the table only for pages that
are marked as all-visible, and any recent change removes that mark until vacuum
sets it again.[^index-only] For now the index holds almost all of these orders
twice, the old version and the new one, and the scan checks both. A covering
index is for rows that have stopped changing. Orders change status several times
in their first hour. And 770 pages in memory take a third of a millisecond, so
we won't keep this one:

```sql
DROP INDEX orders_restaurant_total_idx;
VACUUM (INDEX_CLEANUP ON) orders;
```

The vacuum clears away what the demo left behind, in the table and in its
indexes, so that the next numbers aren't about our experiment. The table keeps
the 20 pages it grew by, and is 12,302 pages from here on.

### An index on the 172 rows that matter

The dispatch screen asks which orders are waiting. Of a million orders, 172 are
open, and only 20 are `placed`. Without an index on the status, each refresh
reads all of them.

A normal index on `status` would work. It would also hold 959,573 entries for
`delivered`, a value nobody will ever look up that way, and maintain them all
for good. A _partial index_ has a `WHERE` clause and contains only the rows that
match it:

```sql
CREATE INDEX orders_open_idx ON orders (courier_id)
  WHERE status IN ('placed', 'preparing', 'picked_up');

EXPLAIN ANALYZE
SELECT id, restaurant_id, placed_at FROM orders
WHERE status = 'placed'
ORDER BY placed_at LIMIT 5;
```

```text
   ->  Sort (actual time=0.025..0.025 rows=5.00 loops=1)
         ->  Bitmap Heap Scan on orders (... rows=20.00 loops=1)
               Filter: (status = 'placed'::text)
               Rows Removed by Filter: 152
               Buffers: shared hit=5 read=1
               ->  Bitmap Index Scan on orders_open_idx (... rows=172.00 ...)
```

It takes 6 pages, down from 12,302, and the index is 16 KB. The full one on
`status` would be 6.7 MB. Notice that the query doesn't mention `courier_id`,
the indexed column. It doesn't need to. The index is a list of the open orders,
and that list is short enough to read whole. Keyed by courier, it also answers
"what is this courier carrying?", which is what [chapter 7](./message-queue.md)
uses it for.

There is one condition. Postgres uses a partial index only when it can prove
that your `WHERE` implies the index's.[^partial] `status = 'placed'` obviously
does. `status <> 'delivered'` doesn't, since a cancelled order would match it.

### Five shapes besides the B-tree

Everything so far was a B-tree. It handles `=`, ranges, `IN`, `IS NULL`,
sorting, and `LIKE` with a fixed beginning if you give it the right operator
class. It's also the type behind every ordinary primary key and unique
constraint.[^types][^createindex] Start there, and leave only when you ask a
question that sorting can't answer. "Does this document contain that key?" is
one. "Which courier is nearest?" is another.

```mermaid
flowchart LR
  accTitle: Choosing an index type
  accDescr: If you compare with equals, a range, or a sort, use a B-tree, or BRIN when the table is huge and stored in that order. If you search inside a value, use GIN. If you search by overlap or distance, use GiST.
  Q{What do you ask?} -- "equal, range,<br/>sort" --> S{Huge, and stored in that order?}
  Q -- "is it inside<br/>this value?" --> G[GIN]
  Q -- "overlap<br/>or nearest" --> I[GiST]
  S -- no --> B[B-tree]
  S -- yes --> R[BRIN]
```

_Figure: The question you ask picks the index type. The data type of the column
only narrows it down._

| Type    | Made for                                               | On the platform                               | The catch                                                    |
| ------- | ------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------ |
| B-tree  | Equality, ranges, sorting, uniqueness                  | Nearly everything                             | One entry per row, so it grows with the table                |
| Hash    | `=` on one long column                                 | Looking up a long token                       | No ranges, no sorting, no uniqueness, one column only        |
| GIN     | Values with many parts: `jsonb`, arrays, text          | Menu options (chapter 6), search (chapter 13) | Slow to update, since one row can mean many entries          |
| GiST    | Overlap, containment, nearest neighbor                 | Couriers near a restaurant (chapter 15)       | What it can do depends on the operator class                 |
| SP-GiST | Data that divides into uneven regions, such as points  | Rarely needed here                            | Few operator classes                                         |
| BRIN    | Huge tables where the column follows the order on disk | Four weeks of courier positions (chapter 16)  | Reads whole ranges of pages, and is useless on shuffled data |

Hash is the one people expect more from. Its entries hold a 4-byte hash and not
the value, so it can be much smaller than a B-tree on long values.[^hash] Our
emails aren't long enough for that. A fresh hash index on them is 4.0 MB, and a
fresh B-tree is 3.9 MB. You give up everything except `=`, and on this platform
it's never been worth it.

BRIN is the one people don't expect. It stores only the smallest and the largest
value for each range of 128 pages.[^brin][^createindex] Courier positions arrive
in time order, so on a busy evening each range covers about 45 minutes:

```sql
BEGIN;
CREATE INDEX positions_time_idx ON courier_positions USING brin (recorded_at);
SELECT pg_size_pretty(pg_relation_size('positions_time_idx')) AS brin,
       pg_size_pretty(pg_relation_size('courier_positions_pkey')) AS btree;
EXPLAIN ANALYZE
SELECT count(DISTINCT courier_id), avg(latitude) FROM courier_positions
WHERE recorded_at >= timestamptz '2026-11-27 18:00+00';
ROLLBACK;
```

```text
 brin  | btree
-------+--------
 24 kB | 173 MB
(1 row)

 ->  Bitmap Heap Scan on courier_positions (... rows=23042.00 loops=1)
       Rows Removed by Index Recheck: 7096
       Heap Blocks: lossy=222
       Buffers: shared hit=227
```

An index of 24 KB narrows 32,222 pages down to 222. The word `lossy` means that
the index named pages and not rows, so Postgres checked every row on them and
threw 7,096 away.

### Three ways to join

What Bram ordered on Friday is a join of three order lines with the menu:

```sql
EXPLAIN ANALYZE
SELECT m.name, i.quantity
FROM order_items AS i
JOIN menu_items AS m ON m.id = i.menu_item_id
WHERE i.order_id = 999963;
```

```text
 Nested Loop (actual time=0.003..0.004 rows=3.00 loops=1)
   Buffers: shared hit=13
   ->  Index Scan using order_items_pkey on order_items i (... rows=3.00 ...)
   ->  Index Scan using menu_items_pkey on menu_items m (... loops=3)
```

A _nested loop_ takes each row from its first child and runs the second child
for it. Three rows, three lookups, 13 pages, and nothing to prepare. It's
unbeatable while the first number is small. `SubPlan 1` in Greta's query was a
nested loop in all but name, and there the first number wasn't.

Revenue per cuisine needs all million orders. Looking up the restaurant a
million times would be silly when there are only 2,000 of them. So Postgres uses
a _hash join_: it reads the restaurants once into a hash table in memory, and
then streams the orders past it. A _merge join_ needs both sides sorted by the
join key. It walks them in step, like closing a zip, and is a natural choice
when two indexes already deliver that order.

| Join        | Cost grows with                       | Best when                                | Turns bad when                                      |
| ----------- | ------------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| Nested loop | Rows outside × the cost of one lookup | Few rows outside, and an index inside    | The planner expected 5 rows and got 50,000          |
| Hash        | Both inputs, once each                | Large inputs, joined with `=`            | The hash table outgrows memory, and `Batches` rises |
| Merge       | Both inputs, plus any sorting         | Both sides already sorted, or very large | Each side needs a big sort first                    |

You don't choose the join. The planner does, from its estimate of the number of
rows. So when you find a nested loop with 40,000 loops, don't look for a way to
forbid nested loops. Find out why the planner thought there would be so few.

### What the planner believes

`ANALYZE`, the command, takes a random sample of each table and stores a summary
of each column.[^stats] (It shares only its name with the option of `EXPLAIN`.)
You can read what it found:

```sql
SELECT most_common_vals, most_common_freqs, n_distinct
FROM pg_stats
WHERE tablename = 'orders' AND attname = 'status';
```

```text
 most_common_vals  | {delivered,cancelled,picked_up,preparing}
 most_common_freqs | {0.96166664,0.038133334,0.0001,0.0001}
 n_distinct        | 4
```

It's a sample, so your fractions will differ a little, and so will the estimates
in your plans. From these the planner works out the _selectivity_ of a
condition, the share of rows that it keeps. In this sample, 3.8% of the orders
were cancelled, so it expects 38,133 of them, and there are 40,255. (Did you see
that `placed` is missing? With 20 rows in a million, the sample didn't happen to
contain one.)

The trouble starts with two conditions. The planner normally assumes that they
have nothing to do with each other, and multiplies.[^stats] Support wants the
orders that were cancelled before anyone picked them up:

```sql
EXPLAIN ANALYZE
SELECT o.id, r.name
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.status = 'cancelled'
  AND o.courier_id IS NULL
  AND o.delivered_at IS NULL;
```

```text
 Gather (... rows=56 ...) (actual ... rows=40255.00 loops=1)
   Buffers: shared hit=125410 read=7659
   ->  Nested Loop (... rows=23 ...) (actual ... rows=13418.33 loops=3)
         ->  Parallel Seq Scan on orders o (... rows=23 ...) (...)
         ->  Index Scan using restaurants_pkey on restaurants r
               (... rows=1 ...) (actual ... rows=1.00 loops=40255)
```

About 3.8% are cancelled, 3.8% have no courier, and 3.8% have no delivery time.
Multiply the three, and a million orders shrink to 56. But a cancelled order has
no courier and no delivery time _because_ it was cancelled. It's one fact,
counted three times. So the planner expected 56 rows, picked a nested loop, and
looked up a restaurant 40,255 times.

_Extended statistics_ tell it which columns to look at together:

```sql
CREATE STATISTICS orders_status_stats (mcv)
  ON status, courier_id, delivered_at FROM orders;
ANALYZE orders;
```

Run the `EXPLAIN` again, and the estimate is about 40,000. Now the planner
chooses a hash join on its own and reads 12,371 pages, about a tenth. We changed
neither the query nor an index. `mcv` stores the most common combinations. The
other two kinds are `dependencies`, for one column that decides another, and
`ndistinct`, for `GROUP BY` on several columns.[^stats]

Researchers measured this on real movie data, with Postgres 9.4 among others. Of
its estimates for a single join, 16% were off by a factor of ten or more. With
three joins it was 52%.[^leis] The planner is good, but it is guessing, and the
guesses multiply. That's why estimates against actual rows is a comparison to
make in every plan you read.

### Find the query first

We knew which query was slow, because Greta told us, four months ago. A better
source is `pg_stat_statements`, an extension that ships with Postgres and counts
every statement by its shape, with the constants taken out. It needs shared
memory, so it must be loaded when the server starts.[^pgss] You need one setting
and one restart:

```sh
docker compose exec db psql -U delivery -c \
  "ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements'"
docker compose restart db
docker compose up -d --wait
docker compose exec db psql -U delivery -c \
  "CREATE EXTENSION pg_stat_statements SCHEMA public"
```

The restart closes your `psql` session, so open a new one. `ALTER SYSTEM` writes
to a file that is read after `postgresql.conf`, and replaces the whole
value.[^altersystem] If you already preload something, list both. The book's
extensions image loads it for you.

An empty table of statistics isn't much to look at, so give it some traffic. Two
small [pgbench](https://www.postgresql.org/docs/18/pgbench.html) scripts stand
in for an evening. [`history.sql`](./code/indexes/history.sql) opens the order
history, one time in a hundred for user 1.
[`order.sql`](./code/indexes/order.sql) fetches one order by its id, and runs
twenty times as often:

```sh
docker compose exec db pgbench -U delivery -n -t 10000 --random-seed=4 \
  -f /code/indexes/history.sql@1 -f /code/indexes/order.sql@20 delivery
```

```sql
SELECT left(query, 28) AS query, calls,
       round(total_exec_time) AS total_ms,
       round(mean_exec_time::numeric, 2) AS mean_ms,
       round(max_exec_time::numeric, 2) AS max_ms,
       (shared_blks_hit + shared_blks_read) / calls AS pages
FROM pg_stat_statements
WHERE query LIKE 'SELECT%delivery.orders%'
ORDER BY total_exec_time DESC;
```

```text
            query             | calls | total_ms | mean_ms | max_ms  | pages
------------------------------+-------+----------+---------+---------+--------
 SELECT o.id, o.placed_at, r. |   459 |    18397 |   40.08 | 2784.57 | 130976
 SELECT id, status, total, pl |  9541 |       73 |    0.01 |    0.30 |      4
```

Sort by total time, because that's where the machine's time goes. Half a
millisecond, a million times an hour, is 500 seconds of work in every hour. It
deserves your attention more than a report that takes ten seconds once a night.
Here one statement makes up 5% of the calls and more than 99% of the time. Then
compare the mean with the maximum: 40 ms against 2,785. That gap is Greta's
ticket, and it was there from the first day for anyone who looked.

`pg_stat_statements` tells you which query, and leaves out the values that made
it slow. For those, `auto_explain` writes the plan of any statement over a
threshold to the log, with its parameters.[^autoexplain] You can try it in one
session:

```sql
LOAD 'auto_explain';
SET auto_explain.log_min_duration = '1s';
SET client_min_messages = log;
```

Run Greta's query again in that session, and the plan comes along with the
result. Then reconnect, or it'll go on commenting on everything you do. In
production, put it into `session_preload_libraries` with a threshold of a second
or so. Leave `auto_explain.log_analyze` off at first. With it on, Postgres times
every step of every statement, including the fast ones that never reach the log.
The manual warns that the price can be extreme.[^autoexplain]

### Five good runs, and then a bad one

"It's fast when I paste it into psql" is the most annoying sentence in this
field, and sometimes it's true. Your application probably uses prepared
statements. pgx prepares every query on first use, without being asked.[^pgx]

For a prepared statement Postgres has a choice. It can plan again for each
execution with the real values, a _custom plan_. Or it can plan once for unknown
values and keep that _generic plan_. The first five executions get custom plans.
After that, Postgres compares their average estimated cost with the generic one,
and keeps the generic plan if it doesn't look much worse.[^prepare]

Say the back office gets a screen that lists the oldest orders of any status.
People look at delivered orders all day. Then someone picks `placed`, which is
the question from the dispatch screen:

```sql
PREPARE by_status (text) AS
SELECT id, restaurant_id, placed_at FROM orders
WHERE status = $1
ORDER BY placed_at LIMIT 5;

EXECUTE by_status('delivered');
EXECUTE by_status('delivered');
EXECUTE by_status('delivered');
EXECUTE by_status('delivered');
EXECUTE by_status('delivered');
EXPLAIN ANALYZE EXECUTE by_status('placed');
```

```text
 Limit (... rows=5.00 loops=1)
   ->  Gather Merge (... rows=5.00 loops=1)
         ->  Sort (...)
               ->  Parallel Seq Scan on orders (... rows=6.67 loops=3)
                     Filter: (status = $1)
                     Rows Removed by Filter: 333327
                     Buffers: shared hit=9096 read=3206
```

It returns the same five orders as before. It took 6 pages then. Now it reads
the whole table, 12,302 pages and a million rows, to find 20. The `$1` in the
filter gives a generic plan away, because a custom plan would show the value.
With a value that could be anything, Postgres can't prove that `orders_open_idx`
has the rows, and parameters don't work with a partial index for that
reason.[^partial] And the planner had no cause for alarm. All it had seen were
five searches for `delivered`, which have to read the whole table anyway.

Each connection prepares its own statements and keeps its own count.[^prepare]
So with a pool, the same click is quick on one connection and slow on the next,
and you can guess how that ticket will be closed.

Generic plans are a good thing for most queries, and you should leave the
default alone. For the one query with lopsided data, set
`plan_cache_mode = force_custom_plan` in its transaction or for its role, and
pay for planning each time. A dispatch screen that only ever asks for `placed`
can also say so in its SQL, and leave out the parameter.

```sql
SET plan_cache_mode = force_custom_plan;
EXPLAIN ANALYZE EXECUTE by_status('placed');
RESET plan_cache_mode;
DEALLOCATE by_status;
```

That's 6 pages again.

> [!NOTE]
> PG 19: two new modules let you pin a plan. `pg_plan_advice` describes a plan
> in a small language and can enforce it, and `pg_stash_advice` applies such
> advice by query id.[^planadvice] Their manual says that overriding the planner
> can easily backfire. Try statistics and indexes first.

### A workflow that ends

It's easy to spend a day on this and finish with a faster query that nobody
runs. A loop with a way out helps:

```mermaid
flowchart TB
  accTitle: The optimization workflow
  accDescr: Find the query, run it with the slow values, and read the plan. If estimates are wrong, fix the statistics. If it reads too much, rewrite it or add an index. Then run it again, and stop when the pages are in proportion to the rows.
  A[Find it by total time] --> B[Run it with the slow values]
  B --> C{Estimates near actual?}
  C -- no --> D[Fix statistics]
  C -- yes --> E{Pages fit the rows?}
  E -- no --> F[Rewrite, or index]
  D --> B
  F --> B
  E -- yes --> G[Stop]
```

_Figure: Every change goes back to the same measurement with the same values._

1. Find the query by its total time, and write down how slow is too slow.
2. Get the values that make it slow. Greta's id is worth more than a thousand
   test accounts.
3. Run `EXPLAIN ANALYZE` twice, so that the second run finds a warm cache. Note
   the pages.
4. Compare estimated with actual rows, from the inside out. At the first step
   that is off by ten times or more, stop and fix the estimate.
5. Walk down from the top to the deepest step that still has most of the pages.
   Ask whether the query could avoid it. If it can't, ask which index would make
   it smaller.
6. Change one thing. Measure again with the same values, and then with an
   ordinary customer's, since you may have moved the problem to them.
7. Stop when the pages are in proportion to the rows you return.

The question about the query comes before the question about the index on
purpose. A rewrite costs nothing at the next insert.

### The index can't see your column

Here begins the ward round: fourteen slow queries, grouped by what's wrong with
them. The first group has a perfectly good index and doesn't use it.

The busiest restaurant opens the tablet to see today's orders:

```sql
EXPLAIN ANALYZE
SELECT id, status, total FROM orders
WHERE restaurant_id = 1 AND placed_at::date = date '2026-11-27';
```

```text
 Bitmap Heap Scan on orders (... rows=31.00 loops=1)
   Recheck Cond: (restaurant_id = 1)
   Filter: ((placed_at)::date = '2026-11-27'::date)
   Rows Removed by Filter: 22277
   Buffers: shared hit=10428
```

The index is sorted by `placed_at`. It knows nothing about `placed_at::date`,
which is a different value that somebody has to compute from each row. So
Postgres fetches the restaurant's whole year, 22,308 orders, computes 22,308
dates, and keeps 31. A condition that an index can search is called _sargable_,
an ugly word from "search argument". To make this one sargable, leave the column
alone and do the arithmetic on the other side:

```sql
EXPLAIN ANALYZE
SELECT id, status, total FROM orders
WHERE restaurant_id = 1
  AND placed_at >= timestamptz '2026-11-27 00:00+00'
  AND placed_at < timestamptz '2026-11-28 00:00+00';
```

That's 19 pages in place of 10,428. It also answers a question the first version
hid from you: whose midnight is it? The cast used the session's time zone.

Once you know the pattern you'll see it everywhere, because it always leaves the
same trace: a function or a cast around your column, on a `Filter` line.

| You wrote                                | The plan says                                 | Write this, or index this        | Pages      |
| ---------------------------------------- | --------------------------------------------- | -------------------------------- | ---------- |
| `orders.id = 999963::numeric`            | `Filter: ((id)::numeric = '999963'::numeric)` | Send the id as a `bigint`        | 12,302 → 4 |
| `lower(email) = 'user14571@example.com'` | `Filter: (lower(email) = ...)`                | An index on `lower(email)`       | 1,017 → 4  |
| `email LIKE 'user1457%'`                 | `Filter: (email ~~ 'user1457%'::text)`        | An index with `text_pattern_ops` | 1,017 → 5  |

The first is almost always a client library's doing. It sends a number as
`numeric`, and Postgres converts a million ids to match it. The second is
honest, since you do want to ignore case. So keep the function and index its
result, with an _expression index_. The third surprises everybody. The unique
index on `email` is sorted by the rules of a language, and a prefix search needs
plain byte order.[^opclass] A second index with the right operator class fixes
it:

```sql
BEGIN;
CREATE INDEX users_email_lower_idx ON users (lower(email));
CREATE INDEX users_email_prefix_idx ON users (email text_pattern_ops);
EXPLAIN ANALYZE SELECT id FROM users
WHERE lower(email) = 'user14571@example.com';
EXPLAIN ANALYZE SELECT id FROM users WHERE email LIKE 'user1457%';
ROLLBACK;
```

No index of this kind helps with `LIKE '%1457%'`. That needs trigrams, in
[chapter 13](./full-text-search.md).

An `OR` across two tables hides both columns at once. Support has a single
search box for an order number or an email address:

```sql
EXPLAIN ANALYZE
SELECT o.id, u.email
FROM orders AS o JOIN users AS u ON u.id = o.user_id
WHERE o.id = 999963 OR u.email = 'user14571@example.com';
```

Either half alone would be instant. Together they can only be tested after the
join, so Postgres joins a million orders to their users and then throws away all
but eleven. Ask the two questions separately, and let `UNION` remove the
duplicate:

```sql
EXPLAIN ANALYZE
SELECT o.id, u.email
FROM orders AS o JOIN users AS u ON u.id = o.user_id
WHERE o.id = 999963
UNION
SELECT o.id, u.email
FROM orders AS o JOIN users AS u ON u.id = o.user_id
WHERE u.email = 'user14571@example.com';
```

That takes 25 pages, down from 15,353. An `OR` between two columns of the _same_
table is usually fine, by the way, because Postgres can combine two
bitmaps.[^bitmap]

### It reads a lot and returns a little

Deleting one order takes 27 milliseconds. The plan shows a primary key lookup
that finishes in a moment, and at the bottom, where nobody looks, this:

```sql
BEGIN;
DELETE FROM reviews WHERE order_id = 1000;
DELETE FROM payments WHERE order_id = 1000;
DELETE FROM order_items WHERE order_id = 1000;
EXPLAIN ANALYZE DELETE FROM orders WHERE id = 1000;
ROLLBACK;
```

```text
 Trigger for constraint order_items_order_id_fkey: time=0.078 calls=1
 Trigger for constraint payments_order_id_fkey: time=27.313 calls=1
 Trigger for constraint reviews_order_id_fkey: time=0.105 calls=1
```

Before it deletes an order, Postgres has to make sure that no payment refers to
it. Nothing indexes `payments.order_id`, so it reads all of `payments`, 10,185
pages, for each order you delete. Postgres won't create that index for you, and
the manual suggests that you often should.[^fk]

```sql
CREATE INDEX payments_order_idx ON payments (order_id);
```

Do the same delete again, and that trigger takes 0.04 ms. Every page that shows
an order with its payments gets faster too.

What was each restaurant's latest order? `DISTINCT ON` reads well, and it's the
usual answer. But it walks through a million rows to keep 2,000. If you have an
index that starts with the restaurant, one lookup per restaurant is enough:

```sql
EXPLAIN ANALYZE
SELECT DISTINCT ON (restaurant_id) restaurant_id, id, placed_at
FROM orders ORDER BY restaurant_id, placed_at DESC;

EXPLAIN ANALYZE
SELECT r.id AS restaurant_id, o.id, o.placed_at
FROM restaurants AS r
CROSS JOIN LATERAL (
  SELECT id, placed_at FROM orders
  WHERE restaurant_id = r.id
  ORDER BY placed_at DESC LIMIT 1) AS o;
```

From 956,426 pages to 8,023. This is a nested loop with 2,000 loops, and it's
the good plan, because each loop costs four pages and we want all 2,000 answers.
Large loop counts aren't bad in themselves. Large loop counts times large loops
are.

### It does the same work again

Greta's subquery belongs here. The commoner form is a list with a few helpful
numbers beside each line:

```sql
EXPLAIN ANALYZE
SELECT r.id, r.name,
       (SELECT count(*) FROM orders WHERE restaurant_id = r.id) AS orders,
       (SELECT avg(total) FROM orders WHERE restaurant_id = r.id) AS average
FROM restaurants AS r;

EXPLAIN ANALYZE
SELECT r.id, r.name, coalesce(o.orders, 0) AS orders, o.average
FROM restaurants AS r
LEFT JOIN (
  SELECT restaurant_id, count(*) AS orders, avg(total) AS average
  FROM orders GROUP BY restaurant_id
) AS o ON o.restaurant_id = r.id;
```

The first runs 4,000 small queries and visits 972,344 pages. The second reads
the table once, 12,341 pages. For a list of _five_ ordinary restaurants it would
be the other way round, so keep the subqueries when they have few rows to read.
The five busiest restaurants alone would cost them 31,800 pages.

Sometimes the loop isn't in the plan, because it's in your code:

```go
for _, order := range orders {
	err := pool.QueryRow(ctx, `SELECT sum(amount) FROM payments
		WHERE order_id = $1 AND status = 'succeeded'`, order.ID).Scan(&paid)
	if err != nil {
		return err
	}
	fmt.Println(order.ID, paid)
}
```

One query fetches the list, and one more runs for each line of it. That's the
_N+1 query_, and ORMs are famous for it. No single plan is slow. Each takes 4
pages and hundredths of a millisecond. But each is also a trip over the network,
and at half a millisecond per trip, twenty lines wait ten milliseconds for
nothing. Send all the ids at once:

```sql
EXPLAIN ANALYZE
SELECT order_id, sum(amount)
FROM payments
WHERE order_id = ANY ('{999912,999439,998577,998436,997983}')
  AND status = 'succeeded'
GROUP BY order_id;
```

The place to catch these is `pg_stat_statements`, where they show up as a small
mean and an absurd number of `calls`. The handbook has
[more on N+1](../../system-design/data-and-storage/n-plus-one.md).

### It was planned on a guess

Two of these you've seen: the cancelled orders that needed `CREATE STATISTICS`,
and the generic plan that read a million rows to find 20. The third runs at
night. A job puts its ids into a temporary table, and joins from there:

```sql
CREATE TEMP TABLE batch AS SELECT id AS order_id FROM orders WHERE id % 10 = 0;

EXPLAIN ANALYZE
SELECT sum(o.total) FROM batch AS b JOIN orders AS o ON o.id = b.order_id;

ANALYZE batch;

EXPLAIN ANALYZE
SELECT sum(o.total) FROM batch AS b JOIN orders AS o ON o.id = b.order_id;
DROP TABLE batch;
```

Autovacuum analyzes your ordinary tables after enough changes, but it can't see
temporary ones.[^vacuum] So the first plan knows nothing about the values in
`batch`. It puts all million orders into the hash table, more than it may keep
in memory, and moves 8,306 pages through temporary files. After `ANALYZE` it
hashes the small side, in memory, and writes none. Any script that fills a table
and then queries it should have an `ANALYZE` in between.

### It writes what is already there

A cleanup job rounds all menu prices to ten cents, every night. The prices
already are. It rewrites the whole menu anyway:

```sql
BEGIN;
EXPLAIN (ANALYZE, WAL) UPDATE menu_items SET price = round(price, 1);
ROLLBACK;

BEGIN;
EXPLAIN (ANALYZE, WAL) UPDATE menu_items SET price = round(price, 1)
WHERE price IS DISTINCT FROM round(price, 1);
ROLLBACK;
```

Postgres doesn't compare old with new. An update makes a new version of the row,
even if every value is the same. The first statement visits 282,239 pages and
writes 15 MB to the write-ahead log. The second finds nothing to do, and needs
952 pages to find that out. It should have been 477. The first one wrote a
second copy of every dish before we rolled it back, and the table is still twice
the size. Look for this in anything that syncs or imports.

Here is the whole ward, for the next time a plan looks familiar:

| #   | Slow                            | Fast                     | Pages before | Pages after |
| --- | ------------------------------- | ------------------------ | ------------ | ----------- |
| 1   | `placed_at::date = …`           | A range on `placed_at`   | 10,428       | 19          |
| 2   | `id = …::numeric`               | The column's own type    | 12,302       | 4           |
| 3   | `lower(email) = …`              | Expression index         | 1,017        | 4           |
| 4   | `email LIKE 'abc%'`             | `text_pattern_ops`       | 1,017        | 5           |
| 5   | `OR` across two tables          | `UNION`                  | 15,353       | 25          |
| 6   | Foreign key without an index    | `payments_order_idx`     | 10,185       | 4           |
| 7   | `count(*) > 0`                  | `EXISTS`                 | 10,428       | 4           |
| 8   | `DISTINCT ON` over everything   | `LATERAL` with `LIMIT 1` | 956,426      | 8,023       |
| 9   | Subqueries per row              | One `GROUP BY`           | 972,344      | 12,341      |
| 10  | One query per line (N+1)        | `= ANY ($1)`             | 20 trips     | 1 trip      |
| 11  | Related conditions              | `CREATE STATISTICS`      | 133,069      | 12,371      |
| 12  | A generic plan, lopsided data   | `force_custom_plan`      | 12,302       | 6           |
| 13  | Temporary table, never analyzed | `ANALYZE`                | 8,306 temp   | 0 temp      |
| 14  | Update without a change         | `IS DISTINCT FROM`       | 282,239      | 952         |

You haven't met number 7 yet. `count` finds all 909 cancelled orders of
restaurant 1, and `EXISTS` stops at the first. Its plan is a sequential scan,
and that's the right choice, because a match is never far away.

Four famous cases are missing, since they have their own pages: `NOT IN` in
[chapter 1](./reading-queries.md), and `OFFSET`, a CTE that's used twice, and a
sort that spills to disk in [chapter 2](./aggregation-windows-ctes.md).

## Worked example

Back to the ticket. We have the query and the customer: user 1, 8,560,166 pages,
two and a half seconds. We also know the cause, a subquery that loops 3,122
times over 3,122 rows. The target is a page that costs about the same for
everyone.

**1. Question the query before the index.** The page sorts by `order_no`, so
Postgres needs that number for all 3,122 orders before it can pick twenty. But
the newest order has the highest number. Sorting by `placed_at` gives the same
list, and only twenty orders need a number:

```sql
EXPLAIN ANALYZE
SELECT o.id, o.placed_at, r.name, o.total
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.user_id = 1
ORDER BY o.placed_at DESC, o.id DESC
LIMIT 20;
```

It takes 2,764 pages. That's 3,000 times better, and for a moment you may want
to go home. Look at what remains, though. It still fetches all of Greta's orders
in order to sort them.

**2. Let the index do the sorting.** By our rule, the column with the `=` comes
first, and the sort column second:

```sql
CREATE INDEX orders_user_placed_idx ON orders (user_id, placed_at DESC);
DROP INDEX orders_user_idx;
```

Now the same query again:

```text
 Limit (actual time=0.040..0.041 rows=20.00 loops=1)
   Buffers: shared hit=83
   ->  Incremental Sort (... rows=20.00 loops=1)
         Sort Key: o.placed_at DESC, o.id DESC
         Presorted Key: o.placed_at
         ->  Nested Loop (... rows=21.00 loops=1)
               ->  Index Scan using orders_user_placed_idx on orders o
                     (... rows=3100 ...) (actual ... rows=21.00 loops=1)
                     Index Cond: (user_id = 1)
               ->  Memoize (... loops=21)
```

83 pages. The scan expected 3,100 rows and delivered 21. Here that gap is good
news, since `Limit` stopped asking.[^using-explain] The `Incremental Sort` is
there because of `o.id`, which breaks ties between orders of the same second.
The rows arrive sorted by time, so it only has to sort within a tie.

The new index does all that the old one did, so the old one goes. As for `DESC`,
a B-tree can be read in both directions, and this query would be just as happy
without it.[^ordering] It matters when two sort columns point in opposite
directions. Here it's a note to the reader.

In production you'd write `CREATE INDEX CONCURRENTLY`, because the plain form
blocks every insert, update, and delete until it's done.[^createindex]
[Chapter 3](./writing-data-and-schemas.md) has the details.

**3. Number the lines without counting each one.** If Greta has 3,122 orders,
the first line is number 3,122, and the second is one less. We need one count,
and not twenty:

```sql
EXPLAIN ANALYZE SELECT count(*) FROM orders WHERE user_id = 1;
```

An index-only scan does it in 15 pages. The code subtracts from there.

**4. Do the second page now.** Someone will ask for it, and they'll reach for
`OFFSET`. The last line of the first page is our starting point:

```sql
SELECT o.id, o.placed_at, r.name, o.total
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.user_id = 1
  AND (o.placed_at, o.id) < (timestamptz '2026-11-24 19:52:36+00', 992173)
ORDER BY o.placed_at DESC, o.id DESC
LIMIT 20;
```

Postgres compares the pair from left to right, as you would.[^rowcompare]
Written as two separate conditions, `placed_at < …` and `id < 992173`, it would
be wrong. Imagine that Greta has an order from the day before with the
id 992500. The pair keeps it, because the older time already decides. The
separate condition on the id drops it, and it was too old for the first page, so
she never sees it at all.

**5. Check the ordinary customer too.** An improvement for one user is sometimes
paid for by the other hundred thousand. These are the pages visited for one view
of the order history:

| Version                                     | Greta, 3,122 orders | Bram, 11 orders |
| ------------------------------------------- | ------------------- | --------------- |
| As found                                    | 8,560,166           | 191             |
| Sorted by `placed_at`                       | 2,764               | 37              |
| With `orders_user_placed_idx` and one count | 98                  | 41              |

**6. Keep it that way.** The next person to touch this query will also test it
with eight orders. So the last step is a test with a budget. It runs the real
query through `EXPLAIN` and counts pages, which come out nearly the same on a
laptop and on a busy build server. Milliseconds don't.

```go
func TestHistoryStaysCheap(t *testing.T) {
	pool := open(t)
	const budget = 150
	for _, userID := range []int64{1, 14571} {
		got := pages(t, pool, historyPage, historyArgs(userID, nil)...) +
			pages(t, pool, historyCount, userID)
		t.Logf("user %d: %d pages", userID, got)
		if got > budget {
			t.Errorf("user %d: %d pages, budget is %d", userID, got, budget)
		}
	}
}
```

```text
$ go test -v -run Cheap ./indexes
    history_test.go:54: user 1: 107 pages
    history_test.go:54: user 14571: 41 pages
--- PASS: TestHistoryStaysCheap (0.01s)
```

That's 107 pages for Greta, where the table above says 98. A new connection
first has to look things up in Postgres's own catalogs, and here that adds nine
pages. Run the page's query twice on one connection, and they're gone. The query
and the paging are in [`history.go`](./code/indexes/history.go), and the test,
with its helper `pages`, in [`history_test.go`](./code/indexes/history_test.go).
Set `DATABASE_URL` on your build server. If the database doesn't answer there,
the test fails, because a guard that sleeps through a wrong password isn't one.

Greta's page now takes a fraction of a millisecond. One part of it still grows
with her: the count reads all her index entries, a page for every couple of
hundred orders. At a hundred thousand orders, store the number with the order.
At three thousand it's 15 pages, and you can close the ticket.

Everything this chapter keeps is in [`schema.sql`](./code/indexes/schema.sql):
four indexes, the statistics object, and the extension. A later chapter that
builds on them will ask you to load it:

```sh
docker compose exec db psql -U delivery -q -f /code/indexes/schema.sql
```

## Trade-offs and failure modes

**Every index is a tax on every insert.** We inserted 10,000 orders in one
statement, with and without the three indexes this chapter added to `orders`:

```sql
BEGIN;
EXPLAIN (ANALYZE, WAL)
INSERT INTO orders
  (user_id, restaurant_id, status, delivery_fee, total, placed_at)
SELECT 1 + n * 7919 % 100000, 1 + n * 31 % 2000, 'placed', 2, 20,
       timestamptz '2026-11-27 19:00+00'
FROM generate_series(1, 10000) AS n;
ROLLBACK;
```

With all four indexes on `orders` that visits about 109,600 pages and writes
50,400 records to the write-ahead log. Drop the three inside the transaction
first, and it's 30,400 pages and 20,300 records. For indexes that save millions
of pages, that's cheap. An index that no query uses costs the same and saves
nothing.

**Updates can lose their shortcut.** When an update changes no indexed column,
and the page has room, Postgres can skip all the indexes. It's called a HOT
update, and [chapter 5](./internals.md) takes it apart.[^hot] The columns in the
`WHERE` of a partial index count as indexed too. Our `orders_open_idx` mentions
`status`, so every change of status now updates every index on `orders`. For a
few changes per order that's a fair price. On a table that changes thousands of
rows a second, measure first.

**An unused index is hard to see, and easy to find:**

```sql
SELECT relname, indexrelname, idx_scan, last_idx_scan,
       pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes AS s
JOIN pg_index AS i USING (indexrelid)
WHERE NOT i.indisunique
ORDER BY idx_scan, pg_relation_size(indexrelid) DESC;
```

Wait for a full month before you believe a zero, so that the month-end report
has had its turn. Unique indexes are left out of the list, since they do a job
even if nobody reads them.

**The plan changed and the code didn't.** The table grew, or `ANALYZE` drew a
different sample. Now the cheapest plan on paper is another one. This is the
planner doing its job, and usually you never notice. When you do, compare
estimates with actual rows before you blame the version you upgraded to.

**The planner is right and you are wrong.** You're sure that the index should
win, you force it with `enable_seqscan = off`, and it reads twice the pages. If
the forced plan really is better, and the estimates are right as well, then the
cost settings don't describe your hardware. If it isn't better, you've learned
something for free.

> [!IMPORTANT]
> Column order, covering indexes, paging from the last row, and "leave the
> column alone" hold in every relational database with B-trees. Partial indexes,
> BRIN, `INCLUDE`, and the exact words of the plan are where products differ.

## Tips and tricks

Three things that no index will fix:

| Symptom                                      | Cause                                                 | Fix                                          |
| -------------------------------------------- | ----------------------------------------------------- | -------------------------------------------- |
| Fast in staging, slow in production          | A few hundred rows in staging                         | Test on data with production's size and skew |
| `SELECT *` in a list view                    | Wide rows are fetched, sorted, sent, and then ignored | Name the columns                             |
| Reports crawl on the morning after an import | The statistics are from before the import             | Run `ANALYZE` as the last step of the import |

And for the things that an index does fix, look up your condition:

| Your condition                                  | Index                                |
| ----------------------------------------------- | ------------------------------------ |
| `a = $1`                                        | `(a)`                                |
| `a = $1 AND b >= $2`                            | `(a, b)`                             |
| `a = $1 ORDER BY b DESC LIMIT 20`               | `(a, b)`, read backwards             |
| `a = $1 ORDER BY b, c DESC`                     | `(a, b, c DESC)`                     |
| `a = $1` for a rare value, never the common one | `(…) WHERE a = 'rare'`               |
| `lower(a) = $1`                                 | `(lower(a))`, then `ANALYZE`         |
| `a LIKE 'abc%'`                                 | `(a text_pattern_ops)`               |
| `a LIKE '%abc%'`                                | GIN with `gin_trgm_ops` (chapter 13) |
| `doc @> '{"vegan": true}'`                      | GIN on `doc` (chapter 6)             |
| `period && $1`, or nearest first with `<->`     | GiST (chapters 3 and 15)             |
| `recorded_at >= $1` on a huge append-only table | BRIN (chapter 16)                    |
| A foreign key whose parent rows are deleted     | A B-tree on the referencing column   |

A new expression index has no statistics until the table is analyzed, so the
planner works from a default guess until then.[^createindex] Run `ANALYZE`
yourself.

## Cheat sheet

**Reading a plan**

| You see                                | It means                                                 |
| -------------------------------------- | -------------------------------------------------------- |
| `actual … rows=5 loops=300`            | 1,500 rows in all. Multiply time and rows, never buffers |
| `rows=5` estimated, `rows=5000` actual | Statistics problem. Fix it before anything else          |
| `Filter` with many `Rows Removed`      | Fetched and thrown away. An index condition is missing   |
| `Index Cond`                           | The part of `WHERE` that the index searched or checked   |
| `Index Searches: 600`                  | Skip scan, an `IN` list, or 600 loops                    |
| `Heap Fetches: 3263`                   | Not really index-only. Vacuum, or accept it              |
| `Batches: 8`, `Disk:`, `temp read`     | Ran out of memory (`work_mem`) and went to disk          |
| `$1` in a condition                    | A generic plan                                           |
| `never executed`                       | The step wasn't needed                                   |
| `Trigger for constraint …: time=27`    | A foreign key without an index                           |

**Steps, and when to look closer**

| Step               | What it does                                                  | Look closer when                                   |
| ------------------ | ------------------------------------------------------------- | -------------------------------------------------- |
| `Seq Scan`         | Reads the whole table                                         | `Rows Removed by Filter` is far larger than `rows` |
| `Index Scan`       | Follows the index, and visits the table for each row          | It has a `Filter` as well as an `Index Cond`       |
| `Index Only Scan`  | Answers from the index                                        | `Heap Fetches` is high                             |
| `Bitmap Heap Scan` | Collects row locations first, then visits each page once      | `Heap Blocks` is close to the size of the table    |
| `Nested Loop`      | Runs its second child once per row of the first               | `loops` on the second child is in the thousands    |
| `Hash Join`        | Builds a table in memory from one side, probes with the other | `Batches` is above 1, so it went to disk           |
| `Merge Join`       | Walks two sorted inputs side by side                          | There is a large `Sort` under it                   |
| `Sort`             | Sorts                                                         | `Sort Method: external merge  Disk`                |
| `Memoize`          | Remembers results of the step below it                        | `Misses` is as high as `loops`                     |
| `Gather`           | Collects rows from parallel workers                           | `Workers Launched` is lower than `Workers Planned` |

**Commands**

| You want to                          | Do this                                                  |
| ------------------------------------ | -------------------------------------------------------- |
| Explain a statement that writes      | `BEGIN; EXPLAIN ANALYZE …; ROLLBACK;`                    |
| Explain a query copied from the logs | `EXPLAIN (GENERIC_PLAN) SELECT … WHERE id = $1`          |
| Try an index on a copy               | `BEGIN; CREATE INDEX …; EXPLAIN ANALYZE …; ROLLBACK;`    |
| Build one in production              | `CREATE INDEX CONCURRENTLY`                              |
| Find the expensive queries           | `pg_stat_statements`, by `total_exec_time`               |
| Find skewed ones                     | `max_exec_time` far above `mean_exec_time`               |
| Find N+1 queries                     | A huge `calls` with a tiny mean                          |
| Catch the values that were slow      | `auto_explain.log_min_duration`                          |
| Refresh estimates                    | `ANALYZE table`                                          |
| Teach it related columns             | `CREATE STATISTICS name (mcv) ON a, b FROM t; ANALYZE t` |

## Self-check

Answers are in [appendix A](./solutions.md).

1. A step shows `actual time=0.02..0.05 rows=2.00 loops=8000` and
   `Buffers: shared hit=32000`. How long did it take in all, how many rows did
   it produce, and how many pages did it visit?
2. You have an index on `(restaurant_id, placed_at)`. Why does
   `WHERE placed_at > …` alone sometimes use it now, and why shouldn't you count
   on it?
3. The same query reads 12 pages in the morning and 3,270 in the evening, always
   with an index-only scan. What happened in between?
4. An index scan and a sequential scan both return the right rows, and the
   planner picks the sequential one. Name two situations in which it's right.
5. Why is Greta's query slow and Bram's fast, although both have the same plan?

## Exercises

Solutions are in [appendix A](./solutions.md). Start from the state at the end
of the worked example. Give your answers in pages, not milliseconds.

1. **Easy.** Explain `SELECT count(*) FROM orders WHERE user_id = 1`, and the
   same for `sum(total)`. Why does one of them need far more pages?
2. **Easy.** Which of these can use `orders_restaurant_placed_idx` to find rows
   quickly: `restaurant_id = 7`, `restaurant_id + 0 = 7`,
   `restaurant_id IN (7, 9)`? Decide first, then check.
3. **Medium. Repair it.** This finds orders that took more than an hour, for one
   restaurant's last week. Make it touch under 100 pages:

   ```sql
   SELECT id FROM orders
   WHERE restaurant_id = 1644
     AND placed_at + interval '7 days' > timestamptz '2026-11-27 19:00+00'
     AND delivered_at - placed_at > interval '60 minutes';
   ```

4. **Medium. Repair it.** Who has ever ordered from a Turkish restaurant? Find
   the wasted step in the plan and remove it. The pages will hardly change, so
   say what did:

   ```sql
   SELECT DISTINCT u.id, u.email
   FROM users AS u
   JOIN orders AS o ON o.user_id = u.id
   JOIN restaurants AS r ON r.id = o.restaurant_id
   WHERE r.cuisine = 'turkish';
   ```

5. **Medium.** How many orders contained dish 1? Look at the plan, create the
   index that's missing, and compare its size with what it saves. Would you keep
   it?
6. **Medium.** `EXPLAIN` estimates about 4 rows for menu items with the name
   "Cheese pide" and the description "Boat shaped bread with white cheese".
   There are 400. Fix the estimate without touching the query.
7. **Medium.** Write a partial index for payments that failed, and a query that
   uses it. Then write a query that looks as if it should use it, and doesn't.
8. **Medium.** Prepare a query that lists a user's orders and execute it six
   times. Use `pg_prepared_statements` to find out when Postgres switched to the
   generic plan.
9. **Hard. Repair it.** The support tool has optional filters. Show the generic
   plan with `force_generic_plan`, explain why no index can help it, and write
   something better:

   ```sql
   PREPARE search (bigint, bigint) AS
   SELECT id, total FROM orders
   WHERE ($1 IS NULL OR user_id = $1)
     AND ($2 IS NULL OR restaurant_id = $2);
   ```

10. **Hard. Repair it.** Which order was the last one that each restaurant had
    cancelled? This reads the whole table. Get it under 500 pages:

    ```sql
    SELECT DISTINCT ON (restaurant_id) restaurant_id, id, placed_at
    FROM orders
    WHERE status = 'cancelled'
    ORDER BY restaurant_id, placed_at DESC;
    ```

11. **Hard.** Build a table of 200,000 rows on which a BRIN index is useful, and
    then shuffle the same rows so that it's useless. Show both with
    `Heap Blocks`.
12. **Hard.** `orders_open_idx` makes a change of status more expensive. The
    seed's pages are full, which hides the difference, so make some room first:
    `ALTER TABLE orders SET (fillfactor = 90)`, then `VACUUM FULL orders`. Move
    1,000 scattered orders (`id % 1000 = 0`) to `preparing`, with the index and
    without it, and compare the records in `EXPLAIN (ANALYZE, WAL)`. Is the
    dispatch screen worth it?

## Mini-project

Give the platform a slow-query review. Reset the statistics with
`SELECT pg_stat_statements_reset()`, and the counters of the indexes with
`SELECT pg_stat_reset()`, which clears those of the whole database. Autovacuum
uses these counters too, so run `ANALYZE` after it.[^monitoring] Write a pgbench
script for each of five screens: the order history, the restaurant's tablet, the
dispatch screen, the support search, and the monthly revenue per restaurant.
Give each a weight that you find believable, and pick the ids so that popular
users and restaurants come up more often. Run them for two minutes.

Then write a verdict for each statement in `pg_stat_statements`, in the order of
total time. A verdict is three sentences: what the plan does, whether the pages
fit the rows, and what you'd change. "Leave it alone" is a good verdict if you
can defend it with a number.

You're done when these hold:

- No statement visits more than 1,000 pages per call, except the monthly
  revenue.
- `pg_stat_user_indexes` shows no index on `orders` with `idx_scan = 0`.
- Every index you added is named in at least one verdict.

To stretch it, turn the five budgets into Go tests like the one in
[`history_test.go`](./code/indexes/history_test.go).

## Sources

[^explain]:
    PostgreSQL Global Development Group,
    [_EXPLAIN_](https://www.postgresql.org/docs/18/sql-explain.html), PostgreSQL
    18 Documentation, 2025.

[^using-explain]:
    PostgreSQL Global Development Group,
    [_Using EXPLAIN_](https://www.postgresql.org/docs/18/using-explain.html),
    PostgreSQL 18 Documentation, 2025.

[^monitoring]:
    PostgreSQL Global Development Group,
    [_The Cumulative Statistics System_](https://www.postgresql.org/docs/18/monitoring-stats.html),
    PostgreSQL 18 Documentation, 2025.

[^pg18]:
    PostgreSQL Global Development Group,
    [_Release 18_](https://www.postgresql.org/docs/18/release-18.html),
    PostgreSQL 18 Documentation, 2025.

[^explain19]:
    PostgreSQL Global Development Group,
    [_EXPLAIN_](https://www.postgresql.org/docs/19/sql-explain.html), PostgreSQL
    19 Documentation, 2026.

[^cost]:
    PostgreSQL Global Development Group,
    [_Query Planning_](https://www.postgresql.org/docs/18/runtime-config-query.html),
    PostgreSQL 18 Documentation, 2025.

[^bitmap]:
    PostgreSQL Global Development Group,
    [_Combining Multiple Indexes_](https://www.postgresql.org/docs/18/indexes-bitmap-scans.html),
    PostgreSQL 18 Documentation, 2025.

[^multicolumn]:
    PostgreSQL Global Development Group,
    [_Multicolumn Indexes_](https://www.postgresql.org/docs/18/indexes-multicolumn.html),
    PostgreSQL 18 Documentation, 2025.

[^index-only]:
    PostgreSQL Global Development Group,
    [_Index-Only Scans and Covering Indexes_](https://www.postgresql.org/docs/18/indexes-index-only-scans.html),
    PostgreSQL 18 Documentation, 2025.

[^partial]:
    PostgreSQL Global Development Group,
    [_Partial Indexes_](https://www.postgresql.org/docs/18/indexes-partial.html),
    PostgreSQL 18 Documentation, 2025.

[^types]:
    PostgreSQL Global Development Group,
    [_Index Types_](https://www.postgresql.org/docs/18/indexes-types.html),
    PostgreSQL 18 Documentation, 2025.

[^createindex]:
    PostgreSQL Global Development Group,
    [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html),
    PostgreSQL 18 Documentation, 2025.

[^dropindex]:
    PostgreSQL Global Development Group,
    [_DROP INDEX_](https://www.postgresql.org/docs/18/sql-dropindex.html),
    PostgreSQL 18 Documentation, 2025.

[^hash]:
    PostgreSQL Global Development Group,
    [_Hash Indexes_](https://www.postgresql.org/docs/18/hash-index.html),
    PostgreSQL 18 Documentation, 2025.

[^brin]:
    PostgreSQL Global Development Group,
    [_BRIN Indexes_](https://www.postgresql.org/docs/18/brin.html), PostgreSQL
    18 Documentation, 2025.

[^stats]:
    PostgreSQL Global Development Group,
    [_Statistics Used by the Planner_](https://www.postgresql.org/docs/18/planner-stats.html),
    PostgreSQL 18 Documentation, 2025.

[^leis]:
    Viktor Leis, Andrey Gubichev, Atanas Mirchev, Peter Boncz, Alfons Kemper,
    and Thomas Neumann,
    [_How Good Are Query Optimizers, Really?_](https://www.vldb.org/pvldb/vol9/p204-leis.pdf),
    Proceedings of the VLDB Endowment 9(3), 2015.

[^pgss]:
    PostgreSQL Global Development Group,
    [_pg_stat_statements_](https://www.postgresql.org/docs/18/pgstatstatements.html),
    PostgreSQL 18 Documentation, 2025.

[^altersystem]:
    PostgreSQL Global Development Group,
    [_ALTER SYSTEM_](https://www.postgresql.org/docs/18/sql-altersystem.html),
    PostgreSQL 18 Documentation, 2025.

[^autoexplain]:
    PostgreSQL Global Development Group,
    [_auto_explain_](https://www.postgresql.org/docs/18/auto-explain.html),
    PostgreSQL 18 Documentation, 2025.

[^pgx]:
    Jack Christensen,
    [_pgx package documentation_](https://pkg.go.dev/github.com/jackc/pgx/v5),
    version 5.14.1, 2026.

[^prepare]:
    PostgreSQL Global Development Group,
    [_PREPARE_](https://www.postgresql.org/docs/18/sql-prepare.html), PostgreSQL
    18 Documentation, 2025.

[^planadvice]:
    PostgreSQL Global Development Group,
    [_pg_plan_advice_](https://www.postgresql.org/docs/19/pgplanadvice.html) and
    [_pg_stash_advice_](https://www.postgresql.org/docs/19/pgstashadvice.html),
    PostgreSQL 19 Documentation, 2026.

[^opclass]:
    PostgreSQL Global Development Group,
    [_Operator Classes and Operator Families_](https://www.postgresql.org/docs/18/indexes-opclass.html),
    PostgreSQL 18 Documentation, 2025.

[^fk]:
    PostgreSQL Global Development Group,
    [_Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html),
    PostgreSQL 18 Documentation, 2025.

[^vacuum]:
    PostgreSQL Global Development Group,
    [_Routine Vacuuming_](https://www.postgresql.org/docs/18/routine-vacuuming.html),
    PostgreSQL 18 Documentation, 2025.

[^ordering]:
    PostgreSQL Global Development Group,
    [_Indexes and ORDER BY_](https://www.postgresql.org/docs/18/indexes-ordering.html),
    PostgreSQL 18 Documentation, 2025.

[^rowcompare]:
    PostgreSQL Global Development Group,
    [_Row and Array Comparisons_](https://www.postgresql.org/docs/18/functions-comparisons.html),
    PostgreSQL 18 Documentation, 2025.

[^hot]:
    PostgreSQL Global Development Group,
    [_Heap-Only Tuples_](https://www.postgresql.org/docs/18/storage-hot.html),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Markus Winand, [_Use The Index, Luke_](https://use-the-index-luke.com/). The
  best explanation of B-trees for developers, free to read, and careful about
  what differs between databases.
- Henrietta Dombrovskaya, Boris Novikov, and Anna Bailliekova, _PostgreSQL Query
  Optimization_, 2nd edition, Apress. A whole book of what this chapter does in
  a few pages, with more patience for long reports.
- The paper by Leis and others, cited above. Read section 3 for how wrong
  estimates get, and section 4 for when that hurts. It's more often once you
  have many indexes.
- The
  [handbook entry on indexing](../../system-design/core-concepts/database-indexing.md),
  for how B-trees compare with LSM trees and hash indexes in general.
