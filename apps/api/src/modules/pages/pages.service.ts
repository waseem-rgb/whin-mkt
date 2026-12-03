// M08-02: the landing page builder (Landing pages app). content:view reads pages, their versions
// and results; content:edit makes, changes, publishes, unpublishes, restores and archives them.
// Agency members: their brands only. Editing changes the draft; "Publish" renders the draft with
// the brand kit of that moment into a new, never-changed version that the public address shows.
// Unpublishing takes the page offline (its versions stay); "Restore" publishes an earlier version's
// content again as a new version.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { allBlocks, PAGE_LANGUAGES, PAGE_TEMPLATES, type PageDocument, type PageLanguage, type PageTemplate, pageAssetIds, parsePageDocument, pageFormIds, SLUG, slugFrom, templateDocument } from './page-blocks.js';
import { PageRenderService } from './page-render.service.js';

export type PageStatus = 'draft' | 'published' | 'unpublished' | 'archived';

type PageRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  site_id: string;
  site_slug: string;
  site_key: string;
  name: string;
  slug: string;
  language: PageLanguage;
  public_key: string;
  status: PageStatus;
  draft: PageDocument;
  draft_changed: boolean;
  live_version: number | null;
  latest_version: number;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type PageSummary = {
  id: string;
  name: string;
  slug: string;
  language: PageLanguage;
  brand: { id: string; name: string };
  status: PageStatus;
  liveVersion: number | null;
  latestVersion: number;
  draftChanged: boolean;
  url: string;
  views: number;
  conversions: number;
  updatedAt: string;
};

export type PageDetail = PageSummary & {
  draft: PageDocument;
  site: { slug: string; siteKey: string };
  domains: { domain: string; url: string; home: boolean; status: string; sslStatus: string }[];
  versions: { version: number; title: string; publishedAt: string; publishedBy: string; restoredFrom: number | null; live: boolean }[];
  daily: { day: string; views: number; conversions: number }[];
  createdBy: string;
  createdAt: string;
};

const SELECT = `SELECT p.id, p.brand_id, b.name AS brand_name, p.site_id, s.slug AS site_slug, s.site_key, p.name, p.slug, p.language, p.public_key, p.status, p.draft, p.draft_changed,
  p.live_version, p.latest_version, p.created_by_name, p.created_at, p.updated_at
  FROM pages.pages p JOIN tenant.brands b ON b.id = p.brand_id JOIN pages.sites s ON s.id = p.site_id`;

const STATS_DAYS = 30;
export const dayOf = (at: Date) => at.toISOString().slice(0, 10);

@Injectable()
export class PagesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(PageRenderService) private readonly renderer: PageRenderService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private scope(company: CompanyContext, params: unknown[], column = 'p.brand_id'): string {
    if (company.brandIds === null) return 'TRUE';
    params.push(company.brandIds);
    return `${column} = ANY($${params.length}::uuid[])`;
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PageRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    const { rows } = await client.query<PageRow>(`${SELECT} WHERE p.id = $1 AND ${this.scope(company, params)} ${lock ? 'FOR UPDATE OF p' : ''}`, params);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  url(siteSlug: string, slug: string): string {
    return `${this.config.webOrigin}/p/${siteSlug}/${slug}`;
  }

