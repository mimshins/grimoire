---
title: Hashing, Encoding, and Encryption
summary:
  Three transformations that are easy to confuse. Two questions tell them apart.
  Can the output be turned back, and does turning it back need a secret?
type: concept
status: reviewed
tags: [security, cryptography, hashing]
last-verified: 2026-12-30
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

- **Encoding** (Base64, hex, UTF-8) changes how you write bytes down. Anyone can
  undo it, so use it for transport and never for secrecy.
- **Hashing** maps any input to a fixed-size digest, and nobody can undo it. Add
  a secret key and it becomes an **HMAC**, which proves that nobody forged a
  message.
- **Encryption** is reversible, but only with the key. Use authenticated
  encryption such as AES-GCM, which refuses tampered ciphertext.
- Passwords need a slow, salted, memory-hard **password hash** such as Argon2id,
  because a plain SHA-256 of a password is cheap to guess.
- To choose, ask two things: do I need it back, and may only key holders get it?

## Why it matters

People swap these three words in design documents and code, and each swap is a
specific bug. Anyone can read an API token stored "encrypted" in Base64, because
the standard says base encoding gives no confidentiality[^rfc4648]. If you
"encrypt" passwords with a key on the same server, whoever steals both gets
every password back in full. You should hash passwords, not encrypt
them[^owasp]. And an export with emails "anonymized" by SHA-256 is easy to join
back to people: anyone can hash a list of addresses and match them.

Behind each mistake is the same wrong question: whether the output _looks_
scrambled, when what matters is who can turn it back.

## How it works

### Two questions

Ask **can the output be turned back**, and **does that need a secret**?

```mermaid
flowchart TD
    accTitle: Choosing between encoding, hashing, and encryption
    accDescr: If you need the original back and outsiders must not read it, encrypt. If they may, encode. If you never need it back, hash, with a password hash for passwords and an HMAC when forgery matters.
    Q1{"Need it back?"}
    Q1 -->|yes| Q2{"Keep it secret?"}
    Q2 -->|no| ENC["Encode: Base64"]
    Q2 -->|yes| CRY["Encrypt:<br/>AES-GCM"]
    Q1 -->|no| Q3{"A password?"}
    Q3 -->|yes| PW["Argon2id"]
    Q3 -->|no| H["SHA-256, or HMAC against forgery"]
```

_Figure: The choice follows from what you need back and who may have it. How
scrambled the output looks never matters._

### Encoding

_Encoding_ rewrites bytes in another alphabet so they survive a channel that
carries only text. **Base64** writes each 3 bytes as 4 characters from a
64-character alphabet, so output is a third larger than input[^rfc4648].
**Base64url** replaces `+` and `/`, which mean something in URLs and file names,
with `-` and `_`. The standard says not to treat it as plain Base64[^rfc4648].
**Hex** (Base16) writes each byte as 2 characters[^rfc4648].

Percent-encoding and UTF-8 belong to the same family. They are rules for writing
data down, with no key anywhere. Base encoding "visually hides" a password but
provides no confidentiality[^rfc4648].

### Cryptographic hash functions

A _hash function_ maps an input of any length to a fixed-length
_digest_[^fips202]. It loses information on the way, so there is no inverse.
Hash tables, [consistent hashing](../core-concepts/consistent-hashing.md), and
[Bloom filters](../data-and-storage/probabilistic-data-structures.md) use fast
_non-cryptographic_ hashes, which only need an even spread.

A _cryptographic hash function_ adds guarantees against an attacker[^fips202]:

- **Preimage resistance:** given a digest, finding an input for it is
  infeasible.
- **Second-preimage resistance:** given an input, finding another with the same
  digest is infeasible.
- **Collision resistance:** finding _any_ two inputs with one digest is
  infeasible.

To tell the last two apart, ask who chose the first input. Nadia signs the
digest of a contract that she wrote. To replace it, Tom must match her digest,
which is a second preimage. If Tom writes both contracts, any pair that agrees
will do, and he gives her the harmless one to sign. That freedom makes a
collision much cheaper to find.

