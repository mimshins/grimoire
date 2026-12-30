---
title: Backups and Disaster Recovery
summary:
  Separate copies of data that let you go back to before a delete, a bug, or an
  attack, and the plan to rebuild a system from them in time.
type: concept
status: reviewed
tags: [availability, fault-tolerance, databases, operations]
last-verified: 2026-12-30
aliases: [backup, disaster recovery, point-in-time recovery]
terms:
  Incremental backup: "#full-incremental-and-the-log"
  Point-in-time recovery: "#full-incremental-and-the-log"
  3-2-1 rule: "#where-copies-live"
  Immutable backup: "#where-copies-live"
  Restore test: "#a-backup-you-have-restored"
  Pilot light: "#recovering-a-whole-system"
  Warm standby: "#recovering-a-whole-system"
requires:
  - ../distributed-coordination/failover.md
---

# Backups and Disaster Recovery

## TL;DR

- A replica copies your mistakes. A _backup_ is a separate copy from an earlier
  time, so you can go back to before a bad delete, a bug, or an attack.
- A full backup plus a log of every later change lets you restore to a chosen
  moment. That is _point-in-time recovery_.
- Restore time is data size divided by the slowest rate, plus log replay, plus
  everything around them. Only a real restore tells you the number.
- Keep a copy that your production credentials cannot delete, keep its
  encryption key just as safe, and restore from it on a schedule.
- A whole system comes back in dependency order. Identity, DNS, and secrets come
  first, because the other steps need them.

## Why it matters

Databases usually keep copies on several machines, so a dead disk is rarely the
end of the data. The harder case is a command that succeeds. A script deletes
the wrong rows, a release writes wrong values, or an attacker encrypts the
files. Each copy receives the same change, and every one of them is now wrong.

You need an older copy, kept somewhere the damage does not reach, and a way to
bring it back. Two numbers from
[Failover](../distributed-coordination/failover.md#rto-and-rpo) say how good
that must be. The _RTO_ is how long you may take, and the _RPO_ is how much
recent data you may lose. _Disaster recovery_ is the whole plan for meeting them
after a large loss: the copies, the machines, the steps, and the people.

## How it works

### Replication is not a backup

Omar runs a cleanup script at 14:32, and a wrong condition deletes 4,000 orders
from last month. The primary commits the delete, and a moment later the standby
applies it. He can fail over to the standby, but the orders are missing there as
well. The backup from 02:00 still has them, but it lacks everything written in
the 12 and a half hours since.

[Replication](../core-concepts/replication.md) keeps copies current, which is
exactly what you do not want after a mistake. Google's site reliability
engineers put it plainly. Stores that synchronize replicas push a corrupt row or
a mistaken delete to all copies, likely before you can isolate the
problem[^sre]. A second [region](./multi-region.md) has the same property.

A backup differs from a replica in two ways. It holds a state from the past, and
later writes cannot change it.

The cheapest protection comes before the backup. With _soft deletion_, the
application only marks a record as deleted, and removes it after a delay. An
operator can then undo a mistake without any restore. Google's chapter calls it
the first line of defense, and backups the second[^sre].

### Full, incremental, and the log

A _full backup_ copies all the data. It is simple to restore, but a large
database takes a long time to copy, so you cannot take one every few minutes.

An _incremental backup_ copies only what changed since an earlier backup. It is
smaller, and it is useless alone, because a restore needs the full backup and
every incremental it depends on[^pg-pitr].

The third piece is the log. A database writes each change to a
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log)
before it changes the data files. If you keep a full copy and every log record
after it, you can rebuild any later state. PostgreSQL 19 documents it like
this[^pg-pitr]:

1. **Archive the log.** The server writes the log in segments, 16 MB by default,
   and runs your command to copy each full segment elsewhere.
2. **Take a base backup.** `pg_basebackup` copies the data directory while the
   database keeps serving. The copy need not be consistent, because replaying
   the log repairs it.
3. **Restore.** Put the base backup on a clean server, then let it fetch and
   replay the archived log. The log must have no gap from the start of the base
   backup, because replay needs a continuous sequence[^pg-pitr].
4. **Stop where you want.** Give a time or a named restore point, and replay
   ends there, for example just before the bad statement. That moment must be
   after the base backup ended. For an earlier one, start from an older base
   backup[^pg-pitr].

