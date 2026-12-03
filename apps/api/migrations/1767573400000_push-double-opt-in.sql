-- M07 fix round 1 (MF-2, WD-61): the public push sign-up is confirmed by email (double opt-in).
-- The prompt stores the browser's subscription here, waiting; a single-use link (only a keyed hash
-- is stored, 24 hours) goes to the email typed. Only the confirmation links or creates the contact,
-- adds the brand, records push consent (source "push_double_opt_in") and makes the subscription.
-- An email typed on a public page never changes a contact by itself.
CREATE TABLE push.signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  email text NOT NULL CHECK (length(email) <= 254),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android', 'ios')),
  endpoint text NOT NULL CHECK (endpoint ~ '^https://[^\s<>"]+$' AND length(endpoint) <= 1000),
  p256dh text CHECK (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text CHECK (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  -- What the person saw and where (kept as the consent proof once confirmed).
  proof text NOT NULL CHECK (length(proof) <= 1000),
  ip text CHECK (length(ip) <= 100),
  user_agent text CHECK (length(user_agent) <= 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'replaced')),
  confirm_hash text,
  confirm_expires_at timestamptz,
  confirmed_at timestamptz,
  subscription_id uuid REFERENCES push.subscriptions (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX signups_endpoint_idx ON push.signups (tenant_id, brand_id, endpoint);
SELECT app.enable_tenant_isolation('push.signups');
GRANT SELECT, INSERT, UPDATE, DELETE ON push.signups TO whinmkt_app;

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in'));
