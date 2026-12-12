-- M27 fix round 1 (WD-391): a real A/B message keeps the addresses its tracked links lead to when
-- merge fields made them personal (null: the variant's links as written). Cleared on erasure.

-- Up Migration
ALTER TABLE experiments.ab_messages ADD COLUMN links text[] CHECK (links IS NULL OR cardinality(links) <= 10);

-- Down Migration
ALTER TABLE experiments.ab_messages DROP COLUMN IF EXISTS links;
