---
title: Profiling and performance
summary:
  Three days of tuning that nobody noticed, the profiles that found the real
  delay, and how to tell when a Go program is fast enough.
type: open
status: reviewed
tags: [go, performance, profiling]
last-verified: 2026-12-30
chapter: 27
terms:
  Amdahl's law: "#three-days-on-the-wrong-function"
  execution trace: "#working-or-waiting"
  CPU profile: "#nearly-all-of-it-in-one-loop"
  flat: "#nearly-all-of-it-in-one-loop"
  cumulative: "#nearly-all-of-it-in-one-loop"
  flame graph: "#the-benchmark-had-learned-the-track"
  allocation profile: "#many-small-strings-and-where-we-stopped"
  bounds check: "#what-the-loop-pays-at-every-corner"
  profile-guided optimization: "#the-compiler-can-read-a-profile-too"
  memory limit: "#two-settings-and-then-stop"
  block profile: "#goroutines-that-stand-in-line"
  mutex profile: "#goroutines-that-stand-in-line"
---

# Profiling and performance

## TL;DR

- Write down a target and measure the whole request before you suspect a part of
  it. A function with one percent of the time can't win you more than one
  percent.
- Find out whether the program works or waits. A CPU profile shows only work. An
  execution trace shows the waiting, which in a service is usually for a
  database or a network.
- After each repair, profile again. The shares have moved, and so has the
  answer.
- Take profiles on the system you run on, and give benchmarks varied input. In
  this chapter one of each is wrong.
- Fewer round trips come first, then a better algorithm, then fewer allocations.
  Memory layout, PGO, and the garbage collector are for what is left. Stop when
  you've reached the target.

## Three days on the wrong function

Nadia Rahman closes the books, and in January the tax adviser wants a line for
every delivery to a business in the past year: order, time, courier, kilometers,
euros. That's about one delivery in six. A small internal server writes the
statement. Nadia's accounting program fetches it over HTTP and gives up after
three seconds. In December she had tried it with one week, 2,300 deliveries, and
it took 2.4 seconds. On Monday 4 January she asked for the whole of 2026, about
120,000 deliveries. That takes 4.3, so the import failed.

Ines wrote the server, and she knew the reason before she had opened the file.
Every delivery has 24 positions from the courier's phone. The program measures
the 23 stretches between them, and it does so on a round earth:

```go
func onSphere(a, b Point) float64 {
	const radius, radians = 6_371_000, math.Pi / 180
	north := math.Sin((b.Lat - a.Lat) * radians / 2)
	east := math.Sin((b.Lng - a.Lng) * radians / 2)
	h := north*north +
		math.Cos(a.Lat*radians)*math.Cos(b.Lat*radians)*east*east
	return 2 * radius * math.Asin(math.Sqrt(h))
}
```

Two sines, two cosines, an arcsine, and a square root, close to three million
times. Anyone would suspect that. A city is flat enough for a tax adviser, so
she wrote `onFlat`, which needs one cosine. She spent a day on a test that the
two agree to a tenth of a percent, and most of another on explaining to Nadia
why the earth had changed. The benchmark was worth it:

```text
        │    round    │                flat                 │
        │   sec/op    │   sec/op     vs base                │
one       372.7n ± 1%   119.8n ± 1%  -67.84% (p=0.000 n=10)
```

From 373 nanoseconds per track to 120, which is three times as fast. She
deployed it on Thursday morning. The statement took 4.2 seconds, and the import
failed.

Her own benchmark could have told her on Monday. At 373 nanoseconds per track,
120,000 tracks take 45 milliseconds. Nadia waits 4,260, so the round earth is
about one percent of it. If the function cost nothing at all, she'd still wait
4.2 seconds. This is _Amdahl's law_: the most you can win by improving a part is
the share that the part had. For a part with share $p$ that becomes $s$ times
faster, the whole becomes

$$\frac{1}{(1 - p) + p / s}$$

times faster. With $p = 0.01$ you may put any number you like into $s$. The
answer stays below 1.011.

Donald Knuth is quoted on premature optimization more often than he's read. The
famous words are half a sentence. The other half says to forget small
efficiencies about 97 percent of the time, and the next sentence says not to
pass up the critical 3. To find those he wants a measurement, because
programmers who got one kept learning that their guesses had been wrong.[^knuth]
That was in 1974. Ines guessed in 2027, on a much better laptop.

On Friday she started again, with the editor closed. She wrote down a number
first. The import breaks at three seconds, the server has other work to do, and
there will be more deliveries next year. So the statement has to come in under
one second on her machine. Without that line you can't tell when you're done,
and you will find something to tune for as long as they let you.

Then she measured the complaint itself, from the outside, the way Nadia's
program meets it. You can do the same from `code/lessons`, with
[`statementd`](./code/lessons/profiling/statementd/main.go) in one terminal and
the courier [`register`](./code/lessons/profiling/register/main.go) it depends
on in another. The register is a stand-in that takes six milliseconds for each
answer.

```sh
go run ./profiling/register
go run ./profiling/statementd
curl -f -s -o year.csv -w '%{time_total}\n' localhost:8127/v0/statement
```

```text
4.263865
```

The server keeps every version we'll meet, from `/v0` as it went live to `/v5`.
Times in this chapter are from an Apple M4 Pro with macOS and Go 1.27.5, on at
most four cores.

The profiles of `statementd` are from Linux, in a container with four CPUs on
the same machine. You'll see why in a moment. If you follow along on a Mac,
yours will look different, and from version 3 on they'll be useless. This starts
both programs in such a container:

```sh
GOOS=linux CGO_ENABLED=0 go build -o /tmp/gobook-27/ \
  ./profiling/register ./profiling/statementd
docker run -d --rm --name gobook-27 --cpus=4 -v /tmp/gobook-27:/b \
  alpine:3.23 sh -c '/b/register & /b/statementd'
```

`docker exec gobook-27 wget -q -O /b/cpu.pprof` then takes the place of
`curl -s -o cpu.pprof`, with `http://127.0.0.1:8127` in the address, and the
file appears in `/tmp/gobook-27`. `docker rm -f gobook-27` ends it all.

## Working or waiting

A request that takes four seconds can be computing for four seconds, or it can
be standing somewhere with its hands in its pockets. The two need different
tools, so find out which one you have before you pick. `net/http/pprof` answers
it with one number that most people scroll past. Ask for five seconds of CPU
profile, and send the request from another terminal in the meantime:

```sh
curl -s -o cpu.pprof 'localhost:8127/debug/pprof/profile?seconds=5'
go tool pprof -top cpu.pprof
```

```text
File: statementd
Type: cpu
Duration: 5s, Total samples = 1.98s (39.57%)
```

Never mind the list of functions below it for now. In five seconds the whole
program used two seconds of CPU time. The request took more than four, and it
was the only one. A CPU profile records what runs, and it leaves out time spent
asleep or waiting for a network.[^diagnostics] So more than half of Nadia's wait
isn't in this file at all, and no amount of staring at it will help.

There had been a hint in December. A week has one fiftieth of the deliveries of
a year, and it took more than half as long. Whatever filled those 2.4 seconds
didn't care about deliveries.

For the missing part you want the _execution trace_ from
[chapter 20](./logs-metrics-traces.md). A CPU profile takes a sample now and
then, and a trace writes down every time a goroutine starts, stops, or blocks.
It costs 1 to 2 percent of the CPU for many programs[^traces] and produces a lot
of data, so record seconds. This one is of a request to `/v1`, which waits in
the same way:

```sh
curl -s -o trace.out 'localhost:8127/debug/pprof/trace?seconds=5'
go tool trace trace.out
```

