-- Up Migration

-- M07-01: WhatsApp Business numbers. A company may connect several numbers (each from a WhatsApp
-- Business Account, WABA), each assigned to one brand; one number per brand is its default sender.
-- Connected through Meta's embedded signup (live, behind MESSAGING_PROVIDER_LIVE) or the local mock
-- signup. The business token is sealed (AES-256-GCM, INTEGRATIONS_KEY): only its last 4 characters
-- are kept readable. Company-owned: row-level security.
CREATE TABLE messaging.whatsapp_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- The brand's WhatsApp provider set-up its webhooks arrive through (M07-09).
  config_id uuid REFERENCES messaging.provider_configs (id) ON DELETE SET NULL,
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  business_name text NOT NULL DEFAULT '' CHECK (length(business_name) <= 120),
  waba_id text NOT NULL CHECK (waba_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  phone_number_id text NOT NULL CHECK (phone_number_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  display_phone text NOT NULL CHECK (display_phone ~ '^\+[1-9][0-9]{6,14}$'),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  display_name_status text NOT NULL DEFAULT 'pending_review' CHECK (display_name_status IN ('approved', 'pending_review', 'declined', 'none')),
  display_name_reason text CHECK (length(display_name_reason) <= 300),
  quality_rating text NOT NULL DEFAULT 'UNKNOWN' CHECK (quality_rating IN ('GREEN', 'YELLOW', 'RED', 'UNKNOWN')),
  messaging_limit text NOT NULL DEFAULT 'TIER_250' CHECK (messaging_limit IN ('TIER_50', 'TIER_250', 'TIER_1K', 'TIER_10K', 'TIER_100K', 'TIER_UNLIMITED')),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected')),
  is_default boolean NOT NULL DEFAULT false,
  token_encrypted text,
  token_last4 text CHECK (token_last4 IS NULL OR length(token_last4) <= 4),
  token_valid boolean,
  health_reason text CHECK (health_reason IS NULL OR health_reason ~ '^[a-z_]{1,64}$'),
  last_checked_at timestamptz,
  last_webhook_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone_number_id)
);
CREATE UNIQUE INDEX whatsapp_numbers_default_idx ON messaging.whatsapp_numbers (tenant_id, brand_id) WHERE is_default AND status = 'connected';
CREATE INDEX whatsapp_numbers_config_idx ON messaging.whatsapp_numbers (tenant_id, config_id);
SELECT app.enable_tenant_isolation('messaging.whatsapp_numbers');
GRANT SELECT, INSERT, UPDATE ON messaging.whatsapp_numbers TO whinmkt_app;

