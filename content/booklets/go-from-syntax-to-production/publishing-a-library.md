---
title: Designing and publishing a library
summary:
  Taking the money code out of two services, giving it an API that can be kept,
  and publishing eight versions of it to a module proxy on your own machine.
type: open
status: draft
tags: [go, modules, api-design, versioning]
last-verified: 2026-12-30
chapter: 13
terms:
  API design: "#what-you-show-is-what-you-keep"
  minor unit: "#what-an-amount-is-made-of"
  rounding: "#half-a-cent-318-times"
  allocation: "#what-an-amount-is-made-of"
  Example function: "#documentation-that-can-fail"
  module proxy: "#a-shelf-of-your-own"
  GOPROXY protocol: "#a-shelf-of-your-own"
  gorelease: "#version-zero-is-for-being-wrong"
  apidiff: "#what-breaks-the-people-downstairs"
  "//go:fix inline": "#a-rename-that-callers-dont-have-to-do"
  retract: "#the-friday-release"
  major version suffix: "#version-2-is-another-module"
  Deprecated: "#telling-people-to-leave"
  pkg.go.dev: "#the-steps-we-didnt-run"
---

# Designing and publishing a library

## TL;DR

- Extract a library when two programs already share the code and one person will
  answer for it. Move it first, unchanged. Improve it in the next version.
- Everything exported is a promise from v1.0.0 on, and so is the text that your
  types write. Hide the fields, export late, and make the caller choose whatever
  two callers could want differently.
- Practice on a module proxy of your own. It's a directory with four kinds of
  files, and the `go` command reads it through a `file://` address.
- Let `gorelease` choose the version number. It compares signatures, so it can't
  see that you changed what a function returns.
- Never replace a published version. Retract it in a higher one. A breaking
  change gets a new import path that ends in `/v2`.

## Half a cent, 318 times

On the first Wednesday of December, Nadia Rahman from finance goes through the
orders since Dispatch went live. Two of her sheets disagree. According to the
invoices, the restaurants owe 3.18 euros more commission than they do according
to Dispatch. On four weeks of turnover it's nothing, and she would like to know
which of the two programs can't count.

Ines sorts the rows by difference. There are 318 orders in the list, each of
them off by exactly one cent. Every one has a price that ends in fifty, and the
number in front of the fifty is always even. An order for 38.50 is off. One for
39.50 is fine.

The commission is nine percent. The order service writes the invoices, and it
computes the commission like this:

```go
func invoiceFee(cents int64) int64 {
	return (cents*9 + 50) / 100
}
```

Dispatch needs the same number, for a sheet that shows what is left of each
order after the commission and the courier:

```go
func statementFee(cents int64) int64 {
	fee, rest := cents*9/100, cents*9%100
	if rest > 50 || rest == 50 && fee%2 == 1 {
		fee++
	}
	return fee
}
```

[`drift`](./code/modproxy/drift/drift.go) holds both, and runs them side by
side:

```go
fmt.Println(invoiceFee(3850), statementFee(3850)) // 347 346
fmt.Println(invoiceFee(3950), statementFee(3950)) // 356 356
```

Nine percent of 38.50 is 3.465, and that lies exactly between two cents. The
first function goes up. The second goes to the even neighbor, which is 3.46.
This is called _rounding half to even_, and its point is that a long column of
halves doesn't creep upward. For 39.50 the even neighbor happens to be the upper
one, so the two agree and hide the problem.

You don't need two services to meet this. Python's `round` goes to the even
number, and JavaScript's `Math.round` goes up.[^py-round][^js-round] Ask them
for 346.5, and you get 346 and 347. Marit, who pays the couriers, wrote her
payout script in Python.

`invoiceFee` has another surprise, for refunds. Adding fifty to a negative
number moves it toward zero, so a restaurant that was charged 3.47 gets 3.46
back.

### It used to be one file

Dispatch had the code first, in `internal/money`. The order service couldn't
import that, because `internal` keeps other modules out
([chapter 7](./packages-and-layout.md)). So the file was copied in October, with
a comment on top that said to keep the two in sync. In November Nadia pointed
out that the contracts with the restaurants round half a cent up, and the copy
in the order service was changed. The comment raised no objection.

The first idea was to copy the file back. But couriers are paid by the
kilometer, and those amounts are rounded half to even. Nobody wanted to change
what couriers earn to please a spreadsheet. Each rule is right where it is. The
trouble is that a function deep in a copied file has chosen it, and its callers
don't know that there was a choice.

So the rule becomes an argument, and the code moves to a place that both
services can import. This is what it looks like in the end:

```go
fee, err := food.MulRate(9, 100, money.HalfUp)
```

### Should this be a library at all?

One of Rob Pike's Go proverbs says that a little copying is better than a little
dependency.[^proverbs] We believe it, and for a function of four lines we'd copy
again. This was some four hundred lines, with rules in them, and one copy had
already been corrected without the other.

Our test has three parts. Two programs use the code today, not one program and a
plan. It means the same thing in both. And somebody will answer for it when a
stranger writes. The nine percent fails the second part, so it stays in the
order service, where it can change on the day a contract does.

We also looked at who had done this before us, on 30 December 2026:

| Library                    | What it does                                       | For us                                |
| -------------------------- | -------------------------------------------------- | ------------------------------------- |
| `Rhymond/go-money` 1.0.15  | Whole cents and a currency. Released in April 2025 | Adds with a plain `+`, so it can wrap |
| `bojanz/currency` 1.5.1    | Decimals, symbols and formats for many locales     | More than one city needs              |
| `shopspring/decimal` 1.6.0 | Decimal numbers of any precision                   | A number, without a currency          |

`go-money` has nearly our design, and its arithmetic is the operators of
`int64`, without a check.[^gomoney] The author of `bojanz/currency` warns about
whole cents. They get awkward once you sort several currencies in a database, or
need fractions of a cent.[^bojanz] He's right about that. If you show prices in
forty countries, take his library. We have one city and a package that we can
read in ten minutes, so we kept it.

## What you show is what you keep

`go doc -short` prints the whole package on one screen, without the methods:

```sh
$ go doc -short .
var ErrCurrency = errors.New("money: unknown currency") ...
type Amount struct{ ... }
    func New(minor int64, c Currency) Amount
    func Parse(s string, c Currency) (Amount, error)
type Currency string
    const BHD Currency = "BHD" ...
    func ParseCurrency(code string) (Currency, error)
type RoundingMode int
    const HalfEven RoundingMode = iota + 1 ...
```

Read your own package this way before you publish it. After v1.0.0 you can add
lines to that screen, and you can never take one away. Go's own promise for its
standard library works like that: the APIs may grow, but not in a way that
breaks existing code.[^compat] `ioutil.ReadFile` has been deprecated since Go
1.16, and it's still there.

