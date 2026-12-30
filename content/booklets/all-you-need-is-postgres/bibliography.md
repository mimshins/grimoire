---
title: Bibliography
summary:
  The books, papers, and posts worth an evening, and then every manual the
  chapters cite.
type: appendix
status: reviewed
tags: [postgresql, reference]
last-verified: 2026-12-28
chapter: F
---

# Bibliography

Nobody reads a bibliography from start to end, so the good part comes first. The
books, papers, and posts have a sentence on why you'd give them an evening. The
manuals after them have only a title and the chapters that use them. The exact
version and section are in the "Sources" of those chapters, along with links to
other entries of the handbook.

## Books

- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026. If you read one book from this list, read this
  one. It explains the systems we've been replacing, and it's fair to all of
  them. _Chapters 0, 3, 7, 8, 9, 10, 11, 17._
- Denis Magda, _Just Use Postgres!_, Manning, 2025. Our Part III at a gentler
  pace, with an appendix on when not to. _Chapters 0, 6._
- Dimitri Fontaine, [_The Art of PostgreSQL_](https://theartofpostgresql.com).
  Take it along if you still write loops in Go for things that SQL does in a
  line. _Chapter 1._
- Henrietta Dombrovskaya, Boris Novikov, and Anna Bailliekova, _PostgreSQL Query
  Optimization_, 2nd edition, Apress. It has the patience for long reports that
  chapter 4 didn't have. _Chapters 4, 17._
- Jimmy Angelakos, _PostgreSQL Mistakes and How to Avoid Them_, Manning, 2025.
  You'll recognize some, and it's cheaper to meet the others here. _Chapter 3._
- Egor Rogov,
  [_PostgreSQL 14 Internals_](https://postgrespro.com/community/books/internals), 2023.
  The deepest book here, and free. It's about version 14, so check numbers
  against the current manual. _Chapters 5, 16, 21._
- Hironobu Suzuki, [_The Internals of PostgreSQL_](https://www.interdb.jp/pg/).
  The same subject in less time, with a drawing for nearly everything.
  _Chapter 5._
- Christopher Manning, Prabhakar Raghavan, and Hinrich Schütze,
  [_Introduction to Information Retrieval_](https://nlp.stanford.edu/IR-book/),
  Cambridge University Press, 2008. Read chapter 8, on evaluation, before you
  change a ranking because it feels wrong. _Chapters 13, 14._
- Regina Obe and Leo Hsu, _PostGIS in Action_, 3rd edition, Manning, 2021. The
  long version, by two people from the project, for when your maps have more in
  them than couriers. _Chapter 15._
- Google's _Site Reliability Engineering_, O'Reilly, 2016. We used four
  chapters.
  [_Distributed Periodic Scheduling with Cron_](https://sre.google/sre-book/distributed-periodic-scheduling/),
  by Štěpán Davidovič, does our scheduler for thousands of machines.
  [_Monitoring Distributed Systems_](https://sre.google/sre-book/monitoring-distributed-systems/),
  by Rob Ewaschuk, will make you delete some of your alerts.
  [_Data Integrity: What You Read Is What You Wrote_](https://sre.google/sre-book/data-integrity/),
  by Raymond Blum and Rhandeev Singh, is about restores, the part of a backup
  that people want.
  [_Emergency Response_](https://sre.google/sre-book/emergency-response/), by
  Corey Adam Baye, has an outage that was planned, and got worse than planned.
  _Chapters 11, 21, 22._
- Markus Winand, [_Use The Index, Luke_](https://use-the-index-luke.com/) and
  [_Modern SQL_](https://modern-sql.com/). The first is the best explanation of
  indexes for developers. The second says which databases agree about a feature,
  and since when. We cite
  [_The Three-Valued Logic of SQL_](https://modern-sql.com/concept/three-valued-logic),
  [_We need tool support for keyset pagination_](https://use-the-index-luke.com/no-offset),
  and
  [_Fetching the next page_](https://use-the-index-luke.com/sql/partial-results/fetch-next-page).
  _Chapters 1, 2, 4, 20._

## Papers

- Michael Stonebraker and Andrew Pavlo,
  [_What Goes Around Comes Around... And Around..._](https://db.cs.cmu.edu/papers/2024/whatgoesaround-sigmodrec2024.pdf),
  SIGMOD Record 53(2), 2024. Short, opinionated, and funnier than a paper about
  data models has any right to be. _Chapter 0._
- Jim Gray, [_Queues Are Databases_](https://arxiv.org/abs/cs/0701158), 2007,
  first published in 1995. The argument for chapter 7, made long before Postgres
  could do it. _Chapter 7._
- Pat Helland,
  [_Life beyond Distributed Transactions: an Apostate's Opinion_](https://www.cidrdb.org/cidr2007/papers/cidr07p15.pdf),
  CIDR, 2007. The author spent years on distributed transactions, and then
  learned to live without them. _Chapter 12._
- Pat Helland,
  [_Immutability Changes Everything_](https://www.cidrdb.org/cidr2015/Papers/CIDR15_Paper16.pdf),
  CIDR, 2015. After it, you'll see a log under everything. _Chapter 18._
- Hector Garcia-Molina and Kenneth Salem,
  [_Sagas_](https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf),
  ACM SIGMOD, 1987. Eleven pages, and still the clearest text on what a
  compensation can't do. _Chapter 12._
- William Kent,
  [_A Simple Guide to Five Normal Forms in Relational Database Theory_](https://www.bkent.net/Doc/simple5.htm),
  Communications of the ACM 26(2), 1983. Six pages that cure most confusing
  schemas. _Chapter 3._
- Hal Berenson and others,
  [_A Critique of ANSI SQL Isolation Levels_](https://arxiv.org/abs/cs/0701157),
  ACM SIGMOD, 1995. Read it when somebody tells you that the SQL standard
  settles what an isolation level means. _Chapter 3._
- Dan R. K. Ports and Kevin Grittner,
  [_Serializable Snapshot Isolation in PostgreSQL_](https://arxiv.org/abs/1208.4179),
  Proceedings of the VLDB Endowment 5(12), 2012. How Postgres became
  serializable without making readers wait, by the people who did it.
  _Chapter 3._
- Viktor Leis and others,
  [_How Good Are Query Optimizers, Really?_](https://www.vldb.org/pvldb/vol9/p204-leis.pdf),
  Proceedings of the VLDB Endowment 9(3), 2015. Section 3 shows how wrong a
  planner's estimates get. It'll make you kinder to yours. _Chapter 4._
- Joseph M. Hellerstein, Michael Stonebraker, and James Hamilton,
  [_Architecture of a Database System_](https://dsf.berkeley.edu/papers/fntdb07-architecture.pdf), 2007.
  How the parts fit together in any relational database, by people who have
  built several. _Chapter 5._
- Philip L. Lehman and S. Bing Yao,
  [_Efficient Locking for Concurrent Operations on B-Trees_](https://www.csd.uoc.gr/~hy460/pdf/p650-lehman.pdf), 1981.
  Why a reader hardly ever waits while an index page is split. _Chapter 5._
- C. Mohan and others,
  [_ARIES: A Transaction Recovery Method Supporting Fine-Granularity Locking and Partial Rollbacks Using Write-Ahead Logging_](https://cs.stanford.edu/people/chrismre/cs345/rl/aries.pdf), 1992.
  Long and hard going. It's where the ideas about the log in chapter 5 were
  written down. _Chapter 5._
- Daniel J. Abadi, Samuel R. Madden, and Nabil Hachem,
  [_Column-Stores vs. Row-Stores: How Different Are They Really?_](https://www.cs.umd.edu/~abadi/papers/abadi-sigmod08.pdf),
  SIGMOD, 2008. They try to build a column store out of a row store, and explain
  each failure. _Chapter 17._
- Mike Burrows,
  [_The Chubby lock service for loosely-coupled distributed systems_](https://research.google.com/archive/chubby-osdi06.pdf),
  OSDI, 2006. Go straight to section 4, on what Google's developers did to a
  perfectly good lock service. _Chapter 10._
- Andrea Vattani, Flavio Chierichetti, and Keegan Lowenstein,
  [_Optimal Probabilistic Cache Stampede Prevention_](https://cseweb.ucsd.edu/~avattani/papers/cache_stampede.pdf),
  Proceedings of the VLDB Endowment 8(8), 2015. The algorithm is a few lines in
  section 5, and section 3 says why it works. _Chapter 9._
- Stephen Robertson and Hugo Zaragoza,
  [_The Probabilistic Relevance Framework: BM25 and Beyond_](https://www.staff.city.ac.uk/~sbrp622/papers/foundations_bm25_review.pdf), 2009.
  The first half explains why the formula has two knobs, better than most posts
  that quote it. _Chapter 13._
- Yu. A. Malkov and D. A. Yashunin,
  [_Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs_](https://arxiv.org/abs/1603.09320), 2018.
  The first four pages have the idea, and figure 1 has it again. _Chapter 14._
- Gordon V. Cormack, Charles L. A. Clarke, and Stefan Büttcher,
  [_Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods_](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf),
  SIGIR, 2009. A formula that you can use the same day. _Chapter 14._

## Posts

- Dan McKinley,
  [_Choose Boring Technology_](https://mcfunley.com/choose-boring-technology), 2015.
  For the colleague who wants a sixteenth system. It's kinder than its title.
  _Chapter 22._

- Jay Kreps,
  [_The Log: What every software engineer should know about real-time data's unifying abstraction_](https://web.archive.org/web/20250105192530/https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying),
  LinkedIn Engineering, 2013. Give it a whole evening. _Chapter 8._
- Martin Kleppmann,
  [_Using logs to build a solid data infrastructure_](https://martin.kleppmann.com/2015/05/27/logs-for-data-infrastructure.html), 2015.
  If the evening is short, read this talk instead of Kreps. _Chapter 8._
- Martin Kleppmann,
  [_How to do distributed locking_](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html),
  and Salvatore Sanfilippo, [_Is Redlock safe?_](http://antirez.com/news/101),
  both 2016. An argument between two people who know what they're doing. Read
  them in one sitting and pick a side. _Chapter 10._
- Chris Richardson,
  [_Pattern: Transactional outbox_](https://microservices.io/patterns/data/transactional-outbox.html),
  microservices.io. One page, and the one to send to a colleague who writes to
  two systems at once. _Chapters 0, 8._
- Brett Wooldridge,
  [_About Pool Sizing_](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing).
  Short, stubborn, and useful in every meeting about `max_connections`. The
  PostgreSQL wiki's
  [_Number Of Database Connections_](https://wiki.postgresql.org/wiki/Number_Of_Database_Connections)
  has the rule of thumb. _Chapter 21._
- PostgreSQL wiki,
  [_Don't Do This_](https://wiki.postgresql.org/wiki/Don%27t_Do_This). A list of
  tempting mistakes, each with a note on when you may make it anyway.
  _Chapter 1._
- GitLab,
  [_Postmortem of database outage of January 31_](https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/), 2017.
  One safety net after another turns out not to be there. Read it before you
  write your backup plan. _Chapter 21._
- OpenAI,
  [_March 20 ChatGPT outage: Here's what happened_](https://openai.com/index/march-20-chatgpt-outage/), 2023.
  What a pooled connection does when somebody else's answer is still in it.
  _Chapter 19._
- Paul Tarjan,
  [_Scaling your API with rate limiters_](https://stripe.com/blog/rate-limiters),
  Stripe, 2017. Julien Desgats,
  [_How we built rate limiting capable of scaling to millions of domains_](https://blog.cloudflare.com/counting-things-a-lot-of-different-things/),
  Cloudflare, 2017. Two companies that get more traffic than you do, on how
  little a limiter needs. _Chapter 10._
- Jacob Matson and Jelte Fennema-Nio,
  [_Announcing Pg_duckdb Version 1.0_](https://motherduck.com/blog/pg-duckdb-release/),
  MotherDuck, 2025. The vendor's own account of where pg_duckdb helps, and an
  honest one. _Chapter 17._

## The PostgreSQL manual and source

Read the manual of the version you run. The version is in the address, and
search engines love the old ones. The numbers in parentheses are chapters.

- **Release notes and versions**:
  [_PostgreSQL 17 Release Notes_](https://www.postgresql.org/docs/17/release-17.html)
  (1, 6), [_Release 13_](https://www.postgresql.org/docs/13/release-13.html)
  (5), [_Release 18_](https://www.postgresql.org/docs/18/release-18.html) (3, 4,
  5), [_Release 18.6_](https://www.postgresql.org/docs/18/release-18-6.html)
  (18), [_Release 19_](https://www.postgresql.org/docs/19/release-19.html) (1,
  2, 3, 5, 6, 8, 10, 13, 18, 21),
  [_Upgrading a PostgreSQL Cluster_](https://www.postgresql.org/docs/18/upgrading.html)
  (21), [_Versioning Policy_](https://www.postgresql.org/support/versioning/)
  (21).
- **Extensions and tools in the box**:
  [_auto_explain_](https://www.postgresql.org/docs/18/auto-explain.html) (4),
  [_btree_gist_](https://www.postgresql.org/docs/18/btree-gist.html) (3),
  [_earthdistance_](https://www.postgresql.org/docs/18/earthdistance.html) (15),
  [_pageinspect_](https://www.postgresql.org/docs/18/pageinspect.html) (13),
  [_pgbench_](https://www.postgresql.org/docs/18/pgbench.html) (22),
  [_pg_stash_advice_](https://www.postgresql.org/docs/19/pgstashadvice.html)
  (4),
  [_pgcrypto: cryptographic functions_](https://www.postgresql.org/docs/18/pgcrypto.html)
  (19), [_pg_dump_](https://www.postgresql.org/docs/18/app-pgdump.html) (21),
  [_pg_plan_advice_](https://www.postgresql.org/docs/19/pgplanadvice.html) (4),
  [_pg_prewarm_](https://www.postgresql.org/docs/18/pgprewarm.html) (9),
  [_pg_receivewal_](https://www.postgresql.org/docs/18/app-pgreceivewal.html)
  (22), [_pg_rewind_](https://www.postgresql.org/docs/18/app-pgrewind.html)
  (21),
  [_pg_stat_statements_](https://www.postgresql.org/docs/18/pgstatstatements.html)
  (4, 6, 21),
  [_pgstattuple_](https://www.postgresql.org/docs/18/pgstattuple.html) (6),
  [_pg_trgm_](https://www.postgresql.org/docs/18/pgtrgm.html) (13),
  [_pg_upgrade_](https://www.postgresql.org/docs/18/pgupgrade.html) (21),
  [_psql_](https://www.postgresql.org/docs/18/app-psql.html) (2),
  [_tablefunc_](https://www.postgresql.org/docs/18/tablefunc.html) (2),
  [_test_decoding_](https://www.postgresql.org/docs/18/test-decoding.html) (8).
- **Settings**:
  [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html)
  (3, 8, 9, 10, 13, 14, 18, 19, 20),
  [_Connections and Authentication_](https://www.postgresql.org/docs/18/runtime-config-connection.html)
  (21),
  [_Customized Options_](https://www.postgresql.org/docs/18/runtime-config-custom.html)
  (18),
  [_Error Reporting and Logging_](https://www.postgresql.org/docs/18/runtime-config-logging.html)
  (5),
  [_Lock Management_](https://www.postgresql.org/docs/18/runtime-config-locks.html)
  (3),
  [_Query Planning_](https://www.postgresql.org/docs/18/runtime-config-query.html)
  (4, 5),
  [_Replication_](https://www.postgresql.org/docs/18/runtime-config-replication.html)
  (5, 8, 17, 18),
  [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html)
  (1, 2, 5, 9, 17, 21),
  [_Vacuuming_](https://www.postgresql.org/docs/18/runtime-config-vacuum.html)
  (5, 7),
  [_Write Ahead Log_](https://www.postgresql.org/docs/18/runtime-config-wal.html)
  (5, 8, 18, 21).
- **Statements**:
  [_ALTER DEFAULT PRIVILEGES_](https://www.postgresql.org/docs/18/sql-alterdefaultprivileges.html)
  (20), [_ALTER ROLE_](https://www.postgresql.org/docs/18/sql-alterrole.html)
  (20),
  [_ALTER SYSTEM_](https://www.postgresql.org/docs/18/sql-altersystem.html) (4),
  [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html) (1, 3,
  6, 13, 16, 18), [_COPY_](https://www.postgresql.org/docs/18/sql-copy.html) (3,
  21),
  [_CREATE FUNCTION: Writing SECURITY DEFINER Functions Safely_](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY)
  (18, 19, 20),
  [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html) (3,
  4, 16),
  [_CREATE MATERIALIZED VIEW_](https://www.postgresql.org/docs/18/sql-creatematerializedview.html)
  (13),
  [_CREATE POLICY_](https://www.postgresql.org/docs/18/sql-createpolicy.html)
  (19), [_CREATE ROLE_](https://www.postgresql.org/docs/18/sql-createrole.html)
  (21),
  [_CREATE STATISTICS_](https://www.postgresql.org/docs/18/sql-createstatistics.html)
  (6), [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html)
  (3, 5, 9, 10, 22),
  [_CREATE TRIGGER_](https://www.postgresql.org/docs/18/sql-createtrigger.html)
  (18), [_CREATE VIEW_](https://www.postgresql.org/docs/18/sql-createview.html)
  (20), [_DROP INDEX_](https://www.postgresql.org/docs/18/sql-dropindex.html)
  (4), [_EXPLAIN_](https://www.postgresql.org/docs/18/sql-explain.html) (4),
  [_EXPLAIN_](https://www.postgresql.org/docs/19/sql-explain.html) (4),
  [_INSERT_](https://www.postgresql.org/docs/18/sql-insert.html) (3, 10),
  [_MERGE_](https://www.postgresql.org/docs/18/sql-merge.html) (3),
  [_NOTIFY_](https://www.postgresql.org/docs/18/sql-notify.html) (8),
  [_PREPARE_](https://www.postgresql.org/docs/18/sql-prepare.html) (4),
  [_PREPARE TRANSACTION_](https://www.postgresql.org/docs/18/sql-prepare-transaction.html)
  (21),
  [_REFRESH MATERIALIZED VIEW_](https://www.postgresql.org/docs/18/sql-refreshmaterializedview.html)
  (9, 17), [_SELECT_](https://www.postgresql.org/docs/18/sql-select.html) (1, 2,
  7), [_SET_](https://www.postgresql.org/docs/18/sql-set.html) (18, 19),
  [_User-Defined Procedures_](https://www.postgresql.org/docs/18/xproc.html)
  (3).
- **Tables, types, and constraints**:
  [_Arrays_](https://www.postgresql.org/docs/18/arrays.html) (1),
  [_Character Types_](https://www.postgresql.org/docs/18/datatype-character.html)
  (1), [_Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html)
  (0, 1, 3, 4, 6),
  [_Date/Time Types_](https://www.postgresql.org/docs/18/datatype-datetime.html)
  (1, 11),
  [_Enumerated Types_](https://www.postgresql.org/docs/18/datatype-enum.html)
  (1),
  [_Function Volatility Categories_](https://www.postgresql.org/docs/18/xfunc-volatility.html)
  (11, 19),
  [_Generated Columns_](https://www.postgresql.org/docs/18/ddl-generated-columns.html)
  (3, 6, 11, 13),
  [_Geometric Types: Polygons_](https://www.postgresql.org/docs/18/datatype-geometric.html#DATATYPE-POLYGON)
  (15),
  [_Handling of Invalid or Ambiguous Timestamps_](https://www.postgresql.org/docs/18/datetime-invalid-input.html)
  (11),
  [_Identity Columns_](https://www.postgresql.org/docs/18/ddl-identity-columns.html)
  (3), [_JSON Types_](https://www.postgresql.org/docs/18/datatype-json.html) (6,
  9, 20),
  [_Numeric Types_](https://www.postgresql.org/docs/18/datatype-numeric.html)
  (1),
  [_Overview of Trigger Behavior_](https://www.postgresql.org/docs/18/trigger-definition.html)
  (3, 18), [_Privileges_](https://www.postgresql.org/docs/18/ddl-priv.html)
  (20),
  [_Returning Data from Modified Rows_](https://www.postgresql.org/docs/18/dml-returning.html)
  (3),
  [_Row Security Policies_](https://www.postgresql.org/docs/18/ddl-rowsecurity.html)
  (19),
  [_Rules and Privileges_](https://www.postgresql.org/docs/18/rules-privileges.html)
  (19), [_Schemas_](https://www.postgresql.org/docs/18/ddl-schemas.html) (0),
  [_System Columns_](https://www.postgresql.org/docs/18/ddl-system-columns.html)
  (2),
  [_Table Partitioning_](https://www.postgresql.org/docs/18/ddl-partitioning.html)
  (8, 16, 18),
  [_UUID Type_](https://www.postgresql.org/docs/18/datatype-uuid.html) (1).
- **Queries and functions**:
  [_Aggregate Functions_](https://www.postgresql.org/docs/18/functions-aggregate.html)
  (1, 2, 20),
  [_Combining Queries_](https://www.postgresql.org/docs/18/queries-union.html)
  (1),
  [_Comparison Functions and Operators_](https://www.postgresql.org/docs/18/functions-comparison.html)
  (1),
  [_Date/Time Functions and Operators_](https://www.postgresql.org/docs/18/functions-datetime.html)
  (8, 11),
  [_Expression Evaluation Rules_](https://www.postgresql.org/docs/18/sql-expressions.html#SYNTAX-EXPRESS-EVAL)
  (1, 2),
  [_JSON Functions and Operators_](https://www.postgresql.org/docs/18/functions-json.html)
  (6),
  [_Mathematical Functions and Operators_](https://www.postgresql.org/docs/18/functions-math.html)
  (0, 9),
  [_Row and Array Comparisons_](https://www.postgresql.org/docs/18/functions-comparisons.html)
  (2, 4),
  [_Select Lists_](https://www.postgresql.org/docs/18/queries-select-lists.html)
  (1),
  [_Sequence Manipulation Functions_](https://www.postgresql.org/docs/18/functions-sequence.html)
  (3, 8),
  [_Set Returning Functions_](https://www.postgresql.org/docs/18/functions-srf.html)
  (2),
  [_Subquery Expressions_](https://www.postgresql.org/docs/18/functions-subquery.html)
  (1),
  [_System Administration Functions: Configuration Settings Functions_](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-ADMIN-SET)
  (18, 19),
  [_System Information Functions_](https://www.postgresql.org/docs/18/functions-info.html)
  (3, 8, 19),
  [_Table Expressions_](https://www.postgresql.org/docs/18/queries-table-expressions.html)
  (1, 2, 20),
  [_Window Functions_](https://www.postgresql.org/docs/18/functions-window.html)
  (2),
  [_Window Functions_ (tutorial)](https://www.postgresql.org/docs/18/tutorial-window.html)
  (2), [_WITH Queries_](https://www.postgresql.org/docs/18/queries-with.html)
  (2).
- **Text search**:
  [_Controlling Text Search_](https://www.postgresql.org/docs/18/textsearch-controls.html),
  [_Preferred Index Types for Text Search_](https://www.postgresql.org/docs/18/textsearch-indexes.html),
  [_Text Search Dictionaries_](https://www.postgresql.org/docs/18/textsearch-dictionaries.html),
  [_Text Search: Tables and Indexes_](https://www.postgresql.org/docs/18/textsearch-tables.html).
  All in chapter 13.
- **Indexes and plans**:
  [_BRIN Indexes_](https://www.postgresql.org/docs/18/brin.html) (4, 16),
  [_B-Tree Indexes_](https://www.postgresql.org/docs/18/btree.html) (5),
  [_Combining Multiple Indexes_](https://www.postgresql.org/docs/18/indexes-bitmap-scans.html)
  (4), [_GIN Indexes_](https://www.postgresql.org/docs/18/gin.html) (6, 13),
  [_Hash Indexes_](https://www.postgresql.org/docs/18/hash-index.html) (4),
  [_How Parallel Query Works_](https://www.postgresql.org/docs/18/how-parallel-query-works.html)
  (17), [_Index Types_](https://www.postgresql.org/docs/18/indexes-types.html)
  (4, 15),
  [_Index Uniqueness Checks_](https://www.postgresql.org/docs/18/index-unique-checks.html)
  (12),
  [_Indexes and ORDER BY_](https://www.postgresql.org/docs/18/indexes-ordering.html)
  (4),
  [_Index-Only Scans and Covering Indexes_](https://www.postgresql.org/docs/18/indexes-index-only-scans.html)
  (4, 5),
  [_Multicolumn Indexes_](https://www.postgresql.org/docs/18/indexes-multicolumn.html)
  (4),
  [_Operator Classes and Operator Families_](https://www.postgresql.org/docs/18/indexes-opclass.html)
  (4),
  [_Partial Indexes_](https://www.postgresql.org/docs/18/indexes-partial.html)
  (4),
  [_Planner/Optimizer_](https://www.postgresql.org/docs/18/planner-optimizer.html)
  (1, 5),
  [_Populating a Database_](https://www.postgresql.org/docs/18/populate.html)
  (5),
  [_Statistics Used by the Planner_](https://www.postgresql.org/docs/18/planner-stats.html)
  (4),
  [_The Path of a Query_](https://www.postgresql.org/docs/18/query-path.html)
  (5), [_Using EXPLAIN_](https://www.postgresql.org/docs/18/using-explain.html)
  (1, 4).
- **Transactions and locks**:
  [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html)
  (1, 3, 5, 9, 10, 15),
  [_Introduction_](https://www.postgresql.org/docs/18/mvcc-intro.html) (5),
  [_Serialization Failure Handling_](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html)
  (0, 3),
  [_Transaction Isolation_](https://www.postgresql.org/docs/18/transaction-iso.html)
  (3, 6, 8, 10, 15),
  [_Transactions_](https://www.postgresql.org/docs/18/tutorial-transactions.html)
  (3),
  [_Transactions and Identifiers_](https://www.postgresql.org/docs/18/transaction-id.html)
  (8).
- **Storage, logging, and vacuum**:
  [_Asynchronous Commit_](https://www.postgresql.org/docs/18/wal-async-commit.html)
  (5, 10),
  [_Database Page Layout_](https://www.postgresql.org/docs/18/storage-page-layout.html)
  (5), [_Free Space Map_](https://www.postgresql.org/docs/18/storage-fsm.html)
  (5), [_Heap-Only Tuples_](https://www.postgresql.org/docs/18/storage-hot.html)
  (4, 5, 9, 10, 15),
  [_How Connections Are Established_](https://www.postgresql.org/docs/18/connect-estab.html)
  (5),
  [_Monitoring Disk Usage_](https://www.postgresql.org/docs/18/diskusage.html)
  (18),
  [_Routine Vacuuming_](https://www.postgresql.org/docs/18/routine-vacuuming.html)
  (4, 5, 7, 16),
  [_TOAST_](https://www.postgresql.org/docs/18/storage-toast.html) (5, 6),
  [_WAL Configuration_](https://www.postgresql.org/docs/18/wal-configuration.html)
  (5),
  [_Write-Ahead Logging (WAL)_](https://www.postgresql.org/docs/18/wal-intro.html)
  (5).
- **Backup, replication, and monitoring**:
  [_Continuous Archiving and Point-in-Time Recovery_](https://www.postgresql.org/docs/18/continuous-archiving.html)
  (21),
  [_Failover_](https://www.postgresql.org/docs/18/warm-standby-failover.html)
  (21), [_Hot Standby_](https://www.postgresql.org/docs/18/hot-standby.html) (0,
  5, 17),
  [_Logical Decoding Concepts_](https://www.postgresql.org/docs/18/logicaldecoding-explanation.html)
  (8, 18),
  [_Logical Decoding Output Plugins_](https://www.postgresql.org/docs/18/logicaldecoding-output-plugin.html)
  (8),
  [_Logical Replication: Architecture_](https://www.postgresql.org/docs/18/logical-replication-architecture.html)
  (14),
  [_Logical Replication: Security_](https://www.postgresql.org/docs/18/logical-replication-security.html)
  (8),
  [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html)
  (5, 10, 11, 21, 22),
  [_Password Authentication_](https://www.postgresql.org/docs/18/auth-password.html)
  (21),
  [_pg_replication_slots_](https://www.postgresql.org/docs/18/view-pg-replication-slots.html)
  (8, 17, 22),
  [_pg_stats_](https://www.postgresql.org/docs/18/view-pg-stats.html) (16),
  [_Restrictions_](https://www.postgresql.org/docs/18/logical-replication-restrictions.html)
  (5),
  [_Row Filters_](https://www.postgresql.org/docs/18/logical-replication-row-filter.html)
  (21), [_SSL Support_](https://www.postgresql.org/docs/18/libpq-ssl.html) (21),
  [_The Cumulative Statistics System_](https://www.postgresql.org/docs/18/monitoring-stats.html)
  (4, 17).
- **The source**:
  [`async.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/async.c)
  in 18 (8),
  [`async.c`](https://github.com/postgres/postgres/blob/REL_19_STABLE/src/backend/commands/async.c)
  in 19 (8),
  [`buf_internals.h`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/include/storage/buf_internals.h)
  (5),
  [`heapam.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/heapam.c)
  (5),
  [`xlog.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xlog.c)
  (5),
  [_Convert NOT IN sublinks to anti-joins when safe_](https://github.com/postgres/postgres/commit/383eb21eb)
  (1),
  [_execIndexing.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/executor/execIndexing.c)
  (3),
  [_indexcmds.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/indexcmds.c)
  (6),
  [_Locking Tuples_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/README.tuplock)
  (5),
  [_matview.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/matview.c)
  (9),
  [_Notes About Shared Buffer Access Rules_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/storage/buffer/README)
  (5),
  [`pg_upgrade.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/bin/pg_upgrade/pg_upgrade.c)
  (21),
  [`procarray.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/storage/ipc/procarray.c)
  (5),
  [_README_ of the optimizer](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/optimizer/README)
  (5),
  [_README.HOT_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/README.HOT)
  (5),
  [_selfuncs.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/adt/selfuncs.c)
  (6),
  [`snapbuild.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/replication/logical/snapbuild.c)
  (8),
  [_subselect.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/optimizer/plan/subselect.c)
  (1),
  [`vacuumlazy.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/vacuumlazy.c)
  (5),
  [_xact.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xact.c)
  (9, 10).

## Extensions, libraries, and tools

This is the part that ages. We read these pages in December 2026.

- **Citus, pg_cron, pgaudit, and pg_repack**:
  [_Citus_](https://github.com/citusdata/citus) (6),
  [_pgAudit: Open Source PostgreSQL Audit Logging_](https://github.com/pgaudit/pgaudit/blob/REL_18_STABLE/README.md)
  (18), [_pg_cron_](https://github.com/citusdata/pg_cron) (11),
  [_pg_repack_](https://reorg.github.io/pg_repack/) (5),
  [`src/pg_cron.c`](https://github.com/citusdata/pg_cron/blob/v1.6.8/src/pg_cron.c)
  (11).
- **DBOS**: [_DBOS Architecture_](https://docs.dbos.dev/architecture),
  [_DBOS Methods & Variables_](https://docs.dbos.dev/golang/reference/methods),
  [_DBOS Transact for Go_](https://github.com/dbos-inc/dbos-transact-golang),
  [_Steps_](https://docs.dbos.dev/golang/tutorials/step-tutorial),
  [_Transactions and Datasources_](https://docs.dbos.dev/golang/tutorials/transaction-tutorial),
  [_Upgrading Workflow Code_](https://docs.dbos.dev/golang/tutorials/upgrading-workflows),
  [_Workflow Management_](https://docs.dbos.dev/golang/tutorials/workflow-management),
  [_Workflow Recovery_](https://docs.dbos.dev/production/workflow-recovery),
  [_Workflows_](https://docs.dbos.dev/golang/tutorials/workflow-tutorial). All
  in chapter 12.
- **h3-pg and H3**: [_H3: Introduction_](https://h3geo.org/docs/),
  [_h3-pg_](https://github.com/postgis/h3-pg/tree/v4.2.3),
  [_Tables of Cell Statistics Across Resolutions_](https://h3geo.org/docs/core-library/restable).
  All in chapter 15.
- **ParadeDB and pg_textsearch**:
  [_ParadeDB_](https://github.com/paradedb/paradedb),
  [_pg_textsearch_](https://github.com/timescale/pg_textsearch/blob/v1.6.1/README.md),
  [_pg_textsearch: Multi-Field Ranking_](https://github.com/timescale/pg_textsearch#multi-field-ranking).
  All in chapter 13.
- **pg_duckdb and DuckDB**:
  [_Compilation_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/compilation.md),
  [_Foreign tables_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/foreign_tables.md),
  [_pg_duckdb_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/README.md),
  [_Settings_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/settings.md),
  [_Syntax Guide & Gotchas_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/gotchas_and_syntax.md),
  [_Types_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/types.md),
  [_Why DuckDB_](https://duckdb.org/why_duckdb). All in chapter 17.
- **pg_graphql and pg_jsonschema**:
  [_pg_graphql_](https://supabase.github.io/pg_graphql/) (20),
  [_pg_graphql: Configuration_](https://supabase.github.io/pg_graphql/configuration/)
  (20),
  [_pg_jsonschema_](https://github.com/supabase/pg_jsonschema/blob/master/README.md)
  (6).
- **pg_partman**:
  [_How-to guide_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/doc/pg_partman_howto.md),
  [_License_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/LICENSE.txt),
  [_PostgreSQL Partition Manager_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/README.md),
  [_PostgreSQL Partition Manager Extension_](https://github.com/pgpartman/pg_partman/blob/v5.5.1/doc/pg_partman.md).
  All in chapter 16.
- **pgBackRest and Patroni**:
  [_Replication modes_](https://patroni.readthedocs.io/en/latest/replication_modes.html),
  [_Watchdog support_](https://patroni.readthedocs.io/en/latest/watchdog.html),
  [_Reliable PostgreSQL Backup & Restore_](https://pgbackrest.org/). All in
  chapter 21.
- **PgBouncer**: [_Changelog_](https://www.pgbouncer.org/changelog.html) (21),
  [_Configuration_](https://www.pgbouncer.org/config.html) (21),
  [_Features_](https://www.pgbouncer.org/features.html) (8, 10, 19, 21).
- **pgmq and River**:
  [_Dead letter queue_](https://riverqueue.com/docs/pro/dead-letter-queue) (7),
  [_Getting started_](https://riverqueue.com/docs) (7),
  [_Package river: Config_](https://pkg.go.dev/github.com/riverqueue/river#Config)
  (7),
  [_Maintenance services_](https://riverqueue.com/docs/maintenance-services)
  (11), [_Periodic and cron jobs_](https://riverqueue.com/docs/periodic-jobs)
  (11), [_Postgres Message Queue_](https://github.com/pgmq/pgmq) (7),
  [_Writing reliable workers_](https://riverqueue.com/docs/reliable-workers)
  (7).
- **pgvector and the model**:
  [_all-MiniLM-L12-v2_](https://huggingface.co/sentence-transformers/all-MiniLM-L12-v2),
  [_all-MiniLM-L6-v2_](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2),
  [_Changelog_](https://github.com/pgvector/pgvector/blob/v1.0.0/CHANGELOG.md),
  [_pgvector_](https://github.com/pgvector/pgvector/blob/v1.0.0/README.md). All
  in chapter 14.
- **pgx and Go**:
  [_Package argon2_](https://pkg.go.dev/golang.org/x/crypto/argon2) (19),
  [_Package json: Marshal_](https://pkg.go.dev/encoding/json#Marshal) (20),
  [_Package rand_](https://pkg.go.dev/crypto/rand) (19),
  [_Package singleflight_](https://pkg.go.dev/golang.org/x/sync/singleflight)
  (9), [_Package subtle_](https://pkg.go.dev/crypto/subtle) (19),
  [_pgconn_](https://pkg.go.dev/github.com/jackc/pgx/v5/pgconn) (22),
  [_pgx package documentation_](https://pkg.go.dev/github.com/jackc/pgx/v5) (0,
  4, 20, 21).
- **PostGIS and pgRouting**:
  [_<->_](https://postgis.net/docs/manual-3.7/geometry_distance_knn.html),
  [_Data Management: Geography Data Type_](https://postgis.net/docs/manual-3.7/using_postgis_dbmanagement.html#PostGIS_Geography),
  [_Introduction to PostGIS_, the workshop](https://postgis.net/workshops/postgis-intro/),
  [_liblwgeom.h.in_](https://github.com/postgis/postgis/blob/master/liblwgeom/liblwgeom.h.in),
  [_pgRouting Project_](https://pgrouting.org/),
  [_PostGIS Licensing_](https://github.com/postgis/postgis/blob/master/LICENSE.TXT),
  [_Spatial Queries: Using Spatial Indexes_](https://postgis.net/docs/manual-3.7/using_postgis_query.html#using-query-indexes),
  [_ST_AsMVT_](https://postgis.net/docs/manual-3.7/ST_AsMVT.html),
  [_ST_Covers_](https://postgis.net/docs/manual-3.7/ST_Covers.html),
  [_ST_GeomFromGeoJSON_](https://postgis.net/docs/manual-3.7/ST_GeomFromGeoJSON.html),
  [_ST_IsValid_](https://postgis.net/docs/manual-3.7/ST_IsValid.html),
  [_ST_Point_](https://postgis.net/docs/manual-3.7/ST_Point.html). All in
  chapter 15.
- **PostgREST**:
  [_Authentication_](https://docs.postgrest.org/en/v18/references/auth.html),
  [_Configuration_](https://docs.postgrest.org/en/v18/references/configuration.html),
  [_Resource Embedding_](https://docs.postgrest.org/en/v18/references/api/resource_embedding.html),
  [_Schema Cache_](https://docs.postgrest.org/en/v18/references/schema_cache.html),
  [_Schema Isolation_](https://docs.postgrest.org/en/v18/explanations/schema_isolation.html),
  [_Transactions: Impersonated Role Settings_](https://docs.postgrest.org/en/v18/references/transactions.html#impersonated-role-settings).
  All in chapter 20.
- **TimescaleDB**:
  [_About data retention with continuous aggregates_](https://www.tigerdata.com/docs/learn/data-lifecycle/data-retention/data-retention-with-continuous-aggregates),
  [_Compare TimescaleDB editions_](https://www.tigerdata.com/docs/get-started/choose-your-path/timescaledb-editions),
  [_Create a continuous aggregate_](https://www.tigerdata.com/docs/build/continuous-aggregates/create-a-continuous-aggregate),
  [_Timescale License Agreement_](https://github.com/timescale/timescaledb/blob/main/tsl/LICENSE-TIMESCALE),
  [_Understand continuous aggregates_](https://www.tigerdata.com/docs/learn/continuous-aggregates),
  [_Understand hypercore_](https://www.tigerdata.com/docs/learn/columnar-storage/understand-hypercore).
  All in chapter 16.

## Other systems and standards

What we compared Postgres with, in the words of the people who make it.

- **Cloud providers**:
  [_Configure PostgreSQL extensions_](https://cloud.google.com/sql/docs/postgres/extensions)
  on Google Cloud (16),
  [_List of Extensions and Modules by Name_](https://learn.microsoft.com/en-us/azure/postgresql/extensions/concepts-extensions-versions)
  on Azure (16),
  [_Amazon SQS visibility timeout_](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)
  (7),
  [_Choosing workflow type in Step Functions_](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html)
  (12),
  [_Extension versions for Amazon RDS for PostgreSQL_](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html)
  (16),
  [_What is Amazon EventBridge Scheduler?_](https://docs.aws.amazon.com/scheduler/latest/UserGuide/what-is-scheduler.html)
  (11).
- **Docker and Kubernetes**:
  [_CronJob_](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)
  (11),
  [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/)
  (0), [_postgres: Docker Official Image_](https://hub.docker.com/_/postgres)
  (0).
- **Elasticsearch**:
  [_Match query_](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-match-query),
  [_Near real-time search_](https://www.elastic.co/docs/manage-data/data-store/near-real-time-search),
  [_Similarity settings_](https://www.elastic.co/docs/reference/elasticsearch/index-settings/similarity).
  All in chapter 13.
- **InfluxDB and ClickHouse**:
  [_Data retention in InfluxDB 3 Core_](https://docs.influxdata.com/influxdb3/core/reference/internals/data-retention/),
  [_Manage data with TTL (time-to-live)_](https://clickhouse.com/docs/concepts/features/operations/delete/ttl).
  All in chapter 16.
- **Kafka, NATS, and Debezium**:
  [_Debezium connector for PostgreSQL_](https://debezium.io/documentation/reference/stable/connectors/postgresql.html)
  (18), [_Design_](https://kafka.apache.org/43/design/design/) (8),
  [_Introduction_](https://kafka.apache.org/43/getting-started/introduction/)
  (8), [_JetStream_](https://docs.nats.io/nats-concepts/jetstream) (8).
- **Keycloak and Auth0**:
  [_Configuring the database_](https://www.keycloak.org/server/db),
  [_Keycloak_](https://www.keycloak.org),
  [_Understand How Auth0 Organizations Work_](https://auth0.com/docs/manage-users/organizations/organizations-overview).
  All in chapter 19.
- **MongoDB**:
  [_Atomicity and Transactions_](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/),
  [_MongoDB Limits and Thresholds_](https://www.mongodb.com/docs/manual/reference/limits/),
  [_Sharding_](https://www.mongodb.com/docs/manual/sharding/). All in chapter 6.
- **MySQL and RocksDB**:
  [_Buffer Pool_](https://dev.mysql.com/doc/refman/8.4/en/innodb-buffer-pool.html),
  [_Clustered and Secondary Indexes_](https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html),
  [_Compaction_](https://github.com/facebook/rocksdb/wiki/Compaction),
  [_Connection Interfaces_](https://dev.mysql.com/doc/refman/8.4/en/connection-interfaces.html),
  [_Doublewrite Buffer_](https://dev.mysql.com/doc/refman/8.4/en/innodb-doublewrite-buffer.html),
  [_InnoDB Multi-Versioning_](https://dev.mysql.com/doc/refman/8.4/en/innodb-multi-versioning.html).
  All in chapter 5.
- **nginx and systemd**:
  [_Module ngx_http_limit_req_module_](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)
  (10),
  [_systemd.timer_](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)
  (11).
- **OSRM and Valhalla**:
  [_Open Source Routing Machine_](https://project-osrm.org/),
  [_Valhalla Docs_](https://valhalla.github.io/valhalla/). All in chapter 15.
- **OWASP**:
  [_Authentication Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html),
  [_JSON Web Token Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_Cheat_Sheet.html),
  [_Multi Tenant Security Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html),
  [_Password Storage Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html),
  [_Session Management Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
  All in chapter 19.
- **Pinecone and Qdrant**:
  [_Check data freshness_](https://docs.pinecone.io/guides/data/check-data-freshness),
  [_Indexing: Filterable HNSW Index_](https://qdrant.tech/documentation/manage-data/indexing/).
  All in chapter 14.
- **Redis, etcd, and ZooKeeper**:
  [_Diagnosing latency issues_](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/)
  (9),
  [_Distributed Locks with Redis_](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/)
  (10),
  [_etcd versus other key-value stores_](https://etcd.io/docs/v3.6/learning/why/)
  (10), [_INCR_](https://redis.io/docs/latest/commands/incr/) (10),
  [_Key eviction_](https://redis.io/docs/latest/develop/reference/eviction/)
  (9),
  [_ZooKeeper Recipes and Solutions_](https://zookeeper.apache.org/doc/r3.9.3/recipes.html)
  (10).
- **Stripe**:
  [_Advanced error handling_](https://docs.stripe.com/error-low-level),
  [_Idempotent requests_](https://docs.stripe.com/api/idempotent_requests). All
  in chapter 12.
- **Temporal**:
  [_Activity Definition_](https://docs.temporal.io/activity-definition) (12),
  [_Persistence_](https://docs.temporal.io/temporal-service/persistence) (12),
  [_Schedule_](https://docs.temporal.io/schedule) (11),
  [_Temporal Workflow_](https://docs.temporal.io/workflows) (12),
  [_Versioning in the Go SDK_](https://docs.temporal.io/develop/go/workflows/versioning)
  (12), [_Workflow Definition_](https://docs.temporal.io/workflow-definition)
  (12),
  [_Workflow Execution limits_](https://docs.temporal.io/workflow-execution/limits)
  (12).
- **Standards and laws**:
  [_Argon2 Memory-Hard Function_](https://www.rfc-editor.org/rfc/rfc9106.html)
  (19),
  [_Regulation (EU) 2016/679 (General Data Protection Regulation)_](http://publications.europa.eu/resource/celex/32016R0679)
  (18),
  [_RFC 6585: Additional HTTP Status Codes_](https://www.rfc-editor.org/rfc/rfc6585)
  (10),
  [_RFC 9562: Universally Unique IDentifiers (UUIDs)_](https://www.rfc-editor.org/rfc/rfc9562.html)
  (3),
  [_The GeoJSON Format_](https://www.rfc-editor.org/rfc/rfc7946.html#section-3.1.1)
  (15),
  [_Understanding JSON Schema_](https://json-schema.org/understanding-json-schema/)
  (6).
- **Parquet and BigQuery**:
  [_File Format_](https://parquet.apache.org/docs/file-format/),
  [_Loading Parquet data from Cloud Storage_](https://cloud.google.com/bigquery/docs/loading-data-cloud-storage-parquet).
  All in chapter 17.
