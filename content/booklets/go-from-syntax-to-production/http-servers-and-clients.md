---
title: HTTP servers and clients
summary:
  What net/http does for you, what it leaves open for ever, and how to serve,
  stream, shut down, and call other people's servers without hanging.
type: open
status: reviewed
tags: [go, http, server-sent-events, websockets]
last-verified: 2026-12-30
chapter: 17
terms:
  ReadHeaderTimeout: "#one-request-five-clocks"
  WriteTimeout: "#one-request-five-clocks"
  handler: "#a-server-is-one-method"
  ServeMux: "#a-server-is-one-method"
  middleware: "#what-goes-around-a-handler"
  http.ResponseController: "#the-wrapper-that-swallowed-flush"
  graceful shutdown: "#hanging-up-politely"
  server-sent events: "#where-is-my-food"
  Last-Event-ID: "#a-stream-you-can-lose"
  WebSocket: "#when-the-phone-talks-back"
  http.Transport: "#the-pool-you-already-have"
  connection pool: "#the-pool-you-already-have"
  idempotent: "#wim-loses-an-order-he-won"
  HTTP/2: "#http2-comes-with-the-certificate"
---

# HTTP servers and clients

## TL;DR

- A Go server without timeouts waits for slow clients until it runs out of
  files. Set the four timeouts of `http.Server`. Give the work itself a deadline
  that is shorter than `WriteTimeout`.
- Let handlers return an error, and decide in one place what status and what
  text the client gets.
- For live updates from server to browser, use server-sent events. Give every
  event an id, and the browser asks for what it missed. Take WebSockets when
  both sides talk a lot.
- Never call another service with `http.Get`. Make one client with a timeout,
  keep it, close every body, and check the status yourself.
- Repeat a request only if doing it twice does no harm. A lost answer looks the
  same as a lost request.

## Ten thousand silent phones

There's a bicycle tunnel under the river, and it has no reception. On a Thursday
evening in November one of our couriers, Wim Dekker, rode into it while his
phone was reporting his position. The phone had sent the first line of the
request, and the rest stayed under the water with Wim.

Our server didn't mind. Nobody had told it that the phone was gone, so it kept
the connection and waited for the second line. The kernel was less patient. Go
has it ask a silent connection every fifteen seconds whether anybody is there,
and it gives up after nine questions.[^keepalive] When Wim came up on the other
side, three minutes later, the old connection was gone. One phone in a tunnel
does no harm.

Two weeks later the courier app got a new version, and its phones did answer the
kernel. To save time, it opened a connection before the GPS had an answer, and
finished the request when it had something to say. Often it didn't, and three
seconds later it opened another. We had sixty couriers on duty. That makes
twenty connections a second, and ten thousand in a little over eight minutes.

At 18:50 Tomasz, who sends the couriers out, said that the board had frozen. The
server was using next to no processor time. Its log had one line, over and over:

```text
http: Accept error: accept tcp 127.0.0.1:8080: accept: too many open files;
retrying in 1s
```

An open connection is an open file, a process may only have so many, and ours
all belonged to phones with nothing to say. New customers could connect to the
machine, and nobody came to the door.

You can do this at home. [`live`](./code/lessons/web/live/main.go) is a small
server that comes back later, and [`hold`](./code/lessons/web/hold/main.go) is a
crowd of phones. Each sends the first line of a request and falls silent.

```sh
$ go run ./web/live -timeouts=false   # in one terminal
$ go run ./web/hold -n 10000          # in another
opened 10000 connections in 1.3s
  3s  10000 still open
  5s  10000 still open
  7s  10000 still open
  9s  10000 still open
 11s  10000 still open
```

On our machine the server grew from 9 MB to 156 MB. (That is an Apple M4 Pro
with Go 1.27.5 on four cores, as for all measurements here.) The server starts a
goroutine for every connection.[^server] Each of them sits in a read and costs
about 15 KB with its buffers. It's cheap, which is why it takes so long until
anybody notices.

Now start `live` without the flag, so that it has the timeouts we're about to
set. (On a Mac, wait half a minute first. The closed connections keep their port
numbers for a while, and there are only 16,384 to call from.)

```text
opened 10000 connections in 1.3s
  3s  10000 still open
  5s   8245 still open
  7s      0 still open
  9s      0 still open
 11s      0 still open
```

Five seconds after each phone went quiet, the server hung up on it.

The server from [chapter 0](./premise-and-setup.md) has none of this.
`http.ListenAndServe` makes a server with every timeout at zero, and zero means
wait for ever. It's fine for a first program, and for nothing that has a public
address.

## One request, five clocks

This is how `dispatchd` starts its server, from
[`main.go`](./code/dispatch-flat/cmd/dispatchd/main.go):

```go
server := &http.Server{
	Handler: otelhttp.NewHandler(api.Handler(), "dispatchd",
		otelhttp.WithTracerProvider(tel.Tracer),
		otelhttp.WithMeterProvider(tel.Meter)),
	ReadHeaderTimeout: 5 * time.Second,
	ReadTimeout:       10 * time.Second,
	WriteTimeout:      15 * time.Second,
	IdleTimeout:       time.Minute,
	ErrorLog:          slog.NewLogLogger(tel.Logger.Handler(), slog.LevelError),
}
```

(`otelhttp` measures and traces, and [chapter 20](./logs-metrics-traces.md)
explains it.) Four of these fields are clocks, and a fifth clock runs inside our
own code. Most of the confusion about them comes from not knowing when each one
starts, so here they are on one request:

```text When each server timeout starts and ends during one HTTP/1.1 request
                      first     headers     body     response     next
                      byte       read       read       sent     request
                        │          │          │          │          │
 the client sends       ├ headers ─┼── body ──┤          │          │
 the handler runs       │          ├─────────────────────┤          │
                        │          │          │          │          │
 ReadHeaderTimeout  5 s ├──────────┤          │          │          │
 ReadTimeout       10 s ├─────────────────────┤          │          │
 WriteTimeout      15 s │          ├─────────────────────┤          │
 RequestTimeout     5 s │          ├───────────────────┤ │          │
 IdleTimeout       60 s │          │          │          ├──────────┤
```

_Figure: `WriteTimeout` starts when the headers have been read, so a slow upload
and a slow handler use it up before the answer is sent._

`ReadHeaderTimeout` is the one that saves you from silent phones. On a new
connection it starts at once, so a client that connects and says nothing is
covered too. `ReadTimeout` covers the body as well.[^server-src] `IdleTimeout`
is for the time between requests. If you leave it at zero, the server uses
`ReadTimeout` for it, and with both at zero there's no limit.[^server]

### The clock that nobody hears

The name `WriteTimeout` promises more than it does. Over HTTP/1.1, let a report
take twenty seconds, on a server that allows fifteen:

```go
func(w http.ResponseWriter, r *http.Request) {
	time.Sleep(20 * time.Second)
	_, written = fmt.Fprint(w, "your report")
	canceled = r.Context().Err() != nil
}
```

The client waits for all of the twenty seconds and then gets this:

```text
Get "http://dispatch/report": EOF
```

The handler, meanwhile, had a lovely time. `written` is nil, because the report
went into a buffer and nobody has tried to send the buffer yet. `canceled` is
false. A log written at this point says 200.

On HTTP/2 the same field is a timer for one request. When it runs out, the
server resets the stream, whatever the handler is doing:[^h2-src]

