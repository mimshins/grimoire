---
title: Keyboard and Focus
summary:
  How a page is used without a mouse, where keyboard focus is, where it goes
  next, and how dialogs, widgets, and removed elements can lose it.
type: concept
status: reviewed
tags: [frontend, accessibility, browser]
last-verified: 2026-12-30
aliases: [focus management, keyboard accessibility]
terms:
  Focus order: "#everything-by-keyboard"
  tabindex: "#everything-by-keyboard"
  focus-visible: "#showing-where-you-are"
  Focus trap: "#dialogs"
  inert: "#dialogs"
  Roving tabindex: "#widgets-with-arrows"
  aria-activedescendant: "#widgets-with-arrows"
  Skip link: "#when-the-page-changes"
requires:
  - ./semantic-html-and-aria.md
---

# Keyboard and Focus

## TL;DR

- _Focus_ marks the one element that receives key presses. `Tab` moves it
  between controls, mostly in the order of the HTML source.
- Native elements come with keyboard support. Use `tabindex="0"` to add an
  element to the order, `-1` to focus it only from script, and no positive
  value.
- Focus must be visible and not hidden under your own sticky bars. Style it with
  `:focus-visible`.
- A modal dialog takes focus, blocks the page behind it, offers a way out, and
  gives focus back. `<dialog>` with `showModal()` does most of that.
- A widget with many items takes one `Tab` stop and uses arrow keys inside. When
  you remove the focused element, you choose where focus goes, or it is lost.

## Why it matters

