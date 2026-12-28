-- Fills the base schema with a year of invented orders, the same ones on every
-- run. "Now" is always Friday 27 November 2026, 19:00 UTC.
-- One million orders by default. For a tenth of that: psql -v scale=0.1
\set ON_ERROR_STOP on
\if :{?scale}
\else
  \set scale 1
\endif
\set now '''2026-11-27 19:00:00+00'''

BEGIN;
SET LOCAL timezone = 'UTC';
SET LOCAL work_mem = '256MB';
SET LOCAL search_path = delivery;
SELECT setseed(0.42) \g /dev/null

INSERT INTO users (email, full_name, created_at)
SELECT 'user' || n || '@example.com',
       (ARRAY['Ada', 'Bram', 'Chloe', 'Dario', 'Elif', 'Femke', 'Goran', 'Hana', 'Ivo', 'Jana'])[1 + n % 10]
         || ' ' ||
       (ARRAY['Visser', 'Costa', 'Demir', 'Novak', 'Olsen', 'Petrov', 'Quinn', 'Rossi', 'Silva'])[1 + n % 9],
       timestamptz '2025-11-27 00:00+00' - floor(random() * 60000000) * interval '1 second'
FROM generate_series(1, (100000 * :scale)::int) AS n;

INSERT INTO restaurants (name, cuisine, latitude, longitude, opened_on)
SELECT (ARRAY['Golden', 'Little', 'Old Town', 'Corner', 'Blue', 'Copper', 'Quiet'])[1 + n % 7] || ' ' ||
       (ARRAY['Table', 'Spoon', 'Kitchen', 'Oven', 'Garden', 'Lantern'])[1 + n % 6] || ' ' || n,
       (ARRAY['italian', 'indian', 'japanese', 'mexican', 'turkish'])[1 + n % 5],
       52.50 + (random() - 0.5) * 0.18,
       13.40 + (random() - 0.5) * 0.30,
       date '2025-11-27' - floor(random() * 2000)::int
FROM generate_series(1, 2000) AS n;

CREATE TEMP TABLE dish (
  n           int GENERATED ALWAYS AS IDENTITY,
  cuisine     text,
  name        text,
  description text
) ON COMMIT DROP;

