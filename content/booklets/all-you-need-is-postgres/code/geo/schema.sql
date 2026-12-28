-- Chapter 15: courier locations and delivery zones, with PostGIS.
-- Needs the extensions image. Nothing outside chapter 15 depends on this file,
-- so the core chapters still run on the plain one.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
CREATE EXTENSION IF NOT EXISTS h3 SCHEMA public;
CREATE EXTENSION IF NOT EXISTS h3_postgis SCHEMA public CASCADE;

SET search_path = delivery, public;

DROP TABLE IF EXISTS courier_locations, delivery_zones;

CREATE TABLE courier_locations (
  courier_id  bigint PRIMARY KEY REFERENCES couriers (id),
  location    geography(Point, 4326) NOT NULL,
  recorded_at timestamptz NOT NULL,
  CONSTRAINT courier_locations_in_city CHECK (
    ST_X(location::geometry) BETWEEN 13 AND 14 AND
    ST_Y(location::geometry) BETWEEN 52 AND 53)
) WITH (fillfactor = 50);

INSERT INTO courier_locations (courier_id, location, recorded_at)
SELECT DISTINCT ON (courier_id)
       courier_id, ST_Point(longitude, latitude, 4326), recorded_at
FROM courier_positions
ORDER BY courier_id, recorded_at DESC;

CREATE TABLE delivery_zones (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  area geography(Polygon, 4326) NOT NULL CHECK (ST_IsValid(area::geometry))
);

-- Longitude first. The river is the edge that both zones share.
INSERT INTO delivery_zones (name, area) VALUES
  ('North bank', 'POLYGON((13.20 52.522, 13.28 52.515, 13.32 52.500,
    13.37 52.503, 13.41 52.494, 13.43 52.470, 13.47 52.455, 13.49 52.440,
    13.52 52.430, 13.60 52.420, 13.60 52.62, 13.20 52.62, 13.20 52.522))'),
  ('South bank', 'POLYGON((13.20 52.522, 13.28 52.515, 13.32 52.500,
    13.37 52.503, 13.41 52.494, 13.43 52.470, 13.47 52.455, 13.49 52.440,
    13.52 52.430, 13.60 52.420, 13.60 52.38, 13.20 52.38, 13.20 52.522))');

CREATE INDEX IF NOT EXISTS orders_open_idx ON orders (courier_id)
  WHERE status IN ('placed', 'preparing', 'picked_up');

ANALYZE courier_locations, delivery_zones;
