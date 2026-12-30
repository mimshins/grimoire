---
title: Building, shipping and running
summary: >-
  The way from a merged change to a courier's phone: checks, a small image, a
  polite shutdown, ways to replace a running version, and the way back.
type: open
status: reviewed
tags: [go, deployment, containers, operations]
last-verified: 2026-12-30
chapter: 29
terms:
  proxy: "#what-stands-in-production"
  registry: "#what-stands-in-production"
  staging: "#what-stands-in-production"
  digest: "#what-stands-in-production"
  image: "#what-stands-in-production"
  multi-stage build: "#one-file-in-an-almost-empty-box"
  distroless: "#one-file-in-an-almost-empty-box"
  time/tzdata: "#five-oclock-in-a-city-it-has-never-heard-of"
  health check: "#alive-is-one-question-ready-is-another"
  readiness: "#alive-is-one-question-ready-is-another"
  graceful shutdown: "#thirty-seconds-to-say-goodbye"
  draining: "#the-proxy-has-to-hear-it-first"
  rolling deployment: "#rolling-one-server-at-a-time"
  blue-green deployment: "#blue-green-two-of-everything"
  canary release: "#canary-a-few-couriers-first"
  feature flag: "#flags-shipped-but-switched-off"
  expand and contract: "#two-versions-one-database"
  rollback: "#the-way-back"
---

# Building, shipping and running

## TL;DR

- Build one image, once, from a commit that passed every check. Every
  environment runs that image, and only the configuration differs.
- Start the program directly, without a shell around it, or it may never hear
  SIGTERM. When it does, it should say that it's leaving, go on serving for a
  few seconds, and only then close the door.
- Replace one server at a time by default. A canary needs enough traffic to show
  something, and blue-green needs two of everything. For a risky feature, a flag
  does more than either.
- Unless a release stops everything first, two versions share one database while
  it runs. Add first, remove weeks later, and never rename.
- Decide how to go back before you go forward. Then stay and watch for a quarter
  of an hour.

## Forty maps at five to seven

On Thursday 17 December, at 18:55, Ines deployed a fix to a log message. Forty
customers were watching a courier on a map at that moment. All forty maps froze.
Ruben on the support line had nine calls by seven o'clock, and the kindest of
them asked if the courier was all right.

It shouldn't have happened. Earlier that month a deploy had cut off one of
Marit's commands, and since then the server had shut down politely. It told its
event streams to end, waited for open requests, and left. There was a test. On
Ines's laptop you could press Ctrl+C and watch every stream close at once.

We put the evening back together with forty copies of `curl` and a container. In
those days a deploy was little more than `docker stop`:

```text
docker stop took 10216 ms
exit code 137
     40 exit 18
```

The last line counts how the `curl` commands ended, and 18 means that the answer
broke off in the middle. The program was asked to stop, it took ten seconds, and
nothing in its log says that it noticed. `docker stop` sends SIGTERM and waits.
After ten seconds, unless you've set another time, it sends SIGKILL, which no
program can handle.[^docker-stop] Exit code 137 is 128 plus 9, and 9 is SIGKILL.

So who got the SIGTERM? The container didn't start our program. It started a
script:

```sh
#!/bin/sh
export DISPATCH_ADDR=:8080
/dispatchd
echo "dispatchd ended with $?"
```

A signal to a container goes to its first process, and that was the shell. The
shell was waiting for `dispatchd` to finish, and passing messages on isn't in
its job description. It didn't die of the signal either. Linux ignores a signal
to the first process of a container unless that process has asked for
it.[^docker-pid1] For ten seconds everybody waited for everybody. Then the
kernel removed the lot.

One word repairs the script. With `exec /dispatchd` the shell is replaced by the
program, and there's nobody left in between. The better repair is to have no
script, because a Go program needs no preparation. In a Dockerfile, write
`ENTRYPOINT ["/dispatchd"]` with the brackets. Without them Docker starts a
shell for you, and its manual warns that your program then won't receive the
signal.[^docker-entry] The same forty streams, without the script, before we
added the drain:

```text
docker stop took 154 ms
exit code 0
     40 exit 0
```

Fixing it took a minute. What bothered Ines was that every part had been tested,
and that the thing we ran in production was the one arrangement nobody had. A
deploy has a lot of those places, where one correct part meets another. This
chapter walks along the road from a merged change to a courier's phone and stops
at each of them.

We ran the examples on an Apple M4 Pro with Go 1.27.5. The servers, the proxy,
and the releases are only described, and a block that we didn't run says so.

## What stands in production

Two machines run `dispatchd`, a third runs the worker, and there's a Postgres.
In front of the two servers is a _proxy_, also called a load balancer. It has
the public address and the certificate for HTTPS, and it passes each request on
to one of the servers. Every two seconds it asks each of them whether it wants
more. Because of the proxy, we can take one server out of service while the
other keeps working.

```mermaid
flowchart LR
  accTitle: What stands in production
  accDescr: Customers and couriers reach a proxy over HTTPS. The proxy passes each request to server A or server B. Both servers and the worker use one Postgres.
  C[Customers and couriers] -->|HTTPS| P[Proxy]
  P --> A[Server A]
  P --> B[Server B]
  A --> D[(Postgres)]
  B --> D
  W[Worker] --> D
```

_Figure: Everybody talks to the proxy, so either server can be replaced while
the other one works._

What we put on those machines is an _image_, a file system plus the command to
start in it. A container is that command running. Images wait in a _registry_, a
store from which the machines download them. A tag is a name that can be moved
to another image. A _digest_ names the exact image by a hash of its contents.

_Staging_ is a small copy of all this that no customer ever sees.

## One release, from the merge to the couriers

Kofi has repaired the order in which couriers see their offers. Ines has read
the change and approved it, and at ten past ten he merges it. This is what
happens next:

1. **Check.** A _continuous integration_ (CI) service runs checks when code
   changes. If one fails on the merged commit, nothing goes out.
2. **Build.** It builds one image from that commit and tags it with the commit.
3. **Store.** It pushes the image to the registry and writes down the digest.
   From here on, everybody uses that digest.
4. **Try it.** It starts the image in staging and sends one order through, from
   the offer to the delivery.
5. **Replace server A.** The old program is asked to stop. It tells the proxy
   that it's leaving, finishes what it has begun, and exits. The new one starts
   in its place, brings the database up to date, and says that it's ready. The
   proxy sends it customers.
6. **Look.** For a quarter of an hour, Kofi compares A with B, which still runs
   the old version.
