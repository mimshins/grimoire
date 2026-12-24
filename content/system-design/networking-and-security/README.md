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

In reading order, the entries explain how to spread requests and serve them from
nearby, and how to shrink and deliver payloads. Then they show how a server
reaches a client first and what protects content. Last comes how a caller proves
who it is and what it may do.

- [Load Balancing](./load-balancing.md)
- [CDNs and Edge Servers](./cdn.md)
- [Request and Response Compression](./compression.md)
- [Buffering vs Streaming](./buffering-vs-streaming.md)
- [Real-Time Delivery](./realtime-delivery.md)
- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md)
- [Checksums](./checksums.md)
- [mTLS](./mtls.md)
- [Authentication and Authorization](./authentication-and-authorization.md)
