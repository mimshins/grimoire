---
title: OAuth and OpenID Connect
summary:
  OAuth lets an app act for a user without the password, and OpenID Connect adds
  sign-in. Their parameters each close a specific attack.
type: concept
status: reviewed
tags: [security, api, http]
last-verified: 2026-12-30
aliases: [OAuth 2.0, OAuth, OpenID Connect, OIDC]
terms:
  Resource owner: "#lending-access-without-a-password"
  Authorization server: "#lending-access-without-a-password"
  Public client: "#lending-access-without-a-password"
  Confidential client: "#lending-access-without-a-password"
  Authorization code: "#the-authorization-code-flow"
  PKCE: "#the-authorization-code-flow"
  OAuth scope: "#tokens-and-scopes"
  ID token: "#logging-in-with-openid-connect"
  JSON Web Key Set: "#finding-and-rotating-the-keys"
  Client credentials grant: "#flows-for-other-clients"
  Device authorization grant: "#flows-for-other-clients"
  Redirect URI validation: "#mistakes-attackers-use"
  State parameter: "#mistakes-attackers-use"
  Authorization code injection: "#mistakes-attackers-use"
  Mix-up attack: "#mistakes-attackers-use"
  Sender-constrained token: "#bearer-or-sender-constrained"
  DPoP: "#bearer-or-sender-constrained"
  OAuth 2.1: "#where-the-standard-stands"
requires:
  - ../networking-and-security/authentication-and-authorization.md
---

# OAuth and OpenID Connect

## TL;DR

- **OAuth** is delegation. A user lets an app do specific things at an API, and
  the app never sees the password. **OpenID Connect** (OIDC) adds sign-in, with
  an **ID token** that tells the app who the user is.
- An **access token** is permission to call an API. It is not proof of who is
  holding it, so never treat "I have a token" as a login.
- Use the **authorization code flow with PKCE** for every app that can open a
  browser for its user. The server must compare redirect addresses exactly.
  These two rules stop different attacks, and you need both.
- In a browser app with data that matters, keep tokens on your own server (a
  _backend for frontend_). Injected script can take any token the page can
  reach.
- **OAuth 2.1** collects these rules into one document. As of December 2026 it
  is still a draft.

## Why it matters

A print shop wants to fetch a customer's photos from a photo service. The crude
way is to ask for the customer's password. The shop then holds a key to
everything in the account, for as long as the password stays the same. The
customer cannot limit it to reading photos, and can only take it back by
changing the password[^rfc6749]. The photo service also cannot tell the shop
from the customer. OAuth gives the shop a token of its own instead, which can be
limited and revoked[^rfc6749].

The price is a protocol in which the user's browser carries messages between two
parties. An attacker can try to redirect, steal, or swap those messages, and
most of the flow's parameters exist to stop one of those moves. The security
rules were collected in **RFC 9700**, a _best current practice_ published in
January 2025[^bcp]. If you know what each rule prevents, you can read a sign-in
integration and see what is missing.

## How it works

### Lending access without a password

There are four roles[^rfc6749]:

- The **resource owner** is whoever can grant access, usually the user.
- The **client** is the application that wants access, such as the print shop.
- The **authorization server** signs the user in, asks for consent, and issues
  tokens.
- The **resource server** is the API that holds the data and accepts the tokens.

The client gets an identifier, the `client_id`, when you register it at the
authorization server. Clients then split by one question, which is whether they
can hold a credential. A **confidential client** has one, such as a web server
with a private key. A **public client** has none[^v21], because anyone can
unpack a mobile app or read a browser app's code. A secret shipped to every user
is no secret[^browser].

### The authorization code flow

The client does not receive tokens through the browser. It receives an
**authorization code**, a short-lived value that it trades for tokens in a
direct request to the server[^rfc6749]. The code must be single use, and the
2012 specification recommends a lifetime of at most ten minutes[^rfc6749].

