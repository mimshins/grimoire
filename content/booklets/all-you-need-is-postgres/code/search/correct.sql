SELECT string_agg(
         coalesce(regexp_replace(typed.word, '\w+', near.word), typed.word),
         ' ' ORDER BY typed.n)
FROM regexp_split_to_table($1, '\s+') WITH ORDINALITY AS typed (word, n)
LEFT JOIN LATERAL (
  SELECT w.word
  FROM menu_words AS w
  WHERE w.word % typed.word
    AND similarity(w.word, typed.word) >= 0.4
    AND to_tsvector('english', typed.word) <> ''
    AND NOT EXISTS (
      SELECT FROM menu_items
      WHERE search @@ plainto_tsquery('english', typed.word))
  ORDER BY similarity(w.word, typed.word) DESC, w.ndoc DESC, w.word
  LIMIT 1
) AS near ON true;
