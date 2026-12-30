---
title: Organizing Styles
summary:
  CSS has one global namespace, so stylesheets grow and nobody dares delete.
  Naming, scoping tools, CSS-in-JS and utility classes each fix that at a
  different cost.
type: concept
status: reviewed
tags: [frontend, css, performance, code-design]
last-verified: 2026-12-30
aliases: [CSS architecture, styling approaches]
terms:
  BEM: "#naming-conventions"
  CSS Modules: "#scoping-by-a-tool"
  CSS-in-JS: "#styles-in-javascript"
  Utility-first CSS: "#utility-classes"
  Atomic CSS: "#utility-classes"
  Dead CSS: "#deleting-with-confidence"
requires:
  - ./css-cascade.md
---

# Organizing Styles

## TL;DR

- Every CSS rule can match any element on the page. Because nobody can easily
  prove that a rule is unused, stylesheets tend to only grow.
- Each approach decides who keeps styles apart. It can be people with a naming
  rule, a build tool, or a library that runs in the page. Utility classes avoid
  the question with a fixed set of one-purpose classes.
- Ask what the browser finally receives. It can be a CSS file, `<style>` tags
  written by JavaScript, or short class names repeated through the HTML.
- Runtime CSS-in-JS costs work during rendering, and server rendering with
  streaming made it harder. React recommends static CSS files instead.
- No approach wins everywhere. Choose by how the team shares components, how the
  app renders, and what you can delete safely a year later.

## Why it matters

A _stylesheet_ is a list of rules. Each rule has a _selector_, which says which
elements it applies to, and some _declarations_ such as `color: red`. The
browser applies every rule whose selector matches, wherever the rule came from.
There are no modules and no imports that limit where a rule reaches.

Suppose you write `.title { font-size: 2rem }` for a product page. A colleague
later uses the class `title` in a dialog and gets your font size. Another one
"fixes" the dialog with a stronger selector. The browser settles such conflicts
with [the cascade](./css-cascade.md), so each fix tends to be stronger or later
than the one before.

Deleting is the harder half. In most code you can search for the callers of a
function. A CSS rule has no callers: it matches elements while the page runs,
and a class name can be assembled from pieces of text. So the safe choice is to
leave old rules alone and add new ones.

