-- pgbench: one payment and its job, in one transaction.
\set order random(1, 1000000)
BEGIN;
INSERT INTO jobs (kind, payload) VALUES ('bench', jsonb_build_object('order_id', :order));
COMMIT;
