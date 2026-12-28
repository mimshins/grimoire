-- Chapter 18: the audit log, and the publication for change feeds.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = error; -- wal_level may still be replica

DROP PUBLICATION IF EXISTS delivery_changes;
DROP TABLE IF EXISTS audit_log;
DROP FUNCTION IF EXISTS audit_row() CASCADE;
DROP FUNCTION IF EXISTS row_as_of(regclass, bigint, timestamptz);
DROP FUNCTION IF EXISTS add_audit_partition(date);

-- Owns the log and the trigger function. Nobody signs in as this role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'audit_owner') THEN
    CREATE ROLE audit_owner NOLOGIN;
  END IF;
END;
$$;
GRANT USAGE, CREATE ON SCHEMA delivery TO audit_owner; -- it owns new partitions

CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY,
  changed_at timestamptz NOT NULL,
  actor      text,
  request_id text,
  db_user    text NOT NULL,
  op         text NOT NULL CHECK (op IN ('INSERT', 'UPDATE', 'DELETE')),
  table_name text NOT NULL,
  row_id     bigint NOT NULL,
  old_row    jsonb,
  new_values jsonb,
  PRIMARY KEY (changed_at, id)
) PARTITION BY RANGE (changed_at);

CREATE INDEX audit_log_row_idx ON audit_log (table_name, row_id, changed_at);

CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;
ALTER TABLE audit_log OWNER TO audit_owner; -- does not reach the partitions
ALTER TABLE audit_log_default OWNER TO audit_owner;

CREATE FUNCTION add_audit_partition(month date) RETURNS void
LANGUAGE plpgsql SET timezone = 'UTC' AS $$
DECLARE
  starts timestamptz := date_trunc('month', month::timestamptz);
  name   text := 'audit_log_' || to_char(starts, 'YYYY_MM');
BEGIN
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF audit_log
     FOR VALUES FROM (%L) TO (%L)', name, starts, starts + interval '1 month');
  EXECUTE format('ALTER TABLE %I OWNER TO audit_owner', name);
END;
$$;

SELECT add_audit_partition((now() + n * interval '1 month')::date)
FROM generate_series(0, 2) AS n \g /dev/null

-- The trigger's arguments are columns to leave out of the log.
CREATE FUNCTION audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
DECLARE
  hidden text[] := coalesce(TG_ARGV, '{}');
  before jsonb := to_jsonb(OLD) - hidden;
  after  jsonb := to_jsonb(NEW) - hidden;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD IS NOT DISTINCT FROM NEW THEN
    RETURN NULL;
  END IF;

  INSERT INTO audit_log (changed_at, actor, request_id, db_user, op,
                         table_name, row_id, old_row, new_values)
  VALUES (
    clock_timestamp(),
    nullif(current_setting('app.actor', true), ''),
    nullif(current_setting('app.request_id', true), ''),
    session_user,
    TG_OP,
    TG_TABLE_NAME,
    (coalesce(after, before) ->> 'id')::bigint,
    before,
    CASE TG_OP
      WHEN 'INSERT' THEN after
      WHEN 'UPDATE' THEN (
        SELECT coalesce(jsonb_object_agg(n.key, n.value), '{}')
        FROM jsonb_each(after) AS n
        WHERE n.value IS DISTINCT FROM before -> n.key)
    END
  );
  RETURN NULL;
END;
$$;

CREATE FUNCTION row_as_of(tbl regclass, id bigint, at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  answer jsonb;
BEGIN
  SELECT a.old_row INTO answer
  FROM audit_log AS a
  WHERE a.table_name = (SELECT c.relname FROM pg_class AS c WHERE c.oid = tbl)
    AND a.row_id = row_as_of.id
    AND a.changed_at > at
  ORDER BY a.changed_at, a.id
  LIMIT 1;

  IF NOT FOUND THEN
    EXECUTE format('SELECT to_jsonb(t) FROM %s AS t WHERE t.id = $1', tbl)
    INTO answer USING row_as_of.id;
  END IF;
  RETURN answer;
END;
$$;

ALTER FUNCTION audit_row() OWNER TO audit_owner;
REVOKE ALL ON FUNCTION audit_row() FROM PUBLIC;

-- menu_items.search is computed from other columns (chapter 13).
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION audit_row('search');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON restaurants
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION audit_row('email', 'full_name');

ALTER TABLE menu_items ENABLE ALWAYS TRIGGER audit_row;
ALTER TABLE restaurants ENABLE ALWAYS TRIGGER audit_row;
ALTER TABLE users ENABLE ALWAYS TRIGGER audit_row;

CREATE PUBLICATION delivery_changes
  FOR TABLE menu_items, restaurants, orders, payments,
            users (id, created_at), audit_log
  WITH (publish_via_partition_root = true);
