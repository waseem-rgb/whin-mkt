-- Up Migration

-- M07-04: the shared inbox for WhatsApp and SMS replies ("Conversations"). One conversation per
-- brand, channel and number (the contact's, when the number belongs to one): opened by the first
-- reply, kept in step with every reply after it; our messages to that number show in its history.
-- People assign it, write internal notes (never sent), tag it and close / reopen it. Replies are
-- personal data (WD-48): erased with the contact. Company-owned: row-level security everywhere.
CREATE TABLE messaging.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  assigned_to uuid REFERENCES identity.users (id),
  assigned_name text CHECK (length(assigned_name) <= 200),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  -- The last reply from the person (the WhatsApp 24-hour customer service window counts from it).
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  -- Replies not yet seen by anyone (a person opening the conversation sets it to 0).
  unread integer NOT NULL DEFAULT 0 CHECK (unread >= 0),
  closed_at timestamptz,
  closed_by_name text CHECK (length(closed_by_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, channel, phone)
);
CREATE INDEX conversations_list_idx ON messaging.conversations (tenant_id, status, last_message_at DESC);
CREATE INDEX conversations_contact_idx ON messaging.conversations (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX conversations_tags_idx ON messaging.conversations USING gin (tags);
SELECT app.enable_tenant_isolation('messaging.conversations');
GRANT SELECT, INSERT, UPDATE, DELETE ON messaging.conversations TO whinmkt_app;

-- Internal notes: for the team only, never sent to the person.
CREATE TABLE messaging.conversation_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  conversation_id uuid NOT NULL REFERENCES messaging.conversations (id) ON DELETE CASCADE,
  text text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 2000),
  author_id uuid,
  author_name text NOT NULL DEFAULT '' CHECK (length(author_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversation_notes_idx ON messaging.conversation_notes (tenant_id, conversation_id, created_at);
SELECT app.enable_tenant_isolation('messaging.conversation_notes');
GRANT SELECT, INSERT, DELETE ON messaging.conversation_notes TO whinmkt_app;

-- A reply typed in a conversation keeps its words (the thread shows them; erased with the contact),
-- and the conversation it was sent from.
ALTER TABLE messaging.messages ADD COLUMN body text CHECK (length(body) <= 4096);
ALTER TABLE messaging.messages ADD COLUMN conversation_id uuid REFERENCES messaging.conversations (id) ON DELETE SET NULL;
CREATE INDEX messages_to_phone_idx ON messaging.messages (tenant_id, brand_id, channel, to_phone);
CREATE INDEX inbound_messages_from_idx ON messaging.inbound_messages (tenant_id, brand_id, channel, from_phone, received_at);

-- Every conversation the stored replies already make (M07-01 kept them for this inbox).
INSERT INTO messaging.conversations (tenant_id, brand_id, channel, phone, contact_id, last_inbound_at, last_message_at, unread, created_at)
SELECT r.tenant_id, r.brand_id, r.channel, r.from_phone,
       (array_agg(r.contact_id ORDER BY r.received_at DESC) FILTER (WHERE r.contact_id IS NOT NULL))[1],
       max(r.received_at), max(r.received_at), count(*), min(r.received_at)
  FROM messaging.inbound_messages r
 GROUP BY r.tenant_id, r.brand_id, r.channel, r.from_phone
ON CONFLICT DO NOTHING;

-- M07-04: WHIN-MKT's own small pipeline (ADR-0002: it works without WHIN-CRM). A lead or a task made
-- from a conversation; when the company's CRM link is connected the record is made in the CRM
-- instead and kept here as the link (crm_id) back to the conversation.
CREATE SCHEMA pipeline;
GRANT USAGE ON SCHEMA pipeline TO whinmkt_app;

CREATE TABLE pipeline.records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('lead', 'task')),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  conversation_id uuid REFERENCES messaging.conversations (id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  note text CHECK (length(note) <= 2000),
  -- Lead: new → working → qualified | lost. Task: open → done.
  status text NOT NULL CHECK (status IN ('new', 'working', 'qualified', 'lost', 'open', 'done')),
  owner_id uuid REFERENCES identity.users (id),
  owner_name text CHECK (length(owner_name) <= 200),
  due_on date,
  source text NOT NULL DEFAULT 'conversation' CHECK (source ~ '^[a-z_]{1,40}$'),
  -- Where it lives: here (built_in) or in WHIN-CRM (its id there).
  system text NOT NULL DEFAULT 'built_in' CHECK (system IN ('built_in', 'crm')),
  crm_id text CHECK (length(crm_id) <= 100),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'lead' AND status IN ('new', 'working', 'qualified', 'lost')) OR (kind = 'task' AND status IN ('open', 'done'))),
  CHECK (system = 'built_in' OR crm_id IS NOT NULL)
);
CREATE INDEX records_conversation_idx ON pipeline.records (tenant_id, conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX records_contact_idx ON pipeline.records (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('pipeline.records');
GRANT SELECT, INSERT, UPDATE ON pipeline.records TO whinmkt_app;

-- M07-07: push consent is its own purpose in the consent ledger (asked by the brand's subscribe
-- prompt, withdrawn by unsubscribing).
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling', 'push'));
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt'));

-- M07-07: push notifications. Per brand: the web push (VAPID) key pair and the FCM / APNs keys
-- (private keys sealed with INTEGRATIONS_KEY; only the last 4 characters readable), and the public
-- site key the brand's subscribe prompt names.
CREATE SCHEMA push;
GRANT USAGE ON SCHEMA push TO whinmkt_app;

CREATE TABLE push.settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  site_key text NOT NULL UNIQUE CHECK (site_key ~ '^pk_[A-Za-z0-9_-]{16,40}$'),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  -- Web push: the application server key (public, base64url P-256 point) and its private half (sealed).
  vapid_public_key text CHECK (vapid_public_key ~ '^[A-Za-z0-9_-]{80,100}$'),
  vapid_private_encrypted text,
  vapid_subject text CHECK (vapid_subject ~ '^(mailto:[^\s@]+@[^\s@]+|https://[^\s]+)$' AND length(vapid_subject) <= 200),
  vapid_created_at timestamptz,
  -- Android (FCM) and iOS (APNs) keys: sealed, last 4 shown.
  fcm_project_id text CHECK (fcm_project_id ~ '^[a-z][a-z0-9-]{4,40}$'),
  fcm_key_encrypted text,
  fcm_key_last4 text CHECK (length(fcm_key_last4) <= 4),
  apns_key_id text CHECK (apns_key_id ~ '^[A-Z0-9]{10}$'),
  apns_team_id text CHECK (apns_team_id ~ '^[A-Z0-9]{10}$'),
  apns_bundle_id text CHECK (apns_bundle_id ~ '^[A-Za-z0-9.-]{3,155}$'),
  apns_key_encrypted text,
  apns_key_last4 text CHECK (length(apns_key_last4) <= 4),
  -- The text the subscribe prompt shows before the browser asks (per language).
  prompt jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(prompt) = 'object' AND length(prompt::text) <= 4000),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id),
  CHECK ((fcm_key_encrypted IS NULL) = (fcm_key_last4 IS NULL)),
  CHECK ((apns_key_encrypted IS NULL) = (apns_key_last4 IS NULL))
);
SELECT app.enable_tenant_isolation('push.settings');
-- The public subscribe prompt has no session: it names the site key (app.push_site_key, set only
-- there) to find its brand and company, then works inside that company.
CREATE POLICY push_site_key_lookup ON push.settings FOR SELECT
  USING (site_key = nullif(current_setting('app.push_site_key', true), ''));
