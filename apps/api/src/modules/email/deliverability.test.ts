// M20-14 through the API: Settings › Sending › Deliverability — a brand's rates against the
// thresholds, the dedicated IP pool name, simulated provider events (practice) pausing promotional
// email over the complaint line with an Inbox alert, the sending gate refusing promotional email
// but not transactional, and a person resuming it (audited; the window starts afresh). Works on a
// brand this file makes.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SendingGateService } from './sending-gate.service.js';

const tag = Math.random().toString(36).slice(2, 8);

describe('Deliverability (M20-14)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let brand: string;
  let configId: string;
  const mine = (body: { items: { brand: { id: string } }[] }) => body.items.find((item) => item.brand.id === brand) as Record<string, any>;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Mail ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    await owner.put(`/v1/email/channels/${brand}`).send({ provider: 'mock', mode: 'mock', perSecond: 10, perDay: 10_000, ipMode: 'dedicated', sandbox: true }).expect(200);
    configId = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM email.provider_configs WHERE brand_id = $1', [brand]))).rows[0]!.id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE record_id = $1 AND status = 'awaiting_approval'`, [configId]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  it('shows the brand with its thresholds, IP and no traffic yet; the pool name needs a dedicated IP; Marketers only read', async () => {
    const view = (await marketer.get('/v1/sending/deliverability').expect(200)).body;
    expect(view).toMatchObject({ thresholds: { complaints: { warn: 0.001, pause: 0.003 }, hardBounces: { warn: 0.02, pause: 0.05 } }, canChange: false, practice: true });
    expect(mine(view)).toMatchObject({ configId, ip: { mode: 'dedicated', pool: null }, counts: { sent: 0 }, rates: { complaints: null }, paused: null, whatsapp: [], sms: { sent: 0, deliveredRate: null } });
    await marketer.put(`/v1/sending/deliverability/${configId}/ip`).send({ pool: 'whin-lotus-1' }).expect(403);
    await owner.put(`/v1/sending/deliverability/${configId}/ip`).send({ pool: 'has space' }).expect(400);
    const set = (await manager.put(`/v1/sending/deliverability/${configId}/ip`).send({ pool: 'whin-lotus-1' }).expect(200)).body;
    expect(mine(set).ip).toEqual({ mode: 'dedicated', pool: 'whin-lotus-1' });
  });

  it('complaints over 0.3 % pause promotional email with an Inbox alert; the gate refuses promotional, not transactional; resuming is audited', async () => {
    await marketer.post(`/v1/sending/deliverability/${configId}/simulate`).send({ delivered: 1000 }).expect(403);
    const warned = (await owner.post(`/v1/sending/deliverability/${configId}/simulate`).send({ delivered: 990, hardBounces: 10, complaints: 1 }).expect(200)).body;
    expect(mine(warned)).toMatchObject({ counts: { sent: 1000, delivered: 990, hardBounces: 10, complaints: 1 }, rates: { complaints: 0.001, hardBounces: 0.01, delivered: 0.99 }, levels: { complaints: 'warn', hardBounces: 'ok' }, paused: null });
    expect(mine(warned).domains).toEqual([]);

    const paused = (await owner.post(`/v1/sending/deliverability/${configId}/simulate`).send({ complaints: 3 }).expect(200)).body;
    expect(mine(paused)).toMatchObject({ levels: { complaints: 'pause' }, paused: { reason: 'complaints' } });
    const alert = (await asAdmin((client) => client.query(`SELECT type, risk FROM inbox.requests WHERE record_id = $1 AND status = 'awaiting_approval'`, [configId]))).rows;
    expect(alert).toEqual([{ type: 'email.deliverability-paused', risk: 'high' }]);

    const gate = app.get(SendingGateService);
    const input = { brandId: brand, from: `news@lotus-mail-${tag}.example`, recipients: [{ email: 'priya@lotusretail.test' }], hasUnsubscribeLink: true };
    expect((await gate.check(LOTUS_ID, { ...input, category: 'promotional' }, 'en')).reasons.map((reason) => reason.code)).toContain('email_promotional_paused');
    expect((await gate.check(LOTUS_ID, { ...input, category: 'transactional' }, 'en')).reasons.map((reason) => reason.code)).not.toContain('email_promotional_paused');

    await marketer.post(`/v1/sending/deliverability/${configId}/resume`).expect(403);
    const resumed = (await manager.post(`/v1/sending/deliverability/${configId}/resume`).expect(200)).body;
    expect(mine(resumed)).toMatchObject({ paused: null, counts: { sent: 0 } });
    expect((await manager.post(`/v1/sending/deliverability/${configId}/resume`).expect(409)).body.error.code).toBe('deliverability_not_paused');
    expect((await gate.check(LOTUS_ID, { ...input, category: 'promotional' }, 'en')).reasons.map((reason) => reason.code)).not.toContain('email_promotional_paused');
    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'email_provider' AND record_id = $1 AND action IN ('pause', 'resume', 'test') ORDER BY occurred_at`, [configId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['test', 'test', 'pause', 'resume']);
    expect((await asAdmin((client) => client.query(`SELECT status FROM inbox.requests WHERE record_id = $1 AND type = 'email.deliverability-paused'`, [configId]))).rows).toEqual([{ status: 'withdrawn' }]);
  });

  it('a handful of messages never pauses', async () => {
    const small = (await owner.post(`/v1/sending/deliverability/${configId}/simulate`).send({ delivered: 50, complaints: 5 }).expect(200)).body;
    expect(mine(small)).toMatchObject({ enoughVolume: false, levels: { complaints: 'pause' }, paused: null });
  });
});
