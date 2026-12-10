-- M19-07: each company's data region (India first; UAE, EU, US coming) and whether its email and
-- messaging providers may process data outside it (WD-237). The API role's table-wide UPDATE on
-- tenant.companies covers the new columns.
ALTER TABLE tenant.companies
  ADD COLUMN data_region text NOT NULL DEFAULT 'india' CHECK (data_region IN ('india', 'uae', 'eu', 'us')),
  ADD COLUMN providers_outside_region boolean NOT NULL DEFAULT true;

-- The platform admin portal lists companies with their region.
DROP FUNCTION platform.companies();
CREATE FUNCTION platform.companies()
RETURNS TABLE (id uuid, display_name text, legal_name text, country text, created_at timestamptz, owner_email text, user_count bigint, status text, data_region text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
  SELECT c.id, c.display_name, c.legal_name, c.country, c.created_at,
    (SELECT u.email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
      WHERE m.tenant_id = c.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1),
    (SELECT count(*) FROM identity.memberships m WHERE m.tenant_id = c.id),
    coalesce(s.status, 'active'),
    c.data_region
  FROM tenant.companies c
  LEFT JOIN platform.company_status s ON s.company_id = c.id
  ORDER BY c.created_at DESC, c.id
$$;
REVOKE ALL ON FUNCTION platform.companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.companies() TO whinmkt_app;
