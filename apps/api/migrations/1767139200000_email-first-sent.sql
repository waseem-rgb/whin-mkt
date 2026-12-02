-- Up Migration

-- M06 fix round 1: when a recipient row was first sent. sent_at moves on with every retry; a soft
-- bounce is retried only while the first send is recent (WD-39), so the first time is kept here.
ALTER TABLE email.send_messages ADD COLUMN first_sent_at timestamptz;
UPDATE email.send_messages SET first_sent_at = sent_at WHERE sent_at IS NOT NULL;

-- Down Migration

ALTER TABLE email.send_messages DROP COLUMN first_sent_at;
