---
title: What to Test, and Where
summary:
  How to choose the size and scope of automated tests, what they should assert,
  and what the studies of TDD and coverage support.
type: concept
status: reviewed
tags: [testing]
last-verified: 2026-12-30
aliases: [testing strategy, test levels, automated testing]
terms:
  Regression test: "#what-a-test-tells-you"
  Unit test: "#levels-and-sizes"
  Integration test: "#levels-and-sizes"
  End-to-end test: "#levels-and-sizes"
  Test pyramid: "#the-pyramid-and-its-critics"
  Testing trophy: "#the-pyramid-and-its-critics"
  Test-driven development: "#when-to-write-the-test"
  Code coverage: "#how-much-is-enough"
---

# What to Test, and Where

## TL;DR

- A test costs run time, upkeep and false alarms. Put each check in the smallest
  test that can still see the bug.
- **Scope** is how much code a test checks. **Size** is what it may use, such as
  other processes and the network. Size mostly decides speed and reliability.
- The pyramid, the trophy and the honeycomb disagree about the mix. Much of the
  dispute comes from different meanings of "unit" and "integration".
- Assert what a caller can observe, so that a refactoring breaks no test.
- The evidence on TDD is mixed. **Coverage** finds code that no test runs, but
  it does not show that the tests would notice a wrong result.

## Why it matters

Lena tidies the shipping rule of a checkout, where orders of 50 euros or more
ship free. She writes `> 50` where the code said `>= 50`. She tries a basket of
60 euros by hand, and it ships free. The next customer whose basket comes to
exactly 50 euros pays for shipping.

Every change can break something that worked yesterday. A person can click
through the application after each change, but that is slow and people skip
steps. _Automated tests_ are programs that run your code and compare what
happens with what should happen, so a machine repeats the checking.

The repeating is automatic, but the tests are not free. Each one has to be
written, run and updated. A test can also be _flaky_, which means it passes and
fails on the same code. Google's engineers report that tests begin to lose value
as flakiness approaches 1% of runs, because people stop trusting
failures[^size].

So the useful question is which tests to have. A suite of many browser tests can
take an hour and fail at random. A suite that only checks single functions can
pass while the application cannot save an order. A testing strategy says which
risks each kind of test covers.

## How it works

### What a test tells you

A test sets up a situation, does something and checks the result. The last part
is the _assertion_. A passing test says that this case behaved as asserted in
this run. It says nothing about cases that nobody wrote.

Most of the value comes later. A _regression_ is a behavior that worked and then
broke. A **regression test** is a test you keep and rerun, so that a later
change cannot break that behavior unnoticed. Google states the idea as a rule
for its teams: if you want a behavior to survive other people's changes, put a
test on it[^size].

A useful test therefore has three properties. It fails when the behavior is
wrong and stays quiet when the behavior is right. It also answers soon enough
that somebody still waits for it.

### Levels and sizes

The usual names describe _scope_, the amount of code a test checks[^size]:

- A **unit test** checks a small part, such as one function or a few classes.
- An **integration test** checks that a few parts work together, such as a
  service and its database.
- An **end-to-end test** drives the whole system the way a user does, for
  example by clicking in a browser.

