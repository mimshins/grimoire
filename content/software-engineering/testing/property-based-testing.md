---
title: Property-Based Testing and Fuzzing
summary:
  State what must hold for every input, let a machine search for one that breaks
  it, and get the failure back as a small case you can replay.
type: concept
status: reviewed
tags: [testing, fuzzing]
last-verified: 2026-12-30
aliases: [property-based testing, generative testing]
terms:
  Property (testing): "#from-examples-to-properties"
  Round-trip property: "#finding-a-property"
  Test oracle: "#finding-a-property"
  Metamorphic testing: "#finding-a-property"
  Shrinking: "#generators-and-shrinking"
  Fuzzing: "#fuzzing"
  Coverage-guided fuzzing: "#fuzzing"
  Model-based testing: "#stateful-and-model-based-tests"
  Deterministic simulation testing: "#deterministic-simulation"
requires:
  - ./testing-strategy.md
---

# Property-Based Testing and Fuzzing

## TL;DR

- A **property** is a statement that must hold for _every_ valid input. A tool
  generates many inputs to break it.
- Good properties undo an operation, check a rule, compare with a simpler
  version, or relate two calls to each other.
- When an input fails, the tool **shrinks** it to a small one that still fails,
  and records enough to replay it.
- A _coverage-guided_ **fuzzer** keeps the inputs that reach new code and
  mutates them.
- A passing run proves nothing about inputs the generator never produced.

## Why it matters

You write a test for `encode` and `decode` with the tags `["red", "blue"]`, and
it passes. The tags are joined with commas, and a comma inside a tag is stored
as `\,`. You thought of that case, so you test it, and it passes too. In
production somebody saves the tags `C:\` and `work`. The stored line is
`C:\,work`, and it comes back as the single tag `C:,work`.

A test with chosen inputs checks the cases its author imagined. The same person
often writes the code and the test, so one blind spot covers both.

A property-based test turns the job around. You say what must be true, such as
"decoding an encoded list gives the same list". The tool then picks the inputs.
QuickCheck pioneered this approach for Haskell: you write a property as an
ordinary function, and the tool tests it on random input[^qc]. Libraries now
exist for many languages[^hughes]. This page uses [fast-check](#worked-example)
for TypeScript and names Hypothesis for Python.

## How it works

### From examples to properties

An _example-based test_ says "for this input, expect this output". A _property_
says "for every input of this kind, this statement holds". The test tool checks
the statement on many generated inputs, and each one that breaks it is a
_counterexample_.

```mermaid
flowchart TD
    accTitle: The property-based testing loop
    accDescr: A generator makes an input, the property runs on it, a pass leads to the next input, and a failure is shrunk and reported with what is needed to replay it.
    G["generator makes<br/>an input"] --> P{"property<br/>holds?"}
    P -->|yes| N{"budget<br/>left?"}
    N -->|yes| G
    N -->|no| OK["pass: nothing<br/>found"]
    P -->|no| S["shrink the<br/>input"]
    S --> R["report small input<br/>and replay data"]
