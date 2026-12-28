-- What happens to a BRIN index when new rows fill the space of deleted ones.
-- Uses a copy of the positions of 150 couriers, and drops it.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;
SET max_parallel_workers_per_gather = 0;
SET enable_seqscan = off;

DROP TABLE IF EXISTS lab_reused;
CREATE TABLE lab_reused WITH (autovacuum_enabled = off) AS
SELECT * FROM courier_positions WHERE courier_id <= 150
ORDER BY recorded_at, courier_id;
CREATE INDEX lab_reused_time ON lab_reused USING brin (recorded_at);
VACUUM (ANALYZE) lab_reused;

\set hour 'recorded_at >= \'2026-11-18 11:00+00\' AND recorded_at < \'2026-11-18 12:00+00\''
\echo Before
SELECT correlation FROM pg_stats WHERE tablename = 'lab_reused' AND attname = 'recorded_at';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT * FROM lab_reused WHERE :hour;

DELETE FROM lab_reused WHERE recorded_at < '2026-11-05 00:00+00';
VACUUM lab_reused;
INSERT INTO lab_reused
SELECT 1 + n % 150, timestamptz '2026-12-01 10:00+00' + n / 150 * interval '1 minute', 52.5, 13.4
FROM generate_series(0, 99999) AS n;
VACUUM (ANALYZE) lab_reused;
\echo Old rows deleted, 100,000 new ones added
SELECT correlation FROM pg_stats WHERE tablename = 'lab_reused' AND attname = 'recorded_at';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT * FROM lab_reused WHERE :hour;

REINDEX INDEX lab_reused_time;
\echo After REINDEX
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT * FROM lab_reused WHERE :hour;

DROP TABLE lab_reused;
