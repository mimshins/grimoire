---
title: Types at the Edges
summary:
  TypeScript checks your own code and takes outside data on trust, so parse that
  data where it enters and let the types describe what you checked.
type: concept
status: reviewed
tags: [frontend, typescript, validation, api]
last-verified: 2026-12-30
aliases: [runtime validation, TypeScript boundaries]
terms:
  Type erasure: "#types-disappear"
  Type assertion: "#where-untyped-data-comes-in"
  Schema validation (runtime): "#parsing-instead-of-trusting"
  Parse, don't validate: "#parsing-instead-of-trusting"
  Code generation (API types): "#types-from-one-source"
  Discriminated union: "#making-wrong-states-hard-to-write"
  Branded type: "#making-wrong-states-hard-to-write"
  Type soundness: "#holes-left-on-purpose"
requires:
  - ../components-and-state/server-state.md
---

# Types at the Edges

## TL;DR

- TypeScript removes all types before the code runs. A type on a network
  response is a claim about the server that nothing checks.
- Treat outside data as `unknown` at the **edge**, where it enters your program.
  **Parse** it there into a typed value, or fail there.
- `any`, `as`, and `!` are promises that you make and the compiler believes. A
  broken promise often shows up far from where you made it.
- Types generated from an API description or inferred from a server remove copy
  mistakes. They still trust that the running server matches.
- Inside the edges, use unions, exhaustive checks, and branded types so that
  wrong code fails to compile.

## Why it matters

A page asks the server for an order and writes this line:

```ts
const order = (await response.json()) as Order;
```

The compiler now agrees that `order.customer.name` is a string, although nothing
looked at the response. If the server sends `customer: null`, this line still
succeeds. The program fails later, perhaps in another component after a click,
with a stack trace that never mentions the request.

A crash is the better outcome. If the server sends `total: null`, then
`order.total + 5` evaluates to `5`, and the page shows a wrong price that looks
right. The compiler covers the code you wrote, so something else has to cover
the data you did not write.

## How it works

### Types disappear

TypeScript is JavaScript with type annotations. The compiler checks the
annotations and then strips them, which leaves plain JavaScript[^ts71]. This is
_type erasure_. Type annotations never change what the program does when it
runs[^everyday]. The line from the last section reaches the browser without its
`as Order`. So no code can ask at run time whether a value "is an `Order`",
because `Order` no longer exists.

The compiler proves less than it seems to:

- It **checks** that your code uses each value in a way that fits its declared
  type, across every file it can see.
- It **assumes** that the declared type is true wherever a value arrives from
  somewhere it cannot see.

The types are also _structural_. A value fits a type when it has at least the
required members, whatever name its type had before[^compat]. So a `User` with
an `id` and a `name` also fits a `Product` that asks for those two. Extra
members are allowed, except in an object literal written straight into a typed
place, which may list only known members[^compat].

As of December 2026, the compiler itself is a native program. TypeScript 7.0,
from July, is a port to Go that Microsoft reports as 8 to 12 times faster on
full builds. Like version 6, it turns `strict` checking on by default, and it is
made to type-check the same way[^ts7]. Version 7.1, from 17 December, still
strips the types, and added the programmatic API that 7.0 lacked[^ts7][^ts71].

### Where untyped data comes in

An _edge_ is any place where a value enters your program from code that your
compiler run did not check:

| Edge                | Why the type may be wrong                                      |
| ------------------- | -------------------------------------------------------------- |
| Network response    | The server was deployed at another time, or has a bug.         |
| Browser storage     | An older version of your app wrote it, or a person edited it.  |
| URL                 | Anyone can type it. Every part arrives as text.                |
| Messages            | Another window, frame, or worker runs other code.              |
| Environment, config | Someone set it by hand, or forgot to.                          |
| Third-party script  | It may be blocked or updated, and you only declared its shape. |

