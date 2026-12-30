---
title: Secrets Management
summary:
  How to store, deliver, rotate, and revoke the passwords and keys your software
  uses, so that a leak is small, short, and visible.
type: concept
status: reviewed
tags: [security, operations, deployment]
last-verified: 2026-12-30
aliases: [secret management, secrets]
terms:
  Secret scanning: "#how-secrets-leak"
  Secret store: "#storing-and-delivering"
  Dynamic secret: "#short-lived-credentials"
  Workload identity federation: "#short-lived-credentials"
  Secret rotation: "#rotation"
requires:
  - ./threat-modeling.md
---

# Secrets Management

## TL;DR

- A **secret** is any value that gives access to whoever holds it. Plan for it
  to leak.
- Deleting a leaked secret from Git does not take it back. **Revoke it**, which
  means you make the system that accepts it stop accepting it.
- Keep secrets in a **secret store** and fetch them at run time. Better still,
  have no stored secret, because the platform can prove who the workload is and
  issue a short-lived credential.
- **Rotate without downtime** by keeping two valid versions: add the new one,
  move every user to it, then remove the old one.
- Encryption protects a secret only from people who lack the key. Ask where the
  key is.

## Why it matters

Your service needs a database password, a key for a payment provider, and a
token to deploy itself. Each one is a string, and anyone who has the string can
do what your service can do. The other system cannot tell the two of you apart.

Strings are easy to copy, so they end up in places nobody meant: a source file,
a chat message, a log line, a container image. Studies of public code show how
often this happens.

- Meli and colleagues scanned public GitHub for nearly six months from late
  2017, plus a snapshot of 13% of open-source repositories. They found secrets
  in more than 100,000 repositories, and thousands of new ones every day[^meli].
  They searched only for private key files and 11 platforms with recognizable
  key formats, so passwords are missing from the count[^meli].
- The same team watched the secrets they found. About 19% were removed within
  roughly two weeks, and none of those repositories rewrote its history[^meli].
- GitGuardian, a company that sells secret detection, reports 28.65 million new
  hardcoded secrets in public GitHub commits during 2025[^gitguardian]. It also
  retested secrets that were valid in 2022, and more than 64% still worked in
  January 2026[^gitguardian]. These are a vendor's own measurements.

So plan for what happens after a leak. _Secrets management_ is the set of habits
and tools that keeps the harm small. It aims for few copies, a known owner, a
quick way to cancel, and a record of who read what.

## How it works

### What counts as a secret

A value is a secret when holding it is enough to get something. Common ones are
database passwords, API keys, access tokens, private keys for signing or for
TLS, and session-signing keys.

A _credential_ is a secret that proves identity, such as a password or a token.
Configuration that grants nothing, such as a hostname or a timeout, is not a
secret. For each secret, know what it can do, who owns it, where its copies are,
and how to revoke it. A leak is a bad time to find out.

### How secrets leak

The usual path is a commit. Ines pastes a payment key into the code to try
something, and pushes it at 10:00. At 10:05 she notices, deletes the line, and
pushes again. The file now looks clean, but Git keeps every version of every
file. Anyone who opens the 10:00 commit still finds the key, and the payment
provider still accepts it.

Rewriting history does not fully help either. GitHub says the old commits can
stay reachable in clones, in forks, in its cached views, and through pull
requests that reference them[^ghremove]. Its advice is to revoke the secret
first, after which you usually do not need to rewrite anything[^ghremove].

Other paths bypass Git:

- A program logs its configuration, or a crash report includes it[^owasp].
- A container build writes a secret into the image definition, where it leaks
  easily[^owasp].
