// M20-02 / M20-03: Gupshup and MSG91 set-ups (practice and live), their token-checked webhooks, and
// delivery / read / failure on the person's timeline and in the event log (once per event id).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const fixture = (name: string) => readFileSync(new URL(`./providers/fixtures/${name}`, import.meta.url), 'utf8');

describe('M20-02 / M20-03 Gupshup and MSG91', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  const brand = randomUUID();
  let contact = '';

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin(async (admin) => {
      await admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, DESERT_BLOOM_ID, `India Providers ${brand.slice(0, 6)}`]);
      contact = (await admin.query(`INSERT INTO contacts.contacts (tenant_id, display_name, phone, whatsapp, country, brand_ids, source) VALUES ($1, 'Asha Gupshup', '+919820031676', '+919820031676', 'IN', ARRAY[$2::uuid], 'import') RETURNING id`, [DESERT_BLOOM_ID, brand])).rows[0].id;
    });
  }, 60_000);

  afterAll(async () => {
    // Archived like the other suites' brands (screens that list the company's brands stay as seeded).
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]));
    await app?.close();
  });

  it('WhatsApp: Gupshup and MSG91 in practice mode (no account needed); live keys sealed, last 4 shown; the callback address carries our token', async () => {
    const practice = (await owner.put(`/v1/messaging/channels/${brand}/whatsapp/providers/primary`).send({ provider: 'gupshup', mode: 'mock' }).expect(200)).body.whatsapp.primary;
    expect(practice).toMatchObject({ provider: 'gupshup', mode: 'mock' });
    const failover = (await owner.put(`/v1/messaging/channels/${brand}/whatsapp/providers/failover`).send({ provider: 'msg91', mode: 'mock' }).expect(200)).body.whatsapp.failover;
    expect(failover).toMatchObject({ provider: 'msg91', mode: 'mock' });
    await owner.put(`/v1/messaging/channels/${brand}/whatsapp/providers/primary`).send({ provider: 'gupshup', mode: 'live', settings: { appName: 'bad name!', sourceNumber: '+918035735000' }, secrets: { apiKey: 'gs-key-NeverReal-AB12' } }).expect(400);
    const live = (
      await owner
        .put(`/v1/messaging/channels/${brand}/whatsapp/providers/primary`)
        .send({ provider: 'gupshup', mode: 'live', settings: { appName: 'DesertApp', appId: 'a1b2c3', sourceNumber: '+918035735000' }, secrets: { apiKey: 'gs-key-NeverReal-AB12' } })
        .expect(200)
    ).body.whatsapp.primary;
    expect(live).toMatchObject({ provider: 'gupshup', mode: 'live', secretLast4: 'AB12' });
    expect(live.webhookUrl).toMatch(/\/v1\/messaging\/webhooks\/[0-9a-f-]{36}\?token=[A-Za-z0-9_-]{32}$/);
    // The live test is refused while the company's Live sending switch is off.
    expect((await owner.post(`/v1/messaging/channels/${brand}/whatsapp/providers/primary/test`).expect(200)).body).toMatchObject({ ok: false, reason: 'live_sending_off' });
  });

  it('a Gupshup status webhook needs the token; delivered is stored once, on the timeline and in the event log', async () => {
    const config = (await asAdmin((admin) => admin.query(`SELECT id FROM messaging.provider_configs WHERE brand_id = $1 AND channel = 'whatsapp' AND role = 'primary'`, [brand]))).rows[0].id as string;
    const view = (await owner.get('/v1/messaging/channels').expect(200)).body.items.find((item: { brand: { id: string } }) => item.brand.id === brand);
    const token = new URL(view.whatsapp.primary.webhookUrl).searchParams.get('token');
    const message = (
      await asAdmin((admin) =>
        admin.query(
          `INSERT INTO messaging.messages (tenant_id, brand_id, channel, kind, category, contact_id, to_phone, status, compliance, config_id, provider, provider_message_id)
           VALUES ($1, $2, 'whatsapp', 'campaign', 'marketing', $3, '+919820031676', 'sent', '{}', $4, 'gupshup', 'ee4a68a0-1203-4c85-8dc3-49d0b3226a35') RETURNING id`,
          [DESERT_BLOOM_ID, brand, contact, config],
        ),
      )
    ).rows[0].id as string;
    const post = (query: string) => supertest(app.getHttpServer()).post(`/v1/messaging/webhooks/${config}${query}`).set('content-type', 'application/json').send(fixture('gupshup-status.json'));
    await post('').expect(401);
    await post('?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA').expect(401);
    expect((await post(`?token=${token}`).expect(200)).body).toMatchObject({ stored: 1 });
    expect((await post(`?token=${token}`).expect(200)).body).toMatchObject({ stored: 0, duplicates: 1 });
    const row = (await asAdmin((admin) => admin.query('SELECT status FROM messaging.messages WHERE id = $1', [message]))).rows[0];
    expect(row.status).toBe('delivered');
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type, channel FROM contacts.events WHERE contact_id = $1 ORDER BY occurred_at`, [contact]))).rows;
    expect(timeline).toEqual([{ type: 'message_delivered', channel: 'whatsapp' }]);
    const names = (await asAdmin((admin) => admin.query(`SELECT name FROM eventlog.events WHERE contact_id = $1 ORDER BY seq`, [contact]))).rows.map((item) => item.name);
    expect(names).toContain('whatsapp.delivered');
  });

  it('SMS: MSG91 and Gupshup set up for India; an MSG91 failed report reaches the timeline as sms.failed', async () => {
    await owner.put(`/v1/messaging/channels/${brand}/sms/providers/primary`).send({ provider: 'msg91', mode: 'live', settings: {}, secrets: { authKey: 'msg91-key-NeverReal-ZZ99' } }).expect(200);
    await owner.put(`/v1/messaging/channels/${brand}/sms/providers/failover`).send({ provider: 'gupshup', mode: 'mock' }).expect(200);
    const view = (await owner.get('/v1/messaging/channels').expect(200)).body.items.find((item: { brand: { id: string } }) => item.brand.id === brand);
    expect(view.sms.primary).toMatchObject({ provider: 'msg91', secretLast4: 'ZZ99' });
    const config = view.sms.primary.id as string;
    await asAdmin((admin) =>
      admin.query(
        `INSERT INTO messaging.messages (tenant_id, brand_id, channel, kind, category, contact_id, to_phone, status, compliance, config_id, provider, provider_message_id)
         VALUES ($1, $2, 'sms', 'campaign', 'promotional', $3, '+919820031677', 'sent', '{}', $4, 'msg91', '3466676a4c4d363536363332')`,
        [DESERT_BLOOM_ID, brand, contact, config],
      ),
    );
    const url = new URL(view.sms.primary.webhookUrl);
    expect((await supertest(app.getHttpServer()).post(`${url.pathname}${url.search}`).set('content-type', 'application/json').send(fixture('msg91-report.json')).expect(200)).body).toMatchObject({ stored: 3 });
    const names = (await asAdmin((admin) => admin.query(`SELECT name FROM eventlog.events WHERE contact_id = $1 ORDER BY seq`, [contact]))).rows.map((item) => item.name);
    expect(names).toContain('sms.failed');
  });
});