INSERT INTO dish (cuisine, name, description) VALUES
  ('italian', 'Margherita pizza', 'Tomato, mozzarella and basil on a thin crust'),
  ('italian', 'Pizza diavola', 'Spicy salami, chilli oil and mozzarella'),
  ('italian', 'Quattro formaggi pizza', 'Four cheeses, no tomato'),
  ('italian', 'Mushroom risotto', 'Slow stirred rice with porcini and butter'),
  ('italian', 'Lasagne', 'Layers of beef ragu, white sauce and parmesan'),
  ('italian', 'Spaghetti carbonara', 'Egg yolk, cured pork and black pepper'),
  ('italian', 'Penne arrabbiata', 'Tomato, garlic and a lot of chilli'),
  ('italian', 'Gnocchi with pesto', 'Potato dumplings, basil and pine nuts'),
  ('italian', 'Minestrone', 'Vegetable soup with beans and small pasta'),
  ('italian', 'Caprese salad', 'Tomato, mozzarella and olive oil'),
  ('italian', 'Aubergine parmigiana', 'Baked aubergine with tomato and cheese'),
  ('italian', 'Osso buco', 'Veal shank cooked for four hours'),
  ('italian', 'Focaccia', 'Warm bread with rosemary and sea salt'),
  ('italian', 'Bruschetta', 'Grilled bread, tomato and garlic'),
  ('italian', 'Linguine with clams', 'White wine, parsley and clams'),
  ('italian', 'Chicken milanese', 'Crisp breaded chicken with lemon'),
  ('italian', 'Tiramisu', 'Coffee, mascarpone and cocoa'),
  ('italian', 'Panna cotta', 'Set cream with a berry sauce'),
  ('italian', 'Lemon sorbet', NULL),
  ('italian', 'Affogato', 'Vanilla ice cream under hot espresso'),
  ('indian', 'Butter chicken', 'Mild tomato and cream curry'),
  ('indian', 'Lamb biryani', 'Spiced rice cooked with lamb and saffron'),
  ('indian', 'Palak paneer', 'Spinach with fresh cheese'),
  ('indian', 'Chana masala', 'Chickpeas in a sharp tomato sauce'),
  ('indian', 'Dal tadka', 'Yellow lentils with fried garlic and cumin'),
  ('indian', 'Chicken vindaloo', 'The hottest curry on this menu'),
  ('indian', 'Vegetable korma', 'Mild coconut and cashew curry'),
  ('indian', 'Tandoori chicken', 'Marinated in yoghurt and roasted'),
  ('indian', 'Rogan josh', 'Lamb in a deep red chilli gravy'),
  ('indian', 'Aloo gobi', 'Potato and cauliflower with turmeric'),
  ('indian', 'Masala dosa', 'Crisp rice pancake filled with potato'),
  ('indian', 'Samosa', 'Two fried pastries with peas and potato'),
  ('indian', 'Onion bhaji', 'Crisp onion fritters'),
  ('indian', 'Garlic naan', 'Flat bread from the clay oven'),
  ('indian', 'Raita', 'Cool yoghurt with cucumber'),
  ('indian', 'Fish curry', 'White fish, coconut and curry leaves'),
  ('indian', 'Mango lassi', 'Sweet yoghurt drink'),
  ('indian', 'Gulab jamun', 'Warm milk dumplings in syrup'),
  ('indian', 'Basmati rice', NULL),
  ('indian', 'Prawn madras', 'Prawns in a hot and sour curry'),
  ('japanese', 'Tonkotsu ramen', 'Pork broth, noodles and a soft egg'),
  ('japanese', 'Miso ramen', 'Warm noodle soup with miso and corn'),
  ('japanese', 'Salmon nigiri', 'Six pieces of raw salmon on rice'),
  ('japanese', 'Tuna maki', 'Six small rolls with raw tuna'),
  ('japanese', 'Vegetable tempura', 'Vegetables in a light batter'),
  ('japanese', 'Chicken katsu curry', 'Breaded chicken with a mild brown curry'),
  ('japanese', 'Gyoza', 'Pan fried pork dumplings'),
  ('japanese', 'Udon soup', 'Thick noodles in a clear warm broth'),
  ('japanese', 'Soba noodles', 'Cold buckwheat noodles with a dipping sauce'),
  ('japanese', 'Beef teriyaki', 'Sweet soy glaze over grilled beef'),
  ('japanese', 'Okonomiyaki', 'Savoury cabbage pancake'),
  ('japanese', 'Miso soup', 'Tofu, seaweed and spring onion'),
  ('japanese', 'Edamame', 'Steamed soy beans with salt'),
  ('japanese', 'Yakitori', 'Grilled chicken skewers'),
  ('japanese', 'Sashimi plate', 'Twelve slices of raw fish'),
  ('japanese', 'Tofu donburi', 'Rice bowl with fried tofu'),
  ('japanese', 'Seaweed salad', 'Sesame and rice vinegar'),
  ('japanese', 'Mochi', 'Rice cakes with a red bean filling'),
  ('japanese', 'Matcha ice cream', NULL),
  ('japanese', 'Prawn yaki udon', 'Fried noodles with prawns'),
  ('mexican', 'Fish tacos', 'Fried fish, cabbage and lime'),
  ('mexican', 'Tacos al pastor', 'Pork, pineapple and coriander'),
  ('mexican', 'Beef burrito', 'Beef, rice and beans in a soft wrap'),
  ('mexican', 'Bean burrito', 'Black beans, rice and avocado'),
  ('mexican', 'Chicken enchiladas', 'Rolled tortillas in a red chilli sauce'),
  ('mexican', 'Cheese quesadilla', 'Melted cheese in a grilled tortilla'),
  ('mexican', 'Pozole', 'Pork and corn soup, cooked overnight'),
  ('mexican', 'Tortilla soup', 'Warm tomato broth with crisp tortilla'),
  ('mexican', 'Mole poblano', 'Chicken in a dark chilli and chocolate sauce'),
  ('mexican', 'Chilaquiles', 'Tortilla chips, green salsa and egg'),
  ('mexican', 'Guacamole', 'Avocado, lime and onion'),
  ('mexican', 'Nachos', 'Tortilla chips, cheese and jalapeno'),
  ('mexican', 'Chilli con carne', 'Beef, beans and three kinds of chilli'),
  ('mexican', 'Carnitas', 'Pork cooked slowly until it falls apart'),
  ('mexican', 'Elote', 'Grilled corn with lime and cheese'),
  ('mexican', 'Ceviche', 'Raw fish cured in lime'),
  ('mexican', 'Churros', 'Fried dough with chocolate sauce'),
  ('mexican', 'Tres leches cake', 'Sponge cake soaked in three milks'),
  ('mexican', 'Horchata', NULL),
  ('mexican', 'Cactus salad', 'Grilled cactus, tomato and onion'),
  ('turkish', 'Adana kebab', 'Spicy minced lamb on a skewer'),
  ('turkish', 'Iskender kebab', 'Sliced lamb, tomato sauce and yoghurt'),
  ('turkish', 'Chicken shish', 'Grilled chicken with peppers'),
  ('turkish', 'Lahmacun', 'Thin flat bread with minced lamb'),
  ('turkish', 'Cheese pide', 'Boat shaped bread with white cheese'),
  ('turkish', 'Lentil soup', 'Warm red lentil soup with lemon'),
  ('turkish', 'Stuffed vine leaves', 'Rice, herbs and olive oil'),
  ('turkish', 'Hummus', 'Chickpeas, tahini and lemon'),
  ('turkish', 'Aubergine salad', 'Smoked aubergine and garlic'),
  ('turkish', 'Manti', 'Small lamb dumplings with yoghurt'),
  ('turkish', 'Falafel wrap', 'Fried chickpea balls and salad'),
  ('turkish', 'Doner plate', 'Sliced beef with rice and salad'),
  ('turkish', 'Menemen', 'Eggs with tomato and green pepper'),
  ('turkish', 'Kofte', 'Grilled meatballs with onion'),
  ('turkish', 'Shepherd salad', 'Cucumber, tomato and parsley'),
  ('turkish', 'Borek', 'Layered pastry with cheese'),
  ('turkish', 'Baklava', 'Pistachio pastry in syrup'),
  ('turkish', 'Kunefe', 'Warm cheese pastry in syrup'),
  ('turkish', 'Ayran', NULL),
  ('turkish', 'Lamb chops', 'Grilled over charcoal');

