---
title: Architecture of a service
summary:
  How one file that everybody edits becomes four modules, deploy by deploy while
  the service stays up, and what the new shape costs in lines, files, and speed.
type: open
status: reviewed
tags: [go, architecture, modules, dependency-injection, refactoring]
last-verified: 2026-12-30
chapter: 24
terms:
  module of a service: "#what-one-file-cost"
  port: "#payouts-leaves-first"
  adapter: "#payouts-leaves-first"
  dependency injection: "#wiring-by-hand"
  Wire: "#what-wire-and-fx-would-do-for-us"
  Fx: "#what-wire-and-fx-would-do-for-us"
  depguard: "#a-wall-the-linter-checks"
  bounded context: "#how-much-domain-driven-design"
  entity: "#how-much-domain-driven-design"
  value object: "#how-much-domain-driven-design"
  aggregate: "#how-much-domain-driven-design"
  repository: "#payouts-leaves-first"
  domain event: "#how-much-domain-driven-design"
---

# Architecture of a service

## TL;DR

- Cut a service where people change it for different reasons. Start with the
  part that borrows least from the rest, and ship every step.
- A module declares what it needs from outside as small interfaces. One package
  knows all the modules, and it does the connecting.
- Wire by hand with constructors that check what they get. It's ordinary code,
  and a mistake in it shows up at start or in a test.
- Keep a transaction inside one repository method. If two changes must commit
  together, they belong to one module.
- Our cut added about 1,600 lines, and one query got more than thirty times
  slower before we noticed. Half of the cut would have brought most of the good.
  While a service is small, one package is the better shape.

## The dot that wouldn't stop

At five to nine on Monday 21 December, a customer finds last Thursday's tracking
link still open on her phone. The dot on the map is moving. It belongs to Aya
Tan, who brought her dinner four days ago and has just started her Monday shift.
The customer watches her cross two streets, feels strange about it, and calls
Ruben at customer support.

Ruben opens the link too, and then he asks Ines, because she is on call. She
skips the map and asks the server what it is sending:

```console
$ curl -s localhost:8080/track/$TOKEN
{"order_id":1038862,"restaurant":"Pide Corner","status":"paid"}
$ curl -sN localhost:8080/track/$TOKEN/events
...
id: 1916022
event: position
data: {"at":"2026-12-17T19:14:21.6391Z","lat":52.0974,"lng":5.1288}

id: 1916083
event: position
data: {"at":"2026-12-17T19:14:31.976845Z","lat":52.0971,"lng":5.1283}

id: 3214551
event: position
data: {"at":"2026-12-21T08:55:02.36005Z","lat":52.0861,"lng":5.119}

id: 3214612
event: position
data: {"at":"2026-12-21T08:55:12.59208Z","lat":52.0858,"lng":5.1185}
```

The first of these was sent while Aya stood at the customer's door with the
order. The second is where she went afterwards, and the last two are this
morning. Every link from last week does this. It will go on for as long as the
couriers work, because the stream never gets to its last event.

Nobody has touched the code for tracking since the move to Postgres. What did
change is payouts. Nadia Rahman, who keeps the books, had asked which orders
have been paid. Ines wrote that on Friday, her colleague Kofi reviewed it, and
the first payout with it ran at midnight. The whole
[change](./code/lessons/architecture/paid.patch) is about a dozen lines, plus a
test. These are the ones that matter:

```go
	Paid      Status = "paid"
	...
	_, err = tx.Exec(ctx,
		"UPDATE orders SET status = 'paid' WHERE id = ANY($1)", orders)
```

It came with a migration and a test, and all tests passed. Ines and Kofi had
both looked for every place in the payout code that reads the status. The place
they missed is about a hundred lines higher up in the same file, and it belongs
to tracking:

```go
	var until *time.Time
	if order.Status == Delivered {
		until = &order.DeliveredAt
	}
```

An order that is `paid` is no longer `delivered`, so it has no `until`, and the
customer may see everything the courier has done since. The compiler can't
object to an `if`. Neither can `exhaustive` from
[chapter 7](./packages-and-layout.md), which looks at `switch`.

Ines takes the change back at ten past nine, and the dot keeps moving. The code
is the old one, but the rows still say `paid`, a word the old code has never
heard. It takes an `UPDATE` to set them back to `delivered`. An hour later she
notices that the answer to Nadia's question had been in the database all along.
`payout_lines` has a row for every order a courier was paid for.

One line would have repaired this bug, by the way. Set `until` whenever the
order has a time of delivery, and don't ask for the status. You don't need an
architecture for that. The rest of this chapter is about the next bug of this
kind, the one we don't know yet.

## What one file cost

The file is [`store.go`](./code/dispatch-flat/internal/dispatch/store.go), and
it's the one everybody has open. The whole service sits in one package,
`internal/dispatch`, and this is the part of it that talks to Postgres. Before
anybody proposed anything, Kofi counted:

| What                                                       | Flat version            |
| ---------------------------------------------------------- | ----------------------- |
| Lines in `store.go`, of all non-test lines in the package  | 692 of 1,549            |
| Methods on `Store`                                         | 21, 16 of them exported |
| Queries that read an order through the one `scanOrder`     | 7                       |
| Errors of our own that one `statusOf` translates           | 13                      |
| Statements in `store.go` that tests reach without Postgres | 15.5 percent            |
| The same with Postgres                                     | 75.3 percent            |

The length alone is no problem. The standard library has longer files, and
scrolling isn't what broke Monday. Look at the third row. Offers, tracking,
delivery, and the API all use the same `Order` with the same `Status`, and each
of them means something else by it:

```text The status column and what each part reads into it
               ┌─────────────────────┐
  offers   ──> │                     │   may couriers still be asked?
  tracking ──> │    orders.status    │   may the customer still watch?
  payouts  ──> │                     │   does this week pay for it?
               └─────────────────────┘
```

_Figure: Three parts ask one column three questions, so a new answer to the
third changes the first two._

Three people also ask for changes here, for reasons of their own. Marit runs
courier operations and wants offers to go out differently. Leyla owns the
product and has ideas about the map. Nadia has finance rules. All of that
arrives in one file, and whoever edits it has to know what the other two agreed
on.

David Parnas described the way out in 1972. Don't cut a program along the steps
of its processing. List the decisions that are hard or likely to change, and
give each module one of them to hide.[^parnas] For Dispatch that list has four
entries: who's on duty, who gets an order, what a customer may see, and what a
courier earns.