-- The mock embedded signup (and the live one's state between the popup and the code exchange):
-- the steps a person walked, the one-time code (hashed) and how many tries are left.
CREATE TABLE messaging.whatsapp_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  mode text NOT NULL CHECK (mode IN ('mock', 'live')),
  business_name text NOT NULL CHECK (length(btrim(business_name)) BETWEEN 1 AND 120),
  display_phone text NOT NULL CHECK (display_phone ~ '^\+[1-9][0-9]{6,14}$'),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  code_hash text NOT NULL,
  tries_left integer NOT NULL DEFAULT 5 CHECK (tries_left BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  completed_number_id uuid REFERENCES messaging.whatsapp_numbers (id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('messaging.whatsapp_signups');
GRANT SELECT, INSERT, UPDATE ON messaging.whatsapp_signups TO whinmkt_app;

-- Webhooks: account updates (quality rating, display name review, template status) are events too.
ALTER TABLE messaging.provider_events DROP CONSTRAINT provider_events_type_check;
ALTER TABLE messaging.provider_events ADD CONSTRAINT provider_events_type_check CHECK (type IN ('sent', 'delivered', 'read', 'failed', 'inbound', 'account'));

-- M07-01: inbound WhatsApp replies kept for the shared inbox (M07-04): text, a button reply, or a
-- media placeholder (the media id only; the file is fetched later). Erased with the contact.
CREATE TABLE messaging.inbound_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  config_id uuid REFERENCES messaging.provider_configs (id) ON DELETE SET NULL,
  number_id uuid REFERENCES messaging.whatsapp_numbers (id) ON DELETE SET NULL,
  event_id uuid NOT NULL REFERENCES messaging.provider_events (id) ON DELETE CASCADE,
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  from_phone text NOT NULL CHECK (from_phone ~ '^\+[1-9][0-9]{6,14}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  kind text NOT NULL CHECK (kind IN ('text', 'button', 'media', 'other')),
  text text CHECK (length(text) <= 1000),
  button_payload text CHECK (length(button_payload) <= 200),
  media_type text CHECK (media_type IS NULL OR media_type IN ('image', 'video', 'document', 'audio', 'sticker')),
  media_id text CHECK (length(media_id) <= 200),
  -- Our message this one answers (the provider's context id), when the provider says.
  reply_to_message_id uuid REFERENCES messaging.messages (id) ON DELETE SET NULL,
  keyword text CHECK (keyword IS NULL OR keyword IN ('stop', 'start')),
  inbox_status text NOT NULL DEFAULT 'new' CHECK (inbox_status IN ('new', 'open', 'closed')),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, event_id)
);
CREATE INDEX inbound_messages_brand_idx ON messaging.inbound_messages (tenant_id, brand_id, received_at DESC);
CREATE INDEX inbound_messages_contact_idx ON messaging.inbound_messages (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('messaging.inbound_messages');
GRANT SELECT, INSERT, UPDATE, DELETE ON messaging.inbound_messages TO whinmkt_app;

-- M07-02: the Meta category of a WhatsApp template (marketing, utility, authentication). Kept in
-- step with the template's own category (marketing = promotional, else transactional), so the
-- consent and opt-out rules follow it; locked once a version is approved (WD-35).
ALTER TABLE content.items ADD COLUMN whatsapp_category text CHECK (whatsapp_category IS NULL OR whatsapp_category IN ('marketing', 'utility', 'authentication'));
ALTER TABLE content.items ADD CONSTRAINT items_whatsapp_category_channel CHECK (whatsapp_category IS NULL OR channel = 'whatsapp');
UPDATE content.items SET whatsapp_category = CASE category WHEN 'promotional' THEN 'marketing' ELSE 'utility' END WHERE channel = 'whatsapp';

CREATE FUNCTION content.fill_whatsapp_category() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NEW.whatsapp_category IS NULL THEN
    NEW.whatsapp_category := CASE NEW.category WHEN 'promotional' THEN 'marketing' ELSE 'utility' END;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER items_fill_whatsapp_category BEFORE INSERT OR UPDATE ON content.items
  FOR EACH ROW EXECUTE FUNCTION content.fill_whatsapp_category();

-- M07-02: an internally approved WhatsApp template version submitted to Meta, per language, under
-- one WhatsApp Business Account. Meta's name is unique per account and language. The status comes
-- back by webhook (message_template_status_update) or "Sync now".
CREATE TABLE messaging.whatsapp_template_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  item_id uuid NOT NULL REFERENCES content.items (id),
  version integer NOT NULL CHECK (version >= 1),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  number_id uuid REFERENCES messaging.whatsapp_numbers (id) ON DELETE SET NULL,
  mode text NOT NULL CHECK (mode IN ('mock', 'live')),
  waba_id text NOT NULL CHECK (waba_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  meta_name text NOT NULL CHECK (meta_name ~ '^[a-z0-9_]+$' AND length(meta_name) <= 512),
  language text NOT NULL CHECK (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  category text NOT NULL CHECK (category IN ('marketing', 'utility', 'authentication')),
  -- What Meta files it under (Meta may move a template to another category).
  meta_category text CHECK (meta_category IS NULL OR meta_category IN ('marketing', 'utility', 'authentication')),
  meta_template_id text CHECK (length(meta_template_id) <= 100),
  components jsonb NOT NULL CHECK (jsonb_typeof(components) = 'array'),
  -- {{n}} → registry variable, header and body (to fill the message when it is sent).
  mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mapping) = 'object'),
  has_opt_out_button boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'paused', 'disabled', 'failed')),
  reason text CHECK (length(reason) <= 500),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  submitted_by uuid,
  submitted_by_name text NOT NULL DEFAULT '',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, waba_id, meta_name, language)
);
CREATE INDEX whatsapp_template_submissions_item_idx ON messaging.whatsapp_template_submissions (tenant_id, item_id, language);
CREATE INDEX whatsapp_template_submissions_meta_idx ON messaging.whatsapp_template_submissions (tenant_id, meta_template_id);
SELECT app.enable_tenant_isolation('messaging.whatsapp_template_submissions');
GRANT SELECT, INSERT, UPDATE ON messaging.whatsapp_template_submissions TO whinmkt_app;

-- Down Migration

DROP TABLE messaging.whatsapp_template_submissions;
DROP TRIGGER items_fill_whatsapp_category ON content.items;
DROP FUNCTION content.fill_whatsapp_category();
ALTER TABLE content.items DROP CONSTRAINT items_whatsapp_category_channel;
ALTER TABLE content.items DROP COLUMN whatsapp_category;
DROP TABLE messaging.inbound_messages;
DELETE FROM messaging.provider_events WHERE type = 'account';
ALTER TABLE messaging.provider_events DROP CONSTRAINT provider_events_type_check;
ALTER TABLE messaging.provider_events ADD CONSTRAINT provider_events_type_check CHECK (type IN ('sent', 'delivered', 'read', 'failed', 'inbound'));
DROP TABLE messaging.whatsapp_signups;
DROP TABLE messaging.whatsapp_numbers;
