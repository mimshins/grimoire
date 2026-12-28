-- The restaurant page, worked out from the orders on every call. Popular and
-- quiet restaurants need different plans, so it never settles for a generic one.
CREATE OR REPLACE FUNCTION restaurant_page(wanted bigint) RETURNS json
LANGUAGE sql STABLE
SET plan_cache_mode = force_custom_plan
BEGIN ATOMIC
  SELECT json_build_object(
    'name', r.name,
    'orders', s.orders,
    'typical_minutes', s.typical_minutes,
    'rating', s.rating,
    'reviews', s.reviews,
    'popular', (
      SELECT json_agg(p.name ORDER BY p.portions DESC, p.name)
      FROM (
        SELECT m.name, sum(i.quantity) AS portions
        FROM orders AS o
        JOIN order_items AS i ON i.order_id = o.id
        JOIN menu_items AS m ON m.id = i.menu_item_id
        WHERE o.restaurant_id = wanted
        GROUP BY m.id
        ORDER BY portions DESC, m.name
        LIMIT 3
      ) AS p
    ),
    'menu', (
      SELECT json_agg(json_build_object('name', m.name, 'price', m.price) ORDER BY m.id)
      FROM menu_items AS m
      WHERE m.restaurant_id = wanted
    )
  )
  FROM restaurants AS r
  CROSS JOIN (
    SELECT count(*) AS orders,
           round(percentile_cont(0.5) WITHIN GROUP (
             ORDER BY extract(epoch FROM o.delivered_at - o.placed_at) / 60)) AS typical_minutes,
           round(avg(v.rating), 1) AS rating,
           count(v.rating) AS reviews
    FROM orders AS o
    LEFT JOIN reviews AS v ON v.order_id = o.id
    WHERE o.restaurant_id = wanted
  ) AS s
  WHERE r.id = wanted;
END;
