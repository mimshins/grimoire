-- pgbench: one event, with the wake-up after the commit.
\set order random(1, 1000000)
BEGIN;
INSERT INTO events (topic, key, payload)
VALUES ('bench', :order::text, jsonb_build_object('order_id', :order));
COMMIT;
NOTIFY events;
