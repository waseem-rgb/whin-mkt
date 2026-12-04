// M08-07 through the API: lead site connections (IndiaMART, Bayut… all "to confirm with owner"),
// the forwarding address and the secret shown once, the signed public webhook (enquiries and
// forwarded notification emails), "Send test enquiry" with the site's sample email, the "paste an
// email" box (preview, masked for people who may not see contacts, and save), CSV with a saved
// column mapping, once per enquiry id, the lead inbox source and listing, consent only with the
// site's words, the health page, pause, roles, Agency brands and company isolation.
// Works on a brand this file makes; everything it makes is archived or removed afterwards. Phone
// numbers here start +91 97330 (no other test uses them).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { SITES } from './site-lead-sites.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const phone = () => `+9197330${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;

describe('Leads from directory and property sites (M08-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  const connections: string[] = [];
  let indiamart: { id: string; secret: string };

  const deliver = (id: string, secret: string, payload: unknown, signature?: string) => {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(`/v1/public/site-leads/${id}`)
      .set('Content-Type', 'application/json')
      .set('Whinora-Signature', signature ?? signWebhookBody([secret], body))
      .send(body);
  };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Sites ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND $2::uuid = ANY(brand_ids)`, [LOTUS_ID, brand])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.site_lead_log WHERE connection_id = ANY($1::uuid[])', [connections]);
      await client.query('DELETE FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])', [brand, contacts]);
      await client.query('DELETE FROM leads.site_connections WHERE id = ANY($1::uuid[])', [connections]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      // The consent ledger and timeline cannot be deleted: the contacts and the brand are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  }, 60_000);

  it('connect IndiaMART by email: only Owners; the catalogue marks every site "to confirm"; the secret is shown once; the forwarding address is on .example', async () => {
    await marketer.post('/v1/site-leads/connections').send({ brandId: brand, site: 'indiamart', name: 'IM' }).expect(403);
    await viewer.post('/v1/site-leads/connections').send({ brandId: brand, site: 'indiamart', name: 'IM' }).expect(403);
    const bad = await owner.post('/v1/site-leads/connections').send({ brandId: brand, site: 'olx', name: '', method: 'fax' }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['method', 'name', 'site']);
    const made = (await owner.post('/v1/site-leads/connections').send({ brandId: brand, site: 'indiamart', name: 'Lotus Sites on IndiaMART', method: 'email' }).expect(201)).body;
    connections.push(made.id);
    expect(made).toMatchObject({ site: 'indiamart', siteLabel: 'IndiaMART', source: 'site_indiamart', method: 'email', status: 'active', health: 'waiting', received: 0, defaultBasis: 'service_reply_only' });
    expect(made.secret).toMatch(/^whsec_/);
    expect(made.inboundAddress).toMatch(/^lotus-sites-[a-z0-9]+\+indiamart-[0-9a-f]{8}@leads\.whin-mkt\.example$/);
    expect(made.url).toMatch(new RegExp(`/v1/public/site-leads/${made.id}$`));
    indiamart = { id: made.id, secret: made.secret };
    const listed = (await viewer.get('/v1/site-leads/connections').expect(200)).body;
    expect(JSON.stringify(listed)).not.toContain(made.secret);
    expect(listed.canEdit).toBe(false);
    expect(listed.sites.map((site: { code: string }) => site.code)).toEqual(['indiamart', 'justdial', 'sulekha', 'acres99', 'magicbricks', 'housing', 'bayut', 'propertyfinder', 'dubizzle', 'other']);
    expect(listed.sites.every((site: { status: string }) => site.status === 'to_confirm')).toBe(true);
  });

  it('"Send test enquiry": the site\'s sample email goes through the signed address; the lead lands in the inbox as IndiaMART with the product, service reply only', async () => {
    const result = (await owner.post(`/v1/site-leads/connections/${indiamart.id}/test`).expect(200)).body;
    expect(result).toMatchObject({ received: 1, created: 1, errors: 0 });
    const lead = await asAdmin(async (client) => (await client.query(`SELECT r.id, r.source, r.title, r.consent_basis, r.ad, r.details, c.company_name, c.city FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.brand_id = $1 AND r.external_ref = $2`, [brand, `indiamart:${result.enquiryId}`])).rows[0]);
    expect(lead).toMatchObject({ source: 'site_indiamart', title: 'IndiaMART: Teak Wood Sofa Set', consent_basis: 'service_reply_only', company_name: 'Kumar Interiors', city: 'Pune' });
    expect(lead.ad).toMatchObject({ kind: 'site', site: 'indiamart', siteName: 'IndiaMART', listing: 'Teak Wood Sofa Set' });
    expect(lead.details).toMatchObject({ budget: 'Rs. 60,000 to 80,000', urgency: 'Within 2 weeks' });
    const inbox = (await owner.get('/v1/leads').query({ source: 'site_indiamart' }).expect(200)).body;
    expect(inbox.items.some((item: { id: string }) => item.id === lead.id)).toBe(true);
    await marketer.post(`/v1/site-leads/connections/${indiamart.id}/test`).expect(403);
  });

  it('the signed webhook: once per enquiry id; a forwarded email; a bad signature or an unreadable email is refused and shows on the health page', async () => {
    const mobile = phone();
    const payload = { enquiryId: `IM-${unique()}`, name: 'Ravi Shah', phone: mobile, listing: 'Office chairs', budget: '₹25,000' };
    expect((await deliver(indiamart.id, indiamart.secret, payload).expect(200)).body).toMatchObject({ created: 1 });
    expect((await deliver(indiamart.id, indiamart.secret, payload).expect(200)).body).toMatchObject({ repeat: 1, created: 0 });
    // The same person from a new enquiry: one contact, the open lead updated.
    expect((await deliver(indiamart.id, indiamart.secret, { ...payload, enquiryId: `IM-${unique()}` }).expect(200)).body).toMatchObject({ updated: 1 });
    const contacts = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE phone = $1`, [mobile])).rows[0].n);
    expect(contacts).toBe(1);

    const email = SITES.indiamart.sample(unique());
    expect((await deliver(indiamart.id, indiamart.secret, { type: 'email', ...email }).expect(200)).body).toMatchObject({ created: 1 });
    await deliver(indiamart.id, indiamart.secret, payload, 't=1,v1=00').expect(401);
    // CW-3: an unsigned post is counted, but does not turn the connection red.
    const afterBadSignature = (await viewer.get(`/v1/site-leads/connections/${indiamart.id}`).expect(200)).body;
    expect(afterBadSignature).toMatchObject({ health: 'healthy', lastError: null, signatureFailures: { count: 1 } });
    await deliver(indiamart.id, indiamart.secret, { type: 'email', from: 'x@indiamart.example', subject: 'Hello', text: 'Nothing useful here' }).expect(400);
    await request(app.getHttpServer()).post('/v1/public/site-leads/not-a-uuid').send('{}').expect(403);

    const health = (await viewer.get(`/v1/site-leads/connections/${indiamart.id}`).expect(200)).body;
    expect(health.health).toBe('error');
    expect(health.lastError.code).toBe('site_lead_parse_failed');
    expect(health.errors24h).toBeGreaterThanOrEqual(1);
    expect(health.received).toBe(4);
    expect(health.log.map((entry: { via: string }) => entry.via)).toEqual(expect.arrayContaining(['email', 'webhook', 'test']));
    expect(health.canEdit).toBe(false);
  });

  it('paste an email: a preview for everyone who may see the settings (masked without contacts:view); saving takes it once (Owners)', async () => {
    const email = SITES.indiamart.sample(unique());
    const preview = (await owner.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send(email).expect(200)).body;
    expect(preview).toMatchObject({ parsed: true, outcome: null, preview: { fields: { name: 'Anil Kumar', listing: 'Teak Wood Sofa Set' }, basis: 'service_reply_only' } });
    const masked = (await viewer.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send(email).expect(200)).body;
    expect(masked.preview.fields.name).toBe('•••');
    expect(masked.preview.fields.listing).toBe('Teak Wood Sofa Set');
    await viewer.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send({ ...email, save: true }).expect(403);
    expect((await owner.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send({ ...email, save: true }).expect(200)).body.outcome).toBe('created');
    expect((await owner.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send({ ...email, save: true }).expect(200)).body.outcome).toBe('repeat');
    const none = (await owner.post(`/v1/site-leads/connections/${indiamart.id}/parse`).send({ text: 'Hello there' }).expect(200)).body;
    expect(none).toMatchObject({ parsed: false, preview: null });
  });

  it('Bayut: the site\'s consent words are recorded for email only (ledger source lead_site); a connection set to "nothing" gives no basis without them', async () => {
    const made = (await owner.post('/v1/site-leads/connections').send({ brandId: brand, site: 'bayut', name: 'Bayut test', method: 'webhook', defaultBasis: 'none' }).expect(201)).body;
    connections.push(made.id);
    const email = SITES.bayut.sample(unique());
    const result = (await deliver(made.id, made.secret, { type: 'email', ...email }).expect(200)).body;
    const lead = await asAdmin(async (client) => (await client.query(`SELECT r.consent_basis, r.contact_id FROM pipeline.records r WHERE r.external_ref = $1`, [`bayut:${result.enquiryId}`])).rows[0]);
    expect(lead.consent_basis).toBe('consent');
    const ledger = await asAdmin(async (client) => (await client.query(`SELECT purpose, source, proof FROM contacts.consent_records WHERE contact_id = $1`, [lead.contact_id])).rows);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ purpose: 'email', source: 'lead_site' });
    expect(ledger[0].proof).toContain('The enquirer agreed to be contacted by email about this property.');

    const plain = (await deliver(made.id, made.secret, { enquiryId: `B-${unique()}`, name: 'Nisha Plainview', phone: phone() }).expect(200)).body;
    const basis = await asAdmin(async (client) => (await client.query(`SELECT consent_basis FROM pipeline.records WHERE external_ref = $1`, [`bayut:${plain.enquiryId}`])).rows[0].consent_basis);
    expect(basis).toBe('none');
  });

  it('CSV: the column mapping is suggested, saved for next time, and every row taken once', async () => {
    const made = (await owner.post('/v1/site-leads/connections').send({ brandId: brand, site: 'acres99', name: '99acres export', method: 'csv' }).expect(201)).body;
    connections.push(made.id);
    const [a, b] = [phone(), phone()];
    const csv = `Name,Contact,Property,Query ID\nKavita Rao,${a},3 BHK Wakad,Q-${unique()}\nNo Number,,Plot,Q-${unique()}\nSuresh Nair,${b},2 BHK Baner,Q-${unique()}\n`;
    const data = Buffer.from(csv).toString('base64');
    await marketer.post(`/v1/site-leads/connections/${made.id}/csv/preview`).send({ fileName: 'export.csv', data }).expect(403);
    const preview = (await owner.post(`/v1/site-leads/connections/${made.id}/csv/preview`).send({ fileName: 'export.csv', data }).expect(200)).body;
    expect(preview.suggested).toMatchObject({ name: 'Name', phone: 'Contact', listing: 'Property', enquiryId: 'Query ID' });
    const done = (await owner.post(`/v1/site-leads/connections/${made.id}/csv`).send({ fileName: 'export.csv', data, mapping: preview.suggested }).expect(200)).body;
    expect(done).toMatchObject({ rows: 3, created: 2, errors: 1 });
    expect((await owner.post(`/v1/site-leads/connections/${made.id}/csv`).send({ fileName: 'export.csv', data, mapping: preview.suggested }).expect(200)).body).toMatchObject({ repeat: 2, created: 0 });
    const saved = (await owner.get(`/v1/site-leads/connections/${made.id}`).expect(200)).body;
    expect(saved.csvMapping).toEqual(preview.suggested);
    const lead = await asAdmin(async (client) => (await client.query(`SELECT r.source, r.title FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.phone = $1`, [a])).rows[0]);
    expect(lead).toEqual({ source: 'site_ninetynineacres', title: '99acres: 3 BHK Wakad' });
  });

  it('pause and archive (audited), Agency only its brands, other companies "not found"', async () => {
    await owner.put(`/v1/site-leads/connections/${indiamart.id}`).send({ status: 'paused' }).expect(200);
    await deliver(indiamart.id, indiamart.secret, { enquiryId: 'P-1', name: 'P', phone: phone() }).expect(409);
    await owner.post(`/v1/site-leads/connections/${indiamart.id}/test`).expect(409);
    await owner.put(`/v1/site-leads/connections/${indiamart.id}`).send({ status: 'active', defaultBasis: 'maybe' }).expect(400);
    await agency.get(`/v1/site-leads/connections/${indiamart.id}`).expect(404);
    expect((await agency.get('/v1/site-leads/connections').expect(200)).body.items.some((item: { id: string }) => item.id === indiamart.id)).toBe(false);
    await desert.get(`/v1/site-leads/connections/${indiamart.id}`).expect(404);
    await desert.put(`/v1/site-leads/connections/${indiamart.id}`).send({ status: 'active' }).expect(404);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'site_lead_connection' AND record_id = $1`, [indiamart.id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'update', 'test', 'receive', 'import']));
    expect((await owner.put(`/v1/site-leads/connections/${indiamart.id}`).send({ status: 'archived' }).expect(200)).body).toEqual({ id: indiamart.id, status: 'archived' });
    await deliver(indiamart.id, indiamart.secret, { enquiryId: 'P-2', name: 'P', phone: phone() }).expect(401);
  });
});
