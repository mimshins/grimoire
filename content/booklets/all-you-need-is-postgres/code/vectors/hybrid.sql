WITH words AS (
  SELECT id, row_number() OVER (ORDER BY rank DESC, price, id) AS place
  FROM (
    SELECT m.id, m.price, ts_rank(m.search, q) AS rank
    FROM websearch_to_tsquery('english', $1) AS q
    JOIN menu_items AS m ON m.search @@ q
    WHERE m.restaurant_id = ANY ($3)
    ORDER BY rank DESC, price, id
    LIMIT 50
  ) AS found
), meaning AS (
  SELECT id, row_number() OVER (ORDER BY distance, id) AS place
  FROM (
    SELECT m.id, e.embedding <=> $2::real[]::vector AS distance
    FROM menu_embeddings AS e
    JOIN menu_items AS m ON m.id = e.menu_item_id
    WHERE m.restaurant_id = ANY ($3) AND $2::real[] IS NOT NULL
      AND e.model = $4
    ORDER BY distance
    LIMIT 50
  ) AS nearest
)
SELECT m.id, m.name, r.name AS restaurant,
       words.place AS by_words, meaning.place AS by_meaning
FROM words
FULL JOIN meaning USING (id)
JOIN menu_items AS m USING (id)
JOIN restaurants AS r ON r.id = m.restaurant_id
ORDER BY coalesce(1.0 / (60 + words.place), 0)
       + coalesce(1.0 / (60 + meaning.place), 0) DESC,
         words.place, id
LIMIT 10;
