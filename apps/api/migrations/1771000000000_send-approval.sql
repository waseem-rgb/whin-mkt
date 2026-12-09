-- Up Migration

-- QA audit (QA-14, WD-227): a send outside a campaign that is over the sender's audience limit waits
-- for approval in the Inbox ("awaiting_approval") instead of being refused. The request it raised is
-- kept on the send (as campaigns do), so a decision applies only to the request the send waits for.

ALTER TABLE email.sends DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check CHECK (status IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  ADD COLUMN inbox_request_id uuid;
ALTER TABLE messaging.broadcasts DROP CONSTRAINT broadcasts_status_check,
  ADD CONSTRAINT broadcasts_status_check CHECK (status IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  ADD COLUMN inbox_request_id uuid;
ALTER TABLE push.sends DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check CHECK (status IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled')),
  ADD COLUMN inbox_request_id uuid;

-- Down Migration

UPDATE email.sends SET status = 'draft', scheduled_at = NULL WHERE status = 'awaiting_approval';
UPDATE messaging.broadcasts SET status = 'draft', scheduled_at = NULL, requested_at = NULL WHERE status = 'awaiting_approval';
UPDATE push.sends SET status = 'draft', scheduled_at = NULL, requested_at = NULL WHERE status = 'awaiting_approval';
ALTER TABLE push.sends DROP COLUMN inbox_request_id, DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled'));
ALTER TABLE messaging.broadcasts DROP COLUMN inbox_request_id, DROP CONSTRAINT broadcasts_status_check,
  ADD CONSTRAINT broadcasts_status_check CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'));
ALTER TABLE email.sends DROP COLUMN inbox_request_id, DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'));
