---
title: Job Scheduling
summary:
  Running work later or on a schedule on one of many machines. The work must not
  be lost when a machine dies, or do harm when it runs twice.
type: concept
status: reviewed
tags: [distributed-systems, coordination, queues, idempotency]
last-verified: 2026-12-30
aliases: [job scheduler, background jobs, cron]
terms:
  Delayed job: "#finding-due-jobs"
  Timing wheel: "#finding-due-jobs"
  Job claim: "#claiming-a-job"
  Missed run: "#missed-and-overlapping-runs"
requires:
  - ./leases-and-fencing.md
---

# Job Scheduling

## TL;DR

- Keep two parts apart. A **scheduler** decides _when_ work is due and records
  it, and **workers** claim what is due and run it.
- To find due work, you query an index of due times. A shorter poll interval
  buys punctuality with more queries.
- A claim is a **lease** that the worker renews by heartbeat. It brings back the
  work of a dead worker, but it also hands a slow worker's job to a second one.
- So jobs run **at least once**. Key every effect by the job and its scheduled
  time, and cap retries.
- Decide in advance what a **missed run** (skip, run once, catch up) and an
  **overlapping run** (allow, skip, replace) do, and spread the midnight spike.

## Why it matters

A lot of work does not belong inside a request. For example, you send a reminder
tomorrow, close the books every night, or retry a webhook in five minutes. The
first answer is _cron_, a daemon on one machine that reads a table of times and
commands. It launches each command when its time matches.

Its failure domain is that machine. While the machine is down, cron schedules
nothing and nothing runs. A classic crond also keeps no record of what it
launched, so it cannot tell afterwards what it missed[^sre-cron]. If the machine
reboots from 01:58 to 02:03, the books due at 02:00 stay open and no error says
so. And if you install the same table on two machines, every job runs twice.

## How it works

Three things happen to every job:

- something _triggers_ it
- a scheduler notices that it is _due_
- a worker _claims_ and runs it

The record of the job lives in a shared store, not in any of those processes.

```mermaid
flowchart TD
    accTitle: The parts of a job scheduler
    accDescr: Triggers write job records with a due time into a job store. A scheduler reads the due ones and puts them on a queue. Workers claim jobs from the queue, run them, and record the result in the job store.
    T[Triggers] -->|write job, due time| S[(Job store)]
    S -->|due jobs| P[Scheduler]
    P --> Q[Queue]
    Q --> W[Worker pool]
    W -->|heartbeat, result| S
```

_Figure: Scheduling and execution scale and fail separately, and the job store
is the only thing that must not lose data._

### Triggers

| Trigger            | Example                      | What is stored                                       |
| ------------------ | ---------------------------- | ---------------------------------------------------- |
| One-off, delayed   | "Cancel this order in 30 m." | One job with a due time                              |
| Recurring (cron)   | "Every day at 02:00."        | A schedule, from which each run gets its own due job |
| Event, run at once | "A file was uploaded."       | One job, due now                                     |

A cron expression lists minute, hour, day of month, month, and weekday. For
example, `0 3 * * 1` means Mondays at 03:00[^k8s]. After the scheduler fires a
schedule, it computes the next time. Give every run an identity made of the
schedule and the _scheduled_ time, not the time when it happened to start. The
rest of this entry depends on that identity.

