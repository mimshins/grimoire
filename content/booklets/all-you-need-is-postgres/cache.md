---
title: Cache
summary:
  How far indexes, a materialized view, and an unlogged table take a page that
  everybody opens at once, and what Redis still does better.
type: role
status: reviewed
tags: [postgresql, caching, performance]
last-verified: 2026-12-30
chapter: 9
terms:
  buffer cache: "#the-cache-you-already-have"
  UNLOGGED: "#a-table-that-may-forget"
  TTL: "#a-table-that-may-forget"
  cache stampede: "#the-moment-an-entry-expires"
  materialized view: "#1-a-materialized-view"
  single flight: "#one-builder-at-a-time"
  advisory lock: "#one-builder-at-a-time"
  probabilistic early refresh: "#refresh-it-before-it-expires"
  sweeper: "#throw-it-away"
  pg_prewarm: "#3-pg_prewarm-or-an-instance-of-its-own"
---

# Cache

## TL;DR

- Find the missing index before you build a cache. Postgres already keeps busy
  data in memory, so only a query that sums up a lot of rows gains much from
  one.
- A materialized view stores the answer for everything at once. Refresh it
  `CONCURRENTLY`, which needs a unique index, and readers never wait.
- An `UNLOGGED` table with an expiry time holds any value under any key. A crash
  empties it, and standbys can't read it, so keep only what you can work out
  again.
- When a busy entry expires, everybody wants to rebuild it. An advisory lock
  lets one of them do it. Refreshing a little early means the others don't wait.
- Redis is hard to beat at throwing things away. For a small lookup, the network
  decides the latency of both.

## The problem

Little Spoon 1 sells more food than any other restaurant on the platform. On
Friday evenings that also makes it the most expensive page we serve.

There's nothing special on it. It shows a rating of 4.2 from 4,211 reviews, a
typical delivery time of 29 minutes, the three dishes that people order most,
and the menu. Around ten to seven, everyone who has a phone and no plans for
dinner opens it. Kofi, who joined the backend team this month, watches the
database's CPU climb on the office screen until it runs out of screen. The page
goes blank for a while. People close it and open it again, and now the database
is working on both requests.

Kofi asks Ines what is so hard about the number 4.2.

It's a fair question. To print it, the page reads all 22,308 orders of the
restaurant and looks up which of them have a review. A moment later it does the
same for the next customer, and arrives at 4.2 again. One more furious review
would move the average by less than a thousandth. The answer stays the same all
evening, and we work it out several times a second.

So we want to keep it. The usual place is Redis: build the page once, store it
for a minute, and hand out copies. That works, and it leaves two systems that
know the price of a butter chicken. When the price goes up, somebody has to
change it in both, and a crash between the two changes brings back the dual
write from [chapter 0](./premise-and-setup.md#one-order-seven-systems).

```mermaid
flowchart LR
  accTitle: The restaurant page before and after this chapter
  accDescr: Before, the page service reads Redis and Postgres, and the menu service must write to both. After, both services use only Postgres, which holds the orders and the cached pages.
  subgraph Before
    A1[Page service] -->|"reads"| R1[Redis]
    A1 -->|"reads"| P1[(Postgres)]
    M1[Menu service] -->|"writes"| P1
    M1 -->|"writes"| R1
  end
  subgraph After
    A2[Page service] -->|"reads"| P2[(Orders and cached pages)]
    M2[Menu service] -->|"writes"| P2
  end
```

_Figure: With the copy beside the original, a new price and the end of the old
page fit in one transaction._

## Requirements

- The numbers on the page may be a minute old. A price may not: once the change
  is committed, the next visitor sees it.
- When a popular page expires, it is built once, and not once per visitor.
- Losing the whole cache costs time and no data.

We assume that a page is opened far more often than it changes. If that isn't
true of yours, a cache will only add work.

## How it works

### The cache you already have

Postgres keeps the pages it has recently read in shared memory, in the _buffer
cache_. Behind it, the operating system keeps file contents in the memory that
nobody else wants, and Postgres counts on that too.[^buffers] So the data on
your busy page is in memory already. Before you store anything a second time,
find out what the database is still doing when nothing comes from disk.

To make that easy to measure, the page is one function. You give it a
restaurant, and it returns the finished JSON:

```sh
docker compose exec db psql -U delivery -f /code/cache/page.sql
```

```sql
EXPLAIN (ANALYZE, COSTS OFF) SELECT restaurant_page(1644);
```

```text
 Result (actual time=63.303..63.304 rows=1.00 loops=1)
   Buffers: shared hit=5878 read=23530
 ...
 Execution Time: 63.307 ms
```

That's Quiet Table 1644, where Bram ordered, on the second run. (The first one
in a session also reads the system catalogs.) It has 301 orders in a year, and
we touched 29,408 pages of 8 kB to find them. `hit` means that the page was in
the buffer cache, and `read` that Postgres had to ask the operating system. Add
them up before you worry about the difference. Thirty thousand pages for 301
orders means that we're reading whole tables to find a handful of rows, and
doing it from memory only makes it a faster mistake.

What's missing is two indexes. The first is from
[chapter 4](./indexes-explain-optimization.md):

```sql
CREATE INDEX IF NOT EXISTS orders_restaurant_placed_idx
  ON orders (restaurant_id, placed_at);
CREATE INDEX IF NOT EXISTS menu_items_restaurant_idx
  ON menu_items (restaurant_id);
```

