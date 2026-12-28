-- Proves the repaired weekly report against the payments. Every check divides by
-- zero when it fails, or when there is nothing to check, so psql stops with an
-- error.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET timezone = 'UTC';

\echo 'one row per order after the join to refunds'
SELECT count(*) AS rows, count(DISTINCT o.id) AS orders,
       1 / (count(*) > 0 AND count(*) = count(DISTINCT o.id))::int AS ok
FROM orders AS o
LEFT JOIN (
  SELECT order_id, sum(amount) AS amount
  FROM payments
  WHERE kind = 'refund' AND status = 'succeeded'
  GROUP BY order_id
) AS f ON f.order_id = o.id
WHERE o.placed_at >= '2026-11-16' AND o.placed_at < '2026-11-23';

\echo 'total minus refunds equals the payments, for every order of the year'
WITH report AS (
  SELECT o.id, o.total - coalesce(f.amount, 0) AS net
  FROM orders AS o
  LEFT JOIN (
    SELECT order_id, sum(amount) AS amount
    FROM payments
    WHERE kind = 'refund' AND status = 'succeeded'
    GROUP BY order_id
  ) AS f ON f.order_id = o.id
), ledger AS (
  SELECT order_id AS id,
         sum(CASE kind WHEN 'charge' THEN amount ELSE -amount END) AS net
  FROM payments
  WHERE status = 'succeeded'
  GROUP BY order_id
), checked AS (
  SELECT count(*) AS orders,
         count(*) FILTER (WHERE r.net IS DISTINCT FROM l.net) AS wrong
  FROM report AS r
  FULL JOIN ledger AS l ON l.id = r.id
)
SELECT orders, wrong, 1 / (orders > 0 AND wrong = 0)::int AS ok
FROM checked;

\echo 'payments that cross the edge of the week explain the rest'
WITH signed AS (
  SELECT CASE p.kind WHEN 'charge' THEN p.amount ELSE -p.amount END AS amount,
         o.placed_at <@ w.week AS ordered_in,
         p.created_at <@ w.week AS paid_in
  FROM payments AS p
  JOIN orders AS o ON o.id = p.order_id
  CROSS JOIN (VALUES (tstzrange('2026-11-16', '2026-11-23'))) AS w (week)
  WHERE p.status = 'succeeded'
), sums AS (
  SELECT sum(amount) FILTER (WHERE ordered_in) AS report,
         coalesce(sum(amount) FILTER (WHERE paid_in AND NOT ordered_in), 0)
           AS from_other_weeks,
         coalesce(sum(amount) FILTER (WHERE ordered_in AND NOT paid_in), 0)
           AS paid_in_other_weeks,
         sum(amount) FILTER (WHERE paid_in) AS bank
  FROM signed
)
SELECT *, 1 / coalesce(report = 955870.25 AND bank = 955897.75, false)::int
         AS ok
FROM sums;