7. **Replace server B,** in the same way, and then the worker.
8. **Look again.** If the release makes things worse, he puts the previous
   digest back on the machines that changed.

By eleven every courier has the new list. Nobody was signed out, and no map
stood still for more than two or three seconds.

Steps 5 to 7 are the ones that people mean by "deploying", and ours are a
script. As an outline, not run:

```text
for each server, A and then B
    stop the old container, and allow it 30 seconds
    start the new one from the digest, with the settings of production
    wait until /readyz says 204, or put the old one back and give up
    after A: wait for a person to look at the numbers and say yes
then replace the worker and check that its next tick succeeds
```

Two decisions are hidden in this. The first is that we build once. It's tempting
to build for staging, try it, and build again for production. The second build
may pick up a newer base image or another compiler, and then the program you
tried isn't the one you ship.

The second is that a merge goes to production the same day. Small changes are
easier to judge. If a release contains one change and the error rate doubles,
you know which change. If it contains three weeks, you have a research project.
The handbook has more on
[why integrating daily pays](../../software-engineering/delivery/continuous-integration.md).

## Checks, cheapest first

The CI service runs [`check.sh`](./code/lessons/shipping/check.sh) from `code/`
with `DATABASE_URL` set to a test database. When it fails, Kofi runs the same
file on his laptop instead of pushing commits called "fix ci" and "fix ci 2".
Without its headings, it says:

```sh
set -eu
cd dispatch
unformatted=$(gofmt -l .)
test -z "$unformatted" || { echo "$unformatted"; exit 1; }
go vet ./...
golangci-lint run ./...
env -u DATABASE_URL go test -race ./...
go test -race -tags integration ./...
go tool govulncheck ./...
```

The order is a matter of money. A missing space is found in a blink, and it
would be a pity to hear about it after the tests with a database. On our laptop
all of it takes about half a minute, once the caches are warm.

`gofmt -l` prints the names of unformatted files and still reports success,
which is why its output has to be tested. Many a pipeline has a formatting step
that can't fail. If you add one, break something on purpose and see it turn red.

The vulnerability check comes last for a different reason. It's the only step
whose answer is meant to change while your code doesn't. On the day that a hole
in a library becomes known, it goes red for everybody, including the person who
fixed a typo. We let it block a merge anyway, because it only complains about
code we can actually reach ([chapter 12](./living-with-dependencies.md)). We
also run it every night, so that the news doesn't wait for a commit.

Around the script, the CI service does what a laptop can't. As an outline, not
run and in no vendor's dialect:

```text
on every pull request
    start Postgres 18, set DATABASE_URL, and run check.sh
on every merge to main
    run the same checks, because main may have moved
    build, store, and try the image (steps 2 to 4)
    replace the servers and the worker (steps 5 to 7)
every night
    run the vulnerability check on the commit that is live
```

The keys to the registry and to production belong to the second part only. A
pull request runs code that nobody has reviewed yet, so it should get a
throwaway database and no key to anything. [Appendix E](./annotated-files.md)
goes through the files of this chapter line by line.

## One file in an almost empty box

A Node or Python image has to bring an interpreter and a tree of packages. A Go
program is one file, so ours needs very little:

```dockerfile
FROM golang:1.27.5@sha256:3e9f... AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /out/ \
    ./dispatch/cmd/dispatchd ./dispatch/cmd/dispatch-worker

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6...
COPY --from=build /out/ /
ENV DISPATCH_ADDR=:8080
ENTRYPOINT ["/dispatchd"]
```

The digests are shortened here, and that's all that keeps it from building. The
full [`Dockerfile`](./code/lessons/shipping/Dockerfile) also keeps caches
between builds, and [appendix E](./annotated-files.md) explains it. Run this in
`code/`:

```sh
docker build -f lessons/shipping/Dockerfile -t gobook-dispatch .
```

It has two parts, and each begins with `FROM`. This is a _multi-stage build_.
The first stage has the Go toolchain and our source. The second starts afresh
from an image that has next to nothing in it, and takes only the two finished
programs. What the first stage contained isn't in the result.[^docker-multi]
Docker counts 62.5 MB for it, against 2.6 GB for an image with Go 1.27 in it,
and a server downloads 18.6 MB. Both programs are inside, so the server and the
worker always come from one commit.

`CGO_ENABLED=0` makes a program that needs no C library, which matters because
the box has none. Forget it, and you may get one of the least helpful messages
in computing, here from the server of [chapter 0](./premise-and-setup.md):

```text
exec /start: no such file or directory
```

The file is there. What's missing is the loader that the file asks for, and
[chapter 14](./releasing-programs.md) has the rest of that story.

The digests after `@sha256:` pin the exact images we build from. Somebody can
point the tag `1.27.5` at another image tomorrow. The price is that you don't
get security fixes by accident, so let a bot propose new digests every
week.[^docker-pin]

> [!WARNING]
> `COPY . .` copies everything, `.env` included. Our
> [`.dockerignore`](./code/lessons/shipping/Dockerfile.dockerignore) leaves out
> `.git` and every `.env`. Without `.git`, the program can't tell which commit
> it was built from. Tag the image with the commit, or stamp the version as in
> chapter 14.

### Which almost empty box?

You can start from `scratch`, which is Docker's name for nothing at all. We
recommend one step above it. _Distroless_ images come from Google and contain
what a program needs, without a shell or a package manager. The `static` one has
the certificates of the public authorities, a `/tmp`, a user file, and the time
zones, in about 2 MB.[^distroless][^distroless-static]

You'll miss each of these at a different time. Without certificates, everything
works until your program calls somebody over HTTPS, and then it trusts nobody.
Without `/tmp`, the first temporary file fails. The tag `nonroot` makes the
program run as an ordinary user, which `scratch` leaves to you to remember.

People object that you can't get a shell in such a container. That's right, and
neither can anybody who breaks in. For the evening when you need one, there's a
`debug` variant of the same image. We've used ours less than we feared, because
a Go server can carry its own instruments (chapters 20 and 27).

### Five o'clock in a city it has never heard of

Your laptop has the files that describe the world's time zones, and a small
container may not. Then a program that wants to show Wim his Sunday shift on his
own clock ends like [this one](./code/lessons/shipping/zone/main.go), which we
ran in Alpine Linux:

```text
zone: unknown time zone Europe/Berlin
```

`time.LoadLocation` reads the zones from the system.[^loadlocation] Use a base
image that has them, as `static` does, or build with `-tags timetzdata`, which
puts a copy into the program (chapter 14). Governments change their clocks,
sometimes at short notice, so rebuild now and then to get new ones.

