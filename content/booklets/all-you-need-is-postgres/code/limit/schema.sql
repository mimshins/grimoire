-- Chapter 10: locks and rate limits.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

DROP TABLE IF EXISTS payouts, leases;

-- What each courier earned in delivery fees on one day.
CREATE TABLE payouts (
  courier_id bigint NOT NULL REFERENCES couriers (id),
  day        date NOT NULL,
  amount     numeric(10, 2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (courier_id, day)
);

-- Never delete from this table: a new row would count its tokens from 1 again.
-- A lease that was given back has expires_at = -infinity.
CREATE TABLE leases (
  name       text PRIMARY KEY,
  holder     text NOT NULL,
  token      bigint NOT NULL,
  expires_at timestamptz NOT NULL
);

\ir rates.sql
