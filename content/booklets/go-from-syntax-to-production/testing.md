---
title: Testing
summary:
  Why tests with 94 percent coverage missed Friday's bug, and how plain Go
  tests, fakes, shared suites, and a real Postgres would have caught it.
type: open
status: reviewed
tags: [go, testing]
last-verified: 2026-12-30
chapter: 21
terms:
  table-driven test: "#cases-in-a-table"
  subtest: "#cases-in-a-table"
  parallel test: "#tests-side-by-side"
  t.Cleanup: "#the-test-that-left-its-schemas-behind"
  go-cmp: "#what-exactly-is-different"
  golden file: "#a-page-you-can-review"
  fake: "#stand-ins-you-write-yourself"
  mock: "#what-the-mock-was-told"
  conformance suite: "#who-tests-the-fake"
  testify: "#testify-treated-fairly"
  build tag: "#a-test-that-needs-a-database"
  TestMain: "#one-database-per-test"
  coverage: "#what-the-percentage-knows"
  test cache: "#passed-an-hour-ago"
  flaky test: "#one-in-eighty"
---

# Testing

## TL;DR

- A Go test is a function with an `if` in it. Use tables for cases that share
  one body, and write separate tests as soon as that body needs branches.
- Write your fakes by hand, and test what your code achieved instead of which
  calls it made.
- A fake or a mock repeats what you believe about the real thing. Run one suite
  against the fake and the real thing, and the belief is checked too.
- SQL is tested against a real Postgres, with a schema for each test. Turn the
  test cache off for these runs, because it can't see the database.
- Coverage tells you which lines no test has run. It can't tell you whether
  anybody looked at the result.

## 94 percent, and a cold soup

The pull request was green, and its log ended on a number to be proud of:

```text
ok  	example.com/libs/friday	0.341s	coverage: 94.4% of statements
```

It was merged on Wednesday 25 November and went out on Friday morning. Beside
Dispatch runs a small program that looks, once a minute, for food that nobody
has come for. When an order has stood on a counter for ten minutes, it sends a
text to Tomasz, who dispatches on the evening shift. Then it keeps quiet about
that order for a quarter of an hour. It kept its pages in a map, so every
restart wiped its memory, and Tomasz got the same text twice. Ines had written
the program, and now she moved that memory into Postgres.

On Friday, Selma of Quiet Table 1644 put a lentil soup on the counter at 18:31.
At 19:20 she stood in the street, looking for a bicycle. Tomasz knew nothing
about it, and nothing about the orders behind it either. The alarm had been
running all evening, and since 18:41 it had written the same line to its log
once a minute:

```text
last page about order 1032018: not found
```

This is the loop at its center, from
[`friday.go`](./code/libs/friday/friday.go):

```go
for _, o := range orders {
	if now.Sub(o.ReadyAt) < patience {
		continue
	}
	last, err := w.Log.Last(ctx, o.ID)
	if err != nil {
		return fmt.Errorf("last page about order %d: %w", o.ID, err)
	}
	if now.Sub(last) < silence {
		continue
	}
	if err := w.Pager.Page(ctx, text(o, now)); err != nil {
		return fmt.Errorf("page about order %d: %w", o.ID, err)
	}
	if err := w.Log.Record(ctx, o.ID, now); err != nil {
		return fmt.Errorf("record page about order %d: %w", o.ID, err)
	}
}
```

Nobody had ever been paged about this soup. Ask a map about it, and you get the
zero time and no error, because [a missing key](./slices-maps-strings.md) is not
an error. The year 1 is long enough ago, so the alarm sends its text. The new
code asks Postgres, finds no row, and returns `ErrNotFound`, exactly as
[chapter 18](./databases.md) recommends. `Check` takes that for a failure and
returns. It would do the same a minute later, and it never got to the second
order.

So who told the tests that a first page works? We'll need most of the chapter
for that. But the coverage profile already knew something. It has a line for
every block of code. By default that line ends in 1 if the block ran and in 0 if
it didn't. Here are the ones that didn't, in `code/libs/`:

```sh
$ go test -coverprofile=friday.out ./friday
ok  	example.com/libs/friday	0.348s	coverage: 94.4% of statements
$ grep ' 0$' friday.out
example.com/libs/friday/friday.go:64.4,65.1 1 0
```

Line 64 is the first `return` in the loop. The one statement that no test had
reached was the one that ran all Friday evening. Nobody had looked, because
nobody asks about the other six percent.

## A test is a function that complains

Before the clever parts, the plain ones. The text to Tomasz says how long the
food has been standing, and a small function writes that down. Its test is in
the same directory, in
[`waited_test.go`](./code/lessons/testing/late/waited_test.go):

```go
func TestWaitedOnce(t *testing.T) {
	got := waited(49 * time.Minute)
	if want := "49 min"; got != want {
		t.Errorf("waited(49m) = %q, want %q", got, want)
	}
}
```

`go test` compiles the files ending in `_test.go` along with the package, and
runs the functions whose names start with `Test`. The rest of the name may not
begin with a small letter. Before Go 1.24, `go test` left out a `Testwaited`
without a word, and you could own a test for years that had never run. Now it
checks for that first:[^go124]

```text
testing/late/waited_test.go:8:6: Testwaited has malformed name:
first letter after 'Test' must not be lowercase
```

There is no `expect` and no `assert`. The Go team left them out on purpose, and
says that a good error message is worth the effort of writing it.[^faq] The
effort is small. Name the function, its input, what you got, and what you
wanted. Whoever reads that at midnight shouldn't need the source to know what
happened.

`t.Errorf` marks the test as failed and goes on, so one run can show you several
problems. `t.Fatalf` stops the test. Use it when nothing after it makes sense,
for example when the setup didn't work.

`Fatal` works by ending the goroutine it is called from. Call it in a goroutine
that you started, and you end that one, while the test carries on. The
documentation forbids it,[^testing] and `go vet` reports the simple cases.

A test file can belong to the package `late` and see everything in it, or to
`late_test`, and then it sees what any other package sees. Prefer the second. It
makes you use your own API, and it leaves you free to change the inside.
`waited` is unexported and worth a test of its own, so that file is in the first
kind.

### Cases in a table

Minutes, hours, and the border between them make three tests with the same body.
Put what differs into a slice:

```go
func TestWaited(t *testing.T) {
	tests := []struct {
		name string
		give time.Duration
		want string
	}{
		{"seconds are dropped", 49*time.Minute + 59*time.Second, "49 min"},
		{"a full hour", 60 * time.Minute, "1 h 0 min"},
		{"hours and minutes", 125 * time.Minute, "2 h 5 min"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := waited(tt.give); got != tt.want {
				t.Errorf("waited(%v) = %q, want %q", tt.give, got, tt.want)
			}
		})
	}
}
```

