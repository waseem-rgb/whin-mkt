-- Up Migration

-- M25-03 (WD-239): the database side of safe Ask your data queries.
--  - whinmkt_insights: the role every query runs as. The API switches to it for the query's own
--    read-only transaction (SET LOCAL ROLE), so even a query the checker let through can read
--    only the insights views: no table, no other schema, no write right.
--  - whinmkt_insights_views: owns the insights views and may read only the columns they show.
--    Nobody logs in as it or switches to it. It is not a table owner and cannot bypass row-level
--    security, so the views still show only the company set for the transaction.
-- Roles are shared by every database on the server: they are made once and kept on the way down.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'whinmkt_insights') THEN
    CREATE ROLE whinmkt_insights NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'whinmkt_insights_views') THEN
    CREATE ROLE whinmkt_insights_views NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;
-- The API may switch to the query role, but does not get its rights by default.
GRANT whinmkt_insights TO whinmkt_app WITH INHERIT FALSE, SET TRUE;

-- The views' owner: the columns under the views, and the tenant function their policies use.
GRANT USAGE ON SCHEMA app, pipeline, contacts, spend, campaigns, email, messaging, tenant TO whinmkt_insights_views;
GRANT CREATE, USAGE ON SCHEMA insights TO whinmkt_insights_views;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, kind, brand_id, campaign_id, contact_id, source, channel, stage, status, created_at, closed_at, mql_at, sql_at, won_amount, won_currency) ON pipeline.records TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, country) ON contacts.contacts TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, entry_date, amount, currency, channel, campaign_id, status, removed) ON spend.entries TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, brand_id, name, objective, status, starts_on, ends_on, budget, currency, lead_source) ON campaigns.campaigns TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, brand_id, send_id, status, sent_at, opened_at, clicked_at) ON email.send_messages TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, campaign_id) ON email.sends TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, brand_id, campaign_id, channel, kind, status, created_at) ON messaging.messages TO whinmkt_insights_views;
GRANT SELECT (id, tenant_id, name, status) ON tenant.brands TO whinmkt_insights_views;

ALTER VIEW insights.leads OWNER TO whinmkt_insights_views;
ALTER VIEW insights.spend OWNER TO whinmkt_insights_views;
ALTER VIEW insights.email_messages OWNER TO whinmkt_insights_views;
ALTER VIEW insights.whatsapp_messages OWNER TO whinmkt_insights_views;
ALTER VIEW insights.campaigns OWNER TO whinmkt_insights_views;
ALTER VIEW insights.brands OWNER TO whinmkt_insights_views;
-- The views now read with their owner's rights (still under row-level security).
ALTER VIEW insights.leads SET (security_invoker = false);
ALTER VIEW insights.spend SET (security_invoker = false);
ALTER VIEW insights.email_messages SET (security_invoker = false);
ALTER VIEW insights.whatsapp_messages SET (security_invoker = false);
ALTER VIEW insights.campaigns SET (security_invoker = false);
ALTER VIEW insights.brands SET (security_invoker = false);

-- The query role: the views, nothing else (and the tenant function the policies under them call,
-- which runs as the person asking: it only tells the company already set).
GRANT USAGE ON SCHEMA insights, app TO whinmkt_insights;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO whinmkt_insights;
GRANT SELECT ON insights.leads, insights.spend, insights.email_messages, insights.whatsapp_messages, insights.campaigns, insights.brands TO whinmkt_insights;
GRANT SELECT ON insights.leads, insights.spend, insights.email_messages, insights.whatsapp_messages, insights.campaigns, insights.brands TO whinmkt_app;

-- Down Migration
ALTER VIEW insights.leads SET (security_invoker = true);
ALTER VIEW insights.spend SET (security_invoker = true);
ALTER VIEW insights.email_messages SET (security_invoker = true);
ALTER VIEW insights.whatsapp_messages SET (security_invoker = true);
ALTER VIEW insights.campaigns SET (security_invoker = true);
ALTER VIEW insights.brands SET (security_invoker = true);
ALTER VIEW insights.leads OWNER TO CURRENT_USER;
ALTER VIEW insights.spend OWNER TO CURRENT_USER;
ALTER VIEW insights.email_messages OWNER TO CURRENT_USER;
ALTER VIEW insights.whatsapp_messages OWNER TO CURRENT_USER;
ALTER VIEW insights.campaigns OWNER TO CURRENT_USER;
ALTER VIEW insights.brands OWNER TO CURRENT_USER;
REVOKE ALL ON ALL TABLES IN SCHEMA insights FROM whinmkt_insights;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM whinmkt_insights;
REVOKE USAGE ON SCHEMA insights, app FROM whinmkt_insights;
REVOKE SELECT ON pipeline.records, contacts.contacts, spend.entries, campaigns.campaigns, email.send_messages, email.sends, messaging.messages, tenant.brands FROM whinmkt_insights_views;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM whinmkt_insights_views;
REVOKE ALL ON SCHEMA insights, app, pipeline, contacts, spend, campaigns, email, messaging, tenant FROM whinmkt_insights_views;
