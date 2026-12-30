---
title: Authentication and Authorization
summary:
  Authentication proves who is calling, and authorization decides what that
  caller may do to which object. OWASP ranks skipping the second check as the
  top API risk.
type: concept
status: reviewed
tags: [security, api, http]
last-verified: 2026-12-30
aliases: [AuthN and AuthZ, authn, authz]
terms:
  Authentication: "#two-questions-two-checks"
  Authorization: "#two-questions-two-checks"
  Passkey: "#proving-who-the-user-is"
  Multi-factor authentication: "#proving-who-the-user-is"
  Login session: "#sessions-and-self-contained-tokens"
  JWT: "#sessions-and-self-contained-tokens"
  JSON Web Token: "#sessions-and-self-contained-tokens"
  Access token: "#access-and-refresh-tokens"
  Refresh token: "#access-and-refresh-tokens"
  RBAC: "#authorization-models"
  ABAC: "#authorization-models"
  ReBAC: "#authorization-models"
  Zanzibar: "#authorization-models"
  Broken object level authorization: "#where-to-enforce"
  BOLA: "#where-to-enforce"
requires:
  - ../core-concepts/api-design.md
---

# Authentication and Authorization

## TL;DR

- **Authentication** answers "who is calling?" **Authorization** answers "may
  this caller do this, to this object?" A request must pass both.
- A server recognizes a signed-in user in one of two ways. A **session** is a
  random ID in a cookie, which the server looks up on every request. A
  **self-contained token**, such as a JWT, needs only a key to verify and no
  lookup, but it is larger and you cannot revoke it.
- **OAuth 2.0** delegates access, and **OpenID Connect** adds sign-in on top.
  Use the authorization code flow with **PKCE**, short-lived access tokens, and
  refresh tokens.
- Check identity and coarse permissions at the gateway. Check **ownership of the
  object** in the service that holds it, because OWASP ranks skipping that check
  as the top API risk.

## Why it matters

An orders API checks every request for a valid token. Alice orders a lamp. Bob,
a customer with a perfectly valid token, changes the number in
`GET /orders/7781` and reads her address. Bob forged nothing, and he
_authenticated_ correctly. What failed is _authorization_, because nobody asked
whether order 7781 is Bob's.

That is the first risk on OWASP's 2023 API Security Top 10[^owasp-bola]. The
opposite failure is as real: a forged, expired, or misdirected token, accepted
anyway. Both treat "has a token" as the whole answer.

## How it works

### Two questions, two checks

_Authentication_ establishes who the caller is from a credential: a password, a
passkey, a cookie, a token, a client certificate. _Authorization_ takes that
identity and decides whether the caller may do this action on this object.
Authentication runs once, early. Authorization runs wherever the system makes a
decision.

