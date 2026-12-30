---
title: Durable workflows
summary:
  How to finish a process of many steps across other companies' systems, even if
  the server dies after any of them, with a log of finished steps in Postgres.
type: role
status: reviewed
tags: [postgresql, workflows, sagas, idempotency]
last-verified: 2026-12-30
chapter: 12
terms:
  workflow: "#start-again-from-the-top"
  step log: "#start-again-from-the-top"
  replay: "#start-again-from-the-top"
  deterministic: "#start-again-from-the-top"
  idempotency key: "#the-step-that-nobody-wrote-down"
  refusal: "#no-is-an-answer-and-silence-isnt"
  saga: "#take-back-what-you-can"
  compensation: "#take-back-what-you-can"
  durable timer: "#2-a-step-log-with-replay"
  DBOS: "#3-dbos"
---

# Durable workflows

## TL;DR

- A process that spans several systems can't be one transaction. Write each
  finished step to a table, and after a crash run the function again from the
  top. Finished steps answer from the table.
- A step can run twice, because the worker can die after the call and before the
  write. Its recorded result counts once. To make the effect count once too,
  send an idempotency key.
- A timeout is no answer. Ask again with the same key. Undo earlier steps only
  when the other side has clearly said no.
- Put the steps you can take back before the one you can't.
- Open runs outlive your deployments. Give every run a version, and keep the old
  order of steps until the last old run has ended.

## The problem

On Monday morning, Selma goes through last week's statement with a pencil. She
owns Quiet Table 1644. For order 999963 she packed a kunefe, a cheese pide, and
a doner plate, and the statement pays her for the last two. She calls support.
Ruben needs a minute to find it: on Friday at 19:01 the customer took the kunefe
off his order, and he got his 11.50 back. "That's nice," says Selma. "Nobody
told the kitchen."

Bram could have told her. He found a dessert in the bag that he hadn't paid for,
and decided that some mysteries are best left alone.

Ines finds the rest in the code. A refund makes two calls, one to the payment
provider and one to the restaurant's kitchen screen:

```go
if err := bank.Refund(ctx, order.ID, "11.50"); err != nil {
	return err
}
return kitchen.Strike(ctx, order.ID, "Kunefe")
```

At 19:01 a deployment stopped the server between the two. There is no error in
the logs, because the process that would have written it was the one that
stopped.

