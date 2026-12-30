---
title: Scheduler
summary:
  How to run nightly and hourly work from two Postgres tables, so that each run
  starts once and a dead server can't make you lose a night.
type: role
status: reviewed
tags: [postgresql, scheduling, concurrency]
last-verified: 2026-12-30
chapter: 11
terms:
  run: "#a-run-is-a-row"
  due time: "#a-run-is-a-row"
  missed-run policy: "#what-to-do-about-the-nights-nobody-was-there"
  time zone: "#half-past-two-is-harder-than-it-looks"
  overlap: "#2-a-table-of-schedules-and-a-loop-in-go"
  pg_cron: "#3-pg_cron"
---

# Scheduler

## TL;DR

- A schedule is a row, and so is each of its runs. The primary key
  `(schedule, due_at)` lets a run start once, however many schedulers you have.
- Record the run and queue its job in one transaction. The work itself belongs
  to the queue from [chapter 7](./message-queue.md).
- Decide for every schedule what happens to runs that nobody started: skip them,
  run the latest, or run them all.
- Store local times as local times, with the full name of the zone. Keep short
  intervals in UTC.
- pg_cron is a good clock with a short memory. Let it start SQL that can afford
  to miss a night.

## The problem

The old server went to the recycler on a Wednesday. Jonas, who looks after the
machines, had moved the websites and the certificates, ticked all 31 items on
his checklist, and brought cake. In four years, nobody had needed to think about
that server. The cake was partly in honor of this.

On Friday of the following week he gets a message from Nadia in finance. The
restaurants pay the platform's commission when they receive an invoice, and they
have stopped paying. All of them, on the same day. Is there a holiday she
doesn't know about?

There isn't. There are no invoices either, and there haven't been for nine
nights. Item 32, had there been one, would have been this line in the old
machine's crontab:

```text
30 2 * * * /opt/billing/write-invoices.sh
```

Putting the line back takes Ines a minute. Then she stays at her desk for a
while, because she wants to know why nothing told them. The platform has alerts
for jobs that fail, and this job didn't fail. It was never started, so it had no
exit code, wrote no log, and paged nobody. For nine days a missing 141,576.96
looked exactly like a quiet night.

The usual next step is a cron that doesn't live on one machine: a Kubernetes
CronJob, or the scheduler of your cloud provider. That takes care of the dead
server. It wouldn't have brought back the nine nights, though. When Kubernetes
comes back from an outage, by default it starts a job for the most recent run it
missed, and never for earlier ones.[^k8s] And the schedule is still in one
system and the invoices in another. Between "it is time" and "the work is
queued" there is once more a place for a crash to land.

```mermaid
flowchart LR
  accTitle: Nightly work before and after this chapter
  accDescr: Before, a cron server starts a script that writes to Postgres. After, every service instance looks at the schedules in Postgres, and records runs and jobs there.
  subgraph Before
    C1[Cron server] --> S1[Script]
    S1 --> P1[(Postgres)]
  end
  subgraph After
    A2[Service, copy 1] --> P2[(Schedules, runs, jobs)]
    B2[Service, copy 2] --> P2
  end
```

_Figure: The schedule moves in with the data, and any copy of the service can
act on it._

## Requirements

- Every night gets its invoices, including a night when nothing was running that
  could have started them.
- A run starts once, although several processes are watching the clock.
- Anyone can look up which runs were started, which were missed, and how each of
  them ended.
- "Half past two" means half past two in Berlin, in summer and in winter.
- A run doesn't start while the one before it is still at work, unless we say
  that it may.

