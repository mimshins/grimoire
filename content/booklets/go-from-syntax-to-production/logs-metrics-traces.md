---
title: Logs, metrics and traces
summary:
  One slow request, followed from a phone call to its cause with log/slog and
  OpenTelemetry, and what it costs to have the evidence ready beforehand.
type: open
status: reviewed
tags: [go, logging, metrics, tracing]
last-verified: 2026-12-30
chapter: 20
terms:
  structured log: "#a-line-you-can-question"
  slog.Handler: "#a-line-you-can-question"
  LogValuer: "#what-must-stay-out"
  personal data: "#who-is-in-your-logs"
  histogram: "#one-courier-or-everybody"
  exemplar: "#one-courier-or-everybody"
  cardinality: "#every-label-multiplies"
  span: "#three-seconds-of-nothing"
  trace: "#three-seconds-of-nothing"
  propagation: "#a-trace-ends-where-nobody-passes-it-on"
  sampling: "#keeping-one-in-ten"
  flight recorder: "#a-hole-in-the-trace"
  pprof: "#the-door-at-the-back"
  liveness: "#alive-and-ready"
  readiness: "#alive-and-ready"
---

# Logs, metrics and traces

## TL;DR

- Log with `log/slog`, one line per request, with fields you can search. Put the
  same request ID on every line that belongs together.
- A log tells you what happened to one request, a metric tells you how many had
  the same trouble, and a trace tells you where the time went. You need the
  links between them as much as the three themselves.
- Never use an ID as an attribute of a metric. Each new value is a new series.
- A log line costs about two microseconds in a file. The bytes it leaves behind
  cost more.
- Wake somebody for what customers notice. Everything else can wait for the
  morning.

## Four gigabytes of done

"It is slow," said Tomasz from the dispatch desk, on Friday 11 December at ten
to seven. He couldn't say what was slow. Couriers were calling him, and they
said the app was.

Ines was on call, and she had logs. Dispatch had been live for five weeks, and
in that time it had written 4 GB of them. This is what they looked like:

```text
2026/12/11 18:49:07 accept offer
2026/12/11 18:49:07 done
2026/12/11 18:49:07 accept offer
2026/12/11 18:49:08 position
2026/12/11 18:49:10 done
```

Something took three seconds there, perhaps. Or one courier's "done" is another
courier's, and nothing did. No line says which request it belongs to, for whom,
or how long it took. By the time she had given up on `grep` it was half past
seven, and the couriers had stopped calling. We never found out what it was.

The lines weren't wrong. Each had been useful to whoever added it, on the day
they added it, with one request running on their own machine. What a complaint
needs is different, and it comes as three questions. Is it one courier or all of
them? Which request was it? And where inside that request did the time go?

```mermaid
flowchart TD
  accTitle: From a complaint to a cause
  accDescr: A complaint leads to metrics, which show how many requests are slow and on which route. An example from the metrics leads to a trace, which shows the slow step. The trace ID leads to the log lines of that request.
  C[It is slow] --> M[Metrics: how many, which route]
  M -->|trace ID of an example| T[Trace: which step]
  T -->|the same ID| L[Logs: what happened there]
```

_Figure: Each kind of evidence answers one question, and an ID carries you to
the next._

She spent the week after that on evidence. On Friday 18 December the phone rang
again.

## A line you can question

A _structured log_ is made of named values, where an ordinary one is made of
sentences. Go has had a package for it since 1.21, `log/slog`:

```go
logger.Info("offer accepted", "order_id", 1039412, "waited", 3*time.Second)
```

The message stays the same for every order, and what varies goes into the pairs
after it. That's the habit to change if you come from `console.log` with a
template string. A message with the order number baked in is a different message
each time, and you can't count those.

What the line looks like is decided somewhere else, by a _handler_. The package
has two that write lines, and this is the same call through both:

```text
level=INFO msg="offer accepted" order_id=1039412 waited=3s
{"level":"INFO","msg":"offer accepted","order_id":1039412,"waited":3000000000}
```

(We've left the time out of the examples in this section, so that a test can
check them. Yours will have it.) Use the JSON handler for anything that runs on
a server, because the reader there is a program. Use the text handler on your
own screen. Notice what JSON does to a duration: nanoseconds, with no unit in
sight. Exercise 1 is for everybody who has read 3000000000 as fifty minutes.

A logger is a value. We make one in `main`, or close to it, and pass it to
whatever needs it, like the database. `slog.SetDefault` makes it the global one
instead, which also sends the output of the old `log.Printf` through your
handler.[^slog] That is worth doing in a program with older code or chatty
libraries. Dispatch does without. The one part that insists on an old
`*log.Logger` is `http.Server`, and there's an adapter for that:

```go
ErrorLog: slog.NewLogLogger(tel.Logger.Handler(), slog.LevelError),
```

### Pairs, groups, and Aya

The keys and values are just arguments, `...any`, and the compiler doesn't count
them. Somebody will forget one:

```go
args := []any{"order_id", 1039412, "Aya"}
logger.Info("offer accepted", args...)
```

```text
{"level":"INFO","msg":"offer accepted","order_id":1039412,"!BADKEY":"Aya"}
```

The line still comes out, with an ugly name in the place of the missing one.
`go vet` checks logging calls,[^vet] though it can't see through a slice like
this one. When you'd rather have the compiler check, use typed attributes:
`slog.Int("order_id", 1039412)`.

`With` gives you a logger that repeats some pairs on each line, and `slog.Group`
puts pairs under one name:

```go
logger := slog.New(handler).With("program", "dispatchd")
logger.Info("offers sent",
	slog.Group("order", "id", 1039412, "restaurant", "Green Fork"),
	"count", 3)
```

```text
{"level":"INFO","msg":"offers sent","program":"dispatchd",
 "order":{"id":1039412,"restaurant":"Green Fork"},"count":3}
```

(The real line has no break in it.) Before you invent groups, agree on names. If
one half of a team writes `order_id` and the other `orderId`, every search has
to be done twice, and the second one is forgotten.

### Which level

`slog` has four levels, `Debug`, `Info`, `Warn` and `Error`, and prints `Info`
and above unless told otherwise. We use three. `Error` means that somebody
should look at this, today or tomorrow. `Info` is what the program did. `Debug`
is off, until it's on. We have never found a `Warn` that anybody acted on, so
ours became one of the others.

Turning `Debug` on shouldn't need a restart, because a restart is quite likely
to cure what you were looking for. A `slog.LevelVar` can change while the
program runs:

```go
level := new(slog.LevelVar) // Info
logger := slog.New(slog.NewTextHandler(os.Stdout,
	&slog.HandlerOptions{Level: level}))

logger.Debug("nobody sees this")
level.Set(slog.LevelDebug)
logger.Debug("candidates", "count", 41)
```

Only the second line is printed. What calls `Set` is up to you: a signal, or a
page that only operators can reach.

### Errors with two lines

[Chapter 4](./errors.md) joined several errors with `errors.Join` and got a
message with a line break in it, which is bad news in a log where one line is
one event. Both handlers escape it:

```text
{"level":"ERROR","msg":"tick","error":"order 1039412: no courier nearby\norder
 1039415: tip: invalid amount"}
```

It's still one line in the file. The rule from that chapter holds here as well.
Whoever handles an error logs it, once, and whoever returns it keeps quiet.

### Two readers

Since Go 1.26 one logger can write to several handlers, each with its own format
and level:[^go126]

```go
everything := slog.NewTextHandler(os.Stdout, nil)
onlyErrors := slog.NewJSONHandler(errorFile,
	&slog.HandlerOptions{Level: slog.LevelError})
logger := slog.New(slog.NewMultiHandler(everything, onlyErrors))
```

An error now goes to both places and everything else to the first. It's handy
for a program on somebody's desk. A server should write one stream to standard
error and leave the rest to the machine it runs on. Rotating files and shipping
them elsewhere is the platform's job.

## The same ID on every line

A courier's phone sends dozens of requests a minute, and so do the others. To
tell them apart, each gets an ID when it comes in. This is
[`middleware.go`](./code/dispatch-flat/internal/dispatch/middleware.go):

