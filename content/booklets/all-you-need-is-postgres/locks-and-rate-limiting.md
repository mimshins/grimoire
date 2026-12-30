---
title: Locks and rate limiting
summary:
  How to let one server at a time do a job, stop one that wakes up late, and
  give every API client a fair share, with rows instead of Redis.
type: role
status: reviewed
tags: [postgresql, locks, rate-limiting, concurrency]
last-verified: 2026-12-30
chapter: 10
terms:
  advisory lock: "#a-lock-on-a-number"
  lease: "#the-holder-that-fell-asleep"
  fencing token: "#the-holder-that-fell-asleep"
  token bucket: "#a-bucket-for-every-client"
  fixed window: "#a-bucket-for-every-client"
  sliding window: "#a-limit-you-can-explain-on-the-phone"
  fail open: "#a-bucket-per-client-in-one-statement"
---

# Locks and rate limiting

## TL;DR

- If a constraint can express the rule, use the constraint. A lock keeps two
  runs apart, but it forgets the first one as soon as that one is done.
- For work that fits in one transaction, take a transaction-level advisory lock.
  It can't outlive the transaction, and it works through PgBouncer.
- For longer work, take a lease that carries a growing number. Check the number
  in the transaction that writes, because a server that froze doesn't know it.
- Limit an API with a token bucket: one row per client, one statement per
  request, in an unlogged table.
- Decide what happens when the limiter is down. Let orders pass, and refuse
  sign-ins.

## The problem

At two minutes past midnight, Carmen Aksoy's phone buzzes twice. She has been
off her bike for five minutes. Her eight deliveries on Thursday earned 9.00 in
fees, and her bank is pleased to report that 9.00 has arrived. Then it is
pleased to report it again.

The payout job used to run on one server. Last week that server lost a disk,
nobody was paid until noon, and the review afterwards asked for a second server.
Nobody could argue with that. So now two servers wake at midnight, both add up
Thursday's fees, and both send the bank a list of 590 couriers. In the morning
Nadia Rahman, who closes the books, is 5,380.00 short. Two of the 590 have
written in to say so.

In the same week, a restaurant called Copper Table 12 buys a new till. The till
asks our API whether there are new orders, and when it has the answer, it asks
again. Whoever wrote that loop didn't put a pause in it. At seven on Friday
evening it sends more requests than all the other restaurants together. The page
where Bram watches his order takes six seconds to open.

Several servers need to agree on who does the payout and on how much the till
has already had. None of them can know that alone. The usual place to keep it is
Redis. A lock there is a key that is only set if it's absent, with an
expiry.[^redis-lock] A limit is a counter that many servers
increment.[^redis-incr] A team that has been hurt by the first kind adds
ZooKeeper, whose documentation has a recipe for locks.[^zookeeper]

```mermaid
flowchart LR
  accTitle: Locks and limits before and after this chapter
  accDescr: Before, the payout job and the API use Redis for a lock and for counters, and Postgres for data. After, both use only Postgres, which holds leases and buckets next to the payouts and orders.
  subgraph Before
    J1[Payout job] -->|lock| R1[(Redis)]
    A1[API] -->|counters| R1
    J1 -->|payouts| P1[(Postgres)]
    A1 -->|orders| P1
  end
  subgraph After
    J2[Payout job] --> P2[(Payouts and leases)]
    A2[API] --> P2
  end
```

_Figure: With the lease beside the payouts, one transaction can check the first
and write the second._

## Requirements

- One server at a time works on the payout. If it dies, another one takes over
  without a human.
- A server that freezes and comes back can't undo what its successor did.
- No courier is paid twice for the same day, even if all of the above goes
  wrong.
- A client's limit is the same limit on every API server.
- A client may be busy for a moment. A refused request is cheap for us, and the
  answer says when to try again.

We don't ask for limits that are correct to the last request, although the
bucket will be.

## How it works

### A lock on a number

