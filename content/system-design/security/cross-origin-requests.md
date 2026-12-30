---
title: Cross-Origin Requests and CSRF
summary:
  A browser lets any page send requests to your site but hides most answers, so
  you must refuse forged writes yourself and share reads with care.
type: concept
status: reviewed
tags: [security, http, api]
last-verified: 2026-12-30
aliases: [same-origin policy, browser security model]
terms:
  Origin (web): "#the-same-origin-policy"
  Same-site: "#the-same-origin-policy"
  Cross-site request forgery: "#cross-site-request-forgery"
  CSRF: "#cross-site-request-forgery"
  SameSite cookie: "#cookies-that-stay-home"
  CSRF token: "#cookies-that-stay-home"
  CORS: "#cors"
  Preflight request: "#cors"
  Clickjacking: "#refusing-to-be-framed"
  Cross-origin isolation: "#cross-origin-isolation"
  COOP: "#cross-origin-isolation"
  COEP: "#cross-origin-isolation"
requires:
  - ./injection-attacks.md
---

# Cross-Origin Requests and CSRF

## TL;DR

- The **same-origin policy** mostly stops a page from _reading_ another origin's
  answers. It lets the page _send_ many requests there.
- **CSRF** abuses that gap. A hostile page sends a write, the browser adds your
  user's cookie, and your server obeys.
- Refuse forged writes on the server, with a CSRF token or a check of the
  `Sec-Fetch-Site` and `Origin` headers. Treat `SameSite` cookies as a second
  layer.
- **CORS** is a way to _relax_ the policy, so that chosen origins can read. It
  is not a firewall, and it does nothing against `curl`.
- Allow exact origins. Reflecting whatever origin asked, with credentials, hands
  your users' data to any website.

## Why it matters

