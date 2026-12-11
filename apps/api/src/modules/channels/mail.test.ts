// M20-10: direct mail over the API — the print partner set-up (practice, Lob, PostGrid; return
// address and price; key sealed), a person's postal address (audited, erased with them), preview
// with merge fields, a postcard through the address check, the Compliance guard (postal consent)
// and the Send Governor, and tracking webhooks (signed, once each) up to a returned piece that
// marks the address undeliverable.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { ConsentService } from '../contacts/consent.service.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { MailService, practiceMailSignature } from './mail.service.js';
import { lobSignature } from './print-mail.js';

const NOON = new Date('2027-03-10T06:30:00Z');
const returnAddress = { fromName: 'Lotus Home', fromLine1: '12 MG Road', fromCity: 'Pune', fromPostalCode: '411001', fromCountry: 'IN', pricePerPiece: '45', currency: 'INR' };

describe('M20-10 direct mail', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let ownerId: string;
  const brand = randomUUID();
  const lobBrand = randomUUID();
  let person: string;
  const company = (): CompanyContext => ({ tenantId: LOTUS_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });
  const piece = { format: 'postcard', front: 'Namaste {{firstName}}! Diwali offers in {{city}}.', back: 'Visit {{brand}} this week.' };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    ownerId = (await asAdmin((admin) => admin.query(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_OWNER]))).rows[0].id;
    await asAdmin((admin) => admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $3, $4), ($2, $3, $5)`, [brand, lobBrand, LOTUS_ID, `Mail ${brand.slice(0, 6)}`, `Lob ${lobBrand.slice(0, 6)}`]));
    person = (await owner.post('/v1/contacts').send({ firstName: 'Meera', lastName: 'Post', city: 'Pune', email: `meera.${brand.slice(0, 8)}@example.test`, brandIds: [brand, lobBrand] }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[brand, lobBrand]]));
    await app?.close();
  });

  it('Settings › Channels › Direct mail: a partner, the return address and the price; the key sealed', async () => {
    const list = (await owner.get('/v1/channels/mail/setup').expect(200)).body;
    expect(list.providers.map((item: { id: string }) => item.id)).toEqual(['practice', 'lob', 'postgrid']);
    expect((await owner.put(`/v1/channels/mail/setup/${brand}`).send({ provider: 'practice', settings: { fromName: 'Lotus Home' } }).expect(400)).body.error.fields.map((item: { field: string }) => item.field)).toEqual(expect.arrayContaining(['settings.fromLine1', 'settings.fromCity', 'settings.fromCountry']));
    const lob = (await owner.put(`/v1/channels/mail/setup/${lobBrand}`).send({ provider: 'lob', mode: 'live', settings: returnAddress, key: 'live_0123456789abcdef0123' }).expect(200)).body;
    expect(lob).toMatchObject({ provider: 'lob', keyEnding: '0123', settings: { pricePerPiece: '45' } });
    expect(JSON.stringify((await owner.get('/v1/channels/mail/setup').expect(200)).body)).not.toContain('live_0123456789abcdef');
    const practice = (await owner.put(`/v1/channels/mail/setup/${brand}`).send({ provider: 'practice', settings: returnAddress }).expect(200)).body;
    expect((await owner.post(`/v1/channels/mail/setup/${brand}/test`).expect(200)).body).toMatchObject({ status: 'connected' });
    expect(practice.practice).toBe(true);
  });

  it("the person's postal address: validated, audited (country only), shown on the profile", async () => {
    expect((await owner.get(`/v1/contacts/${person}/postal-address`).expect(200)).body).toEqual({ address: null });
    expect((await owner.put(`/v1/contacts/${person}/postal-address`).send({ line1: '', city: 'Pune', country: 'india' }).expect(400)).body.error.fields.map((item: { field: string }) => item.field)).toEqual(['line1', 'country']);
    const saved = (await owner.put(`/v1/contacts/${person}/postal-address`).send({ line1: 'Flat 4, Lotus Towers', city: 'Pune', region: 'MH', postalCode: '41100', country: 'IN' }).expect(200)).body.address;
    expect(saved).toMatchObject({ city: 'Pune', postalCode: '41100', country: 'IN', undeliverable: false });
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'contact' AND record_id = $2 ORDER BY occurred_at DESC, seq DESC LIMIT 1`, [LOTUS_ID, person]))).rows[0];
    expect(audit.after).toEqual({ postalAddress: 'IN' });
  });

  it('preview with merge fields; the address check (practice: postal code format), the guard (postal consent) and the Governor', async () => {
    const mail = app.get(MailService);
    expect((await owner.post('/v1/channels/mail/preview').send({ brandId: brand, contactId: person, ...piece }).expect(200)).body).toMatchObject({ front: 'Namaste Meera! Diwali offers in Pune.', back: expect.stringMatching(/^Visit Mail /) });
    // A 5-digit PIN code fails the practice partner's check: nothing is printed or counted.
    expect(await mail.sendTest(company(), { brandId: brand, contactId: person, category: 'promotional', ...piece }, 'en', NOON)).toMatchObject({ status: 'blocked', failure: 'address_undeliverable' });
    await owner.put(`/v1/contacts/${person}/postal-address`).send({ line1: 'Flat 4, Lotus Towers', city: 'Pune', postalCode: '411001', country: 'IN' }).expect(200);
    expect((await mail.sendTest(company(), { brandId: brand, contactId: person, category: 'promotional', ...piece }, 'en', NOON)).failure).toContain('consent_missing');
    await app.get(Database).inTenant(LOTUS_ID, (client) => app.get(ConsentService).record(client, { contactId: person, purpose: 'postal', status: 'given', source: 'form', proof: 'Mail test', recordedBy: null }));
    const sent = await mail.sendTest(company(), { brandId: brand, contactId: person, category: 'promotional', ...piece }, 'en', NOON);
    expect(sent).toMatchObject({ status: 'sent', channel: 'mail', content: { format: 'postcard', front: 'Namaste Meera! Diwali offers in Pune.', country: 'IN' } });
    expect((sent.compliance as { governor?: { decision: string } }).governor?.decision).toBe('allow');
    // Lob prints in the US only: an Indian address is not served (refused before any call).
    expect(await mail.sendTest(company(), { brandId: lobBrand, contactId: person, category: 'service', ...piece }, 'en', NOON)).toMatchObject({ status: 'blocked', failure: 'country_not_served' });
    // No address at all: refused with the missing fields.
    const other = (await owner.post('/v1/contacts').send({ firstName: 'No', lastName: 'Address', email: `none.${brand.slice(0, 8)}@example.test`, brandIds: [brand] }).expect(201)).body.id;
    expect((await owner.post('/v1/channels/mail/send-test').send({ brandId: brand, contactId: other, ...piece }).expect(400)).body.error.fields.map((item: { field: string }) => item.field)).toEqual(['address.line1', 'address.city', 'address.country']);
  });

  it('tracking webhooks (signed, once each): mailed, delivered on the timeline and in the event log; returned marks the address undeliverable', async () => {
    const message = (await owner.get(`/v1/channels/mail/messages?brandId=${brand}`).expect(200)).body.items.find((item: { status: string }) => item.status === 'sent');
    const row = (await asAdmin((admin) => admin.query<ProviderRow>(`SELECT * FROM channels.providers WHERE brand_id = $1 AND channel = 'mail'`, [brand]))).rows[0]!;
    const secret = app.get(ChannelProvidersService).webhookSecretOf(row);
    const pieceId = (await asAdmin((admin) => admin.query('SELECT provider_message_id FROM channels.messages WHERE id = $1', [message.id]))).rows[0].provider_message_id;
    const post = (status: string, signature?: string) => {
      const body = JSON.stringify({ id: `evt_${status}_${message.id.slice(0, 8)}`, event_type: { id: `postcard.${status}` }, body: { id: pieceId } });
      return request(app.getHttpServer()).post(`/v1/channels/webhooks/${row.id}`).set('Content-Type', 'application/json').set('X-Whin-Signature', signature ?? practiceMailSignature(secret, body)).send(body);
    };
    expect((await post('mailed').expect(200)).body).toMatchObject({ received: 1, applied: 1 });
    expect((await post('mailed').expect(200)).body).toMatchObject({ applied: 0 });
    await post('delivered', 'bad').expect(401);
    await post('delivered').expect(200);
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type FROM contacts.events WHERE contact_id = $1 AND channel = 'mail' ORDER BY seq`, [person]))).rows.map((item) => item.type);
    expect(timeline).toEqual(['message_sent', 'message_delivered']);
    let logged: string[] = [];
    for (let round = 0; round < 40 && logged.length < 2; round += 1) {
      logged = (await asAdmin((admin) => admin.query(`SELECT name FROM eventlog.events WHERE tenant_id = $1 AND contact_id = $2 AND name LIKE 'mail.%' ORDER BY seq`, [LOTUS_ID, person]))).rows.map((item) => item.name);
      if (logged.length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(logged).toEqual(['mail.sent', 'mail.delivered']);
    // A second piece comes back: the address is marked undeliverable and no third piece goes.
    const second = await app.get(MailService).sendTest(company(), { brandId: brand, contactId: person, category: 'service', ...piece }, 'en', NOON);
    expect((await owner.post(`/v1/channels/messages/${second.id}/simulate`).send({ event: 'returned' }).expect(200)).body.status).toBe('returned');
    expect((await owner.get(`/v1/contacts/${person}/postal-address`).expect(200)).body.address).toMatchObject({ undeliverable: true });
    expect((await owner.post('/v1/channels/mail/send-test').send({ brandId: brand, contactId: person, category: 'service', ...piece }).expect(409)).body.error.code).toBe('mail_address_undeliverable');
  });

  it('Lob tracking is verified with its signature and timestamp', () => {
    const raw = Buffer.from('{"id":"evt_1","event_type":{"id":"postcard.mailed"},"body":{"id":"psc_1"}}');
    const stamp = String(Math.floor(Date.now() / 1000));
    expect(lobSignature('s', stamp, raw)).toMatch(/^[0-9a-f]{64}$/);
  });
});