```

_Figure: A pass only means the budget ran out before a counterexample appeared._

The budget is small by default, so that the test stays as quick as a unit test.
Hypothesis stops after 100 passing inputs unless you raise the limit, and its
documentation calls tens of thousands reasonable for a one-off hunt[^hypapi].

### Finding a property

The hard part is the expected result. For a random input you cannot write it
down in advance, and computing it in the test repeats the code under test. Then
the same mistake appears in both[^hughes].

The thing that decides whether an output is right is called the _test oracle_. A
property is a partial oracle: it cannot always say what the answer is, but it
can say that some answers are wrong. Four shapes cover much of the work.

| Shape              | The property says                           | Example                                             |
| ------------------ | ------------------------------------------- | --------------------------------------------------- |
| Round trip         | Doing and then undoing gives the input back | `decode(encode(x))` equals `x`                      |
| Invariant          | Every result obeys a rule                   | A sorted list is in order and has the same items    |
| Compare with model | A simpler version agrees                    | A tree-based map answers like a plain list of pairs |
| Metamorphic        | Two related calls give related results      | Adding a filter never returns more search results   |

- A **round-trip property** fits serializers, parsers, compression, and anything
  with an inverse.
- An **invariant** is cheap to state, and weak alone. A function that returns an
  empty list every time keeps the output sorted, so you must also check that the
  items survive.
- A **comparison with a model** uses a simpler implementation, such as a linear
  search beside an index. During a rewrite, the old code can be the model.
- A **metamorphic property** helps when no expected value exists at all. A
  library search for "whales" returns 40 books, and nobody can say that 40 is
  right. If the same search limited to English returns 43, something is wrong.
  Chen and others introduced _metamorphic testing_ for programs without a
  practical oracle[^hughes].

John Hughes, one of QuickCheck's authors, compared such shapes on a search tree
with eight planted bugs[^hughes]. Invariant checks missed five of them. Three
other groups each found all eight: model comparisons, metamorphic properties,
and checks on the result of one operation. Among the properties that caught a
bug, a model comparison needed 5.8 random tests on average to fail, against 56
for a metamorphic property. That speed figure leaves out one bug that broke the
input generator.

This is one data structure and one author's bugs, so take the order as a hint.
If time is short, he suggests model properties, beside checks that the generated
data is valid. Use metamorphic properties when the model would be as complex as
the code[^hughes].

### Generators and shrinking

A _generator_ is the code that makes random inputs. Libraries supply generators
for numbers, strings, and lists, and you combine them into your own types.

The generator decides which bugs you can find. If a property only holds for
sorted lists, filtering random lists throws most of them away, and the few that
survive are short. So generate valid values directly: make a list, then sort it.
Libraries let you build generators this way. QuickCheck can also report the
spread of what it generated, and you should look at that before you trust a
pass[^qc].

A first counterexample is usually large and noisy. **Shrinking** is the search
for a smaller input that still fails. The tool tries a simpler candidate, such
as one list item fewer or a number closer to zero. If the candidate still fails,
it becomes the new input. This repeats until no candidate fails. The result is
minimal for the moves the tool knows, and an even smaller failing input can
still exist[^maciver]. A shrinker that only asks "does it still fail?" can also
slide from the first bug to a different one.

Follow the search on the encoder from the opening. The generator finds a list of
three tags that fails: `d,a`, `gb\`, and `ch`. Without `d,a` the other two still
merge, so the tool drops it. Without `gb\` or without `ch` the list passes, so
both stay. Single characters go next, until only `\` and an empty tag remain.
Without either of those the list passes, so the search ends.

Libraries build the candidates in different ways, and two ends of the range are:

- **Shrink the value.** The library edits the generated list or tree. Such an
  edit can break a rule the generator promised. In the sorted list `[3, 5, 9]`,
  moving 5 to 0 gives `[3, 0, 9]`. A failure on that list says nothing about the
  code, which was promised sorted input. Hughes shows a search tree whose shrunk
  form was no longer a valid tree[^hughes].
- **Shrink the choices.** Hypothesis records the random decisions the generator
  made, shrinks that sequence, and runs the generator again. Every candidate
  then comes out of the generator, so it is valid. Custom generators also shrink
  without extra code[^maciver].

In between, a library can attach a shrinker to each generator, so that the
limits of the generator travel with its values. This is called _integrated
shrinking_. How well it works depends on how you combine generators[^maciver].

Randomness would be useless if a failure vanished on the next run. Tools keep
two kinds of record:

- A **seed** is the starting number of the random generator. fast-check prints
  the seed and a _path_ to the shrunk case, and you pass both back to run that
  case again[^fcreport].
- A **failure database** stores the failing input itself. Hypothesis saves it in
  a local directory and tries it first on the next run[^hypreplay].

A replay holds only while nothing else changes. A seed gives the same inputs
only if the test does not depend on time, hash order, or outside state[^hypapi].
Many teams run tests on a build server for each change (_CI_). There Hypothesis
by default derives its randomness from the test itself, turns the database off,
and prints a code to replay a failure. That code works only on the same
Hypothesis version[^hypapi]. So copy each real counterexample into an ordinary
[regression test](./testing-strategy.md#what-a-test-tells-you).

### Fuzzing

**Fuzzing** means running a program on many generated inputs and watching for
trouble[^klees]. Its usual property is built in and very general: the program
must not crash or hang. It suits code that reads bytes from strangers, such as
parsers, image decoders, and protocol handlers, because there a crash can be a
security hole.

Some errors, such as reading past the end of an array, do not always
crash[^klees]. So fuzzers can run with _sanitizers_, added checks that report
such errors[^klees][^ossfuzz].

Purely random bytes rarely get past the first format check. **Coverage-guided
fuzzing** fixes this with feedback. The program is usually compiled so that it
records which branches it takes, and the fuzzer learns from that record[^aflpp].

```mermaid
flowchart TD
    accTitle: The coverage-guided fuzzing loop
    accDescr: The fuzzer picks an input from its saved set, mutates it, runs the program, saves a crash, and keeps the input if it reached new code.
    C["saved inputs<br/>(corpus)"] --> M["pick one and<br/>mutate it"]
    M --> X["run the program<br/>and record branches"]
    X -->|crash| B["save the<br/>crashing input"]
    X -->|new branch| K["add to<br/>corpus"]
    X -->|nothing new| M
    K --> C
