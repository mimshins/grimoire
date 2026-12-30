---
title: Software Supply Chain
summary:
  Much of what you ship was written and built by others, so you control which
  versions get in, know what you shipped, and check where it was built.
type: concept
status: reviewed
tags: [security, deployment]
last-verified: 2026-12-30
aliases: [supply chain security, supply chain attack]
terms:
  Transitive dependency: "#code-you-did-not-write"
  Typosquatting: "#how-attacks-arrive"
  Dependency confusion: "#how-attacks-arrive"
  Lock file: "#pinning-and-updating"
  Dependency cooldown: "#pinning-and-updating"
  SBOM: "#knowing-what-you-ship"
  Build provenance: "#proving-where-it-was-built"
  SLSA: "#proving-where-it-was-built"
  Artifact signing: "#proving-where-it-was-built"
  Trusted publishing: "#proving-where-it-was-built"
requires:
  - ./secrets-management.md
---

# Software Supply Chain

## TL;DR

- Your _software supply chain_ is everything that turns other people's code into
  your running program. That means libraries, build tools, the build server and
  the registry you download from.
- An attack puts bad code anywhere on that path. An honest mistake in a library,
  such as Log4Shell, travels the same path.
- A **lock file** fixes which versions a build takes. A **waiting period**
  before new versions and blocked **install scripts** stop many short-lived
  attacks.
- An **SBOM** tells you what you shipped. **Provenance** tells you where it was
  built. Neither says the code is safe.
- The build pipeline holds the right to publish, so treat it as production.

## Why it matters

Your service may have a few dozen libraries that you chose, and each of those
chose more. You
[review](../../software-engineering/working-in-a-team/code-review.md) your own
code, but you rarely read theirs, and their code runs with the same rights as
yours.

Four incidents show four different ways that this goes wrong.

| Incident                   | What happened                                                                                    | What it teaches                                |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Log4Shell, 2021            | A logging library let text in a log message load and run code from a remote server[^apache]      | An honest library can carry a flaw             |
| SolarWinds, disclosed 2020 | Malware in the build environment swapped a source file while the product compiled[^sunspot]      | Clean source does not mean a clean binary      |
| xz, 2024                   | A backdoor entered a compression library, partly only in its release archives[^freund]           | A trusted release channel can be the attacker  |
| TanStack, 2026             | A worm published 84 bad versions of 42 npm packages through the real release workflow[^tanstack] | The right publisher identity can ship bad code |

No single defense covers all four, so the useful skill is to know which one
stops which.

## How it works

### Code you did not write

A _dependency_ is code that your program needs and somebody else publishes. A
**direct dependency** is one that you name. A **transitive dependency** is one
that your dependencies name, at any depth. A _registry_ is the public server
that stores published versions, such as npm, PyPI or Maven Central.

Much of the exposure hides in transitive code. A study of 3 million Maven
package versions, from the Java ecosystem, found about 1.1 million that depend
on a vulnerable version. Only 31% of those had the flaw in a direct
dependency[^mir].

The path from that code to your users has several hands on it.

```mermaid
flowchart TD
    accTitle: The path of a dependency into production
    accDescr: A maintainer publishes source to a registry. Your build downloads it, installs it and produces an artifact that runs in production. An attacker can act at each step.
    M["Maintainer's code"] --> P["Maintainer's release job"]
    P --> R["Public registry"]
    R --> C["Your build: choose<br/>and download"]
    C --> I["Install"]
    I --> B["Build the artifact"]
    B --> D["Production"]
```

_Figure: Each arrow is a handover, and each handover can be attacked or
checked._

Place the four incidents on this path, as a customer of each project sees it.
SolarWinds and TanStack were hit at "Maintainer's release job". The source of
SolarWinds was clean, so a review of it would have found nothing. The xz
backdoor also entered on the maintainer's side, partly only in the release
archives. Log4Shell needed no attacker on the path, because the flaw was already
in the maintainer's code.

