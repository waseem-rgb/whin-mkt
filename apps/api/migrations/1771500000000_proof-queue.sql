-- Up Migration

-- M18-04 (WD-233): no proof means no marketing. A lead whose source claimed consent without the
-- proof needed (a webhook / Zapier / Make delivery without the words or channels; a lead CSV row
-- without the uploader's confirmation) is made with no marketing consent, and the claim waits here
-- until someone adds the proof (then the consent is recorded) or dismisses it.
CREATE TABLE leads.consent_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  lead_id uuid NOT NULL REFERENCES pipeline.records (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  source text NOT NULL CHECK (source ~ '^[a-z_]{1,40}$'),
  channels text[] NOT NULL DEFAULT '{}' CHECK (channels <@ ARRAY['email', 'whatsapp', 'sms', 'calls']::text[]),
  reason text NOT NULL CHECK (reason IN ('no_wording', 'no_channels', 'not_confirmed')),
  detail text CHECK (length(detail) <= 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'proved', 'dismissed')),
  decided_by uuid REFERENCES identity.users (id),
  decided_by_name text CHECK (length(decided_by_name) <= 200),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
-- One open claim per lead and source.
CREATE UNIQUE INDEX consent_claims_pending ON leads.consent_claims (tenant_id, lead_id, source) WHERE status = 'pending';
CREATE INDEX consent_claims_list ON leads.consent_claims (tenant_id, status, created_at DESC);
SELECT app.enable_tenant_isolation('leads.consent_claims');
GRANT SELECT, INSERT, UPDATE ON leads.consent_claims TO whinmkt_app;

-- Down Migration
DROP TABLE leads.consent_claims;
