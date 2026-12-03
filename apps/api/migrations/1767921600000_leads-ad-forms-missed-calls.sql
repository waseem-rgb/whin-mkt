-- Up Migration

-- M08-06 (ad lead forms: Meta Lead Ads, Google Ads lead forms, LinkedIn Lead Gen Forms) and M08-08
-- (click-to-WhatsApp and missed-call leads). Every lead still goes through the one lead intake
-- (LeadIntakeService); these tables hold the connections, their health log and the numbers.

-- ------------------------------------------------------------------ the lead's ad attribution
-- Which ad brought the lead: { platform, campaignId, campaignName, adsetId, adId, formId, formName,
-- headline, sourceUrl, ctwaClid }. Ids and names only, never what the person typed.
ALTER TABLE pipeline.records ADD COLUMN ad jsonb CHECK (ad IS NULL OR (jsonb_typeof(ad) = 'object' AND length(ad::text) <= 3000));

-- ------------------------------------------------------------------ ad lead form connections
-- One per brand and ad account / page: the platform, mock or live, the webhook secret (Meta's app
-- secret, Google's webhook key, LinkedIn's client secret: sealed, last 4 shown), Meta's verify
-- token (sealed), the field mapping and which consent question gives which purpose.
CREATE TABLE leads.ad_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  platform text NOT NULL CHECK (platform IN ('meta', 'google', 'linkedin')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  -- The page id (Meta), customer id (Google) or organisation id (LinkedIn): an id, not a secret.
  account_ref text NOT NULL DEFAULT '' CHECK (length(account_ref) <= 80),
  secret_sealed text NOT NULL,
  secret_last4 text NOT NULL CHECK (length(secret_last4) = 4),
  verify_token_sealed text,
  -- { "<lead field>": "<platform field name>" }
  mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mapping) = 'object' AND length(mapping::text) <= 4000),
  -- { "<consent question key>": ["email", "whatsapp", ...] }
  consent_map jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(consent_map) = 'object' AND length(consent_map::text) <= 4000),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  received integer NOT NULL DEFAULT 0,
  last_lead_at timestamptz,
  last_error text CHECK (length(last_error) <= 100),
  last_error_at timestamptz,
  last_polled_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_connections_brand_idx ON leads.ad_connections (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('leads.ad_connections');
-- The public webhook has no session: the connection id in the address (app.ad_connection_id, set
-- only there) finds its company; the platform's signature then proves the sender.
CREATE POLICY ad_connections_webhook_lookup ON leads.ad_connections FOR SELECT
  USING (id = nullif(current_setting('app.ad_connection_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON leads.ad_connections TO whinmkt_app;

-- The health log: one row per lead received (once per platform lead id: the same lead again is
-- "repeat") and per error (bad signature, a lead that could not be read, a failed backfill).
CREATE TABLE leads.ad_lead_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  connection_id uuid NOT NULL REFERENCES leads.ad_connections (id),
  kind text NOT NULL CHECK (kind IN ('lead', 'error', 'poll')),
  via text NOT NULL CHECK (via IN ('webhook', 'poll', 'test')),
  platform_lead_id text CHECK (length(platform_lead_id) <= 200),
  lead_id uuid REFERENCES pipeline.records (id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (length(outcome) <= 100),
  -- Ad ids and names only (campaign, ad set, ad, form): never what the person typed.
  ad jsonb CHECK (ad IS NULL OR (jsonb_typeof(ad) = 'object' AND length(ad::text) <= 3000)),
  consents integer NOT NULL DEFAULT 0,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ad_lead_log_once_idx ON leads.ad_lead_log (connection_id, platform_lead_id) WHERE kind = 'lead';
CREATE INDEX ad_lead_log_connection_idx ON leads.ad_lead_log (tenant_id, connection_id, seq DESC);
SELECT app.enable_tenant_isolation('leads.ad_lead_log');
GRANT SELECT, INSERT ON leads.ad_lead_log TO whinmkt_app;

-- The backfill job: companies with an active connection not polled for a while (SECURITY DEFINER:
-- the job has no company yet).
CREATE FUNCTION leads.companies_with_ad_polling(due timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, leads AS $$
  SELECT DISTINCT tenant_id FROM leads.ad_connections WHERE status = 'active' AND (last_polled_at IS NULL OR last_polled_at <= due)
$$;
REVOKE ALL ON FUNCTION leads.companies_with_ad_polling(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION leads.companies_with_ad_polling(timestamptz) TO whinmkt_app;

-- ------------------------------------------------------------------ missed-call numbers
-- A brand's missed-call number at a telephony provider (the mock on this computer): its signed
-- webhook secret (sealed, last 4 shown), what a missed call allows (a service reply, or nothing)
-- and the optional automatic callback message (SMS or WhatsApp, through the lead auto-reply and
-- the Compliance guard).
CREATE TABLE leads.missed_call_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  number text NOT NULL CHECK (number ~ '^\+[1-9][0-9]{6,14}$'),
  provider text NOT NULL DEFAULT 'mock' CHECK (provider IN ('mock')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  secret_sealed text NOT NULL,
  secret_last4 text NOT NULL CHECK (length(secret_last4) = 4),
  basis text NOT NULL DEFAULT 'service_reply_only' CHECK (basis IN ('service_reply_only', 'none')),
  callback text NOT NULL DEFAULT 'off' CHECK (callback IN ('off', 'sms', 'whatsapp')),
  received integer NOT NULL DEFAULT 0,
  last_call_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX missed_call_numbers_number_idx ON leads.missed_call_numbers (tenant_id, number) WHERE status <> 'archived';
SELECT app.enable_tenant_isolation('leads.missed_call_numbers');
CREATE POLICY missed_call_numbers_webhook_lookup ON leads.missed_call_numbers FOR SELECT
  USING (id = nullif(current_setting('app.missed_call_number_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON leads.missed_call_numbers TO whinmkt_app;

-- One row per call (once per provider call id): who called (personal data: masked without
-- contacts:view) and the lead it made or updated.
CREATE TABLE leads.missed_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  number_id uuid NOT NULL REFERENCES leads.missed_call_numbers (id),
  call_id text NOT NULL CHECK (length(call_id) BETWEEN 1 AND 200),
  from_phone text NOT NULL CHECK (from_phone ~ '^\+[1-9][0-9]{6,14}$'),
  lead_id uuid REFERENCES pipeline.records (id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (outcome IN ('created', 'updated', 'repeat', 'held_erased')),
  called_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (number_id, call_id)
);
CREATE INDEX missed_calls_number_idx ON leads.missed_calls (tenant_id, number_id, received_at DESC);
SELECT app.enable_tenant_isolation('leads.missed_calls');
GRANT SELECT, INSERT ON leads.missed_calls TO whinmkt_app;

-- A consent ticked on an ad platform's lead form is its own source in the ledger.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook', 'ad_lead_form'));

-- Down Migration

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook')) NOT VALID;
DROP TABLE leads.missed_calls;
DROP TABLE leads.missed_call_numbers;
DROP FUNCTION leads.companies_with_ad_polling(timestamptz);
DROP TABLE leads.ad_lead_log;
DROP TABLE leads.ad_connections;
ALTER TABLE pipeline.records DROP COLUMN ad;