```

_Figure: Keeping each input that reaches new code lets the fuzzer get deeper one
step at a time._

The set of saved inputs is the _corpus_, and one turn of the loop goes like
this[^aflpp]:

1. Take an input from the corpus.
2. _Mutate_ it, which means change it a little, for example one byte.
3. Run the program and record the branches it takes.
4. If it crashes, save the input for a person to study.
5. If it reaches something new in the record, add it to the corpus.

Suppose a parser rejects any file that does not start with a four-byte tag, and
checks the tag one byte at a time. Random bytes match all four about once in 4.3
billion tries ($256^4$). Now take a toy fuzzer that sets one of the four bytes
to a random value, and always starts from its best saved input. The next byte
comes out right once in 1,024 tries ($4 \times 256$). That input takes a new
branch, so the fuzzer saves it, and all four bytes take about 4,000 tries.

The feedback helps only if progress shows in the record. A single comparison of
all four bytes has one branch, so nothing is new until the whole tag is right.
AFL++ offers a compile option that splits such comparisons into one-byte
steps[^laf].

OSS-Fuzz is Google's service that fuzzes open-source projects all the time, with
AFL++, libFuzzer, and Honggfuzz. As of May 2025, it reported helping to find and
fix over 13,000 vulnerabilities and 50,000 bugs across 1,000 projects[^ossfuzz].

Fuzzing and property-based testing are close relatives. Give a fuzzer your own
assertion, and it checks a property. Hypothesis also lets an external
coverage-guided fuzzer drive an existing property test[^hypapi]. The usual
difference is practical. A property test runs for seconds beside your unit
tests. A fuzz campaign runs for hours as a separate job[^goldstein][^klees].

### Stateful and model-based tests

A queue, a cache, or a file store has bugs that no single call shows. They need
a _sequence_, such as put, delete, then list. A store can save the file `a` and
delete its content, and still show `a` in the list. So the tool generates the
sequence as well as the values.

In **model-based testing**, you write a small model of the system, often an
in-memory map or list. The tool runs each generated command on the real system
and on the model, and compares what they say[^fcmodel]. After that put and
delete, the model lists nothing and the store lists `a`, so the test fails. A
failing run shrinks to the few commands that matter. fast-check calls these
_commands_, and replaying them takes a `replayPath` besides the seed and
path[^fcmodel]. Hypothesis calls them rules of a state machine, and by default
runs at most 50 of them per test case[^hypapi].

The model must stay much simpler than the system, or the test compares the code
with itself[^fcmodel]. For ShardStore, a storage node in Amazon S3, engineers
used models such as a hash table in place of the on-disk index[^shard]. Random
operation sequences included reboots and disk errors. The paper lists 16 issues
stopped before production. Property tests caught the ten that concerned results
and crash recovery, and concurrency checkers caught the rest[^shard].

### Deterministic simulation

A distributed system fails through timing: a message is late while a disk stalls
and a server restarts. Such a run is hard to repeat. _Deterministic simulation
testing_ puts the whole cluster in one process, with a fake network, disk, and
clock. A seeded random generator decides every delay and fault, so the same seed
produces the same run. FoundationDB's team built the database this way from the
start, and reports that it can reproduce every bug the simulation finds[^fdb].
The price is that all timing and input or output must go through replaceable
parts. The team says that simulation cannot reliably find performance problems.
It also cannot test third-party libraries, or code outside its concurrency
framework[^fdb].

## Trade-offs

| Approach               | You write                       | Finds                                         | Main cost                               |
| ---------------------- | ------------------------------- | --------------------------------------------- | --------------------------------------- |
| Example-based test     | Inputs and expected outputs     | Errors in cases you thought of                | Blind spots stay blind                  |
| Property-based test    | Properties and generators       | Errors across a whole input type              | Thinking of properties, and generators  |
| Coverage-guided fuzzer | A function that accepts bytes   | Crashes and hangs deep in parsing code        | Machine hours and sorting the crashes   |
| Deterministic sim      | Replaceable network, disk, time | Rare timing and fault bugs in a whole cluster | A design choice made early in a project |

**Is it worth it?** A 2025 study looked at Python projects that use
Hypothesis[^ravi]. In 40 of them it planted small changes, called _mutants_, 100
per project, and counted which tests noticed. An average property test caught
about 50 times as many mutants as an average unit test[^ravi]. Read that with
care. The projects had 350 property tests and 21,222 unit tests. Together the
unit tests caught more: 1,365 of the 1,610 caught mutants, or 85%. The property
tests caught 467, or 29%, and some mutants were caught by both. The paper prints
34.2% there, which is 467 divided by 1,365. The study also only observed
existing projects, so it cannot show that the technique caused the difference. A
mutant is also not a real bug.

**What people report.** Researchers held 30 interviews with experienced users at
Jane Street, a finance company that uses property tests heavily[^goldstein].
These users reached for them mostly where a property was obvious, such as a
comparison with a simpler version or a round trip. Writing generators was a
source of friction for many, and time budgets for a test were as short as 50
milliseconds. These are the views of one company, gathered by researchers who
work on the technique.

So start where a property is obvious, such as a round trip or an old version to
compare with. Add a fuzzer when the code parses bytes from strangers. Keep
example-based tests where only a person can state the expected result.

## Failure modes

- **A generator that never reaches the bug.** The test passes for months.
  Inspect the generated values, and measure
  [code coverage](./testing-strategy.md#how-much-is-enough). ShardStore's
  property tests missed a bug in a cache-miss path, because every test set a
  very large cache. A manual code review found it[^shard].
- **A weak property.** "It does not throw" passes for a function that returns
  nothing useful. Break the code on purpose and check that the property fails.
- **Too many discarded inputs.** A strict filter leaves few, small cases.
  Construct valid values instead[^qc].
- **A failure you cannot replay.** Time, shared state, or thread order make the
  same seed behave differently, which looks like a
  [flaky test](./flaky-tests.md). It may still be a real bug.
- **Trusting raw fuzzer counts.** In one experiment, 57,142 crashing inputs that
  a tool counted as distinct came down to 9 bugs. Results also vary a lot
  between runs of the same setup[^klees].

## Worked example

**The situation.** A service stores a list of tags in one text column, joined
with commas. A tag may contain a comma, so the encoder writes it as `\,`. These
are the givens of the exercise, not a real system. Your job is to check that
every list survives a save and a load.

```ts
const encode = (tags: string[]) =>
  tags.map(tag => tag.replaceAll(",", "\\,")).join(",");

