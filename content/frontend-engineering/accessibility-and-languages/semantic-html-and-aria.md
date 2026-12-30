---
title: Semantic HTML and ARIA
summary:
  How a page tells screen readers and other tools what each part is, and why a
  native element does more of that work than any attribute you add.
type: concept
status: reviewed
tags: [accessibility, frontend, html]
last-verified: 2026-12-30
aliases: [accessibility, a11y, WAI-ARIA]
terms:
  Accessibility tree: "#what-assistive-technology-receives"
  Screen reader: "#what-assistive-technology-receives"
  Accessible name: "#name-role-and-state"
  ARIA role: "#name-role-and-state"
  Semantic HTML: "#the-element-that-already-works"
  ARIA: "#when-to-add-aria"
  Landmark (accessibility): "#headings-and-landmarks"
  Live region: "#changes-that-must-be-announced"
requires:
  - ../browser/html-to-pixels.md
---

# Semantic HTML and ARIA

## TL;DR

- The browser turns your page into a second tree that describes each part by its
  _role_, _name_, and _state_. Screen readers and other tools work from that
  tree, not from your pixels.
- A native element such as `<button>` brings the role, keyboard behavior, and
  focus with it. A styled `<div>` brings none of them.
- ARIA is a set of attributes that changes what the tree says. It never adds
  behavior, so every ARIA role is a promise that your script must keep.
- Name controls and images by purpose, add headings and landmarks, and announce
  changes that happen away from the focus.
- Screen reader and browser pairs differ, so correct markup is the start and a
  test with real tools is the check.

## Why it matters

A sighted mouse user sees a bordered box that says "Buy" and knows it is a
button, even if the code says `<div>`. Other users do not get that picture. They
use _assistive technology_, software or hardware that gives another way to
operate a computer. A _screen reader_ speaks the page or sends it to a braille
display. Voice control, switch devices, and magnifiers are further
kinds[^chromium].

The World Health Organization estimates that more than 2.5 billion people need
one or more _assistive products_[^who]. That includes glasses, wheelchairs, and
hearing aids, so it does not count screen reader users.

WebAIM, a nonprofit accessibility group, surveyed screen reader users in July
and August 2026. Of 1,780 responses, 94.8% used a screen reader because of a
disability. Blindness (83.2% of all respondents) and low vision (18.0%) were the
most common disabilities[^survey]. The sample was not controlled and may not
represent all screen reader users[^survey].

