---
title: Message queue
summary:
  How to run background jobs from a Postgres table that survives crashed
  workers, retries, and duplicates, and when a real broker earns its place.
type: role
status: reviewed
tags: [postgresql, queues, concurrency]
last-verified: 2026-12-30
chapter: 7
terms:
  SKIP LOCKED: "#how-it-works"
  lease: "#a-lock-that-expires"
  visibility timeout: "#a-lock-that-expires"
  heartbeat: "#2-leases-retries-and-a-go-worker"
  dead letter: "#2-leases-retries-and-a-go-worker"
  idempotent consumer: "#a-job-can-run-twice"
  pgmq: "#3-pgmq-or-river"
  River: "#3-pgmq-or-river"
---

# Message queue

## TL;DR

- A job is a row. Insert it in the transaction that creates the reason for it,
  and the two can never disagree.
- Workers take jobs with `FOR UPDATE SKIP LOCKED`, so many of them can share one
  table without waiting for each other.
- Don't hold a transaction open while the work runs. Take a lease that expires,
  and a crashed worker's job comes back without anyone's help.
- Every job can run twice. Let the job's result and its removal commit together,
  and the second run has no effect on your data.
- One forgotten open transaction can hurt a busy queue more than its own load
  does. Watch the oldest job and the oldest transaction.

## The problem

Bram has paid, and the restaurant is making his cheese pide. Someone has to
bring it to him.

Finding a courier takes a moment, so the order service does not make Bram wait
for it. It publishes a message to RabbitMQ and returns. A worker reads the
message, picks a courier, and updates the order. On a good evening this works.

At 18:54 on this evening, the worker is killed in the middle of a deployment. It
had taken the message off the queue and not yet written a courier to the order.
Nothing looks broken. The order says `preparing`, the queue is empty, and the
pide is getting cold on a counter. Eleven minutes later Bram calls support, and
that call is the first anyone hears of it.

