#!/bin/bash
# Kills the whole platform with kill -9 every two seconds while customers order
# for twenty, then counts (chapter 22). Run it from the code directory, with
# DATABASE_URL set, fake-provider running, and no other platform.
set -euo pipefail
bin=$(mktemp -d)
go build -o "$bin" ./cmd/platform ./cmd/customers
sql() { docker compose exec -T db psql -U delivery -qAt -c "$1"; }
start() { "$bin/platform" -lease 5s 2>>"$bin/platform.log" & platform=$!; disown; }
trap 'kill $platform 2>/dev/null; rm -r "$bin"' EXIT

since=$(sql "SELECT now()")
start; sleep 1
"$bin/customers" -for 20s -pause 250ms >"$bin/confirmed" & customers=$!
for _ in {1..9}; do sleep 2; kill -9 $platform; start; done
wait $customers
until [ "$(sql "SELECT count(*) FROM jobs WHERE kind = 'assign_courier' AND last_error IS NULL")" = 0 ]
do sleep 1; done

echo "orders confirmed:       $(wc -l <"$bin/confirmed" | tr -d ' ')"
echo "orders in the table:    $(sql "SELECT count(*) FROM orders WHERE placed_at >= '$since'")"
echo "paid exactly once:      $(sql "SELECT count(*) FROM (SELECT order_id FROM payments
                                      WHERE created_at >= '$since' GROUP BY 1 HAVING count(*) = 1)")"
echo "with a courier:         $(sql "SELECT count(courier_id) FROM orders WHERE placed_at >= '$since'")"
echo "waiting for a courier:  $(sql "SELECT count(*) FROM jobs WHERE kind = 'assign_courier'")"
echo "couriers with two:      $(sql "SELECT count(*) FROM (SELECT FROM orders WHERE placed_at >= '$since'
                                      GROUP BY courier_id HAVING count(*) > 1 AND courier_id IS NOT NULL)")"
