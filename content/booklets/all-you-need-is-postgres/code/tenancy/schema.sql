-- Chapter 19: sign-in, sessions, and row-level security by restaurant.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

-- Roles belong to the whole server, so they survive a reset of the schema.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'owner_app') THEN
    CREATE ROLE owner_app;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app') THEN
    CREATE ROLE app;
  END IF;
END;
$$;

ALTER ROLE owner_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
-- This password is for your laptop.
ALTER ROLE app LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS;
ALTER ROLE app SET search_path = delivery;

GRANT USAGE ON SCHEMA delivery TO owner_app, app;
-- So that migrations can run as the owner one day.
GRANT CREATE ON SCHEMA delivery TO owner_app;

DROP FUNCTION IF EXISTS find_credential, open_session, use_session, close_session;
DROP TABLE IF EXISTS sessions, credentials;

CREATE TABLE credentials (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id bigint NOT NULL REFERENCES restaurants (id),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX credentials_email_idx ON credentials (lower(email));

CREATE TABLE sessions (
  token_hash    bytea PRIMARY KEY,
  credential_id bigint NOT NULL REFERENCES credentials (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '12 hours'
);

CREATE INDEX sessions_credential_idx ON sessions (credential_id);

ALTER TABLE credentials OWNER TO owner_app;
ALTER TABLE sessions OWNER TO owner_app;

-- app can't read the two tables above. It can only call these four functions.
BEGIN;

CREATE FUNCTION find_credential(login text)
RETURNS TABLE (id bigint, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
  SELECT c.id, c.password_hash FROM credentials AS c
  WHERE lower(c.email) = lower(login);
$$;

CREATE FUNCTION open_session(credential bigint, hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
  INSERT INTO sessions (token_hash, credential_id) VALUES (hash, credential);
$$;

-- Returns the restaurant of a live session, and sets it as the tenant of the
-- current transaction. Without such a session it returns NULL and sets none.
CREATE FUNCTION use_session(hash bytea) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
DECLARE
  restaurant bigint;
  last_used  timestamptz;
BEGIN
  SELECT c.restaurant_id, s.last_used_at INTO restaurant, last_used
  FROM sessions AS s
  JOIN credentials AS c ON c.id = s.credential_id
  WHERE s.token_hash = hash
    AND s.expires_at > now()
    AND s.last_used_at > now() - interval '30 minutes';

  IF NOT FOUND THEN
    PERFORM set_config('app.restaurant_id', '', true);
    RETURN NULL;
  END IF;

  -- Once a minute is enough. If another request is at it, don't wait for it.
  IF last_used < now() - interval '1 minute' THEN
    UPDATE sessions SET last_used_at = now()
    WHERE token_hash = (SELECT s.token_hash FROM sessions AS s
                        WHERE s.token_hash = hash
                        FOR NO KEY UPDATE SKIP LOCKED);
  END IF;

  PERFORM set_config('app.restaurant_id', restaurant::text, true);
  RETURN restaurant;
END;
$$;

CREATE FUNCTION close_session(hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
  DELETE FROM sessions WHERE token_hash = hash;
$$;

ALTER FUNCTION find_credential OWNER TO owner_app;
ALTER FUNCTION open_session OWNER TO owner_app;
ALTER FUNCTION use_session OWNER TO owner_app;
ALTER FUNCTION close_session OWNER TO owner_app;

-- Every new function is open to everyone until you say otherwise.
REVOKE EXECUTE ON FUNCTION find_credential, open_session, use_session, close_session
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION find_credential, open_session, use_session, close_session
  TO app;

COMMIT;

-- The policies filter on these columns.
CREATE INDEX IF NOT EXISTS orders_restaurant_placed_idx ON orders (restaurant_id, placed_at);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);
CREATE INDEX IF NOT EXISTS menu_items_restaurant_idx ON menu_items (restaurant_id);

ALTER TABLE orders      OWNER TO owner_app;
ALTER TABLE order_items OWNER TO owner_app;
ALTER TABLE payments    OWNER TO owner_app;
ALTER TABLE reviews     OWNER TO owner_app;
ALTER TABLE menu_items  OWNER TO owner_app;

DROP POLICY IF EXISTS own_restaurant ON orders;
DROP POLICY IF EXISTS own_restaurant ON order_items;
DROP POLICY IF EXISTS own_restaurant ON payments;
DROP POLICY IF EXISTS own_restaurant ON reviews;
DROP POLICY IF EXISTS own_restaurant ON menu_items;

CREATE POLICY own_restaurant ON orders TO app
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);
CREATE POLICY own_restaurant ON menu_items TO app
  USING (restaurant_id = current_setting('app.restaurant_id')::bigint);

-- These have no restaurant of their own. Their order has one, and the subquery
-- sees only the orders that the policy above lets through.
CREATE POLICY own_restaurant ON order_items TO app
  USING (EXISTS (SELECT FROM orders AS o WHERE o.id = order_items.order_id));
CREATE POLICY own_restaurant ON payments TO app
  USING (EXISTS (SELECT FROM orders AS o WHERE o.id = payments.order_id));
CREATE POLICY own_restaurant ON reviews TO app
  USING (EXISTS (SELECT FROM orders AS o WHERE o.id = reviews.order_id));

ALTER TABLE orders      ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE payments    ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE reviews     ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE menu_items  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

GRANT SELECT ON orders, order_items, payments, reviews, menu_items, restaurants TO app;
GRANT UPDATE (status) ON orders TO app;
GRANT INSERT, UPDATE ON menu_items TO app;

ANALYZE menu_items;
