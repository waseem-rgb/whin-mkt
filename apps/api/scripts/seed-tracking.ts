// M11-01, M11-02, M11-03 (`pnpm db:seed`): website tracking, cookie banners and short links.
// - Lotus Home (India): the site script installed on www.lotus-home.example (seen two hours ago,
//   "Check install" found it), 14 days of page views (anonymous counts and views with consent),
//   five consenting visitors with page views from Google, the Diwali email and the Diwali poster QR
//   code and custom events (add_to_cart, newsletter_signup); the India cookie banner in English and
//   Hindi (on, with proofs of choices); three Diwali short links with clicks (WhatsApp status, a
//   poster QR code, an Instagram bio link) and an archived test link.
// - Desert Bloom (UAE): the Arabic-first cookie banner (Arabic and English, on, in the middle).
// No visitor is linked to a contact here, so the M10 attribution samples do not change. Fixed ids;
// seeding again adds nothing. Fake numbers and .example addresses only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { SEED_PAGES } from './seed-pages.ts';

const id = (company: 'a' | 'b', n: number) => `7ac10000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
export const SEED_TRACKING = {
  lotusBanner: id('b', 1),
  desertBanner: id('a', 1),
  posterLink: id('b', 11),
  statusLink: id('b', 12),
  bioLink: id('b', 13),
  archivedLink: id('b', 14),
  posterCode: 'Dw26Pst',
  statusCode: 'Dw26Wst',
  bioCode: 'Dw26Igb',
  archivedCode: 'Dw26Tst',
};
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const SITE = 'https://www.lotus-home.example';
const BANNER_KEYS = ['title', 'body', 'acceptAll', 'rejectAll', 'customise', 'save', 'necessary', 'necessaryText', 'analytics', 'analyticsText', 'marketing', 'marketingText', 'policyLink', 'settingsLink'] as const;
type Language = 'en' | 'ar' | 'hi';
type Person = { id: string; name: string };

const hash = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex');

/** The country pack's banner words in one language (the same words the API starts a banner with). */
function packWords(country: 'IN' | 'AE', language: Language): Record<string, string> {
  const pack = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'src', 'modules', 'country-packs', 'packs', `${country.toLowerCase()}.json`), 'utf8')) as {
    tracking: { banner: Record<string, Record<Language, string>> };
  };
  return Object.fromEntries(BANNER_KEYS.map((key) => [key, pack.tracking.banner[key]![language]]));
}

export async function seedTrackingSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person, marketer: Person): Promise<void> {
  const bannerId = country === 'IN' ? SEED_TRACKING.lotusBanner : SEED_TRACKING.desertBanner;
  if ((await client.query('SELECT 1 FROM tracking.banners WHERE id = $1', [bannerId])).rowCount) return;
  const siteId = country === 'IN' ? SEED_PAGES.lotusSite : SEED_PAGES.desertSite;
  const site = (await client.query<{ brand_id: string }>('SELECT brand_id FROM pages.sites WHERE id = $1', [siteId])).rows[0];
  if (!site) return;
  const brandId = site.brand_id;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
  const ago = (days: number, hours = 0) => new Date(now - days * 86_400_000 - hours * 3_600_000);

  if (country === 'AE') {
    // ---- Desert Bloom: the Arabic-first banner (UAE PDPL words from the pack), shown in the middle ----
    await client.query(
      `INSERT INTO tracking.banners (id, brand_id, status, version, languages, default_language, texts, policy_url, position, sample, created_by, updated_by, created_at, updated_at)
       VALUES ($1, $2, 'on', 1, ARRAY['ar', 'en'], 'ar', $3, 'https://www.desert-bloom.example/privacy', 'center', true, $4, $4, $5, $5)`,
      [bannerId, brandId, JSON.stringify({ ar: packWords('AE', 'ar'), en: packWords('AE', 'en') }), owner.id, ago(6)],
    );
    return;
  }

  // ---- Lotus Home: installed on www.lotus-home.example ----
  await client.query(
    `INSERT INTO tracking.site_settings (site_id, brand_id, allowed_domains, last_seen_at, last_seen_host, checked_at, check_result, checked_host, sample, updated_by, updated_at)
     VALUES ($1, $2, ARRAY['www.lotus-home.example', '*.lotus-home.example', 'lotusretail.example'], $3, 'www.lotus-home.example', $4, 'found', 'www.lotus-home.example', true, $5, $4)
     ON CONFLICT (site_id) DO NOTHING`,
    [siteId, brandId, ago(0, 2), ago(1), owner.id],
  );

  // The India banner in English and Hindi (DPDP words from the pack), on since a week.
  await client.query(
    `INSERT INTO tracking.banners (id, brand_id, status, version, languages, default_language, texts, policy_url, position, sample, created_by, updated_by, created_at, updated_at)
     VALUES ($1, $2, 'on', 1, ARRAY['en', 'hi'], 'en', $3, $4, 'bottom', true, $5, $5, $6, $6)`,
    [bannerId, brandId, JSON.stringify({ en: packWords('IN', 'en'), hi: packWords('IN', 'hi') }), `${SITE}/privacy`, owner.id, ago(7)],
  );

  // ---- 14 days of numbers: all counted views (mostly anonymous counts), bots and blocked hits.
  // The numbers with consent (views, visits, new visitors, events) are worked out below from the
  // sample visitors' own events, so Overview and Pages agree (M11 system test CW10).
  for (let day = 13; day >= 0; day -= 1) {
    const wave = 1 + ((13 - day) % 7) / 10 + (day < 5 ? 0.6 : 0); // busier as Diwali comes closer
    const views = Math.round(140 * wave);
    await client.query(
      `INSERT INTO tracking.daily_stats (site_id, day, views, entries, bots, blocked)
       VALUES ($1, $2::date, $3, $4, $5, $6) ON CONFLICT (site_id, day) DO NOTHING`,
      [siteId, ago(day).toISOString().slice(0, 10), views, Math.round(views * 0.38), 9 + (day % 4), day % 5 === 0 ? 2 : 0],
    );
  }

  // ---- Short links for the Diwali campaign (with clicks) ----
  const link = async (linkId: string, code: string, name: string, utm: Record<string, string>, clicks: number[], status: 'active' | 'archived' = 'active') => {
    const target = new URL(`${SITE}/diwali`);
    for (const [key, value] of Object.entries(utm)) target.searchParams.set(key, value);
    target.searchParams.set('wl', code);
    const total = clicks.reduce((sum, count) => sum + count, 0);
    const last = clicks.findLastIndex((count) => count > 0);
    await client.query(
      `INSERT INTO tracking.links (id, brand_id, campaign_id, code, name, destination, utm, target_url, domain_check, status, clicks, last_clicked_at, sample, created_by, created_by_name, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'brand', $9, $10, $11, true, $12, $13, $14, $14)`,
      [linkId, brandId, DIWALI, code, name, `${SITE}/diwali`, JSON.stringify(utm), target.toString(), status, total, last >= 0 ? ago(clicks.length - 1 - last, 3) : null, marketer.id, marketer.name, ago(clicks.length + 1)],
    );
    for (const [index, count] of clicks.entries()) {
      for (let n = 0; n < count; n += 1) {
        await client.query(`INSERT INTO tracking.link_clicks (link_id, clicked_at, referrer_host, sample) VALUES ($1, $2, $3, true)`, [linkId, ago(clicks.length - 1 - index, (n * 7) % 20), n % 3 === 0 ? 'l.instagram.example' : null]);
      }
    }
    return target.toString();
  };
  await link(SEED_TRACKING.posterLink, SEED_TRACKING.posterCode, 'Diwali store poster (QR)', { utm_source: 'qr', utm_medium: 'print', utm_campaign: 'diwali-2026', utm_content: 'store-poster' }, [2, 4, 3, 6, 5, 8, 7, 9, 12, 10]);
  await link(SEED_TRACKING.statusLink, SEED_TRACKING.statusCode, 'Diwali WhatsApp status', { utm_source: 'whatsapp', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'status' }, [0, 3, 5, 4, 6, 9, 8]);
  await link(SEED_TRACKING.bioLink, SEED_TRACKING.bioCode, 'Diwali Instagram bio link', { utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'bio' }, [1, 2, 2, 3, 1]);
  await link(SEED_TRACKING.archivedLink, SEED_TRACKING.archivedCode, 'Diwali test link (old)', { utm_source: 'email', utm_medium: 'email', utm_campaign: 'diwali-2026', utm_content: 'test' }, [1], 'archived');

  // ---- Five visitors with consent (no contact): page views and custom events ----
  const paths = ['/', '/diwali', '/diwali/gift-hampers', '/lamps/brass-diya-set', '/checkout', '/about'];
  const sources: { referrer: string | null; utm: Record<string, string>; link: string | null }[] = [
    { referrer: 'www.google.example', utm: {}, link: null },
    { referrer: null, utm: { utm_source: 'qr', utm_medium: 'print', utm_campaign: 'diwali-2026', utm_content: 'store-poster' }, link: SEED_TRACKING.posterLink },
    { referrer: null, utm: { utm_source: 'email', utm_medium: 'email', utm_campaign: 'diwali-2026' }, link: null },
    { referrer: 'l.instagram.example', utm: { utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'bio' }, link: SEED_TRACKING.bioLink },
    { referrer: null, utm: { utm_source: 'whatsapp', utm_medium: 'social', utm_campaign: 'diwali-2026', utm_content: 'status' }, link: SEED_TRACKING.statusLink },
  ];
  for (const [index, source] of sources.entries()) {
    const visitorHash = hash('seed-visitor', siteId, String(index));
    const first = ago(9 - index * 2, index);
    const visitor = (
      await client.query<{ id: string }>(
        `INSERT INTO tracking.visitors (site_id, visitor_hash, first_seen_at, last_seen_at, sample) VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (site_id, visitor_hash) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at RETURNING id`,
        [siteId, visitorHash, first, ago(index % 2, index + 1)],
      )
    ).rows[0]!.id;
    const session = hash('seed-session', siteId, String(index));
    const event = (kind: 'page_view' | 'event', at: Date, path: string, name: string | null, props: Record<string, unknown>, entry: boolean) =>
      client.query(
        `INSERT INTO tracking.events (site_id, visitor_id, session_hash, kind, name, path, referrer_host, utm, campaign_id, link_id, props, occurred_at, sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
        [siteId, visitor, session, kind, name, path, entry ? source.referrer : null, JSON.stringify(entry ? source.utm : {}), entry && source.utm.utm_campaign ? DIWALI : null, entry ? source.link : null, JSON.stringify(props), at],
      );
    const landing = index === 0 ? '/' : '/diwali';
    await event('page_view', first, landing, null, {}, true);
    await event('page_view', new Date(first.getTime() + 60_000), paths[(index + 2) % paths.length]!, null, {}, false);
    await event('page_view', new Date(first.getTime() + 150_000), paths[(index + 3) % paths.length]!, null, {}, false);
    if (index % 2 === 1) await event('event', new Date(first.getTime() + 180_000), paths[3]!, 'add_to_cart', { item_id: 'DIYA-12', value: 1499, currency: 'INR', quantity: 1 }, false);
    if (index === 2 || index === 4) await event('event', new Date(first.getTime() + 240_000), '/', 'newsletter_signup', { method: 'footer' }, false);
    // The choice each visitor made on the banner (accept all; one chose analytics only).
    const consentRef = hash('seed-consent', String(index)).slice(0, 22);
    const marketing = index !== 3;
    await client.query(
      `INSERT INTO tracking.consent_proofs (site_id, banner_id, banner_version, consent_ref, action, analytics, marketing, language, proof_hash, visitor_id, given_at, sample)
       VALUES ($1, $2, 1, $3, $4, true, $5, $6, $7, $8, $9, true)`,
      [siteId, bannerId, consentRef, marketing ? 'accept_all' : 'custom', marketing, index === 4 ? 'hi' : 'en', hash('seed-proof', consentRef), visitor, new Date(first.getTime() - 5_000)],
    );
  }
  // Two visitors who said no to everything: a proof, and nothing else about them.
  for (const index of [5, 6]) {
    const consentRef = hash('seed-consent', String(index)).slice(0, 22);
    await client.query(
      `INSERT INTO tracking.consent_proofs (site_id, banner_id, banner_version, consent_ref, action, analytics, marketing, language, proof_hash, given_at, sample)
       VALUES ($1, $2, 1, $3, 'reject_all', false, false, 'en', $4, $5, true)`,
      [siteId, bannerId, consentRef, hash('seed-proof', consentRef), ago(index - 3, 4)],
    );
  }
}

