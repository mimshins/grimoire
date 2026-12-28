-- pgbench: one order with its line, its payment, and its event.
\set user random(1, 100000)
\set item random(1, 40000)
BEGIN;
INSERT INTO orders (user_id, restaurant_id, status, delivery_fee, total, placed_at)
SELECT :user, restaurant_id, 'placed', 2, price + 2, now()
FROM menu_items WHERE id = :item
RETURNING id AS order, restaurant_id AS restaurant, total \gset
INSERT INTO order_items (order_id, line_no, menu_item_id, quantity, unit_price)
VALUES (:order, 1, :item, 1, :total - 2);
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (:order, 'charge', 'succeeded', :total, now());
INSERT INTO events (topic, key, payload)
VALUES ('payment.succeeded', :order::text, jsonb_build_object(
  'order_id', :order, 'restaurant_id', :restaurant, 'user_id', :user, 'total', :total));
COMMIT;
