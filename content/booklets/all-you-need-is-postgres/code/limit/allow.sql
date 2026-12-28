-- pgbench: one request that is let through, by one of :keys clients.
\set client random(1, :keys)
INSERT INTO rate_buckets AS b (key, tokens, updated_at)
VALUES ('bench:' || :client::int, 1e9::float8 - 1, now())
ON CONFLICT (key) DO UPDATE
SET tokens = least(1e9, b.tokens + extract(epoch FROM now() - b.updated_at)::float8 * 1e9) - 1,
    updated_at = now()
WHERE least(1e9, b.tokens + extract(epoch FROM now() - b.updated_at)::float8 * 1e9) >= 1
RETURNING tokens;