| Page             | Orders | Pages before | Pages with indexes | Time, with |
| ---------------- | ------ | ------------ | ------------------ | ---------- |
| Quiet Table 1644 | 301    | 29,408       | 4,974              | 1.1 ms     |
| Little Spoon 1   | 22,308 | 47,337       | 43,143             | 129 ms     |

The times are from a warm Postgres 18.7 in Docker on an Apple M4 Pro, held to
one CPU core, with nobody else on it. That goes for every time in this chapter.

Selma's page is done. It takes about a millisecond, and most restaurants on the
platform look like hers: the median one has 354 orders. A cache in front of
these pages would save nothing that a customer could notice, and it would be one
more thing that can be out of date.

Little Spoon 1 hardly got better. The index finds its 22,308 orders at once, and
then they all have to be read, along with their items. The database goes through
337 MB of pages to produce 1 kB of JSON. For one visitor, 129 ms is fine. A core
can do that about eight times a second, and then it's full. We tried an index
that holds every column we need from `orders`. It halved the pages and saved
next to no time, because nothing is being searched for. The buffer cache
remembers pages, and what we want remembered is the answer.

That's the test for whether you need the rest of this chapter. Index first, run
it again warm, and look at the page count. If it's still large, the query is
summing something up, and then a cache pays.

### A table that may forget

An answer could go into any table. But an ordinary table takes better care of it
than we need. Every change is first written to the write-ahead log, the commit
waits until the log is on disk, and every standby gets a copy. For an order you
want all of that. For something we can work out again in a moment, it's a lot of
ceremony.

An `UNLOGGED` table skips the log. Load the tables of this chapter, and compare
the two kinds while we store the 2,000 menus of the city:

```sh
docker compose exec db psql -U delivery -f /code/cache/schema.sql
```

```sql
CREATE TABLE cache_logged (LIKE cache_entries INCLUDING ALL);

EXPLAIN (ANALYZE, WAL, COSTS OFF, TIMING OFF, BUFFERS OFF, SUMMARY OFF)
INSERT INTO cache_logged (key, value, took, expires_at)
SELECT 'menu:' || restaurant_id,
       json_agg(json_build_object('name', name, 'price', price) ORDER BY id),
       interval '1 ms', now() + interval '1 hour'
FROM menu_items
GROUP BY restaurant_id;
```

```text
 Insert on cache_logged (actual rows=0.00 loops=1)
   WAL: records=4012 fpi=1 bytes=2100101
   ->  Subquery Scan on "*SELECT*" (actual rows=2000.00 loops=1)
         ...
```

Change the name of the table to `cache_entries` and run the same statement:

```text
 Insert on cache_entries (actual rows=0.00 loops=1)
   ->  Subquery Scan on "*SELECT*" (actual rows=2000.00 loops=1)
         ...
```

The first insert wrote 2.1 MB of log. In the second plan the `WAL` line is
missing, because there was nothing to report. Drop `cache_logged` when you've
seen enough of it.

The commit gets cheaper too. A transaction that wrote only to unlogged tables
doesn't wait for the log to reach the disk, because after a crash there would be
nothing to save.[^xact]

Kill the server, so that it gets no chance to tidy up, and look at what is left:

```sh
docker compose kill db
docker compose up -d --wait
```

```sql
SELECT (SELECT count(*) FROM orders)             AS orders,
       (SELECT count(*) FROM restaurant_summary) AS summaries,
       (SELECT count(*) FROM cache_entries)      AS entries;
```

```text
 orders  | summaries | entries
---------+-----------+---------
 1000000 |      2000 |       0
```

A million orders came through, and so did the summaries, an ordinary logged
relation that we'll get to shortly. All 2,000 menus are gone. Postgres can't
tell whether the pages of an unlogged table are intact, since the log is what it
would check them with. So after a crash or an unclean shutdown it empties the
table.[^unlogged] A polite `docker compose restart` keeps the contents, which is
why people find out about this on a bad day.

> [!WARNING]
> An unlogged table is for data you can work out again. Sessions, carts, and
> counters look like cache entries until the first crash.

What the table lacks, compared with Redis, is any sense of time. Each entry
therefore gets a _TTL_, a time to live, stored as the moment when it ends:

```sql
CREATE UNLOGGED TABLE cache_entries (
  key        text PRIMARY KEY,
  value      json NOT NULL,
  took       interval NOT NULL,
  expires_at timestamptz NOT NULL
) WITH (fillfactor = 50);
```

`value` is `json` and not `jsonb`, because we only store it and hand it back,
and `json` keeps the text as it came.[^json] `took` is for solution 2, and so is
the `fillfactor`.

### The moment an entry expires

Here is the cache that everybody writes first. Look for the entry. If it's
there, return it. If it isn't, build the page, store it, and return that.

It's fine for one visitor. Now give the page ten visitors a second, and let it
take half a second to build. The entry expires. The first visitor misses and
starts building. Half a second later there is an entry again, but five people
have come in meanwhile, and none of them found one. So all five are building the
same page. They're also slowing each other down, which stretches the half
second, which lets more people in. This is a _cache stampede_, and its size is
roughly the request rate times the time to build.[^xfetch]

