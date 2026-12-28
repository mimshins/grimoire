-- Which confirmed orders does this server not know?
--   psql -U delivery -f /code/capstone/lost.sql <confirmed.txt
\set ON_ERROR_STOP on
SET search_path = delivery;
CREATE TEMP TABLE confirmed (key text, basket text);
\copy confirmed FROM pstdin
SELECT count(*) AS confirmed, count(*) FILTER (WHERE k.key IS NULL) AS lost
FROM confirmed AS c LEFT JOIN idempotency_keys AS k USING (key);