In [chapter 7](./message-queue.md#how-it-works) a worker locked the row of its
job. The payout has no such row. It is about to create 590 of them, and you
can't lock what isn't there yet.

An _advisory lock_ is a lock on a number instead. Postgres doesn't know what the
number stands for, and it won't stop a program that never asks for the
lock.[^advisory] It only promises that two sessions can't both hold the same
number. Since nobody remembers what 2260090520736624880 meant, we hash a name.
Open two sessions and play both servers:

```sql
-- server A
BEGIN;
SELECT pg_try_advisory_xact_lock(hashtextextended('payout', 0));  -- true

-- server B, in the other session
SELECT pg_try_advisory_xact_lock(hashtextextended('payout', 0));  -- false

-- server A
COMMIT;
```

`try` means that the function answers at once. Without it, B would wait in line.

`xact` decides how long A keeps the lock. With it, the lock belongs to the
transaction and goes away with it, however that ends. Without `xact`, it belongs
to the session. Then it stays until you release it or the connection closes,
even if the transaction that took it rolled back. Take it twice and you have to
release it twice.[^advisory]

Now add a connection pool. A function takes a session-level lock and returns
early because of an error. The connection goes back to the pool with the lock
still on it. That connection spends the next day serving menus. At midnight the
payout can't get its lock, and there's nobody to ask. So take the `xact` version
unless you have a good reason, and be suspicious of the reason.

### Kept apart, and paid twice anyway

Now try it on Carmen. Suppose that server B's clock runs three seconds behind.
Server A takes the lock at midnight, adds up the fees in less than a second,
commits, and is done. Then B wakes up, asks for the lock, gets it, and pays
everybody again.

Nothing is wrong with the lock. It kept the two apart for as long as both were
running. But whether something has already been done is a question about the
past, and a lock has no memory. A table does. Load
[`limit/schema.sql`](./code/limit/schema.sql), which creates this one and the
others of this chapter:

```sh
docker compose exec db psql -U delivery -q -f /code/limit/schema.sql
```

```sql
CREATE TABLE payouts (
  courier_id bigint NOT NULL REFERENCES couriers (id),
  day        date NOT NULL,
  amount     numeric(10, 2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (courier_id, day)
);
```

The primary key says what the business meant all along: one payout per courier
per day. The job fills the table, and the list for the bank is made from it.

```sql
INSERT INTO payouts (courier_id, day, amount)
SELECT courier_id, date '2026-11-26', sum(delivery_fee)
FROM orders
WHERE delivered_at >= '2026-11-26' AND delivered_at < '2026-11-27'
GROUP BY courier_id
HAVING sum(delivery_fee) > 0
ORDER BY courier_id
ON CONFLICT (courier_id, day) DO NOTHING;
```

Run it twice. The first run prints `INSERT 0 590`, the second `INSERT 0 0`. Two
servers can even run it at the same moment. The second waits for the first to
commit, and then skips what it finds. The `ORDER BY` makes both take the
couriers in the same order, so they can't end up waiting for each other.

The table can't stop two servers from sending the same list, though. For that,
the bank has to recognize a repeat. Give every payment a reference made of the
courier and the day, which is our primary key again, and the bank can refuse the
second one. [Chapter 12](./durable-workflows.md#the-step-that-nobody-wrote-down)
is about that.

So before you reach for a lock, ask what happens on the day it fails. Martin
Kleppmann sorts the answers into two kinds.[^kleppmann] Sometimes the work is
done twice and you've wasted a little money. That lock is there for
_efficiency_, and an advisory lock is plenty.

Other times the data ends up wrong. A lock like that is there for _correctness_,
and you want something behind it that checks at the moment of the write. When a
constraint can do that, stop there.

### The holder that fell asleep

Some rules don't fit into a constraint, and our payout is about to grow one of
those.

The bank now wants every account checked before we pay into it. That's 590 calls
to another company, and they take minutes. You know from chapter 7 why a
transaction can't stay open for that. So the job takes a _lease_ instead, a note
in a table that says who has the work and until when. If the server dies, the
lease ends by itself.

Also, phones lose their signal, so deliveries from before midnight keep arriving
after it. The job therefore runs again every hour until the bank's deadline, and
each run overwrites the amounts of the one before. `DO NOTHING` has become
`DO UPDATE`.

Say Carmen made her last delivery, at 23:57, in a stairwell with no reception.
Put the database back to what it would have known at midnight:

```sql
TRUNCATE payouts;
UPDATE orders SET status = 'picked_up', delivered_at = NULL WHERE id = 998422;
```

Server A takes the lease and adds up the fees. For Carmen it finds 7.00. Then
the whole machine freezes, perhaps because its host is moving it to other
hardware. The lease ends. Carmen reaches the street, her phone reports the
delivery, and server B takes over:

```sql
-- the phone
UPDATE orders SET status = 'delivered', delivered_at = '2026-11-26 23:57:24+00'
WHERE id = 998422;

-- server B
INSERT INTO payouts VALUES (415, '2026-11-26', 9.00)
ON CONFLICT (courier_id, day) DO UPDATE SET amount = EXCLUDED.amount;

-- server A wakes up, and carries on where it was
INSERT INTO payouts VALUES (415, '2026-11-26', 7.00)
ON CONFLICT (courier_id, day) DO UPDATE SET amount = EXCLUDED.amount;

SELECT * FROM payouts WHERE courier_id = 415;
```

```text
 courier_id |    day     | amount
------------+------------+--------
        415 | 2026-11-26 |   7.00
```

Carmen is 2.00 short, and no log has a word about it. The primary key is
content, since there is one row. Server A did nothing it wasn't told to do. When
it looked, it had the lease.

Server A could of course check its lease again, right before it writes. Then it
can freeze between the check and the write.[^kleppmann] From the inside a freeze
doesn't feel like anything, so whoever receives the write has to notice it.

So we number the leases. Each new holder gets a higher number than the last one,
and shows it with every write. A write with an old number is refused. That
number is a _fencing token_, and you've already used one. In chapter 7, the
attempt number kept a frozen worker from finishing somebody else's job. Google's
lock service Chubby had the idea by 2006 and called it a sequencer.[^chubby]

```mermaid
sequenceDiagram
  accTitle: A frozen holder writes late
  accDescr: Server A gets the lease with token 1 and freezes. The lease ends. Server B gets token 2 and writes 9.00. Server A wakes up and tries to write 7.00 with token 1, and Postgres refuses.
  participant A as Server A
  participant P as Postgres
  participant B as Server B
  A->>P: acquire the lease
  P-->>A: token 1
  Note over A: frozen
  Note over P: the lease ends
  B->>P: acquire the lease
  P-->>B: token 2
  B->>P: 9.00, with token 2
  A->>P: 7.00, with token 1
  P-->>A: refused
```

_Figure: Server A still believes it has the lease. The number shows that it is
wrong._

Not everyone was convinced. Salvatore Sanfilippo, who wrote Redis, answered
Kleppmann that a store which can turn away late writes hardly needs a strong
lock in the first place.[^antirez] We'd agree, and call it good news. The token
protects Carmen's 9.00. The lease only saves us from asking the bank 590
questions twice, and it's allowed to be imperfect at that.

### A bucket for every client

Back to the till. The obvious limit counts requests per minute and starts from
zero when the next minute begins. That's a _fixed window_, and it has a soft
spot at the edge:

```text Two one-minute windows with 100 requests on each side of the line between them
 limit: 100 a minute

 18:59                         19:00                         19:01
 ├─────────────────────────────┼─────────────────────────────┤
 │                         ▓▓▓▓│▓▓▓▓                         │
 │                          100│100                          │
 └─────────────────────────────┴─────────────────────────────┘
                           └───┴───┘
                       200 in two seconds
```

_Figure: Neither minute broke the limit, and the server still got twice the
limit within two seconds._

A _token bucket_ has no edge. (These tokens have nothing to do with the last
ones. Both names were taken long before this book.) Every client owns a bucket
that holds, say, 50 tokens. A request takes one out, and if there is none, it's
refused. Ten new ones drip in each second until the bucket is full.

A client that has been quiet can send 40 requests at once to load a page. A till
in a tight loop gets its 50, and then ten a second for as long as it likes.

Nothing has to do the dripping. Store how many tokens there were and when you
last looked. The rest is a multiplication, done when the next request comes in.

## Three solutions

### 1. An advisory lock and a counter

Many backends need no more than this. The payout is one statement, and the
primary key allows one row per courier. The lock does the rest. Without it, a
run that started earlier could finish later, and put its old amounts over the
new ones:

```sql
BEGIN;
SELECT pg_try_advisory_xact_lock(hashtextextended('payout', 0)) AS mine \gset
\if :mine
  INSERT INTO payouts (courier_id, day, amount)
  SELECT courier_id, date '2026-11-26', sum(delivery_fee)
  FROM orders
  WHERE delivered_at >= '2026-11-26' AND delivered_at < '2026-11-27'
  GROUP BY courier_id
  HAVING sum(delivery_fee) > 0
  ON CONFLICT (courier_id, day) DO UPDATE SET amount = EXCLUDED.amount;
\endif
COMMIT;
```

`\gset` and `\if` are psql's. In Go you'd scan the boolean and return early.
Carmen has her 9.00 back, because this run read the orders after her phone did
its part.

The limit is a row for each client and minute:

```sql
INSERT INTO rate_windows AS w (key, starts_at, hits)
VALUES ('restaurant:12', date_trunc('minute', now()), 1)
ON CONFLICT (key, starts_at) DO UPDATE SET hits = w.hits + 1
RETURNING hits <= 100 AS allowed;
```

However many servers run this at once, none of them loses a count. Requests for
the same row line up, and each adds to what the one before it left. The manual
guarantees that `ON CONFLICT DO UPDATE` ends in one insert or one update, even
under high concurrency.[^upsert]

You'll outgrow the lock when the work has to call somebody else's API. You'll
outgrow the counter when a client learns to stand on the edge between two
minutes.

### 2. Numbered leases, and a bucket per client

This is the version for production, in the package
[`limit`](./code/limit/lease.go). The lease comes first.

#### Take it, keep it, prove it

```sql
CREATE TABLE leases (
  name       text PRIMARY KEY,
  holder     text NOT NULL,
  token      bigint NOT NULL,
  expires_at timestamptz NOT NULL
);
```

`Acquire` is one statement. It gets the name of the lease, the name of the
holder, and a duration:

```sql
INSERT INTO leases AS l (name, holder, token, expires_at)
VALUES ($1, $2, 1, now() + $3)
ON CONFLICT (name) DO UPDATE
SET holder = EXCLUDED.holder,
    token = l.token + 1,
    expires_at = EXCLUDED.expires_at
WHERE l.expires_at <= now()
RETURNING token;
```

If the lease is free, you get your number. If somebody has it, the `WHERE` is
false, no row comes back, and you go home. When two servers ask in the same
instant, the second waits for the first to commit. Then it checks the row as the
first one left it, and gets nothing. Only the database's clock is ever
consulted, so the servers may disagree about the time as much as they like.

A lease that is given back keeps its row. `Release` ends it and leaves the token
alone, because the next holder has to get a higher one. Sooner or later somebody
will want to tidy up the expired rows in this table. There's a comment in the
schema for that person, and an exercise for you.

The proof is a function called `Guard`, and it is where having everything in one
database pays off. In Kleppmann's account, the storage remembers the highest
token it has seen. Ours doesn't have to remember, because the current token is
in the next table:

```sql
SET LOCAL transaction_timeout = '2s';
SELECT FROM leases
WHERE name = $1 AND holder = $2 AND token = $3
FOR SHARE;
```

One row means that nobody has taken over. No row means that somebody has, and
`Guard` returns `ErrLeaseLost`. The last line closes the gap that we couldn't
close before. A takeover is an update of this row, and `FOR SHARE` blocks
updates until our transaction ends.[^row-locks] So nobody can become the new
holder between our check and our commit. The write and its proof go in one
transaction:

```go
func save(ctx context.Context, pool *pgxpool.Pool, lease limit.Lease,
	p payout) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if err := limit.Guard(ctx, tx, lease); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO payouts (courier_id, day, amount)
			VALUES ($1, $2::text::date, $3::text::numeric)
			ON CONFLICT (courier_id, day) DO UPDATE
			SET amount = EXCLUDED.amount`, p.CourierID, *day, p.Amount)
		return err
	})
}
```

A server can also freeze right here, with the row locked, and then nobody can
take over until it wakes up. The client is in no state to help, so the server
has to. After `transaction_timeout`, Postgres closes the session, and the lock
goes with it.[^tx-timeout] Two seconds are plenty for a few quick statements.
Make the slow calls outside, and run one guarded transaction at a time. They
block your own renewals too, and two that overlap can keep a renewal waiting for
good.

`Guard` doesn't look at `expires_at`. If our lease has run out but nobody wanted
it, a late write does no harm, so it may pass. A renewal is stricter, and never
revives a lease that has ended.

The chores are in `Hold`. It acquires the lease, runs your function, and gives
the lease back at the end. Meanwhile it renews every third of the lease, as
[chapter 7](./message-queue.md)'s heartbeat did, and cancels the function's
context when the lease is lost or runs out. That saves some pointless calls to
the bank. What keeps Carmen's money right is `Guard`.

```go
held, err := limit.Hold(ctx, pool, "payout", holder, *ttl,
	func(ctx context.Context, lease limit.Lease) error {
		return payAll(ctx, pool, lease)
	})
