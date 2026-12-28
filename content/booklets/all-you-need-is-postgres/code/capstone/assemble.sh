#!/bin/bash
# Assembles the platform on a seeded database (chapter 22): settings, every
# chapter's schema, a base backup, and a standby. Run it from the code directory,
# with COMPOSE_FILE set as capstone/compose.yaml says.
set -euo pipefail
sql() { docker compose exec -T db psql -U delivery -q "$@"; }

docker compose up -d --wait db
docker compose exec -T -u root db install -d -o postgres /backup /backup/wal
sql -f /code/capstone/settings.sql
# The image lets a standby in only from localhost.
docker compose exec -T db bash -c \
  'grep -q "^host replication delivery all" "$PGDATA/pg_hba.conf" ||
   echo "host replication delivery all scram-sha-256" >>"$PGDATA/pg_hba.conf"'
docker compose restart db
docker compose up -d --wait db
sql -f /code/capstone/schema.sql
sql -v first=2025-11-27 -v last=2026-11-27 -f /code/analytics/rebuild.sql
docker compose exec -T -u postgres db pg_basebackup -U delivery -D /backup/base -c fast
docker compose up -d --wait standby
