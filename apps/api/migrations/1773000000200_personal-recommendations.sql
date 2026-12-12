-- M26-03 Recommendations (WD-353): the products the engine may recommend (from the brand catalogue
-- and the product names on purchases, with margin, stock and a "never recommend" switch), the
-- company's recommendation settings (margin weight, control group) and the fitted item-to-item models
-- (each version fitted with its holdout figures, or refused with what was missing).

-- Up Migration
CREATE TABLE personal.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- The product name, lower-case with single spaces (as on purchases).
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 120),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  category text NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  price numeric(14, 2) CHECK (price IS NULL OR price >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CHECK ((price IS NULL) = (currency IS NULL)),
  margin_pct numeric(5, 2) CHECK (margin_pct BETWEEN 0 AND 100),
  -- null: not known (may be recommended); 0: out of stock (never recommended).
  stock integer CHECK (stock >= 0),
  url text NOT NULL DEFAULT '' CHECK (length(url) <= 500),
  image_url text NOT NULL DEFAULT '' CHECK (length(image_url) <= 500),
  never_recommend boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  source text NOT NULL CHECK (source IN ('catalogue', 'purchases', 'manual')),
  -- Margin and stock invented by "Load practice stock and margins" (local testing only).
  practice boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);
SELECT app.enable_tenant_isolation('personal.products');
GRANT SELECT, INSERT, UPDATE ON personal.products TO whinmkt_app;

CREATE TABLE personal.reco_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- The decisions' subject for recommendations.
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  margin_weight integer NOT NULL DEFAULT 30 CHECK (margin_weight BETWEEN 0 AND 100),
  control_pct integer NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 5 AND 50),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('personal.reco_settings');
GRANT SELECT, INSERT, UPDATE ON personal.reco_settings TO whinmkt_app;

CREATE TABLE personal.reco_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('active', 'retired')),
  outcome text NOT NULL CHECK (outcome IN ('fitted', 'refused')),
  trigger text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  params jsonb CHECK (params IS NULL OR (jsonb_typeof(params) = 'object' AND length(params::text) <= 600000)),
  metrics jsonb CHECK (metrics IS NULL OR (jsonb_typeof(metrics) = 'object' AND length(metrics::text) <= 4000)),
  refusal jsonb CHECK (refusal IS NULL OR (jsonb_typeof(refusal) = 'object' AND length(refusal::text) <= 1000)),
  CHECK ((outcome = 'fitted') = (params IS NOT NULL AND metrics IS NOT NULL) AND (outcome = 'refused') = (refusal IS NOT NULL)),
  trained_at timestamptz NOT NULL DEFAULT now(),
  trained_by uuid,
  trained_by_name text NOT NULL DEFAULT '' CHECK (length(trained_by_name) <= 200),
  UNIQUE (tenant_id, version)
);
CREATE UNIQUE INDEX reco_models_active_idx ON personal.reco_models (tenant_id) WHERE status = 'active';
SELECT app.enable_tenant_isolation('personal.reco_models');
GRANT SELECT, INSERT, UPDATE ON personal.reco_models TO whinmkt_app;

-- Down Migration
DROP TABLE personal.reco_models;
DROP TABLE personal.reco_settings;
DROP TABLE personal.products;
