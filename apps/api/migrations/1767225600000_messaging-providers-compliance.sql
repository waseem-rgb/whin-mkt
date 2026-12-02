-- Up Migration

-- M07-08: the Compliance guard's answer is kept with the send. Email: a summary over the audience
-- when the send is scheduled, and each recipient's answer when it goes out.
ALTER TABLE email.sends ADD COLUMN compliance_summary jsonb CHECK (compliance_summary IS NULL OR jsonb_typeof(compliance_summary) = 'object');
ALTER TABLE email.send_messages ADD COLUMN compliance jsonb CHECK (compliance IS NULL OR jsonb_typeof(compliance) = 'object');

-- M07-09: WhatsApp and SMS providers per brand and channel (bring your own: Meta Cloud API direct,
-- a Twilio-style SMS gateway, or the local mock). A primary provider and, optionally, a failover
-- provider per channel. Company-owned: row-level security everywhere.
CREATE SCHEMA messaging;
GRANT USAGE ON SCHEMA messaging TO whinmkt_app;

-- The sender a brand uses on a channel, whatever the provider: SMS sender id (UAE "AD-…"), India's
-- DLT entity and header ids; WhatsApp display number. The Compliance guard reads these.
CREATE TABLE messaging.channel_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  sender jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sender) = 'object'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, channel)
);
SELECT app.enable_tenant_isolation('messaging.channel_settings');
GRANT SELECT, INSERT, UPDATE ON messaging.channel_settings TO whinmkt_app;

-- Secrets (access tokens, auth tokens, app secrets) only sealed (AES-256-GCM, INTEGRATIONS_KEY);
-- the API shows the last 4 characters of the main one.
CREATE TABLE messaging.provider_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  role text NOT NULL CHECK (role IN ('primary', 'failover')),
  provider text NOT NULL CHECK (provider IN ('mock', 'meta_cloud', 'twilio')),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object'),
  secrets_encrypted text,
  secret_last4 text CHECK (secret_last4 IS NULL OR length(secret_last4) <= 4),
  webhook_secret_encrypted text,
  status text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connected', 'failed')),
  status_reason text CHECK (status_reason IS NULL OR status_reason ~ '^[a-z_]{1,64}$'),
  last_tested_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, channel, role),
  CHECK (provider <> 'mock' OR mode = 'mock'),
  CHECK (channel = 'whatsapp' OR provider <> 'meta_cloud'),
  CHECK (channel = 'sms' OR provider <> 'twilio')
);
SELECT app.enable_tenant_isolation('messaging.provider_configs');
-- Provider webhooks have no session: the handler names the one config in the address
-- (app.messaging_webhook_config_id, set only there), checks its signature, then opens its company.
CREATE POLICY messaging_webhook_lookup ON messaging.provider_configs FOR SELECT
  USING (id = nullif(current_setting('app.messaging_webhook_config_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON messaging.provider_configs TO whinmkt_app;

-- What a provider charges per message, per destination country and message category. Decimal.
CREATE TABLE messaging.provider_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  config_id uuid NOT NULL REFERENCES messaging.provider_configs (id) ON DELETE CASCADE,
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  category text NOT NULL CHECK (category ~ '^[a-z-]{1,40}$'),
  price numeric(12, 4) NOT NULL CHECK (price >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, config_id, country, category)
);
SELECT app.enable_tenant_isolation('messaging.provider_rates');
GRANT SELECT, INSERT, DELETE ON messaging.provider_rates TO whinmkt_app;

-- Every WhatsApp / SMS message tried (test sends today; broadcasts and journeys later): the
-- Compliance guard's answer, the providers tried (failover), the cost and the latest status.
CREATE TABLE messaging.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  kind text NOT NULL DEFAULT 'test' CHECK (kind IN ('test', 'campaign', 'reply')),
  category text NOT NULL CHECK (category ~ '^[a-z-]{1,40}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  -- Null when the person has no number on this channel (the guard blocked it).
  to_phone text CHECK (to_phone IS NULL OR to_phone ~ '^\+[1-9][0-9]{6,14}$'),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  status text NOT NULL CHECK (status IN ('blocked', 'queued', 'sent', 'delivered', 'read', 'failed')),
  compliance jsonb NOT NULL CHECK (jsonb_typeof(compliance) = 'object'),
  config_id uuid REFERENCES messaging.provider_configs (id) ON DELETE SET NULL,
  provider text,
  failover boolean NOT NULL DEFAULT false,
  attempts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(attempts) = 'array'),
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  failure text CHECK (failure IS NULL OR failure ~ '^[a-z_0-9]{1,64}$'),
  cost numeric(12, 4) CHECK (cost IS NULL OR cost >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_brand_idx ON messaging.messages (tenant_id, brand_id, channel, created_at DESC);
CREATE INDEX messages_provider_idx ON messaging.messages (tenant_id, provider_message_id);
CREATE INDEX messages_campaign_idx ON messaging.messages (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
SELECT app.enable_tenant_isolation('messaging.messages');
GRANT SELECT, INSERT, UPDATE ON messaging.messages TO whinmkt_app;

-- Normalised provider webhook events, once per provider event id (a replay is acknowledged and
-- not processed again). No message text is kept: only the keyword outcome of an inbound message.
CREATE TABLE messaging.provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  config_id uuid NOT NULL REFERENCES messaging.provider_configs (id) ON DELETE CASCADE,
  provider text NOT NULL,
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (type IN ('sent', 'delivered', 'read', 'failed', 'inbound')),
  phone text CHECK (phone IS NULL OR length(phone) <= 20),
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  error text CHECK (length(error) <= 200),
  keyword text CHECK (keyword IS NULL OR keyword IN ('stop', 'start')),
  outcome text NOT NULL DEFAULT 'stored' CHECK (outcome ~ '^[a-z_]{1,40}$'),
  occurred_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider, event_id)
);
SELECT app.enable_tenant_isolation('messaging.provider_events');
GRANT SELECT, INSERT, UPDATE ON messaging.provider_events TO whinmkt_app;

-- Down Migration

DROP SCHEMA messaging CASCADE;
ALTER TABLE email.send_messages DROP COLUMN compliance;
ALTER TABLE email.sends DROP COLUMN compliance_summary;