```go
// requestID gives every request an ID, taking the caller's if it is short.
func requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if id == "" || len(id) > 64 {
			id = rand.Text()
		}
		w.Header().Set("X-Request-ID", id)
		inner := r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id))
		next.ServeHTTP(w, inner)
		// The mux wrote the route into the copy. Metrics read it from the original.
		r.Pattern = inner.Pattern
	})
}
```

The ID travels in the context ([chapter 10](./context-and-patterns.md)) and goes
back to the caller in a header, so Ruben can ask a customer on the phone for it.
The limit of 64 is there because the header is somebody else's text, and it's
going into our log. Two requests can also arrive with the same one, so it's a
help for searching and proves nothing. The last two lines are a story of their
own, and we'll get to it.

One line per request then says how it went:

```go
// logRequests logs the route and not the path, which may hold a tracking token.
func logRequests(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		recorder := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(recorder, r)
		logger.InfoContext(r.Context(), "request",
			"request_id", requestIDFrom(r.Context()),
			"route", r.Pattern,
			"status", recorder.status,
			"duration", time.Since(start))
	})
}
```

This replaced "accept offer" and "done". It is written at the end, when the
status and the duration are known, and it carries both. `statusWriter` is the
wrapper from [chapter 3](./structs-methods-interfaces.md) that remembers the
status.

### Let the handler do it

`logRequests` fetches the ID from the context by hand. So do the lines for a
failed request and for a panic. The line for a response that can't be written
already forgot. A handler can do it for all of them, because the methods that
end in `Context` pass the context along:

```go
// WithRequestID returns a handler that adds the request ID from the context to
// every record.
func WithRequestID(next slog.Handler) slog.Handler {
	return withRequestID{next}
}

type withRequestID struct{ slog.Handler }

func (h withRequestID) Handle(ctx context.Context, r slog.Record) error {
	if id, ok := ctx.Value(requestIDKey{}).(string); ok {
		r = r.Clone()
		r.AddAttrs(slog.String("request_id", id))
	}
	return h.Handler.Handle(ctx, r)
}

func (h withRequestID) WithAttrs(attrs []slog.Attr) slog.Handler {
	return withRequestID{h.Handler.WithAttrs(attrs)}
}

func (h withRequestID) WithGroup(name string) slog.Handler {
	return withRequestID{h.Handler.WithGroup(name)}
}
```

```go
logger.InfoContext(ctx, "offer accepted", "order_id", 1039412)
logger.Info("offer accepted", "order_id", 1039412)
```

```text
{"level":"INFO","msg":"offer accepted","order_id":1039412,"request_id":"7KQ2"}
{"level":"INFO","msg":"offer accepted","order_id":1039412}
```

The second call has no context to look in, and says nothing about it. So where
there's a context, use the `Context` methods, always.

`WithGroup` has a catch, though. After `logger.WithGroup("order")` everything
that is added lands in the group, the request ID included, and a search for
`request_id` misses the line. With a handler like this one, make groups with
`slog.Group`.

The two methods at the bottom look like filler, and embedding the interface
means that the code compiles without them. Then `logger.With(…)` calls the inner
handler's `WithAttrs`, gets the inner handler back, and the wrapper is gone.
You'd have request IDs in all the tests and none on the loggers that matter. The
code is in [`logs.go`](./code/lessons/telemetry/logs.go), and exercise 3 is
about finding this one in the wild.

## What must stay out

Logs are copied, shipped, indexed, and read by people who have no business in
the database. Assume that whatever you log is public inside the company.

A type can decide what the log sees of it. It implements `slog.LogValuer`:

```go
// Token lets whoever holds it follow a delivery. Logs must not show it.
type Token string

// LogValue implements [slog.LogValuer].
func (Token) LogValue() slog.Value { return slog.StringValue("[hidden]") }
```

That works as long as you log the token itself. Log a struct that contains one,
and look again:

```go
logger.Info("page opened", "token", token)
logger.Info("page opened", "delivery", delivery{1039412, token})
```

```text
{"level":"INFO","msg":"page opened","token":"[hidden]"}
{"level":"INFO","msg":"page opened","delivery":{"OrderID":1039412,
 "Token":"MB4T7WQ2XJ5N6ZKC3RHVD5YAEL"}}
```

The handler asks the value it was given whether it's a `LogValuer`. A struct
isn't, so the whole thing goes to `encoding/json`, which has never heard of
`slog`. Don't log structs. Name the fields you want, or give the struct a
`LogValue` of its own that names them. Our configuration does that, in
[`config.go`](./code/dispatch-flat/internal/config/config.go):

```go
// LogValue implements [slog.LogValuer] without revealing secrets.
func (c Config) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("database_url", c.DatabaseURL.String()),
		slog.String("addr", c.Addr),
		// ...
	)
}
```

It prints `postgres://dispatch:xxxxx@127.0.0.1:55432/ch20` when `dispatchd`
starts. A list of what may be shown also has the right default. A setting added
next month is missing from the log until somebody decides about it.

## Who is in your logs

Secrets are the easy half, because everybody agrees on what they are. The other
half is people. European law calls anything _personal data_ that relates to a
person who can be identified, directly or indirectly. It names identification
numbers, positions, and online identifiers, and among the last are IP
addresses.[^gdpr] A courier's ID is only a number, but we can look up whose it
is.

| What                        | Where it slips in                           | In Dispatch               |
| --------------------------- | ------------------------------------------- | ------------------------- |
| Name, email, phone, address | A struct, a request body, an error message  | Never recorded on purpose |
| Position                    | The body of `POST /couriers/{id}/positions` | Not recorded              |
| Tracking token              | The path                                    | Route instead of path     |
| IP address and browser      | Spans, from the HTTP library                | Emptied                   |
| Order ID                    | Log lines                                   | Recorded, for 30 days     |
| Courier ID                  | The path, metric labels, an error message   | Only when a payout fails  |

We keep the order ID because a complaint can't be followed without one. It leads
to a customer and a courier, but only for somebody who may read the database.
That makes it personal all the same, so logs and traces are deleted after 30
days. Pick your own number, but do pick one, and ask whoever answers for privacy
in your company.

Metrics need the most care of the three. They are kept the longest, and
everybody has the dashboard. Put nothing in a label that points at a person.

The hard row is the first one, because of the error message. We log errors as
they come, and some of them quote the input. Postgres does it when a value
doesn't fit its column:

```text
ERROR: invalid input syntax for type bigint: "bram@example.com"
```

Dispatch parses its input before Postgres sees it, which avoids most of these
but not all. So we treat the log as if somebody's address were in it. Few people
can read it, and it ends after a month. The spans get the same question further
down, and there we were less careful.

## What a line costs

We were told once that logging is slow, by somebody who was selling a faster
logger. So we measured one request line, with four fields, in
[`cost_test.go`](./code/libs/telemetry/cost/cost_test.go). First it goes to
`io.Discard`, which throws it away. Then it goes to a file, since that's where
lines go in real life:

```chart
type: bar
title: Writing one log line with four fields
subtitle: Median of six runs, one goroutine
unit: " ns"
labels: ["log.Printf", "slog, text", "slog, JSON", "zap", "zerolog"]
series:
  - name: Thrown away
    values: [277, 565, 481, 367, 195]
  - name: To a file
    values: [1640, 1919, 1851, 1703, 1512]
source: "`libs/telemetry/cost`, Apple M4 Pro, Go 1.27.5"
```

_Figure: The fastest logger is more than twice as fast as slog until the line
has to go somewhere._

All timings in this chapter come from an Apple M4 Pro with macOS, Go 1.27.5, and
four cores. Without a file, zerolog needs 41 percent of slog's time. With one,
it needs 82 percent, because most of what you pay for is asking the operating
system to take 180 bytes. Each of these loggers does so once per line.

When four goroutines share the logger, a line to the file takes about 2.8 µs of
the clock with slog and 2.4 with zerolog. They queue for one lock and one file.

And a `Debug` line that's switched off costs 5 ns. Its arguments are still
evaluated, though. `logger.Debug("candidates", "all", describe(couriers))` calls
`describe` every time and prints nothing.

At a thousand requests a second, two microseconds per line are 0.2 percent of
one core. Those lines are 185 bytes long on average, which makes 16 GB a day,
and somebody stores, indexes and pays for that. If logging is too expensive,
write fewer lines.

### zap, zerolog, and the one in the box

Two libraries were there before `slog`, and you'll meet both. The same line in
each:

```go
zapLogger.Info("request", // go.uber.org/zap
	zap.String("request_id", id), zap.String("route", route),
	zap.Int("status", 200), zap.Duration("duration", took))

zerologger.Info().Str("request_id", id).Str("route", route). // rs/zerolog
	Int("status", 200).Dur("duration", took).Msg("request")
```

|                          | `log/slog`       | zap                    | zerolog            |
| ------------------------ | ---------------- | ---------------------- | ------------------ |
| Version, 30 Dec 2026     | Go 1.27.5        | 1.28.0                 | 1.35.1             |
| Released                 | with Go          | April 2026             | April 2026         |
| Allocations for our line | 0                | 1                      | 0                  |
| Speaks to slog           | it is slog       | `zapslog`, before v1.0 | built in           |
| Watch out for            | the odd argument | two APIs in one        | a forgotten `.Msg` |

Use `log/slog`. A library that takes a `*slog.Logger` works with every program,
and that's worth more than a few hundred nanoseconds. If a profile
([chapter 27](./profiling-and-performance.md)) shows that formatting log lines
hurts, keep `slog` in the code and put zerolog behind it as the handler. Zerolog
ships one for that purpose.[^zerolog] In a code base that already uses zap, stay
with zap. Zap's module for the same trick is `zap/exp/zapslog`, at
v0.3.0.[^zapslog]

Zap's README has a benchmark too, and there slog takes almost four times as long
as zap, with about 40 allocations.[^zap] It logs ten fields, and most of them
are slices or structs.

## Friday, a quarter past six

On 18 December it was Aya who called first. She had an offer from Green Fork on
her screen, pressed "accept", and watched it think. Two other couriers had the
same offer and the same view.

This time there was something to ask. `duration` is in nanoseconds, so
everything over a second is over `1e9`, and `jq` can read the log as it is:

```sh
$ jq -c 'select(.duration > 1e9)
    | {route, status, duration, request_id}' log.json
{"route":"POST /offers/{id}/accept","status":200,"duration":3181029291,
 "request_id":"CMOOFQCYQRB5RMBZY26QRZUEPQ"}
{"route":"POST /offers/{id}/accept","status":409,"duration":3123782500,
 "request_id":"D4TMFRQXWTJ5NYHV6BZ7LLUMRQ"}
{"route":"POST /offers/{id}/accept","status":409,"duration":3064281167,
 "request_id":"KYCGP6HEWML244LR2KQI73Z73B"}
```

Three requests, all to accept an offer, each a little over three seconds. One
got the order. The other two waited just as long to hear that it was taken.

(This is the output of the real `dispatchd`. We gave it an evening of requests,
and a colleague of whom you'll hear more. The times in the files are those of
the day we ran it.)

A log answers questions about lines you can find. "Is this normal for a Friday?"
is a question about all the lines, and reading all the lines to answer it gets
slower with success.

## One courier or everybody

A _metric_ is a number that the program keeps while it runs, and reports now and
then. A counter goes up. A gauge goes up and down. A _histogram_ sorts
measurements into buckets and counts each bucket, and it's the one you want for
durations. An average hides exactly the people who call.

We use OpenTelemetry, a project that defines how programs describe themselves,
with libraries for many languages. A program records through its API, an SDK
collects, and an exporter sends the result somewhere. The point of all those
parts is that the first one doesn't know the last. In
[`telemetry.go`](./code/dispatch-flat/internal/telemetry/telemetry.go) the last
one prints:

```go
	spans, err := stdouttrace.New(stdouttrace.WithWriter(out))
	if err != nil {
		return nil, fmt.Errorf("trace exporter: %w", err)
	}
	metrics, err := stdoutmetric.New(stdoutmetric.WithWriter(out))
	if err != nil {
		return nil, fmt.Errorf("metric exporter: %w", err)
	}
	tracers := sdktrace.NewTracerProvider(sdktrace.WithBatcher(spans))
	meters := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metrics)))
	t.Tracer, t.Meter = tracers, meters
	t.shutdown = []func(context.Context) error{tracers.Shutdown, meters.Shutdown}
	return t, nil
```

Both providers hold data back, spans for up to five seconds and metrics for a
minute. So `run` calls `Shutdown` on its way out, with a context that hasn't
been canceled. Forget that, and you lose the report of what the program was
doing just before it stopped.

Then one wrapper around the whole server measures every request:

```go
Handler: otelhttp.NewHandler(api.Handler(), "dispatchd",
	otelhttp.WithTracerProvider(tel.Tracer),
	otelhttp.WithMeterProvider(tel.Meter)),
```

### Sending it somewhere

The stdout exporters are meant for testing and debugging.[^stdouttrace] In
production you'd use the OTLP exporters, which speak OpenTelemetry's own
protocol, usually to a _collector_: a separate program beside yours that takes
care of batches, retries, and filtering.[^collector] You can have one on your
own machine. The project publishes binaries for each system, and
`otelcol-contrib` is the one with everything in it.[^releases] This
configuration accepts OTLP and prints what arrives
([`collector.yaml`](./code/libs/telemetry/otlp/collector.yaml)):

```yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:4318

processors:
  attributes:
    actions:
      - key: user_agent.original
        action: delete

exporters:
  debug:
    verbosity: detailed

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [attributes]
      exporters: [debug]
    metrics:
      receivers: [otlp]
      exporters: [debug]
```

```sh
$ otelcol-contrib --config collector.yaml
```

The processor in the middle deletes one attribute from each span, and you'll
soon see why you might want that.

In the program, two calls take the place of the two `New` functions above, and
both want a context:

```go
	spans, err := otlptracehttp.New(ctx)
	if err != nil {
		return err
	}
	metrics, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return err
	}
```

The providers don't change. The rest comes from the environment:

| Variable                      | If you don't set it                | For the collector above |
| ----------------------------- | ---------------------------------- | ----------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `https://localhost:4318`           | `http://localhost:4318` |
| `OTEL_SERVICE_NAME`           | `unknown_service:` and the program | `dispatchd`             |
| `OTEL_EXPORTER_OTLP_TIMEOUT`  | `10000`, in milliseconds           | leave it                |

The first row is the one that gets everybody. The Go exporters expect TLS, and a
collector on your own machine has none.[^otlphttp] The exporter adds
`/v1/traces` and `/v1/metrics` to the address by itself. The name is what you'll
search for when several programs report to one place.[^sdkenv]

[`otlp`](./code/libs/telemetry/otlp/main.go) answers one request and sends what
it knows about it. Without any settings this is what we got, minus the times:

```text
{"level":"ERROR","msg":"telemetry","error":"traces export: Post
 \"https://localhost:4318/v1/traces\": http: server gave HTTP response to
 HTTPS client"}
{"level":"INFO","msg":"flushed","what":"traces"}
{"level":"ERROR","msg":"flush","what":"metrics","error":"failed to upload
 metrics: Post \"https://localhost:4318/v1/metrics\": http: server gave HTTP
 response to HTTPS client"}
```

Read the second line again too. `Shutdown` returned nil for the traces it had
just lost, so its error alone won't tell you. With both variables set, and run
from `code/libs`, it works:

```sh
$ export OTEL_SERVICE_NAME=dispatchd
$ export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
$ go run ./telemetry/otlp
```

The collector prints the span a moment later, here cut to the good parts:

```text
Resource attributes:
     -> service.name: Str(dispatchd)
Span #0
    Trace ID       : d8cc30770052c2d95f413d0b39cbfaf7
    Name           : GET /healthz
Attributes:
     -> http.response.status_code: Int(204)
     -> client.address: Str(192.0.2.1)
     -> url.path: Str(/healthz)
```

`dispatchd` can't do this yet. `DISPATCH_TELEMETRY` accepts `stdout` and `none`,
so it needs a third value, and `telemetry.New` needs a context.

The first thing a collector teaches you is that it can be away. Our first
`Shutdown` gave both providers one context of ten seconds. With nobody
listening, the traces used up all ten, and the metrics had no time left. The
error went into the result of `run`, so `dispatchd` would have ended with exit
code 1 because of a program it can live without. This is the repaired one:

```go
// flushTimeout is how long one provider may take to send what it still holds.
const flushTimeout = 5 * time.Second

// Shutdown sends what is still buffered. The providers flush side by side, so
// that one with a dead collector does not use up the time of the others. A
// failure is logged and not returned: losing the last spans is no reason for a
// program to exit with an error.
func (t *Telemetry) Shutdown(ctx context.Context) {
	var wg sync.WaitGroup
	for _, stop := range t.shutdown {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, flushTimeout)
			defer cancel()
			if err := stop(ctx); err != nil {
				t.Logger.ErrorContext(ctx, "flush telemetry", "error", err)
			}
		})
	}
	wg.Wait()
}
```

Errors in between, while the program runs, don't come back from any call. They
go to a handler that OpenTelemetry keeps globally, and it prints plain text in
the middle of your JSON. `otel.SetErrorHandler` sends them to your logger
instead, and `otlp` uses it, which is how the lost traces got into the output
above. `dispatchd` doesn't yet.

### Everything is called POST

Ines had put that wrapper in on the Wednesday, and it had a flaw. This is the
same Friday evening, replayed on the version she had then. We print the method,
the route, the status, how many requests there were, and the slowest in seconds:

```text
GET         204  1    0.000363542
POST        201  16   0.006207792
POST        409  3    3.123142333
POST        200  32   3.186198292
GET         200  301  0.001243209
```

The second column is the route, and it's empty. Some POST was slow, and there
are eight kinds of those.

`otelhttp` knows the route from `r.Pattern`, a field that Go's mux fills in on
the request it is given. But the mux wasn't given that request. `requestID`
calls `r.WithContext`, which makes a copy, so the mux wrote the route into the
copy, and `otelhttp` looked at the original. Our own log line was fine, since
`logRequests` sits on the inside.

Hence the two lines at the end of `requestID`. They came with a test, because
the next middleware that copies a request will do it again. Since version 0.73,
from December 2026, `otelhttp` also has a `RouteMiddleware` for this trap. It
only works together with the option `WithRouteTracking`, and says nothing if you
forget that one.[^contrib] The route is on the metric as `http.route`. In this
version the span gets that attribute only from `RouteMiddleware`, so search our
spans by their name.[^otelhttp]

### Reading a histogram

With the route in place, that Friday evening looks like this:

```sh
$ jq -r 'select(.ScopeMetrics).ScopeMetrics[].Metrics[].Data.DataPoints[]
    | [.Attributes["http.route"], .Attributes["http.response.status_code"],
       .Count, .Max] | @tsv' telemetry.json
```

```text
/orders                   201  16   0.001052375
/couriers/{id}/offers     200  300  0.00063675
...
/offers/{id}/accept       200  16   3.181111167
/offers/{id}/accept       409  2    3.123834416
/orders/{id}/offers       200  16   0.002583708
```

Couriers' phones asked for their offers 300 times, and the slowest answer took
0.6 milliseconds. So the database is fine, and the machine is too. Only
accepting is slow. This is what's behind the line with the 16 accepts, trimmed:

```text
"Count": 16,
"BucketCounts": [15,0,0,0,0,0,0,0,0,0,0,1,0,0,0],
"Bounds": [0.005,0.01,0.025,0.05,0.075,0.1,0.25,0.5,0.75,1,2.5,5,7.5,10],
"Min": 0.000576833, "Max": 3.181111167, "Sum": 3.192226708,
"Exemplars": [
  {"TraceID": "Lo156rZfQMcjhSbPZRdxDA==", "Value": 0.000587042, ...},
  {"TraceID": "UVvnCM2QXIafdIXZVZoZOQ==", "Value": 3.181111167, ...}]
```

Fifteen acceptances took less than 5 ms. One took between 2.5 and 5 seconds, and
nothing lies between them. That shape is a clue by itself. A machine that's
short of something gets slower for everybody, a bit at a time. A single request
that takes a thousand times as long was waiting for something.

The average, by the way, is 200 ms, a duration that no request in this list had.

The last two lines are _exemplars_, and they're the best thing in the output.
The SDK keeps an example for a bucket, with the ID of its trace. The stdout
exporter writes the ID in base64, so this one needs a translation:

```sh
$ echo 'UVvnCM2QXIafdIXZVZoZOQ==' | base64 -d | xxd -p
515be708cd905c869f7485d9559a1939
```

A dashboard that supports exemplars draws them as dots that you can click.

## Every label multiplies

`otelhttp` covers the requests. What the business does is yours to measure, and
Marit from courier operations had asked how long an offer waits for its answer:

```go
wait, err := meter.Float64Histogram("dispatch.offer.wait",
	metric.WithUnit("s"),
	metric.WithDescription("Time between an offer and its answer."),
	metric.WithExplicitBucketBoundaries(1, 2, 5, 10, 20, 30, 45))
```

```go
// Answered records that an offer was accepted or expired.
func (o *Offers) Answered(
	ctx context.Context, zone, outcome string, wait time.Duration,
) {
	o.wait.Record(ctx, wait.Seconds(), metric.WithAttributes(
		attribute.String("zone", zone), attribute.String("outcome", outcome)))
}
```

A histogram counts its values, so there is no need for a counter beside it.
Choose the boundaries yourself. An offer lives for 45 seconds, and only you know
that. A gauge is simpler still. You hand over a function, and the SDK calls it
whenever it collects. All of it is in
[`numbers.go`](./code/libs/telemetry/numbers/numbers.go).

Marit's next question was which couriers are slow to answer. It would be one
more attribute, `courier_id`, and it would be a mistake.

Every combination of attribute values is a _series_ of its own, with its own
buckets, in our memory and in the metrics database. How many there are is called
the _cardinality_. Five zones and two outcomes make 10. A courier belongs to one
zone, so with 320 couriers it's 640. With 8 buckets, a sum, and a count, that's
6,400 numbers, collected once a minute, to answer a question that Marit asks
once a month. For an order ID it never stops growing. We counted 5,000 orders
with one:

```go
accepted.Add(context.Background(), 1,
	metric.WithAttributes(attribute.Int("order_id", 1_039_000+order)))
```

```text
2000 series
3001 orders in the series called overflow
```

The SDK has a limit of 2,000 series per metric by default, and throws the rest
together into one that is marked `otel.metric.overflow`.[^cardinality] It saves
your memory. It also means that from order 2,000 onwards the metric is useless,
and nothing tells you. Prometheus advises you to keep most metrics without any
labels at all, and to think again about one that could reach a
hundred.[^prominst]

So a zone, a route, or a status is fine. A courier, an order, an error message,
or a path isn't. An ID belongs in a log or in a span, where one more value is
one more value. An email address belongs in none of the three. We answered Marit
with a query on Postgres.

### Prometheus without the rest

Prometheus is the metrics database you're most likely to meet. It asks your
program for its numbers over HTTP, and its own Go client serves them:

```go
wait := prometheus.NewHistogramVec(prometheus.HistogramOpts{
	Name:    "dispatch_offer_wait_seconds",
	Help:    "Time between an offer and its answer.",
	Buckets: []float64{1, 2, 5, 10, 20, 30, 45},
}, []string{"zone", "outcome"})
```

```text
# HELP dispatch_offer_wait_seconds Time between an offer and its answer.
# TYPE dispatch_offer_wait_seconds histogram
dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="1"} 0
...
dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="10"} 1
dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="20"} 2
...
dispatch_offer_wait_seconds_sum{outcome="accepted",zone="north"} 19
dispatch_offer_wait_seconds_count{outcome="accepted",zone="north"} 2
```

You can read that page in a browser, and debug it with `curl`. The buckets add
up as you go down, so `le="20"` includes the one before.

If metrics are all you want and Prometheus is what you have, use
`prometheus/client_golang` (1.25.0, October 2026).[^promclient] It's one library
with one job. We took OpenTelemetry because we want traces too, and two systems
of names for the same request is one too many. There is an exporter that serves
OpenTelemetry's metrics on a Prometheus page, at version 0.70 and still without
a promise of stability.[^versions]

> [!TIP]
> Register with a registry of your own, `prometheus.NewRegistry()`. The package
> has a global one, and `promauto` and `MustRegister` panic when two tests
> register the same name in it.

## Three seconds of nothing

A _span_ is a piece of work with a start, an end, a name, and some attributes. A
_trace_ is the tree of spans that belongs to one request. `otelhttp` makes the
outermost one, and Ines had its ID from the exemplar. This is the span, trimmed:

