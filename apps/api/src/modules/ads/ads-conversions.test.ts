// M13-03 through the API: offline conversions to the seeded Meta account — turning them on (who may),
// lead / qualified / won / paid events of leads that came from Meta, consent per the country pack
// (no profiling: left out), hashes only (no plain email or phone at the platform, in the log or the
// audit), dedupe by event id, per-event errors (a bad click id) and retry, account-level failures
// retried with an Inbox alert after three in a row (closed by a good upload), turning off, and
// what Viewer and Agency see.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsConversionsService } from './ads-conversions.service.js';
import { sha256 } from './ads-rules.js';

const META = 'ad510000-0000-4000-8000-110000000002';
const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const MIN = 60_000;

describe('Offline conversions (M13-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let lotusHome: string;
  let service: AdsConversionsService;
  const tag = unique();
  let financeBefore: { id: string; status: string } | undefined;

  /** A contact of Lotus Home with these consents and a lead with these click ids / UTM source. */
  async function lead(name: string, consents: string[], extra: { clickIds?: Record<string, string>; utmSource?: string; won?: string } = {}) {
    const email = `${name.toLowerCase()}.${tag}@example.test`;
    const phone = mobile();
    const contact = (await owner.post('/v1/contacts').send({ firstName: name, lastName: `Conv${tag}`, email, phone, brandIds: [lotusHome] }).expect(201)).body;
    for (const purpose of consents) await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose, status: 'given' }).expect(201);
    const id = await asAdmin(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pipeline.records (tenant_id, kind, brand_id, contact_id, title, status, source, system, utm, click_ids, created_at, sql_at, closed_at, won_amount, won_currency)
         VALUES ($1, 'lead', $2, $3, $4, $5, 'form', 'built_in', $6, $7, now() - interval '2 days', $8, $9, $10, $11) RETURNING id`,
        [
          LOTUS_ID,
          lotusHome,
          contact.id,
          `Diwali enquiry ${tag}`,
          extra.won ? 'won' : 'new',
          JSON.stringify(extra.utmSource ? { utm_source: extra.utmSource } : {}),
          JSON.stringify(extra.clickIds ?? {}),
          extra.won ? new Date(Date.now() - 86_400_000) : null,
          extra.won ? new Date(Date.now() - 3_600_000) : null,
          extra.won ?? null,
          extra.won ? 'INR' : null,
        ],
      );
      return rows[0]!.id;
    });
    return { id, contactId: contact.id, email, phone };
  }
  const events = async (leadId: string) =>
    asAdmin(async (client) => (await client.query(`SELECT event, status, reason, attempts, matched_with, value::text, currency, next_attempt_at FROM ads.conversions WHERE lead_id = $1 ORDER BY occurred_at, event`, [leadId])).rows);

  let saved: { id: string; click_ids: unknown; utm: unknown; ad: unknown }[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
    service = app.get(AdsConversionsService);
    financeBefore = await asAdmin(async (client) => (await client.query(`SELECT id, status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0]);
    // Earlier leads of Lotus Home (seed, other files) are not this test's: their events are left alone
    // (their ad details are put back afterwards, as later test files count on them).
    await asAdmin(async (client) => {
      saved = (await client.query(`SELECT id, click_ids, utm, ad FROM pipeline.records WHERE tenant_id = $1 AND brand_id = $2 AND title NOT LIKE $3`, [LOTUS_ID, lotusHome, `%${tag}%`])).rows;
      await client.query(`UPDATE pipeline.records SET click_ids = '{}', utm = '{}', ad = NULL WHERE id = ANY($1::uuid[])`, [saved.map((row) => row.id)]);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE ads.accounts SET conversions_enabled = false, conversion_fail_streak = 0, conversion_alert_request_id = NULL WHERE id = $1`, [META]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'ads.conversions' AND status = 'awaiting_approval'`);
      for (const row of saved) await client.query(`UPDATE pipeline.records SET click_ids = $2, utm = $3, ad = $4 WHERE id = $1`, [row.id, JSON.stringify(row.click_ids), JSON.stringify(row.utm), row.ad === null ? null : JSON.stringify(row.ad)]);
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND external_id LIKE 'conv-%'`, [LOTUS_ID]);
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE id = $1`, [financeBefore.id, financeBefore.status]);
      else await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
    await app.close();
  });

  it('turning conversions on: integrations:manage only; the screen lists the platform API and the events', async () => {
    await marketer.put(`/v1/ads/accounts/${META}/conversions`).send({ enabled: true }).expect(403);
    await viewer.put(`/v1/ads/accounts/${META}/conversions`).send({ enabled: true }).expect(403);
    await owner.put(`/v1/ads/accounts/${META}/conversions`).send({ events: ['purchase'] }).expect(400);
    const answer = (await owner.put(`/v1/ads/accounts/${META}/conversions`).send({ enabled: true, events: ['lead', 'qualified', 'won', 'paid'] }).expect(200)).body;
    const meta = answer.accounts.find((item: { id: string }) => item.id === META);
    expect(meta).toMatchObject({ enabled: true, api: 'Meta Conversions API', sendEvents: ['lead', 'qualified', 'won', 'paid'], eventNames: { lead: 'Lead', won: 'ConvertedLead' }, windowDays: 62 });
    expect(answer.canManage).toBe(true);
  });

  it('sends lead, qualified and won of a consenting Meta lead as hashes; no profiling consent is left out; a lead from elsewhere is not sent', async () => {
    const provider = app.get(AdsAccountsService).providers.meta;
    const asha = await lead('Asha', ['profiling', 'email'], { clickIds: { fbclid: `IwAR-good-${tag}` }, won: '50000' });
    const bina = await lead('Bina', ['email', 'whatsapp'], { clickIds: { fbclid: `IwAR-nope-${tag}` } });
    const chen = await lead('Chen', ['profiling', 'email'], { utmSource: 'newsletter' });
    const before = provider.uploads.length;
    await service.run(LOTUS_ID, new Date(), { collect: true });
    const sent = await events(asha.id);
    expect(sent.map((row) => [row.event, row.status])).toEqual([
      ['lead', 'sent'],
      ['qualified', 'sent'],
      ['won', 'sent'],
    ]);
    expect(sent[0].matched_with).toEqual(['email', 'click_id']);
    expect(sent[2]).toMatchObject({ value: '50000.0000', currency: 'INR' });
    expect(await events(bina.id)).toMatchObject([{ event: 'lead', status: 'skipped', reason: 'no_consent' }]);
    expect(await events(chen.id)).toEqual([]);
    // The platform got hashes, the event ids and the click id — never the email or phone.
    const body = JSON.stringify(provider.uploads.slice(before).map((upload) => upload.body));
    expect(body).toContain(sha256(asha.email));
    expect(body).toContain(`whin-${asha.id}-won`);
    expect(body).toContain(`IwAR-good-${tag}`);
    for (const person of [asha, bina]) {
      expect(body).not.toContain(person.email);
      expect(body).not.toContain(person.phone.slice(3));
    }
    expect(body).not.toContain(`IwAR-nope-${tag}`);
    // Nothing personal is kept or audited.
    const stored = await asAdmin(async (client) => JSON.stringify((await client.query(`SELECT * FROM ads.conversions WHERE lead_id = ANY($1::uuid[])`, [[asha.id, bina.id]])).rows));
    expect(stored).not.toContain(asha.email);
    const audit = await asAdmin(async (client) => JSON.stringify((await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'ad_conversions' ORDER BY seq DESC LIMIT 5`, [LOTUS_ID])).rows));
    expect(audit).toContain('Meta Conversions API');
    expect(audit).not.toContain(asha.email);

    // Dedupe: collecting again adds nothing and sends nothing twice.
    expect(await service.collect(LOTUS_ID, new Date())).toBe(0);
    const uploads = provider.uploads.length;
    await service.run(LOTUS_ID, new Date(), { collect: true });
    expect(provider.uploads.length).toBe(uploads);

    // Paid: WHIN-Finance's paid invoice of the won lead (Finance linked, the mock here).
    await asAdmin(async (client) => {
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = 'connected' WHERE id = $1`, [financeBefore.id]);
      else await client.query(`INSERT INTO integrations.connections (tenant_id, system, mode, status) VALUES ($1, 'finance', 'mock', 'connected')`, [LOTUS_ID]);
      const invoice = { id: `conv-${tag}`, number: `INV-CONV-${tag}`, status: 'partly_paid', date: new Date().toISOString().slice(0, 10), total: { amount: '60000.00', currency: 'INR' }, amountDue: { amount: '10000.00', currency: 'INR' }, marketingReference: `lead:${asha.id}`, customerId: 'cust-conv', contactEmail: null, costCentreCode: null, updatedAt: new Date().toISOString() };
      await client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'invoice', $2, $3)`, [LOTUS_ID, invoice.id, JSON.stringify(invoice)]);
    });
    // CW4 (WD-188): a partly paid invoice sends nothing yet.
    await service.run(LOTUS_ID, new Date(), { collect: true });
    expect((await events(asha.id)).filter((row) => row.event === 'paid')).toEqual([]);
    // Fully paid: one Paid event with the whole amount.
    await asAdmin((client) => client.query(`UPDATE integrations.mock_records SET data = data || '{"status": "paid", "amountDue": {"amount": "0.00", "currency": "INR"}}'::jsonb WHERE tenant_id = $1 AND external_id = $2`, [LOTUS_ID, `conv-${tag}`]));
    await service.run(LOTUS_ID, new Date(), { collect: true });
    expect((await events(asha.id)).filter((row) => row.event === 'paid')).toMatchObject([{ status: 'sent', value: '60000.0000', currency: 'INR' }]);
    // An invoice matched by email belongs to one lead only: the latest won lead of that person.
    const older = await asAdmin(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pipeline.records (tenant_id, kind, brand_id, contact_id, title, status, source, system, click_ids, created_at, closed_at, won_amount, won_currency)
         VALUES ($1, 'lead', $2, $3, $4, 'won', 'form', 'built_in', $5, now() - interval '3 days', now() - interval '2 days', 1000, 'INR') RETURNING id`,
        [LOTUS_ID, lotusHome, asha.contactId, `Diwali enquiry ${tag} (older)`, JSON.stringify({ fbclid: `IwAR-old-${tag}` })],
      );
      const invoice = { id: `conv-mail-${tag}`, number: `INV-MAIL-${tag}`, status: 'paid', date: new Date().toISOString().slice(0, 10), total: { amount: '7000.00', currency: 'INR' }, amountDue: { amount: '0.00', currency: 'INR' }, marketingReference: null, customerId: 'cust-conv', contactEmail: asha.email.toUpperCase(), costCentreCode: null, updatedAt: new Date().toISOString() };
      await client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'invoice', $2, $3)`, [LOTUS_ID, invoice.id, JSON.stringify(invoice)]);
      return rows[0]!.id;
    });
    await service.run(LOTUS_ID, new Date(), { collect: true });
    expect((await events(asha.id)).filter((row) => row.event === 'paid').map((row) => row.value)).toEqual(['60000.0000', '7000.0000']);
    expect((await events(older)).filter((row) => row.event === 'paid')).toEqual([]);

    // CW3 (WD-188): Bina gives profiling consent later: her left-out event is looked at again and sent.
    await owner.post(`/v1/contacts/${bina.contactId}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    await service.run(LOTUS_ID, new Date(), { collect: true });
    expect(await events(bina.id)).toMatchObject([{ event: 'lead', status: 'sent', reason: null }]);
  });

  it('a click id the platform refuses fails for that event only; it can be retried by hand', async () => {
    const dev = await lead('Dev', ['profiling'], { clickIds: { fbclid: `IwAR-bad-${tag}` } });
    const streak = async () => asAdmin(async (client) => (await client.query(`SELECT conversion_fail_streak AS n FROM ads.accounts WHERE id = $1`, [META])).rows[0].n as number);
    const streakBefore = await streak();
    await service.run(LOTUS_ID, new Date(), { collect: true });
    const [row] = await asAdmin(async (client) => (await client.query(`SELECT id, status, reason, attempts FROM ads.conversions WHERE lead_id = $1`, [dev.id])).rows);
    expect(row).toMatchObject({ status: 'failed', reason: 'invalid_click_id', attempts: 1 });
    await marketer.post(`/v1/ads/conversions/${row.id}/retry`).expect(403);
    const retried = (await owner.post(`/v1/ads/conversions/${row.id}/retry`).expect(200)).body;
    expect(retried.result).toMatchObject({ failed: 1, status: 'failed' });
    expect((await owner.post(`/v1/ads/conversions/${row.id}/retry`).expect(200)).body.items.find((item: { id: string }) => item.id === row.id)).toMatchObject({ status: 'failed', reason: 'invalid_click_id' });
    // CW2 (WD-188): a refusal for good (a bad click id) is not an account problem: no streak, no Inbox notice.
    expect(await streak()).toBe(streakBefore);
    // Sent events cannot be "retried".
    const sent = await asAdmin(async (client) => (await client.query(`SELECT id FROM ads.conversions WHERE status = 'sent' AND account_id = $1 LIMIT 1`, [META])).rows[0].id);
    expect((await owner.post(`/v1/ads/conversions/${sent}/retry`).expect(409)).body.error.code).toBe('ads_conversion_not_failed');
  });

  it('platform failures are retried later; three failed uploads in a row tell the Inbox once; a good upload closes it', async () => {
    const provider = app.get(AdsAccountsService).providers.meta;
    const eli = await lead('Eli', ['profiling', 'email'], { clickIds: { fbclid: `IwAR-eli-${tag}` } });
    const start = Date.now();
    provider.failNextUploads.push('temporary', 'temporary', 'temporary');
    await service.run(LOTUS_ID, new Date(start), { collect: true });
    expect(await events(eli.id)).toMatchObject([{ status: 'pending', reason: 'temporary', attempts: 1 }]);
    // Not due yet: nothing is sent before the 5 minutes.
    expect(await service.run(LOTUS_ID, new Date(start + 2 * MIN), { collect: false })).toEqual([]);
    await service.run(LOTUS_ID, new Date(start + 6 * MIN), { collect: false });
    await service.run(LOTUS_ID, new Date(start + 40 * MIN), { collect: false });
    expect(await events(eli.id)).toMatchObject([{ status: 'pending', attempts: 3 }]);
    const alert = await asAdmin(async (client) => (await client.query(`SELECT r.id, r.status FROM ads.accounts a JOIN inbox.requests r ON r.id = a.conversion_alert_request_id WHERE a.id = $1`, [META])).rows[0]);
    expect(alert).toMatchObject({ status: 'awaiting_approval' });
    const inbox = (await owner.get('/v1/inbox').expect(200)).body;
    expect(JSON.stringify(inbox)).toContain('offline conversions failing');
    await service.run(LOTUS_ID, new Date(start + 3 * 60 * MIN), { collect: false });
    expect(await events(eli.id)).toMatchObject([{ status: 'sent', attempts: 4 }]);
    const closed = await asAdmin(async (client) => (await client.query(`SELECT status FROM inbox.requests WHERE id = $1`, [alert.id])).rows[0].status);
    expect(closed).toBe('withdrawn');
    const log = (await owner.get('/v1/ads/conversions').expect(200)).body;
    expect(log.uploads.filter((upload: { account: { id: string } }) => upload.account.id === META).slice(0, 4).map((upload: { status: string; error: string | null }) => [upload.status, upload.error])).toEqual([
      ['ok', null],
      ['failed', 'temporary'],
      ['failed', 'temporary'],
      ['failed', 'temporary'],
    ]);
  });

  it('who sees what: Viewer reads without managing; Agency sees no values; turning off leaves waiting events out', async () => {
    const seen = (await viewer.get('/v1/ads/conversions').expect(200)).body;
    expect(seen.canManage).toBe(false);
    expect(seen.items.some((item: { value: string | null }) => item.value !== null)).toBe(true);
    expect(JSON.stringify(seen)).not.toMatch(/@example\.test/);
    const agencyView = (await agency.get('/v1/ads/conversions').expect(200)).body;
    expect(agencyView.items.every((item: { value: string | null }) => item.value === null)).toBe(true);
    await agency.put(`/v1/ads/accounts/${META}/conversions`).send({ enabled: false }).expect(403);

    const fay = await lead('Fay', ['profiling', 'email'], { clickIds: { fbclid: `IwAR-fay-${tag}` } });
    await service.collect(LOTUS_ID, new Date());
    await owner.put(`/v1/ads/accounts/${META}/conversions`).send({ enabled: false }).expect(200);
    expect(await events(fay.id)).toMatchObject([{ status: 'skipped', reason: 'turned_off' }]);
    expect((await owner.post(`/v1/ads/accounts/${META}/conversions/upload`).expect(409)).body.error.code).toBe('ads_conversions_off');
  });

  it('MF3 (WD-187): erasure clears the lead\'s ad click ids and the ad / UTM identifiers', async () => {
    const gil = await lead('Gil', ['profiling', 'email'], { clickIds: { gclid: `TeSt-gclid-${tag}`, fbclid: `IwAR-gil-${tag}` }, utmSource: 'google' });
    await asAdmin((client) =>
      client.query(`UPDATE pipeline.records SET utm = utm || $2::jsonb, ad = $3::jsonb WHERE id = $1`, [
        gil.id,
        JSON.stringify({ utm_medium: 'cpc', utm_campaign: 'diwali', utm_term: `gil ${tag}`, utm_content: 'gil-ad', utm_id: 'gil-1' }),
        JSON.stringify({ platform: 'google', campaignId: '2000001', campaignName: 'Diwali offer', adsetId: '150001', adId: '600001', formId: '40001', formName: 'Enquiry' }),
      ]),
    );
    const request = (await owner.post('/v1/privacy/requests').send({ contactId: gil.contactId, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const row = await asAdmin(async (client) => (await client.query(`SELECT click_ids, utm, ad FROM pipeline.records WHERE id = $1`, [gil.id])).rows[0]);
    expect(row.click_ids).toEqual({});
    expect(row.utm).toEqual({ utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'diwali' });
    expect(row.ad).toEqual({ platform: 'google', campaignId: '2000001', campaignName: 'Diwali offer' });
    expect(JSON.stringify(row)).not.toContain(tag);
  });
});
