---
title: Error Handling
summary:
  How a program decides what to do when something fails, which layer decides,
  and what the user, the log, and the data are left with.
type: concept
status: reviewed
tags: [code-design, fault-tolerance, api]
last-verified: 2026-12-25
aliases: [error handling strategy, exception handling]
terms:
  Expected error: "#bugs-and-expected-failures"
  Result type: "#exceptions-codes-and-results"
  Error boundary: "#where-to-handle-it"
  Error wrapping: "#adding-context"
  Exception safety: "#leaving-things-clean"
requires:
  - ./coupling-and-cohesion.md
---

# Error Handling

## TL;DR

- Separate **expected errors**, such as a declined card, from **bugs**. Handle
  the first, and stop the damaged unit of work for the second.
- Exceptions, error codes, and result types differ mainly in how visible a
  failure is in the code and what the compiler forces you to do.
- Handle an error where you can decide something. Elsewhere, add context and
  pass it up to an **error boundary**, which logs it once and answers safely.
- A failure halfway through leaves partial work. Release resources, and undo or
  record what already happened.
- Test the handlers. In one study of distributed systems, most catastrophic
  failures came from handling errors wrongly.

## Why it matters

A program that saves an order talks to a disk, a network, and other people's
services, and each of them can fail. The code for the successful case is usually
obvious. Now Omar presses Pay, his card is charged, and the database refuses to
save the order. Does he get his money back? What does his screen say? Who finds
out that it happened? The code for the failed case has to answer all three.

It also runs rarely, so it gets little testing from normal use. Yuan and
colleagues studied a random sample of 198 user-reported failures in Cassandra,
HBase, HDFS, Hadoop MapReduce, and Redis. Among the 48 catastrophic ones, which
affected all or most users, 92% came from wrong handling of non-fatal errors
that the software had explicitly reported[^yuan].

In 35% of those 48, the mistake was visible without knowing the system. The
handler ignored the error (25%), aborted on a too-broad catch (8%), or still
held a "to do" comment (2%). A handler that only logged counted as ignoring. The
authors note that a study of failures does not show the many errors that code
handled well[^yuan]. These are Java and C infrastructure systems, so treat the
exact shares with care elsewhere.

## How it works

### Bugs and expected failures

Two different things are both called "errors".

An **expected error** is a failure that a correct program meets while it runs.
The card is declined, the input is malformed, the network times out. You know it
can happen, so you decide in advance what to do. It is also called an
_operational error_.

A _bug_, also called a _programmer error_, is a mistake in the code. An example
is a missing value where the code assumes one, or a broken _invariant_. An
invariant is a rule that the program relies on to be always true, such as "a
paid order has a charge".

Joe Duffy, describing the research operating system Midori, argues that the two
need different mechanisms[^duffy]. A recoverable error is one the developer
planned for. After a bug, nobody knows what state the program is in. So Midori
did not try to recover, and ended the process, which was small and cheap there.
The Rust book draws a similar line. It advises a panic for a broken assumption
or invariant, and a returned value for an expected failure[^rust].

Ending the damaged part early is called _crashing early_ or _failing fast_. The
Node.js documentation says that an unhandled exception leaves the application in
an undefined state, and that resuming can cause further trouble[^node].

Erlang builds a design around this, known as _let it crash_. Joe Armstrong's
thesis structures a system as _worker_ processes that do the job and
_supervisor_ processes that watch them[^armstrong]. A worker that does not know
what to do simply dies, and another process, possibly on another machine,
repairs the situation. It is a plan for recovery, so it works only where:

- processes are isolated, so one crash does not damage the others,
- something notices the crash and restarts the work,
- the state that matters survives outside the crashed process.

Whether a failure is expected depends on the caller. A missing file is normal
when you look for an optional settings file. It is a bug when the program wrote
that file itself a moment ago.

### Exceptions, codes, and results

A language gives you a way to report a failure to the caller. The main choices
differ in what happens if the caller does nothing.