```

#### Freeze a real one

[`cmd/payout`](./code/cmd/payout/main.go) is the whole job, with a pause of 20
milliseconds where the call to the bank would be, and a lease of five seconds.
Set the scene again: `TRUNCATE payouts`, and take Carmen's delivery back with
the `UPDATE` from before. Then start server A and stop it with `SIGSTOP`, which
is about as rude as a real freeze:

```sh
go build -o /tmp/payout ./cmd/payout
/tmp/payout &
A=$!
sleep 2
kill -STOP $A
```

Let Carmen's phone report the delivery. Now server B keeps trying until it gets
the lease and has finished the job. Only then does A wake up:

```sh
until /tmp/payout; do sleep 1; done
kill -CONT $A
```

```text
[90849] 19:54:41 token 1: 590 couriers to pay
[90883] 19:54:42 another copy has the lease
[90894] 19:54:43 another copy has the lease
[90941] 19:54:44 another copy has the lease
[90943] 19:54:45 another copy has the lease
[90963] 19:54:46 token 2: 590 couriers to pay
[90963] 19:55:02 token 2: done
[90849] 19:55:02 limit: lease lost
```

The last line is server A, 90849, back from the dead. It still had 7.00 for
Carmen in its memory, and the table says 9.00. Here the heartbeat noticed first.
On other runs A gets as far as its next write, `Guard` turns it away, and the
last line also names a courier.

#### A bucket per client, in one statement

```sql
CREATE UNLOGGED TABLE rate_buckets (
  key        text PRIMARY KEY,
  tokens     double precision NOT NULL,
  updated_at timestamptz NOT NULL
) WITH (fillfactor = 50);
```

An unlogged table is emptied after a crash.[^unlogged] For almost any data
that's a reason to stay away. Here it means that every client starts again with
a full bucket, which nobody will notice. What we get for it is speed, and
[Failure modes](#failure-modes) shows how much. Rows that nobody visits pile up
all the same. A bucket that hasn't been touched for longer than it takes to
fill, `burst / rate` seconds, is full, and that's the same as having no row. A
scheduled job ([chapter 11](./scheduler.md)) can delete it.

`Allow` takes the client's key, the rate per second, and the size of the bucket:

```sql
INSERT INTO rate_buckets AS b (key, tokens, updated_at)
VALUES ($1, $3::float8 - 1, now())
ON CONFLICT (key) DO UPDATE
SET tokens = least($3, b.tokens + $2 *
      extract(epoch FROM now() - b.updated_at)::float8) - 1,
    updated_at = now()
