FROM postgres:18

ARG TARGETARCH
ARG PGMQ=1.13.2
ARG JSONSCHEMA=0.3.4
ARG GRAPHQL=1.6.3
ARG DUCKDB=1.2.3

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl \
      postgresql-18-cron postgresql-18-h3 postgresql-18-partman \
      postgresql-18-pg-textsearch postgresql-18-pgaudit postgresql-18-pgvector \
      postgresql-18-postgis-3 postgresql-18-wal2json; \
    curl -fsSL https://packagecloud.io/timescale/timescaledb/gpgkey -o /etc/apt/trusted.gpg.d/timescaledb.asc; \
    echo "deb https://packagecloud.io/timescale/timescaledb/debian/ trixie main" > /etc/apt/sources.list.d/timescaledb.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends timescaledb-2-postgresql-18; \
    cd /tmp; \
    for ext in "pg_jsonschema $JSONSCHEMA" "pg_graphql $GRAPHQL"; do \
      set -- $ext; \
      curl -fsSLO "https://github.com/supabase/$1/releases/download/v$2/$1-v$2-pg18-$TARGETARCH-linux-gnu.deb"; \
      apt-get install -y "./$1-v$2-pg18-$TARGETARCH-linux-gnu.deb"; \
    done; \
    curl -fsSL "https://github.com/pgmq/pgmq/archive/refs/tags/v$PGMQ.tar.gz" | tar xz; \
    cp "pgmq-$PGMQ/pgmq-extension/pgmq.control" /usr/share/postgresql/18/extension/; \
    cp "pgmq-$PGMQ/pgmq-extension/sql/pgmq.sql" "/usr/share/postgresql/18/extension/pgmq--$PGMQ.sql"; \
    curl -fsSL -o duckdb.tar.gz "https://github.com/duckdb/pg_duckdb/releases/download/v$DUCKDB/pg_duckdb-pg18-linux-$(uname -m).tar.gz"; \
    mkdir duckdb; tar xzf duckdb.tar.gz -C duckdb; \
    find duckdb -name '*.so' -exec cp {} /usr/lib/postgresql/18/lib/ \;; \
    find duckdb \( -name '*.control' -o -name '*.sql' \) -exec cp {} /usr/share/postgresql/18/extension/ \;; \
    rm -rf /tmp/* /var/lib/apt/lists/*

# The pg_graphql package links into /var/lib/postgresql, which the data volume hides.
RUN find /usr/share/postgresql/18 /usr/lib/postgresql/18 -type l -lname '*var/lib/postgresql*' \
      -exec sh -c 'for f; do cp --remove-destination "$(readlink -f "$f")" "$f"; done' _ {} +
