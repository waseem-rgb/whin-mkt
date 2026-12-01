-- Up Migration

-- M03 system test fixes.

-- CW5: an approved or superseded plan version is locked in the database too, not only in the app.
-- The exact rule:
--   * planning.plan_versions: a row whose status is 'approved' or 'superseded' may not be updated,
--     except the one transition the app needs: 'approved' -> 'superseded' (a change request was
--     approved), with every other column unchanged.
--   * planning.budget_lines and planning.goals: a row of a version whose status is 'approved' or
--     'superseded' may not be updated at all (a change request copies them into a new version).
-- Applies to every role (whinmkt_app and the admin connection alike).
CREATE FUNCTION planning.refuse_locked_version_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('approved', 'superseded') THEN
    IF OLD.status = 'approved' AND NEW.status = 'superseded'
       AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'plan version % is locked (%)', OLD.id, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER plan_versions_locked BEFORE UPDATE ON planning.plan_versions
  FOR EACH ROW EXECUTE FUNCTION planning.refuse_locked_version_update();

CREATE FUNCTION planning.refuse_locked_content_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM planning.plan_versions v WHERE v.id = OLD.version_id AND v.status IN ('approved', 'superseded')) THEN
    RAISE EXCEPTION 'plan version % is locked', OLD.version_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER budget_lines_locked BEFORE UPDATE ON planning.budget_lines
  FOR EACH ROW EXECUTE FUNCTION planning.refuse_locked_content_update();
CREATE TRIGGER goals_locked BEFORE UPDATE ON planning.goals
  FOR EACH ROW EXECUTE FUNCTION planning.refuse_locked_content_update();

-- CW2: a new slot's WHIN-Finance cost centre code (mkt-<last 8 hex of plan>-<last 8 hex of slot>)
-- is unique in the company: a new slot whose code is already taken gets another id.
CREATE OR REPLACE FUNCTION planning.budget_line_slot() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  plan uuid;
BEGIN
  IF NEW.slot_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  NEW.slot_id := NEW.id;
  SELECT plan_id INTO plan FROM planning.plan_versions WHERE id = NEW.version_id;
  WHILE EXISTS (
    SELECT 1 FROM planning.budget_lines l JOIN planning.plan_versions v ON v.id = l.version_id
     WHERE l.tenant_id = NEW.tenant_id AND l.slot_id <> NEW.slot_id
       AND right(replace(v.plan_id::text, '-', ''), 8) = right(replace(plan::text, '-', ''), 8)
       AND right(replace(l.slot_id::text, '-', ''), 8) = right(replace(NEW.slot_id::text, '-', ''), 8)
  ) LOOP
    NEW.slot_id := gen_random_uuid();
  END LOOP;
  RETURN NEW;
END
$$;

-- CW4: which source an alert's figures came from, and why it was resolved, so a spend source
-- switch and switch back keeps the alert (and its acknowledgement) instead of raising a new one.
ALTER TABLE planning.pacing_alerts ADD COLUMN source text;
ALTER TABLE planning.pacing_alerts ADD COLUMN resolved_reason text CHECK (resolved_reason IN ('back_on_pace', 'source_switch'));

-- Down Migration

ALTER TABLE planning.pacing_alerts DROP COLUMN resolved_reason;
ALTER TABLE planning.pacing_alerts DROP COLUMN source;
CREATE OR REPLACE FUNCTION planning.budget_line_slot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.slot_id := coalesce(NEW.slot_id, NEW.id);
  RETURN NEW;
END
$$;
DROP TRIGGER goals_locked ON planning.goals;
DROP TRIGGER budget_lines_locked ON planning.budget_lines;
DROP FUNCTION planning.refuse_locked_content_update();
DROP TRIGGER plan_versions_locked ON planning.plan_versions;
DROP FUNCTION planning.refuse_locked_version_update();
