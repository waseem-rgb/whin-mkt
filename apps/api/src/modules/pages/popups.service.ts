// M08-03: pop-ups (Landing pages › Pop-ups). content:view reads them and their results;
// content:edit makes, changes, turns them on and off, picks an A/B winner and archives them.
// Agency: their brands only. Each save renders the variants (brand kit, forms) so the pop-up frame
// (/t/popup/<id>/<variant>) only serves stored HTML. The brand's site script shows pop-ups that are
// on and inside their dates, on the brand's landing pages and on any site that loads the script.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { PAGE_LANGUAGES, PAGE_SCHEMA, PAGE_SCHEMA_VERSION, type PageLanguage, pageFormIds } from './page-blocks.js';
import { PageRenderService } from './page-render.service.js';
import { type PopupDefinition, parsePopupDefinition } from './popup-rules.js';

type PopupRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  site_key: string;
  name: string;
  language: PageLanguage;
  status: 'off' | 'on' | 'archived';
  definition: PopupDefinition;
  winner: 'a' | 'b' | null;
  winner_by_name: string | null;
  winner_at: Date | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type VariantResult = { variant: 'a' | 'b'; views: number; conversions: number; rate: string };
export type PopupSummary = { id: string; name: string; brand: { id: string; name: string }; language: PageLanguage; status: PopupRow['status']; ab: boolean; winner: 'a' | 'b' | null; trigger: PopupDefinition['trigger']['kind']; views: number; conversions: number; updatedAt: string };
export type PopupDetail = PopupSummary & {
  definition: PopupDefinition;
  results: VariantResult[];
  winnerBy: string | null;
  winnerAt: string | null;
  siteKey: string;
  script: string;
  createdBy: string;
  createdAt: string;
};

const SELECT = `SELECT u.id, u.brand_id, b.name AS brand_name, s.site_key, u.name, u.language, u.status, u.definition, u.winner, u.winner_by_name, u.winner_at, u.created_by_name, u.created_at, u.updated_at
  FROM pages.popups u JOIN tenant.brands b ON b.id = u.brand_id JOIN pages.sites s ON s.id = u.site_id`;

/** Conversion rate to one decimal ("12.5"), from whole numbers (never a float sum shown raw). */
export function rateOf(conversions: number, views: number): string {
  if (!views) return '0.0';
  return (Math.round((conversions * 1000) / views) / 10).toFixed(1);
}

const STARTER_WORDS: Record<PageLanguage, { heading: string; text: string; button: string }> = {
  en: { heading: 'Before you go…', text: 'Get 10% off your first order when you join our list.', button: 'Show me offers' },
  ar: { heading: 'قبل أن تغادر…', text: 'احصل على خصم 10٪ على طلبك الأول عند الانضمام إلى قائمتنا.', button: 'أرني العروض' },
  hi: { heading: 'जाने से पहले…', text: 'हमारी सूची से जुड़ें और पहले ऑर्डर पर 10% की छूट पाएँ।', button: 'ऑफ़र दिखाएँ' },
};

