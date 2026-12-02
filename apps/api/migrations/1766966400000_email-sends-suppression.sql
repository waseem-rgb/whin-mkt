-- Up Migration

-- M06-03: email sends (send now or schedule to a list/segment, send-time optimisation, throttling)
-- and one row per recipient (idempotent per send and address: a restart never sends twice).
-- M06-04: the suppression list gets a brand, a note, manual entries, one-click unsubscribes and a
-- lift (kept as history: a lifted row stays, a new suppression of the same address is a new row).

CREATE TABLE email.sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- From a campaign's email activity, or standalone (both null).
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  activity_id uuid REFERENCES campaigns.activities (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  template_id uuid NOT NULL REFERENCES content.items (id),
  template_version integer NOT NULL CHECK (template_version >= 1),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  category text NOT NULL CHECK (category IN ('promotional', 'transactional', 'service')),
  domain_id uuid NOT NULL REFERENCES email.sending_domains (id),
  from_local text NOT NULL CHECK (from_local ~ '^[a-z0-9][a-z0-9._+-]{0,63}$'),
  from_name text NOT NULL CHECK (length(btrim(from_name)) BETWEEN 1 AND 80 AND from_name !~ '[<>"\r\n]'),
  reply_to text CHECK (reply_to IS NULL OR (length(reply_to) <= 254 AND reply_to ~ '^[^\s@<>"]+@[^\s@<>"]+$')),
  segment_id uuid NOT NULL REFERENCES segments.segments (id),
  -- Values for the non-personal variables (offer_code, offer_end_date, store_link).
  offer_values jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(offer_values) = 'object' AND length(offer_values::text) <= 3000),
  -- The approved version's subject and preheader, copied when scheduled.
  subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 300),
  preheader text NOT NULL DEFAULT '' CHECK (length(preheader) <= 300),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  scheduled_at timestamptz,
  time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) <= 64),
  send_now boolean NOT NULL DEFAULT false,
  -- Send-time optimisation (WD-39): each recipient at their best hour within 24 hours.
  sto boolean NOT NULL DEFAULT false,
  -- The audience when the recipients were listed: { listed, noConsent, suppressed, sandbox, unreachable, other }.
  audience jsonb,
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
  CHECK (status IN ('draft', 'cancelled') OR scheduled_at IS NOT NULL)
);
CREATE INDEX sends_due_idx ON email.sends (tenant_id, status, scheduled_at) WHERE status IN ('scheduled', 'sending');
CREATE INDEX sends_activity_idx ON email.sends (tenant_id, activity_id) WHERE activity_id IS NOT NULL;
SELECT app.enable_tenant_isolation('email.sends');
GRANT SELECT, INSERT, UPDATE ON email.sends TO whinmkt_app;

