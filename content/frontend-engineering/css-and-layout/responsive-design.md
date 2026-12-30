---
title: Responsive Design
summary:
  One page that fits any screen, slot, zoom level and user setting, because its
  layout follows rules instead of fixed sizes.
type: concept
status: reviewed
tags: [frontend, css, layout, accessibility]
last-verified: 2026-12-30
aliases: [responsive web design, adaptive layout]
terms:
  Fluid sizing: "#fluid-before-breakpoints"
  Breakpoint: "#media-queries"
  Container query: "#container-queries"
  Dynamic viewport unit: "#units-that-follow-the-screen"
  User preference media query: "#more-than-width"
requires:
  - ./flexbox-and-grid.md
---

# Responsive Design

## TL;DR

- One page serves every screen. Make sizes **fluid** first, and add a query only
  where the layout has to change shape.
- A **media query** asks about the window and the user's settings. A **container
  query** asks about the box that a component sits in.
- The size that you query on a container cannot depend on its content, because
  the answer to the query changes that content.
- Text sized only from the window width does not grow when the user zooms. Mix
  in `rem`, and test with zoom.
- Width is one input. Pointer type, motion, contrast, color scheme and screen
  cutouts are others.

## Why it matters

A browser window can be any width. The same page opens on a phone, in half of a
laptop screen, and on a wide monitor. A layout with fixed pixel widths fits one
of them, so the others get sideways scrolling or large empty areas. Building a
separate site per device does not keep up, because new devices keep arriving.

Ethan Marcotte named the alternative _responsive web design_ in 2010. He built
one page from a grid sized in percentages, images that shrink with their column,
and _media queries_[^marcotte]. A media query is a condition that decides
whether some CSS rules apply.

Components are now reused in places of very different widths, so the window's
width often says little about the room a component has. Accessibility rules also
ask a page to survive heavy zoom, which is a width problem too[^reflow].

## How it works

One setup line comes first. Some phones lay a page out in a virtual window that
is wider than the screen, for example 980 pixels, and then shrink the
result[^viewport]. This keeps old desktop pages usable, and it makes a
responsive page tiny. The _viewport_ is the area that the page is laid out in,
and this tag sets its width to the device's width[^viewport]:

```html
<meta name="viewport" content="width=device-width" />
```

Do not add `user-scalable=no`, because it can stop people with low vision from
zooming. Since version 10, iOS ignores it by default[^viewport]. CSS measures in
_CSS pixels_. A dense screen uses more than one of its own dots for each
one[^viewport].

### Fluid before breakpoints

_Fluid sizing_ means that a size follows the available room with no condition at
all. A large part of a layout needs nothing more:

- A block element is already as wide as its parent. Add `max-width` in `ch`, the
  width of the digit zero, so that lines of text stay readable.
