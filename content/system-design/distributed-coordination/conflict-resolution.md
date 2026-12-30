---
title: Conflicts and CRDTs
summary:
  When two copies change without seeing each other, something must combine them.
  CRDTs are data types built so that every copy ends up with the same result.
type: concept
status: reviewed
tags: [replication, consistency, concurrency, distributed-systems]
last-verified: 2026-12-30
aliases: [CRDT, conflict-free replicated data type, conflict resolution]
terms:
  Concurrent write: "#when-two-copies-change-at-once"
  Last-write-wins: "#last-writer-wins"
  Sibling versions: "#keeping-both-versions"
  Strong eventual consistency: "#data-types-that-always-agree"
  OR-Set: "#data-types-that-always-agree"
  Operational transformation: "#text-that-several-people-edit"
requires:
  - ./time-and-clocks.md
---

# Conflicts and CRDTs

## TL;DR

- Two writes are **concurrent** when neither writer saw the other. Detect that
  first, because only concurrent writes need a conflict rule.
- **Last writer wins** is the cheapest rule. It converges by throwing one
  concurrent write away, and nobody is told.
- The alternatives keep more. You can store both versions for the application,
  or use a **CRDT**, a data type that merges in any order.
- For text, **operational transformation** adjusts positions, and a text CRDT
  gives every character a permanent identifier. Both can jumble concurrent
  passages.
- Convergence is not correctness. A merge cannot keep a name unique or stock
  above zero, so those rules need coordination.

## Why it matters

