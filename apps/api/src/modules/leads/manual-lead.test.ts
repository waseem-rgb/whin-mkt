// M18-05 (WD-231): a lead added by hand through the API: the consent words per channel, the
// checks (name, email or phone, consent how and when, a basis when no consent), the lead intake
// (source manual, the consent ledger with the proof, no automatic reply, the owner), duplicates
// folded, roles, audit and tenant isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Add a lead by hand (M18-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let kids: string;
  const emails: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
    });
    await app.close();
  });

  it('shows the consent words of the chosen brand', async () => {
    const words = await marketer.get(`/v1/leads/manual/wording?brandId=${kids}&language=en`).expect(200);
    expect(Object.keys(words.body).sort()).toEqual(['calls', 'email', 'sms', 'whatsapp']);
    expect(words.body.email).toContain('Lotus Kids');
    await marketer.get('/v1/leads/manual/wording?brandId=nope').expect(400);
    await viewer.get(`/v1/leads/manual/wording?brandId=${kids}`).expect(403);
  });

  it('checks the person, the consent and the basis', async () => {
    const bad = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: '', consents: ['email'] }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['consentAt', 'consentHow', 'firstName']);
    const noBasis = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Asha', email: `x-${unique()}@example.test` }).expect(400);
    expect(noBasis.body.error.fields[0]).toMatchObject({ field: 'basis', code: 'field_required' });
    const noWay = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Asha', basis: 'none' }).expect(400);
    expect(noWay.body.error.fields[0]).toMatchObject({ field: 'email', code: 'prospect_contact_required' });
    const noBrand = await marketer.post('/v1/leads/manual').send({ firstName: 'Asha', email: 'a@example.test', basis: 'none' }).expect(400);
    expect(noBrand.body.error.fields[0]).toMatchObject({ field: 'brandId', code: 'field_required' });
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const tooOld = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Asha', email: 'a@example.test', consents: ['email'], consentHow: 'in_person', consentAt: old }).expect(400);
    expect(tooOld.body.error.fields[0]).toMatchObject({ field: 'consentAt', code: 'consent_date_30_days' });
    await viewer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Asha', email: 'a@example.test', basis: 'none' }).expect(403);
  });

  it('makes a manual lead with the consent given, no automatic reply, and the owner chosen', async () => {
    const email = `walkin-${unique()}@example.test`;
    emails.push(email);
    const members = (await owner.get('/v1/leads/settings').expect(200)).body.members as { id: string; name: string }[];
    const at = new Date(Date.now() - 600_000).toISOString();
    const made = await marketer
      .post('/v1/leads/manual')
      .send({ brandId: kids, firstName: 'Meera', lastName: 'Iyer', email, phone: '98765 12345', companyName: 'Iyer Stores', city: 'Pune', need: 'School uniforms for 40 children', ownerId: members[0]!.id, consents: ['email', 'sms'], consentHow: 'in_person', consentAt: at })
      .expect(201);
    expect(made.body).toMatchObject({ status: 'created', leadId: expect.any(String), contactId: expect.any(String) });
    const lead = (await asAdmin((client) => client.query('SELECT source, brand_id, consent_basis, auto_reply_due_at, owner_id FROM pipeline.records WHERE id = $1', [made.body.leadId]))).rows[0];
    expect(lead).toMatchObject({ source: 'manual', brand_id: kids, consent_basis: 'consent', auto_reply_due_at: null, owner_id: members[0]!.id });
    const ledger = (await asAdmin((client) => client.query<{ purpose: string; source: string; proof: string }>('SELECT purpose, source, proof FROM contacts.consent_records WHERE contact_id = $1 ORDER BY purpose', [made.body.contactId]))).rows;
    expect(ledger.map((row) => [row.purpose, row.source])).toEqual([
      ['email', 'manual'],
      ['sms', 'manual'],
    ]);
    expect(ledger[0]!.proof).toContain('in person');
    expect(ledger[0]!.proof).toContain('Lotus Kids');
    const contact = (await asAdmin((client) => client.query('SELECT company_name, city, source FROM contacts.contacts WHERE id = $1', [made.body.contactId]))).rows[0];
    expect(contact).toMatchObject({ company_name: 'Iyer Stores', city: 'Pune' });
    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'pipeline_record' AND record_id = $1`, [made.body.leadId]))).rows;
    expect(audit.map((row) => row.action)).toContain('create');

    // The same person again is folded into the same open lead.
    const again = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Meera', email, basis: 'service_reply_only' }).expect(201);
    expect(again.body.leadId).toBe(made.body.leadId);
    // Another company never sees it.
    await desert.get(`/v1/leads/${made.body.leadId}`).expect(404);
  });

  it('with no consent the lead is reply-only or no marketing, as chosen', async () => {
    const email = `caller-${unique()}@example.test`;
    emails.push(email);
    const made = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Kabir', email, basis: 'service_reply_only' }).expect(201);
    const lead = (await asAdmin((client) => client.query('SELECT consent_basis FROM pipeline.records WHERE id = $1', [made.body.leadId]))).rows[0];
    expect(lead.consent_basis).toBe('service_reply_only');
    const ledger = await asAdmin((client) => client.query('SELECT 1 FROM contacts.consent_records WHERE contact_id = $1', [made.body.contactId]));
    expect(ledger.rowCount).toBe(0);
  });

  it('records the consent at the date they agreed, with who recorded it, and refuses when they withdrew after it (review R1, R13)', async () => {
    const address = `later-${unique()}@example.test`;
    emails.push(address);
    const first = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Ira', email: address, basis: 'none' }).expect(201);
    const day = 86_400_000;
    await owner.post(`/v1/contacts/${first.body.contactId}/consent`).send({ purpose: 'email', status: 'withdrawn', occurredAt: new Date(Date.now() - 5 * day).toISOString() }).expect(201);
    // Agreed 10 days ago, withdrew 5 days ago: the withdrawal wins.
    const refused = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Ira', email: address, consents: ['email'], consentHow: 'in_person', consentAt: new Date(Date.now() - 10 * day).toISOString() }).expect(409);
    expect(refused.body.error.code).toBe('consent_withdrawn_later');
    // Agreed again 2 days ago: recorded at that date, by the marketer.
    const at = new Date(Date.now() - 2 * day);
    await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Ira', email: address, consents: ['email'], consentHow: 'phone_call', consentAt: at.toISOString() }).expect(201);
    const given = (await asAdmin((client) => client.query<{ occurred_at: Date; recorded_by_name: string | null }>(`SELECT occurred_at, recorded_by_name FROM contacts.consent_records WHERE contact_id = $1 AND status = 'given'`, [first.body.contactId]))).rows;
    expect(given).toHaveLength(1);
    expect(Math.abs(given[0]!.occurred_at.getTime() - at.getTime())).toBeLessThan(1000);
    expect(given[0]!.recorded_by_name).toBeTruthy();
  });
});
