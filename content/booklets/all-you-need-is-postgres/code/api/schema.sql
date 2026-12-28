-- Chapter 20: the schema that clients see, and the roles that may see it.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

BEGIN;

-- Roles belong to the whole cluster, so they may exist already.
SELECT format('CREATE ROLE %I', name)
FROM unnest(ARRAY['api_owner', 'api_server', 'api_gateway', 'api_guest',
  'api_support']) AS name
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name)
\gexec

-- Views and SECURITY DEFINER functions have the rights of their owner. This one
-- can do what the API needs, and nobody can log in as it.
ALTER ROLE api_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA delivery TO api_owner;
GRANT SELECT ON restaurants, menu_items, orders, order_items, payments, reviews
  TO api_owner;
GRANT SELECT (id, full_name) ON couriers TO api_owner;
GRANT INSERT ON reviews TO api_owner;

-- These wait until chapter 19 turns on row-level security. Without them the API
-- would then find no rows. The grants above still limit what api_owner can do.
DROP POLICY IF EXISTS api_owner ON menu_items;
DROP POLICY IF EXISTS api_owner ON orders;
DROP POLICY IF EXISTS api_owner ON order_items;
DROP POLICY IF EXISTS api_owner ON payments;
DROP POLICY IF EXISTS api_owner ON reviews;
CREATE POLICY api_owner ON menu_items TO api_owner USING (true);
CREATE POLICY api_owner ON orders TO api_owner USING (true);
CREATE POLICY api_owner ON order_items TO api_owner USING (true);
CREATE POLICY api_owner ON payments TO api_owner USING (true);
CREATE POLICY api_owner ON reviews TO api_owner USING (true);

DROP SCHEMA IF EXISTS api CASCADE;
CREATE SCHEMA api AUTHORIZATION api_owner;
SET LOCAL ROLE api_owner;

CREATE VIEW api.restaurants AS
SELECT id, name, cuisine
FROM restaurants;

CREATE VIEW api.menu_items AS
SELECT id, restaurant_id, name, description, price
FROM menu_items;

CREATE VIEW api.orders AS
SELECT o.id, o.user_id, o.restaurant_id, r.name AS restaurant,
       split_part(c.full_name, ' ', 1) AS courier,
       o.status, o.delivery_fee, o.total, o.placed_at, o.delivered_at
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
LEFT JOIN couriers AS c ON c.id = o.courier_id;

CREATE VIEW api.order_items AS
SELECT i.order_id, i.line_no, m.name AS dish, i.quantity, i.unit_price
FROM order_items AS i
JOIN menu_items AS m ON m.id = i.menu_item_id;

-- One JSON document per order, for the order screen.
CREATE VIEW api.order_screens AS
SELECT o.id, o.user_id, o.placed_at,
       json_build_object(
         'id', o.id,
         'status', o.status,
         'placed_at', o.placed_at,
         'restaurant', o.restaurant,
         'courier', o.courier,
         'items', i.items,
         'delivery_fee', o.delivery_fee,
         'total', o.total,
         'payments', p.payments
       ) AS screen
FROM api.orders AS o
CROSS JOIN LATERAL (
  SELECT coalesce(json_agg(json_build_object(
           'dish', dish, 'quantity', quantity, 'unit_price', unit_price
         ) ORDER BY line_no), '[]') AS items
  FROM api.order_items
  WHERE order_id = o.id
) AS i
CROSS JOIN LATERAL (
  SELECT coalesce(json_agg(json_build_object(
           'kind', kind, 'status', status, 'amount', amount
         ) ORDER BY id), '[]') AS payments
  FROM payments
  WHERE order_id = o.id
) AS p;

-- Adds a review to an order that the user has received. Returns no row for
-- somebody else's order, and for one that is still on its way.
CREATE FUNCTION api.add_review(user_id bigint, order_id bigint, rating int, body text)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO delivery.reviews (order_id, rating, body, created_at)
  SELECT o.id, add_review.rating, add_review.body, now()
  FROM delivery.orders AS o
  WHERE o.id = add_review.order_id
    AND o.user_id = add_review.user_id
    AND o.status = 'delivered'
  RETURNING json_build_object(
    'order_id', reviews.order_id, 'rating', reviews.rating, 'body', reviews.body);
END;

-- Postgres lets everyone call a new function. Here nobody may, unless granted.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA api FROM PUBLIC;

RESET ROLE;

-- The Go server.
ALTER ROLE api_server LOGIN PASSWORD 'api_server';
ALTER ROLE api_server SET statement_timeout = '2s';
GRANT USAGE ON SCHEMA api TO api_server;
GRANT SELECT ON ALL TABLES IN SCHEMA api TO api_server;
GRANT EXECUTE ON FUNCTION api.add_review TO api_server;

-- PostgREST logs in as api_gateway, and then becomes one of the other two.
ALTER ROLE api_gateway LOGIN NOINHERIT PASSWORD 'api_gateway';
GRANT api_guest, api_support TO api_gateway;

ALTER ROLE api_guest SET statement_timeout = '500ms';
GRANT USAGE ON SCHEMA api TO api_guest;
GRANT SELECT ON api.restaurants, api.menu_items TO api_guest;

ALTER ROLE api_support SET statement_timeout = '500ms';
GRANT USAGE ON SCHEMA api TO api_support;
GRANT SELECT ON api.restaurants, api.menu_items, api.orders, api.order_items
  TO api_support;

COMMIT;
