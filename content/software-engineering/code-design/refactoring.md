---
title: Refactoring
summary:
  Changing the structure of code without changing its behavior, in small checked
  steps, so that the next change is cheaper to make.
type: concept
status: reviewed
tags: [code-design, refactoring, testing]
last-verified: 2026-12-30
aliases: [code refactoring]
terms:
  Code smell: "#same-behavior-new-shape"
  Characterization test: "#code-without-tests"
  Seam (legacy code): "#code-without-tests"
requires:
  - ./coupling-and-cohesion.md
---

# Refactoring

## TL;DR

- Refactoring changes the structure of code and keeps its observable behavior.
  The goal is code that is easier to understand and cheaper to change.
- Keep it apart from behavior changes. A reviewer, and a failing test, can then
  tell which kind of change to suspect.
- Work in small steps and run the tests after each one. Passing tests only speak
  for the inputs they try, and tools that automate steps have bugs too.
- With no tests, first write _characterization tests_ that record what the code
  does today. A _seam_ lets you get the code under test.
- Prefer improving in place over a rewrite. A rewrite can pay off, above all
  when a strong test suite can judge the new code against the old.

## Why it matters

A checkout function starts at ten lines. Then it gets member discounts, free
shipping and two special cases. Each was a reasonable change, and now nobody can
say where the next rule belongs. So the next feature takes longer, and it is
more likely to break an old one.

