-- Up Migration

-- M21-04 fix round 1: erasure clears both people's values from every merge record the person took
-- part in (values before and after, the survivor's consent before, what the undo kept) and marks
-- the record as erased; an erased merge can never be undone (WD-253).
ALTER TABLE contacts.merges ADD COLUMN erased_at timestamptz;

-- Down Migration
ALTER TABLE contacts.merges DROP COLUMN erased_at;
