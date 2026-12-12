-- M29-02 Optimisation agent (WD-425): agent runs on a schedule, per company and agent, when switched
-- on (agents:configure); the run is made for the person who switched it on. Practice ad campaigns an
-- agent paused stay paused through the practice sync until the pause is undone.

-- Up Migration
CREATE TABLE agents.schedules (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  agent text NOT NULL CHECK (length(agent) BETWEEN 1 AND 40),
  enabled boolean NOT NULL DEFAULT false,
  every_hours integer NOT NULL DEFAULT 24 CHECK (every_hours BETWEEN 6 AND 168),
  run_as uuid,
  run_as_name text NOT NULL DEFAULT '' CHECK (length(run_as_name) <= 200),
  last_run_at timestamptz,
  last_run_id uuid,
  last_error text CHECK (length(last_error) <= 64),
  updated_by_name text CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, agent),
  CHECK (NOT enabled OR run_as IS NOT NULL)
);
SELECT app.enable_tenant_isolation('agents.schedules');
GRANT SELECT, INSERT, UPDATE ON agents.schedules TO whinmkt_app;

-- The background loop finds the due schedules of every company (ids only).
CREATE FUNCTION agents.due_schedules() RETURNS TABLE (tenant_id uuid, agent text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, agents AS $$
  SELECT s.tenant_id, s.agent FROM agents.schedules s
   WHERE s.enabled AND (s.last_run_at IS NULL OR s.last_run_at <= now() - make_interval(hours => s.every_hours))
$$;
REVOKE ALL ON FUNCTION agents.due_schedules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agents.due_schedules() TO whinmkt_app;

ALTER TABLE ads.campaigns ADD COLUMN agent_paused_at timestamptz;
ALTER TABLE ads.campaigns ADD COLUMN agent_paused_from text CHECK (agent_paused_from IN ('active', 'paused'));
ALTER TABLE ads.campaigns ADD COLUMN agent_paused_run uuid;

-- Down Migration
ALTER TABLE ads.campaigns DROP COLUMN agent_paused_run;
ALTER TABLE ads.campaigns DROP COLUMN agent_paused_from;
ALTER TABLE ads.campaigns DROP COLUMN agent_paused_at;
DROP FUNCTION agents.due_schedules();
DROP TABLE agents.schedules;
