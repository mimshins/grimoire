---
title: Forms
summary:
  How to collect input so that people can fix mistakes, the server stays the
  judge, and one click makes one order.
type: concept
status: reviewed
tags: [frontend, forms, validation, accessibility]
last-verified: 2026-12-30
aliases: [web forms, form handling]
terms:
  Constraint validation: "#what-the-browser-already-does"
  Inline validation: "#when-to-validate"
  Error summary: "#errors-people-can-fix"
  Double submission: "#submitting-once"
  Form draft: "#long-forms-and-drafts"
requires:
  - ./client-state.md
---

# Forms

## TL;DR

- A plain HTML form with named fields already sends data, works without script,
  submits on Enter and checks simple rules. Build on it.
- Check in the browser to help the person, and check again on the server to
  protect the data. Share one set of rules so the two agree.
- Do not show an error while someone is still typing a first answer. Show it
  when they leave the field or submit, then update it as they fix it.
- Keep what they typed, say how to fix each error, and move focus to the
  problem. Leave the submit button enabled.
- A double click or a retry is stopped on the server, with an
  [idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys).
  A disabled button is only a hint.

## Why it matters

A form is where a person hands work to your system, such as an address or a long
application. If the form loses that work or says only "invalid input", the
person has to guess. Some give up. Others order twice, because they could not
tell whether the first click worked.

The browser already solves much of this. A form rebuilt from generic boxes and
click handlers can lose parts nobody listed, such as submitting with Enter. So
the question is which parts to keep, and what to add on top.

## How it works

### What the browser already does

A `<form>` groups _form controls_, which are the inputs, selects, text areas and
buttons. A submit button sends the form to the `action` address, with no
JavaScript at all. The default method, `GET`, puts the data in the URL, and
`POST` puts it in the body of the request[^html-forms].

```html
<form method="post" action="/bookings">
  <input type="hidden" name="key" value="3f1c9a2e-…" />

  <label for="name">Name</label>
  <input
    id="name"
    name="name"
    autocomplete="name"
    required
    aria-describedby="name-error"
  />
  <p id="name-error"></p>

  <label for="email">Email</label>
  <input
    id="email"
    name="email"
    type="email"
    autocomplete="email"
    required
    aria-describedby="email-error"
  />
  <p id="email-error"></p>

  <label for="tickets">Tickets (1 to 8)</label>
  <input
    id="tickets"
    name="tickets"
    inputmode="numeric"
    required
    aria-describedby="tickets-error"
  />
  <p id="tickets-error"></p>

  <button>Book</button>
</form>
```

