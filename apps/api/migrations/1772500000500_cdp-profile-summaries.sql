-- Up Migration

-- M21-07: the AI profile summary, cached per company, person and language until the profile
-- changes (WD-256). The triggers below clear a person's cached summaries whenever their profile,
-- timeline, consent, account membership or scores change.
CREATE TABLE cdp.profile_summaries (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id) ON DELETE CASCADE,
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- [{ text, sources: [who | account | service | consent | interests | engagement | scores | next_step] }]
  sentences jsonb NOT NULL CHECK (jsonb_typeof(sentences) = 'array' AND length(sentences::text) <= 6000),
  made_by text NOT NULL CHECK (made_by IN ('ai', 'code')),
  service_only boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contact_id, language)
);
SELECT app.enable_tenant_isolation('cdp.profile_summaries');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.profile_summaries TO whinmkt_app;

CREATE FUNCTION cdp.forget_profile_summary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_contact uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.contact_id ELSE NEW.contact_id END;
BEGIN
  DELETE FROM cdp.profile_summaries WHERE contact_id = v_contact;
  IF TG_OP = 'UPDATE' AND OLD.contact_id IS DISTINCT FROM NEW.contact_id THEN
    DELETE FROM cdp.profile_summaries WHERE contact_id = OLD.contact_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE FUNCTION cdp.forget_profile_summary_of_contact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM cdp.profile_summaries WHERE contact_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER profile_summary_contact AFTER UPDATE ON contacts.contacts FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary_of_contact();
CREATE TRIGGER profile_summary_events AFTER INSERT OR UPDATE OF contact_id ON contacts.events FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary();
CREATE TRIGGER profile_summary_consent AFTER INSERT ON contacts.consent_records FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary();
CREATE TRIGGER profile_summary_account AFTER INSERT OR UPDATE OR DELETE ON cdp.account_members FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary();
CREATE TRIGGER profile_summary_lead_score AFTER INSERT OR UPDATE OR DELETE ON scoring.scores FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary();
CREATE TRIGGER profile_summary_predicted AFTER INSERT OR UPDATE OR DELETE ON predict.scores FOR EACH ROW EXECUTE FUNCTION cdp.forget_profile_summary();

-- Down Migration
DROP TRIGGER profile_summary_predicted ON predict.scores;
DROP TRIGGER profile_summary_lead_score ON scoring.scores;
DROP TRIGGER profile_summary_account ON cdp.account_members;
DROP TRIGGER profile_summary_consent ON contacts.consent_records;
DROP TRIGGER profile_summary_events ON contacts.events;
DROP TRIGGER profile_summary_contact ON contacts.contacts;
DROP FUNCTION cdp.forget_profile_summary_of_contact();
DROP FUNCTION cdp.forget_profile_summary();
DROP TABLE cdp.profile_summaries;
