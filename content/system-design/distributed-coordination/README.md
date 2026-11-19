---
title: Distributed Coordination
summary:
  How machines that cannot trust their clocks or each other's liveness still
  agree on order, on a leader, and on who is alive.
---

# Distributed Coordination

How machines that cannot trust their clocks, or each other's liveness, still
agree: on the order of events, on a single leader, on who is alive, and on who
takes over when someone is not.

## Entries

In reading order: what "before" means without a shared clock, how a group agrees
on one history, how a lock survives a pause, how news spreads without a
coordinator, and how a standby takes over.

- [Time, Clocks, and Ordering](./time-and-clocks.md)
- [Consensus and Raft](./consensus-and-raft.md)
- [Leases and Fencing](./leases-and-fencing.md)
- [Gossip Protocols](./gossip-protocols.md)
- [Failover](./failover.md)