We don't ask for precision. If the invoices start at 02:30:01, nobody will write
in. And we promise that a run is _started_ once. The job behind it can still run
twice, for the reasons in [chapter 7](./message-queue.md#a-job-can-run-twice),
so it has to be able to bear that.

## How it works

### A run is a row

Cron has no idea what it did yesterday. It keeps the crontab and nothing else,
starts whatever matches the current minute, and doesn't follow up.[^sre] If cron
isn't looking at 02:30, then as far as cron is concerned there was no 02:30. So
we'll write it down.

A run needs a name. The moment it started won't do, because that differs by a
second or by nine days, depending on who was awake. So we call it by its
schedule and its _due time_, the moment at which it should have started. Any
process can work out the due time from the schedule, at any later date, and they
will all get the same answer. Google's cron service, which runs on several
machines at once, identifies its launches the same way.[^sre] It needs a
consensus protocol to make those machines agree on what has been launched. We
have a primary key.

```sql
CREATE TABLE schedule_runs (
  schedule text NOT NULL,
  due_at   timestamptz NOT NULL,
  PRIMARY KEY (schedule, due_at)
);

INSERT INTO schedule_runs
VALUES ('invoices', '2026-11-27 02:30 Europe/Berlin')
ON CONFLICT DO NOTHING;
```

Run the `INSERT` twice. The first time `psql` answers `INSERT 0 1`, and the
second time `INSERT 0 0`. Whoever gets the 1 starts the work, and everyone else
goes back to sleep. If two sessions try in the same instant, the second one
waits until the first has committed, and then gets its 0.

The work is a job for the queue. It goes into `jobs` in the transaction that
records the run, so neither can exist without the other.

```mermaid
sequenceDiagram
  accTitle: Two schedulers and one run
  accDescr: Scheduler A records the run and queues a job in one transaction. Scheduler B tries to record the same run, waits, and gets no row.
  participant A as Scheduler A
  participant P as Postgres
  participant B as Scheduler B
  A->>P: record run (invoices, 02:30)
  P-->>A: 1 row
  B->>P: record run (invoices, 02:30)
  A->>P: queue the job, commit
  P-->>B: 0 rows, already there
```

_Figure: Both schedulers are allowed to try, so neither has to know that the
other exists._

### What to do about the nights nobody was there

With the runs in a table, a missed run is easy to spot. It's a due time in the
past with no row. What to do about it is the _missed-run policy_. No scheduler
can choose it for you, and it's better chosen now than on the morning after.

Think about three pieces of work that the platform does on a schedule. Every
five minutes something sweeps expired entries out of a cache. Every hour the
restaurant ratings are recomputed. Every night the invoices are written. Now
switch the scheduler off for a while and on again:

```text Nine nights without a scheduler, under each of the three policies
              19   20   21   22   23   24   25   26   27        28   29
              |<----------- nobody there ----------->|
  skip        ░    ░    ░    ░    ░    ░    ░    ░    ░         █    █
  once        ░    ░    ░    ░    ░    ░    ░    ░    █         █    █
  all         █    █    █    █    █    █    █    █    █         █    █

              ░ recorded as missed       █ started, if only on the 27th
```

_Figure: The policies agree about every night on which somebody was there, so
you find out which one you have after an outage._

**Skip** suits the sweeper. It'll be round again in five minutes and will find
everything that the missed rounds would have found. This is what cron does,
without telling you.

**Once** suits the ratings. Each run replaces the result of the one before, so
only the latest matters, and that one is worth having right away. Kubernetes
works like this, and so does a systemd timer with `Persistent=true`.[^systemd]

**All** is for the invoices. Every run makes something of its own, and nine
missed nights are nine invoices.

If you're unsure, ask what a run leaves behind. If the next run would overwrite
it, once is enough. If the next run would sit beside it, you need them all.

The last one only works on a condition, and people tend to find out about it the
hard way. A job that catches up must be told which run it is. If the script
computes "yesterday" from the clock, then nine runs on a Friday evening write
Thursday's invoices nine times. The due time goes into the job's payload, and
the job never asks what day it is.

### Half past two is harder than it looks

In Berlin, 02:30 is a bad time for a nightly job. Twice a year the clocks change
during exactly that hour:

```sql
SELECT t AS utc,
       ((date '2026-03-29' + t) AT TIME ZONE 'UTC'
          AT TIME ZONE 'Europe/Berlin')::time AS "29 March",
       ((date '2026-10-25' + t) AT TIME ZONE 'UTC'
          AT TIME ZONE 'Europe/Berlin')::time AS "25 October"
FROM unnest(ARRAY['00:00', '00:30', '01:00', '01:30']::time[]) AS t;
```

```text
   utc    | 29 March | 25 October
----------+----------+------------
 00:00:00 | 01:00:00 | 02:00:00
 00:30:00 | 01:30:00 | 02:30:00
 01:00:00 | 03:00:00 | 02:00:00
 01:30:00 | 03:30:00 | 02:30:00
(4 rows)
```

Read down the March column. The clock goes from 01:30 to 03:00, and there is no
02:30 that night at all. In October there are two of them, an hour apart. A
scheduler that waits for the wall clock to say 02:30 will skip one night a year
and do another one twice.

You could move the job to 04:00 and be done with it, and if you can, do. But
somebody will add a schedule at 02:15 without having read this, so the design
should survive it. The way out is to do the arithmetic on the calendar and
convert at the end. Take the date, add the time, and only then ask which instant
that was in Berlin. `AT TIME ZONE` turns a `timestamp`, which is just a reading
of a clock, into a `timestamptz`, which is a moment:

```sql
SELECT night, (night + time '02:30') AT TIME ZONE 'Europe/Berlin' AS due_at
FROM unnest(ARRAY['2026-03-28', '2026-03-29', '2026-03-30',
                  '2026-10-24', '2026-10-25', '2026-10-26']::date[]) AS night;
```

```text
   night    |         due_at
------------+------------------------
 2026-03-28 | 2026-03-28 01:30:00+00
 2026-03-29 | 2026-03-29 01:30:00+00
 2026-03-30 | 2026-03-30 00:30:00+00
 2026-10-24 | 2026-10-24 00:30:00+00
 2026-10-25 | 2026-10-25 01:30:00+00
 2026-10-26 | 2026-10-26 01:30:00+00
(6 rows)
```

Six nights, six due times. For the hour that doesn't exist, Postgres uses the
offset from before the change, so the run is due at 03:30 by the new clock. For
the hour that happens twice, it uses the offset from after the change, which
picks the second one.[^ambiguous] You may have opinions about that choice, but
it is a rule, and it gives one answer.

The same trick goes wrong for short intervals. Step through 25 October in
quarter hours of wall-clock time, and every reading between 02:00 and 02:45
lands in the second pass. During the first one nothing is due, for an hour and a
quarter. So "every fifteen minutes" should count in UTC, where all hours are the
same length, and "at half past two" should count on the calendar. That's a rule
we can give to a `CHECK` constraint.

One more trap, because it stays hidden for half of the year. A _time zone_ is
more than an offset. It's the whole set of rules for when the offset changes,
and it has a name like `Europe/Berlin`. Berlin is on CET in winter, so people
write `CET` instead. To `AT TIME ZONE` that is an abbreviation, and an
abbreviation is a fixed offset without any summer time.[^abbrev] From late
March, everything runs an hour late. This, too, a constraint can catch.

## Three solutions

### 1. One statement that anyone may run

If all your schedules are daily, this is enough. Each has a time of day and a
zone. Its jobs go into the `jobs` table of [chapter 7](./message-queue.md), so
load that first:

```sh
docker compose exec db psql -U delivery -f /code/queue/schema.sql
```

```sql
CREATE TABLE schedules (
  name     text PRIMARY KEY,
  kind     text NOT NULL,
  at       time NOT NULL,
  timezone text NOT NULL
);

INSERT INTO schedules
VALUES ('invoices', 'write_invoices', '02:30', 'Europe/Berlin');
```

The statement below works out when each of them is due today. It records the
runs whose time has come, and queues a job for every run that it was the first
to record:

```sql
WITH run AS (
  INSERT INTO schedule_runs (schedule, due_at)
  SELECT s.name, t.due_at
  FROM schedules AS s
  CROSS JOIN LATERAL (
    SELECT ((now() AT TIME ZONE s.timezone)::date + s.at)
             AT TIME ZONE s.timezone AS due_at
  ) AS t
  WHERE t.due_at <= now()
  ON CONFLICT DO NOTHING
  RETURNING schedule, due_at
)
INSERT INTO jobs (kind, payload)
SELECT s.kind,
       jsonb_build_object('schedule', run.schedule, 'due_at', run.due_at)
FROM run
JOIN schedules AS s ON s.name = run.schedule
RETURNING id, payload;
```

```text
 id |                             payload
----+-----------------------------------------------------------------
  1 | {"due_at": "2026-12-28T01:30:00+00:00", "schedule": "invoices"}
(1 row)
```

We ran this on the afternoon of 28 December, so the run was thirteen hours late.
It didn't mind. Run it again and it returns no rows, and it will go on returning
none until 02:30 tomorrow.

Running it too often does no harm, so you can call it from anywhere. Let your
queue worker do it once a minute, or put it in the crontabs of three servers.
You can lose two of those and sleep through it.

It only knows about today, though. If nobody runs it between the due time and
midnight, that night is gone, and there is no row to say so. At 02:30 you have
most of a day. At 23:58 you have two minutes. It can't do "every hour" or "on
Mondays" either. For the nine nights we need a schedule that remembers how far
it got.

### 2. A table of schedules and a loop in Go

The schedule now has a first run and an interval, and it counts the ticks it has
dealt with. [`scheduler/schema.sql`](./code/scheduler/schema.sql) replaces the
two small tables. Load it with a fresh queue:

```sh
docker compose exec db psql -U delivery -f /code/queue/schema.sql

docker compose exec db psql -U delivery -f /code/scheduler/schema.sql
```

It creates these:

```sql
CREATE TABLE schedules (
  name      text PRIMARY KEY,
  kind      text NOT NULL,
  starts_at timestamp NOT NULL,
  every     interval NOT NULL CHECK (every > interval '0'),
  timezone  text NOT NULL DEFAULT 'UTC',
  missed    text NOT NULL DEFAULT 'once'
              CHECK (missed IN ('skip', 'once', 'all')),
  grace     interval NOT NULL DEFAULT '1 minute',
  overlap   boolean NOT NULL DEFAULT false,
  ticks     bigint NOT NULL DEFAULT 0,
  next_due  timestamptz GENERATED ALWAYS AS
              ((starts_at + every * ticks) AT TIME ZONE timezone) VIRTUAL,
  CONSTRAINT timezone_exists
    CHECK (starts_at AT TIME ZONE timezone IS NOT NULL),
  CONSTRAINT timezone_is_a_full_name
    CHECK (timezone = 'UTC' OR timezone LIKE '%/%'),
  CONSTRAINT short_intervals_use_utc
    CHECK (every >= interval '1 day' OR timezone = 'UTC')
);

CREATE TABLE schedule_runs (
  schedule    text NOT NULL REFERENCES schedules (name),
  due_at      timestamptz NOT NULL,
  noticed_at  timestamptz NOT NULL DEFAULT now(),
  job_id      bigint,
  finished_at timestamptz,
  PRIMARY KEY (schedule, due_at)
);
```

`starts_at` has no time zone on purpose. It is what the clock on the wall says,
and the zone is in the column next to it. `next_due` puts the two together. It's
a virtual generated column, so nothing is stored. Postgres computes it whenever
somebody reads it,[^generated] and it can't disagree with the columns it comes
from.

Counting from the start, instead of adding a day to the last due time, matters
more than it seems to. Start a monthly schedule on 31 January and keep adding a
month. February takes you to the 28th, and you're stuck on the 28th for good.
`starts_at + every * 2` is 31 March.

The constraint `timezone_exists` looks like it can never fail, and in a way it
doesn't. For `Europe/Berln` the conversion raises an error, which is what we're
after. Without it the row would go in. From then on every query that reads
`next_due` would fail, and no schedule would start, because of one typing error.
The constraint below it keeps out `CET`, and also `UTC+2`, which Postgres reads
with the sign the other way round.[^abbrev]

The foreign key has no `ON DELETE CASCADE`. If you could delete a schedule and
its history together, adding it again would start every night since the first
one.

There's no cron expression here. An interval and a first run cover nearly
everything that a delivery platform does, and people can read them. Mondays at
six are a first run on a Monday and `'7 days'`. If your team insists on
`*/15 9-17 * * 1-5`, compute the due times with a library in Go and store the
next one. The runs and the policies stay as they are. The loop that walks
through the due times moves to Go.

#### The tick

All of the logic is in one function, `start_due_runs`. It takes the time as an
argument, `now()` by default, which will let us replay those nine nights. It
begins by locking the schedules that are due:

```sql
  FOR s IN
    SELECT * FROM schedules
    WHERE next_due <= at
    ORDER BY next_due
    FOR UPDATE SKIP LOCKED
  LOOP
    -- The newest run is still open: come back later.
    CONTINUE WHEN NOT s.overlap AND EXISTS (
      SELECT FROM jobs
      WHERE id = (SELECT r.job_id FROM schedule_runs AS r
                  WHERE r.schedule = s.name AND r.job_id IS NOT NULL
                  ORDER BY r.due_at DESC LIMIT 1));
```

You know `SKIP LOCKED` from chapter 7. A second scheduler steps over a schedule
that the first one has in hand. Then comes _overlap_ control. A job disappears
from `jobs` when it is done, or when it moves to `jobs_dead`. So as long as the
newest run's job is there, the run is still open, and we leave the schedule
alone.

For a schedule that may go ahead, an inner loop walks through its due times, one
by one, up to now:

```sql
    LOOP
      due       := (s.starts_at + s.every * s.ticks) AT TIME ZONE s.timezone;
      following := (s.starts_at + s.every * (s.ticks + 1))
                     AT TIME ZONE s.timezone;
      EXIT WHEN due > at;
      s.ticks := s.ticks + 1;
      start := CASE s.missed
        WHEN 'all'  THEN true
        WHEN 'once' THEN following > at
        WHEN 'skip' THEN following > at AND at - due <= s.grace
      END;
```

`following > at` is true for the newest due time only. That is the whole
difference between "once" and "all". "Skip" also wants the newest one to be
fresh, because no scheduler looks at the clock at exactly the right moment.
`grace` says how late still counts as on time.

What follows is the part you've already seen: insert the run with
`ON CONFLICT DO NOTHING`, and if `start` is true, insert its job. A run that
isn't started is recorded too, without a `job_id`. And if the schedule doesn't
allow overlap, the loop stops after the first run it starts.

That last rule gives us something for free. A run that takes longer than its
interval makes the next one late, and we already have a policy for being late.
Here the ratings are due every hour, and the 10:00 run goes on until after
13:00:

```sql
INSERT INTO schedules (name, kind, starts_at, every, missed)
VALUES ('ratings', 'refresh_ratings', '2026-11-27 10:00', '1 hour', 'once');

SELECT count(*) FROM start_due_runs('2026-11-27 10:00:01+00');  -- 1
SELECT count(*) FROM start_due_runs('2026-11-27 11:00:01+00');  -- 0

DELETE FROM jobs WHERE kind = 'refresh_ratings';  -- it is done at last
SELECT schedule, due_at, job_id
FROM start_due_runs('2026-11-27 13:20+00');
```

```text
 schedule |         due_at         | job_id
----------+------------------------+--------
 ratings  | 2026-11-27 11:00:00+00 |
 ratings  | 2026-11-27 12:00:00+00 |
 ratings  | 2026-11-27 13:00:00+00 |      2
(3 rows)
```

At 11:00 nothing happens, because the first run is still open. At 13:20 the
schedule catches up as if the scheduler had been off since ten. With "all", it
would have started the 11:00 run and kept the others for later, one after
another.

There's a reason why the lock and the check for an open run are two statements.
We tried it as one, with the check in the `WHERE` clause. `TestManySchedulers`
lets eight schedulers loose on a single schedule, and in nine of ten attempts it
found two runs open at once. A statement sees the database as it was when the
statement began.

With "all", the nights of the 19th and the 20th both need a run. Scheduler B's
statement begins while A is still at work, and it reaches the schedule just
after A has started the 19th and committed. The row lock shows B the new
`ticks`, so B goes on to the 20th. But the subquery on `jobs` still sees the
table from before A's commit, where no job is open. So B starts the 20th beside
the 19th.

A volatile function takes a fresh snapshot for each query inside it,[^snapshot]
so a second statement sees what the last holder of the lock did.

#### The loop

After that there isn't much left for Go to do.
[`scheduler.go`](./code/scheduler/scheduler.go) calls the function once a second
and logs what comes back:

```go
func (s *Scheduler) Run(ctx context.Context) {
	tick := time.NewTicker(s.Poll)
	defer tick.Stop()
	for {
		runs, err := Tick(ctx, s.Pool, s.At)
		if err != nil && ctx.Err() == nil {
			slog.Error("tick failed", "error", err)
		}
		for _, run := range runs {
			// log it as started or missed
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
```

Once a second sounds wasteful, until you look at the plan. With a handful of
schedules and none of them due, the query reads one page. Start the loop in
every copy of your worker. There is no leader to elect, and all of them ask the
same clock, since `now()` is the database's.

The work is an ordinary queue handler with one addition: it is told which run it
is doing.

```go
// Work does one run. It works like a queue.Handler. Take the date from
// run.DueAt and never from the clock, because the run may be days late.
type Work func(ctx context.Context, run Run) (queue.Commit, error)
```

`scheduler.Handler` turns that into a handler for chapter 7's worker, and sets
`finished_at` in the transaction that completes the job. The invoices are a
single `INSERT … SELECT` over the orders of one day. The day comes from the due
time:

```sql
SELECT date_trunc('day', $1 AT TIME ZONE 'Europe/Berlin')
         - interval '1 day' AS day
```

The rest of it is in [`cmd/scheduler`](./code/cmd/scheduler/main.go), which runs
the loop and a worker in one process.

#### Nine nights, one evening

Now for the nights that Nadia is missing. Load both files once more, to start
clean, and add the schedule. The first run that nobody started was on the 19th:

```sql
INSERT INTO schedules (name, kind, starts_at, every, timezone, missed)
VALUES ('invoices', 'write_invoices', '2026-11-19 02:30', '1 day',
        'Europe/Berlin', 'all');
```

In our story it is 27 November, 19:00. The flag `-at` hands that moment to
`start_due_runs` (we've cut the timestamps from the log):

```text
$ go run ./cmd/scheduler -at 2026-11-27T19:00:00Z
INFO started schedule=invoices due="2026-11-19 01:30:00" job=1
INFO done job=1 kind=write_invoices attempt=1
INFO started schedule=invoices due="2026-11-20 01:30:00" job=2
INFO done job=2 kind=write_invoices attempt=1
...
INFO started schedule=invoices due="2026-11-27 01:30:00" job=9
INFO done job=9 kind=write_invoices attempt=1
```

They go one at a time and in order, because `overlap` is false. Stop it with
Ctrl+C when it goes quiet, and look at what it wrote:

```sql
SELECT day, count(*) AS invoices, sum(commission) AS commission
FROM invoices GROUP BY ROLLUP (day) ORDER BY day;
```

```text
    day     | invoices | commission
------------+----------+------------
 2026-11-18 |     1300 |   15308.88
 2026-11-19 |     1288 |   14852.34
 2026-11-20 |     1510 |   20892.48
 2026-11-21 |     1310 |   15531.42
 2026-11-22 |     1333 |   15467.46
 2026-11-23 |     1267 |   14865.72
 2026-11-24 |     1295 |   14633.76
 2026-11-25 |     1296 |   15274.80
 2026-11-26 |     1301 |   14750.10
            |    11900 |  141576.96
(10 rows)
```

That's the 141,576.96 that Nadia was missing. She doesn't ask how nine nights
fit into ten seconds, and Jonas adds an item to his checklist.

#### Turn it off and on again

The three policies are easy to describe and easy to get wrong, so watch them
once with a real clock. Nobody wants to wait nine nights for that. These
schedules are due every ten seconds. They allow overlap, because nobody is going
to work on their jobs. The invoice schedule has to go first, or the scheduler
would catch up on every night from 27 November until today. It's good at that
now.

```sql
TRUNCATE schedules, schedule_runs;

INSERT INTO schedules
  (name, kind, starts_at, every, missed, grace, overlap)
SELECT policy, 'demo', date_trunc('minute', now() AT TIME ZONE 'UTC'),
       '10 seconds', policy, '2 seconds', true
FROM unnest(ARRAY['skip', 'once', 'all']) AS policy;
```

Start `go run ./cmd/scheduler`, let it tick, and press Ctrl+C. Wait for half a
minute and start it again. Then put the runs side by side. Unless you started
right at the full minute, your first rows show a small outage of their own.

```sql
SELECT to_char(due_at, 'HH24:MI:SS') AS due,
       max(state) FILTER (WHERE schedule = 'skip') AS skip,
       max(state) FILTER (WHERE schedule = 'once') AS once,
       max(state) FILTER (WHERE schedule = 'all')  AS all
FROM (
  SELECT schedule, due_at,
         CASE WHEN job_id IS NULL THEN 'missed'
              ELSE extract(epoch FROM noticed_at - due_at)::int || ' s late'
         END AS state
  FROM schedule_runs
  WHERE schedule IN ('skip', 'once', 'all')
) AS r
GROUP BY due_at
ORDER BY due_at;
```

```text
   due    |   skip   |   once   |    all
----------+----------+----------+-----------
 15:06:00 | 1 s late | 1 s late | 1 s late
 15:06:10 | 1 s late | 1 s late | 1 s late
 15:06:20 | missed   | missed   | 25 s late
 15:06:30 | missed   | missed   | 15 s late
 15:06:40 | missed   | 5 s late | 5 s late
 15:06:50 | 1 s late | 1 s late | 1 s late
(6 rows)
```

The scheduler was off from 15:06:14 to 15:06:44. The row to look at is 15:06:40.
It was five seconds old when the scheduler came back. That's more than the two
seconds of grace, so "skip" lets it go, and "once" takes it.

### 3. pg_cron

[pg_cron](https://github.com/citusdata/pg_cron) puts the clock inside the
database server. It's an extension with a background worker that wakes up, reads
a table of cron lines, and runs SQL. Most managed Postgres services offer
it.[^pgcron] It has to be preloaded, and it lives in one database per server:

```sh
PRELOAD=pg_cron docker compose -f compose.yaml \
  -f compose.extensions.yaml up -d --build --wait
```

```sql
CREATE EXTENSION pg_cron;

SELECT cron.schedule('forget-old-runs', '15 4 * * *',
  $$DELETE FROM schedule_runs WHERE due_at < now() - interval '90 days'$$);
```

That's all of it, and for work like this it's hard to beat. There is nothing to
deploy. After a failover it starts by itself on the server that was
promoted.[^pgcron] Each run leaves a row in `cron.job_run_details` with its
status, its message, and its times. Nobody clears that table for you, so give
pg_cron a job that does.

Then there are the nights when things go wrong. We took pg_cron 1.6.8 through
three of them, on small servers with a fake clock that ran thirty times too fast
([`pg-cron-nights.sh`](./code/scheduler/pg-cron-nights.sh)). Each had a job at
02:30 Berlin time and another at 03:30. On the first night the server crashed at
02:28, in the middle of a long job, and was back at 02:33. This is its history
at a quarter to three:

```text
 jobname  | status |  return_message  |        started         | berlin
----------+--------+------------------+------------------------+--------
 long job | failed | server restarted | 2026-11-27 01:26:00+00 | 02:26
(1 row)
```

The long job is marked as failed, with the reason, which is more than cron would
do. The invoices of 02:30 aren't in the list at all. pg_cron keeps its place in
memory. When the server starts, it waits for the next full minute and doesn't
look back.[^pgcron-code] A restart of three seconds is enough to cost you a
night, if they are the wrong three. The history doesn't show a gap, because it
doesn't know that there is one.

The other two nights are the clock changes. The first table is 29 March, the
second 25 October, where the recording stops before 03:30:

```text
      jobname       |  status   |        started         | berlin
--------------------+-----------+------------------------+--------
 at half past three | succeeded | 2026-03-29 01:30:00+00 | 03:30
(1 row)

 jobname  |  status   |        started         | berlin
----------+-----------+------------------------+--------
 invoices | succeeded | 2026-10-25 00:30:00+00 | 02:30
 invoices | succeeded | 2026-10-25 01:30:00+00 | 02:30
(2 rows)
```

In March the invoices didn't run, and in October they ran twice. pg_cron looks
at the wall clock of its time zone once a minute, and starts whatever
matches.[^pgcron-code] By default that zone is GMT, and then neither happens.
There is one setting, `cron.timezone`, for the whole server, and changing it
needs a restart.[^pgcron]

Overlap is taken care of. A job never runs twice at the same time. If it's due
while it is still running, the next run waits and starts right
afterwards.[^pgcron] That waiting list is in memory as well.

So don't give pg_cron the invoices. You can give it our function, though:

```sql
SELECT cron.schedule('start-due-runs', '* * * * *',
                     'SELECT start_due_runs()');
```

Now pg_cron is only the thing that knocks once a minute, and the tables remember
what is due. If it misses a few knocks, the next one makes up for them. Only a
long "all" takes its time now, because it starts one run per knock. The Go loop
isn't needed any more, only the worker is.

## Comparison

|                          | One statement                    | Table and Go loop           | pg_cron                           |
| ------------------------ | -------------------------------- | --------------------------- | --------------------------------- |
| Down for five minutes    | late, or lost if midnight passes | your policy                 | lost, and not recorded            |
| Down for nine nights     | today's run only                 | your policy                 | lost, and not recorded            |
| Two schedulers at once   | one run                          | one run                     | one worker per server             |
| Time zones               | per schedule                     | per schedule                | one per server                    |
| Clock changes            | one run a day                    | one run a day               | a skip and a repeat, unless GMT   |
| A run that is still busy | starts another                   | waits, or not, as you say   | waits in memory                   |
| History                  | runs started                     | started, missed, finished   | started, with status and message  |
| What it can start        | any job of the queue             | any job of the queue        | SQL                               |
| What you maintain        | a statement                      | about 200 lines, SQL and Go | an extension that needs a preload |

## Recommendation

Use the table and the loop for everything that somebody would miss. It's a small
amount of code, and it runs wherever your workers run. It's also the only one of
the three that can tell you about a night when nothing happened.

Use pg_cron for housekeeping that is pure SQL and can wait for the next round,
such as deleting old rows or refreshing a view. If your provider has it, also
let it call `start_due_runs()`, and drop the loop.

The first solution fits a service with two or three daily jobs. Take it when you
want to be done today, and move on when somebody says "every hour".

If you followed the advice in [chapter 7](./message-queue.md) and run River, you
may wonder about its periodic jobs. They're convenient, but the schedule lives
in the memory of the elected leader and starts afresh after a restart or an
election. The version that keeps run times in the database belongs to River
Pro.[^river] Under the free one you can put these two tables, and let
`start_due_runs` insert River's jobs in place of ours. The overlap check then
has to look at a job's state, because River keeps completed jobs for 24 hours by
default.[^river-clean]

## Failure modes

**Nobody runs the scheduler.** We're back at the start of the chapter, with
better tables. No process means no error, and the database won't call you. The
alert has to come from something that notices silence. Let your monitoring ask
for the first query [below](#observe-it), and treat no answer as an alarm.

**A run that fails for a while.** A failing job stays in `jobs` until its last
attempt, which with ten attempts takes about a quarter of an hour. Until then
its schedule stands still, unless it allows overlap. For the invoices that's
right. A schedule that is due every minute falls a dozen runs behind, which is
one more reason not to give it "all". Once the job is in `jobs_dead`, the
schedule moves on, and the night's invoices are still not there. Watch for dead
runs as well as late ones.

**A run that is always longer than its interval.** One slow night is absorbed.
If every hourly run takes seventy minutes, a day has room for about 20 of them,
and 24 come due. "Once" drops the difference. "All" keeps it, and falls three or
four runs further behind each day without ever failing. Compare the length of
the runs with the interval before the two meet.

**Everybody at half past two.** People choose round times. At Google so many
jobs were set for midnight that they extended the crontab format. A question
mark lets the system choose the value.[^sre] Do the same by hand. If each
restaurant gets a report of its own, spread the reports over an hour (exercise
7).

**A failover in the wrong second.** With an asynchronous standby, the last
transactions may be missing after a failover.[^standby] If the run was among
them, the new primary starts it again. The invoices of the first try are missing
for the same reason, so the database agrees with itself. The email that went out
in the meantime does not, and that takes an idempotency key
([chapter 12](./durable-workflows.md)).

**A handler that looks at the clock.** `CURRENT_DATE` in a nightly job is a bug
that waits for the first late run. That run is marked as done, and its invoices
are for the wrong day. The date also depends on the time zone of whichever
session asks. Search your handlers for it, and for `time.Now()`.

## Observe it

One query for the dashboard. It shows what is due next, how late we are, and how
the last run went:

```sql
SELECT s.name, s.next_due,
       greatest(now() - s.next_due, interval '0') AS late_by,
       r.due_at AS last_run,
       CASE
         WHEN r.finished_at IS NOT NULL THEN 'done'
         WHEN EXISTS (SELECT FROM jobs WHERE id = r.job_id) THEN 'open'
         WHEN EXISTS (SELECT FROM jobs_dead WHERE id = r.job_id) THEN 'dead'
         WHEN r.job_id IS NOT NULL THEN 'job is gone'
       END AS state
FROM schedules AS s
LEFT JOIN LATERAL (
  SELECT * FROM schedule_runs
  WHERE schedule = s.name AND job_id IS NOT NULL
  ORDER BY due_at DESC
  LIMIT 1
) AS r ON true
ORDER BY s.next_due;
```

Alert when `late_by` is more than you can explain, because then nobody is
starting runs. It says nothing about a run that started and got stuck, at least
until the next one is due. For the invoices that's a day too late, so they need
a second alert, which also finds the dead ones:

```sql
SELECT schedule, due_at FROM schedule_runs
WHERE job_id IS NOT NULL AND finished_at IS NULL
  AND noticed_at < now() - interval '1 hour';
```

The runs that were missed are the ones without a job:

```sql
SELECT schedule, count(*) AS missed, min(due_at) AS first, max(due_at) AS last
FROM schedule_runs
WHERE job_id IS NULL AND due_at > now() - interval '7 days'
GROUP BY schedule;
```

And this one tells you which schedule is about to outgrow its interval:

```sql
SELECT s.name, s.every, max(r.finished_at - r.noticed_at) AS longest_run
FROM schedules AS s
JOIN schedule_runs AS r ON r.schedule = s.name
WHERE r.due_at > now() - interval '7 days'
GROUP BY s.name
HAVING max(r.finished_at - r.noticed_at) > s.every / 2;
```

If you use pg_cron, look for rows in `cron.job_run_details` whose `status` is
`failed`. For the runs it missed there is nothing to query.

## When to leave Postgres

Load is unlikely to be the reason. Every look at the clock reads all schedules,
and with 100,000 of them that was 1,667 pages. If you ever get there, make
`next_due` a `STORED` column and index it. Then a look with nothing due reads 2,
but you have to rewrite the rows when a government changes its clock rules.

Many of those 100,000 may not be schedules in the first place. "Remind this user
in three days" happens once, and that's a job with a later `run_at` in
[chapter 7](./message-queue.md#2-leases-retries-and-a-go-worker).

Leave when you see one of these:

- **Schedules are your product.** Your customers create them by the million, and
  each has its own rules. Amazon's EventBridge Scheduler is made for millions of
  schedules, one-time and recurring.[^aws]
- **The calendar has rules.** "Every working day, but not on public holidays"
  doesn't fit into an interval. Temporal's schedules combine several calendars
  with exclusions, though you bring your own list of holidays. Set them in UTC,
  or at an hour that the clocks leave alone. A local 02:30 is skipped there in
  March, and runs twice in October.[^temporal]
- **What you start isn't in your reach.** If the work is a container on a
  cluster, a Kubernetes CronJob knows more about containers than we do. Its
  documentation says that a run may be started twice or not at all, and asks for
  jobs that can bear it.[^k8s]

Take `schedule_runs` with you. Whoever keeps the clock, let the job begin by
inserting its schedule and due time, and stop if the row is already there. Then
a scheduler that starts something twice can't hurt you, and you can still find
out about the nights when it started nothing.

## Cheat sheet

| You want to               | Do this                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| Start a run once          | Primary key `(schedule, due_at)`, and `ON CONFLICT DO NOTHING`      |
| Do its work               | Queue a job in the same transaction                                 |
| Work out a local due time | `(date + time) AT TIME ZONE 'Europe/Berlin'`                        |
| Name a zone               | `Europe/Berlin`, never `CET`                                        |
| Run every few minutes     | Count in UTC                                                        |
| Run every month           | `starts_at + every * n`, always from the start                      |
| Survive an outage         | `all` if runs add something, `once` if they replace, `skip` if tiny |
| Catch up correctly        | Take the date from the payload, never from the clock                |
| Avoid two runs at once    | Lock the schedule first, then look for an open run                  |
| Try out a night           | `SELECT * FROM start_due_runs('2026-03-29 02:00+00')`, roll back    |
| Clean up with SQL         | pg_cron, in GMT                                                     |
| Alert                     | From outside: on `now() - next_due`, on unfinished runs, on silence |

## Self-check

Answers are in [appendix A](./solutions.md).

1. `SKIP LOCKED` already keeps two schedulers off the same schedule. What is the
   primary key on `schedule_runs` for?
2. Why does `schedule_runs` keep both `due_at` and `noticed_at`, and which one
   may the invoice job use?
3. The scheduler is down from 01:00 to 05:00 on 25 October. How many invoice
   runs does it start when it comes back, and for which moment?
4. A nightly backup, a currency table that is fetched every hour, and a reminder
   to customers that their order arrives in ten minutes. Which missed-run policy
   does each one get?
5. What would go wrong if the scheduler did the work itself, inside the
   transaction that records the run?

## Exercises

1. **Easy.** The restaurants want a summary every Monday at 06:00, Berlin time.
   Add the schedule, starting on 30 November 2026. Then list its due times until
   you find the first one that falls on a different hour in UTC.
2. **Easy.** Try to add a schedule in `Europe/Berln`, and one that runs every
   hour in `Europe/Berlin`. Read both messages, and name the constraint that
   produced each of them.
3. **Medium.** Repair this. The ratings are refreshed every hour, and Leyla, the
   product manager, wants them every quarter of an hour. Kofi changes the
   schedule while it is up to date, and the scheduler starts catching up on runs
   from days ago. Explain it, and write the statement he should have used.

   ```sql
   UPDATE schedules SET every = '15 minutes' WHERE name = 'ratings';
   ```

4. **Medium.** Start a monthly schedule on 31 January 2027 and list its due
   times until June. Do it once with `starts_at + every * n`, and once by adding
   a month to the previous result. A recursive query does the second.
5. **Medium.** In one session, begin a transaction and call `start_due_runs`
   while a schedule is due. Call it in a second session. What does the second
   one return, and how long does it take? Then roll back the first and try
   again.
6. **Medium.** The commission on 23 November was wrong, and the invoices for
   that day must be written again. Do it in one transaction, without touching
   the other days, and so that `schedule_runs` shows the run as open until it is
   done.
7. **Medium.** Every one of the 2,000 restaurants gets a nightly report of its
   own. Insert 2,000 schedules that are spread over the hour after 02:30, so
   that a restaurant's report is always due at the same minute. Show the busiest
   minute.
8. **Hard.** Repair the alert. This was meant to catch missing invoices, and it
   stayed quiet for nine nights:

   ```sql
   SELECT * FROM schedule_runs
   WHERE schedule = 'invoices' AND finished_at IS NULL
     AND noticed_at < now() - interval '1 hour';
   ```

   Say why, although the same query is a good one under
   [Observe it](#observe-it). Then write one that would have fired on the first
   morning, and that also fires if the whole table `schedules` is empty by
   mistake.

## Mini-project

Give the platform its three kinds of regular work:

- the invoices, every night at 02:30 in Berlin, with "all"
- a sweep of expired rows, every five minutes, with "skip". Use `cache_entries`
  from [chapter 9](./cache.md), or a table of your own with an `expires_at`
- next week's partitions for a table that grows, once a day, with "once".
  [Chapter 16](./time-series.md) has the table, and
  `CREATE TABLE IF NOT EXISTS … PARTITION OF` will do until you get there.

Run two copies of the program. Every twenty seconds, stop one of them at random
with `kill -9` and start it again after ten. To see a few nights go by, shorten
the intervals to seconds, or feed the function a clock of your own.

When you've seen enough, let it finish and check the result. For the schedule
with "all" this must return no row, because every due time up to now has a run,
and every run has finished:

```sql
SELECT t.due_at
FROM schedules AS s
CROSS JOIN LATERAL generate_series(0, s.ticks) AS n
CROSS JOIN LATERAL (
  SELECT (s.starts_at + s.every * n) AT TIME ZONE s.timezone AS due_at
) AS t
LEFT JOIN schedule_runs AS r ON r.schedule = s.name AND r.due_at = t.due_at
WHERE s.name = 'invoices' AND r.finished_at IS NULL
  AND t.due_at <= now();
```

As a stretch, stop both copies for a minute, and have something outside the
database tell you about it.

## Sources

[^k8s]:
    Kubernetes,
    [_CronJob_](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/),
    Kubernetes documentation, 2026.

[^sre]:
    Štěpán Davidovič,
    [_Distributed Periodic Scheduling with Cron_](https://sre.google/sre-book/distributed-periodic-scheduling/),
    in _Site Reliability Engineering_, O'Reilly, 2016.

[^systemd]:
    systemd,
    [_systemd.timer_](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html),
    option `Persistent=`, systemd manual, 2026.

[^ambiguous]:
    PostgreSQL Global Development Group,
    [_Handling of Invalid or Ambiguous Timestamps_](https://www.postgresql.org/docs/18/datetime-invalid-input.html),
    PostgreSQL 18 Documentation, 2025.

[^abbrev]:
    PostgreSQL Global Development Group,
    [_Date/Time Types: Time Zones_](https://www.postgresql.org/docs/18/datatype-datetime.html#DATATYPE-TIMEZONES),
    PostgreSQL 18 Documentation, 2025.

[^generated]:
    PostgreSQL Global Development Group,
    [_Generated Columns_](https://www.postgresql.org/docs/18/ddl-generated-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^snapshot]:
    PostgreSQL Global Development Group,
    [_Function Volatility Categories_](https://www.postgresql.org/docs/18/xfunc-volatility.html),
    PostgreSQL 18 Documentation, 2025.

[^pgcron]:
    pg_cron contributors, [_pg_cron_](https://github.com/citusdata/pg_cron),
    README, version 1.6.8, 2026.

[^pgcron-code]:
    pg_cron contributors,
    [`src/pg_cron.c`](https://github.com/citusdata/pg_cron/blob/v1.6.8/src/pg_cron.c),
    functions `StartAllPendingRuns` and `ShouldRunTask`, version 1.6.8.

[^river]:
    River,
    [_Periodic and cron jobs_](https://riverqueue.com/docs/periodic-jobs), River
    documentation, 2026.

[^river-clean]:
    River,
    [_Maintenance services_](https://riverqueue.com/docs/maintenance-services),
    River documentation, 2026.

[^standby]:
    PostgreSQL Global Development Group,
    [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html),
    PostgreSQL 18 Documentation, 2025.

[^aws]:
    Amazon Web Services,
    [_What is Amazon EventBridge Scheduler?_](https://docs.aws.amazon.com/scheduler/latest/UserGuide/what-is-scheduler.html),
    EventBridge Scheduler User Guide, 2026.

[^temporal]:
    Temporal Technologies, [_Schedule_](https://docs.temporal.io/schedule),
    Temporal documentation, 2026.

## Further reading

- The chapter on cron in Google's SRE book, cited above. It solves this
  chapter's problem for thousands of machines, and is a good answer to "why not
  just add a second cron server?"
- The PostgreSQL manual on
  [date and time functions](https://www.postgresql.org/docs/18/functions-datetime.html).
  Read the part about `AT TIME ZONE` twice. Everyone does.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026, for the many ways in which clocks lie to
  distributed systems.
