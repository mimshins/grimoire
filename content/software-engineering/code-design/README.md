---
title: Code Design
summary:
  How to arrange code inside a module so the next change is cheap. Covers
  boundaries, patterns, errors, and change over time.
---

# Code Design

How to arrange code inside a module so the next change is cheap.
[Architecture](../architecture/README.md) asks where the large boundaries go.
These entries ask the same question about functions, types, and modules.

## Entries

The entries are in reading order. The first three cover what makes code easy to
change, the principles people quote, and the patterns with names. Then comes how
code reports failure. The last two cover changing code safely, and deciding when
to pay for that.

- [Coupling and Cohesion](./coupling-and-cohesion.md)
- [The SOLID Principles](./solid-principles.md)
- [Design Patterns Worth Knowing](./design-patterns.md)
- [Error Handling](./error-handling.md)
- [Refactoring](./refactoring.md)
- [Technical Debt](./technical-debt.md)