The standard types often make these edges look safer than they are.
`response.json()` is typed to return `Promise<any>`[^lib]. `any` switches off
checking for the value and for everything you reach through it[^everyday]. So
the annotation below compiles without a cast and without a single check:

```ts
const order: Order = await response.json();
```

`unknown` is the honest type for such a value. It holds anything, as `any` does,
but you cannot pass it on as some other type until you have tested what it
is[^compat]. The difference shows when you misspell a field. If `data` is `any`,
`data.totl` compiles and gives `undefined` on the page. If it is `unknown`, even
the correct `data.total` is refused until a test shows that the field is there.

A _type assertion_, written `value as Order`, tells the compiler to treat the
value as that type. The non-null assertion, a `!` after an expression, says the
value is not `null` or `undefined`. Both are removed with the other types, so no
exception is raised when they are wrong[^everyday]. The compiler rejects an
assertion between two types with no overlap, but `as unknown as Order` gets
around that[^everyday].

A `declare` line tells the compiler that something exists, such as a global from
a third-party script. Like `any`, `as`, and `!`, it is a promise that you make
and nobody checks. Some are fine, for example after a test that the compiler
cannot follow. At an edge they are guesses.

### Parsing instead of trusting

To _validate_ is to check a value and report yes or no. To _parse_ is to check
it and return a new value of a more precise type, or a list of problems. Alexis
King's slogan _parse, don't validate_ asks for the second one[^king]. After a
plain "yes", the value is still `unknown`, so the next function has to check it
again or trust that somebody did. When the result of a check lives on in the
type, later code cannot skip or repeat the check.

```mermaid
flowchart TD
    accTitle: Data passes a parser before it reaches typed code
    accDescr: Data from the network, storage, the URL, and messages is unknown until a parser either returns a typed value for the application or reports an error that the interface handles.
    N[Network] --> U[unknown]
    S[Storage and URL] --> U
    M[Messages and scripts] --> U
    U --> P{Parse}
    P -->|fits| T[Typed code]
    P -->|does not| E[Error state<br/>and report]
```

_Figure: Every edge leads through one parser, and only its output gets a domain
type._

**By hand** is enough for small shapes:

```ts
type Order = { id: string; total: number };

function parseOrder(value: unknown): Order | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, total } = value as Record<string, unknown>;
  if (typeof id !== "string" || typeof total !== "number") return null;
  return { id, total };
}
```

The one assertion here is safe, because each member is still `unknown` until a
test narrows it. You can also write a function that returns `value is Order`,
and the compiler narrows the variable on that function's word[^narrowing].
Returning a new object is safer, because the compiler checks it against `Order`.

**With a schema library**, you describe the shape once, as a value that exists
at run time. _Schema validation_ checks data against that value. The static type
comes from the same value, so the two cannot drift apart. Here is the order in
Zod[^zod] and in Valibot[^valibot]:

```ts
import * as v from "valibot";
import * as z from "zod";

const ZodOrder = z.object({ id: z.string(), total: z.number() });
type Order = z.infer<typeof ZodOrder>; // { id: string; total: number }
const first = ZodOrder.safeParse(await response.clone().json());

const ValibotOrder = v.object({ id: v.string(), total: v.number() });
const second = v.safeParse(ValibotOrder, await response.json());
```

**Standard Schema** is a small TypeScript interface that lets a tool use any of
these libraries without an adapter. A schema exposes a `~standard` property with
a `validate` function, which returns either a `value` or a list of `issues`,
possibly in a promise. The creators of Zod, Valibot, and ArkType designed it. As
of December 2026, its site lists Zod 3.24, Valibot 1.0, ArkType 2.0, and many
others as implementers[^std].

Damage a response below and watch the same five steps run after a cast and after
a parse.

