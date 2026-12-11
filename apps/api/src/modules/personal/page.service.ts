// M26-04: website and app personalisation (WD-354). Placements per brand: a banner or a pop-up that
// shows a content block's version on pages matching a path, or a product sort for a page. One SDK
// call (POST /v1/public/cdp/personalise) answers for a page: the banners' versions, the page's
// products re-ordered by the person's recommendations (out of stock last; the control group keeps
// the site's order) and at most one pop-up. A pop-up is a message: it passes the Compliance guard and
// the Send Governor (in-app channel; promotional needs in-app consent) and is given at most once per
// person per chosen number of days. Public keys find the person only from their own visitor id.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { parseSdkBody, type SdkMeta, sdkPerson, sdkSource } from '../cdp/sdk-person.js';
import { ComplianceGuardService } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { MOVES, readControl, sdkIds, type Status, visibleBrand } from './blocks.service.js';
import { type DecisionInput, DecisionsService, since } from './decisions.service.js';
import { loadPerson } from './person-context.js';
import { anonymous, type BlockText, chooseVariant, inControl, type Language, LANGUAGES, type PersonContext, textIn, type Variant } from './personal-rules.js';
import { RecoService } from './reco.service.js';

export const PLACEMENT_KINDS = ['banner', 'popup', 'product_sort'] as const;
const PAGE = /^(\*|\/[A-Za-z0-9/_.~-]{0,199}\*?)$/;
const PATH = /^\/[^\s?#]{0,500}$/;

type PlacementRow = {
  id: string;
  brand_id: string;
  name: string;
  kind: (typeof PLACEMENT_KINDS)[number];
  page: string;
  block_id: string | null;
  category: 'promotional' | 'service';
  every_days: number;
  control_pct: number;
  status: Status;
  created_at: Date;
  updated_at: Date;
};
type BlockRow = { id: string; key: string; name: string; control_pct: number; variants: Variant[]; status: Status };

const view = (row: PlacementRow, seen: { people: number; control: number } = { people: 0, control: 0 }) => ({
  id: row.id,
  brandId: row.brand_id,
  name: row.name,
  kind: row.kind,
  page: row.page,
  blockId: row.block_id,
  category: row.category,
  everyDays: row.every_days,
  controlPct: row.control_pct,
  status: row.status,
  seen,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Does a page path match a placement's page ("*", "/shop", "/shop*")? */
export function pageMatches(page: string, path: string): boolean {
  if (page === '*') return true;
  if (page.endsWith('*')) return path.startsWith(page.slice(0, -1));
  return path === page || path === `${page}/`;
}

@Injectable()
export class PageService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
    @Inject(RecoService) private readonly reco: RecoService,
  ) {}

  /** GET /v1/personal/placements: placements (not archived) with how many people saw each, and the control group. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<PlacementRow>(`SELECT * FROM personal.placements WHERE status <> 'archived' ORDER BY updated_at DESC LIMIT 200`)).rows.filter((row) => visibleBrand(company, row.brand_id));
      const counts = rows.length
        ? (
            await client.query<{ subject_id: string; people: number; control: number }>(
              `SELECT subject_id, count(DISTINCT coalesce(contact_id::text, id::text))::int AS people, count(DISTINCT contact_id) FILTER (WHERE arm = 'control')::int AS control
                 FROM personal.decisions WHERE kind = 'page' AND subject_id = ANY($1::uuid[]) GROUP BY subject_id`,
              [rows.map((row) => row.id)],
            )
          ).rows
        : [];
      const seen = new Map(counts.map((row) => [row.subject_id, { people: row.people, control: row.control }]));
      return { items: rows.map((row) => view(row, seen.get(row.id))) };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: PlacementRow | null) {
    const input = objectWithOnly(body, ['brandId', 'name', 'kind', 'page', 'blockId', 'category', 'everyDays', 'controlPct']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial && (!visibleBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const kind = (partial ? partial.kind : input.kind) as PlacementRow['kind'];
    if (!(PLACEMENT_KINDS as readonly string[]).includes(kind)) problems.push({ field: 'kind', code: 'invalid_choice' });
    const page = typeof input.page === 'string' ? input.page.trim() : (partial?.page ?? '');
    if (!PAGE.test(page)) problems.push({ field: 'page', code: page ? 'field_invalid' : 'field_required' });
    let blockId = input.blockId === undefined ? (partial?.block_id ?? null) : typeof input.blockId === 'string' && input.blockId ? input.blockId : null;
    if (kind === 'product_sort') blockId = null;
    else if (!blockId) problems.push({ field: 'blockId', code: 'field_required' });
    else if (!isUuid(blockId) || !(await client.query(`SELECT 1 FROM personal.blocks WHERE id = $1 AND brand_id = $2 AND status <> 'archived'`, [blockId, brandId])).rowCount) problems.push({ field: 'blockId', code: 'invalid_choice' });
    const category = (input.category ?? partial?.category ?? 'promotional') as PlacementRow['category'];
    if (category !== 'promotional' && category !== 'service') problems.push({ field: 'category', code: 'invalid_choice' });
    let everyDays = partial?.every_days ?? 7;
    if (input.everyDays !== undefined) {
      if (typeof input.everyDays !== 'number' || !Number.isInteger(input.everyDays) || input.everyDays < 1 || input.everyDays > 365) problems.push({ field: 'everyDays', code: 'field_invalid' });
      else everyDays = input.everyDays;
    }
    const controlPct = readControl(input.controlPct, partial?.control_pct ?? null, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, name, kind, page, blockId, category, everyDays, controlPct };
  }

  /** POST /v1/personal/placements (content:edit). */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      const row = (
        await client.query<PlacementRow>(
          `INSERT INTO personal.placements (brand_id, name, kind, page, block_id, category, every_days, control_pct, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [value.brandId, value.name, value.kind, value.page, value.blockId, value.category, value.everyDays, value.controlPct, company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'personal_placement', id: row.id, label: row.name }, after: { kind: row.kind, page: row.page, blockId: row.block_id, category: row.category, everyDays: row.every_days, controlPct: row.control_pct } });
      return view(row);
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<PlacementRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<PlacementRow>('SELECT * FROM personal.placements WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/personal/placements/:id (content:edit). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'archived') throw new ApiError(409, 'personal_archived');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<PlacementRow>(`UPDATE personal.placements SET name = $2, page = $3, block_id = $4, category = $5, every_days = $6, control_pct = $7, updated_at = now() WHERE id = $1 RETURNING *`, [
          id,
          value.name,
          value.page,
          value.blockId,
          value.category,
          value.everyDays,
          value.controlPct,
        ])
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'personal_placement', id, label: row.name },
        before: { name: before.name, page: before.page, blockId: before.block_id, category: before.category, everyDays: before.every_days, controlPct: before.control_pct },
        after: { name: row.name, page: row.page, blockId: row.block_id, category: row.category, everyDays: row.every_days, controlPct: row.control_pct },
      });
      return view(row);
    });
  }

  /** POST /v1/personal/placements/:id/status (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as Status;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'personal_status_not_allowed');
      const row = (await client.query<PlacementRow>('UPDATE personal.placements SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'personal_placement', id, label: row.name }, before: { status: before.status }, after: { status } });
      return view(row);
    });
  }

  /**
   * POST /v1/public/cdp/personalise { writeKey, page, products?, language?, userId? (server keys),
   * anonymousId?, deviceId? }: the page's banners, product order and at most one pop-up for this visitor.
   */
  async personalise(raw: unknown, meta: SdkMeta, now = new Date()) {
    const start = performance.now();
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'page', 'products', 'language', 'userId', 'anonymousId', 'deviceId']);
    const problems: FieldProblem[] = [];
    const path = typeof body.page === 'string' ? body.page.split(/[?#]/)[0]! : '';
    if (!PATH.test(path)) problems.push({ field: 'page', code: 'field_required' });
    const products = body.products === undefined ? [] : body.products;
    if (!Array.isArray(products) || products.length > 100 || products.some((item) => typeof item !== 'string' || !item.trim() || item.length > 200)) problems.push({ field: 'products', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const names = products as string[];
    const source = await sdkSource(this.database, body, meta, 'personalise', 6000);
    const empty = { banners: [], products: names, popup: null };
    if (!source.brand_id) return { ...empty, reason: 'no_brand' };
    const brandId = source.brand_id;
    const requested = typeof body.language === 'string' && (LANGUAGES as readonly string[]).includes(body.language) ? (body.language as Language) : null;
    const found = await this.database.inTenant(source.tenant_id, async (client) => {
      const placements = (await client.query<PlacementRow>(`SELECT * FROM personal.placements WHERE brand_id = $1 AND status = 'live' ORDER BY created_at`, [brandId])).rows.filter((row) => pageMatches(row.page, path));
      if (!placements.length) return null;
      const blockIds = placements.map((row) => row.block_id).filter((id): id is string => Boolean(id));
      const blocks = new Map((blockIds.length ? (await client.query<BlockRow>(`SELECT id, key, name, control_pct, variants, status FROM personal.blocks WHERE id = ANY($1::uuid[]) AND status = 'live'`, [blockIds])).rows : []).map((row) => [row.id, row]));
      const who = await sdkPerson(client, this.config.authSecret, source, sdkIds(body));
      const person: PersonContext = (who.contactId && (await loadPerson(client, who.contactId))) || anonymous(requested ?? 'en');
      const personKey = person.contactId || who.device || 'visitor';
      const language = requested ?? person.language;
      const log: DecisionInput[] = [];
      const banners: Array<Record<string, unknown>> = [];
      let order = names;
      const popups: { placement: PlacementRow; text: { language: Language; text: BlockText }; versionId: string; arm: 'personal' | 'control' | 'default' }[] = [];
      for (const placement of placements) {
        if (placement.kind === 'product_sort') {
          if (!names.length) continue;
          const ranked = await this.reco.rank(client, source.tenant_id, person, personKey, names);
          // The placement's own control group keeps the site's order too.
          const control = person.profiling && inControl(placement.id, personKey, placement.control_pct);
          order = control ? names : ranked.order;
          const arm = control ? 'control' : ranked.arm;
          log.push({ brandId, kind: 'page', subjectId: placement.id, contactId: person.contactId || null, arm, choice: 'sort', channel: 'sdk', latencyMs: 0 });
          continue;
        }
        const block = blocks.get(placement.block_id!);
        if (!block) continue;
        const choice = chooseVariant({ ...block, id: placement.id, control_pct: placement.control_pct }, person, personKey);
        const text = textIn(choice.variant.content, language);
        if (!text) continue;
        if (placement.kind === 'popup') {
          popups.push({ placement, text, versionId: choice.variant.id, arm: choice.arm });
          continue;
        }
        log.push({ brandId, kind: 'page', subjectId: placement.id, contactId: person.contactId || null, arm: choice.arm, choice: choice.variant.id, channel: 'sdk', latencyMs: 0 });
        banners.push({ placementId: placement.id, language: text.language, dir: text.language === 'ar' ? 'rtl' : 'ltr', ...text.text });
      }
      return { person, banners, order, popups, log };
    });
    if (!found) return empty;
    // At most one pop-up: an identified person, not given within its days, passing the guard and the Governor.
    let popup: Record<string, unknown> | null = null;
    for (const candidate of found.popups) {
      if (popup || !found.person.contactId) break;
      const contactId = found.person.contactId;
      const recent = await this.database.inTenant(source.tenant_id, async (client) =>
        (await client.query(`SELECT 1 FROM personal.popup_given WHERE placement_id = $1 AND contact_id = $2 AND given_at > $3::timestamptz - make_interval(days => $4)`, [candidate.placement.id, contactId, now, candidate.placement.every_days])).rowCount,
      );
      if (recent) continue;
      const [result] = await this.guard.checkMany(
        source.tenant_id,
        { channel: 'inapp', category: candidate.placement.category, stage: 'send', content: { text: `${candidate.text.text.title}\n${candidate.text.text.text}`, language: candidate.text.language } },
        [{ contactId, governorRef: `popup:${randomUUID()}`, dedupKey: `popup:${candidate.placement.id}:${now.toISOString().slice(0, 10)}` }],
        'en',
        now,
      );
      if (result!.decision === 'block') continue;
      await this.database.inTenant(source.tenant_id, (client) =>
        client.query(`INSERT INTO personal.popup_given (placement_id, contact_id, given_at) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, placement_id, contact_id) DO UPDATE SET given_at = EXCLUDED.given_at`, [candidate.placement.id, contactId, now]),
      );
      found.log.push({ brandId, kind: 'page', subjectId: candidate.placement.id, contactId, arm: candidate.arm, choice: candidate.versionId, channel: 'sdk', latencyMs: 0 });
      popup = { placementId: candidate.placement.id, language: candidate.text.language, dir: candidate.text.language === 'ar' ? 'rtl' : 'ltr', ...candidate.text.text };
    }
    const latency = since(start);
    const ids = found.log.length ? await this.database.inTenant(source.tenant_id, (client) => this.decisions.log(client, found.log.map((item) => ({ ...item, latencyMs: latency })), now)) : [];
    return { decisionIds: ids, banners: found.banners, products: found.order, popup };
  }
}
