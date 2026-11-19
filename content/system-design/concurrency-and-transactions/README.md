---
title: Concurrency and Transactions
summary:
  What happens when two things touch the same data at once, inside one process,
  inside one database, and across many services.
---

# Concurrency and Transactions

What happens when two things touch the same data at once — inside one process,
inside one database, and across many services — and the tools that keep the
result correct. [Transactions](../core-concepts/transactions.md) is the
overview; these entries go one level down.

## Entries

In reading order: the primitives inside a process, operations that are safe
without a lock, the locks a database takes, what "as if one at a time" means,
and how a change is kept whole when it spans more than one system.

- [Concurrency Primitives](./concurrency-primitives.md)
- [Atomic and Commutative Operations](./atomic-operations.md)
- [Locks and Deadlocks](./locks-and-deadlocks.md)
- [Serializability](./serializability.md)
- [Distributed Transactions](./distributed-transactions.md)
- [Saga Pattern](./saga.md)
- [Transactional Outbox](./transactional-outbox.md)
