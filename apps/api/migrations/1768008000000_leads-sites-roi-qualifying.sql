-- Up Migration

-- M08-07 (leads from directory and property sites), M08-10 (cost per lead and ROI by lead source)
-- and the M08-08 follow-up (the WhatsApp qualifying flow). Every lead still goes through the one
-- lead intake (LeadIntakeService); these tables hold the site connections and their health log,
-- the hand-entered costs per source and month, the amount of a won deal and the qualifying flow.

-- ------------------------------------------------------------------ lead site connections
-- One per brand and site (IndiaMART, JustDial, Sulekha, 99acres, MagicBricks, Housing.com, Bayut,
-- Property Finder, Dubizzle, or another directory): how its leads come in (a signed webhook, the
-- site's lead notification emails forwarded to the connection's address, or a CSV export with a
-- saved column mapping), the signing secret (sealed, last 4 shown), what a lead may get when the
-- site states no consent (service reply only, or nothing), and the health counters.
CREATE TABLE leads.site_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  site text NOT NULL CHECK (site ~ '^[a-z0-9_]{2,30}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  method text NOT NULL CHECK (method IN ('webhook', 'email', 'csv')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  secret_sealed text NOT NULL,
  secret_last4 text NOT NULL CHECK (length(secret_last4) = 4),
  -- The forwarding address the site's notification emails go to (on a .example domain here).
  inbound_address text NOT NULL UNIQUE CHECK (inbound_address ~ '^[a-z0-9+._-]{3,120}@[a-z0-9.-]{3,120}$'),
  -- { "<lead field>": "<CSV column heading>" }, kept for the next upload.
  csv_mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(csv_mapping) = 'object' AND length(csv_mapping::text) <= 4000),
  default_basis text NOT NULL DEFAULT 'service_reply_only' CHECK (default_basis IN ('service_reply_only', 'none')),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  received integer NOT NULL DEFAULT 0,
  last_lead_at timestamptz,
  last_error text CHECK (length(last_error) <= 100),
  last_error_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_connections_brand_idx ON leads.site_connections (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('leads.site_connections');
-- The public webhook has no session: the connection id in the address (app.site_connection_id,
-- set only there) finds its company; the signature then proves the sender.
CREATE POLICY site_connections_webhook_lookup ON leads.site_connections FOR SELECT
  USING (id = nullif(current_setting('app.site_connection_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON leads.site_connections TO whinmkt_app;

-- The health log: one row per lead taken (once per site enquiry id: the same enquiry again is
-- "repeat") and per error (bad signature, an email no parser could read, a CSV row refused).
CREATE TABLE leads.site_lead_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  connection_id uuid NOT NULL REFERENCES leads.site_connections (id),
  kind text NOT NULL CHECK (kind IN ('lead', 'error')),
  via text NOT NULL CHECK (via IN ('webhook', 'email', 'paste', 'csv', 'test')),
  enquiry_id text CHECK (length(enquiry_id) <= 200),
  lead_id uuid REFERENCES pipeline.records (id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (length(outcome) <= 100),
  -- The listing or product the enquiry was about (the site's words, not the person's).
  listing text CHECK (length(listing) <= 200),
  consent boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX site_lead_log_once_idx ON leads.site_lead_log (connection_id, enquiry_id) WHERE kind = 'lead';
CREATE INDEX site_lead_log_connection_idx ON leads.site_lead_log (tenant_id, connection_id, seq DESC);
SELECT app.enable_tenant_isolation('leads.site_lead_log');
GRANT SELECT, INSERT ON leads.site_lead_log TO whinmkt_app;

-- A consent a lead site states for the person (its own words) is its own source in the ledger.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook', 'ad_lead_form', 'lead_site'));

-- ------------------------------------------------------------------ cost per lead and ROI
-- The amount of a won deal (typed on "Won" in the lead page, or sent by WHIN-CRM): exact decimals,
-- its own currency (never converted).
ALTER TABLE pipeline.records ADD COLUMN won_amount numeric(18, 4) CHECK (won_amount IS NULL OR won_amount >= 0);
ALTER TABLE pipeline.records ADD COLUMN won_currency char(3) CHECK (won_currency IS NULL OR won_currency ~ '^[A-Z]{3}$');
ALTER TABLE pipeline.records ADD CONSTRAINT records_won_amount_currency CHECK ((won_amount IS NULL) = (won_currency IS NULL));

-- Costs typed in per lead source and month (a portal subscription, a directory listing fee).
-- Never deleted: a removed entry is kept, marked, and left out of the report.
CREATE TABLE leads.source_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  source text NOT NULL CHECK (source ~ '^[a-z0-9_]{1,40}$'),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  amount numeric(18, 4) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  removed boolean NOT NULL DEFAULT false,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX source_costs_month_idx ON leads.source_costs (tenant_id, month, source);
SELECT app.enable_tenant_isolation('leads.source_costs');
GRANT SELECT, INSERT, UPDATE ON leads.source_costs TO whinmkt_app;

-- ------------------------------------------------------------------ the WhatsApp qualifying flow
-- Per brand: up to 5 questions (free text or up to 3 buttons), each filling one lead field, asked
-- on WhatsApp after a click-to-WhatsApp or missed-call lead (inside the 24-hour window only).
CREATE TABLE leads.qualifying_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  enabled boolean NOT NULL DEFAULT false,
  -- [{ "id": "q1", "kind": "text" | "buttons", "text": "…", "options": ["…"], "field": "budget" }]
  questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) <= 5 AND length(questions::text) <= 8000),
  sources text[] NOT NULL DEFAULT ARRAY['click_to_whatsapp', 'missed_call'],
  sample boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id)
);
SELECT app.enable_tenant_isolation('leads.qualifying_flows');
GRANT SELECT, INSERT, UPDATE ON leads.qualifying_flows TO whinmkt_app;

-- One run per lead: the questions as they were when it started, where it is, the answers.
CREATE TABLE leads.qualifying_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  lead_id uuid NOT NULL REFERENCES pipeline.records (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  step integer NOT NULL DEFAULT 0,
  -- queued: the next question waits to be sent; waiting: asked, waiting for the answer;
  -- done; window_closed / blocked / failed: stopped (nothing more is sent); expired: no answer in 24 h.
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'waiting', 'done', 'window_closed', 'blocked', 'failed', 'expired')),
  -- Answers by field (personal data: masked without contacts:view).
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 4000),
  retries integer NOT NULL DEFAULT 0,
  due_at timestamptz,
  asked_at timestamptz,
  reasons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id)
);
CREATE INDEX qualifying_runs_due_idx ON leads.qualifying_runs (tenant_id, due_at) WHERE state = 'queued';
CREATE INDEX qualifying_runs_phone_idx ON leads.qualifying_runs (tenant_id, brand_id, phone) WHERE state = 'waiting';
SELECT app.enable_tenant_isolation('leads.qualifying_runs');
GRANT SELECT, INSERT, UPDATE ON leads.qualifying_runs TO whinmkt_app;

-- Down Migration

DROP TABLE leads.qualifying_runs;
DROP TABLE leads.qualifying_flows;
DROP TABLE leads.source_costs;
ALTER TABLE pipeline.records DROP CONSTRAINT records_won_amount_currency;
ALTER TABLE pipeline.records DROP COLUMN won_currency;
ALTER TABLE pipeline.records DROP COLUMN won_amount;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook', 'ad_lead_form')) NOT VALID;
DROP TABLE leads.site_lead_log;
DROP TABLE leads.site_connections;