**PKCE** (Proof Key for Code Exchange, said "pixy") ties that code to the client
that asked for it. Before each sign-in, the client makes a random string, the
_code verifier_. It sends only the SHA-256 hash of it, the _code challenge_.
When it redeems the code, it sends the verifier, and the server checks that the
hash of the verifier equals the challenge[^pkce]. PKCE was designed for mobile
apps, where another app on the phone could register for the same address and
receive the code[^pkce]. RFC 9700 requires it for public clients and recommends
it for confidential ones[^bcp].

```mermaid
sequenceDiagram
    accTitle: Authorization code flow with PKCE and OpenID Connect
    accDescr: The app redirects the browser to the authorization server with a challenge. The user signs in, a code returns through the browser, and the app trades the code and verifier for tokens.
    participant B as Browser
    participant A as App
    participant S as Auth server
    A->>B: redirect with challenge
    B->>S: request a code
    S->>B: sign-in page
    B->>S: approve
    S->>B: redirect with code
    B->>A: code
    A->>S: code and verifier
    S->>A: tokens
    A->>S: refresh, later
```

_Figure: The code crosses the browser, but the verifier and the tokens do not.
They travel on the app's direct connection to the server._

Ben orders prints, and the app in the figure is the print shop. When he
approves, the code comes back through his browser, where a log or the history
may record it. Somebody who copies the code there cannot redeem it. The server
also asks for the verifier, which never passed through the browser.

The app saves the verifier, `state`, and `nonce` with the user's browser session
before it redirects, because it needs all three on the way back. In production,
use a maintained client library. Each parameter has one job:

| Parameter        | What it is                               | What goes wrong without it                                   |
| ---------------- | ---------------------------------------- | ------------------------------------------------------------ |
| `redirect_uri`   | Where the server sends the code          | A loose match delivers the code to an attacker[^bcp]         |
| `code_challenge` | Hash of a secret made for this sign-in   | A stolen or swapped code can be redeemed[^bcp]               |
| `state`          | Random value tied to this browser        | A forged response signs the victim into something[^bcp]      |
| `nonce`          | Random value that returns in an ID token | An ID token or code from another sign-in passes[^oidc][^bcp] |
| `scope`          | What the client asks to do               | The server picks a default or refuses[^rfc6749]              |
| `iss` (response) | Which server answered                    | A hostile server can obtain another server's code[^iss]      |

### Tokens and scopes

