---
title: Design a Notification System
summary:
  Send push, SMS, and email for many services through slow, limited providers.
  The hard parts are never sending twice and never queueing a login code behind
  a campaign.
type: problem
status: reviewed
tags: [distributed-systems, message-queues, rate-limiting, idempotency]
last-verified: 2026-12-30
requires:
  - ../core-concepts/message-queues.md
  - ../reliability/timeouts-and-retries.md
  - ../reliability/rate-limiting.md
---

# Design a Notification System

## TL;DR

- Put one service between your applications and the providers. It accepts a
  request, stores it, answers at once, and sends later from a **queue**.
- Give each **priority** (login codes, ordinary messages, campaigns) its own
  queue per channel (push, SMS, or email). Hold back part of each provider's
  rate limit for the urgent ones, because separate queues alone are not enough.
- Stop repeats with an **idempotency key** from the caller and a claim on each
  delivery before the provider call. A crash or timeout during that call can
  still cause one repeat, so decide per kind of message: send again, or give up.
- Check preferences and quiet hours **just before sending**, because a user can
  opt out while a message waits.
- With no campaigns, one queue per channel is enough. With one team and little
  traffic, a shared library is enough.

## The problem

"Many of our services need to tell users things: a login code, 'your order has
shipped', this week's offers. Design the system that sends them by push, SMS,
and email."

A _channel_ is one way of reaching a user: push, SMS, or email. A _provider_ is
the outside company that does the last step. For phones it is Apple's APNs or
Google's Firebase Cloud Messaging (FCM). For SMS and email it is a company that
sends them. A _push notification_ is the banner an app shows while it is closed,
addressed by a _device token_, a string the phone gives the app.

The hard part is that providers are **slow**, **fail**, and **refuse** calls
above a _rate limit_, a fixed number of messages per second or minute. A call
that times out may or may not have sent, so trying again risks a **duplicate**.
And a campaign puts millions of messages in line. Omar asks for a **login code**
at 18:00, just after marketing has queued this week's offers. If his code joins
the same line, it arrives too late.

## Requirements

**It must:**

- take a send request from an internal service
- reach the user by push, SMS, or email
- fill a shared text _template_ with the request's data
- respect each user's preferences and _quiet hours_ (a night window in the
  user's own time zone)
- send at a later time when asked
- report what happened to each message

**How well.** These are givens of the exercise:

- 30 internal services send 20 million messages a day: 14 million push, 5
  million email, 1 million SMS, mostly login codes.
- Marketing runs one campaign a day, to 10 million users, one device each.
- We hand 99 of 100 urgent messages to a provider within 5 seconds, also while a
  campaign runs.
- We hand over a whole push campaign within one hour.
- A request the service accepted is never lost.
- A user does not get the same message twice, except rarely after a failure.
- Provider limits: push 10,000 a second, email 500, SMS 100.

The push figure is FCM's default of 600,000 messages a minute per
project[^fcm-quota]. The exercise uses it for all push. The other two are givens
too.

**Out of scope:** writing and targeting campaigns, and in-app inboxes.

**Assumptions,** each worth saying aloud:

- _"Urgent" (login codes, security alerts) is set by us per message type._ If
  each caller chose, every team would call its own messages urgent.
- _Arrival on the device is not ours to guarantee._ APNs calls itself
  best-effort[^apns-send], meaning it tries but does not promise delivery, so
  the 5 seconds ends at the provider.
- _A login code older than five minutes is useless,_ since the user has asked
  for another. So every message carries an expiry time.

## Estimates

**Ordinary traffic.** A day has 86,400 seconds. Traffic is not flat, so we
assume a busiest hour at five times the average, to be replaced by a
measurement.

| Channel | Average a second        | Busiest hour | Provider limit |
| ------- | ----------------------- | ------------ | -------------- |
| Push    | 14,000,000 ÷ 86,400≈162 | ≈810         | 10,000         |
| Email   | 5,000,000 ÷ 86,400≈58   | ≈290         | 500            |
| SMS     | 1,000,000 ÷ 86,400≈12   | ≈60          | 100            |