```text
"Name": "POST /offers/{id}/accept",
"SpanContext": {"TraceID": "515be708cd905c869f7485d9559a1939", ...},
"StartTime": "2026-12-30T08:15:09.151445Z",
"EndTime": "2026-12-30T08:15:12.332562834Z",
"ChildSpanCount": 0,
```

It started, and 3.181 seconds later it ended. `ChildSpanCount` is 0. Nothing
inside the handler had been told to report, so the trace knows what the log
knew. Wrapping the server is the first half of tracing. The other half is the
places where a request waits for somebody else, and in Dispatch that's Postgres.

pgx calls a tracer around each query, if you give it one. Ours is short enough
to write ([`pgx.go`](./code/libs/telemetry/spans/pgx.go)):

```go
// Queries gives every query a span. It implements [pgx.QueryTracer].
type Queries struct{ Tracer trace.Tracer }

// TraceQueryStart implements [pgx.QueryTracer].
func (q Queries) TraceQueryStart(
	ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData,
) context.Context {
	name := summary(data.SQL)
	ctx, _ = q.Tracer.Start(ctx, name, trace.WithSpanKind(trace.SpanKindClient),
		trace.WithAttributes(semconv.DBSystemNamePostgreSQL,
			semconv.DBQuerySummary(name), semconv.DBQueryText(data.SQL)))
	return ctx
}

// TraceQueryEnd implements [pgx.QueryTracer].
func (Queries) TraceQueryEnd(
	ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData,
) {
	span := trace.SpanFromContext(ctx) // the one TraceQueryStart put there
	if data.Err != nil {
		kind := errorKind(data.Err)
		span.SetStatus(codes.Error, kind)
		span.SetAttributes(semconv.ErrorTypeKey.String(kind))
	}
	span.End()
}

// errorKind returns the code that Postgres gave an error, or the error's type.
// The message may quote an argument of the query, so it stays out.
func errorKind(err error) string {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		return pgErr.Code
	}
	return fmt.Sprintf("%T", err)
}
```

`Start` looks in the context for a parent and returns a context with the new
span in it. That's the entire mechanism, and it's why a function that drops its
context also drops out of the trace. If a trace has an orphan in it, look for
`context.Background()` one level up.

The SQL goes into the span and the arguments don't. For the same reason the
error is reduced to its code, such as `22P02`, because the message can quote an
argument. OpenTelemetry's rules for databases make the same distinction. A query
with placeholders may be recorded, and the values are for those who
ask.[^semconvdb] The tracer can't tell a placeholder from a value that somebody
pasted into the SQL, so don't paste. `summary` cuts the statement down to
"SELECT orders", since a name should be something you can group by.

One line connects it to the pool:

```go
config.ConnConfig.Tracer = spans.Queries{Tracer: tracers.Tracer("pgx")}
```

There's a library that does this and more, `exaring/otelpgx` (0.14.0, December
2026), with batches, copies, and the statistics of the pool. Take it when you
need those.[^otelpgx] It isn't part of the OpenTelemetry project, and neither
are our fifty lines.

### The waterfall

On Saturday morning Ines played the evening back on her own machine, with the
tracer in place. [`slowaccept`](./code/libs/telemetry/slowaccept/main.go) runs
the first statements of `Accept` against a seeded database, and has the order
held by somebody else. It prints five spans, and one of them is the answer:

```text
"Name": "SELECT orders",
"Parent": {"TraceID": "6e23df931eea19d6d96fae5bbb96809f",
           "SpanID": "a36d8025450f044a", ...},
"StartTime": "2026-12-30T08:15:18.446289Z",
"EndTime": "2026-12-30T08:15:21.641493Z",
"Attributes": [
  {"db.system.name": "postgresql"},
  {"db.query.summary": "SELECT orders"},
  {"db.query.text": "SELECT status FROM orders WHERE id = $1 FOR UPDATE"}],
```

Tools for traces draw the five as a waterfall. By hand it looks like this:

```text The five spans of one slow request, drawn to scale from 0 to 3203 ms
 span                        0 ms                                   3203 ms
                             ┌──────────────────────────────────────────┐
 POST /offers/{id}/accept    │██████████████████████████████████████████│ 3203
   BEGIN                     │▌                                         │  0.2
   SELECT offers             │▌                                         │  0.8
   SELECT orders             │██████████████████████████████████████████│ 3195
   ROLLBACK                  │                                         ▐│  0.4
                             └──────────────────────────────────────────┘
```

_Figure: One statement took 3,195 of the 3,203 milliseconds, and it reads a
single row by its key._

Reading one row by its primary key doesn't take three seconds. `FOR UPDATE`
does, if another transaction has changed that row and hasn't finished. So who
had? The trace can't say, because it only knows our side. Postgres knows, while
it's going on. This is from the replay, when all three couriers were waiting:

```sql
SELECT pid, state, now() - xact_start AS open_for,
       pg_blocking_pids(pid) AS waits_for
FROM pg_stat_activity
WHERE datname = 'ch20' AND xact_start < now();
```

```text
  pid  |        state        |    open_for     |   waits_for
-------+---------------------+-----------------+---------------
 12642 | active              | 00:00:01.124405 | {12235,12638}
 12235 | active              | 00:00:01.247544 | {12627}
 12638 | active              | 00:00:01.184938 | {12235}
 12627 | idle in transaction | 00:00:01.654084 | {}
```

Follow the last column. 12642 waits behind two others, 12638 behind one, and
12235 is waiting for 12627, which waits for nobody. It is "idle in transaction".
It holds the row, and it's doing nothing at all.[^pgactivity]

On Friday that had been Ruben. It was raining, a customer had called to raise a
tip from two euros to four, and there's no screen for that. So he did what he
had been taught, in `psql`: `BEGIN`, then the `UPDATE`, then a look at the
result. "Four euros, is that right?" Three and a half seconds later the customer
had confirmed it, and he typed `COMMIT`. Meanwhile three couriers were trying to
pick up that very order.

Nobody did anything wrong there, except perhaps those of us who gave customer
support a database prompt. Support now changes a tip in a single statement,
without `BEGIN`, until there is a command for it. The role that people use at
the prompt got an `idle_in_transaction_session_timeout`, so Postgres ends a
session that sits on a transaction for too long.[^pgtimeout]
[Chapter 18](./databases.md) has the rest on locks.

And the Friday before? It can't have been the same lock, because the offers were
still in memory that week. We don't know what it was, and those 4 GB are gone.

## A trace ends where nobody passes it on

`slowaccept` logs through a handler like `WithRequestID`, except that it adds
the IDs of the span:

```go
func (h withTrace) Handle(ctx context.Context, r slog.Record) error {
	if span := trace.SpanContextFromContext(ctx); span.IsValid() {
		r = r.Clone()
		r.AddAttrs(slog.String("trace_id", span.TraceID().String()),
			slog.String("span_id", span.SpanID().String()))
	}
	return h.Handler.Handle(ctx, r)
}
```

```text
{"time":"...","level":"INFO","msg":"accept","duration":3202181292,
 "trace_id":"6e23df931eea19d6d96fae5bbb96809f","span_id":"a36d8025450f044a"}
```

That closes the circle from the first figure. A slow bucket leads to a trace,
the trace to its log lines, and a line back to its trace. `dispatchd` isn't
there yet. Its log has the request ID, its trace has the trace ID, and nothing
connects them. It has no spans for queries either. Both are next on the list,
and this one comes first.

Between programs, the ID travels in a header called `traceparent`. It is a W3C
standard. In it are the ID of the trace, the ID of the calling span, and a flag
that says whether the caller may have recorded it:[^w3c]

```text
traceparent: 00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01
```

Sending it and reading it is called _propagation_. `otelhttp` does it on both
ends, with `NewTransport` for a client and `NewHandler` for a server, and here
is the surprise. By default it does nothing. We let a traced client call a
traced server, and asked how long the header was and whether both spans had the
same trace:

```text
0 characters, same trace: false, <nil>
55 characters, same trace: true, <nil>
```

Between those two lines we added one option, on both sides:

```go
otelhttp.WithPropagators(propagation.TraceContext{})
```

Without it, the package takes the global propagator, and the global one is empty
until somebody sets it. You get two traces of one request, and no error.
`dispatchd` doesn't pass the option yet. Its traces begin at its own door, which
is all right while nobody who calls it is traced.

