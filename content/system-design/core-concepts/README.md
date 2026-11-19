---
title: Core Concepts
summary:
  The ideas every system design leans on. Learn these first; everything else is
  built from them.
---

# Core Concepts

The ideas every system design leans on. Patterns, technologies, and worked
problems all assume these, so they come first.

## Entries

- [Consistent Hashing](./consistent-hashing.md)

## Planned

The backlog, roughly in reading order. An entry moves up to the list above when
its first draft lands.

| Topic                 | Covers                                                           |
| --------------------- | ---------------------------------------------------------------- |
| Networking essentials | Layers, TCP and UDP, HTTP, DNS, and what each one costs          |
| API design            | REST, RPC, and GraphQL; pagination, idempotency, versioning      |
| Data modeling         | Relational and non-relational models, and how access shapes both |
| Database indexing     | B-trees, LSM trees, composite and covering indexes               |
| Caching               | Where to cache, write strategies, eviction, and stampedes        |
| Sharding              | Partitioning schemes, choosing a shard key, rebalancing          |
| Replication           | Leader-based, multi-leader, and leaderless; lag and failover     |
| CAP and consistency   | What CAP does and does not say; the consistency models between   |
| Transactions          | ACID, isolation levels, and the anomalies each level permits     |
| Numbers to know       | Latency, throughput, and capacity figures for estimation         |