The second command opens a browser with a timeline of every goroutine. Look at
it once, because the picture of a request that does nothing in 320 small pieces
stays with you. To answer a question, though, the same tool can add the waiting
up into a profile:

```sh
go tool trace -pprof=sync trace.out > sync.pprof
go tool pprof -top -cum -focus=askEach sync.pprof
```

```text
      flat  flat%   sum%        cum   cum%
         0     0%     0%      2.48s 13.10%  .../profiling.RemoteRegister.Name
         0     0%     0%      2.48s 13.10%  .../profiling.RemoteRegister.get
...
         0     0%     0%      2.48s 13.10%  .../profiling.askEach
...
         0     0%     0%      2.48s 13.09%  net/http.(*persistConn).roundTrip
     2.48s 13.09% 13.09%      2.48s 13.09%  runtime.selectgo
```

The column to read is `cum`. Our function `askEach` stood still for 2.48
seconds, all of it inside `RemoteRegister.Name`. The percentage is of no use
here, because the trace also counts goroutines that wait for a living, such as
the one that records the trace.

You might have asked for `-pprof=net`, since this is a network call. We did, and
found those 2.48 seconds under a function of `net/http` that nobody had called.
The HTTP client reads each answer in a goroutine of its own, and ours waits for
it at a `select`. If a wait seems to be missing, look for it under another
reason.

Here is the code that waits:

```go
name, ok := names[d.Courier]
if !ok {
	var err error
	if name, err = r.Name(ctx, d.Courier); err != nil {
		return err
	}
	names[d.Courier] = name
}
```

It's decent code. Ines saw at the time that 120,000 questions would be too many
and kept the answers in a map, so only 320 are left, one per courier. Each takes
a little under eight milliseconds, and they're asked one after the other. The
map is also why nobody looked here again. It looks optimized.

```text A bar for one request of 4.3 seconds: 2.4 seconds of questions to the register, 1.8 seconds of computing, and at the end a sliver for the round earth
one request, 4.3 seconds
┌────────────────────────────────────────────┬───────────────────────────────┬─┐
│ 320 questions to the register, one by one  │ computing something           │ │
│ 2.4 s                                      │ 1.8 s                         │ │
└────────────────────────────────────────────┴───────────────────────────────┴─┘
                                                        the round earth ────> ↑
```

_Figure: The function that Ines tuned for three days is a sliver on the right,
and the CPU profile can't show the largest block at all._

The register can also send everybody at once. One question replaces 320:

```go
names, err := r.All(ctx)
if err != nil {
	return err
}
```

That is version 2, and it answers in 1.80 seconds. We could have asked the 320
questions concurrently, with a limit, as in
[chapter 10](./context-and-patterns.md). It would have been faster too, and the
register would have had to answer them all.

This is why you look at the database and the network before anything else. A
round trip to the register costs nearly eight milliseconds. In the time of one
of them, this program computes the distances of 18,000 deliveries. The profile
of a service that answers from Postgres nearly always shows a program with
little to do, and the repair is usually one query instead of many, an index, or
fewer rows. [Chapter 18](./databases.md) has those. Turn to the CPU when the
round trips are counted and the time is still not explained.

At 1.8 seconds Nadia's import works on this laptop. It's over the target, and
now all of it is ours.

## The laptop that blamed the network

What does it compute for 1.8 seconds? Ines profiled version 2 on her Mac, and
sorted it by the functions that were running:

```text
Duration: 5.06s, Total samples = 1.75s (34.60%)
      flat  flat%   sum%        cum   cum%
     1.11s 63.43% 63.43%      1.11s 63.43%  slices.Index[...]
     0.61s 34.86% 98.29%      0.61s 34.86%  syscall.rawsyscalln
     0.01s  0.57% 98.86%      0.01s  0.57%  runtime.acquirem
```

The second line is a third of the time, and it says that the program is busy
handing its output to the operating system. That's an invitation to spend
another three days, this time on buffers. But the file has 5.8 megabytes. A
laptop that needs 0.6 seconds to pass 5.8 megabytes to itself has other
problems.

So she took the same profile of the same program on Linux, in the container from
the start of this chapter:

```text
Duration: 3.01s, Total samples = 1.88s (62.45%)
      flat  flat%   sum%        cum   cum%
     1.81s 96.28% 96.28%      1.82s 96.81%  slices.Index[...]
     0.01s  0.53% 96.81%      0.01s  0.53%  csv.(*Writer).fieldNeedsQuotes
     0.01s  0.53% 97.34%      0.01s  0.53%  .../syscall/linux.Syscall6
```

The writing is gone. Both runs took the same 1.8 seconds, so the profile from
the Mac is wrong. A profiler depends on the operating system to interrupt the
program at a fair moment. On macOS, too many of those interruptions land in
short system calls. The Go issue about it has been open since January
2023.[^mac] The total is about right. The split isn't, for a program that mixes
computing with many small writes. It gets worse as the computing shrinks. For
version 3, the Mac gave 83 percent to the writing in one run and 91 in another.
`math.hypot` was missing from the first list and had 1 percent in the second.
You'll see in a moment what happened when we replaced that function.

Take CPU profiles on the system the program runs on. If you must take one on a
Mac, distrust any line that says `syscall`. And hold every profile against one
fact you know from elsewhere, like the size of a file, before you act on it.

## Nearly all of it in one loop

A _CPU profile_ is a pile of samples. While it runs, the operating system
interrupts the program about 100 times for each second of CPU time it uses, and
the runtime notes the stack it finds.[^hz] The 1.81 seconds above are 181 notes
that all say `slices.Index`. That is how rough it is. A function with 0.02
seconds was seen twice, and it may be missing tomorrow.

Two numbers belong to each function. _Flat_ is the time in its own code.
_Cumulative_, or `cum`, adds the functions it called.[^pprofdoc] High and flat
means that this code is slow. High `cum` with little `flat` means a caller, and
the interesting part is further down or, very often, the fact that it calls at
all.

`slices.Index` belongs to the standard library, and we aren't going to improve
it. So ask who sent us there. `-list` prints a function of ours with the time in
front of each line, here with the empty lines cut:

```sh
go tool pprof -list 'StatementV2' cpu.pprof
```

```text
         .          .     77:	var seen []int
         .          .     78:	for _, d := range year {
         .      1.82s     79:		if slices.Contains(seen, d.Order) {
         .          .     80:			continue // the phone reported it twice
         .          .     81:		}
         .          .     82:		seen = append(seen, d.Order)
         .       60ms     83:		if err := out.Write(row(...)); err != nil {
```

When a phone loses its connection, it sometimes reports a delivery again, and
the statement must not pay twice. So for every delivery the loop walks through
all orders it has already written. In the week from December that was at most
2,300 numbers, and nobody would have noticed. By the end of a year it's 120,000,
once per line. That adds up to 7.2 billion comparisons, at four per nanosecond.
The loop is excellent. We ask it too much.

```chart
type: line
title: Time for the statement, by number of deliveries
subtitle: Without the network, median of three runs
unit: " ms"
xLabel: Thousands of deliveries, doubling at each step
labels: ["15", "30", "60", "120"]
series:
  - name: Search the list
    values: [38.2, 131.6, 482.3, 1826]
  - name: Look in a map
    values: [10.8, 21.7, 43.2, 88]
source: "`BenchmarkGrowth` in `code/lessons/profiling`."
```

_Figure: Twice the deliveries cost the map twice the time and the list nearly
four times, so the list was fine for exactly as long as we tested it._

