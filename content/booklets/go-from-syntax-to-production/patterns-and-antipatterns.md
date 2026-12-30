---
title: Patterns, idioms and anti-patterns
summary:
  One pull request that pays 312 couriers, reviewed from top to bottom, with the
  few patterns Go programs use, how each goes too far, and what to write
  instead.
type: open
status: reviewed
tags: [go, patterns, code-review, retries, idempotency, resilience]
last-verified: 2026-12-30
chapter: 23
terms:
  config struct: "#a-struct-with-names-on-it"
  functional options: "#kofi-has-seen-a-talk"
  function type as strategy: "#six-methods-one-caller"
  adapter: "#log-it-twice-or-once"
  decorator: "#log-it-twice-or-once"
  release function: "#the-week-that-stayed-locked"
  singleton: "#a-struct-with-names-on-it"
  idempotency key: "#paid-three-times"
  exponential backoff: "#nine-requests-for-one-payment"
  jitter: "#come-back-at-different-times"
  retry budget: "#come-back-at-different-times"
  circuit breaker: "#the-bank-is-closed-on-monday"
  bulkhead: "#full-is-an-answer"
  load shedding: "#full-is-an-answer"
---

# Patterns, idioms and anti-patterns

## TL;DR

- Give a pattern a caller first. Most of what we took out of this pull request
  was meant for somebody who doesn't exist yet.
- Settings go into a struct with useful zeros. If picking the wrong value would
  hurt, don't have a default. Options are for published libraries.
- A key for a repeated request names the thing you want done, such as "courier
  212, week of 28 December". Make it before the first try.
- Put your retry loop in one layer. Use a random pause and a limit, and stop
  when the caller has no time left for the pause and another try.
- When there's more work than you can do, refuse some of it early. A long queue
  serves people who have left.

## Three times true

On Thursday 17 December Kofi is reading a pull request by Ines, and he stops at
this line:

```go
instance = NewPaymentGateway(os.Getenv("BANK_URL"), os.Getenv("BANK_TOKEN"),
	10*time.Second, 3, 200*time.Millisecond, true, true, true, slog.Default())
```

He asks what the three trues are. Ines wrote the line two days ago, so she
answers without looking: random pauses, keep-alive, and logging of bodies. Then
she does look, because Kofi is still typing.

The second one isn't keep-alive. Keep-alive needed no switch, so on Wednesday
she had taken that parameter out and put `sandbox` in its place. Both are a
`bool`, and they sit in the same spot, so every call went on compiling. The
bank's sandbox says yes to any payment and moves no money. We would have paid
312 couriers with 312 friendly answers.

