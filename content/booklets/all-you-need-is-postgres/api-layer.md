---
title: API layer
summary:
  How to turn tables into an HTTP API with one query per request, a schema of
  views as the contract, and limits on what a client may ask for.
type: role
status: reviewed
tags: [postgresql, api-design, json]
last-verified: 2026-12-28
chapter: 20
terms:
  json_agg: "#one-row-that-is-already-the-answer"
  LATERAL: "#one-row-that-is-already-the-answer"
  API contract: "#a-schema-for-outsiders"
  opaque cursor: "#the-next-page-please"
  statement_timeout: "#a-limit-on-patience"
  PostgREST: "#3-postgrest-or-graphql"
  pg_graphql: "#3-postgrest-or-graphql"
---

# API layer

## TL;DR

- Most read endpoints are a query and a lot of retyping. Let Postgres return the
  finished JSON, and one small handler can serve all of them.
- Build nested documents with `json_agg` in a `LATERAL` subquery. Bram's latest
  order goes from eight queries to one.
- Put views in a schema of their own and let clients see nothing else. Then a
  table can change while its view keeps the old shape.
- Cap the page size in the handler and the running time on the role. Do both
  before you let clients write their own filters.
- PostgREST and pg_graphql serve that same schema without any handlers. Your
  `GRANT`s and one signing key are then all the security you have, so read the
  first twice and guard the second.

## The problem

Kofi has been told that the reviews endpoint is a good first task, because it
works just like the others. So on Tuesday morning he opens the API service to
copy one of the others, and finds eleven.

They do all look alike. Each one parses an id, runs a query, scans the rows into
a struct, and encodes the struct as JSON. They differ in the table they read. He
puts two of them side by side to be sure, then a third, and after an hour he has
a list:

- The restaurant list believes `?limit=100000`.
- The menu of a restaurant that has no dishes yet comes back as `null`. Everyone
  else sends `[]`.
- The courier endpoint does `SELECT *`. Since somebody added a column in spring,
  it has told every customer on which day their courier was hired.
- The order history pages with `OFFSET`, so an order placed between two requests
  makes another one appear twice.
- The order screen is correct. It also sends a query for every dish.

He walks over to Ines and asks which of the eleven he should copy. She thinks
about it for longer than he'd like.

Nobody planned it this way. Each handler was copied from the one before it, on a
different afternoon, and picked up one fix or one bug on the way. The data is
rows in Postgres and JSON on Bram's phone. Everything in between is retyping,
and people make mistakes when they retype.

The usual cure is to write the service again with a framework or a code
generator. This time, everyone promises, all the endpoints will be the same.
Kofi has already picked the framework. Before he starts, it's worth asking how
much of the service needs to exist.

```mermaid
flowchart LR
  accTitle: The API before and after this chapter
  accDescr: Before, eleven handlers each have their own queries against the tables. After, one generic handler reads views in a schema named api, and only the views read the tables.
  subgraph Before
    A1[App] --> H1[Eleven handlers]
    H1 -->|their own queries| T1[(Tables)]
  end
  subgraph After
    A2[App] --> H2[One handler]
    H2 --> V2[Views in api]
    V2 --> T2[(Tables)]
  end
```

_Figure: The queries move out of the handlers, and the shape of an answer is
defined in one place._

## Requirements

- One request is one query, whether the order has one dish or twelve.
- Clients depend on a contract. We can change a table without asking the people
  who wrote the iPhone app.
- No request can read everything. There's a limit on rows and one on time.
- Bram sees his own orders. The API's database role can't open a table at all.
- A new read endpoint takes minutes, and can't get errors, limits, or empty
  lists wrong in a way of its own.

Two things are settled elsewhere. [Chapter 19](./auth-and-multi-tenancy.md) is
about who is asking, and [chapter 10](./locks-and-rate-limiting.md) has the
middleware that stops them from asking a thousand times a minute.

## How it works

Everything below needs the indexes of
[chapter 4](./indexes-explain-optimization.md), and the schema, views, and roles
of this one. Load both:

```sh
docker compose exec db psql -U delivery -f /code/indexes/schema.sql
docker compose exec db psql -U delivery -f /code/api/schema.sql
```

### Eighty-three queries for one phone

Start with the endpoint that is correct. The order screen shows an order with
its restaurant, courier, dishes, and payments. In
[`naive.go`](./code/cmd/order-screens/naive.go) it's written as the old handlers
wrote it: load the order, load its restaurant, load its lines, load the name of
each dish. You could review it and find nothing to say.

The app keeps Bram's last orders ready for when he taps on one, so it asks for
all of their screens. `pg_stat_statements` counts what that costs. Chapter 4
shows how to load it. Reset it first with `SELECT pg_stat_statements_reset()`,
and then:

```sh
go run ./cmd/order-screens -naive
```

```sql
SELECT calls, rows, left(regexp_replace(query, '\s+', ' ', 'g'), 58) AS query
FROM pg_stat_statements
WHERE query LIKE '%$1%'
ORDER BY calls DESC, query;
```

```text
 calls | rows |                           query
-------+------+------------------------------------------------------------
    28 |   28 | SELECT name FROM menu_items WHERE id = $1
    11 |   11 | SELECT coalesce(sum(amount), $2)::text FROM payments WHERE
    11 |   28 | SELECT menu_item_id, quantity, unit_price::text FROM order
    11 |   11 | SELECT name FROM restaurants WHERE id = $1
    11 |   11 | SELECT status, total::text, restaurant_id, courier_id FROM
    10 |   10 | SELECT full_name FROM couriers WHERE id = $1
     1 |   11 | SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_a
```

Add up the first column. Bram has eleven orders, and showing them took 83
queries. This is the N+1 query from chapter 4, twice, with one inside the other:
a query for every order, and in each order a query for every dish.

None of these is slow, which is why nobody noticed. But they run one after the
other, and each is a trip to the database and back. If a trip takes half a
millisecond, Bram waits about 40 milliseconds for the network before Postgres
has done anything worth mentioning.

