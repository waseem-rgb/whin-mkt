-- Up Migration

-- M20 fix round 1 (review issue 8): a fallback rule can carry a default wording for the target
-- channel (SMS: a DLT template id and its registered text), used when the first message has no
-- template name (RCS, plain text) or its template is not in sms_templates. Null: none.
ALTER TABLE channels.fallback_rules
  ADD COLUMN default_template jsonb CHECK (default_template IS NULL OR jsonb_typeof(default_template) = 'object');

-- Down Migration

ALTER TABLE channels.fallback_rules DROP COLUMN default_template;
