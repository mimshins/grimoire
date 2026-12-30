---
title: Design a File Storage and Sync Service
summary:
  Keep one folder the same on several devices. The hard parts are large files
  that change a little and often, uploads that break, and two devices that edit
  while offline.
type: problem
status: reviewed
tags: [distributed-systems, hashing, consistency, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../core-technologies/amazon-s3.md
---

# Design a File Storage and Sync Service

## TL;DR

- Keep **file contents** in object storage, a service that keeps named runs of
  bytes, and **facts about files** in a database. Devices send and fetch
  contents directly.
- **Commit after upload.** A new version appears only once all its bytes are
  stored, and it appears as one new line in the account's numbered journal of
  changes. Devices follow that journal.
- Cut files into **chunks whose boundaries depend on the content**, and upload
  only chunks the server does not have. A small edit to a 1 GiB file then costs
  megabytes, even if it inserts bytes.
- When two devices change the same version, **keep both**.

## The problem

"Design a service that keeps a folder in step across a person's devices. Save a
file on the laptop, and it shows up on the desktop and the phone."

A program on each device, the _client_, watches the folder, sends changes to the
service, and fetches those of other devices. Three things make it hard:

- **Large files change a little, often.** A 1 GiB project file is saved ten
  times a day, each time with a few kilobytes different. Sending 1 GiB each time
  is hopeless.
- **Uploads break half way.** Laptops sleep and Wi-Fi drops. A broken upload
  must neither start over nor leave a damaged file behind.
- **Devices are offline and both edit.** A laptop on a plane and a desktop at
  home change the same file. Neither knows about the other.

## Requirements

**It must:**

- Store files.
- Bring every change (create, edit, rename, delete) to the account's other
  devices.
- Keep old versions for 30 days.
- Never silently lose an edit.

**How well.** These are givens of the exercise:

- 10 million accounts, holding 10 GB each on average.
- 2 million accounts are active on a given day, with 20 saved changes each.
- 5 million devices are connected at the same time.
- An online device learns of a change within a few seconds, plus the time to
  download it.
- A small edit to a large file uploads a few megabytes, **whether it overwrites,
  inserts, or removes bytes**.
- Nobody can learn what files another account holds.

**Out of scope:** shared folders, real-time co-editing, billing, a web page, and
fetching files only when opened: every device holds the whole folder.

**Assumptions,** each worth saying aloud:

- _A file is opaque bytes._ The service cannot merge two versions of any format.
- _One account is one person._ A few changes a second per account is then
  plenty, which lets one database row put them in order.

## Estimates

**How much data?** 10 million × 10 GB = 100 PB, before old versions and before
the storage system makes its own copies.

_Decides:_ file contents go to _object storage_, such as
[Amazon S3](../core-technologies/amazon-s3.md). It keeps any number of named
objects, each one a run of bytes.

**How many changes?** 2 million × 20 = 40 million a day, ÷ 86,400 seconds ≈ 463
a second. We assume the busiest hour is five times the average: about 2,300 a
second.

_Decides:_ the database of file facts is split by account across machines
([sharding](../core-concepts/sharding.md)). Accounts never touch each other's
files, so the split is clean.

**What does one large file cost?** Take the 1 GiB file and an upload speed of 10
Mbit/s, a given. One full upload is 1,073,741,824 bytes × 8 ÷ 10,000,000 = 859
seconds, about 14 minutes. Ten saves a day are over two hours of uploading for
one file. Over 30 days, keeping every version whole is 300 × 1 GiB = 300 GiB.

_Decides:_ this separates the three solutions.

**How do devices hear of changes?** If 5 million devices each asked "anything
new?" every 10 seconds, that would be 500,000 requests a second, nearly all
answered "no".

_Decides:_ the server must hold the question open until there is news.

## Three solutions

All three share a skeleton. They differ only in **how a file is cut up** before
it is uploaded.

**Two stores, plus a notifier.** _Metadata_ means the facts about a file: its
name, folder, version number, and where its bytes are. It is small, searched in
many ways, and must change all at once, so it lives in a relational database.
The bytes are large and only ever written and read whole, so they live in object
storage. Sync servers talk to clients about metadata. The bytes do not pass
through them. Instead, the server signs a
[presigned URL](../core-technologies/amazon-s3.md#presigned-urls), a temporary
web address that lets its holder upload or download one named object[^presign].
Relaying 100 PB of files through our own servers would mean paying to run a
fleet that only copies bytes.

```mermaid
flowchart TD
    accTitle: The parts of the sync service
    accDescr: A client asks the sync servers about metadata and sends or fetches bytes directly from object storage. Sync servers read and write the metadata database and tell the notification server, which wakes waiting clients.
    C[Client on each device] -->|metadata| A[Sync servers]
    C -->|file bytes| O[(Object storage)]
    A --> D[(Metadata database)]
    A -->|something changed| N[Notification server]
    N -->|wake up| C
```

_Figure: File bytes and file facts take separate paths._

**The journal and the cursor.** The database keeps, per account, a _journal_.
This is a list that is only ever added to, one row per change, numbered 1, 2, 3
and so on. A row says which file, which version, its path, and where its
contents are (or that it was deleted). Each device remembers the last number it
has applied, its _cursor_, and asks for "everything after 812". Dropbox
described this design in 2014: a Server File Journal with numbers that only
increase, and a cursor per client[^sfj]. Asking "what changed since 14:05?"
instead goes wrong: clocks differ, and a change stamped 14:04 but saved at 14:06
is never seen.

Each file has a permanent ID, so a rename is one journal row and moves no bytes.

**Commit after upload.** A new version is _committed_, which means made
official, in this order:

1. The client uploads the bytes.
2. It asks the server to commit: this file, these contents, **based on version
   7**.
3. The server checks that every byte it is told about is in object storage.
   [S3 shows a finished upload to the next read](../core-technologies/amazon-s3.md#consistency).
4. It does the rest in one [transaction](../core-concepts/transactions.md),
   which is a group of writes that all happen or none does. It locks the
   account's row, so that other commits for this account wait. It confirms the
   file is still at version 7. Then it takes the next journal number and writes
   the journal row and version 8.

If the server wrote metadata first, devices could try to download a file whose
bytes have not arrived. This order can only leave unused bytes, which a job
cleans up later. The lock makes journal numbers visible in order, so a cursor
cannot skip one. If the reply to a commit is lost, the client sends it again.
The server answers "done" because version 8 already has these contents from this
device. A repeat is therefore harmless, which is called
[idempotency](../core-concepts/api-design.md#retries-and-idempotency-keys).

**Two edits, both offline.** The version check in step 4 is a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set):
write only if nothing changed since you looked. So when the laptop and the
desktop both edit version 7, the first to commit makes version 8. The server
refuses the second one. That device saves its own file as a new "conflicted
copy" and downloads version 8. Letting the
[last writer win](../distributed-coordination/conflict-resolution.md#last-writer-wins)
is simpler, and some file systems do it[^lbfs], but it throws away work. Dropbox
too keeps a second file and leaves the merging to the user[^conflict].

**Hearing about changes.** An idle client sends "tell me when the journal passes
812". The notification server keeps the request open until it does, or for 60
seconds, then the client asks again. This is
[long polling](../networking-and-security/realtime-delivery.md#polling-long-polling-and-push),
as Dropbox's idle clients did in 2014[^sfj]. Idle, it costs about 5 million ÷ 60
≈ 83,000 requests a second, a sixth of asking every 10 seconds, and news arrives
at once. The message carries no data: the client then reads the journal, so a
lost notification only delays a change.

**Applying a change.** The client builds the file under a temporary name, checks
it, and renames it into place, so no program sees half a file. If the local file
changed in the meantime, the client first saves it as a conflicted copy.

### Solution 1 — Whole files

Every version of a file is one object, under a key (the object's name) that is
never reused.

**Saving the 1 GiB file on the laptop:**

1. The client notices the change and asks to upload 1 GiB.
2. The server creates a
   [multipart upload](../core-technologies/amazon-s3.md#multipart-upload), where
   the client sends the object in numbered pieces, here 128 parts of 8 MiB. S3
   requires at least 5 MiB for every part but the last, and allows 10,000
   parts[^limits]. The server signs one URL per part.
3. The client uploads the parts, several at once.
4. After a drop or a restart, it asks which parts of its upload, by ID, are
   stored and sends only the others[^mpu].
5. The server completes the upload and commits.
6. The desktop, woken by the notification, downloads the whole 1 GiB.

Parts make the upload _resumable_, not smaller. Unfinished uploads do not expire
by themselves[^mpu]. A
[lifecycle rule](../core-technologies/amazon-s3.md#storage-classes-and-lifecycle),
a setting that deletes objects by age, must delete those older than, say, a
week.

- **Good at:** simplicity. The client compares nothing, the server tracks one
  object per version, and deleting an old version is deleting one object.
- **Costs:** every save uploads everything, and every other device downloads it.
  Our file costs 14 minutes per save and 300 GiB of old versions a month.
- **Breaks when:** files are large and saved often. The queue of uploads grows
  faster than a home connection drains it. If our file is saved every ten
  minutes, each save leaves about four more minutes of uploading behind.

### Solution 2 — Fixed-size blocks, named by their contents

Cut each file into _blocks_ of 4 MiB and name each block by its
[cryptographic hash](../networking-and-security/hashing-encoding-encryption.md#cryptographic-hash-functions),
SHA-256, a 32-byte fingerprint computed from the bytes. The same bytes always
give the same name, and finding two different blocks with one name is
infeasible. A file version is now a _block list_, the hashes in order, and the
metadata stores only that. Dropbox described exactly this with 4 MB
blocks[^sfj].

1 GiB is 256 blocks. The client sends the list first and uploads only what is
missing:

```mermaid
sequenceDiagram
    accTitle: Uploading only the missing blocks
    accDescr: The client proposes a block list. The sync server answers with the blocks it does not have and a signed URL for each. The client uploads those to object storage and commits again, and the server verifies and writes the journal row.
    participant C as Client
    participant S as Sync server
    participant O as Object storage
    C->>S: commit this block list
    S-->>C: need block 17, with a URL
    C->>O: upload block 17
    C->>S: commit again
    S->>O: is block 17 there?
    O-->>S: yes
    S-->>C: saved as version 8
```

_Figure: The list is a few kilobytes, so unchanged blocks cost almost nothing._

**Saving the 1 GiB file on the laptop:**

1. The client reads the file and hashes all 256 blocks. This costs disk and
   processor time, but no network. The list is under 10 KB.
2. It proposes the list. The server looks each hash up in its _block index_, a
   table from hash to stored object, and names the missing ones.
3. The client uploads those, each with one URL. The signature includes the
   expected SHA-256, and S3 rejects bytes that do not match
   it[^presign][^integrity]. So nobody can store wrong bytes under a name.
4. It commits, as above.
5. The desktop reads the new journal row and compares the list with the blocks
   it already has. It downloads only the new ones, verifies each
   [hash](../networking-and-security/checksums.md#verify-on-write-on-read-and-in-the-background),
   and rebuilds the file.

A 4 KiB overwrite inside one block now uploads 4 MiB: 3.4 seconds instead of 14
minutes. Resuming needs no saved state, because the server's answer to step 2
already lists what is still missing.

**Why 4 MiB?** Smaller blocks waste less per edit but make longer lists: at 8
KiB our file would have 131,072 entries, 4 MB of hashes per version. Much larger
blocks approach whole-file upload. Across the service, 100 PB ÷ 4 MiB ≈ 24
billion index rows at least, 2.4 TB at 100 bytes each, split by account like the
journal.

**Deduplicate within one account only.** Storing identical data once is
_deduplication_. It happens here for free, across versions, copies, and renamed
files. Doing it across all accounts would save more, but it leaks. If the server
says "no need to upload, already stored", anyone can learn whether _somebody_
holds a given file. By trying every variant of a form letter, they can also
recover the salary or PIN inside it[^harnik]. It would also make a hash act as a
password, because whoever knew it could add the block to their own files and
download it. So the index key is the account and the hash together, and we
accept storing popular files once per owner.

**Deleting old blocks safely.** A block is in use while a current version, or
one replaced in the last 30 days, lists it. A background job collects the blocks
that no such version lists. The danger is a race, where the order of two actions
decides the result.

At 10:00 the server tells the laptop "I have block 40", so the laptop does not
send it. At 10:01 the job sees that no version lists block 40, and decides to
delete it. At 10:02 the laptop commits version 8, which lists block 40. The
server checks, and the block is still there. At 10:03 the job deletes it. Now
the other devices cannot download version 8 in full. Three rules close the race:

- Skip blocks uploaded or asked about in the last few days. Here that already
  stops the job at 10:01.
- The commit checks index rows, and the job deletes them, only under the
  account's lock, so one sees what the other did.
- Delete the object after its row, and give every upload a new object key, so a
  late delete cannot hit a fresh copy. A crash in between leaves only an orphan,
  an object that no row points to.

- **Good at:** edits that overwrite or append, resuming, and history: 300 small
  overwrites add about 1.2 GiB, not 300 GiB.
- **Costs:** a block index, the cleanup job, and a client that hashes files.
- **Breaks when:** an edit inserts or removes bytes. Add one byte at the start
  and every byte after it moves along by one. Every block now holds different
  bytes, so all 256 are new, and the upload takes 14 minutes again[^fastcdc].

### Solution 3 — Chunks cut by content

The fault lies in cutting by position, so cut by content instead. Move a small
window along the file. End a _chunk_, a piece whose length can vary, wherever a
hash of the window has a chosen pattern. For example, its low bits are all zero.
The boundary depends only on the nearby bytes, so after an insertion it moves
with them. This is _content-defined chunking_. The network file system LBFS used
it with a 48-byte window and 8 KB average chunks. With compression and caching
it needed over ten times less bandwidth than traditional network file systems on
common workloads[^lbfs].

The hash is a _rolling_ hash: moving one byte along updates it instead of
recomputing the window. FastCDC is a published method that does this about ten
times faster than the classic Rabin fingerprint approach[^fastcdc]. Because a
pattern may not appear for a long time, or appear twice in a row, chunks get a
minimum and a maximum size[^lbfs]. We use an average of 4 MiB, at least 1 MiB,
at most 16 MiB.

The figure cuts a sentence both ways, using a toy hash of three characters.

```figure
name: chunk-boundaries
alt:
  One sentence cut into fixed blocks of eight characters and into chunks whose
  ends depend on the characters. Inserting a character at the start makes every
  fixed block new but only the first content chunk.
guide:
  - "**Each character** is one byte of a file, and **␣** is a space. A
    **vertical line** starts a new block or chunk."
  - "**A bar under characters** marks a piece the server does not have, which
    must be uploaded."
  - "Compare **insert at start** with **overwrite one**, and count what each
    lane must upload."
```

_Figure: An insertion shifts every fixed boundary, while content boundaries move
with the text._

The figure opens with an `X` inserted at the start. In the fixed lane,
`the quic` has become `Xthe qui`, the `c` has moved into the next block, and so
on to the end. All 8 blocks are new. In the other lane the first chunk grows by
one character, and its boundary still falls after `qui`. The other 7 chunks are
the ones the server already has.

A script cuts random files both ways and counts what must be uploaded after each
edit[^sim]. To run quickly, it shrinks everything 64 times: 16 MiB files, 64 KiB
pieces, and a 64-byte overwrite. Scaled back to the 1 GiB file and 4 MiB pieces,
the averages of 200 trials are:

| Edit                       | Fixed blocks | Content chunks |
| -------------------------- | ------------ | -------------- |
| Overwrite 4 KiB in place   | 4.0 MiB      | 6.4 MiB        |
| Insert 1 byte at the start | 1 GiB        | 3.9 MiB        |
| Insert 1 byte anywhere     | 0.53 GiB     | 6.2 MiB        |

Fixed blocks win on overwrites, because a change is likelier to land in a large
chunk than a small one. Content chunks remove the cliff.

**Saving the 1 GiB file, with a few bytes inserted:**

1. The client runs the rolling hash over the file, finds the boundaries, and
   hashes each chunk with SHA-256.
2. It proposes the list, now with each chunk's size, since sizes vary.
3. The server names the missing chunks, usually one. The client uploads it,
   about 6 MiB, in 5 seconds.
4. Commit, journal row, notification: unchanged.
5. The desktop copies the unchanged chunks out of its old copy, fetches the new
   one, and writes the file.

The server, index, privacy, and cleanup are those of Solution 2.

- **Good at:** any local edit, including insertion and removal. Over 30 days our
  file keeps about 1 GiB + 300 × 6.2 MiB ≈ 2.8 GiB.
- **Costs:** more client code and processor time. Every device and every app
  version must cut identically, or identical files stop matching.
- **Breaks when:** a save rewrites the whole file, as re-compressing or
  re-encrypting it does. No two chunks match, and it costs a full upload. LBFS
  notes the same for encrypted files[^lbfs].

## Comparison

| Requirement                  | 1. Whole files              | 2. Fixed blocks          | 3. Content chunks        |
| ---------------------------- | --------------------------- | ------------------------ | ------------------------ |
| Small overwrite in 1 GiB     | 1 GiB, 14 min               | about 4 MiB, 3 s         | about 6 MiB, 5 s         |
| Small insertion at the start | 1 GiB                       | 1 GiB                    | about 4 MiB              |
| 30 days of small overwrites  | 300 GiB                     | about 2.2 GiB            | about 2.9 GiB            |
| Resume a broken upload       | Yes, with a saved ID        | Yes, ask what is missing | Yes, ask what is missing |
| Lose an edit, reveal files   | Neither                     | Neither                  | Neither                  |
| To build and run             | Objects and lifecycle rules | Block index, cleanup     | The same, plus chunking  |

## Recommendation

**Pick Solution 3.** One requirement decides it: a small edit must stay small
even when it inserts or removes bytes. We do not control what programs do when
they save, and with fixed blocks one added byte near the start costs the whole
file. The server is no harder than for Solution 2, and only the client gets
harder.

**Choose differently when:**

- **Large files are only overwritten in place or appended to,** such as disk
  images or recordings. Fixed blocks then upload as little or less, with simpler
  code. Choose Solution 2.
- **Files are small,** say scanned receipts of a few hundred kilobytes. Each is
  one block anyway. Choose Solution 1 and add hashing only if duplicates appear.
- **Files are encrypted before the client sees them.** Each save can look
  entirely new, so chunking buys nothing. Choose Solution 1.

## Failure modes

- **The connection drops during an upload.** Nothing was committed, so other
  devices still see the old version. The client proposes its list again and
  sends what is missing. Only the chunks that were in flight are sent twice,
  each at most 16 MiB.
- **The notification server restarts.** Clients reconnect and read the journal
  from their cursors, so nothing is lost. Spread the reconnections out, or 5
  million arrive at once ([thundering herd](../reliability/thundering-herd.md)).
- **A device returns after months.** Journal rows older than 30 days may have
  been trimmed. The server says the cursor is too old, and the client compares a
  full listing with its folder instead. It must treat unknown local files as
  new, not delete them, because they may exist nowhere else.
- **The file changes during an upload.** A chunk no longer matches its signed
  hash, so S3 refuses it, and the client scans the file again.

## In an interview

**Open with** three questions: How large are files, and how do they change? Must
work survive two offline edits? May identical data be shared between users?

**Then go in this order:** split bytes from metadata, upload then commit, the
journal and cursor, blocks, why fixed boundaries fail, conflicts, cleanup.

**Say it in one breath:** "Bytes go straight to object storage in
content-defined chunks named by their hash. The client sends only the missing
ones. The server commits a version to a per-account journal once its chunks
exist. Devices follow that journal by cursor, and a clash keeps both files."

**Expect these follow-ups:**

- _Can fixed blocks be saved without content chunking?_ Partly. In the
  [rsync](https://rsync.samba.org/tech_report/node2.html) algorithm, one side
  sends hashes of its fixed blocks. The other side searches for them at _every_
  byte offset, so it still finds shifted data[^rsync]. It compares two
  particular versions of a file, while chunk names match across any files.
  Dropbox used rsync to shrink block transfers[^sfj].

## Self-check

<details>
<summary>A notification is lost. What happens?</summary>

The change arrives later. The notification only says "look again". The journal
and the device's cursor decide what the device fetches, and the next long poll
or reconnection finds the row.

</details>

<details>
<summary>One byte is added at the start of a file. Why do fixed blocks all change, but content chunks do not?</summary>

The client counts fixed boundaries from the start, so every block now begins one
byte earlier in the data. A content boundary is wherever the nearby bytes hash
to the pattern. Those bytes moved together, so the boundary moved with them.

</details>

<details>
<summary>The cleanup job finds a chunk that no version lists. Why can it not delete it at once?</summary>

The server may have just told a client that the chunk exists, and that client
may be about to commit a list containing it. A waiting period and a shared lock
protect that client. Either the commit sees the chunk, or the server tells the
client to upload it again.

</details>

<details>
<summary>Why does the client upload the bytes before the server commits the new version?</summary>

A commit makes the version visible to other devices. If it came first, a device
could try to download a file whose bytes have not arrived. Uploading first can
only leave unused bytes, which a job cleans up later.

</details>

## Related

- [Amazon S3](../core-technologies/amazon-s3.md) — presigned and multipart
  uploads, and what the object store guarantees.
- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) — long
  polling and push compared.
- [Design a Collaborative Editor](./collaborative-editor.md) — merging edits
  inside one document instead of keeping two copies.
- [Design a File Uploader](../../frontend-engineering/interview-problems/file-uploader.md)
  — resumable uploads from a web page.

## Sources

[^sfj]:
    Koorapati. "Streaming File Synchronization." Dropbox Tech Blog, 2014.
    <https://dropbox.tech/infrastructure/streaming-file-synchronization>

[^conflict]:
    Dropbox. "What's a conflicted copy?" Dropbox Help Center.
    <https://help.dropbox.com/organize/conflicted-copy>

[^lbfs]:
    Muthitacharoen, Chen, Mazières. "A Low-bandwidth Network File System."
    SOSP, 2001. <https://pdos.csail.mit.edu/papers/lbfs:sosp01/lbfs.pdf>

[^fastcdc]:
    Xia et al. "FastCDC: a Fast and Efficient Content-Defined Chunking Approach
    for Data Deduplication." USENIX ATC, 2016.
    <https://www.usenix.org/system/files/conference/atc16/atc16-paper-xia.pdf>

[^rsync]:
    Tridgell, Mackerras. "The rsync algorithm." Technical report, Australian
    National University, 1996. <https://rsync.samba.org/tech_report/node2.html>

[^harnik]:
    Harnik, Pinkas, Shulman-Peleg. "Side Channels in Cloud Services:
    Deduplication in Cloud Storage." IEEE Security & Privacy, 2010. Preprint.
    <https://www.pinkas.net/PAPERS/hps.pdf>

[^presign]:
    Amazon Web Services. "Download and upload objects with presigned URLs."
    Amazon S3 User Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html>

[^mpu]:
    Amazon Web Services. "Uploading and copying objects using multipart upload
    in Amazon S3." Amazon S3 User Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html>

[^limits]:
    Amazon Web Services. "Amazon S3 multipart upload limits." Amazon S3 User
    Guide. <https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html>

[^integrity]:
    Amazon Web Services. "Checking object integrity for data uploads in Amazon
    S3." Amazon S3 User Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html>

[^sim]:
    Grimoire. Simulation of fixed-size and content-defined chunking,
    `scripts/experiments/file-sync.ts`.
