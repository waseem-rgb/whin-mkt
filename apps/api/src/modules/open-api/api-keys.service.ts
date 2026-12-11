// M22-09: the public API's keys (Settings › API keys). A key acts as the person who made it, with
// that person's role at the time of each call (a removed person's keys stop at once; a demoted
// person's keys lose what the role lost), narrowed by the key's scopes. Only its SHA-256 is kept.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { BRAND_SCOPED_ROLES, type Permission, permissionsOf } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import type { CompanyContext } from '../identity/session-context.js';
import { companyActive } from '../platform/site-settings.js';

export const API_SCOPES = ['contacts:read', 'contacts:write', 'events:write', 'segments:read', 'campaigns:read'] as const;
export type ApiScope = (typeof API_SCOPES)[number];
/** What the maker's role must allow for each scope (checked when the key is made and on every call). */
export const SCOPE_PERMISSION: Record<ApiScope, Permission> = {
  'contacts:read': 'contacts:view',
  'contacts:write': 'contacts:edit',
  'events:write': 'contacts:edit',
  'segments:read': 'segments:view',
  'campaigns:read': 'campaigns:view',
};
export const KEY_DAYS = [30, 90, 180, 365] as const;
export const KEY_RATES = [60, 120, 600] as const;
export const MAX_ACTIVE_KEYS = 25;
/** "whapi_" and 43 base64url characters (32 random bytes). */
export const KEY_FORMAT = /^whapi_[A-Za-z0-9_-]{43}$/;

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  perMinute: number;
  owner: { id: string; name: string };
  status: 'active' | 'expired' | 'revoked';
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  calls: number;
  revokedAt: string | null;
  revokedBy: string | null;
};

/** Who a key acts as on this call, and what it may do now. */
export type KeyCaller = { keyId: string; keyName: string; prefix: string; scopes: ApiScope[]; perMinute: number; company: CompanyContext; language: Language };

type Row = {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  per_minute: number;
  user_id: string;
  user_name: string;
  expires_at: Date;
  last_used_at: Date | null;
  calls: string;
  revoked_at: Date | null;
  revoked_by_name: string | null;
  created_at: Date;
};
const COLUMNS = 'id, name, prefix, scopes, per_minute, user_id, user_name, expires_at, last_used_at, calls, revoked_at, revoked_by_name, created_at';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** The scopes this role may give a key. */
export function scopesFor(permissions: readonly Permission[]): ApiScope[] {
  return API_SCOPES.filter((scope) => permissions.includes(SCOPE_PERMISSION[scope]));
}

