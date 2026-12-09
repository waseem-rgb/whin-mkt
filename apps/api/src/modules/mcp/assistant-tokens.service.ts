// M17-04: a person's assistant tokens (WD-223). A token belongs to one person in one company and
// acts only as them, with their role's permissions at the time of each call (a changed role or a
// removed membership takes effect at once). Only the token's SHA-256 is stored; the token itself is
// shown once, when it is made. Every token has a scope (read, or read and propose changes) and an
// expiry (30, 90 or 180 days), and can be revoked by its person or by an Owner (assistants:manage).
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { BRAND_SCOPED_ROLES, permissionsOf } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { companyActive } from '../platform/site-settings.js';

export const TOKEN_SCOPES = ['read', 'write'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export const TOKEN_DAYS = [30, 90, 180] as const;
/** Active (not revoked, not expired) tokens one person may hold in one company. */
export const MAX_ACTIVE_TOKENS = 5;
/** "whmkt_" and 43 base64url characters (32 random bytes). */
export const TOKEN_FORMAT = /^whmkt_[A-Za-z0-9_-]{43}$/;

export type TokenView = {
  id: string;
  name: string;
  prefix: string;
  scope: TokenScope;
  owner: { id: string; name: string };
  mine: boolean;
  status: 'active' | 'expired' | 'revoked';
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  calls: number;
  revokedAt: string | null;
  revokedBy: string | null;
};

/** Who a token acts as, worked out on every call. */
export type TokenPerson = { tokenId: string; scope: TokenScope; company: CompanyContext; language: Language };

export function hashAssistantToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

type Row = {
  id: string;
  user_id: string;
  user_name: string;
  name: string;
  prefix: string;
  scope: TokenScope;
  expires_at: Date;
  last_used_at: Date | null;
  calls: number;
  revoked_at: Date | null;
  revoked_by_name: string | null;
  created_at: Date;
};

const COLUMNS = 'id, user_id, user_name, name, prefix, scope, expires_at, last_used_at, calls, revoked_at, revoked_by_name, created_at';

@Injectable()
export class AssistantTokensService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** A person's own tokens; with assistants:manage (Owners), everyone's in the company. */
  async list(company: CompanyContext, now = new Date()): Promise<{ items: TokenView[]; can: { manage: boolean } }> {
    const manage = this.manages(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(
        `SELECT ${COLUMNS} FROM identity.assistant_tokens WHERE ($1::boolean OR user_id = $2) ORDER BY (revoked_at IS NULL AND expires_at > now()) DESC, created_at DESC LIMIT 200`,
        [manage, company.userId],
      );
      return { items: rows.map((row) => this.view(row, company, now)), can: { manage } };
    });
  }

  /** POST { name, scope, days }: the token is in the answer once and never again. */
  async create(company: CompanyContext, body: unknown, now = new Date()): Promise<{ token: string; item: TokenView }> {
    const input = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const problems: { field: string; code: 'field_required' | 'field_invalid' | 'invalid_choice' }[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 80 || /[\u0000-\u001f<>]/.test(name)) problems.push({ field: 'name', code: 'field_invalid' });
    const scope = input.scope ?? 'read';
    if (!(TOKEN_SCOPES as readonly unknown[]).includes(scope)) problems.push({ field: 'scope', code: 'invalid_choice' });
    const days = input.days ?? 90;
    if (!(TOKEN_DAYS as readonly unknown[]).includes(days)) problems.push({ field: 'days', code: 'invalid_choice' });
    for (const key of Object.keys(input)) if (!['name', 'scope', 'days'].includes(key)) problems.push({ field: key, code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);

    const token = `whmkt_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(now.getTime() + (days as number) * 86_400_000);
    return this.database.inTenant(company.tenantId, async (client) => {
      // One person's tokens are counted under a lock, so two parallel requests cannot pass the cap.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('assistant-tokens:' || $1))`, [company.userId]);
      const { rows: active } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM identity.assistant_tokens WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
        [company.userId],
      );
      if (active[0]!.count >= MAX_ACTIVE_TOKENS) throw new ApiError(409, 'assistant_token_limit');
      const { rows } = await client.query<Row>(
        `INSERT INTO identity.assistant_tokens (user_id, user_name, name, prefix, token_hash, scope, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLUMNS}`,
        [company.userId, company.userName, name, token.slice(0, 10), hashAssistantToken(token), scope, expiresAt, now],
      );
      const row = rows[0]!;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'assistant_token', id: row.id, label: name },
        after: { name, scope: scope as string, expiresAt: expiresAt.toISOString(), prefix: row.prefix },
      });
      return { token, item: this.view(row, company, now) };
    });
  }

  /** Revokes a token at once (its person, or an Owner for anyone's). */
  async revoke(company: CompanyContext, id: string, now = new Date()): Promise<TokenView> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM identity.assistant_tokens WHERE id = $1 AND ($2::boolean OR user_id = $3) FOR UPDATE`, [
        id,
        this.manages(company),
        company.userId,
      ]);
      const row = rows[0];
      if (!row) throw ApiError.notFound();
      if (row.revoked_at) throw new ApiError(409, 'assistant_token_revoked');
      const { rows: updated } = await client.query<Row>(
        `UPDATE identity.assistant_tokens SET revoked_at = $2, revoked_by = $3, revoked_by_name = $4 WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, now, company.userId, company.userName],
      );
      await this.audit.record(client, {
        action: 'revoke',
        record: { type: 'assistant_token', id, label: row.name },
        before: { status: 'active' },
        after: { status: 'revoked', owner: row.user_name },
      });
      return this.view(updated[0]!, company, now);
    });
  }

  /**
   * The person a bearer token acts as, or null (unknown, revoked, expired, the person is no longer
   * a member of the company, or their role no longer has assistants:use). Counts the call on the token.
   */
  async authenticate(token: string): Promise<TokenPerson | null> {
    if (!TOKEN_FORMAT.test(token)) return null;
    const hash = hashAssistantToken(token);
    const { rows } = await this.database.pool.query<{ id: string | null }>('SELECT identity.assistant_token_company($1) AS id', [hash]);
    const tenantId = rows[0]?.id;
    if (!tenantId) return null;
    // A company the platform team disabled or deleted: its tokens stop working at once.
    if (!(await companyActive(this.database.pool, tenantId))) return null;
    return this.database.inTenant(tenantId, async (client) => {
      const found = (
        await client.query<{ id: string; user_id: string; scope: TokenScope }>(
          `SELECT id, user_id, scope FROM identity.assistant_tokens WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
          [hash],
        )
      ).rows[0];
      if (!found) return null;
      const person = await this.person(client, found.user_id);
      if (!person) return null;
      const { role, name, language } = person;
      // CW-1 (WD-223): the person's role must still allow assistants (a Marketer made a Viewer loses access at once).
      if (!permissionsOf(role).includes('assistants:use')) return null;
      await client.query(`UPDATE identity.assistant_tokens SET last_used_at = now(), calls = calls + 1 WHERE id = $1`, [found.id]);
      const brandIds = BRAND_SCOPED_ROLES.includes(role)
        ? (await client.query<{ brand_id: string }>('SELECT brand_id FROM identity.membership_brands WHERE user_id = $1', [found.user_id])).rows.map((row) => row.brand_id)
        : null;
      return {
        tokenId: found.id,
        scope: found.scope,
        language,
        company: { tenantId, role, userId: found.user_id, userName: name, permissions: permissionsOf(role), brandIds },
      };
    });
  }

  private async person(client: pg.PoolClient, userId: string): Promise<{ role: RoleKey; name: string; language: Language } | null> {
    const { rows } = await client.query<{ role: RoleKey; name: string; preferred_language: string | null }>(
      `SELECT m.role, u.name, u.preferred_language FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.user_id = $1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return null;
    const language = (LANGUAGES as readonly string[]).includes(row.preferred_language ?? '') ? (row.preferred_language as Language) : 'en';
    return { role: row.role, name: row.name, language };
  }

  private manages(company: CompanyContext): boolean {
    return can(company, 'assistants:manage') && company.brandIds === null;
  }

  private view(row: Row, company: CompanyContext, now: Date): TokenView {
    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scope: row.scope,
      owner: { id: row.user_id, name: row.user_name },
      mine: row.user_id === company.userId,
      status: row.revoked_at ? 'revoked' : row.expires_at <= now ? 'expired' : 'active',
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      lastUsedAt: row.last_used_at?.toISOString() ?? null,
      calls: row.calls,
      revokedAt: row.revoked_at?.toISOString() ?? null,
      revokedBy: row.revoked_by_name,
    };
  }
}
