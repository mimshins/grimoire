---
title: Optimistic Updates
summary:
  Show a change before the server confirms it, keep it as a pending layer over
  the server's data, and be ready to take it back.
type: concept
status: reviewed
tags: [frontend, state-management, concurrency, latency]
last-verified: 2026-12-30
aliases: [optimistic UI]
terms:
  Rollback (UI): "#rolling-back"
  Mutation queue: "#several-changes-in-flight"
  Client rebase: "#rebasing-on-the-truth"
  Temporary ID: "#temporary-identities"
requires:
  - ./server-state.md
---

# Optimistic Updates

## TL;DR

- An _optimistic update_ shows the expected result of a change before the server
  confirms it. The server still decides, so the screen holds a guess for a
  while.
- Restoring a saved copy (a _snapshot_) works with one change in flight. With
  two, it can erase the other change or leave the screen wrong.
- Keep the server's data apart from a list of pending changes. Draw the screen
  by replaying the list on the data, so a failed change is simply removed.
- Send changes to one item in order, give new items an ID on the client, and
  stop a late refetch from bringing old data back.
- Do not pretend when the result is hard to predict or hard to take back, such
  as a payment. Show that the work is pending instead.

## Why it matters

A user clicks a checkbox. The browser sends a request, the server writes to its
database, and the answer travels back. If the screen waits for that answer,
every click feels as slow as the network, and users click again because nothing
seems to happen.

The fix is to change the screen at once and send the request behind it. Most
writes usually succeed, so the guess is usually right.

The cost is that the screen can now be wrong. The request can fail, or the
server can change the data in its own way. An older response can also arrive
late and undo what the user sees.

## How it works

### Showing the likely result

A client can predict a result when all of these hold:

- It has every input the server uses. A checkbox qualifies, and a price with tax
  rules that live on the server does not.
- The server rarely refuses. A rename usually passes, while a claim on a
  username or the last seat in a theater often fails.
- Being wrong for a second does no harm, and the change can be taken back.

Predicting means writing part of the server's logic a second time. In a post on
TanStack Query, Dominik Dorfmeister shows an edit that moves an item out of the
active filter. The client then has to copy the filtering rules too[^tkdodo].

