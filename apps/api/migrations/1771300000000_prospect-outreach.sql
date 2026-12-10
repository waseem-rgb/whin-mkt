-- Up Migration

-- M18-02 (WD-230, WD-231): working prospects one at a time. Each call is logged with its outcome;
-- an invitation link to one form is shared personally and turns the prospect into a lead when the
-- person fills it in. Nothing here sends a message: there are no bulk sends to prospects.
CREATE TABLE prospects.calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  prospect_id uuid NOT NULL REFERENCES prospects.places (id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('no_answer', 'busy', 'call_back', 'interested', 'not_interested', 'do_not_contact', 'wrong_number')),
  note text CHECK (length(note) <= 1000),
  -- WD-231: the caller confirmed the number is not on the country's do-not-call register.
  registry_checked boolean NOT NULL DEFAULT false,
  user_id uuid NOT NULL REFERENCES identity.users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calls_prospect ON prospects.calls (tenant_id, prospect_id, created_at DESC);
SELECT app.enable_tenant_isolation('prospects.calls');
GRANT SELECT, INSERT ON prospects.calls TO whinmkt_app;

CREATE TABLE prospects.invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  prospect_id uuid NOT NULL REFERENCES prospects.places (id) ON DELETE CASCADE,
  form_id uuid NOT NULL REFERENCES forms.forms (id),
  -- sha256 of the link's secret (the link itself is shown once, to the person who made it).
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL REFERENCES identity.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  lead_id uuid
);
CREATE INDEX invites_prospect ON prospects.invites (tenant_id, prospect_id, created_at DESC);
SELECT app.enable_tenant_isolation('prospects.invites');
GRANT SELECT, INSERT, UPDATE ON prospects.invites TO whinmkt_app;

-- Down Migration
DROP TABLE prospects.invites;
DROP TABLE prospects.calls;
