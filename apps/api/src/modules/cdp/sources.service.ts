// M21-01: Settings › Data sources. A company's Events API sources and their write keys: made with a
// name and platform (and, for browsers, the allowed origins), the key shown once (only its SHA-256
// is kept), revoked at any time. Each source's numbers today, its refusals by reason and the live
// list of its last 50 events (types, names, pages; never personal values).
// integrations:view reads; integrations:manage makes, changes and revokes (audited).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { CDP_LIMITS, CDP_PLATFORMS, type CdpPlatform, hashWriteKey, isPublicPlatform, makeWriteKey, readOrigin } from './cdp-rules.js';

export type SourceView = {
  id: string;
  name: string;
  platform: CdpPlatform;
  publicKey: boolean;
  brand: { id: string; name: string } | null;
  prefix: string;
  allowedOrigins: string[];
  status: 'active' | 'revoked';
  createdAt: string;
  createdBy: string | null;
  lastEventAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  today: { received: number; kept: number; counted: number; duplicates: number; refused: Record<string, number> };
};

type Row = {
  id: string;
  name: string;
  platform: CdpPlatform;
  brand_id: string | null;
  brand_name: string | null;
  prefix: string;
  allowed_origins: string[];
  created_at: Date;
  created_by_name: string | null;
  last_event_at: Date | null;
  revoked_at: Date | null;
  revoked_by_name: string | null;
  received: number | null;
  kept: number | null;
  counted: number | null;
  duplicates: number | null;
  refused: Record<string, number> | null;
};

const SELECT = `SELECT s.id, s.name, s.platform, s.brand_id, b.name AS brand_name, s.prefix, s.allowed_origins, s.created_at, s.created_by_name, s.last_event_at,
  s.revoked_at, s.revoked_by_name, d.received, d.kept, d.counted, d.duplicates, d.refused
  FROM cdp.sources s LEFT JOIN tenant.brands b ON b.id = s.brand_id LEFT JOIN cdp.daily_stats d ON d.source_id = s.id AND d.day = (now() AT TIME ZONE 'UTC')::date`;

function view(row: Row): SourceView {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    publicKey: isPublicPlatform(row.platform),
    brand: row.brand_id ? { id: row.brand_id, name: row.brand_name ?? '' } : null,
    prefix: row.prefix,
    allowedOrigins: row.allowed_origins,
    status: row.revoked_at ? 'revoked' : 'active',
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by_name,
    lastEventAt: row.last_event_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    revokedBy: row.revoked_by_name,
    today: { received: row.received ?? 0, kept: row.kept ?? 0, counted: row.counted ?? 0, duplicates: row.duplicates ?? 0, refused: row.refused ?? {} },
  };
}

