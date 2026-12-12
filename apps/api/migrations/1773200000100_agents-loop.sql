-- M29-08 The agent loop (WD-421): planner → executor → reviewer runs and the log of every step.
--  - ai.runs: a loop run (mode 'loop') keeps its parameters (personal data masked), its plan and its
--    review; a simulation (dry_run) made again for real points to the real run and back (M29-09).
--  - ai.run_steps: the phase (plan / execute / review), the reason (why the planner picked it), who
--    approved it in the Inbox, and the undo: the data the tool's undo needs (ids only; set only for
--    tools that can be undone) and who undid it.

-- Up Migration
ALTER TABLE ai.runs
  ADD COLUMN mode text NOT NULL DEFAULT 'chat' CHECK (mode IN ('chat', 'loop')),
  ADD COLUMN trigger text CHECK (trigger IS NULL OR trigger IN ('person', 'loop', 'simulation')),
  ADD COLUMN params jsonb CHECK (params IS NULL OR (jsonb_typeof(params) = 'object' AND pg_column_size(params) <= 20000)),
  ADD COLUMN plan jsonb CHECK (plan IS NULL OR jsonb_typeof(plan) = 'object'),
  ADD COLUMN review jsonb CHECK (review IS NULL OR jsonb_typeof(review) = 'object'),
  ADD COLUMN real_run_id uuid,
  ADD COLUMN from_simulation uuid;
CREATE INDEX runs_loop_idx ON ai.runs (tenant_id, agent, started_at DESC) WHERE mode = 'loop';

ALTER TABLE ai.run_steps
  ADD COLUMN phase text CHECK (phase IS NULL OR phase IN ('plan', 'execute', 'review')),
  ADD COLUMN reason text CHECK (length(reason) <= 1000),
  ADD COLUMN approved_by uuid,
  ADD COLUMN approved_by_name text CHECK (length(approved_by_name) <= 200),
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN undo_data jsonb CHECK (undo_data IS NULL OR pg_column_size(undo_data) <= 20000),
  ADD COLUMN undone_at timestamptz,
  ADD COLUMN undone_by uuid,
  ADD COLUMN undone_by_name text CHECK (length(undone_by_name) <= 200);

-- Down Migration
ALTER TABLE ai.run_steps DROP COLUMN IF EXISTS phase, DROP COLUMN IF EXISTS reason, DROP COLUMN IF EXISTS approved_by, DROP COLUMN IF EXISTS approved_by_name, DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS undo_data, DROP COLUMN IF EXISTS undone_at, DROP COLUMN IF EXISTS undone_by, DROP COLUMN IF EXISTS undone_by_name;
DROP INDEX IF EXISTS ai.runs_loop_idx;
ALTER TABLE ai.runs DROP COLUMN IF EXISTS mode, DROP COLUMN IF EXISTS trigger, DROP COLUMN IF EXISTS params, DROP COLUMN IF EXISTS plan, DROP COLUMN IF EXISTS review, DROP COLUMN IF EXISTS real_run_id, DROP COLUMN IF EXISTS from_simulation;
