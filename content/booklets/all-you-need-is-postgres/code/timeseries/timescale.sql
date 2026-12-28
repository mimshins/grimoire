-- The same positions as a TimescaleDB hypertable. Needs the extensions image,
-- started with PRELOAD=timescaledb. It copies the positions and leaves the
-- real table alone.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET timezone = 'UTC';
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS timescaledb SCHEMA public;

CREATE TABLE positions_ts (
  courier_id  bigint NOT NULL,
  recorded_at timestamptz NOT NULL,
  latitude    double precision NOT NULL,
  longitude   double precision NOT NULL,
  PRIMARY KEY (courier_id, recorded_at)
) WITH (
  timescaledb.hypertable,
  timescaledb.partition_column = 'recorded_at',
  timescaledb.chunk_interval = '7 days',
  timescaledb.segmentby = 'courier_id',
  timescaledb.orderby = 'recorded_at'
);

INSERT INTO positions_ts
SELECT * FROM courier_positions ORDER BY recorded_at, courier_id;

SELECT count(*) AS chunks, pg_size_pretty(hypertable_size('positions_ts')) AS size
FROM show_chunks('positions_ts');

SELECT format('CALL convert_to_columnstore(%L)', c)
FROM show_chunks('positions_ts') AS c \gexec

SELECT pg_size_pretty(before_compression_total_bytes) AS before,
       pg_size_pretty(after_compression_total_bytes) AS after
FROM hypertable_columnstore_stats('positions_ts');
