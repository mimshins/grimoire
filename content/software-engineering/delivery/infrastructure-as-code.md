---
title: Infrastructure as Code
summary:
  Describe servers, networks and databases in files, and let a tool work out
  what to create, change or destroy so that the real world matches them.
type: concept
status: reviewed
tags: [delivery, infrastructure, automation]
last-verified: 2026-12-30
aliases: [IaC]
terms:
  Configuration drift: "#from-clicks-to-files"
  Desired state: "#declaring-the-end-state"
  Infrastructure state file: "#plan-and-apply"
  GitOps: "#gitops"
  Immutable infrastructure: "#immutable-servers"
requires:
  - ./continuous-integration.md
---

# Infrastructure as Code

## TL;DR

- _Infrastructure as code_ means that files under version control describe your
  servers, networks and databases, and a tool makes the real ones match.
- Most tools are declarative. You write the end state, and the tool compares it
  with its **state file** and with the real world to produce a **plan**.
- Read the plan before you apply it. A one-line edit can replace a database,
  which destroys the old one.
- The state file can hold secrets and is shared by everyone who deploys. Store
  it remotely, encrypt it, restrict it and lock it.
- A tool only corrects what it looks at. Changes made by hand stay hidden until
  the next plan, or until a loop such as GitOps goes looking for them.

## Why it matters

_Infrastructure_ is everything your program runs on: machines, networks,
databases, access rules. Cloud providers let you create each of these in a web
console with a few clicks, which is quick the first time.

The trouble starts with the second time. Someone has to build a staging
environment that behaves like production, but nobody recorded which boxes were
ticked. An incident is fixed by hand at night, and the fix is lost when the
server is rebuilt. A security review asks who opened a port, and the answer is
in one person's memory.

Writing the infrastructure down as files fixes these problems, because files can
be reviewed, compared, tested and run again. Building staging becomes the same
run with different inputs. The history of a firewall rule becomes the history of
a file.

## How it works

### From clicks to files

The first step up from clicking is a _script_: a list of commands such as
"create a network, then create a server in it". A script records what you did,
but it describes steps and not a result. Run it twice and you may get two
servers. If it fails halfway, you have to work out which steps already happened.

A second problem appears even when the script works. Someone changes a setting
by hand, so the real system no longer matches the file. This gap is called
_configuration drift_. A script like this cannot see it, because it does not
look before it acts.

### Declaring the end state

A _declarative_ tool takes a description of the _desired state_, which is what
should exist when the tool finishes. You say "one network, one database, three
servers", and the tool works out the steps. Run it again with nothing changed
and it does nothing, because reality already matches.

Now somebody deletes one of the three servers by hand. A script that says
"create three servers" would add three more, and leave you with five. A
declarative tool that checks the real system finds two, and creates one.

| Question                  | Step-by-step script            | Declarative tool                                |
| ------------------------- | ------------------------------ | ----------------------------------------------- |
| What you write            | Actions, in order              | The end state                                   |
| Running it twice          | Safe only if you wrote it so   | Changes nothing the second time                 |
| Removing a resource       | You write the delete command   | You remove the description                      |
| Order of operations       | You choose it                  | The tool derives it from references             |
| Where it is the right fit | One-off tasks, data migrations | Long-lived resources that must stay as declared |

Declarative does not mean you give up a programming language. Pulumi, for
example, lets you write TypeScript, Python, Go and other languages. The program
registers each resource with an engine, and the engine decides which calls to
make[^pulumi]. So loops and functions help you _write_ the description, and they
do not control the order of the cloud calls.

Other tools, such as Terraform and OpenTofu, use their own configuration
language, HCL, in which a block describes one resource.

### Plan and apply

A declarative tool needs to know which real object belongs to which block in
your files. The cloud does not know your block names, so the tool keeps that
link in a _state file_ (also called the _infrastructure state file_). The state
file maps each declared resource to the identifier of a real object, and stores
its last known settings[^state].

A _plan_ is computed from three inputs: the code, the state and the real world.
Terraform, by default, does it in this order[^plan]:

