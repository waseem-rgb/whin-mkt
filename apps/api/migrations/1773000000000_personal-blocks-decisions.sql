-- M26-01 Per-person content blocks (WD-350, WD-351): the personalisation engine's own schema.
--  - personal.blocks: a brand's content block, with versions in priority order (each a rule and text
--    in EN/AR/HI; the last is always the default) and an always-on control group share.
--  - personal.decisions: every choice the engine made for a person or a visitor (what kind, for
--    which block / offer / placement / ladder, the arm, what was chosen, how long it took), and its
--    outcome (the first purchase within 7 days), written once by the personal.outcomes loop.
-- Every table is per company (tenant isolation).

-- Up Migration
CREATE SCHEMA personal;
GRANT USAGE ON SCHEMA personal TO whinmkt_app;

CREATE TABLE personal.blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- Used in an email as {{block_<key>}}.
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- [{id, name, rule: {kind, value}, content: {en: {title, text, button, url, imageUrl}, …}}]
  variants jsonb NOT NULL CHECK (jsonb_typeof(variants) = 'array' AND jsonb_array_length(variants) BETWEEN 1 AND 12 AND length(variants::text) <= 60000),
  control_pct integer NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 5 AND 50),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, key)
);
SELECT app.enable_tenant_isolation('personal.blocks');
GRANT SELECT, INSERT, UPDATE ON personal.blocks TO whinmkt_app;

CREATE TABLE personal.decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('block', 'offer', 'recommendation', 'page', 'discount')),
  -- The block, offer slot, placement or ladder decided for (the recommendation model has none).
  subject_id uuid,
  contact_id uuid REFERENCES contacts.contacts (id),
  -- personal: chosen for the person; control: the always-on control group; default: not profiled.
  arm text NOT NULL CHECK (arm IN ('personal', 'control', 'default')),
  choice text NOT NULL CHECK (length(choice) BETWEEN 1 AND 200),
  -- Where it was used (email, sdk, preview, test) and the small context the choice was made from.
  channel text NOT NULL CHECK (channel IN ('email', 'sdk', 'preview', 'speed_test')),
  context jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(context) = 'object' AND length(context::text) <= 2000),
  latency_ms numeric(9, 3) NOT NULL CHECK (latency_ms >= 0),
  decided_at timestamptz NOT NULL DEFAULT now(),
  -- The outcome: the first purchase of the person within 7 days after the decision.
  evaluated_at timestamptz,
  converted_at timestamptz,
  revenue numeric(18, 2) CHECK (revenue >= 0),
  CHECK (converted_at IS NULL OR evaluated_at IS NOT NULL)
);
CREATE INDEX decisions_subject_idx ON personal.decisions (tenant_id, kind, subject_id, decided_at);
CREATE INDEX decisions_open_idx ON personal.decisions (tenant_id, decided_at) WHERE evaluated_at IS NULL AND contact_id IS NOT NULL;
CREATE INDEX decisions_contact_idx ON personal.decisions (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('personal.decisions');
GRANT SELECT, INSERT, UPDATE, DELETE ON personal.decisions TO whinmkt_app;

-- The companies with decisions whose outcome window has closed (for the outcomes loop).
CREATE FUNCTION personal.companies_due(cutoff timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, personal AS $$
  SELECT DISTINCT tenant_id FROM personal.decisions WHERE evaluated_at IS NULL AND contact_id IS NOT NULL AND decided_at <= cutoff
$$;
REVOKE ALL ON FUNCTION personal.companies_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION personal.companies_due(timestamptz) TO whinmkt_app;

-- Down Migration
DROP SCHEMA personal CASCADE;