The pull request is called "Pay couriers through the bank's API". Dispatch has
worked out the payouts for weeks. The money itself still goes out through
Marit's Python script, every Monday. Courier operations are hers, and after
[the dry run that paid 300 people](./command-line-and-config.md#the-dry-run-that-paid-300-people)
in October, nobody was in a hurry to replace that part. This code does. Monday 4
January is supposed to be its first payday. It has 366 lines in five files, and
its tests are green. One line in it pays Wim three times. We found it after
lunch.

It's also good code by the standards of many teams. Nothing in it is stupid, and
every part of it has been recommended by somebody in a talk. We'll go through it
from top to bottom, as Kofi and I did that Thursday. You can read it first in
[`before/`](./code/lessons/idioms/before/bank/gateway.go), and what it became in
[`bank/`](./code/lessons/idioms/bank/bank.go) and
[`payday/`](./code/lessons/idioms/payday/payday.go). In `dispatch-flat/` you
won't find it. The Dispatch of this book stops at the list of payouts, because
we couldn't get you an account at the bank.

If you came for the classic patterns with their diagrams, the handbook has
[an entry about them](../../software-engineering/code-design/design-patterns.md).
A Go program needs few of them, and several shrink to a function.

## A struct with names on it

Chapter 7 met this problem as
[`accept(1048211, 212, true, false)`](./packages-and-layout.md#leave-early).
Uber's guide suggests a comment at the call, `true /* force */`, and calls a
type of its own the better way.[^uber-naked] A comment wouldn't have helped
Ines. It would have said `/* keep-alive */` in front of the sandbox.

Before you give a boolean a better home, ask whether it should live. We asked
about all three:

- `jitter` makes the pauses between two tries random. Nobody should ever switch
  that off, as you'll see further down, so it needs no switch.
- `logBodies` writes every request to the log, with names and amounts. Chapter
  20 has
  [a list of what must stay out](./logs-metrics-traces.md#what-must-stay-out).
  It's gone.
- `sandbox` picks one of two addresses, and we were passing an address already.
  Two constants, `LiveURL` and `SandboxURL`, and the caller has to write one of
  the two.

What's left goes into a struct:

```go
// Config says how to reach the bank. BaseURL and Token are required.
type Config struct {
	BaseURL   string            // LiveURL or SandboxURL
	Token     string            // from the bank
	Timeout   time.Duration     // for each try, 3s if zero
	Tries     int               // 3 if zero
	Pause     time.Duration     // the longest first pause, 200ms if zero
	Logger    *slog.Logger      // silent if nil
	Transport http.RoundTripper // http.DefaultTransport if nil
}
```

and the call says what it means:

```go
client, err := bank.New(bank.Config{
	BaseURL: bank.LiveURL,
	Token:   token,
	Logger:  log,
})
```

You leave out what you don't care about, and the order doesn't matter. A new
field breaks nobody. If Ines now replaces a field by another one, every call
that sets it stops compiling, which is all we wanted from Wednesday.

The constructor checks what it got and fills in the rest:

```go
func New(cfg Config) (*Client, error) {
	switch {
	case cfg.BaseURL == "" || cfg.Token == "":
		return nil, errors.New("bank: BaseURL and Token are required")
	case cfg.Timeout < 0 || cfg.Tries < 0 || cfg.Pause < 0:
		return nil, errors.New("bank: Timeout, Tries, and Pause can't be negative")
	}
	cfg.Timeout = cmp.Or(cfg.Timeout, 3*time.Second)
	cfg.Tries = cmp.Or(cfg.Tries, 3)
	cfg.Pause = cmp.Or(cfg.Pause, 200*time.Millisecond)
	cfg.Logger = cmp.Or(cfg.Logger, slog.New(slog.DiscardHandler))
```

`cmp.Or` (Go 1.22) returns the first of its arguments that isn't zero, and
`slog.DiscardHandler` (Go 1.24) throws every record away.[^cmp-or][^discard] The
struct came in by value, so filling it in here doesn't touch the caller's copy.

Look at which field has no default. We could have let an empty `BaseURL` mean
the sandbox, to be on the safe side. Then a typo in a variable name gives you a
payday on which nobody gets paid and nothing fails. With the live address as the
default, the typo is a test that pays people. Neither is safe, so the caller has
to decide. We did the same with
[rounding in `money`](./publishing-a-library.md#what-you-show-is-what-you-keep).

### What does zero mean?

Defaults from zero have a price. `Tries: 0` looks like "never" and means three.
That is all right as long as nobody could want the zero. Sending a payment zero
times isn't a wish we get to hear.

Sometimes zero is a wish. Couriers wait ten minutes for free before the clock
starts to run, and one restaurant may want zero. An `int` can't tell that from a
field somebody forgot.

You have three ways out. A negative value can stand for "none". `http.Server`
does this with `IdleTimeout`, where zero means "take the read timeout".[^server]
A pointer can be nil, and since Go 1.26 a caller can write `new(0)` for the
other case.[^go126] Or you turn the field around, so that its zero is the
default, like `DisableKeepAlives` in `http.Transport`. I like the last one best
where the words allow it.

The same thought, taken one step further, is the most pleasant habit of Go's
standard library. A `sync.Mutex` works without a constructor, and so does a
`bytes.Buffer`. Where a useful zero value comes for free, take it. It goes too
far when each method starts with `if c.http == nil`, to save the caller from
calling `New`. A client without a token has no useful zero value. Let `New` say
so once.

The line with the three trues had one more problem, its address. It sits in
`GetInstance()`, inside a `sync.Once`, so there's exactly one client. That's a
_singleton_. Everybody who calls it depends on two environment variables, and no
signature says so. A test can't have a second client with another address. Make
the one client in `main` and pass it to whoever needs it, as chapter 24 does
[with everything](./architecture.md#wiring-by-hand).

## Kofi has seen a talk

Kofi likes the struct less than I do. Where he comes from, options like these
are one object with defaults spread into it, and in Go he has seen something
that looks smarter. He writes it into the review:

```go
client := bank.New(url, token,
	bank.WithTries(5),
	bank.WithTimeout(10*time.Second),
)
```

These are _functional options_. Each `With…` returns a function that changes the
settings, and the constructor runs them over its defaults:

```go
// Option changes how a Client works.
type Option func(*settings)

// WithTries limits how often a payment is sent. The default is 3.
func WithTries(n int) Option {
	return func(s *settings) { s.tries = n }
}

// New returns a Client.
func New(baseURL, token string, opts ...Option) *Client {
	s := settings{
		timeout: 3 * time.Second,
		tries:   3,
		logger:  slog.New(slog.DiscardHandler),
	}
	for _, opt := range opts {
		opt(&s)
	}
	return &Client{baseURL: baseURL, token: token, settings: s}
}
```

The idea goes back to Rob Pike, and Dave Cheney made it famous in 2014. One of
his arguments was the zero from the last section. `WithTries(0)` can only be
meant.[^cheney] The call reads well, too. A caller without wishes writes nothing
at all, not even an empty struct.

Now count what we'd have to write. Five settings need five exported functions
with five comments, plus the type and the unexported struct behind it. All this
serves one call in one file, and Ines wrote that as well. To find out what can
be set, a reader has to collect the functions from the documentation. The struct
shows it on one screen.

Google's guide weighs it much the same way. Options cost a substantial amount of
additional code, so use them only when the advantages are worth it. It names the
cases: most callers need no option, or there are many, or they need documents
and checks of their own, or other packages want to add some.[^google-opts] For
settings that many callers do fill in, it recommends the struct.

| You have                                                   | Use                          |
| ---------------------------------------------------------- | ---------------------------- |
| Two or three values, all required                          | Parameters, each with a type |
| A boolean that picks what the function does                | Two functions                |
| Settings with defaults, and callers in your own repository | A struct                     |
| A library for strangers, who mostly want the defaults      | Options                      |
| The same settings for a dozen functions                    | Options                      |

The last row is where options shine, and `encoding/json/v2` is the example to
look at. You can pass `jsontext.WithIndent("  ")` to any of its functions.
`json.JoinOptions` makes one option out of several, and later ones win over
earlier ones.[^json-opts] A team can keep its way of writing JSON in one
variable. Our bank client has one function and one caller.

If you do publish options, a closure isn't the only way to make them. Uber
recommends an interface with an unexported method:[^uber-opts]

```go
// Option changes how a Client works.
type Option interface{ apply(*settings) }

type tries int

func (n tries) apply(s *settings) { s.tries = int(n) }
func (n tries) String() string    { return fmt.Sprintf("tries=%d", int(n)) }

// WithTries limits how often a payment is sent. The default is 3.
func WithTries(n int) Option { return tries(n) }
```

At the call nothing changes. In a test you can now compare two options and print
them:

```go
opts := []Option{WithTries(1), WithTimeout(10 * time.Second)}
fmt.Println(opts, opts[0] == WithTries(1))
```

```text
[tries=1 timeout=10s] true
```

Print the closure version and you get an address such as `0x10109dfd0`.
Comparing two of them inside an `any` panics with
`comparing uncomparable type closure.Option`. The OpenTelemetry packages from
[chapter 20](./logs-metrics-traces.md) took the interface, too.

There is a third form, which people bring along from Java:

```go
client, err := bank.NewBuilder().URL(url).Token(token).Tries(5).Build()
```

A struct literal already is that chain, with commas. The builder also can't
return an error from the middle, so it has to save it up for `Build`. Leave
builders to the things that grow step by step, such as `strings.Builder`.

Kofi withdrew his comment, and he asked me to mention that it had been a
question.

## Six methods, one caller

The next file starts with this:

```go
// PaymentGateway is an abstraction over the bank.
type PaymentGateway interface {
	CreatePayment(ctx context.Context, p *Payment) error
	CreatePaymentAsync(ctx context.Context, p *Payment) <-chan error
	GetPayment(ctx context.Context, id string) (*Payment, error)
	CancelPayment(ctx context.Context, id string) error
	GetBalance(ctx context.Context) (*string, error)
	Ping(ctx context.Context) error
}

type paymentGatewayImpl struct {
```

Behind it stands one implementation, and the pull request calls one method of
the six.

Google's guide calls this the most common mistake with interfaces: making one
before there is a need for it.[^google-iface] Ines had a need, she wanted to
test payday without a bank. That need belongs to payday, so the interface does
as well. Chapter 3 has
[the argument](./structs-methods-interfaces.md#where-the-interface-goes), and
here is what it left of the interface:

```go
type payer interface {
	Pay(ctx context.Context, p bank.Payment) error
}
```

It lives in `payday`, unexported. Package `bank` exports a struct, and the
struct has one method. `Ping`, `GetBalance`, and their friends had no caller, so
they went. If Nadia Rahman of finance ever wants to see the balance, git
remembers how it was done, and it takes ten minutes anyway.

The second interface in the file is harder to argue about, because it's a real
pattern out of the book:

```go
// BackoffStrategy decides how long to wait before the next try.
type BackoffStrategy interface {
	NextDelay(try int) time.Duration
}
```

It came with `ExponentialBackoffStrategy`, `ConstantBackoffStrategy`, and a
constructor for each, 46 lines in total. A strategy is behavior that you can
swap. In a language where functions are values, that is a function.
`slices.SortFunc` takes the comparison as an argument, and nobody misses a
`ComparisonStrategy`. If our callers had to choose their pauses, `Config` would
get one field:

```go
Pause func(try int) time.Duration
```

No caller has to choose, so the whole file became one expression inside `Pay`.
We'll get to it.

Function fields can be overdone as well. I've seen a "mockable" struct with nine
of them, `Send func(…)`, `Cancel func(…)`, and so on. That's an interface which
the compiler doesn't check. Forget one field and it stays nil until somebody
calls it, usually in production. As soon as two of them belong together, I'd use
an interface.

`CreatePaymentAsync` went too. Chapter 8 has told
[how that ends](./goroutines-channels-select.md#starting-is-the-easy-part), and
exercise 3 lets you repair it. Google's guide also favors synchronous
functions.[^google-sync]

## Log it twice, or once

Marit wants to see in the log when a payment needed several tries. Kofi knows
this one from the server. In chapter 17
[middleware](./http-servers-and-clients.md#what-goes-around-a-handler) wraps a
handler in another handler, and the same trick works with any small interface.
The pattern is called a _decorator_. In Go it usually needs an _adapter_, a type
that turns a function into the interface you want:

```go
// payerFunc lets a function be a payer.
type payerFunc func(ctx context.Context, key string) error

func (f payerFunc) Pay(ctx context.Context, key string) error {
	return f(ctx, key)
}

func logged(next payer, out io.Writer) payer {
	return payerFunc(func(ctx context.Context, key string) error {
		err := next.Pay(ctx, key)
		fmt.Fprintf(out, "%s: %v\n", key, err)
		return err
	})
}
```

`http.HandlerFunc` is the best-known adapter of this kind.[^handlerfunc]
`retried` is built the same way, with a loop around `next.Pay`. Both take a
payer and return a payer, so you can put either one inside the other. We tried
both orders with a bank that refuses twice and then pays:

```go
logged(retried(shaky(), 3), os.Stdout).Pay(ctx, "payout-212")
retried(logged(shaky(), os.Stdout), 3).Pay(ctx, "payout-212")
```

```text
log outside
payout-212: <nil>
log inside
payout-212: bank says 503
payout-212: bank says 503
payout-212: <nil>
```

With the log outside, Marit sees a payment that went well, which is what she'd
have seen without the log. She wants the second line. A person who counts
payments wants the first one, because the second shows three for one courier.
The types are equal in both orders, so the compiler has no opinion and the name
of the function doesn't tell. Write the rings down in one place, outermost
first, and test the order if money depends on it.

An `http.Client` has a place for such a ring already, its `Transport`. It is the
right spot for something that every request needs, such as a request ID or the
spans from [chapter 20](./logs-metrics-traces.md). The documentation sets
limits, though. A `RoundTripper` shouldn't modify the request or interpret the
response.[^rt] So work on a clone when you add a header, and keep retries by
status code out of it. Whoever called `Do` expects one request.

Decorators earn their place when several callers share them, or when you can't
change what is inside. Neither was the case here. We own `Pay`, and it has one
caller, so Marit's log is one line in the retry loop. A year of adding rings
gets you `metered(logged(retried(limited(traced(bank)))))`. Then somebody has to
find out from a stack trace which of them swallowed the error.

## The week that stayed locked

Two people must not send the same week at the same time, so `Send` claims it
first. Here is the first version, with some lines left out:

```go
func (d *Payday) Send(ctx context.Context, week string) error {
	if d.claimed[week] {
		return fmt.Errorf("week %s is being sent already", week)
	}
	…
	d.claimed[week] = true

	payments, err := d.Unpaid(ctx, week)
	if err != nil {
		d.claimed[week] = false
		return fmt.Errorf("payouts of %s: %w", week, err)
	}
	if len(payments) == 0 {
		return nil // nobody worked
	}
	…
	d.claimed[week] = false
	return errors.Join(errs...)
}
```

Kofi tried something simple. Suppose everybody is paid, and Marit runs it again
to be sure. A minute later she notices that somebody is missing, adds him, and
runs it a third time:

```text
<nil>
week 2026-12-28 is being sent already
```

The first line is the run in which nobody was left to pay. It returned early and
kept the week. Nobody is sending it, and nobody can, until `dispatchd` restarts.

The early return is innocent. Returning early is how Go code should look, and
chapter 7 [argues for it](./packages-and-layout.md#leave-early). Ines had three
exits and remembered the cleanup at two of them. In June somebody will add a
fourth. So the function that takes something also hands you the way to give it
back. (It locks its map, too, which the old one forgot.)

```go
// claim reserves a week. The caller must call release when done with it.
func (d *Payday) claim(week string) (release func(), err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.claimed[week] {
		return nil, fmt.Errorf("%s: %w", week, ErrBusy)
	}
	d.claimed[week] = true
	return func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		delete(d.claimed, week)
	}, nil
}
```

At the caller it takes four lines, and then you can forget about it:

```go
release, err := d.claim(week)
if err != nil {
	return 0, err
}
defer release()
```

You know the shape from `context.WithTimeout`, which returns its `cancel`. It
beats a pair of methods, `Lock(week)` and `Unlock(week)`, because the compiler
complains about a variable you don't use. The `defer` also runs when something
in between panics.

It has two limits. A `defer` holds the thing until the function returns, so
inside a loop it piles up, as
[chapter 1](./values-types-control-flow.md#defer-takes-notes-early) showed. And
a claim in a map ends at the edge of the process. In Dispatch, the worker can
prepare payouts at midnight and `dispatchd` can prepare them on request. To let
both send money, put the claim in Postgres, with
[the lock from chapter 18](./databases.md#first-to-accept-wins). Until then the
key keeps two requests from becoming two payments.

## Forty lines that protect nothing

Kofi asked what the four methods on `Payment` were for.

The type had two private fields, `GetTo`, `SetTo`, `GetAmount`, `SetAmount`, and
a `MarshalJSON`, because JSON can't see private fields. It protected nothing:
any string was good enough for `SetAmount`. Now it's a struct with three
exported fields, and it travels as a value, so nobody can change yours. Hide a
field when there's a rule to defend. `money.Amount` hides its cents because an
amount without a currency must not exist, and then the getter is called
`Currency`, without the `Get`.[^google-get]

I asked about the list, a `[]*Payment`. Ines had picked pointers to save copying
32 bytes per payment. A pointer may cost an allocation instead, and it gives
every caller a nil to think about. Chapter 26
[measures it](./inside-go.md#a-pointer-isnt-an-allocation). The setters needed
pointers because they changed the payment. `Pay` reads it, so it takes the
value.

## Paid three times

So far nothing has cost us money. After lunch Kofi wrote a small bank for a
test. It books a payment and hangs up before it answers, twice. He only wanted
to watch the retry work, and it did. `CreatePayment` returned nil. Then he
looked at the bank's books:

```text
171.36 EUR to courier 212
171.36 EUR to courier 212
171.36 EUR to courier 212
```

This is `CreatePayment`, minus the breaker around it:

```go
for try := range g.tries {
	err = g.do(ctx, http.MethodPost, "/payments", p)
	if err == nil {
		return nil
	}
	time.Sleep(g.backoff.NextDelay(try))
}
```

On the Tuesday on which Ines wrote this,
[Wim lost an order he had won](./http-servers-and-clients.md#wim-loses-an-order-he-won),
so she had the danger in front of her. An answer can get lost after the work is
done, so a repeated request must be recognizable. The bank has a header for
that, and in `do` she set it:

```go
req.Header.Set("Idempotency-Key", rand.Text())
```

`do` runs once for each try, so each try brought a key of its own. For the bank
these are three payments that happen to look alike, which is allowed. Wim, who
is courier 212, would have been slow to report it.

An _idempotency key_ names the thing you want done, and the attempt doesn't
matter. So make it before the first try. Better yet, don't make it at all. We
pay each courier once a week, so the courier and the week already are a name:

```go
bank.Payment{
	Key:    "payout-212-2026-12-28",
	To:     "courier 212",
	Amount: "171.36 EUR",
}
```

```text
3 requests, booked: [171.36 EUR to courier 212] <nil>
```

A random key has to be stored before you send anything, or it's gone after a
crash. This one survives a crash, a restart, and Marit running it twice. In the
database, `payouts` has the same two columns as its primary key. The draft
standard for the header recommends a random key, because guessable ones can be
abused. It leaves the format to whoever runs the server.[^idem] Ours only works
together with our token. The number in it is Wim's, so these log lines are
deleted after 30 days,
[like the others](./logs-metrics-traces.md#what-must-stay-out).

The key also catches a different mistake. Suppose that somebody corrects Wim's
week to 180 euros and sends it again:

```text
pay payout-212-2026-12-28, try 1: bank says 422 Unprocessable Entity
```

The bank knows this key with another amount, so it refuses, as the draft asks it
to. Without that check we'd believe that Wim had got 180. The difference is a
new payment, with a key such as `payout-212-2026-12-28-correction-1`, and it
goes to a person first.

Some providers keep the first answer to a key, even if it was an error, and
repeat it to you.[^stripe] A courier with a new bank account needs a new key as
well. First make sure the old one paid nothing.

Read the small print of your provider. Version 1 of Stripe's API can remove a
key after 24 hours, and then the same key counts as a new request.[^stripe]
That's why payday marks what it has sent. If the process dies after the bank
books the payment but before `MarkSent`, all we have is the key.

A refusal tells us why the bank said no. A timeout tells us nothing about
whether it paid. This is the same problem as
[losing the answer to `Commit`](./databases.md#the-commit-that-may-have-happened)
in chapter 18. Never make an uncertain payment by hand. The bank's website won't
have our key. Run payday again with the same key while the bank still remembers
it. If the answer is still unclear or the key might have expired, check the
bank's statement or ask the bank to trace the transfer before sending anything
else.

### The same news twice

Three weeks later the same bug came from the other side. In
[chapter 10](./context-and-patterns.md#the-elevator) a phone reports a delivery
out of an elevator and hears nothing. It has to report again. Today `Deliver`
looks for an order with the status `assigned`, finds none the second time, and
answers 409. The courier sees an error after doing everything right.

The repair asks one more question before it says no:

```go
if errors.Is(err, ErrNotFound) {
	// The same courier may be telling us again.
	order, err = queryOrder(ctx, tx, "SELECT "+orderColumns+` FROM orders
		WHERE id = $1 AND courier_id = $2 AND status = 'delivered'`,
		orderID, courierID)
	if errors.Is(err, ErrNotFound) {
		return ErrNotAssigned
	}
	return err
}
```

If this courier has delivered this order, the answer is the same order again,
with the time of the first report. The row in `delivery_legs`, which the payout
is computed from, is written once. Everybody else still gets the 409. No key is
needed, since a courier can't deliver one order twice in any other sense. You
can try it with [`deliver.patch`](./code/lessons/idioms/deliver.patch), which
has a test as well.

## Nine requests for one payment

With the key in place, retrying is safe. Now look at who does it. `sendOne` in
payday had a loop of its own:

```go
for try := range 3 {
	if err = d.Gateway.CreatePayment(ctx, p); err == nil {
		return nil
	}
	d.Logger.WarnContext(ctx, "payment failed", "to", p.GetTo(), "try", try+1)
}
```

Both loops are reasonable, and neither knows of the other. Here is one courier,
and a bank that answers 503:

```text
pay courier 212: create payment: bank says 503 Service Unavailable
9 requests
```

If somebody now adds a job that starts payday again when it fails, we get this:

```text
 who retries                           requests, worst case
 ───────────────────────────────────   ────────────────────
 a job that starts payday again   3    3 × 3 × 3 = 27
   └─ payday                      3        3 × 3 =  9
        └─ bank client            3            3 =  3
             └─ the bank, which is having a bad day already
```

_Figure: Tries multiply with every layer, and the layer at the bottom gets the
product._

Marc Brooker of Amazon computes the example of five layers with three tries
each. The database at the bottom gets 243 times the load, on the day when it can
least use it.[^brooker] So one layer retries. Usually that's the one right above
the call, since it knows what a 503 is. Google's SRE book gives the same
advice.[^sre-overload] All others pass the error on.

There's one layer you can't see in the code. Because of the key, the HTTP
transport can repeat a request if a reused connection turns out to be dead.
[Chapter 17](./http-servers-and-clients.md#wim-loses-an-order-he-won) explains
when. The bank may count more requests than our log does. Every one carries the
same key.

Which error deserves a second try? One where the same request can do better in a
moment. No answer at all, 429, 502, 503, and 504 qualify. So does a 409 from
this bank. The draft uses it to say that the first request with this key is
still being worked on.[^idem] A 400 will be a 400 again. A 500 is most likely a
bug, and [chapter 17](./http-servers-and-clients.md#wim-loses-an-order-he-won)
already declined to retry those. Here is what became of the two loops:

```go
for try := 1; ; try++ {
	start := time.Now()
	err := c.send(ctx, p)
	took := time.Since(start)
	if err == nil {
		return nil
	}
	err = fmt.Errorf("pay %s, try %d: %w", p.Key, try, err)
	if try == c.cfg.Tries || !mayPass(err) {
		return err
	}
	pause := rand.N(c.cfg.Pause << min(try-1, 6))
	end, limited := ctx.Deadline()
	if limited && time.Until(end) <= pause+took {
		return fmt.Errorf("%w (no time for another)", err)
	}
	c.cfg.Logger.WarnContext(ctx, "trying again", "error", err, "pause", pause)
	select {
	case <-ctx.Done():
		return fmt.Errorf("%w, after: %w", ctx.Err(), err)
	case <-time.After(pause):
	}
}
```

Chapter 17's `Retrier.Do` has a loop like this for any repeatable HTTP request.
This one knows payments, so its errors name the key. It leaves out
`Retry-After`, which is exercise 6.

The upper bound on the pause doubles with each try, which is called _exponential
backoff_. Chapter 1 let a doubled pause overflow
[into minus forty years](./values-types-control-flow.md#the-retry-that-stopped-waiting),
so the shift stops at six. The old loop slept with `time.Sleep`, which no
context can wake. It also slept after the last try, before reporting that it had
given up.

The per-try timeout went from ten seconds to three. Three was a guess. Measure
the service from where you call it. If you can tolerate cutting off one normal
call in a thousand, start with the latency that 999 in 1,000 calls
beat.[^brooker] Allow room for a new connection. Then do the arithmetic. Three
tries at three seconds, plus up to 600 milliseconds in pauses, give one payment
almost ten seconds.

Say that the caller has five seconds and the bank takes two of them to say 503.
After two tries there's less than a second left. The plain version starts a
third anyway and reports `context deadline exceeded`. This one uses the last
try's duration as an estimate. It stops after about four seconds and says why:

```text
pay payout-212-2026-12-28, try 2: bank says 503 Service Unavailable
(no time for another)
```

(It's one line, broken here to fit.) A caller who is told "deadline exceeded"
starts to look for something slow. One who is told "503" calls the bank.

### Come back at different times

`rand.N` makes the pause random, anywhere between nothing and the doubled value.
That is the _jitter_ which used to be a boolean. Kofi wanted to know what a
random pause is good for if the average is all that counts.

For one client it isn't good for much. Think of 320 phones that lose their
connection in the same moment, because we deployed. The server takes 50 of them
every tenth of a second and refuses the rest, and whoever was refused doubles
the pause. We simulated it with
[`testing/synctest`](./code/lessons/idioms/crowd/crowd_test.go) (Go 1.25). Its
clock is fake. We ran the examples on an Apple M4 Pro with Go 1.27.5, using at
most four cores:

```text
1s, doubled        1190 requests, 320 in the worst tenth, last one at 2m7s
up to 1s, doubled   320 requests,  40 in the worst tenth, last one at 1s
```

Without the random part they all return after exactly one second. Fifty get in,
270 are refused together, and those meet again two seconds later. They stay a
crowd for seven rounds, of 320, 270, 220, 170, 120, 70, and 20 phones. That
makes the 1,190 requests, although only 320 were needed. Before the last round
the server has nothing to do for a whole minute, while 20 phones sit out their
pause. The random pause spreads the same 320 phones over one second, and nobody
had to ask twice.

It's an arranged example, with a server that recovers at once and phones that
all fail in one instant. AWS found the same shape in a simulation in 2015. Of
the variants it compared, a random pause between zero and the doubled value
caused the least work.[^aws-jitter]

Jitter spreads the retries out, and it doesn't make them fewer. When the bank is
down for ten minutes, three tries each still triple the load. A _retry budget_
limits the retries of all callers together:

```go
retries: rate.NewLimiter(1, 10), // ten at once, then one a second
```

```go
if err == nil || try == 3 || !s.retries.Allow() {
	return err
}
```

That's
[the limiter from chapter 10](./context-and-patterns.md#ten-texts-a-second),
asked by the retries only. With 312 texts at once and a dead text company, 322
requests go out instead of 936. Every text still gets its first try, and after
ten retries the limiter says no. Without it, each of the 312 is sent three
times. On a normal day nobody notices that the budget exists. Google's SRE book
describes the idea with a share of 10 percent.[^sre-overload] Payday sends one
payment at a time and needs none. For a busy service it's the second thing I'd
add, right after the key.

## The bank is closed on Monday

One file of the pull request is left, and Ines is proud of it. It's a _circuit
breaker_, 63 lines with a mutex:

```mermaid
stateDiagram-v2
  accTitle: The three states of a circuit breaker
  accDescr: A closed breaker lets calls through. After five failures in a row it opens and refuses every call. After a minute it is half open and lets one call through. If that succeeds the breaker closes, and if it fails the breaker opens again.
  direction LR
  [*] --> Closed
  Closed --> Open: five failures in a row
  Open --> HalfOpen: a minute later
  HalfOpen --> Closed: trial call works
  HalfOpen --> Open: trial call fails
```

_Figure: While the breaker is open, callers get their error at once and the
service gets some rest._

Michael Nygard made the pattern popular in _Release It!_, and Martin Fowler's
description is the one everybody links to.[^fowler] The handbook has
[an entry](../../system-design/reliability/circuit-breaker.md) with the details.
The breaker is for many callers that don't know of each other. Request number
501 can't see that the 500 before it waited three seconds for nothing. The
breaker remembers it for them.

Payday is one loop, though, and a loop has a memory:

```go
for _, p := range payments {
	if err := ctx.Err(); err != nil {
		errs = append(errs, err)
		break
	}
	if err := d.bank.Pay(ctx, p); err != nil {
		errs = append(errs, err)
		s, ok := errors.AsType[*bank.StatusError](err)
		if ok && s.Refused() {
			inARow = 0 // the bank is there, and said no
			continue
		}
		if inARow++; inARow == giveUpAfter {
			errs = append(errs, ErrStopped)
			break
		}
		continue
	}
	inARow = 0
	sent++
	if err := d.payouts.MarkSent(ctx, p.Key); err != nil {
		errs = append(errs, fmt.Errorf("mark %s as sent: %w", p.Key, err))
		break
	}
}
```

One closed account doesn't stop the other 311 payments. Five closed accounts
don't either. They tell us nothing about the next account, and the bank is
answering. `errors.AsType` (Go 1.26) finds the typed refusal in the wrapped
error, as in [chapter 4](./errors.md#asking-an-error-what-it-is). Five failures
that aren't refusals stop the run, leaving the rest unsent. With the breaker the
loop would have gone on, collecting about 300 errors that say `breaker is open`.
Nadia would have received them as one very long message.

When the bank says yes, count the payment before marking it. If we can't write
down what we've sent, the last `if` stops the run on the spot. When the run's
context ends, the first `if` keeps it from starting another payment.

There's a deeper reason to be careful with breakers. Brooker writes that they
put a system into a second mode that is hard to test, and that they can make
recovery slower. Amazon prefers to limit retries with a budget like the one
above.[^brooker]

A breaker also has to be right in the seconds when everything else is wrong. The
one in the pull request has two bugs. If the trial call panics, `asking` stays
true and the breaker never lets anybody through again. If a slow call from
before the outage fails after it, the breaker counts that against a service
which has recovered. Don't think less of Ines for it. A well-known library fixed
both of these in the release of 21 December.[^failsafe-log] Exercise 7 is yours.

When do we want one? When many requests per second depend on something we don't
run, and there's something sensible to do without it. The company that sends our
texts is such a case. If it's down, the accept should still be fast, and the
customer still has the link on the order page. "Sorry, error" isn't sensible
enough, you can have that without a breaker.

## Full is an answer

Ines had another worry about the text company. A breaker reacts to failures, and
a service that is merely slow doesn't fail. Suppose we send ten texts a second,
and each takes a fifth of a second. Then two are under way at any moment. One
evening the company needs five seconds for each, without failing. Now it's
fifty, and if each of them holds a database connection while it waits,
[chapter 18](./databases.md)'s pool is empty. Accepting an order fails because
of a text message.

A _bulkhead_ gives each neighbor its own small space, named after the walls that
divide the hull of a ship.[^azure] In a language with thread pools it takes a
pool for each. We need a channel with room for `n`, the semaphore
[from chapter 10](./context-and-patterns.md#two-hundred-photos), with a
`default`:

```go
func (b *Bulkhead) Do(
	ctx context.Context, f func(context.Context) error,
) error {
	select {
	case b.slots <- struct{}{}:
		defer func() { <-b.slots }()
		return f(ctx)
	default:
		return ErrFull
	}
}
```

Without the `default`, callers would wait outside, and we'd have moved the
problem into a queue. For the size, multiply calls per second by the seconds
each takes, which gives two, and leave some room. We'd say four. The pool has
ten connections, and the texts mustn't get most of them. Better still, give the
connection back before calling the company. If sending returns `ErrFull`, record
that the text was skipped and go on. The customer has the link on the order
page.

The same dozen lines around a handler are _load shedding_. A server that has
more work than it can do refuses some of it early, with a 503 and a
`Retry-After`. Ours says two, three, or four seconds, so that the refused don't
come back as one crowd:

```go
func Shed(n int, next http.Handler) http.Handler {
	slots := make(chan struct{}, n)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
			next.ServeHTTP(w, r)
		default:
			delay := strconv.Itoa(2 + rand.IntN(3))
			w.Header().Set("Retry-After", delay)
			http.Error(w, "busy, try again", http.StatusServiceUnavailable)
		}
	})
}
```

Kofi finds this rude. Surely it's kinder to let people wait. So we simulated a
busy evening. Ten connections take a tenth of a second for each page, which
makes 100 pages a second, and 150 customers a second ask for one. A customer
gives up after two seconds:

```chart
type: line
title: Pages that arrived in time
subtitle: 150 requests a second at a server that can do 100, customers wait 2 s
labels:
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"]
series:
  - name: Everybody may wait
    values: [90, 100, 100, 100, 100, 80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  - name: At most 20 inside
    values: [90, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100]
xLabel: second
yLabel: pages per second
highlight: At most 20 inside
source: Simulated with `code/lessons/idioms/guard/guard_test.go`.
```

_Figure: After six seconds the polite server works at full speed, and every page
it makes is for somebody who has left._

The queue grows by 50 a second. After four seconds 200 people are waiting, which
is two seconds of work. Whoever joins then reaches the front at about six
seconds, where the line for "Everybody may wait" falls to zero. From there on,
each page is finished just after its customer has gone. It stays that way for as
long as the crowd does.

We expected the context to save us, since a customer who leaves is removed from
the queue. We ran that, too, and got the same numbers. The queue then contains
only people who are still there. But whoever gets to the front has waited for
almost two seconds, and the page takes another tenth. A real evening is less
regular, and some would get through. What helps is a short queue. With 20
inside, ten are served and ten wait for a tenth of a second.

Then ask whom to refuse. A customer who looks at a map can come back in two
seconds. A courier who accepts an order shouldn't have to, and `/healthz` must
never be refused, or the platform restarts a server for being popular. Leave
long streams out, because each would hold its place for the whole delivery.
Dispatch has no shedding today. We'd add it when its evenings come anywhere near
the limit of the database pool.

## Two good guides disagree

At some point in the review Kofi wrote "Uber says", and Ines answered "Google
says". Both companies have published how they write Go. They wrote it for
themselves, and on most of what we've seen here they agree. On these points they
don't, or not quite:

| Question                    | Uber                      | Google                                | We                                            |
| --------------------------- | ------------------------- | ------------------------------------- | --------------------------------------------- |
| An unexported global        | Prefix it: `_defaultPort` | No underscores in names               | No prefix, and few globals                    |
| A pointer to an empty value | `&T{}`                    | `&T{}` or `new(T)`                    | `&T{}`, and nobody gets a comment for `new`   |
| Many optional settings      | Options, as an interface  | A struct, or options in certain cases | A struct inside, options in published modules |
| Assertions in tests         | testify in its examples   | Don't write assertion libraries       | `if` and go-cmp, see chapter 21               |
| Naked `return`              | Has no rule               | Only in small functions               | Never, though we name results for a `defer`   |

Sources: Uber's guide,[^uber] Google's decisions,[^google-dec] and Google's best
practices.[^google-opts]

Uber's underscore has a reason. A global called `defaultPort` is visible in the
whole package, and in another file you can use it without meaning to.[^uber] I
think a package in which that happens is too large. But if your team writes
underscores, write underscores. Being the only one with a better style is worse
than any of these rows.

## Before you write it yourself

We looked at the libraries for the second half of this chapter, as of 30
December:

| Library                    | Version           | State                                         | Our take                                          |
| -------------------------- | ----------------- | --------------------------------------------- | ------------------------------------------------- |
| sony/gobreaker             | v2.4.0, Jan 2026  | Small, quiet, one job. Its tests need testify | Use it when you want a breaker                    |
| failsafe-go                | v0.9.9, Dec 2026  | Very active, still v0                         | When you must combine three policies or more      |
| cenkalti/backoff           | v7.1.5, Dec 2026  | Very active, no dependencies                  | Good. The default time limit is 15 min            |
| avast/retry-go             | v5.1.1, Nov 2026  | Active                                        | Fine, you don't need both                         |
| hashicorp/go-retryablehttp | v0.7.8, June 2025 | Maintained, few releases                      | Check the retry policy before using it for writes |
| golang.org/x/time/rate     | v0.16.0           | By the Go team                                | For limits and retry budgets                      |

Sources: the repositories and documentation of gobreaker,[^gobreaker]
failsafe-go,[^failsafe] backoff,[^backoff] retry-go,[^retry-go]
go-retryablehttp,[^retryable] and rate.[^rate]

By default, go-retryablehttp can retry a 500 four times, even for a `POST`.
Don't use that policy for payments. A `POST` to our bank must have a key that
the bank honors.

Write the retry yourself. It's twenty lines, and most of them are decisions
about your errors, your keys, and your deadlines, which no library can take off
you. Don't write the breaker. It's all states and races, and we just saw how
that ends. With gobreaker you say which errors count:

```go
gobreaker.NewCircuitBreaker[string](gobreaker.Settings{
	Name:    "texts",
	Timeout: 30 * time.Second,
	ReadyToTrip: func(c gobreaker.Counts) bool {
		return c.ConsecutiveFailures >= 5
	},
	IsExcluded: func(err error) bool {
		return errors.Is(err, ErrBadNumber) || errors.Is(err, context.Canceled)
	},
	// The example also logs state changes.
})
```

`IsExcluded` matters more than the rest. Five customers in a row with a mistyped
phone number say nothing about the text company. A breaker that counts them
takes the texts away from everybody. The settings are a struct with documented
zeros, by the way, and failsafe-go is all builders. You can compare the two in
[`libs/resilience`](./code/libs/resilience/resilience.go).

## Approved

Ines pushed the new version on Friday. These are the comments it took to get
there:

| We saw                               | What it does to you                         | Instead                                  |
| ------------------------------------ | ------------------------------------------- | ---------------------------------------- |
| Booleans at a call                   | Swapping two still compiles                 | A struct, a type, or two functions       |
| Options for one caller               | A function for every setting                | A struct                                 |
| An interface next to its only `Impl` | Every jump ends at a line without code      | The caller declares the methods it uses  |
| A strategy hierarchy                 | Three types for one formula                 | A function, or the formula               |
| Cleanup at every exit                | The next exit forgets it                    | Return a release function and `defer` it |
| `GetInstance()`                      | Hidden inputs, and one per process in tests | Make it in `main`, pass it on            |
| A function that returns a channel    | A leak when nobody listens                  | Do the work, return, let the caller `go` |
| Setters without a rule               | Forty lines that protect nothing            | Exported fields                          |
| Pointers for speed                   | Allocations, and a nil in every function    | Values, and a benchmark                  |
| A new key for each try               | Paid three times                            | Name the thing, before the first try     |
| Retries in every layer               | 3 × 3 × 3                                   | One layer, a limit, random pauses        |
| Retrying a 400, or past the deadline | Load without a chance, and the wrong error  | Look at the error and at the clock       |
| A breaker around one loop            | 300 errors that say "open"                  | Count failures, stop after five          |

The 366 lines of the first version have become 248. Hardly any of the comments
were about Go. Most asked "who needs this?", and the honest answer was often
"somebody, later".

A review like this can also hurt. We had it at one table, with coffee, and
[how to do that](../../software-engineering/working-in-a-team/code-review.md) is
worth a read of its own. Kofi's options were wrong for the same reason as Ines's
strategies, and he found the locked week that Ines and I had both read past.

On Monday 4 January at 9:00 the new code sent its first payday. It paid 311
couriers, and one bank account had been closed. Marit's script stayed where it
was, switched off. Nadia opened the bank's website and compared the list line by
line. She says she'll stop in February.

## Cheat sheet

| To do                              | Write                                                    |
| ---------------------------------- | -------------------------------------------------------- |
| Fill in a default                  | `cfg.Tries = cmp.Or(cfg.Tries, 3)`                       |
| Tell "0" from "not set"            | a `*int` field, and `new(0)` at the call                 |
| Make a silent logger               | `slog.New(slog.DiscardHandler)`                          |
| Declare an option                  | `type Option interface{ apply(*settings) }`              |
| Turn a function into an interface  | `func (f payerFunc) Pay(…) error { return f(…) }`        |
| Hand out a cleanup                 | `release, err := claim(week)`, then `defer release()`    |
| Name a payment                     | `"payout-212-2026-12-28"`, made before the first try     |
| Pause before the next try          | `rand.N(first << min(try-1, 6))`                         |
| Check time for the pause and try   | `time.Until(deadline) <= pause+took`                     |
| Limit everybody's retries together | `rate.NewLimiter(1, 10)`, and `Allow()` before a retry   |
| Refuse when it's full              | `select` with a `default` on a channel with room for `n` |
| Get a breaker                      | `gobreaker.NewCircuitBreaker`, with `IsExcluded` set     |

## Self-check

1. Suppose Ines had given `sandbox` and `keepAlive` two types of their own, each
   with `bool` underneath. Would the compiler have caught Wednesday's change?
   What if the call still says `true`?
2. Why does our `New` refuse an empty `BaseURL`, when it accepts a `Tries` of 0
   without a word?
3. On Monday the process dies after the bank has booked Wim's payment, and
   before `MarkSent`. What happens if payday runs again on Monday afternoon?
   What if that is a week later, at a bank that forgets keys after 24 hours?
4. A colleague changes the pause to `d + rand.N(d/10)`, so that nobody gets a
   pause of nearly nothing. What does that do to our 320 phones?
5. The breaker sits inside the retry loop, around each single try. What does the
   loop do after the breaker has opened, and what should it do?
6. Why did removing the customers who had left from the queue not help? What
   would you change if you weren't allowed to refuse anybody?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Repair a signature.
   `accept(orderID, courierID int64, force, notify bool)` is called in three
   places: by the app with `false, true`, and by dispatchers with `true, true`.
   Nobody has ever passed `false` for `notify`.
2. **Easy.** Repair a default. `Rules{FreeWait: 0}` should mean that waiting
   costs from the first minute, and leaving the field out should mean ten
   minutes. At present both mean ten.
3. **Medium.** `CreatePaymentAsync` leaks a goroutine. Say when, and what a
   buffer of one changes. Then replace it with a `payAll` that has at most four
   payments under way and returns every error.
4. **Medium.** Repair this transport. When we send the same `*http.Request` to
   two banks at once, both sometimes get the same ID, and the race detector
   complains:

   ```go
   func (t tagged) RoundTrip(r *http.Request) (*http.Response, error) {
   	r.Header.Set("X-Request-Id", t.id())
   	return t.next.RoundTrip(r)
   }
   ```

5. **Medium.** The bank is down, and 312 payments are waiting. Each gets three
   tries, and a breaker opens after five failures in a row. How many requests
   does the bank see with the breaker outside the retry loop, and how many with
   it inside? Work it out first and then count them with
   [`fakebank`](./code/lessons/idioms/fakebank/fakebank.go).
6. **Medium.** The bank now sends `Retry-After` with its 503. Make `Pay` wait at
   least that long. Think about a value of 86400, about one that isn't a number,
   and about 312 clients that all get the same one.
7. **Hard.** Repair
   [Ines's breaker](./code/lessons/idioms/before/bank/breaker.go). Write two
   tests first. In one, the trial call panics. In the other, five slow calls
   that began before the breaker opened fail after it has closed.
8. **Hard.** Give `Shed` two classes of requests. The last few places stay free
   for the important ones, such as a courier who accepts an order.

## Sources

[^uber-naked]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-naked-parameters),
    section "Avoid Naked Parameters".

[^cmp-or]:
    The Go Authors, [_cmp.Or_](https://pkg.go.dev/cmp#Or), Go 1.27
    documentation, 2026.

[^discard]:
    The Go Authors,
    [_slog.DiscardHandler_](https://pkg.go.dev/log/slog#DiscardHandler), Go 1.27
    documentation, 2026.

[^server]:
    The Go Authors, [_http.Server_](https://pkg.go.dev/net/http#Server), Go 1.27
    documentation, 2026.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "Changes to the language", 2026.

[^cheney]:
    Dave Cheney,
    [_Functional options for friendly APIs_](https://dave.cheney.net/2014/10/17/functional-options-for-friendly-apis), 2014.

[^google-opts]:
    Google,
    [_Go Style Best Practices_](https://google.github.io/styleguide/go/best-practices#funcargs),
    sections "Option structure" and "Variadic options".

[^json-opts]:
    The Go Authors,
    [_json.JoinOptions_](https://pkg.go.dev/encoding/json/v2#JoinOptions), Go
    1.27 documentation, 2026.

[^uber-opts]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#functional-options),
    section "Functional Options".

[^google-iface]:
    Google,
    [_Go Style Best Practices_](https://google.github.io/styleguide/go/best-practices#interfaces),
    section "Interfaces".

[^handlerfunc]:
    The Go Authors,
    [_http.HandlerFunc_](https://pkg.go.dev/net/http#HandlerFunc), Go 1.27
    documentation, 2026.

[^rt]:
    The Go Authors,
    [_http.RoundTripper_](https://pkg.go.dev/net/http#RoundTripper), Go 1.27
    documentation, 2026.

[^google-sync]:
    Google,
    [_Go Style Decisions_](https://google.github.io/styleguide/go/decisions#synchronous-functions),
    section "Synchronous functions".

[^google-get]:
    Google,
    [_Go Style Decisions_](https://google.github.io/styleguide/go/decisions#getters),
    section "Getters".

[^idem]:
    Jayadeba Jena, Sanjay Dalal, and D. Tishkin,
    [_The Idempotency-Key HTTP Header Field_](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/),
    Internet-Draft, version 09, IETF, November 2026.

[^stripe]:
    Stripe,
    [_Idempotent requests_](https://docs.stripe.com/api/idempotent_requests),
    API reference, read on 30 December 2026.

[^brooker]:
    Marc Brooker,
    [_Timeouts, retries, and backoff with jitter_](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter),
    Amazon Builders' Library, 2019.

[^sre-overload]:
    Alejandro Forero Cuervo,
    [_Handling Overload_](https://sre.google/sre-book/handling-overload/),
    chapter 21 of _Site Reliability Engineering_, O'Reilly, 2016.

[^aws-jitter]:
    Marc Brooker,
    [_Exponential Backoff And Jitter_](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/),
    AWS Architecture Blog, 2015.

[^fowler]:
    Martin Fowler,
    [_CircuitBreaker_](https://martinfowler.com/bliki/CircuitBreaker.html),
    martinfowler.com, 2014.

[^failsafe-log]:
    Failsafe-go,
    [_Changelog_](https://github.com/failsafe-go/failsafe-go/blob/master/CHANGELOG.md),
    version 0.9.9, issues 148 and 153, December 2026.

[^azure]:
    Microsoft,
    [_Bulkhead pattern_](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead),
    Azure Architecture Center.

[^uber]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#prefix-unexported-globals-with-_),
    sections "Prefix Unexported Globals with \_", "Initializing Struct
    References", and "Test Tables".

[^google-dec]:
    Google,
    [_Go Style Decisions_](https://google.github.io/styleguide/go/decisions),
    sections "Underscores", "Named result parameters", and "Assertion
    libraries".

[^gobreaker]:
    Sony, [_gobreaker_](https://github.com/sony/gobreaker/tree/v2.4.0/v2),
    v2.4.0, 2026.

[^failsafe]:
    Jonathan Halterman and others,
    [_failsafe-go_](https://github.com/failsafe-go/failsafe-go/tree/v0.9.9),
    v0.9.9, 2026.

[^backoff]:
    Cenk Altı,
    [_backoff_](https://pkg.go.dev/github.com/cenkalti/backoff/v7@v7.1.5),
    v7.1.5, 2026.

[^retry-go]:
    Avast, [_retry-go_](https://github.com/avast/retry-go/tree/v5.1.1),
    v5.1.1, 2026.

[^retryable]:
    HashiCorp,
    [_go-retryablehttp_](https://github.com/hashicorp/go-retryablehttp/tree/v0.7.8),
    v0.7.8, 2025.

[^rate]:
    The Go Authors,
    [_Package rate_](https://pkg.go.dev/golang.org/x/time@v0.16.0/rate),
    golang.org/x/time v0.16.0, 2026.

## Further reading

- Marc Brooker's article in the Amazon Builders' Library, cited above. If you
  read one text about retries, read this one.
- Mike Ulrich,
  [_Addressing Cascading Failures_](https://sre.google/sre-book/addressing-cascading-failures/),
  chapter 22 of _Site Reliability Engineering_, 2016. How one full server takes
  down its neighbors, and what you can do about it.
- Rob Pike,
  [_Self-referential functions and the design of options_](https://commandcenter.blogspot.com/2014/01/self-referential-functions-and-design.html), 2014.
  Where the options came from, with a version that can undo itself.
- Dave Cheney's article, cited above, for the best case that can be made against
  our struct.
- Google's
  [_Go Style Best Practices_](https://google.github.io/styleguide/go/best-practices).
  Long, and it gives its reasons, so you can tell which of them are yours.
