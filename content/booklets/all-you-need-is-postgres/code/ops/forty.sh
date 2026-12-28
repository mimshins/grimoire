#!/bin/bash
# Forty clients come through PgBouncer and each runs five short transactions.
# Who's connected to whom?   docker compose exec db bash /code/ops/forty.sh
export PGPASSWORD=delivery PGHOST=bouncer PGPORT=6432 PGUSER=delivery
for _ in {1..40}; do
  for _ in {1..5}; do echo "SELECT pg_sleep(0.05);"; echo "\! sleep 0.3"; done |
    psql -q delivery >/dev/null &
done
sleep 1
psql pgbouncer -XA -c "SHOW POOLS" | awk -F'|' '
  NR == 1 { for (i = 1; i <= NF; i++) at[$i] = i }
  $1 == "delivery" {
    print "clients: " $at["cl_active"] + $at["cl_waiting"] ", server connections: " \
      $at["sv_active"] + $at["sv_idle"] + $at["sv_used"] + $at["sv_tested"] + $at["sv_login"]
  }'
psql -h localhost -p 5432 delivery -XAt -c "
  SELECT 'processes on the server: ' || count(*) FROM pg_stat_activity
  WHERE client_addr IS NOT NULL AND pid <> pg_backend_pid() AND datname = 'delivery'"
wait
