---
title: Threat Modeling
summary:
  A structured look at a design that asks what can go wrong and what to do about
  it, early enough to change the design.
type: concept
status: reviewed
tags: [security, design]
last-verified: 2026-12-30
aliases: [threat model, threat modelling]
terms:
  Attack surface: "#four-questions"
  Trust boundary: "#drawing-the-system"
  Data flow diagram: "#drawing-the-system"
  STRIDE: "#finding-threats"
  Attack tree: "#finding-threats"
  DREAD: "#ranking-what-you-found"
  CVSS: "#ranking-what-you-found"
  Residual risk: "#deciding-what-to-do"
  Defense in depth: "#deciding-what-to-do"
requires:
  - ../networking-and-security/authentication-and-authorization.md
---

# Threat Modeling

## TL;DR

- Threat modeling is a design review with one subject, which is how the system
  can be attacked or misused. It asks what you are working on, what can go
  wrong, what you will do, and whether you did a good job.
- Draw how data moves and mark each **trust boundary**, which is a line where
  data passes between parts that do not trust each other. Look there first.
- **STRIDE** is a checklist of six kinds of threat. It helps you remember what
  to ask, but it does not find everything.
- Every threat ends with a decision: mitigate, accept, transfer or avoid. Risk
  that stays afterwards is written down.
- Small and early beats complete and late. One hour on one feature is a useful
  start.

## Why it matters

A _threat_ is anything that could happen to a system and have an unwanted
effect, whether somebody intends it or not[^stride]. Some threats come from a
coding mistake, such as a query built from user input. Many come from the
design, such as an endpoint that hands any file to anyone. A request for
`/files/812` looks up file 812, reads it, and returns it. A code reviewer who
reads one function at a time can easily miss the second kind. Every line does
what it was written to do, and no line asks whose file 812 is.

Threat modeling looks for those problems by studying a description of the system
instead of the running code. The Threat Modeling Manifesto, written by a group
of practitioners, defines it as analyzing representations of a system to
highlight concerns about security and privacy[^manifesto]. A representation can
be a diagram on a whiteboard, so you can start before any code exists. Changing
a box on a whiteboard costs a few minutes, while changing a released design
means migrating data and callers.

The work does not need a security specialist to begin. The Manifesto says anyone
who cares about a system's security can do it, and it names the "Hero Threat
Modeler" as a habit to avoid[^manifesto]. The people who built the system know
where the shortcuts are.

## How it works

### Four questions

Adam Shostack frames the whole activity as four questions.[^four]

1. **What are we working on?** Draw the system, or the part that is changing.
2. **What can go wrong?** List the threats.
3. **What are we going to do about it?** Decide on each one.
4. **Did we do a good job?** Check the diagram, the list and the fixes.

The Manifesto uses the same questions, and words the last one as "good enough
job"[^manifesto]. It also sets priorities that help when time is short. It
values finding and fixing design problems over checkbox compliance, and it
values continuous refinement over a single delivery[^manifesto].

The first question often reveals the _attack surface_, which is every place
where somebody outside can send data into the system or get data out[^surface].
Public endpoints, upload forms, message queues fed by partners and admin
consoles all belong to it. A smaller surface is easier to defend, so removing an
unused endpoint is a security fix.

### Drawing the system

A _data flow diagram_ shows where data comes from, where it goes and what
touches it. It has four kinds of element[^msdn]:

| Element         | What it is                                 | Example                        |
| --------------- | ------------------------------------------ | ------------------------------ |
| External entity | A person or system outside your control    | A user's browser               |
| Process         | Code that runs                             | An API server, a worker        |
| Data store      | Data at rest                               | A database, a file bucket      |
| Data flow       | Data in motion, usually over some protocol | An HTTPS request, a queue read |

Then add _trust boundaries_. A trust boundary marks where trusted and untrusted
elements meet[^msdn], such as the line between a browser and your server. The
receiver cannot assume that data from across the line is honest, so each flow
that crosses one needs a check.

