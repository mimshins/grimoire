-- The platform as it stands on Tuesday 12 January 2027 at 18:40 UTC.
--
-- Load it once, into a database that dispatchd has already migrated:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f seed.sql
-- Every value is computed from row numbers, so every load is the same.

-- 320 couriers, 200 to 519. Courier 212 is Wim Dekker.
INSERT INTO couriers (id, name, zone)
SELECT id,
       CASE WHEN id = 212 THEN 'Wim Dekker' ELSE
           (ARRAY['Aya','Bas','Chi','Daan','Elif','Femi','Gus','Hana','Ivo','Jet',
                  'Kai','Lena','Mo','Noor','Otis','Pia'])[1 + id % 16]
           || ' ' ||
           (ARRAY['Aksoy','Bakker','Costa','Diallo','Evers','Faber','Gul','Haas','Ito',
                  'Jansen','Kaya','Lund','Meijer','Novak','Osei','Peters','Quist',
                  'Rossi','Smit','Tan','Vos'])[1 + id % 21]
       END,
       (ARRAY['centre','north','east','south','west'])[CASE WHEN id = 212 THEN 1 ELSE 1 + id % 5 END]
FROM generate_series(200, 519) AS id;

-- Sixty of them are on duty tonight. Wim's shift is 5012.
INSERT INTO shifts (id, courier_id, started_at)
SELECT 4800 + id, id, timestamptz '2027-01-12 17:00:00Z' + (id % 12) * interval '5 minutes'
FROM generate_series(200, 259) AS id;
SELECT setval(pg_get_serial_sequence('shifts', 'id'), 5059);

-- Where they are. Wim is waiting around the corner from Quiet Table.
INSERT INTO positions (courier_id, lat, lng, at)
SELECT id,
       CASE WHEN id = 212 THEN 52.0914 ELSE 52.0907 + ((id * 37) % 101 - 50) * 0.0006 END,
       CASE WHEN id = 212 THEN 5.1217 ELSE 5.1214 + ((id * 53) % 97 - 48) * 0.0010 END,
       timestamptz '2027-01-12 18:39:30Z'
FROM generate_series(200, 259) AS id;

-- 3000 delivered orders since Monday 4 January, ending just before Bram's.
-- Their tracking tokens are derived from the order number, which a real token
-- must never be: these links lead nowhere worth going.
WITH history AS (
    SELECT i,
           1045210 + i AS id,
           timestamptz '2027-01-04 11:00:00Z'
               + ((i - 1) / 360) * interval '1 day'
               + ((i - 1) % 360) * interval '70 seconds' AS delivered_at
    FROM generate_series(1, 3000) AS i
), placed AS (
    SELECT *,
           1 + i % 8 AS place,
           -- Wim took this week off until tonight.
           CASE WHEN 200 + (i * 7) % 320 = 212 AND delivered_at >= '2027-01-11Z'
                THEN 213 ELSE 200 + (i * 7) % 320 END AS courier_id
    FROM history
)
INSERT INTO orders (id, restaurant_id, restaurant,
    pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
    food_minor, tip_minor, currency, status, courier_id,
    ready_at, assigned_at, delivered_at, tracking_token)
SELECT id,
       (ARRAY[1644,1602,1611,1619,1627,1633,1650,1658])[place],
       (ARRAY['Quiet Table','Pide Corner','Noodle Barge','Green Fork',
              'Saffron Room','Little Oven','Harbour Fry','Dumpling Yard'])[place],
       52.0907 + (place - 4) * 0.0040, 5.1214 + (place - 4) * 0.0050,
       52.0907 + ((i * 29) % 61 - 30) * 0.0008, 5.1214 + ((i * 43) % 67 - 33) * 0.0012,
       900 + (i * 137) % 4200, ((i * 31) % 7) * 50, 'EUR', 'delivered', courier_id,
       delivered_at - interval '35 minutes', delivered_at - interval '25 minutes',
       delivered_at, upper(substr(md5('order-' || id), 1, 26))
FROM placed;

-- One leg per order. Every 250th order was handed over on the way, so two
-- couriers share it: the first did a third of the distance.
WITH rides AS (
    SELECT id, courier_id,
           round(sqrt(
               ((dropoff_lat - pickup_lat) * 111195) ^ 2 +
               ((dropoff_lng - pickup_lng) * 111195 * cos(radians(pickup_lat))) ^ 2
           ))::int AS meters,
           id % 250 = 0 AS handed_over
    FROM orders
    WHERE status = 'delivered'
)
INSERT INTO delivery_legs (order_id, courier_id, meters)
SELECT id, courier_id, CASE WHEN handed_over THEN meters - meters / 3 ELSE meters END
FROM rides
UNION ALL
SELECT id, 200 + (courier_id - 200 + 1) % 320, meters / 3
FROM rides
WHERE handed_over;

-- Bram Visser: two cheese pides and a kunefe from Quiet Table, ready at 18:38.
INSERT INTO orders (id, restaurant_id, restaurant,
    pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
    food_minor, tip_minor, currency, status, ready_at, tracking_token)
VALUES (1048211, 1644, 'Quiet Table', 52.0912, 5.1214, 52.0975, 5.1290,
    3850, 500, 'EUR', 'ready', '2027-01-12 18:38:00Z', 'K7QXN2M4RVH8C5TWY3PDA6JZBE');
