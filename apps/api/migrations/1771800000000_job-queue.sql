-- Up Migration

-- M19-02: the durable job queue. One-off work (a send to retry later, a long wait, an import step)
-- with retries and back-off that survives restarts. Site-wide like platform.loops: the worker claims
-- jobs of every company (FOR UPDATE SKIP LOCKED, so several workers never run the same job) and
-- runs each in its own company's scope (tenant_id → app.tenant_id, row-level security applies to
-- everything the job touches). Platform admins see the queue across companies; companies never do.
CREATE TABLE platform.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenant.companies (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type ~ '^[a-z][a-z0-9._-]{1,79}$'),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The same key is accepted once: a second enqueue with it returns the first job.
  idempotency_key text UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done', 'failed', 'cancelled')),
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 50),
  last_error text,
  locked_by text,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_due_idx ON platform.jobs (run_at) WHERE status IN ('waiting', 'running');
CREATE INDEX jobs_status_idx ON platform.jobs (status, type);
CREATE INDEX jobs_tenant_idx ON platform.jobs (tenant_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.jobs TO whinmkt_app;

-- Down Migration
DROP TABLE platform.jobs;
