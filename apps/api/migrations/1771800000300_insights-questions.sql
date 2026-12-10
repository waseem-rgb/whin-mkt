-- Up Migration
-- M25-01: Ask your data. Each person's questions, kept as conversations (their own history).
-- The answer stored is what the person saw: the words, figures, chart and table written by code
-- from the database's rows, plus the plan or SQL behind it ("Show working").

CREATE TABLE insights.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON insights.conversations (tenant_id, user_id, updated_at DESC);
SELECT app.enable_tenant_isolation('insights.conversations');
GRANT SELECT, INSERT, UPDATE, DELETE ON insights.conversations TO whinmkt_app;

CREATE TABLE insights.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  conversation_id uuid NOT NULL REFERENCES insights.conversations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  question text NOT NULL CHECK (length(question) BETWEEN 1 AND 500),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- answered: figures shown; unknown: no metric matched; refused: the SQL was not safe or not allowed.
  status text NOT NULL CHECK (status IN ('answered', 'unknown', 'refused')),
  kind text CHECK (kind IN ('plan', 'sql')),
  plan jsonb,
  answer jsonb NOT NULL DEFAULT '{}'::jsonb,
  working jsonb,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questions_conversation_idx ON insights.questions (conversation_id, created_at);
SELECT app.enable_tenant_isolation('insights.questions');
GRANT SELECT, INSERT, DELETE ON insights.questions TO whinmkt_app;

-- Down Migration
DROP TABLE insights.questions;
DROP TABLE insights.conversations;
