-- Up Migration

-- M04-02: a campaign's activities (an email, a WhatsApp message, an SMS, a push, a social post, an
-- ad, a landing page or an event). Each has a schedule (stored as a moment; entered and shown in the
-- company's time zone), an owner, a cost (money: numeric, never a float), UTM tags and results typed
-- in by hand (nothing is sent from here yet). Removing an activity keeps the row (removed_at), so
-- the log and the audit trail stay readable; the API role gets no DELETE.
CREATE TABLE campaigns.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  campaign_id uuid NOT NULL REFERENCES campaigns.campaigns (id),
  type text NOT NULL CHECK (type IN ('email', 'whatsapp', 'sms', 'push', 'social', 'ad', 'landing_page', 'event')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'completed', 'cancelled')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  CHECK (ends_at >= starts_at),
  owner_id uuid NOT NULL,
  owner_name text NOT NULL DEFAULT '',
  cost numeric(18, 4) CHECK (cost >= 0),
  destination_url text CHECK (length(destination_url) <= 2000),
  utm_source text NOT NULL CHECK (utm_source ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  utm_medium text NOT NULL CHECK (utm_medium ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  utm_campaign text NOT NULL CHECK (utm_campaign ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  utm_content text NOT NULL CHECK (utm_content ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  -- True once a person typed their own UTM values (they are then never regenerated).
  utm_custom boolean NOT NULL DEFAULT false,
  reach integer CHECK (reach >= 0),
  clicks integer CHECK (clicks >= 0),
  leads integer CHECK (leads >= 0),
  result_note text NOT NULL DEFAULT '' CHECK (length(result_note) <= 1000),
  sample boolean NOT NULL DEFAULT false,
  removed_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('campaigns.activities');
CREATE INDEX activities_campaign_idx ON campaigns.activities (campaign_id) WHERE removed_at IS NULL;
CREATE INDEX activities_calendar_idx ON campaigns.activities (tenant_id, starts_at) WHERE removed_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON campaigns.activities TO whinmkt_app;

-- Down Migration

DROP TABLE campaigns.activities;