For an event trigger, the job and the data change that caused it must not come
apart. If a server saves the upload and dies before it writes the job, the file
waits forever and nobody knows. The
[outbox](../concurrency-and-transactions/transactional-outbox.md#the-outbox-table)
idea is to write both in one database transaction.

### Finding due jobs

A _delayed job_ is a record that every worker must ignore until a certain time.
Something has to notice when that time comes, without reading every record.

- **An index and a poll.** Store `run_at`,
  [index](../core-concepts/database-indexing.md#the-b-tree) the unfinished rows
  by it, and ask every few seconds for rows with `run_at <= now()`. This is
  durable and simple.
- **Time buckets.** When one index cannot take the load, put each job in a
  partition named after its minute. Pollers read the current bucket and any
  older unfinished ones, never the future. Split a busy minute into several
  [shards](../core-concepts/sharding.md#hot-shards-and-skew).
- **A sorted set.** In [Redis](../core-technologies/redis.md#data-types), use
  the due time as the score and read the members up to now by score, at
  `O(log N + M)` for `M` returned out of `N`[^redis-z]. It is fast, and only as
  durable as its [persistence](../core-technologies/redis.md#persistence).
- **A timing wheel.** This is a circular array with one slot per clock tick, and
  each slot holds a list of timers. To start or stop a timer within the wheel's
  range costs `O(1)`[^wheel]. Longer delays can share slots and count the turns
  left (_hashed_). Or they can use wheels of seconds, minutes, hours, and days
  (_hierarchical_). Then 244 slots cover 100 days, where one wheel of seconds
  needs 8.64 million[^wheel].

A wheel lives in one process's memory. So a practical pairing is a durable store
for everything, plus a wheel for fine timing. A process loads only the next few
minutes from the store into its wheel.

Precision costs work. With a poll every `p` seconds, a job can start up to `p`
late before any queueing. Each poller also sends `1/p` queries a second, even
when nothing is due. At `p` = 60 that is 1,440 queries a day, and at `p` = 2 it
is 43,200. A nightly report can wait the minute, but a login code cannot.
Dropbox polls its task store every two seconds, and promises that 95% of tasks
start within five seconds of their time[^atf].

### Claiming a job

Several workers see the same due job. A _job claim_ is the step that gives it to
one of them.

In a relational database, lock the row while you pick it.
`SELECT … FOR UPDATE SKIP LOCKED` does not wait for rows that another
transaction holds locked, and passes over them. PostgreSQL warns that this gives
an inconsistent view of the data, and names queue-like tables as the fit[^pg]
(see
[explicit locking](../concurrency-and-transactions/locks-and-deadlocks.md#explicit-locking)).

Do not hold the row lock while the job runs, because that keeps a transaction
open for as long as the work takes. Instead, the claim writes a
[lease](./leases-and-fencing.md#from-lock-to-lease) and commits. It pushes
`run_at` forward and counts the claim.

```sql
WITH due AS (
  SELECT id FROM jobs
  WHERE  queue = :queue AND done_at IS NULL AND run_at <= now()
  ORDER  BY run_at LIMIT 100
  FOR UPDATE SKIP LOCKED)
UPDATE jobs SET run_at = now() + interval '60 seconds', claim = claim + 1
FROM   due WHERE jobs.id = due.id
RETURNING jobs.id, claim, payload;
```

`run_at` now means "when somebody should look at this again". A worker that dies
says nothing, and its rows simply become due. While it lives, it sends a
_heartbeat_ that pushes `run_at` forward. It finishes with an update guarded by
`WHERE id = :id AND claim = :claim`. The claim number is a
[fencing token](./leases-and-fencing.md#fencing-tokens), so a replaced worker
changes no row.

Worker A claims a job at 09:00:00, so the row says `claim = 1` and
`run_at = 09:01:00`. Then A freezes and sends no heartbeat. At 09:01:00 the row
is due again, and worker B gets it with `claim = 2`. When A wakes and reports
success, it asks for `claim = 1` and changes 0 rows. The row is safe, but if
both workers sent the email, it arrives twice.

A queue offers the same lease ready-made. After a consumer receives an SQS
message, the message stays in the queue, hidden for a
[visibility timeout](../core-concepts/message-queues.md#acknowledgements-and-redelivery)
of 30 seconds by default. The consumer deletes the message when it is done. It
can also extend the timeout while it works, up to 12 hours from the first
receipt. Delivery remains at least once[^sqs-vis].

```figure
name: job-lease
alt:
  A timeline of one twelve-second job. Worker A claims it for a lease. Depending
  on the lease length, heartbeats, and whether A crashes or pauses, worker B
  claims it after the lease expires. The job's effect happens once or twice.
lease: 15
guide:
  - "**Time runs left to right**, in seconds. The job needs 12 seconds of work."
  - "**The lease row** is how long A's claim stayed alive. Each short tick is a
    heartbeat that renewed it. A sends one every third of the lease."
  - "**A solid box** is a worker running the job. A **dashed box** is A frozen,
    doing nothing, not even heartbeats."
  - "**A check mark** is the job's effect, say an email leaving. A **dashed
    check mark** is A's effect after B had taken the job. **A cross** is a
    crash."
  - "**B claims** the instant the lease expires, and A never rechecks its claim."
  - "**Try** a 60 s lease with a crash, and note how late the job is. Then 5 s
    with a pause, and see it run twice. Then 30 s with a pause, heartbeats on
    and off."
```

_Figure: A short lease recovers fast and duplicates easily. A long one does the
reverse, and no length rules out both._

A healthy run ends at 12 seconds. With a 60-second lease and a crash, B finishes
only at 72, and with a 5-second lease at about 20. Now pause A under a 30-second
lease. A wakes at 24 seconds, renews, and finishes alone at 32. Turn the
heartbeats off, and the lease ends at 30, two seconds too early. B claims the
job, and the effect happens twice.

### Retries and idempotent jobs

A job can fail, or it can succeed and fail to say so. For example, the worker
sends the email and dies before it marks the row. The lease expires, and another
worker sends the email again. This is
[at-least-once delivery](../core-concepts/message-queues.md#delivery-guarantees),
so **every job must be safe to repeat**.

- Make the effect
  [idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys):
  derive the key from the run's identity, `(schedule, scheduled time)`, so every
  attempt sends the same key. If the effect is on your own database, insert that
  key in the same transaction.
- Retry by setting `run_at` further out each time, with
  [exponential backoff](../reliability/timeouts-and-retries.md#exponential-backoff).
- Count attempts. A job that always fails, or always kills its worker, goes to a
  [dead-letter queue](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues)
  after a limit, for someone to look at.

### One scheduler or many pollers

Something turns schedules into due jobs, and something picks due jobs up.

**One leader** does it all, with standbys ready. Google's distributed cron runs
a few replicas that agree through Paxos. Only the leader launches, and it tells
a quorum about each launch before it makes the launch. A new leader may find a
launch half done, so it needs launches that are idempotent or that it can look
up. That is why each launch has its scheduled time in its name[^sre-cron]. See
[consensus](./consensus-and-raft.md) and [failover](./failover.md).

**Many pollers** all query the store and let `SKIP LOCKED` or a conditional
update settle who gets what. There is no election, and capacity grows until the
store is the limit. Then split the jobs by queue or bucket.

Many pollers can also create the runs of a schedule, if the store has a unique
constraint on `(schedule, scheduled time)`: the second insert fails harmlessly.

Prefer many pollers while one store can take the load, because then the
scheduler needs no failover of its own.

### Missed and overlapping runs

A _missed run_ is one whose time passed while nothing could start it, for
example because the scheduler was down or every worker was busy. Quartz calls
this a _misfire_ and lets each trigger say what to do on recovery[^quartz].
There are three honest answers:

| Policy   | After three hours down, an hourly job … | Right when                                |
| -------- | --------------------------------------- | ----------------------------------------- |
| Skip     | waits for the next hour                 | A late run is useless or harmful          |
| Run once | runs one time now                       | Each run covers everything since the last |
| Catch up | runs three times, one per missed slot   | Each slot has its own data                |

For a CronJob without a starting deadline,
[Kubernetes](../core-technologies/kubernetes.md) starts one Job for the most
recent missed time and drops the rest. `startingDeadlineSeconds` bounds how late
a start may be[^k8s]. Temporal takes missed actions up to a _catchup window_,
one year by default[^temporal]. A catch-up job must work from its scheduled
slot, not from the current clock, as
[partitioned batch runs](../data-and-storage/batch-processing.md#idempotent-jobs-and-backfills)
do.

An _overlapping run_ happens when the next run falls due while the last one is
still going. The _concurrency policy_ decides what happens then. Kubernetes
offers `Allow` (the default), `Forbid`, which skips the new run, and
`Replace`[^k8s]. Temporal skips by default, and it can also buffer the run,
cancel the old run, or allow both[^temporal].

An hourly job starts at 09:00 and needs 80 minutes. Under `Allow`, two runs work
at once from 10:00 to 10:20. Under `Forbid`, the 10:00 run is skipped. In
Kubernetes that skipped run counts as missed. So without a starting deadline it
can still start late, when the first run ends[^k8s]. Under `Replace`, the 10:00
run stops the first after 60 minutes. If every run needs 80, none ever finishes.
These policies express what the scheduler intends, but they are not a lock.
Kubernetes says that it can still create two Jobs, or none, for one scheduled
time[^k8s].

**Time zones.** Take "02:30 every day" in Berlin, which has daylight saving
time. On one day a year that time does not exist, and on another day it occurs
twice. Temporal's calendar schedules then skip the run and run it
twice[^temporal]. The cronie daemon instead runs a skipped fixed-time job at
once and avoids the repeat[^cron8]. Schedule in UTC unless the job really
follows people's clocks, and if it does, test both days.

### Priorities and the midnight spike

One queue for everything lets a million marketing emails delay one password
reset. Give each priority or job type its own queue and worker capacity, so one
cannot starve another. Dropbox's framework keeps a queue per task type and
priority, on worker clusters dedicated to each type[^atf].

People also pick round times. Google found that a daily job usually means
midnight, and that many large jobs that start together spike the datacenter. So
its cron added `?` to crontab, which lets the system pick the value by hashing
the job's configuration[^sre-cron]. Adding such _jitter_ is one cure for a
[thundering herd](../reliability/thundering-herd.md#breaking-the-herd).

## Trade-offs

| Design                              | Gives                                             | Costs                                     |
| ----------------------------------- | ------------------------------------------------- | ----------------------------------------- |
| Cron on one host                    | Nothing to build                                  | Stops with the host and keeps no record   |
| Job table with many pollers         | Durable, one database, jobs commit with your data | Polling load, and the database is the cap |
| Scheduler feeding a queue           | Workers scale apart, and bursts buffer            | Two stores to keep in step                |
| Workflow engine (Temporal, Airflow) | Policies, history, and multi-step jobs built in   | Another system to run and learn           |

Start with the job table if you already have a database. Google's cron prefers a
skipped launch to a double one, since a newsletter sent twice cannot be
unsent[^sre-cron].

## Failure modes

- **A silent scheduler.** Nothing fails when nothing runs. Alert on the age of
  the oldest due job, and on the time since each important schedule last
  succeeded.
- **A fast clock** takes jobs early and breaks leases, so use the store's
  `now()`.
- **A paused worker.** It outlives its lease and finishes beside its
  replacement. The guarded update protects the job row, not the outside world.
  Dropbox's executors end their own process after three failed heartbeats,
  before the system can hand out the task again[^atf]. But a process that is
  completely frozen cannot run that check in time.
- **A poison job.** It crashes each worker that claims it, so it never records a
  failure. Count attempts at _claim_ time.

## Worked example

**The situation.** A clinic platform sends an appointment reminder by email.
600,000 reminders fall due at 09:00 one morning. The email provider accepts 500
sends a second, one send takes 200 ms, a reminder should leave by 09:30, and
after 12:00 it is worthless. These are givens of the exercise, not a real
system.

**Step 1 — Store one job per reminder.** `run_at` is in UTC, computed from the
clinic's time zone. The key `(appointment, reminder kind)` is unique, so
creating it twice does nothing.

**Step 2 — Size the burst.** At 500 a second, 600,000 sends take 1,200 s, or 20
minutes. That is inside the 30 allowed, if nothing else goes wrong. To keep 500
sends a second going at 200 ms each, you need 100 concurrent sends, say five
workers with 20 each.

**Step 3 — Spread the due times.** Set `run_at` to 09:00 plus
`hash(appointment) mod 1200` seconds. That makes about 500 jobs newly due each
second. So the queue does not start 600,000 deep, and an urgent job from another
queue does not wait behind them. Still enforce the
[rate limit](../reliability/rate-limiting.md#token-bucket) at the sender.

**Step 4 — Claim and finish.** Workers claim 100 at a time with the statement
above, under a 60-second lease renewed every 20. A batch takes 100 ÷ 20 × 0.2 =
1 s.

```mermaid
stateDiagram-v2
    accTitle: States of one reminder job
    accDescr: A pending job becomes claimed under a lease. It becomes done when the send is recorded, returns to pending when the lease expires or a send fails, and dies after too many attempts.
    Pending --> Claimed: due
    Claimed --> Done: sent
    Claimed --> Pending: expired or failed
    Pending --> Dead: too many attempts
```

_Figure: Failure leads back to `Pending`, so no crash loses a reminder._

**Step 5 — Crash a worker.** It held up to 100 jobs. Within 60 s they are due
again and another worker takes them. The dead worker may have sent some without
marking them. Those are sent again, unless the provider accepts the job's key as
an idempotency key.

**Step 6 — Lose the whole fleet from 09:00 to 09:45.** When it returns, all
600,000 are due. The policy is catch up, with a deadline: skip any job past
12:00. The backlog drains in 20 minutes, by 10:05. That is late against 09:30,
but still useful.

**What this did not solve.** Duplicates remain without a provider idempotency
key, and you still have to delete the job of a cancelled appointment. Also, the
09:30 target cannot survive an outage longer than about ten minutes.

**The result.** With spread due times and 60-second leases, the system sends
600,000 reminders within the provider's limit. A dead worker costs a minute, not
a reminder.

## In an interview

**Bring it up when** a design says "later", "every night", "retry after", or
"expire in 30 minutes".

**Say it in one breath:** "Jobs go in a durable store indexed by due time.
Workers claim due rows with a lease and heartbeat. So execution is at least
once, and each job carries an idempotency key built from its scheduled time. I
accept polling load and start times a few seconds late."

**Expect these follow-ups:** why not cron on three servers? What if a million
jobs fall due at once, a job outlives its lease, or the scheduler was down?

## Self-check

<details>
<summary>Why not hold the <code>FOR UPDATE</code> lock for as long as the job runs?</summary>

It keeps a database transaction and a connection open for the whole job. It is
better to commit the claim as data. A new `run_at` works as a lease that
heartbeats renew, and a claim number guards the final update.

</details>

<details>
<summary>A worker's heartbeats work and it holds a 60-second lease. Can its job still run twice?</summary>

Yes. It can pause for more than the lease, or lose its connection to the store
while still reaching the outside service. It can also finish the effect and die
before recording it. Only an idempotent effect covers these.

</details>

<details>
<summary>An hourly job sums "the last hour" from <code>now()</code>. What goes wrong under catch up?</summary>

The three missed runs start together and all read the same latest hour. So they
never sum two of the hours, and they sum one hour three times. Each run must
take its window from its scheduled time.

</details>

<details>
<summary>When would you choose "skip" over "catch up"?</summary>

Choose it when a late run is useless or harmful, or when the next run does the
same work anyway. Examples are a cache refresh, a metric sample, and a reminder
for an event that has passed.

</details>

<details>
<summary>What does a timing wheel give up compared with an index on due time?</summary>

It gives up durability and sharing. It is a structure in one process's memory,
with a precision of one tick. It starts and stops timers in constant time, but
you still need a durable record of the jobs to rebuild it from.

</details>

## Related

- [Leases and Fencing](./leases-and-fencing.md) — why a claim that expires can
  have two holders.
- [Locks and Deadlocks](../concurrency-and-transactions/locks-and-deadlocks.md#explicit-locking)
  — the row locks under `SKIP LOCKED`.
- [Message Queues](../core-concepts/message-queues.md) — redelivery and dead
  letters for the queue between scheduler and workers.
- [Thundering Herd](../reliability/thundering-herd.md) — what schedules on round
  numbers do to whatever they call.
- [Design a Notification System](../interview-problems/notification-system.md) —
  due times for quiet hours, and a campaign spread over a window.
- [Design a Video Streaming Service](../interview-problems/video-streaming.md) —
  encoding tasks that workers claim, and that are handed out again when a worker
  dies.
- [Design a Cloud Coding Agent](../interview-problems/coding-agent-service.md) —
  tasks that run for minutes, with a fair share for each customer.

## Sources

[^sre-cron]:
    Davidovič (ed. Guliani). "Distributed Periodic Scheduling with Cron." _Site
    Reliability Engineering_, chapter 24, O'Reilly, 2016.
    <https://sre.google/sre-book/distributed-periodic-scheduling/>

[^k8s]:
    Kubernetes. "CronJob." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/>

[^wheel]:
    Varghese, Lauck. "Hashed and Hierarchical Timing Wheels: Data Structures for
    the Efficient Implementation of a Timer Facility." SOSP 1987.
    <http://www.cs.columbia.edu/~nahum/w6998/papers/sosp87-timing-wheels.pdf>

[^redis-z]:
    Redis. "ZRANGEBYSCORE." Redis command reference.
    <https://redis.io/docs/latest/commands/zrangebyscore/>

[^atf]:
    Krishnan. "How we designed Dropbox ATF: an async task framework." Dropbox
    Tech Blog, 2020.
    <https://dropbox.tech/infrastructure/asynchronous-task-scheduling-at-dropbox>

[^sqs-vis]:
    Amazon Web Services. "Amazon SQS visibility timeout." Amazon SQS Developer
    Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html>

[^pg]:
    PostgreSQL Global Development Group. "SELECT", section "The Locking Clause".
    PostgreSQL 18 documentation.
    <https://www.postgresql.org/docs/18/sql-select.html>

[^quartz]:
    Quartz. "Tutorial, Lesson 4: More About Triggers." Quartz 2.5 documentation.
    <https://www.quartz-scheduler.org/documentation/quartz-2.5.x/tutorials/tutorial-lesson-04.html>

[^temporal]:
    Temporal Technologies. "Schedules." Temporal documentation.
    <https://docs.temporal.io/schedule>

[^cron8]:
    cronie project. "cron(8)", section "Daylight Saving Time and other time
    changes." Linux man-pages.
    <https://man7.org/linux/man-pages/man8/cron.8.html>
