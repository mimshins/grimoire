-- Chapter 17: sales per restaurant and day.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

DROP MATERIALIZED VIEW IF EXISTS monthly_sales;
DROP TABLE IF EXISTS daily_sales;
DROP FUNCTION IF EXISTS sales_on;

-- Both indexes belong to chapter 4.
CREATE INDEX IF NOT EXISTS orders_restaurant_placed_idx ON orders (restaurant_id, placed_at);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);

CREATE TABLE daily_sales (
  restaurant_id bigint NOT NULL REFERENCES restaurants (id),
  day           date NOT NULL,
  orders        integer NOT NULL,
  gross         numeric(12, 2) NOT NULL,
  refunds       numeric(12, 2) NOT NULL,
  net           numeric(12, 2) GENERATED ALWAYS AS (gross - refunds) VIRTUAL,
  PRIMARY KEY (restaurant_id, day)
);

-- What one restaurant sold on one day, in UTC. An order has at most one
-- successful charge, which chapter 3's payments_one_charge_idx enforces. A
-- refund counts on the day the order was placed.
CREATE FUNCTION sales_on(restaurant bigint, day date)
RETURNS TABLE (orders bigint, gross numeric, refunds numeric)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT count(*) FILTER (WHERE p.kind = 'charge'),
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'charge'), 0),
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'refund'), 0)
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
  WHERE o.restaurant_id = restaurant
    AND o.placed_at >= day::timestamp AT TIME ZONE 'UTC'
    AND o.placed_at < (day + 1)::timestamp AT TIME ZONE 'UTC';
END;

CREATE MATERIALIZED VIEW monthly_sales AS
SELECT date_trunc('month', d.day::timestamp)::date AS month, r.cuisine,
       sum(d.orders) AS orders, sum(d.gross) AS gross, sum(d.refunds) AS refunds
FROM daily_sales AS d
JOIN restaurants AS r ON r.id = d.restaurant_id
GROUP BY 1, 2;

CREATE UNIQUE INDEX monthly_sales_key ON monthly_sales (month, cuisine);
