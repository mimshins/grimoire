---
title: Test Doubles
summary:
  Stand-ins for real dependencies make tests fast and controllable, and each one
  is a claim about the real thing that something has to check.
type: concept
status: reviewed
tags: [testing, architecture]
last-verified: 2026-12-30
aliases: [mocks and stubs, mocking]
terms:
  System under test: "#why-a-test-needs-a-stand-in"
  Stub: "#five-kinds"
  Mock: "#five-kinds"
  Fake: "#five-kinds"
  Spy: "#five-kinds"
  Dummy (test): "#five-kinds"
  State verification: "#state-or-behavior"
  Behavior verification: "#state-or-behavior"
  Classical testing: "#classical-and-mockist-styles"
  Mockist testing: "#classical-and-mockist-styles"
requires:
  - ./testing-strategy.md
---

# Test Doubles

## TL;DR

- A _test double_ is any object or function that stands in for a real dependency
  in a test. Dummy, stub, spy, mock, and fake differ in what they do for the
  test.
- A test can check the **result** or the **calls** your code made. Checking
  calls ties the test to how the code works, so a harmless rewrite can break it.
- A double repeats what you believed about the dependency on the day you wrote
  it. When the real thing changes, tests that use only doubles stay green.
- Prefer the real thing when it is fast and predictable, then a fake, then a
  stub or a mock. Put doubles on interfaces you own.
- Run one suite of expectations against both the fake and the real thing. It
  notices only the behavior that it asks about.

## Why it matters

A sign-up function saves a user and sends a welcome email. A test with the real
dependencies needs a database with the right rows and a mail service that emails
no stranger. It also needs a way to make the database fail on demand. Such a
test is slow, hard to set up, and sometimes fails for reasons that have nothing
to do with your code.

So you replace the dependency with something you control. The price is that the
test now runs a configuration that production never runs[^meszaros]. If the
stand-in is wrong, the test passes and the program fails. Ana signs up with an
address that already has an account. The stand-in answers "taken", as its author
expected. The real database throws an error that nobody handles, so Ana sees a
broken page.

## How it works

### Why a test needs a stand-in

The code that a test is about is the _system under test_. The things it calls
are its dependencies, and a test double replaces one of them. The name comes
from the stunt double in a film, and Gerard Meszaros chose it as the general
word for every kind of stand-in[^meszaros][^fowler].

A test needs a double for one of these reasons[^meszaros]:

- The real dependency is not available, or has effects you do not want, such as
  charging a card.
- The test must force a rare answer, such as a timeout or a full disk.
- The test must see what your code sent out, and nothing else records it.
- The real dependency is too slow to run often.

