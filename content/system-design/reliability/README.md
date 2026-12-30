---
title: Reliability
summary:
  How a system stays up when a dependency slows down, a cache empties, or more
  work arrives than it can do.
---

# Reliability

This section is about how a system stays up under load and partial failure. For
example, a dependency slows down, a cache empties, or more work arrives than the
system can do. Most of these entries describe one way a healthy system turns a
small fault into an outage. They also describe the mechanism that stops it.

## Entries

The entries are in reading order. They start with how a caller waits and tries
again, and how it stops trying. Then they cover how a service protects itself
from its callers, and how crowds of requests form. The last ones show how to
keep the slowest requests from deciding the response time, and how to survive
the loss of a whole region or of the data.

- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md)
- [Circuit Breaker](./circuit-breaker.md)
- [Bulkhead](./bulkhead.md)
- [Back-pressure](./backpressure.md)
- [Rate Limiting and Load Shedding](./rate-limiting.md)
- [Thundering Herd](./thundering-herd.md)
- [Cache Stampede and Singleflight](./cache-stampede.md)
- [Tail Latency](./tail-latency.md)
- [Request Hedging](./request-hedging.md)
- [Fan-out and Fan-in](./fan-out-and-fan-in.md)
- [Multi-Region Architecture](./multi-region.md)
- [Backups and Disaster Recovery](./backups.md)