_Decides:_ on an ordinary day nothing is near a limit.

**The campaign.** 10 million push messages at 10,000 a second take 10,000,000 ÷
10,000 = 1,000 seconds, about 17 minutes. No number of servers shortens this,
because the limit is the provider's. By email, at 500 a second, the same
campaign takes 20,000 seconds (5.6 hours). By SMS, at 100 a second, it takes
100,000 seconds, more than a day.

_Decides:_ messages must wait somewhere, so there are queues. And suppose the
campaign and a login code share one first-in, first-out line, where messages
leave in the order they arrived. Omar's code, just behind the campaign, then
waits 1,000 seconds against a target of 5. It became useless after 300.

**Records.** 20 million ordinary messages plus 10 million campaign messages are
30 million a day. Keeping a 1 KB status record for 30 days is 900 GB. During a
campaign, two status changes per message at 8,000 messages a second (the pace
set in
[Solution 3](#solution-3--a-pipeline-with-priorities-and-per-user-planning)) are
16,000 writes a second.

_Decides:_ the records go in a store that spreads writes over many machines.

## Three solutions

All three call providers in the same way, so the shared rules come first.

**Read the answer before retrying.** A provider's reply decides what happens
next. [Retrying](../reliability/timeouts-and-retries.md#which-failures-to-retry)
everything is wrong: some failures never pass, and repeating them costs quota.

| Answer                         | What it means              | What to do                         |
| ------------------------------ | -------------------------- | ---------------------------------- |
| Success                        | The provider took it       | Record it                          |
| "Token no longer active" (410) | The app was removed        | Delete the token, stop[^apns-resp] |
| Other "your request is wrong"  | It will fail the same way  | Stop, alert the owner              |
| "Too many requests" (429)      | Over a limit               | Wait as told, then retry           |
| Server error (5xx)             | The provider is in trouble | Retry later                        |
| No answer before the timeout   | Unknown: maybe sent        | See below                          |

For FCM[^fcm-scale], "later" means all of this:

- on a 429, wait as long as the `Retry-After` header says, or at least 60
  seconds if there is none
- wait at least 10 seconds before any other retry
- allow at least 10 seconds before calling a request timed out
- grow the wait between attempts with random variation

Apple suggests retrying its server errors after 15 minutes[^apns-resp]. Both are
far beyond 5 seconds. So a login code never depends on a push alone: it goes by
SMS or email.

**Not sending twice.** Two different repeats exist, and each needs its own
guard.

1. _The caller asks twice_, because our answer got lost. The caller therefore
   sends an
   [idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys):
   a name for this one intention, such as `order-812-shipped`. We save it with a
   write that succeeds only if the caller and key are unused. A repeat finds the
   record and returns it.
2. _We call the provider twice_, because a process died, or gave up waiting,
   after the provider had the message. Before the call, the process changes the
   record from `waiting` to `sending` in one _conditional write_, a write that
   succeeds only if the record is still `waiting`. So two processes cannot both
   take it. If it is still `sending` long after the timeout, nobody knows
   whether it went out. A process that died just before the call leaves the same
   record as one that died just after it.

For that unknown case you can only choose. Send a login code or a receipt again,
because silence is worse than a repeat. Mark a campaign message `unknown` and
leave it. You can also hide a repeated push. When two pushes carry the same
`apns-collapse-id`, APNs merges them[^apns-send]. On Android, FCM replaces an
undelivered data message that has the same collapse key. It ignores that key for
notification messages[^fcm-collapse], which FCM's own code displays while the
app is in the background[^fcm-types]. Email and SMS have no such field here.

### Solution 1 — A shared library that calls the provider

A _library_ is code that each service includes in its own program. No new
service runs.

**Sending "your order has shipped":**

1. The order service calls `notify(user, "order-shipped", data, key)`.
2. The library saves the key in the service's own database, and stops if it was
   there.
3. It reads the user's preferences from a shared preference table, a record of
   which channels and message types each user accepts.
4. It fills the template, which ships inside the library, and calls the provider
   with a [timeout](../reliability/timeouts-and-retries.md#timeouts).
5. On a passing failure it retries with
   [backoff and jitter](../reliability/timeouts-and-retries.md#jitter): longer
   waits each time, with random variation so callers do not retry together.

The call runs in the background, so the order page does not wait. A
[circuit breaker](../reliability/circuit-breaker.md), a switch in the calling
code, stops calls for a while once most of them fail.

```mermaid
flowchart TD
    accTitle: Each service calls the providers through a library
    accDescr: The order service and the login service each contain the library, which reads shared preferences and calls the providers directly.
    A[Order service + library] --> P[(Preferences)]
    B[Login service + library] --> P
    A --> X[Providers]
    B --> X
```

_Figure: Nothing sits between a service and a provider, so nothing sees all the
traffic._

- **Good at:** simplicity and speed. There is no queue to run, and a login code
  goes straight out.
- **Costs:** every service holds the provider passwords. A template change or a
  bug fix means redeploying 30 services. Pending retries live in memory and
  vanish on restart unless each service stores them itself.
- **Breaks when:** the services together exceed a provider limit. Each sees only
  its own traffic, so a campaign from one causes 429 refusals for the urgent
  messages of another. A shared counter could split the limit, but then you have
  started to build a central service without getting its benefits.

### Solution 2 — A central service with one queue per channel

One _notification service_ now owns the providers. A
[message queue](../core-concepts/message-queues.md) is a store of pending work:
producers add messages, and _workers_, programs that process them, take them one
at a time. There is one queue for each channel, so a slow email provider holds
up only email.

**Sending:**

1. The order service sends the request: user, template name, data, key.
2. The API stores a record under the key, adds a message to the email queue, and
   answers `202 Accepted`, meaning "taken, not yet done". If it dies between the
   two writes, the caller gets no answer and repeats the request. The API finds
   a record not marked as queued and queues it. (A
   [transactional outbox](../concurrency-and-transactions/transactional-outbox.md)
   does the same without relying on the caller. It saves the record and a note
   of the pending message together, and a separate program moves the note to the
   queue.)
3. An email worker takes the message. It checks preferences, quiet hours, and
   expiry, and fills the template.
4. It asks a [token bucket](../reliability/rate-limiting.md#token-bucket) for
   permission. The bucket is a counter refilled at the provider's rate. All
   email workers share it, for instance in
   [Redis](../core-technologies/redis.md), a fast in-memory store.
5. It claims the record, calls the provider, and records the result.
6. Only then does it _acknowledge_ the message, telling the queue to delete it.
   If the worker dies first, the queue
   [hands the message to another](../core-concepts/message-queues.md#acknowledgements-and-redelivery),
   and the claim stops a blind resend.

```mermaid
flowchart TD
    accTitle: A central service with one queue per channel
    accDescr: Services call an API that stores a record and queues the message by channel. Channel workers check preferences, respect the rate limit, and call the provider.
    S[Internal services] --> A[Notification API]
    A --> D[(Records)]
    A --> Q[Queue per channel]
    Q --> W[Channel workers]
    W --> D
    W --> X[Providers]
```

_Figure: One place now holds the passwords, the rate limits, and the history._

**Retries and dead letters.** A failed message runs again later, after a growing
delay. After five attempts, or past its expiry, it moves to a
[dead-letter queue](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues),
a separate queue for messages that keep failing. An alarm fires there, and a
person looks. Without the cap, the workers would retry one broken message
forever.

- **Good at:** surviving provider trouble. Work waits in the queue, the caller
  is already answered, and limits are enforced in one place.
- **Costs:** a service and a queue that every team depends on.
- **Breaks when:** a campaign runs. An urgent message on the same channel joins
  the queue behind it. A security alert sent by push waits up to 1,000 seconds.
  A login code sent by SMS waits even longer if the campaign goes by SMS.

### Solution 3 — A pipeline with priorities and per-user planning

This solution adds two ideas. Urgent work never stands behind bulk work. A step
between intake and sending decides what each _user_ should get and when.

**Three priorities.** There are _urgent_ messages (login codes), _normal_ ones
(order updates), and _bulk_ ones (campaigns). Each priority has its own queue
and workers per channel, nine in all. Separate queues fix the line, but not the
shared provider limit. Bulk workers going at 10,000 a second would leave the
urgent ones nothing but 429 refusals. So the limiter, that shared token bucket,
caps bulk below the limit:

| Channel | Limit  | Bulk may use | Left for urgent and normal | Their busiest hour |
| ------- | ------ | ------------ | -------------------------- | ------------------ |
| Push    | 10,000 | 8,000        | 2,000                      | ≈810               |
| Email   | 500    | 200          | 300                        | ≈290               |
| SMS     | 100    | 30           | 70                         | ≈60                |

The push campaign now takes 10,000,000 ÷ 8,000 = 1,250 seconds, about 21
minutes, inside its hour, and a login code waits behind almost nothing. Email
leaves little spare, so measure it first. A fixed reserve wastes capacity in
quiet hours, which is the price of never having to react. This is the
[bulkhead](../reliability/bulkhead.md#per-tenant-and-per-priority-bulkheads)
idea applied to a rate limit: each kind of work gets its own share, so one
cannot use up the others'.

**The planner and the scheduler.** The _planner_ reads incoming requests, which
are partitioned (split into separate streams) by user. So all of one user's
requests reach the same planner in turn. It decides:

- **Aggregate.** Forty "someone liked your photo" events become one. The first
  opens a 10-minute window, later ones are added to it, and at the end one
  message says "Ana and 39 others". Only types marked as summaries wait, so a
  login code never does.
- **Delay.** A non-urgent message in quiet hours gets a due time at their end. A
  _scheduler_ stores due times and
  [moves due work onto the queues](../distributed-coordination/job-scheduling.md#finding-due-jobs).
  A queue cannot do this job, since it hands out what is next, not what is due.

A campaign arrives as one request naming an audience. A job expands it into
per-user messages in batches, so no caller makes 10 million calls. The scheduler
does not release all the messages due at 08:00 in one second. It
[spreads them over a window](../distributed-coordination/job-scheduling.md#priorities-and-the-midnight-spike).

LinkedIn's Air Traffic Controller has this shape: it partitions by recipient,
holds some messages to send together, and uses high-priority queues[^atc].

```mermaid
flowchart TD
    accTitle: A pipeline with a planner, a scheduler, and priority queues
    accDescr: Requests pass through the API to a planner, which may hold them in a scheduler. The planner then queues them by channel and priority. Senders check preferences and call providers, whose status callbacks return to the records.
    A[Notification API] --> P[Planner]
    P <--> T[Scheduler]
    P --> Q[Queues by channel and priority]
    Q --> W[Senders]
    W --> X[Providers]
    X -->|status callback| C[Callback receiver]
    W --> D[(Records)]
    C --> D
```

_Figure: The decision about what to send is made apart from the sending, so each
can be scaled and changed alone._

An order update arrives at 23:00 for a user whose quiet hours end at 07:00. It
takes the detour through the scheduler and joins the normal queue in the
morning. Omar's login code skips the detour, because the planner never delays an
urgent message.

**Check as late as possible.** The sender, not the API, reads preferences, quiet
hours, expiry, and the device token. A campaign message may wait 20 minutes, and
a scheduled one a week. Omar turns offers off at 18:05, and a sender reaches his
campaign message at 18:15. If the API had checked at intake, he would still get
the message. The cost is one lookup per send, up to 10,600 a second, the sum of
the three provider limits. So the senders cache the answers, and the service
deletes the cached copy when a user changes a setting.

**Templates.** The request carries a template name and data, so text changes in
one place. The API fixes the version at intake, and the sender renders it for
the channel and language.

**Expiry travels with the message.** A sender drops an expired message and
records why. It also passes the expiry time to the provider, as
`apns-expiration` on APNs[^apns-send].

**Two providers for SMS and email.** A circuit breaker watches each. When
provider A's breaker opens, meaning it stops calls to A, senders use provider B,
and [a few probe calls](../reliability/circuit-breaker.md#half-open-and-probes)
show when A is back. Push has no second route: an iPhone is reached through
APNs. Switching can duplicate. A sends the SMS but answers too late, the sender
times out, and B sends it again, knowing nothing about what A did.

So fail over at once only when A clearly refused. Amazon's email service, for
one, drops a message it throttles and says so[^ses-limit]. After a timeout, only
urgent messages go to B, and they carry the same code, so either copy works.
Others wait for A.

**Delivery status.** "The provider took it" is not "it arrived". Providers
report later through a _webhook_ (a status callback): an HTTP request they send
to an address of ours. Amazon's email service publishes delivery, bounce (the
mail was returned), and complaint (marked as spam) events[^ses-events]. A bad
receiver loses or corrupts this history, so ours:

1. checks the provider's signature, since anyone can call a public address.
2. stores the event and answers success at once, then processes it from a queue,
   so a burst does not cause timeouts and retries[^stripe-hooks].
3. ignores event ids it already saw, because a webhook can arrive more than
   once[^stripe-hooks].
4. only moves a status forward, because callbacks can arrive out of
   order[^twilio-order]. A late "sent" must not overwrite "delivered".

A hard bounce or a complaint switches that address off in the preferences.

- **Good at:** urgent messages during campaigns, fewer messages per user, and
  one honest history.
- **Costs:** nine queues, a planner, a scheduler, a callback receiver, and two
  integrations for SMS and email. A new message type must declare its priority.
- **Breaks when:** the planner or the preference store falls behind. Urgent
  messages can skip the planner, since it never aggregates or delays them. They
  cannot skip the preference check, though, so that cache is critical.

## Comparison

| Requirement                   | 1. Shared library              | 2. Queue per channel         | 3. Priority pipeline       |
| ----------------------------- | ------------------------------ | ---------------------------- | -------------------------- |
| Urgent within 5 s in campaign | No: campaign takes the quota   | No: waits up to 1,000 s      | Yes: own queue and reserve |
| Push campaign in an hour      | At risk: no shared pacing      | Yes, about 17 min            | Yes, about 21 min          |
| Accepted work never lost      | Only if each service stores it | Yes                          | Yes                        |
| Repeats                       | Each service's discipline      | Rare, after failures         | Rare, after failures       |
| Preferences and quiet hours   | Checked, delay is per service  | Checked, delay needs a timer | Checked late, scheduled    |
| Fewer messages per user       | No                             | No                           | Yes                        |
| Status reporting              | Scattered                      | One place                    | One place                  |
| Parts to run                  | Preference table               | API, store, queues, workers  | Those, planner, scheduler  |

## Recommendation

**Pick Solution 3.** One requirement decides it: urgent messages leave within 5
seconds while a campaign runs. That needs separate queues and a reserved share
of each limit, which Solutions 1 and 2 do not have.

Build the queues and priorities first, then the scheduler, then aggregation.

**Choose differently when** there are no campaigns. Ordinary traffic stays far
below every limit, so Solution 2 is enough. If you have one or two services and
few messages, and you can tolerate a lost retry, use Solution 1.

## Failure modes

- **The record store is down.** Sending pauses on every channel, because sending
  without a claim would trade delay for duplicates. So the store keeps copies
  that can take over.
- **A provider is down.** SMS and email move to the second provider. Push waits,
  and expired messages are dropped. Alarm on the age of the oldest queued
  message.
- **A caller loops,** inventing new keys. Give each caller a
  [quota](../reliability/rate-limiting.md#rate-limits-and-quotas).

## In an interview

**Open with:** which messages are urgent, how large are campaigns, what are the
provider limits, and which is worse, a duplicate or a miss?

**Say it in one breath:**

"A central service accepts requests with an idempotency key. Senders read one
queue per channel and priority, and part of each provider limit is held for
urgent messages. They check preferences just before the call."

**Expect these follow-ups:**

- _Can you send exactly once?_ Not through a provider that does not remember
  your requests. See
  [process each message exactly once](./process-exactly-once.md).
- _Why not one priority queue?_ It reorders the line but does not stop bulk
  senders from spending the whole rate limit.

## Self-check

<details>
<summary>Marketing wants a 10 million SMS campaign today. What do you say?</summary>

At the bulk share of 30 a second it takes 10,000,000 ÷ 30 ≈ 333,000 seconds,
almost four days. Even the whole limit of 100 a second needs more than a day.
The choice is a higher limit from the provider, another channel, or fewer
recipients. More workers do not help.

</details>

<details>
<summary>Why is a separate urgent queue not enough for login codes?</summary>

The provider counts all calls together. Bulk workers at full speed use up the
limit, and the urgent worker's call is refused although its queue is empty. Bulk
must be capped below the limit.

</details>

<details>
<summary>The 5-second target is removed, campaigns stay. What changes?</summary>

The reason for reserved capacity is gone for any message that may wait as long
as a campaign takes. Solution 2 then meets the requirements, unless quiet hours
or aggregation still ask for the planner and scheduler.

</details>

<details>
<summary>A provider call times out. Why can you not simply retry?</summary>

The message may or may not have gone out, so a retry risks a duplicate. You have
to choose per kind of message: send a login code or a receipt again, and mark a
campaign message `unknown` and leave it.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — redelivery
  and dead letters.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — pacing
  each provider.
- [Job Scheduling](../distributed-coordination/job-scheduling.md) — finding due
  messages.

## Sources

[^apns-send]:
    Apple. "Sending notification requests to APNs." Apple Developer
    Documentation.
    <https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns>

[^apns-resp]:
    Apple. "Handling notification responses from APNs." Apple Developer
    Documentation.
    <https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns>

[^fcm-quota]:
    Google. "FCM Throttling and Quotas." Firebase Cloud Messaging documentation.
    <https://firebase.google.com/docs/cloud-messaging/throttling-and-quotas>

[^fcm-scale]:
    Google. "Best practices when sending FCM messages at scale." Firebase Cloud
    Messaging documentation.
    <https://firebase.google.com/docs/cloud-messaging/scale-fcm>

[^fcm-collapse]:
    Google. "Non-collapsible and collapsible messages." Firebase Cloud Messaging
    documentation.
    <https://firebase.google.com/docs/cloud-messaging/customize-messages/collapsible-message-types>

[^fcm-types]:
    Google. "Firebase Cloud Messaging message types." Firebase Cloud Messaging
    documentation.
    <https://firebase.google.com/docs/cloud-messaging/customize-messages/set-message-type>

[^ses-limit]:
    Amazon Web Services. "Errors related to the sending quotas for your Amazon
    SES account." Amazon SES Developer Guide.
    <https://docs.aws.amazon.com/ses/latest/dg/manage-sending-quotas-errors.html>

[^ses-events]:
    Amazon Web Services. "Contents of event data that Amazon SES publishes to
    Amazon SNS." Amazon SES Developer Guide.
    <https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-contents.html>

[^atc]:
    Changji Shi, Adriel Fuad. "Air Traffic Controller: Member-First
    Notifications at LinkedIn." LinkedIn Engineering Blog, 2018.
    <https://www.linkedin.com/blog/engineering/messaging-notifications/air-traffic-controller-member-first-notifications-at-linkedin>

[^stripe-hooks]:
    Stripe. "Receive Stripe events in your webhook endpoint." Stripe
    Documentation. <https://docs.stripe.com/webhooks>

[^twilio-order]:
    Twilio. "Track the Message Status of Outbound Messages." Twilio Docs.
    <https://www.twilio.com/docs/messaging/guides/track-outbound-message-status>
