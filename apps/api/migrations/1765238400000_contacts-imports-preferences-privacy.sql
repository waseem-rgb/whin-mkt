-- Up Migration

-- M01-02, M01-08, M01-05: contact imports (with consent proof), the preference centre's tokens,
-- erasure tombstones and data-subject rights requests. Company-owned: row-level security everywhere.

-- ------------------------------------------------------------------ imports (M01-02)
-- One row per import. The uploaded file itself is never stored: its parsed rows are kept in
-- `rows` only while the import is a draft and cleared when it is completed or discarded.
CREATE TABLE contacts.imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  format text NOT NULL CHECK (format IN ('csv', 'xlsx')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed', 'discarded')),
  headings text[] NOT NULL DEFAULT '{}',
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count BETWEEN 0 AND 50000),
  -- [{ row, cells: [...] }] while a draft; NULL afterwards.
  rows jsonb,
  -- { "<heading>": "email" | "custom.<key>" | "tags" | "brand" | "consent.<purpose>" | "ignore" … }
  mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mapping) = 'object'),
  -- The consent step: basis per purpose, proof (source, date, notice), duplicates policy.
  consent jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(consent) = 'object'),
  duplicate_policy text NOT NULL DEFAULT 'skip' CHECK (duplicate_policy IN ('skip', 'update', 'create')),
  brand_id uuid REFERENCES tenant.brands (id),
  -- { created, updated, skipped, erased, marketable, notMarketable, consentRecords }
  counts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(counts) = 'object'),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (status = 'draft' OR rows IS NULL)
);
SELECT app.enable_tenant_isolation('contacts.imports');
CREATE INDEX imports_recent_idx ON contacts.imports (tenant_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON contacts.imports TO whinmkt_app;

-- Which import created or updated a contact (for the person's data export).
ALTER TABLE contacts.contacts ADD COLUMN import_id uuid REFERENCES contacts.imports (id);
-- M01-05: when the person's data was erased (the row stays as an archived shell).
ALTER TABLE contacts.contacts ADD COLUMN erased_at timestamptz;

-- ------------------------------------------------------------------ erasure (M01-05)
-- Erasure blanks a contact's event summaries; nothing else about an event may ever change.
CREATE OR REPLACE FUNCTION contacts.events_only_move() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'contact_id' - 'summary') IS DISTINCT FROM (to_jsonb(OLD) - 'contact_id' - 'summary')
     OR (NEW.summary IS DISTINCT FROM OLD.summary AND NEW.summary <> '{"erased": true}'::jsonb) THEN
    RAISE EXCEPTION 'Timeline events are append-only: only a merge may move them and only an erasure may blank them.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
GRANT UPDATE (summary) ON contacts.events TO whinmkt_app;

-- A per-company random salt: tombstones are HMAC-SHA256(salt, email or phone), so an erased
-- person can be recognised again ("do not re-add for marketing") without keeping their address.
CREATE TABLE contacts.privacy_salts (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  salt text NOT NULL CHECK (length(salt) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('contacts.privacy_salts');
GRANT SELECT, INSERT ON contacts.privacy_salts TO whinmkt_app;

CREATE TABLE contacts.tombstones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('email', 'phone')),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, hash)
);
SELECT app.enable_tenant_isolation('contacts.tombstones');
GRANT SELECT, INSERT ON contacts.tombstones TO whinmkt_app;

-- ------------------------------------------------------------------ preference centre (M01-08)
-- One token per contact and brand. The link carries the row id and an HMAC of it (the database
-- never holds the link itself); revoking sets revoked_at and a new row is made when needed.
CREATE TABLE contacts.preference_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_used_at timestamptz,
  sample boolean NOT NULL DEFAULT false
);
SELECT app.enable_tenant_isolation('contacts.preference_tokens');
CREATE UNIQUE INDEX preference_tokens_active ON contacts.preference_tokens (tenant_id, contact_id, brand_id) WHERE revoked_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON contacts.preference_tokens TO whinmkt_app;

-- ------------------------------------------------------------------ rights requests (M01-05)
CREATE SCHEMA privacy;
GRANT USAGE ON SCHEMA privacy TO whinmkt_app;

CREATE TABLE privacy.requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  type text NOT NULL CHECK (type IN ('access', 'correction', 'erasure', 'objection', 'withdrawal')),
  received_via text NOT NULL CHECK (received_via IN ('email', 'phone', 'in_person', 'letter', 'preference_page', 'other')),
  details text CHECK (length(details) <= 2000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'completed', 'rejected')),
  outcome text CHECK (length(outcome) <= 2000),
  received_at timestamptz NOT NULL DEFAULT now(),
  due_on date NOT NULL,
  completed_at timestamptz,
  inbox_request_id uuid,
  acknowledged_at timestamptz,
  recorded_by uuid,
  recorded_by_name text CHECK (length(recorded_by_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'rejected' OR outcome IS NOT NULL)
);
SELECT app.enable_tenant_isolation('privacy.requests');
CREATE INDEX requests_due_idx ON privacy.requests (tenant_id, status, due_on);
GRANT SELECT, INSERT, UPDATE ON privacy.requests TO whinmkt_app;

-- What happened to a request, in order. Append-only.
CREATE TABLE privacy.request_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  request_id uuid NOT NULL REFERENCES privacy.requests (id),
  event text NOT NULL CHECK (event ~ '^[a-z][a-z_]{0,39}$'),
  note text CHECK (length(note) <= 2000),
  actor_name text CHECK (length(actor_name) <= 200),
  at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('privacy.request_history');
CREATE INDEX request_history_idx ON privacy.request_history (tenant_id, request_id, seq);
CREATE TRIGGER request_history_final BEFORE UPDATE OR DELETE ON privacy.request_history
  FOR EACH ROW EXECUTE FUNCTION contacts.refuse_changes();
GRANT SELECT, INSERT ON privacy.request_history TO whinmkt_app;

-- The hourly due-date check runs for each company that has an open request due within 3 days
-- and no Inbox item yet. Only company ids leave this function (no request data).
CREATE FUNCTION privacy.companies_with_due_requests() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, privacy AS $$
  SELECT DISTINCT tenant_id FROM privacy.requests
   WHERE status IN ('new', 'in_progress') AND inbox_request_id IS NULL AND due_on <= current_date + 3
$$;
REVOKE ALL ON FUNCTION privacy.companies_with_due_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.companies_with_due_requests() TO whinmkt_app;

-- Down Migration

DROP SCHEMA privacy CASCADE;
DROP TABLE contacts.preference_tokens;
DROP TABLE contacts.tombstones;
DROP TABLE contacts.privacy_salts;
REVOKE UPDATE (summary) ON contacts.events FROM whinmkt_app;
CREATE OR REPLACE FUNCTION contacts.events_only_move() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'contact_id') IS DISTINCT FROM (to_jsonb(OLD) - 'contact_id') THEN
    RAISE EXCEPTION 'Timeline events are append-only: only a merge may move them.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
ALTER TABLE contacts.contacts DROP COLUMN erased_at;
ALTER TABLE contacts.contacts DROP COLUMN import_id;
DROP TABLE contacts.imports;
