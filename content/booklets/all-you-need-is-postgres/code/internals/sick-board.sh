#!/usr/bin/env bash
# Sets the scene for the worked example of chapter 5. Solve it before you read
# on, because the answer is in here. The standby has to be running.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:internals/compose.replica.yaml
primary() { docker compose exec -T db psql -U delivery -qXAt "$@"; }
standby() { docker compose exec -T standby psql -U delivery -qXAt "$@"; }

primary -f /code/internals/setup.sql

# Reports on the standby kept being canceled, so somebody turned this on.
standby -c "ALTER SYSTEM SET hot_standby_feedback = on" \
  -c "SELECT pg_reload_conf()" > /dev/null

# And somebody left a report open there.
docker compose exec -d -e PGAPPNAME=weekly-report standby bash -c \
  '(echo "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT sum(total) FROM orders;"
    sleep 86400) | psql -U delivery'
until [ "$(primary -c "SELECT count(xmin) FROM pg_replication_slots")" = 1 ]; do
  sleep 1
done

# The board does what it does every day.
primary -c "DO \$\$
BEGIN
  FOR round IN 1..1000 LOOP
    UPDATE dispatch_board SET eta = eta + interval '1 second';
    COMMIT;
  END LOOP;
END \$\$"
echo "The board is sick. Good luck."
