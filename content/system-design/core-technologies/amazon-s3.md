---
title: Amazon S3
summary:
  A managed object store for any number of immutable blobs, each under a key. It
  offers very high durability, a plain HTTP API, and a bill that follows use.
type: technology
status: reviewed
tags: [object-storage, storage, distributed-systems]
last-verified: 2026-12-30
covers: Amazon S3 general purpose buckets, as documented in December 2026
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
  over HTTP. It holds any number of objects, each up to 48.8 TiB, and you pay by
  use.
- You write an object whole, and you read it whole or by byte range. There is no
  partial update, no rename, and no query, only a paged LIST of keys.
- Durability comes from redundancy across at least three availability zones,
  with periodic integrity checks. The design target is 99.999999999%.
- A large object goes up as a **multipart upload**. Clients send it straight to
  S3 with **presigned URLs**, so the bytes never cross your servers.
- Reach for it for large immutable blobs: media, backups, logs, data-lake files.
  Keep the metadata, and anything you search by, in a database.

## What it is

An application that accepts files has to put the bytes somewhere. A server's own
disk fills up, and you lose it with the machine. A database row can hold the
bytes, but then every [backup](../reliability/backups.md) and replica carries
them too.

Amazon S3 takes that job as a service. It is an object storage
service[^s3-overview]: you hand it a blob and a name, and it keeps the blob and
returns it by name. The total volume and the number of objects are unlimited,
and one object can be as large as 48.8 TiB[^s3-faq][^s3-mpu-limits]. You pay
only for what you use[^s3-faq]. In a system it sits beside the database. The
database holds a row per file with the object's key in it, and S3 holds the
bytes. Readers usually reach them through a
[CDN](../networking-and-security/cdn.md#edges-and-the-origin).

The other clouds sell the same shape. Google Cloud Storage also keeps objects in
buckets and treats an object as an immutable piece of data. It also has storage
classes, lifecycle rules, and signed URLs[^gcs]. Azure Blob Storage calls them
blobs in containers and builds a block blob from blocks that are managed
individually[^azure]. The model carries over, but the limits do not.

## How it works

### Buckets, keys, and objects

A _bucket_ is a named container. An _object_ is data plus metadata. The metadata
is name–value pairs such as the content type, and you can add your own. A _key_
is the object's unique name inside its bucket. AWS sums the model up as "a basic
data map between 'bucket + key + version' and the object itself"[^s3-overview].

The namespace is flat[^s3-overview]. `photos/2026/puppy.jpg` is one key that
contains two slashes, not a file inside two directories. A _prefix_ is any
leading part of a key. Listing with a prefix returns the keys that begin with
it, in UTF-8 binary order. A delimiter such as `/` rolls up keys that share the
next segment, so tools can browse them like directories[^s3-listing].

### Whole objects over HTTP

The API is a handful of HTTP operations on a key[^s3-overview]:

- PUT stores an object.
- GET returns it.
- HEAD returns its metadata.
- DELETE removes it.
- LIST enumerates keys.

A GET can ask for a byte range, and a client can fetch several ranges at once to
download a large object in parallel[^s3-patterns].

A PUT to an existing key replaces the object, because S3 is designed for
full-object updates, not partial ones or appends[^s3-faq]. An update to one key
is atomic: a concurrent reader gets the old object or the new one, never a mix.
Nothing is atomic across keys, though, and when two PUTs to one key race, the
one with the latest timestamp wins[^s3-overview].

Lena and Omar both download `reports/november.csv`. She adds a row and uploads
the file. One second later he uploads his own copy, which never had her row.
Both PUTs succeed, and every reader gets a complete file. But Lena's row is
gone, and nothing tells her.

Three features soften the rule that the last write wins:

- **Versioning** keeps every version of an object under its key, so you can undo
  an overwrite or a delete[^s3-overview].
- **Conditional writes** make a PUT, or the completion of a multipart upload,
  fail if the key already exists. They can also make it fail if the object's
  ETag, which changes with its content, is not the one you
  read[^s3-conditional]. That second form is a
  [compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
  on the key, and it would have refused Omar's upload.
- **Event notifications** tell a
  [queue, a topic](../core-concepts/message-queues.md), or a function that an
  object was created, copied, or deleted[^s3-faq].

### Consistency

S3 gives strong read-after-write consistency: after a successful PUT or DELETE,
any later GET, HEAD, or LIST reflects it, in every region. Bucket configuration
is the exception, because it is eventually consistent[^s3-overview].
[CAP and consistency](../core-concepts/cap-and-consistency.md) defines both.

Strong consistency does not join two writes into one. If a program replaces a
video and then its subtitles, a reader in between gets the new video with the
old subtitles.

### Durability

AWS publishes only the outline of the design. The service has these
parts[^warfield]:

- a front-end fleet that speaks REST,
- a namespace service,
- a storage fleet of hard disks,
- and a fleet that does background work.

In every storage class below except One Zone-IA, the service stores data
redundantly on multiple devices across at least three availability
zones[^s3-faq]. Some of that redundancy is plain
[replication](../core-concepts/replication.md), and some is _erasure coding_. In
erasure coding, the service splits an object into _k_ data shards and computes
_m_ parity shards from them. Any _k_ of the _k + m_ shards rebuild the object.
That survives the same number of failures as full copies with less
capacity[^warfield]. For example, split a 60 MB object into four data shards of
15 MB, and add two parity shards. The six take 90 MB, and any two of them can be
lost. Three full copies also survive two losses, but they take 180 MB. These
shard counts are givens, not the ones S3 uses.

S3 checks integrity at both ends. It verifies a
[checksum](../networking-and-security/checksums.md#verify-on-write-on-read-and-in-the-background)
of every upload before it acknowledges it, keeps checking data at rest, and
repairs what fails from the redundant data[^s3-faq]. The result is designed for
99.999999999% durability (eleven nines) and, in the Standard class, 99.99%
availability[^s3-classes]. Those numbers cover lost hardware, not your own
DELETE. Versioning is the protection against that[^s3-faq].

### Storage classes and lifecycle

Every object has a _storage class_. The colder classes suit data that you read
less often. In exchange, they add retrieval fees, a minimum storage duration, or
a delay before the first byte[^s3-classes].

| Storage class             | Meant for data read…   | Minimum storage duration | Reading it back                             |
| ------------------------- | ---------------------- | ------------------------ | ------------------------------------------- |
| Standard                  | More than once a month | None                     | Milliseconds                                |
| Standard-IA               | About once a month     | 30 days                  | Milliseconds, per-GB fee                    |
| Intelligent-Tiering       | In an unknown pattern  | None                     | S3 moves it between tiers                   |
| Glacier Instant Retrieval | About once a quarter   | 90 days                  | Milliseconds, per-GB fee                    |
| Glacier Flexible          | About once a year      | 90 days                  | Restore first: minutes to hours, per-GB fee |
| Glacier Deep Archive      | Less than once a year  | 180 days                 | Restore first: hours, per-GB fee            |

One Zone-IA is Standard-IA in one availability zone, so it does not survive the
loss of that zone[^s3-classes]. An _object lifecycle_ rule moves objects to
another class, or expires them, at an age you set[^s3-overview].

### Multipart upload

One PUT carries the whole object over one connection. If the connection drops at
90%, the upload starts again from the first byte. Also, one PUT cannot exceed 5
GB at all[^s3-faq]. A _multipart upload_ sends the object as numbered
parts[^s3-mpu]:

1. **Create.** S3 returns an upload ID.
2. **Upload parts.** Each part is a contiguous, numbered piece of the object.
   Parts can go in any order and in parallel, and the client resends a failed
   part without touching the others. S3 answers each with an ETag.
3. **Complete.** The client sends the list of part numbers and ETags, and S3
   assembles the object in part-number order.

A part is between 5 MiB and 5 GiB, except the last, which may be smaller. An
upload has at most 10,000 parts. Those limits set the largest object, because
10,000 parts of 5 GiB is 48.8 TiB[^s3-mpu-limits], which the FAQ rounds to 50
TB[^s3-faq]. AWS suggests multipart from about 100 MB up[^s3-mpu].

```figure
name: upload-planner
object: 1073741824
failure: 60
alt:
  Two strips, each one object from first byte to last. A dropped single PUT
  restarts from the first byte, while a multipart upload sends one part again.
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

The figure opens with 1 GiB in 64 MiB parts and a drop at 60%. The single PUT
sends 614.4 MiB again. The multipart upload has nine parts stored, so it sends
only the tenth again. Move the drop to 90%: the first cost grows to 921.6 MiB,
and the second is still 64 MiB.

### Presigned URLs

Buckets and objects are private unless you grant access[^s3-overview]. A
_presigned URL_ is a URL for one operation on one key, such as a GET to download
or a PUT to upload. Whoever generates it signs it with their credentials, and it
stays valid until an expiry time. It is a bearer token: whoever holds it can use
it, more than once, until it expires. The SDKs allow up to 7 days, and a URL
never outlives the credentials that signed it[^s3-presigned].

That gives the _direct upload_ pattern. The application decides who may upload
what and signs a URL, and the client sends the bytes to S3 itself. For a large
file the application creates the multipart upload and signs one URL per
part[^aws-presigned-parts], as the [worked example](#worked-example) does.

## What it is good at

- **Large immutable blobs.** Think of media, backups, and exports. The total is
  unbounded, and the durability machinery runs without you[^s3-faq].
- **Static assets behind a CDN.** For a working set read again and again, AWS's
  own advice is a cache such as a CDN in front of the bucket[^s3-patterns].
- **Logs and data-lake files read in bulk.** Throughput comes from parallelism:
  many objects or byte ranges fetched at once[^s3-patterns].
- **Data you cannot size in advance.** Capacity is unlimited[^s3-faq], and
  lifecycle rules move what goes cold to a cheaper class[^s3-overview].

## Limits and failure modes

- **No edit in place, no rename.** To change one byte, you write the whole
  object again. To rename a "folder", you rename every object under the
  prefix[^s3-faq]. So give a new version a new key.
- **LIST is not an index.** A listing returns at most 1,000 keys per response,
  in key order only[^s3-listing]. Walking 100 million keys therefore takes
  100,000 requests, each [paged](../core-concepts/api-design.md#pagination) from
  the last. "This user's files, newest first" belongs in a database.
- **Latency is a network service's.** For requests under 512 KB, AWS says median
  latencies are often in the tens of milliseconds[^s3-patterns]. For small
  objects, it says latency-sensitive applications can consistently achieve
  roughly 100–200 ms[^s3-performance]. Both are far up the
  [latency ladder](../core-concepts/numbers-to-know.md#the-latency-ladder) from
  a local disk, so hot reads need a [cache](../core-concepts/caching.md) in
  front.
- **Request rate scales per prefix, and gradually.** AWS says to plan for it
  once a prefix sustains more than 3,500 writes or 11,000 reads a second. S3
  scales up on its own, but answers `503 Slow Down` while it does. Spread
  [hot keys](../core-concepts/sharding.md#hot-shards-and-skew) across prefixes
  and ramp traffic up[^s3-patterns].
- **Costs that surprise.** AWS bills requests and bandwidth as well as
  storage[^s3-mpu]. The colder classes add retrieval fees and a minimum
  duration. For example, if you delete a Standard-IA object after a week, you
  pay for 30 days[^s3-classes].
- **Incomplete multipart uploads keep billing.** An upload that you never
  complete or abort does not expire, and AWS charges for its parts until you
  do[^s3-mpu].
- **Public-bucket mistakes.** The classic leak is a policy that opens a bucket
  to everyone to make one link work. Closing it again does not take back a file
  that a stranger has downloaded. Share a short-lived presigned URL instead, but
  remember that it too works for anyone who has it[^s3-presigned].

## Operating it

Three things to settle before real traffic arrives:

- **Block Public Access stays on.** It is on by default for new buckets, and AWS
  recommends leaving it on unless a use case needs otherwise[^s3-overview].
- **A lifecycle rule aborts incomplete multipart uploads** after a set number of
  days (`AbortIncompleteMultipartUpload`), as AWS recommends[^s3-mpu]. Another
  rule expires old versions, since you pay for every version that the bucket
  keeps[^s3-faq].
- **Retries with backoff.** The AWS SDKs retry a `503` with
  [exponential backoff](../reliability/timeouts-and-retries.md#exponential-backoff)
  on their own. A client that you write without an SDK has to do the
  same[^s3-patterns].

## Choosing it

**Reach for it when** the data is a blob that you write once and read whole or
in ranges. Losing it should also matter more than reading it in a millisecond.

**Look elsewhere when** part of the data changes in place, when you query by
content, or when the read sits on a latency-critical path:

| Instead of it          | When                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A database BLOB column | The bytes are small and must change in the same [transaction](../core-concepts/transactions.md) as their row. S3 is atomic per key only[^s3-overview].                                           |
| A block volume         | Software needs a disk it can write at any offset, such as a database's own files.                                                                                                                |
| A shared file system   | Existing programs expect paths, directories, appends, and renames, which a file system has and the S3 object API does not. AWS also sells S3 Files, a file system in front of a bucket[^s3-faq]. |

## Worked example

**The situation.** Customers
[upload screen recordings from their browsers](../../frontend-engineering/interview-problems/file-uploader.md).
These are givens of the exercise, not measurements of a real system:

- 3,000 uploads a day.
- A typical recording of 2 GiB and a largest of 20 GiB.
- An uplink of 50 Mbit/s.
- One upload in twenty abandoned half-way.

The job is to store the bytes without passing them through the application
servers, survive dropped connections, and keep abandoned uploads from piling up.

**Step 1 — Model the data.** Store one object per recording, under a key that
you never reuse: `recordings/<recording-id>/source`. Everything the product
searches or sorts by (owner, title, state) is a row in the database that holds
the object key. That is because LIST cannot answer "this customer's recordings,
newest first". Uploading straight to S3 also keeps 3,000 × 2 GiB = 6,000 GiB a
day, 597 Mbit/s on average, off the application servers.

**Step 2 — Size the parts.** The 20 GiB recording is over the 5 GB limit of one
PUT, so it has to be a multipart upload. The typical one should be too. As a
single PUT, a drop near the end re-sends up to 2 GiB, which is 5.7 minutes at
this uplink. 20 GiB in 10,000 parts needs parts of only 2.05 MiB, so the 5 MiB
minimum decides. The choice is then between request count and retry cost:

| Part size | Parts for 20 GiB | Requests (parts + 2) | One failure re-sends | Time to re-send |
| --------- | ---------------- | -------------------- | -------------------- | --------------- |
| 5 MiB     | 4,096            | 4,098                | 5 MiB                | 0.8 s           |
| 64 MiB    | 320              | 322                  | 64 MiB               | 10.7 s          |
| 1 GiB     | 20               | 22                   | 1 GiB                | 2.9 min         |

Take 64 MiB: 320 parts for the largest recording, 32 for a typical one, and a
ceiling of 625 GiB per object. The two extra requests create and complete
it[^s3-mpu].

**Step 3 — Run the flow.** The application creates the upload and signs one URL
per part, and the browser sends the parts to S3, a few at a time.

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

_Figure: The application signs and records, and the bytes go from client to S3._

**Step 4 — Check the failures.**

- _A connection drops._ The browser sends that one part again. That costs 64 MiB
  and 10.7 seconds, not a 57.3-minute upload from the start.
- _A URL expires mid-upload._ S3 checks the expiry when a request starts, not
  while it runs[^s3-presigned]. So sign for longer than the 57.3 minutes the
  largest upload takes, or sign in batches as parts finish.
- _The user closes the tab._ The parts stay, and you pay for them. 3,000 uploads
  × 5% × half of 2 GiB is 150 GiB of orphaned parts a day, or 4,500 GiB after a
  month. A lifecycle rule that aborts them after 7 days caps it at about 1,050
  GiB.

**The result.** Recordings travel from the browser to S3 in 64 MiB parts. A
dropped connection costs 10.7 seconds instead of up to 57.3 minutes, and
abandoned parts stop at about 1,050 GiB. S3 did not solve three things:

- Finding a recording, which is the job of the database row.
- Fast playback, which needs a CDN.
- Resuming after a browser restart, for which the application must remember the
  upload ID and its parts.

## In an interview

**Name it when** the design stores or serves files: uploads, media, exports,
backups, logs, datasets.

**Say it in one breath:** "The bytes go to object storage, meaning S3, and the
database keeps a row with the key. Clients upload straight to S3 with presigned
URLs, multipart for anything large, and read through the CDN."

**Then name the cost you are accepting:** objects are immutable and unindexed.
So lookups go through the database, and a read costs tens of milliseconds or
more.

**Expect these follow-ups:**

- A 20 GB upload drops at 90%. What is sent again?
- How does the server learn that an upload finished, and what if it never does?
- How do you show a user's files, newest first?
- Traffic to one prefix jumps tenfold. What does S3 do, and what do you do?

## Self-check

<details>
<summary>A 100 GiB file is uploaded in 5 MiB parts. Why does S3 refuse it, and what is the smallest part size that works?</summary>

100 GiB in 5 MiB parts is 20,480 parts, but an upload may have at most 10,000.
The part size has to be at least 100 GiB ÷ 10,000, which is 10.24 MiB. Larger
parts mean fewer requests, and more to send again after a failure.

</details>

<details>
<summary>A page lists the files in a user's folder, newest first. Why is LIST the wrong tool?</summary>

LIST returns keys in key order, 1,000 per response, and filters by prefix only.
So to sort by time, you first fetch every key under the prefix. The listing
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

Anything that is not lost hardware. The service durably carries out a DELETE or
an overwrite that you sent, so protecting against that needs versioning. Also,
durability is not availability. The Standard class is designed for 99.99%
availability, a far smaller number.

</details>

## Related

- [Replication](../core-concepts/replication.md) — how a system keeps copies,
  which S3 combines with erasure coding.
- [Atomic operations](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
  — the compare-and-set that a conditional write gives a key.
- [Numbers to know](../core-concepts/numbers-to-know.md#what-one-node-can-do) —
  S3's latency and request rate beside a disk, a cache, and a database.
- [CDNs and edge servers](../networking-and-security/cdn.md) — the usual read
  path in front of a bucket.
- [PostgreSQL](./postgresql.md) — a usual home for the row behind each object.
- [Design a File Storage and Sync Service](../interview-problems/file-sync.md) —
  resumable uploads through presigned URLs, with the metadata in a database.
- [Design a Video Streaming Service](../interview-problems/video-streaming.md) —
  multipart uploads of large videos, and playback by byte range through a CDN.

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

[^s3-conditional]:
    AWS. "How to prevent object overwrites with conditional writes." Amazon S3
    User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html>

[^s3-mpu-limits]:
    AWS. "Amazon S3 multipart upload limits." Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html>

[^s3-patterns]:
    AWS. "Performance design patterns for Amazon S3." Amazon S3 User
    Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-design-patterns.html>

[^s3-performance]:
    AWS. "Best practices design patterns: optimizing Amazon S3 performance."
    Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html>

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
