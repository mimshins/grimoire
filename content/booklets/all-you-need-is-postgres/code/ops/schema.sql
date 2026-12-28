-- Chapter 21: jobs that leave for another instance need a name of their own.
\set ON_ERROR_STOP on
SET search_path = delivery;

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS key uuid NOT NULL DEFAULT uuidv7();
