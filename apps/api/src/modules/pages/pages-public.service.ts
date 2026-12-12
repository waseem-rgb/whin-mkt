// M08-02 / M08-03: the public side (no sign-in). The web app asks here for:
//   - a published page by its default address (/p/<site slug>/<page slug>) or by a verified custom
//     domain (Host header) — the stored HTML of the live version and its policy; each served page
//     counts one view (bots and floods are not counted);
//   - a pop-up frame (/t/popup/<id>/<variant>) — the stored HTML of the variant, while it is on;
//   - the site script's settings (/t/<site key>.js) — the pop-ups that are on and inside their dates,
//     and whether the country pack asks for analytics consent before page views are reported;
//   - hits from the site script: a page view of the brand's site, or a pop-up shown.
// Form answers sent from a landing page or pop-up name it (`via`): the lead's source becomes
// "landing page", the page or pop-up variant counts a conversion and the visit goes on the contact's
// timeline as a page visit (a behaviour event for scoring).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { FormsPublicService, type ViaFound, type ViaResult } from '../leads/forms-public.service.js';
import { hostOf } from './page-domains.js';
import { pageFormIds, type PageDocument, SLUG } from './page-blocks.js';
import { dayOf } from './pages.service.js';
import { type PopupDefinition, scheduled } from './popup-rules.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const SITE_KEY = /^st_[A-Za-z0-9_-]{16,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget/i;

export type ServedPage = { html: string; csp: string };
type Visit = { ip: string | null; userAgent: string | null; count: boolean };
/** M27-02: page tests (the Experiments module plugs in; no import of it here). */
export type PageTests = {
  /** The page a visitor of this page's address gets while a test runs (or the applied winner); arm −1: not counted. */
  route(client: pg.PoolClient, pageId: string, visitor: string): Promise<{ testId: string; arm: number; pageId: string } | null>;
  /**
   * Fix round 1 (WD-391): a counted view of this page — an exposure of the test arm it is, when the
   * visitor belongs to that arm (routed from the first address, or come straight to the arm's page);
   * at most once per visitor and test a day.
   */
  seen(client: pg.PoolClient, pageId: string, visitor: string, now: Date): Promise<void>;
  /** A form answer on this page — a conversion only for a visitor of that arm, once per visitor and test a day. */
  converted(client: pg.PoolClient, pageId: string, visitor: string | null, now: Date): Promise<void>;
};
/** M27-02: a landing-page visitor for page tests — a hash of the address and the browser (nothing stored about them). */
export function visitorKey(ip: string | null, userAgent: string | null): string {
  return createHash('sha256').update(`${ip ?? ''}\u0000${userAgent ?? ''}`).digest('hex').slice(0, 32);
}
type Site = { id: string; tenant_id: string; brand_id: string; slug: string; site_key: string };

export type ScriptPopup = {
  id: string;
  variants: ('a' | 'b')[];
  split: number;
  winner: 'a' | 'b' | null;
  trigger: PopupDefinition['trigger'];
  pages: PopupDefinition['pages'];
  caps: PopupDefinition['caps'];
  schedule: PopupDefinition['schedule'];
  position: PopupDefinition['position'];
  dir: 'ltr' | 'rtl';
};
export type ScriptConfig = { siteKey: string; consentRequired: boolean; closeLabel: string; popups: ScriptPopup[]; [more: string]: unknown };

const CLOSE: Record<string, string> = { en: 'Close', ar: 'إغلاق', hi: 'बंद करें' };

/** M11-01 / M11-02: more settings for the site script (tracking rules, the consent banner), added by other modules. */
export type ScriptExtender = (client: pg.PoolClient, site: { tenantId: string; siteId: string; brandId: string; siteKey: string; country: string; defaultLanguage: string }) => Promise<Record<string, unknown>>;