|                       | HTTP/1.1          | HTTP/2                       |
| --------------------- | ----------------- | ---------------------------- |
| The client gets       | `EOF`, after 20 s | `INTERNAL_ERROR`, after 15 s |
| The handler's context | Goes on           | Ends after 15 s              |
| The handler's write   | Reports no error  | Reports no error             |

Neither of them sends the client an answer. The first you hear of it is a
customer saying that the page is blank.

So `WriteTimeout` is a safety net under something better, a deadline for the
work:

```go
// withTimeout bounds the work done for one request.
func withTimeout(limit time.Duration, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), limit)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
```

Every query that a customer waits for takes this context, as
[chapter 10](./context-and-patterns.md) asked. After five seconds the query
fails with `context.DeadlineExceeded`, the handler returns the error, and there
are ten seconds left to tell the client about it. We send a 504. Whatever
numbers you choose, keep that order: the work gives up first, and the connection
later. The context stops a query, but it doesn't stop a slow body. That is still
the job of `ReadTimeout`.

The clocks overlap, and a slow body shows how. Let one take eight seconds to
arrive, which `ReadTimeout` allows. The handler's five seconds began with the
headers, so they are over before the first query, and that query fails. Seven of
the fifteen seconds are left to send the 504.

### One route needs longer

Couriers take a photo when they leave food at a door. Uploading it from a
stairwell can take a minute, and `ReadTimeout` allows ten seconds. You could
raise the limit for everybody, or you could let one handler move its own
deadlines, with an `http.ResponseController` (Go 1.20):

```go
// uploads gives one route more time than the server's ReadTimeout allows.
func uploads(
	limit int64, patience time.Duration, save func(io.Reader) error,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		out := http.NewResponseController(w)
		until := time.Now().Add(patience)
		err := errors.Join(
			out.SetReadDeadline(until),
			out.SetWriteDeadline(until.Add(15*time.Second)), // time to say it failed
		)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		if err := save(http.MaxBytesReader(w, r.Body, limit)); err != nil {
			http.Error(w, "the photo did not arrive", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
```

It has to move both deadlines, and `errors.Join` (Go 1.20) reports either
failure. The write clock has been running since the headers came in, and a
minute of upload would leave nothing for the answer. The write deadline is the
later one, because a photo that is too slow should get its 400. Our first
version had the same time for both, and the client got a closed connection.

Do it first thing. The documentation says that you can't extend a deadline once
it has passed.[^controller] HTTP/1.1 happens to allow it, and HTTP/2
doesn't.[^h2-src]

## A server is one method

Everything above is about connections. What you write most days is a _handler_,
which is anything with this method:

```go
type Handler interface {
	ServeHTTP(ResponseWriter, *Request)
}
```

`http.HandlerFunc` turns a function with those two parameters into one. The
request comes in as a struct. The response is something you write to, in a fixed
order. You set the headers, then you send the status, then you write the body.
If you begin with the body, the status is 200. The server in
[chapter 0](./premise-and-setup.md) relied on that.

A `ServeMux` is a handler that looks at the request and picks another handler.
Since Go 1.22 its patterns know methods and wildcards.[^go122] Here are four:

```go
mux := http.NewServeMux()
mux.Handle("GET /orders/{id}", say("order", "id"))
mux.Handle("GET /orders/late", say("late orders"))
mux.Handle("GET /photos/{path...}", say("photo", "path"))
mux.Handle("GET /{$}", say("home"))
```

`say` answers with a name and the values that `r.PathValue` finds. Five
requests, and what comes back:

| Request                        | Answer                              |
| ------------------------------ | ----------------------------------- |
| `GET /orders/1048211`          | `200 order id="1048211"`            |
| `GET /orders/late`             | `200 late orders`                   |
| `GET /photos/2027/01/door.jpg` | `200 photo path="2027/01/door.jpg"` |
| `GET /nowhere`                 | `404 404 page not found`            |
| `DELETE /orders/1048211`       | `405 Method Not Allowed`            |

`/orders/late` matches two patterns. The more specific one wins, whichever was
registered first. If you come from Express, where the order of the lines
decides, you can stop sorting them. A pattern for `GET` also answers `HEAD`, and
one that ends in a slash matches everything below it. `{$}` pins the pattern to
the end of the path, so that home doesn't become the page for every typo.[^mux]

What if neither pattern is more specific? Then the program doesn't start. We
registered `GET /orders/{id}/tip` and `GET /orders/late/{zone}`, and the mux
panicked, with an explanation:

```text
GET /orders/late/{zone} and GET /orders/{id}/tip both match some paths, like
"/orders/late/tip".
But neither is more specific than the other.
GET /orders/late/{zone} matches "/orders/late/zone", but GET /orders/{id}/tip
doesn't.
GET /orders/{id}/tip matches "/orders/id/tip", but GET /orders/late/{zone}
doesn't.
```

Always make your own mux. `http.HandleFunc`, as in chapter 0, registers on a
global one that every package in your program can write to. `net/http/pprof`
does exactly that when you import it, and its pages show the insides of your
process.[^pprof] They're useful, and they don't belong on a public address.

## Handlers that can fail

Spot the bug before you read the output:

```go
status, ok := orders[r.URL.Query().Get("id")]
if !ok {
	http.Error(w, "no such order", http.StatusNotFound)
}
fmt.Fprintf(w, "your order is %s", status)
```

```text
404 no such order
your order is
```

`http.Error` writes an answer and does not end the function. The missing
`return` compiles, the status is right, and a test that only looks at the status
passes. We had three of these in the first month, by two different people.

The cause is that a handler has no result. [Chapter 4](./errors.md) taught us to
return errors, and `ServeHTTP` returns nothing. So every handler has to find the
problem and also explain it to the client. We gave ours a different shape:

```go
type handler func(w http.ResponseWriter, r *http.Request) error
```

This is what accepting an offer looks like in
[`api.go`](./code/dispatch-flat/internal/dispatch/api.go):

```go
func (a *API) accept(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decode[courierRequest](w, r)
	if err != nil {
		return err
	}
	order, err := a.Store.Accept(r.Context(), id, req.CourierID)
	if err != nil {
		return err
	}
	return a.respondOrder(w, http.StatusOK, order)
}
```

There is no status code in it except the good one. It never writes an error
answer, so there's none to forget a `return` after. One function turns the error
into an answer, for all routes:

```go
// handle turns an error from h into a response, and logs the ones that are
// our fault.
func (a *API) handle(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := h(w, r)
		if err == nil {
			return
		}
		status, message := statusOf(err), err.Error()
		// A 504 is our fault too, and only the log will say what was slow.
		if status >= http.StatusInternalServerError {
			a.Logger.ErrorContext(r.Context(), "request failed",
				"request_id", requestIDFrom(r.Context()), "error", err)
		}
		switch status {
		case http.StatusInternalServerError:
			message = "internal error"
		case http.StatusGatewayTimeout:
			message = "this took too long"
		}
		// A stream that already started cannot change its status.
		if w.Header().Get("Content-Type") == "text/event-stream" {
			return
		}
		if err := respond(
			w, status, map[string]string{"error": message},
		); err != nil {
			a.Logger.DebugContext(r.Context(), "write error response", "error", err)
		}
	})
}
```

The status decides how much the client learns. A 409 comes with the error's own
text, "accept offer 2: order was taken", because we wrote that sentence for
couriers. Anything that `statusOf` doesn't know is a 500. Then the client gets
two words, and the log gets the rest. A timeout is a 504 and works the same way.
Chapter 4 has the reasons.

