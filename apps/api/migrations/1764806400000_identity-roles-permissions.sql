-- Up Migration

-- M00-05: roles, permissions and approval limits. The built-in roles and what each may do live in
-- code (src/modules/identity/permissions.ts, docs/permissions.md); the database keeps only what a
-- company changes: which brands an Agency member works on, and each role's approval limits.

-- A brand is referenced together with its company, so an assignment can only name a brand of the
-- same company (the database checks it, not only the API).
ALTER TABLE tenant.brands ADD CONSTRAINT brands_tenant_id_id_key UNIQUE (tenant_id, id);

-- Agency members work on assigned brands only. One row per member and brand.
CREATE TABLE identity.membership_brands (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  brand_id uuid NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, brand_id),
  -- Removing a member removes their brand assignments with them.
  FOREIGN KEY (user_id, tenant_id) REFERENCES identity.memberships (user_id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, brand_id) REFERENCES tenant.brands (tenant_id, id)
);
SELECT app.enable_tenant_isolation('identity.membership_brands');
-- DELETE: unassigning a brand, changing an Agency member's role.
GRANT SELECT, INSERT, DELETE ON identity.membership_brands TO whinmkt_app;

-- Members can now be removed (Settings → Users, owners only, never the last owner).
GRANT DELETE ON identity.memberships TO whinmkt_app;

-- An invitation for an Agency member names their brands; accepting assigns them.
ALTER TABLE identity.invitations ADD COLUMN brand_ids uuid[] NOT NULL DEFAULT '{}';

-- Agency members who joined before brands could be assigned keep every brand they could see.
INSERT INTO identity.membership_brands (tenant_id, user_id, brand_id)
SELECT m.tenant_id, m.user_id, b.id
  FROM identity.memberships m JOIN tenant.brands b ON b.tenant_id = m.tenant_id
 WHERE m.role = 'agency';

-- Approval limits per company and role (R-ROLE-2): the largest audience one send may reach and
-- the largest spend one item may commit, in the company's currency, without approval. A missing
-- row means the role's default (permissions.ts); NULL means no limit. Never a float.
CREATE TABLE identity.approval_limits (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  role text NOT NULL CHECK (role IN ('marketing_manager', 'marketer', 'viewer', 'agency', 'ai_agent')),
  max_audience integer CHECK (max_audience >= 0),
  max_spend numeric(18, 4) CHECK (max_spend >= 0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, role)
);
SELECT app.enable_tenant_isolation('identity.approval_limits');
GRANT SELECT, INSERT, UPDATE ON identity.approval_limits TO whinmkt_app;

-- Down Migration

DROP TABLE identity.approval_limits;
DROP TABLE identity.membership_brands;
ALTER TABLE tenant.brands DROP CONSTRAINT brands_tenant_id_id_key;
ALTER TABLE identity.invitations DROP COLUMN brand_ids;
REVOKE DELETE ON identity.memberships FROM whinmkt_app;
