---
title: Design Patterns Worth Knowing
summary:
  Named shapes for recurring design problems. Learn the pressure behind each
  one, which ones are now a plain language feature, and which ones cause
  trouble.
type: concept
status: reviewed
tags: [code-design, architecture]
last-verified: 2026-12-30
aliases: [design patterns, Gang of Four patterns]
terms:
  Strategy pattern: "#strategy"
  Adapter (design pattern): "#adapter-facade-and-decorator"
  Facade pattern: "#adapter-facade-and-decorator"
  Decorator pattern: "#adapter-facade-and-decorator"
  Observer pattern: "#observer"
  Factory pattern: "#factory-and-builder"
  Builder pattern: "#factory-and-builder"
  State pattern: "#state"
  Singleton: "#patterns-the-language-absorbed"
  Composition over inheritance: "#composition-over-inheritance"
requires:
  - ./coupling-and-cohesion.md
---

# Design Patterns Worth Knowing

## TL;DR

- A _design pattern_ is a named shape for a problem that keeps coming back. The
  name is useful in a review, and the shape is useful only when its problem is
  present.
- Start from the pressure. One step that varies suggests Strategy, a foreign
  interface suggests Adapter, and behavior around a call suggests Decorator.
- In a language with functions as values and built-in modules, several patterns
  shrink to a few lines or to a feature you already use.
- Prefer _composition_, where an object holds another and calls it, over
  inheriting from a large class. Be wary of Singleton, because it hides
  dependencies.
- Studies on whether patterns improve code are mixed. They depend on the
  pattern, the task and the people.

## Why it matters

