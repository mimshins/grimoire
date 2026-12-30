---
title: The Cascade
summary:
  The fixed sorting algorithm that picks one value when several CSS declarations
  set the same property, and the defaulting rules that apply when none does.
type: concept
status: reviewed
tags: [frontend, css]
last-verified: 2026-12-30
aliases: [CSS cascade, cascade and inheritance]
terms:
  Cascade origin: "#which-rule-wins"
  Specificity: "#specificity"
  Cascade layer: "#layers"
  CSS scope: "#scope-and-nesting"
  CSS inheritance: "#inheritance"
  CSS custom property: "#custom-properties"
requires:
  - ../browser/html-to-pixels.md
---

# The Cascade

## TL;DR

- Many CSS rules can set the same property on one element. The _cascade_ sorts
  those declarations, and the first one in the sorted list wins.
- It compares origin and importance first, then encapsulation context, the
  `style` attribute, layers, specificity, scope proximity, and order. It stops
  at the first difference.
- _Specificity_ only matters between declarations that tie on every earlier
  step, so a layer can beat any selector without a longer selector.
- `!important` flips the order of origins, contexts, and layers. It means
  "protect this", which is different from "raise this".
- If no declaration applies, the property inherits from the parent element or
  takes its initial value.

## Why it matters

A web page gets its styles from many places. The browser ships a default style
sheet, a user may add one, and the application adds its own, often with a
third-party library on top. Two of them will sooner or later set the same
property on the same element.

Consider a button with the class `save` inside an element with the id `toolbar`.
Your new rule says `.save { color: green }`, and the page stays blue, because an
older rule says `#toolbar button { color: blue }`. Nothing reports an error. The
usual reaction is a longer selector or `!important`, and each of those makes the
next override harder.

The cascade is the rule that decided, and it is fully specified[^c6]. Once you
know the order of its steps, you can say why a rule lost and pick the smallest
change that fixes it.

## How it works

