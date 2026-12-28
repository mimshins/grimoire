-- Compares daily_sales with the orders, from a given day on:
--   psql -v first=2026-10-01 -f check.sql
-- No row means that they agree.
\set ON_ERROR_STOP on
SET search_path = delivery;

WITH truth AS (
  SELECT o.restaurant_id, (o.placed_at AT TIME ZONE 'UTC')::date AS day,
         count(*) FILTER (WHERE p.kind = 'charge') AS orders,
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'charge'), 0) AS gross,
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'refund'), 0) AS refunds
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
  WHERE o.placed_at >= :'first'::timestamp AT TIME ZONE 'UTC'
  GROUP BY 1, 2
), rollup AS (
  SELECT * FROM daily_sales WHERE day >= :'first' AND orders > 0
)
SELECT restaurant_id, day, d.net AS in_rollup, t.gross - t.refunds AS in_orders
FROM truth AS t
FULL JOIN rollup AS d USING (restaurant_id, day)
WHERE (d.orders, d.gross, d.refunds) IS DISTINCT FROM (t.orders, t.gross, t.refunds)
ORDER BY day, restaurant_id;
