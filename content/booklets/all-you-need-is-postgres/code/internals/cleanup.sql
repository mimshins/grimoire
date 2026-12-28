-- Removes everything chapter 5 made.
SET client_min_messages = warning;
DROP TABLE IF EXISTS dispatch_board, courier_pings, lab_sequential, lab_random,
  lab_sick, lab_columns, lab_log, lab_handovers;
DROP EXTENSION IF EXISTS pageinspect, pg_buffercache, pg_freespacemap,
  pg_visibility, pg_walinspect, pgstattuple;
-- Stop the standby first. A slot in use can't be dropped.
SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots
WHERE slot_name = 'standby' AND NOT active;
RESET client_min_messages;
