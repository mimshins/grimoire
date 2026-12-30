---
title: Design Systems
summary:
  Shared decisions, components, and rules that let many teams build one
  interface, and the work of changing them without breaking those teams.
type: concept
status: reviewed
tags: [frontend, design-systems, css, accessibility]
last-verified: 2026-12-30
aliases: [component library, design system]
terms:
  Design token: "#tokens"
  Semantic token: "#tokens"
  Theme (UI): "#theming"
  Deprecation (design system): "#changing-it-without-breaking-everyone"
requires:
  - ../components-and-state/component-design.md
---

# Design Systems

## TL;DR

- A _design system_ is a shared set of design values, components, and rules,
  plus the people who change them. The component library is one part.
- Store values as **tokens** in levels. _Primitive_ tokens name raw values,
  _semantic_ tokens name a job, and _component_ tokens name one part of one
  component. A dark theme shows whether the levels are right.
- Contrast belongs to a **pair** of colors, so check every pair in every theme.
- A component can bring keyboard and screen reader behavior. The team that uses
  it still writes the labels and tests the page.
- The hard part is **change**: versions, deprecations, automated rewrites, and
  someone paid to do them. Published time savings come from small studies.

## Why it matters

One team with one product keeps its interface consistent by talking. The second
and third teams cannot, so each one builds its own button. The copies drift in
color, spacing, and keyboard behavior. Then a customer reports that she cannot
see which button has the keyboard focus. Ines fixes it in the shop. If the
buttons on the account pages and the help site have the same fault, each needs
its own fix. A rebrand has the same problem, since it means finding every copy.

The problem grows with the number of places that repeat a decision. The sizes
below are a rule of thumb from reasoning, not a measured threshold.

| Situation                          | What starts to hurt                  | Smallest thing that helps           |
| ---------------------------------- | ------------------------------------ | ----------------------------------- |
| One team, one product              | Repeated values in stylesheets       | Named values and a component folder |
| Several teams, one framework       | Copies of the same component         | A shared library with an owner      |
| Light and dark, or several brands  | Every component hard-codes its color | Tokens in levels                    |
| Several frameworks or platforms    | One component written many times     | Shared tokens, shared behavior      |
| Teams you cannot ask to move today | Old and new versions live together   | Versions, deprecations, codemods    |

A system also costs something, because somebody has to document, test, and
support it. In one study, researchers interviewed nine leaders of well-known
design systems. Six named the balance between standards and customization as a
challenge[^lamine].

## How it works

### More than a set of components

A _component library_ is code you can import. A _design system_ is the library
together with what a team needs to use it the same way:

- **Tokens**, the named design values.
- **Components** and larger patterns, such as how a
  [form reports errors](../components-and-state/forms.md#errors-people-can-fix).
- **Documentation**: when to use each component, its states and keyboard
  behavior, and what remains your job.
- **A process** for proposing, changing, and retiring things.

Treat the documentation as a product with its own users. A developer who cannot
find how to do something will write a local copy, so a missing page costs you
adoption. An analysis of 4,714 issues from 41 open-source design systems counted
321 about documentation. Component behavior drew far more, with 2,015[^lamine].

### Tokens

A _design token_ is a design value with a name, such as a color, a spacing step,
or a duration. The name lets you change the value in one place. Most systems
arrange tokens in levels:

| Level                  | Names           | Example             | Who reads it               |
| ---------------------- | --------------- | ------------------- | -------------------------- |
| _Primitive_ (or base)  | A raw value     | `color.blue.600`    | Other tokens only          |
| _Semantic_             | A job in the UI | `color.action`      | Components and page styles |
| _Component_ (optional) | One part of one | `button.background` | That component's styles    |

A **semantic token** says what a color is for, so its value can differ by theme
while the name stays. GitHub's Primer system calls the levels base, functional,
and component or pattern. Its base colors ignore color modes and are never to be
used directly. Its functional and component colors follow the mode, and it
prefers functional ones[^primer].

```mermaid
flowchart TD
    accTitle: Three token levels
    accDescr: The button reads a component token, which reads the semantic action token, which points at blue 600 in the light theme and blue 300 in the dark theme.
    C[Button styles] --> K[button.background]
    K --> S[color.action]
    S -->|light theme| L[color.blue.600]
    S -->|dark theme| D[color.blue.300]
```

_Figure: A theme changes one arrow in the middle, so no component has to know
which theme is active._

Without the middle level, the button would read `color.blue.600` directly, and a
dark theme would leave two bad choices. You could edit every component that
reads the color. Or you could repaint `color.blue.600`, which would change the
light theme too.

Add a component token only when one component must differ on purpose. Each one
is another name to document and keep, and a thousand of them hide the few
decisions that matter.

#### An exchange format

Design tools, build scripts, and apps need the same tokens. The _Design Tokens
Community Group_ (DTCG), a W3C community group, defines a JSON format for this.
Its first stable version, 2025.10, is dated 28 October 2025. A community group
report is not a W3C Standard[^dtcg].

```json
{ "action": { "$type": "color", "$value": "{color.blue.600}" } }
```

An object with `$value` is a token. The braces make `action` an _alias_, a token
that points at another one. The format also has `$deprecated`. A separate
Resolver module describes how sets of tokens combine for contexts such as light
and dark[^dtcg].

Support still varies. Style Dictionary is a tool that turns token files into
platform code. As of December 2026, its documentation says it does not yet fully
support 2025.10, and calls that work in progress[^sd]. So check which parts of
the format your tools read before you depend on them.

#### From tokens to CSS

On the web, a build step usually turns tokens into
[CSS custom properties](../css-and-layout/css-cascade.md#custom-properties),
which are variables that the browser resolves while the page runs.

```css
:root {
  --blue-300: #93c5fd;
  --blue-600: #2563eb;
  --color-action: var(--blue-600);
}
[data-theme="dark"] {
  --color-action: var(--blue-300);
}
.button {
  background: var(--button-background, var(--color-action));
}
```

The component token here is a fallback, so it exists only when someone sets it.
This also avoids a trap. A custom property that refers to another one resolves
on the element that
[declares it](../css-and-layout/css-cascade.md#custom-properties). Picture a
light page with one dark panel, where `:root` declares `--button-background`
from `--color-action`. On `:root` that gives `#2563eb`, and the panel inherits
the finished color. The panel sets its own `--color-action` to `#93c5fd`, but
its buttons never look at it, so they stay in the light theme's blue.

### The component contract

A shared
[component](../components-and-state/component-design.md#what-a-component-promises)
promises a set of inputs, events, and behavior to strangers. Accessibility is
part of that promise. A shared dialog can manage
[focus](../accessibility-and-languages/keyboard-and-focus.md#dialogs), and a
shared field can connect its label to its input.

Some things the component cannot know:

- Whether the label text makes sense.
- Whether your colors, set through overrides, still have enough contrast.
- Whether the headings, the focus order, and the error messages work on your
  page.

The UK government's design system says this plainly: using it does not
immediately make a service accessible. Research, design, development, and
testing are still needed[^govacc]. Put that list on each component page.

The second half of the contract is the **escape hatch**, the supported way to do
what the component did not foresee. Without one, teams copy the source or
override internal class names, which break on the next release. These run from
narrow to wide:

1. A documented variant, such as `tone="danger"`.
2. A token the caller may set, such as `--button-background`.
3. A
   [slot](../components-and-state/component-design.md#composition-over-configuration),
   a place where the caller passes their own content.
4. A part the caller can replace, built on the same
   [behavior without looks](../components-and-state/component-design.md#behavior-without-looks).

Wider hatches give more freedom and fewer guarantees, because the system can no
longer test what goes inside. So offer the first one that solves the request: a
red delete button needs a variant, and a flag inside the button needs a slot.

### Theming

A _theme_ is one complete assignment of values to the semantic tokens: light,
dark, high contrast, or a second brand. A dark theme is a good test of your
levels. If you must edit a component to make it work, that component reads a raw
value somewhere.

Swapping values is not enough, because contrast belongs to a pair. The Web
Content Accessibility Guidelines (WCAG) 2.2 define _relative luminance_, which
is roughly the brightness of a color. It comes from the red, green, and blue
parts. The contrast ratio of two colors with luminances $L_1 \ge L_2$ is:

$$\frac{L_1 + 0.05}{L_2 + 0.05}$$

At level AA, normal text needs at least 4.5:1 and large text 3:1. The visual
parts you need to recognize a control or its state need 3:1[^wcag]. The
[contrast](../accessibility-and-languages/testing-accessibility.md#contrast)
section covers the exceptions and how to test.

In the figure, repaint a primitive or repoint a semantic token. Watch which
pairs move in this theme and in the other one.

```figure
name: token-levels
alt: Five component color pairs, each built from a component part, a semantic token, and a primitive. Changing a token updates the pairs that read it and shows which fail contrast.
guide:
  - "**Each row** is one component pair: the text or ring color on its background."
  - "**The chain** reads left to right: the semantic token a part uses, then the primitive that token points at."
  - "**The ratio** uses the WCAG 2.2 formula. The word FAILS marks a pair under its minimum."
  - "**change** picks a token. A primitive changes every theme. A semantic token changes only the theme you see."
  - "**The word changed** marks the rows whose colors moved in your last step."
  - "**Try this:** pick the dark theme, change on-action to white, and read the button label. Then repaint blue-600 and switch themes."
```

_Figure: A semantic name keeps components unchanged across themes, but it cannot
promise that a new pair is readable._

In the dark theme, pointing `on-action` at white drops the button label to about
1.8:1. The link and the focus ring stay as they were, because they set `action`
against the surface. Now give `blue-600` another color in the same theme.
Nothing moves here, since dark `action` reads `blue-300`, but the line above the
rows counts three changed pairs in light. A check of only the theme on your
screen would miss them.

Your build can run the same calculation on a list of allowed pairs, in every
theme, and fail when one drops. That list has to be written by hand, because
tokens do not say which colors will meet on screen.

### Changing it without breaking everyone

Every consumer upgrades on its own schedule, so a change to the system is a
change to other people's code. A package uses
[semantic versioning](../../software-engineering/delivery/monorepo.md#versions-inside-and-outside)
to say how risky an upgrade is. In a design system, a visual change can break a
page while the types still compile. Add 4 pixels of padding on the left and
right of a button, and a row of five grows by 5 × 8 = 40 pixels. On a narrow
screen, the last button may drop to a second line. Decide in writing whether a
new padding or color counts as breaking.

_Deprecation_ means that something still works, is marked for removal, and has a
named replacement. A safe retirement runs in this order:

1. Ship the replacement next to the old one.
2. Mark the old one where people will see it: the types, the documentation, a
   warning in development, and `$deprecated` on a token[^dtcg].
3. Ship a _codemod_, a script that rewrites source code, for the mechanical
   cases.
4. Count the remaining uses, and help the teams that still have them.
5. Remove the old one in a major version.

A codemod handles the usage its author expected. The shadcn project explains the
limit for code that teams own: a codemod handles untouched components and breaks
on edited ones[^shadcn]. Plan for a manual list.

Status labels help before retirement too. GOV.UK publishes some components as
_trial_, meaning they might change a lot or be deprecated, and the rest as
stable[^govproc].

To see what a change does on screen, use
[visual regression tests](./testing-user-interfaces.md#pictures-of-the-page).
Run them in each theme, on the component examples in your documentation.

### Adoption

_Adoption_ is how much of the real product uses the system. Teams often count
imports of system components with a script. The count is cheap and it misleads
in several ways:

- A wrapped or restyled component still counts, although users see something
  else.
- Counting imports ignores size, so a large hand-built screen hardly shows.
- A target on the number pushes teams to adopt a component that fits badly.

So read the count next to the overrides, the local copies, and the reasons teams
give. A repeated override usually points at a missing variant.

Adoption also depends on who may change the system. A central team gives one
owner and a queue. Open contribution spreads the work and needs review
standards. GOV.UK accepts proposals from anyone, and asks that a new component
be _useful_ and _unique_. Before publication it must also be usable, consistent,
and versatile, which includes testing with disabled people[^govproc].

Contribution does not remove the need for staff, because someone reviews,
releases, and answers questions. The leaders in the interview study recommended
a dedicated team[^lamine]. For its 2026 report, zeroheight, a vendor of
documentation tools, surveyed 147 design system practitioners. It reports that 3
in 5 teams lacked the people to meet their goals. Only 32% of respondents were
satisfied with how their organization secures buy-in[^zeroheight]. That is a
self-selected survey, so treat the numbers as a signal.

### Buy, borrow, or build

You can separate two choices. The first is where behavior comes from. You can
write it yourself, or build on a _headless_ library, which supplies keyboard,
focus, and screen reader behavior without styling. Building it yourself means
owning every browser and screen reader bug.

The second choice is how components reach your teams:

| Model             | What a team gets                           | An update is                 | Fits                           |
| ----------------- | ------------------------------------------ | ---------------------------- | ------------------------------ |
| Versioned package | A dependency it imports                    | A version bump               | One framework, central control |
| Copied source     | Component files in its own repository      | A merge into edited files    | Teams that need deep changes   |
| Web components    | Custom HTML elements that the browser runs | A new package or script file | Several frameworks, or none    |

**Copied source** is the model of shadcn/ui. A command-line tool puts the
component code in your project, and you edit it. The project says it is not a
component library but a way to build your own. As of July 2026, new projects
build on the headless library Base UI by default, and Radix remains
supported[^shadcn]. You gain control, and you take on the work of merging later
fixes.

**[Web components](../components-and-state/component-design.md#web-components)**
are elements you define with browser APIs, so any framework can render them.
Shopify's Polaris is an example. Its React library was archived in September
2026, and its web components load from a script tag. A URL ending in
`polaris-2.js` follows the newest stable 2.x release, and `polaris-2.0.js` stays
on one release[^polaris].

The cost is at the edges of
[Shadow DOM](../components-and-state/component-design.md#web-components), the
private subtree inside an element. An ID reference such as `<label for>` cannot
simply point into it. _Reference target_ lets the element forward such
references. As of December 2026, Chromium ships it from version 152. Firefox and
Safari have it only behind a setting[^reftarget].

## Trade-offs

| You gain                                  | You pay                                             |
| ----------------------------------------- | --------------------------------------------------- |
| One fix reaches every user of a component | One bug reaches them too                            |
| Consistent interfaces                     | Some products fit the shared design worse           |
| Accessibility work done once, with care   | Teams may assume the whole page is now covered      |
| Faster screens built from known parts     | Slower work when a part is missing and needs review |
| Semantic tokens make themes a value swap  | More names to learn, and naming disputes            |

The alternatives are smaller. A set of tokens with no components keeps colors
and spacing aligned across any stack. A third-party library with your theme
gives working components early, and its API and release schedule become yours. A
written guideline with no code is cheap, and it drifts.

Tokens alone are enough while only the look has to match. Move on to shared
components when several teams keep making the same fix, and somebody has the
time to own the result.

### How much time does it save?

Few measurements exist, and they are weak.

| Study                                     | Who and what                                                     | Result                            | Why to doubt it                                                                                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sparkbox, an agency[^sparkbox]            | 8 of its developers built one form with and without IBM's Carbon | Mean 3.8 h down to 2.0 h          | Everyone built it by hand first, so practice is mixed in                                                                                                                   |
| Figma, a design tool vendor, 2019[^figma] | Its own designers, two similar tasks                             | 34% faster with a system          | No sample size given. The author calls it a likely maximum                                                                                                                 |
| Silva and others, 2026[^silva]            | Developers at one company built two screens                      | 37% to 60% less time than by hand | 7 people worked by hand, in one round only, across three platforms. Two of their mean times exceed the stated 8-hour limit. No significance test for this pair is reported |

Sparkbox's headline figure is 47%, which matches the mean of its published
times. The median fell from about 4.2 to 2.0 hours, a 52% drop. A script
computes these figures and the last row from the published
data[^sparkbox][^silva].

All three measure building something new from parts that fit. None measures a
year of upgrades, or the cost of running the system. So use them to say that
reuse can speed up a matching task, and do not turn them into a return on
investment.

### Public systems worth reading

Read them for how they explain decisions, in no order of quality. Try GOV.UK for
contribution rules and accessibility limits[^govproc][^govacc]. Try GitHub
Primer for token names[^primer] and Shopify Polaris for release
channels[^polaris]. shadcn/ui shows copied source[^shadcn].

## Worked example

**The situation.** A company has four web products. Three use React, at
different versions, and one is server-rendered HTML with little JavaScript. Two
people can spend their time on a shared system. The goal is one look and a dark
theme. These are givens of the exercise.

**Step 1 — Share what all four can read.** The HTML product cannot import a
React component. All four can load a stylesheet, so start with tokens published
as CSS custom properties.

**Step 2 — Name jobs, not colors.** Map each blue and gray in the stylesheets to
a job: surface, text, muted text, action, and text on action. Each name points
at a primitive.

**Step 3 — Build the dark theme and check pairs.** The first attempt keeps
`action` at `blue-600` and only darkens the surface. The link then measures
3.43:1 against `gray-900`, under 4.5:1. So the dark theme points `action` at
`blue-300`, which gives 9.83:1.

**Step 4 — Check the other use of the token.** `action` is also the button's
background. With a white label on `blue-300`, the ratio is 1.80:1. The dark
theme must also point `on-action` at `gray-900`, which gives 9.83:1. A script
computes these numbers, and the same check joins the build[^wcag].

**Step 5 — Choose how to ship components.** React components would serve three
products and leave one out. Web components would serve all four, but forms and
ID references across Shadow DOM need care. The team writes a small set as
classes on native `<button>` and `<input>` elements, which all four can use. It
adds React wrappers for the dialog and the
[combobox](../interview-problems/autocomplete-box.md#a-component-other-teams-can-use),
built on one headless library. The HTML product uses the native `<dialog>`
element and a plain `<select>` for now.

**Step 6 — Plan the first change.** Later, `color.text-muted` is renamed to
`color.text-secondary`. The release keeps both names, with the old one pointing
at the new one. It marks the old one deprecated and ships a search-and-replace
codemod. The next major version removes it, after the count of remaining uses
reaches zero.

**Step 7 — Measure.** The owners count hard-coded colors in each repository,
which should fall, and review overrides to see what the system lacks.

**What this did not solve.** The HTML product has no shared combobox. Text
contrast on photographs and in charts is outside the token pairs. Nothing here
checks that a page's labels make sense.

**The result.** All four products share named values and pass the listed pairs
in both themes, and only the parts that need scripting depend on a framework.

## In an interview

**Bring it up when** several teams or products must share an interface, or when
the question mentions theming, rebranding, or a component library.

**Say it in one breath:** "I'd start with tokens in primitive and semantic
levels, shipped as CSS variables. Shared components sit on a headless behavior
layer. Then I'd version it, deprecate with codemods, and give it an owner."

**Then name the cost.** A team has to keep the system going, and consumers
upgrade at different speeds. Shared components also spread bugs widely.

**Expect these follow-ups:**

- How would you add a dark theme to a codebase full of hard-coded colors?
- A team needs a button that the library cannot produce. What do you offer?
- How would you know the system is worth its cost?

## Self-check

<details>
<summary>Why should a component read a semantic token and not a primitive?</summary>

A theme changes what the semantic token points at, so the component follows
without an edit. A primitive names one fixed color, which stays the same in
every theme.

</details>

<details>
<summary>Every color in your dark palette looks good alone. Why is that not enough?</summary>

Contrast is a property of a pair. A color that is readable as link text on a
dark surface can be a poor background for a white label. Check each pair that
can meet on screen, in each theme.

</details>

<details>
<summary>A report says the design system made developers 47% faster. What do you ask?</summary>

How many people, which task, in which order, and compared with what. Ask whether
the number is a mean or a median, and whether upkeep and upgrades were counted.
In the Sparkbox case, eight developers built one form, by hand first.

</details>

## Related

- [Component Design](../components-and-state/component-design.md) — the
  composition, state, and headless patterns that a shared component rests on.
- [The CSS Cascade](../css-and-layout/css-cascade.md) — how custom properties
  inherit, which decides how themes reach a subtree.
- [Semantic HTML and ARIA](../accessibility-and-languages/semantic-html-and-aria.md)
  — the native elements to prefer before building a widget.
- [Testing Accessibility](../accessibility-and-languages/testing-accessibility.md)
  — the checks that a library cannot do for its users.
- [Testing User Interfaces](./testing-user-interfaces.md) — component and
  picture tests for a release.
- [One Repository or Many](../../software-engineering/delivery/monorepo.md) —
  where the library lives decides how its changes reach consumers.

## Sources

[^dtcg]:
    Design Tokens Community Group. "Design Tokens Format Module 2025.10" and
    "Design Tokens Resolver Module 2025.10." W3C Community Group, 2025.
    <https://www.designtokens.org/tr/2025.10/format/> and
    <https://www.designtokens.org/tr/2025.10/resolver/>. The group calls it the
    first stable version at <https://www.w3.org/community/design-tokens/2026/>

[^sd]:
    Style Dictionary. "Design Tokens Community Group." Accessed December 2026.
    <https://styledictionary.com/info/dtcg/>

[^primer]:
    GitHub. "Color usage." Primer. Accessed December 2026.
    <https://primer.style/product/getting-started/foundations/color-usage/>

[^wcag]:
    W3C. "Web Content Accessibility Guidelines (WCAG) 2.2." W3C Recommendation.
    <https://www.w3.org/TR/WCAG22/>

[^govacc]:
    GOV.UK Design System. "Accessibility strategy." Accessed December 2026.
    <https://design-system.service.gov.uk/accessibility/accessibility-strategy/>

[^govproc]:
    GOV.UK Design System. "Propose a component or pattern," "Contribution
    criteria," and "Component lifecycle statuses." Accessed December 2026.
    <https://design-system.service.gov.uk/community/propose-a-component-or-pattern/>,
    <https://design-system.service.gov.uk/community/contribution-criteria/>, and
    <https://design-system.service.gov.uk/community/component-lifecycle-statuses/>

[^shadcn]:
    shadcn. "Introduction" and "July 2026 - Base UI as the Default."
    shadcn/ui, 2026. <https://ui.shadcn.com/docs> and
    <https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default>

[^polaris]:
    Shopify. "Versioning and compatibility" (Polaris web components) and
    "Polaris React (Archived)." 2026.
    <https://shopify.dev/docs/api/app-home/latest/web-components/versioning> and
    <https://github.com/Shopify/polaris-react-archive>

[^reftarget]:
    Google. "Chrome 152 release notes," and MDN. "browser-compat-data:
    api.ShadowRoot.referenceTarget," version 8.1.14, 2026.
    <https://developer.chrome.com/release-notes/152> and
    <https://github.com/mdn/browser-compat-data>

[^sparkbox]:
    Sparkbox. "The Value of Design Systems Study: Developer Efficiency and
    Design Consistency." Accessed December 2026.
    <https://sparkbox.com/foundry/design_system_roi_impact_of_design_systems_business_value_carbon_design_system>

[^figma]:
    Slack, C. "Measuring the value of design systems." Figma Blog, 2019.
    <https://www.figma.com/blog/measuring-the-value-of-design-systems>

[^silva]:
    Silva, Rocha, Davila, Pinto. "Design-System-Aware Development with AI:
    Evaluating Productivity and Design Consistency." Brazilian Symposium on
    Software Engineering, 2026. arXiv:2607.13156.
    <https://arxiv.org/html/2607.13156>

[^lamine]:
    Lamine, Cheng. "Understanding and Supporting the Design Systems Practice."
    arXiv:2205.10713, 2022. <https://arxiv.org/pdf/2205.10713>

[^zeroheight]:
    zeroheight. "Design Systems Report 2026." 2026.
    <https://report.zeroheight.com/2026>
