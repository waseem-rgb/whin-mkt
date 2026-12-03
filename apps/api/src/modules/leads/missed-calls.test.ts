// M08-08 through the API: missed-call numbers per brand (roles, duplicates), the signed missed-call
// webhook (once per call id, deduped by phone, source "Missed call"), the optional callback message
// as the lead's auto-reply (with no basis nothing is queued), masked callers, Agency and company
// isolation, and click-to-WhatsApp: a WhatsApp message carrying an ad referral makes or updates a
// lead with source "Click-to-WhatsApp" and the ad, also through the messaging webhook (mock).
// Works on a brand this file makes; everything it makes is archived or removed afterwards.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { LeadAutoReplyService } from './lead-auto-reply.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const fakeNumber = () => `+91800000${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`;

describe('Missed-call and click-to-WhatsApp leads (M08-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  const numbers: string[] = [];
  const phones: string[] = [];
  let line: { id: string; secret: string; number: string };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Calls ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND (phone = ANY($2::text[]) OR whatsapp = ANY($2::text[]) OR $3::uuid = ANY(brand_ids))`, [LOTUS_ID, phones, brand])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.missed_calls WHERE number_id = ANY($1::uuid[])', [numbers]);
      await client.query('UPDATE messaging.inbound_messages SET contact_id = NULL WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('UPDATE messaging.conversations SET contact_id = NULL WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM messaging.conversations WHERE brand_id = $1', [brand]);
      await client.query(`DELETE FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])`, [brand, contacts]);
      await client.query('DELETE FROM leads.missed_call_numbers WHERE id = ANY($1::uuid[])', [numbers]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  }, 60_000);

  const deliver = (id: string, secret: string, call: object) => {
    const body = JSON.stringify(call);
    return request(app.getHttpServer()).post(`/v1/public/missed-calls/${id}`).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body);
  };

  it('numbers per brand: only Owners add them; the secret is shown once; a number is set up once', async () => {
    const number = fakeNumber();
    await marketer.post('/v1/missed-calls/numbers').send({ brandId: brand, name: 'Showroom line', number }).expect(403);
    const bad = await owner.post('/v1/missed-calls/numbers').send({ brandId: brand, name: '', number: '12', callback: 'fax' }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['callback', 'name', 'number']);
    const made = (await owner.post('/v1/missed-calls/numbers').send({ brandId: brand, name: 'Showroom line', number, callback: 'off' }).expect(201)).body;
    numbers.push(made.id);
    expect(made).toMatchObject({ number, provider: 'mock', basis: 'service_reply_only', callback: 'off', received: 0, calls: [] });
    expect(made.secret).toMatch(/^whsec_/);
    line = { id: made.id, secret: made.secret, number };
    expect((await owner.post('/v1/missed-calls/numbers').send({ brandId: brand, name: 'Again', number }).expect(409)).body.error.code).toBe('missed_call_number_taken');
    const listed = (await viewer.get('/v1/missed-calls/numbers').expect(200)).body;
    expect(listed.canEdit).toBe(false);
    expect(JSON.stringify(listed)).not.toContain(made.secret);
  });

  it('a missed call makes a lead "Missed call" (E.164), once per call id; a second call from the same phone updates it; no callback when off', async () => {
    const phone = mobile();
    phones.push(phone);
    const local = phone.replace('+91', '0');
    await deliver(line.id, 'whsec_wrong_secret_000000000000', { callId: 'c-1', from: local }).expect(401);
    expect((await deliver(line.id, line.secret, { callId: 'c-1', from: local, to: line.number }).expect(200)).body).toMatchObject({ created: 1 });
    expect((await deliver(line.id, line.secret, { callId: 'c-1', from: local }).expect(200)).body).toMatchObject({ repeat: 1, created: 0 });
    expect((await deliver(line.id, line.secret, { callId: 'c-2', from: phone }).expect(200)).body).toMatchObject({ updated: 1 });
    const leads = await asAdmin(async (client) => (await client.query(`SELECT r.source, r.consent_basis, r.auto_reply_due_at, r.channel, c.phone FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.brand_id = $1 AND r.source = 'missed_call'`, [brand])).rows);
    expect(leads).toEqual([{ source: 'missed_call', consent_basis: 'service_reply_only', auto_reply_due_at: null, channel: 'sms', phone }]);
    // The viewer sees the caller masked; the owner sees the number.
    const asViewer = (await viewer.get('/v1/missed-calls/numbers').expect(200)).body.items.find((item: { id: string }) => item.id === line.id);
    expect(asViewer.calls).toHaveLength(2);
    expect(asViewer.calls[0].from).not.toBe(phone);
    expect(asViewer.calls[0].from).toContain('•');
    const asOwner = (await owner.get('/v1/missed-calls/numbers').expect(200)).body.items.find((item: { id: string }) => item.id === line.id);
    expect(asOwner.calls[0].from).toBe(phone);
    expect(asOwner.received).toBe(2);
  });

  it('callback SMS: the new lead reply is queued and goes through the auto-reply (with no template it is skipped, never sent); basis "none": nothing queued', async () => {
    await viewer.put(`/v1/missed-calls/numbers/${line.id}`).send({ callback: 'sms' }).expect(403);
    await owner.put(`/v1/missed-calls/numbers/${line.id}`).send({ callback: 'sms' }).expect(200);
    const tested = (await owner.post(`/v1/missed-calls/numbers/${line.id}/test`).send({}).expect(200)).body;
    expect(tested.created).toBe(1);
    const lead = await asAdmin(async (client) => (await client.query(`SELECT r.id, r.auto_reply_due_at, c.phone FROM pipeline.records r JOIN leads.missed_calls m ON m.lead_id = r.id JOIN contacts.contacts c ON c.id = r.contact_id WHERE m.call_id = $1`, [tested.callId])).rows[0]);
    phones.push(lead.phone);
    expect(lead.auto_reply_due_at).not.toBeNull();
    await app.get(LeadAutoReplyService).runDue(LOTUS_ID, new Date(Date.now() + 1000), lead.id);
    const reply = await asAdmin(async (client) => (await client.query('SELECT auto_reply FROM pipeline.records WHERE id = $1', [lead.id])).rows[0].auto_reply);
    expect(reply).toMatchObject({ status: 'skipped', channel: 'sms', reasons: [{ code: 'lead_no_template' }] });

    const none = (await owner.put(`/v1/missed-calls/numbers/${line.id}`).send({ basis: 'none' }).expect(200)).body;
    expect(none).toMatchObject({ basis: 'none', callback: 'off' });
    const phone = mobile();
    phones.push(phone);
    await owner.post(`/v1/missed-calls/numbers/${line.id}/test`).send({ phone }).expect(200);
    const silent = await asAdmin(async (client) => (await client.query(`SELECT r.consent_basis, r.auto_reply_due_at FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.phone = $1`, [phone])).rows[0]);
    expect(silent).toEqual({ consent_basis: 'none', auto_reply_due_at: null });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'missed_call_number' AND record_id = $1`, [line.id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'update', 'receive', 'test']));
  });

  it('Agency (not this brand) and other companies get 404; a paused number refuses calls', async () => {
    expect((await agency.get('/v1/missed-calls/numbers').expect(200)).body.items.some((item: { id: string }) => item.id === line.id)).toBe(false);
    await desert.put(`/v1/missed-calls/numbers/${line.id}`).send({ status: 'paused' }).expect(404);
    await desert.post(`/v1/missed-calls/numbers/${line.id}/test`).send({}).expect(404);
    await owner.put(`/v1/missed-calls/numbers/${line.id}`).send({ status: 'paused' }).expect(200);
    await deliver(line.id, line.secret, { callId: 'c-9', from: mobile() }).expect(409);
  });

  it('click-to-WhatsApp: a message with an ad referral makes a lead with the ad (even where WhatsApp leads are off); a later one attaches to it', async () => {
    const phone = mobile();
    phones.push(phone);
    const conversations = app.get(ConversationsService);
    const database = app.get(Database);
    const referral = { sourceType: 'ad', sourceId: '120200000000222', sourceUrl: 'https://fb.me/mock-ad', headline: 'Diwali sofa sale', body: null, mediaType: 'image', ctwaClid: `clid-${unique()}` };
    await database.inTenant(LOTUS_ID, (client) => conversations.fromInbound(client, { brandId: brand, channel: 'whatsapp', phone, contactId: null, at: new Date(), text: 'Is the sofa still on offer?', referral }));
    await database.inTenant(LOTUS_ID, (client) => conversations.fromInbound(client, { brandId: brand, channel: 'whatsapp', phone, contactId: null, at: new Date(), text: 'And delivery to Pune?', referral: { ...referral, ctwaClid: `clid-${unique()}` } }));
    const leads = await asAdmin(async (client) => (await client.query(`SELECT r.id, r.source, r.ad, r.title, r.consent_basis, r.channel, r.conversation_id FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.whatsapp = $1`, [phone])).rows);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'click_to_whatsapp', consent_basis: 'service_reply_only', channel: 'whatsapp', title: 'Click-to-WhatsApp: Diwali sofa sale' });
    expect(leads[0].ad).toMatchObject({ platform: 'meta', kind: 'click_to_whatsapp', adId: '120200000000222', headline: 'Diwali sofa sale', sourceUrl: 'https://fb.me/mock-ad' });
    expect(leads[0].conversation_id).not.toBeNull();
    const masked = (await viewer.get(`/v1/leads/${leads[0].id}`).expect(200)).body;
    expect(masked.contact.phone).not.toBe(phone);
    expect(masked.ad.headline).toBe('Diwali sofa sale');

    // A message with no referral to a brand with WhatsApp leads off makes nothing.
    const other = mobile();
    phones.push(other);
    await database.inTenant(LOTUS_ID, (client) => conversations.fromInbound(client, { brandId: brand, channel: 'whatsapp', phone: other, contactId: null, at: new Date(), text: 'Hello' }));
    const none = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.whatsapp = $1`, [other])).rows[0].n);
    expect(none).toBe(0);
  });
});
