-- Up Migration

-- M07-03: WhatsApp broadcasts and SMS campaigns (M07-05 India DLT, M07-06 UAE TDRA). A broadcast
-- sends one approved template to a list or segment, now or at a time, through the Compliance guard
-- and the brand's providers; one row per recipient (idempotent per broadcast and contact: a restart
-- never sends twice). Company-owned: row-level security everywhere.

-- "Rate card synced": Meta's WhatsApp price per message by recipient country and category, kept
-- per company with where it came from and when (on this computer: the mock sync; the real Meta
-- pricing fetch only with live calls on). Decimal, never float.
CREATE TABLE messaging.rate_card (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel = 'whatsapp'),
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  category text NOT NULL CHECK (category IN ('marketing', 'utility', 'authentication', 'service')),
  price numeric(12, 4) NOT NULL CHECK (price >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  effective_from date NOT NULL,
  source text NOT NULL CHECK (source IN ('mock', 'meta')),
  synced_at timestamptz NOT NULL DEFAULT now(),
  synced_by uuid,
  UNIQUE (tenant_id, channel, country, category)
);
SELECT app.enable_tenant_isolation('messaging.rate_card');
GRANT SELECT, INSERT, UPDATE, DELETE ON messaging.rate_card TO whinmkt_app;

-- M07-05: India's DLT registration on an SMS template: the template id and the registered wording
-- with DLT's {#var#} placeholders. The rendered message must match it, or it is not sent.
ALTER TABLE content.items ADD COLUMN dlt_template_id text CHECK (dlt_template_id IS NULL OR dlt_template_id ~ '^[0-9]{10,25}$');
ALTER TABLE content.items ADD COLUMN dlt_template_text text CHECK (dlt_template_text IS NULL OR length(dlt_template_text) BETWEEN 1 AND 2000);
ALTER TABLE content.items ADD CONSTRAINT items_dlt_sms CHECK ((dlt_template_id IS NULL AND dlt_template_text IS NULL) OR channel = 'sms');

