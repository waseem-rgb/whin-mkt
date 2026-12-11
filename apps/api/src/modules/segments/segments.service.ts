import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { maskEmail } from '../audit/audit-values.js';
import { AuditService } from '../audit/audit.service.js';
import type { CustomFieldType } from '../contacts/contact-input.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import {
  BASE_SQL,
  checkRules,
  type CompileContext,
  compileRules,
  consentSql,
  hasScoreRule,
  isRealtime,
  joinsByTime,
  realtimeWindowMinutes,
  Params,
  referencesOf,
  RULES_SCHEMA,
  type RuleDocument,
  SEGMENT_PURPOSES,
  type SegmentPurpose,
} from './segment-rules.js';
import type { DraftContext } from './segment-rules-guide.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop, runsBackground } from '../../background/loops.js';
import { type DeliveryHooks, registerSubscriber } from '../../eventlog/eventlog.service.js';

export type SegmentKind = 'list' | 'segment';

export type Segment = {
  id: string;
  kind: SegmentKind;
  name: string;
  description: string | null;
  brandId: string | null;
  rules: RuleDocument | null;
  marketableFor: SegmentPurpose[];
  includeNonConsented: boolean;
  status: 'active' | 'archived';
  memberCount: number;
  excludedCount: number;
  refreshedAt: string | null;
  sample: boolean;
  /** M21-06: has a minute window; joins within seconds and leaves when the window passes. */
  realtime: boolean;
  createdAt: string;
  updatedAt: string;
};

/** M21-06: the segment page's real-time figures. */
export type RealtimeStats = {
  members: number;
  joinedLastHour: number;
  leftLastHour: number;
  /** Time from the qualifying event to membership over the last 24 hours (ms); null: no joins yet. */
  latency: { p50: number | null; p95: number | null; joins: number };
  checkedAt: string;
};

export type Preview = {
  /** Match the rules (active, not erased). */
  matched: number;
  /** In the audience: matched and marketable for every purpose (unless the filter is off). */
  count: number;
  /** Left out for missing consent. */
  excluded: number;
  marketableFor: SegmentPurpose[];
  includeNonConsented: boolean;
  sample: { id: string | null; displayName: string; email: string | null; city: string | null }[];
  tookMs: number;
};

/** What later modules get when people join a segment (journeys' "segment join" trigger, M09). */
export type JoinEvent = { tenantId: string; segmentId: string; contactIds: string[] };

type SegmentRow = {
  id: string;
  kind: SegmentKind;
  name: string;
  description: string | null;
  brand_id: string | null;
  rules: RuleDocument | null;
  marketable_for: SegmentPurpose[];
  include_non_consented: boolean;
  status: 'active' | 'archived';
  member_count: number;
  excluded_count: number;
  refreshed_at: Date | null;
  sample: boolean;
  realtime: boolean;
  created_at: Date;
  updated_at: Date;
};

type Definition = Pick<SegmentRow, 'rules' | 'brand_id' | 'marketable_for' | 'include_non_consented'>;

const COLUMNS = `s.id, s.kind, s.name, s.description, s.brand_id, s.rules, s.marketable_for, s.include_non_consented, s.status,
  s.member_count, s.excluded_count, s.refreshed_at, s.sample, s.realtime, s.created_at, s.updated_at`;

const view = (row: SegmentRow, listCount?: number): Segment => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  description: row.description,
  brandId: row.brand_id,
  rules: row.rules,
  marketableFor: row.marketable_for,
  includeNonConsented: row.include_non_consented,
  status: row.status,
  memberCount: listCount ?? row.member_count,
  excludedCount: row.excluded_count,
  refreshedAt: row.refreshed_at?.toISOString() ?? null,
  sample: row.sample,
  realtime: row.realtime,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const BATCH = 500;
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** M21-06: the expiry check runs every 15 seconds; join / leave records are kept 7 days. */
export const REALTIME_EXPIRY_MS = 15_000;
const REALTIME_KEEP_DAYS = 7;

