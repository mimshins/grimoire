---
title: Distributed Coordination
summary:
  How machines that cannot trust their clocks or each other's liveness still
  agree on order, on a leader, and on who is alive.
---

# Distributed Coordination

Machines cannot trust their clocks, and they cannot be sure that another machine
is still alive. This section shows how they still agree on the order of events,
on a single leader, and on who is alive. It also shows who takes over when
someone is not.

## Entries

The entries are in reading order. They cover:

- what "before" means without a shared clock
- how a group agrees on one history
- how a lock survives a pause
- how news spreads without a coordinator
- how copies that changed apart become equal again
- how a caller finds a service whose addresses keep changing
- how a standby takes over
- how work that is due later runs on some machine

The links follow that order:

- [Time, Clocks, and Ordering](./time-and-clocks.md)
- [Consensus and Raft](./consensus-and-raft.md)
- [Leases and Fencing](./leases-and-fencing.md)
- [Gossip Protocols](./gossip-protocols.md)
- [Conflicts and CRDTs](./conflict-resolution.md)
- [Service Discovery](./service-discovery.md)
- [Failover](./failover.md)
- [Job Scheduling](./job-scheduling.md)
