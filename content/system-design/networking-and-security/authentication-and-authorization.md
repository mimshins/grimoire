---
title: Authentication and Authorization
summary:
  Authentication proves who is calling; authorization decides what that caller
  may do, to which object. Two separate checks — and most API breaches skip the
  second.
type: concept
status: draft
tags: [security, api, http]
last-verified: 2026-11-19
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
  OAuth 2.0: "#oauth-20-and-openid-connect"
  OpenID Connect: "#oauth-20-and-openid-connect"
  PKCE: "#oauth-20-and-openid-connect"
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
- A server recognizes a signed-in user by a **session** — a random ID in a
  cookie, looked up on every request — or a **self-contained token** such as a
  JWT, verified with a key and no lookup, but larger and not revocable.
- **OAuth 2.0** delegates access; **OpenID Connect** adds sign-in on top. Use
  the authorization code flow with **PKCE**, short-lived access tokens, and
  refresh tokens.
- Check identity and coarse permissions at the gateway; check **ownership of the
  object** in the service that holds it. Skipping that check is the top API
  flaw.

## Why it matters

An orders API checks every request for a valid token. Alice orders a lamp. Bob,
a customer with a perfectly valid token, changes the number in
`GET /orders/7781` and reads her address. Nothing was forged: Bob
_authenticated_ correctly. What failed is _authorization_ — nobody asked whether
order 7781 is Bob's.

That is the first risk on OWASP's 2023 API Security Top 10[^owasp-bola]. The
opposite failure is as real: a forged, expired, or misdirected token, accepted
anyway. Both treat "has a token" as the whole answer.

## How it works

### Two questions, two checks

_Authentication_ establishes who the caller is from a credential: a password, a
passkey, a cookie, a token, a client certificate. _Authorization_ takes that
identity and decides whether this action on this object is allowed.
Authentication runs once, early; authorization runs wherever a decision is made.

