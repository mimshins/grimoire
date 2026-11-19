---
title: mTLS
summary:
  Mutual TLS — both ends of a connection present certificates, so a service
  knows which service is calling before it reads a single request.
type: concept
status: draft
tags: [security, networking, zero-trust]
last-verified: 2026-11-19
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
  client to the server: the server asks for a certificate, and the client sends
  one and signs the handshake with its key.
- The server ends the handshake knowing _which service_ called — an identity
  read from the certificate's SAN, such as `spiffe://example.org/orders`.
- Authentication is not permission. The identity has to meet an allow-list or a
  policy; "signed by our CA" admits every workload the CA ever signed.
- Run it with short-lived certificates issued and rotated by machines, not
  people. Short lifetimes stand in for revocation, which works poorly.
- The cost is a private CA to run, certificates on every workload, clocks that
  must agree, and outages when a certificate or the CA expires.

## Why it matters

The old model trusts the network: a firewall guards the edge, and anything
inside may call anything else. Once an attacker is past the perimeter, nothing
stops them moving sideways[^nist-zt]. _Zero trust_ grants no trust because of
network location: NIST's second tenet is that all communication is secured
regardless of location and authenticates its source[^nist-zt]. Google's
BeyondCorp went this way, making access depend on device and user credentials
wherever the request comes from[^beyondcorp].