So we'll have four _modules_: `shifts`, `offers`, `tracking`, and `payouts`. The
word is unlucky, because a Go module is a thing with a `go.mod`. In this
chapter, a module is a directory under `internal/` with one subject, a few
packages, and an owner for its tables. It still ships in the same program and
uses the same database.

## Two deploys that change nothing

The service pays 320 couriers every Monday and can't be closed for renovation.
So every step is a normal deploy that can be rolled back. December had taught us
what that takes. A rollback replaces the program, and the rows stay as the new
program wrote them. So no step changes the schema, and no step writes a value
that the old program can't read. That also means that the old program and the
new one can run side by side.

| Deploy | What moves                                                     | Lines left |
| ------ | -------------------------------------------------------------- | ---------- |
|        | Nothing yet                                                    | 1,549      |
| 1      | `store.go` becomes six files, same package                     | 1,590      |
| 2      | Connection, migrations, and error codes to `platform/postgres` | 1,500      |
| 3      | `payouts`                                                      | 1,327      |
| 4      | `shifts`                                                       |            |
| 5      | `tracking`                                                     |            |
| 6      | `offers`, then the wiring, and the old package goes            | 0          |

"Lines left" is what remains in `internal/dispatch`, tests not counted. The
first three deploys are patches in `code/lessons/architecture/steps`, and you
can apply them to a copy. A [script](./code/lessons/architecture/check.sh)
beside them does that, tests the result, and prints the counts of this chapter.
The last three repeat the same moves, and their result is `code/dispatch`. There
you'll also find `internal/access`, which [chapter 25](./security.md) adds and
this chapter ignores, and a few repairs from other chapters.

```console
$ cd code
$ cp -R dispatch-flat dispatch-cut
$ cat lessons/architecture/steps/*.patch | patch -s -E -p1 -d dispatch-cut
$ cd dispatch-cut
$ GOWORK=off go test ./...
```

Deploy 1 is the cheapest thing in this chapter. A package is a directory, and
the compiler doesn't care which file a method is in. `store.go` turned into
`orders.go`, `offers.go`, `shifts.go`, `tracking.go`, and `payouts.go`, with a
few dozen lines left for the constructor and the connection. No line of logic
changed. The package grew by some forty lines, all of them package clauses and
imports.

If you do nothing else from this chapter, do that. And it has a use beyond
comfort, because now you can ask the compiler what one subject borrows from the
rest. Compile its file alone:

```console
$ go build -gcflags=-e ./internal/dispatch/payouts.go
# command-line-arguments
internal/dispatch/payouts.go:70:36: undefined: Payout
...
internal/dispatch/payouts.go:97:10: undefined: Store
internal/dispatch/payouts.go:97:54: undefined: Week
internal/dispatch/payouts.go:97:74: undefined: PayoutRun
internal/dispatch/payouts.go:99:10: undefined: PayoutRun
internal/dispatch/payouts.go:99:23: undefined: ErrWeekOpen
...
```

`-e` tells the compiler to report all errors and not stop after ten.[^compile]
We ran it on all five new files, and sorted the names:

| File          | Borrows from the rest of the package                                  |
| ------------- | --------------------------------------------------------------------- |
| `payouts.go`  | `Store`, `Payout`, `PayoutRun`, `Week`, `ErrWeekOpen`                 |
| `shifts.go`   | `Store`, `Shift`, three errors, the Postgres error codes              |
| `tracking.go` | `Store`, `Point`, `Position`, `trackUpdate`, two statuses, two errors |
| `orders.go`   | `Store`, `Order`, three errors, the Postgres error codes              |
| `offers.go`   | `Store`, `Order`, `Offer`, `Point`, `queryOrder`, and a dozen more    |

This is the order of the cut, written by the compiler. Everything `payouts.go`
borrows is about payouts, except `Store`, so it can leave first. `offers.go`
holds on to half the package, `orders.go` included, so those two go last and
together.

The list has two blind spots. Without the rest of the package, `Store` is an
unknown type, so calls to its other methods aren't reported. And `payouts.go`
reads the `orders` table in a string, where no compiler looks. The second one
will come back.

Deploy 2 moves the plumbing that every module will need: opening the pool,
migrating, and asking whether an error is a unique violation. That's
[`internal/platform/postgres`](./code/dispatch/internal/platform/postgres/postgres.go),
and it knows nothing about couriers.

## Payouts leaves first

In the flat version, `RunPayouts` reads legs and orders in one query, computes
who gets what, opens a transaction, and writes. The arithmetic has a test.
Everything around it is only tested with a database, even the check that refuses
a week that hasn't ended. In the new module the same use case looks like this
([`service.go`](./code/dispatch/internal/payouts/service.go)):

```go
func (s *Service) Pay(
	ctx context.Context, week Week, dryRun bool,
) (Run, error) {
	if !dryRun && s.deps.Now().Before(week.End()) {
		return Run{}, ErrWeekOpen
	}
	legs, err := s.deps.Legs.Delivered(ctx, week.Start(), week.End())
	if err != nil {
		return Run{}, fmt.Errorf("read week %s: %w", week, err)
	}
	computed, err := Compute(legs)
	if err != nil {
		return Run{}, err
	}
	run := Run{Week: week, DryRun: dryRun, Payouts: computed}
	if dryRun {
		return run, nil
	}
	if run.Created, err = s.deps.Repository.Save(
		ctx, week, computed, s.deps.Now(),
	); err != nil {
		return Run{}, fmt.Errorf("save week %s: %w", week, err)
	}
	...
```

There's no SQL in it and no order. `s.deps` holds two interfaces, declared right
above it, in the package that uses them:

```go
type Repository interface {
	// Save stores, atomically, the payouts of couriers who have none for the
	// week yet, and says how many those were. Nobody is paid twice, however
	// often or concurrently it is called.
	Save(
		ctx context.Context, week Week, payouts []Payout, now time.Time,
	) (int, error)
	// List returns the payouts of a week by courier, without their lines.
	List(ctx context.Context, week Week) ([]Payout, error)
}

// Legs says who carried what.
type Legs interface {
	// Delivered returns the legs of orders delivered in [from, to).
	Delivered(ctx context.Context, from, to time.Time) ([]Leg, error)
}
```

A _leg_ is the part of a delivery that one courier carried. A _repository_ is
where a module keeps its data, described without saying how. Interfaces like
these two are called _ports_, and the code that fits something real to a port is
an _adapter_. The words are Alistair Cockburn's. He wanted applications that
run, and can be tested, without their screen or their database. A port, to him,
is a conversation with a purpose.[^cockburn] Try your own interfaces on that
sentence. "Who carried what last week?" is a conversation. `Store` turned into
an interface with 21 methods isn't one.

