#!/bin/bash
# A hundred push workers connect and hold on to their connections. Can somebody
# still order?   docker compose exec db bash /code/ops/crowd.sh delivery
for _ in {1..100}; do
  psql -XqAt -U "$1" -d delivery -c "SELECT pg_sleep(9)" >/dev/null 2>&1 &
done
sleep 5
echo "push workers inside: $(pgrep -cf "postgres: $1 delivery .*SELECT")"
psql -XAt -U delivery -c "SELECT 'checkout: welcome'" 2>&1 | sed 's/.*FATAL: */checkout: /'
wait
