---
title: The SOLID Principles
summary:
  Five object-oriented design rules about containing change, what each one
  protects, how a program breaks without it, and where following it does harm.
type: concept
status: reviewed
tags: [architecture, code-design]
last-verified: 2026-12-30
aliases: [SOLID]
terms:
  Single responsibility principle: "#one-reason-to-change"
  Open-closed principle: "#open-for-extension"
  Liskov substitution principle: "#substitution"
  Behavioral subtyping: "#substitution"
  Interface segregation principle: "#small-interfaces"
  Dependency injection: "#depending-on-abstractions"
requires:
  - ./coupling-and-cohesion.md
---

# The SOLID Principles

## TL;DR

- SOLID is five rules for object-oriented design. Each one limits how far a
  change can spread.
- **Single responsibility** and **interface segregation** separate code that
  different people or callers care about.
- **Open-closed** and **dependency inversion** let you add behavior behind an
  abstraction, without editing the code that uses it.
- **Liskov substitution** is the one with a precise test. A subtype must keep
  every promise its supertype made to callers, and a compiler cannot check most
  of them.
- Treat them as questions to ask during a change. Applied everywhere in advance,
  they add layers that nothing needs.

## Why it matters

A program that works today will be changed tomorrow. The expensive case is the
change that does not stay where you made it. You edit how an invoice looks, and
the invoice total changes. You add a new kind of storage, and a job that was
never edited starts to crash.

Both are problems of [coupling and cohesion](./coupling-and-cohesion.md): code
that should be separate is joined, or a part relies on something the other part
never promised. The SOLID principles are five specific places to look for that.
Their initials give the name: single responsibility, open-closed, Liskov
substitution, interface segregation, and dependency inversion. Robert Martin
wrote about four of them in 1996, in a column for C++
programmers[^ocp][^lsp][^dip][^isp]. He says he named the single responsibility
principle in the late 1990s[^srp].

A few words come up throughout. A _type_ is a set of values with the operations
you can call on them. A _subtype_ can stand wherever its _supertype_ is
expected, for example a class that implements an interface. An _abstraction_ is
the interface or base class that callers know, and a _concrete_ class is one
that does the work.

## How it works

### One reason to change

Martin's wording is that a module should have one reason to change. He also
admits that this raises the question of what a reason is, and answers that the
reasons are people[^srp]. Code that the finance team asks you to change should
not be the code that the design team asks you to change.

Here is one class that serves both.

```ts
class Invoice {
  constructor(private lines: { cents: number }[]) {}

  private shown = () => this.lines.map(line => line.cents);

  total = () => this.shown().reduce((sum, cents) => sum + cents, 0);
  print = () => this.shown().map(cents => (cents / 100).toFixed(2));
}
```

The design team asks for whole amounts on the printed page. Someone changes
`shown` to round each line, which is a reasonable edit for a printing request.
An invoice with lines of 19.60 and 5.70 used to total 25.30. Its lines now round
to 20 and 6, so `total` charges 26, and the customer pays 0.70 too much. The two
methods answer to different people but share a helper, so one request reached
the other.

The fix is to give each its own code.

```ts
type Line = { cents: number };

const total = (lines: Line[]) => lines.reduce((sum, l) => sum + l.cents, 0);
const print = (lines: Line[]) => lines.map(l => (l.cents / 100).toFixed(2));
```