function decode(line: string): string[] {
  const tags = [""];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && line[i + 1] === ",")
      tags[tags.length - 1] += line[++i];
    else if (line[i] === ",") tags.push("");
    else tags[tags.length - 1] += line[i];
  }
  return tags;
}
```

**Step 1 — Write the round-trip property.** The code uses fast-check 5, released
in December 2026. There `fc.assert` returns a promise, and the default import of
older versions is gone[^fc5]. Keep the `await`, or a test can finish before the
failure arrives.

```ts
import assert from "node:assert/strict";

import * as fc from "fast-check";

const symbol = fc.constantFrom(..."abcdefgh", ",", "\\");
const tag = fc.string({ unit: symbol, maxLength: 6 });
const tagList = fc.array(tag, { minLength: 1, maxLength: 5 });

const roundTrip = fc.property(tagList, tags => {
  assert.deepEqual(decode(encode(tags)), tags);
});

await fc.assert(roundTrip);
```

**Step 2 — Choose the alphabet on purpose.** The generator draws from ten
symbols, so commas and backslashes are common. A simulation shows what a wider
alphabet would cost.

```chart
type: bar
title: Random lists needed, on average, to hit the bug
subtitle: Mean over 20,000 seeds. A comma and a backslash are always among the symbols
labels: ["4 symbols", "10 symbols", "30 symbols", "95 symbols"]
series:
  - name: Lists until the round trip fails
    values: [2.9, 6.4, 17.9, 55.8]
