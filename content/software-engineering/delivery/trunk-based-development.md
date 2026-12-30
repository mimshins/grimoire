---
title: Trunk-Based Development
summary:
  Everyone merges small changes into one shared branch at least daily, so
  conflicts stay small. Git flow and release branches are the alternatives.
type: concept
status: reviewed
tags: [version-control, deployment]
last-verified: 2026-12-30
aliases: [branching strategies, branching strategy]
terms:
  Merge conflict: "#why-long-branches-hurt"
  Short-lived branch: "#one-trunk"
  Git flow: "#git-flow-and-release-branches"
  Release branch: "#git-flow-and-release-branches"
requires:
  - ./continuous-integration.md
---

# Trunk-Based Development

## TL;DR

- A _branch_ is a separate line of changes. The longer it lives apart, the more
  it and the shared code change under each other, and the harder it is to join
  them.
- In **trunk-based development** there is one shared branch, the _trunk_.
  Everyone merges small changes into it, at least daily in DORA's definition.
  They do it directly or through a branch that lives hours to a couple of days.
- Unfinished work goes into the trunk switched off, behind a flag or an
  abstraction.
- **Release branches** still make sense for software with several versions in
  use. Fix on the trunk, then copy the fix to the branch.
- Survey research links short branches to better delivery. It shows an
  association in self-reported data, so treat it as support and not as proof.

## Why it matters

A _version control system_, such as Git, stores the history of a codebase. It
lets each developer work on a private line of changes, called a branch.
_Merging_ a branch joins its changes into another one.

A private line feels safe, because nothing you break there affects anyone else.
The cost comes later. While you work, your teammates merge their own changes,
and your branch knows nothing about them. You find out on the day you merge,
when you may have two weeks of work to reconcile with two weeks of theirs.

So a team needs a _branching strategy_: rules for which branches exist, how long
they live, and where releases come from. The strategies differ mostly in one
number, which is how long a change stays away from everyone else's.

## How it works

### Why long branches hurt

A _merge conflict_ happens when two branches change the same part of the same
file in different ways. The version control system cannot pick a winner, so it
stops and asks a person. Changes to different regions of a file merge without
help[^straight].

