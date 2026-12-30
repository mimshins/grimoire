---
title: Coupling and Cohesion
summary:
  Coupling is how much one module must know about another, and cohesion is how
  well a module's contents belong together. Both decide what a change touches.
type: concept
status: reviewed
tags: [architecture, design, maintainability]
last-verified: 2026-12-25
aliases: [coupling, cohesion, modularity]
terms:
  Change amplification: "#what-a-change-touches"
  Temporal coupling: "#kinds-of-coupling"
  Connascence: "#kinds-of-coupling"
  Information hiding: "#hiding-decisions"
  Deep module: "#hiding-decisions"
  DRY: "#duplication-or-the-wrong-abstraction"
  YAGNI: "#duplication-or-the-wrong-abstraction"
---

# Coupling and Cohesion

## TL;DR

- _Coupling_ is how likely a change in one module forces you to think about
  another one. _Cohesion_ is how well the things inside one module belong
  together.
- Judge a design by a change. Pick a likely one and count the modules you must
  edit. No split wins for every change.
- Give each module one decision to hide, such as a file format or a pricing
  rule. Callers that cannot see a decision do not break when it changes.
- Two equal pieces of code are duplication only if they express the same
  knowledge. A shared function for a coincidence couples callers that should
  change alone.
- Version control shows coupling that imports do not: files that keep changing
  in the same commit.

## Why it matters

A product owner asks for three days of grace before a library charges a fine. It
sounds like one line. In the code, the job that lists late books knows the due
rule, the fine calculator knows it too, and so does the reminder email. You
change two of them, miss the third, and a reader gets a warning about a fine
that does not exist.

Code is cut into _modules_, such as files, classes, packages or services. The
point is to work on one without holding all the others in your head. Coupling
and cohesion describe how well a particular cut does that. Larry Constantine
developed the two ideas from the 1960s. A 1974 article by Stevens, Myers and
Constantine then made them known under the name _structured design_[^yc].

## How it works

### What a change touches

A module's _interface_ is everything another module must know to use it. Its
_implementation_ is the code that keeps the promise. A change inside the
implementation stays inside. A change to something that others know spreads to
them.

Yourdon and Constantine defined coupling as the degree of interdependence
between modules. To make it practical, they read it as a probability. While you
modify one module, how likely is it that you must take another into
account[^yc]?

John Ousterhout calls the visible symptom _change amplification_, where a simple
change requires many code modifications. He lists it beside two other symptoms
of complexity. _Cognitive load_ is how much you must keep in mind to make the
change. _Unknown unknowns_ are facts you need but cannot tell that you
need[^ous-complexity].

The dependency does not have to be visible as an import. Suppose an export
module writes sales to a CSV file, and a report module adds up the second
column, the amount. Neither mentions the other. Then somebody inserts a quantity
column before the amount.

```mermaid
flowchart TD
    accTitle: A dependency that no import shows
    accDescr: The export module writes a CSV file and the report module reads it by column number. Both depend on the column order, although neither imports the other.
    E[Export module] -->|writes columns| F[(sales.csv)]
    F -->|read by position| R[Report module]
    E -. shared column order .- R
```

_Figure: The two modules are coupled through a fact they share, so a search for
imports will not find it._

Both modules still compile, and the report still runs. It now adds up
quantities, so the sales total is wrong, and no error says so. The dotted line
is the part that broke.

### Cohesion

Cohesion is the other half: how strongly the things inside one module relate to
each other. Yourdon and Constantine ranked seven reasons why code ends up
together, from weakest to strongest[^yc]. The examples below are this entry's
own.

| Level           | The parts are together because        | Example                               |
| --------------- | ------------------------------------- | ------------------------------------- |
| Coincidental    | No real reason                        | `utils.ts`                            |
| Logical         | They are the same sort of thing       | One function that prints every error  |
| Temporal        | They run at the same time             | `onStartup` opens files, warms caches |
| Procedural      | They are steps of one procedure       | A loop that validates, then logs      |
| Communicational | They use the same data                | Everything that reads one order       |
| Sequential      | One part's output feeds the next      | Parse, then normalize                 |
| Functional      | Every part serves one single function | Compute the tax on an order           |

