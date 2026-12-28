#!/bin/bash
# Queues a courier job for about 2,000 orders while it kills the relay and the
# worker over and over, then counts. Run it from the code directory, with
# DATABASE_URL and QUEUE_DATABASE_URL set.
set -euo pipefail
bin=$(mktemp -d)
go build -o "$bin" ./cmd/relay-jobs ./cmd/remote-couriers
main() { docker compose exec -T db psql -U delivery -qAt -c "$1"; }
queue() { docker compose exec -T queue psql -U delivery -qAt -c "$1"; }
start() { "$bin/$1" ${2:+"$2" "$3"} >>"$bin/$1.log" 2>&1 & disown; }
relay() { start relay-jobs -kinds assign_courier; relay=$!; }
worker() { start remote-couriers; worker=$!; }
trap 'kill $relay $worker 2>/dev/null; rm -r "$bin"' EXIT

main "UPDATE orders SET courier_id = NULL WHERE id BETWEEN 998001 AND 1000000 AND status <> 'cancelled'"
main "DELETE FROM idempotency_keys WHERE key LIKE 'job %'"
relay; worker
for n in {0..19}; do
  main "INSERT INTO jobs (kind, payload)
        SELECT 'assign_courier', jsonb_build_object('order_id', id) FROM orders
        WHERE id BETWEEN 998001 AND 1000000 AND status <> 'cancelled' AND id % 20 = $n"
  if ((n % 2)); then kill -9 $relay; relay; else kill -9 $worker; worker; fi
done 2>/dev/null
until [ "$(main "SELECT count(*) FROM jobs WHERE kind = 'assign_courier'")" = 0 ] &&
      [ "$(queue "SELECT count(*) FROM jobs WHERE kind = 'assign_courier'")" = 0 ]; do sleep 1; done

echo "jobs queued:            $(main "SELECT count(*) FROM orders WHERE id BETWEEN 998001 AND 1000000 AND status <> 'cancelled'")"
echo "results written:        $(main "SELECT count(*) FROM idempotency_keys WHERE key LIKE 'job %'")"
echo "repeats stopped:        $(grep -c 'already done' "$bin/remote-couriers.log" || true)"
echo "orders without courier: $(main "SELECT count(*) FROM orders WHERE id BETWEEN 998001 AND 1000000 AND status <> 'cancelled' AND courier_id IS NULL")"