A bad body still shows the client the names of our Go types, and
[chapter 25](./security.md) replaces that text with our own words.

The comment about the stream points at a limit that no design removes. Once the
first byte of the body is out, the status is out too. A handler that sends half
a list and then fails can't take back its 200. So do everything that may fail
before you write anything. Our `respond` encodes the whole answer in memory
first, and only then sends the status.

When you can't do that, stop hard with `panic(http.ErrAbortHandler)`. It cuts
the connection, or on HTTP/2 the stream, without a stack trace in the
log.[^handler] The client then sees that the response is broken.

### How much are you willing to read?

`r.Body` is a stream from a stranger, and it has no end until the stranger says
so. `io.ReadAll(r.Body)` is an offer to put all of it in memory.
[Chapter 15](./files-and-streams.md) has a tool that looks right,
`io.LimitReader`. Give it and `http.MaxBytesReader` the same list of couriers,
and a limit of ten bytes:

```go
const onDuty = "Aya, Joost, Wim"
names, err := io.ReadAll(io.LimitReader(strings.NewReader(onDuty), 10))
fmt.Printf("%s, %v\n", names, err)

r := httptest.NewRequest("POST", "/shifts", strings.NewReader(onDuty))
names, err = io.ReadAll(http.MaxBytesReader(httptest.NewRecorder(), r.Body, 10))
fmt.Printf("%s, %v\n", names, err)
```

```text
Aya, Joost, <nil>
Aya, Joost, http: request body too large
```

The first line is a success. Two couriers are on duty, no error, and Wim stays
at home. A limit on input has to fail when it is reached, and `MaxBytesReader`
does. It also tells the server to close the connection, so the stranger can't go
on sending. That works only if it gets the server's own
`ResponseWriter`.[^maxbytes] In Dispatch a middleware wraps that writer. So over
HTTP/1.1 the server reads up to 256 KB more, and hangs up if that wasn't the
end.[^server-src] `MaxBytesReader` sits in the only function that reads a body:

```go
// decode reads a JSON request body and refuses fields it does not know.
func decode[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	var v T
	body := http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.UnmarshalRead(
		body, &v, json.RejectUnknownMembers(true),
	); err != nil {
		return v, fmt.Errorf("%w: body: %w", ErrInvalid, err)
	}
	return v, nil
}
```

`maxBody` is 64 KB, and our largest real request is under one. The error keeps
its type through both `%w`, so `statusOf` finds the `*http.MaxBytesError` (Go
1.19) and sends a 413. Headers have limits of their own that are set for you: 1
MB in all, and since Go 1.27 at most 500 values.[^server-src] [^go127]

> [!NOTE]
> Go 1.28: a server is expected to get limits for parsed query parameters and
> forms. The fields are `QueryLimits`, `PostFormLimits`, and
> `MultipartFormLimits`.[^go128] They count for every request, whichever handler
> reads it.

## What goes around a handler

Every request needs an id, a line in the log, and somebody to catch a panic.
None of that belongs in `accept`. A _middleware_ is a function that takes a
handler and returns another one around it, and `withTimeout` above was the
first. They nest, so the last line of `Handler` in `api.go` reads from the
outside in:

```go
return requestID(logRequests(a.Logger, recoverPanics(a.Logger, hidePath(mux))))
```

The order is a decision. `recoverPanics` is inside `logRequests`, so that a
panic is a 500 by the time it is logged. `requestID` is outside of both, because
they both want to print the id. We write the nesting out, and there's no list of
middleware to run through a loop. With four you can see what wraps what.
(`hidePath` keeps secrets out of our traces, and it belongs to
[chapter 20](./logs-metrics-traces.md).)

`net/http` already recovers panics by itself, logs a stack, and drops the
connection or the HTTP/2 stream.[^handler] Ours exists to answer with a proper
500 and to put the request id next to the stack. It passes
`http.ErrAbortHandler` on, since that one is meant to reach the server.

### The wrapper that swallowed Flush

To log the status, a middleware must see it, and `ResponseWriter` has no way to
ask. So `logRequests` hands the next handler a writer of its own:

```go
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

// Unwrap lets [http.ResponseController] reach the real writer.
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
```

```go
recorder := &statusWriter{ResponseWriter: w, status: http.StatusOK}
next.ServeHTTP(recorder, r)
```

Two details here are easy to leave out, and neither shows up in a small test.
Here is a handler that writes, never calls `WriteHeader`, and then flushes,
which means "send now what you have". We run it in a wrapper with neither
detail, and in one with both:

```go
handler := func(w http.ResponseWriter) error {
	fmt.Fprint(w, "on its way")
	return http.NewResponseController(w).Flush()
}

bad := &blind{ResponseWriter: httptest.NewRecorder()}
fmt.Println(handler(bad), bad.status)

good := &seeing{blind{
	ResponseWriter: httptest.NewRecorder(), status: http.StatusOK,
}}
fmt.Println(handler(good), good.status)
```

```text
feature not supported 0
<nil> 200
```

The 0 comes from the handler that said nothing about its status. The server
sends a 200 for it, on the inner writer, where the wrapper can't see it. So the
wrapper has to start from 200. If it doesn't, your dashboard shows a status that
HTTP doesn't have.

"Feature not supported" is the problem from
[chapter 3](./structs-methods-interfaces.md). Wrapping a writer hides every
method that `http.ResponseWriter` doesn't list, `Flush` among them. A
`ResponseController` looks for the method on the writer, then calls `Unwrap` and
looks again, until it finds it.[^controller-src] Any wrapper you write needs
that one line, and any you import should have it. Without it, live tracking
stops as soon as somebody adds a logger.

## The other website

Suppose that Nadia, who runs finance, had a page for payouts, with a login and a
cookie. In another tab she opens free-pizza.example, which contains a form that
posts to _our_ address and submits itself. Her browser sends the request. If the
cookie allows it, the browser sends that along too, and the server sees Nadia
paying out a week. This is _cross-site request forgery_.

It used to take a secret token in every form. Browsers now say where a request
comes from, in a header called `Sec-Fetch-Site`, and
`http.CrossOriginProtection` (Go 1.25) reads it:

```go
h := http.NewCrossOriginProtection().Handler(mux)
```

We send `POST /payouts/2027-01-04` three times. The header says that it's from
our own page, then that it's from another site, and then there is no header:

```text
"same-origin" 200 paid week="2027-01-04"
"cross-site"  403 cross-origin request detected from Sec-Fetch-Site header
""            200 paid week="2027-01-04"
```

The third line looks like a hole. It's `dispatchctl`, or `curl`, or any program
that isn't a browser. Those don't carry somebody else's cookies around, so there
is nothing to forge. `CrossOriginProtection` falls back to comparing `Origin`
with `Host` for older browsers. It lets `GET`, `HEAD`, and `OPTIONS` through
always, so a `GET` must not change anything.[^cop]

Dispatch has no cookies yet, so it doesn't use this. The day it gets a login
page is the day this line goes in, and [chapter 25](./security.md) has the rest
of that day.

## Hanging up politely

Marit heads courier operations, and she pays couriers on Monday. One Monday in
December her command died with `EOF`, which isn't much of an explanation. We had
deployed at that minute. Had the week been paid? It had, but it took her ten
minutes to find out. She also let us know for how many years her Python script
had run without a deploy.

[`quit`](./code/lessons/web/quit/main.go) is a server that needs three seconds
for one answer. We ask it something, press Ctrl+C one second later, and look at
`curl`:

```sh
$ go run ./web/quit -early
$ curl localhost:8080
curl: (52) Empty reply from server

$ go run ./web/quit
$ curl localhost:8080
week paid
```

Both versions call `server.Shutdown`, which is the right call. It stops
accepting connections, closes the idle ones, and waits for the others to finish
their request.[^shutdown] The first version did it like this:

```go
go func() {
	<-ctx.Done()
	server.Shutdown(context.Background())
}()
return server.ListenAndServe()
```

`ListenAndServe` returns when `Shutdown` _starts_. Then `main` returns, and the
process ends with the answer half made. You'll find this version in a good many
tutorials. What you have to wait for is `Shutdown`, so it belongs in the
function that `main` is waiting for, and serving belongs in the goroutine:

```go
// serve runs server until ctx ends, then lets requests in flight finish.
func serve(
	ctx context.Context, server *http.Server, addr string, logger *slog.Logger,
) error {
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	logger.InfoContext(ctx, "listening", "addr", listener.Addr().String())
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	select {
	case err := <-failed:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}
	logger.InfoContext(ctx, "shutting down")
	ctx, cancel := context.WithTimeout(
		context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}
```

`ctx` ends when the process gets SIGTERM. The new one for `Shutdown` is made
with `context.WithoutCancel` (Go 1.21), and this is the line to check in your
own code. Pass the old context on, and it has already ended, so `Shutdown` gives
up before it has waited for anybody.

It waits for every open request, and that includes one that never ends. A
customer who follows a courier has a request open for half an hour. So we tell
those handlers to go home:

```go
stopping, stopStreams := context.WithCancel(context.Background())
defer stopStreams()
// ...
server.RegisterOnShutdown(stopStreams)
```

A [test](./code/lessons/web/server_test.go) has one open stream and ten seconds
of patience. With this line `Shutdown` returns at once. Without it, it returns
after ten seconds, with `context deadline exceeded`.

`/readyz` looks at the same context, and says 503 once `stopStreams` has run. By
then the listener is closed, so a load balancer that asks on a new connection
gets no answer at all. How to tell it earlier is a matter for
[chapter 29](./building-shipping-running.md).

## Where is my food?

The map was the reason for the Node process that nobody dared to restart. The
browser needs a new position every few seconds, for as long as the ride takes,
and it's the server that has the news.

HTTP can do this with a plain response that doesn't end. The browser's side is
called `EventSource`, and the format is called _server-sent events_. It's a few
lines of text for each event, with an empty line after them.[^sse] So a handler
can write one position a second in a loop, and here is ours:

```go
func (r ride) naive(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	var last int64
	for {
		for _, p := range r.after(last).Positions {
			data, _ := json.Marshal(p)
			fmt.Fprintf(w, "data: %s\n\n", data)
			w.(http.Flusher).Flush()
			last = p.ID
		}
		time.Sleep(time.Second)
	}
}
```

The line with `Flush` was missing at first, and the page stayed empty. The
server collects what you write in a buffer, which is right for a page and wrong
for news. With one short event a second, the buffer is full after almost two
minutes. By then `WriteTimeout` has passed, and the browser gets nothing.

With `Flush` it worked, for everyone who looked at it for ten seconds. Then
Leyla, who runs product, ordered lunch with it. "Your courier," she wrote,
"keeps going back to the restaurant."

He did, every twenty seconds or so, and then he raced through the whole ride to
where he had been. After fifteen seconds `WriteTimeout` cut the connection. The
browser is built for that, so it waited about three seconds and connected again.
The new request started with `last` at zero, and the ride began from the
beginning.

On the server the old loop ran on, telling a closed connection about the
courier's position. It would never stop, because it ignores every error it gets.
A server without timeouts, like the one on your laptop, hides half of this.

### A stream you can lose

People lose the connection. They go down to the cellar for a bottle of wine, and
Wim has his tunnel. The format has an answer in it. An event may have an `id`.
The browser remembers the last one, and sends it in a header called
`Last-Event-ID` when it reconnects:[^sse]

```mermaid
sequenceDiagram
  accTitle: Resuming a stream of events after a lost connection
  accDescr: The browser receives events 61 and 62, loses the connection, reconnects with Last-Event-ID 62, and receives event 63, which happened in between, and then event 64.
  participant B as Browser
  participant D as dispatchd
  B->>D: GET /track/K7QX.../events
  D-->>B: id 61, id 62
  Note over B,D: connection lost
  Note over D: courier moves, position 63
  B->>D: GET ... Last-Event-ID: 62
  D-->>B: id 63, then id 64
```

_Figure: The browser says where it stopped, so the server needs no memory of who
was watching._

For ids we use the primary key of the position in the database. It grows, and
"everything after 62" is a cheap question. That is all of the bookkeeping. A
customer can reconnect to another server, after a deploy, and get the right
answer there, since nothing about them is kept in a process.

This is the whole stream, from
[`sse.go`](./code/dispatch-flat/internal/dispatch/sse.go):

```go
func stream(
	ctx context.Context, w http.ResponseWriter,
	poll, heartbeat time.Duration, after int64,
	fetch func(ctx context.Context, after int64) (trackUpdate, error),
) error {
	out := http.NewResponseController(w)
	send := func(format string, args ...any) error {
		if err := out.SetWriteDeadline(time.Now().Add(writeTimeout)); err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, format, args...); err != nil {
			return err
		}
		if err := out.Flush(); err != nil {
			return err
		}
		// HTTP/2 resets the stream when a deadline passes, write or no write.
		return out.SetWriteDeadline(time.Time{})
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	if err := send("retry: 2000\n\n"); err != nil {
		return err
	}
	lastWrite := time.Now()
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	for {
		update, err := fetch(ctx, after)
		if err != nil {
			return err
		}
		for _, p := range update.Positions {
			data, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if err := send(
				"id: %d\nevent: position\ndata: %s\n\n", p.ID, data,
			); err != nil {
				return err
			}
			after, lastWrite = p.ID, time.Now()
		}
		if update.Delivered {
			return send("event: delivered\ndata: {}\n\n")
		}
		if time.Since(lastWrite) >= heartbeat {
			if err := send(": ping\n\n"); err != nil {
				return err
			}
			lastWrite = time.Now()
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}
```

Start with `send`. Each event gets ten seconds to get into the kernel's send
buffer, whatever the server's `WriteTimeout` says. So a stream can last an hour.
Then the deadline is taken away again. We left that out at first, and every test
passed until one ran over HTTP/2 and was quiet for fifteen seconds:

```text
stream error: stream ID 1; INTERNAL_ERROR; received from peer
```

On HTTP/1.1 a deadline that passes while nobody writes does no harm. The HTTP/2
server sets a timer, and when it fires, the stream is reset.[^h2-src] A red
light on the courier's way would have been enough.

Next comes the _heartbeat_. A line that starts with a colon is a comment, and
the browser ignores it. It is there for the proxies in between, because some
close a connection on which nothing has moved for a while. For nginx the default
is a minute.[^nginx] The specification suggests a comment every fifteen seconds
or so.[^sse]

The heartbeat has a second use. Writing is how a server finds out that somebody
has gone without saying goodbye, though not at once.

### Who is still there?

It's tempting to think that the ten seconds in `send` catch a phone in a tunnel.
They don't. A write is done when the kernel has taken the bytes, and it takes
them for anybody. [`deaf`](./code/lessons/web/deaf/main.go) is a client that
asks for events and never reads one:

```text
8309 events, 493 KB
write tcp 127.0.0.1:55566->127.0.0.1:55567: i/o timeout
```