```mermaid
sequenceDiagram
  accTitle: A stampede, and the lock that stops it
  accDescr: Without a lock, visitors A and B both miss and both build the page. With a lock, A builds it while B waits for the entry and then reads it.
  participant A as Visitor A
  participant P as Postgres
  participant B as Visitor B
  Note over A,B: without a lock
  A->>P: miss, build the page
  B->>P: miss, build it as well
  Note over A,B: with a lock
  A->>P: miss, lock taken, build
  B->>P: miss, lock is busy
  A->>P: store the page
  P-->>B: the page A built
```

_Figure: The lock changes who does the work. B still has to wait for it._

A stampede is a cruel kind of bug, since it needs traffic to exist. On your
laptop the cache works. In the evening it fails, at the one moment you added it
for. The handbook's entry on
[cache stampedes](../../system-design/reliability/cache-stampede.md) goes
through the defenses in general.

## Three solutions

### 1. A materialized view

Little Spoon 1's page is expensive because of a few numbers and three names. So
we could work those out for every restaurant in one go, and store the result. A
_materialized view_ does that: it's a query whose result is kept like a table
until you ask for a new one.

```sql
CREATE MATERIALIZED VIEW restaurant_summary AS
SELECT r.id AS restaurant_id, s.orders, s.typical_minutes, s.rating, s.reviews,
       p.popular
FROM restaurants AS r
LEFT JOIN ( ... ) AS s ON s.restaurant_id = r.id
LEFT JOIN ( ... ) AS p ON p.restaurant_id = r.id;
```

The two subqueries are the ones from the page, with a `GROUP BY` where the page
had one restaurant. They're in [`cache/schema.sql`](./code/cache/schema.sql).
Building the view for all 2,000 restaurants touches 35,499 pages, fewer than the
page of Little Spoon 1 does by itself. That page is so big that Postgres already
reads all of `order_items` for it. While it's in there, it may as well count for
the other 1,999.

The page now takes its numbers from the view and its menu from the table:

```sql
SELECT r.name, s.rating, s.reviews, s.typical_minutes, s.popular,
       (SELECT json_agg(json_build_object('name', m.name, 'price', m.price)
                        ORDER BY m.id)
        FROM menu_items AS m
        WHERE m.restaurant_id = r.id) AS menu
FROM restaurants AS r
LEFT JOIN restaurant_summary AS s ON s.restaurant_id = r.id
WHERE r.id = 1;
```

Run it under `EXPLAIN (ANALYZE)` and it touches 9 pages, down from 43,143. And
notice what happened to the hard requirement. A price is never out of date,
because we never copied it. We cached the slow part and left the part that has
to be right alone. The `LEFT JOIN` is for a restaurant that opened after the
last refresh. It isn't in the view yet, and it would like to sell something
anyway.

The numbers stay as they are until somebody refreshes them. The plain command
locks the view against everyone, readers included, while it runs.[^locks] On a
page that is open all evening you want the other one:

```sql
REFRESH MATERIALIZED VIEW CONCURRENTLY restaurant_summary;
```

If you do this to a view of your own, chances are that you'll meet this first:

```text
ERROR:  cannot refresh materialized view "delivery.restaurant_summary"
        concurrently
HINT:  Create a unique index with no WHERE clause on one or more columns of
       the materialized view.
```

The concurrent refresh runs the query, compares the result with what is stored,
and changes only the rows that differ.[^matview] To pair up old and new rows it
needs a unique index on plain columns, covering all rows.[^refresh] Ours is on
`restaurant_id`.

You can watch it be frugal. Add five one-star reviews for Quiet Table 1644,
which Selma would like us to take out again afterwards, and refresh:

```sql
SELECT pg_stat_reset_single_table_counters('restaurant_summary'::regclass);

INSERT INTO reviews (order_id, rating, created_at)
SELECT o.id, 1, timestamptz '2026-11-27 19:00+00'
FROM orders AS o
LEFT JOIN reviews AS v ON v.order_id = o.id
WHERE o.restaurant_id = 1644 AND o.status = 'delivered' AND v.id IS NULL
ORDER BY o.id
LIMIT 5;

REFRESH MATERIALIZED VIEW CONCURRENTLY restaurant_summary;

SELECT n_tup_ins, n_tup_upd, n_tup_del
FROM pg_stat_user_tables
WHERE relname = 'restaurant_summary';
```

```text
 n_tup_ins | n_tup_upd | n_tup_del
-----------+-----------+-----------
         1 |         0 |         1
```

One row out, one row in, and 1,999 left alone. (Her rating went from 4.4 to 4.1,
so do take them out again, with
`DELETE FROM reviews WHERE rating = 1 AND created_at = '2026-11-27 19:00+00'`,
and refresh once more.) If the counters still say zero, look again in a second,
because they arrive with a small delay. The query itself ran in full, though. A
refresh costs about the same whether one review came in or ten thousand, and
that is where this solution ends. One day the refresh takes longer than the
staleness you can accept. Or there are too many possible answers to work them
all out. Then you need something that builds on demand.

Somebody also has to run it. A schedule from [chapter 11](./scheduler.md) does,
once a minute.

### 2. An unlogged table that builds on demand

Not everything fits a view. The search page depends on what was typed, the
filters, and the page number, and nobody wants to store every combination in
advance. For that we have `cache_entries`, and a small Go package around it,
[`cache.go`](./code/cache/cache.go). This is how the restaurant page would use
it:

```go
pages := cache.Cache{Pool: pool, TTL: time.Minute, Beta: 1}

page, err := pages.Get(ctx, "restaurant:1",
	func(ctx context.Context, tx pgx.Tx) (page json.RawMessage, err error) {
		err = tx.QueryRow(ctx, `SELECT restaurant_page($1)`, 1).Scan(&page)
		return page, err
	})
```

`Get` returns the entry if there is a live one, and otherwise calls the function
and stores what it returns. The rest of the package is about who gets to call
it.

#### One builder at a time

Letting one caller do the work while the others wait for its result is called
_single flight_. Inside one process, Go has a package for it.[^singleflight]
With eight servers that would still leave eight builders, so the lock should be
in a place all of them can see.

Postgres has such a lock. An _advisory lock_ is a lock on a number, and the
number means whatever your application says it means.[^advisory]
[Chapter 10](./locks-and-rate-limiting.md) takes them apart. For now, one line
is enough:

```sql
SELECT pg_try_advisory_xact_lock(hashtextextended('cache ' || $1, 0));
```

The hash turns our key into the number. `try` means that the function returns
false at once if somebody else has the lock. And `xact` ties it to the
transaction, so it goes away with a commit, an error, or a crash of the program.

A machine that drops off the network is another matter. Its connection can look
open to Postgres for hours, and the lock stays with it. So a build gets ten
seconds, set as its `transaction_timeout`, and then Postgres ends the
session.[^timeout] The build also carries on when its visitor leaves. Otherwise
a page that takes longer than people's patience would be started by everyone and
finished by nobody.

Whoever gets the lock looks for the entry once more, since another builder may
have finished a moment earlier. Then it builds the page and stores it in the
same transaction:

```sql
INSERT INTO cache_entries (key, value, took, expires_at)
VALUES ($1, $2, clock_timestamp() - now(), now() + $3)
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    took = EXCLUDED.took,
    expires_at = EXCLUDED.expires_at;
```

Inside a transaction, `now()` is the time at which it began. So the TTL counts
from before the page was read, and `took` is the time the build needed.

Whoever doesn't get the lock sleeps for 25 milliseconds and looks again. We
could have used the version of the lock that waits. But every waiter would then
sit on a connection, and a popular page could use up the whole pool with people
doing nothing.

#### Refresh it before it expires

With the lock, a page is built once per expiry. The other visitors still arrive
at an empty shelf and have to wait. It would be nicer if someone had rebuilt the
page just before it ran out, while the old copy was still good.

If everybody starts two seconds early, though, we've moved the stampede by two
seconds. The trick is to let each reader roll a die, and to load the die more
and more as the end comes closer. It comes from a paper by Vattani,
Chierichetti, and Lowenstein, who call it XFetch.[^xfetch] A reader refreshes
early if

```text
now - took * beta * ln(random) >= expires_at
```

The logarithm of a number between 0 and 1 is negative, so the left side is the
present plus a random head start. Usually that is short, and now and then it is
long. Because it's scaled by `took`, a page that needs ten seconds to build gets
started on much earlier than one that needs ten milliseconds. This is what the
column is for. `beta` is normally 1, and a larger value refreshes earlier.

Two people open a page that took half a second to build. It has one second left
before it expires. The first draws 0.6, whose logarithm is about -0.51, so her
head start is 0.26 seconds. That doesn't reach the end, and she gets the stored
copy. The second draws 0.1. The logarithm is about -2.3, his head start is 1.15
seconds, and he rebuilds the page. Any draw below 0.135 would have done the
same.

That is a chance of 13.5%. In general, a reader who comes `r` seconds before the
end refreshes with probability `exp(-r / (beta * took))`. For the same page:

| Time left         | 5 s    | 2 s  | 1 s   | 0.5 s | 0.1 s |
| ----------------- | ------ | ---- | ----- | ----- | ----- |
| Chance to refresh | 0.005% | 1.8% | 13.5% | 36.8% | 81.9% |

A quiet page will probably expire before anyone draws a lucky number, and nobody
minds. A busy one has so many readers in the last second or two that one of them
almost certainly does. The nice part is that you don't have to know which kind
you have. The authors prove that the exponential distribution is the best choice
for this when the request rate is unknown.[^xfetch]

In SQL it's one more column in the lookup:

```sql
SELECT value, expires_at,
       now() - took * $2::float8 * ln(1 - random()) >= expires_at AS due
FROM cache_entries
WHERE key = $1 AND expires_at > now();
```

We write `1 - random()` because `random()` can return exactly 0,[^random] and
the logarithm of 0 is an error, however rarely you'd see it. A reader for whom
the entry is `due` tries the lock. If somebody already has it, the reader takes
the old copy and leaves. The same happens if the build fails. The paper does
without a lock, and accepts that sometimes a few readers refresh at once. We
have one lying around anyway.

#### Count the builds

The command [`stampede`](./code/cmd/stampede/main.go) opens the page of Little
Spoon 1 ten times a second for ten seconds, with a TTL of three seconds. It does
so three times: with the cache that everybody writes first, with the lock, and
with the lock and the early refresh. Each round starts with a fresh entry. On an
idle database this page builds too fast to cause much trouble, so the command
adds a sleep of half a second to every build. That half second is ours, and it
stands in for a database that is busy with everyone else.