Some people never use a mouse. The W3C's Web Accessibility Initiative lists
keyboard-only use by people with cognitive, physical, and visual disabilities.
It also lists devices that stand in for a keyboard, such as on-screen keyboards
and sip-and-puff switches. Some keyboard-only users cannot see the screen, such
as blind people[^input]. They rely on a
[screen reader](./semantic-html-and-aria.md#what-assistive-technology-receives),
software that reads the page aloud.

Ines answers support requests in an issue tracker, and she works by keyboard. A
control that only reacts to a click does not exist for her. A dialog that leaves
focus behind it looks open, but she cannot use it. When she deletes an issue,
the row can take her place on the page with it. A mouse user never notices any
of this, which is why these bugs survive review.

The Web Content Accessibility Guidelines (WCAG) 2.2 are the usual yardstick.
Each rule in them has a level: A, AA, or AAA, from basic to strictest. At level
A, all functionality must work from a keyboard. The exception is a function that
depends on the path of a movement, such as freehand drawing[^wcag].

## How it works

### Everything by keyboard

The browser sends key presses to the _focused_ element. By convention, `Tab`
moves focus forward, `Shift+Tab` moves it back, and other keys act inside the
component that has it[^apg]. The sequence that `Tab` follows is the _focus
order_.

Some elements are in that sequence without any help. The HTML standard suggests
links with an `href`, buttons, visible form fields, and a few others[^html]. It
leaves the final say to platform conventions. So a `<button>` can be reached and
pressed with no code of yours, while a `<div>` with a click handler cannot. That
is the first reason to use
[the element that already works](./semantic-html-and-aria.md#the-element-that-already-works).

The `tabindex` attribute changes the default[^html][^apg]:

| Value      | Focus from script | In the `Tab` order | Use it for                                    |
| ---------- | ----------------- | ------------------ | --------------------------------------------- |
| not set    | native controls   | native controls    | Almost everything                             |
| `0`        | yes               | at its source spot | A custom control, or a box that must scroll   |
| `-1`       | yes               | no                 | Headings and containers that a script focuses |
| `1` and up | yes               | before all the `0` | Nothing                                       |

A positive value jumps the queue. Every element with one comes first, in number
order, and only then the rest of the page[^html]. So one `tabindex="1"` deep in
a footer becomes an early stop on the whole page. Keeping the numbers right
across components that do not know each other is hopeless, and the ARIA
Authoring Practices strongly advise against them[^apg].

> [!NOTE]
> Safari on a Mac differs by default. `Tab` highlights fields and pop-up menus,
> and `Option+Tab` also reaches links. Buttons join only when Keyboard
> Navigation is on in the system settings. A Safari setting, "Press Tab to
> highlight each item on a webpage", swaps the two key combinations[^safari].
> Check these before you report that `Tab` skips your buttons.

Order matters as much as reach. WCAG requires that focus moves in an order that
keeps the meaning and lets people operate the page (level A)[^wcag]. The default
order follows the source, so write the source in the order people should read
it. CSS can draw boxes in another order without changing it, as
[Flexbox and Grid](../css-and-layout/flexbox-and-grid.md#trade-offs) explains.
The `reading-flow` property lets focus follow the layout, but as of December
2026 only Chromium browsers have it, from version 137[^status].

### Showing where you are

A keyboard user finds focus by its indicator, usually a ring around the element.
Browsers draw one by default, and removing it makes keyboard navigation
inaccessible to sighted users[^fv].

Designers often remove it because the ring also appeared after a mouse click.
The CSS pseudo-class `:focus-visible` solves that. It matches the focused
element only when the browser judges that the user needs to see focus. A button
pressed with a mouse usually does not match, while a text field does, and so
does anything reached by keyboard[^fv]. It has worked in all major engines since
March 2022[^status].

```css
:focus-visible {
  outline: 2px solid;
  outline-offset: 2px;
}
```

Use `outline` rather than `box-shadow`. In _forced colors mode_, where the
system replaces the page's colors with a few high-contrast ones, `box-shadow` is
removed[^forced]. A ring made only of shadow disappears for the people who asked
for more contrast.

WCAG 2.2 has three related criteria[^wcag]:

| Criterion                        | Level | It asks that                                            |
| -------------------------------- | ----- | ------------------------------------------------------- |
| 2.4.7 Focus Visible              | AA    | A way exists to see where keyboard focus is             |
| 2.4.11 Focus Not Obscured (Min.) | AA    | Your content does not hide the focused element entirely |
| 2.4.13 Focus Appearance          | AAA   | The indicator is large enough and contrasts enough      |

For 2.4.13, part of the indicator must be at least as large as a 2 CSS pixel
perimeter around the element. Its pixels must also differ by at least 3:1 in
contrast between the focused and unfocused states. An untouched browser default
is exempt[^wcag].

2.4.11 often fails under a sticky header, a sticky footer, or a cookie banner.
The page scrolls the focused element to an edge, and the bar covers that edge.
The CSS property `scroll-padding` reserves that strip, so the element stops
short of the bar[^obscured].

### Dialogs

A _modal_ dialog is a box that must be dealt with before anything else on the
page. It has four duties[^apgdialog]:

1. Move focus into it when it opens.
2. Keep the user from reaching the page behind it.
3. Offer a way out: `Escape` and a visible close or cancel button.
4. Return focus when it closes, normally to the control that opened it.

Keeping focus inside is called a _focus trap_. A trap is acceptable only because
it has an exit. WCAG's "No Keyboard Trap" (level A) requires that focus can
always leave a component by keyboard. If leaving takes more than arrows, `Tab`,
or another standard key, the page must say how[^wcag].

The native `<dialog>` element does most of this when you open it with
`showModal()`. The rest of the document becomes inert, focus moves inside, and
closing returns it to where it was. `Escape` closes it on desktop browsers, and
some phones use the back gesture[^dialog]. You choose the first focused element
with `autofocus`. For a step that cannot be undone, the Authoring Practices
suggest the least destructive action[^apgdialog].

One duty differs. The Authoring Practices pattern wraps `Tab` from the last
control to the first[^apgdialog], but `showModal()` does not. `Tab` can move on
to the browser's own controls, such as the address bar, though never to the
inert page behind[^html].

```html
<button type="button" id="open">Delete project…</button>
<dialog id="confirm" aria-labelledby="t">
  <h2 id="t">Delete this project?</h2>
  <form method="dialog">
    <button value="cancel" autofocus>Cancel</button>
    <button value="delete">Delete</button>
  </form>
</dialog>
```

A click handler on the first button calls `dialog.showModal()`.

An element is _inert_ when it cannot be clicked or focused, and assistive
technology does not get it[^dialog]. The `inert` attribute applies this to any
subtree[^dialog], such as a slide-in menu that is off screen but still in the
DOM. It has been in all major engines since April 2023[^status]. Without it, a
hand-built modal has to intercept `Tab` and also hide the page from screen
readers.

The `popover` attribute is a different tool, for menus, hints, and other
overlays that do not block the page. To choose, ask whether the user may carry
on with the page while the box is open. If not, use a modal dialog. If so, a
popover fits, because it does not make the page inert. With `popover="auto"`,
`Escape` or a click outside closes it, and with `popover="manual"` neither does.
Opening one moves focus only if it, or something in it, has
`autofocus`[^dialog]. A `<dialog>` with the `popover` attribute is the
exception: it moves focus inside like any dialog[^dialog]. Popover became
available in all major engines in January 2025. Two newer options,
`popover="hint"` and the dialog's `closedby` attribute, followed only in
December 2026 with Safari 27.3[^status], so older browsers in your traffic lack
them. `closedby="any"` lets a click outside close a dialog, and
`closedby="none"` turns `Escape` off[^dialog]. With `none`, your close button is
the only exit.

### Widgets with arrows

A toolbar with 12 buttons is 12 presses of `Tab` to cross. A _composite widget_
is one component with several focusable items, such as a toolbar, a set of tabs,
a menu, or a grid. The ARIA Authoring Practices give it one stop in the `Tab`
order, and arrow keys move inside it[^apg]. A toolbar uses left and right
arrows, and can offer `Home` and `End`[^apgtoolbar].

There are two ways to build this[^apg]:

- **Roving tabindex.** One item has `tabindex="0"` and the others have `-1`. On
  an arrow key, the script swaps the two values and calls `focus()` on the new
  item. The browser scrolls it into view for you.
- **`aria-activedescendant`.** DOM focus stays on the container. The attribute
  holds the `id` of the _active_ item, and assistive technology treats that item
  as focused. Your script draws the indicator and scrolls the item into view.

The second suits a
[_combobox_](../interview-problems/autocomplete-box.md#solution-2--a-cached-asynchronous-combobox),
a text field with a list of suggestions. The cursor must stay in the field while
the arrows move through the list. Someone who types `par` and presses the down
arrow can then still type a fourth letter. The attribute only works on
[roles](./semantic-html-and-aria.md#name-role-and-state) that support it. The
active item must also be inside the focused element, or linked to it by
ARIA[^apg]. Roving tabindex is the simpler choice elsewhere.

Here is roving tabindex on a text toolbar with Bold, Italic, and three more
buttons. Focus is on Bold, which holds the `0`. The right arrow gives Bold `-1`
and Italic `0`, and moves focus to Italic. `Tab` then leaves the toolbar,
because every other button has `-1`. `Shift+Tab` comes back to Italic, so the
`0` also remembers where the user was.

```ts
toolbar.addEventListener("keydown", event => {
  // Leave shortcuts such as Alt+Left (back) to the browser.
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const step =
    event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const items = [...toolbar.querySelectorAll("button")];
  const at = items.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  const next = items[(at + step + items.length) % items.length];
  items[at].tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
  event.preventDefault();
});
```

The markup starts with one button at `tabindex="0"`, and the container has
`role="toolbar"` and a label[^apgtoolbar]. Pointer clicks should move the `0`
too, or the next `Tab` returns to a stale item[^apg]. The listener sits on the
container, which is
[event delegation](../browser/dom-events.md#one-listener-for-many-elements).

Adding a role adds nothing by itself. A `<div role="toolbar">` does not get
arrow keys from the browser, so you write them[^apg]. Half of the pattern is
worse than none, as the figure shows.

```figure
name: toolbar-focus
alt:
  A search field, a toolbar of five buttons, and an editor, operated with drawn
  Tab and arrow keys. A counter shows the key presses, and deleting the focused
  button shows where focus goes.
mode: all
guide:
  - "**The outlined box marked focus** is where the next key press goes. The
    keys are the drawn buttons at the top, so this works on a phone."
  - "**The number under each toolbar button** is its `tabindex`. `0` means `Tab`
    stops there, and `−1` means `Tab` skips it."
  - "**Toolbar** picks the wiring: every button in the `Tab` order, one stop with
    arrows, or one stop with no arrow code."
  - "**Delete item** removes the focused button. The checkbox decides whether a
    script then moves focus."
  - "**This is a simulation.** After focus falls to the body, it restarts the
    next `Tab` at the top, the worst case. Some browsers continue near the gap
    instead."
  - "Try to reach the editor in each mode and compare the counts. Then uncheck
    the box, choose one stop with arrows, `Tab` into the toolbar, delete, and
    keep pressing `Tab`. The toolbar can no longer be reached."
```

_Figure: One stop with arrows saves presses, but without the arrow code four
buttons cannot be reached at all._

From the search field, the editor is 6 presses of `Tab` away in the first mode
and 2 in both others. So the count alone makes the broken toolbar look as good
as the correct one. Deleting is worse. With one stop, Bold holds the only `0`.
When Bold goes and no script moves the `0`, the other four buttons keep `−1`.

### When the page changes

Focus is lost when the focused element is removed, hidden, or disabled. The
browser then moves focus to the document itself[^fixup], and
`document.activeElement` is the `<body>`[^apg]. Nothing announces this. Some
browsers let the next `Tab` continue from near the gap, as Chrome described in
2016[^startpoint]. The HTML standard does not require it[^html], so do not count
on it. Whenever your code removes something, decide where focus goes:

| What happened           | A sensible place for focus                                 |
| ----------------------- | ---------------------------------------------------------- |
| A list row was deleted  | The next row, else the previous one, else the list heading |
| A dialog closed         | The opener, or the next step if the opener is gone         |
| A panel replaced a view | The new heading, with `tabindex="-1"`                      |

The same applies to a
[virtualized list](../web-performance/list-virtualization.md#rendering-a-window),
which removes rows as they scroll away, and to a page change in a
[client-side router](../components-and-state/client-side-routing.md#what-the-browser-did-for-you).
Two quieter causes are worth a check. A UI library that replaces the focused
node on re-render drops focus, so give list items stable keys. A button that
disables itself when pressed may drop it too[^fixup]. `aria-disabled="true"`
keeps it focusable, but your handler must then ignore the press[^apg].

A change that does not move focus may need a
[live region](./semantic-html-and-aria.md#changes-that-must-be-announced) to be
heard.

A _skip link_ lets a keyboard user jump over blocks that repeat on every page,
which WCAG requires some way to do (level A)[^wcag]. It is usually the first
link on the page:

```html
<a class="skip" href="#main">Skip to content</a>
<!-- header and navigation -->
<main id="main" tabindex="-1">…</main>
```

Following a link to a fragment makes the browser start sequential navigation at
the target, so the next `Tab` continues from there[^html]. You may hide the link
until it has focus, but it must appear then.

### Shortcuts

A shortcut made of one character, such as `j` or `/`, is easy to fire by
accident. Some speech recognition programs can turn a spoken word into a row of
key presses, and each one may trigger a command[^singlekey]. WCAG 2.1.4 (level
A) therefore requires at least one of these[^wcag]:

- The user can turn the shortcut off.
- The user can remap it to include a key such as `Ctrl` or `Alt`.
- It works only while its component has focus.

A shortcut is also an extra path, so the feature must still be reachable by
`Tab` and arrows. Avoid keys that the browser or a screen reader needs[^apg].

Two related criteria, both level AA, protect pointer users who have limited
movement[^wcag]:

- **2.5.7 Dragging Movements.** Whatever you can
  [drag](../interview-problems/kanban-board.md#dragging-with-a-keyboard) must
  also work with single clicks or taps, unless dragging is essential. Give a
  sortable list "Move up" and "Move down" buttons, which serve the keyboard as
  well.
- **2.5.8 Target Size (Minimum).** A target is at least 24 by 24 CSS pixels.
  Exceptions include a smaller one with enough space around it, and a link
  inside a sentence.

## Trade-offs

| Choice                            | You gain                             | You pay                                          |
| --------------------------------- | ------------------------------------ | ------------------------------------------------ |
| Every item in the `Tab` order     | No script, and nothing to learn      | Many presses to get past long groups             |
| Roving tabindex                   | One stop, and native scrolling       | Script, state, and keys that users must discover |
| `aria-activedescendant`           | Focus stays in a text field          | You draw focus and scroll yourself               |
| `<dialog>` and `popover`          | Focus handling and closing built in  | Less control, and newer options vary by browser  |
| A hand-built overlay with `inert` | Full control of behavior and styling | You own every duty of a modal                    |
| Move focus after a change         | The user keeps their place           | A wrong guess pulls them somewhere else          |

As a judgment, composite widgets suit groups used like desktop controls. Three
links in a row are better left in the `Tab` order. For a modal, build your own
only when `<dialog>` cannot do what the design needs, because all four duties
are then yours.

## Worked example

**The situation.** An issue tracker has a header with 10 links, a toolbar of 8
filter buttons, and 25 issue rows. Each row has a title link and 3 buttons. A
"Load more" button follows. A support agent works by keyboard. These are givens
of the exercise. The goal is to reach "Load more" quickly and never lose focus
on delete.

**Step 1 — Count.** With every control in the `Tab` order, reaching "Load more"
takes 10 + 8 + 25 × 4 + 1 = 119 presses of `Tab`.

**Step 2 — Fix the base.** Use real `<a>` and `<button>` elements in reading
order, with no positive `tabindex`. The count stays 119, and every control
works.

**Step 3 — Add a skip link.** One `Tab` reaches it and `Enter` follows it, which
replaces the 10 header stops with 2 presses. The total is now 111.

**Step 4 — Make the toolbar one stop.** Roving tabindex turns 8 stops into 1, so
the total is 104.

**Step 5 — Deal with the rows.** They still cost 100 presses. A second skip
link, "Skip issue list", is cheap and keeps plain links. The agent works inside
the list all day, though, so this team builds the rows as a
[_grid_](../interview-problems/data-grid.md#keyboard-and-screen-readers). It is
one stop, with up and down between rows and left and right between a row's
controls. The count is now 2 for the first skip link and 1 each for the toolbar,
the grid, and "Load more". The total is 5. The price is that grid roles change
how a screen reader presents the list, so it needs a
[test by hand](./testing-accessibility.md#checks-by-hand).

**Step 6 — Delete safely.** The delete button opens a `<dialog>` with focus on
"Cancel". Closing would return focus to the delete button, but after a delete
that button no longer exists. So the code moves focus itself.

```mermaid
flowchart TD
    accTitle: Where focus goes after deleting an issue
    accDescr: A cancelled delete returns focus to the delete button. A confirmed one moves focus to the next row, the previous row, or the list heading.
    A{Confirmed?} -->|no| B[Delete button<br/>of the same row]
    A -->|yes| C{Row after it?}
    C -->|yes| D[That row]
    C -->|no| E{Row before it?}
    E -->|yes| F[That row]
    E -->|no| G[List heading]
```

_Figure: Every branch ends on a named element, so focus never falls to the
body._

The heading has `tabindex="-1"` so the script can focus it, and a live region
says "Issue deleted".

**Step 7 — Check the rest.** The `d` shortcut for delete works only while a row
has focus, which satisfies 2.1.4. The sticky header gets a matching
`scroll-padding-top`. Drag to reorder gets "Move up" and "Move down" buttons,
and the icon buttons are at least 24 by 24 pixels.

**What this did not solve.** The agent must learn that arrows work, so the page
needs a visible hint. Nothing here proves that a screen reader announces the
grid well.

**The result.** Reaching "Load more" drops from 119 presses to 5, and deleting
an issue leaves focus on its neighbor.

## In an interview

**Bring it up when** a design has a dialog, a menu, an autocomplete, or a data
grid. Drag interactions and lists that change under the user count too.

**Say it in one breath:** "I'll use native elements, so the keyboard works by
default. Source order is focus order. Composite widgets get one `Tab` stop and
arrows, modals use `<dialog>`, and anything that removes the focused element
says where focus goes."

**Then name the cost.** Arrow navigation is hidden until you know it, and it is
code you have to test in several browsers and screen readers.

**Expect these follow-ups:**

- Roving tabindex or `aria-activedescendant` for an autocomplete, and why?
- How would you test this? Unplug the mouse and complete each task. Then assert
  on the focused element in
  [automated interface tests](../frontend-in-practice/testing-user-interfaces.md).

## Self-check

<details>
<summary>A modal built from a <code>div</code> traps <code>Tab</code> correctly. What may still be wrong?</summary>

The page behind it may still be reachable by a screen reader or a pointer, which
`Tab` handling does not stop. Focus may also not move in on open or back on
close, and there may be no `Escape`. `showModal()` covers these.

</details>

<details>
<summary>Why does a combobox use <code>aria-activedescendant</code> and not roving tabindex?</summary>

The user keeps typing while moving through the suggestions. DOM focus has to
stay in the text field, so the attribute marks the active option instead.

</details>

<details>
<summary>A user deletes a row and the next <code>Tab</code> seems to start in a strange place. Why?</summary>

The focused element was removed, so focus fell to the document, and the browser
chose where to continue. The code should have focused a neighbor or a heading
before the user pressed another key.

</details>

## Related

- [Semantic HTML and ARIA](./semantic-html-and-aria.md) — roles, names, and live
  regions, which tell users what they have focused.
- [Testing Accessibility](./testing-accessibility.md) — the manual keyboard pass
  and what tools miss.
- [Events in the DOM](../browser/dom-events.md) — key events, default actions,
  and delegation behind every widget here.
- [Client-Side Routing](../components-and-state/client-side-routing.md) — focus
  after a navigation that does not load a page.
- [Forms](../components-and-state/forms.md) — sending focus to the field that
  has an error.

## Sources

[^input]:
    W3C Web Accessibility Initiative. "Input – typing, writing, and clicking."
    Updated 2024.
    <https://www.w3.org/WAI/people-use-web/tools-techniques/input/>

[^wcag]:
    W3C. "Web Content Accessibility Guidelines (WCAG) 2.2."
    Recommendation, 2024. <https://www.w3.org/TR/WCAG22/>

[^obscured]:
    W3C Web Accessibility Initiative. "Understanding Success Criterion 2.4.11:
    Focus Not Obscured (Minimum)." Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html>

[^apg]:
    W3C ARIA Authoring Practices Guide. "Developing a Keyboard Interface."
    Accessed December 2026.
    <https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/>

[^apgdialog]:
    W3C ARIA Authoring Practices Guide. "Dialog (Modal) Pattern." Accessed
    December 2026. <https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/>

[^apgtoolbar]:
    W3C ARIA Authoring Practices Guide. "Toolbar Pattern." Accessed
    December 2026. <https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/>

[^html]:
    WHATWG. "HTML Standard: The tabindex attribute, and Sequential focus
    navigation." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/interaction.html#attr-tabindex> and
    <https://html.spec.whatwg.org/multipage/interaction.html#sequential-focus-navigation>

[^dialog]:
    WHATWG. "HTML Standard: The dialog element, Inert subtrees, Close requests,
    and The popover attribute." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/interaction.html#close-requests>,
    <https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element>,
    <https://html.spec.whatwg.org/multipage/interaction.html#inert-subtrees>,
    and
    <https://html.spec.whatwg.org/multipage/popover.html#the-popover-attribute>

[^fixup]:
    WHATWG. "HTML Standard: focus fixup rule." Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/webappapis.html#focus-fixup-rule>

[^startpoint]:
    Chrome for Developers. "Remove headaches from focus management." 2016.
    <https://developer.chrome.com/blog/focus-start-point>

[^singlekey]:
    W3C Web Accessibility Initiative. "Understanding Success Criterion 2.1.4:
    Character Key Shortcuts." Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html>

[^fv]:
    MDN Web Docs. ":focus-visible CSS pseudo-class." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:focus-visible>

[^forced]:
    MDN Web Docs. "forced-colors CSS media feature." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors>

[^safari]:
    Apple. "Keyboard shortcuts and gestures in Safari on Mac." Safari User
    Guide. Accessed December 2026.
    <https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac>

[^status]:
    Web Platform DX. "webstatus.dev": reading-flow, :focus-visible, inert,
    popover, popover="hint", and dialog closedby. Accessed December 2026.
    <https://webstatus.dev/features/reading-flow>,
    <https://webstatus.dev/features/focus-visible>,
    <https://webstatus.dev/features/inert>,
    <https://webstatus.dev/features/popover>,
    <https://webstatus.dev/features/popover-hint>, and
    <https://webstatus.dev/features/dialog-closedby>