@Injectable()
export class PagesPublicService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(FormsPublicService) private readonly forms: FormsPublicService,
  ) {}

  private readonly extenders: ScriptExtender[] = [];
  private tests: PageTests | null = null;

  /** M27-02: page tests route the first page's visitors to their arm's page. */
  useTests(tests: PageTests): void {
    this.tests = tests;
  }

  /** M11: another module adds its settings to the site script's (e.g. the consent banner). */
  onScriptConfig(extender: ScriptExtender): void {
    this.extenders.push(extender);
  }

  onModuleInit(): void {
    this.forms.onVia((client, found, via, now) => this.resolveVia(client, found, via, now));
  }

  /** The site of a slug or key (in no company: the lookup policy allows only that row). */
  private async site(by: 'slug' | 'key', value: string): Promise<Site | null> {
    return this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config($1, $2, true)`, [by === 'slug' ? 'app.site_slug' : 'app.site_key', value]);
      const { rows } = await client.query<Site>(`SELECT id, tenant_id, brand_id, slug, site_key FROM pages.sites WHERE ${by === 'slug' ? 'slug' : 'site_key'} = $1`, [value]);
      return rows[0] ?? null;
    });
  }

  private async serve(tenantId: string, where: string, params: unknown[], visit: Visit, now: Date): Promise<ServedPage> {
    const counted = visit.count && !(visit.userAgent && BOT.test(visit.userAgent));
    const page = await this.database.inTenant(tenantId, async (client) => {
      const sql = `SELECT p.id, v.html, v.csp FROM pages.pages p JOIN pages.versions v ON v.page_id = p.id AND v.version = p.live_version
           JOIN tenant.brands b ON b.id = p.brand_id AND b.status = 'active'
          WHERE p.status = 'published' AND `;
      const { rows } = await client.query<{ id: string; html: string; csp: string }>(`${sql}${where}`, params);
      const first = rows[0] ?? null;
      if (!first || !this.tests) return first;
      // M27-02: a page test serves the visitor their arm's page (the same visitor the same page).
      const routed = await this.tests.route(client, first.id, visitorKey(visit.ip, visit.userAgent));
      if (!routed) return first;
      const other = routed.pageId === first.id ? first : ((await client.query<{ id: string; html: string; csp: string }>(`${sql}p.id = $1`, [routed.pageId])).rows[0] ?? first);
      return other;
    });
    if (!page) throw ApiError.notFound();
    // Views and page-test exposures are counted only within the per-address limit (a flood is not counted).
    if (counted && (await this.withinLimit(`page-view:ip:${visit.ip ?? 'unknown'}`, 120))) {
      await this.database.inTenant(tenantId, async (client) => {
        await this.bump(client, 'page', page.id, now, 'views');
        if (this.tests) await this.tests.seen(client, page.id, visitorKey(visit.ip, visit.userAgent), now);
      });
    }
    return { html: page.html, csp: page.csp };
  }

  /** A flood is not counted (the page is still served). */
  private async withinLimit(key: string, max: number): Promise<boolean> {
    try {
      await checkLimits(this.database.pool, [{ key, max, seconds: 10 * 60 }]);
      return true;
    } catch {
      return false;
    }
  }

  private async bump(client: Pick<pg.PoolClient, 'query'>, kind: 'page' | 'site', id: string, now: Date, column: 'views' | 'conversions'): Promise<void> {
    const table = kind === 'page' ? 'pages.page_stats' : 'pages.site_stats';
    const key = kind === 'page' ? 'page_id' : 'site_id';
    await client.query(`INSERT INTO ${table} (${key}, day, ${column}) VALUES ($1, $2, 1) ON CONFLICT (${key}, day) DO UPDATE SET ${column} = ${table}.${column} + 1`, [id, dayOf(now)]);
  }

  private async bumpPopup(client: Pick<pg.PoolClient, 'query'>, popupId: string, variant: 'a' | 'b', now: Date, column: 'views' | 'conversions'): Promise<void> {
    await client.query(
      `INSERT INTO pages.popup_stats (popup_id, variant, day, ${column}) VALUES ($1, $2, $3, 1) ON CONFLICT (popup_id, variant, day) DO UPDATE SET ${column} = pages.popup_stats.${column} + 1`,
      [popupId, variant, dayOf(now)],
    );
  }

  /** GET /v1/public/pages/<site slug>/<page slug> */
  async byPath(siteSlug: string, pageSlug: string, visit: Visit, now = new Date()): Promise<ServedPage> {
    if (!SLUG.test(String(siteSlug)) || !SLUG.test(String(pageSlug))) throw ApiError.notFound();
    const site = await this.site('slug', siteSlug);
    if (!site) throw ApiError.notFound();
    return this.serve(site.tenant_id, 'p.site_id = $1 AND p.slug = $2', [site.id, pageSlug], visit, now);
  }

  /** GET /v1/public/sites/by-host?host=&path=: "/" is the domain's home page, "/<slug>" another page of the brand. */
  async byHost(hostIn: string, pathIn: string, visit: Visit, now = new Date()): Promise<ServedPage> {
    const host = hostOf(hostIn);
    if (!host) throw ApiError.notFound();
    const domain = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.site_host', $1, true)`, [host]);
      return (await client.query<{ tenant_id: string; site_id: string; home_page_id: string | null }>(`SELECT tenant_id, site_id, home_page_id FROM pages.domains WHERE domain = $1 AND status = 'verified'`, [host])).rows[0] ?? null;
    });
    if (!domain) throw ApiError.notFound();
    const path = (typeof pathIn === 'string' ? pathIn : '/').split('?')[0]!.replace(/\/+$/, '') || '/';
    if (path === '/') {
      if (!domain.home_page_id) throw ApiError.notFound();
      return this.serve(domain.tenant_id, 'p.id = $1', [domain.home_page_id], visit, now);
    }
    const slug = path.slice(1);
    if (!SLUG.test(slug)) throw ApiError.notFound();
    return this.serve(domain.tenant_id, 'p.site_id = $1 AND p.slug = $2', [domain.site_id, slug], visit, now);
  }

  /** The pop-up row a public request names (only while it is on). */
  private async popup(popupId: string): Promise<{ tenantId: string; row: { id: string; brand_id: string; site_id: string; definition: PopupDefinition; rendered: Record<string, ServedPage>; winner: 'a' | 'b' | null } } | null> {
    if (!UUID.test(popupId)) return null;
    const tenant = await this.database.inTenant(NO_COMPANY, (client) => client.query<{ tenant_id: string }>('SELECT pages.popup_tenant($1) AS tenant_id', [popupId]));
    const tenantId = tenant.rows[0]?.tenant_id;
    if (!tenantId) return null;
    const row = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string; site_id: string; definition: PopupDefinition; rendered: Record<string, ServedPage>; winner: 'a' | 'b' | null }>(
        `SELECT u.id, u.brand_id, u.site_id, u.definition, u.rendered, u.winner FROM pages.popups u JOIN tenant.brands b ON b.id = u.brand_id AND b.status = 'active' WHERE u.id = $1 AND u.status = 'on'`,
        [popupId],
      );
      return rows[0] ?? null;
    });
    return row ? { tenantId, row } : null;
  }

  /** GET /v1/public/popups/<id>/<variant>: the pop-up frame's HTML (framed by any site). */
  async popupFrame(popupId: string, variant: string): Promise<ServedPage> {
    if (variant !== 'a' && variant !== 'b') throw ApiError.notFound();
    const found = await this.popup(popupId);
    const served = found?.row.rendered?.[variant];
    if (!served) throw ApiError.notFound();
    return served;
  }

  /** GET /v1/public/sites/<site key>/script: the settings the site script runs with. */
  async scriptConfig(siteKey: string, now = new Date()): Promise<ScriptConfig> {
    if (!SITE_KEY.test(String(siteKey))) throw ApiError.notFound();
    const site = await this.site('key', siteKey);
    if (!site) throw ApiError.notFound();
    return this.database.inTenant(site.tenant_id, async (client) => {
      const brand = await client.query<{ default_language: string; country: string }>(`SELECT b.default_language, c.country FROM tenant.brands b JOIN tenant.companies c ON c.id = b.tenant_id WHERE b.id = $1 AND b.status = 'active'`, [site.brand_id]);
      if (!brand.rows[0]) throw ApiError.notFound();
      const pack = this.packs.get(brand.rows[0].country);
      const { rows } = await client.query<{ id: string; language: string; definition: PopupDefinition; winner: 'a' | 'b' | null }>(`SELECT id, language, definition, winner FROM pages.popups WHERE site_id = $1 AND status = 'on' ORDER BY created_at`, [site.id]);
      const extra: Record<string, unknown> = {};
      for (const extender of this.extenders) Object.assign(extra, await extender(client, { tenantId: site.tenant_id, siteId: site.id, brandId: site.brand_id, siteKey, country: brand.rows[0].country, defaultLanguage: brand.rows[0].default_language }));
      return {
        ...extra,
        siteKey,
        // Conservative default (WD): page views are reported only after analytics consent.
        consentRequired: pack.tracking?.analyticsConsentRequired ?? true,
        closeLabel: CLOSE[brand.rows[0].default_language] ?? CLOSE.en!,
        popups: rows
          .filter((row) => scheduled(row.definition, now))
          .map((row) => ({
            id: row.id,
            variants: row.winner ? [row.winner] : row.definition.ab.enabled ? ['a', 'b'] : ['a'],
            split: row.definition.ab.split,
            winner: row.winner,
            trigger: row.definition.trigger,
            pages: row.definition.pages,
            caps: row.definition.caps,
            schedule: row.definition.schedule,
            position: row.definition.position,
            dir: row.language === 'ar' ? 'rtl' : 'ltr',
          })),
      };
    });
  }

  /** GET /v1/public/sites/<site key>/hit?e=pv | e=pu&p=<id>&v=a|b: counted, never answered with data. */
  async hit(siteKey: string, query: Record<string, unknown>, ip: string | null, now = new Date()): Promise<void> {
    if (!SITE_KEY.test(String(siteKey))) return;
    if (!(await this.withinLimit(`site-hit:ip:${ip ?? 'unknown'}`, 300))) return;
    const site = await this.site('key', siteKey);
    if (!site) return;
    if (query.e === 'pv') {
      await this.database.inTenant(site.tenant_id, (client) => this.bump(client, 'site', site.id, now, 'views'));
      return;
    }
    if (query.e === 'pu' && typeof query.p === 'string' && (query.v === 'a' || query.v === 'b')) {
      const found = await this.popup(query.p);
      if (!found || found.row.site_id !== site.id) return;
      if (!(await this.withinLimit(`popup-view:ip:${ip ?? 'unknown'}:${found.row.id}`, 30))) return;
      await this.database.inTenant(found.tenantId, (client) => this.bumpPopup(client, found.row.id, query.v as 'a' | 'b', now, 'views'));
    }
  }

  /**
   * A form answer that names a landing page (lp_<key>) or a pop-up variant (pu_<id>_<a|b>) of the
   * same brand: the source and what happens after the lead is in. Anything else is ignored.
   */
  async resolveVia(client: pg.PoolClient, found: ViaFound, via: string, now: Date): Promise<ViaResult | null> {
    if (via.startsWith('lp_')) {
      const { rows } = await client.query<{ id: string; name: string; live_version: number; document: PageDocument }>(
        `SELECT p.id, p.name, p.live_version, v.document FROM pages.pages p JOIN pages.versions v ON v.page_id = p.id AND v.version = p.live_version
          WHERE p.public_key = $1 AND p.brand_id = $2 AND p.status = 'published'`,
        [via, found.brandId],
      );
      const page = rows[0];
      if (!page || !pageFormIds(page.document).includes(found.formId)) return null;
      return {
        source: 'landing_page',
        title: page.name,
        proof: `Landing page "${page.name}" (${page.id}) version ${page.live_version}`,
        after: async (inner, outcome) => {
          await this.bump(inner, 'page', page.id, now, 'conversions');
          // M27-02: a form answer on a page of a running page test counts for its arm.
          if (this.tests) await this.tests.converted(inner, page.id, found.visitor ? visitorKey(found.visitor.ip, found.visitor.userAgent) : null, now);
          if (outcome.contactId) await this.events.record(inner, { contactId: outcome.contactId, type: 'page_visit', occurredAt: now, summary: { page: page.name.slice(0, 120), /* M09-02 */ pageId: page.id, version: page.live_version }, source: 'landing_page' });
        },
      };
    }
    const popup = /^pu_([0-9a-f-]{36})_([ab])$/.exec(via);
    if (popup) {
      const { rows } = await client.query<{ id: string; name: string; definition: PopupDefinition }>(`SELECT id, name, definition FROM pages.popups WHERE id = $1 AND brand_id = $2 AND status <> 'archived'`, [popup[1], found.brandId]);
      const row = rows[0];
      const variant = popup[2] as 'a' | 'b';
      const document = row?.definition.variants[variant];
      if (!row || !document || !pageFormIds(document).includes(found.formId)) return null;
      return {
        proof: `Pop-up "${row.name}" (${row.id}) variant ${variant.toUpperCase()}`,
        after: async (inner) => {
          await this.bumpPopup(inner, row.id, variant, now, 'conversions');
        },
      };
    }
    return null;
  }
}
