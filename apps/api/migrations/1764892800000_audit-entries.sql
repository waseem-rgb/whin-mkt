-- Up Migration

-- M00-09: the audit log (FR-00.9, as in WHIN-Finance's NFR-05/06). Who did what, when, from
-- where, with the values before and after. Company-owned (row-level security per company).
-- Entries are written by the API inside the same transaction as the change they describe, so a
-- change and its entry are saved together or not at all. Append-only: the API role may only add
-- and read entries, and a trigger refuses any change or deletion by anyone (admins included).
CREATE SCHEMA audit;
GRANT USAGE ON SCHEMA audit TO whinmkt_app;

-- Field names that must never carry a real value in the log (passwords, tokens, codes, keys).
-- The API hides them before saving ("[hidden]"); this is the second lock, on the top level.
-- JSON null (no value, e.g. a key that was cleared) is not a secret.
CREATE FUNCTION audit.has_unhidden_secret(changes jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(bool_or(
           key ~* '(password|token|secret|otp|backup|code_?hash|api_?key)'
           AND value IS DISTINCT FROM to_jsonb('[hidden]'::text)
           AND value IS DISTINCT FROM 'null'::jsonb
         ), false)
    FROM jsonb_each(CASE WHEN jsonb_typeof(changes) = 'object' THEN changes ELSE '{}' END)
$$;

CREATE TABLE audit.entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- Order of writing, for paging newest first.
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  -- Stored in UTC (timestamptz); shown in the company's time zone.
  occurred_at timestamptz NOT NULL DEFAULT now(),
  -- Who: a person, an AI agent acting for a person, or the system itself.
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'agent', 'system')),
  -- The person (for an agent: the person it acted for). Null only for the system.
  actor_id uuid,
  -- Their name as it was then.
  actor_name text CHECK (length(actor_name) <= 200),
  -- The agent's name, only for agent actions.
  agent_name text CHECK (length(agent_name) BETWEEN 1 AND 80),
  -- What: a text code (create, update, delete, send, sign_in, approve…).
  action text NOT NULL CHECK (action ~ '^[a-z][a-z_]{0,39}$'),
  -- Which record: e.g. brand + its id + "Lotus Home".
  record_type text NOT NULL CHECK (record_type ~ '^[a-z][a-z_]{0,39}$'),
  record_id text CHECK (length(record_id) <= 100),
  record_label text CHECK (length(record_label) <= 300),
  -- The values before and after (updates keep only the fields that changed).
  before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
  after jsonb CHECK (after IS NULL OR jsonb_typeof(after) = 'object'),
  -- From where: the request's id (X-Request-ID) and the client's address.
  request_id text CHECK (length(request_id) <= 64),
  client_address text CHECK (length(client_address) <= 100),
  CONSTRAINT entries_actor CHECK (
    (actor_type = 'system' AND actor_id IS NULL AND agent_name IS NULL)
    OR (actor_type = 'user' AND actor_id IS NOT NULL AND agent_name IS NULL)
    OR (actor_type = 'agent' AND actor_id IS NOT NULL AND agent_name IS NOT NULL)
  ),
  CONSTRAINT entries_no_secrets CHECK (NOT audit.has_unhidden_secret(before) AND NOT audit.has_unhidden_secret(after))
);
CREATE INDEX entries_newest_idx ON audit.entries (tenant_id, seq DESC);
CREATE INDEX entries_record_idx ON audit.entries (tenant_id, record_type, record_id);
CREATE INDEX entries_actor_idx ON audit.entries (tenant_id, actor_id, seq DESC);
SELECT app.enable_tenant_isolation('audit.entries');

-- Append-only: no entry can ever be changed or deleted, by any role.
CREATE FUNCTION audit.refuse_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The audit log is append-only: entries cannot be changed or deleted.'
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER entries_are_final
  BEFORE UPDATE OR DELETE ON audit.entries
  FOR EACH ROW EXECUTE FUNCTION audit.refuse_changes();
CREATE TRIGGER entries_are_final_truncate
  BEFORE TRUNCATE ON audit.entries
  FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_changes();

-- The API adds and reads entries; nothing else.
GRANT SELECT, INSERT ON audit.entries TO whinmkt_app;

-- Down Migration

DROP SCHEMA audit CASCADE;