That thought decided most of the design. The fields of `Amount` are hidden, so
you get one from `New`, `Parse`, or arithmetic. Nobody can write to the cents
directly, and every change goes through code that checks for overflow. We can
also store an amount differently one day, without a new major version.

The zero value works. `var sum money.Amount` is zero money in no currency yet,
and it takes on the currency of the first thing you add. A loop that sums needs
no special case for its first round.

Errors are exported where a caller can do something about them. Somebody who
reads prices from a form will want `errors.Is(err, money.ErrSyntax)`, and
[chapter 4](./errors.md) has the table for the other cases.

The rounding modes start at one, and that is on purpose:

```go
const (
	HalfEven RoundingMode = iota + 1 // nearest, ties to the even unit
	HalfUp                           // nearest, ties away from zero
	Down                             // toward zero
)
```

A zero `RoundingMode` means that nobody chose, and `MulRate` refuses it. We
could have picked a default. Then the next Nadia would find out which.

For the same reason there are no settings. Somebody will suggest
`money.DefaultRounding`, a package variable that `main` sets once. It would
bring the first bug back, and this time the line that decides would be in
another repository than the line that rounds. If `MulRate` needed five more
choices, we'd give it a config struct. A struct can gain a field later, and a
parameter list can't gain a parameter.
[Chapter 23](./patterns-and-antipatterns.md) compares the ways to pass options.

Then there is what we left out. A `Float64` method was requested within a day,
and so were exchange rates, a symbol in front of the number, and a `MustParse`
that panics. The answer was no each time, since a no can turn into a yes in any
minor release.

## What an amount is made of

An amount is a whole number of _minor units_, the smallest coins of a currency,
next to the currency itself:

```go
type Amount struct {
	minor    int64
	currency Currency
}
```

`money.New(3850, money.EUR)` is 38.50 euros. How many decimals that has depends
on the currency. The ISO 4217 list gives the euro two, the yen none, and the
Kuwaiti dinar three.[^iso] That's why `cents / 100` doesn't belong in your
templates, however well it has worked so far.

An `int64` of cents goes up to 92 quadrillion euros, so overflow sounds like a
theoretical worry. Then somebody types a price with the zeros of another
currency, and it's multiplied by a quantity from a spreadsheet. Go's integers
wrap around without a word ([chapter 1](./values-types-control-flow.md)), so
`Add` checks:

```go
sum := a.minor + b.minor
// Overflow happened if both operands disagree in sign with the result.
if (a.minor^sum)&(b.minor^sum) < 0 {
	return Amount{}, fmt.Errorf("%w: %v + %v", ErrOverflow, a, b)
}
```

`^` is exclusive or, and it sets the sign bit where two numbers have different
signs. So the condition holds only when both inputs have one sign and the result
has the other. Two large debts that add up to a fortune are caught here.

`MulRate` has a subtler problem. Nine percent of 20 quadrillion euros is 1.8
quadrillion, which fits. But the division comes second, so on the way there the
product is 180 quadrillion, and an `int64` of cents ends at 92. So it multiplies
into 128 bits, with two functions from `math/bits` that most programmers never
meet:

```go
func mulDiv(x, y, den uint64) (quo, rem uint64, ok bool) {
	hi, lo := bits.Mul64(x, y)
	if hi >= den {
		return 0, 0, false
	}
	quo, rem = bits.Div64(hi, lo, den)
	return quo, rem, true
}
```

`Mul64` returns the upper and the lower half of the product. `Div64` divides
both halves at once, and panics if the quotient doesn't fit into 64 bits, which
is what the `if` prevents.[^bits] The remainder is what the rounding modes work
with, and there's no float anywhere.

### Three people split a bill

Chapter 1 lost two thirds of a cent and promised to look for them. Divide 5.00
by three, round each share, and you've handed out 5.01. Round down, and two
cents are left on the table. No rounding mode fixes this, because each share is
rounded without knowing about the others.

_Allocation_ splits the whole amount in one step:

```go
parts, err := money.New(500, money.EUR).Allocate(1, 1, 1)
fmt.Println(parts, err) // [1.67 EUR 1.67 EUR 1.66 EUR] <nil>
```

The arguments are ratios. When Wim gives an order to Aya halfway, the tip is
split by the meters that each of them rode, `Allocate(1900, 600)`. Every part is
rounded down, and the cents that remain go to the first parts, one each. It
isn't fair, but it's always the same, and the documentation says so. The sum is
exact, which is the only thing Nadia asked for.
[Chapter 22](./fuzzing-benchmarks-synctest.md) lets a fuzzer try to prove
otherwise.

### One text for JSON, SQL, and people

`Amount` has a `String` method that gives `"38.50 EUR"`. It also implements
`encoding.TextMarshaler`, and both of Go's JSON packages use that for a value
that has no JSON method of its own:

```go
out, err := json.Marshal(struct {
	Tip money.Amount `json:"tip"`
}{money.New(500, money.EUR)})
fmt.Println(string(out), err) // {"tip":"5.00 EUR"} <nil>
```

A string is right here. As a JSON number, 5.00 would reach JavaScript as a
float, without its currency. Two more methods, `Value` and `Scan`, put the same
text into a database column through `database/sql`. So there is one text form
for JSON, for storage, and for `fmt.Println`, and one place where it's written.
That's tidy. It'll also be the worst thing about this package, for one weekend
in December.

## Documentation that can fail

The first sentence of a package comment is what pkg.go.dev, the public site for
Go documentation, indexes and shows in its search results.[^about] Ours is
"Package money does arithmetic on amounts of money without floating point."
Names in square brackets, such as `[Amount]`, turn into links (Go 1.19).

Comments go stale, though, and no compiler reads them. _Example functions_ are
the part of the documentation that gets checked. They live in a `_test.go` file,
and their names say what they document, here the method `MulRate` of
`Amount`:[^examples]

```go
func ExampleAmount_MulRate() {
	fee, err := money.New(3850, money.EUR).MulRate(9, 100, money.HalfEven)
	fmt.Println(fee, err)
	// Output: 3.46 EUR <nil>
}
```

The site prints it below the method. `go test` runs it and compares what it
prints with the comment. Suppose somebody corrects the example, because everyone
in finance knows that it's 3.47:

```sh
$ go test .
--- FAIL: ExampleAmount_MulRate (0.00s)
got:
3.46 EUR <nil>
want:
3.47 EUR <nil>
FAIL
```

Without the `Output:` comment, an example is compiled and never run. That's
still useful for code that needs a network. Put examples in a package called
`money_test`, so that they import the library as a stranger would.