CREATE TABLE email.send_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  send_id uuid NOT NULL REFERENCES email.sends (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  email text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  -- queued → sending (claimed by the dispatcher) → sent | failed; skipped (refused at send time,
  -- with the reason); cancelled (the send was cancelled first). A row left in "sending" by a
  -- restart is marked failed (interrupted), never sent again.
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled')),
  reason text CHECK (length(reason) <= 200),
  due_at timestamptz NOT NULL,
  -- Contacts with an open in the last 90 days go first while a daily (warm-up) limit holds.
  engaged boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  claimed_at timestamptz,
  sent_at timestamptz,
  -- What the provider said later (M06-05 reports): delivered, soft_bounced, bounced, complained, unsubscribed.
  outcome text CHECK (outcome IN ('delivered', 'soft_bounced', 'bounced', 'complained', 'unsubscribed')),
  opened_at timestamptz,
  clicked_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, send_id, email)
);
CREATE INDEX send_messages_queue_idx ON email.send_messages (tenant_id, send_id, status, due_at);
CREATE INDEX send_messages_brand_sent_idx ON email.send_messages (tenant_id, brand_id, sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX send_messages_provider_idx ON email.send_messages (tenant_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX send_messages_email_idx ON email.send_messages (tenant_id, email, sent_at DESC);
SELECT app.enable_tenant_isolation('email.send_messages');
GRANT SELECT, INSERT, UPDATE ON email.send_messages TO whinmkt_app;

-- The dispatcher runs for every company with a send due (no company is open then).
CREATE FUNCTION email.companies_with_due_sends(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, email AS $$
  SELECT DISTINCT tenant_id FROM email.sends WHERE (status = 'scheduled' AND scheduled_at <= at) OR status = 'sending'
$$;
REVOKE ALL ON FUNCTION email.companies_with_due_sends(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email.companies_with_due_sends(timestamptz) TO whinmkt_app;

-- ------------------------------------------------------------------ M06-04 suppression list
ALTER TABLE email.suppressions ADD COLUMN brand_id uuid REFERENCES tenant.brands (id);
ALTER TABLE email.suppressions ADD COLUMN note text CHECK (length(note) <= 300);
ALTER TABLE email.suppressions ADD COLUMN send_id uuid REFERENCES email.sends (id);
ALTER TABLE email.suppressions ADD COLUMN created_by uuid;
ALTER TABLE email.suppressions ADD COLUMN lifted_at timestamptz;
ALTER TABLE email.suppressions ADD COLUMN lifted_by uuid;
ALTER TABLE email.suppressions ADD COLUMN lifted_by_name text;
ALTER TABLE email.suppressions ADD COLUMN lift_reason text CHECK (lift_reason IS NULL OR length(btrim(lift_reason)) BETWEEN 5 AND 300);
ALTER TABLE email.suppressions ADD CONSTRAINT suppressions_lift_check CHECK ((lifted_at IS NULL) = (lift_reason IS NULL));
ALTER TABLE email.suppressions DROP CONSTRAINT suppressions_source_check;
ALTER TABLE email.suppressions ADD CONSTRAINT suppressions_source_check CHECK (source IN ('provider_webhook', 'manual', 'one_click'));
ALTER TABLE email.suppressions DROP CONSTRAINT suppressions_tenant_id_email_key;
CREATE UNIQUE INDEX suppressions_active_idx ON email.suppressions (tenant_id, email) WHERE lifted_at IS NULL;
CREATE INDEX suppressions_list_idx ON email.suppressions (tenant_id, created_at DESC);
GRANT UPDATE (lifted_at, lifted_by, lifted_by_name, lift_reason) ON email.suppressions TO whinmkt_app;

-- One-click unsubscribe from an email (List-Unsubscribe-Post) is its own consent source.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe'));

-- Down Migration

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider')) NOT VALID;
REVOKE UPDATE (lifted_at, lifted_by, lifted_by_name, lift_reason) ON email.suppressions FROM whinmkt_app;
DELETE FROM email.suppressions WHERE lifted_at IS NOT NULL;
DROP INDEX email.suppressions_list_idx;
DROP INDEX email.suppressions_active_idx;
ALTER TABLE email.suppressions ADD CONSTRAINT suppressions_tenant_id_email_key UNIQUE (tenant_id, email);
ALTER TABLE email.suppressions DROP CONSTRAINT suppressions_source_check;
UPDATE email.suppressions SET source = 'manual' WHERE source = 'one_click';
ALTER TABLE email.suppressions ADD CONSTRAINT suppressions_source_check CHECK (source IN ('provider_webhook', 'manual'));
ALTER TABLE email.suppressions DROP CONSTRAINT suppressions_lift_check;
ALTER TABLE email.suppressions DROP COLUMN lift_reason, DROP COLUMN lifted_by_name, DROP COLUMN lifted_by, DROP COLUMN lifted_at, DROP COLUMN created_by, DROP COLUMN send_id, DROP COLUMN note, DROP COLUMN brand_id;
DROP FUNCTION email.companies_with_due_sends(timestamptz);
DROP TABLE email.send_messages;
DROP TABLE email.sends;