@Injectable()
export class CdpSourcesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** GET /v1/cdp/sources */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      // Fix round 1: a brand-limited person (Agency) sees only their brands' sources.
      const scoped = company.brandIds !== null;
      const { rows } = await client.query<Row>(`${SELECT}${scoped ? ' WHERE s.brand_id = ANY($1::uuid[])' : ''} ORDER BY (s.revoked_at IS NULL) DESC, s.created_at DESC LIMIT 200`, scoped ? [company.brandIds] : []);
      return { items: rows.map(view), can: { manage: can(company, 'integrations:manage') }, limits: CDP_LIMITS };
    });
  }

  private checkOrigins(value: unknown, problems: FieldProblem[]): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 20) {
      problems.push({ field: 'allowedOrigins', code: 'field_invalid' });
      return [];
    }
    const out: string[] = [];
    value.forEach((item, index) => {
      const origin = readOrigin(item);
      if (!origin) problems.push({ field: `allowedOrigins.${index}`, code: 'field_invalid' });
      else if (!out.includes(origin)) out.push(origin);
    });
    return out;
  }

  /** POST /v1/cdp/sources { name, platform, brandId?, allowedOrigins? }: the key is in the answer once. */
  async create(company: CompanyContext, body: unknown): Promise<{ key: string; item: SourceView }> {
    const input = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const problems: FieldProblem[] = [];
    for (const key of Object.keys(input)) if (!['name', 'platform', 'brandId', 'allowedOrigins'].includes(key)) problems.push({ field: key, code: 'field_invalid' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 80 || /[\u0000-\u001f<>]/.test(name)) problems.push({ field: 'name', code: 'field_invalid' });
    const platform = input.platform;
    if (!(CDP_PLATFORMS as readonly unknown[]).includes(platform)) problems.push({ field: 'platform', code: 'invalid_choice' });
    const brandId = input.brandId === undefined || input.brandId === null || input.brandId === '' ? null : input.brandId;
    if (brandId !== null && !isUuid(brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    // Fix round 1: a brand-limited person makes sources only for one of their brands (a source
    // without a brand reaches people of every brand).
    else if (company.brandIds !== null && (brandId === null || !mayUseBrand(company, brandId as string))) problems.push({ field: 'brandId', code: brandId === null ? 'field_required' : 'invalid_choice' });
    const origins = this.checkOrigins(input.allowedOrigins, problems);
    if (origins.length && platform === 'server') problems.push({ field: 'allowedOrigins', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const key = makeWriteKey();
    return this.database.inTenant(company.tenantId, async (client) => {
      if (brandId) {
        const brand = await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
        if (!brand.rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO cdp.sources (name, platform, brand_id, prefix, key_hash, allowed_origins, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [name, platform, brandId, key.slice(0, 10), hashWriteKey(key), origins, company.userId, company.userName],
      );
      const id = rows[0]!.id;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'cdp_source', id, label: name },
        after: { name, platform: platform as string, prefix: key.slice(0, 10), brandId: (brandId as string | null) ?? null, allowedOrigins: origins.join(', ') },
      });
      return { key, item: await this.one(client, id) };
    });
  }

  private async one(client: pg.PoolClient, id: string, lock = false, company?: CompanyContext): Promise<SourceView> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`${SELECT} WHERE s.id = $1${lock ? ' FOR UPDATE OF s' : ''}`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    // Another brand's source (or one without a brand) is "not found" for a brand-limited person.
    if (company && company.brandIds !== null && (!rows[0].brand_id || !mayUseBrand(company, rows[0].brand_id))) throw ApiError.notFound();
    return view(rows[0]);
  }

  /** PUT /v1/cdp/sources/:id { name?, allowedOrigins? } */
  async update(company: CompanyContext, id: string, body: unknown): Promise<SourceView> {
    const input = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const problems: FieldProblem[] = [];
    for (const key of Object.keys(input)) if (!['name', 'allowedOrigins'].includes(key)) problems.push({ field: key, code: 'field_invalid' });
    const name = input.name === undefined ? undefined : typeof input.name === 'string' ? input.name.trim() : '';
    if (name !== undefined && (!name || name.length > 80 || /[\u0000-\u001f<>]/.test(name))) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
    const origins = input.allowedOrigins === undefined ? undefined : this.checkOrigins(input.allowedOrigins, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.one(client, id, true, company);
      if (before.status === 'revoked') throw new ApiError(409, 'cdp_source_revoked');
      if (origins?.length && before.platform === 'server') throw ApiError.invalidFields([{ field: 'allowedOrigins', code: 'field_invalid' }]);
      await client.query('UPDATE cdp.sources SET name = coalesce($2, name), allowed_origins = coalesce($3, allowed_origins) WHERE id = $1', [id, name ?? null, origins ?? null]);
      const after = await this.one(client, id);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'cdp_source', id, label: after.name },
        before: { name: before.name, allowedOrigins: before.allowedOrigins.join(', ') },
        after: { name: after.name, allowedOrigins: after.allowedOrigins.join(', ') },
      });
      return after;
    });
  }

  /** DELETE /v1/cdp/sources/:id: the key stops working at once (the source and its events stay). */
  async revoke(company: CompanyContext, id: string, now = new Date()): Promise<SourceView> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.one(client, id, true, company);
      if (before.status === 'revoked') throw new ApiError(409, 'cdp_source_revoked');
      await client.query('UPDATE cdp.sources SET revoked_at = $2, revoked_by_name = $3 WHERE id = $1', [id, now, company.userName]);
      await this.audit.record(client, { action: 'revoke', record: { type: 'cdp_source', id, label: before.name }, before: { status: 'active' }, after: { status: 'revoked' } });
      return this.one(client, id);
    });
  }

  /** GET /v1/cdp/sources/:id/events: the last 50 events (no personal values: no ids, no traits). */
  async recent(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const source = await this.one(client, id, false, company);
      const { rows } = await client.query<{ id: string; type: string; name: string | null; context: Record<string, unknown>; properties: Record<string, unknown>; known: boolean; anonymous: boolean; occurred_at: Date; received_at: Date }>(
        `SELECT id, type, name, context, properties, contact_id IS NOT NULL AS known, anonymous_id IS NOT NULL AS anonymous, occurred_at, received_at
           FROM cdp.events WHERE source_id = $1 ORDER BY received_at DESC LIMIT 50`,
        [id],
      );
      return {
        source,
        items: rows.map((row) => ({
          id: row.id,
          type: row.type,
          name: row.name,
          page: (row.context.page as { path?: string } | undefined)?.path ?? null,
          propertyKeys: Object.keys(row.properties).slice(0, 20),
          known: row.known,
          occurredAt: row.occurred_at.toISOString(),
          receivedAt: row.received_at.toISOString(),
        })),
      };
    });
  }
}
