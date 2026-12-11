-- Up Migration

-- M25 fix round 1 (review issue 6): a notice addressed to one person. Scheduled AI reports raise
-- one "report ready" notice per recipient, and anomaly alerts one notice per person allowed to see
-- the alert, instead of one notice for everyone who may decide requests. Only the addressed person
-- sees it in the Inbox and may acknowledge it (InboxService, inbox-rules.ts). Existing requests
-- keep recipient_id NULL and behave as before.
ALTER TABLE inbox.requests ADD COLUMN recipient_id uuid;
ALTER TABLE inbox.requests ADD CONSTRAINT requests_recipient_notice CHECK (recipient_id IS NULL OR (audience_size IS NULL AND spend IS NULL));
CREATE INDEX requests_recipient_idx ON inbox.requests (tenant_id, recipient_id, seq) WHERE recipient_id IS NOT NULL;

-- Down Migration
DROP INDEX inbox.requests_recipient_idx;
ALTER TABLE inbox.requests DROP CONSTRAINT requests_recipient_notice;
ALTER TABLE inbox.requests DROP COLUMN recipient_id;
