-- M28 review fix (M28-06, WD-406): offline sales of a person without profiling consent are kept as
-- "no consent" (counted in the upload's totals only, nothing written to their timeline), and erasure
-- keeps the order counted once but without the person or the hashes of their email and phone.

-- Up Migration
ALTER TABLE attribution.offline_uploads ADD COLUMN no_consent integer NOT NULL DEFAULT 0 CHECK (no_consent >= 0);

ALTER TABLE attribution.offline_conversions DROP CONSTRAINT offline_conversions_status_check;
ALTER TABLE attribution.offline_conversions DROP CONSTRAINT offline_conversions_check;
ALTER TABLE attribution.offline_conversions DROP CONSTRAINT offline_conversions_check1;
ALTER TABLE attribution.offline_conversions
  ADD CONSTRAINT offline_conversions_status_check CHECK (status IN ('matched', 'unmatched', 'no_consent', 'erased')),
  ADD CONSTRAINT offline_conversions_identifier_check CHECK (status = 'erased' OR email_hash IS NOT NULL OR phone_hash IS NOT NULL),
  ADD CONSTRAINT offline_conversions_erased_check CHECK (status <> 'erased' OR (email_hash IS NULL AND phone_hash IS NULL AND contact_id IS NULL)),
  ADD CONSTRAINT offline_conversions_person_check CHECK ((status IN ('matched', 'no_consent')) = (contact_id IS NOT NULL));

-- Down Migration
DELETE FROM attribution.offline_conversions WHERE status = 'erased';
UPDATE attribution.offline_conversions SET status = 'matched' WHERE status = 'no_consent';
ALTER TABLE attribution.offline_conversions
  DROP CONSTRAINT offline_conversions_person_check,
  DROP CONSTRAINT offline_conversions_erased_check,
  DROP CONSTRAINT offline_conversions_identifier_check,
  DROP CONSTRAINT offline_conversions_status_check;
ALTER TABLE attribution.offline_conversions
  ADD CONSTRAINT offline_conversions_status_check CHECK (status IN ('matched', 'unmatched')),
  ADD CONSTRAINT offline_conversions_check CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL),
  ADD CONSTRAINT offline_conversions_check1 CHECK ((status = 'matched') = (contact_id IS NOT NULL));
ALTER TABLE attribution.offline_uploads DROP COLUMN no_consent;