A _declaration_ is one property and value, such as `color: green`. A _rule_ puts
declarations behind a _selector_, the pattern that says which elements they
apply to. While the browser
[computes styles](../browser/html-to-pixels.md#styles-become-a-second-tree), it
runs the cascade once for each property of each element.

### Which rule wins

The cascade takes every declaration that applies to the property and sorts them
by the steps below. A later step is used only when all earlier steps tie[^c6].

```mermaid
flowchart TD
    accTitle: The steps of the cascade sort
    accDescr: Two declarations are compared by origin and importance, context, style attribute, layer, specificity, scope proximity, and finally order. The first difference decides.
    A[1. Origin and importance] -->|tie| B[2. Context]
    B -->|tie| C[3. Style attribute]
    C -->|tie| D[4. Layers]
    D -->|tie| E[5. Specificity]
    E -->|tie| F[6. Scope proximity]
    F -->|tie| G[7. Order of appearance]
```

_Figure: The first step that differs decides, and every later step is ignored._

Send the two rules for the `save` button through it. Both are normal author
declarations, and neither comes from a shadow tree, a `style` attribute, or a
layer. Steps 1 to 4 tie, so step 5 decides, and the ID in `#toolbar button`
wins. Moving `.save` to the end of the file changes nothing, because the sort
never reaches step 7.

**1. Origin and importance.** An _origin_ says who wrote the style sheet. The
_author_ origin is the site, the _user_ origin is the person reading it, and the
_user agent_ origin is the browser's default style sheet[^c5]. A declaration
ending in `!important` is _important_, and all others are _normal_. Running
transitions rank above everything. Then come important user agent, important
user, and important author declarations, then running animations. Normal author,
normal user, and normal user agent declarations come last[^c6].

Normally the site overrides the user, who overrides the browser. `!important`
reverses that, so a user who needs large text or high contrast can insist on it
against the site[^c5]. A running animation beats every normal declaration, which
explains why a normal rule can seem to do nothing while an element animates.

**2. Context.** A
[_shadow tree_](../components-and-state/component-design.md#web-components) is a
private subtree of the page that a component attaches to an element, with its
own styles. When rules from outside and inside compete, the outer context wins
for normal declarations and the inner one wins for important ones[^c6]. So a
component ships defaults the page can override, and keeps `!important` for what
the page must not change.

**3. Style attribute.** When origin, importance, and context tie, a declaration
in an element's `style` attribute beats any rule that reaches the element
through a selector[^c6].

**4 to 6. Layers, specificity, and scope proximity.** See [Layers](#layers),
[Specificity](#specificity), and [Scope and nesting](#scope-and-nesting).

**7. Order of appearance.** The last declaration in document order wins.
Imported and linked style sheets count in the order they are included[^c6].

The figure below runs this sort for four declarations on one button. It models
the steps in TypeScript, because a page cannot add real user or browser style
sheets. It leaves out context, animations, and transitions.

```figure
name: cascade-sort
alt:
  Four competing CSS declarations for one button, listed from winner to last.
  Changing a declaration's origin, importance, layer, selector, scope, or
  position re-sorts the list and names the step that decided each comparison.
guide:
  - "**Pick a declaration** with the buttons A to D, then change it with the
    controls in the same bar."
  - "**The list is sorted** from the winner down. Each row shows the origin,
    layer, selector with its specificity, scope, and line in the file."
  - "**The last line of a row** names the first step where that declaration
    lost to the winner."
  - "**The page** has `button.save` inside `#bar`, `.toolbar`, and `.card`, in
    that order outward. Layers rank `base`, `components`, unlayered."
  - "**Try this:** B wins at first although A has the stronger selector. Mark A
    and then B as important, and watch the layer order reverse."
```

_Figure: A stronger selector helps only after origin, importance, and layer have
tied._

The figure opens with A, `#bar .save` in the layer `components`, below B, a
plain `.save` outside any layer. Set A to unlayered. The layers now tie, so A's
ID counts, and A moves to the top. Then mark B as important. B wins again at
step 1, and the ID is not compared at all.

### Specificity

_Specificity_ is a triple of counts, written `(A, B, C)`[^sel]:

- **A** counts ID selectors such as `#toolbar`.
- **B** counts classes, attribute selectors such as `[type="submit"]`, and
  pseudo-classes such as `:hover`.
- **C** counts element names such as `button`, and pseudo-elements such as
  `::before`.

The universal selector `*` counts as nothing. Compare `A` first, then `B`, then
`C`[^sel]. There is no carrying, so `(1,0,0)` beats a selector with eleven
classes, `(0,11,0)`.

Some pseudo-classes take a list of selectors and have their own rule[^sel]:

- `:is()`, `:not()`, and `:has()` count as their most specific argument.
- `:where()` counts as zero, whatever it contains.
- `:nth-child(… of list)` counts one pseudo-class plus its most specific
  argument.

| Selector                 | Specificity | Why                                           |
| ------------------------ | ----------- | --------------------------------------------- |
| `button.save`            | `(0,1,1)`   | One class and one element                     |
| `#toolbar .save`         | `(1,1,0)`   | One ID and one class                          |
| `:where(#toolbar) .save` | `(0,1,0)`   | `:where()` adds nothing                       |
| `:is(#toolbar, nav) a`   | `(1,0,1)`   | `#toolbar` counts even when only `nav` fits   |
| `nav:has(> a.active)`    | `(0,1,2)`   | `nav`, plus the argument `a.active` `(0,1,1)` |

`:where()` is the tool for defaults. A library that writes
`:where(.picker) button` styles buttons at `(0,0,1)`, so a plain class in your
code overrides it.

### Layers

A _cascade layer_ is a named group of rules whose rank you set yourself. You
declare it with `@layer`, or assign a whole imported file with
`@import url(…) layer(name)`[^c5].

```css
@layer reset, components; /* later name = stronger */

@layer components {
  .save {
    color: green;
  }
}

@layer reset {
  #toolbar button {
    color: inherit;
  }
}
```

The button is green. The layer `components` comes after `reset`, so the cascade
never reaches specificity. Three rules define the order[^c5]:

- Layers rank by where their name **first** appears, so one statement at the top
  fixes the order for every file that follows.
- Rules outside any layer, called _unlayered_, form a final layer that beats all
  named layers.
- Nested layers, such as `framework.theme`, rank inside their parent. A parent's
  own direct rules beat its nested layers.

For important declarations the order reverses, and the **earliest** layer wins.
An important declaration in a layer therefore beats an important unlayered
one[^c5].

Layers are sorted within one origin and one context[^c5]. A user style sheet's
layers and a shadow tree's layers cannot reorder yours. Layers have worked in
all major engines since March 2022[^status].

### Scope and nesting

_Nesting_ lets you write a rule inside another, and `&` stands for the parent
rule's selector[^nest]. Nesting has one trap. `&` behaves like `:is()` over the
parent's selector list, so it takes the highest specificity in that list[^nest].
Inside `#main, article { & a { … } }`, a link in an `article` is styled at
`(1,0,1)`, as if it had an ID.

An `@scope` rule limits where selectors can match. It names a _scoping root_,
and optionally a _scoping limit_ where the scope stops[^c6].

```css
@scope (.card) to (.card-body) {
  img {
    border-radius: 50%;
  }
}
```

This rounds images in a card, but not those inside its `.card-body`. The root
adds no specificity to `img`, which stays `(0,0,1)`[^c6].

Scope adds step 6. When two scoped declarations tie on specificity, the one
whose root is fewer elements away from the styled element wins. Unscoped rules
count as infinitely far[^c6]. In a dark panel inside a light panel, a link may
be one element away from the dark root and three from the light one. The dark
panel's rule wins, whatever the order of the two rules. Specificity still comes
first, so a stronger selector from a farther scope wins[^scope].

A scope limits matching, and it does not stop [inheritance](#inheritance). A
`color` set inside the scope still passes to elements past the limit[^scope].

As of December 2026, nesting works in Chromium, Firefox, and Safari and is
widely available. `@scope` has had full support in all three since March 2026,
counted from Chrome 143, Firefox 146, and Safari 26.4[^status].
[Older browsers that are still in use](../frontend-in-practice/browser-support.md#working-without-it)
may ignore it.

### Inheritance

Sometimes no declaration sets a property. An _inherited_ property, such as
`color`, then takes the parent element's computed value. A _computed_ value is
the value after the browser resolves it for that element. A non-inherited
property, such as `border`, takes its _initial_ value, the default in the
property's definition[^inherit].

This is why `color` on `body` reaches the whole page and `border` on `body`
draws one box. Inheritance ranks below every declaration. A browser default that
targets an element directly beats a value the element would inherit.

Keywords let you ask for a default on purpose[^c5]:

| Keyword        | The property gets                                                  |
| -------------- | ------------------------------------------------------------------ |
| `inherit`      | The parent's computed value, even if the property does not inherit |
| `initial`      | The initial value from the property's definition                   |
| `unset`        | `inherit` for inherited properties, `initial` for the rest         |
| `revert`       | The value as if this origin had no declaration for it              |
| `revert-layer` | The value as if this layer had no declaration for it               |
| `revert-rule`  | The value as if this style rule did not exist                      |

`initial` is often the wrong choice for a reset. The initial value of `display`
is `inline`, while the browser's style sheet makes a `div` a `block`[^revert].
So `display: initial` turns a `div` inline, and `display: revert` brings back
the block.

`revert-rule` is new. As of December 2026 it is in Chrome 148, Firefox 150, and
Safari 27, and it became available in all three in September 2026[^status].

### Custom properties

A _custom property_ is a property whose name starts with `--`. You read it with
`var()`. It goes through the cascade like any other property, and it
inherits[^vars].

```css
:root {
  --brand: rebeccapurple;
}
.promo {
  --brand: darkgreen;
}
.save {
  background: var(--brand, navy);
}
```

A `.save` button inside `.promo` is dark green. The `var()` is replaced at
computed-value time, using the value of `--brand` on the element that reads
it[^vars]. The fallback `navy` is used only when `--brand` has no value at all,
for example because nothing set it[^vars].

That late replacement has two consequences.

The first concerns failure. A normal typo such as `color: gren` is dropped at
parse time, and an earlier declaration still applies. A `var()` value cannot be
checked so early. If it turns out to be invalid, the property behaves as
`unset`, and the earlier declaration does **not** come back[^values].

A rule for `.save` says `background-color: navy` and then
`background-color: var(--brand)`, while `--brand` holds `12px` by mistake. The
second line wins by order, so navy is out. Only then does the browser find that
`12px` is not a color, and the button ends up transparent. A fallback inside
`var()` would not help, because `--brand` does have a value.

The second concerns derived values. A custom property's own `var()` references
are resolved on the element that declares it, and children inherit the
result[^vars]. Suppose `:root` declares
`--hover: color-mix(in srgb, var(--brand), black)`. Overriding `--brand` on
`.promo` leaves `--hover` based on purple, so declare `--hover` where `--brand`
changes.

An `@property` rule _registers_ a custom property with a type, an initial value,
and a choice of whether it inherits[^property].

```css
@property --brand {
  syntax: "<color>";
  inherits: true;
  initial-value: rebeccapurple;
}
```

The browser now checks the value against the type at computed-value time[^api].
It discards a bad value in favor of the inherited or initial one, so nonsense
never reaches `background`. A typed property can also animate smoothly, while an
unregistered one flips between values[^vars]. All three engines have had
`@property` since July 2024[^status].

## Trade-offs

You can control conflicts in several ways, and each has a price.

| Approach                       | What it gives                        | What it costs                                                 |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------- |
| Low, flat specificity by habit | Order decides, and it is predictable | Every author must keep the habit                              |
| Layers                         | Rank set once, selectors stay short  | Unlayered rules beat everything, and `!important` flips       |
| `@scope`                       | Styles stay in one subtree           | Newer support, and inheritance still leaks                    |
| `!important`                   | Beats normal declarations at once    | Only a stronger `!important` or a transition beats it         |
| `style` attribute              | Beats the page's normal rules        | It holds declarations only, so no `:hover` or `@media`[^attr] |

Layers and specificity answer different questions. A layer says which _source_
should win, such as your components over a library. Specificity says which
_pattern_ is narrower inside one source. Using specificity to rank sources is
what produces selectors that grow with every override.

Keep `!important` for declarations that must survive any normal override, such
as `[hidden] { display: none !important }`. To avoid conflicts altogether,
naming conventions and build tools give each component
[unique class names](./organizing-styles.md#scoping-by-a-tool).

## In practice

Developer tools show the result of the sort, so read them before you edit.

1. Select the element. In the Styles panel, find the property. Overridden
   declarations are struck through[^chrome][^firefox].
2. Find the winner. Chrome's Computed panel lists the winning declaration
   first[^chrome]. Firefox has a filter icon beside an overridden declaration
   that shows every rule setting that property[^firefox].
3. Walk the steps in order. Check for `!important`, then the `style` attribute,
   then the layer. In Chrome, clicking a layer name shows the layer
   order[^chrome].
4. Only then compare specificity. Chrome shows it when you hover over a
   selector[^chrome].
5. If your rule is not listed at all, the selector did not match, the file did
   not load, or a condition such as `@media` was false. A declaration marked as
   invalid was dropped before the cascade.

A shorthand can also override part of your rule, because `background` sets
several properties at once[^chrome]. For browser defaults in Firefox, turn on
"Show Browser Styles" in the inspector settings[^firefox].

## Worked example

**The situation.** A team embeds a third-party date picker. These are givens of
the exercise, not a real library. Its style sheet, `picker.css`, holds two
rules:

```css
.picker .day.selected {
  background: #06c;
  color: white;
}
.picker .day {
  border-radius: 0 !important;
}
```

The team wants the selected day in the brand color and rounded corners on every
day. Its first attempt is one rule,
`.day-selected { border-radius: 4px; background: rebeccapurple }`, on a class it
adds to the selected day. Neither declaration has any effect.

**Step 1 — Name the step that decided.** Both sides are author styles without
layers. For `background`, the library's `(0,3,0)` beats a single class at
`(0,1,0)`. For `border-radius`, the library wins earlier, at importance.

**Step 2 — Rank the sources, not the selectors.** A longer selector or
`!important` would work today and start a contest. Instead, declare the order
and import the library into its own layer:

```css
@layer overrides, vendor, components;
@import url("picker.css") layer(vendor);

@layer components {
  .day-selected {
    background: var(--brand, rebeccapurple);
  }
}
```

Now `.day-selected` at `(0,1,0)` beats the library's `(0,3,0)`, because
`components` ranks above `vendor`.

**Step 3 — Handle the important declaration.** The corners are still square. The
library's important rule sits in `vendor`, and it beats any important rule in a
later layer. The override must go in an **earlier** layer, which is why
`overrides` comes first:

```css
@layer overrides {
  .day {
    border-radius: 4px !important;
  }
}
```

```mermaid
flowchart TD
    accTitle: Layer strength in the date picker example
    accDescr: Components is above vendor, which is above overrides. Normal declarations get stronger going up, and important declarations get stronger going down.
    C[components: strongest normal] --- V[vendor]
    V --- O[overrides: strongest important]
```

_Figure: One layer statement gives two orders, and the important one runs
backward._

**Step 4 — Make the
[theme value](../frontend-in-practice/design-systems.md#theming) safe.** Someone
later sets `--brand: purpel`. Without registration, `background` becomes
`unset`, which is transparent, and the white day number disappears on a light
page. Register `--brand` with `syntax: "<color>"`, as shown under
[Custom properties](#custom-properties). A bad value now gives way to a real
color.

**Step 5 — Check what the layers changed.** Every unlayered rule on the site now
beats the library. A global `button { background: none }` would erase the
selected day if days are buttons, although it is only `(0,0,1)`. Move such
element rules into a layer that the statement names before `vendor`. An
unlayered `outline: none` can also remove a layered focus outline, so tab
through the picker and check that
[focus is visible](../accessibility-and-languages/keyboard-and-focus.md#showing-where-you-are).

**The result.** Two single-class rules override the library, and the next one
needs no stronger selector. The class names stay the library's private detail,
so check the picker by eye after each upgrade.

## In an interview

**Bring it up when** the question is about a style that does not apply, a design
for shared styles across teams, or theming a third-party component.

**Say it in one breath:** "The cascade compares origin and importance, context,
the style attribute, layers, specificity, scope proximity, and order. The first
difference wins. So I rank sources with layers and keep specificity low."

**Then name the cost.** Unlayered styles beat all layers. Important declarations
reverse the layer order, and old browsers ignore `@scope`.

**Expect these follow-ups:**

- Why does `!important` in an early layer beat `!important` in a later one?
- What is the specificity of `:is(#a, .b) p`, and of the same with `:where()`?
- How do `unset` and `revert` differ on a `div`'s `display`?
- Why did changing a variable on a child not update a value derived from it?

## Self-check

<details>
<summary><code>@layer a, b;</code> and layer <code>a</code> has <code>#x { color: red }</code>, layer <code>b</code> has <code>p { color: blue }</code>. What color is <code>&lt;p id="x"&gt;</code>? What if both are <code>!important</code>?</summary>

Blue, because layer `b` ranks above `a` and specificity is never compared. With
both important the order reverses, so layer `a` wins and the text is red.

</details>

<details>
<summary>What is the specificity of <code>ul:where(.menu) li:not(.off, #x)</code>?</summary>

`(1,0,2)`. `ul` and `li` give two element selectors. `:where()` adds zero, and
`:not()` counts as its strongest argument, `#x`.

</details>

<details>
<summary>A rule sets <code>color: var(--c)</code> after an earlier <code>color: red</code>. <code>--c</code> holds <code>12px</code>. What color appears?</summary>

The inherited color, not red. The `var()` declaration wins the cascade, then
turns out to be invalid at computed-value time and behaves as `unset`.

</details>

## Related

- [From HTML to Pixels](../browser/html-to-pixels.md) — where style computation
  sits between parsing and layout.
- [Organizing Styles](./organizing-styles.md) — team-level ways to keep the
  cascade predictable or to avoid it.
- [Responsive Design](./responsive-design.md) — conditions that switch rules.

## Sources

[^c5]:
    CSS Working Group. "CSS Cascading and Inheritance Module Level 5." Editor's
    Draft, 2026. <https://drafts.csswg.org/css-cascade-5/>

[^c6]:
    CSS Working Group. "CSS Cascading and Inheritance Module Level 6." Editor's
    Draft, 2026. <https://drafts.csswg.org/css-cascade-6/>

[^attr]:
    CSS Working Group. "CSS Style Attributes." W3C Recommendation, 2013.
    <https://www.w3.org/TR/css-style-attr/>

[^sel]:
    CSS Working Group. "Selectors Level 4." Editor's Draft, 2026.
    <https://drafts.csswg.org/selectors-4/>

[^nest]:
    CSS Working Group. "CSS Nesting Module Level 1." Editor's Draft, 2026.
    <https://drafts.csswg.org/css-nesting-1/>

[^vars]:
    CSS Working Group. "CSS Custom Properties for Cascading Variables Module
    Level 1." Editor's Draft, 2026. <https://drafts.csswg.org/css-variables/>

[^values]:
    CSS Working Group. "CSS Values and Units Module Level 5." Editor's
    Draft, 2026. <https://drafts.csswg.org/css-values-5/>

[^api]:
    CSS Houdini Task Force. "CSS Properties and Values API Level 1." Editor's
    Draft, 2026. <https://drafts.css-houdini.org/css-properties-values-api/>

[^property]:
    MDN. "@property CSS at-rule." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@property>

[^scope]:
    MDN. "@scope CSS at-rule." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@scope>

[^inherit]:
    MDN. "Inheritance." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Cascade/Inheritance>

[^revert]:
    MDN. "revert CSS keyword." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/revert>

[^status]:
    W3C WebDX Community Group. "Web Platform Status": cascade layers, nesting,
    `@scope`, registered custom properties, and `revert-rule`. Accessed
    December 2026. <https://webstatus.dev/features/scope>,
    <https://webstatus.dev/features/revert-rule>,
    <https://webstatus.dev/features/registered-custom-properties>,
    <https://webstatus.dev/features/nesting>,
    <https://webstatus.dev/features/cascade-layers>

[^chrome]:
    Chrome DevTools documentation. "CSS features reference" and "Find invalid,
    overridden, inactive, and other CSS." Accessed December 2026.
    <https://developer.chrome.com/docs/devtools/css/reference>,
    <https://developer.chrome.com/docs/devtools/css/issues>

[^firefox]:
    Firefox DevTools documentation. "Examine and edit CSS." Accessed
    December 2026.
    <https://firefox-source-docs.mozilla.org/devtools-user/page_inspector/how_to/examine_and_edit_css/index.html>
