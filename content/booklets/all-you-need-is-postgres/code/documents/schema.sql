-- Chapter 6: the options of a dish as a document, and the rules it must follow.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

ALTER TABLE menu_items
  DROP CONSTRAINT IF EXISTS options_keys,
  DROP CONSTRAINT IF EXISTS options_allergens,
  DROP CONSTRAINT IF EXISTS options_allergen_names,
  DROP CONSTRAINT IF EXISTS options_spice,
  DROP CONSTRAINT IF EXISTS options_prices,
  DROP CONSTRAINT IF EXISTS options_schema;
DROP INDEX IF EXISTS menu_items_options_idx;

\ir options.sql

CREATE INDEX menu_items_options_idx ON menu_items
  USING gin (options jsonb_path_ops);

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS spice smallint
  GENERATED ALWAYS AS ((options ->> 'spice')::smallint) STORED;

ALTER TABLE menu_items
  ADD CONSTRAINT options_keys CHECK (
    options - ARRAY['allergens', 'diet', 'spice', 'choices'] = '{}'),
  ADD CONSTRAINT options_allergens CHECK (
    options IS NULL
    OR coalesce(jsonb_typeof(options -> 'allergens'), 'missing') = 'array'),
  ADD CONSTRAINT options_allergen_names CHECK (
    options -> 'allergens' <@ '["celery", "egg", "fish", "gluten", "milk",
      "mustard", "nuts", "sesame", "shellfish", "soy"]'),
  ADD CONSTRAINT options_spice CHECK (
    jsonb_typeof(options -> 'spice') = 'number' AND spice BETWEEN 0 AND 3),
  ADD CONSTRAINT options_prices CHECK (
    NOT options @? '$.choices[*].of[*]
                    ? (@.price.type() <> "number" || @.price < 0)');

ANALYZE menu_items;