In their experience, the first three levels are generally unacceptable and the
last three generally acceptable. They had no data for more than a ranking[^yc].

`onStartup` shows the weakness of a low level. A new file format and a new cache
rule both edit it, although neither has anything to do with the other.

Two questions keep the terms apart. Coupling is about a pair of modules: what
must this one know about that one? Cohesion is about a single module: why are
these parts in the same place?

### Kinds of coupling

Some connections are worse than others. Yourdon and Constantine named four
factors, ordered by how much they estimated each one matters[^yc]:

- **Type of connection.** Reaching into another module's internals is worse than
  calling its declared entry point.
- **Size of the interface.** More items passed means more to agree on.
- **What flows.** Passing data couples less than passing a flag that steers what
  the other module does.
- **Binding time.** A value fixed while you write the code couples more than one
  chosen when the program runs.

They also singled out _common-environment coupling_, where modules share global
data. Every module that uses it can then affect every other one[^yc].

_Connascence_ is a finer scale that Meilir Page-Jones introduced in 1992. Two
pieces of code are connascent when they must agree on something, so that a
change to one requires a change to the other. A community reference describes
nine forms[^connascence].

| Form      | Both sides must agree on          | Visible in the source? |
| --------- | --------------------------------- | ---------------------- |
| Name      | What something is called          | Yes                    |
| Type      | The type of a value               | Yes                    |
| Meaning   | What a value stands for, like `2` | Yes                    |
| Position  | The order of values               | Yes                    |
| Algorithm | How to compute, such as a hash    | Yes                    |
| Execution | The order in which calls run      | No, only at run time   |
| Timing    | When things run                   | No, only at run time   |
| Value     | Values that must change together  | No, only at run time   |
| Identity  | Referring to the same object      | No, only at run time   |

You judge an instance on three properties[^connascence]:

- **Strength.** How hard it is to find and to refactor. The table runs roughly
  from weak to strong, and the run-time forms are stronger than the ones you can
  see in the source.
- **Degree.** How many places are involved: two, or two hundred.
- **Locality.** How close they are. A strong form inside one function is
  harmless, and the same form across two services hurts.

In a library program, status `2` means overdue. Used twice inside one function,
that is harmless, because both uses are in view. It hurts when the fine module
and the reminder module each test for `2` and belong to different teams. If one
team renumbers the statuses, the other team's check picks the wrong books.

This gives you a concrete move. Turn a strong form into a weaker one, and keep
what remains strong close together. A shared constant `OVERDUE` turns agreement
on a meaning into agreement on a name. Passing `{ isAdmin: true }` in place of a
bare `true` does the same for agreement on position.

_Temporal coupling_ is the dependency on order or time. A `commit()` that fails
unless you called `begin()` first is the execution form. A single
`transaction(work)` function removes it, because callers can no longer write the
wrong order.

### Hiding decisions

In 1972 David Parnas compared two ways to split a program that builds an index
of keywords[^parnas]. The first gave each processing step a module. Those
modules all read the same stored lines, so a different storage layout changed
every module. In the second, one module alone knew how lines were stored, and
the others asked it. The same change stayed in that module.

His advice was to start from a list of difficult decisions, or decisions that
are likely to change, and to let each module hide one[^parnas]. This is
_information hiding_. Ousterhout calls it the single most important idea in
software design, and calls its opposite _information leakage_. A common cause of
leakage is a structure that follows the order in which things execute[^ous].

The figure below applies both splits to one small program, which emails readers
about overdue library books. Pick a change and see which modules you would edit.

