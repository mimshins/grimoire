---
title: Design a Checkout Form
summary:
  A shop's checkout page, designed from the browser's side. The hard part is
  taking one payment exactly once while keeping card numbers out of your page.
type: problem
status: reviewed
tags: [frontend, forms, idempotency, accessibility, security]
last-verified: 2026-12-30
requires:
  - ../components-and-state/forms.md
  - ../../system-design/core-concepts/api-design.md
---

# Design a Checkout Form

## TL;DR

- Build a **few server-rendered pages**, one per step, and save each step in a
  **draft on the server**. Put the card fields in a frame that the payment
  company serves, so card numbers never enter your page.
- The browser only displays totals. The server computes them. The request that
  places the order carries the same **idempotency key** on every retry, and the
  server allows one live order for each cart.
- The deciding requirement is that a buyer who reloads, loses signal or visits
  their bank finds their work again and pays once.
- A small shop that can give up resuming is better served by one page that
  redirects to the payment company.

## The problem

"Design the checkout page of an online shop. A buyer gives a contact address and
a shipping address, chooses how the parcel travels, pays, and reviews the
order."

The form itself is ordinary. It is hard for four reasons. Card numbers are
dangerous to hold. An answer can get lost after the money has moved. The buyer's
bank may take them to another page. Prices change while they type.

The servers that move and record money are in
[Design a Payment System](../../system-design/interview-problems/payment-system.md).

## Requirements

**It must** let a **guest**, a person with no account, give contact, address,
delivery choice and payment, then review. It should offer **wallets**, such as
Apple Pay or Google Pay, which already hold the buyer's card and address. It
survives reload, the back button and the bank's extra check, and works with a
keyboard and a screen reader, which reads the page aloud.

**How well.** These are givens of the exercise:

- 300,000 visits to checkout a day, of which 100,000 end in a paid order.
- One intention to buy makes at most one order and one charge.
- Card numbers never reach the shop's scripts or servers.
- The first step is usable within a second on a slow phone connection.
- An unfinished checkout can be resumed for seven days on the same device.

**Out of scope:** the cart, refunds, fraud scoring and the servers.

**Assumptions,** each worth saying aloud. The shop uses one payment company, the
**provider**, which takes card details and talks to banks. It offers its own
payment page and fields to embed in yours. Stock is checked when the order is
placed, and each checkout has one currency.

## Estimates

A day has 86,400 seconds, and the busiest moment is assumed to run at ten times
the average. All inputs below are givens of the exercise[^script].

| Quantity                                     | Result                   | What it decides                       |
| -------------------------------------------- | ------------------------ | ------------------------------------- |
| Paid orders                                  | 1.2 a second, peak 12    | Load on the order request is small    |
| Visits that do not end in an order           | 200,000 a day            | Where people stop is worth measuring  |
| Draft saves, 8 per visit                     | 28 a second, peak 278    | Saving each step is affordable        |
| Drafts of 2 KB kept 7 days                   | 4.2 GB                   | They fit in one ordinary database     |
| Lost answers, 1 in 100 orders                | 1,000 a day              | Retries must be designed, not handled |
| Bank checks that leave the page, 1 in 5      | 20,000 a day             | Leaving and returning is a main path  |
| Price or stock changed while open, 1 in 200  | 1,500 a day              | "Your total changed" is a main path   |
| Page of 60 KB or 400 KB at 200 KB per second | 0.3 s or 2 s to download | Script on the first step is a budget  |

_Decides:_ traffic does not shape this design. Lost work and slow phones do.

## Three solutions

All three share the following rules.

