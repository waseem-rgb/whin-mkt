-- Up Migration

-- M04 system test fixes.

-- CW7: the ICS export's SEQUENCE. A counter per campaign and per activity that goes up whenever
-- what a calendar shows changes: the dates or times, or the status. Kept by a trigger so every path
-- (an edit, a calendar move, the scheduler, an Inbox decision) bumps it the same way.
ALTER TABLE campaigns.campaigns ADD COLUMN ics_sequence integer NOT NULL DEFAULT 0;
ALTER TABLE campaigns.activities ADD COLUMN ics_sequence integer NOT NULL DEFAULT 0;

CREATE FUNCTION campaigns.bump_campaign_sequence() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.starts_on IS DISTINCT FROM OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.ics_sequence := OLD.ics_sequence + 1;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER campaigns_ics_sequence BEFORE UPDATE ON campaigns.campaigns
  FOR EACH ROW EXECUTE FUNCTION campaigns.bump_campaign_sequence();

CREATE FUNCTION campaigns.bump_activity_sequence() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.ics_sequence := OLD.ics_sequence + 1;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER activities_ics_sequence BEFORE UPDATE ON campaigns.activities
  FOR EACH ROW EXECUTE FUNCTION campaigns.bump_activity_sequence();

-- MF4: when an A/B test's wait ends while its campaign is not Running, the decision (and the send
-- to the rest) waits; the moment it started waiting is kept so the wait is logged once.
ALTER TABLE campaigns.ab_tests ADD COLUMN decision_waiting_since timestamptz;

-- Down Migration

ALTER TABLE campaigns.ab_tests DROP COLUMN decision_waiting_since;
DROP TRIGGER activities_ics_sequence ON campaigns.activities;
DROP FUNCTION campaigns.bump_activity_sequence();
DROP TRIGGER campaigns_ics_sequence ON campaigns.campaigns;
DROP FUNCTION campaigns.bump_campaign_sequence();
ALTER TABLE campaigns.activities DROP COLUMN ics_sequence;
ALTER TABLE campaigns.campaigns DROP COLUMN ics_sequence;
