-- Up Migration

-- M16-01 NPS and CSAT surveys: templates in EN/AR/HI, sent by email or WhatsApp after a delivery
-- (the "order_delivered" timeline event) or every quarter, throttled per contact, the answer kept
-- on the contact (its timeline and the latest score / category).
-- M16-02 survey builder: questions of several types with show-if logic, a hosted link and an embed
-- code (/s/<public key>), an anonymous option (no contact kept with the answer), CSV export.
-- M16-03 feedback to segments and CRM: promoter / passive / detractor as a segment rule, a task for
-- detractors (built-in pipeline, or WHIN-CRM when linked), a referral invite for promoters who are
-- loyalty members, an AI summary of the comments' themes.
-- Every table is per company (tenant isolation). Invite tokens are never stored: only their SHA-256.

CREATE SCHEMA surveys;
GRANT USAGE ON SCHEMA surveys TO whinmkt_app;

-- ------------------------------------------------------------------ surveys
CREATE TABLE surveys.surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('nps', 'csat', 'custom')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- Per language: {"en": "...", "ar": "..."}.
  title jsonb NOT NULL CHECK (jsonb_typeof(title) = 'object' AND length(title::text) <= 2000),
  intro jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(intro) = 'object' AND length(intro::text) <= 4000),
  thanks jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(thanks) = 'object' AND length(thanks::text) <= 4000),
  -- The questions (survey-rules.ts checks them): [{key, type, label, options?, required, showIf?}].
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND length(questions::text) <= 60000),
  languages text[] NOT NULL DEFAULT ARRAY['en']::text[] CHECK (languages <@ ARRAY['en', 'ar', 'hi']::text[] AND cardinality(languages) >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed', 'archived')),
  anonymous boolean NOT NULL DEFAULT false,
  -- The hosted link and embed: /s/<public_key> (answers through it never name a contact).
  public_key text NOT NULL UNIQUE CHECK (public_key ~ '^[a-z0-9]{16}$'),
  link_enabled boolean NOT NULL DEFAULT true,
  channels text[] NOT NULL DEFAULT ARRAY['email']::text[] CHECK (channels <@ ARRAY['email', 'whatsapp']::text[]),
  -- The approved WhatsApp template (its {{store_link}} value carries the personal survey link).
  whatsapp_template text CHECK (length(whatsapp_template) <= 512),
  trigger text NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'after_delivery', 'quarterly')),
  delay_days integer NOT NULL DEFAULT 2 CHECK (delay_days BETWEEN 0 AND 60),
  -- Who a quarterly or "send now" survey goes to (null: every contact of the brand).
  segment_id uuid REFERENCES segments.segments (id),
  -- Not surveyed again (by any survey) within this many days.
  throttle_days integer NOT NULL DEFAULT 90 CHECK (throttle_days BETWEEN 1 AND 365),
  detractor_task boolean NOT NULL DEFAULT true,
  task_due_days integer NOT NULL DEFAULT 2 CHECK (task_due_days BETWEEN 0 AND 30),
  promoter_referral boolean NOT NULL DEFAULT true,
  -- The worker's place in contacts.events (after-delivery trigger) and the last quarter sent.
  event_cursor bigint NOT NULL DEFAULT 0,
  last_quarter text CHECK (last_quarter ~ '^\d{4}-Q[1-4]$'),
  -- The AI theme summary per language: {"en": {"themes": [...], "summary": "...", "at": "...", "comments": 12}}.
  ai_themes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(ai_themes) = 'object' AND length(ai_themes::text) <= 30000),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX surveys_brand_idx ON surveys.surveys (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('surveys.surveys');
GRANT SELECT, INSERT, UPDATE ON surveys.surveys TO whinmkt_app;

-- ------------------------------------------------------------------ invites
CREATE TABLE surveys.invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  survey_id uuid NOT NULL REFERENCES surveys.surveys (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  -- What made it (e.g. "delivery:<event id>", "quarter:2026-Q4", "send:<run id>"): one invite per key.
  trigger_key text NOT NULL CHECK (length(trigger_key) <= 120),
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('pending', 'sent', 'blocked', 'failed', 'throttled', 'answered')),
  reasons jsonb NOT NULL DEFAULT '[]',
  provider_message_id text CHECK (length(provider_message_id) <= 300),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  sent_at timestamptz,
  expires_at timestamptz,
  answered_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX invites_key_idx ON surveys.invites (tenant_id, survey_id, contact_id, trigger_key);
CREATE INDEX invites_contact_idx ON surveys.invites (tenant_id, contact_id, sent_at DESC);
CREATE INDEX invites_survey_idx ON surveys.invites (tenant_id, survey_id, created_at DESC);
SELECT app.enable_tenant_isolation('surveys.invites');
GRANT SELECT, INSERT, UPDATE ON surveys.invites TO whinmkt_app;

-- ------------------------------------------------------------------ responses
CREATE TABLE surveys.responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  survey_id uuid NOT NULL REFERENCES surveys.surveys (id),
  -- Both null for an anonymous survey and for the hosted link / embed.
  invite_id uuid UNIQUE REFERENCES surveys.invites (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  via text NOT NULL CHECK (via IN ('email', 'whatsapp', 'link', 'embed')),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- The first NPS (0–10) or CSAT (1–5) question's score and its category (WD-215).
  score integer CHECK (score BETWEEN 0 AND 10),
  category text CHECK (category IN ('promoter', 'passive', 'detractor')),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 40000),
  -- What followed: the detractor's task, the promoter's referral invite.
  task_id uuid,
  task_system text CHECK (task_system IN ('built_in', 'crm')),
  follow_up text CHECK (follow_up ~ '^[a-z_]{1,40}$'),
  referral_status text CHECK (referral_status ~ '^[a-z_]{1,40}$'),
  sample boolean NOT NULL DEFAULT false,
  submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX responses_survey_idx ON surveys.responses (tenant_id, survey_id, submitted_at DESC);
CREATE INDEX responses_contact_idx ON surveys.responses (tenant_id, contact_id, submitted_at DESC) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('surveys.responses');
GRANT SELECT, INSERT, UPDATE, DELETE ON surveys.responses TO whinmkt_app;

-- ------------------------------------------------------------------ the public pages (no sign-in)
-- The company of an invite token's hash, or of a survey's public key (only active surveys).
CREATE FUNCTION surveys.company_of_invite(hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, surveys AS $$
  SELECT i.tenant_id FROM surveys.invites i JOIN surveys.surveys s ON s.id = i.survey_id
   WHERE i.token_hash = hash AND s.status = 'active'
$$;
REVOKE ALL ON FUNCTION surveys.company_of_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION surveys.company_of_invite(text) TO whinmkt_app;

CREATE FUNCTION surveys.company_of_key(key text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, surveys AS $$
  SELECT tenant_id FROM surveys.surveys WHERE public_key = key AND status = 'active' AND link_enabled
$$;
REVOKE ALL ON FUNCTION surveys.company_of_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION surveys.company_of_key(text) TO whinmkt_app;

-- ------------------------------------------------------------------ the survey worker (every 60 s)
CREATE FUNCTION surveys.companies_with_work() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, surveys AS $$
  SELECT DISTINCT tenant_id FROM surveys.surveys WHERE status = 'active' AND trigger <> 'manual'
$$;
REVOKE ALL ON FUNCTION surveys.companies_with_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION surveys.companies_with_work() TO whinmkt_app;

-- Down Migration
DROP FUNCTION surveys.companies_with_work();
DROP FUNCTION surveys.company_of_key(text);
DROP FUNCTION surveys.company_of_invite(text);
DROP TABLE surveys.responses, surveys.invites, surveys.surveys;
DROP SCHEMA surveys;
