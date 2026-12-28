-- Chapter 11: the scheduler. It puts jobs into the queue of chapter 7.
\set ON_ERROR_STOP on
SET search_path = delivery;

DROP FUNCTION IF EXISTS start_due_runs(timestamptz);
DROP TABLE IF EXISTS schedule_runs, schedules, invoices;

CREATE TABLE schedules (
  name      text PRIMARY KEY,
  kind      text NOT NULL,
  starts_at timestamp NOT NULL,
  every     interval NOT NULL CHECK (every > interval '0'),
  timezone  text NOT NULL DEFAULT 'UTC',
  missed    text NOT NULL DEFAULT 'once'
              CHECK (missed IN ('skip', 'once', 'all')),
  grace     interval NOT NULL DEFAULT '1 minute',
  overlap   boolean NOT NULL DEFAULT false,
  ticks     bigint NOT NULL DEFAULT 0,
  next_due  timestamptz GENERATED ALWAYS AS
              ((starts_at + every * ticks) AT TIME ZONE timezone) VIRTUAL,
  CONSTRAINT timezone_exists
    CHECK (starts_at AT TIME ZONE timezone IS NOT NULL),
  CONSTRAINT timezone_is_a_full_name
    CHECK (timezone = 'UTC' OR timezone LIKE '%/%'),
  CONSTRAINT short_intervals_use_utc
    CHECK (every >= interval '1 day' OR timezone = 'UTC')
);

CREATE TABLE schedule_runs (
  schedule    text NOT NULL REFERENCES schedules (name),
  due_at      timestamptz NOT NULL,
  noticed_at  timestamptz NOT NULL DEFAULT now(),
  job_id      bigint,
  finished_at timestamptz,
  PRIMARY KEY (schedule, due_at)
);

-- Starts what is due and records what was missed. Any number of sessions may
-- call it at once. Pass a time to try out what happens at that time.
CREATE FUNCTION start_due_runs(at timestamptz DEFAULT now())
RETURNS SETOF schedule_runs
LANGUAGE plpgsql AS $$
DECLARE
  s         schedules;
  run       schedule_runs;
  due       timestamptz;
  following timestamptz;
  start     boolean;
BEGIN
  FOR s IN
    SELECT * FROM schedules
    WHERE next_due <= at
    ORDER BY next_due
    FOR UPDATE SKIP LOCKED
  LOOP
    -- The newest run is still open: come back later.
    CONTINUE WHEN NOT s.overlap AND EXISTS (
      SELECT FROM jobs
      WHERE id = (SELECT r.job_id FROM schedule_runs AS r
                  WHERE r.schedule = s.name AND r.job_id IS NOT NULL
                  ORDER BY r.due_at DESC LIMIT 1));

    LOOP
      due       := (s.starts_at + s.every * s.ticks) AT TIME ZONE s.timezone;
      following := (s.starts_at + s.every * (s.ticks + 1))
                     AT TIME ZONE s.timezone;
      EXIT WHEN due > at;
      s.ticks := s.ticks + 1;
      start := CASE s.missed
        WHEN 'all'  THEN true
        WHEN 'once' THEN following > at
        WHEN 'skip' THEN following > at AND at - due <= s.grace
      END;

      INSERT INTO schedule_runs (schedule, due_at) VALUES (s.name, due)
      ON CONFLICT DO NOTHING
      RETURNING * INTO run;
      CONTINUE WHEN NOT FOUND;

      IF start THEN
        INSERT INTO jobs (kind, payload)
        VALUES (s.kind, jsonb_build_object('schedule', s.name, 'due_at', due))
        RETURNING id INTO run.job_id;
        UPDATE schedule_runs SET job_id = run.job_id
        WHERE schedule = s.name AND due_at = due;
      END IF;
      RETURN NEXT run;
      EXIT WHEN start AND NOT s.overlap;
    END LOOP;

    UPDATE schedules SET ticks = s.ticks WHERE name = s.name;
  END LOOP;
END
$$;

-- What the restaurants owe the platform, for one day in local time.
CREATE TABLE invoices (
  restaurant_id bigint NOT NULL REFERENCES restaurants (id),
  day           date NOT NULL,
  orders        bigint NOT NULL,
  commission    numeric(10, 2) NOT NULL,
  PRIMARY KEY (restaurant_id, day)
);
