---
title: Glossary
summary:
  Every term the book defines, in a sentence, with the page that explains it.
type: appendix
status: reviewed
tags: [postgresql, reference]
last-verified: 2026-12-30
chapter: E
---

# Glossary

A sentence is enough to remind you of something you've read. If one of these
surprises you, it isn't enough, and the link leads to the scene where the word
was needed. Where two chapters are named, the first one defines the term and the
second puts it to work.

## A to C

- **actor**: The person or job on whose behalf a change is made, as named by the
  application. [Chapter 18](./audit-and-change-capture.md#how-it-works).
- **advisory lock**: A lock on a number whose meaning only the application
  knows. [Chapter 9](./cache.md#one-builder-at-a-time),
  [chapter 10](./locks-and-rate-limiting.md#a-lock-on-a-number).
- **anti-join**: Keeps a row if it has no match on the other side.
  [Chapter 1](./reading-queries.md#every-join-answers-a-question).
- **API contract**: What clients may rely on: which fields exist, what they're
  called, and what they mean.
  [Chapter 20](./api-layer.md#a-schema-for-outsiders).
- **Argon2id**: A password hash that is slow on purpose and needs a block of
  memory for each guess.
  [Chapter 19](./auth-and-multi-tenancy.md#passwords-made-expensive-on-purpose).
- **at-least-once delivery**: A promise that every job runs, and a warning that
  it may run twice. [Chapter 7](./message-queue.md#a-job-can-run-twice).
- **audit log**: A record of who changed what, kept for somebody who asks later.
  [Chapter 18](./audit-and-change-capture.md#how-it-works).
- **`auto_explain`**: The module that writes the plans of slow statements to the
  server's log.
  [Chapter 4](./indexes-explain-optimization.md#find-the-query-first).
- **backend**: The server process that serves one client connection.
  [Chapter 5](./internals.md#one-process-per-connection).
- **backfill**: Filling a new column for old rows, in small transactions.
  [Chapter 3](./writing-data-and-schemas.md#fill-a-column-in-small-bites).
- **base backup**: A copy of the data directory, taken while the server runs.
  [Chapter 21](./from-one-instance-to-many.md#2210-the-backup-nobody-had-restored).
- **bitmap scan**: Collects row locations from an index first, and then visits
  each page of the table once.
  [Chapter 4](./indexes-explain-optimization.md#why-it-ignores-your-index).
- **BM25**: A ranking formula that weighs how rare a word is, how often it
  occurs, and how long the text is.
  [Chapter 13](./full-text-search.md#what-the-built-in-ranking-measures).
- **bounding box**: The smallest box around a shape, compared first because
  that's cheap. [Chapter 15](./geospatial.md#a-box-first-then-the-truth).
- **BRIN**: An index that keeps a summary, such as the smallest and largest
  value, for each range of pages.
  [Chapter 4](./indexes-explain-optimization.md#five-shapes-besides-the-b-tree),
  [chapter 16](./time-series.md#1-one-table-and-a-tiny-index).
- **buffer cache, or shared buffers**: The memory in which all backends share
  the pages they have read.
  [Chapter 5](./internals.md#eight-kilobytes-at-a-time),
  [chapter 9](./cache.md#the-cache-you-already-have).
- **buffers**: In a plan, the number of page visits a step made: hits in shared
  memory plus reads.
  [Chapter 4](./indexes-explain-optimization.md#ask-postgres-what-it-did).
- **`BYPASSRLS`**: The attribute of a role that ignores every row security
  policy. [Chapter 19](./auth-and-multi-tenancy.md#who-the-policy-ignores).
- **cache stampede**: Many callers rebuild the same expired entry at once.
  [Chapter 9](./cache.md#the-moment-an-entry-expires).
- **change data capture**: Reading a database's changes as a stream, so that
  another system can follow.
  [Chapter 18](./audit-and-change-capture.md#how-it-works).
- **check constraint**: A condition that no row may fail. A null passes it.
  [Chapter 3](./writing-data-and-schemas.md#rules-the-table-can-keep).
- **checkpoint**: The moment when all changed pages have reached the data files,
  so that recovery can start there.
  [Chapter 5](./internals.md#a-commit-waits-for-the-log).
- **column store**: A database that keeps each column by itself, so that a query
  reads only the columns it names.
  [Chapter 17](./analytics.md#rows-and-columns).
- **common table expression (CTE)**: A named query that the rest of the
  statement uses like a table.
  [Chapter 2](./aggregation-windows-ctes.md#a-ctes-name-and-its-cost).
- **compensation**: An action that takes back an earlier step in meaning, such
  as a refund. [Chapter 12](./durable-workflows.md#take-back-what-you-can).
- **containment**: One document contains another if the second fits inside it
  with the same structure.
  [Chapter 6](./document-store.md#a-question-in-the-shape-of-its-answer).
- **continuous aggregate**: TimescaleDB's materialized view that refreshes only
  the time ranges that changed.
  [Chapter 16](./time-series.md#3-timescaledb-or-pg_partman).
- **`COPY`**: Loads or unloads rows in bulk, without a statement for each.
  [Chapter 3](./writing-data-and-schemas.md#a-new-price-list).
- **`CopyFrom`**: The way to stream rows through `COPY` from Go with pgx.
  [Chapter 3](./writing-data-and-schemas.md#ten-thousand-rows-from-go).
- **correlated subquery**: A subquery that uses a column of the query around it.
  [Chapter 1](./reading-queries.md#a-query-inside-a-query).
- **correlation**: How well the order of a column's values agrees with the order
  of the rows on disk, from -1 to 1.
  [Chapter 16](./time-series.md#1-one-table-and-a-tiny-index).
- **cosine similarity**: Close to 1 when two vectors point the same way, and
  near 0 when they have nothing in common.
  [Chapter 14](./vector-search.md#a-text-becomes-a-list-of-numbers).
- **covering index**: An index that holds every column a query needs.
  [Chapter 4](./indexes-explain-optimization.md#an-index-that-answers-alone).
- **`CREATE INDEX CONCURRENTLY`**: Builds an index while others write, and can
  leave an invalid one behind.
  [Chapter 3](./writing-data-and-schemas.md#an-index-without-the-lock).
- **ctid**: A row's address: the number of its page and of its pointer on that
  page. [Chapter 5](./internals.md#a-row-on-a-page).

## D to F

- **data-modifying CTE**: A CTE that inserts, updates, deletes, or merges, and
  passes the rows on through `RETURNING`.
  [Chapter 2](./aggregation-windows-ctes.md#write-and-read-in-one-statement).
- **DBOS**: A library that keeps workflows and their steps in Postgres.
  [Chapter 12](./durable-workflows.md#3-dbos).
- **dead letter**: A job kept aside after its last attempt, for a person to look
  at. [Chapter 7](./message-queue.md#2-leases-retries-and-a-go-worker).
- **deadlock**: Two sessions that each hold a lock the other one wants. Postgres
  ends one of them with error `40P01`.
  [Chapter 3](./writing-data-and-schemas.md#when-to-try-again).
- **deduplication**: Keeping one row for each key, by a rule you can state.
  [Chapter 2](./aggregation-windows-ctes.md#the-export-that-arrived-twice).
- **default partition**: The partition for rows that fit into no other.
  [Chapter 16](./time-series.md#rows-that-belong-nowhere).
- **deferrable constraint**: A constraint that can be checked at the end of the
  transaction.
  [Chapter 3](./writing-data-and-schemas.md#rules-the-table-can-keep).
- **denormalization**: Keeping a second copy of a fact, on purpose, to make a
  read cheaper.
  [Chapter 3](./writing-data-and-schemas.md#where-a-fact-should-live).
- **derived table**: A subquery in `FROM`.
  [Chapter 1](./reading-queries.md#a-query-inside-a-query).
- **deterministic**: Of a workflow, that it takes the same steps in the same
  order when the input and the results are the same.
  [Chapter 12](./durable-workflows.md#start-again-from-the-top).
- **`DISTINCT ON`**: Keeps the first row of each group, in the order you ask
  for. [Chapter 2](./aggregation-windows-ctes.md#where-is-everybody-right-now).
- **domain**: A type built on another one, with a rule attached.
  [Chapter 1](./reading-queries.md#a-status-has-five-values-until-it-has-six).
- **dual write**: One change that has to land in two systems, with no
  transaction over both.
  [Chapter 0](./premise-and-setup.md#one-order-seven-systems).
- **due time**: The moment a run should have started, whenever it really did.
  [Chapter 11](./scheduler.md#a-run-is-a-row).
- **durable timer**: A time to wake up that is stored in the database, so a
  restart doesn't forget it.
  [Chapter 12](./durable-workflows.md#2-a-step-log-with-replay).
- **embedding**: A list of numbers that a model computes for a text, near the
  lists of texts with a similar meaning.
  [Chapter 14](./vector-search.md#a-text-becomes-a-list-of-numbers).
- **enum**: A type with a fixed, ordered list of labels.
  [Chapter 1](./reading-queries.md#a-status-has-five-values-until-it-has-six).
- **event log**: A table that rows are only added to, and that reading doesn't
  empty. [Chapter 8](./event-bus.md#how-it-works).
- **exclusion constraint**: Forbids two rows for which a list of operators all
  say yes, such as the same table at overlapping times.
  [Chapter 3](./writing-data-and-schemas.md#step-4-let-the-table-decide).
- **`EXPLAIN`**: Prints the plan of a statement. With `ANALYZE` it also runs it
  and measures each step.
  [Chapter 4](./indexes-explain-optimization.md#ask-postgres-what-it-did).
- **expression index**: An index on the result of an expression, such as
  `lower(email)`.
  [Chapter 4](./indexes-explain-optimization.md#the-index-cant-see-your-column).
- **extended statistics**: Statistics on several columns together, for columns
  that depend on each other.
  [Chapter 4](./indexes-explain-optimization.md#what-the-planner-believes).
- **facet**: A count of the results by one of their properties.
  [Chapter 13](./full-text-search.md#2-weights-corrections-and-one-go-endpoint).
- **fail open**: To let requests through when the limiter itself doesn't answer.
  [Chapter 10](./locks-and-rate-limiting.md#a-bucket-per-client-in-one-statement).
- **failover**: Making a standby the new primary.
  [Chapter 21](./from-one-instance-to-many.md#2250-the-server-that-came-back).
- **fencing token**: A number that grows with each new holder of a lease, so
  that a late write from an old one can be refused.
  [Chapter 10](./locks-and-rate-limiting.md#the-holder-that-fell-asleep).
- **fixed window**: A limit that counts requests per period and starts again at
  zero when the next one begins.
  [Chapter 10](./locks-and-rate-limiting.md#a-bucket-for-every-client).
- **`FORCE ROW LEVEL SECURITY`**: Applies a table's policies to its owner as
  well. [Chapter 19](./auth-and-multi-tenancy.md#who-the-policy-ignores).
- **freezing**: Marking a row as older than every transaction, so that its
  number no longer matters. [Chapter 5](./internals.md#cleaning-up-after-bram).

## G to K

- **game day**: A failure you cause on purpose, on a day when everybody is
  awake. [Chapter 22](./capstone.md#break-it-on-purpose).
- **gap filling**: Producing every expected hour or day first, and then
  attaching the data.
  [Chapter 2](./aggregation-windows-ctes.md#the-hour-with-no-orders).
- **gaps and islands**: Runs of consecutive values, and the breaks between them.
  [Chapter 2](./aggregation-windows-ctes.md#days-in-a-row).
- **generated column**: A column computed from its own row, on read (virtual) or
  on write (stored).
  [Chapter 3](./writing-data-and-schemas.md#columns-that-compute-themselves).
- **generic plan**: One plan for a prepared statement, made without knowing its
  values.
  [Chapter 4](./indexes-explain-optimization.md#five-good-runs-and-then-a-bad-one).
- **geography**: A shape on the globe, with distances in meters.
  [Chapter 15](./geospatial.md#geometry-and-geography).
- **geometry**: A shape on a flat plane, with distances in the units of its
  coordinates. [Chapter 15](./geospatial.md#geometry-and-geography).
- **GIN**: An index for values with many parts, with one entry per part and a
  list of the rows that have it.
  [Chapter 4](./indexes-explain-optimization.md#five-shapes-besides-the-b-tree),
  [chapter 13](./full-text-search.md#an-index-of-words).
- **GiST**: An index for overlap, containment, and nearest neighbors.
  [Chapter 4](./indexes-explain-optimization.md#five-shapes-besides-the-b-tree).
- **grain**: What one row of a table or a result stands for.
  [Chapter 1](./reading-queries.md#five-questions-for-a-strange-query).
- **great-circle distance**: The shortest way between two points along the
  surface of a sphere.
  [Chapter 15](./geospatial.md#2-a-small-table-and-the-great-circle).
- **group commit**: Several commits that share one flush of the log.
  [Chapter 5](./internals.md#a-commit-waits-for-the-log).
- **grouping set**: One choice of grouping columns, where a query may compute
  several at once.
  [Chapter 2](./aggregation-windows-ctes.md#subtotals-and-two-kinds-of-null).
- **H3**: A grid of hexagons over the globe, with a 64-bit id for each cell.
  [Chapter 15](./geospatial.md#counting-by-hexagon).
- **halfvec**: pgvector's type with two bytes per number.
  [Chapter 14](./vector-search.md#an-index-that-guesses).
- **hash join**: Loads one input into a hash table and streams the other past
  it. [Chapter 4](./indexes-explain-optimization.md#three-ways-to-join).
- **heap**: A Postgres table, whose rows go wherever there is room.
  [Chapter 5](./internals.md#a-row-on-a-page).
- **heartbeat**: Renewing a lease while the work goes on.
  [Chapter 7](./message-queue.md#2-leases-retries-and-a-go-worker).
- **hint bits**: Flags on a row that remember whether its transactions
  committed. [Chapter 5](./internals.md#an-update-leaves-the-old-row-behind).
- **HNSW**: A graph index for vectors, in which each one is linked to near
  neighbors, in layers.
  [Chapter 14](./vector-search.md#exact-approximate-and-what-you-lose).
- **`hot_standby_feedback`**: The setting with which a standby asks the primary
  to keep the row versions its queries still need.
  [Chapter 17](./analytics.md#the-report-that-was-in-the-way).
- **HOT update**: An update whose new version stays on the same page and needs
  no new index entries.
  [Chapter 5](./internals.md#an-update-leaves-the-old-row-behind).
- **hybrid schema**: Columns for what every row has and queries filter on, and a
  document for the rest.
  [Chapter 6](./document-store.md#2-columns-for-what-you-filter-a-document-for-the-rest).
- **hybrid search**: Search by words and by vectors, merged into one list.
  [Chapter 14](./vector-search.md#words-and-meaning-together).
- **hypertable**: TimescaleDB's partitioned table, which makes its own
  partitions. [Chapter 16](./time-series.md#3-timescaledb-or-pg_partman).
- **idempotency key**: A name for a request, the same on every attempt, by which
  the receiver recognizes a repeat.
  [Chapter 12](./durable-workflows.md#the-step-that-nobody-wrote-down).
- **idempotent consumer**: A consumer whose second run of a job changes nothing.
  [Chapter 7](./message-queue.md#a-job-can-run-twice).
- **idle in transaction**: The state of a session that has a transaction open
  and isn't running anything. [Chapter 5](./internals.md#waiting-for-a-lock).
- **index-only scan**: Answers from the index, and visits the table only for
  pages that aren't marked all-visible.
  [Chapter 4](./indexes-explain-optimization.md#an-index-that-answers-alone).
- **`IS DISTINCT FROM`**: Compares two values as if null were an ordinary value.
  [Chapter 1](./reading-queries.md#null-and-the-courier-who-is-not-courier-7).
- **isolation level**: How much a transaction can notice of others that run at
  the same time.
  [Chapter 3](./writing-data-and-schemas.md#what-a-transaction-can-see).
- **iterative scan**: A vector index scan that goes on until the page is full,
  or until its limit.
  [Chapter 14](./vector-search.md#the-filter-that-empties-the-page).
- **IVFFlat**: An index that sorts vectors into lists around centers and reads
  only the nearest lists.
  [Chapter 14](./vector-search.md#an-index-that-guesses).
- **`json_agg`**: Folds many rows into one JSON array, and returns null when
  there are none.
  [Chapter 20](./api-layer.md#one-row-that-is-already-the-answer).
- **JSON path**: A small language for pointing into a document and filtering it.
  [Chapter 6](./document-store.md#2-columns-for-what-you-filter-a-document-for-the-rest).
- **JSON Schema**: A standard for describing the allowed shape of a document.
  [Chapter 6](./document-store.md#3-a-json-schema-checked-on-every-write).
- **`JSON_TABLE`**: Turns the parts of a document into rows and columns.
  [Chapter 6](./document-store.md#2-columns-for-what-you-filter-a-document-for-the-rest).
- **jsonb**: The type that stores a JSON document in parsed form, so that it can
  be searched and indexed.
  [Chapter 6](./document-store.md#one-dish-one-document).
- **`jsonb_path_ops`**: A way to index documents with GIN that hashes each value
  together with the keys that lead to it.
  [Chapter 6](./document-store.md#two-ways-to-index-the-same-document).
- **keyset pagination**: Fetching the next page by comparing with the last sort
  key seen. [Chapter 2](./aggregation-windows-ctes.md#the-next-page).

## L to O

- **late data**: Rows that arrive after their period was summed up.
  [Chapter 16](./time-series.md#a-rollup-that-can-change-its-mind).
- **`LATERAL`**: Lets a subquery in `FROM` use columns of the tables before it.
  [Chapter 1](./reading-queries.md#pairs-grids-and-loops),
  [chapter 20](./api-layer.md#one-row-that-is-already-the-answer).
- **leakproof**: Of a function, that it reveals nothing about its arguments
  except its result. [Chapter 19](./auth-and-multi-tenancy.md#failure-modes).
- **lease, or visibility timeout**: A claim on work that ends at a set time
  unless its holder renews it.
  [Chapter 7](./message-queue.md#a-lock-that-expires),
  [chapter 10](./locks-and-rate-limiting.md#the-holder-that-fell-asleep).
- **lexeme**: A word in the normalized form that a dictionary gives it.
  [Chapter 13](./full-text-search.md#from-text-to-lexemes).
- **lightweight lock**: A short internal lock on a piece of shared memory.
  [Chapter 5](./internals.md#waiting-for-a-lock).
- **line pointer**: A four-byte entry on a page that says where a row is and how
  long it is. [Chapter 5](./internals.md#a-row-on-a-page).
- **`LISTEN` and `NOTIFY`**: A doorbell between sessions, which nobody hears
  unless they're connected. [Chapter 8](./event-bus.md#a-doorbell).
- **lock queue**: The line of requests for a lock, in which a waiting one also
  blocks those behind it.
  [Chapter 3](./writing-data-and-schemas.md#changing-a-table-that-is-in-use).
- **logical decoding**: Turning the write-ahead log back into changes to rows,
  one committed transaction at a time.
  [Chapter 8](./event-bus.md#3-logical-decoding).
- **logical order**: The steps that define a query's result, from `FROM` to
  `LIMIT`, in whatever order Postgres runs them.
  [Chapter 1](./reading-queries.md#the-order-a-query-means).
- **loops**: How often a step of a plan ran. Its time and rows are averages per
  loop.
  [Chapter 4](./indexes-explain-optimization.md#one-word-explains-the-ticket).
- **lost update**: A write based on an old read, which buries what somebody else
  wrote in between.
  [Chapter 3](./writing-data-and-schemas.md#two-people-one-more-chair),
  [chapter 6](./document-store.md#selmas-peppers-and-rubens-sesame).
- **LSN**: A position in the write-ahead log, in bytes.
  [Chapter 5](./internals.md#a-commit-waits-for-the-log).
- **materialized view**: A query whose result is stored until the next refresh.
  [Chapter 9](./cache.md#1-a-materialized-view).
- **`MERGE`**: One statement that inserts, updates, or deletes by comparing a
  table with a list.
  [Chapter 3](./writing-data-and-schemas.md#a-new-price-list).
- **merge join**: Walks two sorted inputs in step.
  [Chapter 4](./indexes-explain-optimization.md#three-ways-to-join).
- **missed-run policy**: What happens to runs that nobody started in time: skip
  them, run once, or run them all.
  [Chapter 11](./scheduler.md#what-to-do-about-the-nights-nobody-was-there).
- **multicolumn index**: An index sorted by its first column, and by the next
  one among equal values.
  [Chapter 4](./indexes-explain-optimization.md#the-order-of-the-columns).
- **MVCC**: Keeping several versions of a row, so that readers and writers don't
  wait for each other.
  [Chapter 5](./internals.md#an-update-leaves-the-old-row-behind).
- **N+1 query**: One query for a list, and one more for each line of it.
  [Chapter 4](./indexes-explain-optimization.md#it-does-the-same-work-again).
- **nearest-neighbor search**: Finding the closest few by walking an index
  outwards from a point.
  [Chapter 15](./geospatial.md#a-box-first-then-the-truth).
- **nested loop**: Runs its second input once for each row of the first.
  [Chapter 4](./indexes-explain-optimization.md#three-ways-to-join).
- **normalization**: Arranging tables so that each fact is written down once.
  [Chapter 3](./writing-data-and-schemas.md#where-a-fact-should-live).
- **`NOT IN`**: A test against a list that is never true once the list contains
  a null. [Chapter 1](./reading-queries.md#nobody-is-free).
- **`NOT VALID`**: Marks a constraint that applies to new writes while the old
  rows are still unchecked.
  [Chapter 3](./writing-data-and-schemas.md#check-the-old-rows-later).
- **`NULL`**: The absence of a value, which makes most comparisons unknown.
  [Chapter 1](./reading-queries.md#null-and-the-courier-who-is-not-courier-7).
- **`NULLS NOT DISTINCT`**: Makes a unique constraint treat two nulls as equal.
  [Chapter 3](./writing-data-and-schemas.md#rules-the-table-can-keep).
- **offset**: A consumer's place in the event log.
  [Chapter 8](./event-bus.md#how-it-works).
- **`ON CONFLICT`**: The part of an `INSERT` that says what to do when the row
  already exists.
  [Chapter 3](./writing-data-and-schemas.md#the-same-review-sent-twice).
- **opaque cursor**: A text that marks the end of a page, which the client sends
  back without reading it. [Chapter 20](./api-layer.md#the-next-page-please).
- **ordered-set aggregate**: An aggregate, such as a percentile, that needs its
  input in a stated order.
  [Chapter 2](./aggregation-windows-ctes.md#an-average-hides-the-bad-evenings).
- **outer join**: A join that keeps rows without a match and fills the missing
  side with nulls.
  [Chapter 1](./reading-queries.md#every-join-answers-a-question).
- **overlap**: A scheduled run that starts while the one before it is still at
  work. [Chapter 11](./scheduler.md#2-a-table-of-schedules-and-a-loop-in-go).

## P to R

- **page**: The 8 kB unit in which Postgres reads, caches, and writes tables and
  indexes. [Chapter 5](./internals.md#a-row-on-a-page).
- **page split**: Dividing a full index page in two.
  [Chapter 5](./internals.md#three-steps-down-an-index).
- **parallel query**: One query whose scans, joins, or sums are shared among
  several processes. [Chapter 17](./analytics.md#more-hands-same-kitchen).
- **Parquet**: A file format that stores data by column.
  [Chapter 17](./analytics.md#a-file-made-of-columns).
- **partial index**: An index with a `WHERE`, which holds only the matching
  rows.
  [Chapter 4](./indexes-explain-optimization.md#an-index-on-the-172-rows-that-matter).
- **partial unique index**: A unique rule for only some of the rows.
  [Chapter 3](./writing-data-and-schemas.md#rules-the-table-can-keep).
- **partition pruning**: Leaving out the partitions that can't match a query's
  condition. [Chapter 16](./time-series.md#a-table-made-of-weeks).
- **partition, of a table**: An ordinary table that holds one range of a
  partitioned table. [Chapter 16](./time-series.md#a-table-made-of-weeks).
- **partition, of a window**: The rows that a window function treats as
  belonging together.
  [Chapter 2](./aggregation-windows-ctes.md#keep-the-rows-and-the-number).
- **peer**: A row that compares equal to another in a window's `ORDER BY`.
  [Chapter 2](./aggregation-windows-ctes.md#two-orders-in-third-place).
- **pending list**: The entries that a GIN index has received and not yet sorted
  in. [Chapter 6](./document-store.md#observe-it).
- **pg_cron**: An extension that runs SQL on cron schedules from inside the
  server. [Chapter 11](./scheduler.md#3-pg_cron).
- **pg_duckdb**: An extension that runs queries in DuckDB inside a backend.
  [Chapter 17](./analytics.md#3-duckdb-inside-postgres).
- **pg_graphql**: An extension that answers GraphQL queries through an SQL
  function. [Chapter 20](./api-layer.md#3-postgrest-or-graphql).
- **pg_jsonschema**: An extension that checks documents against a JSON Schema.
  [Chapter 6](./document-store.md#3-a-json-schema-checked-on-every-write).
- **pg_partman**: An extension that makes and drops partitions on a schedule.
  [Chapter 16](./time-series.md#3-timescaledb-or-pg_partman).
- **pg_prewarm**: An extension that loads tables and indexes into the buffer
  cache. [Chapter 9](./cache.md#3-pg_prewarm-or-an-instance-of-its-own).
- **`pg_snapshot_xmin`**: The lowest transaction number that was still running
  when a snapshot was taken. [Chapter 8](./event-bus.md#where-its-safe-to-read).
- **pg_stat_statements**: The extension that counts statements by their shape,
  with their time and page visits.
  [Chapter 4](./indexes-explain-optimization.md#find-the-query-first).
- **pg_textsearch**: An extension with an index type for BM25.
  [Chapter 13](./full-text-search.md#3-a-bm25-index).
- **pg_trgm**: An extension that compares spellings by their trigrams.
  [Chapter 13](./full-text-search.md#2-weights-corrections-and-one-go-endpoint).
- **`pg_upgrade`**: The program that moves a data directory to a new major
  version.
  [Chapter 21](./from-one-instance-to-many.md#2310-a-new-version-every-year).
- **pgaudit**: An extension that writes what a role ran, or what touched chosen
  columns, to the server's log.
  [Chapter 18](./audit-and-change-capture.md#3-pgaudit-for-reads-wal2json-for-feeds).
- **PgBouncer**: A pooler that lets many clients share a few server connections.
  [Chapter 21](./from-one-instance-to-many.md#2010-a-hundred-chairs).
- **pgcrypto**: An extension with cryptographic functions, among them one for
  password hashes. [Chapter 19](./auth-and-multi-tenancy.md#3-pgcrypto).
- **pgmq**: An extension that offers a message queue as SQL functions.
  [Chapter 7](./message-queue.md#3-pgmq-or-river).
- **pgvector**: The extension that adds vector types, distances, and indexes.
  [Chapter 14](./vector-search.md#2-pgvector-beside-the-menus).
- **pivot**: Turning the values of a column into columns of their own.
  [Chapter 2](./aggregation-windows-ctes.md#a-prep-sheet-with-columns).
- **point-in-time recovery**: Restoring a base backup and replaying the log up
  to a moment of your choice.
  [Chapter 21](./from-one-instance-to-many.md#2210-the-backup-nobody-had-restored).
- **PostGIS**: The extension that adds spatial types, functions, and indexes.
  [Chapter 15](./geospatial.md#geometry-and-geography).
- **PostgREST**: A web server that offers the views, tables, and functions of a
  schema over HTTP. [Chapter 20](./api-layer.md#3-postgrest-or-graphql).
- **probabilistic early refresh**: Each reader may refresh an entry before it
  expires, with a chance that rises as the time comes closer.
  [Chapter 9](./cache.md#refresh-it-before-it-expires).
- **promoted key**: A key of a document that also has a column.
  [Chapter 6](./document-store.md#2-columns-for-what-you-filter-a-document-for-the-rest).
- **pruning**: Removing dead row versions from one page, by whoever comes by.
  [Chapter 5](./internals.md#an-update-leaves-the-old-row-behind).
- **psql**: The command-line client that comes with Postgres.
  [Chapter 0](./premise-and-setup.md#six-commands-for-psql).
- **publication**: A list of tables, kept on the server, whose changes are sent
  to subscribers.
  [Chapter 18](./audit-and-change-capture.md#3-pgaudit-for-reads-wal2json-for-feeds).
- **range type**: One value that holds both ends of a period or interval.
  [Chapter 1](./reading-queries.md#time).
- **read skew**: Two reads that are each correct and don't belong together.
  [Chapter 3](./writing-data-and-schemas.md#what-a-transaction-can-see).
- **recall**: The share of the true nearest neighbors that a search found.
  [Chapter 14](./vector-search.md#exact-approximate-and-what-you-lose).
- **reciprocal rank fusion**: Merges ranked lists by adding up 1 / (60 + place)
  for each result. [Chapter 14](./vector-search.md#words-and-meaning-together).
- **reconciliation**: A query that finds what one instance forgot, by comparing
  it with another.
  [Chapter 21](./from-one-instance-to-many.md#what-can-still-go-wrong).
- **recovery conflict**: A query on a standby that stands in the way of the log,
  and is cancelled when its time is up.
  [Chapter 17](./analytics.md#the-report-that-was-in-the-way).
- **recovery target**: The moment at which a restore stops replaying the log.
  [Chapter 21](./from-one-instance-to-many.md#2210-the-backup-nobody-had-restored).
- **recursive CTE**: A CTE that refers to itself and repeats until a round finds
  no more rows.
  [Chapter 2](./aggregation-windows-ctes.md#follow-a-chain-of-unknown-length).
- **refusal**: A definite no from the other side, which a workflow logs like a
  result. [Chapter 12](./durable-workflows.md#no-is-an-answer-and-silence-isnt).
- **relay**: A program that copies rows from an outbox to another system and
  then deletes them.
  [Chapter 21](./from-one-instance-to-many.md#2125-what-a-split-takes-away).
- **replay**: Running a workflow's function again from the top, with finished
  steps answering from the log.
  [Chapter 12](./durable-workflows.md#start-again-from-the-top).
- **replica identity**: What the log records about the old version of a changed
  row, by default its primary key.
  [Chapter 18](./audit-and-change-capture.md#3-pgaudit-for-reads-wal2json-for-feeds).
- **replication slot**: The server's memory of how far one reader has got in the
  log. [Chapter 5](./internals.md#the-same-bytes-on-another-machine),
  [chapter 8](./event-bus.md#3-logical-decoding).
- **retention**: How long data is kept before it is removed.
  [Chapter 16](./time-series.md#requirements).
- **`RETURNING`**: Gives back the rows that a statement wrote, since 18 with
  their `old` and `new` values.
  [Chapter 3](./writing-data-and-schemas.md#the-same-review-sent-twice).
- **River**: A job queue for Go and other languages that keeps its jobs in
  Postgres. [Chapter 7](./message-queue.md#3-pgmq-or-river).
- **rollup**: A stored row that sums up many finer ones.
  [Chapter 16](./time-series.md#old-questions-need-less-detail),
  [chapter 17](./analytics.md#2-a-rollup-fed-by-the-log).
- **row-level security**: Conditions on a table that decide which rows a role
  can read and write.
  [Chapter 19](./auth-and-multi-tenancy.md#a-filter-that-nobody-has-to-remember).
- **row multiplication**: A join that repeats a row for every match, so that a
  later sum counts it several times.
  [Chapter 1](./reading-queries.md#how-one-order-became-three).
- **row security policy**: One such condition.
  [Chapter 19](./auth-and-multi-tenancy.md#a-filter-that-nobody-has-to-remember).
- **row store**: A database that keeps all columns of a row together.
  [Chapter 17](./analytics.md#rows-and-columns).
- **run**: One due time of a schedule, stored as a row.
  [Chapter 11](./scheduler.md#a-run-is-a-row).
- **running total**: The sum of all rows up to and including the current one.
  [Chapter 2](./aggregation-windows-ctes.md#which-order-passed-the-target).

## S to Z

- **saga**: A long transaction cut into short ones, each with a compensation.
  [Chapter 12](./durable-workflows.md#take-back-what-you-can).
- **salt**: A random value stored with each password hash, so that a guess
  counts against one account only.
  [Chapter 19](./auth-and-multi-tenancy.md#passwords-made-expensive-on-purpose).
- **sargable**: Of a condition, that an index can search for it.
  [Chapter 4](./indexes-explain-optimization.md#the-index-cant-see-your-column).
- **scalar subquery**: A subquery used as a single value.
  [Chapter 1](./reading-queries.md#a-query-inside-a-query).
- **`search_path`**: The schemas in which Postgres looks for a bare name.
  [Chapter 0](./premise-and-setup.md#start-the-database).
- **`security_invoker`**: The option of a view that applies the reader's rights
  and policies instead of the owner's.
  [Chapter 19](./auth-and-multi-tenancy.md#failure-modes).
- **seed script**: The file that fills the book's database, with the same rows
  for everyone. [Chapter 0](./premise-and-setup.md#a-year-of-orders).
- **selectivity**: The share of the rows that a condition keeps.
  [Chapter 4](./indexes-explain-optimization.md#what-the-planner-believes).
- **semi-join**: Keeps a row if it has at least one match, and never repeats it.
  [Chapter 1](./reading-queries.md#every-join-answers-a-question).
- **`SendBatch`**: The way to send many statements together with pgx.
  [Chapter 3](./writing-data-and-schemas.md#ten-thousand-rows-from-go).
- **sequential scan**: Reads a table from its first page to its last.
  [Chapter 4](./indexes-explain-optimization.md#why-it-ignores-your-index).
- **serialization failure**: Error `40001`, after which the transaction can be
  tried again from the start.
  [Chapter 3](./writing-data-and-schemas.md#a-rule-about-many-rows).
- **session token**: A random value in a cookie that stands for a sign-in, of
  which the database keeps only a hash.
  [Chapter 19](./auth-and-multi-tenancy.md#sessions-in-a-table).
- **sessionization**: Grouping events by the length of the silence between them.
  [Chapter 2](./aggregation-windows-ctes.md#how-often-does-reception-go-downstairs).
- **single flight**: One caller builds a value, and the others wait for its
  result. [Chapter 9](./cache.md#one-builder-at-a-time).
- **`SKIP LOCKED`**: Treats a locked row as if it weren't there.
  [Chapter 7](./message-queue.md#how-it-works).
- **skip scan**: Many small searches of one index, one for each value of a first
  column that the query doesn't mention.
  [Chapter 4](./indexes-explain-optimization.md#when-the-first-column-is-missing).
- **sliding window**: A limit over the last minutes, counted from now.
  [Chapter 10](./locks-and-rate-limiting.md#a-limit-you-can-explain-on-the-phone).
- **snapshot**: A note of which transactions had finished at one moment.
  [Chapter 5](./internals.md#an-update-leaves-the-old-row-behind).
- **split brain**: Two servers that both believe they are the primary.
  [Chapter 21](./from-one-instance-to-many.md#2250-the-server-that-came-back).
- **standby, or streaming replica**: A server that replays another server's log
  all day and answers read-only queries.
  [Chapter 5](./internals.md#the-same-bytes-on-another-machine),
  [chapter 17](./analytics.md#1-the-same-query-on-a-replica).
- **`statement_timeout`**: The longest time a statement may run before Postgres
  cancels it. [Chapter 20](./api-layer.md#a-limit-on-patience).
- **stemmer**: A dictionary that cuts off word endings by rule.
  [Chapter 13](./full-text-search.md#from-text-to-lexemes).
- **step log**: A table with the result of every finished step of a workflow.
  [Chapter 12](./durable-workflows.md#start-again-from-the-top).
- **stop word**: A word so common that the dictionary drops it.
  [Chapter 13](./full-text-search.md#from-text-to-lexemes).
- **sweeper**: The job that deletes expired cache entries.
  [Chapter 9](./cache.md#throw-it-away).
- **temporal constraint**: A key or a foreign key over periods of time, new in
  version 18.
  [Chapter 3](./writing-data-and-schemas.md#two-prices-at-the-same-time).
- **tenant**: A customer whose data must stay apart from everyone else's.
  [Chapter 19](./auth-and-multi-tenancy.md#the-problem).
- **tenant context**: The setting that tells the policies for whom a transaction
  runs.
  [Chapter 19](./auth-and-multi-tenancy.md#a-setting-that-outlives-its-request).
- **three-valued logic**: The rule that a condition is true, false, or unknown.
  [Chapter 1](./reading-queries.md#null-and-the-courier-who-is-not-courier-7).
- **time-series**: Measurements that carry the time they were taken, in a table
  that only grows. [Chapter 16](./time-series.md#the-problem).
- **time zone**: A named set of clock rules, such as Europe/Berlin.
  [Chapter 11](./scheduler.md#half-past-two-is-harder-than-it-looks).
- **timeline**: A new branch of the log's history, which begins when a restored
  or promoted server ends its recovery.
  [Chapter 21](./from-one-instance-to-many.md#2210-the-backup-nobody-had-restored).
- **timestamptz**: A moment in time, stored in UTC and shown in the session's
  time zone. [Chapter 1](./reading-queries.md#time).
- **TOAST**: Compressing long values and moving them to a side table.
  [Chapter 5](./internals.md#a-row-on-a-page),
  [chapter 6](./document-store.md#one-digit-forty-kilobytes).
- **token bucket**: A limit in which each request takes a token from a bucket
  that refills at a steady rate.
  [Chapter 10](./locks-and-rate-limiting.md#a-bucket-for-every-client).
- **top-N per group**: The first few rows of each group, in a stated order.
  [Chapter 2](./aggregation-windows-ctes.md#marits-list).
- **transaction mode**: A client holds a server connection from `BEGIN` to
  `COMMIT`, and then gives it back to the pool.
  [Chapter 21](./from-one-instance-to-many.md#2010-a-hundred-chairs).
- **transactional outbox**: A table of messages, written in the transaction of
  the change, that a relay empties.
  [Chapter 8](./event-bus.md#1-an-outbox-and-one-relay).
- **trigger**: A function that Postgres calls when a row is written.
  [Chapter 3](./writing-data-and-schemas.md#code-that-lives-in-the-database).
- **trigram**: A group of three consecutive characters.
  [Chapter 13](./full-text-search.md#2-weights-corrections-and-one-go-endpoint).
- **`ts_rank`**: The built-in score of a text for a search, computed without
  knowing how rare the words are.
  [Chapter 13](./full-text-search.md#what-the-built-in-ranking-measures).
- **tsquery**: A search as lexemes joined by and, or, not, and followed-by.
  [Chapter 13](./full-text-search.md#what-the-customer-typed).
- **tsvector**: A sorted list of a text's lexemes, with their positions and
  weights. [Chapter 13](./full-text-search.md#from-text-to-lexemes).
- **TTL**: How long a cache entry may be used.
  [Chapter 9](./cache.md#a-table-that-may-forget).
- **`UNION ALL`**: Puts two results together and keeps every row, repeated ones
  included. [Chapter 1](./reading-queries.md#union-throws-money-away).
- **`UNLOGGED`**: Marks a table whose changes skip the log, so that a crash
  empties it. [Chapter 9](./cache.md#a-table-that-may-forget).
- **upsert**: Inserts a row, or updates it if it's there, in one statement.
  [Chapter 3](./writing-data-and-schemas.md#the-same-review-sent-twice).
- **UUIDv7**: A UUID that starts with a timestamp, so that new ones sort last.
  [Chapter 3](./writing-data-and-schemas.md#what-to-call-a-row).
- **vacuum**: Removes dead rows and their index entries.
  [Chapter 5](./internals.md#cleaning-up-after-bram).
- **wal2json**: A plugin that turns the decoded log into JSON.
  [Chapter 18](./audit-and-change-capture.md#3-pgaudit-for-reads-wal2json-for-feeds).
- **window frame**: The part of a partition that some window functions look at
  from the current row.
  [Chapter 2](./aggregation-windows-ctes.md#the-frame-and-the-last-value-that-isnt).
- **window function**: Computes over related rows and writes the result on each
  row, without removing any.
  [Chapter 2](./aggregation-windows-ctes.md#keep-the-rows-and-the-number).
- **workflow**: A process of several steps that has to reach its end even if the
  program that runs it doesn't.
  [Chapter 12](./durable-workflows.md#start-again-from-the-top).
- **wraparound**: The day when transaction numbers run out and start again.
  [Chapter 5](./internals.md#cleaning-up-after-bram).
- **write-ahead log (WAL)**: The description of every change, written to disk
  before the change reaches the data files.
  [Chapter 5](./internals.md#a-commit-waits-for-the-log).
- **write skew**: Two transactions that write different rows and together break
  a rule each of them checked.
  [Chapter 3](./writing-data-and-schemas.md#a-rule-about-many-rows).
- **xid8**: A transaction number of 64 bits, which never starts again.
  [Chapter 8](./event-bus.md#2-a-log-that-readers-can-trust).
- **xmin horizon**: The point in the past up to which vacuum may clean, because
  no open snapshot can see further back.
  [Chapter 5](./internals.md#cleaning-up-after-bram).