At one event a second, that is more than two hours. The deadline finds a client
whose buffers are full, and nobody else.

A phone that vanished is a matter for TCP. The kernel sends our bytes again and
again, and waits for somebody to confirm them. On Linux it gives up after about
a quarter of an hour, by default.[^tcp-retries]

For a map that's fine, because a stream without a reader costs us two small
queries a second. If you need to know sooner, the other side has to answer. An
event stream has no way to do that, so the page would send a small `POST` now
and then. WebSockets have it built in.

Finally there's `ctx`. The handler builds it from two parents, the request and
the server, with `context.AfterFunc` (Go 1.21):

```go
ctx, cancel := context.WithCancel(r.Context())
defer cancel()
defer context.AfterFunc(a.Stopping, cancel)()
```

It ends when the customer closes the page, or when `stopStreams` runs in a
deploy. After a deploy the browser reconnects within a few seconds, because
`retry: 2000` told it to wait two, and it sends its last id.

Try it. `live` runs the same `stream` with a made-up ride:

```sh
$ go run ./web/live -steps 12
$ curl -N -H 'Last-Event-ID: 3' localhost:8080/events
retry: 2000

id: 4
event: position
data: {"lat":52.0923,"lng":5.1222}
...
event: delivered
data: {}
```

Or open `http://localhost:8080`, watch the list grow, and stop and start the
server under it.

### What the browser does and doesn't do

```js
const source = new EventSource(url);
source.addEventListener("position", (event) => {
  const { lat, lng } = JSON.parse(event.data);
  // ...
});
source.addEventListener("delivered", () => {
  source.close(); // or the browser would ask again, for ever
  say("delivered, enjoy your meal");
});
source.onerror = () => {
  if (source.readyState !== EventSource.CLOSED) {
    say("connection lost, the browser is trying again");
    return;
  }
  say("the server said no, trying again in five seconds");
  setTimeout(/* start over */, 5000);
};
```

To an `EventSource`, a stream that ends is a stream that broke. If the server
says "delivered" and returns, the browser comes back two seconds later to ask
how the ride is going. Our server would answer "delivered" again, politely,
until the customer goes to bed. So the page has to close it.

The opposite case is less well known. The browser reconnects after a network
error, and it gives up for good on any status other than 200.[^sse] In a deploy,
while your process is down, a proxy may well answer 502 in its place. One such
answer, and every open map stops for the evening. That is what the branch with
`CLOSED` is for. A new `EventSource` starts without an id, so ours gets the
whole ride once more, and the page has to empty its list first.

An `EventSource` can't send headers of your choosing, which is why our secret is
in the path. And over HTTP/1.1 a browser opens only six connections to one site,
for all tabs together, so a customer with seven maps has six. With HTTP/2 the
browser and the server agree on a number. The standard recommends at least a
hundred, and MDN gives 100 as the usual default.[^mdn-es][^rfc-h2]

If nothing arrives at all until the ride is over, look at the proxy. nginx
collects responses by default. A response header, `X-Accel-Buffering: no`, turns
that off for one response.[^nginx] Middleware that compresses responses can do
the same to you.

### What a viewer costs

We opened 5,000 streams to [one server](./code/lessons/web/viewers/main.go) and
let nothing happen:

```text
5000 viewers: 2.0 goroutines and 25.6 KB each
```

One goroutine runs the handler, the other watches the connection. That's 125 MB
for five thousand people who are hungry, and we'd be delighted to have them.

The database is the narrower door. `fetch` asks it for the order and for new
positions, so each viewer costs two queries a second, and most of them find
nothing. At three hundred viewers that is a price for simple code, and we pay
it. At thirty thousand it would be a mistake. Then you want one loop for each
order that is being watched, and viewers who read what the loop has found.
Exercise 8 builds the part they share, in thirty lines.

## When the phone talks back

Kofi came to Go from TypeScript, and he asked the obvious question. Why not
WebSockets? The Node process used them, and so does every tutorial with a map in
it.

A _WebSocket_ starts as an HTTP request and then stops being one. The client
asks for an upgrade, the server answers 101, and from there on both sides send
messages over the raw connection whenever they like.[^ws-rfc] You lose what HTTP
gave you. A browser's `WebSocket` doesn't reconnect, it knows no last id, and
`Shutdown` neither closes it nor waits for it.[^shutdown] All of that you write
yourself, on both ends.

It's worth it when both sides have a lot to say. The courier app is our example.
It sends a position every three seconds and must hear about an offer at once.
Today it does that with a `POST` for each position and a poll for offers, and
sixty couriers don't justify more.

The next step would be an event stream for offers, beside the `POST`. A
WebSocket pays when even the `POST`s are too many. For a map that only listens,
use server-sent events.

The standard library has no WebSockets, and two libraries matter.
gorilla/websocket is the older one, and most of the examples you'll find use it.
Its last release is from June 2024. Nothing about it is broken, so leave it
where it works.[^gorilla] For new code take coder/websocket (v1.8.17, December
2026). Its calls take a `context.Context`, and two goroutines may write at the
same time.[^coder]

Here is the courier's phone with it, from
[`phone.go`](./code/libs/phone/phone.go):

```go
	p.open.Add(1)
	defer p.open.Done()
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return // Accept has answered already
	}
	defer conn.CloseNow()
	conn.SetReadLimit(1 << 10)

	g, ctx := errgroup.WithContext(context.WithoutCancel(r.Context()))
	g.Go(func() error { return p.listen(ctx, conn, courier) })
	g.Go(func() error { return p.speak(ctx, conn, courier) })
	_ = g.Wait() // a phone that goes away is no news
}
```

One goroutine reads, one writes, and if either fails, the group's context ends
the other. The heart of `speak` is a `select` over everything that can happen to
a phone:

```go
select {
case offer, ok := <-offers:
	if !ok {
		return conn.Close(websocket.StatusGoingAway, "shift ended")
	}
	err = within(func(ctx context.Context) error {
		data, err := json.Marshal(offer)
		if err != nil {
			return err
		}
		return conn.Write(ctx, websocket.MessageText, data)
	})
case <-ping.C:
	err = within(conn.Ping)
case <-p.Stopping.Done():
	return conn.Close(websocket.StatusGoingAway, "restarting")
case <-ctx.Done():
	return ctx.Err()
}
```

Each case replaces something that HTTP did for us. The `ok` matters, because a
closed channel is always ready, and the phone would get empty offers without a
pause.

`within` is a timeout of ten seconds, since the server's timeouts end with the
handshake. `Ping` is a heartbeat with an answer. It fails when the phone doesn't
reply, and it only works while another goroutine is reading. The library's
documentation thinks that TCP keep-alives are enough for most programs.[^coder]
We'd like to know within half a minute that Wim is in the tunnel.

`Stopping` is our half of the shutdown. The other half is `p.open`, a
`WaitGroup` that `main` has to wait for after `Shutdown` has returned.

We don't use `r.Context()` as it is, because `withTimeout` would hang up on
every courier after five seconds. `Accept` also refuses a browser that comes
from another website, which you want. A page on free-pizza.example may open a
WebSocket to any address. The check of the origin is what stands in its
way.[^ws-rfc] If somebody tells you to switch the check off to make an error go
away, name the allowed site.

The check doesn't say who is calling. Anybody who opens `/couriers/212/phone`
with a program of their own is Wim, until [chapter 25](./security.md).

## Being somebody's client