This is a _table-driven test_, and you'll meet it in nearly every Go project.
`t.Run` makes each row a _subtest_, a test inside a test, with its own name and
its own verdict. We changed `minutes < 60` in the function to `minutes <= 60`:

```text
--- FAIL: TestWaited (0.00s)
    --- FAIL: TestWaited/a_full_hour (0.00s)
        waited_test.go:28: waited(1h0m0s) = "60 min", want "1 h 0 min"
```

The second line has the name of the row, with underscores for spaces. You can
run that row alone, in `code/lessons/`:

```sh
go test -run '^TestWaited$/full' ./testing/late
```

Both halves are regular expressions, and they match anywhere in a name. Without
the `^` and the `$`, `TestWaitedOnce` would have run as well.

A map from name to case does the same job. Go walks through it in a different
order each time, so rows that secretly depend on each other get found out.

## Tests side by side

Tests in one package run one after another, and those of different packages can
run at the same time.[^gotest] A test that calls `t.Parallel()` first agrees to
share. We wrote three tests that only sleep, two of them parallel, and ran them
with `-v`:

```text
=== RUN   TestLunch
=== PAUSE TestLunch
=== RUN   TestSetup
--- PASS: TestSetup (0.10s)
=== RUN   TestDinner
=== PAUSE TestDinner
=== CONT  TestLunch
=== CONT  TestDinner
--- PASS: TestDinner (0.20s)
--- PASS: TestLunch (0.20s)
```

A parallel test stops at `t.Parallel()` and waits until every sequential test is
done. Only then do the parallel ones go, together, up to the limit of the flag
`-parallel`. By default that is `GOMAXPROCS`.[^gotest]

```text A parallel test pauses until the sequential tests are done
            time >
 TestLunch   │·····················│▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
 TestSetup   │▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
 TestDinner                        │▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
                                   ↑
                                   the sequential part is over
```

_Figure: The line `t.Parallel()` means "later, with the others", so whatever a
sequential test cleans up is gone by then._

The same happens inside a table. Parallel subtests pause until the function
around them has returned, and this one closes a file on its way out:

```go
defer file.Close()

for _, zone := range []string{"north", "south"} {
	t.Run(zone, func(t *testing.T) {
		t.Parallel()
		if _, err := file.ReadAt(make([]byte, 5), 0); err != nil {
			t.Error(err)
		}
	})
}
```

```text
--- FAIL: TestZones (0.00s)
    --- FAIL: TestZones/south (0.00s)
        broken_test.go:29: read .../zones.txt: file already closed
    --- FAIL: TestZones/north (0.00s)
        broken_test.go:29: read .../zones.txt: file already closed
```

Write `t.Cleanup(func() { _ = file.Close() })` instead of the `defer`. A cleanup
waits for the subtests as well.

Older code has a line `tt := tt` at the top of such a loop. It was needed when
all iterations shared one variable, and Uber's style guide still explains it
that way.[^uber-parallel] Since Go 1.22 every iteration has its own, if your
`go.mod` says `go 1.22` or later.[^loopvar] Delete the line.

For tests that take microseconds, none of this is worth it. We use `t.Parallel`
for tests that wait for something, such as a database. There it has a second
use: together with `-race`, it shows whether your code minds company.

## The test that left its schemas behind

One morning in December the database we test against had more than a thousand
schemas in it, all with names like `test_k7qxn2m4…`. Each test creates one and
drops it at the end. The dropping had stopped working after a small cleanup by
Ines, in which every `context.Background()` in the tests had become
`t.Context()`.

`t.Context` (Go 1.24) returns a context that ends with the test. It ends just
_before_ the cleanup functions run,[^testing] so that a server started by the
test can shut down and the cleanup can wait for it. A cleanup that needs a
context therefore needs another one:

```go
t.Cleanup(func() {
	_, err := admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
	if err != nil {
		t.Error(err)
	}
})
```

With `t.Context()` in that place, the test fails and says `context canceled`. In
December nothing failed, because the error went into `_`.

`t.Cleanup` runs its functions in reverse order, like `defer`. The difference is
that a helper can call it. The function that opens a database also arranges for
its closing, and the test that calls it sees one line. What pytest calls a
fixture is a function like that. `t` has more methods for such helpers:

| Method                   | What it does                                    |
| ------------------------ | ----------------------------------------------- |
| `t.Helper()`             | Errors name the caller's line, not the helper's |
| `t.TempDir()`            | A new directory, removed after the test         |
| `t.Setenv(k, v)`         | Sets a variable and puts the old value back     |
| `t.Chdir(dir)` (1.24)    | The same for the working directory              |
| `t.Output()` (1.25)      | A writer whose lines belong to this test        |
| `t.ArtifactDir()` (1.26) | A directory for files that somebody may want    |

Environment and working directory belong to the whole process. That's why
`Setenv` and `Chdir` panic in a parallel test. A configuration that takes
`getenv` as an argument, as ours does since
[chapter 19](./command-line-and-config.md), doesn't need either of them.

`t.Output` is the one I'd miss. Point the logger of the code at it:

```go
logger := slog.New(slog.NewTextHandler(t.Output(), nil))
```

When the test passes, you see nothing unless you asked for `-v`. When it fails,
the log of that test, and of no other, stands above the error:

```text
--- FAIL: TestLogs (0.00s)
    time=... level=INFO msg="offers sent" order_id=1032018 count=0
    broken_test.go:38: nobody got an offer
```

Write a screenshot or other file to `t.ArtifactDir()` if CI needs to keep it.
With `go test -artifacts` it is still there after the run,[^testing] and with
`-v` as well, the log says where.[^artifacts]

## What exactly is different?

You can compare two structs with `==` if all their fields allow it. Then you
print both, and look for the difference with your finger on the screen. Slices
and maps don't even allow that. `reflect.DeepEqual` compares anything, and
answers only yes or no. It also calls two times different if they name the same
moment in two zones. [Chapter 3](./structs-methods-interfaces.md) warned about
that.

