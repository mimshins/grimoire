---
title: Layout, Paint, and Compositing
summary:
  The three kinds of work a browser does after a style change, why some changes
  cost far more than others, and how elements end up covering each other.
type: concept
status: reviewed
tags: [browser, css, performance]
last-verified: 2026-12-30
aliases: [browser reflow, reflow, repaint]
terms:
  Layout (browser): "#three-kinds-of-work"
  Paint (browser): "#three-kinds-of-work"
  Compositing: "#three-kinds-of-work"
  Forced synchronous layout: "#reading-that-forces-layout"
  Layout thrashing: "#reading-that-forces-layout"
  Compositor layer: "#layers"
  Stacking context: "#what-covers-what"
  CSS containment: "#limiting-the-damage"
requires:
  - ./html-to-pixels.md
---

# Layout, Paint, and Compositing

## TL;DR

- After a style change the browser may run **layout** (sizes and positions),
  **paint** (drawing), and **compositing** (assembling drawn pieces). A change
  of `width` starts at layout, `color` starts at paint, and `transform` can need
  only compositing.
- Reading a size right after writing a style forces layout **at once**. Doing
  that in a loop is **layout thrashing**, and the fix is to read everything
  first, then write.
- A **layer** lets the browser move or fade a drawn piece without redrawing it,
  often on a second thread. Every layer costs memory.
- `z-index` only compares elements inside the same **stacking context**. A child
  with `z-index: 9999` can sit under a neighbor with `z-index: 1`.
- `contain` and `content-visibility` tell the browser that a part of the page is
  independent, so it can skip work.

## Why it matters

