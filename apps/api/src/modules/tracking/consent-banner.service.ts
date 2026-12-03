// M11-02: the cookie consent banner of a brand — served by the brand's own site script, in the brand
// kit's colours, in EN / AR / HI with the country pack's default words. Each choice is kept as a proof
// (banner version, time, choices, hash); a known visitor's choice goes to their consent ledger.
// content:view reads the banner; notices:manage changes it (WD-134). Agency: their brands only.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ConsentService } from '../contacts/consent.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { DEFAULT_KIT, type BrandKit } from '../content/brand-kit-rules.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { BANNER_LANGUAGES, type BannerLanguage, type BannerTexts, BROWSER_ID, defaultBannerTexts, keyedHash, proofHash, readBannerTexts, safeDestination } from './tracking-rules.js';
import { allowedHost, type HitMeta, siteByKey, upsertVisitor } from './tracking-store.js';
import { hostOf } from './tracking-rules.js';

type BannerRow = {
  id: string;
  brand_id: string;
  status: 'on' | 'off';
  version: number;
  languages: BannerLanguage[];
  default_language: BannerLanguage;
  texts: Partial<Record<BannerLanguage, BannerTexts>>;
  policy_url: string | null;
  position: 'bottom' | 'center';
  updated_at: Date;
};

export type BannerColours = { primary: string; buttonText: string; background: string; text: string };

/** What the site script needs to show the banner (only while it is on). */
export type PublicBanner = {
  version: number;
  position: 'bottom' | 'center';
  languages: BannerLanguage[];
  defaultLanguage: BannerLanguage;
  texts: Partial<Record<BannerLanguage, BannerTexts>>;
  policyUrl: string | null;
  colours: BannerColours;
};

export type Choice = { analytics: boolean; marketing: boolean; bannerVersion: number; hash: string; language: BannerLanguage; brandName: string };

/** JSON with sorted keys (the database keeps its own key order). */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

const ACTIONS = { a: 'accept_all', r: 'reject_all', c: 'custom', w: 'withdraw' } as const;

/**
 * WD-143: banner choices are limited per site and per browser (consent reference), never per address
 * (behind the web proxy every visitor has the same one). A choice over a limit is answered 429 and the
 * site script keeps holding back tracking until a later try is kept.
 */
export const CONSENT_LIMITS = { sitePerTenMinutes: 1000, refPerTenMinutes: 10 };

/** What became of a banner choice: kept (204), over a limit (429), or not kept (202: bad, unknown site, other domain). */
export type ConsentOutcome = 'kept' | 'limited' | 'ignored';

