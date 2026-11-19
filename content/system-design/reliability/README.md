---
title: Reliability
summary:
  How a system stays up when a dependency slows down, a cache empties, or more
  work arrives than it can do.
---

# Reliability

How a system stays up under load and partial failure: when a dependency slows
down, when a cache empties, when more work arrives than it can do. Most of these
entries describe one way a healthy system turns a small fault into an outage,
and the mechanism that stops it.

## Entries

In reading order: how a caller waits and tries again, how it stops trying, how a
service protects itself from its callers, how crowds of requests form, and how
to keep the slowest requests from deciding the response time.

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
