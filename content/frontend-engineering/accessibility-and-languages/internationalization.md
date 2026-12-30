---
title: Internationalization
summary:
  Building an interface so that text, plurals, dates, sorting, and direction
  follow the user's language, and a new language needs no new code.
type: concept
status: reviewed
tags: [frontend, internationalization, accessibility]
last-verified: 2026-12-25
aliases: [i18n, localization, l10n]
terms:
  Message format: "#text-is-not-concatenation"
  Plural category: "#plurals-and-gender"
  ICU MessageFormat: "#plurals-and-gender"
  Locale: "#dates-numbers-and-names"
  CLDR: "#dates-numbers-and-names"
  Pseudo-localization: "#longer-shorter-taller"
  Bidirectional text: "#right-to-left"
  Logical property (CSS): "#right-to-left"
  Grapheme cluster: "#characters-are-not-letters"
  Language negotiation: "#choosing-the-language"
requires:
  - ../css-and-layout/responsive-design.md
---

# Internationalization

## TL;DR

- _Internationalization_ (i18n) is the engineering that lets one codebase serve
  many languages. _Localization_ (l10n) is the work of adapting it to each one.
- Give translators whole sentences with named placeholders. Languages differ in
  word order and have up to six plural forms, so glued fragments break.
- Let the platform format dates, numbers, lists, and sort order from a _locale_,
  a tag such as `pl-PL`. Do not write these rules by hand.
- Design for text that grows and runs right to left. Use CSS logical properties,
  and isolate text that users typed.
- A "character" can be many code units. Count, cut, and compare text with tools
  that know this.

## Why it matters

A page says `"You have " + count + " file" + (count === 1 ? "" : "s")`. It reads
correctly in English, so it ships. A year later the team adds Polish, and the
translator receives the fragments "You have", "file", and "s". Polish needs
three different forms of the noun for whole numbers, and the code can ask for
only two. In another language the word order may have to move as well.

No translation can fix this, because the grammar is written into the code. The
same happens to a date printed as month/day/year, a button exactly as wide as
its English label, and a sidebar pinned to the left. Each is a decision about
one language that the code treats as universal.

The fix is to separate _what_ the interface says from _how_ a given language
says it. That is cheaper on the first day than later, when somebody has to find
and rewrite every glued string.

## How it works

### Text is not concatenation

A translator needs the whole sentence, because only the whole sentence shows how
its parts agree. So each sentence lives in a _message catalog_, a table per
language from a stable key to a text. Variable parts are named _placeholders_
inside that text. The rules for writing such a text, and the library that fills
it in, are a _message format_.

```ts
// Glued: the order and the grammar are fixed in code.
const bad = t("invited") + " " + name + " " + t("toProject") + " " + project;

// One message per sentence. The translator moves the placeholders.
const good = t("invitedToProject", { name, project });
// en: "{name} invited you to {project}"
```

Here `t` stands for your lookup function. The documentation of ICU, the widely
used Unicode library for this work, gives the same rule. A message is written
and translated as one unit, because translators cannot rearrange concatenated
pieces[^icu].

A key such as `open` tells a translator nothing. It could be a verb on a button
or an adjective on a shop sign, and many languages use different words for the
two. So store a short description beside each message: where it appears, what
each placeholder holds, and how much room there is.

```mermaid
flowchart TD
  accTitle: The way of a message from code to screen
  accDescr: The source catalog holds a key, a text, and a description. A translator writes the message for each language into that language's catalog. The code asks the message format for a key with values, and the result appears on screen.
  source["Source catalog:<br/>key, text, description"] --> translator["Translator"]
  translator --> catalog["One catalog<br/>per language"]
  catalog --> format["Message format<br/>picks and fills the text"]
  code["Code: key<br/>and values"] --> format
  format --> screen["Screen"]
```

_Figure: A translator changes the catalog, while the code that asks for a key
stays the same._

Follow `invitedToProject` through it. The code sends the key, a name, and a
project. The Polish catalog may put `{project}` before `{name}`, because the two
paths meet only at the message format.

### Plurals and gender

A _plural category_ is a group of numbers that take the same grammatical form in
one language. The Unicode Common Locale Data Repository (CLDR) publishes the
rules, and it uses six names: `zero`, `one`, `two`, `few`, `many`, and `other`.
A language uses only some of them. These rows are for counting things, called
_cardinal_ numbers[^plural]:

| Language | Categories      | Examples from CLDR or its rules                                               |
| -------- | --------------- | ----------------------------------------------------------------------------- |
| English  | `one`, `other`  | `one`: 1. `other`: 0, 2, 1.5                                                  |
| Polish   | `one`, `few`,   | 1 miesiąc, 2 miesiące (also 22), 5 miesięcy (also 0 and 12), 1,5 miesiąca     |
|          | `many`, `other` |                                                                               |
| Arabic   | all six         | 0, 1, and 2 have their own. `few`: 3 to 10, 103. `many`: 11, 99. `other`: 100 |

The names are labels, not arithmetic. Polish `few` covers 2 and 22 but not 12,
and `many` covers 0[^plural]. Code such as `count === 1` cannot express this,
and a translator should never have to. The browser has the rules built in, so
`new Intl.PluralRules("pl").select(22)` returns `"few"`, and 12 gives `"many"`.
The message then holds one complete sentence per category. _ICU MessageFormat_
is the long-standing syntax for this[^icu]:

```text
{count, plural, one {# month left} other {# months left}}
```

The `other` case is required, and the translator adds `one`, `few`, and the rest
as the target language needs[^icu]. Words besides the noun can change too:
CLDR's Arabic sample sentences for "children came" change the verb form with the
number[^plural]. The same syntax has `select` for choices that are not numbers,
such as grammatical gender. Pass it a value you really have. A gender guessed
from a first name is wrong for some people, so offer an `other` sentence that
works for anybody.

_MessageFormat 2_ (MF2) is the Unicode successor. As of December 2026 (CLDR 49),
the specification is a stable document. Its date, time, and unit functions are
still marked draft[^mf2].

```text
.input {$count :number}
.match $count
one {{{$count} month left}}
*   {{{$count} months left}}
```

A stable specification is not yet part of the browser. The JavaScript
internationalization standard has no message formatter in its December 2026
draft[^ecma]. The proposed `Intl.MessageFormat` is at Stage 1, an early step at
TC39, the committee that standardizes JavaScript[^msgproposal]. So both syntaxes
still need a library.

```figure
name: plural-message
alt:
  A language selector and number buttons. For the chosen number, the figure lists
  the six plural categories, marks the one in use, and shows a whole translated
  phrase for a number of months beside one glued together from fragments.
locale: pl
count: 2
guide:
  - "**The list** shows all six category names. The arrow marks the one your
    browser's `Intl.PluralRules` returns for this number."
  - "**Whole message** is the phrase written for that category."
  - "**Glued from pieces** comes from fixed pieces and an `n === 1` test."
  - "The phrases match the long forms of _month_ that `Intl.NumberFormat`
    returns in Node.js 24, which uses CLDR 48."
  - "Try Polish with 2, 5, and 22, where only 5 goes wrong. Then pick English,
    where every number matches, so the bug passes review."
```

_Figure: A two-form test is right in English and wrong as soon as a language has
more forms._

The figure opens on Polish with 2, where both boxes say `2 miesiące`. With 5 the
whole message changes to `5 miesięcy`. The glued one still says `5 miesiące`,
because its test knows only "one" and "not one". A tester who tries 1, 2, and 22
finds nothing wrong, and a user with five months left finds the bug.

### Dates, numbers, and names

A _locale_ is a tag that says which language conventions to use, such as `de-DE`
or `ja`. It can carry a region, a script, or a calendar, and JavaScript uses the
Unicode form of these tags[^ecma]. _CLDR_ is the shared data behind them: plural
rules, date patterns, number symbols, and names of languages and regions.

JavaScript exposes this data through the `Intl` object[^ecma]. It formats dates
(`DateTimeFormat`), numbers and currencies (`NumberFormat`), lists such as "a,
b, and c" (`ListFormat`), and phrases such as "in 3 weeks"
(`RelativeTimeFormat`). The number 1234567.8 then becomes `1,234,567.8` in
`en-US` and `1.234.567,8` in `de-DE`, with no branch in your code.

Three rules keep the values right. Send numbers and ISO timestamps between
systems, and format them only for display. Store a currency code with each
amount, because formatting it as euros converts nothing. Name the time zone,
because a formatter otherwise uses the zone of the machine it runs on[^ecma].

