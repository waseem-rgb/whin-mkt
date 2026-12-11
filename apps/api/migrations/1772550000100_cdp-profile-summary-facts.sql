-- Up Migration

-- M21-07 fix round 1: each cached profile summary keeps a fingerprint (SHA-256) of the facts it was
-- made from. A summary whose facts have changed since is never served, and one made from facts that
-- changed while the model was answering is never stored (WD-256). Older rows have none: not served.
ALTER TABLE cdp.profile_summaries ADD COLUMN facts_hash text CHECK (length(facts_hash) = 64);

-- Down Migration
ALTER TABLE cdp.profile_summaries DROP COLUMN facts_hash;