The flow can return three tokens. The
[access token](../networking-and-security/authentication-and-authorization.md#access-and-refresh-tokens)
goes to the API. The refresh token goes back to the authorization server for new
access tokens. The ID token stays in the client.

A **scope** is a named permission that the client asks for, such as
`photos.read`. A request lists scopes separated by spaces, and the authorization
server defines what each string means[^rfc6749]. A scope limits what the _app_
may do. It does not say which photos belong to this user, so the API still has
to check
[ownership of each object](../networking-and-security/authentication-and-authorization.md#where-to-enforce).

An access token is usually opaque to the client[^rfc6749], which means the
client passes it on without reading it. It may be a random ID that the API looks
up, or a signed
[JWT](../networking-and-security/authentication-and-authorization.md#sessions-and-self-contained-tokens).
For the JWT form, RFC 9068 tells the API to check the following[^at-jwt]:

- The header `typ` is `at+jwt` or `application/at+jwt`, so an ID token cannot
  pass as an access token.
- `iss` is exactly the expected server, and `aud` (the _audience_) names this
  API.
- The signature verifies with that server's key, `alg` is not `none`, and the
  token has not expired.

The audience matters because a token for the photo service should be useless at
the billing service. RFC 9700 asks for both limits, one audience and the fewest
permissions[^bcp].

### Logging in with OpenID Connect

OAuth alone does not say who the user is. It defines how to get and use access
tokens, and no standard way to learn about the user's sign-in[^oidc].

The tempting shortcut is to call an API with the access token, read the profile,
and log that person in. It can pass your own tests, because there the token
always comes from the right user. But Ben also uses a quiz app, and he let it
read his profile at the photo service. The owner of the quiz app sends Ben's
token to your print shop. Your shop reads the profile, sees Ben, and logs the
quiz owner into Ben's account. A plain bearer token carries nothing that shows
your app it was issued to someone else. The 2012 specification warns of this
impersonation for apps that accept a token handed over by a browser or a phone
app[^rfc6749].

OpenID Connect closes the gap. The client adds the scope `openid` and receives
an **ID token**, a signed JWT written _for the client_[^oidc]. Before trusting
it, the client checks[^oidc]:

- `iss` exactly matches the server it used.
- `aud` contains its own `client_id`, and no other audience that the client does
  not trust.
- The token has not expired.
- `nonce` equals the value it sent, so the token belongs to this sign-in.
- The signature. In the code flow, where the token arrives directly from the
  server, the standard lets TLS stand in for this check[^oidc].

The second check stops the quiz app. An ID token that it received for Ben names
the quiz app's `client_id` in `aud`, so your shop refuses it.

Then identify the user by the pair `iss` and `sub` (the subject). The standard
says only that pair is a stable identifier[^oidc]. An email address can change
or move to another person, so do not use it as the account key.

After this, your app usually starts
[its own session](../networking-and-security/authentication-and-authorization.md#sessions-and-self-contained-tokens).
The ID token reports a sign-in that happened. It is not a ticket for your API.

### Finding and rotating the keys

A client or API needs the server's public key to check a signature. It does not
copy the key into its configuration, because the server changes keys. Instead it
reads them from the server:

1. It knows only the _issuer_, a URL such as `https://auth.example`.
2. It fetches `<issuer>/.well-known/openid-configuration`, a JSON document. The
   `issuer` inside must be identical to the URL it started from[^discovery].
3. That document gives `jwks_uri`, the address of the **JSON Web Key Set**
   (JWKS), which lists the public keys[^discovery].
4. Each signed token names its key in the `kid` (key ID) header, which is
   required when the set lists more than one key[^oidc].

To rotate, the server publishes a new key in the set and then signs with it. A
verifier that sees an unknown `kid` fetches the set again. The server should
keep the old key listed for a while, so that tokens already signed still
verify[^oidc].

Two further rules are reasoning from this design, not text from the standard.
Cache the key set, so that one sign-in does not cost a fetch. Limit how often an
unknown `kid` triggers a fetch, because anyone can send you a token with a
random one. The standard does require the keys of the issuer[^oidc], so never
fetch them from a URL that the token itself supplies.

### Flows for other clients

A _grant_ is a way of getting a token. The code flow needs a user and a browser,
so two other grants cover the cases without them.

In the **client credentials grant**, a service asks for a token in its own name,
with its own credential[^rfc6749]. No user is involved, and only a confidential
client may use it[^v21]. It suits a nightly job. Prefer a key pair or a
certificate over a shared secret, so that the server stores nothing that lets
another party impersonate the job[^bcp].

The **device authorization grant** is for a device that cannot show a sign-in
page or is awkward to type on, such as a TV[^device]. The device shows a short
code and a web address. You open the address on your phone, sign in, and type
the code. The device polls the server until you finish[^device]. The risk is
_remote phishing_, where an attacker starts the flow on their own device and
persuades you to type their code. So the specification recommends that the
server say you are authorizing a device. It also recommends that you confirm
that you hold it[^device]. RFC 10027, published in August 2026, recommends this
grant only with extra protection against such attacks. One example is a check
that the two devices are near each other[^crossdev].

Two older grants are gone from current practice:

- The **implicit grant** returned the access token in the redirect address,
  where it can leak or be swapped. RFC 9700 says clients should not use
  it[^bcp].
- The **password grant** had the app collect the password. RFC 9700 says it must
  not be used[^bcp].

### Mistakes attackers use

**Loose redirect matching.** **Redirect URI validation** means comparing the
`redirect_uri` in a request with the registered one. A server may accept
patterns such as `https://*.example/*`. Then a mistake in the pattern, or a
forgotten subdomain that someone else can claim, sends the code to the attacker.
RFC 9700 requires exact string comparison, with one exception for the port
number in a native app's `localhost` address[^bcp]. An _open redirector_ is a
page that forwards to any address given in its URL. An attacker can use one to
get past even a narrow pattern, so do not have one[^bcp]. Exact matching does
nothing for a code that leaks by another route, such as a log or the browser
history[^bcp].

**A forged response.** In _cross-site request forgery_
([CSRF](./cross-origin-requests.md#cross-site-request-forgery)), the attacker
makes the victim's browser deliver a response from the attacker's own sign-in.
The victim then works inside the attacker's account. In the print shop, Ben
would type his home address into an account that the attacker can open. To stop
this, the client ties a one-time random **state parameter** to the browser. It
rejects a response that does not carry that value. PKCE or the OIDC `nonce` can
give the same protection. RFC 9700 lets a client rely on PKCE after it confirms
that the server supports it[^bcp].

**A swapped code.** In **authorization code injection**, the attacker steals a
victim's code and feeds it into the attacker's own session with the app. It is
easy to confuse with the forged response, so ask whose code ends up in whose
session. A forged response puts the attacker's code in Ben's session. Injection
puts Ben's code in the attacker's session, and the attacker sees Ben's orders. A
client secret does not help, because the honest app is the one that redeems the
code. Neither does `state`, which matches inside the attacker's own session.
PKCE does, because the app sends the verifier of the attacker's session, which
does not fit[^bcp]. A checked `nonce` also catches the swap, but only after
tokens arrive. It cannot protect a public client's stolen code, because the
attacker can redeem that code without using your app[^bcp].

**Removing PKCE.** A server that enforces PKCE only when a challenge is present
can be _downgraded_. The attacker strips the challenge from their own request,
gets a code tied to no challenge, and plants it in the victim's session. It
works when the app relies on PKCE alone and does not check `state`. So the
server must reject a verifier for a code that was issued without a
challenge[^bcp].

**The wrong server.** A **mix-up attack** hits a client that uses several
authorization servers when one of them is hostile. The hostile one tricks the
client into sending it an honest server's code. So the client records which
server it asked, and compares that with the `iss` value in the response[^bcp]
[^iss]. If a server sends no `iss`, a separate redirect URI for each server is a
weaker fallback[^bcp].

Try the four basic attacks. The figure assumes a public client.

```figure
name: oauth-attack
alt:
  The authorization code flow as five steps, with an attacker acting at one of
  them. Three checks can be switched on, and each attack is stopped only by some
  of them.
attack: steal
guide:
  - "**Each row** is one step of the flow. The word on the left says whether it
    ran, the attacker took that step, or a check stopped it."
  - "**A double border** marks the step where a check stopped the attack.
    **Dashed rows** never run."
  - "**The checks** are the exact redirect match at the server, PKCE, and the
    state check in the app. PKCE here means the app sends a challenge, and the
    server enforces it and refuses a verifier it did not expect."
  - "It is a model of the rules in RFC 9700, not of any product, and it leaves
    out `nonce`. Try each attack with only PKCE on, then find the one that PKCE
    cannot stop."
```

_Figure: PKCE stops three of these attacks and exact redirect matching stops the
fourth, so neither one is enough alone[^bcp]._

Choose **a stolen code in the attacker's own session**, with only the state
check on. All five steps run, because the app compares `state` with the
attacker's own session and finds a match. Now switch on PKCE too. The attack
still reaches the last step, and there the server refuses the code.

PKCE cannot help with the changed link because the attacker wrote that request,
including the challenge, and holds the matching verifier. PKCE also fails
against an attacker who can change the challenge inside the victim's own
request[^bcp].

## Trade-offs

### Where a browser app keeps its tokens

The problem with a browser app is _cross-site scripting_
([XSS](./injection-attacks.md#cross-site-scripting)): attacker script running in
your page can do whatever your code can. **RFC 10017**, published in August
2026, compares three designs[^browser].

| Design                     | Who holds the tokens                             | What injected script can still do                     |
| -------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
| Backend for frontend (BFF) | Your server, as a confidential client            | Send requests through your server while it runs       |
| Token-mediating backend    | Server keeps the refresh token, page gets access | Steal access tokens and call the APIs itself          |
| Browser-only client        | The page                                         | Steal tokens, and get new ones with a flow of its own |

A
[backend for frontend](../core-technologies/api-gateway.md#aggregation-and-backends-for-frontends)
is a small server that belongs to one frontend. It runs the OAuth flow, keeps
the tokens, and gives the browser only a cookie. The page cannot read that
cookie because it is `HttpOnly`. The BFF must also defend against CSRF, since
the browser attaches cookies by itself, and it must only forward to an allowlist
of APIs[^browser]. RFC 10017 strongly recommends this design for business
applications, sensitive ones, and any that handle personal data[^browser]. The
cost is a server that carries every API request.

Hiding tokens from script in the page, for example in a Web Worker, does not
save the browser-only design. If the server allows it, script in your origin can
silently run a new flow on the user's session and get tokens[^browser].

### Bearer or sender-constrained

A **bearer token** works for whoever holds it, like cash. A **sender-constrained
token** is bound to a key, and the caller must prove that it holds the private
half. RFC 9700 recommends this for access tokens. For a public client, refresh
tokens _must_ be either bound or rotated on every use[^bcp]. There are two
standard ways to bind.

With [mutual TLS](../networking-and-security/mtls.md) (mTLS), the key belongs to
a client certificate. The token carries a thumbprint of it, and the API compares
that with the certificate on the connection[^mtls]. This suits servers that
already manage certificates. A proxy that ends TLS must pass the certificate on
safely.

With **DPoP** (Demonstrating Proof of Possession), the client makes its own key
pair and signs a proof for every request. The proof names the HTTP method and
URL, a creation time, and a hash of the access token[^dpop]. A stolen proof can
still be replayed at the same endpoint for a short time, unless the server
remembers proof IDs[^dpop].

Neither stops an attacker who is running code inside the client, who can simply
ask the key to sign[^bcp]. With DPoP, such code can even sign proofs for later
use and send them away. The server prevents that by requiring its own
unpredictable value in each proof[^dpop]. What both methods stop is the use of a
token alone, such as one copied from a log.

### Where the standard stands

**OAuth 2.1** would replace RFC 6749. It merges that framework with PKCE, the
guidance for native and browser apps, and RFC 9700. It drops the implicit and
password grants and requires exact redirect matching. It also requires PKCE,
with one narrow exception for a confidential client that the server is
reasonably sure checks the OIDC `nonce` properly[^v21]. As of December 2026 it
is revision 18 of an Internet-Draft, dated 11 December, with no RFC
number[^v21]. So cite RFC 9700 and RFC 10017 when you need a published rule.

## Worked example

**The situation.** A photo-printing service has a browser shop that shows
customers' addresses. It also has a mobile app, a picture frame with no
keyboard, and a nightly job that sends order totals to accounting. Its API
checks tokens locally. Access tokens live 10 minutes, the API caches the key set
for 60 minutes, and it allows 1 minute of clock difference. These are the givens
of the exercise.

**Step 1 — Sort the clients.**

| Client       | Has a user? | Can keep a credential? | Flow                                         |
| ------------ | ----------- | ---------------------- | -------------------------------------------- |
| Browser shop | Yes         | Yes, in a BFF          | Code with PKCE, OIDC                         |
| Mobile app   | Yes         | No                     | Code with PKCE, OIDC, in the phone's browser |
| Frame        | Yes         | No                     | Device authorization                         |
| Nightly job  | No          | Yes                    | Client credentials, with a key pair          |

The mobile app opens the system browser and not a view inside the app, so that
the app never sees the password[^native]. The shop takes a BFF because it holds
personal data[^browser].

**Step 2 — Keep tokens narrow.** Give each API its own audience. The job gets
only `orders.totals.read`, and the frame gets only `photos.read`. A stolen frame
token then cannot place an order.

**Step 3 — Protect the refresh tokens.** The frame and the mobile app are public
clients, so their refresh tokens rotate on every use or are bound with
DPoP[^bcp]. With rotation, a copied token and the real one collide when both are
used. The server then revokes the active refresh token, and the customer has to
approve the app again[^bcp]. A copy that nobody else uses stays undetected, so
also expire a token after a period without use[^bcp].

**Step 4 — Validate.** Every API checks `typ`, `iss`, `aud`, signature, and
expiry[^at-jwt], then the scope, then that the order belongs to the token's
`sub`. The job's token names no customer, so it gets its own route, which
returns totals only.

**Step 5 — Plan a key change.** Publish the new key, then wait at least the 60
minute cache time before signing with it. By then every API cache holds the new
key, even a cache that never refetches on an unknown `kid`. After the switch,
keep the old key listed for at least 10 + 1 = 11 minutes. That is the life of
the last access token it signed, plus the clock allowance. If ID tokens use the
same key and live longer, their lifetime sets the wait instead.

**Step 6 — Check the failures.** A leaked access token works for at most 11
minutes at one API with one scope. A leaked key is different, because waiting
helps the attacker. Remove it from the set at once. APIs still trust it until
their caches expire, up to 60 minutes, so give operators a way to flush them.

**What is left open.** After a customer revokes the frame, its access token can
still work for up to 11 minutes. Code running on a compromised frame can use the
frame's own key. Nothing here decides which orders a support agent may read,
which is an
[authorization model](../networking-and-security/authentication-and-authorization.md#authorization-models)
question.

The result is four clients on three flows, with no password outside the
authorization server and no token in the shop's page.

## In an interview

**Bring it up when** the design has sign-in through another provider, a
third-party integration, or a mobile or browser client that calls your API.

**Say it in one breath:** "OAuth delegates access and OIDC adds login. I use the
code flow with PKCE and exact redirect URIs. Access tokens are short, with an
audience and scopes. The web app gets a backend for frontend."

**Name the cost:** the BFF is one more server on the request path, and locally
verified tokens cannot be revoked before they expire.

**Expect these follow-ups:**

- Why is an access token not enough to log someone in?
- If you have PKCE, why keep `state`? Say that PKCE can cover CSRF when the
  server enforces it, and `state` covers servers that do not.
- How do APIs survive a signing key change?

## Self-check

<details>
<summary>Your app takes an access token from a mobile client, calls the provider's profile API, and logs that user in. What is wrong?</summary>

The token proves that some app got permission to read that profile. It does not
prove that the caller is that user, or that the token was issued to your app.
Another app that the user approved can send you its token and get the account.
Use an ID token and check `iss`, `aud`, `nonce`, and expiry.

</details>

<details>
<summary>A public client uses PKCE. The server accepts any subdomain as a redirect URI. Is it safe?</summary>

No. An attacker who controls one such subdomain sends the victim a request with
their own challenge and their address. The code arrives at the attacker, who has
the matching verifier. Compare redirect URIs exactly.

</details>

<details>
<summary>What does DPoP stop, and what does it not?</summary>

It stops the use of a copied token without the private key, for example a token
read from a log. It does not stop code inside the client, which can ask the key
to sign. Nor does it stop a new flow that binds new tokens to the attacker's
key.

</details>

## Related

- [Authentication and Authorization](../networking-and-security/authentication-and-authorization.md)
  — sessions, JWTs, and the checks an API runs after the token.
- [Cross-Origin Requests and CSRF](./cross-origin-requests.md) — the browser
  rules that a BFF's cookie depends on.
- [Injection and Cross-Site Scripting](./injection-attacks.md) — how hostile
  script gets into a page.
- [Secrets Management](./secrets-management.md) — storing client keys, and
  workload identity in place of shared secrets.
- [mTLS](../networking-and-security/mtls.md) — the certificates behind
  certificate-bound tokens.
- [Model Context Protocol](../../ai-engineering/agents/model-context-protocol.md)
  — how an AI application uses OAuth to reach a remote server.

## Sources

[^rfc6749]:
    Hardt (ed.). "The OAuth 2.0 Authorization Framework." RFC 6749, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6749>

[^pkce]:
    Sakimura, Bradley, Agarwal. "Proof Key for Code Exchange by OAuth Public
    Clients." RFC 7636, IETF, 2015. <https://www.rfc-editor.org/rfc/rfc7636>

[^bcp]:
    Lodderstedt, Bradley, Labunets, Fett. "Best Current Practice for OAuth 2.0
    Security." RFC 9700, IETF, 2025. <https://www.rfc-editor.org/rfc/rfc9700>

[^browser]:
    Parecki, De Ryck, Waite. "OAuth 2.0 for Browser-Based Applications." RFC
    10017, IETF, 2026. <https://www.rfc-editor.org/rfc/rfc10017>

[^v21]:
    Parecki, Hardt, Lodderstedt. "The OAuth 2.1 Authorization Framework."
    Internet-Draft draft-ietf-oauth-v2-1-18, IETF, 2026.
    <https://www.ietf.org/archive/id/draft-ietf-oauth-v2-1-18.txt>

[^oidc]:
    Sakimura, Bradley, Jones, de Medeiros, Mortimore. "OpenID Connect Core 1.0
    incorporating errata set 2." OpenID Foundation, 2023.
    <https://openid.net/specs/openid-connect-core-1_0.html>

[^discovery]:
    Sakimura, Bradley, Jones, Jay. "OpenID Connect Discovery 1.0 incorporating
    errata set 2." OpenID Foundation, 2023.
    <https://openid.net/specs/openid-connect-discovery-1_0.html>

[^at-jwt]:
    Bertocci. "JSON Web Token (JWT) Profile for OAuth 2.0 Access Tokens." RFC
    9068, IETF, 2021. <https://www.rfc-editor.org/rfc/rfc9068>

[^iss]:
    Meyer zu Selhausen, Fett. "OAuth 2.0 Authorization Server Issuer
    Identification." RFC 9207, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9207>

[^device]:
    Denniss, Bradley, Jones, Tschofenig. "OAuth 2.0 Device Authorization Grant."
    RFC 8628, IETF, 2019. <https://www.rfc-editor.org/rfc/rfc8628>

[^crossdev]:
    Kasselman, Fett, Skokan. "Best Current Practice for Security of Cross-Device
    Flows." RFC 10027, IETF, 2026. <https://www.rfc-editor.org/rfc/rfc10027>

[^native]:
    Denniss, Bradley. "OAuth 2.0 for Native Apps." RFC 8252, IETF, 2017.
    <https://www.rfc-editor.org/rfc/rfc8252>

[^mtls]:
    Campbell, Bradley, Sakimura, Lodderstedt. "OAuth 2.0 Mutual-TLS Client
    Authentication and Certificate-Bound Access Tokens." RFC 8705, IETF, 2020.
    <https://www.rfc-editor.org/rfc/rfc8705>

[^dpop]:
    Fett, Campbell, Bradley, Lodderstedt, Jones, Waite. "OAuth 2.0 Demonstrating
    Proof of Possession (DPoP)." RFC 9449, IETF, 2023.
    <https://www.rfc-editor.org/rfc/rfc9449>
