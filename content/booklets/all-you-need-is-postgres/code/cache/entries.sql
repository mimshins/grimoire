-- The table of solution 2. A dedicated cache instance needs only this file.
CREATE UNLOGGED TABLE cache_entries (
  key        text PRIMARY KEY,
  value      json NOT NULL,
  took       interval NOT NULL,
  expires_at timestamptz NOT NULL
) WITH (fillfactor = 50);