Facebook reported this at a large scale. Its old home page loaded more than 400
KB of compressed CSS (2 MB uncompressed), and only 10 percent was used for the
first render. The engineers wrote that the CSS grew over time and rarely
decreased[^meta]. Those bytes matter because the browser normally
[waits for CSS before it paints](../browser/html-to-pixels.md#what-blocks-the-first-paint).

## How it works

Every approach below answers two questions. How do two components avoid each
other's styles? And what does the browser receive at the end?

```mermaid
flowchart TD
    accTitle: From style source to the browser
    accDescr: Plain CSS is served as it is, a build step turns other sources into a CSS file, and runtime CSS-in-JS ships styles inside JavaScript that inserts rules while the page runs.
    B[Plain CSS or<br/>a build step] --> F[CSS file]
    R[Runtime<br/>CSS-in-JS] --> J[JavaScript file]
    J --> I[Inserts rules<br/>while running]
    F --> E[Browser style engine]
    I --> E
```

_Figure: The browser's style engine only ever sees CSS rules. The approaches
differ in when and where those rules are made._

### One global namespace

All class names on a page share one _namespace_, which means that one name means
one thing everywhere. Selectors also reach by structure. `.sidebar a` styles
every link inside the sidebar, including links in a component that somebody else
puts there next year.

This is a feature for base styles, such as fonts and link colors, because you
write them once. It is a risk for components, which are reusable pieces of
interface such as a button or a card. They need to look the same wherever you
place them.

### Naming conventions

The first answer is discipline. You agree on a naming rule that makes a clash
unlikely, and keep selectors to a single class.

_BEM_ (Block, Element, Modifier) is a well-known rule. A _block_ is a standalone
component, an _element_ is a part of it, and a _modifier_ is a variant. The
block's name is the namespace for the other two. The methodology's standard form
is `block__element_modifier_value`, and it also documents a common variant that
writes the modifier after `--`[^bem].

```css
.menu {
}
.menu__item {
}
.menu__item_selected {
}
```

The browser receives exactly what you wrote. There is no build step, and anyone
can read a class name in developer tools and find its owner. The cost is that a
person has to follow the rule every time. A _linter_, a program that checks
source files for rule breaks, can help. Stylelint's `selector-class-pattern`
rule rejects class names that do not match a pattern you give it[^lint].

### Scoping by a tool

The second answer lets a program make names unique. With _CSS Modules_, you
write an ordinary CSS file per component. A build tool renames each class so
that it includes a unique hash. It also gives your code a table from your name
to the new one[^modules].

```ts
// card.module.css holds: .title { font-weight: 700; }
import styles from "./card.module.css";

const heading = document.createElement("h2");
heading.className = styles.title; // a generated name, unique to this file
```

The browser receives a normal CSS file with names like `8h19c6_logo`[^modules].
Two files can both say `.title` and never meet. Because the CSS is reached
through an import, deleting a component also points you at its stylesheet.

The scoping is by name only. Inherited properties such as `color` still flow
down from parents, and a global rule such as `h2 { margin: 0 }` still matches.
The heading above would lose its margin, however unique its class is.

### Styles in JavaScript

_CSS-in-JS_ means writing styles in JavaScript or TypeScript, next to the
component. The name covers two mechanisms that behave very differently, so say
which one you mean. One question separates them: is the CSS text made while the
app runs, or during the build?

**Runtime CSS-in-JS** ships a library to the browser. When a component renders,
the library turns its style object or string into CSS text. It then makes a
class name and inserts the rule into a `<style>` tag. styled-components and
Emotion are well-known examples[^magura]. Styles can read any variable in the
program, which is convenient.

The cost lands during rendering. Sebastian Markbåge of the React team explained
in 2021 that adding a rule makes the browser check the rules against the page
again. If the library inserts rules while a component renders, a renderer that
pauses between components could trigger that on every frame[^react18]. React's
documentation still recommends against inserting `<style>` tags at run time,
because it forces style recalculation far more often[^insertion].

One measurement shows the size it can reach. In 2022 an Emotion maintainer
rewrote one list view from Emotion to Sass Modules, which are compiled to plain
CSS during the build. The average render time fell from 54.3 ms to 27.7 ms, for
20 rows on an M1 Max processor. He noted that his code did the style conversion
inside render, and that other code might gain much less[^magura].

**[Server rendering](../rendering-and-architecture/where-to-render.md#rendering-on-each-request)**
made this harder. A server that renders the HTML must also send the matching
CSS, or the page appears unstyled. When the server renders everything first, the
library can collect the rules and put them in the page's head. A
[_streaming_ server](../rendering-and-architecture/streaming-and-server-components.md#sending-html-in-pieces)
sends HTML in pieces as it renders, so the full list of rules does not exist
yet. An article goes out first, and its comments render a second later. The
page's head has already left, without any rule for a comment. If the comments
followed alone, the reader would see them unstyled. So the library has to inject
each new batch of rules into the stream, ahead of the HTML that needs
them[^react18].

React's _server components_, which run only on the server, added another limit.
A component there cannot use React's context feature, which styled-components
relies on. In March 2025 its maintainer put the project in maintenance mode. He
gave several reasons, including that limit and a shift in popularity. He also
wrote that he would not recommend it or most other CSS-in-JS for new
projects[^sc2025]. The project kept shipping. In April 2026 he reported that
releases made under maintenance brought better server component support and
large speed gains[^sc2026]. So the library is not abandoned, but a runtime setup
still needs work that a static file never needs.

**Build-time CSS-in-JS** keeps the authoring style and drops the runtime. A
compiler reads the style objects during the build and writes CSS files. A value
that is known only in the browser cannot be written into a file in advance. It
is set on the element instead, often as a
[custom property](./css-cascade.md#custom-properties), which is a CSS variable.
Facebook's 2020 rebuild uses this design: its authors write styles in
JavaScript, and a build tool splits them into
[CSS bundles](../web-performance/bundling-and-code-splitting.md#chunks-and-caching)[^meta].
React's preferred setup is the same shape, with static stylesheets for fixed
values and inline styles for dynamic ones[^react18].

### Utility classes

_Utility-first CSS_ turns the model around. You do not write a class per
component. You use many small classes that each do one thing, and combine them
in the markup. Tailwind CSS is the best-known example (version 4.3 as of
December 2026)[^twutil].

```html
<button class="flex items-center gap-2 rounded px-4 py-2" type="button">
  Save
</button>
```

A build tool produces CSS only for the class names it finds in your source
files[^twdetect]. _Atomic CSS_ is the same output produced another way: you
write styles per component, and a compiler splits them into one class per
declaration. Facebook generates atomic CSS from its JavaScript styles[^meta].

Either way, the browser receives a shared stylesheet where each small rule
appears once, plus longer class lists in the HTML. A thousand components that
all say `display: flex` share one rule. So the stylesheet grows with the number
of distinct declarations, not with the number of components.

Meta reported that its rebuilt Facebook home page downloads less than 20 percent
of the CSS that the old one did[^meta]. The post does not say whether it counted
compressed bytes. It was also a complete rewrite, and only 10 percent of the old
CSS was used for the first render. So part of the saving may have other causes
than atomic classes. The post says too that atomic CSS grows along a logarithmic
curve, but it shows no data for the curve.

The curve depends on reuse. If every component brings its own widths and
offsets, each one adds new rules and the stylesheet keeps growing in a straight
line. A script for this entry shows the difference for generated components with
8 declarations each, 2 of them unique:

```chart
type: bar
title: Bytes of CSS as an app gains components
subtitle: Generated components, 6 shared and 2 unique declarations each, before compression
unit: "B"
labels: ["10 components", "50 components", "200 components", "1,000 components"]
series:
  - name: One rule per component
    values: [1239, 6269, 25395, 128235]
  - name: Atomic classes
    values: [1039, 2702, 8702, 42246]
source: Script, `scripts/experiments/organizing-styles.ts`.
```

_Figure: Atomic CSS saves little in a small app, and more as shared declarations
repeat. Its unique declarations still add up._

With 10 components, atomic classes save 200 of 1,239 bytes, or 16 percent. With
200 they save 66 percent, and with 1,000 they save 67 percent. The saving hardly
improves after 200, because the shared declarations are all in the file. From
there on, a new component adds its 2 unique rules to the atomic file, and all 8
declarations to the other one.

CSS is only part of the bill, because the class lists moved into the HTML.
Operate the figure to see both sides.

```figure
name: style-bytes
alt:
  Three bars compare the bytes sent by per-component rules, atomic classes and
  runtime CSS-in-JS, split into CSS, HTML class attributes and JavaScript style
  text, for a chosen number of generated components.
guide:
  - "**components** is how many different components the app has. Each one has 8
    declarations."
  - "**own of 8** is how many of those 8 no other component uses, such as a
    special width."
  - "**copies** is how often each component appears on the page, like rows in a
    list."
  - "**The solid segments** are CSS first, then class attributes in the HTML. The
    outlined segment is style text inside JavaScript."
  - "**strings** picks whose generated text for the second component appears in
    the box below."
  - "The counts are bytes before compression, from made-up components. Class
    names are as short as possible, so real tools often send more. Library code
    and the rest of the page are left out. The CSS-in-JS row models a
    server-rendered page, so its rules arrive twice."
  - "Try 200 components with 2 own, then set copies to 50. The atomic bar turns
    from the shortest into the longest, because class lists repeat in every
    copy."
```

_Figure: Atomic CSS trades stylesheet bytes for HTML bytes, so the winner
depends on reuse and on how often each component repeats._

It opens with 200 components, 2 own declarations, and one copy. The atomic
stylesheet is 25,395 − 8,702 = 16,693 bytes smaller. Its class attributes take
7,152 bytes instead of 2,364, so every copy of the page's components costs 4,788
bytes more. The control jumps from 1 copy to 10, but the turning point follows
from the sum. Three copies cost 3 × 4,788 = 14,364 bytes, so atomic is still
ahead. A fourth makes that 19,152, which is more than the saving.

Compression changes the picture again. Servers normally
[compress](../../system-design/networking-and-security/compression.md) text, and
repeated class lists compress well. The worked example below shows the
compressed numbers.

### Deleting with confidence

_Dead CSS_ is CSS that ships but styles nothing. An approach helps you delete it
when it ties each style to something a tool can follow.

| Approach            | What you delete to remove a style           | What can still hide                        |
| ------------------- | ------------------------------------------- | ------------------------------------------ |
| Global CSS with BEM | The rule, after searching for the name      | Names built from strings                   |
| CSS Modules         | The component and its file                  | Unused classes inside a file you keep      |
| CSS-in-JS           | The component                               | Style objects that are exported and shared |
| Utilities           | The markup, and the build drops unused ones | Names the scanner sees in any text         |

The utility row has a sharp edge. Tailwind reads source files as plain text and
does not run them, so a class name built as `` `text-${color}-600` `` is never
generated. An error label that asks for red this way has the class name in its
HTML. If no source file spells out that name, there is no rule for it, and the
text does not turn red. Write whole class names and choose between
them[^twdetect].

Recording which rules a page visit used helps less than it seems. The recording
covers only the screens, sizes and states that somebody visited, so an error
message that never appeared looks dead. Prefer a structure where the import
graph or the markup proves the answer.

## Trade-offs

| Approach             | Who prevents clashes   | Browser receives                | Run-time cost            | Main price                          |
| -------------------- | ---------------------- | ------------------------------- | ------------------------ | ----------------------------------- |
| Naming conventions   | People, plus a linter  | Your CSS file                   | None added               | Discipline, and hard deletion       |
| CSS Modules          | A build tool           | CSS files with renamed classes  | None added               | A build step                        |
| Build-time CSS-in-JS | A compiler             | CSS files, often atomic         | Little or none           | A compiler and its limits on syntax |
| Runtime CSS-in-JS    | A library in the page  | JavaScript that inserts rules   | Work during rendering    | Speed, and server rendering setup   |
| Utilities            | A fixed set of classes | One small shared CSS file       | None added               | Long class lists in markup          |
| Shadow DOM           | The browser            | Styles attached to each subtree | Depends on how you share | Outside rules stop at the boundary  |

**The case for utilities** comes from their authors at Tailwind Labs. You invent
no class names, a change to one element cannot break another, and the CSS no
longer grows in step with each new feature[^twutil].

**The case against** is about the markup. Scott Boyle of the consultancy
Measured argued in 2025 that long class lists get harder to read and maintain.
He added that raw style classes can lose the design intent that a good name
carries. He still wrote that utilities can work well for small and medium
projects where speed and cost matter most[^measured]. Tailwind's own
documentation admits that patterns repeat, and advises putting them in a
component or template[^twutil]. Both positions are experience and opinion.
Neither side cites a controlled study of which one costs less to maintain.

**[Shadow DOM](../components-and-state/component-design.md#web-components)** is
the browser's own boundary. It is a private subtree attached to an element,
often used by custom HTML elements. Page styles do not match the elements inside
it, and its styles stay inside. One stylesheet object can be shared by many such
subtrees, and the browser parses it once[^shadow]. A component can open chosen
inner elements to page styles with `::part()`[^part]. The boundary blocks
selectors, not inheritance. Text direction, for example, still inherits from
outside[^shadow]. [Custom properties](./css-cascade.md#custom-properties)
inherit too, so they are a common way to theme such a component.

**Native layers and scope** solve part of the problem with no tool at all.
[Cascade layers](./css-cascade.md#layers) let you declare that component rules
beat base rules, whatever their [specificity](./css-cascade.md#specificity). The
[`@scope` rule](./css-cascade.md#scope-and-nesting) limits selectors to a
subtree. Full support is counted from Chromium 143 and Firefox 146 in December
2025, and Safari 26.4 in March 2026[^scope], so check which browsers you still
support. Neither feature renames classes, so two files that both say `.title`
still collide unless a scope separates them.

## Worked example

**The situation.** A web app has 200 components, styled with runtime CSS-in-JS.
The server renders each page, and the team wants to turn on streaming. A page
uses each component once, or ten times in a long list. Each component has 8
declarations, of which 2 are its own. These are givens of the exercise, not
measurements of a real app.

**Step 1 — Name the problem.** Streaming needs rules injected into the stream as
they appear[^react18], and the library also adds work while components render.
The goal is styles that are a plain file before the first request.

**Step 2 — Count what ships now and what could ship.** The script generates the
strings for each option and compresses each one with gzip:

| Option              | Raw bytes, 1 copy | gzip, 1 copy | Raw bytes, 10 copies | gzip, 10 copies |
| ------------------- | ----------------- | ------------ | -------------------- | --------------- |
| Runtime CSS-in-JS   | 53,354            | 5,413        | 74,630               | 5,427           |
| Per-component rules | 27,759            | 2,891        | 49,035               | 2,905           |
| Atomic classes      | 15,854            | 3,907        | 80,222               | 4,599           |

In this model the runtime option carries the styles twice, once in the server's
HTML and once in JavaScript. Both static options remove that copy. Between them,
atomic wins on raw bytes with one copy and loses with ten. After gzip it loses
both times, although the two CSS files compress to almost the same size (2,389
and 2,469 bytes).

**Step 3 — Read the numbers with care.** The components are generated, so they
are very regular and gzip likes them. The script also compresses class
attributes without the HTML around them. With no unique declarations at all,
atomic wins clearly: 768 bytes against 1,773 after gzip. With 8 of 8 unique it
loses clearly: 11,647 against 5,230.

The class names are also as short as possible. Real tools often generate longer
ones, and utility names such as `justify-between` or `items-center` are longer
still. Longer names cost the atomic option more, because each element carries
eight of them. The model also ignores caching. A browser can reuse a CSS file on
the next page, while class lists arrive again with each new HTML page. Measure
your own build before you decide.

**Step 4 — Choose.** After gzip, the byte gap between the static options is
under 2 KB here, so it should not decide. The team's components live in one
repository, and its developers know CSS. It picks CSS Modules, because each
style block moves into a file with little rewriting. A team with many product
groups that keeps inventing one-off spacing values has a good reason to pick
utilities. A preset scale is the easy choice there. Tailwind also accepts
arbitrary values, so the team would need a lint rule against them[^measured].

**Step 5 — Handle dynamic values.** A progress bar's width is known only in the
browser. Keep one static rule and set a custom property from code:

```ts
// card.module.css: .fill { inline-size: var(--progress, 0%); }
const percent = 40; // from the upload, for example
const fill = document.querySelector<HTMLElement>("[data-fill]")!;
fill.style.setProperty("--progress", `${percent}%`);
```

The bar is decoration here, so the real value belongs in a `<progress>` element
or text that assistive technology can read.

**Step 6 — Migrate one component at a time.** Old and new styles will coexist
for weeks. A rule outside any layer beats every layered rule for normal
declarations, and the old library's rules are
[unlayered](./css-cascade.md#layers) unless you configure it. So keep new
component rules unlayered too. Put only resets and base styles in a low layer.
Never let both systems style the same element. Add a lint check that blocks new
imports of the old library.

**What this did not solve.** Modules do not remove an unused class inside a file
that stays, and they do nothing about inconsistent colors. The second problem
belongs to [_design tokens_](../frontend-in-practice/design-systems.md#tokens),
the named design values that a team shares. The result is one static stylesheet
per route or component group, which a streaming server can link before any HTML
needs it.

## In an interview

**Bring it up when** you design a frontend that many people will change, or when
you choose between server and browser rendering.

**Say it in one breath:** "CSS is global, so the real choice is who keeps styles
apart. It can be a convention, a build tool, a runtime library or a set of
utility classes. I prefer styles that compile to static files, because they
cache well and work with streaming. Then I pick scoped files or utilities by how
the team shares components."

**Then name the cost.** Scoped files keep growing with each component. Utilities
and atomic CSS move bytes into the HTML, and utilities also make you read the
styling there.

**Expect these follow-ups:**

- Why does runtime CSS-in-JS struggle with streaming server rendering?
- How would you find and remove unused CSS in a five-year-old app?
- A library's button ignores your override. What do you check? (Specificity,
  order, layers and shadow boundaries.)
- How do you theme components in each approach?

## Self-check

<details>
<summary>Why do stylesheets tend to grow and not shrink?</summary>

A rule can match any element at run time, and nothing lists its users. Class
names may be built from strings. So deleting is risky and adding is safe, unless
the styles are tied to something a tool can follow, such as an import.

</details>

<details>
<summary>What does the browser receive with CSS Modules, and what with runtime CSS-in-JS?</summary>

With CSS Modules it receives ordinary CSS files with renamed classes, plus a
small name table in the JavaScript. With runtime CSS-in-JS it receives
JavaScript that builds CSS text and inserts rules while components render.

</details>

<details>
<summary>Why does atomic CSS not always send fewer bytes?</summary>

The stylesheet shrinks only when declarations repeat across components. Each
element also needs a longer class list, which repeats with every copy.
Compression reduces that repetition, so measure the real output.

</details>

<details>
<summary>What does a shadow boundary stop, and what does it let through?</summary>

It stops ordinary selectors from matching across it in both directions, apart
from a few made for the purpose, such as `::part()`. Inherited properties and
custom properties still flow from the parent into the subtree.

</details>

## Related

- [The Cascade](./css-cascade.md) — the rules that decide conflicts, which every
  approach here tries to avoid or control.
- [Responsive Design](./responsive-design.md) — the media and container queries
  that your chosen approach has to express.
- [Flexbox and Grid](./flexbox-and-grid.md) — the layout declarations that fill
  most component styles.
- [From HTML to Pixels](../browser/html-to-pixels.md) — why CSS bytes delay the
  first paint.
- [Compression](../../system-design/networking-and-security/compression.md) —
  why repeated class lists cost less than they look.
- [Coupling and Cohesion](../../software-engineering/code-design/coupling-and-cohesion.md)
  — the general form of the global namespace problem.
- [Technical Debt](../../software-engineering/code-design/technical-debt.md) —
  how to weigh a migration away from an old styling setup.

## Sources

[^meta]:
    Ashley Watkins, Royi Hagigi. "Rebuilding our tech stack for the new
    Facebook.com." Engineering at Meta, 2020.
    <https://engineering.fb.com/2020/05/08/web/facebook-redesign>

[^bem]:
    Yandex and BEM contributors. "Naming convention." BEM methodology
    documentation. Accessed December 2026.
    <https://en.bem.info/methodology/naming-convention/>

[^lint]:
    Stylelint. "selector-class-pattern." Rule documentation. Accessed
    December 2026.
    <https://stylelint.io/user-guide/rules/selector-class-pattern>

[^modules]:
    Lightning CSS. "CSS modules." Documentation. Accessed December 2026.
    <https://lightningcss.dev/css-modules.html>

[^magura]:
    Sam Magura. "Why We're Breaking Up with CSS-in-JS." DEV Community, 2022.
    <https://dev.to/srmagura/why-were-breaking-up-wiht-css-in-js-4g9b>

[^react18]:
    Sebastian Markbåge. "Library Upgrade Guide: `<style>`." React 18 Working
    Group, discussion 110, 2021.
    <https://github.com/reactwg/react-18/discussions/110>

[^insertion]:
    React. "useInsertionEffect." Reference documentation. Accessed
    December 2026. <https://react.dev/reference/react/useInsertionEffect>

[^sc2025]:
    Evan Jacobs. "Thank you." styled-components on Open Collective, 2025.
    <https://opencollective.com/styled-components/updates/thank-you>

[^sc2026]:
    Evan Jacobs. "Celebrating a Decade of styled-components." styled-components
    blog, 2026.
    <https://styled-components.com/blog/celebrating-a-decade-of-styled-components>

[^twutil]:
    Tailwind Labs. "Styling with utility classes." Tailwind CSS v4.3
    documentation. Accessed December 2026.
    <https://tailwindcss.com/docs/styling-with-utility-classes>

[^twdetect]:
    Tailwind Labs. "Detecting classes in source files." Tailwind CSS v4.3
    documentation. Accessed December 2026.
    <https://tailwindcss.com/docs/detecting-classes-in-source-files>

[^measured]:
    Scott Boyle. "Understanding the trade-offs of using Tailwind CSS."
    Measured, 2025. <https://measured.co/blog/tailwind-trade-offs>

[^shadow]:
    MDN Web Docs. "Using shadow DOM." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM>

[^part]:
    MDN Web Docs. "::part() CSS pseudo-element." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/::part>

[^scope]:
    Web Platform Status. "@scope." Feature data. Accessed December 2026.
    <https://webstatus.dev/features/scope>