GRANT SELECT, INSERT, UPDATE ON push.settings TO whinmkt_app;

-- One browser or device that said yes. Linked to the contact the consent is recorded for.
CREATE TABLE push.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android', 'ios')),
  endpoint text NOT NULL CHECK (endpoint ~ '^https://[^\s<>"]+$' AND length(endpoint) <= 1000),
  p256dh text CHECK (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text CHECK (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unsubscribed', 'expired')),
  language text CHECK (language IN ('en', 'ar', 'hi')),
  consent_record_id uuid REFERENCES contacts.consent_records (id),
  subscribed_at timestamptz NOT NULL DEFAULT now(),
  unsubscribed_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, brand_id, endpoint)
);
CREATE INDEX subscriptions_contact_idx ON push.subscriptions (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('push.subscriptions');
GRANT SELECT, INSERT, UPDATE, DELETE ON push.subscriptions TO whinmkt_app;

-- A push to a list or segment: now or at a time in a time zone, through the Compliance guard.
CREATE TABLE push.sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT 'promotional' CHECK (category IN ('promotional', 'transactional', 'service')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 65),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 240),
  link text CHECK (link ~ '^https://[^\s<>"]+$' AND length(link) <= 2000),
  icon text CHECK (icon ~ '^https://[^\s<>"]+$' AND length(icon) <= 2000),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  segment_id uuid NOT NULL REFERENCES segments.segments (id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  requested_at timestamptz,
  scheduled_at timestamptz,
  time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) <= 64),
  compliance_summary jsonb CHECK (compliance_summary IS NULL OR jsonb_typeof(compliance_summary) = 'object'),
  audience jsonb CHECK (audience IS NULL OR jsonb_typeof(audience) = 'object'),
  started_at timestamptz,
  finished_at timestamptz,
  cancelled_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('draft', 'cancelled') OR scheduled_at IS NOT NULL)
);
CREATE INDEX sends_due_idx ON push.sends (tenant_id, status, scheduled_at) WHERE status IN ('scheduled', 'sending');
SELECT app.enable_tenant_isolation('push.sends');
GRANT SELECT, INSERT, UPDATE ON push.sends TO whinmkt_app;

