# ADR-006 — The Handbook Map and Technology Entries

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** content

## Context

With Core Concepts drafted, the author set the next scope: a list of about forty
further topics (resilience patterns, concurrency control, coordination
protocols, operations), a section on the products a design is built from —
Redis, PostgreSQL, Kafka, an API gateway, ZooKeeper — and topics such as
authentication and rate limiting. Two things in the earlier plan no longer fit.
[`docs/structure.md`](../docs/structure.md) grouped sections by _kind_ of entry
(`patterns`, `technologies`, `problems`), but the author's topics group by
_theme_: a circuit breaker and tail latency belong together though one is a
pattern and the other a concept. And a product does not fit the `concept`
sections from [ADR-004](./ADR-004-entry-contract.md): it has no "Why it matters"
in the abstract; it has a version, a data model, limits, and alternatives.

## Decision

1. **Sections group by theme, not by entry type.** A section may hold entries of
   more than one type. System Design has eight sections:

   | Section                      | Holds                                                 |
   | ---------------------------- | ----------------------------------------------------- |
   | Core Concepts                | The ideas every design leans on                       |
   | Core Technologies            | The products designs are built from                   |
   | Data and Storage             | Workload shapes, processing models, storage choices   |
   | Concurrency and Transactions | Locks, isolation, and atomicity across services       |
   | Distributed Coordination     | Time, agreement, membership, and failover             |
   | Reliability                  | How a system stays up under load and partial failure  |
   | Networking and Security      | Traffic between clients and services, and its secrecy |
   | Operations                   | Running, observing, and changing a system in service  |

   The entries of each are listed in
   [`content/system-design/README.md`](../content/system-design/README.md) and
   move from "Planned" to their section's index as they are written.

2. **A second entry type, `technology`**, with the sections: TL;DR, What it is,
   How it works, What it is good at, Limits and failure modes, Operating it
   (optional), Choosing it, Worked example, In an interview, Self-check, Related
   (optional), Sources.
3. **A technology entry names its version** in a required `covers` field
   (`covers: PostgreSQL 18`), shown in the entry's header.
4. **A technology entry links concepts instead of re-teaching them**, and takes
   its facts from the vendor's documentation, papers, and the builders' own
   engineering posts.
5. **Patterns use the `concept` type.** Its sections — the problem, the
   mechanism, the trade-offs, the failure modes, a worked example — already
   describe a pattern.

## Options considered

- **Sections by entry type** (`patterns`, `technologies`). Rejected: it splits
  neighbors — Saga from Distributed Transactions, Request Hedging from Tail
  Latency — and makes the reading order follow a filing rule instead of the
  subject.
- **Technologies as `concept` entries.** Rejected: "Why it matters" and
  "Trade-offs" turn into a product pitch and a feature list, and there is no
  place for the version, the limits, or what to choose instead.
- **A `pattern` entry type now.** Rejected for now: it would differ from
  `concept` only in wording. It can be added by a later ADR if pattern entries
  strain the sections.
- **One entry per product feature** (Redis Streams, Postgres partitioning).
  Rejected: an entry covers a product; a feature that needs its own page is a
  concept, and gets a concept entry.

## Rationale

A reader reviews by subject — "everything about staying up" — so sections follow
subjects. Products age faster than ideas, so their entries carry a version and
lean on the concept entries for anything that does not change.

## Consequences

- The check accepts `type: technology`, requires `covers` for it, and enforces
  its sections; `docs/templates/technology.md` is its template.
- "Patterns", "Technologies", and "Problems" are no longer planned sections.
  Worked design problems are out of scope until the author opens them.
- A technology entry must be re-verified when its product's major version
  changes; `covers` and `last-verified` show when that is due.
- Entries across sections link to each other heavily, which is why
  cross-references are generated ([ADR-007](./ADR-007-cross-references.md)).