In [chapter 0](./premise-and-setup.md#one-order-seven-systems) we closed this
kind of gap with a transaction around both writes. That won't work here. The
provider is another company, and so is the maker of the kitchen screen, and
neither of them is going to join our `COMMIT`. Kofi, who is new, suggests
swapping the two lines. Then a crash in the same place takes the kunefe off the
ticket and keeps Bram's money. His second idea is to run the whole thing again
after a restart. That's closer, except that Bram now earns 11.50 with every
deployment.

The usual answer is a service that remembers how far a process has come, such as
Temporal[^temporal-workflows] or AWS Step Functions.[^step-functions] What such
a service keeps is, at heart, a list of finished steps. We have a place for
lists.

```mermaid
flowchart LR
  accTitle: Refunds before and after this chapter
  accDescr: Before, the order service starts a workflow in Temporal, and a worker asks Temporal what to do and writes to Postgres. After, the service and the worker share Postgres, which holds the workflows and their steps beside the orders.
  subgraph Before
    A1[Order service] --> T1[Temporal]
    T1 --> W1[Worker]
    W1 --> P1[(Postgres)]
  end
  subgraph After
    A2[Order service] --> P2[(Orders and steps)]
    P2 --> W2[Worker]
    W2 --> P2
  end
```

_Figure: The list of finished steps moves next to the data that the steps
change._

## Requirements

- A refund that was accepted reaches an end without a human, even if the
  provider is down for the whole evening. Either every step is done, or the
  steps that were done have been taken back.
- Bram gets his money once, however often we have to ask for it.
- The refund can wait three days for the bank, and no process has to stay alive
  for that.
- A new release doesn't break the refunds that are halfway through.
- We can see which refunds are stuck, and where.

We don't ask for isolation. Between two steps, anyone who looks can see half a
refund. No lock is going to be held for three days.

## How it works

### Start again from the top

A _workflow_ is a process of several steps that has to reach its end even when
the program that runs it doesn't. The program is the weak part. When a worker
dies, it takes along everything it knew: which line it was on, and what the
provider had answered.

You could try to save that position and jump back to it later. Temporal and DBOS
do something simpler, and at first it sounds like a mistake. They run the
function again from its first line.[^temporal-workflows][^dbos-architecture] The
difference is that every finished step has left its result in a table, the _step
log_. When the second pass reaches such a step, the step doesn't run. It hands
over the result from the log, and the function carries on, none the wiser. That
is a _replay_.

Go back to 19:01 on Friday, and give Ines's two calls a log. The refund has its
line, and then the deployment stops the server. After the restart, a worker
begins at the first call again. The refund answers from the log, so Bram doesn't
earn another 11.50. The kitchen call has no line, so it runs, and the kunefe
comes off the ticket. This is Kofi's second idea, with a memory.

The first step without a line in the log is where the old worker died, and from
there on the work is real again. We'll call one refund that goes through all
this a _run_. Each time a worker takes it up from the top is a _pass_.

This asks one thing of you. The function has to be _deterministic_: with the
same input and the same results, it takes the same steps in the same order. An
`if` on the result of a step is fine. An `if` on `time.Now()` isn't, because the
second pass may happen tomorrow. The same goes for a random number, or a query
that reads what the menu costs today. Do those things inside a step. Then the
first answer is in the log, and every later pass gets the same one.

### The step that nobody wrote down

The log takes care of a crash between two steps. It leaves a smaller gap inside
each of them. The provider has returned the money, and the worker dies before it
can write that down.

Look at the log afterwards. The line "return the money" is missing, and it would
be missing in exactly the same way if the provider had never been asked. You
can't tell the two apart from here. Writing the line first doesn't help either,
because then a crash leaves you with a line about money that never moved. The
effect is in one system and the note about it in another, and we are back in
[chapter 0](./premise-and-setup.md).

So the step has to run again, and the other side has to notice. That's what an
_idempotency key_ is for. The caller gives the request a name, and sends the
same name whenever it sends the same request. Stripe, for example, saves the
result of the first request with a given key, and answers a repeat with that
saved result.[^stripe]

Our key is the id of the workflow and the name of the step:
`refund-999963-1/return the money`. It must not be a random value that the step
makes up as it runs. The second pass would make up another one, and to the
provider that is another refund.

```mermaid
sequenceDiagram
  accTitle: A worker dies between the refund and the log
  accDescr: The first worker asks the provider for a refund and is killed before it logs the result. The next worker reads the log, finds no refund there, asks again with the same key, and gets the same refund back.
  participant A as Worker
  participant P as Provider
  participant L as Step log
  participant B as Next worker
  A->>P: refund 11.50, key K
  P-->>A: refund x2
  Note over A: killed
  B->>L: what is done?
  L-->>B: the dish is struck
  B->>P: refund 11.50, key K
  P-->>B: refund x2, as before
  B->>L: money returned: x2
```

_Figure: The step ran twice and the money moved once, because the provider
recognized the key._

Now we can say exactly what a step log promises. **A step can run more than
once. Its result is recorded once, and everything after it sees only that
recorded result.** Whether the effect happens once is up to the system where it
happens. If that is our own database, we can arrange it, because the effect and
the line in the log can share a transaction. Anywhere else, it takes a key and
somebody who honors it.

No product gets around this. Temporal calls a step an activity. Its
documentation says that an activity is observed as completed exactly once but
may be executed several times. For payments it recommends idempotency
keys.[^temporal-activity] Step Functions does promise that a standard workflow
never runs a task more than once, unless you have configured a
retry.[^step-functions] For a refund you would have to configure one, because
otherwise an answer that got lost stays lost.

### No is an answer, and silence isn't

If a step fails, should the workflow try again or give up? That depends on what
you have learned.

| What came back                        | What you know                      | What to do                                   |
| ------------------------------------- | ---------------------------------- | -------------------------------------------- |
| A result                              | It happened                        | Log it and go on                             |
| "This card is closed"                 | It didn't happen, and it won't     | Log the refusal, and undo what came before   |
| A timeout, a broken connection, a 500 | Nothing. It may well have happened | Log nothing, and ask again with the same key |

A _refusal_ is a definite no. It goes into the log like any other result,
because a later pass must not get a different answer and take another path.

The last row is where money gets lost. A timeout looks like a failure, and there
is an `err` in your hand that says so. But the request may have arrived, and
only the answer went missing. Stripe tells its users to treat even a 500 as
indeterminate.[^stripe-errors] If you put the kunefe back on the ticket at that
point, Bram has his money and his dessert again, and this time on purpose.

Asking again doesn't always settle it. Stripe also saves a 500 and repeats it
for the same key,[^stripe] so the run may get the same 500 all day. Then a
person has to look at the provider's side. That's slow, and it's still better
than a guess.

### Take back what you can

Suppose the kitchen has struck the dish, and then the provider says that the
card is closed. Bram isn't getting his money back this way, so he should get his
kunefe. The workflow has to put it back.

Hector Garcia-Molina and Kenneth Salem gave this a name in 1987. A _saga_ is a
long transaction cut into a series of short ones, each with a _compensation_
that takes it back. Either the whole series runs, or the part that ran is
followed by its compensations, newest first.[^sagas] Compensating isn't rolling
back. A cook has seen the ticket change, and will now see it change again. The
authors say as much: a compensation undoes the step's meaning, and the database
need not return to the state it was in.

Some things can't be taken back at all. You can put a dish back on a ticket. To
undo a refund, you'd have to charge Bram's card again, and he might have views
on that.

So the order of the steps matters, and the original code had it wrong. First do
what you can undo. Then do the one thing you can't. After it, allow only steps
that you can repeat until they succeed. The
[handbook's entry on sagas](../../system-design/concurrency-and-transactions/saga.md#the-pivot-step)
calls that middle step the pivot.

```mermaid
stateDiagram-v2
  accTitle: The states of a refund
  accDescr: A refund starts by striking the dish. Then the money is returned, booked, and waits for the bank before the receipt ends it. If the provider refuses, the dish goes back on the ticket and the refund is undone.
  [*] --> Struck: strike the dish
  Struck --> Returned: money returned
  Returned --> Waiting: booked
  Waiting --> Done: receipt sent
  Struck --> Undone: refused, dish put back
  Done --> [*]
  Undone --> [*]
```

_Figure: The only way back leaves before the money does._

## Three solutions

### 1. A status and a job for each step

If the process is short and won't grow, you don't need an engine. Keep a row per
refund with a `status`, and give each step its own kind of job in
[chapter 7's queue](./message-queue.md). Load its tables if you haven't:

```sh
docker compose exec db psql -U delivery -q -f /code/queue/schema.sql
```

The first job, `tell_kitchen`, is queued in the transaction that creates the
row. When a step is done, one statement moves the status and queues the next
step:

```sql
CREATE TABLE dish_refunds (
  order_id  bigint,
  line_no   smallint,
  status    text NOT NULL DEFAULT 'requested' CHECK (status IN
              ('requested', 'kitchen_told', 'money_returned', 'done')),
  refund_id text,
  PRIMARY KEY (order_id, line_no),
  FOREIGN KEY (order_id, line_no) REFERENCES order_items
);

INSERT INTO dish_refunds (order_id, line_no) VALUES (999963, 1);

-- the handler of tell_kitchen commits this, once the kitchen has answered
WITH moved AS (
  UPDATE dish_refunds SET status = 'kitchen_told'
  WHERE order_id = 999963 AND line_no = 1 AND status = 'requested'
  RETURNING order_id, line_no
)
INSERT INTO jobs (kind, payload)
SELECT 'return_money', to_jsonb(moved) FROM moved;
```

```text
INSERT 0 1
```

The condition on the old status does the work. Run the last statement a second
time, as a worker with a lost lease might, and it answers `INSERT 0 0`. The row
has moved on, so no second job is queued. A crash between two steps leaves a job
behind, and some worker picks it up. It may call the kitchen a second time, so
these handlers send a key as well.

This is correct, and for two or three steps I'd stop here. What wears you down
is the growth. The refund's id from the provider needs a column, because the
receipt mentions it. Every compensation needs a status of its own, and so does
"failed while compensating". After a year the process is spread over nine
handlers, and the only complete description of it is in Ines's head. Clean up
before you go on:

```sql
DROP TABLE dish_refunds;
DELETE FROM jobs WHERE kind = 'return_money';
```

### 2. A step log with replay

Here the process is one function again, and it reads from top to bottom. This is
the whole refund, with the error checks and the bodies of two steps shortened.
The full version is in [`refund.go`](./code/flow/refund/refund.go):

```go
func (o Outside) run(ctx context.Context, r *flow.Run) error {
	var dish Dish
	if err := r.Input(&dish); err != nil {
		return err
	}
	_, err := flow.Step(ctx, r, "strike the dish",
		func(ctx context.Context, key string) (string, error) {
			return o.post(ctx, "/kitchen/strike", key, dish)
		})
	...
	r.Undo("put the dish back", func(ctx context.Context, key string) error {
		...
	})
	refundID, err := flow.Step(ctx, r, "return the money",
		func(ctx context.Context, key string) (string, error) {
			return o.post(ctx, "/refunds", key, dish)
		})
	...
	r.NoWayBack()
	_, err = flow.StepTx(ctx, r, "book the refund",
		func(ctx context.Context, tx pgx.Tx) (paymentID int64, err error) {
			...
		})
	...
	if err := flow.Sleep(ctx, r, "wait for the bank", o.Settle); err != nil {
		return err
	}
	_, err = flow.Step(ctx, r, "send the receipt", ...)
	return err
}
```

Underneath are two tables, from [`flow/schema.sql`](./code/flow/schema.sql):

```sh
docker compose exec db psql -U delivery -q -f /code/flow/schema.sql
```

```sql
CREATE TABLE workflows (
  id          text PRIMARY KEY,
  kind        text NOT NULL,
  version     int NOT NULL,
  input       jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'running'
                CHECK (status IN ('running', 'done', 'undone')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((status = 'running') = (finished_at IS NULL))
);

CREATE TABLE workflow_steps (
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  position    int NOT NULL,
  name        text NOT NULL,
  output      jsonb,
  refusal     text,
  finished_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, position),
  UNIQUE (workflow_id, name)
);
```

Notice that `status` doesn't say where the refund is. The log says that, and a
second column that repeats it could only disagree.

**A step** looks in the log first, and that's nearly all there is to it:

```go
func Step[T any](ctx context.Context, r *Run, name string,
	do func(ctx context.Context, key string) (T, error)) (T, error) {
	var out T
	if found, err := r.replay(name, &out); found || err != nil {
		return out, err
	}
	out, err := do(ctx, r.ID+"/"+name)
	return out, r.record(ctx, name, out, err)
}
```

`record` writes a result or a refusal. For any other error it writes nothing and
returns the error. The function gives up, the job fails, and the queue brings it
back later with the delays from chapter 7. So a workflow has no retry logic of
its own.

A run is moved forward by a job that holds only the run's id. As long as the run
is open, there is one such job. We give it a thousand attempts. The queue's
default of ten is used up in about a quarter of an hour. A payment provider can
be down for longer than that. The queue waits an hour at most between two
attempts, so a thousand of them last for about a month.

Two workers can still end up on the same run, when a lease ends too early. Both
may then finish the same step, and both try to insert the same position. The
primary key lets one of them in. The other gets an error and drops its pass, and
whoever comes next reads the winner's result. A step that loses this way has
still run, which is why it had a key.

**`StepTx`** is for steps in our own database. It passes the function a
transaction, and writes the log in it. The refund's row in `payments` and the
line that says "booked" can't come apart, so this step needs no key.

**`Sleep`** writes the time to wake up into the log, as if it were a result.
Then it ends the pass, and the job that woke the run commits together with a new
job that has that time as its `run_at`. This is a _durable timer_. For the next
three days the refund is a few rows on disk. [Chapter 11](./scheduler.md)'s
scheduler isn't needed for it. That one is for work that comes round again, and
this happens once.

**A refusal** that the function returns makes the engine go through what was
registered with `r.Undo`, newest first. Each compensation is a step like any
other, with a key and a line in the log. A crash halfway through the undoing is
therefore nothing special.

`r.NoWayBack()` is the pivot in code. After that line, the engine treats a no
like a timeout: it logs nothing, takes nothing back, and asks again later. If
the mail service turns down our receipt, somebody has to look at the mail
service. It's no reason to give Bram his kunefe back.

#### Starting it once

Bram is on a train. He taps "remove", the request goes out, and the train enters
a tunnel. The app never sees the answer, so it asks again. Now it's our turn to
be the company that gets a repeated request, and it would be a bit rich not to
honor keys ourselves.

The first defense is the workflow's id. It isn't random. It's `refund-999963-1`,
after the order and the line, because one dish can be returned once. `Start`
inserts it with `ON CONFLICT DO NOTHING` and queues a job only if the row is
new.

That holds for a refused refund too. Once `refund-999963-1` is `undone`, asking
for it again starts nothing. Bram's second try, with a card that works, needs an
id of its own, such as `refund-999963-1-2`.

Some requests have no such natural name. If a customer sends the courier a tip
of 2.00 twice, was that generosity or a tunnel? Only the app knows, so it sends
a key with each tap, and we keep the key with our answer:

```sql
CREATE TABLE idempotency_keys (
  key        text PRIMARY KEY,
  request    jsonb NOT NULL,
  response   jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

[`flow.Once`](./code/flow/once.go) inserts the key, does the work, and saves the
response, all in one transaction. A repeat finds the key taken and returns the
saved response. If the first request is still running, the `INSERT` of the
repeat waits. Postgres can't call a key a duplicate before the other transaction
has ended.[^unique] And if the same key arrives with a different request, that's
a bug in the client, and it gets an error.

#### Killing it everywhere

The companies around us are played by a small program,
[`fake-provider`](./code/cmd/fake-provider/main.go). It has a payment provider
and a kitchen that honor keys, and a mail service that doesn't. Start it in a
second terminal, and let Bram tap twice in the first:

```sh
go run ./cmd/fake-provider                       # in the second terminal
go run ./cmd/refund -key user-14571/5d1c
go run ./cmd/refund -key user-14571/5d1c
go run ./cmd/refund -key user-14571/5d1c -line 2
```

```text
refund-999963-1
refund-999963-1
2026/12/28 18:33:01 flow: idempotency key used for another request
exit status 1
```

Then run a worker that kills itself with `SIGKILL` as soon as the provider has
answered. That's the moment from the diagram, after the refund and before the
log:

```sh
go run ./cmd/refund-worker -lease 5s -settle 20s -kill "after /refunds"
```

```sql
SELECT position AS pos, name, output, finished_at::time(0) AS finished
FROM workflow_steps
WHERE workflow_id = 'refund-999963-1'
ORDER BY position;
```

```text
 pos |      name       | output | finished
-----+-----------------+--------+----------
   0 | strike the dish | "x1"   | 15:03:02
```

The money is on its way to Bram, and our database has no idea. Start the worker
again without `-kill`. After five seconds the lease of the dead one ends:

```sh
go run ./cmd/refund-worker -lease 5s -settle 20s
```

Give it half a minute, and run the same query. The next three lines appeared as
soon as the lease ended, and the receipt followed twenty seconds later:

```text
 pos |       name        |               output               | finished
-----+-------------------+------------------------------------+----------
   0 | strike the dish   | "x1"                               | 15:03:02
   1 | return the money  | "x2"                               | 15:03:07
   2 | book the refund   | 1089777                            | 15:03:07
   3 | wait for the bank | "2026-12-28T15:03:27.076437+00:00" | 15:03:07
   4 | send the receipt  | "x3"                               | 15:03:27
```

The provider's terminal shows what it saw. The refund was asked for twice with
one key, and done once:

```text
/kitchen/strike  done      key=refund-999963-1/strike the dish
/refunds         done      key=refund-999963-1/return the money
/refunds         repeated  key=refund-999963-1/return the money
/mail            done      key=refund-999963-1/send the receipt
```

One lucky crash proves little. [`flow/crash.sh`](./code/flow/crash.sh) goes
through ten moments at which a worker can die. For each one it starts a refund,
kills the worker there, and lets a second one finish. Then it asks the outside
world what happened. In each pair, the first number is how often we asked, and
the second is how often something was done. It brings its own provider and
empties the workflow and job tables, so stop yours first:

```sh
flow/crash.sh
```

```text
killed                           kitchen  refunds receipts  booked  status
nothing is killed                    1/1      1/1      1/1       1  done
before the kitchen hears             1/1      1/1      1/1       1  done
after the kitchen, not logged        2/1      1/1      1/1       1  done
kitchen logged                       1/1      1/1      1/1       1  done
after the refund, not logged         1/1      2/1      1/1       1  done
refund logged                        1/1      1/1      1/1       1  done
booked, not committed                1/1      1/1      1/1       1  done
sleep logged, no wake-up yet         1/1      1/1      1/1       1  done
before the receipt                   1/1      1/1      1/1       1  done
after the receipt, not logged        1/1      1/1      2/2       1  done
done, not committed                  1/1      1/1      1/1       1  done
```

Every refund got to its end, and no customer was paid twice. Two rows show a
`2/1`. Those are steps that ran twice and were recognized. Then look for the
`2/2`. The mail service ignores our key, so whoever ordered that food got two
receipts. We knew this would happen, and for a receipt we can live with it. You
have to decide this for each step, and it's much easier for mail than for money.

Try `flow/crash.sh -forget-keys` as well. The provider then ignores keys, and
the row "after the refund, not logged" turns into `2/2`. Our side of the code is
the same in both runs. With `flow/crash.sh -refuse`, the provider refuses every
refund, and the workers die on the way back instead.

### 3. DBOS

[DBOS](https://github.com/dbos-inc/dbos-transact-golang) is this chapter as a
library. It runs inside your program and keeps workflows and steps in Postgres,
with no server of its own.[^dbos-architecture] It exists for several languages.
We tried version 1.11.0 for Go, which is under the MIT license.[^dbos-repo] The
refund looks familiar:

```go
func refundDish(ctx dbos.Context, dish Dish) (string, error) {
	id, err := dbos.GetWorkflowID(ctx)
	...
	refundID, err := dbos.RunAsStep(ctx,
		func(ctx context.Context) (string, error) {
			return post(ctx, "/refunds", id+"/return the money", dish)
		},
		dbos.WithStepName("return the money"), dbos.WithStepMaxRetries(10))
	...
	_, err = dbos.RunAsTransaction(ctx, ds, bookRefund(dish),
		dbos.WithStepName("book the refund"))
	...
	if _, err := dbos.Sleep(ctx, 72*time.Hour); err != nil {
		return "", err
	}
	...
}
```

We cut the wait to two seconds, killed the program at the same moment as before,
and started it again. The provider saw two requests with one key and made one
refund. Then we looked for the log:

```sql
SELECT function_id, function_name,
       convert_from(decode(output, 'base64'), 'UTF8') AS output
FROM dbos.operation_outputs
ORDER BY function_id;
```

```text
 function_id |  function_name   |    output
-------------+------------------+---------------
           0 | strike the dish  | "x1"
           1 | return the money | "x2"
           2 | book the refund  | 1089777
           3 | DBOS.sleep       | 1798472094828
           4 | send the receipt | "x3"
```

You could have drawn that table yourself. Its promises are the ones we made,
too: steps are tried at least once and never run again after they
complete.[^dbos-workflows] A transaction on your own database runs exactly once,
because the checkpoint commits with it.[^dbos-tx] Passing a key to the provider
is still your job.

What you gain is everything we left out: queues with limits, parallel steps,
timeouts, and messages to a waiting workflow. You also gain people who have
already met your bug. Before you adopt it, read how three things work with the
open-source library alone.

First, recovery. A program recovers its own workflows when it starts again. If a
machine is gone for good, someone has to tell another one to take over its
workflows. That's either you or Conductor, the company's control
plane.[^dbos-recovery] In our version the lease does this, because any worker
can take the job.

Second, waiting. A sleeping workflow stays in the memory of its process, and
suspending it is part of the company's Enterprise Extensions.[^dbos-workflows]
For a few thousand refunds that wait three days, that's fine. For a million, ask
what it costs.

Third, giving up. When a step has used its retries, it returns an error. If the
function returns that error too, the workflow ends as `ERROR`, and a restart
doesn't pick it up again. If every try fails at once, the ten retries above are
used up in less than half a minute, because DBOS waits five seconds at most
between two of them.[^dbos-steps] The dish is struck by then, and Bram has no
money. Give the steps that call other companies far more patience:

```go
dbos.WithStepMaxRetries(35), dbos.WithStepMaxInterval(time.Hour)
```

That makes most of a day. Alert on workflows that end as `ERROR` all the same,
and once the cause is gone, rewind them to the step that failed. "Return the
money" has the number 1 in the table above:

```go
dbos.RewindWorkflow[string](ctx, id, dbos.WithRewindStartStep(1))
```

The run then goes on under its old id. DBOS can also fork a workflow, which
sounds much the same, but the copy gets a new id.[^dbos-manage] Here the key is
made from the id, so the fork of a refund could be a second refund.

## Comparison

Here are all three beside Temporal, going by its own documentation:

|                              | Status and jobs         | Step log                | DBOS                      | Temporal                   |
| ---------------------------- | ----------------------- | ----------------------- | ------------------------- | -------------------------- |
| The process is               | spread over handlers    | one function            | one function              | one function               |
| A step on another system     | at least once           | at least once           | at least once             | at least once              |
| A step on your own data      | once, with the status   | once, with the log      | once, with the checkpoint | at least once              |
| Starts with your transaction | yes                     | yes                     | yes, through its queue    | no, use an outbox          |
| Long waits                   | a job with a later time | a job with a later time | in memory, or Enterprise  | timers in the service      |
| Changed code, old runs       | new statuses            | a version on the run    | version or patch          | worker versions or patches |
| Languages in one process     | any                     | Go                      | one per application       | several                    |
| You operate                  | nothing new             | about 400 lines of Go   | a library                 | a service and its database |

DBOS can start a workflow in your transaction if you enqueue it there, and if
its tables are in the same database as yours.[^dbos-methods] Temporal can't put
its history and your `payments` row into one transaction, because they live in
different places. So booking the refund needs a key there as well, and a unique
constraint in your own table will do. The service also needs a database to keep
its history in. PostgreSQL is one of the three it supports for
production.[^temporal-db] It is quite possible to replace a table in Postgres
with Temporal and end up with more tables in Postgres.

## Recommendation

For a single process of two or three steps, use the status and the jobs. Most
backends have one or two of those, and they don't need an engine.

When the flows have compensations, waits, or more than about four steps, use a
library. For Go today I'd take DBOS, with the retries raised as shown above.
Workflow engines are easy to write and hard to finish, and yours will be missing
the feature you need in March. Reading this chapter's version first is time well
spent, though, because then you'll know what the library can't do for you
either.

Use the step log from this chapter if you have a handful of flows and already
run [chapter 7](./message-queue.md)'s queue. Any worker can then pick up any
run, without a control plane. That's our case. If several teams in several
languages share the flows, skip ahead to
[When to leave Postgres](#when-to-leave-postgres).

## Failure modes

The first two can send money that you can't take back. Most of the others only
leave a run standing still.

**The provider forgot your key.** Keys don't live forever. Stripe keeps them for
at least 24 hours and may then remove them, and a request with a removed key
counts as new.[^stripe] Our run keeps asking for a month. On a Friday evening
the provider returns Bram's 11.50, but its answer gets lost. Then the provider
is down for two days. On Sunday our run gets through again, with the same key.
If the provider has removed that key by then, Bram gets a second 11.50. The same
can happen after a weekend on which every worker was down.

So have somebody look at a failing run on the same day. And for a step that
moves money, ask the provider what it has already done before you send an old
key again. You'll build that in exercise 8.

**The code changed under an open run.** A refund sleeps for three days, and you
deploy more often than that. We added a step called "check for abuse" in front
of "return the money", and restarted the worker while one refund was halfway:

```text
flow: the code has changed under an open run:
step 1 is "return the money" in the log and "check for abuse" in the code
```

It stopped, and that was the best it could do. The log has a result at position
1, and the code at that point wants a different step. Without the comparison,
the engine would have tried to pass off the refund's id as the outcome of an
abuse check.

Don't rely on it, though. The engine can only compare what is in the log. If the
old worker died after the provider's answer and before the log, there is no line
to disagree with. The abuse check then runs after the refund, and if it says no,
the dish goes back on the ticket. Only a version prevents that. Keep both
orders, and let the run say which one it follows:

```go
if r.Version >= 2 {
	if err := o.checkForAbuse(ctx, r, dish); err != nil {
		return err
	}
}
```

New runs start with `Version: 2`, and the version is part of the kind of their
jobs. A worker on the old release claims only `refund_dish:1`, so a
`refund_dish:2` stays in the queue until a newer worker comes along. That one
claims both. If you roll the release back, the new runs stand still, and the
second query [below](#observe-it) shows them.

DBOS marks runs with a hash of the workflow code instead, and recovers only
those that match, or lets you branch with a patch.[^dbos-upgrade] Temporal
offers the same two ways, versioned workers and patches.[^temporal-versioning]

Renaming a step is a change too, and the worst kind, because the name is half of
the key that the provider remembers. Leave names alone, even the ugly ones.

What a step sends and what it returns belong to the version as well. A new field
in `Dish` changes the request behind an old key, and Stripe, for one, answers
that with an error.[^stripe]

The `if` can go when this query no longer returns version 1:

```sql
SELECT kind, version, count(*), min(created_at) AS oldest
FROM workflows
WHERE status = 'running'
GROUP BY kind, version;
```

**A decision that isn't in the log.** Somebody writes
`if time.Now().Hour() < 22` around a step. It passes every test, because nobody
runs the tests past ten in the evening. The comparison of names catches it
later, on a run that was unlucky. Everything that can differ between two passes
belongs in a step.

**A run that nobody will wake.** After its last attempt the job is in
`jobs_dead`, and the workflow still says `running`. It will say so for years.
The third query [below](#observe-it) finds these. Once you've fixed the cause,
give the run a new job, and it continues at the step where it stopped:

```sql
INSERT INTO jobs (kind, payload, max_attempts)
SELECT kind || ':' || version, jsonb_build_object('workflow_id', id), 1000
FROM workflows
WHERE id = 'refund-999963-1' AND status = 'running';
```

Yours has ended, so this answers `INSERT 0 0`.

**A compensation that fails.** We have no plan C. The run keeps asking the
kitchen to put the dish back, in the end once or twice an hour, until somebody
has cleared up why it won't or the attempts run out. So keep compensations dull:
one call, with a key, that the other side has no reason to refuse.

**Tables that only grow.** Finished runs and old keys stay until you delete
them. The steps go with their run:

```sql
DELETE FROM idempotency_keys WHERE created_at < now() - interval '7 days';
DELETE FROM workflows WHERE finished_at < now() - interval '1 year';
```

A week is plenty for an app that is trying again. The runs need more thought,
because the finished `refund-999963-1` is also what stops a second refund of the
same kunefe. Keep a run for as long as anybody could ask for it again.

## Observe it

Where are the open runs, and how long have they been there?

```sql
SELECT w.kind, coalesce(s.name, '(not started)') AS last_step, count(*),
       max(now() - coalesce(s.finished_at, w.created_at)) AS longest
FROM workflows AS w
LEFT JOIN LATERAL (
  SELECT name, finished_at FROM workflow_steps
  WHERE workflow_id = w.id
  ORDER BY position DESC
  LIMIT 1
) AS s ON true
WHERE w.status = 'running'
GROUP BY w.kind, last_step
ORDER BY longest DESC;
```

A refund whose last step is "wait for the bank" may sit there for three days. Or
it woke up an hour ago, and the mail service is down. The log looks the same in
both cases, but the job knows the difference:

```sql
SELECT payload ->> 'workflow_id' AS id, kind, attempts, run_at, last_error
FROM jobs
WHERE payload ? 'workflow_id'
  AND (last_error IS NOT NULL OR run_at < now() - interval '1 minute')
ORDER BY attempts DESC, run_at;
```

A row with an error is a run that keeps failing. After a dozen attempts it has
been at it for about an hour, which is a good moment for an alert. A row without
an error is overdue, and no worker wants it. Either they are all busy or gone,
or none of them knows its version.

The third query finds the runs that will never move again, because they are open
and have no job. Alert on every row. If the job was buried, you also see what it
died of:

```sql
SELECT w.id, w.created_at, d.died_at, d.last_error
FROM workflows AS w
LEFT JOIN jobs_dead AS d ON d.payload ->> 'workflow_id' = w.id
WHERE w.status = 'running'
  AND NOT EXISTS (
    SELECT FROM jobs AS j
    WHERE j.payload ->> 'workflow_id' = w.id
  );
```

The last number is about the business more than the machine. If the share of
undone runs rises, something outside has changed its mind:

```sql
SELECT kind, date_trunc('day', finished_at) AS day, count(*) AS ended,
       round(100.0 * count(*) FILTER (WHERE status = 'undone')
             / count(*), 1) AS undone_pct
FROM workflows
WHERE finished_at > now() - interval '7 days'
GROUP BY kind, day
ORDER BY kind, day;
```

## When to leave Postgres

It's unlikely to be the load. A step costs one small insert. DBOS puts it at
1,000 workflows or steps per second for each vCPU of the database, as a rule of
thumb.[^dbos-architecture] It has an interest in a high number, but you could
divide it by a hundred. The platform in this book takes about two orders a
minute.

Leave when the engine itself becomes the project:

- Workflows wait for people or for each other, run branches in parallel, and
  have to be cancelled halfway. Each of these is a weekend's work, and together
  they are somebody's product.
- Several teams write flows in several languages. Temporal lets a workflow in
  one language call activities in another.[^temporal-activity]
- A run has thousands of steps. Ours reads the whole log at the start of each
  pass. Temporal has a limit too, at 51,200 events or 50 MB of history for a
  run.[^temporal-limits]
- Someone from support has to look into a run, and SQL isn't the tool for them.

If the flows only need features, go to DBOS. If they cross teams and languages,
go to Temporal, and budget for running it. Either way you can move one kind of
workflow at a time. Start the new runs over there, and leave the old ones to
finish here. Keep the start in your own transaction, as a job that starts the
workflow on the other side under the id you already have. The steps can move as
they are, because they were written to be run twice.

## Cheat sheet

| You want to                      | Do this                                                              |
| -------------------------------- | -------------------------------------------------------------------- |
| Start a run once                 | An id from the business, `ON CONFLICT DO NOTHING`, the job beside it |
| Survive a crash                  | Run the function again, and let finished steps answer from the log   |
| Change another system once       | The same idempotency key on every attempt                            |
| Change your own data once        | Commit the change with the line in the log                           |
| React to a timeout               | Ask again with the same key                                          |
| React to a clear no              | Log the refusal, then compensate, newest first                       |
| Order the steps                  | What you can undo, then what you can't, then what you can repeat     |
| Wait for days                    | Log the time to wake up, and queue a job for it                      |
| Use the time, chance, or a query | Inside a step                                                        |
| Change the steps                 | Raise the version, and keep the old order for old runs               |
| Answer a repeated request        | Save the response with the key, in the transaction of the work       |
| Find what is stuck               | Jobs with an error or overdue, and open runs that have no job        |

## Self-check

Answers are in [appendix A](./solutions.md).

1. A worker dies after the provider's answer and before the log. How does the
   next worker know that the refund has already happened?
2. "Return the money" times out. Why doesn't the workflow run its compensation?
3. Why does "book the refund" need no idempotency key?
4. The key could be a UUID that the step creates and sends. What goes wrong?
5. You rename the step "return the money" to "refund the customer", and change
   nothing else. What happens to a run that has already logged it? And to one
   that died after the provider's answer, just before it could log it?

## Exercises

The first two need the refund of the kunefe. If `flow/crash.sh` has emptied the
tables, make it again before you start.

1. **Easy.** Bram also wants to return the doner plate, which is line 3. Send
   the request with the key he used for the kunefe, and then with a new one.
   Explain both answers.
2. **Easy.** Write a query that shows how long each step of `refund-999963-1`
   took, counted from the end of the one before. Which step is the slowest, and
   does that worry you?
3. **Easy.** Start the provider with `-refuse`, and request a refund for the
   cheese pide, line 2. Read the log of that run from top to bottom, and find
   the line that keeps a second pass from asking the provider again.
4. **Medium.** Run `flow/crash.sh -forget-keys`, and compare it with the output
   in this chapter. Which rows changed? Why is `booked` still 1 everywhere?
5. **Medium.** This went out in a release. Say which run it breaks, and when.
   Then repair it.

   ```go
   if time.Now().Hour() < 22 {
   	if err := o.callTheKitchen(ctx, r, dish); err != nil {
   		return err
   	}
   }
   ```

6. **Medium.** Kofi is tired of retries in the log, so he changes `post` to
   return `flow.Refuse("timeout")` when the provider doesn't answer in time.
   Write down, step by step, how Bram ends up with his money and his kunefe.
   Then change it back, and tell him why.
7. **Hard.** Finance wants a new step, "tell finance", between booking and the
   wait. Start a refund with the current code and let it fall asleep. Then add
   the step so that the sleeping run finishes in the old order and new ones use
   the new order. Prove both with SQL.
8. **Hard.** The provider now forgets a key after a day. Add an endpoint to
   `fake-provider` that lists the refunds of an order, and make "return the
   money" look there before it asks. Which gap does this close, and which one
   stays open?

## Mini-project

Build the refund from request to receipt. The app sends
`POST /orders/999963/lines/1/refund` with an `Idempotency-Key` header, and gets
the workflow's id back. A second endpoint shows the state of a refund in words
that Ruben could read to a customer on the phone.

Then add what the real thing needs. The refund has to be refused if the order
has already been delivered. The restaurant's money for the dish has to be taken
off its next payout, and that has to be undone if the provider refuses. Decide
where each of these goes in the order of steps, and write one sentence for each
on why it goes there.

Write a script that kills the worker at every step of your new flow. You're done
when it leaves only runs that are `done` or `undone`, and one refund per dish at
the provider. This query should return nothing, as long as no order has two
dishes at the same price:

```sql
SELECT order_id, amount, count(*)
FROM payments
WHERE kind = 'refund' AND created_at > '2026-11-28'
GROUP BY order_id, amount
HAVING count(*) > 1;
```

As a stretch, make refunds above 25.00 wait until Ruben has approved them. The
run must not keep a worker while it waits.

## Sources

[^temporal-workflows]:
    Temporal Technologies,
    [_Temporal Workflow_](https://docs.temporal.io/workflows), Temporal
    documentation, 2026.

[^step-functions]:
    Amazon Web Services,
    [_Choosing workflow type in Step Functions_](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html),
    AWS Step Functions Developer Guide, 2026.

[^dbos-architecture]:
    DBOS, [_DBOS Architecture_](https://docs.dbos.dev/architecture), DBOS
    documentation, 2026.

[^stripe]:
    Stripe,
    [_Idempotent requests_](https://docs.stripe.com/api/idempotent_requests),
    Stripe API reference, 2026. The text describes version 1 of the API.

[^stripe-errors]:
    Stripe,
    [_Advanced error handling_](https://docs.stripe.com/error-low-level), Stripe
    documentation, 2026.

[^temporal-activity]:
    Temporal Technologies,
    [_Activity Definition_](https://docs.temporal.io/activity-definition),
    Temporal documentation, 2026.

[^sagas]:
    Hector Garcia-Molina and Kenneth Salem,
    [_Sagas_](https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf),
    ACM SIGMOD, 1987.

[^unique]:
    PostgreSQL Global Development Group,
    [_Index Uniqueness Checks_](https://www.postgresql.org/docs/18/index-unique-checks.html),
    PostgreSQL 18 Documentation, 2025.

[^dbos-repo]:
    DBOS,
    [_DBOS Transact for Go_](https://github.com/dbos-inc/dbos-transact-golang),
    README and license, version 1.11.0, 2026.

[^dbos-workflows]:
    DBOS,
    [_Workflows_](https://docs.dbos.dev/golang/tutorials/workflow-tutorial),
    DBOS documentation for Go, 2026.

[^dbos-tx]:
    DBOS,
    [_Transactions and Datasources_](https://docs.dbos.dev/golang/tutorials/transaction-tutorial),
    DBOS documentation for Go, 2026.

[^dbos-steps]:
    DBOS, [_Steps_](https://docs.dbos.dev/golang/tutorials/step-tutorial), DBOS
    documentation for Go, 2026.

[^dbos-manage]:
    DBOS,
    [_Workflow Management_](https://docs.dbos.dev/golang/tutorials/workflow-management),
    DBOS documentation for Go, 2026.

[^dbos-methods]:
    DBOS,
    [_DBOS Methods & Variables_](https://docs.dbos.dev/golang/reference/methods),
    DBOS documentation for Go, 2026.

[^dbos-recovery]:
    DBOS,
    [_Workflow Recovery_](https://docs.dbos.dev/production/workflow-recovery),
    DBOS documentation, 2026.

[^dbos-upgrade]:
    DBOS,
    [_Upgrading Workflow Code_](https://docs.dbos.dev/golang/tutorials/upgrading-workflows),
    DBOS documentation for Go, 2026.

[^temporal-versioning]:
    Temporal Technologies,
    [_Versioning in the Go SDK_](https://docs.temporal.io/develop/go/workflows/versioning),
    Temporal documentation, 2026.

[^temporal-db]:
    Temporal Technologies,
    [_Persistence_](https://docs.temporal.io/temporal-service/persistence),
    Temporal documentation, 2026.

[^temporal-limits]:
    Temporal Technologies,
    [_Workflow Execution limits_](https://docs.temporal.io/workflow-execution/limits),
    Temporal documentation, 2026.

## Further reading

- Hector Garcia-Molina and Kenneth Salem's _Sagas_, cited above. Eleven pages
  from 1987, and still the clearest account of what compensation can and can't
  do.
- Pat Helland,
  [_Life beyond Distributed Transactions: an Apostate's Opinion_](https://www.cidrdb.org/cidr2007/papers/cidr07p15.pdf),
  CIDR, 2007. On living with at-least-once messages, by someone who spent years
  on distributed transactions and then changed his mind.
- The
  [Temporal documentation on workflow definitions](https://docs.temporal.io/workflow-definition).
  Its section on deterministic constraints is useful whichever engine you use.
