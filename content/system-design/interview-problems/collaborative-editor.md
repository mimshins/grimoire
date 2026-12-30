---
title: Design a Collaborative Editor
summary:
  Several people type in one document at once. The hard parts are keeping every
  copy equal without losing anyone's words, offline edits, and a server that can
  die.
type: problem
status: reviewed
tags: [distributed-systems, concurrency, replication, consistency]
last-verified: 2026-12-30
requires:
  - ../networking-and-security/realtime-delivery.md
  - ../concurrency-and-transactions/atomic-operations.md
---

# Design a Collaborative Editor

## TL;DR

- Send **operations**, small changes such as "insert r here". Saving the whole
  document lets one person silently erase another.
- Recommended: a **CRDT**, a data type whose copies can merge in any order,
  relayed through **one server per document** that checks access and saves.
- The deciding requirement is that a person can work offline for hours and lose
  nothing. The price is extra data for every character.
- If nobody needs long offline work, **operational transformation** through that
  server is an equally serious answer.

## The problem

"Design an editor like a shared online document. Several people open the same
document, type at the same time, and see each other's changes almost at once."

One person editing is easy, because the program holds the text and saves it. Now
give Ann and Ben a copy each of the word `cat`. Ann types an `r` to make `cart`.
At the same moment Ben types an `s` to make `cats`. Both then save.

If each save sends the whole text, the later one replaces the earlier one. The
server ends with `cats`, Ann's `r` is gone, and nobody is told. This is a
[lost update](../concurrency-and-transactions/atomic-operations.md#the-read-modify-write-cycle).

The better idea is to send what changed. An _operation_ is one small edit:
"insert `r` at position 2" or "delete the character at position 5". A position
counts the characters before it, so position 0 is the very start. Operations
have their own trap:

- Ben's operation is "insert `s` at position 3", which was the end of `cat`.
- By the time it reaches Ann, her copy reads `cart`, and position 3 is between
  `r` and `t`.
- Applied as sent, it gives Ann `carst`, while Ben, who receives Ann's `r`, has
  `carts`.

The two screens now differ, and they will stay different. Try each way of
sending the change:

```figure
name: concurrent-edit
alt: Ann and Ben each add one letter to the word cat. Stepping through shows the server's copy and both screens for five ways of sending the change.
method: raw
guide:
  - "**Three rows** are three copies of one word: Ann's screen, the server, and Ben's screen. An underlined letter is new."
  - "**The note** beside a name is what that person sends to the server."
  - "**v7 and v8** are version numbers, and the server adds one for each save it accepts."
  - "**Position** counts the letters before the insertion point, so position 0 is the start."
  - "**After a** names a character, not a position. Real systems use a hidden ID per character."
  - "**Try** all five methods for three steps. Watch which ones lose a letter or split the copies."
```

_Figure: Sending positions unchanged splits the copies. Adjusting the positions,
or naming characters, keeps both letters._

So the design has to do two things at once. Typing must feel instant, so a
screen cannot wait for the server before showing a letter. And every copy must
end up the same, with both people's words in it.

## Requirements

**It must** do these things:

- let several people edit one document and see each other's changes
- show where the others' cursors are, and who is here
- keep working while a person is offline, and merge their edits afterwards
- undo your own changes
- save the document with its history, and open it again quickly
- let the owner decide who may read, comment, or edit

**How well.** These are givens of the exercise:

- At the busiest moment 500,000 people are connected.
- One in five of them is typing, at five changes a second each.
- At most 100 people edit one document at a time, and in the worst case 50 of
  them type at once.
- Your own typing appears at once. 95 of 100 changes reach other connected
  people within 500 milliseconds.
- A person can work offline for a whole flight, ten hours, and lose nothing.
- A change the server confirmed is never lost, even when a server dies.
- Removing someone's access takes effect within ten seconds.
- A document holds about 100 KB of text, and a busy one collects 500,000 changes
  over its life.

**Out of scope:** rich formatting, tables, and images, because each adds kinds
of operation without changing the shape of the system. Comments too, which need
the same "which place?" answer as a cursor. And end-to-end encryption, where the
server cannot read the text, which would be a design of its own.

**Assumptions,** each worth saying aloud:

- _A person is online most of the time._ Offline work is real, such as a flight,
  but it is the exception.
- _One company runs the service,_ so it can require every change to pass through
  its servers.
- _A merge keeps characters, not meaning._ If two people rewrite one sentence,
  both versions appear, because no algorithm knows which was right.

## Estimates

**Changes.** 500,000 connected × 1 in 5 = 100,000 typing. At five changes a
second, that is **500,000 changes a second**. We allow 50 bytes for a stored
change (position, character, author, number, and time), so 25 MB a second.

Saving whole documents instead, say every two seconds per typing person, moves
100,000 × 100 KB ÷ 2 = **5 GB a second**, 200 times as much.

_Decides:_ send operations.

**The busiest document.** 50 typing × 5 = 250 changes a second arrive. Sending
each one on to the other 99 people is 24,750 messages a second. If the server
instead bundles what arrived and sends ten bundles a second to each of 100
people, that is 1,000 messages a second.

_Decides:_ bundle for about 100 ms, which still fits the 500 ms budget.

**History.** 500,000 changes × 50 bytes = 25 MB, for a document whose text is
100 KB. The history is **250 times the text**.

_Decides:_ opening a document must not replay it all.

**Servers.** We assume one server holds 20,000 connections, a modest figure so
that one crash disturbs few people. 500,000 ÷ 20,000 = 25 servers, and we run 35
so that some can fail or be upgraded.

_Decides:_ documents are spread over many servers, so a new connection has to
find the right one.

## Three solutions

All three share some parts. A **database** keeps data that must survive a
restart. A **server** is a program that the apps talk to over the network. And
every app numbers its changes, so the server can recognize one that is sent
twice after a lost reply. Applying it once, however often it arrives, is called
being [idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys).

### Solution 1 — Lock paragraphs and save with a version check

The simplest way to merge two edits is to prevent them from meeting. Cut the
document into paragraphs, and give each one a row in a database such as
[PostgreSQL](../core-technologies/postgresql.md). The row holds the text, its
place in the document, and a **version number** that grows with every save.

**Editing a paragraph:**

1. Ann opens the document. A server checks her access and returns every
   paragraph with its version.
2. Ann clicks into paragraph 3. Her app asks to lock it. The lock is a
   [lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease),
   a lock that expires, here after 30 seconds unless the app renews it. A closed
   laptop then cannot block the paragraph for good.
3. Others see "Ann is editing" on that paragraph and cannot type in it.
4. Every two seconds Ann's app saves the paragraph and says which version it
   started from: "write this if the version is still 7".
5. The database writes and sets version 8, or refuses because the version moved.
6. Other apps ask every two seconds for paragraphs that changed.

The check in step 4 is the part that protects data, because the lock can fail.
Ann's lease may expire while her laptop sleeps, and Ben may take the paragraph.
He starts from version 7 too, and his save makes it 8. Her late save says "if
the version is still 7" and is refused, so it cannot bury Ben's work. This is
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set).
The database row decides who wins, so any application server can handle any
request.