The double has to go where the real thing was. The plain way is for your code to
[receive the dependency from outside](../code-design/solid-principles.md#depending-on-abstractions)
instead of creating it. Some languages can also swap a function while a test
runs[^swe]. In
[Hexagonal Architecture](../architecture/hexagonal-architecture.md) these plug
points are the [ports](../architecture/hexagonal-architecture.md#ports):
interfaces that the application defines for what it needs. Here are two ports
and the function under test:

```ts
export interface Users {
  has(email: string): Promise<boolean>;
  // "taken" when a user with this email exists.
  add(email: string): Promise<"added" | "taken">;
}
export interface Mailer {
  welcome(email: string): Promise<void>;
}

export async function signUp(users: Users, mailer: Mailer, email: string) {
  const outcome = await users.add(email);
  if (outcome === "added") await mailer.welcome(email);
  return outcome;
}
```

### Five kinds

People often say "mock" for every stand-in. Meszaros names five kinds by what
the test uses them for, and the names help when you discuss a test[^meszaros]:

| Kind      | What it does                                         | Typical question it answers               |
| --------- | ---------------------------------------------------- | ----------------------------------------- |
| **Dummy** | Fills a parameter and is never used[^fowler]         | None. It only lets the code compile.      |
| **Stub**  | Gives prepared answers[^fowler]                      | What does my code do when it hears this?  |
| **Spy**   | A stub that also records how it was called[^fowler]  | What did my code send? Check it later.    |
| **Mock**  | Is told in advance which calls to expect[^fowler]    | Did my code make exactly these calls?     |
| **Fake**  | Works for real, with a shortcut unfit for production | Does my code behave well with this thing? |

Meszaros sorts them by what the test does through them[^meszaros]. A stub feeds
values into your code. A spy and a mock watch what your code sends out. The spy
saves it for the test to check afterwards, while the mock checks it as the calls
arrive. A fake is there to work, so the test uses it for neither job. He also
notes that a dummy is not really a double, because it only stands in for a value
that nobody reads.

An in-memory database is the usual example of a fake[^fowler]. You can write
these objects by hand in a few lines. Here are a stub, a spy, and a fake:

```ts
const stubUsers: Users = { has: async () => true, add: async () => "taken" };
const sent: string[] = [];
const spyMailer: Mailer = {
  welcome: async email => void sent.push(email),
};

class FakeUsers implements Users {
  private readonly emails = new Set<string>();
  async has(email: string) {
    return this.emails.has(email);
  }
  async add(email: string) {
    if (this.emails.has(email)) return "taken";
    this.emails.add(email);
    return "added";
  }
}
```

Call `signUp` for `ana@example.com` with the spy as its mailer. With the stub,
the answer is `"taken"` although nobody ever signed up, and `sent` stays empty.
With the fake, the first call gives `"added"` and `sent` gets one entry. A
second call gives `"taken"`, and `sent` still has one. The fake remembers, so it
can test a sequence. The stub is quicker to write, but it knows only the answer
that you typed.

A _mocking library_ generates stubs, spies, and mocks for you, so you write no
class for each test[^swe]. Java has Mockito, C++ has googlemock, and Python
ships `unittest.mock`[^swe]. The libraries often call every generated object a
mock, even when the test uses it as a stub. That is why the chapter on doubles
in _Software Engineering at Google_ avoids the word "mocking"[^swe].

### State or behavior

A test can judge your code in two ways[^fowler]:

- **State verification** checks what came out: a return value, or what the
  dependency now holds.
- **Behavior verification** checks the calls: which method, with which
  arguments, how many times.

With the fake, you call `signUp` twice with one address and check that the
second result is `"taken"`. With a mock, you state beforehand that `add` must be
called once, and the test fails on any other call.

The difference shows when you [rewrite the code](../code-design/refactoring.md).
Suppose `signUp` starts to call `has` before `add`, and behaves as before. The
fake test still passes. A strict mock fails, because it saw a call that it did
not expect. Changing how code calls its collaborators, the objects it works
with, usually breaks mockist tests[^fowler].

Google's authors report the same from a large codebase. Some people there
jokingly call tests that overuse call checks _change-detector tests_. Such tests
fail on any change to the code while behavior stays the same[^swe]. The authors'
advice is to prefer state checks, and to check calls mainly in two cases[^swe]:

- You cannot check state, because no real implementation or fake can run in the
  test.
- The number or order of calls is itself the requirement. A cache that must not
  hit the database twice is an example.

When you do check calls, check the ones that change something, such as "send
email". A call that only reads already shows its effect in the result[^swe].

### Classical and mockist styles

A second choice is when to use a double at all. Martin Fowler describes two
styles of
[test-driven development](./testing-strategy.md#when-to-write-the-test), which
is writing the test before the code. In his account, a _classical_ tester uses a
double when the real object is awkward. A _mockist_ tester uses a mock for any
object with interesting behavior[^fowler]. If `signUp` also used an address
parser with rules of its own, the classical tester would let the real parser
run. The mockist would replace it and check the call.

The mockist case is about design more than about speed. Freeman, Pryce,
Mackinnon, and Walnes, who developed the technique, describe writing a test with
a mock for a neighbor that does not exist yet. The expected calls become that
neighbor's interface, so the design grows from what each caller needs[^freeman].
Classicists answer that real objects catch mistakes where classes meet. The
price is that one bug can fail many tests[^fowler].

Which one to use is opinion, argued from experience. Fowler says he prefers the
classical style[^fowler]. The Google authors say they found mockist testing hard
to scale in their codebase[^swe]. The people who built it find that it improves
their designs[^freeman]. These are reports from practitioners, not controlled
comparisons.

### Time and randomness

The clock and the random generator are dependencies too, although they do not
look like it. A test of "the invite expires after seven days" cannot wait seven
days. JavaScript's `Math.random` picks its own seed, so a test cannot make it
repeat[^mdn]. Pass both in:

```ts
export function newInvite(now: () => number, token: () => string) {
  return { token: token(), expiresAt: now() + 7 * 24 * 3600 * 1000 };
}

const invite = newInvite(
  () => 1_000,
  () => "abc",
);
// invite.expiresAt is 604801000, on every run
```

Production passes `Date.now` and a secure generator. Java builds the same idea
into its library: `Clock` is an object you pass in, and `Clock.fixed` always
returns one instant[^clock]. Where you cannot change the signature, a test tool
can replace the global instead. Node's test runner can fake `Date` and the timer
functions, and that feature has been stable since version 23.1.0[^node].
Uncontrolled time and randomness can also cause [flaky tests](./flaky-tests.md),
which pass and fail without a code change.

### When a double lies

A double does not follow the real dependency. An upgrade can change what a
library returns, while every test that replaced the library stays
green[^mockito]. The Google authors call the likeness between a double and the
real thing its _fidelity_[^swe]. A stub cannot guarantee it, because the test
author typed the answer in[^swe].

Change the store or the code below and see which tests notice.

```figure
name: double-drift
alt:
  Five tests of a sign-up function. A menu changes either the real user store or
  the code. Changes to the store turn at most the contract test against the real
  store red, and a harmless rewrite turns only the mock test red.
guide:
  - "**The menu** makes one change. Entries that start with Store change the real
    dependency. Entries that start with Code change your function."
  - "**Each row** is one test, with the store it talks to. PASS or FAIL is in
    words, and a failed row says what went wrong."
  - "**The doubles never change.** They hold what their author believed before
    the change."
  - "This is a small simulation: five tests run in your browser against toy
    objects. No database is involved."
  - "Try the duplicate change and count the green rows. Then try the rewrite, and
    note which test fails although nothing is wrong."
```

_Figure: Only a test that touches the real store can notice that it changed, and
only if it asks about that behavior._

When a duplicate starts to throw, four of the five rows stay green. The stub and
the fake still answer `taken`, because that is what their author believed. Only
the row that runs against the real store fails, and it has found a real bug.
With the rewrite, the only red row is a false alarm: the mock test met an
unexpected call to `has`.

The usual repair is a _contract test_: one suite of expectations about the
interface, run against every implementation. The fake passes it, and so does the
real _adapter_, the class that implements the port with the database. So the two
cannot drift apart on the behavior that the suite describes[^swe]. Google's
advice is that the team owning the real implementation should also write and
maintain the fake[^swe].

```mermaid
flowchart TD
    accTitle: One contract suite for the fake and the real store
    accDescr: The same suite runs against the fake and against the real adapter with its database. Tests of the application code then use the fake.
    S[Contract suite] -->|runs against| F[Fake store]
    S -->|runs against| R[Real adapter]
    R --> D[(Real database)]
    T[Tests of your code] -->|trust| F
```

_Figure: Your fast tests may trust the fake because a slower suite holds it to
the real store._

A suite only finds what it asks about. In the figure, the store starts to ignore
letter case and every test stays green, because no test signs up `Ana` after
`ana`. For a service that another team runs, the related technique is
[contract testing](./contract-testing.md), where the provider verifies what its
callers expect.

**Do not mock what you do not own.** A mock of a third-party library encodes
your guess about code that others will change[^mockito]. Freeman and colleagues
give a design reason too: you cannot reshape a fixed type to suit what the test
teaches you[^freeman]. Both advise a thin wrapper of your own around the
library[^mockito][^freeman]. Then you double the wrapper, and integration tests
check the wrapper against the real library[^mockito]. Keep the wrapper in your
application's words. Otherwise the vendor's types and errors leak through
it[^mockito].

### Running the real thing

A double is often a way to avoid an inconvenient dependency, and containers have
removed much of the inconvenience. A _container_ is an isolated process that
starts from a ready-made image of, say, a database or a message broker.
Testcontainers is a library that starts Docker containers from your test code,
so you need no shared test database[^testcontainers]. Parallel
[build pipelines](../delivery/continuous-integration.md) each get their own
instances, so they do not spoil each other's data[^testcontainers].

This gives the contract suite a real side to run against. It does not remove the
need for doubles:

- Starting a database takes longer than creating an object, so the fast tests
  still use the fake.
- A third-party service that you cannot run yourself has no real image.
- Some failures, such as a timeout after a successful write, are far easier to
  produce with a stub.

Google's order of preference is the real implementation when it is fast,
deterministic, and simple to construct. A fake comes next, and stubs and call
checks come last[^swe]. _Deterministic_ means that the same code gives the same
result on every run.

## Trade-offs

| Choice                  | You gain                                  | You pay                                        |
| ----------------------- | ----------------------------------------- | ---------------------------------------------- |
| Real dependency         | High fidelity, no extra code              | Slower runs, more setup, more sources of noise |
| Fake                    | Fast, holds state, survives rewrites      | Code to write, maintain, and verify            |
| Stub                    | Any answer on demand, including failures  | The answer may be wrong or go stale            |
| Spy or mock with checks | Sees effects that nothing else can report | Ties the test to the calls                     |

**Over-mocking** is what happens when doubles replace things that could have
run. The test setup grows long, the test repeats the code it checks, and a
rewrite breaks it. It can also pass while the pieces do not fit
together[^mockito][^swe]. Do not double values such as money, dates, or lists,
which are cheap to build for real[^mockito][^swe].

**What studies say** is limited. Spadini and colleagues examined over 2,000 test
dependencies in three open-source projects and one industrial system, all using
Java. They also surveyed 105 professionals[^spadini]. Developers said they
usually mock what makes testing hard, such as web services and databases. They
prefer not to mock domain objects, the classes that hold the business rules. A
main challenge they reported was keeping the mock's behavior compatible with the
real class[^spadini]. This describes what people do and say, and does not show
which choice finds more bugs.

A newer study by Hora and Robbes looked at commits from 2025 in 2,168
repositories that were set up for a coding agent. The code was TypeScript,
JavaScript, or Python. Among commits that changed tests, 36% of those by agents
added a double, against 26% of the others[^hora]. Inside the same repository the
gap was small or negligible. The study detects doubles from names such as `mock`
or `fake` in the code, and it does not measure test quality. It is still a
reason to review generated tests for doubles that replace the thing being
tested.

## Worked example

**The situation.** A team's sign-up service stores users in a relational
database and sends mail through a vendor's library. The full test suite must be
quick enough to run on every change. Sign-up links expire after a day. These are
givens of the exercise.

**Step 1 — List what is awkward.** The database is slow to share between tests.
The mail vendor must not receive test traffic. The clock and the link token make
results differ from run to run. The function that builds the message only
computes a value from its inputs, so it runs for real.

**Step 2 — Own the interfaces.** The application defines `Users`, `Mailer`,
`now`, and `token`. Only one small adapter imports the mail vendor's library.

**Step 3 — Pick a double for each.** Each choice follows from what the test has
to see:

| Dependency      | Fast tests use          | Why                                              |
| --------------- | ----------------------- | ------------------------------------------------ |
| `Users`         | A fake                  | Tests need to sign up twice and see the conflict |
| `Mailer`        | A spy                   | A sent email is visible nowhere else             |
| `now` and token | Stubs                   | The test fixes both to compute the expiry        |
| Mail adapter    | No double of the vendor | Test it against the vendor's sandbox, if any     |

**Step 4 — Test behavior through results.** One core test reads like a
requirement:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";

test("a second sign-up sends no second welcome", async () => {
  const users = new FakeUsers();
  const sent: string[] = [];
  const mailer: Mailer = { welcome: async email => void sent.push(email) };

  assert.equal(await signUp(users, mailer, "ana@example.com"), "added");
  assert.equal(await signUp(users, mailer, "ana@example.com"), "taken");
  assert.deepEqual(sent, ["ana@example.com"]);
});
```

The spy is checked because sending mail changes the world. Nothing checks how
often `add` or `has` ran, so the rewrite that adds `has` passes.

**Step 5 — Keep the fake honest.** The contract suite takes a factory, so the
same cases run against `FakeUsers` and against the database adapter:

```ts
export function usersContract(name: string, make: () => Promise<Users>) {
  test(`${name}: an email is added once`, async () => {
    const users = await make();
    assert.equal(await users.add("ana@example.com"), "added");
    assert.equal(await users.add("ana@example.com"), "taken");
    assert.equal(await users.has("ana@example.com"), true);
  });
}
```

For the database, `make` returns the adapter on an empty table, in a container
that the test starts. Run the fake side with every change and the database side
at least before a release reaches users.

**Step 6 — Add what the team forgot.** A support ticket shows two accounts that
differ only in letter case. The rule is now "one account per address, ignoring
case". Write that case in the contract suite first. The fake and the adapter
both fail it, and both get fixed. The doubles could not have found this, because
nobody had told them the rule.

**Step 7 — Check the wiring.** One
[end-to-end test](./testing-strategy.md#levels-and-sizes) starts the service
with its production wiring and signs a user up. It uses a test mail account, and
it catches a wrong setting that no double can see. Meszaros gives the same
advice: keep at least one test without the double[^meszaros].

**What doubles did not solve.** The mail vendor can change how it treats a
request, and only a run against the vendor shows that. A crash between saving
the user and sending the mail also loses the welcome, which is a design problem.
The
[transactional outbox](../../system-design/concurrency-and-transactions/transactional-outbox.md)
addresses it.

The result is fast tests that survive rewrites, plus a slower suite that keeps
their assumptions true.

## In an interview

**Bring it up when** asked how you test code that calls a database or another
service, or why a test suite breaks on every change.

**Say it in one breath:** "I use the real thing when it is fast and predictable.
Otherwise I use a fake behind an interface we own, and one contract suite runs
against both. I check results, and I check calls only for effects that nothing
else shows."

**Then name the limit:** a double cannot tell you that the real dependency
changed, and the contract suite only covers what it asks.

**Expect these follow-ups:**

- How does a mock differ from a stub?
- Why did a rewrite break two hundred tests?
- How do you test code that depends on today's date?

## Self-check

<details>
<summary>A test sets up a double to return <code>"taken"</code> and checks the returned value. Which kind of double is it?</summary>

A stub, even if a mocking library created it. It gives a prepared answer, and
the test checks a result rather than the calls.

</details>

<details>
<summary>Your code now reads before it writes, and behaves the same. Which tests can fail?</summary>

Tests that expect an exact list of calls, typically strict mocks. Tests that
check results against a fake or the real store still pass.

</details>

<details>
<summary>All tests pass after a database upgrade changed an error. What was missing?</summary>

A test that ran against the real database and triggered that error. Doubles keep
the old behavior until somebody edits them.

</details>

## Related

- [What to Test, and Where](./testing-strategy.md) — how many tests need the
  real dependency, and at which level.
- [Contract Testing](./contract-testing.md) — keeping a double honest when
  another team runs the real service.
- [Flaky Tests](./flaky-tests.md) — what goes wrong when time, order, or shared
  services stay uncontrolled.
- [Hexagonal Architecture](../architecture/hexagonal-architecture.md#testing-through-the-ports)
  — the structure that gives each double a place to plug in.
- [Testing User Interfaces](../../frontend-engineering/frontend-in-practice/testing-user-interfaces.md#faking-the-network)
  — faking the network under a page that runs in a browser.

## Sources

[^meszaros]:
    Gerard Meszaros. "Test Double." xUnitPatterns.com, a draft of the pattern in
    _xUnit Test Patterns_. Accessed December 2026.
    <http://xunitpatterns.com/Test%20Double.html>

[^fowler]:
    Martin Fowler. "Mocks Aren't Stubs." martinfowler.com, 2007.
    <https://martinfowler.com/articles/mocksArentStubs.html>

[^swe]:
    Andrew Trenk, Dillon Bly. "Test Doubles." _Software Engineering at Google_,
    chapter 13, O'Reilly, 2020.
    <https://abseil.io/resources/swe-book/html/ch13.html>

[^freeman]:
    Steve Freeman, Nat Pryce, Tim Mackinnon, Joe Walnes. "Mock Roles, not
    Objects." OOPSLA, 2004. <https://jmock.org/oopsla2004.pdf>

[^mockito]:
    Mockito contributors. "How to write good tests." mockito/mockito wiki,
    revision of June 2025.
    <https://github.com/mockito/mockito/wiki/How-to-write-good-tests>

[^testcontainers]:
    Testcontainers. "Getting Started." Accessed December 2026.
    <https://testcontainers.com/getting-started/>

[^spadini]:
    Davide Spadini, Maurício Aniche, Magiel Bruntink, Alberto Bacchelli. "To
    Mock or Not To Mock? An Empirical Study on Mocking Practices." MSR, 2017.
    <https://sback.it/publications/msr2017b.pdf>

[^hora]:
    Andre Hora, Romain Robbes. "Are Coding Agents Generating Over-Mocked Tests?
    An Empirical Study." MSR, 2026. <https://arxiv.org/pdf/2602.00409>

[^mdn]:
    MDN contributors. "Math.random()." MDN Web Docs. Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/random>

[^clock]:
    Oracle. "Class Clock." Java SE 25 API documentation. Accessed December 2026.
    <https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/time/Clock.html>

[^node]:
    Node.js contributors. "Test runner: MockTimers." Node.js documentation.
    Accessed December 2026. <https://nodejs.org/api/test.html#class-mocktimers>
