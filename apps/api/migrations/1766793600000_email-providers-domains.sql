-- Up Migration

-- M06-06, M06-01: email providers per brand (bring your own: SES, SendGrid, Brevo, Mailgun, SMTP,
-- or the local mock), sending domains with their DNS checks, provider events (webhooks) and the
-- suppression list. Company-owned: row-level security everywhere. The API role gets SELECT,
-- INSERT, UPDATE where a row changes, SELECT, INSERT where rows are only added.
CREATE SCHEMA email;
GRANT USAGE ON SCHEMA email TO whinmkt_app;

-- One provider set-up per brand. Secrets (API keys, SMTP password, signing keys) are stored only
-- sealed (AES-256-GCM, INTEGRATIONS_KEY, like M00-10); the API shows the last 4 characters of the
-- main one. Non-secret settings (region, host, SNS topic, SendGrid's public key) are plain.
CREATE TABLE email.provider_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  provider text NOT NULL CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp')),
  -- mock = delivered to the local Mailpit, events simulated; live = the real provider.
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object'),
  secrets_encrypted text,
  secret_last4 text CHECK (secret_last4 IS NULL OR length(secret_last4) <= 4),
  -- Our own generated secret: generic HMAC signature (mock, SMTP) or Brevo's bearer token.
  webhook_secret_encrypted text,
  status text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connected', 'failed')),
  status_reason text CHECK (status_reason IS NULL OR status_reason ~ '^[a-z_]{1,64}$'),
  last_tested_at timestamptz,
  per_second integer NOT NULL DEFAULT 10 CHECK (per_second BETWEEN 1 AND 1000),
  per_day integer NOT NULL DEFAULT 10000 CHECK (per_day BETWEEN 1 AND 10000000),
  ip_mode text NOT NULL DEFAULT 'shared' CHECK (ip_mode IN ('shared', 'dedicated')),
  -- Sandbox: while on, only the company's own team may receive (M06-01).
  sandbox boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id),
  CHECK (provider <> 'mock' OR mode = 'mock')
);
SELECT app.enable_tenant_isolation('email.provider_configs');
-- An inbound provider webhook has no session: the API finds the one config named in the webhook
-- address (app.email_webhook_config_id, set only by the webhook handler with no company open),
-- checks the signature with that config's keys, then works inside its company.
CREATE POLICY email_webhook_lookup ON email.provider_configs FOR SELECT
  USING (id = nullif(current_setting('app.email_webhook_config_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON email.provider_configs TO whinmkt_app;

-- Sending domains of a brand and the result of their last DNS check.
CREATE TABLE email.sending_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  domain text NOT NULL CHECK (domain = lower(domain) AND length(domain) BETWEEN 4 AND 253),
  -- pending: never fully verified; verified: every required record found; failed: was verified,
  -- a later check no longer finds a required record (sending stops).
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'failed')),
  -- The last check: per record { kind, type, name, value, required, status, found }.
  records jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(records) = 'array'),
  -- The provider the records were checked for (a provider change needs a new check).
  checked_provider text,
  last_checked_at timestamptz,
  verified_at timestamptz,
  -- Warm-up (WD-37): on for a new domain; the ladder starts the day it is first verified.
  warmup boolean NOT NULL DEFAULT true,
  warmup_started_on date,
  status_changed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, domain)
);
SELECT app.enable_tenant_isolation('email.sending_domains');
GRANT SELECT, INSERT, UPDATE ON email.sending_domains TO whinmkt_app;

-- Normalised provider events, once per provider event id (a retry or replay is acknowledged and
-- never stored or processed twice). Only what later stories need: no message content.
CREATE TABLE email.provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  config_id uuid NOT NULL REFERENCES email.provider_configs (id),
  provider text NOT NULL CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp')),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 120),
  type text NOT NULL CHECK (type IN ('delivered', 'bounced', 'complained', 'opened', 'clicked', 'unsubscribed', 'deferred')),
  bounce text CHECK (bounce IN ('hard', 'soft')),
  email text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  message_id text CHECK (length(message_id) <= 200),
  url text CHECK (length(url) <= 500),
  reason text CHECK (length(reason) <= 200),
  occurred_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- What the event did: suppressed the address, recorded a consent change, nothing.
  outcome text NOT NULL DEFAULT 'stored' CHECK (outcome IN ('stored', 'suppressed', 'already_suppressed')),
  UNIQUE (tenant_id, provider, event_id)
);
CREATE INDEX provider_events_email_idx ON email.provider_events (tenant_id, email, type, received_at DESC);
SELECT app.enable_tenant_isolation('email.provider_events');
GRANT SELECT, INSERT ON email.provider_events TO whinmkt_app;

-- The suppression list (M06-04 builds its screen and rules on it): addresses never sent to again.
-- One row per address per company; the first reason is kept.
CREATE TABLE email.suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  email text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  reason text NOT NULL CHECK (reason IN ('hard_bounce', 'soft_bounce_repeated', 'complaint', 'unsubscribe', 'manual')),
  source text NOT NULL CHECK (source IN ('provider_webhook', 'manual')),
  provider text,
  event_id uuid REFERENCES email.provider_events (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);
SELECT app.enable_tenant_isolation('email.suppressions');
GRANT SELECT, INSERT ON email.suppressions TO whinmkt_app;

-- The local mock DNS zone: answers for reserved names (.example, .test), so domain checks can be
-- tried on localhost. Never used for real names.
CREATE TABLE email.mock_dns_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  type text NOT NULL CHECK (type IN ('TXT', 'CNAME', 'MX')),
  name text NOT NULL CHECK (name = lower(name) AND name ~ '\.(example|test|invalid|localhost)$'),
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 500),
  priority integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, type, name, value)
);
SELECT app.enable_tenant_isolation('email.mock_dns_records');
GRANT SELECT, INSERT ON email.mock_dns_records TO whinmkt_app;

-- The periodic DNS re-check runs for every company that has a domain (no company is open then).
CREATE FUNCTION email.companies_with_domains() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, email AS $$
  SELECT DISTINCT tenant_id FROM email.sending_domains
$$;
REVOKE ALL ON FUNCTION email.companies_with_domains() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email.companies_with_domains() TO whinmkt_app;

-- Provider complaints and unsubscribes are recorded in the consent ledger with their own source.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider'));

-- Down Migration

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm')) NOT VALID;
DROP SCHEMA email CASCADE;
