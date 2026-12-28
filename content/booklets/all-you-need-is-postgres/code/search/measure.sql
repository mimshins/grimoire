-- The page counts of chapter 13. Needs search/schema.sql and search/bm25.sql.
-- Read the first "Buffers" of each plan. Run it on new indexes: the last part
-- changes rows, so a second run shows somewhat higher counts for BM25.
\set ON_ERROR_STOP on
SET search_path = delivery, public;

SELECT format($$EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
         SELECT id FROM menu_items, websearch_to_tsquery('english', %L) AS q
         WHERE search @@ q ORDER BY ts_rank(search, q) DESC LIMIT 20$$, word),
       format($$EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
         SELECT id FROM menu_items
         ORDER BY (name || ' ' || coalesce(description, ''))
                  <@> to_bm25query(%L, 'menu_items_bm25_idx') LIMIT 20$$, word)
FROM unnest(ARRAY['saffron', 'lamb', 'chicken', 'tomato']) AS word \gexec

\echo Five Mexican dishes with tomato: BM25, then ts_rank
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT m.id, m.name
FROM menu_items AS m
JOIN restaurants AS r ON r.id = m.restaurant_id
WHERE r.cuisine = 'mexican'
ORDER BY (m.name || ' ' || coalesce(m.description, ''))
         <@> to_bm25query('tomato', 'menu_items_bm25_idx')
LIMIT 5;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT m.id, m.name
FROM websearch_to_tsquery('english', 'tomato') AS q
JOIN menu_items AS m ON m.search @@ q
JOIN restaurants AS r ON r.id = m.restaurant_id
WHERE r.cuisine = 'mexican'
ORDER BY ts_rank(m.search, q) DESC, m.price, m.id
LIMIT 5;

\echo The pending list, before and after 2,000 changed descriptions
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT id FROM menu_items WHERE search @@ websearch_to_tsquery('english', 'saffron');
BEGIN;
UPDATE menu_items SET description = coalesce(description, '') || ' and basil'
WHERE id <= 2000;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT id FROM menu_items WHERE search @@ websearch_to_tsquery('english', 'saffron');
ROLLBACK;
VACUUM menu_items;

\echo Japanese has no spaces
SELECT to_tsvector('english', 'マルゲリータピザとサラダ');
