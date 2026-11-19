---
title: Networking and Security
summary:
  How traffic reaches a service and moves between services, and how its bytes
  are kept small, intact, secret, and attributable.
---

# Networking and Security

How traffic reaches a service and moves between services, and how its bytes are
kept small, intact, secret, and attributable to a caller. These entries build on
[Networking Essentials](../core-concepts/networking-essentials.md).

## Entries

In reading order: how requests are spread and served from nearby, how payloads
are shrunk and delivered, what protects their content, and how a caller proves
who it is and what it may do.

- [Load Balancing](./load-balancing.md)
- [CDNs and Edge Servers](./cdn.md)
- [Request and Response Compression](./compression.md)
- [Buffering vs Streaming](./buffering-vs-streaming.md)
- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md)
- [Checksums](./checksums.md)
- [mTLS](./mtls.md)
- [Authentication and Authorization](./authentication-and-authorization.md)
