-- Up Migration

-- M02-06: brand voice and knowledge. One row for the company default (brand_id NULL) and one per
-- brand that overrides it. A NULL section on a brand row means "use the company default"; banned
-- words always add up (company + brand). The sections are JSON checked by the API
-- (brand-voice.ts) because their shape is small and changes with the Content agent.
CREATE TABLE ai.brand_voices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  -- { description, do: [], dont: [], examples: [] }
  guide jsonb CHECK (guide IS NULL OR jsonb_typeof(guide) = 'object'),
  -- { en: {formality, emoji, sentenceLength}, ar: {… dialect}, hi: {… script} }
  tone jsonb CHECK (tone IS NULL OR jsonb_typeof(tone) = 'object'),
  -- [{ text, match: exact | pattern, language: all | en | ar | hi }]
  banned jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(banned) = 'array'),
  -- { noAbsoluteClaims, totalPrices, proven: [] }
  claims jsonb CHECK (claims IS NULL OR jsonb_typeof(claims) = 'object'),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, brand_id)
);
SELECT app.enable_tenant_isolation('ai.brand_voices');
GRANT SELECT, INSERT, UPDATE ON ai.brand_voices TO whinmkt_app;

-- M02-06: the product catalogue the Content agent may quote (names, prices with currency, links).
-- An upload replaces the whole catalogue of its scope in one transaction (hence DELETE).
CREATE TABLE ai.catalogue_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  position integer NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  -- Money is never a float: a decimal amount and its ISO currency, both or neither.
  price numeric(14, 2) CHECK (price IS NULL OR price >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  category text NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  url text NOT NULL DEFAULT '' CHECK (length(url) <= 500),
  languages text[] NOT NULL DEFAULT '{}' CHECK (languages <@ ARRAY['en', 'ar', 'hi']::text[]),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((price IS NULL) = (currency IS NULL))
);
SELECT app.enable_tenant_isolation('ai.catalogue_items');
CREATE INDEX catalogue_items_scope_idx ON ai.catalogue_items (tenant_id, brand_id, position);
GRANT SELECT, INSERT, DELETE ON ai.catalogue_items TO whinmkt_app;

-- Down Migration

DROP TABLE IF EXISTS ai.catalogue_items;
DROP TABLE IF EXISTS ai.brand_voices;
