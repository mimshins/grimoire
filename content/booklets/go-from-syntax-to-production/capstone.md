---
title: One order
summary:
  Bram's dinner goes through every part of Dispatch while you break four things
  on purpose, and Marit's crontab gets its ending.
type: open
status: reviewed
tags: [go, architecture, reliability]
last-verified: 2026-12-30
chapter: 30
terms: {}
---

# One order

It's Tuesday 12 January, 18:40, and Bram Visser is hungry again. He has ordered
two cheese pides and a kunefe from Quiet Table 1644, for 38.50 euros, and added
a tip of five. The food has been on Selma's counter for two minutes.

You have met this order in nearly every chapter, one slice at a time. Now you
run all of it, on your own machine, from the counter to Bram's door and on to
Wim's payday. On the way you'll break it four times:

```mermaid
flowchart LR
  accTitle: One order's way through Dispatch, and the four breaks
  accDescr: The worker sends offers through Postgres, and a courier's phone accepts and sends positions through dispatchd. The customer's browser follows the stream of dispatchd. Break 1 runs a second worker and kills the first, break 2 is a courier answering for another, break 3 locks a table in Postgres, and break 4 restarts dispatchd.
  K[Selma's counter] --> P[(Postgres)]
  W["dispatch-worker<br/>break 1: run it twice"] <--> P
  C["Couriers' phones<br/>break 2: someone else's offer"] --> D["dispatchd<br/>break 4: restart"]
  D <--> P
  P -.- L["break 3:<br/>a locked table"]
  D -->|stream| B[Bram's phone]
```

_Figure: The server and the worker never talk to each other. All they share is
in Postgres, and most of this chapter follows from that._

There is hardly a new idea in this chapter. Where you'd like to know why
something is the way it is, the links lead back.

## Start all of it