Go makes this cheap, for the reason [chapter 3](./structs-methods-interfaces.md)
gave. A type fits an interface by having the methods, so the old `Store` can
answer the new module by growing one method. This is all that's left of
`payouts.go` in the old package, apart from the JSON:

```go
// Delivered implements [payouts.Legs] for as long as orders live here.
func (s *Store) Delivered(
	ctx context.Context, from, to time.Time,
) ([]payouts.Leg, error) {
	rows, err := s.db.Query(ctx, `
		SELECT l.order_id, l.courier_id, l.meters, o.tip_minor, o.currency
		FROM delivery_legs l JOIN orders o ON o.id = l.order_id
		WHERE o.status = 'delivered'
		  AND o.delivered_at >= $1 AND o.delivered_at < $2
		ORDER BY l.order_id, l.courier_id`, from, to)
	...
```

And `main` introduces them to each other:

```go
	pay, err := payouts.New(payouts.Deps{
		Repository: payoutsdb.New(db),
		Legs:       store,
		Now:        cfg.Clock(),
	})
```

One rule kept us safe through all six deploys. The old package may import a new
module, and a new module never imports the old package. After the first such
import, Go enforces it for you, because the other direction would be a cycle. So
nothing that has moved out can come to depend on what stayed behind.

Types that two sides share are the awkward part. Tracking and offers both use
`Point`. Ours is on thirteen lines, and one commit can rename those. In a code
base where it's on three thousand, that commit can't be reviewed, and it
conflicts with everybody's work. Go has type aliases for this situation. They
were added so that a type can move between packages while the code that uses it
follows bit by bit.[^go19] In the old package, one line like this is enough
until the last user has moved:

```go
type Point = geo.Point
```

The deploy pays off in the tests. Paying a week, refusing an open one, and
paying twice are now tested against a
[repository in memory](./code/dispatch/internal/payouts/memory/memory.go). That
needs no container and finishes in milliseconds.

### Old and new pay the same week

Tests don't settle whether you may switch over a program that moves money. Let
old and new do the same work on the same data, and compare. A dry run exists
already, so for payouts that costs two requests. We took the seeded database of
this book and moved the clock to Monday 18 January. Then we started three
servers on it: the flat one, the one after deploy 3, and the final one. The
final one also creates the sign-in tables of [chapter 25](./security.md), which
the other two never look at.

For the week of 4 January, all three answered with the same 29,500 bytes. For
the week of 11 January they agreed again. Then we let them pay the first week
for real, at the same moment:

```text
final     {"created":320,"payouts":320}
deploy 3  {"created":0,"payouts":320}
flat      {"created":0,"payouts":320}
```

One of them created all 320 payouts, and the other two found the work done. The
tips in the payouts add up to 3,780.00 euros, and so do the tips on the orders.
Which server wins is luck. The guarantee that only one does was never in Go.
It's the primary key on courier and week, together with
`ON CONFLICT DO NOTHING`, and all three versions rely on it.

That's why the schema stayed as it was. When the rules that must never break
live in the database, two generations of a program can work in front of it, and
you can roll back. If your cut does need a new schema, make that a change of its
own. Add the new column, let both versions work, and remove the old one when the
last old program is gone.[^parallel]

The other three deploys go the same way. Shifts borrows little but its own
types. Tracking takes `Point` out into a package `geo`, and it gets two ports
that the old `Store` answers for the time being. Offers goes last and takes the
orders with it. By then every method of `Store` has a new home, the ports are
answered by the modules themselves, and the last deploy deletes
`internal/dispatch`.

## What a module looks like

After deploy 6, every module has the same shape, whether it needs it or not.
This is offers, the largest, which does:

```mermaid
flowchart LR
  accTitle: The packages of the offers module and their imports
  accDescr: The packages httpapi, postgres, memory, offerstest and app all import the core package offers. The core imports only geo and money.
  H[httpapi] --> C["offers<br/>rules, use cases, ports"]
  P[postgres] --> C
  M[memory] --> C
  T[offerstest] --> C
  A[app] --> C
  C --> G[geo]
  C --> Y[money]
```

_Figure: Everything that knows a protocol or a database imports the core, and
the core imports a map point and an amount._

The core, `internal/offers` itself, has the types, the rule for who's nearest,
and one `Service` with a method per use case. `httpapi` turns requests into
calls. `postgres` and `memory` each implement `Repository`. `offerstest` checks
both.

The interesting port is the one for couriers. To send offers, the module must
know who's on duty and where they are. Shifts knows the first, tracking the
second. Offers could import both. It asks a question of its own instead:

```go
// Fleet says which couriers are on duty and where they are.
type Fleet interface {
	// Located returns couriers on duty with a position no older than since.
	Located(ctx context.Context, since time.Time) ([]Courier, error)
}
```

The answer is put together in `internal/app`, the only package that knows every
module. [`adapters.go`](./code/dispatch/internal/app/adapters.go) holds all the
conversations between them:

```go
// Located implements [offers.Fleet].
func (f fleet) Located(
	ctx context.Context, since time.Time,
) ([]offers.Courier, error) {
	open, err := f.app.shifts.OnDuty(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]int64, len(open))
	for i, shift := range open {
		ids[i] = shift.Courier.ID
	}
	latest, err := f.app.tracking.Latest(ctx, ids, since)
	if err != nil {
		return nil, err
	}
	couriers := make([]offers.Courier, 0, len(open))
	for _, shift := range open {
		if at, ok := latest[shift.Courier.ID]; ok {
			couriers = append(couriers, offers.Courier{ID: shift.Courier.ID, At: at})
		}
	}
	return couriers, nil
}
```

It's dull code, two loops and a map, and there's more of it than you'd like.
What it gives back is that `offers.Courier` has two fields. The module can't
start depending on a courier's zone or name by accident.

Tracking has the same arrangement in the other direction. It asks for a
`Delivery`, and the adapter fills one in from an order:

```go
	return tracking.Delivery{
		OrderID: o.ID, Restaurant: o.Restaurant, Status: string(o.Status),
		CourierID: o.CourierID, From: o.AssignedAt, To: o.DeliveredAt,
		Done: o.Status == offers.Delivered,
	}, nil
```

Look at the last field, and then think of Aya. If somebody adds `Paid` to the
statuses of offers, this line is wrong again, and the page never says that the
food arrived. But the dot stands still, because `To` comes from the time of
delivery and doesn't ask for a status. And there's little reason left to add
that status. Payouts has no order to write it to. When Nadia asks what has been
paid, the code at hand is `payout_lines`, and exercise 5 answers her with it.

