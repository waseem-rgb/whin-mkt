// M08-02 / M08-03: everything a page or pop-up needs around its blocks — the brand kit (colours,
// font stacks, logo, footer; M05-01 forRendering), the country pack's privacy-notice link, the
// brand's forms and the pictures — gathered once and handed to the pure renderer (page-blocks.ts).
// Previews in the builder use the signed-in picture addresses; published pages use the public ones.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { NoticesService } from '../contacts/notices.service.js';
import { BrandKitsService } from '../content/brand-kits.service.js';
import { publicImages } from '../content/public-assets.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { noticeLinkText } from '../leads/form-consent.js';
import { PAGE_WORDS, type PageDocument, type PageLanguage, type PageRenderContext, pageAssetIds, pageFormIds, renderPage, slugFrom } from './page-blocks.js';

export type SiteRow = { id: string; brand_id: string; slug: string; site_key: string };

@Injectable()
export class PageRenderService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BrandKitsService) private readonly kits: BrandKitsService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The brand's site (its slug and script key), made the first time it is needed. */
  async ensureSite(client: pg.PoolClient, brandId: string, brandName: string): Promise<SiteRow> {
    const found = await client.query<SiteRow>('SELECT id, brand_id, slug, site_key FROM pages.sites WHERE brand_id = $1', [brandId]);
    if (found.rows[0]) return found.rows[0];
    const base = slugFrom(brandName, 'brand').slice(0, 30).replace(/-+$/, '') || 'brand';
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const slug = attempt === 0 ? base : `${base}-${randomBytes(3).toString('hex')}`;
      // The slug is unique across every company: a taken one (anywhere) is skipped without looking at it.
      const made = await client.query<SiteRow>(
        `INSERT INTO pages.sites (brand_id, slug, site_key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id, brand_id, slug, site_key`,
        [brandId, slug, `st_${randomBytes(18).toString('base64url')}`],
      );
      if (made.rows[0]) return made.rows[0];
      const again = await client.query<SiteRow>('SELECT id, brand_id, slug, site_key FROM pages.sites WHERE brand_id = $1', [brandId]);
      if (again.rows[0]) return again.rows[0];
    }
    throw new Error('No free site slug');
  }

  /** The usable forms (published, of this brand) among those a document names. */
  async formsOf(client: Pick<pg.PoolClient, 'query'>, brandId: string, formIds: string[]): Promise<Record<string, { publicKey: string; name: string }>> {
    if (!formIds.length) return {};
    const { rows } = await client.query<{ id: string; public_key: string; name: string }>(
      `SELECT id, public_key, name FROM forms.forms WHERE id = ANY($1::uuid[]) AND brand_id = $2 AND status IN ('live', 'paused') AND published_version IS NOT NULL`,
      [formIds, brandId],
    );
    return Object.fromEntries(rows.map((row) => [row.id, { publicKey: row.public_key, name: row.name }]));
  }

  /**
   * Renders a document for a brand. `mode` preview: signed-in picture addresses and no scripts;
   * page / popup: public addresses (made now), the site scripts, and `via` on the forms.
   */
  async render(
    company: CompanyContext,
    input: { brandId: string; language: PageLanguage; document: PageDocument; mode: PageRenderContext['mode']; via: string | null; siteKey: string; title?: string },
  ): Promise<{ html: string; csp: string }> {
    const kit = await this.kits.forRendering(company, input.brandId, input.language);
    return this.database.inTenant(company.tenantId, async (client) => {
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const pack = this.packs.get(country);
      const notice = await this.notices.currentNotice(company.tenantId, input.language, client);
      const assetIds = pageAssetIds(input.document);
      const logoId = kit.logos.light?.assetId ?? null;
      const preview = input.mode === 'preview';
      const images = preview
        ? Object.fromEntries(assetIds.map((id) => [id, { url: `/api/v1/assets/${id}/file?variant=email&inline=1`, width: null, height: null }]))
        : await publicImages(client, assetIds, { prefer: 'original', brandId: input.brandId, prefix: '/api' });
      const logo = logoId ? (preview ? { url: `/api${kit.logos.light!.url}` } : (await publicImages(client, [logoId], { prefer: 'email', brandId: null, prefix: '/api' }))[logoId]) : undefined;
      const ogId = input.document.seo?.ogImageAssetId ?? null;
      const og = ogId && !preview ? (await publicImages(client, [ogId], { prefer: 'og', brandId: input.brandId, prefix: `${this.config.webOrigin}/api` }))[ogId] : undefined;
      const forms = await this.formsOf(client, input.brandId, pageFormIds(input.document));
      const footer = kit.footer ? { senderName: kit.footer.senderName, address: kit.footer.address, registration: kit.footer.registration, legal: kit.footer.legal } : null;
      const ctx: PageRenderContext = {
        language: input.language,
        direction: input.language === 'ar' ? 'rtl' : 'ltr',
        brandName: kit.brandName,
        colours: kit.colours,
        fonts: { heading: kit.fonts.heading.stack, body: kit.fonts.body.stack },
        logo: logo ? { url: logo.url, alt: kit.logos.light!.alt } : null,
        footer,
        notice: { text: noticeLinkText(pack, input.language), url: notice?.url ?? null },
        images,
        forms,
        via: input.via,
        scripts: ['/t/frame.js', ...(input.mode === 'page' ? [`/t/${input.siteKey}.js`] : [])],
        words: PAGE_WORDS[input.language],
        mode: input.mode,
        title: input.title ?? (input.document.seo?.title || kit.brandName),
        description: input.document.seo?.description ?? '',
        ogImage: og?.url ?? null,
      };
      return renderPage(input.document, ctx);
    });
  }
}
