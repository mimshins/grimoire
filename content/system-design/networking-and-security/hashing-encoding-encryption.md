---
title: Hashing, Encoding, and Encryption
summary:
  Three transformations that are easy to confuse, told apart by two questions —
  can the output be turned back, and does turning it back need a secret?
type: concept
status: draft
tags: [security, cryptography, hashing]
last-verified: 2026-11-19
aliases: [encoding vs encryption, hashing vs encryption]
terms:
  Encoding: "#encoding"
  Base64: "#encoding"
  Cryptographic hash function: "#cryptographic-hash-functions"
  Collision resistance: "#cryptographic-hash-functions"
  HMAC: "#hmac"
  Password hashing: "#password-hashing"
  Salt: "#password-hashing"
  Symmetric encryption: "#symmetric-encryption"
  Authenticated encryption: "#symmetric-encryption"
  Asymmetric encryption: "#asymmetric-and-hybrid-encryption"
  Hybrid encryption: "#asymmetric-and-hybrid-encryption"
  Digital signature: "#digital-signatures"
  Envelope encryption: "#key-management"
---

# Hashing, Encoding, and Encryption

## TL;DR

- **Encoding** (Base64, hex, UTF-8) changes how bytes are written down. Anyone
  can undo it. It is for transport, never for secrecy.
- **Hashing** maps any input to a fixed-size digest and cannot be undone. Add a
  secret key and it becomes an **HMAC**, which proves a message was not forged.
- **Encryption** can be undone, but only with the key. Use authenticated
  encryption such as AES-GCM, so tampered ciphertext is refused.
- Passwords need a slow, salted, memory-hard **password hash** such as Argon2id;
  a plain SHA-256 of a password is cheap to guess.
- Choose by asking: do I need it back, and may only key holders get it?

## Why it matters

The three words get swapped in design documents and code, and each swap is a
specific bug. An API token stored "encrypted" in Base64 is readable by anyone:
the standard says base encoding gives no confidentiality[^rfc4648]. Passwords
"encrypted" with a key on the same server come back in full for whoever steals
both; passwords should be hashed, not encrypted[^owasp]. An export with emails
"anonymized" by SHA-256 can be joined back to people by anyone who hashes a list
of addresses.

Each mistake asks whether the output _looks_ scrambled instead of who can turn
it back.

## How it works

### Two questions

Ask **can the output be turned back**, and **does that need a secret**?

```mermaid
flowchart TD
    accTitle: Choosing between encoding, hashing, and encryption
    accDescr: If you need the original back and outsiders must not read it, encrypt; if they may, encode. If you never need it back, hash, with a password hash for passwords and an HMAC when forgery matters.
    Q1{"Need it back?"}
    Q1 -->|yes| Q2{"Keep it secret?"}
    Q2 -->|no| ENC["Encode: Base64"]
    Q2 -->|yes| CRY["Encrypt: AES-GCM"]
    Q1 -->|no| Q3{"A password?"}
    Q3 -->|yes| PW["Argon2id"]
    Q3 -->|no| H["SHA-256, or HMAC against forgery"]
```

_Figure: The choice follows from what you need back and who may have it — never
from how scrambled the output looks._

### Encoding

_Encoding_ rewrites bytes in another alphabet so they survive a channel that
carries only text. **Base64** writes each 3 bytes as 4 characters from a
64-character alphabet, so output is a third larger than input[^rfc4648].
**Base64url** replaces `+` and `/`, which mean something in URLs and file names,
with `-` and `_`, and the standard says not to treat it as plain
Base64[^rfc4648]. **Hex** (Base16) writes each byte as 2 characters[^rfc4648].
Percent-encoding and UTF-8 belong to the same family: rules for writing data
down, with no key anywhere. Base encoding "visually hides" a password but
provides no confidentiality[^rfc4648].

### Cryptographic hash functions

A _hash function_ maps an input of any length to a fixed-length _digest_; the
lost information means there is no inverse[^fips202]. Hash tables,
[consistent hashing](../core-concepts/consistent-hashing.md), and
[Bloom filters](../data-and-storage/probabilistic-data-structures.md) use fast
_non-cryptographic_ hashes, which only need an even spread.

A _cryptographic hash function_ adds guarantees against an attacker[^fips202]:

- **Preimage resistance:** given a digest, finding an input for it is
  infeasible.