INSERT INTO menu_items (restaurant_id, name, description, price)
SELECT r.id, d.name, d.description, 4 + floor(random() * 32) * 0.5
FROM restaurants AS r
JOIN dish AS d ON d.cuisine = r.cuisine
ORDER BY r.id, d.n;

INSERT INTO couriers (full_name, vehicle, hired_on)
SELECT (ARRAY['Aylin', 'Bas', 'Carmen', 'Deniz', 'Emil', 'Freya', 'Gus'])[1 + n % 7] || ' ' ||
       (ARRAY['Aksoy', 'Berg', 'Conti', 'Dijkstra', 'Ek'])[1 + n % 5],
       (ARRAY['bike', 'bike', 'bike', 'scooter', 'scooter', 'car'])[1 + n % 6],
       date '2025-11-27' - floor(random() * 900)::int
FROM generate_series(1, 600) AS n;

-- Squaring a random number makes the low ids popular: a few users and
-- restaurants have thousands of orders, and most have a handful.
CREATE TEMP TABLE draft ON COMMIT DROP AS
WITH dice AS MATERIALIZED (
  SELECT random() AS for_user, random() AS for_restaurant, random() AS for_courier,
         random() AS for_status, random() AS for_fee, random() AS for_time,
         floor(random() * 20)::int AS first_dish,
         1 + floor(random() * 4)::int AS dishes,
         floor(random() * 365)::int AS day,
         (ARRAY[8, 9, 11, 12, 12, 12, 13, 13, 14, 16, 17, 18,
                18, 18, 19, 19, 19, 19, 20, 20, 20, 21, 21, 22])[1 + floor(random() * 24)::int] AS hour,
         floor(random() * 3600)::int AS second
  FROM generate_series(1, (1000000 * :scale)::int)
), timed AS (
  SELECT *, timestamptz '2025-11-28 00:00+00' + day * interval '1 day'
              + hour * interval '1 hour' + second * interval '1 second' AS t
  FROM dice
)
SELECT row_number() OVER (ORDER BY placed_at, for_user, for_restaurant) AS id, *
FROM (
  SELECT 1 + floor((SELECT count(*) FROM users) * for_user * for_user)::bigint AS user_id,
         1 + floor(2000 * for_restaurant * for_restaurant)::bigint AS restaurant_id,
         1 + floor(600 * for_courier)::bigint AS courier_id,
         for_user, for_restaurant, for_status, first_dish, dishes,
         floor(for_fee * 5)::numeric AS fee,
         15 + floor(for_time * for_time * 60) AS minutes,
         CASE WHEN t > :now THEN t - interval '7 days' ELSE t END AS placed_at
  FROM timed
) AS x;

CREATE TEMP TABLE draft_items ON COMMIT DROP AS
SELECT d.id AS order_id, k AS line_no, m.id AS menu_item_id,
       1 + floor(random() * random() * 4)::int AS quantity, m.price AS unit_price
FROM (SELECT * FROM draft ORDER BY id) AS d
CROSS JOIN LATERAL generate_series(1, d.dishes) AS k
JOIN menu_items AS m ON m.id = (d.restaurant_id - 1) * 20 + 1 + (d.first_dish + k * 7) % 20;

INSERT INTO orders (user_id, restaurant_id, courier_id, status, delivery_fee, total, placed_at, delivered_at)
SELECT d.user_id, d.restaurant_id,
       CASE WHEN s.status IN ('picked_up', 'delivered') THEN d.courier_id END,
       s.status, d.fee, i.items_total + d.fee, d.placed_at,
       CASE WHEN s.status = 'delivered' THEN s.done_at END
