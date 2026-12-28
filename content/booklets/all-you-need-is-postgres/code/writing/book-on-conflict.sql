-- pgbench: the same as book-plain.sql, with ON CONFLICT DO NOTHING.
\set t random(1, 3)
DO $$
BEGIN
  INSERT INTO reservations
    (restaurant_id, table_no, user_id, party_size, during)
  VALUES (1644, 1 + floor(random() * 3)::int, 44, 2,
          tstzrange('2026-12-31 20:00+00', '2026-12-31 22:00+00'))
  ON CONFLICT ON CONSTRAINT reservations_no_overlap DO NOTHING;
END;
$$;
DELETE FROM reservations WHERE restaurant_id = 1644 AND table_no = :t;
