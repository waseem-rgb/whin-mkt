-- M26-06 Live email content (WD-356): countdown, stock and weather pictures drawn when the email is
-- opened. Each item belongs to a brand and is placed in an email as {{live_<key>}}.

-- Up Migration
CREATE TABLE personal.live_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('countdown', 'stock', 'weather')),
  ends_at timestamptz,
  product_id uuid REFERENCES personal.products (id),
  low_at integer NOT NULL DEFAULT 10 CHECK (low_at BETWEEN 0 AND 10000),
  city text CHECK (city IS NULL OR length(city) <= 60),
  CHECK (kind <> 'countdown' OR ends_at IS NOT NULL),
  CHECK (kind <> 'stock' OR product_id IS NOT NULL),
  CHECK (kind <> 'weather' OR city IS NOT NULL),
  caption jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(caption) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  opens integer NOT NULL DEFAULT 0,
  last_opened_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, key)
);
SELECT app.enable_tenant_isolation('personal.live_items');
GRANT SELECT, INSERT, UPDATE ON personal.live_items TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS personal.live_items;
