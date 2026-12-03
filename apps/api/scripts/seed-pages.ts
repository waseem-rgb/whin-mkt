// M08-02, M08-03: sample landing pages and pop-ups (`pnpm db:seed`).
// - Lotus Retail (IN): Lotus Home's "Diwali gift guide" (English) — published version 2 (version 1
//   had no countdown or questions), with the Diwali gift enquiry form; at its default address
//   /p/lotus-home/diwali-gift-guide and on diwali.lotus-home.example (verified in the mock DNS
//   zone, certificate issued by the mock issuer); 14 days of views and conversions. One pop-up,
//   "Diwali exit offer", on, with an A/B test (A: the form; B: a button to the page) and results.
// - Desert Bloom (AE): an Arabic "Ramadan offers" page (draft, right to left).
// Rendered with the same renderer as the API (page-blocks.ts) and the brand kit in the database.
// Fixed ids; seeding again adds nothing. Only .example domains.
import type pg from 'pg';
import { fontByKey, FONTS, type BrandKit } from '../src/modules/content/brand-kit-rules.ts';
import { PAGE_SCHEMA, PAGE_SCHEMA_VERSION, PAGE_WORDS, type PageDocument, type PageLanguage, type PageRenderContext, renderPage, templateDocument } from '../src/modules/pages/page-blocks.ts';
import { SEED_LEADS } from './seed-leads.ts';