This is the kind of slowness worth finding, because it gets worse on its own.
The repair changes three lines:

```go
seen := make(map[int]bool, len(year))
for _, d := range year {
	if seen[d.Order] {
		continue // the phone reported it twice
	}
	seen[d.Order] = true
```

Version 3 answers in 0.12 seconds. We're at an eighth of the target. A sensible
person merges this, tells Nadia, and goes home, and that is what Ines did.

## The benchmark had learned the track

On Monday she took one more profile. You do that after every repair, because the
shares have changed. What was a sliver of four seconds could be half of what is
left, and it was:

```text A flame graph of version 3 hanging from the top: lookUp 98 percent, below it flatKm 54, row 29, and the CSV writer, and at the bottom math.Hypot with 44 percent
│lookUp  98%                                                                 │
│flatKm  54%                              │row  29%              │csv.Write  │
│onFlat  53%                              │Sprintf  │Format │    │           │
│math.Hypot  44%                  │cos 6% │
```

_Figure: Version 3, from the caller at the top to the callees below. The wider a
box, the more samples it has, and more than half are in the distance again._

That's a _flame graph_, or an icicle if it hangs from the top as it does here.
Width is the share of samples. Left to right means nothing, and in particular it
isn't time.[^flame] Look for a wide box with little below it. You get a real
one, in color and with a search field, from
`go tool pprof -http=localhost:8080 cpu.pprof`. Since Go 1.26 it's the page that
opens first.[^web]

So the distance has 54 percent, and `math.hypot` alone has 44. This is the flat,
cheap one. By her own benchmark it takes 120 nanoseconds per track, or 14
milliseconds for the year. The profile gives it about 50 per request. One of the
two is wrong again, and this time it isn't the profile.

Her benchmark measured one track. It ran over the same 23 stretches a few
million times. A CPU guesses the outcome of every branch before it knows it, and
a processor that has seen the same track a million times guesses very well, as
it did with the sort in [chapter 22](./fuzzing-benchmarks-synctest.md). So she
gave it ten thousand different ones, `all` below, and ran it again:

```text
        │    round    │                flat                 │
        │   sec/op    │   sec/op     vs base                │
one       372.7n ± 1%   119.8n ± 1%  -67.84% (p=0.000 n=10)
all       451.5n ± 0%   425.3n ± 2%   -5.80% (p=0.000 n=10)
```

Three days of work, for six percent of one percent. And 425 nanoseconds for
120,000 deliveries are 51 milliseconds, so the profile was right.

The profile even shows the branch. `math.Hypot` takes care that enormous numbers
don't overflow, and for that it first puts the larger side in front:

```text
         .          .     36:	if p < q {
         .          .     37:		p, q = q, p
         .          .     38:	}
     820ms      830ms     39:	if p == 0 {
         .          .     40:		return 0
         .          .     41:	}
```

Whether a courier rides more to the north or more to the east is a coin toss.
The CPU guesses wrong often, and each time it throws away work it had already
done. We checked that with two copies of the function, over the same ten
thousand tracks. With the `if` a track takes 472 nanoseconds, and with `max` and
`min` in its place 114. That's `BenchmarkHypot` in the lesson.

This is the version for arm64. On amd64 `math.Hypot` is written in assembly,
which picks the larger side without a branch.[^hypot] We haven't measured it
there, and you may find nothing to repair.

The samples pile up on the line after the branch. A sample lands where the
program got to, so when `-list` blames a harmless line, look at the one above.

No courier covers a distance that overflows. So the last line of the function
can be the one from school:

```go
return math.Sqrt(north*north + east*east)
```

That takes 91 nanoseconds on all ten thousand tracks, and it wouldn't have been
possible on a round earth, so the three days did buy something. The statement is
down from 0.118 seconds to 0.073, on the Mac whose profile hardly knew the
function. This is version 4. It took five minutes and it's no longer than
before, which is the only reason she kept it. We were done on Friday.

Feed your benchmarks varied data from the real program, and when a benchmark and
a profile disagree, suspect the smaller world. Chapter 22 also explains
`benchstat`, which printed these tables. Where it prints a `~`, there is no
result.[^benchstat]

## Many small strings, and where we stopped

Version 4 spends about half its time in `row`, which turns a delivery into five
strings. The CPU profile hints at why, with `mallocgc` and `slicebytetostring`
near the top. For the whole story there's the _allocation profile_. It counts
what was allocated, whether it still lives or not, while the `heap` profile
shows what lives. With `seconds` you get the difference over a period, here over
twenty requests:

```sh
curl -s -o allocs.pprof 'localhost:8127/debug/pprof/allocs?seconds=4'
go tool pprof -sample_index=alloc_objects -top allocs.pprof
```

```text
      flat  flat%   sum%        cum   cum%
   4056850 53.83% 53.83%    7497555 99.49%  .../profiling.row
   1703975 22.61% 76.44%    1703975 22.61%  time.Time.Format
   1179666 15.65% 92.09%    1179666 15.65%  fmt.Sprintf
    557064  7.39% 99.49%     557064  7.39%  fmt.Sprint
```

Choose the question with `-sample_index`. `alloc_objects` counts allocations and
`alloc_space` counts bytes, and they can name different culprits. In bytes, a
fifth belongs to `make(map[int]bool, len(year))`, which is about 500 allocations
per request and doesn't show up here at all.

The counts are estimates, scaled up from one sample for about every 512
kilobytes.[^memrate] And they're too low here. Twenty requests write 2.4 million
lines, and seven allocations for each would be 16.8 million. The runtime packs
tiny objects into shared blocks of 16 bytes, and most of them never reach the
profiler.[^tiny] Trust the shares, and take the count from a benchmark.

That says seven for every line of the file: a slice of five strings, the
strings, and the numbers that `fmt` packs into interfaces. The repair is to stop
making strings. Everything ends up in one output buffer anyway, so write it
there directly:

```go
line := out.AvailableBuffer()
line = strconv.AppendInt(line, int64(d.Order), 10)
line = append(line, ',')
line = d.At.AppendFormat(line, time.DateTime)
line = append(line, ',')
line = append(line, names[d.Courier]...)
line = append(line, ',')
line = strconv.AppendFloat(line, mapKm(d.Track), 'f', 1, 64)
line = append(line, ',')
line = appendEuros(line, d.Cents)
line = append(line, '\n')
if _, err := out.Write(line); err != nil {
	return fmt.Errorf("writing order %d: %w", d.Order, err)
}
```

`AvailableBuffer` (Go 1.18) hands out the free end of a `bufio.Writer`, so the
line is built in the place where it'd be copied to. `strconv` has `Append`
functions beside the common `Format` ones, and they return the longer slice,
like `append`. This is version 5. It allocates 2,273 times instead of 839,000,
and it takes 0.036 seconds instead of 0.073.

| Version | What changed                      | Time    |
| ------- | --------------------------------- | ------- |
| 0       | as it went live                   | 4.26 s  |
| 1       | the earth is flat                 | 4.24 s  |
| 2       | one question for all names        | 1.80 s  |
| 3       | a map for the orders already seen | 0.118 s |
| 4       | a square root for `math.Hypot`    | 0.073 s |
| 5       | one buffer, no strings on the way | 0.036 s |

Version 5 is twice as fast, and we didn't merge it. The target was a second.
Nadia fetches this file once a year, and she won't notice 37 milliseconds. What
we'd notice is thirty lines in place of three, and our own quoting of CSV, for
the first courier with a comma in his name. If the same loop ran for every
request of `dispatchd`, we'd merge it the same day.

That profile has three more things in it, and there will be three after those.
You stop at the target, or you don't stop.