A broker can prevent this, if the worker acknowledges a message only once the
work is done. But then there are two more gaps to think about. The one in
[chapter 0](./premise-and-setup.md#one-order-seven-systems) is between saving
the order and publishing the message. And there is a new one between writing the
courier and acknowledging the message. Both exist because the job is in one
system and the data is in another.

```mermaid
flowchart LR
  accTitle: Courier assignment before and after this chapter
  accDescr: Before, the order service writes to Postgres and to RabbitMQ, and a worker reads RabbitMQ and writes Postgres. After, the service and the worker both use only Postgres.
  subgraph Before
    A1[Order service] --> P1[(Postgres)]
    A1 --> Q1[RabbitMQ]
    Q1 --> W1[Worker]
    W1 --> P1
  end
  subgraph After
    A2[Order service] --> P2[(Orders and jobs)]
    P2 --> W2[Worker]
    W2 --> P2
  end
```

_Figure: With the jobs beside the orders, each arrow into Postgres can be one
transaction._

## Requirements

- A job exists if, and only if, the order was paid. No job is lost, and none is
  made for an order that rolled back.
- A job whose worker dies is picked up by another one, without a human.
- Several workers run at once, and none of them waits for another.
- A failing job is tried again, later each time. After the last attempt it is
  kept somewhere a person can look at it.
- Urgent jobs go first.

We don't ask for strict order. Two couriers can be assigned in either sequence.
We also don't ask for exactly one run per job, because no queue can promise
that. We'll get to why.

## How it works

Start with the obvious table, and the obvious way to take a job from it:

```sql
CREATE TABLE jobs (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload jsonb NOT NULL
);

BEGIN;
SELECT id, payload FROM jobs ORDER BY id LIMIT 1 FOR UPDATE;
-- do the work
DELETE FROM jobs WHERE id = 1;
COMMIT;
```

`FOR UPDATE` locks the row, so no second worker can take the same job. If the
worker dies, its connection breaks, Postgres rolls back, and the job is free
again. With one worker, you could stop reading here.

Add a second worker and it gets stuck. It asks for the first row by `id`, finds
it locked, and waits, although ten thousand free jobs are right behind it. Your
two workers do the work of one.

The fix is two words at the end of the query:

```sql
SELECT id, payload FROM jobs ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
```

A locked row is now treated as if it weren't there. The manual warns that this
gives you an inconsistent view of the data, and in the same sentence names the
case it is good for: several consumers on a table that is used like a
queue.[^skip-locked]

```mermaid
sequenceDiagram
  accTitle: Two workers and SKIP LOCKED
  accDescr: Worker A locks job 1. Worker B asks for a job, skips the locked row, and gets job 2 at once.
  participant A as Worker A
  participant J as jobs
  participant B as Worker B
  A->>J: next job, skip locked
  J-->>A: job 1 (now locked)
  B->>J: next job, skip locked
  J-->>B: job 2, without waiting
  A->>J: delete job 1, commit
  B->>J: delete job 2, commit
```

_Figure: Worker B never learns that job 1 exists, so it has nothing to wait
for._

### A lock that expires

There is still a problem in that first version, and it hides behind the comment
`-- do the work`. The transaction stays open for as long as the work takes. If
the work is a call to a slow payment provider, that may be thirty seconds.

An open transaction holds a connection, and you don't have many of those. It
also holds back vacuum. Postgres can't remove a dead row version while some
transaction might still need to see it.[^vacuum] A queue makes dead rows faster
than almost any other table you own, so it is the worst place to be careless
about this. We'll measure how bad it gets under [Failure modes](#failure-modes).

So the worker should lock the job, write down that it has it, and commit right
away. That note is a _lease_: the job is yours until a certain time, and if you
haven't finished by then, someone else may have it. Amazon SQS calls the same
idea a visibility timeout.[^sqs]

You might expect a lease to need new columns, perhaps `locked_by` and
`locked_until`. It needs none. Every queue wants a `run_at` column anyway, for
jobs that should wait until later. To claim a job, push its `run_at` thirty
seconds into the future. While you work, no one sees it. If you finish, you
delete it. If you die, its time comes round again, and it's simply a job that is
due.

```mermaid
stateDiagram-v2
  accTitle: The life of a job
  accDescr: A job is due, then leased. A leased job is deleted when done, becomes due again when its lease ends or an attempt fails, and moves to jobs_dead when its attempts are used up.
  [*] --> Due: enqueue
  Due --> Leased: claim
  Leased --> Due: lease ends, or a retry
  Leased --> Done: complete
  Leased --> Dead: attempts used up
  Done --> [*]
```

_Figure: A crash takes the same path as a slow job. The lease ends, and the job
is due again._

### A job can run twice

Say a worker leases a job for thirty seconds, and then its machine freezes for
forty. The lease ends, and another worker takes the job and finishes it. Then
the first machine wakes up and carries on from where it was. It has no idea that
any time has passed. The job has now run twice.

No setting prevents this. A longer lease makes it rarer, and also makes you wait
longer after a real crash. Every queue that survives crashed workers has this
property, and it's called
[_at-least-once delivery_](../../system-design/core-concepts/message-queues.md).
When a product promises "exactly once", look for the condition in the small
print. The pgmq project, for example, promises it "within a visibility
timeout",[^pgmq] which is the same thing we have here.

What you can have is a second run that changes nothing. A worker like that is an
_idempotent consumer_, and there are two ways to build one. Which one you need
depends on where the effect of the job lands:

- **In this database.** Delete the job in the transaction that writes its
  result. If the job is already gone, roll back.
- **Anywhere else**, such as an email or a card refund. Give the other side a
  key that identifies the job, and let it recognize the repeat.
  [Chapter 12](./durable-workflows.md) is about that.

## Three solutions

### 1. One table, one query

This is the smallest queue that is safe to use. It fits work that is short and
stays inside the database, and it does the work in the same transaction that
takes the job. The transaction is as long as one statement, so the trouble with
long transactions doesn't arise.

Suppose that restaurants show their average rating, that it's kept in a table
called `restaurant_ratings`, and that each new review queues a job to refresh
it. The table `jobs` needs one more column for this, a `kind` that says what
sort of job a row is. This is the whole worker:

```sql
WITH job AS (
  DELETE FROM jobs
  WHERE id = (
    SELECT id FROM jobs
    WHERE kind = 'refresh_rating'
    ORDER BY id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING payload
)
INSERT INTO restaurant_ratings (restaurant_id, rating)
SELECT o.restaurant_id, avg(r.rating)
FROM job
JOIN orders AS o ON o.restaurant_id = (job.payload ->> 'restaurant_id')::bigint
JOIN reviews AS r ON r.order_id = o.id
GROUP BY o.restaurant_id
ON CONFLICT (restaurant_id) DO UPDATE SET rating = EXCLUDED.rating;
```

Taking the job, doing it, and removing it are one statement. If anything fails,
all of it is undone and the job is still there.

Let only one worker run it, though. Two could refresh the same restaurant at the
same time, and the slower one would overwrite a newer rating with an older one.
A restaurant has two reviews with a 4, and worker A works out 4.0. Then a review
with a 1 comes in, and worker B works out 3.0 and saves it first. Now A saves
its 4.0, and no job is left to correct it.

It breaks in two situations. Call an external service from it, and you are back
to the long transaction. Give it a job that always fails, and that job stays at
the head of the line and is tried forever, by everyone. Nothing counts the
attempts, because the rollback undoes the counting too.

### 2. Leases, retries, and a Go worker

This is the version to run in production. The table gets the columns that the
requirements ask for:

```sql
CREATE TABLE jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  priority     smallint NOT NULL DEFAULT 0,
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 10,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX jobs_next_idx ON jobs (priority DESC, run_at);
```

There is no `status` column. A job that is due has a `run_at` in the past, a
leased one has it in the future, and a finished one is gone. With only one
column, nothing can disagree. Load the table with
[`queue/schema.sql`](./code/queue/schema.sql).

Adding a job is an ordinary insert, in the transaction that has the reason for
it:

```go
err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
	if err := recordPayment(ctx, tx, order); err != nil {
		return err
	}
	return queue.Enqueue(ctx, tx, "assign_courier",
		map[string]int64{"order_id": order.ID})
})
```

`Enqueue` takes a transaction and not a pool, so the mistake from
[chapter 0](./premise-and-setup.md) doesn't compile.

**Claiming** is one statement, and it commits by itself:

```sql
UPDATE jobs
SET attempts = attempts + 1, run_at = now() + $2
WHERE id = (
  SELECT id FROM jobs
  WHERE run_at <= now() AND kind = ANY ($1)
  ORDER BY priority DESC, run_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
RETURNING id, kind, payload, attempts, attempts > max_attempts;
```

The attempt is counted when the job is taken. If we counted it at the end, a job
that kills its worker would never count at all, and it would go on killing
workers all night.

Counting isn't enough, though, because a dead worker can't clear anything away.
The next one has to do it. That's what the last column is for. When a claim says
that the attempts are used up, the worker doesn't run the job. It moves the row
to a table for dead jobs, which we'll come to in a moment.

With 50,000 jobs waiting, the plan finds the next one through the index and
touches about 20 pages to claim it:

```text
 Update on jobs (actual time=0.029..0.030 rows=1.00 loops=1)
   Buffers: shared hit=17
   InitPlan 1
     ->  Limit (actual time=0.013..0.013 rows=1.00 loops=1)
           ->  LockRows (actual time=0.013..0.013 rows=1.00 loops=1)
                 ->  Index Scan using jobs_next_idx on jobs jobs_1 (actual ...)
                       Index Cond: (run_at <= now())
                       Filter: (kind = 'bench'::text)
   ->  Index Scan using jobs_pkey on jobs (actual ...)
         Index Cond: (id = (InitPlan 1).col1)
 Execution Time: 0.055 ms
```

**Completing** is where the second run is stopped:

```sql
DELETE FROM jobs WHERE id = $1 AND attempts = $2;
```

Think back to the machine that froze. It claimed the job as attempt 1. By the
time it wakes up, another worker holds attempt 2. The frozen worker's `DELETE`
matches no row, `Complete` returns an error, and the transaction with its result
rolls back. Here worker A is the frozen one, and the seconds count from its
claim:

```mermaid
sequenceDiagram
  accTitle: A frozen worker tries to complete its job
  accDescr: Worker A claims job 1 as attempt 1 and freezes for 40 seconds. Its lease ends after 30, and worker B claims the job as attempt 2. A wakes up and its delete matches no row, so it rolls back. B's delete matches one row and commits.
  participant A as Worker A
  participant J as jobs
  participant B as Worker B
  A->>J: claim, lease 30 s
  J-->>A: job 1, attempt 1
  Note over A: frozen for 40 s
  B->>J: claim, at 31 s
  J-->>B: job 1, attempt 2
  A->>J: delete job 1, attempt 1, at 40 s
  J-->>A: 0 rows, so roll back
  B->>J: delete job 1, attempt 2, at 50 s
  J-->>B: 1 row, so commit
```

_Figure: Both workers did the work, and only the current claim can finish the
job._

At second 40 the row is still there, because B is working on it. A `DELETE` by
`id` alone would match, and it would take the job away from B. The attempt
number tells an old claim from a new one, and that's enough. In
[chapter 10](./locks-and-rate-limiting.md) we'll meet the same trick under its
proper name, a fencing token.

For this to work, the handler has to write its result in the transaction that
completes the job. The Go types push you in that direction:

```go
// Handler does the work of a job. Slow work goes in the body, where no
// transaction is open. What it writes to the database goes in the function it
// returns, which commits together with the end of the job.
type Handler func(ctx context.Context, job Job) (Commit, error)

// Commit writes the result of a job.
type Commit func(ctx context.Context, tx pgx.Tx) error
```

The courier assignment has no slow part, so its body only reads the payload:

```go
func assign(_ context.Context, job queue.Job) (queue.Commit, error) {
	var p struct {
		OrderID int64 `json:"order_id"`
	}
	if err := json.Unmarshal(job.Payload, &p); err != nil {
		return nil, err
	}
	return func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			UPDATE orders
			SET courier_id = (
				SELECT c.id FROM couriers AS c
				ORDER BY (
					SELECT count(*) FROM orders AS o
					WHERE o.courier_id = c.id
					  AND o.status IN ('placed', 'preparing', 'picked_up')
				), c.id
				LIMIT 1
				FOR NO KEY UPDATE SKIP LOCKED
			)
			WHERE id = $1 AND courier_id IS NULL AND status <> 'cancelled'`, p.OrderID)
		return err
	}, nil
}
```

It picks the courier with the fewest open orders, which ignores where anyone is.
[Chapter 15](./geospatial.md) does better. `SKIP LOCKED` is back for the
couriers. Four of these jobs run at once, and without it all four would see the
same counts and send their orders to the same person.

Look at the last line of the SQL, too. Even without the attempt check, a second
run would find that `courier_id` is no longer null and leave it alone. For a job
that matters, it's good to have both.

**A long job** keeps its lease with a _heartbeat_. While the handler runs, a
goroutine renews the lease every third of its length. When the lease is gone, or
runs out because no renewal gets through, it cancels the handler's context.
Whatever the handler is doing by then is wasted. So the lease can stay short,
and you still don't have to guess the length of the slowest job.

**A failed job** goes back with a later `run_at`. The delay doubles with each
attempt, up to an hour. A random factor spreads the retries out, so that a
thousand jobs which failed together don't all come back together. Ten attempts
are used up within 9 to 17 minutes. If your payment provider can be down for
longer than that, allow more.

After `max_attempts` the row moves to `jobs_dead`, the _dead letter_ table, with
its last error. Somebody has to look at that table. If nobody does, it's a slow
way of deleting jobs.

**A deployment** sends the worker a `SIGTERM`. `Run` then stops claiming and
gives the jobs in hand ten seconds to finish. After that it cancels their
contexts and gives them back, so that another worker can start on them at once.
A handler that ignores its context keeps `Run` waiting, until whoever is
deploying loses patience and kills the process. Then the lease takes care of it.

A restart isn't the job's fault and shouldn't cost it an attempt. You'll be
tempted to count `attempts` back down. Don't, because then two claims would have
the same number, and `Complete` couldn't tell them apart. `Release` raises
`max_attempts` by one instead.

All of this is about 280 lines, in [`queue.go`](./code/queue/queue.go) and
[`worker.go`](./code/queue/worker.go).

Let's play a dead worker. Queue the job for Bram's order, and claim it by hand
with a lease of 20 seconds. Then do nothing more:

```sql
INSERT INTO jobs (kind, payload)
VALUES ('assign_courier', '{"order_id": 999963}');

