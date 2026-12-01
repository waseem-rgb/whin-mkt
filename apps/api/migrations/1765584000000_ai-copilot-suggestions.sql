-- Up Migration

-- M02-02: the WHIN AI copilot's conversations, one person's own (tenant-isolated, and every query
-- also filters on the person). People may delete their own conversations.
CREATE TABLE ai.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ai.conversations');
CREATE INDEX conversations_user_idx ON ai.conversations (tenant_id, user_id, updated_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON ai.conversations TO whinmkt_app;

CREATE TABLE ai.conversation_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  conversation_id uuid NOT NULL REFERENCES ai.conversations (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  text text NOT NULL DEFAULT '' CHECK (length(text) <= 4000),
  -- assistant: the answer's cards (text, metric, contacts, segment, suggestion) and action buttons.
  cards jsonb NOT NULL DEFAULT '[]',
  actions jsonb NOT NULL DEFAULT '[]',
  -- assistant: the error code when the AI could not answer (budget, region, unavailable…).
  error_code text,
  run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ai.conversation_messages');
CREATE INDEX conversation_messages_idx ON ai.conversation_messages (conversation_id, created_at);
GRANT SELECT, INSERT, DELETE ON ai.conversation_messages TO whinmkt_app;

-- M02-03: AI suggestions shown as AI chips (REQUIREMENTS AI-2). One row per suggestion about one
-- field of one record; the decision (accept / change / dismiss / undo) is kept on the row and in
-- the audit log. `applied` holds exactly what Accept or Change did, so Undo reverts only that.
CREATE TABLE ai.suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  agent text NOT NULL,
  target_type text NOT NULL CHECK (target_type ~ '^[a-z][a-z_]{0,39}$'),
  target_id uuid NOT NULL,
  target_field text NOT NULL CHECK (target_field ~ '^[a-z][a-zA-Z_]{0,39}$'),
  proposed jsonb NOT NULL,
  confidence numeric(3, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  -- [{ "code": "...", "params": { ... } }]
  reasons jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'changed', 'dismissed', 'undone')),
  final_value jsonb,
  applied jsonb,
  run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid
);
SELECT app.enable_tenant_isolation('ai.suggestions');
CREATE INDEX suggestions_target_idx ON ai.suggestions (tenant_id, target_type, target_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai.suggestions TO whinmkt_app;