```sh
export DATABASE_URL="postgres://delivery:delivery@127.0.0.1:5432/delivery"
DATABASE_URL="$DATABASE_URL?pool_max_conns=10" go run ./cmd/stampede
```

```text
                        requests  built  waited  slowest
no protection                100     17       0    1.29s
lock                         100      3      18    690ms
lock + early refresh         100      5       0    690ms
```

`waited` counts the visitors who needed more than 50 milliseconds although they
built nothing. Without protection, the page ran out three times in those ten
seconds and was built 17 times. The lock brought it down to 3 builds, one per
expiry, and turned everyone else in that moment into a waiter: 18 people looking
at a spinner.

In the last row nobody waited, except the readers who did the building. They
also built more often, 5 times where 3 would have done, and it will be another
number on your machine, because of the dice. That's the price of starting early,
and it looks high because our entries live for only three seconds. The head
start depends on the time to build and hardly on the TTL. With a TTL of a
minute, being a second or two early costs you very little.

#### A price is not a rating

A rating may be a minute old. If you cache the whole page, the price in it may
be too, and that breaks our promise. So whoever changes a price has to remove
the entry, and the obvious way has a hole in it. The butter chicken goes from
14.50 to 15.00 while somebody is building the page:

1. The builder reads the menu, with the old price of 14.50.
2. The menu service commits 15.00, and deletes the entry. There is none to
   delete.
3. The builder stores the page it has built, which says 14.50.

Now the old price is in the cache with almost a full minute to live, and
everyone did their job. `Invalidate` closes the hole by taking the builder's
lock first. It waits until a running build is finished, deletes what that build
stored, and holds the lock until the price is committed:

```go
err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `UPDATE menu_items SET price = $2 WHERE id = $1`,
		itemID, price)
	if err != nil {
		return err
	}
	return cache.Invalidate(ctx, tx, "restaurant:1")
})
```

The new price and the end of the old page are one transaction. If it rolls back,
the entry is still there. This is the thing Redis can't give you, however fast
it is. The cost is that a price change may have to wait for one build.

This works at Read Committed, the default, where the delete looks again after
the wait. At Repeatable Read it would still see the table as it was before the
build finished, and find nothing to delete. `Invalidate` returns an error there.

#### Throw it away

Redis removes expired keys by itself. A table doesn't. An expired row is
invisible to `Get`, but it stays on disk until someone deletes it, and for that
we need a _sweeper_:

```sql
DELETE FROM cache_entries WHERE expires_at <= now();
```

Every few minutes is enough, because the sweeper only saves space. The lookup
checks the time itself. You may feel an urge to put an index on `expires_at`, to
make the sweeper fast. Resist it. Every refresh changes `expires_at`, and with a
B-tree on it, no refresh can be a _HOT update_, the cheap kind from
[chapter 5](./internals.md) that the indexes never hear about.[^hot] We
refreshed random menus 4,000 times and counted, with and without:

```sh
docker compose exec db pgbench -U delivery -n -t 4000 \
  -f /code/cache/refresh.sql delivery
```

| `fillfactor` | Index on `expires_at` | HOT refreshes | Table, before and after | Indexes, before and after |
| ------------ | --------------------- | ------------- | ----------------------- | ------------------------- |
| 100          | no                    | 3,709         | 2,040 kB, 2,336 kB      | 112 kB, 120 kB            |
| 50           | no                    | 4,000         | 4,040 kB, 4,040 kB      | 112 kB, 112 kB            |
| 50           | yes                   | 0             | 4,040 kB, 4,040 kB      | 152 kB, 240 kB            |

The `fillfactor` of 50 tells Postgres to leave half of each page free on insert,
so there is room for the next version. It costs us twice the space and gets the
last 291 refreshes in line. The index is the bigger matter. It turns every
refresh into work for both indexes, to save a sweep from reading 4 MB every few
minutes.

### 3. pg_prewarm, or an instance of its own

The third way leaves the queries alone and gives them better hardware to stand
on.

After a restart the buffer cache is empty, and the first customers pay for
filling it. The extension `pg_prewarm` reads a table or an index into memory
before they come:

```sql
CREATE EXTENSION pg_prewarm SCHEMA public;
SELECT pg_prewarm('orders') AS orders,
       pg_prewarm('orders_restaurant_placed_idx') AS its_index;
```

```text
 orders | its_index
--------+-----------
  12282 |      3853
```

The numbers are pages. We restarted the server and opened Selma's page, once
without this and once after it. Without, 1,336 pages weren't in the buffer
cache. With it, 1,017 still weren't. We hadn't loaded `order_items` or
`reviews`, and there was no room to, since these two relations already fill 126
MB of a buffer cache of 128 MB. So give `shared_buffers` a sensible size first.
For a dedicated server, the manual's starting point is a quarter of the
memory.[^buffers]

Prewarmed pages get no special protection, and if you load more than fits, the
later ones push out the earlier ones.[^prewarm] The extension can also do this
for you. Add it to `shared_preload_libraries`, next to the `pg_stat_statements`
of [chapter 4](./indexes-explain-optimization.md), and a background worker
writes down every five minutes which pages are in memory, and loads them again
after a restart.[^prewarm]

That helps after a restart, and only then. The cache itself can become the
problem, when its writes keep vacuum busy or its entries push your orders out of
memory. Then move it to a Postgres of its own. Nothing in it has to survive, so
you can run it in a way that would get you fired anywhere else:

```yaml
services:
  cache:
    image: postgres:18
    tmpfs:
      - /var/lib/postgresql:size=256m
    volumes:
      - ./cache/entries.sql:/docker-entrypoint-initdb.d/entries.sql:ro
```

The data directory is in memory. When this server stops, it forgets everything,
including that it was ever a database, and starts again as a new one with an
empty `cache_entries`. The complete file is
[`compose.cache.yaml`](./code/cache/compose.cache.yaml):

```sh
docker compose -f compose.yaml -f cache/compose.cache.yaml up -d --wait cache
```

Give the `Cache` a pool for that server, and let the build function query the
main one instead of using `tx`. The lock and the early refresh work as before.
`Invalidate` doesn't. The price is in one database now and the page in another,
so you're back to two writes and a gap between them. You have rebuilt the
arrangement with Redis, using a program that is worse at it. The page also needs
both servers now. When the cache is down or full, `Get` returns an error, and
it's up to the caller to build the page without it, for a limited number of
visitors at once. Its advantage is that your team already knows how to run it.
Have a measurement in hand before you do this, and measure Redis while you're at
it.

## Comparison

|                         | Materialized view              | Unlogged table                   | Instance of its own          |
| ----------------------- | ------------------------------ | -------------------------------- | ---------------------------- |
| Fits                    | one answer per row, all known  | any key, built on demand         | the same, under heavy writes |
| Staleness               | refresh interval, plus its run | TTL, or none with `Invalidate`   | TTL                          |
| After a crash           | still there                    | empty                            | empty                        |
| On a standby            | readable                       | not readable                     | has none                     |
| Ends with a data change | no                             | yes, same transaction            | no                           |
| What you maintain       | a schedule                     | about 170 lines of Go, a sweeper | the same, and a server       |

Latency isn't in the table, because it would say the same thing in every column.
Reading an entry by its key took Postgres less than 0.03 ms on our machine,
planning included. Redis is faster than that. Its documentation puts the
processing time of a typical command below a microsecond, and in the same text
gives about 200 microseconds as the typical latency of a 1 Gbit/s
network.[^redis-latency] Your request pays for the network in both cases, and
there the difference between the two servers mostly disappears. What does count
is how often you cross it. A page that takes its rating and its menu from
Postgres in one query makes one trip. Ask Redis for the rating and Postgres for
the menu, one after the other, and it makes two.

## Recommendation

Start with no cache. Add the index, measure again, and stop there if the page is
fast. For most of our restaurants it was.

Then use a materialized view, and cache only the slow part of the page. This is
what we do for the restaurant page. It has the least code, readers never build
anything, so there is no stampede, and prices are always live.

Use the unlogged table when the possible answers can't be listed in advance, or
when refreshing all of them costs more than building the few that people ask
for. Take the lock and the early refresh along from the beginning. They are
short, and you won't enjoy adding them during the evening that proves you need
them.

The separate instance is for a cache that you've measured to be in the way.

## Failure modes

**The crash that costs twice.** The server goes down at ten past seven and is
back within a minute. The cache is empty, and every page is a miss at once. The
lock helps per page, but a thousand different pages still means a thousand
builds. So test your evening load with an empty table. If the database can't
serve it, your cache has stopped being an optimization and become a part you
can't run without. Limit how many builds run at once, or warm the busiest pages
before you let people in.

**A read that moves to a standby.** Unlogged tables are not
replicated.[^unlogged] The table exists on a standby, and reading it is an
error:

```text
ERROR:  cannot access temporary or unlogged relations during recovery
```

After a failover the new primary has the table, and it's empty. That's the crash
from above again, on a new machine. The materialized view is copied like any
table, so a standby can serve pages built on it, if you accept a price that is
as old as the standby is behind.

**A price that changes somewhere else.** Support has a script for wrong prices,
and it has never heard of `Invalidate`. Neither has the person at the `psql`
prompt. No query fails, and customers read the old price until the page is built
again. If more than one program changes prices, put the lock and the delete in a
trigger on `menu_items`, or don't cache the price.

**A build that takes longer than the TTL.** The TTL counts from the start of the
build, so such an entry has expired by the time it's stored. Everyone who waited
for it builds it again, one after the other. You won't choose a TTL like that,
but a build that slows down on a busy evening can get you there. Keep the TTL
many times longer than the slowest `took`.

**A refresh that is always running.** Only one refresh at a time can run on a
view.[^refresh] If it takes 70 seconds and you start one every minute, they form
a line. Let the schedule skip a run while the last one is still going, and put
an alert on its duration.

**A column that changes every time.** Someone adds `now() AS refreshed_at` to
the view, to show how fresh it is. Now every row differs at every refresh, and
the frugal refresh rewrites all 2,000 of them. Exercise 3 shows it.

**An entry that can't be built.** If the build fails and there's no old copy,
each waiting visitor takes the lock in turn, tries, and fails too. They at least
do it one after another. Give the context a deadline, so they don't queue for
longer than a person would. If an early refresh fails, the reader gets the old
copy and the error is dropped, so log it in the build function. And "there is no
such restaurant" is an answer. Return the JSON value `null` for it, and it's
cached like any other.

