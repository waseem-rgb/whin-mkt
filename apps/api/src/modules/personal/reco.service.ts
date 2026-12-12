// M26-03: recommendations (WD-353). The products come from the brand catalogue and the product names
// on purchases (margin, stock and "never recommend" set here; practice values for local testing).
// The item-to-item model (reco-rules.ts) is fitted daily by the personal.reco loop through the job
// queue (one company at a time, once a day) and on "Recompute now" (scores:train), only on purchases
// of people with profiling consent; each fit is versioned and audited, or refused with what is
// missing. People without profiling consent and the control group get the best sellers.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerLoop } from '../../background/loops.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { parseSdkBody, type SdkMeta, sdkPerson, sdkSource } from '../cdp/sdk-person.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { USABLE } from '../predictive/predictive.service.js';
import { findContact, readControl, sdkIds, visibleBrand } from './blocks.service.js';
import { DecisionsService, since } from './decisions.service.js';
import { loadPeople, loadPerson } from './person-context.js';
import { anonymous, bucketOf, HTTPS, inControl, type PersonContext, productKey } from './personal-rules.js';
import { type Bought, bestSellers, fitReco, type Product, recommend, type RecoFit, type RecoParams, type Rules, storable, type StoredParams, unpackParams } from './reco-rules.js';

export const RECO_JOB = 'personal.reco';
const DAY_MS = 86_400_000;
const MODEL_TTL_MS = 60_000;

type ProductRow = {
  id: string;
  key: string;
  name: string;
  category: string;
  description: string;
  price: string | null;
  currency: string | null;
  margin_pct: string | null;
  stock: number | null;
  url: string;
  image_url: string;
  never_recommend: boolean;
  active: boolean;
  source: 'catalogue' | 'purchases' | 'manual';
  practice: boolean;
  updated_at: Date;
};
type SettingsRow = { id: string; margin_weight: number; control_pct: number };
type ModelRow = { id: string; version: number; outcome: 'fitted' | 'refused'; trigger: 'schedule' | 'manual'; params: RecoParams | StoredParams | null; metrics: Record<string, unknown> | null; refusal: Record<string, unknown> | null; trained_at: Date; trained_by_name: string };

const productView = (row: ProductRow) => ({
  id: row.id,
  key: row.key,
  name: row.name,
  category: row.category,
  price: row.price,
  currency: row.currency,
  marginPct: row.margin_pct === null ? null : Number(row.margin_pct),
  stock: row.stock,
  url: row.url || null,
  imageUrl: row.image_url || null,
  neverRecommend: row.never_recommend,
  active: row.active,
  source: row.source,
  practice: row.practice,
});
const toProduct = (row: ProductRow): Product => ({ key: row.key, name: row.name, category: row.category, description: row.description, marginPct: row.margin_pct === null ? null : Number(row.margin_pct), stock: row.stock, active: row.active, never: row.never_recommend });

export type Recommended = { key: string; name: string; url: string | null; imageUrl: string | null; price: string | null; currency: string | null; because: string[] };
export type RecoChoice = { items: Recommended[]; arm: 'personal' | 'control' | 'default' };

/** The product name on a purchase (store connectors and manual purchases write item or product). */
const PURCHASE_ITEM = `coalesce(e.summary->>'item', e.summary->>'product')`;

