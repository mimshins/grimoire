---
title: JSON and other encodings
summary:
  How Go reads and writes JSON with encoding/json/v2, what it lets through, what
  changed from the old package, and how to move a running service over.
type: open
status: reviewed
tags: [go, json, encoding, migration]
last-verified: 2026-12-30
chapter: 16
terms:
  encoding/json/v2: "#three-packages-one-engine"
  jsontext: "#three-packages-one-engine"
  struct tag: "#what-a-tag-can-say"
  omitzero: "#leaving-things-out"
  omitempty: "#leaving-things-out"
  unknown member: "#refuse-what-you-dont-know"
  duplicate name: "#two-amounts-in-one-claim"
  JSON Pointer: "#what-to-tell-the-sender"
  TextMarshaler: "#a-type-that-spells-itself"
  MarshalerTo: "#when-text-isnt-enough"
  NDJSON: "#one-object-per-line"
  base64: "#when-it-isnt-json"
  gob: "#when-it-isnt-json"
  Protocol Buffers: "#when-it-isnt-json"
---

# JSON and other encodings

## TL;DR

- Use `encoding/json/v2` (Go 1.27) in new code. By default it still ignores
  fields it doesn't know, so pass `json.RejectUnknownMembers(true)` when you
  read requests to your own API.
- Decoding checks types. A missing field, a `null`, and a zero can all end up as
  the same Go value. Only your own code knows whether it makes sense.
- `omitzero` (Go 1.24) looks at the Go value, and `omitempty` looks at the JSON
  it would become. For numbers, booleans, and times you want `omitzero`.
- Durations have no JSON form in v2, and integers above 2<sup>53</sup> may not
  survive JavaScript. Put the unit in the name, and send large numbers as
  strings.
- v1 is v2 with a list of old habits switched on. That list is also the way to
  migrate: compare on real traffic, then drop one habit at a time.

## An inner tube for nothing

Wim Dekker was out on a delivery on Saturday when his tire went flat. He bought
an inner tube with his own money and typed 18.50 into the courier app. On Monday
he was paid for the week. The line for the inner tube was there. It said 0.00.

Nothing had failed. The app had said thank you, the server had answered 201, and
in finance Nadia Rahman's totals agreed to the cent. Ines, who was on call, had
to go back to the raw request to find it:

```json
{ "courier_id": 212, "amout": 1850, "reason": "inner tube" }
```

There's a letter missing. The app had a new form since Friday, and somebody had
typed the name of that field by hand. On our side, the code looked like the
first page of any tutorial, and it had passed two reviews:

```go
// claim is what a courier wants back for something bought on the job.
type claim struct {
	Courier int64  `json:"courier_id"`
	Cents   int64  `json:"amount"`
	Reason  string `json:"reason"`
}

// readClaim is the first version. It believes everything.
func readClaim(r io.Reader) (claim, error) {
	var c claim
	err := json.UnmarshalRead(r, &c)
	return c, err
}
```

Give it Wim's request, and print the claim and the error:

```text
{Courier:212 Cents:0 Reason:inner tube} <nil>
```

The decoder met `amout`, found no field for it, and dropped it. It never met
`amount`, so it left `Cents` as it was, which is 0. Either of these is a
reasonable thing to do. Do both, and 18.50 becomes nothing without a word to
anyone.

Kofi, who came to us from TypeScript, pointed out that there the amount would
have been `undefined` and the total `NaN`. It's ugly, and somebody calls about
it the same day. A zero just looks like a decision.

### Refuse what you don't know

One option changes the first half:

```go
err := json.UnmarshalRead(body, &c, json.RejectUnknownMembers(true))
```

```text
json: cannot unmarshal JSON string into Go encoding.claim:
  unknown object member name "amout"
```

(It is one line. We break long ones to fit the page.) JSON calls a name with its
value a _member_ of an object. With this option, a member that has no field is
an error, and whoever built that form would have seen it on their first try.

It isn't the default, because it is wrong in the other direction. Somebody whose
API you read may add a field on any Thursday, and that must not be the Thursday
you go down. The profile of JSON that v2 follows by default, I-JSON, recommends
that protocols tell receivers to ignore names they don't recognize, for this
reason.[^ijson]

Our rule follows from who has to change. Requests to our own API are read
strictly, since a sender who gets a name wrong should hear about it from us.
Answers from others are read with tolerance.

It doesn't catch everything. An app that leaves the amount out altogether has
sent nothing unknown. We'll get there.

## Three packages, one engine

If you have written Go before, you know `encoding/json`. Go 1.27 put two
packages next to it.[^notes]

```mermaid
flowchart TD
  accTitle: How the three JSON packages relate
  accDescr: v2 maps values to JSON. jsontext maps JSON to bytes. v1 calls v2.
  O[encoding/json] -->|old habits as options| V[encoding/json/v2]
  G[Go values] <--> V
  V <--> T[jsontext]
  T <--> B[Bytes]
```

_Figure: The old package is a thin layer now, so both versions share one engine
and differ only in their options._

`encoding/json/jsontext` knows the grammar: brackets, commas, strings, numbers.
`encoding/json/v2` knows what they mean in Go: which member belongs to which
field. And `encoding/json`, which everybody now calls v1, is implemented with v2
and a set of options that bring the old behavior back.[^v1doc] If a program of
yours became faster at reading JSON after the upgrade to 1.27, that is why. The
release notes speak of significantly faster unmarshaling and about equal
marshaling, and you didn't have to touch an import.[^notes]

The import path ends in `v2`, and the package is still called `json`. Where this
chapter needs both, `json` is the new one and `jsonv1` the old one:

```go
import (
	"encoding/json/jsontext"
	"encoding/json/v2"

	jsonv1 "encoding/json"
)
```

Six functions do nearly everything:

| JSON is in or goes to   | Go to JSON                     | JSON to Go                       |
| ----------------------- | ------------------------------ | -------------------------------- |
| A `[]byte`              | `json.Marshal(v, opts...)`     | `json.Unmarshal(b, &v, opts...)` |
| A file, a request       | `json.MarshalWrite(w, v, ...)` | `json.UnmarshalRead(r, &v, ...)` |
| A stream of many values | `json.MarshalEncode(enc, v)`   | `json.UnmarshalDecode(dec, &v)`  |

They all take options at the end, and a later option overrides an earlier one.

`UnmarshalRead` deserves a word, because the habit it replaces was a bug. With
v1 you wrote `json.NewDecoder(r).Decode(&c)`, which reads one value and stops
there. Send it two claims in one body, and it takes the first and never mentions
the second:

```go
const body = `{"courier_id": 212} {"courier_id": 213}`

err := jsonv1.NewDecoder(strings.NewReader(body)).Decode(&c) // <nil>, 212
err = json.UnmarshalRead(strings.NewReader(body), &c)
```

```text
jsontext: invalid character '{' after top-level value after offset 20
```

`UnmarshalRead` reads to the end, and expects the end to be there.

> [!WARNING]
> The packages were an experiment in Go 1.25 and 1.26, and changed before they
> were final. The tag option `inline` is now `embed`, and `format` and `unknown`
> are gone.[^notes] Articles from that time still show them.

## What a tag can say

