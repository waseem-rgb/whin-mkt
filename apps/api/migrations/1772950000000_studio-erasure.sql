-- Up Migration

-- M23 review fix: an erasure blanks the person's email, phone numbers and full name wherever they
-- may still sit in studio text (kits, variant sets, images and videos). Variant sets are otherwise
-- never changed: the API role may change only these columns.
GRANT UPDATE (name, master, facts) ON studio.variant_sets TO whinmkt_app;

-- Down Migration
REVOKE UPDATE (name, master, facts) ON studio.variant_sets FROM whinmkt_app;
