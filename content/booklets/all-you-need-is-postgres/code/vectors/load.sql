-- Chapter 14, solution 1: the texts that have been through the model, once each.
-- Core Postgres is enough for this file.
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET client_min_messages = warning;

DROP TABLE IF EXISTS embedded_texts;

CREATE TABLE embedded_texts (
  model     text NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('dish', 'query')),
  content   text NOT NULL,
  embedding real[] NOT NULL,
  PRIMARY KEY (model, content)
);

COPY embedded_texts (model, kind, content, embedding)
FROM '/code/vectors/embeddings.tsv';

CREATE OR REPLACE FUNCTION dot_product(a real[], b real[]) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN (SELECT sum(x::double precision * y) FROM unnest(a, b) AS t (x, y));

ANALYZE embedded_texts;
