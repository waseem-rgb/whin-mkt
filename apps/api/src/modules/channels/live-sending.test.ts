// M20-01: the company's Live sending switch (Owner only, typed confirmation, audited, off by
// default, refused on a pilot site) and what it stops: every live provider call of every channel.
// Also: email bounces and complaints reach the person's timeline and the event log.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import type { ConfigRow } from '../email/channels.service.js';
import { SendsService } from '../email/sends.service.js';
import { MessagingSendService } from '../messaging/messaging-send.service.js';
import { LiveSendingService } from './live-sending.service.js';

describe('M20-01 the Live sending switch', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query('UPDATE channels.company_settings SET live_sending = false'));
    await app?.close();
  });

  it('is off by default; everyone reads it; only an Owner may change it', async () => {
    expect((await viewer.get('/v1/sending/live').expect(200)).body).toMatchObject({ liveSending: false, pilot: false, canChange: false });
    expect((await owner.get('/v1/sending/live').expect(200)).body).toMatchObject({ liveSending: false, canChange: true });
    expect((await manager.get('/v1/sending/live').expect(200)).body.canChange).toBe(false);
    await manager.put('/v1/sending/live').send({ on: true, confirm: 'Lotus Retail' }).expect(403);
    await viewer.put('/v1/sending/live').send({ on: false }).expect(403);
    expect(await app.get(LiveSendingService).allowed(LOTUS_ID)).toBe(false);
  });

  it('switching on needs the company name typed; on and off are audited (Desert Bloom, so other suites keep Lotus off)', async () => {
    expect((await desert.put('/v1/sending/live').send({ on: true }).expect(422)).body.error.code).toBe('sending_live_confirm_mismatch');
    expect((await desert.put('/v1/sending/live').send({ on: true, confirm: 'Lotus Retail' }).expect(422)).body.error.code).toBe('sending_live_confirm_mismatch');
    await desert.put('/v1/sending/live').send({ on: 'yes' }).expect(400);
    const on = (await desert.put('/v1/sending/live').send({ on: true, confirm: ' desert bloom ' }).expect(200)).body;
    expect(on).toMatchObject({ liveSending: true, changedBy: expect.any(String) });
    expect(await app.get(LiveSendingService).allowed(DESERT_BLOOM_ID)).toBe(true);
    // The other company is not affected.
    expect(await app.get(LiveSendingService).allowed(LOTUS_ID)).toBe(false);
    const off = (await desert.put('/v1/sending/live').send({ on: false }).expect(200)).body;
    expect(off.liveSending).toBe(false);
    expect(await app.get(LiveSendingService).allowed(DESERT_BLOOM_ID)).toBe(false);
    const audit = (await asAdmin((db) => db.query(`SELECT action, before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'live_sending' ORDER BY occurred_at`, [DESERT_BLOOM_ID]))).rows;
    expect(audit.map((entry) => entry.after)).toEqual([{ liveSending: true }, { liveSending: false }]);
  });

  it('a pilot (test) site refuses the switch and never allows live calls', async () => {
    const config = app.get<AppConfig>(APP_CONFIG);
    const pilot = new LiveSendingService(app.get(Database), { ...config, pilotMode: true }, app.get(AuditService));
    const company = { tenantId: DESERT_BLOOM_ID, role: 'owner' as const, userId: '00000000-0000-4000-8000-000000000000', userName: 'Owner', permissions: ['channels:live' as const], brandIds: null };
    await expect(pilot.set(company, { on: true, confirm: 'Desert Bloom' })).rejects.toMatchObject({ code: 'sending_live_pilot' });
    expect(await pilot.allowed(DESERT_BLOOM_ID)).toBe(false);
    expect((await pilot.view(company)).canChange).toBe(false);
  });

  it('while off, a live email provider is never called: the message fails with live_sending_off', async () => {
    const config = { id: '00000000-0000-4000-8000-0000000000e1', tenant_id: LOTUS_ID, brand_id: '00000000-0000-4000-8000-0000000000b1', provider: 'resend', mode: 'live', settings: {}, secrets_encrypted: null } as unknown as ConfigRow;
    const answer = await app.get(SendsService).deliver(config, { from: { email: 'hello@mail.lotus-home.example' }, to: { email: 'priya@example.com' }, subject: 's', text: 't', html: 'h' });
    expect(answer).toEqual({ messageId: null, failure: 'live_sending_off' });
  });

  it('fix round 1: with the company switch on, a live email provider still needs EMAIL_PROVIDER_LIVE=on on the server (never under tests)', async () => {
    const config = { id: '00000000-0000-4000-8000-0000000000e1', tenant_id: LOTUS_ID, brand_id: '00000000-0000-4000-8000-0000000000b1', provider: 'resend', mode: 'live', settings: {}, secrets_encrypted: null } as unknown as ConfigRow;
    const allowed = vi.spyOn(app.get(LiveSendingService), 'allowed').mockResolvedValue(true);
    const before = process.env.EMAIL_PROVIDER_LIVE;
    process.env.EMAIL_PROVIDER_LIVE = 'on';
    try {
      const answer = await app.get(SendsService).deliver(config, { from: { email: 'hello@mail.lotus-home.example' }, to: { email: 'priya@example.com' }, subject: 's', text: 't', html: 'h' });
      expect(answer).toEqual({ messageId: null, failure: 'email_live_calls_off' });
    } finally {
      allowed.mockRestore();
      if (before === undefined) delete process.env.EMAIL_PROVIDER_LIVE;
      else process.env.EMAIL_PROVIDER_LIVE = before;
    }
    const { emailLiveCallsAllowed } = await import('../email/delivery.js');
    expect(emailLiveCallsAllowed()).toBe(false);
  });

  it('while off, a live WhatsApp / SMS provider is never called (and it may fail over to a practice one)', async () => {
    const sender = app.get(MessagingSendService) as unknown as { attempt: (config: unknown, outgoing: unknown, from: null) => Promise<{ id: string | null; failure: string | null }> };
    const config = { id: '00000000-0000-4000-8000-0000000000e2', tenant_id: LOTUS_ID, channel: 'sms', role: 'primary', provider: 'twilio', mode: 'live', settings: {}, secrets_encrypted: null };
    expect(await sender.attempt(config, { channel: 'sms', to: '+919820031676', text: 'Hi', reference: 'r' }, null)).toEqual({ id: null, failure: 'live_sending_off' });
  });
});

