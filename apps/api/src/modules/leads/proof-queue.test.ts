// M18-04 (WD-233): no proof means no marketing. A signed webhook delivery that claims consent
// without the words or channels, and a lead CSV row that claims consent without the uploader's
// confirmation, make the lead with no marketing consent and hold the claim in Proof needed. Adding
// the proof records the consent with it; dismissing keeps the lead without marketing consent.
// Roles, audit and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Proof needed queue (M18-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let kids: string;
  let source: { id: string; secret: string };
  const emails: string[] = [];

  function deliver(payload: object, key = `k-${unique()}`) {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(`/v1/public/lead-sources/${source.id}`)
      .set('Content-Type', 'application/json')
      .set('Whinora-Signature', signWebhookBody([source.secret], body))
      .set('Idempotency-Key', key)
      .send(body);
  }
  const email = (name: string) => {
    const value = `${name}-${unique()}@example.test`;
    emails.push(value);
    return value;
  };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    const made = (await owner.post('/v1/lead-sources').send({ brandId: kids, kind: 'webhook', name: `Proof test ${unique()}` }).expect(201)).body;
    source = { id: made.id, secret: made.secret };
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.consent_claims WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM leads.source_deliveries WHERE source_id = $1', [source.id]);
      await client.query('DELETE FROM leads.sources WHERE id = $1', [source.id]);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
    });
    await app.close();
  });

  it('holds a webhook consent claim without words, and records the consent once proof is added', async () => {
    const address = email('hook');
    const made = (await deliver({ name: 'Hook Person', email: address, consent: { basis: 'consent', purposes: ['email'] } }).expect(200)).body;
    const lead = (await asAdmin((client) => client.query('SELECT consent_basis FROM pipeline.records WHERE id = $1', [made.leadId]))).rows[0];
    expect(lead.consent_basis).not.toBe('consent');

    await viewer.get('/v1/lead-proofs').expect(403);
    const list = await marketer.get('/v1/lead-proofs').expect(200);
    const claim = list.body.items.find((item: { leadId: string }) => item.leadId === made.leadId);
    expect(claim).toMatchObject({ source: 'webhook', channels: ['email'], reason: 'no_wording', status: 'pending', email: address, brand: { name: 'Lotus Kids' } });
    expect(list.body.pending).toBeGreaterThan(0);

    // The passport's words prefill the proof.
    await owner.put('/v1/lead-passports/webhook').send({ basis: 'consent', channels: ['email'], wording: 'Yes, email me offers.', proof: 'Partner site form log' }).expect(200);
    expect((await marketer.get('/v1/lead-proofs').expect(200)).body.items.find((item: { id: string }) => item.id === claim.id).passportWording).toBe('Yes, email me offers.');

    const bad = await marketer.post(`/v1/lead-proofs/${claim.id}/prove`).send({}).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['channels', 'consentAt', 'consentHow', 'reference', 'wording']);
    await viewer.post(`/v1/lead-proofs/${claim.id}/prove`).send({}).expect(403);
    // Review R3: only the channels claimed; no dates older than 2 years.
    expect((await marketer.post(`/v1/lead-proofs/${claim.id}/prove`).send({ channels: ['email', 'sms'], consentHow: 'written', consentAt: new Date().toISOString(), wording: 'Yes', reference: 'r' }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'channels' });
    expect((await marketer.post(`/v1/lead-proofs/${claim.id}/prove`).send({ channels: ['email'], consentHow: 'written', consentAt: '1990-01-01T00:00:00Z', wording: 'Yes', reference: 'r' }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'consentAt', code: 'consent_date_2_years' });
    const at = new Date(Date.now() - 50 * 86_400_000).toISOString();
    await marketer.post(`/v1/lead-proofs/${claim.id}/prove`).send({ channels: ['email'], consentHow: 'written', consentAt: at, wording: 'Yes, email me offers.', reference: 'Partner form log row 42' }).expect(201);
    const ledger = (await asAdmin((client) => client.query<{ purpose: string; source: string; proof: string; recorded_by_name: string }>('SELECT purpose, source, proof, recorded_by_name FROM contacts.consent_records WHERE contact_id = (SELECT contact_id FROM pipeline.records WHERE id = $1)', [made.leadId]))).rows;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ purpose: 'email', source: 'manual' });
    expect(ledger[0]!.proof).toContain('Partner form log row 42');
    expect(ledger[0]!.proof).toContain('Yes, email me offers.');
    expect((await asAdmin((client) => client.query('SELECT consent_basis FROM pipeline.records WHERE id = $1', [made.leadId]))).rows[0].consent_basis).toBe('consent');
    expect((await marketer.post(`/v1/lead-proofs/${claim.id}/dismiss`).expect(409)).body.error.code).toBe('consent_claim_decided');
    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'consent_claim' AND record_id = $1`, [claim.id]))).rows;
    expect(audit.map((row) => row.action)).toEqual(['approve']);
    await asAdmin((client) => client.query(`DELETE FROM leads.source_passports WHERE source = 'webhook'`));
  });

  it('holds a CSV row claiming consent without the confirmation; dismissing keeps no consent', async () => {
    const address = email('csv');
    const csv = ['Name,Email,Consent basis', `Csv Person,${address},consent`].join('\n');
    const data = Buffer.from(csv).toString('base64');
    const preview = (await marketer.post('/v1/leads/import/preview').send({ brandId: kids, fileName: 'fair.csv', data }).expect(200)).body;
    await marketer.post('/v1/leads/import').send({ brandId: kids, fileName: 'fair.csv', data, mapping: preview.suggested, confirmProof: false, consentPurposes: ['email', 'sms'] }).expect(200);
    const list = await marketer.get('/v1/lead-proofs').expect(200);
    const claim = list.body.items.find((item: { email: string }) => item.email === address);
    expect(claim).toMatchObject({ source: 'csv', channels: ['email', 'sms'], reason: 'not_confirmed' });
    expect(claim.detail).toContain('fair.csv');
    // Another company sees nothing of it.
    expect((await desert.get('/v1/lead-proofs').expect(200)).body.items.find((item: { id: string }) => item.id === claim.id)).toBeUndefined();
    await desert.post(`/v1/lead-proofs/${claim.id}/dismiss`).expect(404);

    await marketer.post(`/v1/lead-proofs/${claim.id}/dismiss`).expect(201);
    const done = await marketer.get('/v1/lead-proofs?status=dismissed').expect(200);
    expect(done.body.items.find((item: { id: string }) => item.id === claim.id)).toMatchObject({ status: 'dismissed', decidedByName: expect.any(String) });
    const ledger = await asAdmin((client) => client.query('SELECT 1 FROM contacts.consent_records WHERE contact_id = $1', [claim.contactId]));
    expect(ledger.rowCount).toBe(0);
  });

  it('a delivery with the words and channels records consent and holds nothing', async () => {
    const address = email('full');
    const made = (await deliver({ name: 'Full Person', email: address, consent: { basis: 'consent', purposes: ['email'], wording: 'Yes, email me.' } }).expect(200)).body;
    const held = await asAdmin((client) => client.query('SELECT 1 FROM leads.consent_claims WHERE lead_id = $1', [made.leadId]));
    expect(held.rowCount).toBe(0);
  });

  it('refuses the proof when the person withdrew after the claimed date (review R4)', async () => {
    const address = email('withdrew');
    const made = (await deliver({ name: 'Withdrew Person', email: address, consent: { basis: 'consent', purposes: ['email'] } }).expect(200)).body;
    const claim = (await marketer.get('/v1/lead-proofs').expect(200)).body.items.find((item: { leadId: string }) => item.leadId === made.leadId);
    await owner.post(`/v1/contacts/${claim.contactId}/consent`).send({ purpose: 'email', status: 'withdrawn', occurredAt: new Date(Date.now() - 3_600_000).toISOString() }).expect(201);
    const refused = await marketer.post(`/v1/lead-proofs/${claim.id}/prove`).send({ channels: ['email'], consentHow: 'written', consentAt: new Date(Date.now() - 86_400_000).toISOString(), wording: 'Yes', reference: 'Form log' }).expect(409);
    expect(refused.body.error.code).toBe('consent_withdrawn_later');
    expect((await asAdmin((client) => client.query('SELECT consent_basis FROM pipeline.records WHERE id = $1', [made.leadId]))).rows[0].consent_basis).not.toBe('consent');
  });
});