`http.Get(url)` is one line. It was reviewed and approved, because what could be
wrong with it. With it Dispatch asked an outside map service how long each ride
would take. (We estimate it ourselves now.)

Then the map service had a bad evening. It didn't refuse connections. It
accepted them and said nothing. Five minutes later no offers went out any more,
and Tomasz was calling couriers one by one, reading addresses from a screen.

`http.Get` uses `http.DefaultClient`, and that client has no timeout. In a
[test](./code/lessons/web/client_test.go) against a server that never answers, a
client like it waited for 24 hours of simulated time. Then the test gave up.

The cure is a client of your own, made once and shared:

```go
// NewClient returns a client for a service that we call often. Each try may
// take as long as timeout, from the first byte to the last.
func NewClient(timeout time.Duration) *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConnsPerHost = 20
	transport.MaxConnsPerHost = 50
	return &http.Client{Transport: transport, Timeout: timeout}
}
```

`Timeout` covers everything: connecting, redirects, and reading the body to its
end.[^client] That last part surprises people who download large files, and for
those you'd leave `Timeout` at zero and use a context. The context of the
request is the other half of the pair. `Timeout` says how long _this service_
may take. The context says how long _our caller_ is willing to wait, and the
shorter of the two wins.

This is a complete call:

```go
func (m Maps) Minutes(ctx context.Context, from, to string) (int, error) {
	query := url.Values{"from": {from}, "to": {to}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		m.BaseURL+"/ride?"+query.Encode(), nil)
	if err != nil {
		return 0, err
	}
	resp, err := m.Client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("map service: %s", resp.Status)
	}
	var answer struct {
		Minutes int `json:"minutes"`
	}
	if err := json.UnmarshalRead(
		io.LimitReader(resp.Body, maxAnswer), &answer,
	); err != nil {
		return 0, fmt.Errorf("map service: %w", err)
	}
	return answer.Minutes, nil
}
```

It's longer than `fetch(url).then(r => r.json())`, and it does what most callers
of `fetch` forget. A 500 is a response, so `Do` returns it with a nil error, and
you have to check. Without the check, an error page in JSON decodes into a ride
of 0 minutes.

`LimitReader` is good enough here, unlike on the server. Cut-off JSON doesn't
parse, so the limit can't pass for a success.

### The pool you already have

A client's `Transport` keeps connections open and uses them again. That's a
_connection pool_, it holds state, and it is the reason why you make one client
and share it. A new `http.Transport` for every request means a new connection
for every request, and the old ones stay open for a while, too.

The pool works only if you do your part.
[`pool`](./code/lessons/web/pool/main.go) sends a hundred requests, one after
the other, and counts what the server sees:

```text
100 requests, one after the other
  1 KB, read and closed      1 connections    3 goroutines more
  1 KB, closed unread        1 connections    2 goroutines more
  1 MB, closed unread      100 connections    2 goroutines more
  1 KB, never closed       100 connections  295 goroutines more
```

The last line is a leak. A response whose body you don't close keeps its
connection and the goroutines that serve it, and the next request needs a new
one. Always write `defer resp.Body.Close()`, directly after the check of the
error. Before it, `resp` may be nil.

The second line is new. Up to Go 1.26 you also had to read the body to its end,
or the connection was lost. A lot of code has an
`io.Copy(io.Discard, resp.Body)` for that. Since Go 1.27 `Close` reads the rest
for you, within limits.[^go127] In 1.27.5 they are 256 KB and 50
milliseconds,[^transport-src] which is why the third line still says 100. For
HTTP/1.1 that's a fair deal: a new connection is cheaper than a megabyte you
don't want.

The program has a second part, 50 rounds of 20 requests at the same time. The
numbers vary a little from run to run:

```text
50 rounds of 20 requests at once
  MaxIdleConnsPerHost 0    859 connections
  MaxIdleConnsPerHost 20    20 connections
```

A thousand requests, and 859 new connections. Zero means the default, and the
default is to keep two idle connections per host.[^transport-src] Twenty come
back, two stay, most of the others are closed, and the next round has to open
them again. The first round opens 20. If each of the 49 after it opened 18 more,
that would make 902. Keeping two is sensible for a program that visits many
sites.

A server talks to three or four others all day. Raise it to the number of calls
you make at once, for each client that is busy. `MaxConnsPerHost` is the ceiling
over it. It has no default, and when it's reached, requests wait for their turn.

### Wim loses an order he won

On 15 December Wim stood outside a restaurant and accepted an order. The app
said: somebody was faster. He shrugged and rode off. Nobody had been faster, and
25 minutes later the owner called to ask why the food was still on her counter.

```mermaid
sequenceDiagram
  accTitle: A lost answer and a retry
  accDescr: The phone accepts an offer, the server assigns the order, and the answer is lost. The phone sends the same request again, and the server refuses it with 409 because the order is taken.
  participant P as Wim's phone
  participant D as dispatchd
  P->>D: POST /offers/7/accept
  Note over D: order assigned to Wim
  D--xP: 200, lost on the way
  Note over P: timeout, try again
  P->>D: POST /offers/7/accept
  D-->>P: 409, order was taken
```

_Figure: From the phone, a lost answer looks exactly like a lost request, so it
can't know that it has already won._

The app did what everybody recommends. It retried after a timeout. But a timeout
only tells you that no answer came. The work may have been done, and it had
been.

HTTP has a word for requests that you may repeat. A method is _idempotent_ if
sending it several times is meant to have the same effect as sending it once.
`GET`, `HEAD`, `PUT`, and `DELETE` are, `POST` isn't, and a client shouldn't
repeat a `POST` by itself unless it knows better.[^rfc-idem] So a retry needs
three things: a request that may be repeated, a failure that may pass, and a
limit. [`retry.go`](./code/lessons/web/retry.go) has a `Retrier` with all three,
and [chapter 23](./patterns-and-antipatterns.md) builds one step by step. Two of
its details belong here.

The first is about failures that may pass. They are network errors, and the
statuses 429, 502, 503, and 504. With some of them comes a `Retry-After` header,
in which the server says how long to stay away.[^rfc-idem] It may say 86400, and
`Client.Timeout` doesn't cover pauses. Our first version would have slept for a
day. Now `maxWait` is 30 seconds:

```go
wait := retryAfter(resp)
if wait > maxWait {
	return resp, nil // the caller decides, not a stranger
}
```

The second is `req.GetBody`. The first try has read the body, so the second
would send an empty one. `NewRequest` remembers how to make a new body if you
give it a `bytes.Reader`, a `bytes.Buffer`, or a `strings.Reader`.[^newrequest]
For any other reader it can't, and then our `Retrier` doesn't repeat.

`Client.Timeout` counts for each try, because each try is one call to `Do`. The
context counts for all of them.

The transport also retries by itself, which few people know. If a connection
from the pool turns out to be dead, it sends a `GET` or a `HEAD` again without
telling you. It doesn't repeat a `PUT` or a `DELETE` that the server may have
acted on.[^transport-src] A `POST` with an `Idempotency-Key` header it does
repeat, on the theory that you know what you promised.[^transport] So set that
header only if the server on the other side does something with it.

And Wim? His second request changed nothing in the database, and its answer
still sent him away. The word "idempotent" is about the effect, and it promises
nothing about the answer. No client can fix that. The server has to recognize
that the courier who is asking already has the order, and answer 200 again. Ours
answers 409 to this day, and exercise 7 is where you repair it.

## HTTP/2 comes with the certificate