describe('M20-01 email bounces and complaints on the timeline and in the event log', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
  }, 60_000);
  afterAll(async () => app?.close());

  it('a simulated hard bounce and complaint write message_bounced / message_complained and email.bounced / email.complained, once', async () => {
    const brand = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id as string;
    const email = `bounce.m20.${Date.now()}@example.in`;
    const contact = (await owner.post('/v1/contacts').send({ firstName: 'Bina', lastName: 'Bounce', email }).expect(201)).body.id as string;
    const other = `complain.m20.${Date.now()}@example.in`;
    const complainer = (await owner.post('/v1/contacts').send({ firstName: 'Kiran', lastName: 'Complain', email: other }).expect(201)).body.id as string;
    expect((await owner.post(`/v1/email/channels/${brand}/simulate`).send({ type: 'bounce_hard', email }).expect(200)).body).toMatchObject({ stored: 1, suppressed: 1 });
    expect((await owner.post(`/v1/email/channels/${brand}/simulate`).send({ type: 'complaint', email: other }).expect(200)).body).toMatchObject({ stored: 1, suppressed: 1 });
    await owner.post(`/v1/email/channels/${brand}/simulate`).send({ type: 'bounce_soft', email: other }).expect(200);
    const timeline = async (id: string) => (await asAdmin((db) => db.query(`SELECT type, channel, summary FROM contacts.events WHERE contact_id = $1 AND type LIKE 'message_%' ORDER BY seq`, [id]))).rows;
    expect(await timeline(contact)).toEqual([{ type: 'message_bounced', channel: 'email', summary: expect.objectContaining({ bounce: 'hard' }) }]);
    expect((await timeline(complainer)).map((row) => row.type)).toEqual(['message_complained', 'message_bounced']);
    const names = async (id: string) => (await asAdmin((db) => db.query(`SELECT name FROM eventlog.events WHERE contact_id = $1 AND name LIKE 'email.%' ORDER BY seq`, [id]))).rows.map((row) => row.name);
    expect(await names(contact)).toEqual(['email.bounced']);
    expect(await names(complainer)).toEqual(['email.complained', 'email.bounced']);
    // The soft bounce did not suppress the second address beyond the complaint's suppression.
    const suppressions = (await asAdmin((db) => db.query(`SELECT reason FROM email.suppressions WHERE email = $1 AND lifted_at IS NULL`, [other]))).rows;
    expect(suppressions.map((row) => row.reason)).toEqual(['complaint']);
  });
});