```figure
name: response-faults
alt:
  A response with an id, a customer, and a total. You choose one field and one
  fault. A table shows five program steps run after a type assertion and after a
  parse, with the step where each crashes, shows a wrong value, or rejects the
  data.
field: total
fault: "null"
guide:
  - "**The box** is the response body. Choose a field and a fault to damage it."
  - "**Cast with as** runs real JavaScript on the raw object. **Parse first**
    checks all three fields at step 1."
  - "**A wrong value** (dashed outline) differs from the correct run and throws
    nothing. **A crash** or **a rejection** (solid outline) stops every later
    step."
  - "Try `customer` as `null`, then `id` with the wrong type. Count the steps
    between the bad data and the crash."
```

_Figure: A cast moves the failure away from its cause, or hides it. A parse
keeps it at the edge._

It opens with `total` as `null`. The cast column runs to the end without a
crash, and it asks the customer to "Pay 5" where the correct page says "Pay 45".
Now choose `id` with the wrong type, so the server sends the number 17 instead
of `"o-17"`. Step 2 caches the order under 17, and steps 3 and 4 look normal.
Step 5 looks up `"o-17"`, finds nothing, and crashes. Nothing in that error
points back to the response.

In this toy program, three fields and three kinds of damage make nine faulty
responses. With the cast, five end in a crash, two or four steps after the data
arrived. The other four only produce wrong values. The parse rejects all nine at
step 1 and names the field.

**Unknown fields** need a decision. By default, Zod drops keys that the schema
does not name, and it offers strict and loose objects that reject or keep
them[^zod]. Other libraries choose for themselves. A response from your own
server can safely carry new fields, so drop or keep them. Reject them where an
unknown key means a mistake, as in a configuration file.

Keep unknown fields when you read an object, change it, and write it all back. A
new version of your app adds `theme` to a saved profile. An old tab then loads
the profile, changes the name, and saves the object that its parser returned. If
the parser dropped `theme`, the setting is now deleted, and no error appeared.

