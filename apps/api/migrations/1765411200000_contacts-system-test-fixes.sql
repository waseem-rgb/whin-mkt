-- Up Migration

-- M01 system test fixes (docs/reviews/M01-system-test/report.md).

-- ------------------------------------------------------------------ MF-1: brands of the same company only
-- A row may name only brands of its own company. Checked by the database, so no seed, script or
-- future code path can give a contact (or segment, import, preference link) another company's brand.
-- TG_ARGV[0] is the column: a uuid[] (contacts.brand_ids) or a single uuid (brand_id).
CREATE FUNCTION tenant.refuse_foreign_brands() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  value jsonb := to_jsonb(NEW) -> TG_ARGV[0];
  ids uuid[];
  found integer;
BEGIN
  IF value IS NULL OR value = 'null'::jsonb THEN RETURN NEW; END IF;
  IF jsonb_typeof(value) = 'array' THEN
    ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(value) AS x);
  ELSE
    ids := ARRAY[(value #>> '{}')::uuid];
  END IF;
  IF cardinality(ids) = 0 THEN RETURN NEW; END IF;
  SELECT count(*) INTO found FROM tenant.brands b WHERE b.id = ANY(ids) AND b.tenant_id = NEW.tenant_id;
  IF found <> cardinality(ids) THEN
    RAISE EXCEPTION 'A brand of another company was named (%.%).', TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER contacts_own_brands BEFORE INSERT OR UPDATE OF brand_ids ON contacts.contacts
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_foreign_brands('brand_ids');
CREATE TRIGGER segments_own_brand BEFORE INSERT OR UPDATE OF brand_id ON segments.segments
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_foreign_brands('brand_id');
CREATE TRIGGER imports_own_brand BEFORE INSERT OR UPDATE OF brand_id ON contacts.imports
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_foreign_brands('brand_id');
CREATE TRIGGER preference_tokens_own_brand BEFORE INSERT OR UPDATE OF brand_id ON contacts.preference_tokens
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_foreign_brands('brand_id');

-- ------------------------------------------------------------------ MF-2: no consent in the future
-- A consent record may not claim to have happened after it was recorded (a minute of clock
-- difference allowed): an import's or a person's "given" can never outrank a later withdrawal.
ALTER TABLE contacts.consent_records
  ADD CONSTRAINT consent_records_not_in_future CHECK (occurred_at <= recorded_at + interval '1 minute') NOT VALID;
DO $$
BEGIN
  ALTER TABLE contacts.consent_records VALIDATE CONSTRAINT consent_records_not_in_future;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Older consent records dated after they were recorded exist: run pnpm db:reset. New records are checked.';
END
$$;

-- ------------------------------------------------------------------ MF-4: requests from the preference page are confirmed first
-- "Delete my data" / "Request my data" from a preference link: the person confirms by a single-use
-- link emailed to the address on file (24 hours; only a keyed hash is stored). With no email on
-- file, staff check the identity. The response clock starts at confirmation (due_on is empty before).
ALTER TABLE privacy.requests DROP CONSTRAINT requests_status_check;
ALTER TABLE privacy.requests ADD CONSTRAINT requests_status_check
  CHECK (status IN ('awaiting_confirmation', 'needs_identity_check', 'new', 'in_progress', 'completed', 'rejected'));
ALTER TABLE privacy.requests ALTER COLUMN due_on DROP NOT NULL;
ALTER TABLE privacy.requests ADD COLUMN confirm_hash text CHECK (confirm_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE privacy.requests ADD COLUMN confirm_expires_at timestamptz;
ALTER TABLE privacy.requests ADD COLUMN confirmed_at timestamptz;
ALTER TABLE privacy.requests ADD CONSTRAINT requests_due_once_confirmed
  CHECK (due_on IS NOT NULL OR status IN ('awaiting_confirmation', 'needs_identity_check', 'rejected'));
CREATE INDEX requests_open_by_contact_idx ON privacy.requests (tenant_id, contact_id, type)
  WHERE status IN ('awaiting_confirmation', 'needs_identity_check', 'new', 'in_progress');

-- ------------------------------------------------------------------ CAN-WAIT 5: drafts do not keep personal data
-- Draft imports hold the uploaded rows; after 7 days they are discarded and the rows cleared.
-- Runs for every company from the API's hourly job; only a count leaves this function.
CREATE FUNCTION contacts.purge_old_import_drafts() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, contacts AS $$
  WITH purged AS (
    UPDATE contacts.imports SET status = 'discarded', rows = NULL, updated_at = now()
     WHERE status = 'draft' AND created_at < now() - interval '7 days' RETURNING 1
  )
  SELECT count(*)::integer FROM purged
$$;
REVOKE ALL ON FUNCTION contacts.purge_old_import_drafts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION contacts.purge_old_import_drafts() TO whinmkt_app;

-- Down Migration

DROP FUNCTION contacts.purge_old_import_drafts();
DROP INDEX privacy.requests_open_by_contact_idx;
ALTER TABLE privacy.requests DROP CONSTRAINT requests_due_once_confirmed;
ALTER TABLE privacy.requests DROP COLUMN confirmed_at;
ALTER TABLE privacy.requests DROP COLUMN confirm_expires_at;
ALTER TABLE privacy.requests DROP COLUMN confirm_hash;
ALTER TABLE privacy.requests ALTER COLUMN due_on SET NOT NULL;
ALTER TABLE privacy.requests DROP CONSTRAINT requests_status_check;
ALTER TABLE privacy.requests ADD CONSTRAINT requests_status_check CHECK (status IN ('new', 'in_progress', 'completed', 'rejected'));
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_not_in_future;
DROP TRIGGER preference_tokens_own_brand ON contacts.preference_tokens;
DROP TRIGGER imports_own_brand ON contacts.imports;
DROP TRIGGER segments_own_brand ON segments.segments;
DROP TRIGGER contacts_own_brands ON contacts.contacts;
DROP FUNCTION tenant.refuse_foreign_brands();