HTTP/1.1 answers the requests on a connection one after the other. HTTP/2 runs
many _streams_ over one, side by side.[^rfc-h2] In Go you get it for nothing: a
server with a certificate offers it, and `http.DefaultTransport` accepts. Your
handlers don't change, but `WriteTimeout` does, as you have seen.
`ReadHeaderTimeout` limits only the TLS handshake there.[^server-src]

What can go wrong is that you lose it without noticing. We need our own root
certificates for a partner's server, so we write a transport:

```go
ownTLS := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}}

cloned := http.DefaultTransport.(*http.Transport).Clone()
cloned.TLSClientConfig = &tls.Config{RootCAs: roots}
```

`resp.Proto` for the same server, through one and the other:

```text
HTTP/1.1
HTTP/2.0
```

A transport with its own TLS configuration or its own dialer doesn't try HTTP/2,
to be on the safe side. The clone has `ForceAttemptHTTP2` set, which asks for it
anyway.[^transport] This is why `NewClient` starts from a clone, and it keeps
the proxy settings and the dial timeout as well.

## Testing without a port

`net/http/httptest` has a tool for each side, and [chapter 21](./testing.md)
explains both. To test a handler, call it with a `httptest.NewRecorder`. To test
a client, start a `httptest.NewServer`, or a `httptest.NewTestServer` (Go 1.27)
with a network in memory. Inside a `synctest` bubble (Go 1.25) its time is
simulated as well. That is how the 24 hours above passed in no time.

A recorder isn't a server. It has no timeouts, no middleware you didn't add, and
it's happy with a handler that never flushes. Test logic with the recorder, and
anything about time, streams, or connections with a server.

## Do you need a router?

Before Go 1.22, yes. Today the answer depends on where the standard library
hurts you, and for us it hurts in one place. A group of routes that share a
middleware needs a mux of its own:

```go
payouts := http.NewServeMux()
payouts.HandleFunc("POST /payouts/{week}", h.RunPayouts)
payouts.HandleFunc("GET /payouts/{week}", h.ShowPayouts)

mux := http.NewServeMux()
mux.HandleFunc("GET /track/{token}", h.Track)
mux.Handle("/payouts/", staff(payouts))
```

`/payouts` is written three times, and nothing checks that they agree. In chi, a
group is a thing:

```go
r := chi.NewRouter()
r.Get("/track/{token}", h.Track)
r.Route("/payouts/{week}", func(r chi.Router) {
	r.Use(staff)
	r.Post("/", h.RunPayouts)
	r.Get("/", h.ShowPayouts)
})
```

The [same test](./code/libs/routes/routes_test.go) passes for both. The handlers
didn't change, and neither did `staff`, because chi's handlers are `net/http`
handlers. The others ask for more:

| Library, version | Released         | A handler is                | Extra modules |
| ---------------- | ---------------- | --------------------------- | ------------- |
| chi v5.5.0       | 14 October 2026  | `http.HandlerFunc`          | 0             |
| Echo v5.5.0      | 12 December 2026 | `func(*echo.Context) error` | 0             |
| Gin v1.13.0      | 26 December 2026 | `func(*gin.Context)`        | 18            |
| Fiber v3.8.0     | 14 December 2026 | `func(fiber.Ctx) error`     | 15            |

The last column counts the modules in an empty program that imports the
library.[^chi] [^echo] [^gin] [^fiber]

_chi_ is the one we'd add. Take it when you have several groups with their own
middleware, or want to mount parts that other people wrote. If you regret it,
you delete it, and the handlers stay.

Take _Echo_ if your team wants a whole framework on top of `net/http`. Look at
which version a tutorial is for, since v5 changed every handler's signature in
January 2026.[^echo] Leave _Gin_ where it already runs. _Fiber_ runs on
fasthttp, whose own documentation calls `net/http` the better choice for most
cases.[^fasthttp]

Dispatch stays with the standard library. `route` in `api.go` is three lines,
and the `handler` type with its error is the part of Echo that we wanted.

## Cheat sheet

| Situation                      | Do this                                                               |
| ------------------------------ | --------------------------------------------------------------------- |
| Any server with an address     | Set `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout`, `IdleTimeout` |
| Limit the work for a request   | `context.WithTimeout`, shorter than `WriteTimeout`                    |
| Give one route more time       | `http.NewResponseController(w)`, set both deadlines first             |
| Route by method and path       | `mux.Handle("GET /orders/{id}", h)`, `r.PathValue("id")`              |
| Limit a body                   | `http.MaxBytesReader`, and answer 413                                 |
| Wrap a `ResponseWriter`        | Start from status 200, add `Unwrap`                                   |
| Pages with a login cookie      | `http.NewCrossOriginProtection().Handler(mux)`                        |
| Stop a server                  | Wait for `Shutdown`, with a fresh context                             |
| End streams on shutdown        | `server.RegisterOnShutdown(stopStreams)`                              |
| Send events to a browser       | `text/event-stream`, an `id` each, flush, a comment every 15 s        |
| Call a service                 | One shared `http.Client` with `Timeout`, a context per request        |
| After `Do`                     | Check `err`, `defer resp.Body.Close()`, check the status              |
| Many calls at once to one host | Raise `MaxIdleConnsPerHost` from 2                                    |
| Own TLS settings, still HTTP/2 | Clone `http.DefaultTransport`                                         |
| Retry                          | Only idempotent requests, few tries, random pauses                    |

## Self-check

1. A handler runs for 20 seconds on a server with a `WriteTimeout` of 15. What
   does the client see, what does the log say, and what would you change?
2. Why does Dispatch check the tracking token before it calls `stream`, and not
   inside of it?
3. A server sends the event `delivered` and closes the stream. The page doesn't
   call `close`. What happens, and who pays for it?
4. During a deploy a proxy answers 502 for four seconds. Some of the open maps
   continue afterwards and some don't. Why?
5. A colleague makes a new `http.Client` with a new `http.Transport` in every
   call, "so that nothing is shared". What does the server at the other end
   notice?
6. You add an `Idempotency-Key` header to a `POST`, and the service ignores
   headers it doesn't know. What have you just made worse?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** A mux has the patterns `GET /orders/{id}`, `GET /orders/{id}/`, and
   `GET /`. Predict the answers to `GET /orders/7`, `GET /orders/7/tip`,
   `GET /orders/`, `GET /orders//7`, and `POST /orders/7`. Then run it.
2. **Easy.** This handler should answer 201 with JSON. The browser says that it
   got text. Find out why, and repair it.

   ```go
   func created(w http.ResponseWriter, r *http.Request) {
   	w.WriteHeader(http.StatusCreated)
   	w.Header().Set("Content-Type", "application/json")
   	json.MarshalWrite(w, map[string]int{"id": 1048211})
   }
   ```

3. **Medium.** `uploads` answers 400 for a photo that is too large. Make it a
   413 that says how large a photo may be. Test it with a photo of exactly the
   limit and with one byte more. What should a client hear when our own disk is
   full?
4. **Medium.** This function adds up the meters of some rides. Find four things
   that will go wrong in production, and rewrite it.

   ```go
   func totalMeters(urls []string) (total int) {
   	for _, url := range urls {
   		resp, err := http.Get(url)
   		defer resp.Body.Close()
   		if err != nil {
   			continue
   		}
   		var ride struct {
   			Meters int `json:"meters"`
   		}
   		json.UnmarshalRead(resp.Body, &ride)
   		total += ride.Meters
   	}
   	return total
   }
   ```