/** "Asha Rao" → "A••• R•••" (sample rows for roles without contacts:view). */
const maskName = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${[...part][0]}•••`)
    .join(' ');

/**
 * M01-06: static lists and dynamic segments. Segment membership lives in segments.memberships and
 * is kept fresh by the change queue (database triggers on contacts, consent, events and list
 * members), processed in-process shortly after commit in bounded batches; a rule edit recomputes
 * the segment (and those built on it); a daily safety recompute catches time-based rules.
 *
 * For later modules: members(), count() and onJoin() (docs/integrations/segments.md).
 */
@Injectable()
export class SegmentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Segments');
  private readonly joinHandlers: ((event: JoinEvent) => void | Promise<void>)[] = [];
  private running: Promise<number> | null = null;
  private again = false;
  private kickTimer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    // M19-01: run by the background runner (worker process; never in tests: they call processQueue() /
    // recomputeEverything() themselves). Segments never built (e.g. seeded) are built soon after start,
    // without "joined" events.
    registerLoop({ name: 'segments.queue', everyMs: 2_000, firstAfterMs: 2_000, run: () => this.processQueue() });
    registerLoop({ name: 'segments.safety-recompute', everyMs: 24 * 60 * 60_000, firstAfterMs: 24 * 60 * 60_000, leaseMs: 60 * 60_000, run: () => this.recomputeEverything() });
    registerLoop({ name: 'segments.build-new', everyMs: 60 * 60_000, firstAfterMs: 3_000, once: true, run: () => this.buildNew() });
    // M21-06: real-time segments. The event log hands every new event of a person to this subscriber
    // (people join within seconds); the expiry check lets people leave when their window passes.
    registerSubscriber({ name: 'segments.realtime', handle: (event, client, hooks) => this.onLoggedEvent(event, client, hooks) });
    registerLoop({ name: 'segments.realtime-expiry', everyMs: REALTIME_EXPIRY_MS, firstAfterMs: REALTIME_EXPIRY_MS, run: () => this.expireRealtime() });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.kickTimer) clearTimeout(this.kickTimer);
    await this.running?.catch(() => 0);
  }

  // ------------------------------------------------------------ for later modules

  /** Called after commit with the contacts that joined a segment (not on a new segment's first build). */
  onJoin(handler: (event: JoinEvent) => void | Promise<void>): void {
    this.joinHandlers.push(handler);
  }

  /**
   * The contact ids of a list or segment's audience, in pages (`after`: the last id of the previous
   * page). `marketableFor` adds purposes the members must have current consent for (a list's own
   * marketableFor applies by default; a segment's members already passed its own filter).
   */
  async members(tenantId: string, id: string, options: { marketableFor?: SegmentPurpose[]; limit?: number; after?: string } = {}): Promise<string[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { from, params, where } = await this.audienceSql(client, id, options.marketableFor);
      const limit = Math.min(Math.max(options.limit ?? 1000, 1), 10_000);
      if (options.after && isUuid(options.after)) where.push(`c.id > ${params.p(options.after, '::uuid')}`);
      const { rows } = await client.query<{ id: string }>(`SELECT c.id ${from} WHERE ${where.join(' AND ')} ORDER BY c.id LIMIT ${limit}`, params.values);
      return rows.map((row) => row.id);
    });
  }

  /** How many are in a list or segment's audience (same rules as members()). */
  async count(tenantId: string, id: string, options: { marketableFor?: SegmentPurpose[] } = {}): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const { from, params, where } = await this.audienceSql(client, id, options.marketableFor);
      const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count ${from} WHERE ${where.join(' AND ')}`, params.values);
      return rows[0]!.count;
    });
  }

  private async audienceSql(client: pg.PoolClient, id: string, marketableFor?: SegmentPurpose[]) {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<SegmentRow>(`SELECT ${COLUMNS} FROM segments.segments s WHERE s.id = $1`, [id]);
    const segment = rows[0];
    if (!segment) throw ApiError.notFound();
    const params = new Params([id]);
    const from =
      segment.kind === 'segment'
        ? 'FROM segments.memberships m JOIN contacts.contacts c ON c.id = m.contact_id'
        : 'FROM segments.list_members m JOIN contacts.contacts c ON c.id = m.contact_id';
    const where = [segment.kind === 'segment' ? 'm.segment_id = $1' : 'm.list_id = $1', BASE_SQL];
    const purposes = marketableFor ?? (segment.kind === 'list' && !segment.include_non_consented ? segment.marketable_for : []);
    where.push(consentSql(purposes, params));
    return { from, params, where };
  }

  // ------------------------------------------------------------ reading

  private visible(company: CompanyContext, params: Params): string {
    return company.brandIds === null ? 'TRUE' : `s.brand_id = ANY(${params.p(company.brandIds, '::uuid[]')})`;
  }

  private async row(client: pg.PoolClient, company: CompanyContext, kind: SegmentKind, id: string, lock = false): Promise<SegmentRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params = new Params([id, kind]);
    const { rows } = await client.query<SegmentRow>(
      `SELECT ${COLUMNS} FROM segments.segments s WHERE s.id = $1 AND s.kind = $2 AND ${this.visible(company, params)}${lock ? ' FOR UPDATE' : ''}`,
      params.values,
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private async listCounts(client: pg.PoolClient, ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const { rows } = await client.query<{ list_id: string; count: number }>(
      `SELECT m.list_id, count(*)::int AS count FROM segments.list_members m JOIN contacts.contacts c ON c.id = m.contact_id
        WHERE m.list_id = ANY($1::uuid[]) AND ${BASE_SQL} GROUP BY m.list_id`,
      [ids],
    );
    return new Map(rows.map((row) => [row.list_id, row.count]));
  }

  async list(company: CompanyContext, kind: SegmentKind, status: 'active' | 'archived' = 'active'): Promise<{ items: Segment[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params = new Params([kind, status]);
      const { rows } = await client.query<SegmentRow>(
        `SELECT ${COLUMNS} FROM segments.segments s WHERE s.kind = $1 AND s.status = $2 AND ${this.visible(company, params)} ORDER BY lower(s.name)`,
        params.values,
      );
      const counts = kind === 'list' ? await this.listCounts(client, rows.map((row) => row.id)) : new Map<string, number>();
      return { items: rows.map((row) => view(row, kind === 'list' ? (counts.get(row.id) ?? 0) : undefined)) };
    });
  }

  async get(company: CompanyContext, kind: SegmentKind, id: string): Promise<Segment> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, kind, id);
      return view(row, kind === 'list' ? ((await this.listCounts(client, [id])).get(id) ?? 0) : undefined);
    });
  }

  /** The lists and segments a contact is in (the contact profile). */
  async ofContact(company: CompanyContext, contactId: string): Promise<{ items: { id: string; kind: SegmentKind; name: string; since: string }[] }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const params = new Params([contactId]);
      const scope = company.brandIds === null ? 'TRUE' : `c.brand_ids && ${params.p(company.brandIds, '::uuid[]')}`;
      const contact = await client.query(`SELECT 1 FROM contacts.contacts c WHERE c.id = $1 AND ${scope}`, params.values);
      if (!contact.rowCount) throw ApiError.notFound();
      const visible = new Params([contactId]);
      const { rows } = await client.query<{ id: string; kind: SegmentKind; name: string; since: Date }>(
        `SELECT s.id, s.kind, s.name, x.since FROM (
           SELECT segment_id AS id, since FROM segments.memberships WHERE contact_id = $1
           UNION ALL SELECT list_id, added_at FROM segments.list_members WHERE contact_id = $1) x
         JOIN segments.segments s ON s.id = x.id WHERE s.status = 'active' AND ${this.visible(company, visible)}
         ORDER BY s.kind, lower(s.name)`,
        visible.values,
      );
      return { items: rows.map((row) => ({ id: row.id, kind: row.kind, name: row.name, since: row.since.toISOString() })) };
    });
  }

  schema() {
    return RULES_SCHEMA;
  }

  /**
   * M01-07: what an AI draft may use: the company's active custom fields and the active lists and
   * segments this person may see (Agency: their brands' only).
   */
  async draftContext(company: CompanyContext): Promise<DraftContext> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const fields = await client.query<{ key: string; label_en: string; type: CustomFieldType; options: string[] }>(
        `SELECT key, label_en, type, options FROM contacts.custom_fields WHERE status = 'active' ORDER BY position, key`,
      );
      const params = new Params();
      const refs = await client.query<{ id: string; kind: SegmentKind; name: string }>(
        `SELECT s.id, s.kind, s.name FROM segments.segments s WHERE s.status = 'active' AND ${this.visible(company, params)} ORDER BY s.kind, lower(s.name) LIMIT 60`,
        params.values,
      );
      return {
        customFields: fields.rows.map((row) => ({ key: row.key, label: row.label_en, type: row.type, options: row.options })),
        references: refs.rows.map((row) => ({ id: row.id, kind: row.kind, name: row.name })),
      };
    });
  }

  /** M01-07: the cities the company's visible contacts are in (lower case), to check AI drafts. */
  async knownCities(company: CompanyContext, cities: string[]): Promise<Set<string>> {
    if (!cities.length) return new Set();
    return this.database.inTenant(company.tenantId, async (client) => {
      const params = new Params([cities.map((city) => city.toLowerCase())]);
      const scope = company.brandIds === null ? 'TRUE' : `c.brand_ids && ${params.p(company.brandIds, '::uuid[]')}`;
      const { rows } = await client.query<{ city: string }>(`SELECT DISTINCT lower(c.city) AS city FROM contacts.contacts c WHERE lower(c.city) = ANY($1::text[]) AND ${scope}`, params.values);
      return new Set(rows.map((row) => row.city));
    });
  }

  // ------------------------------------------------------------ rules: context, checks, SQL

  private async compileContext(client: pg.PoolClient, company: CompanyContext | null, exceptId?: string): Promise<CompileContext> {
    // One query at a time on a transaction's client.
    const companyRow = await client.query<{ time_zone: string; currency: string }>('SELECT time_zone, currency FROM tenant.companies WHERE id = app.current_tenant_id()');
    const fields = await client.query<{ key: string; type: CustomFieldType }>(`SELECT key, type FROM contacts.custom_fields WHERE status = 'active'`);
    const params = new Params([exceptId ?? NOBODY]);
    const refs = await client.query<{ id: string; kind: SegmentKind; status: string }>(
      `SELECT s.id, s.kind, s.status FROM segments.segments s WHERE s.id <> $1 AND ${company ? this.visible(company, params) : 'TRUE'}`,
      params.values,
    );
    return {
      timeZone: companyRow.rows[0]?.time_zone ?? 'UTC',
      currency: companyRow.rows[0]?.currency ?? 'USD',
      customFields: new Map(fields.rows.map((row) => [row.key, row.type])),
      references: new Map(refs.rows.map((row) => [row.id, { kind: row.kind, active: row.status === 'active' }])),
    };
  }

  /** The audience condition: base (+ brand, + caller's brands) and rules; and the consent filter. */
  private conditions(definition: Definition, context: CompileContext, params: Params, scopeBrands: string[] | null = null): { matched: string; consent: string } {
    const parts = [BASE_SQL];
    if (definition.brand_id) parts.push(`${params.p(definition.brand_id, '::uuid')} = ANY(c.brand_ids)`);
    if (scopeBrands) parts.push(`c.brand_ids && ${params.p(scopeBrands, '::uuid[]')}`);
    if (definition.rules) parts.push(compileRules(definition.rules, context, params));
    const consent = definition.include_non_consented ? 'TRUE' : consentSql(definition.marketable_for, params);
    return { matched: parts.join(' AND '), consent };
  }

  /** Refuses a segment that would (through others) contain itself. */
  private async refuseCycle(client: pg.PoolClient, selfId: string | null, rules: RuleDocument): Promise<void> {
    const { rows } = await client.query<{ id: string; rules: RuleDocument }>(`SELECT id, rules FROM segments.segments WHERE kind = 'segment'`);
    const graph = new Map(rows.map((row) => [row.id, referencesOf(row.rules.root)]));
    const seen = new Set<string>();
    const stack = referencesOf(rules.root);
    while (stack.length) {
      const next = stack.pop()!;
      if (selfId && next === selfId) throw new ApiError(400, 'segment_cycle', [{ field: 'rules', code: 'segment_cycle' }]);
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(graph.get(next) ?? []));
    }
  }

  /**
   * M17 fix round (WD-222): a `score` condition shows who has a high score, so only people with
   * scores:view may preview or save one, also through a segment that is itself built on scores
   * ("member of" a score segment). AI agents and assistants never have it (their tools run without
   * scores:view). Call with CHECKED rules.
   */
  async refuseScoreRules(client: pg.PoolClient, company: CompanyContext, rules: RuleDocument | null): Promise<void> {
    if (!rules || company.permissions.includes('scores:view')) return;
    if (hasScoreRule(rules)) throw new ApiError(403, 'segment_score_forbidden', [{ field: 'rules', code: 'segment_score_forbidden' }]);
    const seen = new Set<string>();
    let next = referencesOf(rules.root);
    for (let round = 0; next.length && round < 20; round += 1) {
      const ids = next.filter((id) => !seen.has(id));
      ids.forEach((id) => seen.add(id));
      if (!ids.length) break;
      const { rows } = await client.query<{ rules: RuleDocument }>(`SELECT rules FROM segments.segments WHERE kind = 'segment' AND rules IS NOT NULL AND id = ANY($1::uuid[])`, [ids]);
      if (rows.some((row) => hasScoreRule(row.rules))) throw new ApiError(403, 'segment_score_forbidden', [{ field: 'rules', code: 'segment_score_forbidden' }]);
      next = rows.flatMap((row) => referencesOf(row.rules.root));
    }
  }

  // ------------------------------------------------------------ writing

  private checkBody(company: CompanyContext, kind: SegmentKind, body: unknown, current: SegmentRow | null) {
    const input = objectWithOnly(body, kind === 'segment' ? ['name', 'description', 'brandId', 'rules', 'marketableFor', 'includeNonConsented'] : ['name', 'description', 'brandId']);
    const problems: FieldProblem[] = [];
    let name = current?.name ?? '';
    if (input.name !== undefined || !current) {
      if (typeof input.name !== 'string' || !input.name.trim()) problems.push({ field: 'name', code: 'field_required' });
      else if (input.name.trim().length > 120) problems.push({ field: 'name', code: 'field_too_long' });
      else name = input.name.trim();
    }
    let description = current?.description ?? null;
    if (input.description !== undefined) {
      if (input.description !== null && typeof input.description !== 'string') problems.push({ field: 'description', code: 'field_invalid' });
      else if (typeof input.description === 'string' && input.description.length > 500) problems.push({ field: 'description', code: 'field_too_long' });
      else description = (input.description as string | null)?.trim() || null;
    }
    let brandId = current?.brand_id ?? null;
    if (input.brandId !== undefined && !current) {
      if (input.brandId !== null && !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
      else brandId = (input.brandId as string | null) ?? null;
    }
    // Agency members work only with their brands: a brand is required and must be one of theirs.
    if (!current && company.brandIds !== null && (!brandId || !company.brandIds.includes(brandId))) problems.push({ field: 'brandId', code: 'invalid_choice' });
    let marketableFor = current?.marketable_for ?? (['email'] as SegmentPurpose[]);
    if (input.marketableFor !== undefined) {
      const value = input.marketableFor;
      if (!Array.isArray(value) || !value.length || value.some((item) => !(SEGMENT_PURPOSES as readonly unknown[]).includes(item))) problems.push({ field: 'marketableFor', code: 'invalid_choice' });
      else marketableFor = [...new Set(value as SegmentPurpose[])];
    }
    let includeNonConsented = current?.include_non_consented ?? false;
    if (input.includeNonConsented !== undefined) {
      if (typeof input.includeNonConsented !== 'boolean') problems.push({ field: 'includeNonConsented', code: 'field_invalid' });
      else includeNonConsented = input.includeNonConsented;
    }
    if (includeNonConsented && includeNonConsented !== (current?.include_non_consented ?? false) && !company.permissions.includes('segments:include-non-consented')) {
      throw new ApiError(403, 'segment_consent_filter_locked');
    }
    const rules = input.rules !== undefined ? input.rules : (current?.rules ?? (kind === 'segment' ? undefined : null));
    if (kind === 'segment' && rules === undefined) problems.push({ field: 'rules', code: 'field_required' });
    return { problems, name, description, brandId, marketableFor, includeNonConsented, rules: rules as RuleDocument | null, rulesChanged: input.rules !== undefined };
  }

  private async checkBrand(client: pg.PoolClient, brandId: string | null): Promise<void> {
    if (!brandId) return;
    const { rowCount } = await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
  }

  async create(company: CompanyContext, kind: SegmentKind, body: unknown): Promise<Segment> {
    const checked = this.checkBody(company, kind, body, null);
    const id = await this.database
      .inTenant(company.tenantId, async (client) => {
        const context = await this.compileContext(client, company);
        const problems = [...checked.problems, ...(kind === 'segment' && checked.rules !== undefined ? checkRules(checked.rules, context) : [])];
        if (problems.length) throw ApiError.invalidFields(problems);
        if (kind === 'segment') await this.refuseScoreRules(client, company, checked.rules);
        await this.checkBrand(client, checked.brandId);
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO segments.segments (kind, name, description, brand_id, rules, marketable_for, include_non_consented, created_by, updated_by, realtime)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9) RETURNING id`,
          [kind, checked.name, checked.description, checked.brandId, kind === 'segment' ? JSON.stringify(checked.rules) : null, checked.marketableFor, checked.includeNonConsented, company.userId, kind === 'segment' && isRealtime(checked.rules ?? null)],
        );
        const created = rows[0]!.id;
        await this.audit.record(client, {
          action: 'create',
          record: { type: kind === 'segment' ? 'segment' : 'contact_list', id: created, label: checked.name },
          after: { name: checked.name, brandId: checked.brandId, marketableFor: checked.marketableFor, includeNonConsented: checked.includeNonConsented, rules: kind === 'segment' ? JSON.stringify(checked.rules) : null },
        });
        return created;
      })
      .catch(nameTaken);
    // The first build writes no "joined" events: everyone would "join" at once.
    if (kind === 'segment') await this.recompute(company.tenantId, id, { events: false });
    return this.get(company, kind, id);
  }

  async update(company: CompanyContext, kind: SegmentKind, id: string, body: unknown): Promise<Segment> {
    let recompute = false;
    await this.database
      .inTenant(company.tenantId, async (client) => {
        const current = await this.row(client, company, kind, id, true);
        if (current.status !== 'active') throw new ApiError(409, 'segment_archived');
        const checked = this.checkBody(company, kind, body, current);
        const context = await this.compileContext(client, company, id);
        const problems = [...checked.problems, ...(kind === 'segment' && checked.rulesChanged ? checkRules(checked.rules, context) : [])];
        if (problems.length) throw ApiError.invalidFields(problems);
        if (kind === 'segment' && checked.rulesChanged) await this.refuseScoreRules(client, company, checked.rules);
        if (kind === 'segment' && checked.rulesChanged) await this.refuseCycle(client, id, checked.rules!);
        await client.query(
          `UPDATE segments.segments SET name = $2, description = $3, rules = $4, marketable_for = $5, include_non_consented = $6, updated_by = $7, updated_at = now(), realtime = $8 WHERE id = $1`,
          [id, checked.name, checked.description, kind === 'segment' ? JSON.stringify(checked.rules) : null, checked.marketableFor, checked.includeNonConsented, company.userId, kind === 'segment' && isRealtime(checked.rules ?? null)],
        );
        recompute =
          kind === 'segment' &&
          (checked.rulesChanged || checked.marketableFor.join() !== current.marketable_for.join() || checked.includeNonConsented !== current.include_non_consented);
        await this.audit.record(client, {
          action: 'update',
          record: { type: kind === 'segment' ? 'segment' : 'contact_list', id, label: checked.name },
          before: { name: current.name, description: current.description, marketableFor: current.marketable_for, includeNonConsented: current.include_non_consented, rules: current.rules ? JSON.stringify(current.rules) : null },
          after: { name: checked.name, description: checked.description, marketableFor: checked.marketableFor, includeNonConsented: checked.includeNonConsented, rules: checked.rules ? JSON.stringify(checked.rules) : null },
        });
      })
      .catch(nameTaken);
    if (recompute) await this.recomputeFrom(company.tenantId, id);
    return this.get(company, kind, id);
  }

  /** A copy (with the name given), built at once. */
  async duplicate(company: CompanyContext, kind: SegmentKind, id: string, body: unknown): Promise<Segment> {
    const { name } = objectWithOnly(body, ['name']);
    const source = await this.get(company, kind, id);
    return this.create(company, kind, {
      name,
      description: source.description,
      brandId: source.brandId,
      ...(kind === 'segment' ? { rules: source.rules, marketableFor: source.marketableFor, includeNonConsented: source.includeNonConsented && company.permissions.includes('segments:include-non-consented') } : {}),
    });
  }

  /** Archive or restore: { status }. A list or segment used by an active segment's rules stays. */
  async setStatus(company: CompanyContext, kind: SegmentKind, id: string, body: unknown): Promise<Segment> {
    const { status } = objectWithOnly(body, ['status']);
    if (status !== 'active' && status !== 'archived') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    let rebuild = false;
    await this.database
      .inTenant(company.tenantId, async (client) => {
        const row = await this.row(client, company, kind, id, true);
        if (row.status === status) return;
        if (status === 'archived') {
          const { rows } = await client.query<{ rules: RuleDocument }>(`SELECT rules FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND id <> $1`, [id]);
          if (rows.some((other) => referencesOf(other.rules.root).includes(id))) throw new ApiError(409, 'segment_in_use');
          if (kind === 'segment') await client.query('DELETE FROM segments.memberships WHERE segment_id = $1', [id]);
          await client.query(`UPDATE segments.segments SET status = 'archived', member_count = 0, updated_by = $2, updated_at = now() WHERE id = $1`, [id, company.userId]);
        } else {
          await client.query(`UPDATE segments.segments SET status = 'active', updated_by = $2, updated_at = now() WHERE id = $1`, [id, company.userId]);
          rebuild = kind === 'segment';
        }
        await this.audit.record(client, { action: status === 'archived' ? 'archive' : 'restore', record: { type: kind === 'segment' ? 'segment' : 'contact_list', id, label: row.name } });
      })
      .catch(nameTaken);
    if (rebuild) await this.recompute(company.tenantId, id, { events: false });
    return this.get(company, kind, id);
  }

  // ------------------------------------------------------------ preview

  /** Rules → count, excluded count and 20 sample contacts (masked without contacts:view). */
  async preview(company: CompanyContext, body: unknown): Promise<Preview> {
    const started = performance.now();
    const input = objectWithOnly(body, ['rules', 'marketableFor', 'includeNonConsented', 'brandId', 'segmentId']);
    const checked = this.checkBody(company, 'segment', { rules: input.rules, marketableFor: input.marketableFor, includeNonConsented: input.includeNonConsented, name: 'preview', brandId: input.brandId ?? (company.brandIds?.[0] ?? null) }, null);
    // Previewing with the filter off is allowed only for those who may save it so.
    return this.database.inTenant(company.tenantId, async (client) => {
      const context = await this.compileContext(client, company, isUuid(input.segmentId) ? input.segmentId : undefined);
      const problems = [...checked.problems, ...checkRules(checked.rules, context)];
      if (problems.length) throw ApiError.invalidFields(problems);
      await this.refuseScoreRules(client, company, checked.rules);
      if (isUuid(input.segmentId)) await this.refuseCycle(client, input.segmentId, checked.rules!);
      await client.query(`SET LOCAL statement_timeout = '15s'`);
      const params = new Params();
      const definition: Definition = { rules: checked.rules, brand_id: checked.brandId, marketable_for: checked.marketableFor, include_non_consented: checked.includeNonConsented };
      const { matched, consent } = this.conditions(definition, context, params, company.brandIds);
      const counts = await client.query<{ matched: number; included: number }>(
        `SELECT count(*)::int AS matched, count(*) FILTER (WHERE ${consent})::int AS included FROM contacts.contacts c WHERE ${matched}`,
        params.values,
      );
      const sample = await client.query<{ id: string; display_name: string; email: string | null; city: string | null }>(
        `SELECT c.id, c.display_name, c.email, c.city FROM contacts.contacts c WHERE ${matched} AND ${consent} ORDER BY lower(c.display_name), c.id LIMIT 20`,
        params.values,
      );
      const full = company.permissions.includes('contacts:view');
      const { matched: total, included } = counts.rows[0]!;
      return {
        matched: total,
        count: included,
        excluded: total - included,
        marketableFor: checked.marketableFor,
        includeNonConsented: checked.includeNonConsented,
        sample: sample.rows.map((row) =>
          full
            ? { id: row.id, displayName: row.display_name, email: row.email, city: row.city }
            : { id: null, displayName: maskName(row.display_name), email: row.email && maskEmail(row.email), city: row.city },
        ),
        tookMs: Math.round(performance.now() - started),
      };
    });
  }

  // ------------------------------------------------------------ static list membership

  /** { contactIds } (up to 1000) or { importId }: adds the caller's visible, active contacts. */
  async addListMembers(company: CompanyContext, id: string, body: unknown): Promise<{ added: number; skipped: number }> {
    const input = objectWithOnly(body, ['contactIds', 'importId']);
    const ids = input.contactIds;
    if (input.importId === undefined && (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(isUuid))) {
      throw ApiError.invalidFields([{ field: 'contactIds', code: Array.isArray(ids) && ids.length > 1000 ? 'list_too_many_contacts' : 'field_invalid' }]);
    }
    if (input.importId !== undefined && (ids !== undefined || !isUuid(input.importId))) throw ApiError.invalidFields([{ field: 'importId', code: 'invalid_choice' }]);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const list = await this.row(client, company, 'list', id);
      if (list.status !== 'active') throw new ApiError(409, 'segment_archived');
      const params = new Params([id, company.userId]);
      const where = [BASE_SQL];
      if (input.importId !== undefined) where.push(`c.import_id = ${params.p(input.importId, '::uuid')}`);
      else where.push(`c.id = ANY(${params.p([...new Set(ids as string[])], '::uuid[]')})`);
      if (company.brandIds !== null) where.push(`c.brand_ids && ${params.p(company.brandIds, '::uuid[]')}`);
      if (list.brand_id) where.push(`${params.p(list.brand_id, '::uuid')} = ANY(c.brand_ids)`);
      const { rowCount } = await client.query(
        `INSERT INTO segments.list_members (list_id, contact_id, added_by) SELECT $1, c.id, $2 FROM contacts.contacts c WHERE ${where.join(' AND ')}
         ON CONFLICT DO NOTHING`,
        params.values,
      );
      const asked = input.importId !== undefined ? (rowCount ?? 0) : new Set(ids as string[]).size;
      await this.audit.record(client, { action: 'update', record: { type: 'contact_list', id, label: list.name }, after: { added: rowCount ?? 0, importId: (input.importId as string) ?? null } });
      return { added: rowCount ?? 0, skipped: Math.max(asked - (rowCount ?? 0), 0) };
    });
    this.kick();
    return result;
  }

  /** { contactIds } */
  async removeListMembers(company: CompanyContext, id: string, body: unknown): Promise<{ removed: number }> {
    const { contactIds } = objectWithOnly(body, ['contactIds']);
    if (!Array.isArray(contactIds) || !contactIds.length || contactIds.length > 1000 || !contactIds.every(isUuid)) throw ApiError.invalidFields([{ field: 'contactIds', code: 'field_invalid' }]);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const list = await this.row(client, company, 'list', id);
      const { rowCount } = await client.query('DELETE FROM segments.list_members WHERE list_id = $1 AND contact_id = ANY($2::uuid[])', [id, contactIds]);
      await this.audit.record(client, { action: 'update', record: { type: 'contact_list', id, label: list.name }, after: { removed: rowCount ?? 0 } });
      return { removed: rowCount ?? 0 };
    });
    this.kick();
    return result;
  }

  // ------------------------------------------------------------ refresh

  /** Processes queued changes soon (debounced). */
  kick(): void {
    // Only where background work runs; elsewhere the worker's segments.queue loop picks the change up.
    if (!runsBackground() || this.kickTimer) return;
    this.kickTimer = setTimeout(() => {
      this.kickTimer = null;
      void this.processQueue().catch((error: Error) => this.logger.warn(`Segment refresh failed: ${error.message.split('\n')[0]}`));
    }, 300);
    this.kickTimer.unref();
  }

  /** Works through the change queue of every company (bounded batches). Returns contacts checked. */
  async processQueue(): Promise<number> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let total = 0;
      do {
        this.again = false;
        const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT segments.companies_with_changes() AS id'))).rows);
        for (const row of rows) total += await this.processCompany(row.id);
      } while (this.again);
      return total;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async processCompany(tenantId: string): Promise<number> {
    let total = 0;
    for (let round = 0; round < 200; round += 1) {
      const joined: JoinEvent[] = [];
      const checked = await this.database.inTenant(tenantId, async (client) => {
        const { rows } = await client.query<{ contact_id: string }>(
          `DELETE FROM segments.changes WHERE id IN (SELECT id FROM segments.changes ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING contact_id`,
        );
        const ids = [...new Set(rows.map((row) => row.contact_id))];
        if (ids.length) joined.push(...(await this.refreshContacts(client, tenantId, ids)));
        return rows.length;
      });
      await this.emit(joined);
      total += checked;
      if (checked < BATCH) break;
    }
    return total;
  }

  /** Active segments, those others are built on first. */
  private async ordered(client: pg.PoolClient): Promise<SegmentRow[]> {
    const { rows } = await client.query<SegmentRow>(`SELECT ${COLUMNS} FROM segments.segments s WHERE s.kind = 'segment' AND s.status = 'active' ORDER BY s.created_at, s.id`);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const out: SegmentRow[] = [];
    const done = new Set<string>();
    const visit = (row: SegmentRow, path: Set<string>) => {
      if (done.has(row.id) || path.has(row.id)) return;
      path.add(row.id);
      for (const ref of referencesOf(row.rules!.root)) {
        const dependency = byId.get(ref);
        if (dependency) visit(dependency, path);
      }
      done.add(row.id);
      out.push(row);
    };
    for (const row of rows) visit(row, new Set());
    return out;
  }

  /** Re-checks these contacts against every active segment (or only the real-time ones). */
  private async refreshContacts(client: pg.PoolClient, tenantId: string, ids: string[], only?: SegmentRow | SegmentRow[], tally?: { left: number }): Promise<JoinEvent[]> {
    const segments = Array.isArray(only) ? only : only ? [only] : await this.ordered(client);
    if (!segments.length) return [];
    const context = await this.compileContext(client, null);
    const joined: JoinEvent[] = [];
    for (const segment of segments) {
      const params = new Params([ids]);
      const { matched, consent } = this.conditions(segment, context, params);
      const now = await client.query<{ id: string }>(`SELECT c.id FROM contacts.contacts c WHERE c.id = ANY($1::uuid[]) AND ${matched} AND ${consent}`, params.values);
      const before = await client.query<{ contact_id: string }>('SELECT contact_id FROM segments.memberships WHERE segment_id = $1 AND contact_id = ANY($2::uuid[])', [segment.id, ids]);
      const inNow = new Set(now.rows.map((row) => row.id));
      const inBefore = new Set(before.rows.map((row) => row.contact_id));
      let joins = [...inNow].filter((id) => !inBefore.has(id));
      let leaves = [...inBefore].filter((id) => !inNow.has(id));
      if (!joins.length && !leaves.length) continue;
      // RETURNING: the change queue and the real-time subscriber may check the same person at once;
      // only the one that really changed the membership writes the timeline and the figures.
      if (joins.length) joins = (await client.query<{ contact_id: string }>('INSERT INTO segments.memberships (segment_id, contact_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING RETURNING contact_id', [segment.id, joins])).rows.map((row) => row.contact_id);
      if (leaves.length) leaves = (await client.query<{ contact_id: string }>('DELETE FROM segments.memberships WHERE segment_id = $1 AND contact_id = ANY($2::uuid[]) RETURNING contact_id', [segment.id, leaves])).rows.map((row) => row.contact_id);
      if (!joins.length && !leaves.length) continue;
      await this.timeline(client, segment, joins, leaves);
      if (segment.realtime) await this.recordMoves(client, segment.id, joins, leaves);
      if (tally) tally.left += leaves.length;
      await client.query('UPDATE segments.segments SET member_count = (SELECT count(*) FROM segments.memberships WHERE segment_id = $1) WHERE id = $1', [segment.id]);
      if (joins.length) joined.push({ tenantId, segmentId: segment.id, contactIds: joins });
    }
    return joined;
  }

  /** "Joined segment X" / "Left segment X" on the timeline (no personal data in the summary). */
  private async timeline(client: pg.PoolClient, segment: Pick<SegmentRow, 'id' | 'name'>, joins: string[], leaves: string[]): Promise<void> {
    const summary = JSON.stringify({ segmentId: segment.id, segment: segment.name.slice(0, 120) });
    for (const [type, ids] of [
      ['segment_joined', joins],
      ['segment_left', leaves],
    ] as const) {
      if (ids.length) await client.query(`INSERT INTO contacts.events (contact_id, type, summary, source) SELECT unnest($1::uuid[]), $2, $3::jsonb, 'segments'`, [ids, type, summary]);
    }
  }

  /** Rebuilds one segment's membership from its rules; counts and excluded count too. */
  async recompute(tenantId: string, segmentId: string, options: { events: boolean }): Promise<{ joined: number; left: number }> {
    const joined: JoinEvent[] = [];
    const result = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<SegmentRow>(`SELECT ${COLUMNS} FROM segments.segments s WHERE s.id = $1 AND s.kind = 'segment' AND s.status = 'active'`, [segmentId]);
      const segment = rows[0];
      if (!segment) return { joined: 0, left: 0 };
      const context = await this.compileContext(client, null);
      const params = new Params([segmentId]);
      const { matched, consent } = this.conditions(segment, context, params);
      const diff = await client.query<{ joined: string[] | null; left: string[] | null; matched: number; included: number }>(
        `WITH matched AS MATERIALIZED (SELECT c.id, (${consent}) AS ok FROM contacts.contacts c WHERE ${matched}),
              joined AS (INSERT INTO segments.memberships (segment_id, contact_id) SELECT $1, id FROM matched WHERE ok ON CONFLICT DO NOTHING RETURNING contact_id),
              gone AS (DELETE FROM segments.memberships m WHERE m.segment_id = $1 AND NOT EXISTS (SELECT 1 FROM matched x WHERE x.id = m.contact_id AND x.ok) RETURNING contact_id)
         SELECT (SELECT array_agg(contact_id) FROM joined) AS joined, (SELECT array_agg(contact_id) FROM gone) AS left,
                (SELECT count(*)::int FROM matched) AS matched, (SELECT count(*)::int FROM matched WHERE ok) AS included`,
        params.values,
      );
      const { joined: joins, left: leaves, matched: total, included } = diff.rows[0]!;
      if (options.events) await this.timeline(client, segment, joins ?? [], leaves ?? []);
      if (options.events && segment.realtime) await this.recordMoves(client, segment.id, joins ?? [], leaves ?? []);
      await client.query('UPDATE segments.segments SET member_count = $2, excluded_count = $3, refreshed_at = now() WHERE id = $1', [segmentId, included, total - included]);
      if (options.events && joins?.length) joined.push({ tenantId, segmentId, contactIds: joins });
      return { joined: joins?.length ?? 0, left: leaves?.length ?? 0 };
    });
    await this.emit(joined);
    return result;
  }

  /** After a rule edit: this segment, then every segment built on it (in order). */
  private async recomputeFrom(tenantId: string, segmentId: string): Promise<void> {
    const order = await this.database.inTenant(tenantId, (client) => this.ordered(client));
    const affected = new Set([segmentId]);
    for (const segment of order) {
      if (segment.id !== segmentId && !referencesOf(segment.rules!.root).some((ref) => affected.has(ref))) continue;
      affected.add(segment.id);
      await this.recompute(tenantId, segment.id, { events: true });
    }
  }

  /** The safety recompute (daily): every active segment of every company, in order. */
  async recomputeEverything(): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT segments.companies_with_segments() AS id'))).rows);
    let count = 0;
    for (const { id: tenantId } of rows) {
      const order = await this.database.inTenant(tenantId, (client) => this.ordered(client));
      for (const segment of order) {
        await this.recompute(tenantId, segment.id, { events: true });
        count += 1;
      }
    }
    return count;
  }

  /** Builds segments that were never built (seeded or restored from a backup), without events. */
  async buildNew(): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT segments.companies_with_segments() AS id'))).rows);
    let count = 0;
    for (const { id: tenantId } of rows) {
      const order = await this.database.inTenant(tenantId, (client) => this.ordered(client));
      for (const segment of order.filter((item) => !item.refreshed_at)) {
        await this.recompute(tenantId, segment.id, { events: false });
        count += 1;
      }
    }
    return count;
  }

  // ------------------------------------------------------------ M21-06 real-time segments

  /**
   * Joins and leaves of a real-time segment, for its page. A join's latency is the time from the
   * person's latest recorded activity (the qualifying event) to now.
   */
  private async recordMoves(client: pg.PoolClient, segmentId: string, joins: string[], leaves: string[]): Promise<void> {
    if (joins.length) {
      await client.query(
        `INSERT INTO segments.realtime_moves (segment_id, contact_id, kind, latency_ms)
         SELECT $1, j.id, 'entered',
                (SELECT greatest(0, round(extract(epoch FROM clock_timestamp() - max(e.recorded_at)) * 1000))::int
                   FROM contacts.events e WHERE e.contact_id = j.id AND e.recorded_at > clock_timestamp() - interval '1 day' AND e.type NOT IN ('segment_joined', 'segment_left'))
           FROM unnest($2::uuid[]) AS j(id)`,
        [segmentId, joins],
      );
    }
    if (leaves.length) await client.query(`INSERT INTO segments.realtime_moves (segment_id, contact_id, kind) SELECT $1, unnest($2::uuid[]), 'left'`, [segmentId, leaves]);
  }

  /**
   * The event-log subscriber: a person did something, so check them against the real-time segments
   * now. Fix round 1: an event is checked against each real-time segment whose own minute window it
   * still falls in (so a delivery backlog shorter than the window loses no join), and join handlers
   * run only after the delivery's transaction commits (never on a rollback, once per join).
   */
  async onLoggedEvent(event: { tenantId: string; contactId: string | null; name: string; recordedAt: Date }, client: pg.PoolClient, hooks?: DeliveryHooks): Promise<void> {
    if (!event.contactId || event.name.startsWith('segment.')) return;
    const any = await client.query("SELECT 1 FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND realtime LIMIT 1");
    if (!any.rowCount) return;
    const age = Date.now() - event.recordedAt.getTime();
    const segments = (await this.ordered(client)).filter((segment) => segment.realtime && age <= realtimeWindowMinutes(segment.rules) * 60_000);
    if (!segments.length) return;
    const joined = await this.refreshContacts(client, event.tenantId, [event.contactId], segments);
    if (joined.length) hooks?.afterCommit(() => this.emit(joined));
  }

  /**
   * Every 15 seconds: members of real-time segments are re-checked (they leave when their window
   * passes); a segment people can join just because time passes ("did not … in the last N
   * minutes") is rebuilt. Old join / leave records are removed.
   */
  async expireRealtime(): Promise<number> {
    const companies = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT segments.companies_with_realtime() AS id'))).rows);
    let changed = 0;
    for (const { id: tenantId } of companies) {
      const segments = await this.database.inTenant(tenantId, async (client) => (await this.ordered(client)).filter((segment) => segment.realtime));
      for (const segment of segments) {
        if (joinsByTime(segment.rules)) {
          const result = await this.recompute(tenantId, segment.id, { events: true });
          changed += result.joined + result.left;
          continue;
        }
        const joined: JoinEvent[] = [];
        changed += await this.database.inTenant(tenantId, async (client) => {
          const members = (await client.query<{ contact_id: string }>('SELECT contact_id FROM segments.memberships WHERE segment_id = $1', [segment.id])).rows.map((row) => row.contact_id);
          const tally = { left: 0 };
          for (let start = 0; start < members.length; start += BATCH) joined.push(...(await this.refreshContacts(client, tenantId, members.slice(start, start + BATCH), segment, tally)));
          return tally.left;
        });
        await this.emit(joined);
      }
      await this.database.inTenant(tenantId, (client) => client.query(`DELETE FROM segments.realtime_moves WHERE at < now() - make_interval(days => ${REALTIME_KEEP_DAYS})`));
    }
    return changed;
  }

  /** GET /v1/segments/{id}/realtime: members now, joins / leaves in the last hour, latency p50 / p95. */
  async realtimeStats(company: CompanyContext, id: string): Promise<RealtimeStats> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const segment = await this.row(client, company, 'segment', id);
      const { rows } = await client.query<{ members: number; joined: number; left: number; p50: number | null; p95: number | null; joins: number }>(
        `SELECT (SELECT count(*)::int FROM segments.memberships WHERE segment_id = $1) AS members,
                (SELECT count(*)::int FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'entered' AND at > now() - interval '1 hour') AS joined,
                (SELECT count(*)::int FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'left' AND at > now() - interval '1 hour') AS left,
                l.p50, l.p95, l.joins
           FROM (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms))::int AS p50,
                        round(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms))::int AS p95, count(*)::int AS joins
                   FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'entered' AND latency_ms IS NOT NULL AND at > now() - interval '24 hours') l`,
        [segment.id],
      );
      const row = rows[0]!;
      return { members: row.members, joinedLastHour: row.joined, leftLastHour: row.left, latency: { p50: row.p50, p95: row.p95, joins: row.joins }, checkedAt: new Date().toISOString() };
    });
  }

  private async emit(events: JoinEvent[]): Promise<void> {
    for (const event of events) {
      for (const handler of this.joinHandlers) {
        try {
          await handler(event);
        } catch (error) {
          this.logger.warn(`A segment join handler failed: ${(error as Error).message.split('\n')[0]}`);
        }
      }
    }
  }
}

function nameTaken(error: unknown): never {
  if ((error as { code?: string; constraint?: string }).code === '23505' && (error as { constraint?: string }).constraint === 'segments_name_unique') {
    throw new ApiError(409, 'segment_name_taken', [{ field: 'name', code: 'segment_name_taken' }]);
  }
  throw error;
}
