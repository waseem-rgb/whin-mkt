-- Up Migration

-- M16 system test fix round (MUST-FIX 1): erasing a person also removes them from their survey
-- invites, so an invite can be kept for the counts without naming anyone.
ALTER TABLE surveys.invites ALTER COLUMN contact_id DROP NOT NULL;

-- Down Migration
DELETE FROM surveys.invites WHERE contact_id IS NULL;
ALTER TABLE surveys.invites ALTER COLUMN contact_id SET NOT NULL;
