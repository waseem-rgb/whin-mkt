-- Up Migration

-- M21-04: every merge keeps a record, so it can be undone. Both people's values before, the survivor's
-- values just after, and what moved (timeline events, website visitors and banner proofs, CDP
-- identifiers and events, list memberships) or was copied (consent records). Unmerge brings the
-- other person back and moves those rows back (WD-253).
CREATE TABLE contacts.merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  survivor_id uuid NOT NULL REFERENCES contacts.contacts (id),
  merged_id uuid NOT NULL REFERENCES contacts.contacts (id),
  origin text NOT NULL CHECK (origin IN ('manual', 'duplicates', 'match_suggestion')),
  suggestion_id uuid REFERENCES cdp.match_suggestions (id),
  survivor_before jsonb NOT NULL,
  merged_before jsonb NOT NULL,
  survivor_after jsonb NOT NULL,
  -- The survivor's consent per purpose before the merge (for unmerge, WD-253).
  survivor_consent jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- { events, visitors, consentProofs, cdpIdentifiers, cdpEvents, lists: [{ listId, survivorHad }], copiedConsent, reapplied }
  moved jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(moved) = 'object'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'undone')),
  merged_by uuid,
  merged_by_name text CHECK (length(merged_by_name) <= 200),
  merged_at timestamptz NOT NULL DEFAULT now(),
  undone_by uuid,
  undone_by_name text CHECK (length(undone_by_name) <= 200),
  undone_at timestamptz,
  -- What the unmerge kept (fields changed on the survivor since the merge) and re-recorded consent.
  undo_result jsonb,
  CHECK (survivor_id <> merged_id)
);
CREATE INDEX merges_survivor_idx ON contacts.merges (tenant_id, survivor_id, merged_at DESC);
CREATE INDEX merges_merged_idx ON contacts.merges (tenant_id, merged_id);
SELECT app.enable_tenant_isolation('contacts.merges');
GRANT SELECT, INSERT, UPDATE ON contacts.merges TO whinmkt_app;

-- Down Migration
DROP TABLE contacts.merges;