A web page changes all the time: a menu opens, a panel slides in, a list sorts.
After each change the browser has to work out new pixels. That work competes
with your JavaScript for the same
[main thread](./tasks-microtasks-frames.md#one-thread-for-everything), the one
thread that runs a page's scripts and most of its rendering[^rng]. It also has a
deadline, because a screen that refreshes 60 times a second gives about 16.7
milliseconds per [frame](./tasks-microtasks-frames.md#where-a-frame-fits), one
picture on screen[^pipeline].

Two changes that look alike can cost very different amounts. Animating a
drawer's `left` position makes the browser compute geometry again on every
frame. Animating its `transform` can reuse pixels that are already
drawn[^pipeline]. The same knowledge explains a second class of bug, where a
dropdown hides under the next card although its `z-index` is huge.

## How it works

The browser first turns HTML into the
[DOM](./html-to-pixels.md#from-bytes-to-a-tree), the tree of elements that
scripts can change. It then applies CSS to decide the style of each element. The
[From HTML to Pixels](./html-to-pixels.md#the-frame) entry follows that whole
path. This entry starts at the moment a style changes.

### Three kinds of work

- **Layout** computes the size and position of every box. Firefox calls it
  _reflow_, and Chrome and Safari call it layout[^thrash]. Boxes depend on each
  other, so one width can move many elements.
- **Paint** records how to draw text, colors, borders, images and shadows. The
  drawing becomes pixels in a step called _rasterization_[^pipeline]. A
  _repaint_ is paint running again.
- **Compositing** puts separately drawn surfaces together in the right order to
  make the final picture[^pipeline].

Layout runs before paint, and paint runs before compositing. A change enters at
the first stage it affects, and the later stages follow[^pipeline].

```mermaid
flowchart TD
    accTitle: Where a style change enters the rendering pipeline
    accDescr: A geometry change runs style, layout, paint, and compositing. A paint-only change skips layout. A transform or opacity change can skip both layout and paint.
    A[Script changes a style] --> S[Style]
    S -->|width, top| L[Layout]
    S -->|color, shadow| P[Paint]
    S -->|transform, opacity| C[Composite]
    L --> P
    P --> C
    C --> X[Pixels on screen]
```

_Figure: The earlier a change enters, the more stages it pays for._

Send the drawer through it. Its `left` changes geometry, as `top` does, so each
frame enters at Layout and pays for Paint and Composite too. A slide of 300 ms
at 60 frames a second is 18 frames, and so 18 layouts. With `transform`, and a
layer of its own, each frame can enter at Composite and skip all 18.

### What each property costs

| You change               | Style | Layout | Paint | Composite | Why                                 |
| ------------------------ | ----- | ------ | ----- | --------- | ----------------------------------- |
| `width`, `height`, `top` | yes   | yes    | yes   | yes       | Geometry changed, so boxes may move |
| `color`, `box-shadow`    | yes   | no     | yes   | yes       | Same boxes, different pixels        |
| `transform`, `opacity`   | yes   | no     | no\*  | yes       | Same pixels, moved, scaled or faded |

\* This can hold when the element already has its own layer[^webkit][^rng].

The table is a guide, not a promise from a standard. Engines differ, and they
improve. Chromium's design says that animations of visual effects such as
`transform`, `opacity`, `filter` and clipping can skip layout and paint[^rng].
So check your own case in developer tools.

Layout is normally scoped to the whole document, and a larger tree generally
costs more[^thrash]. A `width` change on a page with 50 elements may be cheap.
The same line on a page with 50,000 elements may miss many frames.

### Reading that forces layout

The browser is lazy on purpose. When a script changes a style, the browser only
marks the old layout as out of date. It computes the new one later, once, before
it draws the frame.

A script can break that plan by asking for a measurement. `offsetWidth` or
`getBoundingClientRect()` must return the current number, so the browser has to
apply the pending style changes and run layout immediately[^thrash]. This is a
**forced synchronous layout**, also called a forced reflow.

One forced layout is often harmless. The trouble is a loop that writes, reads,
writes and reads, because every read finds the layout out of date again. That
pattern is **layout thrashing**[^thrash].

```ts
// The cards use box-sizing: border-box.
// Thrashing: each offsetHeight comes after the previous style write.
for (const card of cards) {
  card.style.minHeight = `${card.offsetHeight + 8}px`;
}

// Batched: all reads, then all writes.
const heights = cards.map(card => card.offsetHeight);
cards.forEach((card, i) => {
  card.style.minHeight = `${heights[i] + 8}px`;
});
```

Follow two cards through the first loop. Reading card 1 is free, because the
last layout is still valid. Writing card 1 marks that layout as out of date. Now
card 2 asks for its height, which the change to card 1 may affect. So the
browser must run layout before it can answer. Each later pass repeats this, so
500 cards mean about 500 layouts. If one layout takes 2 ms, the page freezes for
about a second. In the batched version the reads see a layout that is still
valid, and the writes are applied together before the next frame. That is one
layout, or 2 ms.

Many calls can force layout. A list kept by Paul Irish from Chromium's source
includes `offset*`, `client*` and `scroll*` sizes, `getBoundingClientRect()`,
`focus()`, `scrollIntoView()` and often `getComputedStyle()`[^irish]. A forced
layout only costs something when a change is pending[^irish].

To write after all reads, many programs use
[`requestAnimationFrame`](./tasks-microtasks-frames.md#where-a-frame-fits),
which runs a callback just before the next frame. Reading first inside it works
because the values from the last frame are still valid[^thrash].

### Layers

A **compositor layer** is a part of the page that the browser draws into its own
surface. The browser can then move or fade it without drawing it again[^webkit].

A second thread does the assembling. In Chromium, the **compositor thread**
handles input, scrolls, runs visual-effect animations and coordinates the
drawing of layer tiles. The main thread runs scripts, style, layout and
paint[^rng]. So the page can often keep scrolling while a
[long task](./tasks-microtasks-frames.md#long-tasks), a script that holds the
main thread for a long time, is running[^pipeline]. You see content that was
already drawn.

```mermaid
sequenceDiagram
    accTitle: Scrolling while a script is busy
    accDescr: In Chromium, while the main thread is busy with a long script, the compositor thread receives the scroll input and moves already drawn layers, so the screen still updates.
    participant U as User
    participant C as Compositor thread
    participant M as Main thread
    M->>M: long script runs
    U->>C: scroll gesture
    C->>C: move drawn layers
    C-->>U: new frame
    U->>C: click
    C->>M: pass the event on
    Note over M: click waits for<br/>the script to end
```

_Figure: In Chromium, scrolling can continue on drawn content, but a click
handler has to wait for the main thread._

The limit matters. An animation that a script draws frame by frame sets styles
from the main thread, so a busy main thread stops it. In Chromium, a CSS
animation of `transform` can run on the compositor thread, because the whole
animation is declared in advance[^rng]. A
[listener that may cancel scrolling](./dom-events.md#scrolling-must-not-wait)
also makes the compositor wait for your script.

Browsers choose which elements get layers, and their reasons differ. The
`will-change: transform` hint may make a browser create a layer early[^wc].

Layers are not free. Each one needs memory, and too many can hurt badly on a
small device[^webkit]. As a rough estimate, take 4 bytes per pixel, one each for
red, green, blue and transparency. Take a card of 360 by 120 CSS pixels, on a
screen with 3 device pixels per CSS pixel. It needs 360 × 120 × 3 × 3 × 4 =
1,555,200 bytes, about 1.6 MB. Real engines may split or compress surfaces, so
treat this as an order of magnitude. The `will-change` specification itself
warns against applying it to many elements, or leaving it on in a
stylesheet[^wc].

### What covers what

When boxes overlap, something has to be on top, and a positioned element can
take a `z-index` to influence that. Card A has `opacity: 0.99` and holds a menu
with `z-index: 9999`. Its neighbor, card B, has `z-index: 1`, and it covers the
menu. The larger number wins only inside its **stacking context**.

A stacking context is a group of elements that is painted as one unit. The
browser sorts the group's members among themselves. Then the whole group takes
one place in its parent's order[^zindex]. Nothing outside can slip between its
members, and no member can rise above the group's own place. The opacity makes
card A such a group, at level 0. The browser compares that 0 with card B's 1, so
B is on top. The menu's `9999` counts only against other things inside card A.

Within one context the painting order runs, roughly, from negative `z-index`, to
ordinary boxes, to positioned boxes at `auto` or `0`, to positive
values[^position].

The root element forms the first context. The rest are created by many
properties, often by accident. These are the usual
causes[^zindex][^contain][^wc]:

| Creates a stacking context                                                     | Note                                                                       |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `position: relative` or `absolute` with a `z-index` other than `auto`          | The case most people know                                                  |
| `position: fixed` or `sticky`                                                  | No `z-index` needed                                                        |
| A flex or grid item with a `z-index` other than `auto`                         | No positioning needed                                                      |
| `opacity` less than 1                                                          | `0.99` is enough                                                           |
| `transform`, `translate`, `rotate`, `scale`, `perspective` other than `none`   | Common in hover effects and animation                                      |
| `transform-style: preserve-3d`                                                 | Used for 3D effects[^transforms]                                           |
| `view-transition-name` other than `none`                                       | Names a part for a view transition[^vt]                                    |
| `filter`, `backdrop-filter`, `clip-path`, `mask` other than `none`             | Visual effects                                                             |
| `mix-blend-mode` other than `normal`, or `isolation: isolate`                  | `isolation` exists to do this                                              |
| `will-change` naming a property that would create one                          | Applies before anything changes                                            |
| `contain: layout` or `paint`, including `strict` and `content`                 | Clipping or isolation hints                                                |
| `content-visibility: auto` or `hidden`                                         | It turns on containment                                                    |
| An element in the _top layer_, such as an open popover or a fullscreen element | A separate layer above the page                                            |
| An animation of `opacity`, `transform` and the like                            | While it waits, runs or holds its end value (`fill-mode: forwards`)[^anim] |

One common list entry is out of date. MDN's list also names `container-type`,
which marks an element that
[container queries](../css-and-layout/responsive-design.md#container-queries)
measure[^zindex]. The current specification gives it style and size containment
and a formatting context, with no layout containment, which was dropped in
2024[^conditional]. None of those creates a stacking context, although an older
browser may still do it. Try it in the figure below, because your browser
answers for itself.

```figure
name: stacking-puzzle
alt:
  Two overlapping cards. A menu with z-index 9999 lives inside card A, and card
  B has z-index 1. Choosing a style for card A shows whether the menu or card B
  ends up on top.
guide:
  - "**Card A** is the parent of the menu. It has `position: relative`, and the
    list adds one more declaration to it."
  - "**Menu** has `z-index: 9999`. **Card B** is a neighbor with `z-index: 1`,
    drawn where it overlaps the menu."
  - "**The readout** asks your browser which box is on top at the point where
    the two overlap."
  - "**The checkbox** moves the menu out of card A, so that the two numbers are
    compared directly."
  - "Try `opacity: 0.99`. The card looks the same, yet the menu drops under card
    B. Then move the menu out, and it returns to the top."
```

_Figure: A tiny style on the parent decides whether 9999 beats 1._

To fix a buried menu, you have three honest options:

1. Remove the property that creates the context, if nothing needs it.
2. Raise the whole context, so that its level beats the neighbor's.
3. Move the menu out, either in the DOM or into the top layer.

The top layer is the sturdiest choice. An element there is painted after the
whole page, in a context whose parent is the root[^position]. An open element
with the `popover` attribute goes there[^zindex]. Popover has been _Baseline_
(supported by all major engines) since January 2025[^webstatus].

### Limiting the damage

By default the browser must assume that any change can affect the rest of the
page. The `contain` property lets you promise otherwise. **CSS containment**
comes in kinds[^contain]:

- `layout`: the inside of the box cannot affect layout outside, and the reverse.
- `paint`: nothing inside is drawn outside the box, so it is clipped.
- `size`: the box is sized as if it had no content.
- `style`: effects such as counters do not escape.

`contain: content` combines layout, paint and style. It suits a card that needs
no overflow. `layout` and `paint` also create a stacking context and become the
reference box for absolute and fixed children[^contain]. A tooltip that pokes
out of a `paint` box gets cut off.

[`content-visibility: auto`](../web-performance/list-virtualization.md#let-the-browser-skip-work)
goes further. While an element is far from the screen, the browser skips the
layout and paint of its contents[^contain][^cv]. The contents stay available to
find-in-page and tab order, and normally to screen readers[^contain][^cv]. The
specification lets a browser leave them out for screen readers in some
cases[^contain], so test it. A skipped element is sized as if it were empty, so
give it a placeholder with `contain-intrinsic-size`, or the scrollbar
jumps[^cv].

```css
.card {
  content-visibility: auto;
  contain-intrinsic-size: auto 120px; /* guess, then remember the real size */
}
```

As of December 2026, `contain` is widely available in all engines.
`content-visibility` has been Baseline since September 2025, with Chrome 108,
Firefox 130 and Safari 26. `contain-intrinsic-size` is widely
available[^webstatus]. A read of a size inside a skipped part can force the work
you hoped to avoid[^cv].

## Trade-offs

| Technique                       | Gain                                 | Cost or risk                                            |
| ------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| Animate `transform`, `opacity`  | No layout or paint per frame         | Neighbors do not move to make room                      |
| Batch reads before writes       | One layout instead of many           | Code has to split measuring from changing               |
| `will-change` on a few elements | The layer can be ready before motion | Memory, and a new stacking context                      |
| `contain`                       | Changes stay local                   | Clipping and containing-block surprises                 |
| `content-visibility: auto`      | Off-screen work is skipped           | Size guesses, scrollbar movement, later work on arrival |
| Fewer elements                  | Every layout and style pass shrinks  | A long list then needs code to draw only visible rows   |

Start with the first two rows, because they cost the least. Add `contain` where
nothing has to leave the box, and `content-visibility` where most of a long page
is off-screen. Keep `will-change` for a few elements whose animation starts late
in a recording.

Animating a `transform` changes only how a box looks, so text around it does not
reflow. When the layout really has to change, the
[_FLIP_ technique](../css-and-layout/motion-and-transitions.md#moving-something-that-changed-layout)
changes it once and then animates a `transform` from the old place to the new
one.

## Failure modes

The first two make the page slow. The last three cover or clip a menu or a
tooltip, so the user may not be able to use it at all.

- **Hidden forced layouts.** A library calls `getBoundingClientRect()` inside
  your loop, so your code looks clean while each pass still forces layout.
- **Layer explosion.** `will-change` on every list row uses memory that a phone
  does not have[^webkit].
- **Accidental context.** A hover effect adds `transform` to a card, and the
  card's menu starts hiding under its neighbor.
- **The `z-index` race.** A higher number never helps across contexts, so write
  down a few named levels.
- **Clipped overlay.** `contain: paint` or `content-visibility: auto` on a card
  cuts off a tooltip that used to overflow[^contain].

## In practice

Developer tools show each stage, so measure before changing code. The general
method is in
[Profiling](../../software-engineering/runtime-and-performance/profiling.md).

- **Forced layout.** Record in Chrome's Performance panel and read the Forced
  Reflow insight, which points to the calls[^thrash].
- **Layers.** Chrome's Layers panel lists each layer, why it exists and a memory
  estimate. It can also mark areas whose listeners may slow scrolling[^layers].
- **Safari.** Web Inspector's Layers tab shows layers, their reasons, memory and
  paint counts, and can flash repainted areas[^webkit].

## Worked example

**The situation.** A dashboard lists 500 cards. Each card has a menu button. On
load, a script makes every card 8 pixels taller than its content, and the page
freezes for a moment. A card menu also hides under the card below. The sizes and
the counts are givens of this exercise.

**Step 1: Record, then look for forced layout.** The recording shows a long
script with many layout blocks inside it, and the insight points at the loop
that reads `offsetHeight`.

**Step 2: Split reads from writes.** The loop becomes the batched version shown
above. It ran about 500 layouts before: the first read used a valid layout, the
other 499 forced one each, and the frame ran one more. Now it runs one layout,
for the frame.

**Step 3: Find the stacking context.** Every card has `position: relative`, and
gets `transform: translateY(-2px)` on hover, which creates a context. The menu's
`z-index` then only counts inside its card. The next card comes later in the
document, so it paints over the menu[^position].

**Step 4: Move the menu to the top layer.** The button stays a real button, and
the browser handles opening and closing.

```html
<button type="button" popovertarget="card-7-menu">Actions for card 7</button>
<div id="card-7-menu" popover>
  <button type="button">Rename</button>
  <button type="button">Archive</button>
</div>
```

A popover does not sit next to its button by itself. You position it with a
script or with CSS anchor positioning, which became Baseline only in December
2026[^webstatus]. Older browsers need a fallback.

**Step 5: Skip the cards nobody sees.** Add `content-visibility: auto` with
`contain-intrinsic-size: auto 120px` to each card. Two things depend on this.
Paint containment would clip a menu inside the card, but step 4 moved the menu
to the top layer. The script from step 2 would now read placeholder heights from
skipped cards[^contain]. So replace it with 8 pixels of CSS padding.

**Step 6: Decide against `will-change`.** Putting it on all 500 cards could need
500 × 1.56 MB, about 780 MB, by the estimate above. The hover lift is one short
movement of one card, so it needs no hint.

**What this did not solve.** The page still holds 500 cards in memory and in the
tree. If the list grows to 50,000,
[rendering only a window of rows](../web-performance/list-virtualization.md#rendering-a-window)
is the next step. In one sentence: the freeze came from reading between writes,
and the hidden menu came from a stacking context.

## In an interview

Bring it up when asked why a page is janky, why an animation stutters, or why
`z-index` does not work.

A short answer: "A style change can trigger layout, paint and compositing. I
animate `transform` and `opacity` because they can skip the first two. I batch
reads before writes, and I check stacking contexts before raising `z-index`."

Follow-ups to expect:

- **"Why can scrolling stay smooth while JavaScript runs?"** A compositor thread
  moves drawn layers without the main thread. Touch and wheel listeners that can
  cancel scrolling break this.
- **"Why not make everything a layer?"** Each layer costs memory and management.
- **"How do you find layout thrashing?"** Record a performance trace and look
  for layout inside script, then move the reads before the writes.

## Self-check

<details>
<summary>Which stages run for a change of width, color, and transform?</summary>

Width runs style, layout, paint and compositing. Color skips layout. A transform
on an element with its own layer skips layout and paint.

</details>

<details>
<summary>Why does a loop that reads offsetWidth after writing a style run slowly?</summary>

The read must return the current value, so the browser runs layout at once. Each
new write makes the layout out of date again, so every pass pays for layout.

</details>

<details>
<summary>A menu with z-index 9999 hides under a neighbor with z-index 1. Why?</summary>

An ancestor of the menu formed a stacking context that sits lower than the
neighbor. The 9999 only orders the menu inside that context.

</details>

## Related

- [From HTML to Pixels](./html-to-pixels.md) — the full path that produces the
  first frame.
- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md) — when your
  script runs relative to layout and paint.
- [Events in the DOM](./dom-events.md) — why some listeners delay scrolling.
- [Profiling](../../software-engineering/runtime-and-performance/profiling.md) —
  how to measure before you change code.

## Sources

[^pipeline]:
    Paul Lewis. "Rendering performance." web.dev, updated 2023.
    <https://web.dev/articles/rendering-performance>

[^rng]:
    Chris Harrelson. "RenderingNG architecture." Chrome for Developers. Accessed
    December 2026.
    <https://developer.chrome.com/docs/chromium/renderingng-architecture>

[^thrash]:
    Jeremy Wagner, Paul Lewis, Barry Pollard. "Avoid large, complex layouts and
    layout thrashing." web.dev, 2015, updated 2025.
    <https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing>

[^irish]:
    Paul Irish. "What forces layout / reflow." GitHub Gist, updated 2020.
    <https://gist.github.com/paulirish/5d52fb081b3570c81e3a>

[^webkit]:
    Devin Rousso, Ross Kirsling, Simon Fraser. "Layers Tab." Web Inspector
    Reference, WebKit, updated 2021.
    <https://webkit.org/web-inspector/layers-tab/>

[^layers]:
    Dale St. Marthe. "Layers panel: Explore the layers of your website." Chrome
    DevTools documentation, updated 2024.
    <https://developer.chrome.com/docs/devtools/layers>

[^wc]:
    W3C CSS Working Group. "CSS Will Change Module Level 1." Editor's
    Draft, 2022. <https://drafts.csswg.org/css-will-change/>

[^position]:
    W3C CSS Working Group. "CSS Positioned Layout Module Level 4." Editor's
    Draft. Accessed December 2026. <https://drafts.csswg.org/css-position-4/>

[^zindex]:
    MDN. "Stacking context." 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Positioned_layout/Stacking_context>

[^contain]:
    W3C CSS Working Group. "CSS Containment Module Level 2." Editor's Draft.
    Accessed December 2026. <https://drafts.csswg.org/css-contain-2/>

[^conditional]:
    W3C CSS Working Group. "CSS Conditional Rules Module Level 5." Editor's
    Draft. Accessed December 2026.
    <https://drafts.csswg.org/css-conditional-5/>. The 2024 decision is in issue
    10544: <https://github.com/w3c/csswg-drafts/issues/10544>

[^transforms]:
    W3C CSS Working Group. "CSS Transforms Module Level 2." Editor's Draft.
    Accessed December 2026. <https://drafts.csswg.org/css-transforms-2/>

[^vt]:
    W3C CSS Working Group. "CSS View Transitions Module Level 1." Editor's
    Draft. Accessed December 2026.
    <https://drafts.csswg.org/css-view-transitions-1/>

[^anim]:
    W3C CSS Working Group. "Web Animations." Editor's Draft, section "Side
    effects of animation." Accessed December 2026.
    <https://drafts.csswg.org/web-animations-1/>

[^cv]:
    Una Kravets, Jeremy Wagner, Vladimir Levin. "content-visibility: the new CSS
    property that boosts your rendering performance." web.dev, 2020,
    updated 2025. <https://web.dev/articles/content-visibility>

[^webstatus]:
    Web Platform Status. Feature data. Accessed December 2026.
    <https://webstatus.dev/features/content-visibility>,
    <https://webstatus.dev/features/contain>,
    <https://webstatus.dev/features/contain-intrinsic-size>,
    <https://webstatus.dev/features/popover>,
    <https://webstatus.dev/features/anchor-positioning>
