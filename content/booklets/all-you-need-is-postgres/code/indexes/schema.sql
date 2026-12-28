-- Chapter 4: the indexes and statistics that the platform keeps.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;

-- A customer's order history.
CREATE INDEX IF NOT EXISTS orders_user_placed_idx ON orders (user_id, placed_at DESC);
-- A restaurant's orders in any period.
CREATE INDEX IF NOT EXISTS orders_restaurant_placed_idx ON orders (restaurant_id, placed_at);
-- The orders that somebody is still waiting for.
CREATE INDEX IF NOT EXISTS orders_open_idx ON orders (courier_id)
  WHERE status IN ('placed', 'preparing', 'picked_up');
-- The payments of an order, and the foreign key check when an order is deleted.
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);

-- A cancelled order has no courier and no delivery time. The planner can't guess that.
CREATE STATISTICS IF NOT EXISTS orders_status_stats (mcv)
  ON status, courier_id, delivered_at FROM orders;

-- The index that orders_user_placed_idx replaces.
DROP INDEX IF EXISTS orders_user_idx;

ANALYZE orders, payments;
