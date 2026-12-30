---
title: Design a Video Streaming Service
summary:
  Take one uploaded video and play it well on any device and connection. The
  hard parts are turning one file into many versions quickly, and paying to send
  them.
type: problem
status: reviewed
tags: [caching, distributed-systems, http, batch-processing, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../networking-and-security/cdn.md
  - ../core-technologies/amazon-s3.md
---

# Design a Video Streaming Service

## TL;DR

- Upload straight to object storage **in parts**, so a dropped connection costs
  one part and not the whole file.
- Re-encode every video into a **ladder** of qualities, cut into short
  **segments**. The player picks a quality for each segment, and a CDN serves
  the segments as plain files.
- **Split the work:** encode one-minute chunks in parallel. Make a few common
  qualities at once, and the rest only for videos that people watch. A CDN is a
  fleet of cache servers near viewers.
- Two facts decide this: the 10-minute publish target, and the many videos that
  people rarely watch.
- **Delivery is the big bill**, so send fewer bytes and watch the CDN's hit
  rate.

## The problem

"Design a video service. Users upload videos, and others watch them on any
device and any connection."

A video file is large, and it is made for one kind of viewer. Three terms
explain why:

- A **codec** is the method that compresses video and, later, decompresses it.
  H.264 is a widely supported one. A device can play only the codecs it has a
  decoder for.
- The **bitrate** is how many bits one second of video takes, measured in Mbit/s
  (millions of bits a second). A higher bitrate usually looks better and needs a
  faster network.
- A **container** is the file format that holds the compressed video, the audio,
  and the timing information together. MP4 is one.

A phone records at, say, 8 Mbit/s, while a viewer on a train may receive 1
Mbit/s. So the same file keeps stopping for that viewer. The service therefore
has to make **many versions from one upload**. It has to do that **quickly**,
because the uploader is waiting, and then it sends those bytes to very many
people.

## Requirements

**It must:**

- accept an upload,
- survive a broken connection during the upload,
- make the video playable on phones, browsers, and televisions,
- stream the video,
- show the uploader whether it is ready,
- count views.

**How well.** These are givens of the exercise:

- 100,000 uploads a day, 10 minutes long on average, recorded at 1080p (1920 ×
  1080 pixels) and 8 Mbit/s. The longest is one hour.
- 5 million hours watched a day. The busiest hour is three times the average,
  for uploads and for viewing.
- 99 of 100 videos are playable within 10 minutes of the upload finishing.
- Playback starts within 2 seconds and keeps going on a connection of 0.5
  Mbit/s.
- An upload reported as finished is never lost.

**Out of scope:** accounts, search,
[recommendations](../../ai-engineering/machine-learning-systems/recommender-systems.md),
and advertising. Also:

- _Live streaming._ While someone records, there is no finished file to split.
  Facebook reports that its upload pipeline was a mismatch for live video[^sve].
- _DRM_, which is encryption whose keys only approved players get, to hinder
  copying. It adds a key service and leaves encoding and delivery as they are.

**Assumptions,** each worth saying aloud:

- _A view count may be a few minutes late and slightly wrong._ Nobody is billed
  by it, so it must never delay playback.
- _Most videos are watched rarely, and a few get most of the watch time._
  YouTube's engineers describe exactly this shape[^vcu]. If your service is
  different, the recommendation changes.
- _A new video may top out at 720p for a while,_ so the uploader can share
  sooner.

## Estimates

**Uploads.** 100,000 ÷ 86,400 seconds ≈ 1.2 a second, 3.5 at the peak. One hour
of 8 Mbit/s video is 8 × 3,600 ÷ 8 = 3.6 GB, so one average upload is 600 MB.
The day brings 100,000 × 10 ÷ 60 ≈ 16,700 hours, or **60 TB of originals**.

**The versions.** A _ladder_ is the set of qualities made from one video. Each
step is a _rung_, a resolution with a bitrate. You name a rung by its height in
pixels, so 360p is 640 × 360. This design takes six of the H.264 starting rates
that Apple publishes[^apple], from a weak phone connection to a television:

- 234p at 145 kbit/s,
- 360p at 365,
- 432p at 730,
- 540p at 2,000,
- 720p at 3,000,
- 1080p at 6,000.

The six add up to 12.24 Mbit/s. Audio is stored once, at 0.128 Mbit/s, inside
Apple's stereo range[^apple]. So **one hour in the full ladder takes (12.24 +
0.128) × 3,600 ÷ 8 ≈ 5.6 GB**. The three rungs Solution 3 makes first (234p,
360p, 720p) take 1.6 GB[^script].

