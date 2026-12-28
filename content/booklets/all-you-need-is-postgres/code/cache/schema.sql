-- Chapter 9: the cache.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

DROP MATERIALIZED VIEW IF EXISTS restaurant_summary;
DROP TABLE IF EXISTS cache_entries;

-- Before any cache: the indexes that the page needs. The first is chapter 4's.
CREATE INDEX IF NOT EXISTS orders_restaurant_placed_idx ON orders (restaurant_id, placed_at);
CREATE INDEX IF NOT EXISTS menu_items_restaurant_idx ON menu_items (restaurant_id);

\ir page.sql

-- Solution 1: the slow half of the page, for every restaurant at once.
CREATE MATERIALIZED VIEW restaurant_summary AS
SELECT r.id AS restaurant_id, s.orders, s.typical_minutes, s.rating, s.reviews, p.popular
FROM restaurants AS r
LEFT JOIN (
  SELECT o.restaurant_id,
         count(*) AS orders,
         round(percentile_cont(0.5) WITHIN GROUP (
           ORDER BY extract(epoch FROM o.delivered_at - o.placed_at) / 60)) AS typical_minutes,
         round(avg(v.rating), 1) AS rating,
         count(v.rating) AS reviews
  FROM orders AS o
  LEFT JOIN reviews AS v ON v.order_id = o.id
  GROUP BY o.restaurant_id
) AS s ON s.restaurant_id = r.id
LEFT JOIN (
  SELECT restaurant_id, array_agg(name ORDER BY place) AS popular
  FROM (
    SELECT m.restaurant_id, m.name,
           row_number() OVER (PARTITION BY m.restaurant_id
                              ORDER BY sum(i.quantity) DESC, m.name) AS place
    FROM order_items AS i
    JOIN menu_items AS m ON m.id = i.menu_item_id
    GROUP BY m.id
  ) AS ranked
  WHERE place <= 3
  GROUP BY restaurant_id
) AS p ON p.restaurant_id = r.id;

CREATE UNIQUE INDEX restaurant_summary_id_idx ON restaurant_summary (restaurant_id);

-- Solution 2: any value, under any key, until it expires.
\ir entries.sql

ANALYZE restaurant_summary;
