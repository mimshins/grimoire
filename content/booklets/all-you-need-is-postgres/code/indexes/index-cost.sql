-- How many pages a plain index scan visits as it fetches more of the orders.
-- Run it while orders has an index that starts with user_id. The last statement
-- reads the whole table, for comparison.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET max_parallel_workers_per_gather = 0;
SET enable_bitmapscan = off;
SET enable_seqscan = off;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders WHERE user_id > 99500;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders WHERE user_id > 99000;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders WHERE user_id > 98000;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders WHERE user_id > 97000;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders WHERE user_id > 96000;

RESET enable_seqscan;
SET enable_indexscan = off;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT sum(total) FROM orders;
