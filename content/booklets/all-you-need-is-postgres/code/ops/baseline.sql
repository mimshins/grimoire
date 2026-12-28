-- Who can get into this instance, and what could they do? Every row is a
-- question for you. An empty result is the goal.
SELECT 'superuser that can log in' AS finding, rolname::text AS detail
FROM pg_roles WHERE rolsuper AND rolcanlogin
UNION ALL
SELECT 'password stored as MD5, or none', rolname::text
FROM pg_authid
WHERE rolcanlogin AND coalesce(rolpassword, '') NOT LIKE 'SCRAM-SHA-256$%'
UNION ALL
SELECT 'no password asked from the network', 'line ' || line_number
FROM pg_hba_file_rules WHERE type <> 'local' AND auth_method = 'trust'
UNION ALL
SELECT 'connections without TLS allowed', 'line ' || line_number || ': ' || address
FROM pg_hba_file_rules
WHERE type IN ('host', 'hostnossl') AND address NOT IN ('127.0.0.1', '::1')
UNION ALL
SELECT 'everyone may create objects in', nspname::text
FROM pg_namespace WHERE has_schema_privilege('public', oid, 'CREATE')
UNION ALL
SELECT 'no page checksums', 'data_checksums is off'
WHERE current_setting('data_checksums') = 'off';
