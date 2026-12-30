---
title: From one instance to many
summary:
  When a workload has earned a Postgres of its own, how to move it without
  losing a job, and what it takes to run the result and sleep at night.
type: chapter
status: reviewed
tags: [postgresql, operations, replication, backups]
last-verified: 2026-12-30
chapter: 21
terms:
  relay: "#2125-what-a-split-takes-away"
  PgBouncer: "#2010-a-hundred-chairs"
  transaction mode: "#2010-a-hundred-chairs"
  base backup: "#2210-the-backup-nobody-had-restored"
  point-in-time recovery: "#2210-the-backup-nobody-had-restored"
  recovery target: "#2210-the-backup-nobody-had-restored"
  timeline: "#2210-the-backup-nobody-had-restored"
  failover: "#2250-the-server-that-came-back"
  split brain: "#2250-the-server-that-came-back"
  pg_upgrade: "#2310-a-new-version-every-year"
  reconciliation: "#what-can-still-go-wrong"
---

# From one instance to many

## TL;DR

- Look for a cheaper cure first, such as a limit, a pooler, or a timeout. Split
  when that has failed, or when one workload's mistakes must never reach the
  orders.
- Move what shares no transaction with the orders first. Orders, payments,
  events, leases, and workflows stay.
- A job that crosses to another instance needs an outbox on the way in and a key
  on the way out. Then a crash can only repeat it. A failover can still lose it,
  so keep a query that finds what's missing.
- Put PgBouncer in front, in transaction mode, with a pool much smaller than
  you'd think. Give `LISTEN` its own way in.
- A standby is for dead machines and a base backup with its log is for bad
  deployments. You have neither until you've used it once.

## Why it matters

Rain sells dinner. Leyla, who runs the product side, has been waiting for a wet
Sunday, and at half past six she presses her button. Each of the platform's
100,000 customers gets a message: it's raining, stay in, 5.00 off until ten.

It works very well. Phones light up all over the city, people fill their
baskets, and they tap _Pay_. At 18:52 most of them get an error, which checkout
got from Postgres:

```text
FATAL:  sorry, too many clients already
```

Ines is on call. She has an onion half chopped when the pager goes. She opens
`psql` to see what's happening, and Postgres tells her the same thing. Kofi, who
isn't on call, dials in from a train because he saw the graph.

For twenty chapters we've put everything into one database, and it kept paying
off. A job and the reason for it commit together. An event can't get lost
between two systems. This is the other side of that bargain. Everything shares
one disk, one log, one vacuum, and a hundred connections, and since half past
six also one marketing idea.

You can play the evening along on your laptop. From about eight o'clock, that's
what Ines and Kofi did too.

## How it works

### 18:52, no more chairs

Every message is a job in [chapter 7](./message-queue.md)'s table. A small
program looks at how many jobs are waiting and starts more push workers when
there are many. This time there were a hundred thousand. So it started workers
until something stopped it, and that was Postgres, which allows 100 connections
by default.[^conn] A worker keeps its connection for as long as it lives,
whether it has something to do or not.

You can fill the room yourself. Start from a fresh seed, and load the files that
this chapter builds on. (The extension is for later.)

```sh
docker compose exec db psql -U delivery \
  -c "ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements'"
docker compose restart db
docker compose up -d --wait

for part in indexes queue bus flow ops; do
  docker compose exec db psql -U delivery -q -f /code/$part/schema.sql
done
```

[`crowd.sh`](./code/ops/crowd.sh) sends in a hundred workers that sit down and
do nothing. Then a customer wants to pay:

```text
$ docker compose exec db bash /code/ops/crowd.sh delivery
push workers inside: 100
checkout: sorry, too many clients already
```

Postgres keeps the last three connections for superusers, so that an
administrator can always get in.[^conn] It didn't help Ines. All our services
sign in as `delivery`, `delivery` is a superuser, and so the workers had taken
her chair as well. That gets its own hour later on.

She can't ask the database anything. So she goes to where the workers run and
sets their number to zero, and checkout is back before the onion is brown.

There are still 88,000 messages in the table. Kofi could give each of them a
later `run_at`, but that writes them all once more, 39 MB of log on our copy.
Having fewer workers costs nothing. So Ines gives them a role of their own,
which may touch the queue and nothing else, and a limit:

```sql
CREATE ROLE push LOGIN PASSWORD 'change-me' CONNECTION LIMIT 20;
ALTER ROLE push SET search_path = delivery;
GRANT USAGE ON SCHEMA delivery TO push;
GRANT SELECT, UPDATE, DELETE ON jobs TO push;
GRANT SELECT, INSERT ON jobs_dead TO push;
```

A limit on `delivery` wouldn't have helped, because Postgres never enforces it
for superusers.[^create-role] `push` isn't one:

```text
$ docker compose exec db bash /code/ops/crowd.sh push
push workers inside: 20
checkout: welcome
```

The other eighty get an error, and checkout doesn't notice. At half past eight,
when the kitchens are over the worst, she lets them start again.

It isn't free, though. The last messages go out after ten, offering a discount
that has ended. Leyla extends it to midnight, and Nadia in finance will read
about that on Monday. If a job is only worth doing until a certain time, put
that time in its payload.

Still, that was the repair. It's five lines, and for most platforms the evening,
and this chapter, could end here.

### 19:40, whose disk is it?

Ines isn't satisfied. On the graph, the log has gone to the disk twelve times as
often as on any other Sunday. Payments wait for the same disk. She'd like a
bigger machine with a faster one, and has the page open. Kofi asks whether
anybody has looked.

Postgres keeps the books on this. The extension `pg_stat_statements` from
[chapter 4](./indexes-explain-optimization.md) counts the time of each
statement, and also how much write-ahead log it caused.[^pgss] Send the voucher,
and open a clean page:

```sql
INSERT INTO jobs (kind, payload)
SELECT 'send_push', jsonb_build_object('user_id', id, 'text',
         'It''s raining. Dinner is 5.00 off until ten.')
FROM users;

SELECT pg_stat_statements_reset(), pg_stat_reset_shared('io');
```

One terminal plays two push workers that go as fast as they can. The other one
plays the customers, with 50 orders a second:

```sh
docker compose exec db pgbench -U delivery -n -c 2 -T 10 \
  -f /code/ops/push.sql delivery
```

```sh
docker compose exec db bash /code/analytics/rush-hour.sh
```

[`signals.sql`](./code/ops/signals.sql) then sorts the statements by workload
and asks `pg_stat_io` how often the log was flushed:

```text
 workload | calls |   wal   | busy_s
----------+-------+---------+--------
 checkout |  1761 | 6111 kB |    0.1
 queue    | 21886 | 3941 kB |    0.2

  backend_type  | log_flushes
----------------+-------------
 client backend |       21790
```

(It guesses the workload from the query's text. With a role for each service,
you can group by `userid::regrole` instead.)

There's the graph. In ten seconds the log went to the disk almost 22,000 times,
and the customers caused about 440 of those. (Each push costs about two flushes,
so a slower machine sends fewer pushes and shows a smaller number. How much
`wal` you see depends on the last checkpoint.)

Now look at what the customers felt. We expected to show you here how the queue
slows down checkout, and it doesn't. We ran it five times each way. Without the
workers, 95% of the orders were through in 8.5 to 9.5 ms, and with them in 3.8
to 11.2 ms. Commits that arrive together share a flush, which
[chapter 5](./internals.md) called group commit, so the payments ride along with
the pushes. That was one laptop, at 50 orders a second. On a disk with slow
flushes, measure it again.

