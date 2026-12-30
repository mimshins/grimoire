---
title: Handling Personal Data
summary:
  How to collect less data about people, know where every copy is, delete it for
  real, and publish numbers without exposing anyone.
type: concept
status: reviewed
tags: [security, privacy, databases]
last-verified: 2026-12-30
aliases: [privacy engineering, data privacy, PII]
terms:
  Personal data: "#what-counts-as-personal"
  Pseudonymization: "#what-counts-as-personal"
  Data minimization: "#collect-less"
  Data map: "#knowing-where-it-is"
  Right to erasure: "#deleting-for-real"
  k-anonymity: "#anonymous-is-harder-than-it-looks"
  Differential privacy: "#anonymous-is-harder-than-it-looks"
requires:
  - ./threat-modeling.md
---

# Handling Personal Data

## TL;DR

- **Personal data** is any information about a person who can be identified,
  directly or indirectly. Replacing names with codes does not end that for
  anyone who can undo the codes.
- The cheapest data to protect and delete is the data you never collected. Give
  every field a purpose and an expiry date.
- One record turns into many copies in caches, indexes, logs, backups, a
  warehouse, vendors and models. A **data map** lists them, and deletion is a
  pipeline that visits each one and checks the result.
- Removing names does not make a dataset anonymous, because the remaining
  columns often single people out.
- **Differential privacy** adds calibrated noise to published numbers, so that
  one person's presence barely changes what anyone can learn.

## Why it matters

A user asks you to delete their account. You run one `DELETE` on the users
table, and the request looks done. The email address is still in yesterday's
backup, in the search index, in a log line and in an email vendor's list.

Laws turn that gap into your problem. The European Union's General Data
Protection Regulation (GDPR) lets a person ask for erasure on listed grounds.
The organization must then erase without undue delay, unless an exception
applies[^gdpr]. So someone has to know where the copies are.

The second problem appears when you share data. A team removes names, calls the
file anonymous and publishes it. In 2000, Latanya Sweeney estimated from 1990
census data that 87% of the US population was likely unique on three facts
alone. The facts were five-digit ZIP code (a postal code), gender and date of
birth[^sweeney]. A later study got 63% for the 2000 census and 61% for 1990, and
its author could not explain the gap to 87%. Most people were still
unique[^golle].

This entry is about engineering. It is not legal advice, so ask a lawyer what a
law requires of your system.

## How it works

### What counts as personal

The GDPR defines _personal data_ as any information about an identified or
identifiable natural person. _Identifiable_ means that someone can work out who
the person is, directly or indirectly. The definition names identifiers such as
a name, an identification number, location data and an online identifier[^gdpr].

So the test reaches far past names and emails. A device identifier, an IP
address in a log, or a list of places visited can all point to one person.

_Pseudonymization_ means replacing the identifying parts, so that the data
cannot be tied to a person without extra information. That extra information
must be kept apart and protected[^gdpr]. A table of `user_8f3a` rows, with the
code-to-person table locked elsewhere, is the usual shape.

Pseudonymized data is still personal data for whoever can reverse it. The GDPR's
recital 26, a part of its explanatory preamble, says to treat such data as
information about an identifiable person. It asks you to count all the means
reasonably likely to be used to identify someone, by you or by another person.
Truly anonymous information falls outside the regulation[^gdpr].

One question separates the two: can somebody still get from a row back to a
person, with means they are reasonably likely to use? The open question is who
counts as "somebody", and the decisions below turn on it.

In September 2025 the EU's top court decided _EDPS v SRB_ under the GDPR's
sister regulation for EU institutions, which has essentially the same
definition. Pseudonymized data is not personal in every case and for every
person. A recipient who cannot undo the codes, even by cross-checking other
data, may hold data that is not personal for it. The sender still holds personal
data, and it still had to tell people about the recipient[^srb].