## The same image, other settings

Configuration is what differs between a laptop, staging, and production, and
nothing else is allowed to. `dispatchd` reads it from the environment, checks it
at the start, and complains about everything at once. We left out the database
and got two more things wrong:

```sh
$ docker run --rm -e DISPATCH_TELEMETRY=yes -e DISPATCH_STAFF_TOKEN=short \
    gobook-dispatch
dispatchd: configuration: DATABASE_URL must be a postgres:// URL
DISPATCH_TELEMETRY must be stdout or none
DISPATCH_STAFF_TOKEN must have at least 26 characters
```

Now the deployment fails in its first second, on one server, while the old
version is still answering.

One setting has embarrassed nearly everybody who has put a server into a
container. By default ours listens on `127.0.0.1:8080`, which is right on a
laptop. A container has a network of its own, and `127.0.0.1` in there is the
inside of the container:

```text
{..."msg":"listening","addr":"127.0.0.1:8080"}
curl: (7) Failed to connect to 192.168.215.5 port 8080 after 0 ms: Could not
connect to server
```

Your message may be another one, depending on the network. Listen on `:8080`
inside the container and publish that port when you start it. The Dockerfile
sets the address. For a local run, add `-p 127.0.0.1:8080:8080` to `docker run`.
That gives the laptop's browser a way in without opening the port to the rest of
the network.[^docker-port]

`DISPATCH_PUBLIC_URL` is the address the customer can reach, with `https://` and
the proxy's public name in production. Leave it out, and `dispatchd` makes
tracking links from its listen address. On our test port the checks were green
and the link looked like this:

```text
"tracking_url":"http://:8229/track/ZYJDPPIZXC7XMIEONQXLTRKA4T"
```

**A change of configuration is a deployment.** It can take the service down as
well as any code can, so it goes the same way: reviewed, one server first, and
with a way back. A form with a Save button that reaches all servers at once is
the fastest route to an outage that anybody has built. Keep the settings of each
environment in a repository, next to the image digest that they were tested
with.

Secrets are the exception, since they don't belong in a repository. The
repository holds the _name_ of the secret, and the platform fills in the value
when it starts the container. Don't pass one as a build argument or copy it into
the image, because everybody who can pull the image can read it. In the
container's environment it is still visible to anybody who may run
`docker inspect` on that machine. And a new staff token is a rolling change like
any other, so for a few minutes some servers want the old one and some the new
one. To spare staff that, the program would have to accept both for a while. The
rest is in [chapter 25](./security.md).

## Alive is one question, ready is another

The proxy decides who gets the next request. Whatever started the container
decides whether to restart it. Both have to ask the program, and they shouldn't
ask the same question.

`GET /healthz` is the _health check_, which asks whether the process still
works. Ours answers 204 and looks at nothing. If that handler can't answer, a
restart might help.

`GET /readyz` asks about _readiness_, whether this server should get requests
now. It asks Postgres for a sign of life, and says 503 without one:

```go
code := http.StatusNoContent
if leaving.Err() != nil || a.deps.Ping(r.Context()) != nil {
	code = http.StatusServiceUnavailable
}
w.WriteHeader(code)
return nil
```

It also says 503 when the server is leaving, and the next section shows why.

Mix them up, and you've built a machine for making things worse. Say Postgres is
gone for twenty seconds. If the health check asks the database, every server is
declared dead and restarted together. Then all of them come back at the same
moment and ask a database that has only just got up for new connections. The
Kubernetes documentation warns about health checks like that, because they can
turn a failure into a cascade.[^k8s-probes] A restart only helps a process that
is stuck.

Even the readiness check has a catch. All our servers use one Postgres, so when
it's gone, all of them are unready, and the proxy has nobody left. The customer
gets a bare 503 from the proxy instead of our own error. Here that costs
nothing, as no route works without the database. If half of your routes could
manage, let `/readyz` ignore the shared parts and let each route fail for
itself.

A new server has to say it's ready before the proxy sends it work. `dispatchd`
opens its port only after it has reached Postgres and run the migrations, so
during a slow start it doesn't answer at all. If your platform restarts what
doesn't answer, give it a separate and more patient limit for the start.
Otherwise a long migration gets killed halfway, rolls back, and starts over,
every minute, until somebody wonders why the new version never appears.

## Thirty seconds to say goodbye

This is the end of `Serve`, in
[`serve.go`](./code/dispatch/internal/app/serve.go).
[Chapter 17](./http-servers-and-clients.md) explained the second half of it, and
here we care about the time:

```go
	case <-ctx.Done():
	}

	// A closed port cannot say that it is closing, so say it first.
	logger.InfoContext(ctx, "draining", "for", a.deps.Config.Drain)
	select {
	case err := <-failed:
		return fmt.Errorf("serve: %w", err)
	case <-time.After(a.deps.Config.Drain):
	}

	logger.InfoContext(ctx, "shutting down")
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	err = server.Shutdown(ctx)
```

`ctx` ends at SIGTERM, and then these things happen, in this order:

1. `/readyz` begins to say 503, because the `leaving` it looks at is this `ctx`.
   For five seconds everything else is answered as before. This is called
   _draining_.
2. `Shutdown` gets a fresh context, made with `context.WithoutCancel` (Go 1.21).
   It closes the port, so nobody new can connect. It also runs `stopStreams`,
   which ends the event streams.
3. It waits for the requests that are left, for at most ten seconds. A request
   may work for five, so they usually have time to spare.
4. `Serve` returns to `Run`, whose deferred calls run last to first. The first
   is `db.Close()`, which waits until every connection has been handed
   back.[^pgxpool]
5. Then `tel.Shutdown` sends the traces and metrics that are still in memory,
   for at most five seconds.
6. `main` exits with 0 on success or 1 if `Serve` returned an error.

The order matters. Close the database first, and the requests you're waiting for
all fail. Send the telemetry first, and you lose the part about the shutdown.

Now add it up. Five seconds, ten, and five more make twenty, plus whatever time
the pool needs to close. The default ten seconds for `docker stop` can run out
while the server is still finishing requests. We allow 30 seconds with
`--timeout 30`.[^docker-stop] If you raise any of the timeouts in the code,
check the budget outside it as well.

### The proxy has to hear it first

The drain wasn't always there. Before we wrote it, we held up one request with a
lock on its table and stopped the server around it. While that request was being
finished, we asked for `/readyz` on a new connection:

```text
curl: (7) Failed to connect to 192.168.215.5 port 8080 after 0 ms: Could not
connect to server
{"order_id":1048211,"restaurant":"Quiet Table","status":"ready"} 200 3.495124s
docker stop took 3400 ms
exit code 0
```

The customer waited for three and a half seconds and got the right answer. The
first line is what `/readyz` had to say. The handler would have answered 503,
for "I'm leaving". It never got the chance, because the port was already closed.

We had written that check ourselves, and it had been reviewed. It looked like a
courtesy to the proxy, and it was of no use to anybody.

Without the drain, a proxy finds out in one of two ways. Either its next checks
fail, and until then it sends customers to a closed door. Or it notices when a
real request fails, and tries the next server. nginx does that by default for a
connection it couldn't make, and leaves the bad server alone for ten
seconds.[^nginx-next][^nginx-upstream] That hides most of the damage. It doesn't
repeat a `POST` that had already been sent, and rightly so, since the server may
have acted on it.

```mermaid
sequenceDiagram
  accTitle: Taking one server out of service
  accDescr: The release script sends SIGTERM to server A. The proxy asks A if it is ready and gets 503, so it sends new requests to server B. After five seconds A ends its streams. The browser reconnects through the proxy and gets server B, telling it the last event it saw. A exits with code 0.
  participant R as Release script
  participant A as Server A
  participant P as Proxy
  participant C as Browser
  R->>A: SIGTERM
  loop Two checks
    P->>A: GET /readyz
    A-->>P: 503
  end
  Note over P: only server B now
  Note over A: 5 s after SIGTERM
  A-->>C: the stream ends
  C->>P: again, Last-Event-ID 61
  A-->>R: exit code 0
```

_Figure: The server goes on answering until the proxy has stopped sending it
anybody._

Between the first 503 and the second, the proxy still sends new requests to A.
They get their answers, because A's port is open. The browser's stream would
stay on A, because the proxy moves only new requests. So A ends it, and then the
browser asks the proxy again and lands on B.

With the drain, we stopped a server with forty streams again and asked for
`/readyz` one second after the signal:

```text
readyz 503
docker stop took 5221 ms
exit code 0
     40 exit 0
```

Two numbers have to fit together. Our proxy asks every two seconds and takes a
server out after two failures. That's up to four seconds, plus the time to
finish the checks and stop routing. We allow five seconds with `DISPATCH_DRAIN`.
The [drain test](./code/dispatch/internal/app/app_test.go) uses a shorter wait,
500 milliseconds, and checks that `/readyz` says 503 on a new connection while
`/healthz` still answers 204. If your proxy asks every ten seconds, change one
of the two. On a laptop, where nobody is asking, set the drain to a few
milliseconds, or every Ctrl+C will take five seconds.

Kubernetes allows 30 seconds by default. It stops the program and updates the
list of backends in parallel, so the drain has to leave time for that
too.[^k8s-pod]

### What a long connection does to a deploy

The forty streams of the opening end on purpose now, and the browser comes back
after two seconds, because `retry: 2000` told it to. It says which event it saw
last, and the other server carries on from there. The customer sees a map that
pauses for two seconds, which couriers do as well.

It works because a stream keeps nothing in the server's memory. The positions
are in Postgres, and any server can continue any ride. If yours keeps something
per connection, a deploy is where you'll lose it.

With two servers a customer may be moved twice. Server A stops, her stream goes
to B, and a minute later it's B's turn. More servers make it less likely, and
there's no cure except streams that can bear it. And if you had forty thousand
of them, you wouldn't want them all to come back in the same second. Then end
them over half a minute, a few at a time, and give each a slightly different
`retry`.

A WebSocket is worse. `Shutdown` neither closes those nor waits for
them.[^shutdown] Chapter 17 shows what you have to do yourself.

## How much machine it gets

A container without limits can use the whole machine, and one day it does. A
container with limits has to be told what they mean, and the two kinds fail very
differently.

**Memory is a wall.** When the container needs more than its limit, the kernel
kills it. The program gets no signal it could handle and writes no last words.
We gave `dispatchd` 64 MB and no swap, which is plenty for an idle server, and
had eight couriers sign in at the same time:

```text
000 000 000 000 000 000 000 000
exit code 137, killed for memory: true
```

The zeros are `curl` saying that it got no answer. It's 137 again, and this time
nobody had asked the program to stop. Checking a PIN takes 19 MB on purpose,
because that makes guessing expensive, and up to four are checked at once. That
alone is 76 MB. No average on a dashboard shows you this. Ask which request
needs the most memory and how many of those can run together, and choose the
limit from that. Ours gets 256 MB, and the same eight couriers were refused for
their wrong PIN, as they should be.

To see the kill yourself, set `--memory 64m --memory-swap 64m`. With `--memory`
alone, Docker allowed the container as much swap again. In three of our six runs
the server then survived.

Then tell Go about it. The garbage collector doesn't know the container's limit
and may let the heap grow into the wall. `GOMEMLIMIT=230MiB` (Go 1.19) makes it
work harder before it gets there. The Go documentation suggests leaving 5 to 10
percent for memory that Go doesn't manage, and [chapter 26](./inside-go.md) has
the details.[^gc-guide]

**CPU is a brake.** A container over its CPU limit isn't killed. It's stopped
for the rest of a period, which is usually 100 milliseconds, and then goes
on.[^gomaxprocs] With a limit of two CPUs, it may use 200 milliseconds of CPU
time per period. Eight threads that run at the same time use that up in 25
milliseconds, and then everything stands still for 75. From outside, that looks
like a slow server with an idle processor. The default on Linux takes the CPU
limit into account if the `go` line in `go.mod` says 1.25 or
higher.[^gomaxprocs] A new toolchain with an old `go` line doesn't turn that on.
Raise the line, and remove old overrides of `GOMAXPROCS` that were there to
compensate.

These are the numbers for our container.
[Chapter 27](./profiling-and-performance.md) shows how to choose yours.

I'd always set a memory limit. I'd set a CPU limit only where strangers share
the machine or a bill depends on it. Elsewhere, reserve what the service needs
and let it borrow what is idle.

**Database connections** are shared by everybody. Each of our processes opens at
most 10, unless `DISPATCH_DB_MAX_CONNS` says otherwise
([chapter 18](./databases.md)). Multiply that by the number of processes at the
worst moment of a release, when old and new run side by side. Stay under what
Postgres accepts, typically 100,[^pg-conn] with room for a person with `psql`.

## Replacing a program while people use it

