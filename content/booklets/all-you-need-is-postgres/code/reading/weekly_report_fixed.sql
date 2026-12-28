-- The same report with one row per order until the last GROUP BY.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET timezone = 'UTC';

WITH week AS (
  SELECT timestamptz '2026-11-16 00:00+00' AS starts_at,
         timestamptz '2026-11-23 00:00+00' AS ends_at
), sold AS (
  SELECT o.id, o.restaurant_id, o.total,
         o.delivered_at - o.placed_at AS took,
         sum(i.quantity) AS dishes
  FROM orders AS o
  JOIN week AS w ON o.placed_at >= w.starts_at
                AND o.placed_at < w.ends_at
  JOIN order_items AS i ON i.order_id = o.id
  GROUP BY o.id
), refunded AS (
  SELECT p.order_id, sum(p.amount) AS amount
  FROM payments AS p
  WHERE p.kind = 'refund' AND p.status = 'succeeded'
  GROUP BY p.order_id
)
SELECT coalesce(r.cuisine, 'TOTAL') AS cuisine,
       count(*) AS orders,
       sum(s.dishes) AS dishes,
       sum(s.total) AS gross,
       coalesce(sum(f.amount), 0) AS refunds,
       sum(s.total) - coalesce(sum(f.amount), 0) AS net,
       round(avg(v.rating), 2) AS stars,
       round(100.0 * count(*) FILTER (WHERE s.took > interval '45 min')
         / count(s.took), 1) AS late
FROM sold AS s
JOIN restaurants AS r ON r.id = s.restaurant_id
LEFT JOIN refunded AS f ON f.order_id = s.id
LEFT JOIN reviews AS v ON v.order_id = s.id
GROUP BY ROLLUP (r.cuisine)
ORDER BY GROUPING(r.cuisine), net DESC;
