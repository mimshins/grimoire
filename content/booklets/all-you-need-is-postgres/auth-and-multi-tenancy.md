---
title: Auth and multi-tenancy
summary:
  How to sign restaurant staff in, end a session the moment you want to, and let
  Postgres keep every restaurant's rows apart when the application forgets.
type: role
status: reviewed
tags: [postgresql, security, multi-tenancy, authentication]
last-verified: 2026-12-30
chapter: 19
terms:
  tenant: "#the-problem"
  row-level security: "#a-filter-that-nobody-has-to-remember"
  row security policy: "#a-filter-that-nobody-has-to-remember"
  FORCE ROW LEVEL SECURITY: "#who-the-policy-ignores"
  BYPASSRLS: "#who-the-policy-ignores"
  tenant context: "#a-setting-that-outlives-its-request"
  Argon2id: "#passwords-made-expensive-on-purpose"
  salt: "#passwords-made-expensive-on-purpose"
  session token: "#sessions-in-a-table"
  pgcrypto: "#3-pgcrypto"
  security_invoker: "#failure-modes"
  leakproof: "#failure-modes"
---

# Auth and multi-tenancy

## TL;DR

- Row-level security adds the tenant filter to every query on a table, also to
  the one where somebody forgot it. Keep writing the filter anyway.
- It does nothing for superusers and `BYPASSRLS` roles, and nothing for the
  table's owner unless you say `FORCE`. Give the application a role of its own.
- Set the tenant inside the transaction, with `set_config(…, true)`. A setting
  on the session goes back to the pool with the connection.
- Hash passwords with Argon2id in the application. Store a hash of the session
  token as well, and delete the row to end the session.
- When customers ask to sign in through their own company, hand the login to an
  identity provider. The policies stay where they are.

## The problem

There is a new screen in the kitchen of Quiet Table 1644. It hangs where
everyone can see it, and it shows the orders that are being cooked. At seven
that should be one: a kunefe, a cheese pide, and a doner plate for Bram Visser.
The screen shows fifty-eight, and the cook would like to know since when they
make ramen.

Selma, who owns the place, looks a little longer than the cook does. The order
for 109.00 belongs to Golden Oven 1449, which is also a Turkish restaurant and
is evidently having a good evening. She can see what everybody else in the city
is selling right now, and for how much. Then she calls Ruben in support, and she
is nice about it. What she wants to know is who else has a screen.

This is the query behind it:

```sql
SELECT id, restaurant_id, total, placed_at
FROM orders
WHERE status = 'preparing'
ORDER BY placed_at DESC;
```

```text
   id   | restaurant_id | total  |       placed_at
--------+---------------+--------+------------------------
 999979 |             5 |  89.50 | 2026-11-27 18:55:49+00
 999978 |            37 |  39.50 | 2026-11-27 18:55:42+00
 ...
(58 rows)
```

Kofi wrote it and Ines approved it, and neither of them is careless. The other
queries in that file all say `restaurant_id = $1`. This one has a `WHERE` too,
so it looks finished. The test passed because the test database had one
restaurant in it.

A _tenant_ is a customer whose data must stay apart from everyone else's, and
here that customer is the restaurant. With 2,000 of them in the same tables, two
questions come up on every request: who is asking, and which rows are theirs?
The first one has a market. You can buy sign-in from Auth0, and its token will
tell you reliably that this is Selma from restaurant 1644. It can't tell the
query. That part remains a condition that somebody has to type, in every
statement, for as long as the platform exists.

```mermaid
flowchart LR
  accTitle: Sign-in and tenant separation before and after this chapter
  accDescr: Before, the service checks a token from an identity provider and must add the restaurant filter to each query itself. After, the service passes a session token to Postgres, which finds the restaurant and filters the rows.
  subgraph Before
    I1[Auth0] -->|token| S1[Service]
    S1 -->|"filter, if remembered"| P1[(Orders)]
  end
  subgraph After
    S2[Service] -->|session| P2[(Sessions)]
    P2 -->|restaurant| L2[Policy]
    L2 -->|own rows| O2[(Orders)]
  end
```

_Figure: The restaurant now travels from the session to the filter without
passing through anybody's memory._

## Requirements

- A query that forgets the restaurant shows no other restaurant's rows. An error
  is fine, and so is an empty screen.
- We can end a session from our side, and it is over with the next request.
  Tablets get stolen.
- A stolen backup contains no readable password, and no session that somebody
  could use.
- The login page doesn't tell strangers who has an account.

