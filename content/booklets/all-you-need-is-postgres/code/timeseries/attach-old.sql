-- The migration for a table that is too large to copy: the old table becomes
-- one large partition. Run it before schema.sql, on the unpartitioned table.
-- It rolls back. For the real thing, commit after each step that says so, and
-- end with COMMIT. Then schema.sql adds the functions and the rollups. Repeat
-- your GRANTs on the new table, and create the views on the old one again.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET lock_timeout = '2s';

BEGIN;

-- Step 1, commit. Promise that nothing in here is newer than the boundary.
ALTER TABLE courier_positions ADD CONSTRAINT until_december
  CHECK (recorded_at < '2026-12-07 00:00+00') NOT VALID;

-- Step 2, commit. Reads the whole table, and lets everyone else carry on.
ALTER TABLE courier_positions VALIDATE CONSTRAINT until_december;

-- Step 3, in one transaction. Catalog changes only.
ALTER TABLE courier_positions RENAME TO courier_positions_old;
CREATE TABLE courier_positions (
  LIKE courier_positions_old,
  PRIMARY KEY (courier_id, recorded_at),
  FOREIGN KEY (courier_id) REFERENCES couriers (id)
) PARTITION BY RANGE (recorded_at);
ALTER TABLE courier_positions ATTACH PARTITION courier_positions_old
  FOR VALUES FROM (MINVALUE) TO ('2026-12-07 00:00+00');
ALTER TABLE courier_positions_old DROP CONSTRAINT until_december;
CREATE TABLE courier_positions_default PARTITION OF courier_positions DEFAULT;

SELECT count(*) FROM courier_positions;
ROLLBACK;
