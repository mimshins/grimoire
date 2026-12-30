---
title: Design an Infinite Feed
summary:
  The browser side of a social feed that never ends. The deciding question is
  how long a reader stays, because every post kept on the page costs memory and
  work.
type: problem
status: reviewed
tags: [frontend, performance, accessibility, rendering, state-management]
last-verified: 2026-12-30
requires:
  - ../web-performance/list-virtualization.md
  - ../components-and-state/server-state.md
  - ../components-and-state/optimistic-updates.md
---

# Design an Infinite Feed

## TL;DR

- Send the first 20 posts as ready-made HTML, then fetch older ones with a
  **cursor**, a marker for the last post you have.
- For long sessions, keep **only the posts near the screen** on the page, and
  each post's data once.
- The deciding requirement is that post 500 must cost the page about as much as
  post 20. The price is that you now own scrolling, focus, and return position.
- For short sessions, use one growing list. For a few pages, use plain links.

## The problem

"Design the home feed of a social app, as it runs in a web browser. Posts have
text, images, or video. People like posts, new posts keep arriving, and the list
never seems to end."

A _feed_ is one long list of posts from accounts you follow. This is a
_frontend_ question: what the browser shows, remembers, and asks for. Assume the
server collects the posts, which is
[Design a News Feed](../../system-design/interview-problems/news-feed.md).

Showing 20 posts is easy, but the reader keeps scrolling while other things
change. The browser keeps an object in memory for every piece of the page. These
objects are _elements_, and the tree of them is the
[DOM](../browser/html-to-pixels.md). A list that only grows gets slow, while
removing posts takes away things that the Back button and a screen reader expect
to find. And anything inserted above the reader can push the text away.

## Requirements

**It must** do the following:

- show the feed and load older posts
- open one post and return to the same place
- announce new posts, show likes, and play video
- work with a keyboard and a screen reader, software that reads the page aloud
- keep the footer links reachable

**How well.** These are givens of the exercise:

- The typical device is a mid-range phone, 390 by 844 _CSS pixels_, the unit of
  web layout. Each CSS pixel is drawn with 3 × 3 real pixels.
- The network carries 200 KB a second. One request and answer, a _round trip_,
  takes 150 ms before any data.