We assume that a login belongs to exactly one restaurant, and that staff reach
the database only through our code. Nobody in a kitchen types SQL. The second
assumption carries more weight than it seems to, and
[Failure modes](#failure-modes) comes back to it.

## How it works

### A filter that nobody has to remember

_Row-level security_ attaches a condition to a table. Once it's enabled, normal
access to a row needs a _policy_ that allows it, and a table that has no policy
shows nothing at all.[^rls] Let's put one on `orders`, together with a role that
the application can log in as:

```sql
CREATE ROLE app LOGIN PASSWORD 'app';
ALTER ROLE app SET search_path = delivery;
GRANT USAGE ON SCHEMA delivery TO app;
GRANT SELECT ON orders TO app;

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_restaurant ON orders
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);
```

`app.restaurant_id` is a setting we made up. Postgres accepts any name with a
dot in it, and `current_setting` reads it back. So the policy says: a row is
visible if it belongs to the restaurant that this connection says it works for.
Tell it so, and run the query from the kitchen again, mistake included:

```sql
SET app.restaurant_id = '1644';
SELECT count(*) FROM orders WHERE status = 'preparing';
```

```text
 count
-------
    58
```

Nothing has changed. You did everything right, the policy is there, and it's
being ignored without a word. People have shipped at this point.

### Who the policy ignores

The session in which you typed that belongs to `delivery`, and `delivery` is a
superuser. Superusers always bypass row security.[^rls] Connect as the new role
with `\c - app`, and try again:

```sql
SELECT count(*) FROM orders WHERE status = 'preparing';
SET app.restaurant_id = '1644';
SELECT count(*) FROM orders WHERE status = 'preparing';
```

```text
ERROR:  unrecognized configuration parameter "app.restaurant_id"
SET
 count
-------
     1
```

One order, and it's Bram's. The error before it is good news too. A request that
never said which restaurant it works for gets no answer, and that's how we want
to find out. (`current_setting` takes a second argument that turns the error
into a null. Leave it out.)

So the application needs a role that isn't a superuser. Many teams know that,
and create one role that runs the migrations and also serves the requests. That
role owns the tables. Go back with `\c - delivery` and see what an owner gets:

```sql
CREATE ROLE owner_app;
GRANT USAGE ON SCHEMA delivery TO owner_app;
ALTER TABLE orders OWNER TO owner_app;

SET ROLE owner_app;
SET app.restaurant_id = '1644';
SELECT count(*) FROM delivery.orders WHERE status = 'preparing';  -- 58

ALTER TABLE delivery.orders FORCE ROW LEVEL SECURITY;
SELECT count(*) FROM delivery.orders WHERE status = 'preparing';  -- 1
RESET ROLE;
```

By default the owner of a table bypasses its policies as well. `FORCE` ends
that.[^rls] Here is the list, and it's worth checking your own production role
against it before you read on:

| Who runs the query                                | Do the policies apply?                  |
| ------------------------------------------------- | --------------------------------------- |
| A superuser                                       | Never                                   |
| A role with `BYPASSRLS`                           | Never                                   |
| The owner of the table                            | Only with `FORCE`                       |
| Any other role                                    | Yes                                     |
| Any role, by way of a **view**                    | Those of the view's owner[^policy]      |
| Any role, by way of a `SECURITY DEFINER` function | Those of the function's owner[^definer] |

(`BYPASSRLS` is an attribute you can give to a role, for example to the one that
takes the backups.) The last two rows are the ones that surprise people. We'll
build one of each under [Failure modes](#failure-modes).

### A setting that outlives its request

The policy now depends on a setting, the _tenant context_. Somebody has to set
it, and the obvious code does so at the start of each request:

```go
_, err := pool.Exec(ctx,
	"SELECT set_config('app.restaurant_id', $1::bigint::text, false)", tenant)
// ...
err = pool.QueryRow(ctx, query).Scan(&found)
```

It's hard to see what could be wrong with this. No request forgets its tenant.
You click through it and it works, and every test is green. So let's give it a
Friday evening. [`pool-leak`](./code/cmd/pool-leak/main.go) plays two
restaurants with eight screens each. All of them keep asking for order 999963,
which only one of the two should be able to see:

```sh
DATABASE_URL=postgres://app:app@127.0.0.1:5432/delivery go run ./cmd/pool-leak
```

```text
per session      2057 of 4000 answers were wrong
per transaction     0 of 4000 answers were wrong
```

More than half. You'd have done better by tossing a coin.

Each call on a pool borrows a connection and gives it back. The two calls above
may well get two different ones. The setting stays on the first connection,
because `set_config` with `false` is the same as `SET`, and that lasts until the
session ends.[^set] The query runs on the second, where the tenant is whoever
was there before. With one user clicking, the pool keeps handing out the same
connection, so you'll never see it on your own laptop.

```mermaid
sequenceDiagram
  accTitle: A tenant setting that leaks through a pool
  accDescr: Restaurant 1659 sets its tenant on connection A. Restaurant 1644 then sets its tenant on connection B, but its query runs on connection A and gets the rows of restaurant 1659.
  participant S as Selma's screen
  participant A as Connection A
  participant B as Connection B
  participant N as Screen of 1659
  N->>A: set tenant 1659
  S->>B: set tenant 1644
  S->>A: which orders are open?
  A-->>S: those of 1659
```

_Figure: Every request set its tenant correctly, and one of them still read as
somebody else._

`pool-leak` asks for Bram's order, so the mix-up goes wrong in two ways. Selma's
screen, on connection A, is told that 999963 doesn't exist, and she may never
cook it. Connection B still says 1644. If the next query there comes from a
screen of 1659, that screen is shown the order of another restaurant.

Databases aren't alone in this. In March 2023, some users of ChatGPT saw titles
from other people's chats. A canceled request had left its answer behind on a
pooled connection to Redis, and the next request on that connection picked it
up.[^openai]

The cure is to tie the setting to something that can't be shared. With `true` as
its last argument, `set_config` lasts for the current transaction and is gone
after it, whether that commits or rolls back.[^set-config] A transaction stays
on one connection by definition. That holds for `pgxpool`, and it holds for
PgBouncer in transaction mode, where a plain `SET` is listed under "never" for
exactly this reason.[^pgbouncer]

When the transaction is over, the setting doesn't quite disappear. It stays on
the connection as an empty string, so the next query without a tenant fails with
`invalid input syntax for type bigint: ""` and not with the error from before.
Alert on both. Not everything is that tidy. A temporary table stays on the
connection with all its rows, so create it with `ON COMMIT DROP`.

## Three solutions

### 1. A filter in every query

Don't laugh, this is what most software does. Every table that belongs to a
tenant has its column, every index begins with that column, and every statement
names it:

```sql
BEGIN;
UPDATE orders SET status = 'picked_up'
WHERE id = 999963 AND restaurant_id = 1644;
ROLLBACK;
```

The second condition looks superfluous, since an `id` is unique. It's there for
the day when the `id` comes out of a URL that somebody has edited. Lists are
where a missing filter gets noticed. Lookups by `id` are where it doesn't.

It works everywhere and costs next to nothing, and you can make it hard to
forget. Let the functions that run queries take the restaurant as a parameter,
allow raw queries in one package only, and seed your test database with two
restaurants. If the platform has twenty queries and three developers, that may
be enough. What it can't do is notice the twenty-first query. Without its
filter, that one is still a perfectly good query, only with more rows in it. You
hear about it from Selma.

### 2. Row security, sessions, and a small Go package

This is the version to run in production.
[`tenancy/schema.sql`](./code/tenancy/schema.sql) replaces what we typed so far:

```sh
docker compose exec db psql -U delivery -f /code/tenancy/schema.sql
```

#### Two roles, and neither is you

`owner_app` owns the tables and can't log in. `app` logs in and owns nothing.
Each table is forced, and each policy says for whom it is:

```sql
CREATE POLICY own_restaurant ON orders TO app
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);

ALTER TABLE orders ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

GRANT SELECT ON orders, order_items, payments, reviews, menu_items, restaurants
  TO app;
GRANT UPDATE (status) ON orders TO app;
GRANT INSERT, UPDATE ON menu_items TO app;
```

The grants do as much work as the policies. A kitchen has no use for Bram's
email address, so `app` has no right to read `users`. If a policy goes wrong one
day, there'll be less to see. `restaurants` is readable without a policy,
because names and cuisines are on the public website anyway.

`order_items`, `payments`, and `reviews` have no `restaurant_id`. Their order
has one, so the policy asks the order:

```sql
CREATE POLICY own_restaurant ON order_items TO app
  USING (EXISTS (SELECT FROM orders AS o WHERE o.id = order_items.order_id));
```

Where is the restaurant in that? A policy runs with the rights of the user who
runs the query.[^rls] So the subquery on `orders` is subject to the policy on
`orders`, and it finds only Selma's. The rule is written down once.

As `app`, with nothing but the tenant set, the tables look much smaller:

```sql
\c - app
BEGIN;
SELECT set_config('app.restaurant_id', '1644', true);
SELECT count(*) FROM order_items;                                    -- 720
UPDATE menu_items SET restaurant_id = 1659 WHERE name = 'Kunefe';
ROLLBACK;
\c - delivery
```

```text
ERROR:  new row violates row-level security policy for table "menu_items"
```

Selma can't put her kunefe on someone else's menu either. `USING` decides which
rows exist for you. Without a separate `WITH CHECK`, the same condition is also
applied to every row you write.[^policy] Note the difference in manners. A row
you may not see is silently absent, for an `UPDATE` too, which then changes
nothing. A row you try to hand to someone else is an error.

#### Passwords, made expensive on purpose

If the credentials table is ever stolen, all that stands between the thief and a
password is the price of one guess. An ordinary hash such as SHA-256 was built
to be fast, which makes guessing cheap. _Argon2id_ was built to be slow, and to
need a block of memory for every guess. A _salt_, a random value stored with
each hash, makes sure that a guess counts against one account only.

OWASP's cheat sheet names minimum settings, and we take its 19 MiB of memory
with two passes.[^owasp-password] That's the floor. If your servers have room,
the Go package passes on two larger settings from RFC 9106, both with four
lanes. The first is 2 GiB of memory and one pass. The second, for when there's
much less memory, is 64 MiB and three passes.[^argon2] The package does the
hashing, and [`password.go`](./code/tenancy/password.go) wraps it:

```go
func HashPassword(password string) string {
	salt := make([]byte, saltLen)
	rand.Read(salt) // never returns an error
	// The only error is a canceled context, and this one never is.
	key, _ := derive(context.Background(), password, salt,
		passes, memory, lanes, keyLen)

	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf(format, argon2.Version, memory, passes, lanes,
		b64(salt)+"$"+b64(key))
}
```

What ends up in the table is one string that explains itself:

```text An Argon2id password hash and its parts
$argon2id$v=19$m=19456,t=2,p=1$c9vX1psXmZ/Bham8qyJOCQ$MyhAckW7f1rm...
 ├──────┘ ├──┘ ├─────────────┘ ├────────────────────┘ ├─────────────
 │        │    │               │                      └ the hash
 │        │    │               └ the salt
 │        │    └ 19,456 KiB, two passes, one lane
 │        └ version of the algorithm
 └ the algorithm
```

_Figure: Every hash carries its own settings, so you can raise the cost for new
passwords while the old ones still work._

Verifying reads the settings out of the string, hashes the attempt the same way,
and compares the results with `subtle.ConstantTimeCompare`. An ordinary
comparison may stop at the first byte that differs, so its duration says how
much was right. This one takes equally long for any two hashes of the same
length.[^subtle]

#### Logins, and how long they take

The first login that most of us write goes like this. Look up the email, and if
there's no such account, return an error. Otherwise check the password, and if
it's wrong, return the same error. The message gives nothing away. Here is what
does, measured with [`login-timing`](./code/cmd/login-timing/main.go):

```text
early return   account  16.18ms   no account    150µs
tenancy.Login  account  16.21ms   no account  16.32ms
```

These are medians of 101 attempts on an Apple M4 Pro, and the first row is the
login we just described. Argon2id is slow, that's the point of it. The early
return skips it, so anyone with a stopwatch can go through a list of email
addresses and learn which of them have an account here. OWASP's advice is to do
the same work in both cases.[^owasp-auth] `Login` therefore keeps the hash of a
random password that nobody knows, and checks the attempt against that:

```go
hash := nobody
err := pool.QueryRow(ctx,
	"SELECT id, password_hash FROM find_credential($1)", email).Scan(&id, &hash)
unknown := errors.Is(err, pgx.ErrNoRows)
if err != nil && !unknown {
	return "", fmt.Errorf("find credential: %w", err)
}
ok, err := VerifyPassword(ctx, password, hash)
if err != nil {
	return "", err
}
if unknown || !ok {
	return "", ErrBadLogin
}
```

Your registration form and your password reset can give the same secret away in
plain words, so read their messages too.

#### Sessions in a table

After a successful login, the browser gets a random _session token_ in a cookie.
Anyone who has the token is Selma, as far as we can tell. So the database
doesn't keep it. It keeps the token's SHA-256:

```sql
CREATE TABLE sessions (
  token_hash    bytea PRIMARY KEY,
  credential_id bigint NOT NULL REFERENCES credentials (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '12 hours'
);
```

Didn't we just say that SHA-256 is too fast? For passwords, yes, because people
choose them and other people can guess them. The token comes from `rand.Text`,
which returns at least 128 random bits.[^rand] Nobody guesses that at any speed,
and OWASP agrees that a fast hash will do here.[^owasp-session]

Kofi asks why there's a table at all. A signed token could carry the restaurant
in it, and no request would have to look anything up. It's a fair question, and
the answer is the stolen tablet. A signed token is valid until it expires,
whatever you've learned in the meantime. One that was signed at ten in the
morning for twelve hours is good until ten at night. If the tablet disappears at
seven, the thief can read Selma's orders for three more hours. To take the token
back, you need a list of revoked tokens that every request checks. Then you have
your table after all.[^owasp-jwt] With a row it's one statement:

```sql
DELETE FROM sessions AS s
USING credentials AS c
WHERE c.id = s.credential_id AND c.email = 'selma@quiet-table.example';
```

Do the same whenever a password changes. A session also ends by itself, after 30
minutes without a request or 12 hours after the login, whichever comes first.
OWASP suggests 15 to 30 minutes of idle time for low-risk applications, and four
to eight hours in all for someone who works in an office.[^owasp-session] A
kitchen's day is longer than an office's. The screen on the wall polls, so it
never goes idle, and somebody signs it in once a day.

#### From the cookie to the policy

`app` has no rights on `credentials` and `sessions`. It couldn't have a policy
for them, since the tenant isn't known before the session has been found. It
gets four functions, which run with the rights of `owner_app`, and this is the
one that matters:

```sql
CREATE FUNCTION use_session(hash bytea) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
DECLARE
  restaurant bigint;
  last_used  timestamptz;
BEGIN
  SELECT c.restaurant_id, s.last_used_at INTO restaurant, last_used
  FROM sessions AS s
  JOIN credentials AS c ON c.id = s.credential_id
  WHERE s.token_hash = hash
    AND s.expires_at > now()
    AND s.last_used_at > now() - interval '30 minutes';

  IF NOT FOUND THEN
    PERFORM set_config('app.restaurant_id', '', true);
    RETURN NULL;
  END IF;

  -- Once a minute is enough. If another request is at it, don't wait for it.
  IF last_used < now() - interval '1 minute' THEN
    UPDATE sessions SET last_used_at = now()
    WHERE token_hash = (SELECT s.token_hash FROM sessions AS s
                        WHERE s.token_hash = hash
                        FOR NO KEY UPDATE SKIP LOCKED);
  END IF;

  PERFORM set_config('app.restaurant_id', restaurant::text, true);
  RETURN restaurant;
END;
$$;
```

It finds the session and sets the tenant in one step, so there's no number in
between for the application to mix up. `SKIP LOCKED` is there because the row
stays locked until the request's transaction ends. Without it, a second request
from the same screen waited until the first was done. Two lines around such a
function are easy to miss. A `SECURITY DEFINER` function needs a fixed
`search_path` that ends in `pg_temp`, or a caller can slip in tables of their
own. And everyone may execute a new function until you revoke that.[^definer]
The file does both.

In Go, [`InSession`](./code/tenancy/session.go) wraps this around a transaction:

```go
func InSession(ctx context.Context, pool *pgxpool.Pool, token string,
	fn func(pgx.Tx) error) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		var restaurant *int64
		row := tx.QueryRow(ctx, "SELECT use_session($1)", digest(token))
		if err := row.Scan(&restaurant); err != nil {
			return fmt.Errorf("use session: %w", err)
		}
		if restaurant == nil {
			return ErrNoSession
		}
		return fn(tx)
	})
}
```

```mermaid
sequenceDiagram
  accTitle: A request from cookie to policy
  accDescr: The browser sends a cookie. The service begins a transaction and passes the token's hash to use_session, which sets the restaurant. The service queries orders without a filter, the policy returns only that restaurant's rows, and the commit clears the setting.
  participant B as Browser
  participant S as Service
  participant P as Postgres
  B->>S: GET /orders, with the cookie
  S->>P: BEGIN, use_session(sha256 of token)
  P-->>S: 1644, now set for this transaction
  S->>P: SELECT … FROM orders
  P-->>S: only rows of 1644
  S->>P: COMMIT, which clears the tenant
  S-->>B: one order
```

_Figure: The restaurant exists for the length of one transaction, on the one
connection that runs it._

Ending a session has a limit here, and it's a small one. If somebody deletes
Selma's session just after `1644` has come back, this request still gets its one
order, because nothing looks at the session again. The next request finds no
session.

Create a login for Selma (the password is `extra syrup on the kunefe`), start
the [`kitchen`](./code/cmd/kitchen/main.go) server as `app`, and be her browser.
The handler behind `/orders` still doesn't mention a restaurant:

```sh
go run ./cmd/add-staff 1644 selma@quiet-table.example   # shows what you type
DATABASE_URL=postgres://app:app@127.0.0.1:5432/delivery go run ./cmd/kitchen
```

```text
$ curl -c jar 127.0.0.1:8019/login -d email=selma@quiet-table.example \
    --data-urlencode 'password=extra syrup on the kunefe'
$ curl -b jar 127.0.0.1:8019/orders
[{"id":999963,"status":"preparing","total":"34.50",
  "placed_at":"2026-11-27T18:53:48Z"}]

(now run the DELETE from above)

$ curl -b jar 127.0.0.1:8019/orders
no valid session
```

Start the server with the `delivery` user by mistake, and it stops at once with
`this database role bypasses row-level security, refusing to start`. It asks
`row_security_active('delivery.orders')`, which answers for the role you have
actually connected as.[^active] It's a few lines of Go, and they catch the worst
misconfiguration in this chapter on the day it's made.

### 3. pgcrypto

There's an extension that hashes and encrypts inside the database. It comes with
Postgres, and any role with the `CREATE` privilege on the database can install
it.[^pgcrypto] It can do the password check without any Go:

```sql
CREATE EXTENSION pgcrypto WITH SCHEMA public;
SELECT crypt('extra syrup on the kunefe', gen_salt('bf', 10)) AS hash;
```

```text
                             hash
--------------------------------------------------------------
 $2a$10$7woNWicST70nRTiKoaAfnugIiCFOFZMfZFLm4SMikC6Dsar9p9X42
```

That is bcrypt, a respectable older algorithm. There's no Argon2 in the
extension's list.[^pgcrypto] OWASP would use bcrypt only where nothing newer is
available, and with a cost of at least 10.[^owasp-password] Leave the number
out, and pgcrypto takes 6.[^pgcrypto] It also looks at the first 72 bytes and no
further. Selma picks a very long password, and types the end of it wrong:

```sql
WITH stored AS (
  SELECT crypt(repeat('kunefe ', 11) || 'with syrup',
               gen_salt('bf', 10)) AS hash
)
SELECT hash = crypt(repeat('kunefe ', 11) || 'without', hash) AS accepted
FROM stored;
```

```text
 accepted
----------
 t
```

But the better reason to stay away is where the password goes. It has to travel
to the database in readable form, and databases write things down. Someone is
hunting a slow query and turns on `log_min_duration_statement`. From then on the
server log contains this:

```text
LOG:  duration: 41.265 ms  execute <unnamed>:
      SELECT crypt($1, gen_salt('bf', 10))
DETAIL:  Parameters: $1 = 'extra syrup on the kunefe'
```

A query parameter didn't help. The slowness of the hash is what got it into the
log. And those milliseconds were spent by the primary, the one machine that you
can't add a second of. In Go they are spent on a web server.

What pgcrypto is good for is a column that you store, seldom read, and never
search. The bank account of a restaurant is one:

```sql
\set key `openssl rand -hex 32`
SELECT length(pgp_sym_encrypt('DE02 1203 0000 0000 2020 51', :'key',
                              'cipher-algo=aes256')) AS bytes;  -- 93
```

With the key kept outside the database, a stolen backup holds no account
numbers. The price is that the column is opaque to everything else as well. You
can't index it in a useful way, because encrypting the same value twice gives
two different results, and 27 characters have become 93 bytes. The key still
passes through the server with every call. The manual is frank about that: if
you can't trust both the system administrator and the database administrator, do
the cryptography in the client.[^pgcrypto] If the code is yours, that is the
better place anyway.

## Comparison

|                          | A filter in every query    | Row security and sessions         | pgcrypto                       |
| ------------------------ | -------------------------- | --------------------------------- | ------------------------------ |
| A forgotten filter shows | everybody's rows           | own rows, or an error             | encrypted columns stay private |
| Who sees a password      | not its job                | the application, for a moment     | the database, and maybe a log  |
| A stolen backup contains | everything                 | password hashes, no live session  | no encrypted column's content  |
| SQL injection gets       | whatever the role may read | every tenant, and password hashes | whatever it can find a key for |
| Price per query          | none                       | the policy, sometimes a lookup    | a function call for each value |
| What you maintain        | discipline                 | 300 lines of SQL and Go           | the key                        |

## Recommendation

Use row security behind an ordinary filter. Write `restaurant_id = $1` as you
always have, and let the policy be the second lock. The filter gives the planner
its best plan. The policy is for the day when the filter isn't there.

Set it up early. On an empty platform it's an afternoon. On a running one, you
create `app` first and move the servers to it while nothing is enforced yet.
Then you enable one table at a time, starting with one that hardly anyone reads.

A platform where each tenant has a single table and all queries sit in one file
can stay with the filter. Sessions in a table, and Argon2id in the application,
are right in either case. Leave passwords out of pgcrypto.

## Failure modes

**Views and functions.** Policies are checked against the owner of a
view.[^policy] Views are usually created by a migration, and here migrations run
as `delivery`:

```sql
CREATE VIEW open_orders AS
SELECT id, restaurant_id, status, total FROM orders
WHERE status IN ('placed', 'preparing', 'picked_up');
GRANT SELECT ON open_orders TO app;
```

As `app`, with the tenant set to 1644, `SELECT count(*) FROM open_orders`
returns 172. That's the whole city again, this time with row security enabled,
forced, and correct. But a view can also use the rights of whoever reads it:

```sql
ALTER VIEW open_orders SET (security_invoker = true);
```

Now it returns 1. A materialized view can't do that, and it refuses policies as
well. Don't grant `app` the one from [chapter 9](./cache.md), put a filtering
view in front of it.

A `SECURITY DEFINER` function is worse, because nobody has to grant it. This one
tells `app` what the whole city has spent, 49,091,674.00:

```sql
CREATE FUNCTION city_total() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path = delivery, pg_temp
AS 'SELECT sum(total) FROM orders';
```

Leave both where they are for now. We'll go looking for them in a moment.

**Slow policies.** Sooner or later the condition moves into a function, because
five policies repeat it:

```sql
CREATE FUNCTION my_restaurant() RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  RETURN current_setting('app.restaurant_id')::bigint;
END;
$$;
ALTER POLICY own_restaurant ON orders USING (restaurant_id = my_restaurant());
```

Then Selma opens her totals, and `EXPLAIN (ANALYZE)` shows this:

```text
 Aggregate (actual rows=1.00 loops=1)
   Buffers: shared hit=4910 read=7381
   ->  Seq Scan on orders (actual rows=301.00 loops=1)
         Filter: (restaurant_id = my_restaurant())
         Rows Removed by Filter: 999699
```

A function is `VOLATILE` unless you say otherwise, which means that its result
may be different for every row.[^volatile] So Postgres asks again for every row,
a million times, and it can't use an index for a value that might change on the
way. Tell it the truth about the function:

```sql
ALTER FUNCTION my_restaurant() STABLE;
```

```text
 Aggregate (actual rows=1.00 loops=1)
   Buffers: shared hit=302
   ->  Bitmap Heap Scan on orders (actual rows=301.00 loops=1)
         Recheck Cond: (restaurant_id = my_restaurant())
         ->  Bitmap Index Scan on orders_restaurant_placed_idx (actual ...)
               Index Cond: (restaurant_id = my_restaurant())
```

That's 302 pages in place of 12,291. You'll also find the advice to call every
function in a policy as `(SELECT my_restaurant())`, which runs it exactly once.
Do that when the function does real work, like the lookup in exercise 7. For one
as cheap as this, it only hides the value from the planner. For restaurant 1 the
planner expects 23,500 orders without the subquery, close to the real 22,308.
With it, it expects 500, the average.

Before you go on, put the plain condition back:

```sql
ALTER POLICY own_restaurant ON orders
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);
```

**Queries without a way in.** Selma asks what sells best, and the query mentions
only `order_items`:

```sql
SELECT menu_item_id, sum(quantity) FROM order_items GROUP BY menu_item_id;
```

Nothing in it leads from Selma to her items. So Postgres reads all 2.5 million
of them, 19,960 pages, and throws away everything but 720. Join `orders` and
name the restaurant, as you would have without any policy, and the same answer
takes 4,390 pages. This is why the filter stays.

**Workers.** The queue worker from [chapter 7](./message-queue.md) connects as
`delivery` and sees everything, which is right for assigning couriers. A job for
one restaurant, such as Selma's weekly report, should carry the restaurant in
its payload and run as `app`, with the tenant set.

**Migrations.** One day they'll run as `owner_app`, because nobody wants a
superuser in the deployment. `FORCE` applies to the owner too, and none of our
policies names it. So an `UPDATE` in a migration reports `UPDATE 0` and exits
happily. With `row_security = off`, you get an error where rows would have been
filtered.[^row-security] Set that in every migration and export, and lift
`FORCE` for as long as the change takes:

```sql
SET ROLE owner_app;
SET row_security = off;
BEGIN;
ALTER TABLE delivery.menu_items NO FORCE ROW LEVEL SECURITY;
UPDATE delivery.menu_items SET name = 'Künefe' WHERE name = 'Kunefe';
ALTER TABLE delivery.menu_items FORCE ROW LEVEL SECURITY;
COMMIT;
RESET row_security;
RESET ROLE;
```

The `ALTER TABLE` locks everyone else out until the commit. So nobody sees the
table unprotected, and you'll want to be quick.

**SQL injection.** Row security guards against forgetful colleagues. Somebody
who gets their own SQL to run as `app` can call `set_config` as well as we can,
and be any restaurant they like. They can also ask `find_credential` for Selma's
password hash, and have `open_session` make them a session that still works
after you've closed the hole. Query parameters are what keeps them out. To lose
less on the day they fail, give the login a role of its own that alone may call
those two functions, and let the policy look the restaurant up from the session
(exercise 7).

**What still leaks.** Selma can see the numbers of her orders. Her last one
before Bram's was 998562, at 09:13 that morning. So the whole platform took
about 1,400 orders in between, and now she knows. If that bothers you, show a
number that counts per restaurant. A unique constraint talks as well, since it
checks rows you can't see, and its error tells you that the value
exists.[^policy]

Postgres itself lets an operator run before the policy only if it's _leakproof_,
meaning that it reveals nothing about its arguments except the result. `LIKE`,
`@@`, and `jsonb` containment aren't, so on a table with a policy they can't use
their index for `app`.[^leakproof]

**Too many logins.** Each attempt costs us 19 MiB and 16 milliseconds of a
processor. `password.go` lets only as many hashes run at once as there are
processors, and an attempt whose sender has hung up leaves the queue. That
protects the server. For the accounts, ask the sliding window from
[chapter 10](./locks-and-rate-limiting.md) before you check a password. Use one
key for the email together with the address the attempt comes from, and a
second, more generous one for the address alone. If the limiter is broken, say
no.

OWASP would count failures per account, because an attacker can have many
addresses.[^owasp-auth] We don't refuse on that count, or anybody could lock
Selma out of her own kitchen. But keep it, and let it wake somebody up.

## Observe it

What can the application read, and is it protected? Run this in your tests as
well, and fail the build for any table that isn't on a short list of exceptions:

```sql
SELECT c.relname, c.relkind, c.relrowsecurity AS enabled,
       c.relforcerowsecurity AS forced, count(p.oid) AS policies
FROM pg_class AS c
LEFT JOIN pg_policy AS p ON p.polrelid = c.oid
WHERE c.relnamespace NOT IN ('pg_catalog'::regnamespace,
                             'information_schema'::regnamespace)
  AND c.relkind IN ('r', 'p', 'v', 'm')
  AND has_any_column_privilege('app', c.oid, 'SELECT')
GROUP BY c.oid
ORDER BY enabled, c.relname;
```

```text
   relname   | relkind | enabled | forced | policies
-------------+---------+---------+--------+----------
 open_orders | v       | f       | f      |        0
 restaurants | r       | f       | f      |        0
 menu_items  | r       | t       | t      |        1
 order_items | r       | t       | t      |        1
 orders      | r       | t       | t      |        1
 payments    | r       | t       | t      |        1
 reviews     | r       | t       | t      |        1
```

There's the view from earlier. Views (`v`) and materialized views (`m`) always
show up as unprotected, so look at each of them once and write down why it's
safe. This one has done its duty: `DROP VIEW open_orders`.

The other way around a policy is a function that runs with its owner's rights:

```sql
SELECT p.oid::regprocedure AS function, p.proowner::regrole AS runs_as
FROM pg_proc AS p
WHERE p.prosecdef
  AND p.pronamespace NOT IN ('pg_catalog'::regnamespace,
                             'information_schema'::regnamespace)
  AND has_function_privilege('app', p.oid, 'EXECUTE')
ORDER BY p.proname;
```

```text
          function          |  runs_as
----------------------------+-----------
 city_total()               | delivery
 close_session(bytea)       | owner_app
 find_credential(text)      | owner_app
 open_session(bigint,bytea) | owner_app
 use_session(bytea)         | owner_app
```

The four of `schema.sql` belong there. `city_total()` doesn't, so drop it too.

Who could ignore all of this, and is any of them connected from a web server?

```sql
SELECT r.rolname, r.rolsuper, r.rolbypassrls, a.client_addr,
       count(a.pid) AS connections
FROM pg_roles AS r
LEFT JOIN pg_stat_activity AS a ON a.usesysid = r.oid
WHERE r.rolcanlogin AND (r.rolsuper OR r.rolbypassrls)
GROUP BY r.oid, r.rolname, r.rolsuper, r.rolbypassrls, a.client_addr;
```

And who is signed in? A login with forty sessions is a shared password, or a
script that never keeps its cookie:

```sql
SELECT c.restaurant_id, c.email, count(*) AS sessions,
       max(s.last_used_at) AS last_used
FROM sessions AS s
JOIN credentials AS c ON c.id = s.credential_id
WHERE s.expires_at > now()
GROUP BY c.id
ORDER BY sessions DESC
LIMIT 10;
```

Delete expired rows once a night, as a job for the scheduler in
[chapter 11](./scheduler.md). They let nobody in, but there's no reason to keep
a diary of who worked when.

## When to leave Postgres

Keeping rows apart stays in Postgres for as long as the rows do. Signing people
in is where you may outgrow yourself, and these are the signs:

- A chain with forty restaurants wants its staff to use the company account.
  That means SAML or OpenID Connect. The first such customer is a project, and
  the third is a reason to buy.
- You're about to build the second factor, passkeys, or "sign in with", and
  after that the screens to recover all three.
- Support spends more time on lost passwords than on lost food.
- An auditor wants evidence about your login that you'd have to write software
  to produce.

[Keycloak](https://www.keycloak.org) is open source, speaks OpenID Connect and
SAML, and connects to social logins and company directories.[^keycloak] It can
keep its data in Postgres,[^keycloak-db] so the backups are the ones you have.
Auth0 is the same idea as a service, with a feature for business customers who
each bring their own sign-in.[^auth0]

The way there is short, because `credentials` is the only table that changes.
Swap `password_hash` for the provider's name and the user's id at that provider.
When the provider says who it is, find the row, and open a session as before.
`sessions`, `use_session`, and the policies never notice.

There's another way to leave, and that is one tenant at a time. When a contract
demands a separate database, or one chain is busy enough to slow down the rest,
move that restaurant to an instance of its own
([chapter 21](./from-one-instance-to-many.md)). The entry on
[multi-tenancy](../../system-design/security/multi-tenancy.md) weighs these
layouts against each other.

## Cheat sheet

| You want to                          | Do this                                                             |
| ------------------------------------ | ------------------------------------------------------------------- |
| Protect a table                      | `ENABLE` and `FORCE ROW LEVEL SECURITY`, and one policy `TO app`    |
| Run the application                  | As a role that owns nothing and bypasses nothing                    |
| Set the tenant                       | `set_config('app.restaurant_id', $1, true)`, inside the transaction |
| Notice a missing tenant              | `current_setting('app.restaurant_id')`, without the second argument |
| Cover a table without the column     | `EXISTS` on its parent, which has a policy of its own               |
| Use a function in a policy           | Make it `STABLE`. If it does real work, call it as `(SELECT f())`   |
| Grant a view                         | `security_invoker = true`                                           |
| Create a `SECURITY DEFINER` function | Fix its `search_path`, and revoke `EXECUTE` from `PUBLIC`           |
| Migrate or export                    | `SET row_security = off`, and lift `FORCE` inside the transaction   |
| Store a password                     | Argon2id in the application, at least 19 MiB, two passes, one lane  |
| Store a session                      | SHA-256 of a random token of 128 bits or more                       |
| End a session                        | `DELETE` its row                                                    |
| Refuse a login                       | The same words after the same work, account or not                  |

## Self-check

Answers are in [appendix A](./solutions.md).

1. The policy is on the table, the setting is right, and the application still
   sees every restaurant. Name three possible reasons.
2. Why does `set_config(…, false)` pass every test you run by hand, and fail on
   a busy evening?
3. A password needs Argon2id. A session token gets by with SHA-256. Why is that
   not a contradiction?
4. The policy on `order_items` never mentions a restaurant. What makes it
   correct, and what would break it?
5. With a perfect policy in place, why keep `restaurant_id = $1` in the query?

## Exercises

Solutions are in [appendix A](./solutions.md). Load `tenancy/schema.sql` first.

1. **Easy.** Connect as `app` and try to read `users`, and then `credentials`.
   Find out what stops you. It isn't a policy.
2. **Easy.** Selma's nephew used her login on his phone. End every session of
   Quiet Table 1644 except the one that was used last.
3. **Medium.** Somebody on your team fixes the leak in another way. The pool's
   `PrepareConn` hook sets the tenant on the session, each time a connection is
   borrowed. It passes `pool-leak`. Explain why it does, and why you'd still
   turn it down.
4. **Medium.** Someone has created this for the finance team, and then granted
   it to `app` because the dashboard needed it too. Show the leak and repair it.
   Then make it a materialized view, and repair that.

   ```sql
   CREATE VIEW restaurant_revenue AS
   SELECT restaurant_id, sum(total) AS revenue
   FROM orders GROUP BY restaurant_id;
   GRANT SELECT ON restaurant_revenue TO app;
   ```

5. **Medium.** You want three passes of Argon2id from now on. Nobody should have
   to choose a new password. Change `Login` so that old hashes are replaced as
   people sign in.
6. **Medium.** Bram wants to see his own orders, from all restaurants. Add a
   role `customer_app` with its own policies. Then explain what happens to
   Selma's screen if you forget the `TO customer_app`.
7. **Hard.** Take the choice of the restaurant away from the application. The
   setting should hold the hash of the session token, and the policy should look
   up the restaurant. Check that an invented restaurant number has no effect.
   How often does your lookup run? What can an attacker with SQL access still
   do?
8. **Hard.** Give `reviews` a `restaurant_id` of its own, in a way that it can
   never disagree with the order's. Compare the pages that
   `SELECT avg(rating) FROM reviews` reads as `app`, before and after.

## Mini-project

Lock the platform, and prove that it's locked. Extend the kitchen server until
staff can change the price of a dish and see the week's reservations from
[chapter 3](./writing-data-and-schemas.md). Then write a test that doesn't trust
you.

The test signs in at two restaurants and sends 200 requests, alternating between
them, through a pool of two connections. It checks every row that comes back. It
also tries to change a dish of the other restaurant, by its real `id`, and
expects that nothing changes. (`reservations` starts out empty, so make one for
each of the two restaurants first.) Last, it reads the list of tables from the
catalog, so that a table somebody adds next year is covered without anyone
thinking of it.

You're done when this returns only `restaurants` and views that you've checked,
and when removing any one policy turns the test red:

```sql
SELECT c.relname
FROM pg_class AS c
WHERE c.relnamespace = 'delivery'::regnamespace
  AND c.relkind IN ('r', 'p', 'v', 'm')
  AND has_any_column_privilege('app', c.oid, 'SELECT')
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity
           AND EXISTS (SELECT FROM pg_policy AS p
                       WHERE p.polrelid = c.oid  -- 0 stands for PUBLIC
                         AND p.polroles && ARRAY[0, 'app'::regrole]::oid[]));
```

The condition on `polroles` leaves out the policies of other roles, such as the
one for `customer_app` in exercise 6. They don't protect anything from `app`.

If you'd like more, give Selma a second restaurant. One login, two kitchens, and
a switch in the corner of the screen.

## Sources

[^rls]:
    PostgreSQL Global Development Group,
    [_Row Security Policies_](https://www.postgresql.org/docs/18/ddl-rowsecurity.html),
    PostgreSQL 18 Documentation, 2025.

[^policy]:
    PostgreSQL Global Development Group,
    [_CREATE POLICY_](https://www.postgresql.org/docs/18/sql-createpolicy.html),
    PostgreSQL 18 Documentation, 2025.

[^set]:
    PostgreSQL Global Development Group,
    [_SET_](https://www.postgresql.org/docs/18/sql-set.html), PostgreSQL 18
    Documentation, 2025.

[^set-config]:
    PostgreSQL Global Development Group,
    [_System Administration Functions_](https://www.postgresql.org/docs/18/functions-admin.html),
    PostgreSQL 18 Documentation, 2025.

[^pgbouncer]:
    PgBouncer authors, [_Features_](https://www.pgbouncer.org/features.html),
    "SQL feature map for pooling modes", 2026.

[^openai]:
    OpenAI,
    [_March 20 ChatGPT outage: Here's what happened_](https://openai.com/index/march-20-chatgpt-outage/), 2023.

[^owasp-password]:
    OWASP,
    [_Password Storage Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html),
    Cheat Sheet Series, 2026.

[^owasp-auth]:
    OWASP,
    [_Authentication Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html),
    Cheat Sheet Series, 2026.

[^owasp-session]:
    OWASP,
    [_Session Management Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
    Cheat Sheet Series, 2026.

[^owasp-jwt]:
    OWASP,
    [_JSON Web Token Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_Cheat_Sheet.html),
    Cheat Sheet Series, 2026.

[^argon2]:
    The Go Authors,
    [_Package argon2_](https://pkg.go.dev/golang.org/x/crypto/argon2),
    golang.org/x/crypto, 2026.

[^subtle]:
    The Go Authors, [_Package subtle_](https://pkg.go.dev/crypto/subtle), Go
    standard library, 2026.

[^rand]:
    The Go Authors, [_Package rand_](https://pkg.go.dev/crypto/rand), Go
    standard library, 2026.

[^definer]:
    PostgreSQL Global Development Group,
    [_CREATE FUNCTION_](https://www.postgresql.org/docs/18/sql-createfunction.html),
    "Writing SECURITY DEFINER Functions Safely", PostgreSQL 18
    Documentation, 2025.

[^active]:
    PostgreSQL Global Development Group,
    [_System Information Functions and Operators_](https://www.postgresql.org/docs/18/functions-info.html),
    PostgreSQL 18 Documentation, 2025.

[^pgcrypto]:
    PostgreSQL Global Development Group,
    [_pgcrypto: cryptographic functions_](https://www.postgresql.org/docs/18/pgcrypto.html),
    PostgreSQL 18 Documentation, 2025.

[^volatile]:
    PostgreSQL Global Development Group,
    [_Function Volatility Categories_](https://www.postgresql.org/docs/18/xfunc-volatility.html),
    PostgreSQL 18 Documentation, 2025.

[^row-security]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    "row_security", PostgreSQL 18 Documentation, 2025.

[^leakproof]:
    PostgreSQL Global Development Group,
    [_Rules and Privileges_](https://www.postgresql.org/docs/18/rules-privileges.html),
    PostgreSQL 18 Documentation, 2025.

[^keycloak]:
    Keycloak Authors, [_Keycloak_](https://www.keycloak.org), project
    site, 2026.

[^keycloak-db]:
    Keycloak Authors,
    [_Configuring the database_](https://www.keycloak.org/server/db), Keycloak
    guides, 2026.

[^auth0]:
    Auth0,
    [_Understand How Auth0 Organizations Work_](https://auth0.com/docs/manage-users/organizations/organizations-overview),
    Auth0 Docs, 2026.

## Further reading

- OWASP's
  [_Multi Tenant Security Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html).
  The database is one of the places where tenants can meet. This lists the
  others: caches, queues, files, logs.
- The
  [SECURITY DEFINER advice](https://www.postgresql.org/docs/18/sql-createfunction.html)
  in the PostgreSQL manual. One page, and the best return on reading time in
  this chapter.
- Alex Biryukov, Daniel Dinu, Dmitry Khovratovich, and Simon Josefsson,
  [_Argon2 Memory-Hard Function_](https://www.rfc-editor.org/rfc/rfc9106.html),
  RFC 9106, 2021. Section 4 is a recipe for choosing your own settings.
