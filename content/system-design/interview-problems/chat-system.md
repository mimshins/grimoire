---
title: Design a Chat System
summary:
  One-to-one and group chat across several devices. The hard parts are reaching
  a phone connected to one particular server, keeping one message order for
  everyone, and losing nothing.
type: problem
status: reviewed
tags: [distributed-systems, messaging, queues, partitioning, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../networking-and-security/realtime-delivery.md
  - ../core-concepts/message-queues.md
---

# Design a Chat System

## TL;DR

- Each device keeps **one long-lived connection** to a _gateway_, a server whose
  job is to hold connections, so the service can send without being asked.
- Put every message on a **durable log** first, then copy it into an **inbox for
  each member**. Each device remembers how far it read in its user's inbox.
- A push down the connection is only a **hint**. A device that misses one reads
  the inbox from its bookmark, so a lost push delays a message and never loses
  it.
- The deciding requirement is that a message marked "sent" reaches every device,
  in the same order, whatever crashes on the way.

## The problem

"Design a chat application like the ones on your phone. People send messages to
one person or to a group, from a phone or a laptop, and the others receive
them."

Sending a message looks like one database write. The trouble is on the way out:

- A server cannot call a phone. The phone has to open a connection first, so
  only the **one server holding that connection** can send to it. The message,
  however, usually arrives at a different server.
- Two people type at once. Everyone in the conversation must see the two
  messages in the **same order**, or a reply can appear above its question.
- Phones lose signal in tunnels, people close apps, and servers restart. A
  message the sender saw as sent must **never vanish**, and must not show up
  twice.

## Requirements

**It must** do these things:

- send messages in one-to-one and group conversations
- deliver them to all of each member's devices
- hold them for devices that are offline
- show history
- show whether a message was sent, delivered, and read
- show who is online

**How well.** These are givens of the exercise:

- 50 million people use it on a typical day, and each sends 40 messages a day.
- At the busiest moment 20 million devices are connected.
- A person has two devices on average and at most five.
- A group has at most **200 members**, and a message has four recipients on
  average.
- 99 of 100 messages reach a connected recipient within one second.
- A message the sender saw as "sent" is never lost, even when a server dies.
- All members see a conversation in the same order, and no message twice.
- We keep history for good.

**Why limit groups.** A message to 200 people with two devices each is 400
deliveries. To 100,000 it is 200,000, a different design.

**Out of scope:**

- _Photos, video, files, and calls._ A file would go to
  [object storage](../core-technologies/amazon-s3.md), a service for large
  files, with only a link in the message. Calls need different protocols.
- _End-to-end encryption,_ where only the sender's and recipients' devices can
  read a message. It changes what the server can see, not how it carries the
  bytes. Every design here treats the message body as opaque, a blob that the
  server never looks inside. We leave encryption out because it is a design of
  its own. You must manage each device's keys and check that the server did not
  slip in an extra device. In a one-to-one chat, for example, WhatsApp has the
  sending app encrypt a separate copy for each device[^wa].

**Assumptions,** each worth saying aloud:

- _A device keeps a copy of recent messages,_ so it asks only for new ones.
- _Order matters inside a conversation, not between conversations._ Nobody can
  tell whether a message from your mother was stored before one from a
  colleague. And ordering everything would force all traffic through one point.
- _"Same order" means the order the server assigns,_ not the order people
  pressed send. Phone clocks disagree, so the server cannot know which message a
  person sent first.
- _"Online" may be stale by a minute._ Nobody acts on it to the second.
- _Older history is read in pages:_ "50 messages before this one", a
  [cursor](../core-concepts/api-design.md#pagination) naming the last item held.

## Estimates

**Messages.** 50 million × 40 = 2 billion a day, and a day has 86,400 seconds:
about 23,000 a second on average. We assume the busiest hour runs at three times
that, a guess to replace with a measurement: about **70,000 a second**.

**Deliveries.** Each message goes to four recipients and back to the sender:
five people, two devices each, about ten sends, so 700,000 a second at peak.

_Decides:_ sending out costs ten times more than taking in.

**Gateways.** We assume one gateway holds 100,000 connections. That is
deliberately modest, since WhatsApp reported more than 2 million on one large
server in 2012[^wa2m]. But the fewer each holds, the fewer people a single crash
disconnects. 20 million ÷ 100,000 = 200 gateways, and we run 250 so that some
can fail or be upgraded.

_Decides:_ there are hundreds of gateways, so "which one has Bob's phone?" needs
an answer.

**Storage.** We allow 300 bytes a message: a short text, identifiers, and a
timestamp. 2 billion × 300 bytes = 600 GB a day, or about 219 TB a year. With
the three copies that protect against a dead disk, that is 657 TB.

_Decides:_ history does not fit on one machine. It must be
[split across many](../core-concepts/sharding.md), by conversation, because a
conversation is what people read.

## Three solutions

All three share one rule: **the sender names each message.** Before sending, the
app makes up a random _client message ID_ and keeps it with the message until
the server answers. If the answer is lost, the app sends the same message with
the same ID again. The server cannot tell a retry from a new message by its
text, since people do send "ok" twice. With the ID it can, which makes sending
[idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys), so
doing it twice has the effect of doing it once.

### Solution 1 — Devices poll a message table

_Polling_ means the device asks, every few seconds, "anything new?". The server
holds no connection and remembers nothing about devices.

Store one row per message in a relational database such as
[PostgreSQL](../core-technologies/postgresql.md). The row holds the
conversation, a _sequence number_ (1, 2, 3 within that conversation), the
sender, the client message ID, and the text. A second table lists who is in
which conversation.

**Sending a message:**

1. The app sends the text and its client message ID over ordinary HTTPS.
2. A server checks that the sender belongs to the conversation.
3. In one _transaction_, it adds one to the conversation's counter and inserts
   the message with that number. A transaction is a group of changes that
   happens completely or not at all. The database locks the counter's row until
   the transaction ends[^pg-lock], so a second message waits its turn. That is
   why no reader can see number 8 before number 7 exists.
4. A uniqueness rule on sender and client message ID rejects a retry, and the
   server returns the number already stored.
5. The app shows "sent".

**Receiving:** the device says "in conversation 12 I have up to 7, in
conversation 31 up to 4", and the server returns whatever is higher.

```mermaid
flowchart TD
    accTitle: Devices polling one message table
    accDescr: Sending devices and receiving devices both call application servers. The servers write messages to a database, and receivers ask the servers for new ones every few seconds.
    S[Sender] -->|send| A[Application servers]
    R[Recipients] -->|anything new, every few seconds| A
    A --> D[(Message table)]
```

_Figure: The server never starts a conversation with a device, so it never has
to know where one is._

- **Good at:** simplicity. Order and durability come from the database, offline
  devices need no special path, and any server can answer any request.
- **Costs:** delay, or waste. A message waits up to one interval for the next
  poll, so meeting our one second needs a poll about every second. That is 20
  million requests a second, to find at most 700,000 deliveries at peak. More
  than 96 of 100 polls find nothing.
- **Breaks when:** many devices are online or the delay must be small. At 30
  seconds the load falls to 670,000 a second and chat stops feeling live.

_Long polling_, where the server holds each request open until there is news,
removes the delay. It brings Solution 2's problem, though, because a new message
must find the right request to wake. See
[long polling](../networking-and-security/realtime-delivery.md#polling-long-polling-and-push).

### Solution 2 — Gateways, a message store, and a registry

Now the server pushes. Each app opens a
[WebSocket](../core-concepts/networking-essentials.md#long-lived-connections): a
connection that starts as an HTTP request, then stays open so that either side
can send at any time[^ws]. Four kinds of part do the work:

- **[Gateways](../networking-and-security/realtime-delivery.md#connection-gateways)**
  hold the connections and pass bytes. They hold no chat logic, so they rarely
  need a restart, which would drop 100,000 connections.
- **Chat servers** check permissions, store messages, and decide who gets them.
  They keep nothing between requests, so any of them can take any message.
- **The registry** is a fast in-memory table from a user to their connected
  devices and the gateway holding each, for example in
  [Redis](../core-technologies/redis.md). Each entry is renewed every five
  minutes and expires after ten, so those left by a crashed gateway disappear.
  Renewing 20 million entries takes 67,000 writes a second. An old entry does no
  harm, because the gateway it names no longer has the device and drops the
  message.
- **The message store** is [Cassandra](../core-technologies/cassandra.md), a
  database spread over many machines that takes heavy write traffic and keeps
  three copies. Messages of one conversation and one month sit together, sorted,
  so a page of history is one read from one place. Discord describes the same
  layout: partition by channel and time window[^discord].

There are many chat servers and no shared counter, so the servers number
messages with
[Snowflake IDs](../data-and-storage/unique-id-generation.md#snowflake-ids). Such
an ID is a number made of the current time, the server's own number, and a small
counter. Any server can make one without asking anyone, and sorting by it sorts
roughly by time. Discord uses such IDs for messages[^discord].

```mermaid
sequenceDiagram
    accTitle: Sending a message through gateways
    accDescr: The sender's message reaches a chat server, which saves it and confirms it to the sender. The server then asks the registry where the recipient is and pushes the message through that gateway.
    participant A as Alice
    participant C as Chat server
    participant S as Store
    participant R as Registry
    participant B as Bob
    A->>C: message, client ID
    C->>S: save with a new ID
    C-->>A: sent
    C->>R: where is Bob?
    R-->>C: gateway 17
    C->>B: push via gateway 17
    B-->>C: delivered
```

_Figure: Saving comes before "sent", and the push comes last. Nothing remembers
that the push is still owed. The gateways are left out._

If Bob is offline, nothing is pushed to him. When he reconnects, his app asks
each recent conversation for messages newer than the newest ID it holds.

- **Good at:** speed with little waiting and no empty requests. The store keeps
  one copy of the message however large the group. Slack's live delivery is a
  relative of this design. A server chosen by channel sends each message to the
  gateway servers whose users are in that channel[^slack].
- **Costs:** a registry to keep, and careful catch-up. The IDs come from
  different clocks, so a message can be saved just after another with a slightly
  higher ID. If message 1007 is saved first, Bob's phone reads it. A moment
  later 1005 is saved, and its push is lost. When the phone next asks for
  messages "after the newest I have", it asks for more than 1007 and skips 1005
  for good. So it must ask from a few seconds earlier and discard what it
  already holds. That overlap is a guess about the worst clock and the slowest
  write.
- **Breaks when:** a push is lost while the device stays connected: the chat
  server crashes after saving, or the registry is briefly wrong. In the figure,
  that crash falls between "sent" and "where is Bob?". Alice sees "sent" and the
  message is safe in the store, but nothing tells Bob to look. He sees it at his
  next reconnect, which may be hours away. To fix that, you need a list of what
  each device is still owed, which is Solution 3.

### Solution 3 — A log and a per-user inbox

Store "what each user is owed", and let devices read it at their own pace.
Gateways, registry, and message store stay. There are two additions:

- **A log** is a list that is only ever added to at the end, and it gives each
  entry the next number, its _offset_. [Kafka](../core-technologies/kafka.md) is
  a durable log, one that survives crashes, split into many _partitions_, which
  are separate logs that run side by side. Entries with the same key go to the
  same partition. A _consumer group_ is a team of programs that share the work,
  and within it one member at a time reads each partition, in order[^kafka]. We
  use two logs, a **conversation log** keyed by conversation ID and a **user
  log** keyed by user ID.
- **An inbox** is a table per user of everything that happened to them, ordered
  by the offset in the user log. A device stores one number, its _cursor_: the
  last inbox entry it has safely saved.

```mermaid
flowchart TD
    accTitle: A conversation log feeding per-user inboxes
    accDescr: A device sends through a gateway into the conversation log. A conversation worker numbers and stores each message and writes one entry per member into the user log. An inbox worker fills each member's inbox, and devices read it through the gateways.
    D[Devices] <--> G[Gateways and chat servers]
    G -->|append| C[[Conversation log]]
    C --> W[Conversation worker]
    W -->|keep history| M[(Message store)]
    W -->|one entry per member| U[[User log]]
    U --> I[Inbox worker]
    I --> B[(Inboxes)]
    B -->|read after cursor| G
```

_Figure: A message is stored once as history and copied once per member to be
delivered. The gateways serve reads from the inboxes._

**Step by step:**

1. Alice's message arrives with its client message ID. A chat server checks she
   is a member and appends it to the conversation log.
2. The log answers once every up-to-date copy of the partition has the
   entry[^kafka]. Configure it to require at least two, so that one dead machine
   cannot take the only copy. Alice sees "sent".
3. The _conversation worker_, a program that processes the conversation log,
   reads the partition and looks up Alice's client message ID. It looks among
   all IDs of this conversation, whoever sent them. If the ID is recorded with a
   different offset, the worker drops the message as a repeat.
4. A new ID gets the conversation's next _sequence number_: 1, 2, 3, with no
   holes. The worker records the ID with that number and the offset, and saves
   the message. Then it appends one entry per member, Alice included, to the
   user log. Last, it commits, that is, notes how far it read. Every member
   sorts by the number.
5. The _inbox worker_, which processes the user log, writes each entry into that
   user's inbox, one after another. Then it sends a hint to each connected
   device through its gateway: "your inbox has something new". The hint may
   carry the message, so that an open conversation shows it at once. If the hint
   is for an offline phone, it also asks the phone maker's push service to show
   a notification.
6. A device reads "entries after my cursor", saves them, moves its cursor, and
   tells the server.

Bob's inbox holds entries at 318, 325, and 331. His laptop has saved all three,
so its cursor is 331. His phone was in a tunnel after 318 and missed both hints.
When it is back, it asks for entries after 318 and gets 325 and 331. The server
never had to know which pushes had failed.

"Sent" comes before the number exists, so the answer in step 2 carries none.
Alice's app shows the message last until its number arrives through her inbox.

**Why number each conversation.** The offset already gives an order, but many
conversations share a partition, so one conversation's offsets have holes. With
its own count, a device that holds 40 and receives 43 knows that it misses two.
The unread count is the newest number minus the last one read. A
[browser client](../../frontend-engineering/interview-problems/chat-client.md#solution-2--a-live-connection-and-a-cache-in-memory)
builds on both. The worker saves each message before it numbers the next, so
whoever sees 43 can also read 42.

**Why a crash loses nothing.** If a worker dies before committing, another one
replaces it and reads the same entries again. Before it looks up its first ID in
a conversation, it reads the highest number saved there. It counts on from that.
An entry whose ID is recorded with the _same_ offset was started before the
crash, so it keeps its recorded number. The count never goes down, and a
recorded number above it moves it up. The new worker therefore writes the same
rows with the same keys.

Alice's message sits at offset 905. The worker numbers it 41, saves it, and dies
after it wrote Alice's entry but not Bob's. The new worker finds 41 as the
highest number and reads offset 905 again. The ID is recorded with offset 905,
so the message stays 41, and Bob gets his entry. Alice's app had also sent the
message again, and that copy sits at 908. Its ID is recorded with 905, so the
worker drops it. The next new message becomes 42.

An old worker that was only paused, and wakes up, computes the same numbers, but
only because of that order. If it looked up the ID first, it could find nothing,
pause, and then read a number that has moved on. It would number an old message
a second time. The workers' reads and writes, and reads of history, must ask a
[majority of the copies](../core-technologies/cassandra.md#consistency-per-query).
Then one worker sees what the other wrote, and a reader who has 43 finds 42. In
Cassandra, inserting an existing key overwrites it[^cql]. A repeated append to
the user log can create a second inbox entry, which the device recognizes by
conversation and number, and ignores. The system delivers _at least once_ and
the reader removes the extras. See
[processing each message exactly once](./process-exactly-once.md).

**Why the order holds.** One conversation is one partition, read by one worker,
so its entries reach each user log in order. One user is one partition of the
user log, read by one inbox worker, which finishes each write before the next.
So once entry 41 is visible, every earlier entry is too, and a cursor never
jumps over a late one. Inbox positions are offsets, so they do have holes, since
users share a partition. That is why a device asks its inbox for "after 40",
never for "41".

**Why copy per member.** A returning device then asks one question instead of
one per conversation. The price is writes, because 70,000 messages a second
become 350,000 inbox entries. This is
[fan-out on write](../reliability/fan-out-and-fan-in.md#fan-out-on-write-and-on-read),
and the 200-member limit bounds it. Facebook Messenger's Iris used the same
idea: one ordered queue of updates per user. The queue keeps a separate position
for the app and for the storage system[^iris].

**How big are the inboxes?** 2 billion messages × 5 entries × 300 bytes = 3 TB a
day. If you keep 30 days, that is 90 TB, or 270 TB with three copies. A device
away longer than that reloads its recent conversations from history and starts a
new cursor.

- **Good at:** losing nothing. Offline, reconnecting, a second device, and a
  crashed server are all the same operation: read after the cursor.
- **Costs:** two logs and two kinds of worker to run, five extra writes for an
  average message, and an extra round trip when a hint arrives.
- **Breaks when:** groups grow large, because one message becomes one write per
  member. It also depends on keys staying in their partition. See
  [Failure modes](#failure-modes).

## Comparison

| Requirement                  | 1. Poll a message table      | 2. Gateways, store, registry             | 3. Log and per-user inbox       |
| ---------------------------- | ---------------------------- | ---------------------------------------- | ------------------------------- |
| Delivery within one second   | Only with 20 million polls/s | Yes                                      | Yes, through more steps         |
| "Sent" is never lost         | Stored in one database       | Stored, but a push can be forgotten      | Stored, and owed until read     |
| Same order for everyone      | Counter in a transaction     | ID order, with an overlap on catch-up    | Counter kept by one worker      |
| No duplicates shown          | Unique client message ID     | Client message ID, device drops overlaps | The same, plus device drops     |
| Offline and extra devices    | No special path              | Ask every conversation                   | Read one inbox after one cursor |
| Writes for one group message | 1                            | 1                                        | 1 plus one per member           |
| Parts to run                 | Database                     | Gateways, registry, store                | Those, two logs, two workers    |

## Recommendation

**Pick Solution 3.** One requirement decides it: a message shown as "sent"
reaches every device even when something crashes halfway. Solution 2 keeps the
message but forgets who did not get it, and Solution 3 writes that down. It also
gives a clean order without trusting clocks. Each of its extra steps is one
small write, so they should fit inside one second, but measure it.

**Choose differently when:**

- **It is a chat feature inside a product** with a few thousand users online.
  Solution 1 with a poll every few seconds is one database and no new machinery.
  Start there, if a few seconds of delay are acceptable.
- **Conversations have thousands of members.** One write per member is too much.
  Use Solution 2's single copy, keep devices online-only for pushes, and have
  them fetch a channel when the user opens it.
- **Both kinds exist.** Combine the two, the
  [hybrid](../reliability/fan-out-and-fan-in.md#the-celebrity-problem-and-the-hybrid).

### Receipts, presence, and reconnecting

The recommendation still needs these three. They work the same way in Solution
2, and more slowly in Solution 1.

**Receipts** tell the sender how far a message got, in three marks:

- _sent_: the service stored the message and answered
- _delivered_: a recipient's device saved it and confirmed
- _read_: the app reported showing it

Store delivered and read as two numbers per member and conversation, such as
"read up to sequence 812". Solution 2 has no such sequence, so it stores the ID
of the last message instead. One report then covers twenty messages, whereas a
row per message and reader would outnumber the messages themselves. Push changes
to the sender when connected, and let a returning device fetch the current
numbers. If one update is lost, the next one corrects it.

**[Presence](../networking-and-security/realtime-delivery.md#presence)** is
whether a user is online. A user is online while any device has a connection.
When the last one disconnects, record "last seen". Phones can vanish without
saying goodbye, so the app and gateway exchange a small _ping_[^ws]. This design
sends one every 30 seconds, and two missed ones close the connection. Do not
announce every change to every contact: phones blink in and out of signal all
day. Send presence only for people on the user's screen, which is what Slack
does[^slack].

**Reconnecting.** When a gateway dies, 100,000 apps notice at once. If all
return immediately, they can knock over the next one. So each app waits a random
delay first, and longer after each failure[^ws]. Spread over five seconds, that
is 20,000 connections a second across the other gateways. This sudden rush of
clients is a [thundering herd](../reliability/thundering-herd.md).

## Failure modes

- **A hint is lost while the connection stays up.** Each device also checks its
  inbox every five minutes, which is 20 million ÷ 300 ≈ 67,000 cheap reads a
  second, and on every reconnect.
- **The phone is asleep.** The phone maker's push service is a courtesy, not the
  delivery. Google's can discard an app's waiting messages when more than 100
  pile up, and expects the app to sync with its server[^fcm].
- **The partition count changes.** Keys then move to other partitions. Unlike
  the other failures here, this can put messages out of order or hide them
  behind a cursor. So choose a generous count once, say 1,000. If either log
  must change, stop appending to it, let its workers finish, and only then
  switch. Otherwise two workers could number one conversation at once, or a new
  inbox entry could overtake an old one. In the user log, the new offsets may
  also be lower than a device's cursor. Prefix every inbox position with a
  generation, a counter that grows with each change, so that new positions still
  sort after old ones.
- **One conversation is very busy.** All its reads and writes land on the same
  partition and the same storage machines. Discord met this as
  [hot partitions](../core-concepts/sharding.md#hot-shards-and-skew) and put a
  service in front of the database that merges identical simultaneous
  reads[^discord].

## In an interview

**Open with** three questions: How large can a group be? How many devices per
person? What must a server crash not lose?

**Then go** in this order:

- connections
- the send path
- the point where you promise "sent"
- order
- catching up
- only then, receipts and presence

**Say it in one breath:**

"Devices hold WebSockets to gateways. A send is appended to a log partitioned by
conversation, which fixes the order. A worker copies it into each member's
inbox. Devices read their inbox from a cursor, and the push only tells them to
look."

**Expect these follow-ups:**

- _Why not order by the sender's clock?_ Clocks disagree and users can change
  them. See [time and clocks](../distributed-coordination/time-and-clocks.md).
- _Is delivery exactly once?_ No. The network delivers at least once, and the
  client message ID and sequence number let the reader drop the extras.

## Self-check

<details>
<summary>Alice taps send, the answer is lost, and her app sends again. What stops Bob seeing the message twice?</summary>

Both attempts carry the same client message ID and reach the same partition. The
worker records the ID with the first copy's offset. It drops the later copy,
because that one has the same ID at a different offset.

</details>

<details>
<summary>Why can a device not simply trust the pushes it receives?</summary>

A push can be lost or never sent, and the device cannot notice what did not
arrive. The inbox and a cursor turn "what did I miss?" into one reliable
question.

</details>

<details>
<summary>The conversation worker crashes after filling half of a group's entries. What happens?</summary>

It did not commit, so its replacement processes the message again. It finds the
ID recorded with the same offset, and reuses the sequence number stored there.
Members served the first time get a second inbox entry, which their devices
ignore. The rest get their first.

</details>

<details>
<summary>Why can a device's cursor never jump over a late inbox entry?</summary>

One user is one partition of the user log, and one inbox worker reads it. That
worker finishes each write before it starts the next, so once an entry is
visible, every earlier entry is visible too.

</details>

## Related

- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) —
  polling against push, gateways, and presence in depth.
- [Message Queues and Streams](../core-concepts/message-queues.md) — how a
  partitioned log keeps order and redelivers.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — copying on write
  against gathering on read.
- [Design a Notification System](./notification-system.md) — reaching a phone
  whose app is closed.
- [Design a Chat Client](../../frontend-engineering/interview-problems/chat-client.md)
  — the browser side of this system.

## Sources

[^pg-lock]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/explicit-locking.html>

[^ws]:
    Fette, Melnikov. "The WebSocket Protocol." RFC 6455, sections 1, 5.5.2, and
    7.2.3, IETF, 2011. <https://www.rfc-editor.org/rfc/rfc6455.txt>

[^wa2m]:
    WhatsApp. "1 million is so 2011." WhatsApp Blog, 2012.
    <https://blog.whatsapp.com/1-million-is-so-2011>

[^wa]:
    Meta. "How WhatsApp enables multi-device capability." Engineering at
    Meta, 2021.
    <https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/>

[^discord]:
    Ingram. "How Discord Stores Trillions of Messages." Discord, 2023.
    <https://discord.com/blog/how-discord-stores-trillions-of-messages>

[^slack]:
    Thangudu. "Real-time Messaging." Engineering at Slack, 2023.
    <https://slack.engineering/real-time-messaging/>

[^kafka]:
    Apache Kafka. "Design." Kafka 4.4 documentation.
    <https://kafka.apache.org/44/design/design/>

[^cql]:
    Apache Cassandra 5.0 documentation. "Data Manipulation."
    <https://cassandra.apache.org/doc/5.0/cassandra/developing/cql/dml.html>

[^iris]:
    Fein. "Building Mobile-First Infrastructure for Messenger." Engineering at
    Meta, 2014.
    <https://engineering.fb.com/2014/10/09/production-engineering/building-mobile-first-infrastructure-for-messenger/>

[^fcm]:
    Google. "Receive messages in Android apps." Firebase Cloud Messaging
    documentation.
    <https://firebase.google.com/docs/cloud-messaging/android/receive-messages>
