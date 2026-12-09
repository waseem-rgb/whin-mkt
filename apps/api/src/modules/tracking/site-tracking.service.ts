// M11-01: the brand's site script as a tracker (it is the M08-03 script, extended; no second one).
//   - Without analytics consent: an anonymous count only (a number per day; no id, no storage, no
//     page address, no UTM) where the country pack allows it (WD-131). Never with DNT / GPC.
//   - With analytics consent: a first-party visitor id (the browser's own random id, kept here only
//     as a keyed hash), sessions, page views with UTM / referrer / short link, custom events.
//   - A known contact only after our own signed link (an email / WhatsApp / SMS click, its "wmc") or
//     a form answer (its receipt), and only with marketing consent; then the visit history goes on
//     the contact's timeline (and into attribution touchpoints as page views).
//   - Bots, floods and sites not on the allowed domains are not counted. Visit-level data is deleted
//     after the pack's retention days, and with the contact on erasure.
// Settings › Website tracking: the snippet, allowed domains, "Check install" (a mock: no network)
// and when the script was last seen. content:view reads; content:edit changes. Agency: their brands.
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { readFormReceipt } from '../leads/form-receipt.js';
import { PageRenderService } from '../pages/page-render.service.js';
import { PagesPublicService } from '../pages/pages-public.service.js';
import { ConsentBannerService } from './consent-banner.service.js';
import { BROWSER_ID, domainAllowed, EVENT_NAME, EVENT_PROPS, hostOf, isBot, keyedHash, LINK_CODE, readDomain, readHitUtm, readPath, readProps, UUID } from './tracking-rules.js';
import { allowedHost, brandScope, bumpStats, type HitMeta, limitKeyPart, NO_COMPANY, siteByKey, type SiteRef, type SiteSettings as Settings, upsertVisitor, type VisitorRow } from './tracking-store.js';
import { onlyActive } from '../platform/site-settings.js';

export type { HitMeta } from './tracking-store.js';

/** WD-131: the script counts as installed when it reported a hit in the last 7 days. */
const INSTALLED_DAYS = 7;
/** WD-132: a signed link's click names the visitor only within 30 minutes of the click. */
const CLICK_WINDOW_MS = 30 * 60_000;
const DAY = 86_400_000;
const PURGE_MINUTES = 60;
/**
 * WD-143: limits per site (one company can never use up another's), per visitor where there is one;
 * 10-minute windows. Never per address: behind the web proxy every visitor has the same one.
 */
export const HIT_LIMITS = { sitePerTenMinutes: 6000, visitorPerTenMinutes: 300, siteEventsPerTenMinutes: 3000, visitorEventsPerTenMinutes: 100 };