The small habits of version 5 are worth knowing for the loops where they count.
On the way from a number to text, each step does less:

```text
          │     fmt     │               format                │
          │   sec/op    │   sec/op     vs base                │
Decimal-4   41.91n ± 1%   19.09n ± 2%  -54.44% (p=0.000 n=10)

          │     fmt     │               append                │
          │   sec/op    │   sec/op     vs base                │
Decimal-4   41.91n ± 1%   12.10n ± 1%  -71.13% (p=0.000 n=10)
```

These are `fmt.Sprintf("%.1f", km)`, `strconv.FormatFloat`, and
`strconv.AppendFloat` into a buffer that is used again.

Converting a constant string to `[]byte` once, before the loop, is the same kind
of saving, 2 nanoseconds per write where it was 7. So is a capacity for a slice
or map whose size you know. Uber's style guide keeps all three for the hot
path.[^uber] We'd always give the capacity, which costs nothing to read. The
others wait for a profile that names the line. The same goes for things people
avoid because they've heard they're slow, such as generic functions, iterators,
or a log call.

A `sync.Pool` comes last. It can pay when many short requests each need a large
buffer. [Chapter 9](./sync-and-memory-model.md) put one in, measured it, and
took it out again.

## What the loop pays at every corner

Some loops really are hot. Leyla, who decides what gets built, wants a map of
where couriers ride. It has 40 zones, sliders for the weekday and the hour, and
numbers that follow the slider. The deliveries in Nadia's statement are enough
for a first version. That means 2.88 million positions, each tested against
zones until one contains it, every time her mouse rests. A second is too long
for that. Half a second she can live with.

A zone is a list of 200 corners. A point is inside if a line from it to the east
crosses the border an odd number of times, so the first version walks all
corners of all zones up to the right one. It takes 3,065 nanoseconds per
position, which makes nearly nine seconds for the map.

The first thing to do about a hot loop is to not enter it. Most zones are
nowhere near the point, and a rectangle around each one says so in four
comparisons:

```go
func (z *zoneV2) covers(p *Point) bool {
	return z.holds(*p) && countEdges(z.corners, *p)
}
```

That brings it to 208 nanoseconds, fifteen times less, and the map to 0.6
seconds. Look for ideas like this one first, because the compiler can't have
them for you.

### An allocation that was nearly free

`go test -bench` reports one allocation of 16 bytes for every position, which is
46 megabytes of garbage per map. Nothing here looks like an allocation:

```go
type coverer interface{ covers(p *Point) bool }

func findCoverer(areas []coverer, p Point) int {
	for i, area := range areas {
		if area.covers(&p) {
			return i
		}
	}
	return -1
}
```

[Chapter 26](./inside-go.md) explained escape analysis. Here you read its
verdict, and `-m=2` adds the reasons:

```sh
go build -gcflags=-m=2 ./profiling
```

```text
zones.go:53:35: p escapes to heap in findCoverer:
zones.go:53:35:   flow: {heap} ← &p:
zones.go:53:35:     from &p (address-of) at zones.go:55:18
zones.go:53:35:     from area.covers(&p) (call parameter) at zones.go:55:17
...
zones.go:53:35: moved to heap: p
```

Read it from the bottom. `p` moved to the heap, because its address goes into
the call `area.covers`. That is a call through an interface, so the compiler
doesn't know which method will run. One of them might keep the pointer, and it
has to assume the worst. Take the `Point` by value, and there's nothing to keep:

```go
type Area interface{ Contains(p Point) bool }
```

The allocation is gone. This is what it did for the time:

```text
       │      2      │               3               │
       │   sec/op    │   sec/op     vs base          │
Find-4   208.2n ± 2%   208.8n ± 0%  ~ (p=0.146 n=10)
```

We'd have bet on this one. But the runtime is very quick with small objects that
hold no pointers. We keep the version by value, because it's simpler and spares
the collector 46 megabytes.

### Four instructions fewer

[`ridemap`](./code/lessons/profiling/ridemap/main.go) draws the whole map, with
the last of the versions in this section. It makes no system calls while it
counts, so a Mac can profile it. We took ten profiles, and they put between 53
and 70 percent of the time into the walk around the border. The map took the
same time in all ten, to within two percent. One profile is one draw, so take a
second before you quote a percentage. The walk is the place to look:

```go
last := len(corners) - 1
for i := range corners {
	if crosses(p, corners[i].Point, corners[last].Point) {
		inside = !inside
	}
	last = i
}
```

What you can see in the machine code is a _bounds check_. Go panics when an
index is outside the slice, so something must compare the two. `-S` prints the
assembly with line numbers. These are the instructions for `corners[last]`, on
arm64:

```sh
go build -gcflags=-S ./profiling
```

```text
(zones.go:72)	CMP	R2, R3
(zones.go:72)	BHS	236
(zones.go:72)	LSL	$6, R3, R5
(zones.go:72)	SUB	R3<<3, R5, R3
```

`R3` is `last` and `R2` is the length. If the index is too high, jump to the
panic at 236. The other two multiply the index by 56, the size of a corner,
because 64 minus 8 is cheaper than a multiplication. Go's assembler has its own
notation, and the guide to it is short.[^asm]

There is no check for `corners[i]`, because `range` proves that `i` fits. For
`last` the compiler has no proof. You can ask it for a list of what's left:

```sh
go build -gcflags=-d=ssa/check_bce/debug=1 ./profiling
```

```text
...
profiling/zones.go:72:42: Found IsInBounds
...
```

That's the line for `countEdges`, and there are more. The way out is to need no
index. Carry the corner along instead of its number. A zone without corners has
already been sent away at this point:

```go
last := corners[len(corners)-1].Point
for i := range corners {
	corner := corners[i].Point
	if crosses(p, corner, last) {
		inside = !inside
	}
	last = corner
}
```

That took 8.5 percent off, from 209 nanoseconds to 191. It's worth having in
this loop, and the new version reads no worse. In ordinary code leave the checks
alone.

### Fifty-six bytes to read sixteen

A corner comes from the city's survey, and it brings its history:

```go
type Corner struct {
	Point              // 16 bytes
	Street   string    // 16 bytes
	Surveyed time.Time // 24 bytes
}
```

```text Two slices in memory: a corner takes 56 bytes, of which the loop reads the first 16, and a point takes exactly those 16
[]Corner   │lat lng│street │surveyed   │lat lng│street │surveyed   │lat lng│...
           │═══════│       │           │═══════│       │           │═══════│
           0       16      32          56      72      88          112

[]Point    │lat lng│lat lng│lat lng│lat lng│lat lng│lat lng│lat lng│lat lng│...
           │═══════│═══════│═══════│═══════│═══════│═══════│═══════│═══════│
           0       16      32      48      64      80      96      112
```

_Figure: The loop reads the marked bytes. In a slice of corners, seven of every
ten bytes are carried past it for nothing._

Memory arrives in the cache in blocks, whole or not at all. The first 112 bytes
of the upper slice bring the loop two points, and those of the lower bring
seven. The border of one zone takes 11 kilobytes as corners and 3 as points, and
the loop wants only the points. So `NewZone` copies them out once:

```go
type Zone struct {
	box
	border []Point
}
```

That is another 18 percent, from 191 to 156. The more fields a struct collects
over the years, the more a loop over a slice of them pays for the ones it
doesn't use.

| Version | What changed                 | Per position |
| ------- | ---------------------------- | ------------ |
| 1       | walks every corner           | 3,065 ns     |
| 2       | a rectangle around each zone | 208 ns       |
| 3       | no pointer, no allocation    | 209 ns       |
| 4       | no bounds check              | 191 ns       |
| 5       | only the places              | 156 ns       |