Two habits make the guess safer. Send the value you want ("set done to true")
instead of an action ("toggle"). A value that arrives twice does
[no extra harm](../../system-design/concurrency-and-transactions/atomic-operations.md#atomic-idempotent-commutative).
Also mark the item as not yet saved, so the screen does not claim more than it
knows. Use text or an icon that does not rely on color.

### Rolling back

A _rollback_ removes a guess that the server rejected. The first design most
people write saves the old value before the change and restores it on failure.

```ts
// A real <button aria-pressed> calls this with the value the user wants.
async function setDone(task: Task, done: boolean) {
  const before = task.done; // the snapshot
  task.done = done;
  render(task);
  try {
    await save(task.id, { done });
  } catch {
    task.done = before;
    render(task);
    report(`Could not save "${task.title}".`);
  }
}
```

The TanStack Query (v5) guide documents this shape. It saves the cached value in
`onMutate`, restores it in `onError`, and refetches when the request
settles[^tanstack-optimistic]. That final refetch matters, because it repairs a
wrong restore one round trip later, if the refetch succeeds.

With one change in flight this is correct, as long as no newer server data
arrives before the failure. The snapshot is then still the last value the server
sent.

### Several changes in flight

A request is _in flight_ from the moment you send it until its answer arrives.
Users are faster than networks, so one item can easily have two or three in
flight.

Take a task that is not done. The user clicks twice:

1. Click one saves the snapshot "not done", shows "done", and sends "done".
2. Click two saves the snapshot "done", shows "not done", and sends "not done".
3. Request one fails. The screen restores "not done".
4. Request two fails. The screen restores "done".

The server never changed, yet the screen says "done". The second snapshot
contained the first guess, and restoring it brought that rejected guess back.

A snapshot of a whole list is worse, because it records every other item too.
Priya ticks "Send invoice" and then "Book room". The first request fails, and
the screen restores the list from before both clicks. The tick on "Book room"
disappears, although its request is still on the way and may succeed.

There is also a problem of order. Two requests sent in parallel can reach the
server, or finish there, in either order. If "done" and then "not done" are
handled in reverse, the server keeps "done", the value the user took back. A
_mutation queue_ prevents this: the client sends the changes to one item one at
a time, and starts the next after the previous answer. TanStack Query runs
mutations in parallel by default, and runs those that share a `scope.id` in
series[^tanstack-mutations].

A queue has costs. One stuck request blocks everything behind it, so give each
request a [timeout](../../system-design/reliability/timeouts-and-retries.md).
Retrying a queued request is safe only if the server can recognize it, which is
what an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
does. Queue per item rather than for the whole app, so that a slow upload does
not delay a checkbox.

A queue fixes the order at the server, but a snapshot restore stays wrong.

### Rebasing on the truth

Stop editing the server's data. Keep two things instead:

- **Confirmed data**: the last thing the server told you.
- **Pending changes**: the list of changes sent but not yet answered, in order.

The screen shows neither one. It shows the confirmed data with each pending
change applied to it in turn.

```ts
type Task = { id: string; title: string; done: boolean };
type Change =
  | { kind: "add"; task: Task }
  | { kind: "setDone"; id: string; done: boolean };

const put = (tasks: Task[], task: Task) =>
  tasks.some(t => t.id === task.id)
    ? tasks.map(t => (t.id === task.id ? task : t))
    : [...tasks, task];

const apply = (tasks: Task[], c: Change) =>
  c.kind === "add"
    ? put(tasks, c.task)
    : tasks.map(t => (t.id === c.id ? { ...t, done: c.done } : t));

let confirmed: Task[] = [];
let pending: Change[] = [];
let queue = Promise.resolve();
const view = () => pending.reduce(apply, confirmed);

function mutate(change: Change) {
  pending.push(change);
  render(view());
  queue = queue.then(async () => {
    try {
      const saved = await save(change); // the server's version
      confirmed = put(confirmed, saved); // read `confirmed` after the wait
    } catch {
      report(change); // nothing to restore
    }
    pending = pending.filter(c => c !== change);
    render(view());
  });
}
```

Here `save` returns the task as the server stored it, and `render` and `report`
belong to your app. The sample uses one queue to stay short.

So the two-click example ends at "not done", which is what the server has.

```figure
name: optimistic-toggle
alt: A task that can be toggled while earlier requests are still waiting. The reader decides whether the oldest request succeeds or fails, and compares a snapshot-rollback screen with a pending-layer screen against the server.
guide:
  - "**Server** is the truth. It changes only when a request succeeds."
  - "**Snapshot screen** restores the value it saved when a request fails."
  - "**Replay screen** shows the server value with the pending changes applied on top."
  - "**The four rows** are requests in flight, oldest first. This model answers them in the order they were sent."
  - "**Toggle** asks for the opposite of the latest value you asked for, or of the server value when nothing waits."
  - "Press **toggle** twice, then **oldest fails** twice. The snapshot screen ends on done while the server says not done."
```

_Figure: A saved copy can hold a guess that later fails. A replay holds only
confirmed data and changes that are still open._

Two toggles can end in four ways, so try the other three as well. If the first
request, the second, or both succeed, the snapshot screen ends up right. Only
two failures in a row leave it wrong, so a test with one failed request passes
and misses the bug.

Replaying the pending changes on newer data is called a _client rebase_, after
the Git command that moves commits onto a newer base. Libraries build the layer
for you in different ways:

- React 19's `useOptimistic(value, reducer)` shows the reducer's result while an
  _Action_ (an async function that React tracks) is pending. If `value` changes
  meanwhile, React runs the reducer again on the new value. If your code updates
  `value` only on success, a failure brings the old screen back[^react].
- Apollo Client, a GraphQL client, stores the optimistic object separately from
  the cached one. It removes the optimistic copy when the response arrives,
  whether that is a result or an error[^apollo].

Replay needs care. Suppose the confirmed data already includes a change that is
still pending, for example through a refetch. Replaying "set done to true" does
no harm, and `put` replaces a task with the same ID. Replaying "add 1 to the
count" counts twice: a count of 5 is already 6 in the refetched data, and the
screen shows 7. For such changes the server has to say which ones its data
includes. Replicache, a sync library, does this by returning the ID of the last
change it processed for each client[^replicache].

### Refetches that flicker

A [refetch](./server-state.md#refreshing) is a fresh read of server data. One
that started before your write can return after you changed the screen, carrying
the old value. The item jumps back, then forward again when the write lands.

```mermaid
sequenceDiagram
    accTitle: A stale refetch undoes an optimistic change
    accDescr: A read leaves before the write. Its old answer arrives after the screen already shows the new value, so the screen flips back until the write is confirmed.
    participant S as Screen
    participant A as Server
    S->>A: read the task
    S->>S: show done
    S->>A: write done
    A-->>S: old read: not done
    S->>S: flickers to not done
    A-->>S: write confirmed
    S->>S: done again
```

_Figure: The read was correct when the server answered it, and wrong by the time
it arrived._

A pending layer hides this while the change is pending, because the old data
only replaces the base and the change is replayed over it. Figma's multiplayer
client followed the same idea when Figma described it in 2019. It ignored
incoming server values that conflicted with its own unacknowledged property
changes, to avoid flicker[^figma].

The layer does not cover a stale read that arrives after the write was confirmed
and dropped. Swap the last two answers in the diagram. "Done" is confirmed, so
nothing is pending when the old "not done" arrives and replaces the base. That
is worse than a flicker, because the wrong value stays until the next refetch.
Three defenses help:

- Cancel reads that are in flight when a write starts, as the TanStack Query
  guide does[^tanstack-optimistic].
- Skip the refetch after one write while related writes are still pending.
  Without this, the first write's refetch can revert the second change before it
  is saved[^tkdodo].
- Give records a
  [version](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set),
  and ignore data older than what you hold.

[Race conditions](./server-state.md#race-conditions) covers out-of-order reads
in general.

### Temporary identities

A new item has no ID until the server assigns one, but the screen needs one at
once. The user may also edit or delete the item while the create is in flight.

A _temporary ID_ is a stand-in that the client swaps for the real ID later.
Apollo's documentation uses the string `temp-id`[^apollo], but two pending
creates need two different ones. The swap has further costs:

- Every queued change that names the temporary ID must be rewritten.
- A list that identifies rows by ID sees a new row. In React, a changed
  [key](./ui-reactivity.md) recreates the element, which loses focus and typed
  text.

The simpler design lets the client choose the permanent ID.
`crypto.randomUUID()` makes a random
[UUID](../../system-design/data-and-storage/unique-id-generation.md#uuids), in
secure contexts (such as HTTPS pages) only[^uuid]. The ID never changes, so
later edits can use it at once, and a repeated create is easy to detect. The
server must still treat the ID as untrusted input: check its format, and refuse
an ID that belongs to another user's record. If the database needs its own
number, keep the client's ID beside it and use that one on the screen.

If a create fails, drop the queued changes that depend on it, since they would
fail too.

### Telling the user it failed

The answer may arrive after the user has moved to another page. A silent
rollback then loses their work without a word. A useful message:

- names the item and the action ("Could not rename _Budget_"),
- keeps what the user typed, and offers **Retry**,
- lives in a part of the app that survives navigation, not in the component that
  sent the request.

For a failed create, keeping the row with "not saved" and a retry button is
often better than removing it. TanStack Query keeps the variables of a failed
mutation, so its guide shows that pattern[^tanstack-optimistic].

Screen reader users need to hear the message too. Put an empty
[_live region_](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
(an element whose changes assistive technology announces) in the page from the
start, and write the text into it later[^mdn-live]. Keep the message until the
user acts, and do not move their focus.

A closed tab is the hard case, because pending changes held in memory vanish
with it. Changes that must survive go into
[browser storage](../browser/browser-storage.md) first and are sent again later.

### When not to pretend

Some actions should look pending until the server answers: taking a payment,
sending something to other people, or deleting data for good. A screen that says
"Paid" and then takes it back can make the user pay again or walk away believing
it worked. Show "Processing" instead, block a
[second submit](./forms.md#submitting-once), and keep the page honest.

For a delete, offering **Undo** is often better than asking "Are you sure?". Aza
Raskin argued in 2007 that people learn to click through warnings without
reading, while undo helps after the mistake[^raskin]. That is a design argument
rather than a measured result. Undo needs real support behind it:

- On the server, mark the item as deleted and remove it later.
- On the client, hold the request for a few seconds before you send it. A closed
  tab then means the delete never happens, which is the safe direction.

An undo cannot recall a sent message. To reverse finished work, the server needs
a
[compensating action](../../system-design/concurrency-and-transactions/saga.md#compensation-is-not-rollback).

The accessibility standard WCAG 2.2 has a level AA rule for some pages. It
covers legal commitments, payments, test answers, and changing or deleting the
user's data. A submission there must be reversible, checked for errors with a
chance to correct them, or confirmed after review[^wcag]. The same document says
that it does not ask for a confirmation on every save or edit.

## Trade-offs

| Approach                 | The screen changes   | Code you own                      | Fits                                        |
| ------------------------ | -------------------- | --------------------------------- | ------------------------------------------- |
| Wait for the server      | After the round trip | A pending state                   | Payments, rare or risky actions             |
| Local guess and snapshot | At once              | A few lines per action            | One control that cannot overlap with itself |
| Pending layer            | At once              | Apply functions, queue, IDs       | Frequent edits to lists and records         |
| Sync engine              | At once              | A data model and server endpoints | Apps built around shared, editable data     |

- **Waiting is sometimes enough.** If the server answers quickly, a disabled
  button and a spinner cost far less than a pending layer.
- **A single control can skip the problem.** Disable it while its request is in
  flight, and there is never a second change. Use `aria-disabled` rather than
  `disabled` so that keyboard focus stays put, and ignore clicks in your code.
- **Two users are a separate problem.** A pending layer orders one client's
  changes. For edits by several people, use
  [optimistic locking](../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set)
  to reject stale writes, or
  [CRDTs](../../system-design/distributed-coordination/conflict-resolution.md)
  to merge them.

## In practice

A _sync engine_ turns the pending layer into the whole data layer. The app reads
and writes a local copy, and the engine sends changes and pulls server updates
in the background. The status below is as of December 2026.

- **Replicache** rewinds its local store to the last server state, applies the
  server's patch, and reruns the pending mutations on top[^replicache]. It is in
  maintenance mode, and its maker, Rocicorp, asks existing users to move to Zero
  as they are able[^replicache-status].
- **Zero**, the successor, runs a _mutator_ (a named function that makes a
  change) on the client first and then on the server. If the server version
  throws, the client's guess is reverted[^zero]. Zero rejects writes while the
  client is disconnected, so it does not cover offline editing[^zero-offline].
- **Linear**, an issue tracker, keeps a local database in each client, so
  changing an issue needs no round trip. A returning client sends the ID of the
  last change it applied and receives what came after[^linear].

In Zero, the server's mutator need not compute what the client's did, so it can
add permission checks[^zero]. Hours without a network raise further questions,
which belong to
[offline-first design](../rendering-and-architecture/offline-first.md#writing-while-offline).

## Worked example

**The situation.** A team task list has four actions: tick a task, add a task,
delete a task, and change the paid plan. A request takes 600 ms and some fail.
These are givens of the exercise, not measurements. You want ticking and adding
to feel instant, with a screen that never stays wrong.

**Step 1: decide action by action.**

| Action          | Predictable?              | Reversible?    | Choice                   |
| --------------- | ------------------------- | -------------- | ------------------------ |
| Tick a task     | Yes                       | Yes            | Optimistic               |
| Add a task      | Yes, with a client ID     | Yes            | Optimistic               |
| Delete a task   | Yes                       | If you keep it | Hide at once, offer undo |
| Change the plan | No: price and card checks | Not freely     | Wait and confirm         |

**Step 2: rule out snapshots.** At 600 ms a user can tick several tasks before
the first answer. The script `scripts/experiments/optimistic-updates.ts` tries
every pattern of success and failure, with answers in the order sent. It counts
the patterns that end with a wrong screen.

| Changes in flight | One task, toggled: snapshot | Different tasks, list snapshot | Pending replay |
| ----------------- | --------------------------- | ------------------------------ | -------------- |
| 2                 | 1 of 4                      | 2 of 4                         | 0              |
| 3                 | 2 of 8                      | 6 of 8                         | 0              |
| 4                 | 5 of 16                     | 14 of 16                       | 0              |

These are counts of patterns, not probabilities, so they do not say how often
your users hit them. They do show that the snapshot design is wrong in reachable
cases, and that a list snapshot is far worse.

**Step 3: model the changes.** Use `add`, `setDone`, and `remove`, each naming a
task by a UUID that the client made. Add `remove` to `apply` as a filter. When
the server accepts a removal, filter the task out of the confirmed data too. All
three are safe to replay on data that already includes them.

**Step 4: order and retry.** Queue by task ID, so two ticks on one task arrive
in order and other tasks do not wait. Give each request a timeout and an
idempotency key. A timeout does not say whether the write happened, so retry
with the same key before you roll back.

**Step 5: protect against reads.** Cancel the list refetch when a write starts,
and refetch once when nothing is pending.

**Step 6: design the failure.** Keep a failed new task in the list, marked "not
saved", with a retry button. To do that, mark its change as failed instead of
removing it. For a failed tick, remove the change and write "Could not mark
_Send invoice_ as done" into the live region.

**What this did not solve.** Two teammates can still edit one title at once,
which needs versions or a merge rule. A closed tab still loses changes you did
not store.

**The result.** Ticks and adds appear at once, a failure removes only its own
change, and the plan change waits for the server.

## In an interview

**Bring it up when** users make frequent small writes and watch the result.
Examples are likes, checkboxes,
[chat messages](../interview-problems/chat-client.md), and a
[board of cards](../interview-problems/kanban-board.md).

**Say it in one breath:** "I'll keep server data and pending changes apart, and
render one replayed on the other. A failure drops a change. Writes to one item
go in a queue, and the client makes the IDs."

**Expect these follow-ups:**

- Two changes are in flight and the first fails. What does the screen show?
- A background refetch returns old data. Why does the item not flicker?
- The create times out. How do you avoid two items?
- Which actions wait for the server, and why?
- The user left the page before the failure. How do they learn of it?

## Self-check

<details>
<summary>Why does restoring a snapshot fail with two changes in flight?</summary>

The client took the second snapshot after the first guess, so it contains that
guess. If both requests fail, restoring the second snapshot brings the first
guess back. A snapshot of a whole list also erases unrelated changes made after
it.

</details>

<details>
<summary>A pending change is "add 1". A refetch already includes it. What goes wrong?</summary>

The replay adds 1 again, so the screen counts it twice. Send a target value, or
have the server report which changes its data includes, so the client drops
them.

</details>

<details>
<summary>Why let the client create the ID of a new item?</summary>

The ID never changes, so later edits can use it at once and list rows keep their
identity. A retried create carries the same ID, so the server can detect it. The
server still has to validate it.

</details>

## Related

- [Server State](./server-state.md) — the cache that holds the confirmed data
  and refreshes it.
- [Forms](./forms.md) — submitting once and showing server errors.
- [Atomic and Commutative Operations](../../system-design/concurrency-and-transactions/atomic-operations.md)
  — which changes are safe to repeat.
- [Conflicts and CRDTs](../../system-design/distributed-coordination/conflict-resolution.md)
  — merging edits from several people.
- [Browser Storage](../browser/browser-storage.md) — keeping pending changes
  through a reload.

## Sources

[^tkdodo]:
    Dominik Dorfmeister. "Concurrent Optimistic Updates in React Query."
    TkDodo's blog, 2025.
    <https://tkdodo.eu/blog/concurrent-optimistic-updates-in-react-query>

[^tanstack-optimistic]:
    TanStack. "Optimistic Updates." TanStack Query documentation. Accessed
    December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates>

[^tanstack-mutations]:
    TanStack. "Mutations." TanStack Query documentation. Accessed December 2026.
    <https://tanstack.com/query/latest/docs/framework/react/guides/mutations>

[^react]:
    React. "useOptimistic." React reference documentation. Accessed
    December 2026. <https://react.dev/reference/react/useOptimistic>

[^apollo]:
    Apollo GraphQL. "Optimistic mutation results." Apollo Client documentation.
    Accessed December 2026.
    <https://www.apollographql.com/docs/react/performance/optimistic-ui>

[^figma]:
    Evan Wallace. "How Figma's multiplayer technology works." Figma blog, 2019.
    <https://www.figma.com/blog/how-figmas-multiplayer-technology-works/>

[^replicache]:
    Rocicorp. "How Replicache Works." Replicache documentation. Accessed
    December 2026. <https://doc.replicache.dev/concepts/how-it-works>

[^replicache-status]:
    Rocicorp. "Replicache." Project site, status section. Accessed
    December 2026. <https://replicache.dev/>

[^zero]:
    Rocicorp. "Mutators." Zero documentation. Accessed December 2026.
    <https://zero.rocicorp.dev/docs/mutators>

[^linear]:
    Peter Travers. "Rebuilding Linear's delta sync read path." Linear, 2026.
    <https://linear.app/now/rebuilding-delta-sync-read-path>

[^zero-offline]:
    Rocicorp. "Connection Status." Zero documentation. Accessed December 2026.
    <https://zero.rocicorp.dev/docs/connection>

[^raskin]:
    Aza Raskin. "Never Use a Warning When you Mean Undo." A List Apart, 2007.
    <https://alistapart.com/article/neveruseawarning/>

[^wcag]:
    W3C. "Understanding Success Criterion 3.3.4: Error Prevention (Legal,
    Financial, Data)." WCAG 2.2 Understanding documents, 2025.
    <https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html>

[^uuid]:
    MDN. "Crypto: randomUUID() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID>

[^mdn-live]:
    MDN. "ARIA live regions." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions>
