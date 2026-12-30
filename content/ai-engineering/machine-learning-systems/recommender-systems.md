---
title: Recommender Systems
summary:
  How a product picks a few items out of millions for each person, by learning
  from behavior that its own earlier picks helped to shape.
type: concept
status: reviewed
tags: [machine-learning, recommendation, retrieval, evaluation]
last-verified: 2026-12-30
aliases: [recommendation system, recommendation engine, recsys]
terms:
  Candidate generation: "#from-millions-to-ten"
  Collaborative filtering: "#learning-from-behavior"
  Two-tower model: "#learning-from-behavior"
  Learning to rank: "#ranking"
  Cold-start problem: "#new-users-and-new-items"
  Feedback loop (recommendations): "#loops-and-exploration"
  Exploration and exploitation: "#loops-and-exploration"
  Offline evaluation: "#measuring-it"
requires:
  - ./ml-in-production.md
---

# Recommender Systems

## TL;DR

- A recommender works as a funnel. A cheap step picks hundreds of candidates
  from millions of items, a costly model ranks them, and rules shape the final
  list.
- It learns mostly from behavior such as clicks and watch time. That evidence is
  indirect, and it never says clearly that someone dislikes an item.
- The system trains on reactions to what it showed. Without deliberate
  **exploration**, a good item that had a bad start may never be shown again.
- Tune a simple baseline well before you trust a complex model. Decide with a
  live experiment, because offline scores can rank models in the wrong order.

## Why it matters

A video site may hold millions of videos, and a phone screen shows a few of
them. Something has to choose, separately for each person, while the page loads.
A list of the most popular items is the cheap answer, but it shows everyone the
same things.

A _recommender system_ predicts which items a particular person is likely to
want, whether they are videos, products, posts, or jobs. It learns from data, so
[running machine learning in production](./ml-in-production.md) applies to it in
full. It also has an unusual problem, which is that its output decides what its
next training data will contain.

## How it works

### From millions to ten

A model that is accurate enough to order a final list is usually too slow to
score millions of items for every request. If a site has 5 million videos and
the model needs 0.1 ms for each, one page takes 500 seconds. For 300 videos, it
takes 30 ms. So the work is split into stages, each looking harder at fewer
items.

1. **Candidate generation** (also called _retrieval_) picks a few hundred items
   that might fit. It must be very cheap per item.
2. **Ranking** scores only those candidates, with many more clues about each
   one.
3. **Final rules** turn the scores into a list. They drop items already seen or
   not allowed, and they stop one topic from filling the screen.

```mermaid
flowchart TD
    accTitle: The recommendation funnel
    accDescr: Millions of items pass through candidate generation, which keeps hundreds, then ranking, which orders them, then final rules, which produce the short list a person sees. Reactions to the list become new training data.
    A["All items: millions"] --> B["Candidate generation"]
    B -->|"hundreds"| C["Ranking"]
    C -->|"scored"| D["Final rules"]
    D -->|"about ten"| E["Screen"]
    E -->|"reactions"| F["Training data"]
    F -.-> B
    F -.-> C
```

_Figure: Each stage sees fewer items and spends more on each. The dotted arrows
close a loop, because training data comes from what was shown._

YouTube described this shape in 2016, with one neural network that narrowed
millions of videos to hundreds and a second that ranked them. The ranker can
also merge candidates from other generators[^yt]. The same split drives
[two-stage retrieval](../retrieval/reranking.md) in text search.

The last stage exists because a ranker usually scores each item on its own.
Similar videos get similar scores, so the top of the list can be five versions
of the same thing. A group at YouTube added a model that prefers sets of
different items, and reported higher user satisfaction in live tests[^dpp].
Simpler systems use a rule, such as "at most two items from one creator".

### Learning from behavior

**Collaborative filtering** predicts what you will like from the behavior of
people who behaved like you. It needs no description of the items, only a record
of who did what[^hu]. That record is a huge table with a row per user, a column
per item, and almost every cell empty.

**Matrix factorization** fills the empty cells by giving each user and each item
a short list of numbers, called _factors_. The predicted score is the _dot
product_ of the two lists: multiply them position by position and add the
results. Here is a tiny case, where ratings run from 1 to 5, the average is 3,
and the factors are given.

| Who or what | Factor 1 | Factor 2 | Predicted rating for Ana |
| ----------- | -------- | -------- | ------------------------ |
| Ana         | 2.0      | 0.0      |                          |
| Heist       | 0.9      | 0.1      | 3 + 2.0×0.9 + 0 = 4.8    |
| Picnic      | −0.9     | 0.2      | 3 − 2.0×0.9 + 0 = 1.2    |