You need Go, Docker, and `curl`. Everything runs in one terminal, in the book's
`code` directory. First comes an empty database, as in
[chapter 18](./databases.md#a-database-on-your-desk). The first line throws away
what earlier chapters left in it:

```sh
docker compose down -v
export PG_PORT=55433
export DATABASE_URL="postgres://dispatch:dispatch@127.0.0.1:$PG_PORT/dispatch"
docker compose up -d --wait
```

Then the three programs, in a directory of their own:

```sh
bin=$(mktemp -d)
go build -o "$bin/" ./dispatch/cmd/...
export PATH="$bin:$PATH"
```

And the settings. The clock is set to our Tuesday evening, and an offer lives
for ten minutes instead of 45 seconds, since you'll be reading along:

```sh
export DISPATCH_CLOCK_START=2027-01-12T18:40:00Z
export DISPATCH_CLOCK_EPOCH=$(date +%s)
export DISPATCH_OFFER_TTL=10m DISPATCH_TELEMETRY=none
export DISPATCH_STAFF_TOKEN=local-staff-token-not-a-secret
export DISPATCH_TOKEN=$DISPATCH_STAFF_TOKEN
dispatchd 2>"$bin/server.log" & server=$!
sleep 2
cat seed.sql seed-access.sql | docker compose exec -T postgres \
  psql -q -U dispatch -v ON_ERROR_STOP=1 -1 -f - >/dev/null
```

If something complains, look into `$bin/server.log`. A server from an earlier
chapter may still have port 8080. `dispatchd` made its tables when it started,
and the last command filled them with 320 couriers and one waiting order. Ask
who would get it:

```sh
$ dispatchctl orders offer --order 1048211 --dry-run
```

```text
OFFER  ORDER    COURIER  METERS  EXPIRES
0      1048211  212      30      Tue 18:50:03
0      1048211  217      481     Tue 18:50:03
0      1048211  206      483     Tue 18:50:03
dry run: nothing was changed
```

That took a moment, and a good part of this book. The command line is from
[chapter 19](./command-line-and-config.md), and the server behind it from
[chapter 17](./http-servers-and-clients.md). Two modules that don't know each
other were asked who is on duty and where everybody is, through a small
interface that belongs to the one who asks ([chapter 24](./architecture.md)).
The answers were sorted by distance with `cmp.Or`, as in
[chapter 2](./slices-maps-strings.md), and the table was printed by one generic
function for all kinds of rows ([chapter 5](./generics.md)). Wim is 30 meters
from the counter. Nothing has been saved yet, which is why the offers have no
numbers.

## Three phones buzz

Offers are sent by `dispatch-worker`. Its predecessor was a Python script that
looked for a file called `running.txt` before it did anything, because two of it
at the same time sent everything twice.

### Break 1: run it twice

So run two of them at the same time:

```sh
dispatch-worker 2>"$bin/worker1.log" & first=$!
dispatch-worker 2>"$bin/worker2.log" & second=$!
sleep 2
grep 'offers sent' "$bin"/worker?.log | sed 's/.*INFO/.../'
docker compose exec -T postgres psql -U dispatch -c \
  "SELECT id, courier_id, status FROM offers WHERE order_id = 1048211"
```

```text
...","msg":"offers sent","count":3}
 id | courier_id | status
----+------------+--------
  1 |        212 | open
  2 |        217 | open
  3 |        206 | open
(3 rows)
```

One worker sent the offers and the other found nothing to do. If both find the
order in the same moment, a lock decides.
[Before it writes an offer](./code/dispatch/internal/offers/postgres/postgres.go),
a worker locks the row of the order. The second one waits, looks for open
offers, and finds them. It's the check and the write under one lock from
[chapter 9](./sync-and-memory-model.md), only that the lock lives in Postgres,
where both processes can see it.

Now kill the first one, the rude way, so that it can't clean up:

```sh
kill -9 "$first"
```

The script would have left its `running.txt` behind, and nobody would have
gotten an offer until someone deleted it. A lock in Postgres ends with the
connection that holds it. There is nothing to delete, and the second worker
hasn't noticed.

### Break 2: answer for somebody else

Three phones have buzzed. Sign in as Wim, who is courier 212, and as courier
217, who is a little further away and would like the order too. Then let 217
accept Wim's offer, let Wim accept it, and let 217 try with an offer of her own:

```sh
WIM=$(DISPATCH_PIN=482915 dispatchctl session start --courier 212)
JET=$(DISPATCH_PIN=271828 dispatchctl session start --courier 217)
DISPATCH_TOKEN=$JET dispatchctl offers accept --offer 1
DISPATCH_TOKEN=$WIM  dispatchctl offers accept --offer 1
DISPATCH_TOKEN=$JET dispatchctl offers accept --offer 2
```

```text
dispatchctl offers accept: 404 Not Found: accept offer 1: not found
ORDER    RESTAURANT   STATUS    COURIER  FOOD       TIP       TRACKING
1048211  Quiet Table  assigned  212      38.50 EUR  5.00 EUR
dispatchctl offers accept: 409 Conflict: accept offer 2: order was taken
```

These are two different ways to say no. Offer 1 isn't hers, so for her it
doesn't exist, and she learns nothing about it
([chapter 25](./security.md#whose-offer-is-it)). Offer 2 is hers, and she was
too late. She's told so, because it's true and she can do something about it,
like cycling on.

Each of these errors began as a value deep in a repository, was wrapped with
`%w` on the way up, and became a status only at the edge, in the `httpapi`
package of its module ([chapter 4](./errors.md)).

If Wim's phone loses the answer and he taps again, he gets the same order again
and no error. In [chapter 17](./http-servers-and-clients.md) that was still a
409, and exercise 7 there is the repair.

## A dot on the way to Bram

Bram has a link, and the link has a map. Open the stream behind it, let Wim send
a position, and leave it running:

```sh
track=http://127.0.0.1:8080/track/K7QXN2M4RVH8C5TWY3PDA6JZBE
curl -sN "$track/events" >"$bin/bram1.txt" & bram=$!
at() {
  curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $WIM" \
    -d "{\"lat\":$1,\"lng\":$2}" http://127.0.0.1:8080/couriers/212/positions
}
at 52.0913 5.1216
```

```text
204
```

### Break 3: Postgres is there, and doesn't answer

Databases rarely go down. They get slow, or somebody opens a transaction in a
terminal and goes to lunch. Be that person for eight seconds, and let Bram
reload his page meanwhile:

```sh
docker compose exec -T postgres psql -q -U dispatch -c \
  "BEGIN; LOCK TABLE orders; SELECT pg_sleep(8); COMMIT" >/dev/null & lunch=$!
sleep 1
curl -sS -H 'X-Request-ID: bram-reloads' \
  -w '\n%{http_code} after %{time_total} s\n' "$track"
curl -s -o /dev/null -w 'ready: %{http_code}\n' http://127.0.0.1:8080/readyz
wait "$lunch"
grep bram-reloads "$bin/server.log" | grep ERROR | cut -d, -f2- | tr , '\n'
```

```text
{"error":"this took too long"}
504 after 5.002429 s
ready: 204
"level":"ERROR"
"msg":"request failed"
"request_id":"bram-reloads"
"error":"timeout: context deadline exceeded"}
```

Bram had to wait for five seconds and got a sentence. The log has the same
request with its real reason, and the ID leads from one to the other
([chapter 20](./logs-metrics-traces.md)). The five seconds are a deadline in a
`context` that the handler passed on to the query, so when time was up, pgx
stopped waiting too ([chapter 10](./context-and-patterns.md)). Without it, Bram
would have been the first of many requests that hold a connection each, and the
pool has ten.

Look at the line in the middle. `/readyz` asks Postgres for a sign of life, and
Postgres is alive. It's one table that nobody can read. Taking the server out of
service wouldn't have helped, since the next one has the same database
([chapter 29](./building-shipping-running.md#alive-is-one-question-ready-is-another)).
But Bram was alone. With ten customers waiting like him, the question itself
would have had to wait for a connection.

### Break 4: restart it in the middle of dinner

This is what the old Node process couldn't take. Stop the server while Bram is
watching, and ask it two questions on its way out:

```sh
kill -TERM "$server"
sleep 1
curl -s -o /dev/null -w 'ready: %{http_code}\n' http://127.0.0.1:8080/readyz
curl -s -o /dev/null -w 'alive: %{http_code}\n' http://127.0.0.1:8080/healthz
wait "$server"; echo "server ended with $?"
wait "$bram"; echo "stream ended with $?"
cat "$bin/bram1.txt"
```

```text
ready: 503
alive: 204
server ended with 0
stream ended with 0
retry: 2000

id: 61
event: position
data: {"at":"2027-01-12T18:40:05.701073Z","lat":52.0913,"lng":5.1216}
```

It isn't ready any more, so a proxy would send new customers elsewhere, and it's
still alive, so nobody has to kill it. For five seconds it goes on serving. Then
it ends each stream properly, and itself
([chapter 29](./building-shipping-running.md#the-proxy-has-to-hear-it-first)).

The browser on Bram's phone reconnects by itself and says which event it saw
last.[^sse] We have no browser here, so do it by hand. Start a new server,
connect with the last ID, and let Wim ride the rest of the way:

```sh
dispatchd 2>>"$bin/server.log" & server=$!
sleep 2
last=$(sed -n 's/^id: //p' "$bin/bram1.txt" | tail -1)
curl -sN -H "Last-Event-ID: $last" "$track/events" >"$bin/bram2.txt" & bram=$!
at 52.0975 5.1290
sleep 2
DISPATCH_TOKEN=$WIM dispatchctl orders delivered --order 1048211
wait "$bram"
cat "$bin/bram2.txt"
```

```text
204
ORDER    RESTAURANT   STATUS     COURIER  FOOD       TIP       TRACKING
1048211  Quiet Table  delivered  212      38.50 EUR  5.00 EUR
retry: 2000

id: 62
event: position
data: {"at":"2027-01-12T18:40:20.83874Z","lat":52.0975,"lng":5.129}

event: delivered
data: {}
```

The stream goes on where it stopped, on a server that has never heard of Bram.
Nothing about him was in the old one's memory. All it takes is a number that he
brings along and a table with positions
([chapter 17](./http-servers-and-clients.md#a-stream-you-can-lose)).

The kunefe arrived warm. It's the only claim in this book that we can't test.

## Fifty people reloading

One customer proves little about load, so here are fifty at once, who reload the
page five thousand times between them:

```sh
time curl -s --parallel --parallel-max 50 -o /dev/null \
  -w '%{http_code} %{time_total}\n' "$track?n=[1-5000]" >"$bin/load.txt"
cut -d' ' -f1 "$bin/load.txt" | sort | uniq -c
cut -d' ' -f2 "$bin/load.txt" | sort -n |
  awk '{t[NR] = $1 * 1000}
    END {print "median", t[int(NR/2)], "ms, 99th", t[int(NR*0.99)], "ms"}'
```

```text
real	0m0.473s
user	0m0.102s
sys	0m0.178s
5000 200
median 1.675 ms, 99th 6.109 ms
```

All five thousand got an answer, in half a second. That's about ten thousand a
second, for a city where fifty people look at their map at the same time on a
Friday.

Read the first number before the others. A refusal is fast, and a server that
refuses everything has a wonderful median. And don't read too much into the
rest. Client, server, and database share one Apple M4 Pro here, with four cores
for the server, the network is imaginary, and all five thousand ask for the same
row. What it's good for is a second run, after you've changed something. If the
two differ, take [chapter 22](./fuzzing-benchmarks-synctest.md) to find out
whether you can believe it, and [chapter 27](./profiling-and-performance.md) to
find out why.

## Monday

A courier is paid on the Monday after. Nobody wants to wait that long, so move
the clock:

```sh
kill -TERM "$second" "$server"
wait "$second" "$server"
export DISPATCH_CLOCK_START=2027-01-18T06:00:00Z
export DISPATCH_CLOCK_EPOCH=$(date +%s)
dispatchd 2>>"$bin/server.log" & server=$!
dispatch-worker 2>"$bin/worker3.log" & worker=$!
sleep 3
dispatchctl payouts show --week 2027-01-11 | awk 'NR == 1 || $1 == 212'
dispatchctl payouts run --week 2027-01-11 --json | grep created
```

```text
COURIER  DELIVERIES  FEES       TIPS      TOTAL
212      1           4.02 EUR   5.00 EUR  9.02 EUR
	"created": 0,
```

The worker saw that a week had ended, and wrote down what it owes. For Wim's
ride to Bram that's a fee of 4.02, with the distance in it, and the five euros,
all of them. They are whole cents with a currency, in a library that began as a
package here and has users now ([chapter 13](./publishing-a-library.md)).

The last command asked for the same week once more and created nothing. Courier
and week are
[a key in the table](./code/dispatch/internal/payouts/postgres/postgres.go), and
a second payday runs into it. You can press the button as often as you like.

## What we hired

In [chapter 0](./premise-and-setup.md) we wanted to be able to say, by the end,
what each dependency was hired for. This is all of them, from
[`dispatch/go.mod`](./code/dispatch/go.mod):

| Dependency               | What hurt without it                                    | Chapter |
| ------------------------ | ------------------------------------------------------- | ------- |
| pgx                      | `database/sql` hid what Postgres can do, and its errors | 18      |
| OpenTelemetry, 8 modules | One slow request, three processes, and no thread        | 20      |
| `golang.org/x/crypto`    | Argon2id isn't in the standard library                  | 25      |
| go-cmp                   | "got" and "want", 40 lines each, one field different    | 21      |
| `example.com/money/v2`   | It's ours. Two teams were adding up cents separately    | 13      |
| govulncheck, staticcheck | Tools. They check the code and never run in it          | 12, 7   |

Behind them stand eighteen more modules that we didn't choose and have to update
all the same. But look into the files that we ship:

```sh
$ for p in dispatchd dispatch-worker dispatchctl; do
    echo "$p $(go version -m "$bin/$p" | grep -c '^[[:space:]]*dep')"
  done
```

```text
dispatchd 24
dispatch-worker 24
dispatchctl 0
```

`dispatchctl` has no dependency at all, apart from Go. Ruben's laptop runs a
program that nobody but us and the Go team has written.

That was the last thing we need the programs for, so clean up:

```sh
kill -TERM "$worker" "$server"
wait "$worker" "$server"
docker compose down -v
rm -r "$bin"
```

It's just as telling who isn't on the list. There is no router, no logging
library, no framework for the command line or for tests, and nothing that wires
the parts together. We tried one of each, and the chapters say where they would
earn their place. In a program of 4,800 lines, they didn't.

## What we'd do differently

**Sign-in on the first day.** Dispatch ran for two months on the honor system,
until Joost mistyped a number. The repair took three tables and one changed
argument, and it could have been there in November.

**A smaller cut.** Taking the service apart in January was right for payouts and
for tracking. We'd leave the rest in one package until it hurts. The new
structure made one query slower than the mess had ever been, and we had to find
[that](./architecture.md#the-bill) out with a stopwatch.

**Offers in the database from the start.** We kept them in memory for five
weeks, with a goroutine for each, because it was fun. We learned a lot about
channels. Then we deployed at dinner time.

**Fewer interfaces.** Some of ours still have one implementation and a fake that
says yes. You'll recognize them when you read the code.

And some things are simply open. A tracking link works forever. A PIN can only
be changed by somebody with access to the database, and there's no limit for
strangers who try to sign in from one address. It all runs behind a proxy that
we have described and you haven't seen. If this were your service, that's where
your next week would go.

## The crontab

Marit's crontab has been empty since Monday 4 January, when the payout script
was the last to go. She had expected to feel something. She printed it, all four
years of it, and it was three lines.

The Node process was stopped in December, at eleven in the morning, by somebody
who was fully awake.

When Ines cleared out the old server she found a `running.txt`. It was from the
last day on which the script had made the offers. It must have crashed that day,
and it would have refused to start the next morning, except that nobody needed
it any more. The file had been standing guard over nothing for weeks. She
deleted it and told Kofi, and Kofi asked what it was.

On Wednesday 13 January, at ten past four in the morning, nobody wrote a message
to the team.

## Cheat sheet

| When it's 18:40 and something is wrong   | Look here first                                   |
| ---------------------------------------- | ------------------------------------------------- |
| A customer sends a screenshot            | The request ID, then the log line that has it     |
| Everything is slow, and nothing is down  | What the requests wait for, before any profile    |
| Two people got the same thing            | The check and the write: are they under one lock? |
| Somebody saw what isn't theirs           | Where the handler got the caller's identity       |
| A deploy cuts people off                 | How long between "not ready" and the closed port  |
| You don't know which version is running  | `go version -m`, on the file itself               |
| You don't know if it's safe to try again | Is there a key that a second try would run into?  |

## Self-check

1. Two workers ran at the same time, and no courier got two offers for one
   order. Which line of defense did that, and which second one is behind it in
   the schema?
2. Why did courier 217 get a 404 for offer 1 and a 409 for offer 2?
3. During the third break, `/readyz` answered as if nothing were wrong. What
   would have happened in production if it had said 503?
4. The new server had never seen Bram. What did it need to continue his stream,
   and from where did it get it?
5. `go.mod` names staticcheck. Why isn't it in any of the three programs, and
   how can it still change what is in them?

## Exercises

Solutions are in [appendix A](./solutions.md). Start the platform again for
them, on Tuesday. Exercise 3 needs an order that Wim has accepted, and exercise
6 one that nobody has.

1. **Easy.** Bram calls. His map has been frozen for five minutes. You may look
   at the log, at Postgres, and at the output of `dispatchctl`. What do you look
   at first, and which three causes from this chapter can you tell apart with
   it?
2. **Medium.** Go through the routes that change something, and send each
   request twice. Which second answers are the same as the first, which are
   errors, and which quietly do it again? Decide for each whether a phone may
   repeat it without asking.
3. **Medium.** This script should follow an order across restarts. It loses a
   position now and then. Find out which, and repair it.

   ```sh
   last=0
   while true; do
     curl -sN -H "Last-Event-ID: $((last + 1))" "$track/events" >part.txt
     last=$(sed -n 's/^id: //p' part.txt | tail -1)
     cat part.txt
     grep -q '^event: delivered' part.txt && break
     sleep 1
   done
   ```

4. **Medium.** Somebody configured the proxy to send traffic to every server
   whose `/healthz` answers, and the supervisor to restart every server whose
   `/readyz` says 503. Describe a deploy at 18:40 under these rules, second by
   second. Then repair them.
5. **Hard.** Dispatch gets three servers and two workers, and Postgres gives it
   40 connections. Choose the size of the pools. Then add a rolling deploy to
   your calculation, one server at a time, the new one started before the old
   one stops, and choose again.
6. **Hard.** Run the platform with a third worker that is a day ahead, by giving
   it another clock. What does it do to the offers, and what to the payouts?
   Which of our rules trust the clock of a single machine, and where would you
   ask Postgres for the time instead?

## Sources

Nearly everything here is our own code and its output, taken on 30 December 2026
with Go 1.27.5 on an Apple M4 Pro. The sources for how and why are in the
chapters it links to.

[^sse]:
    WHATWG,
    [_HTML Living Standard_](https://html.spec.whatwg.org/multipage/server-sent-events.html),
    section "Server-sent events", read on 30 December 2026.

## Further reading

- The Go Authors, [_Go Wiki_](https://go.dev/wiki/). Uneven, and full of things
  that nobody wrote down elsewhere. Start with
  [_Code Review Comments_](https://go.dev/wiki/CodeReviewComments).
- The Go Authors, [_The Go Blog_](https://go.dev/blog/). When the language
  changes, this is where the reasons are.
- The standard library itself. You can read it now. `net/http/server.go` is long
  and friendly, `slices/slices.go` is short, and `go doc -src slices.Clip` shows
  you that some famous functions have a single line.
- The other booklet about this company,
  [_All You Need Is Postgres_](../all-you-need-is-postgres/README.md). The same
  city and the same people, seen from the database.