Test tools and
[browser agents](../../ai-engineering/agents/computer-use.md#what-the-model-sees)
read the same structure, so a poorly described page is harder to automate too.

## How it works

### What assistive technology receives

The browser already builds the [DOM](../browser/html-to-pixels.md), the tree of
objects that represents your HTML. From the DOM and the CSS it builds a second
tree, the _accessibility tree_. It is close to the DOM but slightly simpler, and
each node has a role and often a name[^chromium].

A screen reader is a separate program. Each operating system offers an
_accessibility API_, a standard way for an application to describe its interface
to other programs. Chromium, for example, implements IAccessible2 and UI
Automation on Windows, NSAccessibility on macOS, ATK on Linux, and a node
provider on Android[^chromium].

Traffic goes both ways. The browser sends _events_ when something changes, such
as focus moving. The assistive technology sends _actions_ back, such as "do the
default thing on this node", which is how a spoken command can press a
button[^chromium].

```mermaid
sequenceDiagram
    accTitle: From a page to a screen reader
    accDescr: The browser builds an accessibility tree and exposes it through the operating system API. The screen reader reads it there, and actions travel back the same way.
    participant P as Page
    participant B as Browser
    participant O as OS API
    participant S as Screen reader
    P->>B: HTML, CSS, ARIA
    B->>B: build DOM, then<br/>accessibility tree
    B->>O: expose nodes and events
    S->>O: what has focus?
    O-->>S: role, name, state
    S-->>S: speak it
    S->>O: user asks to activate
    O->>B: action on that node
    B->>P: click event
```

_Figure: The screen reader never sees your pixels or your source. It sees what
the browser put in the tree._

Follow a focused "Save" button through it. The screen reader asks what has
focus, and the answer is `button`, `Save`, and its state. When the user
activates it, the page receives an ordinary click event. If the role were
missing, your code would see no error. Only the answer in the middle of the
figure would be poorer.

### Name, role, and state

A node answers three questions.

- The _role_ says what kind of thing it is: button, link, checkbox, heading. An
  _ARIA role_ is one of the role names defined by the standard described
  below[^aria].
- The _accessible name_ says which one: "Save", "Email address", "Close dialog".
- The _state_ and properties say how it is right now: checked, expanded,
  disabled, the current value.

A screen reader combines them into something like "Mute, toggle button,
pressed". The exact words differ between products.

The name is where most mistakes happen, because it can come from several places.
The standard defines an order, and the first source that yields text
wins[^accname]. This is a simplified version that leaves out some cases, such as
a control embedded inside a label:

1. If the element is hidden, it has no name, unless another element refers to it
   for a name.
2. `aria-labelledby`, which points to one or more elements by id and joins their
   text.
3. `aria-label`, a string written in the attribute.
4. The host language's own mechanism, which in HTML means `alt` on an image and
   `<label>` for a form field.
5. The text inside the element, for roles that allow it, such as button and
   link.
6. The `title` attribute, as a last resort. A text field that still has no name
   can take its `placeholder`[^htmlaam].

Two consequences surprise people. An `aria-label` on a button replaces the text
inside it. Give a "Save" button `aria-label="Store document"`, and item 3 wins
over item 5, so a screen reader never hears "Save". That can also break voice
control, because the user says what they see. So keep the visible text in the
name, and prefer `aria-labelledby` or plain content when text is already on
screen. The second surprise is that some roles may not be named at all. A plain
`<div>` has the role _generic_, and the standard prohibits naming it[^aria]. A
browser may still put your `aria-label` in its tree, so seeing it in developer
tools does not mean screen readers will speak it.

### The element that already works

_Semantic HTML_ means choosing the element whose meaning matches the job:
`<button>` for an action, `<a href>` for going somewhere, `<h2>` for a section
title. The element then fills in the tree for you.

Compare two controls that look the same after styling:

```html
<div class="btn" onclick="save()">Save</div>

<button type="button" onclick="save()">Save</button>
```

The `<div>` is missing everything a button is:

- It has no role, so a screen reader cannot announce it as a button.
- You cannot reach it with the Tab key, which leaves keyboard users without it.
- Enter and Space do nothing.
- It has no `disabled` state, so you have to build and announce one.

You can add each piece by hand: `role="button"`, `tabindex="0"`, and key
handlers for Enter and Space, which the third rule of ARIA use asks for[^using].
Then you also have to keep them working. The figure lets you do this one step at
a time.

```figure
name: button-contract
alt:
  A test control that starts as a div with a click handler. Checkboxes add a
  role, a place in the Tab order, key handlers, and a label. A table shows which
  properties of a button the control has at each step.
guide:
  - "**The element above the markup** is real. Click it, Tab to it, and press
    Enter or Space. The counter shows when its handler ran."
  - "**Each table row** is one thing a button has. A check mark means present and
    a cross means missing."
  - "**Role and Name** are worked out from the HTML and ARIA rules in this entry.
    They are not read from your browser's own tree. Chrome, for one, still
    reports an aria-label on a plain div, against the ARIA rule."
  - "**Choose button** and the role, Tab order, and key rows are filled with no
    extra code, so those checkboxes are switched off."
  - "**Try** ticking only `key handler` on the div, then press Tab. The keys are
    handled, but focus never arrives, so they cannot run."
```

_Figure: A div needs three additions to fill the rows that `<button>` fills with
one word. With only an icon inside, both still need a name._

Tick only `role="button"` and `aria-label`, and the table shows a role and the
name "Delete file". The Tab, Enter, and Space rows still have a cross. So a
screen reader can announce a button that the keyboard cannot press.

#### Labels for form fields

Give every form control a `<label>`, connected by `for` and `id`. Screen readers
then announce it with the field, and clicking the label focuses the
field[^labels].

Placeholder text is not a substitute, because it disappears as soon as the user
types. Sometimes the design has no room, such as a search box next to a "Search"
button. Then you can hide the label visually with CSS that keeps it in the
tree[^labels]. A visible label is still the better default, since most users
prefer it[^labels]. [Forms](../components-and-state/forms.md) covers errors and
validation.

#### Alternative text by purpose

The `alt` attribute of an image gives its text alternative. What to write
depends on why the image is there, not on what it shows[^images].

| The image…                                  | `alt` should…                              |
| ------------------------------------------- | ------------------------------------------ |
| Is the only content of a link or button     | Name the destination or action: "Home"     |
| Adds information, such as a photo of a part | Briefly convey that information            |
| Is a chart or complex diagram               | Name it, with the data elsewhere in text   |
| Is decoration, or repeats nearby text       | Be empty: `alt=""`                         |
| Is a picture of text                        | Contain that text, if it is nowhere nearby |

One photo of a cracked seal can need three different answers. In a repair guide
it adds information, so its `alt` is "Seal with a crack along the edge". As the
only content of a link to the order page, it is "Order a new seal". Beside a
paragraph that already describes the crack, it is empty.

An empty `alt=""` and a missing `alt` differ. The empty one says "skip this". A
missing one gives the tool no instruction at all. Icon-only buttons follow the
same logic: name the action ("Delete file"), and hide the icon itself with
`aria-hidden="true"`.

#### Tables

Use a `<table>` for data with rows and columns, with a `<caption>` that names it
and `<th>` cells for headers. A screen reader can then read the headers with
each cell, so the user keeps their place[^tables]. Set `scope="col"` or
`scope="row"` when the direction is not obvious. Changing a table's CSS
`display`, for example to `grid` on a phone, can strip its table meaning, and
ARIA table roles can add it back[^table]. Do not use a table only to arrange
things on screen.

### When to add ARIA

_ARIA_, short for Accessible Rich Internet Applications and also written
WAI-ARIA, is a W3C standard that defines extra attributes. They describe roles,
states, and properties that HTML cannot express on its own[^aria]. Version 1.2
is the current W3C Recommendation, published in 2023[^aria].

The long-standing advice is the "first rule of ARIA". If a native HTML element
or attribute already has the meaning and behavior you need, use it and add
nothing[^using]. The document that stated the rule was discontinued in
February 2026. It points readers to the ARIA Authoring Practices Guide (APG)
instead[^using]. The APG puts the same caution as "No ARIA is better than Bad
ARIA"[^apg].

The reason is that ARIA changes only what is _reported_. It adds no keyboard
handling and no styling. So `role="button"` promises that you have written the
keyboard behavior of a button, and a broken promise misleads the user[^apg].

ARIA can also cover up real meaning. An `aria-label` replaces the text of a
link. A `role="navigation"` on a `<ul>` removes its list meaning, leaving list
items that belong to no list[^apg]. Children of a button are another trap,
because they are presentational. The standard says browsers should not expose
them, so a heading inside a button may be lost as a heading[^aria].

ARIA is the right tool when HTML has no word for the thing:

- A state on a real element, such as `aria-pressed` on a toggle button or
  `aria-expanded` on a button that opens a menu.
- A relationship, such as `aria-describedby` to attach a hint to a field.
- A widget HTML does not provide, such as tabs or a tree. These also need the
  keyboard patterns in
  [Keyboard and Focus](./keyboard-and-focus.md#widgets-with-arrows).

#### Hiding content

"Hidden" means different things to the eye and to the tree[^accname].

| Technique                             | On screen | In the tree | Use for                             |
| ------------------------------------- | --------- | ----------- | ----------------------------------- |
| `display: none`, `visibility: hidden` | Hidden    | Hidden      | Content that is not there yet       |
| `hidden` attribute                    | Hidden    | Hidden      | The same, in HTML                   |
| `aria-hidden="true"`                  | Shown     | Hidden      | Decorative or duplicate content     |
| "Visually hidden" CSS (1px, clipped)  | Hidden    | Exposed     | Extra text for screen reader users  |
| `opacity: 0` or moved off screen      | Hidden    | Exposed     | Usually a mistake if it can be used |

Ask who needs the content now. The icon on a "Delete file" button is only for
the eye, so it gets `aria-hidden`. The label of a bare search box is only for
the tree, so it is visually hidden. A closed menu is for nobody yet, so it gets
`hidden`.

Never put `aria-hidden="true"` on something that can take focus, or on a parent
of it. A keyboard user would land on an element that the screen reader says
nothing about[^using]. Also check that a `display` rule in your CSS does not
override the `hidden` attribute and show the content again. To turn off a whole
region, such as the page behind a dialog, see
[`inert`](./keyboard-and-focus.md#dialogs).

### Headings and landmarks

Screen reader users jump around a page. Asked how they first look for
information on a long page, 67.8% of survey respondents said they move through
headings. Find came next at 12.5%, and landmarks last at 3.4%[^survey].

Use `<h1>` to `<h6>` to form an outline, with the levels following the nesting
of your content. Do not pick a level for its font size, since CSS controls size.
In the same survey, 88.3% found heading levels very or somewhat useful[^survey].

A _landmark_ is a named area of a page that assistive technology can jump to.
`<nav>`, `<main>`, and `<aside>` create them. So do `<header>` and `<footer>`
when they belong to the whole page rather than to an article or section. Give
two `<nav>` elements different labels, such as `aria-label="Main"`, so users can
tell them apart[^regions]. Landmarks matter less than headings, though 28.3% of
respondents use them always or often when present[^survey].

### Changes that must be announced

A sighted user notices "3 results" appearing above a list. A screen reader user
whose focus stays in the search box hears nothing, unless you tell the browser
that the change matters.

A _live region_ is an element whose content changes are announced without moving
focus. `aria-live="polite"` waits until the user is idle, and `"assertive"`
interrupts[^live]. By the standard, the role `status` is polite and reads the
whole region each time. The role `alert` is assertive and does the same[^aria].

So you put an empty `<p role="status">` in the page, and write "3 results" into
it when the search returns.

Messages get lost in a few ways:

- **The region arrives with its message.** Assistive technology generally
  announces changes inside a region it already knows about. Put the empty region
  in the page first, then fill it. When a script must create it, write the text
  in a later task[^live]. Most browser and screen reader pairs make an exception
  for `role="alert"`[^live].
- **The region is hidden.** A region that is `display: none` is not in the tree,
  so do not hide it that way between messages.
- **Only the changed part is read.** In a plain `aria-live` region, by default
  only the changes are spoken, so a clock may say only the minutes.
  `aria-atomic="true"` reads the whole region[^live].
- **Something more urgent wins.** An assertive change may clear the queue of
  polite ones[^aria].

Use `assertive` only when the user must act now, such as a session about to
expire, because it usually cuts off whatever they were hearing[^live].

There is also a newer call that announces a string without any DOM change:
`document.ariaNotify("3 results")`. It has been in the current versions of all
major browsers since September 2026, which MDN calls
[_Baseline_](../frontend-in-practice/browser-support.md#baseline) newly
available[^notify]. Older browsers lack it, so check for the method and keep a
live region as the fallback. A screen reader normally speaks only the most
recent message, so combine related messages into one call[^notify].

## Trade-offs

A native element gives you role, keyboard, focus, and states for free, but some
are harder to restyle. A `div` with ARIA gives full control of the markup, and
you write and test all the behavior. The discontinued "Using ARIA" accepts looks
as a reason only when the native element cannot be styled as required[^using].
Check current CSS before you decide that. A
[component library](../frontend-in-practice/design-systems.md) sits between the
two, so test its widgets yourself.

### What the scans say about ARIA

The WebAIM Million runs an automated check on the home pages of the top one
million sites. In February 2026, 82.7% of them used ARIA, not counting landmark
roles. Those pages averaged 59.1 detected errors, against 42 on pages without
ARIA[^million].

That is a correlation, and it does not show that ARIA caused the errors. The
report says so itself: pages with more ARIA were also more complex[^million].
What the study does support is a narrower point: adding ARIA is no evidence that
a page works. It also found specific misuse, where 22% of ARIA menus introduced
barriers because required markup and interactions were missing[^million].

The same scan shows that the basics still fail. It found missing image
alternative text on 53.1% of pages and missing form labels on 51%[^million]. A
tool can only detect some failures, so a clean scan is not proof of an
accessible page[^million]. See
[Testing Accessibility](./testing-accessibility.md#what-a-tool-can-find).

### Screen reader and browser pairs

A screen reader reads the tree through a browser and an operating system, and
each pair can behave differently. The survey's most common desktop pair was JAWS
with Chrome (31.2%), followed by NVDA with Chrome (17.3%). VoiceOver with Safari
was at 4.3%[^survey].

Differences show up in small things. The `alert` role may or may not be prefixed
with the word "Alert", and adding both `role="alert"` and `aria-live` causes
double speech in VoiceOver on iOS[^live]. So the APG asks you to test with every
pair that matters to your audience[^apg]. If you can only try a few, choose by
your users' platforms, and include one mobile screen reader.

## Worked example

**The situation.** A shop shows a list of saved filters above its products. The
team gets a complaint that a screen reader user cannot remove a filter. These
are givens of the exercise, not a real system. The current markup is:

```html
<div class="title">Your filters</div>
<div class="chip">
  Red
  <div class="x" onclick="removeFilter('red')">
    <img src="close.png" />
  </div>
</div>
<input placeholder="Search products" />
<div id="count"></div>
```

**Step 1 — Read what the tree would say.** The title is plain text. The remove
control has no role and no name, and Tab skips it. The image has no `alt`. The
input's name comes only from the placeholder, and the result count changes in
silence.

**Step 2 — Use native elements.** The remove control becomes a `<button>`. That
fixes the role, the Tab order, and both keys without any script. The title
becomes an `<h2>`, so users can jump to it, and the filters become a list, so
the tree records that they belong together.

**Step 3 — Name everything by purpose.** The button's job is removing the red
filter, so its name is "Remove Red filter". A name of "Close" would be the same
for every filter. The icon adds nothing, so it gets `alt=""`. The input gets a
visible `<label>`.

**Step 4 — Announce the count.** The count is a `status` region that exists in
the page from the start, and the script writes into it.

```html
<h2 tabindex="-1">Your filters</h2>
<ul>
  <li>
    Red
    <button type="button" aria-label="Remove Red filter">
      <img src="close.png" alt="" />
    </button>
  </li>
</ul>
<label for="q">Search products</label>
<input id="q" type="search" />
<p role="status" id="count"></p>
```

```ts
function showCount(total: number): void {
  const count = document.querySelector("#count")!;
  count.textContent = total === 1 ? "1 product" : `${total} products`;
}
```

**Step 5 — Check what happens after the click.** The removed chip held the
focus, and it no longer exists. The user's place goes with it. Move focus to the
next chip's button, else to the previous one, else to the list heading. The
heading has `tabindex="-1"` so that the script can focus it.
[Keyboard and Focus](./keyboard-and-focus.md) covers that rule.

**Step 6 — Verify with tools.** Inspect the accessibility tree for each control,
operate the filters with the keyboard only, and then try one screen reader. An
automated check will catch the missing `alt`, but it cannot tell you that
"Close" is a poor name.

**The result.** Every control now has a role, a name, and keyboard behavior.
Color contrast and focus styling still need their own checks.

## In an interview

**Bring it up when** you design a component, review a UI, or are asked why a
custom widget is a risk. Say it in one breath: "The browser builds an
accessibility tree with a role, name, and state for each node. I use native
elements so those come for free, and add ARIA only for what HTML cannot say.
Then I test."

Then name the cost of a custom control: keyboard handling, state updates, and
testing across screen reader and browser pairs.

**Expect these follow-ups:** what a `<div>` button lacks, which name source
wins, why a live region said nothing, and whether more ARIA means more access.

## Self-check

<details>
<summary>A link says "Read more" and has <code>aria-label="Pricing details"</code>. What is its name, and who is affected?</summary>

The name is "Pricing details", because `aria-label` wins over content. A voice
control user who says "click Read more" may get nothing, since the visible words
are no longer part of the name.

</details>

<details>
<summary>Your script inserts a new element with <code>role="status"</code> and its text at once. Why might nothing be announced?</summary>

Assistive technology watches for changes inside a region it already knows. Add
the empty region first and fill it in a later task, or keep it in the initial
HTML.

</details>

## Related

- [Keyboard and Focus](./keyboard-and-focus.md) — the keyboard work that ARIA
  roles promise and never provide.
- [Testing Accessibility](./testing-accessibility.md) — what a scan can find,
  and what only a person can check.

## Sources

[^who]:
    World Health Organization. "Assistive technology." Fact sheet.
    <https://www.who.int/news-room/fact-sheets/detail/assistive-technology>.
    Accessed December 2026.

[^survey]:
    WebAIM. "Screen Reader User Survey #11 Results." 2026.
    <https://webaim.org/projects/screenreadersurvey11/>

[^million]:
    WebAIM. "The WebAIM Million: The 2026 report on the accessibility of the top
    1,000,000 home pages." 2026. <https://webaim.org/projects/million/>

[^chromium]:
    The Chromium Authors. "Accessibility Overview." Chromium documentation.
    <https://chromium.googlesource.com/chromium/src/+/main/docs/accessibility/overview.md>.
    Accessed December 2026.

[^accname]:
    W3C. "Accessible Name and Description Computation 1.2." Working Draft, 16
    December 2026. <https://www.w3.org/TR/accname-1.2/>

[^aria]:
    Diggs, Nurthen, Cooper, MacLeod (editors). "Accessible Rich Internet
    Applications (WAI-ARIA) 1.2." W3C Recommendation, 2023.
    <https://www.w3.org/TR/wai-aria-1.2/>

[^htmlaam]:
    W3C. "HTML Accessibility API Mappings 1.0." Working Draft, 16 December 2026.
    <https://www.w3.org/TR/html-aam-1.0/>

[^tables]:
    W3C WAI. "Tables Tutorial." <https://www.w3.org/WAI/tutorials/tables/>.
    Accessed December 2026.

[^using]:
    Faulkner, MacDonald, Montalvo (editors). "Using ARIA." W3C Discontinued
    Draft, 2026. <https://www.w3.org/TR/using-aria/>

[^apg]:
    W3C WAI. "Read Me First." ARIA Authoring Practices Guide.
    <https://www.w3.org/WAI/ARIA/apg/practices/read-me-first/>. Accessed
    December 2026.

[^live]:
    MDN contributors. "ARIA live regions." MDN Web Docs.
    <https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions>.
    Accessed December 2026.

[^notify]:
    MDN contributors. "Document: ariaNotify() method." MDN Web Docs.
    <https://developer.mozilla.org/en-US/docs/Web/API/Document/ariaNotify>.
    Accessed December 2026.

[^labels]:
    W3C WAI. "Labeling Controls." Forms Tutorial.
    <https://www.w3.org/WAI/tutorials/forms/labels/>. Accessed December 2026.

[^images]:
    W3C WAI. "An alt Decision Tree." Images Tutorial.
    <https://www.w3.org/WAI/tutorials/images/decision-tree/>. Accessed
    December 2026.

[^table]:
    MDN contributors. "ARIA: table role." MDN Web Docs.
    <https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/table_role>.
    Accessed December 2026.

[^regions]:
    W3C WAI. "Page Regions." Page Structure Tutorial.
    <https://www.w3.org/WAI/tutorials/page-structure/regions/>. Accessed
    December 2026.