- A build script, a dependency, or a coding agent reads what the machine can
  read. See [Software Supply Chain](./software-supply-chain.md) and
  [Agent Permissions and Sandboxing](../../ai-engineering/evaluation-and-safety/agent-permissions-and-sandboxing.md#keeping-secrets-away).
- An infrastructure tool copies it into its
  [state file](../../software-engineering/delivery/infrastructure-as-code.md#plan-and-apply).

_Secret scanning_ searches code and other text for strings that look like
secrets. It works best for keys with a fixed, recognizable format, and it can
miss a password that a person invented[^owasp]. Run it where it can still stop
the leak, in a hook before the commit or a check before the push[^ghremove]. A
finding after the push means the secret is already out.

### Storing and delivering

The program needs the value at run time, and there are three common ways to hand
it over.

| Way                  | How it arrives                         | What can go wrong                                                        |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| Environment variable | Set when the process starts            | Visible in process listings, inherited by child processes, easily logged |
| File                 | Mounted, ideally held in memory        | Anything that can read the path can read it                              |
| Secret store client  | The program calls the store and caches | Needs code, and the store must be up                                     |

OWASP advises against environment variables where you can avoid them, for the
reasons in the first row[^owasp]. They are still common, because every language
reads them without a library. A file has a second advantage: the platform can
replace it while the program runs.
[Kubernetes](../core-technologies/kubernetes.md), for example, updates a mounted
Secret after a change, with some delay, although not through a `subPath`
mount[^k8ssecret]. The program must still reload the file, or restart, before it
uses the new value[^owasp].

A _secret store_ (also called a secrets manager) is a service built to hold
secrets. It encrypts them, checks who asks, and can record each request.
HashiCorp Vault and the managed services of the large clouds are examples. It
gives you one place to change a value and one log to read. The price is that
your programs now depend on it to start[^owasp].

A platform's built-in object may not be a secret store. A Kubernetes _Secret_ is
stored unencrypted in the cluster database by default[^k8ssecret]. Anyone who
may create a Pod in a namespace can also read any Secret there[^k8ssecret].

#### The first secret

To read from the store, the program has to prove who it is. If it does that with
a password, you have only moved the problem. This is often called the _secret
zero_ problem.

The way out is an identity that the platform can vouch for. The cloud or the
orchestrator already knows which machine or container it started, so it can hand
that workload a signed, short-lived proof. The store checks the signature and
decides what that workload may read.
[mTLS](../networking-and-security/mtls.md#workload-identity-with-spiffe)
explains this _workload identity_.

#### Encrypted secrets in Git

Some teams want secrets next to the rest of their configuration, with the same
review and history. They commit an encrypted form.

- **Sealed Secrets**, for Kubernetes, encrypts with a public key, and only a
  controller in the target cluster holds the private key[^sealed].
- **SOPS** encrypts the values in a file and leaves the key names readable. A
  data key encrypts the values, and a key service or a personal key protects the
  data key[^sops]. This is
  [envelope encryption](../networking-and-security/hashing-encoding-encryption.md#key-management).

The file is only as safe as the decryption key, and Git never forgets the file.
If the key leaks, assume that every secret it ever protected is exposed, and
rotate the values themselves. Renewing the encryption key alone is not
enough[^sealed].

#### Encryption at rest

_Encryption at rest_ means the stored bytes are encrypted, on a disk or in a
database. It helps when someone gets the bytes without the key, for example from
a stolen [backup](../reliability/backups.md).

It does not help against a caller who is allowed to read, because the system
decrypts for them. It also depends on where the key lives. Kubernetes can
encrypt Secrets with a key in a local file, which protects against a stolen copy
of the database. Someone who controls that host can read the key
too[^k8sencrypt]. With an external key service, an attacker needs both the
database and the service[^k8sencrypt].

#### Audit

An _audit log_ records who read or changed which secret, and when[^owasp]. After
a leak it answers the question that matters most: was the secret used by someone
else? So give each workload its own credential, because a shared password tells
you nothing about which service made a request. Check that the log is on. A new
Vault cluster records nothing until you enable an audit device[^vault]. The log
must not leak either, so Vault, for example, writes a keyed hash in place of
most string values by default[^vault].

### Short-lived credentials

A password that lives for years is useful to a thief for years. A credential
that expires in an hour gives a thief at most an hour to log in with it, if
nobody can renew it. A session opened in that hour may live longer, so end it
too.

A _dynamic secret_ is created when a workload asks, and it expires on its own.
Vault can create a database user for each request, with a time limit called a
_lease_. The user stops being valid soon after the lease ends[^vault]. Every
instance also gets its own name in the database log[^vault]. The price is that
the store needs a powerful account in your database, to create those users.

#### CI access without stored keys

A
[delivery pipeline](../../software-engineering/delivery/continuous-integration.md#the-pipeline)
has to deploy to your cloud. The old way is to save a long-lived cloud key in
the CI system. _Workload identity federation_ removes that key. The cloud agrees
in advance to trust signed tokens from the CI provider, and it exchanges them
for temporary access. The tokens use
[OpenID Connect](./oauth-and-openid-connect.md#logging-in-with-openid-connect)
(OIDC), a standard way for one system to sign statements about an identity.

```mermaid
sequenceDiagram
    accTitle: A CI job gets cloud access without a stored key
    accDescr: The job asks its CI provider for a signed token, sends it to the cloud, and receives a short-lived access token after the cloud checks the claims.
    participant J as CI job
    participant P as CI provider
    participant C as Cloud
    J->>P: request identity token
    P-->>J: signed token with claims
    J->>C: exchange token
    Note over C: check signature, audience,<br/>and subject
    C-->>J: short-lived access token
```

_Figure: The CI system stores no long-lived cloud key, so there is none to steal
from its settings._

The token carries _claims_, which are facts about the job. The cloud checks them
against a trust rule that you write[^ghoidc]. Two claims matter most. The
_audience_ says whom the token is for. The _subject_ (`sub`) says which job it
describes, for example one branch of one repository[^ghoidc].

The signature only proves that the CI provider wrote the token, so the rule is
the security boundary. If it accepts any subject from the CI provider, another
customer's job can pass it[^ghoidc]. Name the repository and the branch or
environment, because a wildcard lets in everything that it matches. A rule that
ends in `octo-repo:*` accepts a job on `main`, and also one on a branch that
nobody has reviewed. On GitHub, a job that uses an environment carries the
environment in its subject instead of the branch[^ghoidc].

As of December 2026, GitHub.com has two default subject formats[^ghoidc]. The
older one uses names only. Repositories created after 15 July 2026, and those
renamed or transferred after that date, also carry permanent numeric IDs:

```text
repo:octo-org/octo-repo:ref:refs/heads/main
repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main
```

The IDs exist because a deleted name can be registered again by someone else,
who would then produce the same subject[^ghoidc]. Other CI systems have their
own claim names, so read the token your system really sends before you write the
rule.

### Rotation

_Secret rotation_ replaces a secret with a new one. Rotate at once when a secret
may have leaked. Rotate machine passwords and API keys regularly too, which
limits how long an unnoticed leak stays useful. How often depends on what the
secret can do and how exposed it is[^owasp]. Passwords that people memorize are
different. NIST says that a service must not require periodic changes, and must
force a change when there is evidence of compromise[^nist].

The hard part is that the value lives in two places, the system that checks it
and the programs that send it. They cannot change at the same instant. If only
one value is valid, every program that has not reloaded yet is refused. So keep
two valid versions for a while[^owasp]:

1. Add the new credential while the old one still works.
2. Publish it in the store, and let every program reload.
3. Confirm that nothing uses the old one, then remove it.

```figure
name: credential-rotation
alt:
  A database and four servers. You set a new password, reload servers one at a
  time, and remove the old password, and the figure counts refused connections
  with one or two accepted passwords.
guide:
  - "**Database accepts** lists the password versions that work right now."
  - "**Each row** is a server, the version it holds, and whether its new
    connection is accepted. A dashed border and the word REFUSED mark a failure."
  - "**Every step** makes each server open one new connection. The counter adds
    up the refusals."
  - "**This is a simplified model.** Real connections open at different times,
    and open ones are not checked again."
  - "Try one password, then two. With two, remove the old password after only two
    reloads, and watch which servers fail."
```

_Figure: A second valid password removes the failures only if every server
reloads before you remove the first one._

With one password, all four servers are refused the moment you set the new one.
Every reload rescues one more server, so the counter ends at 4 + 3 + 2 + 1 = 10.
With two passwords and four reloads, it stays at 0. If you remove the old
password after only two reloads, servers C and D are refused, because they still
hold v1.

Many systems give one user one password. The way around that is two users with
the same permissions. Each rotation changes the password of the idle user and
then points everyone at it. AWS Secrets Manager calls this the _alternating
users_ strategy[^awsrot]. Some services accept two keys at once, and then the
three steps above apply directly[^owasp].

The program side needs one habit: read the secret again when authentication
fails, instead of keeping the first value forever. This is a safety net. A
planned rotation also needs each program to reread on a timer, or it stays on
the old value until that value stops working.

```ts
type Secret = { user: string; password: string };

function connector<C>(
  read: () => Promise<Secret>,
  open: (secret: Secret) => Promise<C>,
  isAuthError: (error: unknown) => boolean,
) {
  let cached: Secret | undefined;
  return async function connect(): Promise<C> {
    cached ??= await read();
    try {
      return await open(cached);
    } catch (error) {
      if (!isAuthError(error)) throw error;
      cached = await read(); // It may have rotated since the last read.
      return open(cached);
    }
  };
}
```

One retry is enough, because a second refusal most likely means that the stored
value is wrong. A loop would only hammer the database with logins that fail.

### After a leak

Work in this order.

1. **Revoke or rotate.** Until the accepting system rejects the value, assume
   someone else can use it.
2. **Check for use.** Read the logs from the moment of exposure, which is
   earlier than the moment you noticed.
3. **Follow what it could reach.** Rotate any other secret it could read.
4. **Clean up the copy.** Rewrite history only for data that you cannot
   revoke[^ghremove].
5. **Close the path.** Add the scan or the narrower permission that would have
   prevented it.

If the harm is under way, run it as an
[incident](../../software-engineering/working-in-a-team/incident-response.md).

## Trade-offs

| Approach                | Removes                         | Costs                                  | Fits                              |
| ----------------------- | ------------------------------- | -------------------------------------- | --------------------------------- |
| Values set by the host  | Secrets in the code             | Manual rotation, little audit          | One service, one machine          |
| Encrypted files in Git  | Plain secrets in the repository | A key to guard, rotation by commit     | Small teams that deploy from Git  |
| Secret store            | Scattered copies                | A critical service to run or pay for   | Many services, audit requirements |
| Dynamic secrets         | Long-lived passwords            | Store permissions to create users      | Databases with many clients       |
| Identity and federation | The stored credential itself    | Trust rules that are easy to overwiden | Cloud workloads and CI            |

Where the platform can vouch for the workload, as in a cloud or in CI, prefer
the last row, because no long-lived credential is stored. Keep a store for what
remains, such as the key of a payment provider that only accepts a fixed string.

The store concentrates risk, so guard its access rules and backups with care.
Cache values in the program to survive a short outage, and remember that a
longer cache delays rotation. Keep an emergency way in that does not depend on
the store[^owasp]. Federation and dynamic secrets move trust into the platform
and your trust rules, so review those rules like code.

## Worked example

**The situation.** Six application servers use one PostgreSQL database user, and
its password must change without refused connections. Each server rereads the
secret store every 60 seconds, and their reloads are spread evenly. The first
one after a change comes 5 seconds later, and then one every 10 seconds. A
refused login does not trigger an early reread. Each server opens 2 new
connections per second. These are givens of the exercise.

**Step 1 — Price the obvious way.** You change the password and update the store
at the same moment. A password is checked when a connection opens, so open
connections survive[^awsrot]. New ones fail until the server rereads. The waits
are 5, 15, 25, 35, 45, and 55 seconds, which sum to 180 server-seconds. At 2
connections per second, that is **360 refused connections**.

**Step 2 — Make two users with one set of rights.** PostgreSQL lets you grant
privileges to a group role and add login roles as members, which then use those
privileges[^pgroles]. Put the table privileges on `app`, and make `app_blue` and
`app_green` its members. The servers use `app_blue` today. New tables should
belong to a separate owner role, so that neither login owns anything.

**Step 3 — Switch.** Set a new password on the idle `app_green`, and check that
you can log in with it. Then point the store at `app_green`. Both logins work,
so it does not matter when each server rereads.

**Step 4 — Wait, then verify.** All servers have reread after 60 seconds. Old
connections still run as `app_blue`, so give connections a maximum lifetime, say
15 minutes. Wait that long and confirm that the database shows no `app_blue`
session. A server that failed to reload shows up here, while it still works.

**Step 5 — Close the old login.** Set a new random password on `app_blue` and
store it nowhere. The next rotation sets another one and switches back.

```chart
type: bar
title: Refused connections during one rotation
subtitle: 6 servers, 2 new connections per second each, reload every 60 s
labels:
  - "Change in place"
  - "Two users, old one closed after 30 s"
  - "Two users, old one closed after 60 s"
series:
  - name: Refused connections
    values: [360, 90, 0]
source: Calculation, `scripts/experiments/secrets-management.ts`.
```

_Figure: Two users are not enough on their own. The old one has to stay until
the slowest server has reread._

**Step 6 — Handle a leak differently.** If `app_blue` leaked, the overlap is
time you give the attacker. Switch the store, restart the servers, disable the
old login, and end its sessions, even if some requests fail.

**What this did not solve.** A thief can still copy the password from a server's
memory and use everything `app` allows. A short-lived credential per server
would shrink that.

**The result.** Planned rotation refuses no connection, because both logins work
until the last server moves.

## In an interview

**Bring it up when** a design has a database, a third-party API, or a deployment
pipeline. Say where the credentials come from.

**Say it in one breath:** "Services get short-lived credentials from their
platform identity. Anything static lives in an audited secret store, and
rotation keeps two versions valid."

**Then name the cost.** Every startup now depends on the store or the identity
system, and caching delays rotation.

**Expect these follow-ups:**

- How does the service authenticate to the store in the first place?
- A key is in a public repository. What do you do first?
- Are environment variables acceptable?

## Self-check

<details>
<summary>You committed an API key and removed it in the next commit. Is it safe?</summary>

No. The old commit still holds it, and copies may exist in clones, forks, and
cached views. Revoke the key at the provider first, then check its use.

</details>

<details>
<summary>A Kubernetes cluster encrypts Secrets at rest with a local key. Who can still read them?</summary>

The API still serves them to anyone it allows, and anyone who may create a Pod
in the namespace can read them through it. Anyone who controls the host with the
key can read them too. Encryption at rest covers a stolen copy of the stored
data.

</details>

<details>
<summary>Your CI trust rule checks only that the token comes from the CI provider. What is wrong?</summary>

Every customer of that provider gets tokens from it. The rule must also check
the audience and a subject that names your repository and branch or environment.

</details>

## Related

- [Threat Modeling](./threat-modeling.md) — deciding which secrets deserve the
  most protection.
- [OAuth and OpenID Connect](./oauth-and-openid-connect.md) — the tokens behind
  CI federation and delegated access.
- [mTLS](../networking-and-security/mtls.md) — workload identity, and
  certificates that rotate themselves.
- [Hashing, Encoding, and Encryption](../networking-and-security/hashing-encoding-encryption.md)
  — envelope encryption and key rotation.
- [Software Supply Chain](./software-supply-chain.md) — the code that runs
  beside your secrets and may try to read them.

## Sources

[^meli]:
    Meli, McNiece, Reaves. "How Bad Can It Git? Characterizing Secret Leakage in
    Public GitHub Repositories." NDSS 2019.
    <https://www.ndss-symposium.org/wp-content/uploads/2019/02/ndss2019_04B-3_Meli_paper.pdf>

[^gitguardian]:
    GitGuardian. "The State of Secrets Sprawl 2026." 2026.
    <https://cdn.prod.website-files.com/5ee9da909a44e856ddcbaa4f/69c424234dad7521ead5ed42_The%20State%20of%20Secrets%20Sprawl%202026_v1.1.pdf>

[^ghremove]:
    GitHub Docs. "Removing sensitive data from a repository." Accessed
    December 2026.
    <https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository>

[^owasp]:
    OWASP. "Secrets Management Cheat Sheet." Accessed December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html>

[^k8ssecret]:
    Kubernetes. "Secrets." Accessed December 2026.
    <https://kubernetes.io/docs/concepts/configuration/secret/>

[^k8sencrypt]:
    Kubernetes. "Encrypting Confidential Data at Rest." Accessed December 2026.
    <https://kubernetes.io/docs/tasks/administer-cluster/encrypt-data/>

[^sealed]:
    Bitnami. "Sealed Secrets for Kubernetes," README. Accessed December 2026.
    <https://github.com/bitnami/sealed-secrets>

[^sops]:
    SOPS authors. "Security." SOPS documentation. Accessed December 2026.
    <https://getsops.io/docs/security/>

[^vault]:
    HashiCorp. Vault documentation: "Database secrets engine" and "Audit
    devices." Accessed December 2026.
    <https://developer.hashicorp.com/vault/docs/secrets/databases>
    <https://developer.hashicorp.com/vault/docs/audit>

[^ghoidc]:
    GitHub Docs. "OpenID Connect" and "OpenID Connect reference." Accessed
    December 2026.
    <https://docs.github.com/en/actions/concepts/security/openid-connect>
    <https://docs.github.com/en/actions/reference/security/oidc>

[^awsrot]:
    Amazon Web Services. "Lambda function rotation strategies." AWS Secrets
    Manager User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html>

[^nist]:
    NIST. "Digital Identity Guidelines: Authentication and Authenticator
    Management," SP 800-63B-4, section 3.1.1.2. 2025.
    <https://pages.nist.gov/800-63-4/sp800-63b.html>

[^pgroles]:
    PostgreSQL Global Development Group. "Role Membership." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/role-membership.html>