The principle does not ask for tiny classes. Martin's second wording is to
gather what changes for the same reason and to separate what changes for
different reasons[^srp]. So scattering one feature across ten files breaks it as
surely as the shared helper does. He connects it to Parnas, who in 1972 proposed
that each module
[hide one decision that is likely to change](./coupling-and-cohesion.md#hiding-decisions)[^srp].

### Open for extension

Bertrand Meyer stated this in 1988. A module should be _open_, so you can add to
what it does, and _closed_, so other modules can use it through a stable
description[^ocpblog]. The two pull against each other, because the usual way to
add behavior is to edit the module.

The two authors resolve this differently. Meyer used inheritance: the finished
class stays usable as it is, and a new class inherits from it to extend
it[^meyer]. Martin's 1996 answer was abstraction: the module calls a fixed
interface, and new behavior arrives as a new class that implements it[^ocp]. He
was reacting to a change that cascades through every module that depends on the
edited one[^ocp]. The typical symptom is a `switch` on a kind of thing.

```ts
function shippingCents(carrier: "post" | "courier", kg: number) {
  switch (carrier) {
    case "post":
      return 400 + 100 * kg;
    case "courier":
      return 900 + 50 * kg;
  }
}
```

One `switch` is fine. The trouble starts when labels, tracking, and returns each
have their own copy. A third carrier then means finding and editing all four
functions. Behind an interface, a carrier is one new object.

```ts
interface Carrier {
  shippingCents(kg: number): number;
}

const post: Carrier = { shippingCents: kg => 400 + 100 * kg };
const courier: Carrier = { shippingCents: kg => 900 + 50 * kg };

const quote = (carrier: Carrier, kg: number) => carrier.shippingCents(kg);
```

No design is closed against every change. Martin says so himself: you choose
which kinds of change to prepare for, by judging which are likely[^ocp]. The
interface above makes a new carrier cheap, and makes a new _operation_ dearer,
because every carrier must then gain a method. With three carriers, adding
insurance quotes means three edits, where the `switch` style needs one new
function. Choose by which of the two you add more often. This is the
[Strategy pattern](./design-patterns.md#strategy) when the object is passed in.

### Substitution

The open-closed design only works if the caller can trust every implementation.
Martin's version of the rule is that a function using a base type must be able
to use any derived type without knowing it[^lsp]. It goes back to Barbara
Liskov, and Liskov and Jeannette Wing made it precise in 1994[^lw].

Their concern was that type checking is not enough. A stack and a queue can have
the same method signatures, and a program written for one is unlikely to work
with the other[^lw]. So a subtype has to match the supertype's _behavior_, which
is why this is also called _behavioral subtyping_. Behavior is described by a
_contract_, the promises a type makes:

| Part of the contract | What it means                              | What a subtype may do           |
| -------------------- | ------------------------------------------ | ------------------------------- |
| Precondition         | What must be true before the caller calls  | Ask the same or less            |
| Postcondition        | What the method guarantees when it returns | Guarantee the same or more      |
| Exceptions           | The errors the method may signal           | Raise no kinds the caller lacks |
| Invariant            | What is true of every object, always       | Keep it                         |
| History              | How an object may change over its life     | Allow no change it ruled out    |

The first two rows come from Meyer's _design by contract_, where an inherited
precondition may only become weaker and a postcondition only
stronger[^lsp][^eiffel]. Liskov and Wing include both, add the exception rule,
and require that invariants and history rules survive[^lw]. The history rule
matters when two parts of a program share an object, because one may use methods
the other has never heard of[^lw].

Take a store for files.

```ts
interface BlobStore {
  // Accepts up to 5 MB. Throws only Unavailable.
  put(key: string, data: Uint8Array): Promise<void>;
  // Returns the stored bytes, equal to those last put.
  // Throws NotFound (nothing stored) or Unavailable.
  get(key: string): Promise<Uint8Array>;
  // History: a key that was put is never removed.
}
```

Suppose a read-only `ArchiveStore` implements it, with a `put` that throws a new
"read only" error. The signatures match, so the compiler accepts it, and a
backup job that catches `Unavailable` and retries will crash. Try the other ways
to break the same interface.

```figure
name: contract-check
alt:
  A caller stores a file and reads it a month later through the BlobStore
  interface. Choosing one of six implementations shows which of four promises it
  breaks and what the caller sees. DiskStore and EncryptedStore keep all four.
guide:
  - "**The menu** swaps the implementation. The caller and the interface never
    change."
  - "**The caller list** shows each step, and what it gets back from the
    chosen implementation."
  - "**The promises list** is the contract. A promise marked BROKEN, with a double
    outline, is one the implementation does not keep."
  - "This is a simulation: nothing is stored, and the outcomes are written into
    the figure."
  - "Try **TrimStore**, then **CacheStore**. Both accept the write, and the
    caller learns of the damage only later."
```

_Figure: All six have the same method signatures, and only two can safely stand
in for `BlobStore`._

`ArchiveStore` is the kinder failure, because the job crashes at the first step,
next to the cause. With `TrimStore`, the write returns normally, and a month
later `get("audit")` returns fewer bytes with no error. `EncryptedStore` changes
the stored bytes too, yet it is a safe subtype. It decrypts on the way out, so
the caller gets back exactly what it put.

The repair is usually to stop claiming the subtype relation. `ArchiveStore` can
implement a smaller interface with only `get`, which the next principle covers.
The classic case of the same trap is a `Square` class that inherits from
`Rectangle`. Setting the width of a square also sets its height, which surprises
a caller who expects the two to move separately[^lsp]. A square is a rectangle
in geometry, but a mutable `Square` object does not behave like a mutable
`Rectangle`.

A contract is also what the caller was told. Java's `List` marks `add` as an
_optional operation_, and the lists made by `List.of` throw
`UnsupportedOperationException` when you call it (as of JDK 27)[^javalist]. They
keep the letter of the contract, because it permits the refusal. The cost moves
to every caller, who cannot tell from the type `List` whether `add` will work.

### Small interfaces

A _fat_ interface is one whose methods serve different groups of callers. Martin
met the problem in C++, where changing a class forced everything that included
it to be rebuilt, even the callers of untouched methods[^isp]. His principle is
that clients should not be forced to depend on interfaces they do not use[^isp].

He still argued in 2020 that the rebuild matters in statically typed languages,
and less so in dynamically typed ones[^relevance]. A second reason holds in any
language. Every method in a parameter's type is something a test double, a
stand-in used in tests, must supply and a new implementation must honor. A
method that an implementation cannot honor is how `ArchiveStore` happened.

So split by caller.

```ts
interface BlobReader {
  get(key: string): Promise<Uint8Array>;
}
interface BlobWriter {
  put(key: string, data: Uint8Array): Promise<void>;
}

type BlobStore = BlobReader & BlobWriter;

const render = (store: BlobReader, key: string) => store.get(key);
```

Now the archive is an honest `BlobReader`, and passing it to a backup job is a
compile error rather than a crash. In Go, interfaces of one or two methods are
common[^go]. TypeScript and Go use structural typing, so a caller can declare
the small shape it needs, and the providing class needs no edit[^tstypes][^go].

### Depending on abstractions

The D is the dependency inversion principle. It says that business rules and
technical details both depend on an abstraction that the rules own, and
[Layered and Clean Architecture](../architecture/layered-and-clean-architecture.md#dependency-inversion)
explains it.

_Dependency injection_ is how the pieces meet when the program runs: an object
receives what it needs from outside instead of creating it. Martin Fowler
described the pattern under this name in 2004, because the older term,
_inversion of control_, was too general[^fowler].

```ts
// Creates its own dependency: every test writes to the real disk.
class NightlyBackup {
  private store = new DiskStore("/var/backups");
}

// Receives it: the test passes an in-memory store.
class Backup {
  constructor(private store: BlobWriter) {}
  run = (report: Uint8Array) => this.store.put("report", report);
}

new Backup(new DiskStore("/var/backups"));
```

Passing an argument to a constructor or a function is already injection. A
_container_, a library that builds the object graph for you, is optional. The
one place that chooses concrete classes is the
[composition root](../architecture/hexagonal-architecture.md#wiring-at-the-composition-root).

The two ideas are separate, and each answers its own question. Injection is
about who creates the object. Inversion is about which type the class names in
its source. If `Backup` asked for a `DiskStore` in its constructor, the store
would still be injected, but nothing would be inverted. You can also invert a
dependency and wire it by hand.

### Where the principles mislead

- **"One reason to change" is hard to apply.** Dan North argues that even one
  line can change for security, compliance, or a dependency upgrade. He calls
  the rule arbitrary and says it often splits code too early. In his experience,
  content and layout usually change together[^north]. Martin answers that the
  reasons are the people who ask for changes[^srp]. In 2020 he also wrote that
  North's slides missed the point of the principle[^relevance].
- **Open-closed invites guessing.** An interface added for a case that never
  arrives is cost without return. Wait for the second real case, as
  [YAGNI](./coupling-and-cohesion.md#duplication-or-the-wrong-abstraction)
  advises.
- **Substitution is checked by people and tests.** TypeScript even accepts some
  unsafe signatures: under `strictFunctionTypes`, parameters are checked
  strictly for function-style members but not for method-style ones[^ts]. So a
  subtype that asks for a narrower argument can compile.

North proposes _properties_ to move toward instead, such as predictable and
idiomatic code, because you either comply with a rule or you do not[^north].
Martin's 2020 reply, to North's earlier slides, is that "just write simple code"
gives no way to tell what simple is[^relevance].

The measured evidence is thin. A 2024 experiment gave 100 data scientists
machine learning code, either original or restructured with all five
principles[^cabral]. With all three trials pooled, the restructured group rated
it easier to understand. In the two student trials, that difference was not
statistically significant for the first two principles, even at the study's
loose threshold of 0.1. The study measured readers' own ratings of a small piece
of code, not defects or the time to make a change. It does not show that SOLID
code is cheaper to maintain.

## Trade-offs

Every principle buys room for one kind of change and charges indirection now.

| Principle             | Buys                                 | Costs                               | Leave it when                          |
| --------------------- | ------------------------------------ | ----------------------------------- | -------------------------------------- |
| Single responsibility | One team's change stays in one place | More units, more names              | The parts always change together       |
| Open-closed           | A new case is new code               | A new operation touches every case  | There is one case, or the set is fixed |
| Liskov substitution   | Callers need no type checks          | Some "is a" hierarchies are refused | Never, once you claim a subtype        |
| Interface segregation | Callers depend on less               | More types to name                  | All callers use all methods            |
| Dependency inversion  | Rules survive a change of detail     | An interface and wiring             | The detail will not change or be faked |

Only the substitution row has no exit, because breaking it is a bug.

A fixed set of cases has an alternative to subtypes. A _tagged union_ is a type
that lists every variant with a tag. In strict TypeScript, a `switch` that
misses a new variant then fails to compile, if the function declares that it
returns a value. It suits code where you add operations often and variants
rarely.

## Worked example

**The situation.** A service builds a monthly statement, stores it, and lets
customers download it. These are the givens of the exercise, not a real system.
Today one `Statements` class builds CSV from the rows and creates its own
`DiskStore`. It writes each file under a key such as `2026-11.csv` and reads it
back for downloads.

Two requests arrive. Customers want PDF as well as CSV, and statements older
than a year will move to a read-only archive.

**Step 1: find who asks for changes.** Finance decides which rows and amounts
appear. Product decides the file format. Operations decides where files live.
Those are three reasons to change in one class, so formatting and storage move
out.

**Step 2: open the axis that is actually moving.** A second format has arrived,
so formats get an interface. There is one way to compute the rows, so that stays
a plain function.

```ts
interface Format {
  extension: "csv" | "pdf";
  render(rows: Row[]): Uint8Array;
}
```

**Step 3: check substitution before adding the archive.** The tempting move is
`ArchiveStore implements BlobStore` with a `put` that throws. It breaks the
precondition and the exception promises, so `create` could fail on a store its
type says it accepts.

**Step 4: split the interface by caller.** `create` needs only to write and
`download` needs only to read. The archive implements `BlobReader`.

**Step 5: inject the three choices.**

```ts
class Statements {
  constructor(
    private format: Format,
    private writer: BlobWriter,
    private reader: BlobReader,
  ) {}

  private key = (month: string) => `${month}.${this.format.extension}`;
  create = (month: string, rows: Row[]) =>
    this.writer.put(this.key(month), this.format.render(rows));
  download = (month: string) => this.reader.get(this.key(month));
}
```

The reader that is passed in can look in the live store first and fall back to
the archive. It still keeps the promise of `get`, so `download` does not change.

```mermaid
flowchart TD
    accTitle: The statement service after the change
    accDescr: Statements depends on three interfaces, Format, BlobWriter and BlobReader. CSV and PDF implement Format, the disk store implements writer and reader, and the archive implements only the reader.
    S[Statements] --> F[Format]
    S --> W[BlobWriter]
    S --> R[BlobReader]
    F -.- C[CSV, PDF]
    W -.- D[DiskStore]
    R -.- D
    R -.- A[ArchiveStore]
```

_Figure: A solid arrow is a use and a dotted line joins an interface to an
implementation. The archive has no line to `BlobWriter`, so no caller can ask it
to write._

**Step 6: test the promise, once.** Write the `get` and `put` promises as tests
that run against every implementation, including the fallback reader and any
[fake](../testing/test-doubles.md#five-kinds) used elsewhere. A fake that breaks
the contract makes tests pass for code that fails in production.
[Property-based testing](../testing/property-based-testing.md) helps, because it
can try many keys and sizes against "what you put is what you get".

**What the principles did not solve.** Moving old files to the archive is a data
migration, and no class design makes it safe. A download during the move also
needs an order of steps: copy, then switch reads, then delete.

**The result.** PDF is a new `Format`, the archive is a new `BlobReader`, and
neither edits the code that computes what a customer owes.

## In an interview

**Bring it up when** you are asked to review a class, design a small
object-oriented system, or explain why a hierarchy went wrong.

**Say it in one breath:** "SOLID is five ways to keep a change local. I separate
code by who asks for changes, put interfaces where behavior actually varies, and
make sure every implementation keeps the interface's promises."

**Lead with substitution** if you pick one, because it has a precise test, the
[contract](#substitution). Then say when you would not apply the principles, for
example "one implementation, so no interface yet".

**Expect these follow-ups:**

- What is the difference between dependency inversion and dependency injection?
- Your `switch` on a type breaks open-closed. Is that always bad?
- How would you detect a substitution violation that the compiler accepts?

## Self-check

<details>
<summary>A subclass accepts fewer inputs than its parent and returns more precise results. Is it a safe subtype?</summary>

No. More precise results are a stronger postcondition, which is allowed.
Accepting fewer inputs is a stronger precondition, so a caller that was correct
with the parent can now fail.

</details>

<details>
<summary>A cache implements a store interface that promises permanent storage. Each call behaves correctly in a quick test. What is wrong?</summary>

It breaks a rule about the object's history. A value that was stored can later
disappear, which the interface ruled out. A test that puts and reads at once
will not see it.

</details>

<details>
<summary>Why is injecting a concrete <code>DiskStore</code> through a constructor not dependency inversion?</summary>

The class still names the detail in its source, so a change to `DiskStore` can
reach it. Inversion needs the class to depend on an abstraction that it owns.
Injection only decides who creates the object.

</details>

## Related

- [Coupling and Cohesion](./coupling-and-cohesion.md) — the two properties all
  five principles try to improve.
- [Layered and Clean Architecture](../architecture/layered-and-clean-architecture.md)
  — dependency inversion applied to a whole program.
- [Design Patterns Worth Knowing](./design-patterns.md) — named shapes that add
  behavior behind an interface.

## Sources

[^ocp]:
    Robert C. Martin. "The Open-Closed Principle." C++ Report, 1996.
    <https://condor.depaul.edu/dmumaugh/OOT/Design-Principles/ocp.pdf>

[^lsp]:
    Robert C. Martin. "The Liskov Substitution Principle." C++ Report, 1996.
    <https://www.cs.utexas.edu/users/downing/papers/LSP-1996.pdf>

[^dip]:
    Robert C. Martin. "The Dependency Inversion Principle." C++ Report, 1996.
    <https://www.cs.utexas.edu/~downing/papers/DIP-1996.pdf>

[^isp]:
    Robert C. Martin. "The Interface Segregation Principle." C++ Report, 1996.
    <https://condor.depaul.edu/dmumaugh/OOT/Design-Principles/isp.pdf>

[^srp]:
    Robert C. Martin. "The Single Responsibility Principle." The Clean Code
    Blog, 2014.
    <https://blog.cleancoder.com/uncle-bob/2014/05/08/SingleReponsibilityPrinciple.html>

[^ocpblog]:
    Robert C. Martin. "The Open Closed Principle." The Clean Code Blog, 2014.
    Quotes Meyer, "Object Oriented Software Construction", 1988.
    <https://blog.cleancoder.com/uncle-bob/2014/05/12/TheOpenClosedPrinciple.html>

[^meyer]:
    Bertrand Meyer. "Some contributions." Technology+ blog, 2021.
    <https://bertrandmeyer.com/2021/02/26/some-contributions/>

[^relevance]:
    Robert C. Martin. "Solid Relevance." The Clean Code Blog, 2020.
    <https://blog.cleancoder.com/uncle-bob/2020/10/18/Solid-Relevance.html>

[^lw]:
    Barbara H. Liskov, Jeannette M. Wing. "A Behavioral Notion of Subtyping."
    ACM Transactions on Programming Languages and Systems 16(6), 1994.
    <https://www.cs.cmu.edu/~wing/publications/LiskovWing94.pdf>

[^eiffel]:
    Eiffel Software. "Design by Contract and Assertions." Eiffel documentation.
    Accessed December 2026.
    <https://www.eiffel.org/doc/solutions/Design_by_Contract_and_Assertions>

[^javalist]:
    Oracle. "Interface List." Java SE 27 API documentation. Accessed
    December 2026.
    <https://docs.oracle.com/en/java/javase/27/docs/api/java.base/java/util/List.html>

[^go]:
    The Go Authors. "Effective Go." Accessed December 2026.
    <https://go.dev/doc/effective_go>

[^tstypes]:
    Microsoft. "Type Compatibility." TypeScript Handbook. Accessed
    December 2026.
    <https://www.typescriptlang.org/docs/handbook/type-compatibility.html>

[^fowler]:
    Martin Fowler. "Inversion of Control Containers and the Dependency Injection
    pattern." 2004. <https://martinfowler.com/articles/injection.html>

[^ts]:
    Microsoft. "strictFunctionTypes." TSConfig Reference. Accessed
    December 2026.
    <https://www.typescriptlang.org/tsconfig/strictFunctionTypes.html>

[^north]:
    Dan North. "CUPID: for joyful coding." 2022.
    <https://dannorth.net/blog/cupid-for-joyful-coding/>

[^cabral]:
    Cabral, Kalinowski, Baldassarre, Villamizar, Escovedo, Lopes. "Investigating
    the Impact of SOLID Design Principles on Machine Learning Code
    Understanding." CAIN 2024. <https://arxiv.org/abs/2402.05337>
