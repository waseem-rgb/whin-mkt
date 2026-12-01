-- Up Migration

-- M01-06: static lists and dynamic segments. One table for both (kind), so "member of another
-- list or segment" is one reference. Segment membership is kept in a table and refreshed from a
-- small change queue the database fills itself (triggers), so every way a contact, consent or
-- event changes (screens, imports, merges, erasure, CRM pulls, STOP keywords) refreshes segments.
CREATE SCHEMA segments;
GRANT USAGE ON SCHEMA segments TO whinmkt_app;

CREATE TABLE segments.segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('list', 'segment')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text CHECK (length(description) <= 500),
  -- Optional: a brand's segment (only that brand's contacts). Agency members see only their brands'.
  brand_id uuid REFERENCES tenant.brands (id),
  -- Dynamic segments: the rule document (docs/integrations/segments.md, version 1). Lists: null.
  rules jsonb CHECK (rules IS NULL OR jsonb_typeof(rules) = 'object'),
  -- The purposes a member must currently have given consent for (default on).
  marketable_for text[] NOT NULL DEFAULT '{email}' CHECK (marketable_for <@ ARRAY['email', 'whatsapp', 'sms', 'calls', 'profiling']),
  -- Owner only, recorded in the audit log: service messages may include people without consent.
  include_non_consented boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  member_count integer NOT NULL DEFAULT 0,
  excluded_count integer NOT NULL DEFAULT 0,
  refreshed_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'segment') = (rules IS NOT NULL))
);
SELECT app.enable_tenant_isolation('segments.segments');
CREATE UNIQUE INDEX segments_name_unique ON segments.segments (tenant_id, kind, lower(name)) WHERE status = 'active';
GRANT SELECT, INSERT, UPDATE ON segments.segments TO whinmkt_app;

-- Static list membership (added and removed by hand, from a selection or an import).
CREATE TABLE segments.list_members (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  list_id uuid NOT NULL REFERENCES segments.segments (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  added_at timestamptz NOT NULL DEFAULT now(),
  added_by uuid,
  PRIMARY KEY (list_id, contact_id)
);
SELECT app.enable_tenant_isolation('segments.list_members');
CREATE INDEX list_members_contact_idx ON segments.list_members (contact_id);
GRANT SELECT, INSERT, DELETE ON segments.list_members TO whinmkt_app;

-- Dynamic segment membership: who matches now (rules, not erased or archived, consent).
CREATE TABLE segments.memberships (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  segment_id uuid NOT NULL REFERENCES segments.segments (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (segment_id, contact_id)
);
SELECT app.enable_tenant_isolation('segments.memberships');
CREATE INDEX memberships_contact_idx ON segments.memberships (contact_id);
GRANT SELECT, INSERT, DELETE ON segments.memberships TO whinmkt_app;

-- The change queue: contacts whose segments must be checked again. Filled by the triggers below in
-- the same transaction as the change; processed in-process shortly after commit (SegmentsService).
CREATE TABLE segments.changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('segments.changes');
CREATE INDEX changes_tenant_idx ON segments.changes (tenant_id, id);
-- UPDATE only for the processor's FOR UPDATE SKIP LOCKED (rows are never changed).
GRANT SELECT, INSERT, UPDATE, DELETE ON segments.changes TO whinmkt_app;

CREATE FUNCTION segments.queue_contact() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'contacts' THEN
    INSERT INTO segments.changes (tenant_id, contact_id) VALUES (NEW.tenant_id, NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO segments.changes (tenant_id, contact_id) VALUES (OLD.tenant_id, OLD.contact_id);
    RETURN OLD;
  ELSE
    INSERT INTO segments.changes (tenant_id, contact_id) VALUES (NEW.tenant_id, NEW.contact_id);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER contacts_queue_segments AFTER INSERT OR UPDATE ON contacts.contacts
  FOR EACH ROW EXECUTE FUNCTION segments.queue_contact();
CREATE TRIGGER consent_queue_segments AFTER INSERT ON contacts.consent_records
  FOR EACH ROW EXECUTE FUNCTION segments.queue_contact();
-- Our own "joined / left segment" timeline events never queue (no loops).
CREATE TRIGGER events_queue_segments AFTER INSERT OR UPDATE OF contact_id ON contacts.events
  FOR EACH ROW WHEN (NEW.type NOT IN ('segment_joined', 'segment_left')) EXECUTE FUNCTION segments.queue_contact();
CREATE TRIGGER list_members_queue_segments AFTER INSERT OR DELETE ON segments.list_members
  FOR EACH ROW EXECUTE FUNCTION segments.queue_contact();

-- The processor runs for each company with queued changes. Only company ids leave this function.
CREATE FUNCTION segments.companies_with_changes() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, segments AS $$
  SELECT DISTINCT tenant_id FROM segments.changes
$$;
REVOKE ALL ON FUNCTION segments.companies_with_changes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION segments.companies_with_changes() TO whinmkt_app;

-- The safety recompute runs for each company with active segments.
CREATE FUNCTION segments.companies_with_segments() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, segments AS $$
  SELECT DISTINCT tenant_id FROM segments.segments WHERE kind = 'segment' AND status = 'active'
$$;
REVOKE ALL ON FUNCTION segments.companies_with_segments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION segments.companies_with_segments() TO whinmkt_app;

-- Indexes the rule compiler relies on (count preview < 2 s at 100k contacts).
CREATE INDEX events_segment_idx ON contacts.events (contact_id, type, occurred_at);
CREATE INDEX contacts_active_idx ON contacts.contacts (tenant_id, created_at) WHERE status = 'active' AND erased_at IS NULL;
CREATE INDEX consent_records_contact_purpose_idx ON contacts.consent_records (contact_id, purpose, occurred_at DESC, seq DESC);

-- Down Migration

DROP INDEX contacts.consent_records_contact_purpose_idx;
DROP INDEX contacts.contacts_active_idx;
DROP INDEX contacts.events_segment_idx;
DROP TRIGGER list_members_queue_segments ON segments.list_members;
DROP TRIGGER events_queue_segments ON contacts.events;
DROP TRIGGER consent_queue_segments ON contacts.consent_records;
DROP TRIGGER contacts_queue_segments ON contacts.contacts;
DROP SCHEMA segments CASCADE;
