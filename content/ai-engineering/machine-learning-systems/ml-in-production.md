---
title: Running Machine Learning in Production
summary:
  A model learns its behavior from data, so the data, the training run, and the
  live predictions all need versions, tests, and monitoring, as code does.
type: concept
status: reviewed
tags: [machine-learning, deployment, observability]
last-verified: 2026-12-30
aliases: [MLOps, machine learning operations]
terms:
  Label (machine learning): "#a-model-is-trained-not-written"
  Feature (machine learning): "#a-model-is-trained-not-written"
  Data leakage: "#the-training-pipeline"
  Point-in-time join: "#the-training-pipeline"
  Training-serving skew: "#the-same-features-twice"
  Feature store: "#the-same-features-twice"
  Shadow deployment: "#releasing-a-model"
  Model registry: "#releasing-a-model"
  Data drift: "#going-stale"
  Concept drift: "#going-stale"
---

# Running Machine Learning in Production

## TL;DR

- A _model_ is a function that is fitted to past examples instead of written by
  hand. Its behavior changes when the data changes, even if no code does.
- Build each training row from what was known **at the moment of prediction**.
  Otherwise the test score can be excellent and the live results poor.
- Compute features the same way in training and in serving, or log the served
  values and train on the log.
- Release a model like risky code: check it, run it beside the old one, expose
  it to a few users, and keep a way back.
- A model goes stale. The true answers often arrive late, so you watch inputs
  and outputs first and accuracy later.

## Why it matters

Suppose a team wants to know which subscribers will cancel next month. They
train a model, and it is right for 97 of every 100 customers in the test data.
After launch it is right for 63. A rule that always says "stays" gets 61.

