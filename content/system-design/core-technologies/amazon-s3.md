---
title: Amazon S3
summary:
  A managed object store that keeps any number of immutable blobs, each under a
  key, with very high durability, a plain HTTP API, and a bill that follows use.
type: technology
status: draft
tags: [object-storage, storage, distributed-systems]
last-verified: 2026-11-19
covers: Amazon S3 general purpose buckets, as documented in November 2026
aliases: [S3, object storage, blob storage]
terms:
  Erasure coding: "#durability"
  Storage class: "#storage-classes-and-lifecycle"
  Object lifecycle: "#storage-classes-and-lifecycle"
  Multipart upload: "#multipart-upload"
  Presigned URL: "#presigned-urls"
---

# Amazon S3

## TL;DR

- S3 is _object storage_: a bucket maps a key to a blob of bytes plus metadata,
  over HTTP. It holds any number of objects, each up to 48.8 TiB, billed by use.
- An object is written whole and read whole or by byte range. There is no
  partial update, no rename, and no query — only a paged LIST of keys.
- Durability comes from redundancy across at least three availability zones,
  checked continuously with checksums. The design target is 99.999999999%.
- A large object goes up as a **multipart upload**, and clients send it straight
  to S3 with **presigned URLs**, so the bytes never cross your servers.
- Reach for it for large immutable blobs: media, backups, logs, data-lake files.
  Keep the metadata, and anything you search by, in a database.

## What it is

An application that accepts files has to put the bytes somewhere. A server's own
disk fills up and is lost with the machine; a database row can hold the bytes,
but then every backup and replica carries them too.

