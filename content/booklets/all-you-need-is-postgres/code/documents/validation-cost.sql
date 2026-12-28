-- What a check adds to an insert: the 38,640 documents of the menu, copied five
-- times into a table with no rules, the CHECKs of chapter 6, or a JSON schema.
-- Needs pg_jsonschema. Prints the middle one of five runs.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET client_min_messages = warning;
\set schema `cat /code/documents/options.schema.json`

CREATE EXTENSION IF NOT EXISTS pg_jsonschema WITH SCHEMA public;
CREATE TEMP TABLE no_rules (options jsonb, spice smallint);
CREATE TEMP TABLE core_checks (
  LIKE menu_items INCLUDING CONSTRAINTS INCLUDING GENERATED);
ALTER TABLE core_checks DROP COLUMN id, DROP COLUMN restaurant_id,
  DROP COLUMN name CASCADE, DROP COLUMN price;
ALTER TABLE core_checks DROP CONSTRAINT IF EXISTS options_schema;
CREATE TEMP TABLE json_schema (
  options jsonb CHECK (jsonb_matches_schema(:'schema', options)), spice smallint);
CREATE TEMP TABLE timing (kind text, ms numeric);

DO $$
DECLARE
  kind text;
  started timestamptz;
BEGIN
  FOR round IN 1..6 LOOP
    FOREACH kind IN ARRAY ARRAY['no_rules', 'core_checks', 'json_schema'] LOOP
      EXECUTE format('TRUNCATE %I', kind);
      started := clock_timestamp();
      EXECUTE format('INSERT INTO %I (options) SELECT options FROM menu_items
                      CROSS JOIN generate_series(1, 5)
                      WHERE options IS NOT NULL', kind);
      -- The first round warms the caches.
      IF round > 1 THEN
        INSERT INTO timing VALUES (kind,
          1000 * extract(epoch FROM clock_timestamp() - started));
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

SELECT kind, round(middle) AS ms,
       round(middle / min(middle) OVER (), 1) AS times,
       round(1000 * middle / (5 * 38640), 2) AS us_per_row
FROM (
  SELECT kind, percentile_cont(0.5) WITHIN GROUP (ORDER BY ms)::numeric AS middle
  FROM timing GROUP BY kind
) AS m
ORDER BY middle;