Nothing crashed, and no test of the code failed. The training data held a value
that nobody could have known at the time of the prediction, so the model learned
to read the answer. These numbers come from a toy simulation with the leak built
in on purpose, which you can operate [below](#the-training-pipeline).

Ordinary software does what its code says. A model does what its data taught it,
so a change in the data is a change in behavior. Google engineers described this
in 2015 as a source of _hidden technical debt_[^debt], meaning maintenance cost
that builds up unnoticed
([technical debt](../../software-engineering/code-design/technical-debt.md) in
general). Their paper is an argument from experience, without measurements, and
it names risks such as these:

- **Changing anything changes everything.** Rescale one input and train again,
  and the model may weigh all the others differently.
- **Undeclared consumers.** Another team reads your scores, so your improvement
  can break their system.
- **Feedback loops.** The model shapes the data that trains its next version, as
  a [recommender](./recommender-systems.md#loops-and-exploration) does.

_Machine learning operations_, or MLOps, is the practice of keeping such a
system correct after launch.

## How it works

### A model is trained, not written

In ordinary code you write the rule: "if a payment fails twice, warn the user".
With machine learning you collect past cases and their outcomes, and a training
program searches for a rule that fits them.

Three words carry the rest:

- A _label_ is the outcome you want to predict: "this customer cancelled within
  30 days".
- A _feature_ is an input the model may use: "logins in the last 14 days", or
  "plan price".
- A _row_, also called an example, is one case: the features at one moment, and
  the label that followed.

_Training_ fits the model to the rows. _Serving_ uses the fitted model on a new
case whose label nobody knows yet. The model can be a single threshold or a
large neural network, and the problems below apply to both. Many models answer
with a _score_, such as 0.83 for "likely to cancel", and a threshold turns the
score into yes or no.

To judge a model, you hold back some rows, the _test set_, and count how often
the model is right on them. That share is its _accuracy_. It is an estimate of
live behavior only if the test rows resemble what the model will meet.

```mermaid
flowchart TD
    accTitle: The life of a model
    accDescr: Logged data becomes training rows, training produces a model, checks and a release put it into service, and its predictions and their outcomes feed the next training run.
    A[Raw data and events] --> B[Training rows]
    B --> C[Training run]
    C --> D[Checks and registry]
    D --> E[Serving]
    E --> F[Predictions logged]
    F --> G[Labels arrive later]
    G --> B
```

_Figure: The system is a loop, so a mistake in what gets logged returns as a
mistake in the next model._

The slow arrow is the one to the labels. If the label is "cancelled within 30
days", the newest complete rows describe customers as they were 30 days ago.

### The training pipeline

The _pipeline_ is the chain of programs that turns raw data into a model. It is
usually a [batch job](../../system-design/data-and-storage/batch-processing.md)
that reads tables or a
[data lake](../../system-design/data-and-storage/data-lakes.md), builds rows,
trains, and evaluates. It does two things that are easy to get wrong.

**It splits by time.** A common habit is to shuffle all rows and keep a random
part for testing. When the model will predict the future, this lets it train on
March and be tested on February. So you train on older rows and test on newer
ones, as the model will be used.

**It avoids leakage.** _Data leakage_ is information in training or testing that
the model will not have in real use. The test score then describes a model that
cannot exist. Kapoor and Narayanan collected earlier reviews that had found
leakage. Those reviews covered 17 fields of science and 294 affected
papers[^kapoor]. That count is about research papers, not company systems. Their
list of forms includes these:

- the test set contains data older than the training set,
- the same person or item appears on both sides of the split,
- a feature is a stand-in for the label,
- a preparation step, such as filling missing values, was computed over training
  and test rows together.

The third form often enters through a join. On Monday 2 March, Joana has 3
logins in the last 14 days. She cancels on 20 March. In June you build the
training rows, and you attach her logins from a table that holds **today's**
values. It says 0, because she left. Her row now reads "0 logins, cancelled",
and the model learns that zero means a cancellation. But on the Monday when it
would have to warn you, a customer like Joana still shows 3.

A _point-in-time join_ attaches to each row the latest value that was already
known at that row's time. It needs a history of values, each with its
timestamps, instead of one current value per customer.

```ts
type Value = { customer: string; at: number; savedAt: number; logins: number };

function asOf(history: Value[], customer: string, time: number) {
  return history
    .filter(v => v.customer === customer && v.at < time && v.savedAt < time)
    .toSorted((a, b) => b.at - a.at || b.savedAt - a.savedAt)[0];
}
```

The code needs two timestamps because of
[late data](../../system-design/data-and-storage/stream-processing.md#event-time-and-processing-time):
`at` is the time a value describes, and `savedAt` is the time when serving could
first read it. A value that was _backfilled_ (filled in afterwards) or corrected
last week describes the past, but no live prediction saw it then. If Joana's
count for 1 March was saved that day as 3 and corrected to 5 on 10 March, `asOf`
returns 3 for 2 March. A filter on `at` alone would return 5. The Feast
documentation says its join filters only on the first kind of timestamp by
default. It offers a flag that also filters on the time a row was created, which
some of its data stores do not support yet[^feast].

```figure
name: leaky-join
alt:
  A table of six training rows with each feature value on the event day and
  today, and bars that compare the test score, the live score, and the score of
  always predicting that the customer stays. Joining today's logins raises the
  test score to 97 percent while the live score falls to 63 percent.
guide:
  - "**Each table row** is one past customer. The two number columns are the same
    feature, read on the day of the prediction and read today."
  - "**The boxed column** is the one the join puts into the training rows. The
    faded column is ignored."
  - "**Test score** is the accuracy on a later month, built with the same join.
    **Live score** is the next month, with the values that exist at prediction
    time."
  - "**Always “stays”** never predicts a cancellation. A useful model beats it."
  - "This is a simulation with one feature and one threshold, not real customers.
    It sets today's logins to 0 for every customer who cancelled, so the leak
    here is about as strong as a leak can be."
  - "Switch the join to the value at event time, then pick the plan price, which
    never changes, and compare the two joins again."
```

_Figure: Joining today's logins makes the test score excellent and the model
almost useless, and only a feature that changes over time can do this._

Customer 1 is Joana's case: 3 on the event day, 0 today, cancelled. The figure
opens on today's join, with 97% on the test and 63% live. Switch to the value at
event time. The test score falls to 71%, but the live score rises to 68%. The
model with the worse test score is the better one.

A very high score is a reason to look for leakage before you celebrate. Check
which feature the model relies on most, and ask when its value was written.

### The same features twice

Training computes features for millions of past rows at once. Serving computes
them for one request, often in another program, in milliseconds. When the two
disagree for the same case, you have _training-serving skew_. The model then
receives inputs unlike the ones it learned from, and nothing raises an error.
Google's Rules of ML uses the term more widely, for any difference in
performance between training and serving, whatever its cause[^rules].

Skew can come from two definitions that drift apart[^mltest], such as "the last
14 days" and "the last two calendar weeks". Omar logs in on 9, 10, 11, 16, and
17 March, and the model scores him on Wednesday 18 March. Training would count 5
logins in the last 14 days. Serving counts the last two full calendar weeks,
which end on Sunday 15 March, and finds 3. If the model flags 4 logins or fewer,
it now flags him by mistake.

Skew can also come from a table that changes between training and
serving[^rules]. Google's paper on testing ML systems calls the skew check
perhaps the most important and least implemented test[^mltest].

Three defenses work, and they combine:

1. **Log at serving.** Save the feature values that each prediction used, and
   build training rows from that log. Google's Rules of ML recommends this, even
   if only for a sample of requests[^rules].
2. **Share the code.** Run one function for a feature in both places[^rules].
3. **Compare.** For a sample of requests, compute the value both ways and count
   the differences[^mltest].

A _feature store_ is a system that manages features for both uses. You define a
feature once. The store keeps its history for training, does the point-in-time
join, and serves the latest value to live requests. Feast is one
example[^feast], and Databricks builds one into its platform[^databricks].

A store does not remove skew by itself. For example, Databricks documents that a
_lookback window_, a maximum age for a value, applies to training and batch
scoring. Online scoring always takes the latest value[^databricks]. So a value
that training treated as missing can reach the live model.

As a rule of thumb, one batch model needs only a table with a row per entity and
date. A store starts to pay for its operation when several models share
features, or need fresh ones live.

### Batch or online

A prediction can be made before anyone asks for it, or at the moment of the
request.

| Question                   | Batch (precomputed)               | Online (live)                       |
| -------------------------- | --------------------------------- | ----------------------------------- |
| When does the model run?   | On a schedule, for every customer | On each request                     |
| What does a request do?    | Reads one stored row              | Fetches features, then runs a model |
| How old is the answer?     | Up to one schedule period         | As old as the features it reads     |
| What if the model is down? | The last results remain           | You need a fallback answer          |

Choose batch when the answer changes slowly and the set of cases is known, such
as a nightly list of customers at risk. Choose online when the input appears
only with the request, such as a search query or a card payment. A mix is
common: a job precomputes the slow features, and the live model adds the fresh
ones.

### Releasing a model

A trained model is a file, and you need versions of three things to explain it.
They are the **code**, the **data** it learned from, and the **model** itself
with its settings and test results. For the data, keep a snapshot or a query
that returns the same rows again.

A _model registry_ is the catalog that records these. It gives each model a
version number and links it to the run that produced it. MLflow's registry, for
example, also has movable names called _aliases_. Serving loads the version
named `champion`, and you promote or roll back by moving the name[^mlflow]. A
bucket with strict naming and a manifest file can do the same job for one small
team.

Before release, checks compare the new model with the current one. The ML Test
Score paper asks you to check important _slices_, meaning groups such as the
users of each country. A better total can hide a collapse in one group[^mltest].
Then the model meets live traffic in stages.

In a _shadow deployment_, the new model receives a copy of live requests, but
only the old model's answer is returned. You log the new answers and compare.
Amazon SageMaker, for instance, offers this to find errors and latency problems
before users are affected[^shadow]. Shadow mode cannot show how people react,
because nobody sees the new answers.

A
[canary release](../../system-design/operations/deployment-strategies.md#canary-releases)
then sends a small share of requests to the new model and watches for harm. An
_online experiment_, or A/B test, splits users at random between old and new and
compares a business measure, often with an
[experiment flag](../../software-engineering/delivery/feature-flags.md#four-kinds-of-flag).
The canary asks "is it broken?", and the experiment asks "is it better?".

The second question needs its own test, because a better offline score may not
bring a better outcome. Booking.com looked at 23 cases where a new model was
compared with a working one. It set the gain measured offline beside the gain in
a business measure in a randomized trial, and found no correlation[^booking].
The sample is small, so its 90% interval, −0.45 to 0.27, still allows a weak
positive link. The authors also warn that this is one company, one shared
business measure, and improvements on models that already worked.

### Going stale

A model describes the period it was trained on, and the world moves on. Two
kinds of change have names:

- _Data drift_: the inputs change. For example, a marketing campaign brings many
  new customers who log in less.
- _Concept drift_: the relation between inputs and outcome changes. For example,
  a competitor lowers prices, so the same habits now end in cancellation.

One question separates them: would a customer with the same feature values still
do the same thing? If yes, only the mix of customers moved. If no, the rule that
the model learned is out of date.

A much-cited survey by Gama and others calls the first _virtual drift_ and the
second _real concept drift_. It also notes that authors use these words
differently[^gama]. Data drift may leave the right answer for each input
unchanged, so it may do no harm. Concept drift may leave the inputs looking
exactly as before, so only labels reveal it[^gama].

Labels are often late. "Cancelled within 30 days" is fully known after 30 days.
In a 2014 study of Criteo's advertising data, 13% of conversions, such as
purchases, came more than two weeks after the click. The study counted only
conversions within 30 days of the click[^chapelle]. So a recent "no" may still
become a "yes", as Joana's row from 2 March would if you read it on 16 March.
But waiting for every label leaves you training on old data.

Until labels arrive, watch what you do have:

- **Inputs.** Check each feature against a _schema_, the expected type, range,
  and share of missing values, and compare its distribution with
  training[^mltest]. Ask data owners to tell you about changes too, because a
  new meaning can still look normal[^mltest].
- **Outputs.** Track the share of each predicted answer. For a yes-or-no model,
  a histogram of scores that changes shape can point to trouble. Booking.com
  calls its version a heuristic that cannot prove a model good or bad[^booking].
- **Statistical tests.** A study on image data, mostly with shifts that the
  authors created, found that testing a classifier's output probabilities
  detected shifts well. Some detected shifts did no harm[^failing].

An alert from these means "look". Add it to your ordinary
[monitoring](../../system-design/operations/observability.md), and measure real
accuracy once the labels are in.

**Retraining** is the usual cure. You can retrain on a schedule, or when a
measure crosses a threshold. A schedule is simpler and keeps the pipeline
exercised. Pick its period from evidence about how quality falls as a model
ages, for example from a small A/B test with older models[^mltest]. Facebook
measured this offline for ad clicks, in a 2014 paper. Going from weekly to daily
training cut its prediction error (a form of log loss) by about 1%[^facebook].
The authors note that most of their feature experiments gained less than that.
Your curve may be flat for months. Every automatic retrain must pass the same
release checks, because a bad day of data can make a bad model. Set any
threshold such as "flag above 0.8" again, because the new model's scores can
differ[^debt].

## Trade-offs

**A rule or a model.** A written rule needs no training data, no pipeline, and
no retraining, and anyone can read why it fired. Zinkevich's Rules of ML,
published by Google, advise you not to fear launching without machine learning.
He estimates, without data, that a simple _heuristic_ (a rule of thumb) goes
far. If a model would give a 100% boost, the heuristic gets you 50% of the way.
His third rule adds that a model is easier to maintain than a _complex_
heuristic[^rules].

| Choose a rule when…                      | Choose a model when…                           |
| ---------------------------------------- | ---------------------------------------------- |
| A few conditions explain most cases      | Many weak signals matter together              |
| You have no outcomes to learn from       | You log outcomes, and they are trustworthy     |
| Each decision must be explained exactly  | A good rate across many cases is the goal      |
| Nobody can own a pipeline and its alerts | Someone owns it for as long as the model lives |

Keep the rule after the model arrives. It is the baseline the model must beat,
and the fallback when the model is off. The ML Test Score asks for a similar
comparison, with a very simple model as the baseline[^mltest].

**How much process.** The ML Test Score lists 28 tests in four groups: data,
model, infrastructure, and monitoring[^mltest]. A test run by hand earns half a
point, and an automated one earns a full point. The final score is the _lowest_
of the four group totals, so one neglected group cannot be offset. The authors
used it in interviews with 36 Google teams. It is a checklist, and the paper
does not show that a higher score means fewer incidents.

For a first model, start with four of its items. They are a simple baseline, a
skew check, a tested rollback, and an alert on the model's age. The age alert
catches a scheduled job that stopped while old results are still served.

## Worked example

**The situation.** A subscription service wants to send a discount offer to
customers who are likely to cancel within 30 days. These are the givens of the
exercise, not a real company. You have 600 past rows for training, and two later
months of 300 rows each. Each row is a different customer on one Monday, so
nobody is on both sides of the split. All numbers below come from
`scripts/experiments/ml-in-production.ts`.

**Step 1 — Fix the moment and the label.** Once a week, on Monday, you score
every active customer. The label is "cancelled within 30 days of that Monday".
Features may use only what was saved before it.

**Step 2 — Measure the rule you must beat.** In the newest month, 61% of
customers stayed, so "nobody cancels" is 61% accurate. It also finds nobody.

**Step 3 — Build the rows point in time.** The model is one threshold that
training picks. With today's logins it learns "cancel if 0 logins". It scores
97% on test and 63% live, and on live data it finds 12 of 117 cancellations.
With the values from each Monday it learns "cancel if 4 logins or fewer". It
scores 71% on test and 68% live, and finds 64 of 117.

**Step 4 — Decide batch or online.** The label looks 30 days ahead, and you act
by email. A weekly batch job that writes scores to a table is enough, so you
need no model server and no feature store. A dated history table gives the
point-in-time join.

**Step 5 — Release it.** For two weeks the job writes scores that nobody uses,
which shows whether it runs and how many it flags. It flags about 35% of
customers, so 106 of 300 would get an offer. You check that the business can
afford that many discounts.

**Step 6 — Test the effect.** Predicting who leaves is different from changing
their mind. Split the flagged customers at random: most get the offer, and some
get nothing. Compare cancellations between the two groups. Keep the untreated
group afterwards, because offers change the outcomes that train the next model.

**Step 7 — Watch before labels arrive.** Normally the model flags 33% to 35% of
a month. Then a release of the mobile app stops recording logins for one
customer in three. They all show 0 logins, so the model flags every one of them,
however active they are. In the simulation, the flagged share jumps to 54%,
weeks before any label could show the problem. Alert on a jump like this, and
hold the offers until someone looks.

**Step 8 — Set the schedule.** Retrain monthly at first. Then compare models of
different ages on the newest labelled month, and change the period to match.

**What this did not solve.** The model says who is likely to leave, and nothing
about who an offer can persuade.

**The result.** A weekly batch score, built from dated history, released through
shadow and a random comparison, finds more than half of the cancellations in the
simulation.

## In an interview

**Bring it up when** a design includes a model:
[ranking a feed](../../system-design/interview-problems/recommendation-feed.md),
detecting fraud, predicting arrival times, or recommending items.

**Say it in one breath:** "I'll start with a rule as the baseline. Training rows
come from a point-in-time join and are split by time. I serve features through
the same definitions, release through shadow and an A/B test, and monitor inputs
and outputs until labels arrive."

**Expect these follow-ups:**

- Offline accuracy is high and the business measure did not move. Why?
- How do you know the model got worse if labels take a month?

## Self-check

<details>
<summary>Why can a random train and test split mislead for a model that predicts the future?</summary>

It mixes times, so the model trains on rows that are newer than some test rows.
It can learn from events that had not happened yet for those test rows.
Splitting by time tests the model the way it will be used.

</details>

<details>
<summary>A join uses each value's event time and still leaks. How?</summary>

A value may describe a past time but have been written later, by a backfill or a
correction. No live prediction saw it then. Filter on the time the value was
saved as well.

</details>

<details>
<summary>What does a shadow deployment prove, and what does it leave open?</summary>

It shows that the new model runs on live requests, how fast it is, how often it
fails, and how its answers differ. It cannot show how users react, because they
never see those answers. A random experiment is needed for that.

</details>

## Related

- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — how to expose a new version to a little traffic and roll it back.
- [Feature Flags](../../software-engineering/delivery/feature-flags.md) — how to
  split users for an experiment and switch a model off.
- [Recommender Systems](./recommender-systems.md) — a full ML system where
  feedback loops and live features matter most.
- [LLM Observability](../evaluation-and-safety/llm-observability.md) — what to
  watch when the model is a large language model that you call.

## Sources

[^debt]:
    Sculley, Holt, Golovin, Davydov, Phillips, Ebner, Chaudhary, Young, Crespo,
    Dennison. "Hidden Technical Debt in Machine Learning Systems." NeurIPS 2015.
    <https://proceedings.neurips.cc/paper_files/paper/2015/file/86df7dcfd896fcaf2674f757a2463eba-Paper.pdf>

[^mltest]:
    Breck, Cai, Nielsen, Salib, Sculley. "The ML Test Score: A Rubric for ML
    Production Readiness and Technical Debt Reduction." IEEE Big Data 2017.
    <https://research.google.com/pubs/archive/46555.pdf>

[^rules]:
    Zinkevich. "Rules of Machine Learning: Best Practices for ML Engineering."
    Google for Developers, 2025.
    <https://developers.google.com/machine-learning/guides/rules-of-ml>

[^kapoor]:
    Kapoor, Narayanan. "Leakage and the reproducibility crisis in
    machine-learning-based science." Patterns 4(9), 2023.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC10499856/>

[^feast]:
    Feast. "Point-in-time joins." Accessed December 2026.
    <https://docs.feast.dev/getting-started/concepts/point-in-time-joins>

[^databricks]:
    Databricks. "Point-in-time feature joins." 2026.
    <https://docs.databricks.com/aws/en/machine-learning/feature-store/time-series>

[^mlflow]:
    MLflow. "MLflow Model Registry." Accessed December 2026.
    <https://mlflow.org/docs/latest/ml/model-registry/>

[^shadow]:
    Amazon Web Services. "Shadow tests." Amazon SageMaker Developer Guide.
    Accessed December 2026.
    <https://docs.aws.amazon.com/sagemaker/latest/dg/shadow-tests.html>

[^booking]:
    Bernardi, Mavridis, Estevez. "150 Successful Machine Learning Models: 6
    Lessons Learned at Booking.com." KDD 2019.
    <https://dl.acm.org/doi/pdf/10.1145/3292500.3330744>

[^gama]:
    Gama, Žliobaitė, Bifet, Pechenizkiy, Bouchachia. "A Survey on Concept Drift
    Adaptation." ACM Computing Surveys, 2014.
    <https://eprints.bournemouth.ac.uk/22491/1/ACM%20computing%20surveys.pdf>

[^chapelle]:
    Chapelle. "Modeling Delayed Feedback in Display Advertising." KDD 2014.
    <https://doi.org/10.1145/2623330.2623634>

[^failing]:
    Rabanser, Günnemann, Lipton. "Failing Loudly: An Empirical Study of Methods
    for Detecting Dataset Shift." NeurIPS 2019.
    <https://arxiv.org/abs/1810.11953>

[^facebook]:
    He et al. "Practical Lessons from Predicting Clicks on Ads at Facebook."
    ADKDD 2014.
    <https://research.facebook.com/file/273183074306353/practical-lessons-from-predicting-clicks-on-ads-at-facebook.pdf>
