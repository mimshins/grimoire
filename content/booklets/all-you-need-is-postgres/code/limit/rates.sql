-- The tables of the rate limiter. schema.sql loads them next to the orders, and
-- compose.limits.yaml loads them into an instance of their own.
CREATE SCHEMA IF NOT EXISTS delivery;
SET search_path = delivery;

DROP TABLE IF EXISTS rate_windows, rate_buckets;

CREATE TABLE rate_windows (
  key       text NOT NULL,
  starts_at timestamptz NOT NULL,
  hits      integer NOT NULL,
  PRIMARY KEY (key, starts_at)
);

-- Unlogged: a crash empties the table, and a client without a row has a full bucket.
CREATE UNLOGGED TABLE rate_buckets (
  key        text PRIMARY KEY,
  tokens     double precision NOT NULL,
  updated_at timestamptz NOT NULL
) WITH (fillfactor = 50);