The whole map takes 0.46 seconds now, and Leyla has her slider. If she wants
more, the next step is to test several corners with one instruction. The CPU
offers that. Go 1.27 has it only as an experiment, which you switch on with
`GOEXPERIMENT=simd` when you build.[^simd]

> [!NOTE]
> Go 1.28: in the draft release notes this is no longer an experiment. The
> package `simd` is expected to work on vectors of whatever width the machine
> has, with `simd/archsimd` beside it for one architecture.[^go128]

## The compiler can read a profile too

The compiler has to guess which calls are hot, and you have a file that says so.
In _profile-guided optimization_ (Go 1.21), PGO for short, you give it that
file.[^pgo]

```sh
go run ./profiling/ridemap -cpuprofile ride.pprof
go build -pgo=ride.pprof -gcflags=example.com/lessons/profiling=-m \
  ./profiling/ridemap
```

```text
...
zones.go:112:19: PGO devirtualizing interface call area.Contains to
  (*Zone).Contains
zones.go:172:6: can inline (*Zone).surrounds
zones.go:170:6: can inline (*Zone).Contains
...
```

Two things happened. In the profile `area.Contains` ends up in `*Zone`, so the
compiler tests for that type first and calls the method directly. It keeps the
ordinary call for any other type.

The second is about _inlining_, which copies a small function into its callers.
The compiler decides by a budget: every operation has a cost, and a function
above 80 stays out. Without the profile, `-m=2` says
`cannot inline (*Zone).Contains: ... cost 93 exceeds budget 80`. On a hot path
the budget is 2,000.[^inline]

```text
                │    plain    │                pgo                  │
                │   sec/op    │   sec/op     vs base                │
RideMap-4         47.15m ± 0%   45.30m ± 0%  -3.92% (p=0.002 n=10)
Statement/v=4-4   47.31m ± 1%   44.66m ± 1%  -5.60% (p=0.000 n=10)
```

The second line is the statement, built with the CPU profile of its server.
That's four percent and six, for no change in the code. Both rows are benchmarks
that write to nowhere, so a server with a network behind it will gain less.

For a service, you don't pass a flag. Save a CPU profile from production as
`default.pgo` next to `main.go`, and commit it. `go build` finds it there. The
Go documentation reports 2 to 14 percent for a set of representative programs,
as of Go 1.22.[^pgo] `go version -m` on the binary tells you afterward whether
it was used, in a line with `-pgo=`.

Take that profile from real traffic. A microbenchmark covers a small part of the
program, so it gives the compiler little to go on. An older profile still helps
after most edits, but functions that you rename or move lose their part of it.
So collect a new one regularly.[^pgo]

PGO costs you a file, and here it was worth about 5 percent. A map in place of a
list was worth 93, so do that kind of work first.

## Two settings, and then stop

You have a service in a container, and somebody asks whether Go is "tuned". Most
services need two settings: `GOMEMLIMIT`, and a limit on the connections to the
database. The rest is for the day a measurement sends you here. Work in this
order:

1. Print what the runtime sees when the program starts, and compare it with the
   limits of the container.
2. Set the memory limit, so that a peak doesn't kill you.
3. Check that Go knows the CPU limit. That's usually a line in `go.mod`.
4. Limit what your own code does at once.
5. Only then look at `GOGC`, and only if a profile shows the collector.

Change one thing at a time under the same load, and watch the slow requests, the
memory of the process, and how often the kernel stops it. When those are where
you need them, you're done.

For the first step, [`tuning.go`](./code/libs/tuning/tuning.go) asks the runtime
itself. `runtime.GOMAXPROCS(0)` and `debug.SetMemoryLimit(-1)` change nothing
and return the current value. We ran it with 1.5 CPUs and 256 MB, on a machine
where the container sees twelve. From `code/libs`:

```sh
GOOS=linux CGO_ENABLED=0 go build -o /tmp/gobook-27/ ./tuning/...
docker run --rm --cpus=1.5 --memory=256m --memory-swap=256m \
  -v /tmp/gobook-27:/b alpine:3.23 /b/plain
```

| Program                                      | `GOMAXPROCS` | Memory limit |
| -------------------------------------------- | ------------ | ------------ |
| `go 1.24` in `go.mod`                        | 12           | none         |
| the same, with the two `GODEBUG` settings on | 2            | none         |
| `go 1.27` in `go.mod`                        | 2            | none         |
| with automaxprocs v1.6.0                     | 1            | none         |
| with automemlimit v1.0.2                     | 2            | 230 MiB      |
| no library, `GOMEMLIMIT=230MiB`              | 2            | 230 MiB      |

All six were built with Go 1.27.5.

### Memory: tell it where the wall is

