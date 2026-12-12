// M28-05 through the API: cost per lead, CAC, ROAS and payback by channel from spend entries and
// leads in a quiet date range; the gross margin setting (company:edit, audited); the CSV export
// (formula-safe, audited); company-wide only.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

type Row = { key: string; spend: string; leads: number; customers: number; revenue: string; cpl: string | null; cac: string | null; roas: string | null; paybackMonths: string | null };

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
      if (marginBefore === undefined) await client.query(`DELETE FROM attribution.settings WHERE tenant_id = $1`, [LOTUS_ID]);
      else await client.query(`UPDATE attribution.settings SET gross_margin_pct = $2 WHERE tenant_id = $1`, [LOTUS_ID, marginBefore]);
    });
    await app?.close();
  });

  it('gives cost per lead, CAC and ROAS by channel; payback waits for a gross margin', async () => {
    await owner.put('/v1/attribution/settings').send({ grossMarginPct: null }).expect(200);
    const report = (await viewer.get(`/v1/attribution/costs?${range}`).expect(200)).body;
    expect(report).toMatchObject({ currency: 'INR', grossMarginPct: null, canEditMargin: false });
    const rows = new Map((report.rows as Row[]).map((row) => [row.key, row]));
    expect(rows.get('email')).toEqual({ key: 'email', spend: '1000.00', leads: 10, customers: 2, revenue: '6000.00', cpl: '100.00', cac: '500.00', roas: '6.00', paybackMonths: null });
    expect(rows.get('whatsapp')).toMatchObject({ spend: '500.00', leads: 5, customers: 1, revenue: '0.00', cpl: '100.00', cac: '500.00', roas: '0.00' });
    // Event spend pays for no lead channel: it shows as "other" with no leads.
    expect(rows.get('other')).toMatchObject({ spend: '250.00', leads: 0, cpl: null, cac: null });
    expect(report.total).toMatchObject({ spend: '1750.00', leads: 15, customers: 3, revenue: '6000.00' });
  });

  it('sets the gross margin (company:edit, audited) and shows the payback period', async () => {
    await viewer.put('/v1/attribution/settings').send({ grossMarginPct: 50 }).expect(403);
    for (const bad of [0, 120, 'x', 33.333]) await owner.put('/v1/attribution/settings').send({ grossMarginPct: bad }).expect(400);
    await owner.put('/v1/attribution/settings').send({ grossMarginPct: 50 }).expect(200);
    const report = (await owner.get(`/v1/attribution/costs?${range}`).expect(200)).body;
    expect(report).toMatchObject({ grossMarginPct: 50, canEditMargin: true });
    // CAC 500 ÷ (50% × 3000 a customer a month) = 0.3 months.
    expect((report.rows as Row[]).find((row) => row.key === 'email')!.paybackMonths).toBe('0.3');
    // No revenue: no payback.
    expect((report.rows as Row[]).find((row) => row.key === 'whatsapp')!.paybackMonths).toBeNull();
    const audit = await asAdmin((client) => client.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'attribution_settings' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(audit.rows[0]!.after).toEqual({ grossMarginPct: 50 });
  });

  it('exports the figures as CSV (audited); company-wide money only; bad ranges are refused', async () => {
    const file = await viewer.get(`/v1/attribution/costs/export.csv?${range}`).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const lines = file.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('channel,currency,spend,leads,customers,revenue,cost_per_lead,cac,roas,payback_months');
    expect(lines).toContain('email,INR,1000.00,10,2,6000.00,100.00,500.00,6.00,0.3');
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'attribution_costs' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(audit.rows[0]!.action).toBe('export');
    await agency.get(`/v1/attribution/costs?${range}`).expect(403);
    await owner.get('/v1/attribution/costs?from=soon').expect(400);
    await owner.get(`/v1/attribution/costs?from=${fixture.day(10)}&to=${fixture.day(20)}`).expect(400);
  });
});
