-- Computes daily_sales again for a range of days, the last one included:
--   psql -v first=2026-10-01 -v last=2026-10-31 -f rebuild.sql
-- It holds the bookmark of the consumer, so the two never write at once.
\set ON_ERROR_STOP on
SET search_path = delivery;

BEGIN;
INSERT INTO consumer_offsets (consumer) VALUES ('daily-sales')
ON CONFLICT DO NOTHING;
SELECT FROM consumer_offsets WHERE consumer = 'daily-sales' FOR UPDATE \g /dev/null

DELETE FROM daily_sales WHERE day BETWEEN :'first' AND :'last';

INSERT INTO daily_sales (restaurant_id, day, orders, gross, refunds)
SELECT r.id, days.day::date, s.orders, s.gross, s.refunds
FROM restaurants AS r
CROSS JOIN generate_series(:'first'::timestamp, :'last', '1 day') AS days(day)
CROSS JOIN LATERAL sales_on(r.id, days.day::date) AS s
WHERE s.orders > 0;
COMMIT;