The European Data Protection Board (EDPB), which groups the EU regulators,
published draft guidance in July 2026 that also looks at each party's means. A
processor is a company that works on the data on your instructions. The draft
treats it the same as you[^anon]. In October 2026 the Council of the EU, a
lawmaking body, agreed a negotiating position that would write a similar rule
into the GDPR[^council]. That is not law, and as of December 2026 the European
Parliament's committees have not yet decided on their position[^oeil].

> [!WARNING]
> A plain hash of an email address is a weak pseudonym. Anyone with a list of
> addresses can hash each one and match it. A keyed hash such as
> [HMAC](../networking-and-security/hashing-encoding-encryption.md#hmac) needs
> the key to do that, so keep the key away from the data.

Other laws draw the lines differently. California's CCPA is one example. It
applies to for-profit businesses that pass a revenue or data-volume threshold,
and it gives them 45 days to answer a deletion request, extendable once. Its
right to delete covers information collected _from_ the consumer, and it lists
its own exceptions, including debugging[^ccpa]. The GDPR's right covers data
_concerning_ the person, wherever it came from, with a one-month reply
deadline[^gdpr]. Check which laws apply before you design to one of them.

### Collect less

The GDPR sets principles that read like design rules[^gdpr]:

- **Purpose limitation.** Collect data for stated purposes, and do not reuse it
  in a way that is incompatible with them.
- **Data minimization.** Collect only what is adequate, relevant and necessary
  for the purpose.
- **Storage limitation.** Keep data in identifying form no longer than the
  purpose needs.
- **Protection by default.** The amount collected, the retention time and who
  can see it should default to the least the purpose needs.

In practice, you ask what each field is for before you add it. An age check
needs "over 18", so storing that answer avoids holding a birth date. A field
with no purpose has no reason to exist, and it can still leak.

Keys matter too. An email used as a primary key or in a URL spreads into foreign
keys and access logs, so use a random internal identifier.

Retention needs a number and a mechanism. "Delete inactive accounts after two
years" is a rule only when a job enforces it. The EDPB reviewed how 764
organizations handle erasure. Some of them, especially small ones, struggled to
set retention periods. One good practice it recorded is a _deletion matrix_, a
table of data types, the legal basis for each and its retention period[^cef].

### Knowing where it is

A _data map_ lists each kind of personal data and every system that holds a
copy. For each copy it says why it is there, how long it stays and how you
remove it. The GDPR requires a related record of processing activities, with
purposes, categories of data, recipients and, where possible, erasure time
limits. Some organizations with fewer than 250 people are exempt[^gdpr].

A primary database is only the start, because each copy forgets in its own way:

| Copy                    | What happens to a deletion                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary database        | The row disappears from queries, but old versions can stay on disk until cleanup such as PostgreSQL's [VACUUM](../core-technologies/postgresql.md#vacuum).                                                                                                        |
| Cache                   | The entry lives until you [invalidate it or it expires](../core-concepts/caching.md#expiry-and-invalidation).                                                                                                                                                     |
| Search index            | Some engines only mark a document as deleted until segments [merge](../core-technologies/elasticsearch.md#the-write-path).                                                                                                                                        |
| Event log or queue      | Messages stay until [retention or compaction](../core-technologies/kafka.md#retention-and-compaction) removes them. Do not forget [dead-letter queues](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues).                                |
| Logs and traces         | Usually expire as a whole. Keep personal data [out of them](../operations/observability.md#logs).                                                                                                                                                                 |
| Backups                 | Old snapshots keep the record until they expire.                                                                                                                                                                                                                  |
| Warehouse and data lake | Copies arrive by [change data capture](../data-and-storage/change-data-capture.md) or batch loads into the [warehouse](../data-and-storage/oltp-vs-olap.md#the-data-warehouse). A delete has to travel the same way, and derived tables need their own treatment. |
| Vendors                 | You have to call their deletion interface or send a request.                                                                                                                                                                                                      |
| Training sets           | Exports and fine-tuning files are copies like any other. Traces from [LLM applications](../../ai-engineering/evaluation-and-safety/llm-observability.md) can hold whole conversations.                                                                            |

A trained model is the hard case. The EDPB's view is that a model trained on
personal data cannot always be considered anonymous. For it to count as
anonymous, the chance of extracting a person's data from it, directly or through
queries, should be insignificant[^opinion]. So record which datasets trained
which model, because retraining without a record is guesswork.

A map drawn by hand goes stale with the next feature. Make the map part of the
code review: a new store or a new vendor adds a row, or the change does not
merge. Draw it next to your
[threat model's data flow diagram](./threat-modeling.md#drawing-the-system),
which shows the same arrows. Rules on where copies may live geographically are
called [data residency](../reliability/multi-region.md#data-residency).

### Deleting for real

The _right to erasure_ is the GDPR's Article 17. It applies on listed grounds,
for example when the data is no longer needed. Another ground is that the person
withdraws the consent it rested on, and no other legal ground remains. It has
exceptions, such as a legal obligation to keep the data. The organization must
say what it did, or why it did not act, within one month. Action on complex or
numerous requests can take two more months, if the person is told why in the
first month. It must also tell recipients of the data about the erasure, unless
that is impossible or takes disproportionate effort[^gdpr].

For engineers, a request is a long-running job across many systems, and any step
can fail. So treat it like any other distributed job.

```mermaid
sequenceDiagram
    accTitle: A deletion pipeline
    accDescr: A verified request is recorded in a ledger, hidden from reads, deleted from each system with retries, and then checked before it is closed.
    participant P as Person
    participant S as Service
    participant L as Ledger
    participant Y as Systems
    P->>S: delete my account
    S->>S: verify identity
    S->>L: record request and due date
    S->>Y: hide from reads
    S->>Y: delete, with retries
    Y-->>S: confirmed
    S->>Y: search for leftovers
    Y-->>S: none found
    S->>L: close with evidence
    S-->>P: what is gone, what expires
```

_Figure: The ledger outlives the data, so an unfinished or restored deletion can
be run again._

Omar, who uses a running app, asks for deletion, and the email vendor is down
that night. His profile is hidden at once, and the database, the cache, and the
search index confirm. The vendor's step fails. Without a ledger, nobody would
know that a step is missing, and he could get the next newsletter. With it, that
step stays open until a retry succeeds, and the request cannot close before.

1. **Verify the requester.** Otherwise anyone can destroy anyone's account.
2. **Record the request** in a _deletion ledger_ with an internal identifier,
   the due date and the state of each step. Keep the ledger free of the data
   itself. If a vendor knows the person only by email, keep that address in the
   job until the vendor confirms. Without it, a retry cannot find the record.
3. **Hide first.** Block reads at once, for example with a `deleted` flag (a
   _soft delete_, which is not erasure). Block new writes too, because a late
   event in a queue can recreate the record.
4. **Delete from each system** in the data map. Make every step
   [idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys), so
   a retry is safe.
5. **Verify.** Query each system for the identifier, and reopen the request if
   something answers.
6. **Keep the evidence.** Store what was deleted where, when and by which check.
   This is your proof, and it lets an auditor follow one request.

The hard part is completeness. Engineers at Facebook described DelF, a framework
in which developers declare how each data type is deleted. The framework then
runs the deletions asynchronously and retries them to completion. It also checks
the declarations against the code and the data. The authors report that it
surfaced thousands of omissions and dozens of mistakes[^delf]. The lesson for a
smaller system is to declare deletion next to the schema, and to test that a
deleted account leaves nothing behind.

#### Backups

Editing old backups is risky, because it can damage the copy you need after an
attack or an outage. The common approach is to let them expire. Google, for
example, says its Google Cloud backup cycle is designed to expire deleted data
within six months of the deletion request[^gcp].

Expiry leaves one trap. A restore brings deleted people back. So keep the ledger
outside the backup, and replay it on every restored system before the system
serves traffic. Keep each ledger entry until the last backup that can hold the
person has expired. The EDPB recommends tracking erasure requests so that
restored systems comply with them. It also found that many organizations had no
specific procedure for erasure requests in backups, and often relied on backups
expiring. It may issue guidance on what "without undue delay" means there[^cef].
Treat that timing as an open legal question, and write down your retention
period.

_Crypto-shredding_ is the other approach. You encrypt each person's data with
its own key and destroy the key to erase it. The mechanism belongs to
[CQRS and Event Sourcing](../data-and-storage/cqrs-and-event-sourcing.md#deleting-personal-data),
where the log cannot change. It only works if the key is really gone. NIST, the
US standards institute, warns about keys that were backed up or escrowed. Do not
rely on such erasure unless you know well how those copies were handled. It also
notes that the encrypted data still exists, so a future weakness in the cipher
could expose it. For data that must stay secret for decades, key destruction may
not be enough[^nist88]. So a nightly backup of the key store undoes the erasure
until it expires, and a cached key works until you clear it. Plaintext copies in
an index or a warehouse are also beyond its reach.

### Anonymous is harder than it looks

_Re-identification_ means linking a record without a name back to a person. It
works by joining on _quasi-identifiers_, which are columns that are harmless
alone and identifying together, such as ZIP code and birth date.

High-detail data is worse still. In 2006 Netflix released movie ratings of about
500,000 subscribers for a public contest, without names. Narayanan and Shmatikov
showed that eight ratings with approximate dates were enough to make 99% of
records unique. Two of the eight could even be wrong, and dates could be off by
14 days. In a small test, they matched two records to public profiles on another
movie site, IMDb. The statistics were strong, but nothing could confirm the
matches[^netflix].

_k-anonymity_ is a first defense. A table is k-anonymous when every combination
of quasi-identifiers is shared by at least _k_ rows, so no row stands alone. You
get there by removing columns or coarsening values, such as a birth year in
place of a date[^ldiv]. Try it:

```figure
name: unique-rows
alt:
  A table of sixteen invented clinic visits without names. Menus coarsen or
  remove ZIP code, birth date and sex, and the table shows how many people are
  still unique and which groups all share one visit reason.
guide:
  - "**Each row** is one invented person's clinic visit. Names are already gone."
  - "**ZIP, born, sex** are the columns you can coarsen or remove. A dash means
    removed. Reason is the secret an attacker wants."
  - "**Alike** counts the rows with the same ZIP, birth and sex. A bold
    'only 1' row can be picked out by anyone who knows those three facts."
  - "**'same'** after the number means every row in that group has the same
    reason, so knowing the group reveals it."
  - "Try ZIP at 3 digits and birth as a decade. No row is unique, yet watch the
    537** rows from the 1960s."
```

_Figure: A table can have no unique row and still give away a secret, because a
whole group shares it._

The first of the 53703 rows was born on 1962-04-04. In the opening table, a
neighbor who knows that birthday and ZIP code finds one row, and it says
diabetes. Now coarsen the ZIP code to three digits and the birth to a decade.
The row becomes `537** 1960s F`, and a second row looks the same. The neighbor
cannot tell which of the two is the right one, but both say diabetes.

This is the known weakness. An attacker who knows that you are in such a group
learns your diagnosis without finding your row. Machanavajjhala and colleagues
named this the _homogeneity attack_. They also showed that outside knowledge can
rule out the other answers in a mixed group[^ldiv]. Their proposal,
_l-diversity_, asks each group to hold varied sensitive values.

k-anonymity also says nothing about other releases. Two tables that are each
safe can be joined or subtracted. The EDPB's draft guidance tests anonymity on
three points. No record can be isolated, no record can be linked to other data,
and nothing specific and meaningful can be inferred about a person[^anon].

_Differential privacy_ takes another route. It is a property of the computation,
so it holds whatever else the attacker knows about people. It promises that each
result is about as likely whether or not one person's data is included[^nist].
It does not stop anyone learning a pattern that holds without your data, such as
a habit common in your group.

The strength is a number, ε (epsilon). The chance of any outcome can differ by
at most a factor of $e^{\varepsilon}$ between the two cases[^nist]. At ε = 0.5
that factor is about 1.65. If some published result has a chance of 10% without
Omar's data, it has between about 6% and 16.5% with it. So the result says
little about whether he took part. Smaller ε means stronger privacy and more
noise.

The standard method for a count is the _Laplace mechanism_. One person changes a
count by at most 1, so you add random noise from a Laplace distribution with
scale 1/ε[^nist]. The noise has a standard deviation of √2/ε:

| ε   | Noise, standard deviation | Chance the answer is within 5 |
| --- | ------------------------- | ----------------------------- |
| 1   | 1.4                       | 99%                           |
| 0.5 | 2.8                       | 92%                           |
| 0.1 | 14                        | 39%                           |

At ε = 0.5, the noise is 0.07% of a count of 4,000 and 7% of a count of 40. So
large groups stay useful and small groups blur, which is the protection working.

Three details decide whether the guarantee means much[^nist]:

- **Releases add up.** Ten releases at ε = 0.1 about the same people cost up to
  ε = 1 together. This total is the _privacy budget_.
- **The unit matters.** Protecting one _event_, such as one purchase, is weaker
  than protecting one _person_ with all their events.
- **Large ε may protect little.** NIST reports one study's view that values
  below 1 are reasonable. Real deployments have used up to 20, and how to choose
  is an open question.

### Access and audit

Data you must keep still needs limits on who reads it. Give each service and
employee only the fields the job needs, using
[authorization](../networking-and-security/authentication-and-authorization.md#authorization-models)
checks on the server. Store the most sensitive fields apart, so that most code
never touches them.

Log who read which person's record, when and why. The log lets you investigate
misuse and answer a person's question about their data. It is itself personal
data, so give it an expiry and limit its readers.

The GDPR also gives a _right of access_. The person can get a copy of their
data, with the purposes, the recipients and the expected storage period[^gdpr].
Your data map is what makes that export possible, so build export and deletion
from the same list.

## Trade-offs

| Technique            | What you keep                | What it costs                                                                |
| -------------------- | ---------------------------- | ---------------------------------------------------------------------------- |
| Do not collect       | Nothing to protect           | Questions you cannot answer later                                            |
| Delete on schedule   | Recent data                  | Jobs and checks across every store                                           |
| Pseudonymize         | Full detail and joins        | Still personal data for whoever holds the key                                |
| Generalize (k-anon)  | Row-level data, less precise | Attacks on shared values and linked releases remain                          |
| Differential privacy | Aggregate statistics         | Noise, a budget, and poor answers for small groups                           |
| Crypto-shredding     | An unchangeable log          | A key per person, a key store that must forget, ciphertext that stays behind |

Anonymizing in place of deleting is tempting, because it keeps the analytics
intact. The EDPB found some organizations relying on ineffective anonymization
for erasure requests[^cef]. If you take this route, show that the result passes
the three points above.

## Worked example

**The situation.** A running app stores profiles and routes. It caches them,
indexes public profiles for search, copies everything to a warehouse and sends
email through a vendor. Database backups run nightly and expire after 35 days.
Logs expire after 30 days. The product team also wants a weekly public count of
runners in each district. All of these are givens of the exercise. You must
handle a deletion request and publish the counts safely.

**Step 1 — Write the map.** Logs need no email or route, so they hold only an
internal identifier. That removes work from every later step. The exercise's
target for live systems is day 3.

| Store           | Action on request               | Gone by                   |
| --------------- | ------------------------------- | ------------------------- |
| Database, cache | Hide, then delete and evict     | Day 3                     |
| Search index    | Delete the document             | Day 3, disk after a merge |
| Warehouse       | Delete rows and derived rows    | Day 3                     |
| Email vendor    | Call its API, store the receipt | When it confirms          |
| Logs            | Nothing, they expire            | Day 33                    |
| Backups         | Nothing, they expire            | Day 38                    |

**Step 2 — Compute the last day.** The request arrives on day 0. The last backup
that can contain the data is taken on day 3, so it expires on day 3 + 35 = 38.
Logs written up to day 3 expire by day 3 + 30 = 33.

**Step 3 — Reply within the month.** Tell the person that live data is deleted,
that the vendor confirmed, and that backups expire by a stated date. Whether 38
days is acceptable for backups is a question for your lawyer.

**Step 4 — Break it.** On day 10 the database is restored from a day-2 backup.
The person is back. The restore procedure reads the ledger, which lives
elsewhere, deletes them again and only then opens traffic. Test this in your
restore drills.

**Step 5 — Publish the counts.** Exact counts leak. If a district's count rises
from 3 to 4 the week a neighbor signs up, you learn something about the
neighbor. Add Laplace noise, and decide the budget before the first release.

The same runners appear every week, so the releases add up. At ε = 0.5 per week,
a year costs 52 × 0.5 = 26, which is above even the large values NIST reports
from deployments[^nist]. A budget of 1 for the year allows 1/52 per week, and
the noise then has a standard deviation of about 74. That is useless for a
district of 40 runners.

So change the product. Publish once a quarter, for large areas only. With a
yearly budget of 1, four releases get ε = 0.25 each, a standard deviation of
about 5.7. This protects a runner's presence in the counts. It assumes each
runner counts in one district per release. The loss still adds up across years,
so decide whether a new yearly budget is acceptable for long-time members.

**What this did not solve.** The plan covers neither data a user copied out of
the app nor routes another user saved. It also leaves open whether your noise
code is correct, so use a maintained library.

The result in one sentence: deletion is a tracked job over a written list of
copies, and publishing is a budget you spend.

## In an interview

Bring it up when the design stores anything about users. One sentence starts it:
"These fields are personal data, so I will keep them in as few places as
possible and design deletion now."

Then say where the copies are, how a deletion reaches each one, and what happens
with backups. That is the part interviewers can probe, and it shows that you
know `DELETE` is only the first step.

Expect these follow-ups:

- **"How do you delete from backups?"** Let them expire, keep a ledger and
  replay it after a restore. Mention crypto-shredding and its key-backup
  problem.
- **"How do you know deletion worked?"** Each system confirms, a check searches
  for leftovers, and the ledger keeps the evidence.

## Self-check

<details>
<summary>A table is 5-anonymous. How can it still reveal your diagnosis?</summary>

If all rows in your group share the diagnosis, knowing that you are in the group
is enough. Outside knowledge can also rule out the other values.

</details>

<details>
<summary>You restore last week's backup. What must happen before it serves traffic?</summary>

Replay the deletion ledger, which must be stored outside that backup, so that
people deleted since then are deleted again.

</details>

<details>
<summary>When does crypto-shredding fail to erase?</summary>

When a copy of the key survives, for example in a backup. It also fails when a
plaintext copy of the data exists elsewhere.

</details>

## Related

- [Threat Modeling](./threat-modeling.md) — its data flow diagram is a good
  start for a data map.
- [CQRS and Event Sourcing](../data-and-storage/cqrs-and-event-sourcing.md#deleting-personal-data)
  — erasing from a log that never changes.
- [Multi-Region Architecture](../reliability/multi-region.md#data-residency) —
  where copies are allowed to live.
- [Hashing, Encoding, and Encryption](../networking-and-security/hashing-encoding-encryption.md#key-management)
  — managing the keys that protect or shred data.
- [LLM Observability](../../ai-engineering/evaluation-and-safety/llm-observability.md)
  — personal data inside prompts and traces.

## Sources

[^gdpr]:
    European Parliament and Council, "Regulation (EU) 2016/679 (General Data
    Protection Regulation)," Official Journal of the European Union, 2016.
    Recital 26 and Articles 4, 5, 12, 15, 17, 19, 25 and 30.
    <https://eur-lex.europa.eu/eli/reg/2016/679/oj>

[^srb]:
    Court of Justice of the European Union, "EDPS v SRB," Case C-413/23 P,
    judgment of 4 September 2025. Paragraphs 52, 76, 77, 86 and 112.
    <http://publications.europa.eu/resource/celex/62023CJ0413>

[^oeil]:
    European Parliament, Legislative Observatory, procedure file 2025/0360(COD),
    "Simplification of the digital legislative framework – Digital Omnibus
    (Omnibus VII)." Accessed December 2026.
    <https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2025/0360(COD)>

[^ccpa]:
    State of California, "California Consumer Privacy Act of 2018," Civil Code
    sections 1798.105, 1798.130 and 1798.140, text effective January 2025.
    <https://cppa.ca.gov/regulations/pdf/ccpa_statute.pdf>

[^cef]:
    European Data Protection Board, "Coordinated Enforcement Action,
    implementation of the right to erasure by controllers," 2026.
    <https://www.edpb.europa.eu/system/files/documents/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf>

[^anon]:
    European Data Protection Board, "Guidelines 02/2026 on Anonymisation,"
    version for public consultation, 2026.
    <https://www.edpb.europa.eu/system/files_en?file=2026-09/edpb_guidelines_202602_anonymisation_v1_en_0.pdf>

[^council]:
    Council of the European Union, "Digital Omnibus: Mandate for negotiations
    with the European Parliament," document 14756/26, 22 October 2026. Article
    25a.
    <https://data.consilium.europa.eu/doc/document/ST-14756-2026-INIT/en/pdf>

[^sweeney]:
    L. Sweeney, "Simple Demographics Often Identify People Uniquely." Carnegie
    Mellon University, Data Privacy Working Paper 3, 2000.
    <https://dataprivacylab.org/projects/identifiability/paper1.pdf>

[^golle]:
    P. Golle, "Revisiting the Uniqueness of Simple Demographics in the US
    Population." Workshop on Privacy in the Electronic Society, 2006.
    <https://crypto.stanford.edu/~pgolle/papers/census.pdf>

[^netflix]:
    A. Narayanan and V. Shmatikov, "Robust De-anonymization of Large Datasets
    (How to Break Anonymity of the Netflix Prize Dataset)." arXiv
    cs/0610105v2, 2007. <https://arxiv.org/pdf/cs/0610105>

[^ldiv]:
    A. Machanavajjhala, J. Gehrke, D. Kifer and M. Venkitasubramaniam,
    "l-Diversity: Privacy Beyond k-Anonymity." ICDE, 2006.
    <https://personal.utdallas.edu/~muratk/courses/privacy08f_files/ldiversity.pdf>

[^nist]:
    J. Near, D. Darais, N. Lefkovitz and G. Howarth, "Guidelines for Evaluating
    Differential Privacy Guarantees." NIST SP 800-226, 2025.
    <https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-226.pdf>

[^delf]:
    K. Cohn-Gordon and others, "DelF: Safeguarding deletion correctness in
    Online Social Networks." USENIX Security, 2020.
    <https://www.usenix.org/system/files/sec20-cohn-gordon.pdf>

[^gcp]:
    Google Cloud, "Data deletion on Google Cloud," content updated October 2026.
    <https://docs.cloud.google.com/docs/security/deletion>

[^nist88]:
    R. Chandramouli and E. Hibbard, "Guidelines for Media Sanitization." NIST SP
    800-88 Rev. 2, 2025. Section 3.2.
    <https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-88r2.pdf>

[^opinion]:
    European Data Protection Board, "Opinion 28/2024 on certain data protection
    aspects related to the processing of personal data in the context of AI
    models," 2024.
    <https://www.edpb.europa.eu/system/files/2024-12/edpb_opinion_202428_ai-models_en.pdf>