```mermaid
sequenceDiagram
  accTitle: The latest order, before and after
  accDescr: The old handler sends eight queries for one order with three dishes. The new one sends one query and gets a finished document.
  participant H as Handler
  participant P as Postgres
  Note over H,P: Before
  H->>P: latest order id, order, restaurant, lines
  H->>P: dish 1, dish 2, dish 3
  H->>P: payments
  Note over H,P: After
  H->>P: the screen of this order
  P-->>H: one JSON document
```

_Figure: Eight round trips for the latest order became one. The first three
arrows stand for four, three, and one._

The middle arrow is the one that grows. An order with twelve dishes would need
twelve trips there, and the version below still needs one. The same goes for
Bram's eleven screens. Fetched in one query, they pay the half millisecond once
and not 83 times.

### One row that is already the answer

Your first idea may be a join. Join the order to its lines and its payments, and
you do get everything in one query. You also get the order repeated on every
line. If Bram's charge had failed and been tried again, his three dishes and two
payments would make six rows, with every dish in there twice. That's the row
multiplication of [chapter 1](./reading-queries.md), and somebody has to undo it
in Go.

A screen is a tree, and a result set is a grid. So don't return a grid. Postgres
can build the tree itself:

```sql
SELECT json_build_object(
         'id', o.id,
         'status', o.status,
         'items', lines.items
       ) AS screen
FROM orders AS o
CROSS JOIN LATERAL (
  SELECT json_agg(json_build_object(
           'dish', m.name, 'quantity', i.quantity
         ) ORDER BY i.line_no) AS items
  FROM order_items AS i
  JOIN menu_items AS m ON m.id = i.menu_item_id
  WHERE i.order_id = o.id
) AS lines
WHERE o.id = 999963;
```

The result is one row with one column. We've broken the line to fit the page:

```text
{"id" : 999963, "status" : "preparing",
 "items" : [{"dish" : "Kunefe", "quantity" : 1},
            {"dish" : "Cheese pide", "quantity" : 1},
            {"dish" : "Doner plate", "quantity" : 1}]}
```

Read it from the inside. `json_build_object` makes an object from pairs of keys
and values. `json_agg` is an aggregate like `sum`, and folds many rows into one
array. `LATERAL` lets a subquery in `FROM` use columns from the tables before
it.[^lateral] So this one runs for the order at hand and sees only its lines.

The folding happens inside the subquery, before the join. By the time the lines
meet the order they are a single value, and there's nothing left to multiply.
Add payments with a second `LATERAL`, and the two lists never meet.

`json_agg` has one habit you should know about before a customer does:

```sql
SELECT json_agg(name) AS menu FROM menu_items WHERE restaurant_id = 9999;
```

```text
 menu
------

(1 row)
```

The empty line is a `NULL`, where you would want an empty array. Apart from
`count`, the usual aggregates return null when there are no rows.[^agg-null] We
have just rebuilt the second bug on Kofi's list, this time in SQL. Write
`coalesce(json_agg(…), '[]')` every time.

There are two families of these functions, and we use the ones that start with
`json_`. The others return `jsonb`, which doesn't keep the order of the
keys.[^json-types] That's a fair price for an index, as
[chapter 6](./document-store.md) showed, but this document is sent once and
forgotten. With `json` the `id` stays at the top, where the person reading the
log expects it.

### A schema for outsiders

An _API contract_ is what clients may rely on: which fields exist, what they're
called, and what they mean. In the old service it's spread over eleven sets of
struct tags. That's also why adding a column to `couriers` could change it
without anyone deciding to.

We give the contract a place of its own, a schema named `api` that holds only
views and functions. Here is the view of orders:

```sql
CREATE VIEW api.orders AS
SELECT o.id, o.user_id, o.restaurant_id, r.name AS restaurant,
       split_part(c.full_name, ' ', 1) AS courier,
       o.status, o.delivery_fee, o.total, o.placed_at, o.delivered_at
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
LEFT JOIN couriers AS c ON c.id = o.courier_id;
```

The view decides that a customer sees a courier's first name and nothing else.
No handler has to remember it. And a new column in `couriers` stays private
until somebody adds it here.

The second half of the idea is the role. The API logs in as `api_server`, which
has been granted the schema `api` and nothing more:

```sql
SET ROLE api_server;
SELECT id, status, courier FROM api.orders WHERE id = 999963;
SELECT id FROM delivery.orders WHERE id = 999963;
RESET ROLE;
```

```text
   id   |  status   | courier
--------+-----------+---------
 999963 | preparing |
(1 row)

ERROR:  permission denied for schema delivery
```

It can read the view and not the table underneath, because a view normally uses
the rights of its owner. The caller only needs rights on the view
itself.[^create-view] That makes the view a door with a fixed opening. It's what
we want here.

It also makes the owner matter. Create the views as `delivery`, and they belong
to a superuser, as does the next function that somebody puts beside them. So
[`schema.sql`](./code/api/schema.sql) gives the schema to a role that owns
nothing else, and lists what it needs:

```sql
CREATE ROLE api_owner NOLOGIN;
GRANT USAGE ON SCHEMA delivery TO api_owner;
GRANT SELECT ON restaurants, menu_items, orders, order_items, payments, reviews
  TO api_owner;
GRANT SELECT (id, full_name) ON couriers TO api_owner;
GRANT INSERT ON reviews TO api_owner;

CREATE SCHEMA api AUTHORIZATION api_owner;
```

After that comes a `SET ROLE api_owner`, and your next migration of this schema
should begin with it too. Write `delivery.orders` there and not `orders`,
because the new role doesn't look in `delivery` by itself.

The table `users` isn't on the list. A mistake in a view can still show Bram's
order to the wrong person, but not his email address.

## Three solutions

### 1. One handler, one query

Sometimes the old way is right, done properly. This is the menu, whole:

```go
func menu(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			http.Error(w, "id must be a number", http.StatusBadRequest)
			return
		}
		rows, _ := pool.Query(r.Context(), `
			SELECT id, name, description, price::text FROM menu_items
			WHERE restaurant_id = $1 ORDER BY id`, id)
		dishes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[dish])
		if err != nil {
			slog.ErrorContext(r.Context(), "read menu", "error", err)
			http.Error(w, "something went wrong", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(dishes)
	}
}
```

`dish` is a struct with four fields. `pgx.CollectRows` earns its keep twice. It
returns the error that ended the rows early, which a hand-written loop tends to
forget. The error of `Query` turns up there as well, so pgx lets you ignore it
one line earlier.[^pgx] And it starts from an empty slice. A nil slice in Go
encodes as `null`,[^go-json] and that's where the menu's bug came from.

This is good code when the answer is flat, or when the handler has real work to
do, such as calling a payment provider. You can step through it, and everyone on
the team can read it. It breaks in the two ways we have seen. Nested data pulls
you toward the second query, and the twelfth handler is a copy of the eleventh.

### 2. Views, and one handler for all of them

If every query returns finished JSON, the handlers have nothing left to disagree
about. So write the handler once.

The view [`api.order_screens`](./code/api/schema.sql) has the whole document. It
is the query from before, with the rest of the fields:

```sql
CREATE VIEW api.order_screens AS
SELECT o.id, o.user_id, o.placed_at,
       json_build_object(
         'id', o.id,
         'status', o.status,
         'placed_at', o.placed_at,
         'restaurant', o.restaurant,
         'courier', o.courier,
         'items', i.items,
         'delivery_fee', o.delivery_fee,
         'total', o.total,
         'payments', p.payments
       ) AS screen
FROM api.orders AS o
CROSS JOIN LATERAL (
  SELECT coalesce(json_agg(json_build_object(
           'dish', dish, 'quantity', quantity, 'unit_price', unit_price
         ) ORDER BY line_no), '[]') AS items
  FROM api.order_items
  WHERE order_id = o.id
) AS i
CROSS JOIN LATERAL (
  SELECT coalesce(json_agg(json_build_object(
           'kind', kind, 'status', status, 'amount', amount
         ) ORDER BY id), '[]') AS payments
  FROM payments
  WHERE order_id = o.id
) AS p;
```

The columns `id`, `user_id`, and `placed_at` stand beside the document so that a
query can filter and sort on them. It looks as if this view builds a million
documents and then picks one. Ask the planner:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF)
SELECT screen FROM api.order_screens WHERE id = 999963;
```

```text
 Nested Loop (actual rows=1.00 loops=1)
   Buffers: shared hit=24
   ...
     ->  Index Scan using orders_pkey on orders o (actual rows=1.00 loops=1)
           Index Cond: (id = 999963)
   ...
     ->  Aggregate (actual rows=1.00 loops=1)
           ->  Nested Loop (actual rows=3.00 loops=1)
                 ->  Index Scan using order_items_pkey on order_items i ...
                       Index Cond: (order_id = o.id)
   ...
```

The condition on `id` went through both views and down to the index of `orders`.
After that, each `LATERAL` ran once, for that one order. The whole screen is 24
pages, or a few more the first time a session asks.

In Go, an endpoint is now a route, a query, and the places its parameters come
from. This is the entire list:

```go
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /restaurants/{id}", s.document(`
		SELECT row_to_json(r) FROM api.restaurants AS r WHERE id = $1`, id))
	mux.Handle("GET /restaurants/{id}/menu", s.document(`
		SELECT coalesce(json_agg(m ORDER BY id), '[]')
		FROM api.menu_items AS m WHERE restaurant_id = $1`, id))
	mux.Handle("GET /orders", s.page(`
		SELECT id, placed_at, screen FROM api.order_screens
		WHERE user_id = $1 AND (placed_at, id) < ($2, $3)
		ORDER BY placed_at DESC, id DESC
		LIMIT $4`, s.user))
	mux.Handle("GET /orders/{id}", s.document(`
		SELECT screen FROM api.order_screens
		WHERE id = $1 AND user_id = $2`, id, s.user))
	mux.HandleFunc("POST /orders/{id}/review", s.addReview)
	return mux
}
```

`document` collects the parameters and hands them to `send`, which passes the
answer on as bytes. There's no struct, because nothing here needs to know what's
inside:

```go
func (s *Server) send(w http.ResponseWriter, r *http.Request, status int,
	sql string, params ...any) {
	var doc json.RawMessage
	err := s.DB.QueryRow(r.Context(), sql, params...).Scan(&doc)
	if err != nil {
		fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(doc)
}
```

`fail` is the only function in [`api.go`](./code/api/api.go) that turns an error
into a status code. When Kofi finds a mistake in it, he fixes all the endpoints
at once.

Start the server as `api_server`, and let it believe that everyone is Bram. The
check of who is really asking goes into the `User` field, and
[chapter 19](./auth-and-multi-tenancy.md) shows how to build one:

```sh
DATABASE_URL=postgres://api_server:api_server@127.0.0.1:5432/delivery \
  go run ./cmd/api -user 14571
```

```sh
curl http://127.0.0.1:8020/orders/999963
```

```text
{"id" : 999963, "status" : "preparing", "placed_at" :
"2026-11-27T18:53:48+00:00", "restaurant" : "Quiet Table 1644", ...
```

Ask for `/orders/1`, which belongs to somebody else, and you get a 404. The
query has `user_id = $2` in it, and the id in that parameter never comes from
the client.

#### The next page, please

The history uses keyset pagination, from
[chapter 2](./aggregation-windows-ctes.md). To see why, look at Bram's first
page of four. It ends with order 811913. While he reads it, he orders again, and
every older order moves down one place. `OFFSET 4` now skips the new order and
three old ones, so the second page starts with 811913 once more. With a keyset
the next page starts after 811913, wherever that has moved to. The new order
isn't on it either. Bram sees that one when the app loads the first page again.

What's left to decide is how the client says where it was. It could send the
time and the id of the last order. Then those two become part of the contract,
and you'll never sort by anything else. So we hand out an _opaque cursor_, a
piece of text that means nothing to the client except "send this back":

