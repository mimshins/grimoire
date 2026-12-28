#!/bin/bash
# LISTEN on one connection and NOTIFY on another, directly or through PgBouncer:
#   docker compose exec db bash /code/ops/doorbell.sh 6432 delivery
[ "$1" = 5432 ] && host=localhost || host=bouncer
PGPASSWORD=delivery psql -XqAt -U delivery "host=$host port=$1 dbname=$2" <<'S' |
LISTEN deliveries;
\! psql -XqAt -U delivery -c "NOTIFY deliveries, 'order 999963'"
SELECT 'still listening';
S
  sed 's/ received from.*//'
