-- Up Migration

-- M08-01, M08-04: forms, the one lead intake every lead source calls, and lead scoring.

-- ------------------------------------------------------------------ the built-in lead (M07-04)
-- pipeline.records stays THE lead record (ADR-0002, WD-56). M08 adds where a lead came from (its
-- source, the form and submission, UTM tags, the WHIN campaign the UTM campaign matched), the
-- consent basis the source gave, its score and when it became an MQL. `external_ref` is the seam
-- for later sources (an ad platform's lead id, a directory's enquiry id): one lead per
-- (source, external_ref). "won" joins the lead statuses so won deals can be recorded built in
-- (the full MQL → SQL hand-off with accepted / rejected is M08-05).
ALTER TABLE pipeline.records DROP CONSTRAINT records_status_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_status_check CHECK (status IN ('new', 'working', 'qualified', 'won', 'lost', 'open', 'done'));
ALTER TABLE pipeline.records DROP CONSTRAINT records_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_check CHECK ((kind = 'lead' AND status IN ('new', 'working', 'qualified', 'won', 'lost')) OR (kind = 'task' AND status IN ('open', 'done')));
ALTER TABLE pipeline.records
  ADD COLUMN utm jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(utm) = 'object' AND length(utm::text) <= 2000),
  ADD COLUMN campaign_id uuid REFERENCES campaigns.campaigns (id),
  ADD COLUMN form_id uuid,
  ADD COLUMN submission_id uuid,
  ADD COLUMN external_ref text CHECK (length(external_ref) <= 200),
  -- What the source gave: "consent" (a marketing consent was given or is waiting for confirmation)
  -- or "service_reply_only" (the person asked to be contacted; no marketing consent).
  ADD COLUMN consent_basis text NOT NULL DEFAULT 'service_reply_only' CHECK (consent_basis IN ('consent', 'consent_pending', 'service_reply_only')),
  ADD COLUMN score integer NOT NULL DEFAULT 0,
  ADD COLUMN mql_at timestamptz,
  ADD COLUMN last_activity_at timestamptz,
  ADD COLUMN closed_at timestamptz;
CREATE UNIQUE INDEX records_external_ref_unique ON pipeline.records (tenant_id, source, external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX records_open_lead_idx ON pipeline.records (tenant_id, contact_id, brand_id) WHERE kind = 'lead' AND status IN ('new', 'working', 'qualified');

-- ------------------------------------------------------------------ forms
CREATE SCHEMA forms;
GRANT USAGE ON SCHEMA forms TO whinmkt_app;

-- A form of one brand. `draft` is what the builder edits; the public link always shows the latest
-- published version (forms.versions), so editing never changes a live form until published again.
CREATE TABLE forms.forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- The public key in the hosted link and embed code (it only names the form).
  public_key text NOT NULL UNIQUE CHECK (public_key ~ '^fm_[A-Za-z0-9_-]{16,40}$'),
  -- draft: never published; live: takes answers; paused: the link says it is closed.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object' AND length(draft::text) <= 100000),
  draft_changed boolean NOT NULL DEFAULT true,
  published_version integer,
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR published_version IS NOT NULL)
);
CREATE INDEX forms_brand_idx ON forms.forms (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('forms.forms');
-- The public form page has no session: it names the public key (app.form_key, set only there) to
-- find its company, then works inside that company.
CREATE POLICY forms_public_key_lookup ON forms.forms FOR SELECT
  USING (public_key = nullif(current_setting('app.form_key', true), ''));
GRANT SELECT, INSERT, UPDATE ON forms.forms TO whinmkt_app;

-- Every published version, unchanged afterwards: a submission names the version it answered.
CREATE TABLE forms.versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  form_id uuid NOT NULL REFERENCES forms.forms (id),
  version integer NOT NULL CHECK (version >= 1),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND length(definition::text) <= 100000),
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid,
  published_by_name text NOT NULL DEFAULT '',
  UNIQUE (form_id, version)
);
SELECT app.enable_tenant_isolation('forms.versions');
GRANT SELECT, INSERT ON forms.versions TO whinmkt_app;

-- One answer to a form. Spam and duplicates are kept as a count (no answers stored). An answer
-- whose consent waits for the emailed confirmation (double opt-in) keeps a keyed hash of its link.
CREATE TABLE forms.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  form_id uuid NOT NULL REFERENCES forms.forms (id),
  version integer NOT NULL,
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  status text NOT NULL CHECK (status IN ('received', 'spam', 'duplicate', 'held_erased')),
  spam_reason text CHECK (spam_reason IN ('honeypot', 'too_fast', 'token', 'challenge', 'captcha')),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  -- The answers by field key (personal data: masked for people without contacts:view).
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 20000),
  -- utm_source, utm_medium, utm_campaign, utm_term, utm_content.
  utm jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(utm) = 'object' AND length(utm::text) <= 2000),
  page text CHECK (length(page) <= 1000),
  referrer text CHECK (length(referrer) <= 1000),
  -- The consent boxes ticked, each with the exact words shown and the notice version linked.
  consents jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(consents) = 'array' AND length(consents::text) <= 10000),
  consent_status text NOT NULL DEFAULT 'none' CHECK (consent_status IN ('none', 'recorded', 'pending', 'confirmed', 'expired')),
  confirm_email text CHECK (length(confirm_email) <= 254),
  confirm_hash text,
  confirm_expires_at timestamptz,
  confirmed_at timestamptz,
  fingerprint text CHECK (length(fingerprint) <= 100),
  contact_id uuid REFERENCES contacts.contacts (id),
  lead_id uuid REFERENCES pipeline.records (id),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  ip text CHECK (length(ip) <= 100),
  user_agent text CHECK (length(user_agent) <= 500),
  sample boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submissions_form_idx ON forms.submissions (tenant_id, form_id, received_at DESC);