```mermaid
flowchart TD
    accTitle: Data flow diagram of a file upload feature
    accDescr: A browser sits outside the trust boundary. It asks the API for an upload link and sends the file to the file store. Inside the boundary the API writes a record, and a preview worker reads each file and writes a preview.
    U["User's browser"]
    subgraph B["Trust boundary: your cloud"]
        A("API")
        D[("File records")]
        S[("File store")]
        W("Preview worker")
    end
    U -->|request| A
    U -->|upload, download| S
    A --> D
    S -->|file| W
    W -->|preview| S
```

_Figure: Two flows cross the boundary, and one of them goes straight to the file
store without passing through your API._

Draw the boundary inside your own system too. The preview worker reads bytes
that a stranger chose, so what it reads is untrusted even though the file
already sits in your store. A network you own is also no proof of who is
calling, which is the starting point of
[zero trust](../networking-and-security/mtls.md#why-it-matters).

Some habits keep a diagram honest[^msdn]:

- Give every data store somebody who writes it and somebody who reads it.
- Never let data move by itself. A process always reads and writes it.
- Merge similar elements inside one boundary, so the main shape stays visible.
- Draw what you do not control as an external entity, because an attacker is
  free to make it do anything.

### Finding threats

**STRIDE** is one of the most common checklists[^guide]. Loren Kohnfelder and
Praerit Garg defined it inside Microsoft in 1999, to identify threats during the
design of a product[^stride]. Each letter is a way to break one property you
want[^msdn]:

| Letter and threat          | Property it breaks | In one question                              |
| -------------------------- | ------------------ | -------------------------------------------- |
| **S**poofing               | Authentication     | Can someone pretend to be someone else?      |
| **T**ampering              | Integrity          | Can someone change data they should not?     |
| **R**epudiation            | Non-repudiation    | Can someone deny an action, unchallenged?    |
| **I**nformation disclosure | Confidentiality    | Can someone read what they should not?       |
| **D**enial of service      | Availability       | Can someone stop others from using it?       |
| **E**levation of privilege | Authorization      | Can someone gain rights they were not given? |

[Authentication and authorization](../networking-and-security/authentication-and-authorization.md#two-questions-two-checks)
have their own entry. _Non-repudiation_ means that a person cannot later deny
what they did, usually because a trustworthy record exists.

A common shortcut, called _STRIDE per element_, asks only the letters that
usually apply to each kind of element[^shostack08]. This is the table Microsoft
engineers published[^msdn]:

| Element         | S   | T   | R   | I   | D   | E   |
| --------------- | --- | --- | --- | --- | --- | --- |
| External entity | yes |     | yes |     |     |     |
| Process         | yes | yes | yes | yes | yes | yes |
| Data store      |     | yes |     | yes | yes |     |
| Data flow       |     | yes |     | yes | yes |     |

Try the last row on the upload arrow of the diagram above. _Tampering_: can
someone swap the file on its way to the store? _Information disclosure_: can
someone else read it on the way? _Denial of service_: can someone send so many
bytes that the store fills up? The third question already finds a threat,
because nothing in the diagram limits the size.

Shostack's 2008 version of the table differs in one cell. It puts a question
mark under repudiation for data stores. The question applies when the store
holds logs, since an attacker may delete them[^shostack08]. The table comes from
the problems Microsoft issued fixes for, and its author makes no claim that it
fits every system[^shostack08].

One study measured how well STRIDE works with beginners. It followed 57
final-year master's students, who worked in teams of about four and had no
earlier practice[^scandariato]. Their reports were mostly correct, with 19 to
24% of the listed threats wrong. They were far from complete, though, because
they missed 64 to 69% of the threats. In the first two years of the study, each
valid threat cost about 33 minutes of one person's time to identify. A third
group, on a more complex system, was slower, but that difference was not
statistically significant[^scandariato]. Students are weak evidence about an
experienced team. The safe reading is that a finished STRIDE table is not proof
of safety.

An **attack tree** works from the other end. Bruce Schneier described it in
1999: the attacker's goal is the root, and the ways to reach it are the
branches[^trees]. Most branches are alternatives, called OR nodes, where any one
is enough. An AND node lists steps that must all succeed.

```mermaid
flowchart LR
    accTitle: Attack tree for reading another team's file
    accDescr: The goal is to read another team's file. The attacker can change a file ID in a request, steal a member's session, use a leaked download link, or take over the preview worker, which needs both a parser flaw and a worker that can read all files.
    G["Read another team's file"]
    G --> I["Change the file ID"]
    G --> C["Steal a member's session"]
    G --> L["Use a leaked link"]
    G --> W["AND: take over worker"]
    W --> P["Flaw in the parser"]
    W --> R["Worker reads all files"]
```

_Figure: Any one branch reaches the goal. The worker branch needs both of its
steps, so removing either one closes it._

You can attach a value to each leaf, such as a cost. An OR node then takes its
cheapest child and an AND node adds its children, which shows the cheapest route
to the goal[^trees].

Give the tree some invented costs, in hours of the attacker's work. Changing the
file ID takes 1, using a leaked link 20, and stealing a session 30. The parser
flaw takes 80, and the worker already reads all files, so that step adds 0. The
AND node costs 80 + 0 = 80, and the goal costs 1. Hardening the parser first
would change nothing for this attacker. An ownership check removes the cheapest
branch, and the goal then costs 20.

Use a tree when one outcome worries you, and STRIDE when you do not yet know
what to worry about. Not everyone agrees that trees suit a whole team.
Shostack's guide now lists them as deprecated, because building one takes
substantial security expertise[^guide].

### Ranking what you found

A list of thirty threats needs an order. The older answer was **DREAD**, which
rates each threat on damage, reliability (or reproducibility), exploitability,
affected users and discoverability, and then averages the
ratings[^leblanc][^guide].

Its scoring did not hold up. David LeBlanc co-wrote the book that documented it.
In 2007 he wrote that the five factors were reasonable but the average was not.
A minor nuisance can score the same as a disaster that is only hard to
discover[^leblanc]. Rate a nuisance 1 for damage and 10 for the other four, and
the average is 41 ÷ 5 = 8.2. Rate a disaster 1 for discoverability and 10 for
the other four, and the average is 8.2 again. LeBlanc also could not tell a
discoverability of 6 from one of 7. So he proposed three levels per factor and a
different formula[^leblanc].

Shostack, who then owned Microsoft's threat modeling process, wrote in 2008 that
DREAD may work for some systems. For software design, however, he found that it
seemed to add numbers without defining their scales. A rating can then look
calculated when it is not[^shostack08]. Shostack's current guide marks DREAD as
deprecated[^guide].

**CVSS**, the Common Vulnerability Scoring System, is what you will see on
public vulnerability reports. It is at version 4.0 as of December 2026. It gives
a score from a fixed set of questions about a vulnerability. Its own guide warns
that the base score measures _severity_, which is how bad the flaw is in itself.
It should not be used alone to judge risk[^cvss]. Risk also depends on who is
exploiting the flaw and where your system runs. CVSS covers those with separate
threat and environmental metrics[^cvss]. It suits a known flaw in a library
better than a design worry that has no code yet.

For a design review, a coarse rank is usually enough. Ask how bad the outcome
is, and how much effort and access the attacker needs. Answer each with high,
medium or low, and write the reason beside it. The reason is what a colleague
can argue with, and a score of 6.4 gives them nothing to argue with.

### Deciding what to do

Each threat gets one of four answers. NIST, the US standards institute, lists
these and adds _sharing_ risk with another party[^nist39].

| Response | Meaning                        | For an upload feature                  |
| -------- | ------------------------------ | -------------------------------------- |
| Mitigate | Make it less likely or harmful | Check ownership on every download      |
| Accept   | Keep it, knowingly             | A member can upload an offensive photo |
| Transfer | Another party carries it       | Buy insurance, or use a payment firm   |
| Avoid    | Do not do the risky thing      | Do not accept archive files at all     |

To mitigate, Microsoft's process preferred redesign first, then standard
mechanisms such as access lists, then custom ones with caution. Accepting the
risk, following policy, came last[^shostack08]. A redesign that removes the
threat beats a control that somebody can misconfigure.

Two principles shape good mitigations. **Least privilege** says that every
program and user should have only the rights that the job needs[^saltzer]. It
limits the damage from accidents and errors[^saltzer], and from a stolen
account. A preview worker that can read only the file it is converting loses one
file when taken over, instead of all of them.

**Defense in depth** is a strategy that sets up varied barriers across several
layers[^nist39], so that one failure does not decide the outcome. Size limits, a
patched parser and a sandbox each cover what another misses.

**Residual risk** is what remains after your controls. Write it down with a name
beside it, because accepting a risk is a decision. An unrecorded one looks like
an oversight six months later.

### Keeping it current

A threat model describes one version of a design, so it goes stale when the
design changes. The Manifesto asks for threat modeling that follows design
changes in small, manageable pieces[^manifesto]. In practice:

- Review the model when a change adds a flow, a data store, an outside party or
  a new kind of user. A change inside one element rarely needs it.
- Keep the diagram and the list next to the code, so a change can update both.
- File each mitigation as an ordinary ticket. Shostack reports that treating
  threats as bugs helped, because teams already know how to handle
  bugs[^shostack08].
- Turn mitigations into tests where you can. "A member of team B gets a refusal
  for team A's file" is a test that keeps holding.

## Trade-offs

The main cost is time, and the list of questions grows with each element you
draw. The second cost is false confidence, because a long document can look
complete while the study above shows how much a STRIDE pass can
miss[^scandariato].

| Approach                       | Good at                            | Weak at                              |
| ------------------------------ | ---------------------------------- | ------------------------------------ |
| Open discussion                | Quick to start                     | Gaps, even with experts[^shostack08] |
| STRIDE on a data flow diagram  | Repeatable prompts for non-experts | Long lists, and missed threats       |
| Attack tree                    | One goal, studied in depth         | Needs you to know the goal first     |
| Penetration test (paid attack) | Proves real flaws in a real build  | Arrives after the design is built    |

These work together. A threat model tells testers where to look, and test
results show what the model missed. Threat modeling also does not replace fixing
known flaw types in code, such as [injection](./injection-attacks.md), or
watching [the libraries you depend on](./software-supply-chain.md).

## Worked example

**The situation.** A web app for teams gets a new feature. Members upload files
up to 10 MB, the app makes a preview image, and teammates download the file. The
browser uploads straight to object storage with a
[presigned URL](../core-technologies/amazon-s3.md#presigned-urls), which is a
link that grants one operation for a limited time. The first design serves
downloads from the app's own web address. These are givens of the exercise, and
the diagram above is this system. You have one hour and three people who build
it.

**Step 1 — Plan the hour.** This split is a suggestion, not a standard:

| Minutes | Question              | Output                                |
| ------- | --------------------- | ------------------------------------- |
| 10      | What are we building? | The diagram, with boundaries          |
| 25      | What can go wrong?    | A raw list, no debate about fixes     |
| 20      | What will we do?      | A response and an owner for each item |
| 5       | Did we do a good job? | Gaps noted, next review date          |

**Step 2 — Size the search.** The diagram has one external entity, two
processes, two data stores and four connections. Count each two-way connection
once. STRIDE per element then gives 2 + 2×6 + 2×3 + 4×3 = 32 questions. In 25
minutes that is under a minute each. Start at the flows that cross the boundary,
and pass quickly over questions with no answer.

**Step 3 — List what can go wrong.** Seven threats survive the first pass. Turn
on controls and watch which of them close.

```figure
name: upload-threats
alt:
  A data flow diagram of a file upload feature with seven numbered threats on the
  API, the file store and the preview worker. Turning on controls changes each
  threat to reduced or closed.
guide:
  - "**Boxes** are parts of the system. The dashed line is the trust boundary
    between the user's browser and your servers."
  - "**T1 to T7** are threats, shown on the part they hit and listed below with
    the reason for their state."
  - "**Filled tags** are open. **Dashed tags** are reduced, which means some
    risk remains. **Faint tags** are closed."
  - "The rules are a simplification made for this exercise. A real control closes
    a threat only if it is built and configured correctly."
  - "Try the ownership check alone, then add the login check. Then turn on
    everything and see which threats never close."
```

_Figure: Some controls depend on others, and two threats are still only reduced
with every control on._

With only the ownership check on, T3 stays open. The server cannot compare the
file's team with the user's team while it does not know the user. Add the login
check, and T1 and T3 both close. With everything on, T4 and T5 stay dashed, and
they return in Step 6 as residual risk.

T6 shows a limit of the per-element table. It is filed as elevation of privilege
on the file store, a cell that the table leaves empty. The store answers web
requests, so an uploaded page can act with the rights of whoever opens it. Keep
such a threat even when the table has no cell for it.

**Step 4 — Decide on each.** Order them by harm and ease, then assign a
response.

| Threat                       | Rank   | Response                                          |
| ---------------------------- | ------ | ------------------------------------------------- |
| T3 Another team's file       | High   | Mitigate: check the file's team on every request  |
| T1 Stranger gets upload link | High   | Mitigate: require a login                         |
| T5 Parser takeover           | High   | Mitigate: patch, and sandbox with minimal rights  |
| T6 Uploaded page runs script | High   | Mitigate: serve files from a separate domain      |
| T2 Overwrite by file name    | Medium | Mitigate by design: the server generates the name |
| T4 Storage filled            | Medium | Mitigate with a size cap, accept the rest for now |
| T7 Denied deletion           | Low    | Mitigate: log who deleted what, and when          |

The OWASP file upload guidance supports most of these[^owasp]. It advises
allowing only authorized users and generating the stored name. It also advises a
size limit, a separate host for files and least privilege on file permissions.
It also says that no single technique is enough.

For T3, the check belongs on the server, at the point that
[issues each download link](../networking-and-security/authentication-and-authorization.md#where-to-enforce).
Making IDs hard to guess helps, but it is not the check. For T6, the separate
domain works because a browser keeps pages from different
[origins](./cross-origin-requests.md#the-same-origin-policy) apart.

**Step 5 — Check the upload path itself.** A presigned link lets the browser
skip your API, so your API cannot inspect the bytes on their way in. The storage
service has to enforce the size limit when the bytes arrive, and services differ
in how:

- Amazon S3 accepts a range of sizes as a condition in a _POST policy_[^s3post].
  The policy is a signed set of rules for a browser form upload. A presigned PUT
  link carries no such policy.
- Google Cloud Storage accepts a size range on a PUT, through the
  `x-goog-content-length-range` header[^gcs]. Sign the header into the link, so
  the client cannot leave it out.

So on S3 this feature should use the POST form. You can also check the object
before anything uses it. That check protects the preview worker, but the large
file is already stored. A file should stay invisible to teammates until it
passes its checks.

**Step 6 — Write down the residual risk.** Three items stay after all controls:

- A new flaw in the image library can still run code inside the sandbox (T5).
- Many accounts uploading files under the cap can still grow the bill (T4). A
  per-team quota and [rate limiting](../reliability/rate-limiting.md) would cut
  it further.
- A member whose session is stolen looks like that member. The login design has
  to answer this, and it was outside this hour.

**What threat modeling did not solve.** It did not prove that the code enforces
any of these decisions, so T3 and T1 become automated tests. It also covered one
feature, not the accounts, the admin tools or the build system around it.

**The result.** An hour gives a diagram, seven decided threats, three recorded
residual risks and a list of tickets.

## In an interview

**Bring it up when** a design takes input from outside, stores other people's
data, or runs something a user supplied. Also use it when the interviewer asks
"how would you secure this?", because it gives the answer a shape.

**Say it in one breath:** "I'll draw the data flows and mark the trust
boundaries. At each crossing I'll walk through STRIDE, pick the few threats that
matter most, and say which I fix and which I accept."

**Then show judgment.** Pick two or three concrete threats for this system
instead of reciting all six letters. Name the control, what it costs and what
risk remains.

**Expect these follow-ups:**

- How do you decide which threat to fix first? (Harm and attacker effort, with a
  reason. Explain why an averaged score misleads.)
- What if the check on one layer fails? (Defense in depth and least privilege.)
- When do you redo the model? (New flow, store, outside party or user type.)
- How do you know you found everything? (You do not. Testing, review and
  [incident findings](../../software-engineering/working-in-a-team/postmortems.md)
  feed back into the model.)

## Self-check

<details>
<summary>A file already sits in your own bucket. Why does the worker that reads it still sit on a trust boundary?</summary>

An outsider chose its bytes. Storing the file did not check them, so the parser
receives untrusted input and needs limits and minimal rights.

</details>

<details>
<summary>Which STRIDE letters does the per-element table ask about a data store, and when do you add one?</summary>

Tampering, information disclosure and denial of service. Add repudiation when
the store holds logs, because deleting them lets someone deny an action.

</details>

<details>
<summary>The team adds a feature that emails uploaded files to a partner. Do you revisit the model?</summary>

Yes. It adds a flow and an outside party, so data now crosses a new trust
boundary. Ask who may trigger the send, what the partner receives and what
record remains.

</details>

## Related

- [Authentication and Authorization](../networking-and-security/authentication-and-authorization.md)
  — the controls that answer spoofing and elevation of privilege.
- [Injection and Cross-Site Scripting](./injection-attacks.md) — the flaws that
  turn untrusted data into commands.
- [Cross-Origin Requests and CSRF](./cross-origin-requests.md) — the browser
  rules behind the separate download domain.
- [Software Supply Chain](./software-supply-chain.md) — threats that arrive
  through the code you did not write.
- [Multi-Tenancy](./multi-tenancy.md) — keeping one team's data from another
  across a whole system.
- [Handling Personal Data](./personal-data.md) — what changes when the data
  describes people.

## Sources

[^manifesto]:
    Braiterman, Shostack, Marcil, de Vries, Michlin, Wuyts, and others. "Threat
    Modeling Manifesto." <https://www.threatmodelingmanifesto.org/> Accessed
    December 2026.

[^four]:
    Shostack. "Shostack's Four Question Frame for Threat Modeling."
    <https://github.com/adamshostack/4QuestionFrame> Accessed December 2026.

[^stride]:
    Kohnfelder, Garg. "The threats to our products." Microsoft, 1999.
    <https://shostack.org/files/microsoft/The-Threats-To-Our-Products.docx>

[^msdn]:
    Hernan, Lambert, Ostwald, Shostack. "Uncover Security Design Flaws Using The
    STRIDE Approach." MSDN Magazine, November 2006.
    <https://learn.microsoft.com/en-us/archive/msdn-magazine/2006/november/uncover-security-design-flaws-using-the-stride-approach>

[^shostack08]:
    Shostack. "Experiences Threat Modeling at Microsoft." Modeling Security
    Workshop, 2008.
    <https://shostack.org/files/papers/modsec08/Shostack-ModSec08-Experiences-Threat-Modeling-At-Microsoft.pdf>

[^scandariato]:
    Scandariato, Wuyts, Joosen. "A descriptive study of Microsoft's threat
    modeling technique." Requirements Engineering, 2015. Author manuscript.
    <https://lirias.kuleuven.be/server/api/core/bitstreams/b8a29c99-0e92-401f-949e-a75fe2e5ce95/content>

[^trees]:
    Schneier. "Attack Trees." Dr. Dobb's Journal, 1999.
    <https://www.schneier.com/academic/archives/1999/12/attack_trees.html>

[^leblanc]:
    LeBlanc. "DREADful." Microsoft blog, 2007.
    <https://learn.microsoft.com/en-us/archive/blogs/david_leblanc/dreadful>

[^guide]:
    Shostack + Associates. "The Ultimate Beginner's Guide to Threat Modeling."
    <https://shostack.org/resources/threat-modeling.html> Accessed
    December 2026.

[^cvss]:
    FIRST. "Common Vulnerability Scoring System version 4.0: User Guide."
    <https://www.first.org/cvss/v4.0/user-guide> Accessed December 2026.

[^nist39]:
    NIST. "Managing Information Security Risk." SP 800-39, 2011.
    <https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-39.pdf>

[^saltzer]:
    Saltzer, Schroeder. "The Protection of Information in Computer Systems."
    Proceedings of the IEEE, 1975.
    <https://www.cs.virginia.edu/~evans/cs551/saltzer/>

[^surface]:
    OWASP. "Attack Surface Analysis Cheat Sheet."
    <https://cheatsheetseries.owasp.org/cheatsheets/Attack_Surface_Analysis_Cheat_Sheet.html>
    Accessed December 2026.

[^s3post]:
    Amazon Web Services. "POST Policy." Amazon S3 Developer Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html>
    Accessed December 2026.

[^gcs]:
    Google Cloud. "HTTP headers and query string parameters for XML API." Cloud
    Storage documentation.
    <https://docs.cloud.google.com/storage/docs/xml-api/reference-headers>
    Accessed December 2026.

[^owasp]:
    OWASP. "File Upload Cheat Sheet."
    <https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html>
    Accessed December 2026.
