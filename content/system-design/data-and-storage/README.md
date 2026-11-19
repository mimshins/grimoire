---
title: Data and Storage
summary:
  The shapes a workload takes, the stores and processing models that fit each,
  and how data moves between them.
---

# Data and Storage

The shapes a workload takes — many small transactions, a few large scans, an
endless stream — and the stores and processing models that fit each. These
entries build on [Data Modeling](../core-concepts/data-modeling.md),
[Database Indexing](../core-concepts/database-indexing.md), and
[Replication](../core-concepts/replication.md).

## Entries

In reading order: the two kinds of workload, why one system rarely serves both,
how reads are scaled and wasted, how changes leave a database, and how data is
processed in bulk, as it arrives, and approximately.

- [OLTP vs OLAP](./oltp-vs-olap.md)
- [Polyglot Persistence](./polyglot-persistence.md)
- [Read-Scaling Architecture](./read-scaling.md)
- [The N+1 Problem](./n-plus-one.md)
- [Change Data Capture](./change-data-capture.md)
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md)
- [Batch Processing](./batch-processing.md)
- [Stream Processing](./stream-processing.md)
- [Bloom Filters and HyperLogLog](./probabilistic-data-structures.md)