1. **Refresh.** Read the current settings of every object in the state.
2. **Compare.** Set the code against that refreshed state.
3. **Propose.** List the actions that would make the real objects match the
   code.

```mermaid
flowchart TD
    accTitle: How a plan is computed
    accDescr: The tool refreshes the state file from the real cloud, compares the result with the code, and produces a plan for apply to carry out.
    S[State file] --> R[Refresh]
    W[Real cloud] --> R
    C[Code] --> P[Compare]
    R --> P
    P --> L[Plan]
    L --> A[Apply]
```

_Figure: The plan is a comparison. Code says what you want, and the refreshed
state says what you have._

A firewall rule shows why there are three inputs. The code allows port 443, and
the state recorded the same after the last apply. Overnight, Lena added port
8080 to that rule in the console. Refresh reads the real rule and finds both
ports. Compare sees one port too many, so the plan offers to close 8080. Without
the arrow from the real cloud, code and state would agree, and the plan would be
empty.

Refreshing takes calls to the cloud, so tools let you skip it. As of December
2026, Pulumi by default compares your program with the last recorded state. It
reads the real cloud only if you ask it to[^pulumi]. Terraform can turn refresh
off, and it can also refresh only what it already plans to change[^plan].
Skipping is faster, and a hand-made change can then stay invisible.

The result is one of five actions for each resource:

| Plan says | When                                          | What happens to the real object          |
| --------- | --------------------------------------------- | ---------------------------------------- |
| Create    | In the code, not in the state                 | A new one appears                        |
| Update    | A setting differs and can be changed in place | It changes and keeps its identity        |
| Replace   | A setting differs that cannot change in place | The old one is destroyed, a new one made |
| Destroy   | In the state, no longer in the code           | It is removed                            |
| No change | Everything matches                            | Nothing                                  |

_Apply_ carries out the actions and writes the new identifiers into the state.
Terraform can save a plan to a file and apply exactly that file. A plan that you
only looked at may differ from what happens later, because someone else can
change the target in between[^plan].

```figure
name: plan-apply
alt:
  Three resources shown as code, state and real columns. You edit code or the
  real cloud, press plan to see what would be created, updated, replaced or
  destroyed, then press apply.
guide:
  - "**Code** is what you want. Edit it with the left drop-down of each row."
  - "**State** is the tool's record. The number after `#` is the identifier of
    the real object it points to."
  - "**Real** is the cloud. Changing it by hand is what causes drift."
  - "**Plan lines** say what apply would do. `-/+` means the old object is
    destroyed, so its data goes with it."
  - "**+1 untracked** counts an older copy that still runs after apply made a new
    one. No state entry points to it."
  - "**Refresh first** reads the real column before comparing. Without it the
    tool trusts the state."
  - "This is a simplification: it has no dependencies between resources, it
    discards the plan after any edit, and it lets a hand edit keep the same
    identifier."
  - "Try this: set the database to `z2 20GB` in code and plan. Then reset, set it
    to `z1 50GB` in real, and compare plans with refresh on and off. Finally,
    press lose state and plan."