| Mechanism           | How a failure travels                      | If the caller does nothing |
| ------------------- | ------------------------------------------ | -------------------------- |
| Unchecked exception | Jumps up the call stack to a `catch`       | It keeps going up          |
| Checked exception   | The same, and the signature declares it    | The code does not compile  |
| Error code or value | The function returns it beside the result  | It can be silently lost    |
| Result type         | The return value is success _or_ a failure | It depends on the language |

- **Java** has both kinds of exception. All exception classes are _checked_
  except `RuntimeException`, `Error`, and their subclasses. A method must catch
  a checked exception or name it in a `throws` clause, which makes it part of
  the contract with the caller[^jls]. The compiler cannot make the handler a
  good one. The Yuan study found Java handlers that caught an exception and then
  ignored it[^yuan].
- **Go** returns errors as ordinary values, checked with `if err != nil`. The Go
  team tried several times to shorten that syntax. In June 2025 it said it would
  stop pursuing such changes for the foreseeable future, because no proposal
  gained enough support[^gosyntax].
- **Rust** uses `Result<T, E>`, which holds either `Ok` with a value or `Err`
  with an error. The `?` operator unwraps an `Ok`, and returns early from the
  function on an `Err`. It reserves `panic!` for unrecoverable cases[^rust].

A **result type** is a return type whose value is either a success or a failure.
The caller has to check which one it got before using it. You can write one in
TypeScript:

```ts
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
type Problem = "not-a-whole-number" | "out-of-range";

function parseQuantity(text: string): Result<number, Problem> {
  const value = Number(text);
  if (!Number.isInteger(value))
    return { ok: false, error: "not-a-whole-number" };
  if (value < 1 || value > 99) return { ok: false, error: "out-of-range" };
  return { ok: true, value };
}
```

The compiler rejects `parseQuantity(text).value` until you have tested `ok`. The
failures are listed in the signature, which helps the caller and also couples
the caller to them.

The check works only when the caller needs the value. A function that only saves
something has no value the caller needs, so TypeScript accepts a call that drops
the whole result. Rust prints a warning for an ignored `Result` by
default[^mustuse].

Duffy's opinion, from the Midori work, is that returned codes are easy to
forget, and that exceptions hide which calls can fail[^duffy]. His team chose
checked exceptions for recoverable errors and marked every call that could
throw. He also writes that both this model and Go's returned values can produce
reliable code[^duffy]. Teams disagree about which style is better, and the
sources here offer design experience rather than a measured comparison.

### Where to handle it

A function deep in the program often knows _what_ failed and not _what it
means_. A database client knows that a connection was refused. It cannot know
whether to show a message, try another source, or give up on the request.