**Computing.** In a Google measurement, a server with about 100 logical cores
encoded 714 million pixels of H.264 output a second[^vcu], about 7 million per
core. At 30 frames a second, one second of video in all six rungs is 125 million
output pixels. That costs **17.5 core-seconds**, the work of one core for 17.5
seconds. Applying that benchmark to this ladder gives an order of magnitude, not
a sizing[^script]. A worker with 16 cores needs 11 minutes for a 10-minute video
and 66 minutes for an hour-long one.

_Decides:_ one machine per video cannot meet the 10-minute target. You have to
split the work.

**Delivery.** _Egress_ is data sent out to viewers. Assume an average viewer
receives 3 Mbit/s, about the 720p rung.

5 million hours ÷ 24 ≈ 208,000 people watch at an average moment and 625,000 at
the peak, which is **1.9 Tbit/s of peak egress**. One hour at 3 Mbit/s is 1.35
GB, so that is 6.75 PB a day, about 200 PB a month.

**What it costs.** At Amazon's public list prices, sending 200 PB a month from
US CDN locations is about $4.1 million[^cf-price][^script]. Storing a month of
new originals and full ladders (4.6 PB) is about $96,000 a
month[^s3-price][^script], which is roughly forty times less. Storage does pile
up, though. It passes $1 million a month after a year unless you move or drop
old data.

_Decides:_ first make viewers download fewer bytes. Then keep the library from
growing faster than it must.

## Three solutions

All three share the way a file gets in and the way its progress is tracked.

**Resumable upload.** A _resumable_ upload can continue after a break instead of
starting over. The files live in _object storage_: a service that keeps whole
files, called objects, under names, such as
[Amazon S3](../core-technologies/amazon-s3.md).

1. The app asks our API (the server program that handles its requests) to start.
   The API records a video row and asks the store to open a _multipart upload_,
   one object sent as numbered pieces[^s3-mpu].
