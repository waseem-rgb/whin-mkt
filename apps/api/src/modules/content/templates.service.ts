// M05-03: templates per channel (email, WhatsApp, SMS, push, social, landing page) and language
// (EN/AR/HI). A template is a content item (kind 'template') with append-only versions; the
// approval workflow (statuses, Inbox, comments, the scheduling gate) is ContentApprovalService.
// Every save runs the template rules (variables from the fixed registry, channel limits) and the
// content checks (brand voice, claims, prices, the country pack's opt-out rules): a block refuses
// the save, warnings are kept with the version. Previews use the brand kit (forRendering) and the
// language's invented sample contact, never real contact data.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type ErrorCode, type Language, LANGUAGES, messageIn } from '../../errors/messages.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { inLanguage, normaliseText, runContentChecks, type Violation } from '../ai/content-checks.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { DEFAULT_KIT } from './brand-kit-rules.js';
import { type BrandKitRendering, BrandKitsService } from './brand-kits.service.js';
import { type AiDraftMarker, ContentApprovalService, ITEM_COLUMNS, type ItemRow, type VersionRow, versionView } from './content-approval.service.js';
import { assetRefs, buttonContrastWarnings, type EmailDocument, parseEmailBody, type RenderContext, type RenderImage, renderDocument } from './email-blocks.js';
import { SEASON_NAMES, type Starter, STARTERS, starterByKey } from './starter-templates.js';
import {
  allText,
  bodyDiff,
  CONTENT_STATUSES,
  type ContentStatus,
  parseBody,
  renderBody,
  renderEmailHtml,
  SMS_MAX_SEGMENTS,
  SMS_WARN_SEGMENTS,
  type SmsInfo,
  sampleValues,
  smsInfo,
  TEMPLATE_CATEGORIES,
  TEMPLATE_CHANNELS,
  type TemplateBody,
  type TemplateCategory,
  type TemplateChannel,
  type TemplateWarning,
  VARIABLE_NAMES,
  VARIABLES,
  variablesOf,
  WHATSAPP_CATEGORIES,
  WHATSAPP_CONTENT_CATEGORY,
  type WhatsAppCategory,
  whatsappMapping,
} from './template-rules.js';

export type Target = { brandId: string; channel: TemplateChannel; language: Language; category: TemplateCategory };

/** What a preview (and every save) finds. */
export type Evaluation = {
  body: TemplateBody;
  problems: FieldProblem[];
  warnings: TemplateWarning[];
  violations: Violation[];
  rendered: Record<string, string>;
  html: string | null;
  sms: SmsInfo | null;
  whatsapp: ReturnType<typeof whatsappMapping> | null;
  variables: string[];
  brand: BrandKitRendering;
  /** M06-02: an email built from blocks — its document, the plain-text part and the HTML kept with the version ({{variables}} unfilled). */
  document: EmailDocument | null;
  text: string | null;
  storedHtml: string | null;
  /** Library images the document uses (recorded in the asset's "Used in"). */
  assetIds: string[];
};

export type Scheme = 'auto' | 'light' | 'dark';

/** A template body for its channel (email: with or without blocks). */
export function parseAnyBody(channel: TemplateChannel, language: Language, input: unknown) {
  return channel === 'email' ? parseEmailBody(input, language) : { ...parseBody(channel, input), document: null };
}