@Injectable()
export class PopupsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PageRenderService) private readonly renderer: PageRenderService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PopupRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<PopupRow>(`${SELECT} WHERE u.id = $1 ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
    const row = rows[0];
    if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  private async results(client: pg.PoolClient, ids: string[]) {
    const { rows } = await client.query<{ popup_id: string; variant: 'a' | 'b'; views: number; conversions: number }>(
      `SELECT popup_id, variant, sum(views)::int AS views, sum(conversions)::int AS conversions FROM pages.popup_stats WHERE popup_id = ANY($1::uuid[]) GROUP BY popup_id, variant`,
      [ids],
    );
    return rows;
  }

  private summary(row: PopupRow, stats: { views: number; conversions: number }[]): PopupSummary {
    return {
      id: row.id,
      name: row.name,
      brand: { id: row.brand_id, name: row.brand_name },
      language: row.language,
      status: row.status,
      ab: row.definition.ab.enabled,
      winner: row.winner,
      trigger: row.definition.trigger.kind,
      views: stats.reduce((sum, item) => sum + item.views, 0),
      conversions: stats.reduce((sum, item) => sum + item.conversions, 0),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async list(company: CompanyContext): Promise<{ items: PopupSummary[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const scope = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), 'u.brand_id = ANY($1::uuid[])');
      const { rows } = await client.query<PopupRow>(`${SELECT} WHERE u.status <> 'archived' AND ${scope} ORDER BY u.updated_at DESC LIMIT 300`, params);
      const stats = await this.results(client, rows.map((row) => row.id));
      return { items: rows.map((row) => this.summary(row, stats.filter((item) => item.popup_id === row.id))) };
    });
  }

  async get(company: CompanyContext, id: string): Promise<PopupDetail> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const stats = (await this.results(client, [row.id])).filter((item) => item.popup_id === row.id);
      const variants: ('a' | 'b')[] = row.definition.ab.enabled || stats.some((item) => item.variant === 'b') ? ['a', 'b'] : ['a'];
      return {
        ...this.summary(row, stats),
        definition: row.definition,
        results: variants.map((variant) => {
          const found = stats.find((item) => item.variant === variant);
          return { variant, views: found?.views ?? 0, conversions: found?.conversions ?? 0, rate: rateOf(found?.conversions ?? 0, found?.views ?? 0) };
        }),
        winnerBy: row.winner_by_name,
        winnerAt: row.winner_at?.toISOString() ?? null,
        siteKey: row.site_key,
        script: `<script src="${this.config.webOrigin}/t/${row.site_key}.js" async></script>`,
        createdBy: row.created_by_name,
        createdAt: row.created_at.toISOString(),
      };
    });
  }

  /** POST /v1/popups { brandId, name, language? }: off, shown after 10 seconds once per session. */
  async create(company: CompanyContext, body: unknown): Promise<PopupDetail> {
    const input = objectWithOnly(body, ['brandId', 'name', 'language']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const problems: FieldProblem[] = [];
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    if (!isUuid(input.brandId) || (company.brandIds !== null && !company.brandIds.includes(input.brandId))) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (input.language !== undefined && !(PAGE_LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const made = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await client.query<{ name: string; default_language: PageLanguage }>(`SELECT name, default_language FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId]);
      if (!brand.rows[0]) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const language = (input.language as PageLanguage | undefined) ?? brand.rows[0].default_language;
      const words = STARTER_WORDS[language];
      const { definition } = parsePopupDefinition({
        variants: {
          a: {
            schema: PAGE_SCHEMA,
            version: PAGE_SCHEMA_VERSION,
            blocks: [
              { id: 'heading', type: 'text', style: 'heading', text: words.heading, align: 'center' },
              { id: 'text', type: 'text', style: 'body', text: words.text, align: 'center' },
            ],
          },
        },
        ab: { enabled: false, split: 50 },
        trigger: { kind: 'time', seconds: 10 },
        caps: { frequency: 'session', stopAfterConversion: true },
      });
      const site = await this.renderer.ensureSite(client, input.brandId as string, brand.rows[0].name);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pages.popups (brand_id, site_id, name, language, definition, created_by, created_by_name, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $6) RETURNING id`,
        [input.brandId, site.id, name, language, JSON.stringify(definition), company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'popup', id: rows[0]!.id, label: name }, after: { brand: brand.rows[0].name, language, status: 'off' } });
      return { id: rows[0]!.id, brandId: input.brandId as string, siteKey: site.site_key, language, definition };
    });
    await this.renderVariants(company, made.id, made.brandId, made.language, made.definition, made.siteKey);
    return this.get(company, made.id);
  }

  /** Renders each variant into `rendered` (what the pop-up frame serves). */
  private async renderVariants(company: CompanyContext, id: string, brandId: string, language: PageLanguage, definition: PopupDefinition, siteKey: string): Promise<void> {
    const rendered: Record<string, { html: string; csp: string }> = {};
    for (const variant of ['a', 'b'] as const) {
      const document = definition.variants[variant];
      if (!document) continue;
      rendered[variant] = await this.renderer.render(company, { brandId, language, document: { ...document, seo: { title: '', description: '', ogImageAssetId: null } }, mode: 'popup', via: `pu_${id}_${variant}`, siteKey });
    }
    await this.database.inTenant(company.tenantId, (client) => client.query('UPDATE pages.popups SET rendered = $2 WHERE id = $1', [id, JSON.stringify(rendered)]));
  }

  /** PUT /v1/popups/:id { name?, definition? } */
  async update(company: CompanyContext, id: string, body: unknown): Promise<PopupDetail> {
    const input = objectWithOnly(body, ['name', 'definition']);
    const saved = await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status === 'archived') throw new ApiError(409, 'popup_archived');
      const problems: FieldProblem[] = [];
      let name = before.name;
      if (input.name !== undefined) {
        name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) problems.push({ field: 'name', code: 'field_required' });
        else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
      }
      let definition = before.definition;
      if (input.definition !== undefined) {
        const parsed = parsePopupDefinition(input.definition);
        problems.push(...parsed.problems.map((problem) => ({ ...problem, field: `definition.${problem.field}` })));
        definition = parsed.definition;
        // Forms must be this brand's published forms.
        const formIds = [...pageFormIds(definition.variants.a), ...(definition.variants.b ? pageFormIds(definition.variants.b) : [])];
        const forms = await this.renderer.formsOf(client, before.brand_id, formIds);
        for (const variant of ['a', 'b'] as const) {
          definition.variants[variant]?.blocks.forEach((block, i) => {
            if (block.type === 'form' && block.formId && !forms[block.formId]) problems.push({ field: `definition.variants.${variant}.blocks.${i}.formId`, code: 'page_form_unusable' });
          });
        }
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      await client.query('UPDATE pages.popups SET name = $2, definition = $3, updated_by = $4, updated_at = now() WHERE id = $1', [before.id, name, JSON.stringify(definition), company.userId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'popup', id: before.id, label: name },
        before: { name: before.name, trigger: before.definition.trigger.kind, ab: before.definition.ab.enabled, frequency: before.definition.caps.frequency },
        after: { name, trigger: definition.trigger.kind, ab: definition.ab.enabled, frequency: definition.caps.frequency },
      });
      return { brandId: before.brand_id, language: before.language, definition, siteKey: before.site_key };
    });
    await this.renderVariants(company, id, saved.brandId, saved.language, saved.definition, saved.siteKey);
    return this.get(company, id);
  }

  /** POST /v1/popups/:id/status { status: on | off | archived } */
  async setStatus(company: CompanyContext, id: string, body: unknown): Promise<PopupDetail | { archived: true }> {
    const input = objectWithOnly(body, ['status']);
    if (input.status !== 'on' && input.status !== 'off' && input.status !== 'archived') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'archived') throw new ApiError(409, 'popup_archived');
      if (row.status === input.status) return;
      await client.query('UPDATE pages.popups SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1', [row.id, input.status, company.userId]);
      await this.audit.record(client, { action: input.status === 'archived' ? 'archive' : 'update', record: { type: 'popup', id: row.id, label: row.name }, before: { status: row.status }, after: { status: input.status as string } });
    });
    if (input.status === 'archived') return { archived: true };
    return this.get(company, id);
  }

  /** POST /v1/popups/:id/winner { variant }: a person picks the winner; from then on only it shows. */
  async pickWinner(company: CompanyContext, id: string, body: unknown, now = new Date()): Promise<PopupDetail> {
    const input = objectWithOnly(body, ['variant']);
    if (input.variant !== 'a' && input.variant !== 'b' && input.variant !== null) throw ApiError.invalidFields([{ field: 'variant', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'archived') throw new ApiError(409, 'popup_archived');
      if (!row.definition.ab.enabled) throw new ApiError(409, 'popup_no_ab');
      const variant = input.variant as 'a' | 'b' | null;
      await client.query('UPDATE pages.popups SET winner = $2, winner_by_name = $3, winner_at = $4, updated_at = now() WHERE id = $1', [row.id, variant, variant ? company.userName : null, variant ? now : null]);
      const stats = await this.results(client, [row.id]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'popup', id: row.id, label: row.name },
        before: { winner: row.winner ?? '' },
        after: { winner: variant ?? '', ...Object.fromEntries(stats.map((item) => [`variant ${item.variant.toUpperCase()}`, `${item.conversions}/${item.views}`])) },
      });
    });
    return this.get(company, id);
  }

  /** POST /v1/popups/:id/preview { definition?, variant }: the variant as the builder shows it. */
  async preview(company: CompanyContext, id: string, body: unknown): Promise<{ html: string }> {
    const input = objectWithOnly(body ?? {}, ['definition', 'variant']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const definition = input.definition === undefined ? row.definition : parsePopupDefinition(input.definition).definition;
    const document = (input.variant === 'b' ? definition.variants.b : null) ?? definition.variants.a;
    return this.renderer.render(company, { brandId: row.brand_id, language: row.language, document: { ...document, seo: { title: '', description: '', ogImageAssetId: null } }, mode: 'preview', via: null, siteKey: row.site_key }).then(({ html }) => ({ html: html.replace('<body>', '<body class="wp-popup">') }));
  }
}