Often you don't need an adapter at all. Tracking's third port, `Duty`, has the
one method `IsOnDuty`. The service of shifts happens to have it, so the wiring
passes that service as it is.

## Wiring by hand

Each module has one file that says what it takes to run it. For offers that's
[`wire.go`](./code/dispatch/internal/offers/wire.go):

```go
// Deps is what the module needs from outside.
type Deps struct {
	Repository Repository
	Fleet      Fleet
	Now        func() time.Time
	// NewToken returns an unguessable string, such as rand.Text does.
	NewToken func() string
	// Couriers is how many couriers get an offer at once, and TTL how long
	// they have to answer.
	Couriers int
	TTL      time.Duration
}

// New returns the module's service, or says what is missing.
func New(d Deps) (*Service, error) {
	switch {
	case d.Repository == nil || d.Fleet == nil:
		return nil, errors.New("offers: Repository and Fleet are required")
	case d.Now == nil || d.NewToken == nil:
		return nil, errors.New("offers: Now and NewToken are required")
	case d.Couriers <= 0 || d.TTL <= 0:
		return nil, errors.New("offers: Couriers and TTL must be positive")
	}
	return &Service{deps: d}, nil
}
```

_Dependency injection_ is a long name for this: a type gets what it needs from
whoever creates it, and never goes looking. No package reads the environment or
opens a connection on its own, and there's no global logger to reach for. The
linter configuration has `gochecknoglobals` and `gochecknoinits` switched on,
for the reasons in [chapter 7](./packages-and-layout.md). `rand.Text` (Go 1.24),
which makes the tracking tokens, is passed in by the wiring. So is the clock,
and that's how a test can stand at the last second of a week.

A struct reads better than a constructor with six parameters, and it has one
weakness. When you add a field to `Deps`, every caller still compiles and passes
nil. That's what the check in `New` is for. Delete the `Fleet` line from the
wiring, and the program refuses to start:

```text
dispatchd: offers: Repository and Fleet are required
```

The check isn't perfect. A nil `*Repository` inside the interface gets past it,
which [chapter 3](./structs-methods-interfaces.md) explained at some length.
We've never had one in the wiring, where every value comes straight from a
constructor.

[`app.Wire`](./code/dispatch/internal/app/wire.go) then calls the constructors,
from top to bottom. There's one knot in it. Offers needs tracking, for
positions. Tracking needs offers, for deliveries. Somebody has to be created
first:

```go
	// Offers and tracking need each other: tracking asks offers about orders,
	// and offers asks tracking where couriers are. The adapter for the fleet
	// reads a.tracking when it is called, by which time it is set.
	a.offers, err = offers.New(offers.Deps{
		Repository: d.Repositories.Offers,
		Fleet:      fleet{a},
		Now:        now,
		NewToken:   rand.Text,
		Couriers:   d.Config.OfferCouriers,
		TTL:        d.Config.OfferTTL,
	})
```

This works because of a rule we hold all constructors to: check and store what
you were given, but don't call it. A constructor that asks the fleet for
couriers would find `a.tracking` still nil. Exercise 3 has one that does. If you
find several knots like this between two modules of your own, don't get clever
with adapters. Merge the two.

And this is what remains of `main`:

```go
func run(
	ctx context.Context, getenv func(string) string, logs, out io.Writer,
) error {
	cfg, err := config.Load(getenv)
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	return app.Run(ctx, cfg, logs, out,
		func(ctx context.Context, a *app.App) error { return a.Serve(ctx) })
}
```

It loads the configuration, and
[`app.Run`](./code/dispatch/internal/app/open.go) opens the database, wires, and
cleans up. `dispatch-worker` has the same `main` with `a.Work` in place of
`a.Serve`. The
[test of the whole service](./code/dispatch/internal/app/app_test.go) calls
`app.Wire` as well and passes the repositories in memory. It takes an order from
offer to delivery over real HTTP, so a hole in the wiring turns up there, before
any deploy.

### What Wire and Fx would do for us

Two libraries come up whenever Go people argue about this. _Wire_, from Google,
generates the wiring code. _Fx_, from Uber, works it out while the program
starts. To compare them we built the same
[small service](./code/libs/wiring/service/service.go) three times, with a
clock, shifts, and offers in it. By hand, it's this:

```go
func wire(limits service.Limits) (*service.Offers, error) {
	now := service.NewClock()
	shifts := service.NewShifts(now)
	return service.NewOffers(shifts, now, limits)
}
```

With Wire, you list the constructors in any order, and a command writes the
function:

```go
func wireOffers(limits service.Limits) (*service.Offers, error) {
	wire.Build(
		service.NewClock,
		service.NewShifts,
		wire.Bind(new(service.Fleet), new(*service.Shifts)),
		service.NewOffers,
	)
	return nil, nil // Wire reads this function and never runs it
}
```

The generated function has the same three calls as ours. Nothing of Wire is left
in the program. With Fx there's no generated code. You hand it constructors, and
it matches their parameter types by reflection:[^fx-container][^dig]

```go
	fx.Provide(
		service.NewClock,
		fx.Annotate(service.NewShifts, fx.As(new(service.Fleet))),
		service.NewOffers,
	),
```

What separates them is how you learn that a constructor is missing. We left out
the shifts, three times:

```text
by hand   not enough arguments in call to service.NewOffers
            have (service.Clock, service.Limits)
            want (service.Fleet, service.Clock, service.Limits)

Wire      inject wireOffers: no provider found for .../service.Fleet
            needed by *.../service.Offers in provider "NewOffers"

Fx        could not build arguments for function ".../withfx".use (...):
          failed to build *service.Offers: missing dependencies for
          function ".../service".NewOffers (...): missing type:
          service.Fleet
```

The first message comes from the compiler and the second from Wire's generator.
Fx finds out when the program starts. Ours is from a unit test with its
`ValidateApp`,[^fx-validate] and you should write that test if you use Fx. The
program grew from 2.5 to 6.8 MB with Fx, and it brought 23 packages from five
modules. Wire added none.

Then there's upkeep. Google's Wire is archived. Its last release is v0.7.0 of
August 2025, and the README says it's no longer maintained.[^wire] A small fork,
`goforj/wire`, is active, with v1.5.0 of December 2026, and it generated the
same code for us.[^goforj] So don't start with Google's Wire today. If you have
it, the generated code keeps compiling. Move to the fork, or to your own
constructors, when the generator stops working with a new Go.