The README answers a different reader, one who hasn't decided yet. Ours says
what the package is, shows one call, and spends as many words on what it doesn't
do:

````md
# money

Amounts of money in Go, without floating point. An amount is a whole number of
minor units, such as cents, and a currency. Whatever could overflow, mix
currencies, or lose a cent is an error, or says how it rounds.

```sh
go get example.com/money
```

```go
fee, err := money.New(3850, money.EUR).MulRate(9, 100, money.HalfUp)
```

It does not convert currencies, and it does not format for a locale. It runs on
the two Go releases that the Go team supports.
````

The last sentence is a promise too, and we'll come back to whether we keep it.

Then add a file called `LICENSE`, with the exact text of a well-known license.
MIT, BSD-3-Clause, and Apache-2.0 are the usual ones, and ours is ISC. Without
one that it recognizes, pkg.go.dev shows only limited information about a
module.[^license] The public mirror may also drop its copy after a
while.[^mirror] You can look at the pages before anybody else does.
`go doc -http` (Go 1.25) starts a documentation server on your machine and opens
the browser.

## A shelf of your own

Publishing to the world means pushing a tag, and we'll get to it. But a public
version can't be taken back, and it would be nice to make the first mistakes
without an audience. All it takes is a directory.

When you run `go get`, the command normally talks to a _module proxy_, a server
that hands out modules by version. Chapter 11 pointed it at a directory instead,
which somebody had filled for you. Now you're the one who fills it. This works
because the `go` command sends plain `GET` requests without parameters. The
reference says outright that a fixed file system can be a proxy, and that a
`file://` address will do.[^proxy] These are the files:

```text The directory of a module proxy that serves one version of money
 proxy/example.com/money/@v/
 │
 ├── list          v0.1.0                              which versions there are
 ├── v0.1.0.info   {"Version":"v0.1.0","Time": ...}   when it was made
 ├── v0.1.0.mod    module example.com/money ...        its go.mod
 └── v0.1.0.zip    example.com/money@v0.1.0/ ...       its source
```

_Figure: A published module is four files whose names say what they are, so any
web server, or none, can be a proxy._

[`modproxy`](./code/modproxy/publish.go) is a small program that writes them.
Three of the files are trivial. The zip has rules, about sizes, about names that
differ only in case, and about which files to leave out.[^zip] Getting those
slightly wrong would teach you something false, so we use the package that the
Go team maintains for it, `golang.org/x/mod`. It earned its place in one line:

```go
var archive bytes.Buffer
if err := zip.CreateFromDir(&archive, m, dir); err != nil {
	return m, fmt.Errorf("pack %s: %w", m, err)
}
```

`m` is the module path and the version. The rest of the program reads the path
from `go.mod`, checks that path and version fit together, and writes the files.
It creates the three files of a version with `os.O_EXCL`, which fails if a file
exists. That flag is the most important thing in the program, and you'll see why
on Friday.

If a colleague should have it too, `modproxy -http 127.0.0.1:8113` serves the
directory. There isn't much to that part. The handler is the file server from
`net/http`. A version that doesn't exist is a file that doesn't exist, so the
answer is 404, as the protocol wants.

Everything from here on is one script. It works in a new temporary directory,
needs the network once to install two tools, and prints each command with its
output:

```sh
$ cd modproxy
$ ./walkthrough.sh
```

In the chapter we've left out some lines of that output, and broken those that
are too long for a page. The script leaves its directory behind and prints the
name at the end. You'll need it for the exercises.

You can also type along, in a new terminal. The source of each version is a
fresh copy of `money/`, changed by a patch from `modproxy/releases/`, such as
[the one for v0.1.0](./code/modproxy/releases/v0.1.0.patch). `money/` itself is
v1.1.0. These lines, run in the book's `code` directory, prepare v0.1.0:

```sh
(cd modproxy && go install .)
code=$PWD work=$(mktemp -d)
export GOPROXY="file://$work/proxy|https://proxy.golang.org"
export GONOSUMDB=example.com GOWORK=off
export GOMODCACHE="$work/cache" GOFLAGS=-modcacherw
cp -R money "$work/money" && rm -r "$work/money/v2"
cd "$work"
(cd money && git apply "$code/modproxy/releases/v0.1.0.patch")
```

The `|` has to be quoted, or the shell takes it for a pipe. It sends the `go`
command on to the public proxy when a file isn't on our shelf, as
[chapter 11](./modules-and-versions.md) did. The tools still have to come from
somewhere.

`GONOSUMDB` tells the `go` command not to look for our module in the public
checksum database, where it doesn't exist. Don't set `GOPRIVATE` here, although
it sounds right. It also means "don't use a proxy for these modules", and then
the command walks past the shelf you've just built.[^goprivate]

### v0.1.0, as it was

The first version is the file from Dispatch in a new place, with nothing
improved. In particular, its `MulRate` still rounds to even and has no third
argument. Moving code and changing it are two jobs, and if you do them in one
step, you can't tell which of them broke the build.

```sh
$ modproxy -dir money v0.1.0
published example.com/money@v0.1.0
```

Now be the order service. It gets a new module and a program that prints one
commission:

```sh
$ go mod init example.com/orders
go: creating new go.mod: module example.com/orders
...
$ go get example.com/money@latest
go: downloading example.com/money v0.1.0
go: added example.com/money v0.1.0
$ go run ./invoice
3.46 EUR
```

That is the wrong commission for an invoice. It came through the whole machinery
of Go modules, though, with a proxy, a version, a line in `go.mod`, and two
hashes in `go.sum`.

## Version zero is for being wrong

A version below v1.0.0 makes no promise of stability.[^versions] That's what
it's for. The two services are on it, everybody knows it may change, and now is
the time to find out that the API is wrong. We know one thing that is.

`MulRate` gets its third argument. What do you call a version that breaks its
callers? `gorelease` can tell. It's a tool from the Go project that compares
your module with its last published version and suggests a number:

```sh
$ go install golang.org/x/exp/cmd/gorelease@latest
$ gorelease
# example.com/money
## incompatible changes
Amount.MulRate: changed from func(int64, int64) (Amount, error) to ...
## compatible changes
Down: added
ErrRounding: added
...
# summary
Inferred base version: v0.1.0
Suggested version: v0.2.0
```

The tool calls itself experimental, and it's meant to become part of the `go`
command one day.[^gorelease] It has no release of its own, so the script pins
the commit from 21 December 2026. The engine inside it, `apidiff`, already
understands type parameters. We use it before every tag.

It reports the change as incompatible and accepts a minor version anyway, since
this is v0. The order service feels the difference after the upgrade:

