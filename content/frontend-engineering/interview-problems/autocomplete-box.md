---
title: Design an Autocomplete Box
summary:
  A search box that suggests while you type, shared by several teams. The answer
  turns on when to ask, which replies to show, and whether every reader can use
  the list.
type: problem
status: reviewed
tags: [frontend, accessibility, caching, latency, components]
last-verified: 2026-12-30
requires:
  - ../browser/tasks-microtasks-frames.md
  - ../components-and-state/server-state.md
---

# Design an Autocomplete Box

## TL;DR

- Build **one accessible component** that waits for a 150 ms pause and asks the
  server. It caches replies and draws only the reply for the current text.
- The deciding requirement is one box for several teams, over data too large to
  download, with every state visible and announced.
- It costs careful interaction code. With the typing assumed here, a
  12-character search sends about 9 requests.
- A native `<datalist>` wins for a small internal page. A downloaded index wins
  when the list is small, public, and must answer instantly.

## The problem

"Design the search box at the top of our site. It suggests things while people
type. About twenty pages use it, and five teams want it for their own data."

A _suggestion_ is a ready answer offered under the box. The server half, which
finds and ranks suggestions, is
[Design Search Autocomplete](../../system-design/interview-problems/search-autocomplete.md).
This page is the browser half, so the server is one address that takes the typed
text and returns a short list.

Three things make it hard. A reply can arrive for text that is **no longer in
the box**. Nadia types `ca`, then `cat`. The reply for `ca` is slow and lands
last, so the box says `cat` above a list that starts with "car seat". Waiting
before you ask saves requests but **delays the suggestion**. And a list of plain
`<div>` elements **does not exist** for a _screen reader_, a program that reads
the page aloud.

## Requirements

**It must:**

- show up to 8 suggestions while the reader types, with the match marked,
- work with a mouse, keyboard, touch screen, and screen reader,
- work for Chinese and Japanese typing,
- show loading, empty, and failed states,
- let each team plug in its data and decide what a choice does.

**How well.** These are givens of the exercise:

- The box receives 5 million searches a day, 12 characters long on average.
- A network round trip, request out and reply back, takes 100 ms (milliseconds)
  on a typical phone. The server takes 30 ms more.
- Suggestions appear within **300 ms** after the reader pauses.
- The largest team searches 2 million items, ranked on the server, and the list
  changes during the day.

**Out of scope:** how the server ranks, the results page, and voice search.

**Assumptions,** each worth saying aloud:

- _The typed text is always allowed._ Someone may search for words that no
  suggestion contains, so the box never forces a choice.
- _A list may be a minute old,_ since nothing is bought or changed from it.
- _A failed suggestion is minor,_ as long as Enter still searches.
- _The box sits in an HTML `<form>`_ that leads to the results page, so search
  works before any script runs.

## Estimates