A shop charges shipping in three ways. The first version has an `if` with three
branches inside the checkout function. Later the same `if` appears in the cart
preview, the refund code and the invoice. A fourth way to ship now means four
edits, and a missed one is a bug that only some customers see. That is
[change amplification](./coupling-and-cohesion.md#what-a-change-touches): one
decision, many places.

Other people met that problem before you, and the good answers have names. The
best known catalog is the 1995 book _Design Patterns_ by Gamma, Helm, Johnson
and Vlissides, often called the _Gang of Four_. It describes 23
patterns[^composition]. Gamma's view is that patterns record the experience of
experts, explain trade-offs and give designers a shared vocabulary. He also
warns against throwing patterns into a design at the start, because it gains
flexibility that nobody needs. He prefers to refactor toward a pattern once the
problem is clear[^use].

## How it works

### What a pattern is for

A pattern answers a _force_, which is a pressure that pulls the code out of
shape. If you cannot name the force in your own code, you do not need the
pattern.

| Pattern   | The force                                                  | What it does about it               |
| --------- | ---------------------------------------------------------- | ----------------------------------- |
| Strategy  | One step of a task has several versions                    | Pass the version in                 |
| Adapter   | A part you need has the wrong interface                    | Translate at the edge               |
| Facade    | Callers must know too many parts                           | Offer one simple entry point        |
| Decorator | Behavior such as logging must surround a call              | Wrap it and keep the same interface |
| Observer  | Parts you should not name must react to a change           | Let them subscribe                  |
| Factory   | The caller should not decide which concrete thing to build | Move the choice to one place        |
| Builder   | An object needs many optional or ordered parts             | Assemble it step by step            |
| State     | Behavior depends on what happened before                   | Give each state its own rules       |

An _interface_ is the set of operations that a caller can rely on, without
knowing the code behind them. Most of these patterns put an interface between
the part that changes and the part that should stay still.

### Composition over inheritance

With _inheritance_, a subclass takes the code of a base class and overrides some
of it. With _composition_, an object holds another object and calls it. The book
advises you to favor composition. Gamma's reason is that inheritance is brittle,
because a subclass can easily assume things about when the base class calls an
overridden method[^composition].

```ts
class Account {
  balance = 1000;
  withdraw(cents: number) {
    this.balance -= cents;
  }
  transfer(to: Account, cents: number) {
    this.withdraw(cents); // an internal detail that subclasses now rely on
    to.balance += cents;
  }
}

class FeeAccount extends Account {
  override withdraw(cents: number) {
    super.withdraw(cents + 25);
  }
}
```

Transfer 100 cents from a new `FeeAccount`, and its balance falls from 1,000
to 875. The fee was charged, although nothing in either class says that a
transfer costs one. If somebody later changes `transfer` to update `balance`
directly, the same call leaves 900, and the fee has disappeared. The base class
did not change its interface, yet the subclass broke. Deep hierarchies make this
worse, because a method call can pass through several layers that you must read
together.

With composition, the fee is a separate function that the transfer receives. The
dependency is visible in the signature, and you can swap it while the program
runs[^composition]. Inheritance still suits a small, stable _is-a_ relation
whose base class was designed to be extended. Whether a subtype can stand in for
its base is the
[Liskov substitution principle](./solid-principles.md#substitution).

### Strategy

_Strategy_ makes one step of a task replaceable. The caller picks a version and
passes it in. The authors' 1993 paper describes it as making an algorithm an
object, so that it can vary independently of its callers[^intent]. In TypeScript
a function type is often the whole pattern.

```ts
type ShippingFee = (weightKg: number) => number; // cents

const flat: ShippingFee = () => 500;
const byWeight: ShippingFee = kg => 200 + 150 * kg;

function total(goods: number, kg: number, fee: ShippingFee) {
  return goods + fee(kg);
}
```

A new way to ship is a new function, so `total` is
[open for extension](./solid-principles.md#open-for-extension). Gamma calls
Strategy his main example of why composition is flexible[^composition]. If there
are two versions and one caller, a plain `if` is easier to read.

### Adapter, facade, and decorator

All three wrap something, and they differ in what happens to the interface. An
adapter changes it, a facade simplifies it, and a decorator keeps it.

An **adapter** converts the interface of a part into the one that callers
expect[^adapter]. Go's standard library has a small one: `HandlerFunc` lets an
ordinary function serve as an HTTP handler[^go].

```ts
type Sms = { send(to: string, text: string): Promise<void> };

function smsFrom(vendor: VendorClient): Sms {
  return {
    send: async (to, text) => {
      await vendor.messages.create({ recipient: to, body: text });
    },
  };
}
```

The rest of the code depends on `Sms`, so a change of vendor touches one file.
[Hexagonal architecture](../architecture/hexagonal-architecture.md#driving-and-driven-adapters)
applies this idea to every boundary of an application. The
[adapter container](../../system-design/operations/sidecar.md#ambassador-and-adapter)
is a different thing: a separate process beside your application that presents a
uniform view of it, for example to monitoring.

A **facade** offers a simple interface to a subsystem of several parts[^norvig].
A `placeOrder(cart)` function, for example, reserves the stock, charges the card
and sends the mail, so callers never learn those three parts. It does not make
the three steps atomic. If the charge fails, the stock stays reserved until
something releases it, which is the problem a
[saga](../../system-design/concurrency-and-transactions/saga.md) handles.

A **decorator** wraps a thing in another with the same interface and adds
behavior. The 1993 paper calls it _Wrapper_ and notes that wrappers can be
nested[^intent].

```ts
type Rate = (currency: string) => Promise<number>;

function withLog(next: Rate): Rate {
  return async currency => {
    let outcome = "error";
    try {
      const value = await next(currency);
      outcome = "ok";
      return value;
    } finally {
      console.log(currency, outcome);
    }
  };
}
```

`withLog(fetchRate)` is again a `Rate`, so a caller can use it wherever it used
`fetchRate`. If the call for USD fails, the log says `USD error`, and the caller
still receives the error.

### Observer

_Observer_ lets one object, the _subject_, notify every interested object when
it changes[^norvig]. Each listener subscribes, so the subject can call them all
without knowing who they are.

```ts
function topic<T>() {
  const listeners = new Set<(event: T) => void>();
  return {
    subscribe(listener: (event: T) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener); // unsubscribe
    },
    publish(event: T) {
      for (const listener of listeners) listener(event);
    },
  };
}
```

You rarely write this yourself, because platforms ship it. Node's
`EventEmitter`, for example, calls listeners synchronously in the order they
were registered[^events]. The costs follow from that design:

- The publisher waits for every listener, so one slow listener slows the
  publisher.
- In the code above, a listener that throws stops the ones after it.
- A listener that never unsubscribes stays in memory. Node prints a warning when
  one event gets more than 10 listeners, to help you find such leaks[^events].
- Reading the publisher does not tell you what happens next.

A listener that throws also reaches back to the publisher. Three listeners react
to a paid order. In turn, they reserve the stock, send the mail, and book the
parcel. The mail listener throws. The parcel is never booked, and the error
leaves `publish` in its caller, the code that took the payment. That code may
report a failure for an order that is paid. If listeners must not affect each
other, catch and report each one's error inside the loop.

Between processes, the same idea is
[publish-subscribe](../../system-design/core-concepts/message-queues.md#two-shapes-a-queue-and-a-log),
where lost messages and retries become part of the design.

### Factory and builder

A _factory_ is a function or object whose job is to create another. It keeps the
choice of the concrete type in one place.

```ts
type Notifier = { notify(text: string): Promise<void> };

function notifierFor(user: User): Notifier {
  return user.phone ? smsNotifier(user.phone) : mailNotifier(user.email);
}
```

Callers ask for "a notifier for this user" and never name a class. The book has
two related patterns, Factory Method and Abstract Factory[^norvig], and this
function is a simpler relative of both. If only one kind exists and nothing else
is coming, call its constructor.

A _builder_ collects the parts of an object over several calls and produces it
at the end, as in
`new QueryBuilder("orders").where("status = ?", "paid").limit(20).build()`. It
helps when steps repeat, such as many `where` clauses, or when `build` must
check the combination. For a fixed set of optional settings, an object literal
with optional fields does the same job with no extra class. The book's Builder
has a wider aim, which is to let one construction process create different
representations[^norvig].

### State

_State_ lets an object change its behavior when its internal state
changes[^intent]. It applies when the same operation depends on what happened
before, and without it every method starts with the same `switch` on a status
field.

In the pattern, each state is an object that holds its own rules. Here an order
goes from draft to paid, and either one can be cancelled.

```ts
type State = { pay(): State; cancel(): State };

const cancelled: State = { pay: () => cancelled, cancel: () => cancelled };
const paid: State = { pay: () => paid, cancel: () => cancelled }; // refund here
const draft: State = { pay: () => paid, cancel: () => cancelled };
```

Lea pays for her order and then cancels it, but a second click on Pay arrives
late. `draft.pay()` returns `paid`, and `paid.cancel()` returns `cancelled`. The
late `cancelled.pay()` returns `cancelled` again, so the order stays closed
without a single `if`. It also stays silent, so throw there if Lea should hear
about it.

State and Strategy look alike, since both hand work to a swappable object. The
difference lies in who swaps it. A caller chooses a strategy. The State pattern
does not fix who picks the next state, and in this example the states return
their own successor.

The other common answer in TypeScript is a type that lists the states, for
example `{ status: "paid"; receipt: string }` for one of them. A `switch` with a
`never` check in its default branch then fails to compile when somebody adds a
state and forgets a case[^ts]. Choose it when the set of states is stable and
the operations keep growing. Choose objects per state when new states arrive
more often than new operations.

### Patterns the language absorbed

In a 1996 talk, Peter Norvig compared the book's patterns with their form in the
languages Lisp and Dylan. He found that 16 of the 23 had a qualitatively simpler
implementation there than in C++, for at least some uses[^norvig]. He credits
language features. With functions as values, he says, Strategy needs no separate
classes, and Command also gets simpler. With classes as values, factories need
no parallel hierarchy[^norvig]. Decorator and Singleton are not among his 16,
and he did not study today's languages. The right column below is this entry's
reading of the same idea.

| Pattern   | Often enough in a modern language                    |
| --------- | ---------------------------------------------------- |
| Strategy  | A function passed as an argument                     |
| Command   | A closure, which is a function that remembers values |
| Factory   | A function, or a class passed as a value             |
| Decorator | A function that takes a function and returns one     |
| Iterator  | The built-in `for` loop protocol                     |
| Observer  | The platform's event emitter                         |
| Singleton | A module that exports one value                      |

A **Singleton** is a class that allows one instance and offers it through a
global access point. Gamma said that he favored dropping it from the catalog,
because its use is almost always a design smell[^gamma]. A _smell_ is a sign of
a deeper problem. The trouble is the global access. Code can reach the instance
without declaring that it needs it, so a signature no longer shows what a
function depends on. Miško Hevery described the result: a test that passes only
when earlier tests happened to initialize the hidden objects[^hevery].

Keeping one instance is often reasonable, as for a connection pool. Create it
once at startup and pass it to whatever needs it, which is
[dependency injection](./solid-principles.md#depending-on-abstractions). A test
can then pass a [fake](../testing/test-doubles.md#five-kinds). A module export
is a smaller step, and Node caches a CommonJS module after the first
load[^modules]. However, the cache is keyed by the resolved file name, so two
installed copies of a package can give two instances[^modules].

## Trade-offs

Every pattern buys flexibility with indirection. A reader must follow one more
jump to find the code that runs. The purchase pays off only if the thing you
made flexible actually changes. Otherwise it is the
[wrong abstraction](./coupling-and-cohesion.md#duplication-or-the-wrong-abstraction).

The research does not settle whether patterns make code better. In an experiment
published in 2001 by Prechelt and others, 29 professionals maintained C++
programs. One task that added to a Decorator design was 38% faster with the
pattern than without. An Observer that the problem did not need hurt, above all
for subjects who knew patterns less. The authors judged it "probably wise" to
choose the pattern unless there is a clear reason for the simpler
code[^prechelt].

A replication by Vokáč and others used 44 paid and mostly professional subjects.
It concluded that patterns cannot be called useful or harmful in general, at
least when other people maintain the code. Unlike the first study, it found a
positive effect for Observer. It also found a very strong negative effect for
the Visitor pattern. Its subjects generally understood Observer and Decorator
with little or no earlier knowledge of patterns[^vokac].

Zhang and Budgen reviewed the studies up to 2009 and found formal experiments in
only 10 papers. They found no firm support for any general claim about patterns,
only some support for patterns as a framework for maintenance. Their review also
found a qualitative sign that they do not help novices learn design[^zhang]. A
2020 review of 50 studies by Wedyan and Abufakher found results that conflict
and are hard to compare. It also found that documentation of the patterns, the
size of pattern classes and how widely a pattern is scattered affect
quality[^wedyan]. Treat "patterns improve quality" and "patterns are bloat" as
opinions.

## Worked example

**The situation.** A checkout service asks a currency service for exchange
rates. You want three things around that call: a log, a
[cache](../../system-design/core-concepts/caching.md) and
[retries](../../system-design/reliability/timeouts-and-retries.md). The givens
of the exercise, not measurements, are these:

- There are 1,000 requests over 20 currencies.
- The currency service fails every fifth call it receives.
- A retry allows three attempts, and cache entries never expire.

**Step 1 — Give every layer the same interface.** Each one takes a `Rate` and
returns a `Rate`, like `withLog` above. The retry layer calls the next one again
after an error. That is safe for a read, while a call that changes something
needs an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
first.

**Step 2 — Try the orders.** Below, `log → cache → retry` means that the log is
outermost and sees each request first. Try the same three layers on a short run.

```figure
name: wrapper-stack
alt:
  A stack of three wrappers, log, cache and retry, around a currency service.
  Choosing the order and whether the cache keeps errors shows what the service
  receives, what the log records and which requests fail.
guide:
  - "**The stack** runs from the caller, at the top, down to the service."
  - "**Service receives** lists every call that got through all three layers. The
    service fails its first and third call, on purpose."
  - "**Log records** adds a line each time a call passes back through the log."
  - "**Callers get** shows the results of three requests: USD, USD and EUR."
  - "**Cache keeps errors** stores a failure and replays it, with no expiry."
  - "Try `log → retry → cache`, then tick the box. Watch the service receive
    fewer calls while two requests fail."
```

_Figure: With the cache inside retry, a stored error defeats every retry._

With `log → retry → cache` and the box empty, the service receives four calls.
Both failures are retried, and all three requests succeed. Tick the box, and the
first USD error is stored. Both USD requests now fail, while the service
receives only two calls. On a dashboard of service calls, that looks like an
improvement.

**Step 3 — Read the full run.** The script
`scripts/experiments/design-patterns.ts` sends all 1,000 requests through each
order.

| Order, outside first | Log lines, errors not stored | Service calls, errors not stored | Failed requests, errors stored |
| -------------------- | ---------------------------: | -------------------------------: | -----------------------------: |
| log → cache → retry  |                        1,000 |                               24 |                              0 |
| cache → log → retry  |                           20 |                               24 |                              0 |
| cache → retry → log  |                           24 |                               24 |                              0 |
| log → retry → cache  |                        1,000 |                               24 |                            200 |
| retry → log → cache  |                        1,004 |                               24 |                            200 |
| retry → cache → log  |                           24 |                               24 |                            200 |

**Step 4 — Decide cache against retry.** While the cache stores only successes,
no request fails and the service gets 24 calls in every order. When it also
stores errors, every order with retry outside the cache fails 200 requests. A
retry asks again, the cache answers with the same stored error, and the service
is never asked. In this run the service fails its 5th, 10th, 15th and 20th call.
So four currencies keep a stored error, and each of them has 50 requests. The
fix is to store only successes. Putting the cache outside the retry helps too,
but it would still store a failure that outlasts all three attempts.

**Step 5 — Decide where the log goes.** Outermost, it records every request,
which answers "what did users ask for". Innermost, inside the cache and the
retry, it records each call to the service. That answers "how healthy is the
currency service". You can have both, because a log is a decorator like any
other. The choice is `log → cache → retry → log`.

```ts
const rate = withLog(withCache(withRetry(withLog(fetchRate))));
```

**What the pattern did not solve.** Retries without a delay or a
[retry budget](../../system-design/reliability/timeouts-and-retries.md#retry-budgets)
can push a struggling service over. A real cache needs an expiry, and many
simultaneous misses for one currency cause a
[cache stampede](../../system-design/reliability/cache-stampede.md). A service
that stays down calls for a
[circuit breaker](../../system-design/reliability/circuit-breaker.md), which is
one more decorator.

**The result.** Three small functions, composed in an order that you chose on
purpose, log every request and every service call without changing `fetchRate`.

## In an interview

**Bring it up when** a question has a clear force. Examples are several
interchangeable algorithms, a vendor interface to isolate, behavior around a
call, or behavior that depends on history.

**Say it in one breath:** "The fee rules vary, so I will pass them in as a
strategy. In this language that is just a function, and I would add an interface
only when a rule needs several operations."

**Then name the cost.** Say what change would justify the indirection, and what
you would write if that change never comes. Expect to be asked why Singleton is
criticized, and how State differs from Strategy.

## Self-check

<details>
<summary>An adapter and a decorator both wrap an object. What separates them?</summary>

The interface. An adapter offers a different interface from the thing it wraps.
A decorator offers the same one, which is why decorators stack.

</details>

<details>
<summary>A cache that stores errors sits inside a retry loop. What happens after one failure?</summary>

The cache stores the error. Each further attempt gets the stored error back, so
the service is never called again until the entry expires.

</details>

<details>
<summary>"Studies show that design patterns improve maintainability." Is that fair?</summary>

No. Some experiments found gains for some patterns and tasks, others found harm,
and two literature reviews found no general or comparable result.

</details>

## Related

- [Coupling and Cohesion](./coupling-and-cohesion.md) — the forces that decide
  whether a pattern is worth its indirection.
- [The SOLID Principles](./solid-principles.md) — the rules that many of these
  shapes put into practice.
- [Refactoring](./refactoring.md) — how to move existing code toward a pattern
  in small, safe steps.
- [Hexagonal Architecture](../architecture/hexagonal-architecture.md) — adapters
  used as the structure of a whole application.
- [How UI Frameworks Update the Page](../../frontend-engineering/components-and-state/ui-reactivity.md#track-what-was-read)
  — subscriptions that the framework makes for you.
- [Component Design](../../frontend-engineering/components-and-state/component-design.md)
  — composing the pieces of a user interface.

## Sources

[^composition]:
    Bill Venners. "Design Principles from Design Patterns: A Conversation with
    Erich Gamma, Part III." Artima, 2005.
    <https://www.artima.com/articles/design-principles-from-design-patterns>

[^use]:
    Bill Venners. "How to Use Design Patterns: A Conversation with Erich Gamma,
    Part I." Artima, 2005.
    <https://www.artima.com/articles/how-to-use-design-patterns>

[^intent]:
    Gamma, Helm, Johnson, Vlissides. "Design Patterns: Abstraction and Reuse of
    Object-Oriented Design." ECOOP, 1993.
    <https://cseweb.ucsd.edu/~wgg/CSE210/ecoop93-patterns.pdf>

[^adapter]:
    Gamma, Helm, Johnson, Vlissides. "Design Patterns: Adapter." InformIT,
    excerpt from _Design Patterns_, Addison-Wesley, 1995. Accessed
    December 2026. <https://www.informit.com/articles/article.aspx?p=1398600>

[^go]:
    The Go Authors. "Package http: type HandlerFunc." Go documentation. Accessed
    December 2026. <https://pkg.go.dev/net/http#HandlerFunc>

[^events]:
    OpenJS Foundation. "Events." Node.js documentation. Accessed December 2026.
    <https://nodejs.org/api/events.html>

[^ts]:
    Microsoft. "Narrowing: Exhaustiveness checking." TypeScript Handbook.
    Accessed December 2026.
    <https://www.typescriptlang.org/docs/handbook/2/narrowing.html>

[^norvig]:
    Peter Norvig. "Design Patterns in Dynamic Programming." Object World, 1996.
    <https://norvig.com/design-patterns/design-patterns.pdf>

[^gamma]:
    Larry O'Brien. "Design Patterns 15 Years Later: An Interview with Erich
    Gamma, Richard Helm, and Ralph Johnson." InformIT, 2009.
    <https://www.informit.com/articles/article.aspx?p=1404056>

[^hevery]:
    Miško Hevery. "Singletons are Pathological Liars." Google Testing
    Blog, 2008.
    <https://testing.googleblog.com/2008/08/by-miko-hevery-so-you-join-new-project.html>

[^modules]:
    OpenJS Foundation. "Modules: CommonJS modules, Caching." Node.js
    documentation. Accessed December 2026.
    <https://nodejs.org/api/modules.html#caching>

[^prechelt]:
    Prechelt, Unger, Tichy, Brössler, Votta. "A Controlled Experiment in
    Maintenance Comparing Design Patterns to Simpler Solutions." IEEE
    Transactions on Software Engineering, 2001.
    <https://ps.ipd.kit.edu/downloads/za_2001_controlled_experiment_maintenance_comparing_design_pattern.pdf>

[^vokac]:
    Vokáč, Tichy, Sjøberg, Arisholm, Aldrin. "A Controlled Experiment Comparing
    the Maintainability of Programs Designed with and without Design Patterns: A
    Replication in a Real Programming Environment." Empirical Software
    Engineering, 2004, author manuscript.
    <https://cms.simula.no/sites/default/files/publications/Vokac.2004.2.pdf>

[^zhang]:
    Zhang, Budgen. "What Do We Know about the Effectiveness of Software Design
    Patterns?" IEEE Transactions on Software Engineering, 2012 (abstract).
    <https://doi.org/10.1109/TSE.2011.79>

[^wedyan]:
    Wedyan, Abufakher. "Impact of Design Patterns on Software Quality: A
    Systematic Literature Review." IET Software, 2020.
    <https://doi.org/10.1049/iet-sen.2018.5446>
