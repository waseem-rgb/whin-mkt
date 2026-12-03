// M11-04, M11-05 (`pnpm db:seed`): Lotus Home's page analytics and SEO check.
// - Twelve more visitors with consent over the last 12 days (Google, the Diwali email, the Instagram
//   bio link and WhatsApp status short links, direct), landing on /diwali, the gift hampers and the
//   brass diya set, some signing up for the newsletter (a goal event); three visitors in the last
//   20 minutes at seeding time (Live shows them for about half an hour after `pnpm db:reset`).
// - One SEO check made yesterday by Arjun: the published Diwali gift guide (read from its live
//   version) and www.lotus-home.example and lotusretail.example through the mock crawler (fixture
//   pages: no website is fetched), with the same rules the app uses.
// Desert Bloom gets nothing new. Fixed hashes; seeding again adds nothing. .example addresses only.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { runSeoCheck, saveSeoCheck } from '../src/modules/tracking/seo-checks.ts';
import { MockLinkChecker, MockSiteCrawler } from '../src/modules/tracking/seo-mock-crawler.ts';
import { SEED_PAGES } from './seed-pages.ts';
import { SEED_TRACKING } from './seed-tracking.ts';

const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const hash = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex');

type Source = { referrer: string | null; utm: Record<string, string>; link: string | null; campaign: string | null };
const GOOGLE: Source = { referrer: 'www.google.example', utm: {}, link: null, campaign: null };
const EMAIL: Source = { referrer: null, utm: { utm_source: 'email', utm_medium: 'email', utm_campaign: 'diwali-2026' }, link: null, campaign: DIWALI };
const INSTAGRAM: Source = { referrer: 'l.instagram.example', utm: { utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'bio' }, link: SEED_TRACKING.bioLink, campaign: DIWALI };
const WHATSAPP: Source = { referrer: null, utm: { utm_source: 'whatsapp', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'status' }, link: SEED_TRACKING.statusLink, campaign: DIWALI };
const DIRECT: Source = { referrer: null, utm: {}, link: null, campaign: null };

/** [days ago, minutes ago, source, the pages seen in order, a newsletter sign-up on the last page] */
const VISITS: [number, number, Source, string[], boolean][] = [
  [12, 0, GOOGLE, ['/', '/diwali', '/diwali/gift-hampers'], false],
  [11, 0, EMAIL, ['/diwali', '/diwali/gift-hampers'], true],
  [10, 0, GOOGLE, ['/lamps/brass-diya-set'], false],
  [9, 0, INSTAGRAM, ['/diwali', '/lamps/brass-diya-set', '/'], true],
  [8, 0, WHATSAPP, ['/diwali', '/diwali/gift-hampers'], false],
  [6, 0, EMAIL, ['/diwali/gift-hampers', '/checkout'], true],
  [5, 0, DIRECT, ['/', '/about'], false],
  [4, 0, WHATSAPP, ['/diwali', '/diwali/gift-hampers', '/checkout'], true],
  [3, 0, GOOGLE, ['/diwali/gift-hampers'], false],
  [2, 0, INSTAGRAM, ['/diwali'], false],
  [1, 0, EMAIL, ['/diwali', '/lamps/brass-diya-set'], true],
  [1, 0, GOOGLE, ['/', '/diwali'], false],
  // The live view: the last 20 minutes at seeding time.
  [0, 18, WHATSAPP, ['/diwali', '/diwali/gift-hampers'], true],
  [0, 9, GOOGLE, ['/lamps/brass-diya-set'], false],
  [0, 3, DIRECT, ['/', '/diwali'], false],
];

export async function seedPageAnalyticsSeo(client: pg.Client, country: 'IN' | 'AE', marketer: { id: string; name: string }): Promise<void> {
  if (country !== 'IN') return;
  const siteId = SEED_PAGES.lotusSite;
  const site = (await client.query<{ brand_id: string; slug: string }>('SELECT brand_id, slug FROM pages.sites WHERE id = $1', [siteId])).rows[0];
  if (!site) return;
  if ((await client.query('SELECT 1 FROM seo.checks WHERE brand_id = $1 AND sample', [site.brand_id])).rowCount) return;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();

  // ---- Page analytics: visits of visitors with consent ----
  for (const [index, [days, minutes, source, paths, signup]] of VISITS.entries()) {
    const start = new Date(now - days * 86_400_000 - (days ? (index % 9) * 3_600_000 + 2 * 3_600_000 : minutes * 60_000));
    const visitor = (
      await client.query<{ id: string }>(
        `INSERT INTO tracking.visitors (site_id, visitor_hash, first_seen_at, last_seen_at, sample) VALUES ($1, $2, $3, $3, true)
         ON CONFLICT (site_id, visitor_hash) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at RETURNING id`,
        [siteId, hash('seed-visitor-pages', siteId, String(index)), start],
      )
    ).rows[0]!.id;
    const session = hash('seed-session-pages', siteId, String(index));
    const event = (kind: 'page_view' | 'event', at: Date, path: string, name: string | null, entry: boolean) =>
      client.query(
        `INSERT INTO tracking.events (site_id, visitor_id, session_hash, kind, name, path, referrer_host, utm, campaign_id, link_id, props, occurred_at, sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
        [siteId, visitor, session, kind, name, path, entry ? source.referrer : null, JSON.stringify(entry ? source.utm : {}), entry ? source.campaign : null, entry ? source.link : null, JSON.stringify(name ? { method: 'footer' } : {}), at],
      );
    for (const [step, path] of paths.entries()) await event('page_view', new Date(start.getTime() + step * 50_000), path, null, step === 0);
    if (signup) await event('event', new Date(start.getTime() + paths.length * 50_000), paths.at(-1)!, 'newsletter_signup', false);
  }

  // ---- SEO: one check yesterday, with the app's own rules and the mock crawler ----
  const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:3200').replace(/\/+$/, '');
  const url = (siteSlug: string, slug: string) => `${webOrigin}/p/${siteSlug}/${slug}`;
  const hosted = await client.query<{ id: string; slug: string; html: string }>(
    `SELECT p.id, p.slug, v.html FROM pages.pages p JOIN pages.versions v ON v.page_id = p.id AND v.version = p.live_version WHERE p.brand_id = $1 AND p.status = 'published'`,
    [site.brand_id],
  );
  const published = await client.query<{ slug: string; site_slug: string }>(`SELECT p.slug, s.slug AS site_slug FROM pages.pages p JOIN pages.sites s ON s.id = p.site_id WHERE p.status = 'published'`);
  const settings = (await client.query<{ allowed_domains: string[] }>('SELECT allowed_domains FROM tracking.site_settings WHERE site_id = $1', [siteId])).rows[0];
  const pageDomains = (await client.query<{ domain: string }>('SELECT domain FROM pages.domains WHERE site_id = $1', [siteId])).rows.map((row) => row.domain);
  const hosts = (settings?.allowed_domains ?? []).filter((domain) => !domain.startsWith('*.') && !pageDomains.includes(domain)).slice(0, 3);
  const pages = await runSeoCheck({
    hosted: hosted.rows.map((row) => ({ url: url(site.slug, row.slug), pageId: row.id, html: row.html })),
    hostedPrefix: `${webOrigin}/p/`,
    publishedUrls: new Set(published.rows.map((row) => url(row.site_slug, row.slug))),
    hosts,
    crawler: new MockSiteCrawler(),
    links: new MockLinkChecker(),
  });
  await saveSeoCheck(client, { brandId: site.brand_id, hosts, pages, by: marketer, sample: true, at: new Date(now - 86_400_000) });
}
