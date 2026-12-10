-- Up Migration

-- M18-06 / M18-07 (WD-234): the lead quality check. Each lead keeps its grade (A–D), score, the
-- checks with their reasons and when they ran; a doubtful lead waits for a person (review), who
-- marks it fine or junk. The address a public answer came from is kept only as a hash (sha256 of
-- the company and the address), to count many leads from one address.
ALTER TABLE pipeline.records
  ADD COLUMN quality_grade char(1) CHECK (quality_grade IN ('A', 'B', 'C', 'D')),
  ADD COLUMN quality_score smallint CHECK (quality_score BETWEEN 0 AND 100),
  ADD COLUMN quality_checks jsonb CHECK (quality_checks IS NULL OR (jsonb_typeof(quality_checks) = 'array' AND length(quality_checks::text) <= 4000)),
  ADD COLUMN quality_checked_at timestamptz,
  ADD COLUMN ip_hash text CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN quality_review text CHECK (quality_review IN ('pending', 'approved', 'junk')),
  ADD COLUMN quality_reviewed_by_name text CHECK (length(quality_reviewed_by_name) <= 200),
  ADD COLUMN quality_reviewed_at timestamptz;
CREATE INDEX records_ip_hash_idx ON pipeline.records (tenant_id, ip_hash, created_at) WHERE ip_hash IS NOT NULL;
CREATE INDEX records_quality_review_idx ON pipeline.records (tenant_id, created_at DESC) WHERE quality_review = 'pending';

-- Down Migration
DROP INDEX pipeline.records_quality_review_idx;
DROP INDEX pipeline.records_ip_hash_idx;
ALTER TABLE pipeline.records DROP COLUMN quality_grade, DROP COLUMN quality_score, DROP COLUMN quality_checks, DROP COLUMN quality_checked_at, DROP COLUMN ip_hash,
  DROP COLUMN quality_review, DROP COLUMN quality_reviewed_by_name, DROP COLUMN quality_reviewed_at;
