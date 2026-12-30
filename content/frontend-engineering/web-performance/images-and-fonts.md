---
title: Images and Fonts
summary:
  How to send each screen only the pixels and glyphs it needs, and keep the page
  still while they arrive.
type: concept
status: reviewed
tags: [frontend, performance, http, caching]
last-verified: 2026-12-30
aliases: [responsive images, web fonts]
terms:
  srcset: "#pixels-you-do-not-need"
  Device pixel ratio: "#pixels-you-do-not-need"
  AVIF: "#formats"
  WebP: "#formats"
  Aspect ratio box: "#room-before-it-arrives"
  Image CDN: "#images-at-scale"
  FOIT: "#text-before-its-font"
  FOUT: "#text-before-its-font"
  font-display: "#text-before-its-font"
  Font subsetting: "#smaller-fonts"
  Variable font: "#smaller-fonts"
  Font metric override: "#fonts-that-shift-the-page"
requires:
  - ./loading-priorities.md
---

# Images and Fonts

## TL;DR

- A file costs twice: bytes on the network, and memory for every decoded pixel.
  A 4000×3000 photo takes 48 MB of memory, even in a 400-pixel slot.
- List several widths in `srcset` and state the slot's width in `sizes`. The
  browser chooses from that statement and the screen's density, so a wrong
  `sizes` wastes bytes or blurs the image.
- Pick the format by content, and reserve the space with `width` and `height` so
  that nothing jumps.
- A web font can hide text or swap it. `font-display` picks which, and metric
  overrides on a fallback font make the swap move the page less.
- Send only the characters a page uses, from your own origin or a font service
  whose privacy terms you accept.

## Why it matters

Take a photo that is 4000 pixels wide and 3000 tall, shown in a slot 400 CSS
pixels wide. A _CSS pixel_ is the unit a stylesheet measures in, and one of them
can cover several physical pixels on a sharp screen. On a screen with two
physical pixels per CSS pixel, the slot needs 800×600 pixels. The photo has 25
times that many.

The waste is paid twice. The network carries the whole file, and then the
browser _decodes_ it into a grid of pixels, usually at 4 bytes per
pixel[^memory]. The photo takes 48 MB of memory, and the 800×600 version takes
1.92 MB.

Fonts fail differently. Text that waits for a font file is either invisible or
redrawn later, so it hides content or moves it.

## How it works

### Pixels you do not need

The fix is to make several files and let the browser choose, because only the
browser knows the screen. The `srcset` attribute lists the files, each with its
width in pixels (`800w`). The `sizes` attribute says how wide the slot will be.

```html
<img
  src="boat-800.jpg"
  srcset="boat-400.jpg 400w, boat-800.jpg 800w, boat-1600.jpg 1600w"
  sizes="(max-width: 600px) calc(100vw - 32px), 280px"
  width="1600"
  height="1200"
  alt="A red boat on a calm lake"
/>
```

Here `100vw` means the full width of the window, and the first matching
condition wins.

The _device pixel ratio_ (DPR) is the number of physical pixels per CSS pixel.
The browser divides each file's width by the `sizes` length, which gives that
file's _density_. The HTML Standard then chooses the first file, from the lowest
density up, whose density is at least the DPR. If none is, it takes the
densest[^html].

With the 280px slot above, the three boat files have densities of 1.43, 2.86,
and 5.71. A screen with DPR 1 takes the 400w file, and one with DPR 2 takes
800w. At DPR 3 the 800w file falls just short, so the choice is 1600w.

```mermaid
flowchart TD
    accTitle: How a browser picks an image from srcset
    accDescr: The browser resolves sizes to a length, turns each width into a density, and takes the first density at or above the device pixel ratio, or the largest one.
    A["Resolve sizes<br/>to a length"] --> B["density =<br/>file width / length"]
    B --> C{"Any density<br/>at least DPR?"}
    C -->|yes| D["Take the smallest<br/>such file"]
    C -->|no| E["Take the<br/>largest file"]
```

_Figure: The slot's real width appears nowhere in this choice. Only `sizes`
does._

The browser may also use a denser file that it already holds, because that costs
no request[^html].