WHERE least($3, b.tokens + $2 *
      extract(epoch FROM now() - b.updated_at)::float8) >= 1
RETURNING true;
```

The long expression is the multiplication from before: old tokens, plus the rate
times the seconds since, up to the size of the bucket. The till's row says 0.4
tokens, and its next request comes 0.1 seconds later. At ten a second that adds
1, so there are 1.4. The request passes and leaves 0.4.

Had it come after 0.05 seconds, there would be only 0.9. That is less than one
token, so no row comes back, and the request is refused. A refusal leaves the
row as it was. The time since `updated_at` goes on counting, and a till that
keeps asking doesn't push its next token away.

You might write this as a `SELECT`, an `if` in Go, and an `UPDATE`. Most people
do, the first time. [`cmd/hammer`](./code/cmd/hammer/main.go) runs both versions
behind two HTTP servers, with 64 clients that share one key and never pause. The
bucket holds 50 and gains 10 a second, so in five seconds at most 100 requests
should get through:

```text
$ go run ./cmd/hammer
                     sent   passed  at most
read, then write   181689      124      100
one statement      162796       99      100
```

In the first version, several requests read the same last token before any of
them has written back that it's gone, and all of them pass. The more requests
arrive together, the more of them share a token. It's worst on the evening you
need it.

For an HTTP server, [`Middleware`](./code/limit/rate.go) puts it in front of any
handler. This is what happens to each request:

```go
ctx, cancel := context.WithTimeout(r.Context(), patience)
ok, err := Allow(ctx, db, key(r), rate, burst)
cancel()
switch {
case r.Context().Err() != nil:
	return // the client has hung up
case err != nil:
	slog.Warn("rate limiter failed, request let through", "error", err)
case !ok:
	w.Header().Set("Retry-After", retryAfter)
	http.Error(w, "too many requests", http.StatusTooManyRequests)
	return
}
next.ServeHTTP(w, r)
```

Status 429 exists for this, and `Retry-After` tells a polite client how many
seconds to wait.[^429] An empty bucket has a token again after `1 / rate`
seconds at the latest.

When the database doesn't answer within `patience`, a quarter of a second, the
request passes. That's called _failing open_, and Stripe gives the same advice
about its own limiters.[^stripe] The limiter protects the API from the till. It
shouldn't be able to take the API down by itself.

But an overloaded limiter looks just like a dead one, and then it opens for the
client that overloaded it. Slow endpoints can do that by using up the connection
pool, so give the limiter a small pool of its own. And replace that log line
before you go live. Our database died in the middle of a test, and the hammer
wrote 27,000 of them in a few seconds. Count the failures, and alert on the
count.

For the key, use the account that the request has authenticated as. A client
that can choose its own key, through a header for instance, has as many buckets
as it can think of names. You get a row for each.

And don't call `Allow` inside the transaction that does the request's work. The
bucket's row would stay locked until that work is done. The client's other
requests would wait for it, lose their patience, and pass. If the work fails,
the rollback even puts the token back.

#### A limit you can explain on the phone

"Ten sign-ins in fifteen minutes" is a rule for people. Ruben, who runs customer
support, has to be able to explain it. With a bucket he'd have to say "ten, and
then one more every ninety seconds", which is fair and which no one wants to
hear.

A _sliding window_ looks at the last fifteen minutes from wherever you stand.
Counting exactly would need a row per attempt. The cheaper way keeps the fixed
windows of the first solution and blends two of them.

Say an account had 9 attempts in the previous window, and we're 5 minutes into
the current one. Ten of its fifteen minutes are still in view, so we count two
thirds of the 9, which is 6. With 3 attempts in the current window, that makes 9
of 10. One more is allowed.

```sql
WITH this AS (
  SELECT date_bin($3, now(), 'epoch') AS starts_at
), before AS (
  SELECT coalesce(sum(w.hits), 0)
           * (1 - extract(epoch FROM now() - this.starts_at)
                / extract(epoch FROM $3::interval)) AS hits
  FROM this
  LEFT JOIN rate_windows AS w
    ON w.key = $1 AND w.starts_at = this.starts_at - $3
  GROUP BY this.starts_at
)
INSERT INTO rate_windows AS w (key, starts_at, hits)
SELECT $1, this.starts_at, 1 FROM this, before WHERE before.hits + 1 <= $2
ON CONFLICT (key, starts_at) DO UPDATE SET hits = w.hits + 1
WHERE (SELECT hits FROM before) + w.hits + 1 <= $2
RETURNING true;
```

`this` finds the current window, and `before` weighs the previous one. In Go
it's `AllowInWindow`. The blend assumes that the earlier hits were spread
evenly, so it can be wrong. When Cloudflare checked the method on 400 million
requests, the rate it computed was off by 6% on average.[^cloudflare]

The function counts every call that it lets through, because it runs before
anyone has looked at the password. When the password was right, delete the rows
of that key, or an office that signs in correctly ten times is locked out. Make
the key from the email and the address together. With the email alone, anyone
could lock Bram out by guessing badly ten times. A second, higher limit on the
address alone catches the guesser who goes through many accounts, and that one
is never reset.

Sign-in differs from the API in two more ways. `rate_windows` is an ordinary
logged table, because a crash shouldn't hand anyone ten fresh guesses. Its rows
can go when they're older than two windows. And when the limiter fails, refuse.
[Chapter 19](./auth-and-multi-tenancy.md) picks this up.

### 3. An instance of its own

We know of no extension that would improve on two small tables. If the limiter
needs more room, give it a Postgres of its own. It won't be faster there, but it
will be out of the way. A limiter is busiest exactly when the platform is in
trouble, and then you'd rather not have it compete with checkout for
connections.

```sh
docker compose -f compose.yaml -f limit/compose.limits.yaml up -d --wait
export LIMIT_DATABASE_URL=\
postgres://delivery:delivery@127.0.0.1:5433/delivery
go run ./cmd/hammer
```

The second file starts one more container, with
[`rates.sql`](./code/limit/rates.sql) loaded and two settings that you would
never use for the orders:

```yaml
command:
  - postgres
  - -c
  - synchronous_commit=off
  - -c
  - statement_timeout=100ms
