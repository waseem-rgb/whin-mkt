// M25-05, M25-06, M25-07: a company member as the reader of a report, briefing or alert. Each is
// answered with the member's own rights (their role's permissions; Agency only its brands), never
// with the rights of whoever set it up.
import type pg from 'pg';
import { BRAND_SCOPED_ROLES, permissionsOf } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import type { CompanyContext } from '../identity/session-context.js';
import type { Lang } from './semantic-layer.js';

export type Member = { id: string; name: string; email: string; language: Lang; role: RoleKey; context: CompanyContext };

/** The company's members (inside `inTenant`), with the context each would have when signed in. */
export async function companyMembers(client: pg.PoolClient, tenantId: string, ids?: string[]): Promise<Member[]> {
  const { rows } = await client.query<{ id: string; name: string; email: string; language: Lang; role: RoleKey; brands: string[] | null }>(
    `SELECT u.id, u.name, u.email, u.preferred_language AS language, m.role,
            (SELECT array_agg(mb.brand_id::text ORDER BY mb.brand_id) FROM identity.membership_brands mb WHERE mb.user_id = u.id) AS brands
       FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
      WHERE m.tenant_id = $1 AND ($2::uuid[] IS NULL OR u.id = ANY($2::uuid[]))
      ORDER BY u.name, u.id`,
    [tenantId, ids ?? null],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    language: (['en', 'ar', 'hi'] as const).includes(row.language) ? row.language : 'en',
    role: row.role,
    context: { tenantId, role: row.role, userId: row.id, userName: row.name, permissions: permissionsOf(row.role), brandIds: BRAND_SCOPED_ROLES.includes(row.role) ? (row.brands ?? []) : null },
  }));
}
