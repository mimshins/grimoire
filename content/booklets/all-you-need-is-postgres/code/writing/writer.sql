-- pgbench: the platform at work. Place an order with one dish, or move an open
-- order one step on.
\set u random(1, 100000)
\set r random(1, 2000)
\set c random(1, 600)
\set step random(1, 2)
\if :step = 1
WITH placed AS (
  INSERT INTO orders (user_id, restaurant_id, status, delivery_fee, total, placed_at)
  SELECT :u, :r, 'placed', 2, m.price + 2, now()
  FROM menu_items AS m WHERE m.id = :r * 20
  RETURNING id
)
INSERT INTO order_items (order_id, line_no, menu_item_id, quantity, unit_price)
SELECT p.id, 1, m.id, 1, m.price
FROM placed AS p, menu_items AS m WHERE m.id = :r * 20;
\else
UPDATE orders
SET status = CASE status WHEN 'placed' THEN 'preparing'
                         WHEN 'preparing' THEN 'picked_up' ELSE 'delivered' END,
    courier_id = coalesce(courier_id, :c),
    delivered_at = CASE status WHEN 'picked_up' THEN now() END
WHERE id = (
  SELECT id FROM orders
  WHERE status IN ('placed', 'preparing', 'picked_up') AND id > 990000
  ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
);
\endif