Each `<label>` gives its input a visible name.
[Screen readers](../accessibility-and-languages/semantic-html-and-aria.md#labels-for-form-fields),
which read the page aloud, announce that name. The `aria-describedby` attribute
ties a second piece of text to the input, here the place where its error will
appear.

Only controls with a `name` attribute are sent. Disabled controls, unchecked
boxes and buttons other than the one that submitted are left out[^html-forms].
`new FormData(form)` gives script the same names and values, except the clicked
button's. So you do not have to read inputs one by one.

Pressing Enter in a text field usually submits too. This is _implicit
submission_, and it acts as a click on the form's first submit button. If that
button is disabled, nothing happens[^html-forms]. From script, call
`form.requestSubmit()`, which validates and fires the `submit` event. The older
`form.submit()` skips both[^html-forms].

_Constraint validation_ is the browser's built-in checking. Attributes such as
`required`, `type="email"`, `pattern` and `maxlength` state rules. The browser
blocks submission while a rule fails, reports at least one problem, and may
focus that field[^html-forms]. Script can read each result and add its own rule
with `setCustomValidity`. In CSS, `:user-invalid` styles a field as wrong only
after the person has interacted with it. It has worked in all major browsers
since November 2023[^mdn-user-invalid].

The checks test shape only. `type="email"` accepts `ana@example`, because the
standard allows an address with no dot after the `@`[^html-input]. A rule across
two fields needs script, and only the server knows whether a seat is still free.
Anyone can also skip them. The standard says servers should not rely on them,
and that they are not a security mechanism[^html-forms].

### One schema on both sides

The browser check exists for people, because it answers at once and costs no
round trip. The server check decides what is true, because a request can come
from a script that never loaded your page. Writing the rules twice lets them
drift. Someone lowers the ticket limit on the server from 8 to 6 and forgets the
page. A buyer who asks for 7 then passes every check on screen, and the server
refuses the form.

So write them once, as a
[_schema_](../frontend-in-practice/types-at-the-edges.md#parsing-instead-of-trusting).
A schema takes unknown input and returns either clean data or a list of
problems, each with its place. Libraries such as Zod, Valibot and ArkType share
an interface for this, called Standard Schema[^standard-schema]. A plain
function shows the idea:

```ts
// booking.ts, imported by the page and by the server
type Field = "name" | "email" | "tickets";
export type Errors = Partial<Record<Field, string>>;

export function checkBooking(data: FormData): Errors {
  const errors: Errors = {};
  const text = (field: Field) => String(data.get(field) ?? "").trim();
  if (!text("name")) errors.name = "Enter your name";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text("email")))
    errors.email = "Enter an email address, like ana@example.org";
  if (!/^[1-8]$/.test(text("tickets")))
    errors.tickets = "Enter a number of tickets from 1 to 8";
  return errors;
}
```

A shared schema cannot cover facts that only the server holds, so the page must
still show errors that arrive after a round trip.

### When to validate

_Inline validation_ means checking a field while the person is still on the
page, before they submit. Its value depends on the moment. Too early, and the
form says a half-typed address is wrong. Too late, and the person has to travel
back to a field they finished a minute ago.

```figure
name: validation-timing
alt: An email field above three cards, one for each validation time. Typing a good address shows errors on most keys under the first rule and none under the other two.
guide:
  - "**Each card** is one rule applied to the same field. All three use the same test, so only the moment differs."
  - "**On each key** shows its error from the first character. The other two stay quiet until you leave the field or submit, and then follow every key."
  - "**Keys typed under an error** counts how long each rule told you that you were wrong."
  - "The buttons type for you. Clicking any button also moves focus out of the field, which counts as leaving it."
  - "**Try** typing the good address and compare the counts. Then type the one without a dot, leave the field, and add `.org` yourself."
```

_Figure: A rule that checks on every key calls a correct address wrong for 13 of
its 15 keys[^script]._

Follow `ana@example.org` under the first rule. For three keys it asks for an
`@`. Then it asks for an ending, and it goes quiet only at `ana@example.or`,
which is the fourteenth key. The other two rules never speak, because the
address is right before anyone leaves the field. With `ana@example` they differ.
The second rule speaks on leaving, while the person is still nearby, and the
third waits for submit.

The sources agree that a check can come too early. They differ on when it should
come.

| Source                                               | What was tested                                              | What it found or advises                                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Bargas-Avila et al., 2007, peer-reviewed[^bargas]    | Two lab studies, 77 and 90 students, artificial input rules  | Errors shown in the form after submit led to fewer repeat errors than errors shown on leaving a field. People often ignored the early ones |
| Wroblewski, 2009, industry study[^wroblewski]        | 22 people, six versions of a sign-up form                    | The best inline version beat submit-only: success up 22%, errors down 22%. Messages during typing were slower                              |
| Baymard Institute, 2024, usability testing[^baymard] | Checkout and account forms. The article gives no sample size | Check when the person leaves the field. Remove the error as soon as the value is right                                                     |
| GOV.UK Design System[^govuk]                         | Guidance, not a study                                        | Check when the person moves on by submitting. Check earlier only if your research shows it helps                                           |

Treat the percentages with care. Only 22 people tested six versions of the form,
and the figures are for the best version[^wroblewski]. The same study saw that
messages mattered most on fields that were hard to get right, such as a username
or a password.

A reasonable default follows, and it is a judgment rather than a finding. Stay
quiet on a field's first visit. Check it on leaving if people often get it
wrong, and otherwise on submit. Once an error is on screen, check on every key,
so it disappears the moment the value is right. Do not flag an empty field that
someone only tabbed past. A check that asks the server, such as "is this name
taken?", should also
[wait for a pause](../browser/tasks-microtasks-frames.md#doing-less-later-or-once)
and [drop stale answers](./server-state.md#race-conditions).

### Errors people can fix

A useful message says what happened and how to fix it, in plain words. The
GOV.UK guidance avoids "invalid", "forbidden" and generic lines such as "This
field is required", and words each message for its own cause[^govuk]. "Enter a
number of tickets from 1 to 8" tells the person what to type.

Put the message beside its field, mark the field with `aria-invalid`, and move
focus there. Focus is the place where typing goes next, so a keyboard or screen
reader user lands on the problem. Text and a shape carry the meaning, because
color alone is invisible to some people.

```ts
function showErrors(form: HTMLFormElement, errors: Errors): void {
  for (const input of form.querySelectorAll<HTMLInputElement>("input")) {
    if (input.type === "hidden") continue;
    const message = errors[input.name as Field] ?? "";
    input.setAttribute("aria-invalid", String(message !== ""));
    form.querySelector(`#${input.name}-error`)!.textContent = message;
  }
  form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
}

const form = document.querySelector("form")!;
form.noValidate = true; // without script, the browser's own checks still run
form.addEventListener("submit", event => {
  const errors = checkBooking(new FormData(form, event.submitter));
  if (Object.keys(errors).length === 0) return; // let the browser send it
  event.preventDefault();
  showErrors(form, errors);
});
```

`preventDefault()` cancels the
[default action](../browser/dom-events.md#stopping-and-preventing), which here
is sending the form.

A long form also needs an _error summary_: a box at the top that lists every
error, each as a link to its field. GOV.UK shows one even for a single error. It
moves focus to the summary rather than the first field, and repeats each message
word for word in both places[^govuk]. For a short form, focusing the first bad
field is a simpler choice.

Do not disable the submit button until the form is valid. A disabled button does
not say what is missing, cannot run the check that would tell, and also blocks
Enter[^html-forms]. GOV.UK advises avoiding disabled buttons because they have
poor contrast and can confuse people[^govuk]. Let them click, then answer with
the errors.

### Submitting once

_Double submission_ is one intention that reaches the server twice. A person
double-clicks, presses Enter again on a slow network, or retries after a lost
response. In the last case the first request may have succeeded, and the browser
cannot know.

Page-level guards help with the first two. Script that sends the form can ignore
further submits while one is running and show "Booking…". When the browser sends
it, a newer submission cancels only one still waiting to start[^html-forms], so
a second click may come too late. No page guard helps once a request has left,
so the server has to recognize the repeat.

Give each rendered form a random key, here the hidden `key` field. The server
saves the key with the booking in one step, and answers any repeat from that
record. The
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
section explains the rules on the server side.

```mermaid
sequenceDiagram
    accTitle: A double click against an idempotency key
    accDescr: Two requests carry the same key. The server creates one booking and answers the second request from the stored result.
    participant B as Browser
    participant S as Server
    B->>S: POST, key K
    B->>S: POST, key K (second click)
    S->>S: book once, store result under K
    S-->>B: redirect to booking 41
    S-->>B: redirect to booking 41
```

_Figure: Both clicks get the same answer, and only one booking exists._

A lost response takes the same path. Ines presses Book on a train, the server
makes booking 41, and the answer never reaches her phone. She presses again. The
form still holds key K, so the server finds booking 41 and sends her there. If
the page made a new key on each click, the server would see a new request and
sell her a second set of tickets.

The redirect matters as well. When a successful `POST` answers with a redirect
to a result page, reloading that page asks for the result again and does not
resend the data. A form that posts by script should keep the same key for every
retry of one attempt, and take a new key after success. Showing success before
the server confirms it is an [optimistic update](./optimistic-updates.md), which
suits a "like" far better than a payment.

### Long forms and drafts

A form is _dirty_ when its values differ from the ones it started with. Every
input keeps its starting text in `defaultValue`, so the comparison needs no
extra state. Checkboxes use `checked` and `defaultChecked`.

```ts
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
const dirty = () =>
  [...form.querySelectorAll("input")].some(i => i.value !== i.defaultValue);

form.addEventListener("input", () => {
  if (dirty()) addEventListener("beforeunload", warn);
  else removeEventListener("beforeunload", warn);
});
// registered after the validation listener, so a rejected submit stays guarded
form.addEventListener("submit", event => {
  if (!event.defaultPrevented) removeEventListener("beforeunload", warn);
});
```

The `beforeunload` event lets a page ask the browser to confirm before it
closes, reloads or navigates away. You cannot choose the wording, and the person
must have interacted with the page. Phones often do not fire it, and Safari on
iOS does not support it at all as of December 2026[^mdn-beforeunload]. Add it
only while there is unsaved work. It also stays silent when a
[client-side router](./client-side-routing.md) changes the view without
unloading the page, so the router needs its own check.

Because the warning is unreliable, save long work as a _form draft_: a copy of
the unfinished values that survives the page. Save while the person types, after
a pause, and again when the page becomes hidden, since `visibilitychange` is a
more dependable moment than unload[^mdn-beforeunload].

- A local draft, in [browser storage](../browser/browser-storage.md), works
  offline but stays on one device.
- A server draft follows the person across devices, and needs an account or a
  secret link, plus a rule for deleting old drafts.
- Passwords and card details stay out of both, because a draft outlives the
  moment you needed them.

Splitting a long form into steps shows less at once, and each step's submit is a
natural point to validate and save. It costs more page changes and makes review
harder. Keep earlier answers and never ask for a fact twice. Put the current
step [in the URL](./client-state.md#state-in-the-url), so that Back works.

### Server errors

A rejection from the server should look like any other form error, so return
which field is wrong and why. RFC 9457 defines a standard JSON error body. One
of its examples adds a list of errors to it, with status `422`, and each error
has a `detail` and a `pointer` to the field[^rfc9457].

Keep three cases apart, because each needs a different next step:

- **A field is wrong.** Show the message at the field and keep every value.
- **The whole request was refused**, as with a sold-out event. Say so at the top
  of the form.
- **No answer arrived.** Say that the result is unknown, and offer a retry with
  the same key. "Booking failed" would be a guess. A buyer who believes it may
  open the form again, get a new key, and book twice.

Without script, the server renders the page again with the typed values and the
messages in it. Escape those values, or the form becomes a way to
[inject script](../../system-design/security/injection-attacks.md#cross-site-scripting).
A form that posts with a login cookie also needs a defense against
[cross-site request forgery](../../system-design/security/cross-origin-requests.md#cross-site-request-forgery).

### Autofill and input types

_Autofill_ is the browser filling fields from saved data. The `autocomplete`
attribute tells it what each field holds, with tokens such as `name`, `email`,
`street-address`, `postal-code`, `cc-number`, `current-password`, `new-password`
and `one-time-code`[^html-forms]. `shipping` and `billing` in front of a token
separate two addresses on one page[^html-forms].

`type` and `inputmode` answer different questions. `type` says what kind of
value it is and may add validation. `inputmode` only chooses the on-screen
keyboard.

`type="number"` is for quantities. The standard says it is wrong for strings of
digits that are not amounts, such as card numbers and postal codes[^html-input].
For those, use a text input with `inputmode="numeric"`. In 2020 GOV.UK dropped
number inputs, citing accessibility problems, letters silently discarded in some
browsers and values changed by scrolling[^govuk-number]. A number input also
reports an empty value while its text is not a valid number[^html-input], so
script cannot say what was typed.

Names break simple rules. Some people have one name only, or a name of one
letter. Others have two family names, spaces or apostrophes, or put the family
name first. So ask for one full-name field unless you truly need the parts.
Accept accented letters and, where your system can, other alphabets. Do not
require a family name, and keep their capital letters[^w3c-names].

Be lenient with paste. People paste values with stray spaces, and card numbers
with dashes, so strip those characters before you check[^govuk]. Never block
paste in a password field. NIST's guideline requires verifiers to allow password
managers and autofill. It says they should permit paste too, to help password
managers where autofill is not available[^nist].

## Trade-offs

**Who holds the value.** In an
[uncontrolled input](./component-design.md#who-owns-the-state), the DOM holds
the text and your code reads it when needed. In a _controlled_ one, your state
holds it and the input displays that state.

| Approach     | You get                                                 | You pay                                                 |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------- |
| Uncontrolled | No work per keystroke, and the form works before script | Reacting to a value needs an event listener             |
| Controlled   | Live formatting, derived text and cross-field rules     | An update per keystroke, and more state to keep in step |

The cost depends on what re-renders. In React 19, a controlled input sets state
on each key. If the component holding that state renders a large tree, typing
can get slow. The documented fixes are to move the state down or to defer the
slow part[^react-input]. Vue 3.5 offers `v-model`, which treats your JavaScript
state as the source of truth. With its `.lazy` modifier it syncs after `change`
events rather than on every `input`. It also does not update while an input
method is still composing characters, as with Chinese or Japanese[^vue-forms].
The [rendering model](./ui-reactivity.md) of your framework decides how far one
keystroke spreads, so measure before you rewrite.

Start uncontrolled. One reaction, such as clearing an error in the booking form,
needs only a listener. Choose controlled when the text itself must change as the
person types, or when several parts of the page follow it.

**Built-in messages or your own.** The browser's messages cost nothing and work
without script. You cannot fully control their look, place or wording, which is
why GOV.UK turns them off and renders its own[^govuk]. Once you turn them off,
accessibility is yours to get right.

## Worked example

**The situation.** A conference sells tickets through one page. The givens of
this exercise: buyers enter a name, an email and up to eight tickets, often on
poor phone networks. Support reports duplicate bookings, and buyers who "cannot
press Book".

1. **Start from HTML.** Use [the form above](#what-the-browser-already-does). It
   books even before script loads, which matters on a poor network.
2. **Write the rules once.** `checkBooking` runs in the page and on the server.
   Only the server checks the seat count.
3. **Remove the disabled button.** Book stayed disabled until every field
   passed, so a trailing space in the ticket count left a dead button. Enable
   it, trim in the schema, and show errors on submit.
4. **Choose the moment.** Add a check on leaving for email, because a typo there
   loses the ticket. The other two fields can wait for submit.
5. **Put focus on the problem.** With three fields, focusing the first bad one
   is enough, so skip the summary.
6. **Book once.** The server stores the `key` with the booking in one
   transaction, then redirects to the booking page.
7. **Check the failures.** If the seats sell out while the buyer types, the
   server says so and keeps every value. If a response is lost, the retry
   carries the same key.

The key does not stop one person who books twice on purpose in two tabs, because
each tab has its own key. A limit per email would be a business rule. Payment is
a separate design, in
[Design a Payment System](../../system-design/interview-problems/payment-system.md).

**The result.** One HTML form and one shared check serve every buyer, and a
server key turns repeats into one booking.

## In an interview

**Bring it up when** a design includes sign-up,
[checkout](../interview-problems/checkout-form.md), settings, or any write a
person types.

**Say it in one breath:** "I'd start with a real HTML form, validate with one
schema on client and server. I'd show errors after the person leaves a field or
submits, and make the write idempotent so a double click is harmless."

**Then name the trade-off.** Controlled inputs make live behavior easy and add
work per keystroke.

**Expect these follow-ups:**

- Why validate twice? The browser check is for feedback, and it can be skipped.
- The user clicked twice. What stops the second charge?
- Typing lags in a large form. Where do you look first? (What re-renders on each
  key.)

## Self-check

<details>
<summary>A form has a disabled submit button until all fields are valid. What can a keyboard user no longer do, and why?</summary>

Submit with Enter. Implicit submission clicks the first submit button, and
nothing happens when that button is disabled. So the person also gets no error
list to explain what is missing.

</details>

<details>
<summary>The page disables the button after the first click. Why can an order still be created twice?</summary>

The first request may succeed while its response is lost, and the person or the
code retries. Only the server can recognize the repeat, with a key that it
stores together with the order.

</details>

<details>
<summary>Why is <code>beforeunload</code> not enough to protect a long form?</summary>

It only asks a question, phones often skip it, and Safari on iOS never fires it.
A client-side router changing views does not fire it either. Save a draft while
the person works and when the page becomes hidden.

</details>

## Related

- [Client State](./client-state.md#surviving-a-reload) — where unfinished values
  can live, and what a reload destroys.
- [Optimistic Updates](./optimistic-updates.md) — showing a result before the
  server confirms it, and taking it back.
- [API Design](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  — how the server makes a repeated request safe.

## Sources

[^html-forms]:
    WHATWG. "HTML Standard: Forms (form control infrastructure, form submission,
    constraints, autofill)." Living Standard. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-2>,
    <https://html.spec.whatwg.org/multipage/forms.html#dom-form-requestsubmit>

[^html-input]:
    WHATWG. "HTML Standard: The input element." Living Standard. Accessed
    December 2026.
    <https://html.spec.whatwg.org/multipage/input.html#number-state>,
    <https://html.spec.whatwg.org/multipage/input.html#e-mail-state-(type=email)>

[^mdn-user-invalid]:
    MDN. ":user-invalid CSS pseudo-class." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:user-invalid>

[^standard-schema]:
    Standard Schema. "A common interface for TypeScript validation libraries."
    Accessed December 2026. <https://standardschema.dev/schema>

[^script]: Script, `scripts/experiments/forms.ts`.

[^bargas]:
    Bargas-Avila, Oberholzer, Schmutz, de Vito, Opwis. "Usable error message
    presentation in the World Wide Web: Do not show errors right away."
    Interacting with Computers 19(3), 2007.
    <https://doi.org/10.1016/j.intcom.2007.01.003> Open copy:
    <https://web.archive.org/web/20231125012636/https://doc.rero.ch/record/296075/files/iwc19-0330.pdf>

[^wroblewski]:
    Wroblewski. "Inline Validation in Web Forms." A List Apart, 2009.
    <https://alistapart.com/article/inline-validation-in-web-forms/>

[^baymard]:
    Scott, Baymard Institute. "Usability Testing of Inline Form
    Validation." 2024.
    <https://baymard.com/research-articles/inline-form-validation>

[^govuk]:
    GOV.UK Design System. "Validation", "Error message", "Error summary" and
    "Button." Accessed December 2026.
    <https://design-system.service.gov.uk/patterns/validation/>,
    <https://design-system.service.gov.uk/components/error-message/>,
    <https://design-system.service.gov.uk/components/error-summary/>,
    <https://design-system.service.gov.uk/components/button/>

[^govuk-number]:
    GOV.UK Technology Blog. "Why the GOV.UK Design System team changed the input
    type for numbers." 2020.
    <https://technology.blog.gov.uk/2020/02/24/why-the-gov-uk-design-system-team-changed-the-input-type-for-numbers/>

[^mdn-beforeunload]:
    MDN. "Window: beforeunload event." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event>

[^rfc9457]:
    Nottingham, Wilde, Dalal. "Problem Details for HTTP APIs." RFC 9457, 2023.
    <https://www.rfc-editor.org/rfc/rfc9457.html>

[^w3c-names]:
    W3C Internationalization. "Personal names around the world." Accessed
    December 2026.
    <https://www.w3.org/International/questions/qa-personal-names>

[^nist]:
    NIST. "Digital Identity Guidelines: Authentication and Authenticator
    Management." SP 800-63B-4, 2025.
    <https://pages.nist.gov/800-63-4/sp800-63b.html>

[^react-input]:
    React. "&lt;input&gt;." React 19 reference. Accessed December 2026.
    <https://react.dev/reference/react-dom/components/input>

[^vue-forms]:
    Vue.js. "Form Input Bindings." Vue 3 guide. Accessed December 2026.
    <https://vuejs.org/guide/essentials/forms.html>