**SHA-256** has a 256-bit digest[^fips1804]. A birthday search finds collisions
in about 2^(n/2) tries for an n-bit digest[^shattered]. So SHA-256 gives 128
bits of collision resistance and 256 of preimage resistance[^fips202]. **SHA-3**
is a separate design with the same sizes and at least the same resistance. Its
designers also built it to resist length-extension attacks[^fips202].

People retire a hash once collisions are practical. Researchers showed MD5
collisions in 2004. In 2017 SHAttered produced two different PDF files with one
SHA-1 digest. The attack took about 2^63 SHA-1 computations, which is 6,500
CPU-years and 100 GPU-years. That is still over 100,000 times faster than brute
force. The attack came six years after NIST deprecated SHA-1, and certificate
signatures and Git still used it[^shattered].

Anyone can hash any message, so a plain hash cannot prove who made it.
[Checksums](./checksums.md#fast-hashes-and-cryptographic-hashes) catch
accidents, but you need a key to catch tampering.

### HMAC

**HMAC** turns a hash into a _message authentication code_, a tag that only
holders of a shared key can compute. The formula is
`H(K ⊕ opad, H(K ⊕ ipad, message))`, with any iterated cryptographic hash. The
output has the hash's length[^rfc2104], which is 32 bytes for HMAC-SHA-256.

A webhook says `pay bob 100`, and someone on the way changes it to
`pay bob 900`. With a plain SHA-256 beside it, they also replace the digest, and
the receiver sees a perfect match. With an HMAC, the receiver recomputes the tag
and compares. Someone without the key cannot make a matching tag for a changed
message. The tag does not hide the message, and it does not stop anyone from
sending the same valid message twice.

The comparison must not stop at the first differing byte, or its timing leaks
information, so use the library's constant-time compare[^pyhmac].

### Password hashing

Passwords have little entropy, so an attacker does not need to invert the hash.
They hash likely guesses from leaked lists, dictionaries and brute force, and
compare. GPUs and rented servers make that cheap when the hash is fast[^owasp].
The designers of MD5 and SHA-1 made them fast[^owasp], and SHA-256 is from the
same family[^shattered]. A _password hash_ fights back three ways:

- **A salt** is a unique random value per user, stored beside the hash. Without
  it, the attacker checks one hashed guess against every account at once. With
  it, they must hash each guess again for each user[^owasp]. In a table of
  2,000,000 accounts, one guess costs 2,000,000 hashes instead of one. An attack
  on a single account costs the same as before, so a salt is not enough.
- **A tunable work factor**, so each guess is expensive for the attacker yet
  affordable for one login[^owasp].
- **Memory hardness.** **Argon2** (RFC 9106) fills a configurable amount of
  memory per computation[^rfc9106], which makes guessing on GPUs
  expensive[^owasp]. **Argon2id** is the variant every implementation must
  support[^rfc9106].

OWASP sets these minimums[^owasp]:

- Argon2id with 19 MiB, 2 iterations and parallelism 1.
- Otherwise scrypt with cost 2^17, block size 8 and parallelism 1.
- bcrypt only for legacy systems, with work factor 10 or more and a 72-byte
  input limit.

### Symmetric encryption

_Symmetric encryption_ uses one key both ways. **AES-GCM** runs AES in counter
mode for secrecy and adds a tag over the ciphertext and any _associated data_.
Associated data is context that the tag authenticates but the cipher does not
encrypt. That makes AES-GCM _authenticated encryption_, so decryption returns
the plaintext or FAIL, nothing else. Each call takes a key, a _nonce_ (NIST's
IV, recommended at 96 bits) and the plaintext. The ciphertext is as long as the
plaintext, and the tag adds up to 128 bits[^sp80038d].

The tag matters because counter-mode ciphertext is _malleable_. Flipping a
ciphertext bit flips the same plaintext bit, so an attacker who knows part of a
message can rewrite it without the key[^sp80038d]. In ASCII, `1` is `31` in hex
and `9` is `39`, which differ in one bit. Flip that bit in the ninth byte of an
encrypted `pay bob 100`. With no tag to check, it decrypts to `pay bob 900`.

```figure
name: three-transforms
alt:
  One input is transformed three ways. Base64 decodes without a key, and the
  SHA-256 digest has no way back. AES-256-GCM decrypts only with the key and
  refuses a tampered ciphertext.
guide:
  - "**Each lane** is one transformation. The label beside its colored square
    says whether, and with what, its output can be turned back."
  - "**The flip** row counts how much that output changed after one input bit
    flipped."
  - "**A red outline and REFUSED** mean decryption rejected the ciphertext. The
    tag did not match, so no plaintext came out."
  - "Try flipping the input bit and compare the three counts. Then tamper with
    the ciphertext and watch the last lane refuse."
```

_Figure: Encoding hides nothing, a hash cannot be reversed, and authenticated
encryption reverses only for the key holder. Cipher bits move one-for-one with
the input, so only the tag catches a change._

Choose the input `pay bob 100` and flip its bit, which turns it into
`pay bob 101`. Only 1 of the 88 cipher bits changes, but 114 of the 256 digest
bits do. Then tamper with the ciphertext. The key is still right, but the lane
returns no plaintext at all.

### Asymmetric and hybrid encryption

_Asymmetric encryption_ uses a key pair. Anyone with the public key can encrypt,
but only the private-key holder can decrypt. RSA and elliptic curves are the
common families, and they also provide signatures[^fips1865]. Symmetric
algorithms are faster and produce smaller ciphertexts. Public-key algorithms
separate roles and make key management easier[^kms]. So real systems use _hybrid
encryption_, where the public-key step protects a fresh symmetric key and that
key carries the data[^kms]. The
[TLS handshake](../core-concepts/networking-essentials.md#tls) splits the work
the same way. Both sides agree on keys with public-key cryptography, then switch
to symmetric encryption.
[mTLS](./mtls.md#the-handshake-with-a-client-certificate) adds certificates on
both sides.

### Digital signatures

A _digital signature_ is the public-key counterpart of a MAC. You sign with a
private key and others verify with the public one. It detects modification and
authenticates the signer. Because only the signer holds the key, a third party
can also confirm who signed. This property is non-repudiation, and an HMAC's
shared key cannot give it. FIPS 186-5 standardizes RSA, ECDSA, and
EdDSA[^fips1865]. For signed tokens, see
[authentication](./authentication-and-authorization.md#sessions-and-self-contained-tokens).

### Key management

Encryption moves the secret from the data to the key. _Envelope encryption_
encrypts data with a _data key_ and then encrypts that key under another one.
The result is a wrapped data key, which can sit beside the ciphertext[^kms]. The
top key stays in a key management service. AWS KMS, for example, keeps it in
hardware security modules, and every use is an API call. To move data under a
new key, you then re-encrypt the small data keys and leave the data alone[^kms].

**[Rotation](../security/secrets-management.md#rotation)** replaces key material
on a schedule. In AWS KMS, you turn automatic rotation on for the keys that you
manage, and its default period is a year. Old ciphertexts still decrypt because
KMS keeps the earlier material. Rotation does not re-encrypt data, rotate issued
data keys, or repair a compromised one[^kms-rotate].

## Trade-offs

| Operation                | Reversible?       | Needs a key?       | Output size                     | Use                                   | A common misuse                       |
| ------------------------ | ----------------- | ------------------ | ------------------------------- | ------------------------------------- | ------------------------------------- |
| Encoding (Base64)        | Yes, by anyone    | No                 | 4 characters per 3 bytes        | Bytes in text: JSON, URLs, headers    | Treated as hiding a secret            |
| Hash (SHA-256)           | No                | No                 | 32 bytes                        | Content addresses, fingerprints       | "Anonymizing" emails or phone numbers |
| HMAC (HMAC-SHA-256)      | No                | Yes, shared secret | 32 bytes                        | Signing webhooks and API requests     | Compared with `==`, leaking timing    |
| Password hash (Argon2id) | No                | No, per-user salt  | Chosen, 32 bytes[^rfc9106]      | Storing passwords                     | Replaced by fast SHA-256 "for speed"  |
| Symmetric (AES-GCM)      | Yes, with the key | Yes, shared secret | Plaintext + 16-byte tag + nonce | Data at rest and in transit           | Reusing a nonce under one key         |
| Asymmetric (RSA, ECC)    | Yes, private key  | Key pair           | Fixed by the key                | Wrapping or agreeing keys, signatures | Encrypting bulk data directly         |

- **Encrypt or hash.** Encrypt a value that you must use later, such as a token
  you send to a third party. Hash a value that you only check, such as a
  password or a token that someone presents to you.
- **HMAC or signature.** HMAC is simpler, but every verifier can also sign. Use
  a signature when verifiers must not be able to forge.
- **Checksum or MAC.** A [checksum](./checksums.md) catches accidents, while a
  MAC or authenticated encryption also catches deliberate changes[^sp80038d].
  Neither is [compression](./compression.md), and Base64 even makes data bigger.

## Failure modes

- **Base64 treated as protection.** The secret leaks wherever you log the
  string, and it decodes in one step[^rfc4648].
- **Fast, unsalted password hashes.** With a stolen table and GPUs, an attacker
  recovers the common passwords. Without salts, each guess also tests every
  account[^owasp].
- **Hashing as anonymization.** A 10-digit phone number has at most 10^10
  values, and emails come from leaked lists, so an attacker can hash them all
  and join. The same input always gives the same digest[^fips1804], so the hash
  still links rows to one person.
- **Encryption without authentication.** Without a tag, an attacker can edit
  counter-mode ciphertext into a plaintext that they chose[^sp80038d].
- **Nonce reuse with AES-GCM.** One repeated nonce under a key is likely to
  reveal the authentication subkey. Forged tags follow, and GCM falls back to
  malleable counter mode. NIST calls nonce uniqueness "almost as important as
  the secrecy of the key". With random 96-bit nonces, a key may encrypt at most
  2^32 messages[^sp80038d].
- **Keys next to the data.** A key in the same database or backup as its
  ciphertext protects nothing from whoever takes the backup. Keep the root key
  in a KMS and store only wrapped data keys[^kms].
- **Non-constant-time MAC comparison.** An `==` that returns at the first wrong
  byte exposes the check to timing analysis[^pyhmac].

## Worked example

**The situation.** A B2B service prepares for a security review. These are
givens of the exercise, not a real company's system:

- It stores 2,000,000 passwords as unsalted SHA-256.
- It POSTs unsigned webhooks to customer URLs.
- It must use each customer's 40-byte third-party API token, and it stores the
  token in Base64 "for safety".
- It sends a weekly export with emails "anonymized" by SHA-256.
- Its login servers run at most 16 password hashes at once.

**Step 1 — Ask the two questions.** You never need passwords back, so they get a
password hash. Webhook bodies must be readable and provably ours, which calls
for an HMAC. Tokens you need back and must keep secret, so you encrypt them. You
never need the export emails back, but they must still join across rows, so use
a keyed hash.

**Step 2 — Passwords.** Use Argon2id at OWASP's minimum (19 MiB, 2 iterations,
parallelism 1)[^owasp] with a random 128-bit salt per user, the length RFC 9106
calls sufficient[^rfc9106]. Sixteen concurrent hashes need 16 × 19 MiB = 304 MiB
per login server. You cannot redo the old hashes without the passwords. So wrap
them now as `Argon2id(SHA-256(password))`, and replace each one at its user's
next login, as OWASP describes[^owasp]. Salting alone multiplies the cost of
testing one guess against the whole table by 2,000,000.

**Step 3 — Webhooks.** Give each customer a random secret. Sign
`timestamp + "." + body` with HMAC-SHA-256 and send the 32-byte tag as 64 hex
characters[^rfc2104][^rfc4648]. The receiver recomputes it, compares in constant
time[^pyhmac], and rejects timestamps older than five minutes (a given). The
HMAC proves origin and integrity, but only the time window limits replay.

**Step 4 — Tokens.** Encrypt each token with AES-256-GCM under a per-customer
data key that a KMS key wraps[^kms]. Use the customer ID as associated data.
Then a ciphertext copied into another customer's row fails its tag
check[^sp80038d].

```mermaid
sequenceDiagram
    accTitle: Envelope encryption of a stored token
    accDescr: The service gets a data key and its wrapped copy from the KMS. It encrypts the token with the customer ID as associated data, and stores only the wrapped key and ciphertext. Later it reads the row and asks the KMS to unwrap the key before decrypting.
    participant S as Service
    participant K as KMS
    participant D as Database
    S->>K: new data key for customer 42
    K-->>S: data key + copy wrapped by the KMS key
    S->>D: wrapped key, nonce, ciphertext, tag
    Note over S: discard the plaintext data key
    S->>D: later — read the row
    D-->>S: wrapped key, nonce, ciphertext, tag
    S->>K: unwrap this data key
    K-->>S: data key
    S->>S: check tag, then decrypt
```

_Figure: The database holds only wrapped keys and ciphertext. To read a token,
you need a row and permission to call the KMS._

A row holds a 12-byte nonce, 40 bytes of ciphertext, and a 16-byte tag. That is
68 bytes, or 92 characters in Base64, which here is only a way to put bytes in a
text column. Each data key encrypts a handful of tokens, far below the 2^32
limit for random nonces[^sp80038d].

**Step 5 — The export.** Replace `SHA-256(email)` with
`HMAC-SHA-256(key, email)` under a key the analysts never see. Rows still join,
but nobody can test a list of emails against the export any more. If weeks need
not link, change the key weekly.

**The result.** Passwords become slow to guess, webhooks prove their origin,
tokens are readable only through the KMS, and the export stops leaking emails.
Two problems remain. A compromised service process can still ask the KMS to
decrypt every token, so KMS permissions and audit logs remain the control. And a
pseudonymous row can still identify a person through the rest of its data.

## In an interview

**Bring it up when** a design stores credentials, signs requests, handles
[personal data](../security/personal-data.md#what-counts-as-personal), or
someone says "we encrypt it" about a hash or Base64.

**Say it in one breath:** "Encoding is for transport and anyone reverses it.
Hashing is one-way, with HMAC when it must resist forgery and Argon2id for
passwords. Encryption reverses only with the key, so I'd use AES-GCM with data
keys wrapped by a KMS."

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

Its guarantees are about inputs that an attacker cannot guess, and it is fast.
Passwords are guessable, so the attacker hashes likely candidates and compares,
and speed helps them. A password hash is salted, slow, and memory-hard on
purpose.

</details>

<details>
<summary>Both HMAC and a digital signature detect tampering. When does the difference matter?</summary>

With an HMAC, signer and verifier share one key, so either could have made the
tag. A signature's private key belongs to the signer alone. Anyone can verify
with the public key, and a third party can tell who signed.

</details>

<details>
<summary>An AES-GCM ciphertext arrives with one bit flipped. What does decryption return, and what would plain counter mode have returned?</summary>

GCM returns FAIL and no plaintext, because the tag no longer matches. Plain
counter mode would return the plaintext with the same bit flipped. The attacker
chose that change, and the system accepts it silently.

</details>

## Related

- [Checksums](./checksums.md) — integrity against accidents, without a key.
- [Networking Essentials](../core-concepts/networking-essentials.md) — TLS, the
  everyday hybrid of key agreement and symmetric encryption.
- [mTLS](./mtls.md) — certificates authenticating both ends of a connection.
- [Authentication and Authorization](./authentication-and-authorization.md) —
  signed tokens and where password hashes are checked.
- [Compression](./compression.md) — making data smaller, which encoding is not.
- [Design a File Storage and Sync Service](../interview-problems/file-sync.md) —
  SHA-256 as a block's name, which deduplicates identical blocks.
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