- **Second-preimage resistance:** given an input, finding another with the same
  digest is infeasible.
- **Collision resistance:** finding _any_ two inputs with one digest is
  infeasible.

**SHA-256** has a 256-bit digest[^fips1804]. A birthday search finds collisions
in about 2^(n/2) tries for an n-bit digest[^shattered], so SHA-256 gives 128
bits of collision resistance and 256 of preimage resistance[^fips202]. **SHA-3**
is a separate design with the same sizes, at least as resistant, and also built
to resist length-extension attacks[^fips202].

A hash is retired once collisions are practical. MD5 collisions were shown
in 2004. In 2017 SHAttered produced two different PDF files with one SHA-1
digest, at about 2^63 SHA-1 computations — 6,500 CPU-years and 100 GPU-years,
still over 100,000 times faster than brute force — six years after NIST
deprecated SHA-1, while it was still used in certificate signatures and
Git[^shattered].

Anyone can hash any message, so a plain hash cannot prove who made it.
[Checksums](./checksums.md#fast-hashes-and-cryptographic-hashes) catch
accidents; catching tampering needs a key.

### HMAC

**HMAC** turns a hash into a _message authentication code_, a tag only holders
of a shared key can compute: `H(K ⊕ opad, H(K ⊕ ipad, message))`, with any
iterated cryptographic hash[^rfc2104]. Its output is the hash's length — 32
bytes for HMAC-SHA-256[^rfc2104]. The receiver recomputes the tag and compares;
without the key, a changed message cannot get a matching tag. The comparison
must not stop at the first differing byte, or its timing leaks information, so
use the library's constant-time compare[^pyhmac].

### Password hashing

Passwords have little entropy, so an attacker does not invert the hash: they
hash likely guesses — leaked lists, dictionaries, brute force — and compare.
GPUs and rented servers make that cheap when the hash is fast[^owasp]. MD5 and
SHA-1 were designed to be fast[^owasp]; SHA-256 is from the same
family[^shattered]. A _password hash_ fights back three ways:

- **A salt**, a unique random value per user stored beside the hash. Without it,
  one hashed guess is checked against every account at once; with it, each guess
  must be hashed again per user[^owasp].
- **A tunable work factor**, so each guess is expensive for the attacker yet
  affordable for one login[^owasp].
- **Memory hardness.** **Argon2** (RFC 9106) fills a configurable amount of
  memory per computation[^rfc9106], which makes guessing on GPUs
  expensive[^owasp]. **Argon2id** is the variant every implementation must
  support[^rfc9106].

OWASP's minimums: Argon2id with 19 MiB, 2 iterations, parallelism 1; else scrypt
with cost 2^17, block size 8, parallelism 1; bcrypt only for legacy systems,
with work factor 10 or more and a 72-byte input limit[^owasp].

### Symmetric encryption

_Symmetric encryption_ uses one key both ways. **AES-GCM** runs AES in counter
mode for secrecy and adds a tag over the ciphertext and any _associated data_ —
context that is authenticated but not encrypted. That makes it _authenticated
encryption_: decryption returns the plaintext or FAIL, nothing else. Each call
takes a key, a _nonce_ (NIST's IV, recommended at 96 bits), and the plaintext;
the ciphertext is as long as the plaintext, and the tag adds up to 128
bits[^sp80038d].

The tag matters: counter-mode ciphertext is _malleable_ — flipping a ciphertext
bit flips the same plaintext bit, so an attacker who knows part of a message can
rewrite it without the key[^sp80038d].

```figure
name: three-transforms
alt:
  One input transformed three ways — Base64 decodes without a key, the SHA-256
  digest has no way back, and AES-256-GCM decrypts only with the key and
  refuses a tampered ciphertext.
guide:
  - "**Each lane** is one transformation; the label beside its colored square
    says whether, and with what, its output can be turned back."
  - "**The flip** row counts how much that output changed after one input bit
    flipped."
  - "**A red outline and REFUSED** mean decryption rejected the ciphertext: the
    tag did not match, so no plaintext came out."
  - "Try flipping the input bit and compare the three counts; then tamper with
    the ciphertext and watch the last lane refuse."
```

_Figure: Encoding hides nothing, a hash cannot be reversed, and authenticated
encryption reverses only for the key holder. Cipher bits move one-for-one with
the input; only the tag catches a change._

### Asymmetric and hybrid encryption

_Asymmetric encryption_ uses a key pair: anyone with the public key can encrypt,
only the private-key holder can decrypt. RSA and elliptic curves are the common
families, and they also provide signatures[^fips1865]. Symmetric algorithms are
faster with smaller ciphertexts; public-key algorithms separate roles and ease
key management[^kms]. So real systems use _hybrid encryption_: the public-key
step protects a fresh symmetric key, which carries the data[^kms]. The
[TLS handshake](../core-concepts/networking-essentials.md#tls) agrees on keys
this way before switching to symmetric encryption;
[mTLS](./mtls.md#the-handshake-with-a-client-certificate) adds certificates on
both sides.

### Digital signatures

A _digital signature_ is the public-key counterpart of a MAC: signed with a
private key, verified with the public one. It detects modification and
authenticates the signer, and because only the signer holds the key, a third
party can confirm who signed — non-repudiation, which an HMAC's shared key
cannot give. FIPS 186-5 standardizes RSA, ECDSA, and EdDSA[^fips1865]; signed
tokens belong to
[authentication](./authentication-and-authorization.md#sessions-and-self-contained-tokens).

### Key management

Encryption moves the secret from the data to the key. _Envelope encryption_
encrypts data with a _data key_ and encrypts that key under another; the wrapped
data key can sit beside the ciphertext[^kms]. The top key stays in a key
management service: AWS KMS keeps it in hardware security modules, and every use
is an API call. Moving data under a new key then means re-encrypting small data
keys, not the data[^kms]. **Rotation** replaces key material on a schedule —
yearly by default in AWS KMS — and old ciphertexts still decrypt because the
earlier material is kept; it does not re-encrypt data, rotate issued data keys,
or repair a compromised one[^kms-rotate].

## Trade-offs

| Operation                | Reversible?       | Needs a key?       | Output size                     | Use                                   | A common misuse                       |
| ------------------------ | ----------------- | ------------------ | ------------------------------- | ------------------------------------- | ------------------------------------- |
| Encoding (Base64)        | Yes, by anyone    | No                 | 4 characters per 3 bytes        | Bytes in text: JSON, URLs, headers    | Treated as hiding a secret            |
| Hash (SHA-256)           | No                | No                 | 32 bytes                        | Content addresses, fingerprints       | "Anonymizing" emails or phone numbers |
| HMAC (HMAC-SHA-256)      | No                | Yes, shared secret | 32 bytes                        | Signing webhooks and API requests     | Compared with `==`, leaking timing    |
| Password hash (Argon2id) | No                | No; per-user salt  | Chosen; 32 bytes[^rfc9106]      | Storing passwords                     | Replaced by fast SHA-256 "for speed"  |
| Symmetric (AES-GCM)      | Yes, with the key | Yes, shared secret | Plaintext + 16-byte tag + nonce | Data at rest and in transit           | Reusing a nonce under one key         |
| Asymmetric (RSA, ECC)    | Yes, private key  | Key pair           | Fixed by the key                | Wrapping or agreeing keys; signatures | Encrypting bulk data directly         |

- **Encrypt or hash.** A value you must use later — a token you send to a third
  party — must be encrypted. A value you only check — a password, a token
  presented to you — should be hashed.
- **HMAC or signature.** HMAC is simpler, but every verifier can also sign. Use
  a signature when verifiers must not be able to forge.
- **Checksum or MAC.** A [checksum](./checksums.md) catches accidents; a MAC or
  authenticated encryption also catches intent[^sp80038d]. Neither is
  [compression](./compression.md): Base64 makes data bigger.

## Failure modes

- **Base64 treated as protection.** The secret leaks wherever the string is
  logged, and decodes in one step[^rfc4648].
- **Fast, unsalted password hashes.** A stolen table plus GPUs recover the
  common passwords, and without salts each guess tests every account[^owasp].
- **Hashing as anonymization.** A 10-digit phone number has at most 10^10
  values, and emails come from leaked lists; hash them all and join. The same
  input always gives the same digest[^fips1804], so the hash still links rows to
  one person.
- **Encryption without authentication.** Counter-mode ciphertext without a tag
  can be edited into a plaintext the attacker chose[^sp80038d].
- **Nonce reuse with AES-GCM.** One repeated nonce under a key is likely to
  reveal the authentication subkey; forged tags follow, and GCM falls back to
  malleable counter mode. NIST calls nonce uniqueness "almost as important as
  the secrecy of the key"; with random 96-bit nonces, a key may encrypt at most
  2^32 messages[^sp80038d].
- **Keys next to the data.** A key in the same database or backup as its
  ciphertext protects nothing from whoever takes the backup. Keep the root key
  in a KMS and store only wrapped data keys[^kms].
- **Non-constant-time MAC comparison.** An `==` that returns at the first wrong
  byte exposes the check to timing analysis[^pyhmac].

## Worked example

**The situation.** A B2B service prepares for a security review. These are
givens of the exercise, not a real company's system: 2,000,000 passwords stored
as unsalted SHA-256; unsigned webhooks POSTed to customer URLs; each customer's
40-byte third-party API token, which the service must use, stored in Base64 "for
safety"; a weekly export with emails "anonymized" by SHA-256; and login servers
that run at most 16 password hashes at once.

**Step 1 — Ask the two questions.** Passwords are never needed back: password
hash. Webhook bodies must be readable and provably ours: HMAC. Tokens are needed
back and secret: encryption. Export emails are never needed back but must still
join across rows: keyed hash.

**Step 2 — Passwords.** Use Argon2id at OWASP's minimum (19 MiB, 2 iterations,
parallelism 1)[^owasp] with a random 128-bit salt per user, the length RFC 9106
calls sufficient[^rfc9106]. Sixteen concurrent hashes need 16 × 19 MiB = 304 MiB
per login server. The old hashes cannot be redone without the passwords, so wrap
them now as `Argon2id(SHA-256(password))` and replace each at its user's next
login, as OWASP describes[^owasp]. Salting alone multiplies the cost of testing
one guess against the whole table by 2,000,000.

**Step 3 — Webhooks.** Give each customer a random secret. Sign
`timestamp + "." + body` with HMAC-SHA-256 and send the 32-byte tag as 64 hex
characters[^rfc2104][^rfc4648]. The receiver recomputes it, compares in constant
time[^pyhmac], and rejects timestamps older than five minutes (a given). The
HMAC proves origin and integrity; only the time window limits replay.

**Step 4 — Tokens.** Encrypt each token with AES-256-GCM under a per-customer
data key wrapped by a KMS key[^kms], with the customer ID as associated data, so
a ciphertext copied into another customer's row fails its tag check[^sp80038d].

```mermaid
sequenceDiagram
    accTitle: Envelope encryption of a stored token
    accDescr: The service gets a data key and its wrapped copy from the KMS, encrypts the token with the customer ID as associated data, stores only the wrapped key and ciphertext, and later asks the KMS to unwrap the key before decrypting.
    participant S as Service
    participant K as KMS
    participant D as Database
    S->>K: new data key for customer 42
    K-->>S: data key + copy wrapped by the KMS key
    S->>D: wrapped key, nonce, ciphertext, tag
    Note over S: discard the plaintext data key
    S->>K: later — unwrap this data key
    K-->>S: data key
    S->>S: check tag, then decrypt
```

_Figure: The database holds only wrapped keys and ciphertext; reading a token
needs a row and permission to call the KMS._

A row holds a 12-byte nonce, 40 bytes of ciphertext, and a 16-byte tag: 68
bytes, or 92 characters in Base64 — here only a way to put bytes in a text
column. Each data key encrypts a handful of tokens, far below the 2^32 limit for
random nonces[^sp80038d].

**Step 5 — The export.** Replace `SHA-256(email)` with
`HMAC-SHA-256(key, email)` under a key the analysts never see. Rows still join,
but a list of emails can no longer be tested against the export. If weeks need
not link, change the key weekly.

**The result.** Passwords become slow to guess, webhooks prove their origin,
tokens are readable only through the KMS, and the export stops leaking emails.
Not solved: a compromised service process can still ask the KMS to decrypt every
token, so KMS permissions and audit logs remain the control; and a pseudonymous
row can still identify a person through the rest of its data.

## In an interview

**Bring it up when** a design stores credentials, signs requests, handles
personal data, or someone says "we encrypt it" about a hash or Base64.

**Say it in one breath:** "Encoding is for transport and anyone reverses it;
hashing is one-way — HMAC when it must resist forgery, Argon2id for passwords;
encryption reverses only with the key, so I'd use AES-GCM with data keys wrapped
by a KMS."

**Name the cost:** password hashing spends CPU and memory on every login, and
encryption makes every read depend on key management.

**Expect these follow-ups:**

- Why hash passwords instead of encrypting them?
- How does a webhook receiver reject a replayed request?
- What happens if two messages share an AES-GCM nonce?
- How do you rotate a key without re-encrypting every row?

## Self-check

<details>
<summary>Why is SHA-256 fine for content fingerprints but poor for passwords?</summary>

Its guarantees are about inputs an attacker cannot guess, and it is fast.
Passwords are guessable: the attacker hashes likely candidates and compares, and
speed helps them. A password hash is salted, slow, and memory-hard on purpose.

</details>

<details>
<summary>Both HMAC and a digital signature detect tampering. When does the difference matter?</summary>

With an HMAC, signer and verifier share one key, so either could have made the
tag. A signature's private key belongs to the signer alone; anyone can verify
with the public key, and a third party can tell who signed.

</details>

<details>
<summary>An AES-GCM ciphertext arrives with one bit flipped. What does decryption return, and what would plain counter mode have returned?</summary>

GCM returns FAIL and no plaintext, because the tag no longer matches. Plain
counter mode would return the plaintext with the same bit flipped — a change the
attacker chose, accepted silently.

</details>

## Related

- [Checksums](./checksums.md) — integrity against accidents, without a key.
- [Networking Essentials](../core-concepts/networking-essentials.md) — TLS, the
  everyday hybrid of key agreement and symmetric encryption.
- [mTLS](./mtls.md) — certificates authenticating both ends of a connection.
- [Authentication and Authorization](./authentication-and-authorization.md) —
  signed tokens and where password hashes are checked.
- [Compression](./compression.md) — making data smaller, which encoding is not.
- [Consistent Hashing](../core-concepts/consistent-hashing.md) and
  [Probabilistic Data Structures](../data-and-storage/probabilistic-data-structures.md)
  — non-cryptographic hashing at work.

## Sources

[^rfc4648]:
    Josefsson. "The Base16, Base32, and Base64 Data Encodings." RFC 4648,
    IETF, 2006. <https://www.rfc-editor.org/rfc/rfc4648>

[^fips1804]:
    NIST. "Secure Hash Standard (SHS)." FIPS PUB 180-4, 2015.
    <https://doi.org/10.6028/NIST.FIPS.180-4>

[^fips202]:
    NIST. "SHA-3 Standard: Permutation-Based Hash and Extendable-Output
    Functions." FIPS PUB 202, 2015. <https://doi.org/10.6028/NIST.FIPS.202>

[^shattered]:
    Stevens, Bursztein, Karpman, Albertini, Markov. "The First Collision for
    Full SHA-1." CRYPTO 2017. <https://eprint.iacr.org/2017/190>

[^rfc2104]:
    Krawczyk, Bellare, Canetti. "HMAC: Keyed-Hashing for Message
    Authentication." RFC 2104, IETF, 1997.
    <https://www.rfc-editor.org/rfc/rfc2104>

[^pyhmac]:
    Python Software Foundation. "hmac — Keyed-Hashing for Message
    Authentication." Python 3 documentation.
    <https://docs.python.org/3/library/hmac.html>

[^rfc9106]:
    Biryukov, Dinu, Khovratovich, Josefsson. "Argon2 Memory-Hard Function for
    Password Hashing and Proof-of-Work Applications." RFC 9106, IRTF, 2021.
    <https://www.rfc-editor.org/rfc/rfc9106>

[^owasp]:
    OWASP. "Password Storage Cheat Sheet." OWASP Cheat Sheet Series.
    <https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>

[^sp80038d]:
    Dworkin. "Recommendation for Block Cipher Modes of Operation: Galois/Counter
    Mode (GCM) and GMAC." NIST SP 800-38D, 2007.
    <https://doi.org/10.6028/NIST.SP.800-38D>

[^fips1865]:
    NIST. "Digital Signature Standard (DSS)." FIPS PUB 186-5, 2023.
    <https://doi.org/10.6028/NIST.FIPS.186-5>

[^kms]:
    Amazon Web Services. "AWS KMS cryptography essentials." AWS Key Management
    Service Developer Guide.
    <https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html>

[^kms-rotate]:
    Amazon Web Services. "Rotate AWS KMS keys." AWS Key Management Service
    Developer Guide.
    <https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html>
