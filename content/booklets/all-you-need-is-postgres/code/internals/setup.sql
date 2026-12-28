-- The lab table of chapter 5, and the extensions that look inside it.
-- Run it again whenever you want a fresh board. cleanup.sql removes everything.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS pageinspect SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_buffercache SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_freespacemap SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_visibility SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_walinspect SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pgstattuple SCHEMA public;

DROP TABLE IF EXISTS dispatch_board;
CREATE TABLE dispatch_board (
  order_id bigint PRIMARY KEY,
  status   text NOT NULL,
  eta      timestamptz NOT NULL,
  note     text
);

INSERT INTO dispatch_board (order_id, status, eta)
SELECT id, status, placed_at + interval '40 minutes'
FROM orders
WHERE status IN ('placed', 'preparing', 'picked_up')
ORDER BY id;

RESET client_min_messages;
\set ON_ERROR_STOP off