const ACTIVITY_TYPE: Record<TemplateChannel, string> = { email: 'email', whatsapp: 'whatsapp', sms: 'sms', push: 'push', social: 'social', landing_page: 'landing_page' };
const AB_CHANNELS: readonly TemplateChannel[] = ['email', 'whatsapp', 'sms', 'push'];
const CHANNEL_NAMES: Record<TemplateChannel, string> = { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS', push: 'Push', social: 'Social post', landing_page: 'Landing page' };

@Injectable()
export class TemplatesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(BrandKitsService) private readonly kits: BrandKitsService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(ContentApprovalService) private readonly approval: ContentApprovalService,
  ) {}

  // ------------------------------------------------------------ the checks

  async country(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN');
  }

  /** Template rules + content checks + the country's opt-out rules, with the brand kit and sample contact. */
  async evaluate(company: CompanyContext, target: Target, bodyIn: unknown, renderOptions: { scheme?: Scheme } = {}): Promise<Evaluation> {
    const { body, problems, warnings, document } = parseAnyBody(target.channel, target.language, bodyIn);
    const brand = await this.kits.forRendering(company, target.brandId, target.language);
    const images = document ? await this.blockImages(company, target.brandId, document, problems) : {};
    const country = await this.country(company);
    const pack = this.packs.get(country);
    const values = sampleValues(target.language, brand.brandName);
    const rendered = renderBody(target.channel, body, values);
    const text = allText(target.channel, rendered, body);
    const { voice } = await this.voices.effective(company, target.brandId);
    const checkChannel = target.channel === 'push' || target.channel === 'landing_page' ? 'social' : target.channel;
    const options = this.voices.checkOptions(voice, { language: target.language, country, channel: checkChannel, category: target.category });
    const violations = text.trim() ? runContentChecks(text, options) : [];
    const ruleApplies = (type: string) => pack.rules.some((rule) => rule.type === type && (!rule.when?.channels || rule.when.channels.includes(target.channel as never)) && (!rule.when?.categories || rule.when.categories.includes(target.category as never)));
    // Promotional email: an unsubscribe link, in the template or in the brand kit's footer.
    if (target.channel === 'email' && ruleApplies('unsubscribe-link')) {
      // M06-02: a block email always ends with the footer block, which always carries the link.
      const inBody = variablesOf(body.body).includes('unsubscribe_link') || document !== null;
      const inFooter = Boolean(brand.footer?.unsubscribeLine.includes('{{unsubscribe_link}}'));
      if (!inBody && !inFooter) violations.push({ code: 'opt_out_missing', severity: 'block', term: '{{unsubscribe_link}}' });
    }
    // Promotional WhatsApp (Meta "marketing"): the pack says whether an opt-out button is required.
    if (target.channel === 'whatsapp' && target.category === 'promotional') {
      const rule = (pack.channels.whatsapp as { templates?: { optOutButtonFor?: string[]; optOutButtonOutcome?: 'warn' | 'block' } } | undefined)?.templates;
      if (rule?.optOutButtonFor?.includes('marketing')) {
        const stopWords = [...(pack.privacy?.optOutKeywords.stop ?? []), 'stop', 'opt out', 'unsubscribe'].map((word) => normaliseText(word)).filter((word) => word.length >= 3);
        const hasButton = (body.buttons ?? []).some((button) => button.type === 'quick_reply' && stopWords.some((word) => normaliseText(button.text).includes(word)));
        if (!hasButton) {
          if (rule.optOutButtonOutcome === 'block') violations.push({ code: 'opt_out_missing', severity: 'block', term: 'whatsapp' });
          else warnings.push({ code: 'whatsapp_opt_out_button_missing', field: 'body.buttons' });
        }
      }
    }
    let sms: SmsInfo | null = null;
    if (target.channel === 'sms' && body.body) {
      sms = smsInfo(rendered.body ?? '');
      if (sms.segments > SMS_MAX_SEGMENTS) problems.push({ field: 'body.body', code: 'template_sms_too_long' });
      else if (sms.segments > SMS_WARN_SEGMENTS) warnings.push({ code: 'sms_segments', field: 'body.body', params: { segments: sms.segments } });
    }
    // M05 system test: Hindi allows Latin script (Hinglish) only when the brand voice says so (as the agent).
    if (text.trim() && !inLanguage(text, target.language, target.language === 'hi' && voice.tone.hi.script === 'hinglish')) warnings.push({ code: 'language_mismatch', params: { language: target.language } });
    const footerText = brand.footer ? [brand.footer.senderName, brand.footer.address, brand.footer.unsubscribeLine].filter(Boolean).join('\n') : null;
    let blockEmail: { html: string; text: string; storedHtml: string } | null = null;
    if (document) {
      // WD-38: the footer must show the postal address; without one in the brand kit it is a warning
      // here (the send is refused later: M06-03).
      if (!brand.footer?.address) warnings.push({ code: 'email_footer_address_missing', field: 'body.blocks' });
      warnings.push(...buttonContrastWarnings(document, brand.colours));
      const context = (filled: boolean, scheme: Scheme): RenderContext => ({
        language: target.language,
        direction: brand.direction,
        subject: body.subject ?? '',
        preheader: body.preheader ?? '',
        brandName: brand.brandName,
        colours: brand.colours,
        fonts: { heading: brand.fonts.heading.stack, body: brand.fonts.body.stack },
        logo: brand.logos.light ? { url: brand.logos.light.url, width: brand.logos.light.width, height: brand.logos.light.height, alt: brand.logos.light.alt } : null,
        darkLogo: brand.logos.dark ? { url: brand.logos.dark.url, width: brand.logos.dark.width, height: brand.logos.dark.height, alt: brand.logos.dark.alt } : null,
        footer: brand.footer,
        values: filled ? values : null,
        images,
        scheme,
      });
      const shown = renderDocument(document, context(true, renderOptions.scheme ?? 'auto'));
      blockEmail = { html: shown.html, text: shown.text, storedHtml: renderDocument(document, context(false, 'auto')).html };
    }
    return {
      body,
      problems,
      warnings,
      violations,
      rendered,
      html: blockEmail ? blockEmail.html : target.channel === 'email' ? renderEmailHtml(body, values, { direction: brand.direction, language: target.language, footer: footerText }) : null,
      sms,
      whatsapp: target.channel === 'whatsapp' ? whatsappMapping(body) : null,
      variables: [...new Set(Object.values(body).flatMap((value) => (typeof value === 'string' ? variablesOf(value) : [])))],
      brand,
      document,
      text: blockEmail?.text ?? null,
      storedHtml: blockEmail?.storedHtml ?? null,
      assetIds: Object.keys(images),
    };
  }

  /**
   * M06-02: the library images a block email uses. Usable: an active image of the template's brand
   * (or, for people who see every brand, a company-wide one), shown from its email rendition. Other
   * brands' images, archived ones, documents and videos are refused on the block.
   */
  private async blockImages(company: CompanyContext, brandId: string, document: EmailDocument, problems: FieldProblem[]): Promise<Record<string, RenderImage>> {
    const refs = assetRefs(document);
    if (!refs.length) return {};
    const ids = [...new Set(refs.map((ref) => ref.assetId))].filter(isUuid);
    const rows = await this.database.inTenant(company.tenantId, async (client) =>
      (
        await client.query<{ id: string; brand_id: string | null; status: string; kind: string; content_type: string; variant: string | null; width: number | null; height: number | null }>(
          `SELECT a.id, a.brand_id, a.status, a.kind, a.content_type, f.variant, f.width, f.height
             FROM content.assets a LEFT JOIN content.asset_files f ON f.asset_id = a.id AND f.variant = 'email'
            WHERE a.id = ANY($1::uuid[])`,
          [ids],
        )
      ).rows,
    );
    const out: Record<string, RenderImage> = {};
    for (const row of rows) {
      const brandOk = row.brand_id === brandId || (row.brand_id === null && company.brandIds === null);
      const raster = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(row.content_type);
      if (!brandOk || row.status !== 'active' || row.kind !== 'image' || (!row.variant && !raster)) continue;
      out[row.id] = { url: `/v1/assets/${row.id}/file?variant=${row.variant ? 'email' : 'original'}&inline=1`, width: row.width, height: row.height };
    }
    for (const ref of refs) if (!out[ref.assetId]) problems.push({ field: ref.field, code: 'email_block_image_unusable' });
    return out;
  }

  /** M06-02: the library images a saved version uses appear in the asset's "Used in" (kept for every version). */
  private async recordAssetUse(client: pg.PoolClient, company: CompanyContext, itemId: string, assetIds: string[]) {
    for (const assetId of assetIds) {
      await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'template', $2, 'email_image', $3) ON CONFLICT DO NOTHING`, [assetId, itemId, company.userId]);
    }
  }

  private previewOf(evaluation: Evaluation, language: Language) {
    return {
      body: evaluation.body,
      rendered: evaluation.rendered,
      html: evaluation.html,
      text: evaluation.text,
      sms: evaluation.sms,
      whatsapp: evaluation.whatsapp,
      variables: evaluation.variables,
      problems: evaluation.problems.map((problem) => ({ ...problem, message: messageIn(problem.code as ErrorCode, language) })),
      warnings: evaluation.warnings,
      violations: evaluation.violations,
      blocked: evaluation.violations.some((violation) => violation.severity === 'block'),
      brand: evaluation.brand,
    };
  }

  /** Problems refuse with 400 (fields), a blocking check with 422 template_checks_blocked (the violations). */
  private refuseIfBad(evaluation: Evaluation) {
    if (evaluation.problems.length) throw ApiError.invalidFields(evaluation.problems);
    const blocks = evaluation.violations.filter((violation) => violation.severity === 'block');
    if (blocks.length) throw new ApiError(422, 'template_checks_blocked', [], {}, { violations: blocks });
  }

  private savedWarnings(evaluation: Evaluation) {
    return [...evaluation.warnings, ...evaluation.violations.filter((violation) => violation.severity === 'warn').map((violation) => ({ code: violation.code, params: { term: violation.term } }))];
  }

  // ------------------------------------------------------------ reading input

  private readTarget(input: Record<string, unknown>, problems: FieldProblem[]): Partial<Target> {
    const out: Partial<Target> = {};
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'field_invalid' });
    else out.brandId = input.brandId;
    if (!(TEMPLATE_CHANNELS as readonly unknown[]).includes(input.channel)) problems.push({ field: 'channel', code: input.channel === undefined ? 'field_required' : 'invalid_choice' });
    else out.channel = input.channel as TemplateChannel;
    if (!(LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: input.language === undefined ? 'field_required' : 'invalid_choice' });
    else out.language = input.language as Language;
    const category = input.category ?? 'promotional';
    if (!(TEMPLATE_CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });
    else out.category = category as TemplateCategory;
    return out;
  }

  private readName(value: unknown, problems: FieldProblem[], required: boolean): string | undefined {
    if (value === undefined) {
      if (required) problems.push({ field: 'name', code: 'field_required' });
      return undefined;
    }
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    if (!text) problems.push({ field: 'name', code: 'field_required' });
    else if (text.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    else if (/[<>{}]/.test(text)) problems.push({ field: 'name', code: 'field_invalid' });
    return text;
  }

  private readSeason(value: unknown, problems: FieldProblem[]): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value !== 'string' || !/^[a-z0-9-]{1,40}$/.test(value)) {
      problems.push({ field: 'season', code: 'field_invalid' });
      return undefined;
    }
    return value;
  }

  private readNote(value: unknown, problems: FieldProblem[]): string {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') {
      problems.push({ field: 'note', code: 'field_invalid' });
      return '';
    }
    const text = value.trim();
    if (text.length > 300) problems.push({ field: 'note', code: 'field_too_long' });
    return text;
  }

  private async activeBrand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    const row = (await client.query<{ id: string; name: string; status: string }>('SELECT id, name, status FROM tenant.brands WHERE id = $1', [brandId])).rows[0];
    if (!row) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    if (row.status !== 'active') throw new ApiError(409, 'template_brand_archived');
    return row;
  }

  // ------------------------------------------------------------ the gallery

  /** GET /v1/templates?channel=&language=&status=&brand=&season=&q=: the company's own templates. */
  list(company: CompanyContext, query: Record<string, unknown>) {
    const params: unknown[] = [company.brandIds];
    const where = ['($1::uuid[] IS NULL OR i.brand_id = ANY($1::uuid[]))'];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if ((TEMPLATE_CHANNELS as readonly unknown[]).includes(query.channel)) add('i.channel = ?', query.channel);
    if ((LANGUAGES as readonly unknown[]).includes(query.language)) add('i.language = ?', query.language);
    if ((CONTENT_STATUSES as readonly unknown[]).includes(query.status)) add('v.status = ?', query.status);
    if (typeof query.brand === 'string' && isUuid(query.brand)) add('i.brand_id = ?', query.brand);
    if (typeof query.season === 'string' && /^[a-z0-9-]{1,40}$/.test(query.season)) add('i.season = ?', query.season);
    if (typeof query.q === 'string' && query.q.trim()) {
      params.push(`%${query.q.trim().slice(0, 80).replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      where.push(`(i.name ILIKE $${params.length} OR v.body::text ILIKE $${params.length})`);
    }
    if (query.archived !== '1') where.push('i.archived_at IS NULL');
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ItemRow & { version: number; status: ContentStatus; body: TemplateBody; saved_at: Date; approved_version: number | null; ai_run_id: string | null }>(
        `SELECT ${ITEM_COLUMNS}, v.version, v.status, v.body, v.created_at AS saved_at, a.version AS approved_version, v.ai_run_id
           FROM content.items i JOIN tenant.brands b ON b.id = i.brand_id
           JOIN LATERAL (SELECT * FROM content.item_versions x WHERE x.item_id = i.id ORDER BY version DESC LIMIT 1) v ON TRUE
           LEFT JOIN LATERAL (SELECT version FROM content.item_versions x WHERE x.item_id = i.id AND x.status = 'approved' ORDER BY version DESC LIMIT 1) a ON TRUE
          WHERE i.kind = 'template' AND ${where.join(' AND ')}
          ORDER BY i.updated_at DESC, i.name LIMIT 300`,
        params,
      );
      const colours = await this.brandColours(client);
      const { rows: counts } = await client.query<{ status: ContentStatus; n: number }>(
        `SELECT v.status, count(*)::int AS n FROM content.items i
           JOIN LATERAL (SELECT status FROM content.item_versions x WHERE x.item_id = i.id ORDER BY version DESC LIMIT 1) v ON TRUE
          WHERE i.kind = 'template' AND i.archived_at IS NULL AND ($1::uuid[] IS NULL OR i.brand_id = ANY($1::uuid[])) GROUP BY v.status`,
        [company.brandIds],
      );
      return {
        canEdit: can(company, 'content:edit'),
        counts: Object.fromEntries(CONTENT_STATUSES.map((status) => [status, counts.find((row) => row.status === status)?.n ?? 0])),
        items: rows.map((row) => ({
          id: row.id,
          name: row.name,
          brand: { id: row.brand_id, name: row.brand_name },
          channel: row.channel,
          language: row.language,
          category: row.category,
          whatsappCategory: row.whatsapp_category,
          season: row.season,
          version: row.version,
          status: row.status,
          approvedVersion: row.approved_version,
          savedAt: row.saved_at.toISOString(),
          sample: row.sample,
          aiDraft: Boolean(row.ai_run_id),
          snippet: this.snippet(row.channel as TemplateChannel, row.body, row.language as Language, row.brand_name),
          colours: colours.get(row.brand_id) ?? { primary: DEFAULT_KIT.colours.primary, background: DEFAULT_KIT.colours.background, text: DEFAULT_KIT.colours.text },
        })),
      };
    });
  }

  private async brandColours(client: pg.PoolClient): Promise<Map<string, { primary: string; background: string; text: string }>> {
    const { rows } = await client.query<{ brand_id: string; kit: { colours: { primary: string; background: string; text: string } } }>(
      `SELECT DISTINCT ON (brand_id) brand_id, kit FROM content.brand_kit_versions ORDER BY brand_id, version DESC`,
    );
    return new Map(rows.map((row) => [row.brand_id, { primary: row.kit.colours.primary, background: row.kit.colours.background, text: row.kit.colours.text }]));
  }

  /** The first lines of a template with the sample contact, for the gallery's thumbnails. */
  private snippet(channel: TemplateChannel, body: TemplateBody, language: Language, brandName: string): { title: string; text: string } {
    const rendered = renderBody(channel, body, sampleValues(language, brandName));
    const title = rendered.subject || rendered.header || rendered.title || rendered.headline || '';
    return { title: title.slice(0, 80), text: (rendered.body ?? '').slice(0, 180) };
  }

  /** GET /v1/templates/variables: the registry with the sample contact per language. */
  variables() {
    return { items: VARIABLE_NAMES.map((name) => ({ name, samples: VARIABLES[name] })) };
  }

  // ------------------------------------------------------------ starters

  private seasonNames(country: string, season: string): Record<Language, string> {
    const holiday = this.packs.get(country).holidays.find((item) => item.id === season);
    return (holiday?.name as Record<Language, string> | undefined) ?? SEASON_NAMES[season] ?? { en: season, ar: season, hi: season };
  }

  private async previewBrand(company: CompanyContext, brandIn: unknown): Promise<{ id: string; name: string } | null> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY lower(name)`);
      const visible = rows.filter((row) => mayUseBrand(company, row.id));
      return visible.find((row) => row.id === brandIn) ?? visible[0] ?? null;
    });
  }

  /** GET /v1/templates/starters?channel=&language=&season=&q=: the read-only starters of the company's country. */
  async starters(company: CompanyContext, query: Record<string, unknown>) {
    const country = await this.country(company);
    const brand = await this.previewBrand(company, query.brand);
    const q = typeof query.q === 'string' ? normaliseText(query.q) : '';
    const items = STARTERS.filter(
      (starter) =>
        starter.country === country &&
        (!(TEMPLATE_CHANNELS as readonly unknown[]).includes(query.channel) || starter.channel === query.channel) &&
        (!(LANGUAGES as readonly unknown[]).includes(query.language) || starter.language === query.language) &&
        (typeof query.season !== 'string' || !query.season || starter.season === query.season),
    )
      .map((starter) => ({ starter, names: this.seasonNames(country, starter.season) }))
      .filter(({ starter, names }) => !q || [...Object.values(names), ...Object.values(starter.body).filter((value) => typeof value === 'string')].some((text) => normaliseText(text as string).includes(q)));
    const seasons = [...new Set(STARTERS.filter((starter) => starter.country === country).map((starter) => starter.season))].map((season) => ({ id: season, name: this.seasonNames(country, season) }));
    return {
      country,
      canEdit: can(company, 'content:edit'),
      previewBrand: brand,
      seasons,
      items: items.map(({ starter, names }) => ({
        key: starter.key,
        season: starter.season,
        seasonName: names,
        channel: starter.channel,
        language: starter.language,
        category: starter.category,
        snippet: this.snippet(starter.channel, starter.body, starter.language, brand?.name ?? ''),
      })),
    };
  }

  private starterFor(country: string, key: string): Starter {
    const starter = starterByKey(key);
    if (!starter || starter.country !== country) throw ApiError.notFound();
    return starter;
  }

  /** GET /v1/templates/starters/:key?brand=: one starter with its preview for a brand. */
  async starter(company: CompanyContext, language: Language, key: string, brandIn: unknown) {
    const country = await this.country(company);
    const starter = this.starterFor(country, key);
    const brand = await this.previewBrand(company, brandIn);
    if (!brand) throw ApiError.notFound();
    const evaluation = await this.evaluate(company, { brandId: brand.id, channel: starter.channel, language: starter.language, category: starter.category }, starter.body);
    return { key: starter.key, season: starter.season, seasonName: this.seasonNames(country, starter.season), channel: starter.channel, language: starter.language, category: starter.category, previewBrand: brand, preview: this.previewOf(evaluation, language) };
  }

  /** POST /v1/templates/starters/:key/duplicate { brandId, name? }: a Draft copy in the company's own templates. */
  async duplicateStarter(company: CompanyContext, key: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'name']);
    const country = await this.country(company);
    const starter = this.starterFor(country, key);
    const problems: FieldProblem[] = [];
    const name = this.readName(input.name, problems, false);
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const names = this.seasonNames(country, starter.season);
    return this.createItem(company, {
      target: { brandId: input.brandId as string, channel: starter.channel, language: starter.language, category: starter.category },
      name: name || `${names.en} · ${CHANNEL_NAMES[starter.channel]} (${starter.language.toUpperCase()})`,
      season: starter.season,
      starterKey: starter.key,
      copiedFrom: null,
      body: starter.body,
      note: '',
    });
  }

  // ------------------------------------------------------------ own templates

  /** POST /v1/templates/preview { brandId, channel, language, category, body }: nothing is saved. */
  async preview(company: CompanyContext, language: Language, body: unknown) {
    const input = objectWithOnly(body, ['brandId', 'channel', 'language', 'category', 'body', 'scheme']);
    const problems: FieldProblem[] = [];
    const target = this.readTarget(input, problems);
    // M06-02: the builder's preview forces light or dark (saved emails follow the reader's device).
    if (input.scheme !== undefined && input.scheme !== 'auto' && input.scheme !== 'light' && input.scheme !== 'dark') problems.push({ field: 'scheme', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (!mayUseBrand(company, target.brandId!)) throw ApiError.notFound();
    return this.previewOf(await this.evaluate(company, target as Target, input.body ?? {}, { scheme: (input.scheme as Scheme | undefined) ?? 'auto' }), language);
  }

  /** POST /v1/templates { brandId, name, channel, language, category, season?, body, note? }: version 1, a Draft. */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'name', 'channel', 'language', 'category', 'whatsappCategory', 'season', 'body', 'note']);
    const problems: FieldProblem[] = [];
    // M07-02: a WhatsApp template may name Meta's category; the template's own category follows it.
    const whatsappCategory = this.readWhatsAppCategory(input, problems);
    if (whatsappCategory) input.category = WHATSAPP_CONTENT_CATEGORY[whatsappCategory];
    const target = this.readTarget(input, problems);
    const name = this.readName(input.name, problems, true);
    const season = this.readSeason(input.season, problems);
    const note = this.readNote(input.note, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.createItem(company, { target: target as Target, name: name!, season: season ?? null, starterKey: null, copiedFrom: null, body: input.body ?? {}, note, whatsappCategory });
  }

  /**
   * M05-05: the Content agent's draft, saved as version 1 in Draft status (never Approved, never
   * submitted) with the AI draft marker and its run; written to the audit log as the agent acting
   * for the person. The caller has already checked it (blocks are refused here again).
   */
  async createAiDraft(company: CompanyContext, input: { target: Target; name: string; body: unknown; runId: string; marker: AiDraftMarker; agentName: string }) {
    return this.createItem(company, { target: input.target, name: input.name, season: null, starterKey: null, copiedFrom: null, body: input.body, note: '', ai: { runId: input.runId, marker: input.marker, agentName: input.agentName } });
  }

  /** M07-02: `whatsappCategory` (WhatsApp templates only): Meta's category; null = from the template's own category. */
  private readWhatsAppCategory(input: Record<string, unknown>, problems: FieldProblem[]): WhatsAppCategory | null {
    if (input.whatsappCategory === undefined || input.whatsappCategory === null) return null;
    if (!(WHATSAPP_CATEGORIES as readonly unknown[]).includes(input.whatsappCategory)) {
      problems.push({ field: 'whatsappCategory', code: 'invalid_choice' });
      return null;
    }
    return input.whatsappCategory as WhatsAppCategory;
  }

  private async createItem(company: CompanyContext, input: { target: Target; name: string; season: string | null; starterKey: string | null; copiedFrom: string | null; body: unknown; note: string; whatsappCategory?: WhatsAppCategory | null; ai?: { runId: string; marker: AiDraftMarker; agentName: string } }) {
    if (!mayUseBrand(company, input.target.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    const evaluation = await this.evaluate(company, input.target, input.body);
    this.refuseIfBad(evaluation);
    // M05-05: an AI draft must also be in the template's language (a warning for people, a block for the agent).
    if (input.ai && evaluation.warnings.some((warning) => warning.code === 'language_mismatch')) throw ApiError.invalidFields([{ field: 'body', code: 'field_invalid' }]);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      await this.activeBrand(client, company, input.target.brandId);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO content.items (kind, brand_id, name, channel, language, category, whatsapp_category, season, starter_key, copied_from, created_by, created_by_name, updated_by)
         VALUES ('template', $1, $2, $3, $4, $5, $11, $6, $7, $8, $9, $10, $9) RETURNING id`,
        [input.target.brandId, input.name, input.target.channel, input.target.language, input.target.category, input.season, input.starterKey, input.copiedFrom, company.userId, company.userName, input.target.channel === 'whatsapp' ? (input.whatsappCategory ?? null) : null],
      );
      const itemId = rows[0]!.id;
      await client.query(
        `INSERT INTO content.item_versions (item_id, version, body, warnings, note, created_by, created_by_name, ai_run_id, ai_draft, html) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [itemId, JSON.stringify(evaluation.body), JSON.stringify(this.savedWarnings(evaluation)), input.note, company.userId, company.userName, input.ai?.runId ?? null, input.ai ? JSON.stringify(input.ai.marker) : null, evaluation.storedHtml],
      );
      await this.recordAssetUse(client, company, itemId, evaluation.assetIds);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'content_template', id: itemId, label: `${input.name} · v1` },
        after: {
          name: input.name,
          brandId: input.target.brandId,
          channel: input.target.channel,
          language: input.target.language,
          category: input.target.category,
          ...(input.target.channel === 'whatsapp' && input.whatsappCategory && { whatsappCategory: input.whatsappCategory }),
          version: 1,
          status: 'draft',
          ...(input.starterKey && { starter: input.starterKey }),
          ...(input.copiedFrom && { copiedFrom: input.copiedFrom }),
          ...(input.ai && { aiDraft: true, runId: input.ai.runId, confidence: input.ai.marker.confidence }),
          ...(evaluation.document && { builtWithBlocks: true, blocks: evaluation.document.blocks.length }),
        },
        ...(input.ai && { actor: asAgent(input.ai.agentName, { id: company.userId, name: company.userName }) }),
      });
      return itemId;
    });
    return this.get(company, 'en', id);
  }

  /**
   * PUT /v1/templates/:id { name?, season?, category?, body?, note? }. A new body or category saves a
   * new Draft version (an approved one stays usable); name and season change the template only.
   * Refused while the newest version waits for approval (withdraw it first).
   */
  async save(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'season', 'category', 'whatsappCategory', 'body', 'note']);
    const problems: FieldProblem[] = [];
    const name = this.readName(input.name, problems, false);
    const season = this.readSeason(input.season, problems);
    const note = this.readNote(input.note, problems);
    const whatsappIn = this.readWhatsAppCategory(input, problems);
    if (input.category !== undefined && !(TEMPLATE_CATEGORIES as readonly unknown[]).includes(input.category)) problems.push({ field: 'category', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const current = await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      return { item, latest: await this.approval.latest(client, item.id) };
    });
    const isWhatsApp = current.item.channel === 'whatsapp';
    if (whatsappIn && !isWhatsApp) throw ApiError.invalidFields([{ field: 'whatsappCategory', code: 'invalid_choice' }]);
    // M07-02: for WhatsApp, Meta's category leads and the template's own category follows it.
    const currentWhatsApp = (current.item.whatsapp_category as WhatsAppCategory | null) ?? null;
    const whatsappCategory: WhatsAppCategory | null = !isWhatsApp
      ? null
      : (whatsappIn ??
        (input.category === undefined ? currentWhatsApp : input.category === 'promotional' ? 'marketing' : currentWhatsApp === 'authentication' ? 'authentication' : 'utility'));
    const category = whatsappIn ? WHATSAPP_CONTENT_CATEGORY[whatsappIn] : ((input.category as TemplateCategory | undefined) ?? (current.item.category as TemplateCategory));
    const whatsappChanged = isWhatsApp && whatsappCategory !== currentWhatsApp;
    const bodyChanged = input.body !== undefined && bodyDiff(current.latest.body, parseAnyBody(current.item.channel as TemplateChannel, current.item.language as Language, input.body).body).length > 0;
    const newVersion = bodyChanged || category !== current.item.category || whatsappChanged;
    const evaluation = newVersion
      ? await this.evaluate(company, { brandId: current.item.brand_id, channel: current.item.channel as TemplateChannel, language: current.item.language as Language, category }, input.body ?? current.latest.body)
      : null;
    if (evaluation) this.refuseIfBad(evaluation);
    await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id, true);
      if (item.archived_at) throw new ApiError(409, 'content_archived');
      const latest = await this.approval.latest(client, item.id, true);
      if (latest.status === 'awaiting_approval') throw new ApiError(409, 'content_awaiting_approval');
      if (latest.version !== current.latest.version) throw new ApiError(409, 'content_changed_meanwhile');
      // M05 system test (WD-35): the category was checked and approved with the text (opt-out and
      // consent rules follow it), so it cannot change once a version is approved; duplicate instead.
      if ((category !== item.category || whatsappChanged) && (await this.hasApprovedVersion(client, item.id))) throw new ApiError(409, 'template_category_locked');
      const itemChanges: Record<string, unknown> = {};
      if (name !== undefined && name !== item.name) itemChanges.name = name;
      if (season !== undefined && season !== item.season) itemChanges.season = season;
      if (category !== item.category) itemChanges.category = category;
      if (whatsappChanged) itemChanges.whatsapp_category = whatsappCategory;
      if (Object.keys(itemChanges).length) {
        await client.query(
          `UPDATE content.items SET name = $2, season = $3, category = $4, whatsapp_category = coalesce($6, whatsapp_category), updated_by = $5, updated_at = now() WHERE id = $1`,
          [item.id, itemChanges.name ?? item.name, 'season' in itemChanges ? itemChanges.season : item.season, category, company.userId, whatsappCategory],
        );
      }
      if (evaluation) {
        const version = latest.version + 1;
        await client.query(
          `INSERT INTO content.item_versions (item_id, version, body, warnings, note, created_by, created_by_name, html) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [item.id, version, JSON.stringify(evaluation.body), JSON.stringify(this.savedWarnings(evaluation)), note, company.userId, company.userName, evaluation.storedHtml],
        );
        await this.recordAssetUse(client, company, item.id, evaluation.assetIds);
        await client.query('UPDATE content.items SET updated_by = $2, updated_at = now() WHERE id = $1', [item.id, company.userId]);
        const changes = bodyDiff(latest.body, evaluation.body);
        await this.audit.record(client, {
          action: 'update',
          record: { type: 'content_template', id: item.id, label: `${itemChanges.name ?? item.name} · v${version}` },
          before: { version: latest.version, status: latest.status, ...Object.fromEntries(changes.map((change) => [change.field, change.before])), ...Object.fromEntries(Object.keys(itemChanges).map((key) => [key, (item as Record<string, unknown>)[key]])) },
          after: { version, status: 'draft', ...Object.fromEntries(changes.map((change) => [change.field, change.after])), ...itemChanges },
        });
      } else if (Object.keys(itemChanges).length) {
        await this.audit.record(client, {
          action: 'update',
          record: { type: 'content_template', id: item.id, label: `${itemChanges.name ?? item.name} · v${latest.version}` },
          before: Object.fromEntries(Object.keys(itemChanges).map((key) => [key, (item as Record<string, unknown>)[key]])),
          after: itemChanges,
        });
      }
    });
    return this.get(company, 'en', id);
  }

  private async hasApprovedVersion(client: pg.PoolClient, itemId: string): Promise<boolean> {
    const { rowCount } = await client.query(`SELECT 1 FROM content.item_versions WHERE item_id = $1 AND status = 'approved' LIMIT 1`, [itemId]);
    return Boolean(rowCount);
  }

  /** POST /v1/templates/:id/duplicate { name?, brandId? }: a new template from the newest version (a Draft). */
  async duplicate(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['name', 'brandId']);
    const problems: FieldProblem[] = [];
    const name = this.readName(input.name, problems, false);
    if (input.brandId !== undefined && (typeof input.brandId !== 'string' || !isUuid(input.brandId))) problems.push({ field: 'brandId', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const { item, latest } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.approval.item(client, company, id);
      return { item: found, latest: await this.approval.latest(client, found.id) };
    });
    return this.createItem(company, {
      target: { brandId: (input.brandId as string | undefined) ?? item.brand_id, channel: item.channel as TemplateChannel, language: item.language as Language, category: item.category as TemplateCategory },
      name: name || `${item.name} (copy)`.slice(0, 120),
      season: item.season,
      starterKey: item.starter_key,
      copiedFrom: item.id,
      body: latest.body,
      note: '',
      whatsappCategory: item.whatsapp_category as WhatsAppCategory | null,
    });
  }

  /** GET /v1/templates/:id: the template, its newest version with the preview, every version, where it is used, what this person may do. */
  async get(company: CompanyContext, language: Language, id: string) {
    const data = await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      const versions = await this.approval.versions(client, item.id);
      return { item, versions, usages: await this.usagesOf(client, item.id), approvedOnly: await this.approval.approvedOnly(client) };
    });
    const { item, versions } = data;
    const latest = versions.at(-1)!;
    const approved = [...versions].reverse().find((row) => row.status === 'approved') ?? null;
    const evaluation = await this.evaluate(company, { brandId: item.brand_id, channel: item.channel as TemplateChannel, language: item.language as Language, category: item.category as TemplateCategory }, latest.body);
    const editable = can(company, 'content:edit') && !item.archived_at;
    return {
      ...this.itemView(item),
      version: latest.version,
      status: latest.status,
      latest: { ...versionView(latest), body: latest.body, warnings: latest.warnings },
      approvedVersion: approved?.version ?? null,
      versions: versions.map(versionView).reverse(),
      preview: this.previewOf(evaluation, language),
      usages: data.usages,
      approvedOnly: data.approvedOnly,
      can: {
        edit: editable && latest.status !== 'awaiting_approval',
        // WD-35: the category is fixed once a version has been approved (duplicate to change it).
        changeCategory: editable && latest.status !== 'awaiting_approval' && approved === null,
        submit: editable && latest.status === 'draft',
        withdraw: editable && latest.status === 'awaiting_approval' && latest.submitted_by === company.userId,
        comment: this.approval.mayComment(company),
        duplicate: can(company, 'content:edit'),
        link: can(company, 'campaigns:edit'),
        // M05-05: Accept or Dismiss the AI chip of an AI draft (once, while it is the newest Draft).
        decideAiDraft: editable && Boolean(latest.ai_run_id) && !latest.ai_review && latest.status === 'draft',
        // M05 system test: the run log only for those who can open the run (its person, or those
        // who configure agents and are not brand-scoped), as GET /v1/ai/runs/:id decides.
        viewRun: Boolean(latest.ai_run_id) && can(company, 'agents:use') && (latest.created_by === company.userId || (can(company, 'agents:configure') && company.brandIds === null)),
      },
    };
  }

  /**
   * M05-05: POST /v1/templates/:id/ai-draft { decision: 'accepted' | 'dismissed' } — the AI chip of
   * an AI-drafted version. Accept keeps it as the person's Draft (they edit and submit it as usual);
   * Dismiss archives the template (it was never used or submitted). Once per draft, audited.
   */
  async decideAiDraft(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['decision']);
    if (input.decision !== 'accepted' && input.decision !== 'dismissed') throw ApiError.invalidFields([{ field: 'decision', code: 'invalid_choice' }]);
    const decision = input.decision;
    await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id, true);
      if (item.archived_at) throw new ApiError(409, 'content_archived');
      const latest = await this.approval.latest(client, item.id, true);
      if (!latest.ai_run_id) throw new ApiError(409, 'template_not_ai_draft');
      if (latest.ai_review || latest.status !== 'draft') throw new ApiError(409, 'template_ai_draft_decided');
      if (decision === 'dismissed') {
        const used = await client.query('SELECT 1 FROM content.template_usages WHERE item_id = $1 LIMIT 1', [item.id]);
        if (used.rowCount) throw new ApiError(409, 'template_ai_draft_decided');
      }
      await client.query('UPDATE content.item_versions SET ai_review = $2 WHERE id = $1', [latest.id, decision]);
      if (decision === 'dismissed') await client.query('UPDATE content.items SET archived_at = now(), updated_by = $2, updated_at = now() WHERE id = $1', [item.id, company.userId]);
      await this.audit.record(client, {
        action: decision === 'accepted' ? 'accept' : 'dismiss',
        record: { type: 'content_template', id: item.id, label: `${item.name} · v${latest.version}` },
        before: { aiReview: null },
        after: { aiReview: decision, runId: latest.ai_run_id, suggestedBy: 'Content agent', ...(decision === 'dismissed' && { archived: true }) },
      });
    });
    return this.get(company, 'en', id);
  }

  private itemView(item: ItemRow) {
    return {
      id: item.id,
      name: item.name,
      brand: { id: item.brand_id, name: item.brand_name },
      channel: item.channel,
      language: item.language,
      category: item.category,
      whatsappCategory: item.whatsapp_category,
      season: item.season,
      starterKey: item.starter_key,
      copiedFrom: item.copied_from,
      archived: item.archived_at !== null,
      sample: item.sample,
      createdBy: item.created_by_name,
      createdAt: item.created_at.toISOString(),
    };
  }

  /** GET /v1/templates/:id/versions/:n: one version with its preview. */
  async version(company: CompanyContext, language: Language, id: string, number: string) {
    const { item, row } = await this.versionRow(company, id, number);
    const evaluation = await this.evaluate(company, { brandId: item.brand_id, channel: item.channel as TemplateChannel, language: item.language as Language, category: item.category as TemplateCategory }, row.body);
    return { ...this.itemView(item), ...versionView(row), body: row.body, warnings: row.warnings, preview: this.previewOf(evaluation, language) };
  }

  private async versionRow(company: CompanyContext, id: string, number: string): Promise<{ item: ItemRow; row: VersionRow; approved: VersionRow | null }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      const row = /^\d{1,6}$/.test(number) ? (await client.query<VersionRow>('SELECT * FROM content.item_versions WHERE item_id = $1 AND version = $2', [item.id, Number(number)])).rows[0] : undefined;
      if (!row) throw ApiError.notFound();
      const approved = (await client.query<VersionRow>(`SELECT * FROM content.item_versions WHERE item_id = $1 AND status = 'approved' AND version < $2 ORDER BY version DESC LIMIT 1`, [item.id, row.version])).rows[0] ?? null;
      return { item, row, approved };
    });
  }

  /** GET /v1/templates/:id/versions/:n/review: what the approver sees — the preview, the checks and the difference from the last approved version. */
  async review(company: CompanyContext, language: Language, id: string, number: string) {
    const { item, row, approved } = await this.versionRow(company, id, number);
    const evaluation = await this.evaluate(company, { brandId: item.brand_id, channel: item.channel as TemplateChannel, language: item.language as Language, category: item.category as TemplateCategory }, row.body);
    return {
      ...this.itemView(item),
      ...versionView(row),
      body: row.body,
      preview: this.previewOf(evaluation, language),
      approvedVersion: approved?.version ?? null,
      changes: bodyDiff(approved?.body ?? null, row.body),
    };
  }

  // ------------------------------------------------------------ where a template is used (M05-04)

  private async usagesOf(client: pg.PoolClient, itemId: string) {
    const { rows } = await client.query<{ id: string; version: number; used_by_type: 'activity' | 'ab_variant'; used_by_id: string; variant: string; campaign_id: string; campaign_name: string; label: string | null; target_status: string | null; status: ContentStatus }>(
      `SELECT u.id, u.version, u.used_by_type, u.used_by_id, u.variant, u.campaign_id, c.name AS campaign_name,
              coalesce(a.name, t.name) AS label, coalesce(a.status, t.status) AS target_status, v.status
         FROM content.template_usages u
         JOIN campaigns.campaigns c ON c.id = u.campaign_id
         JOIN content.item_versions v ON v.item_id = u.item_id AND v.version = u.version
         LEFT JOIN campaigns.activities a ON u.used_by_type = 'activity' AND a.id = u.used_by_id
         LEFT JOIN campaigns.ab_tests t ON u.used_by_type = 'ab_variant' AND t.id = u.used_by_id
        WHERE u.item_id = $1 ORDER BY c.name, label, u.variant`,
      [itemId],
    );
    return rows.map((row) => ({
      id: row.id,
      version: row.version,
      versionStatus: row.status,
      type: row.used_by_type,
      targetId: row.used_by_id,
      variant: row.variant || null,
      campaign: { id: row.campaign_id, name: row.campaign_name },
      label: row.label ?? '',
      targetStatus: row.target_status,
    }));
  }

  /** GET /v1/templates/:id/usage-options: the brand's campaigns' activities and A/B tests on this channel that can use it. */
  usageOptions(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      const channel = item.channel as TemplateChannel;
      const { rows: activities } = await client.query<{ id: string; name: string; status: string; campaign_id: string; campaign_name: string }>(
        `SELECT a.id, a.name, a.status, c.id AS campaign_id, c.name AS campaign_name FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id
          WHERE a.type = $1 AND a.removed_at IS NULL AND a.status NOT IN ('completed', 'cancelled') AND c.status NOT IN ('completed', 'archived')
            AND (c.brand_id = $2 OR (c.brand_id IS NULL AND NOT $3)) ORDER BY c.name, a.starts_at`,
        [ACTIVITY_TYPE[channel], item.brand_id, company.brandIds !== null],
      );
      const tests = AB_CHANNELS.includes(channel)
        ? (
            await client.query<{ id: string; name: string; status: string; campaign_id: string; campaign_name: string; labels: string[] }>(
              `SELECT t.id, t.name, t.status, c.id AS campaign_id, c.name AS campaign_name, ARRAY(SELECT v->>'label' FROM jsonb_array_elements(t.variants) v) AS labels
                 FROM campaigns.ab_tests t JOIN campaigns.campaigns c ON c.id = t.campaign_id
                WHERE t.channel = $1 AND t.status IN ('draft', 'scheduled') AND c.status NOT IN ('completed', 'archived') AND (c.brand_id = $2 OR (c.brand_id IS NULL AND NOT $3)) ORDER BY c.name, t.created_at`,
              [channel, item.brand_id, company.brandIds !== null],
            )
          ).rows
        : [];
      const versions = (await this.approval.versions(client, item.id)).map((row) => ({ version: row.version, status: row.status })).reverse();
      return {
        versions,
        options: [
          ...activities.map((row) => ({ type: 'activity' as const, id: row.id, label: row.name, status: row.status, campaign: { id: row.campaign_id, name: row.campaign_name }, variants: [] as string[] })),
          ...tests.map((row) => ({ type: 'ab_variant' as const, id: row.id, label: row.name, status: row.status, campaign: { id: row.campaign_id, name: row.campaign_name }, variants: row.labels })),
        ],
      };
    });
  }

  /**
   * POST /v1/templates/:id/usages { type, targetId, variant?, version? }: an activity or an A/B test
   * variant uses this template (one template per activity / variant; linking again replaces it).
   * Version: the one given, else the newest approved, else the newest. Linking a version that is
   * not approved to something already scheduled is refused while "only approved" is on.
   */
  link(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['type', 'targetId', 'variant', 'version']);
    const problems: FieldProblem[] = [];
    if (input.type !== 'activity' && input.type !== 'ab_variant') problems.push({ field: 'type', code: 'invalid_choice' });
    if (typeof input.targetId !== 'string' || !isUuid(input.targetId)) problems.push({ field: 'targetId', code: 'field_invalid' });
    const variant = input.type === 'ab_variant' ? input.variant : '';
    if (input.type === 'ab_variant' && !['A', 'B', 'C', 'D'].includes(variant as string)) problems.push({ field: 'variant', code: 'invalid_choice' });
    if (input.version !== undefined && (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1)) problems.push({ field: 'version', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      // M05 system test: an archived template (e.g. a dismissed AI draft) cannot be used.
      if (item.archived_at) throw new ApiError(409, 'content_archived');
      const target =
        input.type === 'activity'
          ? (await client.query<{ id: string; name: string; status: string; type: string; campaign_id: string; brand_id: string | null; labels: string[] }>(
              `SELECT a.id, a.name, a.status, a.type, a.campaign_id, c.brand_id, '{}'::text[] AS labels FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id WHERE a.id = $1 AND a.removed_at IS NULL`,
              [input.targetId],
            )).rows[0]
          : (await client.query<{ id: string; name: string; status: string; type: string; campaign_id: string; brand_id: string | null; labels: string[] }>(
              `SELECT t.id, t.name, t.status, t.channel AS type, t.campaign_id, c.brand_id, ARRAY(SELECT v->>'label' FROM jsonb_array_elements(t.variants) v) AS labels FROM campaigns.ab_tests t JOIN campaigns.campaigns c ON c.id = t.campaign_id WHERE t.id = $1`,
              [input.targetId],
            )).rows[0];
      // Agency members: only their brands' campaigns (never a campaign without a brand).
      if (!target || (target.brand_id ? !mayUseBrand(company, target.brand_id) : company.brandIds !== null)) throw ApiError.invalidFields([{ field: 'targetId', code: 'field_invalid' }]);
      if (target.type !== ACTIVITY_TYPE[item.channel as TemplateChannel]) throw new ApiError(409, 'template_usage_channel');
      if (target.brand_id && target.brand_id !== item.brand_id) throw new ApiError(409, 'template_usage_brand');
      if (input.type === 'ab_variant' && !target.labels.includes(variant as string)) throw ApiError.invalidFields([{ field: 'variant', code: 'invalid_choice' }]);
      if (['completed', 'cancelled'].includes(target.status)) throw new ApiError(409, 'template_usage_target_closed');
      const versions = await this.approval.versions(client, item.id);
      const chosen = input.version !== undefined ? versions.find((row) => row.version === input.version) : ([...versions].reverse().find((row) => row.status === 'approved') ?? versions.at(-1));
      if (!chosen) throw ApiError.invalidFields([{ field: 'version', code: 'field_invalid' }]);
      // An A/B test waiting for its winner decision still sends (the winner goes to the rest).
      if (['scheduled', 'running', 'needs_decision'].includes(target.status) && chosen.status !== 'approved' && (await this.approval.approvedOnly(client))) {
        throw new ApiError(409, 'content_not_approved', [], {}, { items: [{ itemId: item.id, name: item.name, version: chosen.version, status: chosen.status }] });
      }
      const before = (await client.query<{ item_id: string; version: number }>(`SELECT item_id, version FROM content.template_usages WHERE used_by_type = $1 AND used_by_id = $2 AND variant = $3`, [input.type, target.id, variant])).rows[0];
      await client.query(
        `INSERT INTO content.template_usages (item_id, version, used_by_type, used_by_id, variant, campaign_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, used_by_type, used_by_id, variant) DO UPDATE SET item_id = $1, version = $2, created_by = $7, created_at = now()`,
        [item.id, chosen.version, input.type, target.id, variant, target.campaign_id, company.userId],
      );
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'template_usage', id: target.id, label: `${target.name}${variant ? ` · ${variant}` : ''}` },
        before: before ? { templateId: before.item_id, version: before.version } : null,
        after: { templateId: item.id, template: item.name, version: chosen.version, campaignId: target.campaign_id },
      });
      return { usages: await this.usagesOf(client, item.id) };
    });
  }

  /** DELETE /v1/templates/:id/usages/:usageId */
  unlink(company: CompanyContext, id: string, usageId: string) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    if (!isUuid(usageId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.approval.item(client, company, id);
      const { rows } = await client.query<{ used_by_id: string; version: number; variant: string }>('DELETE FROM content.template_usages WHERE id = $1 AND item_id = $2 RETURNING used_by_id, version, variant', [usageId, item.id]);
      if (!rows[0]) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'template_usage', id: rows[0].used_by_id, label: item.name }, before: { templateId: item.id, version: rows[0].version, ...(rows[0].variant && { variant: rows[0].variant }) } });
      return { usages: await this.usagesOf(client, item.id) };
    });
  }
}