The names are loose, because each team decides what its "unit" is[^unit]. Unit
tests also come in two styles. A _sociable_ test lets the code call its real
collaborators, the other objects it depends on. A _solitary_ test replaces them
with stand-ins, so that only one part can make it fail[^unit].
[Test Doubles](./test-doubles.md#five-kinds) covers the kinds of stand-in.

_Integration test_ also has two senses. A _narrow_ one runs only the code that
talks to another service, against a stand-in. A _broad_ one needs live versions
of all the services. Many developers mean only the broad kind[^integration], so
ask which one a colleague means.

```mermaid
flowchart TD
    accTitle: The parts of a checkout service
    accDescr: A web page calls the checkout API. The API uses pricing rules, a database and an outside payment provider.
    P["Web page"] --> A["Checkout API"]
    A --> R["Pricing rules"]
    A --> D[("Database")]
    A --> Y["Payment provider"]
```

_Figure: A unit test runs the pricing rules alone. An integration test adds the
API and the database. An end-to-end test starts at the web page._

Google classifies tests a second way, by _size_, which is about what a test is
allowed to use while it runs[^size]:

| Size   | May use                                                        | So it is                            |
| ------ | -------------------------------------------------------------- | ----------------------------------- |
| Small  | One process. No sleeping, network, disk or other blocking call | Fast and nearly always repeatable   |
| Medium | Several processes and threads on one machine                   | Slower, with more sources of chance |
| Large  | Several machines and real networks                             | Slowest and least predictable       |

Size and scope usually grow together, but they are separate choices. Scope asks
how much code is checked, and size asks what the test may use. A test can cross
many parts of your code and stay small, if the database and the provider are
in-memory stand-ins. A test of one query is medium if it needs a real database
server on the same machine. Google prefers the smallest size that can test a
given piece of behavior, whatever its scope, because speed and repeatability
depend mostly on size[^size].

Small has a price, because a stand-in can be wrong. The person who writes a
_mock_, a scripted stand-in, may misunderstand the real service. The real
service can also change later while the mock stays the same[^large]. Some faults
also live outside the code, in configuration. Google reported in 2020 that
configuration changes were the main cause of its major outages, and unit tests
alone cannot check them[^large]. Larger tests exist to be closer to the real
system[^large].

### The pyramid and its critics

The **test pyramid** says to have many low-level tests and few tests that run
through the
[user interface](../../frontend-engineering/frontend-in-practice/testing-user-interfaces.md).
Between them sit tests that call the application just below that interface. Mike
Cohn described it in a 2009 book. He first drew it in 2003 or 2004, in
conversation with Lisa Crispin, and Jason Huggins reached the same idea on his
own around 2006[^pyramid]. The argument is that broad tests are slow, brittle
and expensive to write. A suite turned upside down, mostly browser tests, is
often called an ice-cream cone[^pyramid]. The argument rests on those costs.
Martin Fowler notes that if your broad tests are fast, reliable and cheap to
change, you do not need the lower-level ones[^pyramid].

As one data point, Google's very rough aim is 80% unit, 15% integration and 5%
end-to-end tests, a split by scope and not by size[^size]. Two other shapes put
the weight in the middle:

- The **testing trophy** is Kent C. Dodds's model from 2018. It adds static
  checks such as type checking at the bottom and favors integration tests. He
  wrote it for JavaScript front-end code, and says he did not consider
  microservices[^trophy].
- The _honeycomb_ is Spotify's 2018 model for microservices, which are small
  services that call each other. It favors tests of one service with its real
  database. It keeps few tests of internals, and ideally none that depend on
  another system being correct[^honey].

These shapes look like a fight about proportions, but the words differ. Fowler
thinks the disagreement is probably an illusion, because the two sides define
"unit test" differently[^pyramid]. Picture 80 tests that call the checkout with
its real pricing rules and an in-memory database. One team counts them as
sociable unit tests, and another counts them as integration tests. The two teams
report different shapes for the same suite. Before you argue about a ratio, ask
what one test of each kind runs.

### What to assert

A _brittle_ test fails after a change that introduced no bug. The usual reason
is that it checks how the code works inside. Google's advice is that a test
should need editing only when the required behavior changes, so a refactoring
should leave it alone[^unit-book]. A
_[refactoring](../code-design/refactoring.md)_ changes the structure of code and
keeps what it does.

```ts
// Tied to how the code works: breaks if the function is split or renamed.
assert.equal(shippingCalculator.addFee.mock.callCount(), 1);

// Tied to what a caller sees: an order of 40 euros pays 5 for shipping.
assert.equal(checkout([{ price: 20, quantity: 2 }]).total, 45);
```

Break the fee, so that `addFee` adds 50 instead of 5. The first test still
passes, because the function was called once. The second gets 90 and fails. Now
repair the fee and rename the function. The first test fails although nothing is
wrong, and the second still gets 45.

Three habits follow from the same idea[^unit-book]:

- **Call what real callers call.** Test through the public interface, so that
  private helpers can move.
- **Check the result, not the calls.** Look at the returned value or the stored
  row. A check that some method was called
  [breaks more easily](./test-doubles.md#state-or-behavior).
- **Write one test for each behavior**, not for each method. A test named "an
  order of 50 euros ships free" tells the next reader what broke.

Code that keeps its rules apart from the database and the network is easier to
test this way, and
[Hexagonal Architecture](../architecture/hexagonal-architecture.md#testing-through-the-ports)
shows one layout. When you can describe a rule that holds for every input,
[property-based testing](./property-based-testing.md#from-examples-to-properties)
generates the cases for you.

### When to write the test

**Test-driven development** (TDD) is Kent Beck's method from the late 1990s. You
list the cases, then repeat three steps for each one[^tdd].

```mermaid
flowchart TD
    accTitle: The TDD cycle
    accDescr: Write a failing test, write code until it passes, clean up the code, then take the next case.
    A["Write a failing test"] --> B["Make it pass"]
    B --> C["Clean up the code"]
    C -->|"next case"| A
```

_Figure: The third step is part of the method. Skipping it leaves tested but
messy code._

Fowler names two benefits: the code arrives with tests, and you design the
interface before the insides. He also says that neglecting the clean-up step is
the most common failure he hears of[^tdd].

The studies support less than either camp claims. _External quality_ below means
how well the code does what was asked.

- A 2013 meta-analysis, which pools the results of earlier studies, covered 27
  of them. Overall it found a small gain in external quality and little to no
  effect on productivity. In industrial studies, both the quality gain and the
  productivity drop were much larger than in academic ones[^rafique].
- A 2008 study compared four industrial teams using TDD, three at Microsoft and
  one at IBM, with similar projects. Defects per line of code before release
  were 40% to 90% lower. Managers estimated 15% to 35% more initial development
  time[^nagappan]. The projects were not identical and nobody assigned teams at
  random, so other differences may explain part of the gain.
- A 2021 analysis pooled 12 controlled experiments with 411 people, most of them
  students. Beginners at TDD scored slightly higher on quality when they wrote
  the test after each small piece of code. The difference was not statistically
  significant, and the tasks were small exercises[^santos].
- A study of 39 professionals on workshop tasks found that writing the test
  first or second had no important influence on quality or productivity. Short,
  even work cycles went with better results. The authors suggest that the small
  steps may explain the benefits claimed for TDD[^fucci].

Case studies of real projects tend to report larger gains than short experiments
do. The authors of the 2021 analysis suggest that study length, unfamiliarity
with TDD and comparisons between different systems may explain it[^santos]. A
reasonable reading is that small steps, each ending in a test, are worth
keeping. Whether the test must come first is still open.

For bugs, the order is easier to defend. Fowler advises that before you fix a
bug that a broad test found, you reproduce it with a unit test[^pyramid]. The
failing test proves that you reproduced the fault, and it stays as a regression
test. The same habit gives a coding agent a target, as
[Verification Loops](../../ai-engineering/agentic-coding/verification-loops.md#write-the-failing-test-first)
explains.

### How much is enough

**Code coverage** is the share of code that ran during the tests. _Line
coverage_ counts lines, and _branch coverage_ counts the outcomes of each
decision, such as both sides of an `if`. A line can run without any assertion
about its effect, so coverage shows that code ran and not that it was
checked[^size].

Assertions alone do not close the gap. Test Lena's rule with baskets of 20 and
60 euros, and check the fee each time. Both sides of the `if` have run, so its
branch coverage is complete. Both tests pass with `> 50` and with `>= 50`. Only
a basket of exactly 50 euros tells the two apart.

Researchers generated 31,000 test suites for five large Java programs. With the
number of tests held equal, coverage had only a low to moderate correlation with
the share of planted faults a suite caught. Stricter kinds of coverage did not
help. The authors advise using coverage to find untested parts, and not as a
quality target[^coverage].

That result is disputed in part. A 2020 paper, with Holmes among its authors,
argues that fixing the number of tests by random sampling is a flawed method. On
231 real faults, tests picked to raise coverage found more than the same number
picked at random[^revisit]. So coverage carries some signal, although neither
paper gives a percentage to aim for.

Google's published guidance says no single number fits every product. It offers
60% as acceptable, 75% as commendable and 90% as exemplary, and prefers that
teams choose their own target. It puts the value in reading which lines are not
covered, above all in the code a change touches. It still advises blocking a
deployment that misses the team's chosen standard[^google-cov]. The same
company's testing chapter warns that a required minimum tends to become the
maximum[^size]. Treat these as one company's experience.

To ask whether tests would notice a mistake,
[mutation testing](../../ai-engineering/agentic-coding/verification-loops.md#how-strong-are-the-tests)
plants small errors and counts how many the tests catch.

You have enough tests when the failures you fear would turn one of them red.
That is a judgment about risk, so spend more on payment code than on the color
of a button.

## Trade-offs

| Test                  | You gain                                    | You pay                                      |
| --------------------- | ------------------------------------------- | -------------------------------------------- |
| Unit, solitary        | A failure points at one part                | Stand-ins can drift from the real thing      |
| Unit, sociable        | Real collaboration, fewer stand-ins         | One bug can fail many tests                  |
| Integration           | Queries, schemas and wiring are real        | Slower, and needs a database or another part |
| End-to-end            | The user's path works as a whole            | Slow, flaky more often, hard to diagnose     |
| Static checks (types) | Feedback before anything runs               | They say little about behavior               |
| Contract              | Two services can be checked apart[^large]   | Extra setup on both sides                    |
| Manual, exploratory   | A person notices what nobody thought to ask | It does not repeat by itself                 |

[Contract Testing](./contract-testing.md#consumer-driven-contracts) covers the
contract row. Some faults appear only with real traffic, which is why teams also
release to a small share of users first, as a
[canary](../../system-design/operations/deployment-strategies.md#canary-releases).

Flakiness grows expensive with scale. Suppose each test fails wrongly once in a
thousand runs, and you run 10,000 test runs a day. You then investigate about
ten false alarms daily[^size]. [Flaky Tests](./flaky-tests.md) covers the causes
and cures.

## Worked example

**The situation.** You own a checkout service with the parts in the first
diagram. Orders of 50 euros or more ship free. You want a suite that runs on
every change. The ten bugs, test counts, run times and false-failure rates below
are givens of the exercise, not measurements. Assume that the tests run one
after another and fail independently.

| Level       | Few, many | Time per test | Fails a correct change, per test |
| ----------- | --------- | ------------- | -------------------------------- |
| Unit        | 40, 400   | 0.01 s        | 0.001%                           |
| Integration | 10, 80    | 1 s           | 0.05%                            |
| End-to-end  | 5, 40     | 30 s          | 0.5%                             |

**Step 1 — Name the smallest test that can see each risk.** Boundary and
discount mistakes live in the pricing rules, so unit tests see them. They need
many cases, because each mistake shows in only a few inputs. A failed payment
that leaves an order behind needs a real database. A button that sends nothing
needs a browser.

```figure
name: test-mix
alt:
  Three menus set the number of unit, integration and end-to-end tests. A list of
  ten planted bugs shows which levels catch each one, and a sentence gives the
  number caught, the run time and the rate of false failures.
guide:
  - "**Each menu** sets how many tests the suite has at that level."
  - "**Each row** is a bug planted in the checkout service."
  - "**caught:** names the levels that see the bug at the chosen counts."
  - "**escapes**, underlined with a dashed edge, means no chosen test sees it."
  - "**The sentence at the top** gives bugs caught, the time for one run, and how
    often a correct change still fails."
  - "The bugs, times and rates are invented. Real tests catch bugs less
    predictably."
  - "Start with 400 unit tests alone, then add the other levels. Compare 5 with
    40 end-to-end tests."
```

_Figure: The last few bugs cost far more time and false alarms than the first
ones._

**Step 2 — Try the extremes.** With 400 unit tests alone, one run takes 4 s and
catches 3 of 10 bugs. With 40 end-to-end tests alone, it takes 20 minutes and
catches 5. It also fails a correct change 18.2% of the time, because forty small
chances of failure add up.

**Step 3 — Combine the levels.** 400 unit and 80 integration tests catch 6 bugs
in 84 s. Adding 5 end-to-end tests catches 8 in 3 minutes 54 seconds. A correct
change then fails 6.7% of the time.

**Step 4 — Price the ninth bug.** It is a refund screen that breaks on gift
cards. Going from 5 to 40 end-to-end tests catches it, but a run takes 21
minutes 24 seconds and fails wrongly 21.7% of the time. So keep 5. If the faulty
logic can move into a function, test it there with a unit test. These totals
come from `scripts/experiments/testing-strategy.ts`, which lists all 27 mixes.

**Step 5 — Decide when each part runs.** Run unit and integration tests on every
change, which takes 84 s. Run the five end-to-end tests before a merge, and keep
them on the paths that earn money.

**What this did not solve.** The tenth bug is a shipping rule that the author
misunderstood. The test repeats the same mistake and passes. Ask whoever owns
the rule for
[concrete examples](../../ai-engineering/agentic-coding/spec-driven-development.md#what-a-useful-spec-holds)
before you write it. A wrong production setting also escapes, because no test
here runs against production.

**The result.** Many unit tests, a solid set of integration tests and five
end-to-end tests catch 8 of these 10 bugs in under four minutes.

## In an interview

**Bring it up when** you are asked how you would test a design, or how your team
keeps changes safe.

**Say it in one breath:** "I put each check in the smallest test that can see
the bug. Rules get unit tests, queries and wiring get integration tests, and a
few critical paths run end to end. I assert behavior, so refactoring stays
cheap."

**Then name the cost.** Small tests with stand-ins can pass while the real
system fails. Large tests catch that, but they are slow and flaky more often.

**Expect these follow-ups:**

- **What is a unit?** Whatever the team treats as one piece. Say whether your
  unit tests use real collaborators.
- **What coverage do you require?** Use it to find gaps, and give evidence that
  a percentage is a weak target[^coverage].
- **Do you practice TDD?** Say what you do and why. Mention that industrial case
  studies saw fewer defects[^nagappan], while studies of test order on small
  tasks saw little difference[^santos][^fucci].
- **How do you test code that has no tests?** First write
  [tests that record what it does today](../code-design/refactoring.md#code-without-tests),
  then change it in small steps.

## Self-check

<details>
<summary>A test runs one function, but that function reads from a real database server on the same machine. What are its scope and size?</summary>

Its scope is narrow and its size is medium. It checks little code, but it needs
a second process and makes blocking calls. With the server on another machine,
the test is large.

</details>

<details>
<summary>You split a class in two, the behavior is unchanged, and twelve tests fail. What is wrong?</summary>

The tests depend on the inside of the code. Rewrite them against the public
interface and check results instead of calls.

</details>

<details>
<summary>A suite has 100% line coverage. Why can a bug still pass it?</summary>

Coverage records that a line ran. A test may assert nothing about its effect, or
may never try the input that breaks it, such as a boundary value.

</details>

<details>
<summary>Two teams argue for a pyramid and a trophy. What do you ask first?</summary>

What each means by "unit" and "integration". Ask what one test of each kind
runs, how long it takes and how often it fails wrongly.

</details>

## Related

- [Test Doubles](./test-doubles.md) — the stand-ins that keep a test small, and
  when they mislead.
- [Contract Testing](./contract-testing.md) — checking two services against each
  other without running both.
- [Property-Based Testing and Fuzzing](./property-based-testing.md) — inputs you
  would not think of.
- [Flaky Tests](./flaky-tests.md) — why tests fail at random and what to do.
- [Verification Loops](../../ai-engineering/agentic-coding/verification-loops.md)
  — tests as feedback for a coding agent, and mutation testing.
- [Hexagonal Architecture](../architecture/hexagonal-architecture.md) — a layout
  that lets you test rules without infrastructure.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — catching what the tests missed on a small share of traffic.

## Sources

[^size]:
    Adam Bender. "Testing Overview." Software Engineering at Google, chapter 11,
    O'Reilly, 2020. <https://abseil.io/resources/swe-book/html/ch11.html>

[^unit-book]:
    Erik Kuefler. "Unit Testing." Software Engineering at Google, chapter 12,
    O'Reilly, 2020. <https://abseil.io/resources/swe-book/html/ch12.html>

[^large]:
    Joseph Graves. "Larger Testing." Software Engineering at Google, chapter 14,
    O'Reilly, 2020. <https://abseil.io/resources/swe-book/html/ch14.html>

[^unit]:
    Martin Fowler. "Unit Test." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/UnitTest.html>

[^integration]:
    Martin Fowler. "Integration Test." martinfowler.com, 2018.
    <https://martinfowler.com/bliki/IntegrationTest.html>

[^pyramid]:
    Martin Fowler. "Test Pyramid." martinfowler.com, 2012, revised 2017.
    <https://martinfowler.com/bliki/TestPyramid.html>

[^trophy]:
    Kent C. Dodds. "The Testing Trophy and Testing Classifications."
    kentcdodds.com, 2021.
    <https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications>

[^honey]:
    André Schaffer and Rickard Dybeck. "Testing of Microservices." Spotify
    Engineering, 2018.
    <https://engineering.atspotify.com/2018/01/testing-of-microservices>

[^tdd]:
    Martin Fowler. "Test Driven Development." martinfowler.com, 2023.
    <https://martinfowler.com/bliki/TestDrivenDevelopment.html>

[^rafique]:
    Yahya Rafique and Vojislav B. Mišić. "The Effects of Test-Driven Development
    on External Quality and Productivity: A Meta-Analysis." IEEE Transactions on
    Software Engineering 39(6), 2013 (abstract).
    <https://doi.org/10.1109/TSE.2012.28>

[^santos]:
    Adrian Santos, Sira Vegas, Oscar Dieste and others. "A Family of Experiments
    on Test-Driven Development." Empirical Software Engineering 26, 2021
    (preprint). <https://arxiv.org/abs/2011.11942>

[^nagappan]:
    Nachiappan Nagappan, E. Michael Maximilien, Thirumalesh Bhat and Laurie
    Williams. "Realizing Quality Improvement Through Test Driven Development:
    Results and Experiences of Four Industrial Teams." Empirical Software
    Engineering, 2008.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2009/10/Realizing-Quality-Improvement-Through-Test-Driven-Development-Results-and-Experiences-of-Four-Industrial-Teams-nagappan_tdd.pdf>

[^fucci]:
    Davide Fucci, Hakan Erdogmus, Burak Turhan, Markku Oivo and Natalia Juristo.
    "A Dissection of the Test-Driven Development Process: Does It Really Matter
    to Test-First or to Test-Last?" IEEE Transactions on Software
    Engineering, 2017. <https://arxiv.org/abs/1611.05994>

[^coverage]:
    Laura Inozemtseva and Reid Holmes. "Coverage Is Not Strongly Correlated with
    Test Suite Effectiveness." ICSE, 2014.
    <https://www.cs.ubc.ca/~rtholmes/papers/icse_2014_inozemtseva.pdf>

[^revisit]:
    Yiqun T. Chen, Rahul Gopinath, Anita Tadakamalla, Michael D. Ernst, Reid
    Holmes, Gordon Fraser, Paul Ammann and René Just. "Revisiting the
    Relationship Between Fault Detection, Test Adequacy Criteria, and Test Set
    Size." ASE, 2020.
    <https://rahul.gopinath.org/resources/ase2020/chen2020revisiting.pdf>

[^google-cov]:
    Carlos Arguelles, Marko Ivanković and Adam Bender. "Code Coverage Best
    Practices." Google Testing Blog, 2020.
    <https://testing.googleblog.com/2020/08/code-coverage-best-practices.html>