The text in backquotes behind a field is its _struct tag_. For JSON it holds the
name, and then options, separated by commas:

```go
type shift struct {
	ID      int64     `json:"id"`
	Courier string    `json:"courier"`
	Started time.Time `json:"started_at"`
	Ended   time.Time `json:"ended_at,omitzero"`
	Notes   []string  `json:"notes,omitempty"`
	pay     int64     // unexported, so JSON never sees it
}
```

Wim's shift, written with `json.Marshal(s, jsontext.WithIndent("  "))`:

```json
{
  "id": 5012,
  "courier": "Wim",
  "started_at": "2027-01-12T17:40:00Z"
}
```

Without a tag, the name is the name of the field. That works, and then one day
somebody renames the field in their editor, and every phone in the city stops
understanding the server. Uber's guide wants a tag on every field that is
written as JSON, because the names are a contract with another system.[^uber] We
do the same.

### Leaving things out

There are two ways to leave a field out, and they answer different questions.
`omitzero` (Go 1.24) asks whether the Go value is zero, and lets the type decide
if it has an `IsZero() bool` method. `omitempty` asks whether the JSON would be
`null`, `""`, `[]`, or `{}`.[^v2doc] We put both on a pair of fields and tried
the values that people get wrong:

| Value             | With `omitzero` | With `omitempty`         |
| ----------------- | --------------- | ------------------------ |
| `0`               | left out        | `0`                      |
| `false`           | left out        | `false`                  |
| `""`              | left out        | left out                 |
| `time.Time{}`     | left out        | `"0001-01-01T00:00:00Z"` |
| A nil slice       | left out        | left out                 |
| `[]string{}`      | `[]`            | left out                 |
| A pointer to `""` | `""`            | left out                 |

If you know v1, look at the first two lines again. There, `omitempty` dropped
zeros and `false`. In v2 it doesn't. The last line changed the other way,
because v1 kept the pointer to `""`.

Use `omitzero` to leave out a zero time or a nil pointer. Use `omitempty` when
the encoded shape is what matters, as with `[]` or an object that encodes as
`{}`. Think twice before you leave anything out. A `tip` of 0 answers a question
that an absent `tip` leaves open.

### Other people's names

The till in Selma's restaurant, Quiet Table 1644, sends orders with a member
called `OrderID`. The next version of the same till says `order-id`. By default
v2 compares names exactly. The `case` option (Go 1.27) relaxes that for one
field:

```go
Order int64 `json:"order_id,case:ignore"`
```

This accepts `OrderID`, `order-id`, and `ORDER_ID`. It ignores case, and also
dashes and underscores.[^v2doc] When v1 reads the same type, it ignores only the
case.

The till also sends things we have no use for, and wants them back when we
return the order. `embed` (Go 1.27) handles that. It lifts the members of
another struct into this one, which Go does by itself for embedded structs. On a
`jsontext.Value`, which is a piece of JSON left as it is, it collects whatever
has no field:

```go
type audit struct {
	By string    `json:"by"`
	At time.Time `json:"at"`
}

type tillOrder struct {
	ID    int64          `json:"id"`
	Audit audit          `json:",embed"`
	Rest  jsontext.Value `json:",embed"`
}
```

Read `{"id":7,"by":"Selma","at":"2027-01-12T18:05:00Z","table":4,"vip":true}`
into that, and `Rest` holds `{"table":4,"vip":true}`. Marshal it again, and the
two are back in their places. We don't know what `vip` does. Selma does.
`RejectUnknownMembers(true)` doesn't reject members caught by `embed`: they have
somewhere to go.[^v2doc]