- The biggest thing on the first screen appears within 2.5 seconds. This is
  [Largest Contentful Paint](../web-performance/core-web-vitals.md#loading), and
  2.5 seconds is Google's line for "good"[^lcp].
- Keen readers go through **500 posts** in one visit, and the page stays as
  responsive at post 500 as at post 20.
- Content never moves unless the reader did something.
- On average a post has 30 elements, 2 KB of data, and a height of 600 CSS
  pixels. Seven posts in ten have an image of about 100 KB.

**Out of scope:** ranking, delivery,
[writing posts](../components-and-state/forms.md), and native apps.

**Assumptions,** each worth saying aloud:

- _The reader is signed in,_ so no shared cache can hold the finished page.
- _Order is newest first._ Where a ranked order matters, the text says so.
- _The server sends each image's width and height,_ since it received the file.

## Estimates

**Elements.** 500 × 30 = **15,000 elements**. A large DOM can lengthen the
browser's styling and layout work, which delays its reaction to taps, and it
uses more memory[^dom].

**Data.** 500 × 2 KB = **1 MB**, fetched in only 25 requests. _Decides:_ keeping
data is cheap, so limit what is drawn.

**Images.** To draw an image, the browser _decodes_ the file into a grid of
pixels. A square image served at the screen's full width is 1,170 × 1,170 real
pixels. At 4 bytes each (red, green, blue, opacity)[^pixels] that is **5.5 MB**,
from a 100 KB file. All 500 × 0.7 = 350 images decoded at once would take **1.9
GB**. That is an upper bound, which assumes that the browser keeps every one.
You cannot tell it which to drop, so do not depend on that.

**A window instead.** An 844-pixel screen can touch 3 posts of 600 pixels. Add 5
spare posts above and below, and the page holds **13**. That is 390 elements,
however far the reader goes. Seven in ten is 9.1, so allow for 10 images, or 55
MB decoded. If all 13 have one, it is 71 MB.

**First screen.** Count only round trips and transfer time. The givens are 30 KB
of server HTML, 20 KB of styles, and a 100 KB first image. A script-built page
starts with 2 KB of HTML and also needs 300 KB of script and 40 KB of data.

| Way to build the first page     | Steps one after another             | Time   |
| ------------------------------- | ----------------------------------- | ------ |
| Server sends HTML with posts    | HTML, then styles and image         | 1.05 s |
| Script builds it in the browser | HTML, then script, then data, image | 2.91 s |

The first moves 150 KB in 2 round trips. The second moves 462 KB in 4, because
the script must arrive before the data is requested. _Decides:_ the second
misses 2.5 seconds, so the server writes the first page in every solution.

## Three solutions

All three use the same server interface:

```text
GET    /v1/feed?limit=20&before=<cursor>   -> { posts, nextCursor, headCursor }
GET    /v1/feed/newer?after=<headCursor>   -> { count }
GET    /v1/posts?ids=<id>,<id>             -> { posts }
PUT    /v1/posts/<id>/like                 -> { likeCount, likedByMe }
DELETE /v1/posts/<id>/like                 -> { likeCount, likedByMe }
```

Each post carries an ID, author, time, text, like count, and whether you liked
it. An image or video also carries its address, width, height, and a text
description, and a video has a still picture called a _poster_. Likes, the newer
count, and fetching by ID go beyond the News Feed design.

**Cursors.** A _cursor_ is an opaque string that names a place in the list. The
obvious alternative, "give me page 3", counts from the top. Five new posts push
everything down, so page 3 repeats five posts. A deleted post pulls everything
up, so page 3 skips one. A cursor asks for posts older than a named place, so
neither change shifts it
([cursor pagination](../../system-design/core-concepts/api-design.md#pagination)).
It records a time and an ID, so it works even if that post is deleted. Deletes
can shorten a page, so only `nextCursor: null` means the end. The _head cursor_
names the newest post. Duplicates can still occur, for example when a ranked
order changes, so the client keeps a set of shown IDs.

**Likes** use `PUT` and `DELETE`, which state the result you want, so a
[retry is harmless](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).

**Images without jumps.** Until an image file starts to arrive, the browser does
not know its size, so the text below jumps when it does. Iris is reading a line
below a square image that is still missing from her screen. When the image
arrives, it takes 390 pixels and pushes her line down by almost half of the
844-pixel screen.

Write the real `width` and `height` on the `<img>`, and set CSS
`width: 100%; height: auto`. The browser then reserves a box of the right
shape[^cls]. See
[room before it arrives](../web-performance/images-and-fonts.md#room-before-it-arrives).
Add [`loading="lazy"`](../web-performance/loading-priorities.md#lazy-loading) to
images below the first screen, which delays the download until they are near. On
the first image it would start the most important download late[^lazy].

### Solution 1 — Server pages with a load more link

Every page of the feed is an ordinary web page with 20 posts and, at the bottom,
a link to the next one: `<a href="/feed?before=…">Older posts</a>`. No script is
needed to read it.

**Loading the feed:**

1. The browser asks for `/feed`.
2. The server writes 20 posts into HTML, each an `<article>` with a heading that
   names the author. This is
   [rendering on each request](../rendering-and-architecture/where-to-render.md#rendering-on-each-request).
3. The browser draws the text and fetches the first image.
4. The reader follows "Older posts", and the cycle repeats.

**Liking** is a button in a small form, so it works without script. A form can
send only `GET` or `POST`[^form], so the web server takes a `POST`. Protect it
against
[cross-site request forgery](../../system-design/security/cross-origin-requests.md#cross-site-request-forgery),
where another site sends the form in the reader's name. A short script can then
send the request in the background, which is
[progressive enhancement](../frontend-in-practice/browser-support.md#working-without-it).

**Returning from a post** is the browser's job, because a post is a separate
page. On Back the browser can restore the feed from the
[back/forward cache](../components-and-state/client-side-routing.md#staying-a-multi-page-site),
a snapshot of the whole page in memory[^bfc]. That is not guaranteed, and a page
sent with `Cache-Control: no-store`, common when signed in, can be left
out[^bfc]. So the URL must be enough to rebuild the page. Page one has no cursor
in its address, so a rebuilt page one can show newer posts.

```mermaid
flowchart TD
    accTitle: Server-rendered feed pages
    accDescr: The browser requests a feed page. The web server reads 20 posts from the feed service and returns HTML that ends with a link to the next page.
    B[Browser] -->|GET feed page| W[Web server]
    W -->|ask for 20 posts| F[Feed service]
    W -->|HTML and next link| B
```

_Figure: The page in the browser never holds more than one page of posts, so
nothing grows._

- **Good at:** speed on the first screen and simplicity. Memory is flat, the
  footer is right there, and headings and links work with assistive tools
  without extra code.
- **Costs:** a page load every 20 posts, which is a wait and a visible break.
  Videos stop, and "new posts" appear only when the reader reloads.
- **Breaks when:** the product wants continuous scrolling. 500 posts is 25 page
  loads.

### Solution 2 — One growing list with prefetching

The first page still comes from the server. Then script attaches to that HTML, a
step called [hydration](../rendering-and-architecture/hydration-and-islands.md),
and from then on it appends posts to the same page. The script needs the first
20 posts and both cursors as data too. Sending them in the HTML adds about 40
KB, or 0.2 seconds, for 1.25 seconds in total.

**Loading more.** Place an empty element, a _sentinel_, after the last post. An
`IntersectionObserver` calls your function when an element comes near the
screen, so you do not check on every scroll[^io]. With a margin of about two
screens, the next page usually arrives before the reader does. Keep a real "Load
more" button too, for anyone the automatic load does not serve.

```ts
let failed = false; // only the Retry button clears this
let loading = false;

async function loadMore() {
  if (loading || failed || cursor === null) return;
  loading = true;
  try {
    const url = `/v1/feed?limit=20&before=${encodeURIComponent(cursor)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page: Page = await res.json(); // validate this in real code
    append(page.posts.filter(p => !seen.has(p.id) && seen.add(p.id)));
    cursor = page.nextCursor; // moves only after success
  } catch {
    failed = true;
    showRetry();
  } finally {
    loading = false;
  }
}
```

`Page`, `cursor`, `seen`, `append`, and `showRetry` belong to your app. The
observer reports only changes. After each page, call `unobserve` and then
`observe` on the sentinel, in case it is still near.

**A failed page** leaves the shown posts in place, with "Could not load more
posts" and a **Retry** button after them. Without the `failed` flag, a reader
resting at the bottom would send request after request to a struggling server.
The cursor did not move, so Retry asks the same question.

**New posts.** While the tab is visible, ask `/v1/feed/newer` once a minute.
[Polling](../../system-design/networking-and-security/realtime-delivery.md#polling-long-polling-and-push)
is enough, since a minute's delay harms nobody. Show a "12 new posts" button and
announce it through a
[live region](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced).
Keep the button at the top of the screen. On press, ask for the newest page,
with no `before`, and put the unseen posts on top. If all 20 are unseen, replace
the list, both cursors, and `seen`, because adding them could leave a hole. With
35 new posts, 15 would be missing above the old top. The count cannot decide
this, because it can be a minute old. Then scroll to the first new post and
focus it, since the button is gone.

**Why a button.** With
[scroll anchoring](../web-performance/list-virtualization.md#rows-of-unknown-height),
a browser adjusts the scroll position when content changes above the screen.
Chrome has it since 2017, Firefox since 2019, and Safari only since version 27
of September 2026[^anchor]. Many phones may still lack it. It also does nothing
at the very top of the page[^anchorspec], and it cannot know whether the reader
wanted new posts.

**Likes at once.** The like control is a `<button aria-pressed>`. On press, flip
it, change the count, and send the request. Keep the confirmed value apart from
pending changes and draw the two combined, so a failure drops only its own
change. The server last said 41 likes, and Iris presses the button. The screen
shows 42, which is the confirmed 41 and one pending like. If the request fails,
the pending like goes and 41 is left. If the server answers 45, because others
liked the post too, 45 becomes the confirmed value and nothing is pending.

Send requests for one post one at a time, or they can arrive in the wrong order.
If Iris's unlike overtook her earlier like, the server would end with a like
that she had taken back.
[Optimistic Updates](../components-and-state/optimistic-updates.md#rebasing-on-the-truth)
has the mechanism.

**Video.** Use an observer to find videos that are at least 60% on screen. Play
only the most visible one, muted, and pause it when it leaves. Browsers can
block autoplay with sound but allow muted video, and `play()` returns a promise
that fails when refused[^autoplay]. So leave the poster in place on failure. The
`playsinline` attribute asks a phone to play inside the post[^video].

Each video needs a real Pause/Play button, and a video the reader paused stays
paused. The accessibility guidelines WCAG 2.2 ask for a way to stop motion that
starts by itself, lasts over five seconds, and sits beside other content[^wcag].
Also skip autoplay for readers who ask for less motion.

**Returning from a post.** If a post opens as a new page, the back/forward cache
may restore it. Without the cache, the server sends only the newest 20 posts,
and a reader at post 200 is lost. The simplest cure is a
[dialog](../accessibility-and-languages/keyboard-and-focus.md#dialogs) over the
feed. Give it a URL with `history.pushState`, and close it on `popstate`, which
Back fires. A separate page needs the saved position of Solution 3.

**The footer** is the link block at the bottom of a site. A list that grows as
the reader nears it keeps pushing the footer away. Repeat its links where they
stay put, in a side column or, on a phone, a menu. If the footer must stay at
the bottom, load three pages automatically, then wait for "Load more" each time.
Keyboard users have a second problem, because Tab walks through every post and
its buttons. Put a
[skip link](../accessibility-and-languages/keyboard-and-focus.md#when-the-page-changes)
before the list, "Skip past the feed", that shows when focused.

**Cheaper drawing.** The CSS rule `content-visibility: auto` lets the browser
skip
[drawing off-screen posts](../web-performance/list-virtualization.md#let-the-browser-skip-work),
which screen readers can still reach. It works in every major engine since
September 2025[^cv].

```mermaid
sequenceDiagram
    accTitle: A growing feed loading its next page
    accDescr: The reader scrolls near the end, the client asks for posts older than its cursor, and the API answers with posts and the next cursor.
    participant R as Reader
    participant C as Client
    participant A as Feed API
    R->>C: scrolls near the end
    C->>A: older than cursor
    A-->>C: posts and next cursor
    C-->>R: appends unseen posts
```

_Figure: The reader's position, not a page number, triggers the next request._

- **Good at:** continuous reading with the browser's own behavior intact.
  Find-in-page, text selection, and screen readers see every loaded post.
- **Costs:** script to write, and state that now lives in the browser.
- **Breaks when:** sessions get long. `content-visibility` saves drawing work,
  but the 15,000 elements and every post's data are still there.

#### Screen readers and the keyboard

In this solution and the next, content appears without a page load. The _feed
role_ tells assistive software so. Give the list `role="feed"` and a name, and
make each post a focusable `<article tabindex="0">`, named by its author
heading.

The W3C's pattern guide describes an agreement[^apg]. The page loads and removes
articles according to which one has focus. A screen reader in reading mode is
expected to move that focus as the person reads. So load more when **focus**
nears the end as well as on scroll, within the same page limit if you set one.
The guide also says[^apg]:

- `aria-posinset` is the article's place in the whole feed, so 41 and not 3 in a
  window. `aria-setsize="-1"` means the total is unknown.
- Set `aria-busy="true"` during updates of several steps, and always set it back
  to `false`, or some users may never see the changes.
- Page Down and Page Up move to the next and previous article. Control + End
  moves past the feed, and Control + Home before it.

Your script has to implement those keys. Inside the feed, Page Down then stops
scrolling by a screen, so arrow keys must read a tall post. The guide says the
keys are not a common convention, so document them[^apg]. A role states your
intent only, and you cannot assume every screen reader keeps its side, so
[test with screen readers](../accessibility-and-languages/testing-accessibility.md#checks-by-hand).

### Solution 3 — A window over a normalized cache

In Solution 2, Iris at post 500 still carries the elements of post 1. Keep the
data for all loaded posts, and elements only for the 13 near the screen. This is
[virtualization](../web-performance/list-virtualization.md#rendering-a-window),
also called windowing.

**State.** Store each post once, in a table from ID to post, and the feed as an
ordered list of IDs. This is a
[normalized cache](../components-and-state/server-state.md#lists-and-pages),
kept with a table of measured heights and the cursor. A like changes one object,
and the feed and the open post both show it.

**Drawing a window:**

1. From the scroll position and the heights, find the IDs on screen.
2. Add 5 posts on each side, the
   [overscan](../web-performance/list-virtualization.md#rendering-a-window), so
   a fast scroll shows no blank space.
3. Create elements for those posts. Padding above and below the list stands for
   the height of the rest, so the scrollbar stays roughly honest. Padding, not
   spacer elements, because everything inside a feed belongs in an
   article[^apg]. "Load more" and Retry sit after the feed.
4. Measure each new post with `ResizeObserver`. Until then, assume 600.
5. When a post above the screen differs from its assumed height, add the
   difference to the scroll position, or the text jumps. Set
   `overflow-anchor: none` on the feed, so the browser does not correct it
   twice. Phones add
   [their own trouble](../web-performance/list-virtualization.md#rows-of-unknown-height).

Iris returns to post 41 after a reload. No height is measured yet, so each
counts as 600. Forty posts above her make 24,000 pixels, and posts 41 and 42
fill her screen. With 5 spares on each side, the page holds posts 36 to 47.
Padding of 35 × 600 = 21,000 pixels stands for the rest above. Then post 36 is
measured at 750, so the script adds 150 to the scroll position, and her text
stays still.

```mermaid
flowchart TD
    accTitle: A virtualized feed with a normalized cache
    accDescr: Pages from the feed API go into a table of posts and an ordered list of IDs. The window calculation combines the list, measured heights and the scroll position, and only the chosen posts become elements.
    A[Feed API] --> P[(Posts by ID)]
    A --> O[Ordered IDs]
    S[Scroll position] --> W[Pick the window]
    O --> W
    H[Measured heights] --> W
    W --> D[13 posts in the DOM]
    P --> D
    D -->|measure| H
```

_Figure: Data keeps growing slowly, while the number of elements stays the
same._

**Returning from a post.** A dialog or the back/forward cache keeps everything.
Without them, a pixel position is useless while heights are guesses. So save an
_anchor_: the ID of the first visible post and the distance of its top from the
top of the screen. For Iris that could be "post 41, 120 pixels above the top".

1. Turn off the browser's own
   [scroll restoration](../components-and-state/client-side-routing.md#what-the-browser-did-for-you).
   On `pagehide`, write the IDs, cursor, and anchor to
   [`sessionStorage`](../browser/browser-storage.md), the tab's own store.
2. After Back or a reload, fetch the posts around the anchor by ID. A fresh
   visit ignores what was saved.
3. Draw the window around the anchor and scroll until the distance matches. If
   that post was deleted, use the next one.

**Removing elements has duties.** Remember paused videos. Unobserve each element
you remove, or it may stay in memory
([leaks](../web-performance/browser-memory-leaks.md#four-usual-causes)). Never
remove the post that holds keyboard focus, or the reader loses their place.

- **Good at:** flat cost. Post 500 draws as fast as post 20.
- **Costs:** the most code, and browser features you must rebuild. Find-in-page
  cannot find a post that is not on the page, and selecting text across many
  posts fails.
- **Breaks when:** heights are badly guessed, which makes the scrollbar and the
  content jump. It also breaks access if focus and positions are handled
  carelessly.

## Comparison

| Requirement         | 1. Server pages      | 2. Growing list     | 3. Window and cache    |
| ------------------- | -------------------- | ------------------- | ---------------------- |
| First screen        | Fast                 | Fast, then script   | Same as 2              |
| Cost at post 500    | Same as at post 20   | 15,000 elements     | About 390 elements     |
| Continuous reading  | No                   | Yes                 | Yes                    |
| Return to place     | Browser, usually     | Keep list or dialog | Anchor on a post ID    |
| New posts           | On reload            | Button              | Button                 |
| Instant likes       | With a little script | Yes                 | Yes, one copy          |
| Find-in-page        | Current page         | All loaded posts    | Posts in the window    |
| Screen reader, keys | Ordinary HTML        | Feed role           | Feed role, focus rules |
| Footer              | Reachable            | Move links, or stop | Move links, or stop    |
| Code to own         | Little               | Moderate            | Most                   |

## Recommendation

**Pick Solution 3.** One requirement decides it: at post 500 the page stays as
responsive as at post 20 on a mid-range phone. Only the window puts a limit on
elements and decoded images. The first page is still server HTML, so it still
meets the 2.5 seconds.

**Choose differently when:**

- **Most readers stop before 100 posts.** Solution 2 with `content-visibility`
  avoids the window's traps. Decide from
  [field data](../web-performance/core-web-vitals.md#lab-and-field), meaning
  numbers from real visits.
- **People read a few pages,** as in an archive. Solution 1 is enough, and every
  page has a URL.
- **The whole list must be searchable on the page.** Use Solution 2 and cap how
  far it grows.

## Failure modes

- **A post holds markup.** Strangers write the text, so insert it as text, never
  as HTML, to prevent
  [cross-site scripting](../../system-design/security/injection-attacks.md#cross-site-scripting).
  Otherwise a stranger's script could act as the reader.
- **The next page fails.** Keep what is shown and offer Retry. Any automatic
  retry needs a
  [growing, random delay](../../system-design/reliability/timeouts-and-retries.md#jitter).
- **The cursor expires,** because a ranked server kept the order for minutes
  only. Have it answer `410 Gone`, and offer "Refresh the feed" without
  reloading under the reader.
- **A like fails.** Restore the button, and name the post in an announced
  message. A `404` means the post was deleted, so remove it.

## In an interview

**Open with:** How long is a session? Newest first or ranked? Which devices?
Must the feed work before script loads?

**Say it in one breath:** "The server renders 20 posts, and the client pages
older ones by cursor. Sessions are long, so it stores each post once and draws
only a window, anchored by post ID, with the feed role and focus kept."

**Expect these follow-ups:**

- _How do you know it got slow?_ Record
  [Interaction to Next Paint](../web-performance/core-web-vitals.md#responding),
  the delay from a tap to the screen's reaction, from real users.
- _Should the list be endless at all?_ In December 2026 the European Commission
  fined TikTok over addictive design, and told it to disable features such as
  [infinite scroll](../web-performance/list-virtualization.md#infinite-scroll-or-pages)[^ec].

## Self-check

<details>
<summary>Product wants new posts to slide in at the top automatically. What breaks, and what would you offer?</summary>

The text being read moves, unless the browser or your code corrects the scroll,
and Safari before version 27 does not. Even at the very top an insert pushes the
first post down, and positions change under a screen reader user. Offer the
button, because content must not move unless the reader acts.

</details>

<details>
<summary>Why does Solution 3 save a post ID and a distance instead of a pixel position?</summary>

Undrawn posts take remembered or guessed heights, so after a rebuild the same
pixel can land on another post. An ID and a distance do not depend on them.

</details>

<details>
<summary>A reader likes and then unlikes a post on a slow network. What makes screen and server agree?</summary>

The two requests go one at a time, in order. Each states the wanted result, so a
repeat does no harm. The screen draws the confirmed value with pending changes
on top, so a failure removes only its own change.

</details>

## Related

- [Long Lists and Virtualization](../web-performance/list-virtualization.md) —
  the window and what it takes away.
- [Server State](../components-and-state/server-state.md) — the cache that holds
  posts.
- [Design a News Feed](../../system-design/interview-problems/news-feed.md) —
  the servers behind this API.

## Sources

[^lcp]:
    Google. "Optimize Largest Contentful Paint." web.dev. Accessed
    December 2026. <https://web.dev/articles/optimize-lcp>

[^dom]:
    Connor Clark. "Optimize DOM size." Chrome for Developers, 2025.
    <https://developer.chrome.com/docs/performance/insights/dom-size>

[^pixels]:
    Google. "Choose the correct level of compression." web.dev source
    repository. Accessed December 2026.
    <https://github.com/GoogleChrome/web.dev/blob/main/src/site/content/en/fast/compress-images/index.md>

[^form]:
    WHATWG. "HTML Standard": form submission attributes. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#attr-fs-method>

[^cls]:
    Google. "Optimize Cumulative Layout Shift." web.dev. Accessed December 2026.
    <https://web.dev/articles/optimize-cls>

[^lazy]:
    Google. "Browser-level image lazy loading for the web." web.dev. Accessed
    December 2026. <https://web.dev/articles/browser-level-image-lazy-loading>

[^bfc]:
    Google. "Back/forward cache." web.dev. Accessed December 2026.
    <https://web.dev/articles/bfcache>

[^io]:
    MDN. "Intersection Observer API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API>

[^anchor]:
    web-platform-dx. "overflow-anchor." Web Platform Status. Accessed
    December 2026. <https://webstatus.dev/features/overflow-anchor>

[^anchorspec]:
    W3C CSS Working Group. "CSS Scroll Anchoring Module Level 1." Editor's
    Draft. Accessed December 2026.
    <https://drafts.csswg.org/css-scroll-anchoring-1/#suppression-triggers>

[^autoplay]:
    MDN. "Autoplay guide for media and Web Audio APIs." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay>

[^video]:
    MDN. "`<video>` HTML video embed element." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video>

[^wcag]:
    W3C. "Understanding Success Criterion 2.2.2: Pause, Stop, Hide." WCAG 2.2.
    Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html>

[^cv]:
    MDN. "content-visibility."
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/content-visibility>.
    Web Platform Status, "content-visibility."
    <https://webstatus.dev/features/content-visibility>. Accessed December 2026.

[^apg]:
    W3C WAI. "Feed Pattern." ARIA Authoring Practices Guide. Accessed
    December 2026. <https://www.w3.org/WAI/ARIA/apg/patterns/feed/>

[^ec]:
    European Commission. "Commission fines TikTok €1.91 billion for breaching
    the Digital Services Act." 2026.
    <https://ec.europa.eu/commission/presscorner/detail/en/ip_26_2854>
