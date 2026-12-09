import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { maskEmail } from '../audit/audit-values.js';
import { asUser, AuditService } from '../audit/audit.service.js';
import type { Language } from '../../errors/messages.js';
import { checkId } from '../tenant/company.service.js';
import { insertLocalUser } from './local-users.js';
import { buildEmail, IDENTITY_MAILER, type Mailer } from './mailer.js';
import { passwordFailures } from './password-failures.js';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from './password.js';
import type { RoleKey } from './roles.js';
import type { CompanyContext } from './session-context.js';

/** An invitation link works for 7 days from the last send. */
export const INVITATION_DAYS = 7;

/** M00-05: `brandIds` are an Agency member's assigned brands (empty for every other role). */
export type Member = { userId: string; name: string; email: string; role: RoleKey; brandIds: string[]; joinedAt: string };
export type Invitation = {
  id: string;
  email: string;
  role: RoleKey;
  brandIds: string[];
  expiresAt: string;
  expired: boolean;
  invitedBy: string | null;
  createdAt: string;
};
export type InvitationPreview = { email: string; companyName: string; role: RoleKey; hasAccount: boolean };

type InvitationRow = {
  id: string;
  tenant_id: string;
  email: string;
  role: RoleKey;
  brand_ids: string[];
  expires_at: Date;
  accepted_at: Date | null;
  cancelled_at: Date | null;
  invited_by_name: string | null;
  created_at: Date;
};

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/** The token is "<company id>.<random>": the company tells where to look, the random part proves it. */
function newToken(tenantId: string): { token: string; hash: string } {
  const token = `${tenantId}.${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tenantOfToken(token: unknown): string {
  if (typeof token !== 'string' || token.length > 200) throw new ApiError(404, 'invitation_invalid');
  const tenantId = token.split('.')[0] ?? '';
  try {
    checkId(tenantId);
  } catch {
    throw new ApiError(404, 'invitation_invalid');
  }
  return tenantId;
}

function toInvitation(row: InvitationRow): Invitation {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    brandIds: row.brand_ids,
    expiresAt: row.expires_at.toISOString(),
    expired: row.expires_at.getTime() <= Date.now(),
    invitedBy: row.invited_by_name,
    createdAt: row.created_at.toISOString(),
  };
}

const INVITATION_COLUMNS = `i.id, i.tenant_id, i.email, i.role, i.brand_ids, i.expires_at, i.accepted_at, i.cancelled_at, i.created_at,
  (SELECT u.name FROM identity.users u WHERE u.id = i.invited_by) AS invited_by_name`;

/** Members of a company, invitations by email, and accepting them (M00-04). */
@Injectable()
export class InvitationsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IDENTITY_MAILER) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  members(tenantId: string): Promise<Member[]> {
    return this.database.inTenant(tenantId, (client) => this.membersIn(client));
  }

  private async membersIn(client: pg.PoolClient): Promise<Member[]> {
    const { rows } = await client.query<{ user_id: string; name: string; email: string; role: RoleKey; brand_ids: string[]; created_at: Date }>(
      `SELECT m.user_id, u.name, u.email, m.role, m.created_at,
              coalesce((SELECT array_agg(mb.brand_id ORDER BY mb.brand_id) FROM identity.membership_brands mb
                         WHERE mb.user_id = m.user_id), '{}') AS brand_ids
         FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
        ORDER BY lower(u.name)`,
    );
    return rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role,
      brandIds: row.brand_ids,
      joinedAt: row.created_at.toISOString(),
    }));
  }

  /**
   * M00-05: an Owner changes a member's role and (for Agency) their brands. Nobody changes their
   * own role, and the last owner is never demoted.
   */
  changeMember(company: CompanyContext, userId: string, role: RoleKey, brandIds: string[] | undefined): Promise<Member> {
    checkId(userId);
    return this.database.inTenant(company.tenantId, async (client) => {
      await lockCompany(client, company.tenantId);
      const current = await this.membership(client, userId);
      const before = (await this.membersIn(client)).find((member) => member.userId === userId)!;
      if (userId === company.userId && role !== current.role) throw new ApiError(409, 'own_role');
      if (current.role === 'owner' && role !== 'owner') await assertAnotherOwner(client, userId);
      const brands = role === 'agency' ? await checkBrands(client, brandIds) : [];
      await client.query('UPDATE identity.memberships SET role = $2 WHERE user_id = $1', [userId, role]);
      await client.query('DELETE FROM identity.membership_brands WHERE user_id = $1', [userId]);
      for (const brandId of brands) {
        await client.query('INSERT INTO identity.membership_brands (user_id, brand_id, created_by) VALUES ($1, $2, $3)', [
          userId,
          brandId,
          company.userId,
        ]);
      }
      const after = (await this.membersIn(client)).find((member) => member.userId === userId)!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'membership', id: userId, label: after.name },
        before: { role: before.role, brandIds: before.brandIds },
        after: { role: after.role, brandIds: after.brandIds },
      });
      return after;
    });
  }

  /** M00-05: an Owner removes a member (never themselves, never the last owner). */
  removeMember(company: CompanyContext, userId: string): Promise<void> {
    checkId(userId);
    if (userId === company.userId) throw new ApiError(409, 'own_membership');
    return this.database.inTenant(company.tenantId, async (client) => {
      await lockCompany(client, company.tenantId);
      const current = await this.membership(client, userId);
      if (current.role === 'owner') await assertAnotherOwner(client, userId);
      const before = (await this.membersIn(client)).find((member) => member.userId === userId)!;
      // Their brand assignments go with the membership (ON DELETE CASCADE). Their open sessions
      // lose this company on the next request (the session guard re-reads memberships).
      await client.query('DELETE FROM identity.memberships WHERE user_id = $1', [userId]);
      await this.audit.record(client, {
        action: 'delete',
        record: { type: 'membership', id: userId, label: before.name },
        before: { role: before.role, brandIds: before.brandIds },
      });
    });
  }

  /** Open invitations (not accepted, not cancelled), expired ones included so they can be resent. */
  pending(tenantId: string): Promise<Invitation[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<InvitationRow>(
        `SELECT ${INVITATION_COLUMNS} FROM identity.invitations i
          WHERE i.accepted_at IS NULL AND i.cancelled_at IS NULL ORDER BY i.created_at DESC`,
      );
      return rows.map(toInvitation);
    });
  }

  async invite(company: CompanyContext, email: string, role: RoleKey, brandIds: string[] | undefined, inviterLanguage: Language): Promise<Invitation> {
    // M00-05: only an Owner hands out the Owner role.
    if (role === 'owner' && company.role !== 'owner') throw new ApiError(403, 'owner_invite_only');
    const { token, hash } = newToken(company.tenantId);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const brands = role === 'agency' ? await checkBrands(client, brandIds) : [];
      const { rows: members } = await client.query(
        `SELECT 1 FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE u.email = $1`,
        [email],
      );
      if (members.length) throw ApiError.invalidFields([{ field: 'email', code: 'already_member' }]);
      const { rows: open } = await client.query(
        'SELECT 1 FROM identity.invitations WHERE email = $1 AND accepted_at IS NULL AND cancelled_at IS NULL',
        [email],
      );
      if (open.length) throw ApiError.invalidFields([{ field: 'email', code: 'already_invited' }]);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO identity.invitations (email, role, brand_ids, token_hash, expires_at, invited_by)
         VALUES ($1, $2, $6, $3, now() + make_interval(days => $4), $5) RETURNING id`,
        [email, role, hash, INVITATION_DAYS, company.userId, brands],
      );
      const invitation = await this.row(client, rows[0]!.id);
      // The log names the invited person by a masked email only (no personal data it doesn't need).
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'invitation', id: invitation.id, label: maskEmail(invitation.email) },
        after: {
          email: maskEmail(invitation.email),
          role: invitation.role,
          ...(invitation.role === 'agency' && { brandIds: brands }),
          expiresAt: invitation.expires_at.toISOString(),
        },
      });
      return { invitation, companyName: await this.companyName(client) };
    });
    await this.sendInvitation(company, result.invitation.email, token, result.companyName, inviterLanguage);
    return toInvitation(result.invitation);
  }

  /** A new link (the old one stops working) and seven more days. */
  async resend(company: CompanyContext, id: string, inviterLanguage: Language): Promise<Invitation> {
    checkId(id);
    const { token, hash } = newToken(company.tenantId);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      // M00-05: resending an Owner invitation hands out the Owner role again: Owners only.
      const { rows: found } = await client.query<{ role: RoleKey }>('SELECT role FROM identity.invitations WHERE id = $1', [id]);
      if (found[0]?.role === 'owner' && company.role !== 'owner') throw new ApiError(403, 'owner_invite_only');
      const { rows: old } = await client.query<{ expires_at: Date }>(
        'SELECT expires_at FROM identity.invitations WHERE id = $1 AND accepted_at IS NULL AND cancelled_at IS NULL FOR UPDATE',
        [id],
      );
      const { rowCount } = await client.query(
        `UPDATE identity.invitations SET token_hash = $2, expires_at = now() + make_interval(days => $3), updated_at = now()
          WHERE id = $1 AND accepted_at IS NULL AND cancelled_at IS NULL`,
        [id, hash, INVITATION_DAYS],
      );
      if (!rowCount || !old[0]) throw ApiError.notFound();
      const invitation = await this.row(client, id);
      await this.audit.record(client, {
        action: 'send',
        record: { type: 'invitation', id, label: maskEmail(invitation.email) },
        before: { expiresAt: old[0].expires_at.toISOString() },
        after: { expiresAt: invitation.expires_at.toISOString() },
      });
      return { invitation, companyName: await this.companyName(client) };
    });
    await this.sendInvitation(company, result.invitation.email, token, result.companyName, inviterLanguage);
    return toInvitation(result.invitation);
  }

  cancel(company: CompanyContext, id: string): Promise<void> {
    checkId(id);
    return this.database.inTenant(company.tenantId, async (client) => {
      // M00-05: an Owner invitation is handled by Owners only (invite, resend and cancel).
      const { rows: found } = await client.query<{ role: RoleKey }>('SELECT role FROM identity.invitations WHERE id = $1', [id]);
      if (found[0]?.role === 'owner' && company.role !== 'owner') throw new ApiError(403, 'owner_invite_only');
      const { rows } = await client.query<{ email: string }>(
        `UPDATE identity.invitations SET cancelled_at = now(), updated_at = now()
          WHERE id = $1 AND accepted_at IS NULL AND cancelled_at IS NULL RETURNING email`,
        [id],
      );
      if (!rows[0]) throw ApiError.notFound();
      await this.audit.record(client, {
        action: 'cancel',
        record: { type: 'invitation', id, label: maskEmail(rows[0].email) },
        before: { status: 'pending' },
        after: { status: 'cancelled' },
      });
    });
  }

  /** What the accept page shows before the person sets a password. */
  preview(token: unknown): Promise<InvitationPreview> {
    const tenantId = tenantOfToken(token);
    return this.database.inTenant(tenantId, async (client) => {
      const invitation = await this.usable(client, token as string, false);
      const { rows } = await client.query('SELECT 1 FROM identity.users WHERE email = $1', [invitation.email]);
      return { email: invitation.email, companyName: await this.companyName(client), role: invitation.role, hasAccount: rows.length > 0 };
    });
  }

  /**
   * Accepts an invitation once. A new person chooses their name and password; someone who already
   * has an account confirms with their password. Either way they become a member with the role.
   */
  async accept(body: Record<string, unknown>, language: Language): Promise<{ email: string }> {
    const tenantId = tenantOfToken(body.token);
    const password = typeof body.password === 'string' ? body.password : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const failures = passwordFailures(this.database.pool);
    let wrongPasswordFor: string | null = null;
    try {
      return await this.database.inTenant(tenantId, async (client) => {
      const invitation = await this.usable(client, body.token as string, true);
      const { rows: existing } = await client.query<{ id: string; name: string; password: string | null }>(
        `SELECT u.id, u.name, a.password FROM identity.users u
           LEFT JOIN identity.accounts a ON a.user_id = u.id AND a.provider_id = 'credential'
          WHERE u.email = $1`,
        [invitation.email],
      );
      let userId: string;
      let userName: string;
      if (existing[0]) {
        // The same 10-wrong-passwords lock as sign-in (identity.sign_in_failures).
        if (await failures.isLocked(invitation.email)) throw new ApiError(429, 'too_many_requests');
        if (!existing[0].password || !(await verifyPassword(existing[0].password, password))) {
          wrongPasswordFor = invitation.email;
          throw ApiError.invalidFields([{ field: 'password', code: 'wrong_password' }]);
        }
        await failures.clear(invitation.email);
        userId = existing[0].id;
        userName = existing[0].name;
      } else {
        const problems: FieldProblem[] = [];
        if (!name) problems.push({ field: 'name', code: 'field_required' });
        else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
        if (password.length < MIN_PASSWORD_LENGTH) problems.push({ field: 'password', code: 'password_too_short' });
        else if (password.length > MAX_PASSWORD_LENGTH) problems.push({ field: 'password', code: 'password_too_long' });
        if (problems.length) throw ApiError.invalidFields(problems);
        userId = await insertLocalUser(client, {
          email: invitation.email,
          name,
          passwordHash: await hashPassword(password),
          language,
        });
        userName = name;
        // The person accepting is not signed in yet: they are the actor of these entries.
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'user', id: userId, label: name },
          after: { name, language },
          actor: asUser({ id: userId, name }),
        });
      }
      const actor = asUser({ id: userId, name: userName });
      const { rowCount: joined } = await client.query(
        `INSERT INTO identity.memberships (user_id, role, created_by) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, tenant_id) DO NOTHING`,
        [userId, invitation.role, invitation.invited_by],
      );
      // M00-05: an Agency member starts with the invitation's brands (those still in the company).
      if (joined && invitation.role === 'agency') {
        await client.query(
          `INSERT INTO identity.membership_brands (user_id, brand_id, created_by)
           SELECT $1, b.id, $3 FROM tenant.brands b WHERE b.id = ANY($2::uuid[])`,
          [userId, invitation.brand_ids, invitation.invited_by],
        );
      }
      if (joined) {
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'membership', id: userId, label: userName },
          after: { role: invitation.role, ...(invitation.role === 'agency' && { brandIds: invitation.brand_ids }) },
          actor,
        });
      }
      await client.query('UPDATE identity.invitations SET accepted_at = now(), updated_at = now() WHERE id = $1', [invitation.id]);
      await this.audit.record(client, {
        action: 'accept',
        record: { type: 'invitation', id: invitation.id, label: maskEmail(invitation.email) },
        before: { status: 'pending' },
        after: { status: 'accepted' },
        actor,
      });
      return { email: invitation.email };
      });
    } catch (error) {
      // Counted outside the refused transaction, so the count is kept.
      if (wrongPasswordFor) await failures.record(wrongPasswordFor);
      // Two invitations for the same new email accepted at the same moment: the second finds the
      // account the first has just created. It may open its link again and confirm with that password.
      if ((error as { code?: string; constraint?: string }).constraint === 'users_email_key') {
        throw new ApiError(409, 'conflict');
      }
      throw error;
    }
  }

  /** The invitation for this token, if it can still be used; `lock` holds it until accepted. */
  private async usable(client: pg.PoolClient, token: string, lock: boolean) {
    const { rows } = await client.query<{
      id: string;
      email: string;
      role: RoleKey;
      brand_ids: string[];
      expires_at: Date;
      accepted_at: Date | null;
      cancelled_at: Date | null;
      invited_by: string | null;
    }>(
      `SELECT id, email, role, brand_ids, expires_at, accepted_at, cancelled_at, invited_by
         FROM identity.invitations WHERE token_hash = $1 ${lock ? 'FOR UPDATE' : ''}`,
      [hashToken(token)],
    );
    const invitation = rows[0];
    if (!invitation || invitation.cancelled_at) throw new ApiError(404, 'invitation_invalid');
    if (invitation.accepted_at) throw new ApiError(409, 'invitation_used');
    if (invitation.expires_at.getTime() <= Date.now()) throw new ApiError(410, 'invitation_expired');
    return invitation;
  }

  private async membership(client: pg.PoolClient, userId: string): Promise<{ role: RoleKey }> {
    const { rows } = await client.query<{ role: RoleKey }>('SELECT role FROM identity.memberships WHERE user_id = $1', [userId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private async row(client: pg.PoolClient, id: string): Promise<InvitationRow> {
    const { rows } = await client.query<InvitationRow>(`SELECT ${INVITATION_COLUMNS} FROM identity.invitations i WHERE i.id = $1`, [id]);
    return rows[0]!;
  }

  private async companyName(client: pg.PoolClient): Promise<string> {
    const { rows } = await client.query<{ display_name: string }>('SELECT display_name FROM tenant.companies');
    return rows[0]!.display_name;
  }

  /** In the invited person's language when they already have an account, else the inviter's. */
  private async sendInvitation(company: CompanyContext, email: string, token: string, companyName: string, fallback: Language) {
    const { rows } = await this.database.pool.query<{ preferred_language: Language }>(
      'SELECT preferred_language FROM identity.users WHERE email = $1',
      [email],
    );
    const url = `${this.config.webOrigin}/accept-invite?token=${encodeURIComponent(token)}`;
    await this.mailer.send(
      buildEmail('invite', email, rows[0]?.preferred_language ?? fallback, { inviter: company.userName, company: companyName }, url),
    );
  }
}

/** One membership change at a time per company, so two demotions can't both pass the owner check. */
async function lockCompany(client: pg.PoolClient, tenantId: string): Promise<void> {
  await client.query('SELECT 1 FROM tenant.companies WHERE id = $1 FOR UPDATE', [tenantId]);
}

/** M00-05: a company always keeps at least one owner. */
async function assertAnotherOwner(client: pg.PoolClient, userId: string): Promise<void> {
  const { rows } = await client.query<{ others: number }>(
    `SELECT count(*)::int AS others FROM identity.memberships WHERE role = 'owner' AND user_id <> $1`,
    [userId],
  );
  if (rows[0]!.others === 0) throw new ApiError(409, 'last_owner');
}

/**
 * M00-05: an Agency member's brands: at least one, each an active brand of this company (read under
 * row-level security, so another company's brand id is simply not found).
 */
async function checkBrands(client: pg.PoolClient, brandIds: string[] | undefined): Promise<string[]> {
  const ids = [...new Set(brandIds ?? [])];
  if (ids.length === 0) throw ApiError.invalidFields([{ field: 'brandIds', code: 'brands_required' }]);
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw ApiError.invalidFields([{ field: 'brandIds', code: 'invalid_choice' }]);
  }
  const { rows } = await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE id = ANY($1::uuid[]) AND status = 'active'`, [ids]);
  if (rows.length !== ids.length) throw ApiError.invalidFields([{ field: 'brandIds', code: 'invalid_choice' }]);
  return ids.sort();
}