**How many requests does typing make?** The standard tool to reduce them is
[debouncing](../browser/tasks-microtasks-frames.md#doing-less-later-or-once):
restart a timer at every key, and send only when the timer runs out. A key leads
to a request only if the next key comes later than the wait. The last key always
sends one. So the count depends on the gaps between keys.

A study had 168,000 volunteers copy English sentences, almost all on physical or
laptop keyboards. Their mean gap was about 239 ms, with fast typists near 120 ms
and slow ones over 480 ms[^dhakal]. Copying on a keyboard is not composing a
search on a phone, so treat this as a rough guide. As a given, one 12-character
search has these 11 gaps in ms. They average 242:

`150 120 200 160 600 130 250 180 350 220 300`

With no suggestions for a single character, a script counts:

| Wait   | Requests per search | Peak requests a second | Shown after a pause |
| ------ | ------------------- | ---------------------- | ------------------- |
| none   | 11                  | 1,910                  | 146 ms              |
| 150 ms | 9                   | 1,563                  | 296 ms              |
| 300 ms | 3                   | 521                    | 446 ms              |

Follow the 150 ms row. The first key sends nothing, because it is a single
character, so the first gap does not count. Of the other ten, only 120 and 130
ms are shorter than the wait. The remaining eight each let a request out, and
the last key adds the ninth.

The peak is three times the average. That is 5,000,000 ÷ 86,400 × 3 ≈ 174
searches a second. The last column adds the wait, 100 ms of network, 30 ms of
server, and 16 ms to draw, about one screen refresh.

_Decides:_ a 300 ms wait breaks the 300 ms target. The wait is at most about 150
ms, which leaves only 4 ms spare on a 100 ms network. It saves just 2 requests
in 11. Size the server for that.

## Three solutions

In all three, each change to the `<input>` fires an `input` event that your code
listens for. Suggestions come from `GET /suggest?q=ca`, where the _prefix_ `ca`
is the start of what the reader may be typing.

### Solution 1 — A native list, one request per pause

HTML has a built-in pairing for this. A `<datalist>` holds `<option>` elements,
and an `<input list="…">` that names it offers them as suggestions[^datalist].
The browser draws the drop-down and handles the keys. Set `autocomplete="off"`,
which asks the browser not to fill in its own saved values[^autocomplete], so
two lists do not stack.

**Typing `cat`:**

1. Each `input` event restarts a timer of 150 ms, the wait from the estimates.
2. When the reader pauses, the script sends the current text.
3. The script checks that the box still holds that text. If it does not, it
   drops the reply.
4. It replaces the `<option>` elements with the new ones.
5. The reader picks one, or presses Enter and the form submits.

```mermaid
flowchart TD
    accTitle: A datalist filled after each pause
    accDescr: Keys restart a timer in the page. When it runs out the page asks the server and puts the reply into a datalist, which the browser itself draws.
    K[Keys] --> T[Timer of 150 ms]
    T --> S[Suggest server]
    S --> D[datalist options]
    D --> B[Browser draws the list]
```

_Figure: Your code only fills the list. The browser owns how it looks and
behaves._

You give up control of the list. The standard encourages the browser to filter a
long list by the typed text[^datalist]. So it can hide a suggestion that your
server matched despite a typo. A reader types `cst`, the server answers "cat
food", and the browser may drop it because the label does not contain `cst`. You
cannot mark the matching letters or put "Loading" in the list, so any state must
be written beside the box.

As of December 2026, `<datalist>` is still not
[_Baseline_](../frontend-in-practice/browser-support.md#baseline), the mark for
features that work in all major browsers[^ws-datalist]. MDN also lists
accessibility gaps. Zoom does not enlarge the options, and you can barely style
them for high contrast. Some screen reader and browser pairs, such as NVDA with
Firefox, do not announce the list[^mdn-datalist].

- **Good at:** very little code, and keyboard behavior you did not write.
- **Costs:** no control over the list's looks, and behavior that differs between
  browsers.
- **Breaks when:** the design needs marked matches, a visible error, or an
  announcement that works everywhere.

### Solution 2 — A cached asynchronous combobox

A _combobox_ is the accessibility name for an input joined to a popup list of
choices[^apg]. You draw the list yourself and tell the browser what each part
is. _Asynchronous_ means the choices arrive later, over the network.

#### The parts

Attributes from _ARIA_, a standard set of HTML attributes that describe widgets
to screen readers, connect the parts[^apg]:

```html
<label for="q">Search products</label>
<input
  id="q"
  name="q"
  type="text"
  role="combobox"
  aria-expanded="true"
  aria-controls="hints"
  aria-autocomplete="list"
  aria-activedescendant="hint-1"
  autocomplete="off"
/>
<ul id="hints" role="listbox" aria-label="Suggestions">
  <li id="hint-0" role="option" aria-selected="false">car seat</li>
  <li id="hint-1" role="option" aria-selected="true">cat food</li>
</ul>
<p role="status">2 suggestions</p>
```

The input is `type="text"`, because the standard for ARIA in HTML does not allow
the `combobox` role on `type="search"`[^html-aria].

The important choice is that **focus never leaves the input**. _Focus_ is the
one element that receives key presses. The arrow keys move a highlight, and
`aria-activedescendant` names the highlighted option, so a screen reader reads
it while the reader goes on typing[^apg]. When the list closes, set
`aria-expanded="false"` and remove `aria-activedescendant`. Remove it for each
new list too, because the highlighted option is gone.

The `status` paragraph is a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced),
an element whose new text is spoken without moving focus. Without it, a blind
reader does not know that a list appeared. Keep it in the page from the start.
Write into it only when a reply is drawn: the count, "No suggestions", or the
failure. Then it does not talk over each key. Clear it when the list closes.

#### Asking and answering

```ts
type Item = { id: string; label: string; matches: [number, number][] };
type State =
  | { kind: "closed" | "loading" | "empty" | "failed" }
  | { kind: "results"; items: Item[] };
type Source = (query: string, signal: AbortSignal) => Promise<Item[]>;
type Render = (state: State) => void;

function suggester(source: Source, render: Render, minLength = 2) {
  const cache = new Map<string, State>();
  let timer: number | undefined;
  let controller: AbortController | undefined;

  return function onText(text: string): void {
    const query = text.trim().normalize("NFC");
    window.clearTimeout(timer);
    controller?.abort(); // any reply still on the way is now unwanted
    if (query.length < minLength) return render({ kind: "closed" });

    const saved = cache.get(query);
    if (saved) return render(saved);

    timer = window.setTimeout(async () => {
      const current = (controller = new AbortController());
      render({ kind: "loading" });
      try {
        const limit = AbortSignal.timeout(5000); // or "loading" may never end
        const signal = AbortSignal.any([current.signal, limit]);
        const items = await source(query, signal);
        if (current.signal.aborted) return;
        const state: State = items.length
          ? { kind: "results", items }
          : { kind: "empty" };
        cache.set(query, state);
        render(state);
      } catch {
        if (!current.signal.aborted) render({ kind: "failed" });
      }
    }, 150);
  };
}
```

```mermaid
flowchart TD
    accTitle: The cached combobox
    accDescr: Each change of the text is looked up in a memory cache. A hit is drawn at once, and a miss waits for a pause, asks the server, and draws the reply.
    K[Text changes] --> C{In the cache?}
    C -->|yes| D[Draw list and count]
    C -->|no| T[Wait 150 ms]
    T --> S[Ask the server]
    S --> D
```

_Figure: A new key cancels the timer and the request, so a reply for old text is
never drawn._

**Typing `cat`,** step by step:

1. `c` is below the minimum length, so nothing is sent. One letter matches so
   much that eight suggestions say little. For Chinese, one character can be a
   whole word, so make the minimum a setting.
2. `ca` starts the timer. The reader pauses, and the request goes out.
3. The reader types `t` before the reply arrives. The old request is
   [aborted](../components-and-state/server-state.md#race-conditions), so its
   reply can never replace a newer one.
4. After 150 quiet ms the box asks for `cat` and draws the reply.
5. Backspace returns to `ca`. If that reply arrived earlier, it comes from the
   cache with no wait and no request.

**Caching.** The `Map` is a small
[query cache](../components-and-state/server-state.md#the-query-cache). Give it
a size limit and a lifetime of about a minute, or a long visit piles up old
lists. A `Cache-Control: max-age=60` header also lets the browser's
[HTTP cache](../../system-design/core-concepts/caching.md) answer repeats across
pages. Mark personal suggestions `private`.

It is tempting to answer `cat` by filtering the reply for `ca`. That is safe
only if the server says the `ca` list was complete, because the best `cat` items
may rank below eighth. If "cat litter" ranks tenth for `ca`, it is not in the
reply, and no filter can bring it back.

**States.** Each needs its own words, as in
[loading, empty, and failed](../components-and-state/server-state.md#loading-empty-and-failed).
While loading, keep the old list and add a small mark, because a list that
vanishes at every key flickers. On "empty", say "No suggestions. Press Enter to
search." On "failed", say so and offer a **Retry** button. Put these messages
and the button outside the listbox, since they are not options.

#### Keys, pointer, and clicks

The keys follow the combobox pattern of the W3C's authoring guide[^apg]:

| Key                    | List open                           | List closed     |
| ---------------------- | ----------------------------------- | --------------- |
| Down, Up               | Move the highlight                  | Open the list   |
| Enter                  | Accept the highlight, else submit   | Submit the form |
| Escape                 | Close the list                      | Clear the box   |
| Tab                    | Close and move to the next control  | Move on         |
| Left, Right, Home, End | Drop the highlight, move the cursor | Move the cursor |

Nothing is highlighted until the reader presses an arrow or points at an option,
or Enter would replace their text with a guess. Call `preventDefault()`, which
cancels the browser's usual reaction, when you use Down, Up, or Enter on an
option, and when Escape closes the list. Every close, including Tab, a choice,
and lost focus, also calls `onText("")`. That cancels the timer and request,
which would otherwise reopen the list. To reopen it, pass in the box's text.

Mouse and keyboard share **one** highlight. Set it on `pointermove`, not when
the pointer enters, or a list that appears under a resting mouse steals the
highlight. After an arrow key, scroll the option into view.

Clicking has a trap. Pressing the mouse button on the list moves focus away from
the input, which fires `blur`. If `blur` closes the list, the option is gone
before the `click` arrives. So call `preventDefault()` on `mousedown` over the
list, which keeps focus where it is[^focus], and choose the option on `click`. A
tap works the same way, because the browser sends `mousedown` after the finger
lifts and before `click`[^touch]. For the Retry button, close only when focus
leaves the whole component, which `focusout` and its `relatedTarget` tell you. A
phone screen reader user has no arrow keys and reaches an option by touch.
Choosing must work through `click` alone, and exploring must not close the list.

#### Marking the match without HTML

The easy way to bold the typed letters is to have the server send
`<b>ca</b>t food` and assign it to `innerHTML`. The browser then parses the
string as markup. If any part came from a user, such as a product title, it can
run their script in your reader's session. This attack is
[cross-site scripting](../../system-design/security/injection-attacks.md#cross-site-scripting),
and `innerHTML` is a common way in[^innerhtml].

So the server sends plain text and the start and end of each match. The browser
cuts the label at those positions and appends the pieces as text, wrapping each
match in a `<mark>` element whose `textContent` it sets. `textContent` never
parses markup[^innerhtml]. Agree that positions count UTF-16 units, as
JavaScript's `slice` does, or an emoji
[shifts every mark](../accessibility-and-languages/internationalization.md#characters-are-not-letters).

#### Chinese, Japanese, and phones

Chinese and Japanese are typed through an _input method editor_ (IME). Several
keys build one piece of text, and the reader often picks it from the IME's own
list. This is _composition_. Meanwhile `input` events fire with half-built text,
flagged `isComposing`[^uievents].

Skipping those events looks right, but it breaks phones. A Chrome engineer wrote
in 2018 that Gboard, an Android keyboard, also composes English and ends each
word at the space[^android]. A box that skips would show nothing while such a
word is typed. So search on every `input` event, even if half-built text gets a
poor list for a moment.

Keys are different. In the `keydown` handler, do nothing if `event.isComposing`
is true or `event.keyCode` is `229`, because that key belongs to the IME.
Otherwise Enter would choose a suggestion when the reader meant to accept a
word. The `229` test covers browsers that end composition just before that key
event[^keydown]. See [Events in the DOM](../browser/dom-events.md).

On a phone, `enterkeyhint="search"` asks for a search label on the Enter
key[^html-input]. For product codes or names, `autocapitalize="none"` and
`autocorrect="off"` stop the keyboard from rewriting them. `autocorrect` has
worked in all major browsers only since September 2026[^autocorrect].

The on-screen keyboard can cover half the list. By default it may shrink only
the _visual viewport_, the part of the page you can see, while the layout stays
the same size. `window.visualViewport.height` gives the visible height, so cap
the list to what fits below the input[^viewport]. Test on real phones.

#### A component other teams can use

Five teams differ in their data and in what a choice does, but not in keys,
focus, or announcements. So each team passes only a visible label, a `Source`, a
function for a chosen suggestion, and the minimum length. The label is required,
so no box ships without a name. The component creates its own ids, so two boxes
on one page do not collide. Check each reply's shape
[at the boundary](../frontend-in-practice/types-at-the-edges.md). With one
framework, you can put the same contract around a tested
[headless component](../components-and-state/component-design.md#behavior-without-looks).

- **Good at:** any amount of data, server ranking, every state, and one place to
  fix accessibility.
- **Costs:** the interaction code above, and a test matrix of browsers, screen
  readers, IMEs, and phones.
- **Breaks when:** the network is slow or absent, because each new prefix waits
  a full round trip. If that trip takes 400 ms instead of 100, a suggestion
  appears after 150 + 400 + 30 + 16 = 596 ms, about twice the target.

### Solution 3 — A local index with the server as backup

To take the network out of that sum, download the suggestions before the reader
types, and search them in the browser. An _index_ is a copy of the data arranged
for fast lookup. Here it is a sorted array with one entry for each word start,
so `foo` finds "cat food". Each entry holds the lowercased text and the item it
belongs to.

**Can the data fit?** Take 40 bytes an item, compressed to a third when sent, on
a link of 10 megabits a second. Then 20,000 items are 267 KB and arrive in 0.2
seconds. All 2 million are 27 MB and take 21 seconds, so they do not fit. The
browser holds the **20,000 most popular** and asks the server for the rest.

**Typing `cat`:**

1. After the page has loaded, a [web worker](../browser/web-workers.md), a
   second thread, downloads the index file and prepares it. The main thread,
   which draws the page, stays free and sends the worker each new text.
2. At `ca`, a _binary search_ halves the sorted array until it finds the first
   match. With three words an item, that is about 16 steps for 60,000 entries.
   It then reads the neighbors that also start with `ca` and keeps the 8 most
   popular.
3. The box draws them with no timer and no request.
4. If fewer than 8 match, or the index has not arrived, the box asks the server
   as in Solution 2. It adds the items not yet shown below the local ones.

```mermaid
flowchart TD
    accTitle: Local index first, server second
    accDescr: The typed text is looked up in a downloaded index. If that gives eight results they are shown, and otherwise the server is asked and its results are added.
    T[Typed text] --> I[Search local index]
    I -->|8 matches| L[Show list]
    I -->|fewer than 8| S[Ask the server]
    S -->|append results| L
```

_Figure: The server is asked only for what the local copy cannot answer._

Add server results _below_ the local ones, because reordering a list while
someone aims at it makes them pick the wrong row. Publish the file under a new
name for each version, so browsers can cache it for a long time, as in
[shipping frontend assets](../frontend-in-practice/shipping-frontend-assets.md).
As a given, 7 of 10 lookups are answered locally. Then peak server traffic falls
from about 1,563 to about 469 requests a second.

- **Good at:** instant answers for popular items, and suggestions that survive a
  lost connection.
- **Costs:** a download that most visitors may never use, a build job, a second
  ranking, and two code paths.
- **Breaks when:** the data is private, personal, or changes by the minute. A
  removed item stays in every downloaded copy until the file is replaced, and
  anyone can read the whole file.

## Comparison

| Requirement              | Native list       | Cached combobox    | Local index plus server |
| ------------------------ | ----------------- | ------------------ | ----------------------- |
| Shown within 300 ms      | Yes, 296 ms       | Yes, 296 ms        | Yes, instant if local   |
| Marked matches           | No                | Yes                | Yes                     |
| States and Retry         | Outside the list  | Yes                | Yes                     |
| Screen readers           | Varies by browser | Yours to get right | Yours to get right      |
| 2 million changing items | Yes               | Yes                | Only through the server |
| Peak requests a second   | 1,563             | 1,563 or less      | about 469               |
| Work to build and run    | Hours             | Weeks              | Weeks plus a build job  |

The work row is a judgment.

## Recommendation

**Pick the cached combobox, built once as a shared component.** The deciding
requirement is that five teams need marked matches and reliable announcements
over data that changes during the day. The native list cannot mark a match, and
its announcements vary by browser. The local index holds 1% of the largest
team's items, goes stale, and adds a build job for each team.

**Choose differently when** the requirements move:

- _One internal page, a short list, plain looks:_ use `<datalist>`, or a
  `<select>` if the value must come from the list.
- _Under 50,000 public items that change daily, on poor connections:_ use the
  local index. Then the server backup may not be needed at all.
- _The server pays for each request and load matters more than speed:_ raise the
  wait to 300 ms and relax the target.

## Failure modes

- **A release breaks one browser.** Twenty pages fail together, so
  [test by typing and pressing keys](../frontend-in-practice/testing-user-interfaces.md).
  The script also handles Enter, so a fault there can stop the plain search too.
- **The server is slow or down.** The five-second limit in the code ends
  "loading" and shows "failed", and Enter still searches. Each new pause still
  sends a request, so the server should refuse early when overloaded.

## In an interview

**Open with** the questions that pick the solution: How big is the data, and who
ranks it? Who uses the box, on what devices, in which languages? How fast must
it feel?

**Say it in one breath:** "One combobox debounces briefly and aborts old
requests. It caches by prefix and keeps focus in the input. It announces the
result count. Each team supplies the data."

**Expect these follow-ups:**

- _Why not send every key?_ You can, at 11 requests a search instead of 9.
- _How do you know a screen reader user can use it?_ Try it with real screen
  readers on desktop and phone, because correct attributes do not prove it.

## Self-check

<details>
<summary>A reader types fast and the reply for "ca" arrives after "cat" is typed. Why is nothing wrong shown?</summary>

The `t` key aborted the controller for `ca`. The code checks that signal before
it draws, so the old reply is dropped even if the source ignored the signal.

</details>

<details>
<summary>Clicking a suggestion closes the list and chooses nothing. Why?</summary>

The mouse press moved focus off the input, and the `blur` handler removed the
list before the click. Cancel `mousedown` on the list, so focus stays.

</details>

<details>
<summary>A team wants suggestions from each user's own private documents. Can they use the local index?</summary>

Only with care. The file must be built per user and must not be cached where
others can read it, and it stays on a shared computer. The server path with a
`private` response is simpler.

</details>

## Related

- [Design Search Autocomplete](../../system-design/interview-problems/search-autocomplete.md)
  — the server that finds and ranks the suggestions.
- [Server State](../components-and-state/server-state.md) — races, caches, and
  the states of a request.
- [Keyboard and Focus](../accessibility-and-languages/keyboard-and-focus.md#widgets-with-arrows)
  — arrow keys inside one widget.

## Sources

[^dhakal]:
    Dhakal, Feit, Kristensson, Oulasvirta. "Observations on Typing from 136
    Million Keystrokes." CHI, 2018.
    <https://userinterfaces.aalto.fi/136Mkeystrokes/resources/chi-18-analysis.pdf>

[^datalist]:
    WHATWG. "HTML Standard: The datalist element and the list attribute."
    <https://html.spec.whatwg.org/multipage/input.html#the-list-attribute>
    Accessed December 2026.

[^mdn-datalist]:
    MDN. "The HTML data list element." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/datalist>

[^ws-datalist]:
    Web Platform Status. "datalist element." Accessed December 2026.
    <https://webstatus.dev/features/datalist>

[^autocomplete]:
    MDN. "HTML autocomplete attribute." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/autocomplete>

[^apg]:
    W3C WAI. "Combobox Pattern." ARIA Authoring Practices Guide. Accessed
    December 2026. <https://www.w3.org/WAI/ARIA/apg/patterns/combobox/>

[^html-aria]:
    W3C. "ARIA in HTML." W3C Recommendation, 2026.
    <https://www.w3.org/TR/html-aria/>

[^focus]:
    MDN. "HTMLElement: focus() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/focus>

[^touch]:
    W3C. "Touch Events," Interaction with Mouse Events. Accessed December 2026.
    <https://www.w3.org/TR/touch-events/#mouse-events>

[^android]:
    Ryan Landay (Chromium). "Proper use of compositionstart and
    compositionupdate events for Android IMEs." W3C public-editing-tf mailing
    list, 2018.
    <https://lists.w3.org/Archives/Public/public-editing-tf/2018Feb/0000.html>

[^innerhtml]:
    MDN. "Element: innerHTML property." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/innerHTML>

[^uievents]:
    W3C. "UI Events," sections on composition events. Accessed December 2026.
    <https://www.w3.org/TR/uievents/>

[^keydown]:
    MDN. "Element: keydown event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/keydown_event>

[^html-input]:
    WHATWG. "HTML Standard: Input modalities, the enterkeyhint attribute."
    Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/interaction.html#input-modalities:-the-enterkeyhint-attribute>

[^autocorrect]:
    Web Platform Status. "autocorrect." Accessed December 2026.
    <https://webstatus.dev/features/autocorrect>

[^viewport]:
    MDN. "VisualViewport." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport>
