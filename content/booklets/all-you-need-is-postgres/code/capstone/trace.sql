-- Everything the platform remembers about one order, in the order it happened:
--   psql -U delivery -v order=999963 -f /code/capstone/trace.sql
\set ON_ERROR_STOP on
SET search_path = delivery;

SELECT to_char(at - (SELECT placed_at FROM orders WHERE id = :order), 'MI:SS.MS') AS after,
       "table", what
FROM (
  SELECT placed_at AS at, 1 AS rank, 0::bigint AS n, 'orders' AS "table", 'placed, ' || total AS what
  FROM orders WHERE id = :order
  UNION ALL
  SELECT created_at, 2, id, 'payments', kind || ' ' || amount
  FROM payments WHERE order_id = :order
  UNION ALL
  SELECT created_at, 3, id, 'events', topic || coalesce(', courier ' || (payload ->> 'courier_id'), '')
  FROM events WHERE key = :'order'
  UNION ALL
  SELECT s.finished_at, 4, s.position, 'workflow_steps', s.name
  FROM workflow_steps AS s WHERE s.workflow_id LIKE 'refund-' || :order || '-%'
  UNION ALL
  SELECT delivered_at, 5, 0, 'orders', 'delivered'
  FROM orders WHERE id = :order AND delivered_at IS NOT NULL
  UNION ALL
  SELECT created_at, 6, id, 'reviews', rating || ' stars'
  FROM reviews WHERE order_id = :order
) AS trace
ORDER BY at, rank, n;
