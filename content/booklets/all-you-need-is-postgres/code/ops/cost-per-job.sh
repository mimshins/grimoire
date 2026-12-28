#!/bin/bash
# What does one push job cost the main instance, with the queue inside and with
# a relay? Run it from the code directory like kill-test.sh, with nothing else
# going on. It empties jobs on both instances.
set -euo pipefail
bin=$(mktemp -d)
go build -o "$bin" ./cmd/relay-jobs
main() { docker compose exec -T db psql -U delivery -qAt -c "$1"; }
count() {
  main "SELECT pg_current_wal_insert_lsn() - '0/0',
        (SELECT sum(fsyncs) FROM pg_stat_io WHERE object = 'wal')" | tr '|' ' '
}
enqueue="INSERT INTO jobs (kind, payload) VALUES ('send_push', jsonb_build_object(
  'user_id', 14571, 'text', 'It''s raining. Dinner is 5.00 off until ten.'));"
bench() { docker compose exec -T db pgbench -U delivery -n -c 1 "$@" >/dev/null 2>&1; }
enqueue() { echo $enqueue | bench -t 2000 -f /dev/stdin delivery; }
measure() { # name, command
  local w0 f0 w1 f1
  read -r w0 f0 < <(count)
  $2
  sleep 3
  read -r w1 f1 < <(count)
  echo "$1: $(((w1 - w0) / 2000)) bytes, $(((f1 - f0 + 1000) / 2000)) flushes"
}
inside() { enqueue; bench -t 2000 -f /code/ops/push.sql delivery; }

main "TRUNCATE jobs"
enqueue; main "TRUNCATE jobs"
measure "queue inside" inside
"$bin/relay-jobs" -kinds send_push >"$bin/log" 2>&1 & relay=$!; disown
trap 'kill $relay 2>/dev/null; rm -r "$bin"' EXIT
measure "with a relay" enqueue
docker compose exec -T queue psql -U delivery -qAt -c "TRUNCATE jobs"