```sh
$ go get example.com/money@latest
go: upgraded example.com/money v0.1.0 => v0.2.0
$ go build ./...
# example.com/orders/invoice
invoice/main.go:13:30: not enough arguments in call to food.MulRate
	have (number, number)
	want (int64, int64, money.RoundingMode)
```

It's a good break, because the compiler points at the exact line where somebody
has to decide something. With `money.HalfUp` in that place, the invoice says
3.47.

### One without a change

A week later nobody has wanted another change, and v1.0.0 is published. Compare
it with v0.2.0:

```sh
$ gorelease -version=v1.0.0
# summary
Inferred base version: v0.2.0
v1.0.0 is a valid semantic version for this release.
```

There is no list of changes, because not one line of code has changed. The
number says something about the authors. From now on, users can take every v1
release without fixing their code.[^versions]

So don't publish v1.0.0 because the code is finished. Do it when you'd rather
live with the API's mistakes than make your users pay for repairing them. The
opposite error exists too. A module that stays at v0 for five years, with a
thousand users, has made the promise and won't admit it.

## What breaks the people downstairs

The easy rule is to add and never to change or remove. The Go blog recommends
exactly that, and then spends a whole article on the exceptions.[^compatible] To
see what the tool makes of them, we wrote a tiny package about riders in
[two](./code/modproxy/compat/old/riders.go)
[versions](./code/modproxy/compat/new/riders.go), with one change of each kind:

```sh
$ apidiff ./compat/old ./compat/new
Incompatible changes:
- Limit: value changed from 3 to 5
- Nearby: changed from func(float64, float64) []Rider to ...
- Rename: removed
- Rider: old is comparable, new is not
- Store.All: added
Compatible changes:
- (*Client).Withdraw: added
- Config.Retries: added
- Rider.Zones: added
```

Two of these need a second look. `Nearby` got an optional parameter at the end,
`meters ...int`, and every existing call still compiles. But its type has
changed, so code that stores the function in a variable or passes it along
breaks. And look at `Zones`, which is in both lists. Adding a field is
compatible. This field is a slice, though. A struct with a slice in it can't be
compared with `==`, and can't be a map key.

| You change                                 | Who notices                          | The tool says                        |
| ------------------------------------------ | ------------------------------------ | ------------------------------------ |
| Remove or rename something exported        | Everybody who uses it                | Incompatible                         |
| A parameter or a result                    | Everybody who calls it               | Incompatible                         |
| Add `...int` at the end of the parameters  | Whoever uses the function as a value | Incompatible                         |
| Add a method to an interface               | Every type that implements it        | Incompatible                         |
| Add a slice, map, or function field        | Whoever compares the struct          | Incompatible                         |
| The value of a constant                    | Whoever stored it, or sized an array | Incompatible                         |
| Add a function, a method, or a plain field | Literals without field names, rarely | Compatible                           |
| The text of an error, a default, an order  | Whoever relied on it                 | Nothing                              |
| The `go` line in `go.mod`                  | Users with an older Go               | `gorelease` asks for a minor version |

The interface in the fourth row is why you accept interfaces and return structs
([chapter 3](./structs-methods-interfaces.md)). A struct can get a new method in
any release. An interface that strangers implement is finished on the day it's
published. If you own one that must grow, define a second interface and check
for it at run time.[^compatible]

The row that says "Nothing" deserves more fear than the rest. In the riders
package there was one more change, and the tool never mentioned it: `Wait` now
returns 20 seconds, and used to return 50. The documentation of `apidiff` states
plainly that no tool can detect changes in behavior.[^apidiff] Somebody out
there has built a progress bar on those 50 seconds.

### A rename that callers don't have to do

Version 1.1.0 adds `Allocate`, for the couriers who share a tip. It also adds
`Code` to `Currency`, which makes the method `CurrencyCode` on `Amount` look
like a leftover. We can't remove it. We can mark it:

```go
// CurrencyCode returns the ISO 4217 code of the amount.
//
// Deprecated: use a.Currency().Code(). Version 2 has no CurrencyCode.
//
//go:fix inline
func (a Amount) CurrencyCode() string { return a.Currency().Code() }
```

A paragraph that starts with `Deprecated:` is a convention that tools
understand. pkg.go.dev hides the documentation of such a name by
default,[^doc-comment] and staticcheck reports each use of it.[^sa1019] Nothing
stops working.

The other comment is newer, and we like it a lot. `//go:fix inline` tells
`go fix` (Go 1.26) that a call to this function may be replaced by the
function's body.[^inliner] The rename arrives as a command:

```sh
$ go get example.com/money@latest
go: upgraded example.com/money v0.2.0 => v1.1.0
$ go fix -diff ./...
...
-	fmt.Println(fee.Decimal(), fee.CurrencyCode())
+	fmt.Println(fee.Decimal(), fee.Currency().Code())
```

Run it again without `-diff` and the change is made. It works on functions,
constants, and type aliases. The tool takes care of the order in which arguments
are evaluated. It refuses some functions altogether, such as one with a `defer`
in it.

Look at the body of `CurrencyCode` once more. It used to be
`string(a.currency)`, which is shorter and does the same. But `currency` is a
hidden field, and a caller's package can't mention it. We tried a body like
that, and `go fix` passed over the call without a word. So write one that your
user could have typed.

`gorelease` proposed the number again, and it objects if you try a smaller one:

```sh
$ gorelease -version=v1.0.1
...
v1.0.1 is not a valid semantic version for this release.
There are compatible changes, but the minor version is not incremented
over the base version (v1.0.0).
```

## The Friday release

On Friday 18 December, Leyla of the product team asks whether amounts could have
the currency in front. "EUR 38.50" is what the new receipts will look like. It's
ten past four, and Ines knows the line. She changes `String`. She changes
`UnmarshalText` to match, updates the tests, and all of them pass, including the
one that writes an amount and reads it back. Kofi reads the change and approves
it. The tool agrees too:

```sh
$ gorelease
# summary
Inferred base version: v1.1.0
Suggested version: v1.1.1
```

By five the order service has upgraded. It keeps the fees of each day in a file,
one per line, and adds them up at night:

```sh
$ go run ./total fees.txt
money: unknown currency: "3.47"
```

The file says `3.47 EUR`. The code now expects the currency first, finds `3.47`
there, and gives up. The test that wrote an amount and read it back was no help,
because it used the new code for both halves. Files, database columns, and the
JSON that other services had already sent were all written by the old one.

Nobody had thought of that string as part of the API. It is in no signature. But
it has left the building, and it can't be changed any more than `MulRate` can.
The test that would have caught this starts from a fixed text, written down by
hand, such as `"38.50 EUR"`. Above it is a comment that says never to edit it.

### Don't move the tag

