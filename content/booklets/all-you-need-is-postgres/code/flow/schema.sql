-- Chapter 12: durable workflows.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

DROP TABLE IF EXISTS workflow_steps, workflows, idempotency_keys;

CREATE TABLE workflows (
  id          text PRIMARY KEY,
  kind        text NOT NULL,
  version     int NOT NULL,
  input       jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'running'
                CHECK (status IN ('running', 'done', 'undone')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((status = 'running') = (finished_at IS NULL))
);

CREATE INDEX workflows_running_idx ON workflows (created_at)
  WHERE status = 'running';

CREATE TABLE workflow_steps (
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  position    int NOT NULL,
  name        text NOT NULL,
  output      jsonb,
  refusal     text,
  finished_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, position),
  UNIQUE (workflow_id, name)
);

CREATE TABLE idempotency_keys (
  key        text PRIMARY KEY,
  request    jsonb NOT NULL,
  response   jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idempotency_keys_age_idx ON idempotency_keys (created_at);
