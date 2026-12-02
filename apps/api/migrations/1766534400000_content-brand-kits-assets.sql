-- Up Migration

-- M05-01, M05-02: brand kits and the asset library. Company-owned: row-level security per company
-- everywhere. Files are kept in the database (bytea), like spend receipts: there is no file path
-- anywhere, so nothing can be read or written outside the company's own rows (no path traversal).
CREATE SCHEMA content;
GRANT USAGE ON SCHEMA content TO whinmkt_app;

CREATE FUNCTION content.refuse_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Brand kit history is append-only: versions cannot be changed or deleted.'
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;

-- ------------------------------------------------------------------ M05-02 folders
-- Nested folders. A folder never sits inside itself or one of its own sub-folders (checked by the
-- API and by the trigger below).
CREATE TABLE content.folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  parent_id uuid REFERENCES content.folders (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS DISTINCT FROM id)
);
-- Two folders in the same place never share a name (ignoring case).
CREATE UNIQUE INDEX folders_name_unique ON content.folders (tenant_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
SELECT app.enable_tenant_isolation('content.folders');
GRANT SELECT, INSERT, UPDATE, DELETE ON content.folders TO whinmkt_app;

CREATE FUNCTION content.refuse_folder_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cursor_id uuid := NEW.parent_id;
  depth int := 0;
BEGIN
  WHILE cursor_id IS NOT NULL LOOP
    IF cursor_id = NEW.id THEN
      RAISE EXCEPTION 'A folder cannot be moved into itself or one of its sub-folders.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    depth := depth + 1;
    IF depth > 50 THEN
      RAISE EXCEPTION 'Folders are nested too deep.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    SELECT parent_id INTO cursor_id FROM content.folders WHERE id = cursor_id;
  END LOOP;
  RETURN NEW;
END
$$;
CREATE TRIGGER folders_no_cycle BEFORE INSERT OR UPDATE OF parent_id ON content.folders
  FOR EACH ROW EXECUTE FUNCTION content.refuse_folder_cycle();

-- ------------------------------------------------------------------ M05-02 assets
CREATE TABLE content.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- null: a company-wide asset (Agency members never see those).
  brand_id uuid REFERENCES tenant.brands (id),
  folder_id uuid REFERENCES content.folders (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf', 'video/mp4')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  width integer,
  height integer,
  -- Up to 6 "#rrggbb" colours (images only): shown, and sent to the AI as safe metadata.
  colours text[] NOT NULL DEFAULT '{}',
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  -- { "en": "...", "ar": "...", "hi": "..." }: text for screen readers and email clients.
  alt_text jsonb NOT NULL DEFAULT '{}',
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_folder_idx ON content.assets (tenant_id, folder_id);
CREATE INDEX assets_tags_idx ON content.assets USING gin (tags);
SELECT app.enable_tenant_isolation('content.assets');
-- DELETE: an asset nobody uses may be deleted (one that is used can only be archived).
GRANT SELECT, INSERT, UPDATE, DELETE ON content.assets TO whinmkt_app;

-- The stored files of an asset: "original" (full size, metadata removed) and one rendition per
-- channel preset. Never a file path.
CREATE TABLE content.asset_files (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  asset_id uuid NOT NULL REFERENCES content.assets (id) ON DELETE CASCADE,
  variant text NOT NULL CHECK (variant ~ '^[a-z][a-z0-9_]{0,31}$'),
  content_type text NOT NULL,
  width integer,
  height integer,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, variant)
);
SELECT app.enable_tenant_isolation('content.asset_files');
GRANT SELECT, INSERT, DELETE ON content.asset_files TO whinmkt_app;

-- Where each asset is used ("Used in"): a brand kit's logo, a campaign's assets. An asset with any
-- row here cannot be deleted.
CREATE TABLE content.asset_usages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  asset_id uuid NOT NULL REFERENCES content.assets (id),
  used_by_type text NOT NULL CHECK (used_by_type IN ('brand_kit', 'campaign')),
  used_by_id uuid NOT NULL,
  -- brand_kit: logo_light, logo_dark or logo_icon; campaign: "asset".
  slot text NOT NULL CHECK (slot ~ '^[a-z_]{1,32}$'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, asset_id, used_by_type, used_by_id, slot)
);
CREATE INDEX asset_usages_user_idx ON content.asset_usages (tenant_id, used_by_type, used_by_id);
SELECT app.enable_tenant_isolation('content.asset_usages');
GRANT SELECT, INSERT, DELETE ON content.asset_usages TO whinmkt_app;

-- ------------------------------------------------------------------ M05-01 brand kits
-- Every save is a new version; versions are never changed or deleted (append-only). The brand's
-- kit is its highest version. Restoring an old version saves a copy of it as a new version.
CREATE TABLE content.brand_kit_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  version integer NOT NULL CHECK (version >= 1),
  -- logos, colours, fonts, footers (see brand-kit-rules.ts).
  kit jsonb NOT NULL,
  -- Colour pairs below WCAG AA that the person kept anyway: [{ pair, ratio, reason }].
  contrast_kept jsonb NOT NULL DEFAULT '[]',
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  restored_from integer,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, version)
);
SELECT app.enable_tenant_isolation('content.brand_kit_versions');
GRANT SELECT, INSERT ON content.brand_kit_versions TO whinmkt_app;
CREATE TRIGGER brand_kit_versions_append_only BEFORE UPDATE OR DELETE ON content.brand_kit_versions
  FOR EACH ROW EXECUTE FUNCTION content.refuse_changes();

-- Down Migration

DROP SCHEMA content CASCADE;