It's twenty past five. The quick way out is to put the old code back and publish
it as v1.1.1 again, before anybody notices. With a Git tag that's one command
with `--force`. Our proxy has a better character than Git:

```sh
$ modproxy -dir money v1.1.1
modproxy: example.com/money@v1.1.1: published already, and a published
version never changes
```

We forced it, to show you what happens. In the script, the files of v1.1.1 are
deleted and written anew with the good code. Then the order service is built on
a machine that has never seen the bad version, which is what CI does:

```sh
$ go build ./...
go: downloading example.com/money v1.1.1
verifying example.com/money@v1.1.1: checksum mismatch
	downloaded: h1:nWFirZVl...
	go.sum:     h1:vz5E+6Af...

SECURITY ERROR
...
```

Your two hashes may differ from ours. They cover every file in the zip, so a
comma in the README is enough to change them. What counts is that they differ
from each other.

From the outside, a helpful author and an attacker look the same. Everybody who
got v1.1.1 in that hour has a `go.sum` with the old hash. Their next build on a
clean machine fails with the word SECURITY in capitals.

For a public module, the forced tag doesn't even repair anything. The mirror can
go on serving the copy it has, which is the bad one.[^mirror] Whoever fetches
from your repository gets the error instead. And the checksum database remembers
the first version for everyone, including people who arrive next year.

### Take it back in public

What you can do is publish a higher version that says so. v1.1.2 has the code of
v1.1.0, and one new line in its `go.mod`:

```text
module example.com/money

go 1.27.0

retract v1.1.1 // String and MarshalText changed their format. Use v1.1.2.
```

A _retraction_ doesn't delete anything. Builds that use v1.1.1 keep working,
because breaking them wouldn't help anybody. But the version disappears from
lists, `@latest` skips it, and people who have it are told:[^retract]

```sh
$ go list -m -u example.com/money
example.com/money v1.1.1 (retracted) [v1.1.2]
$ go list -m -versions example.com/money
example.com/money v0.1.0 v0.2.0 v1.0.0 v1.1.0 v1.1.2
$ go get example.com/money@v1.1.1
go: warning: example.com/money@v1.1.1: retracted by module author: String
and MarshalText changed their format. Use v1.1.2.
go: to switch to the latest unretracted version, run:
	go get example.com/money@latest
```

Your comment is what they get to read, so say what's wrong and where to go.
pkg.go.dev hides the version too.[^mirror]

Note who isn't told. `go build` with v1.1.1 prints nothing at all. The `go`
command reads retractions from the newest version of the module, so somebody has
to ask about updates first. On Friday evening, Ines also wrote a message to the
three people who use the library.

If the accident is the version number itself, say a v1.9.0 that was meant to be
v1.0.9, publish v1.9.1 and let it retract both. A version may retract itself,
and `@latest` goes back to the highest one that is left.[^retract] Keep the old
`retract` lines when you add a new one. Only the newest `go.mod` counts, for
retractions and for the `Deprecated:` comment you'll meet below. A line that is
missing there is forgotten.

## Version 2 is another module

In the first days of January, Nadia sends a screenshot. A supplier in Osaka has
billed the couriers' new phone mounts, 48,000 yen, and the overview shows
"480.00 jpy". The import had written the currency in lowercase:

```sh
$ go run ./price 48000 JPY
48000 JPY
$ go run ./price 48000 jpy
480.00 jpy
```

`Currency` is a string type, so `money.Currency("jpy")` compiles, and so would
`money.Currency("lunch")`. The package doesn't know a "jpy" and assumes two
decimals. An amount like that fails when it's encoded, but by then somebody has
paid from the overview. The documentation of `New` tells you to use
`ParseCurrency` for codes from outside. It's a polite way of saying that the
type is wrong.

We could make `New` return an error. That changes a signature, and so does every
other cure, because the flaw is the type. In v2, `Currency` is a struct with
hidden fields. The only currencies that exist are the variables in the package,
what `ParseCurrency` returns, and none:

```go
type Currency struct {
	code     string
	decimals int
}
```

If you write TypeScript, this is the place where you'd want a union of string
literals. Go hasn't got one, and a type that others can't construct is as close
as it gets.

One hole is left. Go has no constants of a struct type, so `EUR` is a variable,
and `money.EUR = money.USD` compiles in any package that imports v2. We wrote
"Do not assign to them" above the list and live with that.

### The number goes into the import path

In npm, a breaking release is a new number in `package.json`, and the import
stays the same. In Go, the same import path has to stay compatible
([chapter 11](./modules-and-versions.md)). An incompatible package needs another
one, and that's where the major version goes:[^v2-path]

```go
import "example.com/money/v2"
```

The package inside is still called `money`, and your code still says
`money.New`. To the `go` command, `example.com/money/v2` is another module with
a history of its own. Our program refuses to mix them up, and so does the real
thing:

```sh
$ modproxy -dir money v2.0.0
modproxy: example.com/money@v2.0.0: invalid version: should be v0 or v1,
not v2
```

There are two ways to keep both in one repository:

```text Two layouts for a second major version in one Git repository
 a directory                      a branch
 ┌──────────────────────────┐     ┌──────────────────────────┐
 │ money/                   │     │ main         tags v2.x.x │
 │   go.mod    .../money    │     │   go.mod    .../money/v2 │
 │   amount.go              │     │   amount.go              │
 │   v2/                    │     ├──────────────────────────┤
 │     go.mod  .../money/v2 │     │ v1           tags v1.x.x │
 │     amount.go            │     │   go.mod    .../money    │
 └──────────────────────────┘     │   amount.go              │
   tags v1.x.x and v2.x.x         └──────────────────────────┘
```

_Figure: The `module` line decides which major version a directory is, so the
repository may keep the two side by side or on two branches._

We use the directory. Both versions are in one checkout, a fix for both is one
commit, and a new colleague can see that v1 exists. The price is a pair of
nearly equal files next to each other. The Go documentation now starts with the
branch.[^major] The Go blog recommended the directory in 2019, mainly for old
tools.[^v2-blog] Take the branch if you intend to stop working on v1 soon.

The nested `go.mod` makes `v2/` a module of its own, so it isn't part of the zip
of v1. You can check that on your own shelf with `unzip -l`. Do it once for any
module, before a stranger downloads your test videos.

`gorelease` can compare across the two paths, and reports sixteen incompatible
changes. Most are the same one, `EUR: changed from const to var`. The rest are
the ones we wanted:

```sh
$ gorelease -base=example.com/money@v1.1.2 -version=v2.0.0
...
Amount.CurrencyCode: removed
Currency: changed from string to struct{code string; decimals int}
...
v2.0.0 is a valid semantic version for this release.
$ modproxy -dir money/v2 v2.0.0
published example.com/money/v2@v2.0.0
$ go list -m -u example.com/money
example.com/money v1.1.2
```