2. The API returns a
   [presigned URL](../core-technologies/amazon-s3.md#presigned-urls) for each
   part: a web address that permits that one write for a limited time. The app
   sends parts straight to the store, so video bytes never pass through our
   servers.
3. The app sends a failed part again, and the other parts are not
   affected[^s3-mpu]. After a restart, the API asks the store which parts
   arrived, and the app sends the rest.
4. The app reports completion. The API tells the store to assemble the parts and
   marks the video `uploaded`. From here the store's
   [durability](../core-technologies/amazon-s3.md#durability) protects the file.

We use 16 MiB parts (about 17 MB). The store requires at least 5 MiB for every
part but the last[^s3-limits]. One repeat takes about 13 seconds on a 10 Mbit/s
uplink. An average upload of 600 MB takes 8 minutes on that uplink. Sent in one
piece, it would start again from zero after a break in the last minute. A rule
deletes unfinished uploads, whose parts are otherwise billed[^s3-mpu].

**The publish state machine.** A _state machine_ is a fixed list of states and
the allowed moves between them. A video row holds exactly one state:
`uploading`, then `uploaded`, then `processing`, then `ready` or `failed`. A
`ready` video can become `removed`. The API shows viewers only `ready` videos.
Each move is a conditional update, which changes the row only if it is still in
the expected state: "set `ready` only where the state is `processing`". Say two
workers were given the same video. The first marks it `ready`, and the uploader
removes it. Then the second worker finishes and tries to mark it `ready` too.
The row says `removed`, so the update changes nothing. A late or repeated
message cannot bring a removed video back.

### Solution 1 — One file, served as uploaded

Keep the upload and serve it as one file. This is a _progressive download_: the
player fetches the file from the start and plays while the rest arrives. It can
ask for any byte range of the file[^http], which is how a viewer jumps ahead.

It works only if the player finds the file's _index_ first, the table that says
where each frame is. MP4 writers usually put it at the end. One pass without
re-encoding moves it to the front[^ffmpeg]. The service also accepts only H.264
video with AAC audio (a common audio codec) in MP4. Our own app can guarantee
that by recording that way.

```mermaid
flowchart TD
    accTitle: One file served through a CDN
    accDescr: The uploader sends the file to object storage. A small job moves its index to the front. Viewers fetch byte ranges through a CDN, which gets missing ones from storage.
    U[Uploader] -->|parts| S[(Object storage)]
    S --> J[Move index to front]
    J --> S
    V[Viewer] -->|byte ranges| C[CDN]
    C -->|misses| S
```

_Figure: Nothing is re-encoded, so the video is ready almost at once._

A _content delivery network_, or [CDN](../networking-and-security/cdn.md), is a
fleet of cache servers in many places. A nearby one serves each viewer, and it
asks our storage (the _origin_) only for what it does not already hold.

**Uploading:** the shared upload, then the index job, then `ready`.

**Watching:**

1. The app asks the API for the video.
2. The API checks that the video is `ready` and returns the file's CDN address.
3. The player requests the first byte range and reads the index.
4. It starts playing once enough bytes arrive, and it keeps requesting. To jump,
   it looks up the position in the index.
5. After some seconds of play, it reports a view.

- **Good at:** simplicity. No encoding machines, 60 TB a day of storage, and a
  video is ready seconds after its upload.
- **Costs:** every viewer gets 8 Mbit/s. That is 5 Tbit/s at the peak and 540 PB
  a month, about $10.8 million at list price against $4.1 million[^script].
- **Breaks when:** the connection is slower than the file. At 1 Mbit/s, each
  second of video takes 8 seconds to arrive. It also fails for any device that
  cannot decode what was uploaded.

### Solution 2 — A full ladder, streamed adaptively

Re-encode every upload into all six rungs. _Transcoding_ means exactly that:
decode a video and encode it again, with other settings.

Then cut each rung into **segments**, pieces of a few seconds that the player
can fetch one at a time. Apple's guidance is 6 seconds, with every segment
starting on a _key frame_[^apple]. A key frame is a complete picture, while most
frames only record changes from others. A player can therefore start decoding
there, or switch rung there. So cut all rungs at the same instants. The same
content must also carry the same timestamps in every rung[^rfc8216]. This design
makes the first few segments shorter, so that
[playback starts sooner](#starting-within-two-seconds).

A **manifest** is a small text file that lists what exists. In _HLS_ (HTTP Live
Streaming), one playlist names the rungs and their bitrates, and each rung's
playlist names its segments[^rfc8216]. _DASH_ (Dynamic Adaptive Streaming over
HTTP) does the same with a file called an MPD. Both can point at the same
segments when those use the fragmented MP4 format[^apple][^dashif], so we
package once and write two manifests.

**Adaptive bitrate** streaming means the quality can change from one segment to
the next. The **player decides**, not the server. Only the player knows how fast
its last segments arrived, how many seconds it buffered, and how large its
screen is. The DASH reference player estimates its throughput and switches on
that[^dashif]. The HLS specification leaves the method to the client[^rfc8216].
This also keeps the server simple: every segment is an unchanging file that any
cache can serve.

**Processing:**

1. When the video becomes `uploaded`, the API puts one job on a
   [message queue](../core-concepts/message-queues.md), a buffer that holds work
   until a worker takes it. A burst of uploads then waits in line instead of
   overloading the workers.
2. A _worker_ (a machine that only does this work) takes the job. It checks that
   the file really is a video, and it encodes six rungs and the audio.
3. It writes the segments to storage, then the rung playlists, and the top
   playlist **last**. Nobody can find a half-made video.
4. It marks the video `ready` and confirms the job. If it dies first, the queue
   gives the job to another worker after a timeout
   ([at-least-once delivery](../core-concepts/message-queues.md#delivery-guarantees)).
   The rerun writes the same names again, so repeating is harmless.

Some jobs crash every worker that takes them. After a few attempts, the queue
moves such a job to a
[dead-letter queue](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues),
where failing messages wait, and the service marks the video `failed`.

**Watching:**

```mermaid
sequenceDiagram
    accTitle: Adaptive playback through a CDN
    accDescr: The player asks the API for the manifest address and fetches the manifest and segments from the CDN. It measures how fast they arrive and picks a lower or higher rung for the next one.
    participant P as Player
    participant A as API
    participant C as CDN
    participant S as Storage
    P->>A: play video 42
    A-->>P: manifest address
    P->>C: manifest
    P->>C: segment 1, 234p
    C->>S: only if not cached
    S-->>C: segment
    C-->>P: segment
    P->>P: it arrived fast
    P->>C: segment 2, 720p
```

_Figure: The server never chooses a quality. The player starts low and climbs or
falls with the network._

The player asks for 234p first, because it does not know the network yet. After
that, each choice is a sum. Suppose the viewer's train leaves the city and the
connection drops to 1 Mbit/s. A 6-second segment at 720p, with audio, holds 6 ×
3.128 ≈ 18.8 Mbit and would take almost 19 seconds to arrive. At 432p it holds 6
× 0.858 ≈ 5.1 Mbit and arrives in about 5 seconds, so playback keeps up. The
viewer sees a softer picture and no pause, if the buffer lasts until the player
has reacted.

- **Good at:** viewing. It serves slow and fast connections from one set of
  files. At 3 Mbit/s on average, it sends less than half of Solution 1's bytes.
- **Costs:** 17.5 core-seconds per second of video, about 12,200 cores busy on
  average and 36,500 at the peak. With originals, 153 TB of new data a
  day[^script].
- **Breaks when:** videos are long or uploads burst. One worker per video takes
  66 minutes for an hour of video, far past the target. And every rarely watched
  video costs as much to prepare and keep as a hit.

### Solution 3 — Parallel chunks, and extra rungs only where watched

**Split each video.** Cut the source at key frames into _chunks_ of about one
minute. You can encode each chunk independently[^vcu][^sve], so give each one to
any free worker. An hour becomes 60 pieces, and each is about 20 seconds of work
for a 16-core worker that makes the first three rungs[^script]. With 60 free
workers, the encoding takes about 20 seconds. With 10, it takes six rounds, or
two minutes. A minute is a whole number of 6-second segments. Do not make the
chunks tiny, because that limits what the compressor can reuse across frames.
Facebook used 10 seconds where speed mattered and 2 minutes where quality
did[^sve].

The work is now a _job graph_, which is a set of tasks plus the order between
them. It is also called a DAG (directed acyclic graph, meaning no task waits on
itself). Both Facebook and YouTube process uploads this way[^sve][^vcu].

```mermaid
flowchart TD
    accTitle: Job graph for one video
    accDescr: The upload is checked and split. Chunks are encoded in parallel and the audio separately. When all are done the manifest is written and the video becomes ready.
    A[Check and split] --> B[Encode chunk 1]
    A --> C[Encode chunk 2 ...]
    A --> D[Encode audio]
    B --> E[All done?]
    C --> E
    D --> E
    E --> F[Write manifest, mark ready]
```

_Figure: With a free worker for every chunk, the video takes as long as its
slowest chunk, not the sum of them._

A _scheduler_ keeps the graph in a database: which tasks are done, and which are
now free to start. It puts free tasks on the queue. A worker renews its claim
while it works, so the scheduler hands out a dead worker's chunk again. See
[claiming a job](../distributed-coordination/job-scheduling.md#claiming-a-job).
The "all done?" step counts finished chunks by name, not by number of messages,
because a message can arrive twice. If chunk 7 reports twice and chunk 8 is
still running, a plain counter reaches 60 too early. The video would then go out
with a minute missing. If a task is far slower than its siblings, you can start
it a second time elsewhere, as batch systems do with
[stragglers](../data-and-storage/batch-processing.md#stragglers-and-speculative-execution).

**Encode in two tiers.** The graph above makes only 234p, 360p, and 720p, and
then the video is `ready`. If the watch time of a video passes a threshold,
workers make the other three rungs later, at low priority. Then they rewrite the
top playlist to list them. YouTube's engineers describe the same split: spend
more on the popular few. On the long tail (the many rarely watched videos),
spend as little as keeps them playable[^vcu].

**Uploading and watching:** after the shared upload, the work goes like this:

1. The API queues "split video 42".
2. A worker splits the source.
3. The scheduler queues one task per chunk.
4. A last task writes the manifests and marks the video `ready`.

Playback is the same as in Solution 2, step for step. When the added-up views of
a video cross the threshold, it gets a second, low-priority graph for the
missing rungs.

Another option is to encode a segment only when someone first asks for it (_just
in time_). That stores even less, but the first viewer waits for the encoder, so
this design promotes popular videos in the background.

**What tiering saves.** Assume 10% of uploaded hours earn the extra rungs (a
guess to replace with a measurement). Then you spend about 6.5 core-seconds per
second of video instead of 17.5. You also store 94 TB of new data a day instead
of 153[^script].

- **Good at:** publish time, which hardly grows with video length while enough
  workers are free, and not paying full price for videos nobody watches.
- **Costs:** a scheduler with its own state, many more tasks to watch, and
  manifests that change after publishing.
- **Breaks when:** nearly every video is popular, so the second tier only adds
  delay. It also breaks when the threshold is wrong, because a sudden hit then
  plays at 720p or below until workers build its rungs.

## Comparison

| Requirement                  | 1. One file                 | 2. Full ladder            | 3. Chunks and tiers       |
| ---------------------------- | --------------------------- | ------------------------- | ------------------------- |
| Playable within 10 minutes   | Yes, almost at once         | No: 66 minutes for 1 hour | Yes, given enough workers |
| Plays on 0.5 Mbit/s          | No: needs 8 Mbit/s          | Yes                       | Yes                       |
| Starts within 2 s there      | No                          | With short first segments | With short first segments |
| Any device                   | Only the accepted format    | Yes, output is one format | Yes, output is one format |
| New data a day               | 60 TB                       | 153 TB                    | 94 TB                     |
| Encoding cores, average      | Almost none                 | 12,200                    | 4,500                     |
| Peak egress                  | 5 Tbit/s                    | 1.9 Tbit/s                | 1.9 Tbit/s                |
| Best picture for a new video | The original                | 1080p                     | 720p                      |
| Parts to run                 | Storage, CDN, one small job | Plus queue and workers    | Plus scheduler            |

## Recommendation

**Pick Solution 3.** The 10-minute target with hour-long videos rules out one
worker per video, and the uneven popularity makes a full ladder for everything
poor value. The 0.5 Mbit/s requirement already ruled out Solution 1.

Workers write outputs under names that include the video's ID. A name never
changes its content, except for the top playlist. So the CDN can keep segments
for a very long time and the top playlist for only one minute, and new rungs
appear soon. Keep the originals for re-encoding later, in a cheaper
[storage class](../core-technologies/amazon-s3.md#storage-classes-and-lifecycle).

**The origin and the hit rate.** The _hit rate_ is the share of traffic the CDN
answers from its own copies. At the peak, 90% leaves 190 Gbit/s for storage (the
origin) to send, 95% leaves 94, and 99% leaves 19[^script]. Rarely watched
videos are what miss. An
[origin shield](../networking-and-security/cdn.md#tiered-caching-and-origin-shield),
a cache layer in front of storage, lets one fetch serve many edge servers.

**View counts.** The player sends one event after 30 seconds of play. Events go
on a queue, and a consumer writes a total per video every minute or so. That
way, not every play updates a popular video's row. A lost or doubled event moves
the count a little, which the requirements allow.

### Starting within two seconds

The slowest viewer has 0.5 Mbit/s. The lowest rung with audio needs 145 + 128 =
273 kbit/s, so that connection can keep playback going. Starting is harder. A
6-second segment of that rung holds about 1.64 Mbit, which takes **3.3 seconds**
to arrive[^script].

So **cut the first 12 seconds of every rung, and of the audio, into six 2-second
segments**, and the rest into 6-second ones. The player starts as soon as the
first segment is there. HLS allows this, because it only limits how long a
segment may be[^rfc8216]. Apple's 6 seconds is a recommendation, and it also
recommends a key frame every two seconds[^apple]. The shorter cuts therefore
need no extra key frames.

**Where the two seconds go,** on that connection[^script]:

| Step                                            | Time   |
| ----------------------------------------------- | ------ |
| First 2-second segment, video and audio         | 1.09 s |
| Playlists and headers, about 6 kB compressed    | 0.10 s |
| Left for four round trips and the servers' work | 0.81 s |

A _round trip_ is the time for a message to reach the server and the answer to
come back. The four are the call to our API, the top playlist, the rung and
audio playlists together, and the first segments. That allows 0.2 seconds for
each. Three rules protect the budget:

- **Open the connections early.** The app connects to the API and the CDN while
  the viewer is still browsing. Each new connection costs
  [about two more round trips](../core-concepts/networking-essentials.md#counting-round-trips).
  Two of them leave only 0.1 seconds for each round trip.
- **Start on the lowest rung,** unless the player remembers that this connection
  was fast a moment ago. The next rung up, 360p, needs almost the whole two
  seconds for the first segment alone.
- **Hold the first segments to their average bitrate** when you encode them. A
  busy opening scene could otherwise make the first one larger.

**Why six short segments, and not one?** The first 6-second segment takes 3.3
seconds to arrive, and the player needs at least that much video in hand
meanwhile. After six short ones it has about 5.5 seconds saved up, even at 0.2
seconds a request[^script].

This is a budget, not a measurement. A first request that misses in the CDN also
waits for the origin. Measure the start time on real phones and networks, and
watch the slowest viewers rather than the average.

**Choose differently when:**

- **A small catalog that everyone watches,** such as a studio's films: build the
  whole ladder for each title, as in Solution 2.
- **A few videos, such as company training, on known devices and a fast
  network:** Solution 1.
- **Uploaders must share within seconds:** start encoding chunks while the
  upload is still running. Facebook did this. Against its earlier one-machine
  system, it reports 2 to 9 times less delay after upload, with parallel
  encoding included[^sve].

## Failure modes

- **A worker dies mid-chunk.** Its claim lapses and the chunk is encoded again.
  The rerun writes the same names, so segments that were already stored do no
  harm.
- **A source file is broken or hostile.** Facebook reports repairing 3% of
  uploads[^sve]. A hostile one is more serious, because our decoder reads it on
  machines that also handle other people's videos. Check before splitting,
  isolate the decoder, and limit its time and memory.
- **Uploads spike.** Run first-tier tasks first and pause the second tier.
- **A new video goes viral.** Its first requests miss at many CDN locations. The
  shield keeps the origin from seeing each one.

## In an interview

**Open with:** How long are videos, and how soon must they be published? Is
viewing concentrated? Which devices and networks? Is live in scope?

**Then go in this order:** upload, ladder and segments, adaptive playback,
delivery cost, then fast and cheap encoding.

**Say it in one breath:** "Upload in parts to object storage. Transcode in
parallel chunks into a segmented ladder. Serve it through a CDN and let the
player pick the rung. Build the expensive rungs only for videos that people
watch."

**Expect these follow-ups:**

- _Why segments, when byte ranges already allow seeking?_ Ranges stay inside one
  quality. Aligned segments let the player change quality.
- _How does playback start in two seconds on a slow connection?_ Two-second
  segments at the beginning, the lowest rung first, and connections that are
  already open.
- _How would you cut the bill further?_ A codec that needs fewer bits for the
  same picture, used for the popular videos, where the bytes saved repay the
  extra computing[^vcu]. Keep H.264 for devices that lack the newer one.

## Self-check

<details>
<summary>A viewer's picture turns blurry, but playback never stops. What happened?</summary>

The player saw segments arriving more slowly and asked for a lower rung for the
next ones. It is the intended trade: less detail instead of a pause.

</details>

<details>
<summary>The CDN hit rate falls from 95% to 90%. How much more does the origin send?</summary>

Twice as much: its share goes from 5% to 10%, about 94 to 190 Gbit/s at the
peak. A small change in hit rate is a large change in misses.

</details>

<details>
<summary>Why cut every rung into segments at the same instants?</summary>

The player switches quality between segments. A segment starts on a key frame, a
complete picture, so the player can start decoding the new rung there.

</details>

<details>
<summary>Why are the first segments two seconds long and the later ones six?</summary>

At 0.5 Mbit/s, a 6-second segment of the lowest rung takes 3.3 seconds to
arrive, which misses the 2-second start. A 2-second one takes about 1.1. Once
the player has some seconds in hand, the longer segments are fine.

</details>

<details>
<summary>Why split a video into chunks instead of giving one worker the whole file?</summary>

One 16-core worker needs 66 minutes for an hour of video, far past the 10-minute
target. Chunks run in parallel, so the video takes about as long as its slowest
chunk.

</details>

## Related

- [CDNs and Edge Servers](../networking-and-security/cdn.md) — the delivery
  side.
- [Amazon S3](../core-technologies/amazon-s3.md) — multipart upload and storage
  classes.
- [Job Scheduling](../distributed-coordination/job-scheduling.md) — claiming and
  retrying encoding tasks.
- [Design a File Storage and Sync Service](./file-sync.md) — large uploads where
  the file itself is the product.
- [Design a File Uploader](../../frontend-engineering/interview-problems/file-uploader.md)
  — the browser side of an upload in parts.

## Sources

[^sve]:
    Huang, Ang, Knowles, et al. "SVE: Distributed Video Processing at Facebook
    Scale." SOSP, 2017.
    <https://www.cs.princeton.edu/~wlloyd/papers/sve-sosp17.pdf>

[^vcu]:
    Ranganathan et al. "Warehouse-Scale Video Acceleration: Co-design and
    Deployment in the Wild." ASPLOS, 2021.
    <https://gwern.net/doc/cs/hardware/2021-ranganathan.pdf>

[^apple]:
    Apple. "HTTP Live Streaming (HLS) authoring specification for Apple
    devices."
    <https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html>

[^rfc8216]:
    Pantos, May. "HTTP Live Streaming." RFC 8216, IETF, 2017.
    <https://www.rfc-editor.org/rfc/rfc8216.txt>

[^dashif]:
    DASH Industry Forum. "Guidelines for Implementation: DASH-IF
    Interoperability Points, Part 1: Overview, Architecture and Interfaces."
    Version 5.0.0, 2022.
    <https://dashif.org/docs/IOP-Guidelines/DASH-IF-IOP-Part1-v5.0.0.pdf>

[^http]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, section 14,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110.html>

[^ffmpeg]:
    FFmpeg project. "FFmpeg Formats Documentation," the mov and mp4 muxers.
    <https://ffmpeg.org/ffmpeg-formats.html>

[^s3-mpu]:
    Amazon Web Services. "Uploading and copying objects using multipart upload
    in Amazon S3." Amazon S3 User Guide.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html>

[^s3-limits]:
    Amazon Web Services. "Amazon S3 multipart upload limits." Amazon S3 User
    Guide. <https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html>

[^cf-price]:
    Amazon Web Services. "AWS Price List: Amazon CloudFront," data transfer out,
    United States, published 2026-12-18.
    <https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.json>

[^s3-price]:
    Amazon Web Services. "AWS Price List: Amazon S3," S3 Standard, US East,
    published 2026-12-14.
    <https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-1/index.json>

[^script]: Arithmetic in `scripts/experiments/video-streaming.ts`.
