---
title: Design a Chat Client
summary:
  The browser side of a team chat. The hard parts are showing every message once
  and in order over a connection that drops, and never losing what a person
  typed.
type: problem
status: reviewed
tags: [frontend, offline, caching, accessibility, security]
last-verified: 2026-12-30
requires:
  - ../../system-design/networking-and-security/realtime-delivery.md
  - ../components-and-state/server-state.md
  - ../components-and-state/optimistic-updates.md
---

# Design a Chat Client

## TL;DR

- Keep **one live connection per tab**, messages in memory, and only **unsent
  messages and drafts** on the disk.
- The client names each message, which removes duplicates. The server numbers
  it, which gives the order and reveals gaps.
- The price is that a reload fetches history again, and every tab holds its own
  connection.
- If people must read offline, move to a **local database that syncs**, with one
  connection shared by all tabs.

## The problem

"Design the web client of a team chat. A person sees a list of conversations,
opens one, reads its history, and sends messages. The screen shows who is typing
and how much is unread. People keep it open all day, often in several tabs."

The servers belong to
[Design a Chat System](../../system-design/interview-problems/chat-system.md).
This _frontend_ round is about the browser code. The network can drop without
any sign, a message can arrive twice, and a person can close the tab just after
Send. A careless line of code also turns another person's text into a program.

## Requirements

**It must** list conversations with unread counts, show one, and load older
history while scrolling up. It sends text with links and simple formatting,
shows who is typing, and keeps an unfinished message (a _draft_) per
conversation. It notifies the user while the app is not in front, and agrees
with itself across tabs and devices.

**How well.** These are givens of the exercise:

- 100,000 people have the app open at the busiest moment, in two tabs each.
- A person receives 1,000 messages in an 8-hour day, and the busiest hour runs
  at three times the average.
- 99 of 100 new messages appear within one second in an open, connected tab.
- Your own message appears within a tenth of a second.
- A message that appeared on your screen is sent exactly once in the eyes of
  readers, or is clearly marked as not sent. This holds across a lost network, a
  reload, and a closed tab, once the app is opened again.