An _artifact_ is the file that a
[build pipeline](../../software-engineering/delivery/continuous-integration.md#the-pipeline)
produces and you deploy, such as a package or a container image.

### How attacks arrive

An attacker needs their code to enter the path. These are the common doors.

- **A stolen account or token.** The attacker publishes a new version of a real,
  popular package. In March 2026, two malicious versions of the axios HTTP
  client came from its lead maintainer's compromised account[^santos].
- **A maintainer with bad intent.** Somebody who has commit and release rights
  adds the backdoor. The person who found the xz one judged the committer either
  involved or badly compromised, and the second less likely[^freund].
- **A compromised build.** The source is clean, and the machine that compiles it
  is not. SolarWinds is the known case[^sunspot].
- **Typosquatting.** The attacker publishes a name that looks like a popular
  one, and waits for somebody to mistype it. npm says that it detects and blocks
  such names[^npmthreats], which you should count as one layer only.
- **Dependency confusion.** Your build knows a private package name, and the
  attacker publishes the same name in a public registry. An installer that takes
  the public copy then installs the attacker's code. So state which registry
  each private name comes from. npm advises _scoped_ names, such as
  `@your-company/auth`, and says that it cannot detect this attack[^npmthreats].
- **An invented name.** A code assistant suggests a package that does not exist,
  and an attacker registers it. See
  [invented dependencies](../../ai-engineering/agentic-coding/reviewing-agent-code.md#invented-dependencies).

Once inside, the code wants to run. The earliest chance is an **install
script**, a command that a package asks the installer to run. It runs on a
developer's laptop or a build server, where
[credentials](./secrets-management.md#how-secrets-leak) live.

The TanStack worm worked this way. Installing a bad version ran a script that
collected cloud, registry and SSH credentials. It then republished other
packages that the victim maintained[^tanstack]. A _worm_ is malware that spreads
itself like this, without a person aiming each step.

Since npm 12, released in July 2026, npm no longer runs dependency install
scripts unless the project allows each one. It also refuses dependencies fetched
from git or a plain URL unless allowed[^npm12]. Blocking the script does not
make the package safe, because its code still runs when your program imports it.

> [!IMPORTANT]
> A known flaw and a planted backdoor need different defenses. Log4Shell sat in
> real, expected releases. Every gate that checks "is this the genuine version?"
> lets it through.

### Pinning and updating

A version range such as `^2.1.0` means "2.1.0 or a compatible newer one". On
Monday, your build resolves it to `parse-util` 2.1.0. That night an attacker
publishes 2.1.1 with a stolen token. On Tuesday you rebuild the same commit, and
the build picks 2.1.1. Your source did not change, and your program did.

A **lock file** records the exact version of every dependency, direct and
transitive. npm's `package-lock.json` also stores an _integrity hash_ for each
downloaded archive[^npmlock]. A
[hash](../networking-and-security/hashing-encoding-encryption.md#cryptographic-hash-functions)
is a short fingerprint of the bytes, so a changed archive no longer matches.

Commit the file, and make the build pipeline install from it without rewriting
it. Tuesday's rebuild then installs 2.1.0 again. The lock file cannot tell you
whether a version was good when you first recorded it. It only guarantees that
you keep getting the same bytes. If you run an update on Tuesday, it records
2.1.1 as faithfully as it recorded 2.1.0.

So the risk moves to the moment of update. A **dependency cooldown**, or minimum
release age, refuses a version until it has been public for some time. Malicious
releases are often found and removed quickly. A 2026 preprint rebuilt 41
malicious releases from stolen-credential incidents. They stayed online for a
median of 3.1 hours. A one-day wait would have kept out 36 of them, and a
seven-day wait 40[^santos]. So the first day did most of the work, and six more
days kept out only four more.

Read that with care. The preprint has one author, covers one kind of attack and
looks backward at incidents that were caught. A backdoor that nobody notices
outlasts any wait.

The wait also costs you something, because a fix is a new version too. Some
tools therefore treat security fixes differently. As of December 2026, GitHub's
Dependabot waits three days before it opens an ordinary version update, and
opens security updates at once[^dependabot]. pnpm 11 waits one day by default.
Unless you set that value yourself, though, it installs a younger version when
no older one fits the range[^santos]. Check your own tool's default, and write
down who may skip the wait and why.

_Automated updates_ are pull requests that a bot opens when a new version
appears. They keep you close to current, so an urgent fix is a small step. They
also bring new code in faster, which is why the wait, the tests and a reviewer
stay in front of the merge.

### Knowing what you ship

When a flaw like Log4Shell is announced, the first question is "are we
affected?". Searching every repository by hand takes days, and it misses
transitive dependencies and old releases that still run.

A **software bill of materials**, or **SBOM**, is a machine-readable list of the
components inside one release. The two widely used formats are SPDX and
CycloneDX[^sbom]. In July 2026, the US cyber agency CISA and partner agencies
updated the recommended minimum contents. They now ask for transitive
dependencies with no depth limit, a hash for each component, and an explicit
mark for anything unknown[^sbom].

An SBOM is good for lookup, licence checks and answering customers. It blocks
nothing, and it can be wrong or incomplete. Generate one for every release,
store it with the artifact, and match it against new _advisories_, which are
published notices of flaws.

A match does not mean that an attacker can reach the flaw. **Reachability
analysis** follows the calls in your code to see whether the vulnerable function
can run. In the Maven study, only 1.2% of the 1.1 million affected packages had
a call path to the vulnerable code[^mir].

Do not carry that number to your service. The study measured published Java
libraries from 2021 and 2022, not running applications. It also built its call
graphs statically, and such a graph can have edges that never run[^mir]. Static
call graphs can also miss calls that do happen, as a study of 31 Java programs
measured[^sui]. Use reachability to order the work, together with the
[severity score](./threat-modeling.md#ranking-what-you-found), and still upgrade
the rest on a schedule.

### Proving where it was built

A hash proves that bytes did not change. It does not say who made them.
**Artifact signing** adds that: the builder
[signs](../networking-and-security/hashing-encoding-encryption.md#digital-signatures)
the artifact, and you verify the signature before you use it. A valid signature
shows which key or identity signed those bytes. It cannot show that the signer
is honest, or that the signer's machine was clean.

**Build provenance** is a signed statement about how an artifact was made: which
source, which build process and which builder. **Sigstore** is a set of open
tools for this without long-lived keys. The builder proves its identity with a
short-lived token, gets a short-lived certificate, and the signature goes into a
public log that anyone can inspect[^npmprov].

**Trusted publishing** applies the same idea to the upload. You name a CI
workflow to the registry, and that workflow publishes with a short-lived
identity instead of a stored password. npm and PyPI both offer it[^santos]. npm
also adds provenance by itself when the repository and the package are public
and the build runs on GitHub Actions or GitLab[^npmtp]. As of December 2026, a
stored token can still publish on npm until you set the package to disallow
tokens[^npmtp].

**SLSA**, "Supply-chain Levels for Software Artifacts", grades how much you can
trust provenance. In version 1.2, the build track has these levels[^slsa]:

| Level | What the build platform does                               | What it protects against   |
| ----- | ---------------------------------------------------------- | -------------------------- |
| L0    | Nothing is required                                        | Nothing                    |
| L1    | Records how the package was built, and may not sign it     | Mistakes                   |
| L2    | A hosted platform generates and signs the record           | Tampering after the build  |
| L3    | Isolates each run and keeps signing secrets from the build | Tampering during the build |

Version 1.2 also adds a separate track for source code[^slsa]. SolarWinds is the
case for L3, because the change happened during the build[^sunspot].

Provenance helps only if somebody checks it. Decide which repository and which
workflow you expect, and reject anything else. npm itself warns that provenance
does not guarantee the package has no malicious code[^npmprov]. It tells you
where to look.

### The pipeline is a target

The build pipeline reads every dependency, holds secrets and has the right to
publish. That makes it one of the most valuable machines you run.

The TanStack attack chained three weaknesses, and each was needed[^tanstack]:

1. A workflow ran code from an outside pull request with the repository's own
   trust.
2. That code planted files in a _build cache_, saved files that a later run
   reuses. The release run restored them.
3. The planted code read the release job's short-lived identity token from
   memory, and uploaded packages with it.

No password was stolen. Trusted publishing did what it was configured to do,
because the request came from the expected workflow[^tanstack]. So:

- **Never run untrusted code with trusted rights.** Outside pull requests get a
  job without secrets and without write access to anything that a release reads.
- **Give each job the least permission.** Only the publish step needs the right
  to mint a publish token, so put it in its own job.
- **Build releases from a clean cache.**
- **Pin outside build steps by hash.** A CI step from a third party is a
  dependency too. A tag such as `v4` can be moved to other code, and a full
  commit hash cannot[^ghactions]. GitHub now also documents a lock file for
  workflows, which covers the steps that your steps use, and calls it
  stronger[^ghactions].
- **Require a person for the last step.** With npm's _staged publishing_, an
  upload stays hidden until a maintainer approves it with a second factor. npm
  advises it, or trusted publishing, instead of stored tokens[^npm12]. As of
  December 2026, a new trusted publisher on npm only stages by default, so you
  have to allow direct publishing yourself[^npmtp].

## Trade-offs

| Defense             | Stops                                    | Does not stop                        | Cost                                        |
| ------------------- | ---------------------------------------- | ------------------------------------ | ------------------------------------------- |
| Lock file           | Silent version changes, swapped archives | A bad version at the time you update | Updates become deliberate work              |
| Cooldown            | Bad releases that are removed quickly    | Patient or unnoticed backdoors       | Fixes arrive later unless exempted          |
| Install scripts off | Code that runs during install            | Code that runs on import             | Someone approves packages that need a build |
| Provenance check    | Uploads that skip the expected workflow  | A compromised expected workflow      | Policy upkeep, false alarms                 |
| SBOM and alerts     | Nothing, it finds                        | Unknown flaws                        | Storage, and a queue of alerts to judge     |
| Fewer dependencies  | Everything the removed package could do  | Risk in the ones you keep            | You write and maintain that code            |

A provenance rule can reject honest releases too. The preprint tested pnpm's
opt-in rule, which refuses a release with weaker evidence than an earlier one
had. With pnpm 10.29.3, installing the latest version failed for 1.6% of the
popular packages tested. Most of those failures traced to one security fix for
an older version, which a maintainer had published by hand[^santos]. Plan for
exceptions that name one exact version.

Two other choices change where the code comes from. A _private mirror_ is a
registry that you control, so you can block a bad version in one place, but you
have to operate it. _Vendoring_ copies dependency source into your repository,
which makes changes visible in review and updates heavy.

## Failure modes

- **The lock file is ignored.** A pipeline that resolves ranges again gets
  whatever is newest. The symptom is two builds of one commit that differ.
- **The update bot is trusted.** Auto-merge on green tests takes a bad version
  straight in, because tests check your behavior and not the package's intent.
- **Signatures nobody verifies.** Publishing provenance protects no consumer who
  never checks it.
- **Alert overload.** Hundreds of unranked findings hide the one that matters,
  and the team stops reading them.
- **No plan for the day.** After a bad install, removing the package is not
  enough, because credentials that it stole can still work. Treat that machine
  as compromised and [rotate](./secrets-management.md#rotation) every credential
  it could reach[^tanstack].

## In practice

- **The EU Cyber Resilience Act** turns some of this into law. It applies to
  _manufacturers_ of products with digital elements, meaning software and
  hardware offered on the EU market. It entered into force on 10 December
  2024[^cra].
  - Since 11 September 2026, they must report actively exploited vulnerabilities
    and severe incidents, with an early warning within 24 hours of becoming
    aware of them. This covers products already on the market[^cra].
  - From 11 December 2027, the main duties apply. They include handling
    vulnerabilities, in components too, for a stated support period. A product
    that was on the market before that date falls under them only after a
    substantial modification[^cra].
  - Those duties include an SBOM in a machine-readable format that covers at
    least the top-level dependencies[^cra]. That is less than the full list that
    the agency guidance asks for[^sbom].

  Open-source _stewards_, organizations that support such projects, have lighter
  duties and no fines under the Act[^cra]. Ask a lawyer whether your product is
  in scope.

## Worked example

**The situation.** A team runs a payment service in TypeScript. It has 40 direct
and 600 transitive dependencies, and builds run in a hosted pipeline. One person
can give about half a day a week to this work. These are givens of the exercise.
The goal is to shrink the chance of a bad version reaching production, and to
answer "are we affected?" within an hour.

**Step 1 — Fix the versions.** Commit the lock file and fail the build if an
install would change it. This costs almost nothing, and it gives every later
step a stable list.

**Step 2 — Slow down new code.** Set a three-day wait for ordinary updates and
none for security fixes. Keep install scripts off, then approve the few packages
that must compile something.

**Step 3 — Protect the pipeline.** Pin every third-party CI step to a commit
hash. Run outside pull requests without secrets. Move the deploy credential into
a separate job that only runs on the main branch.

**Step 4 — Know the release.** Generate an SBOM in the build, store it beside
the artifact, and match the SBOMs of running releases against new advisories
every day.

**Step 5 — Try the choices.** Before you agree on the list, check what it does
against each kind of attack.

```figure
name: supply-chain-stop
alt:
  A dependency tree of an app with three packages, and four stages a new version
  passes. The reader picks an attack and switches six defenses on, and the figure
  marks the stage that stops the bad version, or shows it reaching production.
guide:
  - "**The tree** shows your app and its packages. The one marked BAD carries the
    attacker's code or the known flaw."
  - "**The four stages** run from top to bottom. A thick outline marks where the
    bad version is stopped, and a dashed stage is never reached."
  - "**Build** matters for the lock file: an update run rewrites it, and an
    ordinary rebuild follows it."
  - "**Fixed rules of this model:** the stolen token and the worm do their harm
    only through an install script, and their releases are removed within hours.
    The other bad versions have no install script and stay public for more than
    three days."
  - "**More rules:** the provenance check covers public packages that already
    publish provenance, so it does not look at your private auth-core. The known
    flaw has no fixed version yet."
  - "**Try this:** choose the patient maintainer, switch on every defense and
    pick an update run. Then change the build to an ordinary rebuild."
```

_Figure: Each defense covers some attacks and none covers all of them, so the
list you pick is a statement about which attacks you accept._

Switch on only **provenance required** and compare two attacks. With the stolen
publish token, `parse-util` 2.1.1 stops at stage 2, because it did not come from
the expected workflow. With the worm, the same version number passes stage 2 and
reaches production. The worm published through the real release job, so its
evidence is genuine. **Install scripts off**, used alone, stops both at stage 3.
The bad version is then installed, but its script never runs.

The figure is a simplification. A real attacker can wait longer, run code on
import or reach your private names by another route.

**Step 6 — Check the alert day.** An advisory lands for a transitive library.
Search the stored SBOMs, find two affected releases, and check reachability to
decide which to patch first. Then merge the security update without the wait.

**What this did not solve.** A patient maintainer still gets in at the next
update. Review helps only a little, because xz hid part of its code from the
repository[^freund]. Limit what the service can do when a library turns bad:
narrow database rights, no broad cloud role and limited outbound network access.
[Threat modeling](./threat-modeling.md) is how you find those limits.

**The result.** The team gets a repeatable build, a three-day buffer against
short-lived attacks, a protected deploy credential and an inventory it can
search in minutes.

## In an interview

**Bring it up when** the design includes a build and deploy pipeline,
third-party code that handles sensitive data, or software that customers
install.

**Say it in one breath:** "I lock every version and delay ordinary updates a few
days. I block install scripts and keep the release credential away from
untrusted code. Every release gets an SBOM and provenance."

**Then name the limit.** None of this proves that a library is honest. So the
service also runs with the fewest rights it needs.

**Expect these follow-ups:**

- A critical flaw is announced. How do you find and fix affected services?
- Why is a signed package not necessarily safe?
- What does your cooldown do to an urgent patch?
- Your build server is compromised. What can the attacker publish, and how would
  you know?

## Self-check

<details>
<summary>A project has a committed lock file. When can a malicious version still get in?</summary>

When somebody updates. The update rewrites the lock file with the new version
and its hash, and later builds then repeat that bad choice faithfully.

</details>

<details>
<summary>Why did trusted publishing not stop the TanStack worm?</summary>

The attacker ran code inside the real release workflow and used the token that
the workflow was allowed to mint. The registry saw the expected identity.
Trusted publishing removes stored passwords, and it cannot judge what the
trusted job is running.

</details>

<details>
<summary>A scanner reports a critical flaw that reachability analysis says is not called. What do you do?</summary>

Lower its priority rather than delete it. Static analysis can miss calls, for
example through reflection or a later code change. Upgrade it in the normal
cycle, and record why it can wait.

</details>

## Related

- [Secrets Management](./secrets-management.md) — the credentials that install
  scripts and pipeline attacks go after.
- [Threat Modeling](./threat-modeling.md) — how to decide which of these attacks
  matter for your system.
- [Continuous Integration and Delivery](../../software-engineering/delivery/continuous-integration.md)
  — the pipeline that builds, checks and ships each release.
- [Reviewing Agent-Written Code](../../ai-engineering/agentic-coding/reviewing-agent-code.md)
  — invented package names and the attack that uses them.
- [Hashing, Encoding and Encryption](../networking-and-security/hashing-encoding-encryption.md)
  — the hashes and signatures behind lock files and provenance.
- [Browser Support](../../frontend-engineering/frontend-in-practice/browser-support.md#syntax-and-missing-functions)
  — a hijacked polyfill service, and why to serve polyfills yourself.

## Sources

[^apache]:
    Apache Software Foundation. "Apache Logging Services: Security,
    CVE-2021-44228." Accessed December 2026.
    <https://logging.apache.org/security.html>

[^sunspot]:
    CrowdStrike Intelligence Team. "SUNSPOT: An Implant in the Build
    Process." 2021.
    <https://www.crowdstrike.com/en-us/blog/sunspot-malware-technical-analysis/>

[^freund]:
    Andres Freund. "backdoor in upstream xz/liblzma leading to ssh server
    compromise." oss-security mailing list, 2024.
    <https://www.openwall.com/lists/oss-security/2024/03/29/4>

[^tanstack]:
    Tanner Linsley. "Postmortem: TanStack npm supply-chain compromise." TanStack
    Blog, 2026.
    <https://tanstack.com/blog/npm-supply-chain-compromise-postmortem>

[^mir]:
    Mir, Keshani, Proksch. "On the Effect of Transitivity and Granularity on
    Vulnerability Propagation in the Maven Ecosystem." 2023.
    <https://arxiv.org/abs/2301.07972>

[^sui]:
    Sui, Dietrich, Tahir, Fourtounis. "On the Recall of Static Call Graph
    Construction in Practice." ICSE, 2020.
    <https://ecs.wgtn.ac.nz/foswiki/pub/Main/JensDietrich/recall.pdf>

[^santos]:
    Santos-Grueiro. "A Difference Without a Distinction: A Measurement Study of
    Release Trust Evidence in Package Registries." arXiv preprint, version
    3, 2026. <https://arxiv.org/abs/2606.22593>

[^npmlock]:
    npm. "package-lock.json." Accessed December 2026.
    <https://docs.npmjs.com/cli/v12/configuring-npm/package-lock-json>

[^npm12]:
    GitHub. "npm install-time security and GAT bypass2fa deprecation." GitHub
    Changelog, 2026.
    <https://blog.github.com/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation/>

[^dependabot]:
    GitHub. "Dependabot version updates introduce default package cooldown."
    GitHub Changelog, 2026.
    <https://blog.github.com/changelog/2026-07-14-dependabot-version-updates-introduce-default-package-cooldown/>

[^npmthreats]:
    npm. "Threats and Mitigations." Accessed December 2026.
    <https://docs.npmjs.com/threats-and-mitigations>

[^npmtp]:
    npm. "Trusted publishing for npm packages." Accessed December 2026.
    <https://docs.npmjs.com/trusted-publishers>

[^sbom]:
    CISA and partner agencies. "2026 Minimum Elements for a Software Bill of
    Materials (SBOM)." 29 July 2026, copy published by the Australian Cyber
    Security Centre.
    <https://www.cyber.gov.au/publication/2026-minimum-elements-for-a-software-bill-of-materials-sbom>

[^slsa]:
    SLSA. "Build: Track Basics." Version 1.2. Accessed December 2026.
    <https://slsa.dev/spec/v1.2/build-track-basics>

[^npmprov]:
    npm. "Generating provenance statements." Accessed December 2026.
    <https://docs.npmjs.com/generating-provenance-statements>

[^ghactions]:
    GitHub. "Secure use reference." GitHub Actions documentation. Accessed
    December 2026.
    <https://docs.github.com/en/actions/reference/security/secure-use>

[^cra]:
    European Parliament and Council. "Regulation (EU) 2024/2847 (Cyber
    Resilience Act)." Official Journal of the European Union, 2024.
    <https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202402847>
