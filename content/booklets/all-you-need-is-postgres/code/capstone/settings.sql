-- Chapter 22: the settings of the main instance. ALTER SYSTEM keeps them in the
-- data directory, so the standby and the backup have them too. Needs a restart.
\set ON_ERROR_STOP on
ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements';
ALTER SYSTEM SET archive_mode = on;
ALTER SYSTEM SET archive_command = 'test ! -f /backup/wal/%f && cp %p /backup/wal/%f';
-- Only a server in recovery uses this one, such as a standby that fell behind.
ALTER SYSTEM SET restore_command = 'cp /backup/wal/%f %p';
ALTER SYSTEM SET archive_timeout = '1min';
ALTER SYSTEM SET idle_in_transaction_session_timeout = '10min';
-- Small, so that you can watch it work. Yours should cover a weekend.
ALTER SYSTEM SET max_slot_wal_keep_size = '256MB';