const id = (company: 'a' | 'b', n: number) => `c0f80200-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
export const SEED_PAGES = {
  lotusSite: id('b', 1),
  lotusSiteKey: 'st_lotushome_site_0001',
  lotusPage: id('b', 2),
  lotusPageKey: 'lp_lotushome_diwali_0001',
  lotusDomain: id('b', 3),
  lotusPopup: id('b', 4),
  desertSite: id('a', 1),
  desertSiteKey: 'st_desertbloom_site_01',
  desertPage: id('a', 2),
  desertPageKey: 'lp_desertbloom_ramadan_1',
  domain: 'diwali.lotus-home.example',
  verifyToken: 'lotushomediwaliverify01',
};
const LOTUS_BANNER = 'a55e0000-0000-4000-8000-100000000004';
const DESERT_BANNER = 'a55e0000-0000-4000-8000-200000000003';
const CNAME_TARGET = 'pages.whin-mkt.example';

const NOTICE_TEXT: Record<PageLanguage, string> = { en: 'Read our privacy notice', ar: 'اقرأ إشعار الخصوصية', hi: 'हमारी गोपनीयता सूचना पढ़ें' };

/** A public picture address made here (the API makes random ones; samples get fixed ones). */
async function publicPicture(client: pg.Client, assetId: string, token: string): Promise<{ url: string; width: number | null; height: number | null } | null> {
  const { rows } = await client.query<{ variant: string; width: number | null; height: number | null }>(
    `SELECT variant, width, height FROM content.asset_files WHERE asset_id = $1 AND content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif') ORDER BY CASE variant WHEN 'original' THEN 0 WHEN 'email' THEN 1 ELSE 2 END LIMIT 1`,
    [assetId],
  );
  const file = rows[0];
  if (!file) return null;
  await client.query(`INSERT INTO content.public_assets (asset_id, variant, token) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [assetId, file.variant, token]);
  const stored = (await client.query<{ token: string }>('SELECT token FROM content.public_assets WHERE asset_id = $1 AND variant = $2', [assetId, file.variant])).rows[0]!.token;
  return { url: `/api/v1/public/assets/${stored}`, width: file.width, height: file.height };
}

async function context(client: pg.Client, tenantId: string, brand: { id: string; name: string }, language: PageLanguage, extra: { images: PageRenderContext['images']; forms: PageRenderContext['forms']; via: string; siteKey: string; mode: 'page' | 'popup'; title: string; description: string; logoToken: string }): Promise<PageRenderContext> {
  const kitRow = (await client.query<{ kit: BrandKit }>('SELECT kit FROM content.brand_kit_versions WHERE brand_id = $1 ORDER BY version DESC LIMIT 1', [brand.id])).rows[0];
  const kit = kitRow?.kit;
  const stack = (key: string | undefined) => (fontByKey(key ?? '') ?? FONTS[0]!).stack;
  const footer = kit?.footers?.[language] ?? null;
  const logoAsset = kit?.logos?.light ?? null;
  const logo = logoAsset ? await publicPicture(client, logoAsset, extra.logoToken) : null;
  const notice = await client.query('SELECT 1 FROM notices.versions WHERE language = $1 AND status = $2 AND tenant_id = $3 LIMIT 1', [language, 'published', tenantId]);
  const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:3200').replace(/\/+$/, '');
  return {
    language,
    direction: language === 'ar' ? 'rtl' : 'ltr',
    brandName: brand.name,
    colours: kit?.colours ?? { primary: '#1d4ed8', secondary: '#0f766e', accent: '#f59e0b', text: '#111827', background: '#ffffff', buttonText: '#ffffff' },
    fonts: { heading: stack(kit?.fonts?.heading), body: stack(kit?.fonts?.body) },
    logo: logo ? { url: logo.url, alt: `${brand.name} logo` } : null,
    footer: footer ? { senderName: footer.senderName, address: footer.address, registration: footer.registration, legal: footer.legal } : null,
    notice: { text: NOTICE_TEXT[language], url: notice.rowCount ? `${webOrigin}/privacy/${tenantId}/${language}` : null },
    images: extra.images,
    forms: extra.forms,
    via: extra.via,
    scripts: extra.mode === 'page' ? ['/t/frame.js', `/t/${extra.siteKey}.js`] : ['/t/frame.js'],
    words: PAGE_WORDS[language],
    mode: extra.mode,
    title: extra.title,
    description: extra.description,
    ogImage: null,
  };
}

export async function seedPageSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }): Promise<void> {
  const c = country === 'IN' ? 'b' : 'a';
  const pageId = country === 'IN' ? SEED_PAGES.lotusPage : SEED_PAGES.desertPage;
  if ((await client.query('SELECT 1 FROM pages.pages WHERE id = $1', [pageId])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brandName = country === 'IN' ? 'Lotus Home' : 'Desert Bloom';
  const brandId = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [brandName, tenantId])).rows[0]?.id;
  if (!brandId) return;
  const brand = { id: brandId, name: brandName };
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const daysAgo = (days: number) => new Date(dbNow.getTime() - days * 86_400_000);
  const siteId = id(c, 1);
  const siteKey = country === 'IN' ? SEED_PAGES.lotusSiteKey : SEED_PAGES.desertSiteKey;
  await client.query(`INSERT INTO pages.sites (id, brand_id, slug, site_key, sample) VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING`, [siteId, brandId, country === 'IN' ? 'lotus-home' : 'desert-bloom', siteKey]);

  if (country === 'AE') {
    // ---- Desert Bloom: an Arabic offer page, still a draft ----
    const document = templateDocument('offer', 'ar', { formId: SEED_LEADS.desertForm, now: dbNow });
    const hero = document.blocks[0];
    if (hero?.type === 'hero') Object.assign(hero, { heading: 'عروض رمضان من ديزرت بلوم', text: 'هدايا مختارة للعائلة والأصدقاء، مع توصيل مجاني داخل الإمارات.', assetId: DESERT_BANNER, alt: 'فوانيس رمضان', layout: 'split' });
    document.seo = { title: 'عروض رمضان', description: 'هدايا رمضان المختارة من ديزرت بلوم مع توصيل مجاني.', ogImageAssetId: null };
    await client.query(
      `INSERT INTO pages.pages (id, brand_id, site_id, name, slug, language, public_key, status, draft, draft_changed, template, sample, created_by, created_by_name, updated_by, created_at, updated_at)
       VALUES ($1, $2, $3, 'عروض رمضان', 'ramadan-offers', 'ar', $4, 'draft', $5, true, 'offer', true, $6, $7, $6, $8, $8)`,
      [pageId, brandId, siteId, SEED_PAGES.desertPageKey, JSON.stringify(document), owner.id, owner.name, daysAgo(2)],
    );
    return;
  }

  // ---- Lotus Home: the Diwali gift guide, published version 2 ----
  const banner = await publicPicture(client, LOTUS_BANNER, 'pa_sample_lotushome_diwali_banner_01');
  const images: PageRenderContext['images'] = banner ? { [LOTUS_BANNER]: banner } : {};
  const form = (await client.query<{ public_key: string; name: string }>('SELECT public_key, name FROM forms.forms WHERE id = $1', [SEED_LEADS.lotusForm])).rows[0];
  const forms = form ? { [SEED_LEADS.lotusForm]: { publicKey: form.public_key, name: form.name } } : {};
  const endsAt = new Date(dbNow.getTime() + 20 * 86_400_000);
  endsAt.setUTCHours(18, 30, 0, 0);
  const seo = { title: 'Diwali gift guide | Lotus Home', description: 'Hand-picked Diwali gifts for every budget, with free gift wrapping.', ogImageAssetId: LOTUS_BANNER };
  const heroV1 = { id: 'hero', type: 'hero' as const, heading: 'The Lotus Home Diwali gift guide', text: 'Hand-picked gifts for every budget, wrapped for free.', buttonLabel: 'Ask our gift team', buttonUrl: '#form', assetId: null, alt: '', layout: 'centered' as const };
  const features = { id: 'features', type: 'features' as const, heading: 'Why gift with Lotus Home', items: [{ title: 'Free gift wrapping', text: 'Festive wrapping on every order.' }, { title: 'Delivered before Diwali', text: 'Order by the date on your city page.' }, { title: 'Easy exchanges', text: 'Swap a gift within 14 days.' }] };
  const formBlock = { id: 'form', type: 'form' as const, formId: SEED_LEADS.lotusForm, heading: 'Tell us your budget, we will suggest gifts' };
  const footer = { id: 'footer', type: 'footer' as const, showNotice: true as const };
  const v1: PageDocument = { schema: PAGE_SCHEMA, version: PAGE_SCHEMA_VERSION, seo: { ...seo, ogImageAssetId: null }, blocks: [heroV1, features, formBlock, footer] };
  const v2: PageDocument = {
    schema: PAGE_SCHEMA,
    version: PAGE_SCHEMA_VERSION,
    seo,
    blocks: [
      { ...heroV1, assetId: LOTUS_BANNER, alt: 'Diyas glowing on a festive table', layout: 'split' },
      { id: 'countdown', type: 'countdown', heading: 'Free gift wrapping ends in', endsAt: endsAt.toISOString(), endedText: 'Free gift wrapping has ended. Thank you!' },
      features,
      { id: 'picks', type: 'columns', columns: [{ blocks: [{ id: 'pick1', type: 'text', style: 'body', text: '**Under ₹5,000**\nBrass diyas, scented candles and sweets boxes.', align: 'start' }] }, { blocks: [{ id: 'pick2', type: 'text', style: 'body', text: '**₹5,000 – ₹20,000**\nTable linen sets, serving bowls and lamps.', align: 'start' }] }, { blocks: [{ id: 'pick3', type: 'text', style: 'body', text: '**Above ₹20,000**\nHandwoven rugs and silver puja sets.', align: 'start' }] }] },
      formBlock,
      { id: 'quote', type: 'testimonial', quote: 'They suggested gifts for my whole family within my budget, and everything arrived wrapped.', name: 'Meera S.', role: 'Bengaluru', assetId: null },
      { id: 'faq', type: 'faq', heading: 'Questions', items: [{ question: 'When will my gifts arrive?', answer: 'Most cities get them within 3 days. Our gift team confirms the date when they call you.' }, { question: 'Can I add a message?', answer: 'Yes, every gift can carry a handwritten note.' }] },
      footer,
    ],
  };
  const render = async (document: PageDocument) => renderPage(document, await context(client, tenantId, brand, 'en', { images, forms, via: SEED_PAGES.lotusPageKey, siteKey, mode: 'page', title: seo.title, description: seo.description, logoToken: 'pa_sample_lotushome_logo_light_001' }));
  const one = await render(v1);
  const two = await render(v2);
  await client.query(
    `INSERT INTO pages.pages (id, brand_id, site_id, name, slug, language, public_key, status, draft, draft_changed, live_version, latest_version, template, sample, created_by, created_by_name, updated_by, created_at, updated_at)
     VALUES ($1, $2, $3, 'Diwali gift guide', 'diwali-gift-guide', 'en', $4, 'published', $5, false, 2, 2, 'offer', true, $6, $7, $6, $8, $9)`,
    [pageId, brandId, siteId, SEED_PAGES.lotusPageKey, JSON.stringify(v2), owner.id, owner.name, daysAgo(16), daysAgo(9)],
  );
  for (const [version, document, rendered, at] of [[1, v1, one, daysAgo(15)], [2, v2, two, daysAgo(9)]] as const) {
    await client.query(
      `INSERT INTO pages.versions (page_id, version, document, html, csp, title, published_at, published_by, published_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [pageId, version, JSON.stringify(document), rendered.html, rendered.csp, seo.title, at, owner.id, owner.name],
    );
  }
  // 14 days of results (fixed numbers: more visits after version 2 went live).
  for (let day = 13; day >= 0; day -= 1) {
    const views = 40 + ((day * 37) % 50) + (day < 9 ? 60 : 0);
    const conversions = Math.round(views * (day < 9 ? 0.08 : 0.05));
    await client.query(`INSERT INTO pages.page_stats (page_id, day, views, conversions) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [pageId, daysAgo(day).toISOString().slice(0, 10), views, conversions]);
    await client.query(`INSERT INTO pages.site_stats (site_id, day, views) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [siteId, daysAgo(day).toISOString().slice(0, 10), views * 3]);
  }

  // ---- The custom domain, verified in the mock DNS zone, certificate from the mock issuer ----
  const proof = `whin-site-verify:${SEED_PAGES.verifyToken}`;
  const records = [
    { kind: 'tracking', type: 'CNAME', name: SEED_PAGES.domain, value: CNAME_TARGET, required: true, check: { how: 'cname', match: CNAME_TARGET }, status: 'verified', found: [CNAME_TARGET] },
    { kind: 'verification', type: 'TXT', name: `_whin-verify.${SEED_PAGES.domain}`, value: proof, required: true, check: { how: 'txt_contains', match: proof }, status: 'verified', found: [proof] },
  ];
  for (const record of records) await client.query(`INSERT INTO email.mock_dns_records (type, name, value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [record.type, record.name, record.value]);
  await client.query(
    `INSERT INTO pages.domains (id, brand_id, site_id, domain, home_page_id, verify_token, status, records, ssl_status, ssl_issuer, ssl_expires_at, last_checked_at, verified_at, sample, created_by, created_by_name, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'verified', $7, 'issued', 'mock', $8, $9, $10, true, $11, $12, $10, $9) ON CONFLICT DO NOTHING`,
    [SEED_PAGES.lotusDomain, brandId, siteId, SEED_PAGES.domain, pageId, SEED_PAGES.verifyToken, JSON.stringify(records), new Date(daysAgo(10).getTime() + 90 * 86_400_000), daysAgo(1), daysAgo(10), owner.id, owner.name],
  );

  // ---- The pop-up with an A/B test ----
  const popupId = SEED_PAGES.lotusPopup;
  const a: PageDocument = {
    schema: PAGE_SCHEMA,
    version: PAGE_SCHEMA_VERSION,
    seo: { title: '', description: '', ogImageAssetId: null },
    blocks: [
      { id: 'heading', type: 'text', style: 'heading', text: 'Wait! Free gift wrapping this Diwali', align: 'center' },
      { id: 'form', type: 'form', formId: SEED_LEADS.lotusForm, heading: '' },
    ],
  };
  const b: PageDocument = {
    schema: PAGE_SCHEMA,
    version: PAGE_SCHEMA_VERSION,
    seo: { title: '', description: '', ogImageAssetId: null },
    blocks: [
      { id: 'heading', type: 'text', style: 'heading', text: 'Your Diwali gifts, sorted', align: 'center' },
      { id: 'text', type: 'text', style: 'body', text: 'See our hand-picked gift guide for every budget.', align: 'center' },
      { id: 'button', type: 'button', label: 'Open the gift guide', url: 'https://diwali.lotus-home.example/', variant: 'primary', align: 'center' },
    ],
  };
  const definition = {
    variants: { a, b },
    ab: { enabled: true, split: 50 },
    trigger: { kind: 'exit', seconds: 10, percent: 50 },
    pages: [],
    caps: { frequency: 'day', everyDays: 7, maxPerVisitor: 3, stopAfterConversion: true },
    schedule: { startsAt: daysAgo(10).toISOString(), endsAt: new Date(dbNow.getTime() + 30 * 86_400_000).toISOString() },
    position: 'center',
  };
  const popupHtml = async (document: PageDocument, variant: 'a' | 'b') => renderPage(document, await context(client, tenantId, brand, 'en', { images, forms, via: `pu_${popupId}_${variant}`, siteKey, mode: 'popup', title: 'Diwali exit offer', description: '', logoToken: 'pa_sample_lotushome_logo_light_001' }));
  const rendered = { a: await popupHtml(a, 'a'), b: await popupHtml(b, 'b') };
  await client.query(
    `INSERT INTO pages.popups (id, brand_id, site_id, name, language, status, definition, rendered, sample, created_by, created_by_name, updated_by, created_at, updated_at)
     VALUES ($1, $2, $3, 'Diwali exit offer', 'en', 'on', $4, $5, true, $6, $7, $6, $8, $8)`,
    [popupId, brandId, siteId, JSON.stringify(definition), JSON.stringify(rendered), owner.id, owner.name, daysAgo(10)],
  );
  for (let day = 9; day >= 0; day -= 1) {
    for (const [variant, rate] of [['a', 0.07], ['b', 0.11]] as const) {
      const views = 20 + ((day * 13 + (variant === 'a' ? 3 : 7)) % 15);
      await client.query(`INSERT INTO pages.popup_stats (popup_id, variant, day, views, conversions) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [popupId, variant, daysAgo(day).toISOString().slice(0, 10), views, Math.round(views * rate)]);
    }
  }
}
