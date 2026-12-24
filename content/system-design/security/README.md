---
title: Security
summary:
  How a system resists people who want it to misbehave. Covers finding threats,
  common attacks, secrets, tenants, and personal data.
---

# Security

How a system resists people who want it to misbehave. These entries build on
[Authentication and Authorization](../networking-and-security/authentication-and-authorization.md)
and on
[Hashing, Encoding, and Encryption](../networking-and-security/hashing-encoding-encryption.md).

## Entries

The entries are in reading order. They start with how to find out what can go
wrong. Then they cover signing in through another service, and the attacks that
every web application meets. The rest protect what the system holds: its
secrets, its tenants, its dependencies, and its users' data.

- [Threat Modeling](./threat-modeling.md)
- [OAuth and OpenID Connect](./oauth-and-openid-connect.md)
- [Injection and Cross-Site Scripting](./injection-attacks.md)
- [Cross-Origin Requests and CSRF](./cross-origin-requests.md)
- [Secrets Management](./secrets-management.md)
- [Multi-Tenancy](./multi-tenancy.md)
- [Software Supply Chain](./software-supply-chain.md)
- [Handling Personal Data](./personal-data.md)
