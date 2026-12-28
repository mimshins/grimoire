-- pgbench: somebody types a word into the search box.
\set n random(1, 6)
SELECT m.id, m.name, m.price, ts_rank(m.search, q) AS rank
FROM websearch_to_tsquery('english',
       (ARRAY['kunefe', 'pizza', 'ramen', 'curry', 'soup', 'cheese'])[:n]) AS q
JOIN menu_items AS m ON m.search @@ q
ORDER BY rank DESC, m.price, m.id
LIMIT 20;
