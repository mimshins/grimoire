---
title: Solutions
summary: Answers to every self-check and exercise, chapter by chapter.
type: appendix
status: reviewed
tags: [go, exercises]
last-verified: 2026-12-30
chapter: A
---

# Solutions

There is usually more than one good answer. If yours differs and passes the same
tests, compare which of the two you'd rather find in a year. If it doesn't, one
of us has overlooked something, and it's worth finding out who.

The code runs with Go 1.27.5. Where a solution names a file under `code/`, the
whole of it is there, with its test. Times and sizes are from an Apple M4 Pro,
and yours will be others.

## Chapter 0: The premise and the setup

The questions are in [chapter 0](./premise-and-setup.md#self-check).

### Self-check

1. It is a dependency like any other: code by people you have never met, with
   bugs of its own. You update it whenever you update Go. We prefer it because
   its authors promise not to break you, because it arrives with the compiler
   you need anyway, and because it brings nobody else along.
2. The file contains your program, the packages it uses, and the Go runtime,
   which holds the garbage collector and the scheduler. A program that prints
   one word is 1.8 MB on our machine, and that is mostly the runtime. The rest
   are the packages we import and what they import, above all `net/http`, which
   brings TLS and HTTP/2 along.
3. The `go` command downloads the toolchain that the project asks for, keeps it
   in its cache, and runs your test with it. The one you installed stays as it
   is.
4. `rides[id]` would have been the shared object, so the first request would
   have stored a `minutes` in it for good. You would notice when Wim moves: the
   meters change, and some other piece of code reads the old minutes.

### Exercises

1. It answers `{"courier":"Aya","meters":0,"minutes":0}`. That is correct
   arithmetic and a poor thing to tell a hungry person. "At your door" is a
   different state, and a number can't say it.
2. `GOOS=windows GOARCH=amd64 go build ./start` writes `start.exe`.
3. It deletes `Content-Length`, sets `Content-Type` to plain text, and sets
   `X-Content-Type-Options` to `nosniff`. It doesn't end the request, so the
   caller has to `return`. `go doc net/http.Error` says all of this.
4. Bram gets a 404 with two answers in it, the message and then the JSON of an
   empty ride:

   ```text
   no such order
   {"courier":"","meters":0,"minutes":0}
   ```

   `http.Error` wrote the status and the first line. Nothing stopped the
   function, so it went on with the zero value of `ride`. The status can't be
   changed once it is sent.

5. A customer who types a letter into the number has asked for order 0 and gets
   no hint, because the error from `Atoi` is dropped. A customer whose order
   isn't in the map is told that an unnamed courier is 0 minutes away, because
   the missing key was never checked. Both wrong answers come with status 200,
   so no monitoring will notice either.

   The other two are for developers. An answer that failed halfway leaves no
   trace, since the error of `MarshalWrite` is dropped as well. And the
   `Content-Type` line is gone, so the JSON goes out as `text/plain`, and some
   clients will refuse to parse it. The version in the chapter repairs all four.

6. Read it once in `main`, and refuse to start when it is there and wrong. A
   server that starts with a speed nobody chose is worse than one that doesn't
   start:

   ```go
   func speed(value string) (int, error) {
   	if value == "" {
   		return 250, nil
   	}
   	n, err := strconv.Atoi(value)
   	if err != nil || n <= 0 {
   		return 0, fmt.Errorf("METERS_PER_MINUTE is %q, want a number above 0", value)
   	}
   	return n, nil
   }
   ```

   A missing value means our usual 250. `main` calls
   `speed(os.Getenv("METERS_PER_MINUTE"))` and ends with `log.Fatal` on an
   error. `minutes` gets the number as a second parameter and no longer uses the
   constant.

   With a speed of 0, `minutes` would divide by zero and panic on the first
   request. The test belongs to `speed`, because that is where a bad value can
   still be refused:

   ```go
   func TestSpeed(t *testing.T) {
   	for _, value := range []string{"0", "-5", "fast"} {
   		if n, err := speed(value); err == nil {
   			t.Errorf("speed(%q) = %d, want an error", value, n)
   		}
   	}
   	if n, err := speed(""); n != 250 || err != nil {
   		t.Errorf("speed(\"\") = %d, %v, want 250", n, err)
   	}
   }
   ```

## Chapter 1: Values, types and control flow

The questions are in [chapter 1](./values-types-control-flow.md#self-check).

### Self-check

1. Any courier who accepted some offers and refused others shows it, and 34 of
   40 will do. Couriers who accepted everything hide it, because the division
   gives exactly 1. A courier who accepted nothing hides it too, since 0 is
   correct for him. Test the middle, and then a courier with no offers at all.
2. The constant 30 has no type yet, so it becomes a `time.Duration` next to
   `time.Second`. `seconds` is an `int` and stays one. In `time.Sleep(30)` the
   constant becomes a `Duration` just as willingly, and 30 of those are 30
   nanoseconds.
3. The shift had already wrapped when `min` saw it, and a negative number is
   smaller than any limit. `max(0, …)` would turn minus forty years into 0. The
   log would look nicer, and the worker would send exactly as fast, because
   `time.Sleep` returns at once for both. The number has to be limited before
   the shift.
4. Look for a closure or a pointer that holds a loop variable, first of all in
   subtests that call `t.Parallel`. The loops changed meaning at 1.22. The test
   is the likelier culprit: it may have checked its last case several times, and
   now it checks all of them for the first time.
5. He is right about things that have happened, and about periods between them.
   An appointment is different. "Every Sunday at five" is a time on a wall in a
   city, so it needs the name of the zone, and calendar work has to be done
   there.

### Exercises

1. `3 3.5 -3 1`. The second has a float in it, so the untyped 7 becomes one as
   well. The third is cut toward zero, and the last takes its sign from the 7.
2. We treat it as a clock, so it wraps in both directions. The `+ day` is there
   for the negative remainder:

   ```go
   func clock(minutes int) string {
   	const day = 24 * 60
   	minutes = (minutes%day + day) % day
   	return fmt.Sprintf("%02d:%02d", minutes/60, minutes%60)
   }
   ```

   `clock(-5)` is `23:55`, and `clock(1500)` is `01:00`. If you wanted a period
   and not a clock, 25:00 is a fair answer too, as long as you chose it.

3. The blank name takes the place where `iota` is 0:

   ```go
   const (
   	_  = 1 << (10 * iota)
   	KB
   	MB
   	GB
   	TB
   	PB
   	EB
   	ZB
   	YB
   )
   ```

   All of them compile, and so does `YB / ZB`, which is 1024. Untyped constants
   have room. The compiler objects when one has to become a value that can't
   hold it, for example in `fmt.Println(YB)`:

   ```text
   cannot use YB (untyped int constant 1208925819614629174706176) as int
     value in argument to fmt.Println (overflows)
   ```

4. Two parentheses are missing: `defer timed("payout")()`. Go evaluates what is
   needed for the deferred call right away. With the second pair, the deferred
   call is the closure, so `timed` runs at once and starts the clock. Without
   it, the deferred call is `timed` itself. It runs when the payout is over,
   prints `payout started`, and returns a closure that nobody calls.
5. The `err :=` inside the loop is a second variable, so the function returns
   the outer one, which is always nil. The pause is a bare `int` that ends up as
   nanoseconds. And `pause << i` has no limit, so it overflows after enough
   attempts:

   ```go
   func retry(attempts int, pause time.Duration, send func() error) error {
   	var err error
   	for i := range attempts {
   		if i > 0 {
   			time.Sleep(min(pause<<min(i-1, 9), 5*time.Minute))
   		}
   		if err = send(); err == nil {
   			return nil
   		}
   	}
   	return err
   }
   ```

   Moving the pause to the front also saves the wait after the last attempt,
   when nothing follows. In production you'd see the second bug on a graph. The
   first one reports success for every message that was never sent, and you'd
   hear about it from a customer.

6. Find the first Monday once, and count from there with `AddDate`:

   ```go
   func mondays(from time.Time, n int) []time.Time {
   	year, month, day := from.Date()
   	ahead := (int(time.Monday-from.Weekday()) + 7) % 7
   	next := time.Date(year, month, day+ahead, 9, 0, 0, 0, from.Location())
   	if !next.After(from) {
   		next = next.AddDate(0, 0, 7)
   	}
   	var all []time.Time
   	for i := range n {
   		all = append(all, next.AddDate(0, 0, 7*i))
   	}
   	return all
   }
   ```

   `time.Date` accepts day 34 of March and turns it into 3 April, which saves an
   `if`. From 24 October 2027 this gives 25 October in summer time and 1
   November in winter time, both at 09:00. A version with
   `Add(7 * 24 * time.Hour)` says 08:00 for the second. In spring it errs the
   other way: a week after 22 March at 09:00, it says 10:00.

7. Each field needs a third state, and nil is it:

   ```go
   type change struct {
   	Note *string // nil: leave it. Empty: remove it.
   	Tip  *int64  // nil: leave it
   }
   ```

   `change{Note: new("")}` removes the note and doesn't mention the tip. How
   this looks in JSON, where "missing" and `null` are two different things, is a
   question for [chapter 16](./json-and-encodings.md).

8. Divide the product again and see if you get back what you started with:

   ```go
   func mul(a, b int64) (int64, bool) {
   	if a == 0 || b == 0 {
   		return 0, true
   	}
   	if a == math.MinInt64 && b == -1 {
   		return a, false
   	}
   	product := a * b
   	return product, product/b == a
   }
   ```

   There is one more negative `int64` than there are positive ones, so
   `math.MinInt64` times -1 has no place to go and wraps to itself. Dividing by
   -1 overflows in the same way, and the specification says that the result is
   again `math.MinInt64`. Two mistakes cancel out, and the check is satisfied.
   In the other order we divide by `math.MinInt64`, get 1, and notice. We
   compared the function with `math/big` for all pairs of thirteen awkward
   numbers.

## Chapter 2: Slices, maps and strings

The questions are in [chapter 2](./slices-maps-strings.md#self-check).

### Self-check

1. It changes `s[2]` whenever `s` has a third element. `a` has the length 2 and
   the capacity of `s`, so `append` finds room and writes into the shared array.
   It leaves the array alone only when `a` has no room behind its two elements,
   because then `append` moves to a new one. You can force that with
   `a := s[:2:2]`.
2. A list written out by hand has exactly as many places as names. The bug needs
   a spare one. The test and production differed in the capacity, which neither
   of them printed.
3. `m["x"]++` is short for reading the value, adding one, and storing it back,
   and a map can do that. `m["x"].Count++` would have to change a piece of a
   value inside the map, and the map might move that value at any time.
4. Add it if the 20 bytes are kept, in a cache or a struct, because they hold
   the whole file in memory. Leave it out if the caller looks at them and
   forgets them.
5. It returns 2, the number of bytes. That is the right answer to "how much room
   does it take?" and the wrong one to "how many letters is it?".

### Exercises

1. Sorting changes the argument, so work on a copy. `Compact` only removes
   neighbors that are equal, which is why the sorting comes first.

   ```go
   func Unique(names []string) []string {
   	out := slices.Clone(names)
   	slices.Sort(out)
   	return slices.Compact(out)
   }
   ```

2. Split wherever there is neither a letter nor a digit, or `bell,` and `bell.`
   become two words. The order of a map is random, so sort the keys by what they
   map to:

   ```go
   count := map[string]int{}
   separator := func(r rune) bool {
   	return !unicode.IsLetter(r) && !unicode.IsDigit(r)
   }
   for word := range strings.FieldsFuncSeq(strings.ToLower(note), separator) {
   	count[word]++
   }
   words := slices.SortedFunc(maps.Keys(count), func(a, b string) int {
   	return cmp.Or(cmp.Compare(count[b], count[a]), cmp.Compare(a, b))
   })
   for _, word := range words {
   	fmt.Println(count[word], word)
   }
   ```

   `strings.FieldsFuncSeq` came with Go 1.24. This splits "don't" in two. If
   that matters, let the apostrophe through.

3. It prints `[0 0 0 1] 4`. `make([]int, 3)` holds three zeros, and `append`
   adds a fourth element behind them. The author probably wanted
   `make([]int, 0, 3)`.
4. `all[:0]` is an empty view of the caller's array, with all of its capacity.
   Each `append` overwrites a courier from the front. If Aya is busy and Wim is
   free, the caller's list now starts with Wim and has him twice. The first
   repair starts from nothing:

   ```go
   func free(all []courier) []courier {
   	var out []courier
   	for _, c := range all {
   		if !c.Busy {
   			out = append(out, c)
   		}
   	}
   	return out
   }
   ```

   The second filters a copy:

   ```go
   func free(all []courier) []courier {
   	return slices.DeleteFunc(slices.Clone(all), func(c courier) bool {
   		return c.Busy
   	})
   }
   ```

   Without the `Clone` it would work in place again. That's fine when the caller
   expects it and uses only the result.

5. Cut three times. The third one must find nothing:

   ```go
   func parse(report string) (id int, lat, lng float64, err error) {
   	idText, rest, ok1 := strings.Cut(report, ";")
   	latText, rest, ok2 := strings.Cut(rest, ";")
   	lngText, _, extra := strings.Cut(rest, ";")
   	if !ok1 || !ok2 || extra {
   		return 0, 0, 0, fmt.Errorf("report %q does not have three parts", report)
   	}
   	if id, err = strconv.Atoi(idText); err != nil {
   		return 0, 0, 0, err
   	}
   	if lat, err = strconv.ParseFloat(latText, 64); err != nil {
   		return 0, 0, 0, err
   	}
   	lng, err = strconv.ParseFloat(lngText, 64)
   	return id, lat, lng, err
   }
   ```

   It isn't finished. `ParseFloat` accepts `NaN` and `Inf`, so `212;NaN;Inf`
   gets through, and before you save a position you should check that it is on
   Earth.

6. One map groups, one sort orders the zones, and one sort orders each group:

   ```go
   byZone := map[string][]courier{}
   for _, c := range couriers {
   	byZone[c.Zone] = append(byZone[c.Zone], c)
   }
   for _, zone := range slices.Sorted(maps.Keys(byZone)) {
   	slices.SortFunc(byZone[zone], func(a, b courier) int {
   		return cmp.Compare(a.Meters, b.Meters)
   	})
   	for _, c := range byZone[zone] {
   		fmt.Println(zone, c.Name, c.Meters)
   	}
   }
   ```

7. The test first. The interesting limits are the ones around the length of the
   text, and the ones where nothing fits:

   ```go
   func TestShorten(t *testing.T) {
   	want := map[int]string{
   		-1: "", 0: "", 1: "…", 2: "K…", 5: "Küne…", 6: "Künefe", 7: "Künefe",
   	}
   	for n, want := range want {
   		if got := Shorten("Künefe", n); got != want {
   			t.Errorf("Shorten(Künefe, %d) = %q, want %q", n, got, want)
   		}
   	}
   }
   ```

   Then remember where to cut before you know whether you have to. The position
   of character `n-1` is where the `…` goes, and reaching character `n` proves
   that the text is too long.

   ```go
   func Shorten(s string, n int) string {
   	if n <= 0 {
   		return ""
   	}
   	cut, seen := 0, 0
   	for i := range s {
   		if seen == n-1 {
   			cut = i
   		}
   		if seen == n {
   			return s[:cut] + "…"
   		}
   		seen++
   	}
   	return s
   }
   ```

8. `p[1:]` moves the start of the view forward, and the place in front of it is
   lost. The slice still holds 100 positions, but its room at the end shrinks by
   one with every report. When none is left, `append` allocates an array of
   about twice the size and copies the 100 positions over. For a moment both
   exist, and then the collector frees the old one. That is the jump and the
   fall. A ring uses the same 100 places forever:

   ```go
   type track struct {
   	last [100]position
   	next int
   	full bool
   }

   func (t *track) add(p position) {
   	t.last[t.next] = p
   	t.next = (t.next + 1) % len(t.last)
   	t.full = t.full || t.next == 0
   }

   func (t *track) oldestFirst() []position {
   	if !t.full {
   		return slices.Clone(t.last[:t.next])
   	}
   	return slices.Concat(t.last[t.next:], t.last[:t.next])
   }
   ```

   Store it as `map[int]*track`, so that `add` can change it in place. If this
   is too much code for you, make each slice with a capacity of 100. Once it is
   full, `copy(p, p[1:])` and then `p[99] = pos` allocates nothing either. It
   moves 99 positions for every report, and at this size you won't notice.

## Chapter 3: Structs, methods and interfaces

The questions are in [chapter 3](./structs-methods-interfaces.md#self-check).

### Self-check

1. `startShift` returns an `error`, which is a pair of a type and a value. If
   `check` returns `*RuleError`, the `return` has to build that pair, and it
   fills in the type even when the pointer is nil. If `check` returns `error`,
   the pair already exists and is empty, and it is passed on as it is.
2. A pointer method needs an address. An element of a slice has one, because it
   sits in the backing array. A map may move its values when it grows, so Go
   doesn't give out the address of an element.
3. `Notice` is a method of `Courier`, and its receiver is the `Courier` inside
   the `VanCourier`. Nothing in there points to the outer struct. `Courier`
   would have to be told about the vehicle, with a field or an interface value.
   Then the field does the whole job, and the second type has none left.
4. In each of the three packages, next to the code that calls the method. You
   end up with three interfaces of one method each, and the payment provider has
   never heard of any of them. If two turn out identical, that's fine. A shared
   package for them would tie together three packages that have nothing else in
   common.
5. `Accepted` becomes 0, and every number in the database now means another
   state. Nothing fails to compile and nothing crashes. You notice when a person
   looks at an old offer and remembers it differently.

### Exercises

1. The first doesn't compile: `cannot call pointer method End on types.Shift`. A
   literal is a value without an address. The other three do. `&Shift{}` is a
   pointer already. `String` has a value receiver, so it works on a `Position`
   and on a `*Position`, and both satisfy `fmt.Stringer`.
2. Zero is "unknown", and the last line catches the rest:

   ```go
   type ShiftState int

   const (
   	ShiftUnknown ShiftState = iota
   	ShiftPlanned
   	ShiftRunning
   	ShiftEnded
   )

   func (s ShiftState) String() string {
   	switch s {
   	case ShiftUnknown:
   		return "unknown"
   	case ShiftPlanned:
   		return "planned"
   	case ShiftRunning:
   		return "running"
   	case ShiftEnded:
   		return "ended"
   	}
   	return fmt.Sprintf("ShiftState(%d)", int(s))
   }
   ```

   `ShiftState(9)` prints as `ShiftState(9)`. That tells you which type to look
   at and which number got in.

3. It prints `52.0907,5.1214`. `p.String` without parentheses is a function
   value, and it takes its receiver with it. The receiver is a value, so it was
   copied on that line. What happens to `p` afterwards doesn't reach the copy.
   With a pointer receiver, it would have printed the zeros.
4. `client` is a nil `*sms.Client`. `NewService` takes a `Texter`, so the call
   wraps it in an interface that has a type and no value. That interface isn't
   nil, the `if` lets it through, and `Text` crashes on the first field it
   reads. It's Nil again, coming in through a parameter this time. Let the
   variable have the interface type, and assign to it only when there is
   something to assign:

   ```go
   var texts Texter
   if modem != nil {
   	texts = sms.NewClient(modem)
   }
   offers := NewService(texts)
   ```

   A better design needs no `if` in `Send` at all. Give the laptop a `Texter`
   that writes to the log, and let `NewService` refuse a nil.

5. Before, `Position` was the only embedded type with a `String` method. The
   method was promoted, and a report printed as `52.0907,5.1214`. Now there are
   two at the same depth. Go promotes neither, `Report` has no `String` method,
   and `fmt` prints the fields: `{52.0907,5.1214 phone 0612 212}`. The compiler
   would only have complained about code that calls `r.String()` or needs a
   `fmt.Stringer`.

   Give both fields a name, so that nothing is promoted:

   ```go
   type Report struct {
   	Position Position
   	Phone    Phone
   	Courier  int
   }
   ```

   `%+v` then prints `{Position:52.0907,5.1214 Phone:phone 0612 Courier:212}`. A
   `String` method on `Report` itself works as well, since the shallowest one
   wins.

6. The fake counts down, and the test looks for the number in the message:

   ```go
   var errNoCredit = errors.New("no credit")

   type meteredTexter struct{ credit int }

   func (m *meteredTexter) Text(_ context.Context, _, _ string) error {
   	if m.credit == 0 {
   		return errNoCredit
   	}
   	m.credit--
   	return nil
   }

   func TestSendWithoutCredit(t *testing.T) {
   	offers := offer.NewService(&meteredTexter{credit: 2})
   	for _, order := range []int{1021377, 1021378} {
   		if err := offers.Send(t.Context(), order, "0612"); err != nil {
   			t.Fatalf("order %d: %v", order, err)
   		}
   	}
   	err := offers.Send(t.Context(), 1021379, "0612")
   	if !errors.Is(err, errNoCredit) {
   		t.Fatalf("got %v, want %v", err, errNoCredit)
   	}
   	if !strings.Contains(err.Error(), "1021379") {
   		t.Errorf("%q does not name the order", err)
   	}
   }
   ```

   The receiver has to be a pointer. With a value receiver, each call would
   count down its own copy, and the credit would never run out.

7. The first design embeds `*Position`, and nil means "no position". It can't be
   forgotten silently, because reading `r.Lat` without one panics. But a literal
   can't use the key `Lat` any more, since Go won't reach through an embedded
   pointer. `Report{Lat: 52.1}` stops compiling, and you write
   `Position: &Position{…}` again. Printing suffers as well, because the
   promoted `String` runs into the nil:
   `%!v(PANIC=String method: runtime error: invalid memory address or nil pointer dereference)`.

   The second adds a field:

   ```go
   type Report struct {
   	Position
   	Located bool
   	Courier int
   }
   ```

   `Report{Lat: 52.0907, Lng: 5.1214, Located: true, Courier: 212}` still works,
   and a report without a position has `Located` false, as a zero value should.
   The price is that `Report{Lat: 52.1}` still compiles. It has a latitude, and
   says that it has no position. Code can also ignore the field and read 0, 0.
   We'd take the second and set `Located` in one place, where reports are
   decoded.

8. As methods of an ordinary interface:

   ```go
   type Outcome interface{ Describe() string }

   type LeftWithNeighbor struct{ Name string }

   func (l LeftWithNeighbor) Describe() string { return "left with " + l.Name }
   ```

   And the function about pay, in the sealed version:

   ```go
   func Paid(o Outcome) bool {
   	switch o.(type) {
   	case nil:
   		return false
   	case *Delivered, *LeftWithNeighbor, *Returned:
   		return true
   	}
   	panic(fmt.Sprintf("no rule for paying %T", o))
   }
   ```

   Wim rode there and back, so a returned order is paid too.

   A new outcome is easy in the version with methods. You write one type, and
   the compiler refuses it as an `Outcome` until it has every method. A new
   function is work, because `Paid` becomes a method on each type. If you forget
   one, the compiler names it.

   In the sealed version it is the other way around. "Is the courier paid?" is
   one function with one switch, and a new outcome means visiting every switch
   there is. There the compiler says nothing, and `exhaustive` gives you the
   list. Without the linter, the panic at the end of `Describe` tells you, at a
   time of its own choosing.

## Chapter 4: Errors

The questions are in [chapter 4](./errors.md#self-check).

### Self-check

1. Delete all four log lines. Each function returns the error it got, wrapped
   with `%w` and the call that failed. The one that can decide what to do logs
   the whole text, once.
2. The unit test calls `Accept` directly, so the `*TooFarError` is the outermost
   error. In production another function has wrapped it, and a type assertion
   looks at the outside only. Use `errors.AsType`.
3. Anyone who asks `errors.Is(err, context.Canceled)` or
   `errors.Is(err, context.DeadlineExceeded)`. The code still compiles because
   every error has the type `error`. A test has to catch this.
4. A panic climbs the goroutine it happened in. The `recover` of `net/http` is
   in the goroutine that serves the request, and the new goroutine has none.
5. Whoever deferred some cleanup, because `os.Exit` runs no deferred functions,
   and whoever tests the helper, because the test process ends with it. You may
   also have thought of the caller who could have lived without the file. That
   counts.

### Exercises

1. `load shift 12: open shifts/12.csv: permission denied`. The errors of
   `os.Open` already name the operation and the path, so our part is only which
   shift we were after. Ines still doesn't know which user the program runs as,
   and that's usually the next question.
2. `false`, `true`, and `<nil>`. Two errors with the same text are two errors.
   `Join` returns nil when there is nothing to join. And `errors.Unwrap` calls
   only the form of `Unwrap` that returns a single error, while a joined error
   has the one that returns a slice.
3. One helper does for both numbers, with a limit of 90 for the latitude and 180
   for the longitude:

   ```go
   func degrees(text string, limit float64) (float64, bool) {
   	v, err := strconv.ParseFloat(text, 64)
   	return v, err == nil && math.Abs(v) <= limit
   }
   ```

   Except for `!=`, every comparison with NaN is false, so `<=` refuses it. A
   test for `> limit` would have let it in. The errors stay in the second row,
   `bad latitude "NaN"`, because no caller does anything special with them.

4. `errors.Is` can't see inside a type unless the type lets it. Without
   `Unwrap`, `zoneError` prints its cause and hides it, like `%v`:

   ```go
   func (e *zoneError) Unwrap() error { return e.err }
   ```

5. Write `defer protect()`. `recover` works only in a function that was itself
   deferred, and here the deferred one was the anonymous function around it.
   After the repair `work` returns normally, so its caller believes that the
   work was done. The stack is gone as well. `Run` in the chapter returns an
   error with the stack in it, for both reasons.
6. The worst comes last: any other error, such as `*TooFarError`, falls through
   to `return nil`, and the courier is told that the order is his. The function
   also matches by text, which breaks when somebody rewords the message. And it
   logs the error, then returns a new one that has lost the cause and no longer
   matches `ErrTaken`. All three disappear when the function decides nothing:

   ```go
   func (s *Server) accept(order, courier, meters int) error {
   	if err := s.offers.Accept(order, courier, meters); err != nil {
   		return fmt.Errorf("accept order %d: %w", order, err)
   	}
   	return nil
   }
   ```

7. There are two forms of `Unwrap`, and a type switch on interfaces tells them
   apart:

   ```go
   func Chain(err error) []string {
   	if err == nil {
   		return nil
   	}
   	texts := []string{err.Error()}
   	switch e := err.(type) {
   	case interface{ Unwrap() error }:
   		return append(texts, Chain(e.Unwrap())...)
   	case interface{ Unwrap() []error }:
   		for _, inner := range e.Unwrap() {
   			texts = append(texts, Chain(inner)...)
   		}
   	}
   	return texts
   }
   ```

   It is useful for a debugger or a test. In a program, `errors.Is` and
   `errors.AsType` do the walking.

8. Return both: the couriers who were paid, and one joined error. This breaks
   the habit of returning zero values next to an error, so the comment has to
   say so.

   ```go
   // PayAll pays every courier it can. It goes on after a payout that fails, and
   // stops when the bank is closed or ctx ends. It always returns the couriers
   // who were paid, and the error holds every failure.
   func PayAll(
   	ctx context.Context,
   	couriers []int,
   	pay func(context.Context, int) error,
   ) (paid []int, err error) {
   	var errs []error
   	for _, id := range couriers {
   		if err := ctx.Err(); err != nil {
   			errs = append(errs, err)
   			break
   		}
   		err := pay(ctx, id)
   		if err == nil {
   			paid = append(paid, id)
   			continue
   		}
   		errs = append(errs, fmt.Errorf("pay courier %d: %w", id, err))
   		if errors.Is(err, ErrBankClosed) {
   			break
   		}
   	}
   	return paid, errors.Join(errs...)
   }
   ```

   When the context is canceled, no further payout starts, and the error matches
   `context.Canceled`. The payout that is running gets the same context, so it
   may give up halfway. Then you have an error and don't know whether the bank
   has paid. You need a key that makes a repeated payment harmless, and
   [chapter 23](./patterns-and-antipatterns.md) has it.

## Chapter 5: Generics

The questions are in [chapter 5](./generics.md#self-check).

### Self-check

1. `for have := range list` gives you positions, and a position is an `int`. In
   `containsString` that would have compared an `int` with a `string`, and in
   `Contains[T]` an `int` with a `T`. The compiler refuses both. Only a list of
   `int` has elements and positions of the same type.
2. With `interface{ int }` nothing, because it doesn't compile: `Meters` isn't
   `int`, and there's no `~` to let it in. With `interface{ ~int }` it returns
   `Meters(2200)`.
3. `NewFresh` has an argument of type `T`, so the compiler can read the type off
   it. In `Decode` the `T` is only in the result, and inference doesn't look at
   what you do with a result.
4. The type has no method `N(int) int`. It has a generic method, from which the
   compiler can make one when you call it. An interface is satisfied by methods
   that exist. Give the test an interface with `IntN(n int) int`, which is an
   ordinary method, and `*rand.Rand` fits.
5. That the function spends its time writing to a file, and that a method called
   through a type parameter goes through a table as well. In our measurement it
   saved less than half a nanosecond per call. In return, the signature got
   longer. Ask for the profile that shows this call.
6. Every index with keys that aren't `cmp.Ordered`, so the one with times, which
   is the one we needed. A constraint on the type binds everybody. On the
   constructor, it binds only those who use that constructor.

### Exercises

1. It needs only `any`, because the body never touches an element. It hands each
   one to `match`:

   ```go
   func CountFunc[T any](list []T, match func(T) bool) int {
   	count := 0
   	for _, v := range list {
   		if match(v) {
   			count++
   		}
   	}
   	return count
   }
   ```

2. `generic.Meters`, `float64`, and
   `map[generic.ID[example.com/lessons/generic.Courier]]string`. The sum of
   nothing still has a type. Of two untyped constants, the float decides. And
   the alias has vanished, because it was only ever a name.
3. Write `[K comparable, V any]`. The parameter `m map[K]V` is already wrong,
   since a map type with a key that has no `==` doesn't exist. The loop never
   gets its turn.
4. When no element is above the limit, the function returns the zero value, and
   0 meters looks like a very close courier. Return a second value:

   ```go
   func firstAbove[T cmp.Ordered](list []T, limit T) (T, bool) {
   	for _, v := range list {
   		if v > limit {
   			return v, true
   		}
   	}
   	var zero T
   	return zero, false
   }
   ```

   Now the caller can tell "nobody" from "right here". It also has to decide
   what to do about nobody, which was the bug.

5. The key has to be `comparable`, because it becomes a map key. The elements
   can be anything:

   ```go
   func GroupBy[K comparable, V any](list []V, key func(V) K) map[K][]V {
   	groups := map[K][]V{}
   	for _, v := range list {
   		k := key(v)
   		groups[k] = append(groups[k], v)
   	}
   	return groups
   }
   ```

   ```go
   byZone := GroupBy(couriers, func(c onDuty) string { return c.Zone })
   ```

6. Start at the last entry with that key and walk back:

   ```go
   // Remove removes one value with the given key for which match returns true,
   // and reports whether there was one.
   func (x *Index[K, V]) Remove(key K, match func(V) bool) bool {
   	for i := x.behind(key) - 1; i >= 0; i-- {
   		if x.compare(x.entries[i].key, key) != 0 {
   			return false
   		}
   		if match(x.entries[i].value) {
   			x.entries = slices.Delete(x.entries, i, i+1)
   			return true
   		}
   	}
   	return false
   }
   ```

   To take a `V`, the method would have to compare values, so `V` would have to
   be `comparable`. A method can't add a constraint to a parameter of its type.
   You'd have to put it on `Index` itself, and then nobody could index slices
   any more.

7. The number still fits in an `int64`, but callers can't pass it as an ID until
   they make one. Inside `ParseID`, return `ID[T]{}` on error and `NewID[T](n)`
   on success.

   ```go
   type ID[T any] struct{ n int64 }

   func NewID[T any](n int64) ID[T] { return ID[T]{n: n} }
   func (id ID[T]) String() string { return strconv.FormatInt(id.n, 10) }

   func compareID[T any](a, b ID[T]) int { return cmp.Compare(a.n, b.n) }
   ```

   `String` keeps `%v` from printing `{212}`. Inside `Describe`, use
   `v.String()` in place of `strconv.FormatInt(int64(v), 10)`.

   Decoding `Accepted` fails with "cannot unmarshal JSON number into Go
   generic.ID…", because the body holds a number and the ID is a struct now.
   Encoding fails with "Go struct has no exported fields". Give JSON the same
   number it had before:

   ```go
   func (id ID[T]) MarshalJSON() ([]byte, error) {
   	return json.Marshal(id.n)
   }

   func (id *ID[T]) UnmarshalJSON(data []byte) error {
   	var n int64
   	if err := json.Unmarshal(data, &n); err != nil {
   		return err
   	}
   	*id = NewID[T](n)
   	return nil
   }
   ```

   The index by deadline still uses `time.Time.Compare`. Change its values to
   calls such as `NewID[Order](1026011)`. For an index keyed by courier ID, use
   `NewIndexFunc[CourierID, string](compareID[Courier])`. A struct has no `<`.

   The map still works because the struct supports `==`. Change its keys to
   calls such as `NewID[Courier](212)`. To sort them, use
   `slices.SortedFunc(maps.Keys(tips), compareID[Courier])`. The zero ID in a
   test is `CourierID{}`, and a conversion from courier ID to order ID now goes
   through the number explicitly, `NewID[Order](courier.n)` inside the package.

   We'd keep the integer here. The struct catches the swap even with bare
   constants, but every call site that handled a number now needs a decision.
   Neither representation proves that a courier with that ID exists.

8. The call works with pointers: `resetAll([]*counter{&a, &b})`. For the
   original call, the function needs both the value type and its pointer:

   ```go
   func resetAll[T any, P interface {
   	*T
   	Reset()
   }](list []T) {
   	for i := range list {
   		P(&list[i]).Reset()
   	}
   }
   ```

   The compiler infers `T` from the slice and `P` from the constraint, so
   `resetAll([]counter{{3}, {4}})` compiles as it stands. The loop uses
   positions, because `range` would hand out copies and reset those. It's a
   known pattern and a lot of brackets for one loop. The first repair is usually
   enough.

9. Remember where the first live entry is, and move the rest only when more than
   half of the slice is empty:

   ```go
   type Index[K, V any] struct {
   	compare func(a, b K) int
   	entries []entry[K, V]
   	head    int // entries before head were taken
   }

   func (x *Index[K, V]) TakeUpTo(limit K) []V {
   	end := x.behind(limit)
   	taken := make([]V, end-x.head)
   	for i := range taken {
   		taken[i] = x.entries[x.head+i].value
   	}
   	clear(x.entries[x.head:end])
   	x.head = end
   	if x.head > len(x.entries)/2 {
   		x.entries = slices.Delete(x.entries, 0, x.head)
   		x.head = 0
   	}
   	return taken
   }
   ```

   `behind` searches `x.entries[x.head:]` and adds `x.head` to what it finds.
   `First` and `Len` start at `head` too. The `clear` matters if values hold
   pointers, because otherwise the taken ones stay in memory.

   The array itself is never given back. `slices.Delete` moves the rest to the
   front and keeps the capacity, which is right if the next rush will need it.
   If the million was an accident, check for that where the rest is moved. When
   it fills less than a quarter of `cap(x.entries)`, use
   `x.entries = slices.Clone(x.entries[x.head:])` in place of the `Delete`. The
   rest gets a small array of its own, and the collector takes the large one.

   With a million offers waiting, one in and one out went from 0.45 ms to 143 ns
   on our machine. With 100 it went from 87 to 62 ns, and nobody will ever know.

## Chapter 6: Iterators

The questions are in [chapter 6](./iterators.md#self-check).

### Self-check

1. A loop that reads to the end never returns false, so there is nothing to
   ignore. On the first `break`, `yield` returns false, the iterator calls it
   once more, and the check that the compiler built into the loop panics. Tests
   that read everything are the ones people write first.
2. In the loop, as its first and only pair. `Shifts` returns a function and
   calls nobody, so there was no request that could have failed. The first
   `Fetch` happens when the loop starts, and it finds the context canceled.
3. A plain sequence can only end, and it ends the same way for "no more shifts"
   and for "the service is down". The answer is in `failed`, which the function
   never got. In the pair, the error is one of the things that come out of the
   loop.
4. When nobody loops. The closing is in a function that is never called, for
   example because the caller found another error first and returned. The other
   surprise is the second loop, which gets a file that is already closed.
5. It would work, because printing doesn't need the lock. We'd still change it.
   Everybody who signs on or off now waits for a terminal, and the next person
   who edits the loop body can't see that there is a lock around it.

### Exercises

1. The loop is an ordinary one, with a `yield` where you'd otherwise append:

   ```go
   func Quarters(start, end time.Time) iter.Seq[time.Time] {
   	return func(yield func(time.Time) bool) {
   		for t := start; t.Before(end); t = t.Add(15 * time.Minute) {
   			if !yield(t) {
   				return
   			}
   		}
   	}
   }
   ```

2. It prints `0`, `2`, `B`, `A`, `D`, each on its own line. The `continue` for 1
   is a `return true`, so the iterator goes on. The `break` for 2 is a
   `return false`, which prints `B`. The deferred `A` runs as the iterator
   returns, and that is before the statement after the loop. `C` is for loops
   that finish.
3. `Fields` yields a `reflect.StructField` for each one, embedded and unexported
   fields included, so filter:

   ```go
   func fields[T any]() []string {
   	var names []string
   	for f := range reflect.TypeFor[T]().Fields() {
   		if f.IsExported() {
   			names = append(names, f.Name)
   		}
   	}
   	slices.Sort(names)
   	return names
   }
   ```

   For `Shift` it returns `[Courier ID Length Start]`, and for `Reader` nothing.
   It panics if `T` isn't a struct.

4. Passing `yield` along is a nice trick, and the first sequence does stop when
   `yield` returns false. But a sequence has no result, so `Concat` can't tell a
   sequence that ended from one that was stopped. It starts the next one, which
   calls `yield` again and panics. It goes unnoticed if the loop breaks in the
   last sequence, or if everything after it is empty. Look at the answer
   yourself:

   ```go
   for _, seq := range seqs {
   	for v := range seq {
   		if !yield(v) {
   			return
   		}
   	}
   }
   ```

5. The first loop sees 1,200, and the second sees 200. `cursor` is only changed
   when there is a next page, so after a full loop it still points at the last
   one. If the first loop breaks on page two, the second starts at the top of
   page two and sees 700. That could pass for a feature, and nobody asked for
   it. Put `cursor` back inside the returned function.
6. The function has to remember which page it asked for, and compare:

   ```go
   // ErrStuck means that a page named itself as the next one.
   var ErrStuck = errors.New("the next page is this page")

   // Pages turns a paginated API into one sequence. The first error ends it.
   func Pages[T any](
   	ctx context.Context,
   	fetch func(ctx context.Context, cursor string) (items []T, next string, err error),
   ) iter.Seq2[T, error] {
   	return func(yield func(T, error) bool) {
   		var zero T
   		cursor := ""
   		for {
   			items, next, err := fetch(ctx, cursor)
   			if err != nil {
   				yield(zero, fmt.Errorf("page %q: %w", cursor, err))
   				return
   			}
   			for _, item := range items {
   				if !yield(item, nil) {
   					return
   				}
   			}
   			if next == "" {
   				return
   			}
   			if next == cursor {
   				yield(zero, fmt.Errorf("page %q: %w", cursor, ErrStuck))
   				return
   			}
   			cursor = next
   		}
   	}
   }
   ```

   With a service that always says `"a"`, the loop gets page one, page `"a"`,
   and then the error. Without the check it runs until somebody looks at the
   bill. A service that goes around in a circle of two pages still fools it. A
   limit on the number of pages would catch that one.

7. Each batch needs an array of its own, because the caller may keep it:

   ```go
   func Batch[T any](seq iter.Seq[T], n int) iter.Seq[[]T] {
   	if n < 1 {
   		panic("sequences: batch size below 1")
   	}
   	return func(yield func([]T) bool) {
   		batch := make([]T, 0, n)
   		for v := range seq {
   			batch = append(batch, v)
   			if len(batch) == n {
   				if !yield(batch) {
   					return
   				}
   				batch = make([]T, 0, n)
   			}
   		}
   		if len(batch) > 0 {
   			yield(batch)
   		}
   	}
   }
   ```

   With `batch = batch[:0]` in place of the second `make`, collecting 1 to 5 in
   twos gives `[[5 4] [5 4] [5]]`. All three are views of one array, which is
   [chapter 2](./slices-maps-strings.md) again. Reusing it is a fair choice if
   the comment says that a batch is only valid until the next one. The panic is
   for a bug of the caller's, as in `slices.Chunk`.

8. Pull from `have`, and look at both errors before you believe either id:

   ```go
   // MissingShifts yields the shifts of want that have lacks. Both run from the
   // highest id to the lowest. An error in either ends the sequence.
   func MissingShifts(want, have iter.Seq2[Shift, error]) iter.Seq2[Shift, error] {
   	return func(yield func(Shift, error) bool) {
   		next, stop := iter.Pull2(have)
   		defer stop()

   		h, haveErr, ok := next()
   		for w, err := range want {
   			for err == nil && haveErr == nil && ok && h.ID > w.ID {
   				h, haveErr, ok = next()
   			}
   			if err == nil {
   				err = haveErr
   			}
   			if err != nil {
   				yield(Shift{}, err)
   				return
   			}
   			if ok && h.ID == w.ID {
   				continue
   			}
   			if !yield(w, nil) {
   				return
   			}
   		}
   	}
   }
   ```

   If `have` breaks off, nothing after that point is known to be missing, so the
   only honest answer is the error. A version that drops it takes the end of
   `have` for the truth. We ran one on two identical archives of 1,200 shifts,
   where the second failed on page two. It told Marit that Dispatch had lost 700
   shifts.

## Chapter 7: Packages and project layout

The questions are in [chapter 7](./packages-and-layout.md#self-check).

### Self-check

1. The functions stay, and the bundle goes. A program that wants a distance now
   imports `geo` and gets `fmt`, `math`, `strconv`, and `strings`. Before, it
   also got a database setting that could end it. And the name now says what
   doesn't belong there, which is what keeps `geo` small next year.
2. `offers` declares the interface `Roster` and calls `Near` on whatever it is
   given. A type fits an interface by having the methods, so nobody has to
   import anybody for that. The caller imports both. In the lesson that is the
   example in `shifts_test.go`, and in a service it is `main` or the wiring
   code.
3. The same thing. Package variables get their values before `main` too, so
   `mustEnv` would have ended the program just as early. Leaving out the word
   `init` doesn't help. Calling a function from `main` does.
4. `go test` runs about a third of vet, the checks with the highest confidence,
   and the one for struct tags isn't among them. A test would have to encode
   that field and look at its name.
5. errcheck reports `w.Flush()`, because the error goes nowhere. It accepts both
   assignments, since the error was stored. Staticcheck is the other way around.
   It reports the first assignment, because nobody reads that value, and it says
   nothing about `Flush`. That's why you want both.
6. A few hundred findings, most of them about taste, and some that contradict
   each other. In a month the code would be full of `//nolint`, and a real
   finding would get one as well.

### Exercises

1. `geo.Point.String`, or no function at all. `offers.Book`. `geo.Meters`,
   because Go doesn't put `Get` in front of things. `shifts.Shifts.End`, or
   `shifts.End` if there is no type. For `models.Courier` you have to ask what
   the code around it does. On the duty list a courier has a position, and on
   payday a bank account. Those may well be two types in two packages.
2. `go list` prints everything that the program is built from, and `grep` finds
   nothing in it:

   ```sh
   go list -deps ./layout/after/cmd/dispatchctl | grep net/http
   ```

   Add `net/http` to the imports of `geo` and try again. The list gets a good
   deal longer than one line.

3. On macOS `pause.go` and `signals_unix.go`. On Windows and for js/wasm
   `pause.go` and `signals_other.go`, because neither is a Unix system.
   `Signals` returns `SIGUSR1` on the first and nil on the other two.

   ```sh
   GOOS=js GOARCH=wasm go list -f '{{.GoFiles}}' ./layout/pause
   ```

4. The first repair looks at what `Pay` really needs, and that is a number.
   Whoever calls it can ask `shifts` for the hours, so `payouts` imports
   nothing. With the hours in hand it doesn't need the courier either. The
   module here is called `example.com/trial`:

   ```go
   // Package payouts works out what couriers earned.
   package payouts

   // Payouts knows the hourly fee in cents, and whose pay is being worked out.
   type Payouts struct {
   	hourly  int
   	running map[string]bool
   }

   // New returns Payouts for an hourly fee in cents.
   func New(hourly int, running map[string]bool) *Payouts {
   	return &Payouts{hourly: hourly, running: running}
   }

   // Running reports whether a courier's pay is being worked out.
   func (p *Payouts) Running(courier string) bool { return p.running[courier] }

   // Pay returns the pay for some hours of work, in cents.
   func (p *Payouts) Pay(hours int) int { return hours * p.hourly }
   ```

   ```go
   // Package shifts keeps the duty list.
   package shifts

   import (
   	"fmt"

   	"example.com/trial/payouts"
   )

   // Shifts is the duty list of one evening.
   type Shifts struct {
   	pay   *payouts.Payouts
   	hours map[string]int
   }

   // New returns a duty list with the hours each courier has worked.
   func New(pay *payouts.Payouts, hours map[string]int) *Shifts {
   	return &Shifts{pay: pay, hours: hours}
   }

   // Hours returns how long a courier has worked.
   func (s *Shifts) Hours(courier string) int { return s.hours[courier] }

   // End ends a shift, unless the courier is being paid.
   func (s *Shifts) End(courier string) error {
   	if s.pay.Running(courier) {
   		return fmt.Errorf("%s is being paid", courier)
   	}
   	return nil
   }
   ```

   A caller writes `pay.Pay(evening.Hours("Wim"))`.

   The second keeps `Pay` as it is, and gives `shifts` an interface of its own:

   ```go
   // Package shifts keeps the duty list.
   package shifts

   import "fmt"

   // A Payer knows whose pay is being worked out.
   type Payer interface {
   	Running(courier string) bool
   }

   // Shifts is the duty list of one evening.
   type Shifts struct {
   	pay   Payer
   	hours map[string]int
   }

   // New returns a duty list with the hours each courier has worked.
   func New(pay Payer, hours map[string]int) *Shifts {
   	return &Shifts{pay: pay, hours: hours}
   }

   // Hours returns how long a courier has worked.
   func (s *Shifts) Hours(courier string) int { return s.hours[courier] }

   // End ends a shift, unless the courier is being paid.
   func (s *Shifts) End(courier string) error {
   	if s.pay.Running(courier) {
   		return fmt.Errorf("%s is being paid", courier)
   	}
   	return nil
   }
   ```

   ```go
   // Package payouts works out what couriers earned.
   package payouts

   import "example.com/trial/shifts"

   // Payouts knows the hourly fee in cents, and whose pay is being worked out.
   type Payouts struct {
   	hourly  int
   	running map[string]bool
   }

   // New returns Payouts for an hourly fee in cents.
   func New(hourly int, running map[string]bool) *Payouts {
   	return &Payouts{hourly: hourly, running: running}
   }

   // Running reports whether a courier's pay is being worked out.
   func (p *Payouts) Running(courier string) bool { return p.running[courier] }

   // Pay returns what a courier on s earned, in cents.
   func (p *Payouts) Pay(courier string, s *shifts.Shifts) int {
   	return s.Hours(courier) * p.hourly
   }
   ```

   Here the caller writes `pay.Pay("Wim", evening)`. Both compile, and both
   refuse to end the shift of a courier who is being paid. We'd keep the first.
   A number is easier to test with than a `Shifts`, and there is one type less
   to know about.

5. It panics in every program and test that imports it, unless `speed.txt` is in
   the current directory. A test runs in the directory of its package, so that
   is a different place each time. Then the error of `Atoi` is dropped. A
   newline at the end of the file is enough to make it fail, the speed becomes
   0, and `Minutes` divides by it. Last, there is one speed for the whole
   process, so two tests can't have two.

   ```go
   // Speed is a courier's pace in meters per minute.
   type Speed int

   // Load reads a speed from a file.
   func Load(path string) (Speed, error) {
   	text, err := os.ReadFile(path)
   	if err != nil {
   		return 0, fmt.Errorf("reading the speed: %w", err)
   	}
   	n, err := strconv.Atoi(strings.TrimSpace(string(text)))
   	if err != nil {
   		return 0, fmt.Errorf("reading the speed from %s: %w", path, err)
   	}
   	if n <= 0 {
   		return 0, fmt.Errorf("speed in %s is %d, want more than 0", path, n)
   	}
   	return Speed(n), nil
   }

   // Minutes returns how long the way takes, rounded up.
   func (s Speed) Minutes(meters int) int { return (meters + int(s) - 1) / int(s) }
   ```

   ```go
   func TestMinutes(t *testing.T) {
   	for speed, want := range map[Speed]int{250: 8, 80: 24} {
   		t.Run("", func(t *testing.T) {
   			t.Parallel()
   			if got := speed.Minutes(1900); got != want {
   				t.Errorf("at %d m/min: got %d, want %d", speed, got, want)
   			}
   		})
   	}
   }
   ```

6. The test plays Tomasz:

   ```go
   func TestAddKeepsTheList(t *testing.T) {
   	path := filepath.Join(t.TempDir(), "tuesday.txt")
   	if err := Save(path, []string{"Aya;201", "Wim;212"}); err != nil {
   		t.Fatal(err)
   	}
   	for _, name := range []string{"Lotte;305", "Hamza;311"} {
   		if err := Add(path, name); err != nil {
   			t.Fatal(err)
   		}
   	}
   	got, err := os.ReadFile(path)
   	want := "Aya;201\nWim;212\nLotte;305\nHamza;311\n"
   	if string(got) != want || err != nil {
   		t.Errorf("file = %q, %v, want %q", got, err, want)
   	}
   }
   ```

   `Load` has to keep the trimmed line, and `Add` has to stop when `Load` fails.
   `Save` must return the errors of `Flush` and `Close`. `WaitUntilUp` never
   closed the body, and `time.Sleep(500)` waits for 500 nanoseconds, which is
   what your laptop's fan was about. This is the whole file afterwards, without
   its `broken` tag. golangci-lint reports 0 issues:

   ```go
   // Package findings keeps a duty list in a file.
   package findings

   import (
   	"bufio"
   	"context"
   	"errors"
   	"fmt"
   	"net/http"
   	"os"
   	"strings"
   	"time"
   )

   // Load reads one courier per line, written as "Wim;212".
   func Load(path string) ([]string, error) {
   	text, err := os.ReadFile(path)
   	if err != nil {
   		return nil, err
   	}
   	var names []string
   	for line := range strings.Lines(string(text)) {
   		line = strings.TrimSpace(line)
   		if !strings.Contains(line, ";") {
   			return nil, fmt.Errorf("line %q has no courier id", line)
   		}
   		names = append(names, line)
   	}
   	return names, nil
   }

   // Save writes one courier per line.
   func Save(path string, names []string) error {
   	f, err := os.Create(path)
   	if err != nil {
   		return err
   	}
   	w := bufio.NewWriter(f)
   	for _, name := range names {
   		_, _ = fmt.Fprintln(w, name) // Flush returns the first error
   	}
   	return errors.Join(w.Flush(), f.Close())
   }

   // Add puts one more courier on the list.
   func Add(path, name string) error {
   	names, err := Load(path)
   	if err != nil {
   		return fmt.Errorf("adding %s: %w", name, err)
   	}
   	return Save(path, append(names, name))
   }

   // WaitUntilUp asks a server every half second until it answers or ctx ends.
   func WaitUntilUp(ctx context.Context, url string) error {
   	for {
   		up, err := isUp(ctx, url)
   		if err != nil || up {
   			return err
   		}
   		select {
   		case <-ctx.Done():
   			return ctx.Err()
   		case <-time.After(500 * time.Millisecond):
   		}
   	}
   }

   func isUp(ctx context.Context, url string) (bool, error) {
   	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
   	if err != nil {
   		return false, err
   	}
   	resp, err := http.DefaultClient.Do(req)
   	if err != nil {
   		return false, nil // not up yet, so the caller tries again
   	}
   	defer func() { _ = resp.Body.Close() }()
   	return resp.StatusCode == http.StatusOK, nil
   }
   ```

   `isUp` is a function of its own so that `defer` closes the body after every
   attempt, and not when the waiting is over.
   [Chapter 10](./context-and-patterns.md) explains the context. You could also
   stop at `time.Sleep(500 * time.Millisecond)`. The file can still be damaged
   if the machine dies in the middle of `Save`, and
   [chapter 15](./files-and-streams.md) repairs that.

7. It adds one finding, on the line that already had one:

   ```text
   findings/roster.go:58:24: net/http.Get must not be called. use
   net/http.NewRequestWithContext and (*net/http.Client).Do(*http.Request) (noctx)
   ```

   With `uniq-by-line` at its default you wouldn't have seen it. For Dispatch
   we'd keep the linter. A service should be able to cancel every request it
   makes, and chapter 10 shows what happens when it can't. In a small
   command-line tool it mostly makes work.

8. Ask the `go` command for all dependencies, leave out the standard library,
   and accept only `geo` itself:

   ```go
   func TestImportsNothingOfOurs(t *testing.T) {
   	out, err := exec.CommandContext(t.Context(), "go", "list", "-deps",
   		"-f", "{{if not .Standard}}{{.ImportPath}}{{end}}", ".").Output()
   	if err != nil {
   		t.Fatal(err)
   	}
   	for path := range strings.Lines(string(out)) {
   		path = strings.TrimSpace(path)
   		if !strings.HasSuffix(path, "/internal/geo") {
   			t.Errorf("geo depends on %s", path)
   		}
   	}
   }
   ```

   To see it fail, put the same test into `offers` and change the two names:

   ```text
   --- FAIL: TestImportsNothingOfOurs (0.03s)
       imports_test.go:18: offers depends on example.com/lessons/layout/after/...
   ```

   Because of `-deps` it also catches an import that arrives through a third
   package. It needs a `go` command where the tests run.
   [Chapter 24](./architecture.md) moves such rules into the linter, with
   depguard.

## Chapter 8: Goroutines, channels and select

The questions are in [chapter 8](./goroutines-channels-select.md#self-check).

### Self-check

1. A leak is a goroutine that never ends, and all three end here. Each finds
   room for its name and returns. The channel is then an ordinary object that
   nobody can reach, with two strings inside, and the garbage collector takes
   it.
2. One name is received and one waits in the buffer. The third courier's
   goroutine finds the buffer full and waits forever, so size one turns two
   leaks per order into one. It would also pass a test with two couriers.
3. The close is what makes the undecided return from `ask`. The loop ends when
   `accepted` is closed, and that happens only after all of them have returned.
   In the other order, `Offer` would wait for everybody to answer their phone
   before it told them that they needn't.
4. The runtime reports a deadlock when no goroutine at all can go on. In a
   server there is nearly always one that can, such as the one that accepts
   connections. To the runtime, the stuck ones look like goroutines that are
   being patient.
5. A value that you send reaches one receiver. To stop three goroutines you'd
   have to send three, and know that it is three, and the send would block if
   one of them had already left. A close reaches everybody, including those who
   only start listening later.
6. When the caller must not wait for the write, and you accept what that costs.
   Then the goroutine and a buffer earn their place, as in exercise 7. Another
   good reason is work that is cheaper in batches, since one goroutine can
   collect a hundred lines and write them at once.

### Exercises

1. The receives give `1 true`, `2 true`, and `0 false`. After the first one,
   `len` is 1 and `cap` is 2. Closing took nothing away and only marked the end.

   ```go
   c := make(chan int, 2)
   c <- 1
   c <- 2
   close(c)
   first := <-c
   fmt.Println(first, len(c), cap(c)) // 1 1 2
   a, ok := <-c
   fmt.Println(a, ok) // 2 true
   b, ok := <-c
   fmt.Println(b, ok) // 0 false
   ```

2. Every goroutine sends exactly once, also for a no, and the function receives
   exactly as often. So nobody is left behind, and you need neither a buffer nor
   a `WaitGroup` nor a `close`.

   ```go
   func willing(couriers []string, ask func(string) bool) []string {
   	answers := make(chan string)
   	for _, name := range couriers {
   		go func() {
   			if !ask(name) {
   				name = ""
   			}
   			answers <- name
   		}()
   	}
   	var yes []string
   	for range couriers {
   		if name := <-answers; name != "" {
   			yes = append(yes, name)
   		}
   	}
   	slices.Sort(yes)
   	return yes
   }
   ```

3. `break` leaves the `select`, and the `for` goes round again. Since `done` is
   closed, its case is ready every time, so the loop never waits again and keeps
   one core busy. Write `return` in place of `break`. If there is work to do
   after the loop, put a label on the `for` and `break` to the label.

4. The message is `panic: send on closed channel`. `first` returns as soon as it
   has a name, the deferred `close` runs, and a moment later Aya's goroutine
   sends to a closed channel. Whether it happens depends on how fast she is.
   Delete the line. The receiver must not close, and with a buffer that has room
   for everybody there is nothing to close for.

5. `main` is in `Wait`, so it waits for the goroutines to end. They are in
   `chan send`, so they wait for somebody to receive. The receiving starts after
   the `Wait`. Give the sends a place to go:

   ```go
   counts := make(chan int, len(zones))
   ```

   Or drop the `WaitGroup`, and receive as many counts as you asked for:

   ```go
   func total(zones []string, count func(string) int) int {
   	counts := make(chan int)
   	for _, zone := range zones {
   		go func() { counts <- count(zone) }()
   	}
   	sum := 0
   	for range zones {
   		sum += <-counts
   	}
   	return sum
   }
   ```

   Moving `Wait` and `close` into a goroutine of their own, as in the chapter,
   works too.

6. One channel to say stop, and one to hear that it has stopped:

   ```go
   func every(d time.Duration, f func()) (stop func()) {
   	quit, ended := make(chan struct{}), make(chan struct{})
   	go func() {
   		defer close(ended)
   		tick := time.Tick(d)
   		for {
   			select {
   			case <-tick:
   				f()
   			case <-quit:
   				return
   			}
   		}
   	}()
   	return func() {
   		close(quit)
   		<-ended
   	}
   }
   ```

   A second call to `stop` closes a closed channel and panics. Say so in the
   comment, or return `sync.OnceFunc(func() { ... })` (Go 1.21), which makes the
   second call harmless. Two more things to know: `f` must not call `stop`,
   since it would wait for itself, and when a tick and the stop arrive together,
   `f` may run once more before `stop` returns.

7. ```go
   // TryAdd reports whether the journal took the line.
   func (j *Journal) TryAdd(line string) bool {
   	select {
   	case j.lines <- line:
   		return true
   	default:
   		return false
   	}
   }
   ```

   With the unbuffered channel, it returns false whenever the goroutine is in
   the middle of a write, which on a slow disk is most of the time. So this is a
   place for a real buffer. Its size is the longest pause of the disk that you
   want to survive, times the lines per second. With two answers a second at the
   busiest moment, and pauses of up to five seconds, 10 is a number with an
   argument. Write `make(chan string, 10)` in `NewJournal`, and the argument in
   a comment next to it.

   When it's full, lines are lost. Count them and report the count, because
   Marit's statistics are wrong without it. If no line may be lost, a buffer in
   memory was the wrong idea.

8. Whoever taps after the decision isn't in `accepted` at all, because `done`
   has sent their `ask` home. So tell everybody who was asked, once the loop has
   settled who won:

   ```go
   func Offer(couriers []string, wait time.Duration, ask Ask,
   	tell func(courier string, won bool)) (string, bool) {

   	done := make(chan struct{})
   	accepted := make(chan string)
   	var asking sync.WaitGroup
   	for _, name := range couriers {
   		asking.Go(func() {
   			if ask(name, done) {
   				accepted <- name
   			}
   		})
   	}
   	go func() {
   		asking.Wait()
   		close(accepted)
   	}()

   	var winner string
   	var ok bool
   	select {
   	case winner, ok = <-accepted:
   	case <-time.After(wait):
   	}
   	close(done)
   	for late := range accepted {
   		if !ok {
   			winner, ok = late, true // in the last moment, but nobody was faster
   		}
   	}
   	for _, name := range couriers {
   		tell(name, ok && name == winner)
   	}
   	return winner, ok
   }
   ```

   If the time ran out without a winner, the first yes in the loop gets the
   order. For that, the yes has to reach the loop. When an answer and `done` are
   both ready, the `select` in `FromReplies` picks one at random and drops about
   half of these answers. Let it look once more:

   ```go
   func FromReplies(replies map[string]chan bool) Ask {
   	return func(courier string, done <-chan struct{}) bool {
   		select {
   		case yes := <-replies[courier]:
   			return yes
   		case <-done:
   		}
   		select { // an answer may have come in the same moment
   		case yes := <-replies[courier]:
   			return yes
   		default:
   			return false
   		}
   	}
   }
   ```

   A yes that comes after that look is still lost. There is always a last
   moment, and all you can choose is where it is. That courier at least hears
   that the order isn't theirs. `tell` is called from one goroutine only, so it
   needs no lock, but a slow `tell` holds up `Offer` and with it the order.

## Chapter 9: sync, atomics and the memory model

The questions are in [chapter 9](./sync-and-memory-model.md#self-check).

### Self-check

1. The test calls `report` from one goroutine, and one goroutine can't race with
   itself. The detector reports races that happened while it watched, and none
   did. A green build with `-race` says that the tests found no race. Whether
   they could have found one depends on how much they do at the same time.
2. Nothing connects the write to the read. The two are concurrent, although the
   log puts four seconds between them, and the memory model promises B nothing.
   In practice B will often see the value. "Often" is how the bug gets through
   the tests.
3. By the chain. Setting `zones` happens before `close(ready)`, because it comes
   first in the same goroutine. The close happens before the receive that
   notices it. The receive happens before `Println`. So the write to `zones`
   happens before the read, and no other write comes between them.
4. Because one method answers whether the order is free, and another one assigns
   it. Each holds the lock while it runs, and between the two nobody does. Both
   couriers can get the answer "free" before either is assigned. There is no
   data race, so there is nothing to report.
5. When goroutines rarely meet at the lock. Alone, our two locks took the same
   time. When the reads are short you gain something, but less than you'd think.
   Readers of an `RWMutex` still have to change a shared count to get in and
   out. With four goroutines and one lookup each time, it was twice as fast as
   the mutex, and more than seven times slower than one goroutine by itself.
6. All 300 would hold the same map. The handler that adds a field writes to it
   while the others read, and that's a data race on a map, which may end the
   program. Return a value that can be copied, clone the map in each caller, or
   agree that nobody changes it.

### Exercises

1. We got 400,000 in five runs out of five. With `GOMAXPROCS=1` only one
   goroutine runs at a time, so two of them can't be in the middle of the line
   at the same moment. The program is as wrong as before. The runtime may switch
   to another goroutine between the read and the write, and `-race` still
   reports it. A small server with one core can hide such a bug for years, until
   somebody pays for a second core.
2. The first is sure, because the `go` statement happens before the start of
   `f`. The second isn't: sleeping connects nothing. The third is sure, since an
   unlock happens before a later lock returns. The fourth is sure as well. The
   `Load` saw the effect of the `Add`, so it also gets everything before the
   `Add`.
3. It returns the map itself, and the lock ends when the method does. The caller
   then reads the map while `Report` writes to it. Return a copy:

   ```go
   func (t *Tracker) All() map[int]Position {
   	t.mu.Lock()
   	defer t.mu.Unlock()
   	return maps.Clone(t.last)
   }
   ```

4. `b.Bytes()` is a view into the buffer, and `Put` gives that buffer back. The
   second call gets the same buffer, resets it, and writes over the first label.
   Return something that doesn't belong to the pool. `b.String()` makes a copy:

   ```go
   func label(order int) string {
   	b := labels.Get().(*bytes.Buffer)
   	defer labels.Put(b)
   	b.Reset()
   	fmt.Fprintf(b, "order %d", order)
   	return b.String()
   }
   ```

   `bytes.Clone(b.Bytes())` works too. Better than either is
   `fmt.Sprintf("order %d", order)` and no pool.

5. Look, and swap only if nobody else changed the value in between:

   ```go
   type Peak struct{ most atomic.Int64 }

   func (p *Peak) Saw(n int64) {
   	for {
   		most := p.most.Load()
   		if n <= most || p.most.CompareAndSwap(most, n) {
   			return
   		}
   	}
   }

   func TestPeak(t *testing.T) {
   	var p Peak
   	var wg sync.WaitGroup
   	for i := range 1000 {
   		wg.Go(func() { p.Saw(int64(i)) })
   	}
   	wg.Wait()
   	if got := p.most.Load(); got != 999 {
   		t.Errorf("most %d, want 999", got)
   	}
   }
   ```

   An `if` with a `Load` and a `Store` would let a smaller number overwrite a
   larger one. Give `Saw` the result of `live.Add(1)`. A separate `live.Load()`
   could miss the peak.

6. A mutex, and a flag that is set only on success:

   ```go
   type Lazy[T any] struct {
   	Load func() (T, error)

   	mu    sync.Mutex // guards the fields below
   	done  bool
   	value T
   }

   func (l *Lazy[T]) Get() (T, error) {
   	l.mu.Lock()
   	defer l.mu.Unlock()
   	if !l.done {
   		v, err := l.Load()
   		if err != nil {
   			var zero T
   			return zero, err
   		}
   		l.value, l.done = v, true
   	}
   	return l.value, nil
   }
   ```

   This holds the lock during slow work, which the chapter told you not to do.
   Here it's the point: everybody who comes needs that one result and would have
   to wait anyway. The price is that nobody can leave early. If callers have
   deadlines, combine `singleflight` with a stored value.

7. An `RWMutex` can't be upgraded. `Lock` waits until all readers are gone, and
   one of them is this goroutine. Let go of the read lock first, and then look
   again, because someone else may have added the name in the gap:

   ```go
   func (n *names) name(id int) string {
   	n.mu.RLock()
   	name, ok := n.byID[id]
   	n.mu.RUnlock()
   	if ok {
   		return name
   	}
   	n.mu.Lock()
   	defer n.mu.Unlock()
   	if name, ok := n.byID[id]; ok {
   		return name
   	}
   	n.byID[id] = fmt.Sprint("courier ", id)
   	return n.byID[id]
   }
   ```

   Then ask whether a plain `Mutex` and half the lines would do. They would.

8. The map holds the work that is going on. The channel is the bell:

   ```go
   type Flight[K comparable, V any] struct {
   	mu      sync.Mutex // guards running
   	running map[K]*call[V]
   }

   type call[V any] struct {
   	done  chan struct{} // closed when value and err are final
   	value V
   	err   error
   }

   func (f *Flight[K, V]) Do(key K, work func() (V, error)) (V, error) {
   	f.mu.Lock()
   	if c, ok := f.running[key]; ok {
   		f.mu.Unlock()
   		<-c.done
   		return c.value, c.err
   	}
   	c := &call[V]{
   		done: make(chan struct{}),
   		err:  errors.New("flight: work did not return"),
   	}
   	if f.running == nil {
   		f.running = make(map[K]*call[V])
   	}
   	f.running[key] = c
   	f.mu.Unlock()

   	defer func() {
   		f.mu.Lock()
   		delete(f.running, key)
   		f.mu.Unlock()
   		close(c.done)
   	}()
   	c.value, c.err = work()
   	return c.value, c.err
   }
   ```

   If the work panics, the panic goes on in the caller who started it, and the
   `defer` still wakes the others. They get the error that was there from the
   start. Without it they'd get a zero value and no error, which is a payout of
   0 for everybody. The real package panics in the waiting callers as well.

9. Pick the part by the courier's number, and lock only that part:

   ```go
   type part struct {
   	mu       sync.Mutex // guards received and last
   	received int
   	last     map[int]Position
   	_        [104]byte // 128 bytes in all, one cache line on this Mac
   }

   type Sharded struct{ parts [16]part }

   func NewSharded() *Sharded {
   	s := &Sharded{}
   	for i := range s.parts {
   		s.parts[i].last = make(map[int]Position)
   	}
   	return s
   }

   func (s *Sharded) Report(courier int, p Position) {
   	part := &s.parts[uint(courier)%16]
   	part.mu.Lock()
   	defer part.mu.Unlock()
   	part.received++
   	part.last[courier] = p
   }

   func (s *Sharded) Received() int {
   	n := 0
   	for i := range s.parts {
   		part := &s.parts[i]
   		part.mu.Lock()
   		n += part.received
   		part.mu.Unlock()
   	}
   	return n
   }

   func (s *Sharded) Snapshot() map[int]Position {
   	all := make(map[int]Position)
   	for i := range s.parts {
   		part := &s.parts[i]
   		part.mu.Lock()
   		maps.Copy(all, part.last)
   		part.mu.Unlock()
   	}
   	return all
   }
   ```

   Four goroutines on an M4 Pro, each with a courier of its own:

   | Version                  | Per report |
   | ------------------------ | ---------- |
   | One map                  | 164 ns     |
   | Sixteen, without the pad | 27 ns      |
   | Sixteen, with the pad    | 4 ns       |

   Without the last field a part has 24 bytes, so about five of them share a
   cache line. The four goroutines had four mutexes and still fought over the
   memory they lie in. That's false sharing, and this is the rare place where
   the padding pays. Whether a server with a few hundred couriers needs any of
   this is a question for a profile, and the answer is no.

   The snapshot is now put together from sixteen moments, and so is the count.
   It can show Aya as she was after Wim's last report and Wim as he was before
   it. For dots on a map nobody will mind. As before, the two calls may disagree
   with each other while reports come in. To get one moment again, take all
   sixteen locks, in order, before you copy anything.

## Chapter 10: Context, cancellation and concurrency patterns

The questions are in [chapter 10](./context-and-patterns.md#self-check).

### Self-check

1. They believe that they can stop it, because the signature says so. When they
   cancel, nothing happens. The function goes on to its end, and the caller
   waits for it. A context that nobody looks at is a broken promise, so either
   look at it or leave it out of the signature.
2. So that a name is in the buffer before the others are sent home. The other
   way around, somebody who says yes a moment later could still get his name in
   first. The buffer is there because `Offer` receives nothing until
   `asking.Wait()` has returned. Without one, even a single yes would block in
   the send, and `Wait` would never return. If only one courier could ever
   accept, one place would do. But two can say yes before either has seen the
   cancellation, and the second name needs a place too.
3. Both work. `WithoutCancel` keeps the values, so whatever the server logs
   while it is stopping can still carry a request ID or a trace. It also shows
   the reader that somebody knew about the cancellation and wanted to be free of
   it. `Background()` in the middle of a program looks like a mistake, and
   usually is.
4. With only the limit per customer, 70 customers read 280 files at a time, and
   the computer hums. With only the total, one customer can take all eight
   slots, and everybody else waits until his year is done.
5. The goroutines can be blocked on something that the server still reaches,
   such as a reply channel in a map, and then they count as alive, together with
   everybody whose channel they hold. Or each of them is stuck in a plain send
   of a variable that it captured, which the profile of Go 1.27.5 misses. There
   is a third: they aren't blocked on a channel or a lock at all, but on the
   network. All of these show up in the ordinary goroutine profile.
6. Nobody misses a recap that wasn't read. The delivery has happened, and Wim
   doesn't get his next offer until it is written down.

### Exercises

1. After 2 seconds the inner context says `context deadline exceeded` and
   `recap over 2s`. The parent's deadline is earlier, so it is the one that
   counts, and its cause comes along. The ten seconds of the inner one never
   mattered.

2. ```go
   func sleep(ctx context.Context, d time.Duration) error {
   	select {
   	case <-time.After(d):
   		return nil
   	case <-ctx.Done():
   		return ctx.Err()
   	}
   }
   ```

   Since Go 1.23 there's no need to stop the timer when the context wins. The
   garbage collector takes it.

3. `g, ctx :=` declares a new `ctx` that hides the parameter. It belongs to the
   group, and `Wait` cancels it before it returns, also when all went well. So
   `save` gets a context that is already done. Give the inner one a name of its
   own, and let `save` use the outer one:

   ```go
   g, gctx := errgroup.WithContext(ctx)
   for i := range meters {
   	g.Go(func() (err error) {
   		meters[i], err = readMonth(gctx, customer, time.Month(i+1))
   		return err
   	})
   }
   if err := g.Wait(); err != nil {
   	return err
   }
   return save(ctx, customer, meters)
   ```

   Or put the group into a function that returns the meters, as the chapter
   does. Then its context can't leak out.

4. Three. A worker that sees an error returns and doesn't come back. The others
   carry on, so three failures only make the job slower, and `Wait` reports the
   first of them. After the fourth nobody receives from `jobs`, and the loop
   blocks in its send. You don't need a pool here:

   ```go
   func sendAll(
   	ctx context.Context, orders []int,
   	send func(context.Context, int) error,
   ) error {
   	g, ctx := errgroup.WithContext(ctx)
   	g.SetLimit(4)
   	for _, order := range orders {
   		g.Go(func() error {
   			if err := ctx.Err(); err != nil {
   				return err
   			}
   			return send(ctx, order)
   		})
   	}
   	return g.Wait()
   }
   ```

   This stops at the first error. The check is in the task, so a text that
   wasn't sent always leaves an error behind. A `break` in the loop looks
   cheaper. But if the caller's deadline ends the loop, `Wait` knows of no
   error, and `sendAll` returns nil with half of the texts unsent. If the pool
   has to stay, take the context from `errgroup.WithContext`, and send in a
   `select` with `case <-ctx.Done()`. If one refused text shouldn't stop the
   others, log the error in the worker and go on with the next order.

5. The first tick comes 24 hours after the start of the process. A process that
   is replaced on most days rarely gets that old, so the photos stay. Calling
   `deleteOldPhotos` at the start as well would hide the problem, and then run
   it in the middle of every deploy. Look every few minutes for photos older
   than 30 days, and delete a limited number of them each time. Then it doesn't
   matter when the process started. The goroutine also needs a context and
   someone who waits for it, or a deploy will cut it off halfway through a
   deletion.

6. The trace ID may travel. Without it, the logs are poorer and the work is
   right. The courier who is logged in is a matter of opinion. A middleware
   finds out who it is, and the context is the usual way to get it to the
   handler. From there on pass it as a parameter, because `payouts(ctx)` with
   nobody in the context must not compile. The language is the same: read it in
   the handler, then hand it over. The database pool belongs in a field of the
   struct that uses it, since it lives as long as the program. `dryRun` is a
   parameter, always. If it gets lost on the way, the run isn't dry.

7. ```go
   func recap(
   	ctx context.Context,
   	read func(ctx context.Context, m time.Month) (int, error),
   ) (meters map[time.Month]int, missing []time.Month) {
   	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
   	defer cancel()

   	var g errgroup.Group // no WithContext: one bad month mustn't stop the others
   	g.SetLimit(4)
   	var results [12]struct {
   		meters int
   		err    error
   	}
   	for i := range results {
   		g.Go(func() error {
   			r := &results[i]
   			r.meters, r.err = read(ctx, time.Month(i+1))
   			return nil
   		})
   	}
   	g.Wait() // always nil

   	meters = map[time.Month]int{}
   	for i, r := range results {
   		if m := time.Month(i + 1); r.err != nil {
   			missing = append(missing, m)
   		} else {
   			meters[m] = r.meters
   		}
   	}
   	return meters, missing
   }
   ```

   Reading the results is safe after `Wait`, and not a moment earlier. It is
   tempting to select on `ctx.Done()` and return what is there after 5 seconds.
   Then you read elements that a goroutine may be writing, and `-race` will say
   so. Here the timeout reaches the functions that read, they give up, and
   `Wait` returns right after. How many months Bram sees depends on the archive.
   At 3.3 seconds each, he gets the first four. Say in the app that the rest is
   missing, or he will think he went hungry from May on.

8. ```go
   func fromEither(
   	ctx context.Context, first, second func(context.Context) (int, error),
   ) (int, error) {
   	ctx, cancel := context.WithCancel(ctx)
   	defer cancel()

   	type answer struct {
   		meters int
   		err    error
   	}
   	answers := make(chan answer, 2)
   	ask := func(read func(context.Context) (int, error)) {
   		meters, err := read(ctx)
   		answers <- answer{meters, err}
   	}
   	go ask(first)

   	waiting, spare := 1, time.After(500*time.Millisecond)
   	for {
   		select {
   		case a := <-answers:
   			waiting--
   			if a.err == nil || waiting == 0 && spare == nil {
   				return a.meters, a.err
   			}
   			if spare == nil {
   				continue // the other one may still have it
   			}
   		case <-spare:
   		}
   		spare = nil
   		waiting++
   		go ask(second)
   	}
   }
   ```

   The deferred `cancel` tells the loser to stop, and the buffer of two gives
   its answer a place, so its goroutine always ends. It may end a little after
   `fromEither` returns. If that bothers you, wait for both, and accept that a
   slow loser holds you up. Setting `spare` to nil switches off its case, as in
   [chapter 8](./goroutines-channels-select.md). Asking a second time after a
   pause costs little extra work, because most answers come before the 500 ms
   are over. Only do it with reads.

9. A goroutine walks through the input. For each item it makes a channel of size
   one, puts that channel into a queue, and starts the lookup, which will leave
   its result there. The consumer takes the channels in their order and waits at
   each. The queue has `n-1` places and the consumer holds one more, so at most
   `n` lookups run.

   ```go
   func inOrder[In, Out any](
   	ctx context.Context, n int, items iter.Seq[In],
   	f func(context.Context, In) Out,
   ) iter.Seq[Out] {
   	return func(yield func(Out) bool) {
   		ctx, cancel := context.WithCancel(ctx)
   		var working sync.WaitGroup
   		defer working.Wait() // runs after cancel
   		defer cancel()

   		promised := make(chan chan Out, n-1)
   		working.Go(func() {
   			defer close(promised)
   			for item := range items {
   				result := make(chan Out, 1)
   				select {
   				case promised <- result:
   					working.Go(func() { result <- f(ctx, item) })
   				case <-ctx.Done():
   					return
   				}
   			}
   		})
   		for result := range promised {
   			if !yield(<-result) {
   				return
   			}
   		}
   	}
   }
   ```

   If the caller leaves its loop early, `cancel` stops the rest and `Wait` waits
   for it. The price of the order is that one slow lookup holds up all the ones
   behind it, even if they've been ready for a while. If `ctx` is canceled from
   outside, the sequence ends early, and its last few results come from lookups
   that were told to give up. Let `Out` carry an error so that the caller can
   recognize those, and check `ctx.Err()` after the loop.

## Chapter 11: Modules, version selection and toolchains

The questions are in [chapter 11](./modules-and-versions.md#self-check).

### Self-check

1. v1.8.0, next week and next year. The good half is that nobody outside can
   change your build, and that includes somebody who takes over the library's
   account. The bad half is that the repair waits for you too. So you need
   something that tells you about it, which
   [chapter 12](./living-with-dependencies.md) sets up.
2. The published `geo`, at the version that somebody's `require` asks for. A
   `replace` counts only in the main module. If the library's code relies on
   something in that directory that was never released, its users get a compile
   error that the author has never seen.
3. The language and the defaults of its behavior. The functions are all there,
   because the standard library belongs to the compiler you run, and `go test`
   fails if you call one that is too new for your line. The garbage collector is
   the one of 1.27. That's why upgrading the compiler is worth it even if the
   line stays.
4. The `go` command reads the `go.mod` files of versions that it doesn't choose,
   to find out what they require. It checks those files as well, so their hashes
   are in the list. Only lines without `/go.mod` stand for code.
5. Which module it was, and what changed in it. Compare the hash with the one at
   `sum.golang.org/lookup/module@version`. If the public log agrees with the new
   file, the old line was wrong, perhaps from a private copy. If it agrees with
   the old line, then what she downloaded isn't what everybody else has, and
   nobody should build it.
6. Two floors always have a solution, the higher one. A floor and a ban may have
   none, and then somebody has to search or decide. Go leaves bans to the one
   module that is certain to be in the build only once, which is yours.

### Exercises

1. It was made on 6 June 2024 at 12:05:23 UTC. `v0.0.0` means that there was no
   version tag before that commit. A tag v0.1.0 would be newer than every
   version that starts with `v0.0.0`, whatever the date in it says.
2. Requirements come from the graph, and imports from `go mod why`:

   ```sh
   $ go mod graph | grep ' golang.org/x/sync@'
   github.com/jackc/pgx/v5@v5.14.1 golang.org/x/sync@v0.22.0
   golang.org/x/text@v0.41.0 golang.org/x/sync@v0.22.0
   $ go mod why -m golang.org/x/sync
   # golang.org/x/sync
   example.com/roster
   github.com/jackc/pgx/v5
   github.com/jackc/pgx/v5.test
   golang.org/x/sync/errgroup
   ```

   pgx and `x/text` both require it, and from our program the shortest way to it
   leads through pgx's own tests. Those aren't part of our build, so it stays
   out of `go.mod`.

3. Either raise the line with `go get go@1.27.0`, or do without
   `strings.CutLast`, for example with `strings.LastIndex`. In a library,
   raising the line forces every user to follow, and one line of code isn't
   worth that. In a program you decide for yourself, so raise it, and look at
   the GODEBUG defaults that change with it.
4. The `go` command reports all four lines at once:

   ```text
   go: errors parsing go.mod:
   go.mod:6:2: require example.com/units/v1: version "v1.3.0" invalid:
   	malformed module path "example.com/units/v1"
   go.mod:7:2: require example.com/geo/v2: version "v1.4.0" invalid:
   	should be v2, not v1
   go.mod:10: usage: exclude module/path v1.2.3
   go.mod:12: replacement module without version must be directory path
   	(rooted or starting with . or ..)
   ```

   Version 1 has no suffix, and a path that ends in `/v2` needs a version 2.
   `exclude` takes one version, presumably v1.2.0 with the comma. The `replace`
   swaps a module for itself, so it can go. Then `go mod tidy` removes `geo`,
   which nobody imports:

   ```text
   module example.com/receipts

   go 1.27.0

   require example.com/units v1.3.0

   exclude example.com/units v1.2.0
   ```

5. You still have v1.2.0, although no other module in the graph asks for more
   than v1.1.0. The first `go mod tidy` wrote `units v1.2.0 // indirect` into
   your own `go.mod`, and from then on that is a floor of yours. `go mod tidy`
   won't lower it, because it can't tell a leftover from a decision.
   `go get example.com/units@v1.1.0` lowers it, and this time nothing else has
   to leave. Indirect lines are worth a look now and then for this reason.
6. It has been testing the newest version of every dependency on the day it ran,
   and no two days need to agree. What it tested was never written down, so what
   you deploy from the repository is something else. Deleting `go.sum` first
   means that a changed download goes unnoticed. The repaired one builds what is
   committed, or fails:

   ```sh
   go mod tidy -diff
   go mod verify
   go test ./...
   ```

   Trying the newest versions every night is still a good idea. Do it in a
   second job, one that opens a pull request.

7. Put the setting into the one program that needs it. At the top of its
   `main.go`:

   ```go
   //go:debug urlstrictcolons=0

   // Command printer checks the addresses of the kitchen printers.
   package main
   ```

   The second program has no such line, so it gets the defaults of 1.27, which
   are strict. `go list -f '{{.ImportPath}} {{.DefaultGODEBUG}}' ./...` shows
   both. The comment has to stand above `package`, in a `main` package or a test
   file. Anywhere else it does nothing, and `go vet` complains.

8. Walk once from the main module and remember the highest version of each
   module. The versions you pass on the way still count, even those that lose:

   ```go
   func main() {
   	main, requires, err := parse(os.Stdin)
   	if err != nil {
   		log.Fatal(err)
   	}
   	selected := choose(main, requires)
   	for _, path := range slices.Sorted(maps.Keys(selected)) {
   		fmt.Println(path, selected[path])
   	}
   }

   // parse reads one requirement per line. The first line starts with the main
   // module.
   func parse(r io.Reader) (
   	main string, requires map[string][]string, err error,
   ) {
   	requires = map[string][]string{}
   	lines := bufio.NewScanner(r)
   	for lines.Scan() {
   		from, to, ok := strings.Cut(lines.Text(), " ")
   		if !ok {
   			return "", nil, fmt.Errorf("line %q has no space", lines.Text())
   		}
   		if main == "" {
   			main = from
   		}
   		if !strings.HasPrefix(to, "go@") && !strings.HasPrefix(to, "toolchain@") {
   			requires[from] = append(requires[from], to)
   		}
   	}
   	return main, requires, lines.Err()
   }

   // choose walks from main along every requirement and keeps the highest
   // version of each module.
   func choose(main string, requires map[string][]string) map[string]string {
   	selected := map[string]string{}
   	seen := map[string]bool{main: true}
   	for todo := []string{main}; len(todo) > 0; todo = todo[1:] {
   		for _, need := range requires[todo[0]] {
   			if seen[need] {
   				continue
   			}
   			seen[need] = true
   			todo = append(todo, need)
   			path, version, _ := strings.Cut(need, "@")
   			if old, ok := selected[path]; !ok || compare(version, old) > 0 {
   				selected[path] = version
   			}
   		}
   	}
   	return selected
   }

   // compare orders versions of the form v1.2.3. It knows nothing about
   // pre-releases.
   func compare(a, b string) int {
   	return slices.Compare(numbers(a), numbers(b))
   }

   func numbers(version string) []int {
   	var out []int
   	for part := range strings.SplitSeq(strings.TrimPrefix(version, "v"), ".") {
   		n, _ := strconv.Atoi(part)
   		out = append(out, n)
   	}
   	return out
   }
   ```

   ```sh
   $ cd nearby && go mod graph | mvs
   example.com/eta v1.2.0
   example.com/geo v1.4.0
   example.com/units v1.2.0
   example.com/zones v1.1.0
   ```

   For `roster` it prints the same 15 lines as `go list -m all`, without the
   main module. `numbers` counts what `Atoi` can't read as 0, so `v1.0.0-rc.1`
   comes out newer than v1.0.0, which is wrong. For real work there is
   `golang.org/x/mod/semver`, which knows about pre-releases.

## Chapter 12: Living with dependencies

The questions are in [chapter 12](./living-with-dependencies.md#self-check).

### Self-check

1. Bluemonday was at its latest release already, and that release still asks for
   x/net v0.26.0. But a version in a `go.mod` is a minimum, so our own may ask
   for more, and bluemonday then gets the newer x/net too. Its authors never
   tried the two together. That's why she ran a test of what we use bluemonday
   for.
2. The exit status follows the findings at the level you scan at, and by default
   that is functions you call. The 19 are matches on a package or a module
   version without a call to an affected function. They're worth an upgrade and
   not worth a red build.
3. The tool's requirements are lines in the library's `go.mod`, and Go reads
   those when it selects versions for the program. The highest minimum wins, no
   matter that it was asked for by a linter.
4. The one with `GOWORK=off`. A consumer downloads the module without your
   `go.work`, so they get what its `go.mod` requires. The workspace result only
   says that the checkouts on your disk fit together.
5. `GOPRIVATE` is also the default for `GONOPROXY`, so Go goes past the proxy
   and straight to the repository host. Set `GONOPROXY=none` when the proxy is
   the one that should serve private modules.
6. It answers "did I get the same bytes that the log recorded for this
   version?". Whether those bytes are correct, safe, or even the module you
   meant to type is for you to find out.

### Exercises

1. ```sh
   go list -deps -f '{{with .Module}}{{if not .Main}}{{.Path}}{{end}}{{end}}' . |
     sort -u
   go list -m all
   ```

   The first prints four modules. The second adds the program itself, and
   `golang.org/x/crypto`, `sys`, `term`, and `text`. X/net requires those four
   for packages that we never import, so no code of theirs is in the build.

2. ```sh
   govulncheck -show traces ./...
   go get golang.org/x/net@v0.38.0
   govulncheck ./...
   ```

   The trace starts in `main` and goes through `Clean`, which are both ours, and
   ends in `Tokenizer.Next`. After the upgrade the call is still there. The
   version is no longer in the affected range, so the finding is gone, and 19
   matches that we don't call remain.

3. `@none` removed one line and left the import, so the build fails with
   `no required module provides package`. Take the import out, and let `Clean`
   be what the job needs:

   ```go
   func Clean(note string) string {
   	return strings.TrimSpace(note)
   }
   ```

   The example's output becomes `<b>Don't</b> ring, the baby's asleep`, tags
   included, because they're text now. Then:

   ```sh
   go mod tidy
   go test ./...
   go mod tidy -diff
   ```

   The tidy removes the three indirect lines that `@none` left behind, and the
   last command prints nothing.

4. ```sh
   go mod vendor
   go mod edit -require=golang.org/x/net@v0.65.0
   go build .
   ```

   This fails with `inconsistent vendoring`, and names both versions. For a
   vendored build, bring `go.sum` and the copy up to date:

   ```sh
   go mod tidy
   go mod vendor
   go build .
   ```

   For a build that ignores the copy, `go mod tidy` and then
   `go build -mod=readonly .` is enough. The old `vendor/` is still lying there,
   though, and the next plain `go build` will complain about it again.

5. ```sh
   cd library
   go get -tool golang.org/x/vuln/cmd/govulncheck@v1.11.0
   cd ../caller
   go run .                       # go: updates to go.mod needed
   go mod tidy
   go list -m golang.org/x/sync   # v0.25.0
   ```

   And back:

   ```sh
   cd ../library
   go get -tool golang.org/x/vuln/cmd/govulncheck@none
   go mod tidy
   cd ../caller
   go get golang.org/x/sync@v0.22.0
   go mod tidy
   go run .
   ```

   The tidy in `library/` matters. Without it the tool line is gone and its
   requirements stay, and they were the problem. The caller needs an explicit
   downgrade, because its own `go.mod` now says v0.25.0 and nothing lowers that
   by itself.

6. ```sh
   cd workspace/app
   go mod edit -replace example.com/staffing=../staffing
   GOWORK=off go run .
   ```

   It prints `18 couriers tonight`. Only the main module's `replace` lines
   count, so somebody who imports `example.com/app` gets no replacement, and has
   no `../staffing` either. They'd be sent looking for v0.1.0, which doesn't
   exist. Publish `staffing`, and delete the line.

7. The names of private modules leak. After a comma, Go asks the next proxy when
   the first one answers 404 or 410. A typo in a private path is enough, or a
   module that the first proxy doesn't have yet, and proxy.golang.org gets to
   read the name. With this setting alone, Go also asks the public checksum
   database about every private module that isn't in `go.sum` yet, and that
   request has the name in it too.

   One proxy that serves everything is the simplest repair:

   ```sh
   GOPROXY=https://modules.dispatch.example
   GOPRIVATE=*.dispatch.example
   GONOPROXY=none
   ```

   There is no second proxy for a typo to reach. Private names stay out of the
   checksum database, because `GONOSUMDB` inherits from `GOPRIVATE`, and public
   modules are still checked against it. The proxy has to be able to fetch
   public modules, and builders have to reach `sum.golang.org` or a mirror of
   it.

   If the proxy can only serve private modules, set only
   `GOPRIVATE=*.dispatch.example` and fetch them from the Git host. Go then
   ignores `GOPROXY` for those names. A comma list with a proxy that answers 403
   for private paths it doesn't know also works, for as long as nobody changes
   the proxy.

   `GOAUTH` supplies the credentials for the HTTPS requests to the proxy, and
   for the lookup of a repository. With the Git host in play, Git also needs its
   own.

## Chapter 13: Designing and publishing a library

The questions are in [chapter 13](./publishing-a-library.md#self-check).

### Self-check

1. The invoices follow a contract that says half a cent goes up. The couriers'
   kilometers round to the even cent. A library with one rule is wrong for one
   of the two, and the documentation would only tell you which. The caller knows
   the contract, so the caller has to say it.
2. It changed what the authors may do. In v0 they could break a caller in any
   release. From v1.0.0 on they have promised not to, so a user can take every
   v1 release without reading a list of changes first.
3. The next build does the same as the last one. It keeps v1.1.1, prints
   nothing, and still can't read the old fees. Somebody finds out when they ask,
   with `go list -m -u` or a `go get` of that module.
4. It would have needed to know what callers do with the text. The signature of
   `String` didn't change. A fixed input in a test, `"38.50 EUR"`, written by
   hand and never updated together with the code, says it in one line.
5. An update would then break the build, since v2 is allowed to remove things.
   Two dependencies that need different major versions couldn't live in one
   program either. As it is, `go get -u` stays inside one import path, and the
   move to v2 is an edit that somebody makes.
6. The line is a minimum, and the `go` command enforces it for everybody who
   imports the module. A service that says `go 1.26.0` gets its own line raised.
   If its toolchain is pinned to 1.26, the build stops.

### Exercises

1. A second example for the same method needs a suffix, after an underscore and
   with a lowercase first letter:

   ```go
   func ExampleAmount_Cmp() {
   	_, err := money.New(500, money.EUR).Cmp(money.New(500, money.USD))
   	fmt.Println(errors.Is(err, money.ErrCurrencyMismatch))
   	// Output: true
   }

   func ExampleAmount_Cmp_less() {
   	order, err := money.New(350, money.EUR).Cmp(money.New(500, money.EUR))
   	fmt.Println(order, err)
   	// Output: -1 <nil>
   }
   ```

   Call it `ExampleAmount_Cmp_Less`, and `go vet` complains about a "malformed
   example suffix". It checks the names, because a wrong one would silently
   document nothing.

2. Against v1.1.3, `gorelease` suggests v1.2.0 for `IsZero`, because something
   was added. It suggests v1.1.4 for the renamed parameter and for the new error
   text. Nobody can depend on a parameter's name in Go. Somebody can depend on
   the text, and that one is on you. For the swapped constants it reports two
   incompatible changes and suggests nothing at all:

   ```text
   HalfEven: value changed from 1 to 2
   HalfUp: value changed from 2 to 1
   ```

   It's right. A service that stored a 1 in its settings would round differently
   after the update.

3. Publish v1.2.1, which retracts the accident and itself:

   ```text
   // Deprecated: use example.com/money/v2, where Currency is a closed set.
   module example.com/money

   go 1.27.0

   retract (
   	v1.1.1 // String and MarshalText changed their format. Use v1.1.2.
   	v1.2.0 // Published by accident.
   	v1.2.1 // Contains only retractions.
   )
   ```

   `go list -m example.com/money@latest` gives v1.1.3 again. Whoever has v1.2.0
   and asks for `@latest` is downgraded, and `go get` says so. Two old lines
   have to stay, because the `go` command reads only the newest `go.mod`.
   Without the one for v1.1.1, the Friday release would be back in the list.
   Without the comment at the top, the module would no longer be deprecated.

4. The three shares of 5.00 come to 5.01, because each one is rounded without
   knowing about the others. The error is thrown away, so a bill for 0 people
   gives an empty list, and nobody hears that `MulRate` refused. And a negative
   `n` makes `make` panic. Let `Allocate` do it:

   ```go
   // Split divides total into n parts that differ by at most one cent.
   func Split(total money.Amount, n int) ([]money.Amount, error) {
   	if n < 1 {
   		return nil, fmt.Errorf("split %v into %d parts", total, n)
   	}
   	parts, err := total.Allocate(slices.Repeat([]int64{1}, n)...)
   	if err != nil {
   		return nil, fmt.Errorf("split %v: %w", total, err)
   	}
   	return parts, nil
   }
   ```

   Test the property that matters, which is that the parts add up to the whole:

   ```go
   func TestSplitLosesNothing(t *testing.T) {
   	for _, cents := range []int64{0, 1, 500, -500} {
   		whole := money.New(cents, money.EUR)
   		parts, err := Split(whole, 3)
   		if err != nil {
   			t.Fatal(err)
   		}
   		var sum money.Amount
   		for _, part := range parts {
   			if sum, err = sum.Add(part); err != nil {
   				t.Fatal(err)
   			}
   		}
   		if sum != whole {
   			t.Errorf("parts of %v add up to %v", whole, sum)
   		}
   	}
   }
   ```

5. Two test files use `encoding/json/v2`. In `example_test.go`, import
   `encoding/json` instead, and nothing else changes. In `amount_test.go`, keep
   the round trip through the old package. Move the one through v2 into a file
   of its own, which only exists for Go 1.27 and newer:

   ```go
   //go:build go1.27

   package money

   import (
   	"encoding/json/v2"
   	"testing"
   )

   func TestJSONv2RoundTrip(t *testing.T) {
   	for _, a := range []Amount{{}, New(-4350, EUR), New(7, JPY)} {
   		data, err := json.Marshal(a)
   		if err != nil {
   			t.Fatalf("marshal %v: %v", a, err)
   		}
   		var back Amount
   		if err := json.Unmarshal(data, &back); err != nil || back != a {
   			t.Errorf("%v became %s became %v, %v", a, data, back, err)
   		}
   	}
   }
   ```

   Then run the tests with both, `go test ./...` and
   `GOTOOLCHAIN=go1.26.12 go test ./...`. It's a patch release, since the
   package itself didn't change and nobody loses anything. Raising the line
   again would be a minor one. `money/v2` takes the same changes and one more.
   Its `TestCurrencyText` uses the new package too, so let it call `jsonv1`.

6. The file server does the work, and the handler around it prints:

   ```go
   files := http.FileServer(http.Dir(os.Args[1]))
   server := &http.Server{
   	Addr: "127.0.0.1:8113",
   	Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
   		fmt.Println(r.Method, r.URL.Path)
   		files.ServeHTTP(w, r)
   	}),
   	ReadHeaderTimeout: 5 * time.Second,
   }
   log.Fatal(server.ListenAndServe())
   ```

   With an empty cache:

   ```text
   GET /example.com/money/@v/list
   GET /example.com/@v/list
   GET /example.com/money/@v/v1.1.3.info
   GET /example.com/money/@v/v1.1.3.mod
   GET /example.com/money/@v/v1.1.3.zip
   ```

   The second line is there because `example.com/money` could also be a package
   in a module called `example.com`. The command asks for every path that might
   contain it. The second time you see only the two lists. A version never
   changes, so its files come from the module cache, and "which is the latest?"
   is the one question that has to be asked again.

7. A v1 amount with a currency that nobody checked can't be converted, so the
   function returns an error:

   ```go
   // ToV2 returns the same amount in version 2. It fails for a currency that v1
   // let in without a check.
   func ToV2(a money.Amount) (moneyv2.Amount, error) {
   	if a == (money.Amount{}) {
   		return moneyv2.Amount{}, nil
   	}
   	c, err := moneyv2.ParseCurrency(a.Currency().Code())
   	if err != nil {
   		return moneyv2.Amount{}, fmt.Errorf("%d minor units: %w", a.Minor(), err)
   	}
   	return moneyv2.New(a.Minor(), c), nil
   }
   ```

   The zero value has no currency and needs a line of its own, or every empty
   sum becomes an error. Keep this function in the service, and delete it with
   the last import of v1. In the library it would make each major version depend
   on the other.

8. Publish `example.com/geo/v2` first. Then the last v1 release forwards to it:

   ```go
   // Package geo measures.
   //
   // Deprecated: use example.com/geo/v2.
   package geo

   import geov2 "example.com/geo/v2"

   // Point is a place on a flat map, in meters.
   //
   //go:fix inline
   type Point = geov2.Point

   // Meters returns the meters between a and b.
   //
   //go:fix inline
   func Meters(a, b Point) float64 { return geov2.Distance(a, b) }
   ```

   The alias makes the old and the new `Point` one type, so callers can move one
   file at a time without converting anything. After `go fix ./...` the caller
   reads:

   ```go
   import (
   	"fmt"

   	geo0 "example.com/geo/v2"
   	geov2 "example.com/geo/v2"
   )

   func main() {
   	kitchen, door := geo0.Point{X: 0, Y: 0}, geo0.Point{X: 300, Y: 400}
   	fmt.Println(geov2.Distance(kitchen, door))
   }
   ```

   It compiles, and it's correct, and nobody would write it. Each fix brought
   its own import. Delete one, let your editor rename the other, and run
   `go mod tidy`, which drops v1 from `go.mod`.

   `gorelease` rejects the forwarding release. It calls `Point` and `Meters`
   incompatible and suggests no version, because it compares types by their
   path. Callers don't notice, since the old name is an alias. This is a time to
   overrule it, and v1.3.0 is the right number.

   This doesn't work for `money`. There the type itself changed, and an alias
   can't say that.

## Chapter 14: Releasing programs

The questions are in [chapter 14](./releasing-programs.md#self-check).

### Self-check

1. The commit is known, and the changes on top of it aren't. Build information
   says that there were some, and nothing about what they were. Two things
   prevent a repeat. The address is no longer edited into the code, because the
   linker can set it. And GoReleaser refuses to release from a working directory
   with changes in it.
2. The image was built without `.git`, or the module is in a subdirectory of a
   repository whose root has no `go.mod`. Look for the `vcs.` lines. In the
   first case there are none. In the second there's a `vcs.revision`, although
   the version is `(devel)`. A build with `-buildvcs=false`, or with `go run`,
   looks like the first case.
3. `go build` works on your main module, and there `replace` is your own
   decision about your own disk. `go install` with a version builds for somebody
   who has only the published module. A `replace` with a directory would point
   to nothing there. Ignoring it would build something else than you tested, so
   the go command does neither and stops.
4. Cgo. When you cross-compile from the Mac it's off, so the program contains
   Go's own code for looking up names and needs no library. On the Linux machine
   it's on if there is a C compiler, and the program then needs the C library it
   was built with. Alpine has a different one. Set `CGO_ENABLED=0` in both
   places.
5. You know that the file is the one in the list, so it wasn't damaged on the
   way. You don't know who wrote the list. For that you need a signature, and a
   public key that you didn't get from the same page.
6. Because the program contains a standard library, and that may have a hole by
   now. Build the released tag again without `-s`, and
   `govulncheck -mode=binary` on that file tells you. The new release needs a
   new version, so that you can see who has it.

### Exercises

1. Ask the file:

   ```sh
   go version -m "$(which dlv)"
   go version -m "$(which dlv)" | grep -c '	dep'
   ```

   The first line has the Go version, `mod` has the program's own version, and
   every `dep` is a module inside it. Our `dlv` is v1.28.0, built with Go
   1.27.5, with 17 modules. If the version is `(devel)`, somebody built it from
   a directory.

2. `go version "$(go env GOPATH)/bin"` prints one line for each program, unless
   you have set `GOBIN`. To bring an old one up to date, take its `path` line
   from `go version -m` and install that path again with `@latest`. The program
   may not have a newer version. It still gets a newer standard library, which
   is a good reason to do it.

3. The variable is `GOARM`, and its values are 5, 6, and 7:

   ```sh
   GOOS=linux GOARCH=arm GOARM=7 go build -o dispatchctl-pi ./cmd/dispatchctl
   ```

   `file` calls the result a "32-bit LSB executable, ARM". The first Raspberry
   Pi and the Zero need `GOARM=6`. When you don't know which one you have,
   take 6. It runs on the later ones too.

4. There are three mistakes, and each of them alone gives you an empty version.
   The linker wants the full import path of the package. It looks for `Version`,
   and the variable is called `version`. And the variable gets its value from a
   function call, which runs at the start and overwrites whatever the linker
   did.

   ```go
   var version string
   ```

   ```sh
   go build -ldflags "-X example.com/dispatch/internal/build.version=$(
     git describe --tags)" ./cmd/dispatchctl
   ```

   We'd delete the script because Go stamps the tag by itself, and
   `debug.ReadBuildInfo` reads it. None of the three mistakes made a sound.

5. Commit the deletion first. Otherwise the missing file is itself a change, and
   you see `+dirty` for the wrong reason. After that the program is dirty
   because of `dist/`. You can't run a Windows program on your Mac to ask it,
   but `go version -m` reads all six. Put this under the build:

   ```yaml
   hooks:
     post:
       - cmd: sh -c "! go version -m {{ .Path }} | grep dirty"
         output: true
   ```

   The `!` turns "found" into a failure, and `output` shows the line that was
   found. The release now ends with "post hook failed: exit status 1". Put
   `/dist/` back into `.gitignore`, commit, and it succeeds. Keep the hook. It
   costs nothing.

6. Cgo is on when the job runs on Linux with a C compiler, so the program needs
   a C library that Alpine doesn't have. The clone has no tags, so the version
   is made up from the commit. And the build date changes the file each time.

   ```sh
   git clone "$REPO" src && cd src
   CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" ./cmd/dispatchctl
   ```

   If somebody wants the date, `vcs.time` is in there already. It's the time of
   the commit, and it is the same for everybody who builds it.

7. `shiftprint` sends no name, so you can't recognize it by one. You can
   recognize what it does. Everything else that a nameless program tries is
   still refused:

   ```go
   // shiftprintEnds is when support has a shiftprint that sends its name.
   var shiftprintEnds = time.Date(2027, time.February, 1, 0, 0, 0, 0, time.UTC)

   func refuseOld(next http.Handler, now func() time.Time) http.Handler {
   	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
   		nameless := strings.HasPrefix(r.UserAgent(), "Go-http-client/")
   		shiftprint := r.Method == http.MethodGet && r.URL.Path == "/shifts" &&
   			now().Before(shiftprintEnds)
   		if !nameless || shiftprint {
   			next.ServeHTTP(w, r)
   			return
   		}
   		http.Error(w, tooOld, http.StatusBadRequest)
   	})
   }
   ```

   The server passes `time.Now`. A test passes a function that returns one
   second before the date, and then the date itself, and expects the shifts the
   first time and a 400 the second. The exception ends by itself. The price is
   that an October `dispatchctl` can list shifts until then, too. (Send the
   error as JSON, as the chapter does. We've shortened it here.)

8. [`why`](./code/lessons/release/why/main.go) puts everything that
   `buildinfo.ReadFile` returns into one map for each file, and prints the keys
   whose values differ. The lab also builds Ruben's program for your own
   machine, in `ruben/dispatchctl`. That one and ours:

   ```text
   build CGO_ENABLED: "0", "1"
   build vcs.modified: "true", "false"
   build vcs.revision: "a189597b2fa6...", "879cbc606c43..."
   build vcs.time: "2026-10-28T16:12:40Z", "2026-12-16T11:20:18Z"
   go: "go1.27.2", "go1.27.5"
   mod: "example.com/dispatch v0.0.0-...+dirty", "example.com/dispatch v1.0.1"
   ```

   A setting that only one of the files has must show up as well, so go over the
   keys of both maps. It can't explain every difference. `-ldflags` isn't
   recorded when you build with `-trimpath`, so two programs can differ in a
   `-X` value while `why` prints nothing.

9. Cut the version out, compare three numbers, and decide about the odd ones:

   ```go
   // allowed reports whether a program with this User-Agent may talk to us.
   func allowed(agent string, least [3]int) bool {
   	version, ok := strings.CutPrefix(agent, "dispatchctl/")
   	if !ok || version == "devel" {
   		return true
   	}
   	version, _, _ = strings.Cut(strings.TrimPrefix(version, "v"), "+")
   	version, _, _ = strings.Cut(version, "-")
   	parts := strings.Split(version, ".")
   	if len(parts) != len(least) {
   		return false
   	}
   	var got [3]int
   	for i, part := range parts {
   		n, err := strconv.Atoi(part)
   		if err != nil {
   			return false
   		}
   		got[i] = n
   	}
   	return slices.Compare(got[:], least[:]) >= 0
   }
   ```

   `devel` is a developer with `go run`, and we let that in. A pre-release
   counts as the version that it leads to, because whoever tests v1.2.0-rc.1 has
   the new behavior. A strict comparison would refuse it, and
   `golang.org/x/mod/semver` gives you that one. A version that we can't read is
   refused, since a program that calls itself `dispatchctl` should be able to
   say which. A build from a clone without tags is `v0.0.0-…`, so it's refused
   as well. Test `v1.10.0` against a minimum of `v1.2.0`: if you compare the
   texts, it loses. And remember that anybody can send any `User-Agent`. This
   helps people with an old copy, and it doesn't protect anything.

## Chapter 15: Files and streams

The questions are in [chapter 15](./files-and-streams.md#self-check).

### Self-check

1. One very long row. `csv.Reader` has to hold a complete row before it can give
   it to you, and a quote that is never closed turns the rest of the file into a
   single row. Everything else has a fixed size: the buffers, and what gzip
   remembers of the text it has just seen. If the log came from strangers, a
   limit in front of the reader would be in order.
2. The rename only works within one file system, and the system's directory for
   temporary files is often on another. You could copy the file across instead,
   but then the name exists for a while with half of the content behind it. That
   is the bug we started with.
3. It stops names like `../secrets.env` and `/etc/passwd`, because those are
   visible in the text of the name. It doesn't know what is on the disk, so
   `latest.pdf` passes, even if that is a link to somewhere else.
   `os.OpenInRoot` checks while it opens, which leaves no moment in between.
4. A scanner stopped at a long line and nobody called `Err`. An `io.LimitReader`
   ended the file at its limit. A buffered writer wasn't flushed, so the end
   never got into the file. The pipe that was closed with `Close` after an error
   is a fourth, and a loop that returns at `io.EOF` before it looks at `n` is a
   fifth.
5. A tar archive has the name and size of each file right in front of its data.
   A zip archive has its list of files at the end, and the list says where each
   one starts. The price of unpacking early is that you trust data before the
   checksum has been compared, so you need a way to throw it all away again.

### Exercises

The code for all of them is in
[`solutions_test.go`](./code/lessons/streams/solutions_test.go).

1. `Scan` reads ahead by a buffer at a time, and stops when you stop:

   ```go
   func Head(dst io.Writer, src io.Reader, n int) error {
   	zr, err := gzip.NewReader(src)
   	if err != nil {
   		return err
   	}
   	in := bufio.NewScanner(zr)
   	for ; n > 0 && in.Scan(); n-- {
   		if _, err := fmt.Fprintln(dst, in.Text()); err != nil {
   			return err
   		}
   	}
   	return in.Err()
   }
   ```

   Pass it `io.TeeReader(file, &seen)`, where `seen` is a `meter`. For two lines
   of a compressed file of 309,809 bytes, ours counted 8,192. Mind the order in
   the loop. With `in.Scan() && n > 0` you'd read one line more than you print.

2. A writer that counts, and remembers how many dots it has printed:

   ```go
   type progress struct {
   	dots      io.Writer
   	bytes, mb int
   }

   func (p *progress) Write(b []byte) (int, error) {
   	p.bytes += len(b)
   	for ; p.mb < p.bytes/1_000_000; p.mb++ {
   		fmt.Fprint(p.dots, ".")
   	}
   	return len(b), nil
   }
   ```

   Call `Export(dst, io.TeeReader(log, &progress{dots: os.Stderr}))`. It counts
   the log that was read, which is what you want, because you know the size of
   the log before you start.

3. `os.Create` empties the file, so an error on the way loses the notes from
   yesterday as well. The deferred `Flush` and the deferred `Close` both return
   errors that nobody sees, and a full disk is reported by exactly those two.
   (The errors of `Fprintln` are ignored too, but a `bufio.Writer` remembers the
   first one and returns it from `Flush`.) With `Save` there is little left to
   do:

   ```go
   func saveNotes(name string, notes []string) error {
   	return Save(name, func(w io.Writer) error {
   		out := bufio.NewWriter(w)
   		for _, note := range notes {
   			fmt.Fprintln(out, note)
   		}
   		return out.Flush()
   	})
   }
   ```

4. It reads the whole stream, hands over as much as fits into `p`, and forgets
   the rest. Five letters fit into any buffer. Of 2,000 letters, `io.ReadAll`
   received 512 and no error. It also holds all of the input in memory, which is
   what a reader should spare you. One that changes bytes in place needs no
   buffer of its own:

   ```go
   func (u upper) Read(p []byte) (int, error) {
   	n, err := u.r.Read(p)
   	for i, c := range p[:n] {
   		if 'a' <= c && c <= 'z' {
   			p[i] = c - 'a' + 'A'
   		}
   	}
   	return n, err
   }
   ```

   `bytes.ToUpper` would be wrong even here. A letter of two bytes can be split
   between two calls, and some letters change their length in upper case.

5. Clone the row before you change it, because it belongs to the caller:

   ```go
   const risky = "=+-@\t\r\n"

   func Sheet(w io.Writer, rows [][]string) error {
   	if _, err := io.WriteString(w, "\ufeff"); err != nil {
   		return err
   	}
   	out := csv.NewWriter(w)
   	out.Comma = ';'
   	for _, row := range rows {
   		row = slices.Clone(row)
   		for i, field := range row {
   			if field != "" && strings.ContainsRune(risky, rune(field[0])) {
   				row[i] = "\t" + field
   			}
   		}
   		if err := out.Write(row); err != nil {
   			return err
   		}
   	}
   	out.Flush()
   	return out.Error()
   }
   ```

   The tab in front is what OWASP suggests for Excel. It has two costs. A
   program that reads the file later finds the tab in the data, and a negative
   number gets one as well. So use this for sheets that people look at, and only
   on columns that people typed. OWASP also lists full-width variants of these
   characters, which matter in some locales and are missing here.

6. An empty answer without an error would be a trap, so "none" is an error that
   callers can match. A file that disappears during the walk is skipped, since
   nobody could open it any more:

   ```go
   func Newest(fsys fs.FS) (string, error) {
   	var newest string
   	var changed time.Time
   	visit := func(name string, d fs.DirEntry, err error) error {
   		if err != nil {
   			return err
   		}
   		if d.IsDir() || path.Ext(name) != ".gz" {
   			return nil
   		}
   		info, err := d.Info()
   		if errors.Is(err, fs.ErrNotExist) {
   			return nil // removed since the directory was read
   		}
   		if err != nil {
   			return err
   		}
   		if newest == "" || info.ModTime().After(changed) {
   			newest, changed = name, info.ModTime()
   		}
   		return nil
   	}
   	if err := fs.WalkDir(fsys, ".", visit); err != nil {
   		return "", err
   	}
   	if newest == "" {
   		return "", fmt.Errorf("find export: %w", fs.ErrNotExist)
   	}
   	return newest, nil
   }
   ```

7. `testing/synctest` (Go 1.25) runs the test in a bubble and fails when a
   goroutine in it stays blocked after the test function has returned. `endless`
   is a reader that repeats one row forever, so the export can't finish by
   itself:

   ```go
   func TestExportStopsWhenClosed(t *testing.T) {
   	synctest.Test(t, func(t *testing.T) {
   		export := ExportReader(endless{"1,2,3,4,5,riding\n"})
   		if _, err := export.Read(make([]byte, 100)); err != nil {
   			t.Fatal(err)
   		}
   		export.Close()
   	})
   }
   ```

   Without the `Close`, it ends with "deadlock: main bubble goroutine has exited
   but blocked goroutines remain".

8. Sort in parts. Read as many rows as you can afford, sort them, and write them
   to a temporary file. When the log is finished, you have a number of files
   that are each in order. Open all of them, look at the next row of each, and
   write the smallest:

   ```go
   func merge(dst io.Writer, head []string, runs []*run) error {
   	out := csv.NewWriter(dst)
   	if err := out.Write(head); err != nil {
   		return err
   	}
   	for {
   		var first *run
   		for _, r := range runs {
   			if r.next != nil && (first == nil || byCourier(r.next, first.next) < 0) {
   				first = r
   			}
   		}
   		if first == nil {
   			out.Flush()
   			return out.Error()
   		}
   		if err := out.Write(first.next); err != nil {
   			return err
   		}
   		if err := first.advance(); err != nil {
   			return err
   		}
   	}
   }
   ```

   The log is already in order of time. Because each part is sorted with
   `slices.SortStableFunc`, and `<` prefers the earlier file among equals, the
   minutes of each courier stay in order without another comparison. With 50,000
   rows at a time, December makes 23 files, and the program stays under 50 MB.
   Looking at 23 rows for each one you write is fine. With thousands of files
   you'd use `container/heap`. The rest of the program is in the file.

## Chapter 16: JSON and other encodings

The questions are in [chapter 16](./json-and-encodings.md#self-check).

### Self-check

1. Any body without an amount, any amount of `null`, and any amount of 0. None
   of them contains an unknown name. `validate` catches all three, because it
   looks at the value and doesn't care how it came to be 0.
2. Because of who can repair it. A sender who gets our API wrong should hear
   about it, and an error is how they hear. When somebody else adds a member to
   their answer, that isn't a mistake, and refusing it only stops us.
3. A nil slice that was `null` and is now `[]`, a 0 or `false` with `omitempty`
   that used to be left out and now appears, and `<`, `>`, and `&` that are no
   longer escaped. Tests that decode the answer with the same Go types can miss
   all three.
4. A missing tip would arrive as 0, and copying it would delete the tip. The
   empty struct can't tell what was sent from what wasn't.
5. The options, such as `RejectUnknownMembers`, because `UnmarshalJSON` only
   gets bytes. Write `UnmarshalJSONFrom` and call `json.UnmarshalDecode` with
   the decoder you were given. The decoder carries the options.
6. Nanoseconds were a mistake that the authors didn't want to keep. Any other
   default would have changed the output of programs that move from v1, in
   silence. An error is noticed the first time the code runs.

### Exercises

1. v2 prints `{"meters":0,"taken_at":null}` and v1 prints `{"taken_at":null}`.
   In v2, `omitempty` asks about the JSON, and `0` isn't empty JSON, while `[]`
   is. `omitzero` asks about the Go value in both, so `bonus` is gone twice. A
   nil pointer without an option is `null` in both.
2. JSON sees only exported fields, and names that start with a small letter
   aren't exported. v1 writes `{}`. v2 returns an error that says
   `Go struct has no exported fields`. With capitals, and tags for the names
   that clients see:

   ```go
   type tip struct {
   	Courier int64 `json:"courier"`
   	Cents   int64 `json:"cents"`
   }
   ```

3. Two methods, and both can refuse. A map uses them for its keys without
   further work, so `map[state]int{riding: 41}` becomes `{"riding":41}`.

   ```go
   func stateNames() [3]string {
   	return [3]string{free: "free", riding: "riding", paused: "paused"}
   }

   func (s state) MarshalText() ([]byte, error) {
   	names := stateNames()
   	if s < 0 || int(s) >= len(names) {
   		return nil, fmt.Errorf("no state %d", int(s))
   	}
   	return []byte(names[s]), nil
   }

   func (s *state) UnmarshalText(text []byte) error {
   	names := stateNames()
   	i := slices.Index(names[:], string(text))
   	if i < 0 {
   		return fmt.Errorf("no state %q", text)
   	}
   	*s = state(i)
   	return nil
   }
   ```

4. `UnmarshalDecode` sees a `*claim`, finds that it has an `UnmarshalJSONFrom`,
   and calls it. That's the method we're in, so it goes round until the stack is
   full. A new type with the same fields has none of the methods. The decoder is
   passed on, and the caller's options go with it.

   ```go
   func (c *claim) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
   	type plain claim
   	p := plain(*c)
   	if err := json.UnmarshalDecode(dec, &p); err != nil {
   		return err
   	}
   	if p.Cents <= 0 {
   		return errors.New("amount must be above zero")
   	}
   	*c = claim(p)
   	return nil
   }
   ```

5. `e` lives outside the loop, and decoding merges. An order without a tip keeps
   the tip of the order before it. Two lines are enough for the test, one with a
   tip and one without:

   ```go
   func TestTotalForgetsTheLastTip(t *testing.T) {
   	got, err := total(strings.NewReader("{\"tip\":500}\n{\"order\":2}\n"))
   	if got != 500 || err != nil {
   		t.Errorf("total = %d, %v, want 500", got, err)
   	}
   }
   ```

   The second bug is the `break` for every error. A broken line in the middle
   looks like the end of the file, and the total is too small and says nothing.

   ```go
   func total(r io.Reader) (int64, error) {
   	dec := jsontext.NewDecoder(r)
   	var sum int64
   	for {
   		var e event
   		err := json.UnmarshalDecode(dec, &e)
   		if errors.Is(err, io.EOF) {
   			return sum, nil
   		}
   		if err != nil {
   			return 0, err
   		}
   		sum += e.Tip
   	}
   }
   ```

6. Decode into a string first, so that `5` is refused by the decoder. `"soon"`
   is refused by `ParseDuration`, and so is `null`, which arrives as an empty
   text. If you'd rather have `null` mean 0, that's a decision for one more
   `if`.

   ```go
   func durations() json.Options {
   	return json.JoinOptions(
   		json.WithMarshalers(json.MarshalToFunc(
   			func(enc *jsontext.Encoder, d time.Duration) error {
   				return enc.WriteToken(jsontext.String(d.String()))
   			})),
   		json.WithUnmarshalers(json.UnmarshalFromFunc(
   			func(dec *jsontext.Decoder, d *time.Duration) error {
   				var text string
   				if err := json.UnmarshalDecode(dec, &text); err != nil {
   					return err
   				}
   				parsed, err := time.ParseDuration(text)
   				if err != nil {
   					return err
   				}
   				*d = parsed
   				return nil
   			})),
   	)
   }
   ```

7. `ReadValue` returns one report as the bytes it came in. Decode those into a
   struct that knows only the courier, and write the bytes, not the struct.
   Members you don't know and numbers too large for a float keep their values.
   The encoder can change whitespace, and escapes in strings. Memory depends on
   the largest report, not their count.

   ```go
   func only(w io.Writer, r io.Reader, courier int64) error {
   	dec, enc := jsontext.NewDecoder(r), jsontext.NewEncoder(w)
   	if tok, err := dec.ReadToken(); err != nil {
   		return err
   	} else if tok.Kind() != jsontext.KindBeginArray {
   		return fmt.Errorf("want an array, got %s", tok.Kind())
   	}
   	if err := enc.WriteToken(jsontext.BeginArray); err != nil {
   		return err
   	}
   	for dec.PeekKind() != jsontext.KindEndArray {
   		value, err := dec.ReadValue()
   		if err != nil {
   			return err
   		}
   		var who struct {
   			Courier int64 `json:"courier_id"`
   		}
   		if err := json.Unmarshal(value, &who); err != nil {
   			return err
   		}
   		if who.Courier != courier {
   			continue
   		}
   		if err := enc.WriteValue(value); err != nil {
   			return err
   		}
   	}
   	if _, err := dec.ReadToken(); err != nil {
   		return err
   	}
   	return enc.WriteToken(jsontext.EndArray)
   }
   ```

   On an error, the output is half written. Send it to a temporary file and
   rename it, as in [chapter 15](./files-and-streams.md).

8. The method only runs when the member is there, and that is the information
   you need. A pointer inside tells `null` from a value.

   ```go
   // Optional tells a member that was left out from one that was null.
   type Optional[T any] struct {
   	Sent  bool
   	Value *T // nil if the member was null
   }

   func (o *Optional[T]) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
   	o.Sent = true
   	return json.UnmarshalDecode(dec, &o.Value)
   }

   func (o Optional[T]) MarshalJSONTo(enc *jsontext.Encoder) error {
   	return json.MarshalEncode(enc, o.Value)
   }
   ```

   `Optional[int64]` with `omitzero` in its tag gives back `{}`, `{"tip":null}`,
   and `{"tip":0}` as they came.

## Chapter 17: HTTP servers and clients

The questions are in [chapter 17](./http-servers-and-clients.md#self-check).

### Self-check

1. On HTTP/1.1 the client waits for 20 seconds and gets a closed connection,
   `EOF` in Go. The handler never learns of it, since its writes go into a
   buffer. On HTTP/2 the client gets an `INTERNAL_ERROR` after 15 seconds, and
   the context of the handler ends. In both cases a log around the handler can
   still say 200. Give the work a deadline of a few seconds through the context,
   so that the handler can answer 504 while the connection is still good.
2. Because of the status. Once `stream` has sent its first line, the answer is a
   200 for good, and a wrong token deserves a 404. A browser treats the two very
   differently: it gives up on a 404, and it would come back to a 200 again and
   again.
3. The browser takes the closed stream for a lost connection and asks again
   after the `retry` time. The server says "delivered" again, and so on, every
   two seconds for each page that is still open. You pay, with requests that
   can't have an answer anybody needs. One `source.close()` ends it.
4. An `EventSource` tries again after a network error. After an answer with a
   status other than 200 it closes for good. The maps that were unlucky enough
   to reconnect during the four seconds got the 502. The page has to look for
   `readyState === EventSource.CLOSED` and start over itself.
5. A new connection for every call, with a new TLS handshake, and a growing
   number of idle connections. Each transport keeps its own, and nobody will use
   them again. A bare `http.Transport{}` has no `IdleConnTimeout` either, so
   they stay open until the server has had enough. Clients and transports are
   safe to share, and sharing is what they are for.
6. You told Go that the request may be repeated. If a connection from the pool
   turns out to be dead, the transport sends the `POST` a second time without
   asking. The service doesn't know the header, so it may do the work twice.

### Exercises

The code is in `lessons/web/solutions_test.go`, apart from exercises 5 and 7,
which change `dispatch-flat`.

1. The last column is the start of the answer, or the address of the redirect:

   ```text
   GET /orders/7 200 order id="7"
   GET /orders/7/tip 200 below order id="7"
   GET /orders/ 200 everything else
   GET /orders//7 307 /orders/7
   POST /orders/7 405 Method Not Allowed
   ```

   The third line surprises people. `{id}` needs a segment with something in it,
   so `/orders/` falls through to `GET /`. The mux cleans the double slash and
   sends the client to the clean address with a 307. All three patterns are for
   `GET`, so the `POST` is refused before any handler runs.

2. `WriteHeader` sends the headers as they are at that moment. What you set
   afterwards goes nowhere, without an error. The server then looks at the first
   bytes of the body, finds text, and says `text/plain; charset=utf-8`. Set the
   header first:

   ```go
   func created(w http.ResponseWriter, r *http.Request) {
   	w.Header().Set("Content-Type", "application/json")
   	w.WriteHeader(http.StatusCreated)
   	if err := json.MarshalWrite(w, map[string]int{"id": 1048211}); err != nil {
   		log.Print("answering: ", err)
   	}
   }
   ```

3. The error comes from `MaxBytesReader`, through whatever `save` wraps around
   it, so look for its type. (The deadlines from the chapter are left out here.)

   ```go
   func photos(limit int64, save func(io.Reader) error) http.HandlerFunc {
   	return func(w http.ResponseWriter, r *http.Request) {
   		err := save(http.MaxBytesReader(w, r.Body, limit))
   		if tooLarge, ok := errors.AsType[*http.MaxBytesError](err); ok {
   			http.Error(w, fmt.Sprintf("a photo may have %d bytes", tooLarge.Limit),
   				http.StatusRequestEntityTooLarge)
   			return
   		}
   		if err != nil {
   			http.Error(w, "the photo did not arrive", http.StatusBadRequest)
   			return
   		}
   		w.WriteHeader(http.StatusNoContent)
   	}
   }
   ```

   With a limit of 4, four bytes get a 204 and five get a 413. If `save` uses
   `%v` where it should use `%w`, the type is lost and the test tells you.

   A full disk is our fault and not the photo's. It deserves a 500 and a line in
   the log. Let `save` mark that error, and check for it before the 400.

4. `http.Get` has no timeout. `defer` stands before the check of the error, and
   `resp` is nil when `Get` fails, so the first network error is a panic. The
   deferred calls all wait for the end of the function. A body that was read to
   its end has given its connection back by then, but every long error page
   keeps one until the last ride is done. A 500 with a JSON body counts as 0
   meters, and so does one that can't be decoded. (That makes five. The sum is
   also returned as if nothing had happened.) A function for one ride solves the
   `defer`:

   ```go
   func totalMeters(
   	ctx context.Context, client *http.Client, urls []string,
   ) (int, error) {
   	total := 0
   	for _, url := range urls {
   		meters, err := meters(ctx, client, url)
   		if err != nil {
   			return 0, fmt.Errorf("ride %s: %w", url, err)
   		}
   		total += meters
   	}
   	return total, nil
   }

   func meters(ctx context.Context, client *http.Client, url string) (int, error) {
   	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
   	if err != nil {
   		return 0, err
   	}
   	resp, err := client.Do(req)
   	if err != nil {
   		return 0, err
   	}
   	defer resp.Body.Close()
   	if resp.StatusCode != http.StatusOK {
   		return 0, errors.New(resp.Status)
   	}
   	var ride struct {
   		Meters int `json:"meters"`
   	}
   	err = json.UnmarshalRead(io.LimitReader(resp.Body, maxAnswer), &ride)
   	return ride.Meters, err
   }
   ```

5. Ask the error and the request, in front of `statusOf`:

   ```go
   gone := errors.Is(r.Context().Err(), context.Canceled)
   if gone && errors.Is(err, context.Canceled) {
   	w.WriteHeader(499) // nobody receives it, but logRequests writes it down
   	return
   }
   ```

   If you only return, `logRequests` writes down the 200 it started from. Our
   own timeout ends the context with `context.DeadlineExceeded`, so it still
   reaches `statusOf` and becomes a 504. Each half of the condition keeps a bug
   visible. A query that something else canceled, while the customer waits,
   stays a 500. So does a real failure that happens to come after the customer
   has left.

6. ```go
   type Event struct {
   	ID, Name, Data string
   }

   // Events reads an event stream. The last pair has an error, unless the stream
   // ended cleanly.
   func Events(r io.Reader) iter.Seq2[Event, error] {
   	return func(yield func(Event, error) bool) {
   		var id, name string
   		var data []string
   		lines := bufio.NewScanner(r)
   		for lines.Scan() {
   			if lines.Text() == "" {
   				event := Event{id, cmp.Or(name, "message"), strings.Join(data, "\n")}
   				if data != nil && !yield(event, nil) {
   					return
   				}
   				name, data = "", nil
   				continue
   			}
   			field, value, _ := strings.Cut(lines.Text(), ":")
   			value = strings.TrimPrefix(value, " ")
   			switch field {
   			case "id":
   				id = value
   			case "event":
   				name = value
   			case "data":
   				data = append(data, value)
   			}
   		}
   		if err := lines.Err(); err != nil {
   			yield(Event{}, err)
   		}
   	}
   }
   ```

   A comment is a field with an empty name, so the `switch` passes over it. `id`
   lives outside of the reset, because the format says that it stays until the
   next one. An event that was cut off never sees its empty line, so nobody
   hears of it. `Scanner` accepts lines up to 64 KB, and a stream with longer
   ones needs `lines.Buffer`. It doesn't take a lone carriage return for the end
   of a line, which the format allows and nobody sends.

7. Ask who has the order before you ask whether it's free. In `Accept`, after
   the row has been locked:

   ```go
   if current.CourierID == courierID {
   	order = current
   	return nil
   }
   if current.Status != Ready {
   	return ErrTaken
   }
   ```

   ```go
   func TestAcceptTwice(t *testing.T) {
   	f := newFixture(t)
   	f.onDuty(t, 1, 2)
   	f.order(t, 100)
   	offers, err := f.SendOffers(t.Context(), 100, false)
   	if err != nil {
   		t.Fatal(err)
   	}
   	first, second := offers[0], offers[1]
   	for range 2 {
   		o, err := f.Accept(t.Context(), first.ID, first.CourierID)
   		if err != nil || o.CourierID != first.CourierID {
   			t.Errorf("accept: %+v, %v", o, err)
   		}
   	}
   	_, err = f.Accept(t.Context(), second.ID, second.CourierID)
   	if !errors.Is(err, ErrTaken) {
   		t.Errorf("the other courier got %v", err)
   	}
   }
   ```

   The query before it has already checked that the offer was made to this
   courier, so nobody can learn about somebody else's order this way. No key and
   no table of old requests is needed, because the order itself remembers who
   won.

8. The positions only ever grow, so everybody can read the same slice. A closed
   channel wakes any number of viewers at once, and closing never blocks:

   ```go
   type Ride struct {
   	mu    sync.Mutex
   	steps []Step
   	grown chan struct{} // closed when steps grows, and then replaced
   }

   func NewRide() *Ride { return &Ride{grown: make(chan struct{})} }

   // Add records a step and wakes all viewers. It never waits for one.
   func (r *Ride) Add(s Step) {
   	r.mu.Lock()
   	defer r.mu.Unlock()
   	r.steps = append(r.steps, s)
   	close(r.grown)
   	r.grown = make(chan struct{})
   }

   // After returns the steps after id, and a channel that closes when there are
   // more. The caller must not change the steps.
   func (r *Ride) After(id int64) ([]Step, <-chan struct{}) {
   	r.mu.Lock()
   	defer r.mu.Unlock()
   	i, found := slices.BinarySearchFunc(r.steps, id,
   		func(s Step, id int64) int { return cmp.Compare(s.ID, id) })
   	if found {
   		i++
   	}
   	return slices.Clip(r.steps[i:]), r.grown
   }
   ```

   A viewer calls `After`, sends what it got, and waits on the channel together
   with its context and its heartbeat. Both results are taken under one lock, so
   a step that arrives in between can't be missed. A slow phone comes back late
   and gets several steps at once. What is left for a real service is to start
   the loop with the first viewer and stop it after the last.

## Chapter 18: Databases

The questions are in [chapter 18](./databases.md#self-check).

### Self-check

1. With two, the loop asked `Next` until there were no more rows, and at that
   point `Next` closes the result. With three it returned first. Nobody closed
   the rows, so they kept their connection.
2. The request's context ends when the handler returns. `database/sql` then
   closes the rows, and the connection goes back. The worker's context ends with
   the program. pgx's pool doesn't do this: there, the rows keep the connection
   until somebody closes them, canceled or not.
3. Somebody holds connections for too long, or there are too few for the load.
   Look at `InUse` when it is quiet. If it doesn't fall back to nearly 0,
   there's a leak. If it does, look for slow queries and for transactions that
   wait for something other than the database. Only then is the pool too small.
4. Another request can start the shift between the check and the `INSERT`. The
   unique index is asked at the moment of writing, and it has to answer anyway.
   Checking first adds a query and removes no case.
5. It may not do anything that a rollback doesn't undo: send a message, charge a
   card, change a variable outside. After 40001 you know that nothing was
   committed. After a lost connection you don't know, and a second run may pay
   twice. Give each payment a key, and the second run can't do harm.
6. The column is in a `WHERE` or another place that the built-in analysis let
   pass, and nobody gave sqlc a database to ask. Or the production database
   hasn't had the migration that adds the column, or has already had the one
   that drops it.

### Exercises

1. Add one line after the error check, and give the loop in `main` an end:

   ```go
   defer rows.Close()
   ```

   It prints ten times `connections in use: 0 of 5`. The count is taken after
   `nearby` has returned, and by then the deferred `Close` has run.

2. Ask from the courier's side, with a `LEFT JOIN`. An unknown courier gives no
   row, and one without positions gives a row with a `NULL` in it:

   ```go
   var (
   	errUnknown    = errors.New("unknown courier")
   	errNoPosition = errors.New("no position yet")
   )

   func lastSeen(
   	ctx context.Context, db *pgxpool.Pool, courier int64,
   ) (time.Time, error) {
   	var at *time.Time
   	err := db.QueryRow(ctx, `
   		SELECT max(p.at)
   		FROM couriers c LEFT JOIN positions p ON p.courier_id = c.id
   		WHERE c.id = $1 GROUP BY c.id`, courier).Scan(&at)
   	switch {
   	case errors.Is(err, pgx.ErrNoRows):
   		return time.Time{}, fmt.Errorf("courier %d: %w", courier, errUnknown)
   	case err != nil:
   		return time.Time{}, fmt.Errorf("position of courier %d: %w", courier, err)
   	case at == nil:
   		return time.Time{}, fmt.Errorf("courier %d: %w", courier, errNoPosition)
   	}
   	return *at, nil
   }
   ```

   Without the `GROUP BY`, `max` always returns one row, and the unknown courier
   looks like one who hasn't moved.

3. The `INSERT` goes through `s.db`, so it runs on another connection and is
   committed by itself. If the `Commit` is refused, Daan's shift is still open
   and Femi's has begun. On a pool with one connection, the `INSERT` waits for
   the connection that this very function holds, until the context ends. We made
   this change in our store, and `TestTakeOver` failed after five seconds with
   `context deadline exceeded`. The first repair is `tx` instead of `s.db`.

   The third fault is silent. If the shift had ended, the `UPDATE` matches
   nothing, and Femi starts anyway. Check `RowsAffected`, and return
   `ErrNotFound` for 0:

   ```go
   result, err := tx.ExecContext(ctx, endShift, id, at)
   if err != nil {
   	return err
   }
   n, err := result.RowsAffected()
   if err != nil {
   	return err
   }
   if n == 0 {
   	return fmt.Errorf("open shift %d: %w", id, ErrNotFound)
   }
   if _, err := tx.ExecContext(ctx, startShift, courier, at); err != nil {
   	return err
   }
   return tx.Commit()
   ```

4. The table has a primary key, `orders_pkey`, and a unique tracking token,
   `orders_tracking_token_key`. If two orders draw the same token, the caller
   hears that the order exists, and the order is lost. With random tokens this
   is very unlikely, but a broken generator would do it at once.

   ```go
   func violates(err error, constraint string) bool {
   	pgErr, ok := errors.AsType[*pgconn.PgError](err)
   	return ok && pgErr.Code == uniqueViolation &&
   		pgErr.ConstraintName == constraint
   }
   ```

   Return `ErrExists` only for `orders_pkey`. For the token, make a new one and
   try again, or return an ordinary error.

5. Fetch the couriers, collect their ids, and fetch the last position of each
   with one query. The map leads from an id to its place in the slice:

   ```go
   func inTwo(
   	ctx context.Context, db *pgxpool.Pool, zone string,
   ) ([]Courier, error) {
   	rows, err := db.Query(ctx, `
   		SELECT c.id, c.name, c.zone
   		FROM shifts s JOIN couriers c ON c.id = s.courier_id
   		WHERE s.ended_at IS NULL AND c.zone = $1
   		ORDER BY c.id`, zone)
   	if err != nil {
   		return nil, fmt.Errorf("list couriers: %w", err)
   	}
   	couriers, err := pgx.CollectRows(rows, pgx.RowToStructByNameLax[Courier])
   	if err != nil {
   		return nil, fmt.Errorf("list couriers: %w", err)
   	}
   	ids := make([]int64, len(couriers))
   	index := make(map[int64]int, len(couriers))
   	for i, c := range couriers {
   		ids[i], index[c.ID] = c.ID, i
   	}
   	rows, err = db.Query(ctx, `
   		SELECT DISTINCT ON (courier_id) courier_id, lat, lng, at
   		FROM positions WHERE courier_id = ANY($1)
   		ORDER BY courier_id, id DESC`, ids)
   	if err != nil {
   		return nil, fmt.Errorf("list positions: %w", err)
   	}
   	var id int64
   	var seen Courier
   	columns := []any{&id, &seen.Lat, &seen.Lng, &seen.SeenAt}
   	_, err = pgx.ForEachRow(rows, columns, func() error {
   		c := &couriers[index[id]]
   		c.Lat, c.Lng, c.SeenAt = seen.Lat, seen.Lng, seen.SeenAt
   		return nil
   	})
   	if err != nil {
   		return nil, fmt.Errorf("list positions: %w", err)
   	}
   	return couriers, nil
   }
   ```

   A courier without a position doesn't come back from the second query, so
   their fields stay nil. That's what we want. `RowToStructByNameLax` allows
   fields without a column, which the first query needs. Set the `Counter` as
   `config.ConnConfig.Tracer`, call the function once, and compare `Count()`
   with 2.

6. The function runs again after a conflict, and `paid` still holds the names
   from the run that was rolled back. Start each run with an empty list:

   ```go
   err := InTx(ctx, db, func(tx pgx.Tx) error {
   	paid = paid[:0]
   	for _, courier := range couriers {
   		// as before
   	}
   	return nil
   })
   ```

   If `InTx` returns an error, `paid` means nothing, so don't use it then.

7. Store a hash of the script next to its name, and compare when the name is
   already there:

   ```go
   var errChanged = errors.New("migration changed after it was applied")

   func apply(ctx context.Context, tx pgx.Tx, files fs.FS, name string) error {
   	script, err := fs.ReadFile(files, name)
   	if err != nil {
   		return err
   	}
   	hash := sha256.Sum256(script)
   	sum := hex.EncodeToString(hash[:])
   	tag, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name, sum)
   		VALUES ($1, $2) ON CONFLICT DO NOTHING`, name, sum)
   	if err != nil {
   		return err
   	}
   	if tag.RowsAffected() == 0 {
   		var applied string
   		err := tx.QueryRow(ctx,
   			"SELECT sum FROM schema_migrations WHERE name = $1", name).Scan(&applied)
   		if err != nil {
   			return err
   		}
   		if applied != sum {
   			return errChanged
   		}
   		return nil
   	}
   	_, err = tx.Exec(ctx, string(script))
   	return err
   }
   ```

   The test migrates twice with the same `fstest.MapFS`, changes the file, and
   expects `errChanged`. A database that has run migrations already needs the
   new column added and filled first. Git may also change line endings on
   somebody's Windows machine, and then every sum is different. Pin them in
   `.gitattributes`.

## Chapter 19: Command-line tools and configuration

The questions are in [chapter 19](./command-line-and-config.md#self-check).

### Self-check

1. `flag` could have noticed that a word starting with dashes was left over, and
   it doesn't, because its rule is to stop at the first argument and keep the
   rest as it is. The program could have asked for `flags.NArg()`. It read
   argument 0 and never looked for a second one.
2. A command can fail in two ways that a script should tell apart. Either the
   line made no sense (2), or it made sense and the work failed (1). `run` is
   where that's known. `dispatchd` has one caller, a process manager, and any
   failure means the same to it.
3. The exit code of `jq`. It got empty input, printed nothing, and was happy.
   Without `set -o pipefail` the shell reports only the last command of a pipe.
4. A process that the command had started and that outlived it. It still holds
   the other end of the pipe, and `Output` reads until the pipe is closed.
   `WaitDelay` sets the limit.
5. When the later problems follow from the first. If a settings file can't be
   opened, forty lines saying that each setting is missing hide the one line
   that helps.
6. Through JSON, either `json.Marshal` or the JSON handler of `slog`, because
   neither calls `String`. Through `%#v`. Through an unexported field, where
   `fmt` may not call any method. Through an error from `url.Parse`, which
   repeats its input before there is a secret type at all.

### Exercises

1. The code is `Example_predict` in `lessons/cli/solutions_test.go`.

   | Line                          | `--dry-run` | `--courier` | Arguments         |
   | ----------------------------- | ----------- | ----------- | ----------------- |
   | `--dry-run --courier=212`     | true        | 212         | none              |
   | `--dry-run=0 --courier 1_000` | false       | 1000        | none              |
   | `-- --dry-run`                | false       | 0           | `--dry-run`       |
   | `--dry-run - --courier 212`   | true        | 0           | `- --courier 212` |

   Integers follow the rules of Go source code, underscores included. `--` ends
   the flags on purpose. A single `-` is an argument, so parsing stops there.

2. Put this in front of the check for two words:

   ```go
   help := []string{"help", "-h", "-help", "--help"}
   if len(args) == 1 && slices.Contains(help, args[0]) {
   	fmt.Fprint(stdout, usage)
   	return exitOK
   }
   ```

   Whoever asks for help gets a result, on stdout, and nothing went wrong.
   Whoever types `dispatchctl` alone may be a script that lost its arguments,
   for example because a variable was empty. That has to stay a 2.

   `dispatchctl payouts run --help` still goes to stderr, because `flag` prints
   it there. Collect what `flag` says, and decide after parsing:

   ```go
   var messages strings.Builder
   flags.SetOutput(&messages)
   // ...
   if err := flags.Parse(args[2:]); err != nil {
   	if errors.Is(err, flag.ErrHelp) {
   		fmt.Fprint(stdout, &messages)
   		return exitOK
   	}
   	fmt.Fprint(stderr, &messages)
   	return exitUsage
   }
   ```

3. When `dispatchctl` fails, it writes its message to stderr and nothing to
   stdout. `jq` succeeds on empty input, `total.txt` is empty, and `mail` sends
   it. The exit code of the job is the one of `mail`.

   ```sh
   #!/bin/bash
   set -euo pipefail
   dispatchctl payouts show --week "$1" --json |
     jq '.payouts | length' > total.txt
   mail -s "Couriers paid" nadia@example.com < total.txt
   ```

   `pipefail` makes the pipe fail, and `-e` stops the script before the mail.
   With `-u`, a forgotten `$1` is an error too. If nobody has been paid yet, the
   script mails a 0, and that is a true answer.

4. `strconv.ParseInt` with base 10 reads `0212` as 212 and refuses `0x1F` and
   `1_000`. The flags of the standard library pass base 0, which means "look at
   the prefix".

   ```go
   type decimalID int64

   func (id *decimalID) String() string {
   	return strconv.FormatInt(int64(*id), 10)
   }

   func (id *decimalID) Set(s string) error {
   	n, err := strconv.ParseInt(s, 10, 64)
   	if err != nil || n <= 0 {
   		return errors.New("want a number such as 212")
   	}
   	*id = decimalID(n)
   	return nil
   }
   ```

   Register it with ``flags.Var(&courier, "courier", "courier `ID`")``. The
   refusal of zero moves the message from the server to the place where it was
   typed.

   The `dispatchctl` in `dispatch` does the same with `flags.Func`, which needs
   no type.

5. A name with a space becomes two files. `&`, `;`, `|`, `>`, `$`, quotes, `*`,
   and line breaks mean something to the shell, and a name that starts with a
   dash is an option to `gzip`. Open both files yourself. Then `gzip` never sees
   a name, and nothing has to be quoted.

   ```go
   func Pack(ctx context.Context, name string) (err error) {
   	in, err := os.Open(name)
   	if err != nil {
   		return err
   	}
   	defer in.Close()
   	out, err := os.Create(name + ".gz")
   	if err != nil {
   		return err
   	}
   	defer func() {
   		err = errors.Join(err, out.Close())
   		if err != nil {
   			os.Remove(out.Name()) // half a file is worse than none
   		}
   	}()

   	cmd := exec.CommandContext(ctx, "gzip", "-c")
   	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, out, os.Stderr
   	if err := cmd.Run(); err != nil {
   		return fmt.Errorf("gzip %q: %w", name, err)
   	}
   	return nil
   }
   ```

   The test uses a file called `Harbour & Docks; week 2.csv`. In real life, use
   `compress/gzip` ([chapter 15](./files-and-streams.md)) and start no program
   at all.

6. The default for `DATABASE_URL` points at a real database. Whoever forgets the
   variable on a laptop writes into it, and finds out later or never. The
   `log.Fatalf` prints the error of `url.Parse`, which contains the password,
   and everybody who reads the log meets that one. It also ends the process from
   inside a function, so no test can call `load` with a bad value, and a second
   mistake shows only after the first is repaired. The `_` on `Atoi` turns
   `many` into 0 couriers, and so does a variable that nobody set. Nobody gets
   an offer, and the dispatcher meets that in the evening rush. `Load` in the
   chapter is the repair.

7. The function needs the whole environment, so pass it `os.Environ()`:

   ```go
   func strays(environ []string, known map[string]bool) error {
   	var errs []error
   	for _, entry := range environ {
   		name, _, _ := strings.Cut(entry, "=")
   		if !strings.HasPrefix(name, "DISPATCH_") || known[name] {
   			continue
   		}
   		names := slices.Sorted(maps.Keys(known))
   		near := slices.MinFunc(names, func(a, b string) int {
   			return cmp.Compare(shared(b, name), shared(a, name))
   		})
   		errs = append(errs,
   			fmt.Errorf("%s is not a setting, the closest is %s", name, near))
   	}
   	return errors.Join(errs...)
   }
   ```

   `shared` counts the letters that two names have in common at both ends, which
   is enough for a typo in the middle. For the list, let the `reader` write down
   every name that it's asked for. After `Load` has built the `Config`, that
   list is complete, and a new setting is on it from its first day. Mind that
   all programs on a machine may share the prefix. `DISPATCH_URL` belongs to
   `dispatchctl`, and `dispatchd` should know the name and ignore it.

8. The question of whether stdin is a terminal is answered outside, by `main`,
   so the function takes a `bool`:

   ```go
   func confirm(
   	in io.Reader, out io.Writer, terminal, yes bool, question string,
   ) error {
   	if yes {
   		return nil
   	}
   	if !terminal {
   		return errors.New("nobody here to ask, so add --yes")
   	}
   	fmt.Fprintf(out, "%s Type yes to go on: ", question)
   	line, err := bufio.NewReader(in).ReadString('\n')
   	if err != nil && err != io.EOF {
   		return err
   	}
   	if strings.TrimSpace(line) != "yes" {
   		return errors.New("stopped, nothing was changed")
   	}
   	return nil
   }
   ```

   A script gets an error that names the flag, even if it pipes `yes` in,
   because a pipe isn't a person. Ctrl-D ends the input without a line, and
   Enter gives an empty one. Both mean no, as everything does that isn't `yes`.
   Write the question to stderr, or it ends up in the file that somebody
   redirects to. Whether the answer "no" should exit with 1 is up to you. We say
   yes, since the work wasn't done.

## Chapter 20: Logs, metrics and traces

The questions are in [chapter 20](./logs-metrics-traces.md#self-check).

### Self-check

1. The log line can say which request it was and what else was true of it. The
   histogram can say how many requests were like it, today and last Friday,
   without reading any lines. The span can say which step inside the request
   took the time, because it has children.
2. Load slows everybody down, some more and some less, so the buckets in between
   fill up. A lock is there or it isn't. The one request that met it waited for
   as long as the holder took, and the others noticed nothing.
3. `requestID` handed a copy of the request to the inner handlers. The mux wrote
   the route into the copy. `logRequests` sits inside and holds the copy, while
   `otelhttp` sits outside and holds the original.
4. Every request would be a new series. The SDK keeps the first 1,999 and puts
   the rest into one series marked `otel.metric.overflow`, so the memory is
   bounded. The dashboard shows the first 1,999 requests one by one and a heap
   called overflow, which contains the slow one.
5. The ping fails, so every copy reports that it is dead, and all of them are
   restarted. Requests that didn't need the database fail too. Then all copies
   start at once and open their connections together. With the ping in
   `/readyz`, the copies would have stayed up and waited.
6. The place the line goes to. Formatting takes 481 ns in one and 195 in the
   other, and writing to a file adds 1.3 to 1.4 µs to both. A server that writes
   its lines somewhere is the second benchmark.

### Exercises

1. `ReplaceAttr` sees every attribute, so check the kind before you touch
   anything. The code for these exercises is in
   `lessons/telemetry/solutions_test.go`, unless we say otherwise.

   ```go
   // milliseconds writes every duration as a number of milliseconds.
   func milliseconds(_ []string, a slog.Attr) slog.Attr {
   	if a.Value.Kind() != slog.KindDuration {
   		return a
   	}
   	ms := float64(a.Value.Duration()) / float64(time.Millisecond)
   	return slog.Float64(a.Key+"_ms", ms)
   }
   ```

2. The payment method, the status code, and the version are fine: few values,
   all known beforehand. The version adds a set of series with each release, so
   watch it if you release ten times a day. The courier's ID and the restaurant
   go into the log and the span, since both lists grow with the business. The
   text of an error goes into the log. If you want to count errors by kind, give
   each kind a short name and use that.
3. Embedding `slog.Handler` gives `withID` the inner handler's `WithAttrs`,
   which returns the inner handler, without the wrapper. So the first
   `logger.With(…)` loses the ID, and the test never calls `With`. This one
   does:

   ```go
   var out bytes.Buffer
   ctx := ContextWithRequestID(t.Context(), "7KQ2")
   logger := slog.New(withID{slog.NewJSONHandler(&out, nil)})
   logger.With("program", "x").InfoContext(ctx, "hello")
   if !strings.Contains(out.String(), "7KQ2") {
   	t.Error("no request ID after With")
   }
   ```

   The repair is the two methods from the chapter. `WithGroup` has the same
   problem and needs the same cure:

   ```go
   func (h withID) WithAttrs(attrs []slog.Attr) slog.Handler {
   	return withID{h.Handler.WithAttrs(attrs)}
   }

   func (h withID) WithGroup(name string) slog.Handler {
   	return withID{h.Handler.WithGroup(name)}
   }
   ```

4. `slogtest.Run` wants a function that makes a handler, and one that returns
   what the handler wrote as a map:

   ```go
   func TestWithRequestIDIsAHandler(t *testing.T) {
   	var out bytes.Buffer
   	slogtest.Run(t, func(*testing.T) slog.Handler {
   		out.Reset()
   		return WithRequestID(slog.NewJSONHandler(&out, nil))
   	}, func(t *testing.T) map[string]any {
   		var line map[string]any
   		if err := json.Unmarshal(out.Bytes(), &line); err != nil {
   			t.Fatal(err)
   		}
   		return line
   	})
   }
   ```

   It passes, and it would pass for the broken handler of exercise 3 as well,
   because the checks don't know about request IDs. It tests the rules of
   `slog`. Your own rule needs your own test.

5. The arguments of a call are evaluated before the call. `fmt.Sprint` builds
   its string, and then `Debug` finds out that nobody wants it. Give the type a
   `LogValue`, which runs only for a line that is written:

   ```go
   type candidates []int

   // LogValue implements [slog.LogValuer]. It runs only for a line that is
   // written.
   func (c candidates) LogValue() slog.Value {
   	return slog.StringValue(strings.Trim(fmt.Sprint([]int(c)), "[]"))
   }
   ```

   Then pass the value itself:
   `logger.Debug("candidates", "couriers", couriers)`. For a single place,
   `if logger.Enabled(ctx, slog.LevelDebug)` around the line does the job
   without a type.

6. They are the wait for a connection. The pool was new, so it had to open one.
   On a busy day the same gap means that all connections are in use, which is
   worth a span. pgxpool asks its tracer whether it is an `AcquireTracer` as
   well:

   ```go
   // acquires adds spans for the time spent waiting for a connection.
   type acquires struct{ Queries }

   func (a acquires) TraceAcquireStart(
   	ctx context.Context, _ *pgxpool.Pool, _ pgxpool.TraceAcquireStartData,
   ) context.Context {
   	ctx, _ = a.Tracer.Start(ctx, "acquire connection")
   	return ctx
   }

   func (acquires) TraceAcquireEnd(
   	ctx context.Context, _ *pgxpool.Pool, data pgxpool.TraceAcquireEndData,
   ) {
   	span := trace.SpanFromContext(ctx)
   	if data.Err != nil {
   		span.SetStatus(codes.Error, errorKind(data.Err))
   	}
   	span.End()
   }
   ```

   It is tested in `libs/telemetry/spans`, against a port where nobody listens.

7. The lock protects the time of the next save and is released before the slow
   part. The first caller moves the time forward, so the others, who arrive
   while it is still writing, go away:

   ```go
   // Keeper saves recordings, at most one in every pause.
   type Keeper struct {
   	pause time.Duration
   	save  func() error

   	mu   sync.Mutex
   	next time.Time
   }

   // Save saves a recording unless one was saved a moment ago.
   func (k *Keeper) Save() error {
   	now := time.Now()
   	k.mu.Lock()
   	tooSoon := now.Before(k.next)
   	if !tooSoon {
   		k.next = now.Add(k.pause)
   	}
   	k.mu.Unlock()
   	if tooSoon {
   		return nil
   	}
   	return k.save()
   }
   ```

   The test runs in a `synctest` bubble, where a minute passes at once. It sends
   50 requests, waits 59 seconds, sends 50 more, and expects one recording. A
   second later it expects another. A failed save also uses up its minute, which
   is what you want when the disk is full.

8. There is no such alert, so write down which mistake you prefer. For a sudden
   failure: more than half of the accepts take over a second, for 2 minutes. It
   fires quickly, and it misses anything that hits fewer than half. For a slow
   decline: more than 5 percent take over a second, for an hour. It can be a
   ticket, because it's an hour late anyway, and it misses whatever stays below
   one courier in twenty. Both are blind when there are only three accepts in
   the window, as on a Tuesday morning, so ask for a minimum number too. And
   neither would have fired for Aya. Three slow requests on one evening aren't
   an emergency. They are what the exemplars are for.

## Chapter 21: Testing

The questions are in [chapter 21](./testing.md#self-check).

### Self-check

1. No. A test for that `return` would have told a mock to fail, and checked that
   `Check` passes the failure on. It would have passed, because `Check` does
   that. The mistake is in what counts as a failure, and only the real log, or a
   suite that the real log passes, could say so.
2. A parallel subtest pauses until the function around it has returned, and a
   `defer` runs at exactly that moment. `t.Cleanup` runs when the test and all
   its subtests are complete.
3. Against changes on either side. Tomorrow somebody rewrites the query, or
   makes the fake cleverer. The suite then says which of the two left the
   contract. It also checks Postgres, which the fake never did.
4. We asked for these tests with a tag, so a missing address is a mistake in the
   setup. If they skipped, CI would be green without having tested anything.
   `t.Skip` is right when the reason lies in the machine and is no mistake, for
   example a test for Linux that runs on a Mac.
5. The same command with `-count=1`. Her result probably comes from the cache,
   and the line ends in `(cached)`. If it still passes, ask for `-race` and
   `-shuffle=on`, which CI uses.
6. Read what the function promises. If the test asks for more, such as an order
   nobody guaranteed or an answer within 50 ms, repair the test. If the code
   broke its promise once in a hundred runs, it is a real bug and customers meet
   it too. A report from the race detector points at the code, unless both
   goroutines belong to the test.

### Exercises

1. It writes `-3 min`. Food can't be ready in the future, so the clocks differ,
   and Tomasz can do nothing about that. We show zero:

   ```go
   minutes := max(0, int(d/time.Minute))
   ```

   ```go
   {"just now", 0, "0 min"},
   {"clocks that differ", -3 * time.Minute, "0 min"},
   ```

   The alarm never gets that far, because it waits for ten minutes first. The
   evening list might.

2. The errors of `Check` are dropped, and the test never says that there should
   be a first page. An alarm that fails every time, or does nothing at all,
   passes. Say what you want to see, all of it:

   ```go
   for range 2 {
   	if err := w.Check(t.Context()); err != nil {
   		t.Fatal(err)
   	}
   }
   want := []string{"Order 1032018, Quiet Table: ready for 20 min"}
   if diff := cmp.Diff(want, phone.texts); diff != "" {
   	t.Errorf("texts (-want +got):\n%s", diff)
   }
   ```

   Run both against the alarm from Friday. The old test passes and this one
   fails.

3. Nobody waits for the goroutines, so the test usually ends before they have
   done anything. `t.Fatal` is called from a goroutine that isn't the test's,
   which `go vet` reports. And both goroutines write to the map and the slice
   without a lock. Use `wg.Go`, `t.Error`, and a fake with a mutex:

   ```go
   // locked makes a Log and a Pager safe to share.
   type locked struct {
   	mu    sync.Mutex
   	log   fakeLog
   	phone fakePhone
   }

   func (l *locked) Page(ctx context.Context, text string) error {
   	l.mu.Lock()
   	defer l.mu.Unlock()
   	return l.phone.Page(ctx, text)
   }

   // Last and Record do the same with l.log.
   ```

   ```go
   shared := &locked{log: fakeLog{}}
   var wg sync.WaitGroup
   for range 2 {
   	wg.Go(func() {
   		w := late.Watch{
   			Queue: fakeQueue{soup}, Log: shared, Pager: shared,
   			Now: func() time.Time { return soup.ReadyAt.Add(time.Hour) },
   		}
   		if err := w.Check(t.Context()); err != nil {
   			t.Error(err)
   		}
   	})
   }
   wg.Wait()
   if n := len(shared.phone.texts); n != 1 {
   	t.Errorf("%d texts, want 1", n)
   }
   ```

   With `-race` and 5,000 runs, this failed 2,745 times with "2 texts, want 1".
   The code is wrong, or at least it promises nothing about two copies. Both ask
   for the last page, both hear "never", and both send. A lock in the fake can't
   repair that, because asking and recording are two calls. Run one alarm, or
   give `Log` a single method that claims the page and says who was first.

4. The fake embeds the interface and overrides one method:

   ```go
   var errLost = errors.New("connection lost")

   // oneBad is a Log that can't read one order.
   type oneBad struct {
   	late.Log
   	orderID int64
   }

   func (b oneBad) Last(ctx context.Context, orderID int64) (time.Time, error) {
   	if orderID == b.orderID {
   		return time.Time{}, errLost
   	}
   	return b.Log.Last(ctx, orderID)
   }

   func TestOneBadOrderDoesNotHideTheNext(t *testing.T) {
   	noodles := late.Order{
   		ID: 1032031, Restaurant: "Noodle Barge", ReadyAt: soup.ReadyAt,
   	}
   	phone := &fakePhone{}
   	w := late.Watch{
   		Queue: fakeQueue{soup, noodles},
   		Log: oneBad{fakeLog{}, soup.ID}, Pager: phone,
   		Now: func() time.Time { return soup.ReadyAt.Add(10 * time.Minute) },
   	}
   	if err := w.Check(t.Context()); !errors.Is(err, errLost) {
   		t.Errorf("Check = %v, want %v", err, errLost)
   	}
   	if len(phone.texts) != 1 {
   		t.Errorf("texts: %q, want one about the noodles", phone.texts)
   	}
   }
   ```

   In `Check`, move the body of the loop into a method for one order, whose
   `continue` becomes `return nil`. Then collect the errors:

   ```go
   var errs []error
   for _, o := range orders {
   	if err := w.checkOrder(ctx, o, now); err != nil {
   		errs = append(errs, fmt.Errorf("order %d: %w", o.ID, err))
   	}
   }
   return errors.Join(errs...)
   ```

   This loop alone wouldn't have saved that Friday. No new order had an entry in
   the log, so each one would have failed on its own. It helps when a single
   entry can't be read.

5. The log in memory fails, because `Record` overwrites whatever is there:

   ```go
   t.Run("an older page changes nothing", func(t *testing.T) {
   	log := newLog(t)
   	record(t, log, 1, friday)
   	record(t, log, 1, friday.Add(-15*time.Minute))
   	wantLast(t, log, 1, friday)
   })
   ```

   Postgres passes, since its query asks for the latest time. That is also what
   the comment in the interface says, so change the fake:

   ```go
   if at.After(m[orderID]) {
   	m[orderID] = at
   }
   ```

   A missing key gives the zero time, and every real page comes after that.

6. Call `Digest` with `nil` and compare with `golden(t, "quiet", out.Bytes())`.
   The first run says that the file doesn't exist. After
   `go test -run Quiet ./testing/late -update` it holds this:

   ```text
   Late orders, Monday 30 November 2026

   ORDER  RESTAURANT  READY  WAITED
   ```

   A table with a head and no body looks broken. We'd write "Nobody waited
   tonight." and still send it, because a mail that doesn't come could also mean
   that the program has stopped.

7. In `dispatch-flat/`, with `cov` from the chapter:

   ```sh
   mkdir unit
   go test -cover ./cmd/dispatchctl -args -test.gocoverdir="$PWD/unit"
   go tool covdata percent -i=cov,unit
   ```

   For `dispatchctl` we got 51.0 percent from the running program, 72.0 from the
   tests, and 75.5 together. The running program adds `main`, which no test
   calls. The path has to be complete because the test runs in the directory of
   its package.

8. If the recording fails, Tomasz gets the page, and a minute later he gets it
   again, until the log works. If the two were swapped, a broken phone would
   cost him the page, since the log would claim that it was sent. Too many pages
   about cold soup are better than none, so the order in the code is right. The
   test for a failed page in `late_test.go` already breaks when you swap them.
   This one covers the other half:

   ```go
   // forgetful is a Log that can't write.
   type forgetful struct{ late.Log }

   func (forgetful) Record(context.Context, int64, time.Time) error {
   	return errors.New("disk full")
   }

   func TestWithoutALogWePageTooOften(t *testing.T) {
   	phone := &fakePhone{}
   	w := late.Watch{
   		Queue: fakeQueue{soup}, Log: forgetful{fakeLog{}}, Pager: phone,
   		Now: func() time.Time { return soup.ReadyAt.Add(10 * time.Minute) },
   	}
   	for range 2 {
   		if err := w.Check(t.Context()); err == nil {
   			t.Error("Check hid that nothing was recorded")
   		}
   	}
   	if len(phone.texts) != 2 {
   		t.Errorf("%d texts, want 2 even if the log is down", len(phone.texts))
   	}
   }
   ```

## Chapter 22: Fuzzing, benchmarks and concurrent tests

The questions are in [chapter 22](./fuzzing-benchmarks-synctest.md#self-check).

### Self-check

1. It isn't durably blocked. The next packet comes from outside the bubble, and
   nobody inside can say that it won't come in the next microsecond. So the
   clock can't jump. Nothing happens until the socket gives up, or the test
   does.
2. It makes one offer. The bug needs a second round for the same order, while
   the timer of the first is still running. A better clock makes such a test
   cheap, and somebody still has to think of it.
3. The first condition lists what is forbidden, and `NaN` is neither below -90
   nor above 90. The second says what must be true, and nothing is true of
   `NaN`. When you write down what must hold, a value that you never thought of
   ends up on the safe side.
4. You know that the inputs it tried didn't fail. Look at which ones those were.
   How many were interesting, did the count still grow in the last hour, and how
   far are your seeds from the edges? A look at the coverage helps as well. If
   the parser refuses everything in its first line, the fuzzer has had a very
   quiet night.
5. It sorts in place, and after the first round the numbers are sorted. You're
   measuring how fast `sort.Ints` notices that there is nothing to do, and that
   takes one look at each element.
6. A `p` that small only says that the two sets of runs differ. The difference
   may come from the machine, as it probably did when we compared a program with
   itself. Were the runs taken in turns? And if it is real, it's 0.8 percent,
   and you gave something else in return for it, perhaps code that people can
   read.

### Exercises

The code is in [`lessons/fuzzing`](./code/lessons/fuzzing/doc.go), most of it in
[`solutions_test.go`](./code/lessons/fuzzing/solutions_test.go).

1. The clock starts at midnight and jumps twice, first to the goroutine and then
   to the end of the hour:

   ```text
   test 00:00:00
   goroutine 00:01:30
   test 01:00:00
   ```

   With a minute, the test function returns while the goroutine has 30 seconds
   left to sleep. Time stops when the test function returns, so it never wakes
   up, and the test fails with "main bubble goroutine has exited but blocked
   goroutines remain".

2. The result is a prefix of the string. It has at most `n` characters, and none
   at all when `n` is negative. If the string was valid UTF-8, so is the result.

   ```go
   got := shorten(s, n)
   if !strings.HasPrefix(s, got) {
   	t.Errorf("shorten(%q, %d) = %q, not a prefix", s, n, got)
   }
   if count := utf8.RuneCountInString(got); count > max(n, 0) {
   	t.Errorf("shorten(%q, %d) = %q, %d characters", s, n, got, count)
   }
   if utf8.ValidString(s) && !utf8.ValidString(got) {
   	t.Errorf("shorten(%q, %d) = %q, a broken letter", s, n, got)
   }
   ```

   The first two hold for broken strings as well, since both `range` and
   `RuneCountInString` count a broken byte as one character. For the third you
   have to ask first. A string that was broken before may stay broken, and
   repairing it isn't the job of `Shorten`.

3. The builder is made once, before the loop, so it grows for as long as the
   benchmark runs. Now and then it needs a larger buffer. That is a handful of
   allocations among a million rounds, and the average is rounded down to 0. The
   bytes are large enough to survive the division. Declare the builder inside
   the loop:

   ```text
   BenchmarkJoin/grows-4     1000000    1491 ns/op    5736 B/op    0 allocs/op
   BenchmarkJoin/fresh-4      865581    1203 ns/op    3320 B/op    9 allocs/op
   ```

   Only the second one is the price of joining these names.

4. A ticker does the waiting, and the first page comes before it. The function
   returns when somebody answers or the context ends, so its goroutine doesn't
   stay behind. It is in [`nag.go`](./code/lessons/fuzzing/nag.go).

   ```go
   func Nag(
   	ctx context.Context, pause time.Duration, answered <-chan struct{},
   	page func(),
   ) {
   	ticker := time.NewTicker(pause)
   	defer ticker.Stop()
   	for {
   		page()
   		select {
   		case <-ctx.Done():
   			return
   		case <-answered:
   			return
   		case <-ticker.C:
   		}
   	}
   }
   ```

   The test notes the time of every page, answers after seven minutes, and then
   waits an hour to see that nothing else comes:

   ```go
   go Nag(t.Context(), 3*time.Minute, answered, func() {
   	pages = append(pages, time.Since(start))
   })
   synctest.Sleep(7 * time.Minute)
   close(answered)
   synctest.Sleep(time.Hour)
   if got, want := fmt.Sprint(pages), "[0s 3m0s 6m0s]"; got != want {
   	t.Errorf("paged at %s, want %s", got, want)
   }
   ```

   The slice needs no lock, even for the race detector. `synctest.Sleep` ends
   with `Wait`, and that counts as synchronization.

5. Two goroutines are in `sync.Mutex.Lock`, without `(durable)`. They wait for
   the third, which sleeps in `Load` and holds the lock while it does. The sleep
   could end only if the clock moved, and the clock doesn't move because of the
   two.

   A channel with room for one value works as a lock too, and waiting for it is
   durable:

   ```go
   r.turn <- struct{}{} // made with make(chan struct{}, 1)
   defer func() { <-r.turn }()
   ```

   [`roster.go`](./code/lessons/fuzzing/roster.go) has the rest. The change is
   good for more than the test. A `select` can wait for the channel and for a
   context at once, so a caller can give up, and nobody can give up on a mutex.

6. The property takes a few lines, in
   [`week_test.go`](./code/lessons/fuzzing/first/week_test.go):

   ```go
   var week cli.Week
   if week.UnmarshalText([]byte(text)) != nil {
   	return
   }
   if out, err := week.MarshalText(); string(out) != text || err != nil {
   	t.Errorf("%q came back as %q, %v", text, out, err)
   }
   ```

   ```text
   --- FAIL: FuzzWeek (0.24s)
       --- FAIL: FuzzWeek (0.00s)
           week_test.go:20: "0001-01-01" came back as "", <nil>
   ```

   The first of January of the year 1 was a Monday, and it is also the zero
   value of `time.Time`. `MarshalText` takes the zero value to mean that there
   is no week, and writes nothing. No payout ever ran in that week, so the
   repair is small. `UnmarshalText` can refuse a year before 2026.

   You may wonder how it got there in a quarter of a second, when `NaN` was too
   hard. This time it probably had help from the part that makes interesting
   inputs simpler. For every character it tries a `0` first and then a `1`, and
   it keeps what still works. The simplest Monday that you can write like that
   is this one. It's still luck. If ten seconds find nothing, start it again.

7. [`BenchmarkCrossover`](./code/lessons/fuzzing/solutions_test.go) has names
   such as `n=30/impl=scan`, so benchstat can put the two next to each other. We
   took ten rounds of all eight, in turns:

   ```text
                     │     sort     │                 scan                 │
                     │    sec/op    │    sec/op     vs base                │
   Crossover/n=3-4     30.925µ ± 1%   5.731µ ±  5%  -81.47% (p=0.000 n=10)
   Crossover/n=30-4     30.85µ ± 2%   11.19µ ±  1%  -63.74% (p=0.000 n=10)
   Crossover/n=100-4    30.69µ ± 1%   21.62µ ± 37%  -29.55% (p=0.000 n=10)
   Crossover/n=300-4    30.63µ ± 1%   53.69µ ±  3%  +75.28% (p=0.000 n=10)
   ```

   The sort always sorts everything, so its time doesn't change. The scan has to
   make room in a longer and longer list. They meet somewhere between 100 and
   300, and to know it better you'd add a few values in between. Every round
   gets the same 600 couriers here, which probably flatters the sort, as it did
   in the chapter. With new ones each time, expect the scan to win for longer.

8. Try one cent by the ratios 600 and 1,900. Both shares are less than a cent,
   so they are rounded down to 0. `money.Allocate` gives what is left to the
   first ratio above zero, and that is the one who rode less. Put the property
   into `FuzzAllocate`, in a copy of
   [`money/fuzz_test.go`](./code/money/fuzz_test.go), after the parts are added
   up:

   ```go
   ratios := []int64{x, y, z}
   for i := range parts {
   	for j := range parts {
   		if ratios[i] > ratios[j] && whole.Sign() > 0 &&
   			parts[i].Minor() < parts[j].Minor() {
   			t.Fatalf("%v by %v: %v", whole, ratios, parts)
   		}
   	}
   }
   ```

   ```text
   --- FAIL: FuzzAllocate (0.13s)
       --- FAIL: FuzzAllocate (0.00s)
           fuzz_test.go:32: 0.01 EUR by [17 5 75]: [0.01 EUR 0.00 EUR 0.00 EUR]
   ```

   To keep it, hand the spare cents to those who lost most by the rounding, the
   _largest remainders_. [`allocate.go`](./code/lessons/fuzzing/allocate.go)
   does it with whole numbers and `math/bits`, so nothing overflows. Two shares
   with the same whole part are ordered by their remainders, and so the higher
   ratio comes first. The fuzzer tried 1,484,420 inputs in ten seconds and
   didn't object. Its test is `FuzzFairness`, in
   [`solutions_test.go`](./code/lessons/fuzzing/solutions_test.go).

   We left `money` as it is. [Chapter 13](./publishing-a-library.md) documents
   where the spare cents go, and a library that changes that changes somebody's
   payslip.

## Chapter 23: Patterns, idioms and anti-patterns

The questions are in [chapter 23](./patterns-and-antipatterns.md#self-check).

### Self-check

1. Yes, if the types are defined with `type Sandbox bool` and the call passes a
   value of the old type. Then `KeepAlive(true)` doesn't fit a parameter of type
   `Sandbox`. A bare `true` is a constant without a type, so it fits both, and
   the change goes through again. A type protects the callers who write its
   name.
2. Three tries are fine for nearly everybody, and nobody means zero. There is no
   address that is fine for nearly everybody. The live one makes a forgotten
   setting pay people, and the sandbox makes it pay nobody without telling.
3. On Monday afternoon payday sends the payment again with the same key, the
   bank recognizes it, and `MarkSent` gets its second chance. A week later the
   key is unknown at the bank, and Wim is paid twice. So look at the unsent rows
   on the same day, and compare with the statement before you send old ones.
4. It spreads them over a tenth of a second in the first round, where they were
   spread over a whole one. The crowd is still nearly as dense, most of it is
   refused, and it comes back as a crowd. Randomness helps in proportion to the
   time over which you spread it.
5. It goes on pausing and asking, and each time it hears that the breaker is
   open. The remaining tries can't reach the service. The loop should treat
   `ErrOpen` as an error that a second try doesn't cure.
6. The queue then holds only people who are still waiting, but it's still about
   two seconds long, so whoever gets to the front leaves before the page is
   done. Without refusing anybody you have to make a page cheaper, get more
   servers, or serve the newest request first. The last one lets the old ones
   time out, which is a refusal with worse manners.

### Exercises

The code is in `lessons/idioms/solutions/`.

1. The two booleans hide two different things that happen. `notify` has one
   value and disappears. `force` splits the function, and the dispatcher's
   version can ask for something the app's version has no use for:

   ```go
   // Accept lets a courier take an order.
   func Accept(orderID, courierID int64) string {
   	return fmt.Sprintf("courier %d takes order %d", courierID, orderID)
   }

   // Assign gives an order to a courier who wasn't asked. A dispatcher says why.
   func Assign(orderID, courierID int64, reason string) string {
   	return fmt.Sprintf("courier %d gets order %d: %s", courierID, orderID, reason)
   }
   ```

   Both can share an unexported function. If the two IDs worry you as well, and
   they should, give them types.

2. A pointer can say "not set":

   ```go
   // Rules is a configuration in which 0 means something.
   type Rules struct {
   	FreeWait *time.Duration // 10m if nil
   }

   func (r Rules) freeWait() time.Duration {
   	return *cmp.Or(r.FreeWait, new(10*time.Minute))
   }
   ```

   The caller writes `Rules{FreeWait: new(time.Duration(0))}`. `new` with a
   value needs Go 1.26. `cmp.Or` compares pointers here, so a pointer to zero
   counts as set. A field `NoFreeWait bool` would do as well.

3. It leaks when nobody receives, for example because the caller returned early
   after another error. The send on the unbuffered channel then waits forever. A
   buffer of one lets the goroutine finish, and the error is lost without a
   trace. Here nobody has to remember anything:

   ```go
   func payAll(
   	ctx context.Context, ps []payment, pay func(context.Context, payment) error,
   ) error {
   	errs := make([]error, len(ps))
   	slots := make(chan struct{}, 4)
   	var wg sync.WaitGroup
   	for i, p := range ps {
   		slots <- struct{}{}
   		wg.Go(func() {
   			defer func() { <-slots }()
   			errs[i] = pay(ctx, p)
   		})
   	}
   	wg.Wait()
   	return errors.Join(errs...)
   }
   ```

   `errgroup` with `SetLimit(4)` is shorter, and returns only the first error.
   For payments you want all of them.

4. The transport writes into a request that belongs to the caller. Two calls
   with the same request share its header map. Work on a clone:

   ```go
   func (t tagged) RoundTrip(r *http.Request) (*http.Response, error) {
   	r = r.Clone(r.Context())
   	r.Header.Set("X-Request-Id", t.id())
   	return t.next.RoundTrip(r)
   }
   ```

5. Outside, a failure is a payment that failed three times. Five of those open
   the breaker, so the bank sees 15 requests. Inside, each try counts, and it
   sees 5. `TestNesting` counts both:

   ```text
   breaker outside: 15 requests, inside: 5
   ```

   Inside reacts faster. It also means that two unlucky payments are enough to
   stop everybody. The retry loop must know `ErrOpen`, or it spends its pauses
   on a closed door.

6. Read the header into the error (`StatusError` gets a field for it). If
   `atLeast` returns `false`, return the payment error. Otherwise add its wait
   to the random pause before checking the deadline:

   ```go
   func atLeast(h http.Header) (wait time.Duration, ok bool) {
   	seconds, err := strconv.Atoi(h.Get("Retry-After"))
   	if err != nil || seconds < 0 {
   		return 0, true
   	}
   	if seconds > 30 {
   		return 0, false
   	}
   	return time.Duration(seconds) * time.Second, true
   }
   ```

   Our bank sends seconds. An invalid value gets the usual random pause. For a
   public HTTP client, also handle dates as in
   [chapter 17](./http-servers-and-clients.md). A wait of a day stops the
   operation, even if the caller didn't set a deadline. Add the jitter rather
   than taking the larger wait. Otherwise, when the requested delay is longer
   than the largest random pause, all 312 clients come back together.

7. A deferred `record` runs after a panic as well. For the late answers, the
   breaker counts eras. Each call remembers in which one it began, and an answer
   from an earlier era is ignored:

   ```go
   func (b *Breaker) Do(f func() error) error {
   	era, ok := b.admit()
   	if !ok {
   		return ErrOpen
   	}
   	err := errors.New("panic")
   	defer func() { b.record(era, err) }()
   	err = f()
   	return err
   }

   func (b *Breaker) record(era int, err error) {
   	b.mu.Lock()
   	defer b.mu.Unlock()
   	if era != b.era {
   		return // an answer from before the breaker opened
   	}
   	b.asking = false
   	if err == nil {
   		if b.failed >= b.limit {
   			b.era++
   		}
   		b.failed = 0
   		return
   	}
   	b.failed++
   	if b.failed >= b.limit {
   		b.until = time.Now().Add(b.rest)
   		b.era++
   	}
   }
   ```

   `admit` also starts a new era when it lets the trial call through. The panic
   isn't recovered, only counted. gobreaker does the same with what it calls
   generations. The test runs both versions, and the old one fails twice.

8. A channel can't tell its guests apart, so this one counts with a mutex.
   Normal requests see a smaller limit:

   ```go
   limit := n - reserved
   if important(r) {
   	limit = n
   }
   if !enter(limit) {
   	w.Header().Set("Retry-After", strconv.Itoa(2+rand.IntN(3)))
   	http.Error(w, "busy, try again", http.StatusServiceUnavailable)
   	return
   }
   ```

   `enter` compares under the lock and adds one, and a deferred function takes
   it away again. Decide `important` by the route. A header that says "I'm
   important" will soon be on every request.

## Chapter 24: Architecture of a service

The questions are in [chapter 24](./architecture.md#self-check).

### Self-check

1. A test of the whole life of an order: deliver it, pay the week, record
   another position, and look at the stream. Payouts had tests and tracking had
   tests, and each was written by somebody thinking about that subject. The bug
   was in what the two shared, and nobody owned that.
2. Everything `payouts.go` borrows, except `Store`, is about payouts, so it
   could take its types along and needed one port for the rest. If `offers` had
   gone first, the old package would have had to import it for `Order`, `Offer`,
   and `Point`, which half of the remaining files use. The first step would have
   touched nearly everything.
3. `fleet{a}` holds a pointer to the `App`, and it reads `a.tracking` when
   somebody calls `Located`. That happens with the first order, long after
   `Wire` has finished. If `offers.New` called its fleet, `a.tracking` would
   still be nil, and the program would panic at start.
4. The core would import pgx, and so would every test of it. The repository in
   memory would get a transaction it can't use. And the service would have to
   open one, so the knowledge of what must commit together would move away from
   the statements that do it.
5. The adapter gets shorter, and a new field is added once. But payouts could
   then see everything that offers puts in there, and a change for one of the
   two reaches the other. That's the shared `Order` again, in a package with a
   nicer name. A type like `money.Amount` can be shared, because it means the
   same to everybody.
6. Roll back without thinking, and run old and new side by side. That works only
   if the old program can live with the new column. An added column with a
   default is usually fine. A renamed one isn't.

### Exercises

1. The compiler lists `Store`, `Point`, `Position`, `trackUpdate`, `Ready`,
   `Delivered`, `ErrInvalid`, and `ErrOffDuty`. `Point` goes to `geo`, because
   offers needs it too. `Position`, `trackUpdate`, and the two errors go along
   to the new module. The two statuses belong to offers and must not come. The
   compiler doesn't mention `s.OrderByToken`, because it doesn't know `Store`,
   and it can't see that the `INSERT` reads `shifts`. Those are the two
   questions. "What does this link point at?" becomes the port `Deliveries`, and
   "is this courier on duty?" becomes `Duty`. With the answer to the first,
   `Ready` and `Delivered` turn into fields of a `Delivery`.

2. One more entry in the rule `core`. A `pkg` is a prefix, so `log` covers
   `log/slog` too:

   ```yaml
   - pkg: log
     desc: return the error; internal/app logs it
   ```

   The code we have passes with `0 issues.` To prove that the rule works, call
   `slog.Info` in `offers/wire.go`:

   ```text
   internal/offers/wire.go:5:2: import 'log/slog' is not allowed from list
     'core': return the error; internal/app logs it (depguard)
   ```

   A rule you have never seen fail may have a typo in its glob.

3. `NewOffers` calls `fleet.Near`, and at that moment `a.tracking` is nil. Keep
   the fleet, and ask it when an order comes in:

   ```go
   // Offers decides who is asked first.
   type Offers struct{ fleet Fleet }

   // NewOffers returns Offers. It keeps the fleet and asks it nothing.
   func NewOffers(fleet Fleet) *Offers { return &Offers{fleet: fleet} }

   // First returns the courier who gets the next order.
   func (o *Offers) First() string { return o.fleet.Near()[0] }
   ```

   This also repairs a bug that hadn't been noticed yet. The list from the start
   of the evening would have been used all night.

4. The first run stores the payout of courier 208 and one of three lines, and
   then the connection goes. The second run sees a payout, skips the courier,
   and reports success:

   ```text
   first run:  connection reset by peer
   second run: <nil>
   courier 208: 1402 cents for orders [1038862]
   courier 217: 870 cents for orders [1038866 1038902]
   ```

   Two calls of the port have to succeed together, and the port has no way to
   say so. Make it one call:

   ```go
   // Repository stores payouts.
   type Repository interface {
   	// Save stores each payout with all its orders or not at all, and skips
   	// couriers who have one already.
   	Save(week []Payout) error
   }

   // Pay stores the payouts of couriers who have none yet.
   func Pay(repo Repository, week []Payout) error { return repo.Save(week) }
   ```

   In memory, copies stand in for the transaction. In Postgres it's
   `pgx.BeginFunc`:

   ```go
   func (m *memory) Save(week []Payout) error {
   	// The copies are the transaction: they replace the originals at the end.
   	cents, lines := maps.Clone(m.cents), maps.Clone(m.lines)
   	for _, p := range week {
   		if _, ok := cents[p.Courier]; ok {
   			continue
   		}
   		if err := m.write(); err != nil {
   			return err
   		}
   		cents[p.Courier] = p.Cents
   		for _, order := range p.Orders {
   			if err := m.write(); err != nil {
   				return err
   			}
   			lines[p.Courier] = append(lines[p.Courier], order)
   		}
   	}
   	m.cents, m.lines = cents, lines
   	return nil
   }
   ```

   Now the second run pays both in full, for `[1038862 1038871 1038890]` and
   `[1038866 1038902]`.

5. The port says what an empty answer means:

   ```go
   // PaidIn returns the weeks in which an order was paid for, oldest first.
   PaidIn(ctx context.Context, orderID int64) ([]Week, error)
   ```

   Postgres reads the lines:

   ```go
   // PaidIn implements [payouts.Repository].
   func (r *Repository) PaidIn(
   	ctx context.Context, orderID int64,
   ) ([]payouts.Week, error) {
   	rows, err := r.db.Query(ctx, `
   		SELECT DISTINCT to_char(week, 'YYYY-MM-DD') FROM payout_lines
   		WHERE order_id = $1 ORDER BY 1`, orderID)
   	if err != nil {
   		return nil, err
   	}
   	var weeks []payouts.Week
   	var monday string
   	_, err = pgx.ForEachRow(rows, []any{&monday}, func() error {
   		week, err := payouts.ParseWeek(monday)
   		weeks = append(weeks, week)
   		return err
   	})
   	return weeks, err
   }
   ```

   The repository in memory used to throw the lines away in `Save`. Now it keeps
   them, and `List` removes them from its copy:

   ```go
   // List implements [payouts.Repository].
   func (r *Repository) List(
   	_ context.Context, week payouts.Week,
   ) ([]payouts.Payout, error) {
   	r.mu.Lock()
   	defer r.mu.Unlock()
   	list := slices.Clone(r.weeks[week])
   	for i := range list {
   		list[i].Lines = nil
   	}
   	return list, nil
   }

   // PaidIn implements [payouts.Repository].
   func (r *Repository) PaidIn(
   	_ context.Context, orderID int64,
   ) ([]payouts.Week, error) {
   	r.mu.Lock()
   	defer r.mu.Unlock()
   	forOrder := func(l payouts.Line) bool { return l.OrderID == orderID }
   	var weeks []payouts.Week
   	for week, list := range r.weeks {
   		if slices.ContainsFunc(list, func(p payouts.Payout) bool {
   			return slices.ContainsFunc(p.Lines, forOrder)
   		}) {
   			weeks = append(weeks, week)
   		}
   	}
   	slices.SortFunc(weeks, func(a, b payouts.Week) int {
   		return a.Start().Compare(b.Start())
   	})
   	return weeks, nil
   }
   ```

   And the suite checks both:

   ```go
   	t.Run("paid in", func(t *testing.T) {
   		repo, ctx := newRepository(t), t.Context()
   		batch := []payouts.Payout{payout(212, 500)}
   		for _, w := range []payouts.Week{week, other} {
   			if _, err := repo.Save(ctx, w, batch, now); err != nil {
   				t.Fatal(err)
   			}
   		}
   		// The helper numbers the order of a payout like its courier.
   		weeks, err := repo.PaidIn(ctx, 212)
   		if err != nil || !slices.Equal(weeks, []payouts.Week{other, week}) {
   			t.Errorf("PaidIn = %v, %v", weeks, err)
   		}
   		if weeks, err := repo.PaidIn(ctx, 213); err != nil || len(weeks) != 0 {
   			t.Errorf("PaidIn of an unpaid order = %v, %v", weeks, err)
   		}
   	})
   ```

   The service passes the call along and wraps the error. Four files change, all
   of them in `payouts`.

6. With the patch, `TestRepository/one` passed 100 runs out of 100 for us, with
   and without `-race`. That was with Postgres right on our machine. With a
   slower one, in a container held to one core, it failed in 21 runs out of 40.
   `TestSweepDuringAccept` fails, but that's another test for another promise. A
   new pool has one open connection, so the first courier is often done before
   the others have connected. Let all of them make a harmless call first:

   ```go
   	// Open the connections first. On a new pool the first courier is done
   	// before the others have dialed, and no two of them meet.
   	for range saved {
   		wg.Go(func() {
   			if _, err := repo.Order(context.Background(), 1); err != nil {
   				t.Error(err)
   			}
   		})
   	}
   	wg.Wait()
   ```

   That's how `dispatch` has it. Now it fails in ten runs out of ten:

   ```text
   offerstest.go: loser got ERROR: deadlock detected (SQLSTATE 40P01),
     want ErrTaken
   ```

   Each courier updates their own offer first and then wants the order, while
   the winner wants to close all the offers. They wait for each other in a
   circle until Postgres ends it. Nobody gets the order twice, because of the
   unique index. But seven couriers wait for seconds and get an internal error,
   where "taken" was the answer. Put the lock back, and the sharper test passes.

7. Collect the string literals of each `postgres` package with `go/parser`, look
   for table names after `FROM`, `JOIN`, `INTO`, and `UPDATE`, and compare with
   a list of owners. Comments aren't literals, so they don't confuse it:

   ```go
   package app_test

   import (
   	"go/ast"
   	"go/parser"
   	"go/token"
   	"os"
   	"path/filepath"
   	"regexp"
   	"testing"
   )

   // TestModulesKeepToTheirTables reads the SQL that depguard can't see.
   func TestModulesKeepToTheirTables(t *testing.T) {
   	owner := map[string]string{
   		"couriers": "shifts", "shifts": "shifts",
   		"orders": "offers", "offers": "offers", "delivery_legs": "offers",
   		"positions": "tracking",
   		"payouts":   "payouts", "payout_lines": "payouts",
   		"courier_pins": "access", "sessions": "access",
   		"sign_in_attempts": "access",
   	}
   	migrations, err := filepath.Glob("../platform/postgres/migrations/*.sql")
   	if err != nil || len(migrations) == 0 {
   		t.Fatal("no migrations found", err)
   	}
   	create := regexp.MustCompile(`CREATE TABLE (\w+)`)
   	for _, file := range migrations {
   		sql, err := os.ReadFile(file)
   		if err != nil {
   			t.Fatal(err)
   		}
   		for _, m := range create.FindAllSubmatch(sql, -1) {
   			if owner[string(m[1])] == "" {
   				t.Errorf("%s: table %s has no owner", file, m[1])
   			}
   		}
   	}

   	adapters, err := filepath.Glob("../*/postgres/*.go")
   	if err != nil {
   		t.Fatal(err)
   	}
   	table := regexp.MustCompile(`\b(?:FROM|JOIN|INTO|UPDATE)\s+(\w+)`)
   	files := token.NewFileSet()
   	for _, path := range adapters {
   		module := filepath.Base(filepath.Dir(filepath.Dir(path)))
   		file, err := parser.ParseFile(files, path, nil, 0)
   		if err != nil {
   			t.Fatal(err)
   		}
   		ast.Inspect(file, func(n ast.Node) bool {
   			text, ok := n.(*ast.BasicLit)
   			if !ok || text.Kind != token.STRING {
   				return true
   			}
   			for _, m := range table.FindAllStringSubmatch(text.Value, -1) {
   				if o := owner[m[1]]; o != "" && o != module {
   					t.Errorf("%s: %s uses %s, which belongs to %s",
   						files.Position(text.Pos()), module, m[1], o)
   				}
   			}
   			return true
   		})
   	}
   }
   ```

   With an `UPDATE orders` in `payouts/postgres`, depguard still reports
   `0 issues.` The test says:

   ```text
   tables_test.go:59: ../payouts/postgres/postgres.go:49:25: payouts uses
     orders, which belongs to offers
   ```

   It misses SQL that is put together from pieces, and a table named in
   `pgx.Identifier`. For a rule that guards against haste and not against
   malice, that's good enough.

8. Start with a fresh database migrated by the copy with `slow.patch` applied.
   Load `code/seed.sql` first. Then add a day of positions for 60 couriers, with
   IDs that don't collide with the seeds:

   ```sql
   INSERT INTO positions (id, courier_id, lat, lng, at)
   OVERRIDING SYSTEM VALUE
   SELECT i - 600000, 200 + i % 60, 52.09, 5.12,
          timestamptz '2027-01-12 18:39Z'
            - (518400 - i) * interval '166667 microseconds'
   FROM generate_series(1, 518400) i;
   VACUUM ANALYZE positions;
   ```

   The benchmark belongs in `internal/app`, where the wiring is, in a file
   `bench_test.go`. Set `DATABASE_URL`, `DISPATCH_STAFF_TOKEN`, and
   `DISPATCH_CLOCK_START=2027-01-12T18:40:00Z`, so that the positions count as
   recent:

   ```go
   //go:build bench

   package app

   import (
   	"io"
   	"os"
   	"testing"

   	accessdb "example.com/dispatch/internal/access/postgres"
   	"example.com/dispatch/internal/config"
   	offersdb "example.com/dispatch/internal/offers/postgres"
   	payoutsdb "example.com/dispatch/internal/payouts/postgres"
   	"example.com/dispatch/internal/platform/postgres"
   	shiftsdb "example.com/dispatch/internal/shifts/postgres"
   	"example.com/dispatch/internal/telemetry"
   	trackingdb "example.com/dispatch/internal/tracking/postgres"
   )

   func BenchmarkPreview(b *testing.B) {
   	cfg, err := config.Load(os.Getenv)
   	if err != nil {
   		b.Fatal(err)
   	}
   	db, err := postgres.Open(b.Context(), string(cfg.DatabaseURL), cfg.DBMaxConns)
   	if err != nil {
   		b.Fatal(err)
   	}
   	defer db.Close()
   	tel, err := telemetry.New("none", io.Discard, io.Discard)
   	if err != nil {
   		b.Fatal(err)
   	}
   	a, err := Wire(Deps{
   		Config: cfg, Telemetry: tel, Ping: db.Ping,
   		Repositories: Repositories{
   			Shifts: shiftsdb.New(db), Offers: offersdb.New(db),
   			Tracking: trackingdb.New(db), Payouts: payoutsdb.New(db),
   			Access: accessdb.New(db),
   		},
   	})
   	if err != nil {
   		b.Fatal(err)
   	}
   	for b.Loop() {
   		offers, err := a.offers.Send(b.Context(), 1048211, true)
   		if err != nil || len(offers) != 3 {
   			b.Fatal(offers, err)
   		}
   	}
   }
   ```

   ```console
   $ go test -tags bench -run xxx -bench Preview -benchtime 200x \
       -count 5 ./internal/app
   ```

   To compare it with the flat version, put this into `internal/dispatch` of
   `dispatch-flat`:

   ```go
   //go:build bench

   package dispatch

   import (
   	"os"
   	"testing"
   	"time"
   )

   func BenchmarkPreview(b *testing.B) {
   	url := os.Getenv("DATABASE_URL")
   	if url == "" {
   		// pgx would connect to whatever Postgres runs on this machine.
   		b.Fatal("set DATABASE_URL")
   	}
   	db, err := Open(b.Context(), url, 4)
   	if err != nil {
   		b.Fatal(err)
   	}
   	defer db.Close()
   	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
   	store := NewStore(db, func() time.Time { return now },
   		Rules{OfferCouriers: 3, OfferTTL: 45 * time.Second})
   	for b.Loop() {
   		offers, err := store.SendOffers(b.Context(), 1048211, true)
   		if err != nil || len(offers) != 3 {
   			b.Fatal(offers, err)
   		}
   	}
   }
   ```

   From `dispatch-flat`, point `DATABASE_URL` at the same seeded database and
   run:

   ```console
   $ GOWORK=off go test -tags bench -run xxx -bench Preview -benchtime 200x \
       -count 5 ./internal/dispatch
   ```

   On the first try, `EXPLAIN` shows a sequential scan of `positions`. The query
   asks for everybody seen in the last ten minutes, and no index leads with the
   time. The port gets the couriers, `Latest(ctx, couriers, since)`, and the
   adapter goes through the index `(courier_id, id DESC)` once for each:

   ```go
   func (r *Repository) Latest(
   	ctx context.Context, couriers []int64, since time.Time,
   ) (map[int64]geo.Point, error) {
   	rows, err := r.db.Query(ctx, `
   		SELECT c.id, p.lat, p.lng
   		FROM unnest($1::bigint[]) AS c(id)
   		CROSS JOIN LATERAL (
   			SELECT lat, lng FROM positions
   			WHERE courier_id = c.id AND at >= $2
   			ORDER BY id DESC LIMIT 1
   		) p`, couriers, since)
   ```

   In `app`, the adapter for the fleet passes the IDs of the open shifts:

   ```go
   	ids := make([]int64, len(open))
   	for i, shift := range open {
   		ids[i] = shift.Courier.ID
   	}
   	latest, err := f.app.tracking.Latest(ctx, ids, since)
   ```

   The median went from 8.5 to 0.34 milliseconds, and the flat version takes
   0.24. Add a case to the suite for a courier who wasn't asked about, or the
   repository in memory may go on returning everybody.

   `CREATE INDEX ON positions (at)` with the old port gives 0.9 milliseconds and
   is the quicker repair. It has to be updated for every position that comes in,
   and Postgres still reads ten minutes of everybody. The version in `dispatch`
   orders by `at` and has an index `(courier_id, at DESC, id DESC)` for it. That
   one helps when a courier on duty has sent nothing for a while.

## Chapter 25: Security

The questions are in [chapter 25](./security.md#self-check).

### Self-check

1. The store was given the wrong courier to compare with. Both the offer and the
   courier came out of the same request, so Joost's app told the server that
   Wim's offer was being accepted by Wim. The test passed an id to the store
   directly, and there the comparison is correct.
2. There are a million PINs, so whoever has the hash can try them all, and only
   a slow hash makes that take time. A session token has at least 128 random
   bits. Nobody can try those, and every request has to check one, so the fast
   hash is safe and the slow one would be a burden.
3. The limit. Requests that arrive together are all checked before any of them
   is counted. You also hash a PIN for every request that should have been
   refused, which is the most expensive thing a stranger can ask for.
4. Delete his rows in `sessions`, and the next request from the phone gets
   a 401. A JWT stays good until it expires. To end it, you'd keep a list of
   revoked tokens, or a time per courier before which no token counts, and look
   there with every request.
5. From talking to the wrong server. The connection is encrypted and nobody
   outside can read it, but the other end may be anybody, and it gets the token
   in the clear.
6. The client looks the name up again when it connects, and whoever owns the
   name can answer differently the second time. The site may also answer with a
   redirect to an internal address. A check in the dialer sees every address
   that is really used.

### Exercises

The code for exercises 3, 5, and 6 is in `lessons/security/solutions_test.go`,
with the broken versions beside it. Exercise 4 is about
`dispatch/internal/shifts`.

1. 401, 403, 404, 200, and 200. The first two are decided by `CourierOnly`, with
   nothing but the token. The third comes from the query, which finds no offer 1
   for courier 217. The last one is a 200 because a repeated accept of an offer
   that you won isn't an error ([chapter 17](./http-servers-and-clients.md)). If
   another courier has the order by then, Wim gets a 409 for his own offer.

2. All of the first five are checked. The right one is the fifth attempt, so it
   still counts as allowed, and it resets the counter. The five wrong ones after
   it start a new window and are checked as well. If the right PIN had come
   sixth, after five wrong ones, it would have got a 429 without being looked
   at, and so would everything else until fifteen minutes after the first
   attempt.

3. The "random" number depends only on the courier's number and on 2027, which
   is in the source. A stranger who has seen the code, or tries a few seeds
   against a code of his own, runs the same two lines for 212. `math/rand/v2` is
   made to be repeatable when you give it a seed. The repair is shorter:

   ```go
   func resetCode() string { return rand.Text() } // crypto/rand
   ```

   Store its hash with an expiry of a few minutes, accept it once, and count
   attempts as you do for a PIN. If it has to be short enough to type while
   cycling, you need the limit all the more.

4. It acts first and asks afterwards. By the time `MayActFor` says no, the other
   courier's shift has ended, and the stranger is told that there was no such
   shift. A test that looks at the status only will pass. The check belongs in
   the change itself, so the service gets a method that takes the courier:

   ```go
   var shift shifts.Shift
   if caller.Staff {
   	shift, err = a.service.End(r.Context(), id)
   } else {
   	shift, err = a.service.EndOwn(r.Context(), id, caller.CourierID)
   }
   ```

   Its `UPDATE` compares the courier in the `WHERE`, and no row means "not
   found". That's what `dispatch/` does. We put the broken handler into a copy.
   `TestOrderFromOfferToDelivery` caught it, though not where you'd expect.
   Courier 213 still got the 404 that the test wants, and the test failed later,
   when Wim had no shift left to record a position with.

5. It decodes the message and encodes it again, so it checks bytes that nobody
   signed. A genuine `{"id":"evt_7", "ready":1048211}` becomes
   `{"ready":1048211}` and is refused. `{"ready":1048211, "cancel":true}`
   becomes the same thing, and passes with the signature of a shorter message.
   The other three: the body has no limit, the comparison with `!=` isn't
   constant-time, and the error of `accept` is dropped, so the register hears
   200 when we saved nothing and never sends it again. The error text of the
   decoder doesn't belong in the answer either.

   ```go
   func ready(key []byte, accept func(order int64) error) http.HandlerFunc {
   	return func(w http.ResponseWriter, r *http.Request) {
   		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
   		if err != nil {
   			http.Error(w, "cannot read the body", http.StatusBadRequest)
   			return
   		}
   		tag, err := hex.DecodeString(r.Header.Get("X-Signature"))
   		if err != nil || !security.Authentic(key, body, tag) {
   			http.Error(w, "bad signature", http.StatusUnauthorized)
   			return
   		}
   		var event struct {
   			Ready int64 `json:"ready"`
   		}
   		if err := json.Unmarshal(body, &event); err != nil {
   			http.Error(w, "the body is not what we agreed on", http.StatusBadRequest)
   			return
   		}
   		if err := accept(event.Ready); err != nil {
   			http.Error(w, "try again later", http.StatusInternalServerError)
   		}
   	}
   }
   ```

   Because the register may send a message twice, `accept` has to be harmless
   when it is repeated.

6. `https://evilphotos.example/212.jpg` ends in the right letters.
   `http://photos.example/212.jpg` has the right host without the encryption.
   And `https://old.photos.example/212.jpg` is a subdomain, which may point to a
   machine that somebody else runs by now. It would even pass a check for
   `.photos.example`, with the dot. Compare everything that matters:

   ```go
   func ourPhoto(raw string) bool {
   	u, err := url.Parse(raw)
   	return err == nil && u.Scheme == "https" && u.User == nil &&
   		u.Host == "photos.example"
   }
   ```

   Turn off redirects in the client that fetches it, or the host you checked can
   send you to one you didn't. `CheckRedirect` returns `http.ErrUseLastResponse`
   for that.

7. The proxy knows the address of whoever connected to it, and the service knows
   only the proxy. So the proxy has to pass the address on in a header, and
   overwrite whatever the client had put there. The service may believe the
   header only because nobody else can reach it. If a client could connect
   directly, it could write any address into it and have a new budget with every
   request.

   Forty couriers behind one address are normal at half past five. So this limit
   must be much higher than five, and it counts every attempt, because nobody
   knows that one has failed before it was hashed. It's there for the sender of
   thousands. Keep the limit per courier beside it, because guesses also arrive
   from many addresses. For IPv6 count per `/64`, as one customer usually has
   all of that.

   The table has to be bounded, or it's the next thing to fill up. Keep a fixed
   number of entries, and drop those whose window is over. When it's full, use
   one shared budget for all new addresses. If the limit is in the proxy, all of
   this is done before a request costs us anything, and that's where we'd put it
   first.

8. Two things go into one transaction: the new hash, and deleting the sessions.
   The new hash is computed before it starts, since a transaction shouldn't hold
   a lock for the time that takes.

   ```go
   return pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
   	tag, err := tx.Exec(ctx,
   		"UPDATE courier_pins SET hash = $2 WHERE courier_id = $1", courierID, hash)
   	if err != nil {
   		return err
   	}
   	if tag.RowsAffected() == 0 {
   		return access.ErrNotFound
   	}
   	_, err = tx.Exec(ctx, "DELETE FROM sessions WHERE courier_id = $1", courierID)
   	return err
   })
   ```

   That leaves the sign-in that checked the old PIN a moment earlier and saves
   its session a moment later. So `SaveSession` also takes the hash that was
   checked, and saves only if it's still the one in the table:

   ```sql
   INSERT INTO sessions (token_hash, courier_id, expires_at)
   SELECT $1, courier_id, $3 FROM courier_pins
   WHERE courier_id = $2 AND hash = $4
   FOR SHARE
   ```

   No row means "sign in again". `FOR SHARE` makes the two wait for each other.
   If the change is first, this statement waits, looks at the row again, and
   finds another hash. If the sign-in is first, the change waits, and then its
   `DELETE` sees the new session.

   This is a sketch. We ran the SQL and it isn't in `dispatch/`. A test needs
   two sessions for Wim and one for courier 217. After the change, 217's session
   must still be there and Wim's must be gone. Then save a session with the old
   hash, once after the change and once while the change is still open. Neither
   may get in. A request that was already past the check may still finish. For
   us that's fine.

## Chapter 26: Scheduler, memory and garbage collector

The questions are in [chapter 26](./inside-go.md#self-check).

### Self-check

1. `runqueue` counts the shared queue alone. Each P has a queue of its own, and
   those lengths are in the brackets. With `runqueue=0 [ 0 16 ]`, a goroutine at
   the end of the second queue may have fifteen others in front of it. The
   median slice in the chapter was 27 ms, so that can be 400 ms, unless another
   P steals some of them.
2. All threads of the cgroup stop until the next period, including those of the
   garbage collector. The kernel withholds CPU time, and more threads would only
   spend the next allowance sooner.
3. The report is about `New` as a function of its own, where the pointer leaves.
   At a call site the compiler may copy the body into the caller. There it can
   see that nobody keeps the pointer.
4. When the pointer moves, `Aya.order` is overwritten. The barrier shades the
   old value, which is order 1047655. It's gray from then on, so it survives
   this cycle whoever holds it.
5. The limit has a heap goal of its own, and that goal comes down with it. A
   nearer goal means less room for new objects, so cycles follow each other
   sooner. If the live data alone is too large, the limiter holds back the
   collector, and the process goes over its limit.
6. By the time the cleanup runs, somebody may have asked for the same zone and
   got a fresh outline. The name matches both. The weak pointer matches only the
   old one.

### Exercises

1. The first version takes 48 bytes. Seven of them follow `open`, and four
   follow `waiting`. Largest alignment first gives 40.

   ```go
   type stop struct {
   	name     string
   	lat, lng float64
   	waiting  int32
   	open     bool
   }
   ```

   There is no size class of 40, so one such object on the heap takes a slot of
   48 bytes in either version. In a slice of a million stops the elements touch
   each other, and there you save 8 MB.

2. The pauses are 0.008 and 0.014 ms, together 0.022 ms. Marking took 5.1 ms on
   the clock, assists cost 0.29 ms of CPU time, and 62 MB were live. Assist,
   background, and idle work add up to about 15 ms because three Ps marked at
   the same time.

3. Since Go 1.22, `c` is a new variable in each round. `&c` may be kept, so the
   compiler moves `c` to the heap in every round. With 300 couriers, the broken
   version makes 300 allocations and this one makes none. The broken one also
   returns a pointer to a copy, so a change through it would be lost.

   ```go
   func nearest(lat, lng float64, couriers []Courier) *Courier {
   	var best *Courier
   	for i := range couriers {
   		c := &couriers[i]
   		if best == nil || distance(lat, lng, *c) < distance(lat, lng, *best) {
   			best = c
   		}
   	}
   	return best
   }
   ```

4. The function closes over `feed`, so `feed` could never become unreachable. Go
   1.27.5 notices, and `AddCleanup` panics with "cleanup function closes over
   ptr, cleanup will never run". Hand over the file instead.

   ```go
   func openFeed(f *File) *Feed {
   	feed := &Feed{f}
   	runtime.AddCleanup(feed, func(f *File) { f.Close() }, f)
   	return feed
   }
   ```

   The owner of a feed should still call a `Close` method and look at its error.
   The cleanup throws the error away, and it may never run.

5. `peak` remembers how large the tables had to be. `maps.Clone` wouldn't help
   here, because it copies them as they are.

   ```go
   type seen struct {
   	m    map[int64]time.Time
   	peak int
   }

   func (s *seen) add(id int64, at time.Time) {
   	if s.m == nil {
   		s.m = make(map[int64]time.Time)
   	}
   	s.m[id] = at
   	s.peak = max(s.peak, len(s.m))
   }

   func (s *seen) forget(before time.Time) {
   	maps.DeleteFunc(s.m, func(_ int64, at time.Time) bool {
   		return at.Before(before)
   	})
   	if s.peak > 1000 && len(s.m) < s.peak/4 {
   		s.m = maps.Collect(maps.All(s.m))
   		s.peak = len(s.m)
   	}
   }
   ```

   To test it, add a million entries and forget all but ten. Then run
   `runtime.GC` and compare `HeapAlloc` with its value before the first entry.
   It should be less than 1 MB higher. Look up the ten afterwards, which also
   keeps the map alive while you measure.

6. Subtract first and search afterwards. A slow wait from this morning is in
   both readings, so it disappears.

   ```go
   func p99(before, after *metrics.Float64Histogram) (float64, bool) {
   	var total uint64
   	for i, n := range after.Counts {
   		total += n - before.Counts[i]
   	}
   	if total == 0 {
   		return 0, false
   	}
   	rank := total - total/100
   	var seen uint64
   	for i, n := range after.Counts {
   		seen += n - before.Counts[i]
   		if seen >= rank {
   			return after.Buckets[i], true
   		}
   	}
   	panic("the counts don't add up to their own sum")
   }
   ```

   `total - total/100` rounds the rank up, so 100 samples give 99 and one sample
   gives 1. The first edge of a histogram can be minus infinity, which a caller
   who prints the result should know.

   For the tests, build the histograms by hand. The same counts twice must
   return `false`. For the slow wait, put five into the last bucket of both
   readings and 100 new ones into lower buckets. The answer has to be the edge
   of a lower one.

7. Call `forget` yourself instead of waiting for the collector. This is
   `TestOutlinesForget` in `lessons/runtime`.

   ```go
   old := o.Get("harbor")
   ref := o.use["harbor"]
   delete(o.use, "harbor") // as if old had died
   fresh := o.Get("harbor")
   o.forget("harbor", ref) // late
   if o.Get("harbor") != fresh {
   	t.Error("a late cleanup removed the new outline")
   }
   runtime.KeepAlive(old)
   runtime.KeepAlive(fresh)
   ```

   With an unconditional delete, the last `Get` finds nothing and draws a third
   outline, so the comparison fails.

## Chapter 27: Profiling and performance

The questions are in [chapter 27](./profiling-and-performance.md#self-check).

### Self-check

1. The request waits for 2.8 of its three seconds. Record an execution trace, or
   count the queries and calls it makes. Another CPU profile would be a waste of
   time, and so would making any function faster: all of them together have 0.2
   seconds.
2. The benchmark measured one track over and over, and the CPU learned which way
   the branch in `math.Hypot` goes. In the server each track is new. The guess
   is often wrong, and each wrong one throws away work. That's the arm64 version
   of `math.Hypot`. The one for amd64 has no such branch.
3. The list costs 1.7 seconds and the questions cost 2.4. Without the list, the
   statement takes about 2.6 seconds, so the import would have worked, by 0.4
   seconds. Next year's file, or a slow day of the register, would have broken
   it again. That's why the target was one second and not three.
4. When the garbage hurts somebody else. 46 megabytes per map make the collector
   run more often for the whole process, and other requests pay for that with
   assists and pauses. In a server you see it in the CPU profile of everything
   and not in the benchmark of one function. `Contains` by value is also the
   simpler signature.
5. The profile charges a wait to the code that caused it, at the moment the wait
   ends. That moment is the unlock. The block profile has the other half: the
   `Lock` calls that waited.
6. The leak profile reports only goroutines that nothing reachable can wake. A
   goroutine that waits on a channel in a global map, on a network connection
   without a deadline, or on a long timer isn't one of those. Take the
   `goroutine` profile twice, an hour apart, and look for the stack whose count
   went up.

### Exercises

1. JSON has 12 of the 40 ms. Four times faster makes it 3, so the request takes
   31 ms. With an encoder that takes no time it's 28 ms, and that's the number
   to have in mind before you read about anybody's encoder.

2. `time.Time.appendFormat` has the most `cum`, 340 of 620 ms. Below it,
   `time.nextStdChunk` takes the layout `2006-01-02 15:04:05` apart, once per
   line, although it's always the same layout. You could write year, month, and
   the rest with `strconv.AppendInt` and pad the zeros yourself. We wouldn't.
   The whole statement takes 36 ms, and that's little to gain for a date format
   of our own.

3. `os.Exit` ends the process at once and runs no deferred functions, so
   `StopCPUProfile` never writes the profile. `log.Fatal` calls `os.Exit` too,
   so a failing `work` has the same problem. Move the body into a function that
   returns an error, and leave exiting to `main`:

   ```go
   func main() {
   	if err := run(); err != nil {
   		log.Fatal(err)
   	}
   }

   func run() (err error) {
   	file, err := os.Create("cpu.pprof")
   	if err != nil {
   		return err
   	}
   	if err := pprof.StartCPUProfile(file); err != nil {
   		return errors.Join(err, file.Close())
   	}
   	defer func() {
   		pprof.StopCPUProfile()
   		err = errors.Join(err, file.Close())
   	}()
   	return work()
   }
   ```

   `code/lessons/profiling/ridemap/main.go` has the same shape.

4. The slice from `buf.Bytes()` points into the buffer, and the deferred `Put`
   gives that buffer to the next caller, who writes over it. Return a copy, made
   before the buffer goes back:

   ```go
   return bytes.Clone(buf.Bytes())
   ```

   `bytes.Clone` is from Go 1.20. The function allocates again now, once per
   receipt. The pool still saves the buffer.

5. On our machine:

   | Version | One week | The year |
   | ------- | -------- | -------- |
   | 0       | 2.41 s   | 4.26 s   |
   | 2       | 0.017 s  | 1.80 s   |
   | 3       | 0.013 s  | 0.118 s  |

   A trace of the week leads you to the 320 questions, and after that repair
   there's nothing left to complain about. Versions 2 and 3 are four
   milliseconds apart, and the list explains less than one of them: 2.6 million
   comparisons at four per nanosecond. The week hides it completely, so measure
   with as much data as the real thing will have.

6. The mutex profile shrinks from 8.4 seconds to 1.1, and 88 percent of that is
   now charged to `Report` itself. Four goroutines report to one board as fast
   as they can, so they mostly wait for each other. `snapshot` has 11 percent.
   In the block profile the same waits are under `Lock` in `Report`. No phone
   reports every 90 nanoseconds, so this is where we stop.

7. A repeated delivery now follows its original directly, so the last number is
   all you need to remember:

   ```go
   last := -1
   for _, d := range year {
   	if d.Order == last {
   		continue // the phone reported it twice
   	}
   	last = d.Order
   ```

   ```text
          │     map     │               order                │
          │   sec/op    │   sec/op     vs base               │
   Seen-4   48.36m ± 1%   45.03m ± 1%  -6.89% (p=0.000 n=10)
   ```

   Seven percent, and 4.5 megabytes less per request. You've promised that the
   input is sorted. Whoever removes the `ORDER BY` pays couriers twice on paper,
   without an error anywhere. Write the promise into the doc comment, and test
   it. We'd keep the map.

8. With the server and the register running, ask for version 4 in one terminal
   and for the profile in another:

   ```sh
   while curl -s -o year.csv localhost:8127/v4/statement; do :; done
   ```

   ```sh
   curl -s -o profiling/statementd/default.pgo \
     'localhost:8127/debug/pprof/profile?seconds=10'
   go build -o statementd-pgo ./profiling/statementd
   go version -m statementd-pgo | grep pgo
   ```

   ```text
   build	-pgo=.../profiling/statementd/default.pgo
   ```

   To compare, run the benchmark without and with the profile, and give both
   files to `benchstat`:

   ```sh
   go test -run '^$' -bench Statement/v=4 -benchtime 5x -count 10 \
     -pgo=off ./profiling > plain.txt
   go test -run '^$' -bench Statement/v=4 -benchtime 5x -count 10 \
     -pgo=profiling/statementd/default.pgo ./profiling > pgo.txt
   benchstat plain.txt pgo.txt
   ```

   ```text
                   │    plain    │                pgo                 │
                   │   sec/op    │   sec/op     vs base               │
   Statement/v=4-4   47.31m ± 1%   44.66m ± 1%  -5.60% (p=0.000 n=10)
   ```

   Our profile came from Linux. The binary grew by half a percent.

9. Our ten profiles of `ridemap` put 53 to 70 percent into `surrounds`, the walk
   around the border. An index can't save any of that, so it can win half at the
   very most, and probably a third. The idea is to cut the city into squares and
   to note for each square which zones reach into it:

   ```go
   type Grid struct {
   	zones   []*Zone
   	squares map[square][]int
   }

   // square is a hundredth of a degree wide and high.
   type square struct{ lat, lng int }

   func squareOf(p Point) square {
   	return square{int(math.Floor(p.Lat * 100)), int(math.Floor(p.Lng * 100))}
   }

   func NewGrid(zones []*Zone) *Grid {
   	g := &Grid{zones, map[square][]int{}}
   	for i, z := range zones {
   		from, to := squareOf(z.min), squareOf(z.max)
   		for lat := from.lat; lat <= to.lat; lat++ {
   			for lng := from.lng; lng <= to.lng; lng++ {
   				s := square{lat, lng}
   				g.squares[s] = append(g.squares[s], i)
   			}
   		}
   	}
   	return g
   }

   func (g *Grid) Find(p Point) int {
   	for _, i := range g.squares[squareOf(p)] {
   		if g.zones[i].Contains(p) {
   			return i
   		}
   	}
   	return -1
   }
   ```

   The zones are added in order, so the first match is the same one that `Find`
   returns. For 12,000 deliveries it takes 40.9 ms where `Find` takes 47.2.
   That's 13 percent, for an index somebody has to understand. With 40 zones
   we'd leave it out. With 4,000 the rectangles would be most of the profile,
   and it would be the first thing to do.

   The tests and benchmarks for exercises 4, 7, and 9 are in
   `code/lessons/profiling/solutions_test.go`.

## Chapter 28: Reflection, code generation, unsafe and cgo

The questions are in
[chapter 28](./reflection-codegen-unsafe-cgo.md#self-check).

### Self-check

1. The one with `Tag.Get("env")`. If its result is empty, the loader should
   stop, with `field OfferTTL: no env tag, one used twice, or not exported`,
   before the server takes its first request. The default did nothing wrong. It
   can't know that nobody meant to use it.
2. `ValueOf(s)` received a copy. You can change `s`, and `reflect` can't reach
   `s`. It panics because changing the copy would look like success.
3. A type doesn't list its constants, so there's nothing for reflection to find.
   At most the debug information still has their names. `go/ast` shows the
   source as it is written, and there `Open` has neither a type nor a value.
   `go/types` applies the rules of the language, including `iota`.
4. It checks that every constant it knows still has its old value. A constant at
   the end changes none of them. A test that generates again and compares
   notices it, and so does `git diff --exit-code` after `go generate` in CI.
5. More input than the scanner's first buffer holds, which is 4,096 bytes, and
   an order that isn't regular. We started with the same four names 3,000 times
   over, and passed. The pattern happened to put the same name in the same place
   after each refill.
6. The crossing takes about 20 nanoseconds of 2 milliseconds, so no. The
   arguments are the build, the C libraries on the server, and a crash that
   takes everything along. Whether they matter depends on where you build and
   how much you trust the C.

### Exercises

1. `time.Duration` is an `int64`, `offer.Zone` a `string`, and `offer.State` an
   `int`. `*settings` is a `ptr`, and `[]offer.State` a `slice`. The kind of a
   pointer says nothing about what it points to. Ask `Type.Elem` for that.
2. In the middle, all later constants move by one, and the build stops:

   ```text
   offer/state_string.go:13:8: invalid argument: index 1 out of bounds [0:1]
   offer/state_string.go:14:8: invalid argument: index 1 out of bounds [0:1]
   ...
   ```

   At the end nothing moves. The package builds, `Paused` prints as `State(6)`,
   and `StateValues` doesn't contain it. Only `TestUpToDate` complains.

3. Delete the space after the slashes. `// go:generate` is an ordinary comment,
   and `go generate` has no opinion on comments. `go generate -x` shows what it
   does run, and the line is missing there:

   ```text
   $ go generate -x ./reflection/offer
   go run ../enumgen -type=State,Zone
   ```

4. A struct in an `any` is a copy that can't be set. `Fields` on a pointer
   panics because a pointer has no fields. Take the struct by value, which makes
   the copy, and reflect on a pointer to that copy:

   ```go
   // Redacted returns a copy of v in which every string with the tag secret:"true"
   // is masked.
   func Redacted[T any](v T) T {
   	for field, value := range reflect.ValueOf(&v).Elem().Fields() {
   		if field.Tag.Get("secret") == "true" && !value.IsZero() {
   			value.SetString("[redacted]")
   		}
   	}
   	return v
   }
   ```

   ```go
   l := login{212, "482915"}
   fmt.Println(Redacted(l), l) // {212 [redacted]} {212 482915}
   ```

   An empty secret stays empty, which is useful to see in a log. `Redacted`
   expects secrets in exported string fields and panics on any other. It doesn't
   look into structs inside the struct, and a secret behind a misspelled tag
   gets printed. A type that masks itself in its `String` method is the safer
   design.

5. Move the loop into a function that can call itself, and hand it `known`, so
   that a name is taken once for the whole struct:

   ```go
   // fill sets the fields of the struct v, and those of the structs inside it.
   func fill(
   	v reflect.Value, env map[string]string, known map[string]bool,
   ) []error {
   	var errs []error
   	for field, v := range v.Fields() {
   		name := field.Tag.Get("env")
   		if name == "" && v.Kind() == reflect.Struct && v.CanSet() {
   			errs = append(errs, fill(v, env, known)...)
   			continue
   		}
   		// ... the rest of the loop, as before
   	}
   	return errs
   }
   ```

   `Load` calls `fill(reflect.ValueOf(&settings).Elem(), env, known)` and then
   looks for variables that nobody reads. A struct with a tag, like
   `netip.AddrPort`, is a setting. One without a tag is a group. If you forget
   the tag on a struct that is a setting, `fill` goes inside and complains about
   its fields.

6. `C.CString` allocates in C, where Go's garbage collector doesn't look. Free
   it yourself:

   ```go
   func Width(name string) int {
   	s := C.CString(name)
   	defer C.free(unsafe.Pointer(s))
   	return int(C.width(s))
   }
   ```

   `C.free` needs `#include <stdlib.h>`. The conversion turns a `*C.char` into
   the `void *` that `free` wants, and nobody reads through it as another type.

7. `Parse` already knows what is allowed. Add this to the template, before its
   last `{{end}}`:

   ```go
   // UnmarshalText accepts the text of a {{.Name}} and refuses everything else.
   func (v *{{.Name}}) UnmarshalText(text []byte) (err error) {
   	*v, err = Parse(string(text), {{.Name}}Values())
   	return err
   }

   // MarshalText returns v as text, and an error if v isn't one of the constants.
   func (v {{.Name}}) MarshalText() ([]byte, error) {
   	_, err := Parse(v.String(), {{.Name}}Values())
   	return []byte(v.String()), err
   }
   ```

   `encoding/json/v2` uses both. Reading `"acepted"` and writing `State(42)` now
   fail:

   ```text
   json: cannot unmarshal JSON string into Go offer.State: "acepted" is none of
   [unknown open withdrawn accepted declined expired]
   json: cannot marshal from Go offer.State: "State(42)" is none of [unknown open
   withdrawn accepted declined expired]
   ```

8. `Load` sees types, values, and tags. Comments are gone once the program is
   compiled, so this one has to read the source. The syntax is enough here,
   since everything we want is written in the struct itself:

   ```go
   for node := range ast.Preorder(f) {
   	spec, ok := node.(*ast.TypeSpec)
   	if !ok || spec.Name.Name != os.Args[2] {
   		continue
   	}
   	settings, ok := spec.Type.(*ast.StructType)
   	if !ok {
   		log.Fatalf("%s is not a struct", spec.Name)
   	}
   	for _, field := range settings.Fields.List {
   		if err := describe(field); err != nil {
   			log.Fatal(err)
   		}
   	}
   }
   ```

   ```go
   func describe(field *ast.Field) error {
   	if field.Tag == nil {
   		return fmt.Errorf("field %v has no tag", field.Names)
   	}
   	text, err := strconv.Unquote(field.Tag.Value) // the tag with its backquotes
   	if err != nil {
   		return err
   	}
   	tag := reflect.StructTag(text)
   	for line := range strings.Lines(field.Doc.Text()) {
   		fmt.Print("# ", line)
   	}
   	fmt.Printf("%s=%s\n", tag.Get("env"), tag.Get("default"))
   	return nil
   }
   ```

   Parse the file with `parser.ParseComments`, or `Doc` is empty. The output:

   ```text
   # How many couriers are asked at once.
   DISPATCH_OFFER_COURIERS=3
   # How long a courier has to answer. Gloves take longer.
   DISPATCH_OFFER_TTL=45s
   ```

## Chapter 29: Building, shipping and running

The questions are in [chapter 29](./building-shipping-running.md#self-check).

### Self-check

1. Look at the exit code and the logs. If it always ends at ten seconds with
   code 137 and no shutdown log, check for a shell between Docker and the
   program. Even with the signal working, one second won't cover Dispatch's
   five-second drain.
2. A restart can't repair Postgres. If `/healthz` failed with it, every server
   would be restarted at once, again and again, and the database would come back
   to a crowd of new connections. `/readyz` may fail, because that only stops
   traffic.
3. How many requests it got, and how rare a failure you'd care about. If it saw
   100 orders, a bug in one of a thousand had a 90 percent chance to stay
   hidden. You also need to know that somebody compared it with the old version
   at the same hour, and that all kinds of requests reached it.
4. The previous image can't run without the column, so going back is over.
   Forward is what's left: a fix through the normal pipeline, or a flag, if the
   feature with the bug has one. The column should have been dropped weeks
   later, in a release that contained nothing else.
5. The time the platform allows for stopping. The drain, HTTP shutdown, and
   telemetry can now take 35 seconds in total, before counting the pool close.
   With 30 seconds outside, the kernel can kill the process before it finishes
   cleaning up.
6. The migration runs when the new version starts, whatever the flag says, and
   it changes the table for old and new alike. A flag chooses between two paths
   in the code. There is only one table.

### Exercises

1. A container has to exist before you can copy from it, but it doesn't have to
   run:

   ```sh
   docker create --name gobook-copy gobook-dispatch
   docker cp gobook-copy:/dispatchd .
   docker rm gobook-copy
   go version -m dispatchd
   ```

   You find the Go version, every module with its version, and the settings of
   the build, `CGO_ENABLED=0` and `-trimpath` among them. The commit is missing,
   because `.git` wasn't in the build context. In an incident that's the first
   thing you want to know. Tag the image with it, or stamp it as in
   [chapter 14](./releasing-programs.md).

2. The canary gets 12 orders an hour. All of them go well with a probability of
   0.98 to the power of 12, which is 78 percent. For less than 5 percent we need
   `n` with 0.98^n < 0.05, and that is 149 orders, or about twelve and a half
   hours.

3. At the worst moment four servers and three workers are running, so 7 ×
   20 = 140. For blue-green there are ten processes, and 200. Both are above the
   usual 100, before anybody has opened `psql`. A pool of 10 brings the rolling
   deployment to 70, and blue-green then sits at exactly 100, which is too many
   as well.

4. In the order in which they hurt:
   - The token is in the image. Everybody who can pull it can read it, from the
     first push, and deleting the line later doesn't take it out of old images.
     It has to be replaced.
   - `ENTRYPOINT` without brackets starts a shell. At the first deploy the
     program may not get SIGTERM, and open streams are cut.
   - It listens on `127.0.0.1`, because nothing sets `DISPATCH_ADDR`. Nobody can
     connect.
   - `golang:latest` is another compiler and another system next month. The
     build changes on a day when you changed nothing.
   - The final image contains the compiler and the source. It's slow to pull and
     gives a burglar a workshop. It also runs as root.

   The repaired version is our own
   [`Dockerfile`](./code/lessons/shipping/Dockerfile). The token comes from the
   platform when the container starts.

5. The old version must never meet the word, so it has to learn to read it
   before anybody writes it.
   - Release 1 changes the `CHECK` so that it allows `picked_up`, and its code
     treats an order with that status correctly: it's on the way, and its
     courier is busy. It doesn't write the status yet.
   - Release 2 writes it, when release 1 runs everywhere. You can go back to
     release 1, because that can read what release 2 has written.

   The new `CHECK` accepts everything that the old one did. Add it with
   `NOT VALID`, drop the old one in the same transaction, and validate it
   afterward, so that Postgres doesn't read the whole table under the strict
   lock. Mind the partial index `orders_one_per_courier`. It only covers
   `assigned`, so a courier who has picked up an order would count as free. It
   needs a new version, and so does every query that asks for
   `status = 'assigned'`.

6. `gofmt -l` succeeds even when it lists files, so the `&&` always goes on. And
   the exit code of a pipe is that of its last command, and `tee` succeeds as
   long as it can write the file. The last line then reports success for all of
   it.

   ```sh
   set -eu
   unformatted=$(gofmt -l .)
   test -z "$unformatted" || { echo "$unformatted"; exit 1; }
   go test ./... > test.log 2>&1 || { cat test.log; exit 1; }
   ```

   In bash, `set -o pipefail` repairs the pipe as well.

## Chapter 30: One order

The questions are in [chapter 30](./capstone.md#self-check).

### Self-check

1. The lock on the row of the order. If both workers find the order in the same
   moment, the second has to wait for it, and then sees that the order has its
   offers. If somebody removes that lock one day, the schema still refuses a
   second offer to the same courier for the same order, with a `UNIQUE` over the
   two columns.
2. Offer 1 is Wim's. A 409 would have told courier 217 that it exists, and that
   somebody was faster, which is none of her business. Offer 2 is her own, so
   she may know what became of it.
3. The proxy would have stopped sending requests to it. The other servers have
   the same Postgres, so they'd have said the same, and after a few seconds
   there would have been nobody left to answer. Customers would have gotten the
   proxy's error page, also for requests that don't need the locked table.
4. The number of the last event, from Bram's side, and the positions, from
   Postgres. The token in the link told it which order he may see.
5. It's a tool. `go tool staticcheck` compiles and runs it, and none of our
   packages import it. But all of `go.mod` is one list of versions. If a tool
   needs a newer version of a module that the programs also use, the programs
   get it too.

### Exercises

1. The positions of his courier, because everything on the map comes from there:

   ```sql
   SELECT p.id, p.at FROM positions AS p
   JOIN orders AS o ON o.courier_id = p.courier_id
   WHERE o.id = 1048211 ORDER BY p.id DESC LIMIT 3;
   ```

   If the last one is five minutes old, the map is right, and the phone of the
   courier is the problem, or the courier is having a coffee. If the query
   itself hangs, somebody has locked something, as in break 3, and the log has
   the timeouts. If there are fresh positions and the query is fast, Bram has
   lost his stream. Look for a restart around that time, and ask him to reload.

2. From one evening with every request sent twice:

   | Request                   | First answer | Second answer                   |
   | ------------------------- | ------------ | ------------------------------- |
   | Accept an offer           | the order    | the same                        |
   | Deliver an order          | the order    | the same                        |
   | Pay a week that has ended | 320 created  | the same payouts, 0 created     |
   | Add an order              | the order    | 409, order already exists       |
   | Send offers               | the offers   | 409, as long as offers are open |
   | Start a shift             | the shift    | 409, courier is already on duty |
   | End a shift               | the shift    | 404, no such open shift         |
   | Sign out                  | 204          | 401, sign in first              |
   | Sign in                   | a token      | another token                   |
   | Send a position           | 204          | 204, and a second row           |

   A phone may repeat the first three blindly. It may repeat the next five too,
   if it reads the error as "that has already happened". Be careful with ending
   a shift: 404 is also the answer for a shift that never existed.

   The last two do it again without a word. A second position costs a row and
   shows Wim standing still for a moment, which is harmless. A second token is
   less so. It's valid for twelve hours, and the phone that never saw the first
   one can't sign out of it.

3. `$((last + 1))`. The header means "this is the last one I saw", and the
   server sends what comes after it. The script claims to have seen one more
   than it has, so at each restart it skips the first new position. We let the
   script and a repaired one follow the same order across a restart:

   ```text
   in the table: 61 62 63 64
   broken: 61 63 64
   repaired: 61 62 63 64
   ```

   It only happens "now and then" because the stream has to break for it, and
   because a dot that jumps a little further looks like a fast courier.

   The second bug hides behind the first. If a connection ends without any
   position, `last` becomes empty, and the script starts from the beginning. The
   usual reason is a server that isn't back yet and refuses the connection. Then
   you see everything twice, and the first bug doesn't show. Both repairs:

   ```sh
   curl -sN -H "Last-Event-ID: $last" "$track/events" >part.txt
   new=$(sed -n 's/^id: //p' part.txt | tail -1)
   last=${new:-$last}
   ```

4. The two questions have been swapped. At 18:40:00 the server gets its
   `SIGTERM`, and `/readyz` says 503. That was meant for the proxy, but the
   supervisor reads it, and kills the server at once. Every request in progress
   is cut off, and every map freezes. The proxy asks `/healthz`, got a good
   answer a moment ago, and goes on sending customers to a closed port until its
   next check.

   It gets worse without a deploy. If Postgres is unreachable for a minute and
   `/readyz` checks it, every server is restarted, and restarted again, and none
   of that repairs Postgres.

   The repair is to give each its own question. The proxy asks `/readyz`,
   "should I send you somebody?" The supervisor asks `/healthz`, "are you still
   there?", and only restarts a server that has failed several times in a row.
   And the drain has to last longer than the proxy takes to notice.

5. Keep a few connections back, for a migration and a person with `psql`. With
   four kept back, 36 are left for five processes, so each can have 7.

   During the deploy there are six processes for a while, four servers and two
   workers, and 6 × 7 is 42. So it's 6 each. If the workers are replaced in the
   same minute, there can be a seventh, and then it's 5. Calculate with the
   worst minute, because that's when you'll be watching something else.

   The pools needn't be equal. A worker does one thing at a time and is content
   with 2. That leaves 36 − 3 × 2 = 30 for four servers, 7 each, even with the
   third worker of a deploy. If that's too few, measure how long requests wait
   for a connection before you ask Postgres for more.

6. We ran it. On Tuesday, a minute after three offers went out:

   ```text
   "msg":"offers expired","count":3
   ```

   By its clock the offers were a day old. It can't send new ones, because every
   position is also a day old, and a courier who hasn't been seen for ten
   minutes doesn't count. So every offer dies within a second.

   The other worker does what it should, and asks the next three. After twenty
   seconds it has asked all sixty couriers on duty, and nobody is asked twice.
   So the order stays on the counter, even after you've stopped the worker with
   the wrong clock.

   The payouts are quiet until Sunday, and then it's worse:

   ```text
   "msg":"week paid","week":"2027-01-11","created":319
   ```

   It's Monday for this worker, so the week is over, and it pays 319 couriers
   for a week that has some hours left. What they deliver on Sunday evening is
   lost. The right payday comes, finds that they have a row for this week, and
   skips them. The key that protects us from paying twice now protects the wrong
   number. Wim, who hadn't delivered anything yet, is the only one who gets his
   money.

   Every rule that compares a stored time with "now" trusts the clock of the
   machine it runs on: offers that expire, positions that are too old, sessions,
   and the end of a week. For the first and the last we'd ask Postgres, with
   `clock_timestamp()` in the statement that decides. (`now()` is the time at
   which the transaction began, and it may have waited for a lock since.) All
   processes then share one clock, and if it's wrong, they are at least wrong
   together. The price is that tests can't hand in a time so easily, and a
   compromise is to pass our own time, and to refuse to start when it's more
   than a few seconds away from the database's.