FROM draft AS d
JOIN (
  SELECT order_id, sum(quantity * unit_price) AS items_total FROM draft_items GROUP BY order_id
) AS i ON i.order_id = d.id
CROSS JOIN LATERAL (
  SELECT d.placed_at + d.minutes * interval '1 minute' AS done_at
) AS e
CROSS JOIN LATERAL (
  SELECT e.done_at, CASE
    WHEN d.for_status < 0.04 THEN 'cancelled'
    WHEN e.done_at <= :now THEN 'delivered'
    WHEN d.placed_at > timestamptz :now - interval '4 minutes' THEN 'placed'
    WHEN d.placed_at > timestamptz :now - interval '14 minutes' THEN 'preparing'
    ELSE 'picked_up' END AS status
) AS s
ORDER BY d.id;

INSERT INTO order_items (order_id, line_no, menu_item_id, quantity, unit_price)
SELECT order_id, line_no, menu_item_id, quantity, unit_price
FROM draft_items
ORDER BY order_id, line_no;

-- Every order is charged. Some charges fail first, cancelled orders are
-- refunded in full, and one delivered order in fifty is refunded by half.
INSERT INTO payments (order_id, kind, status, amount, created_at)
SELECT order_id, kind, status, amount, created_at
FROM (
  SELECT id AS order_id, 'charge' AS kind, 'failed' AS status, total AS amount, placed_at AS created_at
  FROM orders WHERE id % 33 = 0
  UNION ALL
  SELECT id, 'charge', 'succeeded', total, placed_at + interval '20 seconds' FROM orders
  UNION ALL
  SELECT id, 'refund', 'succeeded', total, placed_at + interval '10 minutes'
  FROM orders WHERE status = 'cancelled'
  UNION ALL
  SELECT id, 'refund', 'succeeded', round(total / 2, 2), delivered_at + interval '1 hour'
  FROM orders WHERE status = 'delivered' AND id % 50 = 0
) AS p
WHERE created_at <= :now OR kind = 'charge'
ORDER BY created_at, order_id, kind, status;

INSERT INTO reviews (order_id, rating, body, created_at)
SELECT id, rating,
       CASE WHEN for_body > 0.3 THEN
         (CASE
            WHEN rating <= 2 THEN ARRAY['The food arrived cold.', 'Forty minutes late.', 'The soup had leaked into the bag.',
                                        'One dish was missing.', 'Far too salty.', 'Not worth the price.']
            WHEN rating = 3 THEN ARRAY['It was fine.', 'Good taste, small portion.', 'A bit late, but still warm.',
                                       'Nothing special.', 'The rice was dry.', 'Average, I have had better.']
            ELSE ARRAY['Hot and fresh.', 'The best I have had in this city.', 'Large portions.',
                       'Exactly as spicy as promised.', 'We order here every Friday.', 'Beautifully packed.']
          END)[1 + floor(for_body * 6)::int]
         || ' ' ||
         (ARRAY['The courier was friendly.', 'The courier got lost.', 'I would order again.', 'Never again.',
                'Good value for money.', 'The kids loved it.', 'Ask for extra sauce.',
                'The app said twenty minutes.'])[1 + floor(for_tail * 8)::int]
       END,
       delivered_at + interval '2 hours'
FROM (
  SELECT id, delivered_at,
         5 - floor(random() * random() * 5)::int AS rating,
         random() AS for_body, random() AS for_tail, random() AS for_pick
  FROM (SELECT id, delivered_at FROM orders WHERE status = 'delivered' ORDER BY id) AS d
) AS x
WHERE for_pick < 0.2 AND delivered_at + interval '2 hours' <= :now;

-- Four weeks of positions, one a minute, in up to two shifts a day.
INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
SELECT s.courier_id, s.starts_at + m * interval '1 minute',
       s.latitude + m * s.north, s.longitude + m * s.east
FROM (
  SELECT c AS courier_id,
         timestamptz '2026-10-30 10:00+00' + d * interval '1 day' + half * interval '6 hours'
           + floor(random() * 60)::int * interval '1 minute' AS starts_at,
         120 + floor(random() * 120)::int AS minutes,
         random() AS for_work,
         52.50 + (random() - 0.5) * 0.10 AS latitude,
         13.40 + (random() - 0.5) * 0.16 AS longitude,
         (random() - 0.5) * 0.0004 AS north,
         (random() - 0.5) * 0.0006 AS east
  FROM generate_series(1, 600) AS c, generate_series(0, 28) AS d, generate_series(0, 1) AS half
) AS s
CROSS JOIN LATERAL generate_series(0, s.minutes) AS m
WHERE s.for_work < 0.7 * least(1, :scale * 2)
  AND s.starts_at + m * interval '1 minute' <= :now
ORDER BY s.starts_at + m * interval '1 minute', s.courier_id;

COMMIT;
VACUUM (ANALYZE);
