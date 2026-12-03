// M11-03: the UTM builder and link manager. Links are built from a campaign / activity (its M04-02
// tags) or typed, checked against the company's UTM naming rules, and get a short address on this
// app's own path (/l/<code>) with click counts, an optional QR code (SVG) and an end date. A click
// opens the destination with the UTM tags and the link's code (wl), so the site script credits the
// visit to the campaign (attribution touchpoints). Only http(s) destinations; one outside the brand's
// own or allowed domains needs "use anyway" and is audited (WD-136).
// campaigns:view reads; campaigns:edit makes and changes links; company:edit changes the rules.
// Agency: their brands only.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { qrSvg } from './qr-svg.js';
import { checkUtm, DEFAULT_UTM_RULES, domainAllowed, hostOf, isBot, LINK_CODE, linkTarget, newLinkCode, normaliseUtm, safeDestination, UTM_VALUE, type UtmField, type UtmRules, type UtmTags, utmOfUrl } from './tracking-rules.js';
import { brandScope, NO_COMPANY } from './tracking-store.js';

type LinkRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
  activity_id: string | null;
  activity_name: string | null;
  code: string;
  name: string;
  destination: string;
  utm: UtmTags;
  target_url: string;
  domain_check: 'brand' | 'other';
  status: 'active' | 'archived';
  expires_at: Date | null;
  clicks: number;
  last_clicked_at: Date | null;
  created_by_name: string | null;
  created_at: Date;
};

const SELECT = `SELECT l.id, l.brand_id, b.name AS brand_name, l.campaign_id, c.name AS campaign_name, l.activity_id, a.name AS activity_name, l.code, l.name, l.destination, l.utm,
  l.target_url, l.domain_check, l.status, l.expires_at, l.clicks, l.last_clicked_at, l.created_by_name, l.created_at
  FROM tracking.links l JOIN tenant.brands b ON b.id = l.brand_id LEFT JOIN campaigns.campaigns c ON c.id = l.campaign_id LEFT JOIN campaigns.activities a ON a.id = l.activity_id`;

const UTM_INPUT: Record<string, UtmField> = { source: 'utm_source', medium: 'utm_medium', campaign: 'utm_campaign', term: 'utm_term', content: 'utm_content' };
const MAX_BULK = 100;
const DAY = 86_400_000;

/** An end date: an exact time, or a day (YYYY-MM-DD) that ends at midnight in the company's time zone. */
type Expiry = Date | { day: string } | null;
type LinkInput = { name: string; destination: string; utm: UtmTags; campaignId: string | null; activityId: string | null; expiresAt: Expiry; otherDomainOk: boolean };

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * WD-143: clicks counted per link (300 in 10 minutes) and per company (3000 in 10 minutes) — never per
 * address (behind the web proxy every visitor has the same one), so one company's link cannot use up
 * another's. A click over a limit still opens the page; it is just not counted.
 */
export const CLICK_LIMITS = { linkPerTenMinutes: 300, companyPerTenMinutes: 3000 };

/** An end date as typed: a day or an ISO time; 'bad' when neither. Empty / null: no end date. */
export function readExpiry(value: unknown): Expiry | 'bad' | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return 'bad';
  if (DAY_ONLY.test(value)) return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? 'bad' : { day: value };
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'bad' : parsed;
}