```sh
curl -s 'http://127.0.0.1:8020/orders?limit=4' | jq -c '[.data[].id], .next'
```

```text
[999963,987507,963888,811913]
"eyJhdCI6IjIwMjYtMDktMjBUMTY6NDc6MDZaIiwiaWQiOjgxMTkxM30"
```

It's the time and the id as JSON, in base64. That hides nothing. Somebody will
decode it within a week, and that's fine, because there's no secret in it and no
permission either. A forged cursor moves Bram around in his own history. If it
ever contains a user id, you have built a way to read other people's orders.

The handler in [`cursor.go`](./code/api/cursor.go) and `page` does two more
things. It asks for one row more than it returns, which tells it whether there
is a next page without counting anything. And it caps the limit:

```go
return min(n, maxLimit), nil // maxLimit is 100
```

A client that asks for 100,000 orders gets 100 and a cursor. We don't answer
with an error, because a page may always be shorter than you hoped. A client
that follows the cursor works either way.

#### A limit on patience

A limit on rows doesn't limit the work. Finding one row can mean reading a
million. The other limit is time, and it belongs to the role:

```sql
ALTER ROLE api_server SET statement_timeout = '2s';
```

Postgres aborts any statement of that role that takes longer.[^timeout] It holds
for the endpoint you'll write next year, and for the plan that goes bad on a
Saturday. In Go the error has code `57014`, and `fail` answers with a 503.

Two details matter. The setting is applied when the role logs in, and a later
`SET ROLE` doesn't pick it up.[^alter-role] And it's a default. A session that
can run its own SQL can also set it to zero. Ours can't, since clients never
send SQL. Don't set it in `postgresql.conf`, or your next long migration will
meet it too.

#### Changing a table under a running app

Leyla has news. Restaurants may have more than one cuisine from now on, because
Selma has started to sell desserts under a second heading. The column `cuisine`
has to become an array, and there are phones out there that won't be updated
until spring.

Suppose Kofi just drops the old column:

```sql
ALTER TABLE restaurants DROP COLUMN cuisine;
```

```text
ERROR:  cannot drop column cuisine of table restaurants because other objects
depend on it
DETAIL:  view api.restaurants depends on column cuisine of table restaurants
HINT:  Use DROP ... CASCADE to drop the dependent objects too.
```

The database knows about the contract. With the query in a Go string, this
statement succeeds and the app breaks. Here is the version that works. Run it in
a transaction, so you can take it back afterwards:

```sql
BEGIN;
ALTER TABLE restaurants ADD COLUMN cuisines text[];
UPDATE restaurants SET cuisines = ARRAY[cuisine];

CREATE OR REPLACE VIEW api.restaurants AS
SELECT id, name, cuisines[1] AS cuisine, cuisines
FROM restaurants;

ALTER TABLE restaurants DROP COLUMN cuisine;
UPDATE restaurants SET cuisines = array_append(cuisines, 'dessert')
WHERE id = 1644;

SELECT * FROM api.restaurants WHERE id = 1644;
ROLLBACK;
```

```text
  id  |       name       | cuisine |     cuisines
------+------------------+---------+-------------------
 1644 | Quiet Table 1644 | turkish | {turkish,dessert}
(1 row)
```

Old phones read `cuisine` as before. New ones read `cuisines`. No Go code
changed, so nothing had to be deployed at the same moment. On a large table,
spread the steps out as [chapter 3](./writing-data-and-schemas.md) describes,
because this transaction locks the table until it ends.

`CREATE OR REPLACE VIEW` is strict in a useful way. It lets you add columns at
the end, and refuses to drop, rename, reorder, or retype the ones that are
there.[^create-view] It checks nothing else. Forget the `WHERE`, and it replaces
your view without a word, while everybody keeps their grants. Options such as
`security_barrier` are gone too, unless you write them again. So review the
whole view, and not only the line that's new.

If you truly have to break the contract, create a second schema, `api_v2`,
beside the first. Remove the old one when its last client is gone.

#### Writes go through functions

A review may be written by the person who received the order, once. A view can't
hold a rule like that, so it gets a function:

```sql
CREATE FUNCTION api.add_review(
  user_id bigint, order_id bigint, rating int, body text)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO delivery.reviews (order_id, rating, body, created_at)
  SELECT o.id, add_review.rating, add_review.body, now()
  FROM delivery.orders AS o
  WHERE o.id = add_review.order_id
    AND o.user_id = add_review.user_id
    AND o.status = 'delivered'
  RETURNING json_build_object('order_id', reviews.order_id,
    'rating', reviews.rating, 'body', reviews.body);
END;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA api FROM PUBLIC;
```

`SECURITY DEFINER` makes the function run with its owner's rights, as the view
does. Here that's `api_owner`, which can insert a review and change nothing
else. The manual asks you to fix the `search_path` of such a function, or a
caller could slip in objects of their own.[^definer] The unique constraint on
`order_id` takes care of "once", and the check on `rating` turns a nine into
a 400.