@Injectable()
export class SiteTrackingService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PagesPublicService) private readonly pagesPublic: PagesPublicService,
    @Inject(PageRenderService) private readonly render: PageRenderService,
    @Inject(ConsentBannerService) private readonly banners: ConsentBannerService,
  ) {}

  onModuleInit(): void {
    // The site script's settings: the tracking rules and the consent banner.
    this.pagesPublic.onScriptConfig(async (client, site) => {
      const pack = this.packs.get(site.country);
      return {
        tracking: { anonymousCount: pack.tracking?.anonymousCountWithoutConsent === true, props: EVENT_PROPS },
        banner: await this.banners.publicBanner(client, site.brandId),
      };
    });
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      this.timer = setInterval(() => void this.purgeEverywhere().catch(() => undefined), PURGE_MINUTES * 60_000);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private get webHost(): string {
    return hostOf(this.config.webOrigin) ?? 'localhost';
  }

  snippet(siteKey: string): string {
    return `<script src="${this.config.webOrigin}/t/${siteKey}.js" async></script>`;
  }

  // ------------------------------------------------------------------ settings

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
  }

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!isUuid(brandId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rows[0] || !mayUseBrand(company, rows[0].id)) throw ApiError.notFound();
    return rows[0];
  }

  /** GET /v1/tracking/sites — every brand in reach with its site key, snippet, domains and install status. */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [new Date(now.getTime() - 30 * DAY).toISOString().slice(0, 10)];
      const scope = brandScope(company, params, 'b.id');
      const { rows } = await client.query<{ id: string; name: string; site_id: string | null; site_key: string | null } & Partial<Settings> & { banner_status: string | null; banner_version: number | null; banner_languages: string[] | null; views30: number | null }>(
        `SELECT b.id, b.name, s.id AS site_id, s.site_key, t.allowed_domains, t.last_seen_at, t.last_seen_host, t.checked_at, t.check_result, t.checked_host,
                n.status AS banner_status, n.version AS banner_version, n.languages AS banner_languages,
                (SELECT sum(views)::int FROM tracking.daily_stats d WHERE d.site_id = s.id AND d.day > $1::date) AS views30
           FROM tenant.brands b LEFT JOIN pages.sites s ON s.brand_id = b.id LEFT JOIN tracking.site_settings t ON t.site_id = s.id LEFT JOIN tracking.banners n ON n.brand_id = b.id
          WHERE b.status = 'active' AND ${scope} ORDER BY b.name`,
        params,
      );
      const pack = this.packs.get(await this.country(client));
      const domains = await client.query<{ site_id: string; domain: string }>(`SELECT site_id, domain FROM pages.domains WHERE status = 'verified'`);
      return {
        items: rows.map((row) => ({
          brand: { id: row.id, name: row.name },
          siteKey: row.site_key,
          snippet: row.site_key ? this.snippet(row.site_key) : null,
          allowedDomains: row.allowed_domains ?? [],
          pageDomains: domains.rows.filter((domain) => domain.site_id === row.site_id).map((domain) => domain.domain),
          status: !row.site_key ? 'no_key' : row.last_seen_at && now.getTime() - row.last_seen_at.getTime() <= INSTALLED_DAYS * DAY ? 'installed' : row.last_seen_at ? 'stale' : 'not_seen',
          lastSeenAt: row.last_seen_at?.toISOString() ?? null,
          lastSeenHost: row.last_seen_host ?? null,
          check: row.checked_at ? { at: row.checked_at.toISOString(), result: row.check_result, host: row.checked_host ?? null } : null,
          views30: row.views30 ?? 0,
          banner: row.banner_status ? { status: row.banner_status, version: row.banner_version, languages: row.banner_languages } : null,
          canEdit: can(company, 'content:edit'),
        })),
        rules: {
          consentRequired: pack.tracking?.analyticsConsentRequired ?? true,
          anonymousCount: pack.tracking?.anonymousCountWithoutConsent === true,
          retentionDays: pack.tracking?.retentionDays ?? 180,
          consentProofDays: pack.tracking?.consentProofDays ?? 1095,
          eventFields: EVENT_PROPS,
        },
        origin: this.config.webOrigin,
      };
    });
  }

  /** POST /v1/tracking/sites/:brandId — makes the brand's site key (the same key its pages and pop-ups use). */
  async ensure(company: CompanyContext, brandId: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const had = await client.query('SELECT 1 FROM pages.sites WHERE brand_id = $1', [brand.id]);
      const site = await this.render.ensureSite(client, brand.id, brand.name);
      if (!had.rowCount) await this.audit.record(client, { action: 'create', record: { type: 'site_tracking', id: site.id, label: brand.name }, after: { siteKey: site.site_key } });
    });
    return this.list(company);
  }

  /** PUT /v1/tracking/sites/:brandId { allowedDomains } — the domains that may send hits (empty: any). */
  async update(company: CompanyContext, brandId: string, body: unknown) {
    const input = objectWithOnly(body, ['allowedDomains']);
    const problems: FieldProblem[] = [];
    if (!Array.isArray(input.allowedDomains) || input.allowedDomains.length > 20) problems.push({ field: 'allowedDomains', code: 'field_invalid' });
    const domains: string[] = [];
    (Array.isArray(input.allowedDomains) ? input.allowedDomains : []).forEach((value, index) => {
      const domain = readDomain(value);
      if (!domain) problems.push({ field: `allowedDomains.${index}`, code: 'tracking_domain_invalid' });
      else if (!domains.includes(domain)) domains.push(domain);
    });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = await this.render.ensureSite(client, brand.id, brand.name);
      const before = (await client.query<{ allowed_domains: string[] }>('SELECT allowed_domains FROM tracking.site_settings WHERE site_id = $1 FOR UPDATE', [site.id])).rows[0];
      await client.query(
        `INSERT INTO tracking.site_settings (site_id, brand_id, allowed_domains, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (site_id) DO UPDATE SET allowed_domains = EXCLUDED.allowed_domains, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [site.id, brand.id, domains, company.userId],
      );
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'site_tracking', id: site.id, label: brand.name },
        before: before ? { allowedDomains: before.allowed_domains.join(', ') } : null,
        after: { allowedDomains: domains.join(', ') },
      });
    });
    return this.list(company);
  }

  /**
   * POST /v1/tracking/sites/:brandId/check — "Check install". WD-131: a mock with no network call:
   * found when the script reported a hit in the last 7 days (from that host), otherwise not found;
   * "no domain" when no allowed domain is set and nothing was ever seen.
   */
  async check(company: CompanyContext, brandId: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = await this.render.ensureSite(client, brand.id, brand.name);
      const row = (await client.query<Settings>('SELECT * FROM tracking.site_settings WHERE site_id = $1', [site.id])).rows[0];
      const recent = row?.last_seen_at && now.getTime() - row.last_seen_at.getTime() <= INSTALLED_DAYS * DAY;
      const result = recent ? 'found' : !row?.allowed_domains.length && !row?.last_seen_at ? 'no_domain' : 'not_found';
      const host = recent ? row!.last_seen_host : (row?.allowed_domains[0] ?? null);
      await client.query(
        `INSERT INTO tracking.site_settings (site_id, brand_id, checked_at, check_result, checked_host, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (site_id) DO UPDATE SET checked_at = EXCLUDED.checked_at, check_result = EXCLUDED.check_result, checked_host = EXCLUDED.checked_host, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [site.id, brand.id, now, result, host, company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'site_tracking', id: site.id, label: brand.name }, after: { checkInstall: result, host } });
    });
    return this.list(company, now);
  }

  /** GET /v1/tracking/sites/:brandId/stats?days=30 — numbers per day, top pages, sources and events (no person). */
  async stats(company: CompanyContext, brandId: string, daysIn: unknown, now = new Date()) {
    const days = [7, 30, 90].includes(Number(daysIn)) ? Number(daysIn) : 30;
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = (await client.query<{ id: string; site_key: string }>('SELECT id, site_key FROM pages.sites WHERE brand_id = $1', [brand.id])).rows[0];
      const from = new Date(now.getTime() - (days - 1) * DAY);
      const fromDay = from.toISOString().slice(0, 10);
      const empty = { views: 0, entries: 0, consentedViews: 0, sessions: 0, newVisitors: 0, visitors: 0, events: 0, bots: 0, blocked: 0, identified: 0 };
      if (!site) return { brand, days, totals: empty, series: [], topPages: [], topSources: [], topEvents: [], recent: [] };
      const series = await client.query<{ day: string; views: number; entries: number; consented_views: number; sessions: number; new_visitors: number; events: number; bots: number; blocked: number }>(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, views, entries, consented_views, sessions, new_visitors, events, bots, blocked FROM tracking.daily_stats WHERE site_id = $1 AND day >= $2 ORDER BY day`,
        [site.id, fromDay],
      );
      const sum = (key: 'views' | 'entries' | 'consented_views' | 'sessions' | 'new_visitors' | 'events' | 'bots' | 'blocked') => series.rows.reduce((total, row) => total + row[key], 0);
      const people = (
        await client.query<{ visitors: number; identified: number }>(
          `SELECT count(DISTINCT e.visitor_id)::int AS visitors, count(DISTINCT e.visitor_id) FILTER (WHERE v.contact_id IS NOT NULL)::int AS identified
             FROM tracking.events e JOIN tracking.visitors v ON v.id = e.visitor_id WHERE e.site_id = $1 AND e.occurred_at >= $2`,
          [site.id, from],
        )
      ).rows[0]!;
      const topPages = await client.query<{ path: string; views: number }>(`SELECT path, count(*)::int AS views FROM tracking.events WHERE site_id = $1 AND kind = 'page_view' AND occurred_at >= $2 GROUP BY path ORDER BY views DESC, path LIMIT 10`, [site.id, from]);
      const topSources = await client.query<{ source: string; views: number }>(
        `SELECT coalesce(nullif(utm->>'utm_source', ''), referrer_host, 'direct') AS source, count(*)::int AS views FROM tracking.events WHERE site_id = $1 AND kind = 'page_view' AND occurred_at >= $2 GROUP BY 1 ORDER BY views DESC, 1 LIMIT 10`,
        [site.id, from],
      );
      const topEvents = await client.query<{ name: string; count: number }>(`SELECT name, count(*)::int AS count FROM tracking.events WHERE site_id = $1 AND kind = 'event' AND occurred_at >= $2 GROUP BY name ORDER BY count DESC, name LIMIT 10`, [site.id, from]);
      const recent = await client.query<{ kind: string; name: string | null; path: string; source: string | null; occurred_at: Date }>(
        `SELECT kind, name, path, coalesce(nullif(utm->>'utm_source', ''), referrer_host) AS source, occurred_at FROM tracking.events WHERE site_id = $1 ORDER BY occurred_at DESC LIMIT 15`,
        [site.id],
      );
      return {
        brand,
        days,
        totals: { views: sum('views'), entries: sum('entries'), consentedViews: sum('consented_views'), sessions: sum('sessions'), newVisitors: sum('new_visitors'), visitors: people.visitors, events: sum('events'), bots: sum('bots'), blocked: sum('blocked'), identified: people.identified },
        series: series.rows.map((row) => ({ day: row.day, views: row.views, entries: row.entries, consentedViews: row.consented_views, sessions: row.sessions })),
        topPages: topPages.rows,
        topSources: topSources.rows,
        topEvents: topEvents.rows,
        recent: recent.rows.map((row) => ({ kind: row.kind, name: row.name, path: row.path, source: row.source, at: row.occurred_at.toISOString() })),
      };
    });
  }

  // ------------------------------------------------------------------ hits from the site script

  /**
   * GET /v1/public/sites/:siteKey/collect — e=pv (page view), e=ev (custom event), e=id (identify).
   * Consent flags from the script: a=1 analytics (then v = visitor id, s = session id), m=1 marketing.
   * Always answered "received" with nothing in it. Order (WD-144): the site's limits first, then the
   * allowed domains, then bots, then the browser's Do-Not-Track / Global Privacy Control signal.
   */
  async collect(siteKey: string, query: Record<string, unknown>, meta: HitMeta, now = new Date()): Promise<void> {
    const kind = query.e;
    if (kind !== 'pv' && kind !== 'ev' && kind !== 'id') return;
    const site = await siteByKey(this.database, String(siteKey));
    if (!site) return;
    const analyticsId = query.a === '1' && typeof query.v === 'string' && BROWSER_ID.test(query.v) ? keyedHash(this.config.authSecret, 'visitor', site.tenant_id, site.id, query.v) : null;
    const limits = [{ key: `site-hit:site:${site.id}`, max: HIT_LIMITS.sitePerTenMinutes, seconds: 10 * 60 }];
    if (analyticsId) limits.push({ key: `site-hit:v:${site.id}:${limitKeyPart(analyticsId)}`, max: HIT_LIMITS.visitorPerTenMinutes, seconds: 10 * 60 });
    if (kind === 'ev') {
      limits.push({ key: `site-event:site:${site.id}`, max: HIT_LIMITS.siteEventsPerTenMinutes, seconds: 10 * 60 });
      if (analyticsId) limits.push({ key: `site-event:v:${site.id}:${limitKeyPart(analyticsId)}`, max: HIT_LIMITS.visitorEventsPerTenMinutes, seconds: 10 * 60 });
    }
    try {
      await checkLimits(this.database.pool, limits);
    } catch {
      return;
    }
    await this.database.inTenant(site.tenant_id, async (client) => {
      const settings = (await client.query<Settings>('SELECT * FROM tracking.site_settings WHERE site_id = $1', [site.id])).rows[0];
      const allowed = await allowedHost(client, site.id, settings, meta, this.webHost);
      if (!allowed.ok) {
        await bumpStats(client, site.id, now, { blocked: 1 });
        return;
      }
      if (isBot(meta.userAgent) || query.wd === '1') {
        await bumpStats(client, site.id, now, { bots: 1 });
        return;
      }
      await this.seen(client, site, settings, allowed.host, now);
      // The browser asks not to be tracked (DNT / Sec-GPC): nothing is counted or kept (WD-144).
      if (meta.privacySignal) return;
      const visitor = analyticsId ? await upsertVisitor(client, site.id, analyticsId, now) : null;
      const marketing = Boolean(analyticsId) && query.m === '1';
      if (kind === 'pv') {
        // lc=1: consent came after this page's anonymous count (the view is not counted twice).
        const counted = query.lc === '1' ? 0 : 1;
        const entries = counted && query.en === '1' ? 1 : 0;
        // The M08 per-day counter (the funnel's site-script page views, WD-119) keeps counting.
        if (counted)
          await client.query(`INSERT INTO pages.site_stats (site_id, day, views) VALUES ($1, $2::date, 1) ON CONFLICT (site_id, day) DO UPDATE SET views = pages.site_stats.views + 1`, [site.id, now.toISOString().slice(0, 10)]);
        if (!visitor) {
          await bumpStats(client, site.id, now, { views: counted, entries });
          return;
        }
        await bumpStats(client, site.id, now, { views: counted, entries, consented_views: 1, sessions: query.ns === '1' ? 1 : 0, new_visitors: visitor.inserted ? 1 : 0 });
        if (marketing && typeof query.wmc === 'string' && UUID.test(query.wmc)) await this.identifyByClick(client, site, visitor, query.wmc, now);
        await this.store(client, site, visitor, query, 'page_view', null, {}, now);
        return;
      }
      if (kind === 'ev') {
        const name = typeof query.n === 'string' && EVENT_NAME.test(query.n) ? query.n : null;
        if (!name) return;
        await bumpStats(client, site.id, now, { events: 1 });
        if (!visitor) return;
        await this.store(client, site, visitor, query, 'event', name, readProps(query.pr).props, now);
        return;
      }
      // e=id: a form answer's receipt (handed in by the script after the form was sent in a frame).
      if (visitor && marketing) await this.identifyByForm(client, site, visitor, query.fr, now);
    });
  }

  /** When the script was last seen, and from which host (written at most once a minute). */
  private async seen(client: pg.PoolClient, site: SiteRef, settings: Settings | undefined, host: string | null, now: Date): Promise<void> {
    if (settings?.last_seen_at && now.getTime() - settings.last_seen_at.getTime() < 60_000 && settings.last_seen_host === host) return;
    await client.query(
      `INSERT INTO tracking.site_settings (site_id, brand_id, last_seen_at, last_seen_host) VALUES ($1, $2, $3, $4)
       ON CONFLICT (site_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at, last_seen_host = coalesce(EXCLUDED.last_seen_host, tracking.site_settings.last_seen_host)`,
      [site.id, site.brand_id, now, host],
    );
  }

  /** A consenting visitor's page view or event; on the contact's timeline when the visitor is known. */
  private async store(client: pg.PoolClient, site: SiteRef, visitor: VisitorRow, query: Record<string, unknown>, kind: 'page_view' | 'event', name: string | null, props: Record<string, unknown>, now: Date): Promise<void> {
    const utm = readHitUtm(query);
    const path = readPath(query.p);
    const referrer = hostOf(query.r);
    const session = typeof query.s === 'string' && BROWSER_ID.test(query.s) ? keyedHash(this.config.authSecret, 'session', site.tenant_id, site.id, query.s) : null;
    // A short link (wl=<code>) names its campaign: the visit is credited to it (attribution).
    const link = typeof query.wl === 'string' && LINK_CODE.test(query.wl) ? (await client.query<{ id: string; campaign_id: string | null }>('SELECT id, campaign_id FROM tracking.links WHERE code = $1 AND brand_id = $2', [query.wl, site.brand_id])).rows[0] : undefined;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO tracking.events (site_id, visitor_id, session_hash, kind, name, path, referrer_host, utm, campaign_id, link_id, props, occurred_at, on_timeline)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [site.id, visitor.id, session, kind, name, path, referrer === this.webHost ? null : referrer, JSON.stringify(utm), link?.campaign_id ?? null, link?.id ?? null, JSON.stringify(props), now, false],
    );
    if (visitor.contact_id) await this.toTimeline(client, site, visitor.contact_id, [rows[0]!.id]);
  }

  /** Puts these stored events on the contact's timeline (page views feed the attribution touchpoints). */
  private async toTimeline(client: pg.PoolClient, site: SiteRef, contactId: string, eventIds: string[] | 'all-of-visitor', visitorId?: string): Promise<number> {
    const contact = await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1 AND erased_at IS NULL', [contactId]);
    if (!contact.rowCount) return 0;
    const where = eventIds === 'all-of-visitor' ? 'e.visitor_id = $3' : 'e.id = ANY($3::uuid[])';
    const { rowCount } = await client.query(
      `WITH picked AS (
         SELECT e.id FROM tracking.events e WHERE ${where} AND NOT e.on_timeline ORDER BY e.occurred_at DESC LIMIT 500
       ), marked AS (
         UPDATE tracking.events e SET on_timeline = true FROM picked WHERE e.id = picked.id
         RETURNING e.kind, e.name, e.path, e.utm, e.campaign_id, e.props, e.occurred_at
       )
       INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source)
       SELECT $1, CASE WHEN kind = 'page_view' THEN 'page_view' ELSE 'site_event' END, occurred_at, 'web',
              jsonb_strip_nulls(jsonb_build_object('page', path, 'event', name, 'brandId', $2::text, 'campaignId', campaign_id::text, 'utm', CASE WHEN utm = '{}'::jsonb THEN NULL ELSE utm END,
                'props', CASE WHEN props = '{}'::jsonb THEN NULL ELSE props END)),
              'site_script'
         FROM marked`,
      [contactId, site.brand_id, eventIds === 'all-of-visitor' ? visitorId : eventIds],
    );
    return rowCount ?? 0;
  }

  /** WD-132: our own email / WhatsApp / SMS link click (wmc) of the same brand, within 30 minutes, used once. */
  private async identifyByClick(client: pg.PoolClient, site: SiteRef, visitor: VisitorRow, clickId: string, now: Date): Promise<void> {
    const email = await client.query<{ contact_id: string | null; brand_id: string; clicked_at: Date }>(
      `SELECT m.contact_id, s.brand_id, c.clicked_at FROM email.link_clicks c JOIN email.send_messages m ON m.id = c.message_id JOIN email.sends s ON s.id = c.send_id WHERE c.id = $1`,
      [clickId],
    );
    let found: { contact_id: string | null; brand_id: string; clicked_at: Date; via: 'email_click' | 'whatsapp_click' | 'sms_click' } | null = email.rows[0] ? { ...email.rows[0], via: 'email_click' } : null;
    if (!found) {
      const message = await client.query<{ contact_id: string | null; brand_id: string; clicked_at: Date; channel: string }>(
        `SELECT r.contact_id, b.brand_id, c.clicked_at, b.channel FROM messaging.broadcast_clicks c JOIN messaging.broadcast_recipients r ON r.id = c.recipient_id JOIN messaging.broadcasts b ON b.id = c.broadcast_id WHERE c.id = $1`,
        [clickId],
      );
      const row = message.rows[0];
      if (row) found = { ...row, via: row.channel === 'sms' ? 'sms_click' : 'whatsapp_click' };
    }
    if (!found?.contact_id || found.brand_id !== site.brand_id || now.getTime() - found.clicked_at.getTime() > CLICK_WINDOW_MS || found.clicked_at.getTime() > now.getTime() + 60_000) return;
    await this.identify(client, site, visitor, { contactId: found.contact_id, via: found.via, ref: `click:${clickId}` }, now);
  }

  /** A form answer of the same brand, linked to a contact, with its signed receipt (used once). */
  private async identifyByForm(client: pg.PoolClient, site: SiteRef, visitor: VisitorRow, receipt: unknown, now: Date): Promise<void> {
    const read = readFormReceipt(this.config.authSecret, receipt, now);
    if (!read || read.tenantId !== site.tenant_id) return;
    const { rows } = await client.query<{ contact_id: string | null; brand_id: string }>(`SELECT contact_id, brand_id FROM forms.submissions WHERE id = $1 AND status = 'received'`, [read.submissionId]);
    const row = rows[0];
    if (!row?.contact_id || row.brand_id !== site.brand_id) return;
    await this.identify(client, site, visitor, { contactId: row.contact_id, via: 'form', ref: `form:${read.submissionId}` }, now);
  }

  /**
   * Links the visitor to the contact: their earlier stored visits go on the contact's timeline, and
   * this browser's latest banner choice goes to the contact's consent ledger. Audited (system).
   */
  private async identify(client: pg.PoolClient, site: SiteRef, visitor: VisitorRow, link: { contactId: string; via: 'email_click' | 'whatsapp_click' | 'sms_click' | 'form'; ref: string }, now: Date): Promise<void> {
    if (visitor.contact_id === link.contactId) return;
    // Each click or form answer names a browser once, even after that browser is linked to someone else (CW5).
    const used = await client.query('SELECT 1 FROM tracking.used_refs WHERE ref = $1', [link.ref]);
    if (used.rowCount) return;
    const contact = await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1 AND erased_at IS NULL', [link.contactId]);
    if (!contact.rowCount) return;
    await client.query('INSERT INTO tracking.used_refs (ref, used_at) VALUES ($1, $2) ON CONFLICT DO NOTHING', [link.ref, now]);
    // WD-132: a browser that was another person's (a shared computer) keeps its earlier visits with them.
    if (visitor.contact_id) await client.query('UPDATE tracking.events SET on_timeline = true WHERE visitor_id = $1', [visitor.id]);
    await client.query(`UPDATE tracking.visitors SET contact_id = $2, identified_via = $3, identified_ref = $4, identified_at = $5 WHERE id = $1`, [visitor.id, link.contactId, link.via, link.ref, now]);
    visitor.contact_id = link.contactId;
    const copied = await this.toTimeline(client, site, link.contactId, 'all-of-visitor', visitor.id);
    await client.query('UPDATE tracking.consent_proofs SET contact_id = $2 WHERE visitor_id = $1', [visitor.id, link.contactId]);
    const proof = (
      await client.query<{ analytics: boolean; marketing: boolean; banner_version: number; proof_hash: string; language: 'en' | 'ar' | 'hi'; brand_name: string }>(
        `SELECT p.analytics, p.marketing, p.banner_version, p.proof_hash, p.language, b.name AS brand_name FROM tracking.consent_proofs p JOIN tenant.brands b ON b.id = $2
          WHERE p.visitor_id = $1 ORDER BY p.given_at DESC LIMIT 1`,
        [visitor.id, site.brand_id],
      )
    ).rows[0];
    if (proof) await this.banners.syncLedger(client, link.contactId, { analytics: proof.analytics, marketing: proof.marketing, bannerVersion: proof.banner_version, hash: proof.proof_hash, language: proof.language, brandName: proof.brand_name }, now);
    await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact', id: link.contactId, label: 'website visitor linked' }, after: { websiteVisitorLinked: link.via, visitsAddedToTimeline: copied } });
  }

  // ------------------------------------------------------------------ retention

  /**
   * WD-131 / WD-145: visit-level data older than the pack's retention days goes — events, short-link
   * clicks and the visitors themselves (and so their link to a contact), even when they have a consent
   * proof: the proof stays for its own days, without the visitor. Used click / form references too.
   */
  async purgeCompany(tenantId: string, now = new Date()): Promise<{ events: number; visitors: number; clicks: number; proofs: number }> {
    return this.database.inTenant(tenantId, async (client) => {
      const pack = this.packs.get(await this.country(client));
      const cutoff = new Date(now.getTime() - (pack.tracking?.retentionDays ?? 180) * DAY);
      const proofCutoff = new Date(now.getTime() - (pack.tracking?.consentProofDays ?? 1095) * DAY);
      const events = await client.query('DELETE FROM tracking.events WHERE occurred_at < $1', [cutoff]);
      const proofs = await client.query('DELETE FROM tracking.consent_proofs WHERE given_at < $1', [proofCutoff]);
      const visitors = await client.query('DELETE FROM tracking.visitors WHERE last_seen_at < $1', [cutoff]);
      const clicks = await client.query('DELETE FROM tracking.link_clicks WHERE clicked_at < $1', [cutoff]);
      await client.query('DELETE FROM tracking.used_refs WHERE used_at < $1', [cutoff]);
      return { events: events.rowCount ?? 0, visitors: visitors.rowCount ?? 0, clicks: clicks.rowCount ?? 0, proofs: proofs.rowCount ?? 0 };
    });
  }

  async purgeEverywhere(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT tracking.companies_with_data() AS id'))).rows);
    for (const { id } of rows) await this.purgeCompany(id, now);
    // The per-site / per-visitor / per-link limit counters of finished windows (WD-143).
    await this.database.pool.query(`DELETE FROM identity.rate_limits WHERE (key LIKE 'v1:site-%' OR key LIKE 'v1:link-click:%') AND last_request < $1`, [now.getTime() - 60 * 60_000]);
  }
}
