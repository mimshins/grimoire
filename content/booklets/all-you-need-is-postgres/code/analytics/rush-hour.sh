#!/bin/bash
# Nine seconds of checkout, 50 orders a second. With a port, two sessions run
# the report over and over on the server that listens there. The new orders are
# removed at the end.
#   docker compose exec db bash /code/analytics/rush-hour.sh 5432
set -euo pipefail
export PGUSER=delivery PGHOST=127.0.0.1
here=$(dirname "$0") log=$(mktemp -d)
last=$(psql -XAtc "SELECT max(id) FROM orders")

cleanup() {
  psql -Xq -v ON_ERROR_STOP=1 -v last="$last" <<'SQL'
BEGIN;
DELETE FROM events WHERE topic = 'payment.succeeded' AND key::bigint > :last;
DELETE FROM payments WHERE order_id > :last;
DELETE FROM order_items WHERE order_id > :last;
DELETE FROM orders WHERE id > :last;
COMMIT;
SQL
  rm -r "$log"
}
trap cleanup EXIT

if [ $# -gt 0 ]; then
  pgbench -n -p "$1" -c 2 -T 10 -f "$here/report.sql" >"$log/report" 2>&1 &
fi
pgbench -n -c 2 -T 9 -R 50 -l --log-prefix="$log/checkout" \
  -f "$here/checkout.sql" >/dev/null
wait
sort -n -k3 "$log"/checkout.* | awk '{ ms[NR] = $3 / 1000 }
  END { printf "%d checkouts, median %.1f ms, p95 %.1f ms\n",
        NR, ms[int(NR * 0.5)], ms[int(NR * 0.95)] }'
if [ $# -gt 0 ]; then
  sed -n 's/^number of transactions actually processed: /reports: /p' "$log/report"
fi
