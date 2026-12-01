-- Up Migration

-- M01-01, M01-03, M01-04: the contact store, its timeline, the consent ledger and the privacy
-- notices. Standalone first (ADR-0002): everything here works with no CRM; a linked CRM only adds
-- a sync status. Company-owned: row-level security per company everywhere.
CREATE SCHEMA contacts;
GRANT USAGE ON SCHEMA contacts TO whinmkt_app;
CREATE SCHEMA notices;
GRANT USAGE ON SCHEMA notices TO whinmkt_app;

-- Refuses any change or deletion (append-only tables), like audit.refuse_changes().
CREATE FUNCTION contacts.refuse_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'This history is append-only: records cannot be changed or deleted.'
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;

-- ------------------------------------------------------------------ custom field definitions
CREATE TABLE contacts.custom_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label_en text NOT NULL CHECK (length(label_en) BETWEEN 1 AND 80),
  label_ar text CHECK (length(label_ar) <= 80),
  label_hi text CHECK (length(label_hi) <= 80),
  type text NOT NULL CHECK (type IN ('text', 'number', 'date', 'select')),
  -- For select: the allowed values (shown as they are).
  options text[] NOT NULL DEFAULT '{}' CHECK (cardinality(options) <= 50),
  required boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);
SELECT app.enable_tenant_isolation('contacts.custom_fields');
GRANT SELECT, INSERT, UPDATE ON contacts.custom_fields TO whinmkt_app;

-- ------------------------------------------------------------------ contacts
CREATE TABLE contacts.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  first_name text CHECK (length(first_name) <= 100),
  last_name text CHECK (length(last_name) <= 100),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  -- Normalised: lower case. Phones in E.164.
  email text CHECK (email = lower(email) AND length(email) <= 254),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  whatsapp text CHECK (whatsapp ~ '^\+[1-9][0-9]{6,14}$'),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  city text CHECK (length(city) <= 100),
  country char(2) CHECK (country ~ '^[A-Z]{2}$'),
  company_name text CHECK (length(company_name) <= 200),
  source text NOT NULL DEFAULT 'manual' CHECK (source ~ '^[a-z][a-z0-9_]{0,39}$'),
  owner_id uuid REFERENCES identity.users (id),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 50),
  -- The brands the contact belongs to (one or more); Agency members see only their brands' contacts.
  brand_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(brand_ids) >= 1),
  -- Values of the company's custom fields, by key (checked by the API against the definitions).
  custom jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(custom) = 'object'),
  -- No hard delete (erasure is M01-05): archived, or merged into another contact.
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  merged_into uuid REFERENCES contacts.contacts (id),
  archived_at timestamptz,
  -- A linked CRM (optional): its id and the last push's outcome.
  crm_id text CHECK (length(crm_id) <= 100),
  crm_status text NOT NULL DEFAULT 'not_linked' CHECK (crm_status IN ('not_linked', 'pending', 'synced', 'failed')),
  crm_synced_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL OR whatsapp IS NOT NULL OR display_name IS NOT NULL)
);
SELECT app.enable_tenant_isolation('contacts.contacts');
-- Duplicates: one active contact per email and per phone in a company.
CREATE UNIQUE INDEX contacts_email_unique ON contacts.contacts (tenant_id, email) WHERE email IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX contacts_phone_unique ON contacts.contacts (tenant_id, phone) WHERE phone IS NOT NULL AND status = 'active';
CREATE INDEX contacts_name_idx ON contacts.contacts (tenant_id, lower(display_name));
CREATE INDEX contacts_whatsapp_idx ON contacts.contacts (tenant_id, whatsapp);
CREATE INDEX contacts_brands_idx ON contacts.contacts USING gin (brand_ids);
CREATE INDEX contacts_tags_idx ON contacts.contacts USING gin (tags);
GRANT SELECT, INSERT, UPDATE ON contacts.contacts TO whinmkt_app;

-- ------------------------------------------------------------------ timeline
-- Messages, visits, forms, purchases, consent changes, notes. No message bodies. Append-only: the
-- only change allowed is moving an event to the surviving contact of a merge (contact_id).
CREATE TABLE contacts.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  type text NOT NULL CHECK (type ~ '^[a-z][a-z_]{0,39}$'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  channel text CHECK (channel ~ '^[a-z][a-z_]{0,19}$'),
  -- A short summary (subject, page, form name, order number…), never a message body.
  summary jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(summary) = 'object' AND length(summary::text) <= 2000),
  source text NOT NULL DEFAULT 'manual' CHECK (source ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- Purchases (standalone revenue, ADR-0002): never a float.
  amount numeric(18, 4) CHECK (amount >= 0),
  currency char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  CHECK ((amount IS NULL) = (currency IS NULL)),
  actor_id uuid,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('contacts.events');
CREATE INDEX events_contact_idx ON contacts.events (tenant_id, contact_id, occurred_at DESC, seq DESC);
CREATE FUNCTION contacts.events_only_move() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'contact_id') IS DISTINCT FROM (to_jsonb(OLD) - 'contact_id') THEN
    RAISE EXCEPTION 'Timeline events are append-only: only a merge may move them.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER events_only_move BEFORE UPDATE ON contacts.events FOR EACH ROW EXECUTE FUNCTION contacts.events_only_move();