`GOMEMLIMIT` (Go 1.19) limits what the Go runtime manages, and
[chapter 26](./inside-go.md#a-memory-limit-go-can-exceed) lists what that leaves
out. The guide to the collector suggests leaving 5 to 10 percent of the
container for the rest.[^gcguide] With a lot of cgo, measure it and leave more.
The number is in `MiB`. With `230MB` the program doesn't start.

[`hungry`](./code/libs/tuning/hungry/main.go) shows what that's worth. It keeps
some memory for good and makes four gigabytes of garbage beside it. The
container has 256 MB, and the times are from a quiet machine:

| Kept    | `GOMEMLIMIT` | Collections | Result                          |
| ------- | ------------ | ----------- | ------------------------------- |
| 150 MiB | none         | unknown     | killed, exit code 137, 10 of 10 |
| 150 MiB | 230 MiB      | 131         | done in 3.3 s, 9 of 10          |
| 100 MiB | 230 MiB      | 54          | done in 1.6 s, 2 of 2           |
| 180 MiB | 230 MiB      | unknown     | killed, exit code 137, 4 of 4   |

Without the limit, Go lets the heap double before it collects, and twice 150
doesn't fit. With it, the collector comes earlier, and the same program lives,
nine times out of ten. But compare the second row with the third. It needs more
than twice as many collections and twice the time for the same garbage. With 150
MiB kept, at most 80 are left for garbage below the limit. With 100 kept, it's
up to 130.

The nearer the memory in use comes to the limit, the more often the collector
runs, for less and less. That's the _death spiral_, and Go refuses to follow it
to the end. The limit is soft: the collector gets about half of the CPU at most,
and then the heap grows past the limit.[^gcguide] In one of our nine good runs
the container was filled to the last byte. In the tenth, on a busy machine, the
kernel had enough, and in the last row it had enough every time.

So the setting saves a program with too much garbage. One that needs the memory
needs a larger container. [Chapter 26](./inside-go.md) shows the mechanism.

A `heap` profile shows what is in use. For our server with the statement it says
54 MB, and the operating system says 123. The rest is garbage that waits for the
next collection, free memory the runtime holds on to, and its bookkeeping. If
you look for a leak, compare two heap profiles, an hour apart.

> [!NOTE]
> Go 1.28: a new profile, `procmem`, is expected to split up the larger number.
> For a build of this server with the release candidate it shows 52 MB of live
> heap, 23 of dead heap, 34 of free heap, 8 for the runtime, and 6 from outside
> Go.[^go128]

### CPU: raise the line, drop the library

Since Go 1.25 the default for `GOMAXPROCS` follows the CPU limit of the
container on Linux, and
[chapter 26](./inside-go.md#the-container-can-stop-every-thread) has the rules.
The kernel keeps such limits in a _cgroup_. Go reads version 1 and version 2 of
those, and looks again up to once per second, in case somebody has changed the
limit.[^procs] All that needs a `go` line of 1.25 or higher, or the two
`GODEBUG` settings from the table.

Setting `GOMAXPROCS` yourself ends the updates. Leave it alone unless you've
measured that another number is better. Chapter 26 shows what a wrong one does.

### The limits in your own code

`GOMAXPROCS` doesn't limit goroutines, connections, or memory. Those limits are
yours, and in most services they matter more.

Work that computes, like shrinking a photo, gets `runtime.GOMAXPROCS(0)`
workers. More of them only take turns. Work that waits can have many more, and
the number comes from the other side: how much can the database, the disk, or
the partner take from all your processes together? For a first guess, multiply
the requests per second by the seconds each one waits. Two hundred queries a
second at 20 milliseconds keep four connections busy. Double it for the peaks,
and look at the queue.

| Limit                                            | Default             | Told in                                     |
| ------------------------------------------------ | ------------------- | ------------------------------------------- |
| `errgroup.SetLimit`, or a channel as a semaphore | no limit            | [chapter 10](./context-and-patterns.md)     |
| `SetMaxOpenConns`, `MaxConns` in pgxpool         | none; 4 or `NumCPU` | [chapter 18](./databases.md)                |
| `MaxIdleConnsPerHost` of the HTTP client         | 2                   | [chapter 17](./http-servers-and-clients.md) |

The two pools differ: `database/sql` has no limit, and pgxpool takes 4 or
`runtime.NumCPU()`, whichever is greater. `NumCPU` knows nothing of the
container's limit, so set either one yourself.

If callers queue for a connection while the database is bored, raise the limit.
If the database is busy, a higher one makes everybody slower.

### The collector, last

In the CPU profile, `runtime.gcBgMarkWorker` is the collector, and
`runtime.gcAssistAlloc` is your goroutines helping it. More than 5 percent for
the second suggests that they allocate faster than it can keep up.[^gcguide] If
you see that, find out what there is to win, by switching the collector off:

```sh
go test -c -o p.test ./profiling
GOGC=off ./p.test -test.run '^$' -test.bench Statement/v=4 -test.count 10
```

```text
                │     100     │              off              │
                │   sec/op    │   sec/op     vs base          │
Statement/v=4-4   47.96m ± 1%   47.39m ± 3%  ~ (p=0.063 n=10)
```

For our statement that's nothing, so no value of `GOGC` would help it. Where
`off` does win, allocate less first. Then double `GOGC`, which doubles the extra
memory for the heap and halves the work of the collector, roughly.[^gcguide]
`debug.SetGCPercent` does the same from code.

You can also combine `GOGC=off` with a memory limit. Go then collects only when
the limit is near. Do it if the program has the container to itself. Beside
other programs it takes everything up to the limit, whether it needs it or
not.[^gcguide]

`debug.FreeOSMemory` forces a collection and hands back what it can. The runtime
does that by itself, a little at a time.[^memlimit] We'd call it after one huge
job at night, in a process that lives on beside others.

### The rest of the panel

| Setting               | Default          | Touch it when                             | You see                               |
| --------------------- | ---------------- | ----------------------------------------- | ------------------------------------- |
| `GOTRACEBACK`         | `single`         | A crash should show all goroutines: `all` | More stacks in the last log lines     |
| `debug.SetMaxStack`   | 1 GB, on 64 bits | Hardly ever. It stops endless recursion   | `goroutine stack exceeds` and a crash |
| `debug.SetMaxThreads` | 10,000           | Hardly ever. Find what blocks the threads | `thread exhaustion` and a crash       |
| `GODEBUG=gctrace=1`   | off              | You want to watch the collector           | One line for each collection          |
| `GODEBUG=netdns=1`    | Go chooses       | Names resolve strangely in a container    | The resolver it uses                  |

The first is worth setting for every server.[^extern][^maxima] `GODEBUG` has
another job too: it keeps old behavior after an upgrade. Those defaults follow
the `go` line, and `go list -f '{{.DefaultGODEBUG}}' ./cmd/dispatchd` prints the
ones that differ.[^godebug] For us it prints nothing, because our `go` line is
as new as our Go.

### Do you need the two libraries?

automaxprocs (v1.6.0, September 2024) sets `GOMAXPROCS` from the CPU limit when
the program starts. The runtime does that now, and better. The library rounds
down, so 1.5 CPUs became 1. And because it sets the value, the updates
stop.[^automax] With a `go` line of 1.25, take it out.

automemlimit (v1.0.2, November 2026) fills a gap that is still open. Go doesn't
read the memory limit of the container, and the two proposals about it are
undecided.[^proposals] The library reads it, for both versions of cgroups, and
sets 90 percent. `GOMEMLIMIT` wins if it's there. Version 1.0 has one function
for this, `memlimit.Set`, where older articles show several.[^automem]

If you write the deployment yourself, put `GOMEMLIMIT` on the line below the
memory limit, and you need no library. Take it when others run your program with
limits you don't know. It's also the easy way to follow a limit that changes.
When we raised the container to 512 MB while it ran, the plain import stayed at
230 MiB, and `memlimit.WithRefreshInterval` went to 460.

Without the library it's one file to read. This is the core of `LimitMemory` in
`tuning.go`, for cgroup v2:

```go
text, err := os.ReadFile("/sys/fs/cgroup/memory.max")
// ... "max" means that nobody set a limit
n, err := strconv.ParseInt(strings.TrimSpace(string(text)), 10, 64)
// ...
debug.SetMemoryLimit(n / 10 * 9)
```

## Goroutines that stand in line

A server can be slow with an idle CPU and a fast database, because its
goroutines are waiting for each other. Take the board of last positions. Every
phone reports to it, and the dispatchers' screen asks it for everything:

```go
func (b *Board) ScreenV1() ([]byte, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return json.Marshal(b.last, json.Deterministic(true))
}
```

Tomasz, the evening dispatcher, keeps that screen open on two monitors. While it
encodes 320 couriers, every report waits. Two profiles show this, one from each
side of the lock. A _block profile_ records where a goroutine waited. A _mutex
profile_ records who made it wait:

```sh
go test -run '^$' -bench Report/v=1 ./profiling \
  -blockprofile block.pprof -mutexprofile mutex.pprof
go tool pprof -top -focus=Board block.pprof
go tool pprof -top mutex.pprof
```

```text
      flat  flat%   sum%        cum   cum%
     7.97s 55.75% 55.75%      7.97s 55.75%  sync.(*Mutex).Lock (inline)
         0     0% 55.75%      7.97s 55.75%  .../profiling.(*Board).Report
```

```text
      flat  flat%   sum%        cum   cum%
     8.41s   100%   100%      8.41s   100%  sync.(*Mutex).Unlock
         0     0%   100%      8.40s 99.85%  .../profiling.(*Board).ScreenV1
```

The first names `Lock` in `Report`, and those are the victims. The second names
`Unlock` in `ScreenV1`, because the wait is charged to the end of the critical
section that caused it.[^contention] It looks odd until you know it. The unlock
isn't slow. Everything before it, under the same lock, is. When four phones wait
for the same screen, each wait counts, so the numbers can exceed the time on the
clock.

The repair holds the lock for a copy and encodes afterward:

```go
func (b *Board) snapshot() map[int]Point {
	b.mu.Lock()
	defer b.mu.Unlock()
	return maps.Clone(b.last)
}
```

A report took 1,286 nanoseconds beside a busy screen, and it takes 90 now. The
first number jumps about, and other runs gave 300 to 900. Look at what you do
under a lock before you split it.

In a server both profiles are off until you ask, and they cost
something.[^diagnostics] Turn them on in `main`, and let the runtime sample:

```go
runtime.SetMutexProfileFraction(100) // one in 100 contention events
runtime.SetBlockProfileRate(100_000) // one per 100 µs spent blocked
```

### When nothing moves at all

Some waits never end, and then no profile of time will show them, since a wait
is recorded when it's over. The `goroutine` profile is a list of every goroutine
that exists and where it stands. Here is
[`stuck`](./code/lessons/profiling/stuck/main.go), in which two goroutines move
orders between two bags in opposite directions, as in
[chapter 9](./sync-and-memory-model.md). It uses the port of `statementd`, so
stop that one first:

```sh
curl 'localhost:8127/debug/pprof/goroutine?debug=1'
```

```text
goroutine profile: total 5
2 @ 0x100bb8728 0x100b94af4 0x100b94ad5 0x100bb9ba8 ...
#	0x100bb9ba7	internal/sync.runtime_SemacquireMutex+0x27	...
#	0x100bc6513	internal/sync.(*Mutex).lockSlow+0x173		...
#	0x100d66f93	internal/sync.(*Mutex).Lock+0x103		...
#	0x100d66f48	sync.(*Mutex).Lock+0xb8				...
#	0x100d66f40	main.move+0xb0					.../stuck/main.go:23
```

The `2` in front is the number of goroutines with this same stack. Both stand at
line 23, the second lock. One moves an order from Wim's bag to Aya's, and the
other from Aya's to Wim's. So each holds the lock that the other is waiting for,
and neither will let go. Take the profile twice, and be suspicious of a group
that only grows or never leaves.

The newer `goroutineleak` (Go 1.27) says `total 0` about this server, because a
handler can still reach both bags and might unlock one.[^leak]
[Chapter 10](./context-and-patterns.md) has the whole story of what it can and
can't find.

## With customers on the line

The Go documentation calls profiling in production safe, and tells you to
measure the cost.[^diagnostics] Take one kind at a time, because they disturb
each other. The endpoints hand out your source paths and let a stranger keep
your CPU busy, so they belong on the port that only operators reach, as
[chapter 20](./logs-metrics-traces.md) set it up.

The profile of a real server is the sum of all it does. Labels take it apart.
This wrapper marks all work done for a route:

```go
labels := runtimepprof.Labels("route", route)
runtimepprof.Do(r.Context(), labels, func(ctx context.Context) {
	next.ServeHTTP(w, r.WithContext(ctx))
})
```

`go tool pprof -tags cpu.pprof` then adds up by label:

```text
 route: Total 2.14s of 2.16s (99.07%)
        1.93s (89.35%): /v1/statement
        160ms ( 7.41%): /v4/statement
         30ms ( 1.39%): /v5/statement
         20ms ( 0.93%): /v0/statement
```

In those six seconds the server got one request for version 1, three for version
4, and one for version 5. Nobody asked for version 0. A goroutine inherits the
labels of the one that starts it, and the HTTP client keeps its connection
goroutines. They still carry the name of the request that opened the connection.

`-tagfocus` narrows every other report to one route. Use a label with few
values, like the route pattern. And never put a token or a name in one. With a
`go` line of 1.27 or higher, a crash prints the labels of every goroutine it
shows.[^labels]

The profile you want is usually from last Tuesday at seven. So keep them. A job
that saves a CPU and a heap profile from one replica every hour gets you most of
the way. `go tool pprof -diff_base before.pprof after.pprof` then shows what a
release has changed.

| Question                       | Profile         | Turned on by              |
| ------------------------------ | --------------- | ------------------------- |
| What is computing?             | `profile`       | asking for it             |
| Who allocates?                 | `allocs`        | always on                 |
| What is still in memory?       | `heap`          | always on                 |
| Where do goroutines wait?      | `block`         | `SetBlockProfileRate`     |
| Which code holds others up?    | `mutex`         | `SetMutexProfileFraction` |
| Where does everybody stand?    | `goroutine`     | asking for it             |
| Who will never wake?           | `goroutineleak` | asking for it             |
| What happened, in which order? | `trace`         | asking for it             |

All of them are under `/debug/pprof/` on a server. For a benchmark, `go test`
has `-cpuprofile`, `-memprofile`, `-blockprofile`, `-mutexprofile`, and
`-trace`. In a program that runs and ends, call `runtime/pprof` yourself, as
[`ridemap`](./code/lessons/profiling/ridemap/main.go) does.

## Cheat sheet

- Write down the target before you measure, and stop when you've reached it.
- Compare a request's time with `Total samples` of a CPU profile, with only that
  request in the window. If the samples are much less, the program waits, and
  you need a trace.
- Take a profile twice before you quote a percentage.
- `go tool trace -pprof=sync trace.out` adds up waiting. An HTTP client waits
  under `sync`.
- `go tool pprof -top` for functions, `-cum` for callers, `-list Name` for
  lines, `-http=localhost:8080` for the flame graph.
- Profile on Linux what runs on Linux. macOS overcounts system calls.
- `-sample_index=alloc_objects` counts allocations, `alloc_space` counts bytes.
- Benchmark with varied input.
- `-gcflags=-m=2` explains escapes and inlining,
  `-gcflags=-d=ssa/check_bce/debug=1` lists bounds checks, `-gcflags=-S` prints
  assembly.
- Fewer round trips, then a better algorithm, then fewer allocations, then
  layout, then PGO, then the collector.
- `default.pgo` next to `main.go` turns on PGO. `go version -m` shows it.
- In a container: a `go` line of 1.25 or higher, no `GOMAXPROCS`, and
  `GOMEMLIMIT` at 90 to 95 percent of the memory limit. Write it with `MiB`,
  never `MB`.
- Limit work that computes to `GOMAXPROCS`, and work that waits to what the
  other side can take.
- Run once with `GOGC=off` before you tune `GOGC`. That's the most you can win.

## Self-check

1. A request takes three seconds. The CPU profile of those seconds has 0.2
   seconds of samples. What do you do next, and what would be a waste of time?
2. Why did the benchmark give the flat earth 120 nanoseconds per track when it
   took more than three times as long in the server?
3. What if Ines had started with the list instead of the 320 questions? Would
   Nadia's import have worked?
4. Removing an allocation didn't make `Find` faster. When would you remove it
   anyway?
5. Why does the mutex profile name `Unlock` in a function that never waited?
6. What if the leak profile is empty and the number of goroutines still climbs
   from day to day?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** A request for the board takes 40 ms, and 30 percent of that is
   JSON. Somebody offers an encoder that is four times faster. How long will the
   request take? How long with an encoder that takes no time at all?

2. **Easy.** This is version 5. Which function would you look at first, and what
   does it do 120,000 times that it could do once? Would you change it?

   ```text
   Duration: 4.01s, Total samples = 620ms (15.45%)
         flat  flat%   sum%        cum   cum%
   ...
        100ms 16.13% 17.74%      340ms 54.84%  time.Time.appendFormat
        130ms 20.97% 38.71%      130ms 20.97%  time.nextStdChunk
         20ms  3.23% 41.94%      120ms 19.35%  .../profiling.mapKm
         50ms  8.06% 50.00%      100ms 16.13%  .../profiling.onMap
   ...
         60ms  9.68% 62.90%       60ms  9.68%  time.appendInt
   ```

3. **Medium.** Repair this program. It prints its result, and `go tool pprof`
   says `parsing profile: empty input file`.

   ```go
   func main() {
   	file, err := os.Create("cpu.pprof")
   	if err != nil {
   		log.Fatal(err)
   	}
   	if err := pprof.StartCPUProfile(file); err != nil {
   		log.Fatal(err)
   	}
   	defer pprof.StopCPUProfile()

   	if err := work(); err != nil {
   		log.Fatal(err)
   	}
   	os.Exit(0)
   }
   ```

4. **Medium.** Repair this function. Under load, couriers now and then get
   somebody else's receipt.

   ```go
   var buffers = sync.Pool{New: func() any { return new(bytes.Buffer) }}

   func receipt(d Delivery) []byte {
   	buf := buffers.Get().(*bytes.Buffer)
   	defer buffers.Put(buf)
   	buf.Reset()
   	fmt.Fprintf(buf, "order %d: %d.%02d", d.Order, d.Cents/100, d.Cents%100)
   	return buf.Bytes()
   }
   ```

5. **Medium.** Start `statementd` with `-n 2300`, as many deliveries as in the
   week from December. Predict the time for versions 0, 2, and 3, and then
   measure them. Which repair would the week have led you to, and which would it
   have hidden?

6. **Medium.** Take a block and a mutex profile of `BenchmarkReport/v=2`. What
   is left of the contention, and which function holds the lock now?

7. **Medium.** The deliveries come from the database in the order of their
   numbers. Use that to get rid of the map in version 4, and compare the two
   with `benchstat`. What have you just promised, and who has to know?

8. **Hard.** Give `statementd` a `default.pgo`. Record it while version 4 is
   under load, rebuild, and check with `go version -m` that it was used. Then
   find out whether it's faster, with ten runs of each.

9. **Hard.** `Find` asks up to 40 rectangles per position. Build an index that
   leaves two or three. First take a few CPU profiles of `ridemap` and write
   down the most you can win. Then test your index against `Find` on every
   position of 2,000 deliveries, and measure it.

## Sources

[^knuth]:
    Donald E. Knuth,
    [Structured Programming with go to Statements](https://doi.org/10.1145/356635.356640),
    ACM Computing Surveys 6(4), December 1974, page 268.

[^diagnostics]:
    The Go Authors, [Diagnostics](https://go.dev/doc/diagnostics), sections on
    profiling and tracing.

[^traces]:
    Michael Knyszek,
    [More powerful Go execution traces](https://go.dev/blog/execution-traces-2024),
    March 2024.

[^mac]:
    [Go issue 57722](https://github.com/golang/go/issues/57722), macOS profile
    overcounts system calls, open on 30 December 2026.

[^hz]:
    The Go Authors,
    [`runtime/pprof/pprof.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/pprof/pprof.go),
    `StartCPUProfile`, Go 1.27.5.

[^pprofdoc]:
    Google,
    [pprof documentation](https://github.com/google/pprof/blob/main/doc/README.md),
    options, `-list`, tags, and comparing profiles.

[^flame]:
    Brendan Gregg,
    [Flame Graphs](https://www.brendangregg.com/flamegraphs.html).

[^web]:
    The Go Authors, [Go 1.26 release notes](https://go.dev/doc/go1.26), pprof.

[^benchstat]:
    The Go Authors,
    [`benchstat`](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat),
    documentation of the command.

[^memrate]:
    The Go Authors,
    [`runtime/mprof.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mprof.go),
    `MemProfileRate`, Go 1.27.5.

[^hypot]:
    The Go Authors,
    [`math/hypot.go`](https://github.com/golang/go/blob/go1.27.5/src/math/hypot.go)
    and
    [`math/hypot_amd64.s`](https://github.com/golang/go/blob/go1.27.5/src/math/hypot_amd64.s),
    Go 1.27.5.

[^tiny]:
    The Go Authors,
    [`runtime/malloc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/malloc.go),
    `mallocgcTiny`, Go 1.27.5.

[^uber]:
    Uber,
    [Go Style Guide, Performance](https://github.com/uber-go/guide/blob/master/style.md#performance).

[^inline]:
    The Go Authors,
    [`cmd/compile/internal/inline/inl.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/inline/inl.go),
    `inlineMaxBudget` and `inlineHotMaxBudget`, Go 1.27.5.

[^asm]:
    The Go Authors, [A Quick Guide to Go's Assembler](https://go.dev/doc/asm).

[^simd]:
    The Go Authors, [Go 1.27 release notes](https://go.dev/doc/go1.27),
    experimental packages `simd` and `simd/archsimd`.

[^go128]:
    The Go Authors,
    [Go 1.28 draft release notes](https://tip.golang.org/doc/go1.28), read in
    December 2026.

[^pgo]: The Go Authors, [Profile-guided optimization](https://go.dev/doc/pgo).

[^gcguide]:
    The Go Authors,
    [A Guide to the Go Garbage Collector](https://go.dev/doc/gc-guide), GOGC,
    memory limit, and optimization guide. It describes the collector as of Go
    1.19.

[^memlimit]:
    The Go Authors, [`runtime/debug`](https://pkg.go.dev/runtime/debug),
    `SetMemoryLimit`, `SetGCPercent`, and `FreeOSMemory`, Go 1.27.5.

[^procs]:
    The Go Authors, [`runtime`](https://pkg.go.dev/runtime#GOMAXPROCS),
    `GOMAXPROCS` and `SetDefaultGOMAXPROCS`, Go 1.27.5.

[^extern]:
    The Go Authors,
    [`runtime`](https://pkg.go.dev/runtime#hdr-Environment_Variables),
    environment variables, and
    [`net`](https://pkg.go.dev/net#hdr-Name_Resolution), name resolution, Go
    1.27.5.

[^maxima]:
    The Go Authors, [`runtime/debug`](https://pkg.go.dev/runtime/debug),
    `SetMaxStack` and `SetMaxThreads`, and
    [`runtime/proc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/proc.go),
    their initial values, Go 1.27.5.

[^godebug]:
    The Go Authors,
    [Go, Backwards Compatibility, and GODEBUG](https://go.dev/doc/godebug).

[^automax]:
    Uber,
    [automaxprocs v1.6.0](https://github.com/uber-go/automaxprocs/tree/v1.6.0),
    `maxprocs.Set` and `DefaultRoundFunc`.

[^proposals]:
    Go issues [75164](https://github.com/golang/go/issues/75164), a default from
    the cgroup, and [78912](https://github.com/golang/go/issues/78912), a
    percentage. Both open on 30 December 2026.

[^automem]:
    Geon Kim,
    [automemlimit v1.0.2](https://github.com/KimMachineGun/automemlimit/tree/v1.0.2),
    README and package `memlimit`.

[^contention]:
    The Go Authors,
    [`runtime/pprof/pprof.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/pprof/pprof.go),
    the block and mutex profiles, Go 1.27.5.

[^leak]:
    The Go Authors, [Go 1.27 release notes](https://go.dev/doc/go1.27),
    goroutine leak profile.

[^labels]:
    The Go Authors, [Go 1.27 release notes](https://go.dev/doc/go1.27#runtime),
    goroutine labels in tracebacks.

## Further reading

- [Profiling Go Programs](https://go.dev/blog/pprof), Russ Cox's walk from a
  slow program to a fast one. The numbers are from 2011 and the method isn't.
- [Diagnostics](https://go.dev/doc/diagnostics), the map of all the tools, on
  one page.
- [A Guide to the Go Garbage Collector](https://go.dev/doc/gc-guide), with
  sliders for `GOGC` and the memory limit.
- [Flame Graphs](https://www.brendangregg.com/flamegraphs.html), by the person
  who invented them.
- [Profiling](../../software-engineering/runtime-and-performance/profiling.md)
  in the handbook, for the method without the Go.