Fx had its last release, v1.24.0, in May 2025, and its last commit in December
of that year. It isn't archived.[^fx] It does more than wiring. It starts and
stops the parts of a program in order, with timeouts.[^fx-lifecycle] Uber says
nearly all its Go services are built on it. That's the situation it's for.
Hundreds of services need the same logger, metrics, and server, and one team
ships those as an Fx module. For one service, you'd give up a compiler error and
get little for it.

Wire by hand. Ours is about a hundred lines for the whole service, and any Go
developer can read them. When you maintain ten files like it, look at Fx again.

## A transaction fits in one method

Kofi's first question about ports was where the transaction goes. Accepting an
offer updates the offer, updates the order, and closes the other offers, and it
must do all three or none. In TypeScript he'd have opened a transaction in the
service and passed it along to each repository.

You can do that in Go. Then the core has a parameter that only means something
to Postgres, and the version in memory has to pretend. So the port doesn't talk
about transactions. It names one thing that happens, and it states the
guarantee:

```go
	// Accept assigns the order to the courier and closes its other offers. Of
	// all who accept one order, exactly one succeeds. The others get ErrTaken,
	// and a late one ErrExpired. A courier who carries an order gets ErrBusy.
	// ...
	Accept(
		ctx context.Context, offerID, courierID int64, now time.Time,
	) (Order, error)
```

How the guarantee is kept is up to the
[adapter](./code/dispatch/internal/offers/postgres/postgres.go). The one for
Postgres uses a transaction and a row lock:

```go
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		...
		// Everyone who wants this order queues on its row. Locking it before
		// touching any offer keeps two acceptances from deadlocking.
		current, err := lockOrder(ctx, tx, orderID)
		if err != nil {
			return err
		}
		if current.Status != offers.Ready {
			order = current
			return repeated(ctx, tx, offerID)
		}
		order, err = assign(ctx, tx, offerID, orderID, courierID, now)
		return err
	})
```

`repeated` returns `ErrTaken`, unless this courier is the one who won and is
only asking twice. The repository in memory holds a mutex. The service calls
`Accept` and doesn't know which it got.

This puts a decision into the adapter that you may want to see in the core: the
check that the order is still `Ready`. We went back and forth on that. We could
load the order, decide in Go, and save it. That only works under a lock or with
a retry, and either would show up in the port. The price of our way is that the
rule now exists twice, once per adapter. The suite in the next section holds the
two together.

You can also make the methods of a port too small. Suppose payouts had
`AddPayout` and `AddLine`. The connection drops between them, the next run sees
that the courier has a payout, and it skips the lines for good. Exercise 4 has
that bug. `Save` takes the whole week because the whole week is the unit.

Between modules there's no transaction at all, and that forces a useful question
about each pair. Must these two commit together? When an order is delivered, the
order and its leg must, so both belong to offers, and `Deliver` writes both.
Paying and delivering don't. Payouts reads a week that is over. If it fails, the
worker tries again on the next tick, and the primary key makes the repeat
harmless.

Sometimes a commit must lead to something in another module, and that must not
get lost. Then write a row about it in the same transaction, and let a worker
deliver it. That's the _transactional outbox_.[^outbox] Dispatch has no such
case yet, so it has no outbox.

We did lose two guarantees. The flat version stored a position with a single
statement, `INSERT ... WHERE EXISTS` an open shift. Now tracking asks whether
the courier is on duty, and then inserts. A shift can end between the two, and
then one position too many is stored. The customer sees it only if the shift
ended in the middle of a delivery.

The other one is about offers. The flat version chose couriers with one query,
so it saw one moment. Now there are four queries, and a courier may accept
another order between the third and the fourth. The unique index still refuses
the second order, and the courier reads that they're busy. We can live with
both.

## One suite, two repositories

There are two repositories per module, and tests of the core use the one in
memory. If it behaves differently from Postgres, those tests prove something
about a program nobody runs. So the contract is itself a test, a _conformance
suite_ like the ones in [chapter 21](./testing.md). Each module has one, and any
repository can be put through it:

```go
func Run(t *testing.T, newRepository func(*testing.T) offers.Repository) {
	for name, test := range map[string]func(*testing.T, offers.Repository){
		"orders":         testOrders,
		"offers":         testOffers,
		"accept":         testAccept,
		"one winner":     testOneWinner,
		"deliver":        testDeliver,
		"expired offers": testExpiry,
	} {
		t.Run(name, func(t *testing.T) { test(t, newRepository(t)) })
	}
}
```

The test for memory is one call to it. The
[one for Postgres](./code/dispatch/internal/offers/postgres/postgres_test.go)
makes the same call, and adds a case with two transactions that only a database
can get wrong. To see what the suite is worth, we made the version in memory
forget that a courier can carry only one order:

```text
--- FAIL: TestRepository/accept (0.00s)
    offerstest.go: Accept while carrying = <nil>
    offerstest.go: OpenOffers after ErrBusy = [], <nil>
    offerstest.go: Carrying (-want +got):
          []int64{
          	7,
        + 	7,
          }
```

Courier 7 is carrying two orders, and the suite names the promise that was
broken. The tests of the core and of the whole service noticed nothing. They
went on passing with a fleet of couriers who can be in two places.

Then Ines broke the other one. She removed `FOR UPDATE` from `lockOrder`, the
lock that decides who wins. The conformance suite passed, and it went on passing
when she ran the test for one winner a hundred times. Only one test in the
package noticed, `TestSweepDuringAccept`, and it was written for the expiry
sweep, not for this.

The test started eight goroutines that all accepted the same order. But the
connection pool of a new test has one open connection. The first courier took it
and was done before the other seven had connected, so there was no race to win.
That depends on the machine. With a slower Postgres, in a container held to one
core, the same test failed in 21 runs out of 40. A suite can only promise what
it manages to provoke. Ines made the eight connect first, and without the lock
the test now fails ten times out of ten. Exercise 6 gives you the blind version.

## A wall the linter checks

All of this holds until a Friday afternoon when somebody needs one field from
another module. Go's own rule about `internal` doesn't help, because everything
here is inside the same `internal`. The import would compile, and it would even
work.

[Chapter 7](./packages-and-layout.md) put _depguard_ into the linter
configuration. It's a linter that compares the imports of a file with lists you
write.[^depguard] Dispatch has two kinds of rule in its `.golangci.yml`. One
keeps protocols and databases out of every core, and the other keeps the modules
apart:

