// M20-03: India SMS keeps its DLT block before any provider; UAE sender IDs carry a registration
// (pending → approved / rejected, audited) and a promotional SMS needs an approved one.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { MessagingSendService } from './messaging-send.service.js';

describe('M20-03 SMS sender IDs and DLT', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let desert: request.Agent;
  let lotus: request.Agent;
  const brand = randomUUID();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    lotus = await signedIn(app, mailer, LOTUS_OWNER);
    await asAdmin((admin) => admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, DESERT_BLOOM_ID, `Sender IDs ${brand.slice(0, 6)}`]));
  }, 60_000);

  afterAll(async () => {
    // Archived like the other suites' brands (screens that list the company's brands stay as seeded).
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]));
    await app?.close();
  });

  it('UAE: a sender ID is registered (pending), then approved or rejected; each change audited; the name keeps it when the set-up is saved again', async () => {
    const sender = { senderId: 'AD-NEWSALE', headers: [{ name: 'AD-NEWSALE', type: 'promotional' }, { name: 'AD-OTHER', type: 'promotional' }], localEntity: { entityName: 'Desert Bloom Trading LLC', tradeLicence: 'DED-7654321' } };
    await desert.put(`/v1/messaging/channels/${brand}/sms/sender`).send(sender).expect(200);
    const headers = async () => (await desert.get(`/v1/messaging/channels/${brand}`).expect(200)).body.sms.sender.headers as { name: string; registration?: { status: string } }[];
    expect((await headers())[0]!.registration).toBeUndefined();
    expect((await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-NEWSALE', action: 'approved' }).expect(409)).body.error.code).toBe('sms_sender_not_pending');
    await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-NOPE', action: 'register' }).expect(400);
    await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-NEWSALE', action: 'register' }).expect(201);
    await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-OTHER', action: 'register' }).expect(201);
    await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-OTHER', action: 'rejected', reason: 'Name too close to a brand' }).expect(201);
    expect((await headers()).map((item) => item.registration?.status)).toEqual(['pending', 'rejected']);
    // Saved again unchanged: the registration stays.
    await desert.put(`/v1/messaging/channels/${brand}/sms/sender`).send(sender).expect(200);
    expect((await headers()).map((item) => item.registration?.status)).toEqual(['pending', 'rejected']);
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'sender_id' ORDER BY occurred_at, seq`, [DESERT_BLOOM_ID]))).rows.map((row) => row.after.registration);
    expect(audit).toEqual(['pending', 'pending', 'rejected']);
  });

  it('a promotional SMS to a UAE number needs an approved sender ID (checked before any provider is called)', async () => {
    await desert.put(`/v1/messaging/channels/${brand}/sms/providers/primary`).send({ provider: 'msg91', mode: 'mock' }).expect(200);
    await desert.post(`/v1/messaging/channels/${brand}/sms/local-entity/verify`).expect(200);
    const send = () => app.get(MessagingSendService).check(DESERT_BLOOM_ID, { brandId: brand, channel: 'sms', category: 'promotional', kind: 'test', contactId: null, phone: '+971501234567', text: 'Weekend offer. To stop, send B to 7726', language: 'en', template: null, dltTemplateId: null, campaignId: null });
    const pending = await send();
    expect(pending.compliance.reasons.find((reason) => reason.code === 'sms_sender_not_approved')).toMatchObject({ outcome: 'block', params: { sender: 'AD-NEWSALE', status: 'pending' } });
    await desert.post(`/v1/messaging/channels/${brand}/sms/sender-ids`).send({ name: 'AD-NEWSALE', action: 'approved' }).expect(201);
    const approved = await send();
    expect(approved.compliance.reasons.map((reason) => reason.code)).not.toContain('sms_sender_not_approved');
    // Transactional messages do not need it.
    const service = await app.get(MessagingSendService).check(DESERT_BLOOM_ID, { brandId: brand, channel: 'sms', category: 'transactional', kind: 'test', contactId: null, phone: '+971501234567', text: 'Your order is on its way', language: 'en', template: null, dltTemplateId: null, campaignId: null });
    expect(service.compliance.reasons.map((reason) => reason.code)).not.toContain('sms_sender_not_approved');
  });

  it('India: an SMS without its DLT template id is blocked by the pack rules before any provider (MSG91 set-up)', async () => {
    const lotusBrand = (await asAdmin((admin) => admin.query(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home'`))).rows[0].id as string;
    const result = await app.get(MessagingSendService).check((await asAdmin((admin) => admin.query(`SELECT tenant_id FROM tenant.brands WHERE id = $1`, [lotusBrand]))).rows[0].tenant_id, { brandId: lotusBrand, channel: 'sms', category: 'promotional', kind: 'test', contactId: null, phone: '+919820031676', text: 'Diwali offer', language: 'en', template: null, dltTemplateId: null, campaignId: null });
    expect(result.compliance.decision).toBe('block');
    expect(result.compliance.reasons.map((reason) => reason.code).join(' ')).toContain("registration_ids_missing");
    expect(lotus).toBeTruthy();
  });
});