CREATE INDEX submissions_fingerprint_idx ON forms.submissions (tenant_id, form_id, fingerprint, received_at DESC) WHERE fingerprint IS NOT NULL;
SELECT app.enable_tenant_isolation('forms.submissions');
GRANT SELECT, INSERT, UPDATE ON forms.submissions TO whinmkt_app;

ALTER TABLE pipeline.records ADD CONSTRAINT records_form_fk FOREIGN KEY (form_id) REFERENCES forms.forms (id);

-- A consent given in a form and confirmed by the emailed link (double opt-in).
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in'));

-- ------------------------------------------------------------------ lead scoring
CREATE SCHEMA scoring;
GRANT USAGE ON SCHEMA scoring TO whinmkt_app;

-- One model for the company (brand_id NULL) and, optionally, one per brand. Rules are JSON (fit
-- rules on contact fields, behaviour rules on activity with points, caps and decay), checked by
-- the API (scoring-rules.ts).
CREATE TABLE scoring.models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  mql_threshold integer NOT NULL DEFAULT 50 CHECK (mql_threshold BETWEEN 1 AND 1000),
  rules jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(rules) = 'array' AND length(rules::text) <= 50000),
  version integer NOT NULL DEFAULT 1,
  last_run_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX models_scope_unique ON scoring.models (tenant_id, coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid));
SELECT app.enable_tenant_isolation('scoring.models');
GRANT SELECT, INSERT, UPDATE ON scoring.models TO whinmkt_app;

-- A contact's current score in a model, with the points of each rule.
CREATE TABLE scoring.scores (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  model_id uuid NOT NULL REFERENCES scoring.models (id),
  score integer NOT NULL DEFAULT 0,
  parts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(parts) = 'object'),
  computed_at timestamptz NOT NULL,
  mql_at timestamptz,
  PRIMARY KEY (contact_id, model_id)
);
CREATE INDEX scores_model_idx ON scoring.scores (tenant_id, model_id, score DESC);
SELECT app.enable_tenant_isolation('scoring.scores');
GRANT SELECT, INSERT, UPDATE ON scoring.scores TO whinmkt_app;

-- Every change of a contact's score: before, after and the rules that moved it. Append-only.
CREATE TABLE scoring.history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  model_id uuid NOT NULL REFERENCES scoring.models (id),
  score_before integer NOT NULL,
  score_after integer NOT NULL,
  -- [{ ruleId, label, before, after }]
  changes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(changes) = 'array' AND length(changes::text) <= 20000),
  trigger text NOT NULL CHECK (trigger IN ('activity', 'recompute', 'rules_changed', 'decay')),
  became_mql boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL
);
CREATE INDEX history_contact_idx ON scoring.history (tenant_id, contact_id, seq DESC);
SELECT app.enable_tenant_isolation('scoring.history');
GRANT SELECT, INSERT ON scoring.history TO whinmkt_app;

-- The recompute job runs for every company with a scoring model (no company is open then).
CREATE FUNCTION scoring.companies_with_models() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, scoring AS $$
  SELECT DISTINCT tenant_id FROM scoring.models
$$;
REVOKE ALL ON FUNCTION scoring.companies_with_models() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scoring.companies_with_models() TO whinmkt_app;

-- Down Migration

DROP FUNCTION scoring.companies_with_models();
DROP SCHEMA scoring CASCADE;
ALTER TABLE pipeline.records DROP CONSTRAINT records_form_fk;
DROP SCHEMA forms CASCADE;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in')) NOT VALID;
DROP INDEX pipeline.records_open_lead_idx;
DROP INDEX pipeline.records_external_ref_unique;
ALTER TABLE pipeline.records DROP COLUMN utm, DROP COLUMN campaign_id, DROP COLUMN form_id, DROP COLUMN submission_id, DROP COLUMN external_ref,
  DROP COLUMN consent_basis, DROP COLUMN score, DROP COLUMN mql_at, DROP COLUMN last_activity_at, DROP COLUMN closed_at;
ALTER TABLE pipeline.records DROP CONSTRAINT records_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_check CHECK ((kind = 'lead' AND status IN ('new', 'working', 'qualified', 'lost')) OR (kind = 'task' AND status IN ('open', 'done'))) NOT VALID;
ALTER TABLE pipeline.records DROP CONSTRAINT records_status_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_status_check CHECK (status IN ('new', 'working', 'qualified', 'lost', 'open', 'done')) NOT VALID;