```mermaid
flowchart TD
    accTitle: Point-in-time recovery
    accDescr: The primary produces a base backup and a stream of archived log. A restore copies the base backup and replays the log up to a chosen moment.
    DB[(Primary database)] -->|weekly or daily| B[Base backup]
    DB -->|continuously| L[Log archive]
    B -->|1. copy back| R[(New database)]
    L -->|2. replay| R
    R -->|3. stop before the mistake| S[Check, then serve]
```

_Figure: The base backup gives a starting state, and the log moves it forward to
any moment you choose[^pg-pitr]._

For Omar, arrow 1 in the figure copies back the 02:00 backup, and arrow 2
replays the day's archived log over it. Arrow 3 stops at 14:31, so the 4,000
orders are there. The good orders that arrived after 14:31 are not, because
replay ends at that moment. So Omar leaves production running, and copies only
the deleted orders across.

Four details decide whether this works for you:

- **The unfinished segment.** A segment is archived only when full, so a quiet
  database can hold recent commits for a long time. The `archive_timeout`
  setting forces a switch and so limits that delay. If archiving fails or falls
  far behind, the possible loss grows anyway, so monitor it[^pg-pitr].
- **The whole cluster.** This method restores every database in the server, not
  one table[^pg-pitr]. To get rows back without losing newer writes, restore
  beside production and copy them across.
- **What the log omits.** Edits to configuration files are not in the log, so
  back them up separately[^pg-pitr].
- **Reused identifiers.** After you go back in time, a sequence can hand out IDs
  that other systems already saw. GitLab advanced its sequences by 100,000
  before reopening[^gitlab].

A storage _snapshot_ is another way to get a base copy. It freezes a volume at
one instant, so the database sees it as a crash and recovers from its log.
Sometimes the data spans several volumes, such as one for data files and one for
the log. Their snapshots must then be taken at exactly the same time. If you
cannot do that, take a base backup with log archiving instead, because it
tolerates files that change during the copy[^pg-fs].

The same problem appears across services. If you restore orders to 10:00 and
files to 09:00, some orders point at files that do not exist. Uncoordinated
backups of separate stores make a restore much harder[^sre]. So pick one restore
time for data that refers to each other.

### Where copies live

A long-used guide is the _3-2-1 rule_. Keep three copies of the data, which are
the original and two backups, on two kinds of media. Put one copy at another
site. A US-CERT paper recommends it and credits the photographer Peter Krogh's
book on managing photo files[^uscert]. The count protects against a broken copy,
the media against a shared flaw, and the other site against fire or flood.

Attackers add a case that distance does not solve. Ransomware that holds your
credentials can delete a copy in another region as easily as the original.
NIST's storage guidance therefore asks for recovery copies in separated storage,
which in a public cloud means a separate account or an equivalent[^nist]. The
systems that manage those copies should not accept the regular production
credentials[^nist].

An _immutable backup_ goes further, because the storage itself refuses to change
or delete it until a date. As of December 2026:

- **Amazon S3 Object Lock** in compliance mode stops every user, including the
  account's root user, from overwriting or deleting a locked object version. The
  documentation names one way around it, which is deleting the account. The
  other mode, governance, lets users with a special permission override the
  lock, so it does not stop an attacker who gains that permission[^s3].
- **Azure Blob Storage immutability** with a time-based retention policy lets
  clients create and read blobs, but not modify or delete them. After the period
  ends, they can be deleted but still not overwritten. A new policy is
  _unlocked_, which means it can still be shortened or deleted. After you lock
  it, you can only extend the period[^azure].

The account exception is why you want both the lock and the separate account.
Immutability also has a price. A lock you set too long keeps data you must pay
for, or data you were meant to delete.

A copy also has to be readable. Data encrypted with a lost key cannot be
recovered[^owasp], so an encrypted backup without its key is as useless as no
backup. Keep a copy of the key where the disaster does not reach, protect it
from deletion, and control it as carefully as the data. A key that exists only
in the production account, or only inside the system you are restoring, fails on
both counts. See [Secrets Management](../security/secrets-management.md).

### A backup you have restored

