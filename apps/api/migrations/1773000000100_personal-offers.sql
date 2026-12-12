-- M26-02 Next-best-offer (WD-352): a brand's offers compete in a slot; the slot keeps its always-on
-- control group share (the decisions' subject). The bandit learns from personal.decisions outcomes.

-- Up Migration
CREATE TABLE personal.offer_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- Used in an email as {{offer_<key>}} (not "code" or "end_date": {{offer_code}} is the send's own).
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,29}$' AND key NOT IN ('code', 'end_date')),
  control_pct integer NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 5 AND 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, key)
);
SELECT app.enable_tenant_isolation('personal.offer_slots');
GRANT SELECT, INSERT, UPDATE ON personal.offer_slots TO whinmkt_app;

CREATE TABLE personal.offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  slot_id uuid NOT NULL REFERENCES personal.offer_slots (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('discount', 'free_delivery', 'product', 'content')),
  -- What the offer costs as a share of the order (a 10% discount: 10); the bandit keeps margin with it.
  cost_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (cost_pct BETWEEN 0 AND 100),
  code text CHECK (code ~ '^[A-Za-z0-9_-]{1,40}$'),
  -- { en: { title, text, button, url, imageUrl }, ar: {…}, hi: {…} }: at least one language.
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND length(content::text) <= 8000),
  segment_id uuid REFERENCES segments.segments (id),
  position integer NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offers_slot_idx ON personal.offers (tenant_id, slot_id, status);
SELECT app.enable_tenant_isolation('personal.offers');
GRANT SELECT, INSERT, UPDATE ON personal.offers TO whinmkt_app;

-- Down Migration
DROP TABLE personal.offers;
DROP TABLE personal.offer_slots;
