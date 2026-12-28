-- pgbench: what one checkout does to the database.
\set user random(1, 100000)
\set dish random(1, 40000)
BEGIN;
INSERT INTO orders (user_id, restaurant_id, status, delivery_fee, total, placed_at)
SELECT :user, restaurant_id, 'placed', 0, price, now() FROM menu_items WHERE id = :dish
RETURNING id AS order, total \gset
INSERT INTO order_items (order_id, line_no, menu_item_id, quantity, unit_price)
VALUES (:order, 1, :dish, 1, :total);
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (:order, 'charge', 'succeeded', :total, now());
INSERT INTO jobs (kind, payload)
VALUES ('assign_courier', jsonb_build_object('order_id', :order));
INSERT INTO events (topic, key, payload)
SELECT topic, :order::text, jsonb_build_object('order_id', :order, 'user_id', :user, 'status', 'placed')
FROM unnest(ARRAY['order.placed', 'payment.succeeded']) AS topic;
COMMIT;
