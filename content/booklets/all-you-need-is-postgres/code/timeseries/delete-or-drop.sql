-- Removes one week of positions twice: with DELETE from a plain copy of the
-- table, and with DROP TABLE from the partitioned one. Changes nothing for good.
\set ON_ERROR_STOP on
\pset footer off
SET search_path = delivery, public;
SET client_min_messages = warning;
SET timezone = 'UTC';

CREATE EXTENSION IF NOT EXISTS pgstattuple SCHEMA public;
DROP TABLE IF EXISTS lab_positions;
CREATE TABLE lab_positions (LIKE courier_positions INCLUDING CONSTRAINTS)
  WITH (autovacuum_enabled = off);
INSERT INTO lab_positions SELECT * FROM courier_positions ORDER BY recorded_at, courier_id;
ALTER TABLE lab_positions ADD PRIMARY KEY (courier_id, recorded_at);
CREATE INDEX ON lab_positions USING brin (recorded_at) WITH (pages_per_range = 32);
VACUUM (ANALYZE) lab_positions;
CHECKPOINT;

SELECT pg_total_relation_size('lab_positions') AS size_before,
       pg_current_wal_insert_lsn() AS lsn \gset
DELETE FROM lab_positions
WHERE recorded_at >= '2026-11-02 00:00+00' AND recorded_at < '2026-11-09 00:00+00';
SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'lsn') AS delete_wal,
       pg_current_wal_insert_lsn() AS lsn \gset
SELECT dead_tuple_count AS dead FROM pgstattuple('lab_positions') \gset
VACUUM lab_positions;
SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'lsn') AS vacuum_wal,
       pg_total_relation_size('lab_positions') AS size_after \gset

SELECT sum(bytes) AS parts_before FROM position_partitions \gset
CHECKPOINT;
BEGIN;
SELECT pg_current_wal_insert_lsn() AS lsn \gset
DROP TABLE courier_positions_20261102;
SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'lsn') AS drop_wal,
       (SELECT sum(bytes) FROM position_partitions) AS parts_after \gset
ROLLBACK;

SELECT 'DELETE' AS method, pg_size_pretty(:delete_wal::bigint) AS wal,
       :dead AS dead_rows, pg_size_pretty(:size_before::bigint) AS size_before,
       pg_size_pretty(:size_after::bigint) AS size_after
UNION ALL
SELECT 'then VACUUM', pg_size_pretty(:vacuum_wal::bigint), 0,
       pg_size_pretty(:size_after::bigint), pg_size_pretty(:size_after::bigint)
UNION ALL
SELECT 'DROP TABLE', pg_size_pretty(:drop_wal::bigint), 0,
       pg_size_pretty(:parts_before::bigint), pg_size_pretty(:parts_after::bigint);

DROP TABLE lab_positions;
