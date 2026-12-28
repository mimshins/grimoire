#!/usr/bin/env bash
# Counts how many commits share one flush of the write-ahead log, as the number
# of clients grows. Run it from the code directory.
set -euo pipefail
sql() { docker compose exec -T db psql -U delivery -qXAt "$@"; }

sql -c "CREATE TABLE IF NOT EXISTS courier_pings
        (courier_id bigint, at timestamptz DEFAULT now())"
echo "clients commits flushes commits_per_flush"
for clients in 1 2 4 8 16 32; do
  sql -c "SELECT pg_stat_reset_shared('io')" > /dev/null
  commits=$(docker compose exec -T db pgbench -n -U delivery -c "$clients" -j 4 \
    -T "${SECONDS_PER_RUN:-5}" -f /code/internals/ping.sql delivery |
    awk '/actually processed/ { print $NF }')
  sleep 1
  flushes=$(sql -c "SELECT sum(fsyncs) FROM pg_stat_io WHERE object = 'wal'")
  echo "$clients $commits $flushes $(awk "BEGIN { printf \"%.1f\", $commits / $flushes }")"
done
sql -c "DROP TABLE courier_pings"
