-- Up Migration

-- M00-10: links to WHIN-Finance and WHIN-CRM (docs/integrations/). Every table is company-owned
-- (app.enable_tenant_isolation); the API role gets SELECT, INSERT, UPDATE only (nothing is deleted:
-- a link is switched back to "not connected", never removed).
CREATE SCHEMA integrations;
GRANT USAGE ON SCHEMA integrations TO whinmkt_app;

-- One connection per company per system. Secrets (the API key we call with, the webhook secret
-- the other system signs with) are stored only encrypted (AES-256-GCM, key INTEGRATIONS_KEY);
-- the API shows the last 4 characters of the key, never the key.
CREATE TABLE integrations.connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  system text NOT NULL CHECK (system IN ('finance', 'crm')),
  -- mock = the built-in sample service (local mode); live = the real system at base_url.
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  base_url text CHECK (base_url IS NULL OR (length(base_url) <= 300 AND base_url ~ '^https?://')),
  credential_encrypted text,
  credential_last4 text CHECK (credential_last4 IS NULL OR length(credential_last4) <= 4),
  webhook_secret_encrypted text,
  status text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connected', 'failed')),
  -- Why the last test or sync failed (a reason code with EN/AR/HI text), NULL otherwise.
  status_reason text CHECK (status_reason IS NULL OR status_reason ~ '^[a-z_]{1,64}$'),
  last_tested_at timestamptz,
  last_synced_at timestamptz,
  -- Per data type: what the last sync fetched, and everything fetched so far.
  last_sync_counts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(last_sync_counts) = 'object'),
  total_counts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(total_counts) = 'object'),
  -- Per data type: the cursor the next sync continues from.
  sync_cursors jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sync_cursors) = 'object'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, system),
  CHECK ((credential_encrypted IS NULL) = (credential_last4 IS NULL))
);
SELECT app.enable_tenant_isolation('integrations.connections');
-- An inbound webhook has no session: the API first finds the one connection named in the
-- webhook address (app.webhook_connection_id, set only by the webhook handler, with no company
-- open), checks the signature with that connection's secret, then works inside its company.
CREATE POLICY webhook_lookup ON integrations.connections FOR SELECT
  USING (id = nullif(current_setting('app.webhook_connection_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON integrations.connections TO whinmkt_app;

-- Events the other systems sent us (webhooks), kept once per event id: a retry or a replay of the
-- same event is acknowledged and never stored or processed twice. Payloads are thin (ids, numbers,
-- amounts), as in WHIN-Finance; later stories process them and set processed_at.
CREATE TABLE integrations.inbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.connections (id),
  system text NOT NULL CHECK (system IN ('finance', 'crm')),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 100),
  event_type text NOT NULL CHECK (length(event_type) BETWEEN 1 AND 100),
  occurred_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- received = waiting for the story that uses it; ignored = a type we do not use;
  -- processed / failed = set by later stories.
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  processed_at timestamptz,
  data jsonb NOT NULL DEFAULT '{}',
  UNIQUE (tenant_id, system, event_id)
);
CREATE INDEX inbox_events_received_idx ON integrations.inbox_events (tenant_id, system, received_at DESC);
SELECT app.enable_tenant_isolation('integrations.inbox_events');
GRANT SELECT, INSERT, UPDATE ON integrations.inbox_events TO whinmkt_app;

-- The mock Finance and CRM services (local mode): realistic sample records per company, plus what
-- WHIN-MKT sent them. seq is the cursor ("everything after seq N").
CREATE TABLE integrations.mock_records (
  seq bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  system text NOT NULL CHECK (system IN ('finance', 'crm')),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$'),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, system, kind, external_id)
);
CREATE INDEX mock_records_cursor_idx ON integrations.mock_records (tenant_id, system, kind, seq);
SELECT app.enable_tenant_isolation('integrations.mock_records');
GRANT SELECT, INSERT, UPDATE ON integrations.mock_records TO whinmkt_app;
GRANT USAGE ON SEQUENCE integrations.mock_records_seq_seq TO whinmkt_app;

-- Down Migration

DROP SCHEMA integrations CASCADE;
