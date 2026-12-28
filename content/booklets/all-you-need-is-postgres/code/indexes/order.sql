\set order_id random(1, 1000000)
SELECT id, status, total, placed_at FROM delivery.orders WHERE id = :order_id;