The simplest deployment stops the old version and starts the new one. For a few
seconds nobody answers. For an internal tool at ten in the morning that's fine,
and it has a virtue that all the others lack: there are never two versions
running.

At half past six in the evening it isn't fine, so we need the new version up
before the old one is gone. The three well-known ways differ in how many
customers meet the new version, and how soon.

### Rolling: one server at a time

This is steps 5 to 7. Take one server out, replace it, wait until it's ready,
and go on to the next. A _rolling deployment_ needs no more machines than you
have, if the others can carry the traffic of the one that's missing. With two
servers, that means each must be able to do it alone. Otherwise add a third for
the time of the release.

```text Three servers replaced one after another, always at least two in service
            start    step 1     step 2     step 3     end
          ┌───────┬──────────┬──────────┬──────────┬───────┐
 server A │ old   │ drain    │ new      │ new      │ new   │
 server B │ old   │ old      │ drain    │ new      │ new   │
 server C │ old   │ old      │ old      │ drain    │ new   │
          └───────┴──────────┴──────────┴──────────┴───────┘
 new       0 of 3   0 of 2     1 of 2     2 of 2     3 of 3
```

_Figure: In step 2 half of all requests meet the new version, so the time to
look closely is right after the first server._

What goes wrong is speed. A script that waits for "ready" and nothing more can
replace every server in a minute. Ready only means that the port is open and the
database answers. It doesn't mean that offers can be accepted. So we pause after
the first server and look at the numbers before the script goes on.

Between the first and the last, both versions answer. A courier can get the list
of offers from the new one and accept with the old one. Old and new must
understand each other's data, URLs, and JSON.

The worker is replaced the other way around. We start the new one before we stop
the old one, so for a moment there are two. They don't get in each other's way.
An order is locked before offers are saved, and a second payout for the same
week inserts nothing. If your worker can't stand a twin, stop the old one first.
Nobody is watching a worker, so a gap of ten seconds costs little.

### Blue-green: two of everything

In a _blue-green deployment_ you have two complete sets of servers. Blue is
live. You put the new version on green, try it at leisure on the real
infrastructure, and then switch the proxy. Every customer changes over at once,
and if it was a mistake, you switch back.[^blue-green]

```mermaid
flowchart LR
  accTitle: Blue-green deployment
  accDescr: The proxy sends all traffic to green, which runs the new version. Blue, with the old version, stands ready and gets none. Both use the same Postgres.
  C[Couriers] --> P[Proxy]
  P ==>|all traffic| G[Green: new version]
  P -.->|none, but ready| B[Blue: old version]
  G --> D[(Postgres)]
  B --> D
```

_Figure: The servers exist twice and the database only once, so switching back
returns the program and not the data._

The way back is what you pay for, since it takes seconds and the old version is
still warm. You pay with twice the servers, at least for the day.[^sre-canary]
It suits a large jump that is hard to test in pieces: a new major version of a
framework, another operating system, a move to other machines.

It has two weak spots. All customers meet the new version in the same second, so
an error that only shows under load shows for everybody. And the switch moves
new connections only. The open streams stay on blue until you end them. Turn
blue off right after the switch, and you've rebuilt the evening of the forty
maps with better equipment.

### Canary: a few couriers first

A _canary release_ gives the new version to a small part of the traffic and
compares it with the rest. If the numbers hold, that part grows. Google's site
reliability engineers describe it as an experiment with a control
group.[^sre-canary] If one request in five fails in the new version, and it gets
5 percent of the traffic, only one in a hundred fails overall.

```mermaid
flowchart TD
  accTitle: Canary release
  accDescr: The proxy sends 95 percent of requests to the old version and 5 percent to the new one. The error rate and latency of both are compared, and the result decides if the share of the new version grows or falls to zero.
  C[Couriers] --> P[Proxy]
  P ==>|95%| O[Old version]
  P -->|5%| N[New version]
  O --> K{Compare}
  N --> K
  K -->|same or better| U[Raise the share]
  K -->|worse| Z[Back to 0%]
```

_Figure: The old version runs beside the new one as its yardstick, so a busy
evening doesn't look like a bad release._

It's the method everybody wants, and I'd talk most teams out of it. Take our own
numbers. Dispatch delivers about 2,000 orders a day, and 5 percent of them
is 100. Suppose the new version loses one acceptance in a thousand, each
independently of the others. The chance that all 100 go well is 0.999 to the
power of 100, or 90 percent. The canary would sit there all day in the best of
health. To have a 95 percent chance of meeting even one failure we need about
3,000 orders, which at this rate takes 30 days.

A canary does find what happens on every request, such as a crash, a missing
permission, or answers that take twice as long. The first server of a rolling
deployment finds the same things. A real canary is worth its machinery when 5
percent of your traffic is thousands of requests in ten minutes. You also need
something that compares the two groups for you.

If you do it, mind who is in the small group. If the proxy rolls dice for each
request, one courier gets both versions in turns, and the bug reports make no
sense. Choose by courier. And restart one old server as well, and compare with
that one. A process that has just started has cold caches and an empty
connection pool.

### Flags: shipped, but switched off

All three methods decide which _program_ a customer gets. Often you want to
decide about one feature. Leyla, who manages the product, wants offers to show
the distance along the streets in place of the straight line. We'd like Aya and
Joost to try that for a week, and nobody wants a program that's half deployed
for a week.

A _feature flag_ is an `if` whose condition can be changed without a deployment.
The code goes out to everybody, switched off. Later it's turned on for two
couriers, a tenth of them, all of them, or none.

```mermaid
flowchart LR
  accTitle: A feature flag
  accDescr: All couriers use the same new version. In it, a flag decides per courier whether the old straight-line distance or the new street distance is shown.
  C[Couriers] --> N[New version, everywhere]
  N --> F{In the rollout?}
  F -->|10%| S[Distance by street]
  F -->|90%| L[Straight line]
```

_Figure: The program is the same for everybody, and turning the feature off
again needs no deployment._

The part people get wrong is the tenth. With `rand` a courier would see another
distance at every glance. Hash the courier's number instead, and the answer
stays the same:

```go
// InRollout reports whether a courier belongs to the given percentage of
// couriers who get a feature. The answer for a courier is always the same, and
// a higher percentage only adds couriers.
func InRollout(feature string, courierID int64, percent uint32) bool {
	h := fnv.New32a()
	fmt.Fprintf(h, "%s:%d", feature, courierID)
	return h.Sum32()%100 < percent
}
```

```text
0%: 0 of 320 couriers
10%: 29 of 320 couriers
50%: 150 of 320 couriers
100%: 320 of 320 couriers
```

