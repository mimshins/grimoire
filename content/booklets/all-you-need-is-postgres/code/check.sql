-- Proves that the seed loaded, and that it is the one the book was written on.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET timezone = 'UTC';

SELECT (SELECT count(*) FROM users)             AS users,
       (SELECT count(*) FROM orders)            AS orders,
       (SELECT count(*) FROM order_items)       AS order_items,
       (SELECT count(*) FROM payments)          AS payments,
       (SELECT count(*) FROM courier_positions) AS positions;

SELECT status, count(*), sum(total), max(placed_at)
FROM orders GROUP BY status ORDER BY count(*) DESC;

SELECT count(*) AS orders_with_a_wrong_total
FROM orders AS o
JOIN (
  SELECT order_id, sum(quantity * unit_price) AS items FROM order_items GROUP BY order_id
) AS i ON i.order_id = o.id
WHERE o.total <> i.items + o.delivery_fee;

SELECT sum(hashtextextended(o::text, 0)) AS orders_fingerprint,
       (SELECT sum(hashtextextended(p::text, 0)) FROM courier_positions AS p) AS positions_fingerprint
FROM orders AS o;