@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(company: CompanyContext, now = new Date()): Promise<{ items: ApiKeyView[]; scopes: ApiScope[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM integrations.api_keys ORDER BY (revoked_at IS NULL AND expires_at > now()) DESC, created_at DESC LIMIT 200`);
      return { items: rows.map((row) => view(row, now)), scopes: scopesFor(company.permissions) };
    });
  }

  /** POST { name, scopes, days, perMinute }: the key is in the answer once and never again. */
  async create(company: CompanyContext, body: unknown, now = new Date()): Promise<{ key: string; item: ApiKeyView }> {
    const input = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const problems: { field: string; code: 'field_required' | 'field_invalid' | 'invalid_choice' }[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 80 || /[\u0000-\u001f<>]/.test(name)) problems.push({ field: 'name', code: 'field_invalid' });
    const scopes = Array.isArray(input.scopes) ? [...new Set(input.scopes)] : [];
    if (!scopes.length) problems.push({ field: 'scopes', code: 'field_required' });
    else if (!scopes.every((scope) => (API_SCOPES as readonly unknown[]).includes(scope))) problems.push({ field: 'scopes', code: 'invalid_choice' });
    const days = input.days ?? 90;
    if (!(KEY_DAYS as readonly unknown[]).includes(days)) problems.push({ field: 'days', code: 'invalid_choice' });
    const perMinute = input.perMinute ?? 120;
    if (!(KEY_RATES as readonly unknown[]).includes(perMinute)) problems.push({ field: 'perMinute', code: 'invalid_choice' });
    for (const key of Object.keys(input)) if (!['name', 'scopes', 'days', 'perMinute'].includes(key)) problems.push({ field: key, code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    // A key can never do more than its maker's role allows.
    const allowed = scopesFor(company.permissions);
    if (!(scopes as ApiScope[]).every((scope) => allowed.includes(scope))) throw new ApiError(403, 'api_scope_not_allowed');
    return this.database.inTenant(company.tenantId, (client) => this.insert(client, company, { name, scopes: scopes as ApiScope[], days: days as number, perMinute: perMinute as number }, now));
  }

  /** Makes a key in the caller's transaction (M22-10: a partner app's key on install). */
  async insert(client: pg.PoolClient, company: CompanyContext, input: { name: string; scopes: ApiScope[]; days: number; perMinute: number }, now = new Date()): Promise<{ key: string; item: ApiKeyView }> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('api-keys:' || $1))`, [company.tenantId]);
    const active = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM integrations.api_keys WHERE revoked_at IS NULL AND expires_at > now()`)).rows[0]!.n;
    if (active >= MAX_ACTIVE_KEYS) throw new ApiError(409, 'api_key_limit');
    const key = `whapi_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(now.getTime() + input.days * 86_400_000);
    const sorted = API_SCOPES.filter((scope) => input.scopes.includes(scope));
    const { rows } = await client.query<Row>(
      `INSERT INTO integrations.api_keys (name, prefix, key_hash, scopes, per_minute, user_id, user_name, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
      [input.name, key.slice(0, 12), hashApiKey(key), sorted, input.perMinute, company.userId, company.userName.slice(0, 200), expiresAt, now],
    );
    const row = rows[0]!;
    await this.audit.record(client, { action: 'create', record: { type: 'api_key', id: row.id, label: input.name }, after: { name: input.name, scopes: sorted.join(', '), perMinute: input.perMinute, expiresAt: expiresAt.toISOString(), prefix: row.prefix } });
    return { key, item: view(row, now) };
  }

  async revoke(company: CompanyContext, id: string, now = new Date()): Promise<ApiKeyView> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, (client) => this.revokeIn(client, company, id, now));
  }

  /** Revokes in the caller's transaction (M22-10: uninstalling an app). */
  async revokeIn(client: pg.PoolClient, company: CompanyContext, id: string, now = new Date()): Promise<ApiKeyView> {
    const row = (await client.query<Row>(`SELECT ${COLUMNS} FROM integrations.api_keys WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!row) throw ApiError.notFound();
    if (row.revoked_at) throw new ApiError(409, 'api_key_revoked');
    const updated = (await client.query<Row>(`UPDATE integrations.api_keys SET revoked_at = $2, revoked_by = $3, revoked_by_name = $4 WHERE id = $1 RETURNING ${COLUMNS}`, [id, now, company.userId, company.userName.slice(0, 200)])).rows[0]!;
    await this.audit.record(client, { action: 'revoke', record: { type: 'api_key', id, label: row.name }, before: { status: 'active' }, after: { status: 'revoked', prefix: row.prefix } });
    return view(updated, now);
  }

  /**
   * The person a key acts as on this call, or null (unknown, revoked, expired key; its maker is no
   * longer a member; the company is disabled). Counts the call on the key.
   */
  async authenticate(key: string): Promise<KeyCaller | null> {
    if (!KEY_FORMAT.test(key)) return null;
    const hash = hashApiKey(key);
    const tenantId = (await this.database.pool.query<{ id: string | null }>('SELECT integrations.api_key_company($1) AS id', [hash])).rows[0]?.id;
    if (!tenantId) return null;
    if (!(await companyActive(this.database.pool, tenantId))) return null;
    return this.database.inTenant(tenantId, async (client) => {
      const found = (await client.query<Row>(`SELECT ${COLUMNS} FROM integrations.api_keys WHERE key_hash = $1 AND revoked_at IS NULL AND expires_at > now()`, [hash])).rows[0];
      if (!found) return null;
      const person = (
        await client.query<{ role: RoleKey; name: string; preferred_language: string | null }>(
          `SELECT m.role, u.name, u.preferred_language FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.user_id = $1`,
          [found.user_id],
        )
      ).rows[0];
      if (!person) return null;
      await client.query('UPDATE integrations.api_keys SET last_used_at = now(), calls = calls + 1 WHERE id = $1', [found.id]);
      const permissions = permissionsOf(person.role);
      const brandIds = BRAND_SCOPED_ROLES.includes(person.role)
        ? (await client.query<{ brand_id: string }>('SELECT brand_id FROM identity.membership_brands WHERE user_id = $1', [found.user_id])).rows.map((row) => row.brand_id)
        : null;
      const language = (LANGUAGES as readonly string[]).includes(person.preferred_language ?? '') ? (person.preferred_language as Language) : 'en';
      return {
        keyId: found.id,
        keyName: found.name,
        prefix: found.prefix,
        // The key's scopes, less whatever the maker's role no longer allows.
        scopes: found.scopes.filter((scope) => permissions.includes(SCOPE_PERMISSION[scope])),
        perMinute: found.per_minute,
        language,
        company: { tenantId, role: person.role, userId: found.user_id, userName: person.name, permissions, brandIds },
      };
    });
  }
}

function view(row: Row, now: Date): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    perMinute: row.per_minute,
    owner: { id: row.user_id, name: row.user_name },
    status: row.revoked_at ? 'revoked' : row.expires_at <= now ? 'expired' : 'active',
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    calls: Number(row.calls),
    revokedAt: row.revoked_at?.toISOString() ?? null,
    revokedBy: row.revoked_by_name,
  };
}
