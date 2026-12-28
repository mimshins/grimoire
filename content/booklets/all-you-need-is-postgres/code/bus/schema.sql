-- Chapter 8: the event bus.
\set ON_ERROR_STOP on
SET search_path = delivery;

DROP TABLE IF EXISTS events, consumer_offsets;

CREATE TABLE events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic      text NOT NULL,
  key        text NOT NULL,
  payload    jsonb NOT NULL,
  xid        xid8 NOT NULL DEFAULT pg_current_xact_id(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX events_position_idx ON events (xid, id);

CREATE TABLE consumer_offsets (
  consumer text PRIMARY KEY,
  xid      xid8 NOT NULL DEFAULT '0',
  id       bigint NOT NULL DEFAULT 0
);
