---
title: Motion and Transitions
summary:
  How a web page animates a change, what each technique costs, and how to keep
  motion useful, interruptible, and safe for people it makes ill.
type: concept
status: reviewed
tags: [frontend, css, animation, accessibility, performance]
last-verified: 2026-12-30
aliases: [CSS animation, web animation]
terms:
  Easing function: "#transitions-and-keyframes"
  Compositor-only animation: "#cheap-and-costly-properties"
  FLIP technique: "#moving-something-that-changed-layout"
  View transition: "#view-transitions"
  Reduced motion: "#people-who-need-less-motion"
requires:
  - ../browser/layout-paint-composite.md
---

# Motion and Transitions

## TL;DR

- Animate to show what changed: where an item went, or where a panel came from.
  Motion that explains nothing only makes people wait.
- A CSS transition animates from the old style to the new one. Keyframe
  animations and the Web Animations API play a path that you define.
- `transform` and `opacity` can usually run without new layout or paint. To
  animate a layout change, use **FLIP** (First, Last, Invert, Play) or a **view
  transition**.
- A fixed curve restarts when it is interrupted. A **spring** keeps the current
  speed, so it suits gestures and controls that people change their mind about.
- Some people get dizzy or sick from movement. Honor `prefers-reduced-motion`,
  let people stop motion that runs by itself, and never flash more than three
  times a second.

## Why it matters

A browser applies a change at once. A list is sorted, and every row is somewhere
else in the next frame. The user has to read the list again to find the row they
were looking at. A short movement can carry the eye from the old place to the
new one.

There is evidence for this, with limits. Heer and Robertson ran experiments with
24 people on transitions between charts[^heer]. People tracked marked items more
accurately with a 1.25-second animated transition than with an instant switch.
That study is about charts, so it does not show that every menu needs an
animation.

## How it works

### What motion is for

Separate motion that explains from motion that decorates. The first shows a
cause or a relation, as when a menu grows from the button that opened it. The
second carries no information, like a background that drifts, so each use needs
a reason. For durations, two large
[design systems](../frontend-in-practice/design-systems.md) publish scales:

| Use                  | Carbon (IBM)[^carbon] | Material (Google)[^material] |
| -------------------- | --------------------- | ---------------------------- |
| Buttons, small fades | 70 to 110 ms          | 50 to 200 ms (short)         |
| Panels, menus        | 150 to 240 ms         | 250 to 400 ms (medium)       |
| Large areas          | 400 to 700 ms         | 450 to 600 ms (long)         |

The rows are a rough match by size of change, because the two systems name their
steps differently. Both are design guidance from a vendor and neither is a
measured law. The shared idea is that a bigger change over a longer distance
gets more time. Anything a person does many times a day should sit at the short
end.

### Transitions and keyframes

A CSS _transition_ watches a property. When its value changes, for example on
`:hover` or when a class is added, the browser animates from the current value
to the new one[^specs]. You describe only the two ends, as in
`transition: transform 200ms ease-out`.

A CSS _animation_ is different because it plays a list of `@keyframes` that you
write. It needs no change of value to start, it can have many steps, and it can
repeat[^specs]. Use a transition for a change of state, and a keyframe animation
for a sequence or a loop such as a spinner.