The last answer is from the order service. There is a v2, and the command
doesn't mention it. It's another module, so it isn't an update of this one.

### Telling people to leave

Somebody still has to tell the users of v1. We publish one more version of it,
v1.1.3, with the comment from chapter 11 above the first line of `go.mod`:

```text
// Deprecated: use example.com/money/v2, where Currency is a closed set.
module example.com/money
```

`go get` prints that message. `go list -m -u` only puts the word `(deprecated)`
behind the module.[^deprecated]

```sh
$ go get example.com/money@latest
go: module example.com/money is deprecated: use example.com/money/v2, where
Currency is a closed set.
go: upgraded example.com/money v1.1.2 => v1.1.3
```

Publish v2 first and deprecate v1 second. In the other order you send people to
a door that isn't there yet. And say in the release notes what happens to v1
now. We fix bugs in it until the summer.

```text The versions of the two modules, from left to right
 example.com/money
 v0.1.0 ─ v0.2.0 ─ v1.0.0 ─ v1.1.0 ─ v1.1.1 ─ v1.1.2 ─────────── v1.1.3
 as moved breaks   promise  adds     mistake  retracts           deprecates
                                              v1.1.1             the module
 example.com/money/v2
                                                       v2.0.0 ───────────>
                                                       breaks
```

_Figure: Eight releases, and only two of them could break a caller on purpose._

### Moving one program at a time

Your users have to go and get v2 by its new path:

```sh
$ go get example.com/money/v2@latest
go: added example.com/money/v2 v2.0.0
```

What you gain is that both can be in one program. The order service has three
commands, and two of them move first:

```sh
$ go build ./...
$ go list -m all
example.com/orders
example.com/money v1.1.3
example.com/money/v2 v2.0.0
```

In a large codebase this is the difference between a week of small changes and
one enormous one. It also saves you when two of your dependencies want different
major versions. The limit is that the compiler sees two unrelated types. A v1
amount can't be added to a v2 amount, so you need a small conversion at the
border. Exercise 7 writes it.

The third command is the one with the yen. Its import changes, and the compiler
finds the bug that started all this:

```sh
$ go build ./...
# example.com/orders/price
price/main.go:19:46: cannot convert os.Args[2] (variable of type string) to
type money.Currency
```

After the change to `ParseCurrency`, the lowercase code is refused at the door:

```sh
$ go run ./price 48000 jpy
money: unknown currency: "jpy"
```

Was that worth it for a currency? For two services that we own, it was an
afternoon. For a library with strangers in it, think longer. Everybody has to
change every import, some never will, and you maintain two versions from that
day on. The Go documentation calls a major version a last resort.[^workflow] A
new function next to the old one, and a deprecated comment, would have been
enough for almost anything smaller than a wrong type.

If only names had changed, v1 could have done the work itself. Let the last v1
release import v2 and declare its types as aliases of the new ones. Turn each
old function into one line that calls the new one, and mark it
`//go:fix inline`. Then `go fix` rewrites the callers, imports included, if a
little untidily. Exercise 8 does it.

## The steps we didn't run

Everything above happened in one directory. For a public version you need a
repository that others can reach, and a module path that leads to it, such as
`github.com/you/money`. You don't need an account with Go, and there's no
registry to log in to.

Nothing in this book may leave the machine, so the commands below were **not
run** against a real host. They follow the official instructions, with
`gorelease` added.[^publish] We rehearsed the order, up to the public proxy, in
[`rehearse.sh`](./code/modproxy/rehearse.sh). There, a second directory plays
the part of GitHub.

### From nothing to v1.0.0

Open a new terminal first, because `GOPROXY` still points to the shelf in the
old one. Then the code gets its public name, once:

```sh
go mod init github.com/you/money   # or rename it, see below
go mod edit -go=1.26.0             # the oldest Go you test with
git init -b main
git remote add origin https://github.com/you/money
```

If the module exists already, `go mod edit -module=github.com/you/money` renames
it. That changes `go.mod` and nothing else, so imports of your own packages have
to follow by hand. Look at the second line as well. `go mod init` has just
written `go 1.27.5`, and we'll see in a moment what that does to your users.

This is a release, from the root of the repository:

```sh
go mod tidy
go vet ./... && go test -race ./...
git add --all
git commit -m "Prepare v0.1.0"
gorelease -base=none -version=v0.1.0
git tag v0.1.0
git push origin main v0.1.0
GOPROXY=https://proxy.golang.org go list -m github.com/you/money@v0.1.0
```

The commit comes before `gorelease`, which refuses a repository with uncommitted
changes. `-base=none` says that there is nothing to compare with, and only the
first release needs it. The tag is the release. The last line asks the public
mirror for the version, which makes the mirror fetch it.[^publish]

Then try it as a stranger. Run `go get github.com/you/money@v0.1.0` in an empty
module, and open `pkg.go.dev/github.com/you/money`.

Every later release repeats that block with its own number and with plain
`gorelease`. For v1.0.0 it's `gorelease -version=v1.0.0`. If no code has changed
since the last v0, there's nothing to commit, and the new tag goes on the same
commit. A retraction or a deprecation is an edit to `go.mod`, so it's released
like any other change.

### v2.0.0, and the tag that looks wrong

With the directory layout, v2 starts as a copy of the root:

```sh
mkdir v2
cp *.go go.mod LICENSE README.md v2/       # go.sum too, if there is one
cd v2
go mod edit -module=github.com/you/money/v2
```

If the module has packages in subdirectories, copy those and add `/v2` to the
imports between them. With branches there's no copy. `git branch v1` keeps the
old code, and the `go mod edit` line runs at the root of `main`. Make the change
that needed a new major version. Then release it, still inside `v2/`:

```sh
go mod tidy
go vet ./... && go test -race ./...
git add --all
git commit -m "Prepare v2.0.0"
gorelease -base=github.com/you/money@v1.0.0 -version=v2.0.0
git tag v2.0.0
git push origin main v2.0.0
GOPROXY=https://proxy.golang.org go list -m github.com/you/money/v2@v2.0.0
```

`-base` names your last v1. The tag is plain `v2.0.0`, although the code is in
`v2/`. We'd have guessed `v2/v2.0.0`, and in the rehearsal the `go` command
didn't see a tag of that kind. The major version never becomes a prefix. A
directory does, if the module isn't at the root of its repository:[^tags]

