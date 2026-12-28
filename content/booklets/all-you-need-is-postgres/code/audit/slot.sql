-- Six rounds of 50 MB of log, first without a slot and then with one that
-- nobody reads. Needs wal_level = logical, and half a gigabyte of free disk.
-- The rounds before the first measurement use up files that earlier work left.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

ALTER SYSTEM SET max_wal_size = '128MB'; -- a small server, for the length of the lab
SELECT pg_reload_conf() \g /dev/null

CREATE TEMP TABLE growth (slot text, round int, bytes bigint);

CREATE PROCEDURE pg_temp.write_log(slot text, rounds int) LANGUAGE plpgsql AS $$
DECLARE
  size_before bigint;
  size_now    bigint;
BEGIN
  FOR round IN 0..rounds LOOP
    IF round > 0 THEN
      PERFORM pg_logical_emit_message(false, 'filler', repeat('x', 1000000))
      FROM generate_series(1, 50);
      COMMIT;
    END IF;
    CHECKPOINT;
    SELECT sum(size) INTO size_now FROM pg_ls_waldir();
    INSERT INTO growth VALUES (slot, round, size_now);
    COMMIT;
    EXIT WHEN slot = 'warm-up' AND size_now >= size_before;
    size_before := size_now;
  END LOOP;
END;
$$;

CALL pg_temp.write_log('warm-up', 20);
CALL pg_temp.write_log('no slot', 6);
SELECT pg_create_logical_replication_slot('forgotten', 'pgoutput') \g /dev/null
CALL pg_temp.write_log('unread slot', 6);

SELECT round,
       pg_size_pretty(max(bytes) FILTER (WHERE slot = 'no slot'))     AS no_slot,
       pg_size_pretty(max(bytes) FILTER (WHERE slot = 'unread slot')) AS unread_slot
FROM growth
WHERE slot <> 'warm-up'
GROUP BY round
ORDER BY round;

ALTER SYSTEM RESET max_wal_size;
SELECT pg_reload_conf() \g /dev/null