Be careful whom you believe, though. A `traceparent` from the open internet lets
strangers choose your trace IDs. With the usual settings they also decide
whether you record, so a request that says "don't" leaves no trace at all.
`dispatchd` is such a public server. The day it gets the propagator, it needs a
second option:

```go
otelhttp.WithPublicEndpointFn(func(*http.Request) bool { return true })
```

Every request then starts a trace of its own, with a link to the
caller's.[^otelhttp]

### The token that went along

Look back at `logRequests`. The comment says that it logs the route and not the
path, because the path may hold a tracking token. Whoever has that token can
watch a courier ride to a customer's home. We'd been careful.

Then we turned on tracing, and `otelhttp` puts `url.path` on every span, as the
conventions for HTTP ask.[^semconvhttp] Every customer who opened the tracking
page left a working token in the traces. The code was reviewed and shipped, and
nobody saw it, since none of us had written the line that did it.

We hid the path, and felt better for a day. Then somebody printed a whole span
and read all of it. These are four of its attributes:

```text
client.address = 203.0.113.7
network.peer.address = 192.0.2.1
user_agent.original = Mozilla/5.0 (iPhone)
url.path = /track/MB4T7WQ2XJ5N6ZKC3RHVD5YAEL
```

The last one we had dealt with. The first is the customer's own IP address,
which `otelhttp` takes from the header `X-Forwarded-For` that a proxy adds. So
this is what goes around the mux now:

```go
// hidePath replaces the path in the span of a request by the route that mux
// chose, and drops the query, because either can hold a tracking token. It also
// empties who called.
func hidePath(mux http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			span := trace.SpanFromContext(r.Context())
			_, route, _ := strings.Cut(r.Pattern, " ") // "GET /track/{token}"
			// otelhttp also records who called, and with what. An address and a
			// browser are a person, and no question about latency needs them.
			span.SetAttributes(semconv.URLPath(route), semconv.ClientAddress(""),
				semconv.NetworkPeerAddress(""), semconv.UserAgentOriginal(""))
			if r.URL.RawQuery != "" {
				span.SetAttributes(semconv.URLQuery(""))
			}
		}()
		mux.ServeHTTP(w, r)
	})
}
```

OpenTelemetry's own advice is that reviewing what a library records is your job,
and that the best protection is to not collect it. A collector can delete
attributes too.[^sensitive] When you add such a library, print one span and read
it to the end.

### Keeping one in ten

The SDK records every trace unless you tell it otherwise. That was fine for a
Friday in one city. It wasn't for `dispatch-worker`, which wakes up once a
second and opens a span:

```go
// Tick does one round of work.
func (w *Worker) Tick(ctx context.Context) error {
	ctx, span := w.Tracer.Start(ctx, "tick")
	defer span.End()
	// ...
}
```

That's 86,400 traces a day from each worker, and most say that there was nothing
to do. Choosing which traces to keep is called _sampling_:

```go
sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.TraceIDRatioBased(0.1)))
```

This keeps one in ten. (If the code sets no sampler,
`OTEL_TRACES_SAMPLER=parentbased_traceidratio` with
`OTEL_TRACES_SAMPLER_ARG=0.1` does the same without a new build.[^sdkenv])
`ParentBased` follows the caller's decision if there is a caller, so that a
trace is kept whole or not at all. The decision is made when the trace starts,
and that's the flaw. Nobody knows yet whether it's going to be a slow one, so
nine out of ten slow ones go as well. So do their exemplars, because only a
recorded request can become one. Aya's Friday had three slow requests. At one in
ten, the chance of losing all three is 0.9 × 0.9 × 0.9, or 73 percent. Then Ines
would have had no slow trace to open. The alternative is to decide at the end,
in the collector, once all the spans have arrived. It can keep every error and
everything over a second. It also has to hold all the spans until then, which
makes it one more thing to run.[^sampling]

Keep everything while you can afford to. A recorded span took 0.6 µs in our
measurements, so the program will hardly notice.

## Which parts will hold still

OpenTelemetry in Go is several dozen modules, and not all of them make the same
promise. As of 30 December 2026:

| Part                                   | Version | Stable? |
| -------------------------------------- | ------- | ------- |
| Traces and metrics, API and SDK        | 1.48.0  | yes     |
| OTLP exporters for traces and metrics  | 1.48.0  | yes     |
| Logs, API and SDK                      | 1.48.0  | yes     |
| OTLP exporters for logs                | 0.24.0  | no      |
| `otelslog`, from slog to OpenTelemetry | 0.21.1  | no      |
| `otelhttp`                             | 0.73.0  | no      |

The table comes from the files in which the project lists its
modules.[^versions] Logs reached 1.x only this autumn,[^otelchanges] so much of
what you'll read online says that they are experimental. The way out of the
program over OTLP still is. We keep writing JSON with `slog`, and will look
again in a year.

Names are the other half of it. `http.route` and `db.query.text` come from the
_semantic conventions_, a list of what to call things. A dashboard made for one
program then works for the next. The parts for HTTP and for databases that we
use are marked stable.[^semconvhttp] The Go package with the constants has the
version in its path, `semconv/v1.45.0`, and a new one arrives several times a
year.[^otelchanges]

`otelhttp` is a different matter. The release we use removed three metrics from
the default and renamed the spans of clients, with a warning in the
changelog.[^contrib] Read that before you upgrade, or your alerts will go quiet,
and silence is what a healthy system sounds like.

## A hole in the trace

On Monday 21 December there was another slow one, and this time every query in
it was fast. The spans added up to a few milliseconds, the request had taken a
third of a second, and between them there was nothing. Spans only cover what
somebody wrapped in a span. If a goroutine is ready to run and doesn't get a
processor, no code of yours is running that could notice.

The runtime notices. It keeps a long list of numbers about itself, and
`runtime/metrics` reads them. One is a histogram of how long goroutines waited
for their turn:

```go
sample := []metrics.Sample{{Name: "/sched/latencies:seconds"}}
metrics.Read(sample)
waits := sample[0].Value.Float64Histogram()
```

That tells you that there is a queue. For who is standing in it you need an
_execution trace_, a log that the runtime keeps of what each goroutine does and
when. The two kinds of trace share nothing but the word. The trouble with this
one used to be that you had to start it before the problem.

The _flight recorder_ (Go 1.25) solves that the way airplanes do. It records all
the time into a buffer in memory, and keeps the last few seconds. When something
has gone wrong, you write them out:

```go
recorder := trace.NewFlightRecorder(trace.FlightRecorderConfig{
	MinAge:   2 * time.Second,
	MaxBytes: 16 << 20,
})
if err := recorder.Start(); err != nil {
	return err
}
defer recorder.Stop()
```

```go
start := time.Now()
accept()
if took := time.Since(start); took > slow {
	// ...
	return save(recorder, path)
}
```

[`flight`](./code/lessons/telemetry/flight/main.go) does this with a request
that asks a few short questions, while something else in the program works out a
new route for each of the 60 couriers on duty. The numbers change a lot from run
to run:

```text
accept 50 took 204 ms
99% waited less than 58.7 ms for a processor
saved 35 KB to slow.trace
```

`go tool trace slow.trace` opens the recording in a browser. For a first look
you don't need one. The tool can also turn it into a profile, and `sched` is the
one that counts waiting:

```sh
$ go tool trace -pprof=sched slow.trace > sched.pprof
$ go tool pprof -top -cum sched.pprof
```

```text
Type: delay
Showing nodes accounting for 1377.90ms, 66.26% of 2079.55ms total
      flat  flat%   sum%        cum   cum%
         0     0%     0%     1378ms 66.26%  sync.(*WaitGroup).Go.func1
  195.52ms  9.40%  9.40%  1377.90ms 66.26%  crypto/sha256.Sum256
         0     0%  9.40%  1377.90ms 66.26%  main.estimateRoute
...
```

These milliseconds are time spent ready and waiting, added up over all
goroutines. Two thirds of it belong to `estimateRoute`. It is queueing behind
copies of itself, 60 of them on four processors, and our request stands in the
same queue. The cure is to work out four routes at a time
([chapter 10](./context-and-patterns.md)). How a processor picks its next
goroutine is a subject for [chapter 26](./inside-go.md).