/**
 * The site's daily numbers with consent (views, visits, new visitors, events), worked out from the
 * sample visitors' own events (UTC days, like every hit), so Overview and Pages agree (M11 system
 * test CW10). Run after every sample event is in (M11-01 and M11-04 samples); safe to run again.
 */
export async function syncSampleConsentedStats(client: pg.Client, siteId: string): Promise<void> {
  await client.query(
    `WITH ev AS (
       SELECT (e.occurred_at AT TIME ZONE 'UTC')::date AS day, e.kind, e.session_hash FROM tracking.events e WHERE e.site_id = $1
     ), fresh AS (
       SELECT (first_seen_at AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM tracking.visitors WHERE site_id = $1 GROUP BY 1
     ), per_day AS (
       SELECT day, count(*) FILTER (WHERE kind = 'page_view')::int AS views, count(DISTINCT session_hash) FILTER (WHERE kind = 'page_view')::int AS sessions,
              count(*) FILTER (WHERE kind = 'event')::int AS events FROM ev GROUP BY day
     )
     INSERT INTO tracking.daily_stats (site_id, day, views, consented_views, sessions, new_visitors, events)
     SELECT $1, p.day, p.views, p.views, p.sessions, coalesce(f.n, 0), p.events FROM per_day p LEFT JOIN fresh f USING (day)
     ON CONFLICT (site_id, day) DO UPDATE SET consented_views = EXCLUDED.consented_views, sessions = EXCLUDED.sessions, new_visitors = EXCLUDED.new_visitors, events = EXCLUDED.events,
       views = greatest(tracking.daily_stats.views, EXCLUDED.views)`,
    [siteId],
  );
}