| Where `go.mod` is                  | Module path                     | Tag            |
| ---------------------------------- | ------------------------------- | -------------- |
| At the root                        | `github.com/you/money`          | `v1.2.0`       |
| In `v2/`                           | `github.com/you/money/v2`       | `v2.0.0`       |
| At the root of the branch for v2   | `github.com/you/money/v2`       | `v2.0.0`       |
| In `money/` of a larger repository | `github.com/you/tools/money`    | `money/v1.2.0` |
| In `money/v2/` of that one         | `github.com/you/tools/money/v2` | `money/v2.0.0` |

Several modules in one repository are released one by one, each with its own
tag. If one of them imports another, publish the imported one first. Then
`go get` the new version in the second, commit, and tag that.

### After the push

```mermaid
sequenceDiagram
  accTitle: What happens to a version after its tag is pushed
  accDescr: The author pushes a tag to the Git host. The first request for the version, from the author or a user, makes the public proxy fetch it from the host and keep a copy. The go command checks the hash with the checksum database, which keeps it forever. pkg.go.dev reads the same copy from the proxy.
  participant A as Author
  participant G as Git host
  participant P as Public proxy
  participant U as You, or the first user
  participant S as Checksum database
  participant D as pkg.go.dev
  A->>G: push tag v1.1.2
  U->>P: ask for v1.1.2
  P->>G: fetch the tag
  P-->>U: the version
  U->>S: is this the hash?
  D->>P: the zip, for the docs
```

_Figure: From the first request on, three services hold a copy of the version or
its hash, and the author controls none of them._

Between the first two arrows, only the Git host has the tag. One request from
anybody ends that, and the last line of the release block above makes one. So
treat the push as final.

The mirror keeps copies so that builds don't break when a repository disappears,
and its operators don't accept requests to remove a version.[^mirror] The
checksum database is a log that is only ever added to. If you tagged a commit
with a password in it, change the password.

Push the tag before you ask for it. If somebody asks the mirror for a version
that isn't there yet, it can take up to 30 minutes to look again.[^mirror] And
try a large change on volunteers first. `v2.0.0-rc.1` is a pre-release, which
promises nothing.[^versions] Volunteers have to ask for the `/v2` path to get
it, and nobody else notices.

pkg.go.dev learns about new versions from an index and adds them within
minutes.[^about] It shows the package comment, every exported name, and the
examples. Next to them it says whether there's a `go.mod`, a license that allows
redistribution, a tagged version, and a stable one. Stable means v1 or higher.

### A path on your own domain

The path is in every import of every user, so it's worth a small effort. With
`example.com/money` you can change hosts later without touching it. The page at
`https://example.com/money` needs one line in its `<head>`, and it names the
repository:[^vcs]

```html
<meta
  name="go-import"
  content="example.com/money git https://github.com/you/money"
/>
```

Serve the same line at `https://example.com/money/v2`, because the `go` command
asks at the path it's looking for.

## How old a Go

A library has one more line to think about, and we got it wrong. This is a
service that hasn't been upgraded and still says Go 1.26:

```sh
$ go get example.com/money/v2
go: upgraded go 1.26.0 => 1.27.0
go: added example.com/money/v2 v2.0.0
```

It wanted to add two prices, and its Go version changed. The library's `go` line
is a minimum for whoever imports it, and for whoever imports them.[^go-line]

Check that line before your first release. `go mod init` writes the exact
version you're running ([chapter 11](./modules-and-versions.md)). So a library
started today says `go 1.27.5`, and its users would need at least that patch
release.

Ours says 1.27.0. To find out whether it needs that, lower the line and see:

```sh
$ go mod edit -go=1.26.0
$ go build ./...
$ go vet ./...
amount_test.go:137:47: json.Marshal requires go1.27 or later (file is go1.26)
...
example_test.go:41:19: json.Marshal requires go1.27 or later (file is go1.26)
```

The library builds. Only its tests need 1.27, for `encoding/json/v2`. Our users
pay for the taste we have in tests, and the README promises something else. For
two services of our own, both on 1.27, we left it. A public library shouldn't,
and exercise 5 puts it right.

Go itself supports each release until there are two newer ones.[^releases]
Support the same two. Put the older one in the `go` line, and run the tests on
both in CI, the second time with `GOTOOLCHAIN=go1.26.12 go test ./...`. Raise
the line in a minor release, never in a patch. Don't go further back to be nice.
A user who can't upgrade Go gets no security fixes for the standard library
either, and your old `go` line won't change that.

> [!NOTE]
> Go 1.28: the release is expected in February 2027. With it, Go 1.26 goes out
> of support under that rule. A library that follows it can then move its `go`
> line to 1.27.

## Cheat sheet

| Situation                             | Do this                                            |
| ------------------------------------- | -------------------------------------------------- |
| See your API as others do             | `go doc -short .`, `go doc -http`                  |
| Choose the version number             | `gorelease`                                        |
| Check a number you chose              | `gorelease -version=v1.2.0`                        |
| Compare two packages                  | `apidiff old/path new/path`                        |
| Break something                       | In v0: a minor version. From v1 on: a `/v2` module |
| Rename something in v1                | Add the new name, `Deprecated:`, `//go:fix inline` |
| Let callers follow                    | `go fix -diff ./...`, then `go fix ./...`          |
| Undo a release                        | `retract v1.1.1 // why` in a higher version        |
| See retracted versions                | `go list -m -versions -retracted path`             |
| End a module                          | `// Deprecated: use …` above `module`              |
| Release from the root of a repository | `git tag v1.2.0`                                   |
| Release v2 from `v2/` at the root     | `git tag v2.0.0`                                   |
| Release from a directory `money/`     | `git tag money/v1.2.0`                             |
| First release of a module             | `gorelease -base=none -version=v0.1.0`             |
| Set the oldest Go for your users      | `go mod edit -go=1.26.0`                           |
| Use a directory as a proxy            | `GOPROXY=file:///path GONOSUMDB=example.com`       |
| Serve that directory                  | `http.FileServer(http.Dir(path))`                  |
| Pack a module zip                     | `zip.CreateFromDir` in `golang.org/x/mod/zip`      |
| Split money without losing a cent     | `amount.Allocate(1, 1, 1)`                         |

## Self-check

1. Why would it have been wrong to choose one rounding mode for the library and
   write it into the documentation?
2. v1.0.0 has the same code as v0.2.0. What did it change, and for whom?
3. A service was built with v1.1.1 on Friday at five. What does its next build
   do after the retraction, and when does somebody find out?
4. `gorelease` had no objection to v1.1.1. What would a tool have needed to
   know?
5. What would go wrong if `go get -u` moved a service from v1 to v2 of a module?
6. The library never uses anything from Go 1.27. How can its `go` line still
   stop a stranger's build?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Write an example for `Amount.Cmp` that shows an error for two
   currencies. Then add a second example for the same method, and find out how
   it has to be named.