source:
  Simulation, `scripts/experiments/property-based-testing.ts` (1 to 5 tags of 0
  to 6 symbols, each drawn uniformly).
```

_Figure: A generator that rarely draws the risky symbol needs many more tries to
find the same bug._

With 95 symbols the mean is about half of a budget of 100 inputs. The exact mean
is 55.9, close to the simulated 55.8. So about one run in six would pass with
the bug still there ($(1 - 1/55.9)^{100} \approx 0.16$).

**Step 3 — Run it and shrink.** The figure runs the same property with its own
small generator and shrinker.

```figure
name: shrink-case
alt:
  A list encoder and decoder run on random tag lists until the decoded list
  differs from the input, then the failing input shrinks by one deletion at a
  time to two tags, a single backslash and an empty tag.
seed: 3
guide:
  - "**Each row** is one tag. The second column is what went in, and the third
    is what came back after encoding and decoding. Quotes mark where a tag
    starts and ends, and each backslash is one real character."
  - "**✗ no** marks a row where the two differ."
  - "**Encoded line** is the string that would be stored."
  - "**Shrink one step** tries every input that is one deletion smaller, whole
    tags first, and keeps the first one that still fails. Real libraries have
    many more moves than this."
  - "**Fix the encoder** also escapes the backslash, changes the decoder to
    match, and starts the seed again."
  - "Run until failure, then shrink until the button turns off. Try a new seed
    and shrink again, and compare the last inputs. Then tick the fix and run."
