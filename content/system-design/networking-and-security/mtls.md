---
title: mTLS
summary:
  With mutual TLS, both ends of a connection present certificates, so a service
  knows which service is calling before it reads a single request.
type: concept
status: reviewed
tags: [security, networking, zero-trust]
last-verified: 2026-12-30
aliases: [mutual TLS]
terms:
  Zero trust: "#why-it-matters"
  X.509 certificate: "#certificates-and-chains"
  Certificate authority: "#certificates-and-chains"
  Client certificate: "#the-handshake-with-a-client-certificate"
  SPIFFE: "#workload-identity-with-spiffe"
  Workload identity: "#workload-identity-with-spiffe"
  Certificate rotation: "#short-lived-certificates-and-rotation"
  Certificate revocation: "#revocation"
requires:
  - ../core-concepts/networking-essentials.md
---

# mTLS

## TL;DR

- Ordinary TLS proves the server to the client. **Mutual TLS** also proves the
  client to the server. The server asks for a certificate, and the client sends
  one and signs the handshake with its key.
- The server ends the handshake knowing _which service_ called. It reads that
  identity from the certificate's SAN, such as `spiffe://example.org/orders`.
- Authentication is not permission. An allow-list or a policy has to check the
  identity, because "signed by our CA" admits every workload the CA ever signed.
- Run it with short-lived certificates issued and rotated by machines, not
  people. Short lifetimes stand in for revocation, which works poorly.
- The cost is a private CA to run, certificates on every workload, clocks that
  must agree, and outages when a certificate or the CA expires.

## Why it matters

The old model trusts the network. A firewall guards the edge, and anything
inside may call anything else. Once an attacker is past the perimeter, nothing
stops them moving sideways[^nist-zt]. _Zero trust_ grants no trust because of
network location. NIST's second tenet says that all communication is secured
regardless of location and authenticates its source[^nist-zt]. Google's
BeyondCorp went this way. It makes access depend on device and user credentials
wherever the request comes from[^beyondcorp].