```figure
name: change-splits
alt:
  A library reminder program split two ways, by processing step and by hidden
  decision. Choosing a change marks the modules that must be edited in each split
  and counts them.
guide:
  - "**Each column** is the same program cut in a different way. Each box is one
    module, with what it has to know."
  - "**A thick outline and `EDIT`** mark a module you must change. The line under
    it says why."
  - "**The count** under each column is how many of its four modules change."
  - "In the step split, every step reads the raw CSV rows. That shared knowledge
    is what the first change exposes."
  - "Try all four changes and add up both columns. Watch for the changes where
    the decision split loses."
```

_Figure: A split makes some changes cheap by making others dearer, so choose the
changes you expect first._

The three days of grace from the opening are the second change. In the step
split, `find-overdue` and `add-fines` both hold the due rule. Edit only
`add-fines`, and a reader is again warned about a fine that does not exist. In
the decision split, `fine-policy` alone holds the rule, so there is no second
copy to miss.

Over these four changes the step split needs 4 + 2 + 1 + 2 = 9 edits, and the
decision split needs 1 + 1 + 2 + 3 = 7. The sum matters less than the shape.
Hiding the storage and the fine rule pays off when those change. Switching to
texts goes the other way, because the store must now hand out a phone number.
The step split already passes every column along. A new kind of reminder cuts
across the decisions, so it also costs more. These counts are judgments about a
toy program, and another version of either split could give other ones.

Hiding also depends on how much an interface asks the caller to know. Ousterhout
calls a module _deep_ when a small interface gives a lot of functionality. It is
_shallow_ when the interface is nearly as complex as what it does[^ous]. A
`loanStore.openLoans()` is deep compared with three calls that read, split and
parse a file.

How small to make things is the contested part. Ousterhout's notes say that the
advice to keep classes small leads to shallow classes, and that depth matters
more than size[^ous]. Robert Martin, the author of _Clean Code_, advises very
short functions. The two held a written debate between September 2024 and
February 2025[^debate]. Both agreed that code can be split too far, and that the
first edition of _Clean Code_ gave little help in seeing when.