A hash doesn't deal out exact shares, so ten percent is 29 couriers and not 32.
The name of the feature is hashed too. Without it, the same tenth of the
couriers would be the test subjects of every experiment, for ever. The
percentage lives in a table that each server reads now and then, so this needs
neither a library nor a vendor. When marketing wants to set it from a web page,
look at one.

A flag costs you a second path through the code, and both have to be tested. It
also outlives its purpose if you let it. When you add one, open the ticket that
removes it, with a date. The handbook's entry on
[feature flags](../../software-engineering/delivery/feature-flags.md) has more
about living with them.

### What we do

| Way            | When it's worth it                               | What it costs                             |
| -------------- | ------------------------------------------------ | ----------------------------------------- |
| Stop and start | Internal tools, one server, a quiet hour         | Seconds without an answer                 |
| Rolling        | Nearly always                                    | Two versions at once, for minutes         |
| Blue-green     | Big jumps, or when going back must take seconds  | Twice the servers for a while             |
| Canary         | Heavy traffic, and an automatic comparison       | Traffic splitting, good metrics, patience |
| Flag, on top   | A feature that people will have an opinion about | Two paths to test, and one to remove      |

Dispatch has two servers and one worker. We roll, pause after the first server,
and use a flag for anything Leyla would want to announce. If you don't know
which to choose, start with that.

## Two versions, one database

Leyla's distance needs a place in the database. The table of offers has a column
`meters`, which is the straight line. A pull request wanted to add
`route_meters` and to rename the old one to `straight_meters`, so that nobody
would confuse them. It was tidy, the tests were green, and three people approved
it, with Ines first.

Migrations run when a new version starts. So the first new server renames the
column, and the old worker is still running. We tried it:

```text
..."msg":"tick","error":"send offers for order 1048211: ERROR: column
\"meters\" of relation \"offers\" does not exist (SQLSTATE 42703)"}
```

The worker looks for work every second. From that moment on no order in the city
is offered to anybody. And the old server, which is still answering, gives a 500
to every courier who asks for the list. Rolling back makes it no better, because
the old version is the one that's broken. The tests hadn't been wrong. They had
checked the new code with the new table, and a deployment also has the old code
with the new table.

A canary doesn't help here. You can give the new version to 5 percent of the
couriers, but there's no such thing as 5 percent of a renamed column.

The way out is to change the table in steps, so that every version can live with
the one before it and the one after. It's called _expand and contract_, or
parallel change: add the new thing, move everybody over, remove the
old.[^parallel-change] For our column that takes four releases:

| Release | Its migration                                  | Writes                 | Reads             |
| ------- | ---------------------------------------------- | ---------------------- | ----------------- |
| Today   |                                                | `meters`               | `meters`          |
| 1       | Adds `straight_meters`, which may be empty     | Both                   | `meters`          |
| 2       | Requires it. `meters` may be empty from now on | Both                   | `straight_meters` |
| 3       | None                                           | Only `straight_meters` | `straight_meters` |
| 4       | Drops `meters`                                 | Only `straight_meters` | `straight_meters` |

Each row can run beside its neighbors, and you can check that with a finger.
While release 1 rolls out, the old worker may save an offer with 30 in `meters`
and nothing in `straight_meters`. The new server still reads `meters`, so the
courier sees 30. If it read the new column already, it would find nothing there.
That's why reading moves one release later than writing.

Between 1 and 2 the old rows get their value, with a plain
`UPDATE offers SET straight_meters = meters WHERE straight_meters IS NULL`. Do
that after the last server of the old version is gone, since until then it keeps
adding rows without one. In a large table, do it a few thousand rows at a time.

The table also says how far back you can go, which is one release. From 3 you
can return to 2. Go back to today's version from there, and it writes rows that
the database now refuses.

Four releases to rename a column. We looked at the plan, and then we left
`meters` alone, added `route_meters` beside it, and wrote a comment. That's my
advice for nearly every rename. Keep the four steps for a change that has to
happen, such as a type that's too small or a column that holds two things.

### The lock that everybody queues behind

Adding a column is quick, even in a big table. With a constant default, or none,
Postgres only makes a note of it.[^pg-alter] But for that moment it needs a lock
that no reader may share. To get it, it waits for every transaction that is
using the table.[^pg-locks] While it waits, others line up behind it. We left a
transaction open for five seconds, as a forgotten report would, and tried to add
a column. Then we ran an ordinary query:

```text
SELECT count(*) FROM offers WHERE status = 'open';
Time: 3961.236 ms (00:03.961)
```

The query had nothing to do with the migration and took four seconds. With a
report that runs for ten minutes, the whole city waits for ten minutes. So give
up early and try again later:

```text
SET lock_timeout = '1s';
ALTER TABLE offers ADD COLUMN route_meters integer;
ERROR:  canceling statement due to lock timeout
```

`lock_timeout` limits how long a statement waits for a lock.[^pg-client] Put
`SET LOCAL lock_timeout = '1s'` at the top of every migration that touches a
table in use. `LOCAL` ends with the transaction. Without it, the setting stays
on the connection after commit, and that connection goes back into the
pool.[^pg-set] If the lock doesn't come, the release fails, the old version
doesn't notice, and you press the button again.

A new index takes longer, because Postgres has to read every row. It can do that
without blocking writes,[^pg-index] and [chapter 18](./databases.md) has the
tool for it.

We run migrations when the program starts, and an advisory lock makes sure that
only one server does. It's convenient, and it's right for a table that holds a
few thousand rows. The day one of ours takes longer than a few seconds, it
becomes a step of its own in the pipeline, before the first server.

## Where it runs

None of this has needed a particular kind of machine so far. Three places are
common, and the order is that of how much I'd ask before I agree to them.

**A Linux server with systemd.** Don't laugh. One file, one service description,
and a proxy in front will carry a business further than most businesses get.
systemd answers the same questions as the container: which file to run, as which
user, with which settings, how much memory, and how long it may take to
stop.[^systemd-service] Our
[service file](./code/lessons/shipping/dispatchd.service) has been checked and
never installed, and [appendix E](./annotated-files.md) explains it.

Each release gets a directory of its own, and a link called `current` points to
the one that's live. To deploy, copy the program over, move the link, and
restart the service. To go back, move the link back. One process on one server
leaves a gap at every restart. When that starts to hurt, run two on different
ports and roll.

