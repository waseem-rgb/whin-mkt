-- Up Migration

-- M13 system test fix round.
-- MF4 (WD-184): each mobile number goes to an ad audience only with its own channel's consent: the
-- phone number with SMS consent, the WhatsApp number with WhatsApp consent. When both numbers
-- differ and both are consented, the second one's hash is phone2_hash. Hashes only, as before.
ALTER TABLE ads.audience_members ADD COLUMN phone2_hash text CHECK (phone2_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE ads.audience_members DROP CONSTRAINT audience_members_check;
ALTER TABLE ads.audience_members ADD CONSTRAINT audience_members_check CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL OR phone2_hash IS NOT NULL);

-- MF5 (WD-185): the last day a sync read successfully. Failed syncs do not move it, so the next good
-- sync reads every day missed since (up to 90 days back).
ALTER TABLE ads.accounts ADD COLUMN last_good_day date;
UPDATE ads.accounts a SET last_good_day = (SELECT max(r.to_day) FROM ads.sync_runs r WHERE r.account_id = a.id AND r.status = 'ok');

-- Down Migration

ALTER TABLE ads.accounts DROP COLUMN last_good_day;
DELETE FROM ads.audience_members WHERE email_hash IS NULL AND phone_hash IS NULL;
ALTER TABLE ads.audience_members DROP CONSTRAINT audience_members_check;
ALTER TABLE ads.audience_members ADD CONSTRAINT audience_members_check CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL);
ALTER TABLE ads.audience_members DROP COLUMN phone2_hash;