The `REVOKE` looks like tidiness. Leave it out, and strangers can write Bram's
reviews for him. We'll let one of them do it under
[Failure modes](#failure-modes).

### 3. PostgREST or GraphQL

By now the Go server does very little. It maps a URL to a view, checks a limit,
and passes JSON along. You could reasonably wonder whether somebody has already
written that program.

[PostgREST](https://docs.postgrest.org/en/v18/) is that program. It's a web
server that looks at a schema and offers every view, table, and function it
finds there. It recommends what we did anyway: expose views and functions, and
keep the tables in another schema.[^pgrst-isolation] Point it at `api` and
there's no code to write:

```yaml
services:
  postgrest:
    image: postgrest/postgrest:v18.0
    depends_on:
      db:
        condition: service_healthy
    environment:
      PGRST_DB_URI: postgres://api_gateway:api_gateway@db:5432/delivery
      PGRST_DB_SCHEMAS: api
      PGRST_DB_ANON_ROLE: api_guest
      PGRST_DB_MAX_ROWS: 100
      PGRST_JWT_SECRET: ${JWT_SECRET:?set JWT_SECRET first}
    ports:
      - "127.0.0.1:${PGRST_PORT:-3000}:3000"
```

```sh
export JWT_SECRET=$(openssl rand -hex 32)
docker compose -f compose.yaml -f api/compose.postgrest.yaml up -d --wait
curl -G 'http://127.0.0.1:3000/menu_items?restaurant_id=eq.1644' \
  -d 'price=lt.8' -d 'select=name,price' -d 'order=price'
```

```text
[{"name":"Lentil soup","price":4.00},
 {"name":"Borek","price":4.00},
 {"name":"Hummus","price":5.50},
 {"name":"Menemen","price":7.00}]
```

We never wrote an endpoint for cheap dishes. The client asked for the filter,
the columns, and the order it wanted.

PostgREST logs in as `api_gateway`, a role that can do nothing by itself. For
each request it switches to another role. Without a token that's `api_guest`,
who may see restaurants and menus. A client can also send a JWT, a small JSON
document with a signature. If it names another role and the signature fits
`JWT_SECRET`, PostgREST switches to that one, and Postgres does the
rest.[^pgrst-auth] Ruben's support desk gets tokens for `api_support`, who may
also read orders. [`token.sh`](./code/api/token.sh) makes one that lasts an
hour:

```sh
TOKEN=$(sh api/token.sh api_support)
curl -G 'http://127.0.0.1:3000/orders?id=eq.999963' \
  -d 'select=id,status,total,order_items(dish,quantity)' \
  -H "Authorization: Bearer $TOKEN"
```

```text
[{"id":999963,"status":"preparing","total":34.50,"order_items":
[{"dish": "Kunefe", "quantity": 1}, {"dish": "Cheese pide", "quantity": 1},
{"dish": "Doner plate", "quantity": 1}]}]
```

There's Bram's order with its dishes, nested. PostgREST found the foreign key
under the two views and joined on it. Look at the statement it sent, in
`pg_stat_statements`, and you'll find `INNER JOIN LATERAL` and `json_agg`. Ruben
has his support tool, and Kofi hasn't written a line of Go for it.

[pg_graphql](https://supabase.github.io/pg_graphql/) does the same for GraphQL,
from inside the database. One function, `graphql.resolve`, takes a query and
returns the answer.[^pgg] It isn't a server, so our Go handler would still have
to receive the request. The extension is in the book's second image, and
[`graphql.sql`](./code/api/graphql.sql) tells it the keys of our views:

```sh
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
docker compose exec db psql -U delivery -f /code/api/graphql.sql
```

```sql
SET ROLE api_support;
SET search_path = api;
SELECT graphql.resolve($$
  { ordersByPk(id: 999963) {
      status restaurant total items { edges { node { quantity dish } } }
  } }
$$);
RESET ROLE;
RESET search_path;
```

```text
{"data": {"ordersByPk": {"items": {"edges":
[{"node": {"dish": "Kunefe", "quantity": 1}},
 {"node": {"dish": "Cheese pide", "quantity": 1}},
 {"node": {"dish": "Doner plate", "quantity": 1}}]},
"total": "34.50", "status": "preparing", "restaurant": "Quiet Table 1644"}}}
```

It shows whatever the current role may see in the schemas on the `search_path`.
For `delivery`, that includes the email addresses in `users`.

#### What you have just opened

With our own server, a client could choose from five requests. Now the client
writes the query, and we only decide what it may touch. Here is one that Ruben's
team might send in all innocence. Did anyone ever order a pizza?

```sh
curl -G 'http://127.0.0.1:3000/orders?limit=1' \
  -d 'select=id,order_items!inner(dish)' -d 'order_items.dish=eq.Pizza' \
  -H "Authorization: Bearer $TOKEN"
```

```text
{"code":"57014","details":null,"hint":null,
 "message":"canceling statement due to statement timeout"}
```

No dish is called just "Pizza". There are Margherita pizzas and others, but the
filter wants the exact name. So Postgres opens a million orders one by one to
find the first match, and there isn't any. We ran the same query without a limit
on time. It visited 4.2 million pages and returned an empty list. The half
second that `api_support` is allowed is the only reason it stopped.

Rows multiply in the same quiet way. `db-max-rows` caps a request at 100 rows,
but it does so at each level. A hundred restaurants, a hundred orders of each,
and all their dishes fit in one short URL:

```sh
curl -G http://127.0.0.1:3000/restaurants \
  -d 'select=*,orders(*,order_items(*))' \
  -H "Authorization: Bearer $TOKEN" -o /dev/null -w '%{size_download}\n'
```

```text
5074340
```

That's five megabytes, and the timeout doesn't help, because Postgres is done
long before it.

So before you open this door:

- Guard the signing key. Whoever has it can write a token for any role that
  `api_gateway` may become, which is why our Compose file refuses to start
  without one. PostgREST accepts a token until it expires. To lock somebody out
  earlier, you write a check of your own.[^pgrst-auth]
- Give each role its own `statement_timeout`. PostgREST applies the settings of
  the role it switches to, although a plain `SET ROLE` wouldn't.[^pgrst-tx]
- Set `db-max-rows`. It is unlimited by default.[^pgrst-config] For pg_graphql
  the setting is `max_rows`, and it starts at 30.[^pgg-config]
- Leave PostgREST's aggregates off, as they are by default. Its documentation
  warns that they can be abused to keep others out.[^pgrst-config]
- Expose only views with an index behind the filters people will use. Every
  column you show is a column they can sort by.
- Grant `SELECT` only. A simple view can be written through as
  well,[^create-view] so an `INSERT` that you granted by accident is an
  endpoint.

## Comparison

|                              | One handler, one query | Views, one handler   | PostgREST                 | pg_graphql                    |
| ---------------------------- | ---------------------- | -------------------- | ------------------------- | ----------------------------- |
| New read endpoint            | a handler and a struct | a view and a route   | a view                    | a view and its keys           |
| Nested data                  | more queries           | in the view          | the client asks           | the client asks               |
| Who writes the query         | you                    | you                  | the client                | the client                    |
| What protects you            | your code              | your code and grants | grants and row security   | grants and row security       |
| Calling another system       | in the handler         | in the handler       | needs a service beside it | needs a service beside it     |
| What you operate             | your service           | your service         | one more process          | an extension, and your server |
| Works with a hosted Postgres | yes                    | yes                  | yes                       | if the host offers it         |
| License                      | yours                  | yours                | MIT                       | Apache 2.0                    |

## Recommendation

Build the second one for anything a customer touches. You choose every query, so
you can index every query. And there is an ordinary place for the code that will
come, because sooner or later an endpoint has to call the payment provider.

Use PostgREST for internal tools. The support desk has twelve users, all of whom
you can walk over to, and a new question every day. Filters that they can
combine themselves are worth more there than control. Both can stand on the same
views:

```mermaid
flowchart LR
  accTitle: Two servers on one contract
  accDescr: The app talks to the Go server and the support tool talks to PostgREST. Both read the views in the schema api, and only the views read the tables.
  A[App] --> G[Go server]
  S[Support tool] --> R[PostgREST]
  G --> V[Views in api]
  R --> V
  V --> T[(Tables)]
```

_Figure: The contract doesn't care who serves it, so you can start with one
server and add or drop the other._

Take pg_graphql if your clients already speak GraphQL. If they don't, an
extension that makes it easy is no reason to start. For one app and five
screens, a view per screen is less to learn.

The first solution keeps its place for flat answers and for handlers that do
real work. Nothing stops you from having two of those among nine generic ones.
Kofi's framework can wait.

## Failure modes

**A function that everyone may call.** Postgres grants `EXECUTE` on every new
function to `PUBLIC`, which means all roles.[^priv] On most days that's
harmless. Behind PostgREST, every function in the schema is also a URL. Forget
the `REVOKE` in our file, and this is where you are:

```sql
GRANT EXECUTE ON FUNCTION api.add_review TO PUBLIC;  -- the default
```

```sh
curl http://127.0.0.1:3000/rpc/add_review -H 'Content-Type: application/json' \
  -d '{"user_id": 14571, "order_id": 963888, "rating": 1,
       "body": "Cold, late, and rude."}'
```

```text
{"order_id" : 963888, "rating" : 1, "body" : "Cold, late, and rude."}
```

No token, no session, and Bram has just written a review he knows nothing about.
The function believed the `user_id` it was given, because in Go that value came
from us. Put things back:

```sql
REVOKE EXECUTE ON FUNCTION api.add_review FROM PUBLIC;
DELETE FROM reviews WHERE order_id = 963888;
```

You can change the default for functions that a role will create later, with
`ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`. It has to be
for all schemas. Limited to one schema it does nothing, and doesn't tell
you.[^default-priv] Better still, keep a function that trusts its caller in a
schema that PostgREST doesn't serve.

**The forgotten user.** One line in our handler keeps Bram's orders his:
`AND user_id = $2`. Leave it out of the next route, and everybody can read
everybody's orders. Neither the view nor the role objects, since `api_server`
may read all of them. So [`api_test.go`](./code/api/api_test.go) asks each
`/orders` route as a user who doesn't exist, and expects a 404 or an empty list.
Every new route goes into that test. If you'd rather have Postgres check, build
the view of exercise 7.

**Policies that don't apply.** [Chapter 19](./auth-and-multi-tenancy.md) lets
the role `app` see one restaurant. Our views don't read as `app`. They read as
`api_owner`, and `schema.sql` gives that role a policy that lets every row
through, because the API serves all restaurants. Grant `api.orders` to
restaurant staff, and they see the whole city. With `security_invoker`, the view
obeys the policies of its reader. But then the reader needs rights on the
tables, and `api_server` has none. You choose for each view: hide the tables, or
let the reader's policies apply.

**A new value in an old field.** The view protects names and types, but nothing
protects what a value means. Add the status `scheduled`, and no command fails.
Every app that has a `switch` over the old statuses now meets one it has never
heard of. Tell your clients on day one what to do with a value they don't know,
and test that they do it.

**Ten slow requests at once.** PostgREST keeps ten connections by
default.[^pgrst-config] We sent the pizza request ten times and then asked for a
single restaurant, which normally takes milliseconds. It had to wait until the
first of the ten ran into its timeout and gave its connection back. The timeout
decides how long that lasts. As long as customers and internal tools share a
PostgREST, one can make the other wait, so run two.

**404 for a view that exists.** PostgREST reads the schema once and remembers
it. A view that you add is a 404 until you send
`NOTIFY pgrst, 'reload schema'`.[^pgrst-cache] Make it the last line of every
migration that touches `api`.

## Observe it

The first number is calls per request. Every endpoint should cost one statement,
so compare `calls` with the requests in your HTTP log:

```sql
SELECT s.calls, round(s.mean_exec_time::numeric, 2) AS mean_ms,
       round(s.max_exec_time::numeric, 2) AS max_ms, s.rows / s.calls AS rows,
       left(regexp_replace(s.query, '\s+', ' ', 'g'), 40) AS query
FROM pg_stat_statements AS s
JOIN pg_roles AS r ON r.oid = s.userid
WHERE r.rolname = 'api_server'
ORDER BY s.total_exec_time DESC
LIMIT 10;
```

This view has a blind spot. A statement that hit the timeout never finished, and
in our run it wasn't counted at all. The slowest requests you have are the ones
that are missing. Count them in the server log, where each one leaves "canceling
statement due to statement timeout" together with its text.

Next, the size of an answer. Documents grow a field at a time, and nobody weighs
them:

```sql
SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY size) AS median_bytes,
       max(size) AS largest
FROM (
  SELECT octet_length(screen::text) AS size
  FROM api.order_screens ORDER BY id DESC LIMIT 1000
) AS recent;
```

```text
 median_bytes | largest
--------------+---------
          447 |     599
```

Finally, ask who can reach what. The query takes every role whose name starts
with `api_`, and leaves out what a role owns itself. Run it in your tests, and
compare the output with a file in the repository. Then a grant becomes a line in
a code review:

```sql
SELECT r.rolname AS role, x.may, x.thing
FROM pg_roles AS r
CROSS JOIN LATERAL (
  SELECT p AS may, c.oid::regclass::text AS thing, c.relnamespace AS schema
  FROM pg_class AS c
  CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
  WHERE c.relkind IN ('r', 'p', 'v', 'm') AND c.relowner <> r.oid
    AND CASE p WHEN 'DELETE' THEN has_table_privilege(r.oid, c.oid, p)
               ELSE has_any_column_privilege(r.oid, c.oid, p) END
  UNION ALL
  SELECT 'EXECUTE', p.oid::regprocedure::text, p.pronamespace
  FROM pg_proc AS p
  WHERE p.proowner <> r.oid AND has_function_privilege(r.oid, p.oid, 'EXECUTE')
) AS x
WHERE r.rolname LIKE 'api\_%'
  AND x.schema IN ('api'::regnamespace, 'delivery'::regnamespace)
  AND has_schema_privilege(r.oid, x.schema, 'USAGE')
ORDER BY role, thing, may;
```

```text
    role     |   may   |                   thing
-------------+---------+--------------------------------------------
 api_guest   | SELECT  | api.menu_items
 api_guest   | SELECT  | api.restaurants
 api_owner   | SELECT  | couriers
 api_owner   | SELECT  | menu_items
 api_owner   | SELECT  | order_items
 api_owner   | SELECT  | orders
 api_owner   | SELECT  | payments
 api_owner   | SELECT  | restaurants
 api_owner   | INSERT  | reviews
 api_owner   | SELECT  | reviews
 api_server  | EXECUTE | api.add_review(bigint,bigint,integer,text)
 api_server  | SELECT  | api.menu_items
 ...
(20 rows)
```

The only line that writes to a table is the `INSERT` on `reviews`. A grant on a
single column shows up too, although the output doesn't say which one.

## When to leave Postgres

The views can stay for a long time. What outgrows this chapter is usually the
layer above them:

- A screen needs the order, a live map from another company, and a
  recommendation from a third. No single query has all of that, so a service has
  to call the three and put them together. Our document is one of its
  ingredients.
- Your handlers wait for others. Invoices, photos, and long conversations with
  other companies' APIs keep a connection busy that somebody else could use.
  Move them into a process that you can scale by itself.
- Outside customers want keys, quotas, several versions, and a portal with
  documentation. Buy or run an
  [API gateway](../../system-design/core-technologies/api-gateway.md), and put
  it in front of what you have.
- `json_agg` shows up in the CPU graph of the primary, and there is only one
  primary. Reading from a replica is the easy step, and caching the document as
  in [chapter 9](./cache.md) is the next. Assembling it in Go comes last.

None of these means starting over. The new service can read the schema `api` as
the old one did.

## Cheat sheet

| You want to                  | Do this                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------- |
| Return a nested document     | `json_build_object`, with a `LATERAL` subquery for each list                                 |
| Never send `null` for a list | `coalesce(json_agg(… ORDER BY …), '[]')`                                                     |
| Find N+1 queries             | `pg_stat_statements`: calls divided by requests                                              |
| Hide the tables              | Views in schema `api`, and a role that is granted nothing else                               |
| Change a table               | `CREATE OR REPLACE VIEW` with the old columns, new ones at the end                           |
| Break the contract           | A second schema, `api_v2`, until the last old client is gone                                 |
| Page through a list          | Keyset, opaque cursor, one extra row, a ceiling on the limit                                 |
| Limit the time               | `ALTER ROLE … SET statement_timeout`                                                         |
| Add a function safely        | `REVOKE EXECUTE … FROM PUBLIC` in the transaction that creates it                            |
| Obey the reader's policies   | `security_invoker = true`, with grants on the tables. Repeat it in every `CREATE OR REPLACE` |
| Tell PostgREST about a view  | `NOTIFY pgrst, 'reload schema'`                                                              |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Why do two `LEFT JOIN`s to lines and payments return wrong lists, while two
   `LATERAL` subqueries don't?
2. A client decodes the cursor, changes the id, and sends it back. What can it
   see that it couldn't see before?
3. `api_server` can't read `delivery.orders`. Why can it read the same rows
   through `api.orders`?
4. You rename the column `name` of `restaurants` to `title`. What happens to
   `api.restaurants`, and what would have happened to a query in a Go string?
5. The page size is capped at 100. Why is `statement_timeout` still needed?

## Exercises

1. **Easy.** Run `cmd/order-screens` for user 1 with `-limit 20`, with and
   without `-naive`. Count the queries each time.
2. **Easy.** Fetch Bram's second page of four orders with `curl`. Then make the
   server answer with a 400 by damaging the cursor.
3. **Medium.** Finish Kofi's task: `GET /restaurants/{id}/reviews`, in pages,
   the newest first. Decide which columns a stranger may see. Then look at the
   plan for restaurant 1.
4. **Medium.** Repair this query. For order 999834 it shows a dish more often
   than the customer ordered it:

   ```sql
   SELECT o.id,
          json_agg(json_build_object('dish', i.dish, 'quantity', i.quantity)),
          json_agg(json_build_object('kind', p.kind, 'status', p.status))
   FROM orders AS o
   LEFT JOIN api.order_items AS i ON i.order_id = o.id
   LEFT JOIN payments AS p ON p.order_id = o.id
   WHERE o.id = 999834
   GROUP BY o.id;
   ```

5. **Medium.** Prices should be stored in cents, as an integer. Change
   `menu_items` so that `api.menu_items` returns exactly what it did before, and
   prove it with `EXCEPT`. Do it in a transaction that you roll back.
6. **Medium.** Repair this one, too. The board by the door shows couriers the
   orders that are on their way, and needs no token. Then somebody wanted the
   time on it. Find out what a guest can see before and after the second
   statement, and write a query for your tests that would have caught it:

   ```sql
   SET ROLE api_owner;
   CREATE VIEW api.pickup_board WITH (security_barrier = true) AS
   SELECT id, restaurant FROM api.orders WHERE status = 'picked_up';
   GRANT SELECT ON api.pickup_board TO api_guest;

   CREATE OR REPLACE VIEW api.pickup_board AS
   SELECT id, restaurant, placed_at FROM api.orders;
   RESET ROLE;
   ```

7. **Hard.** Let Bram's phone talk to PostgREST directly. Put a `user_id` into
   his token, and create a role `api_customer` and a view `api.my_orders` that
   shows only the orders of that user. PostgREST puts the claims of the token
   into the setting `request.jwt.claims`. Then show what a token without a
   `user_id` gets.

## Mini-project

Replace the order screen for good. The app wants one request that returns
everything it shows: the order, its dishes, its payments, the review if there is
one, and how many minutes ago it was placed. While the order is open, it also
wants the number of earlier orders that the restaurant hasn't finished. Then
Bram knows how many people are in front of him.

You're done when:

- `pg_stat_statements` shows one call per request, for an open order and for a
  delivered one.
- `EXPLAIN (ANALYZE)` stays below 100 pages for Bram's order.
- An order without a review has `"review": null`, and the field is there.
- A test compares the columns of the schema `api` with a file in the repository,
  and fails when one disappears.
- `api_server` still can't read a single table.

To stretch it, serve the same screen through PostgREST to a role that may see
only one user's orders, with the policies of
[chapter 19](./auth-and-multi-tenancy.md).

## Sources

[^lateral]:
    PostgreSQL Global Development Group,
    [_Table Expressions: LATERAL Subqueries_](https://www.postgresql.org/docs/18/queries-table-expressions.html#QUERIES-LATERAL),
    PostgreSQL 18 Documentation, 2025.

[^agg-null]:
    PostgreSQL Global Development Group,
    [_Aggregate Functions_](https://www.postgresql.org/docs/18/functions-aggregate.html),
    PostgreSQL 18 Documentation, 2025.

[^json-types]:
    PostgreSQL Global Development Group,
    [_JSON Types_](https://www.postgresql.org/docs/18/datatype-json.html),
    PostgreSQL 18 Documentation, 2025.

[^create-view]:
    PostgreSQL Global Development Group,
    [_CREATE VIEW_](https://www.postgresql.org/docs/18/sql-createview.html),
    PostgreSQL 18 Documentation, 2025.

[^pgx]:
    Jack Christensen,
    [_pgx package documentation_](https://pkg.go.dev/github.com/jackc/pgx/v5),
    `Conn.Query` and `CollectRows`, version 5.14.1, 2026.

[^go-json]:
    The Go Authors,
    [_Package json: Marshal_](https://pkg.go.dev/encoding/json#Marshal), Go
    standard library, 2026.

[^timeout]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-STATEMENT-TIMEOUT),
    PostgreSQL 18 Documentation, 2025.

[^alter-role]:
    PostgreSQL Global Development Group,
    [_ALTER ROLE_](https://www.postgresql.org/docs/18/sql-alterrole.html),
    PostgreSQL 18 Documentation, 2025.

[^definer]:
    PostgreSQL Global Development Group,
    [_CREATE FUNCTION: Writing SECURITY DEFINER Functions Safely_](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY),
    PostgreSQL 18 Documentation, 2025.

[^priv]:
    PostgreSQL Global Development Group,
    [_Privileges_](https://www.postgresql.org/docs/18/ddl-priv.html), PostgreSQL
    18 Documentation, 2025.

[^default-priv]:
    PostgreSQL Global Development Group,
    [_ALTER DEFAULT PRIVILEGES_](https://www.postgresql.org/docs/18/sql-alterdefaultprivileges.html),
    PostgreSQL 18 Documentation, 2025.

[^pgrst-isolation]:
    PostgREST contributors,
    [_Schema Isolation_](https://docs.postgrest.org/en/v18/explanations/schema_isolation.html),
    PostgREST 18 documentation, 2026.

[^pgrst-auth]:
    PostgREST contributors,
    [_Authentication_](https://docs.postgrest.org/en/v18/references/auth.html),
    PostgREST 18 documentation, 2026.

[^pgrst-tx]:
    PostgREST contributors,
    [_Transactions: Impersonated Role Settings_](https://docs.postgrest.org/en/v18/references/transactions.html#impersonated-role-settings),
    PostgREST 18 documentation, 2026.

[^pgrst-config]:
    PostgREST contributors,
    [_Configuration_](https://docs.postgrest.org/en/v18/references/configuration.html),
    `db-max-rows`, `db-aggregates-enabled`, and `db-pool`, PostgREST 18
    documentation, 2026.

[^pgrst-cache]:
    PostgREST contributors,
    [_Schema Cache_](https://docs.postgrest.org/en/v18/references/schema_cache.html),
    PostgREST 18 documentation, 2026.

[^pgg]:
    Supabase, [_pg_graphql_](https://supabase.github.io/pg_graphql/),
    documentation, version 1.6, 2026.

[^pgg-config]:
    Supabase,
    [_pg_graphql: Configuration_](https://supabase.github.io/pg_graphql/configuration/),
    section "Max Rows", version 1.6, 2026.

## Further reading

- The PostgREST documentation on
  [resource embedding](https://docs.postgrest.org/en/v18/references/api/resource_embedding.html).
  Read it for how far foreign keys alone can take an API.
- Markus Winand,
  [_We need tool support for keyset pagination_](https://use-the-index-luke.com/no-offset).
  The short case against `OFFSET`.
- The handbook's entry on
  [API design](../../system-design/core-concepts/api-design.md), for the
  decisions that come before the first view: resources, versions, and errors.