Between services, ordinary TLS does only half of this. The
[TLS handshake](../core-concepts/networking-essentials.md#tls) lets `orders`
check that it reached the real `payments`, but `payments` learns nothing about
who connected. Without more, it falls back on something like a shared API key in
a header. You copy that secret into every caller, and it works for whoever
steals it. mTLS moves the caller's identity into the connection itself, backed
by a key that never leaves the caller.

## How it works

### Certificates and chains

An _X.509 certificate_ binds a public key to names, and a _certificate
authority_ (CA) signs it[^rfc5280]. The fields that matter here:

- **Subject alternative name (SAN).** The identities the certificate is for: a
  DNS name, an IP address, or a URI[^rfc5280]. This is where a certificate names
  a service. The free-text Common Name must not identify one[^rfc9525].
- **Validity.** A `notBefore` and a `notAfter`, and the certificate is valid
  only between them[^rfc5280].
- **Basic constraints.** Whether the key may sign other certificates, that is,
  whether this is a CA[^rfc5280].

A verifier holds a few _trust anchors_ (root CA certificates). It follows the
chain from the leaf through any intermediate CAs up to one of them. For every
certificate on the path it checks the signature, that the validity period
includes the current time, and that it is not revoked[^rfc5280]. It skips the
last check when the certificate itself says that no revocation information
exists, as a short-lived one may[^rfc9608]. For signatures themselves, see
[Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md#digital-signatures).

### The handshake with a client certificate

TLS 1.3 authenticates the client with three more messages, and none of them
costs an extra round trip[^rfc9846]:

1. **CertificateRequest.** The server sends it right after EncryptedExtensions,
   listing the signature algorithms it accepts and, optionally, the CAs it
   trusts[^rfc9846].
2. **Certificate.** The client sends its own chain in its second flight. TLS
   encrypts everything after ServerHello, so the chain does not cross the wire
   in clear[^rfc9846].
3. **CertificateVerify.** The client signs a hash of the handshake so far with
   its private key. This proves that it holds the key and not merely a copy of
   the certificate[^rfc9846]. A signature recorded from an earlier handshake
   does not help a thief, because the hash is different this time.

The server then validates the chain. The client may send no certificate, or one
that does not chain to a trusted CA. The server may then continue with an
unauthenticated client or abort[^rfc9846]. For services, aborting is the point.
Each failure has its alert[^rfc9846]:

- `certificate_required` for no certificate.
- `unknown_ca` for an untrusted chain.
- `certificate_expired` for one that "has expired or is not currently valid".
- `access_denied` when the certificate is valid but access control refuses it.

```figure
name: mtls-handshake
alt:
  A TLS 1.3 message ladder between an orders service and a payments service.
  Mutual mode adds a certificate request and the client's certificate, and each
  injected fault stops the handshake at one of the server's checks with an
  alert.
guide:
  - "**Each arrow** is one handshake message, top to bottom. Braces mean the
    message is encrypted."
  - "**Highlighted arrows** are the three messages mutual TLS adds. In
    server-only mode they are dashed and marked not sent."
  - "**The bottom arrow** is application data, both ways, or the alert the
    server sends when a check fails."
  - "**The check list** runs in order: the client checks the server, then the
    server checks the client. After a FAIL the rest are skipped. Off means
    never asked. Refusing an unlisted SAN could also happen per request."
  - "Try each fault in mutual mode, then switch to server-only TLS and watch
    every fault go unnoticed."
```

_Figure: mTLS adds three messages and four server-side checks. An untrusted CA,
wrong dates, and an unlisted SAN each fail at their own check, with their own
alert. An expired certificate and a slow clock look the same. Without mTLS,
nothing catches any of them._

Choose the fault **server clock 1 h slow**. The caller's certificate is valid
from 11:50 and the time is 12:00, but the server believes that it is 11:00. The
chain passes, the date check fails, and the caller receives
`certificate_expired` for a certificate that is ten minutes old. An engineer who
trusts the alert renews the certificate, and the new one fails too.

### From identity to permission

A valid chain answers "who is this?", not "may they do this?" BeyondCorp's
device certificate identifies the device but "does not single-handedly grant
access privileges"[^beyondcorp]. So the identity from the SAN feeds an
[authorization](./authentication-and-authorization.md#authorization-models)
step, where `payments` admits `orders` and `refunds`, nobody else. Zero trust
asks the same: access per resource, by policy, with least privilege[^nist-zt].
The check can run inside the handshake, which is what the `access_denied` alert
exists for[^rfc9846]. It can also run on each request afterwards, where the
policy can also see the method and path.

### Workload identity with SPIFFE

Certificates need names that every service agrees on. SPIFFE is an open standard
for this _workload identity_. A SPIFFE ID is a URI. It has three parts:
`spiffe://`, a _trust domain_ that names the system that issues identities, and
a path that names the workload. An example is
`spiffe://staging.example.com/payments/web-fe`[^spiffe-id].

The document that carries the ID is an SVID. The X.509 form puts the ID in a URI
SAN and must contain exactly one, so authorization never chooses between two
identities. A validator rejects an SVID whose basic constraints mark it as a
CA[^x509-svid].

Workloads fetch SVIDs from the _Workload API_, typically a local Unix socket. It
asks the workload for no token, because the server can identify the caller from
what the operating system reports about the process[^spiffe-endpoint]. The API
is a stream that pushes a new SVID on rotation and new CA bundles as they
appear. A client that stops listening "may fall out-of-date, potentially
impacting its availability"[^spiffe-api].

### Short-lived certificates and rotation

Certificate rotation replaces a workload's certificate before it expires. If you
do it by hand once a year, it is an outage in waiting. If a machine does it, it
can happen daily. In Linkerd's mesh, a CA in the control plane signs a
certificate for each proxy, bound to the
[pod's](../core-technologies/kubernetes.md#objects-and-desired-state) Kubernetes
service account. The proxy keeps its private key in memory, and the certificate
expires after 24 hours and renews automatically[^linkerd].

The long-lived pieces remain. Linkerd's default trust anchor and issuer
certificate expire after a year. Rotating the trust anchor by hand is, in its
documentation's words, "a non-trivial task"[^linkerd].

### Revocation

Certificate revocation withdraws a certificate before its `notAfter`, for
instance when its key leaks[^rfc5280].

- **CRLs.** The CA publishes a signed list of revoked serial numbers (hourly,
  daily, or weekly), and verifiers fetch a recent one. Revocation is no faster
  than the publishing period[^rfc5280].
- **OCSP.** The verifier asks a responder about one certificate and suspends
  acceptance until it answers[^rfc6960], which puts the responder in the path of
  new connections.

The CA/Browser Forum is cutting public TLS certificates from 398 days to 47 by
March 2029. It calls relying solely on revocation "untenable" and names shorter
lifetimes as the remedy[^cab-sc081]. Inside a company the logic goes further.

A thief copies the key of `orders` at 09:00. With a list published each
midnight, verifiers accept the thief until 00:00 at best. If nobody revoked the
certificate that day, they accept him for longer. A one-day certificate issued
at 02:00 that day stops working at 02:00 the next, and nobody has to notice. It
needs no list, because a stolen one is useless by tomorrow.

### Where mTLS terminates

A TLS session ends at whatever process holds the key, and only that process is
authenticated. The key can sit in three places:

- **In the application.** The identity is first-hand, but every language and
  framework has to get TLS right.
- **In a sidecar proxy.** A [sidecar](../operations/sidecar.md#the-service-mesh)
  beside each instance does mTLS with its peer's sidecar, as Linkerd's proxies
  do[^linkerd]. The application learns the caller only from what its proxy tells
  it.
- **At a gateway or load balancer.** The
  [gateway](../core-technologies/api-gateway.md#the-request-chain) or
  [balancer](./load-balancing.md) authenticates the client and opens its own
  onward connection. The backend sees the gateway, not the client.

```mermaid
flowchart TD
    accTitle: Where a sidecar ends mTLS
    accDescr: The orders app talks plaintext to its sidecar, and the two sidecars run mTLS. The payments sidecar passes the caller's identity to the payments app in a header.
    A[orders app] -->|plaintext inside the pod| B[orders sidecar]
    B -->|mTLS: both certificates checked| C[payments sidecar]
    C -->|plaintext plus identity header| D[payments app]
```

_Figure: The handshake authenticates the two proxies. The application takes its
own proxy's word for who called, so that word must never come from the caller._

The last arrow is the weak one. A compromised `reports` service can send a
request that already carries an identity header naming `orders`. If the payments
sidecar passes that header on instead of replacing it, the app admits the call.

## Trade-offs

**What it costs.** You pay in four places:

- **A CA to run**, with roots and intermediates to protect and replace, and the
  right trust bundle on every workload.
- **Rotation everywhere.** Every process must load new certificates without a
  restart.
- **Clocks.** The verifier's clock decides validity, so
  [clock skew](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise)
  becomes an authentication failure.
- **Debugging.** A failed handshake yields one alert and a closed connection. To
  tell an expired leaf from a missing intermediate, you must read certificates.

**Alternatives.** Firewalls and network policies are cheap but trust location,
which zero trust rejects[^nist-zt]. They make a good second layer. Signed
service tokens at the application layer carry richer claims and survive queues,
but they are
[bearer credentials](../security/oauth-and-openid-connect.md#bearer-or-sender-constrained)
(see
[Authentication and Authorization](./authentication-and-authorization.md#service-to-service)).
Within mTLS itself, a mesh applies it transparently to every service[^linkerd],
at the price of a proxy per instance and a control plane. A library avoids both.
Prefer the mesh when services use several languages, because each language would
need its own library. When they share one language, a library can be enough.

## Failure modes

- **The CA expires.** Every handshake that chains through it fails at once,
  across every service. Linkerd's default trust anchor lasts a year and is
  rotated by hand[^linkerd], so someone has to remember the date.
- **Authentication without authorization.** The server accepts any certificate
  from the company CA, so every workload it ever signed, including a compromised
  batch job, can call `payments`. Every handshake succeeds, so nothing looks
  wrong until someone abuses it.
- **Trusting a header after the proxy.** If the proxy forwards an identity
  header that the client supplied instead of replacing it, the client names
  itself. Envoy's `x-forwarded-client-cert` carries the client's subject, URI
  SAN, and hash, and Envoy sanitizes it unless you configure it
  otherwise[^envoy-xfcc].
- **Rotation that does not reload.** Something renews the file on disk, but the
  process read it once at startup and presents the old certificate until it
  expires. The Workload API pushes each rotation to a listening
  workload[^spiffe-api].
- **Name mismatch.** The client dials a name that the server's SAN does not
  list, such as a new DNS alias or a raw IP. An automated client should refuse
  with a bad-certificate error[^rfc9525]. Fix the certificate and never disable
  the check.
- **Optional mTLS.** A server that also accepts plaintext lets callers skip the
  certificate. Linkerd accepts plaintext from unmeshed sources by default until
  a policy forbids it[^linkerd].
- **mTLS mistaken for user authorization.** The certificate says the caller is
  `orders`, not which customer `orders` acts for. That needs its own credential.

## In practice

- **Linkerd** applies mTLS to all TCP traffic between meshed pods, with 24-hour
  certificates bound to service accounts[^linkerd].
- **SPIFFE** defines one identity format for services across heterogeneous
  environments and organizational boundaries[^x509-svid].

## Worked example

**The situation.** An internal platform runs 30 services, 8 instances each, so
240 workloads in all. They share one network, with plaintext HTTP and a shared
API key. `payments` must accept calls only from `orders` and `refunds`. These
are givens of the exercise, not a real system. The plan is mTLS through a
sidecar mesh, with SPIFFE IDs in trust domain `example.org`.

**Step 1 — Name every workload.** Each service gets one SPIFFE ID, such as
`spiffe://example.org/orders`, as the single URI SAN of its
certificate[^x509-svid]. Its replicas share it.

**Step 2 — Choose the lifetime.** Certificates live 24 hours, as in Linkerd's
default[^linkerd], and renew at half-life, every 12 hours. That is 2 signings
per workload per day, 480 in total, or one every 3 minutes on average. With
one-year certificates, a stolen key works until someone notices and a CRL
carries the news. If nobody notices, that is up to a year. A 24-hour certificate
caps it at a day, with no list to publish.

**Step 3 — Write the allow-list.** `payments` admits
`spiffe://example.org/orders` and `spiffe://example.org/refunds`. `reports`
holds a genuine certificate from the same CA, and `payments` still refuses it.
This is the "SAN not on the allow-list" fault in the figure above.

**Step 4 — Check the clocks.** Say the issuer backdates `notBefore` by 5 minutes
to absorb small skew. A node whose clock runs an hour slow sees any certificate
issued in the last 55 minutes as not yet valid. Renewals spread over the 12-hour
cycle, so about 55/720 of workloads hold such a certificate at any moment. That
is 240 × 55 / 720 ≈ 18 workloads that cannot call into that node. The node
cannot call them either, because a client checks the server's dates against its
own clock[^rfc5280]. Alert on clock offset, not on the handshake errors it
causes.

**Step 5 — Plan the root's replacement.** The trust anchor outlives every leaf,
so its expiry can stop all 240 workloads at once. A verifier must trust a CA
before it sees certificates from it, so the order is fixed. The Workload API's
stream delivers each new bundle[^spiffe-api]:

```mermaid
flowchart TD
    accTitle: Replacing the root CA without an outage
    accDescr: Add the new root to every trust bundle and wait for every workload to load it. Issue from the new root, wait one certificate lifetime, then remove the old root.
    A[Add new root to every trust bundle] --> B[Wait until all 240 workloads trust both]
    B --> C[Issue new certificates from the new root]
    C --> D[Wait 24 hours for old leaves to expire]
    D --> E[Remove the old root from bundles]
```

_Figure: Trust before you issue, and stop trusting only after the last old
certificate expires. Issuing early, or removing the old root early, breaks
handshakes._

If the CA switches roots while 20 workloads still hold the old bundle, those 20
answer every renewed caller with `unknown_ca`.

**The result.** Every call into `payments` authenticates as one of two SPIFFE
IDs, with certificates that renew 480 times a day and need no revocation
service. mTLS did not solve two things. It proves that `orders` called, not
which customer it acts for, so per-user authorization needs its own token. And a
compromised `orders` instance keeps a valid identity until someone stops it.

## In an interview

**Bring it up when** services call each other across a shared network and the
design must say who may call whom. Think of payments, internal admin APIs, or
any "zero trust" requirement.

**Say it in one breath:** "Service-to-service calls use mTLS with short-lived
certificates from an internal CA, issued automatically through the mesh. Each
service authorizes callers by the SPIFFE ID in the certificate, not by network
location."

**Then name the cost you are accepting:** a CA and a rotation system that must
never lapse, and clocks that must agree. Handshake failures are also harder to
debug than a 401.

**Expect these follow-ups:**

- How is a compromised certificate revoked?
- Where does mTLS terminate, and how does the application learn the caller?
- How does this relate to end-user authentication with tokens?
- What happens when the root CA expires, and how do you replace it?

## Self-check

<details>
<summary>A caller presents a valid, unexpired certificate from your own CA and is still refused. Which check failed, and why is that right?</summary>

Authorization, because its SAN is not on the allow-list. Authentication only
proved who it is. If you accepted every certificate the CA signed, any workload,
including a compromised one, could call any service.

</details>

<details>
<summary>Why can a 24-hour certificate lifetime stand in for CRLs or OCSP inside a company?</summary>

Revocation needs a list or responder that every verifier can reach, and it is no
faster than its publishing period. A one-day certificate limits a stolen key to
a day with no extra infrastructure, and machines renew it anyway.

</details>

<details>
<summary>A sidecar terminates mTLS and passes the caller's identity in a header. What must be true for the application to trust it?</summary>

The proxy strips any copy the client sent and writes its own from the verified
certificate, and the application accepts traffic only from its proxy. Otherwise
a caller can name itself.

</details>

<details>
<summary>One node's clock runs an hour slow. Which connections fail, and with what alert?</summary>

Connections fail in both directions when the CA issued the other side's
certificate in the last hour, less any backdating. The node checks its callers
and the servers it calls against the same slow clock. It sees their `notBefore`
in the future and sends `certificate_expired`, which covers "not currently
valid". Older certificates still work, so the failure looks random.

</details>

## Related

- [Networking Essentials](../core-concepts/networking-essentials.md#tls) — the
  one-way TLS handshake that mTLS extends.
- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md) — the
  keys and signatures certificates rest on.
- [Authentication and Authorization](./authentication-and-authorization.md) —
  end-user identity and tokens, which mTLS does not replace.
- [API Gateway](../core-technologies/api-gateway.md) — where edge TLS ends.
- [Sidecar Pattern](../operations/sidecar.md) — the proxy that runs mTLS.
- [Load Balancing](./load-balancing.md) — balancers that terminate TLS.
- [Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md) —
  why clock skew becomes certificate failures.

## Sources

[^rfc9846]:
    Rescorla. "The Transport Layer Security (TLS) Protocol Version 1.3." RFC
    9846, IETF, 2026. <https://www.rfc-editor.org/rfc/rfc9846>

[^rfc5280]:
    Cooper, Santesson, Farrell, Boeyen, Housley, Polk. "Internet X.509 Public
    Key Infrastructure Certificate and Certificate Revocation List (CRL)
    Profile." RFC 5280, IETF, 2008. <https://www.rfc-editor.org/rfc/rfc5280>

[^rfc9608]:
    Housley, Okubo, Mandel. "No Revocation Available for X.509 Public Key
    Certificates." RFC 9608, IETF, 2024.
    <https://www.rfc-editor.org/rfc/rfc9608>

[^rfc6960]:
    Santesson, Myers, Ankney, Malpani, Galperin, Adams. "X.509 Internet Public
    Key Infrastructure Online Certificate Status Protocol — OCSP." RFC 6960,
    IETF, 2013. <https://www.rfc-editor.org/rfc/rfc6960>

[^rfc9525]:
    Saint-Andre, Salz. "Service Identity in TLS." RFC 9525, IETF, 2023.
    <https://www.rfc-editor.org/rfc/rfc9525>

[^nist-zt]:
    Rose, Borchert, Mitchell, Connelly. "Zero Trust Architecture." NIST Special
    Publication 800-207, 2020. <https://doi.org/10.6028/NIST.SP.800-207>

[^beyondcorp]:
    Ward, Beyer. "BeyondCorp: A New Approach to Enterprise Security." ;login:
    vol. 39, no. 6, USENIX, 2014.
    <https://www.usenix.org/system/files/login/articles/login_dec14_02_ward.pdf>

[^spiffe-id]:
    SPIFFE Project. "The SPIFFE Identity and Verifiable Identity Document."
    SPIFFE standards.
    <https://github.com/spiffe/spiffe/blob/main/standards/SPIFFE-ID.md>

[^x509-svid]:
    SPIFFE Project. "The X.509 SPIFFE Verifiable Identity Document." SPIFFE
    standards.
    <https://github.com/spiffe/spiffe/blob/main/standards/X509-SVID.md>

[^spiffe-api]:
    SPIFFE Project. "The SPIFFE Workload API." SPIFFE standards.
    <https://github.com/spiffe/spiffe/blob/main/standards/SPIFFE_Workload_API.md>

[^spiffe-endpoint]:
    SPIFFE Project. "The SPIFFE Workload Endpoint." SPIFFE standards.
    <https://github.com/spiffe/spiffe/blob/main/standards/SPIFFE_Workload_Endpoint.md>

[^linkerd]:
    Linkerd Authors. "Automatic mTLS." Linkerd documentation (edge).
    <https://linkerd.io/2-edge/features/automatic-mtls/>

[^envoy-xfcc]:
    Envoy Project. "HTTP header manipulation: x-forwarded-client-cert." Envoy
    documentation.
    <https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-client-cert>

[^cab-sc081]:
    CA/Browser Forum. "Ballot SC081v3: Introduce Schedule of Reducing Validity
    and Data Reuse Periods." 2025.
    <https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/>