- `img { max-width: 100%; height: auto; }` lets an image shrink with its column.
- [Flexbox and Grid](./flexbox-and-grid.md#how-grid-divides-space) divide the
  free space for you. The line below fits as many 16rem columns as there is room
  for. A `rem` is the page's base font size.

```css
.cards {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr));
}
```

For sizes that should grow smoothly, CSS has `clamp(min, preferred, max)`. The
browser uses the preferred value, held between the two limits[^clamp]. The
preferred value usually contains `vw`, which is one percent of the viewport's
width[^values].

Suppose a heading should be 24px in a 320px window and 40px in a 1200px window.
You want the straight line through those two points:

1. The slope is $(40 - 24) / (1200 - 320) = 0.01818$ pixels per pixel of width.
   In `vw`, that is `1.818vw`.
2. The value at width zero is $24 - 0.01818 \times 320 = 18.18$ pixels, which is
   `1.136rem` with a 16px base.
3. The limits are `1.5rem` and `2.5rem`.

```css
h1 {
  font-size: clamp(1.5rem, 1.136rem + 1.818vw, 2.5rem);
}
```

The `rem` parts follow the reader's font size setting. The `vw` part does not,
and it causes the zoom problem described under [Text and zoom](#text-and-zoom).

### Media queries

Fluid sizing stretches a layout, but it cannot decide that a sidebar should move
below the article. A _media query_ makes that kind of change. The width at which
the layout changes is a _breakpoint_.

```css
.page {
  display: grid;
}

@media (width >= 48em) {
  .page {
    grid-template-columns: minmax(0, 1fr) 18rem;
  }
}
```

The `>=` form is called range syntax, and all major engines have had it since
March 2023[^support]. The base rules describe the narrow layout, and the query
adds columns. This order is often called _mobile first_. A browser that skips a
query then still shows a single column that fits.

An `em` inside a media query means the default font size from the browser or the
user's preference, and page styles cannot change it[^mq]. So a breakpoint in
`em` moves when the user asks for larger text, and the layout turns into one
column sooner. Choose each breakpoint where your content starts to look cramped
or stretched, because a list of popular phone widths goes out of date.

### Container queries

Take a product card with a picture and some text. In a wide column the two sit
side by side. In a 200px sidebar they must stack. A media query cannot express
this, because both cards see the same window.

A _container query_ asks about an ancestor element, which is a box that wraps
the component[^conditional]. You mark that box as a container, and the card's
styles ask for its width:

```css
.slot {
  container-type: inline-size;
}

@container (width >= 400px) {
  .card {
    flex-direction: row;
  }
}
```

_Inline_ is the direction that text runs, so here `inline-size` means width. The
query looks upward for the nearest eligible container[^mdncq]. A box cannot
restyle itself by its own size, which is why the card sits inside a `.slot`.

```figure
name: card-slots
alt:
  A page with the same card in a wide main slot and a narrow side slot. A switch
  chooses whether the card asks the frame or its slot, and a slider resizes the
  frame.
guide:
  - "**The solid outline** is the card. It holds a picture, the double-lined
    box, and three bars that stand for text."
  - "**A dashed outline** is a slot, the box around one card. The frame puts the
    slots side by side from 560px, and stacks them below that."
  - "**Card asks the frame** uses a media query, and **card asks its slot** uses
    a container query. Both switch to a row at 400px. The browser evaluates them
    for real, inside a frame that is drawn scaled down to fit."
  - "**The sentence under the controls** gives the room inside each slot, inside
    its border and padding. That width is what the container query measures."
  - "Try it at 720px with the media query. The side card becomes a row with no room for its text. Switch to the container query, then drag the slider and
    watch each card follow its own slot."
```

_Figure: The same card needs different layouts at the same window width, and
only a question about its own slot can tell them apart._

At 720px, the main slot has 464px inside and the side slot has 180px. The media
query compares 720 with 400 for both, so the side card becomes a row that does
not fit. Choose the container query and drag the frame from 640px, where both
cards are stacked, down to 540px. The slots now stack and each has 496px inside,
so both cards turn into rows. The narrower window gave them more room.

#### Why a container cannot depend on its content

Imagine that a box is as wide as its content, which is 390px. A query says "when
the box is narrower than 400px, make the text larger". Larger text widens the
box to 420px, so the query turns false. The text shrinks, the box returns to
390px, and the query turns true again.

CSS breaks the loop with
[containment](../browser/layout-paint-composite.md#limiting-the-damage).
`container-type: inline-size` makes the browser compute the box's width as if it
had no content[^contain][^conditional]. Height still grows with the content.
`container-type: size` cuts both directions[^conditional], so that box needs a
height from somewhere else.

The practical result is a common bug. Some boxes normally
[take their width from their content](./flexbox-and-grid.md#sizes-that-come-from-content),
such as an item that shrinks to fit. As a container, such a box loses that
source and can collapse to nothing. Put the container on a box that gets its
width from the parent.

Size queries have been in every major engine since February 2023[^support]. They
also bring units: `1cqi` is one percent of the container's inline
size[^conditional], so `clamp()` can scale a card's title to the card.

#### Style queries

A _style query_ asks about a computed value on a container instead of its size.
Every element can answer it, so no `container-type` is needed[^mdncq].

```css
@container style(--density: compact) {
  .card {
    gap: 0.25rem;
  }
}
```

A parent sets `--density: compact`, and every card below it adapts. As of
December 2026, the query works only with
[custom properties](./css-cascade.md#custom-properties), which are CSS
variables[^mdncq]. It works in Chromium from version 111, Safari from 18, and
Firefox from 151, released in May 2026[^support]. In an older browser the rule
does not apply, so the default styles must stand on their own.

### Units that follow the screen

`vh` is one percent of the viewport's height, and on a phone the visible height
moves. Browsers often hide part of the address bar when the user scrolls. On one
phone, a page has 640px with the bar shown and 700px with it hidden. A checkout
panel of `100vh` is 700px tall there, so the lowest 60px start below the visible
edge, with the "Pay" button in them. CSS therefore names three heights[^values]:

| Unit  | Viewport measured                    | What can go wrong                  |
| ----- | ------------------------------------ | ---------------------------------- |
| `svh` | Small: the browser's bars are shown  | A gap appears when the bars hide   |
| `lvh` | Large: the browser's bars are hidden | The bars cover part of the element |
| `dvh` | Dynamic: whatever is showing now     | The element resizes during scroll  |

A _dynamic viewport unit_ such as `dvh` tracks the current state. The
specification warns that resizing during a scroll can disturb users and cost
performance[^values]. Plain `vh` is sized like `lvh`[^values]. So use `svh` when
a button at the bottom must stay reachable, and `lvh` for a background that must
never show a gap. At `100svh` the panel is 640px tall, and it leaves 60px empty
once the bar hides. All three families have worked in every major engine since
December 2022[^support]. An on-screen keyboard typically changes none of
them[^values].

Some screens also have rounded corners or a camera housing. By default, Safari
on an iPhone keeps the page inside the safe rectangle[^webkit]. If you add
`viewport-fit=cover` to the viewport tag, the page fills the whole screen, and
keeping content clear becomes your job[^webkit]. The `env()` function reads the
size of each unsafe edge, and `max()` keeps your normal padding where there is
none[^webkit]:

```css
.bottom-bar {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom));
}
```

### More than width

A _user preference media query_ reads a setting that the user chose in the
system or browser. Other queries describe the input device.

| Query                    | It reports                                     | A good response                   |
| ------------------------ | ---------------------------------------------- | --------------------------------- |
| `pointer: coarse`        | The main pointing device is inaccurate[^mq]    | Make targets larger               |
| `hover: hover`           | The main pointing device can easily hover[^mq] | Add hover effects as an extra     |
| `prefers-reduced-motion` | The user wants less non-essential motion[^mq]  | Remove slides, zooms and parallax |
| `prefers-contrast: more` | The user wants more contrast[^mq]              | Strengthen text and borders       |
| `prefers-color-scheme`   | The user wants a light or dark page[^mq]       | Swap the colors                   |

`pointer` and `hover` describe only the _primary_ device. A laptop can have a
touchscreen too, and `any-pointer` checks every pointing device[^mq]. Neither
query can detect a keyboard, so everything must
[work by keyboard](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)
whatever they say[^mq]. Never put an action behind hover alone.
[Motion and Transitions](./motion-and-transitions.md#people-who-need-less-motion)
covers what to do about motion.

For dark mode, `light-dark()` puts both colors in one declaration. To follow the
user's choice it needs `color-scheme: light dark`, which tells the browser that
the page supports both[^lightdark]. It has been in every major engine since May
2024[^support].

Writing direction is one more input:
[_logical properties_](../accessibility-and-languages/internationalization.md#right-to-left)
such as `margin-inline-start` follow the direction of the text, where
`margin-left` does not.

### Text and zoom

Two criteria of
[WCAG](../accessibility-and-languages/testing-accessibility.md#what-the-standard-asks),
the Web Content Accessibility Guidelines, concern this topic:

- **1.4.4 Resize Text:** text can be resized to 200% without assistive
  technology, and nothing is lost. Captions and images of text are
  exceptions[^resize].
- **1.4.10 Reflow:** vertically scrolling content works at a width of 320 CSS
  pixels, with nothing lost and no scrolling in two directions. That equals a
  1280px window at 400% zoom[^reflow]. Tables, maps and other two-dimensional
  content are exceptions[^reflow].

Reflow is where responsive work pays off, because zoom shrinks the window as
measured in CSS pixels. A layout that handles a narrow phone handles most of a
zoomed desktop. Look for fixed widths, and for fixed bars that eat the short
screen.

Fluid text is where the two goals collide. At zoom $z$, a window of $W$ pixels
lays out $W / z$ CSS pixels, and each one is drawn $z$ times larger. The text
you see is therefore $z \times \text{size}(W / z)$. If the size is pure `vw`,
the two $z$ cancel, and zoom does nothing. W3C says that viewport units, used as
the main way to size text, are likely to fail 1.4.4[^f94].

```chart
type: line
title: How much fluid text grows under zoom
subtitle: Apparent size relative to 100% zoom, in a window 1200px wide
labels: ["100%", "150%", "200%", "300%", "400%", "500%"]
xLabel: Browser zoom (steps are not evenly spaced)
yLabel: Times larger
series:
  - name: With rem
    values: [1, 1.23, 1.45, 1.91, 2.4, 3]
  - name: Pure vw
    values: [1, 1, 1, 1, 1.33, 1.67]
source:
  Calculated by `scripts/experiments/responsive-design.ts`, with a 16px base
  font.
```

_Figure: Text with a `rem` term still grows, only more slowly. Pure `vw` text
stays the same size until a limit takes over._

"With rem" is the heading rule above, and "Pure vw" is `clamp(1rem, 4vw, 3rem)`.
At 200% zoom, the 1200px window lays out 600 CSS pixels. `4vw` falls from 48 to
24, each pixel is drawn twice as large, and the reader sees 48 again. The
heading falls only from 40 to 29.1, so the reader sees 58.2, which is 1.45 times
larger.

The pure `vw` text never reaches twice its size, even at 500% zoom. Its maximum
is three times its minimum, so it follows MDN's advice of at least
twice[^clamp], which shows that the ratio alone guarantees nothing. The
heading's maximum is only 1.67 times its minimum, and its text still reaches
200%, at about 320% browser zoom. W3C's explanation requires some way to reach
200% text, not necessarily at 200% zoom[^resize]. So keep a `rem` term, keep the
range narrow, and zoom the real page to check.

## Trade-offs

| Tool             | Reacts to                | Good for                        | Costs                                   |
| ---------------- | ------------------------ | ------------------------------- | --------------------------------------- |
| Fluid sizing     | Available room           | Spacing, columns, gentle type   | Cannot change the structure             |
| Media query      | Window, device, settings | Page layout, preferences        | A component breaks in an unplanned slot |
| Container query  | An ancestor's size       | Reusable components             | A wrapper box, and containment          |
| Script measuring | Anything                 | Changes that CSS cannot express | Code to run, and a late layout change   |

Use the first row that can do the job. When the page has to change its
structure, pick a media query. Pick a container query for a component that lives
in more than one slot.

## Failure modes

- **One element that will not shrink.** A long URL, a wide table or a fixed
  width pushes the whole page sideways. If ordinary text no longer fits the
  screen, people must scroll in two directions to read it. The Reflow criterion
  forbids that at 320px[^reflow]. Wrap long words, and give wide content its own
  scrolling box.
- **`100vw` next to a scrollbar.** Viewport units usually ignore the scrollbar's
  width[^values], so a `100vw` box can overflow where scrollbars take space. Use
  `width: 100%`.
- **Visual order that differs from source order.** Moving items with CSS at a
  breakpoint can make keyboard focus jump around the screen. Keep the source
  order logical, as [Flexbox and Grid](./flexbox-and-grid.md#trade-offs)
  explains.

## Worked example

**The situation.** A shop shows one product card in a main grid and in a
sidebar. A product page has a large heading and a "Buy" bar fixed to the bottom.
Testers report a squeezed sidebar card and a bar under the phone's home
indicator. The heading also does not grow with zoom. These are givens of the
exercise, not a real shop.

**Step 1 — Check the base.** The viewport tag is
`width=device-width, viewport-fit=cover`. Nothing disables zoom, and images get
`max-width: 100%`.

**Step 2 — Remove queries from the grid.** The `auto-fill` rule from
[above](#fluid-before-breakpoints) replaces three column breakpoints, and it
also fits the widths nobody listed.

**Step 3 — Move the card to a container query.** A media query at 400px made the
sidebar card a row, because the _window_ was wide. Each card gets a wrapper with
`container-type: inline-size`, and the rule becomes
`@container (width >= 400px)`. The wrapper is a grid cell, so its width comes
from the grid, and containment cannot collapse it.

**Step 4 — Fix the heading.** The old rule was `font-size: 4vw`, which never
grows on zoom. The new one is `clamp(1.5rem, 1.136rem + 1.818vw, 2.5rem)`. In a
1200px window it grows 1.45 times at 200% zoom and 2.4 times at 400%.

**Step 5 — Fix the bar.** `viewport-fit=cover` lets the bar reach the unsafe
edge. Keep it only if the design needs the full screen. Then pad the bar with
`max(0.75rem, env(safe-area-inset-bottom))`, and pad the sides with the left and
right insets for landscape.

**Step 6 — Test settings too.** Check 320px wide, 200% and 400% zoom, a larger
default font, keyboard only, dark mode and reduced motion.

**What this did not solve.** The phone still downloads full-size photos, which
[responsive images](../web-performance/images-and-fonts.md#pixels-you-do-not-need)
address. Only a real device proves cutouts and moving bars.

**The result.** One stylesheet serves both slots, the grid needs no breakpoints,
and zoom makes the heading larger.

## In an interview

**Bring it up when** you design a
[component library](../frontend-in-practice/design-systems.md), a dashboard with
resizable panels, or any page that must work on phones and desktops.

**Say it in one breath:** "I size things fluidly first, use media queries for
page layout and user settings, and use container queries for components that
live in slots of different widths."

**Then name the cost you are accepting.** A container query needs a wrapper
whose width does not come from its content. Fluid type needs a zoom test.

**Expect these follow-ups:**

- Why can an element not query its own width?
- How do you keep `vw`-based type accessible?
- `100vh` cuts off a button on a phone. What do you use, and why?

## Self-check

<details>
<summary>A card looks right in the main column and squeezed in the sidebar, at the same window width. Why, and what fixes it?</summary>

Its media query asks about the window, which is the same for both cards. A
container query on a wrapper around each card asks about the room that card
actually has.

</details>

<details>
<summary>Why does <code>container-type: inline-size</code> make the box ignore its content's width?</summary>

The query restyles the content. If the content could then change the box's
width, the query's answer could flip forever. Computing the width as if the box
were empty breaks that loop.

</details>

<details>
<summary>Why does <code>font-size: 4vw</code> not grow when a desktop user zooms?</summary>

Zoom makes each CSS pixel larger and the viewport smaller in CSS pixels, by the
same factor. `4vw` shrinks in CSS pixels exactly as fast as the pixels grow, so
the text looks the same.

</details>

## Related

- [Flexbox and Grid](./flexbox-and-grid.md) — the layout tools that make most
  sizes fluid without a query.
- [Layout, Paint, and Compositing](../browser/layout-paint-composite.md) — what
  containment saves the browser, and what a resize costs.
- [Motion and Transitions](./motion-and-transitions.md) — how to respond to a
  request for less motion.

## Sources

[^marcotte]:
    Ethan Marcotte. "Responsive Web Design." A List Apart, 2010.
    <https://alistapart.com/article/responsive-web-design/>

[^viewport]:
    MDN. "`<meta name="viewport">`." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport>

[^values]:
    W3C CSS Working Group. "CSS Values and Units Module Level 4." Editor's
    Draft. Accessed December 2026. <https://drafts.csswg.org/css-values-4/>

[^clamp]:
    MDN. "`clamp()`." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/clamp>

[^mq]:
    W3C CSS Working Group. "Media Queries Level 5." Editor's Draft. Accessed
    December 2026. <https://drafts.csswg.org/mediaqueries-5/>

[^conditional]:
    W3C CSS Working Group. "CSS Conditional Rules Module Level 5." Editor's
    Draft. Accessed December 2026. <https://drafts.csswg.org/css-conditional-5/>

[^contain]:
    W3C. "CSS Containment Module Level 3." Accessed December 2026.
    <https://www.w3.org/TR/css-contain-3/>

[^mdncq]:
    MDN. "Using container size and style queries." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Container_size_and_style_queries>

[^support]:
    Web Platform Status. Feature pages for media query range syntax, container
    queries, container style queries, viewport unit variants and `light-dark()`.
    Accessed December 2026.
    <https://webstatus.dev/features/media-query-range-syntax>,
    <https://webstatus.dev/features/container-queries>,
    <https://webstatus.dev/features/container-style-queries>,
    <https://webstatus.dev/features/viewport-unit-variants>,
    <https://webstatus.dev/features/light-dark>

[^webkit]:
    Timothy Horton (WebKit). "Designing Websites for iPhone X." 2017.
    <https://webkit.org/blog/7929/designing-websites-for-iphone-x/>

[^lightdark]:
    MDN. "`light-dark()`." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/color_value/light-dark>

[^resize]:
    W3C. "Understanding Success Criterion 1.4.4: Resize Text." WCAG 2.2.
    Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html>

[^reflow]:
    W3C. "Understanding Success Criterion 1.4.10: Reflow." WCAG 2.2. Accessed
    December 2026. <https://www.w3.org/WAI/WCAG22/Understanding/reflow.html>

[^f94]:
    W3C. "F94: Failure of Success Criterion 1.4.4 due to incorrect use of
    viewport units to resize text." WCAG 2.2 Techniques. Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Techniques/failures/F94>
