// M28-06 through the API: offline sales as CSV and through the API, matched on hashed email or
// phone (raw identifiers never stored), erased people never matched, one purchase per order id,
// matching again later, a "paid" conversion queued for the ad platform the person came from,
// permissions and audit.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { sha256 } from './offline.service.js';

const GOOGLE = 'ad510000-0000-4000-8000-110000000001';

describe('M28-06 offline conversions', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const fixture = new AttributionFixture();
  const tag = Math.random().toString(36).slice(2, 8);
  const email = (name: string) => `${name}.${tag}@m28-offline.example`;
  const phone = `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  let home: string;
  let asha: string;
  let ravi: string;
  let zara: string;
  let gone: string;
  let wanda: string;
  let ashaLead: string;
  let accountBefore: { conversions_enabled: boolean; conversion_events: string[] };
  const uploads: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await fixture.start();
    await asAdmin(async (client) => {
      home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      asha = await fixture.person(client, home, { email: email('asha'), name: 'Asha' });
      ravi = await fixture.person(client, home, { email: email('ravi'), phone, name: 'Ravi' });
      zara = await fixture.person(client, home, { email: email('zara'), name: 'Zara' });
      gone = await fixture.person(client, home, { email: email('gone'), name: 'Gone' });
      await client.query(`UPDATE contacts.contacts SET erased_at = now() WHERE id = $1`, [gone]);
      // Wanda gave profiling consent and then withdrew it: her sales are counted, never recorded.
      wanda = await fixture.person(client, home, { email: email('wanda'), name: 'Wanda' });
      for (const id of [asha, ravi, zara, wanda]) await fixture.consent(client, id, 'given', fixture.ago(10));
      await fixture.consent(client, wanda, 'withdrawn', fixture.ago(5));
      ashaLead = await fixture.lead(client, home, { contact: asha, utm: { utm_source: 'google', utm_medium: 'cpc' }, created: fixture.ago(30) });
      accountBefore = (await client.query(`SELECT conversions_enabled, conversion_events FROM ads.accounts WHERE id = $1`, [GOOGLE])).rows[0];
      await client.query(`UPDATE ads.accounts SET conversions_enabled = true, conversion_events = ARRAY['lead', 'qualified', 'won', 'paid'] WHERE id = $1`, [GOOGLE]);
    });
  }, 60_000);

  afterAll(async () => {
    await fixture.cleanUp(async (client) => {
      await client.query(`DELETE FROM ads.conversions WHERE lead_id = $1`, [ashaLead]);
      await client.query(`UPDATE ads.accounts SET conversions_enabled = $2, conversion_events = $3 WHERE id = $1`, [GOOGLE, accountBefore.conversions_enabled, accountBefore.conversion_events]);
      await client.query(`DELETE FROM attribution.offline_uploads WHERE id = ANY($1::uuid[])`, [uploads]);
    });
    await app?.close();
  });

  it('matches a CSV on hashed email and phone, never an erased person, and records each order once', async () => {
    await viewer.post('/v1/attribution/offline/uploads').send({ csv: 'order id,email,amount\nA,x@y.z,1' }).expect(403);
    await agency.post('/v1/attribution/offline/uploads').send({ csv: 'order id,email,amount\nA,x@y.z,1' }).expect(403);
    expect((await owner.post('/v1/attribution/offline/uploads').send({ csv: 'name,city\nAsha,Pune' }).expect(400)).body.error.fields[0].code).toBe('offline_columns');
    const csv = [
      'Order ID,Email,Phone,Amount,Currency,Date',
      `POS-${tag}-1,${email('ASHA')},,2500.00,INR,${fixture.day(3)}`,
      `POS-${tag}-2,,${phone.slice(3, 8)} ${phone.slice(8)},1200,,${fixture.day(2)}`,
      `POS-${tag}-3,${email('nobody')},,900,INR,${fixture.day(2)}`,
      `POS-${tag}-4,${email('gone')},,700,INR,${fixture.day(2)}`,
      `POS-${tag}-1,${email('asha')},,2500.00,INR,${fixture.day(3)}`,
      `POS-${tag}-5,${email('asha')},,lots,INR,${fixture.day(1)}`,
      `POS-${tag}-6,,,100,INR,${fixture.day(1)}`,
      `POS-${tag}-7,${email('wanda')},,650,INR,${fixture.day(2)}`,
    ].join('\n');
    const upload = (await owner.post('/v1/attribution/offline/uploads').send({ name: 'Shop sales', csv }).expect(201)).body;
    uploads.push(upload.id);
    expect(upload).toMatchObject({ name: 'Shop sales', via: 'csv', rows: 8, matched: 2, noConsent: 1, unmatched: 2, duplicates: 1, invalid: 2, queuedForAds: 1 });
    expect(upload.problems).toEqual([
      { row: 6, code: 'amount' },
      { row: 7, code: 'identifier' },
    ]);
    const bought = await asAdmin(async (client) => (await client.query<{ contact_id: string; amount: string; source: string }>(`SELECT contact_id, amount::text, source FROM contacts.events WHERE type = 'purchase' AND contact_id = ANY($1::uuid[]) ORDER BY amount`, [[asha, ravi, gone, wanda]])).rows);
    expect(bought).toEqual([
      { contact_id: ravi, amount: '1200.0000', source: 'offline_upload' },
      { contact_id: asha, amount: '2500.0000', source: 'offline_upload' },
    ]);
    // Only hashes are kept: no email or phone anywhere in what was stored.
    const stored = await asAdmin(async (client) => JSON.stringify((await client.query(`SELECT u.*, c.* FROM attribution.offline_uploads u LEFT JOIN attribution.offline_conversions c ON c.upload_id = u.id WHERE u.id = $1`, [upload.id])).rows));
    expect(stored).not.toContain('@');
    expect(stored).not.toContain(phone.slice(3));
    expect(stored).toContain(sha256(email('nobody')));
    // Withdrawn consent: kept as "no consent" (counted only), no event about her.
    const wandaRows = await asAdmin(async (client) => (await client.query(`SELECT status, contact_id FROM attribution.offline_conversions WHERE order_ref = $1`, [`POS-${tag}-7`])).rows);
    expect(wandaRows).toEqual([{ status: 'no_consent', contact_id: wanda }]);
    // The person came from Google Ads: a "paid" conversion waits for the ads job (which checks consent).
    const queued = await asAdmin(async (client) => (await client.query(`SELECT event, value::text, currency, status FROM ads.conversions WHERE lead_id = $1`, [ashaLead])).rows);
    expect(queued).toEqual([{ event: 'paid', value: '2500.0000', currency: 'INR', status: 'pending' }]);
    // The same orders again: duplicates, nothing recorded twice.
    const again = (await owner.post('/v1/attribution/offline/uploads').send({ csv }).expect(201)).body;
    uploads.push(again.id);
    expect(again).toMatchObject({ matched: 0, noConsent: 0, unmatched: 0, duplicates: 6, invalid: 2 });
  });

  it('takes rows through the API with pre-hashed identifiers, and matches waiting rows again later', async () => {
    const upload = (
      await owner
        .post('/v1/attribution/offline/uploads')
        .send({ rows: [{ orderId: `API-${tag}-1`, emailSha256: sha256(email('zara')), amount: 4100, currency: 'INR', occurredAt: fixture.ago(1).toISOString() }, { orderId: `API-${tag}-2`, email: email('late'), amount: '300' }] })
        .expect(201)
    ).body;
    uploads.push(upload.id);
    expect(upload).toMatchObject({ via: 'api', rows: 2, matched: 1, unmatched: 1 });
    const list = (await viewer.get('/v1/attribution/offline/uploads').expect(200)).body;
    expect(list).toMatchObject({ canUpload: false, maxRows: 5000 });
    expect(list.items.map((item: { id: string }) => item.id)).toContain(upload.id);
    expect(list.unmatchedWaiting).toBeGreaterThanOrEqual(2);

    // The person turns up later: matching again records the sale.
    const late = await asAdmin(async (client) => {
      const id = await fixture.person(client, home, { email: email('late'), name: 'Late' });
      await fixture.consent(client, id, 'given');
      return id;
    });
    await viewer.post('/v1/attribution/offline/rematch').expect(403);
    const result = (await owner.post('/v1/attribution/offline/rematch').expect(201)).body;
    expect(result.matched).toBeGreaterThanOrEqual(1);
    const lateBuys = await asAdmin(async (client) => (await client.query(`SELECT amount::text FROM contacts.events WHERE type = 'purchase' AND contact_id = $1`, [late])).rows);
    expect(lateBuys).toEqual([{ amount: '300.0000' }]);
    const after = (await owner.get('/v1/attribution/offline/uploads').expect(200)).body.items.find((item: { id: string }) => item.id === upload.id);
    expect(after).toMatchObject({ matched: 2, unmatched: 0 });
    const audit = await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'offline_upload' AND record_id = $2`, [LOTUS_ID, upload.id]));
    expect(audit.rows).toEqual([{ action: 'create', after: { via: 'api', rows: 2, matched: 1, noConsent: 0, unmatched: 1, duplicates: 0, invalid: 0, queuedForAds: 0 } }]);
    await agency.get('/v1/attribution/offline/uploads').expect(403);
  });

  it('an erasure keeps the person\'s offline sales counted but without them or their hashes, and clears waiting rows with their hashes', async () => {
    const erasePhone = `+9197${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const eraseEmail = email('erase');
    const person = (await owner.post('/v1/contacts').send({ firstName: 'Erase', email: eraseEmail, phone: erasePhone, brandIds: [home] }).expect(201)).body.id as string;
    await owner.post(`/v1/contacts/${person}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    const upload = (await owner.post('/v1/attribution/offline/uploads').send({ rows: [{ orderId: `ERA-${tag}-1`, email: eraseEmail, amount: '500' }, { orderId: `ERA-${tag}-2`, email: email('stranger'), amount: '80' }] }).expect(201)).body;
    uploads.push(upload.id);
    expect(upload).toMatchObject({ matched: 1, unmatched: 1 });
    // A waiting (unmatched) row carrying the person's phone hash, e.g. from before the phone was known.
    await asAdmin((client) =>
      client.query(`INSERT INTO attribution.offline_conversions (tenant_id, upload_id, order_ref, phone_hash, amount, currency, occurred_at, status) VALUES ($1, $2, $3, $4, 40, 'INR', now(), 'unmatched')`, [LOTUS_ID, upload.id, `ERA-${tag}-3`, sha256(erasePhone)]),
    );
    const rights = (await owner.post('/v1/privacy/requests').send({ contactId: person, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${rights.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const rows = await asAdmin(async (client) => (await client.query(`SELECT order_ref, status, contact_id, email_hash, phone_hash, amount::text FROM attribution.offline_conversions WHERE upload_id = $1 ORDER BY order_ref`, [upload.id])).rows);
    expect(rows).toEqual([
      { order_ref: `ERA-${tag}-1`, status: 'erased', contact_id: null, email_hash: null, phone_hash: null, amount: '500.00' },
      { order_ref: `ERA-${tag}-2`, status: 'unmatched', contact_id: null, email_hash: sha256(email('stranger')), phone_hash: null, amount: '80.00' },
      { order_ref: `ERA-${tag}-3`, status: 'erased', contact_id: null, email_hash: null, phone_hash: null, amount: '40.00' },
    ]);
    // The order still counts once: uploading it again is a repeat.
    const again = (await owner.post('/v1/attribution/offline/uploads').send({ rows: [{ orderId: `ERA-${tag}-1`, emailSha256: sha256(email('x')), amount: '500' }] }).expect(201)).body;
    uploads.push(again.id);
    expect(again).toMatchObject({ duplicates: 1, matched: 0, unmatched: 0 });
  });
});
