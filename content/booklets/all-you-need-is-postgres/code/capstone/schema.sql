-- Chapter 22: every chapter's schema, in the order of the book, on one database.
-- Needs the image with the extensions. The last part is what was missing between
-- the chapters.
\set ON_ERROR_STOP on

\ir ../writing/schema.sql
\ir ../indexes/schema.sql
\ir ../documents/schema.sql
\ir ../queue/schema.sql
\ir ../bus/schema.sql
\ir ../cache/schema.sql
\ir ../limit/schema.sql
\ir ../scheduler/schema.sql
\ir ../flow/schema.sql
\ir ../search/schema.sql
\ir ../vectors/schema.sql
\ir ../geo/schema.sql
\ir ../timeseries/schema.sql
\ir ../analytics/schema.sql
\ir ../audit/schema.sql
\ir ../tenancy/schema.sql
\ir ../api/schema.sql
\ir ../ops/schema.sql

SET search_path = delivery;
SET client_min_messages = warning;

-- Chapter 19 signs in restaurants, and chapter 20 needs to know the customer.
DROP TABLE IF EXISTS customer_sessions;
CREATE TABLE customer_sessions (
  token_hash bytea PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users (id),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days'
);

-- A restaurant that changes a price ends the cached page in the same transaction.
GRANT SELECT, DELETE ON cache_entries TO app;

-- Chapter 17's trigger, which isn't in a file there. A refund publishes its own
-- event, whoever writes it.
CREATE OR REPLACE FUNCTION publish_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
BEGIN
  INSERT INTO events (topic, key, payload)
  VALUES ('payment.succeeded', NEW.order_id::text, jsonb_build_object(
    'order_id', NEW.order_id, 'kind', NEW.kind, 'amount', NEW.amount::text));
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER publish_refund AFTER INSERT ON payments
  FOR EACH ROW WHEN (NEW.kind = 'refund' AND NEW.status = 'succeeded')
  EXECUTE FUNCTION publish_refund();

-- The regular work. Chapter 16's upkeep isn't here: with a real clock it would
-- drop the seed's positions, which are older than 28 days by now.
INSERT INTO schedules (name, kind, starts_at, every, missed) VALUES
  ('sweep', 'sweep', date_trunc('hour', now() AT TIME ZONE 'UTC'), '5 minutes', 'skip'),
  ('position rollup', 'roll_up_positions',
   date_trunc('hour', now() AT TIME ZONE 'UTC'), '5 minutes', 'once'),
  ('views', 'refresh_views',
   date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day 4 hours', '1 day', 'once');
