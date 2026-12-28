-- Weekly partitions, kept by pg_partman. Needs the extensions image.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET timezone = 'UTC';

CREATE SCHEMA IF NOT EXISTS partman;
CREATE EXTENSION IF NOT EXISTS pg_partman SCHEMA partman;

CREATE TABLE positions_pm (LIKE courier_positions INCLUDING ALL)
  PARTITION BY RANGE (recorded_at);

SELECT partman.create_partition(
  'delivery.positions_pm', 'recorded_at', '1 week',
  p_start_partition => to_char(date_trunc('week', now()) - interval '5 weeks', 'YYYY-MM-DD'));

UPDATE partman.part_config
SET retention = '28 days', retention_keep_table = false,
    infinite_time_partitions = true
WHERE parent_table = 'delivery.positions_pm';

CALL partman.run_maintenance_proc();

SELECT partition_tablename FROM partman.show_partitions('delivery.positions_pm');
