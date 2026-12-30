---
title: Events in the DOM
summary:
  How a click or key press travels through the page, which code hears it, and
  how to stop, share, and clean up listeners without breaking other code.
type: concept
status: reviewed
tags: [frontend, web, accessibility]
last-verified: 2026-12-30
aliases: [event propagation, DOM event model]
terms:
  Event capturing: "#three-phases"
  Event bubbling: "#three-phases"
  Default action: "#stopping-and-preventing"
  Event delegation: "#one-listener-for-many-elements"
  Pointer event: "#pointer-mouse-and-touch"
  Passive listener: "#scrolling-must-not-wait"
requires:
  - ./tasks-microtasks-frames.md
---

# Events in the DOM

## TL;DR

- An event travels down the tree to the element it happened on, then back up.
  Most listeners hear it on the way up, which is called _bubbling_.
- `stopPropagation` hides the event from code you may not know about.
  `preventDefault` only cancels what the browser would do next.
- _Delegation_ is one listener on a parent that serves many children. It works
  only for events that reach the parent.
- A _passive_ listener promises not to cancel, so the browser can scroll without
  waiting for your code.
- Remove listeners with an `AbortSignal`, and check for input composition before
  you act on the Enter key.

## Why it matters

A web page is a tree of nested elements called the
[DOM](./html-to-pixels.md#from-bytes-to-a-tree). When a user clicks a delete
icon, the click also happens inside its button, inside a table row, and inside
the page. Several pieces of code may care. The button deletes, the row opens a
detail view, an analytics script counts clicks, and an open menu closes itself.

The browser needs a fixed rule for who hears the click and in what order.
Without knowing the rule, you get bugs that look random. Priya deletes an order,
and the order's detail view opens on top of the table. A developer stops the
click inside the button, which cures that. Now the open menu no longer closes
when she presses delete, and the analytics count is too low.

Other bugs come from the same gap. A scroll handler makes a phone stutter. A
Japanese user presses Enter to pick a word, and the form sends a half-written
message.

## How it works

An _event_ is an object that says what happened. A _listener_ is a function that
you register on a node for one event type, with `addEventListener`.

### Three phases

The node where the event happened is its _target_. Before any listener runs, the
browser builds the _path_: the target and all of its ancestors up to the
`window`. It then walks that path twice[^dom].

1. **Capture.** From the `window` down toward the target. Only listeners added
   with `capture: true` run. This walk is _event capturing_.
2. **Target.** The target's own capture listeners run on the way down, and its
   other listeners run on the way up.
3. **Bubble.** From the target's parent back up to the `window`. Listeners
   without `capture` run. This is _event bubbling_, and it happens only if the
   event's `bubbles` property is true.

```mermaid
sequenceDiagram
    accTitle: The path of one click on a button
    accDescr: The event goes from the window through the document and a list down to the button in the capture phase, then back up in the bubble phase.
    participant W as window
    participant D as document
    participant L as list
    participant B as button
    W->>D: 1. capture
    D->>L: 2. capture
    L->>B: 3. capture
    Note over B: target:<br/>capture, then bubble
    B-->>L: 4. bubble
    L-->>D: 5. bubble
    D-->>W: 6. bubble
```

_Figure: Every ancestor gets two chances to hear an event, one before the target
and one after it._

Put an ordinary listener on the `list` and another on the `button`. The click
passes the list at step 2, and nothing runs there, because that listener waits
for the way up. The button's listener runs at the target, and the list's runs at
step 4. Add `capture: true` to the list's listener, and it runs first.

Inside a listener, `event.target` is where the event happened, and
`event.currentTarget` is the node whose listener is running. A click on an icon
inside a button has the icon as `target`, although your listener sits on the
button. After the dispatch ends, `currentTarget` is `null` again[^dom]. So read
it before the first `await`.

Because the path is built first, moving the target in a listener does not change
who hears the event. A listener that throws has its error reported, and the
others still run[^dom].

### Stopping and preventing

Two methods sound alike and do unrelated things. `stopPropagation` holds back
other listeners, and `preventDefault` holds back the browser itself.

`event.stopPropagation()` ends the walk. The other listeners on the current node
for the same pass still run, and `stopImmediatePropagation()` skips those
too[^dom]. No later step of the walk runs. So a capture listener on the target
that calls `stopPropagation` also silences the target's other listeners, because
they belong to the way up[^dom].

A _default action_ is what the browser does by itself after the event. It may
follow a link, tick a checkbox, submit a form, or insert a typed character.
`event.preventDefault()` cancels it. It works only when the event's `cancelable`
property is true and the listener is not passive. Otherwise the call does
nothing[^dom]. Check `event.defaultPrevented` to see whether it took effect.

Neither method implies the other. A click that you stop still ticks the
checkbox. A click that you prevent still bubbles to every ancestor.

```figure
name: event-path
alt:
  Three nested boxes named card, row, and checkbox, with a numbered list of the
  listeners that ran for the last click. Controls stop the event or prevent the
  default action at a chosen listener.
guide:
  - "**The boxes** are real elements. The card contains the row, and the row
    contains a real checkbox."
  - "**The numbered list** shows the listeners that ran, in the order the browser
    called them. Each line names `currentTarget` and the phase."
  - "**The target line** shows `event.target`, which stays the same for every
    line of one click."
  - "**The line under the list** says what happened to the default action, which
    for a checkbox is changing its tick."
  - "**stopPropagation in** and **preventDefault in** choose one listener that
    makes that call. **capture listeners** turns the three capture listeners on
    or off."
  - "Try this: stop in *card, capture* and click the checkbox. No other listener
    runs, and the box still changes."
  - "Then stop in *checkbox, capture* and click it again. The checkbox's own
    bubble listener goes silent too."
```

_Figure: Stopping the walk and canceling the default action are separate
switches._

Prevent the default in _card, bubble_, which is the last listener to run. The
box still goes back to its old state, because the browser waits for the whole
walk before it settles the default action. So a distant ancestor can cancel what
a checkbox does.

#### Why stopPropagation is a trap

Stopping an event does not only affect the handler you had in mind. It hides the
event from every node further along the path, including code that another team
owns.

A common case is the _outside click_: a menu listens on the `document` and
closes itself when a click lands outside it. One button somewhere calls
`stopPropagation`, and clicking that button no longer closes the menu. An
analytics script that counts clicks on the `document` misses it too. Nothing
throws, so nobody notices for a while.

Prefer one of these:

- Let the event travel, and have the outer handler decide. It can check
  `event.target`, or `event.defaultPrevented` as a sign that somebody already
  handled the click.
- Listen for outside clicks in the capture phase. Your listener then runs before
  any `stopPropagation` deeper in the tree.

```ts
document.addEventListener(
  "pointerdown",
  event => {
    if (!event.composedPath().includes(menu)) close();
  },
  { capture: true, signal },
);
```

The platform can also do this for you. A _popover_ is an element with the
`popover` attribute. With `popover="auto"`, a click outside or the Esc key
closes it, with no listener of yours[^popover]. It works in Chrome 116, Firefox
125, Safari 17, and Safari on iOS 18.3, and has been in every major engine since
January 2025[^baseline].

A click listener on a `<div>` is also a trap of another kind. A `<button>` fires
`click` for the Enter and Space keys as well as for a pointer. An element that
you only made focusable with
[`tabindex`](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)
does not[^click].
[Use a button](../accessibility-and-languages/semantic-html-and-aria.md#the-element-that-already-works)
for anything that acts.

### One listener for many elements

_Event delegation_ means that you put one listener on a parent and work out
which child was meant. It serves children that are added later, and you have one
thing to remove.

```ts
list.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest("button[data-delete]");
  if (!button || !list.contains(button)) return;
  remove(button.getAttribute("data-delete")!);
});
```

`closest` climbs from the target to the nearest match, so a click on the icon
inside the button still counts. The `contains` check rejects a match outside the
list.

Delegation in the bubble phase hears only events that bubble. Several common
ones do not:

| You want to know about     | Does not bubble      | What to do on a parent                         |
| -------------------------- | -------------------- | ---------------------------------------------- |
| Focus entering a field     | `focus`, `blur`      | Use `focusin` and `focusout`[^uievents]        |
| The pointer entering a box | `pointerenter`       | Use `pointerover`, which bubbles[^pointer]     |
| An element scrolling       | `scroll`[^cssom]     | Listen on that element, or use `capture: true` |
| An image or video loading  | `load`, media events | Listen on the element, or use `capture: true`  |

The `capture: true` route works because the downward pass visits every ancestor,
whether the event bubbles or not[^dom]. React's source keeps a list of events
that it cannot delegate in the bubble phase, and `scroll`, `load`, `toggle`, and
the media events are on it[^reactsrc].

#### Events from inside a component

A component can hide its internal elements in a _shadow root_, a private subtree
attached to a _host_ element. Events from inside are _retargeted_: a listener
outside sees the host as `event.target`, not the internal element[^dom]. So
`target.closest(...)` in a delegated listener cannot find anything inside the
component.

`event.composedPath()` returns the real path during the dispatch. A _closed_
shadow root hides its nodes from that list for listeners outside[^dom].

#### Events of your own

You can announce something that happened with a `CustomEvent`. All three flags
start as `false`: `bubbles`, `cancelable`, and `composed`, which lets an event
leave a shadow root[^dom]. Set the ones you need.

```ts
const sent = row.dispatchEvent(
  new CustomEvent("row-delete", {
    detail: { id },
    bubbles: true,
    cancelable: true,
  }),
);
if (sent) row.remove(); // false when a listener called preventDefault()
```

`dispatchEvent` runs the listeners before it returns, so the answer is ready on
the next line[^dom]. Events that your code creates have `isTrusted` set to
`false`, which separates them from events that the browser creates[^dom].

### Pointer, mouse, and touch

A _pointer event_ is one event family for mouse, pen, and finger: `pointerdown`,
`pointermove`, `pointerup`, and `pointercancel`. `pointerType` says which device
it was. The specification became a W3C Recommendation as Level 3 in June
2026[^pointer]. Browsers still send _compatibility mouse events_ for old code.
Calling `preventDefault` on `pointerdown` suppresses some of those, such as
`mousedown` and `mouseup`. It never suppresses `mouseover`, `mouseout`, or
`click`[^pointer].

A drag shows the problem that _pointer capture_ solves, which is unrelated to
the capture phase in spite of its name. The user presses on a slider handle and
moves fast, and the pointer leaves the handle. Later events would go to whatever
is underneath. `setPointerCapture` sends every later event of that pointer to
the handle until release[^pointer].

Touch and pen on a touchscreen should capture implicitly, so events keep going
to the element where the finger went down[^pointer]. A mouse normally does not.

`pointercancel` means that the browser has ended this stream of pointer events,
so no `pointerup` will come. A common reason is that the browser took the
gesture over to scroll[^pointer]. Canceling a pointer event cannot stop
scrolling or zooming. The CSS property `touch-action` declares it in advance. A
horizontal slider sets `touch-action: pan-y`, which leaves vertical scrolling to
the browser and horizontal movement to you[^pointer]. A drag also needs a way to
do the same job with single clicks or taps, and a way to do it
[from the keyboard](../interview-problems/kanban-board.md#dragging-with-a-keyboard)[^wcag].

### Scrolling must not wait

Your listeners run on the
[main thread](./tasks-microtasks-frames.md#one-thread-for-everything). A
`touchmove` or `wheel` listener may call `preventDefault` to block the scroll,
so the browser has to wait for it before it moves the page. A
[long task](./tasks-microtasks-frames.md#long-tasks) then turns into a page that
ignores the finger.

A _passive listener_ is registered with `passive: true`, which promises that it
will not cancel. The browser can scroll immediately[^dom].

For `touchstart`, `touchmove`, `wheel`, and `mousewheel`, the DOM Standard makes
passive the default on `window`, `document`, `<html>`, and `<body>`[^dom].
Support as of December 2026, from MDN's compatibility data[^bcd]:

| Passive by default on those four | Chromium  | Firefox    | Safari        |
| -------------------------------- | --------- | ---------- | ------------- |
| `touchstart`, `touchmove`        | Chrome 55 | Firefox 61 | Safari 11.1   |
| `wheel`, `mousewheel`            | Chrome 73 | Firefox 84 | Not supported |

So write `passive` explicitly. Use `true` for a listener that only watches. Use
`false` when you must cancel, and put it on the smallest element that needs it.

### Listeners that go away

A listener keeps its function, and everything the function refers to, reachable
for as long as its node lives. A dialog adds a `resize` listener to `window` and
does not remove it when it closes. After Priya has opened the dialog ten times,
each `resize` event runs ten listeners, and nine or more of them position a
dialog that is gone. This is a
[memory leak](../../software-engineering/runtime-and-performance/garbage-collection.md#leaks-in-a-managed-language).

`removeEventListener` needs the same function and the same `capture` value, so
an inline arrow function cannot be removed that way. An `AbortSignal`, the
platform's cancel token, removes any number of listeners at once[^dom].

```ts
const controller = new AbortController();
const { signal } = controller;

window.addEventListener("resize", () => position(dialog), { signal });
document.addEventListener("keydown", onKey, { signal });

function destroy() {
  controller.abort(); // removes both
}
```

The `signal` option works from Chrome 90, Firefox 86, and Safari 15[^bcd].
`once: true` removes a listener after its first call. Adding the same type,
function, and `capture` value twice registers it once[^dom].

#### Keys while composing text

Writers of Japanese, Chinese, Korean, and other languages type through an _input
method editor_ (IME). Several key presses build one piece of text, which is
called _composition_. Enter often means "accept this candidate", so an
Enter-to-send handler must ignore it.

```ts
input.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") send();
});
```

`isComposing` is the standard answer[^uievents]. The second test looks odd,
because `keyCode` is deprecated. It is there because a browser may fire
`compositionend` before the last `keydown`, which then reports `isComposing` as
false while `keyCode` is still 229[^keydown]. Safari on macOS is the known case,
and its status is unsettled[^webkit]. Safari 27's notes list a fix for
composition event order[^safari]. WebKit's tracker shows that its new ordering
was switched off in June 2026 after regression reports[^webkit]. Keep both
tests, and try a real IME in Safari.

### How frameworks attach events

A handler written on an element in a framework is often not a listener on that
element. As of December 2026:

| Framework   | Where the listener really is                              | What follows                                                               |
| ----------- | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| React 19.3  | The root container, for most events[^reactsrc]            | Your listeners below the root run after `onClickCapture`, before `onClick` |
| Svelte 5.63 | The application root, for a listed set of events[^svelte] | A `stopPropagation` in your own listener between them silences the handler |

The React row follows from that position. The event passes the root on the way
down, reaches your listeners, and returns to the root on the way up. A
`stopPropagation` in your listener therefore silences `onClick`. React attached
to the `document` until version 16, and moved to the root container in 17. Since
then, `stopPropagation` in a React handler also keeps the event from your own
`document` listeners[^react17]. React 19.3 also registers `touchstart`,
`touchmove`, and `wheel` as passive[^reactsrc]. So `preventDefault` in `onWheel`
does not stop scrolling, and you need your own listener with `passive: false`.

Svelte delegates events such as `click`, `input`, and `keydown`, and attaches
the rest directly. It offers an `on` function in `svelte/events` for your own
listeners, which keeps the order right[^svelte].

## Trade-offs

| Choice                       | What you gain                           | What it costs                                                  |
| ---------------------------- | --------------------------------------- | -------------------------------------------------------------- |
| A listener on each element   | `currentTarget` is the element          | You add and remove one for every new child                     |
| Delegation on a parent       | One listener, new children included     | You must match targets, and a `stopPropagation` below wins     |
| Capture phase on an ancestor | Runs before the target can stop it      | Surprising order for the next reader of the code               |
| `stopPropagation`            | A local fix for one double action       | Hides the event from outside clicks, analytics, and frameworks |
| A custom event               | The child does not need to know parents | The contract is a string, so a typo fails silently             |

Delegation is worth it for long or changing lists. For three buttons, a listener
on each is easier to read. Use the capture phase when you cannot change the code
that stops the event. `stopPropagation` is the last choice, because its damage
appears in code that you were not looking at.

## Worked example

**The situation.** A table of orders has 500 rows. Each row has three buttons:
edit, copy, and delete. Clicking elsewhere on a row opens the order. A row menu
closes on an outside click, and an analytics script counts clicks on the
`document`. You can rename an order in a text field that saves on Enter. These
are the givens of the exercise.

1. **Delegate.** A listener per button needs 500 × 3 = 1,500 listeners, and code
   to add more as rows arrive. One `click` listener on the table body replaces
   them, and reads `data-action` from `target.closest("button")`.
2. **Open the row without stopping anything.** The same listener checks for a
   button first. If there is one, it runs that action and returns. Otherwise it
   opens the row. The click still reaches the analytics script. A keyboard user
   needs a way to open an order too, so the order number is a real link.
3. **Close the menu.** Use `popover="auto"`. If a custom overlay is required,
   listen for `pointerdown` in the capture phase and test `composedPath()`.
4. **Save on Enter safely.** Return early when `isComposing` is true or
   `keyCode` is 229. Then `Enter` saves and `Escape` restores the old name.
5. **Clean up.** Pass one `signal` to every listener that the table adds. When
   the user leaves the view, call `abort()` once.

**What this did not solve.** Delegation does not reduce the 500 rows in the DOM,
and it does not move focus somewhere sensible after a row is deleted. The result
is one click listener instead of 1,500, with no `stopPropagation` anywhere.

## In an interview

**Bring it up when** a design has long lists, menus, dialogs, drag and drop,
keyboard shortcuts, or widgets built by different teams.

**Say it in one breath:** "An event goes down the path in the capture phase and
back up in the bubble phase. I delegate on a parent, avoid stopping propagation
because other code listens higher up, and remove listeners with an abort
signal."

**Expect these follow-ups:**

- What is the difference between `target` and `currentTarget`?
- Which events cannot be delegated in the bubble phase, and what do you do?
- Why does a passive listener make scrolling smoother?
- How does a dropdown know that a click was outside it, with a portal or a
  shadow root involved? A _portal_ renders a child elsewhere in the DOM, so test
  the path against both elements.

## Self-check

<details>
<summary>A button's handler calls <code>stopPropagation</code>, and an open menu no longer closes when you click that button. Why, and how do you fix it?</summary>

The menu listens on an ancestor in the bubble phase, and the event never gets
there. Remove the call and let the outer handler decide. If you cannot change
the button, listen for the outside click in the capture phase.

</details>

<details>
<summary>You call <code>preventDefault</code> in a <code>wheel</code> listener on <code>window</code>, and the page still scrolls in Chrome. Why?</summary>

Chrome makes `wheel` listeners on `window` passive by default, and a passive
listener cannot cancel. Add `{ passive: false }`. Safari does not apply this
default to `wheel`, so the bug may not appear there.

</details>

<details>
<summary>An Enter-to-send chat box sends half a word for Japanese users. What is missing?</summary>

A composition check. Ignore `keydown` when `isComposing` is true or `keyCode`
is 229. The second test covers browsers that end composition before the key
event.

</details>

## Related

- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md) — when a
  listener runs, and why a slow one delays the next frame.
- [Garbage Collection](../../software-engineering/runtime-and-performance/garbage-collection.md)
  — why a forgotten listener keeps objects alive.
- [Memory Leaks in the Browser](../web-performance/browser-memory-leaks.md) —
  how to find the listeners that a long-lived page never removed.

## Sources

[^dom]:
    WHATWG. "DOM Standard: Events." Living standard. Accessed December 2026.
    <https://dom.spec.whatwg.org/#events>

[^uievents]:
    W3C. "UI Events." Editor's draft. Accessed December 2026.
    <https://w3c.github.io/uievents/>

[^pointer]:
    W3C. "Pointer Events." Editor's draft and Level 3 Recommendation of 30
    June 2026. Accessed December 2026. <https://w3c.github.io/pointerevents/>
    and <https://www.w3.org/TR/pointerevents3/>

[^cssom]:
    W3C CSS Working Group. "CSSOM View Module." Editor's draft. Accessed
    December 2026. <https://drafts.csswg.org/cssom-view/>

[^bcd]:
    MDN. "Browser compatibility data: EventTarget." Accessed December 2026.
    <https://github.com/mdn/browser-compat-data/blob/main/api/EventTarget.json>

[^click]:
    MDN. "Element: click event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/click_event>

[^keydown]:
    MDN. "Element: keydown event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Element/keydown_event>

[^popover]:
    MDN. "Using the Popover API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using>

[^baseline]:
    Web Platform Status. "Popover." Accessed December 2026.
    <https://webstatus.dev/features/popover>

[^react17]:
    Dan Abramov, Rachel Nabors. "React v17.0 Release Candidate: No New
    Features." React blog, 2020.
    <https://legacy.reactjs.org/blog/2020/08/10/react-v17-rc.html>

[^reactsrc]:
    React. "DOMPluginEventSystem.js", tag v19.3.0.
    <https://github.com/react/react/blob/v19.3.0/packages/react-dom-bindings/src/events/DOMPluginEventSystem.js>

[^svelte]:
    Svelte. "Basic markup: Events." Accessed December 2026.
    <https://svelte.dev/docs/svelte/basic-markup>

[^safari]:
    Apple. "Safari 27 Release Notes." 2026.
    <https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes>

[^webkit]:
    WebKit Bugzilla. "Bug 165004: The event order of keydown/keyup events and
    composition events are wrong on macOS," 2016, and "Bug 317127: Disable
    InputMethodUsesCorrectKeyEventOrder," 2026.
    <https://bugs.webkit.org/show_bug.cgi?id=165004> and
    <https://bugs.webkit.org/show_bug.cgi?id=317127>

[^wcag]:
    W3C. "Web Content Accessibility Guidelines (WCAG) 2.2," success criteria
    2.1.1 Keyboard and 2.5.7 Dragging Movements. Accessed December 2026.
    <https://www.w3.org/TR/WCAG22/#dragging-movements>
