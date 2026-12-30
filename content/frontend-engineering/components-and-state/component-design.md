---
title: Component Design
summary:
  How to split a user interface into parts with clear interfaces, one owner for
  each piece of state, and side effects that clean up after themselves.
type: concept
status: reviewed
tags: [frontend, components, code-design, accessibility]
last-verified: 2026-12-30
aliases: [component composition, UI components]
terms:
  Props: "#what-a-component-promises"
  Slot (component): "#composition-over-configuration"
  Controlled component: "#who-owns-the-state"
  Uncontrolled component: "#who-owns-the-state"
  Headless component: "#behavior-without-looks"
  Prop drilling: "#passing-data-past-the-middle"
  UI side effect: "#effects-and-the-outside-world"
  Custom element: "#web-components"
  Shadow DOM: "#web-components"
requires:
  - ./ui-reactivity.md
---

# Component Design

## TL;DR

- A _component_ is a reusable piece of interface. Its inputs, outputs, and
  content areas are an API, and callers depend on all of them.
- Offer named choices and content areas instead of many boolean switches,
  because _n_ booleans spell 2<sup>_n_</sup> combinations.
- Each piece of state needs one owner. A field is either _controlled_ by its
  parent or keeps its own value. A half-and-half version drifts.
- Compute what you can, and handle user actions in event handlers. Keep
  _effects_ for syncing with things outside the framework, and undo each one.
- Headless libraries can supply behavior and native web components can hide
  internals, but you still check labels, keyboard use, and focus.

## Why it matters

A team builds one button. Later it needs a red version, then a small one, and
each request adds a switch. After a year, nobody can say what a red, small and
large button looks like. A form field has the same kind of trouble when it and
its page both keep a copy of a name. The user presses Reset, and the field still
shows the old typing.

Both bugs come from the component's interface, which is hard to change once many
callers use it. The general ideas behind that are
[coupling and cohesion](../../software-engineering/code-design/coupling-and-cohesion.md).

## How it works

### What a component promises

A component takes inputs and produces a piece of the page. The inputs are its
_props_ (short for properties). Outputs travel back through _callbacks_, which
are functions the caller passes in, or through DOM
[events](../browser/dom-events.md). In frameworks such as Vue, data goes down as
props, and a child asks for a change by emitting an event[^vue].