UPDATE jobs
SET attempts = attempts + 1, run_at = now() + interval '20 seconds'
WHERE id = 1
RETURNING id, attempts, run_at - now() AS lease;
```

```text
 id | attempts |  lease
----+----------+----------
  1 |        1 | 00:00:20
```

Start a real worker right away, and look at the order when it reports the job:

```text
$ go run ./cmd/assign-couriers
2026/12/28 18:27:28 INFO done job=1 kind=assign_courier attempt=2
```

```sql
SELECT id, status, courier_id FROM orders WHERE id = 999963;
```

```text
   id   |  status   | courier_id
--------+-----------+------------
 999963 | preparing |          1
```

The worker found nothing due at first. Once the lease was over, it took the job
as attempt 2, and Bram has a courier.

### 3. pgmq or River

Two projects have written this chapter for you, from opposite ends.

[pgmq](https://github.com/pgmq/pgmq) is an extension that puts the queue behind
SQL functions, modeled on SQS. Each queue is a table of its own, and `vt` is the
visibility timeout:

```sql
CREATE EXTENSION pgmq;
SELECT pgmq.create('assign_courier');
SELECT * FROM pgmq.send('assign_courier', '{"order_id": 999963}');
SELECT msg_id, read_ct, vt - now() AS hidden_for, message
FROM pgmq.read('assign_courier', vt => 30, qty => 1);
```

```text
 msg_id | read_ct |   hidden_for    |       message