@Injectable()
export class RecoService implements OnModuleInit {
  private readonly logger = new Logger('Recommendations');
  private readonly models = new Map<string, { at: number; value: { model: ModelRow | null; rules: Rules; settings: SettingsRow; rows: Map<string, ProductRow> } }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: RECO_JOB, maxAttempts: 3, run: async (_payload, context) => this.fit(context.tenantId!, 'schedule', null) });
    registerLoop({ name: 'personal.reco', everyMs: 60 * 60_000, firstAfterMs: 20 * 60_000, run: () => this.enqueueDue() });
  }

  /** The hourly loop: one job per company whose model is a day old (the job key makes it once a day). */
  async enqueueDue(now = new Date()): Promise<number> {
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT predict.companies() AS id');
    let queued = 0;
    for (const { id } of rows) {
      try {
        const last = await this.database.inTenant(id, async (client) => (await client.query<{ trained_at: Date }>(`SELECT trained_at FROM personal.reco_models WHERE status = 'active'`)).rows[0]);
        if (last && now.getTime() - last.trained_at.getTime() < DAY_MS) continue;
        await this.jobs.enqueue({ type: RECO_JOB, tenantId: id, idempotencyKey: `${RECO_JOB}:${now.toISOString().slice(0, 10)}` });
        queued += 1;
      } catch (error) {
        this.logger.warn(`Queueing the recommendations of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return queued;
  }

  private async settings(client: pg.PoolClient): Promise<SettingsRow> {
    const found = (await client.query<SettingsRow>('SELECT id, margin_weight, control_pct FROM personal.reco_settings')).rows[0];
    if (found) return found;
    return (await client.query<SettingsRow>(`INSERT INTO personal.reco_settings (tenant_id) VALUES (current_setting('app.tenant_id')::uuid) ON CONFLICT (tenant_id) DO UPDATE SET updated_at = personal.reco_settings.updated_at RETURNING id, margin_weight, control_pct`)).rows[0]!;
  }

  // ------------------------------------------------------------ products

  /** GET /v1/personal/products: the products, the settings and the model. */
  async overview(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const products = (await client.query<ProductRow>('SELECT * FROM personal.products ORDER BY active DESC, name LIMIT 1000')).rows;
      const settings = await this.settings(client);
      // The latest attempt (a refusal says what is missing) and the version in use.
      const model = (await client.query<ModelRow>(`SELECT id, version, outcome, trigger, NULL AS params, metrics, refusal, trained_at, trained_by_name FROM personal.reco_models ORDER BY version DESC LIMIT 1`)).rows[0] ?? null;
      const inUse = (await client.query<{ version: number }>(`SELECT version FROM personal.reco_models WHERE status = 'active' AND outcome = 'fitted'`)).rows[0]?.version ?? null;
      return {
        products: products.map(productView),
        settings: { marginWeight: settings.margin_weight, controlPct: settings.control_pct },
        inUse,
        model: model && { id: model.id, version: model.version, outcome: model.outcome, trigger: model.trigger, metrics: model.metrics, refusal: model.refusal, trainedAt: model.trained_at, trainedBy: model.trained_by_name || null },
        can: { edit: can(company, 'content:edit'), train: can(company, 'scores:train'), contacts: can(company, 'contacts:view') },
      };
    });
  }

  /** POST /v1/personal/products/sync (content:edit): from the brand catalogues and the purchases. */
  async sync(company: CompanyContext) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const catalogue = (
        await client.query<{ brand_id: string | null; name: string; description: string; price: string | null; currency: string | null; category: string; url: string }>(
          `SELECT brand_id, name, description, price::text AS price, currency, category, url FROM ai.catalogue_items ORDER BY brand_id NULLS FIRST, position LIMIT 2000`,
        )
      ).rows.filter((row) => visibleBrand(company, row.brand_id));
      let added = 0;
      for (const item of catalogue) {
        const key = productKey(item.name);
        if (!key) continue;
        const result = await client.query(
          `INSERT INTO personal.products (key, name, category, description, price, currency, url, source) VALUES ($1, $2, $3, $4, $5, $6, $7, 'catalogue')
           ON CONFLICT (tenant_id, key) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description, price = EXCLUDED.price, currency = EXCLUDED.currency, url = EXCLUDED.url, source = 'catalogue', updated_at = now()
           RETURNING (xmax = 0) AS inserted`,
          [key, item.name.trim().slice(0, 200), item.category.slice(0, 100), item.description.slice(0, 2000), item.price, item.price === null ? null : item.currency, item.url.slice(0, 500)],
        );
        if (result.rows[0]?.inserted) added += 1;
      }
      const bought = (await client.query<{ item: string }>(`SELECT DISTINCT btrim(${PURCHASE_ITEM}) AS item FROM contacts.events e WHERE e.type = 'purchase' AND ${PURCHASE_ITEM} IS NOT NULL LIMIT 2000`)).rows;
      for (const { item } of bought) {
        const key = productKey(item);
        if (!key) continue;
        const result = await client.query(`INSERT INTO personal.products (key, name, source) VALUES ($1, $2, 'purchases') ON CONFLICT (tenant_id, key) DO NOTHING`, [key, item.replace(/\s+/g, ' ').slice(0, 200)]);
        if (result.rowCount) added += 1;
      }
      await this.audit.record(client, { action: 'update', record: { type: 'personal_product', label: 'products' }, after: { synced: true, added, fromCatalogue: catalogue.length, fromPurchases: bought.length } });
      this.models.delete(company.tenantId);
      return { added, total: (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM personal.products')).rows[0]!.n };
    });
  }

  /** POST /v1/personal/products/practice (content:edit): invented margins and stock, marked Practice (never on a live site). */
  async practice(company: CompanyContext) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    if (this.config.nodeEnv === 'production' && !this.config.pilotMode) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<{ id: string; key: string }>('SELECT id, key FROM personal.products')).rows;
      for (const row of rows) {
        const n = bucketOf('practice', row.key);
        await client.query(`UPDATE personal.products SET margin_pct = $2, stock = $3, practice = true, updated_at = now() WHERE id = $1`, [row.id, 15 + (n % 41), n % 10 === 0 ? 0 : 1 + (Math.floor(n / 10) % 60)]);
      }
      await this.audit.record(client, { action: 'update', record: { type: 'personal_product', label: 'products' }, after: { practice: true, products: rows.length } });
      this.models.delete(company.tenantId);
      return { products: rows.length };
    });
  }

  /** PUT /v1/personal/products/:id { marginPct?, stock?, neverRecommend?, active?, url?, imageUrl? } (content:edit). */
  async updateProduct(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    const input = objectWithOnly(body, ['marginPct', 'stock', 'neverRecommend', 'active', 'url', 'imageUrl']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<ProductRow>('SELECT * FROM personal.products WHERE id = $1', [id])).rows[0];
      if (!before) throw ApiError.notFound();
      const problems: FieldProblem[] = [];
      let margin = before.margin_pct === null ? null : Number(before.margin_pct);
      if (input.marginPct !== undefined) {
        if (input.marginPct === null) margin = null;
        else if (typeof input.marginPct !== 'number' || input.marginPct < 0 || input.marginPct > 100) problems.push({ field: 'marginPct', code: 'field_invalid' });
        else margin = Math.round(input.marginPct * 100) / 100;
      }
      let stock = before.stock;
      if (input.stock !== undefined) {
        if (input.stock === null) stock = null;
        else if (typeof input.stock !== 'number' || !Number.isInteger(input.stock) || input.stock < 0 || input.stock > 1_000_000_000) problems.push({ field: 'stock', code: 'field_invalid' });
        else stock = input.stock;
      }
      const flag = (value: unknown, current: boolean, field: string) => {
        if (value === undefined) return current;
        if (typeof value !== 'boolean') problems.push({ field, code: 'field_invalid' });
        return typeof value === 'boolean' ? value : current;
      };
      const never = flag(input.neverRecommend, before.never_recommend, 'neverRecommend');
      const active = flag(input.active, before.active, 'active');
      const link = (value: unknown, current: string, field: string) => {
        if (value === undefined) return current;
        if (value === null || value === '') return '';
        if (typeof value !== 'string' || !HTTPS.test(value.trim()) || value.length > 500) {
          problems.push({ field, code: 'field_invalid' });
          return current;
        }
        return value.trim();
      };
      const url = link(input.url, before.url, 'url');
      const imageUrl = link(input.imageUrl, before.image_url, 'imageUrl');
      if (problems.length) throw ApiError.invalidFields(problems);
      // A value typed by a person is no longer practice.
      const practice = before.practice && input.marginPct === undefined && input.stock === undefined;
      const row = (
        await client.query<ProductRow>(`UPDATE personal.products SET margin_pct = $2, stock = $3, never_recommend = $4, active = $5, url = $6, image_url = $7, practice = $8, source = CASE WHEN source = 'purchases' THEN 'manual' ELSE source END, updated_at = now() WHERE id = $1 RETURNING *`, [
          id,
          margin,
          stock,
          never,
          active,
          url,
          imageUrl,
          practice,
        ])
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'personal_product', id, label: row.name },
        before: { marginPct: before.margin_pct === null ? null : Number(before.margin_pct), stock: before.stock, neverRecommend: before.never_recommend, active: before.active },
        after: { marginPct: margin, stock, neverRecommend: never, active },
      });
      this.models.delete(company.tenantId);
      return productView(row);
    });
  }

  /** PUT /v1/personal/recommendations/settings { marginWeight?, controlPct? } (content:edit). */
  async updateSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['marginWeight', 'controlPct']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.settings(client);
      const problems: FieldProblem[] = [];
      let weight = before.margin_weight;
      if (input.marginWeight !== undefined) {
        if (typeof input.marginWeight !== 'number' || !Number.isInteger(input.marginWeight) || input.marginWeight < 0 || input.marginWeight > 100) problems.push({ field: 'marginWeight', code: 'field_invalid' });
        else weight = input.marginWeight;
      }
      const controlPct = readControl(input.controlPct, before.control_pct, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      await client.query('UPDATE personal.reco_settings SET margin_weight = $1, control_pct = $2, updated_at = now()', [weight, controlPct]);
      await this.audit.record(client, { action: 'update', record: { type: 'personal_reco_settings', id: before.id, label: 'recommendations' }, before: { marginWeight: before.margin_weight, controlPct: before.control_pct }, after: { marginWeight: weight, controlPct } });
      this.models.delete(company.tenantId);
      return { marginWeight: weight, controlPct };
    });
  }

  // ------------------------------------------------------------ the model

  /** POST /v1/personal/recommendations/recompute (scores:train). */
  async recompute(company: CompanyContext) {
    if (!can(company, 'scores:train')) throw ApiError.forbidden();
    await this.fit(company.tenantId, 'manual', { id: company.userId, name: company.userName });
    return this.overview(company);
  }

  /** Fits a new version from the purchases of people with profiling consent (or refuses), audited. */
  async fit(tenantId: string, trigger: 'schedule' | 'manual', by: { id: string; name: string } | null): Promise<{ outcome: string }> {
    // Read, fit outside the transaction, then write (a long fit does not hold a connection's locks).
    const data = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ contact_id: string; item: string; day: number }>(
        `SELECT e.contact_id, btrim(${PURCHASE_ITEM}) AS item, floor(extract(epoch FROM e.occurred_at) / 86400)::int AS day
           FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
          WHERE e.type = 'purchase' AND ${PURCHASE_ITEM} IS NOT NULL AND ${USABLE}
          ORDER BY e.contact_id, e.occurred_at LIMIT 500000`,
      );
      const products = (await client.query<ProductRow>('SELECT * FROM personal.products')).rows.map(toProduct);
      return { rows, products };
    });
    const people = new Map<string, Bought>();
    for (const row of data.rows) {
      const key = productKey(row.item);
      if (!key) continue;
      let person = people.get(row.contact_id);
      if (!person) people.set(row.contact_id, (person = { id: row.contact_id, items: [] }));
      person.items.push({ key, day: row.day });
    }
    const fitted = fitReco([...people.values()], data.products);
    // The stored form must fit the database: trimmed if needed, else refused with what it would take.
    let stored: string | null = null;
    let result: RecoFit = fitted;
    if (fitted.outcome === 'fitted') {
      const packed = storable(fitted.params);
      if ('json' in packed) stored = packed.json;
      else result = { outcome: 'refused', refusal: packed.refusal };
    }
    await this.database.inTenant(tenantId, async (client) => {
      const version = (await client.query<{ n: number }>('SELECT coalesce(max(version), 0)::int + 1 AS n FROM personal.reco_models')).rows[0]!.n;
      // A refusal never replaces a fitted model in use: it is kept (retired) to say what is missing.
      const inUse = (await client.query(`SELECT 1 FROM personal.reco_models WHERE status = 'active' AND outcome = 'fitted'`)).rowCount;
      const status = result.outcome === 'refused' && inUse ? 'retired' : 'active';
      if (status === 'active') await client.query(`UPDATE personal.reco_models SET status = 'retired' WHERE status = 'active'`);
      const row = (
        await client.query<{ id: string }>(
          `INSERT INTO personal.reco_models (version, status, outcome, trigger, params, metrics, refusal, trained_by, trained_by_name) VALUES ($1, $9, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [version, result.outcome, trigger, result.outcome === 'fitted' ? stored : null, result.outcome === 'fitted' ? JSON.stringify(result.metrics) : null, result.outcome === 'refused' ? JSON.stringify(result.refusal) : null, by?.id ?? null, by?.name ?? '', status],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'personal_reco_model', id: row.id, label: `recommendations v${version}` },
        after: { outcome: result.outcome, trigger, ...(result.outcome === 'fitted' ? { buyers: result.metrics.buyers, products: result.metrics.products, hitRate: result.metrics.holdout.hitRate, baselineHitRate: result.metrics.holdout.baselineHitRate } : { refusal: result.refusal.code }) },
        ...(by ? {} : { actor: SYSTEM }),
      });
    });
    this.models.delete(tenantId);
    return { outcome: result.outcome };
  }

  /** The active model, the rules and the products (kept a minute per process). */
  async state(client: pg.PoolClient, tenantId: string) {
    const cached = this.models.get(tenantId);
    if (cached && Date.now() - cached.at < MODEL_TTL_MS) return cached.value;
    const model = (await client.query<ModelRow>(`SELECT * FROM personal.reco_models WHERE status = 'active'`)).rows[0] ?? null;
    if (model?.params) model.params = unpackParams(model.params);
    const rows = new Map((await client.query<ProductRow>('SELECT * FROM personal.products')).rows.map((row) => [row.key, row]));
    const settings = await this.settings(client);
    const value = { model, settings, rows, rules: { marginWeight: settings.margin_weight, products: new Map([...rows.values()].map((row) => [row.key, toProduct(row)])) } satisfies Rules };
    this.models.set(tenantId, { at: Date.now(), value });
    return value;
  }

  /** What a person bought (product keys). */
  private async boughtBy(client: pg.PoolClient, contactId: string): Promise<string[]> {
    const { rows } = await client.query<{ item: string }>(`SELECT ${PURCHASE_ITEM} AS item FROM contacts.events e WHERE e.contact_id = $1 AND e.type = 'purchase' AND ${PURCHASE_ITEM} IS NOT NULL ORDER BY e.occurred_at DESC LIMIT 200`, [contactId]);
    return [...new Set(rows.map((row) => productKey(row.item)).filter(Boolean))];
  }

  /** The choice for a person: personal (profiling consent, not control), else the best sellers. */
  async choose(client: pg.PoolClient, tenantId: string, person: PersonContext, personKey: string, n: number): Promise<RecoChoice & { subjectId: string; fitted: boolean }> {
    const state = await this.state(client, tenantId);
    const params = state.model?.outcome === 'fitted' ? (state.model.params as RecoParams) : null;
    const bought = person.contactId ? await this.boughtBy(client, person.contactId) : [];
    const describe = (key: string, because: string[] = []): Recommended => {
      const row = state.rows.get(key);
      return { key, name: row?.name ?? key, url: row?.url || null, imageUrl: row?.image_url || null, price: row?.price ?? null, currency: row?.currency ?? null, because: because.map((item) => state.rows.get(item)?.name ?? item) };
    };
    if (!params) return { items: [], arm: person.profiling ? 'personal' : 'default', subjectId: state.settings.id, fitted: false };
    if (!person.profiling) return { items: bestSellers(params, [], state.rules, n).map((key) => describe(key)), arm: 'default', subjectId: state.settings.id, fitted: true };
    if (inControl(state.settings.id, personKey, state.settings.control_pct)) return { items: bestSellers(params, bought, state.rules, n).map((key) => describe(key)), arm: 'control', subjectId: state.settings.id, fitted: true };
    return { items: recommend(params, bought, state.rules, n).map((item) => describe(item.key, item.because)), arm: 'personal', subjectId: state.settings.id, fitted: true };
  }

  /** GET /v1/personal/recommendations/person?contact= (contacts:view too): the person's recommendations now and why (not logged). */
  async forContact(company: CompanyContext, contact: unknown) {
    if (!can(company, 'contacts:view') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const id = await findContact(client, company, contact, null);
      const person = await loadPerson(client, id);
      if (!person) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
      const choice = await this.choose(client, company.tenantId, person, person.contactId, 3);
      return { arm: choice.arm, fitted: choice.fitted, items: choice.items };
    });
  }

  /** Send time: {{reco_top}} — the top 3 names (and links) per recipient. */
  async valuesForSend(client: pg.PoolClient, tenantId: string, brandId: string, recipients: { contactId: string | null; ref: string }[], now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    const people = await loadPeople(client, recipients.map((item) => item.contactId).filter((id): id is string => Boolean(id)));
    const log = [];
    for (const recipient of recipients) {
      const start = performance.now();
      const person = (recipient.contactId && people.get(recipient.contactId)) || anonymous();
      const choice = await this.choose(client, tenantId, person, person.contactId || recipient.ref, 3);
      if (choice.items.length) out.set(recipient.ref, { reco_top: choice.items.map((item) => (item.url ? `${item.name}: ${item.url}` : item.name)).join('\n') });
      if (person.contactId && choice.fitted) log.push({ brandId, kind: 'recommendation' as const, subjectId: choice.subjectId, contactId: person.contactId, arm: choice.arm, choice: choice.items.map((item) => item.key).join('|').slice(0, 200) || 'none', channel: 'email' as const, latencyMs: since(start) });
    }
    await this.decisions.log(client, log, now);
    return out;
  }

  /** POST /v1/public/cdp/recommendations { writeKey, limit?, userId? (server keys), anonymousId?, deviceId? }. */
  async fetch(raw: unknown, meta: SdkMeta, now = new Date()) {
    const start = performance.now();
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'limit', 'userId', 'anonymousId', 'deviceId']);
    const limit = body.limit === undefined ? 3 : typeof body.limit === 'number' && Number.isInteger(body.limit) && body.limit >= 1 && body.limit <= 10 ? body.limit : null;
    if (limit === null) throw ApiError.invalidFields([{ field: 'limit', code: 'field_invalid' }]);
    const source = await sdkSource(this.database, body, meta, 'personal-reco', 6000);
    return this.database.inTenant(source.tenant_id, async (client) => {
      const who = await sdkPerson(client, this.config.authSecret, source, sdkIds(body));
      const person: PersonContext = (who.contactId && (await loadPerson(client, who.contactId))) || anonymous();
      const choice = await this.choose(client, source.tenant_id, person, person.contactId || who.device || 'visitor', limit);
      const [decisionId] = choice.fitted ? await this.decisions.log(client, [{ brandId: source.brand_id, kind: 'recommendation', subjectId: choice.subjectId, contactId: person.contactId || null, arm: choice.arm, choice: choice.items.map((item) => item.key).join('|').slice(0, 200) || 'none', channel: 'sdk', latencyMs: since(start) }], now) : [];
      return { decisionId: decisionId ?? null, items: choice.items.map(({ because: _because, ...item }) => item) };
    });
  }

  /** M26-04: a page's product names re-ordered for the person (out of stock last). */
  async rank(client: pg.PoolClient, tenantId: string, person: PersonContext, personKey: string, names: string[]): Promise<{ order: string[]; arm: 'personal' | 'control' | 'default'; subjectId: string }> {
    const state = await this.state(client, tenantId);
    const keys = names.map((name) => productKey(name));
    const params = state.model?.outcome === 'fitted' ? (state.model.params as RecoParams) : null;
    const outOfStock = (key: string) => state.rows.get(key)?.stock === 0;
    const stockLast = (order: number[]) => [...order.filter((at) => !outOfStock(keys[at]!)), ...order.filter((at) => outOfStock(keys[at]!))].map((at) => names[at]!);
    const original = names.map((_, at) => at);
    if (!params || !person.profiling) return { order: stockLast(original), arm: 'default', subjectId: state.settings.id };
    if (inControl(state.settings.id, personKey, state.settings.control_pct)) return { order: names.slice(), arm: 'control', subjectId: state.settings.id };
    const bought = await this.boughtBy(client, person.contactId);
    const scores = new Map<string, number>();
    for (const key of bought) for (const [other, score] of params.neighbours[key] ?? []) scores.set(other, (scores.get(other) ?? 0) + score);
    const popularity = new Map(params.popular.map((key, at) => [key, (params.popular.length - at) / (params.popular.length * 100)]));
    const scoreOf = (key: string) => (scores.get(key) ?? 0) * (1 + (state.settings.margin_weight / 100) * ((state.rules.products.get(key)?.marginPct ?? 0) / 100)) + (popularity.get(key) ?? 0);
    const sorted = original.slice().sort((a, b) => scoreOf(keys[b]!) - scoreOf(keys[a]!) || a - b);
    return { order: stockLast(sorted), arm: 'personal', subjectId: state.settings.id };
  }
}
