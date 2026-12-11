// M20-09: voice calls over the API — the caller ID and provider set-up (practice, Twilio, Exotel;
// key sealed, last 4 shown), a test call through the Compliance guard (calls consent, the UAE
// DNCR, the calling hours) and the Send Governor, the key menu (1: a lead through the lead intake,
// 2: calls consent withdrawn at once), the call ending on the timeline and in the event log, and the
// providers' signed callbacks (Twilio signature; each event once; TwiML for the key press).
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { DND_REGISTRY, type MockDndRegistry } from '../compliance/dnd-registry.js';
import { ConsentService } from '../contacts/consent.service.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { twilioSignature } from './voice-flow.js';
import { VoiceService } from './voice.service.js';

// 10:30 in Dubai: inside the UAE promotional window (09:00–18:00).
const MORNING = new Date('2027-03-10T06:30:00Z');
const EVENING = new Date('2027-03-10T16:00:00Z');
const TOKEN = 'a'.repeat(32);

describe('M20-09 voice calls with an IVR menu', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let ownerId: string;
  const brand = randomUUID();
  const twilioBrand = randomUUID();
  let person: string;
  let listed: string;
  let phone: string;
  const script = { language: 'ar', text: 'عرض نهاية الأسبوع: خصم 20%' };
  const company = (): CompanyContext => ({ tenantId: DESERT_BLOOM_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });
  const consent = (contactId: string, status: 'given' | 'withdrawn' = 'given') =>
    app.get(Database).inTenant(DESERT_BLOOM_ID, (client) => app.get(ConsentService).record(client, { contactId, purpose: 'calls', status, source: 'form', proof: 'Voice test', recordedBy: null }));

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    ownerId = (await asAdmin((admin) => admin.query(`SELECT id FROM identity.users WHERE email = $1`, [DESERT_OWNER]))).rows[0].id;
    await asAdmin((admin) => admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $3, $4), ($2, $3, $5)`, [brand, twilioBrand, DESERT_BLOOM_ID, `Voice ${brand.slice(0, 6)}`, `Twilio ${twilioBrand.slice(0, 6)}`]));
    const tag = brand.slice(0, 4).replace(/\D/g, '1').padEnd(4, '1');
    phone = `+97155${tag}321`;
    person = (await owner.post('/v1/contacts').send({ firstName: 'Huda', lastName: 'Voice', phone, brandIds: [brand, twilioBrand] }).expect(201)).body.id;
    const listedPhone = `+97155${tag}322`;
    listed = (await owner.post('/v1/contacts').send({ firstName: 'Khalid', lastName: 'Voice', phone: listedPhone, brandIds: [brand] }).expect(201)).body.id;
    (app.get(DND_REGISTRY) as MockDndRegistry).add('DNCR', listedPhone);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[brand, twilioBrand]]));
    await app?.close();
  });

  it('Settings › Channels › Voice: practice, Twilio or Exotel with a caller ID; the key sealed (last 4); tested; audited', async () => {
    const empty = (await owner.get('/v1/channels/voice/setup').expect(200)).body;
    expect(empty.providers.map((item: { id: string }) => item.id)).toEqual(['practice', 'twilio', 'exotel']);
    const missing = (await owner.put(`/v1/channels/voice/setup/${twilioBrand}`).send({ provider: 'twilio', mode: 'live', settings: { accountSid: 'nope' }, key: TOKEN }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(missing).toEqual(expect.arrayContaining(['settings.accountSid', 'settings.callerId']));
    const twilio = (await owner.put(`/v1/channels/voice/setup/${twilioBrand}`).send({ provider: 'twilio', mode: 'live', settings: { accountSid: `AC${'0'.repeat(32)}`, callerId: '+97145550100' }, key: TOKEN }).expect(200)).body;
    expect(twilio).toMatchObject({ provider: 'twilio', mode: 'live', keyEnding: 'aaaa' });
    expect(JSON.stringify((await owner.get('/v1/channels/voice/setup').expect(200)).body)).not.toContain(TOKEN);
    // Live with the company's Live sending switch off: refused before any provider is called.
    expect((await owner.post(`/v1/channels/voice/setup/${twilioBrand}/test`).expect(200)).body).toMatchObject({ status: 'failed', testCode: 'live_sending_off' });
    await owner.put(`/v1/channels/voice/setup/${twilioBrand}`).send({ provider: 'exotel', mode: 'live', settings: { accountSid: 'desert1', subdomain: 'api.exotel.com', callerId: '08047112233', flowUrl: 'https://evil.example/flow' }, key: 'abcdefgh:ijklmnop' }).expect(400);
    const practice = (await owner.put(`/v1/channels/voice/setup/${brand}`).send({ provider: 'practice', settings: { callerId: '+97145550101' } }).expect(200)).body;
    expect(practice).toMatchObject({ provider: 'practice', mode: 'mock', practice: true });
    expect((await owner.post(`/v1/channels/voice/setup/${brand}/test`).expect(200)).body).toMatchObject({ status: 'connected' });
    const audit = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'channel_provider' AND record_id = $2`, [DESERT_BLOOM_ID, practice.id]))).rows[0].n;
    expect(audit).toBe(2);
  });

  it('a test call through the guard: no calls consent, the DNCR and the calling hours block it; with consent it rings', async () => {
    const voice = app.get(VoiceService);
    await owner.post('/v1/channels/voice/test-call').send({ brandId: brand, contactId: person, script: { language: 'fr', text: '' } }).expect(400);
    await owner.post('/v1/channels/voice/test-call').send({ brandId: brand, contactId: person, script: { language: 'en', recordingUrl: 'http://insecure.example/a.mp3' } }).expect(400);
    expect(await voice.testCall(company(), { brandId: brand, contactId: person, script }, 'en', MORNING)).toMatchObject({ status: 'blocked', failure: expect.stringContaining('consent_missing') });
    await consent(person);
    await consent(listed);
    expect((await voice.testCall(company(), { brandId: brand, contactId: listed, script }, 'en', MORNING)).failure).toContain('dnd_registered');
    expect((await voice.testCall(company(), { brandId: brand, contactId: person, script }, 'en', EVENING)).failure).toMatch(/outside_promotional_window/);
    const call = await voice.testCall(company(), { brandId: brand, contactId: person, script }, 'en', MORNING);
    expect(call).toMatchObject({ status: 'ringing', channel: 'voice', content: { language: 'ar' } });
    expect((call.compliance as { governor?: { decision: string } }).governor?.decision).toBe('allow');
    // A service call is not held by the promotional hours.
    expect((await voice.testCall(company(), { brandId: brand, contactId: person, category: 'service', script }, 'en', EVENING)).status).toBe('ringing');
  });

  it('the key menu (practice): 1 makes a lead once, 2 withdraws calls consent at once; the ending is on the timeline and in the event log', async () => {
    const items = (await owner.get(`/v1/channels/voice/messages?brandId=${brand}`).expect(200)).body.items as { id: string; status: string; contactId: string }[];
    const call = items.find((item) => item.status === 'ringing')!;
    const simulate = (event: string) => owner.post(`/v1/channels/messages/${call.id}/simulate`).send({ event }).expect(200);
    expect((await simulate('answered')).body.status).toBe('answered');
    await simulate('key1');
    await simulate('key1');
    const leads = (await asAdmin((admin) => admin.query(`SELECT source, consent_basis FROM pipeline.records WHERE contact_id = $1 AND kind = 'lead' AND source = 'voice_ivr'`, [person]))).rows;
    expect(leads).toEqual([{ source: 'voice_ivr', consent_basis: 'service_reply_only' }]);
    await simulate('key2');
    const latest = (await asAdmin((admin) => admin.query(`SELECT status, source FROM contacts.consent_records WHERE contact_id = $1 AND purpose = 'calls' ORDER BY recorded_at DESC, occurred_at DESC LIMIT 1`, [person]))).rows[0];
    expect(latest).toEqual({ status: 'withdrawn', source: 'stop_keyword' });
    expect((await simulate('completed')).body.status).toBe('completed');
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type, summary FROM contacts.events WHERE contact_id = $1 AND channel = 'voice' AND type = 'call_completed'`, [person]))).rows;
    expect(timeline).toHaveLength(1);
    expect(timeline[0].summary).toMatchObject({ status: 'completed', duration: 35 });
    let logged = 0;
    for (let round = 0; round < 40 && logged < 1; round += 1) {
      logged = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM eventlog.events WHERE tenant_id = $1 AND contact_id = $2 AND name = 'voice.completed'`, [DESERT_BLOOM_ID, person]))).rows[0].n;
      if (logged < 1) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(logged).toBe(1);
    // Calls consent is now withdrawn: the next call is blocked.
    expect((await app.get(VoiceService).testCall(company(), { brandId: brand, contactId: person, script }, 'en', MORNING)).status).toBe('blocked');
  });

  it('Twilio callbacks: signed (a wrong signature is refused), each event once; the key press is answered with TwiML', async () => {
    const row = (await asAdmin((admin) => admin.query<ProviderRow>(`SELECT * FROM channels.providers WHERE brand_id = $1 AND channel = 'voice'`, [twilioBrand]))).rows[0]!;
    const callSid = `CA${randomUUID().replace(/-/g, '')}`;
    await asAdmin((admin) =>
      admin.query(
        `INSERT INTO channels.messages (tenant_id, brand_id, channel, provider_id, provider, contact_id, kind, category, status, content, provider_message_id)
         VALUES ($1, $2, 'voice', $3, 'twilio', $4, 'test', 'service', 'ringing', $5, $6)`,
        [DESERT_BLOOM_ID, twilioBrand, row.id, person, JSON.stringify({ language: 'en', text: 'Your order is ready', recordingUrl: null }), callSid],
      ),
    );
    const base = app.get(ChannelProvidersService).webhookUrl(row.id);
    const post = (query: string, form: Record<string, string>, signature?: string) =>
      request(app.getHttpServer())
        .post(`/v1/channels/webhooks/${row.id}?${query}`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('X-Twilio-Signature', signature ?? twilioSignature(TOKEN, `${base}?${query}`, form))
        .send(new URLSearchParams(form).toString());
    const answered = { CallSid: callSid, CallStatus: 'in-progress' };
    expect((await post('kind=status', answered).expect(200)).body).toMatchObject({ received: 1, applied: 1 });
    expect((await post('kind=status', answered).expect(200)).body).toMatchObject({ applied: 0 });
    await post('kind=status', answered, 'bad').expect(401);
    const key = await post('kind=gather', { CallSid: callSid, Digits: '9' }).expect(200);
    expect(key.headers['content-type']).toContain('text/xml');
    expect(key.text).toContain('<Gather');
    expect((await post('kind=status', { CallSid: callSid, CallStatus: 'completed', CallDuration: '42' }).expect(200)).body).toMatchObject({ applied: 1 });
    const done = (await asAdmin((admin) => admin.query('SELECT status, details FROM channels.messages WHERE provider_message_id = $1', [callSid]))).rows[0];
    expect(done).toMatchObject({ status: 'completed', details: { digit: '9', duration: 42 } });
  });
});
