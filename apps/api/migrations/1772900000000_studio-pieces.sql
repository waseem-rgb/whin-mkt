-- Up Migration

-- M23-01 AI Content Studio 2: studio pieces (ad copy, blog posts, landing pages, video scripts)
-- written by the Content agent from a brief, then edited by people. Every save is a version
-- (append-only); the piece row holds the latest. Per company (tenant isolation) and per brand.

CREATE SCHEMA studio;
GRANT USAGE ON SCHEMA studio TO whinmkt_app;

CREATE TABLE studio.pieces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('ad_copy', 'blog_post', 'landing_page', 'video_script', 'product_description')),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- draft → ready (no blocking problem) → back to draft on an edit; archived ↔ draft.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND length(body::text) <= 60000),
  -- The latest checks: {problems, violations, languageOk, blocking}.
  checks jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(checks) = 'object' AND length(checks::text) <= 20000),
  -- The AI draft marker (the AI chip): {agent, runId, confidence, reasons, brief, review: proposed|accepted|dismissed}.
  ai jsonb CHECK (ai IS NULL OR (jsonb_typeof(ai) = 'object' AND length(ai::text) <= 8000)),
  -- Where it came from (M23-02 product, M23-07 adapted from…): small facts only.
  source jsonb CHECK (source IS NULL OR (jsonb_typeof(source) = 'object' AND length(source::text) <= 4000)),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pieces_list_idx ON studio.pieces (tenant_id, status, updated_at DESC);
SELECT app.enable_tenant_isolation('studio.pieces');
GRANT SELECT, INSERT, UPDATE ON studio.pieces TO whinmkt_app;

CREATE TABLE studio.piece_versions (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  piece_id uuid NOT NULL REFERENCES studio.pieces (id),
  version integer NOT NULL CHECK (version >= 1),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND length(body::text) <= 60000),
  checks jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(checks) = 'object' AND length(checks::text) <= 20000),
  -- ai: written by the Content agent; person: saved by someone.
  made_by text NOT NULL CHECK (made_by IN ('ai', 'person')),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (piece_id, version)
);
SELECT app.enable_tenant_isolation('studio.piece_versions');
GRANT SELECT, INSERT ON studio.piece_versions TO whinmkt_app;

-- Down Migration
DROP TABLE studio.piece_versions;
DROP TABLE studio.pieces;
DROP SCHEMA studio;
