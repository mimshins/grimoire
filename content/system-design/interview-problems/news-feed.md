---
title: Design a News Feed
summary:
  Show each user the newest posts from the accounts they follow. The hard part
  is that most accounts have a few hundred followers and a few have millions.
type: problem
status: reviewed
tags: [distributed-systems, caching, latency, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../reliability/fan-out-and-fan-in.md
  - ../core-technologies/redis.md
---

# Design a News Feed

## TL;DR

- **Prepare most feeds when a post is written.** A worker copies the post's ID
  into a stored list for each follower, so the app reads one list when it opens.
- **Do not copy posts from very large accounts** (here, over 100,000 followers).
  Fetch them when the reader asks for the feed and merge them in.
- In this exercise those accounts write 1% of the posts but would cause 96% of
  the copies.
- Store only post IDs in feeds. Check every post and every follow **when the
  reader asks for the feed**, so a delete or an unfollow needs no clean-up
  first.
- With no large accounts, copy everything. If the service is small, build feeds
  at read time.

## The problem

"Design the home screen of a social app. People follow other people. When a user
opens the app, they see recent posts from the accounts they follow."

The stored list of posts to show one user is that user's _feed_. The person who
opens it is the _reader_, and the person who posts is the _author_. The authors
a reader follows are the reader's _followees_.

Ines follows 200 accounts and opens the app over breakfast. Any of the 200 may
have written one of the 20 newest posts, so something has to combine them all.

The difficulty is _when_ to combine those authors. Do it **when the reader opens
the app**, and every opening asks for the posts of hundreds of authors, although
openings far outnumber posts. Or do it **when the author posts**, by adding the
post to every follower's feed in advance. This is called
[fan-out on write](../reliability/fan-out-and-fan-in.md#fan-out-on-write-and-on-read).
It makes an opening cheap, but one post by an account with 50 million followers
becomes 50 million writes.

## Requirements

**It must** let a user do these things:

- publish and delete a short text post
- follow and unfollow accounts
- open a home feed of followees' posts, newest first, one page of 20 at a time,
  with older pages on request

**How well.** These are givens of the exercise:

- 500 million registered accounts. 200 million opened the app in the last 30
  days (_active_), and 100 million open it on a given day.
- A daily user opens the feed 10 times a day. Each further page counts as an
  opening.
- 10 million posts a day, about 1 KB each with their details.
- A user follows 200 accounts on average.
- 10,000 _large_ accounts have more than 100,000 followers, 400,000 on average.
  Each posts 10 times a day. A user follows 20 of them among the 200.
- Posts by all other accounts reach 180 active followers on average. The largest
  account has 50 million.
- We return a feed page within 200 ms for 99 of 100 requests, measured at our
  servers.
- A new post shows up in followers' feeds within 10 seconds for 99 of 100 posts.
- A deleted post stops appearing within 5 seconds. An unfollow applies from the
  next page.
- Reading matters most. A feed missing a few posts is better than no feed.

**Out of scope:** media upload, comments, likes, search, notifications, and
advertisements. [Ranking](#ranking-as-an-extension) is only an extension.

**Assumptions,** each worth saying aloud:

- _Newest first is the order._ It needs no model of what each reader likes.
- _A few seconds of delay is fine,_ because readers cannot tell when an author
  pressed the button.
- _An author sees their own post at once._ That delay they would notice.
- _Few readers scroll past 500 posts,_ which is 25 pages. Older may be slower.
- _Follower counts in the givens count active followers only._

## Estimates

The script `scripts/experiments/news-feed.ts` repeats this arithmetic. A day has
86,400 seconds. We assume a peak of three times the average, a guess to measure.

| Quantity                   | Derivation                 | Average   | Peak     |
| -------------------------- | -------------------------- | --------- | -------- |
| Feed openings              | 100 million × 10 ÷ 86,400  | 11,600/s  | 34,700/s |
| New posts                  | 10 million ÷ 86,400        | 116/s     | 347/s    |
| Copies from normal posts   | 9.9 million × 180 ÷ 86,400 | 20,600/s  | 61,900/s |
| Copies from large accounts | 100,000 × 400,000 ÷ 86,400 | 463,000/s | 1.39 M/s |
| Lists to read per opening  | 11,600 × 200 followees     | 2.3 M/s   | 6.9 M/s  |

A _copy_ is one post ID added to one follower's feed. _M_ means million.

_Decides:_ there are 100 openings for every post, so work done once per post is
cheaper than work done on every opening. The number of copies, however, depends
on followers as well as posts. That is why large accounts write only 1% of the
posts (100,000 of 10 million) but cause 96% of the copies.

**Memory for stored feeds.** A feed keeps the newest 500 entries. The sizes come
from Redis, the in-memory store used below. There, a sorted set of 500 takes
about 96 bytes an entry in versions 7.4 and 8.0, and 34 in 8.12. We allow 100.
Active accounts need 200 million × 500 × 100 bytes = 10 TB, and all registered
accounts would need 25 TB. _Decides:_ spread feeds over many machines, and store
none for dormant accounts, the registered ones that are not active.

**Posts** grow by 10 million × 1 KB = 10 GB a day, or 3.65 TB a year. In any
design, that is more than one machine should hold for long.

## Three solutions

All three store the same three things:

- **Posts**, in a database split by author into _shards_, each shard a separate
  machine holding some of the authors. One author's posts sit together, newest
  first. See [Sharding](../core-concepts/sharding.md#choosing-a-shard-key).
- **Follows**, one row per "A follows B". You can look it up from both ends:
  whom do I follow, and who follows me. Facebook built a store for this kind of
  data, the links between people and things, and it keeps each list newest
  first[^tao].
- **A post cache**, an in-memory copy of recently read posts keyed by post ID.
  It saves fetching popular posts from the database again and again.

Every solution ends a read the same way, called _hydration_. It fetches the
posts for a list of IDs in one batch, drops those marked deleted, and returns
the rest. Each post ID contains its shard's number, as IDs in Facebook's store
do[^tao], so a cache miss knows which machine to ask.

### Solution 1 — Build the feed when it is read

Nothing is prepared per reader. This is _fan-out on read_.

To make the lookups fast, keep the newest 500 post IDs of every author in
memory, in a [Redis](../core-technologies/redis.md) _sorted set_. A sorted set
is a collection that keeps its members ordered by a number, the _score_. Here
the score is the time the post was created, in milliseconds.

**Publishing a post:**

1. The application server gives the post an ID and saves it in the author's
   shard. The post is now safe.
2. It adds the ID to the author's sorted set and answers "published".

**Opening the feed:**

1. The server reads the reader's 200 followee IDs.
2. It asks for the newest 20 entries of each followee's set. The sets are spread
   over machines, so it groups the requests by machine and sends each group as
   one batch.
3. It merges the 200 short lists by time and keeps the newest 20.
4. It hydrates those 20 and returns the page.

```mermaid
flowchart TD
    accTitle: Feed built at read time
    accDescr: An author publishes through the application server, which stores the post once in the author's list. A reader's request makes the server look up the followees, read each followee's list from many machines, and merge them.
    A[Author] --> S[App server]
    S --> P[(Posts by author)]
    R[Reader] --> S2[App server]
    S2 --> F[(Follows)]
    S2 -->|200 lists| P
    P --> M[Merge newest 20]
```

_Figure: A post is written once, and every opening gathers it again._

- **Good at:** freshness and simplicity. Readers can see a post the moment the
  server stores it, however many followers its author has. Deletes, unfollows,
  and new follows need nothing extra, and inactive users cost no storage.
- **Costs:** read work. At the peak it reads 6.9 million lists a second. With
  authors spread over, say, 32 machines, 200 followees touch nearly all 32, and
  the page waits for the slowest. If each machine is slow once in 100 requests,
  1 − 0.99³² ≈ 28% of pages meet at least one slow machine. If slow means past
  200 ms, that misses the target, which allows 1% of pages. See
  [Tail Latency](../reliability/tail-latency.md#fan-out-amplifies-the-tail).
- **Breaks when:** readers follow thousands of accounts, or openings grow faster
  than the machines holding the lists.

LinkedIn chose this for its feed. In its experiments, prepared feeds held 62
times as much data. Storing them already ranked, that is, already sorted by how
much the reader is likely to care, also made new ranking models hard to
try[^followfeed]. Facebook likewise assembles page content at view time, because
privacy checks depend on who is looking[^tao].

### Solution 2 — Copy each post into every follower's feed

Solution 1 repeats the whole merge at each of Ines's ten openings a day, even
when nobody has posted in between. Now each active user has a stored feed: a
sorted set of up to 500 post IDs. The work moves from reading to writing.

The copying must not happen while the author waits, so it goes through a
[message queue](../core-concepts/message-queues.md). A queue is a buffer that
holds tasks until another program takes them. Those programs are the _fan-out
workers_.

**Publishing a post:**

1. The application server saves the post in the author's shard.
2. It puts a task "copy post 981 by user 7" on the queue and answers
   "published". A crash between those two steps would leave a saved post that no
   follower ever receives. A
   [transactional outbox](../concurrency-and-transactions/transactional-outbox.md)
   prevents that. The server saves the post and a note of the task in one
   database transaction, a group of writes that all happen or none does. A
   separate program later moves the note to the queue.
3. A worker reads the author's followers, 1,000 at a time.
4. For each follower it adds the ID to that feed with `ZADD`, then removes all
   but the newest 500 with `ZREMRANGEBYRANK`[^zrem]. It sends the commands for
   many followers without waiting for each answer, which is called
   [pipelining](../core-technologies/redis.md#transactions-scripts-and-pipelining).

A queue may deliver a task twice. A worker adds post 981 to the first 90 feeds
and crashes, and the next worker starts again from the first follower. That is
harmless, because a sorted set holds each member once[^zadd]. The 90 feeds stay
as they were, and the rest get the post.

**Opening the feed:**

1. The server reads the newest entries of the reader's own sorted set, and the
   reader's followee IDs.
2. It hydrates the entries and drops the deleted posts. It also drops posts by
   authors the reader no longer follows, and returns the page.

```mermaid
flowchart TD
    accTitle: Feed copied at write time
    accDescr: A published post is saved and a task is queued. Fan-out workers read the author's followers and add the post ID to every follower's feed. A reader's request reads that reader's feed.
    A[Author] --> S[App server]
    S --> Q[Queue]
    Q --> W[Fan-out workers]
    W --> G[(Follows)]
    W -->|one insert per follower| T[(Follower feeds)]
    R[Reader] -->|read own feed| T
```

_Figure: The cost of a post now grows with its author's audience, and a read
stays one list._

Twitter's 2012 design worked this way. It delivered posts into timelines (its
feeds) held in Redis, and reached one million followers in 3.5 seconds at the
median[^twitter].

- **Good at:** reads. An opening needs one feed and one followee list, then
  hydration.
- **Costs:** 10 TB of feed memory before spare copies, and about 484,000 copies
  a second on average, 1.45 million at the peak.
- **Breaks when:** a large account posts. One post by the largest is 50 million
  copies. To meet the 10-second target, you need 50,000,000 ÷ 10 = 5 million
  spare inserts a second, held ready for one account. Workers sized for less
  take minutes, and posts queued behind it are late too. This is the
  [celebrity problem](../reliability/fan-out-and-fan-in.md#the-celebrity-problem-and-the-hybrid).

### Solution 3 — Copy for most accounts, merge large ones at read

Use Solution 2 for ordinary authors and Solution 1 for large ones. An author is
large above 100,000 followers, and we derive
[the threshold](#where-the-threshold-comes-from) below. The service keeps the
IDs of large accounts as a small set. At 10,000 IDs of 8 bytes it takes 80 KB,
so every server can hold it in memory.

**Publishing a post:**

1. The server saves the post and adds its ID to the author's list, as in
   Solution 1.
2. If the author is **not** large, it queues a copy task, and workers proceed as
   in Solution 2. If the author **is** large, there is nothing more to copy.

**Opening the feed:**

1. The server reads the reader's stored feed.
2. It reads the reader's followee IDs and picks out those in the large set,
   about 20.
3. It takes their recent posts from memory. Each server holds the newest 500 of
   every large account: 10,000 × 500 entries × 16 bytes (ID and time) = 80 MB.
   This copy stays current because the server reads a stream of new
   large-account posts, only 100,000 a day, or 1.2 a second.
4. It also takes the reader's own list, so the reader's new post shows at once.
5. It merges the lists by time, removes repeated IDs, hydrates the newest 20,
   and returns the page.

```mermaid
flowchart TD
    accTitle: Hybrid feed
    accDescr: A post from an ordinary account is copied by workers into follower feeds. A post from a large account is only stored in its author's list. A read merges the reader's stored feed with the lists of the large accounts the reader follows.
    N[New post] --> Q{Large author?}
    Q -->|no| W[Fan-out workers]
    W --> T[(Follower feeds)]
    Q -->|yes| L[(Author list only)]
    T --> M[Merge at read]
    L --> M
    M --> H[Drop deleted, return 20]
```

_Figure: Each post is delivered one way or the other, and the read is where the
two meet._

About 180 of Ines's followees are ordinary, and 20 are large. When a friend
writes post 981, it goes down the "no" branch, and a worker puts it in her
stored feed. A post by a large account goes down the "yes" branch. Her stored
feed does not change, so her next read has to fetch that post.

A read now costs three network lookups (the feed, the followee IDs, and the
reader's own list), some work in memory, and hydration. Without the copy in each
server's memory, it would also read the lists of 20 large accounts. That is
231,000 more a second on average, a tenth of Solution 1.

Twitter's slides combine a home timeline with one very large account's own
timeline at read[^twitter]. Yahoo!'s feed research also found that mixing the
two ways gave lower load than using either alone[^frenzy].

- **Good at:** both targets. No post costs more than 100,000 copies, and a read
  stays small.
- **Costs:** two delivery paths to build and watch, a list of large accounts to
  maintain, and 80 MB in every server. Workers handle 20,600 copies a second on
  average instead of 484,000.
- **Breaks when:** readers follow hundreds of large accounts, so the merge grows
  toward Solution 1. It also breaks when the threshold no longer matches the
  traffic.

#### Where the threshold comes from

First compare total work for one follower of one author. Copying costs one
insert per **post**. Fetching at read costs one list read per **opening**. So
copying is cheaper when the reader opens the feed more often than the author
posts. This assumes that an insert and a read cost about the same. Yahoo!'s
researchers proved a rule of this kind for feeds that show recent posts from
each author. If you choose for each author and reader pair by the ratio of their
rates, you get the lowest total cost[^frenzy].

- An ordinary author posts rarely: 9.9 million posts over about 500 million
  accounts is under 0.02 a day, against 10 openings. Copying wins easily.
- A large author posts 10 times a day, about as often as the reader opens. By
  total work it is a tie.

So total work does not set a follower threshold, because follower count cancels
out of that comparison. **Burst** does, meaning the pile of work that one post
creates all at once. All copies of one post must finish soon, while the queue
keeps moving for everyone else. We provision workers for 200,000 inserts a
second, about three times the ordinary peak of 61,900. We then let one post
occupy them for at most half a second: 200,000 × 0.5 = 100,000 followers.

A post just under the line then takes 0.5 s, far inside the 10 s. The largest
account would have taken 50,000,000 ÷ 200,000 = 250 s. Treat the number as a
setting, because raising it makes reads cheaper and bursts longer.

**Crossing the line.** When an account becomes large, the workers stop copying
its posts. Its older copies stay, and nothing appears twice because the read
removes repeated IDs. When an account falls back, the workers copy its new posts
again at once. It stays in the large set for another week, though, so posts from
its large period do not vanish. Use two limits, large above 100,000 and ordinary
only below 50,000, so an account does not flip daily.

## Comparison

| Requirement                | 1. Build at read                | 2. Copy on write                   | 3. Hybrid                          |
| -------------------------- | ------------------------------- | ---------------------------------- | ---------------------------------- |
| Peak list reads a second   | 6.9 M                           | 69,400 (feed and followees)        | 104,000 (feed, followees, own)     |
| Peak copies a second       | None                            | 1.45 M                             | 61,900                             |
| Page within 200 ms         | At risk: waits on many machines | Easy                               | Easy                               |
| New post within 10 s       | At once                         | Missed by large accounts           | Met                                |
| Delete and unfollow        | Automatic                       | Checked at read                    | Checked at read                    |
| Stored feeds               | None                            | 10 TB                              | 10 TB, plus 80 MB per server       |
| Trying a new ranking order | Easiest                         | Hardest if feeds are stored ranked | Ranked at read from recent entries |
| Parts to run               | Lists, database                 | Queue, workers, feeds              | Both, plus the large-account set   |

## Recommendation

**Pick Solution 3.** Two requirements decide it. A new post must appear within
10 seconds, which an account with 50 million followers breaks under Solution 2.
And a page must come back within 200 ms with 100 openings for every post.
Solution 1 cannot do that cheaply, because it pays 200 list reads, across nearly
every machine, each time.

**Choose differently when:**

- **No account can have a huge audience,** say a friends-only network with a
  cap. Then Solution 2 meets every target with one delivery path.
- **The order is ranked and the ranking changes often.** Then Solution 1 scores
  fresh candidates at read time and stores nothing that goes stale, LinkedIn's
  reasoning[^followfeed].
- **The service is small,** say 10,000 daily users. One database can run
  Solution 1 as a query.

### Paging with a cursor

"Page 2" cannot mean "entries 21 to 40", because new posts push everything down.
Three posts arrive while Ines reads page 1. The last three posts that she read
become entries 21 to 23, so page 2 repeats them. Use
[cursor pagination](../core-concepts/api-design.md#pagination) instead. Each
page returns a token, the _cursor_, that names its last post, and the next
request asks for older ones.

The cursor is the pair (creation time, post ID). Time alone is not enough,
because two posts can share a millisecond. The server asks each source for
entries at or before that time, and discards those not strictly older than the
pair. In Redis:

```text
ZRANGE feed:42 1766500000000 -inf BYSCORE REV LIMIT 0 30
```

This returns up to 30 entries, newest first[^zrange]: 20 for the page and a few
spare for deleted or repeated ones. When two entries have equal scores, Redis
orders them by the member's bytes[^zrange]. So store IDs at a fixed width (8
bytes, most significant first) to make that order match numeric order. The score
holds the time and not the ID because a score is a 64-bit floating-point number,
exact only for integers up to 2⁵³[^zadd]. A millisecond timestamp fits, but a
64-bit ID may not.

Past the 500 stored entries, the server falls back to Solution 1's merge.

### Deletes, unfollows, and follows

**Delete** marks the post deleted in the database and removes it from the post
cache, so hydration drops it everywhere without touching millions of lists.
**Unfollow** works the same way, because a page shows only authors in the
followee list, which the read already fetched. **Follow** copies the new
followee's latest 20 posts into the reader's feed. Without that step, the follow
looks broken until the author posts again. A large account needs no copy.

### Inactive users

A feed for someone who never opens the app wastes memory and copies. Expire each
feed after 30 days without a read, and have workers add only to feeds that
exist. Twitter likewise inserted only into timelines already in its
cache[^twitter]. The check and the insert must be one step, or a feed could
expire between them. A short
[script inside Redis](../core-technologies/redis.md#transactions-scripts-and-pipelining)
provides that. Redis removes a sorted set with no members, so a new user's feed
holds one placeholder with score 0.

When a dormant user returns, create the empty feed first, so new posts land,
then fill it with Solution 1's merge. Only that first page is slow.

### Ranking as an extension

_Ranking_ orders posts by how likely the reader is to care. Keep the design,
take a few hundred recent entries as
[_candidates_](../../ai-engineering/machine-learning-systems/recommender-systems.md#from-millions-to-ten),
score them, and return the best 20. Scores change between requests, so save the
ranked IDs for a few minutes and let the cursor point into that list. If you
store scores at write time instead, you must rescore stored feeds when the model
changes[^followfeed].

## Failure modes

None of these failures loses a post, because the posts are in the database.

- **A feed server is lost.** A replica, a second up-to-date copy, takes over.
  You can also rebuild feeds from posts, but do it at a limited rate, or the
  rebuild floods the post shards.
- **The queue backs up.** Reads work, but new posts arrive late. Watch the age
  of the oldest task, and give big accounts a separate queue so small posts
  move.
- **One post goes viral.** Every page asks the post cache for the same key. See
  [the hot-key question](./hot-key.md). When that entry expires, all those
  requests can miss at once and hit the database together, which is a
  [Cache Stampede](../reliability/cache-stampede.md).
- **One source is slow.** Set one deadline for the page. If a source misses it,
  return the page without that source and mark it partial. A missing post beats
  a blank screen.

## In an interview

**Open with:** How many followers can one account have? How fresh must the feed
be? Newest first, or ranked?

**Then go in this order:**

- publish and read as two paths
- the openings-to-posts ratio
- copying on write
- the large-account arithmetic
- the hybrid
- paging and deletes

**Say it in one breath:**

"I'll copy each post ID into followers' feeds when it is written. Accounts above
about 100,000 followers are the exception, and I merge those in at read time.
I'll filter deletes and unfollows when the page is built."

**Expect these follow-ups:**

- _What if the reader follows 5,000 accounts?_ Ordinary followees cost nothing
  extra at read, since their posts are already in the feed. Only large followees
  add work.
- _Why store IDs and not whole posts?_ A post is about 1 KB and an entry about
  100 bytes. Also, with whole posts, an edit or delete would have to reach every
  copy.

## Self-check

<details>
<summary>Why is total work not enough to justify a follower threshold?</summary>

For one author and follower, copying costs one insert per post, and fetching at
read costs one read per opening. Neither depends on how many other followers the
author has. The follower count matters for how large a burst one post causes.

</details>

<details>
<summary>Followers of the largest account double. What changes under the hybrid?</summary>

Nothing changes on the write side, because the workers never copied its posts.
Reads of its list come from server memory, so they do not grow with its
followers either. Hydration of its posts gets busier.

</details>

<details>
<summary>Why does deleting a post not require removing it from every feed?</summary>

The feeds hold only post IDs. The delete marks the post in the database and
removes it from the post cache. Hydration then drops it when a reader asks for
the feed, so no list needs a change first.

</details>

<details>
<summary>Why is the cursor a pair of creation time and post ID?</summary>

Two posts can share a millisecond, so the time alone cannot say where the last
page ended. With the ID as well, the server can discard every entry that is not
strictly older than the last post it returned.

</details>

## Related

- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — the general push,
  pull, and hybrid choice this page applies.
- [Redis](../core-technologies/redis.md) — sorted sets, pipelining, and how keys
  spread over machines.
- [API Design](../core-concepts/api-design.md#pagination) — why cursors beat
  offsets.
- [Message Queues](../core-concepts/message-queues.md) — redelivery, and why
  workers must tolerate it.
- [Design a Recommendation Feed](./recommendation-feed.md) — a feed ranked from
  posts by accounts you do not follow.
- [Design an Infinite Feed](../../frontend-engineering/interview-problems/infinite-feed.md)
  — the browser side of this system.

## Sources

[^frenzy]:
    Silberstein, Terrace, Cooper, Ramakrishnan. "Feeding Frenzy: Selectively
    Materializing Users' Event Feeds." SIGMOD 2010.
    <https://jeffterrace.com/docs/feeding-frenzy-sigmod10-web.pdf>

[^twitter]:
    Raffi Krikorian. "Timelines at Scale." QCon San Francisco, 2012. Slides.
    <https://qconsf.com/sf2012/dl/qcon-sanfran-2012/slides/RaffiKrikorian_TimelinesAtScale.pdf>

[^tao]:
    Bronson et al. "TAO: Facebook's Distributed Data Store for the Social
    Graph." USENIX ATC 2013.
    <https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf>

[^followfeed]:
    Ankit Gupta, Swapnil Ghike, Shubham Gupta. "FollowFeed: LinkedIn's Feed Made
    Faster and Smarter." LinkedIn Engineering Blog, 2016.
    <https://www.linkedin.com/blog/engineering/feed/followfeed-linkedin-s-feed-made-faster-and-smarter>

[^zadd]:
    Redis. "ZADD." Redis command reference.
    <https://redis.io/docs/latest/commands/zadd/>

[^zrange]:
    Redis. "ZRANGE." Redis command reference.
    <https://redis.io/docs/latest/commands/zrange/>

[^zrem]:
    Redis. "ZREMRANGEBYRANK." Redis command reference.
    <https://redis.io/docs/latest/commands/zremrangebyrank/>