CREATE TRIGGER events_no_delete BEFORE DELETE ON contacts.events FOR EACH ROW EXECUTE FUNCTION contacts.refuse_changes();
CREATE TRIGGER events_no_truncate BEFORE TRUNCATE ON contacts.events FOR EACH STATEMENT EXECUTE FUNCTION contacts.refuse_changes();
GRANT SELECT, INSERT ON contacts.events TO whinmkt_app;
GRANT UPDATE (contact_id) ON contacts.events TO whinmkt_app;

-- ------------------------------------------------------------------ privacy notices
-- One row per version per language. Versions count per language (1, 2, …). A draft may change;
-- a published version never does. The current one for a language: the highest published
-- version whose effective date has come (in the company's time zone).
CREATE TABLE notices.versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  version integer NOT NULL CHECK (version >= 1),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 50000),
  effective_from date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  published_by uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, language, version),
  CHECK ((status = 'published') = (published_at IS NOT NULL))
);
SELECT app.enable_tenant_isolation('notices.versions');
CREATE FUNCTION notices.published_are_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'A published notice version cannot be changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER versions_published_final BEFORE UPDATE ON notices.versions FOR EACH ROW EXECUTE FUNCTION notices.published_are_final();
GRANT SELECT, INSERT, UPDATE ON notices.versions TO whinmkt_app;

-- ------------------------------------------------------------------ consent ledger
-- Purpose-wise consent (DPDP, UAE PDPL): every give, withdrawal and objection, with its proof.
-- APPEND-ONLY like the audit log: never changed or deleted, by anyone.
CREATE TABLE contacts.consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  purpose text NOT NULL CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling')),
  status text NOT NULL CHECK (status IN ('given', 'withdrawn', 'objected')),
  source text NOT NULL CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm')),
  -- When the person gave or withdrew it (may be earlier than recorded_at, e.g. an import).
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  notice_version_id uuid REFERENCES notices.versions (id),
  language text CHECK (language IN ('en', 'ar', 'hi')),
  -- Proof: the address and device as given by the capturing form or system.
  ip text CHECK (length(ip) <= 100),
  user_agent text CHECK (length(user_agent) <= 500),
  proof text CHECK (length(proof) <= 1000),
  recorded_by uuid,
  recorded_by_name text CHECK (length(recorded_by_name) <= 200),
  -- A merge copies the merged contact's records to the survivor (the originals stay untouched).
  copied_from uuid REFERENCES contacts.consent_records (id),
  sample boolean NOT NULL DEFAULT false
);
SELECT app.enable_tenant_isolation('contacts.consent_records');
CREATE INDEX consent_records_latest_idx ON contacts.consent_records (tenant_id, contact_id, purpose, occurred_at DESC, seq DESC);
CREATE TRIGGER consent_records_are_final BEFORE UPDATE OR DELETE ON contacts.consent_records
  FOR EACH ROW EXECUTE FUNCTION contacts.refuse_changes();
CREATE TRIGGER consent_records_are_final_truncate BEFORE TRUNCATE ON contacts.consent_records
  FOR EACH STATEMENT EXECUTE FUNCTION contacts.refuse_changes();
GRANT SELECT, INSERT ON contacts.consent_records TO whinmkt_app;

-- The current status per contact and purpose: the latest record (by when it happened, then by
-- order of recording). Row-level security of the caller applies (security_invoker).
CREATE VIEW contacts.consent_current WITH (security_invoker = true) AS
  SELECT DISTINCT ON (contact_id, purpose)
         tenant_id, contact_id, purpose, status, source, occurred_at, notice_version_id, language, id AS record_id
    FROM contacts.consent_records
   ORDER BY contact_id, purpose, occurred_at DESC, seq DESC;
GRANT SELECT ON contacts.consent_current TO whinmkt_app;

-- Down Migration

DROP SCHEMA contacts CASCADE;
DROP SCHEMA notices CASCADE;
