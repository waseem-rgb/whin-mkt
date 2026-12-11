-- M20-05: the channels beyond email, WhatsApp, SMS and push (RCS now; voice and direct mail next)
-- share one set-up table, one message table and one webhook ledger:
-- - channels.providers: per brand and channel, the provider (or the practice one), its non-secret
--   settings, its sealed key (last 4 shown) and the sealed webhook secret;
-- - channels.messages: each message (a test now, campaigns later) with its compliance result,
--   status and what the provider reported; never a message body beyond the content summary;
-- - channels.provider_events: each provider event id once (webhooks are accepted once).
-- Consent: the ledger learns RCS, in-app and postal mail purposes.

-- Up Migration
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check
  CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling', 'push', 'site_analytics', 'site_marketing', 'rcs', 'inapp', 'postal'));

CREATE TABLE channels.providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('rcs', 'voice', 'mail')),
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object' AND length(settings::text) <= 4000),
  key_encrypted text,
  key_last4 text CHECK (length(key_last4) <= 4),
  webhook_secret_encrypted text NOT NULL,
  status text NOT NULL DEFAULT 'not_tested' CHECK (status IN ('not_tested', 'connected', 'failed')),
  tested_at timestamptz,
  test_code text CHECK (length(test_code) <= 60),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, channel),
  CHECK ((key_encrypted IS NULL) = (key_last4 IS NULL))
);
SELECT app.enable_tenant_isolation('channels.providers');
GRANT SELECT, INSERT, UPDATE ON channels.providers TO whinmkt_app;

CREATE TABLE channels.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('rcs', 'voice', 'mail')),
  provider_id uuid REFERENCES channels.providers (id),
  provider text NOT NULL CHECK (length(provider) <= 40),
  contact_id uuid REFERENCES contacts.contacts (id),
  kind text NOT NULL DEFAULT 'test' CHECK (kind IN ('test', 'campaign')),
  category text NOT NULL CHECK (length(category) <= 30),
  status text NOT NULL CHECK (status IN ('blocked', 'queued', 'sent', 'delivered', 'read', 'replied', 'failed',
    'ringing', 'answered', 'no_answer', 'busy', 'completed', 'rendered', 'mailed', 'in_transit', 'returned', 'cancelled')),
  content jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(content) = 'object' AND length(content::text) <= 8000),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 4000),
  compliance jsonb CHECK (compliance IS NULL OR jsonb_typeof(compliance) = 'object'),
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  failure text CHECK (length(failure) <= 300),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_brand_channel_idx ON channels.messages (tenant_id, brand_id, channel, created_at DESC);
CREATE INDEX messages_provider_id_idx ON channels.messages (tenant_id, provider_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX messages_contact_idx ON channels.messages (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('channels.messages');
GRANT SELECT, INSERT, UPDATE ON channels.messages TO whinmkt_app;

CREATE TABLE channels.provider_events (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  provider_id uuid NOT NULL REFERENCES channels.providers (id),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (length(type) <= 40),
  message_id uuid REFERENCES channels.messages (id),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider_id, event_id)
);
SELECT app.enable_tenant_isolation('channels.provider_events');
GRANT SELECT, INSERT ON channels.provider_events TO whinmkt_app;

-- A provider's webhook names only the set-up id: its company is looked up here (nothing else is shown).
CREATE FUNCTION channels.provider_company(provider uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT tenant_id FROM channels.providers WHERE id = $1;
$$;
REVOKE ALL ON FUNCTION channels.provider_company(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION channels.provider_company(uuid) TO whinmkt_app;

-- Down Migration
DROP FUNCTION channels.provider_company(uuid);
DROP TABLE channels.provider_events;
DROP TABLE channels.messages;
DROP TABLE channels.providers;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check
  CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling', 'push', 'site_analytics', 'site_marketing')) NOT VALID;
