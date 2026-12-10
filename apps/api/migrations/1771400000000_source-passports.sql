-- Up Migration

-- M18-03 (WD-232): a passport per lead source (company-wide, by source code): the legal basis it
-- relies on, the channels it asks consent for and the exact words, where the proof is kept, and
-- who owns it. Saving marks it reviewed; a passport older than 12 months is due for review.
CREATE TABLE leads.source_passports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  source text NOT NULL CHECK (source ~ '^[a-z_]{1,40}$'),
  basis text NOT NULL CHECK (basis IN ('consent', 'service_reply_only', 'none')),
  channels text[] NOT NULL DEFAULT '{}' CHECK (channels <@ ARRAY['email', 'whatsapp', 'sms', 'calls']::text[]),
  wording text CHECK (length(wording) <= 2000),
  proof text NOT NULL CHECK (length(btrim(proof)) BETWEEN 1 AND 500),
  owner_id uuid REFERENCES identity.users (id),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid NOT NULL REFERENCES identity.users (id),
  reviewed_by_name text NOT NULL CHECK (length(reviewed_by_name) <= 200),
  UNIQUE (tenant_id, source),
  -- A source relying on consent names the channels and keeps the words people agree to.
  CHECK (basis <> 'consent' OR (cardinality(channels) > 0 AND length(btrim(wording)) > 0))
);
SELECT app.enable_tenant_isolation('leads.source_passports');
GRANT SELECT, INSERT, UPDATE ON leads.source_passports TO whinmkt_app;

-- Down Migration
DROP TABLE leads.source_passports;