-- One row per subscription a send goes to (idempotent: a restart never sends twice).
CREATE TABLE push.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  send_id uuid NOT NULL REFERENCES push.sends (id),
  subscription_id uuid NOT NULL REFERENCES push.subscriptions (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  -- queued → sending (claimed) → sent → delivered; failed; skipped (refused at send time); cancelled.
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'failed', 'skipped', 'cancelled')),
  reason text CHECK (length(reason) <= 300),
  due_at timestamptz NOT NULL,
  moved boolean NOT NULL DEFAULT false,
  claimed_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  clicked_at timestamptz,
  provider text,
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  compliance jsonb CHECK (compliance IS NULL OR jsonb_typeof(compliance) = 'object'),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, send_id, subscription_id)
);
CREATE INDEX deliveries_queue_idx ON push.deliveries (tenant_id, send_id, status, due_at);
CREATE INDEX deliveries_provider_idx ON push.deliveries (tenant_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
SELECT app.enable_tenant_isolation('push.deliveries');
GRANT SELECT, INSERT, UPDATE ON push.deliveries TO whinmkt_app;

-- The push dispatcher runs for every company with a send due (no company is open then).
CREATE FUNCTION push.companies_with_due_sends(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, push AS $$
  SELECT DISTINCT tenant_id FROM push.sends WHERE (status = 'scheduled' AND scheduled_at <= at) OR status = 'sending'
$$;
REVOKE ALL ON FUNCTION push.companies_with_due_sends(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION push.companies_with_due_sends(timestamptz) TO whinmkt_app;

-- Down Migration

DROP FUNCTION push.companies_with_due_sends(timestamptz);
DROP SCHEMA push CASCADE;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe')) NOT VALID;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling')) NOT VALID;
DROP SCHEMA pipeline CASCADE;
DROP INDEX messaging.inbound_messages_from_idx;
DROP INDEX messaging.messages_to_phone_idx;
ALTER TABLE messaging.messages DROP COLUMN conversation_id;
ALTER TABLE messaging.messages DROP COLUMN body;
DROP TABLE messaging.conversation_notes;
DROP TABLE messaging.conversations;
