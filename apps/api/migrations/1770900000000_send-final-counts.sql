-- Up Migration

-- QA audit (QA-16): the email send and broadcast lists counted every message of every send on each load.
-- A finished send (sent, cancelled, failed) now keeps its final totals on its own row, set by a trigger
-- when it reaches that status. The lists use them and count live only for sends still running.
-- * Totals are kept only when no message is still being sent ('sending'), so a message finishing after
--   a cancel cannot leave them stale; such a send stays counted live.
-- * A send that is reopened (status leaves the finished set) loses its totals again.
-- * The trigger is on the send row only (on update), so message writers take no extra locks. A send
--   inserted already finished (seed data) stays counted live until its next update.

ALTER TABLE email.sends ADD COLUMN final_sent integer, ADD COLUMN final_total integer;
ALTER TABLE messaging.broadcasts ADD COLUMN final_sent integer, ADD COLUMN final_total integer;

CREATE FUNCTION email.sends_final_counts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('sent', 'cancelled', 'failed') THEN
    IF OLD.status IS DISTINCT FROM NEW.status OR NEW.final_total IS NULL THEN
      SELECT CASE WHEN bool_or(m.status = 'sending') THEN NULL ELSE (count(*) FILTER (WHERE m.status = 'sent'))::int END,
             CASE WHEN bool_or(m.status = 'sending') THEN NULL ELSE count(*)::int END
        INTO NEW.final_sent, NEW.final_total
        FROM email.send_messages m WHERE m.send_id = NEW.id;
    END IF;
  ELSE
    NEW.final_sent := NULL;
    NEW.final_total := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sends_final_counts BEFORE UPDATE ON email.sends
  FOR EACH ROW EXECUTE FUNCTION email.sends_final_counts();

CREATE FUNCTION messaging.broadcasts_final_counts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('sent', 'cancelled', 'failed') THEN
    IF OLD.status IS DISTINCT FROM NEW.status OR NEW.final_total IS NULL THEN
      SELECT CASE WHEN bool_or(r.status = 'sending') THEN NULL ELSE (count(*) FILTER (WHERE r.status = 'sent'))::int END,
             CASE WHEN bool_or(r.status = 'sending') THEN NULL ELSE count(*)::int END
        INTO NEW.final_sent, NEW.final_total
        FROM messaging.broadcast_recipients r WHERE r.broadcast_id = NEW.id;
    END IF;
  ELSE
    NEW.final_sent := NULL;
    NEW.final_total := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER broadcasts_final_counts BEFORE UPDATE ON messaging.broadcasts
  FOR EACH ROW EXECUTE FUNCTION messaging.broadcasts_final_counts();

-- Backfill the sends that are already finished (the trigger fills the totals).
UPDATE email.sends SET final_total = NULL WHERE status IN ('sent', 'cancelled', 'failed');
UPDATE messaging.broadcasts SET final_total = NULL WHERE status IN ('sent', 'cancelled', 'failed');

-- Down Migration

DROP TRIGGER IF EXISTS broadcasts_final_counts ON messaging.broadcasts;
DROP FUNCTION IF EXISTS messaging.broadcasts_final_counts();
DROP TRIGGER IF EXISTS sends_final_counts ON email.sends;
DROP FUNCTION IF EXISTS email.sends_final_counts();
ALTER TABLE messaging.broadcasts DROP COLUMN IF EXISTS final_sent, DROP COLUMN IF EXISTS final_total;
ALTER TABLE email.sends DROP COLUMN IF EXISTS final_sent, DROP COLUMN IF EXISTS final_total;
