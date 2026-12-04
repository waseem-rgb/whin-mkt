import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { LANGUAGES } from '../../errors/messages.js';
import { FAILURE_REASONS } from './link-types.js';
import { ALL_REASON_MESSAGES, reasonMessage } from './reason-messages.js';
import { IntegrationsService, normalisedUrl } from './integrations.service.js';
import { lastFour, SecretBox } from './secret-box.js';
import { normaliseAmount } from './money.js';
import { WEBHOOK_LIMITS } from './webhook-limits.js';
import { signWebhookBody, verifyWebhookSignature } from './webhook-signature.js';

const FINANCE_KEY = 'whk_test_ab12cd34_SecretPartNeverShown_WXYZ';

describe('secrets at rest (M00-10)', () => {
  const box = new SecretBox('a-test-integrations-key-of-at-least-32-chars');

  it('round trip: sealed values open again, only in their own place and with the same key', () => {
    const sealed = box.seal(FINANCE_KEY, 'tenant-a/finance/credential');
    expect(sealed).not.toContain(FINANCE_KEY);
    expect(sealed).not.toContain('SecretPart');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(box.open(sealed, 'tenant-a/finance/credential')).toBe(FINANCE_KEY);
    // Every seal uses a new nonce.
    expect(box.seal(FINANCE_KEY, 'tenant-a/finance/credential')).not.toBe(sealed);
    // Copied to another company's row, changed, or opened with another key: refused.
    expect(() => box.open(sealed, 'tenant-b/finance/credential')).toThrow();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => box.open(parts.join('.'), 'tenant-a/finance/credential')).toThrow();
    expect(() => new SecretBox('another-test-integrations-key-32-chars-long').open(sealed, 'tenant-a/finance/credential')).toThrow();
    expect(lastFour(FINANCE_KEY)).toBe('WXYZ');
  });

  it('every reason code has English, Arabic and Hindi text', () => {
    for (const reason of [...FAILURE_REASONS, 'connected'] as const) {
      for (const language of LANGUAGES) expect(ALL_REASON_MESSAGES[reason][language].length).toBeGreaterThan(5);
    }
    expect(reasonMessage('credential_rejected', 'ar', 'live')).toContain('مفتاح API');
    expect(reasonMessage('connected', 'hi', 'mock')).toContain('मॉक');
  });

  it('Finance amounts: 4-decimal strings become the currency’s decimals; extra non-zero digits are refused, never rounded', () => {
    expect(normaliseAmount('354000.0000', 'INR')).toEqual({ amount: '354000.00', currency: 'INR' });
    expect(normaliseAmount('1312.5000', 'AED')).toEqual({ amount: '1312.50', currency: 'AED' });
    expect(normaliseAmount('1.2500', 'KWD')).toEqual({ amount: '1.250', currency: 'KWD' });
    expect(normaliseAmount('-0.0000', 'INR')).toEqual({ amount: '0.00', currency: 'INR' });
    expect(() => normaliseAmount('10.0050', 'INR')).toThrow(/more decimals/);
    expect(() => normaliseAmount('1e5', 'INR')).toThrow();
  });

  it('signatures: good, tampered, too old, malformed (5-minute window either side)', () => {
    const t0 = new Date('2026-12-01T10:00:00Z');
    const header = signWebhookBody(['whsec_one'], '{"id":"e1"}', t0);
    expect(verifyWebhookSignature(header, '{"id":"e1"}', ['whsec_one'], t0)).toEqual({ ok: true });
    expect(verifyWebhookSignature(header, '{"id":"e2"}', ['whsec_one'], t0)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyWebhookSignature(header, '{"id":"e1"}', ['whsec_two'], t0)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyWebhookSignature(header, '{"id":"e1"}', ['whsec_one'], new Date(t0.getTime() + 4 * 60_000))).toEqual({ ok: true });
    expect(verifyWebhookSignature(header, '{"id":"e1"}', ['whsec_one'], new Date(t0.getTime() + 6 * 60_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(verifyWebhookSignature('nonsense', '{}', ['whsec_one'], t0)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyWebhookSignature(undefined, '{}', ['whsec_one'], t0)).toEqual({ ok: false, reason: 'malformed' });
  });
});

describe('links to WHIN-Finance and WHIN-CRM (M00-10)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let desertOwner: request.Agent;
  let fake: Server;
  let fakeUrl: string;
  /** What the fake live Finance answers to the handshake read. */
  let handshakeStatus = 200;
  const seenAuthorization: string[] = [];
  const printed: string[] = [];

  beforeAll(async () => {
    // Everything the API prints during these tests is kept, to prove keys are never in it.
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
        printed.push(String(chunk));
        return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write);
    }
    // A stand-in for the real WHIN-Finance on this machine only (never the real app).
    fake = createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', version: '1.8.0' }));
        return;
      }
      seenAuthorization.push(String(req.headers.authorization));
      res.writeHead(handshakeStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [], page: { nextCursor: null } }));
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const port = (fake.address() as AddressInfo).port;
    fakeUrl = `http://127.0.0.1:${port}`;
    // Local mode: only these addresses on this machine may be called (url-policy.ts). Port 9 is
    // closed (nothing answers there).
    process.env.INTEGRATIONS_ALLOW_PRIVATE_HOSTS = `127.0.0.1:${port},localhost:${port},localhost:4000,127.0.0.1:9`;
    process.env.API_PUBLIC_URL = 'https://api.mkt.example';

    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
    await new Promise((resolve) => fake.close(resolve));
  });

  const webhook = (path: string) => request(app.getHttpServer()).post(path);

  it('before anything is saved both links show "Not connected" in mock mode', async () => {
    const list = await owner.get('/v1/integrations').expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ system: 'finance', id: null, mode: 'mock', status: 'not_connected', apiKeyLast4: null }),
      expect.objectContaining({ system: 'crm', id: null, mode: 'mock', status: 'not_connected' }),
    ]);
    await owner.get('/v1/integrations/hr').expect(404);
    await owner.post('/v1/integrations/finance/test').expect(409);
  });

  it('the key is stored encrypted and never returned: only its last 4 characters', async () => {
    const saved = await owner.put('/v1/integrations/finance').send({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: FINANCE_KEY }).expect(200);
    expect(saved.body).toMatchObject({ system: 'finance', mode: 'mock', baseUrl: 'http://localhost:4000', apiKeyLast4: 'WXYZ', status: 'not_connected', hasWebhookSecret: true });
    expect(saved.body.webhookUrl).toBe(`https://api.mkt.example/v1/integrations/finance/webhooks?connection=${saved.body.id}`);
    expect(JSON.stringify(saved.body)).not.toContain('SecretPart');

    const stored = await asAdmin((client) => client.query('SELECT credential_encrypted, credential_last4, webhook_secret_encrypted FROM integrations.connections WHERE tenant_id = $1', [LOTUS_ID]));
    expect(stored.rows[0].credential_encrypted).toMatch(/^v1\./);
    expect(stored.rows[0].credential_encrypted).not.toContain('SecretPart');
    expect(stored.rows[0].webhook_secret_encrypted).toMatch(/^v1\./);
    expect(stored.rows[0].credential_last4).toBe('WXYZ');

    for (const path of ['/v1/integrations', '/v1/integrations/finance']) {
      const read = await marketer.get(path).expect(200);
      expect(JSON.stringify(read.body)).not.toContain('SecretPart');
    }
    // Leaving the key out keeps it while mode and address origin stay the same.
    const kept = await owner.put('/v1/integrations/finance').send({ mode: 'mock', baseUrl: 'HTTP://LOCALHOST:4000/' }).expect(200);
    expect(kept.body).toMatchObject({ apiKeyLast4: 'WXYZ', baseUrl: 'http://localhost:4000' });
  });

  it('a saved key is never sent somewhere new: changing mode or address origin needs the key again (422)', async () => {
    for (const change of [{ mode: 'live', baseUrl: 'http://localhost:4000' }, { mode: 'mock', baseUrl: 'https://93.184.216.34' }, { mode: 'mock', baseUrl: null }]) {
      const refused = await owner.put('/v1/integrations/finance').send(change).expect(422);
      expect(refused.body.error.code).toBe('credential_required');
      expect(refused.body.error.fields).toEqual([expect.objectContaining({ field: 'apiKey', code: 'credential_required' })]);
    }
    const unchanged = await owner.get('/v1/integrations/finance').expect(200);
    expect(unchanged.body).toMatchObject({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKeyLast4: 'WXYZ' });
  });

  it('SSRF: loopback, private, link-local and other internal addresses are refused with one generic code', async () => {
    const bad = [
      'http://127.0.0.1',
      'http://127.0.0.1:4001',
      'http://2130706433',
      'http://0x7f000001',
      'http://[::1]:4000',
      'http://[::ffff:127.0.0.1]',
      'http://169.254.169.254',
      'http://10.0.0.5',
      'http://172.16.0.1',
      'http://192.168.1.10',
      'http://100.64.0.1',
      'http://0.0.0.0',
      'http://localhost',
      'http://localhost:4001',
      'ftp://finance.example.com',
      'https://user:pw@finance.example.com',
    ];
    for (const baseUrl of bad) {
      const refused = await owner.put('/v1/integrations/crm').send({ mode: 'live', baseUrl, apiKey: 'crm-good-key-5678' });
      expect(refused.status, baseUrl).toBe(400);
      expect(refused.body.error.fields, baseUrl).toEqual([expect.objectContaining({ field: 'baseUrl', code: 'address_not_allowed' })]);
    }
  });

  it('the address is checked again on every call, and production allows https public addresses only', async () => {
    const { checkAddress } = await import('./url-policy.js');
    const production = { production: true, allowPrivateHosts: ['localhost:4000'] };
    await expect(checkAddress('http://93.184.216.34', production)).rejects.toThrow();
    // The allow-list does nothing in production.
    await expect(checkAddress('https://localhost:4000', production)).rejects.toThrow();
    await expect(checkAddress('https://93.184.216.34/api', production)).resolves.toMatchObject({ address: '93.184.216.34' });
    // A row that somehow holds an internal address (written behind the API's back) is refused on Test.
    await owner.put('/v1/integrations/crm').send({ mode: 'live', baseUrl: fakeUrl, apiKey: 'crm-good-key-5678' }).expect(200);
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET base_url = 'http://169.254.169.254' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    const test = await owner.post('/v1/integrations/crm/test').expect(200);
    expect(test.body).toMatchObject({ ok: false, reason: 'address_not_allowed' });
    await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-good-key-5678' }).expect(200);
  });

  it('checks every field and names each problem', async () => {
    const refused = await owner.put('/v1/integrations/finance').send({ mode: 'real', baseUrl: 'ftp://x', apiKey: 'a b' }).expect(400);
    const fields = Object.fromEntries(refused.body.error.fields.map((field: { field: string; code: string }) => [field.field, field.code]));
    expect(fields).toEqual({ mode: 'invalid_choice', baseUrl: 'address_not_allowed', apiKey: 'integration_key_invalid' });
    await owner.put('/v1/integrations/finance').send({ mode: 'live', baseUrl: 'https://user:pw@finance.example.com' }).expect(400);
    await owner.put('/v1/integrations/finance').send({ baseUrl: 'https://finance.example.com' }).expect(400);
  });

  it('test button, mock mode: success marks Connected; a refused key marks Failed with a reason code', async () => {
    const ok = await owner.post('/v1/integrations/finance/test').expect(200);
    expect(ok.body).toMatchObject({ ok: true, reason: 'connected', message: 'Connected to the built-in sample service (mock mode).' });
    expect(ok.body.connection).toMatchObject({ status: 'connected', statusReason: null });
    expect(ok.body.connection.lastTestedAt).toBe(ok.body.testedAt);

    await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-invalid-key-1234' }).expect(200);
    const failed = await owner.post('/v1/integrations/crm/test').expect(200);
    expect(failed.body).toMatchObject({ ok: false, reason: 'credential_rejected' });
    expect(failed.body.connection).toMatchObject({ status: 'failed', statusReason: 'credential_rejected', apiKeyLast4: '1234' });
    // Hindi for a person whose saved language is Hindi (the reason text comes from the API).
    await asAdmin((client) => client.query(`UPDATE identity.users SET preferred_language = 'hi' WHERE email = $1`, [LOTUS_OWNER]));
    const hindi = await owner.get('/v1/integrations/crm').expect(200);
    expect(hindi.body.statusMessage).toBe(ALL_REASON_MESSAGES.credential_rejected.hi);
    await asAdmin((client) => client.query(`UPDATE identity.users SET preferred_language = 'en' WHERE email = $1`, [LOTUS_OWNER]));
    // A changed key needs a new test.
    const fixed = await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-good-key-5678' }).expect(200);
    expect(fixed.body).toMatchObject({ status: 'not_connected', statusReason: null });
    await owner.post('/v1/integrations/crm/test').expect(200);
  });

  it('test button, live stub: health + handshake with the key; refused, missing rights, not reachable, not set up', async () => {
    await owner.put('/v1/integrations/finance').send({ mode: 'live', baseUrl: fakeUrl, apiKey: FINANCE_KEY }).expect(200);
    handshakeStatus = 200;
    const ok = await owner.post('/v1/integrations/finance/test').expect(200);
    expect(ok.body).toMatchObject({ ok: true, reason: 'connected', connection: { status: 'connected', mode: 'live' } });
    expect(seenAuthorization.at(-1)).toBe(`Bearer ${FINANCE_KEY}`);

    handshakeStatus = 401;
    expect((await owner.post('/v1/integrations/finance/test').expect(200)).body).toMatchObject({ ok: false, reason: 'credential_rejected', connection: { status: 'failed' } });
    handshakeStatus = 403;
    expect((await owner.post('/v1/integrations/finance/test').expect(200)).body.reason).toBe('permission_missing');
    handshakeStatus = 200;

    // A strange answer and no answer look the same from outside (no network mapping).
    handshakeStatus = 500;
    expect((await owner.post('/v1/integrations/finance/test').expect(200)).body.reason).toBe('not_reachable');
    handshakeStatus = 200;
    await owner.put('/v1/integrations/finance').send({ mode: 'live', baseUrl: 'http://127.0.0.1:9', apiKey: FINANCE_KEY }).expect(200);
    expect((await owner.post('/v1/integrations/finance/test').expect(200)).body.reason).toBe('not_reachable');
    await owner.put('/v1/integrations/finance').send({ mode: 'live', baseUrl: null, apiKey: FINANCE_KEY }).expect(200);
    expect((await owner.post('/v1/integrations/finance/test').expect(200)).body.reason).toBe('not_configured');

    // Live mode does nothing else yet: sync and every adapter call say so clearly.
    const sync = await owner.post('/v1/integrations/finance/sync').expect(501);
    expect(sync.body.error.code).toBe('integration_live_not_ready');
    const finance = await app.get(IntegrationsService).finance(LOTUS_ID);
    expect(finance.mode).toBe('live');
    await expect(finance.listInvoices(null)).rejects.toMatchObject({ status: 501, code: 'integration_live_not_ready' });
    await owner.put('/v1/integrations/finance').send({ mode: 'mock', apiKey: FINANCE_KEY }).expect(200);
  });

  it('Sync now (mock): pulls every data type since the cursor and records counts and time', async () => {
    const first = await owner.post('/v1/integrations/finance/sync').expect(200);
    expect(first.body).toMatchObject({ ok: true, counts: { purchaseOrders: 3, bills: 4, cardSpend: 5, invoices: 6, payments: 4 } });
    expect(first.body.connection).toMatchObject({ status: 'connected', lastSyncCounts: first.body.counts, totalCounts: first.body.counts });
    expect(first.body.connection.lastSyncedAt).toBeTruthy();
    // Nothing new since the cursor: zero this time, totals unchanged.
    const again = await owner.post('/v1/integrations/finance/sync').expect(200);
    expect(again.body.counts).toEqual({ purchaseOrders: 0, bills: 0, cardSpend: 0, invoices: 0, payments: 0 });
    expect(again.body.connection.totalCounts.invoices).toBe(6);

    // The CRM mock seeds its samples only when it holds nothing for the company: other files (and the
    // sample data's CRM lead) may have left records, so start it empty here (as contacts.test does).
    await asAdmin((client) => client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    const crm = await owner.post('/v1/integrations/crm/sync').expect(200);
    expect(crm.body.counts).toEqual({ contacts: 5, companies: 3, dealStageChanges: 5 });
  });

  it('mock data per company: INR for the Indian company, AED for the UAE one, money as decimal strings', async () => {
    const service = app.get(IntegrationsService);
    const lotus = await (await service.finance(LOTUS_ID)).listInvoices(null);
    const desert = await (await service.finance(DESERT_BLOOM_ID)).listInvoices(null);
    expect(lotus.items[0]!.total).toEqual({ amount: '354000.00', currency: 'INR' });
    expect(desert.items[0]!.total).toEqual({ amount: '15750.00', currency: 'AED' });
    expect(lotus.items.every((invoice) => typeof invoice.total.amount === 'string')).toBe(true);
    // Tax as the mock WHIN-Finance charged it, labelled from the country pack; subtotal + tax = total.
    expect(lotus.items[0]).toMatchObject({ subtotal: { amount: '300000.00', currency: 'INR' }, tax: { label: 'GST', rate: '18.00', amount: { amount: '54000.00', currency: 'INR' } } });
    expect(desert.items[0]).toMatchObject({ subtotal: { amount: '15000.00', currency: 'AED' }, tax: { label: 'VAT', rate: '5.00', amount: { amount: '750.00', currency: 'AED' } } });
    const cents = (amount: string) => BigInt(amount.replace('.', ''));
    for (const invoice of [...lotus.items, ...desert.items]) expect(cents(invoice.subtotal.amount) + cents(invoice.tax.amount.amount)).toBe(cents(invoice.total.amount));
    const bills = await (await service.finance(DESERT_BLOOM_ID)).listBills(null);
    for (const bill of bills.items) expect(cents(bill.subtotal.amount) + cents(bill.tax.amount.amount)).toBe(cents(bill.total.amount));
    // Paging with a cursor: two at a time, no repeats.
    const page1 = await (await service.finance(LOTUS_ID)).listInvoices(null, 2);
    const page2 = await (await service.finance(LOTUS_ID)).listInvoices(page1.nextCursor, 2);
    expect(page1.hasMore).toBe(true);
    expect(page2.items.map((item) => item.id)).toEqual(['inv-3', 'inv-4']);
  });

  it('mock writes are idempotent by reference and show up after old cursors', async () => {
    const service = app.get(IntegrationsService);
    const finance = await service.finance(LOTUS_ID);
    const budget = { reference: 'plan-line-1', costCentreCode: 'MKT-01', name: 'Diwali 2026', periodStart: '2026-10-01', periodEnd: '2026-11-30', amount: { amount: '500000.00', currency: 'INR' } };
    const made = await finance.createCostCentreBudget(budget);
    expect(await finance.createCostCentreBudget(budget)).toEqual(made);

    const crm = await service.crm(LOTUS_ID);
    const before = await crm.listContacts(null, 500);
    const contact = { marketingContactId: 'mc-1', firstName: 'Kavya', lastName: 'Menon', email: 'kavya@example.in', phone: '+919900112233', companyId: null, country: 'IN' };
    const one = await crm.upsertContact(contact);
    const two = await crm.upsertContact({ ...contact, lastName: 'Menon-Rao' });
    expect(two.id).toBe(one.id);
    const after = await crm.listContacts(before.nextCursor);
    expect(after.items).toEqual([expect.objectContaining({ id: one.id, lastName: 'Menon-Rao' })]);

    const lead = { marketingLeadId: 'lead-1', contactId: one.id, score: 82, campaignId: 'diwali-2026', source: 'form', note: null };
    expect((await crm.handOffLead(lead)).dealId).toBe((await crm.handOffLead(lead)).dealId);
    const task = await crm.createTask({ reference: 'task-1', contactId: one.id, title: 'Call back', dueAt: '2026-12-02T05:00:00.000Z', assigneeEmail: null });
    expect(task.status).toBe('open');
    // Another company's mock never sees these.
    const desertContacts = await (await service.crm(DESERT_BLOOM_ID)).listContacts(null, 500);
    expect(desertContacts.items.some((item) => item.firstName === 'Kavya')).toBe(false);
  });

  describe('inbound webhooks', () => {
    let secret: string;
    let connectionId: string;
    let path: string;
    const event = (id: string, type = 'invoice.posted') =>
      JSON.stringify({ id, type, apiVersion: 'v1', createdAt: '2026-12-01T09:00:00.000Z', data: { object: 'invoice', id: 'inv-9', total: '1180.0000', currency: 'INR' } });

    beforeAll(async () => {
      secret = (await owner.post('/v1/integrations/finance/webhook-secret').expect(200)).body.secret;
      expect(secret).toMatch(/^whsec_/);
      connectionId = (await owner.get('/v1/integrations/finance').expect(200)).body.id;
      path = `/v1/integrations/finance/webhooks?connection=${connectionId}`;
    });

    it('a good signature is accepted without a session or Origin, and stored once', async () => {
      const body = event('evt_good_1');
      const accepted = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).set('Whinora-Event-Id', 'evt_good_1').send(body).expect(200);
      expect(accepted.body).toEqual({ received: true, duplicate: false });
      const events = await owner.get('/v1/integrations/finance/events').expect(200);
      expect(events.body.items[0]).toMatchObject({ eventId: 'evt_good_1', type: 'invoice.posted', status: 'received', occurredAt: '2026-12-01T09:00:00.000Z', data: { id: 'inv-9', total: '1180.0000', currency: 'INR' } });
    });

    it('replayed: the same event id again is acknowledged but never stored twice (idempotent inbox)', async () => {
      const body = event('evt_good_1');
      const replay = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(200);
      expect(replay.body).toEqual({ received: true, duplicate: true });
      const rows = await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM integrations.inbox_events WHERE event_id = 'evt_good_1'`));
      expect(rows.rows[0].n).toBe(1);
      expect((await owner.get('/v1/integrations/finance').expect(200)).body.eventsReceived).toBe(1);
    });

    it('a bad, missing or expired signature is refused (401) and nothing is stored', async () => {
      const body = event('evt_bad_1');
      const wrong = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody(['whsec_wrong'], body)).send(body).expect(401);
      expect(wrong.body.error.code).toBe('webhook_signature_invalid');
      const tampered = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(event('evt_bad_2')).expect(401);
      expect(tampered.body.error.code).toBe('webhook_signature_invalid');
      await webhook(path).set('Content-Type', 'application/json').send(body).expect(401);
      const old = signWebhookBody([secret], body, new Date(Date.now() - 6 * 60_000));
      const expired = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', old).send(body).expect(401);
      expect(expired.body.error.code).toBe('webhook_signature_expired');
      // No connection, an unknown one, or the wrong system: the same answer.
      await webhook('/v1/integrations/finance/webhooks').set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(401);
      await webhook(`/v1/integrations/crm/webhooks?connection=${connectionId}`).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(401);
      const rows = await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM integrations.inbox_events WHERE event_id LIKE 'evt_bad_%'`));
      expect(rows.rows[0].n).toBe(0);
    });

    it('a signed body that is not an event is 400; unknown types are kept as ignored; JSON only', async () => {
      const notEvent = JSON.stringify({ hello: 'world' });
      await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], notEvent)).send(notEvent).expect(400);
      const odd = event('evt_odd_1', 'stock.moved');
      await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], odd)).send(odd).expect(200);
      const events = await owner.get('/v1/integrations/finance/events').expect(200);
      const odd1 = events.body.items.find((item: { eventId: string }) => item.eventId === 'evt_odd_1');
      expect(odd1.status).toBe('ignored');
      // R1 CW-5: an unknown type keeps only its type and id, never its payload.
      expect(odd1.data).toEqual({});
      const stored = await asAdmin((client) => client.query(`SELECT data FROM integrations.inbox_events WHERE event_id = 'evt_odd_1'`));
      expect(stored.rows[0].data).toEqual({});
      await webhook(path).set('Content-Type', 'text/plain').set('Whinora-Signature', signWebhookBody([secret], odd)).send(odd).expect(415);
    });

    it('only the webhook address is exempt from the same-origin guard and the session', async () => {
      const outside = request(app.getHttpServer());
      await outside.post('/v1/integrations/finance/test').set('Content-Type', 'application/json').send('{}').expect(403);
      await outside.post('/v1/integrations/finance/sync').set('Origin', ORIGIN).set('Content-Type', 'application/json').send('{}').expect(401);
      await outside.put('/v1/integrations/finance/webhooks').set('Content-Type', 'application/json').send('{}').expect(403);
    });

    it('a rolled secret replaces the old one at once', async () => {
      const newSecret = (await owner.post('/v1/integrations/finance/webhook-secret').expect(200)).body.secret;
      const body = event('evt_after_roll');
      await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(401);
      await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([newSecret], body)).send(body).expect(200);
      secret = newSecret;
    });

    it('R1 CW-5: payloads are shown to those who manage the connection only', async () => {
      const own = await owner.get('/v1/integrations/finance/events').expect(200);
      expect(own.body.items.find((item: { eventId: string }) => item.eventId === 'evt_good_1').data).toBeDefined();
      const read = await marketer.get('/v1/integrations/finance/events').expect(200);
      expect(read.body.items.length).toBeGreaterThan(0);
      for (const item of read.body.items) expect(item).not.toHaveProperty('data');
    });

    it('R1 CW-4: bad signatures cannot use up the real sender\'s limit for the connection', async () => {
      await resetSignInLimits();
      const saved = { ...WEBHOOK_LIMITS };
      try {
        WEBHOOK_LIMITS.perConnection = 3;
        WEBHOOK_LIMITS.failedPerAddress = 2;
        const body = event('evt_flood');
        for (let i = 0; i < 2; i++) {
          await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody(['whsec_wrong'], body)).send(body).expect(401);
        }
        // The flooding address is now refused…
        await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody(['whsec_wrong'], body)).send(body).expect(429);
        // …but the failures did not count against the connection: the real sender still gets in.
        await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'integrations:webhook-failed:%'`));
        for (let i = 0; i < 5; i++) {
          await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody(['whsec_wrong'], body)).send(body).expect(i < 2 ? 401 : 429);
        }
        await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'integrations:webhook-failed:%'`));
        await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(200);
      } finally {
        Object.assign(WEBHOOK_LIMITS, saved);
        await resetSignInLimits();
      }
    });

    it('limits: per connection and per sending address, 429 with Retry-After', async () => {
      await resetSignInLimits();
      const saved = { ...WEBHOOK_LIMITS };
      try {
        WEBHOOK_LIMITS.perConnection = 3;
        for (let i = 1; i <= 3; i++) {
          const body = event(`evt_limit_${i}`);
          await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(200);
        }
        const body = event('evt_limit_4');
        const limited = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], body)).send(body).expect(429);
        expect(limited.body.error.code).toBe('too_many_requests');
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        // Per address: even unknown connections count against the sender.
        await resetSignInLimits();
        WEBHOOK_LIMITS.perConnection = 120;
        WEBHOOK_LIMITS.perAddress = 2;
        await webhook('/v1/integrations/finance/webhooks').set('Content-Type', 'application/json').send('{}').expect(401);
        await webhook('/v1/integrations/finance/webhooks').set('Content-Type', 'application/json').send('{}').expect(401);
        const byAddress = await webhook('/v1/integrations/finance/webhooks').set('Content-Type', 'application/json').send('{}').expect(429);
        expect(byAddress.headers['retry-after']).toBeDefined();
      } finally {
        Object.assign(WEBHOOK_LIMITS, saved);
        await resetSignInLimits();
      }
    });

    it('a body over 256 KB is refused with 413 payload_too_large', async () => {
      const big = JSON.stringify({ id: 'evt_big', type: 'ping', data: { pad: 'x'.repeat(300 * 1024) } });
      const refused = await webhook(path).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([secret], big)).send(big).expect(413);
      expect(refused.body.error).toMatchObject({ code: 'payload_too_large', message: 'The request is too large.' });
    });

    it('the mock service sends a signed sample event through the same path (mock mode only)', async () => {
      const sent = await owner.post('/v1/integrations/finance/mock-event').expect(200);
      expect(sent.body).toMatchObject({ type: 'invoice.posted', duplicate: false });
      const events = await owner.get('/v1/integrations/finance/events').expect(200);
      expect(events.body.items[0]).toMatchObject({ eventId: sent.body.eventId, status: 'received' });
      const crm = await owner.post('/v1/integrations/crm/mock-event').expect(200);
      expect(crm.body.type).toBe('deal.stage_changed');
    });
  });

  it('company isolation: Desert Bloom never sees or uses Lotus Retail’s connections or events', async () => {
    // Start Desert Bloom with no links of its own (another test file may have left one behind).
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM integrations.inbox_events WHERE tenant_id = $1`, [DESERT_BLOOM_ID]);
      await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1`, [DESERT_BLOOM_ID]);
    });
    const lotus = (await owner.get('/v1/integrations/finance').expect(200)).body;
    const desert = await desertOwner.get('/v1/integrations').expect(200);
    expect(desert.body.items.every((item: { id: string | null; status: string }) => item.id === null && item.status === 'not_connected')).toBe(true);
    expect((await desertOwner.get('/v1/integrations/finance/events').expect(200)).body.items).toEqual([]);
    // Desert's own connection and secret cannot post into Lotus's inbox.
    await desertOwner.put('/v1/integrations/finance').send({ mode: 'mock' }).expect(200);
    const desertSecret = (await desertOwner.post('/v1/integrations/finance/webhook-secret').expect(200)).body.secret;
    const body = JSON.stringify({ id: 'evt_cross', type: 'invoice.posted', data: {} });
    await request(app.getHttpServer())
      .post(`/v1/integrations/finance/webhooks?connection=${lotus.id}`)
      .set('Content-Type', 'application/json')
      .set('Whinora-Signature', signWebhookBody([desertSecret], body))
      .send(body)
      .expect(401);
    // In the database too: inside Desert Bloom only its own row exists.
    const rows = await app.get(IntegrationsService)['database'].inTenant(DESERT_BLOOM_ID, (client) => client.query('SELECT tenant_id FROM integrations.connections'));
    expect(rows.rows.map((row: { tenant_id: string }) => row.tenant_id)).toEqual([DESERT_BLOOM_ID]);
  });

  it('audit log: every write logs one entry in its transaction, and never a key or secret', async () => {
    const entries = async (id: string) =>
      (
        await asAdmin((client) =>
          client.query(`SELECT action, actor_type, before, after FROM audit.entries WHERE record_type = 'integration' AND record_id = $1 ORDER BY occurred_at, id`, [id]),
        )
      ).rows as { action: string; actor_type: string; before: object | null; after: object | null }[];
    const key = 'crm_live_AuditSecretPart_9876';
    const created = await desertOwner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: key }).expect(200);
    const id = created.body.id;
    expect((await entries(id)).map((entry) => entry.action)).toEqual(['create']);
    await desertOwner.put('/v1/integrations/crm').send({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: key }).expect(200);
    await desertOwner.post('/v1/integrations/crm/test').expect(200);
    await desertOwner.post('/v1/integrations/crm/sync').expect(200);
    const secret = (await desertOwner.post('/v1/integrations/crm/webhook-secret').expect(200)).body.secret;
    await desertOwner.post('/v1/integrations/crm/mock-event').expect(200);
    const log = await entries(id);
    expect(log.map((entry) => `${entry.action}:${entry.actor_type}`)).toEqual([
      'create:user',
      'update:user',
      'test:user',
      'sync:user',
      'rotate:user',
      'send:user',
      'receive:system',
    ]);
    expect(log[0]!.after).toMatchObject({ mode: 'mock', keyEnding: '9876', status: 'not_connected' });
    expect(log[1]!.after).toMatchObject({ baseUrl: 'http://localhost:4000' });
    expect(log[2]!.after).toMatchObject({ result: 'connected' });
    expect(log[3]!.after).toMatchObject({ result: 'connected', contacts: 5, companies: 3, dealStageChanges: 5 });
    expect(log[6]!.after).toMatchObject({ eventType: 'deal.stage_changed' });
    // A replayed webhook stores nothing and logs nothing.
    const body = JSON.stringify({ id: 'evt_audit_once', type: 'ping', data: {} });
    for (let i = 0; i < 2; i++) {
      await request(app.getHttpServer())
        .post(`/v1/integrations/crm/webhooks?connection=${id}`)
        .set('Content-Type', 'application/json')
        .set('Whinora-Signature', signWebhookBody([secret], body))
        .send(body)
        .expect(200);
    }
    expect((await entries(id)).filter((entry) => entry.action === 'receive')).toHaveLength(2);
    const text = JSON.stringify(await entries(id));
    expect(text).not.toContain('AuditSecretPart');
    expect(text).not.toContain(secret);
    expect(text).not.toContain('whsec_');
  });

  it('integrations:manage changes the links (403 for a marketer); integrations:view reads them', async () => {
    await marketer.get('/v1/integrations').expect(200);
    for (const [method, path] of [
      ['put', '/v1/integrations/finance'],
      ['post', '/v1/integrations/finance/test'],
      ['post', '/v1/integrations/finance/sync'],
      ['post', '/v1/integrations/finance/webhook-secret'],
      ['post', '/v1/integrations/finance/mock-event'],
    ] as const) {
      const refused = await marketer[method](path).send({ mode: 'mock' }).expect(403);
      expect(refused.body.error.code).toBe('forbidden');
    }
  });

  it('the key never appears in anything the API printed', () => {
    expect(printed.join('')).not.toContain('SecretPart');
    expect(printed.join('')).not.toContain('whsec_');
  });
});

describe('R1 CW-7: the live address is stored in its normal form', () => {
  it('lower-case host, usual IP form, no trailing slash', () => {
    expect(normalisedUrl('HTTP://LOCALHOST:4000/')).toBe('http://localhost:4000');
    expect(normalisedUrl('http://2130706433:4000')).toBe('http://127.0.0.1:4000');
    expect(normalisedUrl('http://0x7f.1:4000/api/')).toBe('http://127.0.0.1:4000/api');
    expect(normalisedUrl('https://Finance.Example.com:443/v1')).toBe('https://finance.example.com/v1');
  });
});
