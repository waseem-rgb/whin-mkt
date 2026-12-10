-- Up Migration

-- M19-04: the cache in front of a person's profile summary and consent. Any change to a contact,
-- or a new consent record, announces "<company>:<contact>" on the mkt_cache channel when it
-- commits; every API and worker process then clears that person's cached reads.
CREATE FUNCTION contacts.announce_cache_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_payload text;
BEGIN
  IF TG_TABLE_NAME = 'contacts' THEN
    IF TG_OP = 'DELETE' THEN v_payload := OLD.tenant_id::text || ':' || OLD.id::text;
    ELSE v_payload := NEW.tenant_id::text || ':' || NEW.id::text; END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN v_payload := OLD.tenant_id::text || ':' || OLD.contact_id::text;
    ELSE v_payload := NEW.tenant_id::text || ':' || NEW.contact_id::text; END IF;
  END IF;
  PERFORM pg_notify('mkt_cache', v_payload);
  RETURN NULL;
END
$$;
CREATE TRIGGER contacts_cache_change AFTER UPDATE OR DELETE ON contacts.contacts FOR EACH ROW EXECUTE FUNCTION contacts.announce_cache_change();
CREATE TRIGGER consent_cache_change AFTER INSERT OR UPDATE OR DELETE ON contacts.consent_records FOR EACH ROW EXECUTE FUNCTION contacts.announce_cache_change();

-- Down Migration
DROP TRIGGER consent_cache_change ON contacts.consent_records;
DROP TRIGGER contacts_cache_change ON contacts.contacts;
DROP FUNCTION contacts.announce_cache_change();
