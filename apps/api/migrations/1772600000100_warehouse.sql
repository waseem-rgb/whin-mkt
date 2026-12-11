-- Up Migration

-- M22-07: data warehouse connectors (Snowflake, BigQuery, Databricks). Reverse ETL models bring
-- warehouse rows onto people (computed traits); warehouse-native audiences fill a static list from
-- a warehouse query. The queries run in the company's own warehouse with its read-only credentials;
-- WHIN-MKT keeps the query text, the column mapping and what the last run did.

CREATE TABLE integrations.warehouse_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  query text NOT NULL CHECK (length(query) BETWEEN 1 AND 4000),
  match_on text NOT NULL CHECK (match_on IN ('email', 'phone', 'user_id')),
  key_column text NOT NULL CHECK (key_column ~ '^[a-z_][a-z0-9_]{0,62}$'),
  -- { "<column>": "<WHIN-MKT field>" }: custom:<key> fields are set; standard ones only fill blanks.
  field_map jsonb NOT NULL CHECK (jsonb_typeof(field_map) = 'object'),
  every_minutes integer CHECK (every_minutes IN (60, 360, 1440)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_run_at timestamptz,
  last_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error text CHECK (length(last_error) <= 60),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('integrations.warehouse_models');
CREATE UNIQUE INDEX warehouse_models_name ON integrations.warehouse_models (tenant_id, connection_id, lower(name));
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.warehouse_models TO whinmkt_app;

CREATE TABLE integrations.warehouse_audiences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  query text NOT NULL CHECK (length(query) BETWEEN 1 AND 4000),
  match_on text NOT NULL CHECK (match_on IN ('email', 'phone', 'user_id')),
  key_column text NOT NULL CHECK (key_column ~ '^[a-z_][a-z0-9_]{0,62}$'),
  -- The static list it keeps (made on the first run).
  list_id uuid REFERENCES segments.segments (id),
  every_minutes integer CHECK (every_minutes IN (60, 360, 1440)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_run_at timestamptz,
  last_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error text CHECK (length(last_error) <= 60),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('integrations.warehouse_audiences');
CREATE UNIQUE INDEX warehouse_audiences_name ON integrations.warehouse_audiences (tenant_id, connection_id, lower(name));
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.warehouse_audiences TO whinmkt_app;

-- Down Migration
DROP TABLE integrations.warehouse_audiences;
DROP TABLE integrations.warehouse_models;