  /** GET /v1/pages/options: brands, their published forms, templates, languages. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const brandScope = this.scope(company, params, 'b.id');
      const brands = await client.query<{ id: string; name: string; default_language: PageLanguage; site_key: string | null; site_slug: string | null }>(
        `SELECT b.id, b.name, b.default_language, s.site_key, s.slug AS site_slug FROM tenant.brands b LEFT JOIN pages.sites s ON s.brand_id = b.id WHERE b.status = 'active' AND ${brandScope} ORDER BY b.name`,
        params,
      );
      const formParams: unknown[] = [];
      const forms = await client.query<{ id: string; name: string; brand_id: string; status: string }>(
        `SELECT id, name, brand_id, status FROM forms.forms f WHERE status IN ('live', 'paused') AND published_version IS NOT NULL AND ${this.scope(company, formParams, 'f.brand_id')} ORDER BY name LIMIT 500`,
        formParams,
      );
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const pack = this.packs.get(country);
      return {
        brands: brands.rows.map((row) => ({ id: row.id, name: row.name, defaultLanguage: row.default_language, siteKey: row.site_key, siteSlug: row.site_slug })),
        forms: forms.rows.map((row) => ({ id: row.id, name: row.name, brandId: row.brand_id, status: row.status })),
        templates: PAGE_TEMPLATES,
        languages: [...new Set(['en', ...pack.languages.filter((l) => (PAGE_LANGUAGES as readonly string[]).includes(l))])] as PageLanguage[],
        country,
        /** Where the site script and the default page addresses live. */
        origin: this.config.webOrigin,
      };
    });
  }

  private async totals(client: pg.PoolClient, ids: string[], now: Date) {
    const since = dayOf(new Date(now.getTime() - (STATS_DAYS - 1) * 86_400_000));
    const { rows } = await client.query<{ page_id: string; views: number; conversions: number }>(
      `SELECT page_id, sum(views)::int AS views, sum(conversions)::int AS conversions FROM pages.page_stats WHERE page_id = ANY($1::uuid[]) AND day >= $2 GROUP BY page_id`,
      [ids, since],
    );
    return new Map(rows.map((row) => [row.page_id, row]));
  }

  private summary(row: PageRow, totals?: { views: number; conversions: number }): PageSummary {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      language: row.language,
      brand: { id: row.brand_id, name: row.brand_name },
      status: row.status,
      liveVersion: row.live_version,
      latestVersion: row.latest_version,
      draftChanged: row.draft_changed,
      url: this.url(row.site_slug, row.slug),
      views: totals?.views ?? 0,
      conversions: totals?.conversions ?? 0,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** GET /v1/pages: views and conversions of the last 30 days. */
  async list(company: CompanyContext, now = new Date()): Promise<{ items: PageSummary[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const { rows } = await client.query<PageRow>(`${SELECT} WHERE p.status <> 'archived' AND ${this.scope(company, params)} ORDER BY p.updated_at DESC LIMIT 500`, params);
      const totals = await this.totals(client, rows.map((row) => row.id), now);
      return { items: rows.map((row) => this.summary(row, totals.get(row.id))) };
    });
  }

  async get(company: CompanyContext, id: string, now = new Date()): Promise<PageDetail> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const totals = await this.totals(client, [row.id], now);
      const versions = await client.query<{ version: number; title: string; published_at: Date; published_by_name: string; restored_from: number | null }>(
        'SELECT version, title, published_at, published_by_name, restored_from FROM pages.versions WHERE page_id = $1 ORDER BY version DESC',
        [row.id],
      );
      const since = dayOf(new Date(now.getTime() - (STATS_DAYS - 1) * 86_400_000));
      const daily = await client.query<{ day: string; views: number; conversions: number }>(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, views, conversions FROM pages.page_stats WHERE page_id = $1 AND day >= $2 ORDER BY day`,
        [row.id, since],
      );
      const domains = await client.query<{ domain: string; home_page_id: string | null; status: string; ssl_status: string }>('SELECT domain, home_page_id, status, ssl_status FROM pages.domains WHERE brand_id = $1 ORDER BY domain', [row.brand_id]);
      return {
        ...this.summary(row, totals.get(row.id)),
        draft: row.draft,
        site: { slug: row.site_slug, siteKey: row.site_key },
        domains: domains.rows.map((domain) => {
          const home = domain.home_page_id === row.id;
          return { domain: domain.domain, url: `https://${domain.domain}/${home ? '' : row.slug}`, home, status: domain.status, sslStatus: domain.ssl_status };
        }),
        versions: versions.rows.map((version) => ({
          version: version.version,
          title: version.title,
          publishedAt: version.published_at.toISOString(),
          publishedBy: version.published_by_name,
          restoredFrom: version.restored_from,
          live: row.status === 'published' && row.live_version === version.version,
        })),
        daily: daily.rows,
        createdBy: row.created_by_name,
        createdAt: row.created_at.toISOString(),
      };
    });
  }

  private async freeSlug(client: pg.PoolClient, siteId: string, wanted: string, except: string | null): Promise<string> {
    for (let n = 1; n < 50; n += 1) {
      const slug = n === 1 ? wanted : `${wanted.slice(0, 55)}-${n}`;
      const taken = await client.query(`SELECT 1 FROM pages.pages WHERE site_id = $1 AND slug = $2 AND status <> 'archived' AND ($3::uuid IS NULL OR id <> $3)`, [siteId, slug, except]);
      if (!taken.rowCount) return slug;
    }
    return `${wanted.slice(0, 50)}-${randomBytes(3).toString('hex')}`;
  }

  /** POST /v1/pages { brandId, name, language?, template?, formId? }: a draft from a starter template. */
  async create(company: CompanyContext, body: unknown, now = new Date()): Promise<PageDetail> {
    const input = objectWithOnly(body, ['brandId', 'name', 'language', 'template', 'formId']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const problems: FieldProblem[] = [];
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    if (!isUuid(input.brandId) || (company.brandIds !== null && !company.brandIds.includes(input.brandId))) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (input.language !== undefined && !(PAGE_LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: 'invalid_choice' });
    if (input.template !== undefined && !(PAGE_TEMPLATES as readonly unknown[]).includes(input.template)) problems.push({ field: 'template', code: 'invalid_choice' });
    if (input.formId !== undefined && input.formId !== null && !isUuid(input.formId)) problems.push({ field: 'formId', code: 'page_form_unusable' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await client.query<{ name: string; default_language: PageLanguage }>(`SELECT name, default_language FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId]);
      if (!brand.rows[0]) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const formId = typeof input.formId === 'string' ? input.formId.toLowerCase() : null;
      if (formId && !(await this.renderer.formsOf(client, input.brandId as string, [formId]))[formId]) throw ApiError.invalidFields([{ field: 'formId', code: 'page_form_unusable' }]);
      const site = await this.renderer.ensureSite(client, input.brandId as string, brand.rows[0].name);
      const language = (input.language as PageLanguage | undefined) ?? brand.rows[0].default_language;
      const template = (input.template as PageTemplate | undefined) ?? 'blank';
      const document = templateDocument(template, language, { formId, now });
      const slug = await this.freeSlug(client, site.id, slugFrom(name), null);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pages.pages (brand_id, site_id, name, slug, language, public_key, draft, template, created_by, created_by_name, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $9) RETURNING id`,
        [input.brandId, site.id, name, slug, language, `lp_${randomBytes(18).toString('base64url')}`, JSON.stringify(document), template, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'landing_page', id: rows[0]!.id, label: name }, after: { brand: brand.rows[0].name, template, language, slug, status: 'draft' } });
      return rows[0]!.id;
    });
    return this.get(company, id, now);
  }

  /** PUT /v1/pages/:id { name?, slug?, document? }: changes the draft only. */
  async update(company: CompanyContext, id: string, body: unknown): Promise<PageDetail> {
    const input = objectWithOnly(body, ['name', 'slug', 'document']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status === 'archived') throw new ApiError(409, 'page_archived');
      const problems: FieldProblem[] = [];
      let name = before.name;
      if (input.name !== undefined) {
        name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) problems.push({ field: 'name', code: 'field_required' });
        else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
      }
      let slug = before.slug;
      if (input.slug !== undefined) {
        slug = typeof input.slug === 'string' ? input.slug.trim().toLowerCase() : '';
        if (!SLUG.test(slug)) problems.push({ field: 'slug', code: 'page_slug_invalid' });
        else if (slug !== before.slug && (await this.freeSlug(client, before.site_id, slug, before.id)) !== slug) problems.push({ field: 'slug', code: 'page_slug_taken' });
      }
      let document = before.draft;
      if (input.document !== undefined) {
        // A draft may be saved half-done; only shape problems stop the save (publishing checks all).
        const parsed = parsePageDocument(input.document);
        const blocking = parsed.problems.filter((problem) => problem.code === 'page_blocks_invalid' || problem.code === 'page_too_many_blocks' || problem.code === 'page_block_not_allowed');
        problems.push(...blocking.map((problem) => ({ ...problem, field: `document.${problem.field}` })));
        document = parsed.document;
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const changed = JSON.stringify(document) !== JSON.stringify(before.draft);
      await client.query(
        `UPDATE pages.pages SET name = $2, slug = $3, draft = $4, draft_changed = draft_changed OR $5, updated_by = $6, updated_at = now() WHERE id = $1`,
        [before.id, name, slug, JSON.stringify(document), changed, company.userId],
      );
      const after: Record<string, string | number | boolean> = {};
      const beforeValues: Record<string, string | number | boolean> = {};
      if (name !== before.name) Object.assign(beforeValues, { name: before.name }), Object.assign(after, { name });
      if (slug !== before.slug) Object.assign(beforeValues, { slug: before.slug }), Object.assign(after, { slug });
      if (changed) Object.assign(after, { blocks: document.blocks.length, content: 'changed' });
      if (Object.keys(after).length) await this.audit.record(client, { action: 'update', record: { type: 'landing_page', id: before.id, label: name }, before: beforeValues, after });
    });
    return this.get(company, id);
  }

  /** M11-05: the page's name, brand, language, status and draft SEO texts (throws not found out of reach). */
  async seoOf(client: pg.PoolClient, company: CompanyContext, id: string): Promise<{ id: string; name: string; brandId: string; brandName: string; language: PageLanguage; status: PageStatus; title: string; description: string }> {
    const row = await this.row(client, company, id);
    return { id: row.id, name: row.name, brandId: row.brand_id, brandName: row.brand_name, language: row.language, status: row.status, title: row.draft.seo?.title ?? '', description: row.draft.seo?.description ?? '' };
  }

  /**
   * M11-05: saves an SEO title and description into the page's draft (an accepted AI suggestion or
   * its Undo), in the caller's transaction; audited as a page change. Publishing stays a separate step.
   */
  async setSeo(client: pg.PoolClient, company: CompanyContext, id: string, seo: { title: string; description: string }, note: { suggestedBy?: string; undoneSuggestionOf?: string }): Promise<{ title: string; description: string }> {
    const row = await this.row(client, company, id, true);
    if (row.status === 'archived') throw new ApiError(409, 'page_archived');
    const before = { title: row.draft.seo?.title ?? '', description: row.draft.seo?.description ?? '' };
    const document: PageDocument = { ...row.draft, seo: { ...row.draft.seo, title: seo.title, description: seo.description } };
    await client.query(`UPDATE pages.pages SET draft = $2, draft_changed = true, updated_by = $3, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(document), company.userId]);
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'landing_page', id: row.id, label: row.name },
      before: { seoTitle: before.title, seoDescription: before.description },
      after: { seoTitle: seo.title, seoDescription: seo.description, ...(note.suggestedBy && { suggestedBy: note.suggestedBy }), ...(note.undoneSuggestionOf && { undoneSuggestionOf: note.undoneSuggestionOf }) },
    });
    return before;
  }

  /** POST /v1/pages/:id/preview { document? }: the HTML the builder shows (the draft by default). */
  async preview(company: CompanyContext, id: string, body: unknown): Promise<{ html: string; problems: FieldProblem[] }> {
    const input = body === undefined || body === null ? {} : objectWithOnly(body, ['document']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const parsed = parsePageDocument(input.document ?? row.draft);
    const { html } = await this.renderer.render(company, { brandId: row.brand_id, language: row.language, document: parsed.document, mode: 'preview', via: null, siteKey: row.site_key });
    return { html, problems: parsed.problems };
  }

  /** Everything that stops a document from going public. */
  private async publishProblems(client: pg.PoolClient, row: PageRow, document: unknown): Promise<{ document: PageDocument; problems: FieldProblem[] }> {
    const parsed = parsePageDocument(document);
    const problems = [...parsed.problems];
    const forms = await this.renderer.formsOf(client, row.brand_id, pageFormIds(parsed.document));
    parsed.document.blocks.forEach((block, i) => {
      if (block.type === 'form' && block.formId && !forms[block.formId]) problems.push({ field: `blocks.${i}.formId`, code: 'page_form_unusable' });
    });
    // Pictures must be this brand's (or company-wide) library images.
    const all = pageAssetIds(parsed.document);
    if (all.length) {
      const { rows } = await client.query<{ id: string }>(`SELECT id FROM content.assets WHERE id = ANY($1::uuid[]) AND kind = 'image' AND status = 'active' AND (brand_id IS NULL OR brand_id = $2)`, [all, row.brand_id]);
      const ok = new Set(rows.map((r) => r.id));
      const where = (asset: string) => {
        if (parsed.document.seo.ogImageAssetId === asset) return 'seo.ogImageAssetId';
        const index = parsed.document.blocks.findIndex((block) => allBlocks({ blocks: [block] }).some((inner) => 'assetId' in inner && inner.assetId === asset));
        return index >= 0 ? `blocks.${index}` : 'blocks';
      };
      for (const asset of all) if (!ok.has(asset)) problems.push({ field: where(asset), code: 'page_image_unusable' });
    }
    return { document: parsed.document, problems };
  }

  private async publishDocument(company: CompanyContext, id: string, source: { from: 'draft' } | { from: 'version'; version: number }, now: Date): Promise<PageDetail> {
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (row.status === 'archived') throw new ApiError(409, 'page_archived');
      let raw: unknown = row.draft;
      if (source.from === 'version') {
        const found = await client.query<{ document: PageDocument }>('SELECT document FROM pages.versions WHERE page_id = $1 AND version = $2', [row.id, source.version]);
        if (!found.rows[0]) throw new ApiError(404, 'page_version_unknown');
        raw = found.rows[0].document;
      }
      const checked = await this.publishProblems(client, row, raw);
      if (checked.problems.length) throw ApiError.invalidFields(checked.problems.map((problem) => ({ ...problem, field: `document.${problem.field}` })));
      return { row, document: checked.document };
    });
    const { row, document } = prepared;
    const rendered = await this.renderer.render(company, { brandId: row.brand_id, language: row.language, document, mode: 'page', via: row.public_key, siteKey: row.site_key, title: document.seo.title || row.name });
    await this.database.inTenant(company.tenantId, async (client) => {
      const locked = await this.row(client, company, id, true);
      const version = locked.latest_version + 1;
      await client.query(
        `INSERT INTO pages.versions (page_id, version, document, html, csp, title, restored_from, published_at, published_by, published_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [locked.id, version, JSON.stringify(document), rendered.html, rendered.csp, (document.seo.title || locked.name).slice(0, 200), source.from === 'version' ? source.version : null, now, company.userId, company.userName],
      );
      await client.query(
        `UPDATE pages.pages SET status = 'published', live_version = $2, latest_version = $2, draft = $3, draft_changed = false, updated_by = $4, updated_at = now() WHERE id = $1`,
        [locked.id, version, JSON.stringify(document), company.userId],
      );
      await this.audit.record(client, {
        action: source.from === 'version' ? 'restore' : 'publish',
        record: { type: 'landing_page', id: locked.id, label: locked.name },
        before: { status: locked.status, liveVersion: locked.live_version },
        after: { status: 'published', liveVersion: version, ...(source.from === 'version' ? { restoredFrom: source.version } : {}), url: this.url(locked.site_slug, locked.slug) },
      });
    });
    return this.get(company, id, now);
  }

  /** POST /v1/pages/:id/publish: the draft becomes a new version and goes live. */
  publish(company: CompanyContext, id: string, now = new Date()): Promise<PageDetail> {
    return this.publishDocument(company, id, { from: 'draft' }, now);
  }

  /** POST /v1/pages/:id/restore { version }: an earlier version's content, published as a new version. */
  restore(company: CompanyContext, id: string, body: unknown, now = new Date()): Promise<PageDetail> {
    const input = objectWithOnly(body, ['version']);
    if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1) throw ApiError.invalidFields([{ field: 'version', code: 'field_invalid' }]);
    return this.publishDocument(company, id, { from: 'version', version: input.version }, now);
  }

  /** POST /v1/pages/:id/unpublish: the public address answers "not found"; versions stay. */
  async unpublish(company: CompanyContext, id: string): Promise<PageDetail> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'published') throw new ApiError(409, 'page_not_published');
      await client.query(`UPDATE pages.pages SET status = 'unpublished', updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'landing_page', id: row.id, label: row.name }, before: { status: 'published', liveVersion: row.live_version }, after: { status: 'unpublished' } });
    });
    return this.get(company, id);
  }

  /** POST /v1/pages/:id/archive: offline and out of the list; a domain's home page is cleared. */
  async archive(company: CompanyContext, id: string): Promise<{ archived: true }> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'archived') return;
      await client.query(`UPDATE pages.pages SET status = 'archived', updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await client.query('UPDATE pages.domains SET home_page_id = NULL, updated_at = now() WHERE home_page_id = $1', [row.id]);
      await this.audit.record(client, { action: 'archive', record: { type: 'landing_page', id: row.id, label: row.name }, before: { status: row.status } });
    });
    return { archived: true };
  }

  /** GET /v1/pages/:id/versions/:version: a published version's HTML (to look at in the builder). */
  async version(company: CompanyContext, id: string, version: string): Promise<{ version: number; html: string; document: PageDocument }> {
    const number = Number(version);
    if (!Number.isInteger(number) || number < 1) throw new ApiError(404, 'page_version_unknown');
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const found = await client.query<{ html: string; document: PageDocument }>('SELECT html, document FROM pages.versions WHERE page_id = $1 AND version = $2', [row.id, number]);
      if (!found.rows[0]) throw new ApiError(404, 'page_version_unknown');
      return { version: number, html: found.rows[0].html, document: found.rows[0].document };
    });
  }
}
