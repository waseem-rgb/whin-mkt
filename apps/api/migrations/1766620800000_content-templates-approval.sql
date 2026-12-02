-- Up Migration

-- M05-03 templates and M05-04 the content approval workflow. A template is a "content item" (kind
-- 'template'); M05-05 drafts and the later email / landing page builders add their own kinds and
-- reuse the same versions, statuses, comments and approval. Company-owned: row-level security per
-- company everywhere.

-- ------------------------------------------------------------------ M05-04 company setting
-- "Only approved content can be scheduled" (default ON: no row = ON).
CREATE TABLE content.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  approved_only boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('content.settings');
GRANT SELECT, INSERT, UPDATE ON content.settings TO whinmkt_app;

-- ------------------------------------------------------------------ M05-03 content items
CREATE TABLE content.items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL DEFAULT 'template' CHECK (kind IN ('template')),
  -- Every item belongs to a brand (its kit renders it; Agency members see only their brands').
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms', 'push', 'social', 'landing_page')),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  category text NOT NULL DEFAULT 'promotional' CHECK (category IN ('promotional', 'transactional', 'service')),
  -- The country pack's holiday or season id ("diwali", "ramadan"…), or a product season ("summer").
  season text CHECK (season ~ '^[a-z0-9-]{1,40}$'),
  -- The read-only starter it was duplicated from, or the template it was copied from.
  starter_key text CHECK (starter_key ~ '^[a-z0-9-]{1,80}$'),
  copied_from uuid REFERENCES content.items (id),
  archived_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX items_list_idx ON content.items (tenant_id, kind, channel, language);
SELECT app.enable_tenant_isolation('content.items');
GRANT SELECT, INSERT, UPDATE ON content.items TO whinmkt_app;

-- Every save is a new version. The content of a version never changes (append-only); only its
-- approval status moves: Draft → Awaiting approval → Approved or Rejected (or back to Draft when
-- sent back or withdrawn). Editing an approved item saves a new Draft version; the approved one
-- stays usable.
CREATE TABLE content.item_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  item_id uuid NOT NULL REFERENCES content.items (id),
  version integer NOT NULL CHECK (version >= 1),
  -- The channel's fields (template-rules.ts), with {{variables}} from the fixed registry.
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  -- The content checks' warnings when it was saved (blocks are never saved).
  warnings jsonb NOT NULL DEFAULT '[]',
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'rejected')),
  submitted_by uuid,
  submitted_by_name text,
  submitted_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_reason text CHECK (length(decision_reason) <= 2000),
  inbox_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, item_id, version)
);
CREATE INDEX item_versions_request_idx ON content.item_versions (inbox_request_id) WHERE inbox_request_id IS NOT NULL;
SELECT app.enable_tenant_isolation('content.item_versions');
GRANT SELECT, INSERT ON content.item_versions TO whinmkt_app;
GRANT UPDATE (status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, decision_reason, inbox_request_id) ON content.item_versions TO whinmkt_app;

CREATE FUNCTION content.refuse_version_content_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Content versions are append-only: they cannot be deleted.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.version IS DISTINCT FROM OLD.version OR NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.warnings IS DISTINCT FROM OLD.warnings OR NEW.note IS DISTINCT FROM OLD.note OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Content versions are append-only: save a new version instead.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- An approved or rejected version is final.
  IF OLD.status IN ('approved', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'An approved or rejected version keeps its status.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER item_versions_append_only BEFORE UPDATE OR DELETE ON content.item_versions
  FOR EACH ROW EXECUTE FUNCTION content.refuse_version_content_change();

-- ------------------------------------------------------------------ M05-04 comments
-- Threaded per version (a reply names its parent). The author may change the text for 5 minutes;
-- after that it is fixed (the trigger checks it too). Never deleted.
CREATE TABLE content.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  item_id uuid NOT NULL REFERENCES content.items (id),
  version integer NOT NULL CHECK (version >= 1),
  parent_id uuid REFERENCES content.comments (id),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  author_id uuid NOT NULL,
  author_name text NOT NULL DEFAULT '',
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz
);
CREATE INDEX comments_item_idx ON content.comments (tenant_id, item_id, version, created_at);
SELECT app.enable_tenant_isolation('content.comments');
GRANT SELECT, INSERT ON content.comments TO whinmkt_app;
GRANT UPDATE (body, edited_at) ON content.comments TO whinmkt_app;

CREATE FUNCTION content.refuse_late_comment_edit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only a comment''s text can change.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF now() - OLD.created_at > interval '5 minutes' THEN
    RAISE EXCEPTION 'A comment can be changed for 5 minutes only.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER comments_edit_window BEFORE UPDATE ON content.comments
  FOR EACH ROW EXECUTE FUNCTION content.refuse_late_comment_edit();

-- ------------------------------------------------------------------ M05-04 where content is used
-- A campaign activity or an A/B test variant uses one version of a template. When the company's
-- "only approved content" setting is on, scheduling and submitting need that version Approved.
CREATE TABLE content.template_usages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  item_id uuid NOT NULL REFERENCES content.items (id),
  version integer NOT NULL CHECK (version >= 1),
  used_by_type text NOT NULL CHECK (used_by_type IN ('activity', 'ab_variant')),
  used_by_id uuid NOT NULL,
  -- ab_variant: the variant's label (A–D); activity: ''.
  variant text NOT NULL DEFAULT '' CHECK (variant IN ('', 'A', 'B', 'C', 'D')),
  campaign_id uuid NOT NULL REFERENCES campaigns.campaigns (id),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, used_by_type, used_by_id, variant)
);
CREATE INDEX template_usages_item_idx ON content.template_usages (tenant_id, item_id);
CREATE INDEX template_usages_campaign_idx ON content.template_usages (tenant_id, campaign_id);
SELECT app.enable_tenant_isolation('content.template_usages');
GRANT SELECT, INSERT, UPDATE, DELETE ON content.template_usages TO whinmkt_app;

-- Down Migration

DROP TABLE content.template_usages;
DROP TABLE content.comments;
DROP FUNCTION content.refuse_late_comment_edit();
DROP TABLE content.item_versions;
DROP FUNCTION content.refuse_version_content_change();
DROP TABLE content.items;
DROP TABLE content.settings;
