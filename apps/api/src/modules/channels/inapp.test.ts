// M20-06: in-app messages over the API — made and changed per brand (content:edit; audited;
// campaigns:view reads), Draft → Live ⇄ Paused → Ended; the SDK's fetch with the brand's write key
// gives a live message once to an identified person in the audience who passes the guard (in-app
// consent for promotional) and the Governor, in their language (right to left for Arabic); shown,
// clicked and dismissed are each counted once and written on the timeline and in the event log.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { ConsentService } from '../contacts/consent.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const consentAll = { consent: { analytics: true, marketing: true } };

describe('M20-06 in-app messages', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let key: string;
  const brand = randomUUID();
  const userId = `inapp-${unique()}`;
  const email = `inapp.${unique()}@example.test`;
  let contactId: string;
  let messageId: string;

  const pub = (path: string, body: unknown, bearer = key) => request(app.getHttpServer()).post(`/v1/public/cdp/${path}`).set('Authorization', `Bearer ${bearer}`).send(JSON.stringify(body));
  const content = { en: { title: 'Diwali offers', text: '20% off this week', button: 'Shop' }, ar: { title: 'عروض ديوالي', text: 'خصم 20٪ هذا الأسبوع', button: 'تسوّق' } };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    await asAdmin((admin) => admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, LOTUS_ID, `In-app ${brand.slice(0, 6)}`]));
    key = (await owner.post('/v1/cdp/sources').send({ name: `Lotus app ${unique()}`, platform: 'server', brandId: brand }).expect(201)).body.key;
    await pub('events', { type: 'identify', userId, traits: { email, firstName: 'Kavya' }, context: consentAll }).expect(200);
    contactId = (await asAdmin((admin) => admin.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, email]))).rows[0].id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]));
    await app?.close();
  });

  it('made per brand (content:edit), validated, audited; campaigns:view reads; Draft → Live ⇄ Paused → Ended', async () => {
    await viewer.post('/v1/inapp/messages').send({ brandId: brand, name: 'x', content }).expect(403);
    const bad = (await owner.post('/v1/inapp/messages').send({ brandId: brand, name: '', placement: 'popup', content: { en: { title: '', text: 'x', button: 'Go' }, fr: { title: 'x', text: 'y' } }, buttonUrl: 'http://insecure.example' }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['name', 'placement', 'content.en.title', 'content.fr', 'buttonUrl']));
    const made = (await owner.post('/v1/inapp/messages').send({ brandId: brand, name: 'Diwali pop-up', placement: 'modal', category: 'service', content, buttonUrl: 'https://lotus.example/sale' }).expect(201)).body;
    messageId = made.id;
    expect(made).toMatchObject({ status: 'draft', placement: 'modal', numbers: { given: 0, shown: 0, clicked: 0, dismissed: 0 } });
    expect((await viewer.get(`/v1/inapp/messages?brandId=${brand}`).expect(200)).body.items.map((item: { id: string }) => item.id)).toEqual([messageId]);
    expect((await owner.get('/v1/inapp/messages/options').expect(200)).body.brands.some((item: { id: string }) => item.id === brand)).toBe(true);
    await owner.post(`/v1/inapp/messages/${messageId}/status`).send({ status: 'paused' }).expect(409);
    expect((await owner.post(`/v1/inapp/messages/${messageId}/status`).send({ status: 'live' }).expect(200)).body.status).toBe('live');
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'in_app_message' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, messageId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update']);
  });

  it('the SDK fetch: once per person, in their language (rtl for Arabic); not for an unknown person', async () => {
    expect((await pub('in-app', { userId: 'nobody-known' }).expect(200)).body).toEqual({ messages: [] });
    await pub('in-app', { userId }, 'whcdp_' + 'x'.repeat(43)).expect(401);
    const first = (await pub('in-app', { userId, language: 'ar' }).expect(200)).body.messages;
    expect(first).toEqual([expect.objectContaining({ placement: 'modal', language: 'ar', dir: 'rtl', title: 'عروض ديوالي', button: 'تسوّق', buttonUrl: 'https://lotus.example/sale' })]);
    expect((await pub('in-app', { userId, language: 'ar' }).expect(200)).body.messages).toEqual([]);
    const delivery = first[0].deliveryId as string;
    expect((await pub('in-app-event', { deliveryId: delivery, event: 'shown' }).expect(200)).body).toEqual({ counted: true });
    expect((await pub('in-app-event', { deliveryId: delivery, event: 'clicked' }).expect(200)).body).toEqual({ counted: true });
    expect((await pub('in-app-event', { deliveryId: delivery, event: 'clicked' }).expect(200)).body).toEqual({ counted: false });
    await pub('in-app-event', { deliveryId: delivery, event: 'opened' }).expect(400);
    await pub('in-app-event', { deliveryId: delivery, event: '__proto__' }).expect(400);
    const numbers = (await owner.get(`/v1/inapp/messages?brandId=${brand}`).expect(200)).body.items[0].numbers;
    expect(numbers).toEqual({ given: 1, shown: 1, clicked: 1, dismissed: 0 });
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type FROM contacts.events WHERE contact_id = $1 AND channel = 'inapp' ORDER BY seq`, [contactId]))).rows.map((row) => row.type);
    expect(timeline).toEqual(['message_shown', 'message_clicked']);
    let logged: string[] = [];
    for (let round = 0; round < 40 && logged.length < 2; round += 1) {
      logged = (await asAdmin((admin) => admin.query(`SELECT name FROM eventlog.events WHERE tenant_id = $1 AND contact_id = $2 AND name LIKE 'inapp.%' ORDER BY seq`, [LOTUS_ID, contactId]))).rows.map((row) => row.name);
      if (logged.length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(logged).toEqual(['inapp.shown', 'inapp.clicked']);
  });

  it('a promotional message needs in-app consent; a segment limits who gets it; an ended message stays as it was', async () => {
    // India's promotional window (10:00–21:00 IST): the clock is set to the last noon in India so the
    // test does not depend on the hour it runs (only Date is faked; timers stay real).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(lastNoonInIndia(new Date()));
    try {
      await promotionalCase();
    } finally {
      vi.useRealTimers();
    }
  });

  async function promotionalCase() {
    const promo = (await owner.post('/v1/inapp/messages').send({ brandId: brand, name: 'Promo banner', category: 'promotional', content: { en: { title: 'Sale', text: 'Big sale' } } }).expect(201)).body;
    await owner.post(`/v1/inapp/messages/${promo.id}/status`).send({ status: 'live' }).expect(200);
    // No in-app consent yet: held (asked again next time), nothing given.
    expect((await pub('in-app', { userId }).expect(200)).body.messages).toEqual([]);
    await app.get(Database).inTenant(LOTUS_ID, (client) => app.get(ConsentService).record(client, { contactId, purpose: 'inapp', status: 'given', source: 'form', proof: 'In-app test', recordedBy: null }));
    const given = (await pub('in-app', { userId }).expect(200)).body.messages;
    expect(given.map((item: { title: string; dir: string }) => [item.title, item.dir])).toEqual([['Sale', 'ltr']]);
    // A list the person is not in.
    const list = (await owner.post('/v1/lists').send({ name: `Nobody ${unique()}`, brandId: brand }).expect(201)).body.id;
    const listed = (await owner.post('/v1/inapp/messages').send({ brandId: brand, name: 'Listed', category: 'service', segmentId: list, content: { en: { title: 'Only list', text: 'x' } } }).expect(201)).body;
    await owner.post(`/v1/inapp/messages/${listed.id}/status`).send({ status: 'live' }).expect(200);
    expect((await pub('in-app', { userId }).expect(200)).body.messages).toEqual([]);
    await owner.post(`/v1/inapp/messages/${listed.id}/status`).send({ status: 'ended' }).expect(200);
    expect((await owner.put(`/v1/inapp/messages/${listed.id}`).send({ name: 'Changed' }).expect(409)).body.error.code).toBe('inapp_message_ended');
  }
});

/** 12:00 in India (06:30 UTC) today, or yesterday when it is not yet noon there: always in the past. */
function lastNoonInIndia(now: Date): Date {
  const noon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 6, 30));
  return noon.getTime() <= now.getTime() ? noon : new Date(noon.getTime() - 86_400_000);
}
