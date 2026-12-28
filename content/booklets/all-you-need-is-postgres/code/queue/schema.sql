-- Chapter 7: the message queue.
\set ON_ERROR_STOP on
SET search_path = delivery;

DROP TABLE IF EXISTS jobs, jobs_dead;

CREATE TABLE jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  priority     smallint NOT NULL DEFAULT 0,
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 10,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX jobs_next_idx ON jobs (priority DESC, run_at);

ALTER TABLE jobs SET (
  autovacuum_vacuum_scale_factor = 0.01,
  autovacuum_vacuum_cost_delay = 0
);

CREATE TABLE jobs_dead (
  id         bigint PRIMARY KEY,
  kind       text NOT NULL,
  payload    jsonb NOT NULL,
  attempts   smallint NOT NULL,
  last_error text,
  created_at timestamptz NOT NULL,
  died_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_open_idx ON orders (courier_id)
  WHERE status IN ('placed', 'preparing', 'picked_up');
