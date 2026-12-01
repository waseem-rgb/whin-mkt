-- Up Migration

-- M00-08: the Inbox (FR-00.8, R-ROLE-2, R-ROLE-3; principle 2 "Agents propose, people approve").
-- Anything that contacts customers or spends money above someone's limits waits here as an
-- approval request, raised by a person or by an AI agent on behalf of a person, and is decided
-- (Approve, Send back, Reject) by someone else. Modelled on WHIN-Finance's Inbox (UI-05),
-- simplified: one decision per request (no multi-step routes or delegations yet).
-- Company-owned: row-level security per company.
CREATE SCHEMA inbox;
GRANT USAGE ON SCHEMA inbox TO whinmkt_app;

CREATE TABLE inbox.requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- Order of raising, for stable sorting.
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  -- A request type registered in the API (InboxService.registerType), e.g. 'sample.agent-proposal'.
  type text NOT NULL CHECK (type ~ '^[a-z][a-z0-9]*([.-][a-z0-9]+)*$' AND length(type) <= 60),
  -- What it is about, in the requester's words ("Diwali offer to 12,000 customers").
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  -- The record it is about (a campaign, a budget line…), by type and id, with its name then.
  record_type text NOT NULL CHECK (record_type ~ '^[a-z][a-z_]{0,39}$'),
  record_id text CHECK (length(record_id) <= 100),
  record_label text CHECK (length(record_label) <= 300),
  -- Who asked: a person, or an AI agent on behalf of a person (as in the audit log).
  requester_type text NOT NULL CHECK (requester_type IN ('user', 'agent')),
  requester_id uuid NOT NULL,
  requester_name text NOT NULL CHECK (length(requester_name) BETWEEN 1 AND 200),
  agent_name text CHECK (length(agent_name) BETWEEN 1 AND 80),
  CHECK ((requester_type = 'agent') = (agent_name IS NOT NULL)),
  -- How sure the agent is (0 to 1), for agent proposals only.
  confidence numeric(3, 2) CHECK (confidence BETWEEN 0 AND 1),
  CHECK (confidence IS NULL OR requester_type = 'agent'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- What the approver's own limits must cover (R-ROLE-2): people reached and money committed,
  -- in the company's currency then. Never a float.
  audience_size integer CHECK (audience_size >= 0),
  spend numeric(18, 4) CHECK (spend >= 0),
  currency char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  CHECK ((spend IS NULL) OR (currency IS NOT NULL)),
  -- The values before and after (no secrets: the API hides them like the audit log does).
  before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
  after jsonb CHECK (after IS NULL OR jsonb_typeof(after) = 'object'),
  -- Why it needs approval / why the agent proposes it: [{ "code": "...", "params": {...} }].
  reasons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array'),
  -- Only low-risk requests may be approved together ("Approve selected").
  risk text NOT NULL DEFAULT 'normal' CHECK (risk IN ('low', 'normal', 'high')),
  status text NOT NULL DEFAULT 'awaiting_approval'
    CHECK (status IN ('awaiting_approval', 'approved', 'sent_back', 'rejected', 'withdrawn')),
  -- The last decision (cleared when a sent-back request is submitted again).
  decided_by uuid,
  decided_by_name text CHECK (length(decided_by_name) <= 200),
  decided_at timestamptz,
  -- When the request type finished applying an approved request.
  applied_at timestamptz,
  -- Sample data from `pnpm db:seed` (shown with a "Sample" chip).
  sample boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT requests_no_secrets CHECK (NOT audit.has_unhidden_secret(before) AND NOT audit.has_unhidden_secret(after))
);
SELECT app.enable_tenant_isolation('inbox.requests');
CREATE INDEX requests_status_idx ON inbox.requests (tenant_id, status, seq);
CREATE INDEX requests_requester_idx ON inbox.requests (tenant_id, requester_id, seq);

-- Everything that happened to a request, with comments. Never changed or removed.
CREATE TABLE inbox.request_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  request_id uuid NOT NULL REFERENCES inbox.requests (id),
  event text NOT NULL
    CHECK (event IN ('raised', 'comment', 'sent_back', 'resubmitted', 'approved', 'rejected', 'withdrawn')),
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'agent')),
  actor_id uuid NOT NULL,
  actor_name text NOT NULL CHECK (length(actor_name) BETWEEN 1 AND 200),
  agent_name text CHECK (length(agent_name) BETWEEN 1 AND 80),
  comment text CHECK (length(comment) <= 2000),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('inbox.request_history');
CREATE INDEX request_history_request_idx ON inbox.request_history (tenant_id, request_id, seq);

-- Requests are never deleted (a request that is no longer wanted is withdrawn).
GRANT SELECT, INSERT, UPDATE ON inbox.requests TO whinmkt_app;
-- History is append-only.
GRANT SELECT, INSERT ON inbox.request_history TO whinmkt_app;

-- Down Migration

DROP SCHEMA inbox CASCADE;
