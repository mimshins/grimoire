-- Chapter 13: full-text search.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

DROP MATERIALIZED VIEW IF EXISTS menu_words;
DROP INDEX IF EXISTS reviews_body_search_idx;
ALTER TABLE menu_items DROP COLUMN IF EXISTS search;

ALTER TABLE menu_items ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', name), 'A') ||
  setweight(to_tsvector('english', coalesce(description, '')), 'B')
) STORED;

CREATE INDEX menu_items_search_idx ON menu_items USING gin (search);

CREATE INDEX reviews_body_search_idx ON reviews
  USING gin (to_tsvector('english', body));

-- Every word on the menus, as written. The inner query is a string, and it runs
-- without our search_path, so it names the schema.
CREATE MATERIALIZED VIEW menu_words AS
SELECT word, ndoc
FROM ts_stat($$
  SELECT to_tsvector('simple', name || ' ' || coalesce(description, ''))
  FROM delivery.menu_items
$$)
WHERE to_tsvector('english', word) <> '';

CREATE UNIQUE INDEX menu_words_word_idx ON menu_words (word);
CREATE INDEX menu_words_trgm_idx ON menu_words USING gin (word gin_trgm_ops);

ANALYZE menu_items, reviews, menu_words;