Factor 1 happens to behave like "action against romance" here. Nobody defines
these meanings. The system starts with arbitrary factors and adjusts them until
the dot products match the known cells. A penalty on large values stops the
factors from memorizing single ratings[^hu].

```figure
name: taste-table
alt:
  A table of five viewers and four films. Some cells hold ratings, the others
  hold predictions. Changing one rating refits two factors per viewer and film
  and updates the predictions.
guide:
  - "**A bold number in a filled box** is a rating that a viewer gave."
  - "**A number with ~ in a dashed box** is a prediction: the average rating plus
    the dot product of two factors, kept between 1 and 5."
  - "**The two small signed numbers** under each name are its factors."
  - "**A heavy outline** marks a prediction that the last change moved by 0.2
    stars or more."
  - "This is a toy with five viewers. The fit is recomputed from the same start
    after every change."
  - "Give Eve a 5 for Heist. Watch her prediction for Chase rise, although she
    never rated it."
```

_Figure: One rating from a new viewer changes her whole row, because people who
liked that film also rated others._

Eve starts with no ratings, so all her predictions are the average, 3.3. Give
her a 5 for Heist, and Chase rises to 4.3 while Wedding falls to 2.7. Ben is one
reason: he rated Heist 5, Chase 4, and Wedding 2. Now change her 5 to a 1. Chase
drops to 2.0, and Picnic climbs to 4.3.

