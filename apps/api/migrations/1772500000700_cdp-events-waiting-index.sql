-- Up Migration

-- M21-08 (found by the load test): when a server source names a user id's person, the person's
-- waiting events (no contact yet) are looked up by user id. Without this index that is a scan of
-- every event of the company for each such event, so the batch Events API slowed as the table grew.
CREATE INDEX events_waiting_user_idx ON cdp.events (tenant_id, user_id) WHERE contact_id IS NULL AND user_id IS NOT NULL;
-- The same lookup by anonymous id only needs the waiting events too.
CREATE INDEX events_waiting_anonymous_idx ON cdp.events (tenant_id, anonymous_id) WHERE contact_id IS NULL AND anonymous_id IS NOT NULL;

-- Down Migration
DROP INDEX cdp.events_waiting_anonymous_idx;
DROP INDEX cdp.events_waiting_user_idx;