The Go blog suggests a window of about twice the length of what you're hunting,
and expects a few megabytes of trace per second, or ten for a busy
service.[^flightblog] Tracing takes one or two percent of the processor in many
programs.[^exectrace] We think that's a fair price for a server. Two rules come
with it. Only one recorder can be active in a program, and `WriteTo` returns an
error if another call is still writing.[^flightdoc] So one place in the program
should own it, and it should save at most once a minute. The moment everything
is slow is a poor one to write a hundred files. Exercise 7 is that place.

## The door at the back

Profiles are the other thing you'll want from a running server.
[Chapter 27](./profiling-and-performance.md) shows how to read them. The
question here is who may ask. Go serves them over HTTP, and its documentation
recommends an import for its side effect:[^pprof]

```go
import _ "net/http/pprof"
```

The side effect is an `init` function that adds routes to
`http.DefaultServeMux`. So does `expvar`, a small package that publishes
counters as JSON. The first program in this book ended with
`http.ListenAndServe("localhost:8080", nil)`, and that `nil` means the default
mux. Put the two together, change `localhost` to a public address, and
`/debug/pprof/` is on the internet. Here is a program that registers nothing on
the default mux, and imports both packages:

```go
for _, path := range []string{"/debug/pprof/heap", "/debug/vars"} {
	r := httptest.NewRequest("GET", path, nil)
	_, pattern := http.DefaultServeMux.Handler(r)
	fmt.Println(pattern)
}
```

```text
GET /debug/pprof/
GET /debug/vars
```

The import can be anywhere, even in a dependency of a dependency.

What can a stranger do with it? Read the names of your functions, for a start,
and see what the program is busy with. Both packages also publish the command
line, with any password that somebody passed as a flag. And
`/debug/pprof/profile?seconds=30` makes the server do extra work for half a
minute, as often as they like.

So never serve the default mux. Dispatch has a mux of its own, which nobody else
can add to. Put the operators' pages on another one:

```go
// Admin returns the pages that show the inside of the program. Serve it on a
// listener that only operators can reach.
func Admin() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /debug/pprof/", pprof.Index) // heap, goroutine, ...
	mux.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("GET /debug/pprof/trace", pprof.Trace)
	mux.Handle("GET /debug/vars", expvar.Handler())
	return mux
}
```

Give it a second `http.Server` on `127.0.0.1:6060`, and reach it through an SSH
tunnel or whatever your platform offers. A path on the public server with a
password in front is one mistake in a proxy away from being public. A port that
nobody can route to stays closed when you make that mistake.

As for `expvar`, it's fine for a look at one program, and has no histograms and
no labels. We use it for nothing that OpenTelemetry already does.

## Alive and ready

Whatever runs your program will ask it how it is, and it asks two things that
sound the same. _Liveness_ is "should I restart you?" _Readiness_ is "should I
send you requests?" `dispatchd` answers them in
[`api.go`](./code/dispatch-flat/internal/dispatch/api.go):

```go
func (a *API) health(w http.ResponseWriter, _ *http.Request) error {
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *API) ready(w http.ResponseWriter, r *http.Request) error {
	if a.Stopping.Err() != nil || a.Store.Ping(r.Context()) != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return nil
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
```

`/healthz` checks nothing, on purpose. If the process can answer, it's alive.
Suppose it asked the database as well, as looks sensible. Postgres restarts and
is gone for half a minute. Every copy of `dispatchd` reports that it's sick, all
of them get restarted, and they come back together to a database that has just
got up. Kubernetes' documentation warns of failures that cascade like
this.[^k8s]

`/readyz` does ask, because a server that can't reach its database shouldn't get
customers. It also looks at `Stopping`, which sounds useful and isn't. By the
time that context ends, the port is closed and nobody can ask.
[Chapter 29](./building-shipping-running.md) deals with it. Be aware that all
your copies share one Postgres. When that is gone, all of them are unready at
once, and customers see the load balancer's error page and not yours. We accept
that for Dispatch, where nothing works without the database. If half your pages
would, leave the check out and return good errors.

These two are asked every few seconds, so they'll soon be your most popular
routes. `otelhttp.WithFilter` keeps them out of traces and metrics.

## What may wake Ines

After that Friday there were eleven ideas for alerts on the whiteboard. CPU over
80 percent. More than 100 goroutines. A transaction open for two seconds. All
eleven were true at some point during a perfectly good evening.

Google's book on running large systems makes the case for alerting on symptoms:
things that users notice, or are about to. A page should need a person, and
should be about something you can act on now.[^sre] High CPU is a cause that may
have no effect. "Couriers can't accept orders" is a symptom, whatever the reason
turns out to be. We got down to four:

| Wakes somebody                                     | Because                     |
| -------------------------------------------------- | --------------------------- |
| Over 2% of requests fail with a 5xx for 5 minutes  | People see errors           |
| Over 5% of accepts take longer than 1 s for 10 min | Food gets cold              |
| No offer was sent for 10 min, with orders waiting  | The worker is dead or stuck |
| No metrics arrive at all                           | We are blind                |

The numbers are ours, and a first guess. Start with your own, and change them
after each false alarm. The second row could be drawn straight from the
histogram, because 1 is one of its boundaries. Choose your limits from those, or
your boundaries from the limits.

The third row is the one teams forget. The worker has no users who complain, and
a program that has stopped produces no errors. The same goes for Monday's
payouts.

Everything else is a ticket for the morning, or a line on a dashboard. The disk
that will be full on Thursday is a ticket. If the pager goes off and the right
thing to do is to go back to sleep, delete the alert the next day.

And each alert says in its text what the reader should open first. At four in
the morning, "accept is slow, start with the exemplars" is worth more than any
graph.

## Cheat sheet

| Situation                        | Do this                                             |
| -------------------------------- | --------------------------------------------------- |
| Log on a server                  | `slog.New(slog.NewJSONHandler(os.Stderr, nil))`     |
| Log with a request's ID          | `logger.InfoContext(ctx, …)` and a handler          |
| Repeat fields on every line      | `logger.With("program", "dispatchd")`               |
| Change the level while running   | `slog.LevelVar`                                     |
| Hide a secret                    | `LogValue`, and never log whole structs             |
| Write to two places              | `slog.NewMultiHandler` (Go 1.26)                    |
| Silence logs in a test           | `slog.New(slog.DiscardHandler)` (Go 1.24)           |
| Measure a duration               | A histogram in seconds, with your own bounds        |
| Choose an attribute for a metric | Few values, all known beforehand                    |
| Connect two programs             | `otelhttp.WithPropagators`, on both sides           |
| Trace queries                    | `config.ConnConfig.Tracer`                          |
| Send to a local collector        | `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` |
| Keep people out                  | No label, path, IP address, or body                 |
| Name the program in traces       | `OTEL_SERVICE_NAME=dispatchd`                       |
| Send what is buffered            | `Shutdown` on every provider, last                  |
| Catch a slow moment afterwards   | `trace.NewFlightRecorder` (Go 1.25)                 |
| Serve pprof                      | Its own mux, on a port nobody can reach             |

## Self-check

1. A log line, a histogram, and a span all contain a duration. Which question
   can each of them answer that the other two can't?
2. Fifteen requests took under 5 ms, one took three seconds, and there was
   nothing in between. Why does that point to waiting and not to load?
3. Why did our own log lines show the route while the metrics didn't, although
   both came from the same request?
4. What would happen to the memory of `dispatchd`, and to your dashboard, if
   somebody added the request ID as an attribute to the duration metric?
5. All copies of a service share one database, and `/healthz` pings it. Describe
   the minute after the database restarts.
6. Zerolog is more than twice as fast as `slog` in one benchmark, and 22 percent
   faster in the next. What changed, and which one is your program?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Make the JSON handler write every duration in milliseconds, with
   the unit in the key: `"duration_ms":4.21`. Use `HandlerOptions.ReplaceAttr`.
2. **Easy.** Which of these may be an attribute of a metric, and where do the
   others go: the payment method, the courier's ID, the version of the program,
   the text of an error, the status code, the restaurant?
3. **Medium.** This handler passes its test, which calls `slog.New(…)` and logs
   a line. In production the request ID is missing from most lines. Find out
   why, write the test that fails, and repair it.

   ```go
   type withID struct{ slog.Handler }

   func (h withID) Handle(ctx context.Context, r slog.Record) error {
   	if id, ok := ctx.Value(requestIDKey{}).(string); ok {
   		r = r.Clone()
   		r.AddAttrs(slog.String("request_id", id))
   	}
   	return h.Handler.Handle(ctx, r)
   }
   ```

