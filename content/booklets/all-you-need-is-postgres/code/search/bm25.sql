-- Chapter 13, third solution. Needs shared_preload_libraries = 'pg_textsearch'.
\set ON_ERROR_STOP on
SET search_path = delivery, public;

CREATE EXTENSION IF NOT EXISTS pg_textsearch WITH SCHEMA public;

DROP INDEX IF EXISTS menu_items_bm25_idx;
CREATE INDEX menu_items_bm25_idx ON menu_items
  USING bm25 ((name || ' ' || coalesce(description, '')))
  WITH (text_config = 'english');