The cause is usually structure. One decision is spread over many places, or one
function holds many decisions, which is the subject of
[coupling and cohesion](./coupling-and-cohesion.md#what-a-change-touches).
Refactoring is how you repair that structure while the software keeps working.

People often use the word loosely. In a survey at Microsoft, 46% of developers
did not mention preserved behavior when they defined it[^kim]. Fowler's
definition is narrower: a change to the internal structure of software "to make
it easier to understand and cheaper to modify without changing its observable
behavior"[^def]. As a verb, it means applying a series of such changes[^def].
The narrow meaning is useful because it makes a promise you can check.

## How it works

### Same behavior, new shape

_Observable behavior_ is what a user or a caller can tell from outside: results,
stored data, messages sent and errors raised. Renaming a variable, splitting a
function, or moving a method to the class that owns its data changes none of
those. Each of these named moves is called _a refactoring_.

The edge of the definition depends on your callers. A faster function is not a
change of behavior for most of them. A log line that an alert matches on is one,
even though it looks internal. So decide what your callers rely on before you
call a change safe.

To choose where to work, people look for a _code smell_. It is a sign on the
surface that often points to a deeper problem, and Kent Beck coined the
term[^smell]. A very long method is one example, and so is a class that holds
data but no behavior[^smell]. A smell is a reason to look, and some long methods
are fine[^smell].

Keep refactoring and new behavior apart. Beck's metaphor, as Fowler tells it, is
that you wear one of two hats[^prep]:

- **Refactoring hat.** Every change preserves behavior, and the tests stay
  green.
- **Feature hat.** You change behavior, so you add tests and may break old
  ones[^prep].

The reason is diagnosis. When a test fails under the first hat, your last edit
is wrong. A mixed edit is harder to read. Lena extracts the shipping rule and,
in the same edit, raises the free-shipping limit from 5,000 to 6,000 cents. The
test for a guest order of 5,500 cents now fails, because shipping was added. It
may be the new limit at work, or a slip in the extraction, and the test cannot
tell her which.

[Review](../working-in-a-team/code-review.md#the-size-of-a-change) has the same
problem. Google's guide for engineers says it is usually best to put
refactorings in a separate change from features and fixes[^small]. It allows
small cleanups, such as fixing a local variable name, inside a feature
change[^small].

### Small steps

A large restructuring is a chain of small ones. After each link, the code
compiles, the tests pass and you could stop.

```mermaid
flowchart TD
    accTitle: The refactoring loop
    accDescr: Start with passing tests, make one small structural change, and run the tests. If they pass, commit and repeat. If they fail, undo the step and take a smaller one.
    G[Tests pass] --> E[One small change]
    E --> T{Tests pass?}
    T -->|yes| C[Commit]
    C --> E
    T -->|no| U[Undo the step]
    U --> E
```

_Figure: A failed step costs little because there is little to undo._

Undo instead of debugging, because the step was small and a second attempt costs
less than a search. The loop has one weak point, which is that "tests pass"
means only that no test noticed. Try it below.

```figure
name: refactor-steps
alt:
  A function that computes an order total goes through four refactoring steps,
  with test results after each. The third step changes behavior, and only an
  added boundary test fails.
guide:
  - "**The code** shows the function after the step named above it. A `+` marks a
    line whose text was not in the code one step earlier."
  - "**Each test row** gives a customer, an order value in cents and the expected
    total. It reads PASS or FAIL after the step."
  - "**Add boundary test** adds a member order just above the free-shipping
    limit, where the discount decides the outcome."
  - "Take all four steps without that test and watch every run pass. Then tick
    the box and step back and forth to find the step that broke."
```

_Figure: A step can change behavior while every existing test passes._

The slip is in the third step. The extracted `shipping` receives the subtotal,
where the old code used the amount after the discount. The three original
orders, of 2,000 and 8,000 cents, are on the same side of the limit either way.
The added member order is 5,400 cents before the discount and 4,860 after it, so
only that one shows the lost 500 cents of shipping.

#### When a tool takes the step

An editor or IDE can rename, extract and move code for you, using its parsed
model of the program. That beats search and replace, because the model knows
which `total` is which.

The tool is still a program with bugs. A study of 518 bug reports against the
refactoring features of Eclipse, IntelliJ IDEA and NetBeans counted 242 that
produced code that did not compile[^engines]. Another 66 changed behavior with
no compile error, which is the dangerous kind[^engines].

A tool also cannot follow what the program model does not show. Be careful, and
run the tests, when a name is:

- looked up from a string, for example by reflection or a configuration file
- stored in data, such as a class name in a serialized job
- called by code you do not have, such as a published library or a public API

In a survey at Microsoft, engineers said they did 86% of their refactoring by
hand, on average[^kim]. That is self-reported, and the paper dates from 2012. So
the habit of testing each step matters whoever takes it.

### Code without tests

You need tests to refactor, and you often need to refactor to add tests. Michael
Feathers wrote a book on this trap, _Working Effectively with Legacy Code_.

His way in is the _characterization test_. In his sense, such tests
"characterize the actual behavior of a piece of code"[^char]. They record what
the code does now, whether or not that is what it should do. You write one like
this[^char]:

1. Call the code from a test.
2. Assert a value you know is wrong.
3. Read the real value from the failure.
4. Put the real value in the assertion, and repeat with other inputs.

For the member order of 5,400 cents in the figure above, assert 0. The test
fails and reports 5,360, so 5,360 goes into the assertion. You did not have to
know the shipping rule to write it.

Aim the inputs at the area you will change[^char], and try values on both sides
of each limit. If a result looks like a bug, record it anyway and raise it
separately. Somebody may depend on it, and fixing it is a change of behavior.

Sometimes the code cannot be called from a test at all, because it reads a
clock, charges a card or opens a database. You then need a _seam_, which
Feathers defines as "a place where you can alter behavior in your program
without editing in that place"[^seam].

```ts
type Card = { expiresAt: number };

// Before: the result depends on the day the test runs.
function isExpired(card: Card) {
  return card.expiresAt < Date.now();
}

// After: the parameter is a seam. Existing calls stay as they are.
function isExpiredAt(card: Card, now: () => number = Date.now) {
  return card.expiresAt < now();
}
```

A test passes a fixed clock, which is a
[stub](../testing/test-doubles.md#five-kinds). The second version has a new name
only so that both fit in one block. The edit that creates a seam is made before
any test protects it, so keep it as small and mechanical as you can.

Characterization tests are often coarse, for example a whole response compared
with a saved copy. They serve as a safety net during the work. Afterwards,
replace the ones that pin accidental details with
[tests of what the code promises](../testing/testing-strategy.md#what-a-test-tells-you).

### Preparatory refactoring

The easiest time to justify a refactoring is just before a feature that needs
it. Beck put it as "make the change easy, then make the easy change"[^prep].

Suppose you must add a third way to compute shipping, and the two existing ways
are `if` statements inside `total`. You first move shipping behind one function,
with no new behavior, and merge that. The feature is then a small addition that
a reviewer can read in one sitting.

This also sets the scope. You refactor what the feature touches, so the work
pays back at once. Code that is ugly but never changes can stay ugly, and
[technical debt](./technical-debt.md#finding-where-it-hurts) shows how to find
the places that are both.

### Large changes in small merges

Some changes touch thousands of files, such as replacing a logging library. One
giant commit collides with other people's work, and its failures are hard to
trace.

A _codemod_ is a program that edits code. It parses each file, finds a pattern
in the syntax tree and rewrites it. Google's book on its own practice describes
tools such as ClangMR, JavacFlume and Refaster for this[^lsc]. The same source
reports that statically typed languages are much easier to change this way. A
compiler can reject bad edits before any test runs[^lsc].

Google calls a change too big for one commit a _large-scale change_. A tool
splits it into _shards_ by project and owner. Each shard is tested, reviewed and
submitted on its own[^lsc].

Three details matter at any size:

- **Both forms must work during the change.** One shard may merge on Monday
  while another waits a week for its owner. A forwarding function or a type
  alias lets old callers run while new ones move[^lsc].
- **Flaky tests hurt more.** A [flaky test](../testing/flaky-tests.md) passes
  and fails on the same code. It slows the whole change, even when no shard did
  anything wrong[^lsc].
- **Stop the old form from returning.** Google flags new uses of a deprecated
  symbol during code review[^lsc].

Language models now write edits that are hard to express as a rule. In a Google
study of 39 migrations over twelve months, a model generated 74% of the
submitted code changes[^llm]. The three developers estimated that the total time
halved, but the authors did not measure it[^llm]. The model also made irrelevant
edits at times, so tests and human review stayed in the path[^llm].

When the old and new forms must coexist in a running system, other entries own
the techniques:

- Swap a component inside one codebase with
  [branch by abstraction](../architecture/strangler-fig.md#branch-by-abstraction).
- Change a schema or a message format with
  [expand and contract](../../system-design/core-concepts/data-modeling.md#schema-evolution),
  also called parallel change.
- Replace a whole system behind a router with a
  [strangler fig migration](../architecture/strangler-fig.md).

### Rewrite or refactor

A rewrite is tempting because new code has no history. The history is also where
the fixed bugs and the unwritten rules are. A rewrite that switches over at the
end puts all that risk in one moment, and
[the strangler fig entry](../architecture/strangler-fig.md#why-it-matters)
covers why that often fails.

Age alone is a weak reason. Google's Android team reported that memory safety
vulnerabilities, a class of security bug, are concentrated in new
code[^android]. In their data, the share of such bugs among Android
vulnerabilities fell from 76% to 24% between 2019 and 2024. New development
moved to safer languages while old code mostly stayed. The team concludes that
rewriting code pays back less as the code gets older[^android]. The finding
covers one kind of bug, so do not stretch it to all defects.

Two accounts from 2026 describe large rewrites into the Rust language. Both
aimed to keep behavior, and both used AI agents to write code. In each, the
author did the work and also counted the results, with no independent check.
Each company also has an interest in the story:

- GitHub sells Copilot, the AI product that its account credits with the
  port[^gh].
- Bun belongs to Anthropic, whose model did much of its port[^bun].

| Project                   | Approach                                         | What judged the new code  | Known regressions, and when counted                             |
| ------------------------- | ------------------------------------------------ | ------------------------- | --------------------------------------------------------------- |
| GitHub Copilot's runtime  | One component at a time, on the main branch[^gh] | Existing end-to-end tests | Dozens, all fixed, 14 September 2026[^gh]                       |
| Bun, a JavaScript runtime | All at once, keeping the same architecture[^bun] | The existing test suite   | 19, all fixed, 8 July 2026, before version 1.4.0 came out[^bun] |

A regression count holds only what somebody has noticed so far, and the two
projects differ, so do not compare the numbers. Bun's author writes that
rewrites have historically been a terrible idea. He estimates that by hand this
one would have taken three engineers about a year, so they would never have done
it[^bun].

The two chose differently on whether to go incrementally. Both relied on a way
to check the new code against the old behavior. GitHub warns that the agent that
changes the code must not weaken that check without oversight[^gh]. Its check
still had gaps: it traces many regressions to missing end-to-end tests, and the
compiler accepted every known one[^gh].

So ask these before a rewrite:

- What exactly is wrong, and can a series of refactorings fix it?
- What will tell you the new code behaves like the old?
- Can parts ship one at a time?
- Who keeps changing the old code meanwhile?

A rewrite is easier to defend when the structure cannot reach the goal, for
example when the platform is no longer supported. It is hardest to defend when
nobody can say what the old system does.

## Trade-offs

Refactoring spends time now on a saving that arrives only if the code changes
again. It also costs review time, causes
[merge conflicts](../delivery/trunk-based-development.md#why-long-branches-hurt)
for people working nearby, and can break things.

| Approach                 | When it fits                             | What it costs                         |
| ------------------------ | ---------------------------------------- | ------------------------------------- |
| Small cleanups as you go | Code you are already reading             | Some noise in feature changes         |
| Preparatory              | A feature is hard to add                 | A slower first merge                  |
| Planned, team-wide       | A structural problem many features hit   | Visible delay, and a case to argue    |
| Leave it                 | Stable code, or code about to be deleted | The next change there stays expensive |

### Refactoring and defects

The evidence points both ways, and all of it here is observational.

| Study                  | What was measured                                                                                                                    | Result                                                                                                                                                | Limits                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Microsoft, 2012[^kim]  | A survey of 328 engineers. Windows defects in the six months after release, Vista against Windows 7                                  | 77% saw a risk of subtle bugs. The most refactored quarter of binaries (programs and libraries) cut defects 12.2% more than the changed binaries did. | One company and one dedicated team. A correlation: developer skill and the kind of new features could explain part.     |
| Replication, 2020[^dp] | Commits in 103 Java projects: 3 from the study it repeats, and 100 more from Apache. A script linked each bug fix to earlier changes | Commits with refactorings had higher odds of leading to a fix, also after allowing for commit size.                                                   | Java only. A manual check of such links found no evidence that the refactoring played a part in 62% of sampled commits. |

In the second study, the effect was much smaller when the fix had to touch the
refactored lines. Across the 100 Apache projects, the median odds ratio fell
from 2.13 to about 1.1, where 1 means no difference[^dp]. The type of
refactoring also mattered. Some that reshape inheritance ranked among the
riskier ones, while commits with renames led to fixes less often than other
commits[^dp]. A fair reading is that refactoring pays off in some settings and
is not free of risk. Neither study shows that "refactoring reduces bugs" as a
general law.

## Failure modes

- **The hidden behavior change.** A step alters a result that no test checks, as
  in the figure above. It shows up in production, far from its cause.
- **The endless branch.** A restructuring lives apart for weeks, collects
  conflicts and is merged in one piece or dropped. Merge each step instead.
- **Tests that block the work.** Tests tied to private methods or to every call
  on a mock fail after each harmless move. People then edit the tests along with
  the code, and the check is gone.
- **Half a migration.** Two ways of doing one thing remain, and each new author
  has to guess which to copy.

## Worked example

**The situation.** An online shop must add coupons. The `total` function from
the figure computes the price, and its three tests are all you have. Shipping
costs 500 cents unless the order reaches 5,000 cents after the member discount
of 10%. These are givens of the exercise.

**Step 1 — Name the hats.** Coupons change behavior. Restructuring `total` does
not. They go in separate merges, restructuring first.

**Step 2 — Characterize the limits.** The three tests use 2,000 and 8,000 cents,
far from the limit. The rule reads "after discount", so you add a member order
of 5,400 cents. The code answers 5,360, and you record that.

**Step 3 — Extract in small steps.** You extract `subtotal`, then `discount`,
and run all four tests after each. Both pass.

**Step 4 — Catch the slip.** You extract `shipping` and pass it the subtotal by
mistake. The new test fails with 4,860 instead of 5,360, so you undo that one
step and redo it:

```ts
function total(order: Order) {
  const sum = subtotal(order);
  const due = sum - discount(order, sum);
  return due + shipping(due);
}
```

**Step 5 — Measure what the old tests missed.** A script compares the correct
and the slipped version on every subtotal from 1 to 20,000 cents, for guests and
members[^exp]. They differ on 556 of 40,000 inputs, all of them members with
5,000 to 5,555 cents. That is 1.4% of the inputs, and a test catches the slip
only if it falls in that narrow band.

**Step 6 — Add the feature.** With `discount` as one function, the coupon rule
goes there. You wear the feature hat now, so you decide whether a coupon counts
before free shipping, write that test and change the code.

**What this did not solve.** The script compares two versions on inputs you
chose. It says nothing about rounding in other currencies or orders with
negative quantities. It also cannot say whether "after discount" was ever the
intended rule.

**The result.** One test at the limit turned a silent price change into a
failure within one step of its cause.

## In an interview

**Bring it up when** the question is about legacy code, a feature in a messy
module, or whether to rewrite a system.

**Say it in one breath:** "I'd pin the current behavior with tests around the
part I need to change. Then I'd restructure in small steps, merged separately
from the feature."

**Then name the limits.** Tests only cover what they try, automated tools can be
wrong, and the work has to pay for itself through later changes.

**Expect these follow-ups:**

- There are no tests and you cannot run the code locally. Where do you start?
- How do you rename something that other teams call? Keep both names, move the
  callers, then delete the old one.
- When would you rewrite? Say what would judge the new system.

## Self-check

<details>
<summary>All tests pass after your refactoring. What can you still not claim?</summary>

That behavior is unchanged. You can only claim that it is unchanged for the
inputs and effects the tests check. Look at limits, error paths and side effects
that no test observes.

</details>

<details>
<summary>Why record a result that looks wrong in a characterization test?</summary>

The test's job is to show whether your restructuring changed anything. Fixing
the bug at the same time mixes two changes, and a caller may depend on the old
result. Raise it and fix it separately.

</details>

<details>
<summary>An IDE renames a method across the project. When can this still break production?</summary>

When something refers to the name in a way the tool's model does not show.
Examples are reflection, a configuration string, stored data or a caller outside
the project. Tools also have bugs of their own.

</details>

<details>
<summary>What would you want in place before approving a rewrite?</summary>

A check that compares the new behavior with the old and that the rewriter cannot
quietly weaken. Also a plan to ship in parts, or a reason why one switch is
safer.

</details>

## Related

- [Coupling and Cohesion](./coupling-and-cohesion.md) — what a better structure
  means, so that a refactoring has a target.
- [Technical Debt](./technical-debt.md) — how to decide which code is worth the
  work.
- [What to Test, and Where](../testing/testing-strategy.md) — the tests that let
  you change code with confidence.
- [Strangler Fig Migration](../architecture/strangler-fig.md) — the same
  step-by-step idea for a whole system.
- [One Repository or Many](../delivery/monorepo.md) — where one change can reach
  every caller, and where it cannot.

## Sources

[^def]:
    Martin Fowler. "Definition Of Refactoring." 2004.
    <https://martinfowler.com/bliki/DefinitionOfRefactoring.html>

[^smell]:
    Martin Fowler. "Code Smell." 2006.
    <https://martinfowler.com/bliki/CodeSmell.html>

[^prep]:
    Martin Fowler. "An example of preparatory refactoring." 2015.
    <https://martinfowler.com/articles/preparatory-refactoring-example.html>

[^small]:
    Google. "Small CLs." Engineering Practices Documentation. Accessed
    December 2026.
    <https://google.github.io/eng-practices/review/developer/small-cls.html>

[^engines]:
    Wang, Xu, Zhang, Tsantalis, Tan. "Towards Understanding Refactoring Engine
    Bugs." ACM Transactions on Software Engineering and Methodology, 2025.
    <https://www.shinhwei.com/tosem25.pdf>

[^kim]:
    Kim, Zimmermann, Nagappan. "A Field Study of Refactoring Challenges and
    Benefits." FSE 2012.
    <https://web.cs.ucla.edu/~miryung/Publications/fse2012-fieldrefactoring.pdf>

[^char]:
    Alberto Savoia. "Working Effectively With Characterization Tests." Artima,
    2007, describing Michael Feathers' method.
    <https://www.artima.com/weblogs/viewpost.jsp?thread=198296>

[^seam]:
    Michael Feathers. "Testing Effectively With Legacy Code." InformIT, 2005, a
    chapter of _Working Effectively with Legacy Code_.
    <https://www.informit.com/articles/article.aspx?p=359417&seqNum=2>

[^lsc]:
    Hyrum Wright. "Large-Scale Changes." Chapter 22 of _Software Engineering at
    Google_, O'Reilly, 2020.
    <https://abseil.io/resources/swe-book/html/ch22.html>

[^llm]:
    Ziftci, Nikolov, Sjövall, Kim, Codecasa, Kim. "Migrating Code At Scale With
    LLMs At Google." FSE 2025. <https://arxiv.org/pdf/2504.09691>

[^android]:
    Jeff Vander Stoep and Alex Rebert, Google. "Eliminating Memory Safety
    Vulnerabilities at the Source." Google Online Security Blog, 2024.
    <https://security.googleblog.com/2024/09/eliminating-memory-safety-vulnerabilities-Android.html>

[^gh]:
    Stephen Toub, GitHub. "Migrating the GitHub Copilot runtime to Rust, using
    Copilot." The GitHub Blog, September 2026.
    <https://blog.github.com/ai-and-ml/generative-ai/migrating-the-github-copilot-runtime-to-rust-using-copilot/>

[^bun]:
    Jarred Sumner. "Rewriting Bun in Rust." Bun Blog, July 2026.
    <https://bun.com/blog/bun-in-rust>

[^dp]:
    Di Penta, Bavota, Zampetti. "On the Relationship between Refactoring Actions
    and Bugs: A Differentiated Replication." ESEC/FSE 2020.
    <https://arxiv.org/pdf/2009.11685>

[^exp]:
    Grimoire. `scripts/experiments/refactoring.ts`, a deterministic comparison
    of the two versions.
