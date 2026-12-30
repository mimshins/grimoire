---
title: Design a Web Crawler
summary:
  Fetch a billion pages a month for a search index. The hard part is going fast
  overall while going slowly on every single site, without looping or repeating.
type: problem
status: reviewed
tags: [partitioning, queues, streams, http, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../core-concepts/message-queues.md
  - ../core-concepts/consistent-hashing.md
  - ../reliability/rate-limiting.md
---

# Design a Web Crawler

## TL;DR

- Speed comes from visiting **thousands of sites at once**, never from hurrying
  one site. Keep one queue per host, and give each host to one machine.
- A search index needs changed pages re-read soon, so **crawl continuously**.
  Links go into a log, and a stream job remembers every URL and when it is due.
- Spend visits by **importance and change**, but not in proportion to change.
- If a monthly snapshot is enough, drop the schedule and crawl in rounds.

## The problem

"Design a crawler that collects web pages for a search engine." A _crawler_
starts from a hand-picked list of addresses, called _seeds_. It downloads a
page, reads its links, and downloads those too. The pages feed a _search index_,
the structure a search engine looks words up in.

Three things make it hard:

- **Fast overall, slow on each site.** Hundreds of pages a second in total must
  be only a trickle for any one website, or the crawler overloads it.
- **The web never ends.** A calendar links to "next month" forever.
- **One page hides behind many addresses**, and pages change after you read
  them. Fetching the same page again under a new address is waste. But if you
  never re-read a page, the index goes out of date.

## Requirements

**It must:**

- fetch pages starting from seeds and follow their links,
- obey each site's crawling rules,
- store the page content for the indexer,
- re-read pages so that the index does not go stale.

**How well.** These are givens of the exercise:

- 1 billion page fetches a month, counting both new pages and re-reads.
- A page on our list of important, often-changing pages (10 million of them,
  such as news front pages) is re-read within a day.
- No site gets more than one request from us at a time, with a pause between
  requests.
- A crashed machine costs some repeated work, never a restart from the seeds.

**Out of scope:** indexing, ranking, images, video, and logins.

**Assumptions,** each worth saying aloud:

- _HTML pages only:_ the index is over text.
- _A fetch takes 2 seconds on average._ Most servers answer far faster, but slow
  and dead ones pull the average up. This number decides how many fetches are
  open at once, so measure it early.
- _Only identical content counts as a duplicate._ Spotting _nearly_ equal pages
  is a separate problem.
- _We get the list of important pages_ from elsewhere, for example from a
  ranking system.

## Estimates

Each number below settles one decision.

**How many pages a second?** A month of 30 days has 30 × 86,400 = 2,592,000
seconds. 1,000,000,000 ÷ 2,592,000 ≈ **386 pages a second**. We build for 800,
about double, so that an outage can be caught up.

**How much traffic and disk?** _Common Crawl_ is a non-profit that publishes its
crawls. Its December 2026 crawl held 2.36 billion pages. They are 434.23 TiB
uncompressed, and the compressed page files take 97.05 TiB[^cc]. Per page that
is about 200 KB and 45 KB. (A TiB is 1,024⁴ bytes, and a KB here is 1,000.)

- Download at 386 a second × 200 KB ≈ 77 MB a second, about 620 megabits a
  second, or 1.3 gigabits at 800. Servers that compress send less, but we size
  for the ones that do not.
- Storage: 1 billion × 45 KB = **45 TB a month**.

_Decides:_ bandwidth is modest. In a 2007 experiment with a crawler called
IRLbot, a single server crawled 6.3 billion pages in 41 days, about 1,790 a
second[^irlbot]. So we want several machines to survive failures and to grow,
not because one cannot download fast enough. Pages belong in
[object storage](../core-technologies/amazon-s3.md), a service that keeps large
files cheaply across many disks. We pack many pages into each file, because a
billion tiny files would mean a billion write requests.

**How many links to check?** The same experiment parsed 394 billion links and
found 41 billion distinct addresses while crawling 6.3 billion pages[^irlbot].
That is about 62 links a page and 6.5 new addresses per page crawled. For us: 62
billion links a month, about **24,000 "have we seen this?" checks a second**.

**How big is the set of seen URLs?** 1 billion pages × 6.5 ≈ 6.5 billion in the
first month. We size for 10 billion, and the budget per domain described below
has to keep the set there.

| How it is stored                     | Memory for 10 billion URLs     | What can go wrong                                    |
| ------------------------------------ | ------------------------------ | ---------------------------------------------------- |
| The URL text, about 100 bytes each   | 1 TB                           | Nothing, but it is large                             |
| An 8-byte fingerprint of each URL    | 80 GB                          | About 3 pairs of URLs in the whole set share a value |
| A Bloom filter, 1% false positives   | 9.59 bits × 10 billion ≈ 12 GB | Up to 1 new URL in 100 is wrongly called seen        |
| A Bloom filter, 0.1% false positives | 14.4 bits × 10 billion ≈ 18 GB | Up to 1 in 1,000                                     |

A _fingerprint_ is a short number that a
[hash function](../networking-and-security/hashing-encoding-encryption.md#cryptographic-hash-functions)
computes from a longer string. With 8 bytes, about _n_² ÷ 2⁶⁵ accidental pairs
appear among _n_ values. A
[Bloom filter](../data-and-storage/probabilistic-data-structures.md#bloom-filters)
is an array of bits that answers "definitely new" or "probably seen". The more
[bits per item](../data-and-storage/probabilistic-data-structures.md#the-false-positive-rate)
it has, the less often it is wrong.

_Decides:_ store fingerprints. 80 GB over a few machines is cheap. With a Bloom
filter, a page that it wrongly calls seen is **never** fetched, and nothing
tells you[^mercator]. At 1 in 100, that is up to 65 million of the month's 6.5
billion new addresses. The fingerprints lose about three in the whole set.

**How many fetches at once?** Little's law says that items in progress = arrival
rate × time each takes. So 386 × 2 s ≈ 770 fetches are open at any moment, and
1,600 at 800 a second. A waiting fetch uses almost no processor, so this is a
few hundred connections per machine, not a few hundred machines.

## Three solutions

First, the rules all three obey.

**Obey robots.txt.** A site lists the paths crawlers may not fetch in a file at
`/robots.txt`. The standard says to read it before you fetch from that site, and
to apply the rule that matches the longest part of the path. "No such file"
(status 400–499) allows everything. After a server or network error (such as
500–599), assume that **everything is forbidden**, because rules may exist that
you cannot read. Cache the file, normally for at most 24 hours, and parse at
least 500 KiB of it. The file is a request, not access control[^robots].

**Be polite.** A _host_ is the name in a URL, such as `example.com`. Allow one
request at a time per host, then pause for ten times as long as that fetch took,
and at least one second. The obvious alternative, a fixed pause, is too hard on
a slow server and too timid with a fast one. The factor of ten is what Mercator,
a well-documented research crawler, used in production[^src]. Lengthen the pause
on a 429 ("too many requests") or a server error. Google's crawler also slows
down then[^google]. This is [rate limiting](../reliability/rate-limiting.md)
applied to ourselves. Many host names can share one machine. So keep the same
kind of limit per IP address, the machine's numeric address, as the BUbiNG
crawler does[^bubing].

With a 2-second fetch, the crawler asks a host once every 2 + 20 = 22 seconds.
So 386 fetches a second need at least 386 × 22 ≈ **8,500 hosts** with work
waiting (17,600 at 800). And one host gives at most 2,592,000 ÷ 22 ≈ 118,000
pages a month. A site with 10 million pages would therefore take 85 months,
however many machines we add. We fetch its most important pages and accept that.

**Cache DNS.** The _Domain Name System_ (DNS) turns a host name into an IP
address, and waiting for it is slow. In Mercator, lookups took 87% of each
worker's time. They still took 25% after the authors replaced a library that did
one lookup at a time[^mercator]. So cache answers for as long as DNS says they
are valid, and run many lookups in parallel.

**Refuse internal addresses.** A stranger's link can point at
`http://169.254.169.254/`, where cloud providers serve a machine's own
credentials, or at a name that resolves into your private network. Tricking a
server into such a request is
[_server-side request forgery_](../security/injection-attacks.md#the-same-mistake-elsewhere)
(SSRF)[^owasp]. To block it:

1. Accept only `http` and `https`.
2. Resolve the name and require **every** address to be public.
3. Connect to the address you checked, because if you resolve again, the address
   can change in between.
4. Do not follow redirects automatically. Check each target[^owasp].

Block internal ranges at the network too, in case the check has a bug.

**Normalize URLs.** `HTTP://Example.com:80/a/./b` and `http://example.com/a/b`
are the same page. Before comparing, rewrite each URL to one spelling with these
steps[^uri].

- lowercase the scheme and host,
- drop the default port,
- turn an empty path into `/`,
- remove `.` and `..`,
- decode needlessly encoded characters such as `%61` for `a`,
- drop the `#` part, which is never sent to the server.

Stop there, because sorting or deleting query parameters can merge pages that
really differ.

**Fingerprint content.** Mirrors, or a session number in the address, give one
page many URLs. If you already know the fingerprint of a downloaded page, do not
index the page or follow its links. In one Mercator crawl, 8.5% of the documents
fetched were duplicates[^mercator].

**Spider traps** are address spaces that never end, such as a calendar or pages
generated to catch crawlers. Mercator's authors knew of no automatic way to
avoid them[^mercator], so limit the damage. Refuse very long URLs (say 2,000
characters), and give each domain a **budget** of pages that grows with how many
_other_ domains link to it. The budget works because a trap can invent endless
pages but not endless outside links. IRLbot used this idea against spam
sites[^irlbot].

**JavaScript pages are a cost decision.** Some pages build their text in the
browser. To see it, you need a _headless browser_, one with no screen, as Google
uses[^js]. At an assumed 5 seconds a render, all 386 pages a second need about
1,900 busy tabs. The 10% whose HTML has little text or few links need 190, so we
render only those. The requests of the headless browser obey the same politeness
and address rules.

### Solution 1 — One queue and a shared seen-set

Put every URL to fetch in one [queue](../core-concepts/message-queues.md), a
buffer that hands each message to one of many _workers_, identical programs that
fetch pages. Keep the seen fingerprints in one shared fast store such as
[Redis](../core-technologies/redis.md), and use it for the pause per host too.

**Fetching one page:**

1. A worker takes a URL from the queue.
2. It asks the store to create a key for the host, but only if none exists. The
   key expires by itself after a while. If the key already exists, another
   request was recent, so the worker puts the URL back for later delivery.
3. It reads the cached robots.txt rules, fetching them if needed.
4. It resolves and checks the address, downloads the page, and saves it to
   object storage. It then sets the host key to expire after the pause.
5. It normalizes each link and **adds its fingerprint if absent**, one step in
   the store, so two workers cannot both think a URL is new. New URLs go into
   the queue. If the worker dies between the two, that URL is lost, because the
   rerun finds its fingerprint.
6. It confirms the message. If the worker dies before that, the queue hands the
   URL to someone else
   ([redelivery](../core-concepts/message-queues.md#acknowledgements-and-redelivery)).

```mermaid
flowchart TD
    accTitle: One queue, many workers, a shared store
    accDescr: Workers take URLs from one queue and consult a shared store for seen fingerprints and host pauses. They fetch from the web, save pages to object storage, and put new links back into the queue.
    Q[URL queue] --> W[Workers]
    W <-->|seen and host pause| R[(Shared store)]
    W <-->|fetch| I[The web]
    W --> P[(Page storage)]
    W -->|new links| Q
```

_Figure: Every worker can take any URL, so all the coordination has to happen in
the shared store._

- **Good at:** simplicity, for a few thousand known sites. Workers hold nothing,
  so adding or removing one changes only the speed. A crash repeats a handful of
  pages and may lose a few links.
- **Costs:** 24,000 seen-checks a second cross the network to one store, and
  every URL costs extra round trips for the host pause.
- **Breaks when:** the queue fills with runs of one host. Most links on a page
  point to the same site, so a first-in, first-out queue holds long stretches of
  one host[^src]. Say one page adds 50 links to its own site. The first worker
  fetches one of them. The next 49 find the host key and put their URLs back.
  The crawler may fetch only one of those URLs each 22 seconds, so the 50 need
  about 18 minutes. All that time, workers keep taking them and putting them
  back.

### Solution 2 — A queue per host, split over machines

Here you stop asking permission at fetch time. Instead, you arrange the URLs so
that whatever comes out next is already allowed. The structure that holds the
URLs found but not yet fetched is called the _frontier_, and the design below is
Mercator's[^src].

- **Front queues** decide _what matters_. There are a few, one per priority
  level, and important pages go in the higher ones.
- **Back queues** decide _when_. Each holds URLs of one host only.
- A **heap**, a structure that always yields the smallest item first, holds each
  back queue's "next time this host may be asked".

```mermaid
flowchart TD
    accTitle: The Mercator frontier
    accDescr: New URLs are placed in front queues by priority, then moved into back queues that each hold one host. A heap ordered by next allowed time tells each fetcher which back queue to take from.
    N[New URL] --> F[Front queues by priority]
    F --> B[One back queue per host]
    B --> H[Heap by next allowed time]
    H --> W[Fetchers]
    W -->|next time for host| H
```

_Figure: A fetcher can only receive a URL whose host is ready, and only one
fetcher holds a host at a time._

The same 50 links now all end up in one back queue, and the heap holds one entry
for their host. A fetcher takes that entry at 10:00:00 and finishes the page two
seconds later. The pause is 20 seconds, so the entry goes back marked 10:00:22.
Until then, the top of the heap belongs to other hosts. No fetcher picks up the
other 49 URLs only to put them back.

**Fetching one page:**

1. A fetcher takes the top of the heap, waiting if its time is still in the
   future.
2. It takes the first URL of that host's back queue, then checks robots.txt and
   the address and downloads the page.
3. When done, it computes the host's next allowed time and puts the queue back
   on the heap. If the queue is empty, it refills it from the front queues,
   picking higher priorities more often. If the picked URL's host already has a
   back queue, the fetcher moves the URL there and picks again.
4. It stores the page, checks the content fingerprint, and extracts links.
5. It normalizes each link and sends it to the machine that owns its host.

**Splitting over machines.** A hash of the host name decides which machine owns
a host. That machine holds the host's queues, seen fingerprints, robots rules
and DNS answers, so a pause needs no network call. About 80% of links are
relative and stay on the machine[^src]. Of the crawler's 24,000 checks a second,
at most about 4,800 go to another machine, in batches. Splitting by URL would be
more even, but then every machine would hit every host.

The crawler assigns hosts with
[consistent hashing](../core-concepts/consistent-hashing.md), as BUbiNG
does[^bubing], which moves only a small share of keys when a machine joins or
leaves. We cut the space into 256 fixed
[shards](../core-concepts/sharding.md#rebalancing-and-resharding), 32 on each of
8 machines. Each machine then handles about 100 pages a second at peak, and
losing one pauses an eighth of the sites.

Mercator ran three back queues per fetcher thread[^src]. Our longer pause needs
about 11 ready hosts per open fetch, which gives the 17,600 above.

**Crashes.** Queues live on disk, with only their heads in memory. Each machine
logs what it adds and finishes, and now and then it saves a snapshot of its
state. After a restart, it loads the snapshot and replays the log. Mercator
saved a checkpoint about once a day[^mercator]. At our rate a day is 33 million
fetches to redo, and that is why we keep the log. A crash also loses the pauses,
so wait a full pause before touching any host. Copies in object storage let
another machine take over a shard.

- **Good at:** speed with manners. Politeness costs no coordination, and the
  seen-check is local.
- **Costs:** a stateful system to build, with disk queues, recovery and moving
  shards. IP limits hold only within one machine.
- **Breaks when:** pages must stay fresh at different rates. This frontier
  forgets a URL once it is fetched. Feeding all known URLs back in rounds takes
  a month a round, which is far from a day. Mercator could also put each fetched
  URL straight back, with a priority from its change history[^src]. But a
  priority is only an order, so nothing promises a re-read within a day.

### Solution 3 — Continuous crawl with a schedule per URL

This crawl never finishes. It keeps a record for every URL, and the record
decides when the URL is due again. Two tools carry this:

- A _partitioned log_, such as [Kafka](../core-technologies/kafka.md), is an
  append-only list of messages split into parts. Messages stay after a consumer
  (a program that reads them) reads them, so a consumer can rewind. All messages
  with one key land in the same part, in order.
- A _stream processor_, such as [Flink](../core-technologies/flink.md), is a
  program that handles messages one by one. It keeps
  [state](../data-and-storage/stream-processing.md#stateful-operators) per key,
  which is what it remembers between messages. It can set timers, and it saves
  that state periodically so the state survives crashes.

The log uses the host as its key, so one processor instance sees everything
about a host. That instance holds the same per-host queues as Solution 2, plus
one record per URL:

- last fetch time,
- content fingerprint,
- how often the page changed,
- importance,
- next due time.

The log cannot do this job alone. It delivers in arrival order, which would
rebuild Solution 1's runs of one host.

```mermaid
flowchart TD
    accTitle: Continuous crawl with a scheduler
    accDescr: Discovered links and fetch results enter logs keyed by host. A stream job keeps per-URL and per-host state and emits due URLs into a log. Fetchers read that log, store pages, and report results and links back.
    D[(Discovered and results logs)] --> S[Scheduler stream job]
    S -->|due now| Q[(Due log)]
    Q --> F[Fetchers]
    F --> P[(Page storage)]
    F -->|results| D
```

_Figure: The schedule lives in one place per host, and fetchers only do what is
already due._

**Fetching one page:**

1. A link arrives. The scheduler normalizes it and looks for its record. If
   there is none, the URL is new and the scheduler creates one. This record _is_
   the seen-set.
2. When a URL is due, its host is ready and the domain has budget left, the
   scheduler writes it to the _due log_. Fetchers read that log. The scheduler
   does not release another URL of that host until the result is back and the
   pause has passed.
3. A fetcher downloads it. It sends the date or tag from the last visit, so an
   unchanged page can answer "304 Not Modified" with no body[^google].
4. It stores changed pages and reports the result and the links to the logs.
5. The scheduler updates the record and sets the next due time.

**Choosing the next due time.** "Visit in proportion to how often it changes" is
tempting and wrong. In Cho and Garcia-Molina's model, even equal intervals keep
more copies up to date than proportional ones. The best policy also penalizes
pages that change too often[^cho]. In their example, one page changes nine times
a day, another once, and you can visit one a day. A visit to the slow page is
expected to keep a copy current for 1/4 of a day more. A visit to the fast one
is expected to add only 1/36[^cho]. The visit to the slow page is worth nine
times as much, because its copy stays right for longer.

So we use fixed intervals: daily, weekly, monthly, quarterly. A page that
changed moves one step more often, and a page that did not moves one step less.
Picture the page of a yearly festival on the monthly step. When the program
appears, one visit finds a change and makes it weekly. If the next finds another
change, the page becomes daily. After the festival, three visits without a
change take it to quarterly. The weak spot shows a year later, when the first
change can wait three months to be noticed. Importance caps how rarely the
crawler visits a page. The important list is always daily. That costs 10 million
× 30 = 300 million fetches a month, leaving 700 million for new pages and other
re-reads. Google likewise weighs popularity and staleness[^google].

**State and crashes.** A record takes about 150 bytes, 100 of them for the URL.
Ten billion records are 1.5 TB, about 190 GB on each of 8 machines. The job
keeps them on local disk
([state backends](../core-technologies/flink.md#keyed-state-and-state-backends)).
After a crash the job restores its last
[checkpoint](../core-technologies/flink.md#checkpoints-and-barriers), a saved
copy of state and log positions, and replays the log from there. The crawler
fetches a few URLs twice, which is harmless to the data. As in Solution 2, wait
one pause before resuming each host.

- **Good at:** freshness. Each page has its own schedule, new important links
  are fetched within minutes of discovery, and the indexer can follow changes as
  they happen.
- **Costs:** a log cluster, a stream job, and a large state to restore.
- **Breaks when:** results stop coming back. Hosts stay marked busy and the
  crawl stalls, so each in-flight URL needs a timeout.

## Comparison

| Requirement             | 1. One queue, shared store                | 2. Queue per host, partitioned    | 3. Log and per-URL schedule          |
| ----------------------- | ----------------------------------------- | --------------------------------- | ------------------------------------ |
| 386 pages a second      | Yes, if hosts are well mixed              | Yes                               | Yes                                  |
| One request per host    | Checked per URL, many rejections          | Built into the queues             | Built into the scheduler             |
| Important pages in 24 h | Needs an outside re-feeder                | Only with an extra schedule       | Yes, it is what the record holds     |
| Seen-check              | A network call, one shared store          | Local to the owner                | Local to the owner                   |
| Crash                   | Redelivers a few messages, may lose links | Replay the machine's own log      | Restore a checkpoint, replay the log |
| Parts to run            | Queue, store, workers                     | Stateful crawlers, object storage | Log, stream job, fetchers, storage   |

## Recommendation

**Pick Solution 3.** The deciding requirement is that important pages are
re-read within a day while the rest of the web is read far less often. That
needs a memory of every URL and its own due time, which is the heart of
Solution 3. It keeps Solution 2's per-host queues and host-based split, and it
adds the record and the replayable log. If you added freshness to Solution 2 by
hand, you would end up building the same things yourself.

**Choose differently when** a snapshot is enough, with each page read once a
month. Then pick Solution 2. For a few million pages from a few thousand chosen
sites, pick Solution 1, which you can build in days.

## Failure modes

- **A huge site floods the schedule.** Politeness caps its fetches but not its
  links, and all its state sits on one
  [hot shard](../core-concepts/sharding.md#hot-shards-and-skew). The domain
  budget also caps how many records it may create.
- **A server answers one byte at a time** and would hold a fetcher forever. This
  is the worse of the two, because it can stop everything. We size for 1,600
  open fetches, so 1,600 such servers would leave none free. Limit total time
  (30 seconds) and size (10 MB, 50 times the average page).

## In an interview

**Open with** the questions that pick the design: How many pages? One snapshot
or a continuously fresh index? Do pages built by JavaScript matter?

**Then go in this order:**

1. the arithmetic,
2. politeness and what it forces,
3. the frontier and the seen-set,
4. traps,
5. and only then freshness.

**Say it in one breath:** "Around 400 pages a second is easy to download; the
work is scheduling. I keep one queue per host on the machine that owns that
host, remember every URL with its next due time, and feed the fetchers only what
is due and polite."

**Expect these follow-ups:**

- _Why not one first-in, first-out queue?_ Links cluster by site, so it holds
  long runs of one host.
- _How do you add machines?_ Move whole shards with their queues and state.

## Self-check

<details>
<summary>You double the machines. Does a site with 10 million pages finish sooner?</summary>

No. Its limit is one request every pause, about 118,000 pages a month at a
2-second fetch. More machines only let the crawler work on more hosts at once.

</details>

<details>
<summary>Fetches now average 4 seconds instead of 2. What must change?</summary>

Open fetches double to about 1,540 at 386 a second. The pause doubles too, so
the crawler asks a host every 44 seconds, and about 17,000 hosts must have work
waiting. Each host now gives only half as many pages a month.

</details>

<details>
<summary>A site's <code>robots.txt</code> returns a server error. May you crawl it?</summary>

No. A missing file allows everything, but after a server or network error the
crawler assumes that everything is forbidden. Rules may exist that it cannot
read.

</details>

<details>
<summary>Why not re-read each page in proportion to how often it changes?</summary>

In Cho and Garcia-Molina's model, even equal intervals keep more copies up to
date than proportional ones. A page that changes very often is soon stale again,
so a visit to it buys little freshness. That is why the schedule uses fixed
intervals, and why the best policy penalizes pages that change too often.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md): the queue of
  Solution 1 and the log of Solution 3.
- [Consistent Hashing](../core-concepts/consistent-hashing.md): how hosts stay
  put when machines come and go.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md): the
  algorithms behind a per-host pause.

## Sources

[^cc]:
    Common Crawl. "Common Crawl Archives" (table of pages and compressed size),
    and "December 2026 Crawl Archive Now Available," 2026.
    <https://data.commoncrawl.org/crawl-data/index.html>
    <https://commoncrawl.org/blog/december-2026-crawl-archive-now-available>

[^irlbot]:
    Lee, Leonard, Wang, Loguinov. "IRLbot: Scaling to 6 Billion Pages and
    Beyond." WWW, 2008.
    <https://irl.cse.tamu.edu/people/hsin-tsang/papers/www2008.pdf>

[^mercator]:
    Heydon, Najork. "Mercator: A Scalable, Extensible Web Crawler." World Wide
    Web 2, 1999. <https://marc.najork.org/papers/wwwmerc.pdf>

[^src]:
    Najork, Heydon. "High-Performance Web Crawling." Compaq SRC Research Report
    173, 2001. <https://marc.najork.org/papers/SRC-173.pdf>

[^bubing]:
    Boldi, Marino, Santini, Vigna. "BUbiNG: Massive Crawling for the
    Masses." 2016. <https://arxiv.org/abs/1601.06919>

[^robots]:
    Koster, Illyes, Zeller, Sassman. "Robots Exclusion Protocol." RFC 9309,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9309.html>

[^google]:
    Google. "Crawl budget management." Google crawling documentation.
    <https://developers.google.com/crawling/docs/crawl-budget>

[^owasp]:
    OWASP. "Server-Side Request Forgery Prevention Cheat Sheet."
    <https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html>

[^uri]:
    Berners-Lee, Fielding, Masinter. "Uniform Resource Identifier (URI): Generic
    Syntax." RFC 3986, sections 3.5 and 6.2, IETF, 2005.
    <https://www.rfc-editor.org/rfc/rfc3986.html>

[^js]:
    Google. "Understand the JavaScript SEO basics." Google Search Central.
    <https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics>

[^cho]:
    Cho, Garcia-Molina. "Effective Page Refresh Policies for Web Crawlers." ACM
    Transactions on Database Systems 28(4), 2003. (Copy read: a preprint hosted
    by the University of Crete.)
    <https://www.csd.uoc.gr/~hy561/papers/integration/crawling/Effective%20Page%20Refresh%20Policies%20For%20Web%20Crawlers.pdf>
