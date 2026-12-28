-- Chapter 15, the version in core Postgres. Runs on any image.
\set ON_ERROR_STOP on
SET search_path = delivery;

DROP TABLE IF EXISTS courier_latest, zone_outlines;

CREATE TABLE courier_latest (
  courier_id  bigint PRIMARY KEY REFERENCES couriers (id),
  latitude    double precision NOT NULL CHECK (latitude BETWEEN 52 AND 53),
  longitude   double precision NOT NULL CHECK (longitude BETWEEN 13 AND 14),
  recorded_at timestamptz NOT NULL
) WITH (fillfactor = 50);

INSERT INTO courier_latest (courier_id, latitude, longitude, recorded_at)
SELECT DISTINCT ON (courier_id) courier_id, latitude, longitude, recorded_at
FROM courier_positions
ORDER BY courier_id, recorded_at DESC;

CREATE TABLE zone_outlines (
  name    text PRIMARY KEY,
  outline polygon NOT NULL
);

-- Longitude first. The river is the edge that both zones share.
INSERT INTO zone_outlines (name, outline) VALUES
  ('North bank', '((13.20,52.522),(13.28,52.515),(13.32,52.500),(13.37,52.503),
    (13.41,52.494),(13.43,52.470),(13.47,52.455),(13.49,52.440),(13.52,52.430),
    (13.60,52.420),(13.60,52.62),(13.20,52.62))'),
  ('South bank', '((13.20,52.522),(13.28,52.515),(13.32,52.500),(13.37,52.503),
    (13.41,52.494),(13.43,52.470),(13.47,52.455),(13.49,52.440),(13.52,52.430),
    (13.60,52.420),(13.60,52.38),(13.20,52.38))');

CREATE OR REPLACE FUNCTION meters_between(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN 2 * 6371000 * asin(sqrt(
  sind((lat2 - lat1) / 2) ^ 2
  + cosd(lat1) * cosd(lat2) * sind((lon2 - lon1) / 2) ^ 2
));

ANALYZE courier_latest, zone_outlines;