@Injectable()
export class LinksService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  shortUrl(code: string): string {
    return `${this.config.webOrigin}/l/${code}`;
  }

  private view(row: LinkRow, now = new Date()) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name } : null,
      activity: row.activity_id ? { id: row.activity_id, name: row.activity_name } : null,
      code: row.code,
      shortUrl: this.shortUrl(row.code),
      name: row.name,
      destination: row.destination,
      utm: row.utm,
      targetUrl: row.target_url,
      domainCheck: row.domain_check,
      status: row.status === 'active' && row.expires_at && row.expires_at.getTime() <= now.getTime() ? 'expired' : row.status,
      expiresAt: row.expires_at?.toISOString() ?? null,
      clicks: row.clicks,
      lastClickedAt: row.last_clicked_at?.toISOString() ?? null,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
    };
  }

  /** A day's end (23:59:59) in the company's time zone; an exact time stays as it is. */
  private async endOf(client: pg.PoolClient, expiry: Expiry): Promise<Date | null> {
    if (!expiry || expiry instanceof Date) return expiry;
    const { rows } = await client.query<{ at: Date }>(
      `SELECT ((($1::date + 1)::timestamp AT TIME ZONE time_zone) - interval '1 second') AS at FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`,
      [expiry.day],
    );
    return rows[0]!.at;
  }

  // ------------------------------------------------------------------ rules

  async rulesOf(client: pg.PoolClient): Promise<UtmRules> {
    const row = (await client.query<{ sources: string[]; mediums: string[]; separator: '-' | '_' }>('SELECT sources, mediums, separator FROM tracking.utm_rules')).rows[0];
    return row ?? DEFAULT_UTM_RULES;
  }

  /** GET /v1/tracking/utm-rules */
  async rules(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const saved = (await client.query('SELECT 1 FROM tracking.utm_rules')).rowCount ?? 0;
      return { ...(await this.rulesOf(client)), saved: saved > 0, canEdit: can(company, 'company:edit') };
    });
  }

  /** PUT /v1/tracking/utm-rules { sources, mediums, separator } — lower case values only (WD-135). */
  async updateRules(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['sources', 'mediums', 'separator']);
    const problems: FieldProblem[] = [];
    const list = (field: 'sources' | 'mediums') => {
      const value = input[field];
      if (!Array.isArray(value) || value.length < 1 || value.length > 50) {
        problems.push({ field, code: 'field_invalid' });
        return [];
      }
      const out: string[] = [];
      value.forEach((item, index) => {
        if (typeof item !== 'string' || !UTM_VALUE.test(item)) problems.push({ field: `${field}.${index}`, code: 'utm_value_invalid' });
        else if (!out.includes(item)) out.push(item);
      });
      return out;
    };
    const sources = list('sources');
    const mediums = list('mediums');
    const separator = input.separator === '_' ? '_' : input.separator === '-' ? '-' : (problems.push({ field: 'separator', code: 'invalid_choice' }), '-');
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.rulesOf(client);
      const existed = (await client.query('SELECT 1 FROM tracking.utm_rules')).rowCount ?? 0;
      await client.query(
        `INSERT INTO tracking.utm_rules (tenant_id, sources, mediums, separator, updated_by) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET sources = EXCLUDED.sources, mediums = EXCLUDED.mediums, separator = EXCLUDED.separator, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [sources, mediums, separator, company.userId],
      );
      await this.audit.record(client, {
        action: existed ? 'update' : 'create',
        record: { type: 'utm_rules', label: 'UTM rules' },
        before: existed ? { sources: before.sources.join(', '), mediums: before.mediums.join(', '), separator: before.separator } : null,
        after: { sources: sources.join(', '), mediums: mediums.join(', '), separator },
      });
    });
    return this.rules(company);
  }

  /** POST /v1/tracking/utm/check { url } or { utm } — typos and inconsistencies against the rules, with fixes. */
  async check(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['url', 'utm']);
    let tags: Partial<Record<UtmField, string>> = {};
    if (typeof input.url === 'string' && input.url.trim()) tags = utmOfUrl(input.url.trim());
    else if (input.utm && typeof input.utm === 'object') {
      for (const [key, field] of Object.entries(UTM_INPUT)) {
        const value = (input.utm as Record<string, unknown>)[key];
        if (typeof value === 'string') tags[field] = value.slice(0, 200);
      }
    } else throw ApiError.invalidFields([{ field: 'url', code: 'field_required' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const rules = await this.rulesOf(client);
      const issues = checkUtm(tags, rules);
      // The same campaign tag typed differently in other links of the company (e.g. "Diwali_2026").
      const campaignTag = tags.utm_campaign ? normaliseUtm(tags.utm_campaign, rules.separator) : '';
      const params: unknown[] = [];
      const scope = brandScope(company, params, 'brand_id');
      const known = campaignTag
        ? (await client.query<{ tag: string }>(`SELECT DISTINCT utm->>'utm_campaign' AS tag FROM tracking.links WHERE ${scope} AND utm ? 'utm_campaign' LIMIT 500`, params)).rows.map((row) => row.tag)
        : [];
      const similar = known.filter((tag) => tag !== campaignTag && tag.replace(/[-_]/g, '') === campaignTag.replace(/[-_]/g, ''));
      return { tags, issues, similarCampaigns: similar, rules };
    });
  }

  // ------------------------------------------------------------------ links

  /** GET /v1/tracking/links/options — brands, campaigns with their activities' tags, the rules. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const brands = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands b WHERE status = 'active' AND ${brandScope(company, params, 'b.id')} ORDER BY name`, params);
      const campaignParams: unknown[] = [];
      const scope = company.brandIds === null ? 'TRUE' : (campaignParams.push(company.brandIds), `c.brand_id = ANY($1::uuid[])`);
      const campaigns = await client.query<{ id: string; name: string; brand_id: string | null; activities: { id: string; name: string; type: string; utm: Record<string, string>; destination: string | null }[] }>(
        `SELECT c.id, c.name, c.brand_id,
                coalesce((SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'type', a.type, 'destination', a.destination_url,
                   'utm', json_build_object('source', a.utm_source, 'medium', a.utm_medium, 'campaign', a.utm_campaign, 'content', a.utm_content)) ORDER BY a.created_at)
                   FROM campaigns.activities a WHERE a.campaign_id = c.id AND a.removed_at IS NULL), '[]'::json) AS activities
           FROM campaigns.campaigns c WHERE c.status <> 'archived' AND ${scope} ORDER BY c.name LIMIT 300`,
        campaignParams,
      );
      return {
        brands: brands.rows,
        campaigns: campaigns.rows.map((row) => ({ id: row.id, name: row.name, brandId: row.brand_id, activities: row.activities })),
        rules: await this.rulesOf(client),
        origin: this.config.webOrigin,
        canEdit: can(company, 'campaigns:edit'),
      };
    });
  }

  /** GET /v1/tracking/links?campaignId=&brandId=&status= */
  async list(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const where = [brandScope(company, params, 'l.brand_id')];
      if (isUuid(query.campaignId)) where.push(`l.campaign_id = $${params.push(query.campaignId)}`);
      if (isUuid(query.brandId)) where.push(`l.brand_id = $${params.push(query.brandId)}`);
      if (query.status === 'archived') where.push(`l.status = 'archived'`);
      else where.push(`l.status = 'active'`);
      const { rows } = await client.query<LinkRow>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC LIMIT 500`, params);
      const items = rows.map((row) => this.view(row, now));
      return { items, totalClicks: items.reduce((total, item) => total + item.clicks, 0), canEdit: can(company, 'campaigns:edit') };
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<LinkRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<LinkRow>(`${SELECT} WHERE l.id = $1 ${lock ? 'FOR UPDATE OF l' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/tracking/links/:id — with clicks per day (30 days) and the QR code. */
  async get(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      // Days in the company's time zone (M11 system test CW7).
      const daily = await client.query<{ day: string; clicks: number }>(
        `SELECT to_char(clicked_at AT TIME ZONE (SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid), 'YYYY-MM-DD') AS day, count(*)::int AS clicks
           FROM tracking.link_clicks WHERE link_id = $1 AND clicked_at > $2 GROUP BY 1 ORDER BY 1`,
        [row.id, new Date(now.getTime() - 30 * DAY)],
      );
      return { ...this.view(row, now), daily: daily.rows, qrSvg: qrSvg(this.shortUrl(row.code), row.name) };
    });
  }

  /** The brand's own domains: its tracking allowed domains and its verified landing page domains. */
  private async brandDomains(client: pg.PoolClient, brandId: string): Promise<string[]> {
    const { rows } = await client.query<{ domain: string }>(
      `SELECT unnest(t.allowed_domains) AS domain FROM tracking.site_settings t WHERE t.brand_id = $1
       UNION SELECT d.domain FROM pages.domains d JOIN pages.sites s ON s.id = d.site_id WHERE s.brand_id = $1 AND d.status = 'verified'`,
      [brandId],
    );
    return rows.map((row) => row.domain);
  }

  /** One link's fields read and checked (field names under `prefix`). Defaults from the activity's tags. */
  private readLink(raw: unknown, prefix: string, defaults: Partial<LinkInput>, problems: FieldProblem[]): LinkInput {
    const input = objectWithOnly(raw ?? {}, ['name', 'destination', 'utm', 'campaignId', 'activityId', 'expiresAt', 'otherDomainOk']);
    const field = (name: string) => `${prefix}${name}`;
    const name = typeof input.name === 'string' ? input.name.trim() : (defaults.name ?? '');
    if (!name) problems.push({ field: field('name'), code: 'field_required' });
    else if (name.length > 120) problems.push({ field: field('name'), code: 'field_too_long' });
    const destinationRaw = input.destination ?? defaults.destination;
    const destination = safeDestination(destinationRaw);
    if (!destinationRaw) problems.push({ field: field('destination'), code: 'field_required' });
    else if (!destination) problems.push({ field: field('destination'), code: 'link_url_unsafe' });
    const utm: UtmTags = { ...(defaults.utm ?? {}) };
    if (input.utm !== undefined) {
      if (!input.utm || typeof input.utm !== 'object') problems.push({ field: field('utm'), code: 'field_invalid' });
      else
        for (const [key, utmField] of Object.entries(UTM_INPUT)) {
          const value = (input.utm as Record<string, unknown>)[key];
          if (value === undefined) continue;
          if (value === null || value === '') delete utm[utmField];
          else if (typeof value !== 'string' || !UTM_VALUE.test(value)) problems.push({ field: field(`utm.${key}`), code: 'utm_value_invalid' });
          else utm[utmField] = value;
        }
    }
    for (const required of ['utm_source', 'utm_medium', 'utm_campaign'] as const) if (!utm[required]) problems.push({ field: field(`utm.${required.slice(4)}`), code: 'field_required' });
    let expiresAt: Expiry = defaults.expiresAt ?? null;
    const expiry = readExpiry(input.expiresAt);
    if (expiry === 'bad') problems.push({ field: field('expiresAt'), code: 'field_invalid' });
    else if (expiry !== undefined) expiresAt = expiry;
    const campaignId = input.campaignId === undefined ? (defaults.campaignId ?? null) : input.campaignId === null ? null : isUuid(input.campaignId) ? input.campaignId : (problems.push({ field: field('campaignId'), code: 'invalid_choice' }), null);
    const activityId = input.activityId === undefined ? (defaults.activityId ?? null) : input.activityId === null ? null : isUuid(input.activityId) ? input.activityId : (problems.push({ field: field('activityId'), code: 'invalid_choice' }), null);
    const otherDomainOk = input.otherDomainOk === undefined ? (defaults.otherDomainOk ?? false) : input.otherDomainOk === true;
    return { name, destination: destination ?? '', utm, campaignId, activityId, expiresAt, otherDomainOk };
  }

  /** Checks a link against the company, its campaign / activity, the rules and the brand's domains. */
  private async validate(client: pg.PoolClient, company: CompanyContext, brandId: string, link: LinkInput, prefix: string, rules: UtmRules, domains: string[], problems: FieldProblem[]): Promise<'brand' | 'other'> {
    if (link.campaignId) {
      const campaign = (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM campaigns.campaigns WHERE id = $1 AND status <> 'archived'`, [link.campaignId])).rows[0];
      // A campaign of another brand never; one with no brand only for people who see every brand
      // (Agency sees only the campaigns of its own brands — M11 system test CW8).
      const wrongBrand = campaign?.brand_id ? campaign.brand_id !== brandId : company.brandIds !== null;
      if (!campaign || wrongBrand) problems.push({ field: `${prefix}campaignId`, code: 'invalid_choice' });
    }
    if (link.activityId) {
      const activity = (await client.query<{ campaign_id: string }>('SELECT campaign_id FROM campaigns.activities WHERE id = $1 AND removed_at IS NULL', [link.activityId])).rows[0];
      if (!activity || activity.campaign_id !== link.campaignId) problems.push({ field: `${prefix}activityId`, code: 'invalid_choice' });
    }
    for (const [field, list] of [
      ['utm_source', rules.sources],
      ['utm_medium', rules.mediums],
    ] as const) {
      const value = link.utm[field];
      if (value && UTM_VALUE.test(value) && !list.includes(value)) problems.push({ field: `${prefix}utm.${field.slice(4)}`, code: 'utm_value_not_allowed' });
    }
    if (!link.destination) return 'other';
    const host = hostOf(link.destination)!;
    const own = host === hostOf(this.config.webOrigin) || domainAllowed(host, domains);
    if (!own && !link.otherDomainOk) problems.push({ field: `${prefix}destination`, code: 'link_other_domain' });
    return own ? 'brand' : 'other';
  }

  private async insert(client: pg.PoolClient, company: CompanyContext, brand: { id: string; name: string }, link: LinkInput, check: 'brand' | 'other'): Promise<string> {
    const expiresAt = await this.endOf(client, link.expiresAt);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const code = newLinkCode();
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO tracking.links (brand_id, campaign_id, activity_id, code, name, destination, utm, target_url, domain_check, expires_at, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $11) ON CONFLICT (code) DO NOTHING RETURNING id`,
        [brand.id, link.campaignId, link.activityId, code, link.name, link.destination, JSON.stringify(link.utm), linkTarget(link.destination, link.utm, code), check, expiresAt, company.userId, company.userName.slice(0, 200)],
      );
      if (!rows[0]) continue;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'tracked_link', id: rows[0].id, label: link.name },
        after: { brand: brand.name, code, destination: link.destination, ...link.utm, campaignId: link.campaignId, expiresAt: expiresAt?.toISOString() ?? null, domainCheck: check, ...(check === 'other' ? { outsideBrandDomainsAccepted: true } : {}) },
      });
      return rows[0].id;
    }
    throw new Error('No free link code');
  }

  private async brandOf(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<{ id: string; name: string }> {
    if (!isUuid(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const row = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rows[0];
    if (!row || !mayUseBrand(company, row.id)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return row;
  }

  /** The tags of an activity (when one is named and the link gives none of its own). */
  private async activityDefaults(client: pg.PoolClient, activityId: unknown): Promise<Partial<LinkInput>> {
    if (!isUuid(activityId)) return {};
    const row = (await client.query<{ campaign_id: string; name: string; destination_url: string | null; utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string }>(
      'SELECT campaign_id, name, destination_url, utm_source, utm_medium, utm_campaign, utm_content FROM campaigns.activities WHERE id = $1 AND removed_at IS NULL',
      [activityId],
    )).rows[0];
    if (!row) return {};
    return { name: row.name, campaignId: row.campaign_id, ...(row.destination_url ? { destination: row.destination_url } : {}), utm: { utm_source: row.utm_source, utm_medium: row.utm_medium, utm_campaign: row.utm_campaign, utm_content: row.utm_content } };
  }

  /** POST /v1/tracking/links { brandId, name, destination, utm, campaignId?, activityId?, expiresAt?, otherDomainOk? } */
  async create(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['brandId', 'name', 'destination', 'utm', 'campaignId', 'activityId', 'expiresAt', 'otherDomainOk']);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brandOf(client, company, input.brandId);
      const problems: FieldProblem[] = [];
      const { brandId: _brand, ...rest } = input;
      const link = this.readLink(rest, '', await this.activityDefaults(client, input.activityId), problems);
      const check = await this.validate(client, company, brand.id, link, '', await this.rulesOf(client), await this.brandDomains(client, brand.id), problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      return this.insert(client, company, brand, link, check);
    });
    return this.get(company, id);
  }

  /**
   * M12-02: a short link made by another module inside its own transaction (a social post's link per
   * network), with the same checks as POST /v1/tracking/links: the UTM rules, the brand's domains
   * ("use anyway" only when `otherDomainOk`), the campaign of the brand. Field problems come back
   * under `prefix`. Audited like every link.
   */
  async createWithin(client: pg.PoolClient, company: CompanyContext, brand: { id: string; name: string }, input: { name: string; destination: string; utm: { source: string; medium: string; campaign: string; content?: string }; campaignId: string | null; otherDomainOk: boolean }, prefix: string): Promise<{ id: string; code: string; shortUrl: string }> {
    const problems: FieldProblem[] = [];
    const link = this.readLink({ name: input.name.slice(0, 120), destination: input.destination, utm: input.utm, campaignId: input.campaignId, otherDomainOk: input.otherDomainOk }, prefix, {}, problems);
    const check = await this.validate(client, company, brand.id, link, prefix, await this.rulesOf(client), await this.brandDomains(client, brand.id), problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    const id = await this.insert(client, company, brand, link, check);
    const code = (await client.query<{ code: string }>('SELECT code FROM tracking.links WHERE id = $1', [id])).rows[0]!.code;
    return { id, code, shortUrl: this.shortUrl(code) };
  }

  /** M12-02: the UTM sources the company's rules allow (a social post's network falls back to "social"). */
  async allowedSources(client: pg.PoolClient): Promise<string[]> {
    return (await this.rulesOf(client)).sources;
  }

  /**
   * POST /v1/tracking/links/bulk { brandId, campaignId?, destination?, expiresAt?, otherDomainOk?, items: [{ … } | { activityId }] }
   * Up to 100 links in one go, all checked first (nothing is made when one is wrong).
   */
  async bulk(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['brandId', 'campaignId', 'destination', 'expiresAt', 'otherDomainOk', 'items']);
    if (!Array.isArray(input.items) || input.items.length === 0) throw ApiError.invalidFields([{ field: 'items', code: 'field_required' }]);
    if (input.items.length > MAX_BULK) throw ApiError.invalidFields([{ field: 'items', code: 'link_bulk_too_many' }]);
    const items = input.items as unknown[];
    const ids = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brandOf(client, company, input.brandId);
      const rules = await this.rulesOf(client);
      const domains = await this.brandDomains(client, brand.id);
      const problems: FieldProblem[] = [];
      // A bad shared end date is a 400 on expiresAt, never a crash (M11 system test CW6).
      const expiry = readExpiry(input.expiresAt);
      if (expiry === 'bad') problems.push({ field: 'expiresAt', code: 'field_invalid' });
      const shared: Partial<LinkInput> = {
        ...(isUuid(input.campaignId) ? { campaignId: input.campaignId } : {}),
        ...(typeof input.destination === 'string' && input.destination ? { destination: input.destination } : {}),
        ...(expiry && expiry !== 'bad' ? { expiresAt: expiry } : {}),
        otherDomainOk: input.otherDomainOk === true,
      };
      if (input.campaignId !== undefined && input.campaignId !== null && !isUuid(input.campaignId)) problems.push({ field: 'campaignId', code: 'invalid_choice' });
      const links: { link: LinkInput; check: 'brand' | 'other' }[] = [];
      for (const [index, item] of items.entries()) {
        const activity = await this.activityDefaults(client, (item as { activityId?: unknown } | null)?.activityId);
        const defaults = { ...shared, ...activity, ...(shared.destination ? { destination: shared.destination } : {}) };
        const link = this.readLink(item, `items.${index}.`, defaults, problems);
        links.push({ link, check: await this.validate(client, company, brand.id, link, `items.${index}.`, rules, domains, problems) });
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const made: string[] = [];
      for (const { link, check } of links) made.push(await this.insert(client, company, brand, link, check));
      return made;
    });
    const list = await this.list(company, {});
    return { created: ids.length, items: list.items.filter((item) => ids.includes(item.id)) };
  }

  /** PUT /v1/tracking/links/:id { name?, expiresAt?, status? } — the address and tags never change (printed QR codes keep working). */
  async update(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['name', 'expiresAt', 'status']);
    const problems: FieldProblem[] = [];
    if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120)) problems.push({ field: 'name', code: 'field_invalid' });
    if (input.status !== undefined && input.status !== 'active' && input.status !== 'archived') problems.push({ field: 'status', code: 'invalid_choice' });
    const expiresAt = readExpiry(input.expiresAt);
    if (expiresAt === 'bad') problems.push({ field: 'expiresAt', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      const name = typeof input.name === 'string' ? input.name.trim() : row.name;
      const status = (input.status as 'active' | 'archived' | undefined) ?? row.status;
      const expires = expiresAt === undefined ? row.expires_at : await this.endOf(client, expiresAt as Expiry);
      await client.query('UPDATE tracking.links SET name = $2, status = $3, expires_at = $4, updated_by = $5, updated_at = now() WHERE id = $1', [row.id, name, status, expires, company.userId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'tracked_link', id: row.id, label: name },
        before: { name: row.name, status: row.status, expiresAt: row.expires_at?.toISOString() ?? null },
        after: { name, status, expiresAt: expires?.toISOString() ?? null },
      });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------------ the public short address

  /**
   * GET /v1/public/links/:code — where /l/<code> goes. Counts the click (not bots, not a HEAD request
   * — `count: false` —, within the per-link and per-company limits of WD-143). Archived: not found;
   * past its end date: 410 link_expired.
   */
  async resolve(code: string, meta: { ip: string | null; userAgent: string | null; referer: string | null; count?: boolean }, now = new Date()): Promise<{ url: string }> {
    if (!LINK_CODE.test(String(code))) throw ApiError.notFound();
    const found = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.link_code', $1, true)`, [code]);
      return (await client.query<{ id: string; tenant_id: string }>('SELECT id, tenant_id FROM tracking.links WHERE code = $1', [code])).rows[0] ?? null;
    });
    if (!found) throw ApiError.notFound();
    let counted = meta.count !== false && !isBot(meta.userAgent);
    if (counted) {
      try {
        await checkLimits(this.database.pool, [
          { key: `link-click:link:${found.id}`, max: CLICK_LIMITS.linkPerTenMinutes, seconds: 10 * 60 },
          { key: `link-click:company:${found.tenant_id}`, max: CLICK_LIMITS.companyPerTenMinutes, seconds: 10 * 60 },
        ]);
      } catch {
        counted = false;
      }
    }
    return this.database.inTenant(found.tenant_id, async (client) => {
      const { rows } = await client.query<{ target_url: string; status: string; expires_at: Date | null }>(
        `SELECT l.target_url, l.status, l.expires_at FROM tracking.links l JOIN tenant.brands b ON b.id = l.brand_id AND b.status = 'active' WHERE l.id = $1`,
        [found.id],
      );
      const row = rows[0];
      if (!row || row.status !== 'active') throw ApiError.notFound();
      if (row.expires_at && row.expires_at.getTime() <= now.getTime()) throw new ApiError(410, 'link_expired');
      // WD-136: only http(s) ever leaves here, whatever is stored.
      const url = safeDestination(row.target_url);
      if (!url) throw ApiError.notFound();
      if (counted) {
        await client.query('INSERT INTO tracking.link_clicks (link_id, clicked_at, referrer_host) VALUES ($1, $2, $3)', [found.id, now, hostOf(meta.referer)]);
        await client.query('UPDATE tracking.links SET clicks = clicks + 1, last_clicked_at = $2 WHERE id = $1', [found.id, now]);
      }
      return { url };
    });
  }
}