**Implicit feedback** is what people do without being asked to judge, such as a
click or a finished video.
[Designing AI Features](../building-with-models/ai-interfaces.md#learning-from-use)
covers that signal in general. Recommenders depend on it because few people rate
things, and it behaves differently from ratings[^hu]:

- There is no clear "no". An unwatched show may be disliked, or never seen.
- It is noisy. A television can play to an empty room.
- The amount measures confidence more than liking. A film watched once may be
  loved more than a series watched weekly.

A well-known method therefore marks every cell as "interested" (1) or "not
observed" (0). Each cell gets a weight that grows with the amount of
activity[^hu]. So a heavily watched show counts for much more than an empty
cell, and an empty cell is weak evidence against.

A **two-tower model** replaces the looked-up factors with two neural networks.
One tower turns the user and the context (history, device, time) into a vector.
The other turns an item and its features (title, category, age) into a vector of
the same length. The score is their dot product. These vectors are
[embeddings](../retrieval/text-embeddings.md#from-text-to-a-vector), and the
design is the one that text retrieval calls a bi-encoder.

```mermaid
flowchart TD
    accTitle: A two-tower model
    accDescr: Item vectors are computed ahead of time and stored in an index. At request time the user tower makes one vector, and a nearest neighbor search returns the closest items.
    I["Items and features"] --> IT["Item tower"]
    IT -->|"ahead of time"| X["Vector index"]
    U["User and context"] --> UT["User tower"]
    UT -->|"per request"| X
    X --> C["Closest items"]
```

_Figure: The towers never mix before the final dot product, so item vectors can
be computed before anyone asks._

That separation is what makes retrieval fast. On the site with 5 million videos,
the item path has already run 5 million times when Ana opens the page. Her
request runs the user tower once and searches the index. A network that mixed
user and item from its first layer would have to run once per video while she
waits. Finding the items with the highest dot product is a
[nearest neighbor search](../../system-design/data-and-storage/vector-search.md),
which an index answers approximately without checking every item. YouTube
reported that its live results were not very sensitive to which search algorithm
it chose[^yt]. The price is that stored vectors age until the next build, and
features computed in two places invite
[training-serving skew](./ml-in-production.md#the-same-features-twice).

Training a two-tower model needs "wrong" items to push away from each user. A
cheap source is the other items in the same training batch. Popular items appear
in batches more often, so they are pushed down too hard. Google's correction
subtracts the logarithm of each item's sampling probability from its score
during training. In a live YouTube test, adding these candidates raised an
engagement metric by 0.37% with the correction and by 0.20% without it[^yi].

### Ranking

The ranker sees a few hundred candidates, so it can afford features that compare
this user with this item. Examples are "videos watched from this creator" and
"days since the last visit on this topic". YouTube found features about a user's
past actions on related items to be especially powerful[^yt].

**Learning to rank** means training a model so that its scores put items in a
good order, which matters more than any single score. The simplest way predicts
a probability for each item and sorts by it.
[Measuring a ranking](../retrieval/reranking.md#measuring-a-ranking) covers
metrics that reward the right order.

The hard part is choosing what to predict. A ranker trained only on clicks often
promotes clickbait. YouTube ranked by expected watch time for that reason[^yt].
Time spent is still not the same as satisfaction, so a ranker can predict
**several goals** and combine them.

A 2019 YouTube ranker predicted engagement, such as clicks and watching, and
satisfaction, such as likes and ratings. It combined the predictions by weighted
multiplication, with weights that people tuned by hand[^mmoe].

Picture two videos. A shocking thumbnail has a 20% chance of a click and a 2%
chance of a like, and a careful tutorial has 10% and 6%. Sorted by clicks, the
thumbnail wins. With equal weights the products are 0.2 × 0.02 = 0.004 and 0.1 ×
0.06 = 0.006, so the tutorial wins. Enough extra weight on clicks turns the
order around again. Those weights are a product decision about what the company
wants more of, and no model can make it for you.

**Position bias** is the second trap. People click the first item more because
it is first. Two equally good videos may get 10 clicks per 100 views in the top
slot and 4 in the sixth. If you train on raw clicks, the model learns that
whatever the old system put on top is good, so the first video stays there.

The 2019 ranker added a small side network that sees sources of bias, such as
the position combined with the device, and its output is added during training.
When the model answers real requests, the position is left out, so the main
network's score has less of that effect in it. In a live test, this raised an
engagement metric by 0.24%[^mmoe].

### New users and new items

Collaborative filtering knows an item only through the people who touched it. A
new item has none, and a new user has an empty row. This is the **cold-start
problem**[^hu]. In the figure above, Eve gets the average for every film until
she rates one.

The usual remedies give the model something besides history:

- **Item features**, such as a video's channel and topics, help a two-tower
  model place an item that has little history[^yi].
- **Context**, such as region and device, describes a new user a little[^yt].
- **Asking** for three interests at sign-up trades effort for some first data.
- **Deliberate trials** show a new item to some people and learn from them.

Freshness needs help too, because a model trained on the past favors old items.
YouTube fed the age of each training example to its model, and set it to zero
when answering requests[^yt].

### Loops and exploration

The **feedback loop** of a recommender works like this. The system shows some
items, people can only react to what they see, and the next model trains on
those reactions. An item that is never shown collects no evidence, so it stays
unshown.

Popular items have the most chances to gain from this loop. _Popularity bias_ is
the tendency to recommend them even more than people's interests justify, which
leaves the long tail of other items with little data. A simulation study found
that training on data already shaped by recommendations made users' choices more
alike, without making the recommendations more useful[^chaney]. It is a
simulation, so it shows that the effect can happen and not how large it is on
any real site.

**Exploration and exploitation** name the two things a system can do with one
slot. To _exploit_ is to show what looks best now. To _explore_ is to show
something uncertain, to learn about it. A method that manages this trade is
called a _bandit_, after slot machines with unknown payouts.

- **Epsilon-greedy** shows a random item with a small probability ε, and the
  current favorite otherwise. It is easy, and it wastes trials on items already
  known to be bad.
- **Optimism under uncertainty** adds a bonus to items with little data, so they
  get tried until the doubt is gone. LinUCB does this with features of the user
  and the article. In a replay of logged Yahoo! news traffic, it got 12.5% more
  clicks than a bandit without them[^linucb].

Exploration has a second payoff. Clicks on items chosen uniformly at random form
a fair record. With it, you can judge a new rule for picking items offline,
without the old system's choices baked in[^linucb]. So log whether each item was
explored, and with what probability.

### Measuring it

**Offline evaluation** replays history. You hide each user's latest actions,
train on the rest, and check whether the model's list contains what the user did
next. _Recall at 10_, for example, is the share of hidden items that appear in
the top ten. Split the history by time, or the model learns from actions that
happened after the ones it predicts.

The weakness is that history was produced by some other list. An item the user
would have loved, but never saw, counts as a miss. A live test on the Swiss news
site swissinfo.ch showed how far this can go[^garcin]. It found three things:

- Offline, recommending the most popular stories beat the other methods.
- Live, it had the lowest click-through rate.
- Many clicks it did get replaced reading that would have happened anyway. About
  three quarters of them did not increase readership.

That is one news site, studied from 2013, where visits were anonymous, so do not
assume the same order elsewhere. YouTube also wrote that live results do not
always agree with offline ones, and used live tests to decide[^yt].

A live test is an
[A/B experiment](../../software-engineering/delivery/feature-flags.md#ab-experiments):
some users get the new system, the rest keep the old one. Measure what you care
about over weeks, such as return visits, next to clicks. A change can raise
clicks this week and drive people away next month.

## Trade-offs

Each family below buys accuracy with data, machinery, or both.

| Approach               | Needs                        | Good at                       | Weak at                                 |
| ---------------------- | ---------------------------- | ----------------------------- | --------------------------------------- |
| Most popular           | Counts                       | New users, a first launch     | Personal taste                          |
| Item-to-item neighbors | Which items occur together   | "More like this", explainable | New items                               |
| Matrix factorization   | A user by item table         | Personal taste at low cost    | New users and items, context            |
| Two-tower              | Features and a vector index  | Retrieval over huge catalogs  | Fine interactions between user and item |
| Sequence or generative | Long histories, much compute | Using the order of actions    | Cost, and proof that it helps           |

Start at the top of the table and move down when a live test says the gain pays
for the upkeep. Baselines are strong here. A 2019 study looked at 18 neural
methods from leading conferences and could reproduce only 7 with reasonable
effort. Simple methods, such as nearest neighbors, often beat 6 of those 7. The
seventh beat those baselines, but did not consistently beat a well-tuned linear
model[^dacrema].

The problem did not end there. A study at NeurIPS 2026 tested a simple rule that
trains no model of its own. It starts from a user's last one or two items, and
ranks items that others chose soon after by how similar their descriptions are.
It matched or beat many recent models on popular benchmarks, and stayed
competitive on 10 of 14 datasets. When the signals it relies on were weaker,
more complex models could show clearer benefits[^han].

The newest direction replaces the funnel's stages with one _generative_ model.
In Kuaishou's OneRec (2025), the model writes out the next video's identifier
token by token, much as a language model writes text. Each identifier is a short
code built from the video's content and behavior. The team reported that it
served about 25% of requests in its two main apps, in place of cached results.
In a live test, time spent in those apps rose by 0.54% and 1.24%. Against a
funnel with that cache turned off, the gains were 0.20% and 0.55%. A second
model picked among the outputs, and without it the gains were only 0.01% and
0.06%[^onerec]. That is the company's own claim about its own traffic. As of
December 2026 this is an active area, and for most products the funnel is likely
simpler to build and debug.

## Failure modes

The same items can fill more of the screen each week. So watch what share of
_impressions_, the times an item is shown, goes to the top 1% of items. Creators
can also learn what the ranker rewards, so expect them to game any single goal.

### The filter bubble

A _filter bubble_ is the worry that personalization shuts people inside a narrow
slice of content. The evidence is mixed, and it depends on what you measure.

- **MovieLens, a film site.** Lists from its collaborative filter grew slightly
  narrower over time. What people rated narrowed more slowly for those who
  followed the recommendations[^nguyen]. The two groups chose themselves.
- **Facebook and Instagram, 2020.** Researchers, some of them at Meta, moved
  consenting users to a time-ordered feed for three months. It changed what they
  saw and cut the time they spent. It did not significantly change polarization
  or political attitudes[^meta].
- **X, 2023.** For seven weeks, active US users got either a time-ordered or an
  algorithmic feed. Switching the algorithm on shifted some political opinions
  toward conservative positions. Switching it off had no comparable effect.
  Neither switch significantly changed hostility toward the other side[^x].

The Meta study has been challenged. Critics noted that Meta made emergency
ranking changes during the experiment to limit election misinformation. So the
usual feed in the comparison was not so usual, and part of the reported gap in
untrustworthy content may come from those changes. The authors agreed that the
feed had changed. They replied that this limits how far the results carry, but
does not make them invalid[^bagchi]. A 2026 correction also says that the data
treated Instagram posts with several pictures inconsistently. According to the
authors, the measured effects of the experiment are unchanged[^erratum].

The X authors suggest why the two directions differ. The algorithm led people to
follow conservative activist accounts, and they kept following them after it was
off[^x]. So a ranking system can matter, and effects differ between platforms
and questions. "Turn it off" is also not a clean test of harm.

## Worked example

**The situation.** A news app has one "read next" slot and ten candidate
articles. Each article has a fixed chance of being clicked: one at 10%, the
others between 2% and 7%, for an average of 4.9%. Before you start, each article
has been shown 20 times. All of this is a given of the exercise, and the system
does not know the true rates. The goal is to get clicks without missing the good
article.

**Step 1 — Try pure exploitation.** Always show the article with the highest
observed click rate. It is the obvious rule, and it wastes nothing on purpose.

**Step 2 — Find the trap.** The 10% article has a `0.9^20`, about 12%, chance of
getting no click at all in its 20 first showings. It then looks like the worst
article. A greedy system never shows it again, so its estimate never changes.

**Step 3 — Add exploration.** Show a random article 10% of the time. A random
article earns 4.9% on average against 10% for the best one. So exploring costs
about 0.1 × 5.1 = 0.51 points of click rate once the best article is known.

**Step 4 — Compare over time.** The simulation runs both rules 2,000 times.

```chart
type: line
title: Average click rate so far, greedy against 10% exploration
subtitle: Mean of 2,000 simulated runs, ten articles
unit: "%"
labels: [500, 1000, 2000, 5000, 10000, 20000]
xLabel: Requests (steps are not evenly spaced)
zero: false
series:
  - name: Greedy
    values: [7.84, 8.08, 8.24, 8.38, 8.43, 8.47]
  - name: Explore 10%
    values: [7.6, 7.93, 8.23, 8.62, 8.89, 9.12]
source: Simulation, `scripts/experiments/recommender-systems.ts`.
```

_Figure: Exploring loses for the first two thousand requests and then wins,
because it escapes unlucky starts._

After 500 requests, exploring is behind by 7.84 − 7.6 = 0.24 points, which is
about one click in total. After 20,000 it is ahead by 9.12 − 8.47 = 0.65 points,
which is 130 clicks.

At the end, the greedy rule's favorite was the best article in 60.3% of runs.
With exploration it was 97.3%. Greedy fails more often than the 12% of Step 2,
because a start can be unlucky without being empty. With one click in 20
showings, the best article looks like 5%. A 7% article that keeps being shown
settles near 7%, so the best one may never get another turn.

**Step 5 — Plan what comes next.** A fixed 10% of random picks caps the rate at
0.9 × 10 + 0.1 × 4.9 = 9.49%. So lower ε once the estimates are firm. Store each
pick with the probability that the rule had of choosing it. You can then test
another rule on this log before users see it.

**What this did not solve.** Real click rates change as news ages, so old
evidence has to fade. A click is also a weak stand-in for a reader who is glad
they came. In one sentence: a small, logged share of random picks buys the
evidence that a greedy system can never collect.

## In an interview

Bring it up for any "feed", "you may also like", or "suggest" question. Start
with the funnel and the numbers: catalog size, requests per second, and the time
budget.

A short answer sounds like this:

> "I would retrieve a few hundred candidates with a two-tower model and a vector
> index, rank them on several goals, and apply rules for variety. I would log
> what was shown and its position, explore a little, and ship only after an A/B
> test."

Follow-ups to expect:

- **"Why not one big model over all items?"** It cannot score millions of items
  per request in the time budget, unless it generates identifiers, which has its
  own costs.
- **"Offline recall went up and clicks went down. Why?"** History came from the
  old system, the split may
  [leak the future](./ml-in-production.md#the-training-pipeline), or the model
  favors items people would have found anyway.
- **"Where do you start with no data?"** Most popular by context, with logging
  from day one.

A new item gets content features and a reserved share of trials. A feed design
also has to decide who builds each user's list and when, which
[Design a News Feed](../../system-design/interview-problems/news-feed.md#ranking-as-an-extension)
works through.

## Self-check

<details>
<summary>What is position bias, and what does one remedy do?</summary>

People click higher items more because of where they are. A side network learns
that effect in training, and serving leaves position out.

</details>

<details>
<summary>Why can the most popular list win offline and lose live?</summary>

History is full of popular items, so guessing them scores well. Live, people may
have found those items already, and the list adds little.

</details>

<details>
<summary>What does a greedy recommender fail to learn?</summary>

Anything about items it does not show. A good item with an unlucky start keeps a
low estimate forever.

</details>

## Related

- [Running Machine Learning in Production](./ml-in-production.md) — how the
  models here are trained, released, and kept fresh.
- [Vector Search](../../system-design/data-and-storage/vector-search.md) — the
  index that makes candidate generation fast.
- [Reranking](../retrieval/reranking.md) — the same two-stage idea in search,
  with ranking metrics.
- [Design a News Feed](../../system-design/interview-problems/news-feed.md) —
  the storage and delivery side of a feed.
- [Design a Recommendation Feed](../../system-design/interview-problems/recommendation-feed.md)
  — this funnel as a full system design.

## Sources

[^hu]:
    Yifan Hu, Yehuda Koren, and Chris Volinsky, "Collaborative Filtering for
    Implicit Feedback Datasets." IEEE ICDM, 2008.
    <http://yifanhu.net/PUB/cf.pdf>

[^yt]:
    Paul Covington, Jay Adams, and Emre Sargin, "Deep Neural Networks for
    YouTube Recommendations." ACM RecSys, 2016.
    <https://research.google.com/pubs/archive/45530.pdf>

[^yi]:
    Xinyang Yi and others, "Sampling-Bias-Corrected Neural Modeling for Large
    Corpus Item Recommendations." ACM RecSys, 2019.
    <https://storage.googleapis.com/gweb-research2023-media/pubtools/5716.pdf>

[^mmoe]:
    Zhe Zhao and others, "Recommending What Video to Watch Next: A Multitask
    Ranking System." ACM RecSys, 2019.
    <https://daiwk.github.io/assets/youtube-multitask.pdf>

[^dpp]:
    Mark Wilhelm and others, "Practical Diversified Recommendations on YouTube
    with Determinantal Point Processes." ACM CIKM, 2018.
    <https://jgillenw.com/cikm2018.pdf>

[^onerec]:
    OneRec Team, "OneRec Technical Report." arXiv, 2025.
    <https://arxiv.org/pdf/2506.13695>

[^dacrema]:
    Maurizio Ferrari Dacrema, Paolo Cremonesi, and Dietmar Jannach, "Are We
    Really Making Much Progress? A Worrying Analysis of Recent Neural
    Recommendation Approaches." ACM RecSys, 2019.
    <https://arxiv.org/pdf/1907.06902>

[^han]:
    Haoyu Han and others, "An Embarrassingly Simple Graph Heuristic Reveals
    Shortcut-Solvable Benchmarks for Sequential Recommendation." NeurIPS, 2026.
    <https://arxiv.org/pdf/2605.07125>

[^linucb]:
    Lihong Li, Wei Chu, John Langford, and Robert E. Schapire, "A
    Contextual-Bandit Approach to Personalized News Article Recommendation."
    WWW, 2010. <https://arxiv.org/pdf/1003.0146>

[^chaney]:
    Allison J. B. Chaney, Brandon M. Stewart, and Barbara E. Engelhardt, "How
    Algorithmic Confounding in Recommendation Systems Increases Homogeneity and
    Decreases Utility." ACM RecSys, 2018. <https://arxiv.org/pdf/1710.11214>

[^garcin]:
    Florent Garcin and others, "Offline and Online Evaluation of News
    Recommender Systems at swissinfo.ch." ACM RecSys, 2014.
    <https://infoscience.epfl.ch/bitstreams/01548da3-c7dd-4714-b6b1-4d1517b58334/download>

[^nguyen]:
    Tien T. Nguyen and others, "Exploring the Filter Bubble: The Effect of Using
    Recommender Systems on Content Diversity." WWW, 2014.
    <https://archives.iw3c2.org/www2014/proceedings/proceedings/p677.pdf>

[^meta]:
    Andrew M. Guess and others, "How Do Social Media Feed Algorithms Affect
    Attitudes and Behavior in an Election Campaign?" Science, 2023.
    <https://pubmed.ncbi.nlm.nih.gov/37498999/>

[^bagchi]:
    Chhandak Bagchi and others, "Social media algorithms can curb
    misinformation, but do they?" arXiv, 2024.
    <https://arxiv.org/pdf/2409.18393>. The authors' reply, as summarized by
    AAAS, 2024: <https://www.eurekalert.org/news-releases/1058833>

[^erratum]:
    "Erratum for the Research Article 'How do social media feed algorithms
    affect attitudes and behavior in an election campaign?'" Science, 2026.
    Abstract at
    <https://www.ebsco.com/articles/law/064f53e7-bcf7-5484-a682-1d431c6fe265/erratum-for-the-research-article-how-do-social-media-feed-algorithms-affect-attitudes-and-behavior-in-an-election-campaign>

[^x]:
    Germain Gauthier, Roland Hodler, Philine Widmer, and Ekaterina Zhuravskaya,
    "The Political Effects of X's Feed Algorithm." Nature, 2026.
    <https://pubmed.ncbi.nlm.nih.gov/41708846/>