The last option, `string`, puts a number in quotes. It has
[a story of its own](#the-banks-number-is-off-by-one).

### Nobody checks your spelling

Write `omitEmpty` with a capital, and v2 refuses to work with the type at all:

```text
json: cannot marshal from Go encoding.wrong: Go struct field Tip has
  invalid appearance of `omitEmpty` tag option; specify `omitempty` instead
```

v1 ignored that kind of mistake. But the check only knows words that look like
an option in the wrong case. `json:"tip,omitzreo"` is accepted, does nothing,
and gets past `go vet` as well. staticcheck finds both, as SA5008. The errors
come when the program runs, so marshal each of your types once in a test, even
if you check nothing but the error.

## Did the app say zero?

Bram Visser wants to change the tip on his order. The app sends only what
changed, so the body may have a tip in it, or a note for the courier, or both.
Three bodies look alike once they're in Go:

| Body            | `Tip int64` | `Tip *int64` |
| --------------- | ----------- | ------------ |
| `{}`            | 0           | nil          |
| `{"tip": null}` | 0           | nil          |
| `{"tip": 0}`    | 0           | points to 0  |

With a plain number, "no change" and "no tip" are the same, and saving Bram's
new note would cost his courier 5 euros. A pointer tells them apart. It also
spreads through the program, where each reader has to check for nil.

There's a way that keeps a pointer out of the order itself. `Unmarshal` leaves
fields alone when the corresponding members are missing.[^v2doc] Start with the
current values and decode the change on top:

```go
// edit changes what a customer may change, and leaves the rest of o alone.
func (o *order) edit(body []byte) error {
	fields := &struct {
		Cents int64  `json:"tip"`
		Note  string `json:"note"`
	}{o.Cents, o.Note}

	err := json.Unmarshal(body, &fields, json.RejectUnknownMembers(true))
	if err != nil {
		return err
	}
	if fields == nil {
		return errors.New("edit must be a JSON object")
	}
	if fields.Cents < 0 {
		return errors.New("tip cannot be negative")
	}
	o.Cents, o.Note = fields.Cents, fields.Note
	return nil
}
```

Starting from a tip of 500 and the note "ring twice":

```text
{} 500 ring twice <nil>
{"tip": null} 0 ring twice <nil>
{"tip": 0} 0 ring twice <nil>
{"tip": 700} 700 ring twice <nil>
```

A missing tip stays, and a `null` tip clears it. In v1 the second line would
have said 500. The pointer lets us refuse a bare `null` for the whole edit.

Keep the small struct. Decoding onto the whole order would let the customer edit
fields that belong to Dispatch. The struct is the list of what Bram may touch,
and it has two lines.

Merging also happens when you didn't ask for it. Decode twice into one variable,
and whatever the second body leaves out keeps its value from the first. Use a
fresh variable for each value, unless you want this.

## Two amounts in one claim

What does this claim ask for?

```json
{ "courier_id": 212, "amount": 1850, "Amount": 185000 }
```

JavaScript reads `amount` and `Amount` as different properties.
`JSON.parse(body).amount` is 1850. Now compare what the Go decoders put in the
amount field:

```go
var v1, v2 claim
fmt.Println(jsonv1.Unmarshal(body, &v1), v1.Cents)
fmt.Println(json.Unmarshal(body, &v2), v2.Cents)
```

```text
<nil> 185000
<nil> 1850
```

v1 matches names without looking at case, so `Amount` lands in the same field
and wins because it comes later. v1's switch for unknown fields doesn't help,
since to v1 this one is known.

Now put a small Node service in front that checks claims against a limit of 100
euros. It sees 18.50, lets the claim pass, and forwards the body as it came.
Behind it, v1 pays 1,850.00. v2 looks for `amount` and nothing else, and our
strict version refuses the claim over the second name.[^v1doc]

Sometimes an object contains the same name twice. The JSON standard says that
names should be unique, and that the behavior of software is unpredictable when
they aren't.[^rfc8259] Some parsers take the last value, and some take the
first. In 2017 that let ordinary users of CouchDB make themselves
administrators, because its two parsers disagreed about a second
`roles`.[^couch]

v2 won't have it:

```text
jsontext: duplicate object member name "courier_id"
```

It is as strict about text. A name cut in the middle of an `ü` is no longer
UTF-8. v1 put a replacement character there and carried on, so the damage went
into your database looking like a valid name. v2 reports
`jsontext: invalid UTF-8` and where it is.

There are options that allow both, `jsontext.AllowDuplicateNames` and
`jsontext.AllowInvalidUTF8`. We've only used them for one archive of old files.

## Valid JSON, nonsense claim

`{"courier_id": 212}` gets through everything so far. So does an amount of minus
four million. The decoder has done its job, which is to turn text into a
`claim`. Nobody has asked yet whether Nadia should pay it.

We ask right after decoding. `errors.Join` (Go 1.20) lets us return all the
problems together:

```go
func (c claim) validate() error {
	var errs []error
	if c.Courier <= 0 {
		errs = append(errs, errors.New("courier_id is missing"))
	}
	if c.Cents <= 0 || c.Cents > maxClaim {
		errs = append(errs,
			fmt.Errorf("amount is %d, want 1 to %d", c.Cents, maxClaim))
	}
	if strings.TrimSpace(c.Reason) == "" {
		errs = append(errs, errors.New("reason is empty"))
	}
	return errors.Join(errs...)
}
```

`parseClaim` calls the strict decoder and then `validate`, and it returns an
empty claim if either complains. Nothing else in the program reads a claim from
outside. For Wim's request without an amount and a reason:

```text
claim: amount is 0, want 1 to 10000
reason is empty
```

You'll notice that a missing amount and an amount of 0 get the same message.
That is fine here, since both are wrong. Reach for a pointer only when zero is
allowed and means something other than missing.

Zod and Pydantic do both steps from one description, and people who come from
there look for the Go version. The best known one is `go-playground/validator`
(v10.30.6, from October 2026), which reads rules from a second tag, such as
`validate:"required,max=20000"`. Know one thing about it before you start: its
`required` means "not the zero value".[^validator] We gave it an order with a
tip of 0, and it said that the tip was missing. With a few dozen request types,
it saves work, and fields where zero is legal become pointers. Dispatch has far
fewer, so we use the method.

### What to tell the sender

The error from the decoder is written for us. It names Go types, and an app
developer who reads `Go encoding.claim` learns only what we call our things. The
error also has fields, though, and `errors.AsType` (Go 1.26) gets you to them.
`JSONPointer` says where in the document it went wrong, as a path like
`/shifts/1/id`, which is a small standard called _JSON Pointer_:[^pointer]

```go
// explain says what is wrong with a body, in words for the person who sent it.
func explain(err error) string {
	if e, ok := errors.AsType[*json.SemanticError](err); ok {
		if e.Err == json.ErrUnknownName {
			return fmt.Sprintf("%s is not a field we know", e.JSONPointer)
		}
		return fmt.Sprintf("%s has the wrong type or value", e.JSONPointer)
	}
	if e, ok := errors.AsType[*jsontext.SyntacticError](err); ok {
		if e.Err == jsontext.ErrDuplicateName {
			return fmt.Sprintf("%s appears twice", e.JSONPointer)
		}
		return fmt.Sprintf("not valid JSON near byte %d", e.ByteOffset)
	}
	return "cannot read the body"
}
```

There are two types of error because there are two layers. A `SyntacticError`
means that this isn't JSON, or not JSON we accept. A `SemanticError` means that
it is, and doesn't fit the Go type:

| Body                                     | Answer                                |
| ---------------------------------------- | ------------------------------------- |
| `{"courier_id": 212, "amout": 1850}`     | `/amout is not a field we know`       |
| `{"courier_id": 212, "amount": "18.50"}` | `/amount has the wrong type or value` |
| `{"courier_id": 212, "amount": 18.50}`   | `/amount has the wrong type or value` |
| `{"courier_id": 212, "courier_id": 213}` | `/courier_id appears twice`           |
| `{"courier_id": 212, "amount": 1850`     | `not valid JSON near byte 34`         |

Don't be tempted to match on the text instead. Run a program with a
`SemanticError` often enough, and you'll see "cannot unmarshal" on some runs and
"unable to unmarshal" on others. The package picks one at random, once per
process, so that nobody can come to depend on the wording.[^modal] A test that
compares the message passes on some runs and fails on others, and you can
imagine the afternoon.

### When the sender means harm

Everything above also applies to somebody who isn't making a mistake. What the
decoder does for you, and what it leaves to you:

- **Size.** `UnmarshalRead` reads until the input ends. Wrap a request body in
  `http.MaxBytesReader` first.
- **Depth.** Ten thousand nested brackets are accepted, and one more is an
  error.[^depth]
- **Count.** `[{},{},{}]` is cheap to send. A megabyte of it is a third of a
  million claims. At 32 bytes each, they take more than 10 MB before you've
  looked at one. The limit on the size is the limit on this too, so keep it
  small.
- **Half a value.** v2 decodes as it reads. When it meets an error, the fields
  before it are already filled in, so never use the value after an error. That's
  why `parseClaim` returns `claim{}`.

## A type that spells itself

[Chapter 3](./structs-methods-interfaces.md) gave zones a type and a function
`ParseZone`, which knows that the city has a `harbor` and no `harbour`. JSON
doesn't care. A `Zone` is a string underneath, so any string goes in. The check
that we were proud of is skipped at the one door where strangers come in.

Give the type a method that JSON will call:

```go
// UnmarshalText implements [encoding.TextUnmarshaler].
func (z *Zone) UnmarshalText(text []byte) error {
	parsed, err := ParseZone(string(text))
	if err != nil {
		return err
	}
	*z = parsed
	return nil
}
```

```text
json: cannot unmarshal JSON string into Go encoding.Zone within "/zone":
  no zone is called "harbour"
```

The package added the place, and the message is ours. No handler had to change.

Two things still get past. If the member is missing, no method runs, and if it's
`null`, v2 stores the zero value without asking. Either way the zone is `""`, so
`validate` still has to look.

`encoding.TextUnmarshaler` is the interface for `UnmarshalText`. Its partner,
_`encoding.TextMarshaler`_, spells a value as UTF-8. These methods work with
JSON and XML and aren't tied to either format.[^textenc] Payouts belong to a
week, which we name by its Monday:

```go
// week is a week of work, named after its Monday.
type week struct{ monday time.Time }

// MarshalText implements [encoding.TextMarshaler].
func (w week) MarshalText() ([]byte, error) {
	return []byte(w.monday.Format(time.DateOnly)), nil
}
```

With the other half, which refuses a Tuesday, a week works as a value and also
as the key of a map:

```text
"2027-01-04"
{"2027-01-04":31250}
```

`money.Amount` does this too ([`encoding.go`](./code/money/encoding.go)), so an
amount travels as `"18.50 EUR"`. The currency can't get lost on the way, and
nobody is invited to parse it as a float. For most types of your own, these two
methods are all you need.

### When text isn't enough

Sometimes the JSON should be something other than a string. Map software expects
GeoJSON, where a position is an array of numbers: longitude, latitude, and
optionally the altitude.[^geojson] We say latitude first, like everybody who
isn't a computer. So the type translates:

```go
// position is written as GeoJSON does it: longitude first.
type position struct{ Lat, Lng float64 }

// MarshalJSONTo implements [json.MarshalerTo].
func (p position) MarshalJSONTo(enc *jsontext.Encoder) error {
	return json.MarshalEncode(enc, [2]float64{p.Lng, p.Lat})
}

// UnmarshalJSONFrom implements [json.UnmarshalerFrom].
func (p *position) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	var pair [2]float64
	if err := json.UnmarshalDecode(dec, &pair); err != nil {
		return err
	}
	if pair[1] < -90 || pair[1] > 90 {
		return errors.New("latitude is not on this planet")
	}
	*p = position{Lat: pair[1], Lng: pair[0]}
	return nil
}
```

Wim comes out as `{"Wim":[5.1217,52.0914]}`. Called from v2, `[5.1217]` alone is
refused, because v2 insists that an array has exactly the length of the Go
array. A position with an altitude is refused for the same reason.

The options come from the caller, though, and the order service still calls v1.
There the missing latitude becomes 0 without an error, and Wim is in the sea off
West Africa. If both versions will read your type, pass
`jsonv1.UnmarshalArrayFromAnyLength(false)` to `UnmarshalDecode`.

You'll also find types with `MarshalJSON() ([]byte, error)` and
`UnmarshalJSON([]byte) error`. Those are the methods of v1, and v2 still calls
them. Write the new pair in new code. They don't build a slice of bytes for
every value, and they receive the options. The old pair can't. If a caller asks
for `RejectUnknownMembers(true)` and a type inside has an `UnmarshalJSON` that
calls `json.Unmarshal`, then inside that type unknown members are fine again. We
checked, with the same type and both pairs of methods.

## Forty-five billion seconds

An offer to a courier is good for 45 seconds. The first draft of Dispatch had
that in a field of type `time.Duration`. It borrowed the JSON code of the order
service, and sent this to the phone:

```json
{ "order_id": 1041877, "expires_in": 45000000000 }
```

The order service uses v1. A `Duration` is a number of nanoseconds, and v1
writes the number. The app took it for seconds. By that clock, the courier had a
bit over 1,400 years to decide. The offer stayed on the screen while somebody
else delivered the food.

v2 refuses:

```text
json: cannot marshal from Go time.Duration within "/expires_in":
  no default representation
```

That's a deliberate gap. The authors found nanoseconds a clear mistake, and from
scratch they would have leaned to ISO 8601's `PT45S`. But a program that moved
from v1 would then have sent something new without anyone noticing. So v2
returns an error until you choose:[^duration]

- **In an API**, send a whole number and put the unit in the name:
  `expires_in_seconds`. Everybody can read it, and nobody has to ask.
- **Between Go programs, or in a configuration file**, write `"45s"`, with the
  function below.
- **If old clients already read nanoseconds**, pass
  `jsonv1.FormatDurationAsNano(true)`.

You can't add a method to `time.Duration`, but a caller can say how a type is
written, for one call:

```go
words := json.WithMarshalers(json.MarshalToFunc(
	func(enc *jsontext.Encoder, d time.Duration) error {
		return enc.WriteToken(jsontext.String(d.String()))
	}))

limits := map[string]time.Duration{"offer": 45 * time.Second}
data, err := json.Marshal(limits, words) // {"offer":"45s"}
```

A function from the caller wins over any method, and the new methods win over
the old.[^v2doc]

Better still, send the moment and not the period. `"expires_at"` with a
`time.Time` stays true if the message spends ten seconds in a tunnel.

Points in time are the easy part. v2 writes a `time.Time` in RFC 3339 format,
such as `"2027-01-12T19:40:00+01:00"`.[^v2doc] The offset survives the trip, and
the name of the time zone doesn't.[^timedoc] So a time that has been through
JSON may be the same moment and still differ under `==`. Compare with `Equal`,
as [chapter 1](./values-types-control-flow.md) says. For a date without a time,
make a small text type like `week`. The experiment had a tag option for that,
`format`. It was taken out in the hope of a better mechanism in a later
release.[^format]

## The bank's number is off by one

Every transfer from the bank has a number, and Nadia compares them by eye. The
bank's statement says 9007199254740993. Our page says 9007199254740992. The
database says that the bank is right.

```sh
$ node -p 'JSON.parse(`{"transfer": 9007199254740993}`).transfer'
9007199254740992
```

JavaScript's `Number` is a 64-bit float. Beyond 2<sup>53</sup> − 1, some
distinct integers round to the same value.[^maxsafe] The JSON grammar doesn't
cap the length of a number. The standard gives ±(2<sup>53</sup> − 1) as the
range of integers that implementations agree on exactly.[^rfc8259] Go's `int64`
reaches a thousand times further. If you make up your own ids by counting,
you'll retire first. If they come from a bank, or from a scheme that packs a
timestamp into 64 bits, you're already there.

The tag option `string` puts the number in quotes, where JavaScript leaves it
alone:

```go
Transfer int64 `json:"transfer,string"` // "9007199254740993"
```

From then on, v2 also expects the quotes when it reads, and refuses the bare
number. So change both sides together, or add a second field next to the first.

Go can make this mistake without help from a browser. Decode into `any`, and
each number becomes a `float64`:

```go
var loose map[string]any
err := json.Unmarshal([]byte(`{"transfer": 9007199254740993}`), &loose)
```

Marshal `loose` again, and it says 9007199254740992. No JavaScript was involved.
Decode into a struct with an `int64`, which is exact. If you only pass the value
on, decode into `map[string]jsontext.Value`, which keeps the original text.

Money has the same problem at the other end, after the decimal point. Send cents
as an integer, or a string such as `"18.50 EUR"`. An `int64` field refuses
18.50.

## 39 megabytes, one report at a time

Couriers' phones report where they are, and an evening of that ends up in one
file, as one JSON array. `json.Unmarshal` wants all of it in memory, and then
builds a slice of all the reports next to it.
[Chapter 15](./files-and-streams.md) told that story with CSV. In JSON the same
cure takes a little more care, because an array has a beginning and an end.

A `jsontext.Decoder` reads _tokens_, the smallest pieces that mean something,
and keeps track of where it is:

```text The tokens of a small document, with the depth after each one
 text      {    "id"    7    "tags"    [    "hot"     ]        }
           │      │     │      │       │      │       │        │
 depth     1      1     1      1       2      2       1        0
 pointer  ""    /id   /id   /tags   /tags  /tags/0  /tags     ""
```

_Figure: The decoder always knows its depth and its path, so it can say where a
mistake is without having kept the document._

Look at the column of `"hot"`. The bracket before it raised the depth to 2, and
the path now ends in the position in the array, `/tags/0`. If a 5 stood there
and your type wanted a string, that path would be in the error.

Commas and colons aren't tokens. The decoder checks them and keeps them to
itself. We take the first bracket by hand, let `UnmarshalDecode` read one report
at a time, and take the last bracket:

```go
// reports reads a JSON array of position reports, one at a time. It stops at
// the first error.
func reports(r io.Reader) iter.Seq2[report, error] {
	return func(yield func(report, error) bool) {
		dec := jsontext.NewDecoder(r)
		if tok, err := dec.ReadToken(); err != nil {
			yield(report{}, err)
			return
		} else if tok.Kind() != jsontext.KindBeginArray {
			yield(report{}, fmt.Errorf("want an array, got %s", tok.Kind()))
			return
		}
		for dec.PeekKind() != jsontext.KindEndArray {
			var rep report
			err := json.UnmarshalDecode(dec, &rep)
			if !yield(rep, err) || err != nil {
				return
			}
		}
		if _, err := dec.ReadToken(); err != nil { // the closing bracket
			yield(report{}, err)
		}
	}
}
```

`PeekKind` looks at what comes next without taking it. If the file is broken
there, it returns an invalid kind, the loop goes round once more, and
`UnmarshalDecode` returns the error. The result is an iterator of values and
errors, the kind that [chapter 6](./iterators.md) settled on.

[`bulk`](./code/lessons/encoding/bulk/main.go) writes 500,000 reports to a file
and reads them both ways:

```text
$ go run ./encoding/bulk
file:         38.9 MB
all at once:  95.0 MB held, 500000 reports, 140ms
one by one:    0.1 MB held, 500000 reports, 140ms
```

That was on an Apple M4 Pro with Go 1.27.5 and at most four cores. `held` is
what was still alive after a garbage collection, which is less than the peak.
Both runs took the same time. What streaming buys is memory that no longer grows
with the number of reports.

### A file that ends too soon

Copy the file while it's still being written, and it stops in the middle of a
report. The good one before it arrives as it should. Then comes this:

```text
212 <nil>
2 jsontext: unexpected EOF within "/1" after offset 49
```

There is no courier 2. The file ends inside a number, after `"courier_id":2`,
and the decoder can't know that a 0 and a 7 were on their way. It stored what it
had, together with an error that says so.

### One object per line

Logs and event feeds often have no array around them. They put one JSON object
on each line, a format known as _NDJSON_. The same decoder reads value after
value until `UnmarshalDecode` returns `io.EOF`. It doesn't care where the line
breaks are. If one value per line is a rule you have to enforce, cut the input
into lines of a limited length and give each one to `Unmarshal`. Here the values
are all we need:

```go
for {
	var e event // a new one each time
	err := json.UnmarshalDecode(dec, &e)
	if errors.Is(err, io.EOF) {
		return all, nil
	}
	if err != nil {
		return all, err
	}
	all = append(all, e)
}
```

Now move that `var` out of the loop. It looks like a small saving, and it gives
the tip of every order to the orders after it that had none, because decoding
merges.

## What changed from v1

A plain `Marshal` or `Unmarshal` compiles after you change the import, and that
is the dangerous part. These are the differences you're likely to meet.
[`versions_test.go`](./code/lessons/encoding/versions_test.go) tries every line
with both packages. Then it passes the option in the last column to v2, and
checks that the old answer comes back.

**Writing.**

| Go value                                   | v1                | v2                       | Option for the v1 answer              |
| ------------------------------------------ | ----------------- | ------------------------ | ------------------------------------- |
| A nil slice                                | `null`            | `[]`                     | `json.FormatNilSliceAsNull`           |
| A nil `[]byte`                             | `null`            | `""`                     | `json.FormatNilSliceAsNull`           |
| A nil map                                  | `null`            | `{}`                     | `json.FormatNilMapAsNull`             |
| `0` with `omitempty`                       | left out          | `0`                      | `jsonv1.OmitEmptyWithLegacySemantics` |
| A pointer to `""` with `omitempty`         | `""`              | left out                 | `jsonv1.OmitEmptyWithLegacySemantics` |
| A struct written as `{}`, with `omitempty` | `{}`              | left out                 | `jsonv1.OmitEmptyWithLegacySemantics` |
| A map with several keys                    | sorted by key     | any order                | `json.Deterministic`                  |
| `"<b>"`                                    | `"\u003cb\u003e"` | `"<b>"`                  | `jsontext.EscapeForHTML`              |
| A string with U+2028                       | `"\u2028"`        | literal U+2028 in quotes | `jsontext.EscapeForJS`                |
| `time.Second`                              | `1000000000`      | error                    | `jsonv1.FormatDurationAsNano`         |
| A string field with option `string`        | `"\"a\""`         | error                    | `jsonv1.StringifyWithLegacySemantics` |
| Text that isn't UTF-8                      | `�` in the text   | error                    | `jsontext.AllowInvalidUTF8`           |

**Reading.** The first column says what arrives, and into what.

| JSON                                  | v1               | v2          | Option for the v1 answer                 |
| ------------------------------------- | ---------------- | ----------- | ---------------------------------------- |
| `{"TIP":5}` for `tip`                 | 5                | ignored     | `json.MatchCaseInsensitiveNames`         |
| `{"tip":5,"tip":7}`                   | 7                | error       | `jsontext.AllowDuplicateNames`           |
| Text that isn't UTF-8                 | `�` in the text  | error       | `jsontext.AllowInvalidUTF8`              |
| `{"tip":null}` into a tip of 500      | 500              | 0           | `jsonv1.MergeWithLegacySemantics`        |
| `[{}]` into a slice with a tip of 500 | 500              | 0           | `jsonv1.MergeWithLegacySemantics`        |
| `[1,2,3]` into `[2]int`               | `[1 2]`          | error       | `jsonv1.UnmarshalArrayFromAnyLength`     |
| A syntax error halfway                | target untouched | half filled | `jsonv1.ReportErrorsWithLegacySemantics` |
| A wrong type in one field             | reads the rest   | stops there | `jsonv1.ReportErrorsWithLegacySemantics` |

The package documentation has the complete list.[^v1doc] The test file has a few
more that you may never meet. Two of these deserve a closer look.

**Names and case.** A client that has always sent `CourierID` for `courier_id`
hasn't been working because of the underscore. But one that sends `Courier_ID`
has been, and with v2 it gets the silent zero of the first page. (On its own,
`json.MatchCaseInsensitiveNames` accepts both. `DefaultOptionsV1` adds
`jsonv1.MatchCaseSensitiveDelimiter`, which makes the underscore count again.)

**HTML.** v1 escapes `<`, `>`, and `&` in every string, and v2 leaves them
alone. That matters in one place, where JSON is written into a `<script>`
element of a page. A delivery note that says `</script>` ends the script there.
Pass `jsontext.EscapeForHTML(true)` for that value, and let `html/template` look
after the rest of the page.

## Moving the order service

Dispatch is new and starts on v2. The order service next to it has been running
for years, speaks v1 everywhere, and has clients that nobody can list. Ines
wants to move it.

Nobody is making her. The Go team says that v1 will never go away, and that you
don't have to migrate.[^guide] A program that works and rarely changes can stay.
The reasons to move are the strict defaults, and only having to remember one set
of rules. Here's her route:

```mermaid
flowchart TD
  accTitle: The six steps from v1 to v2
  accDescr: Upgrade, pin bytes, find methods, call v2 like v1, compare and flip, turn the list around.
  A[Upgrade to 1.27] --> B[Freeze the bytes]
  B --> C[Find the methods]
  C --> D[Call v2 like v1]
  D --> E[Compare, then flip one]
  E -->|next option| E
  E --> F[Turn the list around]
```

_Figure: The answers should change only in the step that flips an option, and
each flip can be taken back alone._

### Before you change an import

**Upgrade to Go 1.27, and change nothing else.** v1 now runs on the new engine.
What it reads and writes stays the same, but the text of its errors may
differ.[^notes] Tests that compare error messages will tell you. If something
else breaks, building with `GOEXPERIMENT=nojsonv2` brings the old engine back
for now. The Go team wants an issue from you if you need it, and expects to
remove it.[^notes] With it, `encoding/json/v2` doesn't exist, and code that
imports it won't build.

**Freeze the bytes.** For each type that leaves the service, a test compares the
output with a string. Use values that are awkward on purpose: a nil slice, an
empty map, a zero.

```go
const golden = `{"id":1048211,"items":null,"prices":{"kunefe":850,"pide":1500}}`
```

**Search for `MarshalJSON` and `UnmarshalJSON`.** Options don't get into these
methods, as we saw with the old pair. If one of them calls `json.Marshal`, and
you change the import in its file, a nil slice inside becomes `[]`. That happens
even when the caller has asked for the habits of v1. The reverse waits for you
at the end, when a method that still calls v1 goes on writing `null`. Leave
these files on v1 for now, or give the types the new methods, which pass the
options on.

### Same answers, other calls

Now call v2 with the habits of v1. For `Marshal` and `Unmarshal` that is one
more argument, and it's what v1 does itself:[^guide]

```go
data, err := json.Marshal(o, jsonv1.DefaultOptionsV1())
```

Where the API differs, this is the translation:

| v1                           | v2                                                  |
| ---------------------------- | --------------------------------------------------- |
| `NewEncoder(w).Encode(v)`    | `json.Marshal(v)`, then one `w.Write`               |
| `NewDecoder(r).Decode(&v)`   | `json.UnmarshalRead(r, &v)`, which reads to the end |
| `Decode` in a loop           | `jsontext.NewDecoder` and `json.UnmarshalDecode`    |
| `DisallowUnknownFields()`    | `json.RejectUnknownMembers(true)`                   |
| `UseNumber()`                | A typed field, or `jsontext.Value`                  |
| `MarshalIndent(v, "", "  ")` | `json.Marshal(v, jsontext.WithIndent("  "))`        |
| `RawMessage`                 | `jsontext.Value`, the same type                     |
| `Valid(b)`                   | `jsontext.Value(b).IsValid()` (stricter by default) |
| `SetEscapeHTML(on)`          | `jsontext.EscapeForHTML(on)`                        |
| `*SyntaxError`               | `*jsontext.SyntacticError`                          |
| `*UnmarshalTypeError`        | `*json.SemanticError`                               |

The first row surprises people, because `json.MarshalWrite` looks like the
closer match. We tried it on a list of 10,000 couriers. The last one, Aya,
started today and has no ratings, so her average is zero divided by zero. That
is `NaN`, which JSON can't write. The handler answers `internal error` with a
500 when it gets an error back. This is what the client receives from `Encode`,
from `MarshalWrite`, and from `Marshal` followed by `Write`:

```text
500 internal error
200 ...{"name":"Joost","rating":4.5internal error
500 internal error
```

The one in the middle is a 200 with cut-off JSON and our apology glued to the
end. ([The test](./code/lessons/encoding/migrate_test.go) has all three
handlers.) `Encode` writes nothing until it has the whole value. `MarshalWrite`
starts to write while it's still working, and by the time it reaches Aya the
status is gone. In a handler, marshal first. `respond` in Dispatch does that
too, and sets the status only when it has the bytes.

`Encode` also ends its output with a line break.[^v1doc] `json.Marshal` and
`json.MarshalWrite` don't, so append one if a client reads line by line.[^v2doc]

The second row has a smaller trap. For an empty body, `Decode` returns `io.EOF`,
and `UnmarshalRead` returns another error. A handler that checks for `io.EOF`,
because the body is optional, stops accepting requests without one.

The last two rows wait until later. As long as `DefaultOptionsV1` is there, you
get the old error types. Once you switch that habit off, an `errors.As` that
looks for them still compiles and never matches.

### Compare first, then flip

Tests contain the requests you thought of. Before you change what the service
accepts, ask what its clients really send. Later options win, so the service of
today and the one of next week are two lists:

```go
// How the order service reads JSON halfway through the move. Everything is as
// in v1, except for what has been flipped.
var reading = json.JoinOptions(
	jsonv1.DefaultOptionsV1(),
	jsontext.AllowDuplicateNames(false),
	jsontext.AllowInvalidUTF8(false),
)

// The flip we think about next.
var readingNext = json.JoinOptions(reading,
	json.MatchCaseInsensitiveNames(false),
)
```

Every body is decoded with both. The client gets the answer of today, and we get
a report when tomorrow's would be different:

```go
// decode answers with the options of today, and reports when those of tomorrow
// would have given something else.
func decode[T any](body []byte, report func(reflect.Type, error)) (T, error) {
	var now, next T
	err := json.Unmarshal(body, &now, reading)
	nextErr := json.Unmarshal(body, &next, readingNext)
	if (err == nil) != (nextErr == nil) || !reflect.DeepEqual(now, next) {
		report(reflect.TypeFor[T](), nextErr)
	}
	return now, err
}
```

Send it `{"courier_id": 212}` and then `{"Courier_ID": 212}`, and print the
courier and the error:

```text
212 <nil>
would change: encoding.kitchenOrder <nil>
212 <nil>
```

The second client would have lost its courier without an error, and now you can
call them before it happens. Count the reports by type and by client. Keep the
bodies out of your logs, because they have addresses in them. For writing,
marshal twice and compare with `bytes.Equal`. It costs a second decoding for
each request, so a busy service does it for a sample.

When a full week has been quiet, move the line from `readingNext` to `reading`
and deploy that alone. If it goes wrong after all, going back means removing one
line. Then think about the next flip. Keep reading and writing apart, because a
client that chokes on a new answer does so on a phone, where you don't see it.

The migration guide recommends a module for this, `jsonsplit`, which also finds
out which option explains a difference.[^guide] In December 2026 it has no
tagged version, and its `go.mod` asks for the JSON package as it was in
2025.[^jsonsplit] Add `github.com/go-json-experiment/json@v1.27.2` as well, or
it won't know the methods and tags of Go 1.27.

Some flips you can spare yourself. Use `omitzero` on numbers, booleans,
pointers, and interfaces to keep the omission behavior of v1.[^v1doc] And watch
`go fix`, which in Go 1.27 deletes `omitempty` from fields whose type is a
struct, where v2 obeys it. Until that changes, run
`go fix -omitzero=false ./...` ([chapter 7](./packages-and-layout.md)).

### Turn the list around

At some point the list of exceptions is longer than the list of rules. Turn it
around, and name what's left:

```go
// How it writes JSON at the end of the move. Everything is as in v2, except for
// what follows.
var writing = json.JoinOptions(
	json.FormatNilSliceAsNull(true), // the kitchen tablets compare with null
	json.Deterministic(true),        // the response cache compares bytes
)
```

The golden test passes with this too. Nobody can update the software on those
tablets, so this may be how it ends. It's a fine place to stop.

For a small program with good tests, all of this is too much. Change the import,
run the tests, and read the two tables once.

## When it isn't JSON

JSON is the right default between systems that different people maintain. It is
text, it's everywhere, and you can read it at three in the morning. The standard
library speaks other formats too, and you'll mostly pick one because somebody
else already has.

| Format      | Package           | Use it for             | Mind                                    |
| ----------- | ----------------- | ---------------------- | --------------------------------------- |
| CSV         | `encoding/csv`    | Spreadsheets, Nadia    | Everything is text (chapter 15)         |
| XML         | `encoding/xml`    | Tills, banks, invoices | Attributes and elements are different   |
| Fixed bytes | `encoding/binary` | Devices, file headers  | Byte order and size                     |
| base64      | `encoding/base64` | Bytes inside text      | Two alphabets, each with or without `=` |

`encoding/xml` has tags of its own. `xml:"table,attr"` names an attribute.
`xml:"dishes>dish"` reaches into a nested element.[^xml] One struct can hold the
kitchen ticket:

```go
type ticket struct {
	XMLName xml.Name `xml:"ticket"`
	Table   int      `xml:"table,attr"`
	Dishes  []string `xml:"dishes>dish"`
}
```

_Base64_ gives bytes a text representation. It takes four characters to encode
three bytes. The standard alphabet uses `+` and `/`, which mean something in a
URL.[^base64] Four bytes that show it:

```text
++//AQ==    base64.StdEncoding
--__AQ      base64.RawURLEncoding
```

Take `RawURLEncoding` for tokens in links, and make sure that the other side
does too. Otherwise a token fails after a week of good ones, because it's the
first with a `+` in it. Neither one is encryption.

**Fixed bytes.** The trackers on our cargo bikes have a small radio and send 16
bytes every ten seconds. No names, no quotes, four numbers at agreed places:

```text The 16 bytes of a packet: courier, seconds, latitude, longitude
 byte    0             4             8             12
        ┌─────────────┬─────────────┬─────────────┬─────────────┐
        │ 00 00 00 d4 │ 6b 46 73 62 │ 03 1a da 08 │ 00 4e 26 a4 │
        └─────────────┴─────────────┴─────────────┴─────────────┘
          courier       seconds       latitude      longitude
          212           since 1970    52.091400     5.121700
```

_Figure: The same report takes 73 bytes as JSON. Here the meaning lives in an
agreement about positions, and a missing byte would shift everything after it._

```go
if len(p) != packetSize {
	return report{}, fmt.Errorf("packet of %d bytes, want %d", len(p), packetSize)
}
return report{
	Courier: int64(binary.BigEndian.Uint32(p[0:4])),
	At:      time.Unix(int64(binary.BigEndian.Uint32(p[4:8])), 0).UTC(),
	Lat:     float64(int32(binary.BigEndian.Uint32(p[8:12]))) / 1e6,
	Lng:     float64(int32(binary.BigEndian.Uint32(p[12:16]))) / 1e6,
}, nil
```

_Big-endian_ puts the most significant byte first. The other way round exists as
`binary.LittleEndian`, and the manual of the device says which one it is. Check
the length before you index, or a short packet is a panic. The conversion
through `int32` keeps the sign, which you'd only miss south of the equator or
west of Greenwich.

**gob** is Go's own format. It matches fields by name, so a struct can gain and
lose fields between two versions of a program. It has no life outside Go, and
its documentation says that it isn't hardened against hostile input.[^gob] We'd
consider it for a cache on disk that we can delete, and for nothing else.

**Protocol Buffers** start from a schema, and a compiler turns that into Go,
Java, or Python code. Fields travel as numbers, which makes messages small and
lets you rename a field, unless the message also travels as JSON. In return, you
must never give an old number to a new field.[^proto] If 3 was the tip and
becomes the delivery fee, a program with the old schema can read the fee as a
tip. The format pays off when many services in several languages talk a lot. If
you need such a message as JSON, use `protojson`, because `encoding/json` gets
those types wrong.[^protojson]

## Cheat sheet

| Situation                            | Do this                                                      |
| ------------------------------------ | ------------------------------------------------------------ |
| Read a request to your API           | `json.UnmarshalRead(r, &v, json.RejectUnknownMembers(true))` |
| Leave out zeros and empty times      | `omitzero`                                                   |
| Leave out empty lists too            | `omitempty`                                                  |
| Apply a partial change               | Decode onto a small struct with the current values           |
| Tell the sender what is wrong        | `errors.AsType[*json.SemanticError]`, `JSONPointer`          |
| Refuse unknown words, such as zones  | `UnmarshalText` that calls your parse function               |
| Change a type you don't own          | `json.WithMarshalers(json.MarshalToFunc(…))`                 |
| Send a duration                      | `expires_in_seconds`, or the moment itself                   |
| Send an integer above 2<sup>53</sup> | The tag option `string`                                      |
| Keep the original value for later    | `jsontext.Value`                                             |
| Put JSON inside an HTML page         | `jsontext.EscapeForHTML(true)`                               |
| Read a large array                   | `jsontext.NewDecoder`, `json.UnmarshalDecode`                |
| Answer a request with JSON           | `json.Marshal`, then one `w.Write`                           |
| Move from v1                         | `jsonv1.DefaultOptionsV1()`, compare, then flip one line     |

## Self-check

1. `RejectUnknownMembers(true)` would have caught `amout`. Which bodies would
   still have given Wim nothing, and what catches those?
2. Why do we read requests strictly and other people's answers with tolerance,
   when a typo can happen in both?
3. A colleague moves a service to v2 by changing the import. Everything compiles
   and the tests pass. Which three changes would you still look for in the
   answers to clients?
4. `edit` decodes onto the current values. What would go wrong if it decoded
   into an empty struct and then copied the fields?
5. A type has an `UnmarshalJSON` method that calls `json.Unmarshal`. What does
   the caller lose, and how do you get it back?
6. Why does v2 return an error for a duration, when it could have picked any
   format and written it into the documentation?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Predict the output of `json.Marshal(offer{Zones: []string{}})`, and
   then that of v1. Run both.

   ```go
   type offer struct {
   	Meters int        `json:"meters,omitempty"`
   	Bonus  int        `json:"bonus,omitzero"`
   	Zones  []string   `json:"zones,omitempty"`
   	Taken  *time.Time `json:"taken_at"`
   }
   ```

2. **Easy.** A struct has the fields `courier int64` and `cents int64`, and v1
   marshals it to `{}`. Explain why, say what v2 does, and repair it.
3. **Easy.** `state` is an `int` with the constants `free`, `riding`, and
   `paused`. Make it travel as those words, as a value and as the key of a map.
   Refuse a word that isn't one of them, in both directions.
4. **Medium.** This method makes sure that every claim is checked while it is
   decoded. It crashes the program on the first request. Explain why and repair
   it, so that options of the caller still work inside.

   ```go
   func (c *claim) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
   	if err := json.UnmarshalDecode(dec, c); err != nil {
   		return err
   	}
   	if c.Cents <= 0 {
   		return errors.New("amount must be above zero")
   	}
   	return nil
   }
   ```

5. **Medium.** This program reads one order per line. Finance complains that
   some customers seem to tip exactly as much as the customer before them. Find
   the bug, and write the test that would have found it.

   ```go
   var e event
   for {
   	if err := json.UnmarshalDecode(dec, &e); err != nil {
   		break
   	}
   	total += e.Tip
   }
   ```

   There's a second bug in it. What happens to a file with a broken line in the
   middle?

6. **Medium.** Write `durations() json.Options`, which reads and writes every
   `time.Duration` as text like `"1h30m0s"`. Decide what it does with `5`, with
   `"soon"`, and with `null`.
7. **Hard.** Write `only(w io.Writer, r io.Reader, courier int64) error`. It
   reads one JSON array of reports and keeps those of one courier. Use memory
   proportional to the largest report, regardless of how many there are.
   Preserve members your code doesn't know.
8. **Hard.** Write a generic `Optional[T]` that tells apart a member that was
   missing, one that was `null`, and one with a value. With `omitzero` on the
   field, all three should come out again as they went in.

## Sources

[^ijson]:
    Tim Bray,
    [_RFC 7493: The I-JSON Message Format_](https://www.rfc-editor.org/rfc/rfc7493),
    section 4.2, "Must-Ignore Policy", 2015. That v2 follows it by default is in
    the documentation of
    [_Package jsontext_](https://pkg.go.dev/encoding/json/jsontext@go1.27.5).

[^notes]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "New encoding/json/v2 and encoding/json/jsontext packages", 2026.

[^v1doc]:
    The Go Authors,
    [_Package encoding/json_](https://pkg.go.dev/encoding/json@go1.27.5#hdr-Migrating_to_v2),
    section "Migrating to v2" and method `Encoder.Encode`, Go 1.27
    documentation, 2026.

[^uber]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#use-field-tags-in-marshaled-structs),
    section "Use field tags in marshaled structs".

[^v2doc]:
    The Go Authors,
    [_Package encoding/json/v2_](https://pkg.go.dev/encoding/json/v2@go1.27.5),
    section "JSON Representation of Go structs" and functions `Marshal`,
    `MarshalWrite`, and `Unmarshal`, Go 1.27 documentation, 2026.

[^rfc8259]:
    Tim Bray (editor),
    [_RFC 8259: The JavaScript Object Notation (JSON) Data Interchange Format_](https://www.rfc-editor.org/rfc/rfc8259),
    sections 4 and 6, 2017.

[^couch]:
    National Vulnerability Database,
    [_CVE-2017-12635_](https://nvd.nist.gov/vuln/detail/CVE-2017-12635), 2017.

[^validator]:
    Go Playground,
    [_Package validator_](https://pkg.go.dev/github.com/go-playground/validator/v10@v10.30.6#hdr-Required),
    section "Required", version 10.30.6, 2026.

[^pointer]:
    Paul Bryan, Kris Zyp, and Mark Nottingham,
    [_RFC 6901: JavaScript Object Notation (JSON) Pointer_](https://www.rfc-editor.org/rfc/rfc6901), 2013.

[^modal]:
    The Go Authors,
    [`encoding/json/v2/errors.go`](https://github.com/golang/go/blob/go1.27.5/src/encoding/json/v2/errors.go#L349),
    `errorModalVerb`, Go 1.27.5 source code.

[^depth]:
    The Go Authors,
    [`encoding/json/jsontext/state.go`](https://github.com/golang/go/blob/go1.27.5/src/encoding/json/jsontext/state.go),
    `maxNestingDepth`, Go 1.27.5 source code.

[^textenc]:
    The Go Authors, [_Package encoding_](https://pkg.go.dev/encoding@go1.27.5),
    `TextMarshaler` and `TextUnmarshaler`, Go 1.27 documentation, 2026.

[^timedoc]:
    The Go Authors, [_Package time_](https://pkg.go.dev/time@go1.27.5#Time),
    `Time`, Go 1.27 documentation, 2026.

[^geojson]:
    Howard Butler and others,
    [_RFC 7946: The GeoJSON Format_](https://www.rfc-editor.org/rfc/rfc7946),
    section 3.1.1, "Position", 2016.

[^duration]:
    Joe Tsai,
    [_proposal: encoding/json/v2: decide on default representation for time.Duration_](https://github.com/golang/go/issues/71631),
    Go issue 71631, with Damien Neil's summary of 11 December 2025.

[^format]:
    Joe Tsai,
    [_encoding/json/v2: remove format tag option_](https://github.com/golang/go/issues/79071),
    Go issue 79071, 2026.

[^maxsafe]:
    MDN Web Docs,
    [_Number.MAX_SAFE_INTEGER_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER),
    Mozilla.

[^guide]:
    The Go Authors,
    [_encoding/json/v2 Migration Guide_](https://go.dev/doc/jsonv2-migration),
    go.dev, 2026.

[^jsonsplit]:
    [`go.mod` of jsonsplit](https://github.com/go-json-experiment/jsonsplit/blob/9b1aeb428384/go.mod)
    at the commit of 14 August 2026, and the
    [README of go-json-experiment/json](https://github.com/go-json-experiment/json/blob/v1.27.2/README.md),
    version 1.27.2, November 2026.

[^base64]:
    The Go Authors,
    [_Package encoding/base64_](https://pkg.go.dev/encoding/base64@go1.27.5),
    `StdEncoding` and `RawURLEncoding`, Go 1.27 documentation, 2026.

[^xml]:
    The Go Authors,
    [_Package encoding/xml_](https://pkg.go.dev/encoding/xml@go1.27.5),
    `Marshal`, Go 1.27 documentation, 2026.

[^gob]:
    The Go Authors,
    [_Package encoding/gob_](https://pkg.go.dev/encoding/gob@go1.27.5#hdr-Security),
    sections "Types and Values" and "Security", Go 1.27 documentation, 2026.

[^proto]:
    Google,
    [_Language Guide (proto 3)_](https://protobuf.dev/programming-guides/proto3/),
    sections "Assigning Field Numbers" and "Reserved Field Names", and
    [_Overview_](https://protobuf.dev/overview/), Protocol Buffers
    documentation, read on 30 December 2026.

[^protojson]:
    The Go Authors,
    [_Package protojson_](https://pkg.go.dev/google.golang.org/protobuf@v1.36.12/encoding/protojson),
    version 1.36.12, 2026.

## Further reading

- Michael Pratt, Joe Tsai, and others,
  [_A new Go API for JSON_](https://go.dev/blog/jsonv2), The Go Blog, 2026. The
  authors explain what was wrong with v1 and why it couldn't be repaired in
  place.
- The migration guide, cited above, if you have a large v1 service and a budget
  for caution.
- RFC 8259, cited above. The standard is 16 pages long, and the word
  "interoperable" does a lot of work in it.
- The examples in the documentation of
  [`encoding/json/v2`](https://pkg.go.dev/encoding/json/v2#pkg-examples). One of
  them keeps the order of an object's members, for the day when somebody
  insists.
