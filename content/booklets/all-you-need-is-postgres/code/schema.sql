-- The base schema of the delivery platform. Chapter 0 explains it.
-- Running this file again drops the schema delivery, with everything in it, and starts over.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

DROP SCHEMA IF EXISTS delivery CASCADE;
CREATE SCHEMA delivery;

CREATE TABLE delivery.users (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text NOT NULL UNIQUE,
  full_name  text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE delivery.restaurants (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  cuisine   text NOT NULL,
  latitude  double precision NOT NULL,
  longitude double precision NOT NULL,
  opened_on date NOT NULL
);

CREATE TABLE delivery.menu_items (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id bigint NOT NULL REFERENCES delivery.restaurants (id),
  name          text NOT NULL,
  description   text,
  price         numeric(10, 2) NOT NULL CHECK (price > 0)
);

CREATE TABLE delivery.couriers (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name text NOT NULL,
  vehicle   text NOT NULL CHECK (vehicle IN ('bike', 'scooter', 'car')),
  hired_on  date NOT NULL
);

CREATE TABLE delivery.orders (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES delivery.users (id),
  restaurant_id bigint NOT NULL REFERENCES delivery.restaurants (id),
  courier_id    bigint REFERENCES delivery.couriers (id),
  status        text NOT NULL CHECK (status IN
                  ('placed', 'preparing', 'picked_up', 'delivered', 'cancelled')),
  delivery_fee  numeric(10, 2) NOT NULL CHECK (delivery_fee >= 0),
  total         numeric(10, 2) NOT NULL CHECK (total >= 0),
  placed_at     timestamptz NOT NULL,
  delivered_at  timestamptz
);

CREATE TABLE delivery.order_items (
  order_id     bigint NOT NULL REFERENCES delivery.orders (id),
  line_no      smallint NOT NULL,
  menu_item_id bigint NOT NULL REFERENCES delivery.menu_items (id),
  quantity     smallint NOT NULL CHECK (quantity > 0),
  unit_price   numeric(10, 2) NOT NULL CHECK (unit_price > 0),
  PRIMARY KEY (order_id, line_no)
);

CREATE TABLE delivery.payments (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   bigint NOT NULL REFERENCES delivery.orders (id),
  kind       text NOT NULL CHECK (kind IN ('charge', 'refund')),
  status     text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  amount     numeric(10, 2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL
);

CREATE TABLE delivery.reviews (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   bigint NOT NULL UNIQUE REFERENCES delivery.orders (id),
  rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body       text,
  created_at timestamptz NOT NULL
);

CREATE TABLE delivery.courier_positions (
  courier_id  bigint NOT NULL REFERENCES delivery.couriers (id),
  recorded_at timestamptz NOT NULL,
  latitude    double precision NOT NULL,
  longitude   double precision NOT NULL,
  PRIMARY KEY (courier_id, recorded_at)
);