--------+---------+-----------------+----------------------
      1 |       1 | 00:00:30.000811 | {"order_id": 999963}
```

Look inside with `\d pgmq.q_assign_courier` and you'll find a table you already
know, with `read_ct` for `attempts` and `vt` for `run_at`. What you gain is a
stable interface that works from any language, an archive for finished messages,
and ordered groups. What you still have to write is the worker. Heartbeats,
retry delays, and shutdown are yours. If your hosting provider doesn't offer the
extension, the project also ships the same objects as a plain SQL file.[^pgmq]

[River](https://riverqueue.com) is the other half. It's a Go library with the
worker included, and with the parts you'd otherwise get round to next year, such
as unique jobs and a web interface. Jobs are inserted in your own pgx
transaction. It can also complete a job in the transaction of its result, just
as we did, and its documentation is clear that workers should expect to run a
job more than once.[^river]

One default would have mattered to Bram. River looks for the jobs of a killed
worker only after `RescueStuckJobsAfter`, and that is an hour.[^river-config]
Lower it for jobs that are quick, but keep it above the longest time that a job
may take.

The core is open source under the Mozilla Public License.[^river-config] Some
features, among them a separate dead letter queue and workflows, belong to the
paid version, River Pro.[^river-docs] River has clients for other languages now,
too, so it is less of a Go-only choice than it was.

## Comparison

|                               | One query     | Leases and a worker   | pgmq                  | River                        |
| ----------------------------- | ------------- | --------------------- | --------------------- | ---------------------------- |
| Insert with the business data | yes           | yes                   | yes                   | yes                          |
| Work that calls other systems | no            | yes                   | yes                   | yes                          |
| Retries with a delay          | no            | yes                   | you write it          | yes                          |
| Long jobs                     | no            | heartbeat             | you renew `vt`        | a timeout you configure      |
| Dead letters                  | no            | a table               | you write it          | kept for 7 days[^river-dead] |
| After a crashed worker        | at once       | when the lease ends   | when `vt` ends        | after 1 hour, by default     |
| What you maintain             | one statement | about 280 lines of Go | your worker           | a dependency                 |
| Where it runs                 | anywhere      | anywhere              | extension or SQL file | anywhere                     |
| Languages                     | any           | Go                    | any                   | Go, and several others       |

## Recommendation

For a Go service that is starting today, use River, and set
`RescueStuckJobsAfter`. More people have found its bugs than will ever read
ours. You'll also understand it on the day it misbehaves, because you have just
read how such a thing works inside.

Use the version from this chapter when you need something the library doesn't
do, when you want no dependency at this point in your stack, or when your job
table has to be part of something larger. That's our situation, since chapters
11 and 12 build on it. Choose pgmq when several languages share the queue, and
River has no worker for one of them, such as Python.[^river-docs]

The first solution is worth keeping for small jobs that never leave the database
and that one worker can handle.

## Failure modes

**A transaction that nobody closed.** This is the one that will wake you up. Put
50,000 jobs in the table, and let four clients add and finish jobs as fast as
they can:

```sql
INSERT INTO jobs (kind) SELECT 'bench' FROM generate_series(1, 50000);
```

```sh
docker compose exec db pgbench -U delivery -n -T 10 -c 4 -j 2 \
  -f /code/queue/pay.sql -f /code/queue/claim.sql delivery