- Everything works with a keyboard and a
  [screen reader](../accessibility-and-languages/semantic-html-and-aria.md#what-assistive-technology-receives),
  software that reads the page aloud.

**Out of scope:** reading history with no network (see
[Recommendation](#recommendation)), files and calls, search, editing and
deleting messages, reactions, and end-to-end encryption.

**Assumptions,** each worth saying aloud:

- _The server is the judge of order._ Clocks on people's computers disagree (see
  [time and clocks](../../system-design/distributed-coordination/time-and-clocks.md)),
  so the client never sorts by its own time.
- _The server numbers each conversation 1, 2, 3, with no holes,_ and shows no
  number before the ones below it. This lets the client notice a missing message
  and count unread ones.
  [Design a Chat System](../../system-design/interview-problems/chat-system.md#solution-3--a-log-and-a-per-user-inbox)
  works this way. With any other server, ask. Without such numbers, the client
  must read changes after a saved position and get unread counts from the
  server.
- _The user stays signed in through a cookie,_ so every request and the
  connection carry their identity. The server should check the `Origin` header
  of the connection, so that another site cannot open one as the user[^ws].
- _A desktop or laptop browser is the main target._ A phone works, with the
  limits on notifications described below.

## Estimates

**Tabs.** 100,000 people × 2 tabs = 200,000 tabs.

**Messages per tab.** 1,000 messages in 28,800 seconds is 0.035 a second. At
three times that, a tab receives 0.104 a second, about one every ten seconds. So
a tab that asks every second finds nothing about 90 times in 100. Across all
tabs this is about 20,800 deliveries a second[^script].

**One long conversation.** Say it holds 100,000 messages, each about 1 KB in
memory and 20 page elements on screen. All of it is 100 MB of data and 2,000,000
elements[^script]. So the client keeps at most 200 messages for each of the 20
most recently opened conversations, about 4 MB[^script].

## Three solutions

All three share a contract with the server and a few rules, so they come first.

**The requests.** A _sequence number_, written `seq`, is the message's place in
its conversation.

| Request                                           | Answer                                           |
| ------------------------------------------------- | ------------------------------------------------ |
| `GET /conversations`                              | Each one's name, newest `seq`, and your read seq |
| `GET /conversations/{c}/messages?before=812`      | 50 messages older than 812                       |
| `GET /conversations/{c}/messages?after=812`       | Up to 50 messages after 812                      |
| `PUT /conversations/{c}/messages/{id}` (the text) | Stored, with the `seq` if it is already known    |
| `PUT /conversations/{c}/read` (a `seq`)           | Your read seq, which only moves forward          |

History is addressed by
[cursor](../../system-design/core-concepts/api-design.md#pagination), because
new messages would shift numbered pages.

**The client names each message.** It makes a random `id` before sending, and
the id never changes. The server stores a retry with the same id only once,
which is
[idempotency](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).
It also drops a message that reuses another author's `id` in the same
conversation, or one member could overwrite another's message on screen.

A
[temporary id](../components-and-state/optimistic-updates.md#temporary-identities)
that the server replaces breaks here. Omar sends "Ship it", and his tab shows it
as `tmp-1`. The server stores it as number 813, and the live copy of 813 reaches
his tab before the answer to his request. Nothing says yet that 813 and `tmp-1`
are one message, so he sees "Ship it" twice.

The `id` and the `seq` therefore answer different questions. The `id` says
whether two copies are the same message. The `seq` says where the message
belongs, and whether one before it is missing.

```ts
type Message = {
  id: string; // made by the sender, never changes
  seq?: number; // set by the server, absent until it is known
  author: string;
  text: string;
};

const LAST = Number.MAX_SAFE_INTEGER;

// Every source of messages goes through here, so a repeat changes nothing.
function merge(byId: Map<string, Message>, m: Message): void {
  byId.set(m.id, { ...byId.get(m.id), ...m });
}

// Numbered messages first, then pending ones in the order they were typed.
function inOrder(byId: Map<string, Message>): Message[] {
  return [...byId.values()].toSorted(
    (a, b) => (a.seq ?? LAST) - (b.seq ?? LAST),
  );
}
```

**Sending a message** works the same way in all three:

1. The person presses Enter or the Send button, and Shift+Enter makes a new
   line. Enter that only finishes a word in an
   [input method](../browser/dom-events.md#keys-while-composing-text), used for
   languages such as Japanese, is ignored.
2. The client writes the message into an _outbox_: a list of unsent messages in
   [IndexedDB](../browser/browser-storage.md#indexeddb), the database built into
   the browser. It survives a reload. Each entry carries the user's id and an
   increasing key, which keeps the typing order.
3. Only after that write succeeds does it clear the text box and show the
   message, marked "Sending". This is an
   [optimistic update](../components-and-state/optimistic-updates.md): the
   screen shows the likely result before the server confirms it.
4. It sends the `PUT`, one at a time per conversation. The answer, or a live
   copy, removes the outbox entry and the "Sending" mark. The `seq` may come
   only with the live copy, and `merge` accepts that. A reload in between hides
   the message until the server has numbered it.

**If the answer is lost,** or takes too long, the client cannot know whether the
server stored the message. It keeps the entry and sends the same `id` again,
with growing delays, and the server confirms it without storing it twice. With
no network or after a reload, entries show as pending. A refusal, such as "you
left this channel", is different. The client says "Not sent", offers to retry or
delete, and sends the messages behind it.

Tabs share the outbox. A tab that writes to it asks for a
[Web Lock](../browser/browser-storage.md#several-tabs-at-once), a named lock
that one tab at a time can hold. The holder sends everything it finds, and the
writer learns the result from the server.

### Solution 1 — Ask the server every few seconds

_Polling_ means the client asks "anything new?" on a timer, with no lasting
connection.

**Receiving, step by step** (a timer does what the push does in Solution 2):

1. Every few seconds the tab calls `GET /conversations`.
2. For the open conversation, if the newest `seq` is higher than the one held,
   it calls `?after=` up to that number.
3. It merges the answer and redraws the list and the unread counts.

- **Good at:** being simple. The first request after an outage is an ordinary
  one, and any server can answer it.
- **Costs:** delay or load. With 200,000 tabs, asking every 5 seconds is 40,000
  requests a second and a mean wait of 2.5 seconds[^script]. Typing signs do not
  fit, because they are stale by the next poll.
- **Breaks when:** the one-second target applies. Meeting it needs more than one
  request a second from each tab. That is over 200,000 a second, mostly to hear
  nothing. A browser may also slow timers in a hidden tab. Chromium can run them
  only once a minute after five minutes[^throttle], so background notifications
  arrive late.

### Solution 2 — A live connection and a cache in memory

The tab opens a
[WebSocket](../../system-design/core-concepts/networking-essentials.md#long-lived-connections),
a connection that stays open so that the server can send at any time. The server
pushes each new message, read mark, and typing sign down it. Messages still go
_up_ as `PUT` requests, because a request has an answer. The socket's `send`
gives no confirmation that the server stored anything.

**Receiving, step by step.** For each cached conversation, the client remembers
the number up to which it holds everything, called _complete_ here.

1. A message event arrives, and the client merges it. A repeat of a known `id`
   changes nothing.
2. If its `seq` is complete + 1, complete moves up, past any later messages
   already held.
3. If its `seq` is higher than that, something is missing. The client calls
   `?after=` complete, page by page, until the hole is closed. It trusts the
   answer, so a number that the server does not return cannot cause a loop.
4. The screen redraws. A conversation never loaded only updates its counters.

Omar's tab holds everything up to 812, and then 814 arrives. The tab keeps it,
but complete stays at 812, because 813 is missing. It calls `?after=812` and
gets 813 and 814. The second copy of 814 changes nothing, 813 takes its place
above it, and complete moves to 814.

A jump reveals a loss only when a later message arrives. A server can crash
after saving the newest message and before pushing it, while the connection
stays healthy. So the client also calls `GET /conversations` every 5 minutes,
and when the tab becomes visible. For 200,000 tabs this is about 670 requests a
second[^script].

**Noticing a dead connection.** A connection can stop working without a `close`
event, and the browser's WebSocket API does not expose the protocol's ping
frames[^wsapi]. So the server sends a `ping` message every 25 seconds, and the
client answers. After 60 seconds of silence, the client opens a new socket. It
also checks when the tab becomes visible or the network returns. The server
drives the rhythm because a hidden tab's timers may run late, including the
60-second one.

**Recovering, step by step:**

1. Wait a random 0 to 5 seconds, and longer after each failure, as the WebSocket
   standard suggests[^ws]. Without this, 200,000 tabs return together after a
   server restart. Even so, that is 40,000 connections a second[^script].
2. Open the socket and hold back the events that arrive on it.
3. Call `GET /conversations`. It gives the newest `seq` and the read mark of
   every conversation.
4. For each cached conversation that is behind, fetch `?after=`. If it is more
   than 200 behind, load only the newest 50 instead. Pending messages stay,
   because they come from the outbox.
5. Apply the held events, then continue live.

The socket opens _before_ the fetch, so no message falls between them, and
`merge` removes extra copies. In the other order, the fetch could report 812 as
the newest. Then 813 is stored, and only after that does the socket open. Nobody
pushes 813 to this tab, so Omar misses it until a later message or the next
check of the list reveals the gap. The general idea is in
[reconnecting and catching up](../../system-design/networking-and-security/realtime-delivery.md#reconnecting-and-catching-up).

```mermaid
flowchart TD
    accTitle: A tab with a live connection
    accDescr: The server pushes events down a WebSocket into a cache in memory, which draws the screen. Typed messages go through the outbox as requests. History and catch-up are also requests.
    S[Server] -->|push events| M[(Memory cache)]
    M <-->|history, catch-up| S
    M --> U[Screen]
    U -->|typed text| O[(Outbox)]
    O -->|PUT| S
```

_Figure: The socket is the fast path and the numbered requests repair it._

**Several tabs** each run all of this. They agree because the server sends every
event to every connection of the user.

- **Good at:** speed, with no empty requests. The only data on disk is what the
  server has not received yet, so there is little to migrate, expire, or leak.
- **Costs:** gap detection, heartbeats, and reconnect logic. The server holds
  200,000 connections for 100,000 people.
- **Breaks when:** the app must open with no network, or show history before the
  server answers. A reload starts with an empty cache.

### Solution 3 — A local database that syncs

Here the screen never reads from the network. A _sync engine_, one part of the
client, copies the server's data into IndexedDB, and the screen draws only what
the database holds. This is the idea of
[local data as the source](../rendering-and-architecture/offline-first.md#local-data-as-the-source).
It needs three more things:

- **One engine for all tabs,** in a
  [shared worker](../browser/web-workers.md#other-kinds-of-worker), a background
  script that all tabs connect to. Chrome on Android got it only in May
  2026[^sharedworker], so on older devices one tab holds a Web Lock and acts as
  the engine.
- **One change feed.** Each event for the user has a position in one list. The
  client stores how far it read, its _cursor_, and asks `GET /changes?after=`
  it, which suits a
  [per-user inbox](../../system-design/interview-problems/chat-system.md#solution-3--a-log-and-a-per-user-inbox).
- **A service worker**, a script that answers requests from a local copy, so the
  [app itself loads offline](../rendering-and-architecture/offline-first.md#a-proxy-inside-the-browser).

In **sending**, only the engine sends the `PUT`.

**Receiving, step by step:**

1. A socket event is only a hint. The engine then reads `/changes` after its
   cursor, as it does after a break and on a timer. Positions may have holes, so
   applying a pushed event and moving the cursor could skip a lost one forever.
   With the cursor at 500, event 501 is lost and 502 arrives. A cursor moved to
   502 never asks for 501 again, and the jump alone does not prove a loss.
2. It writes the messages _and_ the new cursor in one transaction, so both
   happen or neither does. A crash can never leave the cursor ahead of the data.
3. It tells the tabs "conversation 12 changed" through a
   [BroadcastChannel](../browser/browser-storage.md#several-tabs-at-once), a
   message line between tabs of one site, and they read the database again.

```mermaid
flowchart TD
    accTitle: A local database synced for all tabs
    accDescr: One sync engine holds the only connection to the server and writes everything into the local database. Every tab reads that database, and writes typed messages into its outbox.
    S[Server] <-->|one socket| E[Sync engine]
    E <--> D[(IndexedDB)]
    D --> A[Tab A]
    D --> B[Tab B]
    A -->|outbox| D
    B -->|outbox| D
```

_Figure: The tabs never talk to the server, so they cannot disagree about what
it said._

If Omar sends from Tab A with no network, Tab B can show the message too,
because both draw from one database. In Solution 2, each tab draws from its own
memory.

- **Good at:** opening at once, reading offline, and one connection per browser
  instead of one per tab. 30 days of this user's messages is about 30 MB on
  disk[^script].
- **Costs:** a database schema that must be upgraded on people's machines, while
  an old tab may still be open. A lead tab that the browser slows or freezes
  stalls the others. Sign-out must delete the database.
- **Breaks when:** the browser deletes the data. It can do so when space runs
  short, and Safari also removes it from sites left unused[^webkit] (see
  [the seven-day rule](../browser/browser-storage.md#safaris-seven-day-rule)).
  The database is therefore a copy that the client can rebuild from the server.
  Only the outbox exists nowhere else.

## Comparison

| Requirement                 | 1. Polling             | 2. Live connection      | 3. Local database            |
| --------------------------- | ---------------------- | ----------------------- | ---------------------------- |
| New message within 1 second | Only above 200,000 r/s | Yes                     | Yes                          |
| Nothing typed is lost       | Outbox                 | Outbox                  | Outbox                       |
| Typing signs                | No                     | Yes                     | Yes                          |
| Reading with no network     | No                     | No                      | Yes                          |
| First paint after a reload  | Waits for server       | Waits for server        | From disk                    |
| Server connections          | None held              | One per tab, 200,000    | One per browser, 100,000     |
| Private data on the disk    | Unsent and drafts      | Unsent and drafts       | Weeks of messages            |
| Code to build and keep      | Little                 | Gaps, heartbeats, retry | Plus schema, sync, one owner |

## Recommendation

**Pick Solution 2.** The one-second target rules out polling, and a small outbox
keeps typed text without a copy of the history. Nothing asks to read offline, so
Solution 3 would add a database to upgrade and private data to protect.

**Choose differently when:**

- **People must read offline, or the app must open instantly.** Build Solution
  3, and decide early, because it moves every read of the screen.
- **Chat is a side panel,** and a few seconds are acceptable. Solution 1 is one
  timer and no socket.
- **Connections are the server's limit.** Keep Solution 2's cache, and share one
  socket between tabs through a shared worker.

### The rest of the screen

These apply to all three solutions, except that polling has no typing signs.

#### Loading older history without a jump

A sentinel at the top of the list, or a "Load older messages" button, starts
`?before=`. New rows go _above_ what the person is reading, so the text jumps
down. Browsers can correct this, but not when the box is scrolled to the very
top, and Safari got the feature only in September 2026[^anchoring]. So turn it
off with `overflow-anchor: none` and do it yourself. If the older rows push the
text down by 3,000 pixels, scroll down by the same 3,000. `box` scrolls, and
`first` is the oldest row shown:

```ts
function prepend(box: HTMLElement, first: HTMLElement, older: Node): void {
  const before = first.getBoundingClientRect().top;
  first.before(older);
  box.scrollTop += first.getBoundingClientRect().top - before;
}
```

Anything that grows above the view later, such as a link preview, needs its
space reserved. A new message scrolls the list only for a person already at the
bottom, and otherwise shows a "3 new messages" button. Trim rows far from the
view, except one with focus, as
[list virtualization](../web-performance/list-virtualization.md#rows-of-unknown-height)
explains.

#### Unread marks

The server stores the highest `seq` each person read in each conversation, and
the unread count is the newest `seq` minus it. With 814 as the newest and a mark
at 810, four are unread. Your own messages move your mark forward. The client
reports a new mark only when the newest message is in view in a visible, focused
window. Otherwise a tab left open overnight marks everything read. The server
keeps the larger number and sends it to all the person's tabs and devices.

#### Typing signs

A typing person's client sends "typing" at most every 3 seconds, and the
receiver removes "Mira is typing" 5 seconds after the last one. The signal is
never stored or retried, because a late one is useless.

#### Drafts

Save a draft in `localStorage`, a small synchronous store, a moment after the
person changes it and when the page becomes hidden. A tab saves only its own
changes, so an idle tab cannot overwrite newer text, but two tabs typing in one
conversation still do. Delete a draft only after its message is in the outbox. A
tab that closes between the two shows both, which is better than losing text.

#### Links and formatting without script injection

Assigning message text to `innerHTML` tells the browser to read it as page code.
Then any member can run a script as every reader, which is
[cross-site scripting](../../system-design/security/injection-attacks.md#cross-site-scripting).
Instead, parse the text yourself and create only the elements you allow. Text
given to `textContent` or `append` stays text[^owasp].

```ts
function renderText(text: string): DocumentFragment {
  const out = document.createDocumentFragment();
  // The odd-numbered parts are the matches, and they start with http or https.
  text.split(/(https?:\/\/[^\s<>"]+)/).forEach((part, i) => {
    if (i % 2 === 0) return out.append(part); // a text node, never markup
    const link = document.createElement("a");
    link.href = part;
    link.textContent = part;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    out.append(link);
  });
  return out;
}
```

Bold and code work the same way, with `<strong>` and `<code>`. If you allow
links with their own label, permit only `http` and `https` addresses, because a
`javascript:` address runs code[^owasp]. If you must accept HTML, use a
maintained sanitizer, a filter that removes dangerous parts. The browser's
built-in Sanitizer API was not yet in Safari as of December 2026[^sanitizer].

#### Notifications

Ask for permission after the person clicks "Turn on notifications", never on
page load. Notify only when no tab is in front, which tabs tell each other over
a BroadcastChannel. Every tab may try, so give the notification the message `id`
as its `tag`: a new one replaces the old one with the same tag[^tag]. On most
mobile browsers `new Notification()` throws, and a service worker must show
it[^notify]. A closed app needs _push_, where the browser vendor's service wakes
the service worker (see
[Design a Notification System](../../system-design/interview-problems/notification-system.md)).
On iPhone and iPad this works for web apps added to the Home Screen[^webpush].

#### Announcing messages and keeping focus

A screen reader user needs to hear about new messages without being interrupted.
A
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
is an element whose changes are read aloud. The `log` role makes one for chat
histories, but it expects new content only at the end[^log]. This list also
gains old messages at the top and redraws rows. So keep the list silent, and
write new messages into a separate, visually hidden `<p role="status">` that is
on the page from the start.

The `status` role is polite: it waits until the reader is idle. Announce other
people's messages in the open conversation, and combine a burst into "5 new
messages". "Not sent" and "Reconnecting" go there too. A screen reader user
therefore does not hear other conversations or who is typing. Put each unread
count in the conversation's name in the list, and let people turn announcements
off.

[Focus](../accessibility-and-languages/keyboard-and-focus.md) is the element
that receives key presses. An arriving message must never move it, and after you
send, it stays in the text box. When a person opens another conversation, move
it to that conversation's text box, whose label names where they are. Give the
scrolling history `tabindex="0"`, a name, and a heading, so it can be reached
and scrolled with keys. Every message action is a real `button`.

## Failure modes

- **The browser deletes the outbox.** Safari can remove an unused site's
  data[^webkit], and no design here saves an unsent message from that.
- **The browser's database refuses the write,** for example because the disk is
  full. Keep the text in the box and say that it was not sent.
- **The session expires, or another person signs in.** Keep the outbox and send
  only in its author's session. Sign-out warns about unsent messages, then
  deletes them, the drafts, and the cache.
- **A tab from last week runs old code.** The server accepts old message shapes,
  or asks for a reload after drafts are saved
  ([version skew](../frontend-in-practice/shipping-frontend-assets.md#tabs-from-last-week)).

## In an interview

**Open with** two questions: Must it work offline, for reading or only for
sending? How fast must a message appear?

**Say it in one breath:** "A socket in each tab feeds a cache. My client names
each message and the server numbers it. A gap triggers a fetch. Unsent messages
wait in IndexedDB." To test it,
[fake the network](../frontend-in-practice/testing-user-interfaces.md#faking-the-network)
and deliver a duplicate, a gap, and a lost answer.

## Self-check

<details>
<summary>The live copy of your message arrives before the answer to your request. What does the screen show?</summary>

One message, because both carry the `id` your client made and `merge` writes one
entry.

</details>

<details>
<summary>The client holds everything up to 40 and receives 43. What does it do?</summary>

It keeps 43 and fetches after 40. The repeat of 43 changes nothing.

</details>

<details>
<summary>The product now wants history readable on a plane. What changes?</summary>

The screen reads from IndexedDB, and a service worker loads the app. The team
takes on schema upgrades, deletion at sign-out, and eviction.

</details>

## Related

- [Design a Chat System](../../system-design/interview-problems/chat-system.md)
  — the servers behind this client.
- [Real-Time Delivery](../../system-design/networking-and-security/realtime-delivery.md)
  — push against polling, and catching up after a break.

## Sources

[^script]:
    Grimoire. `scripts/experiments/chat-client.ts`, computed from the givens of
    this exercise, 2026.

[^ws]:
    Fette, Melnikov. "The WebSocket Protocol." RFC 6455, sections 7.2.3 and
    10.2, IETF, 2011. <https://www.rfc-editor.org/rfc/rfc6455>

[^wsapi]:
    WHATWG. "WebSockets Standard", Ping and Pong frames. Accessed December 2026.
    <https://websockets.spec.whatwg.org/#ping-and-pong-frames>

[^throttle]:
    Archibald. "Heavy throttling of chained JS timers beginning in Chrome 88."
    Chrome for Developers, 2021.
    <https://developer.chrome.com/blog/timer-throttling-in-chrome-88>

[^sharedworker]:
    Web Platform Status, feature "Shared workers". Accessed December 2026.
    <https://webstatus.dev/features/shared-workers>

[^webkit]:
    Liu. "Updates to Storage Policy." WebKit blog, 2023.
    <https://webkit.org/blog/14403/updates-to-storage-policy/>

[^anchoring]:
    Web Platform Status, feature "overflow-anchor". Accessed December 2026.
    <https://webstatus.dev/features/overflow-anchor>. The behavior at the top is
    in W3C CSSWG, "CSS Scroll Anchoring Module Level 1."
    <https://drafts.csswg.org/css-scroll-anchoring-1/>

[^owasp]:
    OWASP. "Cross Site Scripting Prevention Cheat Sheet." Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html>

[^sanitizer]:
    Web Platform Status, feature "Sanitizer API". Accessed December 2026.
    <https://webstatus.dev/features/sanitizer>

[^tag]:
    WHATWG. "Notifications API Standard", tags example. Accessed December 2026.
    <https://notifications.spec.whatwg.org/#tags-example>

[^notify]:
    MDN. "Notification: Notification() constructor." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Notification/Notification>

[^webpush]:
    WebKit. "Web Push for Web Apps on iOS and iPadOS." WebKit blog, 2023.
    <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/>

[^log]:
    MDN. "ARIA: log role." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/log_role>
