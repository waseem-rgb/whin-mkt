// M20-12: channel fallback — rules per brand (audited), a failed WhatsApp message followed once by
// an SMS (a job with an idempotency key), the same touch for the Send Governor, never after a
// compliance block or a refused number; the chain on the message, both on the timeline.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_DLT } from '../../../scripts/seed-messaging.ts';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { FallbackService } from './fallback.service.js';

describe('M20-12 channel fallback', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  const brand = randomUUID();
  let contact = '';
  let ruleId = '';
  const at = new Date('2026-12-11T06:00:00Z'); // 11:30 in India

  const waMessage = (status: string, extra: { failure?: string; compliance?: object } = {}) =>
    asAdmin(async (admin) =>
      (
        await admin.query(
          `INSERT INTO messaging.messages (tenant_id, brand_id, channel, kind, category, contact_id, to_phone, status, compliance, failure, template_name)
           VALUES ($1, $2, 'whatsapp', 'campaign', 'transactional', $3, '+919820031690', $4, $5, $6, 'order_update') RETURNING id`,
          [LOTUS_ID, brand, contact, status, JSON.stringify(extra.compliance ?? { decision: 'allow', reasons: [] }), extra.failure ?? null],
        )
      ).rows[0].id as string,
    );

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    await asAdmin(async (admin) => {
      await admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, LOTUS_ID, `Fallback ${brand.slice(0, 6)}`]);
      contact = (await admin.query(`INSERT INTO contacts.contacts (tenant_id, display_name, phone, whatsapp, country, brand_ids, source) VALUES ($1, 'Ravi Fallback', '+919820031690', '+919820031690', 'IN', ARRAY[$2::uuid], 'import') RETURNING id`, [LOTUS_ID, brand])).rows[0].id;
    });
    await owner.put(`/v1/messaging/channels/${brand}/sms/providers/primary`).send({ provider: 'msg91', mode: 'mock' }).expect(200);
    await owner.put(`/v1/messaging/channels/${brand}/sms/sender`).send({ senderId: 'LOTUSH', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId, headers: [{ name: 'LOTUSH', type: 'transactional', dltHeaderId: SEED_DLT.headerId }] }).expect(200);
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (admin) => {
      await admin.query('DELETE FROM channels.fallback_rules WHERE brand_id = $1', [brand]);
      await admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app?.close();
  });

  it('Settings › Sending › Fallback: rules per brand; integrations:manage changes them (audited)', async () => {
    await viewer.post('/v1/sending/fallback').send({ brandId: brand, fromChannel: 'whatsapp', toChannel: 'sms' }).expect(403);
    await owner.post('/v1/sending/fallback').send({ brandId: brand, fromChannel: 'sms', toChannel: 'sms' }).expect(400);
    const rule = (
      await owner
        .post('/v1/sending/fallback')
        .send({ brandId: brand, fromChannel: 'whatsapp', toChannel: 'sms', afterMinutes: 30, smsTemplates: { order_update: { dltTemplateId: SEED_DLT.templateId, text: 'Your Lotus order is on its way' } } })
        .expect(201)
    ).body;
    ruleId = rule.id;
    expect(rule).toMatchObject({ fromChannel: 'whatsapp', toChannel: 'sms', onFailed: true, onUnreachable: true, afterMinutes: 30 });
    expect((await viewer.get('/v1/sending/fallback').expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(rule.id);
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE record_type = 'fallback_rule' AND record_id = $1`, [rule.id]))).rows;
    expect(audit).toEqual([{ action: 'create' }]);
  });

  it('a failed WhatsApp message is followed ONCE by the mapped SMS (a job per message); the chain is kept; the timeline has the SMS', async () => {
    const original = await waMessage('failed', { failure: 'provider_reported_failure' });
    const service = app.get(FallbackService);
    expect(await service.run(LOTUS_ID, original, 'failed', at)).toBe('sent');
    expect(await service.run(LOTUS_ID, original, 'failed', at)).toBe('already_sent');
    const chain = (await asAdmin((admin) => admin.query(`SELECT channel, status, fallback_of, fallback_rule_id, body FROM messaging.messages WHERE fallback_of = $1`, [original]))).rows;
    expect(chain).toEqual([{ channel: 'sms', status: 'sent', fallback_of: original, fallback_rule_id: ruleId, body: 'Your Lotus order is on its way' }]);
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type, channel FROM contacts.events WHERE contact_id = $1`, [contact]))).rows;
    expect(timeline).toContainEqual({ type: 'message_sent', channel: 'sms' });
    // The Governor counted it as the same touch (no marketing place taken).
    const ledger = (await asAdmin((admin) => admin.query(`SELECT marketing FROM channels.governor_ledger WHERE ref = $1`, [`fallback:${original}`]))).rows;
    expect(ledger).toEqual([{ marketing: false }]);
  });

  it('never after a compliance block or a refused number; "no WhatsApp number" counts as unreachable', async () => {
    const service = app.get(FallbackService);
    const blocked = await waMessage('blocked', { compliance: { decision: 'block', reasons: [{ code: 'consent_missing' }] } });
    expect(await service.run(LOTUS_ID, blocked, 'failed', at)).toBe('compliance_block');
    const refused = await waMessage('failed', { failure: 'opted_out_at_provider' });
    expect(await service.run(LOTUS_ID, refused, 'failed', at)).toBe('refused');
    const noAddress = await waMessage('blocked', { compliance: { decision: 'block', reasons: [{ code: 'recipient_address_missing' }] } });
    expect(await service.run(LOTUS_ID, noAddress, 'unreachable', at)).toBe('sent');
  });

  it('a provider-reported failure asks for the fallback once (job with an idempotency key)', async () => {
    const original = await waMessage('sent');
    await asAdmin((admin) => admin.query(`UPDATE messaging.messages SET provider_message_id = 'mock.fb-1', config_id = (SELECT id FROM messaging.provider_configs WHERE brand_id = $2 AND channel = 'sms' LIMIT 1) WHERE id = $1`, [original, brand]));
    const { requestFallback } = await import('./fallback-request.js');
    const { JobsService } = await import('../../background/jobs.service.js');
    const jobs = app.get(JobsService);
    for (let index = 0; index < 2; index += 1) {
      await asAdmin(async (admin) => {
        await admin.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
        await requestFallback(admin as never, jobs, LOTUS_ID, { id: original, brandId: brand, channel: 'whatsapp' }, 'failed');
      });
    }
    const queued = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM platform.jobs WHERE idempotency_key = $1`, [`fallback:${original}`]))).rows[0].n;
    expect(queued).toBe(1);
  });
});