**A managed platform** takes your image and does the rest: servers, proxy,
certificates, rolling, and going back. If you have no one whose job is servers,
start here, and ask three questions first. How long may a request last? On
Google's Cloud Run it's an hour at most,[^cloudrun-timeout] and our streams can
bear being cut. How long do you get to stop? There it's ten seconds,[^cloudrun]
so our limits would have to shrink.

The third is what runs between requests. A Cloud Run service can lose its CPU
time when it has none. `dispatch-worker` can't start as a service there anyway,
because it doesn't open a port.[^cloudrun] It would have to be a worker
pool.[^cloudrun-workers]

**Serverless functions** go a step further, and your code runs only for the
moment of one event. They're good for work that comes in bursts and has no
memory. Dispatch, with its open streams and its ticking worker, is close to the
opposite.

## The way back

At some point the numbers after a release look wrong. The instinct of a good
engineer is to find out why, and it's the wrong instinct for the next five
minutes. Go back first. The logs will still be there.

Going back means deploying the previous image, by its digest, with the previous
settings, through the same script. It isn't a rebuild of an older commit, and
nobody types a new kind of command under pressure. Use the ordinary route,
because it's the one that worked this morning. Keep the last few images in the
registry, and see to it that the job that cleans up the registry knows which one
is live.

For our program, going back survives a migration. An old binary looks up the
migrations it knows, finds them all applied, and doesn't mind that the table
lists one more. We checked, with a database from the future:

```text
..."msg":"listening","addr":"[::]:8080"}
..."msg":"request",..."route":"GET /readyz","status":204,...}
```

That holds as long as the old version can work with the new tables. It's one
more reason to put the removal in a release of its own, weeks later. The old
image doesn't bring back what a release removed, so that release should contain
nothing else.

Some things can't be rolled back by any image. A payout that went out twice has
gone out twice. For such changes, plan how to correct the data and how to keep a
second attempt from doing the same work again.

There's one case for repairing forward: the old version can't run any more, or
it's what you were trying to escape. Then the fix goes through the pipeline like
everything else. That includes the tests, however much of a hurry you're in.

Practice it. Once a month we roll back a healthy release at eleven in the
morning, for no reason. The first time, it turned out that the script needed a
permission that only Ines had, and Ines was at the dentist.

## The quarter of an hour after

A deployment that has finished has only shown that the program starts. So
whoever released it stays and looks at five things, in this order:

1. **Is it running, and is it the right one?** Restarts since the release, and
   the version that each server reports. Two versions an hour later mean that
   the rollout got stuck.
2. **Errors**, as a share of requests, by route. One broken route can hide in a
   good average.
3. **Latency**, the 95th and 99th percentile. A new query without an index shows
   up here first.
4. **What it uses**: memory, CPU, database connections. A leak doesn't show in
   fifteen minutes. A pool that is always full does.
5. **Whether it still does its job.** For us that's offers accepted per minute.

The fifth is the one that people leave out, and it finds what the others can't.
Suppose a new version is meant to send offers within 3,000 meters, and somebody
types 30. Every request is quick, no route returns an error, and the memory
stays flat. Almost nobody gets an offer they can accept.

Compare with the same hour last week. At 18:55 everything goes up, the errors
too, and a graph that rises after a release may simply be dinner. Draw a line in
the graphs for each release, and "since when?" answers itself. How to measure
all this is the subject of [chapter 20](./logs-metrics-traces.md).

A quarter of an hour covers what happens every minute. It says nothing about
what happens on Mondays. If a release on Tuesday breaks the payouts, we hear of
it six days later from 320 couriers. For a change to that code, we check a
dry-run payout in staging, with the clock and data set up for a whole week.

As for the time of day, we release between ten and four, when the kitchens are
quiet and everybody is at their desk. Friday is allowed. Five to seven in the
evening is not, and the script says so. Ines wrote that line herself.

## Cheat sheet

| Question                            | Answer                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------- |
| How do I start it in a container?   | `ENTRYPOINT ["/dispatchd"]`, no shell in between                            |
| Exit code 137                       | SIGKILL: too slow to stop, or out of memory                                 |
| "no such file", and the file exists | Built with cgo. Set `CGO_ENABLED=0`                                         |
| "unknown time zone"                 | `-tags timetzdata`, or a base image with the files                          |
| Runs, but nobody can connect        | It listens on `127.0.0.1`. Use `:8080` in a container                       |
| What does the health check look at? | Nothing but the process                                                     |
| What does the readiness check do?   | It decides on traffic, never on restarts                                    |
| In which order does a server leave? | 503 on `/readyz`, wait, close the port, streams, requests, pool, telemetry  |
| How long may stopping take?         | Longer than all timeouts inside together: 30 s for us                       |
| `GOMEMLIMIT`                        | 90 to 95 percent of the container's memory                                  |
| `GOMAXPROCS`                        | Leave it alone, with a `go` line of 1.25 or higher                          |
| Database connections                | `DISPATCH_DB_MAX_CONNS` × processes at the worst moment < `max_connections` |
| Which deployment?                   | Rolling, with a pause after the first server                                |
| A migration on a table in use       | `SET LOCAL lock_timeout`, add only, remove in a later release               |
| Something looks wrong after release | Go back first, then find out why                                            |

## Self-check

1. A colleague says `docker stop` is slow, always ten seconds, and proposes
   `--timeout 1`. What do you look at before you agree?
2. Why does it make sense that `/healthz` answers 204 while Postgres is down?
   What would happen if it didn't?
3. A canary with 5 percent of the traffic ran for a day without an error. What
   do you need to know before you believe it?
4. The new version is live on all servers, and you find a bug that has nothing
   to do with the database. The release also dropped a column. What are your
   options, and what should have been different?
5. You raise `shutdownTimeout` in the code from 10 to 25 seconds. What else has
   to change, and what happens if you forget?
6. Why doesn't a feature flag protect you from a bad migration in the same
   release?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Build the image, copy `dispatchd` out of it with `docker cp`, and
   run `go version -m` on the file. Which facts about the build do you find, and
   which one would you miss in an incident?
2. **Easy.** Your service handles 120 orders in an hour, and a canary gets 10
   percent. A bug breaks one order in fifty. How likely is it that the canary
   sees none of it in an hour? How long does it have to run until that chance is
   below 5 percent?
3. **Easy.** Three servers and two workers each have a pool of 20. You roll with
   one extra server and one extra worker at a time. How many connections must
   Postgres allow, and how many for blue-green?
