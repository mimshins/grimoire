---
title: Command-line tools and configuration
summary:
  How to write commands that refuse what they don't understand, fit into a pipe,
  and stop when asked, and settings that are checked before work starts.
type: open
status: reviewed
tags: [go, cli, configuration]
last-verified: 2026-12-30
chapter: 19
terms:
  flag: "#what-flag-does-for-you"
  FlagSet: "#what-flag-does-for-you"
  subcommand: "#a-command-is-a-row-in-a-table"
  exit code: "#what-the-exit-code-is-for"
  tabwriter: "#tables-for-people-json-for-programs"
  signal.NotifyContext: "#when-somebody-presses-ctrl-c"
  os/exec: "#starting-somebody-elses-program"
  cobra: "#three-libraries-one-command"
  configuration: "#read-it-once-and-complain-about-everything"
  precedence: "#who-gets-the-last-word"
  environment variable: "#read-it-once-and-complain-about-everything"
---

# Command-line tools and configuration

## TL;DR

- `flag` stops at the first word that isn't a flag, and leaves the rest for you
  to check. Refuse every word you didn't expect.
- Put the program in a `run` that takes its arguments, streams, and environment
  and returns the exit code. `main` calls it and exits.
- Results go to stdout. Everything said to a person goes to stderr. The exit
  code is 0, 1 for a failure, or 2 for a command that made no sense.
- Read all configuration once, at the start, in one function that reports every
  mistake together. A flag beats the environment, which beats a file. Then log
  it, without the secrets, which never arrive as flags.
- Start with the standard library. Move to cobra when the commands outgrow a
  table or somebody asks for tab completion.

## The dry run that paid 300 people

On Monday 19 October, at ten past nine, Marit paid 300 couriers by checking
whether she should. She runs courier operations, and `dispatchctl` was a week
old. This is what she typed:

```sh
$ dispatchctl payout 2026-10-12 --dry-run
```

She got what she had asked for, a list of couriers and amounts, and mailed it to
Nadia Rahman in finance. At half past ten Nadia wrote back that Sunday's tips
were missing. No harm done, answered Marit, it was only a dry run. At eleven the
bank confirmed 300 payments.

You can repeat that morning with three couriers and a bank that only counts:

```sh
$ go run ./cli/october payout 2026-10-12 --dry-run
206 161.10 EUR
212 180.24 EUR
217 94.38 EUR
test bank: received 3 payments
```

The last line comes from our test bank. Marit's screen ended one line earlier,
and looked exactly as a dry run should.

The program is [`october`](./code/lessons/cli/october/main.go). Two of us wrote
it, a third reviewed it, and nobody saw anything:

```go
flags := flag.NewFlagSet("payout", flag.ExitOnError)
dryRun := flags.Bool("dry-run", false, "show the payments, send nothing")
flags.Parse(os.Args[2:])

payments := calculate(flags.Arg(0))
for _, p := range payments {
	fmt.Println(p.courier, p.amount)
}
if !*dryRun {
	send(payments)
}
```

The flag is defined, and Marit spelled it correctly. Put the date after it and
no money moves. The order of the words is the whole bug. `flag` reads from the
left, and it stops just before the first word that isn't a flag.[^flag]
Everything from there on is an _argument_, whether it starts with dashes or not:

```text Where flag stops in the two orders of the same words
 payout   --dry-run    2026-10-12
          └── flag ─┘  └─ argument 0 ─┘         dryRun is true

 payout   2026-10-12       --dry-run
          └─ argument 0 ─┘ └─ argument 1 ─┘     dryRun is false
           flag stops here  nobody looks here
```

_Figure: After the date, `--dry-run` is a word like any other, and the program
never asked whether there were more words._

The program took argument 0 and ignored argument 1. If you come from Python, it
is an easy one to walk into. We gave the same line to `argparse`, and it found
the flag behind the date. `flag` follows the older rule, which is also in the
POSIX guidelines: options come before the other arguments.[^posix]

You don't have to like the rule. You do have to notice when somebody breaks it,
and that takes a few lines after `Parse`:

```go
if flags.NArg() != 1 {
	fmt.Fprintf(stderr, "payout: want one WEEK after the flags, got %q\n",
		flags.Args())
	return 2
}
```

A command that moves money has to understand every word it's given. One leftover
word is a reason to stop.

### Two more ways to be misread

`flag` has other opinions about what you typed.
[This test](./code/lessons/cli/flags_test.go) parses four lines and prints the
value of `--dry-run`, the arguments, and the error:

```text
--dry-run 2026-10-12        true  ["2026-10-12"] <nil>
2026-10-12 --dry-run        false ["2026-10-12" "--dry-run"] <nil>
--dry-run false 2026-10-12  true  ["false" "2026-10-12"] <nil>
--dry-run=false 2026-10-12  false ["2026-10-12"] <nil>
```

The third line says `false` and means yes. A boolean flag never takes the next
word as its value, so `false` becomes an argument and the flag is on. You have
to write `=false`.[^flag] Here the mistake is harmless. With a flag called
`--send` it wouldn't be. The check for leftover words catches both.

The other one got past us, and it's still in
[`dispatch-flat`](./code/dispatch-flat/cmd/dispatchctl/run.go). The integer
flags accept numbers the way Go source code does, and there a leading zero means
octal.[^flag] Suppose Ruben, in customer support, copies courier 404 out of a
spreadsheet that pads its numbers to four digits:

```sh
$ dispatchctl shifts start --courier 0404
SHIFT  COURIER  NAME      ZONE    STARTED       ENDED
5060   260      Elif Ito  centre  Tue 18:40:01  -
```

Courier 404 is still off duty. Read as octal, `0404` is 4 × 64 + 4, which is
260, and that is Elif Ito. She has just been put on a shift she doesn't know
about. The cure is a flag that parses ids in base 10, and exercise 4 asks you
for it.

This chapter uses `dispatch-flat`. In
[`dispatch`](./code/dispatch/cmd/dispatchctl/run.go), the version from
[chapter 24](./architecture.md), this flaw and the one in exercise 2 are
repaired, so don't look there first.

## What flag does for you

That was a rude way to meet the package, so here is the rest of it. A _flag_ is
a named option such as `--week`. A `FlagSet` holds the flags of one command:

```go
flags := flag.NewFlagSet("payouts run", flag.ContinueOnError)
flags.SetOutput(stderr)
var week Week
flags.TextVar(&week, "week", Week{}, "the `MONDAY` of the week")
dryRun := flags.Bool("dry-run", false,
	"say what would happen and change nothing")

if err := flags.Parse(args); err != nil {
	// ...
}
```

There are two styles. `flags.Bool` returns a pointer, and the functions that end
in `Var` fill a variable you already have. We prefer `Var`, because the values
end up in a struct that you can pass on.

The usage text turns into help. `flag` adds `-h` and `--help` by itself, and the
word in backquotes stands for the value:

```text
Usage of payouts run:
  -dry-run
    	say what would happen and change nothing
  -week MONDAY
    	the MONDAY of the week
```

It prints one dash and accepts two. There are no short forms, so `-n` for
`--dry-run` is a second flag that you register on the same variable. And `-abc`
is one flag called `abc`.

`flag.TextVar` (Go 1.19) is the part worth knowing. It takes any type with the
methods `UnmarshalText` and `MarshalText`. The first is the same method that
decodes the type from JSON ([chapter 16](./json-and-encodings.md)), and the
second prints the default, and [`week.go`](./code/lessons/cli/week.go) has it.
The rule about Mondays is written once, in the type:

```go
func (w *Week) UnmarshalText(text []byte) error {
	day, err := time.Parse(time.DateOnly, string(text))
	if err != nil {
		return fmt.Errorf("want a date such as 2027-01-04")
	}
	if day.Weekday() != time.Monday {
		return fmt.Errorf("that is a %s, want a Monday", day.Weekday())
	}
	w.monday = day
	return nil
}
```

```text
invalid value "2027-01-12" for flag -week: that is a Tuesday, want a Monday
```

`flag` wrote the first half of that sentence and the type wrote the second. For
a one-off there is `flags.Func`, which hands you the string each time the flag
appears. That is also how a flag can be repeated. An ordinary flag that is given
twice keeps the last value and says nothing.

The second parameter of `NewFlagSet` decides what happens to a mistake.
`ExitOnError` ends the process from inside `Parse`, which
[chapter 4](./errors.md) taught us not to want. Use `ContinueOnError` and handle
the error yourself. By then `flag` has already printed the message and the help,
so don't print it again. If somebody asked for help, the error is
`flag.ErrHelp`, and that isn't a failure.

The functions you see in most tutorials, `flag.String` and `flag.Parse`, work on
one global `FlagSet`. Any package can add flags to it, and a library that does
so appears in your help. They're fine in a program of one file. Beyond that,
make your own set.

> [!NOTE]
> Go 1.28: `FlagSet.All` is expected to iterate over the flags with `range`, and
> a new field `Flag.IsSet` to say whether somebody typed one.[^go128] On 1.27
> you need `Visit`, which calls a function for each flag that was set, and
> `VisitAll`, which does the same for every flag.

## A command is a row in a table

`dispatchctl` has ten commands now, such as `payouts run` and `shifts list`.
Words like these are called _subcommands_. `flag` has no idea of them, and it
turns out not to need one. A command is a name, some flags, a request to send,
and a table to print. So that is what we wrote down, in
[`run.go`](./code/dispatch-flat/cmd/dispatchctl/run.go):

```go
type command struct {
	flags   []string
	request func(params) (method, path string, body any)
	table   func(w io.Writer, response []byte) error
}
```

```go
return map[string]command{
	"shifts list": {nil, func(params) (string, string, any) {
		return http.MethodGet, "/shifts", nil
	}, listOf("shifts", shiftTable())},
	// ...
	"payouts show": {[]string{"week"}, func(p params) (string, string, any) {
		return http.MethodGet, "/payouts/" + p.week, nil
	}, listOf("payouts", payoutTable())},
}
```

Finding the command is a lookup with the first two words. Then the program makes
a `FlagSet` that knows this command's flags and no others:

```go
name := args[0] + " " + args[1]
cmd, ok := commands()[name]
if !ok {
	fmt.Fprintf(stderr, "dispatchctl: unknown command %q\n%s", name, usage)
	return exitUsage
}
```

Because of that, `shifts list --dry-run` is an error. If all commands shared one
set of flags, `shifts list` would accept the flag and ignore it.

`flag` can't mark a flag as required either. After parsing, one function checks
that and the leftover words together:

```go
func required(flags *flag.FlagSet, names []string) error {
	if flags.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q", flags.Arg(0))
	}
	var given []string
	flags.Visit(func(f *flag.Flag) { given = append(given, f.Name) })
	for _, name := range names {
		if name != "dry-run" && !slices.Contains(given, name) {
			return fmt.Errorf("--%s is required", name)
		}
	}
	return nil
}
```

Notice that it asks whether the flag was typed, and doesn't compare the value to
zero. `--courier 0` is wrong too, but it's a different mistake with a different
message, and the server has that one.

Marit's line, and the one with `false`, now end like this:

```sh
$ dispatchctl payouts run 2027-01-11 --dry-run
dispatchctl payouts run: unexpected argument "2027-01-11"
$ dispatchctl payouts run --week 2027-01-11 --dry-run false
dispatchctl payouts run: unexpected argument "false"
```

We also made the week a flag. `payouts run 2027-01-11` is shorter to type. But a
lone value says nothing about itself, and `offers accept 1 212` is a coin toss.
Our rule is that a command takes a bare argument only if it takes one kind of
thing, like the files of `cat`.

After October Kofi, one of our two backend engineers, asked why the harmless
thing needed the extra word. Ines, the other one, had no good answer. Turned
around, the command would only look, and it would need `--send` to pay. That's
the better default for anything you can't repeat, and for a script that talks to
a bank we'd still choose it. We kept `--dry-run` here because the server keeps
one payout per courier and week. A second `payouts run` changes nothing, and a
week that isn't over is refused. If your server has no such manners, make the
harmless thing the default.

## Everything but the process

[Chapter 4](./errors.md) ended with a `main` that calls `run` and exits in one
place. Uber's guide has the same rule, "exit once", and gives the same reason:
what's left is a function that you can test.[^uber] In a command-line tool it
pays off at once. This is all of `main` in `dispatchctl`:

```go
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	client := &http.Client{Timeout: 30 * time.Second}
	os.Exit(run(ctx, os.Args[1:], os.Stdout, os.Stderr, os.Getenv, client))
}
```

And this is who it calls:

```go
// run is the whole program apart from the process around it.
func run(
	ctx context.Context, args []string, stdout, stderr io.Writer,
	getenv func(string) string, client *http.Client,
) int {
```