So handle an error at the first layer that can do something useful about it:
retry, use a substitute, undo work, or answer the user. Layers in between pass
it up.
[Timeouts and retries](../../system-design/reliability/timeouts-and-retries.md#which-failures-to-retry)
says which failures are worth another attempt, and a
[circuit breaker](../../system-design/reliability/circuit-breaker.md#when-the-breaker-is-open)
covers what to return when a dependency stays down.

An **error boundary** is the outer layer of one unit of work, such as a request
handler or a queue consumer. It catches whatever nobody else handled. It logs
the error once and turns it into an answer the outside world may see. It also
keeps one failed unit from stopping the others.

```mermaid
flowchart TD
    accTitle: Where an error goes
    accDescr: A lower layer reports a failure. A middle layer handles it if it can, or adds context and passes it up to the boundary, which logs it and answers.
    A[Lower layer fails] --> B{Can this layer<br/>decide?}
    B -- yes --> C[Recover or undo]
    B -- no --> D[Add context,<br/>pass it up]
    D --> E[Error boundary]
    E --> F[Full detail<br/>to the log]
    E --> G[Safe answer<br/>to the caller]
```

_Figure: The boundary sends two different accounts of one failure, a detailed
one inward and a safe one outward._

Follow Omar's order, number 81. The order store gets "connection refused" and
cannot decide anything, so it adds "save order 81" and passes the error up. The
order service refunds the card and releases the stock. It cannot answer Omar, so
it passes the error up too. The boundary logs all of it. Omar reads that
something went wrong, with a reference he can quote.

What the boundary produces depends on the failure:

| Failure             | The caller gets                      | The log gets                     |
| ------------------- | ------------------------------------ | -------------------------------- |
| Expected, their end | What is wrong and how to fix it      | A short entry, if any            |
| Expected, your end  | That it failed, and whether to retry | The cause, with context          |
| A bug               | A generic failure and a reference    | Everything, with the stack trace |

In an HTTP API, the status code and body carry that answer, which
[API design](../../system-design/core-concepts/api-design.md#errors-and-rate-limits)
covers. The OWASP cheat sheet advises a generic response for unexpected errors,
with the details logged on the server, because internals help an
attacker[^owasp].

Try the choices on a small order request:

```figure
name: error-path
alt:
  A simulated order request in three layers. You choose the failure and what
  each layer does with it, and see what the user is told, what the log holds,
  and whether the stock, the card charge, and the order still agree.
guide:
  - "**Failure** picks what goes wrong. The order service first holds stock,
    then charges the card, then saves the order."
  - "**The three indented boxes** are the layers, outermost first. Each says
    what it did with the error."
  - "**Three lower boxes** show the outcome: the user's answer, the log, and the
    data. 'Inconsistent' means someone has to repair it."
  - "**A dimmed list** cannot change anything now, for example because the
    error never reaches that layer."
  - This is a rule-based simulation of one invented service. An undo always
    succeeds here, which real undo steps do not promise.
  - "Try: set the lowest layer to 'swallow it'. The log stays empty, the user
    hears that all is well, and the data is wrong."
```

_Figure: A clean answer to the user says nothing about the data, so choose both
on purpose._

The figure opens on Omar's failure, but here the order service only passes the
error up. The user gets a safe message and the log has the cause. Yet the stock
is held, the card is charged, and the order is missing. Set the order service to
"undo, pass it up". The message does not change, but the stock is released and
the card is refunded.

### Adding context

"Connection refused" at the boundary does not say which connection, for which
order, or why the program wanted it. **Error wrapping** creates a new error that
says what the current layer was trying to do and keeps the original as its
cause.

```ts
try {
  await orders.save(order);
} catch (error) {
  throw new Error(`save order ${order.id}`, { cause: error });
}
```

In JavaScript the `cause` property holds the original, and it may be any value,
not only an `Error`[^cause]. Go does the same with `fmt.Errorf` and the `%w`
verb, after which `errors.Is` and `errors.As` can find the original[^go113].

Wrapping has a cost when other code can inspect the cause. The Go team warns
that a wrapped error becomes part of your API[^go113]. If callers test for your
database's "no rows" error, replacing the database breaks them. So at a module's
edge, [translate the error](./coupling-and-cohesion.md#hiding-decisions) into
one of your own.

Log an error where you handle it, and nowhere else. If each layer logs and
rethrows, one failure appears several times and looks like several. The
[structured log](../../system-design/operations/observability.md#logs) entry at
the boundary can then carry the whole chain and the request's ID.

### Leaving things clean

An exception can leave a function at any call that throws. **Exception safety**
is what a piece of code still guarantees when that happens. David Abrahams
described three levels for C++ libraries[^abrahams], and they apply well
elsewhere:

- **Basic**: invariants still hold and no resource leaks. The state may have
  changed.
- **Strong**: the operation succeeds completely, or the state is exactly as
  before.
- **No-throw**: the operation never throws. Cleanup steps ideally have this.

An import of 50 products fails at the 30th. With the basic guarantee, 29
complete products may be stored, and running the import again has to cope with
them. With the strong one, none are stored, and you can start over.

Release files, locks, and connections with the language's guaranteed cleanup,
such as `finally` in JavaScript. The release then runs on success and failure
alike.

For several changes in one database, a
[transaction](../../system-design/core-concepts/transactions.md) gives you the
strong guarantee. A charge at a payment provider is outside it. There you have
to issue a second action that cancels the first, which is called
[compensation](../../system-design/concurrency-and-transactions/saga.md#compensation-is-not-rollback):

```ts
const hold = await stock.reserve(order);
let charge: Charge | undefined;
try {
  charge = await payments.charge(order);
  await orders.save(order, charge);
} catch (error) {
  if (charge) await payments.refund(charge);
  await stock.release(hold);
  throw new Error(`place order ${order.id}`, { cause: error });
}
```

This sketch shows the shape only, and it is not safe for real money:

- A `charge` that times out may still have taken the money. The variable stays
  empty, so the code releases the stock and refunds nothing.
- A `save` that times out may still have stored the order. The code then refunds
  an order that exists.
- If `refund` fails, the stock stays held and the new error replaces the
  original one.
- If the process dies, no `catch` runs at all.

After a timed-out charge, or a crash right after charging, the customer may have
paid for nothing. No part of the program knows it. So money needs a written
record of each step, which a
[saga](../../system-design/concurrency-and-transactions/saga.md#saving-and-resuming-a-saga)
keeps.

### Swallowed errors

An error is _swallowed_ when code catches it and continues as if nothing
happened. An empty `catch` block is the plain form. A handler that only logs is
harder to notice, because it looks responsible while the program carries on with
a missing result.

It happens in large, maintained systems. Another study looked at 112 severe
Microsoft Azure incidents from 2018 that software bugs caused. In 31% of them,
the detection or handling of a component's failure was missing or wrong. Among
the handling mistakes, ignoring the error report was 35%, and over-reacting was
another 35%[^liu].

Three rules help against both mistakes:

- Catch the narrowest type you can handle, and let the rest pass. A broad catch
  that shut down a whole cluster is one of the study's examples[^yuan].
- If you ignore an error on purpose, say why in a comment. Count it in a metric,
  so that a flood of them is visible.
- Write a test that forces each handler to run. In another 23% of the
  catastrophic failures, running every line of the handler in a test would have
  exposed the fault[^yuan].

A [test double](../testing/test-doubles.md) can make a dependency fail on
demand.
[Property-based tests](../testing/property-based-testing.md#stateful-and-model-based-tests)
can explore sequences of calls.

## Trade-offs

Each style moves the work somewhere. Unchecked exceptions keep the successful
path clear, and a layer with nothing to decide needs no code. Their signatures
do not say what can fail. Checked exceptions and result types list the failures,
so a new one changes many signatures. Error values show every exit, at the price
of repetition. Crash and restart removes handling code, and needs isolation, a
restarter, and saved state.

You can mix them, and most designs should. A reasonable default is to return
expected failures that the caller must decide on as values or checked errors.
Let bugs throw or panic up to the boundary. In a language where exceptions are
the habit, use a result type only where forgetting the failure would be costly.

Restarting does not fix a failure that returns every time. A process that
crashes on one bad message will crash again when the queue redelivers it.
[Health checks](../../system-design/operations/health-checks.md) that keep
restarting it only hide the cause.

### Messages for three readers

One failure has three audiences, and one text rarely serves them all.

| Reader   | Needs                                          | Example                                    |
| -------- | ---------------------------------------------- | ------------------------------------------ |
| User     | What happened and what to do now               | "Your card was declined. Try another one." |
| Caller   | A stable code to branch on, and a fix          | `type: …/card-declined`, plus `detail`     |
| Operator | What was attempted, on what, and why it failed | `charge card, order 81: timeout`           |

The GOV.UK design system writes for people who
[fill in forms](../../frontend-engineering/components-and-state/forms.md#errors-people-can-fix).
It asks for a message that says what happened and how to fix it, without
technical jargon such as error codes[^govuk]. For programs, RFC 9457 defines a
JSON body for HTTP errors called _problem details_. Its `detail` text should
help the client fix the problem rather than debug your server, and clients
should not parse it[^rfc9457]. Give them a field with a fixed value to test
instead.

## Worked example

**The situation.** An endpoint places an order in three steps: reserve stock in
your database, charge the card at a payment provider, and save the order. You
want no customer charged without an order, and no stock held for nothing. These
are the givens of the exercise.

**Step 1 — Sort the failures.** A declined card is expected and the user can act
on it. A refused database connection is expected and the user cannot. A missing
field in your own code is a bug.

**Step 2 — Pick how each travels.** `charge` returns a result with a `declined`
case, so the service cannot forget it. The database failure and the bug stay
exceptions.

**Step 3 — Write one boundary.** The request handler catches the rest, logs it
with the request ID, and answers with a 500 status and that ID. No layer below
needs a general `catch` for reporting. The declined card never gets that far,
because the service releases the stock and replies with a 4xx status.

**Step 4 — Walk each failure point.** List what exists when a step fails, then
what the handler must do.

| Fails at   | Already done           | Handler does       | If the handler is missing |
| ---------- | ---------------------- | ------------------ | ------------------------- |
| Reserve    | Nothing                | Passes it up       | Nothing to repair         |
| Charge     | Stock held             | Releases the stock | Stock held for no order   |
| Save order | Stock held, card taken | Refunds, releases  | Customer pays for nothing |

**Step 5 — Handle the unknown case.** A charge that times out may have
succeeded. Releasing the stock and saying "failed" would be a guess. Send an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys),
a unique ID that lets the provider recognize a repeat. Store it with the order
before the first attempt, so that every repeat sends the same key. Then ask
again or check the charge's status before you decide. A save that times out
needs the same care: look for the order before you refund. While an answer is
unknown, keep the stock held and tell the user that the order is pending.

**Step 6 — Test the handlers.** Force a failure at each of the three steps, and
also make `refund` and `release` fail. Add a charge and a save that time out
after they succeeded. That is seven tests. Each one checks the reply, the log,
and the data, not only that something was thrown.

**What this did not solve.** A crash between the charge and the save runs no
handler. You need a record written before the charge and a job that finishes or
refunds unfinished orders. A
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
helps when the order must also announce itself to other services.

**The result.** Expected failures are values or typed errors, one boundary
reports the rest, and each of the three steps has a tested answer for failure.

## In an interview

**Bring it up when** a design calls another system, changes several things, or
processes work from a queue. "What happens if this step fails?" is the question
to ask yourself aloud.

**Say it in one breath:** "I separate expected failures from bugs. I handle
expected ones where someone can decide. Bugs go to one boundary that logs and
answers safely. Partial work gets undone or recorded."

**Expect these follow-ups:**

- The call timed out. Did it happen? (You do not know. Make a repeat safe.)
- What does the client receive, and what do you log?
- The undo fails. Now what? (Record it, retry it, and alert if it keeps
  failing.)
- How do you test a path that almost never runs? (Inject the failure.)

## Self-check

<details>
<summary>Why should a bug be treated differently from a declined card?</summary>

A declined card is planned for, and the program's state is still sound. A bug
means an assumption was wrong, so the data in memory may be wrong too. Carrying
on can spread the damage, so end that unit of work and report it.

</details>

<details>
<summary>What does "let it crash" need around it to be safe?</summary>

Isolated processes, a supervisor that notices the death and restarts or repairs,
and important state kept outside the process. Without these, a crash is only an
outage.

</details>

<details>
<summary>A handler logs the error and returns an empty list. What can go wrong?</summary>

The caller cannot tell "there is nothing" from "the lookup failed". It may show
an empty page, or delete data that it believes no longer exists. The error is
swallowed, even though there is a log line.

</details>

## Related

- [Coupling and Cohesion](./coupling-and-cohesion.md) — why errors, like types,
  should not leak a module's internals.
- [Timeouts and Retries](../../system-design/reliability/timeouts-and-retries.md)
  — what to do when the answer to a failure is to try again.
- [Circuit Breaker](../../system-design/reliability/circuit-breaker.md) — how to
  stop calling a dependency that keeps failing.
- [Saga Pattern](../../system-design/concurrency-and-transactions/saga.md) —
  undoing work that spans several services.
- [API Design](../../system-design/core-concepts/api-design.md) — the shape of
  the errors your callers receive.
- [Monitoring Real Users](../../frontend-engineering/frontend-in-practice/monitoring-real-users.md#errors-that-a-framework-catches)
  — error boundaries in a UI framework, and how to report what they catch.

## Sources

[^yuan]:
    Yuan, Luo, Zhuang, Rodrigues, Zhao, Zhang, Jain, Stumm. "Simple Testing Can
    Prevent Most Critical Failures: An Analysis of Production Failures in
    Distributed Data-Intensive Systems." OSDI 2014.
    <https://www.usenix.org/system/files/conference/osdi14/osdi14-paper-yuan.pdf>

[^duffy]:
    Joe Duffy. "The Error Model." 2016.
    <https://joeduffyblog.com/2016/02/07/the-error-model/>

[^rust]:
    The Rust Project. "The Rust Programming Language", sections 9.2 and 9.3.
    Accessed December 2026.
    <https://doc.rust-lang.org/book/ch09-02-recoverable-errors-with-result.html>
    <https://doc.rust-lang.org/book/ch09-03-to-panic-or-not-to-panic.html>

[^node]:
    OpenJS Foundation. "Process", Node.js documentation, "Warning: Using
    'uncaughtException' correctly". Accessed December 2026.
    <https://nodejs.org/api/process.html>

[^armstrong]:
    Joe Armstrong. "Making Reliable Distributed Systems in the Presence of
    Software Errors." Doctoral thesis, Royal Institute of Technology,
    Stockholm, 2003. <https://erlang.org/download/armstrong_thesis_2003.pdf>

[^jls]:
    Gosling et al. "The Java Language Specification, Java SE 25 Edition",
    chapter 11, "Exceptions." Oracle, 2025.
    <https://docs.oracle.com/javase/specs/jls/se25/html/jls-11.html>

[^gosyntax]:
    Robert Griesemer. "[ On | No ] syntactic support for error handling." The Go
    Blog, 2025. <https://go.dev/blog/error-syntax>

[^go113]:
    Damien Neil and Jonathan Amsterdam. "Working with Errors in Go 1.13." The Go
    Blog, 2019. <https://go.dev/blog/go1.13-errors>

[^cause]:
    Mozilla. "Error: cause." MDN Web Docs. Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Error/cause>

[^mustuse]:
    The Rust Project. "Module std::result", section "Results must be used".
    Accessed December 2026. <https://doc.rust-lang.org/std/result/>

[^abrahams]:
    David Abrahams. "Exception-Safety in Generic Components." Boost. Accessed
    December 2026. <https://www.boost.org/doc/user-guide/exception-safety.html>

[^liu]:
    Liu, Lu, Musuvathi, Nath. "What Bugs Cause Production Cloud Incidents?"
    HotOS 2019. <https://people.cs.uchicago.edu/~shanlu/paper/hotos19_azure.pdf>

[^owasp]:
    OWASP. "Error Handling Cheat Sheet." Accessed December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html>

[^govuk]:
    GOV.UK Design System. "Error message." Accessed December 2026.
    <https://design-system.service.gov.uk/components/error-message/>

[^rfc9457]:
    Nottingham, Wilde, Dalal. "Problem Details for HTTP APIs." RFC 9457, 2023.
    <https://www.rfc-editor.org/rfc/rfc9457.html>