**The card number stays with the provider.** The buyer types it on the
provider's page or in a **frame**, a page from another site shown inside yours.
The browser's
[same-origin policy](../../system-design/security/cross-origin-requests.md#the-same-origin-policy)
stops your scripts from reading inside such a frame. Your code gets only a
**token**, a stand-in that the provider can turn back into a charge.

This matters because of **PCI DSS** (Payment Card Industry Data Security
Standard), the rules for handling card data, in version 4.0.1 as of
December 2026. An **SAQ** (Self-Assessment Questionnaire) is a checklist that a
merchant fills in about itself. **SAQ A** covers only a subset of the rules. It
is for merchants who outsource all handling of card data to compliant third
parties[^saqa]. Card inputs of your own would put the number in your page.

A frame does not settle everything, because a hostile script on your page cannot
read it but can cover it with a fake one. Since 31 March 2025, SAQ A merchants
who embed the frame must confirm that their site is not susceptible to script
attacks[^saqa][^faq]. You can use techniques such as those in PCI DSS
requirements 6.4.3 and 11.6.1, or get the provider's confirmation that its
solution does so. A redirect does not carry this criterion[^faq]. The two
requirements cover authorizing the scripts on a payment page, checking their
integrity and detecting tampering[^pci-scripts]. SAQ A no longer lists them,
though the standard still does[^saqa]. Ask whoever processes your card payments
which questionnaire applies to you.

**The server computes every amount.** The browser sends items and a delivery
option, never a price, because anyone can edit a request. The server answers
with a **quote**: lines, delivery, tax, total, and a version number that changes
when any of them does. The order request names the version the buyer saw. If it
is old, the server refuses and returns the new quote. Lena's page shows 54.90
EUR, from version 3. While she types, delivery goes up and version 4 says 56.90.
Her order names version 3, so she sees the new total before anyone charges her.

**One intention, one order.** Lena presses Pay on a train. The shop charges her
card, and the answer is lost in a tunnel. Her phone cannot tell this from a
request that never arrived. Sending again is right for one case and charges her
twice in the other. A double click can also charge her twice. An **idempotency
key** is a random name for one attempt, sent with every copy of the request. The
server stores it with the result and answers a repeat from that record
([retries and idempotency keys](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys),
[submitting once](../components-and-state/forms.md#submitting-once)). The key
stays with the cart, so a reload or a second tab gets the same one. A new key
comes only after a definite answer, such as a decline or a changed quote.
[Design a Payment System](../../system-design/interview-problems/payment-system.md)
makes the key when the buyer presses Pay. That stops a double click, and its
rule of one open payment per order covers a reload.

A key only recognizes copies of one request. It cannot say whether the cart is
already being paid for under another key. So the server also allows **one live
order for each cart**, which awaits payment, is confirming or is paid. A request
with another key gets that order's state, not a second charge. Only an unpaid
order can be replaced, after its payment at the provider is closed.

**Forms behave like forms.** Each input has a visible label, and errors appear
[when the buyer leaves a field or submits](../components-and-state/forms.md#when-to-validate).
[WCAG 2.2](../accessibility-and-languages/testing-accessibility.md#what-the-standard-asks),
the accessibility standard, asks that errors are described in text. After a
rejected submit, keep every value and put a message beside each wrong field,
such as "Enter a postcode, for example 00100". Mark the field with
`aria-invalid`, link the message to it with `aria-describedby`, and
[move focus to the first one](../components-and-state/forms.md#errors-people-can-fix).
A page from the server can do that with `autofocus`. Where a page commits money,
the buyer must be able to reverse, check or confirm the submission[^wcag]. The
review step is that confirmation.

**Typing is spared.** The `autocomplete` attribute tells the browser what to
fill from saved data[^autofill]. Use `email`, `tel`, `shipping name`,
`shipping address-line1`, `shipping address-level2` (the city),
`shipping postal-code` and `shipping country`. Billing uses `billing` instead
and defaults to "same as shipping", because WCAG asks that information already
given is filled in or offered again[^wcag]. No account is asked for before
payment.

### Solution 1 — One page, then the provider's payment page

The shop serves **one HTML page** built on the server, with contact, address,
delivery and a review of the total. Payment happens on a **hosted page**: a page
the provider serves on its own address. Providers offer this ready-made, and
some can also embed it[^checkout].

1. The buyer opens `/checkout`. The server renders the form with the current
   quote and a hidden field that holds the cart's idempotency key.
2. The buyer fills it in. "Show delivery options" is a submit button that
   returns the same page with options for that address. It works without script.
3. "Pay 54.90 EUR" posts the form. The server validates, checks the quote
   version and stock, saves the order as _awaiting payment_, and creates a
   payment session at the provider.
4. The server answers `303 See Other`, which sends the browser to the hosted
   page. A double click sends the same key twice, so both get the same session.
5. The buyer pays there, including any bank check. The provider sends the
   browser back to a return address with a long random name, which is hard to
   guess.
6. The server asks the provider what happened, because arriving at an address
   proves nothing. If the buyer never returns, the provider's notification
   settles the order.

```mermaid
sequenceDiagram
    accTitle: Checkout with a hosted payment page
    accDescr: The shop saves the order and redirects the buyer to the provider. The provider sends the buyer back and the shop asks it for the result.
    participant B as Browser
    participant S as Shop
    participant P as Provider
    B->>S: POST order and key
    S->>S: check quote, save
    S->>P: create session
    S-->>B: 303 to provider
    B->>P: card, bank check
    P-->>B: back to shop
    B->>S: GET return page
    S->>P: what happened?
    S-->>B: receipt or retry
```

_Figure: The card number only ever travels between the browser and the
provider._

- **Good at:** little to build and defend. Without your script it is fast, with
  native controls. The frame's script criterion skips redirects[^faq].
- **Costs:** the buyer leaves your site, and you cannot vouch for that page's
  accessibility. Test it with a keyboard and a screen reader.
- **Breaks when:** a reload loses typed text, or the hosted session expires, as
  Stripe's does after 24 hours by default[^checkout].

### Solution 2 — Steps on the server, card fields in a frame

Split the checkout into **four pages**: contact and address, delivery, payment,
review. Each page saves to a **draft**, a record on the server holding
everything entered so far. A random draft ID in a cookie finds it again, so a
guest needs no account. Give the cookie a seven-day lifetime, mark it `Secure`
and `HttpOnly`, so scripts cannot read it, and set `SameSite=Lax`. A `Lax`
cookie comes back on a top-level `GET` from another site but not on a cross-site
`POST`, so check how your provider returns the buyer. Guard the posts against
[cross-site request forgery](../../system-design/security/cross-origin-requests.md#cross-site-request-forgery).
Show a "forget my details" button, because the next person at a shared computer
gets the same cookie. The browser needs this API:

| Request                                       | Answers                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /checkout`                               | Saved fields, quote, attempt key, and payment state: none, at the bank (with its address), confirming or paid            |
| `POST /checkout/{step}`                       | `303` to the next page, or this page with errors. With script, JSON with status `422`                                    |
| `POST /checkout/order` with `Idempotency-Key` | `201` placed, `202` with a bank address, `402` declined, `422` quote changed, with the new quote, `409` still processing |

Each step is a normal page with a title, a heading and "Step 2 of 4". The
browser handles back, forward and focus, and the draft fills the fields again.

The payment page embeds the provider's frame. When the buyer continues, the
frame sends the card to the provider and hands your script a token. The server
keeps the token in the draft, and the review page shows the card type and last
four digits. The card fields themselves need script, so say so on the page if
script has not loaded.

**Placing the order** is the one request that script handles with care. It can
end in more ways than "worked" and "failed", and a
[type that lists each](../frontend-in-practice/types-at-the-edges.md#making-wrong-states-hard-to-write)
stops the interface from forgetting one.

```ts
type Outcome =
  | { name: "paid"; orderId: string }
  | { name: "bank"; url: string } // leave the page for the bank's check
  | { name: "declined" } // a definite no: reload to get the new key
  | { name: "changed" } // the total moved: show it and ask again
  | { name: "unknown" }; // no answer: the order may exist

async function placeOrder(key: string, version: number): Promise<Outcome> {
  try {
    const response = await fetch("/checkout/order", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ version }),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 201)
      return { name: "paid", ...(await response.json()) };
    if (response.status === 202)
      return { name: "bank", ...(await response.json()) };
    if (response.status === 402) return { name: "declined" };
    if (response.status === 422) return { name: "changed" };
  } catch {
    // offline, timed out or cut off
  }
  return { name: "unknown" };
}
```

While it runs, the button reads "Placing your order" and ignores more presses.
It stays enabled and keeps focus. A
[status message](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
tells a screen reader user[^wcag].

`unknown` is never shown as "failed". The page says "Checking your order", then
calls `GET /checkout`. If the order is at the bank, confirming or paid, it shows
that. Otherwise it sends the same request again with the same key. If only the
answer was lost in Lena's tunnel, the first call already finds the paid order.
If her request never arrived, it finds none, and the repeat places the order.
After a few tries with growing pauses, the page says not to pay again. A
confirmation email will follow if the order went through.

**The bank's extra check.** A card payment may need the buyer to prove who they
are to their bank, called **3-D Secure**. Stripe, for example, can show it over
your page, in a frame of yours, or by redirecting the whole browser and bringing
it back[^3ds]. This design plans for the redirect, which asks the most of your
page.

The trip destroys your page, but the draft and pending order are on the server.
The return address runs on the server, asks the provider, and redirects to the
receipt or back to payment with a message. It names the order with a long random
value. A bank's app may return the buyer in another browser, without the cookie,
which then sees only whether the payment worked. Back on the bank's page leads
to "Finish the check at your bank", with a link and a way to cancel. If you use
a frame instead, Stripe warns against adding the `sandbox` attribute, because
some banks' pages then fail[^3ds].

**Back after paying.** Browsers may keep a whole page in memory and show it
again on Back, with its scripts' values and frames as they were. This is the
**back/forward cache**, and no new request is made[^bfcache]. So a "Pay" page
can reappear after the order exists. The `pageshow` event says when that
happened:

```ts
addEventListener("pageshow", event => {
  if (event.persisted) location.reload(); // the server picks the right page
});
```

The server then redirects a paid or confirming draft to the matching page. Send
`Cache-Control: no-store` with these pages too. A back button may otherwise show
an old stored copy without asking the server[^httpcache], and the pages hold
personal data. The header does not replace the script, because Chrome restores
some of those pages from memory anyway[^nostore].

```mermaid
sequenceDiagram
    accTitle: Placing an order with a bank check
    accDescr: The order request returns a bank address. The buyer passes the check, returns to the shop, and the shop confirms the result with the provider.
    participant B as Browser
    participant S as Shop
    participant P as Provider and bank
    B->>S: place order, key
    S->>P: charge token
    S-->>B: 202, bank address
    B->>P: prove identity
    P-->>B: return to shop
    B->>S: GET return address
    S->>P: what happened?
    S-->>B: redirect to receipt
```

_Figure: Nothing that matters lives in the page, so leaving it costs nothing._

At `prove identity`, no page of the shop is open. If the buyer passes the check
and the browser closes at once, the last four arrows never happen. The order is
still settled, because the provider also notifies the shop's server.

- **Good at:** reload, back, bank detours and returning tomorrow, because the
  server holds the truth. Each page is small and loads on its own, and the
  provider's script is needed only on the payment step.
- **Costs:** a draft store with a deletion rule, a page load between steps, and
  the script protection that an embedded frame requires. You cannot fix the
  accessibility of the frame or the bank's page, so test both with a keyboard
  and a screen reader.
- **Breaks when:** each page load feels like a wait on a very slow link. A
  reload also loses a step that was typed and not yet submitted.

### Solution 3 — One view with wallets and optimistic steps

One page stays loaded and script swaps the sections. **Wallet buttons** sit at
the top. A step is **optimistic** when the page moves to the next one before the
server has confirmed the save.

1. The server renders the first view with the quote.
2. Script asks the provider's library which wallets this browser can use, and
   shows buttons only for those. Stripe documents that a button needs a
   supported browser, and some also need a wallet that the buyer has set
   up[^wallets]. Reserve the space, or the form
   [jumps as buttons arrive](../web-performance/core-web-vitals.md#staying-still).
3. A wallet buyer approves in a **sheet**, a panel drawn by the browser or
   wallet. The address they pick goes to your server, which returns delivery
   options and a new total for the sheet. One approval then places the order.
4. A typing buyer fills each section. "Continue" opens the next one at once and
   saves in the background.
5. Payment and the order request work as in Solution 2, after every save is
   confirmed. Nothing about money is optimistic, because
   [a charge cannot be quietly rolled back](../components-and-state/optimistic-updates.md#when-not-to-pretend).

The browser now owns state that the pages of Solution 2 had owned:

```ts
type View = {
  step: "address" | "delivery" | "payment" | "review"; // also in the URL
  draft: { email: string; address: Address; delivery: string };
  saves: Partial<Record<View["step"], "saving" | "saved" | Errors>>;
  quote: Quote; // replaced whole by each server answer, never computed here
  key: string; // from the server with the draft, never made here
  order: Outcome | { name: "editing" } | { name: "placing" };
};
```

There is a web standard for this, the Payment Request API. As of December 2026
it is in Chromium and Safari and not in Firefox[^paymentrequest]. Treat every
wallet as a shortcut beside the typed form, which must always work. Stripe's
wallet buttons also need your domain registered. In a frame, its origin must
match the top page's, except in Safari 17 or later with
`allow="payment"`[^wallets].

You must now rebuild what page loads gave for free. Push each step into the
[history stack](../components-and-state/client-side-routing.md#the-history-stack),
[move focus to the new heading](../accessibility-and-languages/keyboard-and-focus.md#when-the-page-changes),
and
[announce](../accessibility-and-languages/semantic-html-and-aria.md#changes-that-must-be-announced)
a new total without moving focus[^wcag]. When a background save fails, say so
where the buyer is now, with a link back to the field.

```mermaid
flowchart TD
    accTitle: One view with a wallet path and a typed path
    accDescr: Wallet buyers approve a sheet, typed buyers fill sections saved in the background, and both end at one order request.
    V[Loaded page] --> W{Wallet available?}
    W -->|yes| H[Wallet sheet]
    W -->|or type| F[Sections]
    H -->|address| Q[Server quote]
    F -->|save in background| Q
    Q --> O[Place order with key]
    H --> O
```

_Figure: The wallet skips the typing but not the server's quote or the key._

- **Good at:** speed for wallet buyers, who type almost nothing, and no waiting
  between steps for others.
- **Costs:** the most code, two payment paths to test, and more script before
  the form responds. Focus, history and error recovery are yours. It needs
  script, and a keyboard or screen reader user depends on you getting each of
  those right. Test the wallet sheet and provider frames on real devices,
  because you cannot change them.
- **Breaks when:** a slow connection lets the buyer run far ahead of failing
  saves, or third-party scripts make the single page heavy. In the first case, a
  buyer who is typing a card number learns only then that the address is wrong.

## Comparison

| Requirement                | 1. One page and hosted page    | 2. Server steps and frame       | 3. One view and wallets                |
| -------------------------- | ------------------------------ | ------------------------------- | -------------------------------------- |
| Card data away from shop   | Provider's page                | Provider's frame                | Provider's frame and wallets           |
| Work to guard the page     | Least                          | Script protection for the frame | The same, with more scripts            |
| Survives reload            | Only after submit              | Each submitted step             | Each confirmed save                    |
| Resume within 7 days       | Not before Pay                 | From the last submitted step    | From the last confirmed save           |
| Bank check                 | On the provider's page         | Redirect or frame               | Redirect or frame, or done by wallet   |
| First step on a slow phone | Fastest                        | Fast                            | Slowest of the three                   |
| Keyboard and screen reader | Native, except the hosted page | Native, except the frame        | Possible, with focus work you must own |

## Recommendation

**Pick Solution 2.** The deciding requirement is that a buyer who reloads, loses
signal or visits the bank finds their work and pays once. Server drafts give
that with the fewest moving parts in the browser.

**Choose differently when:**

- **The team is small or new to payments.** Pick Solution 1. It leaves the
  fewest ways to lose card data, but you give up resuming an unfinished
  checkout. You can move to steps later without changing how money is handled.
- **Most buyers are on phones and measurement shows that typing loses them.**
  Add wallet buttons to Solution 2's first page. Move to Solution 3 only if page
  loads between steps are also shown to lose buyers.

### Scripts on the payment page

Any script on your page, such as an analytics tag or a chat widget, can change
what the buyer sees. So load as few as possible, and keep a list with the reason
for each. A
[Content Security Policy](../../system-design/security/injection-attacks.md#a-second-line-of-defense)
limits where scripts and frames may come from.

### Drafts, and what never goes in one

Save email, names, addresses and the delivery choice. Never save card numbers,
security codes, passwords or one-time codes. Keep the payment token on the
server, and delete drafts after seven days, because they are
[personal data](../../system-design/security/personal-data.md#collect-less).

### Finding where people stop

Record when a step is shown, submitted or rejected, with a random checkout ID
and an error code such as `postcode-format`, never what was typed. The server
can count submitted steps. For the rest, call `navigator.sendBeacon` when the
page becomes hidden, on `visibilitychange`, because unload events are
unreliable[^beacon]. A hidden page may only be a buyer visiting their bank's
app, so count someone as lost only if nothing follows. See
[sending it home](../frontend-in-practice/monitoring-real-users.md#sending-it-home).
Tools that replay a visit must
[mask these pages](../frontend-in-practice/monitoring-real-users.md#privacy).

## Failure modes

- **The answer to "place order" is lost.** The page shows "Checking your order",
  reads the draft, and repeats with the same key. It never invites a fresh
  attempt while the old one may be charging.
- **The buyer never returns from the bank.** The order stays _confirming_. The
  server settles it from the provider's notification, and the confirmation email
  does not depend on the browser.
- **The same cart is open in two tabs.** The older tab gets the live order's
  state, whichever key it holds.
- **The draft store is down.** Say so, keep the typed values and start no
  payment.
- **The price or stock changed.** Show old and new totals in text, name the
  line, and move focus there. Charge only after the buyer confirms again. If you
  hold stock with a countdown, warn before it ends. WCAG asks in most cases that
  the buyer can turn off, adjust or extend a time limit[^wcag].
- **The provider's frame does not load.** Say that card payment is unavailable,
  keep the draft, and offer a retry. An empty box with a live "Pay" button is
  the obvious mistake.

## In an interview

**Open with** which payment methods matter, and whether buyers must stay on the
shop's pages.

**Say it in one breath:** "I'd render each step on the server and keep a draft
there. Card fields go in the provider's frame, and totals come from the server.
The order request carries an idempotency key, and a cart has one live order. So
neither a retry nor a second tab charges twice."

**Expect these follow-ups:**

- Why is disabling the button not enough? The first request may succeed and its
  answer get lost, so only the server can recognize the repeat.
- Can the frame make you exempt from PCI DSS? No. It narrows what you must
  prove, and an embedded frame brings a duty about scripts[^saqa].

## Self-check

<details>
<summary>The shop wants the card fields to look exactly like its own inputs, and proposes to build them in plain HTML. What changes?</summary>

Any script on the page can now read the card number. The shop no longer
outsources all card handling, so SAQ A does not fit. Style the provider's frame
instead.

</details>

<details>
<summary>A buyer's phone switches to the bank's app and the browser discards your tab. What does each solution lose?</summary>

Solution 1 loses nothing that matters, because the order was saved before the
redirect. Solution 2 is the same. Solution 3 would lose any section whose
background save had not finished. That is why it confirms every save before it
starts a payment.

</details>

<details>
<summary>Marketing adds a chat widget to every page, including payment. Why is that a problem, and what do you do?</summary>

The widget's script can change the payment page, for example by drawing fake
card fields over the frame. It joins the scripts you must authorize and watch.
Leave it off the payment step, or give a plain link to help there.

</details>

## Related

- [Forms](../components-and-state/forms.md#submitting-once) — validation,
  errors, drafts and double submission, which this design assumes.
- [API Design](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  — what the server must do with the key.
- [Design a Payment System](../../system-design/interview-problems/payment-system.md)
  — the servers behind the order request.

## Sources

[^saqa]:
    PCI Security Standards Council. "Important Updates Announced for Merchants
    Validating to Self-Assessment Questionnaire A." 2025.
    <https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a>

[^faq]:
    PCI Security Standards Council. "FAQ Clarifies New SAQ A Eligibility
    Criteria for E-Commerce Merchants." 2025.
    <https://blog.pcisecuritystandards.org/faq-clarifies-new-saq-a-eligibility-criteria-for-e-commerce-merchants>

[^pci-scripts]:
    PCI Security Standards Council. "New Information Supplement: Payment Page
    Security and Preventing E-Skimming." 2025.
    <https://blog.pcisecuritystandards.org/new-information-supplement-payment-page-security-and-preventing-e-skimming>

[^script]: Script, `scripts/experiments/checkout-form.ts`.

[^wcag]:
    W3C. "Web Content Accessibility Guidelines (WCAG) 2.2." Success criteria
    2.2.1, 3.3.1, 3.3.4, 3.3.7 and 4.1.3. Accessed December 2026.
    <https://www.w3.org/TR/WCAG22/>

[^autofill]:
    WHATWG. "HTML Standard: Autofill." Living Standard. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill-processing-model>

[^checkout]:
    Stripe. "How Checkout works." Accessed December 2026.
    <https://docs.stripe.com/payments/checkout/how-checkout-works>

[^3ds]:
    Stripe. "3D Secure authentication flow." Accessed December 2026.
    <https://docs.stripe.com/payments/3d-secure/authentication-flow>

[^bfcache]:
    Walton, Pollard. "Back/forward cache." web.dev. Accessed December 2026.
    <https://web.dev/articles/bfcache>

[^nostore]:
    Chrome for Developers. "Enabling bfcache for Cache-Control: no-store." 2024,
    updated 2025. <https://developer.chrome.com/docs/web-platform/bfcache-ccns>

[^wallets]:
    Stripe. "Express Checkout Element." Accessed December 2026.
    <https://docs.stripe.com/elements/express-checkout-element>

[^paymentrequest]:
    web-platform-dx. "Payment request." Web Platform Status. Accessed
    December 2026. <https://webstatus.dev/features/payment-request>

[^beacon]:
    MDN. "Navigator: sendBeacon() method." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon>

[^httpcache]:
    Fielding, R., Nottingham, M. and Reschke, J. "HTTP Caching." RFC 9111,
    section 6, 2022. <https://www.rfc-editor.org/rfc/rfc9111.html#section-6>
