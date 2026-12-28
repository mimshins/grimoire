---
title: All You Need Is Postgres
summary:
  How far one database can carry a backend. SQL in depth, Postgres from the
  inside, and Postgres as the queue, the cache, the search engine, and more.
status: reviewed
---

# All You Need Is Postgres

Most teams can replace much of their backend stack with one or more PostgreSQL
instances. That includes the message queue, the event bus, the cache, the search
engine, the vector store, and the scheduler.

This booklet gets there in three steps. It first makes you good at SQL. Then it
explains how Postgres works inside, because the later chapters lean on that.
Then it uses Postgres as one part of the stack after another, and says when a
dedicated tool is the better choice.

You need to know basic SQL and to have worked on a backend. The baseline is
PostgreSQL 18, and features of version 19 are marked. The application code is in
Go. One invented food delivery platform grows through every chapter.

## Start here

- [The premise and the setup](./premise-and-setup.md)

## Part I: SQL mastery

- [Reading and reasoning about queries](./reading-queries.md)
- [Aggregation, windows and CTEs](./aggregation-windows-ctes.md)
- [Writing data and designing schemas](./writing-data-and-schemas.md)
- [Indexes, EXPLAIN and optimization](./indexes-explain-optimization.md)

## Part II: Inside Postgres

- [Internals and tips](./internals.md)

## Part III: Postgres as the stack

- [Document store](./document-store.md)
- [Message queue](./message-queue.md)
- [Event bus](./event-bus.md)
- [Cache](./cache.md)
- [Locks and rate limiting](./locks-and-rate-limiting.md)
- [Scheduler](./scheduler.md)
- [Durable workflows](./durable-workflows.md)
- [Full-text search](./full-text-search.md)
- [Vector search](./vector-search.md)
- [Geospatial](./geospatial.md)
- [Time-series](./time-series.md)
- [Analytics](./analytics.md)
- [Audit log and change capture](./audit-and-change-capture.md)
- [Auth and multi-tenancy](./auth-and-multi-tenancy.md)
- [API layer](./api-layer.md)

## Part IV: Putting it together

- [From one instance to many](./from-one-instance-to-many.md)
- [Capstone](./capstone.md)

## Appendices

- [Solutions](./solutions.md)
- [Cheat sheets](./cheat-sheets.md)
- [Decision matrix](./decision-matrix.md)
- [Annotated configuration](./annotated-config.md)
- [Glossary](./glossary.md)
- [Bibliography](./bibliography.md)