A clean merge can still be broken. One developer renames a function while
another adds a new call to the old name. No lines overlap, yet the program
fails. Fowler calls this a
_[semantic conflict](../../ai-engineering/agentic-coding/parallel-coding-agents.md#conflicts-git-does-not-see)_[^fowler],
and
[merging into a moving target](./continuous-integration.md#merging-into-a-moving-target)
explains how a pipeline catches it.

Studies of real repositories give a sense of size:

| Study                                       | What it looked at                                 | What it found                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Brun and others, 2013[^brun]                | Past merges in nine open-source projects          | 16% of 3,635 merges had a textual conflict                                                                                            |
| Same study, three projects with test suites | 1,694 merges, then a build and the tests          | 16% had a textual conflict. Another 1% merged cleanly and failed to build, and 6% merged cleanly and failed a test                    |
| Dias, Borba, and Barreto, 2020[^dias]       | 73,504 merges in 125 Ruby and Python web projects | 13.4% (Ruby) and 10.0% (Python) conflicted. Longer and bigger contributions conflicted more often                                     |
| Shihab, Bird, and Zimmermann, 2012[^shihab] | Program files of Windows Vista and Windows 7      | More merging between branches, per code change, went with more failures after release. So did branches that mixed several teams' work |

In the second row, a third of all the merges that conflicted in some way had
passed Git. The paper's conclusion words this as a third of the merges that Git
passed, but its own counts give about 9% of those[^brun].

The Windows study looked at how branches were arranged, not at how long they
lived. Its authors also warn that a branch may not be the direct cause, because
late integration and missed coordination come with it[^shihab].

The 2020 study adds two cautions. How long a contribution took had a smaller
effect than its size, or than whether both sides touched the same part of the
application. Also, no factor it tested predicted how large a conflict would
be[^dias]. An earlier study of 163 projects likewise found that signs such as
the number of commits did not predict how many conflicts a merge had[^less].
Duration also moved together with the number of commits, so the 2020 authors did
not put both into one model[^dias]. Studies like these cannot easily separate
"old" from "big".

A simple picture shows why age could matter. Suppose everyone changes files at a
steady pace, picked at random from a large codebase. A branch that lives twice
as long then holds about twice as many changes, and it meets about twice as many
on the other side. The expected number of files changed on both sides grows with
the product of the two, so one merge has about four times the overlap.

With 200 files, a branch that changed 10 meets a trunk that changed 20. Each of
the 10 has a chance of 20 in 200 to be on both sides, so expect 10 × 20 / 200 =
1 shared file. Wait twice as long, and it is 20 × 40 / 200 = 4.

You merge half as often, so the total over a month about doubles. Both rates
slow down once the two sides have touched much of the codebase. Try it below.
The figure is a toy model that counts files, not real conflicts.

```figure
name: branch-overlap
alt:
  A twenty-day timeline with one row per developer. Each bar is a branch, and the
  number on it counts the files that the branch and the trunk both changed.
  Longer branches give fewer bars with much larger numbers.
devs: 6
life: 5
guide:
  - "**Each row** is one developer, and each solid bar is one branch, from the
    day it is cut to the day it merges. A dashed bar is still open on day 20. A bar at day 0 may have been cut earlier."
  - "**The number on a bar** counts files that this branch changed and that the
    trunk also changed while the branch was open. A dot means none."
  - "**A heavy outline** marks a merge with at least one such file."
  - "**The work never changes.** Each developer edits two of 200 files a day,
    picked at random. Only the merge rhythm changes."
  - "Set the lifetime to 1 day, then to 10. Watch the total in the sentence
    below, and how large the numbers on single bars become."
```

_Figure: The same edits produce far more overlap when they are merged in large
batches._

Set the lifetime to 1 day, and the 6 developers make 120 merges with 13 shared
files in total. Most merges meet nothing. At 10 days there are only 12 merges,
but they share 96 files, and every one of them has some. That is 8 files to
check at once in an average merge.

A file that both sides changed is only a candidate for a conflict, because the
edits may be in different places. Real edits also cluster in popular files,
which would make overlap more likely than the random picks here.

### One trunk

In _trunk-based development_, the team keeps one long-lived branch, called
`trunk`, `main`, or `master`. DORA, a research program at Google, describes it
as dividing work into small batches and merging into the trunk at least
daily[^dora]. A _batch_ is the work you integrate in one go.

There are two common ways to get a change in:

- **Commit to the trunk.** You push straight to the shared branch after the
  tests pass on your machine. This suits small teams with a fast
  build[^straight]. As of December 2026, the trunkbaseddevelopment.com site puts
  the limit at about 15 people who write code without AI agents[^slfb].
- **A short-lived branch.** You open a branch, ask for
  [review](../working-in-a-team/code-review.md) through a _pull request_ (a
  request to merge your branch), and merge. Then you delete the branch.

A _short-lived branch_ belongs to one developer, or to a pair, and is not a
place where a group builds a feature[^slfb]. Sources disagree on "short". The
trunkbaseddevelopment.com site allows a couple of days[^slfb]. DORA's 2017
report advises no more than a day[^dora17], and its current page says
hours[^dora].

_GitHub flow_ is the workflow that GitHub documents: create a branch, commit,
open a pull request, get review, merge, and delete the branch[^ghflow]. It has
one long-lived branch, so it is trunk-based in shape. Whether it is trunk-based
in practice depends on how long your branches live, because a three-week pull
request branch is a long branch.

A slow review stretches every branch. DORA names heavy review processes as a
common obstacle, because developers respond by batching more work into one
change[^dora]. It recommends pairing, or reviewing as soon as the change is
ready, over leaving a request in a queue. It also allows a weaker form, which is
to give waiting reviews priority[^dora]. The page cites no study for the advice
to review right away, so weigh it against how your team works.

The trunk must stay healthy, because everyone builds on it. Run the tests before
a change lands, and when the build breaks, fix or revert at once[^dora]. That is
[continuous integration](./continuous-integration.md#integrating-often). Fowler
notes that some people use the two names for one practice, and that usage is not
consistent[^fowler]. When many changes arrive at once, a
[merge queue](../../ai-engineering/agentic-coding/parallel-coding-agents.md#one-integrating-branch)
tests each one against the changes ahead of it.

### Git flow and release branches

_Git flow_ is a branching model that Vincent Driessen published in
2010[^driessen]. It keeps two long-lived branches. `master` holds released code,
and `develop` collects work for the next release. Three kinds of temporary
branch move changes between them.

```mermaid
flowchart TD
    accTitle: Branches in Git flow
    accDescr: Feature branches leave develop and return to it. A release branch leaves develop and merges into master and develop. A hotfix branch leaves master and merges into both.
    D[develop] --> F[feature branch]
    F -->|merge| D
    D --> R[release branch]
    R -->|merge| M[master]
    R -->|merge| D
    M --> H[hotfix branch]
    H -->|merge| M
    H -->|merge| D
```

_Figure: Every release and every urgent fix has to reach two long-lived
branches._

Follow an urgent fix. It leaves `master` as a hotfix branch, and the merge back
into `master` repairs the released code. The second merge, into `develop`, is
then easy to forget. The next release branch leaves `develop`, and it can bring
the bug back.

In March 2020, Driessen added a note to the top of the article[^driessen]. He
suggests that teams doing continuous delivery adopt a much simpler workflow,
such as GitHub flow. Git flow may still fit software that is explicitly
versioned, or that has several versions in use. He also wrote that people had
come to treat it as a standard or a dogma, and that no model suits every case.

A _release branch_ holds one version while it gets ready for release, and often
while customers run it. It takes fixes and no new features[^fowler][^swe].
Trunk-based teams use release branches too, cut from the trunk shortly before a
release, so that work on the trunk never freezes[^brel]. A team that deploys
many times a day can skip them and release from the trunk[^dora][^brel].

The difference from a feature branch is where the branch ends up. A feature
branch must merge back. A release branch is eventually abandoned[^swe].

Keeping old release branches alive helps customers who choose when to upgrade,
because they get a bug or security fix without taking new features[^fowler]. The
maintainers pay for it, since older branches get harder to patch[^fowler]. A
release branch can also hold a version while a slow approval or an app store
check runs. Fowler says a tag is often enough in that case[^fowler].

A fix usually travels by _cherry-pick_, which copies one commit to another
branch without merging the rest. The trunkbaseddevelopment.com site advises
fixing on the trunk first and then copying to the release branch[^brel]. A fix
made only on the release branch is easy to forget, and the next release then
brings the bug back[^brel][^fowler]. The other order has a cost too, since you
may have to rework the fix for the older code under release pressure[^fowler].
If the bug cannot be reproduced on the trunk, you have to fix it on the
branch[^brel]. The Linux kernel requires trunk first: a fix for a stable
version, or an equivalent one, must already exist in the main line[^linux].

```mermaid
flowchart TD
    accTitle: Fix on the trunk, then cherry-pick
    accDescr: Release branches are cut from the trunk. A fix lands on the trunk first and is then copied to each release branch that needs it.
    T[trunk] -->|cut| A[release 4.x]
    T -->|cut| B[release 5.x]
    X[bug fix] -->|1. merge| T
    T -->|2. cherry-pick| B
    T -->|3. cherry-pick| A
```

_Figure: The trunk gets every fix first, so no later release loses it._

The order matters when somebody is interrupted after the first step. With the
trunk done first, the customers on 4.x and 5.x still have the bug, so they can
remind you. With the release branches done first, their complaints stop, and
nothing points at the trunk.

### Unfinished work on the trunk

A feature that takes three weeks cannot wait three weeks to merge. So you merge
it in pieces, and keep the pieces out of users' way:

- **Build inside out.** Add the new table, function, or endpoint before anything
  calls it. The last change connects it.
- **A [feature flag](./feature-flags.md)** is a setting that turns a code path
  on or off without a new build. Merge the half-built path with the flag off.
- **[Branch by abstraction](../architecture/strangler-fig.md#branch-by-abstraction)**
  replaces a component in place: put an interface in front of the old one, build
  the new one behind it, then switch.

Google's chapter on version control gives the same rule: commit new work to the
trunk and disable it until it is ready[^swe]. Flags have a price of their own,
since each one adds a second path to test and must be removed later.

### Choosing a model

Ask these questions in order:

1. **How many versions must you support at once?** One, as in most web services,
   means you need no long-lived release branch. Several means one release branch
   for each supported version.
2. **Can you release from the trunk whenever it is green?** If so, release from
   it. If a release needs days of checks or an outside approval, cut a release
   branch and keep merging into the trunk.
3. **How fast is your test run, and how much do you trust it?** Slow or weak
   tests make daily merging risky, so fix that first.
4. **Do you know your contributors?** An open-source project takes changes from
   strangers, so review before merge is the gate. DORA's 2019 report says its
   research covers teams whose full-time job is delivering software, and that
   open source runs on different timelines. It adds that small batches seem to
   help there too[^dora19].

The [repository layout](./monorepo.md) is a separate choice. Trunk-based
development works with one repository or many.

## Trade-offs

| Model                              | What you get                                        | What it costs                                 | Fits                                       |
| ---------------------------------- | --------------------------------------------------- | --------------------------------------------- | ------------------------------------------ |
| Commit to the trunk                | Smallest batches, no branch to manage               | No gate before others see the change          | Small teams with fast tests                |
| Short-lived branches, pull request | Review and checks before merge                      | Review delay stretches branches               | Teams that want review before merge        |
| Long-lived feature branches        | A feature stays out until it is complete            | Large, late merges                            | Contributions that may never be accepted   |
| Git flow                           | A clear place for each version and urgent fix       | Two long-lived branches to keep in step       | Versioned software with planned releases   |
| Trunk plus release branches        | The trunk never freezes, and old versions get fixes | Each fix is copied and tested once per branch | Installed software, libraries, mobile apps |

Short branches ask for things that long branches do not. You need fast and
reliable tests, a way to hide unfinished work, and the habit of splitting work.
Without them, daily merging puts broken code in front of everyone.

Long feature branches have real advantages. A feature reaches the product only
when it is complete, and you can review the whole of it as one unit[^fowler].
With one trunk, holding a feature back takes a flag or an unconnected last step.
Fowler also argues that feature branches can deter
[refactoring](../code-design/refactoring.md), because a wide cleanup collides
with other open work[^fowler]. That is his judgment from experience.

### What the evidence says

DORA's 2016 and 2017 surveys linked three practices to better delivery speed and
stability[^dora]. They are few active branches, merging into the trunk at least
daily, and no code freezes. DORA's page sets the limit at three or fewer
branches[^dora], and its reports say fewer than three[^dora17][^dora19]. A _code
freeze_ is a period when changes are blocked so a release can settle. In 2017,
high performers' branches typically lasted hours, and low performers' lasted
days[^dora17].

Read this with its limits:

- It is a survey, so people report on their own teams[^dora17].
- DORA's 2019 report describes its design as cross-sectional, with a sample
  gathered by invitation and sharing, probably from teams that already know
  DevOps[^dora19]. _Cross-sectional_ means one point in time, which shows that
  things occur together and cannot show on its own that one causes the other.
  DORA says it uses a theory-based design because controlled experiments are not
  possible here[^dora19].
- A team with good tests and a modular design may find daily merging easy, so
  part of the link could run the other way. That is reasoning, not a finding.

As of 2020, Google reported that across about 1,000 teams in its shared
repository, only a couple kept a development branch[^swe]. This is one company's
account of its own tooling and scale, written by one of its engineers.

## Worked example

**The situation.** Eight developers build one product. It runs as their own web
service, and customers also install it, so versions 4.x and 5.x are both
supported. Feature branches live about ten working days, and merge days hurt.
These are givens of the exercise, not a real company. The goal is small merges
without losing the ability to patch 4.x.

**Step 1 — Measure.** Count the open branches and the age of each one when it
merged. Note which conflicts and broken builds appeared after merging. This
gives a baseline to compare against later.

**Step 2 — Choose a target.** The same toy model as above, with 8 developers,
suggests what shorter branches could buy. The script averages 500 random runs.

```chart
type: bar
title: Files changed on both sides, summed over 20 working days
subtitle: Toy model, 8 developers, each editing 2 of 200 files a day
labels: ["1 day", "2 days", "5 days", "10 days"]
series:
  - name: Overlapping files
    values: [21.9, 41.5, 91.8, 153.1]
source: Simulation, `scripts/experiments/trunk-based-development.ts`.
```

_Figure: In the model, one-day branches meet about a seventh of the overlap of
ten-day branches._

Per merge the drop is much larger, from about 9.6 files at ten days to 0.14 at
one day. The model says nothing about your files, so it justifies the direction
and not the number. Set the target at one or two days.

**Step 3 — Split the work.** A three-week export feature becomes a series of
merges. First the data model, then the export job with no caller, then the
screen behind a flag that is off. A new export engine replaces the old one by
branch by abstraction.

**Step 4 — Release from two places.** The web service deploys from the trunk.
For installed customers, keep `release/5.x` and `release/4.x`, each cut from the
trunk at its release. The branches are long-lived, but they never merge back.

**Step 5 — Ship a security fix.** Merge it into the trunk with a test. Then copy
it to each supported version and run that branch's own tests:

```sh
git switch release/5.x
git cherry-pick -x 3f2a91c
git switch release/4.x
git cherry-pick -x 3f2a91c
```

The `-x` flag writes the original commit's identifier into the new commit
message, so you can check later which fixes each version has. For 4.x, where the
code is older, you may have to resolve a conflict. Git's documentation says `-x`
adds the line only to copies without conflicts[^pick]. Git 2.54 still kept it in
a test after a resolved conflict, so read the message and add the line if it is
missing.

**Step 6 — Check the failure modes.** A branch that outlives the two-day target
is the signal to split the task, not to wait longer. A fix that exists only on
4.x is a future regression, so review every release-branch commit for its trunk
counterpart.

**What this did not solve.** Each old version still costs a copy, a test run,
and sometimes a rewrite per fix. That cost grows as 4.x drifts from the trunk.
Only an end-of-support date removes it. In one sentence: merge to the trunk
every day or two, hide what is unfinished, and keep long-lived branches only for
versions that customers still run.

## In an interview

Raise branching when asked how a team ships safely or why releases are painful.
A short answer: "I'd keep one trunk with branches that live a day or two, run
tests before merge, and hide unfinished work behind flags. If we support several
versions, I'd add release branches and cherry-pick fixes from the trunk."

Then give the reason: merge pain grows with how long work stays apart, and tests
catch clean merges that are broken. Expect these follow-ups:

- **"How do you merge a month-long feature daily?"** Small pieces, flags, and
  branch by abstraction.
- **"Isn't Git flow the standard?"** It suits versioned releases. Its author
  suggests a simpler flow for teams that do continuous delivery.
- **"What about code review?"** Keep it, and make it fast, since waiting reviews
  lengthen branches.
- **"Where is the evidence?"** Repository studies on conflicts, and DORA surveys
  that show association.
- **"How do you roll back?"** Turn off the flag, revert the commit, or
  [redeploy the previous version](../../system-design/operations/deployment-strategies.md).

## Self-check

<details>
<summary>Why can a merge with no conflicts still break the build?</summary>

Version control compares text. Two changes in different lines can still
contradict each other, such as a rename and a new call to the old name. Only
building and testing the merged result finds it.

</details>

<details>
<summary>A team uses pull requests. Is it doing trunk-based development?</summary>

It depends on branch lifetime and sharing. Branches owned by one person and
merged within a day or two fit. A branch that several people build on for weeks
does not.

</details>

<details>
<summary>Why fix on the trunk first and cherry-pick to the release branch?</summary>

A fix made only on the release branch is easy to forget. The next release, cut
from the trunk, would then bring the bug back.

</details>

<details>
<summary>What can DORA's findings on branches not tell you?</summary>

That short branches cause the better results. The data is self-reported and
collected at one point in time, so strong teams may simply find short branches
easier.

</details>

## Related

- [Continuous integration](./continuous-integration.md) — the pipeline that
  keeps a shared trunk healthy.
- [Feature flags](./feature-flags.md) — how unfinished work ships switched off.
- [Branch by abstraction](../architecture/strangler-fig.md#branch-by-abstraction)
  — replacing a large component without a long branch.
- [One repository or many](./monorepo.md) — where the trunk lives, and what one
  change can touch.
- [Parallel coding agents](../../ai-engineering/agentic-coding/parallel-coding-agents.md)
  — the same merge problem when the branches belong to agents.
- [Deployment strategies](../../system-design/operations/deployment-strategies.md)
  — getting a release from the trunk to users safely.

## Sources

[^fowler]:
    Martin Fowler, "Patterns for Managing Source Code Branches."
    martinfowler.com, 2020.
    <https://martinfowler.com/articles/branching-patterns.html>

[^brun]:
    Yuriy Brun, Reid Holmes, Michael D. Ernst, and David Notkin, "Early
    Detection of Collaboration Conflicts and Risks." IEEE Transactions on
    Software Engineering 39(10), 2013.
    <https://people.cs.umass.edu/~brun/pubs/pubs/Brun13tse.pdf>

[^dias]:
    Klissiomara Dias, Paulo Borba, and Marcos Barreto, "Understanding Predictive
    Factors for Merge Conflicts." Information and Software Technology 121, 2020.
    <https://pauloborba.cin.ufpe.br/publication/2020understanding_predictive_factors_for_merge_conflicts/2020ISTPredictiveFactorsForMergeConflicts.pdf>

[^shihab]:
    Emad Shihab, Christian Bird, and Thomas Zimmermann, "The Effect of Branching
    Strategies on Software Quality." ESEM, 2012.
    <https://thomas-zimmermann.com/publications/files/shihab-esem-2012.pdf>

[^less]:
    Olaf Leßenich, Janet Siegmund, Sven Apel, Christian Kästner, and Claus
    Hunsen, "Indicators for Merge Conflicts in the Wild: Survey and Empirical
    Study." Automated Software Engineering 25(2), 2018.
    <https://www.cs.cmu.edu/~ckaestne/pdf/jase17.pdf>

[^straight]:
    Paul Hammant and contributors, "Committing straight to the trunk." Trunk
    Based Development. Accessed December 2026.
    <https://trunkbaseddevelopment.com/committing-straight-to-the-trunk/>

[^dora]:
    DORA, "Capabilities: Trunk-based development." Accessed December 2026.
    <https://dora.dev/capabilities/trunk-based-development/>

[^dora17]:
    Nicole Forsgren, Gene Kim, Jez Humble, and others, "2017 State of DevOps
    Report." Puppet and DORA, 2017.
    <https://dora.dev/research/2017/2017-state-of-devops-report.pdf>

[^dora19]:
    DORA, "Accelerate State of DevOps 2019." Google Cloud, 2019.
    <https://dora.dev/research/2019/dora-report/2019-dora-accelerate-state-of-devops-report.pdf>

[^slfb]:
    Paul Hammant and contributors, "Short-Lived Feature Branches." Trunk Based
    Development. Accessed December 2026.
    <https://trunkbaseddevelopment.com/short-lived-feature-branches/>

[^brel]:
    Paul Hammant and contributors, "Branch for release." Trunk Based
    Development. Accessed December 2026.
    <https://trunkbaseddevelopment.com/branch-for-release/>

[^ghflow]:
    GitHub, "GitHub flow." GitHub Docs. Accessed December 2026.
    <https://docs.github.com/en/get-started/using-github/github-flow>

[^driessen]:
    Vincent Driessen, "A successful Git branching model." nvie.com, 2010, with a
    note added in 2020.
    <https://nvie.com/posts/a-successful-git-branching-model/>

[^swe]:
    Titus Winters, "Version Control and Branch Management." Software Engineering
    at Google, chapter 16, O'Reilly, 2020.
    <https://abseil.io/resources/swe-book/html/ch16.html>

[^linux]:
    The Linux kernel documentation, "Everything you ever wanted to know about
    Linux -stable releases." Accessed December 2026.
    <https://docs.kernel.org/process/stable-kernel-rules.html>

[^pick]:
    Git project, "git-cherry-pick Documentation." Accessed December 2026.
    <https://git-scm.com/docs/git-cherry-pick>
