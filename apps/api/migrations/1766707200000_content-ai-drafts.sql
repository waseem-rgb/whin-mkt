-- Up Migration

-- M05-05: the Content agent's drafts. A draft is saved as a template version in Draft status (the
-- column default; never Approved, never submitted) with an "AI draft" marker: the agent run that
-- wrote it (its run log) and what the person sees in the AI chip (confidence, reasons, the fixes
-- made in code, the brief). Like the body, the marker never changes after the save; only the
-- person's decision on the AI chip (accepted or dismissed) is set later.

ALTER TABLE content.item_versions
  ADD COLUMN ai_run_id uuid,
  ADD COLUMN ai_draft jsonb CHECK (ai_draft IS NULL OR jsonb_typeof(ai_draft) = 'object'),
  ADD COLUMN ai_review text CHECK (ai_review IN ('accepted', 'dismissed')),
  ADD CONSTRAINT item_versions_ai_marker CHECK ((ai_run_id IS NULL) = (ai_draft IS NULL)),
  ADD CONSTRAINT item_versions_ai_review_needs_marker CHECK (ai_review IS NULL OR ai_run_id IS NOT NULL);

GRANT UPDATE (ai_review) ON content.item_versions TO whinmkt_app;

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

-- Down Migration

CREATE OR REPLACE FUNCTION content.refuse_version_content_change() RETURNS trigger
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
  IF OLD.status IN ('approved', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'An approved or rejected version keeps its status.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE UPDATE (ai_review) ON content.item_versions FROM whinmkt_app;
ALTER TABLE content.item_versions DROP COLUMN ai_review, DROP COLUMN ai_draft, DROP COLUMN ai_run_id;