Some systems accept a write on one copy of the data before the other copies hear
of it. A database with
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication)
does this across regions. A notes app does it on a
[phone with no signal](../../frontend-engineering/rendering-and-architecture/offline-first.md#local-data-as-the-source).
A shared editor does it on every keystroke, because it cannot wait for a server.

The gain is that a write succeeds quickly, without waiting for the other copies.
The price arrives later, when two copies meet and disagree. A customer adds
bread to a cart on a laptop and removes milk on a phone that is offline. Which
cart is right?

A good conflict rule has to make the copies equal and also keep what each person
meant.

## How it works

### When two copies change at once

A _replica_ is one copy of the data that can accept writes. Two writes are
_concurrent_ when each replica made its write before the other's write arrived.
Time on a clock does not matter. A phone can be offline for a week, and its
edits are concurrent with that week's other writes. This is the
[happens-before](./time-and-clocks.md#happens-before) relation applied to
writes.

A replica detects concurrency with a _version vector_, which is one counter per
replica, stored with the value. A replica that accepts a write raises its own
counter. The vector is compared like a
[vector clock](./time-and-clocks.md#vector-clocks), but it counts the writes to
one piece of data, not every event in a process. The Dynamo paper uses the name
"vector clock" for it. If one vector is at least as high in every entry, that
version has seen the other and replaces it. If each is higher somewhere, the
writes are concurrent[^dynamo].

The cart starts at `[1, 0]`, with the laptop's counter first. Adding bread on
the laptop makes `[2, 0]`, and removing milk on the phone makes `[1, 1]`. Each
is higher in one entry, so neither device saw the other's edit. If the phone had
synced before its edit, it would hold `[2, 1]`. That is at least as high in both
entries, so it replaces `[2, 0]` and nothing is in conflict.

### Last writer wins

_Last writer wins_ (LWW) attaches a timestamp to each write and keeps the
highest one, with a fixed tie-break such as the replica's ID. It does not detect
concurrency at all. It needs no extra state beyond the timestamp, and every
replica reaches the same answer. Cassandra, for example, resolves concurrent
writes by timestamp, separately for each column of a row[^cassandra].

The loss is silent. With one timestamp for the whole cart, a later edit on the
phone replaces the laptop's copy, and the bread is gone. Both writers got a
success reply, and there is no error and no log entry. Perfect clocks do not
help, because the two writers never saw each other and one of them still has to
lose. Skewed clocks make it worse, since a later write can lose too, as
[the clocks entry shows](./time-and-clocks.md#why-it-matters).

How much you lose depends on what one timestamp covers:

- **The whole object.** One person changes the address and another the phone
  number, and only one change survives.
- **Each field.** Those two changes both survive, and only two writes to the
  same field collide. Figma reports this design. Its server keeps the last value
  sent to it for each property of each object, so the order of arrival replaces
  the timestamp[^figma].

LWW is a sound choice when any one of the concurrent values is an acceptable
answer. A "last seen" time or a cached thumbnail fits. A cart, a balance, or a
paragraph does not.

The winner does not have to come from a wall clock. Automerge, a CRDT library,
orders writes by a counter plus the writer's identifier. It also keeps the
losing values where the application can read them, until someone writes that
property again[^am-conflicts].

### Keeping both versions

A store can also refuse to choose. It keeps every concurrent value, and these
are _sibling versions_. A read returns all of them with their version vectors.
The application merges them and writes the result back. Because that write saw
all the siblings, it replaces them.

Amazon's Dynamo paper describes this for the shopping cart. An "add to cart"
must never be rejected, so divergent carts are kept and merged later. With that
merge an added item is never lost, but a deleted item can come back[^dynamo].

A merge that takes every item from every version behaves this way, because a
union cannot tell two histories apart. If one cart holds milk and the other does
not, either someone removed it or someone added it. The values alone do not say
which, so the merge needs a record of the removal.

### Data types that always agree

Writing a merge by hand for every object invites mistakes like the returning
milk. A _CRDT_, or conflict-free replicated data type, is a data type whose
designer settles the merge once. Every replica accepts writes without asking the
others, and replicas that received the same updates reach the same
state[^overview]. That guarantee is _strong eventual consistency_. It adds to
[eventual consistency](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
the promise that equal sets of updates give equal states, with no later
rollback[^sec].

There are two ways to spread updates[^overview]:

- **State-based.** A replica sends its whole state, and the receiver merges it.
  Variants called delta-state CRDTs send only the recent changes.
- **Operation-based.** A replica sends each operation, such as "add milk". The
  channel must deliver every operation to every replica, often in causal order,
  so that no operation arrives before one it depends on. It must also not apply
  one twice[^sec], unless applying it twice changes nothing.

For the state-based kind, the merge function must obey three laws[^sec].
Together they make the result depend only on which states arrived. The table
ties each law to the network problem it is most closely tied to:

| Law         | In plain words                                         | Survives                      |
| ----------- | ------------------------------------------------------ | ----------------------------- |
| Commutative | `merge(a, b)` equals `merge(b, a)`                     | Messages arriving reordered   |
| Associative | `merge(merge(a, b), c)` equals `merge(a, merge(b, c))` | States relayed through others |
| Idempotent  | `merge(a, a)` equals `a`                               | The same message twice        |

An update must also only move the state "up", so that merging an older state
never undoes it[^sec]. That explains why a removal in a CRDT adds information
instead of erasing it. For the simplest example, see the
[grow-only counter](../concurrency-and-transactions/atomic-operations.md#commutative-operations-across-replicas).
The other common types build on the same idea.

**Registers** hold one value. An LWW register keeps the value with the highest
timestamp. A _multi-value register_ works like siblings: it keeps all concurrent
values until a later write that has seen them[^overview].

**Sets** are harder, because add and remove of the same element do not commute,
so a designer has to pick what concurrency means[^shapiro]. A _2P-Set_
(two-phase set) keeps a set of added and a set of removed elements, so a removed
element can never return[^shapiro]. An _OR-Set_ (observed-remove set) gives
every add a unique tag. A remove deletes only the tags that its replica knows,
so an add made concurrently survives[^shapiro]. This policy is called
_add-wins_[^overview]. The code below is a state-based form of it, so removed
tags stay in a set of their own.

```ts
// adds: tag → element. removed: tags that some replica has deleted.
type ORSet = { adds: Map<string, string>; removed: Set<string> };

const add = (s: ORSet, element: string) =>
  s.adds.set(crypto.randomUUID(), element);

function remove(s: ORSet, element: string) {
  for (const [tag, e] of s.adds) if (e === element) s.removed.add(tag);
}

const has = (s: ORSet, element: string) =>
  [...s.adds].some(([tag, e]) => e === element && !s.removed.has(tag));

const merge = (a: ORSet, b: ORSet): ORSet => ({
  adds: new Map([...a.adds, ...b.adds]),
  removed: new Set([...a.removed, ...b.removed]),
});
```

Both devices start with milk under the tag `t1`. The phone removes milk, so its
`removed` set gets `t1`. Meanwhile the laptop adds milk again, under a new tag
`t2`. After the merge, `t1` is dead and `t2` is not, so milk stays. Without that
second add, milk would be gone, because `removed` records that it was deleted.

`merge` only takes unions, so it obeys all three laws. The `removed` set holds
this type's tombstones, the records that a delete leaves behind.

```figure
name: replica-merge
alt:
  Two offline replicas, A and B, of a list that starts with milk and eggs, and
  can also hold bread. Each replica shows the list under last writer wins and as
  an add-wins set. Buttons
  edit either replica and send its state to the other.
guide:
  - "**Replica A** and **Replica B** start offline with the same list. The menus
    and buttons edit one of them."
  - "**Last writer wins** treats the list as one value. Its stamp numbers the
    latest edit, so these clocks are perfect."
  - "**Add-wins set** merges the same edits tag by tag. The counts are the
    records it keeps."
  - "**A solid box** marked in is in the list. A dashed box marked out is not."
  - "Try this: add bread on A, remove milk on B, and send both ways. Bread
    vanishes under one rule. Reset, repeat, and send in the other order."
  - "Reset, then add eggs on A, remove eggs on B, and sync. The add wins in the
    set."
```

_Figure: Either sync order gives the same result. The add-wins set keeps edits
to different items, and on the same item a new add beats a remove._

In the guide's first experiment, the removal on B comes last, so B's list has
the higher stamp. Under last writer wins, both replicas end with eggs alone. The
add-wins set ends with eggs and bread. Its count reads 3 adds and 1 removed for
those two items, so the removed milk still takes up space.

**Maps** hold a CRDT under each key. The design question is what a delete means
when someone else updates the same key concurrently. In Automerge, if one
replica assigns a new value to a key while another deletes it, the key
stays[^am-rules]. An edit deeper inside the value is a different case, so test
it in the library that you use.

### Text that several people edit

Positions are what make text hard. Both users start from `Helo`. One inserts `l`
at index 3, and the other inserts `!` at index 4. If the first user now applies
"insert `!` at 4" to `Hello`, the result is `Hell!o`.

_Operational transformation_ (OT) fixes the operation before applying it. It
sees that an earlier insert moved the text, so it changes index 4 to index 5.

```mermaid
sequenceDiagram
    accTitle: Operational transformation shifts a position
    accDescr: Two users edit Helo concurrently. A server relays the edits, and the first user shifts the incoming index from 4 to 5 before applying it, so both end with Hello!.
    participant A as User A
    participant S as Server
    participant B as User B
    A->>S: insert "l" at 3
    B->>S: insert "!" at 4
    S->>B: insert "l" at 3
    Note over B: Hello!
    S->>A: insert "!" at 4
    Note over A: shift 4 to 5,<br/>Hello!
```

_Figure: OT sends positions and repairs them on arrival, because another edit
may have moved the text._

User B needs no repair, because the `l` lands before the `!`. Without the shift,
A would show `Hell!o` while B shows `Hello!`, and the copies would stay apart.

A _sequence CRDT_ avoids the repair. It gives every character a unique,
permanent identifier and states each insert and delete in terms of identifiers,
which concurrent edits do not change. Some of these algorithms keep the
identifier of a deleted character as a tombstone[^egwalker].

Both families can converge on unreadable text. Suppose two offline users type
`wet` and `dry` at the same spot. Some algorithms merge the words letter by
letter, so everyone may see `wderty`. This is _interleaving_, and Weidner and
Kleppmann found it in both OT and CRDT algorithms. They also show that no
algorithm can avoid it in every case. Their FugueMax algorithm limits it to
those unavoidable cases[^fugue].

What real systems report:

| System                   | Approach                                                            | What its builders say                                                                                             |
| ------------------------ | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Google Docs, 2010        | OT. A document is a log of changes, and edits pass through a server | Correctly implemented OT leaves all editors with the same version[^gdocs]                                         |
| Figma, 2019              | Server-ordered LWW per property, inspired by CRDTs                  | OT was needlessly complex for a design tool. Two concurrent edits of one text value keep only one of them[^figma] |
| Automerge 3.0, 2025      | CRDT for JSON-like documents that keeps the full history            | A compressed format, now also used in memory, cut memory use by over ten times against earlier versions[^am3]     |
| Yjs, as of December 2026 | CRDT built on a linked list of items. Maps reuse the list           | Deleted content can be garbage collected, while the deleted identifiers remain[^yjs]                              |

A central server changes the choice. It can put all edits in a single order, and
Figma says that this let it drop CRDT overhead[^figma]. Without one, as between
two peers, replicas need a CRDT or an OT algorithm built for that
case[^egwalker].

Do not write your own sequence algorithm for a product. Most algorithms in the
Fugue survey interleave in some case. Yjs does it only when insertions run
backward across several replicas, as when one person switches devices and types
in front of the earlier text[^fugue]. Use a maintained library, and test it with
your own editing patterns.

### What a merge cannot promise

A CRDT promises that replicas agree. It promises nothing about whether the
agreed state is allowed. Each replica can check a rule, pass, and still break it
after the merge:

- Two users register the name `sam` on two replicas. Both checks pass, and the
  merged data holds two accounts named `sam`.
- An account holds 100. Two replicas each allow a withdrawal of 80. A counter
  CRDT correctly reports −60.

Bailis and colleagues give the test and call it _invariant confluence_. You can
keep a rule without coordination only if merging valid states always gives a
valid state. A unique chosen name fails that test, and so does a lower limit
under decrements. Some rules pass. Generating _some_ unique ID works without
coordination if each replica draws from its own range[^coordination].

For a rule that fails the test, you have three options:

1. **Coordinate.** Send these writes through one leader, or use
   [consensus](./consensus-and-raft.md). Writes then wait, or fail during a
   partition.
2. **Split the allowance in advance.** Give each replica part of the 100 to
   spend alone. This is _escrow_, and a bounded counter CRDT works this
   way[^overview].
3. **Accept and repair.** Let both succeed, detect the breach, and compensate,
   for example by asking one `sam` to rename. This fits only rules whose breach
   you can undo.

## Trade-offs

| Approach                 | Keeps concurrent edits          | You pay with                              | Fits                                      |
| ------------------------ | ------------------------------- | ----------------------------------------- | ----------------------------------------- |
| One leader per record    | No conflicts arise              | Writes wait for, or depend on, the leader | Money, stock, unique names                |
| Last writer wins         | No, one survives                | Silent loss                               | Values where any winner will do           |
| Siblings and app merge   | Yes, until the app decides      | Merge code in every reader                | Objects with domain-specific merge rules  |
| CRDT                     | Yes, by the type's fixed policy | Metadata, and no rules across replicas    | Offline and peer-to-peer editing          |
| OT with a central server | Yes                             | Hard transforms, slow long-branch merges  | Live text editing through your own server |

Start with one leader per record wherever users can wait for it. Where they must
write offline, decide field by field. Use last writer wins if any value will do,
a CRDT if the edits must combine, and siblings if your own code has to judge.

**Metadata grows.** Identifiers, tags, and tombstones outlive the data they
describe, and version vectors gain an entry for every replica[^overview].
Discarding a tombstone is safe only when no replica can still send an operation
that is concurrent with the delete. To know that, the system needs the list of
replicas and news from each one. A replica that stays away can therefore block
garbage collection[^shapiro].

In the OR-Set code above, a tag can leave `adds` and `removed` once every
replica has the removal. No delayed message may still carry the add without it.
Drop the tag earlier, and a replica that holds only the add brings the element
back.

Good engineering shrinks the cost a lot. The Fugue authors replayed the
keystrokes of a 17-page paper, ending at 105 kB of plain text. Fugue's saved
file took 168 kB, Yjs took 160 kB, and Automerge 129 kB, all including the CRDT
metadata. These are one group's measurements of their own algorithm, on one
writer's trace with no concurrent edits and 2023 versions[^fugue].

Memory and merge time are where the families differ. Eg-walker is a 2025 hybrid
that keeps plain positions and builds CRDT state only while merging. Its authors
measured that the best CRDTs used over ten times the memory of OT. Their test
used an Automerge release older than 3.0. They also report that OT merges long
offline branches slowly, because its cost grows with at least the square of the
edits[^egwalker].

## Failure modes

- **Silent loss.** LWW drops a write, and the only symptom is a user who says
  the change "did not save". If you keep LWW, record the overwritten values.
- **The returning delete.** A union merge, or a tombstone discarded too early,
  brings removed data back. The same problem appears in
  [database tombstones](../core-technologies/cassandra.md#deletes-and-tombstones).
- **A merge that depends on the replica.** A rule that reads the local clock, or
  two app versions with different merge code, gives different results. Replicas
  can then stay different, and no error says so.
- **Valid merge, broken meaning.** One person moves a meeting to Friday while
  another books a room for the old day. Each field merges cleanly, and the
  result is wrong, so show people what changed concurrently.

## Worked example

**The situation.** Field inspectors share a checklist per building on their
phones, and basements have no signal. A checklist has a title, items to add,
tick, or remove, and free-text notes. Its report number must be unique across
the company. Three inspectors share 10 spare smoke-detector filters at the
depot, and each reserves some on their phone for the next day's visits. These
are the givens of the exercise, not a real system. Your job is to let people
work offline without losing work.

**Step 1 — List the concurrent cases.** For each, say what the users would want.

| Two inspectors, both offline            | Wanted result                     |
| --------------------------------------- | --------------------------------- |
| Each adds an item                       | Both items                        |
| One ticks an item, the other removes it | Item stays, because work was done |
| Each records a different meter reading  | Both, and a person picks          |
| Each writes a paragraph of notes        | Both paragraphs, not mixed        |
| Each reserves 6 of the 10 filters       | Impossible to honor both          |

**Step 2 — Give every item its own identifier.** Store items as a map from item
ID to fields, with add-wins behavior for keys. Each phone builds IDs from its
own device ID and a counter, so two phones never create the same one. A plain
array with positions would make "remove item 3" hit a different item after a
merge.

A tick changes a field inside the item, so it must also count as a new add of
the item's key, as in the OR-Set. Only then does the item survive a concurrent
remove. Libraries differ here, so test this exact case.

**Step 3 — Choose a rule per field.** One timestamp for the whole item would let
a tick erase a new meter reading. So each field merges alone:

- The title and the tick are LWW registers, since either concurrent value is
  acceptable and easy to fix.
- The meter reading is a multi-value register. The app shows both numbers and
  asks, because guessing corrupts a safety record.
- The notes are a sequence CRDT from a maintained library. Check how it handles
  interleaving by pasting two paragraphs offline and syncing.

**Step 4 — Handle the rules that do not merge.** The report number comes from
the server when a checklist is first uploaded, and shows as "pending" until
then. The filters use escrow: the three phones get allowances of 4, 3, and 3. A
phone can reserve that many with no signal. The total cannot exceed 4 + 3 + 3 =
10, however the syncs go. The cost is that one phone can run out while another
still has allowance, so the phones rebalance when they are online.

```mermaid
flowchart LR
    accTitle: Merge rules for the inspection checklist
    accDescr: The checklist splits into a title register, an item map, a notes sequence, a server-assigned report number, and filter allowances per phone.
    C[Checklist] --> T[Title:<br/>LWW register]
    C --> I[Items: add-wins map,<br/>multi-value reading]
    C --> N[Notes:<br/>sequence CRDT]
    C --> R[Report number:<br/>server assigns]
    C --> F[Filters:<br/>escrow per phone]
```

_Figure: Each part gets the weakest mechanism that keeps its own rule._

**Step 5 — Bound the history.** A phone left in a drawer would stop tombstone
cleanup for everyone. So set a limit, say 30 days. The server then drops the
tombstones that it received more than 30 days ago. It refuses to merge state
from a phone that has not synced in that time. The age counts from arrival at
the server, because a delete made offline long ago may be new to the other
phones. A refused phone downloads a fresh copy, and the app shows its unsent
edits for a person to re-enter. Without the refusal, the old phone would bring
removed items back.

**The result.** Items, readings, and notes survive offline work, and the two
rules that cannot merge use a server or a split allowance. The design does not
catch a merged checklist that is valid and still wrong, so the app marks fields
that changed concurrently for review.

## In an interview

**When to raise it.** Bring it up as soon as a design accepts writes in two
places: multi-region active-active, offline mobile clients, or collaborative
editing.

**Say it like this:** "Two regions can write the same record concurrently. I
would first give each record a home region. Where users must write offline, I
detect concurrency with version vectors. Then I pick a merge per field. Unique
usernames and balance limits cannot be kept by a merge, so those writes go
through one leader."

**Expect these follow-ups:**

- What does last writer wins lose if all clocks are perfect?
- Why does a removed item come back after a union merge?
- How do you stop tombstones from growing forever?

## Self-check

<details>
<summary>Versions have vectors [3,1] and [2,2]. What should a store do?</summary>

Each vector is higher in one entry, so the writes are concurrent. The store runs
its conflict rule: pick one, keep both as siblings, or merge them by data type.
It cannot discard either as out of date.

</details>

<details>
<summary>Why does a state-based CRDT tolerate duplicated and reordered messages?</summary>

Its merge is idempotent, so a repeat changes nothing. It is commutative and
associative, so the order and grouping of arrivals do not affect the result.
Each replica only needs the latest information to reach it eventually.

</details>

<details>
<summary>In an OR-Set, A removes "x" while B adds "x" again. What remains, and why?</summary>

The element remains. B's add created a new tag that A had not seen. A's remove
covers only the tags A observed, so B's tag is still live after the merge.

</details>

## Related

- [Time, Clocks, and Ordering](./time-and-clocks.md) — how to tell concurrent
  writes from ordered ones.
- [Replication](../core-concepts/replication.md) — the topologies that create
  concurrent writes in the first place.
- [Atomic and Commutative Operations](../concurrency-and-transactions/atomic-operations.md)
  — the counter CRDTs, step by step.
- [Consensus and Raft](./consensus-and-raft.md) — the tool for rules that no
  merge can keep.
- [Design a Collaborative Editor](../interview-problems/collaborative-editor.md)
  — these merge methods applied to text that several people type into.
- [Optimistic Updates](../../frontend-engineering/components-and-state/optimistic-updates.md#rebasing-on-the-truth)
  — how one page replays unconfirmed changes over the server's copy.

## Sources

[^shapiro]:
    Shapiro, Preguiça, Baquero, Zawirski. "A comprehensive study of Convergent
    and Commutative Replicated Data Types." INRIA Research Report 7506, 2011.
    <https://dsf.berkeley.edu/cs286/papers/crdt-tr2011.pdf>

[^sec]:
    Shapiro, Preguiça, Baquero, Zawirski. "Conflict-free Replicated Data Types."
    SSS 2011. <https://gsd.di.uminho.pt/members/cbm/members/cbm/ps/sss2011.pdf>

[^overview]:
    Preguiça, Baquero, Shapiro. "Conflict-free Replicated Data Types."
    arXiv, 2018. <https://arxiv.org/abs/1805.06358>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cassandra]:
    Apache Software Foundation. "Dynamo." Apache Cassandra documentation.
    Accessed December 2026.
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html>

[^figma]:
    Wallace. "How Figma's multiplayer technology works." Figma blog, 2019.
    <https://www.figma.com/blog/how-figmas-multiplayer-technology-works/>

[^am-conflicts]:
    Automerge contributors. "Conflicts." Automerge documentation. Accessed
    December 2026. <https://automerge.org/docs/reference/documents/conflicts/>

[^am-rules]:
    Automerge contributors. "Merge Rules." Automerge documentation. Accessed
    December 2026.
    <https://automerge.org/docs/reference/under-the-hood/merge-rules/>

[^am3]:
    Automerge contributors. "Automerge 3.0." Automerge blog, 2025.
    <https://automerge.org/blog/automerge-3/>

[^yjs]:
    Yjs contributors. "Yjs Internals." Yjs repository. Accessed December 2026.
    <https://github.com/yjs/yjs/blob/main/INTERNALS.md>

[^gdocs]:
    Day-Richter. "What's different about the new Google Docs: Conflict
    resolution." Google Drive Blog, 2010.
    <https://drive.googleblog.com/2010/09/whats-different-about-new-google-docs_22.html>

[^fugue]:
    Weidner, Kleppmann. "The Art of the Fugue: Minimizing Interleaving in
    Collaborative Text Editing." IEEE TPDS, 2025. arXiv version 3.
    <https://arxiv.org/pdf/2305.00583>

[^egwalker]:
    Gentle, Kleppmann. "Collaborative Text Editing with Eg-walker: Better,
    Faster, Smaller." EuroSys 2025. <https://arxiv.org/pdf/2409.14252>

[^coordination]:
    Bailis, Fekete, Franklin, Ghodsi, Hellerstein, Stoica. "Coordination
    Avoidance in Database Systems (Extended Version)." VLDB 2015.
    <https://arxiv.org/pdf/1402.2237>
