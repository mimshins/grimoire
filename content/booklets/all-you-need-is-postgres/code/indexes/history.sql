\set user_id case when random(1, 100) = 1 then 1 else random(1, 100000) end
SELECT o.id, o.placed_at, r.name, o.total,
       (SELECT count(*) FROM delivery.orders AS earlier
        WHERE earlier.user_id = o.user_id
          AND earlier.placed_at <= o.placed_at) AS order_no
FROM delivery.orders AS o
JOIN delivery.restaurants AS r ON r.id = o.restaurant_id
WHERE o.user_id = :user_id
ORDER BY order_no DESC
LIMIT 20;