They still disagree on where that point is. Martin would rather err toward
splitting, because named parts show the structure and can be merged back.
Ousterhout answers that some small methods can only be understood together, and
then the split makes the code harder to read. Both argue from experience and
examples, and the debate offers no study of method length. The
[single responsibility principle](./solid-principles.md#one-reason-to-change)
asks a related question: who asks for this module to change?

### Duplication or the wrong abstraction

Andy Hunt and Dave Thomas state the _DRY_ principle, "Don't Repeat Yourself". In
their words, "Every piece of knowledge must have a single, unambiguous,
authoritative representation within a system"[^dry]. They say that many readers
took it to be about copied lines of code, and that this is only a small part.

Their test is a change. When one fact changes, do you have to edit several
places, perhaps in different formats? A database schema and a struct that
mirrors it can repeat knowledge without sharing a single line. The reverse also
happens. Their example has two validators with identical bodies, one for a
user's age and one for an order quantity[^dry]:

```ts
const validateAge = (n: number) => Number.isInteger(n) && n >= 0;
const validateQuantity = (n: number) => Number.isInteger(n) && n >= 0;
```

The rules only happen to match, so this is not a DRY violation. If you merge
them, a minimum age of 13 has to become a parameter or an `if`.

Sandi Metz describes where that road goes. Someone extracts a shared function,
later callers need slightly different behavior, and each one adds a parameter
and a branch. She argues that duplication is far cheaper than the wrong
abstraction. Her remedy is to copy the code back into every caller and delete
the branches that caller does not use. Only then look for a better
abstraction[^metz]. This is one experienced designer's advice, not a measured
result.

Real duplication does carry a measured risk. A study of five production and
open-source systems looked at groups of copied code. About half of the groups
contained inconsistent changes. The authors and the developers confirmed 107
faults among the unintended differences[^juergens]. Whether copied code is worse
than other code is contested. A study of four open-source projects found no
significant link between most bugs and copies. It also found that copied code
may have fewer defects than the rest[^rahman].

_YAGNI_, "You Aren't Gonna Need It", applies the same caution to the future: do
not build a capability for a need you only presume. Martin Fowler counts the
cost to build it, the delay to other work, and the complexity you carry while
nobody uses it. He limits the rule: it does not excuse skipping the refactoring
that keeps code easy to change[^yagni].

### Coupling you can measure from history

_Change coupling_ is the name for files that have often changed together[^dam].
It needs no parser and works across languages, because it reads only the commit
log. It can show dependencies that a code analyzer misses[^cataldo]. Some people
call it temporal coupling[^tornhill], but this entry keeps that name for order
in time.

```ts
// `commits` holds the changed file paths of each commit.
function coChange(commits: string[][], maxFiles = 100) {
  const changes = new Map<string, number>();
  const shared = new Map<string, number>();
  for (const commit of commits) {
    if (commit.length > maxFiles) continue; // bulk edits say nothing
    const files = commit.toSorted();
    files.forEach((a, i) => {
      changes.set(a, (changes.get(a) ?? 0) + 1);
      for (const b of files.slice(i + 1)) {
        const key = `${a}\t${b}`;
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    });
  }
  return [...shared].map(([key, together]) => {
    const [a, b] = key.split("\t");
    const [ofA, ofB] = [a, b].map(file => together / changes.get(file)!);
    return { a, b, together, ofA, ofB };
  });
}
```

`ofA` is the share of the commits to `a` that also changed `b`. To get the
input, run `git log --no-merges --name-only --format=%x00`. Split the output on
the zero byte, then on lines, and drop the empty lines.

### What the studies found

The broad claim that coupled code has more faults has support, with limits.

| Study                        | Looked at                               | Found                                                                                            |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Cataldo and others[^cataldo] | Two industrial projects, 154 developers | Co-change links explained field faults in files much better than syntactic ones such as calls    |
| D'Ambros and others[^dam]    | Three open-source Java systems          | Over all bugs, co-change tracked defects better than code metrics, but worse than change counts  |
| MacCormack, Sturtevant[^mac] | Two large systems from two firms        | Highly coupled files had more defect work, after controls for size and complexity                |
| El Emam and others[^emam]    | Field faults in one large C++ framework | Class metrics, including coupling ones, lost their link to faults once class size was controlled |

All four are correlations on a few systems, so none shows that removing a
dependency removes a fault. The last row is the warning to remember. Big classes
have more of everything, including faults and connections, so a metric can look
predictive while it only measures size. In the MacCormack study, the models also
left most of the variation in defects unexplained[^mac].

## Trade-offs

Zero coupling is impossible, because modules that never interact do not form a
system. You choose which changes to make cheap.

| Move                             | Buys                             | Costs                                              |
| -------------------------------- | -------------------------------- | -------------------------------------------------- |
| Share one function or library    | One place to change the fact     | Every caller now changes when it changes           |
| Keep two copies                  | Each side changes alone          | A fix can reach one copy and miss the other        |
| Hide a decision behind a module  | Callers survive its change       | A layer to design, and a wrong guess about changes |
| Add an interface for later needs | A new case may slot in           | Complexity now, for a need that may never come     |
| Replace calls with events        | The sender knows no receivers    | The flow is harder to follow                       |
| Split into services              | Teams can deploy alone, if loose | A network, and contracts you cannot change at once |

If the services still have to deploy together, you pay for both and get a
[distributed monolith](../architecture/microservices.md#the-distributed-monolith).

Some guidance for choosing:

- **Look at distance.** The farther apart two sides are, the weaker the
  connection should be[^connascence]. A shared type within one package is fine.
  Across two teams, prefer a small, versioned contract.
- **Look at direction.** A policy that imports a database driver changes when
  the driver does.
  [Dependency inversion](../architecture/layered-and-clean-architecture.md#dependency-inversion)
  turns that arrow around.
- **Look at likelihood.** Hide decisions that have changed before or that you
  can name a reason to change. A hidden decision that never changes repays
  nothing.

At the scale of a whole system, the same ideas become
[module boundaries](../architecture/modular-monolith.md#module-boundaries) that
a build can enforce.

## Worked example

**The situation.** An online shop's team says that tax changes "always break
something". All numbers here are givens of the exercise, covering six months of
one repository. Your job is to find the coupling and decide what to do.

**Step 1 — Count, and filter.** One commit reformatted 300 files. It would link
every file to every other, so the script drops commits above 100 files. D'Ambros
and others applied the same kind of limit to classes[^dam].

**Step 2 — Read both directions.** The script
`scripts/experiments/coupling-and-cohesion.ts` gives these pairs:

| Pair                                   | Together | Share of first | Share of second |
| -------------------------------------- | -------- | -------------- | --------------- |
| `tax.ts` (20) and `pdf.ts` (25)        | 16       | 80%            | 64%             |
| `tax.ts` (20) and `total.ts` (30)      | 6        | 30%            | 20%             |
| `total.ts` (30) and `money.ts` (4)     | 2        | 7%             | 50%             |
| `check-age.ts` (5), `check-qty.ts` (7) | 0        | 0%             | 0%              |

The number in brackets is how many commits changed the file. A high share of a
rarely changed file means little, so `money.ts` with 2 of 4 is weak evidence.

**Step 3 — Explain the strong pair.** `pdf.ts` does not import `tax.ts`, yet 16
of the 20 tax commits also edited it. You read a few of those commits and find
that both compute the sales tax (VAT) line, each with its own rounding. That is
one fact in two places, the case DRY is about.

**Step 4 — Move the knowledge.** The pricing module computes the tax lines,
rounding included, and the PDF code only prints them. Invoices now import a type
from pricing. That link is weaker than before, because the two sides agree on a
type and no longer on an algorithm.

**Step 5 — Leave the rest.** `total.ts` already calls the tax code, and 30% of
tax commits changing it is unsurprising for a caller. The two validators look
alike but never changed together, so they stay separate.

**Step 6 — Check later.** After a few months, run the count again on the new
commits only. If `pdf.ts` still follows `tax.ts`, something is still shared.

**What it did not solve.** The log shows that files moved together, not why. A
team that squashes a whole feature into one commit inflates the counts, and a
change spread over two repositories does not appear at all. Old history also
keeps a repaired link alive, so choose the time window on purpose. To rank which
of these places to fix first, see
[where technical debt hurts](./technical-debt.md#finding-where-it-hurts).

**The result.** One shared fact now has one home, two look-alikes stay apart,
and you have a number to check next quarter.

## In an interview

**Bring it up when** you are asked to review a design, to split a system, or to
explain why a codebase is hard to change.

**Say it in one breath:** "I'd check what a likely change touches. Each module
should hide one decision. Then I'd compare that with what changes together in
the commit history."

**Then name the cost.** Every boundary is a bet about which changes will come,
and a wrong bet makes those changes dearer.

**Expect these follow-ups:**

- How would you find hidden coupling in a system you do not know?
- Do coupling metrics predict bugs? (Some studies say yes. Control for size, and
  treat it as correlation.)
- When is tight coupling fine? (Inside one module, where both sides change
  together anyway.)

## Self-check

<details>
<summary>Two functions have identical bodies. When is it wrong to merge them?</summary>

When they express different knowledge that only happens to match today. A change
to one rule would then force a parameter or a branch into the shared function.

</details>

<details>
<summary>Module A writes a queue message and module B parses it by field position. Neither imports the other. Are they coupled?</summary>

Yes. Both must agree on the order of the fields, which is connascence of
position. Named fields weaken it to agreement on names.

</details>

<details>
<summary>A tool shows that classes with high coupling have more bugs. What do you check first?</summary>

Class size. Larger classes tend to have both more connections and more faults,
and in one study the link disappeared once size was controlled.

</details>

## Related

- [The SOLID Principles](./solid-principles.md) — rules for classes that apply
  these two ideas.
- [Refactoring](./refactoring.md) — how to move a decision to a new home without
  changing behavior.
- [Technical Debt](./technical-debt.md) — how to choose which tangle to pay for
  first.
- [Modular Monolith](../architecture/modular-monolith.md) — boundaries across a
  whole application, and how a build enforces them.
- [Domain-Driven Design](../architecture/domain-driven-design.md) — finding cuts
  that follow the business.

## Sources

[^yc]:
    Yourdon, Constantine. "Structured Design: Fundamentals of a Discipline of
    Computer Program and Systems Design." 2nd edition, Yourdon Press, 1978.
    Preface and chapters 6 and 7.
    <https://vtda.org/books/Computing/Programming/StructuredDesign_EdwardYourdonLarryConstantine.pdf>

[^ous-complexity]:
    Ousterhout, John. "The Nature of Complexity." CS 190 lecture notes, Stanford
    University, 2018.
    <https://web.stanford.edu/~ouster/cgi-bin/cs190-winter18/lecture.php?topic=complexity>

[^ous]:
    Ousterhout, John. "Modular Design." CS 190 lecture notes, Stanford
    University, 2018.
    <https://web.stanford.edu/~ouster/cgi-bin/cs190-winter18/lecture.php?topic=modularDesign>

[^connascence]:
    connascence.io contributors. "Connascence," with its About page and its
    pages on each form and on strength, degree and locality. Accessed
    December 2026. <https://connascence.io/>

[^parnas]:
    Parnas, D. L. "On the Criteria To Be Used in Decomposing Systems into
    Modules." Communications of the ACM 15(12), 1972.
    <https://wstomv.win.tue.nl/edu/2ip30/references/criteria_for_modularization.pdf>

[^debate]:
    Ousterhout, John and Robert C. Martin. "A Philosophy of Software Design vs
    Clean Code." Written discussion, September 2024 to February 2025.
    <https://github.com/johnousterhout/aposd-vs-clean-code>

[^dry]:
    Thomas, Hunt. "The Evils of Duplication," extract from The Pragmatic
    Programmer, 20th Anniversary Edition, 2020.
    <https://media.pragprog.com/titles/tpp20/dry.pdf>

[^metz]:
    Metz, Sandi. "The Wrong Abstraction." 2016.
    <https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction>

[^juergens]:
    Juergens, Deissenboeck, Hummel, Wagner. "Do Code Clones Matter?" ICSE 2009.
    <https://arxiv.org/abs/1701.05472>

[^rahman]:
    Rahman, Bird, Devanbu. "Clones: What is that Smell?" MSR 2010.
    <https://cabird.com/pdfs/rahman2010cws.pdf>

[^tornhill]:
    Tornhill, Adam. "Software (r)Evolution, Part 3." CodeScene blog, 2016.
    <https://codescene.com/blog/software-revolution-part3>

[^yagni]:
    Fowler, Martin. "Yagni." martinfowler.com, 2015.
    <https://martinfowler.com/bliki/Yagni.html>

[^cataldo]:
    Cataldo, Mockus, Roberts, Herbsleb. "Software Dependencies, Work
    Dependencies, and Their Impact on Failures." IEEE Transactions on Software
    Engineering 35(6), 2009.
    <https://herbsleb.org/web-pubs/pdfs/cataldo-software-2009.pdf>

[^dam]:
    D'Ambros, Lanza, Robbes. "On the Relationship Between Change Coupling and
    Software Defects." WCRE 2009.
    <https://marcodambros.gitlab.io/publications/wcre09a.pdf>

[^mac]:
    MacCormack, Sturtevant. "Technical Debt and System Architecture: The Impact
    of Coupling on Defect-related Activity." Journal of Systems and
    Software, 2016.
    <https://www.hbs.edu/ris/Publication%20Files/2016-JSS%20Technical%20Debt_d793c712-5160-4aa9-8761-781b444cc75f.pdf>

[^emam]:
    El Emam, Benlarbi, Goel. "The Confounding Effect of Class Size on the
    Validity of Object-oriented Metrics." National Research Council Canada,
    ERB-1062, 1999.
    <https://ehealthinformation.ca/web/default/files/wp-files/1062.pdf>