Amazon S3 takes that job as a service. It is an object storage
service[^s3-overview]: you hand it a blob and a name, and it keeps the blob and
returns it by name. The total volume and the number of objects are unlimited,
one object can be as large as 48.8 TiB[^s3-faq][^s3-mpu-limits], and you pay
only for what you use[^s3-faq]. In a system it sits beside the database: the
database holds a row per file with the object's key in it, S3 holds the bytes,
and readers usually reach them through a
[CDN](../networking-and-security/cdn.md#edges-and-the-origin).

The other clouds sell the same shape. Google Cloud Storage also keeps objects in
buckets, treats an object as an immutable piece of data, and has storage
classes, lifecycle rules, and signed URLs[^gcs]. Azure Blob Storage calls them
blobs in containers and builds a block blob from blocks that are managed
individually[^azure]. The model carries over; the limits do not.

## How it works

### Buckets, keys, and objects

A _bucket_ is a named container. An _object_ is data plus metadata: name–value
pairs such as the content type, to which you can add your own. A _key_ is the
object's unique name inside its bucket. AWS sums the model up as "a basic data
map between 'bucket + key + version' and the object itself"[^s3-overview].

The namespace is flat[^s3-overview]. `photos/2026/puppy.jpg` is one key that
contains two slashes, not a file inside two directories. A _prefix_ is any
leading part of a key. Listing with a prefix returns the keys that begin with
it, in UTF-8 binary order, and a delimiter such as `/` rolls up keys that share
the next segment, so tools can browse them like directories[^s3-listing].

### Whole objects over HTTP

The API is a handful of HTTP operations on a key: PUT stores an object, GET
returns it, HEAD returns its metadata, DELETE removes it, and LIST enumerates
keys[^s3-overview]. A GET can ask for a byte range, and a client can fetch
several ranges at once to download a large object in parallel[^s3-patterns].

A PUT to an existing key replaces the object: S3 is designed for full-object
updates, not partial ones or appends[^s3-faq]. An update to one key is atomic —
a concurrent reader gets the old object or the new one, never a mix — but
nothing is atomic across keys, and when two PUTs to one key race, the one with
the latest timestamp wins[^s3-overview]. Three features soften that:

- **Versioning** keeps every version of an object under its key, so an overwrite
  or a delete can be undone[^s3-overview].
- **Conditional writes** make a PUT, or the completion of a multipart upload,
  fail if the key already exists[^s3-mpu] — a
  [compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
  on the key.
- **Event notifications** tell a
  [queue, a topic](../core-concepts/message-queues.md), or a function that an
  object was created, copied, or deleted[^s3-faq].

### Consistency

S3 gives strong read-after-write consistency: after a successful PUT or DELETE,
any later GET, HEAD, or LIST reflects it, in every region. Bucket configuration
is the exception; it is eventually consistent[^s3-overview].
[CAP and consistency](../core-concepts/cap-and-consistency.md) defines both.

### Durability

AWS publishes only the outline of the design. The service is a front-end fleet
that speaks REST, a namespace service, a storage fleet of hard disks, and a
fleet that does background work[^warfield]. Data is stored redundantly on
multiple devices across at least three availability zones[^s3-faq]. Some of that
redundancy is plain [replication](../core-concepts/replication.md), and some is
_erasure coding_: an object is split into _k_ data shards, _m_ parity shards are
computed from them, and any _k_ of the _k + m_ rebuild it. That survives the
same number of failures as full copies with less capacity[^warfield].

Integrity is checked at both ends. S3 verifies a
[checksum](../networking-and-security/checksums.md#verify-on-write-on-read-and-in-the-background)
of every upload before it acknowledges it, keeps checking data at rest, and
repairs what fails from the redundant data[^s3-faq]. The result is designed for
99.999999999% durability — eleven nines — and, in the Standard class, 99.99%
availability[^s3-classes]. Those numbers cover lost hardware, not your own
DELETE; versioning is the protection against that[^s3-faq].

### Storage classes and lifecycle

Every object has a _storage class_. The colder classes suit data that is read
less often, and add retrieval fees, a minimum storage duration, or a delay
before the first byte[^s3-classes].

| Storage class             | Meant for data read…   | Minimum storage duration | Reading it back                 |
| ------------------------- | ---------------------- | ------------------------ | ------------------------------- |
| Standard                  | More than once a month | None                     | Milliseconds                    |
| Standard-IA               | About once a month     | 30 days                  | Milliseconds, per-GB fee        |
| Intelligent-Tiering       | In an unknown pattern  | None                     | S3 moves it between tiers       |
| Glacier Instant Retrieval | About once a quarter   | 90 days                  | Milliseconds, per-GB fee        |
| Glacier Flexible          | About once a year      | 90 days                  | Restore first: minutes to hours |
| Glacier Deep Archive      | Less than once a year  | 180 days                 | Restore first: hours            |

One Zone-IA is Standard-IA in one availability zone, and does not survive the
loss of it[^s3-classes]. An _object lifecycle_ rule moves objects to another
class, or expires them, at an age you set[^s3-overview].

### Multipart upload

One PUT carries the whole object over one connection: if it drops at 90%, the
upload starts again from the first byte, and one PUT cannot exceed 5 GB at
all[^s3-faq]. A _multipart upload_ sends the object as numbered parts[^s3-mpu]:

1. **Create.** S3 returns an upload ID.
2. **Upload parts.** Each part is a contiguous, numbered piece of the object.
   Parts can go in any order and in parallel, and a part that fails is sent
   again without touching the others. S3 answers each with an ETag.
3. **Complete.** The client sends the list of part numbers and ETags, and S3
   assembles the object in part-number order.

A part is between 5 MiB and 5 GiB, except the last, which may be smaller, and an
upload has at most 10,000 parts. Those limits set the largest object: 10,000
parts of 5 GiB is 48.8 TiB[^s3-mpu-limits], which the FAQ rounds to 50
TB[^s3-faq]. AWS suggests multipart from about 100 MB up[^s3-mpu].

```figure
name: upload-planner
object: 1073741824
failure: 60
alt:
  Two strips, each one object from first byte to last. A dropped single PUT
  restarts from the first byte; a multipart upload sends one part again.
guide:
  - "**Each strip** is the object from its first byte on the left to its last
    on the right. The **vertical line** is where the connection drops."
  - "**A filled block** is data S3 has stored and keeps. **A block with a heavy
    outline** was sent and has to be sent again. The gaps are part boundaries."
  - "**A crossed-out strip** is an upload S3 refuses. Set the object to 100 GiB
    and the part size to 5 MiB, then raise the part size until S3 accepts it."
```

_Figure: One dropped connection costs a single PUT everything sent so far, and a
multipart upload at most one part._

### Presigned URLs

Buckets and objects are private unless you grant access[^s3-overview]. A
_presigned URL_ is a URL for one operation on one key — a GET to download, a PUT
to upload — signed with the credentials of whoever generated it and valid until
an expiry time. It is a bearer token: whoever holds it can use it, more than
once, until it expires. The SDKs allow up to 7 days, and a URL never outlives
the credentials that signed it[^s3-presigned].

That gives the _direct upload_ pattern: the application decides who may upload
what and signs a URL; the client sends the bytes to S3 itself. For a large file
the application creates the multipart upload and signs one URL per
part[^aws-presigned-parts], as the [worked example](#worked-example) does.

## What it is good at

- **Large immutable blobs** — media, backups, exports. The total is unbounded
  and the durability machinery runs without you[^s3-faq].
- **Static assets behind a CDN.** For a working set read again and again, AWS's
  own advice is a cache such as a CDN in front of the bucket[^s3-patterns].
- **Logs and data-lake files read in bulk.** Throughput comes from parallelism:
  many objects or byte ranges fetched at once[^s3-patterns].
- **Data you cannot size in advance.** There is no capacity to provision, and
  lifecycle rules move what goes cold to a cheaper class[^s3-overview].

## Limits and failure modes

- **No edit in place, no rename.** Changing one byte means writing the whole
  object again, and renaming a "folder" means renaming every object under the
  prefix[^s3-faq]. Give a new version a new key.
- **LIST is not an index.** A listing returns at most 1,000 keys per response,
  in key order only[^s3-listing], so walking 100 million keys takes 100,000
  requests, each [paged](../core-concepts/api-design.md#pagination) from the
  last. "This user's files, newest first" belongs in a database.
- **Latency is a network service's.** AWS puts the median for small requests "in
  the tens of milliseconds"[^s3-patterns], far up the
  [latency ladder](../core-concepts/numbers-to-know.md#the-latency-ladder) from
  a local disk. Hot reads need a [cache](../core-concepts/caching.md) in front.
- **Request rate scales per prefix, and gradually.** AWS says to plan for it
  once a prefix sustains more than 3,500 writes or 5,500 reads a second. S3
  scales up on its own, but answers `503 Slow Down` while it does. Spread
  [hot keys](../core-concepts/sharding.md#hot-shards-and-skew) across prefixes
  and ramp traffic up[^s3-patterns].
- **Costs that surprise.** Requests and bandwidth are billed as well as
  storage[^s3-mpu]. The colder classes add retrieval fees and a minimum
  duration: a Standard-IA object deleted after a week is billed for 30
  days[^s3-classes].
- **Incomplete multipart uploads keep billing.** An upload never completed or
  aborted does not expire; its parts are charged until it is[^s3-mpu].
- **Public-bucket mistakes.** The classic leak is a policy that opens a bucket
  to everyone to make one link work. Share a short-lived presigned URL instead;
  it too works for anyone who has it[^s3-presigned].

## Operating it

Three things to settle before real traffic arrives:

- **Block Public Access stays on.** It is on by default for new buckets, and AWS
  recommends leaving it on unless a use case needs otherwise[^s3-overview].
- **A lifecycle rule aborts incomplete multipart uploads** after a set number of
  days (`AbortIncompleteMultipartUpload`), as AWS recommends[^s3-mpu]. Another
  expires old versions, since every version kept is billed[^s3-faq].
- **Retries with backoff.** The AWS SDKs retry a `503` with
  [exponential backoff](../reliability/timeouts-and-retries.md#exponential-backoff)
  on their own; a client written without one has to do the same[^s3-patterns].

## Choosing it

**Reach for it when** the data is a blob written once and read whole or in
ranges, and losing it matters more than reading it in a millisecond.

**Look elsewhere when** part of the data changes in place, when you query by
content, or when the read sits on a latency-critical path:

| Instead of it          | When                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A database BLOB column | The bytes are small and must change in the same [transaction](../core-concepts/transactions.md) as their row; S3 is atomic per key only[^s3-overview]. |
| A block volume         | Software needs a disk it can write at any offset, such as a database's own files.                                                                      |
| A shared file system   | Existing programs expect paths, directories, appends, and renames, which a file system has and S3 does not[^s3-faq].                                   |

## Worked example

**The situation.** Customers upload screen recordings from their browsers. The
givens of the exercise, not measurements of a real system: 3,000 uploads a day,
a typical recording of 2 GiB and a largest of 20 GiB, an uplink of 50 Mbit/s,
and one upload in twenty abandoned half-way. The job: store the bytes without
passing them through the application servers, survive dropped connections, and
keep abandoned uploads from piling up.

**Step 1 — Model the data.** One object per recording, under a key that is never
reused: `recordings/<recording-id>/source`. Everything the product searches or
sorts by — owner, title, state — is a row in the database that holds the object
key, because LIST cannot answer "this customer's recordings, newest first".
Uploading straight to S3 also keeps 3,000 × 2 GiB = 6,000 GiB a day, 597 Mbit/s
on average, off the application servers.

**Step 2 — Size the parts.** The 20 GiB recording is over the 5 GB limit of one
PUT, so it has to be a multipart upload. The typical one should be too: as a
single PUT, a drop near the end re-sends up to 2 GiB, 5.7 minutes at this
uplink. 20 GiB in 10,000 parts needs parts of only 2.05 MiB, so the 5 MiB
minimum decides, and the choice is between request count and retry cost:

| Part size | Parts for 20 GiB | Requests (parts + 2) | One failure re-sends | Time to re-send |
| --------- | ---------------- | -------------------- | -------------------- | --------------- |
| 5 MiB     | 4,096            | 4,098                | 5 MiB                | 0.8 s           |
| 64 MiB    | 320              | 322                  | 64 MiB               | 10.7 s          |
| 1 GiB     | 20               | 22                   | 1 GiB                | 2.9 min         |

Take 64 MiB: 320 parts for the largest recording, 32 for a typical one, and a
ceiling of 625 GiB per object. The two extra requests create and complete
it[^s3-mpu].

**Step 3 — Run the flow.** The application creates the upload and signs one URL
per part; the browser sends the parts to S3, a few at a time.

```mermaid
sequenceDiagram
    accTitle: Direct multipart upload with presigned URLs
    accDescr: The client asks the application to start an upload. The application creates a multipart upload in S3 and returns one presigned URL per part. The client sends the parts straight to S3, then the application completes the upload and marks the recording ready in its database.
    participant C as Client
    participant A as Application
    participant S as S3
    C->>A: start upload, name and size
    A->>S: CreateMultipartUpload
    S-->>A: upload ID
    A-->>C: one presigned URL per part
    C->>S: PUT each part, in parallel
    S-->>C: ETag per part
    C->>A: finished, part numbers and ETags
    A->>S: CompleteMultipartUpload
    Note over A: mark the recording ready
```

_Figure: The application signs and records; the bytes go from client to S3._

**Step 4 — Check the failures.**

- _A connection drops._ The browser sends that one part again: 64 MiB and 10.7
  seconds, not a 57.3-minute upload from the start.
- _A URL expires mid-upload._ S3 checks the expiry when a request starts, not
  while it runs[^s3-presigned], so sign for longer than the 57.3 minutes the
  largest upload takes, or sign in batches as parts finish.
- _The user closes the tab._ The parts stay, and bill: 3,000 uploads × 5% × half
  of 2 GiB is 150 GiB of orphaned parts a day, 4,500 GiB after a month. A
  lifecycle rule that aborts them after 7 days caps it at 1,050 GiB.

**The result.** Recordings travel from the browser to S3 in 64 MiB parts, a
dropped connection costs 10.7 seconds instead of up to 57.3 minutes, and
abandoned parts stop at 1,050 GiB. S3 did not solve finding a recording — that
is the database's row — nor fast playback, which needs a CDN, nor resuming after
a browser restart: the application must remember the upload ID and its parts.

## In an interview

**Name it when** the design stores or serves files: uploads, media, exports,
backups, logs, datasets.

**Say it in one breath:** "The bytes go to object storage — S3 — and the
database keeps a row with the key. Clients upload straight to S3 with presigned
URLs, multipart for anything large, and read through the CDN."

**Then name the cost you are accepting:** objects are immutable and unindexed,
so lookups go through the database, and a read costs tens of milliseconds.

**Expect these follow-ups:**

- A 20 GB upload drops at 90%. What is sent again?
- How does the server learn that an upload finished, and what if it never does?
- How do you show a user's files, newest first?
- Traffic to one prefix jumps tenfold. What does S3 do, and what do you do?

## Self-check

<details>
<summary>A 100 GiB file is uploaded in 5 MiB parts. Why does S3 refuse it, and what is the smallest part size that works?</summary>

100 GiB in 5 MiB parts is 20,480 parts, and an upload may have at most 10,000.
The part size has to be at least 100 GiB ÷ 10,000, which is 10.24 MiB. Larger
parts mean fewer requests, and more to send again after a failure.

</details>

<details>
<summary>A page lists the files in a user's folder, newest first. Why is LIST the wrong tool?</summary>

LIST returns keys in key order, 1,000 per response, and filters by prefix only,
so sorting by time means fetching every key under the prefix first. The listing
belongs in a database table indexed by owner and creation time.

</details>

<details>
<summary>One server completes a PUT and another immediately GETs the key. What does it read? What if both had PUT at the same moment?</summary>

It reads the new object: S3 is strongly consistent after a successful write. If
two PUTs race, each is atomic, but only the one with the later timestamp
remains, and nothing tells the loser. A conditional write prevents that.

</details>

<details>
<summary>What does "eleven nines of durability" not protect you from?</summary>

Anything that is not lost hardware. A DELETE or an overwrite you sent is carried
out durably, so that needs versioning. And durability is not availability:
Standard is designed for 99.99% availability, a far smaller number.

</details>

## Related

- [Replication](../core-concepts/replication.md) — how copies are kept; S3
  combines it with erasure coding.
- [Atomic operations](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
  — the compare-and-set that a conditional write gives a key.
- [Numbers to know](../core-concepts/numbers-to-know.md#what-one-node-can-do) —
  S3's latency and request rate beside a disk, a cache, and a database.
- [CDNs and edge servers](../networking-and-security/cdn.md) — the usual read
  path in front of a bucket.
- [PostgreSQL](./postgresql.md) — a usual home for the row behind each object.

## Sources

[^s3-overview]:
    AWS. "What is Amazon S3?" Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html>

[^s3-listing]:
    AWS. "Listing object keys programmatically." Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/ListingKeysUsingAPIs.html>

[^s3-mpu]:
    AWS. "Uploading and copying objects using multipart upload in Amazon S3."
    Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html>

[^s3-mpu-limits]:
    AWS. "Amazon S3 multipart upload limits." Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html>

[^s3-patterns]:
    AWS. "Performance design patterns for Amazon S3." Amazon S3 User
    Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-design-patterns.html>

[^s3-classes]:
    AWS. "Understanding and managing Amazon S3 storage classes." Amazon S3 User
    Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage-class-intro.html>

[^s3-presigned]:
    AWS. "Download and upload objects with presigned URLs." Amazon S3 User
    Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html>

[^s3-faq]: AWS. "Amazon S3 FAQs." 2026. <https://aws.amazon.com/s3/faqs/>

[^aws-presigned-parts]:
    Beswick, J. "Uploading large objects to Amazon S3 using multipart upload and
    transfer acceleration." AWS Compute Blog, 2023.
    <https://aws.amazon.com/blogs/compute/uploading-large-objects-to-amazon-s3-using-multipart-upload-and-transfer-acceleration/>

[^warfield]:
    Warfield, A. "Building and operating a pretty big storage system called S3."
    All Things Distributed, 2023.
    <https://www.allthingsdistributed.com/2023/07/building-and-operating-a-pretty-big-storage-system.html>

[^gcs]:
    Google Cloud. "Cloud Storage overview." Cloud Storage documentation, 2026.
    <https://docs.cloud.google.com/storage/docs/introduction>

[^azure]:
    Microsoft. "Introduction to Azure Blob Storage." Azure Storage
    documentation, 2026.
    <https://learn.microsoft.com/en-us/azure/storage/blobs/storage-blobs-introduction>
