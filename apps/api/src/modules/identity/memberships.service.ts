import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import type { RoleKey } from './roles.js';

export type Membership = { tenantId: string; role: RoleKey };

/** Which companies a person belongs to, read through their own-memberships policy. */
@Injectable()
export class MembershipsService {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Oldest first: the first is the company a new session opens in. Disabled companies are left out. */
  of(userId: string): Promise<Membership[]> {
    return this.database.asUser(userId, async (client) => {
      const { rows } = await client.query<{ tenant_id: string; role: RoleKey }>(
        // A company the platform team disabled or deleted is left out (platform.company_status).
        `SELECT m.tenant_id, m.role FROM identity.memberships m
          WHERE m.user_id = $1 AND NOT EXISTS (SELECT 1 FROM platform.company_status s WHERE s.company_id = m.tenant_id)
          ORDER BY m.created_at, m.tenant_id`,
        [userId],
      );
      return rows.map((row) => ({ tenantId: row.tenant_id, role: row.role }));
    });
  }

  /** M00-05: the brands assigned to a member (Agency), read inside their company. */
  brandsOf(userId: string, tenantId: string): Promise<string[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ brand_id: string }>(
        'SELECT brand_id FROM identity.membership_brands WHERE user_id = $1 ORDER BY brand_id',
        [userId],
      );
      return rows.map((row) => row.brand_id);
    });
  }
}
