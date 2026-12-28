-- The year of sales as one Parquet file, and the report on top of it. Needs
-- pg_duckdb. The file is inside the container and goes away with it.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET duckdb.max_memory = '512MB';

COPY (
  SELECT o.placed_at, r.cuisine, p.kind, p.amount
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
  JOIN restaurants AS r ON r.id = o.restaurant_id
) TO '/tmp/sales.parquet';

DROP FOREIGN TABLE IF EXISTS sales_file;
CREATE FOREIGN TABLE sales_file ()
  SERVER duckdb OPTIONS (location '/tmp/sales.parquet');

SELECT date_trunc('month', placed_at AT TIME ZONE 'UTC')::date AS month,
       cuisine,
       count(*) FILTER (WHERE kind = 'charge') AS orders,
       sum(amount) FILTER (WHERE kind = 'charge') AS gross,
       coalesce(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS refunds
FROM sales_file
GROUP BY month, cuisine
ORDER BY month, cuisine;
