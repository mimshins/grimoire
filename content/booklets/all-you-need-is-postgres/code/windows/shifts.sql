-- Chapter 2: courier shifts, as a view that lives as long as your session.
-- A gap of more than five minutes between two pings ends a shift.
\set ON_ERROR_STOP on
SET search_path = delivery;

CREATE OR REPLACE TEMP VIEW shifts AS
WITH gaps AS (
  SELECT courier_id, recorded_at,
         recorded_at - lag(recorded_at) OVER (
           PARTITION BY courier_id ORDER BY recorded_at
         ) AS gap
  FROM courier_positions
), numbered AS (
  SELECT courier_id, recorded_at,
         count(*) FILTER (WHERE gap IS NULL OR gap > interval '5 minutes')
           OVER (PARTITION BY courier_id ORDER BY recorded_at
                 ROWS UNBOUNDED PRECEDING) AS shift_no
  FROM gaps
)
SELECT courier_id, shift_no,
       min(recorded_at) AS first_at, max(recorded_at) AS last_at,
       count(*) AS pings, max(recorded_at) - min(recorded_at) AS observed
FROM numbered
GROUP BY courier_id, shift_no;
