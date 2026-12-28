-- Who keeps vacuum from removing dead rows in this database? The oldest one is
-- on top. Sessions in other databases don't count, so they aren't listed. A
-- session without a database can be a standby that sends feedback.
SELECT 'session ' || pid AS who, state AS detail,
       greatest(age(backend_xmin), age(backend_xid)) AS xids_back
FROM pg_stat_activity
WHERE (backend_xmin IS NOT NULL OR backend_xid IS NOT NULL)
  AND (datname = current_database() OR datname IS NULL)
  AND pid <> pg_backend_pid()
UNION ALL
SELECT 'slot ' || slot_name, CASE WHEN active THEN 'active' ELSE 'inactive' END,
       age(xmin)
FROM pg_replication_slots WHERE xmin IS NOT NULL
UNION ALL
SELECT 'slot ' || slot_name, 'system catalogs only', age(catalog_xmin)
FROM pg_replication_slots WHERE catalog_xmin IS NOT NULL
UNION ALL
SELECT 'prepared ' || gid, 'since ' || prepared, age(transaction)
FROM pg_prepared_xacts WHERE database = current_database()
ORDER BY xids_back DESC;
