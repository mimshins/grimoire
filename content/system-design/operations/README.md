---
title: Operations
summary:
  Running a system in service means seeing what it is doing, knowing when it is
  healthy enough, and changing it without an outage.
---

# Operations

These pages are about running a system in service. You need to see what it is
doing, know when it is healthy enough, and change it without an outage.

## Entries

Read them in order. The first two cover what a system reports about itself and
how you follow one request across services. Next come how a platform asks a
process whether it is alive and ready, and how much failure is acceptable. The
last three cover how a new version replaces an old one, how many instances you
run, and how you attach shared concerns to a service without changing it.

- [Observability](./observability.md)
- [Distributed Tracing](./distributed-tracing.md)
- [Health Checks](./health-checks.md)
- [SLOs and Error Budgets](./slos-and-error-budgets.md)
- [Canary and Blue-Green Deployments](./deployment-strategies.md)
- [Autoscaling and Capacity Planning](./autoscaling.md)
- [Sidecar Pattern](./sidecar.md)
