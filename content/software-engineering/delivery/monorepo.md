---
title: One Repository or Many
summary:
  Where the repository boundaries go decides how a change reaches the code that
  depends on it, in one commit or through a chain of releases.
type: concept
status: reviewed
tags: [monorepo, version-control, dependency-management, build-systems]
last-verified: 2026-12-30
aliases: [monorepo, polyrepo, repository structure]
terms:
  Atomic change across projects: "#one-repository"
  Diamond dependency: "#many-repositories"
  Affected-target detection: "#what-a-large-repository-needs"
  Code owners: "#what-a-large-repository-needs"
  Build graph: "#what-a-large-repository-needs"
  Remote cache: "#what-a-large-repository-needs"
  Partial clone: "#what-a-large-repository-needs"
  Sparse checkout: "#what-a-large-repository-needs"
  Semantic versioning: "#versions-inside-and-outside"
  One-version rule: "#versions-inside-and-outside"
requires:
  - ./continuous-integration.md
---

# One Repository or Many

## TL;DR

- A _monorepo_ holds many projects in one repository, and a _polyrepo_ setup
  gives each project its own. This choice is about source code, so it does not
  decide how many programs you deploy.
- One repository lets one commit change a library and everyone who calls it.
  Many repositories turn the same change into a chain of releases and updates.
- A large repository needs tools that fetch only part of it and rebuild only
  what a change can affect. Without them, every change pays for the whole
  repository.
- Between repositories, version numbers carry the promise "this will not break
  you". Studies of Java and JavaScript packages show the promise is often kept,
  and broken often enough that you still need tests.
- Put code that changes together in one place. Split where teams release on
  their own or where access rules differ.

## Why it matters

Say three services use the same small library for money amounts. You find a bug
in how it rounds, and the fix changes a function's signature.

If all four live in one repository, you edit the library and its three callers
in one pull request. The tests run against the new code everywhere, and the
change lands whole or not at all.

If they live in four repositories, you change the library, publish a new
version, and open a pull request in each service to adopt it. Until the last one
merges, two versions of your rounding rule run at the same time. One service can
charge 10.01 for an order that another service shows as 10.00. Nothing tells you
when the last one is done.

The second setup has its own strengths. Each service takes the new version when
its team is ready, so a mistake in the library does not reach everyone at once.
That is the trade you are making, and it is hard to reverse once tools and
habits grow around it.

## How it works

### What the repository boundary decides

A repository is the unit that version control records as one history. So the
boundary decides three things:

- **What one commit can change.** A commit cannot span two repositories.
- **What a build can see.** Inside a repository, a project reads its neighbor's
  source. Across repositories, it usually reads a published _package_, which is
  a built copy with a version number.
- **Who gets access.** Permissions are commonly set per repository.