The [Web Animations API](https://drafts.csswg.org/web-animations-1/) does the
same from script[^waapi]. `element.animate()` takes the keyframes at run time
and returns an object that you can pause, reverse, cancel, and wait for.

All three need an _easing function_, which maps the share of time that has
passed to the share of the distance covered. A panel has 300 ms to travel 200
px. After 100 ms, `linear` has moved it a third of the way, about 67 px, because
it keeps one speed. `ease-out` has moved it 98 px, almost half. It starts fast
and slows down, so it answers a click at once and settles gently.
`cubic-bezier()` describes a curve with two control points.

`linear()` describes a curve as a list of points joined by straight
lines[^specs]. With enough points, it can draw shapes that one Bézier curve
cannot, such as an overshoot that swings back. It has been in all three browser
engines since December 2023[^support].

#### Arriving and leaving

An element that has just appeared has no old value to start from, so a
transition does nothing. `@starting-style` supplies that first value. A
_discrete_ property such as `display` has no values in between, so it also needs
`transition-behavior: allow-discrete` to wait for the fade to finish[^specs].

```css
dialog {
  opacity: 0;
  transition:
    opacity 200ms,
    display 200ms allow-discrete,
    overlay 200ms allow-discrete;
}
dialog[open] {
  opacity: 1;
  @starting-style {
    opacity: 0;
  }
}
```

As of December 2026, `@starting-style` works in Chromium 117, Firefox 129, and
Safari 17.5, so the entry fade is safe[^support]. The exit fade of a dialog is
not. Firefox does not yet animate `display`. Safari does from version 18, but
Safari 27 turns that off for dialogs and popovers. `overlay`, which keeps a
closing dialog above the page, is Chromium only[^support].

An instant close is a fine fallback. When the exit matters everywhere, run it
with `animate()` and call `dialog.close()` after `finished` resolves. Test every
way of closing, because your function runs only when your code calls it.

### Cheap and costly properties

The browser turns styles into pixels in
[three kinds of work](../browser/layout-paint-composite.md#three-kinds-of-work):
layout computes boxes, paint fills pixels, and compositing assembles finished
layers. A change to `width` or `top` needs layout again on every frame. A change
to `color` needs paint.

A _compositor-only animation_ changes only what the last step can do by itself,
which in practice means `transform` and `opacity`. CSS animations and Web
Animations of these are typically run by a separate compositor thread[^webdev].
They can keep moving while JavaScript blocks the
[main thread](../browser/tasks-microtasks-frames.md#one-thread-for-everything).
An animation that you drive by hand with
[`requestAnimationFrame`](../browser/tasks-microtasks-frames.md#where-a-frame-fits)
stops whenever that thread is busy, because your code runs there. If a script
takes 400 ms to parse a report, a spinner driven by hand stands still for all of
it. A CSS spinner that rotates with `transform` can keep turning.

"Typically" matters, because browsers decide this case by case. `will-change`
asks for a [separate layer](../browser/layout-paint-composite.md#layers) in
advance. Each layer costs memory, so add it where you measured a problem.

### Moving something that changed layout

A sorted row has no `transform` to animate, because layout moved it. Paul Lewis
named the _FLIP technique_[^flip], which turns that layout change into a
`transform` animation:

1. **First.** Read where the element is drawn now.
2. **Last.** Make the change, then read where it landed.
3. **Invert.** Apply a `transform` of First minus Last, so it looks unmoved.
4. **Play.** Animate the `transform` to zero.

Suppose a row is 224 px down and the sort moves it to the top, at 0 px. The
inversion is $224 - 0 = 224$ px downward, so the row is drawn where it started.
Animating from `translateY(224px)` to `translateY(0)` then carries it up, and
layout ran only once.

```figure
name: flip-steps
alt:
  Four boxes in a column and a table of their positions. Buttons reorder the
  boxes, measure them, push them back with a transform, and play the movement.
guide:
  - "**The column** is real page layout. The boxes are reordered in the DOM, not
    redrawn."
  - "**First and Last** are measured with `getBoundingClientRect`, in pixels
    from the top of the column."
  - "**Invert** is First minus Last. A dashed box is drawn away from its layout
    place by that amount."
  - "**Play** takes 1.5 seconds here, much slower than a real interface, so that
    you can watch it. With reduced motion turned on, the boxes do not travel."
  - "**Try:** run all four steps. Then run them again and press “1 first” while
    the boxes move. The new First values are the positions on screen."
```

_Figure: After “invert” the page already has its new layout, and only the
drawing still shows the old one._

The boxes start as A, B, C, D, 48 px apart. Step 2 reorders them to C, A, D, B,
so C goes from 96 to 0 and its inversion is +96. A goes from 0 to 48 and gets
−48. Stop after step 3, and the column reads A, B, C, D again.

The same steps in code, for a list that any function reorders:

```ts
function animateReorder(list: HTMLElement, change: () => void): void {
  const items = [...list.children] as HTMLElement[];
  // First: includes the transform of a movement that is still running.
  const first = items.map(el => el.getBoundingClientRect().top);
  for (const el of items) el.getAnimations().forEach(a => a.cancel());
  change();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Read every Last position before starting any animation.
  const delta = items.map(
    (el, i) => first[i]! - el.getBoundingClientRect().top,
  );
  items.forEach((el, i) => {
    if (delta[i] === 0) return;
    el.animate(
      [{ transform: `translateY(${delta[i]}px)` }, { transform: "none" }],
      { duration: 250, easing: "ease-out" },
    );
  });
}
```

`getBoundingClientRect` includes transforms[^cssom], which is why the first read
sees a row in mid-flight. The cancel must come before the second read, or Last
would include the old movement. Reading after `change()` also
[forces layout](../browser/layout-paint-composite.md#reading-that-forces-layout),
so keep all the reads together.

### View transitions

FLIP moves elements that survive the change. It cannot easily fade one screen
into another, because the old content is gone. A _view transition_ solves this
with pictures: the browser captures the old state, you change the DOM, and it
animates between the two[^vtspec].

```ts
if (document.startViewTransition) document.startViewTransition(showNextScreen);
else showNextScreen();
```

The default is a cross-fade of 0.25 seconds[^vtspec]. An element with its own
`view-transition-name` is captured separately, so it can move from its old place
to its new one. Each name must be unique among rendered elements, or the whole
transition is skipped[^mdn]. CSS can restyle the generated
`::view-transition-old()` and `::view-transition-new()` pictures. Named elements
travel across the screen, so remove that movement for people who ask for less.

```mermaid
sequenceDiagram
    accTitle: A view transition within one document
    accDescr: The page asks for a transition. The browser captures the old state and freezes rendering, the page changes the DOM, and the browser animates to the new content.
    participant P as Page
    participant B as Browser
    P->>B: startViewTransition(update)
    Note over B: capture old state<br/>screen freezes
    B->>P: run update
    P-->>B: DOM changed
    Note over B: capture new state
    B->>B: animate old to new
    B-->>P: finished
```

_Figure: The screen stays frozen while your update runs, so slow work belongs
before the call._

The capture has consequences that you should design for[^vtspec]:

- **The page holds still** while the update runs. Fetch data first, then start
  the transition. A browser may skip the animation if the update is too slow.
- **Clicks do not reach elements** during the freeze or, for captured elements,
  during the animation. The whole page is captured by default, so keep it short.
- **A second transition does not blend in.** The running one is skipped to its
  end, so rapid input causes jumps.
- **A hidden document gets no animation**, although the update still runs[^mdn].

For
[two separate pages](../components-and-state/client-side-routing.md#staying-a-multi-page-site)
on the same origin, no script is needed. Both pages opt in with CSS, and the
browser animates the navigation[^mdn]:

```css
@media (prefers-reduced-motion: no-preference) {
  @view-transition {
    navigation: auto;
  }
}
```

| Feature, as of December 2026    | Chromium | Firefox    | Safari     |
| ------------------------------- | -------- | ---------- | ---------- |
| Same-document view transitions  | 111      | 144        | 18         |
| Cross-document view transitions | 126      | 162        | 18.2       |
| Element-scoped (one subtree)    | 147      | No support | No support |
| Scroll-driven animations        | 115      | 159        | 26         |

The numbers are the first versions with support[^support]. Cross-document
support is new, because Firefox 162 shipped on 8 December 2026. People on older
versions get an ordinary page load.

### Scroll as the clock

A _scroll-driven animation_ uses scroll position in place of time[^mdn].
`animation-timeline: scroll()` follows a scroll container, which suits a reading
progress bar, and `view()` follows one element across the visible area.
Scrolling back runs it backwards. Backgrounds that move at a different speed
from the content, known as parallax, can trigger dizziness and nausea[^wcag].

### Springs, gestures, and interruption

People interrupt. They close a panel while it is still opening, or they release
a dragged card while their finger is moving. The animation then has to start
from a position and a _velocity_, which is the speed and direction of movement.

An interrupted CSS transition starts again from the current value. When it goes
straight back, the specification also shortens it, in proportion to how far the
first one got[^specs]. Position stays continuous. Velocity does not, because the
new curve begins with its own speed.

A _spring_ computes each next step from the current position, the velocity, and
the target, as a weight on a real spring would move. Changing the target keeps
the velocity. Apple engineers give this as the reason their frameworks use
springs for gestures[^spring]. The chart compares both for a panel that is sent
back after 100 ms.

```chart
type: line
title: A panel sent back before it arrives
subtitle: Target 200 px, reversed at 100 ms
unit: px
labels: [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300, 320, 340, 360, 380, 400]
xLabel: Time in ms
yLabel: Distance from the start
series:
  - name: CSS transition
    values: [0, 22, 42, 62, 80, 98, 77, 58, 41, 26, 14, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  - name: Spring
    values: [0, 13, 41, 72, 100, 124, 130, 117, 98, 78, 60, 46, 34, 25, 18, 13, 9, 7, 5, 3, 2]
source:
  Calculation, `scripts/experiments/motion-and-transitions.ts` (300 ms
  `ease-out`, and a spring without bounce whose period is 0.3 s).
```

_Figure: The transition turns in a sharp corner, and the spring slows down,
turns, and comes back in a curve._

In this calculation the transition goes from 851 px/s forward to 1,148 px/s
backward in an instant. The spring keeps 1,080 px/s through the change, so it
travels on to 131 px before it turns. The price is that a spring has no fixed
end, only a tail that gets closer and closer.

CSS has no spring keyword, but you can sample a spring ahead of time into
`linear()`. For the script's bouncy spring over 600 ms, this list stays within
5.7% of the distance:

```css
linear(0, 0.294, 0.738, 1.011, 1.094, 1.074, 1.031, 1.002, 0.992, 0.992, 1)
```

With 31 points the error stays within 1%. A sampled spring keeps the shape and
loses the main advantage, because the curve is fixed before a gesture begins.
For real velocity handoff, compute the spring in script and feed it the speed of
the [pointer](../browser/dom-events.md#pointer-mouse-and-touch).

### People who need less motion

The _vestibular system_, which starts in the inner ear, gives you your sense of
balance. In people with a vestibular disorder, movement on screen can cause
dizziness, nausea, and headaches. The reaction can be bad enough that a person
needs bed rest[^wcag].

Operating systems have a setting for this, and CSS reads it as
`prefers-reduced-motion`, one of the
[user preference media queries](./responsive-design.md#more-than-width).
_Reduced motion_ means removing or replacing movement, especially scaling and
panning of large areas[^mdn]. It does not require removing every change. A fade
can often replace a slide and still say that something arrived.

The safest pattern puts movement inside
`@media (prefers-reduced-motion: no-preference)`, as the view transition rule
above does, so it reaches only people who have not asked for less. Script needs
the same check. The
[Web Content Accessibility Guidelines](../accessibility-and-languages/testing-accessibility.md#what-the-standard-asks)
(WCAG) add three rules[^wcag]:

| Criterion                         | Level | What it asks                                                                                             |
| --------------------------------- | ----- | -------------------------------------------------------------------------------------------------------- |
| 2.2.2 Pause, Stop, Hide           | A     | Motion that starts by itself, lasts over 5 s, and sits beside content can be paused, stopped, or hidden. |
| 2.3.1 Three Flashes               | A     | Nothing flashes more than three times a second, unless below set thresholds.                             |
| 2.3.3 Animation from Interactions | AAA   | Non-essential motion that an action triggers can be turned off.                                          |

2.2.2 allows an exception where the movement is essential. A carousel that
advances by itself beside other content therefore needs a control such as a
pause button. The flash rule protects people whose seizures are triggered by
flashing light, and saturated red flashes have their own test[^wcag].

Setting every duration to zero is a poor substitute. Code that waits for
`transitionend` may never hear it, so replace each effect on purpose.

## Trade-offs

| Tool                    | Good for                               | Costs and limits                                      |
| ----------------------- | -------------------------------------- | ----------------------------------------------------- |
| CSS transition          | A change between two states            | Cannot keep velocity                                  |
| CSS keyframes           | Loops and fixed sequences              | Hard to adjust once running                           |
| Web Animations API      | Values known only at run time, control | More code, and you own cleanup                        |
| FLIP                    | Items that move or reorder             | Measures layout, and scaling distorts text            |
| View transition         | Whole screens, page navigations        | Freezes the page, blocks clicks, skips on a new start |
| Spring in script        | Drag, swipe, constant interruption     | Runs on the main thread when driven by frames         |
| Scroll-driven animation | Progress tied to scrolling             | Newer, and easy to overuse                            |

Start with a CSS transition, and leave it only for a reason. Use FLIP when
layout moved the element, and a view transition when the old content is gone.
Use a spring when a finger hands over its speed or people often change their
mind halfway.

## Failure modes

- **A leftover `fill: "forwards"`.** The animation keeps overriding the style
  after it ends. Call `commitStyles()` to write the result, then
  `cancel()`[^waapi].
- **Duplicate transition names.** A list template gives every card the same
  `view-transition-name`, and the transition is skipped. The user sees a plain
  change, and the only sign is the rejected `ready` promise[^mdn].
- **Animating what is gone.** A framework removes an element before your exit
  animation starts. The animation has to run before the removal, so the removal
  must wait for it.
- **Invisible but clickable.** A panel at `opacity: 0` still takes clicks and
  focus, so a person can press a control that they cannot see. Finish with
  `display: none`, or remove it.

## Worked example

**The situation.** A support tool shows a queue of tickets. Each row is 48 px
high with an 8 px gap. A button sorts by priority, and an agent may press
another sort button before the rows stop. These are givens of the exercise, not
a real product. Your job is to show where each ticket went, without slowing the
agent.

**Step 1 — Decide whether to animate.** Agents follow one ticket through the
sort, so the movement explains something. They do it many times a day, so it
must be short. Pick 250 ms with `ease-out`, near the middle steps in both scales
above.

**Step 2 — Choose the tool.** Every row survives the sort and only moves, so
FLIP fits. A view transition would need a unique name per row, and it would
ignore clicks on the rows while they move.

**Step 3 — Do the arithmetic.** Neighboring rows are $48 + 8 = 56$ px apart. A
ticket at index 4 starts at $4 \times 56 = 224$ px. The sort moves it to index
0, so its inversion is $+224$ px.

**Step 4 — Handle the second click.** After 100 ms, `ease-out` has covered more
than half the way, and the ticket is drawn at 96 px. A second sort sends it to
index 2, which is at 112 px. Measuring the drawn position gives an inversion of
$96 - 112 = -16$ px, and the row continues from where the eye is. A version that
remembers layout positions would compute $0 - 112 = -112$ px, and the row would
jump from 96 px to 0 before moving.

**Step 5 — Handle reduced motion.** `animateReorder` returns right after the
change, so rows swap at once.

**Step 6 — Name what this did not solve.** Velocity still changes abruptly on
the second click, which is acceptable over 250 ms. A screen reader gets nothing
from the animation, so
[announce the new sort order](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
in text. Test that
[keyboard focus](../accessibility-and-languages/keyboard-and-focus.md#everything-by-keyboard)
survives the move in your framework.

**The result.** A 250 ms FLIP that measures drawn positions follows the ticket
through repeated sorts. People who asked for less motion see an instant swap.

## In an interview

**Bring it up when** a design reorders, adds, or removes content, or when it
uses drag gestures or page transitions.

**Say it in one breath:** "I'll animate only where it explains a change, with
`transform` and `opacity` so it stays off layout. Layout changes get FLIP or a
view transition, and reduced motion gets an instant or fading version."

**Then name the cost you are accepting.** For example, a view transition is
little code, but it ignores clicks while it runs.

**Expect these follow-ups:** a drawer reversed halfway, the exit of an element
that is being removed, and what changes for reduced motion.

## Self-check

<details>
<summary>A row moves from 56 px to 280 px. What transform do you apply at the invert step, and why?</summary>

`translateY(-224px)`, which is First minus Last. Layout already placed the row
at 280 px, so drawing it 224 px higher shows it at 56 px. Animating the
transform to zero then moves it down.

</details>

<details>
<summary>Your dialog fades in everywhere but disappears instantly in Firefox. Why?</summary>

The entry uses `@starting-style`, which all three engines support. The exit
needs `display` to stay visible until the fade ends, and Firefox does not
animate `display` as of December 2026. Animate with `element.animate()` and
close afterwards if the exit matters. Safari 27 also closes a dialog at once.

</details>

<details>
<summary>A hero image moves slowly by itself for 20 seconds next to the article text. What is required?</summary>

WCAG 2.2.2 (level A) applies, because the motion starts automatically, lasts
over five seconds, and sits beside other content. Readers need a way to pause,
stop, or hide it. Honoring `prefers-reduced-motion` does not replace that
control.

</details>

## Related

- [Layout, Paint, and Compositing](../browser/layout-paint-composite.md) — why
  some properties are cheap to animate and others are not.
- [Tasks, Microtasks, and Frames](../browser/tasks-microtasks-frames.md) — the
  frame budget that a script-driven animation has to meet.
- [Events in the DOM](../browser/dom-events.md) — the pointer events behind a
  drag, which supply a spring with its velocity.
- [Responsive Design](./responsive-design.md) — the other user preferences that
  media queries report.

## Sources

[^webdev]:
    Google, web.dev. "Why are some animations slow?" Accessed December 2026.
    <https://web.dev/articles/animations-overview>

[^heer]:
    Jeffrey Heer, George G. Robertson. "Animated Transitions in Statistical Data
    Graphics." IEEE Transactions on Visualization and Computer Graphics
    (InfoVis), 2007.
    <https://idl.cs.washington.edu/files/2007-AnimatedTransitions-InfoVis.pdf>

[^carbon]:
    IBM. "Motion: Overview." Carbon Design System. Accessed December 2026.
    <https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview>

[^material]:
    Google. "Motion." Material Components for Android, theming documentation.
    Accessed December 2026.
    <https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md>

[^specs]:
    CSS Working Group. "CSS Transitions" Level 1 and Level 2, "CSS Animations
    Level 1", and "CSS Easing Functions Level 2." Editor's drafts, accessed
    December 2026. <https://drafts.csswg.org/css-transitions-1/>,
    <https://drafts.csswg.org/css-transitions-2/>,
    <https://drafts.csswg.org/css-animations-1/>,
    <https://drafts.csswg.org/css-easing-2/>

[^spring]:
    Apple. "Animate with springs." WWDC 2023, session 10158.
    <https://developer.apple.com/videos/play/wwdc2023/10158/>

[^support]:
    web-platform-dx, Web Platform Status, MDN, browser-compat-data 8.1.14, and
    the Firefox and WebKit bugs on animating `display`. Accessed December 2026.
    <https://bugzilla.mozilla.org/show_bug.cgi?id=1834877>,
    <https://bugs.webkit.org/show_bug.cgi?id=311648>,
    <https://webstatus.dev/features/cross-document-view-transitions>,
    <https://webstatus.dev/features/view-transitions>,
    <https://webstatus.dev/features/scroll-driven-animations>,
    <https://webstatus.dev/features/starting-style>,
    <https://webstatus.dev/features/linear-easing>,
    <https://unpkg.com/@mdn/browser-compat-data@8.1.14/data.json>

[^flip]:
    Paul Lewis. "FLIP Your Animations." Aerotwist, 2015.
    <https://aerotwist.com/blog/flip-your-animations/>

[^waapi]:
    CSS Working Group. "Web Animations." Editor's draft, accessed December 2026.
    <https://drafts.csswg.org/web-animations-1/>

[^cssom]:
    CSS Working Group. "CSSOM View Module." Editor's draft, accessed
    December 2026. <https://drafts.csswg.org/cssom-view/>

[^vtspec]:
    CSS Working Group. "CSS View Transitions Module Level 1." Editor's draft,
    accessed December 2026. <https://drafts.csswg.org/css-view-transitions-1/>

[^mdn]:
    MDN. "Using the View Transition API", "CSS scroll-driven animations", and
    "prefers-reduced-motion". Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API/Using>,
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Scroll-driven_animations>,
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion>

[^wcag]:
    W3C Web Accessibility Initiative. "Understanding WCAG 2.2": success criteria
    2.2.2, 2.3.1, and 2.3.3. Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html>,
    <https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html>,
    <https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html>
