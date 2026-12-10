-- Up Migration

-- M19-01: every background loop (sends, journeys, checks…) with its lease and its last run. Site-wide
-- (no tenant_id): one row per loop name. A process runs a loop only while it holds the lease, so a
-- loop runs on one process at a time across servers; a crashed process's lease simply expires.
CREATE TABLE platform.loops (
  name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9.-]{1,79}$'),
  every_ms integer NOT NULL CHECK (every_ms > 0),
  lease_owner text,
  lease_until timestamptz,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_ok boolean,
  last_error text,
  last_duration_ms integer,
  last_host text,
  runs bigint NOT NULL DEFAULT 0,
  failures bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON platform.loops TO whinmkt_app;

-- Down Migration
DROP TABLE platform.loops;
