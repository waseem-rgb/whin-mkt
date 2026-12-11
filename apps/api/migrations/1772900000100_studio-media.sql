-- Up Migration

-- M23-03/04/05 AI Content Studio 2: studio media — images (generated, edited, resized to the ad
-- formats), short videos and voice-overs. Stored per company in the database (never a file path
-- or a public link), each file's type checked by its first bytes, at most 10 MB a file. Media made
-- or changed by AI carry the AI mark (`ai`). Tenant isolation on both tables.

CREATE TABLE studio.media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'voice')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- Images are ready at once; videos (M23-04) go queued → rendering → ready | failed.
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('queued', 'rendering', 'ready', 'failed', 'archived')),
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 40),
  model text NOT NULL DEFAULT '' CHECK (length(model) <= 80),
  -- true: generated or changed by AI (the visible AI-generated mark is burned into every file).
  ai boolean NOT NULL,
  -- What was asked: prompt, style, aspect, overlay, logo, edits, script, voice… (no personal data).
  spec jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(spec) = 'object' AND length(spec::text) <= 20000),
  -- The brand checker: {status: pass|warn|block, reasons, colourShare, contrast, aiMark}.
  checks jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(checks) = 'object' AND length(checks::text) <= 20000),
  parent_id uuid REFERENCES studio.media (id),
  piece_id uuid REFERENCES studio.pieces (id),
  asset_id uuid REFERENCES content.assets (id),
  width integer CHECK (width IS NULL OR width BETWEEN 1 AND 10000),
  height integer CHECK (height IS NULL OR height BETWEEN 1 AND 10000),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 600000),
  cost numeric(12, 4) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  error text CHECK (error IS NULL OR length(error) <= 200),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_list_idx ON studio.media (tenant_id, kind, status, created_at DESC);
SELECT app.enable_tenant_isolation('studio.media');
GRANT SELECT, INSERT, UPDATE ON studio.media TO whinmkt_app;

CREATE TABLE studio.media_files (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  media_id uuid NOT NULL REFERENCES studio.media (id),
  -- base: the picture before the overlay, logo and mark (never downloadable); original: what the
  -- person sees and downloads; an ad format key; poster (a video's first frame).
  variant text NOT NULL CHECK (variant ~ '^[a-z0-9_]{1,40}$'),
  content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'audio/wav', 'audio/mpeg')),
  width integer,
  height integer,
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (media_id, variant)
);
SELECT app.enable_tenant_isolation('studio.media_files');
GRANT SELECT, INSERT, UPDATE ON studio.media_files TO whinmkt_app;

-- Down Migration
DROP TABLE studio.media_files;
DROP TABLE studio.media;
