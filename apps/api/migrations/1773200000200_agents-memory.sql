-- M29-10 Agent memory (WD-423): per company brand facts, goals and learnings the agents of the team
-- are given as data (never as instructions). No personal data: the API refuses text with email
-- addresses, phone numbers or contact names. Erasable item by item or all at once.
-- What the context builder gave a run is kept on the run (ai.runs.context).

-- Up Migration
CREATE TABLE agents.memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('brand', 'goal', 'learning')),
  -- Null = the whole company.
  brand_id uuid REFERENCES tenant.brands (id),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  source text NOT NULL CHECK (source IN ('person', 'agent')),
  agent text CHECK (length(agent) <= 40),
  run_id uuid,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('agents.memories');
CREATE INDEX memories_tenant_idx ON agents.memories (tenant_id, kind, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON agents.memories TO whinmkt_app;

-- { memories: [ids], voice: boolean, goals: n, examples: [ids] } as the context builder gave them.
ALTER TABLE ai.runs ADD COLUMN context jsonb CHECK (context IS NULL OR jsonb_typeof(context) = 'object');

-- Down Migration
ALTER TABLE ai.runs DROP COLUMN context;
DROP TABLE agents.memories;
