-- Up Migration

-- M19-02 fix round 1: an idempotency key is unique per company, not across the whole site (two
-- companies may use the same key). Site-wide jobs (tenant_id NULL) share one key space: NULLS NOT
-- DISTINCT. Jobs without a key are left out of the index.
ALTER TABLE platform.jobs DROP CONSTRAINT jobs_idempotency_key_key;
CREATE UNIQUE INDEX jobs_idempotency_idx ON platform.jobs (tenant_id, idempotency_key) NULLS NOT DISTINCT
  WHERE idempotency_key IS NOT NULL;

-- Down Migration
-- (Fails if two companies now hold the same key; remove those jobs first.)
DROP INDEX platform.jobs_idempotency_idx;
ALTER TABLE platform.jobs ADD CONSTRAINT jobs_idempotency_key_key UNIQUE (idempotency_key);
