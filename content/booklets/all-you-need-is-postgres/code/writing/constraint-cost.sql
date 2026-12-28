-- What 100,000 inserts cost with one constraint at a time. Prints the time of
-- each load and removes its tables again.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

CREATE TEMP TABLE incoming AS
SELECT 1 + g % 2000 AS restaurant_id,
       1 + (g / 2000) % 20 AS table_no,
       tstzrange(day + (g / 40000) * interval '3 hours',
                 day + (g / 40000) * interval '3 hours' + interval '2 hours') AS during
FROM generate_series(1, 100000) AS g, (SELECT timestamptz '2026-12-01') AS d (day)
ORDER BY random();

CREATE TABLE cost_none (restaurant_id bigint, table_no smallint, during tstzrange);
CREATE TABLE cost_check (LIKE cost_none, CHECK (table_no > 0), CHECK (NOT isempty(during)));
CREATE TABLE cost_unique (LIKE cost_none, UNIQUE (restaurant_id, table_no, during));
CREATE TABLE cost_foreign_key (LIKE cost_none, FOREIGN KEY (restaurant_id) REFERENCES restaurants);
CREATE TABLE cost_exclude (LIKE cost_none, EXCLUDE USING gist
  (restaurant_id WITH =, table_no WITH =, during WITH &&));

\timing on
\echo none
INSERT INTO cost_none SELECT * FROM incoming;
\echo check
INSERT INTO cost_check SELECT * FROM incoming;
\echo unique
INSERT INTO cost_unique SELECT * FROM incoming;
\echo foreign key
INSERT INTO cost_foreign_key SELECT * FROM incoming;
\echo exclude
INSERT INTO cost_exclude SELECT * FROM incoming;
\timing off

DROP TABLE cost_none, cost_check, cost_unique, cost_foreign_key, cost_exclude;