**Everything expires together.** Entries that were stored in the same second
with the same TTL end in the same second. If you fill the table with a script,
add a few random seconds to each `expires_at`.

## Observe it

How full is the table, how much of it is dead weight, and what is expensive to
build?

```sql
SELECT count(*) AS entries,
       count(*) FILTER (WHERE expires_at <= now()) AS expired,
       pg_size_pretty(pg_total_relation_size('cache_entries')) AS on_disk,
       max(took) AS slowest_build
FROM cache_entries;
```

```text
 entries | expired | on_disk |  slowest_build
---------+---------+---------+-----------------
    2001 |       1 | 4168 kB | 00:00:00.663957
```

That was after the stampede, with the 2,000 menus back in the table. The one
expired entry is Little Spoon 1. If `expired` keeps growing, the sweeper isn't
running. A `slowest_build` that creeps up means a growing stampede for anyone
who still caches without the lock.

Do the refreshes stay HOT? If `hot` falls far behind `refreshed`, look for a new
index on the table, or for values that have outgrown the free space:

```sql
SELECT n_tup_upd AS refreshed, n_tup_hot_upd AS hot, n_dead_tup AS dead
FROM pg_stat_user_tables
WHERE relname = 'cache_entries';
```

How long does the view take? `pg_stat_statements` from
[chapter 4](./indexes-explain-optimization.md) counts refreshes as well:

```sql
SELECT calls, round(mean_exec_time) AS mean_ms, round(max_exec_time) AS max_ms
FROM pg_stat_statements
WHERE query ILIKE 'refresh materialized view%';
```

And how often does the buffer cache have what is asked for?

```sql
SELECT relname, heap_blks_hit, heap_blks_read,
       round(100.0 * heap_blks_hit
             / nullif(heap_blks_hit + heap_blks_read, 0), 1) AS hit_percent
FROM pg_statio_user_tables
ORDER BY heap_blks_hit + heap_blks_read DESC
LIMIT 4;
```

Be careful with that last one. A `read` may have come from the operating
system's memory and cost very little. A `hit` is still work, and a small table
that is read from end to end by every query scores close to 100%. Watch the
number for sudden changes. To judge a query, count its pages.

The one number you can't get from SQL is your own hit rate, since a miss in
`cache_entries` leaves no trace there. Count it in the application, where you
know which it was.

## When to leave Postgres

- **You need answers faster than a network round trip.** Then Redis won't help
  you either. Keep a small copy in the memory of each server process, for a few
  seconds, and accept that the copies disagree for that long.
- **The cache is mostly writes.** Every refresh makes a dead row version, and
  every sweep makes more. When vacuum on `cache_entries` is always busy and the
  updates have stopped being HOT, you're using a database to hold things that
  change faster than they are read.
- **You want a memory limit.** Redis can be told how much memory to use, and
  which keys to evict when it's full, for example those that weren't used
  lately.[^redis-eviction] A table grows until the sweeper comes. To know what
  was used lately, we'd have to write on every read.
- **The value isn't a value.** Leaderboards, sets, and counters that change
  thousands of times a second are what Redis has its data types for.

The way out is short, because the callers only know `Get`. Put Redis behind it,
key by key, and keep the TTL. What takes thought is `Invalidate`, which loses
its transaction. Publish an event with the price change, as in
[chapter 8](./event-bus.md), and let a consumer delete the key. The page will be
wrong for a moment, and the TTL is there for the time the consumer is down. The
handbook has more on
[keeping a cache and a database consistent](../../system-design/interview-problems/cache-database-consistency.md).

## Cheat sheet

| You want to                     | Do this                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| Know whether a cache would help | Index, run `EXPLAIN (ANALYZE)` warm, and look at the page count                                   |
| Cache a summary of every row    | A materialized view with a unique index                                                           |
| Refresh it while people read    | `REFRESH MATERIALIZED VIEW CONCURRENTLY`                                                          |
| Cache any value                 | `UNLOGGED` table with `key`, `value`, `took`, `expires_at`                                        |
| Let one caller build            | `pg_try_advisory_xact_lock(hashtextextended('cache ' \|\| key, 0))`, with a `transaction_timeout` |
| Spare the others the wait       | Refresh if `now() - took * ln(1 - random()) >= expires_at`                                        |
| End an entry with the data      | Take the same lock, then delete, in the transaction of the change                                 |
| Keep refreshes cheap            | No index on `expires_at`, and a `fillfactor` of 50                                                |
| Clean up                        | Delete expired rows every few minutes                                                             |
| Survive a crash                 | Test your peak with an empty cache                                                                |
| Read a cache on a standby       | A materialized view. An unlogged table can't                                                      |

## Self-check

Answers are in [appendix A](./solutions.md).

1. The page of Quiet Table 1644 is served from the buffer cache without a single
   read from disk, and it's still slow without an index. Why?
2. Why does `REFRESH MATERIALIZED VIEW CONCURRENTLY` need a unique index, and
   the plain refresh doesn't?
3. The lock brings the number of builds down to one per expiry. What does the
   early refresh add to that?
4. You restart Postgres for a minor upgrade, and the next week the machine loses
   power. What is in `cache_entries` after each?
5. Why does `Invalidate` take the lock before it deletes, and not only delete?

## Exercises

1. **Easy.** Fill `cache_entries` with the 2,000 menus. Find a way to stop the
   server that keeps them and one that doesn't.