```

With `synchronous_commit` off, a commit doesn't wait for the disk. A crash may
lose the last moments, but it can't corrupt anything.[^async] Losing the last
few counted sign-ins is acceptable, though you should know that you've accepted
it. The timeout applies to every statement on the server. On your main database
that would kill the nightly reports. Here, a limiter that needs longer than 100
milliseconds has already failed. Only the cleanup has to begin with
`SET statement_timeout = 0`.

The Go code doesn't change. `Allow` takes any pool, so you pass it another one.
There's nothing to back up and no standby to run. We killed the container with
`docker compose kill` and started it again: no buckets left, and the logged
windows still there.

Leave `leases` where they are. `Guard` works because the lease and the payouts
are in the same transaction, and two instances don't share one. A lease in the
other database would be a note on somebody else's fridge. And never make
`leases` unlogged to save a few microseconds. After a crash the tokens would
start again at 1, and the oldest frozen server in the building might have the
highest number.

## Comparison

|                             | Lock and counter         | Leases and buckets            | Own instance              |
| --------------------------- | ------------------------ | ----------------------------- | ------------------------- |
| Work that calls other APIs  | no                       | yes                           | leases stay with the data |
| A holder that wakes up late | still has the lock       | refused by its token          | leases stay with the data |
| Accuracy of the limit       | twice the limit at worst | exact bucket, or close window | same                      |
| After a crash               | locks gone, counts kept  | leases kept, buckets full     | same                      |
| If it is down               | so is the API            | so is the API                 | requests pass unlimited   |
| Cost of one request         | one write to disk        | one write in memory           | same, on its own hardware |
| What you maintain           | two statements           | about 250 lines of Go         | one more instance         |

## Recommendation

Start with constraints. They are the only thing in this chapter that can't be
forgotten by the next person who writes a payout job. Add a transaction-level
advisory lock where two copies would waste each other's time.

When the work leaves the database or takes longer than a second or so, use the
lease, and put `Guard` in every transaction that writes. A lease without that
check is the first solution with more steps.

For the API, take the token bucket. Use the sliding window where a person will
ask you to explain the number. Move the buckets out when you can see them on
your main instance's dashboards, and not before.

## Failure modes

**One very busy client.** All requests with the same key need the same row, and
a row lock is held until the transaction commits. In a logged table, the commit
waits for the disk. So one client's requests go through one at a time, each
waiting for a flush. Refusals are no faster, because the statement locks the row
before it finds the bucket empty. An unlogged table has nothing to wait
for:[^xact]

```chart
type: bar
title: Requests per second through the token bucket
subtitle: 16 pgbench clients inside the container, middle of three runs
labels: ["Logged, one key", "Logged, 100,000 keys", "Unlogged, one key", "Unlogged, 100,000 keys"]
series:
  - name: Requests per second
    values: [1270, 7960, 62344, 212501]
