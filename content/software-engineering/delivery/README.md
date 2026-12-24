---
title: Delivery
summary:
  How a change travels from an editor to production. Covers integration,
  branches, flags, infrastructure, and repositories.
---

# Delivery

How a change travels from an editor to production. The shorter and more
automatic that way is, the smaller each change can be.
[Deployment strategies](../../system-design/operations/deployment-strategies.md)
take over at the last step, when new code starts to receive traffic.

## Entries

The entries are in reading order. They start with the pipeline and with how
often work is merged. Then they show how to separate a release from a
deployment, and how to describe servers as code. The last one is about how many
repositories you need.

- [Continuous Integration and Delivery](./continuous-integration.md)
- [Trunk-Based Development](./trunk-based-development.md)
- [Feature Flags](./feature-flags.md)
- [Infrastructure as Code](./infrastructure-as-code.md)
- [One Repository or Many](./monorepo.md)