Between services, ordinary TLS does only half of this. The
[TLS handshake](../core-concepts/networking-essentials.md#tls) lets `orders`
check that it reached the real `payments`, but `payments` learns nothing about
who connected. Without more, it falls back on something like a shared API key in
a header: a secret copied into every caller that works for whoever steals it.
mTLS moves the caller's identity into the connection itself, backed by a key
that never leaves the caller.

## How it works

### Certificates and chains

An _X.509 certificate_ binds a public key to names, and is signed by a
_certificate authority_ (CA)[^rfc5280]. The fields that matter here:

- **Subject alternative name (SAN).** The identities the certificate is for: a
  DNS name, an IP address, or a URI[^rfc5280]. Services are named here, not in
  the free-text Common Name, which must not identify a service[^rfc9525].
- **Validity.** A `notBefore` and a `notAfter`; the certificate is valid only
  between them[^rfc5280].
- **Basic constraints.** Whether the key may sign other certificates — whether
  this is a CA[^rfc5280].

A verifier holds a few _trust anchors_ (root CA certificates) and follows the
chain from the leaf through any intermediate CAs up to one of them. For every
certificate on the path it checks the signature, that the validity period
includes the current time, and that it is not revoked[^rfc5280]. Signatures
themselves belong to
[Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md#digital-signatures).

### The handshake with a client certificate

TLS 1.3 authenticates the client with three more messages, and none of them
costs an extra round trip[^rfc8446]:

1. **CertificateRequest.** The server sends it right after EncryptedExtensions,
   listing the signature algorithms it accepts and, optionally, the CAs it
   trusts[^rfc8446].
2. **Certificate.** The client sends its own chain in its second flight.
   Everything after ServerHello is encrypted, so the chain does not cross the
   wire in clear[^rfc8446].
3. **CertificateVerify.** The client signs a hash of the handshake so far with
   its private key, proving it holds the key and not merely a copy of the
   certificate[^rfc8446].

The server then validates the chain. If the client sent no certificate, or one
that does not chain to a trusted CA, the server may continue with an
unauthenticated client or abort[^rfc8446]; for services, aborting is the point.
Each failure has its alert: `certificate_required` for none, `unknown_ca` for an
untrusted chain, `certificate_expired` for one that "has expired or is not
currently valid", and `access_denied` when the certificate is valid but access
control refuses it[^rfc8446].

```figure
name: mtls-handshake
alt:
  A TLS 1.3 message ladder between an orders service and a payments service.
  Mutual mode adds a certificate request and the client's certificate, and each
  injected fault stops the handshake at a different check with its own alert.
guide:
  - "**Each arrow** is one handshake message, top to bottom. Braces mean the
    message is encrypted."
  - "**Highlighted arrows** are the three messages mutual TLS adds. In
    server-only mode they are dashed and marked not sent."
  - "**The bottom arrow** is application data, both ways, or the alert the
    server sends when a check fails."
  - "**The check list** runs in order: the client checks the server, then the
    server checks the client. After a FAIL the rest are skipped; off means
    never asked. Refusing an unlisted SAN could also happen per request."
  - "Try each fault in mutual mode, then switch to server-only TLS and watch
    every fault go unnoticed."
```

_Figure: mTLS adds three messages and four server-side checks. Each
misconfiguration fails at a different check, with its own alert — and without
mTLS none of them is caught._

### From identity to permission

A valid chain answers "who is this?", not "may they do this?" BeyondCorp's
device certificate identifies the device but "does not single-handedly grant
access privileges"[^beyondcorp]. So the identity from the SAN feeds an
[authorization](./authentication-and-authorization.md#authorization-models)
step: `payments` admits `orders` and `refunds`, nobody else. Zero trust asks the
same — access per resource, by policy, with least privilege[^nist-zt]. The check
can run inside the handshake, which the `access_denied` alert exists
for[^rfc8446], or on each request afterwards, where the policy can also see the
method and path.

### Workload identity with SPIFFE

Certificates need names every service agrees on. SPIFFE is an open standard for
this _workload identity_. A SPIFFE ID is a URI: `spiffe://`, a _trust domain_
naming the system that issues identities, and a path naming the workload, such
as `spiffe://staging.example.com/payments/web-fe`[^spiffe-id]. The document that
carries it is an SVID. The X.509 form puts the ID in a URI SAN and must contain
exactly one, so authorization never chooses between two identities; a validator
rejects an SVID whose basic constraints mark it as a CA[^x509-svid].

Workloads fetch SVIDs from the _Workload API_, typically a local Unix socket. It
asks the workload for no token; the server can identify the caller from what the
operating system reports about the process[^spiffe-api]. The API is a stream: it
pushes a new SVID on rotation and new CA bundles as they appear, and a client
that stops listening "may fall out-of-date, potentially impacting its
availability"[^spiffe-api].

### Short-lived certificates and rotation

Certificate rotation replaces a workload's certificate before it expires. Done
by hand once a year it is an outage in waiting; done by machine it can be daily.
In Linkerd's mesh, a CA in the control plane signs a certificate for each proxy,
bound to the pod's Kubernetes service account; the proxy keeps its private key
in memory, and the certificate expires after 24 hours and is renewed
automatically[^linkerd]. The long-lived pieces remain: Linkerd's default trust
anchor and issuer certificate expire after a year, and rotating the trust anchor
by hand is, in its documentation's words, "a non-trivial task"[^linkerd].

### Revocation

Certificate revocation withdraws a certificate before its `notAfter`, for
instance when its key leaks[^rfc5280].

- **CRLs.** The CA publishes a signed list of revoked serial numbers — hourly,
  daily, or weekly — and verifiers fetch a recent one. Revocation is no faster
  than the publishing period[^rfc5280].
- **OCSP.** The verifier asks a responder about one certificate and suspends
  acceptance until it answers[^rfc6960], which puts the responder in the path of
  new connections.

The CA/Browser Forum, cutting public TLS certificates from 398 days to 47 by
March 2029, calls relying solely on revocation "untenable" and shorter lifetimes
the remedy[^cab-sc081]. Inside a company the logic goes further: a certificate
that expires in a day needs no list, because a stolen one is useless by
tomorrow.

### Where mTLS terminates

A TLS session ends at whatever process holds the key, and only that process is
authenticated.

- **In the application.** The identity is first-hand, but every language and
  framework has to get TLS right.
- **In a sidecar proxy.** A [sidecar](../operations/sidecar.md#the-service-mesh)
  beside each instance does mTLS with its peer's sidecar, as Linkerd's proxies
  do[^linkerd]. The application learns the caller only from what its proxy tells
  it.
- **At a gateway or load balancer.** The
  [gateway](../core-technologies/api-gateway.md#the-request-chain) or
  [balancer](./load-balancing.md) authenticates the client and opens its own
  onward connection; the backend sees the gateway, not the client.

```mermaid
flowchart TD
    accTitle: Where a sidecar ends mTLS
    accDescr: The orders app talks plaintext to its sidecar, the two sidecars run mTLS, and the payments sidecar passes the caller's identity to the payments app in a header.
    A[orders app] -->|plaintext inside the pod| B[orders sidecar]
    B -->|mTLS: both certificates checked| C[payments sidecar]
    C -->|plaintext plus identity header| D[payments app]
```

_Figure: The handshake authenticates the two proxies. The application takes its
own proxy's word for who called — so that word must never come from the caller._

## Trade-offs

**What it costs.** A CA to run, with roots and intermediates to protect and
replace and the right trust bundle on every workload. Rotation everywhere: every
process must load new certificates without a restart. Clocks: validity is judged
by the verifier's clock, so
[clock skew](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise)
becomes an authentication failure. And debugging: a failed handshake yields one
alert and a closed connection, and telling an expired leaf from a missing
intermediate means reading certificates.

**Alternatives.** Firewalls and network policies are cheap but trust location,
which zero trust rejects[^nist-zt]; they make a good second layer. Signed
service tokens at the application layer carry richer claims and survive queues,
but are bearer credentials — see
[Authentication and Authorization](./authentication-and-authorization.md#service-to-service).
And within mTLS, a mesh applies it transparently to every service[^linkerd] at
the price of a proxy per instance and a control plane; a library avoids both.

## Failure modes

- **The CA expires.** Every handshake that chains through it fails at once,
  across every service. Linkerd's default trust anchor lasts a year and is
  rotated by hand[^linkerd] — a date someone has to remember.
- **Authentication without authorization.** The server accepts any certificate
  from the company CA, so every workload it ever signed, including a compromised
  batch job, can call `payments`.
- **Trusting a header after the proxy.** If the proxy forwards an identity
  header the client supplied instead of replacing it, the client names itself.
  Envoy's `x-forwarded-client-cert` carries the client's subject, URI SAN, and
  hash, and is sanitized unless configured otherwise[^envoy-xfcc].
- **Rotation that does not reload.** The file on disk is renewed, but the
  process read it once at startup and presents the old certificate until it
  expires. The Workload API pushes each rotation to a listening
  workload[^spiffe-api].
- **Name mismatch.** The client dials a name the server's SAN does not list — a
  new DNS alias, a raw IP — and an automated client should refuse with a
  bad-certificate error[^rfc9525]. Fix the certificate; never disable the check.
- **Optional mTLS.** A server that also accepts plaintext lets callers skip the
  certificate. Linkerd accepts plaintext from unmeshed sources by default until
  a policy forbids it[^linkerd].
- **mTLS mistaken for user authorization.** The certificate says the caller is
  `orders`, not which customer `orders` acts for; that needs its own credential.

## In practice

- **Linkerd** applies mTLS to all TCP traffic between meshed pods, with 24-hour
  certificates bound to service accounts[^linkerd].
- **SPIFFE** defines one identity format for services across heterogeneous
  environments and organizational boundaries[^x509-svid].

## Worked example

**The situation.** An internal platform runs 30 services, 8 instances each — 240
workloads — on one network, with plaintext HTTP and a shared API key. `payments`
must accept calls only from `orders` and `refunds`. These are givens of the
exercise, not a real system. The plan: mTLS through a sidecar mesh, with SPIFFE
IDs in trust domain `example.org`.

**Step 1 — Name every workload.** Each service gets one SPIFFE ID, such as
`spiffe://example.org/orders`, as the single URI SAN of its
certificate[^x509-svid]; its replicas share it.

**Step 2 — Choose the lifetime.** Certificates live 24 hours, as in Linkerd's
default[^linkerd], and renew at half-life, every 12 hours: 2 signings per
workload per day, 480 in total, one every 3 minutes on average. With one-year
certificates, a stolen key works until someone notices and a CRL carries the
news — up to a year if nobody notices. A 24-hour certificate caps that at a day,
with no list to publish.

**Step 3 — Write the allow-list.** `payments` admits
`spiffe://example.org/orders` and `spiffe://example.org/refunds`. `reports`
holds a genuine certificate from the same CA and is refused — the "SAN not on
the allow-list" fault in the figure above.

**Step 4 — Check the clocks.** Say the issuer backdates `notBefore` by 5 minutes
to absorb small skew. A node whose clock runs an hour slow sees any certificate
issued in the last 55 minutes as not yet valid. Renewals are spread over the
12-hour cycle, so about 55/720 of workloads hold such a certificate at any
moment: 240 × 55 / 720 ≈ 18 workloads that cannot call into that node. Alert on
clock offset, not on the handshake errors it causes.

**Step 5 — Plan the root's replacement.** The trust anchor outlives every leaf,
so its expiry can stop all 240 workloads at once. A verifier must trust a CA
before it sees certificates from it, so the order is fixed, and the Workload
API's stream delivers each new bundle[^spiffe-api]:

```mermaid
flowchart TD
    accTitle: Replacing the root CA without an outage
    accDescr: Add the new root to every trust bundle, wait for every workload to load it, issue from the new root, wait one certificate lifetime, then remove the old root.
    A[Add new root to every trust bundle] --> B[Wait until all 240 workloads trust both]
    B --> C[Issue new certificates from the new root]
    C --> D[Wait 24 hours for old leaves to expire]
    D --> E[Remove the old root from bundles]
```

_Figure: Trust before you issue, and stop trusting only after the last old
certificate has expired. Issuing early, or removing the old root early, breaks
handshakes._

**The result.** Every call into `payments` is authenticated as one of two SPIFFE
IDs, with certificates that renew 480 times a day and need no revocation
service. What mTLS did not solve: it proves that `orders` called, not which
customer it acts for, so per-user authorization needs its own token; and a
compromised `orders` instance keeps a valid identity until it is stopped.

## In an interview

**Bring it up when** services call each other across a shared network and the
design must say who may call whom — payments, internal admin APIs, or any "zero
trust" requirement.

**Say it in one breath:** "Service-to-service calls use mTLS with short-lived
certificates from an internal CA, issued automatically through the mesh, and
each service authorizes callers by the SPIFFE ID in the certificate, not by
network location."

**Then name the cost you are accepting:** a CA and a rotation system that must
never lapse, clocks that must agree, and handshake failures that are harder to
debug than a 401.

**Expect these follow-ups:**

- How is a compromised certificate revoked?
- Where does mTLS terminate, and how does the application learn the caller?
- How does this relate to end-user authentication with tokens?
- What happens when the root CA expires, and how do you replace it?

## Self-check

<details>
<summary>A caller presents a valid, unexpired certificate from your own CA and is still refused. Which check failed, and why is that right?</summary>

Authorization: its SAN is not on the allow-list. Authentication only proved who
it is; accepting every certificate the CA signed would let any workload,
including a compromised one, call any service.

</details>

<details>
<summary>Why can a 24-hour certificate lifetime stand in for CRLs or OCSP inside a company?</summary>

Revocation needs a list or responder every verifier can reach, and is no faster
than its publishing period. A one-day certificate limits a stolen key to a day
with no extra infrastructure, and renewal is automated anyway.

</details>

<details>
<summary>A sidecar terminates mTLS and passes the caller's identity in a header. What must be true for the application to trust it?</summary>

The proxy strips any copy the client sent and writes its own from the verified
certificate, and the application accepts traffic only from its proxy. Otherwise
a caller can name itself.

</details>

<details>
<summary>One node's clock runs an hour slow. Which connections fail, and with what alert?</summary>

Connections into that node from callers whose certificates were issued in the
last hour, less any backdating: it sees their `notBefore` in the future and
sends `certificate_expired`, which covers "not currently valid". Older
certificates still work, so the failure looks random.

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

[^rfc8446]:
    Rescorla. "The Transport Layer Security (TLS) Protocol Version 1.3." RFC
    8446, IETF, 2018. <https://www.rfc-editor.org/rfc/rfc8446>

[^rfc5280]:
    Cooper, Santesson, Farrell, Boeyen, Housley, Polk. "Internet X.509 Public
    Key Infrastructure Certificate and Certificate Revocation List (CRL)
    Profile." RFC 5280, IETF, 2008. <https://www.rfc-editor.org/rfc/rfc5280>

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