```yaml
core:
  list-mode: lax
  files:
    - "**/internal/{access,shifts,offers,tracking,payouts}/*.go"
    - "!**/internal/*/{postgres,memory,httpapi,*test}/*.go"
    - "!$test"
  deny:
    # ...
    - pkg: github.com/jackc/pgx
      desc: the core declares a port; a postgres adapter implements it
    # ...
payouts:
  files: ["**/internal/payouts/**"]
  deny: [*access, *shifts, *offers, *tracking]
```

The names with a star are YAML references to entries further up. To try the
rules, we gave `payouts/service.go` a pool and the offers service, which is
roughly how December's change would look in the new code:

```console
$ go build ./... && golangci-lint run ./...
internal/payouts/service.go:8:2: import
  'example.com/dispatch/internal/offers' is not allowed from list
  'payouts': modules meet in internal/app (depguard)
internal/payouts/service.go:9:2: import
  'github.com/jackc/pgx/v5/pgxpool' is not allowed from list 'core': the
  core declares a port; a postgres adapter implements it (depguard)
...
```

It builds, and it doesn't get through CI. Write the `desc` with care. It should
say where the code belongs, because its reader has just learned where it
doesn't.

Now the blind spot from before. Depguard reads imports, and SQL is a string. An
`UPDATE orders` in `payouts/postgres` passes every check we have shown, and
that's the very statement that sent Aya's Monday to a stranger. We leave it to
review, plus the rule that each table has one owner. If you'd rather not rely on
people, exercise 7 is a test that reads the SQL. You can also give each module
its own Postgres role, which is stricter and makes every migration a little more
work.

## How much domain-driven design

By now somebody has said "that's domain-driven design" and somebody else has
rolled their eyes. Both have a point. Eric Evans wrote the book, and he also
keeps a free summary of its definitions,[^evans] which is what we use here. We
went through them and asked what each one did for Dispatch.

| Idea                      | In Dispatch                              | Worth it?                       |
| ------------------------- | ---------------------------------------- | ------------------------------- |
| Bounded context           | The four modules                         | Most of the value               |
| Value object              | `money.Amount`, `payouts.Week`           | Yes, early                      |
| Entity                    | `offers.Order`, a shift                  | Yes, and Go needs no base class |
| Aggregate                 | An order with its offers and legs        | Yes, as a question              |
| Repository                | One per module, named after what happens | Yes                             |
| Domain event              | None                                     | Not yet                         |
| Factories, specifications | None                                     | A function did                  |

A _bounded context_ is the part of a system in which one word has one meaning. A
"delivered" order is done with for offers, the last event of the stream for
tracking, and a line of pay for payouts. December's bug was one column trying to
be all three. It's also why two modules each have a type called `Leg` with the
same four fields. We'll pay for that duplicate in a moment.

A _value object_ is defined by its content alone and never changes, like an
amount of money. An _entity_ stays the same thing while its content changes,
like order 1048211 on its way from ready to delivered. In Go, a value object is
best a small struct with unexported fields and a constructor that checks, and
you compare it with `==`. `payouts.Week` can only be made from a Monday, so no
function in the module has to ask.

An _aggregate_ is a group of objects that has to be consistent as a whole, and
it's the unit of a transaction.[^evans][^aggregate] Books show it as an object
you load, change through methods, and save. We kept the question and left the
object. "What must be true at every commit?" gave us the order with its offers
and legs, and with them the methods of the port. But the guard is a row lock and
a unique index. To change two columns, nobody has to load an order with all its
offers.

Our `Service` types hold the use cases, and `Order` has hardly any methods.
Martin Fowler has a name for objects without behavior, the anemic domain model,
and it isn't a compliment.[^anemic] In payouts the rules are in the core, in
plain functions, `Compute` above all. In offers, some of them are in SQL. That's
a real price, and we paid it for guarantees that hold when two servers run.

Evans gives a repository only to an aggregate as a whole, so there's none for a
single offer or a leg. `offers.Repository` comes to twelve methods, which is a
lot for an interface in Go, but the module does ask for twelve different things.
Don't let anybody sell you this layer as a way to replace Postgres one day. We
never will. The second implementation is the one in memory, and the tests use it
every day.

A _domain event_ is a record that something happened which others care about.
Offers could publish "order delivered", and tracking and payouts could listen.
Today both of them ask when they want to know. If the answer doesn't come, they
ask again, and nothing is lost in between. Events pay off when the modules are
no longer in one program, or when the list of listeners keeps growing. At that
point you'll also want the outbox.

## The bill

This is what `check.sh` counted on 30 December, without `internal/access` and
`httpx/auth.go`, which came with sign-in:

| Counted                            | Flat         | Modules      |
| ---------------------------------- | ------------ | ------------ |
| Go files, tests not included       | 14           | 44           |
| Lines in them                      | 2,364        | 4,227        |
| Lines of tests                     | 713          | 2,082        |
| Packages                           | 6            | 31           |
| Interfaces                         | 1            | 10           |
| Longest file, in lines             | 692          | 341          |
| Statements tested without Postgres | 35.2 percent | 62.9 percent |

The last row counts every statement of the program except the repositories in
memory, which exist only for tests. The four cores alone reach 82 percent, and
the adapters for Postgres 0. That's what the ports bought.

At least 220 of the new lines came after the cut, from other chapters. That's
two whole files, and what the configuration and `dispatchctl` have grown by.
Without them, at most 4,007 lines do what 2,364 did before. That's still about
two thirds more code to do the same job. The four repositories in memory are a
good part of that. Much of the rest is types that say almost the same thing. The
flat version had one `Order`. Now there's the order, its JSON, a request body, a
`Delivery`, and two kinds of `Leg`. Some service methods only pass a call along
to the repository.

One cost isn't in the table, and you'll feel it every day. "Go to definition" on
`s.deps.Repository.Save` ends at an interface. To reach the SQL, you ask the
editor for implementations and pick one of two.

It isn't quite the same job either. If you compare the two directories, you'll
find three kinds of difference. Sign-in and the tokens belong to
[chapter 25](./security.md). A few are repairs we made later, each for its own
reason. A courier who accepts or delivers twice gets the order again and no 409,
and a client who hangs up is no longer logged as a 500. Those come from chapters
17 and 23. `dispatchctl` reads `--courier 0404` as a decimal number and prints
its help to standard output, as [chapter 19](./command-line-and-config.md) asks,
and since [chapter 14](./releasing-programs.md) it knows its version. The new
server also reports itself not ready for a few seconds before it closes the
port.

The third kind is ours, and we hadn't planned it. `POST /orders` used to accept
a `status` and ignore it. The module has a request type of its own, so now the
answer is 400. An unknown currency in a row is an error where it used to pass,
the worker logs "offers sent" once per round, and some error texts have new
words. With clients we don't control, that 400 would have been a breaking
change. We compared old and new answers for payouts, and we should have done it
for every route.