2. **Easy.** A page takes two seconds to build. How likely is a reader to
   refresh it four seconds before it expires, with a `beta` of 1? Work it out,
   then check with 100,000 rolls of `random()` in SQL.
3. **Medium.** Build a copy of `restaurant_summary` with a column
   `now() AS refreshed_at`, and show what a concurrent refresh does to it. Then
   give the page its "updated a minute ago" without that cost.
4. **Medium.** Kill the builder. In one session, open a transaction, take the
   lock for `restaurant:1`, and sleep. From a second session, show that the lock
   is busy, find the process that has it, and terminate it. How long do the
   waiting visitors wait now?
5. **Medium.** This code changes a price. Show with two `psql` sessions how it
   can leave the old price in the cache for up to a full TTL, and repair it:

   ```sql
   UPDATE menu_items SET price = 15.00 WHERE id = 32861;
   DELETE FROM cache_entries WHERE key = 'restaurant:1644';
   ```

6. **Hard.** Keep the table at 1,000 entries at most. Decide which ones have to
   go, using only the columns you have. Then say what it would cost to remove
   the least recently used ones instead.
7. **Hard.** Set up a standby with `pg_basebackup`, and read
   `restaurant_summary` and `cache_entries` there. Promote it and read both
   again.

## Mini-project

Serve the restaurant page over HTTP. Take the numbers from `restaurant_summary`,
refreshed every minute, and the menu from the table. Add a second endpoint that
searches a restaurant's dishes by name, and put its results in `cache_entries`
for a minute. The menu service, which is a third endpoint that changes a price,
has to end both kinds of stale answer in its own transaction. Search results
have many keys per restaurant, so you'll need an idea for how one price change
finds them all.

You're done when these hold:

- After a price change has returned, no request sees the old price. Prove it
  with a script that changes prices and reads pages at the same time.
- With 50 requests for the same uncached search at once, the search runs once.
- `docker compose kill db` in the middle of the script costs some errors while
  the server is down, and after that every answer is right.

## Sources

[^buffers]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 Documentation, 2025.

[^xact]:
    PostgreSQL Global Development Group,
    [_xact.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xact.c),
    the comment on asynchronous commits in `RecordTransactionCommit`, PostgreSQL
    18 source code.

[^unlogged]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html#SQL-CREATETABLE-UNLOGGED),
    PostgreSQL 18 Documentation, 2025.

[^json]:
    PostgreSQL Global Development Group,
    [_JSON Types_](https://www.postgresql.org/docs/18/datatype-json.html),
    PostgreSQL 18 Documentation, 2025.

[^xfetch]:
    Andrea Vattani, Flavio Chierichetti, and Keegan Lowenstein,
    [_Optimal Probabilistic Cache Stampede Prevention_](https://cseweb.ucsd.edu/~avattani/papers/cache_stampede.pdf),
    Proceedings of the VLDB Endowment 8(8), 2015.

[^locks]:
    PostgreSQL Global Development Group,
    [_Explicit Locking: Table-Level Locks_](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-TABLES),
    PostgreSQL 18 Documentation, 2025.

[^matview]:
    PostgreSQL Global Development Group,
    [_matview.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/matview.c),
    the comment on `refresh_by_match_merge`, PostgreSQL 18 source code.

[^refresh]:
    PostgreSQL Global Development Group,
    [_REFRESH MATERIALIZED VIEW_](https://www.postgresql.org/docs/18/sql-refreshmaterializedview.html),
    PostgreSQL 18 Documentation, 2025.

[^singleflight]:
    The Go Authors,
    [_Package singleflight_](https://pkg.go.dev/golang.org/x/sync/singleflight),
    golang.org/x/sync documentation.

[^advisory]:
    PostgreSQL Global Development Group,
    [_Explicit Locking: Advisory Locks_](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS),
    PostgreSQL 18 Documentation, 2025.

[^random]:
    PostgreSQL Global Development Group,
    [_Mathematical Functions and Operators_](https://www.postgresql.org/docs/18/functions-math.html),
    PostgreSQL 18 Documentation, 2025.

[^timeout]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-TRANSACTION-TIMEOUT),
    PostgreSQL 18 Documentation, 2025.

[^hot]:
    PostgreSQL Global Development Group,
    [_Heap-Only Tuples (HOT)_](https://www.postgresql.org/docs/18/storage-hot.html),
    PostgreSQL 18 Documentation, 2025.

[^prewarm]:
    PostgreSQL Global Development Group,
    [_pg_prewarm_](https://www.postgresql.org/docs/18/pgprewarm.html),
    PostgreSQL 18 Documentation, 2025.

[^redis-latency]:
    Redis,
    [_Diagnosing latency issues_](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/),
    Redis documentation, 2026.

[^redis-eviction]:
    Redis,
    [_Key eviction_](https://redis.io/docs/latest/develop/reference/eviction/),
    Redis documentation, 2026.

## Further reading

- The paper by Vattani, Chierichetti, and Lowenstein, cited above. Section 5 has
  the algorithm in a few lines, section 3 says why it works, and most of the
  experiments run on a week of real requests from Goodreads.
- The handbook's entry on
  [caching](../../system-design/core-concepts/caching.md), for the patterns that
  have nothing to do with Postgres.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026. Read it for the view that caches, indexes, and
  materialized views are all copies derived from one source.
