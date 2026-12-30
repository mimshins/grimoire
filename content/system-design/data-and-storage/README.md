---
title: Data and Storage
summary:
  The shapes a workload takes, the stores and processing models that fit each,
  and how data moves between them.
---

# Data and Storage

A workload can take different shapes, such as many small transactions, a few
large scans, or an endless stream. Each shape has stores and processing models
that fit it. These entries build on
[Data Modeling](../core-concepts/data-modeling.md),
[Database Indexing](../core-concepts/database-indexing.md), and
[Replication](../core-concepts/replication.md).

## Entries

The entries are in reading order. They cover:

- how a storage engine keeps data on disk
- the two kinds of workload, and why one system rarely serves both
- how files in object storage become tables, and when to run several stores
- how you name records, and how you split a table inside one server
- how you scale reads, and how you waste them
- how changes leave a database
- how you process data in bulk, as it arrives, and approximately
- how you find records by place and by meaning.

- [Storage Engines](./storage-engines.md)
- [OLTP vs OLAP](./oltp-vs-olap.md)
- [Data Lakes and Lakehouses](./data-lakes.md)
- [Polyglot Persistence](./polyglot-persistence.md)
- [Unique ID Generation](./unique-id-generation.md)
- [Table Partitioning](./table-partitioning.md)
- [Read-Scaling Architecture](./read-scaling.md)
- [The N+1 Problem](./n-plus-one.md)
- [Change Data Capture](./change-data-capture.md)
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md)
- [Batch Processing](./batch-processing.md)
- [Stream Processing](./stream-processing.md)
- [Bloom Filters and HyperLogLog](./probabilistic-data-structures.md)
- [Geospatial Indexing](./geospatial-indexing.md)
- [Vector Search](./vector-search.md)