@Injectable()
export class ConsentBannerService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consents: ConsentService,
  ) {}

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
  }

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string; default_language: string }> {
    const { rows } = await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE id::text = $1 AND status = 'active'`, [brandId]);
    const brand = rows[0];
    if (!brand || !mayUseBrand(company, brand.id)) throw ApiError.notFound();
    return brand;
  }

  async colours(client: pg.PoolClient, brandId: string): Promise<BannerColours> {
    const { rows } = await client.query<{ kit: BrandKit }>('SELECT kit FROM content.brand_kit_versions WHERE brand_id = $1 ORDER BY version DESC LIMIT 1', [brandId]);
    const colours = rows[0]?.kit?.colours ?? DEFAULT_KIT.colours;
    return { primary: colours.primary, buttonText: colours.buttonText, background: colours.background, text: colours.text };
  }

  private shape(row: BannerRow | null, defaults: { languages: BannerLanguage[]; defaultLanguage: BannerLanguage; texts: Record<BannerLanguage, BannerTexts> }) {
    return row
      ? { saved: true, status: row.status, version: row.version, languages: row.languages, defaultLanguage: row.default_language, texts: row.texts, policyUrl: row.policy_url, position: row.position, updatedAt: row.updated_at.toISOString() }
      : { saved: false, status: 'off' as const, version: 0, languages: defaults.languages, defaultLanguage: defaults.defaultLanguage, texts: Object.fromEntries(defaults.languages.map((language) => [language, defaults.texts[language]])), policyUrl: null, position: 'bottom' as const, updatedAt: null };
  }

  private defaults(country: string, brandLanguage: string) {
    const pack = this.packs.get(country);
    const fromPack = (pack.tracking?.bannerLanguages ?? ['en']).filter((language): language is BannerLanguage => (BANNER_LANGUAGES as readonly string[]).includes(language));
    const languages = fromPack.length ? fromPack : (['en'] as BannerLanguage[]);
    const defaultLanguage = (languages as string[]).includes(brandLanguage) ? (brandLanguage as BannerLanguage) : languages[0]!;
    const texts = Object.fromEntries(BANNER_LANGUAGES.map((language) => [language, defaultBannerTexts(pack, language)])) as Record<BannerLanguage, BannerTexts>;
    return { languages, defaultLanguage, texts };
  }

  /** GET /v1/tracking/banners/:brandId — the banner (or the pack's defaults), colours, and its proofs of the last 30 days. */
  async get(company: CompanyContext, brandId: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const defaults = this.defaults(await this.country(client), brand.default_language);
      const row = (await client.query<BannerRow>('SELECT * FROM tracking.banners WHERE brand_id = $1', [brand.id])).rows[0] ?? null;
      const proofs = row
        ? (
            await client.query<{ action: string; n: number }>(
              `SELECT action, count(*)::int AS n FROM tracking.consent_proofs WHERE banner_id = $1 AND given_at > $2 GROUP BY action`,
              [row.id, new Date(now.getTime() - 30 * 86_400_000)],
            )
          ).rows
        : [];
      const count = (action: string) => proofs.find((proof) => proof.action === action)?.n ?? 0;
      return {
        brand: { id: brand.id, name: brand.name },
        banner: this.shape(row, defaults),
        defaults: defaults.texts,
        colours: await this.colours(client, brand.id),
        choices30: { acceptAll: count('accept_all'), rejectAll: count('reject_all'), custom: count('custom'), withdraw: count('withdraw') },
        canEdit: can(company, 'notices:manage') && mayUseBrand(company, brand.id),
      };
    });
  }

  /**
   * PUT /v1/tracking/banners/:brandId { status, languages, defaultLanguage, texts, policyUrl, position }.
   * WD-134: the version goes up when the words, languages or notice link change — visitors who chose
   * on an older version are asked again. Turning it on or off or moving it keeps the version.
   */
  async update(company: CompanyContext, brandId: string, body: unknown) {
    const input = objectWithOnly(body, ['status', 'languages', 'defaultLanguage', 'texts', 'policyUrl', 'position']);
    const problems: FieldProblem[] = [];
    const status = input.status === 'on' || input.status === 'off' ? input.status : (problems.push({ field: 'status', code: 'invalid_choice' }), 'off');
    const languages = Array.isArray(input.languages) ? [...new Set(input.languages)] : [];
    if (!languages.length || languages.length > 3 || languages.some((language) => !(BANNER_LANGUAGES as readonly unknown[]).includes(language))) problems.push({ field: 'languages', code: 'invalid_choice' });
    const defaultLanguage = input.defaultLanguage as BannerLanguage;
    if (!languages.includes(defaultLanguage)) problems.push({ field: 'defaultLanguage', code: 'invalid_choice' });
    const textsIn = (input.texts && typeof input.texts === 'object' ? input.texts : {}) as Record<string, unknown>;
    const texts: Partial<Record<BannerLanguage, BannerTexts>> = {};
    const textProblems: { field: string; code: 'field_required' | 'field_too_long' }[] = [];
    for (const language of languages.filter((l): l is BannerLanguage => (BANNER_LANGUAGES as readonly unknown[]).includes(l))) texts[language] = readBannerTexts(textsIn[language], language, textProblems);
    problems.push(...textProblems);
    let policyUrl: string | null = null;
    if (input.policyUrl !== undefined && input.policyUrl !== null && input.policyUrl !== '') {
      policyUrl = safeDestination(input.policyUrl);
      if (!policyUrl) problems.push({ field: 'policyUrl', code: 'link_url_unsafe' });
    }
    const position = input.position === undefined ? 'bottom' : input.position;
    if (position !== 'bottom' && position !== 'center') problems.push({ field: 'position', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (!can(company, 'notices:manage')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const before = (await client.query<BannerRow>('SELECT * FROM tracking.banners WHERE brand_id = $1 FOR UPDATE', [brand.id])).rows[0] ?? null;
      const after = { status, languages, defaultLanguage, texts, policyUrl, position };
      if (!before) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO tracking.banners (brand_id, status, version, languages, default_language, texts, policy_url, position, created_by, updated_by)
           VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
          [brand.id, status, languages, defaultLanguage, JSON.stringify(texts), policyUrl, position, company.userId],
        );
        await this.audit.record(client, { action: 'create', record: { type: 'consent_banner', id: rows[0]!.id, label: brand.name }, after: { ...after, texts: Object.keys(texts).join(', '), version: 1 } });
        return;
      }
      // Only a different set of languages counts, not their order (M11 system test CW12).
      const languageSet = (list: readonly unknown[]) => [...list].map(String).sort().join(',');
      const wordsChanged =
        stable(before.texts) !== stable(texts) || languageSet(before.languages) !== languageSet(languages) || before.default_language !== defaultLanguage || (before.policy_url ?? null) !== policyUrl;
      const version = before.version + (wordsChanged ? 1 : 0);
      await client.query(
        `UPDATE tracking.banners SET status = $2, version = $3, languages = $4, default_language = $5, texts = $6, policy_url = $7, position = $8, updated_by = $9, updated_at = now() WHERE id = $1`,
        [before.id, status, version, languages, defaultLanguage, JSON.stringify(texts), policyUrl, position, company.userId],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'consent_banner', id: before.id, label: brand.name },
        before: { status: before.status, version: before.version, languages: before.languages.join(', '), defaultLanguage: before.default_language, policyUrl: before.policy_url, position: before.position, wordsChanged: false },
        after: { status, version, languages: languages.join(', '), defaultLanguage, policyUrl, position, wordsChanged },
      });
    });
    return this.get(company, brandId);
  }

  /** The banner for the site script (null while off or never set up). */
  async publicBanner(client: pg.PoolClient, brandId: string): Promise<PublicBanner | null> {
    const row = (await client.query<BannerRow>(`SELECT * FROM tracking.banners WHERE brand_id = $1 AND status = 'on'`, [brandId])).rows[0];
    if (!row) return null;
    return { version: row.version, position: row.position, languages: row.languages, defaultLanguage: row.default_language, texts: row.texts, policyUrl: row.policy_url, colours: await this.colours(client, brandId) };
  }

  /**
   * GET /v1/public/sites/:siteKey/consent?c=<ref>&x=a|r|c|w&a=0|1&m=0|1&bv=<version>&l=<lang>[&v=<visitor id>]
   * One choice on the banner: kept as a proof (never an address or device). With analytics consent
   * the browser's visitor id names the visitor; when that visitor is a known contact, the choice goes
   * to their consent ledger. Answered 204 only when the proof was kept: the site script holds back
   * tracking until then (WD-143).
   */
  async record(siteKey: string, query: Record<string, unknown>, meta: HitMeta, now = new Date()): Promise<ConsentOutcome> {
    const ref = typeof query.c === 'string' && BROWSER_ID.test(query.c) ? query.c : null;
    const action = typeof query.x === 'string' ? ACTIONS[query.x as keyof typeof ACTIONS] : undefined;
    const version = Number(query.bv);
    const language = (BANNER_LANGUAGES as readonly unknown[]).includes(query.l) ? (query.l as BannerLanguage) : null;
    if (!ref || !action || !Number.isInteger(version) || version < 1 || !language) return 'ignored';
    const analytics = action === 'accept_all' ? true : action === 'reject_all' || action === 'withdraw' ? false : query.a === '1';
    const marketing = action === 'accept_all' ? true : action === 'reject_all' || action === 'withdraw' ? false : query.m === '1';
    const site = await siteByKey(this.database, String(siteKey));
    if (!site) return 'ignored';
    try {
      await checkLimits(this.database.pool, [
        { key: `site-consent:site:${site.id}`, max: CONSENT_LIMITS.sitePerTenMinutes, seconds: 10 * 60 },
        { key: `site-consent:ref:${site.id}:${ref}`, max: CONSENT_LIMITS.refPerTenMinutes, seconds: 10 * 60 },
      ]);
    } catch {
      return 'limited';
    }
    return this.database.inTenant(site.tenant_id, async (client): Promise<ConsentOutcome> => {
      // The same allowed domains as the hits (M11 system test MF2): another site cannot make proofs.
      const settings = (await client.query<{ allowed_domains: string[] }>('SELECT allowed_domains FROM tracking.site_settings WHERE site_id = $1', [site.id])).rows[0];
      if (!(await allowedHost(client, site.id, settings, meta, hostOf(this.config.webOrigin) ?? 'localhost')).ok) return 'ignored';
      const banner = (await client.query<{ id: string; version: number; brand_name: string }>(
        `SELECT n.id, n.version, b.name AS brand_name FROM tracking.banners n JOIN tenant.brands b ON b.id = n.brand_id WHERE n.brand_id = $1 AND n.status = 'on'`,
        [site.brand_id],
      )).rows[0];
      if (!banner || version > banner.version) return 'ignored';
      const raw = analytics && typeof query.v === 'string' && BROWSER_ID.test(query.v) ? query.v : null;
      const visitor = raw ? await upsertVisitor(client, site.id, keyedHash(this.config.authSecret, 'visitor', site.tenant_id, site.id, raw), now) : null;
      const hash = proofHash({ siteId: site.id, consentRef: ref, bannerVersion: version, action, analytics, marketing, language, at: now });
      await client.query(
        `INSERT INTO tracking.consent_proofs (site_id, banner_id, banner_version, consent_ref, action, analytics, marketing, language, proof_hash, visitor_id, contact_id, given_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [site.id, banner.id, version, ref, action, analytics, marketing, language, hash, visitor?.id ?? null, visitor?.contact_id ?? null, now],
      );
      // A withdrawal from a known visitor: the earlier choices of this browser are found by its consent reference.
      let contactId = visitor?.contact_id ?? null;
      if (!contactId) {
        const earlier = await client.query<{ contact_id: string }>(`SELECT contact_id FROM tracking.consent_proofs WHERE site_id = $1 AND consent_ref = $2 AND contact_id IS NOT NULL ORDER BY given_at DESC LIMIT 1`, [site.id, ref]);
        contactId = earlier.rows[0]?.contact_id ?? null;
        if (contactId) await client.query(`UPDATE tracking.consent_proofs SET contact_id = $2 WHERE proof_hash = $1`, [hash, contactId]);
      }
      if (contactId) await this.syncLedger(client, contactId, { analytics, marketing, bannerVersion: version, hash, language, brandName: banner.brand_name }, now);
      return 'kept';
    });
  }

  /**
   * WD-133: a known visitor's banner choice in their consent ledger (purposes "site analytics" and
   * "site marketing", source "cookie banner"), only where it changes what the ledger says. A "no" to
   * something never given is not written.
   */
  async syncLedger(client: pg.PoolClient, contactId: string, choice: Choice, now: Date): Promise<number> {
    const contact = await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1 AND erased_at IS NULL', [contactId]);
    if (!contact.rowCount) return 0;
    const { rows } = await client.query<{ purpose: string; status: string }>(`SELECT purpose, status FROM contacts.consent_current WHERE contact_id = $1 AND purpose IN ('site_analytics', 'site_marketing')`, [contactId]);
    let written = 0;
    for (const [purpose, wanted] of [
      ['site_analytics', choice.analytics],
      ['site_marketing', choice.marketing],
    ] as const) {
      const current = rows.find((row) => row.purpose === purpose)?.status ?? null;
      const status = wanted ? 'given' : 'withdrawn';
      if (current === status || (!current && !wanted)) continue;
      await this.consents.record(
        client,
        { contactId, purpose, status, source: 'cookie_banner', occurredAt: now, language: choice.language, proof: `Cookie banner of ${choice.brandName} version ${choice.bannerVersion}, proof ${choice.hash.slice(0, 16)}` },
        'cookie banner',
      );
      written += 1;
    }
    return written;
  }
}