Your user is logged in to your shop in one tab. In another tab they open a page
that somebody else controls. Both tabs run in the same browser, which holds the
shop's session cookie. A
[_cookie_](../../frontend-engineering/browser/browser-storage.md#cookies) is a
small value that a server stores in the browser, and the browser sends it back
with later requests. A _session cookie_ is the one that says who is logged in
(see
[sessions](../networking-and-security/authentication-and-authorization.md#sessions-and-self-contained-tokens)).

Two bad things could happen. The other page could read the user's orders, or it
could place an order in their name. The browser blocks most of the first by
default. It allows much of the second, because links and forms that point to
other websites are how the web has always worked[^rfc6454].

## How it works

### The same-origin policy

An _origin_ is the triple of scheme, host, and port of a URL. Two URLs have the
same origin only when all three match[^rfc6454]. A _site_ is a looser unit: the
scheme plus the _registrable domain_, which is the part that somebody can
register, such as `example.com`[^html]. Two origins are _same-site_ when their
sites match, and _cross-site_ when they do not.

| Compared with `https://app.example.com` | Same origin? | Same site? |
| --------------------------------------- | ------------ | ---------- |
| `https://app.example.com/settings`      | Yes          | Yes        |
| `https://api.example.com`               | No, host     | Yes        |
| `https://app.example.com:8443`          | No, port     | Yes        |
| `http://app.example.com`                | No, scheme   | No[^html]  |
| `https://app.example.net`               | No, host     | No         |

Browsers do not all agree on the fourth row for cookies, as
[the next sections](#cookies-that-stay-home) show.

The _same-origin policy_ is the browser's rule that content from one origin gets
limited access to content from another. It treats three kinds of access
differently[^rfc6454]:

- **Reading is mostly forbidden.** A script cannot look into another origin's
  page, or read the body of its answer.
- **Using is often allowed.** A page can show another origin's image, run its
  script, apply its style sheet, or display its page in a frame.
- **Sending is allowed within limits.** A page can follow a link or submit a
  form to any origin.

A script that you load from elsewhere runs with the full authority of _your_
page[^rfc6454], which is why
[cross-site scripting](./injection-attacks.md#cross-site-scripting) defeats
everything below.

### Cross-site request forgery

Lena is logged in to your shop, and she opens a page about cheap flights in
another tab. That page holds a hidden form that posts `email=eve@evil.example`
to your shop, and its script submits the form at once. Her browser adds the
session cookie, unless one of the cookie rules below holds it back. Your server
sees a valid session and changes Lena's address. The attacker never sees the
cookie or the answer, and does not need to, because the write already happened.

This is _cross-site request forgery_ (CSRF), an attack through the user's own
browser. A hostile page makes it send a request to a site where the user is
logged in. The browser adds the session cookie by itself, so an unprotected
server cannot tell this request from a real one[^owasp]. The attacker can do
whatever that user is allowed to do, such as change an email address or move
money[^owasp].

The attacker needs three things to line up:

1. The server identifies the user by something the browser attaches on its own.
2. The attacker can predict every part of the request.
3. The server changes state when the request arrives.

Each defense removes one of them. A secret token breaks the second, because the
flight page cannot put the right value into its form. `SameSite` cookies break
the first. Checking where the request came from stops the third. Never change
state on `GET`, because a plain link or image can send it[^owasp].

### Cookies that stay home

#### The SameSite attribute

A server can label a cookie with `SameSite`, which tells the browser when to
send it on cross-site requests[^bis]. A cookie that carries it is often called a
_SameSite cookie_.

| Value    | Sent on same-site requests | Sent on cross-site requests                                             |
| -------- | -------------------------- | ----------------------------------------------------------------------- |
| `Strict` | Yes                        | Never                                                                   |
| `Lax`    | Yes                        | Only on a top-level navigation with a safe method, such as a link click |
| `None`   | Yes                        | Yes, and the cookie must also be `Secure` (HTTPS only)                  |

A _top-level navigation_ changes the address bar. A _safe method_, such as
`GET`, is one that only asks to read.

`Strict` and `Lax` both keep the cookie off the flight page's form, which is a
cross-site `POST`. They differ when Lena clicks a link to her order in a webmail
page. With `Lax` she arrives logged in. With `Strict` the cookie stays behind,
so your shop shows her a login page although she has a session.

What happens when the server sets no value depends on the browser. The table
shows the compatibility data in December 2026[^bcd].

| Browser | No `SameSite` means `Lax`? | `http` and `https` are different sites? |
| ------- | -------------------------- | --------------------------------------- |
| Chrome  | Yes, since version 80      | Yes, since version 91                   |
| Edge    | Yes, since version 86      | Yes, as in Chrome                       |
| Firefox | Only behind a setting      | Only behind a setting                   |
| Safari  | No                         | No                                      |

On iOS, Chrome uses Safari's engine and follows Safari[^chrome]. Chrome's
default also has a gap. A cookie with no `SameSite` that is at most two minutes
old goes with a top-level cross-site `POST`. Chrome added this for _single
sign-on_, where one login serves several sites, and calls it temporary[^chrome].
The exception is still on in its source as of December 2026. So write the
attribute yourself, always.

Even an explicit `SameSite=Strict` cannot help against a _same-site_ attacker. A
forgotten or taken-over subdomain is same-site with your application, so the
browser sends the cookie for it[^bis]. A sibling subdomain can also _set_
cookies for the whole domain[^bis]. The name prefix `__Host-` prevents that for
one cookie: the browser accepts it only when it is `Secure`, has `Path=/`, and
belongs to exactly one host[^bis].

#### CSRF tokens

A _CSRF token_ is an unpredictable value that your own pages include in each
write, and that the server checks. The hostile page cannot read your pages, so
it cannot learn the value. There are two common designs[^owasp]:

- **Synchronizer token.** The server stores a token with the session, puts it
  into the page, and compares it on each write. It needs server state.
- **Signed double-submit.** The server sends the token in a cookie, and the page
  copies it into a header. The server verifies a signature that binds the token
  to this session, so it stores nothing. Without that binding, an attacker who
  can plant cookies can plant a matching pair.

A token costs work in every form and every write, and a forgotten one is a hole.
It also means nothing once a script of the attacker runs inside your page,
because that script can read it[^owasp].

#### Fetch Metadata and Origin

Modern browsers tell the server where a request came from. _Fetch Metadata_
headers are request headers that the browser fills in itself. The most useful
one is `Sec-Fetch-Site`, with the value `same-origin`, `same-site`,
`cross-site`, or `none`. `none` means the user started the request directly, for
example from a bookmark[^fm]. A script cannot set any header that starts with
`Sec-`, or the `Origin` header[^fetch].

The browser sends `Sec-Fetch-Site` only to HTTPS and `localhost` addresses[^fm].
OWASP reports support in all major browsers since March 2023[^owasp]. For older
ones you fall back to the `Origin` header, which names the origin that sent the
request. Browsers add it to CORS requests and to methods other than `GET` and
`HEAD`[^fetch].

This check follows the algorithm that Filippo Valsorda published for Go's
standard library[^valsorda]:

```ts
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function mayProceed(req: Request, trusted: Set<string>): boolean {
  if (SAFE.has(req.method)) return true;
  const origin = req.headers.get("origin");
  if (origin && trusted.has(origin)) return true;
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  if (!origin) return true; // not sent by a current browser
  return URL.parse(origin)?.host === req.headers.get("host");
}
```

Lena's browser labels the flight page's form `Sec-Fetch-Site: cross-site`. The
method is `POST` and the origin is not on the list, so the third test refuses
it. When she changes her address on your own page, the label is `same-origin`,
and the same test lets it pass. The check also rejects `same-site` unless the
origin is on your list, because a subdomain deserves no trust by default.

Run it before every handler, so that a new route is protected without anybody
remembering to. The `Origin` fallback compares hosts without the scheme, so an
old browser on a plain `http` page can pass. HTTP Strict Transport Security
(HSTS), which makes the browser use HTTPS only, limits that[^valsorda].

Letting a request with neither header through is a choice. A proxy that strips
both headers would turn the check off, so OWASP advises blocking such requests
on sensitive routes unless a token proves them[^owasp].

#### Third-party cookies today

A _third-party cookie_ is one that belongs to another site than the one in the
address bar. Embedded widgets and tracking depend on them. As of December 2026:

- **Chrome** keeps them. Google said in October 2025 that it keeps its existing
  user choice and is retiring most of its Privacy Sandbox replacement
  technologies[^psb]. Incognito mode blocks them[^mdn3p].
- **Safari** has blocked them by default since 2020. An embedded frame must ask
  for its ordinary cookies through the Storage Access API[^webkit].
- **Firefox** gives each top-level site its own separate cookie jar for
  them[^mdn3p].

So a design that needs an ordinary cookie inside a cross-site frame or `fetch`
breaks for part of your users. Chrome 114, Firefox 141, Safari 26.2, and later
versions accept a cookie marked `Partitioned` there[^bcd]. The browser keeps a
separate copy of it for each top-level site[^mdn3p]. These privacy rules can
change, so do not count them as your CSRF defense.

### CORS

_Cross-Origin Resource Sharing_ (CORS) is a set of HTTP headers with which a
server tells the browser that another origin may read an answer[^fetch], which
relaxes the same-origin policy.

The browser adds `Origin` to the request. The server answers with
`Access-Control-Allow-Origin`, naming that origin or `*` for any. If they do not
match, the script gets an error instead of the answer. The server may already
have done the work.

#### Which requests ask first

Some requests are sent directly, because a page could already send much the same
with a link or a form. The method is `GET`, `HEAD`, or `POST`, and the headers
stay within a short safe list. In particular, `Content-Type` is one of the two
form encodings or `text/plain`[^fetch].

Anything else, such as `DELETE`, an `Authorization` header, or
`Content-Type: application/json`, triggers a _preflight request_. This is an
`OPTIONS` request that asks for permission before the real one is sent. It
carries no cookies[^fetch].

```mermaid
sequenceDiagram
    accTitle: A preflight and the real request
    accDescr: The browser first asks with OPTIONS whether the origin, method, and header are allowed. Only after a successful answer does it send the real request with the cookie.
    participant A as Page on app
    participant B as Browser
    participant S as API server
    A->>B: fetch DELETE with credentials
    B->>S: OPTIONS, Origin, wanted method
    S-->>B: 204, allowed origin and method
    B->>S: DELETE, Origin, cookie
    S-->>B: 200, allowed origin
    B-->>A: the answer
```

_Figure: A failed preflight means the real request is never sent. The real
answer needs the CORS headers again, or the script cannot read it._

The cookie is on the fourth arrow and not on the second. In the preflight, the
server therefore judges only the origin, the method, and the headers. It does
not know yet which user is there.

The preflight answer must have a status from 200 to 299[^fetch]. So an
authentication layer that answers 401 to `OPTIONS` breaks every preflight, since
the preflight has no cookie. The browser may cache the permission for the time
in `Access-Control-Max-Age`, which defaults to five seconds[^fetch].

#### Credentials and wildcards

_Credentials_ are what the browser attaches to identify the user, such as
cookies. A form or a link sends them. `fetch` sends them only to its own origin,
unless the code says `credentials: "include"`[^fetch].

For a request with credentials, the server must send two headers. One is
`Access-Control-Allow-Credentials: true`. The other names the exact origin,
because `*` is refused. The `*` in the lists of allowed methods and headers also
stops working as a wildcard. `Authorization` must be listed by name even without
credentials[^fetch].

The rule is there so that "anyone may read" cannot include private data. A
common shortcut undoes it: copy the request's `Origin` into
`Access-Control-Allow-Origin` and allow credentials. Every website can now read
your users' data with their cookies. A 2018 study of the subdomains under the
Alexa top 50,000 sites found that 3.3% of those with CORS reflected the origin.
8 of 11 popular CORS libraries that it tested turned `*` with credentials into
reflection[^chen].

Rules that follow:

- Compare `Origin` against a list of exact strings. Suffix or substring tests
  match domains that an attacker can register[^chen].
- Never allow the origin `null`. A hostile page can produce it from a
  _sandboxed_ frame, one that runs with restrictions[^chen].
- When the allowed origin depends on the request, send `Vary: Origin` on every
  answer for that resource, even one without CORS headers. Otherwise a
  [cache](../networking-and-security/cdn.md#the-cache-key) can reuse one
  origin's answer for another[^fetch].

```figure
name: request-gate
alt:
  A simulator of one request to an API. You choose the page that sends it, the
  kind of request, the cookie's SameSite setting, the CORS answer, and a server
  write check. It shows whether the request is sent, whether the cookie goes
  with it, whether the server acts, and whether the page's script can read the
  answer.
guide:
  - "**The API** is at `https://api.shop.example` in every case. The user has
    logged in there, so the browser holds a `Secure` session cookie for it."
  - "**Request** says whether the browser sends it directly, asks first with a
    preflight, or never sends it. The preflight answer is assumed to list the
    method and headers whenever it allows the origin."
  - "**Cookie** says whether the session cookie goes with the request. An unset
    `SameSite` cookie is assumed to be older than two minutes. Safari blocks
    third-party cookies by default, so tick that box to see Safari."
  - "**Server** says what the API does. The write check trusts the API's own
    origin, and `www` only when the CORS list names it."
  - "**Script reads** says whether JavaScript on the sending page gets the
    answer. It is a simplified model of the rules above, not a browser."
  - "**Try this:** keep the hostile page and the form post, then switch the
    cookie between the two unset rows. Then choose `Lax` and switch the page to
    `www`: the forged write returns."
```

_Figure: CORS decides who reads. Whether a write happens depends on the cookie
rules and on your own check._

The figure opens on Lena's case: the hostile page posts a form, and the cookie
has no `SameSite` in Safari or Firefox. The last row says that the script reads
nothing, yet the server has already changed her data. Try all four CORS answers,
and no row changes. Then tick **server checks writes**, and the server rejects
the form although the cookie still arrives.

### What CORS does not do

- **It does not stop the request.** A form post or a simple `fetch` reaches your
  server and runs before the browser decides about reading[^fetch]. CORS is not
  a CSRF defense for those.
- **It does not stop other clients.** The browser is the one that enforces CORS.
  `curl`, a script on a server, or a mobile app sends whatever headers it likes,
  `Origin` included, and reads every answer. Only browser _scripts_ are barred
  from setting `Origin`[^fetch].
- **It does not guard WebSockets**, which are long-lived two-way connections.
  The browser sends `Origin` with the first request, but no CORS answer is
  checked[^fetch]. Your server must compare `Origin` itself.

### Isolation headers

#### Refusing to be framed

_Clickjacking_ is a trick with frames. A hostile page puts your page in a frame,
hides it under its own content, and gets the user to click your buttons. The
click lands on your real page, so its CSRF token is correct. `SameSite` keeps
the cookie out of a cross-site frame, but not out of a same-site one[^bis]. The
defense is to refuse framing with
`Content-Security-Policy: frame-ancestors 'none'`, or `'self'`, or a list of
origins[^csp]. It works only as a response header, `default-src` does not cover
it, and it overrides the older `X-Frame-Options` header[^csp]. The rest of the
[Content Security Policy](./injection-attacks.md#a-second-line-of-defense)
belongs to the injection entry.

#### Cross-origin isolation

A page may show another site's image without being able to read it. The image
can still sit in the memory of the page's process. A _side-channel attack_ works
out such memory indirectly, for example from precise timing[^iso]. Two response
headers let a page refuse that company:

- **`Cross-Origin-Opener-Policy: same-origin`** (COOP) cuts the link between
  your page and a window that opened it, or that it opened. The link survives
  only if the other window has the same origin and sends the same value.
  Otherwise neither can send the other a `postMessage` through it[^html][^iso].
- **`Cross-Origin-Embedder-Policy: require-corp`** (COEP) blocks cross-origin
  images, scripts, and frames whose server has not agreed. A server can agree
  with a `Cross-Origin-Resource-Policy` header (CORP) that covers your origin.
  For images and scripts it can also agree through CORS, if the element asks
  with the `crossorigin` attribute[^iso]. Every framed page must send a COEP
  header of its own[^html], and a cross-origin one needs CORP too[^fetch].

A page served over HTTPS with both headers is _cross-origin isolated_, which a
script can check in `crossOriginIsolated`[^html]. In return the browser gives it
a more precise clock and
[shared memory between threads](../../frontend-engineering/browser/web-workers.md#shared-memory)[^iso].

Isolation breaks things that worked before. A login or payment popup on another
origin can no longer report back through that link. The COOP value
`same-origin-allow-popups` keeps the link to a popup you open, if the popup
sends no COOP of its own. The page is then not isolated. Third-party images and
widgets stop loading until their servers agree. The COEP value `credentialless`
also isolates the page, and loads images and scripts without cookies instead of
blocking them. As of December 2026, Safari and Firefox for Android do not
support it[^iso].

So use COEP only when you need what isolation unlocks. The other two headers
also work alone. COOP keeps a hostile page that opened yours from holding on to
your window. `Cross-Origin-Resource-Policy: same-origin` on a private image
stops other origins from embedding it[^iso].

## Trade-offs

| Defense                       | Good at                                        | Costs                                      | Weak against                                                   |
| ----------------------------- | ---------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- |
| `SameSite=Lax` or `Strict`    | No code in handlers                            | `Strict` drops the cookie on inbound links | Same-site attackers, and `GET` handlers that write under `Lax` |
| CSRF token                    | Works in any browser                           | Code in every write, sometimes state       | Script injected into your page                                 |
| `Sec-Fetch-Site` and `Origin` | One check for all routes, no state             | An allow-list for real cross-origin use    | Old browsers, and script injected into your page               |
| Require a custom header       | Forces a preflight that you can refuse[^owasp] | Does not fit plain HTML forms              | A CORS setup that allows the hostile origin                    |

For a new application, a sensible base is the header check plus an explicit
`SameSite` cookie. Add tokens when you must support browsers that send neither
header, or when a same-origin page hosts content you do not fully trust. OWASP
still lists tokens first for stateful applications, and accepts the header check
with fallbacks for modern browsers[^owasp]. Two layers cost little, and they
fail for different reasons
([defense in depth](./threat-modeling.md#deciding-what-to-do)).

You can also remove the first condition of the attack. A token that your code
puts into the `Authorization` header is not attached by the browser on its own,
so a foreign page cannot forge it. The price is that your JavaScript must hold
the token, where injected script can reach it. A
[backend for frontend](./oauth-and-openid-connect.md#where-a-browser-app-keeps-its-tokens)
keeps tokens on the server and uses a cookie, which brings CSRF defense back.

## Worked example

**The situation.** A shop serves its application from `https://app.shop.example`
and its API from `https://api.shop.example`. Login is a session cookie. A third
party runs `https://blog.shop.example`, and you do not trust its code. These are
givens of the exercise. Your job is to let the application work, and to keep the
blog and the rest of the web from writing or reading.

**Step 1 — Name the relations.** The application and the API are cross-origin
and same-site. The blog is also same-site with the API. So `SameSite` can never
separate the blog from the application.

**Step 2 — Set the cookie.**

```http
Set-Cookie: __Host-session=…; Secure; HttpOnly; Path=/; SameSite=Lax
```

`__Host-` keeps the blog from planting a session cookie for the API. `HttpOnly`
keeps scripts from reading it. `Lax` stops cross-site forms and fetches, and
still sends the cookie from the application, which is same-site. The application
calls `fetch` with `credentials: "include"`.

**Step 3 — Share reads with one origin.** The API sends the first two headers
only to requests from the application, on preflights too. It sends
`Vary: Origin` on every answer:

```http
Access-Control-Allow-Origin: https://app.shop.example
Access-Control-Allow-Credentials: true
Vary: Origin
```

A preflight answer also lists what is allowed, here
`Access-Control-Allow-Headers: Content-Type` for JSON. A `PUT` or `DELETE` needs
`Access-Control-Allow-Methods` too[^fetch].

**Step 4 — Guard writes.** Run the check from
[above](#fetch-metadata-and-origin) with `trusted` holding only the
application's origin. The order of its tests matters here, because the
application's own requests arrive as `same-site`. The list is tested first, so
the one real caller passes while its same-site neighbors do not.

**Step 5 — Walk the cases.**

| Request                              | Cookie sent | Outcome                                       |
| ------------------------------------ | ----------- | --------------------------------------------- |
| Application, JSON `POST`             | Yes         | Preflight passes, write accepted, answer read |
| Blog, form `POST`                    | Yes         | Rejected by the write check                   |
| Blog, JSON `POST` with credentials   | Not sent    | Preflight fails, the `POST` never leaves      |
| Hostile site, form `POST`            | No (`Lax`)  | Rejected by the write check                   |
| Blog, `fetch` `GET` with credentials | Yes         | Server answers, the script cannot read it     |

The second row is the one that `SameSite` and CORS both miss, and the check
catches it.

**Step 6 — Refuse frames.** Add `frame-ancestors 'none'` to the application and
the API, since nothing needs to embed them.

**What this did not solve.** A script injected into the application sends
requests that pass every test. A stolen cookie used from `curl` passes too,
because no browser is involved. A handler that changes data on `GET` stays open,
since the check lets `GET` through and a clicked link would carry the cookie.

**The result.** The application works, and pages on the blog or on foreign sites
can neither write through your handlers nor read the answers.

## In an interview

**Bring it up when** a browser talks to your API, above all with cookie login.

**Say it in one breath:** "The browser lets other origins send but not read. So
I check `Sec-Fetch-Site` and `Origin` on every write, set the session cookie to
`SameSite=Lax`, and use CORS only to let exact origins read. `SameSite` does not
stop a sibling subdomain, and injected script defeats all of this."

**Expect these follow-ups:**

- We return `Access-Control-Allow-Origin: *`. Is that a problem? (It is fine for
  public data. It is not fine for a service that trusts its network position,
  because a page in an office browser may read it. Chrome 142 and later ask the
  user before a public page reaches a local address[^lna], but do not rely on
  one browser.)
- We send a token in the `Authorization` header. Do we still need CSRF defense?
- How is the login form protected? (The same write check, since it does not
  depend on a session.)

## Self-check

<details>
<summary>Are <code>https://a.example.com</code> and <code>https://b.example.com</code> the same origin, the same site, or neither?</summary>

Same site, different origin. The hosts differ, so the origins differ. The scheme
and the registrable domain `example.com` match, so the sites match. A `Strict`
cookie therefore goes along, and a script still needs CORS to read the answer.

</details>

<details>
<summary>A CORS error appears in the console. Did the server run the request?</summary>

It depends on the request. A simple request was sent and handled, and only the
reading was blocked. A request that needed a preflight was never sent if the
preflight failed.

</details>

<details>
<summary>Why is reflecting the <code>Origin</code> header with credentials worse than <code>*</code>?</summary>

The browser refuses `*` for requests with credentials, so `*` exposes only what
is public to an anonymous caller from that network. Reflection passes the check
for every website, with the user's cookie attached.

</details>

## Related

- [Injection and Cross-Site Scripting](./injection-attacks.md) — the attack that
  runs inside your origin and passes every check here.
- [Authentication and Authorization](../networking-and-security/authentication-and-authorization.md)
  — sessions, tokens, and the permission check CORS never does.
- [OAuth and OpenID Connect](./oauth-and-openid-connect.md) — redirects between
  sites, where the `state` value plays the role of a CSRF token.
- [Web Workers](../../frontend-engineering/browser/web-workers.md#shared-memory)
  — shared memory, the main reason to isolate a page.

## Sources

[^rfc6454]:
    Barth. "The Web Origin Concept." RFC 6454, IETF, 2011.
    <https://www.rfc-editor.org/rfc/rfc6454.html>

[^html]:
    WHATWG. "HTML Living Standard," sites, opener policies, and embedder
    policies. Accessed December 2026.
    <https://html.spec.whatwg.org/multipage/browsers.html>

[^fetch]:
    WHATWG. "Fetch Living Standard." Accessed December 2026.
    <https://fetch.spec.whatwg.org/>

[^bis]:
    Bingler, West, Wilander (editors). "Cookies: HTTP State Management
    Mechanism." IETF Internet-Draft draft-ietf-httpbis-rfc6265bis-22, 2025, in
    the RFC Editor queue in December 2026.
    <https://datatracker.ietf.org/doc/html/draft-ietf-httpbis-rfc6265bis>

[^owasp]:
    OWASP. "Cross-Site Request Forgery Prevention Cheat Sheet." Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html>

[^fm]:
    W3C. "Fetch Metadata Request Headers." Working Draft, 21 September 2026.
    <https://www.w3.org/TR/fetch-metadata/>

[^valsorda]:
    Valsorda. "Cross-Site Request Forgery." 2025.
    <https://words.filippo.io/csrf/>

[^bcd]:
    MDN. "browser-compat-data," `Set-Cookie` header. Accessed December 2026.
    <https://github.com/mdn/browser-compat-data/blob/main/http/headers/Set-Cookie.json>

[^chrome]:
    The Chromium Projects. "SameSite Frequently Asked Questions (FAQ)." Accessed
    December 2026. <https://www.chromium.org/updates/same-site/faq/> The limit
    is `kLaxAllowUnsafeMaxAge` in
    <https://github.com/chromium/chromium/blob/main/net/cookies/cookie_constants.cc>.
    The switch that ends the exception,
    `kSameSiteDefaultChecksMethodRigorously`, is off by default in
    <https://github.com/chromium/chromium/blob/main/net/base/features.cc>

[^lna]:
    Google. "New permission prompt for Local Network Access." Chrome for
    Developers blog, 2025.
    <https://developer.chrome.com/blog/local-network-access>

[^webkit]:
    Wilander. "Full Third-Party Cookie Blocking and More." WebKit blog, 2020.
    <https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/>

[^mdn3p]:
    MDN. "Third-party cookies." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/Third-party_cookies>

[^psb]:
    Google. "Update on Plans for Privacy Sandbox Technologies." Privacy Sandbox
    blog, 2025.
    <https://privacysandbox.google.com/blog/update-on-plans-for-privacy-sandbox-technologies>

[^chen]:
    Chen, Jiang, Duan, Wan, Chen, Paxson, Yang. "We Still Don't Have Secure
    Cross-Domain Requests: an Empirical Study of CORS." USENIX Security 2018.
    <https://www.usenix.org/conference/usenixsecurity18/presentation/chen-jianjun>

[^iso]:
    MDN. "Cross-Origin-Opener-Policy," "Cross-Origin-Embedder-Policy,"
    "Cross-Origin-Resource-Policy," and "Window: crossOriginIsolated," with
    browser-compat-data. Kitamura, E. and Denicola, D. "Why you need
    'cross-origin isolated' for powerful features," web.dev, 2020. Accessed
    December 2026. <https://web.dev/articles/why-coop-coep>,
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy>,
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy>,
    <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Resource-Policy>,
    <https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated>,
    <https://github.com/mdn/browser-compat-data/blob/main/http/headers/Cross-Origin-Embedder-Policy.json>

[^csp]:
    W3C. "Content Security Policy Level 3," `frame-ancestors`. Accessed
    December 2026. <https://www.w3.org/TR/CSP3/>