They fail differently, and HTTP says so. A request with no valid credentials
gets a `401`, and a known caller who is not allowed gets a `403`. A server that
does not want to reveal that a forbidden object exists may answer `404`
instead[^rfc9110] (see
[API design](../core-concepts/api-design.md#errors-and-rate-limits)).

### Proving who the user is

**Passwords** are the baseline. You send them over
[TLS](../core-concepts/networking-essentials.md#tls) and never
[store them as given](./hashing-encoding-encryption.md#password-hashing). They
are still open to guessing, reuse, and fake sign-in pages.

**Multi-factor authentication** asks for a second, independent proof, such as
possession of a device. **Passkeys**, from the W3C Web Authentication standard,
can do both at once. The device creates a key pair, and the server stores only
the public key. To sign in, you prove that you hold the private key. If the site
requires it, you also pass a PIN or biometric check. Together they make two
factors, with no password shared with the server[^webauthn].

Each credential belongs to one site. Only that site's origins can use it, plus
any related origins that the site lists. The standard calls this
phishing-resistant sign-in[^webauthn].

### Sessions and self-contained tokens

After sign-in, the server must recognize the user on every request. It can look
up an identifier, or it can read a string that carries the authorization with a
signature[^rfc6749]. A **session** is the lookup kind. The server stores who the
user is and until when, and gives the browser a long random ID in a cookie.
Three cookie attributes matter[^cookies]:

- `Secure`: the browser sends the cookie only over a secure channel such as TLS.
- `HttpOnly`: page scripts cannot see it, so injected script cannot read it.
- `SameSite=Lax` or `Strict`: the browser keeps it off most cross-site requests,
  which blunts
  [cross-site request forgery](../security/cross-origin-requests.md#cross-site-request-forgery).
  The draft calls `Lax` defense in depth, not a complete defense[^cookies].

A **JSON Web Token (JWT)** is the self-contained kind. A signed one, the usual
form, has a header, a set of _claims_, and a signature or MAC. Each is
base64url-encoded, and dots join them[^jwt]. Standard claims name the issuer
(`iss`), the subject (`sub`), the intended recipients (`aud`), and the expiry
(`exp`)[^jwt]. Any server with the issuer's key can verify it without asking
anyone. Anyone who holds it can also read it, since base64url is not
[encryption](./hashing-encoding-encryption.md). A JWT can be encrypted instead,
which hides the claims[^jwt].

### Access and refresh tokens

Alice's phone is stolen, and at 12:00 she signs out everywhere from her laptop.
A session ends when the server deletes its row. A self-contained token issued at
11:58 for a week cannot be taken back, because it stays valid until `exp`.

So use two. An **access token** goes to APIs and lives minutes. A **refresh
token** goes only to the authorization server, never to APIs, and buys new
access tokens[^rfc6749]. That is what lets access tokens be short-lived, which
limits the damage of a leak[^oauth-bcp].

Revocation then happens at the authorization server, which sees the refresh
tokens. Revoke one, and the user is out when the current access token expires.
If Alice's access token from 11:58 lives five minutes, the thief is out at
12:03.

For apps that cannot keep a secret, the server has two choices. It can bind a
refresh token to one installed copy of the app with a key that the copy must
prove it holds. Or it can _rotate_ the tokens, which replaces the token on every
use. A thief copies Alice's refresh token, but her app redeems it first and gets
a new one. When the thief presents the old copy, the two collide, and the server
revokes the active token[^oauth-bcp]. So Alice has to sign in again.

### OAuth 2.0 and OpenID Connect

**[OAuth 2.0](../security/oauth-and-openid-connect.md)** is a framework for
_delegation_. An application gets limited access to an HTTP service, on a user's
behalf or its own[^rfc6749]. Its roles are the user (resource owner), the app
(client), the authorization server, and the API (resource server)[^rfc6749].

**[OpenID Connect](../security/oauth-and-openid-connect.md#logging-in-with-openid-connect)**
is the identity layer on top. The authorization server signs the user in. The
client learns who the user is from an **ID token**, a JWT whose audience is the
client itself[^oidc]. The classic mistake is to mix up the two tokens. The ID
token tells the app who signed in. The access token says what the app may do at
the API, and it is not a login.

Use the
**[authorization code](../security/oauth-and-openid-connect.md#the-authorization-code-flow)**
flow with **PKCE** (Proof Key for Code Exchange). The client makes a random
_code verifier_ and sends only its hash with the sign-in request. To redeem the
returned code, it sends the verifier, and the server checks that the hash
matches[^pkce]. So a thief who intercepts the code cannot redeem it[^pkce].
Current best practice requires PKCE for public clients, which are mobile and
browser apps. It also advises against the implicit grant and forbids the
password grant[^oauth-bcp].

```mermaid
sequenceDiagram
    accTitle: Authorization code flow with PKCE and OpenID Connect
    accDescr: The app sends a hashed secret with the sign-in redirect, receives a code, and redeems it with the secret for tokens. Only the access token goes to the API.
    participant U as User
    participant A as App
    participant S as Auth server
    participant R as Orders API
    A->>A: make verifier, hash it
    A->>S: redirect with hash, scope openid
    U->>S: sign in with passkey
    S-->>A: redirect back with code
    A->>S: code plus verifier
    S-->>A: ID, access, and refresh tokens
    A->>R: GET /orders with access token
```

_Figure: The code is useless without the verifier, which the app keeps until it
redeems the code. The ID token stays in the app, and only the access token
reaches the API._

A thief who also saw the hash in the first redirect is no closer, because the
server asks for the value that produced it. But PKCE protects only the code. A
stolen access token still works until it expires.

### Service to service

With no user present, services authenticate as themselves. An **API key** is a
static shared secret, which is simple, long-lived, and easy to leak. With the
OAuth **client credentials** grant, a service uses its own credentials to get
access tokens[^rfc6749], which you can keep short-lived. Best practice prefers
asymmetric client authentication, such as mutual TLS, so the server stores no
shared secret[^oauth-bcp]. See [mTLS](./mtls.md#workload-identity-with-spiffe)
for workload identity.

### Authorization models

Once the caller is known, a policy decides:

- **Access control lists (ACLs)** attach to each object a list of who may do
  what. They suit per-object sharing, but a plain list of users has no groups or
  inheritance.
- **Role-based access control (RBAC)** grants permissions to roles, and roles to
  users. For example, `support` may read any order. It cannot say "only your
  own".
- **Attribute-based access control (ABAC)** evaluates rules over user, object,
  action, and context. For example, an agent may read orders from their own
  region. It is flexible and hard to audit.
- **Relationship-based access control (ReBAC)** derives permission from a graph:
  owner of, member of, inside folder.

Google's **Zanzibar** works this way. Each fact is a _relation tuple_. For
example, `doc:readme#viewer@group:eng#member` makes members of `group:eng`
viewers of `doc:readme`. Rules in each namespace then derive relations, such as
"editors are viewers" or "viewers of the folder view the document"[^zanzibar].
Most systems mix models, with roles at the gateway and ownership in the service.

### Where to enforce

- **The gateway** sees every request and its token, so it runs the coarse
  checks:

  - a credential is present
  - its signature verifies with the expected algorithm and key
  - it has not expired
  - its issuer and audience are right
  - its scope allows the route

  It runs them before [rate limiting](../reliability/rate-limiting.md), so the
  limiter counts per caller (see
  [the request chain](../core-technologies/api-gateway.md#the-request-chain)).

- **The service** holds the data. Only it knows that order 7781 is Alice's, so
  the per-object check lives there.

OWASP says that every endpoint that takes an object ID must check that the user
may perform this action on that object. Comparing the JWT's user ID with an ID
in the request covers only a few cases. Skipping the check is **broken object
level authorization (BOLA)**[^owasp-bola].

```figure
name: auth-check-trace
alt:
  One request for order 7781 traced through six checks, showing the check that
  stops it, the status code, and who receives the order. With gateway-only
  checks, Bob's valid request for Alice's order returns it.
request: 6
checks: gateway
guide:
  - "**Each row** is one check, in order. The column says whether the gateway,
    the service, or nobody runs it."
  - "**A filled square** passed. **A thick outline** stopped the request, with
    its status code. **A dashed square** never ran, and **unchecked** means no
    component asks that question."
  - "Try **other's order** with **gateway only**, then **gateway + service**,
    and watch who receives order 7781."
```

_Figure: The gateway can prove who Bob is, but only the service that holds order
7781 can see that it is Alice's._

The figure opens on the leak from the start of this page. Bob passes the five
gateway checks, the sixth row says `unchecked`, and he gets `200` with Alice's
order. Try **valid** in the same mode, and Alice's own request looks the same. A
test that reads only your own orders therefore passes with the hole in place.

## Trade-offs

**Session or self-contained token.** A session is small, and you can revoke it
at once by deleting the row. The price is that every request is a lookup in a
store that every server can reach.

A server verifies a token locally, which suits many services and regions. But
the claims stay frozen until someone renews the token, and it stays valid until
it expires. It is also bigger, on every request. With six typical claims, a JWT
is 290 bytes with HS256, 333 with ES256, and 589 with RS256, and a 256-bit
session ID is 43 (`scripts/experiments/authentication-and-authorization.ts`).

**Token lifetime** is the dial between them, because a shorter life means faster
revocation and more refreshes. A token that you check against a server on every
use is a session again. Policy has the same tradeoff. Roles inside the token
cost nothing to check but stay stale until refresh. A central authorization
service is fresh, but it is one more network call on every request.

Choose a session when sign-out must be immediate and every server can reach the
store. Choose short-lived tokens when many services verify callers and a delay
of one token lifetime is acceptable.

## Failure modes

- **Tokens that live for days.** A leaked week-long JWT works for a week, and
  there is no row to delete. Keep access tokens short[^oauth-bcp].
- **Accepting `alg: none` or the wrong key.** A JWT names its own algorithm, and
  some libraries trusted it. An attacker sets `none` and the token "validates"
  unsigned. Or the attacker switches `RS256` to `HS256`, so that the RSA public
  key becomes an HMAC secret[^jwt-bcp]. Either way, the attacker writes the
  claims and can be any user. The verifier, never the token, fixes the
  algorithms and keys, and it checks that the key belongs to the
  issuer[^jwt-bcp].
- **Authentication without object checks.** Every route checks the token, but
  none checks ownership. That is BOLA, and an attacker finds it by changing an
  ID[^owasp-bola].
- **Tokens accepted by the wrong service, and the confused deputy.** A service
  can replay a token it received to another service, which accepts it unless it
  checks that `aud` names itself[^jwt-bcp]. Likewise, a service that calls
  another with its own broad credentials lends every caller its authority. Bob
  asks an invoice service for order 7781, and it fetches the order as itself.
  The orders service sees a trusted caller and never hears of Bob. Pass the
  user's identity along, and let the last service decide.
- **Tokens in URLs and logs.** Browsers, proxies, and operating systems store
  and log URLs, so best practice forbids access tokens in a query
  string[^oauth-bcp]. Use the `Authorization` header, and keep it out of logs.
- **Permissions cached past a revocation.** Suppose Alice removes Bob from a
  document and then adds content. A check against a stale ACL shows Bob the new
  content. Zanzibar calls this the "new enemy" problem[^zanzibar]. A limit on
  the age of cached decisions only shortens the gap. Zanzibar closes it by
  checking against ACLs at least as fresh as the content[^zanzibar].
- **Tokens in
  [`localStorage`](../../frontend-engineering/browser/browser-storage.md#five-places-to-keep-data).**
  Every script on the page can read it, so one
  [cross-site scripting](../security/injection-attacks.md#cross-site-scripting)
  flaw steals them. OWASP advises keeping session identifiers out of local
  storage and in `HttpOnly` cookies[^owasp-html5].

## In practice

- **Google's Zanzibar** evaluates access control lists for hundreds of Google
  services, including Calendar, Cloud, Drive, Maps, Photos, and YouTube. In
  2019, it held trillions of ACLs and ran millions of checks per second. Over
  three years, its 95th-percentile latency stayed under 10 ms and its
  availability above 99.999%[^zanzibar].
- **Passkeys** can sync across a user's devices, and Web Authentication Level 3
  describes this[^webauthn].

## Worked example

**The situation.** A shop's orders API serves a web app and a mobile app behind
an API gateway. At peak, 400,000 users are active in an hour, sending 20,000
requests per second. When a user signs out everywhere or an account closes, API
access must stop within five minutes. These are givens of the exercise.

**Step 1 — Sign-in.** The mobile app is a _public client_, which cannot keep a
secret. The web app signs in through its own backend, which can, so it is a
_confidential client_[^rfc6749]. Both use OpenID Connect with the authorization
code flow and PKCE[^oauth-bcp]. The ID token tells each client who signed in.
The client sends only the access token to the API, with `aud` set to
`orders-api`.

**Step 2 — Session or token.** A session costs a store lookup on all 20,000
requests per second. With a five-minute access token, the gateway verifies it
with the issuer's public key. Each user refreshes 60 ÷ 5 = 12 times an hour. So
the authorization server sees 400,000 × 12 ÷ 3,600 ≈ 1,333 refreshes per second,
which is one lookup per fifteen requests. The price is 333 − 43 = 290 more bytes
per request. At peak, that is 5.8 MB, about 46 Mbit, per second (same script).

**Step 3 — Revocation.** Signing out revokes the refresh token, which rotates on
every use[^oauth-bcp]. The access token already issued dies within five minutes,
which is exactly the requirement.

**Step 4 — Where each check runs.** The gateway accepts only ES256 with the
issuer's published keys, then checks `exp`, `iss`, `aud`, and the route's scope.
A failure gets a `401`, and a missing scope gets a `403`. The orders service
compares the order's owner with the token's `sub`, unless the role is `support`.
On a mismatch it answers `404`, which is the **other's order** case in the
figure above.

**Step 5 — Token storage.** Do not use `localStorage`[^owasp-html5]. The web
app's
[backend for frontend](../core-technologies/api-gateway.md#aggregation-and-backends-for-frontends)
encrypts the tokens into an `HttpOnly`, `Secure`, `SameSite=Strict` cookie with
a `__Host-Http-` name prefix[^browser-apps]. Script cannot read that cookie, and
the backend needs no session store. `Strict` alone does not stop forged requests
from a sibling subdomain, so the backend also requires a custom request header
on its API calls[^browser-apps]. The cookie is larger than the access token
alone, because it also carries the refresh token, so the byte cost in step 2 is
a floor for the web app.

**The result.** The gateway checks five-minute tokens, the service checks
ownership, and refresh tokens rotate. That means about 1,333 lookups per second
instead of 20,000, and a revoked user is out within five minutes.

This design leaves two problems open. A removed `support` role still works for
five minutes, so actions that cannot wait, such as refunds and admin changes,
need a live check. And no token answers which orders support staff may see,
because that is a policy question.

## In an interview

**Bring it up when** you draw the gateway or a second service.

**Say it in one breath:** "Users sign in with OIDC, authorization code plus
PKCE. The gateway verifies a short-lived JWT: signature, expiry, audience. Each
service checks that the caller may touch that specific object, because only the
service knows who owns it."

**Name the cost:** you cannot revoke a self-contained token early, so the
access-token lifetime is your revocation delay.

**Expect these follow-ups:**

- How do you sign a user out everywhere, now?
- What is the difference between an ID token and an access token?
- How do you model sharing a document with a group?

## Self-check

<details>
<summary>Every route rejects requests without a valid token. How can the API still leak data?</summary>

A valid token proves who is calling, not what they may touch. Suppose the
handler loads `/orders/{id}` without checking that the order is the caller's.
Then anyone can read any order by changing the ID, which is broken object level
authorization.

</details>

<details>
<summary>Why are access tokens short-lived and refresh tokens long-lived?</summary>

APIs check an access token without a lookup, so you cannot revoke it. A short
life bounds how long a leaked one works. The refresh token goes only to the
authorization server, which looks it up, so you can revoke it, and rotate it to
detect theft.

</details>

<details>
<summary>An API accepts any JWT its library says is valid. Name two ways in.</summary>

You can set `alg` to `none` and drop the signature. Or you can switch `RS256` to
`HS256` and sign with the public key as the HMAC secret. Both work when the
token chooses the algorithm. And without an `aud` check, a token made for
another service works too.

</details>

<details>
<summary>What does PKCE protect, and why do mobile apps need it?</summary>

It protects the authorization code on its way back to the app. A mobile app has
no secret to prove that the code is its own, so a thief could redeem an
intercepted code. With PKCE, redeeming needs the verifier, which the app sends
only to the authorization server when it redeems the code.

</details>

## Related

- [API Gateway](../core-technologies/api-gateway.md) — where the coarse checks
  run, and why before the rate limiter.
- [API Design](../core-concepts/api-design.md) — the status codes and error
  shapes.
- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md) — how
  passwords are stored, and what signs a token.
- [mTLS](./mtls.md) — proving a workload's identity at the connection.
- [Rate Limiting](../reliability/rate-limiting.md) — counting per caller once
  the caller is known.
- [Model Context Protocol](../../ai-engineering/agents/model-context-protocol.md)
  — how an AI application gets permission to use a remote server.

## Sources

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110>

[^webauthn]:
    Cappalli, Kumar, Lundberg, Miller, Pascoe, Satragno (eds.). "Web
    Authentication, Level 3." W3C Recommendation, 2026.
    <https://www.w3.org/TR/webauthn-3/>

[^cookies]:
    Bingler, West, Wilander (eds.). "Cookies: HTTP State Management Mechanism."
    Internet-Draft draft-ietf-httpbis-rfc6265bis-22, IETF, 2025.
    <https://datatracker.ietf.org/doc/draft-ietf-httpbis-rfc6265bis/>

[^jwt]:
    Jones, Bradley, Sakimura. "JSON Web Token (JWT)." RFC 7519, IETF, 2015.
    <https://www.rfc-editor.org/rfc/rfc7519>

[^jwt-bcp]:
    Sheffer, Hardt, Jones. "JSON Web Token Best Current Practices." RFC 8725,
    IETF, 2020. <https://www.rfc-editor.org/rfc/rfc8725>

[^rfc6749]:
    Hardt (ed.). "The OAuth 2.0 Authorization Framework." RFC 6749, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6749>

[^pkce]:
    Sakimura, Bradley, Agarwal. "Proof Key for Code Exchange by OAuth Public
    Clients." RFC 7636, IETF, 2015. <https://www.rfc-editor.org/rfc/rfc7636>

[^oauth-bcp]:
    Lodderstedt, Bradley, Labunets, Fett. "Best Current Practice for OAuth 2.0
    Security." RFC 9700, IETF, 2025. <https://www.rfc-editor.org/rfc/rfc9700>

[^browser-apps]:
    Parecki, De Ryck, Waite. "OAuth 2.0 for Browser-Based Applications." RFC
    10017, IETF, 2026. <https://www.rfc-editor.org/rfc/rfc10017>

[^oidc]:
    Sakimura, Bradley, Jones, de Medeiros, Mortimore. "OpenID Connect Core 1.0
    incorporating errata set 2." OpenID Foundation, 2023.
    <https://openid.net/specs/openid-connect-core-1_0.html>

[^zanzibar]:
    Pang et al. "Zanzibar: Google's Consistent, Global Authorization System."
    USENIX ATC 2019. <https://www.usenix.org/conference/atc19/presentation/pang>

[^owasp-bola]:
    OWASP API Security Project. "API1:2023 Broken Object Level
    Authorization." 2023.
    <https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/>

[^owasp-html5]:
    OWASP Cheat Sheet Series. "HTML5 Security Cheat Sheet."
    <https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html>