```

_Figure: Very different random failures shrink to the same two tags, `\` and an
empty one, which names the bug._

With the seed that the figure starts from, input 13 is the first to fail, and it
has five tags. The first three rows match. Row 4 went in as `b,gdc\` and came
out joined to row 5. After 13 shrink steps, two rows are left and the encoded
line is `\,`.

That small input shows what the long random one hid. A tag that ends in a
backslash turns the following separator into an escaped comma, so two tags
merge.

**Step 4 — Replay, then pin it.** fast-check prints a seed and a
path[^fcreport]. Pass them to `fc.assert` to rerun that case while you debug.
Then add the counterexample itself, so that it runs every time, whatever the
seed:

```ts
await fc.assert(roundTrip, { examples: [[["\\", ""]]] });
```

**Step 5 — Fix the cause.** Escape the backslash before the comma, and make the
decoder treat a backslash as "take the next character as it is". The property
now passes.

The fix changes the meaning of stored data. An old line written from the tag
`a\b` holds one backslash, which the new decoder would swallow. So rewrite old
rows with the old decoder and the new encoder, or store a format version beside
each line. Tags that the bug already merged stay merged.

**Step 6 — Question the generator.** `minLength: 1` excluded the empty list.
`encode([])` and `encode([""])` both give the empty string, so no decoder can
tell them apart. A record with no tags loads as one empty tag. Set
`minLength: 0` and the property finds this. You then have to forbid empty tags
or change the format.

**The result.** One property found a merge bug that the hand-picked examples
missed, and reading its generator exposed a second one. The property still says
nothing about what happens when two requests save tags at once.

## In an interview

**Bring it up when** the design has a parser, a serializer, a protocol, a
storage layer, or a rewrite of existing code. In each, you can name a property
without knowing expected outputs.

**Say it in one breath:** "Beside example tests, I would add property tests: a
round trip for the format, and a comparison with a simple in-memory model for
the store. Failures shrink to small cases that I pin as regression tests."

**Then name the cost.** Properties and generators take work to write.

**Expect these follow-ups:**

- You do not know the right output. What do you assert?
- How do you reproduce a failure that
  [CI](../delivery/continuous-integration.md) found last night?
- How is this different from fuzzing?
- The property tests pass. How confident are you?

## Self-check

<details>
<summary>You are replacing a slow pricing function with a fast one. What property do you write first?</summary>

For every generated order, the new function returns the same result as the old
one. The old code is your model, so you need no hand-written expected values. It
also inherits the old bugs, so a difference needs a person to decide which side
is right.

</details>

<details>
<summary>What does coverage feedback add to random fuzzing?</summary>

The fuzzer keeps each input that reaches a new path and mutates it further. So
it can pass format checks step by step, instead of having to guess a whole valid
input at once.

</details>

<details>
<summary>A seed reproduced a failure yesterday and passes today. Name two likely causes.</summary>

The generator, the test, or the library version changed, so the same seed now
gives other inputs. Or the failure depends on something the seed does not
control, such as time, shared state, or thread order.

</details>

## Related

- [What to Test, and Where](./testing-strategy.md) — where property tests sit
  among the other levels, and what coverage can and cannot tell you.
- [Flaky Tests](./flaky-tests.md) — what to do when a failure does not repeat.
- [Verification Loops](../../ai-engineering/agentic-coding/verification-loops.md)
  — properties are checks a coding agent cannot satisfy by memorizing examples.
- [Idempotency](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  — a natural property: sending a request twice has the effect of sending it
  once.
- [Linearizability](../../system-design/core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
  — the property to check when concurrent operations must look instant.

## Sources

[^qc]:
    Claessen, Hughes. "QuickCheck: A Lightweight Tool for Random Testing of
    Haskell Programs." ICFP 2000.
    <https://www.cs.tufts.edu/~nr/cs257/archive/john-hughes/quick.pdf>

[^hughes]:
    Hughes. "How to Specify It!: A Guide to Writing Properties of Pure
    Functions." TFP 2019, LNCS 12053, 2020.
    <https://research.chalmers.se/publication/517894/file/517894_Fulltext.pdf>

[^maciver]:
    MacIver, Donaldson. "Test-Case Reduction via Test-Case Generation: Insights
    from the Hypothesis Reducer." ECOOP 2020.
    <https://drops.dagstuhl.de/storage/00lipics/lipics-vol166-ecoop2020/LIPIcs.ECOOP.2020.13/LIPIcs.ECOOP.2020.13.pdf>

[^hypapi]:
    Hypothesis. "API Reference." Version 6.184.1 documentation. Accessed
    December 2026.
    <https://hypothesis.readthedocs.io/en/latest/reference/api.html>

[^hypreplay]:
    Hypothesis. "Replaying failed tests." Version 6.184.1 documentation.
    Accessed December 2026.
    <https://hypothesis.readthedocs.io/en/latest/tutorial/replaying-failures.html>

[^fcreport]:
    fast-check. "Read test reports." Accessed December 2026.
    <https://fast-check.dev/docs/tutorials/quick-start/read-test-reports/>

[^fcmodel]:
    fast-check. "Model based testing." Accessed December 2026.
    <https://fast-check.dev/docs/advanced/model-based-testing/>

[^fc5]:
    fast-check. "From 4.x to 5.x." Migration guide. Accessed December 2026.
    <https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/>

[^klees]:
    Klees, Ruef, Cooper, Wei, Hicks. "Evaluating Fuzz Testing." CCS 2018.
    <https://arxiv.org/pdf/1808.09700>

[^aflpp]:
    AFL++. "The afl-fuzz approach." Accessed December 2026.
    <https://github.com/AFLplusplus/AFLplusplus/blob/stable/docs/afl-fuzz_approach.md>

[^laf]:
    AFL++. "laf-intel instrumentation." Accessed December 2026.
    <https://github.com/AFLplusplus/AFLplusplus/blob/stable/instrumentation/README.laf-intel.md>

[^ossfuzz]:
    Google. "OSS-Fuzz: Continuous Fuzzing for Open Source Software." Project
    README. Accessed December 2026. <https://github.com/google/oss-fuzz>

[^goldstein]:
    Goldstein, Cutler, Dickstein, Pierce, Head. "Property-Based Testing in
    Practice." ICSE 2024.
    <https://andrewhead.info/assets/pdf/pbt-in-practice.pdf>

[^ravi]:
    Ravi, Coblenz. "An Empirical Evaluation of Property-Based Testing in
    Python." Proc. ACM Program. Lang. 9, OOPSLA2, 2025.
    <https://cseweb.ucsd.edu/~mcoblenz/assets/pdf/OOPSLA_2025_PBT.pdf>

[^shard]:
    Bornholt et al. "Using Lightweight Formal Methods to Validate a Key-Value
    Storage Node in Amazon S3." SOSP 2021.
    <https://www.cs.utexas.edu/~bornholt/papers/shardstore-sosp21.pdf>

[^fdb]:
    Zhou et al. "FoundationDB: A Distributed Unbundled Transactional Key Value
    Store." SIGMOD 2021. <https://www.foundationdb.org/files/fdb-paper.pdf>