CREATE TABLE messaging.broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  -- From a campaign's WhatsApp / SMS activity, or standalone (both null).
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  activity_id uuid REFERENCES campaigns.activities (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- The approved template (content.items) and version; WhatsApp: as approved at Meta in the language.
  template_id uuid NOT NULL REFERENCES content.items (id),
  template_version integer NOT NULL CHECK (template_version >= 1),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- The message category (pack categories: WhatsApp marketing/utility/authentication; SMS
  -- promotional/transactional/service, India's DLT service-explicit/service-implicit).
  category text NOT NULL CHECK (category ~ '^[a-z-]{1,40}$'),
  -- WhatsApp: the number it goes from. SMS: the sender name / DLT header.
  number_id uuid REFERENCES messaging.whatsapp_numbers (id),
  sender text CHECK (sender IS NULL OR sender ~ '^[A-Za-z0-9+-]{2,15}$'),
  segment_id uuid NOT NULL REFERENCES segments.segments (id),
  -- Values for the non-personal variables (offer_code, offer_end_date, store_link).
  offer_values jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(offer_values) = 'object' AND length(offer_values::text) <= 3000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  -- What the person asked for, and when it really starts (moved to the next promotional window opening).
  requested_at timestamptz,
  scheduled_at timestamptz,
  time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) <= 64),
  send_now boolean NOT NULL DEFAULT false,
  -- At schedule time: the cost estimate per currency, the Compliance guard summary, the audience.
  estimate jsonb CHECK (estimate IS NULL OR jsonb_typeof(estimate) = 'object'),
  compliance_summary jsonb CHECK (compliance_summary IS NULL OR jsonb_typeof(compliance_summary) = 'object'),
  audience jsonb CHECK (audience IS NULL OR jsonb_typeof(audience) = 'object'),
  started_at timestamptz,
  finished_at timestamptz,
  cancelled_at timestamptz,
  failure text CHECK (failure ~ '^[a-z_:]{1,64}$'),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('draft', 'cancelled') OR scheduled_at IS NOT NULL),
  CHECK (channel = 'whatsapp' OR number_id IS NULL)
);
CREATE INDEX broadcasts_due_idx ON messaging.broadcasts (tenant_id, status, scheduled_at) WHERE status IN ('scheduled', 'sending');
CREATE INDEX broadcasts_campaign_idx ON messaging.broadcasts (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
SELECT app.enable_tenant_isolation('messaging.broadcasts');
GRANT SELECT, INSERT, UPDATE ON messaging.broadcasts TO whinmkt_app;

CREATE TABLE messaging.broadcast_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  broadcast_id uuid NOT NULL REFERENCES messaging.broadcasts (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  -- Null after the person is erased.
  phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  -- queued → sending (claimed) → sent | failed; skipped (refused at send time, with the reason);
  -- cancelled. A row left "sending" by a restart is failed (interrupted), never sent again.
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled')),
  reason text CHECK (length(reason) <= 300),
  due_at timestamptz NOT NULL,
  -- Moved to the next opening of the promotional window (country pack).
  moved boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  claimed_at timestamptz,
  sent_at timestamptz,
  message_id uuid REFERENCES messaging.messages (id),
  -- SMS parts (GSM-7 / UCS-2) of this person's message; the cost charged (decimal).
  parts integer CHECK (parts IS NULL OR parts BETWEEN 1 AND 10),
  cost numeric(12, 4) CHECK (cost IS NULL OR cost >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  clicked_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, broadcast_id, contact_id)
);
CREATE INDEX broadcast_recipients_queue_idx ON messaging.broadcast_recipients (tenant_id, broadcast_id, status, due_at);
CREATE INDEX broadcast_recipients_message_idx ON messaging.broadcast_recipients (tenant_id, message_id) WHERE message_id IS NOT NULL;
CREATE INDEX broadcast_recipients_contact_idx ON messaging.broadcast_recipients (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('messaging.broadcast_recipients');
GRANT SELECT, INSERT, UPDATE ON messaging.broadcast_recipients TO whinmkt_app;

ALTER TABLE messaging.messages ADD COLUMN broadcast_id uuid REFERENCES messaging.broadcasts (id);
CREATE INDEX messages_broadcast_idx ON messaging.messages (tenant_id, broadcast_id) WHERE broadcast_id IS NOT NULL;

-- Tracked links (the M06-05 /r/<token> address): an https value of a link variable (store_link) is
-- replaced by a signed per-recipient address that records the click and goes on to this address.
CREATE TABLE messaging.broadcast_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  broadcast_id uuid NOT NULL REFERENCES messaging.broadcasts (id),
  url text NOT NULL CHECK (length(url) <= 2000 AND url ~ '^https://[^\s<>"]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, broadcast_id, url)
);
SELECT app.enable_tenant_isolation('messaging.broadcast_links');
GRANT SELECT, INSERT ON messaging.broadcast_links TO whinmkt_app;

CREATE TABLE messaging.broadcast_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  broadcast_id uuid NOT NULL REFERENCES messaging.broadcasts (id),
  recipient_id uuid NOT NULL REFERENCES messaging.broadcast_recipients (id),
  link_id uuid NOT NULL REFERENCES messaging.broadcast_links (id),
  clicked_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX broadcast_clicks_idx ON messaging.broadcast_clicks (tenant_id, broadcast_id, recipient_id);
SELECT app.enable_tenant_isolation('messaging.broadcast_clicks');
GRANT SELECT, INSERT ON messaging.broadcast_clicks TO whinmkt_app;

-- "Charged to campaign budget": a broadcast's actual cost is posted once as a spend entry (actual,
-- channel whatsapp / sms) of its campaign, tagged to the campaign's budget line; the entry is kept in
-- step with the messages' costs (never a second entry for the same broadcast).
ALTER TABLE spend.entries ADD COLUMN campaign_id uuid REFERENCES campaigns.campaigns (id);
ALTER TABLE spend.entries ADD COLUMN broadcast_id uuid REFERENCES messaging.broadcasts (id);
CREATE UNIQUE INDEX entries_broadcast_idx ON spend.entries (tenant_id, broadcast_id) WHERE broadcast_id IS NOT NULL;
CREATE INDEX entries_campaign_idx ON spend.entries (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;

-- The dispatcher runs for every company with a broadcast due (no company is open then).
CREATE FUNCTION messaging.companies_with_due_broadcasts(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, messaging AS $$
  SELECT DISTINCT tenant_id FROM messaging.broadcasts WHERE (status = 'scheduled' AND scheduled_at <= at) OR status = 'sending'
$$;
REVOKE ALL ON FUNCTION messaging.companies_with_due_broadcasts(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION messaging.companies_with_due_broadcasts(timestamptz) TO whinmkt_app;

-- Down Migration

DROP FUNCTION messaging.companies_with_due_broadcasts(timestamptz);
DROP INDEX spend.entries_campaign_idx;
DROP INDEX spend.entries_broadcast_idx;
ALTER TABLE spend.entries DROP COLUMN broadcast_id;
ALTER TABLE spend.entries DROP COLUMN campaign_id;
DROP TABLE messaging.broadcast_clicks;
DROP TABLE messaging.broadcast_links;
ALTER TABLE messaging.messages DROP COLUMN broadcast_id;
DROP TABLE messaging.broadcast_recipients;
DROP TABLE messaging.broadcasts;
ALTER TABLE content.items DROP CONSTRAINT items_dlt_sms;
ALTER TABLE content.items DROP COLUMN dlt_template_text;
ALTER TABLE content.items DROP COLUMN dlt_template_id;
DROP TABLE messaging.rate_card;