2. **Easy.** Predict what `gorelease` says about each of these changes to
   `money`, then try them. A new method `IsZero`. The parameter `minor` of `New`
   is renamed to `cents`. A new text for `ErrSyntax`. `HalfEven` and `HalfUp`
   change places in the `const` block.
3. **Easy.** Somebody tagged v1.2.0 by accident, with the code of v1.1.3. Write
   the `go.mod` that takes it back, publish it to your proxy, and check what
   `@latest` gives.
4. **Medium.** This function divides a bill, and the tests of its author pass.
   Find three things wrong with it, and repair it.

   ```go
   func Split(total money.Amount, n int64) []money.Amount {
   	share, _ := total.MulRate(1, n, money.HalfUp)
   	parts := make([]money.Amount, n)
   	for i := range parts {
   		parts[i] = share
   	}
   	return parts
   }
   ```

5. **Medium.** Let `money` say `go 1.26.0` and keep its promise to users of Go
   1.26. Which files have to change, and which version number does the release
   get? `money/v2` needs the same.
6. **Medium.** Write a server that offers your proxy directory on localhost and
   prints each request. Then run `go get example.com/money@latest` against it
   with an empty module cache, and once more. Which files does it ask for, and
   what's different the second time?
7. **Medium.** Write `ToV2`, which turns a v1 amount into a v2 amount. Which v1
   amounts can't be converted, and what about the zero value?
8. **Hard.** Your module `example.com/geo` has a type `Point` and a function
   `Meters(a, b Point) float64`. In v2 the function is called `Distance`, and
   nothing else changes. Publish a last v1 release after which `go fix ./...`
   moves a caller to v2, including the import.

## Sources

[^py-round]:
    Python Software Foundation,
    [_Built-in Functions_](https://docs.python.org/3/library/functions.html#round),
    section `round`, Python 3 documentation.

[^js-round]:
    MDN contributors,
    [_Math.round()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/round),
    MDN Web Docs.

[^proverbs]:
    [_Go Proverbs_](https://go-proverbs.github.io/), collected from a talk by
    Rob Pike at Gopherfest, 2015.

[^gomoney]:
    Raimondas and contributors,
    [`calculator.go`](https://github.com/Rhymond/go-money/blob/v1.0.15/calculator.go),
    Rhymond/go-money 1.0.15, 2025.

[^bojanz]:
    Bojan Zivanovic,
    [_currency_](https://github.com/bojanz/currency/blob/v1.5.1/README.md),
    section "Design goals", version 1.5.1, 2026.

[^compat]:
    The Go Authors,
    [_Go 1 and the Future of Go Programs_](https://go.dev/doc/go1compat),
    go.dev.

[^iso]:
    SIX Group,
    [_ISO 4217 List One_](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml),
    published on 17 September 2026.

[^bits]:
    The Go Authors, [_Package bits_](https://pkg.go.dev/math/bits#Div64), Go
    1.27 documentation, 2026.

[^about]: The Go Authors, [_About pkg.go.dev_](https://pkg.go.dev/about).

[^examples]:
    Andrew Gerrand, [_Testable Examples in Go_](https://go.dev/blog/examples),
    The Go Blog, 2015.

[^license]:
    The Go Authors, [_License Disclaimer_](https://pkg.go.dev/license-policy),
    pkg.go.dev.

[^mirror]:
    The Go Authors,
    [_Go Module Mirror, Index, and Checksum Database_](https://proxy.golang.org/),
    section "FAQ".

[^proxy]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#goproxy-protocol), section
    "GOPROXY protocol".

[^zip]:
    The Go Authors,
    [_Package zip_](https://pkg.go.dev/golang.org/x/mod@v0.44.0/zip),
    golang.org/x/mod 0.44.0, 2026.

[^goprivate]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#environment-variables),
    section "Environment variables".

[^versions]:
    The Go Authors,
    [_Module version numbering_](https://go.dev/doc/modules/version-numbers),
    go.dev.

[^gorelease]:
    The Go Authors,
    [_gorelease_](https://pkg.go.dev/golang.org/x/exp/cmd/gorelease),
    golang.org/x/exp, version of 21 December 2026.

[^compatible]:
    Jean Barkhuysen and Jonathan Amsterdam,
    [_Keeping Your Modules Compatible_](https://go.dev/blog/module-compatibility),
    The Go Blog, 2020.

[^apidiff]:
    The Go Authors,
    [_Checking Go API Compatibility_](https://github.com/golang/exp/blob/master/apidiff/README.md),
    golang.org/x/exp, version of 21 December 2026.

[^doc-comment]:
    The Go Authors,
    [_Go Doc Comments_](https://go.dev/doc/comment#deprecations), section
    "Deprecations", go.dev.

[^sa1019]:
    Staticcheck, [_Checks_](https://staticcheck.dev/docs/checks/#SA1019),
    SA1019, staticcheck.dev.

[^inliner]:
    Alan Donovan,
    [_//go:fix inline and the source-level inliner_](https://go.dev/blog/inliner),
    The Go Blog, 2026.

[^retract]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-retract),
    section "retract directive".

[^v2-path]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#major-version-suffixes),
    section "Major version suffixes".

[^v2-blog]:
    Jean Barkhuysen and Tyler Bui-Palsulich,
    [_Go Modules: v2 and Beyond_](https://go.dev/blog/v2-go-modules), The Go
    Blog, 2019.

[^major]:
    The Go Authors,
    [_Developing a major version update_](https://go.dev/doc/modules/major-version),
    go.dev.

[^deprecated]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-module-deprecation),
    section "Deprecation".

[^workflow]:
    The Go Authors,
    [_Module release and versioning workflow_](https://go.dev/doc/modules/release-workflow),
    go.dev.

[^vcs]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#vcs-find),
    section "Finding a repository for a module path".

[^publish]:
    The Go Authors,
    [_Publishing a module_](https://go.dev/doc/modules/publishing), go.dev.

[^tags]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#vcs-version), section
    "Mapping versions to commits".

[^go-line]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-go), section "go
    directive".

[^releases]:
    The Go Authors,
    [_Release History_](https://go.dev/doc/devel/release#policy), section
    "Release Policy", go.dev.

## Further reading

- Jonathan Amsterdam and Jean Barkhuysen's article on compatibility, cited
  above. If you read one thing before v1.0.0, read this.
- The README of `apidiff`, cited above. It works out, type by type, what a
  change can break, and it's more fun than that sounds.
- Alan Donovan's article on the inliner, for the many ways in which replacing a
  call by its body can go wrong.
- Russ Cox,
  [_Semantic Import Versioning_](https://research.swtch.com/vgo-import),
  research!rsc, 2018. The argument for putting `/v2` into the import path,
  written before anybody had to live with it.