```figure
name: srcset-picker
alt:
  Controls for the slot width, the screen density, and the value of sizes. A
  table lists six image files with their densities and marks which one the
  browser chooses.
slot: 400
dpr: 2
sizes: full
guide:
  - "**slot** is the width the layout really gives the image, in CSS pixels."
  - "**screen** is the device pixel ratio."
  - "**sizes** is what the HTML claims about the slot, in a window 1200 pixels
    wide. The browser believes it and never looks at the slot."
  - "**density** is the file's width divided by the sizes length."
  - "**chosen** is the file the HTML Standard's rule takes. A browser may
    instead reuse a denser file it already holds."
  - "**fits slot** is the file a truthful sizes would have picked."
  - "**bytes** is a toy model, 0.2 bytes per pixel of a 4:3 photo. Real files do
    not scale this evenly, and nothing here is cached."
  - "Try `100vw` with a 400px slot, then switch to the slot itself. Then try
    `200px` and watch the image turn soft."
```

_Figure: A `sizes` that overstates the slot downloads bytes the screen cannot
show, and one that understates it blurs the picture._

The figure opens on the costly mistake. The slot is 400px on a 2x screen, so
800w would do, but `sizes` claims `100vw`, which is 1200px. The browser takes
2400w: 864 kB instead of 96 kB in the toy model. Claim `200px` and it takes
400w, which has half the pixels across that the slot needs.

