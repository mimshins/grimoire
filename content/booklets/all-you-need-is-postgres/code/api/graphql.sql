-- Chapter 20: the same contract as GraphQL. Needs the extensions image, and
-- api/schema.sql before it.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS pg_graphql;
GRANT USAGE ON SCHEMA graphql TO api_support;

-- A view has no primary key and no foreign keys, so they are declared here.
COMMENT ON VIEW api.orders IS
  '@graphql({"primary_key_columns": ["id"], "max_rows": 100})';

COMMENT ON VIEW api.order_items IS '@graphql({
  "primary_key_columns": ["order_id", "line_no"],
  "foreign_keys": [{
    "local_name": "items", "local_columns": ["order_id"],
    "foreign_name": "order", "foreign_schema": "api",
    "foreign_table": "orders", "foreign_columns": ["id"]
  }]
})';
