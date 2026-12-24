---
title: Concurrency and Transactions
summary:
  What happens when two things touch the same data at once, inside one process,
  inside one database, and across many services.
---

# Concurrency and Transactions

These entries cover what happens when two things touch the same data at once,
and the tools that keep the result correct. The data can live inside one
process, inside one database, or across many services.
[Transactions](../core-concepts/transactions.md) is the overview, and these
entries go one level down.

## Entries

The entries are in reading order. They start with the primitives inside a
process and operations that are safe without a lock. Then come the locks a
database takes and what "as if one at a time" means. The last ones show how to
keep a change whole when it spans more than one system.

- [Concurrency Primitives](./concurrency-primitives.md)
- [Atomic and Commutative Operations](./atomic-operations.md)
- [Locks and Deadlocks](./locks-and-deadlocks.md)
- [Serializability](./serializability.md)
- [Distributed Transactions](./distributed-transactions.md)
- [Saga Pattern](./saga.md)
- [Transactional Outbox](./transactional-outbox.md)