#### Instants and future appointments

An _instant_ is one point on the timeline, the same everywhere. Store an instant
for something that happened, such as a payment, and convert it for display.
[Wall clocks](../../system-design/distributed-coordination/time-and-clocks.md#two-clocks-on-every-machine)
explains why even that reading can be off.

A future appointment is different. Ola books a visit for 09:00 in Warsaw next
March. Suppose the city is due to be one hour ahead of UTC that day, so the
server stores the instant 08:00 UTC. Then the government changes its time rules,
and Warsaw will be two hours ahead. The stored instant now shows 10:00, but Ola
still comes at 09:00 by the local clock, an hour before the system expects her.

RFC 9557 names this case: a change to a zone's rules changes which instant a
future local time means[^rfc9557]. So ask whether the event already happened or
is a promise about a local clock. For a promise, store the local time and the
zone name, such as `Europe/Warsaw`, and compute the instant when you need it.
Repeating schedules have their own
[daylight saving traps](../../system-design/distributed-coordination/job-scheduling.md#missed-and-overlapping-runs).

`Temporal` is the newer JavaScript date API, with separate types for instants,
local times, and zoned times:

```ts
const local = Temporal.PlainDateTime.from("2027-03-04T09:00"); // store this
const zone = "Europe/Warsaw"; // and this
const instant = local.toZonedDateTime(zone).toInstant(); // derive this
```

It shipped in Firefox 139, Chrome and Edge 144, and Safari 27.3. Safari arrived
last, on 14 December 2026[^temporal]. Older devices stay around, so check for it
or load a
[polyfill](../frontend-in-practice/browser-support.md#syntax-and-missing-functions),
which is code that supplies a missing feature.

### Longer, shorter, taller

Translated text rarely has the length of the original. A W3C article from 2007
quotes IBM's averages for English translated into European languages, where 200%
means twice the English length[^size]:

| Characters in the English source | Average expansion |
| -------------------------------- | ----------------- |
| Up to 10                         | 200–300%          |
| 11–20                            | 180–200%          |
| 21–30                            | 160–180%          |
| 31–50                            | 140–160%          |
| 51–70                            | 151–170%          |
| Over 70                          | 130%              |

Short strings grow the most, and short strings are the ones squeezed into
buttons, tabs, and table headers. The same article reports that English "views"
became a word nearly three times as long in German and Italian, and a shorter
one in Korean[^size]. Height changes too, since Thai, Devanagari, and Arabic
script often need taller lines[^size].

So let boxes size from their content, as
[responsive design](../css-and-layout/responsive-design.md) already asks.
_Pseudo-localization_ tests this before any translation exists. A build step
replaces each message with a longer, accented version, such as
`[Šàvé çĥàñĝéš one two]`. Missing accents reveal hard-coded text, and missing
brackets reveal truncation.

Truncation hides meaning, and a longer language loses more of it. Prefer
wrapping. Where you must cut, let CSS draw the ellipsis so that the full string
stays in the page. Then give sighted users a way to read it that works by
keyboard and touch, not only by hover.

Line breaking also depends on the script. Thai is written without spaces between
words, so most applications use a dictionary to find where a line may end.
Japanese usually wraps between any two characters, with rules about
punctuation[^linebreak]. Scripts with thousands of characters also make large
font files, which
[font subsetting](../web-performance/images-and-fonts.md#smaller-fonts) splits.

Set the `lang` attribute on the page and on passages in another language.
Browsers use it to pick fonts and typographic behavior[^bidi], and screen
readers use it to load pronunciation rules. The Web Content Accessibility
Guidelines (WCAG) 2.2 require both. Success criterion 3.1.1 (Level A) covers the
page, and 3.1.2 (AA) covers passages, with exceptions such as proper
names[^wcag].

### Right to left

Arabic and Hebrew run from right to left, while numbers and Latin words inside
them run left to right. Such mixed text is _bidirectional_. Set `dir="rtl"` on
the `<html>` element, and text, flex rows, and grid columns follow that
direction[^logical].

Your own `margin-left` does not move. A _logical property_ names a side relative
to the text flow, so `margin-inline-start` means left in English and right in
Arabic[^logical]. In the same way, use `padding-inline-end` for `padding-right`,
`inset-inline-start` for `left`, and `text-align: start` for `left`.

Not everything mirrors. Google's Material Design guidelines (first version) say
to flip back and forward arrows, because they show direction of travel. They say
to keep media playback controls, clocks, and objects that look the same
everywhere, such as a keyboard[^material]. One CSS rule that mirrors all icons
gets these wrong, so decide icon by icon.

Text that users typed needs one more step. A name in Arabic placed before "– 3
reviews" in an English page can pull the number to the wrong side. The reader
then sees the 3 before the name and "reviews" after it. The fix is _isolation_,
which tells the browser to order that run on its own. Wrap the value in `<bdi>`,
or put `dir="auto"` on an element that already holds only that value[^bidi].

```html
<li><bdi>مطعم النخيل</bdi> – 3 reviews</li>
<input name="title" dir="auto" />
```

`dir="auto"` takes the direction from the first strongly directional
character[^bidi]. In plain-text strings, where markup is not available, MF2 by
default puts invisible Unicode isolation characters around the placeholder
values that need them[^mf2].

### Characters are not letters

What a reader calls one character is a _grapheme cluster_. Unicode defines how
to find its boundaries[^uax29]. It can be built from several _code points_, the
numbers Unicode assigns. JavaScript strings count _UTF-16 code units_, which are
a third thing:

| Text                | `.length` | Code points | UTF-8 bytes | Graphemes |
| ------------------- | --------- | ----------- | ----------- | --------- |
| `é` as `e` + accent | 2         | 2           | 3           | 1         |
| 👨‍👩‍👧‍👦 (a family emoji) | 11        | 7           | 25          | 1         |

The values come from `scripts/experiments/internationalization.ts`. Here
`family.slice(0, 2)` returns only the man, so a preview cut by `.length` can
change what a message means or end in a broken symbol. Cut by graphemes:

```ts
const segmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
const first = (text: string, n: number) =>
  Array.from(segmenter.segment(text), part => part.segment)
    .slice(0, n)
    .join("");
```

The same API splits words, including in Thai, which has no spaces to split on.
`Intl.Segmenter` has been in every engine since Firefox 125 in April
2024[^temporal]. Also check which unit each limit counts. A database column, an
input's `maxlength`, and a counter on screen can disagree about one string. With
a limit of 10, the family emoji is far under if you count graphemes. It is one
over in UTF-16 code units, and more than double in UTF-8 bytes.

Sorting depends on the locale as well. The default `sort()` compares code units,
so it puts `Zebra` before `apple`. An `Intl.Collator` sorts the way a language
expects, and languages disagree. German places `Öl` before `Zebra`, while
Swedish places it after `Zoo`.

For matching rather than ordering, `sensitivity: "base"` treats `a` and `á` as
equal[^ecma]. Whether that is right depends on the language, so take the locale
from the user. A list sorted and paged on the server needs the same rule in the
database.

### Choosing the language

_Language negotiation_ is matching what the user can read against what you
offer. Browsers send their preference list in the `Accept-Language` header, with
weights from 0 to 1[^rfc9110]:

```text
Accept-Language: da, en-gb;q=0.8, en;q=0.7
```

Treat it as a first guess. It reflects a browser setting, which may not match
the person at a borrowed or company machine. RFC 9110 also warns that a full
list can reveal more than the user expects[^rfc9110]. A sound order of authority
is:

1. A choice the user made, stored in the URL or the account.
2. The best match for `Accept-Language`, or `navigator.languages` in the
   browser.
3. A default language.

Put the language in the URL, such as `/pl/pricing`, when pages are public or
shared. A link then opens in the language the sender saw, and each version is
its own cache entry. If one URL serves several languages from the header, the
response needs `Vary: Accept-Language`, which widens the
[cache key](../../system-design/networking-and-security/cdn.md#the-cache-key) to
every distinct header value[^rfc9110]. Redirect only the first visit, and never
override a URL that names a language.

For the switcher, write each language in its own name, such as `Polski` or
`日本語`, and mark each option with its own `lang`. Do not use flags. A flag
stands for a country, while countries and languages do not match one to one.

Send each visitor only the language in use. A
[dynamic import](../web-performance/bundling-and-code-splitting.md#splitting-by-route-and-by-need)
of the catalog keeps the other languages out of the first download. Render the
server's HTML and the browser's first pass with the same locale, or the text
changes after load. Even with the same locale, two machines can format a value
differently because their locale data differs in version[^mf2].

## Trade-offs

| Decision        | Option                      | Gain                          | Cost                                              |
| --------------- | --------------------------- | ----------------------------- | ------------------------------------------------- |
| Message syntax  | ICU MessageFormat           | Long established              | Nested braces get hard to read                    |
|                 | MessageFormat 2             | Clearer variants, stable spec | Check your libraries and translation tools for it |
| Formatting      | Built-in `Intl`             | No locale data to download    | Output varies with the browser's data             |
| Catalog loading | One file per language       | Small download                | A request on switch, and a loading state          |
| Translation     | Machine translation, review | A fast first draft            | Reviewers still have to read it                   |

Prefer MessageFormat 2 if your library and translation tools accept it, and ICU
MessageFormat if not. The built-in `Intl` is enough unless two machines must
print exactly the same text. Their locale data can differ.

Machine translation is strong and uneven. In a 2025 research evaluation, human
reference translations reached the top group for only six of 15 language pairs.
Leading systems still struggled with domain terms and gender agreement in some
pairs[^wmt]. The test texts came from areas such as news, speech, and dialogue,
not interface labels. A two-word label carries far less context. So send its
description along, and have a speaker of the language review what users will
see.

## Worked example

**The situation.** A parcel service adds Polish and Arabic to its English app.
One screen has a heading "You have 3 parcels" and a button "Track a parcel". It
shows the recipient's name and a pickup next spring at a depot in Warsaw. These
are the givens of the exercise.

**Step 1: Make the sentences whole.** The heading becomes one message,
`parcelCount`, described as "parcels the user will receive". The pickup line
becomes one message with a `{when}` placeholder.

**Step 2: Count the variants.** The plural message needs a sentence for every
category the language has. That is 2 in English, 4 in Polish, and 6 in Arabic,
so 12 sentences to write and review for this one heading[^plural]. Your tests
render it with 0, 1, 2, 5, 11, 22, 100, and 1.5 in each language, which reaches
every category listed for these three.

**Step 3: Format values from the locale.** Store the pickup as
`2027-03-04T09:00` plus `Europe/Warsaw`. Display it with `Intl.DateTimeFormat`
in that zone, so a customer abroad still sees the depot's clock. Say on screen
which city's time it is.

**Step 4: Make room.** "Track a parcel" has 14 characters. By IBM's averages for
European languages, a string of 11 to 20 characters averages 180 to 200%, which
here is 25 to 28 characters[^size]. The button therefore has no fixed width, and
the toolbar may wrap. Pseudo-localization at double length checks this today.

**Step 5: Turn the layout around.** The route `/ar/` sets `lang="ar"` and
`dir="rtl"` on the server. Spacing uses logical properties. The back arrow
flips, the clock icon does not. The recipient's name sits in `<bdi>`, because it
may be in either direction.

**Step 6: Load and verify.** Each route imports one catalog. A build check fails
when a language lacks a key or a required plural category, because a silent
fallback to English is easy to miss. Speakers of Polish and Arabic review the
screen itself, not a spreadsheet, so they see length and context.

**What this did not solve.** Sorting on the server needs a collation rule in the
database. Addresses, personal names, and legal text follow local habits that no
formatter covers.

**The result.** Adding a fourth language takes a catalog, a review, and a layout
check, with no change to the screen's code.

## In an interview

**Bring it up when** a design shows text to users in more than one country, or
stores names, dates, amounts, or appointments.

**Say it in one breath:** "I keep whole messages in per-language catalogs,
choose plural forms with CLDR rules, and format values from the locale. The
layout uses logical properties so it can flip, and the language is part of the
URL."

**Then name the cost.** Every new message now needs a description and a
translation in each language, so releases either wait for translation or show a
fallback. Say which one your design does.

**Expect these follow-ups:** how to store a meeting a year away, why
`count === 1` is not enough, and how to find text that nobody externalized.

## Self-check

<details>
<summary>Why is an <code>n === 1</code> test wrong for Polish, even with translated words?</summary>

It can express two forms, while Polish has `one`, `few`, and `many` for whole
numbers. So 2 and 5 take different words, and 12 behaves like 5.

</details>

<details>
<summary>A clinic stores a visit next year as a UTC timestamp. What can go wrong?</summary>

The zone's rules can change before the visit. The stored instant then shows a
different local time from the one the patient agreed to. Store the local time
and the zone name, and derive the instant.

</details>

<details>
<summary>An Arabic user name appears in an English sentence, and the number after it moves. Why, and what fixes it?</summary>

The browser orders the whole line together, so punctuation and numbers next to a
right-to-left name can be placed as if they belonged to it. Isolate the name
with `<bdi>`, or with `dir="auto"` on an element that holds only the name.

</details>

## Related

- [Responsive Design](../css-and-layout/responsive-design.md) — the flexible
  layout that lets translated text grow.
- [Images and Fonts](../web-performance/images-and-fonts.md) — how font files
  for large scripts are split and loaded.
- [Bundling and Code Splitting](../web-performance/bundling-and-code-splitting.md)
  — how one catalog per language stays out of the others' downloads.
- [Semantic HTML and ARIA](./semantic-html-and-aria.md) — the accessible names
  and labels that need translating too.
- [Forms](../components-and-state/forms.md) — where typed text, limits, and
  error messages meet these rules.

## Sources

[^icu]:
    Unicode Consortium. "Formatting Messages." ICU Documentation. Accessed
    December 2026.
    <https://unicode-org.github.io/icu/userguide/format_parse/messages/>

[^plural]:
    Unicode CLDR. "Language Plural Rules." CLDR 49 charts, 2026.
    <https://www.unicode.org/cldr/charts/49/supplemental/language_plural_rules.html>

[^mf2]:
    Unicode Consortium. "Unicode Technical Standard #35, Part 9: MessageFormat."
    CLDR 49, 2026.
    <https://www.unicode.org/reports/tr35/tr35-messageFormat.html>

[^msgproposal]:
    TC39. "Intl.MessageFormat" proposal, Stage 1. Accessed December 2026.
    <https://github.com/tc39/proposal-intl-messageformat>

[^wcag]:
    W3C. "Understanding Success Criterion 3.1.1: Language of Page" and
    "Understanding Success Criterion 3.1.2: Language of Parts." WCAG 2.2.
    Accessed December 2026.
    <https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html> and
    <https://www.w3.org/WAI/WCAG22/Understanding/language-of-parts.html>

[^ecma]:
    Ecma International. "ECMAScript 2027 Internationalization API Specification
    (ECMA-402)." Draft of 23 December 2026. <https://tc39.es/ecma402/>

[^rfc9557]:
    Sharma, Bormann. "Date and Time on the Internet: Timestamps with Additional
    Information." RFC 9557, IETF, 2024.
    <https://www.rfc-editor.org/rfc/rfc9557.txt>

[^temporal]:
    Web Platform Status. "Temporal" and "Intl.Segmenter." Accessed
    December 2026. <https://webstatus.dev/features/temporal> and
    <https://webstatus.dev/features/intl-segmenter>

[^size]:
    W3C Internationalization. "Text size in translation." Accessed
    December 2026. <https://www.w3.org/International/articles/article-text-size>

[^linebreak]:
    W3C Internationalization. "Approaches to line breaking." Accessed
    December 2026.
    <https://www.w3.org/International/articles/typography/linebreak.en>

[^bidi]:
    W3C Internationalization. "Inline markup and bidirectional text in HTML."
    Accessed December 2026.
    <https://www.w3.org/International/articles/inline-bidi-markup/>

[^logical]:
    MDN. "CSS logical properties and values", "Basic concepts of flexbox", and
    "direction." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Logical_properties_and_values>,
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Flexible_box_layout/Basic_concepts>,
    and
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/direction>

[^material]:
    Google. "Bidirectionality." Material Design guidelines, first version.
    Accessed December 2026.
    <https://m1.material.io/usability/bidirectionality.html>

[^uax29]:
    Unicode Consortium. "Unicode Standard Annex #29: Unicode Text Segmentation."
    Accessed December 2026. <https://www.unicode.org/reports/tr29/>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9110.txt>

[^wmt]:
    Kocmi et al. "Findings of the WMT25 General Machine Translation Shared Task:
    Time to Stop Evaluating on Easy Test Sets." WMT, 2025.
    <https://www2.statmt.org/wmt25/pdf/2025.wmt-1.22.pdf>
