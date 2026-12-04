-- Up Migration

-- M12 system test fix round.
-- MF2: a post or an answer whose person may no longer post to the account fails with 'no_access'.
-- The post is published on behalf of publish_by: the person who sent it for approval, or the person
-- who last pressed Try again (both were checked then; it is checked again when it goes out).
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_last_error_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_last_error_check
  CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'interrupted', 'no_access'));
ALTER TABLE social.inbox_replies DROP CONSTRAINT inbox_replies_last_error_check;
ALTER TABLE social.inbox_replies ADD CONSTRAINT inbox_replies_last_error_check
  CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'window_closed', 'interrupted', 'no_access'));
ALTER TABLE social.posts ADD COLUMN publish_by uuid;
UPDATE social.posts SET publish_by = submitted_by WHERE submitted_by IS NOT NULL;

-- MF3: everyone who changed the post since its last approval (its creator included). None of them
-- may approve it. Emptied when it is approved.
ALTER TABLE social.posts ADD COLUMN edited_by uuid[] NOT NULL DEFAULT '{}';
UPDATE social.posts SET edited_by = array_remove(ARRAY[created_by, updated_by]::uuid[], NULL)
  WHERE status IN ('draft', 'rejected', 'awaiting_approval') AND NOT sample;

-- CW2: a lead being made for an item (reserved inside the item's lock; one lead per item).
ALTER TABLE social.inbox_items ADD COLUMN lead_pending_at timestamptz;

-- Down Migration

ALTER TABLE social.inbox_items DROP COLUMN lead_pending_at;
ALTER TABLE social.posts DROP COLUMN edited_by;
ALTER TABLE social.posts DROP COLUMN publish_by;
UPDATE social.inbox_replies SET last_error = 'rejected' WHERE last_error = 'no_access';
ALTER TABLE social.inbox_replies DROP CONSTRAINT inbox_replies_last_error_check;
ALTER TABLE social.inbox_replies ADD CONSTRAINT inbox_replies_last_error_check
  CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'window_closed', 'interrupted'));
UPDATE social.post_targets SET last_error = 'rejected' WHERE last_error = 'no_access';
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_last_error_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_last_error_check
  CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'interrupted'));
