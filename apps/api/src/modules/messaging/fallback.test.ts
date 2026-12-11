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

  const waMessage = (status: string, extra: { failure?: string; compliance?: object; category?: string; template?: string } = {}) =>
    asAdmin(async (admin) =>
      (
        await admin.query(
          `INSERT INTO messaging.messages (tenant_id, brand_id, channel, kind, category, contact_id, to_phone, status, compliance, failure, template_name)
           VALUES ($1, $2, 'whatsapp', 'campaign', $7, $3, '+919820031690', $4, $5, $6, $8) RETURNING id`,
          [LOTUS_ID, brand, contact, status, JSON.stringify(extra.compliance ?? { decision: 'allow', reasons: [] }), extra.failure ?? null, extra.category ?? 'transactional', extra.template ?? 'order_update'],
        )
      ).rows[0].id as string,
    );
  /** A place under the cap the Governor gave (a marketing message admitted at `when`). */
  const admitted = (ref: string, when: Date, channel = 'email') =>
    asAdmin((admin) =>
      admin.query(`INSERT INTO channels.governor_ledger (tenant_id, ref, contact_id, channel, category, marketing, decision, decided_at) VALUES ($1, $2, $3, $4, 'marketing', true, 'allow', $5)`, [LOTUS_ID, ref, contact, channel, when]),
    );
  /** Lotus's send rules for one test, then back to what they were. */
  async function withRules<T>(rules: object, run: () => Promise<T>): Promise<T> {
    const before = (await asAdmin((admin) => admin.query(`SELECT send_rules FROM channels.company_settings WHERE tenant_id = $1`, [LOTUS_ID]))).rows[0]?.send_rules ?? null;
    const set = (value: object | null) =>
      asAdmin((admin) =>
        admin.query(`INSERT INTO channels.company_settings (tenant_id, send_rules) VALUES ($1, $2) ON CONFLICT (tenant_id) DO UPDATE SET send_rules = EXCLUDED.send_rules`, [LOTUS_ID, value ? JSON.stringify(value) : null]),
      );
    await set(rules);
    try {
      return await run();
    } finally {
      await set(before);
    }
  }
  const capOfOne = { enabled: true, perDay: 1, perWeek: 10, channelPerDay: {}, quietHours: null, dedupHours: 24 };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    await asAdmin(async (admin) => {
      await admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, LOTUS_ID, `Fallback ${brand.slice(0, 6)}`]);
      contact = (await admin.query(`INSERT INTO contacts.contacts (tenant_id, display_name, phone, whatsapp, country, brand_ids, source) VALUES ($1, 'Ravi Fallback', '+919820031690', '+919820031690', 'IN', ARRAY[$2::uuid], 'import') RETURNING id`, [LOTUS_ID, brand])).rows[0].id;
      // Consent for SMS (a promotional fallback SMS needs it).
      await admin.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'sms', 'given', 'import', now() - interval '30 days')`, [LOTUS_ID, contact]);
    });
    await owner.put(`/v1/messaging/channels/${brand}/sms/providers/primary`).send({ provider: 'msg91', mode: 'mock' }).expect(200);
    await owner.put(`/v1/messaging/channels/${brand}/sms/sender`).send({ senderId: 'LOTUSH', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId, headers: [{ name: 'LOTUSH', type: 'transactional', dltHeaderId: SEED_DLT.headerId }] }).expect(200);
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (admin) => {
      await admin.query('DELETE FROM channels.fallback_rules WHERE brand_id = $1', [brand]);
      await admin.query('DELETE FROM channels.governor_ledger WHERE contact_id = $1', [contact]);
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

  it('fix round 1: at the cap, a WhatsApp that failed at once (its place released) gets no SMS fallback past the cap; one still holding its place is the same touch', async () => {
    const service = app.get(FallbackService);
    const result = await withRules(capOfOne, async () => {
      await admitted(`other:${randomUUID()}`, new Date(at.getTime() - 60 * 60_000));
      // Released at once: the stored decision names a ref the ledger no longer holds.
      const released = await waMessage('failed', { failure: 'provider_reported_failure', category: 'marketing', compliance: { decision: 'allow', reasons: [], pack: 'IN', governor: { decision: 'allow', code: null, ref: `msg:${randomUUID()}` } } });
      const refused = await service.run(LOTUS_ID, released, 'failed', at);
      const stored = (await asAdmin((admin) => admin.query(`SELECT status, compliance FROM messaging.messages WHERE fallback_of = $1`, [released]))).rows[0];
      // Still holding its place (failed later, by a delivery report): the fallback does not count again.
      const heldRef = `msg:${randomUUID()}`;
      await admitted(heldRef, new Date(at.getTime() - 30 * 60_000), 'whatsapp');
      const held = await waMessage('failed', { failure: 'provider_reported_failure', category: 'marketing', compliance: { decision: 'allow', reasons: [], pack: 'IN', governor: { decision: 'allow', code: null, ref: heldRef } } });
      await service.run(LOTUS_ID, held, 'failed', at);
      const heldStored = (await asAdmin((admin) => admin.query(`SELECT compliance FROM messaging.messages WHERE fallback_of = $1`, [held]))).rows[0];
      const heldLedger = (await asAdmin((admin) => admin.query(`SELECT decision, marketing FROM channels.governor_ledger WHERE ref = $1`, [`fallback:${held}`]))).rows;
      return { refused, stored, heldStored, heldLedger };
    });
    expect(result.refused).toBe('blocked');
    expect(result.stored.status).toBe('blocked');
    expect(result.stored.compliance.reasons.map((reason: { code: string }) => reason.code)).toContain('governor_cap_day');
    expect(result.heldStored.compliance.decision).toBe('allow');
    expect(result.heldStored.compliance.reasons.map((reason: { code: string }) => reason.code)).not.toContain('governor_cap_day');
    expect(result.heldLedger).toEqual([{ decision: 'allow', marketing: false }]);
  });

  it('fix round 1: a marketing WhatsApp falls back as a promotional SMS (India: NCPR scrub, 10:00–21:00 window); utility and authentication map to the pack’s own', async () => {
    const { fallbackCategory } = await import('./fallback-category.js');
    const { CountryPacksService } = await import('../country-packs/country-packs.service.js');
    const packs = app.get(CountryPacksService);
    expect(fallbackCategory('marketing', 'sms', packs.get('IN'))).toBe('promotional');
    expect(fallbackCategory('utility', 'sms', packs.get('IN'))).toBe('service-implicit');
    expect(fallbackCategory('authentication', 'sms', packs.get('IN'))).toBe('transactional');
    expect(fallbackCategory('utility', 'sms', packs.get('AE'))).toBe('service');
    expect(fallbackCategory('promotional', 'whatsapp', packs.get('IN'))).toBe('marketing');
    // A category the pack cannot classify on the new channel: no fallback.
    expect(fallbackCategory('marketing', 'sms', { channels: { sms: { categories: ['transactional'] } } } as never)).toBeNull();

    const service = app.get(FallbackService);
    const original = await waMessage('failed', { failure: 'provider_reported_failure', category: 'marketing', compliance: { decision: 'allow', reasons: [], pack: 'IN' } });
    await service.run(LOTUS_ID, original, 'failed', at);
    const sms = (await asAdmin((admin) => admin.query(`SELECT category, compliance FROM messaging.messages WHERE fallback_of = $1`, [original]))).rows[0];
    expect(sms.category).toBe('promotional');
    expect(sms.compliance.dnd).toMatchObject({ registry: 'NCPR' });
    // At 22:30 in India the promotional SMS waits for the window (never sent at night).
    const night = await waMessage('failed', { failure: 'provider_reported_failure', category: 'marketing', compliance: { decision: 'allow', reasons: [], pack: 'IN' } });
    const late = await service.run(LOTUS_ID, night, 'failed', new Date('2026-12-11T17:00:00Z'));
    const lateRows = (await asAdmin((admin) => admin.query(`SELECT status FROM messaging.messages WHERE fallback_of = $1`, [night]))).rows;
    expect(late).toBe('deferred');
    expect(lateRows).toEqual([]);
  });

  it('fix round 1: RCS → SMS in India uses the rule’s default DLT template and wording (RCS has no template name)', async () => {
    const rule = (
      await owner
        .post('/v1/sending/fallback')
        .send({ brandId: brand, fromChannel: 'rcs', toChannel: 'sms', defaultTemplate: { dltTemplateId: SEED_DLT.templateId, text: 'Your Lotus order is on its way' } })
        .expect(201)
    ).body;
    expect(rule.defaultTemplate).toEqual({ dltTemplateId: SEED_DLT.templateId, text: 'Your Lotus order is on its way' });
    await owner.post('/v1/sending/fallback').send({ brandId: brand, fromChannel: 'push', toChannel: 'sms', defaultTemplate: { dltTemplateId: 'bad id!', text: 'x' } }).expect(400);
    const rcs = (
      await asAdmin((admin) =>
        admin.query(
          `INSERT INTO channels.messages (tenant_id, brand_id, channel, provider, contact_id, kind, category, status, content, compliance, failure)
           VALUES ($1, $2, 'rcs', 'practice', $3, 'campaign', 'transactional', 'failed', '{"text":"Order update"}', '{"decision":"allow","reasons":[],"pack":"IN"}', 'provider_reported_failure') RETURNING id`,
          [LOTUS_ID, brand, contact],
        ),
      )
    ).rows[0].id as string;
    expect(await app.get(FallbackService).run(LOTUS_ID, rcs, 'failed', at)).toBe('sent');
    const sms = (await asAdmin((admin) => admin.query(`SELECT channel, status, body, compliance FROM messaging.messages WHERE fallback_of = $1`, [rcs]))).rows[0];
    expect(sms).toMatchObject({ channel: 'sms', status: 'sent', body: 'Your Lotus order is on its way' });
  });
});
