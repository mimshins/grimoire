-- Checks the edges of shifts.sql on two made-up couriers, then rolls back.
\ir shifts.sql
BEGIN;
INSERT INTO couriers (full_name, vehicle, hired_on)
VALUES ('Test One', 'bike', '2026-01-01'), ('Test Two', 'bike', '2026-01-01');

INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
SELECT c.id, timestamptz '2026-12-01 00:00+00' + p.minute * interval '1 minute', 0, 0
FROM (VALUES ('Test One', 0), ('Test One', 5), ('Test One', 11),
             ('Test Two', 12)) AS p(name, minute)
JOIN couriers AS c ON c.full_name = p.name;

DO $$
BEGIN
  ASSERT (
    SELECT array_agg(s.pings || ':' || extract(epoch FROM s.observed)::int
                     ORDER BY c.full_name, s.shift_no)
    FROM shifts AS s JOIN couriers AS c ON c.id = s.courier_id
    WHERE c.full_name LIKE 'Test %'
  ) = ARRAY['2:300', '1:0', '1:0'], 'shifts are cut in the wrong place';
END $$;
ROLLBACK;
\echo ok