So nobody buys a disk tonight. What else the workloads share, and where to look,
is in the [cheat sheet](#cheat-sheet). Each row there is a suspicion, and the
proof is always the same. Customers wait longer when the other workload runs.

Then Leyla writes. It's the best Sunday they've ever had, the forecast says rain
until Thursday, and could they do this every day?

Ines thinks about the last hour. A job that could have waited until tomorrow
took down the one thing that can't wait. The limit takes care of that mistake,
but the next one will be different. Somebody leaves a transaction open, or
writes a query that eats the memory. A second instance is for those. Mistakes
that are made over there stay over there.

### 20:10, a hundred chairs

First the chairs, because a second server doesn't make them more sensible. Kofi
counts. Eight API servers with 20 connections each make 160. Six workers with 10
make 60, and the push workers have their 20. That's 240 reservations for 100
seats, and it has only ever worked because nobody expected them all at once.

He could raise the limit. But each connection is a process (chapter 5), and 240
processes on eight cores mostly wait for each other. The PostgreSQL wiki has a
rule of thumb for how many should be working at once. Take twice the number of
cores, and add the number of disks that really have to be read from.[^wiki-pool]
On eight cores and one SSD that's 17. The wiki says that nobody has checked this
on SSDs yet, so it's only a start.

Is 17 enough? A connection is busy for as long as a transaction is open. If a
checkout takes 10 ms and there are 100 a second, then one connection is busy all
the time, on average. You need a few more, because orders don't arrive evenly.

So 240 clients have to share 17 chairs. _PgBouncer_ does that. It looks like a
Postgres server to the services, takes all their connections, and keeps a small
number of its own. In _transaction mode_, a client gets a real connection when
its transaction begins and gives it back at the commit.[^bouncer-features] This
is [`pgbouncer.ini`](./code/ops/pgbouncer.ini) for the lab. The second database
in it, `queue`, is for an idea that Ines has had since seven o'clock:

```ini
[databases]
; What the services use. One name for each instance.
delivery = host=db    pool_size=8
queue    = host=queue dbname=delivery pool_size=4
; For LISTEN, migrations, and pg_dump: one server connection for each client.
delivery_session = host=db dbname=delivery pool_mode=session pool_size=4

[pgbouncer]
listen_addr = *
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/userlist.txt
admin_users = delivery
pool_mode = transaction
max_client_conn = 1000
; For each name above, however many users share it.
max_db_connections = 17
```

Start both, and let forty clients come in at once:

```sh
export COMPOSE_FILE=compose.yaml:ops/compose.queue.yaml
docker compose up -d --wait
```

```text
$ docker compose exec db bash /code/ops/forty.sh
clients: 40, server connections: 8
processes on the server: 8
```

Forty clients, eight processes, and nobody was turned away. If a ninth
transaction wants to start, it waits in PgBouncer, which is cheaper than waiting
inside Postgres with memory and locks in hand. It waits for 120 seconds. Then
`query_wait_timeout` ends it, and that's the error you'll see when the pool is
the problem.[^bouncer-config]

`pool_size` counts for each pair of user and database.[^bouncer-config] As long
as everybody is `delivery`, that's one pool. Once each service has a role of its
own, five roles get five pools. `max_db_connections` holds them together. It
counts for each name in `[databases]`, so the session-mode name comes on top.

### 20:40, the doorbell stops ringing

They point everything at port 6432, and it works. Orders come in, couriers get
assigned. Twenty minutes later Kofi notices that his notifications all arrive
about a second late.

[Chapter 8](./event-bus.md#a-doorbell) has a doorbell, and Kofi has added one to
`bus.go`, the small change that it describes. The consumer runs `LISTEN`, and
wakes up when somebody publishes. Try it on a direct connection and then through
the pool:

```text
$ docker compose exec db bash /code/ops/doorbell.sh 5432 delivery
still listening
Asynchronous notification "deliveries" with payload "order 999963"

$ docker compose exec db bash /code/ops/doorbell.sh 6432 delivery
still listening
```

No error, and no bell. The `LISTEN` ran on a server connection that went
straight back into the pool, so the bell now rings for whoever sits there next.
`LISTEN` is on PgBouncer's list of things that never work in this
mode.[^bouncer-features] Nobody lost a message, because the consumer still polls
once a second, as chapter 8 told you to keep it. That's why you never trust the
bell alone.

Everything that lives in the session breaks too, and some of it just as
silently:

| In transaction mode                    | What happens                                                        | Do this                                         |
| -------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------- |
| `LISTEN`                               | nothing arrives                                                     | a direct or session-mode connection, and a poll |
| `SET statement_timeout`                | it hits whoever comes next                                          | `SET LOCAL`, or `ALTER ROLE … SET`              |
| Session advisory locks                 | two clients can hold the same one, and it stays when both have gone | the `xact` functions, or a lease (chapter 10)   |
| `PREPARE` in SQL                       | the statement may not be there                                      | prepared statements of the driver               |
| Temporary tables                       | they stay with a connection you've returned                         | `ON COMMIT DROP`, inside one transaction        |
| `CREATE INDEX CONCURRENTLY`, `pg_dump` | they hold a connection for an hour                                  | the session-mode name                           |

Drivers used to be on that list, because they prepare statements too. PgBouncer
has kept track of those since 1.21, and since 1.24 by
default.[^bouncer-config][^bouncer-log] So pgx works as it is.[^pgx-bouncer]
There's also a new exception to the second row. Postgres 18 tells its clients
when `search_path` changes, and PgBouncer 1.26 uses that to give each client its
own. That's new, and its first bugs are still open, so don't build on it
yet.[^bouncer-log]

We looked through the book's own code for this. Only a doorbell like Kofi's
needs the other door. Everything else keeps its state in rows, or in the
transaction.

### 21:00, what can leave, and in which order

Now for the second server, and Kofi is quick to go further. He draws the
platform on a napkin and starts giving everyone a server. Queue, cache, search,
events. He has got to eleven when Ines asks who's going to upgrade them. Each
instance wants its own backup, its own standby, its own alerts, and a yearly
upgrade. Fifteen of them are [chapter 0](./premise-and-setup.md) all over again,
with one logo.

So they sort the workloads by a different question. What does this one share a
transaction with?

| Workload                                              | Shares a transaction with    | Where it can go                   | What you pay                                |
| ----------------------------------------------------- | ---------------------------- | --------------------------------- | ------------------------------------------- |
| Reports, search                                       | nothing, they only read      | a standby                         | they read a slightly older truth            |
| Cache, rate limits                                    | almost nothing               | an instance without backups       | a new price no longer ends the page at once |
| Push messages, emails                                 | the event that caused them   | a queue instance                  | a relay, and jobs that arrive twice         |
| Embeddings, courier trails                            | the row they describe        | an instance of their own          | copies that lag                             |
| Orders, payments, events, leases, workflows, sessions | each other, all evening long | nowhere, until one writer is full | the reason you read this book               |

Move what shares nothing first. Move what shares a transaction with the orders
last, or never.

The first split is a standby, and it's nearly free, because you need one anyway
for the night when the primary dies. [Chapter 17](./analytics.md) already sends
Leyla's reports there, and search can follow.

```mermaid
flowchart LR
  accTitle: The platform on one instance and on two
  accDescr: On one instance, the services, reports, and workers all use the primary. On two, services and workers use the primary, which streams its log to a standby that serves reports and search.
  subgraph One
    S1[Services, workers, reports] --> P1[(Everything)]
  end
  subgraph Two
    S2[Services, workers] --> P2[(Primary)]
    P2 -->|"log"| R2[(Standby)]
    Q2[Reports, search] --> R2
  end
```

_Figure: The first split moves only readers, so no transaction is cut in half._

After that come the things you can afford to lose. The cache of
[chapter 9](./cache.md) and the buckets of
[chapter 10](./locks-and-rate-limiting.md) can share one instance with
`synchronous_commit` off and no backup at all. Then the queue. This platform
stops at four, and most platforms its size should stop earlier.

```mermaid
flowchart LR
  accTitle: The platform on four instances
  accDescr: Services write orders, payments, and events to the main instance and use the cache instance. A relay moves jobs from the main instance to the queue instance, where workers take them. The main instance streams to a standby, which serves reports and search.
  S[Services] --> M[(Main)]
  S --> C[(Cache, limits)]
  M -->|"relay"| Q[(Queue)]
  Q --> W[Workers]
  W -->|"results"| M
  M -->|"log"| R[(Standby)]
  X[Reports, search] --> R
```

_Figure: Everything that must agree about an order is still in one box. The
other three could burn down and no payment would be lost._

You can also cut along the customers, and give a restaurant chain that's too
busy an instance of its own. Logical replication can filter its rows by
`restaurant_id`, and exercise 9 starts on it.[^row-filter]

### 21:25, what a split takes away

The queue is what hurt tonight, so that's what they'll move. Chapter 7 has two
moments that rely on the jobs being next to the orders, and both are about to
break.

The first is on the way in. `Enqueue` runs in the transaction that records the
payment. With the jobs elsewhere, that's a write to two databases, and a crash
between them loses the courier. Postgres does have a two-phase commit, called
`PREPARE TRANSACTION`. Its manual advises against it unless you're writing a
transaction manager.[^prepare]

The answer is where chapter 8 began. Keep the table `jobs` on the main instance,
and keep writing to it in the same transaction. It's an outbox now. A _relay_
reads it, copies the rows to `jobs` on the queue instance, and only then deletes
them. This is the core of [`relay.go`](./code/ops/relay.go), shortened to its
three trips:

```go
r.From.Query(ctx, `SELECT id, ... FROM jobs WHERE kind = ANY ($1)`, r.Kinds)
r.To.CopyFrom(ctx, pgx.Identifier{"jobs"}, columns, pgx.CopyFromRows(jobs))
r.From.Exec(ctx, `DELETE FROM jobs WHERE id = ANY ($1)`, ids)
```

If it dies between the second and the third, the jobs are sent again. So a crash
can send a job twice, but it can't lose one. None of the producers notice any of
this. They still call `queue.Enqueue`.

The second moment is on the way out. The worker used to delete the job in the
transaction that wrote its result, and that made a second run harmless. Now the
job is on one server and the order on another. The result has to remember by
itself that it has happened, and [chapter 12](./durable-workflows.md) has a
table for that. Before it writes, the worker records the job's key in
`idempotency_keys`, in the same transaction:

```go
return nil, ops.Once(ctx, main, job, func(tx pgx.Tx) error {
	_, err := tx.Exec(ctx, assignCourier, p.OrderID)
	return err
})
```

The second run finds the key and does nothing. That works as long as the key is
there. Chapter 12 sweeps them after seven days, so don't revive jobs that are
older than that.

```mermaid
sequenceDiagram
  accTitle: A job crosses to the queue instance and its result comes back
  accDescr: The service commits a payment and a job on the main instance. The relay copies the job to the queue instance and deletes it on main. A worker claims it, writes the courier and the job's key on main in one transaction, and then deletes the job on the queue instance.
  participant S as Service
  participant M as Main
  participant R as Relay
  participant Q as Queue
  participant W as Worker
  S->>M: payment and job, one commit
  R->>M: read jobs
  R->>Q: copy jobs
  R->>M: delete them
  W->>Q: claim
  W->>M: courier and key, one commit
  W->>Q: delete job
```

_Figure: Each gap has a commit on either side, so a crash in a gap means that
something is done twice._

Look at the last gap. The worker has written the courier and the key on main,
and it dies before it can delete the job. The lease runs out, another worker
claims the job, finds the key, and only deletes. Now swap the last two arrows. A
crash in the same place would leave an order without a courier, and no job
anywhere that remembers it.

The key is a new column, and it's all that
[`ops/schema.sql`](./code/ops/schema.sql) adds:

```sql
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS key uuid NOT NULL DEFAULT uuidv7();
```

Kofi wants to know what's wrong with the `id` the table already has. "Ask me
again when we've done the backups," says Ines.

Not every job should go. Two kinds of ours need the main database next to them.
A `workflow` job ends in the transaction that closes its run. And the scheduler
of [chapter 11](./scheduler.md) looks into `jobs` to see whether last night's
`write_invoices` is still going. If the relay has taken it away, the scheduler
starts another. Both are rare and small, so they stay, with a worker of their
own.

And Leyla's voucher needs no relay at all. Nothing in the main database has to
commit with it. Next time it goes straight into the queue instance.

### 22:10, the backup nobody had restored

Kofi would like to do the move for real now, since it's late and quiet. Ines
says what she always says. "When did we last restore a backup?"

There is a backup. A script runs `pg_dump` at three every morning, and it has
had a green check mark for a year. If the disk died now, they'd get back the
platform as of three o'clock and lose Sunday. The manual itself says that
`pg_dump` is generally not the right choice for regular backups of production
databases.[^pgdump]

As for the check mark, GitLab had nightly dumps too. In January 2017 an engineer
wanted to empty the data directory of the secondary, and was signed in to the
primary. Then it turned out that the dumps had been failing. The program was
version 9.2 and the server was 9.6. The emails that reported the error had been
rejected.[^gitlab]

What you want is already half there. Chapter 5 showed that a server can start
from old files and read the log forward until it's up to date. After a crash,
the old files are a few minutes old. Nothing stops you from using files that are
a week old, as long as you've kept all the log since then.

So a proper backup has two parts. A _base backup_ is a copy of the data
directory, taken while the server runs. And whenever a piece of the log is full,
16 MB of it, an `archive_command` copies it somewhere safe. To restore, put the
copy in place and replay. You can stop the replay at any moment you like, and
that's _point-in-time recovery_.[^pitr]

```text
 Sunday, 03:00                               Monday, 09:00   09:10
  base backup                                       deploy     now
       │                                               │        │
───────┴───────────────────────────────────────────────┴────────┴──── time
       │                                              │
       └─ copy it, then replay the log file by file ──┘ and stop here
```

_Figure: The base backup says where to start, and the archived log can take you
to any moment after it._

[`compose.backup.yaml`](./code/ops/compose.backup.yaml) adds the settings:

```yaml
command:
  - postgres
  - -c
  - archive_mode=on
  - -c
  - archive_command=test ! -f /backup/wal/%f && cp %p /backup/wal/%f
  - -c
  - archive_timeout=60
```

A piece is only archived when it's full, and on a quiet night that can take
hours. `archive_timeout` closes it after a minute anyway, so you lose about a
minute at worst, as long as the archive keeps up. Each piece is still 16 MB on
disk, however little is in it.[^config-wal] That makes 23 GB a day, even for a
platform with one order a minute, so compress them.

Start over with a fresh seed, because the numbers below depend on it. Then bring
up the archive, make a place for the files, and take the first base backup. It
took a few seconds for our 1.1 GB:

```sh
docker compose exec db psql -U delivery -q -f /code/schema.sql -f /code/seed.sql
for part in indexes queue bus flow ops; do
  docker compose exec db psql -U delivery -q -f /code/$part/schema.sql
done

export COMPOSE_FILE=$COMPOSE_FILE:ops/compose.backup.yaml
docker compose up -d --wait
docker compose exec -u root db install -d -o postgres /backup /backup/wal
docker compose exec -u postgres db \
  pg_basebackup -U delivery -D /backup/base -c fast
```

Now they need a mistake. Kofi has a change for tomorrow morning that would do, a
small clean-up of orders that were placed and then forgotten. He notes the time
and runs it:

```sql
SELECT date_trunc('second', now());

UPDATE orders SET status = 'cancelled'
WHERE placed_at < now() - interval '2 hours';

SELECT status, count(*) FROM orders GROUP BY status ORDER BY 2 DESC;
```

```text
UPDATE 1000000
  status   |  count
-----------+---------
 cancelled | 1000000
```

There's a long pause on the line. The `WHERE` was meant to have a second
condition, `AND status = 'placed'`. A year of dinners has just been cancelled,
and the file was going to production at nine in the morning.

A standby wouldn't have helped, by the way. It would have cancelled them too,
within the second.

Meanwhile somebody orders:

```sql
INSERT INTO orders
  (user_id, restaurant_id, status, delivery_fee, total, placed_at)
VALUES (52011, 88, 'placed', 2.00, 61.00, now()) RETURNING id, user_id, total;
```

```text
   id    | user_id | total
---------+---------+-------
 1000001 |   52011 | 61.00
```

They close the current piece of log, so that it's archived, and start a second
server from the backup. `TARGET` is the time that Kofi noted, and our compose
file passes it on as the _recovery target_:

```sh
docker compose exec db psql -U delivery -c "SELECT pg_switch_wal()"
export TARGET='2026-12-28 17:54:51+00'
docker compose --profile restore up -d --wait restored
```

The new server lets you in after three or four seconds, and that's a trap. It's
readable and still replaying, so what you see isn't the target yet. Wait until
it says `paused`:

```sh
docker compose exec restored psql -U delivery \
  -c "SELECT pg_get_wal_replay_pause_state()"
```

Ours took twelve seconds, and its log says where it stopped:

```text
LOG:  recovery stopping before commit of transaction 23336,
      time 2026-12-28 17:54:59.780136+00
LOG:  pausing at the end of recovery
```

Up to now you can only read here, and reading is the point:[^config-wal]

```sh
docker compose exec restored psql -U delivery \
  -c "SELECT status, count(*) FROM orders GROUP BY status ORDER BY 2 DESC"
```

```text
  status   | count
-----------+--------
 delivered | 959573
 cancelled |  40255
 picked_up |     94
 preparing |     58
 placed    |     20
```

If you've stopped too early, set a later `TARGET` and run the same command. The
copy carries on from where it was. If you've stopped too late, there's no way
back, since a log can't be played in reverse. Remove the container and its
volume, and start from the base backup again:

```sh
docker compose --profile restore rm -sf restored
docker volume rm delivery_restored
```

You now have two ways to go on. You could make this copy the new main instance.
Then everything that customers did after the mistake is gone. Or you keep the
main instance and carry over what the mistake destroyed. If you can name the
damage, do that. Here it's one column:

```sh
docker compose exec db psql -U delivery -c "CREATE UNLOGGED TABLE
  before_deploy (id bigint PRIMARY KEY, status text NOT NULL)"

docker compose exec -T restored psql -U delivery -c "COPY (SELECT id, status
  FROM orders WHERE status <> 'cancelled') TO STDOUT" |
  docker compose exec -T db psql -U delivery -c "COPY before_deploy FROM STDIN"
```

```sql
UPDATE orders AS o SET status = b.status
FROM before_deploy AS b
WHERE b.id = o.id AND o.status = 'cancelled';
```

It gives 959,745 orders their status back, and the ones that came in meanwhile
are untouched. An order that a customer really did cancel in those ten minutes
is alive again too. The audit log of [chapter 18](./audit-and-change-capture.md)
knows which ones those are.

Sometimes the damage has no name, because the bad code ran for an hour and wrote
everywhere. Then you do go back. First stop everything that writes to the old
server, and then the server, or you'll have two. `pg_wal_replay_resume()` ends
the recovery. The copy starts a _timeline_ of its own, so that nobody can
confuse its log with the old server's.[^pitr]

```sh
docker compose stop db
docker compose exec restored psql -U delivery -c "SELECT pg_wal_replay_resume()"
```

Its counters have gone back as well, though. Bram orders something on the new
server, and gets this number:

```text
   id    | user_id | total
---------+---------+-------
 1000001 |   14571 | 34.50
```

Somebody else already has 1000001 on a receipt. So push the counters forward
before you let anyone in:

```sql
SELECT setval(pg_get_serial_sequence('orders', 'id'), max(id) + 1000000)
FROM orders;
```

That's also the answer Kofi was promised. `jobs.id` comes from such a counter,
and the queue instance hasn't gone back at all. It may still hold job 500 from
before the restore when the main instance hands out 500 again. Whichever runs
first writes its number into `idempotency_keys`, and the other one is taken for
a repeat and dropped. A uuid isn't handed out twice.

The new server isn't archiving, and it has no backup. Until it has both, you
can't go back to anything that happens from now on. So nobody goes to bed before
this has run:

```sh
docker compose exec restored psql -U delivery \
  -c "ALTER SYSTEM SET archive_mode = on" \
  -c "ALTER SYSTEM SET archive_command =
      'test ! -f /backup/wal/%f && cp %p /backup/wal/%f'"
docker compose --profile restore restart restored
docker compose exec restored \
  pg_basebackup -U delivery -D /backup/base-2 -c fast
```

Two warnings, for later. Use a real tool for this, such as pgBackRest, which
compresses, encrypts, checks, and sends the files to another
building.[^pgbackrest] The `cp` in our lab is the manual's example, and the
manual says so itself.[^pitr] If it stops halfway, on a full disk for instance,
it blocks the archive until you delete the half file. And the restored server
needs the same extensions installed as the old one. If you followed
[chapter 15](./geospatial.md), a plain `postgres:18` can start your backup, and
then fail at the first query that needs PostGIS.

Restore once a month, by script, on another machine. When Leyla asks how long
the platform can be gone, you'll have a number.

### 22:50, the server that came back

A backup brings the platform back in an hour, or however long yours takes. For
the night when the machine itself dies, you want something faster, and that's
the standby. Making it the new primary is a _failover_, and it takes one call:

```sql
SELECT pg_promote();
```

Postgres won't make that call. It has no part that notices a dead
primary.[^failover] And deciding is harder than it sounds, because from outside,
a dead primary looks exactly like one that you can't reach.

They throw the restored copy away and try it with the standby from chapter 5. To
play a network that stalls for a second, they stop the process that sends the
log. Then Bram orders, and the primary dies:

```sh
docker compose --profile restore rm -sf restored
export COMPOSE_FILE=compose.yaml:internals/compose.replica.yaml
docker compose up -d --wait
docker compose exec db bash -c 'kill -STOP $(psql -U delivery -Atc \
  "SELECT pid FROM pg_stat_replication")'
docker compose exec db psql -U delivery -c "INSERT INTO orders
  (user_id, restaurant_id, status, delivery_fee, total, placed_at)
  VALUES (14571, 1644, 'placed', 2.00, 34.50, now()) RETURNING id"
docker compose kill db
```

```text
   id
---------
 1000002
```

Promote the standby, and look for the order. Then let the next customer in:

```sh
docker compose exec standby psql -U delivery -c "SELECT pg_promote()" \
  -c "SELECT count(*) FROM orders WHERE user_id = 14571 AND total = 34.50
      AND placed_at > now() - interval '1 minute'"
docker compose exec standby psql -U delivery -c "INSERT INTO orders
  (user_id, restaurant_id, status, delivery_fee, total, placed_at)
  VALUES (52011, 88, 'placed', 2.00, 61.00, now()) RETURNING id"
```

```text
 count
-------
     0

   id
---------
 1000002
```

Bram had his confirmation, and the new primary has never heard of his order.
That's what an asynchronous standby means. The commit doesn't wait for it, so
whatever was still on the way is lost.

Then the old primary comes back. Somebody has restarted the machine, meaning
well. Ask both of them who's in charge:

```sh
docker compose start db
for server in db standby; do
  docker compose exec $server psql -U delivery -c "SELECT pg_is_in_recovery(),
    id, user_id, total FROM orders ORDER BY id DESC LIMIT 1"
done
```

```text
 pg_is_in_recovery |   id    | user_id | total
-------------------+---------+---------+-------
 f                 | 1000002 |   14571 | 34.50

 pg_is_in_recovery |   id    | user_id | total
-------------------+---------+---------+-------
 f                 | 1000002 |   52011 | 61.00
```

Neither is in recovery, so both take orders. They've even given out the same
number, to two people. This is a _split brain_, and it's worse than being down,
because there's no longer a single truth to go back to. You'd have to merge two
order books by hand. The old primary has to be shut out before the new one
opens, by cutting its power or its network if need be. The manual calls that
STONITH, which is short for "shoot the other node in the head".[^failover]

So don't write this script yourself. Use Patroni, or let your cloud provider do
it. Patroni keeps a lease in a separate store, much like the one in chapter 10.
A primary that can't renew it steps down, and a watchdog can reset the machine
if Patroni itself hangs.[^patroni]

The loser can come back as a standby. `pg_rewind` undoes what it wrote on its
own. It needs page checksums, or `wal_log_hints`.[^rewind] Clusters created with
Postgres 18 have checksums by default, and one that came through an upgrade
keeps what it had. So run `SHOW data_checksums` today and not that night. The
services needn't know about any of it. They talk to PgBouncer, where you change
`host=db` and call `RELOAD`. If you run two poolers, change both, because the
one you forget goes on writing to the old primary.

A promoted standby doesn't archive either, unless you've set it up that way.
Give it an archive and a base backup, as you did for the restored server.

You can refuse to lose that last second. With `synchronous_standby_names`, a
commit waits until the standby has it. If the only standby is gone, every commit
waits until it's back.[^sync] So you need two of them, and each order pays for
the trip over the network. We'd do it for the main instance if Nadia asked, and
never for the queue. What went missing can be found again, and there's a query
for it under [What can still go wrong](#what-can-still-go-wrong).

(Before you go on, run `docker compose rm -sf standby`, and call
`pg_drop_replication_slot('standby')`, or the primary keeps its log for nobody.)

| When this happens             | Standby                        | Nightly `pg_dump` | Base backup and log             |
| ----------------------------- | ------------------------------ | ----------------- | ------------------------------- |
| The machine dies              | back in a minute, with Patroni | back, minus a day | back in an hour, minus a minute |
| A bad deployment              | broken as well                 | back, minus a day | back to the second              |
| Somebody deletes the machines | gone with them                 | if it's elsewhere | if it's elsewhere               |
| One table, from last Tuesday  | no                             | yes, quite easily | yes, through a second server    |

Keep the first and the last. A dump is still nice to have on the side, because
any newer version of Postgres can read it.[^pgdump]

### 23:10, a new version every year

Postgres 19 has been out for ten days, and Ines would like it by Christmas. Kofi
asks how long the platform will stand still for that.

A minor release, such as 18.6 to 18.7, only fixes things. You stop the server,
replace the program, and start it again.[^upgrading] The project puts one out at
least every two months, and considers installing it less risky than staying on
the old one.[^versioning] Do these within a week or two, without a meeting.

A major release comes once a year and gets fixes for five.[^versioning] The
files on disk change their format, so you need a plan, and there are four:

| Way                                 | Standing still      | What to look out for                                            |
| ----------------------------------- | ------------------- | --------------------------------------------------------------- |
| `pg_dump` and restore               | hours, by size      | a new server, with new transaction numbers                      |
| `pg_upgrade --link`                 | minutes             | no way back once the new server has started                     |
| `pg_upgrade --swap`                 | minutes             | no way back once it moves files, even if the upgrade then fails |
| Logical replication to a new server | seconds[^upgrading] | sequences and `ALTER TABLE` aren't copied, new numbers as well  |

Take `pg_upgrade` for the main instance. Rehearse it on last night's backup,
which you now have, and take a fresh one right before the real thing. Rebuild
the standbys afterwards. It keeps most of the planner's statistics since 18, but
not all, and it forgets the counters that tell autovacuum when to
come.[^pgupgrade] Two commands bring them back:

```sh
docker compose exec db vacuumdb -U delivery --all \
  --analyze-in-stages --missing-stats-only
docker compose exec db vacuumdb -U delivery --all --analyze-only
```

"New transaction numbers" is the trap from chapter 8. On a fresh server the
counter starts low again, and the readers of `events` skip everything that's
new, without an error. `pg_upgrade` and a base backup bring the counter along,
and the other two ways don't.[^pgupgrade-c] Exercise 8 gets you into this and
out again.

The queue instance has the nicest upgrade of all. Start an empty one on the new
version, point the relay at it, and let the workers finish what's in the old
one. When it's empty, switch it off. Ines can have her Postgres 19 there on
Monday.

> [!NOTE]
> PG 19: logical replication can copy the values of sequences too, whenever you
> run `ALTER SUBSCRIPTION … REFRESH SEQUENCES`, if the publisher runs 19 as
> well. So it doesn't help an upgrade from 18. With `wal_level = replica`, it
> can be turned on without a restart.[^pg19]

### 23:20, what should wake you, and who can get in

Leyla would like a dashboard. Ines would like fewer messages at night, and asks
for one rule. If it wakes somebody, there must be something for them to do that
can't wait for the morning. Google's SRE book says the same, in more
words.[^sre-monitoring]

By that rule, little about the database itself is worth a call. Customers who
can't check out are. So is a queue whose oldest job is getting older. So is
anything that's harmless now and fatal by morning. An archive that has stopped
is one, because Postgres keeps every file it couldn't archive until the disk is
full. [`health.sql`](./code/ops/health.sql) asks for those and returns no rows
on a good day. This is our lab:

```text
  problem   |       detail
------------+---------------------
 no archive | archive_mode is off
```

Graphs can show the rest, and [Tips and tricks](#tips-and-tricks) says which.

While they're at it, Ines runs [`baseline.sql`](./code/ops/baseline.sql) too. It
asks who can get in:

```text
              finding               |    detail
------------------------------------+---------------
 superuser that can log in          | delivery
 no password asked from the network | line 119
 no password asked from the network | line 121
 no password asked from the network | line 125
 no password asked from the network | line 126
 connections without TLS allowed    | line 128: all
```

The first row is the bad one. Our services have signed in as `delivery` for
twenty chapters, and `delivery` is a superuser. A superuser may ask `COPY` to
run a program on the server:[^copy]

```sql
CREATE TEMP TABLE out (line text);
COPY out FROM PROGRAM 'id';
SELECT * FROM out;
```

```text
uid=999(postgres) gid=999(postgres) groups=999(postgres),101(ssl-cert)
```

So one query that somebody forgot to parameterize is a shell on the machine that
holds the payments. Before a real customer comes near it, do these, in this
order:

1. Give each service its own role, with `GRANT` on the tables it uses and
   nothing else. Migrations get another one, which owns the tables. PgBouncer
   has to know the new roles too, through `userlist.txt` or `auth_query`.
2. Set a `CONNECTION LIMIT` and a `statement_timeout` on each role, so that a
   mistake in one service stays there.
3. Listen on a private network only, and encrypt. Clients should connect with
   `sslmode=verify-full`, because the default, `prefer`, falls back to no
   encryption without telling you.[^libpq-ssl] `ssl = on` alone doesn't refuse
   anybody. That takes `hostssl` in `pg_hba.conf`. With a pooler there are two
   connections to encrypt. In its file, set `client_tls_sslmode = require` with
   a certificate, and `server_tls_sslmode = verify-full`.[^bouncer-config]
4. Store passwords with SCRAM, since MD5 is deprecated in Postgres 18.[^md5]
5. Give people and dashboards `pg_monitor` or `pg_read_all_data`, for a while.
6. Keep the backups where the database's own credentials can't delete them.

And patch what stands in front. PgBouncer 1.26.2, from December 2026, closes a
hole through which a client in transaction mode could run SQL as another user,
and several more.[^bouncer-log] Don't run anything older. The lab still installs
1.26.1, which is why it only listens on your own machine.

### 23:40, how far away is the end?

Leyla can't sleep either. She writes to ask how long until they have to split
the orders themselves. The onion never became dinner, so Ines has a pizza
receipt at hand, and its back is the right size for this.

_Writes._ The platform has a million orders a year, or about 2,700 a day. The
busiest minute in our data had 25. On her laptop, limited to one core, Postgres
took between 2,400 and 3,400 checkouts a second with four clients. Let a real
order cost twenty times as much as that small test, and there's still room for a
few hundred such minutes at once.

_Log._ The first change to a page after a checkpoint writes the whole page into
the log (chapter 5). At two orders a minute, almost every order pays for that,
and one cost us about 100 kB. That's 270 MB a day. The archive's 23 GB are
mostly zeros. `gzip` made 16 kB out of a file that had been closed early.

_Storage._ An order with its lines and its payment takes 560 bytes, indexes
included. That's about 0.6 GB a year. The courier trail grows much faster, but
you can drop its old partitions ([chapter 16](./time-series.md)).

_Memory._ A quarter of the machine for `shared_buffers` is a sensible
start.[^config-resource] `work_mem` is the one to fear, because every sort in
every connection may take that much, and a hash may take twice
that.[^config-resource] With 17 busy connections, two sorts each, and 64 MB,
that's about 2 GB. With 240 connections it would be 30 GB. The pool has just
paid for itself.

So why did a platform with that much air run out of it on Sunday? Because what
ran out isn't on the receipt. A hundred thousand messages, claimed and deleted,
are 200,000 commits, and the orders make 2,700 a day. That's ten weeks' worth of
commits in one evening, and the disk took them without a word. The chairs ran
out, and their number is a line in a configuration file.

You'll outgrow a single writer some day, if you're lucky. You'll get into
trouble long before that, over a batch that somebody started at dinner time. The
next campaign goes to Ines first, and she'll need another receipt.

## Worked example

Production gets its new queue on Tuesday morning, when hardly anyone is hungry.
This is the rehearsal from Sunday night, and you can follow it. Bram's order
999963 still has no courier, so he's the test passenger.

Start the two instances. The queue instance is empty, so give it the two tables,
with the definitions from the main one. (`queue/schema.sql` won't load there,
because it also builds an index on `orders`.)

```sh
export COMPOSE_FILE=compose.yaml:ops/compose.queue.yaml
docker compose up -d --wait
docker compose exec queue psql -U delivery -c "CREATE SCHEMA delivery"
docker compose exec -T db pg_dump -U delivery --schema-only \
  -t delivery.jobs -t delivery.jobs_dead delivery |
  docker compose exec -T queue psql -U delivery -q -v ON_ERROR_STOP=1
```

### Break it by hand first

Queue a courier for Bram on the main instance. Then play a relay that dies at
the worst moment, which is after the copy and before the delete:

```sh
docker compose exec db psql -U delivery -c "INSERT INTO jobs (kind, payload)
  VALUES ('assign_courier', '{\"order_id\": 999963}')"

docker compose exec -T db psql -U delivery -c "COPY (SELECT kind,
  payload || jsonb_build_object('key', key) FROM jobs
  WHERE kind = 'assign_courier') TO STDOUT" |
  docker compose exec -T queue psql -U delivery \
    -c "COPY jobs (kind, payload) FROM STDIN"
```

The job is now in both places. Start the real relay, and like any relay after a
crash, it begins again:

```sh
export QUEUE_DATABASE_URL=postgres://delivery:delivery@localhost:5433/delivery
timeout 5 go run ./cmd/relay-jobs -kinds assign_courier
docker compose exec queue psql -U delivery -c "SELECT id, payload FROM jobs"
```

```text
INFO moved jobs=1
 id |                               payload
----+---------------------------------------------------------------------
  1 | {"key": "01a2bdd3-947a-731c-97a6-3dd7784632f9", "order_id": 999963}
  2 | {"key": "01a2bdd3-947a-731c-97a6-3dd7784632f9", "order_id": 999963}
```

One order, two jobs, one key. The worker is [chapter 7](./message-queue.md)'s,
with the handler that you saw at 21:25:

```sh
timeout 5 go run ./cmd/remote-couriers
```

```text
INFO already done job=1
INFO done job=2 kind=assign_courier attempt=1
INFO done job=1 kind=assign_courier attempt=1
```

Bram has one courier. The other run found the key and wrote nothing.

### Then let a script be cruel

[`kill-test.sh`](./code/ops/kill-test.sh) queues a courier for every recent
order that isn't cancelled. Meanwhile it kills the relay ten times and the
worker ten times, with `kill -9`. Then it counts:

```sh
bash ops/kill-test.sh
```

```text
jobs queued:            1909
results written:        1909
repeats stopped:        9
orders without courier: 0
```

We've run it many times. There were usually between 5 and 15 repeats. Once, on a
busy machine, there were 207, because a relay that dies between the copy and the
delete repeats its whole batch. The last line was always zero.

### What it buys

The push workers can now crowd only each other. The main instance also has less
to do. [`cost-per-job.sh`](./code/ops/cost-per-job.sh) sends 2,000 jobs through
each arrangement and counts:

| For each push job, the main instance | writes to the log | and waits for the disk |
| ------------------------------------ | ----------------- | ---------------------- |
| With the queue inside                | about 860 bytes   | three times            |
| With a relay                         | about 460 bytes   | once                   |
| Campaign sent to the queue directly  | nothing           | never                  |

(A checkpoint in the middle makes the bytes jump, but not the flushes.) For a
hundred thousand vouchers, take the last row.

### Tuesday, 10:00

1. Add the column `key` on the main instance. This rewrites `jobs` and locks out
   every checkout while it does, so wait until the table is short. Set a
   `lock_timeout` first, and it gives up before a line forms.
2. Create the queue instance, its tables, its backup, and its alerts.
3. Start the remote workers. They find nothing to do.
4. Stop the old worker for this kind of job, and let it finish what it holds.
   The relay also takes jobs that are under a lease, so the two mustn't overlap.
5. Start the relay. Watch the oldest job on both sides for an hour.
6. Move the next kind a week later.

If anything looks odd, there's a way back, and it has an order. Stop the relay,
and let the remote workers empty the queue instance. A relay that died may have
left jobs on both sides, and the old worker knows nothing about keys. So remove
what has already been done, and only then start it again:

```sql
DELETE FROM jobs USING idempotency_keys AS k
WHERE k.key = 'job ' || jobs.key;
```

It took eleven minutes, and nobody outside the team noticed. Leyla did ask
whether anything had been done yet.

## Trade-offs and failure modes

Count what the evening has added. One more instance wants its own backup, its
own yearly upgrade, and a standby if its jobs matter to you. There's also a
relay to deploy, and a pooler that every request goes through. None of that
existed at half past six, and all of it can break. If it keeps the next bad idea
away from checkout, it's worth it. If it's there to make the diagram look
grown-up, it isn't.

### What can still go wrong

If the queue instance is down, orders keep coming. Their jobs wait in `jobs` on
the main instance, and the relay complains in its log. Nobody gets a courier,
and the queue itself looks wonderfully empty. So measure the age of the oldest
job on both instances. That catches a dead relay too.

If the pooler is down, everything is, because every service goes through it. Run
two of them, or one on each application server.

The nastiest one didn't exist before the split. The main instance fails over and
loses a second, and in that second a worker had assigned a courier:

```mermaid
sequenceDiagram
  accTitle: A failover on main that loses a finished job
  accDescr: A worker commits the courier and the job's key on the main instance. The log with that commit never reaches the standby. The worker deletes the job on the queue instance. Main dies and the standby takes over without the courier, without the key, and without a job.
  participant W as Worker
  participant M as Main
  participant S as Standby
  participant Q as Queue
  W->>M: courier and key, one commit
  M--xS: log, never arrives
  W->>Q: delete job
  Note over M: dies
  Note over S: promoted, no courier, no key
  Note over Q: no job
```

_Figure: The worker took both steps in the right sequence, and the order still
has no courier._

The result is gone from `orders`, and so is the key. The job is gone too,
because the queue instance deleted it and never had a problem. A retry would
write the courier again, but there's nothing left to retry. It works in the
other direction too. A queue instance that fails over forgets jobs that the
relay has already deleted on the main one.

Luckily the orders are the truth, and the queue is only a to-do list that you
can write again. The query that does it is called a _reconciliation_:

```sql
INSERT INTO jobs (kind, payload)
SELECT 'assign_courier', jsonb_build_object('order_id', id)
FROM orders
WHERE status IN ('placed', 'preparing') AND courier_id IS NULL
  AND placed_at < now() - interval '5 minutes'
  AND NOT EXISTS (SELECT FROM jobs AS j WHERE j.kind = 'assign_courier'
                  AND j.payload->>'order_id' = orders.id::text);
```

Let the scheduler run it every five minutes, but not while the queue instance is
behind. It can't see the jobs over there, and would add another round of them
each time. A few too many do no harm, since the second one finds a courier on
the order and does nothing. Write one of these for every kind of job that you
move, before you move it. If you can't, because the main database doesn't show
whether the work was done, then that kind isn't ready to leave.

> [!IMPORTANT]
> Nothing in this split depends on Postgres. An outbox on the way in, a key on
> the way out, and a query that compares the two will join any two databases.

## Tips and tricks

[`health.sql`](./code/ops/health.sql) covers the connections, the archive, the
standby, the slots, the transaction numbers, and forgotten transactions. Look at
the rest yourself. The limits are where we'd start:

| Watch                         | Where                                        | Look at it when         | Wake somebody when          |
| ----------------------------- | -------------------------------------------- | ----------------------- | --------------------------- |
| Checkout                      | the application, as customers see it         | the p95 doubles         | orders fail, or stop coming |
| Oldest due job, on both sides | `jobs`, chapter 7's query                    | older than a minute     | older than five             |
| Disk                          | the operating system, and `pg_wal` by itself | full within a week      | full before morning         |
| Standby                       | `pg_stat_replication`                        | seconds behind          | not connected               |
| Connections                   | `pg_stat_activity`, `SHOW POOLS`             | `cl_waiting` isn't zero | 80% of `max_connections`    |
| The last restore              | your calendar                                | a month ago             | never, but be ashamed       |

A few habits that cost nothing:

- Let the deployment call `SELECT pg_create_restore_point('deploy-481')` before
  every migration. Then you can restore to that name.
- Set `application_name` in every connection string.
- Keep `postgresql.conf` and `pg_hba.conf` in version control. The archive
  doesn't contain changes to them.[^pitr]
- Fail over on purpose, twice a year, on a weekday morning.

## Cheat sheet

| What they share | Where to look                                 | Suspicious when                          | Try this first                     | Split when                        |
| --------------- | --------------------------------------------- | ---------------------------------------- | ---------------------------------- | --------------------------------- |
| Connections     | `pg_stat_activity`, by `usename`              | half of them belong to workers           | a limit for the role, a pooler     | mistakes must stay apart          |
| The log         | `pg_stat_io`, `WalSync` in `pg_stat_activity` | most flushes aren't for customers        | many jobs in one commit            | checkout still waits for it       |
| Memory          | `pg_buffercache`                              | one workload pushes the orders out       | fix its largest query              | the orders no longer fit          |
| Vacuum          | `horizon.sql` from chapter 5                  | a report or a slow job holds the horizon | a timeout, or a standby            | one table's needs hurt the others |
| Settings        | your own configuration                        | two workloads need opposite values       | settings for the role or the table | it needs one for the whole server |

| PgBouncer mode | A server connection is yours | Use it for                              |
| -------------- | ---------------------------- | --------------------------------------- |
| `session`      | until you disconnect         | `LISTEN`, migrations, `pg_dump`         |
| `transaction`  | from `BEGIN` to `COMMIT`     | all services                            |
| `statement`    | for one statement            | nothing in this book, it has no `BEGIN` |

- Pool: twice the cores, plus the disks, for the whole instance. `pool_size` is
  for each user, and `max_db_connections` holds the users together.
- Way in: write to `jobs` on main, copy, then delete. Way out: result and key in
  one commit on main, then delete the job. Behind both, a query that finds
  what's missing.
- Backup: `pg_basebackup` once a week, `archive_command` all the time,
  `archive_timeout = 60`, a restore every month.
- Restore: `recovery.signal`, `restore_command`, `recovery_target_time`, look,
  stop the old server, `pg_wal_replay_resume()`, push the counters forward, turn
  on the archive, take a base backup.
- Failover: fence the old primary, `pg_promote()`, repoint every pooler,
  reconcile, archive, base backup.

## Self-check

Answers are in [appendix A](./solutions.md).

1. The relay copies a batch first and deletes it second. What goes wrong if you
   swap the two, and what goes wrong now?
2. The standby was less than a second behind when the bad deploy ran. Why didn't
   it help?
3. Kofi sets `pool_size` to 97, because that's how many connections the server
   has. Rush hour comes. What happens to checkout, and why?
4. Why does a job carry a uuid between the instances, when it has a perfectly
   good `id`?
5. The archive command has failed since noon, and everything still works. What's
   filling up, and what do you lose if the disk dies at six?
6. A colleague restores the main instance to 21:00 and sets the queue instance
   back to 21:00 as well, so that they match. Is anything lost if both clocks
   are perfect? And if the queue's clock runs five seconds ahead?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** How much log does your database write in a day? Take
   `pg_current_wal_lsn()` before and after `rush-hour.sh`, which takes about ten
   seconds. Work out the archive for two weeks at that rate, and say why the
   real one will be smaller.
2. **Easy.** Twelve API servers have a pool of 25 each, and four workers
   have 10. The main instance has 16 cores, fast disks, and
   `max_connections = 200`. Set up the pools on paper, and keep a connection for
   yourself on a night when all the others are taken.
3. **Medium.** Repair this one. Nadia's report fails about once a week with
   "canceling statement due to statement timeout". She has never set a timeout.
   The API sends `SET statement_timeout = '2s'` after it connects, and both go
   through port 6432. Reproduce it with two `psql` sessions. Then fix it for
   good.
4. **Medium.** Repair this one, too. Kofi compresses the archive with
   `gzip < %p > /backup/wal/%f.gz; echo "archived %f"`. The log is full of
   friendly messages, and `failed_count` is 0. Fill the disk, or take away the
   directory, and see what Postgres believes. Fix the command, and then write a
   check that would have caught it.
5. **Medium.** Make the failover lossless. Name the standby in
   `synchronous_standby_names`, pause its container, and place an order. What
   does the customer see? What does everyone else see? Say how many standbys
   you'd want before turning this on.
6. **Medium.** Kofi adds `write_invoices` to the relay's `-kinds`. Use the
   scheduler from [chapter 11](./scheduler.md) to show what breaks, and give two
   ways out.
7. **Hard.** Nobody knows when the bad `UPDATE` ran, only that it was tonight.
   Find its commit in the archive with `pg_waldump`, to the microsecond. Then
   restore to the state right before it, by transaction number and not by time.
8. **Hard.** Move `events` and `consumer_offsets` to the queue instance with
   `pg_dump`, while a consumer is fully caught up. Publish an event there and
   show that the consumer never sees it. Then repair it.
9. **Hard.** Copper Chain, 40 restaurants, wants its own instance. Write the
   publication with a row filter on `restaurant_id` for `orders` and
   `menu_items`, and then change an order. Postgres will object. Fix that, and
   say what you'd do with `order_items` and `payments`, which have no
   `restaurant_id`.

## Mini-project

At 21:14 deployment 482 goes out. It changes all prices to cents, because the
new till wants whole numbers. The other half of the change, the code that
divides by a hundred, is in deployment 483, and that one fails its tests:

```sql
UPDATE menu_items SET price = price * 100;
```

By the time somebody complains about a cheese pide for 1,100.00, orders have
come in for ten minutes. Dividing by a hundred would repair the menu. It
wouldn't repair the payments, the events, and the payouts that were made from
it. So this time you do go back, to one minute before the deployment.

Start both instances, the archive, the relay, and the courier worker. Take a
base backup. Place some orders before the deploy and a hundred after it, each
with its job. Then:

- Stop what writes, in an order you can defend.
- Save what the last ten minutes contain, because Ruben has to call those
  people.
- Restore the main instance to one minute before the deployment, look at it
  while it's paused, and only then let it go live, with an archive of its own.
- Point the relay and the worker at it. Leave the queue instance as it is, and
  find out what each of the two knows that the other has forgotten.
- Write down how long each step took. The sum is what you can promise Leyla.

It's done when these three return 0 on the restored instance, a minute after you
start the worker. `target` is the time you restored to, and `old_max` is the
highest order on the server you gave up:

```sql
SELECT count(*) FROM menu_items WHERE price > 1000;

SELECT count(*) FROM orders
WHERE placed_at > :'target' AND id <= :old_max;

SELECT count(*) FROM orders
WHERE status IN ('placed', 'preparing') AND courier_id IS NULL;
```

The last one includes orders whose courier was assigned in the lost ten minutes.
Then place a new order. It gets a courier too, and a number that nobody has seen
before. Ruben's list has every order that the restore dropped.

If you want more, do it again without the archive's last file. How much is lost?

## Sources

[^create-role]:
    PostgreSQL Global Development Group,
    [_CREATE ROLE_](https://www.postgresql.org/docs/18/sql-createrole.html),
    PostgreSQL 18 Documentation, 2025.

[^pgss]:
    PostgreSQL Global Development Group,
    [_pg_stat_statements_](https://www.postgresql.org/docs/18/pgstatstatements.html),
    PostgreSQL 18 Documentation, 2025.

[^row-filter]:
    PostgreSQL Global Development Group,
    [_Row Filters_](https://www.postgresql.org/docs/18/logical-replication-row-filter.html),
    PostgreSQL 18 Documentation, 2025.

[^prepare]:
    PostgreSQL Global Development Group,
    [_PREPARE TRANSACTION_](https://www.postgresql.org/docs/18/sql-prepare-transaction.html),
    PostgreSQL 18 Documentation, 2025.

[^conn]:
    PostgreSQL Global Development Group,
    [_Connections and Authentication_](https://www.postgresql.org/docs/18/runtime-config-connection.html),
    PostgreSQL 18 Documentation, 2025.

[^wiki-pool]:
    PostgreSQL wiki,
    [_Number Of Database Connections_](https://wiki.postgresql.org/wiki/Number_Of_Database_Connections),
    read in December 2026.

[^bouncer-features]:
    PgBouncer, [_Features_](https://www.pgbouncer.org/features.html), section
    "SQL feature map for pooling modes", PgBouncer documentation, 2026.

[^bouncer-config]:
    PgBouncer, [_Configuration_](https://www.pgbouncer.org/config.html),
    PgBouncer documentation, 2026.

[^bouncer-log]:
    PgBouncer, [_Changelog_](https://www.pgbouncer.org/changelog.html), versions
    1.21.0, 1.24.0, 1.26.0, and 1.26.2.

[^pgx-bouncer]:
    Jack Christensen,
    [_pgx package documentation_](https://pkg.go.dev/github.com/jackc/pgx/v5#hdr-PgBouncer),
    section "PgBouncer", version 5.14.1, 2026.

[^pgdump]:
    PostgreSQL Global Development Group,
    [_pg_dump_](https://www.postgresql.org/docs/18/app-pgdump.html), PostgreSQL
    18 Documentation, 2025.

[^gitlab]:
    GitLab,
    [_Postmortem of database outage of January 31_](https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/), 2017.

[^pitr]:
    PostgreSQL Global Development Group,
    [_Continuous Archiving and Point-in-Time Recovery_](https://www.postgresql.org/docs/18/continuous-archiving.html),
    PostgreSQL 18 Documentation, 2025.

[^config-wal]:
    PostgreSQL Global Development Group,
    [_Write Ahead Log_](https://www.postgresql.org/docs/18/runtime-config-wal.html),
    PostgreSQL 18 Documentation, sections "Archiving" and "Recovery
    Target", 2025.

[^pgbackrest]:
    pgBackRest,
    [_Reliable PostgreSQL Backup & Restore_](https://pgbackrest.org/), version
    2.60.2, 2026.

[^failover]:
    PostgreSQL Global Development Group,
    [_Failover_](https://www.postgresql.org/docs/18/warm-standby-failover.html),
    PostgreSQL 18 Documentation, 2025.

[^rewind]:
    PostgreSQL Global Development Group,
    [_pg_rewind_](https://www.postgresql.org/docs/18/app-pgrewind.html),
    PostgreSQL 18 Documentation, 2025.

[^sync]:
    PostgreSQL Global Development Group,
    [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html#SYNCHRONOUS-REPLICATION),
    PostgreSQL 18 Documentation, 2025.

[^patroni]:
    Patroni contributors,
    [_Replication modes_](https://patroni.github.io/latest/replication_modes.html)
    and [_Watchdog support_](https://patroni.github.io/latest/watchdog.html),
    Patroni documentation, 2026.

[^upgrading]:
    PostgreSQL Global Development Group,
    [_Upgrading a PostgreSQL Cluster_](https://www.postgresql.org/docs/18/upgrading.html),
    PostgreSQL 18 Documentation, 2025.

[^versioning]:
    PostgreSQL Global Development Group,
    [_Versioning Policy_](https://www.postgresql.org/support/versioning/), 2026.

[^pgupgrade]:
    PostgreSQL Global Development Group,
    [_pg_upgrade_](https://www.postgresql.org/docs/18/pgupgrade.html),
    PostgreSQL 18 Documentation, 2025.

[^pgupgrade-c]:
    PostgreSQL Global Development Group,
    [`pg_upgrade.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/bin/pg_upgrade/pg_upgrade.c),
    PostgreSQL 18 source code, function `copy_xact_xlog_xid`.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^sre-monitoring]:
    Rob Ewaschuk,
    [_Monitoring Distributed Systems_](https://sre.google/sre-book/monitoring-distributed-systems/),
    in _Site Reliability Engineering_, O'Reilly, 2016.

[^copy]:
    PostgreSQL Global Development Group,
    [_COPY_](https://www.postgresql.org/docs/18/sql-copy.html), PostgreSQL 18
    Documentation, 2025.

[^libpq-ssl]:
    PostgreSQL Global Development Group,
    [_SSL Support_](https://www.postgresql.org/docs/18/libpq-ssl.html),
    PostgreSQL 18 Documentation, 2025.

[^md5]:
    PostgreSQL Global Development Group,
    [_Password Authentication_](https://www.postgresql.org/docs/18/auth-password.html),
    PostgreSQL 18 Documentation, 2025.

[^config-resource]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- GitLab's
  [postmortem](https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/)
  of their lost database, cited above. An evening on which one safety net after
  another turns out not to be there. Read it before you write your own backup
  plan.
- Raymond Blum and Rhandeev Singh,
  [_Data Integrity: What You Read Is What You Wrote_](https://sre.google/sre-book/data-integrity/),
  in _Site Reliability Engineering_, O'Reilly, 2016. Why nobody wants backups
  and everybody wants restores.
- Brett Wooldridge,
  [_About Pool Sizing_](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing).
  A short, stubborn page on why a larger pool is slower.
- The handbook's entry on
  [replication](../../system-design/core-concepts/replication.md), for what
  happens to a failover in any database.
- Egor Rogov,
  [_PostgreSQL 14 Internals_](https://postgrespro.com/community/books/internals),
  free as a PDF. Its chapters on the log and on recovery go one level deeper
  than ours.
