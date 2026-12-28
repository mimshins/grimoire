-- Chapter 14, solution 3: the instance that holds the embeddings.
\set ON_ERROR_STOP on
CREATE EXTENSION vector WITH SCHEMA public;
CREATE SCHEMA delivery;
SET search_path = delivery, public;

-- Copies of what searches filter by. The subscription fills them.
CREATE TABLE restaurants (
  id      bigint PRIMARY KEY,
  name    text NOT NULL,
  cuisine text NOT NULL
);

CREATE TABLE menu_items (
  id            bigint PRIMARY KEY,
  restaurant_id bigint NOT NULL,
  name          text NOT NULL,
  description   text,
  price         numeric(10, 2) NOT NULL,
  search        tsvector GENERATED ALWAYS AS ( -- as in chapter 13
    setweight(to_tsvector('english', name), 'A') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'B')
  ) STORED
);

CREATE INDEX menu_items_restaurant_idx ON menu_items (restaurant_id);
CREATE INDEX menu_items_search_idx ON menu_items USING gin (search);

-- No foreign key: a subscription doesn't fire the triggers behind ON DELETE.
CREATE TABLE menu_embeddings (
  menu_item_id bigint PRIMARY KEY,
  model        text NOT NULL,
  content      text NOT NULL,
  embedding    vector(384) NOT NULL
);

-- Chapter 7's queue, for the worker that makes the embeddings.
CREATE TABLE jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  priority     smallint NOT NULL DEFAULT 0,
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 10,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX jobs_next_idx ON jobs (priority DESC, run_at);

CREATE TABLE jobs_dead (
  id         bigint PRIMARY KEY,
  kind       text NOT NULL,
  payload    jsonb NOT NULL,
  attempts   smallint NOT NULL,
  last_error text,
  created_at timestamptz NOT NULL,
  died_at    timestamptz NOT NULL DEFAULT now()
);

ALTER ROLE delivery SET search_path = delivery, public;

-- The recorded texts, which stand in for the model.
\ir /code/vectors/load.sql