source: Our run of `code/limit/allow.sql`, PostgreSQL 18.7 in Docker on an Apple M4 Pro.
```

_Figure: The word `UNLOGGED` made the busiest client's row almost fifty times
faster, and that client is the reason you have a limiter._

Yours will differ, so look at the proportions. For the first bar, run
`ALTER TABLE rate_buckets SET LOGGED`, and then this inside the container:

```sh
pgbench -U delivery -n -M prepared -c 16 -T 5 -D keys=1 \
  -f /code/limit/allow.sql delivery
```

The other thing that helps a hot row is `fillfactor`, which leaves free space in
each page. An update that finds room there, and touches no indexed column, needs
no new index entry. Its dead versions are cleared away without waiting for
vacuum.[^hot] An index on `updated_at` would end that, however much you may want
one for cleaning up.

> [!WARNING]
> Session-level advisory locks don't work through PgBouncer in transaction mode.
> Its own feature table says "never".[^pgbouncer]

**A lock that everyone gets.** This one fails by saying yes. In transaction
mode, PgBouncer lends you a server connection for one transaction and then lends
it to someone else. A session-level lock belongs to that connection. We started
PgBouncer with a pool of one connection
([`compose.bouncer.yaml`](./code/limit/compose.bouncer.yaml)), and asked from
two clients:

```text
client 1   SELECT pg_try_advisory_lock(hashtextextended('payout', 0));   t
client 2   SELECT pg_try_advisory_lock(hashtextextended('payout', 0));   t

both disconnect, and a third client asks Postgres directly:
client 3   SELECT pg_try_advisory_lock(hashtextextended('payout', 0));   f
```

Two clients had the lock at the same time, because to Postgres they were one
session asking twice. Then both were gone, and it was still taken. The `xact`
functions don't have this problem, and neither do leases, since a row doesn't
care which connection wrote it.

**A lock and a read in one statement.** It saves a round trip. But a statement
sees the data as of its start,[^read-committed] and that was before it waited
for the lock. So it waits politely for the other transaction to finish and then
doesn't see what it did. Take the lock in a statement of its own. Exercise 3
shows what it costs.

**A failover.** An asynchronous standby may miss the last transactions when it
takes over.[^standby] Leases and payouts lose the same moments together. But a
frozen server may remember a token that the failover lost, and the next holder
may get the same one. That's why `Guard` compares the holder as well, and why
`Hold` adds a random part to its name. A token that you've sent to another
system is a different matter. The next one can be smaller than the one it
remembers, and then it refuses the real holder.

## Observe it

Who has which lease, and for how long still:

```sql
SELECT name, holder, token, expires_at - now() AS time_left
FROM leases ORDER BY name;
```

A lease that was given back shows `-infinity`. If `token` grows faster than the
job runs, somebody keeps losing the lease.

Advisory locks show up in `pg_locks` with the number split into two halves. To
get names back, hash the names you know and compare:

```sql
SELECT coalesce(k.name, 'unknown') AS lock, l.pid, l.granted, a.state,
       now() - a.state_change AS since
FROM pg_locks AS l
JOIN pg_stat_activity AS a USING (pid)
LEFT JOIN (VALUES ('payout'), ('invoices')) AS k (name)
  ON hashtextextended(k.name, 0) = (l.classid::bigint << 32) | l.objid::bigint
