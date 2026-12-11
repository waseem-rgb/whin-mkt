-- Up Migration

-- M23-11 the one-click campaign kit: one brief, a brand and a language become five Draft templates,
-- a hero image in 10 sizes, a 4-card carousel and a reel. The kit keeps when it started and
-- finished and each item's status as it changes; nothing is sent or approved.

CREATE TABLE studio.kits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- {goal, audience, offer, keyPoints}: what the person typed (no personal data asked for).
  brief jsonb NOT NULL CHECK (jsonb_typeof(brief) = 'object' AND length(brief::text) <= 4000),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ready', 'partial', 'failed')),
  -- The up-front cost estimate of the whole kit (media prices and model calls).
  estimate numeric(12, 4) NOT NULL DEFAULT 0 CHECK (estimate >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  elapsed_ms integer CHECK (elapsed_ms IS NULL OR elapsed_ms >= 0),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT ''
);
CREATE INDEX kits_list_idx ON studio.kits (tenant_id, started_at DESC);
SELECT app.enable_tenant_isolation('studio.kits');
GRANT SELECT, INSERT, UPDATE ON studio.kits TO whinmkt_app;

CREATE TABLE studio.kit_items (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kit_id uuid NOT NULL REFERENCES studio.kits (id),
  key text NOT NULL CHECK (key IN ('email', 'landing_page', 'whatsapp', 'sms', 'push', 'hero', 'carousel', 'reel')),
  sort integer NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed', 'timed_out')),
  -- What was made (template or media ids) and its brand check, accessibility check and score.
  result jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(result) = 'object' AND length(result::text) <= 8000),
  error text CHECK (error IS NULL OR length(error) <= 400),
  attempts integer NOT NULL DEFAULT 1,
  started_at timestamptz,
  finished_at timestamptz,
  PRIMARY KEY (kit_id, key)
);
SELECT app.enable_tenant_isolation('studio.kit_items');
GRANT SELECT, INSERT, UPDATE ON studio.kit_items TO whinmkt_app;

-- Down Migration
DROP TABLE studio.kit_items;
DROP TABLE studio.kits;
