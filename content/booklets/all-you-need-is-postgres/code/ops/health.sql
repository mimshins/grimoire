-- What needs a person on this instance? No rows means nothing does. The limits
-- are ours: set your own.
WITH checks (problem, detail, bad) AS (
  SELECT 'connections almost used up',
         count(*) || ' of ' || current_setting('max_connections'),
         count(*) > 0.8 * current_setting('max_connections')::int
  FROM pg_stat_activity WHERE backend_type = 'client backend'
  UNION ALL
  SELECT 'transaction open for too long',
         'pid ' || pid || ' for ' || date_trunc('second', now() - xact_start),
         now() - xact_start > interval '5 minutes'
  FROM pg_stat_activity WHERE backend_type = 'client backend'
  UNION ALL
  SELECT 'archive is failing',
         last_failed_wal || ' at ' || date_trunc('second', last_failed_time),
         last_failed_time > coalesce(last_archived_time, '-infinity')
  FROM pg_stat_archiver
  UNION ALL
  SELECT 'no archive', 'archive_mode is off',
         current_setting('archive_mode') = 'off' AND NOT pg_is_in_recovery()
  UNION ALL
  SELECT 'standby is behind',
         application_name || ' by ' || pg_size_pretty(sent_lsn - replay_lsn),
         sent_lsn - replay_lsn > 256 * 1024 * 1024
  FROM pg_stat_replication
  UNION ALL
  SELECT 'slot without a reader',
         slot_name || ' since ' || date_trunc('second', inactive_since),
         NOT active AND inactive_since < now() - interval '5 minutes'
  FROM pg_replication_slots
  UNION ALL
  SELECT 'transaction numbers run out',
         datname || ' is ' || age(datfrozenxid) || ' old',
         age(datfrozenxid) > 500000000
  FROM pg_database
  UNION ALL
  SELECT 'damaged pages', datname || ': ' || checksum_failures, checksum_failures > 0
  FROM pg_stat_database
)
SELECT problem, detail FROM checks WHERE bad;
