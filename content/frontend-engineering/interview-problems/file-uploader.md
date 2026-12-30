---
title: Design a File Uploader
summary:
  Upload many files of up to 5 GB over poor networks. The answer rests on how
  much work one dropped connection destroys, and on who carries the bytes.
type: problem
status: reviewed
tags: [frontend, browser, storage, fault-tolerance, performance]
last-verified: 2026-12-30
requires:
  - ../../system-design/core-technologies/amazon-s3.md
  - ../browser/web-workers.md
  - ../browser/browser-storage.md
---

# Design a File Uploader

## TL;DR

- Cut each file into **parts of 8 MiB** and send a few at a time **straight to
  object storage**, a service that keeps files. Your server only grants
  permission and keeps records.
- The deciding requirement is a 5 GB file on a network that drops. In one
  request it almost never arrives. In parts, a drop costs seconds of work.
- The price is real logic in the browser: a queue, retries, saved progress, and
  checksums, which are short fingerprints that show whether bytes changed.
- Send files through your own server with a resumable protocol instead when the
  server must see the bytes as they arrive.

## The problem

"Our business app needs a file uploader. People send many files at once, some of
them 5 GB, often from hotel Wi-Fi or a phone."

The web page runs in a _browser_, which sends data to servers in _requests_. A
plain upload is one request that carries the whole file. That works until the
connection drops, because a plain request cannot continue from the middle. Mina
sends a 5 GB video from her hotel at 1 MB a second. After 20 minutes and 1.2 GB
the Wi-Fi drops, and her next attempt starts at the first byte.

## Requirements

**It must** do these things:

- accept many files, from a picker, a folder, or drag and drop
- upload each file of up to 5 GB and show its progress
- pause, resume, and cancel
- continue after a dropped connection or a page reload
- work fully with a keyboard and a screen reader, software that reads the page
  aloud

**How well.** These are givens of the exercise, not measurements:

- A typical user's _uplink_, the speed from their device to the internet, is 8
  Mbit/s, which is 1 MB a second.
- On a poor network the connection drops at random times, on average once every
  10 minutes. A drop ends every request that is running.
- The company receives 1,000 uploads a day, 500 MB on average.
- One upload in twenty is abandoned half-way.
- A stored file must match the file on the user's device.

**Out of scope:** editing files after upload,
[keeping folders in step across devices](../../system-design/interview-problems/file-sync.md),
virus scanning itself, and download.

**Assumptions,** each worth saying aloud:

- _Users are signed in,_ so the server knows who may upload.
- _Storage is object storage such as
  [Amazon S3](../../system-design/core-technologies/amazon-s3.md)._ It stores a
  whole file, called an _object_, under a name called a _key_. The details below
  are S3's.
- _The user keeps the tab open while bytes move._ Nothing here uploads after the
  tab is closed.

## Estimates

**One request for 5 GB.** At 1 MB a second, 5,000 MB take 5,000 seconds, or 83
minutes. Drops come at random, on average every 600 seconds. So the chance that
a stretch of `t` seconds has no drop is $e^{-t/600}$.

- For 5,000 seconds that chance is 0.024%, about one attempt in 4,200.
- The expected time until one attempt survives is $600(e^{t/600}-1)$ seconds.
  That is about 29 days, with about 2,500 GB sent to deliver 5 GB.
- A 100 MB file takes 100 seconds and succeeds 85% of the time.

_Decides:_ one request is fine for small files and hopeless for large ones. The
lost work grows exponentially with the length of the attempt, so shorter
attempts are the cure.

**Part size.** Suppose the file is cut into parts and four are sent at once. The
four share the uplink, so an 8 MiB part takes 34 seconds. (A MiB is 1,048,576
bytes.) A drop loses the four unfinished parts, about half of each on average,
so 16 MiB. Over 5,000 seconds you expect about eight drops.

```chart
type: bar
title: Expected time to upload 5 GB, by part size
subtitle: 1 MB/s uplink, four parts at once, one drop per 10 minutes on average
unit: " min"
labels: ["5 MiB", "8 MiB", "16 MiB", "32 MiB", "64 MiB", "128 MiB", "256 MiB"]
series:
  - name: Expected time
    values: [85, 86, 88, 93, 105, 135, 232]
source: Model, `scripts/experiments/file-uploader.ts`.
```

