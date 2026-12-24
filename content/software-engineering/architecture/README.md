---
title: Architecture
summary:
  How to divide code into parts that can change alone. Covers modules, services,
  and the models and dependencies that hold them together.
---

# Architecture

How to divide code into parts that can change alone. Two questions run through
every entry: where does the boundary go, and which way do dependencies cross it?
The entries lean on [System Design](../../system-design/README.md) for what
happens once a boundary becomes a network call.

## Entries

The entries are in reading order, and they answer these questions:

- How do you divide and model a domain?
- How do you arrange dependencies inside one deployable?
- When do you split it into services?
- How do those services stay loosely coupled?
- How do you replace an old system piece by piece?

- [Domain-Driven Design](./domain-driven-design.md)
- [DDD Building Blocks](./ddd-building-blocks.md)
- [Layered and Clean Architecture](./layered-and-clean-architecture.md)
- [Hexagonal Architecture](./hexagonal-architecture.md)
- [Modular Monolith](./modular-monolith.md)
- [Microservices](./microservices.md)
- [Event-Driven Architecture](./event-driven-architecture.md)
- [Strangler Fig Migration](./strangler-fig.md)
