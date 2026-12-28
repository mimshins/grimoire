-- Friday, 18:53, and Bram hasn't ordered yet. Takes his order out of the seed, so
-- that he can place it again, and signs him in with a hundred others.
\set ON_ERROR_STOP on
SET search_path = delivery;

BEGIN;
DELETE FROM reviews WHERE order_id = 999963;
DELETE FROM payments WHERE order_id = 999963;
DELETE FROM order_items WHERE order_id = 999963;
DELETE FROM orders WHERE id = 999963;
-- The next order gets his number, and the one after that gets 1000001.
ALTER TABLE orders ALTER id SET INCREMENT BY 38 RESTART WITH 999963;

INSERT INTO customer_sessions (token_hash, user_id)
SELECT sha256(convert_to('customer-' || id, 'UTF8')), id
FROM users WHERE id <= 100 OR id = 14571
ON CONFLICT DO NOTHING;
COMMIT;

-- The sales of that Friday, without him.
\set first 2026-11-27
\set last 2026-11-27
\ir ../analytics/rebuild.sql
