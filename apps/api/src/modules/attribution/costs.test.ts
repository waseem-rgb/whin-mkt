// M28-05 through the API: cost per lead, CAC, ROAS and payback by channel from spend entries and
// leads in a quiet date range; the gross margin setting (company:edit, audited); the CSV export
// (formula-safe, audited); company-wide only.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { type CostTotals, costFigures } from './costs.service.js';

type Row = { key: string; spend: string; spendSources: string[]; leads: number; customers: number; revenue: string; cpl: string | null; cac: string | null; roas: string | null; paybackMonths: string | null; reasons: Record<string, string | null> };
const GOOGLE = 'ad510000-0000-4000-8000-110000000001';

describe('M28-05 marketing costs: CPL, CAC, ROAS and payback', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const fixture = new AttributionFixture();
  let brand: string;
  let range: string;
  let marginBefore: string | null | undefined;
  let display: { id: string; brand_id: string };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await fixture.start();
    brand = await fixture.brand(`M28 costs ${Math.random().toString(36).slice(2, 8)}`);
    // A quiet ten days, long ago (nothing else in the test data falls there).
    const from = fixture.day(900);
    const to = fixture.day(891);
    range = `from=${from}&to=${to}`;
    await asAdmin(async (client) => {
      marginBefore = (await client.query<{ m: string | null }>(`SELECT gross_margin_pct::text AS m FROM attribution.settings WHERE tenant_id = $1`, [LOTUS_ID])).rows[0]?.m;
      await fixture.spendEntry(client, fixture.day(898), '600.00', 'email');
      await fixture.spendEntry(client, fixture.day(895), '400.00', 'email');
      await fixture.spendEntry(client, fixture.day(895), '500.00', 'whatsapp');
      await fixture.spendEntry(client, fixture.day(893), '250.00', 'events');
      // Synced ad spend on a Google campaign, and a lead from its ad form (won).
      display = (await client.query(`SELECT c.id, a.brand_id FROM ads.campaigns c JOIN ads.accounts a ON a.id = c.account_id WHERE a.id = $1 AND c.campaign_id IS NULL ORDER BY c.external_id LIMIT 1`, [GOOGLE])).rows[0];
      await client.query(`INSERT INTO ads.campaign_days (tenant_id, ad_campaign_id, day, spend, currency, impressions, clicks, results) VALUES ($1, $2, $3, 300, 'INR', 1000, 10, 1)`, [LOTUS_ID, display.id, fixture.day(897)]);
      const external = (await client.query(`SELECT external_id FROM ads.campaigns WHERE id = $1`, [display.id])).rows[0].external_id;
      const adLead = await fixture.lead(client, brand, { utm: { utm_source: 'google', utm_medium: 'cpc' }, status: 'won', stage: 'sql', created: fixture.ago(897), closed: fixture.ago(893), amount: '1200.00', currency: 'INR' });
      await client.query(`UPDATE pipeline.records SET ad = $2 WHERE id = $1`, [adLead, JSON.stringify({ platform: 'google', campaignId: external })]);
      for (let i = 0; i < 10; i++) {
        const won = i < 2;
        await fixture.lead(client, brand, { utm: { utm_medium: 'email' }, status: won ? 'won' : 'new', stage: won ? 'sql' : 'new', created: fixture.ago(897), closed: won ? fixture.ago(894) : null, amount: won ? '3000.00' : null, currency: won ? 'INR' : null });
      }
      for (let i = 0; i < 4; i++) await fixture.lead(client, brand, { utm: { utm_medium: 'whatsapp' }, created: fixture.ago(896) });
      // Won in another currency: a customer, but no revenue in INR.
      await fixture.lead(client, brand, { utm: { utm_medium: 'whatsapp' }, status: 'won', stage: 'sql', created: fixture.ago(896), closed: fixture.ago(892), amount: '100.00', currency: 'AED' });
    });
  }, 60_000);

  afterAll(async () => {
    await fixture.cleanUp(async (client) => {
      if (display) await client.query(`DELETE FROM ads.campaign_days WHERE ad_campaign_id = $1 AND day = $2`, [display.id, fixture.day(897)]);
      if (marginBefore === undefined) await client.query(`DELETE FROM attribution.settings WHERE tenant_id = $1`, [LOTUS_ID]);
      else await client.query(`UPDATE attribution.settings SET gross_margin_pct = $2 WHERE tenant_id = $1`, [LOTUS_ID, marginBefore]);
    });
    await app?.close();
  });

  it('gives cost per lead, CAC and ROAS by channel, ad platform and ad campaign, with sources and reasons; payback on revenue until a gross margin is set', async () => {
    await owner.put('/v1/attribution/settings').send({ grossMarginPct: null }).expect(200);
    const report = (await viewer.get(`/v1/attribution/costs?${range}`).expect(200)).body;
    expect(report).toMatchObject({ currency: 'INR', grossMarginPct: null, paybackBasis: 'revenue', paybackValueMonths: 12, canEditMargin: false, brandId: null });
    const rows = new Map((report.rows as Row[]).map((row) => [row.key, row]));
    // No margin: payback uses the revenue itself (CAC 500 ÷ (3000 ÷ 12) = 2.0 months).
    expect(rows.get('email')).toEqual({ key: 'email', spend: '1000.00', spendSources: ['entered'], leads: 10, customers: 2, revenue: '6000.00', cpl: '100.00', cac: '500.00', roas: '6.00', paybackMonths: '2.0', reasons: { cpl: null, cac: null, roas: null, payback: null } });
    expect(rows.get('whatsapp')).toMatchObject({ spend: '500.00', leads: 5, customers: 1, revenue: '0.00', cpl: '100.00', cac: '500.00', roas: '0.00', paybackMonths: null, reasons: { payback: 'no_revenue' } });
    // Event spend pays for no lead channel: it shows as "other" with no leads, and says why.
    expect(rows.get('other')).toMatchObject({ spend: '250.00', leads: 0, cpl: null, cac: null, reasons: { cpl: 'no_leads', cac: 'no_customers', payback: 'no_customers' } });
    expect(rows.get('paid_search')).toMatchObject({ spend: '300.00', spendSources: ['ad_sync'], leads: 1, customers: 1, revenue: '1200.00', cac: '300.00', roas: '4.00', paybackMonths: '3.0' });
    expect(report.platforms).toEqual([expect.objectContaining({ key: 'google', spend: '300.00', spendSources: ['ad_sync'], leads: 1, customers: 1, revenue: '1200.00' })]);
    expect(report.adCampaigns).toEqual([expect.objectContaining({ key: display.id, platform: 'google', spend: '300.00', leads: 1, customers: 1, revenue: '1200.00', roas: '4.00' })]);
    expect(report.total).toMatchObject({ spend: '2050.00', spendSources: ['ad_sync', 'entered'], leads: 16, customers: 4, revenue: '7200.00' });
  });

  it('narrows to a brand: its leads, its ad accounts and the entered spend tied to its campaigns', async () => {
    const ours = (await owner.get(`/v1/attribution/costs?${range}&brandId=${brand}`).expect(200)).body;
    expect(ours.brandId).toBe(brand);
    expect(ours.brands.map((item: { id: string }) => item.id)).toContain(brand);
    // The test spend is not tied to the brand's campaigns and the Google account is another brand's.
    expect(ours.total).toMatchObject({ spend: '0.00', leads: 16, customers: 4, cac: null, reasons: { cac: 'no_spend', roas: 'no_spend' } });
    const theirs = (await owner.get(`/v1/attribution/costs?${range}&brandId=${display.brand_id}`).expect(200)).body;
    expect(theirs.total).toMatchObject({ spend: '300.00', leads: 0 });
    await owner.get(`/v1/attribution/costs?${range}&brandId=nope`).expect(400);
  });

  it('sets the gross margin (company:edit, audited) and shows the payback period', async () => {
    await viewer.put('/v1/attribution/settings').send({ grossMarginPct: 50 }).expect(403);
    for (const bad of [0, 120, 'x', 33.333]) await owner.put('/v1/attribution/settings').send({ grossMarginPct: bad }).expect(400);
    await owner.put('/v1/attribution/settings').send({ grossMarginPct: 50 }).expect(200);
    const report = (await owner.get(`/v1/attribution/costs?${range}`).expect(200)).body;
    expect(report).toMatchObject({ grossMarginPct: 50, canEditMargin: true });
    expect(report.paybackBasis).toBe('margin');
    // CAC 500 ÷ (50% × 3000 a customer ÷ 12 months) = 4.0 months.
    expect((report.rows as Row[]).find((row) => row.key === 'email')!.paybackMonths).toBe('4.0');
    // No revenue: no payback.
    expect((report.rows as Row[]).find((row) => row.key === 'whatsapp')!.paybackMonths).toBeNull();
    const audit = await asAdmin((client) => client.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'attribution_settings' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(audit.rows[0]!.after).toEqual({ grossMarginPct: 50 });
    // The same sales seen through a four times longer range: the same payback.
    const longer = (await owner.get(`/v1/attribution/costs?from=${fixture.day(930)}&to=${fixture.day(891)}`).expect(200)).body;
    expect((longer.rows as Row[]).find((row) => row.key === 'email')!.paybackMonths).toBe('4.0');
  });

  it('payback does not depend on the range: 90 and 365 days with the same economics give the same months', () => {
    // 2 customers a month at 3,000 each, 1,000 spent a month, 40% margin.
    const economics = (days: number): CostTotals => {
      const months = days / 30.4375;
      return { spend: 1000 * months, adSpend: 1000 * months, enteredSpend: 0, leads: Math.round(20 * months), customers: 2 * months, revenue: 6000 * months };
    };
    const short = costFigures(economics(90), 0.4);
    const long = costFigures(economics(365), 0.4);
    expect(short.paybackMonths).toBe(long.paybackMonths);
    // CAC 500 ÷ (40% × 3000 ÷ 12) = 5.0 months.
    expect(short.paybackMonths).toBe('5.0');
    expect(costFigures({ ...economics(90), customers: 0, revenue: 0 }, 0.4).reasons).toEqual({ cpl: null, cac: 'no_customers', roas: null, payback: 'no_customers' });
    expect(costFigures({ spend: 0, adSpend: 0, enteredSpend: 0, leads: 3, customers: 1, revenue: 10 }, null).reasons).toEqual({ cpl: 'no_spend', cac: 'no_spend', roas: 'no_spend', payback: 'no_spend' });
  });

  it('exports the figures as CSV (audited); company-wide money only; bad ranges are refused', async () => {
    const file = await viewer.get(`/v1/attribution/costs/export.csv?${range}`).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const lines = file.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('level,key,name,currency,spend,spend_source,leads,customers,revenue,cost_per_lead,cac,roas,payback_months');
    expect(lines).toContain('channel,email,,INR,1000.00,entered,10,2,6000.00,100.00,500.00,6.00,4.0');
    expect(lines).toContain('ad_platform,google,,INR,300.00,ad_sync,1,1,1200.00,300.00,300.00,4.00,6.0');
    expect(lines.some((line) => line.startsWith(`ad_campaign,${display.id},`))).toBe(true);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'attribution_costs' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(audit.rows[0]!.action).toBe('export');
    await agency.get(`/v1/attribution/costs?${range}`).expect(403);
    await owner.get('/v1/attribution/costs?from=soon').expect(400);
    await owner.get(`/v1/attribution/costs?from=${fixture.day(10)}&to=${fixture.day(20)}`).expect(400);
  });
});
