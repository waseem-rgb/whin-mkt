-- M26-05 Smallest discount that still converts (WD-355): a brand's discount ladder for a slot (used in
-- an email as {{discount_<slot>}}): the levels in % (0 first), an optional code per level, the share
-- that keeps exploring, the tolerance and the always-on holdout that gets 0%.

-- Up Migration
CREATE TABLE personal.discount_ladders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  slot text NOT NULL CHECK (slot ~ '^[a-z][a-z0-9_]{1,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- Ascending whole percentages, 0 first, 2 to 6 levels.
  levels integer[] NOT NULL CHECK (cardinality(levels) BETWEEN 2 AND 6 AND levels[1] = 0),
  -- {"10": "SAVE10", …}
  codes jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(codes) = 'object'),
  -- The level for people without profiling consent.
  default_level integer NOT NULL DEFAULT 0,
  explore_pct integer NOT NULL DEFAULT 20 CHECK (explore_pct BETWEEN 5 AND 100),
  tolerance_pct integer NOT NULL DEFAULT 90 CHECK (tolerance_pct BETWEEN 50 AND 100),
  holdout_pct integer NOT NULL DEFAULT 10 CHECK (holdout_pct BETWEEN 5 AND 50),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, slot)
);
SELECT app.enable_tenant_isolation('personal.discount_ladders');
GRANT SELECT, INSERT, UPDATE ON personal.discount_ladders TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS personal.discount_ladders;