```

We ran this three times, and after each round we looked at how many pages it
took to find the next job. Then we started over, while one other session had
changed a single row in `users` and forgotten to commit:

```chart
type: line
title: Pages read to find the next job
subtitle: After each round of 10 seconds, with about 50,000 jobs waiting
labels: ["Round 1", "Round 2", "Round 3"]
xLabel: Round
yLabel: Pages
series:
  - name: No other session
    values: [20, 31, 40]
  - name: One forgotten UPDATE
    values: [138, 215, 305]
source: Our run of `code/queue/pay.sql` and `code/queue/claim.sql` with four pgbench clients, PostgreSQL 18.7 in a container with one CPU.
```

_Figure: One forgotten row in another table makes every claim more expensive,
and it goes on getting worse until somebody closes that transaction._

The dead versions of finished jobs stay in the index, and every claim has to
step over them. Vacuum runs and removes nothing, because the open transaction
might still want to see them. It doesn't matter that it never touched `jobs`.

The culprit is rarely part of the queue. It's a long report, a backup, or a
colleague who fixed one row by hand and went to lunch. (A forgotten `BEGIN` with
nothing but a finished `SELECT` in it is harmless here. By default, a
transaction that has written nothing doesn't hold back vacuum between two
statements.) Set `idle_in_transaction_session_timeout`, and run long reports on
a replica.

**A job that is poison.** One malformed payload can't stop our queue, because
the claim counts the attempt and moves the job into the future. Check that this
is true for yours too. A queue that takes jobs strictly in order will retry the
bad one forever while everything behind it waits.

**Workers that can't keep up.** Nothing crashes. The table grows, and the age of
the oldest job grows with it. More workers help until the database is the limit.
Then find out what the jobs spend their time on, because it's rarely the
claiming.

**Jobs that nobody takes.** The index knows the priority and the time, and not
the kind. If one kind has no worker for an hour, its due jobs pile up at the
front, and every claim for another kind steps over them. The same happens on
purpose with priorities. When urgent jobs arrive faster than you finish them,
the others never run. Keep the urgent kinds few, and alert on every kind by
itself, as the query below does.

Remember, too, that two workers can be on the same job until the first one
notices that its lease is gone. Your data is safe, because only one of them can
commit. An email isn't.

## Observe it

Three numbers tell you how a queue is doing:

```sql
SELECT kind,
       count(*) FILTER (WHERE run_at <= now())        AS due,
       count(*) FILTER (WHERE run_at > now()
                          AND attempts > 0)           AS leased_or_waiting,
       now() - min(run_at) FILTER (WHERE run_at <= now()) AS oldest_wait,
       max(attempts)                                  AS most_attempts