A process has arguments, two places to write, an environment, and a way to be
told to stop. Each of them is a parameter, so nothing in `run` reaches for a
global. (`os.Exit` skips `defer stop()`, as chapter 4 warned. The process is
gone anyway, and there's nothing in `stop` that anybody would miss.)

It returns an `int`, where `dispatchd` returns an `error`. A server fails in one
way as far as its caller is concerned. A command fails in two, and `run` is the
place that knows which. A test then reads like a line in a terminal:

```go
"dry run reaches the server": {
	args: "payouts run --week 2027-01-11 --dry-run", code: exitOK,
	request: "POST /payouts/2027-01-11?dry_run=true ",
	stdout:  "5.00 EUR", stderr: "nothing was changed",
},
// ...
"unknown command":   {args: "shifts stop", code: exitUsage, ...},
"flag not accepted": {args: "shifts list --dry-run", code: exitUsage},
```

The loop around it calls `run` with two `strings.Builder`s and a test server,
and compares. No process is started, and all seven cases are done in a tenth of
a second. The first one matters most: `request` proves that the word `--dry-run`
traveled all the way into the URL.

## What the exit code is for

When a process ends, it leaves a small number behind, its _exit code_. Zero
means that it worked. People never see it, and scripts see nothing else. The one
that Marit runs every Monday can't read an error message. It can only ask
whether the last command worked, before it starts the next one.

`dispatchctl` uses three:

| Code | Means                          | A script should          |
| ---- | ------------------------------ | ------------------------ |
| 0    | It worked                      | Go on                    |
| 1    | It made sense, and it failed   | Maybe try again later    |
| 2    | The command line made no sense | Stop and tell its author |

The 2 is what `flag` exits with if you let it, and what the commands built into
bash return for wrong usage.[^bash] Don't invent many more. A code is part of
your interface, and each one has to be useful to some script. Stay below 126.
Bash uses 126 and 127 for commands it can't run, and 128 plus a number for those
that a signal killed.[^bash] Go's documentation asks for 0 to 125 as
well.[^exit]

Two traps wait for you here. The first is `go run`:

```sh
$ go run ./cli/dutycount --nope
flag provided but not defined: -nope
...
exit status 2
$ echo $?
1
```

The program returned 2, `go run` printed that, and then returned a 1 of its own.
To try an exit code, build the program first.

The second is the pipe. The shell reports the last command in it, and `sort` is
perfectly happy to sort nothing:

```sh
$ dutycount nope | sort
dutycount: open nope: no such file or directory
$ echo $?
0
```

Put `set -o pipefail` at the top of a bash script that has pipes in it, and the
same line gives 1.

## Two ways out and one way in

Tomasz is the dispatcher in the evening. He copies the duty list out of a chat
window and wants to know how many couriers each zone has. The list looks like
this, because it comes from people:

```text
206 east
212 centre
thanks!
217 south
222 south
```

[`dutycount`](./code/lessons/cli/dutycount/main.go) reads such lists:

```sh
$ dutycount duty.txt
duty.txt:3: no zone in "thanks!", skipped
ZONE    COURIERS
centre  1
east    1
south   2
```

One of those lines isn't like the others. The complaint went to _stderr_ and the
table to _stdout_, the two streams a process can write to. In a terminal both
end up on the screen. They part company as soon as somebody adds a `|` or a `>`:

```mermaid
flowchart LR
  accTitle: Where the two output streams go in a pipe
  accDescr: The result of dispatchctl goes through stdout to jq and into a file. The messages go through stderr to the terminal, where a person reads them.
  D[dispatchctl] -->|stdout: the result| J[jq] --> F[a file]
  D -->|stderr: messages| T[the terminal]
```

_Figure: The next program gets the result, and the person still gets the
message._

So the question for every line you print is who it's for. Results go to stdout.
Errors, progress, "3 skipped", and help after a mistake go to stderr. Help that
somebody asked for is a result, and belongs on stdout, so that `| less` works.
The `dispatchctl` in `dispatch-flat` gets this wrong. Its `--help` prints to
stderr and exits with 2, and exercise 2 has you repair it.

`flag` doesn't make it easy. It writes help and complaints to the same place,
and only after `Parse` do you know which it was. Give it a `strings.Builder`.
Print that to stdout for `flag.ErrHelp`, and to stderr for everything else, as
`dutycount` does.

`dispatchctl payouts run --dry-run` writes "dry run: nothing was changed" to
stderr. The person needs to know it, and the file shouldn't have it in it.

Reading works the same way around. If no file is named, read stdin, and let `-`
stand for it, as the POSIX guidelines suggest:[^posix]

```go
files := flags.Args()
if len(files) == 0 {
	files = []string{"-"}
}
```

Now `pbpaste | dutycount` works on Tomasz's Mac, and he never has to save a
file. `run` gets stdin as an `io.Reader`, so a test hands it a string.

There is one thing you get for free. When you run `dispatchctl … | head -1`,
`head` leaves after one line and the pipe breaks. A Go program that writes to a
broken stdout or stderr is ended by the signal SIGPIPE, like any other Unix
tool.[^signal] We tried it with
[a program that never stops](./code/lessons/cli/many/main.go):

```sh
$ many | head -1
line 1
$ echo "${PIPESTATUS[@]}"
141 0
```

141 is 128 plus 13, the number of SIGPIPE. Writes to a broken network connection
only return an error, so your server is safe.

`set -o pipefail` sees that 141 and calls the pipe a failure. In a script that
has it, don't cut the output off with `head`. Let the last program read
everything, as `sed -n 1p` does.

### Tables for people, JSON for programs

`text/tabwriter` lines up columns. You write cells that end in a tab, and it
finds the widths:

```go
tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
fmt.Fprintln(tw, "ZONE\tCOURIERS")
for _, zone := range slices.Sorted(maps.Keys(perZone)) {
	fmt.Fprintf(tw, "%s\t%d\n", zone, perZone[zone])
}
return tw.Flush()
```

The 2 is the space between columns, and we've never needed the other numbers. It
has to see every row before it can print the first one, so it keeps them all
until `Flush`. Forget that call and you print nothing. It also counts every
character as one column wide,[^tabwriter] so color codes push a column out of
line. The package is frozen.

Somebody will parse your table. They'll start with `awk '{print $5}'`, and it
will work until a courier has a middle name. Offer them `--json` before that
happens. This is our sample data, with far fewer deliveries than a real week:

```sh
$ dispatchctl payouts show --week 2027-01-04 --json |
    jq '.payouts | length, (map(.deliveries) | add)'
320
2530
```

Then you may change the table whenever you like, and the JSON only as carefully
as you'd change an API. Money is a string in there, `"45.23 EUR"`, for the
reasons [chapter 16](./json-and-encodings.md) gives. If you build the output
with `encoding/json/v2`, remember that `Marshal` ends without a line break, so
add one. Otherwise the prompt lands on the last line.

### Is anybody there?

Some output makes sense only for a person: colors, a progress bar, the question
"are you sure?". So the program has to find out whether it's talking to a
terminal. The recipe you'll find with the standard library looks at the file
mode for `os.ModeCharDevice`. We compared it to `term.IsTerminal` from
`golang.org/x/term`, with [a program](./code/libs/terminal/main.go) whose stdin
is `/dev/null`, as it is for many jobs that nobody watches:

```sh
$ terminal </dev/null | cat
/dev/stdin   character device true   terminal false
/dev/stdout  character device false  terminal false
```

`/dev/null` is a character device, and no terminal. A tool that believes the
first column asks it "are you sure?". Use `term.IsTerminal`. It's a small module
from the Go team, and it's worth its line in `go.mod`.

Color only when stdout is a terminal and the variable `NO_COLOR` is empty or not
set, which is a convention that many tools share.[^nocolor] Ask a question only
when stdin is a terminal, and give scripts a flag to answer it with. Without a
terminal and without the flag, stop and name the flag.[^clig]

## When somebody presses Ctrl-C

By default an interrupt ends a Go program on the spot, and no deferred function
runs. For a command that only reads, that's right, and you need no code for it.
It isn't right in the middle of paying five couriers one by one.

`signal.NotifyContext` turns the signal into a context that ends.
[Chapter 10](./context-and-patterns.md) has the rest of what a context does. The
loop looks at it between couriers and never during one, in
[`slowpay`](./code/lessons/cli/slowpay/main.go):

```go
for n, courier := range couriers {
	if ctx.Err() != nil {
		return fmt.Errorf("stopped after %d of %d couriers: %w",
			n, len(couriers), context.Cause(ctx))
	}
	// Whoever we have started to pay gets all of it.
	if err := pay(context.WithoutCancel(ctx), courier); err != nil {
		return fmt.Errorf("pay courier %d: %w", courier, err)
	}
	fmt.Println("paid courier", courier)
}
```

```sh
$ slowpay
paid courier 206
paid courier 212
^Cpaid courier 217
slowpay: stopped after 3 of 5 couriers: interrupt signal received
```

The payment that was under way got finished, because `context.WithoutCancel` (Go
1.21) keeps the interrupt away from it. Since Go 1.26 the cause of the context
names the signal,[^go126] and that is where the end of the message comes from.
The program exits with 130, which is 128 plus the number of the interrupt.
Shells report the same for a program that the interrupt killed. `dispatchctl`
keeps it simpler and exits with 1, which its table translates as "Maybe try
again later".

Now suppose that `pay` hangs. Ines presses Ctrl-C, nothing happens, and she
presses it four more times with rising conviction. `NotifyContext` has switched
off the default behavior, and it stays off until somebody calls `stop`.[^notify]
So call it as soon as the first signal has arrived:

```go
ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
defer stop()
context.AfterFunc(ctx, stop) // a second Ctrl-C ends the program at once
```

The first Ctrl-C is a request and the second is an order. We checked it by
sending two, and the process was killed by the second. (Don't check it from a
script with `slowpay &`. A shell without job control starts such programs with
the interrupt ignored, and `stop` faithfully puts that back. It cost us a
while.)

In `dispatchctl` the context goes into the HTTP request, and Ctrl-C ends the
wait:

```text
dispatchctl payouts run: Post "http://127.0.0.1:8080/payouts/2027-01-04":
  interrupt signal received
```

It's one line, broken here to fit. Read it for what it doesn't say. We stopped
waiting, and the server may have paid everybody all the same. Since
`payouts run` can be repeated safely, the answer is to run it again. If a
command of yours can't be repeated, the message had better tell people how to
find out what happened.

`dispatchd` also listens for SIGTERM, because that's what a process manager
sends. [Chapter 17](./http-servers-and-clients.md) has the shutdown of a server.

## Starting somebody else's program

Until Monday 26 October, when it became a client of `dispatchd`, `dispatchctl`
computed nothing. It ran Marit's Python script for each zone and printed what
the script said. The first draft did it like this:

```go
exec.Command("sh", "-c", script+" --zone "+zone)
```

It worked for every zone, until somebody renamed one to Harbour & Docks:

```text
sh: Docks: command not found
payments for zone [Harbour]
```

A shell reads `&` as "start this and don't wait". So it computed a zone called
Harbour in the background, and then went looking for a program called Docks.
Nobody attacked us. A name with an ampersand was enough, and a name with a `;`
in it could have deleted files.

`os/exec` doesn't use a shell unless you start one.[^exec] That's a difference
from `child_process.exec` in Node, which always does.[^node] So hand over a list
of words and let nobody glue them together. Here is
[the version we kept](./code/lessons/cli/legacy/legacy.go):

```go
func Payments(ctx context.Context, script, zone string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()

	cmd := exec.CommandContext(ctx, script, "--zone="+zone)
	cmd.Env = []string{"PATH=" + os.Getenv("PATH")}
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 5 * time.Second

	out, err := cmd.Output()
	if err == nil {
		return out, nil
	}
	if ctx.Err() != nil {
		return nil, fmt.Errorf("%s: %w", script, context.Cause(ctx))
	}
	if exit, ok := errors.AsType[*exec.ExitError](err); ok {
		return nil, fmt.Errorf("%s: %w: %s",
			script, err, bytes.TrimSpace(exit.Stderr))
	}
	return nil, err // it names the script already
}
```

`"--zone="+zone` is one word, whatever is in the zone. As two words, a zone that
starts with a dash could be taken for another option. The script can still
misread its own arguments, but at least it's the only one who gets to.

`cmd.Env` is a decision. Leave it nil and the script inherits our whole
environment, database password included. A payout script needs `PATH`.

`Output` returns stdout and keeps part of stderr in the error, for exactly this
use. Without that last `%s`, all you'd learn is `exit status 3`. With it, you
read `exit status 3: which zone?`.

The check of `ctx.Err` comes before that. A script that ran out of time was
ended by our own signal, and its error is `signal: terminated`. Nobody would
guess a timeout from that. `context.Cause` says `context deadline exceeded`.

The two lines about canceling are Go 1.20. When the context ends, the default is
to kill the process.[^exec] We send SIGTERM first, so the script can tidy up,
and `WaitDelay` kills it if it's still there five seconds later. `WaitDelay`
also covers a stranger case. [`hang`](./code/lessons/cli/legacy/hang/main.go)
starts a shell that starts a `sleep 3`, and allows it 200 milliseconds:

```text
WaitDelay 0s     returned after 3s: signal: killed
WaitDelay 100ms  returned after 300ms: signal: killed
```

In the first line the shell died on time and we waited three seconds anyway. The
`sleep` it had started was still alive and still held the other end of our pipe,
and `Output` reads until the pipe is closed. In the second line we stopped
reading 100 milliseconds after the 200 were over. If you give a command a
timeout, give it a `WaitDelay` too, or the timeout is a suggestion.

One rule is older. `exec.Command("payout.sh")` doesn't find a `payout.sh` in the
current directory, even if your `PATH` says that it should. Go refuses since
1.19, because a directory you happen to be in shouldn't choose the programs you
run.[^exec] Write `./payout.sh` if you mean it.

## Three libraries, one command

Ten commands in a map have served us well. The ways in which `flag` hurts are
now easy to list. It wants flags before arguments. It has no subcommands, no
required flags, no suggestions for a typo, and no tab completion. You've seen
the code that we wrote for the first three.

Three libraries take most of this off your hands. We wrote one small command,
`payctl`, four times. It has `run WEEK [--dry-run]` and `show WEEK`, and both
take `--url` or the variable `DISPATCH_URL`.
[The shared part](./code/libs/payctl/payctl.go) is the week, the request, and
the exit codes. The version with [`flag`](./code/libs/payctl/std/main.go) has 72
lines, and the others are not much shorter.

**cobra** builds a tree of commands. This is the middle of
[its version](./code/libs/payctl/withcobra/main.go):

```go
root := &cobra.Command{
	Use: "payctl", Short: "Pay couriers for a week", SilenceUsage: true,
}
root.PersistentFlags().StringVar(&req.URL, "url",
	cmp.Or(getenv("DISPATCH_URL"), payctl.DefaultURL), "address of dispatchd")
pay := &cobra.Command{
	Use: "run WEEK", Short: "Pay the couriers for a week",
	Args: cobra.ExactArgs(1), RunE: do,
}
pay.Flags().BoolVar(&req.DryRun, "dry-run", false, "change nothing")
```

**urfave/cli** has a tree as well, and writes it as one literal. A flag can
[name the variables](./code/libs/payctl/withurfave/main.go) it may come from:

```go
Flags: []cli.Flag{&cli.StringFlag{
	Name: "url", Value: payctl.DefaultURL, Usage: "address of dispatchd",
	Sources: cli.EnvVars("DISPATCH_URL"),
}},
Commands: []*cli.Command{
	{
		Name: "run", Usage: "pay the couriers for a week",
		ArgsUsage: "WEEK", Action: do,
		Flags: []cli.Flag{&cli.BoolFlag{Name: "dry-run", Usage: "change nothing"}},
	},
	{Name: "show", Usage: "list what was paid", ArgsUsage: "WEEK", Action: do},
},
```

**kong** reads [a struct](./code/libs/payctl/withkong/main.go). The field names
become the flags, and the tags say the rest:

```go
type commandLine struct {
	URL string `env:"DISPATCH_URL" default:"${url}" help:"Address of dispatchd."`

	Run  runCmd  `cmd:"" help:"Pay the couriers for a week."`
	Show showCmd `cmd:"" help:"List what was paid."`
}

type runCmd struct {
	Week   payctl.Week `arg:"" help:"The Monday of the week."`
	DryRun bool        `help:"Change nothing."`
}

func (c *runCmd) Run(all *commandLine, stdout io.Writer) error {
	req := payctl.Request{
		Command: "run", Week: c.Week, DryRun: c.DryRun, URL: all.URL,
	}
	return req.Do(stdout)
}
```

The whole command line is in one place, and you can read it aloud. The compiler
can't read tags, though, so a misspelled one fails when the program runs, or
never.

Then we typed [the same lines](./code/libs/payctl/payctl_test.go) into all four:

| What you type              | `flag`        | cobra          | urfave/cli           | kong             |
| -------------------------- | ------------- | -------------- | -------------------- | ---------------- |
| `run 2027-01-04 --dry-run` | Refused by us | Dry run        | Dry run              | Dry run          |
| `run --dry-run false WEEK` | Refused by us | Refused        | Refused by us        | Refused          |
| `run -dry-run WEEK`        | Dry run       | Refused        | Dry run              | Refused          |
| `--url http://a run WEEK`  | Refused       | Works          | Works                | Works            |
| `run --dry WEEK`           | Refused       | Refused        | Suggests `--dry-run` | Suggests a flag  |
| `rum WEEK`                 | Refused       | Suggests `run` | Suggests `run`       | Suggests `run`   |
| nothing at all             | Usage, exit 2 | Help, exit 0   | Help, exit 0         | An error, exit 2 |

In the first row all three understand Marit, which is a good reason to use any
of them. The third row is a warning. If people have typed `-dry-run` for a year,
with one dash, a move from `flag` to cobra or kong breaks their scripts. Both
read a single dash as a string of short flags:

```text
Error: unknown shorthand flag: 'd' in -dry-run
```

At least they refuse. "Refused by us" means that the library handed over the
extra words, and our own check caught them. With urfave/cli you still have to
write that check, or you're back in October. cobra does it if you say
`Args: cobra.ExactArgs(1)`. Leave that out and it accepts any number of
words.[^cobra-args]

urfave/cli makes suggestions only if you set `Suggest`, and completes only if
you set `EnableShellCompletion`. Our version sets both. cobra and kong suggest
without being asked, though cobra does it for commands and not for flags.

They also differ in who ends the process. cobra returns every error to you, but
it doesn't say whether the command line was wrong or the work failed. Our
version keeps a variable that changes from 2 to 1 when the command starts. kong
separates the two, because `Parse` and `Run` are two calls, and it ends the
process itself after printing help. urfave/cli ended the process with code 3 on
the unknown command `rum`, from inside `Run`, until we set `ExitErrHandler`. If
your tests call `run`, look for this first.

| On 30 December 2026    | cobra            | urfave/cli              | kong             |
| ---------------------- | ---------------- | ----------------------- | ---------------- |
| Version, released      | 1.10.2, Dec 2025 | 3.17.1, Dec 2026        | 1.17.0, Oct 2026 |
| Modules in the program | 2                | 1                       | 1                |
| Size of `payctl`       | 2.6 MB           | 3.7 MB                  | 4.1 MB           |
| Tab completion         | Four shells      | Four shells, if enabled | Not built in     |

With `flag` the program is 1.7 MB. All four were built for a Mac with Apple
silicon, with `-trimpath` and with `-ldflags='-s -w'`, which leaves out what a
debugger needs.

Use `flag` for a program with one job, and for a handful of commands that you
can keep in a table. When you outgrow that, use **cobra**. It writes man pages,
and completion for bash, zsh, fish, and PowerShell. Kubernetes and the GitHub
CLI are built with it, so people already know how it behaves.[^cobra] Its last
release is a year old, and its repository is active. Choose kong if you like to
see a command line as a type, and nobody needs completion. urfave/cli is a fair
choice too, above all if most flags also come from the environment. Its version
3 is a different API from version 2, so check which one a tutorial is
about.[^urfave]

We haven't moved `dispatchctl`. It would save us `required` and part of
`register`, and Ruben has yet to ask for tab completion. When he does, it's an
afternoon.

## Sixty what?

On Thursday 26 November Tomasz asked for less patience. An offer was open to a
courier for 90 seconds then, a leftover from a week of rain. The rain had
stopped, and the soup got cold while offers waited for nobody. So Ines changed a
variable from `90s` to `60` and restarted `dispatchd`. That was at ten past two.

Nothing happened, because nothing could. That week Marit's script still made the
offers by day, and Dispatch took over at half past five. Then couriers' phones
buzzed, and every offer had expired before it could be read. Tomasz assigned
orders by telephone until Ines found it, at five past six. Ten days earlier we
had thrown out a clever loader that read settings through struct tags
([chapter 28](./reflection-codegen-unsafe-cgo.md) has its story). In its place
stood something with no room for a mistake:

```go
func offerTTL() time.Duration {
	ttl, _ := time.ParseDuration(os.Getenv("DISPATCH_OFFER_TTL"))
	return ttl
}
```

```text
0s time: missing unit in duration "60"
```

`time.ParseDuration` doesn't guess whether you mean seconds, and it said so. The
`_` threw the message away and kept the zero. An offer that lasts zero seconds
is expired when it's made.

A Python or Node program would have had its own version of this. Every setting
starts as text that somebody typed, and `Number(process.env.X)` is ready to turn
it into `NaN` for you. The underscore is an obvious fault, and logging the error
would have been better. But `offerTTL` runs when an offer is made, and the first
one after the restart was made at half past five. That's when the line would
have been logged. The mistake was more than three hours old by then, and Ines
was working on something else.

What we want is that `dispatchd` refuses to start at ten past two, while Ines is
looking.

## Read it once, and complain about everything

_Configuration_ is what differs between one installation of a program and the
next: addresses, limits, passwords. The twelve-factor app, a well-known set of
rules for services, wants it in _environment variables_, the named strings that
every process gets from its parent.[^twelve] For a server we agree. Every
process manager can set them, no file has to be found, and there's little to
commit by accident. (A `.env` file on your laptop is fine. Let the shell or
Docker Compose read it, and the program needn't know.)

But `os.Getenv` can be called from anywhere. That is how a setting ends up being
read in the middle of a rush, so we call it in one place.
[Chapter 7](./packages-and-layout.md) promised a function that returns an error
in place of an `init`, and this is it, in
[`internal/config`](./code/dispatch-flat/internal/config/config.go):

```go
// Load reads the configuration through getenv, usually [os.Getenv]. It reports
// every invalid setting at once.
func Load(getenv func(string) string) (Config, error) {
	r := reader{getenv: getenv}
	c := Config{
		DatabaseURL:    DatabaseURL(r.text("DATABASE_URL", "")),
		Addr:           r.text("DISPATCH_ADDR", "127.0.0.1:8080"),
		OfferCouriers:  r.positiveInt("DISPATCH_OFFER_COURIERS", 3),
		// ...
		OfferTTL:       r.duration("DISPATCH_OFFER_TTL", 45*time.Second),
		// ...
	}
	// ...
	return c, errors.Join(r.errs...)
}
```

Every setting is one line with its name, its type, and its default, so this is
also the documentation. Each helper parses, checks, and writes down what's
wrong:

```go
func (r *reader) duration(name string, fallback time.Duration) time.Duration {
	v := r.getenv(name)
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		r.fail(name, "must be a positive duration such as 45s")
	}
	return d
}
```

It collects the errors, for the reason that Tomasz's shift form did in
[chapter 4](./errors.md). Whoever sets up a new machine wants to hear about all
four mistakes in one restart:

```sh
$ DATABASE_URL='host=db password=x' DISPATCH_OFFER_COURIERS=0 \
  DISPATCH_OFFER_TTL=60 DISPATCH_TELEMETRY=otlp dispatchd
dispatchd: configuration: DISPATCH_OFFER_COURIERS must be a positive number
DISPATCH_OFFER_TTL must be a positive duration such as 45s
DATABASE_URL must be a postgres:// URL
DISPATCH_TELEMETRY must be stdout or none
```

Each message has the name of the variable, because that's what the reader will
search for. None of them repeats the value, since the third one contains a
password.

A few decisions hide in this small file.

A default has to be safe in production. The address is `127.0.0.1`, so a server
that somebody forgot to configure can't be reached from outside. `DATABASE_URL`
has no default at all. If it had one, then sooner or later a program would write
to a database that nobody meant.

An empty variable counts as one that isn't set. `os.LookupEnv` can tell the two
apart, and we don't ask it to. In a deployment file, a variable is often left
empty by a template that had nothing to put there.

There is no `APP_ENV=production`. With that you get `if env == "production"` all
over the code. The path that you never test is then the one that matters. The
twelve-factor rules warn against such groups too.[^twelve] Name the behavior,
`DISPATCH_TELEMETRY=none`, and any machine can have it.

The parts of the program never see the `Config`. `main` takes it apart and gives
the store its `Rules{OfferCouriers, OfferTTL}`. No other package imports
`config`, so a test of the store needs no environment, and you can see from a
type what it depends on.

`getenv` is a parameter, so a test of `Load` passes a function that looks into a
map. The alternative, `t.Setenv`, changes the environment of the whole process,
and the testing package therefore doesn't allow it in parallel tests.[^setenv]

### Say what you decided

One mistake gets through. If you write `DISPATCH_OFER_TTL=60s`, `dispatchd`
starts without a word and offers last 45 seconds. Nobody reads that variable, so
nobody can complain about it. But the first line in the log says what the
program is going to do:

```text
{
  "msg": "starting",
  "config": {
    "database_url": "postgres://dispatch:xxxxx@127.0.0.1:55432/ch19",
    "addr": "127.0.0.1:8119",
    ...
    "offer_couriers": 3,
    ...
    "offer_ttl": 45000000000,
```

We've broken one line into several here, and cut it. Look at `offer_ttl`. It
should be 60 seconds. It says 45, followed by nine zeros because the JSON
handler of `slog` writes a duration in nanoseconds. Log the configuration once,
at the start. It answers half the questions that begin with "but I set it to".
Exercise 7 has you go further and refuse the misspelled name.

The configuration is read once and then stays as it is. We don't reload it while
the program runs. A restart takes a second or two, it goes through the same
checks, and afterward every part of the program agrees on the values.

## Who gets the last word

A server has one owner and one source of settings. `dispatchctl` sits on Ruben's
laptop, and he'd like to type the address of the server exactly never. So there
are more places to look. The usual order puts the closest to the keystroke
first:[^clig]

```mermaid
flowchart TD
  accTitle: The order in which a setting is looked up
  accDescr: A flag that was typed wins. Otherwise the environment variable is used, then the settings file, then the default in the program.
  A["--timeout"] -->|not typed| B[DISPATCH_TIMEOUT]
  B -->|empty| C[settings.json]
  C -->|not in it| D[the default]
```

_Figure: The more recently and deliberately you said something, the more it
counts._

A flag is for this command, a variable for this terminal, and a file for this
person. The real `dispatchctl` stops after the variable, and it needs very
little for that. It reads `DISPATCH_URL` and passes the result to `StringVar` as
the default. Then `--help` shows it as the default too, so never do this with a
secret. When there's a file as well, [`Fill`](./code/lessons/cli/layers.go) does
it for all flags together. It runs after `Parse`:

```go
func Fill(
	flags *flag.FlagSet, getenv func(string) string, file map[string]string,
) (from map[string]string, err error) {
	from = map[string]string{}
	flags.Visit(func(f *flag.Flag) { from[f.Name] = "--" + f.Name })

	var errs []error
	flags.VisitAll(func(f *flag.Flag) {
		if from[f.Name] != "" {
			return
		}
		from[f.Name] = "default"
		name := strings.ToUpper("DISPATCH_" + strings.ReplaceAll(f.Name, "-", "_"))
		value, source := getenv(name), name
		if value == "" {
			value, source = file[f.Name], "file"
		}
		if value == "" {
			return
		}
		from[f.Name] = source
		if err := f.Value.Set(value); err != nil {
			errs = append(errs,
				fmt.Errorf("%s from %s: %q: %w", f.Name, source, value, err))
		}
	})
	// ... a name in the file that is not a flag is an error, too
	return from, errors.Join(errs...)
}
```

`Visit` sees the flags that were typed, and `VisitAll` sees all of them. The
line that does the work is `f.Value.Set(value)`. Every flag already knows how to
parse a string. So a value from the environment or the file goes through the
same parser and the same checks as one that was typed.

It also returns where each value came from. That looked like a luxury until
Friday 6 November, the day we went live, when Ruben swore that an order didn't
exist. For him it didn't. His `dispatchctl` was from October, with the address
of the test server built in, and nothing on his screen said so. He has set
`DISPATCH_URL` for his whole account since.
[`settings`](./code/lessons/cli/settings/main.go) would have answered it in a
second, with the word `default` in the last column. This is what it prints when
somebody has made a choice:

```sh
$ DISPATCH_TIMEOUT=2s settings --url http://localhost:9000
SETTING  VALUE                  FROM
timeout  2s                     DISPATCH_TIMEOUT
url      http://localhost:9000  --url
```

If you support more than two sources, build this command.

### If there is a file

Let `os.UserConfigDir` choose the place. On Linux it's `$XDG_CONFIG_HOME` or
`~/.config`, on Windows `%AppData%`, and on a Mac
`~/Library/Application Support`.[^configdir] That last one surprises many who
expected `~/.config`, so print the path in your help.

For a few settings, JSON will do, because `encoding/json/v2` is already there.
Treat an unknown name as an error, as `Fill` does. A file outlives the person
who knows what was in it, and `ulr` would sit in it for years:

```text
timeout from file: "10": parse error
file: there is no setting "ulr"
```

JSON has no comments. If people are going to write the file by hand and explain
themselves in it, use TOML with `github.com/BurntSushi/toml`, which requires no
other modules.[^toml] Take YAML when the people who run your program live in
YAML already. In that case mind the import path. `gopkg.in/yaml.v3`, which half
the internet still tells you to use, comes from a repository whose README
declares it unmaintained.[^yaml-old] The YAML organization continues it as
`go.yaml.in/yaml`, and version 4.0.0 came out in November 2026.[^yaml-new]

For a server we use a file only when a setting has structure, such as a fee per
zone. Then one variable holds the path, and the file goes through `Load` with
everything else. Things that change while you watch, like switching a feature on
for ten percent of customers, belong in the database.

## Settings that must not be read

The password in `DATABASE_URL` is a setting like the others until somebody
prints it. [Chapter 25](./security.md) deals with secrets in depth. How they get
in and how they leak out belongs here.

Never take a secret as a flag. On Linux, `/proc` holds the whole command line of
a process,[^cmdline] and `ps` usually shows it to the other users of the
machine. The shell also writes it into its history.

An environment variable is better, and still not good. Every program you start
inherits it, unless you set `cmd.Env`. The systemd manual says outright that
environment variables aren't suitable for secrets, since unprivileged users can
ask the service manager for them.[^systemd] It offers credentials, which are
files. Docker's documentation shows secrets as files too, and passes their path
in a variable that ends in `_FILE`.[^docker] Supporting that takes a few lines:

```go
func SecretText(getenv func(string) string, name string) (string, error) {
	value, path := getenv(name), getenv(name+"_FILE")
	if path == "" {
		return value, nil
	}
	if value != "" {
		return "", fmt.Errorf("%s and %s_FILE are both set", name, name)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("%s_FILE: %w", name, err)
	}
	return strings.TrimRight(string(data), "\r\n"), nil
}
```

Don't forget the last line. Editors end a file with a line break. A password
that ends in one is wrong, and no log will show you why. And if somebody sets
both variables, say so, because one of the two is out of date.

Dispatch still takes `DATABASE_URL` from the environment. We'd accept that for a
service on machines that only we can log in to, and in anything new we'd start
with the `_FILE` version. On a laptop you can also ask for a password.
`term.ReadPassword` reads one without showing it.

### The password that prints itself

The usual protection is a type with a `String` method that hides the value:

```go
type Shy string

func (Shy) String() string { return "[redacted]" }
```

It is less protection than it looks. We put a `Shy` of `hunter2` in a struct and
[printed it](./code/lessons/cli/secret_test.go) in seven ways:

| How                                    | What comes out                     |
| -------------------------------------- | ---------------------------------- |
| `fmt.Printf("%v", c)`                  | `{:8080 [redacted]}`               |
| `fmt.Printf("%+v", c)`                 | `{Addr::8080 Password:[redacted]}` |
| `slog`, text handler                   | `[redacted]`                       |
| `fmt.Printf("%#v", c.Password)`        | `"hunter2"`                        |
| `json.Marshal(c)`                      | `"Password":"hunter2"`             |
| `slog`, JSON handler                   | `"Password":"hunter2"`             |
| `fmt.Println` with an unexported field | `{hunter2}`                        |

The first three rows are what people test. JSON has never heard of `String`, and
the JSON handler is the one you use in production. The last row is the mean one.
`fmt` can't call methods on a field that it isn't allowed to access, so it
prints what's inside.

`config.DatabaseURL` in Dispatch is of this kind. It's safe because `Config` has
a `LogValue` method that `slog` asks before anything else, and it lists each
field by hand ([chapter 20](./logs-metrics-traces.md)). For a secret that
travels further, hide it better:

```go
// Secret is a value that doesn't print. Reveal returns it.
type Secret struct{ value *string }

func (Secret) String() string               { return "[redacted]" }
func (Secret) GoString() string             { return "[redacted]" }
func (Secret) MarshalText() ([]byte, error) { return []byte("[redacted]"), nil }
```

`GoString` answers `%#v`, and `MarshalText` answers JSON. The pointer is for the
last row, where `fmt` prints an address and stops. To use the value you have to
write `password.Reveal()`, and you can search the code for that word.

There is one more leak, and your own error handling opens it:

```text
parse "postgres://dispatch:hunter2@db:54 32/dispatch": invalid port ":54 32"
  after host
```

That is `url.Parse`, repeating what it was given. We've broken the line to fit.
Wrap this error with `%w`, as [chapter 4](./errors.md) told you to, and one
mistyped port puts the password in the log. So `Load` drops the error, and says
"must be a postgres:// URL".

## A library for the settings?

Our reader is about 75 lines, and nobody has to learn it. A library has to beat
that. We gave three of them
[the same three settings](./code/libs/settings/settings.go).

`viper` is the one that you'll meet most often. It merges files, flags, and the
environment in a fixed order, and this is its trap:

```go
v.SetEnvPrefix("DISPATCH")
v.AutomaticEnv()
// ... read a file with offer_couriers and offer_ttl
err := v.Unmarshal(&c)
```

```text
{Addr: OfferCouriers:4 OfferTTL:1m0s} <nil>
```

`DISPATCH_ADDR` was set to `:9000`, and `Addr` is empty. There's no error.
`AutomaticEnv` looks at a variable when somebody asks for its key. `Unmarshal`
only asks for the keys that viper has heard of, from a file or a default, and
nobody had mentioned `addr`. Give every key a default and it works. Or try the
option `ExperimentalBindStruct`, whose name tells you how settled it is.

viper also treats all keys as case insensitive.[^viper] Its package-level
functions share one global instance, so any package can read any setting at any
time. That's `os.Getenv` in the middle of the rush again, with more features.

`caarlos0/env` fills a struct from tags. This is ours, without the tags of the
other two:

```go
type Config struct {
	Addr          string        `env:"ADDR" envDefault:"127.0.0.1:8080"`
	OfferCouriers int           `env:"OFFER_COURIERS" envDefault:"3"`
	OfferTTL      time.Duration `env:"OFFER_TTL" envDefault:"45s"`
}
```

The `DISPATCH_` in front of the names comes from the option `Prefix`, once for
all of them.

`env` reports all mistakes together, as we do, and names the fields, where our
reader names the variables:

```text
env: parse error on field "OfferCouriers" of type "int": strconv.ParseInt:
  parsing "many": invalid syntax; parse error on field "OfferTTL" of type
  "time.Duration": unable to parse duration: time: missing unit in duration "60"
```

It checks types, and on request that a variable is set, and stops there. With
`OFFER_COURIERS=-3` you get minus three couriers and no error, so you write a
`Validate` method. That's still a good bargain at thirty settings, and it brings
no other modules.

`koanf` merges sources too, but you load them one after another and the later
one wins. The order is there in your code.

| On 30 December 2026    | caarlos0/env     | koanf                  | viper              |
| ---------------------- | ---------------- | ---------------------- | ------------------ |
| Version, released      | 11.4.2, Nov 2026 | 2.4.1, Oct 2026        | 1.21.0, Sep 2025   |
| Reads                  | The environment  | What you load          | Files, flags, more |
| Who decides the order  | One source       | You                    | viper              |
| Modules in the program | 1                | 5, plus one per source | 13                 |

Write it by hand until it bores you. For a service with many settings, use
`caarlos0/env` with a `Validate` of your own. Use koanf if you really have files
and layers. We wouldn't start with viper today, and we wouldn't rip it out of a
program that works either. Create an instance with `viper.New()`, and turn it
into a struct in `main`.

Whichever you take, the shape stays the same. One function reads it all, checks
it all, and returns a struct or an error, before anything else happens.

## Cheat sheet

| Situation                   | Do this                                                           |
| --------------------------- | ----------------------------------------------------------------- |
| Parse flags for one command | `flag.NewFlagSet(name, flag.ContinueOnError)`                     |
| Refuse leftover words       | `if flags.NArg() > 0` after `Parse`                               |
| Switch a boolean flag off   | `--dry-run=false`, with the `=`                                   |
| Use your own type as a flag | `flags.TextVar` (Go 1.19), with `UnmarshalText` and `MarshalText` |
| See which flags were typed  | `flags.Visit`                                                     |
| Keep `main` empty           | `os.Exit(run(ctx, os.Args[1:], os.Stdout, …))`                    |
| Report a bad command line   | stderr, exit code 2                                               |
| Report a failure            | stderr, exit code 1                                               |
| Align columns               | `tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)`, then `Flush`           |
| Ask whether it's a terminal | `term.IsTerminal(int(f.Fd()))`                                    |
| Stop politely, then at once | `signal.NotifyContext`, `context.AfterFunc(ctx, stop)`            |
| Start a program             | `exec.CommandContext`, separate words, no shell                   |
| Make its timeout count      | `cmd.WaitDelay = 5 * time.Second` (Go 1.20)                       |
| Read settings               | One `Load(getenv)`, called by `main`, all errors joined           |
| Order the sources           | Flag, environment, file, default                                  |
| Take a secret               | From a file, never from a flag                                    |

## Self-check

1. `dispatchctl payout 2026-10-12 --dry-run` paid everybody, and no error was
   reported. Which two parts of the program could have noticed, and why did
   neither of them?
2. Why does `run` in `dispatchctl` return an `int`, when `run` in `dispatchd`
   returns an `error`?
3. A script runs `dispatchctl … --json | jq …` every night and has reported
   success for a week, although the server was down. What did the script see?
4. You give an external command a timeout of ten seconds, and the call returns
   after two minutes. What could have kept it?
5. `Load` returns every problem, and not only the first. When would it be wrong
   to do that?
6. A secret type has a `String` method that returns `[redacted]`, and the
   password is in the log. Name two ways it got there.

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** A `FlagSet` has a boolean `--dry-run` and an `Int64` `--courier`.
   Predict both values and the remaining arguments for these four lines, then
   check: `--dry-run --courier=212`, `--dry-run=0 --courier 1_000`,
   `-- --dry-run`, and `--dry-run - --courier 212`.
2. **Easy.** In `dispatch-flat`, make `dispatchctl --help` print its usage to
   stdout and exit with 0. `dispatchctl` without arguments should stay as it is.
   Why?
3. **Easy.** This job runs every Monday. The mail with the total has been empty
   twice, and the job was green both times. Find out why, and repair it.

   ```sh
   #!/bin/bash
   dispatchctl payouts show --week "$1" --json |
     jq '.payouts | length' > total.txt
   mail -s "Couriers paid" nadia@example.com < total.txt
   ```

4. **Medium.** Repair `--courier 0404` in `dispatch-flat`. Write a flag type
   that reads ids in base 10 and refuses zero, negative numbers, and `0x1F`.
   Test it with `0212`.
5. **Medium.** This function compresses an export. List the file names that
   break it, and rewrite it without a shell.

   ```go
   func pack(name string) error {
   	return exec.Command("sh", "-c", "gzip -c "+name+" > "+name+".gz").Run()
   }
   ```

6. **Medium.** Find four faults in this function, and say who meets each of them
   and when.

   ```go
   func load() Config {
   	dsn := os.Getenv("DATABASE_URL")
   	if dsn == "" {
   		dsn = "postgres://dispatch:dispatch@db.internal/dispatch"
   	}
   	if _, err := url.Parse(dsn); err != nil {
   		log.Fatalf("bad DATABASE_URL: %v", err)
   	}
   	couriers, _ := strconv.Atoi(os.Getenv("DISPATCH_OFFER_COURIERS"))
   	return Config{DSN: dsn, OfferCouriers: couriers}
   }
   ```

7. **Medium.** Refuse to start when the environment has a variable that begins
   with `DISPATCH_` and isn't a setting. Name the closest one that is. Where do
   you get the list of settings from, so that nobody has to keep it up to date?
8. **Hard.** `payouts run` should ask "Pay 320 couriers?" and go on only after
   `yes`. Decide what happens in a script, on Ctrl-D, after just Enter, and with
   `--yes`. Write it so that a test needs no terminal.

## Sources

[^flag]:
    The Go Authors, [_Package flag_](https://pkg.go.dev/flag), section "Command
    line flag syntax", Go 1.27 documentation.

[^posix]:
    The IEEE and The Open Group,
    [_POSIX.1-2024, Utility Conventions_](https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap12.html),
    guidelines 9 and 13, 2024.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28),
    section "flag", read on 30 December 2026.

[^uber]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#exit-once),
    section "Exit Once".

[^bash]:
    Free Software Foundation,
    [_Bash Reference Manual_](https://www.gnu.org/software/bash/manual/html_node/Exit-Status.html),
    section "Exit Status", version 5.3, 2025.

[^exit]:
    The Go Authors, [_Package os_](https://pkg.go.dev/os#Exit), function `Exit`,
    Go 1.27 documentation.

[^signal]:
    The Go Authors, [_Package signal_](https://pkg.go.dev/os/signal), section
    "SIGPIPE", Go 1.27 documentation.

[^tabwriter]:
    The Go Authors,
    [_Package tabwriter_](https://pkg.go.dev/text/tabwriter#Writer), type
    `Writer`, Go 1.27 documentation.

[^nocolor]:
    [_NO_COLOR: disabling ANSI color output by default_](https://no-color.org/),
    an informal standard from 2017.

[^clig]:
    Aanand Prasad, Ben Firshman, Carl Tashian, and Eva Parish,
    [_Command Line Interface Guidelines_](https://clig.dev/), sections
    "Interactivity" and "Configuration".

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "os/signal", 2026.

[^notify]:
    The Go Authors,
    [_Package signal_](https://pkg.go.dev/os/signal#NotifyContext), function
    `NotifyContext`, Go 1.27 documentation.

[^exec]:
    The Go Authors, [_Package exec_](https://pkg.go.dev/os/exec), overview and
    type `Cmd`, Go 1.27 documentation.

[^node]:
    OpenJS Foundation,
    [_Node.js: Child process_](https://nodejs.org/api/child_process.html),
    function `child_process.exec()`.

[^cobra]:
    [_github.com/spf13/cobra_](https://github.com/spf13/cobra/tree/v1.10.2),
    README of version 1.10.2.

[^cobra-args]:
    [_Cobra User Guide_](https://github.com/spf13/cobra/blob/v1.10.2/site/content/user_guide.md#positional-and-custom-arguments),
    section "Positional and Custom Arguments", version 1.10.2.

[^urfave]:
    urfave/cli,
    [_Migration Guide: v2 to v3_](https://github.com/urfave/cli/blob/v3.17.1/docs/migrate-v2-to-v3.md),
    version 3.17.1.

[^twelve]:
    Adam Wiggins,
    [_The Twelve-Factor App: Config_](https://12factor.net/config), last
    updated 2017.

[^setenv]:
    The Go Authors, [_Package testing_](https://pkg.go.dev/testing#T.Setenv),
    method `T.Setenv`, Go 1.27 documentation.

[^configdir]:
    The Go Authors, [_Package os_](https://pkg.go.dev/os#UserConfigDir),
    function `UserConfigDir`, Go 1.27 documentation.

[^toml]:
    [_github.com/BurntSushi/toml_](https://github.com/BurntSushi/toml/tree/v1.6.0),
    version 1.6.0, December 2025.

[^yaml-old]:
    Gustavo Niemeyer,
    [_github.com/go-yaml/yaml_](https://github.com/go-yaml/yaml), README, read
    on 30 December 2026.

[^yaml-new]:
    The YAML organization,
    [_go-yaml_](https://github.com/yaml/go-yaml/tree/v4.0.0), README of version
    4.0.0, 2026.

[^cmdline]:
    Linux man-pages project,
    [_proc_pid_cmdline(5)_](https://man7.org/linux/man-pages/man5/proc_pid_cmdline.5.html),
    version 6.20.

[^systemd]:
    systemd,
    [_systemd.exec_](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html),
    setting `Environment=`.

[^docker]:
    Docker,
    [_Manage secrets securely in Docker Compose_](https://docs.docker.com/compose/how-tos/use-secrets/).

[^viper]:
    [_github.com/spf13/viper_](https://github.com/spf13/viper/tree/v1.21.0),
    README of version 1.21.0.

## Further reading

- [_Command Line Interface Guidelines_](https://clig.dev/), cited above. A long
  page about being polite to people who type. Read it before you name your first
  flag.
- Russ Cox, [_Command PATH security in Go_](https://go.dev/blog/path-security),
  The Go Blog, 2021. Why `exec.Command` stopped trusting the current directory.
- [_The Twelve-Factor App_](https://12factor.net/). Short, and worth reading in
  full, if only to know what people mean when they cite it at you.
- The documentation of [`os/exec`](https://pkg.go.dev/os/exec#Cmd), field
  `WaitDelay`. It is the most careful paragraph about pipes that you'll read
  this year.