_Figure: With no drops the file takes 83 minutes. Large parts lose far more time
than small ones._

The bar for 8 MiB can be checked by hand. Sending 16 MiB again takes about 17
seconds, and eight drops cost 8 × 17 = 136 seconds. That is a little over two
minutes on top of the 83. Mina's single request lost 20 minutes to one drop.

S3 requires at least 5 MiB for every part except the last, and allows at most
10,000 parts[^limits]. A 5 GB file in 8 MiB parts has 597, well inside. The
model slightly favors 5 MiB, but it ignores the fixed cost of each request. 8
MiB needs over a third fewer requests and costs about one extra minute.

_Decides:_ parts of 8 MiB.

**Traffic through your servers.** 1,000 uploads × 500 MB is 500 GB a day, about
46 Mbit/s on average and much more at busy hours.

_Decides:_ sending bytes around your servers is worth some setup, though this
load alone would not force it.

## Three solutions

### Solution 1 — One request per file

The page has a real file button, `<input type="file" multiple>`. For each chosen
file it asks your server for a _presigned URL_. That is a web address that
allows one operation on one key until an expiry time, signed with the server's
secret[^presigned]. The page then sends the file straight to storage in one
request.

1. The page sends the file's name and size to your server.
2. The server checks the user and the size, picks a key, and returns a URL.
3. The page sends the file with `XMLHttpRequest`, the older browser API for
   requests. It reports how many bytes have been handed to the network[^xhr].
4. The page tells the server, which checks the stored object and records it.

```mermaid
flowchart TD
    accTitle: One presigned request per file
    accDescr: The browser asks the application server for a signed URL, then sends the whole file to object storage in one request.
    B[Browser] -->|1 name<br/>and size| A[Application server]
    A -->|2 signed<br/>URL| B
    B -->|3 whole<br/>file| S[(Object storage)]
    B -->|4 done| A
```

_Figure: The server grants permission and the file travels around it._

- **Good at:** simplicity. There is no state to save and nothing to assemble.
- **Costs:** every retry sends the whole file again.
- **Breaks when:** files are large or the network is bad. S3 accepts at most 5
  GB in one such request[^integrity], and the estimate above shows that the time
  runs out long before the limit does.

### Solution 2 — A resumable protocol through your server

Now one file can continue where it stopped. The server gives each upload its own
address and remembers its _offset_, the number of bytes it already has.

1. The page creates the upload on your server and saves the returned address.
2. It sends the file in one long request.
3. The connection drops. The page asks the address for the offset.
4. It sends the rest, starting at that byte, with `file.slice(offset)`. Slicing
   selects a range of the file without reading it into memory.

After a reload the user picks the file again, and the page must compare
checksums. Otherwise an edited file is joined to the old beginning.

```mermaid
sequenceDiagram
    accTitle: Resuming by offset
    accDescr: The browser creates an upload, sends bytes until the connection drops, asks the server how many arrived, and sends the rest.
    participant B as Browser
    participant A as Upload server
    participant S as Storage
    B->>A: create upload
    A-->>B: upload address
    B-xA: bytes, connection drops
    B->>A: what is your offset?
    A-->>B: 1,200,000,000
    B->>A: bytes from that offset
    A->>S: store the file
```

_Figure: The server is the memory of how far the upload got._

Here Mina's drop costs her almost nothing. The server answers that it has 1.2
GB, and the page sends the other 3.8 GB. The page has to ask, because its own
count says only what it handed to the network. Bytes that were still on the way
never arrived, and starting after them would leave a hole in the file.

Do not invent this protocol. Two exist:

- **tus** is an open protocol, version 1.0.0 since 2016. The client reads
  `Upload-Offset` with a `HEAD` request, which asks about an address without
  fetching it, and then sends the rest with `PATCH`. Parallel upload is an
  optional extension called Concatenation[^tus].
- **Resumable Uploads for HTTP** is the standard that the IETF, the body that
  publishes internet standards, is writing. As of 25 December 2026 it is **not
  an RFC**. It is Internet-Draft version 16, in the working group's last call
  for comments. It also uses an offset, and it does not support parallel
  requests for one upload[^ietf].