```

_Figure: Without the state file the tool does not know the old objects exist, so
it plans to build everything again._

Moving the database to `z2` in code is one small edit, but the plan says `-/+`,
and the data goes with the old object. Reset, and set the real column to
`z1 50GB`. A refreshed plan offers an update back to `20GB`. Without refresh it
says "no change", although the real database differs.

Losing the state does not delete anything real. The tool forgets which objects
are its own, so it offers to create them all again. Some creations fail on a
name that is taken, and others succeed and leave you paying for two copies.

The state file also needs protection. It can hold
[passwords and tokens](../../system-design/security/secrets-management.md#storing-and-delivering),
whether you wrote them or the cloud returned them. Terraform writes them to the
state and to saved plan files, and local state is plain text[^sensitive].
Marking a value `sensitive` hides it from the output but still stores it.

Some values can be kept out of both files. Terraform 1.10 added _ephemeral_
values, which exist only during a run. Terraform 1.11 added _write-only_
arguments, which send a value to the resource and do not record it[^sensitive].
OpenTofu has had write-only arguments since 1.11[^tofuwo]. The catch is that
each provider decides which resources support these, so check yours.

Encryption covers the rest of the file. Terraform leaves encryption at rest to
the storage you choose[^sensitive], while OpenTofu can itself encrypt state and
plan files, locally or remotely. If you lose the key you cannot read the state,
and encryption does not protect the values from the person who runs the
tool[^encryption].

So keep state in remote storage with access control and a
[lock](../../system-design/distributed-coordination/leases-and-fencing.md), and
never in version control[^state]. A lock lets one run write at a time. Without
it, two engineers applying together can overwrite each other's records and
corrupt the state.

Raj and Lena both start from the same state. Raj's run creates a server and
records its identifier. Lena's run began with the older copy, so when it saves,
Raj's entry disappears. His server still runs and still costs money, and the
next plan offers to create it again.

Terraform locks automatically when the storage backend supports it, and not
every backend does[^lock]. So check that yours does, and that locking is
switched on. Terraform also offers a forced unlock, which is dangerous while
someone else still holds the lock[^lock].

### Drift

Drift comes from a console edit, an emergency fix, or another tool that manages
the same object. A plan that refreshes reads the objects in the state, so it can
show the change. A resource that somebody created by hand is not in the state,
so the plan does not mention it. When a change does show, you have three honest
choices:

- **Revert it** by applying, when the change was a mistake.
- **Adopt it** by editing the code to match, when the change was right.
- **Ignore it** on purpose, when another system owns that setting. Terraform has
  `ignore_changes` for this[^lifecycle].

The choice needs a person, because the tool cannot know which side is right. If
two systems keep undoing each other, such as a tool and an
[autoscaler](../../system-design/operations/autoscaling.md), give the setting
one owner. Drift also accumulates while nobody plans, so run a plan on a
schedule and alert on any difference.

### GitOps

A plan run by a person or a pipeline happens at one moment. _GitOps_ turns it
into a loop. The OpenGitOps principles[^gitops] ask for four things:

1. The desired state is declarative.
2. It is versioned and immutable, with full history.
3. Software agents pull it automatically.
4. Those agents keep observing the real state and try to apply the desired one.

The agent that does the fourth step is a _reconciler_. It reads the desired
state, reads the actual state, and acts on the difference, again and again.

```mermaid
flowchart TD
    accTitle: A GitOps reconciliation loop
    accDescr: A person merges a change into the repository. An agent running near the system pulls it, compares it with the live system, applies the difference, and repeats.
    D[Developer] -->|merge| G[Git repository]
    G -->|pull| A[Agent]
    L[Live system] -->|observe| A
    A -->|apply difference| L