WHERE l.locktype = 'advisory';
```

A granted lock whose session has been `idle` for an hour is the one that leaked
out of a pool.

A refusal changes nothing in `rate_buckets`, so the table can't tell you how
many there were. Count the 429s in the application, by client, and put them on
the dashboard. What the table does know is who's at the limit now:

```sql
SELECT key, round(tokens::numeric, 1) AS tokens, updated_at
FROM rate_buckets
WHERE updated_at > now() - interval '1 minute' AND tokens < 1
ORDER BY updated_at DESC LIMIT 20;
```

If such a client also slows down others, look at `wait_event` in
`pg_stat_activity`. Many sessions on `tuple` or `transactionid` at the same time
are queuing for one row.

> [!NOTE]
> PG 19: the view `pg_stat_lock` keeps statistics for each type of lock, so you
> no longer have to be watching when it happens. `log_lock_waits` is now on by
> default.[^pg19]

## When to leave Postgres

A limiter in the database refuses a request only after it has reached your
servers, got a connection, and made a round trip. For a clumsy till that's fine.
For someone who wants to hurt you it's far too late.

- **Limits that every request must pass, at the edge.** Put them in the proxy or
  the CDN. nginx can limit requests by address from its own shared
  memory.[^nginx] Keep the limits that need to know the customer in Postgres.
- **The limiter is a large part of your load.** If `Allow` leads
  `pg_stat_statements` by calls, or takes longer than the endpoint it protects,
  move the buckets to Redis. Losing a few counts is no disaster, and that's the
  kind of data Kleppmann, hardly a soft judge of Redis, recommends it
  for.[^kleppmann]
- **What you protect isn't in this database.** If a dozen services need to elect
  leaders and watch each other come and go, that's the job of etcd or ZooKeeper.
  They don't remove the need for a token. etcd's own documentation says that its
  lock can't protect anything outside etcd, unless that resource checks a
  version number.[^etcd]

For the limits, the move is small if you've kept to `Allow` and `AllowInWindow`.
The callers stay as they are, and only the two functions change. A lease that
moves away loses `Guard`, because the check and the write no longer share a
transaction. Then `payouts` has to refuse old tokens itself, as in exercise 6.
The payouts and their primary key stay in Postgres in any case.

## Cheat sheet

| You want to                          | Do this                                                               |
| ------------------------------------ | --------------------------------------------------------------------- |
| Do something once                    | A primary key or unique constraint, and `ON CONFLICT`                 |
| Keep two short jobs apart            | `pg_try_advisory_xact_lock(hashtextextended('name', 0))`              |
| Wait for the other one               | The same without `try`, in a statement of its own                     |
| Hold a lock for minutes              | A row in `leases`, renewed every third of its length                  |
| Survive a frozen holder              | `Guard`, first thing in the transaction that writes                   |
| Guard data in another system         | Send the token along, and let that system refuse a lower one          |
| Limit an API client                  | `Allow(ctx, db, key, rate, burst)`, in its own transaction            |
| Limit by a rule that people can read | `AllowInWindow(ctx, db, key, 10, 15*time.Minute)`                     |
| Refuse politely                      | 429, with `Retry-After`                                               |
| Survive a dead limiter               | Fail open for the API, fail closed for sign-in                        |
| Make one hot key fast                | `UNLOGGED`, a low `fillfactor`, and no index on what changes          |
| Never do                             | Session-level locks through PgBouncer, or `DELETE` on the lease table |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Both servers take the same advisory lock before they pay, and couriers are
   still paid twice. How?
2. Server A checks the clock and its lease right before every write. Why isn't
   that enough?
3. What could go wrong if `Guard` were a plain `SELECT`, without `FOR SHARE`?
4. A crash empties `rate_buckets`, and we don't mind. Why would we mind very
   much if it emptied `leases`, even though `Guard` compares the holder too?
5. `now()` is the time at which a transaction started. Two requests wait for the
   same bucket and get the row in the opposite order, so `updated_at` moves back
   by a few milliseconds. Does the client gain a token?

## Exercises

1. **Easy.** In one session, take the session-level lock 7 twice, and release it
   once. Can a second session get it? Find it in `pg_locks`.
2. **Easy.** Write a query that shows for each key in `rate_buckets` how many
   tokens it has right now, with a rate of 10 and a burst of 50. The stored
   number is not the answer.
3. **Medium.** Repair this. It should refund Bram's order at most once, however
   often Ruben's team clicks the button. Show in two sessions that it can refund
   twice, and then fix it in two different ways.

   ```sql
   INSERT INTO payments (order_id, kind, status, amount, created_at)
   SELECT 999963, 'refund', 'succeeded', 34.50, now()
   FROM (SELECT pg_advisory_xact_lock(999963)) AS l
   WHERE NOT EXISTS (
     SELECT FROM payments WHERE order_id = 999963 AND kind = 'refund');
   ```

4. **Medium.** Remove the call to `Guard` from `cmd/payout`, and freeze server A
   again. Is Carmen's amount wrong at the end? Which other line of defense gets
   in the way, and how do you get past it?
5. **Medium.** Kofi, the newer of our two backend engineers, has tidied up.
   Every night, a job now runs `DELETE FROM leases WHERE expires_at < now()`. If
   `Guard` compared only the token, how would a frozen server get past it? And
   who still trusts the token alone? Then change the tokens so that Kofi can
   keep his job.
6. **Medium.** Nadia wants `payouts` in the finance database, where `Guard`
   can't reach the lease. Add a column, and change the upsert so that a late
   write is refused there.
7. **Hard.** Importing a menu is heavy work, and a restaurant may run three
   imports at a time. Build that from advisory locks with two keys, the
   restaurant and a slot from 1 to 3. Check in `pg_locks` that each import takes
   exactly one slot.
8. **Hard.** A bucket needs only one column: the time at which it will be full
   again. Rewrite `Allow` with `full_at timestamptz` in place of `tokens` and
   `updated_at`, and prove with `cmd/hammer` that it lets through as many
   requests as before.

## Mini-project

Protect both ends of the platform.

For the payout, run three copies of `cmd/payout` in a loop. Write a script that
sends one of them `SIGSTOP`, `SIGCONT`, or `SIGKILL` at random every second or
two. Meanwhile, mark a few late deliveries as delivered. When you stop the chaos
and let one last run finish, this must return no row:

```sql
SELECT courier_id, p.amount, o.earned
FROM (
  SELECT courier_id, sum(delivery_fee) AS earned
  FROM orders
  WHERE delivered_at >= '2026-11-26' AND delivered_at < '2026-11-27'
  GROUP BY courier_id
  HAVING sum(delivery_fee) > 0
) AS o
FULL JOIN (SELECT * FROM payouts WHERE day = '2026-11-26') AS p
  USING (courier_id)
