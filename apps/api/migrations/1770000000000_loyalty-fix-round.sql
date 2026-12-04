-- Up Migration

-- M15 system test fix round.
-- MUST-FIX 1: an order number is the contact's own (two shops may both number from 1001). WHIN-MKT
-- purchase keys name the contact: source_ref "<contact>:order:<n>", earn key
-- "mkt:<contact>:order:<n>:earn", and the referral's purchase_ref the same. Existing rows move over.
UPDATE loyalty.ledger l SET source_ref = m.contact_id || ':' || l.source_ref
  FROM loyalty.members m
 WHERE m.id = l.member_id AND l.source IN ('mkt_purchase', 'refund') AND l.source_ref LIKE 'order:%';
UPDATE loyalty.ledger l SET idem_key = 'mkt:' || m.contact_id || ':' || substr(l.idem_key, 5)
  FROM loyalty.members m
 WHERE m.id = l.member_id AND l.kind = 'earn' AND l.source = 'mkt_purchase' AND l.idem_key LIKE 'mkt:order:%';
UPDATE loyalty.referrals SET purchase_ref = friend_contact_id || ':' || purchase_ref WHERE purchase_ref LIKE 'order:%';

-- CW4: a member message claims its key ("pending") before it is sent, then records what happened.
ALTER TABLE loyalty.messages DROP CONSTRAINT messages_status_check;
ALTER TABLE loyalty.messages ADD CONSTRAINT messages_status_check CHECK (status IN ('pending', 'sent', 'blocked', 'failed'));
GRANT UPDATE (status, reasons, provider_message_id) ON loyalty.messages TO whinmkt_app;

-- CW6 (WD-212): erasure blanks the free-text notes of the person's points ledger (the API role
-- cannot change the ledger; this does only that, for the company of the current transaction).
CREATE FUNCTION loyalty.erase_ledger_notes(contact uuid) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, loyalty AS $$
  WITH cleared AS (
    UPDATE loyalty.ledger SET note = NULL
     WHERE tenant_id = app.current_tenant_id() AND note IS NOT NULL
       AND member_id IN (SELECT id FROM loyalty.members WHERE contact_id = contact AND tenant_id = app.current_tenant_id())
    RETURNING 1
  )
  SELECT count(*)::integer FROM cleared
$$;
REVOKE ALL ON FUNCTION loyalty.erase_ledger_notes(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION loyalty.erase_ledger_notes(uuid) TO whinmkt_app;

-- Down Migration

DROP FUNCTION loyalty.erase_ledger_notes(uuid);
REVOKE UPDATE (status, reasons, provider_message_id) ON loyalty.messages FROM whinmkt_app;
UPDATE loyalty.messages SET status = 'failed' WHERE status = 'pending';
ALTER TABLE loyalty.messages DROP CONSTRAINT messages_status_check;
ALTER TABLE loyalty.messages ADD CONSTRAINT messages_status_check CHECK (status IN ('sent', 'blocked', 'failed'));
UPDATE loyalty.referrals SET purchase_ref = substr(purchase_ref, 38) WHERE purchase_ref ~ '^[0-9a-f-]{36}:order:';
UPDATE loyalty.ledger SET idem_key = 'mkt:' || substr(idem_key, 42) WHERE idem_key ~ '^mkt:[0-9a-f-]{36}:order:';
UPDATE loyalty.ledger SET source_ref = substr(source_ref, 38) WHERE source_ref ~ '^[0-9a-f-]{36}:order:';