To see what a change costs, we made one in both, as
[two](./code/lessons/architecture/bonus-flat.patch)
[patches](./code/lessons/architecture/bonus-modules.patch). Marit wants a euro
extra for couriers who carry a big order, one with at least a hundred euros of
food. Payouts knows the tip of a leg and nothing about the food, so the new fact
has to travel:

```console
$ cd code/lessons/architecture
$ git apply --stat bonus-flat.patch
 internal/dispatch/dispatch_test.go |    4 ++--
 internal/dispatch/store.go         |   25 ++++++++++++++++---------
 2 files changed, 18 insertions(+), 11 deletions(-)
$ git apply --stat bonus-modules.patch
 internal/offers/memory/memory.go         |    2 +-
 internal/offers/offerstest/offerstest.go |    3 ++-
 internal/offers/order.go                 |    2 +-
 internal/offers/postgres/postgres.go     |    8 ++++----
 internal/payouts/payout.go               |   17 ++++++++++++-----
 internal/payouts/payout_test.go          |    6 +++---
 6 files changed, 23 insertions(+), 15 deletions(-)
```

Two files against six. If anybody promises you that modules make every change
smaller, show them this. A change inside one module has less code around it to
worry about. A change that crosses the border costs more, because the border is
where things are written down twice. At least the compiler walks you along it.
When only payouts had the new field, the adapter stopped the build:

```text
internal/app/adapters.go:74:24: cannot convert leg (variable of struct type
offers.Leg) to type payouts.Leg
```

That's thanks to a detail in the adapter. It writes `payouts.Leg(leg)`, and Go
allows this conversion only while both structs have the same fields.[^spec-conv]
Had we copied field by field, the new one would have been zero, and every big
order would have paid as a small one.

The last cost is speed, and it surprised us. The flat version chose couriers
with one query that joined shifts, positions, orders, and offers. Now four
questions go to the database one after another: who's on duty, where everybody
is, who's carrying, who was asked already. On an Apple M4 Pro with Go 1.27.5 and
a small database, nobody would notice. Either version takes about a quarter of a
millisecond. Then we loaded a day of positions, one every ten seconds from each
of 60 couriers:

```chart
type: bar
title: Choosing couriers for one order
subtitle: Median of five runs with 518,460 positions, Postgres 18
unit: " ms"
labels: ["Flat, one query", "Modules, first try", "With an index on the time", "Port takes courier IDs"]
series:
  - name: Time
    values: [0.24, 8.5, 0.9, 0.34]
source: Both benchmarks are in the solution to exercise 8.
```

_Figure: The first question we asked across the border read every position there
was._

In that first try, the port `Latest` asked tracking for the last position of
everybody seen in the last ten minutes. The old query asked only about couriers
on duty, one by one, straight through an index. No index begins with the time,
so Postgres read the whole table and threw nearly all of it away. Adding one
takes a single statement and no change to any interface, and it brings the time
down to 0.9 milliseconds. In the middle of the night, do that.

We changed the port, because the question was still a poor one. This data has
one report every ten seconds, and the question covers ten minutes. So even with
the new index, Postgres reads sixty positions per courier to use one. It also
has to update that index for every position that comes in. Now `Latest` gets the
IDs of the couriers it should look for. Five files changed, and it takes 0.34
milliseconds with the index we had. `dispatch/` has since got another one after
all, for a courier on duty whose phone has gone quiet. Without it, Postgres can
walk back through everything that phone ever sent. That index was added after
the cut. Exercise 8 starts from the first try, on a fresh database.

A join in SQL never tells you that two modules met in it. When you split one up,
measure with as many rows as production has.

## When flat was right

Read the bill again and picture it in October. There were two people, Dispatch
wasn't live yet, and we didn't know whether offers should go to three couriers
or ten. The flat package was right then. Kofi moved a method between subjects
twice in the first month, and each time it was a cut and a paste. With ports in
between, he'd have been moving borders. Fowler has seen the same with whole
services. The good boundaries are hard to see at the start, so begin with one
thing and cut it later.[^monolith]

Counting lines won't tell you when to cut. We'd wait for two of these signs:

- A change to one subject breaks another, and nobody involved could have seen it
  in the diff.
- People who ask for different things keep meeting in the same file.
- Logic worth testing can only be tested with a database.

In December we had all three, so it was right to cut. But we cut more than we
had to. Splitting the file, moving payouts, and giving tracking a `Delivery` of
its own would have done most of the good. The split cost forty lines. The pay
rules, which handle other people's money, got tests that run anywhere. And no
new status can move the dot again.

What did we get for going on? The rules of offers can be tested without Postgres
as well, and offers is where the races are. One lint rule covers every module,
and whoever knows one knows the layout of all. That's worth its price when
several people change the service every week. With two of you, stop after those
three steps, and come back when one of the signs does. Shifts shows what the
uniform costs. It has two tables, hardly any rules, and five packages. In a
service of its own, its handlers would call the repository.

If you see only one of the signs, split the file and leave it there.

What we wouldn't do is start with separate programs. A border between packages
can be moved in an afternoon with a compiler to help. Across a network, the same
move takes two deploys and a new version of an API.

On the Monday after deploy 3, payday ran again, and Nadia got her list, straight
from `payout_lines`. The dots of last week stood still, each in front of
somebody's door.

## Cheat sheet

| Situation                          | Do this                                                           |
| ---------------------------------- | ----------------------------------------------------------------- |
| One huge file                      | Split it by subject inside the package first                      |
| What does this file borrow?        | `go build -gcflags=-e ./pkg/file.go`                              |
| Which part leaves first?           | The one that borrows least from the rest                          |
| Moving while live                  | Old may import new, never the reverse                             |
| A deploy you can take back         | No new schema, and no new values in the rows                      |
| A type moves to another package    | `type Point = geo.Point` until its last user has followed         |
| Is the new version right?          | Run both on the same data and compare                             |
| A module needs something           | Declare a port in the module, in its own words                    |
| Modules need each other            | An adapter in the one package that knows both                     |
| A field in `Deps` may be forgotten | `New(Deps) (*Service, error)` checks                              |
| Wiring                             | By hand. Constructors store, and don't call                       |
| Several writes, all or nothing     | One repository method that names the event                        |
| All or nothing across two modules  | Merge them, or make the second step repeatable                    |
| Two implementations of a port      | One conformance suite, run against both                           |
| Keep modules apart                 | depguard for imports, and a test or review for SQL                |
| Copy between two equal structs     | Convert, `payouts.Leg(leg)`, so that a new field breaks the build |