**Versions** matter for anything that outlives a deploy. Put a version number in
what you save to [browser storage](../browser/browser-storage.md). An open tab
can also be older than the server it calls, which is
[version skew](./shipping-frontend-assets.md#tabs-from-last-week).
[API design](../../system-design/core-concepts/api-design.md#changing-the-contract)
covers how a server changes its responses safely.

**One bad item** should rarely blank a whole list. Parse the envelope first,
then each item on its own. Keep the good ones and count the rest.

Failing softly is wrong when the items only make sense together. A ledger with a
missing line gives a false total, so reject the whole response there. In both
cases, report each rejection and each fallback value, or nobody learns that the
server sends bad data. Report the field path and the kind of problem, because
the rejected data can hold personal details.

### Types from one source

A type that a person copies from the server drifts when the server changes. Two
approaches remove the copy.

_Code generation_ reads a description of the API, such as an OpenAPI document or
a GraphQL schema, and writes the types. `@hey-api/openapi-ts`, for example,
generates TypeScript from OpenAPI. It can also generate Zod schemas that
validate data in the generated client, if you switch that on[^heyapi]. Check the
status of any generator: the widely used `openapi-typescript` stopped all
updates in September 2026[^openapi].

A renamed field then breaks the build instead of the page. The types alone still
trust that the document describes the server, and that your copy matches what is
deployed. No run-time code tests either one.

**End-to-end inference** skips the file. With tRPC 11, where both sides are
TypeScript, the client uses the server router's type, and TypeScript infers each
result from what the procedure returns[^trpc]. A procedure can declare an input
validator, which then runs on each call. It can also declare an output
validator, for example for data from a source you do not trust[^trpc]. The
client still trusts that the running server was built from those types.

### Making wrong states hard to write

Once data is parsed, the types can carry more than field names.

A _discriminated union_ is a union of object types that share one field with a
different literal value in each. Testing that field tells the compiler which
member it has[^narrowing]. A load then cannot be both failed and ready, which is
the idea behind
[impossible states](../components-and-state/client-state.md#impossible-states):

```ts
type Load =
  | { status: "failed"; message: string }
  | { status: "ready"; orders: Order[] };

function label(load: Load): string {
  switch (load.status) {
    case "failed":
      return load.message;
    case "ready":
      return `${load.orders.length} orders`;
    default: {
      const unhandled: never = load;
      return unhandled;
    }
  }
}
```

`never` is the type with no values, and nothing else can be assigned to
it[^narrowing]. When every case is handled, nothing is left for `load` in
`default`, so the line compiles. Add a third status and it stops compiling. This
_exhaustive check_ covers your types only. A new status from the network still
reaches `default`, so the parser has to reject it or map it.

Structural typing treats every string alike, so `cancelOrder(user.id)` compiles
although it should get an order id. A _branded type_ adds a compile-time marker:

```ts
type OrderId = string & { readonly brand: "OrderId" };

function toOrderId(text: string): OrderId | null {
  return /^o-\d+$/.test(text) ? (text as OrderId) : null;
}
```

A plain string no longer fits a parameter of type `OrderId`. The way in is the
function that checks, as long as nobody else writes the assertion. Schema
libraries can add a brand during the parse, with no effect at run time[^zod].

### Holes left on purpose

A type system is _sound_ when a program that type-checks can never hold a value
that contradicts its type. TypeScript is not sound, and its handbook says the
unsafe places were chosen with care[^compat]. Some can be closed with options:

| Option                       | What changes                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| `strict`                     | A family of checks, including `null` handling. On by default since 6.0[^tsconfig]    |
| `noUncheckedIndexedAccess`   | Reading an undeclared key, or an array index, may give `undefined`[^tsconfig]        |
| `exactOptionalPropertyTypes` | An optional property cannot be set to `undefined` unless its type says so[^tsconfig] |

The last two are outside `strict`, so you turn them on yourself[^tsconfig].

Other holes stay open. `strict` checks function parameters strictly only for
function syntax, not for method syntax[^tsconfig]:

```ts
type Sink = { put(value: string | number): void };

const upper: Sink = { put: (value: string) => value.toUpperCase() };

upper.put(1); // compiles, then throws
```

Write the member as `put: (value: string | number) => void`, and the unsafe
assignment fails to compile. Optional and required parameters are also
interchangeable between function types, which the handbook calls
unsound[^compat].

## Trade-offs

| Approach                 | Checked at run time          | Costs                           | Fits                                    |
| ------------------------ | ---------------------------- | ------------------------------- | --------------------------------------- |
| Type assertion           | Nothing                      | Nothing until it is wrong       | A value your own code just checked      |
| Hand-written parser      | What you wrote               | Code to keep in step with types | A few small shapes                      |
| Schema library           | The schema                   | Download size and CPU           | Many shapes, or shared form rules       |
| Generated types          | Nothing by themselves        | A build step and a current file | A server in any language, with a schema |
| Inference across one app | Only what validators you add | Client and server move together | TypeScript on both sides                |

The rows combine well. Generate types for convenience and still parse the
responses whose failure would cost money or lose data. Parsing in the browser
protects only the page. A server must still check its own input, because anyone
can send requests without your code.

**Download size** is real in a browser. Valibot's own comparison builds a login
form schema with esbuild. It reports 1.4 kB for Valibot, 5.05 kB for Zod Mini,
and 25 kB for Zod[^valibot]. That is one vendor measuring itself on one example,
so measure your own build.
[Tree shaking](../web-performance/bundling-and-code-splitting.md#dropping-what-nobody-uses)
explains why the designs differ.

**CPU time** grows with the data, because a parser visits what it checks and
usually builds a copy. The same page puts Valibot's speed close to Zod 4, and
well behind libraries that generate checking code, such as TypeBox[^valibot].
For tens of thousands of rows, measure it, and consider parsing in a
[worker](../browser/web-workers.md#messages-are-copies).

**How many bugs do types catch?** The evidence is thinner than the debate.

- Gao, Bird, and Barr took 400 fixed bugs from public JavaScript projects and
  added annotations to the code from before each fix. TypeScript 2.0 and Flow
  0.30 each reported 15% of them, with a 95% interval of 11.5% to 18.5%[^gao].
  The annotators knew where each fix was. The authors call 15% a low estimate,
  because bugs stopped before a commit are not counted[^gao].
- Bogner and Merkel compared 604 applications on GitHub. The TypeScript ones had
  fewer code smells and lower complexity scores. Their share of bug-fix commits
  was not lower (0.21 against 0.13 for JavaScript), and bugs did not close
  faster[^bogner]. The study found those commits by words such as "bug" and
  "fix" in their messages. It also compared different projects, so it cannot
  show what types caused[^bogner].

Together they support a modest claim. Types catch real mistakes, and missing
values are a large part of them. In Gao's data, 22 of the 60 bugs that
TypeScript caught needed its strict `null` checks. The largest group of missed
bugs was code that did not do what the specification asked[^gao].

## Worked example

An order history page shows a list from `GET /orders`. These are givens of the
exercise: one response holds 50 orders, the page keeps the chosen status filter
in `localStorage`, and the server team ships separately. A release then
introduces a `refunded` status on 3 orders, and 1 old order has `total: null`.
The goal is a page that keeps working and tells the team what happened.

**1. List the edges.** They are the response, the `?page=` value in the URL, and
the stored filter.

**2. Decide the unit of failure.** Each order stands alone. So a bad envelope
fails the page with an
[error state and a retry](../../software-engineering/code-design/error-handling.md#where-to-handle-it),
and a bad order fails only itself.

**3. Decide what an unknown status means.** An order with a new status still has
a date and a total that the customer wants to see. So the parser maps it to
`unknown` instead of rejecting the order:

```ts
const STATUSES = ["paid", "shipped"] as const;
type Status = (typeof STATUSES)[number] | "unknown";

function parseStatus(value: unknown): Status {
  return STATUSES.find(status => status === value) ?? "unknown";
}
```

Every switch over `Status` now has to say what `unknown` looks like, for example
"Processing, see details".

**4. Count what the design shows.** One parse of the whole array, with a closed
status list, rejects everything and shows 0 of 50 orders. Parsing each order
with the same list shows 46, because 3 refunds and 1 null total fail. Parsing
each order with `parseStatus` shows 49 and rejects only the null total.

```mermaid
flowchart TD
    accTitle: How one order is parsed
    accDescr: An order with a bad id or total is counted and skipped, an order with an unrecognized status is shown with status unknown, and all others are shown as they are.
    O[One order] --> R{id and total<br/>valid?}
    R -->|no| D[Skip and count]
    R -->|yes| S{Status known?}
    S -->|yes| K[Show]
    S -->|no| U[Show as unknown]
```

_Figure: Each field gets its own answer to "what if this is wrong?", based on
what the reader still gains from the row._

**5. Say what was skipped.** The page shows "1 order could not be displayed" as
real text, which a screen reader also reaches. Without it, the customer believes
the list is complete. The client reports the field path, `total`, and not the
order.

**6. Guard the other edges.** Save the filter as `{ "v": 1, "status": "paid" }`.
If it does not parse, use "all", because a lost filter costs one click. A page
number that is not a positive integer becomes 1.

**What this did not solve.** The `null` total is still a server bug, and the
client only contains it. A
[contract test](../../software-engineering/testing/contract-testing.md#schema-checks-instead)
on the server side could have caught it before release.

## In an interview

**Bring it up when** a client reads an API, stores data in the browser, or
receives messages. It also fits questions about TypeScript and reliability.

**Say it in one breath:** "Types are erased, so outside data is `unknown` until
I parse it at the edge. Per field, I choose whether bad data fails the page, one
row, or falls back. And I report it."

**Expect these follow-ups:** how `unknown` differs from `any`, what generated
types still miss, where you would not validate, and what validation costs.

## Self-check

<details>
<summary>How does <code>unknown</code> differ from <code>any</code>?</summary>

Both can hold any value. `any` switches off checking and passes into every other
type except `never`. `unknown` has to be tested before you use it as something
else.

</details>

<details>
<summary>A list of 200 products has one with a missing price. What should the page do, and what decides it?</summary>

Usually show 199, say that one is missing, and report it. It depends on whether
items stand alone. If the page sums them or compares them as a set, a partial
list is misleading, so fail the whole response.

</details>

<details>
<summary>Your types are generated from the server's schema. Name three things they still trust.</summary>

That the schema describes what the server does. That the generated file is
current. That the running server is the version the schema came from.

</details>

## Related

- [Client State](../components-and-state/client-state.md) — unions and state
  machines that keep the interface out of impossible states.
- [Server State](../components-and-state/server-state.md) — where fetched data
  lives, and so where a parse belongs.
- [API Design](../../system-design/core-concepts/api-design.md) — changing a
  contract without breaking clients that already shipped.
- [Contract Testing](../../software-engineering/testing/contract-testing.md) —
  catching a server change before it reaches the parser.

## Sources

[^everyday]:
    Microsoft. "Everyday Types." TypeScript Handbook. Accessed December 2026.
    <https://www.typescriptlang.org/docs/handbook/2/everyday-types.html>

[^narrowing]:
    Microsoft. "Narrowing." TypeScript Handbook. Accessed December 2026.
    <https://www.typescriptlang.org/docs/handbook/2/narrowing.html>

[^compat]:
    Microsoft. "Type Compatibility." TypeScript Handbook. Accessed
    December 2026.
    <https://www.typescriptlang.org/docs/handbook/type-compatibility.html>

[^tsconfig]:
    Microsoft. "TSConfig Reference." TypeScript documentation. Accessed
    December 2026. <https://www.typescriptlang.org/tsconfig/>

[^lib]:
    Microsoft. "dom.generated.d.ts." TypeScript 6.0.2 source, 2026.
    <https://github.com/microsoft/TypeScript/blob/v6.0.2/src/lib/dom.generated.d.ts>

[^ts7]:
    Rosenwasser, D. "Announcing TypeScript 7.0." TypeScript blog, 2026.
    <https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/>

[^ts71]:
    Rosenwasser, D. "Announcing TypeScript 7.1." TypeScript blog, 2026.
    <https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/>

[^std]:
    Standard Schema. "Standard Schema." Specification. Accessed December 2026.
    <https://standardschema.dev/schema>

[^king]:
    King, A. "Parse, don't validate." 2019.
    <https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/>

[^zod]:
    Zod. "Defining schemas." Zod documentation. Accessed December 2026.
    <https://zod.dev/api>

[^valibot]:
    Valibot. "Comparison with Zod and others." Valibot guides. Accessed
    December 2026. <https://valibot.dev/guides/comparison/>

[^heyapi]:
    Hey API. "Get Started" and "Zod v4 Plugin." @hey-api/openapi-ts
    documentation. Accessed December 2026.
    <https://heyapi.dev/docs/openapi/typescript/get-started> and
    <https://heyapi.dev/docs/openapi/typescript/plugins/zod>

[^openapi]:
    openapi-ts maintainers. "openapi-typescript in maintenance mode." GitHub
    issue 2874, September 2026.
    <https://github.com/openapi-ts/openapi-typescript/issues/2874>

[^trpc]:
    tRPC. "Input & Output Validators" and "Set up a tRPC Client." tRPC 11
    documentation. Accessed December 2026.
    <https://trpc.io/docs/server/validators> and
    <https://trpc.io/docs/client/vanilla/setup>

[^gao]:
    Gao, Z., Bird, C., Barr, E. T. "To Type or Not to Type: Quantifying
    Detectable Bugs in JavaScript." ICSE 2017.
    <https://earlbarr.com/publications/typestudy.pdf>

[^bogner]:
    Bogner, J., Merkel, M. "To Type or Not to Type? A Systematic Comparison of
    the Software Quality of JavaScript and TypeScript Applications on GitHub."
    MSR 2022. <https://arxiv.org/pdf/2203.11115>
