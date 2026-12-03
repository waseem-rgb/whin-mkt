// M08-08 follow-up through the API: the WhatsApp qualifying flow. A brand's questions (roles,
// checks, audited); after a click-to-WhatsApp lead the questions go one by one on the mock WhatsApp
// provider through the Compliance guard, inside the 24-hour window; answers (a number for a button,
// free text) fill the lead and the contact and the score is worked out again; a wrong button answer
// is asked again once; a missed-call lead (no WhatsApp message, so no open window) gets nothing.
// Works on a brand this file makes; everything it makes is archived or removed afterwards. Phone
// numbers here start +91 97350 (no other test uses them).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { QualifyingService } from './qualifying.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const phone = () => `+9197350${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;

describe('WhatsApp qualifying flow (M08-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  const numbers: string[] = [];

  const questions = [
    { kind: 'buttons', text: 'What budget do you have in mind?', options: ['Under 50k', '50k to 1 lakh', 'Above 1 lakh'], field: 'budget' },
    { kind: 'text', text: 'Which city should we deliver to?', field: 'city' },
  ];
  // Through the mock provider's signed webhook (the real path: inbound message, conversation, hooks).
  const inbound = (from: string, text: string, ad = false) => owner.post(`/v1/messaging/channels/${brand}/whatsapp/simulate`).send({ type: ad ? 'ad_reply' : 'reply', phone: from, text }).expect(200);
  const runOf = (from: string) => asAdmin(async (client) => (await client.query(`SELECT q.*, r.details, c.city FROM leads.qualifying_runs q JOIN pipeline.records r ON r.id = q.lead_id JOIN contacts.contacts c ON c.id = q.contact_id WHERE q.phone = $1`, [from])).rows[0]);
  const sent = (from: string) => asAdmin(async (client) => (await client.query(`SELECT m.status, m.kind, m.category FROM messaging.messages m JOIN contacts.contacts c ON c.id = m.contact_id WHERE c.whatsapp = $1 OR c.phone = $1 ORDER BY m.created_at`, [from])).rows);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Qualify ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
    // The mock WhatsApp provider on this computer (no real calls).
    await owner.put(`/v1/messaging/channels/${brand}/whatsapp/providers/primary`).send({ provider: 'mock' }).expect(200);
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND $2::uuid = ANY(brand_ids)`, [LOTUS_ID, brand])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.qualifying_runs WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM leads.qualifying_flows WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM leads.missed_calls WHERE number_id = ANY($1::uuid[])', [numbers]);
      await client.query('DELETE FROM leads.missed_call_numbers WHERE id = ANY($1::uuid[])', [numbers]);
      await client.query('UPDATE messaging.inbound_messages SET contact_id = NULL WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM messaging.inbound_messages WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM messaging.conversations WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM messaging.messages WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])', [brand, contacts]);
      await client.query('DELETE FROM messaging.provider_configs WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  }, 60_000);

  it('the brand\'s questions: read by everyone with campaigns:view, changed by Owners only, checked and audited', async () => {
    const empty = (await viewer.get(`/v1/qualifying-flows/${brand}`).expect(200)).body;
    expect(empty).toMatchObject({ enabled: false, questions: [], sources: ['click_to_whatsapp', 'missed_call'], maxQuestions: 5, canEdit: false });
    await marketer.put(`/v1/qualifying-flows/${brand}`).send({ enabled: true, questions }).expect(403);
    await owner.put(`/v1/qualifying-flows/${brand}`).send({ enabled: true, questions: [] }).expect(400);
    await owner.put(`/v1/qualifying-flows/${brand}`).send({ enabled: true, questions: [{ kind: 'buttons', text: 'x', options: ['only'], field: 'budget' }] }).expect(400);
    const saved = (await owner.put(`/v1/qualifying-flows/${brand}`).send({ enabled: true, questions }).expect(200)).body;
    expect(saved.questions.map((question: { id: string; field: string }) => `${question.id}:${question.field}`)).toEqual(['q1:budget', 'q2:city']);
    await agency.get(`/v1/qualifying-flows/${brand}`).expect(404);
    await desert.get(`/v1/qualifying-flows/${brand}`).expect(404);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'qualifying_flow' AND record_id = $1`, [brand])).rows.map((row) => row.action));
    expect(audit).toEqual(['create']);
  });

  it('after a click-to-WhatsApp lead: question 1 inside the window, a wrong button asked again, answers fill the lead, the contact and the score', async () => {
    const from = phone();
    await inbound(from, 'Hi, I saw your ad', true);
    let run = await runOf(from);
    expect(run).toMatchObject({ state: 'queued', step: 0 });
    const flows = app.get(QualifyingService);
    await flows.runDue(LOTUS_ID, new Date(), run.lead_id);
    run = await runOf(from);
    expect(run).toMatchObject({ state: 'waiting', reasons: [] });
    expect(await sent(from)).toEqual([{ status: 'sent', kind: 'reply', category: 'service' }]);

    await inbound(from, 'not sure');
    expect((await runOf(from)).state).toBe('queued');
    await flows.runDue(LOTUS_ID, new Date(), run.lead_id);
    expect((await sent(from)).length).toBe(2);
    await inbound(from, '2');
    run = await runOf(from);
    expect(run).toMatchObject({ state: 'queued', step: 1, answers: { budget: '50k to 1 lakh' } });
    expect(run.details).toMatchObject({ budget: '50k to 1 lakh' });
    await flows.runDue(LOTUS_ID, new Date(), run.lead_id);
    await inbound(from, 'Pune');
    run = await runOf(from);
    expect(run).toMatchObject({ state: 'done', step: 2, answers: { budget: '50k to 1 lakh', city: 'Pune' }, city: 'Pune' });
    const scored = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM scoring.history WHERE contact_id = $1`, [run.contact_id])).rows[0].n);
    expect(scored).toBeGreaterThan(0);

    const shown = (await owner.get(`/v1/qualifying-flows/leads/${run.lead_id}`).expect(200)).body.run;
    expect(shown).toMatchObject({ state: 'done', step: 2, total: 2 });
    expect(shown.questions.map((question: { answer: string }) => question.answer)).toEqual(['50k to 1 lakh', 'Pune']);
    const masked = (await viewer.get(`/v1/qualifying-flows/leads/${run.lead_id}`).expect(200)).body.run;
    expect(masked.questions.map((question: { answer: string }) => question.answer)).toEqual(['•••', '•••']);
    await desert.get(`/v1/qualifying-flows/leads/${run.lead_id}`).expect(404);
    const timeline = await asAdmin(async (client) => (await client.query(`SELECT data->>'status' AS status FROM pipeline.lead_events WHERE lead_id = $1 AND type = 'qualifying' ORDER BY seq`, [run.lead_id])).rows.map((row) => row.status));
    expect(timeline).toEqual(['queued', 'asked', 'asked', 'answered', 'asked', 'done']);
  });

  it('a missed-call lead: the person never wrote on WhatsApp, so the window is closed and nothing is sent', async () => {
    const line = (await owner.post('/v1/missed-calls/numbers').send({ brandId: brand, name: 'Qualify line', number: `+91800001${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}` }).expect(201)).body;
    numbers.push(line.id);
    const from = phone();
    const body = JSON.stringify({ callId: `call-${unique()}`, from });
    await request(app.getHttpServer()).post(`/v1/public/missed-calls/${line.id}`).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([line.secret], body)).send(body).expect(200);
    const run = await runOf(from);
    expect(run.state).toBe('queued');
    await app.get(QualifyingService).runDue(LOTUS_ID, new Date(), run.lead_id);
    expect(await runOf(from)).toMatchObject({ state: 'window_closed', reasons: [{ code: 'whatsapp_window_closed' }] });
    expect(await sent(from)).toEqual([]);
  });

  it('with the flow off nothing starts', async () => {
    await owner.put(`/v1/qualifying-flows/${brand}`).send({ enabled: false, questions }).expect(200);
    const from = phone();
    await inbound(from, 'Hello from an ad', true);
    expect(await runOf(from)).toBeUndefined();
  });
});