A missing `sizes` means `100vw`[^html], which is why a small thumbnail can
download the largest file. A hand-written `sizes` also goes stale when the
[layout changes](../css-and-layout/responsive-design.md#media-queries).

`sizes="auto"` removes the guess. With `loading="lazy"`, the browser waits until
the image nears the screen. Layout is known by then, so it uses the real width.
As of December 2026 it works in Chrome 126, Firefox 150, and Safari 27. Safari
still distorts some SVG images that combine it with `object-fit`[^compat]. For
older browsers, write a fallback after it: `sizes="auto, 280px"`. Always set
`width` and `height` too, because without them the image will likely render at
300×150[^html].

The main image of a page should
[not load lazily](./loading-priorities.md#lazy-loading), so it still needs a
written `sizes`.

When the _picture itself_ should change, such as a tighter crop on a phone, use
`<picture>`. Each `<source>` carries a media condition or a file type, and the
browser takes the first one that matches[^html].

```html
<picture>
  <source
    media="(max-width: 600px)"
    srcset="boat-tall.avif"
    type="image/avif"
    width="800"
    height="1000"
  />
  <source srcset="boat-wide.avif" type="image/avif" />
  <img src="boat-wide.jpg" width="1600" height="900" alt="A red boat" />
</picture>
```

### Formats

Choose by what the image holds. _Lossy_ compression throws away detail that the
eye is unlikely to notice, and _lossless_ compression keeps every pixel.

| Content                              | Good choice                              | Why                                                   |
| ------------------------------------ | ---------------------------------------- | ----------------------------------------------------- |
| Photo                                | AVIF or JPEG XL, with JPEG as a fallback | Lossy coding suits gradual tones                      |
| Screenshot, diagram, sharp edged art | PNG, or lossless WebP                    | Lossy coding blurs and fringes edges and text[^types] |
| Logo, icon, simple illustration      | SVG                                      | It stays accurate at different sizes[^types]          |
| Short silent loop                    | Video                                    | See below                                             |

Support as of December 2026[^compat]:

- **WebP** and **AVIF** work in Chrome, Edge, Firefox, and Safari. WebP has been
  in all four since 2020. AVIF reached all four in January 2024.
- **JPEG XL** works in Chrome 155, Firefox 158, and Safari 17. Safari does not
  play its animations, and Edge does not support it.

Because support differs, offer a new format inside `<picture>` with a fallback
in the `<img>`.

A _quality setting_ is a number that you give one encoder, and it does not mean
the same thing in another. The SSIMULACRA 2 project gives an example. Its score
of 50 corresponds to about quality 45 in one JPEG XL encoder and 35 in one JPEG
encoder[^ssim].

SSIMULACRA 2 is a _perceptual metric_: a program that scores how different two
images look, instead of counting changed pixels. So pick a target score, encode
your own images to reach it, and compare the file sizes. A metric is a model of
viewers, so look at a sample yourself, especially faces and text.

A GIF stores animation poorly. In one example from Google's web.dev, a 3.7 MB
GIF became a 551 KB MP4 or a 341 KB WebM[^gif]. Use
`<video autoplay loop muted playsinline controls>`, so that readers can stop the
motion. Do not start it for readers who ask for
[reduced motion](../css-and-layout/responsive-design.md#more-than-width).

### Room before it arrives

An image with no known size takes no space until its first bytes arrive, and
then pushes everything below it down. That movement is a
[layout shift](./core-web-vitals.md#staying-still).

Write the file's own `width` and `height` on every `<img>` and `<video>`. The
browser turns the pair into a ratio and reserves a box of that shape before the
file arrives[^html]. This reserved space is an _aspect ratio box_. CSS can still
resize it with `max-width: 100%; height: auto`. Use the `aspect-ratio` property
when the slot's shape comes from the design rather than the file.

A _placeholder_ fills the box meanwhile: a flat color, or a tiny blurred copy of
the picture. It is not free. An inline placeholder adds bytes to the HTML, which
loads before the image does. Chrome also ignores very plain placeholders when it
picks the
[largest element it painted](./core-web-vitals.md#loading)[^compat-lcp]. So a
very plain blur does not make that metric look better.

Decoding takes processor time. `decoding="async"` asks the browser to show other
content without waiting, but the image appears no sooner[^html]. To swap an
image in from script without a blank frame, call `await img.decode()` first.

### Images at scale

Nobody exports six widths and three formats by hand for every upload. An _image
CDN_ is a
[content delivery network](../../system-design/networking-and-security/cdn.md)
that resizes and converts on demand. The URL names what you want, such as
`/boat.jpg?w=800&f=avif`. The first request does the work at the edge or the
origin, and the cache serves the rest.

The URL is therefore part of the
[cache key](../../system-design/networking-and-security/cdn.md#the-cache-key),
and every new combination costs processor time and a cache entry. An attacker
who can ask for any width can request thousands of them and keep the resizer
busy. Two defenses help:

- **Allow only a fixed list** of widths, formats, and qualities. Round other
  values to the nearest one, or reject them.
- **Sign the URL.** Your server adds a keyed hash of the parameters, and the
  image service rejects a URL whose hash does not match[^imgproxy].

Restrict which source addresses the service will fetch, too, or it becomes an
open proxy. A service can also choose the format from the request's `Accept`
header. Then the cache must keep a copy per format, so the key has to include
that choice. Already compressed images gain little from
[HTTP compression](../../system-design/networking-and-security/compression.md).

### Text before its font

A _web font_ is a font file the page downloads. The browser fetches it only when
text on the page needs it[^fonts4]. It therefore learns about the need late, and
a [preload](./loading-priorities.md#telling-it-early) can start it earlier. Font
requests use CORS, the rule that lets a server permit other origins to read a
file. A font on another origin needs that permission[^fonts4].

While the file is missing, the `font-display` descriptor decides what the reader
sees. A _block period_ shows invisible text. A _swap period_ follows, in which a
fallback font shows until the web font arrives. Invisible text is called _FOIT_
(flash of invisible text), and the visible swap is _FOUT_ (flash of unstyled
text).

| `font-display` | Block period     | Swap period | Use it for                                   |
| -------------- | ---------------- | ----------- | -------------------------------------------- |
| `block`        | Short, about 3 s | Infinite    | Icons or glyphs that mean nothing without it |
| `swap`         | 100 ms or less   | Infinite    | Text that must end up in this font           |
| `fallback`     | 100 ms or less   | About 3 s   | A balance between the two                    |
| `optional`     | Very short       | None        | Stability over the exact font                |

The values are the CSS specification's recommendations, and `auto` leaves the
policy to the browser[^fonts4]. With `optional`, a font that misses the first
moment is not used for that view, so the text never swaps.

Picture a slow connection on which the font arrives 2 seconds after the text
could have been drawn. With `block`, the reader looks at an empty paragraph for
those 2 seconds. With `swap` or `fallback`, she reads in the fallback font
almost from the start, and the text is redrawn at 2 seconds. If the font needs 5
seconds, `swap` still redraws, perhaps in the middle of her sentence. `fallback`
gives up before that and leaves the text alone.

### Smaller fonts

A font file holds drawings, called _glyphs_, for every character it covers.
_Font subsetting_ removes the ones you do not need. Serve the WOFF2 format, a
compressed font container, and split the rest by script:

```css
@font-face {
  font-family: "Body";
  src: url("body-latin.woff2") format("woff2");
  font-display: swap;
  unicode-range: U+0000-00FF, U+2013-2014, U+2018-201D;
}
```

`unicode-range` tells the browser which characters each file holds, so it
downloads a file only when the page uses one of them[^fonts4]. A subset that is
too tight makes a name with an accent fall back to another font mid-word, so
test with real user text.

Chinese and Japanese are the hard case, because their character sets are very
large. One answer is to split such a font into many `unicode-range` slices. The
W3C notes that splitting can change how some text renders[^ift]. Its
_Incremental Font Transfer_ draft instead lets a browser request just the
missing parts of one font. It was a Candidate Recommendation Draft in October
2026 with no implementation report[^ift], so do not plan on it yet. For many
such sites, the reader's installed system font is the practical choice.

A _variable font_ is one file that holds a continuous range of a design, for
example every weight from light to bold. You declare the range once, as in
`font-weight: 300 700`[^fonts4]. With only one or two weights, compare file
sizes, because the variable file carries the whole range.

#### Self-hosting or a font service

A font service used to promise that a visitor arrived with the font already
cached from another site. Browsers now partition the HTTP cache by top-level
site. Chrome has done so since version 86, and Safari does it too[^partition].
So the file is downloaded again for each site, and Google says the old advantage
is gone[^gfonts].

Self-hosting uses a connection you already have, and no third party sees your
visitors. A service receives each visitor's IP address, browser details, and the
referring page[^gfonts], which by default is only your site's origin[^referrer].
In return it builds subsets and updates for you[^gfonts]. Whether a service's
data handling is acceptable under privacy law is a question for your own legal
advice.

#### Icons

An _icon font_ draws icons as letters of a font. In 2016 GitHub replaced its
icon font with SVG. It listed poor rendering on 1x displays, a flash while the
font loaded, empty squares for readers who override fonts, and weaker
[text alternatives](../accessibility-and-languages/semantic-html-and-aria.md#alternative-text-by-purpose)[^octicons].
Use SVG. Mark a decorative icon `aria-hidden="true"`, and give an icon-only
button a name.

### Fonts that shift the page

The fallback font usually has different letter widths and line heights, so the
swap re-wraps paragraphs and moves everything below them. You can declare a
second `@font-face` that reshapes a local font to the web font's measurements.
These descriptors are _font metric overrides_[^fonts5]. `size-adjust` scales the
glyphs and their widths. `ascent-override` and `descent-override` set the space
above and below the line that letters sit on. `line-gap-override` sets the extra
space between lines.

```css
@font-face {
  font-family: "Body fallback";
  src: local("Arial");
  size-adjust: 108.33%;
  ascent-override: 87.69%;
  descent-override: 23.08%;
  line-gap-override: 0%;
}
body {
  font-family: "Body", "Body fallback", sans-serif;
}
```

`size-adjust` works in Chrome 92, Firefox 92, and Safari 17. The three override
descriptors work in Chrome 87, Firefox 89, and, since December 2026, Safari
27.3[^compat]. Older Safari ignores them and keeps the plain fallback. The match
is approximate, because one width factor cannot match every letter.

## Trade-offs

| Choice                  | You gain                    | You pay                                              |
| ----------------------- | --------------------------- | ---------------------------------------------------- |
| More widths in `srcset` | Less waste per device       | More files to make and cache, fewer cache hits each  |
| Newer formats           | Fewer bytes                 | Encoding time, fallbacks, storage for several copies |
| Lower quality           | Fewer bytes                 | Visible damage that a metric may miss                |
| `swap`                  | Text is readable early      | A visible redraw                                     |
| No web font             | Nothing to download or swap | The design looks different on every system           |

Three or four widths per slot is a reasonable start, not a measured rule.

Fix the widths before the format, because a newer format saves bytes but no
decoded memory. For text, use `swap` with metric overrides when the design needs
the web font. When it does not, choose `optional` or no web font, because the
text then never moves.

## Worked example

**The situation.** A rental site shows a grid of 12 boat photos. The originals
are 4000×3000. On phones (390 CSS pixels wide, DPR 3) a card spans the window
minus 32px. On larger screens a card is 280px wide. The body text uses a web
font. These are givens of the exercise.

**Step 1 — Count the waste.** Assume 0.2 bytes per pixel, so each original is
2.4 MB. Twelve of them are 28.8 MB to download and 576 MB decoded.

**Step 2 — Offer widths.** Generate 400, 800, 1200, and 1600 pixel copies
through an image CDN with those four widths as the only allowed values. Write
`sizes="(max-width: 600px) calc(100vw - 32px), 280px"`.

**Step 3 — Check the choice.** On the phone, `sizes` is 358px, so the densities
are 1.12, 2.23, 3.35, and 4.47. The first one at or above 3 is the 1200w file. A
laptop with DPR 2 takes 800w, and one with DPR 1 takes 400w.

```chart
type: bar
title: Decoded memory for twelve photos
subtitle: 4 bytes per pixel, 4:3 photos
unit: " MB"
labels:
  - "4000w originals"
  - "1200w, phone"
  - "800w, laptop 2x"
  - "400w, laptop 1x"
series:
  - name: Decoded memory
    values: [576, 51.8, 23, 5.8]
source:
  Arithmetic on the givens, `scripts/experiments/images-and-fonts.ts`.
```

_Figure: Serving the right width cuts the phone's memory for this grid by more
than 90 percent._

The phone now downloads about 2.6 MB for the grid instead of 28.8 MB, under the
same toy assumption.

**Step 4 — Order the loading.** Load the first row eagerly and give the first
photo `fetchpriority="high"`, because it is likely the
[largest thing painted](./loading-priorities.md#the-browser-already-guesses).
Give the rest `loading="lazy"`.

**Step 5 — Reserve space and pick formats.** Set `width="1600"` and
`height="1200"` on each image. Offer AVIF in `<picture>` with JPEG behind it.
Ask the image service to reach a target perceptual score, not a fixed quality
number.

**Step 6 — Steady the text.** The web font has 1000 units per em, an ascent of
950, a descent of 250, no line gap, and an average letter width of 0.52 em. An
_em_ is the font size. The fallback averages 0.48 em. So:

- `size-adjust` = 0.52 / 0.48 = 108.33%.
- The overrides are scaled by `size-adjust` too[^fonts5], so divide by it first:
  `ascent-override` = 0.95 / 1.0833 = 87.69%.
- `descent-override` = 0.25 / 1.0833 = 23.08%.

Take a 600-character description at 16px in a 358px column. Without the width
correction, it takes about 13 lines in the fallback and 14 in the web font. The
extra line moves everything below it.

**Step 7 — Trim the font.** Self-host WOFF2 subsets by script, use `swap`, and
preload only the subset that the first screen needs.

**What this did not solve.** A very long grid still needs
[list virtualization](./list-virtualization.md), and the letter widths in step 6
are estimates, so measure real text. In one sentence, the phone fetches and
decodes about a tenth as much, and the font swap moves the page less.

## In an interview

Bring this up when a design has user uploads, a feed, a product grid, or a poor
[loading score](./core-web-vitals.md#loading).

A short answer: "I generate a few widths and modern formats, describe the slot
with `srcset` and `sizes`, and set dimensions. For fonts, I subset, choose
`font-display` on purpose, and match the fallback's metrics."

Expect "why not just compress harder?" Compression cuts bytes, but decoded
memory depends only on pixel count. Expect "why is the image blurry on some
phones?" Either `sizes` understates the slot, or the largest file is too small.

## Self-check

<details>
<summary>A slot is 300px, the screen is 2x, and sizes is missing in a 1000px
window. Which of 400w, 800w, 1600w, and 2400w loads?</summary>

A missing `sizes` means `100vw`, which is 1000px. The densities are 0.4, 0.8,
1.6, and 2.4, so the first at or above 2 is 2400w. The slot only needs 600
pixels.

</details>

<details>
<summary>Why does sizes="auto" need loading="lazy"?</summary>

An eager image is requested before layout, when the slot's width is unknown. A
lazy image waits until layout exists.

</details>

<details>
<summary>Why does an image service need an allow list or signed URLs?</summary>

Each new combination of parameters is a new cache key and a new resize. Without
a limit, anyone can generate unlimited work.

</details>

## Related

- [Loading Priorities](./loading-priorities.md) — decide which of these files
  the browser fetches first.
- [Core Web Vitals](./core-web-vitals.md) — how slow images and font swaps show
  up in measurements.
- [CDNs and Edge Servers](../../system-design/networking-and-security/cdn.md) —
  where resized files are cached.

## Sources

[^memory]:
    Ilya Grigorik and Jeremy Wagner, "Choose the correct level of compression",
    web.dev source repository, 2018. Accessed December 2026.
    <https://github.com/GoogleChrome/web.dev/blob/main/src/site/content/en/fast/compress-images/index.md>

[^html]:
    WHATWG, "HTML Standard": images and rendering. Living standard, accessed
    December 2026.
    <https://html.spec.whatwg.org/multipage/images.html#images-processing-model>
    and
    <https://html.spec.whatwg.org/multipage/rendering.html#attributes-for-embedded-content-and-images>

[^compat]:
    MDN and web-platform-dx, browser compatibility data for `sizes="auto"`,
    AVIF, JPEG XL, `@font-face`, and WebP. Accessed December 2026.
    <https://github.com/mdn/browser-compat-data/blob/main/html/elements/img.json>,
    <https://github.com/mdn/browser-compat-data/blob/main/mediatypes/image/jxl.json>,
    <https://github.com/mdn/browser-compat-data/blob/main/css/at-rules/font-face.json>,
    <https://github.com/web-platform-dx/web-features/blob/main/features/avif.yml.dist>,
    and
    <https://github.com/web-platform-dx/web-features/blob/main/features/webp.yml.dist>

[^types]:
    MDN, "Image file type and format guide." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Image_types>

[^ssim]:
    Jon Sneyers (Cloudinary), "SSIMULACRA 2", project README. 2023.
    <https://github.com/cloudinary/ssimulacra2>

[^gif]:
    Google, "Replace animated GIFs with video for faster page loads", web.dev,
    updated 2018. <https://web.dev/articles/replace-gifs-with-videos>

[^compat-lcp]:
    Google, "Largest Contentful Paint (LCP)", web.dev. Accessed December 2026.
    <https://web.dev/articles/lcp>

[^imgproxy]:
    imgproxy, "Signing a URL", documentation for version 4.0. Accessed
    December 2026. <https://docs.imgproxy.net/usage/signing_url>

[^fonts4]:
    W3C CSS Working Group, "CSS Fonts Module Level 4", editor's draft. Accessed
    December 2026. <https://drafts.csswg.org/css-fonts-4/>

[^fonts5]:
    W3C CSS Working Group, "CSS Fonts Module Level 5", editor's draft. Accessed
    December 2026.
    <https://drafts.csswg.org/css-fonts-5/#font-metrics-override-desc>

[^ift]:
    W3C Web Fonts Working Group, "Incremental Font Transfer", Candidate
    Recommendation Draft, 13 October 2026. <https://www.w3.org/TR/IFT/>

[^partition]:
    Google, "Gaining security and privacy by partitioning the cache", Chrome for
    Developers. Accessed December 2026.
    <https://developer.chrome.com/blog/http-cache-partitioning>

[^gfonts]:
    Google Fonts, "Frequently Asked Questions", privacy section. Accessed
    December 2026. <https://fonts.google.com/faq#privacy>

[^referrer]:
    W3C, "Referrer Policy": default referrer policy. Editor's draft, accessed
    December 2026.
    <https://w3c.github.io/webappsec-referrer-policy/#default-referrer-policy>

[^octicons]:
    Aaron Shekey, "Delivering Octicons with SVG", GitHub Blog, 2016.
    <https://blog.github.com/engineering/architecture-optimization/delivering-octicons-with-svg/>
