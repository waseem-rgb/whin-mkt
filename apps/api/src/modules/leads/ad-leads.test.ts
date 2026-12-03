// M08-06 through the API: connecting Meta / Google / LinkedIn lead forms (mock and live), the signed
// webhooks and handshakes, idempotent intake with ad tags, consent from the form's questions, dedupe
// into contacts, the lead inbox / owner / auto-reply hooks, the polling backfill, the field mapping
// and its preview, the health page, roles, Agency brands and company isolation.
// Works on a brand this file makes; everything it makes is archived or removed afterwards.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { googleProvider, linkedInProvider, metaProvider } from './ad-lead-providers.js';
import { AdLeadsService } from './ad-leads.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Ad lead forms (M08-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  const connections: string[] = [];
  const emails: string[] = [];
  let meta: { id: string; secret: string; verifyToken: string };

  const post = (id: string, delivery: { headers: Record<string, string | undefined>; rawBody: string }) => {
    let call = request(app.getHttpServer()).post(`/v1/public/ad-leads/${id}`);
    for (const [name, value] of Object.entries(delivery.headers)) if (value) call = call.set(name, value);
    return call.send(delivery.rawBody);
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
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Ads ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND (email = ANY($2::text[]) OR $3::uuid = ANY(brand_ids))`, [LOTUS_ID, emails, brand])).rows.map((row) => row.id);
      const leads = (await client.query<{ id: string }>(`SELECT id FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])`, [brand, contacts])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.ad_lead_log WHERE connection_id = ANY($1::uuid[])', [connections]);
      await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [leads]);
      await client.query('DELETE FROM leads.ad_connections WHERE id = ANY($1::uuid[])', [connections]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      // The consent ledger and timeline cannot be deleted: the contacts and the brand are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  }, 60_000);

  it('connect Meta (mock): only Owners; the secret and verify token are shown once; the handshake answers only our token', async () => {
    await marketer.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'meta', name: 'Meta page' }).expect(403);
    await viewer.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'meta', name: 'Meta page' }).expect(403);
    const bad = await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'tiktok', name: '' }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['name', 'platform']);
    const made = (await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'meta', name: 'Lotus Ads page', accountRef: '1000000001' }).expect(201)).body;
    connections.push(made.id);
    expect(made).toMatchObject({ platform: 'meta', mode: 'mock', status: 'active', health: 'waiting', received: 0, mapping: { email: 'email', name: 'full_name' }, consentMap: { consent_email: ['email'] } });
    expect(made.secret).toMatch(/^[0-9a-f]{48}$/);
    expect(made.verifyToken).toMatch(/^vt_/);
    expect(made.url).toMatch(new RegExp(`/v1/public/ad-leads/${made.id}$`));
    meta = { id: made.id, secret: made.secret, verifyToken: made.verifyToken };
    const listed = (await viewer.get('/v1/ad-leads/connections').expect(200)).body;
    const item = listed.items.find((entry: { id: string }) => entry.id === made.id);
    expect(item.secretLast4).toBe(made.secret.slice(-4));
    expect(JSON.stringify(listed)).not.toContain(made.secret);
    expect(listed.canEdit).toBe(false);

    const ok = await request(app.getHttpServer()).get(`/v1/public/ad-leads/${made.id}`).query({ 'hub.mode': 'subscribe', 'hub.verify_token': made.verifyToken, 'hub.challenge': '424242' }).expect(200);
    expect(ok.text).toBe('424242');
    await request(app.getHttpServer()).get(`/v1/public/ad-leads/${made.id}`).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' }).expect(403);
  });

  it('a signed lead arrives once: inbox lead "Meta ads" with ad tags, consent from the ticked question, auto-reply queued; repeats and bad signatures change nothing', async () => {
    const lead = metaProvider.sampleLead(unique().padEnd(6, '0'), new Date());
    emails.push(lead.fields.email!);
    const delivery = metaProvider.signedDelivery(lead, meta.secret);
    await post(meta.id, { ...delivery, headers: { ...delivery.headers, 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` } }).expect(401);
    const first = (await post(meta.id, delivery).expect(200)).body;
    expect(first).toMatchObject({ received: 1, created: 1, errors: 0 });
    const again = (await post(meta.id, delivery).expect(200)).body;
    expect(again).toMatchObject({ received: 1, repeat: 1, created: 0 });

    const rows = await asAdmin(async (client) => {
      const leads = (await client.query(`SELECT r.*, c.email FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.brand_id = $1 AND r.source = 'ad_meta'`, [brand])).rows;
      const consents = (await client.query(`SELECT purpose, source, proof FROM contacts.consent_records WHERE contact_id = $1 ORDER BY purpose`, [leads[0].contact_id])).rows;
      return { leads, consents };
    });
    expect(rows.leads).toHaveLength(1);
    const row = rows.leads[0];
    expect(row).toMatchObject({ email: lead.fields.email, external_ref: `meta:${lead.platformLeadId}`, consent_basis: 'consent', channel: 'email', title: 'Meta ads: Diwali home makeover enquiry' });
    expect(row.ad).toMatchObject({ platform: 'meta', campaignId: '120200000000001', adsetId: '120200000000011', adId: '120200000000111', formId: '880000000000001' });
    expect(row.utm).toMatchObject({ utm_source: 'facebook', utm_campaign: 'diwali-offer' });
    expect(row.auto_reply_due_at).not.toBeNull();
    expect(row.details).toMatchObject({ need: 'Sofa set for a new flat' });
    // Only the ticked question (email) is recorded, with the form id and the words shown as proof.
    expect(rows.consents).toHaveLength(1);
    expect(rows.consents[0]).toMatchObject({ purpose: 'email', source: 'ad_lead_form' });
    expect(rows.consents[0].proof).toContain('880000000000001');
    expect(rows.consents[0].proof).toContain('Yes, Lotus Home may email me offers and updates.');

    const inbox = (await owner.get('/v1/leads').query({ source: 'ad_meta', brandId: brand }).expect(200)).body;
    expect(inbox.items.some((item: { id: string; source: string }) => item.id === row.id && item.source === 'ad_meta')).toBe(true);
    const detail = (await owner.get(`/v1/leads/${row.id}`).expect(200)).body;
    expect(detail.ad).toMatchObject({ platform: 'meta', formName: 'Diwali home makeover enquiry' });

    const health = (await viewer.get(`/v1/ad-leads/connections/${meta.id}`).expect(200)).body;
    expect(health).toMatchObject({ received: 1, health: 'healthy', canEdit: false, lastError: null });
    // CW-3: a bad signature is counted on its own; it does not change health or the log.
    expect(health.signatureFailures).toMatchObject({ count: 1, lastAt: expect.any(String) });
    expect(health.log.map((entry: { kind: string; outcome: string }) => `${entry.kind}:${entry.outcome}`)).toEqual(['lead:created']);
    await post(meta.id, { ...delivery, headers: { ...delivery.headers, 'x-hub-signature-256': `sha256=${'1'.repeat(64)}` } }).expect(401);
    const later = (await viewer.get(`/v1/ad-leads/connections/${meta.id}`).expect(200)).body;
    expect(later).toMatchObject({ health: 'healthy', lastError: null, signatureFailures: { count: 2 } });
  });

  it('dedupes into an existing contact; a lead with no email or phone in the mapped fields is an error on the health page', async () => {
    const lead = metaProvider.sampleLead(unique().padEnd(6, '1'), new Date());
    const email = lead.fields.email!;
    emails.push(email);
    const contactId = await asAdmin(async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      return (await client.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, display_name, email, language, source, brand_ids) VALUES ($1, 'Existing Person', $2, 'en', 'manual', ARRAY[$3::uuid]) RETURNING id`, [LOTUS_ID, email, brand])).rows[0]!.id;
    });
    await post(meta.id, metaProvider.signedDelivery(lead, meta.secret)).expect(200);
    const leadRow = await asAdmin(async (client) => (await client.query(`SELECT contact_id FROM pipeline.records WHERE external_ref = $1`, [`meta:${lead.platformLeadId}`])).rows[0]);
    expect(leadRow.contact_id).toBe(contactId);

    const empty = { ...metaProvider.sampleLead(unique().padEnd(6, '2'), new Date()), fields: { full_name: 'No Contact' } };
    const result = (await post(meta.id, metaProvider.signedDelivery(empty, meta.secret)).expect(200)).body;
    expect(result).toMatchObject({ errors: 1, created: 0 });
    const health = (await owner.get(`/v1/ad-leads/connections/${meta.id}`).expect(200)).body;
    expect(health.health).toBe('error');
    expect(health.lastError.code).toBe('ad_lead_no_contact_field');
  });

  it('"Send test lead" goes through the same path; a lost webhook is found by the backfill (Poll now and the job), once', async () => {
    await viewer.post(`/v1/ad-leads/connections/${meta.id}/test`).send({}).expect(403);
    const sent = (await owner.post(`/v1/ad-leads/connections/${meta.id}/test`).send({}).expect(200)).body;
    expect(sent).toMatchObject({ delivered: true, created: 1 });
    const lost = (await owner.post(`/v1/ad-leads/connections/${meta.id}/test`).send({ lostWebhook: true }).expect(200)).body;
    expect(lost).toMatchObject({ delivered: false, created: 0 });
    const before = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM pipeline.records WHERE external_ref = $1`, [`meta:${lost.platformLeadId}`])).rows[0].n);
    expect(before).toBe(0);
    const polled = (await owner.post(`/v1/ad-leads/connections/${meta.id}/poll`).expect(200)).body;
    expect(polled.created).toBe(1);
    expect(polled.repeat).toBeGreaterThanOrEqual(1);
    // The job finds nothing new (each lead once).
    await asAdmin((client) => client.query(`UPDATE leads.ad_connections SET last_polled_at = now() - interval '1 hour' WHERE id = $1`, [meta.id]));
    expect(await app.get(AdLeadsService).pollDue()).toBeGreaterThanOrEqual(1);
    const after = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM pipeline.records WHERE external_ref = $1`, [`meta:${lost.platformLeadId}`])).rows[0].n);
    expect(after).toBe(1);
    const health = (await owner.get(`/v1/ad-leads/connections/${meta.id}`).expect(200)).body;
    expect(health.log.some((entry: { via: string; kind: string }) => entry.via === 'poll' && entry.kind === 'lead')).toBe(true);
  });

  it('field mapping: preview with sample values, save (an email or phone is required), audit', async () => {
    const preview = (await viewer.post(`/v1/ad-leads/connections/${meta.id}/preview`).send({ mapping: { email: 'email', name: 'full_name', city: 'city' }, consentMap: { consent_email: ['email', 'sms'] } }).expect(200)).body;
    expect(preview.mapped).toMatchObject({ email: 'ad.lead.a1b2c3@example.in', name: 'Sample Lead a1b2c3', city: 'Pune' });
    expect(preview.platformFields.map((field: { name: string }) => field.name)).toContain('phone_number');
    expect(preview.consents.find((item: { key: string }) => item.key === 'consent_email')).toMatchObject({ purposes: ['email', 'sms'], recorded: true });
    const bad = await owner.put(`/v1/ad-leads/connections/${meta.id}`).send({ mapping: { name: 'full_name' } }).expect(400);
    expect(bad.body.error.fields[0].field).toBe('mapping.email');
    await marketer.put(`/v1/ad-leads/connections/${meta.id}`).send({ name: 'x' }).expect(403);
    const saved = (await owner.put(`/v1/ad-leads/connections/${meta.id}`).send({ mapping: { email: 'email', phone: 'phone_number', name: 'full_name' } }).expect(200)).body;
    expect(saved.mapping).toEqual({ email: 'email', phone: 'phone_number', name: 'full_name' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'ad_lead_connection' AND record_id = $1 ORDER BY seq`, [meta.id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'receive', 'test', 'sync', 'update']));
  });

  it('paused: the webhook is refused (409) until resumed', async () => {
    await owner.put(`/v1/ad-leads/connections/${meta.id}`).send({ status: 'paused' }).expect(200);
    const lead = metaProvider.sampleLead(unique().padEnd(6, '3'), new Date());
    emails.push(lead.fields.email!);
    await post(meta.id, metaProvider.signedDelivery(lead, meta.secret)).expect(409);
    expect((await owner.get(`/v1/ad-leads/connections/${meta.id}`).expect(200)).body.health).toBe('paused');
    await owner.put(`/v1/ad-leads/connections/${meta.id}`).send({ status: 'active' }).expect(200);
  });

  it('Google (webhook key, consent column) and LinkedIn (X-LI-Signature, challenge) leads arrive as "Google ads" / "LinkedIn ads"', async () => {
    const google = (await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'google', name: 'Google lead forms' }).expect(201)).body;
    connections.push(google.id);
    const gLead = googleProvider.sampleLead(unique().padEnd(6, '4'), new Date());
    emails.push(gLead.fields.EMAIL!);
    await post(google.id, googleProvider.signedDelivery(gLead, 'gk_wrong_key_0000000000000')).expect(401);
    expect((await post(google.id, googleProvider.signedDelivery(gLead, google.secret)).expect(200)).body.created).toBe(1);

    const linkedin = (await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'linkedin', name: 'LinkedIn forms' }).expect(201)).body;
    connections.push(linkedin.id);
    expect(linkedin.verifyToken).toBeNull();
    const challenge = await request(app.getHttpServer()).get(`/v1/public/ad-leads/${linkedin.id}`).query({ challengeCode: 'xyz' }).expect(200);
    expect(challenge.body.challengeCode).toBe('xyz');
    expect(challenge.body.challengeResponse).toMatch(/^[0-9a-f]{64}$/);
    const lLead = linkedInProvider.sampleLead(unique().padEnd(6, '5'), new Date());
    emails.push(lLead.fields.emailAddress!);
    expect((await post(linkedin.id, linkedInProvider.signedDelivery(lLead, linkedin.secret)).expect(200)).body.created).toBe(1);

    const rows = await asAdmin(async (client) => (await client.query(`SELECT r.source, r.consent_basis, c.company_name FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.brand_id = $1 AND r.source IN ('ad_google', 'ad_linkedin') ORDER BY r.source`, [brand])).rows);
    expect(rows).toEqual([
      { source: 'ad_google', consent_basis: 'consent', company_name: null },
      { source: 'ad_linkedin', consent_basis: 'consent', company_name: 'Sample Works Pvt Ltd' },
    ]);
  });

  it('a live connection needs the platform secret, verifies real signatures and never calls out: reading the lead and polling are "live calls off"', async () => {
    await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'meta', name: 'Live page', mode: 'live' }).expect(400);
    const secret = 'live-meta-app-secret-typed-by-owner-01';
    const live = (await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'meta', name: 'Live page', mode: 'live', secret }).expect(201)).body;
    connections.push(live.id);
    expect(live.secret).toBeNull();
    expect(live.canTest).toBe(false);
    await owner.post(`/v1/ad-leads/connections/${live.id}/test`).send({}).expect(409);
    const lead = metaProvider.sampleLead(unique().padEnd(6, '6'), new Date());
    // Even with an inline lead in the body, a live connection does not read it.
    const result = (await post(live.id, metaProvider.signedDelivery(lead, secret)).expect(200)).body;
    expect(result).toMatchObject({ received: 1, created: 0, errors: 1 });
    const polled = (await owner.post(`/v1/ad-leads/connections/${live.id}/poll`).expect(200)).body;
    expect(polled.errors).toBe(1);
    const health = (await owner.get(`/v1/ad-leads/connections/${live.id}`).expect(200)).body;
    expect(health.lastError.code).toBe('ad_leads_live_off');
  });

  it('Agency (not this brand) and other companies get 404; archived connections are gone', async () => {
    await agency.get(`/v1/ad-leads/connections/${meta.id}`).expect(404);
    expect((await agency.get('/v1/ad-leads/connections').expect(200)).body.items.some((item: { id: string }) => item.id === meta.id)).toBe(false);
    await desert.get(`/v1/ad-leads/connections/${meta.id}`).expect(404);
    await desert.put(`/v1/ad-leads/connections/${meta.id}`).send({ status: 'paused' }).expect(404);
    const extra = (await owner.post('/v1/ad-leads/connections').send({ brandId: brand, platform: 'google', name: 'To archive' }).expect(201)).body;
    connections.push(extra.id);
    await owner.put(`/v1/ad-leads/connections/${extra.id}`).send({ status: 'archived' }).expect(200);
    await owner.get(`/v1/ad-leads/connections/${extra.id}`).expect(404);
    await post(extra.id, googleProvider.signedDelivery(googleProvider.sampleLead('ffffff', new Date()), extra.secret)).expect(401);
  });
});
