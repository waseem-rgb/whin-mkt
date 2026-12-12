// M28-07 through the API: the CFO report with WHIN-MKT revenue (and the note saying so) when the
// Finance link is off, with WHIN-Finance's paid invoices when it is on (the mock here); saved
// copies stay as they were; CSV export; audit; company-wide money only.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import type { FinanceLink } from '../integrations/link-types.js';
import { IntegrationsService } from '../integrations/integrations.service.js';

describe('M28-07 one-click CFO report', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const fixture = new AttributionFixture();
  const tag = Math.random().toString(36).slice(2, 8);
  let brand: string;
  let range: string;
  let wonEmail: string;
  let wonLead: string;
  let wonPerson: string;
  let financeBefore: { id: string; status: string } | undefined;
  const saved: string[] = [];

  const finance = (status: 'connected' | 'not_connected') =>
    asAdmin(async (client) => {
      const row = (await client.query<{ id: string }>(`SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0];
      if (row) await client.query(`UPDATE integrations.connections SET status = $2 WHERE id = $1`, [row.id, status]);
      else if (status === 'connected') await client.query(`INSERT INTO integrations.connections (tenant_id, system, mode, status) VALUES ($1, 'finance', 'mock', 'connected')`, [LOTUS_ID]);
    });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await fixture.start();
    brand = await fixture.brand(`M28 CFO ${tag}`);
    // A quiet ten days, long ago (M28-05's test uses 900..891).
    range = `from=${fixture.day(800)}&to=${fixture.day(791)}`;
    wonEmail = `cfo-${tag}@m28-test.example`;
    await asAdmin(async (client) => {
      financeBefore = (await client.query<{ id: string; status: string }>(`SELECT id, status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0];
      await fixture.spendEntry(client, fixture.day(798), '2000.00', 'email');
      const person = await fixture.person(client, brand, { email: wonEmail });
      wonLead = await fixture.lead(client, brand, { contact: person, utm: { utm_medium: 'email' }, status: 'won', stage: 'sql', created: fixture.ago(797), closed: fixture.ago(795), amount: '5000.00', currency: 'INR' });
      for (let i = 0; i < 3; i++) await fixture.lead(client, brand, { utm: { utm_medium: 'email' }, created: fixture.ago(796) });
      wonPerson = person;
      // Finance's invoices in the period: one for the won lead (by email), one not from marketing, one unpaid.
      const invoice = (id: string, total: string, due: string, status: string, email: string | null, reference: string | null) => ({ id, number: id, status, date: fixture.day(794), total: { amount: total, currency: 'INR' }, subtotal: { amount: total, currency: 'INR' }, tax: { label: 'Tax', rate: '0', amount: { amount: '0.00', currency: 'INR' } }, amountDue: { amount: due, currency: 'INR' }, marketingReference: reference, customerId: 'cust-cfo', contactEmail: email, costCentreCode: null, updatedAt: new Date().toISOString() });
      for (const item of [invoice(`cfo-a-${tag}`, '8000.00', '0.00', 'paid', wonEmail.toUpperCase(), null), invoice(`cfo-b-${tag}`, '12000.00', '0.00', 'paid', null, null), invoice(`cfo-c-${tag}`, '9999.00', '9999.00', 'posted', null, `lead:${wonLead}`)])
        await client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'invoice', $2, $3)`, [LOTUS_ID, item.id, JSON.stringify(item)]);
    });
  }, 60_000);

  afterAll(async () => {
    await fixture.cleanUp(async (client) => {
      await client.query(`DELETE FROM attribution.cfo_reports WHERE id = ANY($1::uuid[])`, [saved]);
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND external_id LIKE $2`, [LOTUS_ID, `cfo-%-${tag}`]);
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE id = $1`, [financeBefore.id, financeBefore.status]);
      else await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
    await app?.close();
  });

  it('without the Finance link: WHIN-MKT revenue (won deals and purchases, a sale counted once), and the report says so', async () => {
    await finance('not_connected');
    // Purchases of other test files may lie in the period (timeline events are never deleted):
    // compare before and after this test's own purchases.
    const before = (await viewer.get(`/v1/attribution/cfo?${range}`).expect(200)).body.report;
    await asAdmin(async (client) => {
      // The won deal's own sale recorded as a purchase too (counted once), an offline sale of someone else, and a refund.
      const buyer = await fixture.person(client, brand, { email: `cfo-buyer-${tag}@m28-test.example` });
      await fixture.purchase(client, wonPerson, fixture.ago(794), '5000.00');
      await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, 'purchase', $3, 'offline', '{}', 'offline_upload', 700, 'INR')`, [LOTUS_ID, buyer, fixture.ago(793)]);
      await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, 'purchase_refunded', $3, 'web', '{}', 'test', 200, 'INR')`, [LOTUS_ID, buyer, fixture.ago(792)]);
    });
    const body = (await viewer.get(`/v1/attribution/cfo?${range}`).expect(200)).body;
    expect(body.canSave).toBe(false);
    expect(body.report).toMatchObject({ currency: 'INR', revenueSource: 'mkt', revenueNote: 'mkt_revenue', mktRevenue: { wonDeals: '5000.00' }, headline: { spend: '2000.00', totalRevenue: null, leads: 4, customers: 1, cac: '2000.00' } });
    // 5000 won (its matching purchase is the same sale) + 700 offline purchase − 200 refunded.
    const others = Number(before.mktRevenue.purchases);
    expect(Number(body.report.mktRevenue.purchases) - others).toBeCloseTo(500, 2);
    expect(Number(body.report.headline.revenue)).toBeCloseTo(5000 + others + 500, 2);
    expect(Number(body.report.headline.roas)).toBeCloseTo((5000 + others + 500) / 2000, 2);
    const csv = (await viewer.get(`/v1/attribution/cfo/export.csv?${range}`).expect(200)).text;
    expect(csv).toContain('won_deals,5000.00');
    expect(csv).toContain(`purchases_net,${(others + 500).toFixed(2)}`);
    expect(body.report.channels.find((row: { key: string }) => row.key === 'email')).toMatchObject({ spend: '2000.00', leads: 4 });
    expect(body.report.lift).toEqual([]);
  });

  it('with the Finance link: paid invoices, the share from marketing; a saved copy stays as it was', async () => {
    await finance('connected');
    const report = (await owner.get(`/v1/attribution/cfo?${range}`).expect(200)).body.report;
    // Paid: 8000 (the won lead's email) + 12000 (not marketing); the unpaid invoice counts for nothing.
    expect(report).toMatchObject({ revenueSource: 'finance', revenueNote: null, mktRevenue: null, headline: { revenue: '8000.00', totalRevenue: '20000.00', marketingShare: '40.0', roas: '4.00' } });

    await viewer.post('/v1/attribution/cfo/reports').send({ title: 'Q', from: fixture.day(800), to: fixture.day(791) }).expect(403);
    await owner.post('/v1/attribution/cfo/reports').send({ title: '  ', from: fixture.day(800), to: fixture.day(791) }).expect(400);
    const copy = (await owner.post('/v1/attribution/cfo/reports').send({ title: `Board pack ${tag}`, from: fixture.day(800), to: fixture.day(791) }).expect(201)).body;
    saved.push(copy.id);
    expect(copy.report.headline.revenue).toBe('8000.00');
    const audit = await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'cfo_report' AND record_id = $2`, [LOTUS_ID, copy.id]));
    expect(audit.rows[0]).toMatchObject({ action: 'create', after: { revenueSource: 'finance', revenue: '8000.00' } });

    // Finance changes later: the saved copy does not.
    await asAdmin((client) => client.query(`UPDATE integrations.mock_records SET data = data || '{"amountDue": {"amount": "8000.00", "currency": "INR"}, "status": "posted"}'::jsonb WHERE tenant_id = $1 AND external_id = $2`, [LOTUS_ID, `cfo-a-${tag}`]));
    expect((await owner.get(`/v1/attribution/cfo?${range}`).expect(200)).body.report.headline.revenue).toBe('0.00');
    const again = (await viewer.get(`/v1/attribution/cfo/reports/${copy.id}`).expect(200)).body;
    expect(again).toMatchObject({ title: `Board pack ${tag}`, canDelete: false, report: { headline: { revenue: '8000.00' } } });
    const listed = (await owner.get(`/v1/attribution/cfo?${range}`).expect(200)).body.saved;
    expect(listed[0]).toMatchObject({ id: copy.id, revenueSource: 'finance' });
  });

  it('says when WHIN-Finance has more invoices than one report reads (finance_partial)', async () => {
    await finance('connected');
    const integrations = app.get(IntegrationsService);
    let pages = 0;
    const endless = { listInvoices: async () => ({ items: [], nextCursor: `c${++pages}`, hasMore: true }) } as unknown as FinanceLink;
    const spy = vi.spyOn(integrations, 'finance').mockResolvedValue(endless);
    try {
      const report = (await owner.get(`/v1/attribution/cfo?${range}`).expect(200)).body.report;
      expect(report).toMatchObject({ revenueSource: 'finance', revenueNote: 'finance_partial' });
      expect(pages).toBe(20);
    } finally {
      spy.mockRestore();
    }
  });

  it('exports CSV (audited), deletes copies (audited), company-wide money only', async () => {
    const copy = saved[0]!;
    const file = await viewer.get(`/v1/attribution/cfo/export.csv?reportId=${copy}`).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const lines = file.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toContain(`report,Board pack ${tag}`);
    expect(lines).toContain('marketing_revenue,8000.00');
    expect(lines).toContain('total_revenue,20000.00');
    const live = await owner.get(`/v1/attribution/cfo/export.csv?${range}`).expect(200);
    expect(live.text).toContain('revenue_source,finance');
    const exports = await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'cfo_report' AND action = 'export' AND occurred_at > now() - interval '1 minute'`, [LOTUS_ID]));
    expect(exports.rows[0]!.n).toBeGreaterThanOrEqual(2);

    await agency.get(`/v1/attribution/cfo?${range}`).expect(403);
    await agency.get(`/v1/attribution/cfo/reports/${copy}`).expect(403);
    await owner.get('/v1/attribution/cfo/reports/not-an-id').expect(404);
    await viewer.delete(`/v1/attribution/cfo/reports/${copy}`).expect(403);
    await owner.delete(`/v1/attribution/cfo/reports/${copy}`).expect(204);
    await owner.get(`/v1/attribution/cfo/reports/${copy}`).expect(404);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'cfo_report' AND record_id = $2 ORDER BY seq DESC LIMIT 1`, [LOTUS_ID, copy]));
    expect(audit.rows[0]!.action).toBe('delete');
  });
});
