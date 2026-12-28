#!/usr/bin/env bash
# Kills refunds at different moments, and counts what the outside saw. Run it from
# the code directory, with DATABASE_URL set. Options go to the provider:
# flow/crash.sh -forget-keys
# With -refuse, the provider refuses every refund, and the script kills the
# workers on the way back.
# It empties the tables of chapters 7 and 12, and removes refunds made after the
# seed.
set -euo pipefail

bin=$(mktemp -d)
export GOBIN=$bin
go install ./cmd/fake-provider ./cmd/refund ./cmd/refund-worker
"$bin/fake-provider" "$@" 2>"$bin/provider.log" &
provider=$!
disown $provider
pid=
trap 'kill $provider $pid 2>/dev/null; rm -rf "$bin"' EXIT

sql() { docker compose exec -T db psql -U delivery -Atqc "$1" </dev/null; }
worker=("$bin/refund-worker" -lease 2s -settle 1s)

moments=(
  "nothing is killed|"
  "before the kitchen hears|before /kitchen/strike"
  "after the kitchen, not logged|after /kitchen/strike"
  "kitchen logged|before /refunds"
  "after the refund, not logged|after /refunds"
  "refund logged|before INSERT INTO payments"
  "booked, not committed|after INSERT INTO payments"
  "sleep logged, no wake-up yet|after to_jsonb(now()"
  "before the receipt|before /mail"
  "after the receipt, not logged|after /mail"
  "done, not committed|after UPDATE workflows"
)

third=receipts
if [[ " $* " == *" -refuse "* ]]; then
  third="put back"
  moments=(
    "nothing is killed|"
    "refused, not logged|after /refunds"
    "refusal logged|before /kitchen/restore"
    "dish put back, not logged|after /kitchen/restore"
    "undone, not committed|after UPDATE workflows"
  )
fi

sql "TRUNCATE workflows, workflow_steps, idempotency_keys, jobs, jobs_dead;
     DELETE FROM payments WHERE created_at > '2026-11-27 20:00+00'"
sleep 1
kill -0 $provider || { cat "$bin/provider.log"; exit 1; }
printf '%-31s %8s %8s %8s %7s  %s\n' "killed" kitchen refunds "$third" booked status
orders=($(sql "SELECT id FROM orders WHERE status = 'preparing' ORDER BY id LIMIT ${#moments[@]}"))
for i in "${!moments[@]}"; do
  IFS='|' read -r label kill <<<"${moments[$i]}"
  order=${orders[$i]}
  "$bin/refund" -order "$order" -key "crash-$order" >/dev/null
  if [[ -n $kill ]]; then
    { "${worker[@]}" -kill "$kill" 2>>"$bin/worker.log"; } 2>/dev/null || true
  fi
  "${worker[@]}" 2>>"$bin/worker.log" & pid=$!
  until [[ $(sql "SELECT count(*) FROM workflows WHERE status = 'running'") == 0 ]]; do
    sleep 0.2
  done
  kill $pid; wait $pid || true
  read -r kitchen refunds mail restored < <(curl -s http://127.0.0.1:8412/totals)
  [[ $third == receipts ]] && last=$mail || last=$restored
  read -r booked status < <(sql "SELECT count(p.id) || ' ' || w.status FROM workflows AS w
    LEFT JOIN payments AS p ON p.order_id = $order AND p.kind = 'refund'
    WHERE w.id = 'refund-$order-1' GROUP BY w.status")
  printf '%-31s %8s %8s %8s %7s  %s\n' "$label" "$kitchen" "$refunds" "$last" "$booked" "$status"
done
