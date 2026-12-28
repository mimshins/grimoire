-- Chapter 16: courier positions in weekly partitions, and their hourly rollups.
-- The first run copies the table while it is locked. Later runs leave the
-- positions alone, compute their hours again, and keep the hours of weeks that
-- have been dropped.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

BEGIN;

DROP TABLE IF EXISTS position_changes;
DROP FUNCTION IF EXISTS maintain_positions(timestamptz);

SELECT relkind = 'r' AS not_partitioned
FROM pg_class WHERE oid = 'courier_positions'::regclass \gset

\if :not_partitioned
ALTER TABLE courier_positions RENAME TO courier_positions_old;

CREATE TABLE courier_positions (
  courier_id  bigint NOT NULL,
  recorded_at timestamptz NOT NULL,
  latitude    double precision NOT NULL,
  longitude   double precision NOT NULL
) PARTITION BY RANGE (recorded_at);

CREATE TABLE courier_positions_default PARTITION OF courier_positions DEFAULT;
\endif

-- The weeks that exist, read from the catalog. The default partition has no
-- week and isn't listed.
CREATE OR REPLACE VIEW position_partitions AS
SELECT c.relname::text AS name,
       coalesce(substring(b.bounds FROM $$FROM \('([^']+)'\)$$)::timestamptz,
                '-infinity') AS from_at,
       substring(b.bounds FROM $$TO \('([^']+)'\)$$)::timestamptz AS until_at,
       pg_total_relation_size(c.oid) AS bytes
FROM pg_inherits AS i
JOIN pg_class AS c ON c.oid = i.inhrelid
CROSS JOIN LATERAL pg_get_expr(c.relpartbound, c.oid) AS b (bounds)
WHERE i.inhparent = 'courier_positions'::regclass AND b.bounds <> 'DEFAULT';

-- Makes the missing weeks from one moment to another. Rows that fell into the
-- default partition meanwhile move to their week.
CREATE OR REPLACE FUNCTION make_position_partitions(
  since timestamptz, until timestamptz
) RETURNS SETOF text
LANGUAGE plpgsql SET search_path = delivery, pg_temp SET timezone = 'UTC' AS $$
DECLARE
  week timestamptz;
  part text;
BEGIN
  FOR week IN
    SELECT w FROM generate_series(date_trunc('week', since), until,
                                  interval '1 week') AS w
    WHERE NOT EXISTS (SELECT FROM position_partitions
                      WHERE from_at <= w AND until_at > w)
  LOOP
    -- ATTACH takes this lock anyway. Taken first, it lets no new stray in
    -- between moving the old ones and attaching their week.
    LOCK TABLE courier_positions_default IN ACCESS EXCLUSIVE MODE;
    part := 'courier_positions_' || to_char(week, 'YYYYMMDD');
    EXECUTE format('CREATE TABLE %I (LIKE courier_positions INCLUDING ALL)', part);
    EXECUTE format(
      'WITH strays AS (
         DELETE FROM courier_positions_default
         WHERE recorded_at >= %L AND recorded_at < %L RETURNING *)
       INSERT INTO %I SELECT * FROM strays', week, week + interval '1 week', part);
    EXECUTE format(
      'ALTER TABLE courier_positions ATTACH PARTITION %I
       FOR VALUES FROM (%L) TO (%L)', part, week, week + interval '1 week');
    RETURN NEXT part;
  END LOOP;
END;
$$;

CREATE TABLE IF NOT EXISTS position_rollups (
  courier_id bigint NOT NULL REFERENCES couriers (id),
  hour       timestamptz NOT NULL,
  pings      integer NOT NULL,
  meters     double precision NOT NULL,
  first_at   timestamptz NOT NULL,
  last_at    timestamptz NOT NULL,
  PRIMARY KEY (courier_id, hour)
);

-- The hours that somebody wrote to since the last rollup. Duplicates are fine.
CREATE TABLE position_changes (
  courier_id bigint NOT NULL,
  hour       timestamptz NOT NULL
);

CREATE OR REPLACE FUNCTION note_position_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = delivery, pg_temp SET timezone = 'UTC' AS $$
BEGIN
  INSERT INTO position_changes (courier_id, hour)
  SELECT DISTINCT n.courier_id, date_trunc('hour', touched.at)
  FROM new_rows AS n
  CROSS JOIN LATERAL (
    VALUES (n.recorded_at), (n.recorded_at + interval '5 minutes')
  ) AS touched (at);
  RETURN NULL;
END;
$$;

-- Computes the changed hours again from their positions. An hour outside every
-- partition keeps its note, and its rollup stays as it was.
CREATE OR REPLACE FUNCTION roll_up_positions() RETURNS bigint
LANGUAGE plpgsql SET search_path = delivery, pg_temp AS $$
DECLARE
  written bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('roll_up_positions', 0));

  WITH changes AS (
    DELETE FROM position_changes AS c
    USING position_partitions AS p
    WHERE c.hour >= p.from_at AND c.hour < p.until_at
    RETURNING c.courier_id, c.hour
  ), hours AS (
    SELECT DISTINCT courier_id, hour FROM changes ORDER BY hour
  )
  INSERT INTO position_rollups AS r
    (courier_id, hour, pings, meters, first_at, last_at)
  SELECT h.courier_id, h.hour, s.pings, s.meters, s.first_at, s.last_at
  FROM hours AS h
  CROSS JOIN LATERAL (
    SELECT count(*) AS pings, min(recorded_at) AS first_at,
           max(recorded_at) AS last_at,
           coalesce(sum(111320 * sqrt(north ^ 2
             + (east * cos(radians(latitude))) ^ 2))
             FILTER (WHERE gap <= interval '5 minutes'), 0) AS meters
    FROM (
      SELECT recorded_at, latitude,
             recorded_at - lag(recorded_at) OVER w AS gap,
             latitude - lag(latitude) OVER w AS north,
             longitude - lag(longitude) OVER w AS east
      FROM courier_positions
      WHERE courier_id = h.courier_id
        AND recorded_at >= h.hour - interval '5 minutes'
        AND recorded_at < h.hour + interval '1 hour'
      WINDOW w AS (ORDER BY recorded_at)
    ) AS steps
    WHERE recorded_at >= h.hour
  ) AS s
  WHERE s.pings > 0
  ON CONFLICT (courier_id, hour) DO UPDATE
  SET pings = EXCLUDED.pings, meters = EXCLUDED.meters,
      first_at = EXCLUDED.first_at, last_at = EXCLUDED.last_at
  WHERE (r.pings, r.meters) IS DISTINCT FROM (EXCLUDED.pings, EXCLUDED.meters);

  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN written;
