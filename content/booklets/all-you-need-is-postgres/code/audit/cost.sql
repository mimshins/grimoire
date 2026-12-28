-- What an audit trigger adds to a price change. Works on a copy of the menu and
-- rolls everything back, so no entry stays in the log.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

BEGIN;
CREATE TABLE cost_items (LIKE menu_items INCLUDING ALL);
INSERT INTO cost_items OVERRIDING SYSTEM VALUE SELECT * FROM menu_items;

CREATE TABLE cost_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT now(),
  table_name text NOT NULL,
  op         text NOT NULL,
  old_row    jsonb,
  new_row    jsonb
);

CREATE FUNCTION cost_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cost_log (table_name, op, old_row, new_row)
  VALUES (TG_TABLE_NAME, TG_OP, to_jsonb(OLD), to_jsonb(NEW));
  RETURN NULL;
END;
$$;

CREATE TEMP TABLE cost (round int, variant text, ms numeric, wal_bytes numeric);

CREATE FUNCTION measure(round int, variant text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  t   timestamptz;
  lsn pg_lsn;
BEGIN
  DROP TRIGGER IF EXISTS cost_row ON cost_items;
  IF variant = 'one log' THEN
    CREATE TRIGGER cost_row AFTER UPDATE ON cost_items
      FOR EACH ROW EXECUTE FUNCTION cost_row();
  ELSIF variant = 'history' THEN
    CREATE TRIGGER cost_row AFTER UPDATE ON cost_items
      FOR EACH ROW EXECUTE FUNCTION audit_row();
  END IF;
  t := clock_timestamp();
  lsn := pg_current_wal_insert_lsn();
  UPDATE cost_items SET price = price + 0.50;
  INSERT INTO cost VALUES (round, variant,
    extract(epoch FROM clock_timestamp() - t) * 1000,
    pg_current_wal_insert_lsn() - lsn);
END;
$$;

SELECT measure(round, variant)
FROM generate_series(1, 3) AS round,
     unnest(ARRAY['no trigger', 'one log', 'history']) AS variant
ORDER BY round \g /dev/null

-- The best of three rounds: the others include page images after a checkpoint.
SELECT variant,
       round(min(wal_bytes) / 40000)     AS wal_bytes_per_change,
       round(min(ms) * 1000 / 40000, 1)  AS microseconds_per_change
FROM cost
GROUP BY variant
ORDER BY variant <> 'no trigger', variant = 'history';
ROLLBACK;

VACUUM audit_log; -- the entries we rolled back still take up space