## Self-check

1. The first payout with status `paid` ran at midnight, and all tests were
   green. What kind of test would have caught the moving dot, and why did nobody
   write it?
2. Why did `payouts` leave the old package first and `offers` last? What would
   have happened the other way around?
3. `app.Wire` passes `fleet{a}` to offers while `a.tracking` is still nil. Why
   does that work, and which change in `offers.New` would break it?
4. What would go wrong if the `Accept` method of the port had a `pgx.Tx` as a
   parameter?
5. Someone proposes a single shared package `domain` with one `Leg` for offers
   and payouts. What gets better, and what gets worse?
6. Suppose deploy 3 had also added a column that payouts needs. What could you
   no longer do on the day of the deploy?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Make a copy of `dispatch-flat` and apply only the first patch. List
   what `tracking.go` borrows, with the compiler. Which of those names go to
   `geo`, and which into the new module? Then read the file for what the
   compiler can't see: which two questions does tracking have to ask another
   module?
2. **Easy.** Modules in Dispatch return errors and don't log. Add a depguard
   rule that keeps `log` and `log/slog` out of every core. Prove that it works,
   and that the code we have passes it.
3. **Medium. Repair it.** Somebody made
   [`NewOffers`](./code/lessons/architecture/warmup/main.go) look up its
   couriers early, so that the first order of the evening is faster. Run it with
   `go run -tags broken ./architecture/warmup` in `code/lessons`. Explain the
   panic, and repair it without changing the order of the wiring.
4. **Medium. Repair it.**
   [`halfpaid`](./code/lessons/architecture/halfpaid/main.go) pays two couriers
   and loses its connection halfway. The second run reports no error. Run it,
   find what's missing, and change the port so that it can't happen.
5. **Medium.** Answer Nadia inside payouts. Add `PaidIn(ctx, orderID)` that
   returns the weeks in which an order was paid for. You'll need it in the port,
   the service, both repositories, and the suite.
6. **Medium. Repair it.** Apply
   [`blind.patch`](./code/lessons/architecture/blind.patch) to a copy of
   `dispatch`. It puts the old `testOneWinner` back and removes `FOR UPDATE`
   from `lockOrder`. Run it against Postgres with
   `-run TestRepository/one -count=40`. Change the test so that it fails every
   time. What do the losers get now?
7. **Hard.** Write a test that reads the SQL in every `postgres` package and
   fails when a module uses a table of another one. It should also fail for a
   new table that has no owner yet.
8. **Hard. Repair it.** Apply
   [`slow.patch`](./code/lessons/architecture/slow.patch) to a copy of
   `dispatch`. It puts the first `Latest` back. Load half a million positions,
   measure a dry run of sending offers, and change the port so that the time no
   longer depends on how many positions there are.

## Sources

[^parnas]:
    D. L. Parnas,
    [_On the Criteria To Be Used in Decomposing Systems into Modules_](https://wstomv.win.tue.nl/edu/2ip30/references/criteria_for_modularization.pdf),
    Communications of the ACM 15(12), 1972, conclusion.

[^compile]:
    The Go Authors, [_Command compile_](https://pkg.go.dev/cmd/compile), Go
    1.27.

[^cockburn]:
    Alistair Cockburn,
    [_Hexagonal architecture_](https://alistair.cockburn.us/hexagonal-architecture), 2005.

[^go19]:
    The Go Authors, [_Go 1.9 Release Notes_](https://go.dev/doc/go1.9#language),
    section "Changes to the language", 2017.

[^parallel]:
    Danilo Sato,
    [_ParallelChange_](https://martinfowler.com/bliki/ParallelChange.html),
    martinfowler.com, 2014.

[^fx-container]:
    Uber, [_Container_](https://uber-go.github.io/fx/container.html), Fx
    documentation, v1.24.0.

[^dig]:
    Uber, [_uber-go/dig_](https://github.com/uber-go/dig), README, read on 30
    December 2026.

[^fx-validate]:
    Uber,
    [_Package fx: ValidateApp_](https://pkg.go.dev/go.uber.org/fx#ValidateApp),
    v1.24.0.

[^fx-lifecycle]:
    Uber,
    [_Application lifecycle_](https://uber-go.github.io/fx/lifecycle.html), Fx
    documentation, v1.24.0.

[^fx]:
    Uber, [_uber-go/fx_](https://github.com/uber-go/fx), v1.24.0, read on 30
    December 2026.

[^wire]:
    Google, [_google/wire_](https://github.com/google/wire), v0.7.0, read on 30
    December 2026.

[^goforj]:
    [_goforj/wire_](https://github.com/goforj/wire), v1.5.0, read on 30
    December 2026.

[^outbox]:
    Chris Richardson,
    [_Pattern: Transactional outbox_](https://microservices.io/patterns/data/transactional-outbox.html),
    microservices.io.

[^depguard]:
    [_OpenPeeDeeP/depguard_](https://github.com/OpenPeeDeeP/depguard), README of
    version 2.

[^evans]:
    Eric Evans,
    [_Domain-Driven Design Reference_](https://www.domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf), 2015.

[^aggregate]:
    Martin Fowler,
    [_DDD_Aggregate_](https://martinfowler.com/bliki/DDD_Aggregate.html),
    martinfowler.com, 2013.

[^anemic]:
    Martin Fowler,
    [_AnemicDomainModel_](https://martinfowler.com/bliki/AnemicDomainModel.html),
    martinfowler.com, 2003.

[^spec-conv]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Conversions),
    section "Conversions", Go 1.27.

[^monolith]:
    Martin Fowler,
    [_MonolithFirst_](https://martinfowler.com/bliki/MonolithFirst.html),
    martinfowler.com, 2015.

## Further reading

- Russ Cox,
  [_Codebase Refactoring (with help from Go)_](https://go.dev/talks/2016/refactor.article), 2016.
  Why big moves have to be gradual, told with the packages of Go itself.
- Martin Fowler,
  [_StranglerFigApplication_](https://martinfowler.com/bliki/StranglerFigApplication.html), 2024.
  The same plan for systems much larger than ours, and what it takes besides
  code.
- Robert van Gent,
  [_Compile-time Dependency Injection With Go Cloud's Wire_](https://go.dev/blog/wire),
  The Go Blog, 2018. The case for Wire by one of its authors.
- Alistair Cockburn's article, cited above. It's short, and most of what has
  been written about hexagons since is longer.
- The first four pages of Parnas's paper. The example is from 1972, and you'll
  recognize your colleagues.