```

_Figure: Nobody pushes to the system. The agent pulls the change, and it keeps
observing and correcting after the first apply._

Because the agent pulls, your CI system does not need write access to
production. The repository also becomes the place where you roll back, by
reverting a commit[^argo].

Do not assume that the loop undoes everything. As of December 2026, Argo CD's
automated sync does not delete objects that you removed from Git unless you turn
on _pruning_. It also does not revert hand edits to the live cluster unless you
turn on _self-heal_[^argo]. The pruning default is a safety measure, so that a
mistake in Git does not delete things by itself. With self-heal off, an
emergency hand fix stays until the next sync. With self-heal on, the agent can
undo that fix while the incident is still running, so even an urgent fix has to
go through Git.

### Immutable servers

Declarative tools manage the _existence_ of servers well. What is installed
_inside_ a running server is harder to manage. Anyone who logs in can change it,
and it is not practical to manage every file[^immutable].

_Immutable infrastructure_ avoids the problem by never changing a server after
it starts. You build a new image with the change, test it, start new servers
from it, and remove the old ones. Kief Morris described this as the _immutable
server_[^immutable]. Every server from one image is then alike, and a
[canary or blue-green release](../../system-design/operations/deployment-strategies.md)
fits naturally.

The catch is data. Anything that must survive a replacement, such as database
files and logs, has to live outside the server[^immutable]. It goes to a managed
database, a separate disk or a log store.

### Blast radius and modules

The _blast radius_ of a mistake is how much it can damage. It is the same idea
as in [bulkheads](../../system-design/reliability/bulkhead.md#cells), applied to
your own deployments. If one state file describes everything, one bad plan can
reach everything, and one lock blocks every team.

So split the infrastructure into several configurations that you apply on their
own, for example by environment and by how often the resources change. Terraform
recommends this over applying selected resources from one large
configuration[^plan]. A network that changes twice a year should not share a
state with an application that changes daily.

A _module_ is a reusable group of resources with inputs, such as "a service with
its database and alarms". Modules remove repetition and put a team's defaults in
one place. Give them versions and pin the version you use. Otherwise one edit to
a shared module can show up in the next plan of everyone who uses it.

### Reading the dangerous lines

Destroy and replace are the lines that lose data. They hide well, because a plan
for a large system is long and most of it is harmless. They come from ordinary
edits:

- Changing a setting that the provider cannot change in place, such as a zone.
  Terraform, by default, destroys the old object first and then creates the new
  one[^lifecycle]. Pulumi programs, by default, create first and then delete,
  although a fixed name can force the other order[^pulumi].
- Removing a block, or renaming it without telling the tool that it moved. The
  tool sees one resource gone and a new one[^pulumi].
- Changing a value that another resource depends on, so the change spreads.

You can guard a resource. Terraform's `prevent_destroy` rejects any plan that
would destroy it. It does not help if you delete the whole block, because the
rule goes away with the block[^lifecycle].

### Policy checks and tests

A _policy check_ reads the plan and applies rules before anything changes. Open
Policy Agent, for example, can evaluate Terraform's plan in JSON form, to
approve harmless changes and hold back the rest for review[^opa]. In that format
a replacement appears as both a delete and a create, so one rule catches both
kinds of loss[^planjson].

```ts
type Change = { address: string; type: string; change: { actions: string[] } };

const HOLDS_DATA = new Set(["aws_db_instance", "aws_s3_bucket"]);

export const risky = (plan: { resource_changes?: Change[] }) =>
  (plan.resource_changes ?? []).filter(
    ({ type, change }) =>
      HOLDS_DATA.has(type) && change.actions.includes("delete"),
  );
