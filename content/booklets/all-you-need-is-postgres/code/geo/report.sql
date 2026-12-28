-- pgbench: one courier reports a new position.
\set courier random(1, 600)
\set east random(0, 1000)
INSERT INTO courier_locations AS l (courier_id, location, recorded_at)
VALUES (:courier, ST_Point(13.3 + :east / 5000.0, 52.5, 4326), now())
ON CONFLICT (courier_id) DO UPDATE
SET location = EXCLUDED.location, recorded_at = EXCLUDED.recorded_at
WHERE l.recorded_at < EXCLUDED.recorded_at;