The promise is wider than the list of props. Callers also depend on the element
it renders and its
[_accessible name_](../accessibility-and-languages/semantic-html-and-aria.md#name-role-and-state),
the text a screen reader announces. They depend on where focus goes and which
styles they may change. Renaming any of these breaks callers, just like a change
to a [server API](../../system-design/core-concepts/api-design.md).

Boolean props are where this API usually degrades:

```ts
// Six booleans (primary, danger, ghost, small, large, loading): 64 combinations.
// Three questions: 24 combinations, all meaningful.
type ButtonProps = {
  variant?: "primary" | "danger" | "ghost"; // omitted: default look
  size?: "small" | "medium" | "large"; // omitted: medium
  loading?: boolean;
};
```

Each boolean doubles the count, so six give 2<sup>6</sup> = 64. A button has one
look out of four and one size out of three, and it is loading or not. That is 4
× 3 × 2 = 24 states. The other 40 combinations contradict themselves, and the
component has to pick a winner that no caller can guess. A seventh boolean
makes 128. These counts come from `scripts/experiments/component-design.ts`.

So ask which booleans answer the same question, and merge them into one prop
with named values. The type checker then rejects a red ghost button. Keep a
boolean for a true yes-or-no fact that combines with everything else, such as
`loading`.

### Composition over configuration

A card needs a title, then an icon beside the title, then two buttons at the
bottom. You can add `title`, `icon`, `primaryLabel`, and `onPrimary`, but the
next caller wants a link there. The other way is to let the caller pass the
content itself.

A _slot_ is a named hole that the caller fills. The component owns the frame,
and the caller owns what goes inside. In plain DOM terms,
`card({ title, body, actions })` takes nodes instead of strings and puts each
one in its place.

Frameworks spell this differently. React passes elements as
`children`[^react-context]. Vue has `<slot>` outlets with names and fallback
content[^vue]. Svelte 5 passes _snippets_, and the browser has its own `<slot>`
element[^svelte] [^shadow].

Slots cost control. The component can no longer promise what is inside, so a
caller can nest a button inside a button. Use a prop where the component must
guarantee the result, such as the required label of an icon-only button.

### Who owns the state

_State_ is data that changes while the page is open. For a text field, somebody
must hold the current text, and there are two honest answers.

- A **controlled component** shows the value its parent passes in. When the user
  types, it asks the parent to change that value.
- An **uncontrolled component** keeps the value itself. The parent can give a
  starting value, often called `defaultValue`, and can listen for changes.

```mermaid
flowchart TD
  accTitle: Who holds the text in each mode
  accDescr: In controlled mode the parent holds the text, passes it down as value, and the field sends typing back up. In uncontrolled mode the field holds the text, takes a starting value once, and only reports changes.
  subgraph Controlled
    P1[Parent holds the text] -->|value,<br/>each time| F1[Field shows it]
    F1 -->|asks to<br/>change| P1
  end
  subgraph Uncontrolled
    P2[Parent] -->|value,<br/>once| F2[Field holds the text]
    F2 -.->|reports<br/>changes| P2
  end
```

_Figure: A controlled field's text goes down from the parent each time, while an
uncontrolled field gets it once and then keeps it._

The browser's own input shows why the difference is subtle. Its `value`
attribute is only the default. Once the user edits the field, or a script sets
its `value` property, a hidden _dirty value flag_ is set. After that, changes to
the attribute no longer change what is on screen. A form reset clears the flag
and restores the default[^html]. So if the attribute says `Ada` and the user
types `Adele`, a script that sets the attribute to `Grace` seems to do nothing.
`Grace` appears only when the form is reset.

A component can support both modes if it decides once, when it is created. If
`value` is present, the parent owns the text. Otherwise the component reads
`defaultValue` once and owns the text from then on. A change handler hears about
typing in both modes.

The broken version is the mixed one. It copies the prop into its own state and
refreshes the copy when the prop changes. This looks safe until the parent sets
the same value again, which is what a reset to the saved name does. Nothing
changed, so the field keeps the typed text. When the value does change, the
field overwrites whatever the user was typing.

```figure
name: value-owner
alt:
  A name field with a parent box and a component box. A mode selector switches
  between controlled, uncontrolled, and mixed ownership, and buttons let the
  parent set a new value or remount the field.
mode: mixed
guide:
  - "**Parent** shows the value that the page passes down."
  - "**Name field component** shows its own copy, the box you can type in, and
    whether the screen agrees with the parent."
  - "**parent: set Ada** and **parent: set Grace** change the parent's value and
    pass it down again. **remount** throws the field away and builds a new one."
  - "This is a model in plain DOM code, not a real framework."
  - "Try this in mixed mode: type a few letters, then press **parent: set
    Ada**. The typing stays, because Ada was already the value. Then press
    **parent: set Grace** and watch the typing disappear."
```

_Figure: A copy that follows changes of a prop ignores a reset to the same value
and destroys typing on a different one._

Now switch to controlled and repeat the first test. Each letter goes to the
parent, so after typing the parent no longer holds `Ada`. **parent: set Ada** is
then a real change, and the field shows it. In uncontrolled mode both parent
buttons are ignored, and only **remount** brings in the parent's value. Each of
these two modes has one rule that a caller can learn.

Frameworks have their own forms of this trap. In React, an input cannot switch
between controlled and uncontrolled during its lifetime, and a text input is
controlled when it receives a string `value`[^react-input]. Passing `undefined`
while data loads, then a string, is such a switch. Vue (3.4 and later) has a
related one. Give `defineModel` a default and bind it to a parent variable that
is `undefined`. The child shows the default, and the parent stays at
`undefined`[^vue-model].

React 19 adds one more surprise. When a function passed to a form's `action`
succeeds, React resets the form's uncontrolled fields[^react-input].

To reset an uncontrolled component on purpose, you can replace the instance. In
React, a different `key` creates a fresh component with fresh
state[^react-effects].

### Behavior without looks

A [combobox](../interview-problems/autocomplete-box.md) or a menu needs
[arrow keys](../accessibility-and-languages/keyboard-and-focus.md#widgets-with-arrows),
focus handling, and ARIA attributes (HTML attributes that describe a widget to
assistive technology). That work is long and easy to get wrong, and it has
nothing to do with your colors. A _headless component_ supplies the behavior and
state, and leaves the styles to you.

As of December 2026 you have several choices. Base UI offers unstyled React
components, and its authors say they follow the WAI-ARIA design patterns[^base].
Zag describes each widget as a state machine and connects it to React, Solid,
Vue, or Svelte[^zag]. You usually assemble a widget from parts, such as a switch
root and its thumb, so the markup stays yours[^base]. In Base UI, a change
handler such as `onOpenChange` can also call `cancel()` to stop the internal
change[^base].

Accessibility promises are the authors' claims about their own parts. You can
still break them with a missing label or a hidden focus ring. So test what you
assemble with a keyboard and a screen reader.

### Passing data past the middle

_Prop drilling_ means passing a prop through components that do not use it, only
so that a deeper one gets it. Each middle layer now depends on data it ignores.
A 2026 preprint analyzed 15 open-source React projects and found that 32% of
their components took part in prop drilling. Most cases, 77.2%, had only one
component in the middle[^drilling]. The counts come from the authors' own static
analysis tool and are not yet peer reviewed. They also do not show that drilling
causes bugs.

Try these in order[^react-context]:

1. Keep passing props. For a level or two, the path is visible and easy to
   follow.
2. Pass content instead of data. A layout that accepts `children` never needs to
   know about `posts`.
3. Use _context_, a value that an ancestor provides and any descendant can read.

Context has a price, and it differs by framework. In React, every component that
reads a context renders again when the provided value changes, and `memo` does
not stop it. The values are compared with `Object.is`, so a new object on each
render counts as a change[^react-context]. Split values that change at different
rates into separate contexts, and keep an object's identity stable.

Vue (`provide` and `inject`) lets you pass a `ref`, a reactive box for one
value, which keeps readers connected to the provider[^vue]. Svelte can hold
reactive state in context, but reassigning the object instead of updating it
breaks the link[^svelte]. How an update reaches the page is the subject of
[How UI Frameworks Update the Page](./ui-reactivity.md).

To share _logic_ instead of data, move it into a function. React calls it a
custom hook and Vue calls it a composable. Svelte uses a function in a
`.svelte.js` file with runes, its state keywords. A hook or composable called
twice gives two independent copies of the state[^react-effects] [^vue]. If the
header and the product list both call `useCart`, there are two carts. An item
added in the list never reaches the badge in the header. To share one value,
give it one owner and pass it down, or use a
[store](./client-state.md#shared-stores).

### Effects and the outside world

A _UI side effect_ is work that reaches outside the render. Examples are opening
a connection, listening on `window`, starting a timer, and driving a map widget.
React and Svelte call the function for this an _effect_, and Vue uses watchers
and lifecycle hooks.

Effects are often used where they are not needed[^react-effects] [^svelte]:

| You want to                         | Use                        | Because                                                |
| ----------------------------------- | -------------------------- | ------------------------------------------------------ |
| Show a full name from two fields    | A plain calculation        | A stored copy can be stale and costs a second update   |
| Send an order when the user presses | The click handler          | An effect cannot tell which action happened            |
| Stay connected to a chat room       | An effect with a cleanup   | The connection must close when the room or view goes   |
| Clear a form for another user       | A new instance, by its key | A reset effect runs after the old values were rendered |

Every effect that starts something must stop it, or the old listener keeps
running and
[keeps its data in memory](../web-performance/browser-memory-leaks.md#registrations-that-nobody-undoes).
Omar opens the chat room `design`, moves to `ops`, and comes back. Without a
cleanup, three connections are now open and two of them listen to `design`, so
he sees each new message there twice. An `AbortController` removes many
listeners with one call[^mdn]:

```ts
function watchNetwork(render: (online: boolean) => void) {
  const stop = new AbortController();
  const report = () => render(navigator.onLine);
  addEventListener("online", report, { signal: stop.signal });
  addEventListener("offline", report, { signal: stop.signal });
  report();
  return () => stop.abort(); // the cleanup
}
```

Return that function from a React or Svelte effect, or register it with Vue's
watcher cleanup[^react-effects] [^svelte] [^vue]. In development, React's Strict
Mode mounts each component, cleans it up, and mounts it again, to expose missing
cleanup[^react-effects]. Loading data has its own traps, covered in
[Server State](./server-state.md#race-conditions).

### Web components

The platform has its own component model. A _custom element_ is a tag such as
`<name-field>` that you define with a class. The browser calls its methods when
the element joins the page, leaves it, or has a watched attribute change[^mdn].

_Shadow DOM_ gives the element a private tree of nodes. Page selectors do not
reach inside, and inner styles do not leak out. Inherited properties such as
font and color still pass in[^shadow], as do CSS custom properties that the
component reads. A part marked with the `part` attribute can be styled from
outside with `::part()`. This is encapsulation for maintenance. MDN warns that
even a closed shadow root is not a strong security mechanism[^mdn].

An input inside a shadow tree does not take part in the outer form by itself. A
_form-associated_ custom element uses `ElementInternals` to submit a value under
its `name` and to hear about a form reset[^html].

A server has a related problem, because it sends HTML as text and cannot call
`attachShadow` for the browser. _Declarative shadow DOM_ writes the tree into
that HTML as `<template shadowrootmode="open">`, so it renders before any script
runs. When the element starts, it looks for that tree in
`ElementInternals.shadowRoot` before it creates one. Setting `innerHTML` does
not create such a root[^dsd].

```ts
class NameField extends HTMLElement {
  static formAssociated = true;
  #internals = this.attachInternals();
  #input: HTMLInputElement;

  constructor() {
    super();
    let root = this.#internals.shadowRoot; // written by the server?
    if (!root) {
      root = this.attachShadow({ mode: "open" });
      root.innerHTML = "<label>Name <input></label>";
    }
    this.#input = root.querySelector("input")!;
    this.#input.addEventListener("input", () => this.#report());
    this.#report();
  }

  formResetCallback() {
    this.#input.value = this.#input.defaultValue;
    this.#report();
  }

  #report() {
    this.#internals.setFormValue(this.#input.value);
  }
}
customElements.define("name-field", NameField);
```

In a form, `<name-field name="display">` now submits its text as `display`. A
finished control also handles validation, focus, and a disabled state.

Support as of December 2026 is as follows[^features].

| Feature                         | Chromium | Firefox       | Safari        |
| ------------------------------- | -------- | ------------- | ------------- |
| Form-associated custom elements | 77       | 98            | 16.4          |
| Declarative shadow DOM          | 111      | 123           | 16.4          |
| Reference target                | 152      | Not supported | Not supported |

The last row matters for access. An ID reference such as `<label for>` cannot
point at an element inside a shadow tree. _Reference target_ forwards it, but
only Chromium has it. Until then, keep the label and its input in the same tree.

## Trade-offs

| Choice               | You gain                                 | You pay                                        |
| -------------------- | ---------------------------------------- | ---------------------------------------------- |
| Props for everything | The component guarantees the result      | A new prop for each new request                |
| Slots                | Callers compose what you did not foresee | Weaker guarantees about markup and access      |
| Controlled           | The parent can validate, sync, and reset | Code in every caller, an update per keystroke  |
| Uncontrolled         | Little code, native form behavior        | The parent cannot easily change the value      |
| Both, decided once   | One component serves both callers        | Two paths to test                              |
| Headless library     | Tested behavior with your own styles     | A dependency, and its structure in your markup |
| Custom element       | Works across frameworks, scoped styles   | Attributes are strings, and more code by hand  |

Start uncontrolled when the page needs the text only at submit, or only listens
for changes. Choose controlled when the parent must decide what the field shows,
such as text forced to upper case.

Splitting a component has a cost too. Wait until a second real caller shows what
varies, as with
[any abstraction](../../software-engineering/code-design/coupling-and-cohesion.md#duplication-or-the-wrong-abstraction).

## Worked example

**The situation.** A settings page edits a user's display name. An admin can
switch between users. The page needs Reset, Save, and a "not saved" marker.
These are givens of the exercise. The current code keeps the name in the page,
copies it into the field, and syncs the two with effects.

**Step 1 — Pick the owner.** Nothing else on the page needs each keystroke, so
the field can be uncontrolled. A native form then gives Reset for free: it
restores `defaultValue`[^html].

**Step 2 — Derive, do not store.** "Not saved" is
`input.value !== input.defaultValue`. No flag and no effect are needed.

**Step 3 — Put work in handlers.** Saving happens because the user submitted, so
it belongs in the `submit` handler. Switching users happens because the admin
chose one, so that handler sets the new default and calls `reset()`.

**Step 4 — Check the slow network.** The admin saves Ada, switches to Grace, and
then Ada's save returns. Without a check, Ada's name becomes Grace's default. So
the handler remembers who it saved.

```ts
type User = { id: string; name: string };

function profileForm(
  form: HTMLFormElement,
  input: HTMLInputElement,
  marker: HTMLElement,
  save: (id: string, name: string) => Promise<void>,
  signal: AbortSignal,
) {
  let userId = "";
  const mark = () => {
    const dirty = input.value !== input.defaultValue;
    marker.textContent = dirty ? "Not saved" : "";
  };
  input.addEventListener("input", mark, { signal });
  form.addEventListener(
    "reset",
    () => setTimeout(mark), // the event fires before values are restored
    { signal },
  );
  form.addEventListener(
    "submit",
    async event => {
      event.preventDefault();
      const [id, sent] = [userId, input.value];
      await save(id, sent);
      if (id !== userId) return; // another user is on screen now
      input.defaultValue = sent; // new baseline; newer typing stays
      mark();
    },
    { signal },
  );
  return (user: User) => {
    userId = user.id;
    input.defaultValue = user.name;
    form.reset();
  };
}
```

**Step 5 — Check what remains.** A failed save rejects, and this sketch shows no
message, so add one that a screen reader announces. A double press sends two
requests, which is [a forms problem](./forms.md#submitting-once). Showing the
new name elsewhere before the server answers is an
[optimistic update](./optimistic-updates.md).

## In an interview

**Bring it up when** you are asked to design a reusable widget, a form, or a
[component library](../frontend-in-practice/design-systems.md#the-component-contract).

**Say it in one breath:** "I'll start with the interface: a few named props,
slots for content, and one owner for each value. I'll support controlled and
uncontrolled use, decided at creation, and keep effects for outside systems with
cleanup."

**Expect these follow-ups:**

- When would you make a field controlled? When the parent must decide what the
  field shows, for example to force upper case or to fill it from elsewhere.

## Self-check

<details>
<summary>A component has five independent boolean props. How many combinations can a caller write, and why does that matter?</summary>

2<sup>5</sup> = 32. Some probably contradict each other, and the component must
handle or forbid them. Merge booleans that answer one question into a single
prop with named values.

</details>

<details>
<summary>A field copies its <code>value</code> prop into state and updates the copy when the prop changes. Why does "Reset" sometimes do nothing?</summary>

The parent sets the value it already holds. The prop does not change, so the
copy is never refreshed. Make the parent own the text, or make the field
uncontrolled and reset it through its form or a new instance.

</details>

<details>
<summary>Why might a custom element with an input inside its shadow tree submit nothing?</summary>

The inner input is not part of the outer form. The element must declare
`formAssociated`, call `attachInternals()`, and pass its value to
`setFormValue()`, under a `name` on the host element.

</details>

## Related

- [Coupling and Cohesion](../../software-engineering/code-design/coupling-and-cohesion.md)
  — the general rules for where to draw a component's boundary.
- [How UI Frameworks Update the Page](./ui-reactivity.md) — what happens after a
  prop or a state value changes.
- [Client State](./client-state.md) — where a value should live when more than
  one component needs it.

## Sources

[^vue]:
    Vue.js. Guide pages "Props", "Slots", "Composables", "Provide / Inject", and
    "Reactivity API: Core". Accessed December 2026.
    <https://vuejs.org/guide/components/props.html>
    <https://vuejs.org/guide/components/slots.html>
    <https://vuejs.org/guide/reusability/composables.html>
    <https://vuejs.org/guide/components/provide-inject.html>
    <https://vuejs.org/api/reactivity-core.html>

[^vue-model]:
    Vue.js. "Component v-model." Accessed December 2026.
    <https://vuejs.org/guide/components/v-model.html>

[^react-input]:
    React. "&lt;input&gt;", "&lt;form&gt;", and the "React v19" release post.
    Accessed December 2026.
    <https://react.dev/reference/react-dom/components/input>
    <https://react.dev/reference/react-dom/components/form>
    <https://react.dev/blog/2024/12/05/react-19>

[^react-effects]:
    React. "You Might Not Need an Effect", "Synchronizing with Effects", and
    "Reusing Logic with Custom Hooks." Accessed December 2026.
    <https://react.dev/learn/you-might-not-need-an-effect>
    <https://react.dev/learn/synchronizing-with-effects>
    <https://react.dev/learn/reusing-logic-with-custom-hooks>

[^react-context]:
    React. "useContext" and "Passing Data Deeply with Context." Accessed
    December 2026. <https://react.dev/reference/react/useContext>
    <https://react.dev/learn/passing-data-deeply-with-context>

[^svelte]:
    Svelte. "$effect", "Context", ".svelte.js and .svelte.ts files", and
    "{#snippet ...}." Accessed December 2026.
    <https://svelte.dev/docs/svelte/$effect>
    <https://svelte.dev/docs/svelte/context>
    <https://svelte.dev/docs/svelte/svelte-js-files>
    <https://svelte.dev/docs/svelte/snippet>

[^base]:
    Base UI. "About Base UI", "Customization", and "Switch", version 1.10.0.
    Accessed December 2026. <https://base-ui.com/react/overview/about>
    <https://base-ui.com/react/handbook/customization>
    <https://base-ui.com/react/components/switch>

[^zag]:
    Zag. "Introduction." Accessed December 2026.
    <https://zagjs.com/overview/introduction>

[^drilling]:
    Gkinis, Zafeiris. "Refactoring React Component Hierarchies to Eliminate Prop
    Drilling." arXiv preprint, version 2, 2026.
    <https://arxiv.org/html/2610.01376v2>

[^html]:
    WHATWG. "HTML Standard": the dirty value flag, resetting a form, the reset
    algorithm of `input`, the form owner, and form-associated custom elements.
    Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#concept-fe-dirty>
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#resetting-a-form>
    <https://html.spec.whatwg.org/multipage/input.html#the-input-element:concept-form-reset-control>
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#reset-the-form-owner>
    <https://html.spec.whatwg.org/multipage/custom-elements.html#custom-elements-face-example>

[^shadow]:
    Google, web.dev. "Shadow DOM v1: self-contained web components." Accessed
    December 2026. <https://web.dev/articles/shadowdom-v1>

[^dsd]:
    Google, web.dev. "Declarative Shadow DOM." Accessed December 2026.
    <https://web.dev/articles/declarative-shadow-dom>

[^mdn]:
    MDN. "EventTarget: addEventListener()", "Using custom elements", "Using
    shadow DOM", and "::part()." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener>
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements>
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM>
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/::part>

[^features]:
    W3C WebDX Community Group. "Web features explorer": form-associated custom
    elements, declarative shadow DOM, and reference target. Accessed
    December 2026.
    <https://web-platform-dx.github.io/web-features-explorer/features/form-associated-custom-elements>
    <https://web-platform-dx.github.io/web-features-explorer/features/declarative-shadow-dom>
    <https://web-platform-dx.github.io/web-features-explorer/features/referencetarget>
