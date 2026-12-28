-- pgbench: a customer looks at one of the latest orders.
\set order random(900000, 999962)
SELECT screen FROM api.order_screens WHERE id = :order;
