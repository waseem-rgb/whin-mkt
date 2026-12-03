-- Up Migration

-- M10 fix round 1 (CW-2, WD-130): a weekly report whose data looked like it talks to the AI (a
-- campaign or source name with instruction-like words) is held: kept, not emailed, until a person
-- (company:edit) releases it.
ALTER TABLE analytics.weekly_reports DROP CONSTRAINT weekly_reports_status_check;
ALTER TABLE analytics.weekly_reports ADD CONSTRAINT weekly_reports_status_check CHECK (status IN ('running', 'ready', 'failed', 'skipped', 'held'));

-- Down Migration

UPDATE analytics.weekly_reports SET status = 'failed' WHERE status = 'held';
ALTER TABLE analytics.weekly_reports DROP CONSTRAINT weekly_reports_status_check;
ALTER TABLE analytics.weekly_reports ADD CONSTRAINT weekly_reports_status_check CHECK (status IN ('running', 'ready', 'failed', 'skipped'));
