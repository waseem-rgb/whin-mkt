-- Up Migration

-- M22-01: the integrations hub. One connection per company and connector (Salesforce, Shopify,
-- Stripe, Slack…), its sealed credentials (OAuth tokens or keys: AES-256-GCM with the integrations
-- key, bound to the company, connector and purpose; never returned), its field mapping, its sync
-- cursors and schedule; each sync run (a job in platform.jobs); each provider webhook event (once
-- per event id); and, for the local mocks, the provider's own records (what a real Shopify or
-- Salesforce would hold), so syncs and pushes can be tried on this machine.

CREATE TABLE integrations.hub_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  status text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connecting', 'connected', 'failed')),
  status_reason text CHECK (status_reason ~ '^[a-z_]{1,60}$'),
  -- Sealed JSON of the secret values (tokens, keys); the last 4 characters of the main one.
  credentials_encrypted text,
  credential_last4 text CHECK (length(credential_last4) <= 4),
  token_expires_at timestamptz,
  -- The provider account it is linked to ("Lotus Retail (mock)", a shop domain): shown, not secret.
  account_label text CHECK (length(account_label) <= 200),
  -- Settings that are not secret (store address, measurement id, channel).
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  -- { "<object>": { "<provider field>": "<WHIN-MKT field>" | null } }
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(mapping) = 'object'),
  cursors jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(cursors) = 'object'),
  sync_every_minutes integer CHECK (sync_every_minutes IN (15, 60, 360)),
  last_sync_requested_at timestamptz,
  last_synced_at timestamptz,
  total_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  webhook_secret_encrypted text,
  -- OAuth: the state is kept only as its SHA-256, for 15 minutes, once.
  oauth_state_hash text CHECK (oauth_state_hash ~ '^[0-9a-f]{64}$'),
  oauth_state_expires_at timestamptz,
  -- Mock only: the next tries fail on purpose (hand test of retries): { "remaining": 2, "kind": "temporary" }.
  mock_failures jsonb,
  -- The connector's own server source in the CDP (M21): its events are kept under it.
  cdp_source_id uuid REFERENCES cdp.sources (id),
  connected_at timestamptz,
  connected_by uuid,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider)
);
CREATE UNIQUE INDEX hub_connections_state_idx ON integrations.hub_connections (oauth_state_hash) WHERE oauth_state_hash IS NOT NULL;
SELECT app.enable_tenant_isolation('integrations.hub_connections');
GRANT SELECT, INSERT, UPDATE ON integrations.hub_connections TO whinmkt_app;

CREATE TABLE integrations.hub_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id),
  trigger text NOT NULL CHECK (trigger IN ('manual', 'schedule', 'connect')),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'retrying', 'done', 'failed')),
  tries integer NOT NULL DEFAULT 0,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_code text CHECK (error_code ~ '^[a-z_]{1,60}$'),
  job_id uuid,
  requested_by uuid,
  requested_by_name text CHECK (length(requested_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX hub_sync_runs_connection_idx ON integrations.hub_sync_runs (tenant_id, connection_id, created_at DESC);
-- One open run per connection: a second "Sync now" (or a worker) gets the open one.
CREATE UNIQUE INDEX hub_sync_runs_open_idx ON integrations.hub_sync_runs (connection_id) WHERE status IN ('waiting', 'running', 'retrying');
SELECT app.enable_tenant_isolation('integrations.hub_sync_runs');
GRANT SELECT, INSERT, UPDATE ON integrations.hub_sync_runs TO whinmkt_app;

CREATE TABLE integrations.hub_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  topic text NOT NULL CHECK (length(topic) BETWEEN 1 AND 80),
  status text NOT NULL CHECK (status IN ('processed', 'ignored', 'failed')),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, event_id)
);
CREATE INDEX hub_webhook_events_recent_idx ON integrations.hub_webhook_events (tenant_id, connection_id, received_at DESC);
SELECT app.enable_tenant_isolation('integrations.hub_webhook_events');
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.hub_webhook_events TO whinmkt_app;

-- What came in, once per provider record: which WHIN-MKT person it is, and its latest small state
-- (an order's amount, a ticket's status and subject). Never message bodies or card details.
CREATE TABLE integrations.hub_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id),
  object text NOT NULL CHECK (object ~ '^[a-z][a-z_]{1,39}$'),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 200),
  contact_id uuid REFERENCES contacts.contacts (id),
  state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(state) = 'object'),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, object, external_id)
);
CREATE INDEX hub_records_contact_idx ON integrations.hub_records (tenant_id, contact_id, object) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('integrations.hub_records');
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.hub_records TO whinmkt_app;

-- The local mocks' own data: what the provider holds (seeded on connect, changed by pushes and by
-- the "add sample activity" button). seq is the sync cursor.
CREATE TABLE integrations.hub_mock_objects (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  provider text NOT NULL,
  object text NOT NULL,
  external_id text NOT NULL,
  data jsonb NOT NULL,
  seq bigserial,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider, object, external_id)
);
CREATE INDEX hub_mock_objects_seq_idx ON integrations.hub_mock_objects (tenant_id, provider, object, seq);
SELECT app.enable_tenant_isolation('integrations.hub_mock_objects');
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.hub_mock_objects TO whinmkt_app;
GRANT USAGE ON SEQUENCE integrations.hub_mock_objects_seq_seq TO whinmkt_app;

-- A provider webhook's connection, before any company is known (only what the check needs).
CREATE FUNCTION integrations.hub_webhook_target(connection uuid) RETURNS TABLE (id uuid, tenant_id uuid, provider text, mode text, webhook_secret_encrypted text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integrations AS $$
  SELECT c.id, c.tenant_id, c.provider, c.mode, c.webhook_secret_encrypted FROM integrations.hub_connections c
   WHERE c.id = connection AND c.status IN ('connected', 'failed')
$$;
REVOKE ALL ON FUNCTION integrations.hub_webhook_target(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integrations.hub_webhook_target(uuid) TO whinmkt_app;

-- The OAuth callback's connection by its state hash, before the company is checked against the session.
CREATE FUNCTION integrations.hub_oauth_target(state_hash text) RETURNS TABLE (id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integrations AS $$
  SELECT c.id, c.tenant_id FROM integrations.hub_connections c WHERE c.oauth_state_hash = state_hash AND c.oauth_state_expires_at > now()
$$;
REVOKE ALL ON FUNCTION integrations.hub_oauth_target(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integrations.hub_oauth_target(text) TO whinmkt_app;

-- The companies with a scheduled connection that is due (the hub.schedule loop).
CREATE FUNCTION integrations.hub_due_companies() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integrations AS $$
  SELECT DISTINCT tenant_id FROM integrations.hub_connections
   WHERE status = 'connected' AND sync_every_minutes IS NOT NULL
     AND (last_sync_requested_at IS NULL OR last_sync_requested_at <= now() - make_interval(mins => sync_every_minutes))
$$;
REVOKE ALL ON FUNCTION integrations.hub_due_companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integrations.hub_due_companies() TO whinmkt_app;

-- Down Migration
DROP FUNCTION integrations.hub_due_companies();
DROP FUNCTION integrations.hub_oauth_target(text);
DROP FUNCTION integrations.hub_webhook_target(uuid);
DROP TABLE integrations.hub_mock_objects;
DROP TABLE integrations.hub_records;
DROP TABLE integrations.hub_webhook_events;
DROP TABLE integrations.hub_sync_runs;
DROP TABLE integrations.hub_connections;
