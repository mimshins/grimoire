-- Chapter 3: reservations, the price history of the menu, and a rule for orders.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

-- GiST has no operators for plain numbers without it.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

DROP TRIGGER IF EXISTS menu_items_price_history ON menu_items;
DROP FUNCTION IF EXISTS record_menu_price();
DROP TABLE IF EXISTS reservations, menu_prices;

CREATE TABLE reservations (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id bigint NOT NULL REFERENCES restaurants (id),
  table_no      smallint NOT NULL,
  user_id       bigint NOT NULL REFERENCES users (id),
  party_size    smallint NOT NULL CHECK (party_size > 0),
  during        tstzrange NOT NULL,
  status        text NOT NULL DEFAULT 'confirmed'
                CHECK (status IN ('confirmed', 'cancelled')),
  CONSTRAINT reservations_no_overlap EXCLUDE USING gist (
    restaurant_id WITH =,
    table_no      WITH =,
    during        WITH &&
  ) WHERE (status = 'confirmed')
);

CREATE TABLE menu_prices (
  menu_item_id bigint REFERENCES menu_items (id) ON DELETE CASCADE,
  price        numeric(10, 2) NOT NULL CHECK (price > 0),
  valid_during tstzrange,
  PRIMARY KEY (menu_item_id, valid_during WITHOUT OVERLAPS)
);

-- clock_timestamp() and not now(): a transaction that waited for the row began
-- before the price it replaces.
CREATE FUNCTION record_menu_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
DECLARE
  changed_at timestamptz := clock_timestamp();
  valid_until timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.price = OLD.price THEN
    RETURN NULL;
  END IF;

  UPDATE menu_prices
  SET valid_during = tstzrange(lower(valid_during), changed_at)
  WHERE menu_item_id = NEW.id AND valid_during @> changed_at
  RETURNING WITH (OLD AS was) upper(was.valid_during) INTO valid_until;

  INSERT INTO menu_prices (menu_item_id, price, valid_during)
  VALUES (NEW.id, NEW.price, tstzrange(changed_at, valid_until));
  RETURN NULL;
END;
$$;

-- No price may change between the copy and the trigger.
BEGIN;
LOCK TABLE menu_items IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO menu_prices (menu_item_id, price, valid_during)
SELECT m.id, m.price, tstzrange(r.opened_on, NULL)
FROM menu_items AS m
JOIN restaurants AS r ON r.id = m.restaurant_id;

CREATE TRIGGER menu_items_price_history
  AFTER INSERT OR UPDATE OF price ON menu_items
  FOR EACH ROW EXECUTE FUNCTION record_menu_price();
COMMIT;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_delivered_after_placed;
ALTER TABLE orders ADD CONSTRAINT orders_delivered_after_placed
  CHECK (delivered_at >= placed_at) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_delivered_after_placed;

ANALYZE menu_prices;