```

A check on the plan cannot see everything. Some values are only known after
apply, so a rule about them has nothing to read[^opa].

_Tests_ come in layers, like any
[testing strategy](../testing/testing-strategy.md):

- **Static checks** validate syntax and lint the files. They cost seconds.
- **Plan tests** assert facts about a plan without creating anything.
  Terraform's test command does this with `command = plan`, and can mock the
  provider[^tftest].
- **Real tests** create short-lived resources, check them and destroy them. This
  is the default for Terraform's test command[^tftest]. It costs money and
  minutes, and it finds what a mock cannot, such as a permission the cloud
  rejects.

## Trade-offs

Every change now goes through a file, a review and a run, which is slower than
one click. The state file is a new system to secure and back up, and one bad run
can change hundreds of objects.

It is worth it for anything long-lived, shared or rebuilt. For a throwaway
experiment in your own account, clicking is fine, as long as you delete it.

The choice between a configuration language and a general-purpose one is a
trade. HCL is small and easy to review, with limited ways to abstract. A real
language brings loops, types and its own test tools, and a clever program makes
the plan harder to predict. Prefer the small language when many people review
infrastructure and few of them write it. Prefer the general one when the
description needs logic that modules with inputs cannot express.

**Terraform and OpenTofu.** On 10 August 2023, HashiCorp announced a new license
for future releases of its products, Terraform included. They moved from the
Mozilla Public License 2.0 (MPL) to the Business Source License 1.1. The
company's stated reason was that some vendors built commercial offerings on the
code without giving back. It calls the new license _source-available_, which
means that you can read the code under conditions that open-source licenses do
not set[^announce].

As of December 2026, Terraform's license file names IBM as the licensor. It
allows production use, except in a paid offering to others that competes with
IBM's paid versions. Each version turns into MPL code four years after its
publication[^license].

Others objected. The OpenTofu manifesto argues that the new license is not open
source and that its terms are too vague to rely on[^manifesto]. Its authors
forked the last MPL code, and the fork, OpenTofu, joined the Linux
Foundation[^manifesto]. Whether your use is allowed is a question for the
license text and, if it matters, a lawyer. The two tools share their roots and
keep diverging, as with OpenTofu's built-in state encryption[^encryption], so
check each feature you rely on before you switch.

## Worked example

**The situation.** A shop runs one environment from code: a network, a database
that holds orders, three application servers and a firewall rule. A pull request
moves the database to another zone and updates the server image. Last night,
during an incident, someone opened an extra port in the firewall by hand. These
are givens of the exercise. Your job is to ship the change without losing an
order.

**Step 1 — Plan in the pipeline and read the dangerous lines.** The pipeline
posts the plan on the pull request. For this exercise, the zone and the image
cannot change in place, so the plan says:

- The database: replace.
- The three servers: replace.
- The firewall rule: update, which closes the hand-opened port.

That is four objects destroyed and four created, plus one update.

**Step 2 — Let a policy stop the data loss.** The check from
[Policy checks and tests](#policy-checks-and-tests) finds a delete on a
database, so the merge is blocked. Replacing the servers passes, because they
hold no data.

**Step 3 — Decide on the drift.** The port was opened for a reason, so ask the
person who did it. If the need is permanent, add it to the code. If not, let the
apply close it. Either way, the decision is now written in a review.

**Step 4 — Move the data in separate changes.** One plan cannot copy orders, so
split the work. Each step is its own pull request and its own plan.

```mermaid
flowchart TD
    accTitle: Moving a database without losing data
    accDescr: Add a replica in the new zone, wait until it has caught up, switch the application to it, and only later remove the old database.
    A[Add replica in new zone] --> B[Wait for it to catch up]
    B --> C[Switch writes to it]
    C --> D[Watch and keep the old one]
    D --> E[Remove the old database]
