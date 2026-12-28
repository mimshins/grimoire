-- A year of sales by month and cuisine, straight from the orders.
SELECT date_trunc('month', o.placed_at AT TIME ZONE 'UTC')::date AS month,
       r.cuisine,
       count(*) FILTER (WHERE p.kind = 'charge') AS orders,
       sum(p.amount) FILTER (WHERE p.kind = 'charge') AS gross,
       coalesce(sum(p.amount) FILTER (WHERE p.kind = 'refund'), 0) AS refunds
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.placed_at < '2026-12-01 00:00+00'
GROUP BY month, r.cuisine
ORDER BY month, r.cuisine;
