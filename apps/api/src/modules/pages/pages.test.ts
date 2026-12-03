// M08-02 / M08-03: landing pages, custom domains and pop-ups through the API — roles and brand scope,
// draft → publish (immutable versions) → unpublish → restore (a new version), the public address and
// its view count, form answers sent from a page or pop-up (source "landing page", conversion, a page
// visit on the timeline), custom domains (records, Check now against the mock zone, the mock
// certificate, serving by Host, one owner per domain), pop-ups (checks, on/off, script settings,
// frame, hits, A/B winner, dates) and the public picture addresses.
// Works on Lotus Kids (the samples use Lotus Home and Desert Bloom, which are only read); every row
// this file makes is removed or archived afterwards.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_PAGES } from '../../../scripts/seed-pages.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const LIMIT_KEYS = `key LIKE 'v1:form-%' OR key LIKE 'v1:page-view:%' OR key LIKE 'v1:site-hit:%' OR key LIKE 'v1:popup-view:%'`;

describe('Landing pages and pop-ups (M08-02, M08-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let kids: string;
  let home: string;
  let kidsForm: { id: string; publicKey: string };
  const forms: string[] = [];
  const emails: string[] = [];
  const domains: string[] = [];
  let kidsSiteExisted = true;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kidsSiteExisted = (await asAdmin((client) => client.query('SELECT 1 FROM pages.sites WHERE brand_id = $1', [kids]))).rowCount === 1;
    // A published Lotus Kids form the pages and pop-ups use.
    const made = (await owner.post('/v1/forms').send({ brandId: kids, name: `Page test form ${unique()}` }).expect(201)).body;
    forms.push(made.id);
    const definition = structuredClone(made.draft);
    definition.spam.minSeconds = 0;
    await owner.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    kidsForm = (await owner.post(`/v1/forms/${made.id}/publish`).expect(200)).body;
  }, 60_000);

  beforeEach(async () => {
    await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE ${LIMIT_KEYS}`));
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      const pages = (await client.query<{ id: string }>('SELECT id FROM pages.pages WHERE brand_id = $1', [kids])).rows.map((row) => row.id);
      const popups = (await client.query<{ id: string }>('SELECT id FROM pages.popups WHERE brand_id = $1', [kids])).rows.map((row) => row.id);
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      for (const domain of domains) await client.query(`DELETE FROM email.mock_dns_records WHERE name = $1 OR name LIKE '%.' || $1`, [domain]);
      await client.query('DELETE FROM pages.domains WHERE domain = ANY($1::text[]) OR brand_id = $2', [domains, kids]);
      await client.query('DELETE FROM pages.popup_stats WHERE popup_id = ANY($1::uuid[])', [popups]);
      await client.query('DELETE FROM pages.popups WHERE id = ANY($1::uuid[])', [popups]);
      await client.query('DELETE FROM pages.page_stats WHERE page_id = ANY($1::uuid[])', [pages]);
      await client.query('DELETE FROM pages.versions WHERE page_id = ANY($1::uuid[])', [pages]);
      await client.query('DELETE FROM pages.pages WHERE id = ANY($1::uuid[])', [pages]);
      if (!kidsSiteExisted) {
        await client.query('DELETE FROM pages.site_stats WHERE site_id IN (SELECT id FROM pages.sites WHERE brand_id = $1)', [kids]);
        await client.query('DELETE FROM pages.sites WHERE brand_id = $1', [kids]);
      }
      await client.query('DELETE FROM forms.submissions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM pipeline.records WHERE form_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[])', [forms, made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM forms.versions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM forms.forms WHERE id = ANY($1::uuid[])', [forms]);
      // The timeline and consent ledger cannot be deleted: the contacts this file made are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
      await client.query(`DELETE FROM identity.rate_limits WHERE ${LIMIT_KEYS}`);
    });
    await app.close();
  }, 60_000);

  const publicApi = () => request(app.getHttpServer());

  const formBlock = () => ({ id: 'form', type: 'form', formId: kidsForm.id, heading: 'Book a party' });
  const pageDocument = (heading: string, extra: Record<string, unknown>[] = []) => ({
    seo: { title: heading, description: 'Kids parties' },
    blocks: [{ id: 'hero', type: 'hero', heading, text: 'Fun for everyone', buttonLabel: 'Book', buttonUrl: '#form' }, ...extra, { type: 'footer' }],
  });

  async function newPage(name = `Party ${unique()}`, agent = owner) {
    return (await agent.post('/v1/pages').send({ brandId: kids, name, language: 'en', template: 'blank' }).expect(201)).body as { id: string; slug: string; publicKey?: string; site: { slug: string; siteKey: string }; draft: unknown };
  }

  /** Loads the form (for its start token) and sends the answers with the page or pop-up it came from. */
  async function submitVia(formKey: string, via: string) {
    const email = `party.${unique()}@example.in`;
    emails.push(email);
    const page = (await publicApi().get(`/v1/public/forms/${formKey}`).expect(200)).body;
    const sent = await publicApi()
      .post(`/v1/public/forms/${formKey}/submit`)
      .set('Origin', ORIGIN)
      .send({ token: page.token, language: 'en', answers: { name: 'Meera Shah', email }, tracking: { via } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const contact = (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, email]))).rows[0]!;
    const lead = (await asAdmin((client) => client.query<{ source: string; title: string }>(`SELECT source, title FROM pipeline.records WHERE contact_id = $1 AND kind = 'lead'`, [contact.id]))).rows[0]!;
    const events = (await asAdmin((client) => client.query<{ type: string; source: string; summary: Record<string, unknown> }>(`SELECT type, source, summary FROM contacts.events WHERE contact_id = $1 ORDER BY seq`, [contact.id]))).rows;
    return { contactId: contact.id, lead, events };
  }

  const pageStats = async (pageId: string) =>
    (await asAdmin((client) => client.query<{ views: string; conversions: string }>('SELECT coalesce(sum(views), 0) AS views, coalesce(sum(conversions), 0) AS conversions FROM pages.page_stats WHERE page_id = $1', [pageId]))).rows[0]!;
  const popupStats = async (popupId: string) =>
    (await asAdmin((client) => client.query<{ variant: string; views: number; conversions: number }>('SELECT variant, sum(views)::int AS views, sum(conversions)::int AS conversions FROM pages.popup_stats WHERE popup_id = $1 GROUP BY variant ORDER BY variant', [popupId]))).rows;

  it('roles and scope: Viewer reads only, Agency sees only its brands, another company sees nothing', async () => {
    await viewer.post('/v1/pages').send({ brandId: kids, name: 'No', language: 'en' }).expect(403);
    await agency.post('/v1/pages').send({ brandId: kids, name: 'No', language: 'en' }).expect(400);
    const page = await newPage(`Scope ${unique()}`, marketer);
    expect((await viewer.get('/v1/pages').expect(200)).body.items.some((item: { id: string }) => item.id === page.id)).toBe(true);
    await viewer.put(`/v1/pages/${page.id}`).send({ name: 'x' }).expect(403);
    await viewer.post(`/v1/pages/${page.id}/publish`).expect(403);
    await viewer.post(`/v1/pages/${page.id}/preview`).send({}).expect(200);
    await agency.get(`/v1/pages/${page.id}`).expect(404);
    expect((await agency.get('/v1/pages').expect(200)).body.items.some((item: { id: string }) => item.id === page.id)).toBe(false);
    expect((await agency.get('/v1/pages').expect(200)).body.items.some((item: { id: string }) => item.id === SEED_PAGES.lotusPage)).toBe(true);
    await desert.get(`/v1/pages/${page.id}`).expect(404);
    await desert.get(`/v1/popups/${SEED_PAGES.lotusPopup}`).expect(404);
    await desert.get(`/v1/pages-domains/${SEED_PAGES.lotusDomain}`).expect(404);
    const options = (await agency.get('/v1/pages/options').expect(200)).body;
    expect(options.brands.map((brand: { id: string }) => brand.id)).toEqual([home]);
    await owner.post(`/v1/pages/${page.id}/archive`).expect(200);
  });

  it('builder: templates, draft saving, only safe content, previews without scripts', async () => {
    const made = (await owner.post('/v1/pages').send({ brandId: kids, name: 'Summer camp', language: 'en', template: 'lead_magnet', formId: kidsForm.id }).expect(201)).body;
    expect(made).toMatchObject({ status: 'draft', liveVersion: null, latestVersion: 0, brand: { id: kids, name: 'Lotus Kids' } });
    expect(made.slug).toMatch(/^summer-camp/);
    expect(made.draft.blocks.some((block: { type: string; formId?: string }) => block.type === 'form' && block.formId === kidsForm.id)).toBe(true);
    expect(made.draft.blocks.at(-1).type).toBe('footer');
    // Another brand's form cannot be used.
    const homeForm = (await owner.get('/v1/pages/options').expect(200)).body.forms.find((form: { brandId: string }) => form.brandId === home);
    if (homeForm) await owner.post('/v1/pages').send({ brandId: kids, name: 'No', formId: homeForm.id }).expect(400);
    // Half-done drafts save; script blocks are dropped; a block a page cannot hold stops the save.
    const saved = (await owner.put(`/v1/pages/${made.id}`).send({ document: { blocks: [{ type: 'button', label: 'Go', url: 'javascript:alert(1)' }, { type: 'script', code: 'x' }] } }).expect(400)).body;
    expect(saved.error.fields).toContainEqual(expect.objectContaining({ field: 'document.blocks.1', code: 'page_blocks_invalid' }));
    await owner.put(`/v1/pages/${made.id}`).send({ document: { blocks: [{ type: 'button', label: 'Go', url: 'javascript:alert(1)' }] } }).expect(200);
    const refused = (await owner.post(`/v1/pages/${made.id}/publish`).expect(400)).body;
    expect(refused.error.fields).toContainEqual(expect.objectContaining({ field: 'document.blocks.0.url', code: 'page_link_invalid' }));
    // The preview: standalone HTML, no scripts, a box where the form goes.
    await owner.put(`/v1/pages/${made.id}`).send({ document: pageDocument('Camp <b>days</b>', [formBlock()]) }).expect(200);
    const preview = (await owner.post(`/v1/pages/${made.id}/preview`).send({}).expect(200)).body;
    expect(preview.problems).toEqual([]);
    expect(preview.html).toContain('Camp &lt;b&gt;days&lt;/b&gt;');
    expect(preview.html).not.toContain('<script');
    expect(preview.html).toContain('wp-form-placeholder');
    // Slugs: invalid and taken ones are refused.
    const other = await newPage('Summer camp');
    expect(other.slug).not.toBe(made.slug);
    expect((await owner.put(`/v1/pages/${other.id}`).send({ slug: 'Bad Slug!' }).expect(400)).body.error.fields[0].code).toBe('page_slug_invalid');
    expect((await owner.put(`/v1/pages/${other.id}`).send({ slug: made.slug }).expect(400)).body.error.fields[0].code).toBe('page_slug_taken');
    // An Arabic page is right to left.
    const arabic = (await owner.post('/v1/pages').send({ brandId: kids, name: 'حفلات', language: 'ar', template: 'offer' }).expect(201)).body;
    expect((await owner.post(`/v1/pages/${arabic.id}/preview`).send({}).expect(200)).body.html).toContain('<html lang="ar" dir="rtl">');
  });

  it('publish makes immutable versions; the public address serves the live one and counts views; unpublish and restore', async () => {
    const page = await newPage();
    await owner.put(`/v1/pages/${page.id}`).send({ document: pageDocument('Version one', [formBlock()]) }).expect(200);
    const first = (await owner.post(`/v1/pages/${page.id}/publish`).expect(200)).body;
    expect(first).toMatchObject({ status: 'published', liveVersion: 1, latestVersion: 1, draftChanged: false });
    expect(first.url).toContain(`/p/${first.site.slug}/${first.slug}`);
    const address = `/v1/public/pages/${first.site.slug}/${first.slug}`;
    const served = (await publicApi().get(`${address}?count=1`).expect(200)).body;
    expect(served.html).toContain('Version one');
    expect(served.html).toContain(`via=${encodeURIComponent((await asAdmin((client) => client.query<{ public_key: string }>('SELECT public_key FROM pages.pages WHERE id = $1', [page.id]))).rows[0]!.public_key)}`);
    expect(served.csp).toContain("script-src 'self'");
    expect(served.csp).toContain("frame-ancestors 'none'");
    expect(served.csp).not.toContain('unsafe-inline');
    // Bots and uncounted requests do not count; a person's visit does.
    await publicApi().get(`${address}?count=1`).set('User-Agent', 'Googlebot/2.1').expect(200);
    await publicApi().get(address).expect(200);
    expect(Number((await pageStats(page.id)).views)).toBe(1);

    // A changed draft does not change the live page until published again.
    await owner.put(`/v1/pages/${page.id}`).send({ document: pageDocument('Version two', [formBlock()]) }).expect(200);
    expect((await owner.get(`/v1/pages/${page.id}`).expect(200)).body.draftChanged).toBe(true);
    expect((await publicApi().get(address).expect(200)).body.html).toContain('Version one');
    const second = (await owner.post(`/v1/pages/${page.id}/publish`).expect(200)).body;
    expect(second.liveVersion).toBe(2);
    expect((await publicApi().get(address).expect(200)).body.html).toContain('Version two');
    expect((await owner.get(`/v1/pages/${page.id}/versions/1`).expect(200)).body.html).toContain('Version one');

    // Unpublish: the address answers "not found"; versions stay.
    const off = (await owner.post(`/v1/pages/${page.id}/unpublish`).expect(200)).body;
    expect(off.status).toBe('unpublished');
    await publicApi().get(address).expect(404);
    await owner.post(`/v1/pages/${page.id}/unpublish`).expect(409);

    // Restore v1: published as a new version 3 that names where it came from.
    const restored = (await marketer.post(`/v1/pages/${page.id}/restore`).send({ version: 1 }).expect(200)).body;
    expect(restored).toMatchObject({ status: 'published', liveVersion: 3, latestVersion: 3 });
    expect(restored.versions[0]).toMatchObject({ version: 3, restoredFrom: 1, live: true });
    expect(restored.versions.map((version: { version: number }) => version.version)).toEqual([3, 2, 1]);
    expect((await publicApi().get(address).expect(200)).body.html).toContain('Version one');
    await owner.post(`/v1/pages/${page.id}/restore`).send({ version: 9 }).expect(404);

    // Every step is in the audit log.
    const actions = (await asAdmin((client) => client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'landing_page' AND record_id = $1 ORDER BY occurred_at, id`, [page.id]))).rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'update', 'publish', 'restore']));

    // Archive: gone from the list and from the public address.
    await owner.post(`/v1/pages/${page.id}/archive`).expect(200);
    await publicApi().get(address).expect(404);
    await owner.put(`/v1/pages/${page.id}`).send({ name: 'x' }).expect(409);
  }, 60_000);

  it('form answers from a landing page: source landing page, a conversion, a page visit for scoring; other brands\' pages are ignored', async () => {
    const page = await newPage();
    await owner.put(`/v1/pages/${page.id}`).send({ document: pageDocument('Party packs', [formBlock()]) }).expect(200);
    await owner.post(`/v1/pages/${page.id}/publish`).expect(200);
    const key = (await asAdmin((client) => client.query<{ public_key: string }>('SELECT public_key FROM pages.pages WHERE id = $1', [page.id]))).rows[0]!.public_key;
    const answer = await submitVia(kidsForm.publicKey, key);
    expect(answer.lead.source).toBe('landing_page');
    expect(answer.events).toContainEqual(expect.objectContaining({ type: 'page_visit', source: 'landing_page', summary: expect.objectContaining({ version: 1 }) }));
    expect(Number((await pageStats(page.id)).conversions)).toBe(1);
    expect((await owner.get(`/v1/pages/${page.id}`).expect(200)).body.conversions).toBe(1);
    // A Lotus Home page named by a Lotus Kids form is ignored (source stays "form").
    const other = await submitVia(kidsForm.publicKey, SEED_PAGES.lotusPageKey);
    expect(other.lead.source).toBe('form');
    expect(other.events.some((event) => event.type === 'page_visit')).toBe(false);

    // WD-89: a known person's email typed on the page: nothing of theirs changes until the emailed
    // link is confirmed; then the lead comes from the landing page.
    const known = `known.${unique()}@example.in`;
    emails.push(known);
    const contact = (await owner.post('/v1/contacts').send({ firstName: 'Known', email: known, brandIds: [home] }).expect(201)).body;
    const form = (await publicApi().get(`/v1/public/forms/${kidsForm.publicKey}`).expect(200)).body;
    await publicApi().post(`/v1/public/forms/${kidsForm.publicKey}/submit`).set('Origin', ORIGIN).send({ token: form.token, language: 'en', answers: { name: 'Not Known', email: known }, tracking: { via: key } }).expect(201);
    const leadsOf = async () => (await asAdmin((client) => client.query<{ source: string }>(`SELECT source FROM pipeline.records WHERE contact_id = $1`, [contact.id]))).rows;
    expect(await leadsOf()).toEqual([]);
    expect(Number((await pageStats(page.id)).conversions)).toBe(2);
    const token = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(mailer.lastTo(known)!.text)![1]!;
    await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(200);
    expect(await leadsOf()).toEqual([{ source: 'landing_page' }]);
  }, 60_000);

  it('custom domains: records, Check now against the mock zone, the mock certificate, served by Host, one owner per domain', async () => {
    const page = await newPage();
    await owner.put(`/v1/pages/${page.id}`).send({ document: pageDocument('On my domain', [formBlock()]) }).expect(200);
    await owner.post(`/v1/pages/${page.id}/publish`).expect(200);
    const domain = `party-${unique()}.lotus-kids.example`;
    domains.push(domain);
    await viewer.post('/v1/pages-domains').send({ brandId: kids, domain }).expect(403);
    await owner.post('/v1/pages-domains').send({ brandId: kids, domain: 'not a domain' }).expect(400);
    const added = (await owner.post('/v1/pages-domains').send({ brandId: kids, domain: `https://${domain.toUpperCase()}/x`, homePageId: page.id }).expect(201)).body;
    expect(added).toMatchObject({ domain, status: 'pending', homePage: { id: page.id }, ssl: { status: 'none' }, mockDns: true });
    expect(added.records.map((record: { type: string; name: string }) => `${record.type} ${record.name}`)).toEqual([`CNAME ${domain}`, `TXT _whin-verify.${domain}`]);
    // Not verified yet: not served.
    await publicApi().get('/v1/public/sites/by-host').query({ host: domain, path: '/' }).expect(404);
    const pending = (await owner.post(`/v1/pages-domains/${added.id}/check`).expect(200)).body;
    expect(pending.status).toBe('pending');
    expect(pending.records.every((record: { status: string }) => record.status === 'missing')).toBe(true);
    // The records go into the local test zone; Check now verifies and the mock issuer gives a certificate.
    await owner.post(`/v1/pages-domains/${added.id}/mock-dns`).expect(200);
    const verified = (await owner.post(`/v1/pages-domains/${added.id}/check`).expect(200)).body;
    expect(verified).toMatchObject({ status: 'verified', ssl: { status: 'issued', issuer: 'mock' } });
    expect(verified.records.every((record: { status: string }) => record.status === 'verified')).toBe(true);
    const byHost = (await publicApi().get('/v1/public/sites/by-host').query({ host: `${domain}:443`, path: '/' }).expect(200)).body;
    expect(byHost.html).toContain('On my domain');
    expect((await publicApi().get('/v1/public/sites/by-host').query({ host: domain, path: `/${page.slug}` }).expect(200)).body.html).toContain('On my domain');
    await publicApi().get('/v1/public/sites/by-host').query({ host: domain, path: '/nope' }).expect(404);
    // One owner per domain, across companies.
    expect((await owner.post('/v1/pages-domains').send({ brandId: kids, domain }).expect(409)).body.error.code).toBe('page_domain_taken');
    const desertBrand = (await desert.get('/v1/brands').expect(200)).body.items[0].id;
    await desert.post('/v1/pages-domains').send({ brandId: desertBrand, domain: SEED_PAGES.domain }).expect(409);
    // Agency cannot see a Lotus Kids domain.
    await agency.get(`/v1/pages-domains/${added.id}`).expect(404);
    // Archiving the home page leaves the domain without one.
    await owner.post(`/v1/pages/${page.id}/archive`).expect(200);
    expect((await owner.get(`/v1/pages-domains/${added.id}`).expect(200)).body.homePage).toBeNull();
    // Removed: no longer served.
    await owner.delete(`/v1/pages-domains/${added.id}`).expect(200);
    await publicApi().get('/v1/public/sites/by-host').query({ host: domain, path: `/${page.slug}` }).expect(404);
    const actions = (await asAdmin((client) => client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'page_domain' AND record_id = $1`, [added.id]))).rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'check', 'delete']));
  }, 60_000);

  it('the samples: the Diwali page on its path and verified domain, its pop-up in the site script, public pictures', async () => {
    const page = (await publicApi().get('/v1/public/pages/lotus-home/diwali-gift-guide').expect(200)).body;
    expect(page.html).toContain('<html lang="en" dir="ltr">');
    expect((await publicApi().get('/v1/public/sites/by-host').query({ host: SEED_PAGES.domain, path: '/' }).expect(200)).body.html).toBe(page.html);
    await publicApi().get('/v1/public/pages/desert-bloom/ramadan-offers').expect(404);
    const script = (await publicApi().get(`/v1/public/sites/${SEED_PAGES.lotusSiteKey}/script`).expect(200)).body;
    expect(script.consentRequired).toBe(true);
    expect(script.popups).toContainEqual(expect.objectContaining({ id: SEED_PAGES.lotusPopup, trigger: expect.objectContaining({ kind: 'exit' }) }));
    expect(JSON.stringify(script)).not.toMatch(/Diwali exit offer|@/);
    const frame = (await publicApi().get(`/v1/public/popups/${SEED_PAGES.lotusPopup}/a`).expect(200)).body;
    expect(frame.html).toContain('class="wp-popup"');
    expect(frame.csp).toContain('frame-ancestors *');
    // Pictures on pages use unguessable, cacheable public addresses.
    const picture = /\/api\/v1\/public\/assets\/(pa_[A-Za-z0-9_-]+)/.exec(page.html)?.[1];
    expect(picture).toBeTruthy();
    const file = await publicApi().get(`/v1/public/assets/${picture}`).expect(200);
    expect(file.headers['content-type']).toMatch(/^image\//);
    expect(file.headers['cache-control']).toContain('public');
    await publicApi().get('/v1/public/assets/pa_not_a_real_token_000000').expect(404);
  });

  it('pop-ups: checks, on and off, the script settings and frame, hits, A/B results and a winner picked by a person, dates', async () => {
    await viewer.post('/v1/popups').send({ brandId: kids, name: 'No' }).expect(403);
    const made = (await marketer.post('/v1/popups').send({ brandId: kids, name: `Party pop-up ${unique()}`, language: 'en' }).expect(201)).body;
    expect(made).toMatchObject({ status: 'off', ab: false, trigger: 'time', definition: { caps: { frequency: 'session' } } });
    expect(made.script).toContain(`/t/${made.siteKey}.js`);
    const definition = structuredClone(made.definition);
    // Checks: a page-only block, a bad split, end before start.
    const bad = structuredClone(definition);
    bad.variants.a.blocks.push({ type: 'hero', heading: 'No' });
    bad.ab = { enabled: true, split: 5 };
    bad.variants.b = { blocks: [{ type: 'text', text: 'B' }] };
    bad.schedule = { startsAt: '2026-12-10T00:00:00Z', endsAt: '2026-12-01T00:00:00Z' };
    const codes = (await marketer.put(`/v1/popups/${made.id}`).send({ definition: bad }).expect(400)).body.error.fields.map((field: { field: string; code: string }) => `${field.field}:${field.code}`);
    expect(codes).toEqual(expect.arrayContaining(['definition.variants.a.blocks.2:page_block_not_allowed', 'definition.ab.split:popup_split_invalid', 'definition.schedule.endsAt:popup_dates_order']));
    // A/B with a form in both variants, shown on scroll on /party pages, once a day, at most 3 times.
    definition.variants.a.blocks.push(formBlock());
    definition.variants.b = { blocks: [{ type: 'text', text: 'Variant B' }, formBlock()] };
    definition.ab = { enabled: true, split: 50 };
    definition.trigger = { kind: 'scroll', percent: 40 };
    definition.pages = [{ op: 'contains', value: '/party', exclude: false }];
    definition.caps = { frequency: 'day', maxPerVisitor: 3, stopAfterConversion: true };
    const saved = (await marketer.put(`/v1/popups/${made.id}`).send({ definition }).expect(200)).body;
    expect(saved).toMatchObject({ ab: true, trigger: 'scroll', definition: { caps: { frequency: 'day', maxPerVisitor: 3 } } });
    await agency.get(`/v1/popups/${made.id}`).expect(404);
    const preview = (await marketer.post(`/v1/popups/${made.id}/preview`).send({ variant: 'b' }).expect(200)).body;
    expect(preview.html).toContain('Variant B');

    // Off: not in the script, no frame, hits are not counted.
    const siteScript = () => publicApi().get(`/v1/public/sites/${made.siteKey}/script`).expect(200).then((response) => response.body as { popups: { id: string; variants: string[] }[] });
    expect((await siteScript()).popups.some((popup) => popup.id === made.id)).toBe(false);
    await publicApi().get(`/v1/public/popups/${made.id}/a`).expect(404);
    await publicApi().get(`/v1/public/sites/${made.siteKey}/hit`).query({ e: 'pu', p: made.id, v: 'a' }).expect(204);
    expect(await popupStats(made.id)).toEqual([]);

    // On: in the script with both variants; the frame serves each variant; hits count per variant.
    await marketer.post(`/v1/popups/${made.id}/status`).send({ status: 'on' }).expect(200);
    expect((await siteScript()).popups.find((popup) => popup.id === made.id)).toMatchObject({ variants: ['a', 'b'], split: 50, trigger: { kind: 'scroll', percent: 40 } });
    const frameB = (await publicApi().get(`/v1/public/popups/${made.id}/b`).expect(200)).body;
    expect(frameB.html).toContain('Variant B');
    expect(frameB.html).toContain(`via=pu_${made.id}_b`);
    const hit = await publicApi().get(`/v1/public/sites/${made.siteKey}/hit`).query({ e: 'pu', p: made.id, v: 'a' }).expect(204);
    expect(hit.headers['access-control-allow-origin']).toBe('*');
    await publicApi().get(`/v1/public/sites/${made.siteKey}/hit`).query({ e: 'pu', p: made.id, v: 'b' }).expect(204);
    await publicApi().get(`/v1/public/sites/${made.siteKey}/hit`).query({ e: 'pu', p: made.id, v: 'b' }).expect(204);
    // Another site's key cannot count for this pop-up.
    await publicApi().get(`/v1/public/sites/${SEED_PAGES.lotusSiteKey}/hit`).query({ e: 'pu', p: made.id, v: 'a' }).expect(204);
    // A form answer from variant B counts a conversion for B.
    const answer = await submitVia(kidsForm.publicKey, `pu_${made.id}_b`);
    expect(answer.lead.source).toBe('form');
    expect(await popupStats(made.id)).toEqual([
      { variant: 'a', views: 1, conversions: 0 },
      { variant: 'b', views: 2, conversions: 1 },
    ]);
    const results = (await viewer.get(`/v1/popups/${made.id}`).expect(200)).body.results;
    expect(results).toEqual([
      { variant: 'a', views: 1, conversions: 0, rate: '0.0' },
      { variant: 'b', views: 2, conversions: 1, rate: '50.0' },
    ]);

    // A person picks the winner: only that variant is shown from then on.
    await viewer.post(`/v1/popups/${made.id}/winner`).send({ variant: 'b' }).expect(403);
    const won = (await owner.post(`/v1/popups/${made.id}/winner`).send({ variant: 'b' }).expect(200)).body;
    expect(won).toMatchObject({ winner: 'b', winnerBy: expect.any(String) });
    expect((await siteScript()).popups.find((popup) => popup.id === made.id)?.variants).toEqual(['b']);

    // Dates: past its end it is not offered.
    const ended = structuredClone(won.definition);
    ended.schedule = { startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-01-31T00:00:00Z' };
    await owner.put(`/v1/popups/${made.id}`).send({ definition: ended }).expect(200);
    expect((await siteScript()).popups.some((popup) => popup.id === made.id)).toBe(false);

    // Without A/B there is no winner to pick.
    const single = (await owner.post('/v1/popups').send({ brandId: kids, name: `Single ${unique()}` }).expect(201)).body;
    expect((await owner.post(`/v1/popups/${single.id}/winner`).send({ variant: 'a' }).expect(409)).body.error.code).toBe('popup_no_ab');

    // Archived: gone and unchangeable.
    await owner.post(`/v1/popups/${made.id}/status`).send({ status: 'archived' }).expect(200);
    await publicApi().get(`/v1/public/popups/${made.id}/b`).expect(404);
    await owner.put(`/v1/popups/${made.id}`).send({ definition }).expect(409);
    const actions = (await asAdmin((client) => client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'popup' AND record_id = $1`, [made.id]))).rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'update']));
  }, 60_000);

  it('a page view hit from the site script counts for the site; unknown keys are ignored', async () => {
    const before = (await asAdmin((client) => client.query<{ views: number }>('SELECT coalesce(sum(views), 0)::int AS views FROM pages.site_stats WHERE site_id = $1', [SEED_PAGES.lotusSite]))).rows[0]!.views;
    const page = await newPage();
    const site = (await owner.get(`/v1/pages/${page.id}`).expect(200)).body.site.siteKey as string;
    await publicApi().get(`/v1/public/sites/${site}/hit`).query({ e: 'pv' }).expect(204);
    await publicApi().get('/v1/public/sites/st_nobody_has_this_key_00/hit').query({ e: 'pv' }).expect(204);
    await publicApi().get('/v1/public/sites/st_nobody_has_this_key_00/script').expect(404);
    const views = (await asAdmin((client) => client.query<{ views: number }>('SELECT coalesce(sum(views), 0)::int AS views FROM pages.site_stats WHERE site_id = (SELECT id FROM pages.sites WHERE site_key = $1)', [site]))).rows[0]!.views;
    expect(views).toBe(1);
    // The sample site is untouched.
    expect((await asAdmin((client) => client.query<{ views: number }>('SELECT coalesce(sum(views), 0)::int AS views FROM pages.site_stats WHERE site_id = $1', [SEED_PAGES.lotusSite]))).rows[0]!.views).toBe(before);
  });
});
