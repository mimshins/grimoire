-- Puts the three jobs of chapter 16 on the scheduler of chapter 11, from the
-- Monday after the book's Friday. Careful with the book's data: a scheduler
-- that uses the real clock will find most of it older than 28 days, and drop it.
\set ON_ERROR_STOP on
SET search_path = delivery;

INSERT INTO schedules (name, kind, starts_at, every, missed) VALUES
  ('position rollup', 'roll_up_positions', '2026-11-30 03:00', '5 minutes', 'once'),
  ('position weeks', 'prepare_position_weeks', '2026-11-30 03:00', '1 day', 'once'),
  ('position retention', 'forget_position_weeks', '2026-11-30 03:00', '1 day', 'once')
ON CONFLICT (name) DO NOTHING;
