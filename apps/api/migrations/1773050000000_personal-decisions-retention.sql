-- M26 review fix (WD-390): retention of the personalisation decision log. The personal.retention loop
-- deletes, a company at a time, decisions that can never be measured (anonymous visitors, erased
-- people, previews and speed tests) once the 7-day speed view no longer shows them, and every decision
-- older than the kept period. The Results uplift reads a bounded window.

-- Up Migration
CREATE INDEX decisions_age_idx ON personal.decisions (tenant_id, decided_at);

-- The companies with any decision (for the retention loop).
CREATE FUNCTION personal.companies_with_decisions() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, personal AS $$
  SELECT DISTINCT tenant_id FROM personal.decisions
$$;
REVOKE ALL ON FUNCTION personal.companies_with_decisions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION personal.companies_with_decisions() TO whinmkt_app;

-- Down Migration
DROP FUNCTION IF EXISTS personal.companies_with_decisions();
DROP INDEX IF EXISTS personal.decisions_age_idx;
