---
title: Design a Recommendation Feed
summary:
  Pick ten videos out of ten million for each user in 200 ms. The answer is a
  funnel, and freshness decides how much of it runs while the user waits.
type: problem
status: reviewed
tags: [caching, latency, capacity-planning, evaluation, distributed-systems]
last-verified: 2026-12-30
requires:
  - ../core-concepts/caching.md
---

# Design a Recommendation Feed

## TL;DR

- You cannot score every video for every request. A cheap step picks a few
  hundred **candidates**, a costlier model **ranks** them, and **rules** fix the
  page.
- **Do both at request time** when the feed must react within seconds and show
  this hour's uploads.
- **Log what you showed** and what the model saw, and keep some slots for
  **exploration**. Tomorrow's model learns from that log.
- A **popular list** serves new users and stands in when the model is down.

## The problem

"Design the For You feed of a short-video app. When a user opens it, show videos
they are likely to enjoy."

The app asks the server for a _page_ of 10 videos, and asks again as the user
scrolls near the end. Nobody chose these videos by following anyone, so the
system guesses from what the user watched to the end, liked, or swiped away. In
[Design a News Feed](./news-feed.md) the follows decide which posts qualify.
Here every video on the service qualifies, and the hard part is choosing.

The guess comes from a _model_, a function whose numbers a program sets from
past examples instead of a person writing them. Setting the numbers is
[_training_](../../ai-engineering/machine-learning-systems/ml-in-production.md#a-model-is-trained-not-written),
and using the finished model is _scoring_. One example here is "this user saw
this video and finished it". The outcome, "finished", is its _label_. The facts
the model reads, such as the video's length or the last 50 videos watched, are
its _features_.

Amara usually watches football. At noon she opens the feed, and she finishes and
likes three pottery videos in a row. A good second page has pottery in it.

Three things pull against each other. A better model costs more time per video,
while millions of videos wait and so does the user. Interests change as the user
scrolls, so work done in advance goes stale. And the system learns only from
what it showed.

## Requirements

**It must** return 10 videos chosen for the user, even a brand-new user. It must
include videos nobody has watched yet, skip removed videos and blocked creators,
and avoid repeats. It must record what happened, and let the team compare two
models.

**How well.** These are givens of the exercise:

- 10 million videos can be recommended, and 200,000 new ones arrive each day.
- 20 million users open the app on a given day, and 50 million in a month.
- A daily user asks for 10 pages a day.
- 99 of 100 pages return within 200 ms, measured at our servers.
- The next page reflects what the user did on this one, up to the moment the app
  asks for it.
- A new video can be recommended within one hour of upload.
- A removed video stops being served within one minute.
- The feed is never empty, because a less personal page beats an error.

**Out of scope:** uploading and [streaming](./video-streaming.md) the video,
comments, ads, moderation, and the model's internal design. The last belongs to
[Recommender Systems](../../ai-engineering/machine-learning-systems/recommender-systems.md).

**Assumptions,** each worth saying aloud:

- _An occasional repeat, or an unseen video wrongly hidden, is acceptable,_
  because it costs the user one swipe.
- _A few lost behavior events are acceptable,_ since the model learns from
  billions. A lost removal is not.
- _The app fetches the next page a few videos before the end,_ so the user
  rarely waits. That page cannot reflect the videos still unwatched.

## Estimates

The script `scripts/experiments/recommendation-feed.ts` repeats this arithmetic.

**Requests.** 20 million users × 10 pages = 200 million a day, or about 2,315 a
second. We assume the busiest hour runs at three times that, about 6,940 a
second. Those pages hold 2 billion videos a day.

**Why not score every video?** Assume the ranking model needs 20 microseconds of
one processor core per video, which is a given and a small one.

- One request: 10 million videos × 20 µs = 200 seconds of one core.
- Finishing in 0.2 seconds means splitting that across 1,000 cores, for one
  page.
- At the peak it takes about 1.4 million cores.
- At 1 KB of features per video, one request also reads 10 GB.

_Decides:_ the model may look at only a tiny part of the catalog. With 500
videos, a request costs 10 ms of one core, and the peak keeps about 69 cores
busy.

This shape is a _funnel_. **Candidate generation**, or retrieval, finds a few
hundred plausible videos with a method cheap enough to search millions.
**Ranking** scores only those with the expensive model. YouTube described this
split in 2016[^yt], and Instagram described it with more stages in 2023[^ig].

**Where do video features live?** 6,940 requests × 500 candidates is about 3.5
million lookups a second, or 3.5 GB a second at 1 KB each. The whole catalog's
features are only 10 GB.

_Decides:_ each ranking server keeps video features in memory, and fetches only
the user's features over the network.

**Log size.** 2 billion shown videos × 1 KB = 2 TB a day, so the log goes to
cheap bulk storage.

## Three solutions

All three end a request the same way:

1. **Filter.** Drop videos that are removed, from blocked creators, or already
   seen.
2. **Apply rules,** such as at most two videos per creator on a page. A model
   scores each video alone, so it can fill a page with one creator.
3. **Return 10 videos and record them.**

Removed videos are few, so every feed server keeps that list in memory and
refreshes it every 10 seconds. Seen videos are many. Leave room for 100 a day
for a month, which is 3,000 IDs of 8 bytes. For all 50 million monthly users,
that is 1.2 TB. A
[Bloom filter](../data-and-storage/probabilistic-data-structures.md#bloom-filters),
a compact "seen or not" structure with a small error rate, needs about 180 GB at
1% errors. It cannot remove an ID, so keep one filter per week and drop the
oldest. Checking four filters raises the error to about 4%, which the
assumptions accept.

These filters and each user's blocked creators live in a _user store_, a
database read by user ID. The server adds the 10 new IDs to it before it
answers, so the next request does not repeat them.

### Solution 1 — Popular videos by segment, computed in advance

Group users into _segments_ by facts known without history, such as country and
language. A _batch job_, a program that processes a pile of stored data on a
schedule, runs every five minutes over the watch events. Per segment, it sorts
videos by the share of views watched to the end. It writes the top 1,000 into a
[cache](../core-concepts/caching.md), a fast store in memory.

The share needs care, because one finished view is 100% and would beat 80
of 100. So add 100 imaginary views at the segment's usual share to every video
before dividing. If that share is 50%, the first video now has 51 of 101, about
50%. The second has 130 of 200, or 65%, and wins. Count only recent days, or old
hits never leave.

**Walking a request:**

1. The app asks a feed server for the next page.
2. The server reads the user's country and language.
3. It reads that segment's list from the cache, filters it, and applies rules.
4. It returns 10 videos and records them.

```mermaid
flowchart TD
    accTitle: Popular lists by segment
    accDescr: Watch events feed a job that writes one popular list per segment to a cache. The feed server reads that list for the app, which sends back watch events.
    U[App] -->|next page| F[Feed server]
    F -->|read segment list| C[(Cache of lists)]
    F -->|10 videos| U
    U -->|watch events| E[(Event log)]
    E --> J[Job every 5 minutes]
    J --> C
```

_Figure: No model runs, and a request only reads and filters._

The _event log_ is an append-only record of what happened, held for example in a
[message queue or stream](../core-concepts/message-queues.md). Say there are 200
segments. All the lists then take 1.6 MB, so every feed server can also keep a
copy in memory and survive the peak without the cache.

- **Good at:** new users, speed, and cost. Every result is easy to explain.
- **Costs:** everyone in a segment sees the same videos. Amara's three likes
  change nothing on her next page.
- **Breaks when:** a user reaches the end of the list. A new video also has no
  views, so it needs a reserved slot to ever get one. Fake views can push a
  video up, so count each user once per video.

### Solution 2 — A personal list for each user, computed overnight

A nightly [batch job](../data-and-storage/batch-processing.md) takes every user
active in the last month. It picks candidates, ranks them with a model, and
stores the best 500 IDs. Candidates can come from
[collaborative filtering](../../ai-engineering/machine-learning-systems/recommender-systems.md#learning-from-behavior):
if people who finished your videos also finished another, try that one. The
lists go into a [key-value store](./key-value-store.md), which finds a value by
one key, here the user ID.

**Walking a request:**

1. The app asks for the next page.
2. The feed server reads the user's list by user ID.
3. It filters out what was seen or removed since last night.
4. It returns the next 10 and records them.
5. A user with no list gets the segment list of Solution 1.

```mermaid
flowchart TD
    accTitle: Personal lists computed overnight
    accDescr: A nightly job reads the event log and writes a list per user to a key-value store. The feed server reads it, or falls back to the popular list.
    E[(Event log)] --> B[Nightly job]
    B -->|500 per user| K[(Key-value store)]
    A[App] -->|next page| F[Feed server]
    F -->|by user ID| K
    F -->|no list| P[(Popular lists)]
    F -->|record shown| E
```

_Figure: The request is still a lookup, and the thinking happened hours
earlier._

**What it costs to run.** 50 million users × 500 candidates × 20 µs is 500,000
core-seconds, so a four-hour window needs about 35 cores for ranking alone. The
lists take 200 GB. Only 20 million users open the app in a day, so at least 60%
of the night's lists go unread.

- **Good at:** personal results from a slow model, with a simple request path.
- **Costs:** staleness. Amara gets football all afternoon, and the pottery she
  liked at noon shows up tomorrow. A video uploaded after the job is on nobody's
  list.
- **Breaks when:** the job fails or overruns. Serve yesterday's lists and alert.

### Solution 3 — Retrieval and ranking while the user waits

A list made last night cannot know about noon. So the server gathers candidates
from several _sources_ in parallel when the request arrives, then ranks them
using the user's latest behavior. Four parts are new:

- A **ranking server** holds the ranking model and the video features in memory.
- A **vector index** finds videos that resemble a user or another video.
- A [**stream processor**](../data-and-storage/stream-processing.md) reads watch
  events as they arrive and updates the user's recent history in the user store.
- An **upload job** describes each new video, adds it to the index, and sends
  its features to every ranking server.

Each source gets a quota that we choose:

| Source                                     | Videos | Why it is there                |
| ------------------------------------------ | ------ | ------------------------------ |
| Near the user's taste (two-tower, below)   | 200    | The main personal source       |
| Similar to videos recently liked           | 100    | Follows a new interest at once |
| Recent videos from creators the user likes | 100    | Loyalty a model may miss       |
| Popular in the segment                     | 60     | Works when history is thin     |
| New uploads                                | 40     | Gives new videos a way in      |

A _two-tower model_ is two small models trained together. One turns a user into
a list of numbers, and the other does the same for a video. Such a list is an
[_embedding_](../../ai-engineering/retrieval/text-embeddings.md#from-text-to-a-vector),
or vector. Training pulls a user's vector toward the videos they enjoyed. Video
vectors are computed in advance, so a request computes one user vector and looks
for the nearest videos[^ig].

Comparing with all 10 million would be too slow. A
[vector search](../data-and-storage/vector-search.md) index, a structure built
in advance, finds nearly the nearest ones by checking only a few. At a given 128
numbers of 4 bytes, the vectors take 5.12 GB, which fits in one machine's
memory. Several machines each hold a copy, to share the queries and to survive a
crash.

**Ranking** can use facts about this user and this video together, such as
"watched four videos from this creator". The two-tower model cannot, because it
computes each side alone[^ig]. The ranking model predicts several chances:
finish, like, share, and skip. A weighted sum makes one number, as Instagram and
X describe[^ig][^x]. An invented example is _finish + 2 × like + 4 × share −
skip_. The weights are product choices, tuned by experiment.

| Video, with invented chances | Finish | Like | Share | Skip | Sum  |
| ---------------------------- | ------ | ---- | ----- | ---- | ---- |
| A glazing lesson             | 0.60   | 0.10 | 0.02  | 0.30 | 0.58 |
| A teaser with no ending      | 0.65   | 0.01 | 0.00  | 0.35 | 0.32 |

Ranked by finishing alone, the teaser would win. One outcome alone is risky:
YouTube found that ranking by click chance often promoted misleading
videos[^yt].

**Walking a request:**

1. The app asks for the next page and attaches its latest actions, which the
   stream processor may not have handled yet.
2. The feed server reads the user's features from the user store.
3. It asks all five sources at once, then merges and filters.
4. A ranking server scores the remaining candidates.
5. Rules build a page of 10.
6. The server adds the 10 IDs to the seen filter, answers, and then writes the
   log in the background.

```mermaid
sequenceDiagram
    accTitle: One request through retrieval and ranking
    accDescr: The feed server reads the user store, asks the candidate sources in parallel, sends the candidates to the ranking server, applies rules, saves the seen IDs, answers, and then logs.
    participant A as App
    participant F as Feed server
    participant U as User store
    participant S as Sources
    participant R as Ranking server
    A->>F: next page and latest actions
    F->>U: read user features
    U-->>F: features
    F->>S: ask all at once
    S-->>F: about 500 videos
    F->>R: score these
    R-->>F: scores
    F->>U: save 10 seen IDs
    F-->>A: 10 videos
    F-)F: log what was shown
```

_Figure: The expensive model sees 500 videos, never the 10 million._

Amara's second request carries her three likes, so they count even if the user
store does not have them yet. The source for recently liked videos looks for
others like them, and pottery is among the 500 that the ranking server scores.

The code X published for its For You feed shows this shape, as of October 2026.
It assembles each request from several sources, ranks with one model, filters,
and records what it served[^x].

**Latency budget.** Split the 200 ms before building, so each step knows its
share. These are targets of the exercise:

| Step                                                    | Budget |
| ------------------------------------------------------- | ------ |
| Read the request and the user                           | 15 ms  |
| User features                                           | 15 ms  |
| Candidate sources, in parallel                          | 40 ms  |
| Filtering                                               | 5 ms   |
| Video features, from memory                             | 10 ms  |
| Ranking                                                 | 40 ms  |
| Rules and response                                      | 5 ms   |
| Saving the 10 seen IDs, before the response             | 10 ms  |
| Spare, for [slow cases](../reliability/tail-latency.md) | 60 ms  |

Each source gets a
[deadline](../reliability/timeouts-and-retries.md#deadline-propagation), the
longest the server will wait, and the page is built without a source that misses
it.

**Features have different ages.** Use the slowest kind that is good enough,
because fresher ones cost more:

| Age          | Example                    | How it is computed                                           |
| ------------ | -------------------------- | ------------------------------------------------------------ |
| A day        | Favorite topics            | A batch job                                                  |
| Seconds      | The last 50 videos watched | The stream processor updates the user store as events arrive |
| This request | Time of day, connection    | Read from the request                                        |

Videos need freshness too: features, vector, and index entry within the hour.

- **Good at:** reacting within the session and reaching new videos.
- **Costs:** an index, the jobs that keep features fresh, and ranking servers to
  run. Features computed differently for training and serving silently hurt
  results
  ([training-serving skew](../../ai-engineering/machine-learning-systems/ml-in-production.md#the-same-features-twice)).
- **Breaks when:** a part on the request path is slow or down, or traffic
  outgrows the ranking servers.

> [!NOTE]
> As of December 2026, the funnel is changing. A _generative recommender_ reads
> the user's history in order and writes out the next items itself. Kuaishou's
> authors report that one such model, OneRec, got 1.68% more watch time than
> their staged system, in a test on 1% of traffic[^onerec]. LinkedIn reported
> one model-based retrieval in place of several sources, followed by a ranker
> that reads the history in order[^li]. These are the builders' own accounts.

## Comparison

| Requirement                  | 1. Popular by segment | 2. Nightly personal lists  | 3. At request time                   |
| ---------------------------- | --------------------- | -------------------------- | ------------------------------------ |
| Personal to the user         | No, only the segment  | Yes, as of last night      | Yes, as of seconds ago               |
| Next page reflects this page | No                    | No                         | Yes                                  |
| New video within one hour    | Only by reserved slot | Only by reserved slot      | Yes, with the upload job             |
| Removed within one minute    | Yes, by the filter    | Yes, by the filter         | Yes, by the filter                   |
| 200 ms                       | Easily                | Easily                     | Yes, with the budget and deadlines   |
| New user                     | Served                | Needs Solution 1           | Served by the popular source         |
| Never empty                  | List can run out      | Falls back to Solution 1   | Has the most fallbacks to build      |
| Model work                   | None                  | About 35 cores for 4 hours | About 69 busy cores at peak, ranking |
| Parts to run                 | Job, cache, log       | Plus training, store       | Plus index, stream jobs, rankers     |

## Recommendation

**Pick Solution 3.** The next page must reflect this one, and work done the
night before cannot. A video uploaded after that work also gets no personal
ranking until the next night. Compute cost does not decide it, since ranking
needs only tens of cores here.

**At the peak,** 69 busy cores is an average, so run about twice that. Under a
larger surge, rank 250 candidates instead of 500, which halves the ranking work.
Past that, serve the popular list from memory, which costs almost nothing.

**Build it in order.** Start with popular lists and logging, which stay on as
the fallback. Add personal lists once there is enough data to train on. Move
ranking, then retrieval, to request time when experiments show that freshness
pays.

**Choose differently when:**

- **Interests and catalog move slowly,** as in a furniture shop or a course
  library. Solution 2 is enough, with a request-time filter for sold-out items.
- **The product is new,** with little behavior to learn from. Use Solution 1,
  and log from the first day.
- **The catalog holds 2,000 items.** Skip retrieval and rank them all. One
  request costs 40 ms of one core, and our peak would need about 280 busy cores,
  which may be cheaper than building retrieval.

### What every solution needs

**New users and new videos.** A model has nothing to learn from when there is no
behavior, which is the
[_cold-start problem_](../../ai-engineering/machine-learning-systems/recommender-systems.md#new-users-and-new-items).
A new user gets popular videos across several topics, and the first swipes feed
the "recently liked" source. A new video is described by its caption, sound, and
creator. It must also be shown, or it never earns behavior. If each gets 500
trial views, that is 100 million a day, or 5% of all views: one slot in 20. The
rules reserve that slot, because the ranking model knows little about a new
video and would seldom place it.

**Feedback loops.** If the feed rarely shows a user cooking videos, it gets no
evidence that they like them, so it keeps not showing them. This is a
[_feedback loop_](../../ai-engineering/machine-learning-systems/recommender-systems.md#loops-and-exploration).
In simulations, Chaney and colleagues found such loops made users' choices more
alike without making them better off[^chaney]. Simulations show what can happen,
not how often it does.

**Exploration** means showing some videos the model is unsure about. Fill the
trial slots at random from the videos that still need views and pass the
filters. Record each pick's chance of being chosen. Logs of random choices also
let you test a new selection method on past data[^linucb].

**Position** causes a second loop, since the first video is watched because it
is first. Give the position to the model during training, and set it to one
fixed value when scoring[^rules].

**Logging.** Write one record per video shown, called an _impression_. It holds
the request, user, video, position, source, model version, scores, and **the
feature values the model read**. Joining tables later gives different values,
because the tables changed in between. Google's published advice is to save the
serving features and train on them[^rules]. If that is too much, it says to save
a small share and check that training and serving agree. The app reports what
reached the screen, under the same request ID. A video sent but never seen is
not a "no". Accept reports only for IDs the server sent to that user, so a
script cannot invent views of any video.

**Online experiments.** Testing on past data is cheap, but it cannot show how
users react to videos the old system never showed. YouTube reported that live
results do not always agree with it[^yt]. So run an _A/B test_: split users at
random by hashing the user ID, and give one group the new model with an
[experiment flag](../../software-engineering/delivery/feature-flags.md#four-kinds-of-flag).
Decide first on:

- a **goal metric**, such as days per week that a user returns
- **guardrails** that must not worsen, such as reports and page latency
- a duration of at least one full week

Then check the split. Suppose a 50/50 test ends with 501,500 users against
498,500. A chi-square test, a standard check of counts, says a fair split gives
a gap this large or larger about 0.27% of the time. This _sample ratio mismatch_
suggests lost users or logs, so find the cause before reading other
results[^srm].

## Failure modes

The feed server steps down to a simpler answer, called a
[fallback](../reliability/circuit-breaker.md#when-the-breaker-is-open).

| What fails                         | What the user gets                                      |
| ---------------------------------- | ------------------------------------------------------- |
| One candidate source               | A page from the other sources                           |
| User store                         | The segment popular list, possibly with repeats         |
| Ranking model                      | Candidates in a simple order, or a stored personal list |
| Retrieval, or the whole model path | The popular list, also kept in each server's memory     |
| Stream processor or event log      | A normal page from older features                       |
| Feed server, in mid-request        | The app retries, and another server builds a page       |

A retried or doubled request may build a different page, so the app drops videos
it already holds. The app also keeps the user's blocked creators, because the
server cannot filter them while the user store is down. If a server cannot
refresh the removed list, it keeps the old one and raises an alarm. The video
player should then refuse removed videos too.

- **Time out early.** A [circuit breaker](../reliability/circuit-breaker.md)
  stops calls to a failing ranker, so requests do not queue behind it.
- **Test the fallback** with a trickle of real traffic, and watch what share of
  pages use it. Health checks stay green while everyone gets popular videos.
- **A bad model is not an outage** to the servers. Watch skips and watch time,
  and keep the previous model ready.
- **Stale features fail silently.** Alert on the age of the newest value.

## In an interview

**Open with:** How large is the catalog? How fast must the feed react to
behavior and new items? What counts as a good recommendation?

**Then** show why scoring everything fails, draw the funnel, and say how fresh
each feature is. Cover new users and items, the log, exploration, the A/B test,
and the fallback.

**Say it in one breath:** "I can't score ten million videos per request, so
cheap sources propose 500. One model ranks them, and rules build the page. I log
what I showed with the features I used, keep slots for exploration, and fall
back to popular videos."

**Expect these follow-ups:**

- _Why several sources?_ Each misses something, and losing one only thins the
  page.
- _Why not rank by likes?_ Many viewers never press like, while watching is
  recorded for everyone.
- _Past-data results improved but the A/B test did not. Why?_ The data holds
  only what the old system showed. Also check for skew.

## Self-check

<details>
<summary>Why can a two-tower model search millions of videos when the ranking model cannot?</summary>

It computes user and video separately, so video vectors are ready in advance.
The ranking model reads both together, so it must run once per pair.

</details>

<details>
<summary>The catalog grows from 10 million to 1 billion. What changes?</summary>

Ranking cost does not, since it still scores 500. The vectors grow to 512 GB, so
the index is split across machines. Video features reach 1 TB, so ranking
servers can no longer each hold them all.

</details>

<details>
<summary>Why log feature values instead of joining tables at training time?</summary>

The tables have changed by then. A view count taken tonight includes views after
the decision, so the model learns from the future and meets other values when
serving.

</details>

<details>
<summary>A test shows more watch time, but the groups are 501,500 and 498,500. Do you ship?</summary>

Not yet. A fair split rarely gives that gap, so one side is probably losing
users or logs, maybe the users the new model served worst.

</details>

## Related

- [Recommender Systems](../../ai-engineering/machine-learning-systems/recommender-systems.md)
  — how the candidate and ranking models learn.
- [Running Machine Learning in Production](../../ai-engineering/machine-learning-systems/ml-in-production.md)
  — features, skew, releases, and stale models.
- [Vector Search](../data-and-storage/vector-search.md) — the index behind the
  two-tower source.
- [Design a News Feed](./news-feed.md) — the feed where follows choose.
- [Circuit Breaker](../reliability/circuit-breaker.md) — stopping calls to a
  failing ranker.

## Sources

[^yt]:
    Covington, Adams, Sargin. "Deep Neural Networks for YouTube
    Recommendations." RecSys, 2016.
    <https://research.google.com/pubs/archive/45530.pdf>

[^ig]:
    Vorotilov, Shugaepov. "Scaling the Instagram Explore recommendations
    system." Engineering at Meta, 2023.
    <https://engineering.fb.com/2023/08/09/ml-applications/scaling-instagram-explore-recommendations-system/>

[^x]:
    xAI. "X For You Feed Algorithm." Repository README, with updates to
    October 2026. Accessed December 2026.
    <https://github.com/xai-org/x-algorithm>

[^onerec]:
    Deng et al. "OneRec: Unifying Retrieve and Rank with Generative Recommender
    and Iterative Preference Alignment." arXiv, 2025.
    <https://arxiv.org/abs/2502.18965>

[^li]:
    Danchev. "Engineering the next generation of LinkedIn's Feed." LinkedIn
    Engineering Blog, 2026.
    <https://www.linkedin.com/blog/engineering/feed/engineering-the-next-generation-of-linkedins-feed>

[^chaney]:
    Chaney, Stewart, Engelhardt. "How Algorithmic Confounding in Recommendation
    Systems Increases Homogeneity and Decreases Utility." RecSys, 2018.
    <https://arxiv.org/pdf/1710.11214>

[^linucb]:
    Li, Chu, Langford, Schapire. "A Contextual-Bandit Approach to Personalized
    News Article Recommendation." WWW, 2010. <https://arxiv.org/pdf/1003.0146>

[^rules]:
    Zinkevich. "Rules of Machine Learning: Best Practices for ML Engineering."
    Rules 29 and 36. Google for Developers. Accessed December 2026.
    <https://developers.google.com/machine-learning/guides/rules-of-ml>

[^srm]:
    Fabijan et al. "Diagnosing Sample Ratio Mismatch in Online Controlled
    Experiments: A Taxonomy and Rules of Thumb for Practitioners." KDD, 2019.
    <https://exp-platform.com/Documents/2019_KDDFabijanGupchupFuptaOmhoverVermeerDmitriev.pdf>