We use [go-cmp](https://github.com/google/go-cmp), version 0.7.0. With pgx and
OpenTelemetry it's among the few modules that Dispatch requires, and it only
appears in tests. This is from the
[test of the payouts](./code/dispatch-flat/internal/dispatch/dispatch_test.go):

```go
want := []Payout{
	{CourierID: 7, Deliveries: 2,
		Fees: eur(880), Tips: eur(534), Total: eur(1414)},
	{CourierID: 8, Deliveries: 1,
		Fees: eur(470), Tips: eur(66), Total: eur(536)},
}
diff := cmp.Diff(want, got, cmp.AllowUnexported(money.Amount{}))
if diff != "" {
	t.Errorf("payouts (-want +got):\n%s", diff)
}
```

Two couriers shared a delivery, and they split the tip by distance. We made the
code split it evenly and ran the test. The first courier's part of the output:

```text
--- FAIL: TestPayoutsShareATipByDistance (0.00s)
    dispatch_test.go:67: payouts (-want +got):
          []dispatch.Payout{
          	{
          		CourierID:  7,
          		Deliveries: 2,
          		Fees:       {minor: 880, currency: "EUR"},
          		Tips: money.Amount{
        - 			minor:    534,
        + 			minor:    550,
          			currency: "EUR",
          		},
...
```

A minus is what we wanted, a plus is what we got. go-cmp doesn't know which is
which, so put `(-want +got)` in the message, and pass them in that order.

If a type has an `Equal` method, go-cmp uses it, and so times compare as
moments.[^gocmp] It refuses to look at unexported fields, and panics, unless you
allow it. The first time that's annoying. But the fields inside another
package's type are none of your test's business. By that rule our
`AllowUnexported` is a mistake. With `cmpopts.EquateComparable(money.Amount{})`,
the comparison uses `==` as the type documents, and the diff shows amounts like
`5.34 EUR`.[^equate] Keep go-cmp in tests. Its documentation warns that it may
panic.[^gocmp]

## A page you can review

After the evening shift Tomasz gets a list of the orders that waited. Its test
could contain the whole table as a string, and with the third column nobody
would want to edit it. So the expected output is a file, and the test compares
with that. It's called a _golden file_:

```text
Late orders, Friday 27 November 2026

ORDER    RESTAURANT    READY  WAITED
1032018  Quiet Table   18:31  53 min
1032027  Harbour Fry   18:40  12 min
1032031  Noodle Barge  18:44  1 h 7 min
```

It is
[`testdata/digest.golden`](./code/lessons/testing/late/testdata/digest.golden).
The go command ignores directories called `testdata`,[^gotest] so you can keep
anything there. It runs each test in the directory of its package, so the path
is the same wherever you type the command. The helper knows how to compare with
such a file, and how to write it:

```go
var update = flag.Bool("update", false, "rewrite the golden files")

// golden compares got with testdata/name.golden, or rewrites that file.
func golden(t *testing.T, name string, got []byte) {
	t.Helper()
	path := filepath.Join("testdata", name+".golden")
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := func(b []byte) []string { return strings.Split(string(b), "\n") }
	if diff := cmp.Diff(lines(want), lines(got)); diff != "" {
		t.Errorf("%s (-want +got):\n%s", path, diff)
	}
}
```

Then somebody decides that hours should start at a hundred minutes:

```text
--- FAIL: TestDigest (0.00s)
    digest_test.go:50: testdata/digest.golden (-want +got):
          []string{
          	... // 3 identical elements
          	"1032018  Quiet Table   18:31  53 min",
          	"1032027  Harbour Fry   18:40  12 min",
          	strings.Join({
          		"1032031  Noodle Barge  18:44  ",
        - 		"1 h ",
        + 		"6",
          		"7 min",
          	}, ""),
          	"",
          }
```

If the change was intended, run `go test ./testing/late -update` in
`code/lessons/`, and the new file shows up in the pull request. That is the
whole value of a golden file. Somebody who never opens the code, Tomasz for
instance, can say whether the page is right.

It is also the weakness. `-update` accepts whatever the program prints today,
bugs included. Commit the change of a golden file only after you've read it, and
keep the files short enough that people do. And never put `./...` in front of
the flag. Packages that don't define it fail with
`flag provided but not defined: -update`, and a page of help each.

## Stand-ins you write yourself

Back to the alarm. `Check` needs a list of orders, a memory, and a phone, and a
test shouldn't text Tomasz. The alarm asks for them as interfaces, in its own
words, as in [chapter 3](./structs-methods-interfaces.md):

```go
// Queue lists the orders that have no courier.
type Queue interface {
	Waiting(ctx context.Context) ([]Order, error)
}

// Pager sends a text to the dispatcher's phone.
type Pager interface {
	Page(ctx context.Context, text string) error
}
```

The third is `Log`, with `Last` and `Record`.

If you come from Vitest or pytest, you may be looking for `vi.mock` or
`monkeypatch`. There's no such thing here. A test can't replace a function in
another package, so the code has to ask for what it needs.

For the test we need something behind each interface. A _fake_ is a working
implementation that takes a shortcut, such as keeping its data in memory. These
are all three, from [`late_test.go`](./code/lessons/testing/late/late_test.go):

```go
// fakeQueue is a Queue that never changes.
type fakeQueue []late.Order

func (q fakeQueue) Waiting(context.Context) ([]late.Order, error) {
	return q, nil
}

// fakePhone is a Pager that keeps the texts, or fails with err.
type fakePhone struct {
	texts []string
	err   error
}

func (p *fakePhone) Page(_ context.Context, text string) error {
	if p.err != nil {
		return p.err
	}
	p.texts = append(p.texts, text)
	return nil
}

// fakeLog is a Log in a map.
type fakeLog map[int64]time.Time

func (m fakeLog) Last(_ context.Context, orderID int64) (time.Time, error) {
	at, ok := m[orderID]
	if !ok {
		return time.Time{}, fmt.Errorf("order %d: %w", orderID, late.ErrNever)
	}
	return at, nil
}

func (m fakeLog) Record(_ context.Context, orderID int64, at time.Time) error {
	m[orderID] = at
	return nil
}
```

(People who like precise names would call `fakeQueue` a stub and `fakePhone` a
spy. The handbook's page on
[test doubles](../../software-engineering/testing/test-doubles.md) has all five.
We say fake for anything written by hand.)

With these, a test can tell a story. Time is a function in `Watch`, so half an
hour of evening costs nothing:

```go
func TestOnePageEveryQuarterOfAnHour(t *testing.T) {
	now := soup.ReadyAt
	phone := &fakePhone{}
	w := late.Watch{
		Queue: fakeQueue{soup}, Log: fakeLog{}, Pager: phone,
		Now: func() time.Time { return now },
	}
	for range 30 { // half an hour, one round a minute
		now = now.Add(time.Minute)
		if err := w.Check(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{
		"Order 1032018, Quiet Table: ready for 10 min",
		"Order 1032018, Quiet Table: ready for 25 min",
	}
	if diff := cmp.Diff(want, phone.texts); diff != "" {
		t.Errorf("texts (-want +got):\n%s", diff)
	}
}
```

Read what it checks. Tomasz gets two texts, and these are the words. How often
`Check` asked the log, and in which order, is nobody's business. You could
rewrite the loop completely and keep this test.

Run it against the loop of that Friday, and it fails on the first late minute:

```text
--- FAIL: TestOnePageEveryQuarterOfAnHour (0.00s)
    late_test.go:66: last page about order 1032018: order 1032018: never paged
```

For a fake that fails for just one order, embed the interface in a struct and
write the one method. Every other call goes through to the fake inside. Exercise
4 has a use for that.

### When a table is the wrong shape

`Check` has many cases, and the reflex is one big table. We tried. Each row says
how long the food waited, when the last page was, whether the phone fails, and
what we expect. The body has to serve all of them:

```go
err := w.Check(t.Context())
if tt.wantErr {
	if err == nil {
		t.Error("Check succeeded")
	}
	return
}
if err != nil {
	t.Fatal(err)
}
if len(phone.texts) != tt.wantTexts {
	t.Errorf("%d texts, want %d", len(phone.texts), tt.wantTexts)
}
```

And this is one of its rows:

```go
{name: "no signal", waited: 10 * time.Minute, pagerErr: errors.New("no signal"),
	wantErr: true, wantTexts: 7},
```

It expects seven texts from a phone that is broken, and it passes. Rows that
want an error return before the texts are counted. Every reader of the table
will believe the 7.

Uber's guide draws the line where I would. If the loop needs conditional logic,
write separate test functions, and check that every field is used in every
row.[^uber-table] A single `wantErr` in a short body is fine by them. A function
as a field, `setup func(*mocks)`, is the surest sign that you're past the line.
Then the table isn't data any more. It's several tests in one coat.

The broken phone has a test of its own now, called `TestFailedPageIsTriedAgain`.
It also says what should happen next, and the table had no column for that.

For the opposite case, look at the
[test of `dispatchctl`](./code/dispatch-flat/cmd/dispatchctl/run_test.go). Seven
commands go through one body, which compares the exit code, the request, and the
output. No row changes the path through the body. A row without `stdout` or
`stderr` accepts any output there, which is a small hole of the same kind, and
we ought to close it.

## Who tests the fake?

There's a hole in the previous section, and you may have seen it. The fake finds
Friday's bug because its `Last` returns an error for an unknown order. We wrote
it that way after Friday. In November the fake would have looked like this:

```go
func (o oldLog) Last(_ context.Context, orderID int64) (time.Time, error) {
	return o[orderID], nil
}
```

With that one every test so far passes, and the soup gets cold again. A stand-in
is a claim about the real thing, and so far nobody has checked it.

What was missing was a decision. The interface had said "`Last` returns the time
of the last page about an order", and nothing about orders without one. So the
map did one thing, Postgres did another, and both were right. First we wrote it
down:

```go
// ErrNever means that nobody has been paged about an order.
var ErrNever = errors.New("never paged")

// Log remembers when the dispatcher was paged about an order.
type Log interface {
	// Last returns the time of the last page about an order. If there was
	// none, the error matches ErrNever.
	Last(ctx context.Context, orderID int64) (time.Time, error)
	Record(ctx context.Context, orderID int64, at time.Time) error
}
```

(A second result, `ok bool`, would have done as well.) Then we turned the
sentence into a test that takes any `Log` at all. A set of tests like this, for
everything that implements an interface, is a _conformance suite_. Ours is a
package of its own,
[`latetest`](./code/lessons/testing/late/latetest/latetest.go):

```go
// RunLog tests the logs that newLog makes. Each call must return an empty one.
func RunLog(t *testing.T, newLog func(*testing.T) late.Log) {
	...
	t.Run("never paged", func(t *testing.T) {
		at, err := newLog(t).Last(t.Context(), 1)
		if !errors.Is(err, late.ErrNever) {
			t.Errorf("Last(1) = %v, %v, want ErrNever", at, err)
		}
	})
	t.Run("the last page counts", func(t *testing.T) {
		...
	})
	t.Run("orders are kept apart", func(t *testing.T) {
		...
	})
}
```

Whoever implements `Log` calls it. For the fake that's one line, and for
Postgres one more:

```go
latetest.RunLog(t, func(*testing.T) late.Log { return fakeLog{} })
latetest.RunLog(t, func(t *testing.T) late.Log { return Log{newDatabase(t)} })
```

And this is what it has to say about the log from November:

```text
--- FAIL: TestOldLog (0.00s)
    --- FAIL: TestOldLog/never_paged (0.00s)
        latetest.go:33: Last(1) = 0001-01-01 00:00:00 +0000 UTC, <nil>,
        want ErrNever
```

```mermaid
flowchart LR
  accTitle: One suite for the fake and the real log
  accDescr: The suite latetest.RunLog runs against the log in memory and the log in Postgres. The tests of Watch use the log in memory, and the alarm in production uses the log in Postgres.
  S[latetest.RunLog] -->|checks| M[Log in memory]
  S -->|checks| P[Log in Postgres]
  T[Tests of Watch] -->|use| M
  A[Alarm in production] -->|uses| P
```

_Figure: The fast tests may trust the log in memory, because it passed the same
suite as the one in production._

The standard library does this too. If you write a file system, call
`fstest.TestFS`. For a log handler there is `slogtest` (Go 1.21).

A suite checks what somebody thought of. Exercise 5 has a case where our two
logs still disagree. And nobody needs a suite for `fakeQueue` or `fakePhone`,
which have no behavior to get wrong. We write one when a fake has rules of its
own. After [chapter 24](./architecture.md), Dispatch has several.

One run against a real Postgres, with one soup in it, would have found the bug
as well. [That test](./code/libs/friday/db/db_test.go) exists now, and against
the old loop it fails with the line from Friday's log. In November nobody missed
it, because everything was green.

## What the mock was told

Now for the test that let Friday through. A _mock_, as the libraries use the
word, is a stand-in that you program. You tell it which calls to expect and what
to answer. The usual way in Go is to generate one from the interface. Ines had
used `mockgen`, which belongs to gomock, and
[the test](./code/libs/friday/friday_test.go) looked like this:

```go
func TestLateOrderPages(t *testing.T) {
	w, m, now := newWatch(t, 10)
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)
	m.log.EXPECT().Last(gomock.Any(), soup.ID).Return(time.Time{}, nil)
	m.pager.EXPECT().Page(gomock.Any(), gomock.Any()).Return(nil)
	m.log.EXPECT().Record(gomock.Any(), soup.ID, now).Return(nil)

	if err := w.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
}
```

The second `EXPECT` is the bug. "If anyone asks for the last page about the
soup, say year 1, no error." It was true of the map. On Wednesday the map went
away, and the sentence stayed in the test.

```mermaid
flowchart LR
  accTitle: How a wrong belief passes its own test
  accDescr: The same belief about Last goes into the code of Check and into the mock. The test compares the two, and they agree. The log in Postgres is connected to neither.
  B[What we believed about Last] --> C[Check]
  B --> M[Mock]
  C --> T{Test: do they agree?}
  M --> T
  P[(Log in Postgres)] -.->|never asked| T
```

_Figure: The test compared a belief with itself._

A fake can hold a wrong belief just as well, as we saw. But a fake is one
implementation in one place, and a suite can test it. The answers of a mock are
scattered over the tests, one `Return` at a time. Three of Ines's tests had
their own copy of that line, and no suite can test a `Return`.

Mocks have a second price, and you pay it more often. We moved one check in the
loop, so that `Check` asks the log first and looks at the clock after that. The
texts that Tomasz gets are the same. The tests with fakes passed. The ones with
mocks:

```text
--- FAIL: TestFreshOrderIsLeftAlone (0.00s)
    friday.go:59: Unexpected call to *friday.MockLog.Last([... 1032018]) at
    ... because: there are no expected calls of the method "Last" ...
```

You can loosen this. With `.AnyTimes()` on a call to `Last`, that test accepts
both loops. But strict is what you get if you don't think about it, and then the
test describes how the code works. After the third such morning people fix the
test without reading it.

### If you want one anyway

The versions are those of 30 December 2026:

| Tool    | Version, released     | What it generates                                    |
| ------- | --------------------- | ---------------------------------------------------- |
| gomock  | 0.6.0, August 2025    | Expected calls, checked when the test ends           |
| mockery | 3.10.0, December 2026 | Mocks for testify, or in the style of moq            |
| moq     | 0.8.1, October 2026   | A struct with a function per method, and a call list |

For our three interfaces, gomock wrote 148 lines, moq 276, and mockery 369. The
fakes by hand have about thirty.

**moq** is the closest to a fake.[^moq] You fill in functions, and what they do
is ordinary Go. **mockery** covers a large code base from one configuration
file, and it can generate moq's style as well.[^mockery] **gomock** began at
Google, which stopped maintaining it in 2023. Uber took it over, so import
`go.uber.org/mock` and not the old `github.com/golang/mock`.[^gomock]

We use none of them. The honest argument for a generator is an interface with
thirty methods. I'd first ask why the code needs thirty, since a small interface
on the side of the caller is free in Go. If your team already has mocks
everywhere, leave them. Write a fake and a suite for the two or three interfaces
that hold data, and start with the one that hurt you last.

"But I have to check that the card is charged exactly once." So count the
charges in a fake, as `fakePhone` counts texts.

## testify, treated fairly

Sooner or later you'll join a project that uses testify, and somebody there will
have strong feelings about it. This is the same test twice, in our way and in
theirs:

```go
got, err := load("Quiet table", at)
if err != nil {
	t.Fatal(err)
}
if diff := cmp.Diff(want, got); diff != "" {
	t.Errorf("load (-want +got):\n%s", diff)
}
```

```go
got, err := load("Quiet table", at)
require.NoError(t, err)
assert.Equal(t, want, got)
```

Three lines instead of seven, and they read like a sentence. The output is good
as well. This is testify's, a little shortened, with the capital T that somebody
had lost:

```text
Error:   Not equal:
         expected: late.Order{ID:1032018, Restaurant:"Quiet Table", ...
         actual  : late.Order{ID:1032018, Restaurant:"Quiet table", ...

         Diff:
         ...
         - Restaurant: (string) (len=11) "Quiet Table",
         + Restaurant: (string) (len=11) "Quiet table",
```

There is also a helper for nearly everything: `ErrorIs`, `JSONEq`, `Eventually`
for things that take a moment. New colleagues know it already. Nobody has to
argue about how a message is written, and that counts for something in a team of
twenty.

What do you give up? `assert.Equal` compares with
`reflect.DeepEqual`.[^testify-equal] We loaded the soup with a ready time in CET
instead of UTC, the same moment. go-cmp was content. testify failed, with a diff
of thirty lines about the inside of a time zone. The order of the arguments
matters, and if you swap them, the failure lies to you about which value was
expected. And `assert` goes on after a failure while `require` stops. Use
`assert.NoError` where you meant `require.NoError`, and the next line may crash
on a nil pointer, on top of the error you wanted to see.

Its linter, testifylint, finds many of these mistakes, and the project itself
recommends it.[^testify] `suite`, with its setup methods, doesn't support
parallel tests.[^testify] `t.Run` and `t.Cleanup` do what it does without that
limit.

The Go wiki's page for reviewers of tests advises against assertion libraries
altogether.[^comments] The worry is that such a library stops at the first
problem, or leaves out what was right. `assert` does neither, as you've just
seen. The page's other complaint is that you end up learning a second small
language inside Go, and that one fits.

So, with version 1.12.1 of August 2026, my advice depends on what you have. In a
new project use `testing` and go-cmp. You learn nothing that isn't Go, and
comparisons follow your types. If the project uses testify, keep it. It is
maintained, it promises no breaking changes,[^testify] and a rewrite of working
tests helps no customer. Two styles in one repository are worse than either.

## A server that says no

Code that speaks HTTP needs a server in its tests, and `httptest` starts one.
[Chapter 17](./http-servers-and-clients.md) showed the two halves: a recorder
for handlers, a real server for clients. In a test, that server is just a fake
with a URL. This is the beginning of the `dispatchctl` test:

```go
var got []string
server := httptest.NewTestServer(t, http.HandlerFunc(
	func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got = append(got, r.Method+" "+r.URL.RequestURI()+" "+string(body))
		if r.URL.Path == "/offers/9/accept" {
			w.WriteHeader(http.StatusConflict)
			_, _ = io.WriteString(w, `{"error":"order was taken"}`)
			return
		}
		...
	}))
```

`NewTestServer` (Go 1.27) uses a network in memory and closes with the test, so
there's no port to be taken. Each row of the table runs a command line against
it. Then it compares the request that arrived, the exit code, and what was
printed:

```go
"server says no": {
	args: "offers accept --offer 9 --courier 212", code: exitFail,
	request: `POST /offers/9/accept {"courier_id":212}`,
	stderr:  "order was taken",
},
```

This row was worth more than the others. To hear this from a real `dispatchd`,
you'd need a database, an order, and two couriers on duty, one of whom has
already said yes. The fake refuses offer 9, always.

In a test of a client, look at the request as strictly as at the result. A fake
server that says 200 to everything is a mock with good manners. It would have
accepted `courierId` too.

The other side is less pretty. We can't test an order handler without a
database, because `API` holds the concrete `*Store`. Nobody noticed in December,
when the offers moved into Postgres. That's one reason for
[chapter 24](./architecture.md).

## A test that needs a database

A fake can't tell you whether your SQL is right, so the store is tested against
Postgres. How each test gets a schema of its own is in
[chapter 18](./databases.md). What's left is who runs these tests, and when.
They start with a build tag:

```go
//go:build integration
```

A plain `go test ./...` doesn't even compile the file. With a database at hand
you ask for it, in `code/dispatch-flat/`:

```sh
export DATABASE_URL="postgres://dispatch:dispatch@127.0.0.1:55433/dispatch"
GOWORK=off go test -race -count=1 -tags integration ./...
```

You'll see two other ways. A test can call `t.Skip` when `testing.Short()` is
true, and then `go test -short` leaves it out. That makes slow tests the
default, and it fits a test that is only slow. Or it can skip itself when
`DATABASE_URL` is empty. Don't do that one. One day the variable gets lost in
CI, all the database tests skip themselves, and the build is green and fast.
Ours call `t.Fatal` instead:

```text
--- FAIL: TestOffersExpire (0.00s)
    integration_test.go:133: set DATABASE_URL to run integration tests
```

The tag has a price. Your editor and `go vet` don't see a file whose tag is off,
so it can stop compiling without anybody noticing. Run
`go vet -tags integration ./...` in CI.

Where do they belong, next to the fast ones? People draw a pyramid and put a few
slow tests at the top. We measured ours. With the race detector on, all tests of
the service took 1.7 seconds without the database and 3.1 with it, the medians
of three runs. Half a second of the difference is a pause that one test makes on
purpose. The other four database tests need 0.22 seconds together. That leaves
about 0.7 seconds, which we haven't traced.

So the tag says what a test _needs_. It isn't there because the test is slow. If
Postgres is up on your machine, run everything, always. In CI, run everything on
every push. Use fakes where they make a case easy to set up, like a phone
without a signal, and use Postgres wherever the answer is decided by Postgres.
The handbook has more on
[how to divide the work](../../software-engineering/testing/testing-strategy.md).

A real database isn't enough by itself. One of our tests sends eight couriers
after the same order. We took out the row lock in `Accept` that lets only one of
them win, and the test still passed, forty times in a row. That was with
Postgres right on our machine. With a slower Postgres, in a container held to
one core, it failed in 32 runs out of 40. So a green run may only mean that the
couriers never met. [Chapter 24](./architecture.md) repairs that. When a test
guards something that matters, break the code on purpose. Take the lock out, and
see whether a test complains.

### One database per test

Emptying the tables between tests would be simpler than a schema for each. But
`go test ./...` can run the tests of several packages at the same time,[^gotest]
and one would empty the tables of the other. A test stores the soup, a test in
another package empties `orders`, and the first test reads its soup back and
finds nothing. Its code is right, and on the next run it may pass.

The other well-known trick wraps each test in a transaction and rolls it back.
It is quick, but our code begins its own transactions, on several connections.
The test with the eight couriers couldn't exist inside a single transaction.

A third way is a _template_. Postgres makes a new database by copying an
existing one,[^template] so you run your migrations once and copy the result.
That's a job for `TestMain`. If a package has a function with this name,
`go test` calls it instead of the tests, and the tests run when it says
`m.Run()`. From the
[tests of the Postgres log](./code/libs/latelog/latelog_test.go):

```go
func TestMain(m *testing.M) {
	if err := prepare(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "prepare the template:", err)
		os.Exit(1)
	}
	m.Run()
	_, err := admin.Exec(context.Background(), "DROP DATABASE "+template)
	...
}
```

`prepare` creates a database and the table in it. It also closes its connection,
because Postgres copies no database that somebody is connected to.[^template]
Each test then says `CREATE DATABASE … TEMPLATE …`. You'll often see
`os.Exit(m.Run())`, which skips every `defer` in the function. Since Go 1.15 it
is enough to return.[^go115]

I was sure that copying would be faster.
[`perdb`](./code/libs/latelog/perdb/main.go) creates, uses, and drops, 21 times
each way, with the schema of Dispatch. These are the medians of four runs, on an
Apple M4 Pro with Go 1.27.5 and Postgres 18:

| Each test gets                | Time        |
| ----------------------------- | ----------- |
| A schema, and runs migrations | 12 to 13 ms |
| A copy of a template          | 51 to 55 ms |

The copy is slower, probably because every database brings its own system
tables, while our one migration is short. So we stay with a schema per test.
When your migrations take longer than the copy, or need things that belong to a
whole database, change over.

Apart from that, be shy with `TestMain`. It is global state for tests, and
everything it sets up is shared. It's right for one expensive thing that nobody
changes.

We start Postgres with `docker compose up`, by hand or in CI. If your tests need
to start their own services, `testcontainers-go` (0.45.0, November 2026) can
start containers from inside the tests.[^testcontainers]

## What the percentage knows

_Coverage_ is the share of statements that ran during the tests. The go command
adds counters before it compiles the code.[^cover] Then `go test -cover` adds
them up:

```text
ok  	.../cmd/dispatchctl	0.384s	coverage: 72.0% of statements
ok  	.../internal/dispatch	0.435s	coverage: 26.3% of statements
```

With `-tags integration`, the second line says 66.3 percent. Most of that
package is SQL with some Go around it.

Ran is all it means. Delete every `t.Errorf` from a test file, and the
percentage stays where it was. So a high number proves little. Martin Fowler
calls coverage useful for finding code that isn't tested, and of little use as a
statement of how good the tests are.[^fowler]

Then use it to find things. Make a profile, and look at what is red:

```sh
go test -coverprofile=cover.out ./...
go tool cover -html=cover.out
```

Do it for the change you're about to merge, and ask one question about each red
block: what happens if this line runs? If you can answer that, move on. We don't
test every `return err`, and I wouldn't ask you to. But on Wednesday, somebody
might have said "the last page isn't found, that's every new order".

We have no minimum in CI. A target of 80 gets you 80, and the lines that people
cover to reach it are the easy ones.

A package only counts its own tests. If the tests in `app` exercise `store`, add
`-coverpkg=./...`, and `store` gets the credit.

### Coverage of a running program

Nobody writes a test for `main`, and yet somebody starts the server every day.
Since Go 1.20 a whole program can be built with counters inside.[^buildcover] In
`dispatch-flat/`, with Postgres up and `GOWORK=off`:

```sh
go build -cover -o bin/ ./cmd/dispatchd ./cmd/dispatchctl
mkdir cov
export GOCOVERDIR=cov
bin/dispatchd &
sleep 1
bin/dispatchctl shifts list
bin/dispatchctl payouts show --week 2027-01-04
kill %1; wait
go tool covdata percent -i=cov
```

```text
	.../cmd/dispatchctl		coverage: 51.0% of statements
	.../cmd/dispatchd		coverage: 77.5% of statements
	.../internal/config		coverage: 55.2% of statements
	.../internal/dispatch		coverage: 17.1% of statements
	.../internal/telemetry		coverage: 81.8% of statements
```

Two commands and a clean stop have run more than three quarters of the server's
`main`, starting and shutting down included. Each program writes its file when
it ends, from `os.Exit` or by returning from `main`. After a panic, the data is
lost.[^buildcover] After `kill -9` it is too, so if the numbers are missing, see
how your script stops the server.

We do this now and then, with the list of commands that support uses. What stays
red in `dispatchctl` is either untested or unused, and it's nice to know which.

## Passed, an hour ago

Run a passing test twice, and the second time it doesn't run:

```text
ok  	example.com/lessons/testing/late	(cached)
```

The go command remembers successful results. It uses them again if the code and
the flags are the same. The environment variables that the test read have to
match too, and so do the files that it opened inside the module.[^gotest] That's
safe for a pure function, and it makes `go test ./...` bearable in a large
repository.

It knows nothing about the rest of the world. We ran Dispatch's integration
tests, dropped the entire database, and ran them again:

```sh
$ GOWORK=off go test -tags integration ./internal/dispatch
ok  	example.com/dispatch/internal/dispatch	1.175s
$ # here we dropped the database
$ GOWORK=off go test -tags integration ./internal/dispatch
ok  	example.com/dispatch/internal/dispatch	(cached)
$ GOWORK=off go test -count=1 -tags integration ./internal/dispatch
--- FAIL: TestExactlyOneCourierWins (0.01s)
...
        	... FATAL: database "ch21" does not exist (SQLSTATE 3D000)
```

The URL hadn't changed, so for the cache nothing had. `-count=1` switches it
off, and it belongs in every command that tests against something outside of the
process. Results are only cached when you name packages, as in `./...` or `.`. A
bare `go test` always runs.

## One in eighty

A _flaky test_ passes and fails on the same code. When a build is red, someone
presses "run again", it's green, and everybody has learned something bad.

Ours was about the escalation. If an order has waited for half an hour, the
alarm pages two people at once, Tomasz and Marit, who answers for the couriers.
`PageAll` starts a goroutine for each, and returns the names in the order in
which the pages went out:

```go
func TestPageAll(t *testing.T) {
	got := PageAll([]string{"Marit", "Tomasz"}, func(string) {})
	if want := []string{"Tomasz", "Marit"}; !slices.Equal(got, want) {
		t.Errorf("PageAll = %q, want %q", got, want)
	}
}
```

Look at the expected value. Somebody had run the function, seen Tomasz first,
and written that down. (The goroutine started last often runs first.) To find
out how often a test fails, run it many times. In `code/lessons/`:

```sh
go test -tags broken -run TestPageAll -count=10000 ./testing/flaky
```

| Ten thousand runs, with | Failures       |
| ----------------------- | -------------- |
| One core                | 0 or 1         |
| Four cores              | 0 to 142       |
| Four cores and `-race`  | 3,655 to 5,024 |

These are the ranges of several rounds. On our machine it was usually one run in
a hundred or a few hundred, and one in eighty on the first day. That's right for
ruining a week. You'll run the test ten times at your desk and call it fine. At
one failure in a hundred, all ten runs pass nine times out of ten. CI has worse
luck. With forty tests like that, all of them pass in about 67 builds of a
hundred (0.99^40 is 0.67). So about a third of all builds are red for no reason.
The race detector slows the program down and shakes up its timing, so it is
worth trying first. One core hides the problem almost completely, and your CI
may be a machine with one core.

Now decide who is wrong. The function promised the order in which pages went
out, and with two goroutines that's any order. The test asked for more than the
function promises, so the test changes:

```go
want := []string{"Marit", "Tomasz"}
got := PageAll(want, func(string) {})
anyOrder := cmpopts.SortSlices(func(a, b string) bool { return a < b })
if diff := cmp.Diff(want, got, anyOrder); diff != "" {
```

It has passed 2,000 times in a row with `-race`. If the code _had_ promised an
order, the test would have found a bug, and pressing "run again" would have
shipped it. Google looked at tests that passed and then failed after a submit.
About 84 percent of those switches involved a flaky test.[^google] With odds
like that, nobody believes a red build any more.

The other causes are few. A test that depends on an earlier one fails when it
runs alone. `-shuffle=on` finds those, and it prints the seed, so that you can
repeat the order. Two tests that share a port, a file, or a row fail when they
meet. A test that sleeps for 50 milliseconds and hopes will fail on a busy
machine. [Chapter 22](./fuzzing-benchmarks-synctest.md) replaces the hoping with
a clock that you control.

Don't let CI repeat failed tests on its own. If you can't fix one today, skip it
with `t.Skip` and the number of an issue, and give the issue an owner and a
date. There's more on
[flaky tests](../../software-engineering/testing/flaky-tests.md) in the
handbook.

## What we run, and when

While you write a function, run its test alone. Before you commit, run
everything that needs no setup:

```sh
go test ./...
```

On every push, CI starts a Postgres and runs this:

```sh
go vet -tags integration ./...
go test -race -shuffle=on -count=1 -tags integration ./...
```

At night the same command runs with `-count=20`, to find the flaky ones before
they find us. Fuzzing and benchmarks need a different kind of patience. Both are
in [chapter 22](./fuzzing-benchmarks-synctest.md).

The repaired alarm went out on Saturday, with the fake, the suite, and the
sentence about `ErrNever`. Tomasz got three texts that evening. On Monday he
asked if ten minutes could be twelve.

## Cheat sheet

| Situation                              | Do this                                                    |
| -------------------------------------- | ---------------------------------------------------------- |
| Report a failure                       | `t.Errorf("f(%v) = %v, want %v", …)`, `t.Fatal` for setup  |
| Many inputs, one body                  | A table and `t.Run`                                        |
| The body needs an `if` per kind of row | Separate tests                                             |
| Run one case                           | `go test -run '^TestX$/name' ./pkg`                        |
| Clean up from a helper                 | `t.Cleanup`, with a context other than `t.Context()`       |
| See the log of a failed test only      | `slog.NewTextHandler(t.Output(), nil)`                     |
| Compare structs, slices, maps          | `cmp.Diff(want, got)`                                      |
| Compare a page of output               | A golden file, `-update`, and a reader                     |
| Replace a dependency                   | A fake by hand, on a small interface of your own           |
| Trust the fake                         | One suite for the fake and the real thing                  |
| Test SQL                               | A real Postgres, a schema per test, `-tags integration`    |
| Find untested code                     | `go test -coverprofile=c.out`, `go tool cover -html=c.out` |
| Coverage of a program                  | `go build -cover`, `GOCOVERDIR`, `go tool covdata percent` |
| Ignore the cache                       | `-count=1`                                                 |
| Hunt a flaky test                      | `-race -count=1000`, `-shuffle=on`, `-cpu 1,4`             |

## Self-check

1. The tests with mocks ran 17 of 18 statements. Would 18 of 18 have caught
   Friday's bug?
2. A parallel subtest finds that its parent's temporary file is already closed.
   Why, and why does `t.Cleanup` help where `defer` didn't?
3. Our fake returned the right error, and we still wrote a suite for it. What
   does the suite protect against that the fake's correctness today doesn't?
4. Why do our integration tests fail when `DATABASE_URL` is missing? When would
   you prefer `t.Skip`?
5. Your colleague's integration test passes in 0 seconds on her machine and
   fails in CI. What do you ask her to run?
6. A test fails once in a hundred runs. What makes you suspect the code, and
   what makes you suspect the test?

## Exercises

Solutions are in [appendix A](./solutions.md). The code is in
[`lessons/testing`](./code/lessons/testing/late/late.go).

1. **Easy.** The clocks of the restaurant and the server differ, and `waited`
   gets minus three minutes. What does it write? Decide what it should write,
   and add rows for that and for zero.
2. **Easy.** This test passes on the repaired alarm. It also passed on the one
   from Friday. Name the two reasons, and repair it.

   ```go
   func TestSilence(t *testing.T) {
   	phone := &fakePhone{}
   	w := late.Watch{
   		Queue: fakeQueue{soup}, Log: fakeLog{}, Pager: phone,
   		Now: func() time.Time { return soup.ReadyAt.Add(20 * time.Minute) },
   	}
   	w.Check(t.Context())
   	w.Check(t.Context())
   	for i, text := range phone.texts {
   		if i > 0 {
   			t.Errorf("paged again: %q", text)
   		}
   	}
   }
   ```

3. **Medium.** Two copies of the alarm run at once. This test passes nearly
   always. Find three mistakes in it and repair them. Run the repaired test many
   times with `-race`, and it fails about half the time. Which side is wrong?

   ```go
   func TestTwoWatches(t *testing.T) {
   	phone, log := &fakePhone{}, fakeLog{}
   	for range 2 {
   		go func() {
   			w := late.Watch{
   				Queue: fakeQueue{soup}, Log: log, Pager: phone,
   				Now: func() time.Time { return soup.ReadyAt.Add(time.Hour) },
   			}
   			if err := w.Check(t.Context()); err != nil {
   				t.Fatal(err)
   			}
   		}()
   	}
   	if len(phone.texts) > 1 {
   		t.Errorf("%d texts, want 1", len(phone.texts))
   	}
   }
   ```

4. **Medium.** One order whose log entry can't be read still keeps `Check` from
   looking at the orders after it. Write a test for that first, with a `Log`
   that fails for one order. Then repair `Check`.
5. **Medium.** Two pages about one order can be recorded in the wrong order. Add
   a case to `RunLog` that records an older time after a newer one. Which of the
   two logs fails, and which would you change?
6. **Easy.** Nobody waited on Monday. Add a golden file for a quiet evening,
   read it, and decide whether you'd send it.
7. **Medium.** Merge the coverage of the running programs with that of the unit
   tests of `dispatchctl`. You need `-args -test.gocoverdir=…`, with the full
   path of a directory that exists.
8. **Hard.** `Check` sends the page first and records it after that. Say what
   Tomasz sees if the recording fails, and what he'd see if the two were
   swapped. Decide, and write the test that keeps someone from swapping them.

## Sources

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    section "Vet", 2025.

[^faq]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#testing_framework),
    "Where is my favorite helper function for testing?", go.dev.

[^testing]:
    The Go Authors, [_testing_](https://pkg.go.dev/testing), methods `FailNow`,
    `Context`, `Cleanup`, and `Parallel`, Go 1.27 documentation.

[^artifacts]:
    The Go Authors, function `makeArtifactDir` in
    [`testing.go`](https://github.com/golang/go/blob/go1.27.5/src/testing/testing.go),
    Go 1.27.5 source, 2026.

[^gotest]:
    The Go Authors, [_go command_](https://pkg.go.dev/cmd/go#hdr-Test_packages),
    sections "Test packages" and "Testing flags", Go 1.27 documentation.

[^uber-parallel]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#parallel-tests),
    section "Parallel Tests".

[^loopvar]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22),
    section "Changes to the language", 2024.

[^gocmp]:
    The Go Authors,
    [_cmp_](https://pkg.go.dev/github.com/google/go-cmp@v0.7.0/cmp), go-cmp
    0.7.0 documentation, 2025.

[^uber-table]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-unnecessary-complexity-in-table-tests),
    section "Avoid Unnecessary Complexity in Table Tests".

[^gomock]:
    Uber, [_gomock_](https://github.com/uber-go/mock/tree/v0.6.0), version
    0.6.0, 2025, and the notice of June 2023 in the archived
    [golang/mock](https://github.com/golang/mock).

[^mockery]:
    Landon Clipp and contributors,
    [_mockery_](https://vektra.github.io/mockery/latest/template/), pages
    "Templates" and
    [Configuration](https://vektra.github.io/mockery/latest/configuration/),
    read on 30 December 2026.

[^moq]:
    Mat Ryer and contributors,
    [_moq_](https://github.com/matryer/moq/tree/v0.8.1), version 0.8.1, 2026.

[^testify]:
    testify contributors,
    [_testify_](https://github.com/stretchr/testify/tree/v1.12.1), README of
    version 1.12.1, 2026.

[^testify-equal]:
    testify contributors,
    [_assertions.go_](https://github.com/stretchr/testify/blob/v1.12.1/assert/assertions.go),
    function `ObjectsAreEqual`, version 1.12.1, 2026.

[^comments]:
    Go Wiki,
    [_Go Test Comments_](https://go.dev/wiki/TestComments#assert-libraries),
    section "Assert Libraries".

[^go115]:
    The Go Authors, [_Go 1.15 Release Notes_](https://go.dev/doc/go1.15),
    section "testing", 2020.

[^template]:
    PostgreSQL Global Development Group,
    [_Template Databases_](https://www.postgresql.org/docs/18/manage-ag-templatedbs.html),
    PostgreSQL 18 documentation.

[^equate]:
    The Go Authors,
    [_equate.go_](https://github.com/google/go-cmp/blob/v0.7.0/cmp/cmpopts/equate.go),
    function `EquateComparable`, go-cmp 0.7.0, 2025. See also the contract on
    [`money.Amount`](./code/money/amount.go).

[^cover]:
    Rob Pike, [_The cover story_](https://go.dev/blog/cover), The Go Blog, 2013.

[^testcontainers]:
    testcontainers contributors,
    [_Testcontainers for Go_](https://golang.testcontainers.org/), read on 30
    December 2026.

[^fowler]:
    Martin Fowler,
    [_Test Coverage_](https://martinfowler.com/bliki/TestCoverage.html), 2012.

[^buildcover]:
    The Go Authors,
    [_Coverage profiling support for integration tests_](https://go.dev/doc/build-cover),
    go.dev.

[^google]:
    John Micco,
    [_Flaky Tests at Google and How We Mitigate Them_](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html),
    Google Testing Blog, 2016.

## Further reading

- The wiki page _Go Test Comments_, cited above. It is what a strict reviewer
  would write next to your test, collected on one page.
- Marcel van Lohuizen,
  [_Using Subtests and Sub-benchmarks_](https://go.dev/blog/subtests), The Go
  Blog, 2016. It explains how parallel subtests are grouped, for the day when
  you need a cleanup in between.
- Martin Fowler,
  [_Mocks Aren't Stubs_](https://martinfowler.com/articles/mocksArentStubs.html), 2007.
  The argument between testing results and testing calls, by somebody who gives
  both sides their due.
- The source of [`slogtest`](https://pkg.go.dev/testing/slogtest). It is a
  conformance suite for people who will never meet its author, and it explains
  each failure to them.
