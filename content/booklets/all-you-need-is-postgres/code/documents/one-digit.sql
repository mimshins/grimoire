-- What it costs to change one digit in a document of 125 kB. The document is a
-- caterer's: every dish of the first hundred restaurants, as offers of one
-- platter. Nothing stays behind.
\set ON_ERROR_STOP on
SET search_path = delivery;

BEGIN;
CREATE TABLE catering (
  id      int PRIMARY KEY,
  price   numeric(10, 2) NOT NULL,
  options jsonb NOT NULL
);

INSERT INTO catering (id, price, options)
SELECT 1, 25.00, jsonb_build_object('allergens', '[]'::jsonb, 'spice', 0,
         'choices', jsonb_build_array(jsonb_build_object(
           'name', 'platter', 'pick', 'any', 'of', jsonb_agg(jsonb_build_object(
             'name', m.name || ' from ' || r.name, 'price', m.price) ORDER BY m.id))))
FROM menu_items AS m
JOIN restaurants AS r ON r.id = m.restaurant_id
WHERE r.id <= 100;

SELECT octet_length(options::text) AS as_text, pg_column_size(options) AS stored,
       (SELECT pg_relation_size(reltoastrelid) / 8192 FROM pg_class
        WHERE oid = 'catering'::regclass) AS toast_pages
FROM catering;

-- Once before the measurement, so that no page is new to the log.
UPDATE catering SET price = 25.50;
UPDATE catering SET options = jsonb_set(options, '{spice}', '1');

EXPLAIN (ANALYZE, WAL, COSTS OFF, TIMING OFF, SUMMARY OFF)
UPDATE catering SET price = 26.00 WHERE id = 1;

EXPLAIN (ANALYZE, WAL, COSTS OFF, TIMING OFF, SUMMARY OFF)
UPDATE catering SET options = jsonb_set(options, '{spice}', '2') WHERE id = 1;
ROLLBACK;