A backup job that reports success proves that a job ran. Only a restore proves
that you have the data. Google's chapter says that nobody really wants backups,
they want restores, and that only a full end-to-end test shows that recovery
works[^sre].

A _restore test_ fetches a real backup, builds a server from it, and checks the
result. Automate it, and have it check these:

- The restore completes, using only what would survive the disaster.
- The data is right: row counts, newest timestamps, and a few business rules.
- The time it took is within the RTO.
- An alert fires when the test does not run, not only when it fails.

The last point matters because a silent job looks like a healthy one. See
[GitLab below](#in-practice).

Restore time is easy to underestimate. The copy alone takes at least the data
size divided by the slowest rate on the path. That can be the backup store, the
network, or the new disk.

| Slowest link      | Copy 2 TB  | Copy 20 TB |
| ----------------- | ---------- | ---------- |
| 1 Gbit/s network  | 4.4 hours  | 44 hours   |
| 500 MB/s disk     | 1.1 hours  | 11 hours   |
| 10 Gbit/s network | 27 minutes | 4.4 hours  |

The table is arithmetic on decimal units, from `scripts/experiments/backups.ts`.
A real restore adds more: noticing, deciding, creating servers, replaying the
log, building caches, and checking. The server has to replay all the log since
the base backup, which can take a long time[^pg-pitr]. In the worked example
below, replay can take far longer than the copy.

```figure
name: restore-week
alt:
  A week of backups on a timeline with a movable accident. It shows which full,
  incremental, and log pieces a restore uses, what is lost, and how long each
  stage of the restore takes.
hour: 111
guide:
  - "**The tall box** is the weekly full backup, taken Sunday 00:00. **The short
    boxes** are daily incrementals."
  - "**The long band** is the archived log. **Filled pieces** are the ones this
    restore uses."
  - "**The hatched area** is lost data: writes after the last backup that no log
    can replay."
  - "**The bars** split the restore time into stages. The givens are a 2 TB
    database, 60 GB per incremental, 8 GB of log per hour, a copy rate of 400
    MB/s, a replay rate of 50 MB/s, and 30 minutes of setup."
  - "The model is simplified: backups finish instantly and rates never vary."
  - "Try an accident on Saturday evening. Switch daily incrementals on, and
    watch the replay bar shrink. Then switch log shipping off and watch what is
    lost."
```

_Figure: Log shipping decides how much you lose. How recent your last backup is
decides how much log you have to replay._

The figure opens with an accident on Thursday at 15:00 and no incrementals. The
restore replays 111 hours of log, and takes 6 h 49 min. Switch daily
incrementals on, and only 15 hours of log remain, so it takes 2 h 43 min. Now
switch log shipping off. The restore gets faster still, about 2 hours, but it
loses 15 hours of writes.

### Recovering a whole system

A service needs more than its database. It needs servers, network rules,
configuration, images, and queues. Keep these as
[infrastructure as code](../../software-engineering/delivery/infrastructure-as-code.md),
so a script rebuilds them and nobody depends on memory. AWS's guidance says the
same for recovery sites[^aws-dr].

How much you keep running in the recovery site is a choice between cost and
speed. [Multi-Region Architecture](./multi-region.md#active-passive-regions)
compares the options, and two of them need names here:

- A _pilot light_ keeps the data replicating and the core infrastructure in
  place, with application servers switched off or not yet deployed. It cannot
  serve until you switch them on and scale out[^aws-dr].
- A _warm standby_ runs a complete but smaller copy. It can serve at once at
  reduced capacity, then scale up[^aws-dr].

Both replicate, so both copy a bad delete. They shorten recovery from a lost
site, and you still need point-in-time backups for damaged data[^aws-dr].

### Order of recovery

Some parts cannot start before others. You cannot log in to the recovery account
without _identity_, the service that says who you are. You cannot reach a host
by name without DNS. A restored application cannot open its database without its
secrets.

```mermaid
flowchart TD
    accTitle: A recovery order
    accDescr: Access and keys come first, then network and names, then data, then applications, then traffic.
    A[Identity and access] --> B[Keys and secrets]
    B --> C[Network and DNS]
    C --> D[Data stores]
    D --> E[Services, most critical first]
    E --> F[Open traffic in steps]
```

_Figure: Each layer needs the ones above it. Your own system may order the first
three differently, so write it down and test it._

NIST asks you to protect dependencies such as the directory service, DNS, and
external key management along with the data[^nist]. Look for cycles. A runbook
stored in the wiki that is down cannot help, and neither can a secret store
whose unlock key sits inside it.

Meta's 2021 outage shows the trap. A maintenance command disconnected the
backbone network, and its DNS servers then became unreachable. Losing DNS broke
many of the internal tools used to investigate. With the network down too,
engineers had to go to the data centers in person[^meta]. No data needed a
restore, but the dependency problem is the same one.

## Trade-offs

| Approach                        | Data lost           | Restore speed             | Costs you                        |
| ------------------------------- | ------------------- | ------------------------- | -------------------------------- |
| Periodic full backup            | Up to one period    | One copy                  | Storage for each full            |
| Full plus incrementals          | Up to one period    | Copy, then apply each one | A chain that one bad link breaks |
| Base backup plus log            | Seconds to minutes  | Copy, then replay         | Archiving to run and watch       |
| Snapshots in the same account   | Up to one period    | Often fast                | No defense against that account  |
| Logical dump, such as `pg_dump` | Since the last dump | Slow, rebuilds indexes    | Cannot replay a log[^pg-pitr]    |

A logical dump stores the commands that recreate the data, so a restore has to
build every index again[^pg-fs].

Choose a base backup plus the log when you cannot afford to lose a whole period
of writes. It is the only row that loses less. If replay then breaks your RTO,
take base backups or incrementals more often. A periodic full backup is enough
for data that you can load again from its source.

### How long to keep them

Retention must be longer than the time it takes to notice damage. A dropped
table is obvious within minutes, while a slow corruption may run for weeks.
Google reports that many of its services keep between 30 and 90 days of
backups[^sre]. Treat that as one company's practice, and set your own from how
fast your checks find errors.

Long retention costs storage, and it collides with privacy. A deleted person is
still in last week's backup, and editing old backups is hard, or impossible when
they are immutable. In 2025, 32 European data protection authorities collected
answers about the right to erasure from 764 organizations. Their report found
that many excluded backup data by default without justification, and that
practice was inconsistent[^edpb]. The report says the European board may give
more guidance, so treat the legal answer as unsettled and ask your own lawyer.
Two engineering habits help:

- Keep a list of erasure requests, and apply it again after a restore. The
  report recommends this where changing the backup itself is not
  advisable[^edpb].
- Encrypt each person's data with its own key, and delete the key to erase
  ([crypto-shredding](../data-and-storage/cqrs-and-event-sourcing.md#deleting-personal-data)).
  This pulls against the advice on lost keys, because these keys need backups
  too, and a deleted key must also disappear from those backups.

[Handling Personal Data](../security/personal-data.md#deleting-for-real) covers
erasure itself.

## In practice

**GitLab, January 2017.** Replication to the standby had broken under load.
While rebuilding it, an engineer removed the data directory on the primary by
mistake, and stopped the command after about 300 GB had gone[^gitlab]. GitLab
was not archiving the log, and the other copies failed one by one[^gitlab]:

- The daily `pg_dump` uploads did not exist. An older version of the tool was
  running against a newer server, and it failed. The failure emails were
  rejected, so nobody knew.
- Cloud disk snapshots were not enabled for the database servers.
- The standby had already been wiped for the rebuild.

A snapshot that an engineer had taken by hand about six hours earlier, for a
test environment, became the recovery source. Copying it took about 18 hours,
limited by slow disks, and the data written in the gap was lost[^gitlab].

**Atlassian, April 2022.** A script meant to remove a retired app was given the
identifiers of whole customer sites, and it deleted 883 sites, which represented
775 customers[^atlassian]. Backups existed, were immutable, and were tested per
data store. The company could not yet restore a large set of customers, each
spread across many shared stores, in one operation. Some customers waited up to
14 days, and the company reports that no customer lost more than five minutes of
data[^atlassian]. The RPO was met and the RTO was missed.

The two cases fail in different places. GitLab's copies were missing, and
Atlassian's copies were fine but the restore did not scale. A test that restores
one database would have caught the first and not the second. In a
[multi-tenant](../security/multi-tenancy.md) system, practice restoring a single
tenant and many tenants at once. Both companies published their accounts, which
is what
[postmortems](../../software-engineering/working-in-a-team/postmortems.md) are
for.

## Worked example

**The situation.** An order service runs on one PostgreSQL primary with a
standby. The database holds 2 TB, and it writes 8 GB of log per hour. The
business accepts an RPO of 5 minutes and an RTO of 4 hours. The restore copies
at 400 MB/s, replays log at 50 MB/s, and needs 30 minutes of setup. These are
givens of the exercise.

**Step 1 — List what can go wrong.** A disk dies, someone deletes rows, or an
attacker takes over the production account. The standby covers only the first.

**Step 2 — Meet the RPO.** A nightly backup alone can lose 24 hours. So archive
the log continuously, and set `archive_timeout` to 60 seconds. This keeps the
loss near one minute even at night, as long as archiving keeps up.

**Step 3 — Check the RTO with weekly full backups.** A bad moment is Saturday
23:00, just before the next full backup, with 167 hours of log to replay.
Copying takes 1.4 hours and replay takes 7.4 hours. With setup the total is 9.3
hours, which is more than twice the RTO.

**Step 4 — Add daily incrementals.** The same moment now needs six incrementals
of 60 GB each and only 23 hours of log. Copying takes 1.6 hours, replay takes
1.0 hour, and the total is 3.2 hours.

```chart
type: line
title: Restore time when the accident happens at 23:00
subtitle: Hours, weekly full backup on Sunday 00:00, with log archiving
labels: [Sun, Mon, Tue, Wed, Thu, Fri, Sat]
unit: "h"
series:
  - name: Log only
    values: [2.9, 4, 5, 6.1, 7.2, 8.2, 9.3]
  - name: Plus dailies
    values: [2.9, 3, 3, 3, 3.1, 3.1, 3.2]
source: Simulation, `scripts/experiments/backups.ts`.
```

_Figure: Without incrementals the restore gets slower every day and breaks the
4-hour target from Tuesday._

**Step 5 — Survive the account takeover.** Copy the backups and the log to a
second account that production can write to but cannot delete from. Suppose you
want locked restore points for the last 30 days. Lock each object for 37 days,
because a moment 30 days ago needs the weekly full backup taken up to 7 days
before it. Keep the encryption key out of reach of the production account too.

**Step 6 — Handle a late discovery.** A bug is found three days after it starts.
Rewinding production would discard three days of good orders. Restore beside
production to a time before the bug, then copy back only the damaged rows. The
RTO for this case is a separate decision, because the service stays up.

**Step 7 — Prove it.** Each week, restore the latest backup in an isolated
account, run the data checks, and record the duration. The replay rate of 50
MB/s is the given you trust least, so this is where you replace it with a
measurement.

**What this did not solve.** A lost region also needs the services, DNS, and
secrets rebuilt, which the 30 minutes of setup does not cover. **The result** is
a plan that loses about a minute and restores within 3.2 hours, from a copy that
production cannot delete.

## In an interview

**Bring it up when** you have named a database and someone asks about
durability, disasters, or ransomware. Also bring it up yourself after you
propose replication.

**Say it in one breath:** "Replicas protect against hardware loss, not bad
writes. So I also take base backups and archive the log for point-in-time
recovery. I keep a locked copy in a separate account, and I test restores
against the RTO."

**Then name the cost you are accepting.** Restore time grows with data size, so
a large database may need smaller shards, more frequent backups, or a standby.

**Expect these follow-ups:**

- Someone deletes a table on the primary. What happens on the replicas?
- How long does it take to restore 10 TB, and how do you know?
- The attacker has your cloud admin credentials. What is still safe?
- What comes back first after you lose a region?

## Self-check

<details>
<summary>You have three replicas in three regions. Why do you still need backups?</summary>

Replication copies every change, including a mistaken delete, a buggy write, or
encryption by an attacker. A backup holds an earlier state that later writes
cannot change.

</details>

<details>
<summary>What do you need to restore PostgreSQL to 14:32 yesterday?</summary>

You need a base backup that finished before 14:32. If it is incremental, you
also need every backup it depends on. Then you need an unbroken run of archived
log from that backup's start to 14:32.

</details>

<details>
<summary>Why is a copy in another region not enough against ransomware?</summary>

The same credentials usually reach both regions. You want a separate account
with separate administration, and storage that refuses deletion for a set time.

</details>

<details>
<summary>Your backups are locked in a separate account, but their only encryption key was in the production account, and an attacker destroyed it. What can you restore?</summary>

Nothing from those copies. The lock keeps the files safe, but they cannot be
read without the key. The key has to survive the same attack as the backups.

</details>

<details>
<summary>A user asked to be erased, and you later restore last week's backup. What goes wrong?</summary>

The restore brings the person back. Keep a record of erasures and apply it again
after a restore, or delete the person's encryption key so the old data cannot be
read.

</details>

## Related

- [Failover](../distributed-coordination/failover.md) — defines RTO and RPO, and
  handles the case where a current copy is what you want.
- [Multi-Region Architecture](./multi-region.md) — the standby designs for
  losing a whole region.
- [Transactions](../core-concepts/transactions.md#durability-and-the-log) — why
  the write-ahead log exists.
- [Secrets Management](../security/secrets-management.md) — the keys a restore
  cannot start without.
- [Handling Personal Data](../security/personal-data.md) — what erasure asks of
  your copies.
- [Incident Response](../../software-engineering/working-in-a-team/incident-response.md)
  — who decides to restore, and who tells users.

## Sources

[^sre]:
    Raymond Blum and Rhandeev Singh. "Data Integrity: What You Read Is What You
    Wrote." In Site Reliability Engineering, Google, chapter 26.
    <https://sre.google/sre-book/data-integrity/> Accessed December 2026.

[^pg-pitr]:
    PostgreSQL Global Development Group. "Continuous Archiving and Point-in-Time
    Recovery (PITR)." PostgreSQL 19 documentation.
    <https://www.postgresql.org/docs/current/continuous-archiving.html> Accessed
    December 2026.

[^pg-fs]:
    PostgreSQL Global Development Group. "File System Level Backup." PostgreSQL
    19 documentation. <https://www.postgresql.org/docs/current/backup-file.html>
    Accessed December 2026.

[^uscert]:
    Paul Ruggiero and Matthew A. Heckathorn. "Data Backup Options." Carnegie
    Mellon University, produced for US-CERT, 2012. Copy hosted by Georgetown
    University.
    <https://people.cs.georgetown.edu/~clay/classes/spring2018/ia/data_backup_options.pdf>

[^nist]:
    Ramaswamy Chandramouli and Doron Pinhas. "Security Guidelines for Storage
    Infrastructure." NIST SP 800-209, 2020.
    <https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-209.pdf>
    A revision was published as a public draft in July 2026:
    <https://csrc.nist.gov/pubs/sp/800/209/r1/ipd>

[^owasp]:
    OWASP. "Key Management Cheat Sheet." OWASP Cheat Sheet Series.
    <https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html>
    Accessed December 2026.

[^s3]:
    Amazon Web Services. "Locking objects with Object Lock." Amazon S3 User
    Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html>
    Accessed December 2026.

[^azure]:
    Microsoft. "Overview of immutable storage for blob data." Azure Storage
    documentation.
    <https://learn.microsoft.com/en-us/azure/storage/blobs/immutable-storage-overview>
    Accessed December 2026.

[^aws-dr]:
    Amazon Web Services. "Disaster recovery options in the cloud." Disaster
    Recovery of Workloads on AWS, whitepaper.
    <https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html>
    Accessed December 2026.

[^meta]:
    Santosh Janardhan. "More details about the October 4 outage." Engineering at
    Meta, 2021.
    <https://engineering.fb.com/2021/10/05/networking-traffic/outage-details/>

[^edpb]:
    European Data Protection Board. "2025 Coordinated Enforcement Action:
    Implementation of the right to erasure by controllers." 2026.
    <https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf>

[^gitlab]:
    GitLab. "Postmortem of database outage of January 31." 2017.
    <https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/>

[^atlassian]:
    Atlassian. "Post-Incident Review on the Atlassian April 2022 outage." 2022.
    <https://www.atlassian.com/blog/how-we-build/post-incident-review-april-2022-outage>
