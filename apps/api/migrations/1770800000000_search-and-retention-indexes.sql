-- Up Migration

-- QA audit (QA-15, QA-17): indexes for paths that read a whole company.
-- 1. Contacts search: "contains" matches on name, email, company and numbers use trigram indexes
--    (pg_trgm), so a search no longer reads every contact of the company.
-- 2. Website-tracking retention deletes by age per company (tenant_id, time).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX contacts_search_name_trgm ON contacts.contacts USING gin (lower(display_name) gin_trgm_ops);
CREATE INDEX contacts_search_email_trgm ON contacts.contacts USING gin (lower(coalesce(email, '')) gin_trgm_ops);
CREATE INDEX contacts_search_company_trgm ON contacts.contacts USING gin (lower(coalesce(company_name, '')) gin_trgm_ops);
CREATE INDEX contacts_search_phone_trgm ON contacts.contacts USING gin (phone gin_trgm_ops) WHERE phone IS NOT NULL;
CREATE INDEX contacts_search_whatsapp_trgm ON contacts.contacts USING gin (whatsapp gin_trgm_ops) WHERE whatsapp IS NOT NULL;

CREATE INDEX events_retention_idx ON tracking.events (tenant_id, occurred_at);
CREATE INDEX visitors_retention_idx ON tracking.visitors (tenant_id, last_seen_at);
CREATE INDEX link_clicks_retention_idx ON tracking.link_clicks (tenant_id, clicked_at);

-- Down Migration

DROP INDEX tracking.link_clicks_retention_idx;
DROP INDEX tracking.visitors_retention_idx;
DROP INDEX tracking.events_retention_idx;
DROP INDEX contacts.contacts_search_whatsapp_trgm;
DROP INDEX contacts.contacts_search_phone_trgm;
DROP INDEX contacts.contacts_search_company_trgm;
DROP INDEX contacts.contacts_search_email_trgm;
DROP INDEX contacts.contacts_search_name_trgm;
-- pg_trgm stays (other databases objects may use it; harmless).