They fail differently, and HTTP says so: no valid credentials is a `401`, a
known caller who is not allowed is a `403`, and a server that does not want to
reveal that a forbidden object exists may answer `404` instead[^rfc9110] (see
[API design](../core-concepts/api-design.md#errors-and-rate-limits)).

### Proving who the user is

**Passwords** are the baseline: sent over
[TLS](../core-concepts/networking-essentials.md#tls), never
[stored as given](./hashing-encoding-encryption.md#password-hashing), and open
to guessing, reuse, and fake sign-in pages.

**Multi-factor authentication** asks for a second, independent proof, such as
possession of a device. **Passkeys**, from the W3C Web Authentication standard,
do both at once: the device creates a key pair, the server stores only the
public key, and signing in proves possession of the private key plus a PIN or
biometric check — two factors, with no password shared with the
server[^webauthn]. Each credential is scoped to one site and usable only by its
origins, which the standard calls phishing-resistant sign-in[^webauthn].

### Sessions and self-contained tokens

After sign-in, the server must recognize the user on every request: by an
identifier it looks up, or by a string that carries the authorization with a
signature[^rfc6749]. A **session** is the lookup kind. The server stores who the
user is and until when, and gives the browser a long random ID in a cookie.
Three cookie attributes matter[^cookies]:

- `Secure` — sent only over a secure channel such as TLS.
- `HttpOnly` — hidden from page scripts, so injected script cannot read it.
- `SameSite=Lax` or `Strict` — kept off most cross-site requests, which blunts
  cross-site request forgery; the draft calls `Lax` defense in depth, not a
  complete defense[^cookies].

A **JSON Web Token (JWT)** is the self-contained kind: a header, a set of
_claims_, and a signature or MAC, each base64url-encoded and joined with
dots[^jwt]. Standard claims name the issuer (`iss`), the subject (`sub`), the
intended recipients (`aud`), and the expiry (`exp`)[^jwt]. Any server with the
issuer's key can verify it without asking anyone — and anyone holding it can
read it, since base64url is not [encryption](./hashing-encoding-encryption.md).

### Access and refresh tokens

A self-contained token cannot be taken back: it is valid until `exp`. So use
two. An **access token** goes to APIs and lives minutes. A **refresh token**
goes only to the authorization server, never to APIs, and buys new access
tokens[^rfc6749]. That is what lets access tokens be short-lived, limiting the
damage of a leak[^oauth-bcp].

Revocation then happens where refresh tokens are seen: revoke one, and the user
is out when the current access token expires. For apps that cannot keep a
secret, refresh tokens must be bound to the client or _rotated_ — replaced on
every use, so a stolen copy and the real one collide, and the server revokes the
active token[^oauth-bcp].

### OAuth 2.0 and OpenID Connect

**OAuth 2.0** is a framework for _delegation_: an application obtains limited
access to an HTTP service, on a user's behalf or its own[^rfc6749]. Its roles
are the user (resource owner), the app (client), the authorization server, and
the API (resource server)[^rfc6749].

**OpenID Connect** is the identity layer on top: the client learns who the user
is from the authorization server's sign-in, as an **ID token** — a JWT whose
audience is the client itself[^oidc]. Mixing them up is the classic mistake: the
ID token tells the app who signed in; the access token says what the app may do
at the API, and is not a login.

Use the **authorization code** flow with **PKCE** (Proof Key for Code Exchange).
The client makes a random _code verifier_ and sends only its hash with the
sign-in request; to redeem the returned code it sends the verifier, and the
server checks the hash matches[^pkce]. A thief who intercepts the code cannot
redeem it[^pkce]. Current best practice requires PKCE for public clients —
mobile and browser apps — advises against the implicit grant, and forbids the
password grant[^oauth-bcp].

```mermaid
sequenceDiagram
    accTitle: Authorization code flow with PKCE and OpenID Connect
    accDescr: The app sends a hashed secret with the sign-in redirect, receives a code, and redeems it with the secret for tokens; only the access token goes to the API.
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

_Figure: The code is useless without the verifier, which never left the app. The
ID token stays in the app; only the access token reaches the API._

### Service to service

With no user present, services authenticate as themselves. An **API key** is a
static shared secret: simple, long-lived, easy to leak. The OAuth **client
credentials** grant gets a service short-lived access tokens with its own
credentials[^rfc6749], and best practice prefers asymmetric client
authentication, such as mutual TLS, so the server stores no shared
secret[^oauth-bcp]. See [mTLS](./mtls.md#workload-identity-with-spiffe) for
workload identity.

### Authorization models

Once the caller is known, a policy decides:

- **Access control lists (ACLs)** attach to each object who may do what. Good
  for per-object sharing; weak at groups and inheritance.
- **Role-based access control (RBAC)** grants permissions to roles, roles to
  users: `support` may read any order. It cannot say "only your own".
- **Attribute-based access control (ABAC)** evaluates rules over user, object,
  action, and context: an agent may read orders from their own region. Flexible,
  and hard to audit.
- **Relationship-based access control (ReBAC)** derives permission from a graph:
  owner of, member of, inside folder.

Google's **Zanzibar** works this way. Each fact is a _relation tuple_ —
`doc:readme#viewer@group:eng#member` makes members of `group:eng` viewers of
`doc:readme` — and per-namespace rules derive relations, such as "editors are
viewers" or "viewers of the folder view the document"[^zanzibar]. Most systems
mix models: roles at the gateway, ownership in the service.

### Where to enforce

- **The gateway** sees every request and its token, so it runs the coarse
  checks: a credential is present, its signature verifies with the expected
  algorithm and key, it has not expired, its issuer and audience are right, and
  its scope allows the route. It runs them before
  [rate limiting](../reliability/rate-limiting.md), so the limiter counts per
  caller — see
  [the request chain](../core-technologies/api-gateway.md#the-request-chain).
- **The service** holds the data. Only it knows that order 7781 is Alice's, so
  the per-object check lives there.

Per OWASP, every endpoint that takes an object ID must check that the user may
perform this action on that object; comparing the JWT's user ID with an ID in
the request covers only a few cases. Skipping it is **broken object level
authorization (BOLA)**[^owasp-bola].

```figure
name: auth-check-trace
alt:
  One request for order 7781 traced through six checks, showing the check that
  stops it, the status code, and who receives the order. With gateway-only
  checks, Bob's valid request for Alice's order returns it.
request: 6
checks: gateway
guide:
  - "**Each row** is one check, in order; the column says whether the gateway,
    the service, or nobody runs it."
  - "**A filled square** passed; **a thick outline** stopped the request, with
    its status code; **a dashed square** never ran; **unchecked** means no
    component asks that question."
  - "Try **other's order** with **gateway only**, then **gateway + service**,
    and watch who receives order 7781."
```

_Figure: The gateway can prove who Bob is; only the service that holds order
7781 can see that it is Alice's._

## Trade-offs

**Session or self-contained token.** A session is small and revocable at once —
delete the row — but every request is a lookup in a store every server can
reach. A token is verified locally, which suits many services and regions, but
its claims are frozen until it is renewed, it stays valid until it expires, and
it is bigger: with six typical claims, a JWT is 290 bytes with HS256, 333 with
ES256, and 589 with RS256, against 43 for a 256-bit session ID, on every request
(`scripts/experiments/authentication-and-authorization.mjs`).

**Token lifetime** is the dial between them: shorter means faster revocation and
more refreshes. A token checked against a server on every use is a session
again. Likewise for policy: roles inside the token cost nothing to check but are
stale until refresh; a central authorization service is fresh, but it is one
more network call on every request.

## Failure modes

- **Tokens that live for days.** A leaked week-long JWT works for a week; there
  is no row to delete. Keep access tokens short[^oauth-bcp].
- **Accepting `alg: none` or the wrong key.** A JWT names its own algorithm, and
  some libraries trusted it: set `none` and the token "validates" unsigned, or
  switch `RS256` to `HS256` so the RSA public key becomes an HMAC
  secret[^jwt-bcp]. The verifier fixes the algorithms and keys, never the token,
  and checks that the key belongs to the issuer[^jwt-bcp].
- **Authentication without object checks.** Every route checks the token; none
  checks ownership. That is BOLA, found by changing an ID[^owasp-bola].
- **Tokens accepted by the wrong service, and the confused deputy.** A service
  can replay a token it received to another service, which accepts it unless it
  checks that `aud` names itself[^jwt-bcp]. Likewise, a service that calls
  another with its own broad credentials lends every caller its authority. Pass
  the user's identity along, and let the last service decide.
- **Tokens in URLs and logs.** Browsers, proxies, and operating systems store
  and log URLs, so best practice forbids access tokens in a query
  string[^oauth-bcp]. Use the `Authorization` header, and keep it out of logs.
- **Permissions cached past a revocation.** If Alice removes Bob from a document
  and then adds content, a check against a stale ACL shows Bob the new content —
  Zanzibar's "new enemy" problem[^zanzibar]. Bound the age of cached decisions.
- **Tokens in `localStorage`.** Every script on the page can read it, so one
  cross-site scripting flaw steals them; OWASP advises keeping session
  identifiers out of local storage and in `HttpOnly` cookies[^owasp-html5].

## In practice

- **Google's Zanzibar** evaluates access control lists for Calendar, Cloud,
  Drive, Maps, Photos, YouTube, and hundreds of other services: trillions of
  ACLs, millions of checks per second, a 95th-percentile latency under 10 ms,
  and availability above 99.999% over three years[^zanzibar].
- **Passkeys** synced across a user's devices are described in Web
  Authentication Level 3[^webauthn].

## Worked example

**The situation.** A shop's orders API serves a web app and a mobile app behind
an API gateway. At peak, 400,000 users are active in an hour, sending 20,000
requests per second. When a user signs out everywhere or an account closes, API
access must stop within five minutes. These are givens of the exercise.

**Step 1 — Sign-in.** Both apps are public clients — neither can keep a secret —
so they use OpenID Connect with the authorization code flow and
PKCE[^oauth-bcp]. The ID token tells the app who signed in; the access token,
with `aud` set to `orders-api`, is the only thing sent to the API.

**Step 2 — Session or token.** A session costs a store lookup on all 20,000
requests per second. A five-minute access token is verified at the gateway with
the issuer's public key. Each user refreshes 60 ÷ 5 = 12 times an hour, so the
authorization server sees 400,000 × 12 ÷ 3,600 ≈ 1,333 refreshes per second —
one lookup per fifteen requests. The price is 333 − 43 = 290 more bytes per
request: 5.8 MB, about 46 Mbit, per second at peak (same script).

**Step 3 — Revocation.** Signing out revokes the refresh token, which rotates on
every use[^oauth-bcp]; the access token already issued dies within five minutes
— exactly the requirement.

**Step 4 — Where each check runs.** The gateway accepts only ES256 with the
issuer's published keys, then checks `exp`, `iss`, `aud`, and the route's scope:
failures are `401`, a missing scope `403`. The orders service compares the
order's owner with the token's `sub`, unless the role is `support`, and answers
`404` on a mismatch — the **other's order** case in the figure above.

**Step 5 — Token storage.** Not in `localStorage`[^owasp-html5]: the web app's
[backend for frontend](../core-technologies/api-gateway.md#aggregation-and-backends-for-frontends)
holds the tokens and gives the browser an `HttpOnly`, `Secure`, `SameSite=Lax`
cookie[^cookies].

**The result.** Five-minute tokens at the gateway, ownership in the service,
rotating refresh tokens: about 1,333 lookups per second instead of 20,000, and a
revoked user is out within five minutes.

What this did not solve: for five minutes a removed `support` role still works,
so actions that cannot wait — refunds, admin changes — need a live check. And
which orders support staff may see is a policy question no token answers.

## In an interview

**Bring it up when** you draw the gateway or a second service.

**Say it in one breath:** "Users sign in with OIDC, authorization code plus
PKCE; the gateway verifies a short-lived JWT — signature, expiry, audience — and
each service checks that the caller may touch that specific object, because only
the service knows who owns it."

**Name the cost:** self-contained tokens cannot be revoked early, so the
access-token lifetime is your revocation delay.

**Expect these follow-ups:**

- How do you sign a user out everywhere, now?
- What is the difference between an ID token and an access token?
- How do you model sharing a document with a group?

## Self-check

<details>
<summary>Every route rejects requests without a valid token. How can the API still leak data?</summary>

A valid token proves who is calling, not what they may touch. If the handler
loads `/orders/{id}` without checking that the order is the caller's, anyone can
read any order by changing the ID — broken object level authorization.

</details>

<details>
<summary>Why are access tokens short-lived and refresh tokens long-lived?</summary>

An access token is checked without a lookup, so it cannot be revoked; a short
life bounds how long a leaked one works. The refresh token goes only to the
authorization server, which looks it up, so it can be revoked — and rotated to
detect theft.

</details>

<details>
<summary>An API accepts any JWT its library says is valid. Name two ways in.</summary>

Set `alg` to `none` and drop the signature, or switch `RS256` to `HS256` and
sign with the public key as the HMAC secret — both work when the token chooses
the algorithm. And without an `aud` check, a token minted for another service
works too.

</details>

<details>
<summary>What does PKCE protect, and why do mobile apps need it?</summary>

The authorization code on its way back to the app. A mobile app has no secret to
prove the code is its own, so an intercepted code could be redeemed. With PKCE,
redeeming needs the verifier, which never left the app.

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

## Sources

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110>

[^webauthn]:
    Cappalli, Kumar, Lundberg, Miller (eds.). "Web Authentication, Level 3." W3C
    Recommendation, 2026. <https://www.w3.org/TR/webauthn-3/>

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
    <https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/>

[^owasp-html5]:
    OWASP Cheat Sheet Series. "HTML5 Security Cheat Sheet."
    <https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html>
