-- M20-06: in-app messages through the SDKs. A message per brand (banner or modal, text in EN/AR/HI,
-- a segment or every identified person, start and end, promotional or service) and, per person,
-- the delivery: given once (after the Send Governor and the Compliance guard), then shown, clicked
-- and dismissed, each counted once.

-- Up Migration
CREATE SCHEMA inapp;
GRANT USAGE ON SCHEMA inapp TO whinmkt_app;

CREATE TABLE inapp.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  placement text NOT NULL CHECK (placement IN ('banner', 'modal')),
  category text NOT NULL CHECK (category IN ('promotional', 'service')),
  -- { en: { title, text, button }, ar: {…}, hi: {…} }: at least one language.
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND length(content::text) <= 8000),
  button_url text CHECK (button_url ~ '^https://[^\s<>"]+$' AND length(button_url) <= 500),
  image_url text CHECK (image_url ~ '^https://[^\s<>"]+$' AND length(image_url) <= 500),
  segment_id uuid REFERENCES segments.segments (id),
  starts_at timestamptz,
  ends_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'ended')),
  given integer NOT NULL DEFAULT 0,
  shown integer NOT NULL DEFAULT 0,
  clicked integer NOT NULL DEFAULT 0,
  dismissed integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX messages_live_idx ON inapp.messages (tenant_id, brand_id, status);
SELECT app.enable_tenant_isolation('inapp.messages');
GRANT SELECT, INSERT, UPDATE ON inapp.messages TO whinmkt_app;

CREATE TABLE inapp.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  message_id uuid NOT NULL REFERENCES inapp.messages (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  decision text NOT NULL CHECK (decision IN ('given', 'blocked')),
  reason text CHECK (length(reason) <= 300),
  given_at timestamptz NOT NULL DEFAULT now(),
  shown_at timestamptz,
  clicked_at timestamptz,
  dismissed_at timestamptz,
  UNIQUE (tenant_id, message_id, contact_id)
);
CREATE INDEX deliveries_contact_idx ON inapp.deliveries (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('inapp.deliveries');
GRANT SELECT, INSERT, UPDATE ON inapp.deliveries TO whinmkt_app;

-- Down Migration
DROP SCHEMA inapp CASCADE;