The boundary does not decide your architecture. A monorepo can hold fifty
[microservices](../architecture/microservices.md) that
[deploy independently](../architecture/microservices.md#independent-deployability).
One repository can also hold a single
[modular monolith](../architecture/modular-monolith.md). Google's engineers make
the same point about their own repository: it "in no way implies monolithic
software design"[^potvin].

### One repository

In the usual monorepo, projects depend on each other's source at its current
state. There is no internal version to pick. This pairs naturally with
[trunk-based development](./trunk-based-development.md), where everyone merges
into one shared branch often.

The main gain is the _atomic change across projects_. One commit renames a
function and updates every caller, so no revision of the repository holds a
half-done rename. A second gain is visibility, because anyone can search for who
calls a function before changing it.

Google researchers published a study of this in 2018. They surveyed 1,902
randomly chosen Google engineers, and 869 answered. Of those, 379 had also
worked at a company with many repositories. In that group, 326 preferred
Google's codebase to their earlier one[^jaspan]. Seeing all the code and
managing dependencies easily were leading reasons.

That comparison mixes the repository with Google's tools. So the survey also
asked about the same code and tools, split into many repositories. Of the 379,
294 preferred one, 26 preferred many, and 52 had no preference. The paper does
not account for the other 7. Many repositories offered stable dependencies and
more freedom to pick tools[^jaspan]. These are opinions of people at one company
with unusual internal tools.

One commit changes the source atomically. It does not change what is _running_
atomically. A service and its client still deploy at different times. If one
commit renames the field `total` to `amount` in both, the service may deploy at
10:00 and the client at 10:20. For those 20 minutes, the old client looks for
`total` in answers that carry only `amount`. So a message between them must
still work with the old and the new version. That calls for a
[staged change](../../system-design/core-concepts/data-modeling.md#schema-evolution),
with or without a monorepo.

### Many repositories

Here each repository builds, tests, and releases on its own. A shared library
reaches its users as a package. Each user chooses when to move to a new version,
which gives teams independence and makes changes travel slowly.

The classic problem is the _diamond dependency_. Your program uses two
libraries, and both use a third. If the two need incompatible versions of the
third, some tools cannot build the program at all. Others include both copies,
and then their types may not match. Rust, for example, treats a type from one
copy as different from the type with the same name in the other[^cargo].

```mermaid
flowchart TD
    accTitle: A diamond dependency
    accDescr: The web app uses the http and ui libraries. The http library needs core version 1 and the ui library needs core version 2, so one copy of core cannot satisfy both.
    W[web app] --> H[http library]
    W --> U[ui library]
    H -->|needs core 1.x| C[core library]
    U -->|needs core 2.x| C
```

_Figure: The app never chose core, yet where only one copy is allowed, it cannot
build until both libraries agree on a version._

The trouble can start with a small upgrade. The web team wants a fix in `ui`,
and the release that has it moved to `core` 2.x. `http` still needs 1.x, so the
web team now waits for the owners of `http`. A tool that includes both copies
does not always help. The build can still fail where the app takes a `core`
value from `http` and hands it to `ui`.

A monorepo where everyone builds from the same source avoids this for internal
code[^potvin]. Many repositories can avoid it too, but only if every team keeps
up with new versions.

Changes across repositories need a way to check that the two sides still agree.
[Contract testing](../testing/contract-testing.md) does that for services that
talk over a network.

### What a large repository needs

A small monorepo needs nothing special. As it grows, a plain clone gets slow and
"build and test everything" stops fitting in a
[pipeline](./continuous-integration.md#keeping-it-fast). The answers fall into
three groups.

#### Fetch only what you use

A _partial clone_ is a Git clone that leaves out some objects, usually file
contents. The commit history still arrives, and Git downloads a missing file
when a command needs it, so you have to be online at that moment[^git-large]. A
_sparse checkout_ is different, because it limits which files appear in your
working folder, usually by directory[^git-large]. By itself it saves no
download, so the two are often combined. As of December 2026, Git's
documentation still marks the `sparse-checkout` command as
experimental[^git-large].

The very largest repositories went further, with a _virtual file system_. It
makes every file look present and downloads one when a program first opens it.
Microsoft built one to move the Windows code into a single Git repository of
about 3.5 million files and 300 GB. In May 2017, about 3,500 of roughly 4,000
Windows engineers worked there. The code had been spread over more than 40
repositories in an older system[^harry]. Microsoft now recommends its successor,
Scalar, for new setups. Scalar is part of Git, and by default it combines a
partial clone with a sparse checkout[^scalar].

Meta built its own source control client, Sapling. In November 2022, Meta said
its internal repository had tens of millions of files and commits. A virtual
file system and shared _sparse profiles_ keep each engineer's copy small. A
profile is a list of what to check out, stored in the repository[^sapling].

Google does not use Git for its main repository[^swe16]. Its own system, Piper,
held about 2 billion lines of code in January 2015. Most developers used a
cloud-backed workspace that stored only the files they had changed[^potvin].

#### Build only what changed

A _build graph_ records every build target (a library, a binary, a test suite)
and what each one depends on. _Affected-target detection_ walks that graph
backwards from the changed files. A target needs work only if it changed or
depends on something that did.

```ts
// uses.get("web") lists what web depends on directly.
function affected(uses: Map<string, string[]>, changed: string): Set<string> {
  const hit = new Set([changed]);
  // A Set also visits the items you add while you loop over it.
  for (const target of hit) {
    for (const [user, deps] of uses) {
      if (deps.includes(target)) hit.add(user);
    }
  }
  return hit;
}
```

In the diamond above, a change to `core` marks `http` and `ui`, and through them
the web app, so all four need work. A change to `ui` marks only `ui` and the web
app.

A _remote cache_ adds a second saving. Each build step is named by a
[hash](../../system-design/networking-and-security/hashing-encoding-encryption.md#cryptographic-hash-functions)
of its inputs: source files, command, and settings. Before running a step, the
tool asks a shared server whether anyone already ran one with that hash. If so,
it downloads the output.

```mermaid
sequenceDiagram
    accTitle: A build step with a remote cache
    accDescr: The build hashes the inputs of a step and asks the cache. On a hit it downloads the output, and on a miss it runs the step and uploads the result.
    participant B as Build
    participant C as Remote cache
    B->>B: hash the inputs
    B->>C: any result for this hash?
    alt hit
        C-->>B: the stored output
    else miss
        C-->>B: nothing
        B->>B: run the step
        B->>C: store the output
    end
```

_Figure: The cache is only as correct as the list of inputs. An input that the
hash leaves out can return a wrong result._

CI takes the lower path first: it finds nothing, runs the tests of `ui`, and
stores the output. Later, Elif builds the same commit on her laptop. Her inputs
give the same hash, so she gets that output without running a test. When she
edits one file of `ui`, the hash is new, and only the steps that read the
changed file or its results run again.

Bazel works this way for many languages. It keeps a map from each action's hash
to its result, plus a store of output files named by their contents. Its
documentation warns that it does not track tools outside the workspace. Two
machines with different system compilers can then share a result
wrongly[^bazel]. It also suggests that you may let only CI write to the
cache[^bazel], because whoever can write can put a bad output in everyone's
build.

Turborepo does a similar job for JavaScript and TypeScript projects. It hashes a
task's inputs, restores outputs from a local or remote cache, and assumes tasks
are deterministic. Its `--affected` flag selects changed packages and the ones
that depend on them. In a clone without enough history, it treats every package
as changed[^turbo].

#### Keep ownership clear

When everyone can edit everything, someone must still decide what gets in. _Code
owners_ are the people or teams named for a directory, whose approval a change
there needs. Google keeps an owners list per directory[^potvin]. GitHub reads a
`CODEOWNERS` file, and administrators can require the owners'
approval[^codeowners].

Easy reuse also creates easy dependencies. Google reports unnecessary
dependencies as a real cost of its model. In 2011 it made new interfaces private
by default, so a team had to open one on purpose[^potvin].

### Versions inside and outside

Across a repository boundary, a consumer cannot test against your next commit.
It has to guess from the version number whether an update is safe. _Semantic
versioning_ gives the number `MAJOR.MINOR.PATCH` a meaning[^semver]:

| Part    | Raise it when you                  | A consumer expects |
| ------- | ---------------------------------- | ------------------ |
| `MAJOR` | make an incompatible API change    | to change code     |
| `MINOR` | add something, compatibly          | no change          |
| `PATCH` | fix a bug without breaking callers | no change          |

The promise covers the _public API_ you declare. Before `1.0.0`, anything may
change[^semver].

The number is a claim that a person makes, so researchers have checked it:

- **Java.** Ochoa and colleagues analyzed 119,879 library upgrades from Maven
  Central, with data up to 2018. They found that 20.1% of minor and patch
  releases still broke the API. The share fell from 67.7% in 2005 to 16.0%
  in 2018. Counting releases of every kind, an upgrade would break 7.9% of
  client projects[^ochoa]. The tool compared compiled code, so it did not catch
  changes in behavior.
- **JavaScript.** Venturini and colleagues ran the tests of 384 sampled npm
  packages from GitHub, with releases up to 2020. In 11.7% of them, a minor or
  patch update of a dependency broke the build or the tests at least once. Patch
  releases caused such breaks about as often as minor releases did[^venturini].

The two studies use different methods and samples, so you cannot compare their
percentages. In both, breaks hit a minority, and a version number is still not a
test.

So a project records the exact versions it tested in a
_[lock file](../../system-design/security/software-supply-chain.md#pinning-and-updating)_.
npm's `package-lock.json` describes the exact tree of installed packages. Once
you commit it, teammates and CI install the same versions[^npm-lock]. A version
range says what you would accept, and the lock file says what you got. npm does
not publish a library's lock file with it, so the library's users resolve
versions again[^npm-lock].

Under a _one-version rule_, the repository offers exactly one version of each
dependency, including third-party libraries, so no team can choose another.
Google's book on its practices calls such rules surprisingly important, and says
Google's own is not absolute[^swe16]. The price is that an upgrade has to work
for every user at once, which can delay a team that needs the new version today.

### Choosing

Ask what changes together, and who works with whom, since
[Conway's law](../architecture/microservices.md#conways-law) applies to the
tools you share as well.

| Lean toward one repository when         | Lean toward many when                    |
| --------------------------------------- | ---------------------------------------- |
| Changes often span projects             | Projects rarely change together          |
| The same people can see all the code    | Law or contracts require separate access |
| Someone owns the build tools            | Nobody has time to run them              |
| You can update all callers of a library | Outside users pick their own versions    |

When the rows point both ways, settle access and tools first. A legal need for
separate access can decide the matter alone. If nobody will run the build tools,
one repository gets slower with every project that joins. When neither is a
problem, let the first row decide.

Google's own book says one repository is not the right answer for
everyone[^swe16].

You can also move later:

- **Joining.** Rewrite each repository so its files sit under its own directory,
  then merge the histories. The `git filter-repo` tool can do the rewrite and
  rename tags to avoid clashes[^filter-repo].
- **Splitting.** Keep only one directory's history, and publish what the other
  projects still need as packages. The same tool does this[^filter-repo].

A history rewrite gives commits new IDs. `git filter-repo` updates the IDs that
commit messages mention[^filter-repo], but links from issues and documents stop
matching. The harder work is outside Git: CI settings, permissions, open pull
requests, and release scripts. Move one project first, and keep the old
repository read-only, so that nobody commits to both.

## Trade-offs

| Concern                    | One repository                       | Many repositories                      |
| -------------------------- | ------------------------------------ | -------------------------------------- |
| Change that spans projects | One commit                           | A chain of releases and updates        |
| Internal versions          | None to choose                       | Each consumer chooses                  |
| A bad library change       | Reaches all users at the next build  | Reaches each user when it upgrades     |
| Build and clone cost       | Grows unless tools limit it          | Small per repository                   |
| Access control             | Fine-grained rules need extra work   | Per repository, by default             |
| Tool choice                | Pressure toward one toolchain        | Each team decides                      |
| Finding callers            | Search one place                     | Search many, or keep an index          |
| CI reliability             | A broken shared branch blocks others | A broken branch affects one repository |

There are middle paths. A company can run a few repositories, each holding the
projects that change together. Tools can also stitch separate repositories into
one view, which Google's book calls a virtual monorepo. In 2020, its author had
not seen any tool do this particularly smoothly[^swe16].

## Worked example

**The situation.** A team owns six packages. `core` is a library. `http` and
`ui` are libraries that use it. `jobs`, `api`, and `web` are programs: `jobs`
uses `core`, `api` uses `http`, and `web` uses `http` and `ui`. A function in
`core` must change in a way that breaks its callers. As givens of the exercise,
each pull request waits 60 minutes for
[review](../working-in-a-team/code-review.md#waiting). CI takes 4, 6, 8, 7, 10,
and 14 minutes for `core`, `http`, `ui`, `jobs`, `api`, and `web`.

**Step 1 — Find what is affected.** Walk the graph backwards from `core`. All
five other packages depend on it, directly or through another, so all six need a
build and tests.

**Step 2 — Count the one-repository path.** One pull request edits `core` and
its callers. CI can build `http`, `ui`, and `jobs` side by side after `core`.
The slowest chain is `core`, `ui`, `web`: 4 + 8 + 14 = 26 minutes. With the
review, the change is done in 86 minutes. CI spends 49 machine minutes in total.

**Step 3 — Count the many-repository path.** Assume the best case: each owner
reacts at once, and reviews of unrelated repositories run side by side.

1. `core` is reviewed, tested, and published as a new major version: 64 minutes.
2. `http`, `ui`, and `jobs` each update. The two libraries are published when
   their own review and CI finish: `http` at 130 minutes and `ui` at 132.
3. `api` then updates to the new `http`. `web` needs both libraries, so it
   starts at 132 and finishes last, at 132 + 74 = 206 minutes.

That is six pull requests and three releases for the same 49 minutes of CI. One
given favors the single repository. Its one pull request waits 60 minutes,
although several owners may have to approve it. If that review took 180 minutes,
both paths would finish at 206. The many-repository path also assumes instant
reactions, and real owners have other work.

```figure
name: repo-ripple
alt:
  A dependency graph of six packages. Choosing a changed package marks the
  packages that must follow, and a table compares pull requests, releases, CI
  minutes and waiting time for one repository and for many.
changed: core
guide:
  - "**Boxes** are packages. An arrow points from a package to the one it uses.
    The durations are invented."
  - "**A dashed thick outline and `changed`** mark the package you edit."
  - "**A thick outline and `must follow`** mark every package that depends on
    it, so it needs a new build."
  - "**`rebuilt too`** appears when the one repository has no build graph, and
    CI builds packages the change cannot affect."
  - "**Minutes until done** includes 60 minutes of review per pull request. The
    model lets unrelated work run side by side."
  - "Choose **core**, then **web**. The gap closes, because nothing uses `web`.
    Then turn the build graph off and watch the one repository lose."
```

_Figure: The computing work can be equal while the waiting differs, because
releases must happen in dependency order._

**Step 4 — Use the cache on the second run.** A reviewer asks for a fix inside
`web` alone. The inputs of the other five packages have the same hashes as
before, so their results come from the remote cache. CI runs 14 minutes of work
instead of 49.

**Step 5 — Set the rules.** Name code owners for each of the six packages. The
`core` pull request now needs approval from the owners of each directory it
touches, so keep the edits to callers small and mechanical.

**Step 6 — Check what one commit did not solve.** `api` and `web` call each
other over the network in production and deploy at different times. If the
change to `core` alters a message they exchange, ship it in three steps. First
accept both forms on both sides, then send the new one, and remove the old one
last. A [feature flag](./feature-flags.md) can control when the new path turns
on.

**The result.** With a build graph, a cache, and owners, one pull request
replaces six and finishes in 86 minutes instead of 206 in this model. The team
now has a build system to maintain, which is what it paid for that gain.

## In an interview

**Bring it up when** someone asks how teams share code or release a shared
library. It also fits when the pipeline got slow as the codebase grew.

**Say it in one breath:** "A monorepo is about where the source lives, not how I
deploy. I choose it when projects change together and we can fund the build
tools. Otherwise I split, version the interfaces, and lock dependencies."

**Then name the cost you are accepting.** One repository needs affected-target
detection, caching, and ownership rules as it grows. Many repositories make
cross-project changes slow and let old versions linger.

**Expect these follow-ups:**

- How does CI know what to test? (The build graph, walked backwards from the
  changed files.)
- How would you make a breaking change to a library used by 40 services?
- Can a monorepo still have independent deployments?
- Two dependencies need different versions of a third. What do you do?

## Self-check

<details>
<summary>Does a monorepo force you to deploy everything together?</summary>

No. The repository decides where source lives. Each program in it can have its
own pipeline and release schedule. For the same reason, one commit does not
update all running programs at once.

</details>

<details>
<summary>In the graph above, what must be rebuilt after a change to <code>http</code>?</summary>

`http`, `api`, and `web`, because the last two depend on `http`. `core` is below
it, and `ui` and `jobs` do not use it, so their cached results stay valid.

</details>

<details>
<summary>A library releases a patch version. Why can your build still break?</summary>

The version number states the author's intent, and authors make mistakes.
Studies of Maven and npm packages found breaking changes in minor and patch
releases. A committed lock file keeps you on the tested version until you choose
to update and run your tests.

</details>

<details>
<summary>What can go wrong with a remote cache?</summary>

The hash may miss an input, such as the version of a system compiler. Two
different builds then share one name, and one gets the other's output. Anyone
who can write to the cache can also place a bad output there.

</details>

## Related

- [Continuous Integration and Delivery](./continuous-integration.md) — the
  pipeline that build graphs and caches keep fast.
- [Trunk-Based Development](./trunk-based-development.md) — the branching habit
  that large monorepos rely on.
- [Feature Flags](./feature-flags.md) — turning a change on after its code has
  merged.
- [Microservices](../architecture/microservices.md) — the deployment choice that
  people often confuse with this one.
- [Modular Monolith](../architecture/modular-monolith.md) — boundaries between
  modules inside one codebase.
- [Contract Testing](../testing/contract-testing.md) — checking that two sides
  still agree when they release apart.
- [Data Modeling](../../system-design/core-concepts/data-modeling.md#schema-evolution)
  — the staged change that running systems need even after an atomic commit.

## Sources

[^potvin]:
    Potvin, Levenberg. "Why Google Stores Billions of Lines of Code in a Single
    Repository." Communications of the ACM, 2016.
    <https://cacm.acm.org/research/why-google-stores-billions-of-lines-of-code-in-a-single-repository/>

[^jaspan]:
    Jaspan, Jorde, Knight, Sadowski, Smith, Winter, Murphy-Hill. "Advantages and
    Disadvantages of a Monolithic Repository: A Case Study at Google." ICSE
    SEIP 2018.
    <https://storage.googleapis.com/gweb-research2023-media/pubtools/4479.pdf>

[^swe16]:
    Winters. "Version Control and Branch Management." Software Engineering at
    Google, chapter 16, O'Reilly, 2020.
    <https://abseil.io/resources/swe-book/html/ch16.html>

[^harry]:
    Harry. "The largest Git repo on the planet." Microsoft, 2017.
    <https://devblogs.microsoft.com/bharry/the-largest-git-repo-on-the-planet/>

[^scalar]:
    Microsoft. "VFS for Git" README, and Git project, "scalar" documentation.
    Accessed December 2026. <https://github.com/microsoft/VFSForGit>,
    <https://git-scm.com/docs/scalar>

[^sapling]:
    Meta. "Sapling: Source control that's user-friendly and scalable."
    Engineering at Meta, 2022.
    <https://engineering.fb.com/2022/11/15/open-source/sapling-source-control-scalable/>

[^git-large]:
    Git project. "partial-clone" and "git-sparse-checkout" documentation.
    Accessed December 2026. <https://git-scm.com/docs/partial-clone>,
    <https://git-scm.com/docs/git-sparse-checkout>

[^cargo]:
    Rust project. "Dependency Resolution." The Cargo Book. Accessed
    December 2026. <https://doc.rust-lang.org/cargo/reference/resolver.html>

[^bazel]:
    Bazel. "Remote Caching." Accessed December 2026.
    <https://bazel.build/remote/caching>

[^turbo]:
    Turborepo. "Caching" and "run" reference. Accessed December 2026.
    <https://turborepo.dev/docs/crafting-your-repository/caching>,
    <https://turborepo.dev/docs/reference/run>

[^codeowners]:
    GitHub. "About code owners." Accessed December 2026.
    <https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners>

[^semver]:
    Preston-Werner. "Semantic Versioning 2.0.0." <https://semver.org/> Accessed
    December 2026.

[^ochoa]:
    Ochoa, Degueule, Falleri, Vinju. "Breaking Bad? Semantic Versioning and
    Impact of Breaking Changes in Maven Central." Empirical Software
    Engineering, 2022. <https://arxiv.org/pdf/2110.07889>

[^venturini]:
    Venturini, Cogo, Polato, Gerosa, Wiese. "I depended on you and you broke me:
    An empirical study of manifesting breaking changes in client packages." ACM
    Transactions on Software Engineering and Methodology, 2023.
    <https://arxiv.org/pdf/2301.04563>

[^npm-lock]:
    npm. "package-lock.json." Accessed December 2026.
    <https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json>

[^filter-repo]:
    Newren and contributors. "git-filter-repo" README. Accessed December 2026.
    <https://github.com/newren/git-filter-repo>