4. **Medium.** The package `testing/slogtest` checks whether a handler follows
   the rules. Let it check `WithRequestID`.
5. **Medium.** A profile says that `fmt.Sprint` is a tenth of the program, and
   `Debug` is off. Explain it, and repair it without removing the line.

   ```go
   logger.Debug("candidates", "couriers", fmt.Sprint(couriers))
   ```

6. **Medium.** Between the start of the request in the waterfall and its `BEGIN`
   there are 5 ms that no span explains. Guess what they are. Then extend
   `Queries` so that the trace says so. `pgxpool` has a tracer interface for it.
7. **Hard.** Write `Keeper`, which saves a recording when a request was slow, at
   most once a minute, however many requests call it at the same time. Test it
   without waiting for a minute ([chapter 22](./fuzzing-benchmarks-synctest.md)
   has the tool).
8. **Hard.** Management wants an alert that never misses a slow request and
   never wakes anybody for nothing. Write down two rules on the accept route,
   one for a sudden failure and one for a slow decline, with their windows. Say
   what each of them will miss.

## Sources

[^slog]:
    The Go Authors, [_Package slog_](https://pkg.go.dev/log/slog), Go 1.27
    documentation, 2026.

[^vet]:
    The Go Authors, [_vet command_](https://pkg.go.dev/cmd/vet), Go 1.27
    documentation, 2026.

[^zerolog]:
    Olivier Poitrey and contributors,
    [_zerolog README_](https://github.com/rs/zerolog/blob/v1.35.1/README.md),
    section "Integration with log/slog", v1.35.1, 2026.

[^zapslog]:
    Uber, [_Package zapslog_](https://pkg.go.dev/go.uber.org/zap/exp/zapslog),
    v0.3.0, 2024.

[^zap]:
    Uber, [_zap README_](https://github.com/uber-go/zap/blob/v1.28.0/README.md),
    section "Performance", and
    [_benchmarks/slog_test.go_](https://github.com/uber-go/zap/blob/v1.28.0/benchmarks/slog_test.go),
    v1.28.0, 2026.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "log/slog", 2026.

[^promclient]:
    Prometheus Authors,
    [_client_golang README_](https://github.com/prometheus/client_golang/blob/v1.25.0/README.md),
    v1.25.0, 2026.

[^otelpgx]:
    Exaring,
    [_otelpgx README_](https://github.com/exaring/otelpgx/blob/v0.14.0/README.md),
    v0.14.0, 2026.

[^otelhttp]:
    The OpenTelemetry Authors,
    [_Package otelhttp_](https://pkg.go.dev/go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp),
    v0.73.0, 2026.

[^gdpr]:
    European Union,
    [_Regulation (EU) 2016/679_](https://gdpr-info.eu/art-4-gdpr/), article
    4(1), and [recital 30](https://gdpr-info.eu/recitals/no-30/), 2016.

[^sensitive]:
    The OpenTelemetry Authors,
    [_Handling sensitive data_](https://opentelemetry.io/docs/security/handling-sensitive-data/),
    read on 30 December 2026.

[^sdkenv]:
    The OpenTelemetry Authors,
    [_General SDK Configuration_](https://opentelemetry.io/docs/languages/sdk-configuration/general/),
    read on 30 December 2026.

[^otlphttp]:
    The OpenTelemetry Authors,
    [_Package otlptracehttp_](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp),
    v1.48.0, 2026.

[^releases]:
    The OpenTelemetry Authors,
    [_OpenTelemetry Collector Releases_](https://github.com/open-telemetry/opentelemetry-collector-releases/releases/tag/v0.167.0),
    v0.167.0, 11 December 2026.

[^stdouttrace]:
    The OpenTelemetry Authors,
    [_Package stdouttrace_](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/stdout/stdouttrace),
    v1.48.0, 2026.

[^collector]:
    The OpenTelemetry Authors,
    [_Collector_](https://opentelemetry.io/docs/collector/), section "When to
    use a collector".

[^contrib]:
    The OpenTelemetry Authors,
    [_opentelemetry-go-contrib changelog_](https://github.com/open-telemetry/opentelemetry-go-contrib/blob/main/CHANGELOG.md),
    release 1.48.0/0.73.0, 5 December 2026.

[^cardinality]:
    The OpenTelemetry Authors,
    [_Package metric_](https://pkg.go.dev/go.opentelemetry.io/otel/sdk/metric),
    section "Cardinality Limits", v1.48.0, 2026.

[^prominst]:
    Prometheus Authors,
    [_Instrumentation_](https://prometheus.io/docs/practices/instrumentation/),
    section "Do not overuse labels".

[^semconvdb]:
    The OpenTelemetry Authors,
    [_Semantic conventions for PostgreSQL client operations_](https://opentelemetry.io/docs/specs/semconv/db/postgresql/),
    read on 30 December 2026.

[^pgactivity]:
    The PostgreSQL Global Development Group,
    [_The Cumulative Statistics System_](https://www.postgresql.org/docs/18/monitoring-stats.html),
    section "pg_stat_activity", and
    [_System Information Functions_](https://www.postgresql.org/docs/18/functions-info.html),
    PostgreSQL 18.

[^pgtimeout]:
    The PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    PostgreSQL 18.

[^w3c]:
    W3C, [_Trace Context_](https://www.w3.org/TR/trace-context/), section
    "Traceparent Header".

[^sampling]:
    The OpenTelemetry Authors,
    [_Sampling_](https://opentelemetry.io/docs/concepts/sampling/), sections on
    head and tail sampling.

[^versions]:
    The OpenTelemetry Authors,
    [_versions.yaml_ of opentelemetry-go](https://github.com/open-telemetry/opentelemetry-go/blob/v1.48.0/versions.yaml)
    and
    [_versions.yaml_ of opentelemetry-go-contrib](https://github.com/open-telemetry/opentelemetry-go-contrib/blob/v1.48.0/versions.yaml),
    December 2026.

[^otelchanges]:
    The OpenTelemetry Authors,
    [_opentelemetry-go changelog_](https://github.com/open-telemetry/opentelemetry-go/blob/v1.48.0/CHANGELOG.md),
    releases 1.40.0 to 1.48.0, 2026.

[^semconvhttp]:
    The OpenTelemetry Authors,
    [_Semantic conventions for HTTP spans_](https://opentelemetry.io/docs/specs/semconv/http/http-spans/)
    and the page on PostgreSQL cited above, read on 30 December 2026.

[^flightblog]:
    Carlos Amedee and Michael Knyszek,
    [_Flight Recorder in Go 1.25_](https://go.dev/blog/flight-recorder), The Go
    Blog, 2025.

[^exectrace]:
    Michael Knyszek,
    [_More powerful Go execution traces_](https://go.dev/blog/execution-traces-2024),
    The Go Blog, 2024.

[^flightdoc]:
    The Go Authors,
    [_Package trace_](https://pkg.go.dev/runtime/trace#FlightRecorder), Go 1.27
    documentation, 2026.

[^pprof]:
    The Go Authors, [_Package pprof_](https://pkg.go.dev/net/http/pprof), and
    [_Package expvar_](https://pkg.go.dev/expvar), Go 1.27 documentation, 2026.

[^k8s]:
    The Kubernetes Authors,
    [_Liveness, Readiness, and Startup Probes_](https://kubernetes.io/docs/concepts/workloads/pods/probes/),
    read on 30 December 2026.

[^sre]:
    Rob Ewaschuk,
    [_Monitoring Distributed Systems_](https://sre.google/sre-book/monitoring-distributed-systems/),
    in _Site Reliability Engineering_, O'Reilly, 2016.

## Further reading

- Jonathan Amsterdam,
  [_Structured Logging with slog_](https://go.dev/blog/slog), The Go Blog, 2023.
  Why the package looks the way it does, by one of its authors.
- The Go Authors,
  [_A Guide to Writing slog Handlers_](https://go.dev/s/slog-handler-guide).
  Read it before you write a handler that does more than add a field.
- The flight recorder article cited above, for a complete hunt in the browser
  view that we skipped.
- The chapter by Ewaschuk, cited above. It's the shortest good argument for
  deleting an alert.