WHERE p.amount IS DISTINCT FROM o.earned;
```

One last run can hide earlier mistakes, so log every write with its token as
well. Show that no token ever wrote after a higher one had.

For the API, put `Middleware` in front of an endpoint that lists a restaurant's
open orders, keyed by restaurant. Let `cmd/hammer` loose on restaurant 12 while
a second client asks for restaurant 1644 once a second. Restaurant 1644 should
never see a 429. Then kill the limits instance in the middle, and check that
both keep getting answers.

## Sources

[^redis-lock]:
    Redis,
    [_Distributed Locks with Redis_](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/),
    Redis documentation, 2026.

[^redis-incr]:
    Redis, [_INCR_](https://redis.io/docs/latest/commands/incr/), section
    "Pattern: rate limiter", Redis documentation, 2026.

[^zookeeper]:
    Apache Software Foundation,
    [_ZooKeeper Recipes and Solutions_](https://zookeeper.apache.org/doc/r3.9.3/recipes.html),
    ZooKeeper 3.9 documentation.

[^advisory]:
    PostgreSQL Global Development Group,
    [_Explicit Locking: Advisory Locks_](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS),
    PostgreSQL 18 Documentation, 2025.

[^kleppmann]:
    Martin Kleppmann,
    [_How to do distributed locking_](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html), 2016.

[^chubby]:
    Mike Burrows,
    [_The Chubby lock service for loosely-coupled distributed systems_](https://research.google.com/archive/chubby-osdi06.pdf),
    OSDI 2006, section 2.4.

[^antirez]:
    Salvatore Sanfilippo,
    [_Is Redlock safe?_](http://antirez.com/news/101), 2016.

[^upsert]:
    PostgreSQL Global Development Group,
    [_INSERT: ON CONFLICT Clause_](https://www.postgresql.org/docs/18/sql-insert.html#SQL-ON-CONFLICT),
    PostgreSQL 18 Documentation, 2025.

[^row-locks]:
    PostgreSQL Global Development Group,
    [_Explicit Locking: Row-Level Locks_](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS),
    PostgreSQL 18 Documentation, 2025.

[^tx-timeout]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    parameter `transaction_timeout`, PostgreSQL 18 Documentation, 2025.

[^unlogged]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html),
    parameter `UNLOGGED`, PostgreSQL 18 Documentation, 2025.

[^429]:
    Mark Nottingham and Roy Fielding,
    [_RFC 6585: Additional HTTP Status Codes_](https://www.rfc-editor.org/rfc/rfc6585),
    section 4, IETF, 2012.

[^stripe]:
    Paul Tarjan,
    [_Scaling your API with rate limiters_](https://stripe.com/blog/rate-limiters),
    Stripe, 2017.

[^cloudflare]:
    Julien Desgats,
    [_How we built rate limiting capable of scaling to millions of domains_](https://blog.cloudflare.com/counting-things-a-lot-of-different-things/),
    Cloudflare, 2017.

[^async]:
    PostgreSQL Global Development Group,
    [_Asynchronous Commit_](https://www.postgresql.org/docs/18/wal-async-commit.html),
    PostgreSQL 18 Documentation, 2025.

[^xact]:
    PostgreSQL Global Development Group,
    [_xact.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xact.c),
    comment in `RecordTransactionCommit`, PostgreSQL 18 source code.

[^hot]:
    PostgreSQL Global Development Group,
    [_Heap-Only Tuples (HOT)_](https://www.postgresql.org/docs/18/storage-hot.html),
    PostgreSQL 18 Documentation, 2025.

[^pgbouncer]:
    PgBouncer, [_Features_](https://www.pgbouncer.org/features.html), section
    "SQL feature map for pooling modes", 2026.

[^read-committed]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation: Read Committed_](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED),
    PostgreSQL 18 Documentation, 2025.

[^standby]:
    PostgreSQL Global Development Group,
    [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html),
    PostgreSQL 18 Documentation, 2025.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^nginx]:
    nginx,
    [_Module ngx_http_limit_req_module_](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html),
    nginx documentation, 2026.

[^etcd]:
    etcd Authors,
    [_etcd versus other key-value stores_](https://etcd.io/docs/v3.6/learning/why/),
    section "Notes on the usage of lock and lease", etcd 3.6
    documentation, 2026.

## Further reading

- Kleppmann's post and Sanfilippo's reply, both cited above. Read them in one
  sitting. Two people who know what they're doing disagree in public, and you
  can watch where exactly.
- The Chubby paper, also above. Section 4 lists how Google's developers misused
  a perfectly good lock service, which is comforting.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026, for why clocks and pauses make all of this
  necessary.
