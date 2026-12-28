-- pgbench: one event, with the wake-up in the same transaction.
\set order random(1, 1000000)
BEGIN;
INSERT INTO events (topic, key, payload)
VALUES ('bench', :order::text, jsonb_build_object('order_id', :order));
NOTIFY events;
COMMIT;
