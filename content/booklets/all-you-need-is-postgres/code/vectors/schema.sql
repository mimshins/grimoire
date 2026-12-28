-- Chapter 14: vector search. Needs the image with the extensions
-- and chapter 7's queue.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET client_min_messages = warning;

\ir load.sql

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

DROP TABLE IF EXISTS menu_embeddings;

CREATE TABLE menu_embeddings (
  menu_item_id bigint PRIMARY KEY REFERENCES menu_items (id) ON DELETE CASCADE,
  model        text NOT NULL,
  content      text NOT NULL,
  embedding    vector(384) NOT NULL
);

-- A new dish or a new text queues its embedding. A new price doesn't.
CREATE OR REPLACE FUNCTION queue_embedding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
BEGIN
  INSERT INTO jobs (kind, payload)
  VALUES ('embed_menu_item', jsonb_build_object('menu_item_id', NEW.id));
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER queue_embedding
  AFTER INSERT OR UPDATE OF name, description ON menu_items
  FOR EACH ROW EXECUTE FUNCTION queue_embedding();

-- The seed has 100 distinct dishes, and real menus don't repeat themselves like
-- that. So each item's vector leans toward a second, random dish, and gets some
-- noise. These vectors are synthetic. They are the same on every run.
SELECT setseed(0.14) \g /dev/null

INSERT INTO menu_embeddings (menu_item_id, model, content, embedding)
SELECT i.id, d.model, d.content,
       l2_normalize(d.embedding + array_fill(i.lean, ARRAY[384])::vector * o.embedding
                    + i.noise)
FROM (
  SELECT id, concat_ws(': ', name, description) AS content,
         (0.8 * random())::real AS lean,
         1 + floor(random() * 100)::int AS other,
         (SELECT array_agg(random_normal(0, 0.02))::vector
          FROM generate_series(1, 384) WHERE m.id > 0) AS noise
  FROM (SELECT * FROM menu_items ORDER BY id) AS m
) AS i
JOIN (
  SELECT model, content, embedding::vector FROM embedded_texts
  WHERE kind = 'dish' AND model = 'all-MiniLM-L6-v2'
) AS d ON d.content = i.content
JOIN (
  SELECT embedding::vector, row_number() OVER (ORDER BY content COLLATE "C") AS n
  FROM embedded_texts WHERE kind = 'dish' AND model = 'all-MiniLM-L6-v2'
) AS o ON o.n = i.other;

CREATE INDEX IF NOT EXISTS menu_items_restaurant_idx ON menu_items (restaurant_id);

ALTER TABLE menu_embeddings CLUSTER ON menu_embeddings_pkey;
CLUSTER menu_embeddings;
VACUUM (ANALYZE) menu_embeddings;
