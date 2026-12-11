-- Up Migration

-- M23-06 channel variants from one master message: a variant set groups the Draft templates the
-- Content agent wrote from one master (typed or a studio piece), one per channel, with the facts
-- of the master and, per channel, its template or the reasons it could not be drafted. The
-- templates themselves live in content.items (approval workflow). Per company (tenant isolation).

CREATE TABLE studio.variant_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  master text NOT NULL CHECK (length(btrim(master)) BETWEEN 1 AND 600),
  piece_id uuid REFERENCES studio.pieces (id),
  -- The master came from a longer piece and was cut at 600 characters.
  truncated boolean NOT NULL DEFAULT false,
  -- Numbers, prices, percentages and codes of the master.
  facts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(facts) = 'array' AND length(facts::text) <= 2000),
  -- Per channel: {channel, status: created|failed, templateId?, runId, warnings[], fixes[], reasons[]}.
  items jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array' AND length(items::text) <= 20000),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX variant_sets_list_idx ON studio.variant_sets (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('studio.variant_sets');
GRANT SELECT, INSERT ON studio.variant_sets TO whinmkt_app;

-- Down Migration
DROP TABLE studio.variant_sets;
