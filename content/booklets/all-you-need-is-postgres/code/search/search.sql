WITH found AS MATERIALIZED (
  SELECT m.id, m.name, m.description, m.price,
         r.name AS restaurant, r.cuisine,
         q, ts_rank(m.search, q) AS rank
  FROM websearch_to_tsquery('english', $1) AS q
  JOIN menu_items AS m ON m.search @@ q
  JOIN restaurants AS r ON r.id = m.restaurant_id
), page AS (
  SELECT * FROM found
  WHERE $2 IN ('', cuisine)
  ORDER BY rank DESC, price, id
  LIMIT 20
), facet AS (
  SELECT cuisine, count(*) AS items FROM found GROUP BY cuisine
)
SELECT
  (SELECT count(*) FROM found),
  jsonb_build_object(
    'query', $1,
    'cuisines', (SELECT coalesce(jsonb_object_agg(cuisine, items), '{}')
                 FROM facet),
    'hits', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', id,
        'name', ts_headline('english', name, q,
          'HighlightAll=true, StartSel=[[, StopSel=]]'),
        'description', ts_headline('english', description, q,
          'HighlightAll=true, StartSel=[[, StopSel=]]'),
        'restaurant', restaurant,
        'price', price
      ) ORDER BY rank DESC, price, id), '[]')
      FROM page)
  );
