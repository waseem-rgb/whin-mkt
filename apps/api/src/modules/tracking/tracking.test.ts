// M11-01, M11-02, M11-03 through the API: the brand's site key and allowed domains, "Check install",
// hits from the site script (anonymous counts without consent; visitors, sessions, page views with
// UTM and custom events with consent; bots, other sites and unsafe fields left out), known visitors
// only from our own email click or a form receipt (with marketing consent) and their visits on the
// timeline, the consent banner (versions, proofs, the ledger), retention and erasure, the UTM rules,
// short links (http(s) only, other domains with "use anyway", bulk, expiry, clicks), roles, Agency
// brands and company isolation. Works on a brand this file makes; everything is removed or archived.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SiteTrackingService } from './site-tracking.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const browserId = () => `${unique()}${unique()}${unique()}${unique()}`.slice(0, 22).padEnd(22, 'x');
const SOURCE_SEND = 'e3a10000-0000-4000-8000-500000000001';

describe('Website tracking, consent banner and short links (M11-01, M11-02, M11-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  let siteKey: string;
  let siteId: string;
  const tag = unique();
  const host = `www.track-${tag}.example`;
  let contactId: string;
  let sendId: string;
  const forms: string[] = [];
  const emails: string[] = [];

  const hit = (query: Record<string, string>, origin: string | null = `https://${host}`, agent = BROWSER) => {
    const call = request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/collect`).query(query).set('User-Agent', agent);
    return origin ? call.set('Origin', origin) : call;
  };
  const stats = async () => (await asAdmin((client) => client.query('SELECT coalesce(sum(views), 0)::int AS views, coalesce(sum(entries), 0)::int AS entries, coalesce(sum(consented_views), 0)::int AS consented, coalesce(sum(sessions), 0)::int AS sessions, coalesce(sum(new_visitors), 0)::int AS new_visitors, coalesce(sum(events), 0)::int AS events, coalesce(sum(bots), 0)::int AS bots, coalesce(sum(blocked), 0)::int AS blocked FROM tracking.daily_stats WHERE site_id = $1', [siteId]))).rows[0];

  beforeAll(async () => {
    await resetSignInLimits();
    await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:site-%' OR key LIKE 'v1:link-click%'`));
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Track ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    // A contact of this brand who got (a copy of) a sample email and clicked its link a minute ago.
    await asAdmin(async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
      contactId = (await client.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, first_name, display_name, email, brand_ids, source) VALUES ($1, 'Meera', 'Meera ${tag}', $2, ARRAY[$3::uuid], 'manual') RETURNING id`, [LOTUS_ID, `meera.${tag}@track.example`, brand])).rows[0]!.id;
      sendId = (await client.query<{ id: string }>(`INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || $2::jsonb)).* FROM email.sends s WHERE s.id = $1 RETURNING id`, [SOURCE_SEND, JSON.stringify({ id: crypto.randomUUID(), brand_id: brand, campaign_id: null, name: `Track test ${tag}`, sample: false })])).rows[0]!.id;
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND ($2::uuid = ANY(brand_ids) OR email = ANY($3::text[]))`, [LOTUS_ID, brand, emails])).rows.map((row) => row.id);
      const sites = (await client.query<{ id: string }>('SELECT id FROM pages.sites WHERE brand_id = $1', [brand])).rows.map((row) => row.id);
      const links = (await client.query<{ id: string }>('SELECT id FROM tracking.links WHERE brand_id = $1', [brand])).rows.map((row) => row.id);
      await client.query('DELETE FROM tracking.link_clicks WHERE link_id = ANY($1::uuid[])', [links]);
      await client.query('DELETE FROM tracking.links WHERE id = ANY($1::uuid[])', [links]);
      await client.query('DELETE FROM tracking.consent_proofs WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM tracking.events WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM tracking.visitors WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM tracking.daily_stats WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM pages.site_stats WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM tracking.site_settings WHERE site_id = ANY($1::uuid[])', [sites]);
      await client.query('DELETE FROM tracking.banners WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM tracking.utm_rules WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query('DELETE FROM email.link_clicks WHERE send_id = $1', [sendId]);
      await client.query('DELETE FROM email.send_messages WHERE send_id = $1', [sendId]);
      await client.query('DELETE FROM email.send_links WHERE send_id = $1', [sendId]);
      await client.query('DELETE FROM email.sends WHERE id = $1', [sendId]);
      await client.query('DELETE FROM forms.submissions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM pipeline.records WHERE form_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[])', [forms, contacts]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM contacts.tombstones WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM forms.versions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM forms.forms WHERE id = ANY($1::uuid[])', [forms]);
      // The consent ledger and timeline cannot be deleted: the contacts and the brand are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
      await client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:site-%' OR key LIKE 'v1:link-click%' OR key LIKE 'v1:form-%'`);
    });
    await app.close();
  }, 60_000);

  describe('M11-01 the site key, domains and install check', () => {
    it('makes the site key (content:edit); Viewer reads only; Agency sees only its brands; another company gets 404', async () => {
      await viewer.post(`/v1/tracking/sites/${brand}`).expect(403);
      const listed = (await owner.post(`/v1/tracking/sites/${brand}`).expect(200)).body;
      const item = listed.items.find((row: { brand: { id: string } }) => row.brand.id === brand);
      expect(item.siteKey).toMatch(/^st_/);
      expect(item.snippet).toBe(`<script src="${ORIGIN}/t/${item.siteKey}.js" async></script>`);
      expect(item.status).toBe('not_seen');
      expect(listed.rules).toMatchObject({ consentRequired: true, anonymousCount: true, retentionDays: 180, consentProofDays: 1095 });
      siteKey = item.siteKey;
      siteId = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM pages.sites WHERE site_key = $1', [siteKey]))).rows[0]!.id;
      expect((await viewer.get('/v1/tracking/sites').expect(200)).body.items.find((row: { brand: { id: string } }) => row.brand.id === brand).canEdit).toBe(false);
      const agencyList = (await agency.get('/v1/tracking/sites').expect(200)).body.items.map((row: { brand: { name: string } }) => row.brand.name);
      expect(agencyList).toEqual(['Lotus Home']);
      await agency.post(`/v1/tracking/sites/${brand}`).expect(404);
      await desert.get(`/v1/tracking/sites/${brand}/stats`).expect(404);
      await desert.put(`/v1/tracking/sites/${brand}`).send({ allowedDomains: [] }).expect(404);
    });

    it('allowed domains: checked, saved and audited', async () => {
      const bad = (await owner.put(`/v1/tracking/sites/${brand}`).send({ allowedDomains: ['https://x.example/path', 'ok.example'] }).expect(400)).body;
      expect(bad.error.fields).toEqual([{ field: 'allowedDomains.0', code: 'tracking_domain_invalid', message: expect.any(String) }]);
      const saved = (await marketer.put(`/v1/tracking/sites/${brand}`).send({ allowedDomains: [host.toUpperCase(), `*.track-${tag}.example`] }).expect(200)).body;
      expect(saved.items.find((row: { brand: { id: string } }) => row.brand.id === brand).allowedDomains).toEqual([host, `*.track-${tag}.example`]);
      const audit = await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'site_tracking' AND record_id = $1 ORDER BY occurred_at, seq`, [siteId]));
      expect(audit.rows.map((row) => row.action)).toEqual(['create', 'create']);
    });

    it('"Check install" (mock, no network): no hit yet is "not found"; after a hit it is "found" with the host and last seen', async () => {
      const before = (await owner.post(`/v1/tracking/sites/${brand}/check`).expect(200)).body.items.find((row: { brand: { id: string } }) => row.brand.id === brand);
      expect(before.check).toMatchObject({ result: 'not_found', host });
      await hit({ e: 'pv', en: '1' }).expect(204);
      const after = (await owner.post(`/v1/tracking/sites/${brand}/check`).expect(200)).body.items.find((row: { brand: { id: string } }) => row.brand.id === brand);
      expect(after).toMatchObject({ status: 'installed', lastSeenHost: host, check: { result: 'found', host } });
      await viewer.post(`/v1/tracking/sites/${brand}/check`).expect(403);
    });
  });

  describe('M11-01 hits', () => {
    it('without consent: only an anonymous count (no visitor, no page, no UTM kept); bots and other sites are not counted', async () => {
      const siteViews = async () => (await asAdmin((client) => client.query('SELECT coalesce(sum(views), 0)::int AS n FROM pages.site_stats WHERE site_id = $1', [siteId]))).rows[0].n as number;
      const startSite = await siteViews();
      const start = await stats();
      await hit({ e: 'pv', p: '/diwali?email=a@b.example', us: 'email', en: '1' }).expect(204);
      await hit({ e: 'pv', p: '/diwali' }).expect(204);
      await hit({ e: 'pv' }, `https://evil-${tag}.example`).expect(204);
      await hit({ e: 'pv' }, null).expect(204);
      await hit({ e: 'pv' }, `https://${host}`, 'Googlebot/2.1 (+http://www.google.com/bot.html)').expect(204);
      await hit({ e: 'pv', wd: '1' }).expect(204);
      await hit({ e: 'ev', n: 'add_to_cart' }).expect(204);
      const end = await stats();
      expect(end.views - start.views).toBe(2);
      expect(end.entries - start.entries).toBe(1);
      expect(end.blocked - start.blocked).toBe(2);
      expect(end.bots - start.bots).toBe(2);
      expect(end.events - start.events).toBe(1);
      expect(end.consented - start.consented).toBe(0);
      // The M08 per-day counter the funnel reads (WD-119) counts the same views.
      expect((await siteViews()) - startSite).toBe(2);
      const kept = await asAdmin((client) => client.query('SELECT count(*)::int AS n FROM tracking.events WHERE site_id = $1', [siteId]));
      expect(kept.rows[0].n).toBe(0);
    });

    it('with analytics consent: a visitor (only its keyed hash is kept), sessions, page views with UTM and short link, custom events with allowed fields only', async () => {
      const visitor = browserId();
      const session = browserId();
      const start = await stats();
      await hit({ e: 'pv', a: '1', v: visitor, s: session, ns: '1', nv: '1', en: '1', p: '/diwali/gifts?x=1', r: 'https://www.google.example/search?q=gift', us: 'Google', um: 'cpc', uc: 'diwali-2026' }).expect(204);
      await hit({ e: 'pv', a: '1', v: visitor, s: session, p: '/diwali/lamps' }).expect(204);
      await hit({ e: 'ev', a: '1', v: visitor, s: session, n: 'add_to_cart', p: '/diwali/lamps', pr: JSON.stringify({ item_id: 'LAMP-7', value: 1499, currency: 'INR', email: 'x@y.example', label: 'call +91 98765 43210', secret: 'z' }) }).expect(204);
      await hit({ e: 'ev', a: '1', v: visitor, n: 'Bad Name!' }).expect(204);
      const end = await stats();
      expect(end.views - start.views).toBe(2);
      expect(end.consented - start.consented).toBe(2);
      expect(end.sessions - start.sessions).toBe(1);
      expect(end.new_visitors - start.new_visitors).toBe(1);
      expect(end.events - start.events).toBe(1);
      const rows = await asAdmin((client) => client.query(`SELECT e.kind, e.name, e.path, e.referrer_host, e.utm, e.props, v.visitor_hash FROM tracking.events e JOIN tracking.visitors v ON v.id = e.visitor_id WHERE e.site_id = $1 ORDER BY e.occurred_at, e.kind DESC`, [siteId]));
      expect(rows.rows.map((row) => [row.kind, row.path])).toEqual([
        ['page_view', '/diwali/gifts'],
        ['page_view', '/diwali/lamps'],
        ['event', '/diwali/lamps'],
      ]);
      expect(rows.rows[0]).toMatchObject({ referrer_host: 'www.google.example', utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'diwali-2026' } });
      expect(rows.rows[2]).toMatchObject({ name: 'add_to_cart', props: { item_id: 'LAMP-7', value: 1499, currency: 'INR' } });
      expect(rows.rows[0].visitor_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(rows.rows)).not.toContain(visitor);
      const numbers = (await viewer.get(`/v1/tracking/sites/${brand}/stats?days=7`).expect(200)).body;
      expect(numbers.totals).toMatchObject({ visitors: 1, identified: 0 });
      expect(numbers.topEvents).toEqual([{ name: 'add_to_cart', count: 1 }]);
      expect(numbers.topSources).toContainEqual({ source: 'google', views: 1 });
      await marketer.get(`/v1/tracking/sites/${brand}/stats`).expect(200);
    });

    it('a hosted page through the web proxy (no Origin; Sec-Fetch-Site: same-origin and the host it came in on) is accepted (M11 system test MF1)', async () => {
      const webHost = new URL(ORIGIN).host;
      const viaProxy = (query: Record<string, string>, headers: Record<string, string>) =>
        request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/collect`).query(query).set('User-Agent', BROWSER).set(headers).expect(204);
      const start = await stats();
      const visitor = browserId();
      // What the proxy sends: the page's origin as Referer, Sec-Fetch-Site and X-Forwarded-Host.
      await viaProxy({ e: 'pv', a: '1', v: visitor, p: '/p/lotus/diwali' }, { referer: `${ORIGIN}/`, 'sec-fetch-site': 'same-origin', 'x-forwarded-host': webHost });
      // A browser that sent no Referer at all (no-referrer pages): the host it came in on.
      await viaProxy({ e: 'pv', a: '1', v: visitor, p: '/p/lotus/diwali-2' }, { 'sec-fetch-site': 'same-origin', 'x-forwarded-host': webHost });
      // Not same-origin, or a host that is not allowed: blocked.
      await viaProxy({ e: 'pv' }, { 'x-forwarded-host': webHost });
      await viaProxy({ e: 'pv' }, { 'sec-fetch-site': 'same-origin', 'x-forwarded-host': `evil-${tag}.example` });
      const end = await stats();
      expect(end.consented - start.consented).toBe(2);
      expect(end.blocked - start.blocked).toBe(2);
      const stored = await asAdmin((client) => client.query(`SELECT path FROM tracking.events WHERE site_id = $1 AND path LIKE '/p/lotus/%' ORDER BY path`, [siteId]));
      expect(stored.rows.map((row) => row.path)).toEqual(['/p/lotus/diwali', '/p/lotus/diwali-2']);
    });

    it('limits are per site (one company cannot use up another\'s); other sites and bots from them are "blocked" before bots; Sec-GPC / DNT keep nothing (MF2, CW13)', async () => {
      const start = await stats();
      // Another site's window is full: this site still counts.
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ('v1:site-hit:site:00000000-0000-4000-8000-000000000999', 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now()]));
      await hit({ e: 'pv', en: '1' }).expect(204);
      // A bot pretending to be another site is "blocked", not a bot.
      await hit({ e: 'pv' }, `https://evil-${tag}.example`, 'Googlebot/2.1').expect(204);
      // Global Privacy Control or Do Not Track: nothing counted.
      await hit({ e: 'pv', a: '1', v: browserId(), p: '/gpc' }).set('Sec-GPC', '1').expect(204);
      await hit({ e: 'pv', en: '1' }).set('DNT', '1').expect(204);
      let end = await stats();
      expect(end.views - start.views).toBe(1);
      expect(end.blocked - start.blocked).toBe(1);
      expect(end.bots - start.bots).toBe(0);
      expect((await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM tracking.events WHERE site_id = $1 AND path = '/gpc'`, [siteId]))).rows[0].n).toBe(0);
      // This site's own window full: nothing counted, not even as blocked or bot.
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($2, 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now(), `v1:site-hit:site:${siteId}`]));
      await hit({ e: 'pv' }).expect(204);
      await hit({ e: 'pv' }, `https://${host}`, 'Googlebot/2.1').expect(204);
      end = await stats();
      expect(end.views - start.views).toBe(1);
      expect(end.bots - start.bots).toBe(0);
      await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:site-hit:site:%'`));
    });

    it('phone numbers (also as numbers) and disguised emails are dropped from event fields; emails and long numbers in paths are hidden (MF3, CW1)', async () => {
      const visitor = browserId();
      await hit({ e: 'ev', a: '1', v: visitor, n: 'add_to_cart', p: '/account/priya.sharma@mail.example/orders', pr: JSON.stringify({ label: 919876543210, value: 919876543210, item_id: 'x%40y.example', item_name: 'x\uFF20y.example', category: 'x[at]y.example', quantity: 2 }) }).expect(204);
      await hit({ e: 'pv', a: '1', v: visitor, p: '/u/919876543210/x' }).expect(204);
      const rows = await asAdmin((client) => client.query(`SELECT kind, path, props FROM tracking.events WHERE site_id = $1 AND (path LIKE '/account/%' OR path LIKE '/u/%') ORDER BY kind`, [siteId]));
      expect(rows.rows).toEqual([
        { kind: 'event', path: '/account/[hidden]/orders', props: { quantity: 2 } },
        { kind: 'page_view', path: '/u/[hidden]/x', props: {} },
      ]);
    });
  });

  describe('M11-01 known visitors', () => {
    let clickId: string;
    const visitor = browserId();

    it('our own email click (wmc) names the visitor only with marketing consent, of the same brand, once; the visit history goes on the timeline', async () => {
      clickId = await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        const link = (await client.query<{ id: string }>(`INSERT INTO email.send_links (send_id, position, url) VALUES ($1, 1, $2) RETURNING id`, [sendId, `https://${host}/diwali`])).rows[0]!.id;
        const message = (await client.query<{ id: string }>(`INSERT INTO email.send_messages (send_id, brand_id, contact_id, email, status, due_at, sent_at) VALUES ($1, $2, $3, $4, 'sent', now(), now()) RETURNING id`, [sendId, brand, contactId, `meera.${tag}@track.example`])).rows[0]!.id;
        return (await client.query<{ id: string }>(`INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at) VALUES ($1, $2, $3, now()) RETURNING id`, [sendId, message, link])).rows[0]!.id;
      });
      // Earlier visit of this browser (before the click), with analytics consent.
      await hit({ e: 'pv', a: '1', v: visitor, s: browserId(), ns: '1', p: '/before' }).expect(204);
      // Analytics only: not named.
      await hit({ e: 'pv', a: '1', v: visitor, p: '/diwali', wmc: clickId }).expect(204);
      const linkedOf = async () => (await asAdmin((client) => client.query('SELECT contact_id, identified_via FROM tracking.visitors WHERE contact_id = $1', [contactId]))).rows;
      expect(await linkedOf()).toEqual([]);
      await hit({ e: 'pv', a: '1', v: visitor, m: '1', p: '/diwali', wmc: clickId, us: 'email', um: 'email', uc: 'diwali-2026' }).expect(204);
      expect(await linkedOf()).toEqual([{ contact_id: contactId, identified_via: 'email_click' }]);
      const timeline = await asAdmin((client) => client.query(`SELECT type, summary FROM contacts.events WHERE contact_id = $1 AND source = 'site_script' ORDER BY occurred_at`, [contactId]));
      expect(timeline.rows.map((row) => row.summary.page)).toEqual(['/before', '/diwali', '/diwali']);
      expect(timeline.rows[2]).toMatchObject({ type: 'page_view', summary: { brandId: brand, utm: { utm_source: 'email', utm_campaign: 'diwali-2026' } } });
      // The same click cannot name a second browser.
      const other = browserId();
      await hit({ e: 'pv', a: '1', v: other, m: '1', p: '/x', wmc: clickId }).expect(204);
      expect((await linkedOf()).length).toBe(1);
      const audit = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'contact' AND record_id = $1 AND after ? 'websiteVisitorLinked'`, [contactId]));
      expect(audit.rows[0].after).toMatchObject({ websiteVisitorLinked: 'email_click', visitsAddedToTimeline: 2 });
    });

    it('a used click stays used even when its browser is later linked to someone else (CW5)', async () => {
      // The browser the click named is later linked elsewhere (its identified_ref changes).
      await asAdmin((client) => client.query(`UPDATE tracking.visitors SET identified_ref = 'form:00000000-0000-4000-8000-000000000001' WHERE identified_ref = $1`, [`click:${clickId}`]));
      const other = browserId();
      await hit({ e: 'pv', a: '1', v: other, m: '1', p: '/again', wmc: clickId }).expect(204);
      const linked = await asAdmin((client) => client.query('SELECT count(*)::int AS n FROM tracking.visitors WHERE contact_id = $1', [contactId]));
      expect(linked.rows[0].n).toBe(1);
      expect((await asAdmin((client) => client.query('SELECT count(*)::int AS n FROM tracking.used_refs WHERE ref = $1', [`click:${clickId}`]))).rows[0].n).toBe(1);
    });

    it('a click older than 30 minutes or of another brand names nobody', async () => {
      const old = await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        await client.query(`UPDATE email.link_clicks SET clicked_at = now() - interval '2 hours' WHERE id = $1`, [clickId]);
        const row = (await client.query<{ message_id: string; link_id: string }>('SELECT message_id, link_id FROM email.link_clicks WHERE id = $1', [clickId])).rows[0]!;
        return (await client.query<{ id: string }>(`INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at) VALUES ($1, $2, $3, now() - interval '31 minutes') RETURNING id`, [sendId, row.message_id, row.link_id])).rows[0]!.id;
      });
      const fresh = browserId();
      await hit({ e: 'pv', a: '1', v: fresh, m: '1', wmc: old }).expect(204);
      const linked = await asAdmin((client) => client.query('SELECT count(*)::int AS n FROM tracking.visitors WHERE contact_id = $1', [contactId]));
      expect(linked.rows[0].n).toBe(1);
    });

    it('a form answer of the brand gives a receipt; handed in with marketing consent it names the visitor', async () => {
      const made = (await owner.post('/v1/forms').send({ brandId: brand, name: `Track form ${tag}` }).expect(201)).body;
      forms.push(made.id);
      const definition = structuredClone(made.draft);
      definition.spam.minSeconds = 0;
      await owner.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
      const form = (await owner.post(`/v1/forms/${made.id}/publish`).expect(200)).body;
      const page = (await request(app.getHttpServer()).get(`/v1/public/forms/${form.publicKey}`).expect(200)).body;
      const email = `ravi.${tag}@track.example`;
      emails.push(email);
      const sent = (await request(app.getHttpServer()).post(`/v1/public/forms/${form.publicKey}/submit`).set('Origin', ORIGIN).send({ token: page.token, language: 'en', answers: { name: 'Ravi Form', email } }).expect(201)).body;
      expect(sent.receipt).toMatch(/^fr1\./);
      const formVisitor = browserId();
      await hit({ e: 'pv', a: '1', v: formVisitor, p: '/contact' }).expect(204);
      await hit({ e: 'id', a: '1', v: formVisitor, m: '1', fr: `${sent.receipt.slice(0, -2)}xx` }).expect(204);
      await hit({ e: 'id', a: '1', v: formVisitor, fr: sent.receipt }).expect(204);
      const none = await asAdmin((client) => client.query(`SELECT v.contact_id FROM tracking.visitors v JOIN contacts.contacts c ON c.id = v.contact_id WHERE c.email = $1`, [email]));
      expect(none.rows).toEqual([]);
      await hit({ e: 'id', a: '1', v: formVisitor, m: '1', fr: sent.receipt }).expect(204);
      const linked = await asAdmin((client) => client.query(`SELECT v.identified_via FROM tracking.visitors v JOIN contacts.contacts c ON c.id = v.contact_id WHERE c.email = $1`, [email]));
      expect(linked.rows).toEqual([{ identified_via: 'form' }]);
    });
  });

  describe('M11-02 the consent banner', () => {
    it('starts from the country pack (India: EN and HI); only notices:manage changes it; words change the version, on/off does not', async () => {
      const first = (await viewer.get(`/v1/tracking/banners/${brand}`).expect(200)).body;
      expect(first.banner).toMatchObject({ saved: false, status: 'off', languages: ['en', 'hi'], defaultLanguage: 'en' });
      expect(first.banner.texts.hi.rejectAll).toBe('सभी अस्वीकार करें');
      expect(first.colours.primary).toMatch(/^#/);
      expect(first.canEdit).toBe(false);
      const body = { status: 'on', languages: ['en', 'hi'], defaultLanguage: 'en', texts: first.banner.texts, policyUrl: `https://${host}/privacy`, position: 'bottom' };
      await marketer.put(`/v1/tracking/banners/${brand}`).send(body).expect(403);
      await agency.put(`/v1/tracking/banners/${brand}`).send(body).expect(403);
      const missing = (await owner.put(`/v1/tracking/banners/${brand}`).send({ ...body, texts: { en: { ...body.texts.en, rejectAll: '' }, hi: body.texts.hi } }).expect(400)).body;
      expect(missing.error.fields).toEqual([{ field: 'texts.en.rejectAll', code: 'field_required', message: expect.any(String) }]);
      await owner.put(`/v1/tracking/banners/${brand}`).send({ ...body, policyUrl: 'javascript:alert(1)' }).expect(400);
      const saved = (await manager.put(`/v1/tracking/banners/${brand}`).send(body).expect(200)).body;
      expect(saved.banner).toMatchObject({ saved: true, status: 'on', version: 1 });
      const off = (await owner.put(`/v1/tracking/banners/${brand}`).send({ ...body, status: 'off' }).expect(200)).body;
      expect(off.banner.version).toBe(1);
      const reworded = (await owner.put(`/v1/tracking/banners/${brand}`).send({ ...body, texts: { ...body.texts, en: { ...body.texts.en, title: 'Cookies on this site' } } }).expect(200)).body;
      expect(reworded.banner).toMatchObject({ version: 2, status: 'on' });
      const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'consent_banner' AND record_label = $1 ORDER BY occurred_at, seq`, [`Lotus Track ${tag}`]));
      expect(audit.rows.map((row) => row.action)).toEqual(['create', 'update', 'update']);
    });

    it('the site script gets the banner (in the brand kit colours) and the tracking rules', async () => {
      const config = (await request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/script`).expect(200)).body;
      expect(config.banner).toMatchObject({ version: 2, languages: ['en', 'hi'], position: 'bottom', policyUrl: `https://${host}/privacy` });
      expect(config.banner.texts.en.title).toBe('Cookies on this site');
      expect(config.tracking).toMatchObject({ anonymousCount: true });
      expect(config.tracking.props).toContain('item_id');
    });

    it('each choice is kept as a proof; a known visitor\'s choice goes to the consent ledger (given, then withdrawn)', async () => {
      const ref = browserId();
      const visitorRaw = browserId();
      const consent = (query: Record<string, string>, status = 204) => request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/consent`).query(query).set('Origin', `https://${host}`).expect(status);
      await consent({ c: ref, x: 'r', bv: '2', l: 'en' });
      // Not kept (a newer version than the banner's, a bad reference): 202, so the script keeps waiting.
      await consent({ c: ref, x: 'a', bv: '3', l: 'en' }, 202);
      await consent({ c: 'short', x: 'a', bv: '2', l: 'en' }, 202);
      const proofs = await asAdmin((client) => client.query('SELECT action, analytics, marketing, banner_version, proof_hash, contact_id FROM tracking.consent_proofs WHERE consent_ref = $1', [ref]));
      expect(proofs.rows).toEqual([{ action: 'reject_all', analytics: false, marketing: false, banner_version: 2, proof_hash: expect.stringMatching(/^[0-9a-f]{64}$/), contact_id: null }]);
      // A known visitor (linked through a fresh email click) accepts everything, then withdraws.
      const fresh = await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        const row = (await client.query<{ message_id: string; link_id: string }>('SELECT message_id, link_id FROM email.link_clicks WHERE send_id = $1 LIMIT 1', [sendId])).rows[0]!;
        return (await client.query<{ id: string }>(`INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at) VALUES ($1, $2, $3, now()) RETURNING id`, [sendId, row.message_id, row.link_id])).rows[0]!.id;
      });
      await consent({ c: ref, x: 'a', bv: '2', l: 'hi', v: visitorRaw });
      await hit({ e: 'pv', a: '1', v: visitorRaw, m: '1', wmc: fresh }).expect(204);
      const ledger = async () => (await asAdmin((client) => client.query(`SELECT purpose, status, source, proof FROM contacts.consent_records WHERE contact_id = $1 AND purpose LIKE 'site_%' ORDER BY seq`, [contactId]))).rows;
      expect((await ledger()).map((row) => `${row.purpose}:${row.status}:${row.source}`)).toEqual(['site_analytics:given:cookie_banner', 'site_marketing:given:cookie_banner']);
      expect((await ledger())[0].proof).toContain('version 2');
      await consent({ c: ref, x: 'w', bv: '2', l: 'hi' });
      expect((await ledger()).map((row) => `${row.purpose}:${row.status}`)).toEqual(['site_analytics:given', 'site_marketing:given', 'site_analytics:withdrawn', 'site_marketing:withdrawn']);
      const numbers = (await owner.get(`/v1/tracking/banners/${brand}`).expect(200)).body.choices30;
      expect(numbers).toEqual({ acceptAll: 1, rejectAll: 1, custom: 0, withdraw: 1 });
    });

    it('choices from another site are not kept; limits are per browser and per site, and a choice over a limit is answered 429 (never silently dropped) (MF2)', async () => {
      const proofs = async (ref: string) => (await asAdmin((client) => client.query('SELECT count(*)::int AS n FROM tracking.consent_proofs WHERE consent_ref = $1', [ref]))).rows[0].n as number;
      const call = (ref: string, origin: string) => request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/consent`).query({ c: ref, x: 'r', bv: '2', l: 'en' }).set('Origin', origin);
      const evil = browserId();
      for (let i = 0; i < 3; i += 1) await call(evil, 'https://evil.example').expect(202);
      expect(await proofs(evil)).toBe(0);
      // One browser: at most 10 choices in 10 minutes; the 11th is 429 and not kept.
      const busy = browserId();
      for (let i = 0; i < 10; i += 1) await call(busy, `https://${host}`).expect(204);
      await call(busy, `https://${host}`).expect(429);
      expect(await proofs(busy)).toBe(10);
      // That browser's limit does not touch anyone else's.
      const genuine = browserId();
      await call(genuine, `https://${host}`).expect(204);
      expect(await proofs(genuine)).toBe(1);
      // Another site's full window does not touch this site; this site's own full window: 429.
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ('v1:site-consent:site:00000000-0000-4000-8000-000000000999', 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now()]));
      await call(browserId(), `https://${host}`).expect(204);
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($2, 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now(), `v1:site-consent:site:${siteId}`]));
      const late = browserId();
      await call(late, `https://${host}`).expect(429);
      expect(await proofs(late)).toBe(0);
      await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:site-consent:%'`));
    });

    it('only the order of the languages changed: the version stays (CW12)', async () => {
      const current = (await owner.get(`/v1/tracking/banners/${brand}`).expect(200)).body.banner;
      const saved = (await owner.put(`/v1/tracking/banners/${brand}`).send({ status: current.status, languages: [...current.languages].reverse(), defaultLanguage: current.defaultLanguage, texts: current.texts, policyUrl: current.policyUrl, position: current.position }).expect(200)).body.banner;
      expect(saved.languages).toEqual([...current.languages].reverse());
      expect(saved.version).toBe(current.version);
    });
  });

  describe('M11-01 merged contacts (CW2)', () => {
    it('merging moves the website visitors to the surviving contact', async () => {
      const make = async (name: string) => {
        const email = `${name}.${tag}@track.example`;
        emails.push(email);
        return (await owner.post('/v1/contacts').send({ firstName: name, email, brandIds: [brand] }).expect(201)).body.id as string;
      };
      const survivor = await make('keep');
      const merged = await make('gone');
      await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        await client.query(`INSERT INTO tracking.visitors (site_id, visitor_hash, contact_id, identified_via) VALUES ($1, $2, $3, 'form')`, [siteId, 'c'.repeat(64), merged]);
      });
      await owner.post('/v1/contacts/merge').send({ survivorId: survivor, mergedId: merged }).expect((response) => expect(response.status).toBeLessThan(300));
      const rows = await asAdmin((client) => client.query('SELECT contact_id FROM tracking.visitors WHERE site_id = $1 AND visitor_hash = $2', [siteId, 'c'.repeat(64)]));
      expect(rows.rows).toEqual([{ contact_id: survivor }]);
    });
  });

  describe('M11-01 retention and erasure', () => {
    it('visit data older than the pack\'s retention days is deleted; erasing the contact deletes their visits and unlinks their proofs', async () => {
      const visitor = browserId();
      await hit({ e: 'pv', a: '1', v: visitor, p: '/old' }).expect(204);
      await asAdmin((client) => client.query(`UPDATE tracking.events SET occurred_at = now() - interval '200 days' WHERE site_id = $1 AND path = '/old'`, [siteId]));
      // A visitor last seen before the retention days goes even with a consent proof (CW3); the proof stays.
      const oldVisitor = browserId();
      const oldRef = browserId();
      await request(app.getHttpServer()).get(`/v1/public/sites/${siteKey}/consent`).query({ c: oldRef, x: 'a', bv: '2', l: 'en', v: oldVisitor }).set('Origin', `https://${host}`).expect(204);
      await asAdmin((client) => client.query(`UPDATE tracking.visitors SET last_seen_at = now() - interval '200 days' WHERE id = (SELECT visitor_id FROM tracking.consent_proofs WHERE consent_ref = $1)`, [oldRef]));
      const purged = await app.get(SiteTrackingService).purgeCompany(LOTUS_ID);
      expect(purged.events).toBeGreaterThanOrEqual(1);
      expect(purged.visitors).toBeGreaterThanOrEqual(1);
      expect((await asAdmin((client) => client.query('SELECT visitor_id FROM tracking.consent_proofs WHERE consent_ref = $1', [oldRef]))).rows).toEqual([{ visitor_id: null }]);
      expect((await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM tracking.events WHERE site_id = $1 AND path = '/old'`, [siteId]))).rows[0].n).toBe(0);

      const created = (await owner.post('/v1/privacy/requests').send({ contactId, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
      const done = (await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'ERASE' }).expect(200)).body;
      expect(done.request.contact.erased).toBe(true);
      const left = await asAdmin((client) =>
        client.query(
          `SELECT (SELECT count(*) FROM tracking.visitors WHERE contact_id = $1)::int AS visitors, (SELECT count(*) FROM tracking.consent_proofs WHERE contact_id = $1)::int AS proofs,
                  (SELECT count(*) FROM tracking.consent_proofs WHERE site_id = $2)::int AS kept`,
          [contactId, siteId],
        ),
      );
      expect(left.rows[0]).toMatchObject({ visitors: 0, proofs: 0 });
      expect(left.rows[0].kept).toBeGreaterThan(0);
    });
  });

  describe('M11-03 UTM rules and short links', () => {
    let link: { id: string; code: string; shortUrl: string; targetUrl: string };

    it('UTM rules: everyone with campaigns:view reads; only company:edit changes; lower case only', async () => {
      const rules = (await viewer.get('/v1/tracking/utm-rules').expect(200)).body;
      expect(rules).toMatchObject({ saved: false, separator: '-', canEdit: false });
      expect(rules.sources).toContain('email');
      await marketer.put('/v1/tracking/utm-rules').send({ sources: ['email'], mediums: ['email'], separator: '-' }).expect(403);
      const bad = (await owner.put('/v1/tracking/utm-rules').send({ sources: ['Email'], mediums: ['email'], separator: '-' }).expect(400)).body;
      expect(bad.error.fields[0]).toMatchObject({ field: 'sources.0', code: 'utm_value_invalid' });
      const saved = (await owner.put('/v1/tracking/utm-rules').send({ sources: [...rules.sources, 'partner-site'], mediums: rules.mediums, separator: '-' }).expect(200)).body;
      expect(saved.sources).toContain('partner-site');
    });

    it('check a typed UTM: upper case, spaces, not-allowed values with the closest allowed one, separators', async () => {
      const checked = (await viewer.post('/v1/tracking/utm/check').send({ url: `https://${host}/?utm_source=Emial&utm_medium=e mail&utm_campaign=diwali_2026` }).expect(200)).body;
      expect(checked.issues).toEqual(
        expect.arrayContaining([
          { field: 'utm_source', kind: 'uppercase', value: 'Emial', suggestion: 'emial' },
          { field: 'utm_source', kind: 'not_allowed', value: 'Emial', suggestion: 'email' },
          { field: 'utm_medium', kind: 'spaces', value: 'e mail', suggestion: 'e-mail' },
          { field: 'utm_campaign', kind: 'separator', value: 'diwali_2026', suggestion: 'diwali-2026' },
        ]),
      );
    });

    it('make a short link from a campaign activity: tags checked, the brand domain passes, an outside domain needs "use anyway" (audited), never javascript:', async () => {
      await viewer.post('/v1/tracking/links').send({ brandId: brand }).expect(403);
      const base = { brandId: brand, name: 'Diwali poster', destination: `https://${host}/diwali`, utm: { source: 'qr', medium: 'print', campaign: 'diwali-2026', content: 'poster' } };
      const unsafe = (await owner.post('/v1/tracking/links').send({ ...base, destination: 'javascript:alert(1)' }).expect(400)).body;
      expect(unsafe.error.fields).toContainEqual({ field: 'destination', code: 'link_url_unsafe', message: expect.any(String) });
      const notAllowed = (await owner.post('/v1/tracking/links').send({ ...base, utm: { ...base.utm, source: 'qrcode' } }).expect(400)).body;
      expect(notAllowed.error.fields).toContainEqual({ field: 'utm.source', code: 'utm_value_not_allowed', message: expect.any(String) });
      const outside = (await owner.post('/v1/tracking/links').send({ ...base, destination: 'https://shop.partner.example/x' }).expect(400)).body;
      expect(outside.error.fields).toContainEqual({ field: 'destination', code: 'link_other_domain', message: expect.any(String) });
      const accepted = (await marketer.post('/v1/tracking/links').send({ ...base, name: 'Partner', destination: 'https://shop.partner.example/x', otherDomainOk: true }).expect(201)).body;
      expect(accepted.domainCheck).toBe('other');
      const audit = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'tracked_link' AND record_id = $1`, [accepted.id]));
      expect(audit.rows[0].after).toMatchObject({ outsideBrandDomainsAccepted: true, domainCheck: 'other' });
      link = (await marketer.post('/v1/tracking/links').send(base).expect(201)).body;
      expect(link).toMatchObject({ domainCheck: 'brand', status: 'active', clicks: 0 });
      expect(link.shortUrl).toBe(`${ORIGIN}/l/${link.code}`);
      expect(link.targetUrl).toBe(`https://${host}/diwali?utm_source=qr&utm_medium=print&utm_campaign=diwali-2026&utm_content=poster&wl=${link.code}`);
      const full = (await viewer.get(`/v1/tracking/links/${link.id}`).expect(200)).body;
      expect(full.qrSvg).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"/);
      expect(full.qrSvg).toContain('Diwali poster');
      await agency.get(`/v1/tracking/links/${link.id}`).expect(404);
      await desert.get(`/v1/tracking/links/${link.id}`).expect(404);
    });

    it('the short address counts clicks (not bots), passes the UTM tags on, and the visit it brings is credited to the link', async () => {
      const go = (agent = BROWSER) => request(app.getHttpServer()).get(`/v1/public/links/${link.code}`).set('User-Agent', agent);
      const answer = (await go().expect(200)).body;
      expect(answer.url).toBe(link.targetUrl);
      await go('Slackbot-LinkExpanding 1.0').expect(200);
      await request(app.getHttpServer()).get('/v1/public/links/nope!!!').expect(404);
      // A HEAD request (count=0) is not a click (CW9).
      await request(app.getHttpServer()).get(`/v1/public/links/${link.code}`).query({ count: '0' }).set('User-Agent', BROWSER).expect(200);
      // Another link's (or company's) full window does not stop this link's clicks (MF2).
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ('v1:link-click:link:00000000-0000-4000-8000-000000000999', 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now()]));
      await go().expect(200);
      const listed = (await viewer.get('/v1/tracking/links').query({ brandId: brand }).expect(200)).body;
      expect(listed.items.find((item: { id: string }) => item.id === link.id).clicks).toBe(2);
      // This link's own full window: the click still opens the page, but is not counted.
      await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($2, 999999, $1) ON CONFLICT (key) DO UPDATE SET count = 999999, last_request = $1`, [Date.now(), `v1:link-click:link:${link.id}`]));
      await go().expect(200);
      expect((await viewer.get(`/v1/tracking/links/${link.id}`).expect(200)).body.clicks).toBe(2);
      await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:link-click:%'`));
      // The page it opens: the script sends wl=<code>; the stored view names the link.
      const visitor = browserId();
      await hit({ e: 'pv', a: '1', v: visitor, p: '/diwali', wl: link.code, us: 'qr', um: 'print', uc: 'diwali-2026' }).expect(204);
      const stored = await asAdmin((client) => client.query('SELECT link_id FROM tracking.events WHERE site_id = $1 AND link_id IS NOT NULL', [siteId]));
      expect(stored.rows).toEqual([{ link_id: link.id }]);
    });

    it('an end date stops the link (410); archived links are not found; bulk makes many at once, all checked first', async () => {
      await viewer.put(`/v1/tracking/links/${link.id}`).send({ expiresAt: null }).expect(403);
      await owner.put(`/v1/tracking/links/${link.id}`).send({ expiresAt: new Date(Date.now() - 60_000).toISOString() }).expect(200);
      expect((await request(app.getHttpServer()).get(`/v1/public/links/${link.code}`).expect(410)).body.error.code).toBe('link_expired');
      await owner.put(`/v1/tracking/links/${link.id}`).send({ expiresAt: null, status: 'archived' }).expect(200);
      await request(app.getHttpServer()).get(`/v1/public/links/${link.code}`).expect(404);

      const items = [
        { name: 'WhatsApp', utm: { source: 'whatsapp', medium: 'messaging', campaign: 'diwali-2026' } },
        { name: 'SMS', utm: { source: 'sms', medium: 'sms', campaign: 'diwali-2026' } },
      ];
      const wrong = (await owner.post('/v1/tracking/links/bulk').send({ brandId: brand, destination: `https://${host}/diwali`, items: [...items, { name: 'Bad', utm: { source: 'Fax', medium: 'sms', campaign: 'x' } }] }).expect(400)).body;
      expect(wrong.error.fields).toContainEqual({ field: 'items.2.utm.source', code: 'utm_value_invalid', message: expect.any(String) });
      const made = (await marketer.post('/v1/tracking/links/bulk').send({ brandId: brand, destination: `https://${host}/diwali`, items }).expect(201)).body;
      expect(made.created).toBe(2);
      expect(made.items.map((item: { name: string }) => item.name).sort()).toEqual(['SMS', 'WhatsApp']);
      await owner.post('/v1/tracking/links/bulk').send({ brandId: brand, items: Array.from({ length: 101 }, () => items[0]) }).expect(400);
      // A bad shared end date is a 400 on expiresAt, not a crash (CW6).
      const badDate = (await owner.post('/v1/tracking/links/bulk').send({ brandId: brand, destination: `https://${host}/diwali`, expiresAt: 'not-a-date', items }).expect(400)).body;
      expect(badDate.error.fields).toContainEqual({ field: 'expiresAt', code: 'field_invalid', message: expect.any(String) });
    });

    it('an end date typed as a day ends at midnight in the company\'s time zone (India: 23:59:59 IST) (CW7)', async () => {
      const made = (await owner.post('/v1/tracking/links').send({ brandId: brand, name: 'Ends on a day', destination: `https://${host}/x`, utm: { source: 'qr', medium: 'print', campaign: 'diwali-2026' }, expiresAt: '2027-01-04' }).expect(201)).body;
      expect(made.expiresAt).toBe('2027-01-04T18:29:59.000Z');
      const changed = (await owner.put(`/v1/tracking/links/${made.id}`).send({ expiresAt: '2027-02-01' }).expect(200)).body;
      expect(changed.expiresAt).toBe('2027-02-01T18:29:59.000Z');
      const bulk = (await owner.post('/v1/tracking/links/bulk').send({ brandId: brand, destination: `https://${host}/x`, expiresAt: '2027-01-04', items: [{ name: 'Bulk day', utm: { source: 'sms', medium: 'sms', campaign: 'diwali-2026' } }] }).expect(201)).body;
      expect(bulk.items[0].expiresAt).toBe('2027-01-04T18:29:59.000Z');
    });

    it('Agency may only use campaigns of its own brands, not campaigns with no brand (CW8)', async () => {
      const lotusHome = (await agency.get('/v1/tracking/links/options').expect(200)).body.brands[0].id as string;
      const noBrand = (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 AND brand_id IS NULL AND status <> 'archived' LIMIT 1`, [LOTUS_ID]))).rows[0]?.id;
      expect(noBrand).toBeDefined();
      const refused = (await agency.post('/v1/tracking/links').send({ brandId: lotusHome, name: 'Agency try', destination: 'https://shop.partner.example/x', otherDomainOk: true, campaignId: noBrand, utm: { source: 'qr', medium: 'print', campaign: 'x' } }).expect(400)).body;
      expect(refused.error.fields).toContainEqual({ field: 'campaignId', code: 'invalid_choice', message: expect.any(String) });
    });
  });
});