```

_Figure: The destroy comes last, in its own change, after the data lives
somewhere else._

This is a
[zero-downtime migration](../../system-design/interview-problems/zero-downtime-migration.md),
and [replication](../../system-design/core-concepts/replication.md) explains
catching up. The policy from step 2 blocks the last change as well. This time a
person confirms that the data has moved, and approves the delete.

**Step 5 — Replace the servers safely.** Create new servers before destroying
old ones, so that capacity never drops. In Terraform this is
`create_before_destroy`, which needs names that can exist twice[^lifecycle].

**Step 6 — Limit the next mistake.** Put the database and network in one state,
and the servers in another. A routine image update then cannot plan a change to
the orders.

**What this did not solve.** Code and policy cannot prove that the data is
correct after the switch. That needs a check on the data itself and a
[backup you have restored](../../system-design/reliability/backups.md#a-backup-you-have-restored).
**The result** is a change in which no step destroys the only copy of anything.

## In an interview

**Bring it up when** the design needs environments that match, repeatable
recovery, or a safe way for many teams to change shared systems.

**Say it in one breath:** "I'd keep the infrastructure in version control and
plan on every pull request. A policy blocks destructive changes to data stores.
The state is remote, encrypted, locked and split by blast radius."

**Expect these follow-ups:**

- What is in the state file, and what happens if you lose it?
- Someone changed production by hand. What do you do?
- How do you stop a change from deleting a database?
- Push from CI or pull with GitOps, and why?

## Self-check

<details>
<summary>Why does a declarative tool need a state file at all?</summary>

The cloud does not know your block names. The state links each declared resource
to a real identifier. So the tool can tell "change this one" from "create
another", and it knows what to destroy when a block disappears.

</details>

<details>
<summary>A plan shows <code>-/+</code> on a database. What does that mean, and what do you do?</summary>

The database will be replaced because a setting cannot change in place. Do not
apply it as it is. Move the data first, for example with a replica in the new
configuration, and remove the old database in a later change.

</details>

<details>
<summary>Someone edits a server's settings in the console. When does the tool notice?</summary>

Only when something reads the real object again: a plan that refreshes, a
scheduled drift check, or a reconciliation loop. Noticing is not repairing: Argo
CD, for example, reverts the edit only with self-heal on[^argo]. A tool that
compares only code with state does not notice.

</details>

## Related

- [Continuous Integration and Delivery](./continuous-integration.md) — the
  pipeline that runs the plan and the checks.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — how to move traffic to replacement servers.
- [Bulkhead](../../system-design/reliability/bulkhead.md#cells) — the blast
  radius idea behind splitting state.
- [Leases and Fencing](../../system-design/distributed-coordination/leases-and-fencing.md)
  — why a lock alone can still let a slow writer through.
- [Testing Strategy](../testing/testing-strategy.md) — how to choose between
  cheap checks and real ones.
- [Design a Zero-Downtime Migration](../../system-design/interview-problems/zero-downtime-migration.md)
  — moving data while the system keeps serving.

## Sources

[^state]:
    HashiCorp, "State." Terraform documentation. Accessed December 2026.
    <https://developer.hashicorp.com/terraform/language/state>

[^plan]:
    HashiCorp, "terraform plan command reference." Terraform documentation.
    Accessed December 2026.
    <https://developer.hashicorp.com/terraform/cli/commands/plan>

[^lock]:
    HashiCorp, "State: Locking." Terraform documentation. Accessed
    December 2026.
    <https://developer.hashicorp.com/terraform/language/state/locking>

[^sensitive]:
    HashiCorp, "Manage sensitive data in your configuration." Terraform
    documentation. Accessed December 2026.
    <https://developer.hashicorp.com/terraform/language/manage-sensitive-data>

[^tofuwo]:
    OpenTofu, "Write-only attributes." OpenTofu documentation. Accessed
    December 2026.
    <https://opentofu.org/docs/language/ephemerality/write-only-attributes/>

[^announce]:
    Armon Dadgar, "HashiCorp adopts Business Source License." HashiCorp
    blog, 2023.
    <https://www.hashicorp.com/en/blog/hashicorp-adopts-business-source-license>

[^license]:
    HashiCorp, "LICENSE." Terraform source repository. Accessed December 2026.
    <https://github.com/hashicorp/terraform/blob/main/LICENSE>

[^lifecycle]:
    HashiCorp, "lifecycle meta-argument reference." Terraform documentation.
    Accessed December 2026.
    <https://developer.hashicorp.com/terraform/language/meta-arguments/lifecycle>

[^planjson]:
    HashiCorp, "JSON Output Format." Terraform documentation. Accessed
    December 2026.
    <https://developer.hashicorp.com/terraform/internals/json-format>

[^encryption]:
    OpenTofu, "State and Plan Encryption." OpenTofu documentation. Accessed
    December 2026. <https://opentofu.org/docs/language/state/encryption/>

[^manifesto]:
    OpenTofu, "The OpenTofu Manifesto." 2023. <https://opentofu.org/manifesto/>

[^pulumi]:
    Pulumi, "How Pulumi IaC works." Pulumi documentation. Accessed
    December 2026.
    <https://www.pulumi.com/docs/iac/guides/basics/how-pulumi-works/>

[^gitops]:
    OpenGitOps, "GitOps Principles v1.0.0." OpenGitOps project. Accessed
    December 2026.
    <https://raw.githubusercontent.com/open-gitops/documents/v1.0.0/PRINCIPLES.md>

[^argo]:
    Argo CD, "Automated Sync Policy." Argo CD documentation. Accessed
    December 2026.
    <https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/>

[^immutable]:
    Kief Morris, "Immutable Server." martinfowler.com, 2013.
    <https://martinfowler.com/bliki/ImmutableServer.html>

[^opa]:
    Open Policy Agent, "Terraform." OPA documentation. Accessed December 2026.
    <https://www.openpolicyagent.org/docs/terraform>

[^tftest]:
    HashiCorp, "Tests." Terraform documentation. Accessed December 2026.
    <https://developer.hashicorp.com/terraform/language/tests>
