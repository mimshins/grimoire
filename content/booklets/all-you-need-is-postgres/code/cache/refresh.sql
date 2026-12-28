-- One refresh of a random entry, for pgbench. The text of a menu goes in again.
\set restaurant random(1, 2000)
INSERT INTO cache_entries (key, value, took, expires_at)
SELECT key, value, took, now() + interval '1 hour'
FROM cache_entries WHERE key = 'menu:' || :restaurant
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value, took = EXCLUDED.took, expires_at = EXCLUDED.expires_at;