- **Good at:** simplicity. There is no merge rule, the servers remember nothing
  between requests, and the text in the database is always readable.
- **Costs:** people cannot type in the same paragraph, and others see changes
  seconds late.
- **Breaks when:** someone goes offline. Their lease expires and others edit, so
  on return every paragraph that someone else saved is refused. The app can only
  show both texts and ask a person to merge them. It also fails our 500 ms
  target.

### Solution 2 — Operational transformation through one server per document

Now let everyone type anywhere. _Operational transformation_ (OT) keeps plain
positions, and **adjusts a position** to account for changes its author had not
seen. In the example, Ann's `r` went in before position 3, so Ben's "insert `s`
at 3" becomes "insert `s` at 4", and both get `carts`.

Adjusting is manageable if one place decides the order of changes. So each open
document is owned by **one server**, and everyone editing it connects there.

The parts:

- **A WebSocket** from each app: a connection that stays open, so either side
  can send at any time. See
  [long-lived connections](../core-concepts/networking-essentials.md#long-lived-connections).
- **A router** that sends a new connection to the document's owner.
- **An owner table** saying which server holds each document, as a lease, so
  that there is one owner at a time.
- **The document server**, which keeps the current text in memory and puts the
  changes in order.
- **An operation log** in a database: a list that only grows, one row per
  accepted change, numbered 1, 2, 3 for each document. These numbers are
  _revisions_. A row also keeps the app's own change number, so that a resent
  change is recognized.
- **Snapshots** in object storage: the whole text as of some revision, so that
  nobody has to replay the log from the start.

**Typing a letter:**

1. Ben types `s`. His screen shows `cats` at once, and his app records "insert
   `s` at 3, made on revision 41", the last one it received.
2. It sends the operation. Until the server answers, it sends nothing else and
   collects further typing in a buffer. Google Docs and Google Wave both
   describe this rule of one unconfirmed batch[^gdocs][^wave]. It lets the
   server keep one history instead of tracking a separate state for every
   client[^wave].
3. Ann's "`r` at 2" arrived first and became revision 42. The server transforms
   Ben's operation against it, which gives position 4.
4. It writes the result to the log as revision 43. Only then does it confirm to
   Ben and send revision 43 to everyone else.
5. Ben receives revision 42 while his `s` is unconfirmed, so his app transforms
   the `r` against it. Position 2 is before 3, so it stays, and he reads
   `carts`.
6. Ann receives "`s` at 4" and reads `carts`. A third person who typed nothing
   applies 42 and then 43, with the same result.

An app holding unconfirmed typing also adjusts that typing to each operation it
receives, so that it still fits the newer text.

```mermaid
sequenceDiagram
    accTitle: Two concurrent inserts through one document server
    accDescr: Ann and Ben both send changes based on revision 41. The server logs Ann's first, adjusts Ben's position, logs it, and sends each person the other's change.
    participant A as Ann
    participant S as Server
    participant L as Log
    participant B as Ben
    A->>S: r at 2, from rev 41
    B->>S: s at 3, from rev 41
    S->>L: rev 42: r at 2
    S-->>A: confirmed, rev 42
    S-->>B: rev 42: r at 2
    S->>L: rev 43: s at 4
    S-->>B: confirmed, rev 43
    S-->>A: rev 43: s at 4
```

_Figure: The server's order is the official one. Ben's position moves from 3 to
4 because of a change he had not seen._

The adjustment for one change against an earlier one, on plain text, is this:

- An insert before your position moves you right by its length. So does an
  insert at the very spot of the character you are deleting.
- A delete before your position moves you left by one.
- Two inserts at the same position are ordered by a fixed rule, such as the
  authors' names, which every copy must share.
- Two deletes of the same character leave the second with nothing to do.

A script checks these rules on 196 pairs of edits to a four-letter word, and
each pair ends in the same text whichever goes first[^script]. Real editors have
many more kinds of operation, and each pair of kinds needs its own correct rule.

- **Good at:** instant typing with little extra data. A copy is plain text plus
  a few unconfirmed operations, and the server sees every change before it
  counts. Google described Google Docs adopting this design in 2010[^gdocs].
- **Costs:** a routing layer and servers that hold state, plus merge rules that
  are easy to get subtly wrong.
- **Breaks when:** copies drift far apart. Classic OT transforms each operation
  on one side against each on the other, so merging cost grows at least with the
  product of the two[^egw]. Say Ann returns with 10,000 changes and others made
  100,000: that is a billion transforms[^script]. Joining neighboring changes
  into one reduces this[^wave]. In a study published in 2025, the authors' own
  OT code needed 61 minutes to merge one heavily branched editing history[^egw].

### Solution 3 — A CRDT that syncs between any copies

A _CRDT_ (conflict-free replicated data type) is a data type whose copies,
called _replicas_, can each change on their own. Replicas that received the same
changes show the same result, in whatever order those arrived, so no server has
to decide an order. The promise covers equal copies and says nothing about
sense. If Ann and Ben each rewrite one sentence, every copy shows the same two
versions of it.

For text, the trick is to stop using positions. Every character gets a
permanent, unique ID. Say the letters of `cat` have the IDs 1, 2, and 3. Ann's
change says "`r`, ID Ann-1, after 2". Ben's says "`s`, ID Ben-1, after 3".
Neither statement becomes wrong when the other arrives. When two inserts name
the same neighbor, a fixed rule on their IDs orders them.
[Conflicts and CRDTs](../distributed-coordination/conflict-resolution.md#text-that-several-people-edit)
explains the theory and its corner cases.

A deleted character usually cannot vanish, because a change still on its way may
name it, so it stays as a hidden marker, a _tombstone_[^yrepo]. If Ann deletes
the `t` of `cat` while Ben's "`s` after 3" is on its way, her app still needs to
know where 3 was. With the marker in place, it puts the `s` there and shows
`cas`. Use a library for all this, such as [Yjs](https://docs.yjs.dev/) or
[Automerge](https://automerge.org/). Yjs documents that its updates can be
applied in any order and more than once, with the same result[^yupd].

**Typing and syncing:**

1. Ben types `s`. His app adds it to its own replica, shows `cats`, and saves
   the replica on his device. It works the same with or without a network.
2. When connected, it sends the server the small _update_ the library produced,
   which says "`s` after 3".
3. The server checks that Ben may edit, adds the update to the log, confirms it,
   and passes it on. It adjusts nothing.
4. Ann, who reads `cart`, finds character 3, the `t`, and puts the `s` after it.
   Ben puts her `r` after character 2, the `a`. Both now read `carts`.
5. After a disconnection, the two sides compare a short summary of what each
   already has, called a _state vector_ in Yjs. Each then sends only what the
   other lacks[^yupd].

```mermaid
flowchart TD
    accTitle: CRDT replicas syncing through a relay server
    accDescr: Each editor keeps a full replica on their device. A document server checks permissions, logs updates, and passes them to the other replicas.
    A[(Ann: replica<br/>on her device)] <-->|updates| S[Document server:<br/>check, log, relay]
    B[(Ben: replica<br/>offline for now)] <-.->|syncs later| S
    S --> L[(Update log and<br/>snapshots)]
```

_Figure: The server checks and stores, and each replica merges. The data type
needs no server, so two devices on one network could sync directly._

- **Good at:** offline work, which is the same operation as online work with a
  longer delay. It also survives a server change, or two servers for one
  document, without corrupting the text.
- **Costs:** memory and storage for IDs and tombstones. The 2025 study found
  that even the best CRDT libraries used over ten times the memory of OT to view
  and edit a document[^egw]. Its authors proposed a competing method, Eg-walker,
  so read it with that in mind. It sends positions like OT and builds CRDT data
  only while merging. Libraries also improve: Automerge reported in 2025 that
  version 3 cut its memory use by more than ten times[^am3].
- **Breaks when:** history grows without limit on a weak device. It also breaks
  when the server must **change** an edit, because it can only accept or refuse
  one. Later updates may build on a refused one, so the app that sent it has to
  drop its copy and reload.

## Comparison

| Requirement                 | 1. Locks and versions   | 2. OT, one server per document     | 3. CRDT through a server             |
| --------------------------- | ----------------------- | ---------------------------------- | ------------------------------------ |
| Two people in one paragraph | No                      | Yes                                | Yes                                  |
| Own typing appears at once  | Yes                     | Yes                                | Yes                                  |
| Others within 500 ms        | No, up to about 4 s     | Yes                                | Yes                                  |
| Ten hours offline           | Manual merge            | Possible, merge can be very slow   | Yes                                  |
| Undo your own changes       | Save the old text back  | Reverse operation, transformed     | Reverse operation, by the library    |
| Removing access             | Next request refused    | Close connection, refuse pending   | Close connection, refuse pending     |
| Server checks each change   | Yes                     | Yes, and can adjust it             | Yes, accept or refuse only           |
| Extra data per character    | None                    | None in the live text              | An ID, and tombstones                |
| Who must get merging right  | Nobody                  | You or your library, per operation | The library                          |
| If the document server dies | Nothing special happens | Editing pauses until a new owner   | Local typing continues, then resyncs |

The 4 seconds is one save interval plus one polling interval, and the average
wait is half of that. In Solution 1, undo works only while nobody else has saved
that paragraph.

## Recommendation

**Pick Solution 3:** a proven CRDT library, synced through one server per
document. One requirement decides it: ten hours offline with nothing lost. A
CRDT treats that as ordinary syncing, and you write no transform functions of
your own. The server keeps the jobs that need a central point, which are
checking access, saving, and relaying.

**Choose differently when:**

- **Nobody needs long offline work, and documents are very large or devices
  weak.** Pick Solution 2. It keeps the live document small. It is also right
  when the server must rewrite changes, not only accept or refuse them.
- **One person edits at a time in practice,** as in a settings page or a wiki.
  Pick Solution 1. A version check is one column and one condition, and a
  refused save is rare.
- **There is no central server,** or the devices sync with each other. Only
  Solution 3 works.

### Cursors and presence

_Presence_ is who has the document open and where their cursor is. It changes
constantly and is worthless a minute later, so it is **kept in memory and never
logged**.

A cursor stored as "position 3" drifts when someone inserts before it, exactly
as an operation does. So store it as "after this character ID". With OT,
transform the cursor position like an insert.

Each app sends its cursor at most five times a second. In the busiest document
that is 100 × 5 × 99 = 49,500 messages a second unbundled, more than the typing
itself. So the server bundles cursors too, keeping only the newest one from each
person.

People also leave without saying goodbye. Each app therefore repeats its
presence regularly, and the others drop it after a silence. The Yjs presence
protocol uses 30 seconds[^yaw]. See
[presence](../networking-and-security/realtime-delivery.md#presence).

### Undo

Undo in a shared document should reverse **your** last change, not the last
change anyone made. Otherwise Ann presses undo and Ben's sentence disappears.

So each app keeps its own undo stack. Ann added `r`, then Ben added `s`. Ann's
undo sends a new operation that deletes her `r`, and the result is `cats`. It is
not a return to `cat`. With OT, that reverse operation is transformed past later
changes like any other. Yjs ships an undo manager that can track only changes
from chosen sources, and groups edits made close together into one step[^yundo].

### Saving and loading long histories

Saving happens in two layers:

1. **The log.** Append each accepted update before confirming it, so a confirmed
   change survives a crash. At 500,000 changes a second, spread the log over
   several database servers by document ID, and group writes for a few tens of
   milliseconds.
2. **A snapshot** of the merged document every 1,000 changes. In the busiest
   document that is every four seconds[^script].

Opening loads the latest snapshot and the log after it. That is 100 KB plus at
most 1,000 changes of 50 bytes, about 150 KB in place of 25 MB[^script]. This is
the [snapshot](../data-and-storage/cqrs-and-event-sourcing.md#snapshots)
pattern. A CRDT snapshot is somewhat larger than the plain text, because it
carries IDs and tombstones.

Old log rows can move to object storage, where they serve version history. With
OT, a client may return with a base revision older than the oldest row kept. The
server cannot transform its edits, so it must reload and redo them by hand. Set
that limit in weeks, not hours.

### Permissions

Each person has a role on each document: viewer, commenter, or editor. This is
an
[authorization](../networking-and-security/authentication-and-authorization.md#authorization-models)
decision, and the server makes it. An app that hides the typing cursor from a
viewer protects nothing, because anyone can send messages without the app.

- **Check at connect and on every update.** An open connection is not a standing
  permission[^owasp]. The server checks against the role it holds in memory.
- **Push removals to the owner.** On an access change, tell the document server,
  which closes the connection. A ten-second re-check covers a lost notice.
- **Refuse offline edits after removal.** When a removed person reconnects, take
  none of their pending updates, and leave their local text with them. Refuse
  all of them, because later updates can depend on earlier ones.
- **Check where the connection comes from.** A browser can attach your cookies
  to a WebSocket request that another website starts. So
  [verify the `Origin` header](../security/cross-origin-requests.md#fetch-metadata-and-origin)
  against a list of your own sites[^owasp].

This is where the central server pays off. With no server, a removed person's
device can claim that it made an edit before the removal. Ink & Switch's Keyhive
research project lists such backdated changes, and two administrators removing
each other at once, as hard cases[^keyhive]. As of December 2026 it had no 1.0
release[^keyhive].

### One owner per document, and what happens when it dies

The router looks up the owner table, or
[hashes](../core-concepts/consistent-hashing.md) the document ID to pick a
server for a document that has none. The owner renews a lease, say every three
seconds with a ten-second life.

When the owner dies, its lease runs out and another server claims the document.
It loads the snapshot and the log. The apps reconnect after a random delay, so
they do not all arrive at once, and each resends whatever was not confirmed.
Nothing confirmed is lost, because confirmation came after the log write. For
about ten seconds people keep typing locally but do not see each other.

The dangerous case is an old owner that was only frozen and wakes up. It must
not write. Each claim of ownership gets a higher number, and the log accepts a
write only with the current number, a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens).
In Solution 2, the old owner holds claim 4 and freezes at revision 42. The new
owner gets claim 5 and logs Ben's `s` as revision 43. When the old one wakes up,
it tries to log a change that Ann sent before the freeze, also as revision 43.
The log sees claim 4 and refuses.

The guard matters most for Solution 2, where two owners would hand out two
different orders and split the document. CRDT updates merge either way, so there
the risk is mainly that people on different servers stop seeing each other.

## Failure modes

- **The log database is down.** The server cannot confirm, so apps keep changes
  locally and show "not saved yet".
- **One document is extremely popular.** All of it lives on one server. Cap the
  editors, and serve extra readers from servers that subscribe to the owner.
- **A device loses its local storage while offline.** Those edits existed
  nowhere else, so no server can bring them back. Show clearly what is not yet
  synced.
- **A bad client sends an enormous or malformed update.** The history would keep
  it, so limit size and rate, and validate before logging.

## In an interview

**Open with** three questions: How long can people be offline? How many edit one
document at once? Must the server be able to refuse a change?

**Then go** from two inserts breaking, to OT or CRDT, to one owner per document
with the log before the confirmation, to snapshots. Leave cursors, undo, and
permissions for last.

**Expect these follow-ups:**

- _Why not lock the document?_ It prevents conflicts by preventing
  collaboration, and an offline lock holder blocks everyone.
- _Why one server per document if a CRDT needs none?_ For access checks, one
  place to save, and cheap fan-out.

## Self-check

<details>
<summary>Ann holds "cat" and inserts "o" at position 1. Ben deletes position 2, the "t". What must Ann's app do with Ben's delete?</summary>

Ann's copy is `coat`, where position 2 is now `a`. The insert came before Ben's
target, so the delete moves to position 3 and removes the `t`, leaving `coa`.
Applied unchanged, it would remove the wrong letter.

</details>

<details>
<summary>The owner server confirms a change and dies one millisecond later. Is the change safe?</summary>

Yes, because the server writes to the log before it confirms. The next owner
reads the log. If the server had died after logging but before confirming, the
app would resend, and the repeat would be recognized and ignored.

</details>

<details>
<summary>The requirement changes: nobody works offline, and documents are 10 MB on cheap phones. What changes?</summary>

The reason for choosing a CRDT is gone, and its extra data now matters. OT
through the same document server keeps the live copy close to plain text, so
Solution 2 is the better pick. Measure your CRDT library first, since their
memory use differs widely.

</details>

## Related

- [Conflicts and CRDTs](../distributed-coordination/conflict-resolution.md) —
  why replicas that merge in any order can agree.
- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) —
  connections, presence, and reconnecting.
- [Leases and Fencing Tokens](../distributed-coordination/leases-and-fencing.md)
  — keeping one owner per document, even when it freezes.
- [Design a File Storage and Sync Service](./file-sync.md) — the same offline
  problem for whole files, which are not merged.
- [Design a Kanban Board](../../frontend-engineering/interview-problems/kanban-board.md)
  — live shared editing in the browser, with the server ordering moves.
- [Offline-First](../../frontend-engineering/rendering-and-architecture/offline-first.md)
  — how a web app keeps working without a network.

## Sources

[^gdocs]:
    Day-Richter. "What's different about the new Google Docs: Making
    collaboration fast." Google Drive Blog, 2010.
    <https://drive.googleblog.com/2010/09/whats-different-about-new-google-docs.html>

[^wave]:
    Wang, Mah, Lassen. "Google Wave Operational Transformation." Version
    1.1, 2010.
    <https://svn.apache.org/repos/asf/incubator/wave/whitepapers/operational-transform/operational-transform.html>

[^egw]:
    Gentle, Kleppmann. "Collaborative Text Editing with Eg-walker: Better,
    Faster, Smaller." EuroSys, 2025. <https://arxiv.org/pdf/2409.14252>

[^yupd]:
    Yjs. "Document Updates." Yjs documentation. Accessed December 2026.
    <https://docs.yjs.dev/api/document-updates>

[^yrepo]:
    Yjs. "Yjs" README, section "Yjs CRDT Algorithm." Accessed December 2026.
    <https://github.com/yjs/yjs#yjs-crdt-algorithm>

[^yaw]:
    Yjs. "Awareness." Yjs documentation. Accessed December 2026.
    <https://docs.yjs.dev/api/about-awareness>

[^yundo]:
    Yjs. "Y.UndoManager." Yjs documentation. Accessed December 2026.
    <https://docs.yjs.dev/api/undo-manager>

[^am3]:
    Automerge. "Automerge 3.0." Automerge Blog, 2025.
    <https://automerge.org/blog/automerge-3>

[^owasp]:
    OWASP. "WebSocket Security Cheat Sheet." Accessed December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html>

[^keyhive]:
    Good, Mumm, Zelenka. "Keyhive: Local-first access control." Ink & Switch lab
    notebook, 2024 to 2026. <https://www.inkandswitch.com/keyhive/notebook/>

[^script]:
    Grimoire. `scripts/experiments/collaborative-editor.ts`: the estimates and
    the transform check, run with Node.
