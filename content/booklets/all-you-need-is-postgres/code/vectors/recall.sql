-- How often does the index return what an exact search returns? This asks 58
-- queries for 10 dishes each. Run it after a change to the index, a setting, or
-- the data. For another index, set what it covers, and which knob to turn:
--   psql -v vec='embedding::halfvec(384)' -f recall.sql
--   psql -v knob=ivfflat.probes -v values=1,6,12,24 -f recall.sql
\set ON_ERROR_STOP on
SET search_path = delivery, public;
SET client_min_messages = warning;

\if :{?vec}
\else
  \set vec embedding
\endif
\if :{?knob}
\else
  \set knob hnsw.ef_search
  \set values 10,20,40,80,160,400
\endif

CREATE TEMP TABLE question AS
SELECT content, embedding::vector(384)
FROM embedded_texts
WHERE kind = 'query' AND model = 'all-MiniLM-L6-v2';

SET enable_indexscan = off;
CREATE TEMP TABLE exact AS
SELECT q.content, top.menu_item_id
FROM question AS q
CROSS JOIN LATERAL (
  SELECT menu_item_id FROM menu_embeddings
  ORDER BY embedding <=> q.embedding LIMIT 10
) AS top;
RESET enable_indexscan;
SET enable_seqscan = off;

PREPARE recall (text) AS
SELECT $1 AS setting,
       round(avg(hits) * 10, 1) AS recall,
       count(*) FILTER (WHERE hits <= 5) AS half_wrong
FROM (
  SELECT count(e) AS hits
  FROM question AS q
  LEFT JOIN LATERAL (
    SELECT menu_item_id FROM menu_embeddings
    ORDER BY :vec <=> q.:vec LIMIT 10
  ) AS top ON true
  LEFT JOIN exact AS e USING (content, menu_item_id)
  GROUP BY q.content
) AS each;

SELECT format('SET %s = %s; EXECUTE recall (%L)', :'knob', v, v)
FROM unnest(string_to_array(:'values', ',')) AS v \gexec
