-- Up Migration

-- M06-02: the email builder. A block-built email keeps its block document in the version's body
-- (body.blocks, schema whin.email-blocks v1) and, next to it, the HTML rendered from it when it was
-- saved ({{variables}} left for the sender to fill in). Like the body, it never changes after the
-- save. Library images used by a template show in the asset's "Used in" (so they cannot be
-- deleted while a version uses them).

ALTER TABLE content.item_versions ADD COLUMN html text CHECK (html IS NULL OR length(html) <= 1000000);

CREATE OR REPLACE FUNCTION content.refuse_version_content_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Content versions are append-only: they cannot be deleted.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.version IS DISTINCT FROM OLD.version OR NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.warnings IS DISTINCT FROM OLD.warnings OR NEW.note IS DISTINCT FROM OLD.note OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     -- M05-05: the AI draft marker is part of the version.
     OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id OR NEW.ai_draft IS DISTINCT FROM OLD.ai_draft
     -- M06-02: the rendered email is part of the version.
     OR NEW.html IS DISTINCT FROM OLD.html THEN
    RAISE EXCEPTION 'Content versions are append-only: save a new version instead.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- An approved or rejected version is final.
  IF OLD.status IN ('approved', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'An approved or rejected version keeps its status.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- M05-05: the decision on an AI draft is taken once.
  IF OLD.ai_review IS NOT NULL AND NEW.ai_review IS DISTINCT FROM OLD.ai_review THEN
    RAISE EXCEPTION 'The decision on an AI draft is taken once.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE content.asset_usages DROP CONSTRAINT asset_usages_used_by_type_check;
ALTER TABLE content.asset_usages ADD CONSTRAINT asset_usages_used_by_type_check CHECK (used_by_type IN ('brand_kit', 'campaign', 'template'));

-- Down Migration

DELETE FROM content.asset_usages WHERE used_by_type = 'template';
ALTER TABLE content.asset_usages DROP CONSTRAINT asset_usages_used_by_type_check;
ALTER TABLE content.asset_usages ADD CONSTRAINT asset_usages_used_by_type_check CHECK (used_by_type IN ('brand_kit', 'campaign'));
CREATE OR REPLACE FUNCTION content.refuse_version_content_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Content versions are append-only: they cannot be deleted.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.version IS DISTINCT FROM OLD.version OR NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.warnings IS DISTINCT FROM OLD.warnings OR NEW.note IS DISTINCT FROM OLD.note OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     -- M05-05: the AI draft marker is part of the version.
     OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id OR NEW.ai_draft IS DISTINCT FROM OLD.ai_draft THEN
    RAISE EXCEPTION 'Content versions are append-only: save a new version instead.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- An approved or rejected version is final.
  IF OLD.status IN ('approved', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'An approved or rejected version keeps its status.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- M05-05: the decision on an AI draft is taken once.
  IF OLD.ai_review IS NOT NULL AND NEW.ai_review IS DISTINCT FROM OLD.ai_review THEN
    RAISE EXCEPTION 'The decision on an AI draft is taken once.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
ALTER TABLE content.item_versions DROP COLUMN html;
