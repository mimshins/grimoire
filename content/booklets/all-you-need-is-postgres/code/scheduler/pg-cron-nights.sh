#!/bin/bash
# Takes pg_cron through both clock changes and a crash, on throwaway servers
# whose clocks run 30 times too fast. It takes about three minutes. Run it on
# the image with the extensions, inside the container:
#   docker compose exec -u root db bash /code/scheduler/pg-cron-nights.sh
set -euo pipefail

if [ "$(id -u)" = 0 ]; then
  if ! find /usr/lib -name libfaketime.so.1 | grep -q .; then
    apt-get update -qq || true
    apt-get install -y -qq --no-install-recommends libfaketime >/dev/null
  fi
  exec gosu postgres bash "$0"
fi

export PATH=/usr/lib/postgresql/18/bin:$PATH PGHOST=/tmp PGUSER=postgres
fake=$(find /usr/lib -name libfaketime.so.1 | head -1)

begin() { # begin <port> "<UTC time>"
  LD_PRELOAD=$fake FAKETIME="@$2 x30" \
    pg_ctl -w -D "/tmp/night$1" -l "/tmp/night$1.log" start >/dev/null
}

prepare() { # prepare <port>
  rm -rf "/tmp/night$1"
  initdb -D "/tmp/night$1" -A trust -U postgres >/dev/null
  cat >> "/tmp/night$1/postgresql.conf" <<CONF
port = $1
listen_addresses = ''
unix_socket_directories = '/tmp'
shared_buffers = 32MB
shared_preload_libraries = 'pg_cron'
cron.timezone = 'Europe/Berlin'
cron.use_background_workers = on
CONF
  pg_ctl -w -D "/tmp/night$1" -l "/tmp/night$1.log" start >/dev/null
  psql -p "$1" -q -o /dev/null <<SQL
CREATE EXTENSION pg_cron;
SELECT cron.schedule('invoices', '30 2 * * *', 'SELECT 1');
SELECT cron.schedule('at half past three', '30 3 * * *', 'SELECT 1');
SELECT cron.schedule('long job', '26 2 27 11 *', 'SELECT pg_sleep(3600)');
SQL
  pg_ctl -w -D "/tmp/night$1" stop >/dev/null
}

report() { # report <port> "<title>"
  echo "$2"
  psql -p "$1" <<SQL
SELECT j.jobname, d.status, d.return_message,
       date_trunc('second', d.start_time) AS started,
       to_char(d.start_time AT TIME ZONE 'Europe/Berlin', 'HH24:MI') AS berlin
FROM cron.job_run_details AS d
JOIN cron.job AS j USING (jobid)
ORDER BY d.runid;
SQL
  pg_ctl -w -m fast -D "/tmp/night$1" stop >/dev/null
  rm -rf "/tmp/night$1" "/tmp/night$1.log"
}

for port in 6001 6002 6003; do prepare $port; done
begin 6001 "2026-03-29 00:25:00"
begin 6002 "2026-10-25 00:25:00"
begin 6003 "2026-11-27 01:24:00"
sleep 8 # 01:28 for the third server
pg_ctl -w -m immediate -D /tmp/night6003 stop >/dev/null
begin 6003 "2026-11-27 01:33:00"
sleep 20
report 6003 "27 November, with a crash at 02:28 and the server back at 02:33"
sleep 110 # 01:40 or later for the others
report 6001 "29 March"
report 6002 "25 October"