- **Good at:** very little lost work, because the server keeps the bytes that
  arrived. Your code sees every byte, so it can check or convert while the file
  arrives.
- **Costs:** you run servers that carry all 500 GB a day, hold long requests,
  and share the offsets among themselves. One stream per file may not fill a
  long or lossy network path.
- **Breaks when:** the storage behind you cannot append. S3 takes parts of at
  least 5 MiB[^limits], so your server must collect bytes until it has a full
  part.

### Solution 3 — Parts straight to storage

Solution 2 saves Mina's work, but every byte crosses your servers. Solution 1
kept the bytes away from them, but could not resume. Parts give you both. S3 can
accept one object as numbered parts, in any order and in parallel. This is
[multipart upload](../../system-design/core-technologies/amazon-s3.md#multipart-upload):
create an upload, send the parts, then ask S3 to complete it. S3 answers each
part with an _ETag_, a tag that names what it stored, and the completion request
lists the part numbers and ETags[^mpu].

The page needs four more pieces:

- **A queue** that runs at most four part requests at a time.
- **A _worker_,** a
  [second thread](../browser/web-workers.md#a-second-thread-without-the-page)
  without the page, which computes checksums so that the screen stays
  responsive.
- **[IndexedDB](../browser/browser-storage.md#indexeddb),** a database inside
  the browser that survives a reload.
- **A CORS rule** on the storage. CORS is the browser's rule for requests to
  another site. Allow only your site's address, `PUT`, and the checksum header,
  and expose the `ETag` header to your page[^cors]. CORS limits other websites,
  not a hostile program.

```mermaid
sequenceDiagram
    accTitle: Multipart upload with a signature per part
    accDescr: The browser asks the server to create an upload, hashes parts in a worker, gets signed URLs, sends parts to storage, records each result locally, and asks the server to complete.
    participant W as Worker
    participant B as Page
    participant A as Server
    participant S as S3
    B->>A: start, name and size
    A->>S: create upload
    A-->>B: upload ID
    B->>W: hash the next parts
    W-->>B: checksums
    B->>A: sign these parts
    A-->>B: short-lived URLs
    B->>S: PUT parts, four at once
    S-->>B: ETag per part
    B->>A: complete, with parts and checksums
    A->>S: complete
```

_Figure: File bytes go from the page to S3. The server sees only names, numbers,
and checksums._

**Step by step:**

1. The page sends name, size, and type. The server checks them, chooses a key
   that contains no user-supplied name, creates the multipart upload with
   SHA-256 checksums, and writes a database row.
2. The page saves a record in IndexedDB: upload ID, key, part size, and the
   file's name, size, and last-modified time.
3. The worker reads one slice and computes its SHA-256. The browser's digest
   function needs its whole input in memory[^digest]. So you hash part by part,
   and four parts in flight need 32 MiB of buffers.
4. The page asks for URLs for the next few parts and sends each checksum along.
   The server signs each URL with a short life, say 15 minutes. It signs the
   checksum and the part's expected length too[^sigv4], so the URL refuses a
   different value. Without the length, a hostile user could send huge parts.
5. The page sends each part with its checksum header[^presigned]. S3 compares it
   with what arrived and rejects a mismatch with `BadDigest`[^integrity]. SDKs
   build URLs differently, so test that yours refuses a changed part.
6. For each success the page saves the part number, ETag, and checksum.
7. When all parts are done, the page sends that list, and the server completes
   the upload with every part's ETag[^mpu] and checksum[^part]. It then checks
   the size and content of the finished object and marks the row ready.

**What the page asks the server for,** and what it keeps for each file:

- `start(name, size, type)` returns an upload ID and the part size.
- `signPart(uploadId, number, sha256)` returns a URL.
- `status(uploadId)` answers "open", "completed", or "gone".
- `complete(uploadId, parts)` and `abort(uploadId)` end the upload.

```ts
type Upload = {
  uploadId: string;
  partSize: number;
  file: { name: string; size: number; lastModified: number };
  done: Map<number, { etag: string; sha256: string }>; // by part number
  state: "queued" | "sending" | "paused" | "waiting" | "finishing" | "failed";
};
```

On every call the server checks that the signed-in user started that upload, and
it never accepts a key from the page. Otherwise one user could finish or abort
another user's file.

**Retries need a new signature.** S3 checks expiry when a request
starts[^presigned], so a part that waited through a long outage is refused. A
URL signed at 21:00 for 15 minutes is useless when the hotel's network returns
at 21:20. Do not sign all 597 URLs at the start, because an 83-minute upload
would need URLs that live that long. Ask for a fresh URL whenever one is
refused:

```ts
async function sendPart(part: Part, tries = 0): Promise<string> {
  try {
    const url = await api.signPart(part.uploadId, part.number, part.sha256);
    return await put(url, part); // XHR: resolves with ETag, obeys part.signal
  } catch (error) {
    if (tries === 5 || part.signal.aborted) throw error;
    await backoff(tries); // wait longer each time, plus a random amount
    return sendPart(part, tries + 1); // signs again
  }
}
```

Here `api`, `put`, and `backoff` stand for your own code. The waiting rule is
[exponential backoff](../../system-design/reliability/timeouts-and-retries.md#exponential-backoff)
with [jitter](../../system-design/reliability/timeouts-and-retries.md#jitter),
which keeps thousands of pages from retrying at the same instant. Sending a part
number again overwrites that part[^mpu], so a repeat is harmless.

**Resuming after a reload.** The page cannot reopen a file from your user's disk
by its path. So it lists the unfinished records and asks the user to choose the
file again. Name, size, and time find the record, but they do not prove the
contents. So the page asks the server for the upload's status. If it is open,
the worker hashes the finished parts again and compares each with the saved
checksum. If one differs, start a new upload. Without this check, S3 would join
old parts and new ones into a file that nobody has. Every part would pass its
own checksum, so S3 would not report the damage.

- **Good at:** surviving drops, reloads, and large files, while your servers
  carry only small requests.
- **Costs:** the most browser code, a storage setup with CORS, and parts that
  you pay for until the upload is completed or aborted[^mpu].
- **Breaks when:** your server must inspect bytes before they are stored, or the
  browser deletes IndexedDB data to
  [free space](../browser/browser-storage.md#quotas-and-eviction). Then the
  upload starts again.

## Comparison

| Requirement             | One request    | Resumable through server      | Parts to storage |
| ----------------------- | -------------- | ----------------------------- | ---------------- |
| 5 GB on a poor network  | Fails          | Works                         | Works            |
| Work lost in a drop     | The whole file | Little                        | About 16 MiB     |
| Resume after reload     | No             | Yes, pick the file again      | Yes, pick again  |
| Parallel within a file  | No             | No, except as a tus extension | Yes              |
| Bytes cross your server | No             | Yes                           | No               |
| Server sees the stream  | No             | Yes                           | No               |
| Effort                  | Small          | Medium, mostly on the server  | Large            |

## Recommendation

**Pick Solution 3, parts straight to storage.** The requirement that decides it
is a 5 GB file on a network that drops every ten minutes. Parts bound what each
drop can destroy, and your servers stay out of the path. Send files below about
100 MB as one request, which is also where AWS starts to recommend
multipart[^mpu].

**Choose differently when** every file is small, which calls for Solution 1.
Take Solution 2 when the server must see bytes as they arrive, or your storage
has no multipart upload. It also gives a protocol that does not tie you to one
vendor. A library can save you the code of either design, if it does the reload
check.

### The page around every design

All three solutions share this interface, so keyboard and screen reader users
get the same support from each. Give every row button the file's name, as in
"Pause report.zip". When a row goes, move focus to the next row.

**Picking and dropping.** Start with real buttons. A file input opens the
system's picker and works with a
[keyboard](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)
without extra code. A second input with the `webkitdirectory` attribute lets the
user choose a whole folder, and each file carries its relative path[^folder].

A drop area is an extra for people with a mouse, never the only way. When a
folder is dropped, you read it through a directory reader, which returns entries
in batches. In Chromium a batch holds at most 100, so call it until it returns
nothing[^entries].

**Checks before the upload.** Check the size and the file extension as soon as a
file is chosen, and say which file is wrong and why. This is help for the user.
It protects nothing, because anyone can send requests without your page. A
file's declared type is easy to fake too[^owasp].

So the server repeats every check. It generates the stored name, limits the
size, verifies the content's signature bytes where that matters, and keeps the
file unavailable until it has passed[^owasp].

**Duplicates.** If a chosen file matches a queued one by name, size, and time,
ask before adding it. The server can also compare size and checksum after
completion. S3's SHA-256 checksum for a multipart object is built from the part
checksums[^integrity], so equal files match only with equal part sizes. Compare
within one team only, because "we already have this" can reveal another
customer's file.

**Previews without running out of memory.** A compressed photo grows when the
browser decodes it. At 4 bytes a pixel, a 6,000 × 4,000 photo needs 96 MB, so a
hundred would need 9.6 GB. Show the file name at once, decode one image at a
time into a small thumbnail, and only for rows on screen. Release every address
from `URL.createObjectURL` when its row goes, or the file stays referenced,
which is a common
[memory leak](../web-performance/browser-memory-leaks.md#four-usual-causes).

**Progress that is honest.** The bytes that `xhr.upload` reports are bytes
handed to the network[^xhr]. The server has not confirmed them. A retry makes
that number fall back.

So count a part as saved when S3 answers, and show that total as the progress.
Each part is under 0.2% of a 5 GB file. At 1 MB a second, four parts that start
together also finish together, so the total can stand still for half a minute.
So also show the bytes in flight, marked "sending". After the last part, show
"Finishing" until the server confirms completion, rather than a full bar that
hangs.

`fetch` can stream a request body in all major engines since December
2026[^streams]. It does not replace XHR here. A streamed body over HTTP/1.x is a
network error[^fetch], and counting what the page produced confirms nothing.

Use a `<progress>` element with a label per file. Do not read every change
aloud. Put one empty `<p role="status">` in the page and write milestones into
it, such as "report.zip: half done" or "3 files failed". This is a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
text that a screen reader announces when it changes.

**Pause** stops starting new parts. It also aborts the running ones if the user
needs the bandwidth now, and you lose only those. **Cancel** aborts the
requests, deletes the local record, and asks the server to abort the upload. A
part that was already running can still succeed after that, and AWS says to stop
an upload only when its parts have ended[^mpu]. So the server aborts again
later.

While bytes are moving, listen for `beforeunload`, which asks the browser to
show a "leave page?" dialog. The browser shows it only after the user has
interacted with the page, with its own wording, and mobile browsers may never
fire the event[^unload]. Remove the listener when nothing is moving. Saving
after every part is what actually protects the work.

**One queue across tabs.** Two tabs that each send four parts double the
requests on the same uplink, so parts take longer and drops destroy more. Use
the [Web Locks API](../browser/browser-storage.md#several-tabs-at-once), which
lets one tab at a time hold a named lock. A tab sends its own files only while
it holds the lock, so tabs take turns. A second lock per upload record stops two
tabs from resuming the same file. A `BroadcastChannel`, a message line between
tabs of one site, tells the other tabs what is being sent.

## Failure modes

- **The network is gone for an hour.** Mark the file "waiting", keep the record,
  and offer a Retry button.
- **The completion answer is lost.** The page asks again. The server first
  checks whether the object already exists, so that a repeat succeeds, as in
  [idempotent requests](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).
- **Parts are abandoned.** S3 keeps and bills them until the upload is completed
  or aborted[^mpu]. With the givens, 1,000 × 5% × 250 MB is 12.5 GB a day, or
  4.6 TB after a year. A _lifecycle rule_, a timed cleanup on the storage,
  aborts uploads after 7 days and holds that near 87.5 GB[^mpu]. It also ends a
  paused upload of that age, so the page then starts again.
- **A stolen signed URL.** Anyone who has it can use it until it
  expires[^presigned]. So sign one part, for one user's key, for minutes.

## In an interview

**Open with** the largest file, the network, whether an upload must survive a
reload, and whether the server must see the bytes.

**Say it in one breath:** "The browser sends parts in parallel, straight to
object storage, with short-lived signed URLs. It saves each finished part, so a
drop or a reload repeats only the rest."

**Expect these follow-ups:**

- _Why not 100 parallel parts?_ The uplink is shared, so each part takes longer
  and every drop destroys more.
- _How do you know the file arrived intact?_ A checksum per part that the
  storage verifies, as in
  [end-to-end checks](../../system-design/networking-and-security/checksums.md#the-end-to-end-argument).

## Self-check

<details>
<summary>The uplink is ten times faster, 10 MB a second. Does the case for parts survive?</summary>

A 5 GB file now takes 500 seconds. One request survives with chance
$e^{-500/600}$, about 43%, so more than half of the attempts still fail. Parts
still matter. They now take a few seconds, so larger parts would also be fine.

</details>

<details>
<summary>A teammate raises the part size to 256 MiB to make fewer requests. What happens?</summary>

With four at once on a 1 MB/s uplink, one part takes about 18 minutes, longer
than the average time between drops. Only 17% of attempts at a part succeed, and
the model puts the file at 232 minutes instead of 86.

</details>

<details>
<summary>After a reload, the user picks a file with the same name and size that was edited. What protects the upload?</summary>

The last-modified time usually differs, so no record matches. If it does match,
the worker hashes the finished parts again and finds a different checksum. The
page then starts a new upload instead of mixing two versions.

</details>

## Related

- [Amazon S3](../../system-design/core-technologies/amazon-s3.md) — multipart
  upload, presigned URLs, and lifecycle cleanup.
- [Web Workers](../browser/web-workers.md) — hashing without freezing the page.
- [Browser Storage](../browser/browser-storage.md) — saved progress, eviction,
  and locks across tabs.
- [Timeouts and Retries](../../system-design/reliability/timeouts-and-retries.md)
  — how long to wait before sending a part again.

## Sources

[^mpu]:
    Amazon Web Services. "Uploading and copying objects using multipart upload
    in Amazon S3." Amazon S3 User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html>

[^part]:
    Amazon Web Services. "CompletedPart." Amazon S3 API Reference. Accessed
    December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompletedPart.html>

[^limits]:
    Amazon Web Services. "Amazon S3 multipart upload limits." Amazon S3 User
    Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html>

[^presigned]:
    Amazon Web Services. "Download and upload objects with presigned URLs."
    Amazon S3 User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html>

[^integrity]:
    Amazon Web Services. "Checking object integrity for data uploads in Amazon
    S3." Amazon S3 User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html>

[^sigv4]:
    Amazon Web Services. "Create a signed AWS API request." IAM User Guide.
    Accessed December 2026.
    <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html>

[^cors]:
    Amazon Web Services. "Elements of a CORS configuration." Amazon S3 User
    Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html>

[^tus]:
    Geisendörfer, F. and others. "Resumable upload protocol 1.0.x."
    tus.io, 2016. <https://tus.io/protocols/resumable-upload>

[^ietf]:
    Kleidl, M., Zhang, G. and Pardue, L. "Resumable Uploads for HTTP."
    Internet-Draft draft-ietf-httpbis-resumable-upload-16, IETF, 2026. IETF
    Datatracker, accessed December 2026.
    <https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/>

[^xhr]:
    WHATWG. "XMLHttpRequest Standard," the send() method. Living Standard.
    Accessed December 2026. <https://xhr.spec.whatwg.org/#the-send()-method>

[^digest]:
    MDN. "SubtleCrypto: digest() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest>

[^folder]:
    MDN. "HTMLInputElement: webkitdirectory property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory>

[^entries]:
    MDN. "FileSystemDirectoryReader: readEntries() method." Accessed
    December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/FileSystemDirectoryReader/readEntries>

[^owasp]:
    OWASP. "File Upload Cheat Sheet." OWASP Cheat Sheet Series. Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html>

[^unload]:
    MDN. "Window: beforeunload event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event>

[^fetch]:
    WHATWG. "Fetch Standard," HTTP-network fetch. Living Standard. Accessed
    December 2026. <https://fetch.spec.whatwg.org/#http-network-fetch>

[^streams]:
    web-platform-dx. "Fetch upload streams." Web Platform Status, 2026.
    <https://webstatus.dev/features/fetch-request-streams>