END;
$$;

-- Drops the weeks that ended before the given moment, once they're rolled up.
-- The newest week always stays: it tells a week that was dropped from a week
-- that nobody has made yet.
CREATE OR REPLACE FUNCTION drop_position_partitions(before timestamptz)
RETURNS SETOF text
LANGUAGE plpgsql SET search_path = delivery, pg_temp SET timezone = 'UTC' AS $$
DECLARE
  part position_partitions;
  gone timestamptz;
BEGIN
  FOR part IN
    SELECT * FROM position_partitions
    WHERE until_at <= before
      AND until_at < (SELECT max(until_at) FROM position_partitions)
    ORDER BY until_at
  LOOP
    -- DROP takes this lock anyway. Taken first, it lets no write slip in
    -- between the check and the drop.
    LOCK TABLE ONLY courier_positions IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM position_changes
               WHERE hour >= part.from_at AND hour < part.until_at) THEN
      RAISE EXCEPTION '% has hours that are not rolled up', part.name;
    END IF;
    EXECUTE format('DROP TABLE %I', part.name);
    RETURN NEXT part.name;
  END LOOP;

  -- What came too late for its week, or from a clock that is years behind.
  -- A stray that is newer than the oldest week is waiting for a week of its own.
  SELECT least(date_trunc('week', before), min(from_at)) INTO gone
  FROM position_partitions;
  DELETE FROM courier_positions_default WHERE recorded_at < gone;
  DELETE FROM position_changes WHERE hour < gone;
END;
$$;

-- The two nightly jobs. They are separate, so that a drop that can't get its
-- lock doesn't undo the new weeks.

-- Makes four weeks ahead, and any week that earlier runs should have made.
CREATE OR REPLACE FUNCTION prepare_position_weeks(at timestamptz)
RETURNS SETOF text
LANGUAGE plpgsql SET search_path = delivery, pg_temp
SET lock_timeout = '2s' AS $$
BEGIN
  RETURN QUERY SELECT make_position_partitions(
    least(at, (SELECT min(recorded_at) FROM courier_positions_default
               WHERE recorded_at >= least(at - interval '28 days',
                 (SELECT min(from_at) FROM position_partitions)))),
    at + interval '4 weeks');
END;
$$;

-- Drops the weeks that ended more than 28 days ago.
CREATE OR REPLACE FUNCTION forget_position_weeks(at timestamptz)
RETURNS SETOF text
LANGUAGE plpgsql SET search_path = delivery, pg_temp
SET lock_timeout = '2s' AS $$
BEGIN
  PERFORM roll_up_positions();
  RETURN QUERY SELECT drop_position_partitions(at - interval '28 days');
END;
$$;

\if :not_partitioned
SELECT make_position_partitions(min(recorded_at), '2026-12-25 19:00+00')
FROM courier_positions_old \g /dev/null

INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
SELECT courier_id, recorded_at, latitude, longitude
FROM courier_positions_old
ORDER BY recorded_at, courier_id;

DROP TABLE courier_positions_old;

-- Building an index once is cheaper than growing it by four million rows.
ALTER TABLE courier_positions
  ADD PRIMARY KEY (courier_id, recorded_at),
  ADD FOREIGN KEY (courier_id) REFERENCES couriers (id);
CREATE INDEX courier_positions_time_idx ON courier_positions
  USING brin (recorded_at) WITH (pages_per_range = 32, autosummarize = on);
\endif

-- You're probably reading this after the book's November.
SELECT make_position_partitions(now(), now() + interval '4 weeks') \g /dev/null

CREATE OR REPLACE TRIGGER courier_positions_changed
  AFTER INSERT ON courier_positions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION note_position_changes();

COMMIT;

-- Only now the hours that exist. With the trigger in place, a position that
-- arrives meanwhile leaves its own note.
BEGIN;
DELETE FROM position_rollups AS r USING position_partitions AS p
WHERE r.hour >= p.from_at AND r.hour < p.until_at;
INSERT INTO position_changes (courier_id, hour)
SELECT DISTINCT courier_id, date_trunc('hour', recorded_at, 'UTC')
FROM courier_positions;
SELECT roll_up_positions() \g /dev/null
COMMIT;

VACUUM (ANALYZE) courier_positions, position_rollups, position_changes;