4. **Medium.** Find five things in this Dockerfile that will hurt, and say when
   each of them does. Then repair it.

   ```dockerfile
   FROM golang:latest
   WORKDIR /src
   COPY . .
   ENV DISPATCH_STAFF_TOKEN=9f1c0b7e55d14f0c8a3e2b7d6c
   RUN go build -o /dispatchd ./dispatch/cmd/dispatchd
   ENTRYPOINT /dispatchd
   ```

5. **Hard.** Orders get a new status, `picked_up`, between `assigned` and
   `delivered`. The table has a `CHECK` that lists the allowed ones, and the old
   version doesn't know the word. Plan the releases.
6. **Medium.** This check runs in a pipeline and has never failed. Explain why
   it can't, and repair it.

   ```sh
   gofmt -l . && echo "formatting is fine"
   go test ./... | tee test.log
   echo "tests are fine"
   ```

## Sources

[^docker-stop]:
    Docker,
    [_docker container stop_](https://docs.docker.com/reference/cli/docker/container/stop/),
    Docker Docs, read on 30 December 2026.

[^docker-pid1]:
    Docker,
    [_docker container run_](https://docs.docker.com/reference/cli/docker/container/run/),
    note on PID 1 in the section on `--attach`, Docker Docs, read on 30
    December 2026.

[^docker-entry]:
    Docker,
    [_Dockerfile reference_](https://docs.docker.com/reference/dockerfile/#entrypoint),
    section "ENTRYPOINT", Docker Docs, read on 30 December 2026.

[^docker-port]:
    Docker,
    [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/),
    Docker Docs, read on 30 December 2026.

[^docker-multi]:
    Docker,
    [_Multi-stage builds_](https://docs.docker.com/build/building/multi-stage/),
    Docker Docs, read on 30 December 2026.

[^docker-pin]:
    Docker,
    [_Building best practices_](https://docs.docker.com/build/building/best-practices/#pin-base-image-versions),
    section "Pin base image versions", Docker Docs, read on 30 December 2026.

[^distroless]:
    Google,
    [_"Distroless" Container Images_](https://github.com/GoogleContainerTools/distroless),
    README, read on 30 December 2026.

[^distroless-static]:
    Google,
    [_Documentation for base, base-nossl and static_](https://github.com/GoogleContainerTools/distroless/blob/main/base/README.md),
    distroless, read on 30 December 2026.

[^loadlocation]:
    The Go Authors,
    [_Package time_](https://pkg.go.dev/time@go1.27.5#LoadLocation), function
    `LoadLocation`, Go 1.27.5.

[^k8s-probes]:
    The Kubernetes Authors,
    [_Liveness, Readiness, and Startup Probes_](https://kubernetes.io/docs/concepts/workloads/pods/probes/),
    Kubernetes documentation, read on 30 December 2026.

[^k8s-pod]:
    The Kubernetes Authors,
    [_Termination of Pods_](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/),
    Kubernetes documentation, read on 30 December 2026.

[^pgxpool]:
    Jack Christensen,
    [_Package pgxpool_](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgxpool),
    method `Pool.Close`, pgx 5.14.1.

[^nginx-next]:
    nginx,
    [_Module ngx_http_proxy_module_](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_next_upstream),
    directive `proxy_next_upstream`, read on 30 December 2026.

[^nginx-upstream]:
    nginx,
    [_Module ngx_http_upstream_module_](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#server),
    parameters `max_fails` and `fail_timeout`, read on 30 December 2026.

[^shutdown]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Server.Shutdown),
    method `Server.Shutdown`, Go 1.27.5.

[^gc-guide]:
    The Go Authors,
    [_A Guide to the Go Garbage Collector_](https://go.dev/doc/gc-guide#Memory_limit),
    section "Memory limit", go.dev.

[^gomaxprocs]:
    Michael Pratt and Carlos Amedee,
    [_Container-aware GOMAXPROCS_](https://go.dev/blog/container-aware-gomaxprocs),
    The Go Blog, 2025.

[^pg-conn]:
    The PostgreSQL Global Development Group,
    [_Connections and Authentication_](https://www.postgresql.org/docs/18/runtime-config-connection.html),
    `max_connections`, PostgreSQL 18 documentation.

[^blue-green]:
    Martin Fowler,
    [_Blue Green Deployment_](https://martinfowler.com/bliki/BlueGreenDeployment.html),
    martinfowler.com, 2010.

[^sre-canary]:
    Alec Warner and Štěpán Davidovič,
    [_Canarying Releases_](https://sre.google/workbook/canarying-releases/), in
    _The Site Reliability Workbook_, Google, 2018.

[^parallel-change]:
    Danilo Sato,
    [_Parallel Change_](https://martinfowler.com/bliki/ParallelChange.html),
    martinfowler.com, 2014.

[^pg-alter]:
    The PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    PostgreSQL 18 documentation.

[^pg-locks]:
    The PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 documentation.

[^pg-client]:
    The PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    `lock_timeout`, PostgreSQL 18 documentation.

[^pg-set]:
    The PostgreSQL Global Development Group,
    [_SET_](https://www.postgresql.org/docs/18/sql-set.html), PostgreSQL 18
    documentation.

[^pg-index]:
    The PostgreSQL Global Development Group,
    [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html),
    section "Building Indexes Concurrently", PostgreSQL 18 documentation.

[^systemd-service]:
    The systemd project,
    [_systemd.service_](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html),
    read on 30 December 2026.

[^cloudrun]:
    Google Cloud,
    [_Container runtime contract_](https://docs.cloud.google.com/run/docs/container-contract),
    Cloud Run documentation, read on 30 December 2026.

[^cloudrun-workers]:
    Google Cloud,
    [_Deploy worker pools to Cloud Run_](https://docs.cloud.google.com/run/docs/deploy-worker-pools),
    Cloud Run documentation, read on 30 December 2026.

[^cloudrun-timeout]:
    Google Cloud,
    [_Configure request timeout for services_](https://docs.cloud.google.com/run/docs/configuring/request-timeout),
    Cloud Run documentation, read on 30 December 2026.

## Further reading

- The chapter _Canarying Releases_, cited above. Read it for the arithmetic of
  how much a bad release costs, with and without one.
- Pete Hodgson,
  [_Feature Toggles_](https://martinfowler.com/articles/feature-toggles.html),
  martinfowler.com, 2017. The long version of the section on flags, with the
  kinds told apart by how long they should live.
- The Kubernetes page on
  [probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/), even if
  you don't use Kubernetes. It's the clearest short text on why "alive" and
  "ready" are two questions.
- Michael Pratt and Carlos Amedee on `GOMAXPROCS` in containers, cited above.