FROM jobs
GROUP BY kind;
```

Put the alert on `oldest_wait`. A depth of 10,000 may be a normal Friday. A job
that has waited for five minutes never is. Watch `jobs_dead` too, and treat any
new row in it as news.

For the health of the table itself, compare live and dead rows, and look for the
transaction that is in the way:

```sql
SELECT n_live_tup, n_dead_tup, last_autovacuum
FROM pg_stat_user_tables WHERE relname = 'jobs';

SELECT pid, state, now() - xact_start AS open_for,
       backend_xid, backend_xmin, left(query, 40) AS query
FROM pg_stat_activity
WHERE xact_start < now() - interval '1 minute'
ORDER BY xact_start;
```

A session with neither `backend_xid` nor `backend_xmin` isn't holding vacuum
back. [Chapter 5](./internals.md) shows the other things that can.

By default, autovacuum waits until a fifth of a table has changed.[^autovacuum]
For a table that turns over completely every few minutes, that's late.
`queue/schema.sql` lowers the threshold to 1% for `jobs` and lets vacuum run
there without pausing. It still comes round only once a minute, which is
`autovacuum_naptime`.

## When to leave Postgres

With a single CPU, small jobs, and a warm cache, the table handled about 1,300
finished jobs per second along with as many inserts. Your server and your jobs
are different, so run the two scripts there before you quote a number to anyone.
Then compare it with your busiest minute. Our number comes to 78,000 jobs per
minute. A platform with a million orders a year has about two orders per minute.

Move the queue to a broker when one of these becomes true:

- The claims alone keep the database busy, and the queue already has an instance
  of its own ([chapter 21](./from-one-instance-to-many.md)).
- Messages are large, or arrive in bursts, and you can't afford to write all of
  them to the write-ahead log.
- Producers and consumers belong to different companies, or live in networks
  that must not reach your database.
- You need routing between dozens of queues, and the rules are changing faster
  than your schema should.

When that day comes, keep the `jobs` table. Insert into it as before, and let a
small relay publish its rows to the broker. You'll have the broker's reach and
you won't get the dual write back. That's the
[outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md),
and it is where [chapter 8](./event-bus.md) begins.

## Cheat sheet

| You want to                      | Do this                                                          |
| -------------------------------- | ---------------------------------------------------------------- |
| Add a job safely                 | `INSERT` in the transaction that creates its reason              |
| Take a job                       | `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`  |
| Hold a job without a transaction | Set `run_at` to the end of the lease                             |
| Survive a crashed worker         | Do nothing. The lease ends                                       |
| Finish a job                     | `DELETE … WHERE id = $1 AND attempts = $2`, with the result      |
| Retry                            | Set `run_at` later: double the delay, and add some randomness    |
| Delay a job                      | Insert it with a future `run_at`                                 |
| Handle long jobs                 | A short lease, renewed every third of its length                 |
| Keep the table fast              | Short transactions everywhere, and an eager autovacuum on `jobs` |
| Alert                            | On the age of the oldest due job                                 |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Two workers run the claim at the same moment, and one job is due. What does
   each of them get back?
2. Why does `Claim` count the attempt before the work, and not after it?
3. A worker finishes its job in 40 seconds with a lease of 30. The heartbeat is
   broken. What happens to the job, and to the courier assignment?
4. Why is a future `run_at` enough to hide a leased job, and what do you lose by
   not having a `status` column?

## Exercises

1. **Easy.** Queue a job that must not run before 20:00 tonight. Show that the
   claim query doesn't return it now.
2. **Easy.** Give `assign_courier` a higher priority than a `send_receipt` job
   that was queued earlier. Claim twice, and check the order.
3. **Medium.** Open two `psql` sessions. In the first, claim a job in a
   transaction that you leave open. Run the claim in the second, with and
   without `SKIP LOCKED`. Then find the waiting session in `pg_stat_activity`.
4. **Medium.** Write the statement that sends all dead `assign_courier` jobs of
   the last hour back to `jobs`, with fresh attempts.
5. **Medium.** A bug fix makes the handler ten times slower. Change the claim to
   take 20 jobs at once, and explain what this does to the lease.
6. **Hard.** Run the benchmark from [Failure modes](#failure-modes) on your
   machine, with the forgotten `UPDATE` in a second session. Roll it back after
   30 seconds, and show with `pg_stat_user_tables` how long the queue takes to
   recover.
7. **Hard.** Jobs for the same restaurant must run one at a time, while jobs for
   different restaurants still run in parallel. Change the claim query to do
   that, and say what your version costs.

## Mini-project

Move courier assignment onto the queue for good. Write a small HTTP endpoint
that records a payment and queues the job in one transaction, and run two copies
of the worker behind it.

Then write a script that pays for 1,000 orders while it kills a random worker
with `kill -9` every two seconds and starts a new one. Slow the handler down
first, or there will be nothing to interrupt. When it's over, prove with SQL
that each of those orders has a courier, and that `jobs` and `jobs_dead` are
empty. If they aren't, you've found something worth an evening.

## Sources

[^skip-locked]:
    PostgreSQL Global Development Group,
    [_SELECT: The Locking Clause_](https://www.postgresql.org/docs/18/sql-select.html#SQL-FOR-UPDATE-SHARE),
    PostgreSQL 18 Documentation, 2025.

[^vacuum]:
    PostgreSQL Global Development Group,
    [_Routine Vacuuming_](https://www.postgresql.org/docs/18/routine-vacuuming.html),
    PostgreSQL 18 Documentation, 2025.

[^autovacuum]:
    PostgreSQL Global Development Group,
    [_Vacuuming: Automatic Vacuuming_](https://www.postgresql.org/docs/18/runtime-config-vacuum.html),
    PostgreSQL 18 Documentation, 2025.

[^sqs]:
    Amazon Web Services,
    [_Amazon SQS visibility timeout_](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html),
    Amazon SQS Developer Guide, 2026.

[^pgmq]:
    pgmq contributors, [_Postgres Message Queue_](https://github.com/pgmq/pgmq),
    README, version 1.13, 2026.

[^river]:
    River,
    [_Writing reliable workers_](https://riverqueue.com/docs/reliable-workers),
    River documentation, 2026.

[^river-docs]:
    River, [_Getting started_](https://riverqueue.com/docs), River
    documentation, 2026.

[^river-config]:
    River,
    [_Package river: Config_](https://pkg.go.dev/github.com/riverqueue/river#Config),
    Go package documentation, 2026.

[^river-dead]:
    River,
    [_Dead letter queue_](https://riverqueue.com/docs/pro/dead-letter-queue),
    River documentation, 2026.

## Further reading

- Jim Gray, [_Queues Are Databases_](https://arxiv.org/abs/cs/0701158), 2007. A
  few pages, dated 1995 in their first edition, that argue for this whole
  chapter before Postgres could do it.
- The River documentation on
  [reliable workers](https://riverqueue.com/docs/reliable-workers). Worth
  reading even if you write your own.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026, for how a log differs from a queue. That's the
  question [chapter 8](./event-bus.md) opens with.
