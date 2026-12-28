-- How much write-ahead log the trigger adds to one minute of positions.
-- Rolls everything back.
\set ON_ERROR_STOP on
SET search_path = delivery;
CHECKPOINT;

BEGIN;
-- Touch the pages once, so that neither count includes full page images.
INSERT INTO courier_positions
SELECT id, '2026-11-28 12:00+00', 52.5, 13.4 FROM couriers WHERE id <= 325;
SELECT pg_current_wal_insert_lsn() AS lsn \gset
INSERT INTO courier_positions
SELECT id, '2026-11-28 12:01+00', 52.5, 13.4 FROM couriers WHERE id <= 325;
SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'lsn') AS with_trigger \gset
ALTER TABLE courier_positions DISABLE TRIGGER courier_positions_changed;
SELECT pg_current_wal_insert_lsn() AS lsn \gset
INSERT INTO courier_positions
SELECT id, '2026-11-28 12:02+00', 52.5, 13.4 FROM couriers WHERE id <= 325;
SELECT :with_trigger AS with_trigger,
       pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'lsn') AS without_trigger;
ROLLBACK;