5. **Medium.** A customer closes the app while a query runs. The query fails
   with `context.Canceled`, `handle` logs "request failed" as an error, and
   whoever is on call is woken by an alert. Change `handle` so that a client who
   hangs up is no error. Your log should show the 499 of
   [chapter 10](./context-and-patterns.md) for it, and our own timeout should
   still become a 504.
6. **Medium.** Write `Events(r io.Reader) iter.Seq2[Event, error]`, which reads
   a stream of server-sent events. Handle comments, and several `data` lines in
   one event. An id applies to later events too. A stream may break off in the
   middle of an event, and that event doesn't count.
7. **Hard.** Repair `Store.Accept` in `dispatch-flat`, so that a courier who
   accepts the same offer twice gets the order both times. Another courier must
   still get `ErrTaken`. Write the test first. You need Postgres for this one
   ([chapter 18](./databases.md)).
8. **Hard.** Write a type `Ride` for one order. One goroutine calls `Add` with
   each new position. Any number of viewers ask for the positions after an id,
   and wait until there are more. A viewer on a slow phone must not hold up the
   courier or the other viewers.

## Sources

[^keepalive]:
    The Go Authors,
    [_net/dial.go_](https://github.com/golang/go/blob/go1.27.5/src/net/dial.go),
    the constants for TCP keep-alive, Go 1.27.5.

[^tcp-retries]:
    The kernel development community,
    [_IP Sysctl_](https://docs.kernel.org/networking/ip-sysctl.html),
    `tcp_retries2`, Linux 7.4.

[^server]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Server), type `Server`
    and method `Server.Serve`, Go 1.27.5.

[^server-src]:
    The Go Authors,
    [_net/http/server.go_](https://github.com/golang/go/blob/go1.27.5/src/net/http/server.go),
    methods `conn.serve`, `conn.readRequest`, and `Server.tlsHandshakeTimeout`,
    and the constants `DefaultMaxHeaderBytes`, `DefaultMaxHeaderValueCount`, and
    `maxPostHandlerReadBytes`, Go 1.27.5.

[^controller]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#ResponseController),
    type `ResponseController`, Go 1.27.5.

[^controller-src]:
    The Go Authors,
    [_net/http/responsecontroller.go_](https://github.com/golang/go/blob/go1.27.5/src/net/http/responsecontroller.go),
    Go 1.27.5.

[^go122]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22),
    section "Enhanced routing patterns", 2024.

[^mux]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#ServeMux), type
    `ServeMux`, sections "Patterns" and "Precedence", Go 1.27.5.

[^pprof]:
    The Go Authors, [_Package pprof_](https://pkg.go.dev/net/http/pprof), Go
    1.27.

[^handler]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Handler), type
    `Handler` and variable `ErrAbortHandler`, Go 1.27.5.

[^maxbytes]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#MaxBytesReader),
    function `MaxBytesReader`, and its source in
    [_net/http/request.go_](https://github.com/golang/go/blob/go1.27.5/src/net/http/request.go),
    Go 1.27.5.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "net/http", 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^cop]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#CrossOriginProtection),
    type `CrossOriginProtection`, Go 1.27.5.

[^shutdown]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Server.Shutdown),
    method `Server.Shutdown`, Go 1.27.5.

[^sse]:
    WHATWG,
    [_HTML Living Standard_](https://html.spec.whatwg.org/multipage/server-sent-events.html),
    section "Server-sent events", read on 30 December 2026.

[^h2-src]:
    The Go Authors,
    [_net/http/internal/http2/server.go_](https://github.com/golang/go/blob/go1.27.5/src/net/http/internal/http2/server.go),
    methods `responseWriter.SetWriteDeadline` and `stream.onWriteTimeout`, Go
    1.27.5.

[^nginx]:
    nginx,
    [_Module ngx_http_proxy_module_](https://nginx.org/en/docs/http/ngx_http_proxy_module.html),
    directives `proxy_buffering` and `proxy_read_timeout`.

[^mdn-es]:
    MDN Web Docs,
    [_EventSource_](https://developer.mozilla.org/en-US/docs/Web/API/EventSource),
    Mozilla.

[^ws-rfc]:
    Ian Fette and Alexey Melnikov,
    [_RFC 6455: The WebSocket Protocol_](https://www.rfc-editor.org/rfc/rfc6455),
    sections 1.2 and 10.2, IETF, 2011.

[^coder]:
    Coder,
    [_Package websocket_](https://pkg.go.dev/github.com/coder/websocket@v1.8.17),
    and the project's [releases](https://github.com/coder/websocket/releases),
    v1.8.17, read on 30 December 2026.

[^gorilla]:
    The Gorilla Authors,
    [_Package websocket_](https://pkg.go.dev/github.com/gorilla/websocket@v1.5.3),
    and the project's [releases](https://github.com/gorilla/websocket/releases)
    and [commits](https://github.com/gorilla/websocket/commits/main), v1.5.3,
    read on 30 December 2026.

[^client]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Client), type
    `Client`, Go 1.27.5.

[^transport]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Transport), type
    `Transport`, Go 1.27.5.

[^transport-src]:
    The Go Authors,
    [_net/http/transport.go_](https://github.com/golang/go/blob/go1.27.5/src/net/http/transport.go),
    constants `DefaultMaxIdleConnsPerHost`, `maxPostCloseReadBytes`, and
    `maxPostCloseReadTime`, and method `persistConn.shouldRetryRequest`, Go
    1.27.5.

[^newrequest]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#NewRequestWithContext),
    function `NewRequestWithContext`, Go 1.27.5.

[^rfc-idem]:
    Roy Fielding, Mark Nottingham, and Julian Reschke,
    [_RFC 9110: HTTP Semantics_](https://www.rfc-editor.org/rfc/rfc9110),
    sections 9.2.2 and 10.2.3, IETF, 2022.

[^rfc-h2]:
    Martin Thomson and Cory Benfield,
    [_RFC 9113: HTTP/2_](https://www.rfc-editor.org/rfc/rfc9113), sections 1 and
    6.5.2, IETF, 2022.

[^chi]:
    go-chi, [_chi_](https://github.com/go-chi/chi), README and releases, v5.5.0,
    read on 30 December 2026.

[^echo]:
    LabStack, [_Echo_](https://github.com/labstack/echo), README, security
    policy, and releases, v5.5.0, read on 30 December 2026.

[^gin]:
    Gin, [_Gin Web Framework_](https://github.com/gin-gonic/gin), README and
    releases, v1.13.0, read on 30 December 2026.

[^fiber]:
    Fiber, [_Fiber_](https://github.com/gofiber/fiber), README and releases,
    v3.8.0, read on 30 December 2026.

[^fasthttp]:
    Aliaksandr Valialkin and the fasthttp authors,
    [_fasthttp_](https://github.com/valyala/fasthttp/tree/v1.83.0), README,
    v1.83.0.

## Further reading

- The documentation of [`net/http`](https://pkg.go.dev/net/http). Read `Server`
  and `Transport` field by field once. Most of the comments are there because
  something went wrong for somebody.
- WHATWG's chapter on
  [server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html).
  It is short, and it's a specification you can read over a coffee.
- The handbook's entries on
  [timeouts, retries, and jitter](../../system-design/reliability/timeouts-and-retries.md)
  and on
  [buffering and streaming](../../system-design/networking-and-security/buffering-vs-streaming.md),
  for the same questions outside of Go.
- The test of [`stream`](./code/dispatch-flat/internal/dispatch/sse_test.go). It
  runs a twenty-second stream over both versions of HTTP, in no time at all.
